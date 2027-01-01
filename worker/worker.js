// 습관 트래커의 할 일·숙제·일정·습관을 D1 한 줄에 보관해요 (Cloudflare Worker).
// - 저장된 내용을 돌려주는 주소는 없어요. Cloudflare 계정 주인만 계정 안에서 볼 수 있어요.
// - /inbox 는 반대 방향이에요: Claude가 D1 inbox 에 적어 둔 새 할 일·습관을 주인의 앱이 가져가요.
// - Firebase 로그인 토큰을 확인하고, 주인 계정이 아니면 본문을 읽지 않고 거절해요.
// - 주인이 누구인지는 Worker 설정(OWNER_SALT, OWNER_HASH)에만 있고 이 파일에는 없어요.
const KEYS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const MAX_BYTES = 300000, SKEW = 60;
const FIELDS = ["version", "savedAt", "timeZone", "tasks", "rules", "schedule", "ddays", "habits"];

let keys = null, keysAt = 0;
async function findKey(kid) {
  const age = Date.now() - keysAt;
  if (!keys || age > 3600e3 || (!keys.some(k => k.kid === kid) && age > 60e3)) {
    const res = await fetch(KEYS_URL);
    if (!res.ok) throw new Error("keys " + res.status);
    keys = (await res.json()).keys; keysAt = Date.now();
  }
  return keys.find(k => k.kid === kid);
}
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const part = s => JSON.parse(new TextDecoder().decode(bytes(s)));
async function verify(token, project) {   // 올바른 토큰이면 내용, 아니면 null
  let head, body, sig;
  const p = token.split(".");
  try { if (p.length !== 3) return null; head = part(p[0]); body = part(p[1]); sig = bytes(p[2]); } catch (e) { return null; }
  if (!head || !body || head.alg !== "RS256" || typeof head.kid !== "string") return null;
  const now = Date.now() / 1000;
  if (body.aud !== project || body.iss !== "https://securetoken.google.com/" + project || !body.sub) return null;
  if (!(body.exp > now - SKEW) || !(body.iat < now + SKEW)) return null;
  const jwk = await findKey(head.kid); if (!jwk) return null;
  const alg = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e }, alg, false, ["verify"]);
  return await crypto.subtle.verify(alg, key, sig, new TextEncoder().encode(p[0] + "." + p[1])) ? body : null;
}
async function isOwner(user, env) {
  if (!env.OWNER_SALT || !env.OWNER_HASH || user.email_verified !== true || typeof user.email !== "string") return false;
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(env.OWNER_SALT + ":" + user.email.trim().toLowerCase())));
  return [...sum].map(b => b.toString(16).padStart(2, "0")).join("") === env.OWNER_HASH;
}
async function readLimited(req) {   // 너무 크면 끝까지 받지 않고 null
  if (Number(req.headers.get("content-length")) > MAX_BYTES) return null;
  if (!req.body) return "";
  const reader = req.body.getReader(), dec = new TextDecoder();
  let size = 0, out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out + dec.decode();
    if ((size += value.byteLength) > MAX_BYTES) { await reader.cancel(); return null; }
    out += dec.decode(value, { stream: true });
  }
}

export default {
  async fetch(req, env) {
    const cors = {
      "access-control-allow-origin": env.ALLOWED_ORIGIN, "vary": "origin", "cache-control": "no-store",
      "access-control-allow-methods": "GET, PUT, DELETE", "access-control-allow-headers": "authorization, content-type", "access-control-max-age": "86400"
    };
    const say = (status, body) => new Response(body ? JSON.stringify(body) : null, { status, headers: { ...cors, "content-type": "application/json" } });
    if (req.headers.get("origin") !== env.ALLOWED_ORIGIN) return say(403, { error: "origin" });
    const url = new URL(req.url), path = url.pathname;
    if (path !== "/" && path !== "/inbox") return say(404, { error: "path" });
    if (req.method === "OPTIONS") return say(204);
    if (!["GET", "PUT", "DELETE"].includes(req.method)) return say(405, { error: "method" });
    try {
      const token = (/^Bearer (\S{1,4096})$/.exec(req.headers.get("authorization") || "") || [])[1];
      const user = token && await verify(token, env.FIREBASE_PROJECT);
      if (!user) return say(401, { error: "login" });
      if (!await isOwner(user, env)) return say(403, { error: "owner" });

      if (path === "/inbox") {
        if (req.method === "GET") {
          // 앱이 아는 종류만 줘요. 예전 버전이 모르는 것을 받아서 버리지 않게요
          const kinds = (url.searchParams.get("kinds") || "task,habit").split(",").slice(0, 10);
          const r = await env.DB.prepare("SELECT id, kind, data FROM inbox WHERE added_at IS NULL AND kind IN (SELECT value FROM json_each(?1)) ORDER BY id LIMIT 50").bind(JSON.stringify(kinds)).all();
          return say(200, { ok: true, items: r.results.map(x => ({ id: x.id, kind: x.kind, data: JSON.parse(x.data) })) });
        }
        if (req.method !== "PUT") return say(405, { error: "method" });
        const text = await readLimited(req); if (text === null) return say(413, { error: "size" });
        let done; try { done = JSON.parse(text).done; } catch (e) { return say(400, { error: "json" }); }
        if (!Array.isArray(done) || !done.length || done.length > 50 || !done.every(n => Number.isSafeInteger(n) && n > 0)) return say(400, { error: "shape" });
        await env.DB.prepare("UPDATE inbox SET added_at = ?1 WHERE added_at IS NULL AND id IN (SELECT value FROM json_each(?2))").bind(new Date().toISOString(), JSON.stringify(done)).run();
        return say(200, { ok: true });
      }

      if (req.method === "GET") return say(200, { ok: true });   // 주인 계정인지만 알려 줘요. 내용은 돌려주지 않아요
      if (req.method === "DELETE") { await env.DB.prepare("DELETE FROM snapshot").run(); await env.DB.prepare("DELETE FROM inbox").run(); return say(200, { ok: true }); }

      const text = await readLimited(req);
      if (text === null) return say(413, { error: "size" });
      let msg; try { msg = JSON.parse(text); } catch (e) { return say(400, { error: "json" }); }
      if (!msg || !Number.isSafeInteger(msg.rev) || msg.rev < 0 || !msg.data || typeof msg.data !== "object" || Array.isArray(msg.data)) return say(400, { error: "shape" });
      if (Object.keys(msg.data).some(k => !FIELDS.includes(k))) return say(400, { error: "field" });
      // 더 새 기록이 이미 있으면 예전 기기의 내용으로 덮어쓰지 않아요
      const r = await env.DB.prepare("INSERT INTO snapshot (id, rev, received_at, data) VALUES (1, ?1, ?2, ?3) ON CONFLICT (id) DO UPDATE SET rev = excluded.rev, received_at = excluded.received_at, data = excluded.data WHERE excluded.rev >= snapshot.rev")
        .bind(msg.rev, new Date().toISOString(), JSON.stringify(msg.data)).run();
      return say(200, { ok: true, saved: r.meta.changes > 0 });
    } catch (e) { return say(503, { error: "server" }); }
  }
};

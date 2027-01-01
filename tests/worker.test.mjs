// 실행: node tests/worker.test.mjs  (구글 공개 키와 D1 은 가짜로 바꿔 끼워요)
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { createHash, webcrypto as wc } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
const src = readFileSync(new URL("../worker/worker.js", import.meta.url));
const worker = (await import("data:text/javascript;base64," + src.toString("base64"))).default;

const ALG = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
const good = await wc.subtle.generateKey(ALG, true, ["sign", "verify"]), evil = await wc.subtle.generateKey(ALG, true, ["sign", "verify"]);
const jwk = { ...(await wc.subtle.exportKey("jwk", good.publicKey)), kid: "k1" };
let keysUp = true;
globalThis.fetch = async () => keysUp ? Response.json({ keys: [jwk] }) : new Response("", { status: 500 });

const db = new DatabaseSync(":memory:");
db.exec("CREATE TABLE snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL, received_at TEXT NOT NULL, data TEXT NOT NULL CHECK (json_valid(data)))");
db.exec("CREATE TABLE inbox (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')), kind TEXT NOT NULL, data TEXT NOT NULL CHECK (json_valid(data)), added_at TEXT)");
const DB = { prepare: sql => { let args = []; const o = { bind: (...a) => (args = a, o), all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }) }; return o; } };
const ORIGIN = "https://app.example", OWNER = "owner@example.com", PROJECT = "demo";
const env = { DB, ALLOWED_ORIGIN: ORIGIN, FIREBASE_PROJECT: PROJECT, OWNER_SALT: "salt", OWNER_HASH: createHash("sha256").update("salt:" + OWNER).digest("hex") };

const b64 = v => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
async function token(claims = {}, { key = good, head = {} } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const t = b64({ alg: "RS256", kid: "k1", ...head }) + "." + b64({ iss: "https://securetoken.google.com/" + PROJECT, aud: PROJECT, sub: "u1", iat: now - 5, exp: now + 3600, email: OWNER, email_verified: true, ...claims });
  return t + "." + Buffer.from(await wc.subtle.sign(ALG, key.privateKey, Buffer.from(t))).toString("base64url");
}
const call = async (method, { auth, origin = ORIGIN, body, path = "/", e = env } = {}) => {
  const headers = { ...(origin ? { origin } : {}), ...(auth ? { authorization: "Bearer " + auth } : {}) };
  const r = await worker.fetch(new Request("https://w.example" + path, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }), e);
  const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null, headers: r.headers };
};
const row = () => db.prepare("SELECT rev, data FROM snapshot").get();
const put = (rev, data = { tasks: [] }) => ({ rev, data });
const me = await token();

const tests = {
  "주인 계정은 저장되고, 내용을 돌려주는 주소는 없어요": async () => {
    let r = await call("PUT", { auth: me, body: put(3, { tasks: [{ name: "수학" }] }) });
    assert.deepStrictEqual([r.status, r.body], [200, { ok: true, saved: true }]);
    assert.strictEqual(JSON.parse(row().data).tasks[0].name, "수학");
    r = await call("GET", { auth: me });
    assert.deepStrictEqual([r.status, r.body], [200, { ok: true }]);
  },
  "더 오래된 기록은 새 기록을 덮지 못해요": async () => {
    assert.strictEqual((await call("PUT", { auth: me, body: put(2) })).body.saved, false);
    assert.strictEqual(row().rev, 3);
  },
  "토큰이 없거나 가짜면 거절해요": async () => {
    const now = Math.floor(Date.now() / 1000);
    const bad = [undefined, "abc", "a.b.c", await token({}, { key: evil }), await token({ exp: now - 120 }), await token({ iat: now + 900 }), await token({ aud: "other" }),
      await token({ iss: "https://securetoken.google.com/other" }), await token({ sub: "" }), await token({}, { head: { alg: "none" } }), await token({}, { head: { kid: "nope" } }),
      me.split(".")[0] + "." + b64({ ...JSON.parse(Buffer.from(me.split(".")[1], "base64url")), exp: now + 9e6 }) + "." + me.split(".")[2]];
    for (const auth of bad) for (const m of ["GET", "PUT", "DELETE"]) assert.strictEqual((await call(m, { auth, body: m === "PUT" ? put(99) : undefined })).status, 401, String(auth).slice(0, 40));
    assert.strictEqual(row().rev, 3);
  },
  "다른 계정은 거절하고 아무것도 저장하지 않아요": async () => {
    for (const c of [{ email: "family@example.com", sub: "u2" }, { email_verified: false }, { email: undefined }, { email: [OWNER] }])
      for (const m of ["GET", "PUT", "DELETE"]) assert.strictEqual((await call(m, { auth: await token(c), body: m === "PUT" ? put(99) : undefined })).status, 403);
    assert.strictEqual((await call("GET", { auth: me, e: { ...env, OWNER_HASH: undefined } })).status, 403);
    assert.strictEqual(row().rev, 3);
  },
  "앱 주소가 아닌 곳에서는 못 써요": async () => {
    for (const origin of [null, "https://evil.example", "null"]) assert.strictEqual((await call("PUT", { auth: me, origin, body: put(99) })).status, 403);
    const r = await call("OPTIONS"); assert.strictEqual(r.status, 204); assert.strictEqual(r.headers.get("access-control-allow-origin"), ORIGIN);
    assert.strictEqual(row().rev, 3);
  },
  "너무 크거나 모르는 항목이 있거나 모양이 틀리면 거절해요": async () => {
    assert.strictEqual((await call("PUT", { auth: me, body: put(99, { tasks: ["가".repeat(110000)] }) })).status, 413);
    for (const body of ["{", "null", { rev: -1, data: {} }, { rev: 1.5, data: {} }, { rev: 9 }, { rev: 9, data: [] }, put(99, { settings: {} }), put(99, { "habit-tracker-openai-key": "x" })])
      assert.strictEqual((await call("PUT", { auth: me, body })).status, 400);
    assert.strictEqual((await call("POST", { auth: me, body: put(99) })).status, 405);
    assert.strictEqual((await call("PUT", { auth: me, path: "/x", body: put(99) })).status, 404);
    assert.strictEqual(row().rev, 3);
  },
  "새 할 일은 주인만 가져가고, 넣었다고 알리면 다시 안 줘요": async () => {
    const add = db.prepare("INSERT INTO inbox (kind, data) VALUES (?, ?)"); add.run("task", '{"name":"영어"}'); add.run("habit", '{"name":"물"}');
    add.run("rule", '{"name":"반복"}');
    for (const auth of [undefined, await token({ email: "family@example.com" })]) for (const m of ["GET", "PUT"]) {
      const r = await call(m, { auth, path: "/inbox", body: m === "PUT" ? { done: [1, 2] } : undefined });
      assert.strictEqual(r.status, auth ? 403 : 401); assert.ok(!r.body.items);
    }
    let r = await call("GET", { auth: me, path: "/inbox" });
    assert.deepStrictEqual(r.body.items, [{ id: 1, kind: "task", data: { name: "영어" } }, { id: 2, kind: "habit", data: { name: "물" } }]);
    for (const body of ["{", {}, { done: [] }, { done: ["1"] }, { done: [0] }, { done: Array(51).fill(1) }]) assert.strictEqual((await call("PUT", { auth: me, path: "/inbox", body })).status, 400);
    assert.strictEqual((await call("DELETE", { auth: me, path: "/inbox" })).status, 405);
    assert.strictEqual((await call("PUT", { auth: me, path: "/inbox", body: { done: [1] } })).status, 200);
    assert.deepStrictEqual((await call("GET", { auth: me, path: "/inbox" })).body.items.map(x => x.id), [2], "예전 앱에는 모르는 종류를 안 줘요");
    assert.deepStrictEqual((await call("GET", { auth: me, path: "/inbox?kinds=task,habit,rule" })).body.items.map(x => x.id), [2, 3]);
  },
  "끄면 지워져요": async () => { assert.strictEqual((await call("DELETE", { auth: me })).status, 200); assert.strictEqual(row(), undefined); assert.strictEqual(db.prepare("SELECT count(*) n FROM inbox").get().n, 0); }
};
let failed = 0;
for (const [n, f] of Object.entries(tests)) { try { await f(); console.log("PASS", n); } catch (e) { failed++; console.log("FAIL", n, "\n ", e.message); } }
process.exit(failed ? 1 : 0);

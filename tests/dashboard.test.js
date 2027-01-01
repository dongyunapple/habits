// 실행: node tests/dashboard.test.js  (Firebase 와 날씨는 가짜로 바꿔 끼워요)
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");

const STUB = {
  "firebase-app": "export const initializeApp = () => ({});",
  "firebase-auth": `const user = { uid: "u1", email: "a@example.com" };
    export const getAuth = () => ({ currentUser: user, authStateReady: async () => {} });
    export const onAuthStateChanged = (a, cb) => { setTimeout(() => cb(window.__out ? null : a.currentUser)); return () => {}; };
    export class GoogleAuthProvider { setCustomParameters() {} }
    export const signInWithPopup = async () => { if (window.__out) throw Object.assign(new Error("blocked"), { code: "auth/test-blocked" }); return { user }; };
    export const signOut = async () => {};
    window.__calls = [];
    export const EmailAuthProvider = { credential: (email, password) => ({ email, password }) };
    export const linkWithCredential = async (u, c) => { window.__calls.push(["link", c.email, c.password]); };
    export const updatePassword = async (u, pw) => { window.__calls.push(["update", pw]); };
    export const reauthenticateWithPopup = async () => {};
    export const signInWithEmailAndPassword = async (a, email, password) => { window.__calls.push(["signin", email, password]); if (password !== "right-pass-1") throw Object.assign(new Error("x"), { code: "auth/invalid-credential" }); return { user }; };`,
  "firebase-firestore": `window.__docs = window.__docs || {}; window.__writes = []; const subs = {};
    const snap = p => ({ exists: () => !!window.__docs[p], data: () => window.__docs[p] });
    export const getFirestore = () => ({});
    export const doc = (db, ...p) => p.join("/");
    export const getDocFromServer = async p => snap(p);
    export const onSnapshot = (p, ok, bad) => { if ((window.__deny || []).includes(p)) { setTimeout(() => bad({ code: "permission-denied" })); return () => {}; } (subs[p] = subs[p] || []).push(ok); setTimeout(() => ok(snap(p))); return () => {}; };
    export const setDoc = async (p, v) => { window.__writes.push({ p, v }); window.__docs[p] = v; };
    export const runTransaction = async (db, fn) => fn({ get: async p => snap(p), set: (p, v) => { window.__writes.push({ p, v }); window.__docs[p] = v; } });
    window.__emit = (p, v) => { window.__docs[p] = v; (subs[p] || []).forEach(f => f(snap(p))); };`
};
const DATA = "users/u1/app/data", LIVE = "users/u1/app/live";
const pad = n => String(n).padStart(2, "0");
const day = off => { const d = new Date(); d.setDate(d.getDate() + off); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const sample = () => ({
  app: "habit-tracker", version: "x", schema: 2,
  habits: [{ id: "h1", name: "물 마시기", type: "check", target: 1, goal: { mode: "daily", days: [] }, done: { [day(0)]: true } }],
  categories: [{ id: "life", name: "생활" }], subjects: [], rules: [], workouts: [], settings: {},
  tasks: [{ id: "t1", name: "수학 문제집", category: "life", due: day(1), done: false, est: 30 }],
  extraClasses: [{ id: "x1", name: "영어 보강", date: day(1), start: "17:00", end: "18:00" }],
  ddays: [{ id: "d1", name: "기말고사", date: day(10), color: "red" }]
});
const dataDoc = d => ({ rev: 1, json: JSON.stringify(d), deviceId: "phone", savedAt: new Date().toISOString() });
const timer = (o = {}) => ({ name: "수학 문제집", start: Date.now() - 65000, acc: 0, paused: false, spent: 0, est: 30, ...o });
const liveDoc = t => ({ devices: { phone: { at: Date.now(), planAt: 0, timer: t, man: {}, skip: null } } });

let base, browser;
async function open(query, { docs = {}, deny = [], ls = {}, weather = true, clock = false, signedOut = false, viewport = { width: 1280, height: 800 } } = {}) {
  const ctx = await browser.newContext({ viewport, serviceWorkers: "block" });
  await ctx.route("https://www.gstatic.com/firebasejs/**", r => {
    const name = Object.keys(STUB).find(n => r.request().url().includes(n));
    r.fulfill({ contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body: STUB[name] });
  });
  await ctx.route("https://fonts.**", r => r.abort());
  await ctx.route("https://api.open-meteo.com/**", r => weather ? r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify({ current: { temperature_2m: 3.4, weather_code: 0 }, daily: { temperature_2m_max: [6], temperature_2m_min: [-2], precipitation_probability_max: [20] } }) }) : r.abort());
  await ctx.addInitScript(([docs, deny, ls, out]) => {
    window.__docs = docs; window.__deny = deny; window.__out = out;
    if (!sessionStorage.getItem("seeded")) { sessionStorage.setItem("seeded", 1); for (const k in ls) localStorage.setItem(k, ls[k]); }
  }, [docs, deny, ls, signedOut]);
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", e => errors.push(e.message));
  if (clock) await page.clock.install();
  await page.goto(base + query);
  return { ctx, page, errors };
}
const writes = p => p.evaluate(() => window.__writes || []);
const text = (p, sel) => p.locator(sel).innerText();

const tests = {
  async "폰: 타이머를 쓴 적 없으면 live 를 쓰지 않고, 켜고 끄면 올려요"() {
    const syncCfg = JSON.stringify({ mode: "google", uid: "u1", deviceId: "phone", lastRev: 0 });
    const { page, errors, ctx } = await open("", { ls: { "habit-tracker-sync": syncCfg, "habit-tracker-onboarded": "1", "habit-tracker-v4": JSON.stringify(sample()) } });
    await page.waitForTimeout(2800);
    const live = async () => (await writes(page)).filter(w => w.p === LIVE);
    assert.strictEqual((await live()).length, 0);
    await page.evaluate(() => timerStart("t1"));
    await page.waitForTimeout(500);
    let w = await live();
    assert.strictEqual(w.at(-1).v.devices.phone.timer.name, "수학 문제집");
    assert.ok(w.at(-1).v.devices.phone.timer.start > 0);
    await page.evaluate(() => timerCommit(true));
    await page.waitForTimeout(500);
    w = await live();
    assert.strictEqual(w.at(-1).v.devices.phone.timer, null);
    assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "태블릿: 내용을 보여 주고 아무것도 쓰지 않아요"() {
    const { page, errors, ctx } = await open("?tablet", { docs: { [DATA]: dataDoc(sample()) } });
    await page.waitForSelector("text=기말고사");
    const all = await text(page, "#dash");
    for (const s of ["물 마시기", "수학 문제집", "영어 보강", "3°"]) assert.ok(all.includes(s), s);
    assert.strictEqual(await page.locator(".db-page").count(), 3);
    await page.waitForTimeout(2800);
    assert.deepStrictEqual(await writes(page), []);
    assert.strictEqual(await page.evaluate(() => localStorage.getItem("habit-tracker-v4")), null);
    assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "태블릿: 타이머가 나타나고, 멈추면 사라지고, 너무 오래된 것은 숨겨요"() {
    const { page, errors, ctx } = await open("?tablet", { docs: { [DATA]: dataDoc(sample()) } });
    await page.waitForSelector("text=기말고사");
    const emit = v => page.evaluate(([p, v]) => window.__emit(p, v), [LIVE, v]);
    await emit(liveDoc(timer()));
    await page.waitForSelector("#db-timer:visible");
    assert.ok(/01:0\d/.test(await text(page, "#db-timer")));
    await emit(liveDoc(timer({ paused: true, acc: 125 })));
    assert.ok((await text(page, "#db-timer")).includes("일시정지"));
    await emit(liveDoc(null));
    await page.waitForSelector("#db-timer", { state: "hidden" });
    await emit(liveDoc(timer({ start: Date.now() - 13 * 3600e3 })));
    await page.waitForTimeout(1200);
    assert.strictEqual(await page.locator("#db-timer").isVisible(), false);
    assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "태블릿: 오래 켜 두어도 오류가 없고 일반 화면을 그리지 않아요"() {
    for (const docs of [{}, { [DATA]: dataDoc(sample()) }]) {
      const { page, errors, ctx } = await open("?tablet", { docs, clock: true });
      await page.waitForSelector("#dash");
      await page.clock.runFor(3 * 60000);
      assert.strictEqual(await page.locator("#list > *").count(), 0);
      assert.deepStrictEqual(await writes(page), []);
      assert.deepStrictEqual(errors, []); await ctx.close();
    }
  },
  async "태블릿: 습관 쪽 두 칸의 윗줄이 맞아요"() {
    const { page, ctx } = await open("?tablet", { docs: { [DATA]: dataDoc(sample()) } });
    await page.waitForSelector("text=기말고사");
    const tops = await page.locator("#db-habits .db-panel").evaluateAll(a => a.map(e => e.getBoundingClientRect().top));
    assert.strictEqual(tops[0], tops[1]); await ctx.close();
  },
  async "태블릿: 날씨는 수원이고 지역 버튼이 없어요"() {
    const { page, errors, ctx } = await open("?tablet", { docs: { [DATA]: dataDoc(sample()) } });
    const asked = page.waitForRequest(r => r.url().includes("open-meteo"));
    await page.reload();
    assert.ok((await asked).url().includes("latitude=37.26&longitude=127.03"));
    await page.waitForSelector("text=3°");
    assert.ok((await text(page, "#db-wx")).includes("수원"));
    assert.strictEqual(await page.locator("#db-city, #db-cities").count(), 0);
    assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "태블릿: 타이머를 일시정지·다시 시작·끝낼 수 있어요"() {
    const t = timer();
    const { page, errors, ctx } = await open("?tablet", { docs: { [DATA]: dataDoc(sample()), [LIVE]: liveDoc(t) } });
    await page.waitForSelector("#db-timer:visible");
    const cmd = async () => (await writes(page)).at(-1).v.cmds.phone;
    await page.click('[data-db="tm-toggle"]');
    assert.ok((await text(page, "#db-timer")).includes("일시정지"));
    let c = await cmd();
    assert.deepStrictEqual(c.from, { start: t.start, acc: 0, paused: false });
    assert.strictEqual(c.to.paused, true); assert.ok(c.to.acc >= 65 && c.to.acc < 75);
    await page.evaluate(([p, v]) => window.__emit(p, v), [LIVE, { ...liveDoc(t), cmds: { phone: c } }]);
    await page.click('[data-db="tm-toggle"]');
    assert.ok((await text(page, "#db-timer")).includes("측정 중"));
    c = await cmd(); assert.deepStrictEqual(c.from, { start: t.start, acc: 0, paused: false }); assert.strictEqual(c.to.paused, false);
    await page.evaluate(([p, v]) => window.__emit(p, v), [LIVE, { ...liveDoc(t), cmds: { phone: c } }]);
    await page.click('[data-db="tm-stop"]');
    await page.waitForSelector("#db-timer", { state: "hidden" });
    assert.strictEqual((await cmd()).to.stop, true);
    assert.ok((await writes(page)).every(w => w.p === LIVE));
    assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "폰: 태블릿에서 누른 것을 누른 시각 기준으로 반영하고, 지난 명령은 무시해요"() {
    const syncCfg = JSON.stringify({ mode: "google", uid: "u1", deviceId: "phone", lastRev: 0 });
    const start = Date.now() - 600e3;
    const local = { ...sample(), timer: { taskId: "t1", start, acc: 0, paused: false } };
    const { page, errors, ctx } = await open("", { ls: { "habit-tracker-sync": syncCfg, "habit-tracker-onboarded": "1", "habit-tracker-tutorial-v3": "1", "habit-tracker-v4": JSON.stringify(local) } });
    await page.waitForTimeout(1500);
    const send = (from, to, at) => page.evaluate(([p, v]) => window.__emit(p, { ...window.__docs[p], ...v }), [LIVE, { cmds: { phone: { from, to, at } } }]);
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("habit-tracker-v4")));
    await send({ start: start - 1, acc: 0, paused: false }, { start, acc: 5, paused: true }, Date.now());
    await page.waitForTimeout(300);
    assert.strictEqual((await saved()).timer.paused, false);
    const from = { start, acc: 0, paused: false };
    await send(from, { start, acc: 300, paused: true }, start + 300e3);
    await page.waitForTimeout(300);
    assert.deepStrictEqual((await saved()).timer, { taskId: "t1", start, acc: 300, paused: true });
    await send({ start, acc: 300, paused: true }, { start, acc: 300, paused: true, stop: true }, Date.now());
    await page.waitForTimeout(500);
    const d = await saved();
    assert.ok(!d.timer);
    assert.strictEqual(d.tasks.find(x => x.id === "t1").spent, 300);
    assert.strictEqual((await writes(page)).filter(w => w.p === LIVE).at(-1).v.devices.phone.timer, null);
    assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "태블릿: 따로 설치되는 앱이고, ?tablet 없이 열면 일반 앱이에요"() {
    const { page, ctx } = await open("?tablet", { docs: { [DATA]: dataDoc(sample()) } });
    assert.strictEqual(await page.getAttribute('link[rel="manifest"]', "href"), "tablet.webmanifest");
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, "tablet.webmanifest")));
    assert.deepStrictEqual([m.id, m.start_url, m.name], ["./?tablet", "./?tablet", "습관 대시보드"]);
    await page.click('[data-db="install"]');
    assert.ok((await text(page, "#db-note")).includes("홈 화면에 추가"));
    await page.goto(base);
    assert.strictEqual(await page.locator("#dash").count(), 0);
    assert.strictEqual(await page.getAttribute('link[rel="manifest"]', "href"), "manifest.webmanifest");
    await ctx.close();
  },
  async "태블릿: 로그인 실패 이유가 화면에 남아요"() {
    const { page, ctx } = await open("?tablet", { signedOut: true, clock: true });
    await page.click('#db-login [data-db="login"]');
    await page.clock.runFor(60000);
    assert.ok((await text(page, "#db-note")).includes("auth/test-blocked"));
    await ctx.close();
  },
  async "폰: 설정에서 태블릿 비밀번호를 만들어요"() {
    const syncCfg = JSON.stringify({ mode: "google", uid: "u1", email: "a@example.com", deviceId: "phone", lastRev: 0 });
    const { page, errors, ctx } = await open("", { ls: { "habit-tracker-sync": syncCfg, "habit-tracker-onboarded": "1", "habit-tracker-tutorial-v3": "1", "habit-tracker-v4": JSON.stringify(sample()) } });
    await page.waitForTimeout(1000);
    await page.evaluate(() => showSettings());
    await page.click("#modal-body >> text=계정·동기화");
    await page.fill("#tpw", "short");
    await page.click('[data-act="tpw-save"]');
    assert.ok((await text(page, "#tpw-msg")).includes("8자"));
    await page.fill("#tpw", "right-pass-1");
    await page.click('[data-act="tpw-save"]');
    await page.waitForSelector("text=만들었어요");
    assert.deepStrictEqual(await page.evaluate(() => window.__calls), [["link", "a@example.com", "right-pass-1"]]);
    assert.strictEqual(await page.inputValue("#tpw"), "");
    assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes("right-pass-1"));
    assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "태블릿: 이메일과 태블릿 비밀번호로 로그인해요"() {
    const { page, errors, ctx } = await open("?tablet", { signedOut: true });
    await page.fill("#db-email", "a@example.com");
    await page.fill("#db-pass", "wrong-pass");
    await page.press("#db-pass", "Enter");
    await page.waitForSelector("text=맞지 않아요");
    await page.fill("#db-pass", "right-pass-1");
    await page.click("#db-form button");
    await page.waitForTimeout(500);
    assert.deepStrictEqual((await page.evaluate(() => window.__calls)).at(-1), ["signin", "a@example.com", "right-pass-1"]);
    assert.strictEqual(await page.inputValue("#db-pass"), "");
    assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes("right-pass-1"));
    assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "태블릿: 압축해서 저장한 큰 기록(gz)도 보여 줘요"() {
    const gz = require("zlib").gzipSync(JSON.stringify(sample())).toString("base64");
    const { page, errors, ctx } = await open("?tablet", { docs: { [DATA]: { rev: 1, gz } } });
    await page.waitForSelector("text=기말고사", { timeout: 5000 });
    assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "태블릿: live 권한이 없고 날씨가 안 되고 기록이 비어도 화면이 나와요"() {
    const empty = { ...sample(), habits: [], tasks: [], extraClasses: [], ddays: [] };
    const { page, errors, ctx } = await open("?tablet", { docs: { [DATA]: dataDoc(empty) }, deny: [LIVE], weather: false });
    await page.waitForSelector("text=타이머를 받지 못해요");
    const all = await text(page, "#dash");
    assert.ok(all.includes("아직 습관이 없어요") && all.includes("날씨를 불러오지 못했어요"));
    assert.deepStrictEqual(errors, []); await ctx.close();
  }
};

(async () => {
  const server = http.createServer((q, r) => {
    const f = path.join(ROOT, decodeURIComponent(q.url.split("?")[0]).replace(/^\/$/, "/index.html"));
    fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { "content-type": f.endsWith(".html") ? "text/html; charset=utf-8" : "text/plain" }); r.end(b); });
  });
  await new Promise(ok => server.listen(0, ok));
  base = `http://localhost:${server.address().port}/`;
  browser = await chromium.launch();
  let failed = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { await fn(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, "\n ", e.message.split("\n").slice(0, 4).join("\n  ")); }
  }
  await browser.close(); server.close(); process.exit(failed ? 1 : 0);
})();

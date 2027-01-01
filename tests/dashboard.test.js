// 실행: node tests/dashboard.test.js  (Firebase 와 날씨는 가짜로 바꿔 끼워요)
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");

const STUB = {
  "firebase-app": "export const initializeApp = () => ({});",
  "firebase-auth": `const user = { uid: "u1", email: "a@example.com", getIdToken: async () => "tok" };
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
async function open(query, { docs = {}, deny = [], ls = {}, weather = true, clock = false, signedOut = false, before = null, viewport = { width: 1280, height: 800 } } = {}) {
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
  if (before) await before(ctx);
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", e => errors.push(e.message));
  if (clock) await page.clock.install();
  await page.goto(base + query);
  return { ctx, page, errors };
}
// Claude 로 보내는 요청은 가짜 서버가 받아 적어요
async function openClaude({ status = 200, ls = {}, docs = {}, query = "", inbox = [] } = {}) {
  const calls = [], acks = [], state = { ...sample(), notes: { [day(0)]: "비밀일기" }, workouts: [{ id: "w1", date: day(0), minutes: 77, memo: "운동메모" }], focusLog: { [day(0)]: 4321 } };
  state.tasks.push({ id: "t2", name: "오래된 숙제", category: "life", due: day(-40), done: true, doneAt: day(-40) });
  const o = await open(query, { docs, viewport: { width: 390, height: 800 }, ls: { "habit-tracker-sync": JSON.stringify({ mode: "google", uid: "u1", email: "a@example.com", deviceId: "phone", lastRev: 0 }),
    "habit-tracker-onboarded": "1", "habit-tracker-tutorial-v3": "1", "habit-tracker-v4": JSON.stringify(state), "habit-tracker-openai-key": "sk-SECRETKEY123", "habit-tracker-ddays": JSON.stringify(state.ddays), ...ls },
    before: ctx => ctx.route("https://*.workers.dev/**", r => {
      const q = r.request(), cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
      if (new URL(q.url()).pathname === "/inbox" && q.method() !== "OPTIONS") {
        if (q.method() === "PUT") acks.push(JSON.parse(q.postData()).done);
        return r.fulfill({ status, headers: cors, body: JSON.stringify(q.method() === "GET" ? { ok: true, items: inbox } : { ok: true }) });
      }
      if (q.method() !== "OPTIONS") calls.push({ m: q.method(), auth: q.headers().authorization, body: q.postData() });
      r.fulfill({ status: q.method() === "OPTIONS" ? 204 : status, headers: cors, body: q.method() === "OPTIONS" ? "" : "{}" });
    }) });
  const settings = async () => { await o.page.evaluate(() => { document.querySelectorAll("#inst,#gate,#onb,#tut").forEach(x => x.remove()); showSettings(); }); await o.page.click('.sg-row:has-text("계정·동기화")'); };
  return { ...o, calls, acks, settings };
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
  async "Claude: 처음에는 꺼져 있고 아무것도 보내지 않아요"() {
    const { page, calls, errors, ctx, settings } = await openClaude();
    await settings();
    assert.strictEqual(await page.isChecked("#claude-on"), false);
    await page.evaluate(() => save()); await page.waitForTimeout(6000);
    assert.deepStrictEqual(calls, []); assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "Claude: 켜면 할 일·일정·습관만 보내고, 바뀌면 다시 보내고, 끄면 지워요"() {
    const { page, calls, errors, ctx, settings } = await openClaude();
    await page.evaluate(() => save()); await page.waitForTimeout(3500);
    await settings(); await page.click("#claude-on");
    await page.waitForSelector("text=Claude가 볼 수 있어요", { timeout: 10000 });
    assert.deepStrictEqual(calls.map(c => c.m), ["GET", "PUT"]);
    assert.ok(calls.every(c => c.auth === "Bearer tok") && !calls[0].body);
    const { rev, data } = JSON.parse(calls[1].body);
    assert.ok(rev > 0);
    assert.deepStrictEqual(Object.keys(data).sort(), ["ddays", "habits", "rules", "savedAt", "schedule", "tasks", "timeZone", "version"]);
    assert.deepStrictEqual(data.tasks.map(t => [t.name, t.category, t.due]), [["수학 문제집", "생활", day(1)]]);
    assert.strictEqual(data.schedule.extra[0].name, "영어 보강"); assert.strictEqual(data.schedule.weekly[0].name, "학교");
    assert.strictEqual(data.ddays[0].name, "기말고사"); assert.deepStrictEqual(data.habits[0].done, { [day(0)]: true });
    for (const s of ["SECRETKEY", "비밀일기", "운동메모", "4321", "a@example.com", "u1"]) assert.ok(!calls[1].body.includes(s), s);
    await page.waitForTimeout(5000); assert.strictEqual(calls.length, 2, "바뀐 게 없으면 더 보내지 않아요");
    await page.evaluate(() => restoreBackup(JSON.stringify({ ...backupObject(), tasks: [{ id: "n1", name: "새 숙제", category: "life", due: "2030-01-02" }] })));
    await page.waitForTimeout(13000);
    assert.strictEqual(JSON.parse(calls.at(-1).body).data.tasks[0].name, "새 숙제");
    assert.strictEqual(await page.evaluate(() => JSON.parse(window.__docs["users/u1/app/prefs"].json)["habit-tracker-claude"]), "u1", "다른 기기도 켜져요");
    const n = calls.length; await page.click("#claude-on"); await page.waitForTimeout(500);
    assert.strictEqual(calls[n].m, "DELETE"); assert.strictEqual(await page.isChecked("#claude-on"), false);
    await page.evaluate(() => save()); await page.waitForTimeout(6000);
    assert.strictEqual(calls.length, n + 1); assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "Claude: 계정 동기화가 계속 밀려 있어도 켜자마자 보내요"() {
    // 끝낸 표시를 한 뒤 지운 할 일이 남으면 동기화가 늘 '올릴 것 있음' 상태예요
    const pend = { "habit-tracker-pending-task-completion": JSON.stringify({ gone: { done: true, doneAt: day(0), token: "x" } }) };
    const { page, calls, errors, ctx, settings } = await openClaude({ ls: pend });
    await page.evaluate(() => save()); await page.waitForTimeout(3000);
    await settings(); await page.click("#claude-on"); await page.waitForTimeout(1500);
    assert.deepStrictEqual(calls.slice(0, 2).map(c => c.m), ["GET", "PUT"]);
    await page.waitForTimeout(8000);
    assert.ok(calls.length <= 3, "너무 자주 보내지 않아요: " + calls.length);
    assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "Claude: 부탁한 할 일과 습관이 한 번만 들어가고, 되돌릴 수 있어요"() {
    const ls = { "habit-tracker-claude": "u1", "habit-tracker-pref-base": JSON.stringify({ uid: "u1", ls: { "habit-tracker-claude": "u1" } }) };
    const inbox = [
      { id: 4, kind: "task", data: { name: "수학 <b>숙제</b>", due: "2030-01-02", category: "생활", priority: "high", est: 20, done: true, id: "t1", evil: 1 } },
      { id: 5, kind: "habit", data: { name: "책 읽기", type: "number", unit: "쪽", target: 10, goal: { mode: "weekly", n: 4 } } },
      { id: 6, kind: "settings", data: { name: "x" } }, { id: 7, kind: "task", data: {} }];
    const { page, acks, calls, errors, ctx } = await openClaude({ ls, inbox });
    await page.waitForSelector("text=Claude가 2개를 추가했어요", { timeout: 10000 });
    const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("habit-tracker-v4")));
    let s = await state();
    assert.strictEqual(s.tasks.length, 3); assert.strictEqual(s.habits.length, 2);
    assert.strictEqual(s.tasks.find(t => t.id === "t1").name, "수학 문제집", "있던 할 일은 그대로예요");
    const t = s.tasks.find(t => t.id === "claude4"), h = s.habits.find(h => h.id === "claude5");
    assert.deepStrictEqual([t.name, t.due, t.category, t.priority, t.est, t.done, t.evil], ["수학 <b>숙제</b>", "2030-01-02", "life", "high", 20, false, undefined]);
    assert.deepStrictEqual([h.type, h.target, h.unit, h.goal.mode, h.goal.n], ["number", 10, "쪽", "weekly", 4]);
    await page.waitForTimeout(400); assert.deepStrictEqual(acks, [[4, 5, 6, 7]]);
    await page.click("text=되돌리기"); s = await state();
    assert.deepStrictEqual([s.tasks.length, s.habits.length], [2, 1]);
    await page.evaluate(() => { claudeInAt = 0; }); await page.waitForTimeout(3000);   // 다 넣었다는 알림이 안 닿아서 또 와도
    s = await state(); assert.deepStrictEqual([s.tasks.length, s.habits.length], [2, 1], "되돌린 것은 다시 안 들어가요");
    await page.waitForTimeout(8000); assert.ok(calls.some(c => c.m === "PUT"));
    assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "Claude: 반복 숙제는 생성 요일이 되어야 생기고, 되돌리면 같이 없어져요"() {
    const ls = { "habit-tracker-claude": "u1", "habit-tracker-pref-base": JSON.stringify({ uid: "u1", ls: { "habit-tracker-claude": "u1" } }) };
    const wd = new Date().getDay(), rule = (id, c, d, o) => ({ id, kind: "rule", data: { name: "숙제" + id, category: "생활", createDay: c % 7, dueDay: d % 7, ...o } });
    const inbox = [rule(1, wd, wd + 2), rule(2, wd + 1, wd + 3), rule(3, wd + 6, wd + 1, { from: day(-1) }), rule(4, 9, "x"), { id: 5, kind: "rule", data: { name: "요일 없음" } }];
    const { page, errors, ctx } = await openClaude({ ls, inbox });
    await page.waitForSelector("text=Claude가 3개를 추가했어요", { timeout: 10000 });
    const state = () => page.evaluate(() => JSON.parse(localStorage.getItem("habit-tracker-v4")));
    let s = await state();
    assert.deepStrictEqual(s.rules.map(r => r.name), ["숙제1", "숙제2", "숙제3"]);
    assert.deepStrictEqual(s.tasks.filter(t => t.ruleId).map(t => [t.name, t.due]).sort(), [["숙제1", day(2)], ["숙제3", day(1)]]);
    await page.click("text=되돌리기"); s = await state();
    assert.deepStrictEqual([s.rules.length, s.tasks.filter(t => t.ruleId).length], [0, 0]);
    assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "Claude: 매주 일정, 보강, D-Day 도 들어가고 되돌릴 수 있어요"() {
    const ls = { "habit-tracker-claude": "u1", "habit-tracker-pref-base": JSON.stringify({ uid: "u1", ls: { "habit-tracker-claude": "u1" } }) };
    const inbox = [{ id: 1, kind: "block", data: { name: "기타 연습", kind: "other", days: [1, 3], start: "20:00", end: "21:00" } },
      { id: 2, kind: "extra", data: { name: "지트", date: day(3), start: "9:00", end: "10:30" } }, { id: 3, kind: "dday", data: { name: "졸업식", date: day(20) } },
      { id: 4, kind: "block", data: { name: "요일 없음", days: [], start: "20:00", end: "21:00" } }, { id: 5, kind: "extra", data: { name: "거꾸로", date: day(3), start: "10:00", end: "09:00" } },
      { id: 6, kind: "dday", data: { name: "날짜 없음" } }, { id: 7, kind: "constructor", data: { name: "x" } }];
    const { page, calls, acks, errors, ctx } = await openClaude({ ls, inbox });
    await page.waitForSelector("text=Claude가 3개를 추가했어요", { timeout: 10000 });
    const state = () => page.evaluate(() => ({ ...JSON.parse(localStorage.getItem("habit-tracker-v4")), dd: JSON.parse(localStorage.getItem("habit-tracker-ddays")) }));
    let s = await state();
    assert.deepStrictEqual(s.settings.plan.blocks.map(b => b.name), ["학교", "저녁 식사", "기타 연습"]); assert.deepStrictEqual(s.settings.plan.blocks[2].days, [1, 3]);
    assert.deepStrictEqual(s.extraClasses.map(x => [x.name, x.start, x.end]), [["영어 보강", "17:00", "18:00"], ["지트", "09:00", "10:30"]]);
    assert.deepStrictEqual(s.dd.map(d => d.name), ["기말고사", "졸업식"]);
    await page.click("text=되돌리기"); s = await state();
    assert.deepStrictEqual([s.settings.plan.blocks.length, s.extraClasses.length, s.dd.length], [2, 1, 1]);
    assert.strictEqual(acks.length, 1); assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "Claude: 꺼져 있으면 아무것도 넣지 않아요"() {
    const { page, acks, ctx } = await openClaude({ inbox: [{ id: 1, kind: "task", data: { name: "몰래" } }] });
    await page.waitForTimeout(5000);
    assert.ok(!(await page.evaluate(() => localStorage.getItem("habit-tracker-v4"))).includes("몰래")); assert.deepStrictEqual(acks, []); await ctx.close();
  },
  async "Claude: 다른 계정이면 내용은 보내지 않고 켜지지 않아요"() {
    const { page, calls, errors, ctx, settings } = await openClaude({ status: 403 });
    await settings(); await page.click("#claude-on");
    await page.waitForSelector("text=이 계정은 연결할 수 없어요");
    await page.waitForTimeout(4500);
    assert.deepStrictEqual(calls.map(c => [c.m, c.body]), [["GET", null]]);
    assert.strictEqual(await page.isChecked("#claude-on"), false); assert.deepStrictEqual(errors, []); await ctx.close();
  },
  async "Claude: 예전 버전 기기가 설정을 저장해도 꺼지지 않고, 다른 계정에는 켜진 상태가 넘어가지 않아요"() {
    const ls = { "habit-tracker-claude": "u1", "habit-tracker-pref-base": JSON.stringify({ uid: "u1", ls: { "habit-tracker-claude": "u1" } }) };
    let o = await openClaude({ ls, docs: { "users/u1/app/prefs": { json: JSON.stringify({ "habit-tracker-theme": "dark" }), deviceId: "old" } } });
    await o.page.evaluate(() => save()); await o.page.waitForTimeout(6000);
    assert.strictEqual(await o.page.evaluate(() => localStorage.getItem("habit-tracker-claude")), "u1");
    assert.strictEqual(o.calls.at(-1).m, "PUT"); assert.deepStrictEqual(o.errors, []); await o.ctx.close();
    o = await openClaude({ ls: { "habit-tracker-claude": "u9" } });
    await o.page.evaluate(() => save()); await o.page.waitForTimeout(6000);
    assert.deepStrictEqual(o.calls, []); await o.ctx.close();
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
  const only = process.argv[2] || "";   // 이름 일부를 주면 그 검사만 해요
  for (const [name, fn] of Object.entries(tests).filter(([n]) => n.includes(only))) {
    try { await fn(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, "\n ", e.message.split("\n").slice(0, 4).join("\n  ")); }
  }
  await browser.close(); server.close(); process.exit(failed ? 1 : 0);
})();

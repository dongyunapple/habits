// 실행: npm i --no-save jsdom && node tests/sync.test.js  (기기끼리 합치기, 반복 숙제, 여행 기간, 빠른 입력, 알림 검사)
const { JSDOM, VirtualConsole } = require("jsdom");
const fs = require("fs"), path = require("path"), assert = require("assert");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8").replace(/<script src=[^>]*><\/script>/g, "");
const wait = ms => new Promise(r => setTimeout(r, ms));
const cats = [{ id: "study", name: "공부" }, { id: "health", name: "운동·건강" }, { id: "life", name: "생활" }];
const base = (o = {}) => ({ habits: [], categories: cats, subjects: ["수학"], tasks: [], rules: [], workouts: [], settings: {}, notes: {}, ...o });
const T = (id, name, o = {}) => ({ id, name, category: "life", due: "2030-01-01", done: false, ...o });
async function open(state, now = "2027-01-04T10:00:00") {   // 2027-01-04 는 월요일
  const errors = [], vc = new VirtualConsole(); vc.on("jsdomError", e => { if (!/Not implemented|Could not parse CSS/.test(e.message)) errors.push(e.message); });
  const dom = new JSDOM(html, { url: "https://example.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) {
    const R = w.Date, skew = new Date(now).getTime() - Date.now(); w.Date = class extends R { constructor(...a) { a.length ? super(...a) : super(R.now() + skew); } static now() { return R.now() + skew; } };
    w.matchMedia = q => ({ matches: false, media: q, addEventListener() {}, addListener() {}, removeEventListener() {} });
    w.Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {}, addEventListener() {} }); w.Element.prototype.getAnimations = () => []; w.Element.prototype.scrollIntoView = w.Element.prototype.scrollTo = () => {};
    w.scrollTo = () => {}; w.ResizeObserver = w.IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} }; w.CSS = { supports: () => true, escape: s => s }; w.fetch = () => Promise.reject(new Error("offline"));
    for (const k of ["habit-tracker-onboarded", "habit-tracker-tutorial-v3"]) w.localStorage.setItem(k, "1"); w.localStorage.setItem("habit-tracker-v4", JSON.stringify(state));
  } });
  const w = dom.window; await wait(120);
  const j = s => JSON.parse(w.eval(`JSON.stringify(${s})`));
  return { w, j, run: s => w.eval(s), merge: (b, l, r) => j(`(() => { const c = []; return { m: mergeSyncBackup(${JSON.stringify(b)}, ${JSON.stringify(l)}, ${JSON.stringify(r)}, c), c }; })()`), close() { assert.deepStrictEqual(errors, []); w.close(); } };
}
const tests = {
  async "같은 할일을 양쪽에서 고쳐도 다른 기기의 새 기록은 남아요"() {
    const o = await open(base()); const b = o.j("backupObject()"); b.tasks = [T("t1", "가"), T("t2", "나")];
    const l = { ...b, tasks: [T("t1", "가-PC"), T("t2", "나")], subjects: ["수학", "과학"], notes: { "2027-01-01": "PC" } };
    const r = { ...b, tasks: [T("t1", "가-폰"), T("n1", "폰 새 할일")], subjects: ["수학", "영어"], notes: { "2027-01-01": "폰" } };
    const { m, c } = o.merge(b, l, r);
    assert.deepStrictEqual(m.tasks.map(x => x.name), ["가-PC", "폰 새 할일"]); assert.deepStrictEqual(c, ["tasks.t1.name"]);
    assert.deepStrictEqual(m.subjects, ["수학", "과학", "영어"]); assert.strictEqual(m.notes["2027-01-01"], "PC / 폰"); o.close();
  },
  async "바뀐 게 없으면 올릴 것도 없어요"() {
    const o = await open(base({ tasks: [T("t1", "가")] })); o.run("syncCfg.baseline = JSON.parse(JSON.stringify(backupObject()))"); assert.strictEqual(o.run("localChangesPending()"), false);
    o.run(`S.tasks[0].memo = "x"`); assert.strictEqual(o.run("localChangesPending()"), true); o.close();
  },
  async "집중 시간은 더하고, 팔굽혀펴기는 많이 한 쪽, 지우기와 고치기가 겹치면 남겨요"() {
    const o = await open(base()); const b = { ...o.j("backupObject()"), focusLog: { "2027-01-04": 600 }, tasks: [T("t1", "가"), T("t2", "나")] }, goal = { id: "g", name: "p", start: "2027-01-01", end: "2027-12-31", k: "2027-01-01", n: 2, step: 1, cap: 0, set: 10 };
    b.plus = { goal, log: {} };
    const l = { ...b, focusLog: { "2027-01-04": 900 }, plus: { goal, log: { "2027-01-02": { n: 2, g: 2 } } }, tasks: [T("t2", "나")] };
    const r = { ...b, focusLog: { "2027-01-04": 1200 }, plus: { goal, log: { "2027-01-02": { n: 1, g: 2 } } }, tasks: [T("t1", "가 고침")] };
    const { m, c } = o.merge(b, l, r); assert.strictEqual(m.focusLog["2027-01-04"], 1500); assert.strictEqual(m.plus.log["2027-01-02"].n, 2); assert.deepStrictEqual(m.tasks.map(x => x.name), ["가 고침"]); assert.deepStrictEqual(c, []); o.close();
  },
  async "처음 로그인한 새 기기의 기본값이 계정의 시간표를 바꾸지 않아요"() {
    const o = await open(base({ tasks: [T("z", "새 기기 할일")] })); const l = o.j("backupObject()");
    const r = { ...o.j("backupObject()"), tasks: [T("a", "계정 할일")], categories: [cats[0], { id: "x", name: "동아리" }] }; r.settings = { ...r.settings, plan: { ...r.settings.plan, wake: "06:30", blocks: [{ id: "pb1", name: "학교", kind: "school", days: [1], start: "09:00", end: "15:00" }] } };
    const { m } = o.merge(null, l, r); assert.deepStrictEqual(m.tasks.map(x => x.name).sort(), ["계정 할일", "새 기기 할일"]);
    assert.deepStrictEqual(m.settings.plan.blocks.map(b => b.start), ["09:00"]); assert.strictEqual(m.settings.plan.wake, "06:30"); assert.deepStrictEqual(m.categories.map(c => c.id).sort(), ["life", "study", "x"]); o.close();
  },
  async "반복 숙제는 두 기기가 따로 만들어도 하나이고, 끝내거나 지운 것이 되살아나지 않아요"() {
    const rule = { id: "r1", name: "단어", category: "study", createDay: 1, dueDay: 4, active: true, lastGen: "2027-01-03", seeded: true };
    const o = await open(base({ rules: [rule] })), l = o.j("backupObject()"), b = { ...l, tasks: [], rules: [{ ...l.rules[0], lastGen: "2027-01-03" }] };
    assert.deepStrictEqual(l.tasks.map(x => [x.id, x.due]), [["r1-2027-01-04", "2027-01-07"]]);
    assert.strictEqual(o.merge(b, l, l).m.tasks.length, 1);
    const done = { ...l, tasks: [{ ...l.tasks[0], done: true, doneAt: "2027-01-04", memo: "끝" }] }; let m = o.merge(b, l, done).m; assert.deepStrictEqual([m.tasks.length, m.tasks[0].done, m.tasks[0].doneAt, m.tasks[0].memo], [1, true, "2027-01-04", "끝"]);
    assert.strictEqual(o.merge(b, l, { ...l, tasks: [] }).m.tasks.length, 0, "다른 기기에서 지운 숙제");
    m = o.merge(b, l, { ...l, tasks: [{ ...l.tasks[0], id: "oldid" }] }).m; assert.deepStrictEqual(m.tasks.map(x => x.id), ["oldid"], "예전 버전이 만든 숙제"); o.close();
  },
  async "여행 중에는 반복 숙제를 만들지 않고, 마감은 여행 뒤 첫 수업으로 미뤄요"() {
    const R = (id, c, d, subject = "") => ({ id, name: id, category: "study", subject, createDay: c, dueDay: d, active: true, lastGen: "2027-01-04", seeded: true });
    const o = await open(base({ breaks: [{ id: "v", name: "방학", start: "2027-01-06", end: "2027-03-04", all: false }, { id: "b", name: "여행", start: "2027-01-07", end: "2027-01-11", all: true }],
      rules: [R("tue", 2, 4, "수학"), R("wed", 3, 3), R("thu", 4, 6, "수학"), R("sat", 6, 2, "수학"), R("plain", 3, 5)], settings: { plan: { blocks: [{ id: "a", name: "수학학원", kind: "academy", days: [2, 4, 6], start: "13:00", end: "18:00" }] } } }), "2027-01-12T09:00:00");
    assert.deepStrictEqual(o.j("S.tasks.map(x => [x.id, x.due])").sort(), [["plain-2027-01-06", "2027-01-12"], ["tue-2027-01-05", "2027-01-12"], ["tue-2027-01-12", "2027-01-14"], ["wed-2027-01-06", "2027-01-06"]]); o.close();
  },
  async "반복 숙제를 멈췄다 다시 켜도 같은 주에 두 번 생기지 않아요"() {
    const o = await open(base()); o.run(`S.rules.push({ id: "q", name: "숙제", category: "life", createDay: 1, dueDay: 4, priority: "normal", est: null, memo: "", active: true, lastGen: key(addDays(today(), -1)), seeded: false }); seedRule(S.rules[0]); generateRecurring(); S.tasks[0].done = true; S.tasks[0].doneAt = key(today()); seedRule(S.rules[0]); generateRecurring()`);
    assert.deepStrictEqual(o.j("S.tasks.map(x => x.id)"), ["q-2027-01-04", "q-2027-01-11"]); o.close();
  },
  async "빠른 입력이 날짜 말을 알아들어요"() {
    const o = await open(base()), q = s => { const r = o.j(`parseQuick(${JSON.stringify(s)})`); return [r.name, r.due]; };
    for (const [s, name, due] of [["내일모레까지 국어 숙제", "국어 숙제", "2027-01-06"], ["내일 모레 청소", "청소", "2027-01-06"], ["내일까지 국어 숙제", "국어 숙제", "2027-01-05"], ["모레 국어", "국어", "2027-01-06"], ["다다음 주 화요일 과학 수행평가", "과학 수행평가", "2027-01-19"], ["다음 주 화요일 과학", "과학", "2027-01-12"],
      ["2주 뒤 발표", "발표", "2027-01-18"], ["일주일 뒤까지 책 반납", "책 반납", "2027-01-11"], ["3일 뒤 병원", "병원", "2027-01-07"], ["금욜까지 수학", "수학", "2027-01-08"], ["이번 주 토요일 영어", "영어", "2027-01-09"], ["1/31 영어", "영어", "2027-01-31"], ["2주차 과제", "2주차 과제", "2027-01-04"], ["일 정리", "일 정리", "2027-01-04"]]) assert.deepStrictEqual(q(s), [name, due], s);
    o.close();
  },
  async "안드로이드처럼 new Notification 이 막혀도 서비스 워커로 알려요"() {
    const o = await open(base()); o.run(`window.Notification = class { constructor() { throw new TypeError("Illegal constructor"); } }; Notification.permission = "granted"; window.__n = [];
      Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration: async () => ({ active: {}, showNotification: async (t, p) => { __n.push([t, p.body]); } }) } })`);
    assert.strictEqual(await o.run(`sendNotif("수학학원", "곧 시작")`), true); assert.deepStrictEqual(o.j("__n"), [["수학학원", "곧 시작"]]);
    o.run(`navigator.serviceWorker.getRegistration = async () => undefined`); assert.strictEqual(await o.run(`sendNotif("a", "b")`), false); await o.run("testNotif()"); assert.ok(o.w.document.querySelector("#toast-stack").textContent.includes("보낼 수 없어요")); o.close();
  }
};
(async () => { let bad = 0; for (const [n, f] of Object.entries(tests)) { try { await f(); console.log("PASS", n); } catch (e) { bad++; console.log("FAIL", n, "\n ", e.message); } } process.exit(bad ? 1 : 0); })();

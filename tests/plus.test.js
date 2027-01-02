// 실행: npm i --no-save jsdom && node tests/plus.test.js  (팔굽혀펴기 하루 1개 더 검사. 화면 배치는 눈으로 봐야 해요)
const { JSDOM, VirtualConsole } = require("jsdom");
const fs = require("fs"), path = require("path"), assert = require("assert");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8").replace(/<script src=[^>]*><\/script>/g, "");
const KEY = "habit-tracker-v4", pad = n => String(n).padStart(2, "0"), iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = off => { const d = new Date(); d.setDate(d.getDate() + off); return iso(d); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const old = () => ({
  habits: [{ id: "h1", name: "운동 30분", type: "check", target: 1, category: "health", goal: { mode: "daily", days: [] }, done: { [day(-1)]: true } }],
  categories: [{ id: "health", name: "운동·건강" }, { id: "life", name: "생활" }], subjects: [], rules: [], settings: {}, tasks: [{ id: "t1", name: "책 반납", category: "life", due: day(1), done: false }],
  workouts: [{ id: "w1", date: day(-3), minutes: 30, dist: 4, incline: 0, memo: "" }], homeWorkouts: [{ id: "a", date: day(-2), name: "내 운동", reps: 0, minutes: 5 }], homeExercises: ["내 운동"],
  move: { goal: { name: "매일 나가기", start: day(-5), end: day(300), min: 10, time: "20:00", cue: "", homeOk: true }, log: { [day(-4)]: { t: "out", min: 12, at: "20:10" } } }
});
const goal = (o = {}) => ({ id: "g1", name: "팔굽혀펴기 하루 1개 더", start: day(-10), end: day(200), k: day(-10), n: 1, step: 1, cap: 0, set: 10, jump: false, easy: false, ...o });
const plus = (g, log = {}) => ({ ...old(), plus: { goal: goal(g), log } });
async function open(state, { still = false, off = null, now = null } = {}) {
  const errors = [], vc = new VirtualConsole(); vc.on("jsdomError", e => { if (!/Not implemented|Could not parse CSS/.test(e.message)) errors.push(e.message); });
  const dom = new JSDOM(html, { url: "https://example.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) {
    if (now) { const R = w.Date, skew = new Date(now).getTime() - Date.now(); w.Date = class extends R { constructor(...a) { a.length ? super(...a) : super(R.now() + skew); } static now() { return R.now() + skew; } }; }
    w.matchMedia = q => ({ matches: still && q.includes("reduced-motion: reduce"), media: q, addEventListener() {}, addListener() {}, removeEventListener() {} });
    w.__anim = 0; w.Element.prototype.animate = () => { w.__anim++; return { finished: Promise.resolve(), cancel() {}, addEventListener() {} }; }; w.Element.prototype.getAnimations = () => []; w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.Element.prototype.scrollBy = () => {}; w.scrollTo = () => {};
    w.ResizeObserver = w.IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} }; w.CSS = { supports: () => true, escape: s => s }; w.fetch = () => Promise.reject(new Error("offline"));
    for (const k of ["habit-tracker-onboarded", "habit-tracker-tutorial-v3"]) w.localStorage.setItem(k, "1"); if (off) w.localStorage.setItem("habit-tracker-menus", JSON.stringify(off)); if (state) w.localStorage.setItem(KEY, JSON.stringify(state));
  } });
  const w = dom.window, d = w.document, run = s => w.eval(s); await wait(150);
  const $ = q => d.querySelector(q), click = q => { const e = typeof q === "string" ? $(q) : q; assert.ok(e, "없음: " + q); e.click(); };
  const set = (id, v) => { const e = d.getElementById(id); assert.ok(e, id); e.value = v; e.dispatchEvent(new w.Event("input", { bubbles: true })); e.dispatchEvent(new w.Event("change", { bubbles: true })); };
  const clean = () => d.querySelectorAll("#inst,#gate,#onb,#tut").forEach(x => x.remove());
  return { w, d, run, $, click, set, errors, clean, go() { clean(); click('.tab[data-tab="workout"]'); }, card: () => $(".pu-card").textContent, j: s => JSON.parse(run(`JSON.stringify(${s})`)),
    saved: () => JSON.parse(w.localStorage.getItem(KEY)), toast: () => [...d.querySelectorAll("#toast-stack .toast-item")].at(-1), close: () => { assert.deepStrictEqual(errors, []); w.close(); } };
}
const tests = {
  async "시작하기 전에는 예전 기록이 그대로이고 저장할 것도 없어요"() {
    const o = await open(old()); o.run("save()"); const a = o.saved(), b = old(); assert.strictEqual(a.plus, null);
    for (const k of ["homeWorkouts", "homeExercises", "move"]) assert.deepStrictEqual(a[k], b[k]); assert.strictEqual(a.habits[0].done[day(-1)], true); assert.strictEqual(a.workouts.length, 1); assert.strictEqual(a.tasks.length, 1);
    o.clean(); assert.ok(!o.$(".pu-mini")); o.go(); assert.ok(o.card().includes("시작하기")); o.close();
  },
  async "두 번 누르면 1개부터 시작하고, 다 하면 내일은 2개예요"() {
    const o = await open(old()); o.go(); o.click('[data-act="mv-pset"]'); assert.ok(o.$("#pg-pv").textContent.includes("12월 31일"));
    o.click('[data-act="mv-psave"]'); const p = o.saved().plus; assert.deepStrictEqual([p.goal.n, p.goal.step, p.goal.start, p.goal.jump, p.goal.cap], [1, 1, day(0), false, 0]);
    assert.ok(o.card().includes("오늘은 1개")); assert.deepStrictEqual([...o.d.querySelectorAll(".pu-bars b")].map(b => b.textContent).slice(1, 4), ["2", "3", "4"], "앞으로 할 개수를 미리 보여 줘요"); o.click('.pu-card [data-act="mv-padd"]');
    assert.deepStrictEqual(o.saved().plus.log, { [day(0)]: { n: 1, g: 1 } }); assert.ok(o.card().includes("오늘 1개 완료")); assert.ok(o.card().includes("내일은 2개예요")); assert.ok(o.w.__anim > 2);
    o.toast().querySelector("button").click(); assert.deepStrictEqual(o.saved().plus.log, {}); assert.ok(o.card().includes("오늘은 1개"));
    assert.deepStrictEqual(o.saved().homeWorkouts, old().homeWorkouts); assert.strictEqual(o.run("moveOn(key(today()))"), null, "나가기 챌린지는 따로 세요"); o.close();
  },
  async "빠지거나 쉬어도 개수가 줄거나 밀리지 않아요"() {
    const log = { [day(-6)]: { n: 4, g: 4 }, [day(-5)]: { n: 5, g: 5 }, [day(-4)]: { rest: true }, [day(-2)]: { n: 3, g: 6 } };
    const o = await open(plus({}, log)); assert.strictEqual(o.run("puTarget(key(today()))"), 6);
    assert.deepStrictEqual(o.j("puStats()"), { days: 2, rest: 1, sum: 12 }); o.go(); assert.ok(o.card().includes("밀린 건 안 해도 돼요"));
    o.click('[data-act="mv-prest"]'); assert.ok(o.card().includes("내일은 6개부터 이어가요")); assert.deepStrictEqual(o.saved().plus.log[day(0)], { rest: true });
    o.click('[data-act="mv-punrest"]'); assert.ok(o.card().includes("오늘은 6개")); o.close();
    const j = await open(plus({ jump: true }, log)); assert.strictEqual(j.run("puTarget(key(today()))"), 10); j.close();
  },
  async "많아지면 나눠서 하고, 더한 만큼 쌓여요"() {
    const o = await open(plus({ n: 24, k: day(0) })); o.go(); assert.deepStrictEqual(o.j("puNow().sets"), [8, 8, 8]); assert.strictEqual(o.d.querySelectorAll(".pu-sets i").length, 3);
    const add = () => o.click('.pu-card .primary[data-act="mv-padd"]'); add(); assert.ok(o.card().includes("16개 남았어요")); assert.strictEqual(o.d.querySelectorAll(".pu-sets .on").length, 1); add(); add();
    assert.deepStrictEqual(o.saved().plus.log[day(0)], { n: 24, g: 24 }); assert.ok(o.card().includes("내일은 25개예요"));
    for (const [t, s] of [[1, 10], [10, 10], [11, 10], [364, 10], [364, 30], [7, 5]]) { const a = o.j(`puSplit(${t},${s})`); assert.strictEqual(a.reduce((x, y) => x + y), t); assert.ok(Math.max(...a) <= s && Math.max(...a) - Math.min(...a) <= 1); }
    o.close();
  },
  async "목표보다 더 해도 다음 날은 1개만 늘고, 날짜를 눌러 고칠 수 있어요"() {
    const o = await open(plus({}, { [day(-1)]: { n: 30, g: 7 } })); assert.strictEqual(o.run("puTarget(key(today()))"), 8); o.go();
    o.click(`.pu-bars [data-k="${day(-2)}"]`); assert.ok(o.$("#modal-body").textContent.includes("이날 목표는 1개")); o.click('[data-act="mv-pstep"][data-d="1"]'); o.click('[data-act="mv-pstep"][data-d="1"]'); o.click('[data-act="mv-pdsave"]');
    assert.deepStrictEqual(o.saved().plus.log[day(-2)], { n: 2, g: 1 }); assert.strictEqual(o.run("puTarget(key(today()))"), 8);
    assert.ok([...o.d.querySelectorAll(".pu-bars button")].filter(b => b.dataset.k > day(0)).every(b => b.disabled)); o.close();
  },
  async "화살표로 지난 7일을 넘겨 보고, 더 없으면 꺼져요"() {
    const o = await open(plus({})); o.go(); const b = d => o.$(`.pu-wh [data-d="${d}"]`), first = () => o.$(".pu-bars button").dataset.k;
    assert.ok(b(-1).querySelector("svg path") && b(1).querySelector("svg path")); assert.ok(!b(-1).disabled && b(1).disabled); const k = first(); b(-1).click(); assert.ok(first() < k && !b(1).disabled && b(-1).disabled); b(1).click(); assert.strictEqual(first(), k); o.close();
  },
  async "설정에서 오늘 개수, 늘리는 수, 최대를 바꿔요"() {
    const o = await open(plus({}, { [day(-1)]: { n: 7, g: 7 }, [day(0)]: { n: 2, g: 8 } })); o.go(); o.click('.pu-card [data-act="mv-pset"]'); assert.strictEqual(o.$("#pg-c").value, "8");
    o.set("pg-c", "0"); o.click('[data-act="mv-psave"]'); assert.ok(o.$("#err").textContent); o.set("pg-c", "20"); o.set("pg-x", "10"); o.click('[data-act="mv-psave"]'); assert.ok(o.$("#err").textContent.includes("최대"));
    o.set("pg-x", "21"); o.set("pg-p", "2"); o.click('[data-act="mv-psave"]'); assert.strictEqual(o.run("modalKind"), null);
    assert.deepStrictEqual(o.saved().plus.log[day(0)], { n: 2, g: 20 }); assert.deepStrictEqual(o.saved().plus.log[day(-1)], { n: 7, g: 7 }); o.run("puLog(key(today()),{n:20,g:20},'')"); assert.strictEqual(o.run("puTarget(key(addDays(today(),1)))"), 21);
    o.click('.pu-card [data-act="mv-pset"]'); o.set("pg-n", "새 이름"); o.click('[data-act="mv-psave"]'); assert.ok(o.card().includes("새 이름")); assert.strictEqual(o.run("puTarget(key(addDays(today(),1)))"), 21);
    o.click('.pu-card [data-act="mv-pset"]'); o.click('[data-act="mv-pstop"]'); o.click('[data-act="mv-pstop"]'); assert.strictEqual(o.saved().plus.goal, null); assert.strictEqual(Object.keys(o.saved().plus.log).length, 2); o.toast().querySelector("button").click(); assert.ok(o.saved().plus.goal); o.close();
  },
  async "1월 2일에 1개로 시작해 안 빠지면 12월 31일에는 364개예요"() {
    const o = await open(old(), { now: "2027-01-02T12:00:00" }); o.go(); o.click('[data-act="mv-pset"]'); assert.ok(o.$("#pg-pv").textContent.includes("하루 364개")); o.click('[data-act="mv-psave"]');
    o.run("for (let k = '2027-01-02'; k < '2027-12-31'; k = key(addDays(parseKey(k), 1))) S.plus.log[k] = { n: puTarget(k), g: puTarget(k) }"); assert.strictEqual(o.run("puTarget('2027-12-31')"), 364); o.close();
  },
  async "홈 타일에서 바로 기록하고, 운동을 숨기면 안 보여요"() {
    const o = await open(plus({ n: 3, k: day(0) })); o.clean(); assert.ok(o.$(".pu-mini").textContent.includes("오늘은 3개")); o.click('.pu-mini [data-act="mv-padd"]'); assert.ok(o.$(".pu-mini").textContent.includes("오늘 3개 완료")); o.click(".pu-go"); assert.ok(o.$(".pu-card")); o.close();
    const h = await open(plus({ n: 3, k: day(0) }), { off: { workout: true } }); h.clean(); assert.ok(!h.$(".pu-mini") && !h.$(".pu-card")); assert.ok(!h.run("summarizeLife()").includes("팔굽혀펴기")); h.run("save()"); assert.strictEqual(h.saved().plus.goal.n, 3); h.close();
  },
  async "하는 법 그림이 나오고 쉽게를 기억해요. 동작 줄이기도 지켜요"() {
    const o = await open(plus({})); o.go(); o.click('[data-act="mv-phow"]'); assert.ok(o.$("#modal-body .mo svg")); await wait(120); assert.strictEqual(o.run("moSims.size"), 1); o.click('[data-act="mv-peasy"][data-v="1"]'); assert.ok(o.$("#modal-body h2").textContent.includes("무릎")); assert.strictEqual(o.saved().plus.goal.easy, true);
    o.run("closeModal()"); await wait(120); assert.strictEqual(o.run("moSims.size"), 0); o.close();
    const s = await open(plus({ k: day(0) }), { still: true }); s.go(); const n = s.w.__anim; s.click('.pu-card [data-act="mv-padd"]'); assert.strictEqual(s.$(".mv-pop"), null); s.click('.pu-card [data-act="mv-phow"]'); assert.strictEqual(s.d.querySelectorAll("#modal-body .mo-2 svg").length, 2); s.close();
  },
  async "백업과 동기화에 들어가고, 예전 기기 기록이 와도 안 지워져요"() {
    const o = await open(plus({}, { [day(-1)]: { n: 1, g: 1 } })), p = o.j("S.plus"), b = o.j("backupObject()"); assert.deepStrictEqual(b.plus, p); const prev = { ...b }; delete prev.plus;
    assert.strictEqual(o.run(`restoreBackup(${JSON.stringify(JSON.stringify(prev))})`), ""); assert.deepStrictEqual(o.saved().plus, p);
    const m = (x, y, z) => o.j(`mergeSyncBackup(${JSON.stringify(x)}, ${JSON.stringify(y)}, ${JSON.stringify(z)})`); assert.deepStrictEqual(m(prev, b, prev).plus, p); assert.deepStrictEqual(m(prev, { ...b, plus: null }, b).plus, p);
    const l = { ...b, plus: { ...p, log: { ...p.log, [day(0)]: { n: 2, g: 2 } } } }, r = { ...b, plus: { ...p, log: { ...p.log, [day(-2)]: { rest: true } } } }; assert.strictEqual(Object.keys(m(b, l, r).plus.log).length, 3);
    const c = o.run("JSON.stringify(claudeData())"); assert.ok(!c.includes("plus") && !c.includes("팔굽혀펴기")); o.close();
  },
  async "Claude가 보낸 목표는 한 번만 들어가고, 있던 목표는 안 바꿔요"() {
    const it = { id: 9, kind: "plus", data: { name: "팔굽혀펴기 하루 1개 더", start: day(0), end: day(300), n: 1, step: 1 } };
    for (const st of [old(), plus({ n: 50, k: day(0) })]) {
      const o = await open(st); o.w.localStorage.setItem("habit-tracker-claude", "u"); await wait(50);
      o.run(`syncCfg = { mode: "google", uid: "u", baseline: null }; prefReady = "u"; fbApi = { auth: {} }; window.__c = []; claudeCall = async (m, b, p) => { __c.push([m, b, p || ""]); return { ok: true, items: ${JSON.stringify([it])} }; }; syncOn = () => true;`);
      Object.defineProperty(o.d, "visibilityState", { value: "visible", configurable: true }); const go = async () => { await o.w.eval("claudeInAt = 0; claudeInbox()"); };
      await go(); const c = o.j("__c"); assert.ok(c[0][2].includes("plus"), "앱이 plus 를 받을 수 있다고 알려요"); assert.deepStrictEqual(c[1].slice(0, 2), ["PUT", '{"done":[9]}']);
      const g = o.saved().plus.goal; assert.deepStrictEqual([g.id, g.n, g.k], st.plus ? ["g1", 50, day(0)] : ["claude9", 1, day(0)]);
      if (!st.plus) { assert.ok(o.toast().textContent.includes("팔굽혀펴기 하루 1개 더")); o.toast().querySelector("button").click(); assert.strictEqual(o.saved().plus, null); await go(); assert.strictEqual(o.saved().plus, null, "되돌린 것은 다시 안 들어와요"); } o.close();
    }
  },
  async "AI 작업으로 기록하고 바꿔요"() {
    const o = await open(old()); const act = a => o.j(`(() => { const r = []; aiMore(${JSON.stringify(a.type)}, ${JSON.stringify(a)}, { ok: t => r.push(t), fail: t => r.push("X " + t), okD: isKey, num: v => v == null || v === "" || isNaN(+v) ? null : +v, tk: key(today()), nstr: cut, find() {}, touchLS() {}, touchTiles() {}, opts: {} }); save(); return r; })()`);
    assert.ok(act({ type: "log_pushups", count: 3 })[0].startsWith("X")); act({ type: "set_pushups", today: 4, step: 2 }); assert.deepStrictEqual([o.saved().plus.goal.n, o.saved().plus.goal.step], [4, 2]);
    act({ type: "log_pushups", count: 4 }); assert.strictEqual(o.run("puTarget(key(addDays(today(),1)))"), 6); assert.ok(o.run("summarizeLife()").includes("오늘 목표 4개")); assert.ok(act({ type: "log_pushups", count: 4, date: day(1) })[0].startsWith("X")); assert.ok(act({ type: "set_pushups", step: 9 })[0].startsWith("X")); o.close();
  },
  async "망가진 값이 와도 열리고, 끝난 목표는 다시 시작할 수 있어요"() {
    for (const v of ["x", [], { goal: 3, log: [] }, { goal: { start: "a" } }, { goal: null, log: { x: { n: 1 } } }]) { const o = await open({ ...old(), plus: v }); assert.strictEqual(o.run("S.plus"), null); o.go(); o.close(); }
    const o = await open(plus({ n: -4, step: 99, cap: "z", set: 7, name: '<img src=x onerror="1">' }, { [day(-1)]: { n: 1e9, g: "a" }, [day(-2)]: { n: 0 } })); assert.deepStrictEqual(o.j("[S.plus.goal.n, S.plus.goal.step, S.plus.goal.cap, S.plus.goal.set]"), [1, 1, 0, 10]); o.go(); assert.ok(!o.$(".pu-card img")); o.close();
    const e = await open(plus({ start: day(-9), end: day(-1), k: day(-9) }, { [day(-3)]: { n: 1, g: 1 } })); e.clean(); assert.ok(!e.$(".pu-mini")); e.go(); assert.ok(e.card().includes("목표를 마쳤어요")); e.click('.pu-card [data-act="mv-pset"]'); e.click('[data-act="mv-psave"]'); assert.strictEqual(e.run("puTarget(key(today()))"), 1); assert.strictEqual(e.saved().plus.goal.start, day(0)); e.close();
    const b = await open(plus({ start: day(3), k: day(3), n: 5 })); b.go(); assert.ok(b.card().includes("3일 뒤 5개부터")); assert.ok(!b.$('.pu-card [data-act="mv-padd"]')); b.close();
  }
};
(async () => {
  let failed = 0; const only = process.argv[2] || "";
  for (const [name, fn] of Object.entries(tests).filter(([n]) => n.includes(only))) { try { await fn(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, "\n ", String(e.stack).split("\n").slice(0, 7).join("\n  ")); } }
  process.exit(failed ? 1 : 0);
})();

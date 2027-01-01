// 실행: npm i --no-save jsdom && node tests/moves.test.js  (브라우저 없이 집 운동 기능만 검사해요. 화면 배치는 눈으로 봐야 해요)
const { JSDOM, VirtualConsole } = require("jsdom");
const fs = require("fs"), path = require("path"), assert = require("assert");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8").replace(/<script src=[^>]*><\/script>/g, "");
const KEY = "habit-tracker-v4", pad = n => String(n).padStart(2, "0");
const day = off => { const d = new Date(); d.setDate(d.getDate() + off); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// v6.5.0 에서 쓰던 기록: 이제 목록에 없는 운동 이름과 챌린지가 들어 있어요
const old = () => ({
  habits: [{ id: "h1", name: "운동 30분", type: "check", target: 1, category: "health", goal: { mode: "daily", days: [] }, done: { [day(-1)]: true } }],
  categories: [{ id: "health", name: "운동·건강" }, { id: "life", name: "생활" }], subjects: [], rules: [], settings: {}, tasks: [{ id: "t1", name: "수학", category: "life", due: day(1), done: false }],
  workouts: [{ id: "w1", date: day(-3), minutes: 30, dist: 4, incline: 0, memo: "" }],
  homeWorkouts: [{ id: "a", date: day(-1), name: "5분 코어", reps: 0, minutes: 5 }, { id: "b", date: day(-2), name: "데드버그", reps: 20, minutes: 0 }],
  homeExercises: ["5분 코어", "데드버그"],
  move: { goal: { name: "하루도 빠짐없이 나가기", start: day(-5), end: day(300), min: 10, time: "20:00", cue: "", homeOk: true }, log: { [day(-4)]: { t: "out", min: 12, at: "20:10" } } }
});
const wait = ms => new Promise(r => setTimeout(r, ms));
async function open(state, { still = false } = {}) {
  const errors = [], vc = new VirtualConsole(); vc.on("jsdomError", e => { if (!/Not implemented|Could not parse CSS/.test(e.message)) errors.push(e.message); });
  const dom = new JSDOM(html, { url: "https://example.test/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) {
    w.matchMedia = q => ({ matches: still && q.includes("reduced-motion: reduce"), media: q, addEventListener() {}, addListener() {}, removeEventListener() {} });
    w.Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {}, addEventListener() {} }); w.Element.prototype.getAnimations = () => []; w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.Element.prototype.scrollBy = () => {}; w.scrollTo = () => {};
    w.ResizeObserver = w.IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} }; w.CSS = { supports: () => true, escape: s => s }; w.fetch = () => Promise.reject(new Error("offline"));
    for (const k of ["habit-tracker-onboarded", "habit-tracker-tutorial-v3"]) w.localStorage.setItem(k, "1"); if (state) w.localStorage.setItem(KEY, JSON.stringify(state));
  } });
  const w = dom.window, d = w.document, run = s => w.eval(s); await wait(150);
  const $ = q => d.querySelector(q), click = q => { const e = typeof q === "string" ? $(q) : q; assert.ok(e, "없음: " + q); e.click(); };
  const saved = () => JSON.parse(w.localStorage.getItem(KEY)), toast = () => [...d.querySelectorAll("#toast-stack .toast-item")].at(-1).textContent;
  const go = () => { d.querySelectorAll("#inst,#gate,#onb,#tut").forEach(x => x.remove()); click('.tab[data-tab="workout"]'); };
  return { w, d, run, $, click, saved, toast, go, errors, row: id => `.mx[data-x="${id}"]`, close: () => w.close() };
}
const tests = {
  async "예전 기록은 그대로 남고, 새 운동 이름이 나와요"() {
    const o = await open(old()); o.go();
    const t = o.$("#list").textContent; for (const s of ["내 운동", "스트레칭과 점프", "팔굽혀펴기", "스쿼트"]) assert.ok(t.includes(s), s);
    for (const s of ["데드버그", "버드독"]) assert.ok(!t.includes(s), s);
    o.run("save()"); const a = o.saved(), b = old();
    assert.deepStrictEqual(a.homeWorkouts, b.homeWorkouts); assert.deepStrictEqual(a.homeExercises, b.homeExercises); assert.deepStrictEqual(a.move, b.move);
    assert.strictEqual(a.workouts.length, 1); assert.strictEqual(a.habits[0].done[day(-1)], true); assert.strictEqual(a.moves, null);
    o.click('[data-act="workout-mode"][data-id="home"]'); assert.ok(o.$("#list").textContent.includes("데드버그"));
    assert.deepStrictEqual(o.errors, []); o.close();
  },
  async "운동마다 그림, 하는 법 두 줄, 조심할 것이 있어요"() {
    const o = await open(old());
    const bad = o.run(`JSON.stringify(Object.keys(EX).flatMap(id => [0, 1].filter(e => !e || EX[id].e).filter(e => { const x = exOf(id, e), [a, b] = moEnds(x.m), A = JSON.stringify(moBones(a)), B = JSON.stringify(moBones(b)); return x.h.length !== 2 || !x.x || /NaN|null|undefined/.test(A + B) || A === B; }).map(e => id + e)))`);
    assert.deepStrictEqual(JSON.parse(bad), []);
    const used = JSON.parse(o.run("JSON.stringify(ROUTINES.flatMap(r => r.s.map(x => x[0])))")), all = JSON.parse(o.run("JSON.stringify(Object.keys(EX))"));
    assert.deepStrictEqual(used.filter(x => !all.includes(x)), []); assert.deepStrictEqual(all.filter(x => !used.includes(x) && x !== "fly"), []);
    assert.ok(!o.run("routine('calm').s.concat(routine('full').s).some(x => EX[x[0]].g === 'jump')")); o.close();
  },
  async "운동을 고르고 저장해요. 필수는 뺄 수 없어요"() {
    const o = await open(old()); o.go(); o.click('[data-act="mv-xopen"]');
    assert.ok(o.$("#mx-sum").textContent.startsWith("운동 7개"));
    o.click(o.row("push") + " .mx-c"); assert.ok(o.toast().includes("팔굽혀펴기는 필수")); assert.ok(o.$(o.row("push")).classList.contains("on"));
    o.click(o.row("push") + " .mx-m"); assert.ok(o.toast().includes("3개 이상")); assert.ok(o.$(o.row("push") + " .mx-m").classList.contains("on"));
    o.click(o.row("cobra") + " .mx-c"); o.click(o.row("cobra") + " .mx-m"); o.click(o.row("push") + " .mx-m"); o.click(o.row("push") + " .mx-c");
    assert.ok(!o.$(o.row("push")).classList.contains("on"));
    o.click('[data-act="mv-xs"][data-v="40"]'); o.click('[data-act="mv-xt"][data-v="2"]');
    o.click(o.row("plank") + " .mx-n"); assert.strictEqual(o.d.querySelectorAll(".mo svg").length, 1); o.click('[data-act="mv-xe"][data-v="1"]'); assert.ok(o.$(o.row("plank") + " strong").textContent.includes("무릎 대고"));
    o.click('[data-act="mv-xsave"]');
    await wait(100); assert.strictEqual(o.run("moSims.size"), 0, "닫으면 그림도 멈춰요");
    assert.deepStrictEqual(o.saved().moves, { ids: ["squat", "plank", "situp", "reach", "cobra", "fold"], must: ["squat", "plank", "cobra"], easy: ["plank"], sec: 40, sets: 2 });
    assert.strictEqual(o.run("routine('my').s.map(x => x[0]).join()"), "march,squat,plank,situp,squat,plank,situp,reach,cobra,fold");
    assert.deepStrictEqual(o.saved().homeWorkouts, old().homeWorkouts);
    const again = await open(o.saved()); again.go(); again.click('[data-act="mv-xopen"]'); assert.ok(again.$(again.row("cobra") + " .mx-m").classList.contains("on"));
    assert.deepStrictEqual([...o.errors, ...again.errors], []); o.close(); again.close();
  },
  async "저장하지 않고 닫으면 한 번 더 묻고 바뀌지 않아요"() {
    const o = await open(old()); o.go(); o.click('[data-act="mv-xopen"]'); o.click(o.row("lunge") + " .mx-c");
    o.run("tryCloseModal()"); assert.strictEqual(o.run("modalKind"), "mvpick"); o.run("tryCloseModal()"); assert.strictEqual(o.run("modalKind"), null);
    o.run("save()"); assert.strictEqual(o.saved().moves, null); assert.deepStrictEqual(o.errors, []); o.close();
  },
  async "하는 동안 그림이 나오고, 쉽게로 바꿔도 시간이 이어지고, 끝나면 기록돼요"() {
    const o = await open(old()); o.go(); o.click('[data-act="mv-rt"][data-id="my"]');
    assert.ok(o.$("#rtPlay").textContent.includes("제자리 걷기")); const d0 = o.$("#rtPlay .mo-l").getAttribute("d"); await wait(500); assert.notStrictEqual(o.$("#rtPlay .mo-l").getAttribute("d"), d0);
    o.click('[data-act="mv-rtn"]'); o.click('[data-act="mv-rtn"]'); assert.ok(o.$(".rt-n").textContent.includes("팔굽혀펴기")); assert.ok(o.$(".rt-k").textContent.includes("필수"));
    o.click('[data-act="mv-rtn"]'); o.run("rt.left = 12"); o.click('[data-act="mv-rte"]'); assert.strictEqual(o.$(".rt-n").textContent, "무릎 대고 팔굽혀펴기"); assert.ok(o.run("rt.left") > 11); assert.deepStrictEqual(o.saved().moves.easy, ["push"]);
    o.run("while (rt) rtNext()");
    const h = o.saved().homeWorkouts; assert.strictEqual(h.length, 3); assert.deepStrictEqual([h[2].name, h[2].date], ["내 운동", day(0)]); assert.ok(h[2].minutes >= 4);
    assert.strictEqual(o.run("moveOn(key(today())).t"), "home"); assert.strictEqual(o.$("#rtPlay"), null); await wait(100); assert.strictEqual(o.run("moSims.size"), 0);
    assert.deepStrictEqual(o.errors, []); o.close();
  },
  async "동작 줄이기를 켜면 처음과 끝 자세를 멈춘 그림으로 보여 줘요"() {
    const o = await open(old(), { still: true }); o.go(); o.click('[data-act="mv-rt"][data-id="grow"]');
    assert.strictEqual(o.d.querySelectorAll("#rtPlay .mo-2 svg").length, 2); assert.strictEqual(o.d.querySelectorAll("#rtPlay .mo").length, 0); assert.deepStrictEqual(o.errors, []); o.close();
  },
  async "백업과 동기화에 고른 운동이 들어가고, 예전 기기 기록이 와도 지워지지 않아요"() {
    const o = await open(old()), m = { ids: ["push", "squat", "plank"], must: ["push", "squat", "plank"], easy: [], sec: 20, sets: 1 };
    o.run(`S.moves = ${JSON.stringify(m)}; save()`); const b = JSON.parse(o.run("JSON.stringify(backupObject())")); assert.deepStrictEqual(b.moves, m);
    const prev = { ...b }; delete prev.moves; assert.strictEqual(o.run(`restoreBackup(${JSON.stringify(JSON.stringify(prev))})`), ""); assert.deepStrictEqual(o.saved().moves, m);
    const merged = JSON.parse(o.run(`JSON.stringify(mergeSyncBackup(${JSON.stringify(prev)}, ${JSON.stringify(b)}, ${JSON.stringify(prev)}))`)); assert.deepStrictEqual(merged.moves, m);
    assert.ok(!o.run("JSON.stringify(claudeData())").includes("moves")); assert.deepStrictEqual(o.errors, []); o.close();
  },
  async "망가진 값이 들어와도 기본으로 돌아가요"() {
    for (const v of ["x", [], { ids: "a" }, { ids: ["push", "없는것"] }, { ids: ["constructor", "__proto__", "push"] }]) { const o = await open({ ...old(), moves: v }); assert.strictEqual(o.run("S.moves"), null); o.go(); assert.deepStrictEqual(o.errors, []); o.close(); }
    const o = await open({ ...old(), moves: { ids: ["fold", "push", "squat", "push"], must: ["lunge"], easy: ["fold", "push"], sec: 999, sets: 50 } });
    assert.deepStrictEqual(JSON.parse(o.run("JSON.stringify(S.moves)")), { ids: ["push", "squat", "fold"], must: ["push", "squat", "fold"], easy: ["push"], sec: 30, sets: 3 }); o.close();
  }
};
(async () => {
  let failed = 0; const only = process.argv[2] || "";
  for (const [name, fn] of Object.entries(tests).filter(([n]) => n.includes(only))) { try { await fn(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, "\n ", String(e.stack).split("\n").slice(0, 6).join("\n  ")); } }
  process.exit(failed ? 1 : 0);
})();

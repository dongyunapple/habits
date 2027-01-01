// 실행: npm i --no-save jsdom && node tests/menus.test.js  (메뉴 보이기·숨기기 검사. 화면 배치는 눈으로 봐야 해요)
const { JSDOM, VirtualConsole } = require("jsdom");
const fs = require("fs"), path = require("path"), assert = require("assert");
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8").replace(/<script src=[^>]*><\/script>/g, "");
const KEY = "habit-tracker-v4", MENU = "habit-tracker-menus", pad = n => String(n).padStart(2, "0");
const day = off => { const d = new Date(); d.setDate(d.getDate() + off); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const ALL = [0, 1, 2, 3, 4, 5, 6];
// 예전 버전 기록: 과목, 반복 숙제, 학교, 학원, 보강, 출석, 러닝, 홈 운동, 챌린지가 모두 들어 있어요
const old = () => ({
  habits: [{ id: "h1", name: "물 마시기", type: "check", target: 1, category: "life", goal: { mode: "daily", days: [] }, done: { [day(-1)]: true } },
    { id: "h2", name: "영단어", type: "check", target: 1, category: "study", subject: "영어", goal: { mode: "daily", days: [] }, done: {} }],
  categories: [{ id: "study", name: "공부" }, { id: "health", name: "운동·건강" }, { id: "life", name: "생활" }], subjects: ["수학", "영어"],
  rules: [{ id: "r1", name: "오답 정리", category: "study", subject: "수학", createDay: 1, dueDay: 5, active: true, lastGen: day(0), seeded: true }],
  tasks: [{ id: "t1", name: "문제집 10쪽", category: "study", subject: "수학", due: day(0), est: 30, done: false }, { id: "t2", name: "장보기", category: "life", due: day(0), est: 30, done: false }],
  workouts: [{ id: "w1", date: day(-3), minutes: 30, dist: 4, incline: 0, memo: "" }], homeWorkouts: [{ id: "a", date: day(-1), name: "스쿼트", reps: 20, minutes: 0 }], homeExercises: ["스쿼트"],
  settings: { plan: { wake: "00:05", sleep: "23:55", blocks: [{ id: "b1", name: "학교", kind: "school", days: ALL, start: "08:30", end: "15:00" }, { id: "b2", name: "가나학원", kind: "academy", subject: "영어", note: "단어장", days: ALL, start: "17:00", end: "19:00" },
    { id: "b3", name: "저녁 식사", kind: "meal", days: ALL, start: "19:00", end: "19:30" }, { id: "b4", name: "모임", kind: "other", subject: "영어", days: ALL, start: "20:00", end: "21:00" }] } },
  extraClasses: [{ id: "x1", name: "가나학원", date: day(1), start: "10:00", end: "11:00" }], classDays: { ["b2|" + day(-1)]: { s: "done", note: "" } }, breaks: [{ id: "k1", name: "겨울방학", start: day(20), end: day(30), all: false }],
  move: { goal: { name: "하루도 빠짐없이 나가기", start: day(-5), end: day(300), min: 10, time: "21:30", cue: "", homeOk: true }, log: { [day(-4)]: { t: "out", min: 12, at: "20:10" } } }
});
const wait = ms => new Promise(r => setTimeout(r, ms));
async function open(state, ls = {}, { fresh = false, url = "https://example.test/" } = {}) {
  const errors = [], vc = new VirtualConsole(); vc.on("jsdomError", e => { if (!/Not implemented|Could not parse CSS/.test(e.message)) errors.push(e.message); });
  const dom = new JSDOM(html, { url, runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) {
    w.matchMedia = q => ({ matches: false, media: q, addEventListener() {}, addListener() {}, removeEventListener() {} });
    w.Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {}, addEventListener() {} }); w.Element.prototype.getAnimations = () => []; w.Element.prototype.scrollIntoView = () => {}; w.Element.prototype.scrollTo = () => {}; w.scrollTo = () => {};
    w.ResizeObserver = w.IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} }; w.CSS = { supports: () => true, escape: s => s }; w.fetch = () => Promise.reject(new Error("offline"));
    if (!fresh) for (const k of ["habit-tracker-onboarded", "habit-tracker-tutorial-v3"]) w.localStorage.setItem(k, "1");
    w.localStorage.setItem("habit-tracker-home-hidden", "[]");
    for (const [k, v] of Object.entries(ls)) w.localStorage.setItem(k, v);
    if (state) w.localStorage.setItem(KEY, JSON.stringify(state));
  } });
  const w = dom.window, d = w.document, run = s => w.eval(s); await wait(150);
  const $ = q => d.querySelector(q), click = q => { const e = typeof q === "string" ? $(q) : q; assert.ok(e, "없음: " + q); e.click(); };
  const go = t => click(`.tab[data-tab="${t}"]`), text = () => $("#list").textContent, body = () => $("#modal-body").textContent;
  const flip = id => { run('showSettings()'); click(`[data-act="spage"][data-p="메뉴 보이기·숨기기"]`); click("#menu-" + id); };
  if (!fresh) d.querySelectorAll("#inst,#gate,#onb,#tut").forEach(x => x.remove());
  return { w, d, run, $, click, go, text, body, flip, errors, saved: () => JSON.parse(w.localStorage.getItem(KEY)), ls: k => w.localStorage.getItem(k), rows: () => [...d.querySelectorAll(".sg-row .sg-t")].map(x => x.textContent), close: () => w.close() };
}
const STUDY = /공부|과목|숙제|학교|학원|보강|출석|수학 |영어|방학/;
const tests = {
  async "처음에는 모두 켜져 있고, 아무것도 저장하지 않아요"() {
    const o = await open(old()); assert.strictEqual(o.ls(MENU), null); assert.notStrictEqual(o.$('.tab[data-tab="workout"]').style.display, "none");
    for (const id of ["class", "subj", "move", "workout"]) assert.ok(o.$(`[data-tile="${id}"]`), id);
    o.run("showSettings()"); assert.deepStrictEqual(o.rows(), ["AI 연결 (OpenAI)", "카테고리", "공부 과목", "반복 숙제", "학교 시간", "메뉴 보이기·숨기기", "화면", "알림", "계정·동기화"]);
    assert.deepStrictEqual(o.errors, []); o.close();
  },
  async "공부·학원을 끄면 홈, 할일, 시간표, 설정, 사용법에서 사라져요"() {
    const o = await open(old()); o.flip("study"); assert.strictEqual(o.$("#menu-study").checked, false);
    assert.ok(o.$("#menu-msg").textContent.includes("학교, 가나학원") && o.$("#menu-msg").textContent.includes("반복 숙제 1개"));
    o.click('[data-act="sback"]'); assert.deepStrictEqual(o.rows(), ["AI 연결 (OpenAI)", "카테고리", "메뉴 보이기·숨기기", "화면", "알림", "계정·동기화"]);
    o.click('[data-act="spage"][data-p="카테고리"]'); assert.strictEqual(o.d.querySelectorAll('[data-act="rename"]').length, 2); o.run("closeModal()"); await wait(400);
    for (const id of ["class", "subj"]) assert.ok(!o.$(`[data-tile="${id}"]`), id); for (const id of ["move", "workout", "week"]) assert.ok(o.$(`[data-tile="${id}"]`), id);
    assert.ok(!o.$('[data-tile="week"] .wk span i')); assert.ok(!/학원/.test(o.text()), "홈");
    assert.ok(!/공부/.test(o.$('[data-tile="rings"]').textContent));
    o.go("task"); assert.ok(!/공부/.test(o.$("#filters").textContent)); assert.ok(o.text().includes("문제집 10쪽"), "적어 둔 할일은 그대로 보여요"); assert.ok(!o.$("#list").innerHTML.includes(">수학<"));
    o.click("#fab"); assert.ok(!STUDY.test(o.body()), "할일 폼: " + o.body()); assert.strictEqual(o.$("#t-cat").value, "life"); o.run("closeModal()"); await wait(400);
    o.run("openHabitForm(null)"); assert.ok(!STUDY.test(o.body()), "습관 폼"); o.run("closeModal()"); await wait(400);
    o.go("plan"); assert.ok(!/학원|학교/.test(o.text()), "시간표"); assert.ok(o.text().includes("저녁 식사") && o.text().includes("모임"));
    o.run("openPlanCfg()"); assert.ok(!STUDY.test(o.body()), "고정 일정"); o.run('openBlockForm("", "cfg")'); assert.ok(!STUDY.test(o.body()), "새 일정"); assert.strictEqual(o.$("#plb-k").value, "other"); o.run("closeModal()"); await wait(400);
    o.run(`openDay("${day(1)}")`); assert.ok(!STUDY.test(o.body()), "그날 보기"); o.run("openReport()"); assert.ok(!STUDY.test(o.body()), "리포트"); o.run("openMoveSetup()"); assert.ok(!STUDY.test(o.$("#modal-body").innerHTML), "챌린지");
    assert.ok(!STUDY.test(o.run("tutSlides().map(s => s.t + s.d + s.art).join(' ')")), "사용법"); assert.strictEqual(o.run("tutSlides().length"), 6);
    assert.deepStrictEqual(o.errors, []); o.close();
  },
  async "운동을 끄면 열려 있던 탭에서 홈으로 가고, 운동이 안 보여요"() {
    const o = await open(old()); o.go("workout"); o.flip("workout"); assert.strictEqual(o.run("tab"), "dash"); assert.strictEqual(o.$('.tab[data-tab="workout"]').style.display, "none"); assert.ok(o.$('.tab[data-tab="dash"]').classList.contains("on"));
    for (const id of ["move", "workout"]) assert.ok(!o.$(`[data-tile="${id}"]`), id); assert.ok(o.$('[data-tile="class"]'));
    o.run('tab = "workout"; render()'); assert.strictEqual(o.run("tab"), "dash");
    o.run("closeModal()"); await wait(400); o.go("plan"); assert.ok(!o.text().includes("빠짐없이"), "시간표의 운동 시간");
    o.run(`openDay("${day(0)}")`); assert.ok(!/운동/.test(o.body())); o.run("openReport()"); assert.ok(!/운동/.test(o.body()));
    const again = await open(o.saved(), { [MENU]: o.ls(MENU) }); assert.strictEqual(again.$('.tab[data-tab="workout"]').style.display, "none", "다시 열어도 숨겨져 있어요");
    assert.deepStrictEqual([...o.errors, ...again.errors], []); o.close(); again.close();
  },
  async "끄고 켜도 기록과 타일 자리는 그대로예요"() {
    const order = JSON.stringify(["today", "class", "week", "move", "workout", "subj"]), o = await open(old(), { "habit-tracker-home-order": order });
    o.run("save()"); const before = o.ls(KEY), tiles = () => [...o.d.querySelectorAll("[data-tile]")].map(x => x.dataset.tile), t0 = tiles(), home0 = o.$("#list").innerHTML;
    o.flip("study"); o.click("#menu-workout"); o.run("closeModal()"); for (const t of ["task", "plan", "dash"]) o.go(t); o.run("save()");
    assert.strictEqual(o.ls(KEY), before); assert.strictEqual(o.ls("habit-tracker-home-hidden"), "[]"); assert.strictEqual(o.ls("habit-tracker-home-order"), order);
    o.run('homeOrder = lastTileIds.slice(); saveHX()');   // 숨긴 동안 타일을 옮겨도 숨긴 타일의 자리가 남아요
    o.flip("study"); o.click("#menu-workout"); assert.deepStrictEqual(tiles(), t0); assert.strictEqual(o.$("#list").innerHTML, home0); assert.strictEqual(o.ls(KEY), before);
    assert.deepStrictEqual(o.errors, []); o.close();
  },
  async "이 기기에만 저장돼요 (동기화·백업·Claude 연결에 안 들어가요)"() {
    const o = await open(old(), { [MENU]: '{"study":true,"workout":true}' });
    assert.ok(!o.run(`PREF_KEYS.includes("${MENU}")`)); assert.ok(!o.run(`JSON.stringify(backupObject())`).includes("menuOff")); o.run("save()"); assert.ok(!/menu/i.test(JSON.stringify(o.saved())));
    const c = o.run("JSON.stringify(claudeData())"); for (const s of ["학교", "가나학원", "오답 정리", "수학"]) assert.ok(c.includes(s), s);
    assert.strictEqual(o.run("restoreBackup(JSON.stringify(backupObject()))") || "", ""); assert.ok(o.run("hid('study') && hid('workout')"));
    const t = await open(old(), { [MENU]: '{"study":true,"workout":true}' }, { url: "https://example.test/?tablet" }); assert.ok(!t.run("hid('study') || hid('workout')"), "태블릿 대시보드는 그대로예요");
    const bad = await open(old(), { [MENU]: "깨진 값" }); assert.ok(!bad.run("hid('study')"));
    assert.deepStrictEqual([...o.errors, ...bad.errors], []); [o, t, bad].forEach(x => x.close());
  },
  async "숨긴 동안 고치거나 추가해도 과목이 지워지거나 새 일정이 사라지지 않아요"() {
    const o = await open(old(), { [MENU]: '{"study":true,"workout":false}' });
    o.run('openTaskForm("t1")'); assert.strictEqual(o.$("#t-cat").value, "study"); o.run("saveTaskForm()"); assert.strictEqual(o.saved().tasks.find(x => x.id === "t1").subject, "수학");
    o.run('openBlockForm("b4", "plan")'); o.click('[data-act="plb-save"]'); assert.strictEqual(o.saved().settings.plan.blocks.find(b => b.id === "b4").subject, "영어");
    assert.strictEqual(o.run('parseQuick("내일 영어 숙제 사기").category'), "life"); o.run('S.subjects = ["수학"]'); assert.strictEqual(o.run('parseQuick("발표 보고서").subject'), "");
    o.run('aiApply([{type:"add_block",name:"요가",kind:"academy",days:[1],start:"10:00",end:"11:00"},{type:"add_task",name:"편지",category:"study"},{type:"add_subject",name:"물리"}])');
    assert.strictEqual(o.run('S.settings.plan.blocks.find(b => b.name === "요가").kind'), "other"); assert.strictEqual(o.run('S.tasks.find(x => x.name === "편지").category'), "life"); assert.ok(!o.run('S.subjects.includes("물리")'));
    o.run('S.categories = S.categories.filter(c => c.id !== "life")'); assert.strictEqual(o.run('fallbackCat("health").id'), "study"); assert.strictEqual(o.run("newCat()"), "health");
    o.run('S.categories.find(c => c.id === "study").name = "독서"'); assert.ok(o.run("shownCats().some(c => c.id === 'study')"), "이름을 바꿔 쓰면 보여요");
    assert.deepStrictEqual(o.errors, []); o.close();
  },
  async "AI에게 숨긴 메뉴를 알리고, 켜져 있으면 전과 같아요"() {
    const o = await open(old()); o.run('aiState.cur = "오늘 할 일 정리해 줘"'); const on = o.run("askPrompt()"); assert.ok(on.includes("add_homework") && on.includes("[운동]") && !on.includes("숨겼어요"));
    o.run('setMenu("study", true); setMenu("workout", true); render()'); const off = o.run("askPrompt()");
    for (const s of ["add_homework", "add_rule", "add_workout", "가나학원", "[운동]", "study=공부", "오답 정리"]) assert.ok(!off.includes(s), s);
    assert.ok(off.includes("공부·학원, 운동 메뉴를 숨겼어요") && off.includes("add_task") && off.includes("장보기")); o.close();
  },
  async "처음 설정에서 가정·육아를 고르면 공부 메뉴가 꺼진 채로 시작해요"() {
    for (const [role, goal, want] of [[2, 7, true], [2, 1, false], [0, 7, false], [1, 7, false]]) {
      const o = await open(null, {}, { fresh: true }); o.d.querySelectorAll("#gate").forEach(x => x.remove()); o.run("onbOpen()");
      o.click(`[data-o="role:${role}"]`); o.click('[data-o="next"]'); if (role === 0) o.click('[data-o="next"]'); o.click(`[data-o="goal:${goal}"]`); o.click('[data-o="next"]'); o.click('[data-o="finish"]'); await wait(50);
      assert.strictEqual(o.run("hid('study')"), want, `${role} ${goal}`); assert.strictEqual(o.run("hid('workout')"), false);
      if (want) { o.click("#toast-stack button"); assert.strictEqual(o.run("hid('study')"), false, "되돌리기"); }
      assert.deepStrictEqual(o.errors, []); o.close();
    }
  }
};
(async () => { let bad = 0; for (const [n, f] of Object.entries(tests)) try { await f(); console.log("✓ " + n); } catch (e) { bad++; console.log("✗ " + n + "\n  " + (e.stack || e).split("\n").slice(0, 6).join("\n  ")); } process.exit(bad ? 1 : 0); })();

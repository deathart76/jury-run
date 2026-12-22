"use strict";
// 미리보기 화면(dev/track.html)의 안내문과 누름 길이 표시 검사.
// 이 화면의 안내는 게임 안에서 플레이어가 보는 유일한 지시다. 그 지시가 실제 엔진과 맞는지, 표시 규칙이 바뀌지 않았는지 확인한다.
// 화면 쪽은 소스 문자열을 정규식으로 찾지 않고 페이지 스크립트를 가짜 화면(vm)에 올려 실제로 돌려서, 정보 패널에 나온 글자를 본다.
// (라운드 13: 정규식은 주석 속 호출도 "부른다"로 세어, 호출을 주석 처리해도 초록이었다.)
// 실행: node tools/check-dev-hud.cjs
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const Core = require("../core/dash.js");
const { RULES } = Core;

let passed = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) { passed++; return; }
  failures.push(name + (detail === undefined ? "" : " → " + JSON.stringify(detail)));
}

const html = readFileSync(resolve(__dirname, "../dev/track.html"), "utf8").replace(/<!--[\s\S]*?-->/g, "");   // HTML 주석 속 마크업은 화면에 없다

// ── 안내문(#note) ──
const noteMatch = /<span id="note"[^>]*>([^<]*)<\/span>/.exec(html);
check("안내문(#note)이 있다", !!noteMatch);
const note = noteMatch ? noteMatch[1] : "";
const tapAt = note.indexOf("톡"), fullAt = note.indexOf("끝까지");
check("안내문에 톡과 끝까지가 이 순서로 있다", tapAt >= 0 && fullAt > tapAt, { tapAt, fullAt });
const tapClause = note.slice(tapAt, fullAt);
const fullEnd = note.indexOf("머리 위 막대");
check("안내문에 머리 위 막대는 안 뛴다는 말이 있다", fullEnd > fullAt);
const fullClause = note.slice(fullAt, fullEnd > fullAt ? fullEnd : undefined);
// 안내문의 시간은 규칙의 틱 값에서 나온 숫자와 같아야 한다(0.07초 = tapMinTicks 4틱, 0.17초 = tapMaxTicks 10틱).
const secs = ticks => (ticks / Core.HZ).toFixed(2) + "초";
check("안내문의 톡 시간이 tapMinTicks 와 같다(" + secs(RULES.tapMinTicks) + ")", tapClause.includes(secs(RULES.tapMinTicks)), { tapClause });
check("안내문의 끝까지 시간이 tapMaxTicks 와 같다(" + secs(RULES.tapMaxTicks) + ")", fullClause.includes(secs(RULES.tapMaxTicks)), { fullClause });
check("안내문이 머리 위 막대는 안 뛰라고 적는다", note.includes("머리 위 막대는 안 뛰기"), { note });
// 안내문 원문을 고정한다. 위의 검사는 낱말·숫자만 보므로 부등호 방향이나 조언이 뒤집힌 문장은 통과한다(라운드 13 T2).
// 안내문을 일부러 고칠 때는 이 값도 함께 고친다(그때 위의 실엔진 검사가 새 문장을 다시 확인한다).
const EXPECTED_NOTE = "직접 뛰기: 스페이스 또는 화면 누르기 — 톡(아주 짧게, 0.07초 이하) = 창틀·고리 · 끝까지(0.17초 이상) = 벽·울타리·구덩이 · 머리 위 막대는 안 뛰기 · 어중간한 길이는 피한다 · 아이템 쓰기: X 키 또는 '아이템 쓰기' 버튼(4초 안에 안 쓰면 봇이 대신 씁니다) · 멈춤 P · 한 틱 . · 판정 상자 B · 길이는 경기 시간 기준(배속 0.5 면 눈으로는 2배 길다)";
check("안내문 원문이 고정한 문장과 같다", note === EXPECTED_NOTE, { note });

// 장애물 하나를 실제 엔진으로 지나 본다. 이륙 시각을 한 틱씩 옮기며 hold 틱 동안 누른 채로 걸리거나 떨어지지 않고 지나가는 위치의 수.
function passCount(shape, hold) {
  let n = 0;
  for (let t0 = 0; t0 <= 90; t0++) {
    const o = Object.assign(Core.makeObstacle(shape, 60, 0), { id: 0 });
    const race = Core.createRace({ seed: 7, players: [{ id: "a" }], course: { length: 200, pieces: [], obstacles: [o], itemRows: [] }, hazards: false, countdown: 0, shuffleLanes: false });
    const me = race.runners[0];
    me.s = 50; me.v = RULES.baseSpeed; me.flow = 0;
    let bad = false;
    for (let i = 0; i < 260; i++) {
      for (const e of race.step({ a: { jump: i >= t0 && i < t0 + hold, item: false } })) if (e.type === "stumble" || e.type === "pitFall") bad = true;
    }
    if (!bad && me.s > o.end + 1) n++;
  }
  return n;
}
// 안내문에 이름이 적힌 장애물은 안내가 가리키는 쪽(톡 / 끝까지)이 실제로 더 많이 통과하는 쪽이어야 한다.
const GUIDE = [["hurdle", "울타리"], ["ring", "고리"], ["window", "창틀"], ["wall", "벽"], ["pit", "구덩이"], ["widePit", "구덩이"]];
const measured = {};
for (const [shape, word] of GUIDE) {
  const tap = passCount(shape, RULES.tapMinTicks), full = passCount(shape, RULES.tapMaxTicks + 2);
  measured[shape] = { tap, full };
  const inTap = tapClause.includes(word), inFull = fullClause.includes(word);
  check("안내문이 " + shape + "(" + word + ")를 한 쪽에만 적는다", inTap !== inFull, { inTap, inFull });
  if (tap !== full) check("안내문이 " + shape + " 에 더 넉넉한 쪽을 가리킨다", (full > tap) === inFull, { tap, full, inTap, inFull });
}
// 머리 위 막대는 뛰지 않는 쪽이 가장 많이 통과한다.
{
  const none = passCount("arch", 0), tap = passCount("arch", RULES.tapMinTicks), full = passCount("arch", RULES.tapMaxTicks + 2);
  check("머리 위 막대는 안 뛰는 쪽이 가장 넉넉하다", none > tap && none > full, { none, tap, full });
}

// ── 화면을 실제로 돌려서 본다 ──
// 페이지의 <script> 들을 순서대로 가짜 화면(vm)에 올린다: 진짜 three.js·코어·봇·트랙·캐릭터 코드가 그대로 돌고, 그리는 장치(WebGLRenderer)와 DOM 만 가짜다.
// 눌렀다 떼는 입력을 틱 단위로 넣고(한 틱 버튼), 정보 패널(#info)에 나온 글자를 단언한다.
const vm = require("node:vm");
const { dirname } = require("node:path");
const { createModel, createElementApi } = require("./dom-model.cjs");
function loadPage(htmlPath) {
  const text = readFileSync(htmlPath, "utf8");
  // HTML 트리와 CSS 규칙을 읽는 모델(tools/dom-model.cjs). 없는 id 는 null 을 돌려줘 스크립트가 터지게 하고, 스크립트가 바꾸는 style·class 는 같은 노드에 기록된다.
  const model = createModel(text);
  const api = createElementApi(model);
  const known = { has: id => model.byId.has(id) };
  const document = { getElementById: id => api.byId(id), createElement: tag => api.create(tag), get body() { return api.body(); }, documentElement: { style: { setProperty() {} } } };
  const winListeners = {}, timers = [];
  let frameCallback = null, rafCalls = 0, framesDrawn = 0, loopDiedAt = null;
  const sandbox = {
    // 아이템은 끄고 본다: 이 검사는 정해진 틱에 토끼가 땅에 있다는 전제로 누른 길이 줄이 없음을 확인한다. 아이템을 켜면 로켓·풍선으로 떠 있는 틱이 생겨 전제가 흔들린다(표시 코드는 같다).
    document, location: { search: "?items=0" }, URLSearchParams, console: { warn() {}, log() {}, error() {} }, performance: { now: () => 0 }, devicePixelRatio: 1,
    fetch: () => Promise.reject(new Error("가짜 화면: 파일을 읽지 않는다")), createImageBitmap: () => Promise.reject(new Error("가짜 화면")),
    setTimeout: fn => { timers.push(fn); return timers.length; }, requestAnimationFrame: fn => { frameCallback = fn; rafCalls++; return 1; },
    addEventListener: (type, fn) => { winListeners[type] = fn; }
  };
  sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
  const context = vm.createContext(sandbox);
  for (const m of text.matchAll(/<script src="([^"]+)"><\/script>/g)) {
    vm.runInContext(readFileSync(resolve(dirname(htmlPath), m[1]), "utf8"), context, { filename: m[1] });
    if (m[1].endsWith("three.min.js")) {
      context.THREE.WebGLRenderer = class { constructor() { this.info = { render: { calls: 0, triangles: 0 } }; } setPixelRatio() {} getPixelRatio() { return 1; } setSize() {} render() {} compile() {} };
    }
  }
  const inline = /<script>\n([\s\S]*?)<\/script>/.exec(text);
  if (!inline) throw new Error("dev/track.html 에서 인라인 스크립트를 찾지 못했다");
  vm.runInContext(inline[1], context, { filename: "dev/track.html" });
  timers.splice(0).forEach(fn => fn());   // 20ms 뒤에 코스를 만들고 첫 프레임을 부르는 타이머
  if (typeof frameCallback !== "function") throw new Error("화면이 requestAnimationFrame 을 부르지 않았다");
  let clock = 1000;
  return {
    state: context.__preview, model, api, timers, winListeners, known, rafCalls: () => rafCalls, framesDrawn: () => framesDrawn, loopDiedAt: () => loopDiedAt,
    // 브라우저처럼: 예약된 콜백을 꺼내 부르고, 그 안에서 다음 프레임이 다시 예약됐는지 본다(안 됐으면 루프가 죽은 것이다).
    render() {
      clock += 17;
      const cb = frameCallback; frameCallback = null;
      if (typeof cb !== "function") { if (loopDiedAt === null) loopDiedAt = framesDrawn; return api.byId("info").textContent; }
      cb(clock); framesDrawn++;
      if (frameCallback === null && loopDiedAt === null) loopDiedAt = framesDrawn;
      return api.byId("info").textContent;
    },
    press(type, code) { winListeners[type]({ code, preventDefault() {} }); },
    tick(n) { const b = api.byId("tick"); for (let i = 0; i < n; i++) b.listeners.click(); },
    click(id) { api.byId(id).listeners.click(); }
  };
}

const HTML_PATH = resolve(__dirname, "../dev/track.html");
let page = null;
try { page = loadPage(HTML_PATH); } catch (error) { check("화면 스크립트가 가짜 화면에서 돈다", false, { message: error.message }); }
if (page) {
  const { state } = page;
  const mine = () => state.race.runners.find(r => r.id === (state.race.runners[state.who] || {}).id) || state.race.runners[state.who];
  const holdLine = text => (text.split("\n").find(l => l.startsWith("누르는 중") || l.startsWith("방금 누른 길이")) || "");
  const lines = text => text.split("\n");
  // 화면에 있어야 할 것이 있고, 사람이 볼 수 있다. 판정은 표기 목록이 아니라 모델이다: 조상의 클래스·규칙·런타임 style 대입까지 계산한다(tools/dom-model.cjs).
  const VISIBLE_IDS = ["view", "top", "title", "info", "ranks", "note", "bar", "scrub", "play", "pause", "tick", "hitbox", "restart"];
  for (const id of VISIBLE_IDS) check("화면에 #" + id + " 가 있다", page.known.has(id));
  check("CSS 모델이 모르는 선택자가 없다(모르는 규칙은 조용히 무시되므로 실패로 본다)", page.model.unsupported.length === 0, page.model.unsupported);
  const checkVisible = when => {
    for (const id of VISIBLE_IDS) { const n = page.model.byId.get(id); if (!n) continue; const why = page.model.hiddenReason(n); check("#" + id + " 가 보인다(" + when + ")", !why, why); }
  };
  checkVisible("처음");
  {
    const note = page.model.computed(page.model.byId.get("note"));
    check("#note 글자 크기가 14px 이상이다", note.fontSize >= 14, { fontSize: note.fontSize });
    check("#note 불투명도가 0.9 이상이다", note.opacity >= 0.9, { opacity: note.opacity });
    for (const id of ["info", "ranks"]) { const c = page.model.computed(page.model.byId.get(id)); check("#" + id + " 글자 크기가 12px 이상이다", c.fontSize >= 12, { fontSize: c.fontSize }); }
  }
  // 프레임 루프: 한 프레임을 그릴 때마다 다음 프레임이 다시 예약된다(아래 장면 전체를 돌린 뒤 끝에서 프레임 수와 함께 단언한다).
  { page.render(); check("첫 프레임에서 다음 프레임을 예약한다", page.loopDiedAt() === null, { loopDiedAt: page.loopDiedAt() }); }
  // 안내문이 알려 주는 키: 안내문에서 읽은 키를 실제로 눌러 상태가 바뀌는지 본다(키를 바꾸고 안내문을 그대로 두면 실패).
  {
    const codeOf = label => { const m = new RegExp(label + " (\\S+)").exec(note); return m ? (m[1] === "." ? "Period" : /^[A-Za-z]$/.test(m[1]) ? "Key" + m[1].toUpperCase() : null) : null; };
    const pauseKey = codeOf("멈춤"), tickKey = codeOf("한 틱"), boxKey = codeOf("판정 상자");
    check("안내문에서 멈춤·한 틱·판정 상자 키를 읽는다", !!(pauseKey && tickKey && boxKey), { pauseKey, tickKey, boxKey });
    if (pauseKey && tickKey && boxKey) {
      const was = state.paused === true;
      page.press("keydown", pauseKey);
      check("안내문의 멈춤 키(" + pauseKey + ")가 멈춤을 바꾼다", (state.paused === true) === !was, { paused: state.paused });
      page.press("keydown", pauseKey);
      check("멈춤 키를 한 번 더 누르면 되돌아온다", (state.paused === true) === was, { paused: state.paused });
      // 카운트다운 동안은 tick 이 0 이고 countdownLeft 가 줄어든다. 둘을 합쳐 "진행한 틱"으로 본다.
      const progress = () => state.race.tick - state.race.countdownLeft;
      const t0 = progress();
      page.press("keydown", tickKey);
      check("안내문의 한 틱 키(" + tickKey + ")가 한 틱만 진행한다", progress() === t0 + 1 && state.paused === true, { t0, now: progress(), paused: state.paused });
      const box = state.hitbox === true;
      page.press("keydown", boxKey);
      check("안내문의 판정 상자 키(" + boxKey + ")가 상자를 켜고 끈다", (state.hitbox === true) === !box, { hitbox: state.hitbox });
      page.press("keydown", boxKey);
    }
  }
  check("처음 화면에는 누른 길이 줄이 없다", holdLine(page.render()) === "");
  // 안내문대로 스페이스·화면 누르기만으로 경기에 들어간다(직접 뛰기 버튼을 따로 누르지 않아도 된다). 라운드 11~15 P1·P2 가 4라운드째 지적했다.
  check("처음에는 직접 뛰기가 꺼져 있다", state.play === false, { play: state.play });
  page.press("keydown", "Space"); page.press("keyup", "Space");
  check("스페이스를 누르면 직접 뛰기가 켜진다", state.play === true, { play: state.play });
  page.press("keydown", "Escape");
  check("Esc 로 직접 뛰기를 끌 수 있다", state.play === false, { play: state.play });
  page.press("keydown", "Space"); page.press("keyup", "Space");
  page.click("cam-tour");
  page.press("keydown", "Space"); page.press("keyup", "Space");
  check("둘러보기에서 스페이스를 누르면 따라가기로 돌아가 실제로 진행한다(재생 중인데 0틱이 아니다)", state.cam === "follow" && state.play === true, { cam: state.cam, play: state.play });
  page.click("play");
  check("직접 뛰기 버튼으로 끌 수 있다", state.play === false);
  page.api.byId("view").listeners.pointerdown(); page.winListeners.pointerup();
  check("화면을 누르면 직접 뛰기가 켜진다", state.play === true, { play: state.play });
  { // 화면에 지금 모드가 보이고(자동/직접), 실패하면 원인과 해결책이 큰 글자로 나온다.
    const info = page.render();
    check("정보 패널이 지금 모드를 알린다", /직접 뛰는 중/.test(info) || /자동 진행 중/.test(info), { info: info.split("\n").slice(0, 4) });
  }
  check("직접 뛰기가 켜지면 버튼 표시도 켜진다", page.api.byId("play").getAttribute("aria-pressed") === "true");
  // 카운트다운이 끝나 경기가 시작될 때까지 진행한다(이륙이 일어나도록).
  page.tick(200);
  check("200틱 뒤 경기 중이다", state.snap.phase === "racing", { phase: state.snap.phase });
  // 1) 누른 길이는 화면에 보이지 않는다(사용자 지시: 입력에 대한 피드백은 없어도 된다). 누르는 중에도 뗀 뒤에도 정보 패널에 줄이 없고 게이지 요소도 없다.
  check("게이지 요소(#gauge)가 화면에 없다", !page.known.has("gauge"));
  for (const n of [1, 4, 12]) {
    page.tick(60);                          // 직전 점프가 끝나 땅에 내려오게 한다
    page.press("keydown", "Space");
    page.tick(n);
    check("누르는 중 " + n + "틱에도 누른 길이 줄이 없다", holdLine(page.render()) === "", { line: holdLine(page.render()) });
    page.press("keyup", "Space");
    page.tick(1);
    check("뗀 뒤 " + n + "틱에도 방금 누른 길이 줄이 없다", holdLine(page.render()) === "", { line: holdLine(page.render()) });
  }
  {
    page.tick(60);
    page.api.byId("view").listeners.pointerdown(); page.tick(4);
    check("화면을 눌러도 누른 길이 줄이 없다", holdLine(page.render()) === "", { line: holdLine(page.render()) });
    page.winListeners.pointerup(); page.tick(1);
  }
  // 2) 다시 시작하면 최근 사건을 비운다.
  {
    page.tick(60);
    page.click("restart");
    page.timers.splice(0).forEach(fn => fn());
    check("다시 시작하면 최근 사건도 비운다", !lines(page.render()).some(l => l.startsWith("최근:")));
  }
  // 7) 실패 피드백("최근: 걸림"): 아무것도 안 누르고 달려 첫 장애물에 걸리면 줄이 뜬다.
  {
    let found = null;
    for (let i = 0; i < 3000 && !found; i++) { page.tick(1); if (state.lastEvent && /^걸림/.test(state.lastEvent.text)) found = state.lastEvent; }
    check("아무것도 안 누르고 달리면 걸림 사건이 생긴다", !!found);
    if (found) {
      page.render();
      const toast = page.api.byId("toast");
      check("실패하면 화면에 원인과 해결책이 큰 글자로 나온다(4초)", toast.textContent.includes("—") && toast.style.display === "block", { text: toast.textContent });
    }
    if (found) {
      const recent = lines(page.render()).find(l => l.startsWith("최근:")) || "";
      check("정보 패널에 최근 사건 줄이 나온다", recent === "최근: " + found.text && found.text.startsWith("걸림"), { recent, found });
    }
    // 최근 사건 줄도 2초(120틱)만 보인다.
    const at = state.snap.tick;
    state.lastEvent = { text: "시험", tick: at - (2 * Core.HZ - 1) };
    check("최근 사건 줄이 119틱 전 사건을 보여준다", lines(page.render()).some(l => l === "최근: 시험"));
    state.lastEvent = { text: "시험", tick: at - 2 * Core.HZ };
    check("최근 사건 줄이 120틱 전 사건은 감춘다", !lines(page.render()).some(l => l.startsWith("최근:")));
  }
  // 위 장면을 모두 돌리는 동안 프레임 루프가 한 번도 죽지 않았고, 화면의 요소는 여전히 보인다(런타임에 숨기는 코드까지 잡는다).
  if (state.paused) page.click("pause");       // 멈춤을 풀고 실제 시간 흐름으로 프레임을 더 그린다
  for (let i = 0; i < 80; i++) page.render();
  check("프레임 루프가 끝까지 살아 있다(" + page.framesDrawn() + "프레임)", page.loopDiedAt() === null && page.framesDrawn() >= 100, { loopDiedAt: page.loopDiedAt(), frames: page.framesDrawn() });
  checkVisible("끝");
}

console.log("안내 화면 검사: 통과 " + passed + "건, 실패 " + failures.length + "건");
console.log("측정(이륙 위치 수, 톡 / 끝까지): " + Object.entries(measured).map(([k, v]) => k + " " + v.tap + "/" + v.full).join(", "));
for (const f of failures) console.log("  실패: " + f);
process.exit(failures.length ? 1 : 0);

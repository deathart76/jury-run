// Jury Run! advance 모드의 규칙 (작업 순서 18단계, advance-plan.md 4부).
// 좌우 조작이 들어가는 레이싱이다. 길은 kart/course.js 의 길 그래프이고, 토끼의 움직임은 kart/drive.js·boost.js·pack.js·bump.js 가 돌린다.
// 이 파일은 그 위에 Jury Run! 의 점프·장애물·구덩이·흐름·아이템을 얹는다. 기본 경기(core/dash.js 의 Race)는 건드리지 않는다.
// core/dash.js 에서는 함수와 값으로 떼어 쓸 수 있는 것만 가져다 쓴다: RULES 의 수치, 장애물 모양(makeObstacle), 걸림 판정(hitPart), 점프 궤적(arc).
// 화면·소리·네트워크를 모른다. 시드와 입력만 받아 고정 60Hz 로 돈다. 난수는 시드에서만 나온다.
//
// 발판(가속·감속)은 맵이 정한 자리에 깔린 바닥이다(kart/course.js 의 pads). 밟았을 때의 효과는 이 파일이 정한다.
// 첫 구현에서 옮기지 않은 것(기본 경기에만 있다): 공격 아이템(바나나·코코넛·팽이·건전지·폭탄·솜사탕)과 방해물(유성·돌진 등),
// 풍선·주사위, 푸딩·말뚝·고리·창틀·터널, 지형 구간, 분노, 레인별 난이도. 기본 경기의 어깨싸움 규칙(앞지르는 순간·공유구역의 밀림)도 옮기지 않았다.
// 토끼끼리는 부딪힌다(2027-01-02 사용자): 앞뒤로 가깝고 옆으로 겹치면 서로 옆으로 밀려난다(kart/bump.js. 앞으로 가는 속도는 잃지 않는다).
// 브라우저에서는 전역 DashAdvance, Node 에서는 module.exports.
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const api = node
    ? factory(require("../base/sim.js"), require("./dash.js"), require("../kart/course.js"), require("../kart/drive.js"), require("../kart/boost.js"), require("../kart/pack.js"), require("../kart/line.js"), require("../kart/netinput.js"), require("../kart/bump.js"))
    : factory(root.JuryBase, root.DashCore, root.KartCourse, root.KartDrive, root.KartBoost, root.KartPack, root.KartLine, root.KartNetInput, root.KartBump);
  if (node) module.exports = api;
  if (root) root.DashAdvance = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (Base, Core, Course, Drive, Boost, Pack, Line, NetInput, Bump) {
  "use strict";

  const { RULES, DT, HZ, ticks } = Core;
  const HALF = RULES.bodyLength / 2;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const HERE = {};

  // advance 모드만의 수치(모두 초안이다). 점프·넘어짐·추락·아이템 시간 같은 나머지는 기본 경기의 RULES 를 그대로 쓴다.
  const ADV = Object.freeze({
    countdown: 3,                 // 출발 전 카운트다운(초)
    limit: 150,                   // 이 시간(초)이 지나면 남은 토끼는 그 자리의 순위로 끝난다(2027-01-02 맵을 키우면서 110 에서 늘렸다)
    band: RULES.laneWidth,        // 장애물·아이템 상자 한 칸의 폭(m). 기본 경기의 레인 폭과 같다
    body: 0.3,                    // 토끼 몸의 옆 반폭(m)
    // 속도(2027-01-01 사용자 요청으로 올렸다: 좌우로 비킬 수 있어 장애물이 덜 막는 길이라 기본 경기의 8~11m/s 는 느리다)
    baseSpeed: 11,                // 흐름 0 의 속도(m/s)
    flowStep: 0.5,                // 흐름 한 단계의 속도(m/s). 가득(6단계)이면 14m/s
    boostAdd: 4,                  // 부스터를 쓰는 동안 더해지는 속도(m/s)
    stumbleSpeed: 6,              // 넘어진 동안의 속도 상한(m/s)
    rocketSpeed: 18,              // 로켓으로 나는 속도(m/s)
    // 부스터(2027-01-02 사용자와 정한 구조). 그날 새벽의 "쿨타임 부스터"(하나가 준비될 뿐 쌓이지 않았다)를 쌓이는 충전으로 바꿨다
    //   충전    시간이 지나면 하나씩 쌓인다. 하나가 쌓이는 시간(초)은 순위를 따른다(cooldown 표: 1위 16초 ~ 꼴찌 1초). 뒤처질수록 빨리 쌓여 더 많이 모은다.
    //           boostMax 개까지 든다(가득이면 멈춘다). 미끄러지기·뒤따라가기·뛰어넘기로 게이지를 채워 버는 부스터도 같은 곳에 쌓인다
    //   쓰기    하나에 boostTime(초) 동안 boostAdd(m/s)만큼 빠르다
    //   겹치기  빨라진 중에 또 쓰면(가속 발판·사탕·출발 부스트도 같다) 저마다 자기 시간만큼 돌고, 겹친 동안에는 속도가 온전히 더해진다:
    //           동시에 도는 수가 하나 늘 때마다 boostOver(= 부스터 하나의 속도)씩 붙는다. 2겹 +8, 3겹 +12, 4겹 +16m/s(그 이상은 세지 않는다).
    //           속도가 붙는 빠르기도 겹친 수만큼 빨라진다(부스터 하나의 성능을 온전히 더한다).
    //           시간은 더해지지 않는다 — 모았다가 한꺼번에 쓰면 짧고 세게, 나눠 쓰면 길고 약하게 간다(굽은 길에서 겹치면 바깥으로 밀려 난간을 긁는다)
    boostTime: 2.5,
    boostMax: 4,
    // 1위부터 꼴찌까지의 표(사람이 여덟이 아니면 1위는 첫 칸, 꼴찌는 끝 칸이고 사이는 잇는다). 뒤쪽을 가파르게 줄였다: 모아 쓰는 시험용 봇으로 300판씩 견줘,
    // 최하위 등급이 가장 덜 밀리는 배분을 골랐다(2027-01-02 사용자: 등수별 배분을 조정하면 모아 쓰는 쪽도 맞는다. 곧게 이은 12~3.5초에서는 최하위 1.3%, 이 표에서는 7.0%)
    cooldown: Object.freeze([16, 14, 12, 10, 7, 4, 2, 1]),
    boostOver: 4,
    cleanGauge: 0.5,              // 장애물을 뛰어넘으면(깨끗한 통과) 채워지는 부스터 게이지(개). 옆으로 비키거나 가로대 밑으로 지나면 흐름만 오른다. 계획의 0.25 에서 올렸다(2027-01-01 실측: 최하위 승률)
    rowFirst: 46,                 // 출발선에서 첫 장애물 줄까지(m)
    rowGap: Object.freeze([20, 30]),   // 줄 사이 간격(m). 속도를 올리면서 같은 비율로 벌렸다(알아차릴 시간은 그대로)
    rowEdge: 14,                  // 길 조각의 처음과 끝에서 이만큼은 비운다(m)
    finishClear: 60,              // 결승선 앞 이만큼은 비운다(m). 남은 부스터를 쏟는 자리다
    rowMaxK: 1 / 29,              // 이보다 굽은 자리에는 놓지 않는다(1/m)
    easeUntil: 110,               // 출발 조각의 이 거리(m)까지는 낮은 울타리 줄만 나온다
    boxEvery: 2,                  // 장애물 줄 몇 개마다 아이템 상자 줄을 하나 둔다
    boxHalf: 0.8,                 // 아이템 상자에 닿는 옆 거리(m)
    itemNames: Object.freeze(["shield", "candy", "rocket"]),
    // 아이템 확률(%): 선두와의 거리(초)가 상한 이하인 첫 줄을 쓴다. 순서는 itemNames 와 같다(방울·사탕·로켓)
    itemTable: Object.freeze([Object.freeze([0.6, Object.freeze([60, 40, 0])]), Object.freeze([2.0, Object.freeze([30, 50, 20])]), Object.freeze([Infinity, Object.freeze([10, 35, 55])])]),
    headwind: Object.freeze([5, 4, 3, 2, 1, 0.5, 0, 0]),   // 순위별로 속도 단계를 깎는 수(1위부터. 한 단계 flowStep). 기본 경기의 맞바람과 같은 장치다. 장애물 줄과 발판을 넣은 맵에서 1,000판으로 다시 정했다(2027-01-02. 줄 없는 맵에 맞췄던 값은 6·4.5 부터였다)
    headwindFrom: ticks(6.5),
    // 따라잡기(바람막이): 선두에게서 뒤처진 거리(m)에 비례해 속도 상한이 오른다. 기본 경기의 값(slipPerMeter, 상한 slipMax)에 이 값을 곱해 쓴다
    slipScale: 1,
    headwindMinPlayers: 4,
    // 뒤따라가기: 앞 토끼 뒤 draftLen(m)·옆 draftWide(m) 안에 draftAfter(초) 붙어 있으면 그 뒤로 초당 draftCharge 개씩 부스터 게이지가 찬다
    draftCharge: 0.25,
    draftAfter: 1.5,
    draftLen: 6,
    draftWide: 0.8,
    // 토끼끼리의 충돌(2027-01-02 사용자: "카트 모드도 충돌 자체는 할 수 있게"): 앞뒤로 bumpLong, 옆으로 bumpWide 안에 든 둘은 서로 옆으로 밀려난다(kart/bump.js).
    // 앞으로 가는 속도는 잃지 않는다. 밀려서는 길 가장자리 bumpGuard 안쪽으로 들어가지 않는다(밀려서 난간을 긁거나 떨어지지 않는다). 경기를 만들 때 bump: false 를 주면 끈다
    // 값(2027-01-02, 봇 여덟 1,000판씩): 폭 0.8·앞선 쪽 몫 0.3 에서는 게임의 봇 최상위가 14.6%, 모아 쓰는 시험용 봇의 아래 세 등급이 6.0~6.6% 였다.
    // 폭을 몸의 폭(0.6m)에 가깝게 줄이고 앞선 쪽이 길을 더 지키게 하자 15.3%(모든 등급 10.7% 이상), 7.2~9.1% 가 됐다
    bumpWide: 0.7,
    bumpLong: 1.2,
    bumpRate: 6,                  // 밀려나는 빠르기의 상한(m/s). 끝까지 꺾은 조향의 옆 속도(14m/s 에서 4.4m/s)보다 커야 몸으로 밀고 들어가지 못한다
    bumpLead: 0.45,               // 앞선 쪽이 덜 밀리는 정도(kart/bump.js 의 lead. 0.5 면 bumpLong 만큼 앞선 토끼는 밀리지 않는다)
    bumpGuard: 0.3,
    bumpFeel: 0.02,               // 한 틱에 이만큼(m) 넘게 밀리면 부딪혔다고 알린다(사건 shoulder)
    bumpWait: ticks(0.5),         // 그 알림을 다시 내기까지의 간격(틱)
    // 발판(2027-01-02 사용자 요청): 발이 닿아 있을 때만 받는다. 뛰어넘거나 로켓으로 나는 동안은 받지 않는다
    padBoost: 1.2,                // 가속 발판: 밟으면 이만큼(초) 부스터 하나가 돈다. 쓰고 있던 부스터와 겹친다(겹친 동안 더 빠르다). 0.9 에서 올렸다(2027-01-02 1,000판: 잘 밟는 쪽이 앞서게)
    padSlow: 8,                   // 감속 발판: 밟는 순간 이 속도(m/s)로 떨어지고, 밟고 있는 동안 넘지 못한다. 부스터 중에도 느리다(비키거나 뛰어넘어야 한다)
    padClear: 10,                 // 발판 앞뒤 이 거리(m) 안에는 장애물 줄을 놓지 않는다
    rocketGuard: ticks(1.0),      // 로켓에서 내려앉은 뒤 이 틱 동안은 장애물·구덩이에 걸리지 않는다(내려앉은 자리가 장애물 코앞일 수 있다)
    startBack: HZ,                // 출발 부스트: 출발 신호 전 이 틱 안의 누름만 본다(그보다 이른 누름은 없던 것으로 친다)
    lateTicks: 12,                // 늦게 온 입력을 되돌려 인정하는 창(틱. 0.2초)
    adoptMax: 30                  // 참가자 쪽: 받은 상태가 내 틱보다 이만큼 넘게 뒤처져 있으면 이어 계산하지 않고 그 틱으로 맞춘다
  });

  // 주행 손잡이: 자동 가속이 향하는 속도는 흐름이 가득일 때의 속도(14m/s)이고, 실제 상한은 speedOf 가 흐름에 맞춰 낸다. 부스터를 쓰면 +4.
  const DRIVE = Object.freeze(Object.assign({}, Drive.TUNE, { cruise: ADV.baseSpeed + RULES.flowMax * ADV.flowStep, accel: RULES.accel, boostAdd: ADV.boostAdd, rescueSpeed: RULES.fallSpeed }));
  const FLY = Object.freeze(Object.assign({}, DRIVE, { cruise: ADV.rocketSpeed }));   // 로켓으로 나는 동안
  // 부스터가 겹친 구간의 주행 손잡이: OVERS[n] 은 n+2 겹이다. 부스터의 속도가 (n+1)·boostOver 만큼 더 붙고, 속도가 붙는 빠르기도 겹친 수만큼 빨라진다
  // (빠르기가 그대로면 여러 겹은 2.5초 안에 제 속도에 닿지 못해, 모아 쓰는 것이 하나씩 쓰는 것보다 손해였다 — 2027-01-02 1,000판)
  const OVERS = Object.freeze([1, 2, 3].map(n => Object.freeze(Object.assign({}, DRIVE, { boostAdd: ADV.boostAdd + n * ADV.boostOver, accel: DRIVE.accel * (n + 1) }))));
  // 부스터 손잡이: kart/boost.js 의 쿨타임 부스터(하나가 준비될 뿐인 것)는 쓰지 않는다(cooldown 0). 쌓이는 충전은 이 파일이 한다(advance 의 charge)
  const BOOST = Object.freeze(Object.assign({}, Boost.TUNE, { draft: ADV.draftCharge, draftAfter: ADV.draftAfter, cooldown: 0, time: ADV.boostTime, max: ADV.boostMax }));
  const PACK = Object.freeze(Object.assign({}, Pack.TUNE, { draftLen: ADV.draftLen, draftWide: ADV.draftWide }));
  const BUMP = Object.freeze(Object.assign({}, Bump.TUNE, { wide: ADV.bumpWide, long: ADV.bumpLong, rate: ADV.bumpRate, lead: ADV.bumpLead, guard: ADV.bumpGuard }));
  // 부딪히는 토끼: 달리고 있는 토끼. 몸을 기둥으로 보아 높이는 따지지 않는다(뛰어오른 토끼도 옆의 토끼와 서로 밀린다).
  // 결승한 토끼, 떨어져 복귀를 기다리는 토끼, 출발을 놓쳐 멈춘 토끼, 로켓으로 나는(내려앉는) 토끼는 지나쳐 간다
  const SOLID = car => !car.done && !(car.fallT > 0) && !(car.stall > 0) && !(car.ext.rocketT > 0) && !car.ext.glide;
  const PHASES = ["countdown", "racing", "finished"];

  // 짧은 점프의 꼭대기와, 늦게 뗀 짧은 점프가 그보다 높아지지 않게 누르는 속도(core/dash.js 의 lateCutSpeed 와 같은 식)
  const TAP_TOP = Core.arc(RULES.baseSpeed, "tap").top;
  const lateCut = y => Math.min(RULES.tapCutSpeed, Math.sqrt(2 * RULES.gravity * Math.max(0, TAP_TOP - y)) + RULES.gravity * DT / 2);

  // ───────────────────────── 장애물 줄과 아이템 상자 ─────────────────────────

  // 장애물 줄 하나의 모양: [[모양, 첫 칸, 끝 칸(미포함)]...]. 칸은 왼쪽부터 0 이고 한 칸이 band(1.6m)다.
  //   문       낮은 울타리가 늘어서고 한두 칸이 비어 있다. 빈 칸으로 비키거나 울타리를 뛰어넘는다
  //   벽       절반쯤을 높은 벽이 막는다. 비키거나 꾹 눌러 넘는다
  //   가로대   몇 칸 위에 가로대가 걸리고, 그 옆 한 칸씩은 비우고, 나머지는 울타리다. 가로대 밑으로는 뛰지 않고 지나간다
  //            (가로대와 울타리를 붙여 두면 둘에 걸친 자리에서는 뛰어도 안 뛰어도 걸린다)
  //   구덩이   절반쯤이 구덩이다. 비키거나 꾹 눌러 건넌다
  //   울타리 줄 폭 전체를 낮은 울타리가 막는다. 뛰어넘어야 한다
  function rowParts(rnd, nb, easy) {
    const roll = rnd(), openN = nb >= 5 ? 2 : 1, half = Math.max(1, Math.floor(nb / 2));
    const at = n => Math.floor(rnd() * (nb - n + 1));   // 이어진 n 칸이 시작하는 칸
    const kind = easy || roll < 0.34 ? "gate" : roll < 0.52 ? "wall" : roll < 0.7 ? "bar" : roll < 0.88 ? "pit" : "full";
    const out = [];
    if (kind === "gate") { const a = at(openN); if (a > 0) out.push(["hurdle", 0, a]); if (a + openN < nb) out.push(["hurdle", a + openN, nb]); }
    else if (kind === "wall") { const a = at(half); out.push(["wall", a, a + half]); }
    else if (kind === "bar") { const a = at(half); if (a > 1) out.push(["hurdle", 0, a - 1]); out.push(["arch", a, a + half]); if (a + half + 1 < nb) out.push(["hurdle", a + half + 1, nb]); }
    else if (kind === "pit") { const a = at(half); out.push(["pit", a, a + half]); }
    else out.push(["hurdle", 0, nb]);
    return { kind, parts: out };
  }

  // 코스에 장애물 줄과 아이템 상자를 놓는다. 시드와 코스만으로 정해진다(모두가 같은 것을 만든다. 보내지 않는다).
  //   rows[조각 id]  = [{ id, edge, s, end, kind, parts: [장애물...] }]  장애물 = core 의 모양(type·s·end·h0·h1·u0·u1) + { id, edge, row, d0, d1 }
  //   boxes[조각 id] = [{ id, edge, s, d }]
  // 놓지 않는 자리: 조각의 처음과 끝, 갈림이 다가오는 구간(길을 고르는 데 집중한다), 많이 굽은 자리, 무거운 바닥, 두 칸이 안 되는 좁은 길, 발판의 앞뒤(padClear).
  //   opts.rows 가 false 면 장애물 줄을 놓지 않는다(아이템 상자는 같은 자리에 그대로 놓는다).
  function layout(course, seed, opts) {
    const rows = {}, boxes = {}, bare = !!opts && opts.rows === false;
    let oid = 0, rid = 0, bid = 0;
    course.ids.forEach((eid, ei) => {
      const e = course.edges[eid], rnd = Base.random(Base.hash(seed >>> 0, ei, 0xad7a));
      const list = rows[eid] = [], blist = boxes[eid] = [], pads = e.pads || [];
      const padNear = at => pads.some(p => at + 4 > p.s - ADV.padClear && at - 0.5 < p.end + ADV.padClear);   // 줄 하나가 차지하는 길이를 넉넉히 4m 로 본다
      const hi = e.length - (e.fork ? e.warn * 1.5 + 4 : e.to === null || e.to === undefined ? ADV.finishClear : ADV.rowEdge);
      let s = eid === course.start ? ADV.rowFirst : ADV.rowEdge, since = 0;
      while (s <= hi) {
        const here = Course.at(course, eid, s, HERE), w = here.w, k0 = Math.abs(here.k), heavy = here.surface === "heavy";
        const k1 = Math.abs(Course.at(course, eid, Math.min(e.length - 0.01, s + 6), HERE).k);
        const nb = Math.floor(w / ADV.band + 1e-6);
        if (nb < 2 || Math.max(k0, k1) > ADV.rowMaxK || heavy || padNear(s)) { s += 4; continue; }
        const made = rowParts(rnd, nb, eid === course.start && s < ADV.easeUntil);
        const row = { id: rid++, edge: eid, s, end: s, kind: made.kind, parts: [] };
        for (const [shape, b0, b1] of made.parts) {
          const o = Core.makeObstacle(shape, s, row.id);
          o.id = oid++; o.edge = eid; o.row = row.id;
          o.d0 = -w / 2 + b0 * (w / nb); o.d1 = -w / 2 + b1 * (w / nb);
          row.end = Math.max(row.end, o.end);
          row.parts.push(Object.freeze(o));
        }
        Object.freeze(row.parts);
        list.push(Object.freeze(row));
        const gap = ADV.rowGap[0] + rnd() * (ADV.rowGap[1] - ADV.rowGap[0]);
        // 아이템 상자 줄: 장애물 줄 boxEvery 개마다, 다음 줄과의 가운데에 고르게 흩어 놓는다
        since += 1;
        if (since >= ADV.boxEvery && s + gap / 2 <= hi) {
          since = 0;
          const bs = s + gap / 2, bw = Course.at(course, eid, bs, HERE).w, bn = Math.max(1, Math.floor(bw / ADV.band + 1e-6));
          const take = bn >= 6 ? 3 : bn >= 3 ? 2 : 1, first = Math.floor(rnd() * bn);
          for (let i = 0; i < take; i++) {
            const b = (first + Math.floor(i * bn / take)) % bn;
            blist.push(Object.freeze({ id: bid++, edge: eid, s: bs, d: -bw / 2 + (b + 0.5) * (bw / bn) }));
          }
        }
        s += gap;
      }
      rows[eid] = Object.freeze(bare ? [] : list);
      Object.freeze(blist);
    });
    return { rows, boxes, rowCount: bare ? 0 : rid, boxCount: bid };
  }

  // ───────────────────────── 토끼와 입력 ─────────────────────────

  // 토끼 한 마리 = kart/drive.js 의 차 + ext(이 게임이 쓰는 값). 모두 숫자·참거짓·짧은 글자라 복사 한 번으로 저장·되돌리기가 된다.
  const EXT = () => ({
    i: 0, y: 0, vy: 0, air: false, airT: 0, airV: 0, cut: true, rel: true, glide: false,
    jHeld: false, iHeld: false, bHeld: false, buf: -1, coy: 0, startAt: -9999,
    flow: 0, stumbleT: 0, shieldT: 0, rocketT: 0, guardT: 0, item: -1, pad: 0, padGot: 0,   // pad: 지금 밟고 있는 발판(0 없음 · 1 가속 · 2 감속), padGot: 마지막으로 가속을 받은 발판의 번호 + 1(0 이면 없음)
    o1: 0, o2: 0, o3: 0, o4: 0,   // 받은 부스터마다의 남은 시간(초). 긴 것부터 넷까지. 0 보다 큰 칸의 수가 지금 겹친 수다(car.boostT 는 o1 과 같다)
    charge: 0,                    // 다음 부스터가 쌓이기까지의 진행(0~1)
    ri: 0, bi: 0, dirty: false, faced: false,
    hitT: 0,                      // 부딪힘을 다시 알리기까지 남은 틱(알림에만 쓴다. 보내지 않는다)
    clears: 0, overs: 0, stumbles: 0, pits: 0, roads: 0, used: 0, picks: 0, route: ""
  });

  // 겹친 부스터 세기. 받은 부스터 하나를 긴 것부터의 자리에 끼워 넣는다(넷이 차 있으면 가장 짧은 것이 밀려난다)
  function stackIn(x, d) {
    if (d > x.o1) { const t = x.o1; x.o1 = d; d = t; }
    if (d > x.o2) { const t = x.o2; x.o2 = d; d = t; }
    if (d > x.o3) { const t = x.o3; x.o3 = d; d = t; }
    if (d > x.o4) x.o4 = d;
  }
  // 지금 동시에 겹친 부스터의 수(0~4)
  const stackLevel = x => (x.o1 > 0 ? 1 : 0) + (x.o2 > 0 ? 1 : 0) + (x.o3 > 0 ? 1 : 0) + (x.o4 > 0 ? 1 : 0);

  const NONE = Object.freeze({ steer: 0, boost: false, jump: false, item: false });
  // 입력: { steer: -1~+1, boost: 부스터 키, jump: 점프 키, item: 아이템 키 }(누르고 있는가) + assist(길잡이 단계 0·1·2. 적지 않으면 바꾸지 않는다). 모르는 값은 버린다
  function cleanInput(raw) {
    if (!raw || typeof raw !== "object") return NONE;
    const s = Number(raw.steer);
    return { steer: Number.isFinite(s) ? clamp(s, -1, 1) : 0, boost: raw.boost === true, jump: raw.jump === true, item: raw.item === true, assist: raw.assist === 0 || raw.assist === 1 || raw.assist === 2 ? raw.assist : undefined };
  }
  // 방 경기: 입력 하나를 숫자 하나로(조향 15단계 + 세 비트)
  const packInput = q => NetInput.quant(q.steer) | (q.boost ? 16 : 0) | (q.jump ? 32 : 0) | (q.item ? 64 : 0) | ((q.assist === undefined ? 3 : q.assist) << 7);
  function unpackInput(n) {
    if (!Number.isInteger(n) || n < 0 || n > 511 || (n & 15) >= NetInput.LEVELS) return NONE;
    return { steer: NetInput.dequant(n & 15), boost: (n & 16) !== 0, jump: (n & 32) !== 0, item: (n & 64) !== 0, assist: (n >> 7) === 3 ? undefined : n >> 7 };
  }

  // 방 경기: 토끼 한 마리의 상태를 숫자 목록으로 줄여 보내고(packCar) 받는 쪽이 되살린다(unpackCar). 조각 id 는 번호로, 참·거짓은 비트로 적는다.
  const CAR_KEYS = ["s", "d", "theta", "v", "gauge", "stored", "boostT", "keyT", "draftT", "cool", "fallT", "stall", "falls", "assist", "t", "rank", "prog"];
  const CAR_FLAGS = ["drifting", "deep", "scraping", "done"];
  const EXT_KEYS = ["y", "vy", "airT", "airV", "buf", "coy", "startAt", "flow", "stumbleT", "shieldT", "rocketT", "guardT", "item", "pad", "padGot", "o1", "o2", "o3", "o4", "charge", "ri", "bi", "clears", "overs", "stumbles", "pits", "roads", "used", "picks"];
  const EXT_FLAGS = ["air", "cut", "rel", "glide", "jHeld", "iHeld", "bHeld", "dirty", "faced"];
  const CAR_SIZE = 4 + CAR_KEYS.length + EXT_KEYS.length;
  const round4 = v => Math.round(v * 1e4) / 1e4;
  function packCar(car, course) {
    const x = car.ext, out = [course.ids.indexOf(car.edge), car.done ? (car.finishT || 0) : -1, 0, x.route];
    let bits = 0, n = 0;
    for (const k of CAR_FLAGS) bits |= (car[k] ? 1 : 0) << n++;
    for (const k of EXT_FLAGS) bits |= (x[k] ? 1 : 0) << n++;
    out[2] = bits;
    for (const k of CAR_KEYS) out.push(round4(car[k] || 0));
    for (const k of EXT_KEYS) out.push(round4(x[k]));
    return out;
  }
  // 형식이 틀리면 아무것도 바꾸지 않고 거짓을 돌려준다(받은 것을 그대로 믿지 않는다)
  function unpackCar(list, car, course) {
    if (!Array.isArray(list) || list.length !== CAR_SIZE) return false;
    const edge = course.ids[list[0]];
    if (edge === undefined || !Number.isInteger(list[2]) || typeof list[1] !== "number") return false;
    for (let i = 4; i < CAR_SIZE; i++) if (typeof list[i] !== "number" || !Number.isFinite(list[i])) return false;
    const x = car.ext;
    let n = 0, i = 4;
    car.edge = edge;
    for (const k of CAR_FLAGS) car[k] = ((list[2] >> n++) & 1) === 1;
    for (const k of EXT_FLAGS) x[k] = ((list[2] >> n++) & 1) === 1;
    car.finishT = list[1] >= 0 ? list[1] : undefined;
    x.route = typeof list[3] === "string" ? list[3].slice(0, 8) : "";
    for (const k of CAR_KEYS) car[k] = list[i++];
    for (const k of EXT_KEYS) x[k] = list[i++];
    car.s = clamp(car.s, 0, course.edges[edge].length);
    return true;
  }

  // ───────────────────────── 경기 ─────────────────────────

  class Race {
    // options: { seed, course(KartCourse.build 의 결과), players: [{ id, assist(0 끔 · 1 약하게 · 2 켬) }], line, layout, rows(false 면 장애물 줄 없이), bump(false 면 토끼끼리 부딪히지 않는다),
    //            history(토끼마다 최근 상태를 보관할 것인가: 방장은 늦은 입력을 되돌려 인정하는 데, 참가자는 받은 상태를 이어 계산할 때 내 토끼의 그 틱 자리를 찾는 데 쓴다) }
    constructor(options) {
      const o = options || {};
      this.seed = o.seed >>> 0;
      this.course = o.course;
      this.line = o.line || Line.solve(this.course);
      this.bare = o.rows === false;   // 장애물 줄이 없는 맵(순수 주행): 흐름을 벌 곳이 없으므로 늘 가득인 것으로 치고, 막을 것이 없는 방울은 사탕으로 바꿔 준다
      this.bump = o.bump !== false;   // 토끼끼리 부딪히는가
      this.layout = o.layout || layout(this.course, this.seed, { rows: o.rows });
      this.rows = this.layout.rows;
      this.boxes = this.layout.boxes;
      const players = o.players || [], grid = Course.grid(this.course, players.length);
      this.runners = players.map((p, i) => {
        const car = Drive.create(Object.assign({ assist: p.assist === 0 || p.assist === 1 ? p.assist : 2 }, grid[i]));
        car.ext = EXT();
        car.ext.i = i;
        return { id: p.id, index: i, car };
      });
      this.cars = this.runners.map(r => r.car);
      this.shove = this.runners.map(() => 0);                        // 토끼마다 이번 틱에 받을 옆 밀림(m)
      this.hits = this.runners.map(() => ({ by: null, push: 0 }));   // 그 밀림을 준 토끼(알림에 쓴다)
      this.past = [];                                                // 되돌리거나 이어 계산할 때 쓰는 "그 틱의 토끼들"(다시 쓰는 목록)
      this.byId = new Map(this.runners.map(r => [r.id, r]));
      this.order = [];
      this.lead = null;   // 되돌려 다시 계산하는 동안에만 값이 있다: 그 틱의 선두가 지나온 몫
      this.tick = -ticks(ADV.countdown);   // 출발 신호가 0 이다. 카운트다운 동안은 음수
      this.phase = "countdown";
      this.winner = null;
      // 보관 길이: 방장은 되돌리는 창(lateTicks)만큼, 참가자는 받은 상태를 이어 계산하는 한도(adoptMax)만큼 쓴다. 긴 쪽에 맞춘다
      this.hist = o.history ? this.runners.map(() => NetInput.history(Math.max(ADV.lateTicks, ADV.adoptMax) + 4)) : null;
      this.inputs = this.runners.map(() => NONE);   // 토끼마다 지금 쓰는 입력. step 에 주지 않은 토끼는 마지막 입력이 이어진다(방 경기의 참가자)
      this.acks = this.runners.map(() => -9999);    // 방 경기: 토끼마다 마지막으로 반영한 입력의 틱(참가자가 자기 예측을 맞출 때 본다)
      this.ev = [];
      const self = this;
      this.env = {
        speedLimit: car => self.speedOf(car),
        rescueTime: car => self.relief(car, RULES.fallTicks, RULES.fallRankRelief) * DT,
        // 뜬 동안의 나아가는 빠르기는 이륙하는 순간에 정해진다(기본 경기와 같다. 그래야 점프 거리를 눈으로 잴 수 있다)
        hold: car => (car.ext.air && !car.ext.glide && car.ext.rocketT <= 0 ? car.ext.airV : -1),
        onFall: car => { const x = car.ext; x.flow = 0; x.y = 0; x.vy = 0; x.air = false; x.glide = false; x.rocketT = 0; x.pad = 0; x.roads += 1; }
      };
      Pack.rank(this.cars, this.course, this.order);
    }

    emit(ev, type, r, t, extra) { if (ev) ev.push(Object.assign({ type, id: r.id, t }, extra)); }

    // 그 토끼의 속도 상한(m/s): 흐름 단계, 순위별 맞바람, 부스터, 감속 발판, 넘어짐, 로켓
    speedOf(car) {
      const x = car.ext;
      if (x.rocketT > 0) return ADV.rocketSpeed;
      const wind = this.runners.length >= ADV.headwindMinPlayers && this.tick >= ADV.headwindFrom ? (ADV.headwind[car.rank] || 0) : 0;
      let v = ADV.baseSpeed + Math.max(0, Math.min(this.bare ? RULES.flowMax : x.flow, RULES.flowMax - wind)) * ADV.flowStep + Math.min(RULES.slipMax, RULES.slipPerMeter * this.gapOf(car) * this.course.ref) * ADV.slipScale;
      if (car.boostT > 0) v += DRIVE.boostAdd + ADV.boostOver * Math.max(0, stackLevel(x) - 1);
      if (x.pad === 2) v = Math.min(v, ADV.padSlow);
      if (x.stumbleT > 0) v = Math.min(v, ADV.stumbleSpeed);
      return v;
    }

    // 부스터 하나가 쌓이는 시간(초): 1위가 가장 길고 꼴찌가 가장 짧다
    coolFor(car) {
      const n = this.runners.length;
      // cooldown 은 1위부터 꼴찌까지의 표다(값이 둘이면 그 사이를 곧게 잇는다). 사람 수가 표의 칸 수와 달라도 1위는 첫 칸, 꼴찌는 끝 칸이고 그 사이는 잇는다
      const C = ADV.cooldown, x = (n > 1 ? (car.rank || 0) / (n - 1) : 0) * (C.length - 1), i = Math.min(C.length - 2, Math.floor(x));
      return C[i] + (C[i + 1] - C[i]) * (x - i);
    }

    // 넘어짐·추락의 시간(틱): 뒤 순위일수록 짧다(기본 경기와 같은 식)
    relief(car, base, max) {
      const n = this.runners.length;
      return base - (n > 1 ? Math.round(max * (car.rank || 0) / (n - 1)) : 0);
    }

    // 한 틱. inputs = { 토끼 id: 입력 }. 돌려주는 값: 이번 틱의 사건 목록
    step(inputs) {
      const ev = this.ev = [];
      if (this.phase === "finished") return ev;
      const t = this.tick;
      if (inputs) for (const r of this.runners) if (inputs[r.id] !== undefined) this.inputs[r.index] = cleanInput(inputs[r.id]);
      if (t < 0) {
        // 카운트다운: 움직이지 않는다. 출발 부스트를 노린 부스터 키의 마지막 누름만 적어 둔다
        for (const r of this.runners) {
          const inp = this.inputs[r.index], x = r.car.ext;
          if (inp.boost && !x.bHeld && t >= -ADV.startBack) x.startAt = t;
          x.bHeld = inp.boost; x.jHeld = inp.jump; x.iHeld = inp.item;
        }
        this.tick = t + 1;
        if (this.tick === 0) {
          this.phase = "racing";
          for (const r of this.runners) {
            const x = r.car.ext;
            if (x.startAt === -9999) continue;
            const what = Boost.start(r.car, x.startAt * DT, BOOST);
            if (what === "boost") stackIn(x, r.car.boostT);   // 출발 부스트도 받은 부스터 하나로 센다(바로 이어 쓰면 겹친다)
            if (what) this.emit(ev, what === "boost" ? "startBoost" : "stall", r, 0, {});
            // 출발 부스트를 노린 그 누름을 아직 누르고 있으면, 뗄 때 부스터 쓰기(짧게 누르기)로 다시 세지 않는다(쿨타임 부스터가 함께 나가 버린다)
            if (what && x.bHeld) r.car.keyT = BOOST.tap + BOOST.dt;
            x.startAt = 9999;
          }
          ev.push({ type: "go", t: 0 });
        }
        return ev;
      }
      Pack.rank(this.cars, this.course, this.order);
      // 부딪힘: 토끼마다 이번 틱에 받을 옆 밀림을, 틱을 돌리기 전의 자리로 먼저 정해 둔다(어느 토끼부터 돌려도 같다)
      if (this.bump) Bump.all(this.cars, this.course, BUMP, SOLID, this.shove, this.hits);
      for (const r of this.runners) {
        const inp = this.inputs[r.index];
        if (this.hist) this.hist[r.index].push(t, Drive.copy(r.car), inp);
        this.advance(r, inp, t, ev, this.bump ? this.shove[r.index] : 0, this.hits[r.index].by);
      }
      this.tick = t + 1;
      this.settle(ev);
      return ev;
    }

    // 우승과 끝: 가장 먼저 들어온 토끼가 우승이다(같은 틱이면 명단의 앞쪽). 모두 들어오거나 제한 시간이 지나면 끝난다.
    settle(ev) {
      let done = 0, first = null;
      for (const r of this.runners) {
        if (!r.car.done) continue;
        done += 1;
        if (!first || r.car.finishT < first.car.finishT) first = r;
      }
      if (this.winner === null && first) { this.winner = first.id; ev.push({ type: "win", id: first.id, t: this.tick }); }
      if (done === this.runners.length || this.tick >= ticks(ADV.limit)) {
        this.phase = "finished";
        Pack.rank(this.cars, this.course, this.order);
        ev.push({ type: "over", t: this.tick });
      }
    }

    // 토끼 한 마리의 한 틱. 다른 토끼의 상태를 바꾸지 않는다(그래서 한 마리만 되돌려 다시 계산할 수 있다).
    // push 는 이번 틱에 다른 토끼에게서 받는 옆 밀림(m. 부르는 쪽이 그 틱을 돌리기 전의 자리로 정해 넘긴다), by 는 가장 세게 민 토끼(알림에 쓴다).
    advance(r, inp, t, ev, push, by) {
      const car = r.car, x = car.ext;
      if (car.done) return;
      const jumpPress = inp.jump && !x.jHeld, itemPress = inp.item && !x.iHeld, boostPress = inp.boost && !x.bHeld;
      x.jHeld = inp.jump; x.iHeld = inp.item; x.bHeld = inp.boost;
      if (jumpPress) x.buf = t + RULES.bufferTicks;
      if (inp.assist !== undefined) car.assist = inp.assist;
      // 출발 부스트: 신호 뒤 창 안의 첫 누름도 인정한다
      if (x.startAt === -9999) {
        const open = t <= BOOST.startWindow * HZ;
        if (boostPress && open && Boost.start(car, t * DT, BOOST)) { car.keyT = BOOST.tap + BOOST.dt; if (car.boostT > 0) stackIn(x, car.boostT); this.emit(ev, "startBoost", r, t, {}); }   // 이 누름은 쓰기로 다시 세지 않는다(위와 같다)
        if (boostPress || !open) x.startAt = 9999;
      }
      if (x.stumbleT > 0) x.stumbleT -= 1;
      if (x.shieldT > 0) x.shieldT -= 1;
      if (x.guardT > 0) x.guardT -= 1;
      if (x.hitT > 0) x.hitT -= 1;
      if (x.o1 > 0) { x.o1 = Math.max(0, x.o1 - DT); x.o2 = Math.max(0, x.o2 - DT); x.o3 = Math.max(0, x.o3 - DT); x.o4 = Math.max(0, x.o4 - DT); }
      // 충전: 시간이 지나면 부스터가 하나씩 쌓인다. 빠르기는 지금 순위를 따른다(뒤처질수록 빠르다). 가득 들었으면 멈춘다
      if (car.stored >= BOOST.max) x.charge = 0;
      else { x.charge += DT / this.coolFor(car); if (x.charge >= 1) { x.charge -= 1; car.stored += 1; this.emit(ev, "charge", r, t, {}); } }
      const wasFalling = car.fallT > 0;
      if (itemPress && x.item >= 0 && !wasFalling && x.stumbleT <= 0 && x.rocketT <= 0 && !x.glide) this.useItem(r, t, ev);

      // 로켓: 기준 선을 따라 난다(조향은 규칙이 한다). 나는 동안과 내려앉을 때까지 장애물·구덩이에 걸리지 않는다
      let steer = inp.steer, held = inp.boost, tune = DRIVE;
      const flying = x.rocketT > 0;
      if (flying) {
        x.rocketT -= 1;
        const e = this.course.edges[car.edge], here = Course.at(this.course, car.edge, car.s, HERE);
        const want = Line.target(this.line, this.course, car.edge, Math.min(e.length, car.s + 6), e.fork ? e.safe : 0);
        steer = clamp((want - car.d) * 0.8 + here.k * car.v * DRIVE.slipK / DRIVE.maxAngle, -1, 1);
        held = false; tune = FLY;
        x.y = RULES.rocketHeight; x.vy = 0; x.air = true; x.cut = true; x.glide = true;
      }

      // 점프: 땅에서만 뛴다(넘어지는 중에는 못 뛴다). 기본 경기와 같은 적분이다 — 일찍 떼면 짧게, 꾹 누르면 높게
      if (!wasFalling && !x.air && x.buf >= t && x.stumbleT <= 0) {
        x.air = true; x.vy = RULES.jumpSpeed; x.airT = 0; x.airV = Math.max(car.v, RULES.minAirSpeed); x.rel = !inp.jump; x.cut = false; x.buf = -1; x.coy = 0;
        this.emit(ev, "jump", r, t, {});
      }
      if (x.air && !flying && !wasFalling) {
        x.airT += 1;
        if (!inp.jump) x.rel = true;
        if (!x.cut) {
          if (x.airT > RULES.tapMaxTicks) x.cut = true;
          else if (x.airT >= RULES.tapMinTicks && x.rel) { x.vy = Math.min(x.vy, x.airT === RULES.tapMinTicks ? RULES.tapCutSpeed : lateCut(x.y)); x.cut = true; }
        }
        x.vy -= RULES.gravity * DT;
        x.y += x.vy * DT;
        if (x.y <= 0 && x.vy < 0) { x.y = 0; x.vy = 0; x.air = false; if (x.glide) x.guardT = ADV.rocketGuard; x.glide = false; this.emit(ev, "land", r, t, {}); }
      }

      // 뒤따라가기·부스터·이동(kart 모듈)
      Pack.draft(car, this.cars, PACK);
      const b = Boost.step(car, held && !wasFalling, BOOST);
      if (b === 1) {
        x.used += 1;
        stackIn(x, BOOST.time);
        car.boostT = x.o1;   // 시간은 더해지지 않는다: 가장 길게 남은 것을 따른다
        this.emit(ev, "boost", r, t, {});
      }
      // 겹친 구간: 동시에 겹친 부스터가 둘 이상이면 그 수만큼 부스터의 속도가 더 붙는다. 부스터가 끝나면 센 것도 지운다
      if (car.boostT <= 0) { x.o1 = 0; x.o2 = 0; x.o3 = 0; x.o4 = 0; }
      else if (tune === DRIVE) { const level = stackLevel(x); if (level >= 2) tune = OVERS[level - 2]; }
      const before = car.edge;
      // 부딪힘: 받은 밀림만큼 옆으로 옮겨진다(kart/drive.js 가 이동에 더한다). 느낄 만큼 밀렸으면 알린다(bumpWait 마다 한 번)
      if (push && Math.abs(push) >= ADV.bumpFeel && x.hitT <= 0) {
        x.hitT = ADV.bumpWait;
        const other = by ? this.runners[by.ext.i].id : null;
        this.emit(ev, "shoulder", r, t, { ref: other, by: other, side: push > 0 ? 1 : -1 });
      }
      const what = Drive.step(car, { steer, drift: b === 2 && !x.air, push: push || 0 }, this.course, this.env, tune);
      if (what === "fall") { this.emit(ev, "fall", r, t, {}); return; }
      if (car.fallT > 0) return;
      if (wasFalling) this.emit(ev, "respawn", r, t, {});
      if (car.edge !== before) {
        x.ri = 0; x.bi = 0; x.dirty = false; x.faced = false; x.coy = 0;
        if (what === "left" || what === "right") { x.route += what === "left" ? "L" : "R"; this.emit(ev, "fork", r, t, { side: what }); }
      }
      if (car.done) { car.finishT = t + 1; x.y = 0; x.vy = 0; x.air = false; this.emit(ev, "finish", r, t, {}); return; }

      // 발판: 발이 닿아 있을 때만 받는다(뛰어넘거나 로켓으로 나는 동안은 받지 않는다). 가속 발판은 밟는 순간 짧은 부스터 하나가 돌고(쓰고 있던 것과 겹친다. 시간은 더해지지 않는다),
      // 감속 발판은 밟는 순간 느려지며 밟고 있는 동안 그 속도를 넘지 못한다(speedOf). 같은 종류가 맞닿아 이어진 발판은 하나로 친다
      const pad = x.air ? null : Course.padAt(this.course, car.edge, car.s, car.d);
      const padKind = pad ? (pad.kind === "fast" ? 1 : 2) : 0;
      if (padKind !== x.pad) {
        x.pad = padKind;
        // 가속은 발판 하나에 한 번만 받는다: 가장자리를 들락거리거나 그 위에서 뛰었다 내려앉아도 다시 받지 않는다(2027-01-02 리뷰). 감속은 밟을 때마다 느려진다
        const fresh = padKind === 2 || (padKind === 1 && x.padGot !== pad.id + 1);
        if (padKind === 1 && fresh) { stackIn(x, ADV.padBoost); car.boostT = x.o1; x.padGot = pad.id + 1; }
        else if (padKind === 2) car.v = Math.min(car.v, ADV.padSlow);
        if (fresh) this.emit(ev, "pad", r, t, { kind: pad.kind, ref: pad.id });
      }

      // 장애물 줄: 몸이 겹친 장애물에 걸리는지 본다. 줄을 지나면 걸리지 않은 만큼 흐름이 오르고, 뛰어넘었으면 부스터 게이지도 찬다
      const aloft = flying || x.glide, immune = aloft || x.guardT > 0;
      const rows = this.rows[car.edge];
      let pit = null;
      while (x.ri < rows.length) {
        const row = rows[x.ri];
        if (car.s + HALF <= row.s) break;
        if (car.s - HALF >= row.end) {
          if (!x.dirty) {
            x.flow = Math.min(RULES.flowMax, x.flow + 1);
            x.clears += 1;
            if (x.faced) { x.overs += 1; Boost.charge(car, "clean", ADV.cleanGauge, BOOST); }
            this.emit(ev, "clear", r, t, { row: row.id, over: x.faced });
          }
          x.ri += 1; x.dirty = false; x.faced = false;
          continue;
        }
        for (const o of row.parts) {
          if (car.s + HALF <= o.s || car.s - HALF >= o.end) continue;
          if (car.d + ADV.body <= o.d0 || car.d - ADV.body >= o.d1) continue;
          if (immune) { x.dirty = true; continue; }
          if (o.type === "pit") { x.faced = true; if (!x.air && car.s > o.s && car.s < o.end && car.d > o.d0 && car.d < o.d1) pit = o; continue; }
          if (o.type !== "arch") x.faced = true;
          if (!Core.hitPart(o, x.y)) continue;
          if (x.stumbleT > 0) { x.dirty = true; continue; }   // 넘어지는 중에는 다시 걸리지 않는다(통과로 쳐 주지도 않는다)
          if (!x.dirty) { x.dirty = true; this.strike(r, t, ev, o); }
        }
        break;
      }
      // 구덩이: 발이 땅에 닿은 채 구덩이 위에 coyoteTicks 보다 오래 있으면 빠진다(가장자리에서 조금 늦게 눌러도 뛸 수 있다)
      if (pit) {
        x.coy += 1;
        if (x.coy > RULES.coyoteTicks) {
          x.dirty = true; x.flow = 0; x.pits += 1; x.coy = 0; x.y = 0; x.vy = 0; x.pad = 0;
          car.fallT = this.relief(car, RULES.fallTicks, RULES.fallRankRelief) * DT;
          car.v = 0; car.theta = 0; car.drifting = false; car.deep = false;
          car.s = Math.min(this.course.edges[car.edge].length - 0.01, pit.end + RULES.fallRespawnAhead);
          car.falls += 1;
          this.emit(ev, "pitFall", r, t, { ref: pit.id });
          return;
        }
      } else x.coy = 0;

      // 아이템 상자: 빈손으로 닿으면 하나 받는다(토끼마다 따로 받는다. 남이 먼저 받아도 없어지지 않는다)
      const boxes = this.boxes[car.edge];
      while (x.bi < boxes.length && boxes[x.bi].s <= car.s) {
        const box = boxes[x.bi++];
        if (x.item < 0 && !aloft && Math.abs(car.d - box.d) <= ADV.boxHalf + ADV.body) {
          x.item = this.pickItem(r, box);
          x.picks += 1;
          this.emit(ev, "pickup", r, t, { item: ADV.itemNames[x.item], ref: box.id });
        }
      }
    }

    // 걸렸다: 방울이 있으면 방울이 대신 사라지고, 없으면 흐름을 잃고 넘어져 느려진 채 나아간다
    strike(r, t, ev, o) {
      const car = r.car, x = car.ext;
      if (x.shieldT > 0) { x.shieldT = 0; this.emit(ev, "block", r, t, { ref: o.id }); return; }
      x.flow = 0;
      x.stumbles += 1;
      car.v = Math.min(car.v, ADV.stumbleSpeed);
      x.stumbleT = this.relief(car, RULES.stumbleTicks, RULES.stumbleRankRelief);
      if (x.air) { x.vy = Math.min(x.vy, 0); x.airV = Math.min(x.airV, car.v); }
      this.emit(ev, "stumble", r, t, { ref: o.id, kind: o.type, how: o.type === "arch" ? "bonk" : o.type === "wall" ? "bounce" : "trip" });
    }

    // 상자에서 나오는 아이템: 선두와의 거리로 표를 고르고 시드로 뽑는다(같은 상자·같은 토끼면 언제나 같은 것이 나온다)
    pickItem(r, box) {
      const row = Pack.tuning(ADV.itemTable, this.gapOf(r.car));
      let roll = Base.hash(this.seed, box.id, r.index, 0x17e3) % 100;
      let pick = 0;
      for (let i = 0; i < row.length; i++) { if (roll < row[i]) { pick = i; break; } roll -= row[i]; }
      return this.bare && ADV.itemNames[pick] === "shield" ? ADV.itemNames.indexOf("candy") : pick;
    }

    useItem(r, t, ev) {
      const car = r.car, x = car.ext, name = ADV.itemNames[x.item];
      x.item = -1;
      if (name === "shield") x.shieldT = RULES.shieldTicks;
      else if (name === "candy") { stackIn(x, RULES.candyTicks * DT); car.boostT = x.o1; }
      else if (name === "rocket") x.rocketT = RULES.rocketTicks;
      this.emit(ev, "useItem", r, t, { item: name });
    }

    // 늦게 도착한 입력(방 경기): 참가자가 그 입력을 누른 틱으로 그 토끼만 되돌려 다시 계산한다. 다른 토끼는 건드리지 않는다.
    // 되돌릴 수 있는 창(lateTicks)을 벗어난 만큼은 창의 끝에서부터 적용한다. 돌려주는 값: 되돌린 틱 수(0 이면 지금부터 적용)
    applyLate(id, tick, raw) {
      const r = this.byId.get(id);
      if (!r) return -1;
      const inp = cleanInput(raw), i = r.index, now = this.tick;
      this.inputs[i] = inp;
      this.acks[i] = Number.isInteger(tick) ? tick : now;
      if (!Number.isInteger(tick) || tick >= now) return 0;
      if (this.phase === "countdown") {
        // 출발 부스트의 누름은 누른 틱으로 적는다(도착한 틱으로 재면 늘 늦다)
        const x = r.car.ext;
        if (inp.boost && !x.bHeld) x.startAt = Math.max(tick, -ADV.startBack, now - ADV.lateTicks);
        x.bHeld = inp.boost;
        return 0;
      }
      if (!this.hist || this.phase !== "racing") return 0;
      const hist = this.hist[i], from = Math.max(0, tick, now - ADV.lateTicks);
      const temp = { id: r.id, index: i, car: null };
      const car = NetInput.replay(hist, from, now, () => inp, Drive.copy, (c, input, k) => {
        c.rank = this.rankAt(i, c, k); temp.car = c; this.cars[i] = c;
        this.advance(temp, input, k, null, this.bump ? this.shoveAt(i, c, k) : 0, null);
        c.prog = Course.progress(this.course, c);   // 다음 틱의 보관분에 지금 자리의 진행 값이 실린다(옛 값에 멈추면 거듭 되돌릴수록 순위와 선두와의 거리가 틀어진다)
      });
      this.lead = null;
      if (!car) return 0;
      r.car = car;
      this.cars[i] = car;
      return now - from;
    }

    // 되돌려 다시 계산하는 토끼의, 그 틱의 순위: 다른 토끼들의 보관된 상태(그 틱을 돌리기 전)와 견준다. kart/pack.js 의 rank 와 같은 차례다.
    // 순위에 따라 달라지는 규칙(충전의 빠르기·맞바람)이 되돌린 계산에서도 제때 계산한 것과 같은 값을 쓰게 한다.
    // 그 틱의 선두가 지나온 몫도 함께 적어 둔다(this.lead): 선두와의 거리로 붙는 속도가 "지금의 선두"가 아니라 그 틱의 선두를 보게 한다
    rankAt(i, car, tick) {
      const mine = Course.progress(this.course, car);
      let rank = 0, top = null, at = -1;
      for (let j = 0; j < this.runners.length; j++) {
        if (j === i) continue;
        const o = this.hist[j].car(tick);
        if (!o) continue;
        if (o.done || o.prog > mine || (o.prog === mine && j < i)) rank += 1;
        // 선두: 결승한 토끼가 있으면 먼저 들어온 쪽, 없으면 가장 앞선 쪽, 같으면 명단의 앞쪽
        const first = top === null || (o.done !== top.done ? o.done : o.done && o.finishT !== top.finishT ? (o.finishT || 0) < (top.finishT || 0) : o.prog > top.prog);
        if (first) { top = o; at = j; }
      }
      this.lead = rank === 0 || top === null ? mine : top.prog;
      return rank;
    }

    // 되돌려 다시 계산하는 토끼가 그 틱에 받는 옆 밀림: 다른 토끼들의 보관된 자리(그 틱을 돌리기 전)로 정한다. 제때 계산할 때와 같은 셈이다(kart/bump.js).
    // 다른 토끼들이 그동안 받은 밀림은 그대로 둔다(그 토끼들은 다시 계산하지 않는다). 그래서 부딪힌 채로 늦게 닿은 입력은 제때 계산한 것과 옆 자리가 조금 다를 수 있다
    shoveAt(i, car, tick) {
      const list = this.past;
      list.length = 0;
      for (let j = 0; j < this.runners.length; j++) { const o = j === i ? null : this.hist[j].car(tick); if (o) list.push(o); }
      return Bump.shove(car, list, this.course, BUMP, SOLID, null);
    }

    // 선두와의 거리(초): 되돌려 다시 계산하는 동안에는 그 틱의 선두(rankAt 이 적어 둔 것)와 견준다
    gapOf(car) { return this.lead === null ? Pack.gapToLeader(car, this.order) : Math.max(0, this.lead - car.prog); }

    // 방장이 보내는 상태(방 경기)
    netState() {
      return { t: this.tick, ph: PHASES.indexOf(this.phase), w: this.winner, c: this.runners.map(r => packCar(r.car, this.course)), a: this.acks.slice(), i: this.inputs.map(packInput) };
    }

    // 참가자 쪽: 방장이 보낸 상태를 받아들인다. 받은 틱부터 내 지금 틱까지는 토끼마다 마지막 입력으로 이어 계산한다(남의 토끼를 늦춰 그리지 않고 조금 앞을 내다본다).
    // 내 토끼(selfId)는 keepSelf 가 참이면 받지 않는다: 방장이 아직 모르는 내 입력이 있어 내 쪽 계산이 더 맞을 때다. 받을 때는 inputAt(틱)이 준 내 입력으로 이어 계산한다.
    adopt(snap, selfId, keepSelf, inputAt) {
      if (!snap || !Number.isInteger(snap.t) || !Array.isArray(snap.c) || snap.c.length !== this.runners.length || !PHASES[snap.ph]) return false;
      let now = this.tick, keep = !!keepSelf;
      if (snap.t > now || now - snap.t > ADV.adoptMax) { now = this.tick = snap.t; keep = false; }
      this.phase = PHASES[snap.ph] === "finished" ? "finished" : now < 0 ? "countdown" : "racing";
      this.winner = this.byId.has(snap.w) ? snap.w : null;
      const got = [];
      for (const r of this.runners) {
        const mine = r.id === selfId;
        if (mine && keep) continue;
        if (!unpackCar(snap.c[r.index], r.car, this.course)) continue;
        if (!mine && Array.isArray(snap.i)) this.inputs[r.index] = unpackInput(snap.i[r.index]);
        got.push(r);
      }
      // 받은 토끼들을 받은 틱부터 지금 틱까지 한 틱씩 함께 이어 계산한다: 토끼끼리 부딪히므로 같은 틱의 자리끼리 견줘야 한다.
      // 받지 않은 토끼(내 토끼)는 그 틱의 보관된 자리로 견준다. 보관이 없는 틱에는 그 토끼와 견주지 않는다(지금 자리는 몇 m 앞이라, 그 자리에 있던 남의 토끼가 엉뚱하게 밀린다)
      const view = this.past;
      for (let k = Math.max(0, snap.t); k < now; k++) {
        if (this.bump) {
          view.length = 0;
          for (const r of this.runners) view.push(got.includes(r) ? r.car : this.hist ? this.hist[r.index].car(k) : null);
          for (const r of got) this.shove[r.index] = Bump.shove(r.car, view, this.course, BUMP, SOLID, null);
        }
        for (const r of got) this.advance(r, r.id === selfId && inputAt ? cleanInput(inputAt(k)) : this.inputs[r.index], k, null, this.bump ? this.shove[r.index] : 0, null);
      }
      if (Array.isArray(snap.a) && snap.a.length === this.acks.length) this.acks = snap.a.slice();
      Pack.rank(this.cars, this.course, this.order);
      return true;
    }

    // 화면이 읽는 요약: 순위대로의 토끼 id, 우승, 지난 시간(초)
    standing() {
      return this.order.map(car => this.runners[car.ext.i]);
    }
  }

  function createRace(options) { return new Race(options); }

  return Object.freeze({ RULES: ADV, DRIVE, FLY, BOOST, BUMP, PHASES, stackLevel, layout, rowParts, createRace, cleanInput, packInput, unpackInput, packCar, unpackCar });
});

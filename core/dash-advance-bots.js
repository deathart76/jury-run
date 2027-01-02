// Jury Run! advance 모드의 봇 조종기 (작업 순서 18단계, advance-plan.md 2.9·4.2절).
// 사람과 같은 입력(조향, 부스터, 점프, 아이템)만 쓴다.
//   조향·부스터·갈림 선택  kart/line.js 의 자동 조종(실력 8단계)
//   부스터                게임의 봇은 쌓인 부스터를 하나씩 쓴다(kart/line.js 의 기본 판단). 모았다가 이어 쓰는 판단(combo)은 시험용 봇에만 켠다:
//                         겹쳐 쓰기라는 전략이 얼마나 센지 시뮬레이션으로 재려는 것이다(2027-01-02 사용자: 게임의 봇까지 올릴 필요는 없다)
//   발판                  가속 발판은 닿을 수 있으면 밟으러 가고, 감속 발판은 옆으로 비키거나 뛰어넘는다(등급이 낮을수록 놓치고 밟는다)
//   점프                  기본 경기 봇(core/dash-bots.js)의 등급 수치(반응 시간·시점 오차·잘못 뛸 확률·시야)를 그대로 쓰고,
//                         이륙 자리는 규칙 코어의 점프 궤적(DashCore.arc)으로 잡는다
// 기본 경기 봇의 점프 판단 코드는 레인 코스에 묶여 있어 함수로 떼어 쓰지 못했다(등급 수치만 같이 쓴다).
// 브라우저에서는 전역 DashAdvanceBots, Node 에서는 module.exports.
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const api = node
    ? factory(require("../base/sim.js"), require("./dash.js"), require("./dash-bots.js"), require("./dash-advance.js"), require("../kart/course.js"), require("../kart/line.js"))
    : factory(root.JuryBase, root.DashCore, root.DashBots, root.DashAdvance, root.KartCourse, root.KartLine);
  if (node) module.exports = api;
  if (root) root.DashAdvanceBots = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (Base, Core, Bots, Adv, Course, Line) {
  "use strict";

  const { RULES, HZ } = Core;
  const HALF = RULES.bodyLength / 2, A = Adv.RULES;
  const SKILLS = Line.skills(8);
  const ASSIST = Object.freeze([0, 0, 0, 1, 1, 2, 2, 2]);   // 등급별 조향 보조(0 끔 · 1 약하게 · 2 켬). 아래 단계일수록 켠다
  const MARGIN = A.body + 0.15;                              // 장애물 가장자리에서 띄우는 옆 거리(m). 두 장애물에 걸치지 않게 한 칸 안으로 들어선다
  // 빨라진 만큼 멀리 본다: 기본 경기 봇의 시야(m)는 그 경기의 속도(가득일 때 11m/s)에 맞춘 값이라, 이 모드의 속도 비율만큼 늘린다(알아차리는 시간은 그대로)
  const FULL = RULES.baseSpeed + RULES.flowMax * RULES.flowStep;   // 기본 경기의 가득 속도(m/s)
  const SIGHT = Adv.DRIVE.cruise / FULL;
  // 모아 쓰기(시험용 봇만. 2027-01-02 사용자: 겹쳐 쓰기는 전략 요소다. 봇이 모아서 쓸 줄 모르면 효과를 잴 수 없다. 게임의 봇까지 올릴 필요는 없다)
  //   겹쳐 쓰면 겹친 동안 그 수만큼 빠르지만, 그 빠르기로 장애물 줄에 들어가면 걸리기 쉽다(걸리면 흐름까지 잃는다).
  //   그래서 모은 것은 장애물 줄이 한동안 없는 곧은 길(발판 구간, 결승 앞)에서 이어 쓰고, 그런 길이 안 나오는데 가득 찼으면 하나씩만 쓴다(묵히면 충전을 버린다).
  //   COMBO[등급]     가진 부스터가 이만큼 모였을 때 이어서 모두 쓴다. 1 이면 모으지 않고 하나씩 쓴다(겹친 속도를 감당하지 못하는 등급)
  //   ROW_FREE[등급]  이어 쓰기를 시작하려면 다음 장애물 줄이 이만큼(m)은 떨어져 있어야 한다(아래 등급일수록 넉넉히)
  //   COMBO_ROAD      이어 쓰기를 시작하려면 앞에 이만큼(m) 곧은 길이 있어야 한다(굽은 길에서는 바깥으로 밀린다)
  //   SPRINT          결승까지 이만큼(m) 남으면 가진 것을 모두 쓴다(결승 앞에는 장애물 줄이 없다)
  //   ONE_ROAD·ONE_ROW  하나만 쓸 때 필요한 곧은 길과 다음 줄까지의 거리(m)
  const COMBO = Object.freeze([3, 3, 3, 3, 2, 2, 2, 2]), ROW_FREE = Object.freeze([22, 22, 24, 26, 30, 32, 34, 36]);
  const COMBO_ROAD = 40, SPRINT = 70, ONE_ROAD = 18, ONE_ROW = 12;
  const PAD_MISS_FAST = 0.06, PAD_MISS_SLOW = 0.035;          // 등급 하나마다 가속 발판을 놓칠 확률·감속 발판을 그냥 밟을 확률이 이만큼 는다
  const HERE = {};
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

  // 이 빠르기로 뛸 때 장애물 o 를 넘을 수 있는 이륙 자리의 구간 [lo, hi](그 조각 위의 s). 넘을 수 없으면 null.
  // 궤적의 k 번째 틱 높이(ys[k])는 이륙점에서 k 걸음 나아간 자리의 높이다(규칙이 그 순서로 계산한다).
  function takeoff(o, speed, kind) {
    const a = Core.arc(speed, kind);
    if (o.type === "pit") {
      const lo = o.end - a.land + 0.1, hi = o.s - 0.05;
      return lo <= hi ? [lo, hi] : null;
    }
    let up = -1, down = -1;
    for (let k = 1; k < a.ys.length; k++) if (a.ys[k] >= o.h1) { if (up < 0) up = k; down = k; }
    if (up < 0) return null;
    const hi = o.s - HALF - (up - 1) * a.step - 0.02, lo = o.end + HALF - (down + 1) * a.step + 0.02;
    return lo <= hi ? [lo, hi] : null;
  }

  // 줄을 옆으로 나눈 칸들: [{ d0, d1, part(장애물. 빈자리면 null) }] 왼쪽부터. 줄마다 한 번만 만든다
  const spanCache = new WeakMap();
  function spansOf(row, width) {
    let list = spanCache.get(row);
    if (list) return list;
    list = [];
    let at = -width / 2;
    for (const p of row.parts.slice().sort((a, b) => a.d0 - b.d0)) {
      if (p.d0 > at + 1e-6) list.push({ d0: at, d1: p.d0, part: null });
      list.push({ d0: p.d0, d1: p.d1, part: p });
      at = p.d1;
    }
    if (at < width / 2 - 1e-6) list.push({ d0: at, d1: width / 2, part: null });
    spanCache.set(row, list);
    return list;
  }
  // 그 칸 안에서 설 자리: d 에 가장 가깝되 가장자리에서 MARGIN 만큼 들어온 곳(칸이 좁으면 가운데)
  const inside = (span, d) => (span.d1 - span.d0 < 2 * MARGIN ? (span.d0 + span.d1) / 2 : clamp(d, span.d0 + MARGIN, span.d1 - MARGIN));

  // contestants: [{ id, grade(0 이 가장 숙련) }]. race 는 DashAdvance.createRace 의 결과(봇은 그 상태를 읽는다).
  // 자동 조종에 알려 주는 값: 부스터는 BOOST.max 개까지 들므로 그만큼 찰 때까지 미끄러지고(memo.cap),
  // 미끄러지려고 누른 키는 "쓰기"로 읽히는 길이(BOOST.tap)를 넘길 때까지 누르고 있는다(memo.minHold. 짧게 떼면 가진 부스터가 나가 버린다)
  const DRIFT_HOLD = Math.round(Adv.BOOST.tap * HZ) + 2;   // 누른 첫 틱은 0초로 세므로(kart/boost.js), tap 초를 넘기려면 그 틱 수보다 두 틱을 더 누른다
  // opts.combo 가 참이면 시험용 봇이다: 부스터를 모았다가 장애물 줄 없는 곧은 길에서 이어 쓴다. 주지 않으면 게임의 봇이다(하나씩 쓴다)
  function createController(seed, contestants, race, opts) {
    const course = race.course, line = race.line, combo = !!(opts && opts.combo);
    const bots = contestants.map((c, i) => {
      const g = Math.max(0, Math.min(7, c.grade | 0));
      return {
        id: c.id, grade: g, prof: Bots.profiles[g], skill: SKILLS[g], memo: Object.assign(Line.memo(), { cap: Adv.BOOST.max, minHold: DRIFT_HOLD }), rnd: Base.random(Base.hash(seed >>> 0, 0xb075, i)),
        row: -1, seen: 0, plan: null, padId: -1, padSeen: 0, padPlan: null, hold: 0, itemAt: -1, startTick: null, burst: 0, usedSeen: 0, out: { steer: 0, boost: false, jump: false, item: false }
      };
    });
    const react = b => Math.round(b.prof.reactionMs / 1000 * HZ);

    // 다가오는 줄 하나를 다룬다.
    //   알아차리면(시야에 들어오고 반응 시간이 지나면) 설 자리를 한 번 정한다: 그대로 가면 닿을 칸, 벽·구덩이면 여유 있게 닿는 빈자리(가로대 밑도 된다).
    //   그 뒤로는 틱마다 그 자리로 조향하고, 줄에 닿을 때 몸이 겹칠 장애물을 보고 뛸지·안 뛸지를 정한다(늦게 알아차려 자리에 못 닿으면 겹치는 것이 달라진다).
    function handle(b, car, x, row, vs, t) {
      if (b.row !== row.id) { b.row = row.id; b.seen = t; b.plan = null; }
      const dist = row.s - car.s;
      const reach = Math.max(0, dist / vs - 0.15) * car.v * Math.sin(Adv.DRIVE.maxAngle) * 0.6;   // 줄에 닿기 전까지 옆으로 갈 수 있는 거리
      if (!b.plan) {
        if (t - b.seen < react(b)) return;
        const spans = spansOf(row, Course.at(course, row.edge, row.s, HERE).w);
        const natural = car.d + clamp(Line.target(line, course, row.edge, row.s, b.memo.side) - car.d, -reach, reach);
        let span = spans.find(q => natural >= q.d0 && natural <= q.d1) || spans[natural < 0 ? 0 : spans.length - 1];
        if (span.part && (span.part.type === "wall" || span.part.type === "pit")) {
          let best = null;
          for (const q of spans) {
            if (q.part && q.part.type !== "arch") continue;
            const far = Math.abs(inside(q, car.d) - car.d);
            if (far <= reach * 0.7 && (!best || far < best.far)) best = { q, far };
          }
          if (best) span = best.q;
        }
        // 잘못 뛸지와 이륙 시점의 오차(초. 가운데가 잦은 종 모양)는 줄마다 한 번 뽑는다
        b.plan = { want: inside(span, natural), wrong: b.rnd() < b.prof.wrongJump, err: (b.rnd() + b.rnd() + b.rnd() - 1.5) / 1.5 * b.prof.timingErrorMs / 1000, done: false };
      }
      const P = b.plan, e = course.edges[car.edge];
      // 조향: 자동 조종이 보는 자리(조금 앞)의 기준 선에서 설 자리까지의 차이를 비켜 가는 값으로 준다
      b.memo.bias = P.want - Line.target(line, course, car.edge, Math.min(e.length, car.s + b.skill.look + car.v * 0.25), b.memo.side);
      if (P.done || x.air) return;
      const pred = car.d + clamp(P.want - car.d, -reach, reach), body = A.body + 0.05;
      let arch = false, tall = null, low = null;
      for (const o of row.parts) {
        if (pred + body <= o.d0 || pred - body >= o.d1) continue;
        if (o.type === "arch") arch = true; else if (o.type === "hurdle") low = o; else tall = o;
      }
      if (arch) {
        // 가로대 밑: 뛰지 않는다. 잘못 뛰는 판이면 그 앞에서 뛴다
        if (P.wrong && dist < 2.5) { P.done = true; b.hold = 2; }
        return;
      }
      const o = tall || low;
      if (!o) return;
      const how = tall ? (P.wrong ? "tap" : "full") : "tap";
      const range = takeoff(o, vs, how) || takeoff(o, vs, how === "tap" ? "full" : "tap");
      const p = range ? (range[0] + range[1]) / 2 + P.err * vs : o.s - 1.5;
      if (car.s >= p) { P.done = true; b.hold = how === "tap" ? 2 : RULES.tapMaxTicks + 3; }
    }

    // 앞의 가장 가까운 발판 묶음의 첫 발판(이 조각에서 아직 다 지나지 않은 것). 나란히 놓인 발판들은 한 묶음이고, 그 가운데 가장 왼쪽 것이 묶음의 이름이다.
    // (옆으로 가까운 발판을 이름으로 쓰면 옆으로 움직일 때마다 이름이 바뀌어 계획을 처음부터 다시 세운다 — 2027-01-02 리뷰)
    function padAhead(car) {
      for (const p of course.edges[car.edge].pads) if (p.end > car.s) return p;
      return null;
    }

    // 다가오는 발판을 다룬다(나란히 놓인 발판들을 한 묶음으로 본다).
    //   알아차리면 갈 자리를 한 번 정한다: 닿을 수 있는 가속 발판이 있으면 그 위, 없고 그대로 가면 감속 발판을 밟을 것이면 가까운 바깥.
    //   비킬 자리가 없으면(닿지 못하거나 길 밖이거나 옆도 감속 발판이면) 뛰어넘는다. 등급이 낮을수록 가속 발판을 놓치고 감속 발판을 그냥 밟는다.
    function handlePad(b, car, x, first, vs, t) {
      if (b.padId !== first.id) { b.padId = first.id; b.padSeen = t; b.padPlan = null; }
      const dist = Math.max(0, first.s - car.s);
      const reach = Math.max(0, dist / vs - 0.15) * car.v * Math.sin(Adv.DRIVE.maxAngle) * 0.6;
      if (!b.padPlan) {
        if (t - b.padSeen < react(b)) return;
        const group = course.edges[car.edge].pads.filter(p => p.s < first.end && p.end > first.s);
        // 그대로 가면 닿을 자리: 기준 선만이 아니라 지금 따라가는 자리(뒤의 장애물 줄에 설 자리로 비켜 가는 중이면 그쪽)로 잰다.
        // 기준 선만 보면 "안 밟는다"고 판단하고는 줄의 자리를 따라가다 감속 발판을 밟는다(2027-01-02 리뷰)
        const natural = car.d + clamp(Line.target(line, course, car.edge, first.s, b.memo.side) + (b.memo.bias || 0) - car.d, -reach, reach);
        const half = Course.at(course, car.edge, first.s, HERE).w / 2 - 0.5;
        const slowAt = d => group.find(p => p.kind === "slow" && Math.abs(d - p.d) < p.w / 2 + 0.35) || null;
        let want = null, jump = null;
        if (b.rnd() >= PAD_MISS_FAST * b.grade) {
          for (const p of group) {
            if (p.kind !== "fast") continue;
            const spot = clamp(natural, p.d - p.w / 2 + 0.35, p.d + p.w / 2 - 0.35);
            if (Math.abs(spot - car.d) <= reach * 0.8 && (want === null || Math.abs(spot - car.d) < Math.abs(want - car.d))) want = spot;
          }
        }
        const slow = want === null ? slowAt(natural) : null;
        if (slow && b.rnd() >= PAD_MISS_SLOW * b.grade) {
          const outs = [slow.d - slow.w / 2 - 0.6, slow.d + slow.w / 2 + 0.6].filter(d => Math.abs(d) <= half && Math.abs(d - car.d) <= reach * 0.8 && !slowAt(d));
          outs.sort((p, q) => Math.abs(p - car.d) - Math.abs(q - car.d));
          if (outs.length) want = outs[0]; else jump = slow;
        }
        b.padPlan = { want, jump, err: (b.rnd() + b.rnd() + b.rnd() - 1.5) / 1.5 * b.prof.timingErrorMs / 1000, done: false };
      }
      const P = b.padPlan, e = course.edges[car.edge];
      if (P.want !== null) b.memo.bias = P.want - Line.target(line, course, car.edge, Math.min(e.length, car.s + b.skill.look + car.v * 0.25), b.memo.side);
      if (!P.jump || P.done || x.air) return;
      // 뛰어넘기: 발판의 처음부터 끝까지 떠 있어야 한다(구덩이와 같은 계산). 짧은 점프로 모자라면 꾹 눌러 뛴다
      const o = { type: "pit", s: P.jump.s, end: P.jump.end };
      const tap = takeoff(o, vs, "tap"), range = tap || takeoff(o, vs, "full");
      const at = range ? (range[0] + range[1]) / 2 + P.err * vs : o.s - 1;
      if (car.s >= at) { P.done = true; b.hold = tap ? 2 : RULES.tapMaxTicks + 3; }
    }

    // 앞의 곧은 길(m): kMax 보다 굽은 길이나 갈림 쐐기, 조각의 끝이 나오기 전까지(6m 간격으로 90m 까지 본다)
    function roadAhead(car, kMax) {
      const e = course.edges[car.edge];
      let n = 0;
      for (; n < 15; n++) {
        const at = car.s + n * 6;
        if (at >= e.length) break;
        const q = Course.at(course, car.edge, at, HERE);
        if (Math.abs(q.k) > kMax || q.wedge > 0) break;
      }
      return n * 6;
    }

    // 부스터 모아 쓰기: 이번 틱에 자동 조종에게 "모아 둔다(hold)"·"가진 것을 쓴다(go)"를 알린다. b.burst 는 이번에 이어서 쓸 남은 수다
    function boostPlan(b, car, x, t, rowD) {
      const m = b.memo, have = car.stored;
      if (COMBO[b.grade] <= 1) { m.hold = false; m.go = false; return; }   // 모으지 않는 등급: 자동 조종의 기본 판단대로 하나씩 쓴다(게임의 봇과 같다)
      if (x.used !== b.usedSeen) { b.burst = Math.max(0, b.burst - (x.used - b.usedSeen)); b.usedSeen = x.used; }
      if (have === 0) b.burst = 0;
      else if (b.burst === 0 && !x.air) {
        const e = course.edges[car.edge], here = Course.at(course, car.edge, car.s, HERE);
        const last = !e.fork && (e.to === null || e.to === undefined);
        // 짧은 길(무거운 바닥)로 가기로 했으면 갈림 전에는 쓰지 않고 아껴 둔다
        const saving = !!e.fork && m.picked && m.side !== e.safe && course.edges[e.fork[1 - e.safe]].segs.some(g => g.surface === "heavy");
        if (here.surface === "heavy" && car.boostT <= 0) b.burst = 1;                                                       // 무거운 바닥: 하나면 지나간다
        else if (last && e.length - car.s < SPRINT) b.burst = have;                                                           // 결승 앞: 남기지 않는다
        else if (saving) b.burst = 0;
        else if (have >= COMBO[b.grade] && rowD >= ROW_FREE[b.grade] && roadAhead(car, 1 / 120) >= COMBO_ROAD) b.burst = have;   // 줄 없는 곧은 길: 모은 것을 이어 쓴다
        else if (have >= Adv.BOOST.max && car.boostT <= 0 && rowD >= ONE_ROW && roadAhead(car, 1 / 50) >= ONE_ROAD) b.burst = 1;   // 가득 찼다: 하나만 쓴다
      }
      m.go = b.burst > 0;
      m.hold = !m.go;
    }

    // 앞에 있는 가장 가까운 장애물 줄까지의 거리(m). 이 조각에 더 없으면 다음 조각의 첫 줄까지 잰다(갈림이면 고른 길). 없으면 Infinity
    function rowAhead(car, x, side) {
      const here = race.rows[car.edge][x.ri];
      if (here) return here.s - car.s;
      const e = course.edges[car.edge], next = e.fork ? e.fork[side ? 1 : 0] : e.to;
      const first = next !== null && next !== undefined ? race.rows[next][0] : null;
      return first ? e.length - car.s + first.s : Infinity;
    }

    function think(b, r, t) {
      const o = b.out, car = r.car, x = car.ext;
      o.steer = 0; o.boost = false; o.jump = false; o.item = false;
      if (car.done) return o;
      if (t < 0) {
        // 출발 부스트: 신호 직전에 누른다. 등급이 낮을수록 어긋나고, 맨 아래 두 단계는 시도하지 않는다
        if (b.startTick === null) b.startTick = b.grade >= 6 ? 1 : Math.min(-1, Math.round((b.rnd() - 0.5) * 2 * (0.06 + 0.04 * b.grade) * HZ));
        o.boost = t >= b.startTick && t < b.startTick + 3;
        return o;
      }
      const k = Course.at(course, car.edge, car.s, HERE).k;
      const vs = Math.max(4, car.v / Math.max(0.5, 1 - k * car.d));   // 가운데 선을 따라 나아가는 빠르기(안쪽으로 돌면 더 빠르다)
      const row = race.rows[car.edge][x.ri];
      // 부스터 모아 쓰기를 정한 뒤, 장애물 줄이 가깝거나 떠 있는 동안에는 미끄러지기와 부스터 쓰기를 참는다(옆 자리와 빠르기가 흔들리면 걸린다).
      // 참는 거리는 모든 등급이 같다. 이어 쓰는 중에는 줄이 코앞일 때만 참는다: 다음 것을 바로 이어 써야 겹친다
      const rowD = rowAhead(car, x, b.memo.side);
      if (combo) boostPlan(b, car, x, t, rowD);
      b.memo.calm = x.air || rowD < (b.burst > 0 ? 8 : vs * 1.3 + 2);
      // 게임의 봇은 하나씩 쓴다: 사탕과 부스터는 둘 다 "빨라진 중이 아닐 때, 곧은 길에서" 쓰므로 그대로 두면 같은 틱에 나가 겹친다.
      // 사탕을 쓰는 틱에는 부스터 누르기를 시작하지 않고(사탕이 끝난 뒤에 쓴다), 부스터를 누르는 중에는 사탕을 쓰지 않는다. 시험용 봇은 겹쳐 쓰는 것이 일이므로 그대로 둔다
      const candy = x.item >= 0 && A.itemNames[x.item] === "candy" && b.itemAt >= 0 && t >= b.itemAt && car.boostT <= 0 && Math.abs(k) < 1 / 80 && !b.memo.calm && (combo || !(b.memo.tap > 0));
      if (candy && !combo) b.memo.hold = true;
      const c = Line.control(car, line, course, b.skill, b.rnd, b.memo, Adv.DRIVE);
      if (candy && !combo) b.memo.hold = false;
      o.steer = c.steer; o.boost = c.held;
      if (car.fallT > 0) return o;
      // 부스터로 더 빨라진 동안에는 그만큼 더 멀리 본다(알아차리는 시간을 지킨다)
      const sight = b.prof.sight * Math.max(SIGHT, vs / FULL);
      if (row && row.s - car.s <= sight) handle(b, car, x, row, vs, t);
      else if (b.memo.bias) b.memo.bias *= 0.9;   // 볼 줄이 없으면 기준 선으로 돌아간다
      // 줄보다 먼저 닿는 발판이 있으면 그 발판을 지날 때까지는 발판 쪽 자리를 따른다(줄에서 설 자리는 위에서 이미 정해 두었다)
      const pad = padAhead(car);
      if (pad && pad.s - car.s <= sight && (!row || pad.s < row.s)) handlePad(b, car, x, pad, vs, t);
      if (b.hold > 0) { b.hold -= 1; o.jump = true; }

      // 아이템: 받고 조금 뒤에 쓴다. 로켓은 바로, 사탕은 곧은 길에서, 방울은 장애물 줄이 가까울 때
      if (x.item >= 0) {
        if (b.itemAt < 0) b.itemAt = t + react(b) + 6;
        else if (t >= b.itemAt) {
          const name = A.itemNames[x.item];
          const ok = name === "rocket" || (name === "candy" ? candy : !!row && row.s - car.s < 14);
          if (ok) { o.item = true; b.itemAt = -1; }
        }
      } else b.itemAt = -1;
      return o;
    }

    const out = {};
    return {
      bots,
      // 이번 틱에 쓸 봇들의 입력 { id: 입력 }. race.step 에 그대로 넘긴다(사람의 입력은 부르는 쪽이 같은 객체에 더한다)
      inputs() {
        const t = race.tick;
        for (const b of bots) out[b.id] = think(b, race.byId.get(b.id), t);
        return out;
      }
    };
  }

  return Object.freeze({ ASSIST, takeoff, createController });
});

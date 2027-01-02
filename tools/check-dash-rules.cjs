"use strict";
// 규칙 검사. 작은 코스를 직접 만들어 한 가지씩 확인한다.
// 실행: node tools/check-dash-rules.cjs
const Core = require("../core/dash.js");
const Bots = require("../core/dash-bots.js");
const Adv = require("../core/dash-advance.js");
const ABots = require("../core/dash-advance-bots.js");
const KCourse = require("../kart/course.js");
const KLine = require("../kart/line.js");
const Maps = require("../dash/maps.js");
const { RULES, DT, HZ } = Core;

let passed = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) { passed++; return; }
  failures.push(name + (detail === undefined ? "" : " → " + JSON.stringify(detail)));
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// parts: [모양, 위치]. 조각 번호는 모두 0.
function courseOf(parts, length) {
  const obstacles = parts.map(([shape, s], i) => Object.assign(Core.makeObstacle(shape, s, 0), { id: i }));
  return { length: length || 200, pieces: [], obstacles, itemRows: [] };
}
function raceOf(parts, extra) {
  return Core.createRace(Object.assign({
    seed: 7, players: [{ id: "a" }], course: Array.isArray(parts) ? courseOf(parts) : parts,
    hazards: false, countdown: 0, shuffleLanes: false
  }, extra));
}
// press(runner, tick) 가 true 인 동안 점프를 누른다. 끝나면 발생한 사건 목록을 돌려준다.
function drive(race, ticksToRun, press, each) {
  const events = [];
  for (let i = 0; i < ticksToRun; i++) {
    const inputs = {};
    for (const r of race.runners) inputs[r.id] = { jump: !!press(r, race.tick), item: false };
    if (each) each(race);
    for (const e of race.step(inputs)) events.push(e);
  }
  return events;
}
const has = (events, type, id) => events.some(e => e.type === type && (id === undefined || e.id === id));
const count = (events, type) => events.filter(e => e.type === type).length;
// s 가 from 을 넘은 뒤 n틱 동안 누른다.
const pressAt = (from, n) => {
  const started = new Map();
  return (r, t) => {
    if (!started.has(r.id) && r.s >= from) started.set(r.id, t);
    return started.has(r.id) && t < started.get(r.id) + n;
  };
};
const TAP = 2, FULL = RULES.tapMaxTicks + 2;

// ── 1. 점프 궤적 ──
{
  const tap = Core.arc(8, "tap"), full = Core.arc(8, "full"), tramp = Core.arc(8, "tramp");
  check("짧은 점프는 울타리보다 높고 벽보다 낮다", tap.top > Core.SHAPES.hurdle.h1 + 0.2 && tap.top < Core.SHAPES.wall.h1, tap.top);
  check("긴 점프는 벽보다 높다", full.top > Core.SHAPES.wall.h1 + 0.2, full.top);
  check("긴 점프도 머리 위 막대를 넘지 못한다", full.top < Core.SHAPES.arch.h1, full.top);
  check("트램펄린은 긴 점프의 1.5배 이상 뜬다", tramp.top > full.top * 1.5, tramp.top);

  // 미리 계산한 궤적과 실제 경기의 점프가 같은지 본다.
  for (const [kind, hold] of [["tap", TAP], ["full", FULL]]) {
    const race = raceOf([]);
    drive(race, 120, () => false);
    const r = race.runners[0];
    const s0 = r.s;
    let top = 0, airTicks = 0;
    const start = race.tick;
    drive(race, 80, (_, t) => t < start + hold, x => { const q = x.runners[0]; top = Math.max(top, q.y); if (!q.grounded) airTicks++; });
    const a = Core.arc(r.v, kind);
    check(kind + " 점프 높이가 궤적 계산과 같다", near(top, a.top, 1e-9), { top, arc: a.top });
    check(kind + " 점프 체공 틱이 궤적 계산과 같다", airTicks === a.n - 1, { airTicks, arc: a.n });
    check(kind + " 점프 뒤 속도는 그대로다", near(r.v, 8, 1e-9) && r.s > s0, r.v);
  }
}

// ── 2. 장애물 하나씩 ──
{
  let ev = drive(raceOf([["hurdle", 30]]), 300, () => false);
  check("울타리: 안 뛰면 넘어진다", count(ev, "stumble") === 1 && !has(ev, "clear"));
  let race = raceOf([["hurdle", 30]]);
  ev = drive(race, 300, pressAt(28.6, TAP));
  check("울타리: 짧게 뛰면 넘는다", has(ev, "clear") && !has(ev, "stumble"));
  check("울타리: 넘으면 흐름이 1 오른다", race.runners[0].flow === 1, race.runners[0].flow);

  ev = drive(raceOf([["wall", 30]]), 300, pressAt(28.0, TAP));
  check("높은 벽: 짧게 뛰면 걸린다", has(ev, "stumble"));
  ev = drive(raceOf([["wall", 30]]), 300, pressAt(27.4, FULL));
  check("높은 벽: 길게 뛰면 넘는다", has(ev, "clear") && !has(ev, "stumble"));

  ev = drive(raceOf([["arch", 30]]), 300, () => false);
  check("머리 위 막대: 안 뛰면 지나간다", has(ev, "clear") && !has(ev, "stumble"));
  ev = drive(raceOf([["arch", 30]]), 300, pressAt(28.0, TAP));
  check("머리 위 막대: 뛰면 걸린다", has(ev, "stumble"));
  ev = drive(raceOf([["arch", 30]]), 300, pressAt(27.0, FULL));
  check("머리 위 막대: 길게 뛰어도 걸린다", has(ev, "stumble"));
  ev = drive(raceOf([["tunnel", 30]]), 400, () => false);
  check("막대 터널: 안 뛰면 지나간다", has(ev, "clear") && !has(ev, "stumble"));

  race = raceOf([["pit", 30]]);
  ev = drive(race, 400, () => false);
  const fall = ev.find(e => e.type === "pitFall"), back = ev.find(e => e.type === "respawn");
  check("구덩이: 안 뛰면 빠진다", !!fall && !has(ev, "clear"));
  check("구덩이: 혼자 달릴 때 1.4초 뒤 건너편에서 다시 달린다", !!back && back.tick - fall.tick === RULES.fallTicks, back && back.tick - fall.tick);
  {
    // 추락 시간도 순위가 낮을수록 짧다.
    const pair = Core.createRace({ seed: 5, players: [{ id: "a" }, { id: "b" }], course: courseOf([["pit", 30]], 400), hazards: false, countdown: 0, shuffleLanes: false });
    pair.runners[0].s = 60;      // a 는 구덩이를 이미 지난 선두, b 만 빠진다.
    const pe = drive(pair, 500, () => false);
    const gap = id => pe.find(e => e.type === "respawn" && e.id === id).tick - pe.find(e => e.type === "pitFall" && e.id === id).tick;
    check("구덩이: 뒤 순위는 더 빨리 돌아온다", gap("b") === RULES.fallTicks - RULES.fallRankRelief, gap("b"));
  }
  ev = drive(raceOf([["pit", 30]]), 300, pressAt(29.2, TAP));
  check("구덩이: 뛰면 넘는다", has(ev, "clear") && !has(ev, "pitFall"));
  ev = drive(raceOf([["widePit", 30]]), 300, pressAt(29.4, TAP));
  check("넓은 구덩이: 짧게 뛰면 빠진다", has(ev, "pitFall"));
  ev = drive(raceOf([["widePit", 30]]), 300, pressAt(29.4, FULL));
  check("넓은 구덩이: 길게 뛰면 넘는다", has(ev, "clear") && !has(ev, "pitFall"));

  // 가장자리 유예: 구덩이에 들어선 뒤 몇 틱 안에는 뛸 수 있다.
  ev = drive(raceOf([["pit", 30]]), 300, pressAt(30.3, TAP));
  check("구덩이: 가장자리를 조금 지나 눌러도 뛴다", has(ev, "clear") && !has(ev, "pitFall"));
  ev = drive(raceOf([["pit", 30]]), 300, pressAt(30.9, TAP));
  check("구덩이: 유예를 넘기면 빠진다", has(ev, "pitFall"));

  race = raceOf([["tramp", 30]]);
  let top = 0;
  ev = drive(race, 300, pressAt(30.3, TAP), x => { top = Math.max(top, x.runners[0].y); });
  check("트램펄린: 위에서 뛰면 크게 뜬다", has(ev, "trampoline") && top > 3, top);
  check("트램펄린: 흐름이 2 오른다", race.runners[0].flow === 2, race.runners[0].flow);
  {
    // 푸딩 착지 뒤 1초 동안은 고정 장애물에 걸리지 않는다(사용자 확정). 착지 틱에 정확히 1초(60틱) 보호가 잡히고, 안 밟은 토끼에게는 없다.
    const padRace = raceOf([["tramp", 30]]);
    const padEv = drive(padRace, 700, pressAt(30.3, TAP));
    const landTick = padEv.find(e => e.type === "land");
    check("푸딩: 밟고 내려오면 착지 뒤 1초 보호가 생긴다", !!landTick && padRace.runners[0].padGuardUntil === landTick.tick + 60, padRace.runners[0].padGuardUntil);
    const plain = raceOf([["pit", 30]]);
    drive(plain, 300, pressAt(30.3, TAP));
    // 보호가 실제로 장애물을 막는지(필드만 보지 않는다 — R43 P8 ④: 면역 항을 지운 사본도 통과했다).
    // 같은 푸딩 코스에서 벽을 착지 직후(보호 안)와 1초가 지난 자리(보호 밖)에 둔다. 안은 걸리지 않고 밖은 걸려야 한다.
    let landS = null, wasAir = false;
    const probe = raceOf([["tramp", 30]]);
    drive(probe, 700, pressAt(30.3, TAP), x => { const r = x.runners[0]; if (!r.grounded) wasAir = true; else if (wasAir && landS === null) landS = r.s; });
    check("푸딩: 착지 자리를 얻었다", landS !== null && landS > 33, landS);
    if (landS !== null) {
      const inside = raceOf([["tramp", 30], ["wall", landS + 2]]);
      const evIn = drive(inside, 900, pressAt(30.3, TAP));
      check("푸딩: 착지 직후 1초 안의 벽에는 걸리지 않는다", !has(evIn, "stumble") && has(evIn, "land"), count(evIn, "stumble"));
      const outside = raceOf([["tramp", 30], ["wall", landS + 18]]);
      const evOut = drive(outside, 900, pressAt(30.3, TAP));
      check("푸딩: 1초가 지난 뒤의 벽에는 걸린다", has(evOut, "stumble"), count(evOut, "stumble"));
    }
    // 주사위 3(큰 점프)은 푸딩과 같은 세기로 뜨지만 푸딩이 아니므로 보호가 없다(R43 P8-1).
    const big = raceOf([["pit", 30]]);
    big.runners[0].bigJumpUntil = 100000;
    const bigEv = drive(big, 700, pressAt(30.3, TAP));
    check("푸딩: 주사위 3 큰 점프는 보호를 주지 않는다", has(bigEv, "land") && big.runners[0].padGuardUntil === 0, big.runners[0].padGuardUntil);
    check("푸딩: 그냥 뛴 토끼에게는 보호가 없다", plain.runners[0].padGuardUntil === 0, plain.runners[0].padGuardUntil);
  }

  // 회전 막대: 막고 있을 때만 걸린다.
  const spin = courseOf([["spinner", 30]]);
  let hit = 0, free = 0;
  for (let phase = 0; phase < Core.SHAPES.spinner.period; phase += 6) {
    spin.obstacles[0].phase = phase;
    if (has(drive(raceOf(spin), 300, () => false), "stumble")) hit++; else free++;
  }
  check("회전 막대: 위상에 따라 막기도 하고 열리기도 한다", hit > 3 && free > 3, { hit, free });
  ev = drive(raceOf(spin), 300, pressAt(28.6, TAP));
  check("회전 막대: 뛰면 언제나 넘는다", !has(ev, "stumble"));
}

// ── 3. 넘어짐과 연타 ──
{
  // 첫 울타리는 넘고 둘째에서 넘어진다.
  const race = raceOf([["hurdle", 30], ["hurdle", 60]]);
  const r = race.runners[0];
  let flowBefore = -1, slowTicks = 0, fastest = 0;
  const ev = drive(race, 640, pressAt(28.6, TAP), x => {
    const q = x.runners[0];
    if (q.s > 45 && q.s < 55) flowBefore = q.flow;
    if (x.tick < q.stumbleUntil) { slowTicks++; fastest = Math.max(fastest, q.v); }
  });
  check("둘째 울타리에서 한 번 넘어진다", count(ev, "stumble") === 1 && count(ev, "clear") === 1, ev.map(e => e.type));
  check("넘어지면 쌓인 흐름이 0이 된다", flowBefore === 1 && r.flow === 0, [flowBefore, r.flow]);
  check("혼자 달릴 때 넘어짐은 0.8초다", slowTicks === RULES.stumbleTicks - 1, slowTicks);
  check("넘어진 동안 속도는 4를 넘지 않는다", fastest <= RULES.stumbleSpeed + 1e-9, fastest);
  check("넘어짐이 끝나면 기본 속도로 돌아온다", near(r.v, RULES.baseSpeed, 1e-6), r.v);

  // 누른 채로 있으면 한 번만 뛴다.
  const hold = raceOf([]);
  const evHold = drive(hold, 300, (_, t) => t > 10);
  check("누르고 있어도 한 번만 뛴다", count(evHold, "jump") === 1, count(evHold, "jump"));

  // 점프 예약: 착지 직전에 누르면 착지하자마자 다시 뛴다.
  const buf = raceOf([]);
  let landTick = -1;
  const a = Core.arc(8, "tap");
  const evBuf = drive(buf, 200, (_, t) => (t >= 60 && t < 62) || (t >= 60 + a.n - 4 && t < 60 + a.n - 2));
  const jumps = evBuf.filter(e => e.type === "jump").map(e => e.tick);
  landTick = (evBuf.find(e => e.type === "land") || {}).tick;
  check("착지 직전 입력은 착지 뒤 바로 점프가 된다", jumps.length === 2 && jumps[1] - landTick <= 1, { jumps, landTick });

  // 넘어진 직후에도 구덩이를 넘을 수 있다(점프 중 최저 속도).
  const slow = raceOf([["hurdle", 30], ["pit", 34]]);
  const evSlow = drive(slow, 400, pressAt(33.4, TAP));
  check("넘어진 직후에도 좁은 구덩이를 넘는다", has(evSlow, "stumble") && !has(evSlow, "pitFall"), evSlow.map(e => e.type));
}

// ── 4. 미리 계산한 통과 입력이 실제 경기에서 통한다 ──
{
  // 속도를 고정하려고 검사에서만 흐름과 사탕 시간을 틱마다 덮어쓴다.
  const setups = [[8, r => { r.flow = 0; }], [11, r => { r.flow = RULES.flowMax; }], [14, r => { r.flow = RULES.flowMax; r.candyUntil = 1e9; }]];
  let bad = [];
  for (const piece of Core.PIECES) {
    for (const [speed, fix] of setups) {
      for (const shift of [0, -0.06, 0.06]) {
        // 부품 간격은 범위의 가운데 값으로 놓는다.
        const placed = Core.placePiece(piece, 60, 0, () => 0.5);
        const course = courseOf(placed.map(o => [o.type === "ring" ? "ring" : o.u1 !== undefined ? "window" : o.type === "pit" && o.end - o.s > 3 ? "widePit" : o.type === "arch" && o.end - o.s > 1 ? "tunnel" : o.type, o.s]), 200);
        for (const o of course.obstacles) if (o.type === "spinner") o.phase = 0;
        const sol = Core.solve(course.obstacles, speed, { start: 0 });
        if (!sol.ok) { bad.push(piece.name + "@" + speed + " 해 없음"); continue; }
        const race = raceOf(course);
        const r = race.runners[0];
        r.v = speed;
        let next = 0, hold = 0;
        const ev = [];
        for (let i = 0; i < 900 && r.s < 150; i++) {
          fix(r); r.v = speed;
          let jump = false;
          if (hold > 0) { hold--; jump = true; }
          else if (next < sol.plan.length && r.grounded && r.s >= sol.plan[next].p + shift * speed - speed * DT / 2) {
            jump = true;
            hold = (sol.plan[next].kind === "full" ? FULL : TAP) - 1;
            next++;
          }
          for (const e of race.step({ a: { jump, item: false } })) ev.push(e);
        }
        if (has(ev, "stumble") || has(ev, "pitFall")) bad.push(piece.name + "@" + speed + (shift ? " " + shift * 1000 + "ms" : ""));
      }
    }
  }
  check("모든 조각: 계산한 입력과 앞뒤 60ms 입력이 실제로 통과한다", bad.length === 0, bad.slice(0, 12));
}

// ── 5. 아이템 ──
{
  let race = raceOf([["hurdle", 30]]);
  race.runners[0].item = "shield";
  let ev = [];
  for (let i = 0; i < 300; i++) for (const e of race.step({ a: { jump: false, item: i === 100 } })) ev.push(e);
  check("보호 방울: 넘어짐을 한 번 막는다", has(ev, "block") && !has(ev, "stumble"));
  check("보호 방울: 막힌 장애물은 흐름을 올리지 않는다", race.runners[0].flow === 0);

  race = raceOf([["hurdle", 30], ["hurdle", 45]]);
  race.runners[0].item = "shield";
  ev = [];
  for (let i = 0; i < 400; i++) for (const e of race.step({ a: { jump: false, item: i === 100 } })) ev.push(e);
  check("보호 방울: 두 번째는 못 막는다", count(ev, "block") === 1 && count(ev, "stumble") === 1);

  race = raceOf([]);
  race.runners[0].item = "candy";
  let vmax = 0;
  for (let i = 0; i < 400; i++) { race.step({ a: { jump: false, item: i === 120 } }); vmax = Math.max(vmax, race.runners[0].v); }
  check("도약 사탕: 2초 동안 빨라졌다가 돌아온다", vmax > 10.5 && near(race.runners[0].v, 8, 1e-6), { vmax, v: race.runners[0].v });

  const air = g => {
    const x = raceOf([]);
    if (g) x.runners[0].item = "balloon";
    let n = 0;
    for (let i = 0; i < 400; i++) { x.step({ a: { jump: i >= 130 && i < 130 + FULL, item: i === 120 } }); if (!x.runners[0].grounded) n++; }
    return n;
  };
  check("풍선 다발: 체공이 길어진다", air(true) > air(false) * 1.4, { balloon: air(true), plain: air(false) });

  // 로켓은 2.5초(32.5m)를 난다. 그 비행 구간 안팎에 장애물 셋을 둔다(뛰지 않는 토끼라 내린 뒤에 남은 장애물이 있으면 거기에 걸린다. 구덩이 위에 내리지 않도록 착지 자리를 고른다).
  race = raceOf([["hurdle", 25], ["wall", 30], ["pit", 35]]);
  race.runners[0].item = "rocket";
  ev = [];
  for (let i = 0; i < 500; i++) for (const e of race.step({ a: { jump: false, item: i === 150 } })) ev.push(e);
  check("당근 로켓: 날아가는 동안 아무것에도 걸리지 않는다", !has(ev, "stumble") && !has(ev, "pitFall") && has(ev, "land"), ev.map(e => e.type));
  check("당근 로켓: 넘어간 장애물은 흐름을 올리지 않는다", race.runners[0].clears === 0, race.runners[0].clears);
  {
    // 비행 시간과 거리를 직접 잰다(내릴 자리가 비어 있으면 정해진 시간만 난다).
    const x = raceOf([]);
    x.runners[0].item = "rocket";
    let flown = 0, from = null, to = null;
    for (let i = 0; i < 400; i++) {
      x.step({ a: { jump: false, item: i === 60 } });
      const r = x.runners[0];
      if (r.rocketUntil > 0) { flown++; if (from === null) from = r.s; to = r.s; }
    }
    const want = RULES.rocketTicks * RULES.rocketSpeed * Core.DT;
    check("당근 로켓: 2.5초 동안 13m/s로 32.5m를 난다", RULES.rocketTicks === 150 && RULES.rocketSpeed === 13 && Math.abs(flown - RULES.rocketTicks) <= 1 && Math.abs((to - from) - want) < RULES.rocketSpeed * Core.DT * 2 + 1e-9, { flown, distance: to - from, want });
  }

  // 솜사탕: 바로 앞 순위가 맞고, 맞은 뒤 3초는 다시 맞지 않는다.
  race = Core.createRace({ seed: 3, players: [{ id: "a" }, { id: "b" }, { id: "c" }], course: courseOf([], 400), hazards: false, countdown: 0, shuffleLanes: false });
  const [a, b, c] = race.runners;
  drive(race, 60, () => false);
  a.s += 20; b.s += 10;
  c.item = "floss"; b.item = "floss";
  ev = [];
  for (let i = 0; i < 120; i++) for (const e of race.step({ c: { jump: false, item: i === 5 }, b: { jump: false, item: i === 50 } })) ev.push(e);
  const hits = ev.filter(e => e.type === "candyHit");
  check("솜사탕: 바로 앞 순위가 0.6초 뒤에 맞는다", hits.length === 2 && hits[0].id === "b" && hits[0].hit && hits[0].tick - 65 === RULES.flossDelay, hits);
  check("솜사탕: 2위가 던지면 1위가 맞는다", hits.length === 2 && hits[1].id === "a" && hits[1].hit, hits);
  c.item = "floss";
  ev = [];
  for (let i = 0; i < 90; i++) for (const e of race.step({ c: { jump: false, item: i === 5 } })) ev.push(e);
  check("솜사탕: 맞은 뒤 3초 안에는 다시 맞지 않는다", ev.some(e => e.type === "candyHit" && e.id === "b" && !e.hit), ev.filter(e => e.type === "candyHit"));
  a.item = "floss";
  ev = [];
  for (let i = 0; i < 90; i++) for (const e of race.step({ a: { jump: false, item: i === 5 } })) ev.push(e);
  check("솜사탕: 선두가 던지면 바로 뒤 순위에게 간다", ev.some(e => e.type === "candyHit" && e.id === "b"), ev.filter(e => e.type === "candyHit"));
}

// ── 5-1. 상태이상과 방해 아이템 ──
{
  const trio = parts => {
    const race = Core.createRace({ seed: 3, players: [{ id: "a" }, { id: "b" }, { id: "c" }], course: courseOf(parts || [], 600), hazards: false, countdown: 0, shuffleLanes: false });
    drive(race, 60, () => false);
    race.runners[0].s += 20; race.runners[1].s += 10;
    return race;
  };
  const run = (race, n, inputAt) => { const ev = []; for (let i = 0; i < n; i++) for (const e of race.step(inputAt(i))) ev.push(e); return ev; };
  const statusOf = (ev, id) => ev.filter(e => e.type === "status" && e.id === id).map(e => e.status);

  // 코코넛: 선두를 노리고 넉백시킨다.
  let race = trio();
  let [a, b, c] = race.runners;
  c.item = "coconut";
  let ev = run(race, 5 + RULES.coconutDelay + 2, i => ({ c: { jump: false, item: i === 5 } }));
  check("코코넛: 3위가 던지면 선두가 맞아 스턴(0.8초)에 걸리고 자세는 넘어짐이다", statusOf(ev, "a").join() === "stun" && statusOf(ev, "b").length === 0 && a.stumbleUntil === 0 && a.tumbleUntil > 0 && race.stateOf(a, a.tumbleUntil - 1) === "stumble", { a: statusOf(ev, "a"), tumbleUntil: a.tumbleUntil });
  check("코코넛 스턴: 넘어진 것으로 세지 않는다", a.stumbles === 0);
  {
    // 분노: 충돌 3번이 창(10초) 안에 쌓이면 켜지고 속도가 붙는다. 창 밖의 충돌은 세지 않는다.
    const x = raceOf([]), r = x.runners[0], T = x.tick;
    x.hit(r, T, []); x.hit(r, T + 1, []);
    const before = r.rageUntil;
    x.hit(r, T + 2, []);
    check("분노: 충돌 2번까지는 켜지지 않고 3번째에 켜진다", before === 0 && r.rageUntil === T + 2 + RULES.rageTicks && r.hitTicks.length === 0, { before, rageUntil: r.rageUntil });
    const y = raceOf([]), q = y.runners[0];
    y.hit(q, 0, []); y.hit(q, 1, []); y.hit(q, RULES.rageWindow + 5, []);
    check("분노: 창 밖으로 벗어난 충돌은 세지 않는다", q.rageUntil === 0 && q.hitTicks.length === 1, { rageUntil: q.rageUntil, hits: q.hitTicks });
  }
  {
    const x = raceOf([]);
    const r = x.runners[0];
    drive(x, 200, () => false);
    r.flow = 4;
    const flow = r.flow, s0 = r.s;
    x.afflict(r, x.tick, "knockback", [], "t");
    let back = s0;
    for (let i = 0; i < 40; i++) { x.step({ a: { jump: false, item: false } }); back = Math.min(back, r.s); }
    check("넉백: 실제로 뒤로 밀렸다가 다시 달린다", back < s0 - 0.8 && r.s > back && r.push === 0, { s0, back, s: r.s, push: r.push });
    check("넉백: 흐름은 깎이지 않는다", r.flow === flow, r.flow);
  }
  {
    const x = raceOf([]);
    const r = x.runners[0];
    drive(x, 200, () => false);
    r.flow = RULES.flowMax;
    r.slipUntil = x.tick + RULES.slipTicks;
    const v0 = r.v;
    drive(x, RULES.slipTicks, () => false);
    const slid = r.v - v0;
    drive(x, RULES.slipTicks, () => false);
    check("미끄러짐: 그동안은 속도가 거의 바뀌지 않는다(관성)", slid < RULES.accel * DT * RULES.slipTicks * 0.2 && r.v - v0 > slid * 3, { slid, after: r.v - v0 });
  }

  // 팽이: 바로 앞 순위가 혼란에 걸린다. 혼란 중에는 짧게/길게가 뒤바뀐다.
  race = trio(); [a, b, c] = race.runners;
  c.item = "top";
  ev = run(race, 5 + RULES.topDelay + 2, i => ({ c: { jump: false, item: i === 5 } }));
  check("팽이: 바로 앞 순위가 혼란에 걸린다", statusOf(ev, "b").join() === "confuse" && race.snapshot().players[1].confuseUntil > 0, statusOf(ev, "b"));
  const peak = (confused, hold) => {
    const x = raceOf([]);
    drive(x, 100, () => false);
    if (confused) x.runners[0].confuseUntil = x.tick + 600;
    let top = 0;
    for (let i = 0; i < 80; i++) { x.step({ a: { jump: i < hold, item: false } }); top = Math.max(top, x.runners[0].y); }
    return top;
  };
  check("혼란: 짧게 누르면 긴 점프가 나온다", near(peak(true, TAP), peak(false, FULL), 0.01), [peak(true, TAP), peak(false, FULL)]);
  check("혼란: 길게 누르면 짧은 점프가 나온다", peak(true, FULL) < Core.SHAPES.wall.h1 && peak(true, FULL) > Core.SHAPES.hurdle.h1, peak(true, FULL));

  // 배터리: 나보다 앞선 모두가 스턴된다.
  race = trio(); [a, b, c] = race.runners;
  c.item = "battery"; a.item = "candy";
  ev = run(race, 5 + RULES.batteryDelay + 1, i => ({ c: { jump: false, item: i === 5 } }));
  check("배터리: 앞선 모두가 스턴된다", statusOf(ev, "a").join() === "stun" && statusOf(ev, "b").join() === "stun" && statusOf(ev, "c").length === 0, ev.filter(e => e.type === "status"));
  check("배터리 스턴은 당한 기본 스턴보다 길다(0.55초)", RULES.batteryStunTicks > RULES.hitStunTicks && RULES.batteryStunTicks === Math.round(0.55 * Core.HZ), [RULES.batteryStunTicks, RULES.stunTicks]);
  ev = run(race, 10, i => ({ a: { jump: i === 1, item: i === 1 } }));
  check("스턴: 점프와 아이템이 먹지 않는다", !has(ev, "jump", "a") && !has(ev, "useItem", "a") && a.item === "candy" && race.snapshot().players[0].state === "stun", ev.map(e => e.type));
  ev = run(race, RULES.batteryStunTicks + 30, i => ({ a: { jump: i === RULES.batteryStunTicks, item: false } }));
  check("스턴: 끝나면 다시 뛸 수 있고 넘어진 것으로 세지 않는다", has(ev, "jump", "a") && a.stumbles === 0, a.stumbles);
  b.item = "coconut";
  ev = run(race, RULES.coconutDelay + 5, i => ({ b: { jump: false, item: i === 0 } }));
  check("맞은 뒤 3초 안에는 다른 방해 아이템도 맞지 않는다", ev.some(e => e.type === "itemHit" && e.id === "a" && !e.hit) && statusOf(ev, "a").length === 0, ev.filter(e => e.type === "itemHit"));

  // 폭탄: 바로 앞 순위의 머리에 얹히고 3~5초 뒤에 터진다. 그 토끼의 레인과 양옆 레인, 앞뒤 2.4m 안의 토끼가 스턴된다.
  {
    const toBoom = x => { const bomb = x.bombs[0]; while (x.tick < bomb.boomTick) x.step({}); return bomb; };
    race = trio(); [a, b, c] = race.runners;
    c.item = "bomb";
    ev = run(race, 1, () => ({ c: { jump: false, item: true } }));
    let bomb = race.bombs[0];
    const fuse = bomb ? bomb.boomTick - bomb.setTick : -1;
    const shown = race.snapshot().bombs[0];
    check("폭탄: 바로 앞 순위에게 얹히고 3~5초 뒤에 터진다", has(ev, "useItem", "c") && !!bomb && bomb.target === "b" && fuse >= RULES.bombFuseMin && fuse <= RULES.bombFuseMax && !!shown && near(shown.boomAt - shown.setAt, fuse * DT, 1e-9) && !shown.boomed, { fuse, shown });
    toBoom(race);
    a.s = b.s + RULES.bombReach - 0.1; c.s = b.s - RULES.bombReach - 0.1;
    ev = run(race, 1, () => ({}));
    check("폭탄: 인 토끼와 범위 안의 옆 레인 토끼가 스턴되고, 앞뒤로 2.4m를 벗어난 토끼는 맞지 않는다", statusOf(ev, "b").join() === "stun" && statusOf(ev, "a").join() === "stun" && statusOf(ev, "c").length === 0, ev.filter(e => e.type === "status" || e.type === "itemHit"));
    const boom = race.snapshot().events.find(e => e.type === "bombBoom");
    check("폭탄: 터진 자리와 휘말린 토끼가 사건과 스냅숏에 남는다", !!boom && boom.target === "b" && boom.hits.join() === "a,b" && race.snapshot().bombs[0].boomed, boom);

    // 두 레인 떨어진 토끼는 나란히 있어도 맞지 않는다. 붙인 토끼도 범위 안이면 맞는다. 방울은 한 번 막는다.
    race = trio(); [a, b, c] = race.runners;
    b.item = "bomb";
    run(race, 1, () => ({ b: { jump: false, item: true } }));
    bomb = toBoom(race);
    c.s = a.s; b.s = a.s - 1;
    a.shield = 1; a.shieldUntil = race.tick + 10;
    ev = run(race, 1, () => ({}));
    check("폭탄: 두 레인 떨어지면 맞지 않고, 붙인 토끼도 범위 안이면 맞고, 방울은 막는다", bomb.target === "a" && has(ev, "block", "a") && statusOf(ev, "a").length === 0 && statusOf(ev, "b").join() === "stun" && statusOf(ev, "c").length === 0, ev.filter(e => e.type === "status" || e.type === "block"));
  }

  // 주사위: 쓰는 순간 눈이 정해지고 자기에게만 작용한다. 눈은 시드·토끼·틱으로만 정해진다.
  {
    // 쓰는 틱을 하나씩 늦춰 가며 여섯 눈이 모두 나오는 경우를 모은다.
    const roll = wait => {
      const x = trio(), r = x.runners[2];
      run(x, wait, () => ({}));
      r.item = "dice";
      const ev = run(x, 1, () => ({ c: { jump: false, item: true } }));
      const e = ev.find(q => q.type === "dice" && q.id === "c");
      return { x, r, ev, wait, value: e ? e.value : 0 };
    };
    const byFace = {};
    let same = true;
    for (let wait = 0; wait < 80; wait++) {
      const one = roll(wait);
      if (one.value !== roll(wait).value) same = false;
      if (!byFace[one.value]) byFace[one.value] = one;
    }
    const faces = Object.keys(byFace).map(Number).sort();
    check("주사위: 여섯 눈이 모두 나오고, 같은 틱에 쓰면 같은 눈이 나온다", faces.join() === "1,2,3,4,5,6" && same, faces);
    if (faces.join() === "1,2,3,4,5,6") {
      const snapOf = o => o.x.snapshot().players.find(p => p.id === "c");
      check("주사위: 굴린 눈이 사건과 스냅숏에 남고 아이템 칸이 빈다", [1, 2, 3, 4, 5, 6].every(n => byFace[n].r.diceRoll === n && snapOf(byFace[n]).diceRoll === n && byFace[n].r.item === null && has(byFace[n].ev, "useItem", "c")), faces);
      check("주사위 1: 스턴에 걸린다", statusOf(byFace[1].ev, "c").join() === "stun" && byFace[1].r.stunUntil > 0, byFace[1].ev.map(e => e.type));
      {
        const o = byFace[2];
        const slowed = statusOf(o.ev, "c").join() === "slow" && near(snapOf(o).slowUntil, (o.x.tick - 1 + RULES.diceSlowTicks) * DT, 1e-9);
        // 주사위를 쓰지 않은 같은 경기와 견준다(뒤따라가는 가속 같은 다른 보정은 양쪽이 같다).
        const y = trio(), twin = y.runners[2];
        run(y, o.wait + 1, () => ({}));
        run(o.x, 60, () => ({})); run(y, 60, () => ({}));
        check("주사위 2: 2초 동안 느려지고 점프는 된다", slowed && near(twin.v - o.r.v, RULES.diceSlow, 0.3) && has(run(o.x, 2, i => ({ c: { jump: i === 0, item: false } })), "jump", "c"), { slow: o.r.v, plain: twin.v });
      }
      {
        const o = byFace[3];
        const armed = o.r.bigJumpUntil === o.x.tick - 1 + RULES.diceJumpTicks;
        let ev = run(o.x, 2, i => ({ c: { jump: i === 0, item: false } }));
        const big = ev.find(e => e.type === "jump" && e.id === "c");
        const vy = o.r.vy;
        while (!o.r.grounded) run(o.x, 1, () => ({}));
        ev = run(o.x, 2, i => ({ c: { jump: i === 0, item: false } }));
        const next = ev.find(e => e.type === "jump" && e.id === "c");
        check("주사위 3: 다음 점프 한 번만 트램펄린만큼 뜬다", armed && !!big && big.big === true && vy > RULES.jumpSpeed && o.r.bigJumpUntil === 0 && !!next && !next.big, { armed, big, vy, next });
      }
      check("주사위 4: 사탕과 같은 가속이 붙는다", byFace[4].r.candyUntil === byFace[4].x.tick - 1 + RULES.candyTicks, byFace[4].r.candyUntil);
      check("주사위 5: 방울과 같은 방어가 한 번 생긴다", byFace[5].r.shield === 1 && byFace[5].r.shieldUntil === byFace[5].x.tick - 1 + RULES.shieldTicks, byFace[5].r.shield);
      check("주사위 6: 로켓처럼 날고 로켓보다 짧다", snapOf(byFace[6]).state === "rocket" && byFace[6].r.rocketUntil === byFace[6].x.tick - 1 + RULES.diceRocketTicks && RULES.diceRocketTicks <= RULES.rocketTicks, byFace[6].r.rocketUntil);
    }
  }

  // 바나나 껍질: 바로 앞 순위의 레인에 놓인다. 밟으면 미끄러지고 뛰어넘으면 아무 일 없다.
  for (const dodge of [false, true]) {
    race = trio(); [a, b, c] = race.runners;
    c.item = "banana";
    ev = run(race, 8, i => ({ c: { jump: false, item: i === 5 } }));
    const peel = race.hazards.find(h => h.type === "banana");
    const okSpawn = peel && peel.lanes[0] === b.lane && peel.s > b.s && peel.start - peel.warnFrom >= RULES.bananaWarn;
    if (!dodge) check("바나나 껍질: 바로 앞 순위의 레인 앞쪽에 예고와 함께 놓인다", !!okSpawn, peel);
    const press = pressAt(peel.s - 0.3 - 8 * 0.3, TAP);
    ev = drive(race, 200, (r, t) => dodge && r.id === "b" && press(r, t));
    if (dodge) check("바나나 껍질: 뛰어넘으면 미끄러지지 않는다", statusOf(ev, "b").length === 0, statusOf(ev, "b"));
    else check("바나나 껍질: 밟으면 미끄러지고, 다른 레인은 영향이 없다", statusOf(ev, "b").join() === "slip" && statusOf(ev, "a").length === 0 && statusOf(ev, "c").length === 0 && b.stumbles === 0, ev.filter(e => e.type === "status"));
  }
  {
    const x = raceOf([["hurdle", 40]]);
    const r = x.runners[0];
    const ev2 = [];
    for (let i = 0; i < 400; i++) {
      if (r.s >= 36 && r.slipUntil === 0) r.slipUntil = x.tick + RULES.slipTicks;
      for (const e of x.step({ a: { jump: r.s >= 37, item: false } })) ev2.push(e);
    }
    check("미끄러짐: 점프가 막혀 앞의 울타리에 걸린다", has(ev2, "stumble") && !ev2.some(e => e.type === "jump" && e.tick < 300 && r.s < 40), ev2.map(e => e.type));
  }
  {
    // 방울은 방해 아이템을 막는다.
    race = trio(); [a, b, c] = race.runners;
    c.item = "top"; b.item = "shield";
    ev = run(race, 5 + RULES.topDelay + 2, i => ({ c: { jump: false, item: i === 5 }, b: { jump: false, item: i === 0 } }));
    check("보호 방울: 방해 아이템을 한 번 막는다", has(ev, "block", "b") && statusOf(ev, "b").length === 0, ev.map(e => e.type));
  }

  // 음주: 점프가 0~6틱 늦게 나가고, 같은 시드면 늘 같다.
  const delays = seed => {
    const out = [];
    const x = raceOf([], { seed });
    drive(x, 100, () => false);
    x.runners[0].drunkUntil = x.tick + 100000;
    for (let k = 0; k < 20; k++) {
      const t0 = x.tick;
      let at = -1;
      for (let i = 0; i < 70; i++) for (const e of x.step({ a: { jump: i < TAP, item: false } })) if (e.type === "jump" && at < 0) at = e.tick - t0;
      out.push(at);
    }
    return out;
  };
  const d1 = delays(7), d2 = delays(7);
  check("음주: 점프가 0~6틱 늦게 나간다", d1.every(d => d >= 0 && d <= RULES.drunkDelay) && new Set(d1).size >= 4, d1);
  check("음주: 같은 시드면 늦는 정도가 같다", d1.join() === d2.join());

  // 탈진: 흐름이 가득 차도 속도가 오르지 않는다.
  {
    const x = raceOf([]);
    const r = x.runners[0];
    drive(x, 100, () => false);
    r.flow = RULES.flowMax; r.tiredUntil = x.tick + RULES.tiredTicks;
    drive(x, RULES.tiredTicks - 5, () => false);
    const tired = r.v;
    drive(x, 240, () => false);
    check("탈진: 흐름 상한이 1단계로 묶였다가 풀린다", near(tired, RULES.baseSpeed + RULES.flowStep * RULES.tiredCap, 0.01) && near(r.v, RULES.baseSpeed + RULES.flowStep * RULES.flowMax, 0.01), [tired, r.v]);
  }

  // 안개·땡볕 띠.
  for (const [type, field, status] of [["mist", "drunkUntil", "drunk"], ["sun", "tiredUntil", "tired"]]) {
    const x = raceOf([]);
    const r = x.runners[0];
    drive(x, 60, () => false);
    x.spawn(type, { band: true, lanes: [r.lane], s: r.s + 10, sEnd: r.s + 20, target: r.id }, x.tick, RULES.bandWarn, RULES.bandTicks);
    const ev3 = drive(x, 200, () => false);
    check("띠 방해물(" + type + "): 지나가면 " + status + " 상태가 한 번 걸린다", statusOf(ev3, "a").join() === status && r[field] > 0 && r.stumbles === 0, statusOf(ev3, "a"));
  }
}

// ── 6. 풍선 줄 ──
{
  const course = courseOf([], 400);
  course.itemRows = [40, 60];
  const players = Array.from({ length: 8 }, (_, i) => ({ id: "p" + i }));
  const tally = {};
  for (let seed = 1; seed <= 300; seed++) {
    const race = Core.createRace({ seed, players, course, hazards: false, countdown: 0, shuffleLanes: false });
    race.runners.forEach((r, i) => { r.s = 30 - i; r.v = 8; });
    const ev = drive(race, 280, () => false);
    for (const e of ev) if (e.type === "pickup" && e.ref === "r0") {
      const rank = race.runners.findIndex(r => r.id === e.id);
      const group = rank < 2 ? 0 : rank < 5 ? 1 : 2;
      tally[group] = tally[group] || {};
      tally[group][e.item] = (tally[group][e.item] || 0) + 1;
    }
    if (seed === 1) check("풍선 줄: 들고 있으면 다음 줄에서 바뀌지 않는다", count(ev, "pickup") === 8, count(ev, "pickup"));
  }
  check("풍선 줄: 앞 순위에는 로켓·풍선이 나오지 않는다", !tally[0].rocket && !tally[0].balloon, tally[0]);
  check("풍선 줄: 중간 순위에는 로켓이 나오지 않는다", !tally[1].rocket, tally[1]);
  const low = tally[2], lowTotal = Object.values(low).reduce((x, y) => x + y, 0);
  check("풍선 줄: 뒤 순위의 로켓 비율이 표의 값 안팎이다", RULES.itemTable[2][4] > 0 && near(low.rocket / lowTotal, RULES.itemTable[2][4] / 100, 0.05), low);
  check("풍선 줄: 주사위는 중간 순위에만 나온다", !tally[0].dice && tally[1].dice > 0 && !low.dice, tally);
  check("풍선 줄: 배터리는 앞 순위에 없고 뒤로 갈수록 늘며, 코코넛·팽이는 앞 순위에 나오지 않는다", !tally[0].battery && (tally[1].battery || 0) / Object.values(tally[1]).reduce((x, y) => x + y, 0) < low.battery / lowTotal && low.battery > 0 && !tally[0].coconut && !tally[0].top, tally);
}

// ── 7. 순위 보정 ──
{
  const players = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  const make = () => Core.createRace({ seed: 5, players, course: courseOf([], 4000), hazards: false, countdown: 0, shuffleLanes: false });
  let race = make();
  drive(race, RULES.headwindFrom + 600, () => false, x => { x.runners.forEach((r, i) => { r.flow = RULES.flowMax; }); x.runners[0].s = Math.max(x.runners[0].s, x.runners[1].s + 0.5); x.runners[1].s = Math.max(x.runners[1].s, x.runners[2].s + 0.5); x.runners[2].s = Math.max(x.runners[2].s, x.runners[3].s + 40); });
  const [a, b, c, d] = race.runners;
  check("맞바람: 1위의 흐름 상한이 정해진 만큼 낮다", near(a.v, 8 + 0.5 * (RULES.flowMax - RULES.headwind[0]), 0.01), a.v);
  check("맞바람: 2위는 1위보다 덜 받는다", b.v > a.v + 0.5, [a.v, b.v]);
  check("바람막이: 뒤처진 토끼는 상한까지만 빨라진다", near(d.v, Math.min(RULES.maxSpeed, 8 + 0.5 * (RULES.flowMax - RULES.headwind[3]) + RULES.slipMax), 0.01), d.v);
  check("속도 상한 14를 넘지 않는다", race.runners.every(r => r.v <= RULES.maxSpeed + 1e-9));

  // 맞바람 표 전체: 8명 경주에서 순위마다 흐름 상한이 표대로 낮아지고, 표 밖 순위(6~8위)는 깎이지 않는다.
  {
    const eight = Core.createRace({ seed: 5, players: Array.from({ length: 8 }, (_, i) => ({ id: "w" + i })), course: courseOf([], 4000), hazards: false, countdown: 0, shuffleLanes: false });
    // 틱마다 w0 이 맨 앞, w7 이 맨 뒤가 되도록 위치를 고정한다(간격 3m).
    drive(eight, RULES.headwindFrom + 5, () => false, x => { x.runners.forEach((r, i) => { r.s = 200 - i * 3; r.flow = RULES.flowMax; }); });
    const caps = eight.runners.map(r => eight.ctxNow.get(r.id).cap);
    const want = eight.runners.map((_, i) => RULES.flowMax - (RULES.headwind[i] || 0));
    check("맞바람: 8명이면 순위마다 상한이 표대로 낮아진다(표의 모든 단계)", caps.every((c, i) => near(c, want[i], 1e-9)), caps);
    check("맞바람: 표보다 뒤 순위는 상한이 깎이지 않는다", caps.slice(RULES.headwind.length).every(c => c === RULES.flowMax), caps);
    check("맞바람: 앞 순위일수록 상한이 같거나 낮다(뒤집히지 않는다)", caps.every((c, i) => i === 0 || c >= caps[i - 1]), caps);
    check("맞바람: 표 값이 모두 양수이고 위에서 아래로 줄어든다", RULES.headwind.every((h, i) => h > 0 && (i === 0 || h < RULES.headwind[i - 1])), RULES.headwind);
  }

  // 넘어짐 회복은 순위가 낮을수록 빠르다.
  const two = Core.createRace({ seed: 5, players: [{ id: "a" }, { id: "b" }], course: courseOf([["hurdle", 30]], 400), hazards: false, countdown: 0, shuffleLanes: false });
  two.runners[0].s = 5;
  const ev = drive(two, 300, () => false);
  const st = ev.filter(e => e.type === "stumble");
  const span = {};
  drive(Object.assign(two), 0, () => false);
  const again = Core.createRace({ seed: 5, players: [{ id: "a" }, { id: "b" }], course: courseOf([["hurdle", 30]], 400), hazards: false, countdown: 0, shuffleLanes: false });
  again.runners[0].s = 5;
  const until = {};
  drive(again, 300, () => false, x => { for (const r of x.runners) if (r.stumbleUntil > 0 && until[r.id] === undefined) until[r.id] = r.stumbleUntil; });
  for (const e of st) span[e.id] = until[e.id] - e.tick;
  check("넘어짐 회복: 뒤 순위가 정해진 만큼 짧다", span.a === RULES.stumbleTicks && span.b === RULES.stumbleTicks - RULES.stumbleRankRelief, span);
}

// ── 8. 종료 판정 ──
{
  const players = [{ id: "a" }, { id: "b" }];
  let race = Core.createRace({ seed: 1, players, course: courseOf([], 100), hazards: false, countdown: 0, shuffleLanes: false });
  race.runners[0].s = 99.80; race.runners[1].s = 99.85;
  race.runners[0].v = 8; race.runners[1].v = 8;
  drive(race, 5, () => false);
  check("결승: 같은 틱에 넘으면 먼저 넘은 쪽이 이긴다", race.winner === "b" && race.phase === "finished" && race.reason === "goal", [race.winner, race.reason]);
  const frozen = JSON.stringify(race.runners.map(r => r.s));
  drive(race, 30, () => true);
  check("종료 뒤에는 상태가 바뀌지 않는다", frozen === JSON.stringify(race.runners.map(r => r.s)));

  race = Core.createRace({ seed: 1, players, course: courseOf([], 100), hazards: false, countdown: 0, shuffleLanes: false });
  race.runners[0].s = 99.9; race.runners[1].s = 99.9;
  race.runners[0].v = 8; race.runners[1].v = 8;
  drive(race, 5, () => false);
  check("결승: 완전히 같으면 참가 순서로 정한다", race.winner === "a", race.winner);

  race = Core.createRace({ seed: 1, players, course: courseOf([], 5000), hazards: false, countdown: 0, shuffleLanes: false });
  race.runners[1].s = 3;
  drive(race, RULES.limit * HZ + 5, () => false);
  check("제한 시간: 가장 멀리 간 토끼가 이긴다", race.winner === "b" && race.reason === "timeout" && race.tick === RULES.limit * HZ, [race.winner, race.reason, race.tick]);

  race = Core.createRace({ seed: 1, players, course: courseOf([], 100), hazards: false });
  check("카운트다운 동안은 출발하지 않는다", race.phase === "countdown");
  drive(race, RULES.countdown * HZ - 1, () => true);
  check("카운트다운 3초", race.phase === "countdown" && race.runners[0].s === 0);
  drive(race, 1, () => false);
  check("카운트다운이 끝나면 달린다", race.phase === "racing" && race.tick === 0);

  race = Core.createRace({ seed: 1, players, course: courseOf([], 100), hazards: false, countdown: 0 });
  race.out("a");
  drive(race, 60, () => false);
  check("나간 참가자는 움직이지 않고 순위 맨 뒤다", race.runners[0].s === 0 && race.ranks[1] === "a", race.ranks);
}

// ── 9. 입력 검사 ──
{
  const race = raceOf([]);
  check("입력 검사: 올바른 입력", JSON.stringify(race.cleanInput({ t: 10, jump: true, item: false, x: 1 })) === JSON.stringify({ t: 10, jump: true, item: false }));
  for (const bad of [null, 3, {}, { t: -1, jump: true, item: false }, { t: 1.5, jump: true, item: false }, { t: 1, jump: 1, item: false }, { t: 1, jump: true }, { t: 1e9, jump: true, item: false }]) {
    check("입력 검사: 잘못된 입력 거부 " + JSON.stringify(bad), race.cleanInput(bad) === null);
  }
  check("입력 읽기: 살짝 누른 점프도 전해진다", race.readInput({ jump: false }, { jump: true, item: true }, 5).jump === true);
}

// ── 10. 같은 시드, 같은 결과 ──
function botRace(seed, options) {
  const roster = Bots.roster();
  const race = Core.createRace(Object.assign({ seed, players: roster }, options));
  const control = Bots.createController(seed, roster, race.course);
  let snap = race.snapshot();
  const kinds = new Set();
  const hazards = new Map();
  let guard = 0;
  while (snap.phase !== "finished" && guard++ < 200 * HZ) {
    race.step(control.inputs(snap));
    snap = race.snapshot();
    for (const e of snap.events) kinds.add(e.type);
    for (const h of snap.hazards) hazards.set(h.id, h);
  }
  return { race, snap, kinds, hazards };
}
{
  const one = botRace(11), two = botRace(11), other = botRace(12);
  const sig = x => JSON.stringify([x.snap.tick, x.snap.winner, x.race.runners.map(r => [r.s, r.flow, r.stumbles, r.falls, r.finishTime])]);
  check("같은 시드는 같은 결과를 낸다", sig(one) === sig(two));
  check("다른 시드는 다른 결과를 낸다", sig(one) !== sig(other));
  check("봇 8명 경기가 GOAL로 끝난다", one.snap.reason === "goal" && one.snap.winner !== null, [one.snap.reason, one.snap.time]);

  const keys = ["tick", "time", "phase", "countdown", "winner", "reason", "climax", "ranks", "players", "hazards", "boss", "events"];
  check("상태 형식: 최상위 항목", keys.every(k => k in one.snap), Object.keys(one.snap));
  const pk = ["id", "lane", "s", "y", "vy", "v", "flow", "state", "item", "shield", "candyUntil", "balloonUntil", "rocketUntil", "immuneUntil", "rows", "finishTime"];
  check("상태 형식: 참가자 항목", pk.every(k => k in one.snap.players[0]), Object.keys(one.snap.players[0]));
  check("상태는 JSON으로 그대로 보낼 수 있다", JSON.stringify(JSON.parse(JSON.stringify(one.snap))) === JSON.stringify(one.snap));
  check("레인이 겹치지 않는다", new Set(one.snap.players.map(p => p.lane)).size === 8);

  // 여러 판에서 나온 사건 종류와 방해물 자리.
  const kinds = new Set(), all = [];
  // 들이받기는 판당 0.1번쯤만 나오므로 넉넉히 40판을 본다.
  for (let seed = 20; seed < 60; seed++) {
    const r = botRace(seed);
    for (const k of r.kinds) kinds.add(k);
    for (const h of r.hazards.values()) all.push({ h, course: r.race.course });
  }
  const expected = ["jump", "land", "clear", "stumble", "pitFall", "respawn", "trampoline", "pickup", "useItem", "candyHit", "itemHit", "status", "block", "hazardWarn", "hazardStart", "bossAppear", "climax", "finish", "bombBoom"];
  check("사건 종류가 모두 나온다", expected.every(k => kinds.has(k)), expected.filter(k => !kinds.has(k)));
  const types = new Set(all.map(x => x.h.type));
  check("방해물 일곱 종류가 모두 나온다", ["gust", "meteor", "drop", "ram", "mist", "sun", "banana"].every(k => types.has(k)), [...types]);
  const crowded = all.filter(({ h, course }) => !h.band && course.obstacles.some(o => o.end > h.s - RULES.hazardRoad + 1e-6 && o.s < h.s + h.length + RULES.hazardRoad - 1e-6));
  check("방해물은 고정 장애물에서 5m 이상 떨어진 빈 길에만 놓인다", crowded.length === 0, crowded.length);
  check("방해물 예고는 0.8초 이상이다", all.every(({ h }) => h.warnUntil - h.warnFrom >= 0.8 - 1e-9));
}

// ── 11. 늦게 도착한 입력 ──
{
  const parts = [["hurdle", 30]];
  // 울타리를 넘으려면 눌러야 하는 틱을 먼저 구한다.
  const dry = raceOf(parts);
  while (dry.runners[0].s < 28.6) dry.step({ a: { jump: false, item: false } });
  const pressTick = dry.tick;
  const TOTAL = pressTick + 90;
  const plain = raceOf(parts);
  let ev = [];
  for (let i = 0; i < TOTAL; i++) for (const e of plain.step({ a: { jump: i >= pressTick && i < pressTick + TAP, item: false } })) ev.push(e);
  check("기준 경기: 제때 누르면 넘는다", has(ev, "clear") && !has(ev, "stumble"), ev.map(e => e.type + "@" + e.tick));

  for (const delay of [3, 8, 12]) {
    const late = raceOf(parts, { history: true });
    for (let i = 0; i < TOTAL; i++) {
      if (i === pressTick + delay) late.applyLate("a", { tick: pressTick, jump: true });
      if (i === pressTick + TAP + delay) late.applyLate("a", { tick: pressTick + TAP, jump: false });
      late.step(i < pressTick + delay ? { a: { jump: false, item: false } } : undefined);
    }
    const p = plain.runners[0], q = late.runners[0];
    check("늦은 입력 " + delay + "틱: 제때 누른 것과 같은 결과", near(p.s, q.s, 1e-9) && p.flow === q.flow && p.stumbles === q.stumbles && p.clears === q.clears, { plain: [p.s, p.flow, p.stumbles], late: [q.s, q.flow, q.stumbles] });
  }

  // 이미 넘어졌다고 알린 뒤에 입력이 도착하면 취소 사건이 나간다.
  const parts2 = [["hurdle", 30]];
  const late = raceOf(parts2, { history: true });
  const seen = [];
  let hitTick = -1;
  for (let i = 0; i < TOTAL; i++) {
    if (hitTick >= 0 && i === hitTick + 3) {
      late.applyLate("a", { tick: pressTick, jump: true });
      late.applyLate("a", { tick: pressTick + TAP, jump: false });
    }
    late.step(hitTick < 0 || i < hitTick + 3 ? { a: { jump: false, item: false } } : undefined);
    for (const e of late.snapshot().events) { seen.push(e); if (e.type === "stumble" && hitTick < 0) hitTick = i; }
  }
  const within = hitTick - pressTick < RULES.lateTicks - 3;
  check("늦은 입력: 넘어진 뒤에 도착하는 상황이 만들어졌다", hitTick > pressTick && within, { hitTick, pressTick });
  check("늦은 입력: 넘어짐이 취소된다", (seen.some(e => e.type === "retract" && e.of === "stumble") && late.runners[0].stumbles === 0), { hitTick, pressTick, seen: seen.map(e => e.type) });

  const old = raceOf(parts, { history: true });
  drive(old, 100, () => false);
  check("너무 늦은 입력은 되돌리지 않고 지금 누른 것으로 친다", old.applyLate("a", { tick: 50, jump: true }) === false && old.runners[0].held === true);
  check("기록을 켜지 않은 경기는 되돌리지 않는다", raceOf(parts).applyLate("a", { tick: 0, jump: true }) === false);

  // 되돌리기를 쓰는 방은 결승선 통과를 0.2초 뒤에 확정한다.
  const fin = Core.createRace({ seed: 1, players: [{ id: "a" }], course: courseOf([], 100), hazards: false, countdown: 0, history: true });
  fin.runners[0].s = 99.9; fin.runners[0].v = 8;
  drive(fin, 2, () => false);
  const early = fin.winner;
  drive(fin, RULES.lateTicks + 1, () => false);
  check("결승선 통과는 되돌릴 수 있는 시간이 지난 뒤 확정한다", early === null && fin.winner === "a", [early, fin.winner]);
}

// ── 12. 장애물마다 다른 정답과 다른 결과 (2026-12-14) ──
{
  // 장애물 하나를 60m 에 두고, 계산한 이륙점에서 hold 틱 동안 누른다(0 이면 안 누른다).
  const run = (shape, hold, kindForPlan) => {
    const course = courseOf([[shape, 60]], 200);
    const race = raceOf(course);
    const r = race.runners[0];
    let at = Infinity;
    if (hold > 0) {
      const o = course.obstacles[0];
      const ranges = Core.takeoffRanges(course.obstacles, o, 8, kindForPlan, RULES.gravity, 0);
      // 정답이 아닌 점프는 통과 구간이 없을 수 있다. 그때는 장애물 2.4m 앞에서 뛴다.
      at = ranges.length ? (ranges[0].a + ranges[0].b) / 2 : o.s - 2.4;
    }
    let left = 0, hitS = null, backMost = Infinity;
    const events = [];
    for (let i = 0; i < 900 && r.s < 80; i++) {
      r.flow = 0;
      let jump = false;
      if (left > 0) { left--; jump = true; }
      else if (at !== Infinity && r.grounded && r.s >= at - 8 * DT / 2) { left = hold - 1; jump = true; at = Infinity; }
      for (const e of race.step({ a: { jump, item: false } })) { events.push(e); if (e.type === "stumble" && hitS === null) hitS = r.s; }
      if (hitS !== null) backMost = Math.min(backMost, r.s);
    }
    const hit = events.find(e => e.type === "stumble");
    return { how: hit ? hit.how : null, r, hitS, backMost, events };
  };
  const TAP = 2, FULLH = RULES.tapMaxTicks + 2;

  const wTap = run("window", TAP, "tap");
  check("창틀: 짧은 점프로 지나간다", wTap.how === null && has(wTap.events, "clear"), wTap.how);
  const wFull = run("window", FULLH, "tap");
  check("창틀: 같은 자리에서 길게 뛰면 위 가로대에 머리를 찧는다", wFull.how === "bonk", wFull.how);
  const wNone = run("window", 0);
  check("창틀: 안 뛰면 아래 턱에 걸려 넘어진다", wNone.how === "trip", wNone.how);
  const a = Core.arc(8, "tap"), f = Core.arc(8, "full");
  check("창틀: 짧은 점프의 머리는 가로대 아래, 긴 점프의 머리는 가로대 안이다",
    a.top + RULES.bodyHeight < Core.SHAPES.window.u0 - 0.1 && f.top + RULES.bodyHeight > Core.SHAPES.window.u0 + 0.3, [a.top, f.top]);

  const wall = run("wall", 0);
  check("벽: 부딪히면 튕긴다(넘어짐이 아니다)", wall.how === "bounce", wall.how);
  check("벽: 실제로 뒤로 0.8m 넘게 밀린다", wall.hitS - wall.backMost > 0.8, [wall.hitS, wall.backMost]);
  const wallTap = run("wall", TAP, "full");
  check("벽: 짧은 점프로는 못 넘는다", wallTap.how === "bounce", wallTap.how);
  check("벽: 긴 점프로 넘는다", run("wall", FULLH, "full").how === null);

  const arch = run("arch", FULLH, "full");
  check("가로대: 뛰면 머리를 찧는다", arch.how === "bonk", arch.how);
  check("가로대: 찧으면 넘어지지 않고 잠깐 멈칫한다", arch.r.stumbles === 1 && !has(arch.events, "respawn") && arch.events.filter(e => e.type === "stumble").length === 1);
  check("가로대: 안 뛰면 그냥 지나간다", run("arch", 0).how === null);

  const hurdle = run("hurdle", 0);
  check("울타리: 걸리면 넘어진다", hurdle.how === "trip", hurdle.how);
  check("울타리: 넘어지면 뒤로 밀리지 않는다", hurdle.backMost >= hurdle.hitS - 1e-9, [hurdle.hitS, hurdle.backMost]);
  const pit = run("pit", 0);
  check("구덩이: 빠지면 넘어짐이 아니라 추락이다", pit.how === null && has(pit.events, "pitFall") && has(pit.events, "respawn"));

  // 고리: 얇은 살 사이로 지나가고, 부딪히면 부서진다.
  const ring = Core.SHAPES.ring;
  check("고리: 걸리는 곳은 작고 사이는 넉넉하다", ring.h1 - ring.h0 <= 0.25 && ring.u1 - ring.u0 <= 0.25 && ring.u0 - ring.h1 >= RULES.bodyHeight + 0.6 && ring.u0 - ring.h1 <= RULES.bodyHeight + 1.0, ring);
  const gTap = run("ring", TAP, "tap");
  check("고리: 짧은 점프로 지나가면 부서지지 않는다", gTap.how === null && gTap.r.broke.length === 0 && has(gTap.events, "clear"));
  const gNone = run("ring", 0);
  check("고리: 안 뛰면 아래 살에 걸려 부서진다", gNone.how === "break" && gNone.r.broke.length === 1, gNone.how);
  const gFull = run("ring", FULLH, "tap");
  check("고리: 너무 높이 뛰면 위 살에 걸려 부서진다", gFull.how === "break", gFull.how);
  check("고리: 부서져도 넘어지지 않고 밀리지 않는다", gNone.r.stumbleUntil === 0 && gNone.backMost >= gNone.hitS - 1e-9);
  check("고리: 한 번만 걸린다", gNone.events.filter(e => e.type === "stumble").length === 1);
  {
    // 울타리는 스턴(0.5초, 느려진 속도로 2m쯤) 안에 닿는 자리에 둔다
    const course = courseOf([["ring", 60], ["hurdle", 61.3]], 200);
    const race = raceOf(course);
    const r = race.runners[0];
    r.flow = 5;
    let hitTick = null, flowAfter = null, stunLeft = null, jumped = false;
    const all = [];
    for (let i = 0; i < 900 && r.s < 75; i++) {
      // 부딪힌 뒤 0.5초가 지나기 전에는 눌러도 못 뛴다
      const ev = race.step({ a: { jump: hitTick !== null && race.tick - hitTick < RULES.breakStun - 2 && race.tick % 2 === 0, item: false } });
      for (const e of ev) all.push(e);
      if (hitTick === null && ev.some(e => e.type === "stumble" && e.how === "break")) { hitTick = race.tick; flowAfter = r.flow; stunLeft = r.stunUntil - (race.tick - 1); }
      if (hitTick !== null && race.tick - hitTick < RULES.breakStun - 2 && ev.some(e => e.type === "jump")) jumped = true;
    }
    check("고리: 부딪히면 0.5초 스턴이다", stunLeft === Math.round(0.5 * HZ), stunLeft);
    check("고리: 스턴 동안 점프가 안 나간다", hitTick !== null && !jumped);
    check("고리: 흐름은 그대로다", flowAfter === 5, flowAfter);
    check("고리: 스턴 동안 지나친 장애물에는 걸리지 않는다", all.filter(e => e.type === "stumble").length === 1, all.filter(e => e.type === "stumble").map(e => e.ref));
    check("고리: 스냅샷에 부서진 고리가 실린다", race.snapshot().players[0].broke.length === 1 && race.snapshot().players[0].broke[0] === 0);
  }
  {
    // 고리 구간이 짧은 점프 150ms 이상의 여유를 준다(검사하는 모든 속도)
    const o = Object.assign(Core.makeObstacle("ring", 60, 0), { id: 0 });
    const widths = RULES.checkSpeeds.map(v => Math.max(...Core.takeoffRanges([o], o, v, "tap", RULES.gravity, 0).map(x => x.b - x.a)) / v);
    const win = Object.assign(Core.makeObstacle("window", 60, 0), { id: 0 });
    const wWin = RULES.checkSpeeds.map(v => Math.max(...Core.takeoffRanges([win], win, v, "tap", RULES.gravity, 0).map(x => x.b - x.a)) / v);
    check("고리: 통과 시간 여유가 창틀보다 넓다", widths.every((x, i) => x > wWin[i] && x >= 0.15), [widths, wWin]);
  }

  // 걸린 결과마다 잃는 시간이 다르다. 같은 조건(흐름 6으로 시작)에서 90m 까지 걸린 틱 수를 잰다.
  const ticksTo90 = (shape, hold) => {
    const course = courseOf(shape ? [[shape, 60]] : [], 200);   // shape 가 null 이면 장애물이 없는 길
    const race = raceOf(course);
    const r = race.runners[0];
    r.flow = RULES.flowMax; r.v = RULES.baseSpeed + RULES.flowStep * RULES.flowMax;
    let n = 0, left = 0, fired = false;
    while (r.s < 90 && n < 2000) {
      let jump = false;
      if (left > 0) { left--; jump = true; }
      else if (hold && !fired && r.s >= 57.4) { fired = true; left = hold - 1; jump = true; }
      race.step({ a: { jump, item: false } });
      n++;
    }
    return { n, stumbles: r.stumbles, falls: r.falls };
  };
  const clean = ticksTo90(null, 0), tTrip = ticksTo90("hurdle", 0), tBounce = ticksTo90("wall", 0), tFall = ticksTo90("pit", 0);
  const tBreak = ticksTo90("ring", 0), tBonk = ticksTo90("arch", FULLH);
  const loss = { trip: tTrip.n - clean.n, bounce: tBounce.n - clean.n, fall: tFall.n - clean.n, break: tBreak.n - clean.n, bonk: tBonk.n - clean.n };
  check("손실 비교의 전제: 다섯 경우 모두 실제로 걸렸다", tTrip.stumbles === 1 && tBounce.stumbles === 1 && tBreak.stumbles === 1 && tBonk.stumbles === 1 && tFall.falls === 1 && clean.stumbles === 0, [tTrip, tBounce, tBreak, tBonk, tFall]);
  check("걸린 결과마다 잃는 시간이 있다(모두 0.3초 이상)", Object.values(loss).every(x => x >= 0.3 * HZ), loss);
  check("추락이 가장 크게 잃는다", loss.fall > loss.trip && loss.fall > loss.bounce && loss.fall > loss.bonk && loss.fall > loss.break, loss);
  check("고리를 부수는 것이 일부러 할 만큼 싸지 않다(0.3초 이상 잃는다)", loss.break >= 0.3 * HZ, loss);

  // 방울은 어느 결과든 한 번 막는다.
  for (const shape of ["wall", "window"]) {
    const course = courseOf([[shape, 60]], 200);
    const race = raceOf(course);
    race.runners[0].shield = 1; race.runners[0].shieldUntil = 1e9;
    const ev = drive(race, 600, () => false);
    check("방울: " + shape + " 에 걸려도 한 번 막는다", has(ev, "block") && !has(ev, "stumble"));
  }
}

// ── 13. 풍선 다발은 내려올 때만 느려진다 ──
{
  const top = balloon => {
    const x = raceOf([]);
    if (balloon) { x.runners[0].balloonUntil = 1e9; }
    let best = 0, air = 0;
    for (let i = 0; i < 300; i++) { x.step({ a: { jump: i >= 30 && i < 30 + RULES.tapMaxTicks + 2, item: false } }); best = Math.max(best, x.runners[0].y); if (!x.runners[0].grounded) air++; }
    return { best, air };
  };
  const plain = top(false), floaty = top(true);
  check("풍선 다발: 뜨는 높이는 그대로다", near(plain.best, floaty.best, 1e-9), [plain.best, floaty.best]);
  check("풍선 다발: 체공은 1.4배 넘게 길다", floaty.air > plain.air * 1.4, [plain.air, floaty.air]);
  // 착지하는 틱은 이미 바닥이라 공중 틱 수는 착지 틱보다 하나 적다(풍선 없는 점프도 같다).
  check("풍선 다발: 미리 계산한 궤적과 경기의 착지 틱이 같다",
    Core.arc(8, "full", RULES.balloonGravity).n - 1 === floaty.air && Core.arc(8, "full").n - 1 === plain.air,
    [Core.arc(8, "full", RULES.balloonGravity).n, floaty.air, Core.arc(8, "full").n, plain.air]);
}

// ── 14. 코스: 짧아진 길이와 불규칙한 묶음 ──
{
  check("코스 길이는 500m다", RULES.length === 500 && Core.SECTIONS[Core.SECTIONS.length - 1].to === 500);
  check("풍선 줄은 모두 코스 안에 있고 앞으로 갈수록 뒤에 있다", RULES.itemRows.every((s, i) => s < RULES.length && (i === 0 || s > RULES.itemRows[i - 1])));
  const gapsOf = name => {
    const set = new Set();
    for (let seed = 1; seed <= 40; seed++) {
      const c = Core.generateCourse(seed);
      c.pieces.forEach((p, i) => {
        if (p.name !== name) return;
        const list = c.obstacles.filter(o => o.piece === i);
        set.add(Math.round((list[1].s - list[0].end) * 100) / 100);
      });
    }
    return set;
  };
  check("같은 조각도 놓일 때마다 간격이 다르다", gapsOf("울타리와 가로대").size >= 3 && gapsOf("징검다리").size >= 3, [gapsOf("울타리와 가로대").size, gapsOf("징검다리").size]);
  let between = [], count = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const c = Core.generateCourse(seed);
    count += c.obstacles.length;
    for (let i = 1; i < c.pieces.length; i++) between.push(c.pieces[i].s - c.pieces[i - 1].end);
  }
  between.sort((x, y) => x - y);
  const q = k => between[Math.floor(between.length * k)];
  check("조각 사이 간격이 고르지 않다(10%와 90% 지점이 2배 넘게 차이)", q(0.9) > q(0.1) * 2, [q(0.1), q(0.5), q(0.9)]);
  // 11m → 15m 에 하나꼴로 낮췄다(2026-12-23 사용자 결정: 장애물 수를 전체의 2/3 로 줄이고 밀집을 없앴다).
  check("장애물이 15m에 하나꼴 이상이다", count / 40 >= RULES.length / 15, count / 40);
  const kinds = new Set();
  for (const p of Core.PIECES) if (p.parts.length >= 2) kinds.add(p.name);
  check("두 개 넘게 붙은 조각이 절반을 넘는다", kinds.size > Core.PIECES.length / 2, [kinds.size, Core.PIECES.length]);
}

// ── 15. 리뷰에서 찾은 것 (2026-12-14) ──
{
  // 늦은 입력으로 걸린 결과가 바뀌면(넘어짐 → 머리 찧음) 옛 사건을 취소하고 새 사건을 내보낸다.
  const course = courseOf([["window", 60]], 200);
  const race = raceOf(course, { history: true });
  const r = race.runners[0];
  let hitTick = null;
  for (let i = 0; i < 900 && hitTick === null; i++) {
    const ev = race.step({ a: { jump: false, item: false } });
    if (ev.some(e => e.type === "stumble" && e.how === "trip")) hitTick = race.tick - 1;
  }
  let changed = null;
  for (let back = 6; back <= 11 && !changed; back++) {
    const copy = Core.createRace({ seed: 7, players: [{ id: "a" }], course, hazards: false, countdown: 0, shuffleLanes: false, history: true });
    for (let i = 0; i <= hitTick; i++) copy.step({ a: { jump: false, item: false } });
    copy.snapshot();
    copy.applyLate("a", { tick: hitTick - back, jump: true });
    const out = copy.snapshot().events;
    const bonk = out.find(e => e.type === "stumble" && e.how === "bonk");
    if (bonk) changed = { back, retract: out.some(e => e.type === "retract" && e.of === "stumble" && e.ref === "o0"), stun: copy.runners[0].stunUntil > 0 };
  }
  check("늦은 입력으로 걸린 결과가 바뀌면 옛 사건을 취소하고 새 사건을 낸다", changed && changed.retract && changed.stun, changed);
  void r;

  // 떨어진 가로대도 머리를 찧는 것으로 처리한다.
  {
    const race = raceOf([]);
    const me = race.runners[0];
    const arch = Core.SHAPES.arch;
    race.spawn("drop", { lanes: [me.lane], s: 20, sEnd: 20 + arch.len, h0: arch.h0, h1: arch.h1, shape: "arch", target: me.id }, 0, 0, 20 * HZ);
    // 가로대 바로 앞에서 길게 뛰어 머리를 찧는다.
    const ev = drive(race, 400, pressAt(18.6, FULL));
    const hit = ev.find(e => e.type === "stumble");
    check("떨어진 가로대는 머리 찧음으로 처리한다", !!hit && hit.how === "bonk" && hit.ref.startsWith("h"), hit);
  }

  // 결승 직선이 비지 않는다.
  let tails = [], finalPieces = [];
  for (let seed = 1; seed <= 120; seed++) {
    const c = Core.generateCourse(seed);
    tails.push(c.length - c.obstacles[c.obstacles.length - 1].end);
    finalPieces.push(c.pieces.filter(p => p.s >= 425).length);
  }
  tails.sort((x, y) => x - y); finalPieces.sort((x, y) => x - y);
  check("마지막 장애물 뒤의 빈 길이 길지 않다(중앙 20m 이하, 최대 35m 이하)", tails[60] <= 20 && tails[119] <= 35, [tails[0], tails[60], tails[119]]);
  check("결승 직선(425m 이후)에 조각이 하나 이상, 중앙값으로는 둘 이상 놓인다", finalPieces[0] >= 1 && finalPieces[60] >= 2, [finalPieces[0], finalPieces[60]]);

  // 봇: 통과 구간의 가운데를 노린다(다시 계획해도 누를 자리가 밀리지 않는다).
  const roster = Bots.roster().slice(0, 1);
  let hits = 0, tries = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const one = Core.createRace({ seed, players: roster, hazards: false, countdown: 0 });
    const ctl = Bots.createController(seed, roster, one.course);
    let snap = one.snapshot();
    for (let i = 0; i < 80 * HZ && snap.phase !== "finished"; i++) { one.step(ctl.inputs(snap)); snap = one.snapshot(); for (const e of snap.events) if (e.type === "stumble" || e.type === "pitFall") hits++; }
    tries += one.course.obstacles.length;
  }
  check("최상위 봇은 방해물 없는 코스에서 장애물의 5% 미만에만 걸린다", hits / tries < 0.05, [hits, tries]);
}

// ── 16. 평가 반영: 짧은 점프의 폭, 되돌리기와 아이템, 출발 구간, 검사 속도 ──
{
  const Base = require("../base/sim.js");
  // 누른 시간이 1~6틱이면 모두 같은 높이 아래의 짧은 점프다(늦게 떼도 더 뜨지 않는다).
  const tapTop = Core.arc(8, "tap").top;
  const tops = [], passed6 = { window: [], ring: [] };
  for (let hold = 1; hold <= RULES.tapMaxTicks - 1; hold++) {
    const race = raceOf([]);
    let top = 0;
    drive(race, 90, (r, t) => t >= 20 && t < 20 + hold, x => { top = Math.max(top, x.runners[0].y); });
    tops.push(top);
    for (const shape of ["window", "ring"]) {
      const o = Object.assign(Core.makeObstacle(shape, 60, 0), { id: 0 });
      const ranges = Core.takeoffRanges([o], o, 8, "tap", RULES.gravity, 0);
      const best = ranges.reduce((a, b) => (b.b - b.a > a.b - a.a ? b : a));
      const one = raceOf([[shape, 60]]);
      const ev = drive(one, 600, pressAt((best.a + best.b) / 2, hold));
      passed6[shape].push(!has(ev, "stumble") && has(ev, "clear"));
    }
  }
  // 7틱부터는 손을 떼도 이미 꼭대기 아래를 지나 올라가는 중이라 높이를 다 깎지 못한다. 누른 시간이 늘수록 조금씩 높아지다 tapMaxTicks 에서 긴 점프가 된다.
  const FLAT = 6, fullTop = Core.arc(8, "full").top;
  check("짧은 점프: 1~6틱 어느 때 떼어도 꼭대기가 가장 짧게 누른 점프보다 높지 않다", tops.slice(0, FLAT).every(x => x <= tapTop + 1e-9 && x > 0.85), tops);
  check("짧은 점프: 7틱부터 긴 점프가 되기 전까지는 누른 시간에 따라 조금씩 높아지되 긴 점프에는 못 미친다(한 번에 뛰어오르지 않는다)",
    tops.length === RULES.tapMaxTicks - 1 && tops.slice(FLAT).every((x, i, a) => x > tapTop + 1e-9 && x < fullTop - 0.5 && (i === 0 || x > a[i - 1])), { tops, tapTop, fullTop });
  check("창틀: 1~6틱 어느 길이로 눌러도 지나간다", passed6.window.every(Boolean), passed6.window);
  check("고리: 1~6틱 어느 길이로 눌러도 지나간다", passed6.ring.every(Boolean), passed6.ring);

  // 내용이 바뀐 사건은 취소하고 다시 내보낸다.
  const d = Base.diffEvents([{ type: "pickup", id: "a", tick: 5, ref: "r1", item: "candy" }], [{ type: "pickup", id: "a", tick: 5, ref: "r1", item: "shield" }], "a", 9);
  check("되돌리기: 같은 풍선 줄에서 주운 것이 달라지면 취소하고 새로 내보낸다", d.length === 2 && d[0].type === "retract" && d[1].item === "shield", d);

  // 아무것도 바꾸지 않는 되돌리기는 경기를 바꾸지 않는다(아이템 추첨, 노리는 대상, 바나나 자리).
  let same = 0;
  const seedsToTry = Array.from({ length: 20 }, (_, i) => i + 1);
  for (const seed of seedsToTry) {
    const mk = () => { const roster = Bots.roster(); const race = Core.createRace({ seed, players: roster, history: true }); return { roster, race, ctl: Bots.createController(seed, roster, race.course) }; };
    const A = mk(), B = mk();
    let sa = A.race.snapshot(), sb = B.race.snapshot();
    while (sa.tick < 100 * HZ && sa.phase !== "finished") {
      A.race.step(A.ctl.inputs(sa)); B.race.step(B.ctl.inputs(sb));
      if (B.race.tick % 30 === 29) B.race.applyLate(B.roster[0].id, { tick: B.race.tick - 8 });
      sa = A.race.snapshot(); sb = B.race.snapshot();
    }
    sa.events = []; sb.events = [];
    if (JSON.stringify(sa) === JSON.stringify(sb)) same++;
  }
  check("되돌리기: 입력을 바꾸지 않는 되돌리기는 경기 결과를 바꾸지 않는다", same === seedsToTry.length, same);

  // 아이템 추첨은 다른 토끼의 추첨 순서에 기대지 않는다.
  // 주운 아이템은 시드·토끼 순번·풍선 줄 번호로 정한 값이어야 한다(순위 묶음 셋 중 하나의 표에서).
  {
    const roster = Bots.roster();
    const race = Core.createRace({ seed: 21, players: roster });
    const ctl = Bots.createController(21, roster, race.course);
    let snap = race.snapshot(), picks = 0, off = 0;
    while (snap.tick < 100 * HZ && snap.phase !== "finished") {
      for (const e of race.step(ctl.inputs(snap))) {
        if (e.type !== "pickup") continue;
        picks++;
        const me = race.byId.get(e.id);
        const roll = Base.hash(21 ^ 0x3c6ef372, me.order, Number(e.ref.slice(1))) / 4294967296;
        if (!RULES.itemTable.some(row => RULES.itemNames[Base.pickWeighted(row, roll)] === e.item)) off++;
      }
      snap = race.snapshot();
    }
    check("아이템 추첨은 시드·토끼·풍선 줄 번호로만 정해진다", picks > 20 && off === 0 && race.itemRng === undefined, { picks, off });
  }

  // 출발 50m까지는 낮은 울타리뿐이다.
  let early = 0, firstKinds = new Set();
  for (let seed = 1; seed <= 60; seed++) {
    const c = Core.generateCourse(seed);
    if (c.obstacles.some(o => o.s < 50 && o.type !== "hurdle")) early++;
    firstKinds.add(c.obstacles[0].type);
  }
  check("출발 50m 안에는 낮은 울타리만 나온다", early === 0 && firstKinds.size === 1 && firstKinds.has("hurdle"), [early, [...firstKinds]]);

  // 코스 검사는 7~14 사이를 0.25 간격으로 본다.
  check("코스 검사 속도는 7~14를 0.25 간격으로 모두 덮는다", RULES.checkSpeeds.length === 29 && RULES.checkSpeeds[0] === 7 && RULES.checkSpeeds[28] === 14 && RULES.checkSpeeds.every((v, i) => i === 0 || near(v - RULES.checkSpeeds[i - 1], 0.25, 1e-9)));
  let between = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const c = Core.generateCourse(seed);
    // 검사 속도에서는 150ms를 그대로 보장하고, 그 사이 속도에서는 145ms 이상이 남는지 본다.
    for (let v = 7.125; v < 14; v += 0.25) if (!Core.solve(c.obstacles, v, { window: 0.145 }).ok) between++;
  }
  check("검사 속도 사이(0.125 어긋난 속도)에서도 모든 코스에 145ms 이상의 여유가 있다(840건)", between === 0, between);

  // 벽: 한 번 튕긴 뒤에는 그 벽에 다시 걸리지 않는다(다른 장애물과 같다. 제자리에서 다시 넘게 하면 도움닫기 거리가 없어 갇힌다).
  const wallRace = raceOf([["wall", 30]]);
  const wallEv = drive(wallRace, 600, () => false);
  check("벽: 튕긴 뒤에는 같은 벽에 다시 걸리지 않고 지나간다", wallEv.filter(e => e.type === "stumble").length === 1 && wallEv[wallEv.findIndex(e => e.type === "stumble")].how === "bounce" && wallRace.runners[0].s > 40, wallRace.runners[0].s);
  check("벽: 부딪힌 레인의 벽은 무너진 것으로 스냅샷에 실린다(멀쩡한 벽을 뚫고 가는 것처럼 보이지 않게)", wallRace.snapshot().players[0].broke.includes(0));
  {
    // 방울로 막아도 그 벽은 무너진다.
    const race = raceOf([["wall", 30]]);
    race.runners[0].shield = 1; race.runners[0].shieldUntil = 1e9;
    const ev = drive(race, 600, () => false);
    check("벽: 방울로 막아도 그 레인의 벽은 무너진다", has(ev, "block") && !has(ev, "stumble") && race.runners[0].broke.includes(0));
  }

  {
    // 넘어진 채 닿은 벽·고리도 무너진다(3라운드 평가: 면역 경로에서는 멀쩡한 벽을 뚫고 갔다).
    for (const shape of ["wall", "ring"]) {
      const race = raceOf([["hurdle", 25], [shape, 27]]);
      const ev = drive(race, 600, () => false);
      const hits = ev.filter(e => e.type === "stumble");
      check("넘어진 채 닿은 " + (shape === "wall" ? "벽" : "고리") + ": 다시 걸리지는 않지만 그 레인의 것은 무너진다",
        hits.length === 1 && hits[0].how === "trip" && race.runners[0].s > 40 && race.snapshot().players[0].broke.includes(1),
        { hits: hits.map(e => e.how), s: race.runners[0].s, broke: race.runners[0].broke });
    }
    // 벽·고리 위에 뜬 채로 면역이 풀린 뒤 내려앉아 몸이 닿는 경우와, 끝까지 닿지 않고 넘어가는 경우.
    // (엄격 리뷰: 면역 중에는 높이가 안 닿아 부서지지 않고, 풀린 뒤에는 ghostObs 에 막혀 멀쩡한 벽을 뚫고 갔다.)
    const HALF = RULES.bodyLength / 2;
    const over = (shape, y0, vy, immuneTicks) => {
      const race = raceOf([[shape, 30]]);
      for (let i = 0; i < 5; i++) race.step({ a: { jump: false, item: false } });
      const r = race.runners[0], o = race.course.obstacles[0];
      Object.assign(r, { s: 30 - HALF + 0.01, y: y0, vy, grounded: false, airTicks: 99, cut: true, airV: 0, stumbleUntil: race.tick + immuneTicks });
      let touched = false;
      for (let i = 0; i < 200; i++) {
        race.step({ a: { jump: false, item: false } });
        const overlap = r.s + HALF > o.s && r.s - HALF < o.end;
        const hit = (r.y < o.h1 && r.y + RULES.bodyHeight > o.h0) || (o.u1 !== undefined && r.y < o.u1 && r.y + RULES.bodyHeight > o.u0);
        if (overlap && hit) touched = true;
      }
      return { touched, broke: r.broke.includes(0) };
    };
    const holes = [];
    let touchedCases = 0, cleanCases = 0;
    for (const [shape, heights] of [["wall", [1.55, 1.7, 2.0]], ["ring", [0.55, 2.6]]]) {
      for (const y0 of heights) for (let k = 1; k <= 12; k++) {
        const res = over(shape, y0, 0, k);
        if (res.touched) touchedCases++; else cleanCases++;
        if (res.touched !== res.broke) holes.push([shape, y0, k, res]);
      }
    }
    // 위로 솟구치며 벽 위를 완전히 넘어가는 경우(닿지 않는다).
    const clean = over("wall", 1.6, 9, 60);
    check("벽·고리 위에서 면역이 풀려 내려앉으면 부서지고, 몸이 닿지 않으면 남는다(60가지)", holes.length === 0 && touchedCases > 0, { holes: holes.slice(0, 3), touchedCases, cleanCases });
    check("면역 중에 벽 위를 닿지 않고 넘어가면 그 벽은 남는다", clean.touched === false && clean.broke === false, clean);
  }
  {
    // 라운드 8 T6 지적: 아래 경계 검사들이 RULES.tapMaxTicks 에서 기대값을 파생해 이 상수를 10→9 로 바꿔도 235건이 그대로 통과했다.
    // 설계값을 리터럴로 고정한다. 의미(손 떼기 창 150ms 이상)와 값(10틱)을 따로 본다. 창틀 가로대 아래 u0 도 같이 고정한다(2.15 로 돌리면 7~9틱 높이가 가로대에 걸린다).
    check("점프 경계 설계값: 짧은 점프로 안전하게 뗄 수 있는 시간이 150ms 이상이다(tapMaxTicks-1 틱 / 60Hz)",
      (RULES.tapMaxTicks - 1) / 60 >= 0.15 - 1e-9, { tapMaxTicks: RULES.tapMaxTicks });
    check("점프 경계 설계값: tapMaxTicks 는 10, 창틀 가로대 아래 u0 는 2.36 이다(라운드 7 대응 값을 리터럴로 고정)",
      RULES.tapMaxTicks === 10 && Core.SHAPES.window.u0 === 2.36, { tapMaxTicks: RULES.tapMaxTicks, u0: Core.SHAPES.window.u0 });
  }
  {
    // 긴 점프 경계: tapMaxTicks(10틱)부터 긴 점프다(검사가 6틱까지만 보던 것을 3라운드 평가에서 지적).
    // 라운드 6 대응: 경계를 7틱에서 10틱으로 옮겨 손 떼기 창을 100ms 에서 150ms 로 넓혔다(7틱 이전 높이 차 0.94m 가 0.63m 로 준다).
    const topOf = hold => { const race = raceOf([]); let top = 0; drive(race, 90, (r, t) => t >= 20 && t < 20 + hold, x => { top = Math.max(top, x.runners[0].y); }); return top; };
    const t6 = topOf(RULES.tapMaxTicks - 1), t7 = topOf(RULES.tapMaxTicks), t8 = topOf(RULES.tapMaxTicks + 1), full = Core.arc(8, "full").top;
    check("긴 점프 경계: tapMaxTicks-1 틱 누름은 긴 점프보다 0.5m 이상 낮고, tapMaxTicks 틱 누름부터는 긴 점프(끝까지 누른 높이)다",
      t6 < full - 0.5 && Math.abs(t7 - full) < 0.02 && Math.abs(t8 - full) < 0.02, { t6, t7, t8, full });
    const through = hold => {
      const o = Object.assign(Core.makeObstacle("window", 60, 0), { id: 0 });
      const ranges = Core.takeoffRanges([o], o, 8, "tap", RULES.gravity, 0);
      const best = ranges.reduce((a, b) => (b.b - b.a > a.b - a.a ? b : a));
      const one = raceOf([["window", 60]]);
      const ev = drive(one, 600, pressAt((best.a + best.b) / 2, hold));
      return ev.filter(e => e.type === "stumble").map(e => e.how);
    };
    check("긴 점프 경계: 창틀은 tapMaxTicks-1 틱 누름으로 지나가고 tapMaxTicks 틱 누름은 위 가로대에 머리를 찧는다",
      through(RULES.tapMaxTicks - 1).length === 0 && through(RULES.tapMaxTicks).join() === "bonk", { last: through(RULES.tapMaxTicks - 1), first: through(RULES.tapMaxTicks) });
  }

  // ── 17. 2라운드 평가에서 고친 것 ──
  // 혼란: 길게 누르면 짧은 점프가 되고, 그 점프로 창틀·고리를 지나갈 수 있어야 한다(정답이 없는 3초가 되면 안 된다).
  for (const shape of ["window", "ring"]) {
    for (const flow of [0, 3, 6]) {
      let ways = 0;
      for (let from = 55; from < 60; from += 0.1) {
        const race = raceOf([[shape, 60]]);
        const me = race.runners[0];
        me.flow = flow; me.v = RULES.baseSpeed + RULES.flowStep * flow; me.s = 40; me.confuseUntil = 1e9;
        const ev = drive(race, 300, pressAt(from, FULL));
        if (!has(ev, "stumble") && has(ev, "clear")) ways++;
      }
      check("혼란: 길게 눌러 " + (shape === "window" ? "창틀" : "고리") + "을 지나가는 자리가 있다(흐름 " + flow + ")", ways >= 5, ways);
    }
  }
  {
    // 혼란 중의 짧은 점프는 평소의 짧은 점프보다 높지 않다.
    const race = raceOf([]);
    const me = race.runners[0];
    me.confuseUntil = 1e9;
    let top = 0;
    drive(race, 80, (r, t) => t >= 5 && t < 5 + FULL, x => { top = Math.max(top, x.runners[0].y); });
    const tapTop = Core.arc(8, "tap").top;
    check("혼란: 길게 누른 점프의 꼭대기는 가장 늦게 뗀 짧은 점프와 같다(창틀 위 살 아래)", top > 0.85 && top < Core.SHAPES.window.u0 - RULES.bodyHeight, { top, tapTop });
  }

  // 공중 속도: 뜬 동안에는 이륙할 때의 속도로만 간다(미리 계산한 궤적과 실제 착지 자리가 같다).
  for (const [label, prepare] of [
    ["넘어진 직후", me => { me.v = RULES.stumbleSpeed; me.flow = 0; }],
    ["사탕을 먹은 직후", me => { me.candyUntil = 1e9; }],
    ["흐름이 쌓인 채 느릴 때", me => { me.v = 8; me.flow = 6; }]
  ]) {
    const race = raceOf([]);
    const me = race.runners[0];
    me.s = 20; me.v = 9;
    prepare(me);
    let from = null, v0 = 0, land = null, tick0 = 0;
    for (let i = 0; i < 120 && land === null; i++) {
      const ev = race.step({ a: { jump: i >= 3 && i < 3 + FULL, item: false } });
      if (has(ev, "jump")) { v0 = me.airV; from = me.s - v0 * DT; tick0 = race.tick; }
      if (has(ev, "land")) land = me.s;
    }
    const a = Core.arc(v0, "full");
    check("공중 속도: " + label + "에 뛰어도 착지 자리가 이륙 속도로 계산한 자리와 같다", from !== null && land !== null && near(land - from, a.n * v0 * DT, 1e-6), { v0, got: land - from, want: a.n * v0 * DT });
  }

  // 지나온 구덩이: 넘은 직후 뒤로 밀리면 구덩이에 빠진다(구덩이 위에 떠 있지 않는다).
  {
    const race = raceOf([["pit", 60]]);
    const me = race.runners[0];
    me.s = 62.6; me.v = 8; me.oi = 1;
    race.afflict(me, 0, "knockback", [], "x");
    let floating = 0;
    const ev = drive(race, 200, () => false, x => { const q = x.runners[0]; if (q.grounded && q.fallUntil === 0 && q.s > 60 && q.s < 62.5) floating++; });
    check("지나온 구덩이로 밀려 돌아가면 가장자리 유예 뒤에 빠진다", has(ev, "pitFall") && floating <= RULES.coyoteTicks + 1, { floating });
    check("지나온 구덩이에 빠져도 다음 장애물의 통과 점수는 남는다", me.dirty === false);
  }
  // 지나온 울타리: 뒤로 밀려도 울타리를 거꾸로 뚫고 가지 않는다.
  {
    const race = raceOf([["hurdle", 60]]);
    const me = race.runners[0];
    me.s = 60.4 + RULES.bodyLength / 2 + 0.05; me.v = 8; me.oi = 1;
    race.afflict(me, 0, "knockback", [], "x");
    let least = Infinity;
    drive(race, 60, () => false, x => { least = Math.min(least, x.runners[0].s); });
    check("지나온 울타리에 등이 닿으면 거기서 멈춘다", least >= 60.4 + RULES.bodyLength / 2 - 1e-9, least);
  }

  // 150ms 여유: 만든 코스의 계획에 쓰인 모든 이륙 구간이 150ms 이상이다(격자 한 칸을 봐주지 않는다).
  {
    let narrow = Infinity;
    for (let seed = 1; seed <= 20; seed++) {
      const c = Core.generateCourse(seed);
      for (const v of [7, 9.25, 11.5, 14]) {
        const solved = Core.solve(c.obstacles, v);
        for (const step of solved.plan) {
          const target = c.obstacles[step.id];
          const kind = step.kind === "tramp" ? ["tap", "full"] : [step.kind];
          const widths = kind.flatMap(k => Core.takeoffRanges(c.obstacles, target, v, k, RULES.gravity)).filter(r => step.p >= r.a - 1e-6 && step.p <= r.b + 1e-6).map(r => (r.b - r.a) / v);
          if (widths.length) narrow = Math.min(narrow, Math.max(...widths));
        }
      }
    }
    check("코스의 모든 이륙 구간이 150ms 이상이다", narrow >= RULES.checkWindow - 1e-9, narrow);
  }
  // 코스를 만드는 동안 있었던 일이 코스에 실린다.
  {
    const c = Core.generateCourse(3);
    check("코스에 만들 때의 기록(다시 놓음·등급 낮춤·건너뜀·끝냄)이 실린다", c.build && ["retried", "lowered", "skipped", "stopped"].every(k => Number.isInteger(c.build[k]) && c.build[k] >= 0), c.build);
  }
}

// ── 18. 어깨싸움(5단계, 캐릭터끼리의 물리) ──
{
  // 빈 길에서 뒤의 빠른 토끼(b)가 옆 레인의 느린 토끼(a)를 앞지르게 한다. setup 으로 자리와 상태를 바꾼다.
  const duel = (jostle, setup, extra) => {
    const race = Core.createRace(Object.assign({ seed: 7, players: [{ id: "a" }, { id: "b" }, { id: "c" }], course: courseOf([], 400), hazards: false, countdown: 0, shuffleLanes: false, jostle }, extra));
    const [a, b, c] = race.runners;
    Object.assign(a, { lane: 3, s: 20, v: 8, flow: 0 });
    Object.assign(b, { lane: 4, s: 19.2, v: 11, flow: 6 });
    Object.assign(c, { lane: 7, s: 5, v: 8, flow: 0 });
    if (setup) setup(a, b, c, race);
    const events = [];
    for (let i = 0; i < 90; i++) for (const e of race.step({})) events.push(e);
    return { race, a, b, c, events, bumps: events.filter(e => e.type === "jostle") };
  };
  const ON = { passed: -3, passer: 0, from: 0 };
  const off = duel(undefined), on = duel(ON);
  check("어깨싸움: 기본값에서는 일어나지 않는다(RULES 의 두 값이 0)", RULES.jostlePassed === 0 && RULES.jostlePasser === 0 && off.bumps.length === 0, off.bumps.length);
  check("어깨싸움: 옆 레인의 토끼에게 앞지름을 당하면 한 번 밀린다", on.bumps.length === 1 && on.bumps[0].id === "a" && on.bumps[0].by === "b" && on.bumps[0].push === -3, on.bumps);
  // 밀린 거리는 값² ÷ (2 × pushDrag) = 0.375m.
  const lost = off.a.s - on.a.s;
  check("어깨싸움: 밀린 거리는 0.375m 안팎이다", near(lost, 9 / (2 * RULES.pushDrag), 0.04), lost);
  check("어깨싸움: 앞지른 쪽은 밀리지 않는다", near(on.b.s, off.b.s, 1e-9), [on.b.s, off.b.s]);
  const pay = duel({ passed: 0, passer: -3, from: 0 });
  check("어깨싸움: 앞지른 쪽이 치르게 하면 그쪽만 밀린다", pay.bumps.length === 1 && pay.bumps[0].id === "b" && Math.abs(pay.a.s - off.a.s) < 0.1 && off.b.s - pay.b.s > 0.3, { bumps: pay.bumps, a: [pay.a.s, off.a.s], b: [pay.b.s, off.b.s] });
  // (a 의 자리가 5cm 쯤 달라지는 것은 밀림이 아니라 바람막이 때문이다: 선두 b 가 덜 앞서가서 a 가 받는 가속이 조금 줄어든다.)
  // 부딪치지 않는 경우들.
  check("어깨싸움: 레인이 둘 이상 떨어지면 일어나지 않는다", duel(ON, (a, b) => { b.lane = 5; }).bumps.length === 0);
  check("어깨싸움: 끄면 일어나지 않는다", duel(false).bumps.length === 0);
  check("어깨싸움: 시작 시각 전에는 일어나지 않는다", duel({ passed: -3, passer: 0, from: 100000 }).bumps.length === 0);
  check("어깨싸움: 앞지름을 당하는 쪽이 떠 있으면 일어나지 않는다", duel(ON, a => { Object.assign(a, { grounded: false, y: 1.5, vy: 6 }); }).bumps.length === 0);
  check("어깨싸움: 넘어져 있는 토끼는 밀지 않는다", duel(ON, a => { a.stumbleUntil = 100000; a.v = 4; }).bumps.length === 0);
  check("어깨싸움: 방금 맞아 보호받는 토끼는 밀지 않는다", duel(ON, a => { a.immuneUntil = 100000; }).bumps.length === 0);
  check("어깨싸움: 로켓으로 넘어가는 것은 앞지름으로 치지 않는다", duel(ON, (a, b) => { b.rocketUntil = 100000; }).bumps.length === 0);
  // 같은 판을 두 번 돌리면 같다.
  const again = duel(ON);
  check("어깨싸움: 같은 판을 두 번 돌리면 결과가 같다", near(again.a.s, on.a.s, 0) && near(again.b.s, on.b.s, 0) && again.bumps[0].tick === on.bumps[0].tick);
  // 되돌리기: 밀린 토끼를 밀리기 전 틱으로 되돌려 다시 계산해도(입력은 그대로) 받은 밀림이 그대로 다시 적용된다.
  {
    const mk = () => {
      const race = Core.createRace({ seed: 7, players: [{ id: "a" }, { id: "b" }], course: courseOf([], 400), hazards: false, countdown: 0, shuffleLanes: false, jostle: ON, history: true });
      Object.assign(race.runners[0], { lane: 3, s: 20, v: 8, flow: 0 });
      Object.assign(race.runners[1], { lane: 4, s: 19.2, v: 11, flow: 6 });
      return race;
    };
    const plain = mk(), late = mk();
    let hitTick = null;
    for (let i = 0; i < 60; i++) {
      for (const e of plain.step({})) if (e.type === "jostle") hitTick = e.tick;
      late.step({});
      if (hitTick !== null && plain.tick === hitTick + 4) break;
    }
    const redone = late.applyLate("a", { tick: hitTick - 2 });
    const pa = plain.runners[0], la = late.runners[0];
    check("어깨싸움: 되돌려 다시 계산해도 받은 밀림은 그대로다", hitTick !== null && redone === true && near(pa.s, la.s, 1e-9) && near(pa.push, la.push, 1e-9), { hitTick, redone, plain: pa.s, late: la.s });
    const retracted = late.snapshot().events.filter(e => e.type === "retract").length;
    check("어깨싸움: 입력을 바꾸지 않은 되돌리기는 취소 사건을 내지 않는다", retracted === 0, retracted);
  }
  // 양옆에서 같은 틱에 앞지름을 당해도 밀림은 한 번 값이다(더하면 밀린 거리가 네 배가 된다).
  {
    const race = Core.createRace({ seed: 7, players: [{ id: "a" }, { id: "b" }, { id: "c" }], course: courseOf([], 400), hazards: false, countdown: 0, shuffleLanes: false, jostle: ON });
    const [a, b, c] = race.runners;
    Object.assign(a, { lane: 3, s: 20, v: 8, flow: 0 });
    Object.assign(b, { lane: 4, s: 19.2, v: 11, flow: 6 });
    Object.assign(c, { lane: 2, s: 19.2, v: 11, flow: 6 });
    const bumps = [];
    for (let i = 0; i < 60; i++) for (const e of race.step({})) if (e.type === "jostle") bumps.push(e);
    check("어깨싸움: 양옆에서 같은 틱에 밀려도 한 번 값만 받는다", bumps.length === 1 && bumps[0].id === "a" && bumps[0].push === -3, bumps);
  }
  // 같은 두 토끼는 0.5초 안에 다시 부딪치지 않는다. 둘 다 밀리게 하면 서로 번갈아 앞지르게 되는데, 그때도 그렇다.
  {
    const both = duel({ passed: -3, passer: -3, from: 0 });
    const ticksOf = both.bumps.map(e => e.tick).filter((t, i, arr) => arr.indexOf(t) === i);
    let closest = Infinity;
    for (let i = 1; i < ticksOf.length; i++) closest = Math.min(closest, ticksOf[i] - ticksOf[i - 1]);
    check("어깨싸움: 같은 쌍은 0.5초 안에 다시 부딪치지 않는다", RULES.jostleWait === 30 && (ticksOf.length < 2 || closest >= RULES.jostleWait), { ticks: ticksOf, closest });
  }
  // 되돌리기와 앞뒤 기록. 앞뒤 기록(side)은 "직전 틱을 시작할 때의 자리"이고, 다음 틱이 그것과 지금 자리를 견주어 앞지름을 찾는다.
  // (1) 관련 없는 토끼(c)를 되돌려도 다른 쌍(a·b)의 앞지름은 그대로 잡힌다. 앞뒤 기록을 지금 자리로 덮어쓰는 구현이면 사라진다.
  {
    const mk = () => {
      const race = Core.createRace({ seed: 7, players: [{ id: "a" }, { id: "b" }, { id: "c" }], course: courseOf([], 400), hazards: false, countdown: 0, shuffleLanes: false, jostle: ON, history: true });
      Object.assign(race.runners[0], { lane: 3, s: 20, v: 8, flow: 0 });
      Object.assign(race.runners[1], { lane: 4, s: 19.2, v: 11, flow: 6 });
      Object.assign(race.runners[2], { lane: 7, s: 5, v: 8, flow: 0 });
      return race;
    };
    const plain = mk();
    let hitTick = null;
    for (let i = 0; i < 60; i++) for (const e of plain.step({})) if (e.type === "jostle") hitTick = e.tick;
    const kept = [];
    for (let at = hitTick - 3; at <= hitTick + 1; at++) {
      const race = mk();
      const ticks = [];
      for (let i = 0; i < 60; i++) {
        if (race.tick === at) race.applyLate("c", { tick: at - 2 });
        for (const e of race.step({})) if (e.type === "jostle") ticks.push(e.tick);
      }
      kept.push(ticks.length === 1 && ticks[0] === hitTick);
    }
    check("어깨싸움: 관련 없는 토끼를 되돌려도 다른 쌍의 앞지름은 그대로 잡힌다(되돌리는 틱 다섯 가지)", hitTick !== null && kept.every(Boolean), { hitTick, kept });
  }
  // (2) 늦게 도착한 점프로 앞뒤가 달라지는 경우. 원래는 b 가 울타리에 걸려 a 뒤에 있었는데, 늦게 도착한 점프로 울타리를 넘어 a 를 이미 앞질러 있다.
  //     되돌린 뒤의 앞뒤 기록은 새로 계산된 "직전 틱을 시작할 때의 자리"와 같아야 한다. 고치지 않고 옛 기록을 그대로 두는 구현이면 a 가 앞으로 남는다.
  {
    for (const arrive of [9, 10, 11, 12]) {
      const race = Core.createRace({ seed: 7, players: [{ id: "a" }, { id: "b" }], course: courseOf([["hurdle", 20.6]], 400), hazards: false, headwind: false, countdown: 0, shuffleLanes: false, jostle: ON, history: true });
      const [a, b] = race.runners;
      Object.assign(a, { lane: 3, s: 20, v: 8, flow: 0 });
      Object.assign(b, { lane: 4, s: 19.6, v: 11, flow: 6 });
      for (let i = 0; i < arrive; i++) race.step({ b: { jump: false, item: false } });
      const stale = race.side.get(3);
      const redone = race.applyLate("b", { tick: 0, jump: true });
      const fa = race.history.frames("a"), fb = race.history.frames("b");
      const want = fa[fa.length - 1].state.s > fb[fb.length - 1].state.s ? 1 : -1;
      check("어깨싸움: 늦은 점프로 앞뒤가 달라지면 앞뒤 기록도 새 자리로 바뀐다(도착 " + arrive + "틱)", redone === true && stale === 1 && want === -1 && race.side.get(3) === want, { stale, want, side: race.side.get(3) });
      // 그 뒤로 a 가 밀리는 일은 없다(b 는 이미 앞에 있고, 뜬 채로 앞질렀으므로 어깨싸움이 아니다).
      let later = 0;
      for (let i = 0; i < 60; i++) for (const e of race.step({ b: { jump: false, item: false } })) if (e.type === "jostle") later++;
      check("어깨싸움: 늦은 점프로 이미 앞지른 뒤에는 밀림이 나오지 않는다(도착 " + arrive + "틱)", later === 0, later);
    }
  }
  // (3) 사건의 식별자.
  check("어깨싸움: 사건에 식별자가 실려 되돌리기에서 같은 사건으로 알아본다", on.bumps.every(e => typeof e.ref === "string" && e.ref.startsWith("j")));
  // (4) 밀림 값이 양수여도(앞으로 미는 설정) 양옆 동시에서는 더 센 쪽 하나만 받는다.
  {
    const race = Core.createRace({ seed: 7, players: [{ id: "a" }, { id: "b" }, { id: "c" }], course: courseOf([], 400), hazards: false, countdown: 0, shuffleLanes: false, jostle: { passed: 2, passer: 0, from: 0 } });
    const [a, b, c] = race.runners;
    Object.assign(a, { lane: 3, s: 20, v: 8, flow: 0 });
    Object.assign(b, { lane: 4, s: 19.2, v: 11, flow: 6 });
    Object.assign(c, { lane: 2, s: 19.2, v: 11, flow: 6 });
    const pushes = [];
    for (let i = 0; i < 60; i++) for (const e of race.step({})) if (e.type === "jostle") pushes.push(e.push);
    check("어깨싸움: 양수 값이어도 양옆 동시에는 한 번 값만 받는다", pushes.length === 1 && pushes[0] === 2, pushes);
  }
  // 스냅샷과 사건의 모양.
  check("어깨싸움: 사건에 누구에게 얼마나 밀렸는지 실린다", on.bumps[0].type === "jostle" && typeof on.bumps[0].tick === "number" && on.bumps[0].by === "b");
}

// ── 19. 스키 도약대: 끝 가까이에서 누른 점프는 스키 push 가 된다(R49~R52 P1, 사용자 승인 2026-12-30) ──
{
  const END = 160;
  const rampRun = (distLeft, mode) => {
    const course = { length: 600, pieces: [], obstacles: [], itemRows: [], terrain: [{ type: "slide", s: 100, end: END, pull: 9, drop: 3, lift: 8, out: 45 }] };
    const race = Core.createRace({ seed: 7, players: [{ id: "a" }], course, hazards: false, countdown: 0, shuffleLanes: false });
    const r = race.runners[0];
    let ski = null, normal = false, pressedAt = null, land = null;
    for (let i = 0; i < 1500; i++) {
      let jump = false;
      if (mode === "hold") jump = END - r.s <= distLeft;
      if (mode === "rel") { if (pressedAt === null && END - r.s <= distLeft) pressedAt = race.tick; jump = pressedAt !== null && race.tick < pressedAt + 12; }   // 0.2초 눌렀다 뗀다
      if (mode === "tap") {
        if (pressedAt === null && END - r.s <= distLeft) pressedAt = race.tick;
        jump = pressedAt !== null && race.tick < pressedAt + 2;
      }
      for (const e of race.step({ a: { jump, item: false } })) if (e.type === "jump") { if (e.ski) ski = ski || { push: !!e.push, s: r.s }; else normal = true; }
      if (ski && r.grounded && land === null && r.s > END + 1) { land = r.s; break; }
      if (r.s > END + 60) break;
    }
    return { ski, normal, flight: ski && land ? land - ski.s : 0 };
  };
  const plain = rampRun(0, "none");
  check("스키 도약대: 누르지 않으면 소점프(skiLift)로 날아간다", plain.ski && !plain.ski.push && plain.flight > 14, plain);
  for (const d of [0.3, 1, 3, 6]) {
    const tap = rampRun(d, "tap"), hold = rampRun(d, "hold");
    check("스키 도약대: 끝 " + d + "m 전에 짧게 눌러도 스키 push 로 이어진다(일반 점프로 취소되지 않는다)", tap.ski && tap.ski.push && !tap.normal, tap);
    check("스키 도약대: 끝 " + d + "m 전부터 누르고 있어도 스키 push 로 이어진다", hold.ski && hold.ski.push && !hold.normal, hold);
  }
  // R52 판정: 가드 경계의 사각 띠(체공 0.727초 vs 가드 시간)는 촘촘한 격자로만 보인다. 일반 점프 체공보다 가드가 길어야 한다.
  check("스키 도약대: 가드 시간은 일반 점프의 체공 시간보다 길다", RULES.rampGuardSec > 2 * RULES.jumpSpeed / RULES.gravity, { guard: RULES.rampGuardSec, flight: 2 * RULES.jumpSpeed / RULES.gravity });
  {
    const grid = [];
    for (let d = 2; d <= 20; d += 0.5) grid.push(d);
    grid.push(8, 9.5, 10.3, 11.25, 12.75, 13.25);   // R52 판정이 지목한 격자(가드 경계 띠)
    const lost = [];
    for (const d of grid) for (const mode of ["tap", "hold", "rel"]) { const x = rampRun(d, mode); if (!x.ski) lost.push(mode + "@" + d); }
    check("스키 도약대: 끝 2~20m 전(0.5m 간격과 경계 띠) 어디서 누르거나 눌러도·0.2초 눌렀다 떼도 스키점프는 취소되지 않는다", lost.length === 0, lost);
  }
  const pushRun = rampRun(1, "tap");
  check("스키 도약대: push 는 소점프보다 더 멀리 난다(사용자: 큰 점프는 더 길게)", pushRun.flight > plain.flight * 1.25, { push: pushRun.flight, plain: plain.flight });
  check("스키 도약대: 소점프도 조금 늘었다(skiLift 0.42)", RULES.skiLift === 0.42 && RULES.skiPush === 0.60, { lift: RULES.skiLift, push: RULES.skiPush });
  const early = rampRun(25, "tap");
  check("스키 도약대: 끝에서 멀리(25m) 누른 점프는 평소대로 일반 점프이고 스키는 그대로 이어진다", early.normal && early.ski && !early.ski.push, early);
}

// ── 12단계: 맵의 지형과 폭이 있는 맵(공유구역) ──
// 지형 구간·방향키·좌우 이동·줄기둥·공유 풍선·어깨싸움. 값은 RULES 에서 읽는다(계획서 4.14절 "맵의 특성", 2.4절).
{
  const R = Core.RULES;
  const idle = (extra) => Object.assign({ jump: false, item: false }, extra);
  const solo = (course, extra) => Core.createRace(Object.assign({ seed: 7, players: [{ id: "a" }], course, hazards: false, countdown: 0, shuffleLanes: false }, extra));
  const duo = (course, extra) => Core.createRace(Object.assign({ seed: 7, players: [{ id: "a" }, { id: "b" }], course, hazards: false, countdown: 0, shuffleLanes: false }, extra));
  // 장애물이 없는 코스에 지형 구간 하나를 직접 놓는다
  const flat = (terrain, more) => Object.assign({ length: 500, pieces: [], obstacles: [], itemRows: [], build: {}, seed: 1, regenerated: 0, safe: false, terrain }, more);
  const runTo = (race, id, s, input) => { const r = race.byId.get(id); let n = 0; while (r.s < s && n++ < 4000) { race.step({ [id]: input ? input(r) : idle() }); race.snapshot(); } return r; };

  // 옵션이 없으면 전과 같은 코스
  check("지형: 옵션이 없으면 코스가 그대로다", JSON.stringify(Core.generateCourse(7)) === JSON.stringify(Core.generateCourse(7, {})));

  // 미끄럼틀: 상한 +slideOver, 아이템 금지, 나오면 상한 아래로
  {
    const race = solo(flat([{ type: "slide", s: 60, end: 140, pull: 2.5, drop: 7, lift: 0, out: 18 }]));
    const r = race.byId.get("a"); let top = 0, used = 0;
    r.item = "candy";
    while (r.s < 139) { race.step({ a: idle({ item: r.s > 70 }) }); for (const e of race.snapshot().events) if (e.type === "useItem") used++; top = Math.max(top, r.v); }
    check("미끄럼틀: 상한보다 slideOver 만큼 더 빨라진다", near(top, R.maxSpeed + R.slideOver, 0.01), top);
    check("미끄럼틀: 위에서는 아이템을 쓰지 못한다", used === 0 && r.item === "candy", { used, item: r.item });
    runTo(race, "a", 140 + 18);
    check("미끄럼틀: 구간 뒤 18m 에서는 상한 아래다", r.v <= R.maxSpeed + 1e-9, r.v);
  }
  // 스키점프: 끝까지 타면 날아오르고, 끝에서 누르면 더 세게 뜬다
  {
    const fly = (press) => {
      const race = solo(flat([{ type: "slide", s: 60, end: 100, pull: 2.5, drop: 7, lift: 2.5, out: 45 }]));
      const r = race.byId.get("a"); let ski = null;
      while (r.s < 130 && !ski) { race.step({ a: idle({ jump: press && r.s > 97 }) }); ski = race.snapshot().events.find(e => e.type === "jump" && e.ski) || null; }
      return { ski, vy: r.vy, v: r.v };
    };
    const plain = fly(false), pushed = fly(true);
    check("스키점프: 끝까지 타면 날아오른다", !!plain.ski && plain.ski.push === false && plain.vy > 0, plain);
    check("스키점프: 끝에서 누르면 더 세게 뜬다", !!pushed.ski && pushed.ski.push === true && pushed.vy > plain.vy, { plain: plain.vy, pushed: pushed.vy });
  }
  // 오르막·가속·감속
  {
    const race = solo(flat([{ type: "climb", s: 80, end: 200, pull: 0, drop: -4, lift: 0, out: 18 }]));
    const r = runTo(race, "a", 70);
    const base = r.v;
    runTo(race, "a", 150);
    check("오르막: climbSlow 만큼 느려진다", near(r.v, base - R.climbSlow, 0.05), { base, v: r.v });
    let dashes = 0, fast = 0;
    for (let i = 0; i < R.dashTicks + 6; i++) { race.step({ a: idle({ up: true }) }); for (const e of race.snapshot().events) if (e.type === "dash") dashes++; fast = Math.max(fast, r.v); }
    check("가속: ↑ 를 누르고 있어도 한 번만 나간다", dashes === 1, dashes);
    check("가속: 오르막에서도 가속 중에는 빨라진다", fast > base, { base, fast });
    race.step({ a: idle() }); race.step({ a: idle({ up: true }) });
    check("가속: 기다리는 시간 안에는 다시 나가지 않는다", !race.snapshot().events.some(e => e.type === "dash"));
    const flatRace = solo(flat([]));
    const q = runTo(flatRace, "a", 60);
    for (let i = 0; i < 120; i++) flatRace.step({ a: idle({ down: true }) });
    check("감속: 바닥은 minAirSpeed 다", near(q.v, Math.max(R.minAirSpeed, R.baseSpeed - R.brakeSlow), 0.01), q.v);
  }
  // 굽잇길: 굽은 쪽을 누르고 있으면 느려지지 않는다
  {
    const speed = (x) => { const race = solo(flat([{ type: "curve", s: 60, end: 200, dir: -1, bend: 10, out: 18 }], { steer: true })); return runTo(race, "a", 150, () => idle({ x })).v; };
    const lean = speed(-1), none = speed(0), wrong = speed(1);
    check("굽잇길: 굽은 쪽을 누르지 않으면 curveSlow 만큼 느리다", near(lean - none, R.curveSlow, 0.05) && near(none, wrong, 0.01), { lean, none, wrong });
    const race = solo(flat([{ type: "curve", s: 60, end: 200, dir: -1, bend: 10, out: 18 }], { steer: true }));
    check("입력 검사: 굽잇길이 있는 코스는 x 를 받는다", JSON.stringify(race.cleanInput({ t: 1, jump: false, item: false, x: -1, up: true })) === JSON.stringify({ t: 1, jump: false, item: false, x: -1, up: true }));
    check("입력 검사: up 이 불리언이 아니면 거부", race.cleanInput({ t: 1, jump: false, item: false, up: 1 }) === null);
  }
  // 사다리: ↑ 로 빨리 오르고, 뛰지 못한다
  {
    const time = (up) => { const race = solo(flat([{ type: "ladder", s: 80, end: 86, pull: 0, drop: -4, lift: 0, out: 18, lead: 12 }])); const r = runTo(race, "a", 80); const t0 = race.tick; let jumped = false; while (r.s < 86) { race.step({ a: idle({ up, jump: !up }) }); if (race.snapshot().events.some(e => e.type === "jump")) jumped = true; } return { ticks: race.tick - t0, jumped }; };
    const slow = time(false), fast = time(true);
    check("사다리: ↑ 를 누르고 있으면 더 빨리 오른다", fast.ticks < slow.ticks, { slow: slow.ticks, fast: fast.ticks });
    check("사다리: 뛰지 못한다", slow.jumped === false);
  }
  // 다층 발판: 도약 표시에서 뛰면 위층에 서고, 발판이 끝나면 내려온다. 아래층은 느리다
  {
    const zone = { type: "decks", s: 60, end: 112, h: R.deckHeight, plats: [{ s: 65, end: 76 }, { s: 80, end: 91 }], out: 18, lead: 10 };
    const race = solo(flat([zone]));
    const r = runTo(race, "a", 62.5);
    let deck = 0, onTop = false;
    for (let i = 0; i < 70; i++) { race.step({ a: idle({ jump: i < 3 }) }); for (const e of race.snapshot().events) if (e.type === "deck") deck++; if (r.grounded && near(r.y, R.deckHeight, 1e-9)) onTop = true; }
    check("다층 발판: 도약 표시에서 뛰면 위층에 내려앉는다", deck === 1 && onTop, { deck, onTop, y: r.y, s: r.s });
    runTo(race, "a", 79.5);
    check("다층 발판: 발판이 끝나면 아래로 내려온다", r.y < R.deckHeight, { y: r.y, s: r.s });
    const low = solo(flat([zone]));
    const q = runTo(low, "a", 55), base = q.v;
    runTo(low, "a", 100);
    check("다층 발판: 아래층은 deckSlow 만큼 느리다", near(q.v, base - R.deckSlow, 0.05), { base, v: q.v });
  }

  // 폭이 있는 맵
  const side = (more) => flat([], Object.assign({ side: { band: 0.5 }, gates: [] }, more));
  {
    let tightSeen = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const course = Core.generateCourse(seed, { side: { band: 0.5 }, terrain: [{ type: "weave", section: "중반", length: [40, 52] }] });
      // R53 P2-B: 고유 자리와 오른쪽 띠가 함께 막힐 수는 있지만(왼쪽 띠로만 지나는 줄), 어느 달리는 수·어느 레인이든 빈 자리가 하나는 남아야 한다
      let bad = 0, tight = 0;
      for (let count = 2; count <= 8; count++) {
        const first = Math.floor((8 - count) / 2);
        for (const g of course.gates) for (let lane = first; lane < first + count; lane++) {
          const left = lane > first ? lane - 1 : first + count - 1;
          if (g.own[lane] && g.band[lane] && g.band[left]) bad++;
          if (count === 8 && g.own[lane] && g.band[lane]) tight++;
        }
      }
      if (bad) check("줄기둥: 어느 레인이든 빈 자리가 하나는 남는다", false, { seed, bad });
      tightSeen += tight;
      const inZone = course.obstacles.filter(o => course.terrain.some(z => o.end > z.s && o.s < z.end));
      if (inZone.length) check("줄기둥: 구간 안에 점프 장애물이 없다", false, { seed });
    }
    check("줄기둥: 고유 자리와 오른쪽 띠가 함께 막힌 줄(왼쪽으로만 지나는 줄)이 실제로 나온다", tightSeen > 0, { tightSeen });
    check("줄기둥: 30개 코스에서 빈 자리 보장과 구간 비우기", true);
  }
  {
    const race = solo(side());
    const r = runTo(race, "a", 20);
    for (let i = 0; i < 120; i++) race.step({ a: idle({ x: 1 }) });
    check("좌우 이동: 오른쪽 끝(u = 1)에서 멈춘다", r.u === 1 && race.seatOf(r) === r.lane + 1, r.u);
    for (let i = 0; i < 240; i++) race.step({ a: idle({ x: -1 }) });
    check("좌우 이동: 왼쪽 끝(u = -1)에서 멈춘다", r.u === -1, r.u);
    check("입력 검사: 폭이 있는 맵은 x 를 받고, 범위 밖은 거부한다", JSON.stringify(race.cleanInput({ t: 1, jump: false, item: false, x: 1 })) === JSON.stringify({ t: 1, jump: false, item: false, x: 1 }) && race.cleanInput({ t: 1, jump: false, item: false, x: 2 }) === null);
  }
  {
    // 줄기둥: 막힌 자리로 지나면 걸리고, 빈 자리로 옮기면 지난다(뛰어도 소용없다)
    const lanes = n => Array.from({ length: R.lanes }, () => n);
    const pass = (x, jump) => {
      const race = solo(side({ gates: [{ id: 0, s: 60, own: lanes(true), band: lanes(false) }] }));
      const r = race.byId.get("a"); const seen = [];
      while (r.s < 64) { race.step({ a: idle({ x: r.s > 40 ? x : 0, jump: !!jump && r.s > 57 }) }); for (const e of race.snapshot().events) if (String(e.ref) === "g0") seen.push(e.type); }
      return seen.join(",");
    };
    check("줄기둥: 막힌 고유 자리로 지나면 걸린다", pass(0) === "stumble", pass(0));
    check("줄기둥: 뛰어넘지 못한다", pass(0, true) === "stumble", pass(0, true));
    check("줄기둥: 빈 띠로 옮기면 지난다", pass(1) === "clear", pass(1));
  }
  {
    // 공유구역의 풍선은 먼저 닿은 한 명만 받는다. 고유 자리의 풍선은 저마다 받는다
    const race = duo(side({ itemRows: [60, 90] }));
    const a = race.byId.get("a"), b = race.byId.get("b");
    const toward = a.lane < b.lane ? 1 : -1;
    let picks = [];
    while (Math.min(a.s, b.s) < 65) { b.s = Math.max(b.s, a.s + 0.05 > 59 ? b.s : b.s); race.step({ a: idle({ x: a.s > 30 ? toward : 0 }), b: idle({ x: b.s > 30 ? -toward : 0 }) }); picks = picks.concat(race.snapshot().events.filter(e => e.type === "pickup")); }
    const band = picks.filter(e => e.band !== undefined);
    check("공유 풍선: 같은 띠에 선 둘 가운데 한 명만 받는다", band.length === 1 && picks.length === 1, picks.map(e => [e.id, e.band]));
    check("공유 풍선: 받아 간 것이 스냅숏에 실린다", race.snapshot().bands.length === 1);
    while (Math.min(a.s, b.s) < 95) race.step({ a: idle({ x: -toward }), b: idle({ x: toward }) });
    check("공유 풍선: 고유 자리로 돌아오면 저마다 제 풍선을 받는다", !!a.item && !!b.item, { a: a.item, b: b.item });
  }
  {
    // 어깨싸움: 같은 띠에서 붙으면 뒤쪽이 밀려나고, 늦은 입력으로 되돌려도 밀림이 남는다(R53 F3)
    const race = duo(side(), { history: true });
    const a = race.byId.get("a"), b = race.byId.get("b");
    const toward = a.lane < b.lane ? 1 : -1;
    for (let i = 0; i < 60; i++) race.step({ a: idle(), b: idle() });
    b.s = a.s + 0.3;
    let shove = null;
    for (let i = 0; i < 60 && !shove; i++) { race.step({ a: idle({ x: toward }), b: idle({ x: -toward }) }); shove = race.snapshot().events.find(e => e.type === "shoulder") || null; }
    check("어깨싸움: 뒤쪽 토끼가 밀려난다", !!shove && shove.id === "a" && shove.by === "b", shove);
    // 손을 뗀다(x 를 빼고 보내면 직전 좌우 입력이 이어지므로 0 을 보낸다)
    for (let i = 0; i < 3; i++) { race.step({ a: idle({ x: 0 }), b: idle({ x: 0 }) }); race.snapshot(); }
    const before = a.u;
    check("어깨싸움: 밀린 토끼는 제 고유 구역에 있다", Math.abs(before) <= 0.5 + R.sideSpeed * Core.DT + 1e-9 && race.seatOf(b) > 0, { a: before, b: b.u });
    const applied = race.applyLate("a", { tick: shove.tick - 2, jump: true });
    const out = race.snapshot().events;
    check("어깨싸움: 늦은 입력으로 되돌려도 밀림이 남는다", applied && near(a.u, before, 1e-9), { applied, before, after: a.u });
    check("어깨싸움: 늦은 입력이 어깨싸움 사건을 취소하지 않는다", !out.some(e => e.type === "retract"), out.map(e => e.type));
  }
  {
    // R53 P2-C: 밀린 토끼는 잠금 시간 동안 조향을 해도 띠로 되돌아오지 못한다(밀림이 한 틱 만에 지워지지 않는다)
    const race = duo(side());
    const a = race.byId.get("a"), b = race.byId.get("b");
    const toward = a.lane < b.lane ? 1 : -1;
    for (let i = 0; i < 60; i++) race.step({ a: idle(), b: idle() });
    b.s = a.s + 0.3;
    let tick = -1;
    for (let i = 0; i < 60 && tick < 0; i++) { race.step({ a: idle({ x: toward }), b: idle({ x: -toward }) }); if (race.snapshot().events.some(e => e.type === "shoulder")) tick = race.tick; }
    race.step({ a: idle({ x: toward }), b: idle({ x: -toward }) });
    check("어깨싸움: 밀린 직후에는 조향을 눌러도 띠로 돌아오지 못한다", race.seatOf(a) === 0 && Math.abs(a.u) < 0.5, { u: a.u });
    for (let i = 0; i < R.shoveLock + 4; i++) race.step({ a: idle({ x: toward }), b: idle({ x: -toward }) });
    check("어깨싸움: 잠금이 끝나면 다시 조향이 먹는다", Math.abs(a.u) > 0.5, { u: a.u });
  }
  {
    // R54 F2: 한 줄에서는 한 번만 받는다(띠 풍선을 받고 바로 쓴 뒤 같은 줄의 고유 풍선을 또 받지 못한다)
    const race = solo(side({ itemRows: [60] }));
    const a = race.byId.get("a");
    let got = 0;
    for (let i = 0; i < 1400 && a.s < 70; i++) {
      race.step({ a: idle({ x: a.s > 20 ? 1 : 0 }) });
      for (const e of race.snapshot().events) if (e.type === "pickup") { got++; a.item = null; }   // 받자마자 쓴 것으로 친다
    }
    check("풍선: 한 줄에서는 한 개만 받는다(받자마자 써도 또 받지 못한다)", got === 1, { got });
    // R54 F1: 띠 풍선의 값은 뒤 묶음일수록 늘고, 앞 묶음은 방어 표 그대로다
    const t = R.bandTable, pow = i => t[i][4] + t[i][8];   // 로켓 + 건전지(따라잡는 아이템)
    const sum100 = t.every(r => r.reduce((x, y) => x + y, 0) === 100), frontSame = JSON.stringify(t[0]) === JSON.stringify(R.itemTable[0]);
    check("풍선: 띠 풍선 표는 확률 합 100, 앞은 방어 표 그대로, 뒤 묶음은 따라잡는 아이템이 뒤 표보다 늘어난다", sum100 && frontSame && pow(1) < pow(2) && pow(2) > R.itemTable[2][4] + R.itemTable[2][8], [0, 1, 2].map(pow));
  }
  {
    // 풍선은 한 레인의 왼쪽 띠·고유·오른쪽 띠가 같은 위치에 나란히 놓이지 않는다(R53 후속)
    const pts = Core.createRace({ seed: 3, players: [{ id: "a" }, { id: "b" }], course: side({ itemRows: [60] }), hazards: false, countdown: 0 }).pickPoints;
    const own = pts.filter(p => p.seat === 0), bands = pts.filter(p => p.seat > 0);
    check("풍선: 띠 풍선은 고유 풍선보다 앞에 놓이고 홀짝 띠의 위치가 다르다", own.length === 1 && bands.every(p => p.s < own[0].s) && new Set(bands.map(p => p.s)).size === 2 && pts[pts.length - 1].seat === 0, pts.map(p => [p.seat, p.s]));
  }
}

// ── 15단계: 레인별 난이도 ──
// 단계(1~5)를 준 경기는 레인마다 다른 장애물 목록으로 달린다. 1·2단계는 덜어내고, 4·5단계는 울타리를 창틀로 바꾸고 예고를 줄인다.
// 값은 모두 RULES.stage* 에서 읽는다(작업 순서 15단계 확정안: review/round42/_USER_REQUEST_difficulty.md).
{
  // 울타리 하나짜리 짧은 코스로 두 토끼를 달리게 한다(a: 그 단계, b: 3단계 대조군).
  const stageRace = extra => Core.createRace(Object.assign({
    seed: 7, players: [{ id: "a" }, { id: "b" }], course: courseOf([["hurdle", 60]], 200),
    hazards: false, countdown: 0, shuffleLanes: false
  }, extra));
  const idle = () => ({ jump: false, item: false });
  // 1·2단계의 덜어내기 단위: 푸딩은 그 조각(piece)의 끝까지가 한 단위다(푸딩만 빼면 뒤의 구덩이를 넘을 수 없다).
  const unitsOf = base => {
    const out = [];
    for (let i = 0; i < base.length;) {
      let j = i + 1;
      if (base[i].type === "tramp") while (j < base.length && base[j].piece === base[i].piece) j++;
      out.push([i, j]);
      i = j;
    }
    return out;
  };
  // 덜어낸 첫 울타리의 자리(코스에서는 hurdle). 없으면 -1.
  const firstOffHurdle = (course, list) => {
    for (let i = 0; i < list.length; i++) if (list[i].off && course.obstacles[i].type === "hurdle") return i;
    return -1;
  };
  // 두 토끼가 s 를 넘을 때까지 아무것도 누르지 않고 돌린다. 끝나면 발생한 사건 목록.
  const runPast = (race, ids, s) => {
    const events = [];
    for (let i = 0; i < 2000 && ids.some(id => race.byId.get(id).s < s); i++) {
      const inputs = {};
      for (const id of ids) inputs[id] = idle();
      for (const e of race.step(inputs)) events.push(e);
    }
    return events;
  };

  // 1. 단계를 주지 않은 경기와 모두 3단계로 준 경기는 같은 경기다(봇이 조종하는 여덟 명, 매 틱 스냅숏 비교).
  {
    const roster = Bots.roster();
    const third = {};
    for (const p of roster) third[p.id] = 3;
    let diff = null;
    for (const seed of [1, 2, 3]) {
      const A = Core.createRace({ seed, players: roster });
      const B = Core.createRace({ seed, players: roster, stages: third });
      const ca = Bots.createController(seed, roster, A.course), cb = Bots.createController(seed, roster, B.course);
      let sa = A.snapshot(), sb = B.snapshot();
      for (let i = 0; i < 600 && diff === null; i++) {
        A.step(ca.inputs(sa)); B.step(cb.inputs(sb));
        sa = A.snapshot(); sb = B.snapshot();
        if (JSON.stringify(sa) !== JSON.stringify(sb)) diff = { seed, tick: i };
      }
    }
    check("레인별 난이도: 모두 3단계로 준 경기는 단계를 주지 않은 경기와 매 틱 같다", diff === null, diff);
  }

  // 2. 단계 목록은 코스와 길이·순서·id·자리가 같다(덜어낸 자리·바꾼 자리도 자리를 지킨다).
  {
    const bad = { length: 0, place: 0 };
    for (let seed = 1; seed <= 50; seed++) {
      const course = Core.generateCourse(seed);
      for (const st of [1, 2, 4, 5]) {
        const list = Core.stageObstacles(course, st);
        if (list.length !== course.obstacles.length) bad.length++;
        for (let i = 0; i < Math.min(list.length, course.obstacles.length); i++) {
          const a = list[i], b = course.obstacles[i];
          if (a.id !== b.id || a.s !== b.s || a.end !== b.end) bad.place++;
        }
      }
    }
    check("레인별 난이도: 단계 목록은 코스와 길이·순서·자리가 같다(시드 50개)", bad.length === 0 && bad.place === 0, bad);
  }

  // 3. 1·2단계에 남은 것은 코스의 같은 객체이고, 덜어낸 자리를 뺀 목록은 지나갈 수 있다(부분집합이라 원래 지나갈 수 있다).
  {
    const bad = { object: 0, notPassable: 0 };
    for (let seed = 1; seed <= 100; seed++) {
      const course = Core.generateCourse(seed);
      for (const st of [1, 2]) {
        const list = Core.stageObstacles(course, st);
        for (let i = 0; i < list.length; i++) if (!list[i].off && list[i] !== course.obstacles[i]) bad.object++;
        if (!Core.validateCourse({ obstacles: list.filter(o => !o.off) }).ok) bad.notPassable++;
      }
    }
    check("레인별 난이도: 1·2단계에 남은 것은 코스의 같은 객체이고, 덜어낸 자리를 뺀 목록은 지나갈 수 있다(시드 100개)", bad.object === 0 && bad.notPassable === 0, bad);
  }

  // 4. 1단계에 남는 종류는 정해진 것뿐이다(짧게 뛰는 종류를 뺀다).
  {
    const kinds = RULES.stageKinds[1];
    const unexpected = new Set();
    for (let seed = 1; seed <= 100; seed++) {
      const course = Core.generateCourse(seed);
      for (const o of Core.stageObstacles(course, 1)) if (!o.off && !kinds[o.type]) unexpected.add(o.type);
    }
    check("레인별 난이도: 1단계에 남는 종류는 정해진 것뿐이다", unexpected.size === 0, [...unexpected]);
  }

  // 5. 1·2단계에서 남긴 것 사이의 간격: 단위의 시작이 앞 단위의 끝에서 stageGap 이상 떨어져 있다.
  {
    let bad = 0, closest = Infinity;
    for (let seed = 1; seed <= 100; seed++) {
      const course = Core.generateCourse(seed);
      for (const st of [1, 2]) {
        const list = Core.stageObstacles(course, st);
        let lastEnd = -Infinity;
        for (const [i, j] of unitsOf(course.obstacles)) {
          if (list[i].off) continue;
          if (lastEnd !== -Infinity) closest = Math.min(closest, course.obstacles[i].s - lastEnd);
          if (!(course.obstacles[i].s - lastEnd >= RULES.stageGap[st])) bad++;
          lastEnd = course.obstacles[j - 1].end;
        }
      }
    }
    check("레인별 난이도: 1·2단계에 남긴 것 사이는 stageGap 이상 떨어져 있다", bad === 0, { bad, closest });
  }

  // 6. 푸딩 단위는 통째로 남거나 통째로 빠진다.
  {
    const bad = [];
    for (let seed = 1; seed <= 100; seed++) {
      const course = Core.generateCourse(seed), base = course.obstacles;
      for (const st of [1, 2]) {
        const list = Core.stageObstacles(course, st);
        for (const [i, j] of unitsOf(base)) {
          if (base[i].type !== "tramp") continue;
          for (let k = i; k < j; k++) if (!!list[k].off !== !!list[i].off) { bad.push({ seed, st, id: list[k].id }); break; }
        }
      }
    }
    check("레인별 난이도: 푸딩 단위는 통째로 남거나 통째로 빠진다", bad.length === 0, bad.slice(0, 3));
  }

  // 7. 4·5단계의 바꾼 자리: 울타리를 창틀로 바꾼 새 객체이고, 나머지는 코스의 같은 객체다. 바꾼 목록도 지나갈 수 있다.
  {
    const bad = { wrong: 0, object: 0 }, notPassable = { 4: 0, 5: 0 }, fewer = 0;
    let changed = { 4: 0, 5: 0 };
    for (let seed = 1; seed <= 100; seed++) {
      const course = Core.generateCourse(seed);
      for (const st of [4, 5]) {
        const list = Core.stageObstacles(course, st);
        const W = Core.SHAPES.window;
        for (let i = 0; i < list.length; i++) {
          const a = list[i], b = course.obstacles[i];
          if (!a.upgraded) { if (a !== b) bad.object++; continue; }
          changed[st]++;
          if (!(b.type === "hurdle" && a.type === "window" && a.u0 === W.u0 && a.u1 === W.u1 && a.id === b.id && a.s === b.s && a.end === b.end && a.h0 === b.h0 && a.h1 === b.h1)) bad.wrong++;
        }
        if (!Core.validateCourse({ obstacles: list }).ok) notPassable[st]++;
      }
      if (Core.stageObstacles(course, 5).filter(o => o.upgraded).length < Core.stageObstacles(course, 4).filter(o => o.upgraded).length) fewer++;
    }
    check("레인별 난이도: 4·5단계에 바뀐 자리는 울타리를 창틀로 바꾼 것이고 나머지는 코스의 같은 객체다(시드 100개)", bad.wrong === 0 && bad.object === 0, bad);
    check("레인별 난이도: 바꾼 목록도 지나갈 수 있다(시드 100개)", notPassable[4] === 0 && notPassable[5] === 0, notPassable);
    check("레인별 난이도: 5단계가 4단계보다 적게 바꾸지 않는다", fewer === 0 && changed[5] > changed[4], { changed, fewer });
  }

  // 8. 결정적: 같은 시드로 코스를 두 번 만들면 단계 목록도 같다.
  {
    let bad = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const first = Core.generateCourse(seed), second = Core.generateCourse(seed);
      for (const st of [1, 2, 4, 5]) if (JSON.stringify(Core.stageObstacles(first, st)) !== JSON.stringify(Core.stageObstacles(second, st))) bad++;
    }
    check("레인별 난이도: 같은 시드로 만든 코스는 같은 단계 목록을 낸다", bad === 0, bad);
  }

  // 9. 덜어낸 자리에서는 걸리지 않는다. 3단계 토끼가 그 자리에서 걸리는 것이 이 검사의 대조군이다.
  {
    const race = stageRace({ stages: { a: 1, b: 3 } });
    const list = race.stageList(race.byId.get("a"));
    const at = firstOffHurdle(race.course, list);
    const ref = "o" + (at < 0 ? -1 : list[at].id);
    const events = at < 0 ? [] : runPast(race, ["a", "b"], race.course.obstacles[at].end + 2);
    const tripped = id => events.some(e => e.type === "stumble" && e.id === id && e.ref === ref);
    check("레인별 난이도: 덜어낸 자리에서는 걸리지 않는다(3단계 토끼는 그 자리에서 걸린다)", at >= 0 && tripped("b") && !tripped("a"), { at, ref, a: tripped("a"), b: tripped("b") });
  }

  // 10. 덜어낸 자리의 흐름: credit 인 자리를 지나는 틱에 흐름이 1 오르고, 그 자리의 clear 사건은 나지 않는다.
  {
    const race = stageRace({ players: [{ id: "a" }], stages: { a: 1 } });
    const r = race.byId.get("a");
    const list = race.stageList(r);
    const at = list.findIndex(o => o.off && o.credit);
    let crossed = null;
    for (let i = 0; i < 2000 && crossed === null; i++) {
      const before = r.flow, oi = r.oi;
      const events = race.step({ a: idle() });
      if (r.oi !== oi) crossed = { index: oi, before, after: r.flow, events: events.map(e => e.type + ":" + e.ref) };
    }
    const ok = !!crossed && at >= 0 && crossed.index === at && crossed.before < RULES.flowMax &&
      crossed.after === crossed.before + 1 && !crossed.events.includes("clear:o" + list[at].id);
    check("레인별 난이도: credit 인 덜어낸 자리를 지나면 흐름이 1 오르고 clear 사건은 없다", ok, crossed);
  }

  // 11. 예고 시간: 그 방해물이 걸치는 레인 가운데 가장 너그러운 단계 값을 쓴다.
  {
    const race = stageRace({ stages: { a: 1, b: 5 } });
    const a = race.byId.get("a"), b = race.byId.get("b");
    check("레인별 난이도: 예고 시간 배수는 그 레인의 단계를 따른다(섞이면 너그러운 쪽)",
      race.warnScale([b.lane]) === RULES.stageWarn[5] && race.warnScale([a.lane, b.lane]) === 1,
      { only5: race.warnScale([b.lane]), both: race.warnScale([a.lane, b.lane]) });
    const staged = race.spawn("meteor", { lanes: [b.lane], s: 100, sEnd: 103, target: b.id }, race.tick, RULES.meteorWarn, RULES.meteorTicks);
    const plain = Core.createRace({ seed: 7, players: [{ id: "a" }], course: courseOf([["hurdle", 60]], 200), hazards: false, countdown: 0, shuffleLanes: false });
    const plainWarn = plain.spawn("meteor", { lanes: [plain.runners[0].lane], s: 100, sEnd: 103, target: "a" }, 0, RULES.meteorWarn, RULES.meteorTicks);
    check("레인별 난이도: 5단계 레인의 유성은 예고가 짧고, 단계를 주지 않은 경기는 그대로다",
      staged.start - staged.warnFrom === Math.round(RULES.meteorWarn * RULES.stageWarn[5]) && plainWarn.start - plainWarn.warnFrom === RULES.meteorWarn,
      { staged: staged.start - staged.warnFrom, plain: plainWarn.start - plainWarn.warnFrom });
  }

  // 12. 스냅숏은 단계를 준 경기에만 stage 를 싣는다(3단계인 토끼도 값은 실린다).
  {
    const mixed = stageRace({ stages: { a: 4, b: 3 } }).snapshot();
    const plain = stageRace({}).snapshot();
    check("레인별 난이도: 스냅숏은 단계를 준 경기에만 stage 를 싣는다",
      mixed.players[0].stage === 4 && mixed.players[1].stage === 3 && !("stage" in plain.players[0]) && !("stage" in plain.players[1]),
      { mixed: mixed.players.map(p => p.stage), plain: plain.players.map(p => p.stage) });
  }

  // 13. 틀린 단계 값은 3단계로 달린다.
  {
    const bad = [];
    for (const v of [0, 6, "2", 2.5, null]) {
      const race = stageRace({ stages: { a: v, b: 3 } });
      if (race.runners.some(r => r.stage !== 3)) bad.push({ v, stages: race.runners.map(r => r.stage) });
    }
    check("레인별 난이도: 틀린 단계 값은 3단계로 달린다", bad.length === 0, bad);
  }

  // 14. 늦은 입력으로 되돌려도 단계는 그대로이고, 덜어낸 자리에서 걸리지 않는다.
  {
    const race = stageRace({ stages: { a: 1, b: 3 }, history: true });
    const a = race.byId.get("a");
    const list = race.stageList(a);
    const at = firstOffHurdle(race.course, list);
    const ref = "o" + (at < 0 ? -1 : list[at].id);
    for (let i = 0; i < 2000 && a.s < 55; i++) race.step({ a: idle(), b: idle() });
    const applied = race.applyLate("a", { tick: race.tick - 3, jump: false });
    const events = at < 0 ? [] : runPast(race, ["a", "b"], race.course.obstacles[at].end + 2);
    check("레인별 난이도: 늦은 입력으로 되돌려도 단계와 덜어낸 자리가 그대로다",
      at >= 0 && applied && a.stage === 1 && !events.some(e => e.type === "stumble" && e.id === "a" && e.ref === ref),
      { at, applied, stage: a.stage });
  }
}

// ── 18단계: advance(카트 모드) ──
// kart/ 코스를 달리는 advance 경기(core/dash-advance.js)를 확인한다. 줄·아이템·방 경기 되돌리기가 규칙대로인지,
// 봇 여덟이 끝까지 달리는지 본다. 규칙을 확인하려고 토끼를 원하는 자리에 세우는 일은 한다(상태를 직접 적는다).
{
  const course = KCourse.build(Maps.get("cloud-launch").advance), line = KLine.solve(course);
  const IDLE = { steer: 0 };
  const advRace = options => Adv.createRace(Object.assign({ seed: 1, course, line, players: [{ id: "a", assist: 0 }] }, options));
  // 카운트다운을 넘기고 첫 토끼를 원하는 자리에 세운다.
  const stand = (race, edge, s, d, ri) => {
    while (race.phase !== "racing") race.step({});
    const car = race.runners[0].car;
    car.edge = edge; car.s = s; car.d = d; car.v = RULES.baseSpeed; car.theta = 0;
    car.ext.ri = ri; car.ext.bi = 0; car.ext.flow = 0; car.ext.faced = false;
    return car;
  };
  // 한 토끼만 조종하며 n틱 돌린다. press(틱) 가 그 틱의 입력, each(경기) 는 틱마다.
  const advRun = (race, n, press, each) => {
    const events = [];
    for (let i = 0; i < n; i++) {
      for (const e of race.step({ a: press ? press(i) : IDLE })) events.push(e);
      if (each) each(race, i);
    }
    return events;
  };
  // 시드 1 의 줄 배치에서 종류가 맞는 첫 줄. ri 는 그 조각의 줄 목록에서의 번호.
  const lay = Adv.layout(course, 1);
  const rowAt = (kind, need) => {
    for (const eid of course.ids) {
      for (const row of lay.rows[eid]) {
        if (row.kind === kind && (!need || need(row))) return { eid, row, ri: lay.rows[eid].indexOf(row) };
      }
    }
    return null;
  };
  const partOf = (row, type) => row.parts.find(p => p.type === type);
  const midD = p => (p.d0 + p.d1) / 2;
  const FULLHOLD = RULES.tapMaxTicks + 4;
  const packOf = car => JSON.stringify(Adv.packCar(car, course));

  // 1. 같은 시드·같은 입력이면 끝까지 같은 경기다.
  {
    const runBots = seed => {
      const players = Array.from({ length: 8 }, (_, i) => ({ id: "b" + i, assist: ABots.ASSIST[i] }));
      const race = Adv.createRace({ seed, course, line, players, history: true });
      const ctl = ABots.createController(seed, players, race);
      while (race.phase !== "finished") race.step(ctl.inputs());
      return JSON.stringify(race.netState());
    };
    const first = runBots(3), second = runBots(3);
    check("advance: 같은 시드·같은 입력이면 끝까지 같은 경기다(봇 여덟, 시드 3)",
      first === second && first.length > 100, { same: first === second, length: first.length });
  }

  // 2. 줄을 놓지 않는 자리: 갈림 예고 구간·무거운 바닥·결승 앞·조각 시작.
  {
    const bad = [];
    for (let seed = 1; seed <= 20; seed++) {
      const L = Adv.layout(course, seed);
      for (const eid of course.ids) {
        const e = course.edges[eid], finish = e.to === null || e.to === undefined;
        const back = e.fork ? e.warn * 1.5 + 4 : finish ? Adv.RULES.finishClear : Adv.RULES.rowEdge;
        const floor = eid === course.start ? Adv.RULES.rowFirst : Adv.RULES.rowEdge;
        for (const row of L.rows[eid]) {
          if (row.s > e.length - back + 1e-9 || row.s < floor - 1e-9 || KCourse.at(course, eid, row.s).surface === "heavy") {
            bad.push({ seed, eid, s: Math.round(row.s * 100) / 100, back: Math.round(back * 100) / 100 });
          }
        }
      }
    }
    check("advance: 줄은 갈림 예고·무거운 바닥·결승 앞·조각 시작에 놓이지 않는다(시드 20개)", bad.length === 0, bad.slice(0, 3));
  }

  // 3. 가로대 줄에서 울타리가 가로대에 닿지 않는다(닿으면 그 자리에서는 뛰어도 안 뛰어도 걸린다).
  {
    let bars = 0;
    const touch = [];
    for (let seed = 1; seed <= 20; seed++) {
      const L = Adv.layout(course, seed);
      for (const eid of course.ids) {
        for (const row of L.rows[eid]) {
          if (row.kind !== "bar") continue;
          bars++;
          for (const h of row.parts) {
            for (const a of row.parts) {
              if (h.type === "hurdle" && a.type === "arch" && h.d1 >= a.d0 - 1e-9 && h.d0 <= a.d1 + 1e-9) touch.push({ seed, eid, row: row.id });
            }
          }
        }
      }
    }
    check("advance: 가로대 줄에서 울타리가 가로대에 닿지 않는다(시드 20개)", bars > 0 && touch.length === 0, { bars, touch: touch.slice(0, 3) });
  }

  // 4. 점프 높이는 기본 경기의 궤적(core 의 arc)과 같다.
  {
    const apexOf = hold => {
      const race = advRace(), car = stand(race, course.start, 20, 0, 0);
      let apex = 0;
      advRun(race, 60, i => ({ jump: i < hold }), () => { apex = Math.max(apex, car.ext.y); });
      return apex;
    };
    const tap = apexOf(TAP), full = apexOf(FULLHOLD);
    check("advance: 짧게 누른 점프의 꼭대기는 기본 경기의 tap 궤적과 같다",
      near(tap, Core.arc(RULES.baseSpeed, "tap").top, 1e-6), { apex: tap, arc: Core.arc(RULES.baseSpeed, "tap").top });
    check("advance: 꾹 누른 점프의 꼭대기는 기본 경기의 full 궤적과 같다",
      near(full, Core.arc(RULES.baseSpeed, "full").top, 1e-6), { apex: full, arc: Core.arc(RULES.baseSpeed, "full").top });
  }

  // 5. 뜬 동안의 속도는 이륙한 순간의 값으로 고정된다(부스터가 끝나도 그대로다).
  {
    const race = advRace(), car = stand(race, course.start, 20, 0, 0);
    car.boostT = 0.05;
    let takeoff = null, endedInAir = false, drift = null;
    advRun(race, 40, i => ({ jump: i < FULLHOLD }), () => {
      const x = car.ext;
      if (!x.air) return;
      if (takeoff === null) takeoff = car.v;
      else if (car.boostT <= 0) {
        endedInAir = true;
        if (drift === null && !near(car.v, takeoff, 1e-9)) drift = { takeoff, now: car.v };
      }
    });
    check("advance: 뜬 동안의 속도는 이륙한 순간의 값으로 고정된다(부스터가 끝나도)",
      takeoff !== null && endedInAir && drift === null, { takeoff, endedInAir, drift });
  }

  // 6. 울타리: 뛰어넘으면 흐름·게이지·뛰어넘음이 오르고, 빈 칸으로 지나면 흐름만 오르고, 부딪히면 넘어진다.
  {
    const gate = rowAt("gate", row => row.parts.length === 2);
    const over = gate && (() => {
      const race = advRace();
      const car = stand(race, gate.eid, gate.row.s - 1.2, midD(gate.row.parts[0]), gate.ri);
      const events = advRun(race, 70, i => ({ jump: i < TAP }));
      return { car, events };
    })();
    check("advance: 울타리를 뛰어넘으면 흐름·게이지·뛰어넘음이 오르고 걸리지 않는다",
      !!over && over.car.ext.flow === 1 && near(over.car.gauge, Adv.RULES.cleanGauge, 1e-9) && over.car.ext.overs === 1 && !has(over.events, "stumble"),
      over && { flow: over.car.ext.flow, gauge: over.car.gauge, overs: over.car.ext.overs, stumbles: over.car.ext.stumbles });

    const gap = gate && (() => {
      const [p0, p1] = gate.row.parts;
      const race = advRace();
      const car = stand(race, gate.eid, gate.row.s - 6, (p0.d1 + p1.d0) / 2, gate.ri);
      const events = advRun(race, 70);
      return { car, events };
    })();
    check("advance: 빈 칸으로 비켜 지나면 흐름만 오르고 게이지는 그대로다",
      !!gap && gap.car.ext.flow === 1 && gap.car.gauge === 0 && !has(gap.events, "stumble"),
      gap && { flow: gap.car.ext.flow, gauge: gap.car.gauge, stumbles: gap.car.ext.stumbles });

    const hit = gate && (() => {
      const race = advRace();
      const car = stand(race, gate.eid, gate.row.s - 6, midD(gate.row.parts[0]), gate.ri);
      let stumbling = 0, slow = 0;
      const events = advRun(race, 70, null, () => {
        if (car.ext.stumbleT > 0) stumbling++;
        if (car.v <= Adv.RULES.stumbleSpeed + 1e-9) slow++;   // 이 모드의 넘어짐 속도(기본 경기의 값과 다르다)
      });
      return { car, events, stumbling, slow };
    })();
    check("advance: 울타리에 부딪히면 흐름이 0이 되고 넘어지며 느려진다",
      !!hit && hit.car.ext.flow === 0 && hit.stumbling > 0 && hit.slow > 0 && has(hit.events, "stumble"),
      hit && { flow: hit.car.ext.flow, stumbling: hit.stumbling, slow: hit.slow, v: hit.car.v });
  }

  // 7. 가로대 밑: 뛰지 않으면 지나가고, 뛰면 머리를 부딪힌다.
  {
    const bar = rowAt("bar", row => !!partOf(row, "arch"));
    const arch = bar && partOf(bar.row, "arch");
    const pass = bar && (() => {
      const race = advRace(), car = stand(race, bar.eid, bar.row.s - 1.0, midD(arch), bar.ri);
      return { car, events: advRun(race, 70) };
    })();
    const bonk = bar && (() => {
      const race = advRace(), car = stand(race, bar.eid, bar.row.s - 1.0, midD(arch), bar.ri);
      return { car, events: advRun(race, 70, i => ({ jump: i < FULLHOLD })) };
    })();
    check("advance: 가로대 밑은 뛰지 않으면 지나가고 뛰면 걸린다",
      !!pass && !has(pass.events, "stumble") && !!bonk && bonk.car.ext.stumbles === 1 && has(bonk.events, "stumble"),
      { pass: pass && pass.car.ext.stumbles, bonk: bonk && bonk.car.ext.stumbles });
  }

  // 8. 구덩이: 바닥으로 들어가면 빠지고, 꾹 눌러 뛰면 건넌다.
  {
    const pitRow = rowAt("pit", row => !!partOf(row, "pit"));
    const pit = pitRow && partOf(pitRow.row, "pit");
    const into = pitRow && (() => {
      const race = advRace(), car = stand(race, pitRow.eid, pit.s - 2, midD(pit), pitRow.ri);
      let falling = 0;
      const events = advRun(race, 90, null, () => { if (car.fallT > 0) falling++; });
      return { car, events, falling };
    })();
    const across = pitRow && (() => {
      const race = advRace(), car = stand(race, pitRow.eid, pit.s - 1.0, midD(pit), pitRow.ri);
      return { car, events: advRun(race, 90, i => ({ jump: i < FULLHOLD })) };
    })();
    check("advance: 구덩이는 바닥으로 들어가면 빠지고 꾹 눌러 뛰면 건넌다",
      !!into && into.car.ext.pits === 1 && into.falling > 0 && !!across && across.car.ext.pits === 0 && !has(across.events, "pitFall"),
      { pits: into && into.car.ext.pits, falling: into && into.falling, across: across && across.car.ext.pits });
  }

  // 9. 아이템: 방울은 한 번 막아 주고, 사탕은 부스터 하나를 돌리고(쓰는 중이면 겹친다), 로켓은 뜬 채로 지나간다.
  {
    const full = rowAt("full");
    const useOne = item => {
      const race = advRace(), car = stand(race, full.eid, full.row.s - 6, 0, full.ri);
      car.ext.item = item;
      const events = advRun(race, 1, i => ({ item: i === 0 }), null);
      return { race, car, events };
    };
    const shield = (() => {
      const race = advRace(), car = stand(race, full.eid, full.row.s - 6, 0, full.ri);
      car.ext.item = 0;
      let shielded = 0;
      const events = advRun(race, 70, i => ({ item: i === 0 }), () => { if (car.ext.shieldT > 0) shielded++; });
      return { car, events, shielded };
    })();
    check("advance: 방울을 쓰면 다음 한 번을 막는다",
      !!full && has(shield.events, "useItem") && shield.shielded > 0 && has(shield.events, "block") && shield.car.ext.stumbles === 0,
      { shielded: shield.shielded, stumbles: shield.car.ext.stumbles, blocked: has(shield.events, "block") });

    const before = useOne(1), candy = before.car.boostT;
    check("advance: 사탕은 candyTicks/60 초짜리 부스터 하나를 돌린다",
      near(candy, RULES.candyTicks * DT, DT + 1e-9) && Adv.stackLevel(before.car.ext) === 1, { boostT: candy, want: RULES.candyTicks * DT });
    // 사탕도 받은 부스터 하나로 센다: 부스터를 쓰는 중에 먹으면 겹치고(그동안 더 빠르다) 남은 시간은 더해지지 않는다
    const stacked = (() => {
      const race = advRace({ rows: false }), car = stand(race, course.start, 10, 0, 0);
      car.stored = 1;
      advRun(race, 5, i => ({ steer: 0, boost: i < 2 }));
      const one = { level: Adv.stackLevel(car.ext), boostT: car.boostT };
      car.ext.item = 1;
      advRun(race, 1, i => ({ item: i === 0 }), null);
      return { one, level: Adv.stackLevel(car.ext), boostT: car.boostT, longest: Math.max(one.boostT, RULES.candyTicks * DT) };
    })();
    check("advance: 부스터 중에 사탕을 쓰면 겹치고 시간은 더해지지 않는다(길게 남은 쪽을 따른다)",
      stacked.one.level === 1 && stacked.level === 2 && stacked.boostT <= stacked.longest + 1e-9 && near(stacked.boostT, stacked.longest, 2 * DT), stacked);

    const rocket = (() => {
      const race = advRace(), car = stand(race, full.eid, full.row.s - 6, 0, full.ri);
      car.ext.item = 2;
      let flying = 0, guarded = 0;
      advRun(race, 200, i => ({ item: i === 0 }), () => {
        if (car.ext.rocketT > 0) flying++;
        if (car.ext.rocketT <= 0 && car.ext.guardT > 0) guarded++;
      });
      return { car, flying, guarded };
    })();
    check("advance: 로켓을 쓰면 뜬 채로 장애물을 지나가고 내린 뒤 잠깐 굳는다",
      !!full && rocket.flying > 0 && rocket.guarded > 0 && rocket.car.ext.stumbles === 0,
      { flying: rocket.flying, guarded: rocket.guarded, stumbles: rocket.car.ext.stumbles });
  }

  // 10. 상태 줄이기(packCar)와 되살리기(unpackCar): 같은 값으로 돌아오고, 형식이 틀리면 아무것도 바꾸지 않는다.
  {
    const race = advRace();
    const car = stand(race, course.start, 20, 0, 0);
    car.edge = "b"; car.s = 33.3333; car.d = -1.2345; car.v = 9.1111;
    car.ext.flow = 3; car.ext.ri = 2; car.ext.faced = true;
    const list = Adv.packCar(car, course), want = packOf(car);
    const fresh = advRace().runners[0].car;
    const restored = Adv.unpackCar(list, fresh, course) && packOf(fresh) === want;

    const longer = Adv.packCar(car, course); longer.push(0);
    const text = Adv.packCar(car, course); text[6] = "x";
    const noEdge = Adv.packCar(car, course); noEdge[0] = 999;
    const rejects = !Adv.unpackCar(longer, fresh, course) && !Adv.unpackCar(text, fresh, course) && !Adv.unpackCar(noEdge, fresh, course);
    check("advance: 상태를 줄였다 되살리면 같은 값이고, 형식이 틀린 목록은 받지 않는다",
      restored && rejects && packOf(fresh) === want, { restored, rejects, unchanged: packOf(fresh) === want });
  }

  // 11. 늦게 도착한 입력: 누른 틱으로 되돌려 다시 계산하고, 다른 토끼는 건드리지 않는다.
  {
    const pair = seed => Adv.createRace({
      seed, course, line, history: true,
      players: [{ id: "a", assist: 0 }, { id: "b", assist: 0 }]
    });
    const baseline = pair(7);
    while (baseline.tick < 200) baseline.step({ a: { jump: baseline.tick >= 100 }, b: {} });

    const late = pair(7);
    let late6 = -99, bBefore = null, bAfter = null;
    while (late.tick < 200) {
      const t = late.tick, inputs = { b: {} };
      if (t < 100) inputs.a = { jump: false };
      else if (t > 100) inputs.a = { jump: true };
      if (t === 106) {
        bBefore = packOf(late.runners[1].car);
        late6 = late.applyLate("a", 100, { jump: true });
        bAfter = packOf(late.runners[1].car);
      }
      late.step(inputs);
    }
    check("advance: 늦게 도착한 입력은 누른 틱으로 되돌려 다시 계산한다",
      late6 === 6 && packOf(late.runners[0].car) === packOf(baseline.runners[0].car),
      { replayed: late6, same: packOf(late.runners[0].car) === packOf(baseline.runners[0].car) });
    check("advance: 늦은 입력을 되돌려도 다른 토끼는 그대로다", bBefore !== null && bBefore === bAfter);

    const old = pair(7);
    while (old.tick < 150) old.step({});
    const replayed = old.applyLate("a", old.tick - 40, { jump: false });
    check("advance: 되돌릴 창을 벗어난 입력은 창의 끝에서부터 적용한다",
      replayed >= 0 && replayed <= Adv.RULES.lateTicks, { replayed, window: Adv.RULES.lateTicks });
  }

  // 11b. 거듭 되돌려도 어긋나지 않는다(2027-01-02 리뷰): 되돌린 틱마다 보관분에 그때 자리의 진행 값이 실려야 하고(옛 값에 멈추면 순위가 틀어진다),
  //      선두와의 거리로 풀리는 속도 상한은 "지금의 선두"가 아니라 그 틱의 선두와 잰다. 그래야 입력이 늘 늦게 닿는 참가자도 제때 계산한 것과 같은 자리·속도·부스터가 된다.
  {
    const LAG = 6, N = 100, ids = ["a", "b"];
    const mk = () => {
      const r = Adv.createRace({ seed: 7, course, line, history: true, players: ids.map(id => ({ id, assist: 0 })) });
      while (r.phase !== "racing") r.step({});
      // 장애물 줄이 있는 경기라 흐름이 0 에서 시작한다: 앞선 a 는 baseSpeed 로, 12m 뒤의 b 는 선두와의 거리만큼 풀린 상한으로 달린다(그 거리를 잘못 재면 바로 드러난다).
      // 첫 줄에 닿기 전에 끝나고, 옆으로 떨어져 달려 뒤따라가기는 생기지 않는다
      const [a, b] = r.runners.map(x => x.car), first = r.rows[course.start][0].s;
      a.s = first - 34; a.d = 2.5; a.v = Adv.RULES.baseSpeed; b.s = a.s - 12; b.d = -2.5; b.v = Adv.RULES.baseSpeed;
      return r;
    };
    const inputAt = t => ({ steer: 0, boost: t % 50 >= 20 && t % 50 < 22 });   // 이따금 부스터를 짧게 눌렀다 뗀다(뒤처진 b 만 쌓인 것이 있어 쓴다)
    const plain = mk(), late = mk();
    let stale = 0, vMid = 0;
    for (let t = 0; t < N; t++) {
      plain.step({ a: inputAt(t), b: inputAt(t) });
      // 방장 쪽: 두 토끼의 입력이 모두 LAG 틱 늦게 닿는다(닿을 때마다 누른 틱으로 되돌려 다시 계산한다)
      if (t >= LAG) for (const id of ids) late.applyLate(id, t - LAG, inputAt(t - LAG));
      const q = t > LAG ? late.hist[0].car(t - 1) : null;   // 방금 되돌리며 다시 쓴 보관분(지난 틱의 것)
      if (q && Math.abs(q.prog - KCourse.progress(course, q)) > 1e-9) stale++;
      late.step({});
      if (t === 60) vMid = plain.runners[1].car.v;
    }
    for (let k = N - LAG; k < N; k++) for (const id of ids) late.applyLate(id, k, inputAt(k));   // 남은 입력도 마저 닿는다
    const same = i => { const p = plain.runners[i].car, q = late.runners[i].car; return p.edge === q.edge && near(p.s, q.s, 1e-9) && near(p.d, q.d, 1e-9) && near(p.v, q.v, 1e-9) && p.stored === q.stored && p.ext.used === q.ext.used && near(p.ext.charge, q.ext.charge, 1e-9) && near(p.boostT, q.boostT, 1e-9); };
    const of = r => r.runners.map(x => ({ s: +x.car.s.toFixed(3), v: +x.car.v.toFixed(3), stored: x.car.stored, used: x.car.ext.used, charge: +x.car.ext.charge.toFixed(4) }));
    check("advance: 되돌려 다시 쓴 보관분에는 그때 자리의 진행 값이 실린다", stale === 0, { stale });
    // 장면이 맞는지도 함께 본다: b 는 부스터를 쓰기 전(60틱)에 baseSpeed 와 제 속도 사이, 곧 선두와의 거리로 풀린 상한에서 달렸고, b 만 부스터를 썼다
    check("advance: 입력이 늘 늦게 닿아 거듭 되돌려도 제때 계산한 것과 같다(앞선 토끼·뒤처진 토끼의 자리·속도·부스터)",
      same(0) && same(1) && plain.runners[1].car.ext.used > plain.runners[0].car.ext.used && vMid > Adv.RULES.baseSpeed + 0.5 && vMid < Adv.DRIVE.cruise - 0.5 && plain.runners[0].car.ext.stumbles === 0,
      { plain: of(plain), late: of(late), vMid });
  }

  // 12. 방 경기 화해: 방장이 늦게 받은 내 입력과 참가자가 늦게 받은 방장 상태가 서로를 같은 자리로 데려간다.
  {
    const pair = seed => Adv.createRace({
      seed, course, line, history: true,
      players: [{ id: "a", assist: 0 }, { id: "b", assist: 0 }]
    });
    const CH_A = { 0: { steer: 0.4 }, 60: { jump: true }, 70: { jump: false }, 120: { steer: -0.6 }, 200: { steer: 0 } };
    const CH_B = {
      0: { steer: 1 }, 40: { steer: -1 }, 80: { steer: 0.5, jump: true }, 90: { jump: false }, 130: { steer: -0.8 },
      160: { jump: true }, 170: { jump: false }, 200: { steer: 0.3 }, 240: { jump: true }, 250: { jump: false }, 280: { steer: -1 }
    };
    const at = (changes, t) => {
      const out = { steer: 0, boost: false, jump: false, item: false };
      for (const k of Object.keys(changes)) if (Number(k) <= t) Object.assign(out, changes[k]);
      return out;
    };
    const host = pair(11), guest = pair(11);
    const toHost = new Map(), toGuest = new Map();
    let lastChange = -9999, worst = 0;
    while (host.tick < 332) {
      const t = host.tick;
      for (const late of toHost.get(t) || []) host.applyLate(late.id, late.tick, late.input);
      for (const snap of toGuest.get(t) || []) guest.adopt(snap, "b", snap.a[1] !== lastChange, k => at(CH_B, k));
      host.step({ a: at(CH_A, t) });
      guest.step({ b: at(CH_B, t) });
      if (t > 0) worst = Math.max(worst, Math.abs(host.runners[1].car.s - guest.runners[1].car.s));
      if (CH_B[t]) {
        lastChange = t;
        if (!toHost.has(t + 6)) toHost.set(t + 6, []);
        toHost.get(t + 6).push({ id: "b", tick: t, input: at(CH_B, t) });   // 입력은 바뀐 칸만이 아니라 그 틱의 전체 상태로 보낸다(화면도 그렇게 보낸다)
      }
      if (t % 3 === 0) {
        if (!toGuest.has(t + 6)) toGuest.set(t + 6, []);
        toGuest.get(t + 6).push(host.netState());
      }
    }
    const mine = host.runners[1].car, theirs = guest.runners[1].car;
    check("advance: 여섯 틱 늦은 방 경기에서 방장과 참가자의 내 토끼가 같은 자리로 돌아온다",
      worst > 1e-9 && mine.edge === theirs.edge && near(mine.s, theirs.s, 0.5) && near(mine.d, theirs.d, 0.3),
      { ds: Math.round(Math.abs(mine.s - theirs.s) * 1000) / 1000, dd: Math.round(Math.abs(mine.d - theirs.d) * 1000) / 1000, worst: Math.round(worst * 1000) / 1000 });

    // 위 검사는 참가자가 상태를 받지 않아도 통과한다(같은 입력이면 참가자 쪽 계산만으로도 같은 자리가 나온다. 2027-01-01 규칙을 일부러 깨뜨려 보고 알았다).
    // 그래서 받는 쪽을 따로 본다: 참가자 쪽 상태를 일부러 어긋나게 해 놓고 방장의 상태를 받는다.
    const h2 = pair(12), g2 = pair(12);
    for (let i = 0; i < 400; i++) { h2.step({ a: at(CH_A, h2.tick), b: at(CH_B, h2.tick) }); g2.step({ a: at(CH_A, g2.tick), b: at(CH_B, g2.tick) }); }
    g2.runners[0].car.d += 1.5; g2.runners[0].car.s -= 3;       // 남의 토끼
    g2.runners[1].car.s -= 4; g2.runners[1].car.ext.flow = 5;    // 내 토끼
    const took = g2.adopt(h2.netState(), "b", false, k => at(CH_B, k));
    // 자리·속도·흐름으로 견준다. 순위와 순위 몫(rank·prog)은 받은 쪽이 그 자리에서 다시 셈하므로(방장의 값은 한 틱 전 자리로 센 것이다) 견주지 않는다
    const same = i => { const p = h2.runners[i].car, q = g2.runners[i].car; return p.edge === q.edge && near(p.s, q.s, 1e-3) && near(p.d, q.d, 1e-3) && near(p.v, q.v, 1e-3) && near(p.theta, q.theta, 1e-3) && p.ext.flow === q.ext.flow && p.ext.item === q.ext.item; };
    check("advance: 참가자 쪽 상태가 어긋나 있어도 방장의 상태를 받으면 두 토끼 모두 같아진다", took === true && same(0) && same(1), { took, a: same(0), b: same(1) });
    // 방장이 아직 모르는 내 입력이 있으면(keepSelf) 내 토끼는 내 쪽 계산을 지키고 남의 토끼만 받는다
    g2.runners[1].car.s -= 2;
    g2.runners[0].car.d -= 1;
    const kept = g2.runners[1].car.s;
    g2.adopt(h2.netState(), "b", true, k => at(CH_B, k));
    // 남의 토끼는 자리로 견준다(순위는 내 토끼의 자리에 따라 달라지므로 같지 않아도 된다)
    const placed = i => { const p = h2.runners[i].car, q = g2.runners[i].car; return p.edge === q.edge && near(p.s, q.s, 1e-3) && near(p.d, q.d, 1e-3) && near(p.v, q.v, 1e-3); };
    check("advance: 방장이 아직 모르는 내 입력이 있으면 내 토끼는 받지 않고 남의 토끼만 받는다", g2.runners[1].car.s === kept && placed(0), { kept, now: g2.runners[1].car.s, a: placed(0) });
    check("advance: 형식이 틀린 상태는 받지 않는다", g2.adopt(Object.assign(h2.netState(), { ph: 9 }), "b", false) === false && g2.adopt({ t: 1, ph: 1, c: [] }, "b", false) === false && g2.adopt(null, "b", false) === false && placed(0) && g2.runners[1].car.s === kept, null);
  }

  // 14. 부스터 충전(2027-01-02 사용자와 정한 구조): 시간이 지나면 하나씩 쌓인다. 쌓이는 시간은 순위를 따르고(15번), boostMax 개까지 든다. 쓰면 하나가 줄고 boostTime 동안 빠르다.
  {
    const R = Adv.RULES, TAP = i => ({ steer: 0, boost: i < 2 });
    const race = advRace({ rows: false });
    const car = stand(race, course.start, 10, 0, 0);
    const period = Math.round(R.cooldown[0] * HZ);   // 혼자 달리면 1위의 시간으로 쌓인다
    const early = advRun(race, period - 2, () => IDLE).filter(e => e.type === "charge").length, mid = car.stored;
    const got = advRun(race, 4, () => IDLE).filter(e => e.type === "charge").length;
    check("advance: 부스터는 시간이 지나면 하나씩 쌓인다(혼자 달리면 cooldown[0] 초마다 하나)", early === 0 && mid === 0 && got === 1 && car.stored === 1 && car.ext.charge < 0.01, { early, mid, got, stored: car.stored, charge: car.ext.charge });
    advRun(race, 8, TAP);
    const used = { boostT: car.boostT, stored: car.stored, used: car.ext.used };
    check("advance: 쌓인 부스터를 쓰면 하나가 줄고 boostTime 동안 빠르다", used.used === 1 && used.stored === 0 && near(used.boostT, R.boostTime, 8 * DT), used);
    advRun(race, 8, TAP);
    check("advance: 가진 부스터가 없으면 쓰지 못한다", car.ext.used === 1 && car.stored === 0 && car.boostT < used.boostT, { used: car.ext.used, boostT: car.boostT });
    car.stored = R.boostMax; car.ext.charge = 0.5;
    advRun(race, 30, () => IDLE);
    check("advance: 가득 들면(boostMax) 더 쌓이지 않는다", car.stored === R.boostMax && car.ext.charge === 0 && Adv.BOOST.max === R.boostMax, { stored: car.stored, charge: car.ext.charge });
  }

  // 14b. 겹치기(2027-01-02 사용자): 빨라진 중에 또 쓰면 저마다 자기 시간만큼 돌고, 겹친 동안에는 속도가 온전히 더해진다(겹친 수 하나마다 boostOver = 부스터 하나의 속도).
  //      시간은 더해지지 않는다. 여러 겹이 된다(넷까지). 겹친 것이 끝나는 대로 한 단계씩 내려간다. 센 값과 충전의 진행은 보내는 상태에 실린다.
  {
    const R = Adv.RULES, TAP = i => ({ steer: 0, boost: i < 2 }), EPS = 4 * DT;
    const base = R.baseSpeed + RULES.flowMax * R.flowStep, top = base + R.boostAdd;
    const setup = stored => { const race = advRace({ rows: false }); const car = stand(race, course.start, 10, 0, 0); advRun(race, 20, () => IDLE); car.stored = stored; car.v = base; return { race, car }; };
    const again = q => { advRun(q.race, 6, () => IDLE); advRun(q.race, 3, TAP); };
    check("advance: 부스터 손잡이가 규칙 값대로다(하나의 시간, 드는 수, 겹침 하나의 속도 = 부스터 하나의 속도)",
      Adv.BOOST.time === R.boostTime && Adv.BOOST.max === R.boostMax && Adv.BOOST.cooldown === 0 && R.boostOver === R.boostAdd && R.cooldown.every((v, i) => i === 0 || v <= R.cooldown[i - 1]) && R.cooldown[0] > R.cooldown[R.cooldown.length - 1], { time: Adv.BOOST.time, max: Adv.BOOST.max, over: R.boostOver });
    // 두 겹
    const two = setup(2);
    advRun(two.race, 3, TAP);
    const one = { boostT: two.car.boostT, level: Adv.stackLevel(two.car.ext) };
    again(two);
    const after = { boostT: two.car.boostT, level: Adv.stackLevel(two.car.ext), o2: two.car.ext.o2, stored: two.car.stored };
    check("advance: 이어서 하나를 더 쓰면 두 겹이 되고 시간은 더해지지 않는다(길게 남은 쪽을 따른다)",
      one.level === 1 && near(one.boostT, R.boostTime, EPS) && after.level === 2 && after.stored === 0 && after.boostT <= R.boostTime + 1e-9 && near(after.boostT, R.boostTime, EPS) && near(after.o2, R.boostTime - 9 * DT, EPS), { one, after });
    let peak2 = 0, ticks2 = 0;
    advRun(two.race, 170, () => IDLE, () => { if (Adv.stackLevel(two.car.ext) === 2) { ticks2++; peak2 = Math.max(peak2, two.car.v); } });
    check("advance: 두 겹인 동안에는 boostOver 만큼 더 빠르고, 모두 끝나면 부스터가 꺼진다",
      ticks2 > 125 && ticks2 < 146 && peak2 > top + R.boostOver * 0.95 && peak2 <= top + R.boostOver + 1e-6 && two.car.boostT === 0 && Adv.stackLevel(two.car.ext) === 0, { top, peak2, ticks2, boostT: two.car.boostT });
    // 세 겹: 가장 먼저 쓴 것이 끝나면 두 겹으로, 그다음 것이 끝나면 한 겹으로 내려간다
    const three = setup(3);
    advRun(three.race, 3, TAP); again(three); again(three);
    const level3 = Adv.stackLevel(three.car.ext), got = advRace({ rows: false }).runners[0].car;
    three.car.ext.charge = 0.37;
    const sent = Adv.unpackCar(Adv.packCar(three.car, course), got, course);
    check("advance: 겹친 부스터를 센 값과 충전의 진행은 보내는 상태에 실린다", sent && level3 === 3 && Adv.stackLevel(got.ext) === 3 && near(got.ext.o3, three.car.ext.o3, 1e-3) && near(got.ext.charge, 0.37, 1e-3), { level3, o: [got.ext.o1, got.ext.o2, got.ext.o3], charge: got.ext.charge });
    let peak3 = 0, ticks3 = 0, rise3 = -1;
    const steps = [];
    advRun(three.race, 170, () => IDLE, () => { const lv = Adv.stackLevel(three.car.ext); if (steps[steps.length - 1] !== lv) steps.push(lv); if (lv === 3) { ticks3++; peak3 = Math.max(peak3, three.car.v); if (rise3 < 0 && three.car.v > top + R.boostOver * 1.9) rise3 = ticks3; } });
    check("advance: 세 겹이면 boostOver 의 두 배만큼 더 빠르고(여러 겹), 겹친 것이 끝나는 대로 한 단계씩 내려간다",
      three.car.ext.used === 3 && ticks3 > 110 && peak3 > top + R.boostOver * 1.9 && peak3 <= top + 2 * R.boostOver + 1e-6 && steps.join(">") === "3>2>1>0", { peak3, ticks3, steps });
    // 겹친 수만큼 속도가 붙는 빠르기도 빨라진다: 한 틱에 붙는 속도가 한 겹일 때의 두 배·세 배·네 배다.
    // 빠르기가 그대로면 여러 겹이 2.5초 안에 제 속도를 거의 쓰지 못한다(모아 쓰는 것이 손해가 된다).
    const gain = setup(4), dv = [];
    for (let lv = 1; lv <= 4; lv++) {
      advRun(gain.race, 3, TAP); advRun(gain.race, 2, () => IDLE);
      const v0 = gain.car.v;
      advRun(gain.race, 1, () => IDLE);
      dv.push(Adv.stackLevel(gain.car.ext) === lv ? gain.car.v - v0 : -1);
    }
    check("advance: 겹친 수만큼 속도가 빨리 붙는다(한 틱에 붙는 속도가 겹친 수에 비례한다)", dv[0] > 0 && [1, 2, 3].every(n => near(dv[n] / dv[0], n + 1, 0.02)) && rise3 > 0, { dv, rise3 });
    // 네 겹까지 센다: 다섯째를 받아도 넷이다(가장 짧은 것이 밀려난다)
    const four = setup(4);
    advRun(four.race, 3, TAP); again(four); again(four); again(four);
    const level4 = Adv.stackLevel(four.car.ext), o3Was = four.car.ext.o3;
    four.car.stored = 1; again(four);
    // 다섯째는 버려지지 않는다: 새것이 가장 긴 자리에 들어오고(남은 시간이 다시 boostTime), 가장 짧던 것이 밀려나 셋째였던 것이 넷째가 된다
    check("advance: 네 겹까지 센다(다섯째를 쓰면 가장 짧은 것이 밀려나고 새것이 들어온다)",
      four.car.ext.used === 5 && level4 === 4 && Adv.stackLevel(four.car.ext) === 4 && four.car.boostT <= R.boostTime + 1e-9 && near(four.car.boostT, R.boostTime, EPS) && near(four.car.ext.o4, o3Was - 9 * DT, EPS),
      { level4, now: Adv.stackLevel(four.car.ext), boostT: four.car.boostT, o4: four.car.ext.o4, o3Was });
    // 네 겹의 남은 시간과 받은 가속 발판의 번호도 보내는 상태에 실린다(빠지면 참가자 쪽에서 세 겹으로 계산되거나 같은 발판을 다시 받는다)
    four.car.ext.padGot = 7;
    const got4 = advRace({ rows: false }).runners[0].car, sent4 = Adv.unpackCar(Adv.packCar(four.car, course), got4, course);
    check("advance: 네 겹의 남은 시간과 받은 발판 번호도 보내는 상태에 실린다",
      sent4 && ["o1", "o2", "o3", "o4"].every(k => near(got4.ext[k], four.car.ext[k], 1e-3)) && Adv.stackLevel(got4.ext) === 4 && got4.ext.padGot === 7 && got4.stored === four.car.stored,
      { o: ["o1", "o2", "o3", "o4"].map(k => got4.ext[k]), padGot: got4.ext.padGot, stored: got4.stored });
  }

  // 14c. 출발 부스트에 성공한 누름은 쿨타임 부스터까지 쓰지 않는다(신호 뒤에 톡 눌러도, 신호 전에 눌러 신호 뒤에 떼도. 2027-01-02 리뷰).
  {
    const after = advRace({ rows: false }), held = advRace({ rows: false }), evA = [], evH = [];
    after.runners[0].car.stored = 1; held.runners[0].car.stored = 1;   // 가진 부스터가 하나 있다(출발 부스트의 누름이 이것까지 쓰면 안 된다)
    while (after.tick < 0) after.step({ a: IDLE });
    for (let i = 0; i < 20; i++) for (const e of after.step({ a: { steer: 0, boost: i >= 2 && i < 5 } })) evA.push(e.type);
    while (held.tick < -3) held.step({ a: IDLE });
    for (let i = 0; i < 23; i++) for (const e of held.step({ a: { steer: 0, boost: i < 8 } })) evH.push(e.type);
    const clean = r => r.runners[0].car.stored === 1 && r.runners[0].car.ext.used === 0 && r.runners[0].car.boostT > 0 && Adv.stackLevel(r.runners[0].car.ext) === 1;
    check("advance: 출발 부스트에 성공한 누름은 가진 부스터를 함께 쓰지 않는다", evA.includes("startBoost") && evH.includes("startBoost") && clean(after) && clean(held),
      { evA: evA.filter(x => x !== "go"), evH: evH.filter(x => x !== "go"), storedA: after.runners[0].car.stored, storedH: held.runners[0].car.stored });
  }

  // 15. 부스터가 쌓이는 빠르기는 순위를 따른다: 뒤처진 토끼가 더 빨리 쌓는다(더 많이 모아 겹쳐 쓸 수 있다. 순위를 뒤집을 기회).
  {
    const race = Adv.createRace({ seed: 1, course, line, rows: false, players: [{ id: "a", assist: 0 }, { id: "b", assist: 0 }] });
    while (race.phase !== "racing") race.step({});
    race.runners[0].car.s = 30; race.runners[1].car.s = 10;   // a 가 앞
    const C = Adv.RULES.cooldown, last = C[C.length - 1], n = Math.round(last * HZ) + 3;
    for (let i = 0; i < n; i++) race.step({ a: IDLE, b: IDLE });
    const lead = race.runners[0].car, tail = race.runners[1].car;
    check("advance: 부스터가 쌓이는 빠르기는 순위를 따른다(꼴찌는 표의 끝 값, 1위는 첫 값의 시간에 하나)",
      tail.stored === 1 && lead.stored === 0 && near(lead.ext.charge, last / C[0], 0.02) && near(race.coolFor(lead), C[0], 1e-9) && near(race.coolFor(tail), last, 1e-9), { lead: [lead.stored, lead.ext.charge], tail: [tail.stored, tail.ext.charge], C });
    // 가운데 등수는 표의 그 칸을 따른다(여덟이면 칸마다 한 등수). 사람 수가 표의 칸 수와 다르면 그 사이를 곧게 잇는다(셋이면 가운데는 넷째·다섯째 칸의 가운데)
    const ids = "abcdefgh".split(""), idle = list => Object.fromEntries(list.map(id => [id, IDLE]));
    const lined = list => {
      const r = Adv.createRace({ seed: 1, course, line, rows: false, players: list.map(id => ({ id, assist: 0 })) });
      while (r.phase !== "racing") r.step({});
      r.runners.forEach((q, i) => { q.car.s = 40 - i * 4; });   // 앞에서부터 차례로 세운다
      r.step(idle(list)); r.step(idle(list));
      return r;
    };
    const eight = lined(ids), trio = lined(ids.slice(0, 3));
    const table = eight.runners.map(q => eight.coolFor(q.car)), mid = trio.coolFor(trio.runners[1].car);
    check("advance: 가운데 등수는 표의 그 칸을 따르고, 사람 수가 표의 칸 수와 다르면 그 사이를 잇는다",
      C.length === 8 && table.every((v, i) => near(v, C[i], 1e-9)) && near(mid, (C[3] + C[4]) / 2, 1e-9) && near(trio.coolFor(trio.runners[2].car), last, 1e-9), { table, mid, ranks: eight.runners.map(q => q.car.rank) });
  }

  // 16. 속도: 흐름이 없으면 baseSpeed, 부스터 중에는 boostAdd 만큼 더 빠르다.
  {
    const race = advRace({});
    const car = stand(race, course.start, 10, 0, 0);
    car.cool = 99;
    advRun(race, 90, () => IDLE);
    const cruise = car.v;
    car.stored = 1;
    advRun(race, 50, i => ({ steer: 0, boost: i < 2 }));
    check("advance: 흐름이 없으면 baseSpeed 로 달리고 부스터 중에는 boostAdd 만큼 빠르다",
      near(cruise, Adv.RULES.baseSpeed, 0.05) && near(car.v, Adv.RULES.baseSpeed + Adv.RULES.boostAdd, 0.1), { cruise, boosted: car.v });
  }

  // 17. 장애물 줄이 없는 맵(rows: false): 줄 없이 상자만 놓이고, 흐름을 벌 곳이 없으니 가득으로 치며, 막을 것이 없는 방울은 나오지 않는다.
  {
    const race = advRace({ rows: false });
    const rowsN = course.ids.reduce((n, id) => n + race.rows[id].length, 0), boxesN = course.ids.reduce((n, id) => n + race.boxes[id].length, 0);
    const car = stand(race, course.start, 10, 0, 0);
    car.cool = 99;
    advRun(race, 120, () => IDLE);
    const top = Adv.RULES.baseSpeed + RULES.flowMax * Adv.RULES.flowStep;
    const names = new Set();
    for (const id of course.ids) for (const box of race.boxes[id]) names.add(Adv.RULES.itemNames[race.pickItem(race.runners[0], box)]);
    check("advance: 장애물 줄이 없는 맵은 줄 없이 상자만 놓이고, 가장 빠른 속도로 달리며, 방울이 나오지 않는다",
      rowsN === 0 && boxesN > 0 && near(car.v, top, 0.05) && !names.has("shield") && names.size > 0, { rowsN, boxesN, v: car.v, top, names: [...names] });
    check("advance: 카트 맵(구름섬 발사장)은 장애물 줄을 놓는다(줄 없는 구성은 탈것이 나오는 카트 모드의 몫이다)", Maps.get("cloud-launch").advance.rows !== false, Maps.get("cloud-launch").advance.rows);
  }

  // 17b. 발판(2027-01-02): 가속 발판은 밟는 순간 padBoost 초짜리 부스터 하나가 돌고(쓰던 것과 겹친다. 시간은 더해지지 않는다), 감속 발판은 밟는 동안 padSlow 를 넘지 못한다(부스터 중에도).
  //      뛰어넘으면 받지 않는다. 장애물 줄은 발판의 앞뒤 padClear 안에 놓이지 않는다. 밟고 있는 발판은 보내는 상태에 실린다.
  {
    const R = Adv.RULES, pads = course.ids.flatMap(id => course.edges[id].pads);
    const fast = pads.find(p => p.kind === "fast"), slow = pads.find(p => p.kind === "slow");
    check("advance: 카트 맵에 가속 발판과 감속 발판이 모두 있고 번호가 겹치지 않는다", !!fast && !!slow && new Set(pads.map(p => p.id)).size === pads.length && course.pads === pads.length, { n: pads.length });
    {
      // 가속: 발판 3m 앞에서 달려 들어간다. 밟은 틱에 부스터 시간이 padBoost 가 되고, 발판 위에 있는 동안 다시 늘지 않는다
      const race = advRace({ rows: false });
      const car = stand(race, fast.edge, fast.s - 3, fast.d, 0);
      car.cool = 99;
      let top = 0, onAt = -1;
      const ev = advRun(race, 40, () => IDLE, (r, i) => { top = Math.max(top, car.boostT); if (onAt < 0 && car.ext.pad === 1) onAt = i; });
      const hits = ev.filter(e => e.type === "pad");
      check("advance: 가속 발판을 밟으면 부스터 시간이 padBoost 만큼 늘고, 밟고 있는 동안 한 번만 센다",
        hits.length === 1 && hits[0].kind === "fast" && hits[0].ref === fast.id && onAt >= 0 && near(top, R.padBoost, 1e-9), { hits: hits.length, top, onAt });
    }
    {
      // 가속은 발판 하나에 한 번만 받는다(2027-01-02 리뷰): 가장자리에서 좌우로 흔들어 들락거려도, 느리게 들어와 그 위에서 짧게 뛰었다 내려앉아도
      const wiggle = advRace({ rows: false }), ev = [];
      const car = stand(wiggle, fast.edge, fast.s + 0.5, fast.d, 0);
      car.cool = 99; car.v = 14;
      for (const e of advRun(wiggle, 2, () => IDLE)) ev.push(e);
      const once = car.boostT;
      car.d = fast.d + fast.w / 2 + 0.2;   // 옆으로 벗어난다
      for (const e of advRun(wiggle, 2, () => IDLE)) ev.push(e);
      const off = car.ext.pad;
      car.d = fast.d;                       // 같은 발판으로 다시 들어온다
      for (const e of advRun(wiggle, 2, () => IDLE)) ev.push(e);
      const hits = ev.filter(e => e.type === "pad");
      const hop = advRace({ rows: false });
      const slowCar = stand(hop, fast.edge, fast.s - 0.5, fast.d, 0);
      slowCar.cool = 99; slowCar.v = 8;
      let landed = false, airOn = false;
      const hopHits = advRun(hop, 70, i => ({ steer: 0, jump: i >= 6 && i < 8 }), () => { if (slowCar.ext.air && slowCar.s > fast.s && slowCar.s < fast.end) airOn = true; if (airOn && !slowCar.ext.air && slowCar.s < fast.end) landed = true; }).filter(e => e.type === "pad");
      check("advance: 가속 발판에서 옆으로 벗어났다 같은 발판으로 다시 들어와도 한 번만 받는다", near(once, R.padBoost, 3 * DT) && off === 0 && car.ext.pad === 1 && car.s < fast.end && hits.length === 1 && car.boostT < once, { once, off, pad: car.ext.pad, hits: hits.length, boostT: car.boostT });
      check("advance: 가속 발판 위에서 뛰었다 같은 발판에 내려앉아도 한 번만 받는다", landed && hopHits.length === 1, { landed, hits: hopHits.length });
    }
    {
      // 쓰고 있던 부스터와 겹친다(시간은 더해지지 않는다)
      const race = advRace({ rows: false });
      const car = stand(race, fast.edge, fast.s - 0.5, fast.d, 0);
      car.cool = 99; car.boostT = 1; car.ext.o1 = 1;
      advRun(race, 6, () => IDLE);
      check("advance: 부스터 중에 가속 발판을 밟으면 겹치고, 시간은 더해지지 않는다(길게 남은 쪽을 따른다)",
        car.ext.pad === 1 && Adv.stackLevel(car.ext) === 2 && car.boostT <= R.padBoost + 1e-9 && car.boostT > R.padBoost - 6 * DT - 1e-9 && car.ext.o2 > 1 - 8 * DT && car.ext.o2 <= 1, { boostT: car.boostT, o: [car.ext.o1, car.ext.o2] });
    }
    {
      // 감속: 부스터를 쓰는 중에 밟아도 느리다. 벗어나면 다시 빨라진다
      const race = advRace({ rows: false });
      const car = stand(race, slow.edge, slow.s - 5, slow.d, 0);
      car.cool = 99; car.v = 14; car.boostT = 6;
      let on = 0, topOn = 0, before = 0;
      const ev = advRun(race, 130, () => IDLE, () => { if (car.ext.pad === 2) { on++; topOn = Math.max(topOn, car.v); } else if (!on) before = car.v; });
      check("advance: 감속 발판은 밟는 순간 padSlow 로 떨어지고 밟는 동안 넘지 못한다(부스터 중에도). 벗어나면 다시 빨라진다",
        on > 10 && before > R.padSlow + 4 && topOn <= R.padSlow + 1e-9 && car.ext.pad === 0 && car.boostT > 0 && car.v > R.padSlow + 3 && ev.filter(e => e.type === "pad" && e.kind === "slow").length === 1,
        { on, before, topOn, after: car.v, pad: car.ext.pad });
    }
    {
      // 뛰어넘기: 꾹 누른 점프가 발판의 처음부터 끝까지를 덮게 이륙 자리를 잡는다
      const land = Core.arc(14, "full").land;
      const race = advRace({ rows: false });
      const car = stand(race, slow.edge, slow.s - (land - slow.len) / 2, slow.d, 0);
      car.cool = 99; car.v = 14;
      let air = 0;
      const ev = advRun(race, 70, i => ({ steer: 0, jump: i < FULL }), () => { if (car.ext.air && car.s > slow.s && car.s < slow.end) air++; });
      check("advance: 발판을 뛰어넘으면 받지 않는다", land > slow.len + 0.6 && air > 5 && car.s > slow.end && !ev.some(e => e.type === "pad") && near(car.v, 14, 0.5), { land, air, s: car.s, end: slow.end, v: car.v });
    }
    {
      // 옆으로 벗어난 자리는 받지 않는다(발판의 폭 밖)
      const race = advRace({ rows: false });
      const car = stand(race, slow.edge, slow.s - 2, slow.d + slow.w / 2 + 0.4, 0);
      car.cool = 99; car.v = 14;
      const ev = advRun(race, 50, () => IDLE);
      check("advance: 발판의 폭 밖으로 지나가면 받지 않는다", car.s > slow.end && !ev.some(e => e.type === "pad") && car.v > R.padSlow + 3, { s: car.s, v: car.v });
    }
    {
      // 줄과 발판의 거리(시드 다섯)
      let worst = Infinity, rowsN = 0;
      for (let seed = 1; seed <= 5; seed++) {
        const L = Adv.layout(course, seed);
        for (const id of course.ids) for (const row of L.rows[id]) {
          rowsN++;
          for (const p of course.edges[id].pads) worst = Math.min(worst, row.end <= p.s ? p.s - row.end : row.s >= p.end ? row.s - p.end : -1);
        }
      }
      check("advance: 장애물 줄은 발판의 앞뒤 padClear 안에 놓이지 않는다(시드 다섯)", rowsN > 50 && worst >= R.padClear - 1e-9, { worst, rowsN });
    }
    {
      // 보내는 상태: 밟고 있는 발판이 실려 가고 되살아난다
      const race = advRace({ rows: false }), other = advRace({ rows: false });
      const car = stand(race, slow.edge, slow.s + 1, slow.d, 0);
      advRun(race, 2, () => IDLE);
      const fresh = other.runners[0].car;
      const restored = Adv.unpackCar(Adv.packCar(car, course), fresh, course);
      check("advance: 밟고 있는 발판은 보내는 상태에 실린다", car.ext.pad === 2 && restored && fresh.ext.pad === 2, { pad: car.ext.pad, restored, got: fresh.ext.pad });
    }
    {
      // 봇: 위 등급이 가속 발판을 더 밟고 감속 발판을 덜 밟는다(열두 판의 합)
      const sum = [[0, 0], [0, 0]];
      for (let seed = 1; seed <= 12; seed++) {
        const players = Array.from({ length: 8 }, (_, i) => ({ id: "b" + i, grade: i, assist: ABots.ASSIST[i] }));
        const race = Adv.createRace({ seed, course, line, players });
        const ctl = ABots.createController(seed, players, race);
        while (race.phase !== "finished") for (const e of race.step(ctl.inputs())) if (e.type === "pad" && (e.id === "b0" || e.id === "b7")) sum[e.id === "b0" ? 0 : 1][e.kind === "fast" ? 0 : 1]++;
      }
      // 등급끼리 견주기만 하면 봇의 발판 처리를 통째로 지워도 통과한다(주행선 차이만으로 성립한다 — 2027-01-02 리뷰). 최상위 봇의 수에 상한·하한을 둔다.
      // 잰 값(열두 판의 [가속, 감속]): 지금 최상위 [61, 1]·최하위 [15, 20], 발판 처리를 지우면 최상위 [23, 42], 감속을 비키지 않으면 [60, 35], 뛰어넘지 않으면 [59, 12]
      check("advance: 최상위 봇은 가속 발판을 밟으러 가고 감속 발판을 비키거나 뛰어넘는다(열두 판에 가속 45 이상, 감속 6 이하)", sum[0][0] >= 45 && sum[0][1] <= 6, { top: sum[0] });
      check("advance: 봇은 위 등급일수록 가속 발판을 더 밟고 감속 발판을 덜 밟는다(열두 판)", sum[0][0] > sum[1][0] * 1.5 && sum[0][1] < sum[1][1], { top: sum[0], bottom: sum[1] });
    }
    {
      // 게임의 봇은 쌓인 부스터를 하나씩 쓰고, 시험용 봇(combo)은 모았다가 이어 쓴다(2027-01-02 사용자: 모아 쓰기는 시험용 봇에만).
      // "이어 썼다" = 같은 봇이 앞서 부스터나 사탕을 쓴 지 20틱 안에 또 썼다(사탕도 받은 부스터 하나라 이어 쓰면 겹친다).
      // 게임의 봇은 사탕을 쓰는 틱에 부스터를 누르지 않고, 미끄러지려고 누른 키를 쓰기로 읽힐 만큼 짧게 떼지 않는다(2027-01-02 리뷰)
      const chained = opts => {
        let n = 0, uses = 0;
        for (let seed = 1; seed <= 3; seed++) {
          const players = Array.from({ length: 8 }, (_, i) => ({ id: "b" + i, grade: i, assist: ABots.ASSIST[i] }));
          const race = Adv.createRace({ seed, course, line, players });
          const ctl = ABots.createController(seed, players, race, opts), lastAt = {};
          while (race.phase !== "finished") for (const e of race.step(ctl.inputs())) if (e.type === "boost" || (e.type === "useItem" && e.item === "candy")) { uses++; if (lastAt[e.id] !== undefined && e.t - lastAt[e.id] <= 20) n++; lastAt[e.id] = e.t; }
        }
        return { n, uses };
      };
      const plain = chained(undefined), combo = chained({ combo: true });
      check("advance: 게임의 봇은 부스터와 사탕을 하나씩 쓰고(이어 쓴 것이 없다), 시험용 봇은 모았다가 이어 쓴다", plain.uses > 100 && plain.n === 0 && combo.n * 3 > combo.uses, { plain, combo });
    }
  }

  // 18. 재활용 모듈의 기본값은 그대로다: kart/boost.js 는 쿨타임 없이(cooldown 0) 모아 둔 부스터만 쓴다.
  {
    const KBoost = require("../kart/boost.js"), KDrive = require("../kart/drive.js");
    const car = KDrive.create({ edge: course.start });
    const none = KBoost.use(car);
    car.stored = 1;
    const one = KBoost.use(car);
    const free = KDrive.create({ edge: course.start });
    const cooled = KBoost.use(free, Object.assign({}, KBoost.TUNE, { cooldown: 5 }));
    check("kart/boost: 기본값은 쿨타임 없이 모아 둔 부스터만 쓰고, cooldown 을 주면 모은 것 없이도 쓴다",
      KBoost.TUNE.cooldown === 0 && none === false && one === true && car.cool === 0 && cooled === true && free.cool === 5, { none, one, cooled, cool: free.cool });
  }

  // 19. 참가자 화면의 부스터 단추가 방장과 같은 것을 보인다: 단추는 가진 수(stored)와 다음 것이 쌓이기까지 남은 시간((1 - charge) × 그 순위의 쌓이는 시간)을 보이므로,
  //     보내는 상태에 가진 수와 충전의 진행이 실려야 한다(kart/boost.js 의 쿨타임 칸 cool 은 이 게임에서 쓰지 않는다).
  {
    const race = advRace({});
    const car = stand(race, course.start, 10, 0, 0);
    car.stored = 3; car.ext.charge = 0.4375;
    const guest = advRace({}), other = guest.runners[0].car;
    const ok = Adv.unpackCar(Adv.packCar(car, course), other, course);
    const left = (r, c) => (1 - c.ext.charge) * r.coolFor(c);
    check("advance: 보내는 상태에 가진 부스터 수와 충전의 진행이 실려, 단추가 보이는 남은 시간이 같다",
      ok === true && other.stored === 3 && near(other.ext.charge, 0.4375, 1e-3) && near(left(guest, other), left(race, car), 0.02) && Adv.BOOST.cooldown === 0, { ok, stored: other.stored, charge: other.ext.charge, left: [left(race, car), left(guest, other)] });
  }

  // 19b. 자동 조종(kart/line.js)에 알려 주는 값(2027-01-02 리뷰): 부스터를 boostMax 개까지 들게 됐으므로 그만큼 찰 때까지 미끄러지고(memo.cap),
  //      미끄러지려고 누른 키는 "쓰기"로 읽히는 길이를 넘길 때까지 누르고 있는다(memo.minHold. 짧게 떼면 규칙이 가진 부스터를 써 버린다).
  {
    const spot = (() => {   // 미끄러질 수 있는 굽은 자리(갈림 표시가 없고 바닥이 무겁지 않은 곳)
      for (const id of course.ids) {
        const e = course.edges[id];
        for (let at = 4; at < e.length - 4; at += 2) { const h = KCourse.at(course, id, at, {}); if (Math.abs(h.k) >= Adv.DRIVE.driftMinK && h.fork < 0 && h.surface !== "heavy") return { id, s: at }; }
      }
      return null;
    })();
    const skill = KLine.skills(8)[0];   // 미끄러지기를 쓰고 부스터를 아끼는 단계(굽은 길에서는 쓰지 않으므로, 키를 누르면 미끄러지려는 것이다)
    const press = (stored, memo) => { const car = stand(advRace({ rows: false }), spot.id, spot.s, 0, 0); car.stored = stored; return KLine.control(car, line, course, skill, () => 0.5, memo, Adv.DRIVE).held; };
    const capped = !!spot && press(3, KLine.memo()), roomy = !!spot && press(3, Object.assign(KLine.memo(), { cap: 4 })), full = !!spot && press(4, Object.assign(KLine.memo(), { cap: 4 }));
    check("advance: 자동 조종은 드는 수(memo.cap)만큼 찰 때까지 미끄러진다(주지 않으면 둘에서 멈춘다)", !!spot && skill.drift && skill.hoard && capped === false && roomy === true && full === false, { spot, capped, roomy, full });
    // 미끄러지기를 곧 그만둬도(세 번째 틱부터 장애물 줄이 가깝다) 키는 minHold 틱을 채울 때까지 누르고 있는다
    const m = Object.assign(KLine.memo(), { cap: 4, minHold: 11 }), car = spot && stand(advRace({ rows: false }), spot.id, spot.s, 0, 0), heldFor = [];
    for (let i = 0; spot && i < 14; i++) { m.calm = i >= 2; heldFor.push(KLine.control(car, line, course, skill, () => 0.5, m, Adv.DRIVE).held ? 1 : 0); }
    const bots = ABots.createController(1, [{ id: "a", grade: 0 }], advRace({ rows: false })).bots;
    // 부스터를 누르는 중(세 틱)에 사탕을 쓸 차례가 와도 게임의 봇은 기다린다(같이 나가면 겹친다. 부스터가 끝난 뒤에 쓴다)
    const solo = advRace({ rows: false }), ctl = ABots.createController(1, [{ id: "a", grade: 7, assist: 0 }], solo), seen = [];
    while (solo.tick < 20) solo.step(ctl.inputs());   // 출발 부스트의 창을 지나 보낸다(창 안의 첫 누름은 쓰기가 아니라 출발 부스트가 된다)
    const lone = stand(solo, course.start, 10, 0, 0);
    lone.stored = 1; lone.ext.item = 1; ctl.bots[0].itemAt = solo.tick + 1;   // 받는 즉시 쓰는 단계: 이번 틱에 부스터를 누르기 시작하고, 다음 틱이 사탕을 쓸 차례다
    for (let i = 0; i < 12; i++) for (const e of solo.step(ctl.inputs())) if (e.type === "boost" || e.type === "useItem") seen.push(e.type);
    check("advance: 게임의 봇은 부스터를 누르는 중에 사탕을 쓰지 않는다", seen.join(",") === "boost" && lone.ext.item === 1 && Adv.stackLevel(lone.ext) === 1, { seen, item: lone.ext.item, level: Adv.stackLevel(lone.ext) });
    check("advance: 자동 조종은 미끄러지려고 누른 키를 minHold 틱을 채울 때까지 누르고 있고, 봇은 그 값을 쓰기로 읽히는 길이보다 길게 준다",
      heldFor.join("") === "11111111111000" && bots[0].memo.cap === Adv.BOOST.max && (bots[0].memo.minHold - 1) * DT > Adv.BOOST.tap, { heldFor: heldFor.join(""), cap: bots[0].memo.cap, minHold: bots[0].memo.minHold });
  }

  // 20. 토끼끼리의 충돌(2027-01-02 사용자: "카트 모드도 충돌 자체는 할 수 있게"): 앞뒤로 가깝고 옆으로 겹친 둘은 서로 옆으로 밀려난다(kart/bump.js).
  //     앞으로 가는 속도는 잃지 않고, 밀려서는 길 가장자리로 들어가지 않는다. 밀림은 그 틱을 돌리기 전의 자리로 정하므로
  //     늦은 입력을 되돌릴 때도, 참가자가 받은 상태를 이어 계산할 때도 같은 셈을 한다.
  {
    const KBump = require("../kart/bump.js");
    const W = 9.6, NARROW = 3;
    // 곧은 길 둘을 이은 시험용 코스: 난간이 있는 넓은 길(a) 뒤에 난간이 없는 좁은 길(z). 줄·발판이 없어 부딪힘만 본다
    const flat = KCourse.build({ start: "a", edges: { a: { segs: [{ len: 300, w: W }], to: "z" }, z: { segs: [{ len: 300, w: NARROW, rail: false }], to: null } } });
    const flatLine = KLine.solve(flat), V = Adv.DRIVE.cruise, B = Adv.BUMP, ids = ["a", "b"];
    const duo = (options, order) => {
      const r = Adv.createRace(Object.assign({ seed: 5, course: flat, line: flatLine, rows: false, players: (order || ids).map(id => ({ id, assist: 0 })) }, options));
      while (r.phase !== "racing") r.step({});
      return r;
    };
    const carOf = (r, id) => r.byId.get(id).car;
    const put = (r, id, edge, s, d) => { const c = carOf(r, id); c.edge = edge; c.s = s; c.d = d; c.v = V; c.theta = 0; return c; };
    const run = (r, n, inputs) => { const ev = []; for (let i = 0; i < n; i++) for (const e of r.step(inputs ? inputs(i) : {})) ev.push(e); return ev; };
    const r4 = v => Math.round(v * 1e4) / 1e4;

    // 나란히 겹친 둘: 반씩 밀려 bumpWide 만큼 벌어진다. 앞으로 간 거리와 속도는 부딪히지 않는 경기와 같다. 둘 다 서로를 알림으로 받는다
    {
      const on = duo(), off = duo({ bump: false });
      for (const r of [on, off]) { put(r, "a", "a", 20, -0.1); put(r, "b", "a", 20, 0.1); }
      const ev = run(on, 40).filter(e => e.type === "shoulder");
      run(off, 40);
      const a = carOf(on, "a"), b = carOf(on, "b"), a0 = carOf(off, "a"), b0 = carOf(off, "b");
      check("advance: 나란히 겹친 두 토끼는 서로 반씩 옆으로 밀려 벌어지고, 부딪히지 않는 경기에서는 겹친 채 간다",
        near(b.d - a.d, B.wide, 1e-9) && near(a.d + b.d, 0, 1e-9) && near(b0.d - a0.d, 0.2, 1e-9), { on: [a.d, b.d], off: [a0.d, b0.d] });
      check("advance: 부딪혀도 앞으로 가는 속도는 잃지 않는다(나아간 거리와 속도가 부딪히지 않는 경기와 같다)",
        a.s === a0.s && b.s === b0.s && a.v === a0.v && b.v === b0.v && a.s > 28, { s: [a.s, a0.s], v: [a.v, a0.v] });
      check("advance: 부딪힌 둘은 서로를 알림으로 받고, bumpWait 안에는 다시 알리지 않는다",
        ev.length === 2 && ev.some(e => e.id === "a" && e.by === "b" && e.side === -1) && ev.some(e => e.id === "b" && e.by === "a" && e.side === 1), ev);
      // 간격이 지난 뒤 다시 겹치면 다시 알린다. 살짝 스친 것(한 틱에 bumpFeel 미만으로 밀린 것)은 밀리기는 해도 알리지 않는다
      put(on, "a", "a", 60, -0.1); put(on, "b", "a", 60, 0.1);
      const again = run(on, 5).filter(e => e.type === "shoulder").length;
      const graze = duo();
      put(graze, "a", "a", 20, -(B.wide / 2 - 0.01)); put(graze, "b", "a", 20, B.wide / 2 - 0.01);   // 2cm 겹친다(한 틱에 1cm 씩 밀린다)
      const soft = run(graze, 30).filter(e => e.type === "shoulder").length, grazed = carOf(graze, "b").d - carOf(graze, "a").d;
      check("advance: 간격이 지난 뒤 다시 부딪히면 다시 알리고, 살짝 스친 것은 밀리기만 하고 알리지 않는다", again === 2 && soft === 0 && near(grazed, B.wide, 1e-6), { again, soft, grazed });
    }

    // 앞선 쪽이 덜 밀린다: 0.6m 앞선 a 와 뒤의 b 가 나눠 갖는 몫은 (0.5 - lead·0.6/long) : (0.5 + lead·0.6/long)
    {
      const r = duo();
      put(r, "a", "a", 20.6, -0.1); put(r, "b", "a", 20, 0.1);
      run(r, 80);
      const da = Math.abs(carOf(r, "a").d + 0.1), db = Math.abs(carOf(r, "b").d - 0.1), back = 0.5 + B.lead * 0.6 / B.long;
      check("advance: 앞선 토끼가 덜 밀린다(뒤에서 비집고 들어온 쪽이 더 비킨다)",
        da > 0.05 && db > da && near(da / db, (1 - back) / back, 1e-6) && near(da + db, B.wide - 0.2, 1e-6), { da, db, want: (1 - back) / back });
    }

    // 가장자리: 보호 선에 붙은 토끼는 더 밀려 들어가지 않고, 그 몫까지 민 쪽이 밀려난다. 난간이 있는 길과 없는 길 모두
    {
      const edgeCase = (edge, width) => {
        const r = duo(), lim = width / 2 - B.guard, cap = B.rate * B.dt;
        put(r, "a", edge, 20, lim - 0.3); put(r, "b", edge, 20, lim);
        const ev = run(r, 3), early = carOf(r, "a").d;   // 상대가 막혀 있어 민 쪽이 제 몫(반)이 아니라 전부를 받는다: 한 틱에 상한만큼씩 물러난다
        for (const e of run(r, 37)) ev.push(e);
        const a = carOf(r, "a"), b = carOf(r, "b");
        return { ok: near(early, lim - 0.3 - 3 * cap, 1e-9) && near(b.d, lim, 1e-9) && near(a.d, lim - B.wide, 1e-9) && !b.scraping && b.v === V && b.falls === 0 && !ev.some(e => e.type === "fall"), early, a: a.d, b: b.d, lim };
      };
      const railed = edgeCase("a", W), open = edgeCase("z", NARROW);
      check("advance: 가장자리에 붙은 토끼는 밀려 들어가지 않고 민 쪽이 밀려난다(밀려서는 난간을 긁지 않는다)", railed.ok, railed);
      check("advance: 난간 없는 길에서도 밀려서는 떨어지지 않는다", open.ok, open);
      // 제 조향으로 이미 보호 선을 넘어 가장자리 쪽에 들어가 있는 토끼: 밀려서 더 들어가지도, 거꾸로 끌려 나오지도 않는다(민 쪽이 다 받는다)
      const deep = (() => {
        const r = duo(), lim = W / 2 - B.guard;
        put(r, "a", "a", 20, lim - 0.2); put(r, "b", "a", 20, lim + 0.1);
        run(r, 40);
        return { a: carOf(r, "a").d, b: carOf(r, "b").d, ok: near(carOf(r, "b").d, lim + 0.1, 1e-9) && near(carOf(r, "a").d, lim + 0.1 - B.wide, 1e-9) };
      })();
      check("advance: 이미 가장자리 쪽에 들어가 있는 토끼는 밀려서 더 들어가지도, 끌려 나오지도 않는다", deep.ok, deep);
    }

    // 명단의 차례: 밀림을 그 틱을 돌리기 전의 자리로 정하므로, 같은 자리의 두 토끼는 명단의 앞뒤가 바뀌어도 같은 밀림을 받는다
    {
      const x = duo(null, ["a", "b"]), y = duo(null, ["b", "a"]);
      for (const r of [x, y]) { put(r, "a", "a", 20.3, -0.1); put(r, "b", "a", 20, 0.15); }
      run(x, 30); run(y, 30);
      const same = id => near(carOf(x, id).d, carOf(y, id).d, 1e-12) && carOf(x, id).s === carOf(y, id).s;
      check("advance: 명단의 차례를 바꿔도 같은 밀림을 받는다(그 틱을 돌리기 전의 자리로 정한다)", same("a") && same("b") && carOf(x, "a").d < -0.15, { x: [carOf(x, "a").d, carOf(x, "b").d], y: [carOf(y, "a").d, carOf(y, "b").d] });
    }

    // 지나쳐 가는 토끼: 로켓으로 나는 토끼, 떨어져 복귀를 기다리는 토끼, 결승한 토끼와는 부딪히지 않는다
    {
      const through = mark => { const r = duo(); put(r, "a", "a", 20, -0.1); mark(put(r, "b", "a", 20, 0.1)); run(r, 20); return near(carOf(r, "a").d, -0.1, 1e-9); };
      const seen = {
        rocket: through(b => { b.ext.rocketT = 90; }), fallen: through(b => { b.fallT = 1; }), done: through(b => { b.done = true; b.finishT = 1; }),
        landing: through(b => { b.ext.glide = true; b.ext.air = true; b.ext.y = 6; b.ext.vy = 0; }),   // 로켓이 끝나고 내려앉는 중(20틱 안에는 땅에 닿지 않는다)
        stalled: through(b => { b.stall = 1; })                                                          // 출발을 놓쳐 멈춰 있다
      };
      check("advance: 로켓으로 나는(내려앉는) 토끼·떨어진 토끼·결승한 토끼·출발을 놓쳐 멈춘 토끼와는 부딪히지 않는다", seen.rocket && seen.fallen && seen.done && seen.landing && seen.stalled, seen);
      // 몸은 기둥으로 본다: 뛰어오른 토끼도 옆의 토끼와 서로 밀린다(높이는 따지지 않는다)
      const jumped = !through(b => { b.ext.air = true; b.ext.y = 1.5; b.ext.vy = 2; b.ext.cut = true; b.ext.airV = V; });
      check("advance: 뛰어오른 토끼도 옆의 토끼와 서로 밀린다(높이는 따지지 않는다)", jumped, { jumped });
    }

    // 모듈: 이어진 두 조각(앞 조각의 끝과 다음 조각의 처음)의 차끼리는 부딪히고, 갈라진 두 길의 차끼리는 부딪히지 않는다. 한쪽으로 여럿에게 밀려도 한 틱의 상한을 넘지 않는다
    {
      const e = course.edges, R = {}, p = (edge, s, d) => ({ edge, s, d, done: false, fallT: 0, stall: 0 });
      const tail = p("l1", e.l1.length - 0.3, 0), head = p("b", 0.3, e.l1.join + 0.2);            // l1 의 끝 → b 의 처음(합쳐지며 옆 자리가 join 만큼 옮겨진다)
      const stem = p("a", e.a.length - 0.3, e.a.forkAt[0]), twig = p("l1", 0.3, 0.2);              // a 의 끝(왼쪽 갈래의 가운데) → l1 의 처음
      const fwd = KBump.relate(course, tail, head, R) && [R.along, R.side], rev = KBump.relate(course, head, tail, R) && [R.along, R.side];
      const fork = KBump.relate(course, stem, twig, R) && [R.along, R.side];
      const joined = !!fwd && !!rev && !!fork && near(fwd[0], 0.6, 1e-9) && near(fwd[1], 0.2, 1e-9) && near(rev[0], -0.6, 1e-9) && near(rev[1], -0.2, 1e-9) && near(fork[0], 0.6, 1e-9) && near(fork[1], 0.2, 1e-9)
        && KBump.shove(tail, [head], course) < 0 && KBump.shove(head, [tail], course) > 0;
      const apart = !KBump.relate(course, p("l1", 10, 0), p("s1", 10, 0), R) && !KBump.relate(course, tail, p("s1", e.s1.length - 0.3, 0), R)
        && KBump.shove(p("l1", 10, 0), [p("s1", 10, 0.1)], course) === 0;
      check("kart/bump: 이어진 두 조각의 차끼리는 다음 조각의 자리로 옮겨 재고(앞에서 보나 뒤에서 보나 부호만 다르다), 갈라진 두 길의 차끼리는 부딪히지 않는다", joined && apart, { fwd, rev, fork, apart });
      // 살짝 겹친 둘(상한에 닿지 않는 밀림): 나란하면 겹친 만큼의 반, 상대가 0.6m 앞이면 세기는 (1 - 0.6/long)배이고 뒤쪽인 이쪽의 몫은 (0.5 + lead·0.6/long)이다. long 넘게 떨어지면 밀리지 않는다
      const T = KBump.TUNE, abreast = KBump.shove(p("b", 20, 0), [p("b", 20, 0.75)], course), behind = KBump.shove(p("b", 20, 0), [p("b", 20.6, 0.75)], course), far = KBump.shove(p("b", 20, 0), [p("b", 20 + T.long + 0.01, 0.75)], course);
      check("kart/bump: 앞뒤로 멀수록 약하게 밀리고(long 에서 0), 뒤쪽 차가 더 많은 몫을 받는다",
        near(abreast, -(T.wide - 0.75) / 2, 1e-12) && near(behind / abreast, (1 - 0.6 / T.long) * (0.5 + T.lead * 0.6 / T.long) / 0.5, 1e-9) && far === 0, { abreast, behind, far });
      const lineup = [KBump.shove(p("b", 20, 0), [p("b", 20.5, 0)], course), KBump.shove(p("b", 20.5, 0), [p("b", 20, 0)], course), KBump.shove(p("b", 20, 0), [p("b", 20, 0)], course)];
      check("kart/bump: 옆 자리가 꼭 같으면 뒤쪽이 왼쪽으로, 앞쪽이 오른쪽으로 비키고(같은 선을 따라 붙은 둘이 갈라진다), 앞뒤까지 같으면 밀지 않는다", lineup[0] < 0 && lineup[1] > 0 && lineup[2] === 0, lineup);
      // 갈림 예고 구간의 쐐기: 쐐기에 붙은 차는 가운데 쪽으로 밀려날 자리가 없다. 그 몫까지 민 쪽이 받는다(난간 쪽과 같다)
      const zone = e.a.length - 1.5, wedgeAt = KCourse.at(course, "a", zone).wedge, pinned = p("a", zone, wedgeAt), pusher = p("a", zone, wedgeAt + 0.3);
      check("kart/bump: 갈림 쐐기에 붙은 차는 가운데 쪽으로 밀리지 않고, 그 몫까지 민 쪽이 받는다",
        wedgeAt > 1 && KBump.shove(pinned, [pusher], course) === 0 && near(KBump.shove(pusher, [pinned], course), KBump.TUNE.rate * KBump.TUNE.dt, 1e-12), { wedgeAt, pinned: KBump.shove(pinned, [pusher], course), pusher: KBump.shove(pusher, [pinned], course) });
      const down = Object.assign(p("b", 20, 0.1), { fallT: 1 }), held = Object.assign(p("b", 20, 0.1), { stall: 0.5 }), over = Object.assign(p("b", 20, 0.1), { done: true });
      check("kart/bump: 기본으로는 달리고 있는 차끼리만 부딪힌다(떨어진 차·출발을 놓쳐 멈춘 차·결승한 차는 밀지도 밀리지도 않는다)",
        [down, held, over].every(o => KBump.shove(p("b", 20, 0), [o], course) === 0 && KBump.shove(o, [p("b", 20, 0)], course) === 0) && KBump.shove(p("b", 20, 0), [p("b", 20, 0.1)], course) < 0, null);
      const crowd = [p("b", 20, 0.1), p("b", 20.1, 0.2), p("b", 19.9, 0.3)], cap = KBump.TUNE.rate * KBump.TUNE.dt, hit = {};
      const pushed = KBump.shove(p("b", 20, 0), crowd, course, null, null, hit);
      check("kart/bump: 한쪽으로 여럿에게 밀려도 한 틱에 rate·dt 를 넘지 않고, 가장 세게 민 차를 알려 준다", near(pushed, -cap, 1e-12) && hit.by === crowd[0] && hit.push === pushed, { pushed, cap });
    }

    // 늦은 입력: 되돌려 다시 계산할 때도 그 틱의 다른 토끼 자리로 밀림을 정한다. 느린 b 를 a 가 스쳐 지나가는 동안(두 토끼의 앞뒤 거리가 틱마다 달라진다)
    // 같은 입력이 6틱 늦게 다시 닿아 거듭 되돌려도 a 의 자리가 그대로다("지금"의 자리로 재면 어긋난다)
    const pass = options => {
      const r = duo(Object.assign({ history: true }, options));
      put(r, "a", "a", 20, -0.25);
      const b = put(r, "b", "a", 20 + 1 + (V - Adv.RULES.stumbleSpeed) * 20 / HZ, 0.25);   // 20틱 뒤에 a 가 1m 뒤까지 따라붙는다
      b.v = Adv.RULES.stumbleSpeed; b.ext.stumbleT = 400;
      return r;
    };
    {
      const plain = pass(), late = pass(), LAG = 6;
      let worst = 0, other = 0;
      for (let t = 0; t < 50; t++) {
        plain.step({});
        if (t >= LAG) late.applyLate("a", late.tick - LAG, {});
        late.step({});
        worst = Math.max(worst, Math.abs(carOf(plain, "a").d - carOf(late, "a").d), Math.abs(carOf(plain, "a").s - carOf(late, "a").s));
        other = Math.max(other, Math.abs(carOf(plain, "b").d - carOf(late, "b").d));
      }
      const moved = Math.abs(carOf(plain, "a").d + 0.25);
      check("advance: 늦은 입력을 되돌려 다시 계산할 때도 그 틱의 다른 토끼 자리로 밀림을 정한다(같은 입력이 늦게 다시 닿아도 자리가 그대로다)",
        moved > 0.1 && worst < 1e-9 && other < 1e-9 && carOf(plain, "a").s > carOf(plain, "b").s, { moved: r4(moved), worst, other });
    }

    // 부딪힌 채로 조향이 늦게 닿으면: 앞으로 간 거리와 속도는 제때 계산한 것과 같고 옆 자리만 조금 다르다(다른 토끼가 그동안 받은 밀림은 그대로 남는다)
    {
      const LAG = 6, N = 70, steerAt = t => ({ steer: t >= 10 && t < 40 ? -1 : 0 });
      const mk = () => { const r = duo({ history: true }); put(r, "a", "a", 20, -0.45); put(r, "b", "a", 20, 0.45); return r; };
      const plain = mk(), late = mk(), t0 = late.tick;
      for (let t = 0; t < N; t++) {
        plain.step({ b: steerAt(t) });
        if (t >= LAG) late.applyLate("b", t0 + t - LAG, steerAt(t - LAG));
        late.step({});
      }
      for (let k = N - LAG; k < N; k++) late.applyLate("b", t0 + k, steerAt(k));
      const diff = (id, key) => Math.abs(carOf(plain, id)[key] - carOf(late, id)[key]);
      const shoved = -0.45 - carOf(plain, "a").d, side = Math.max(diff("a", "d"), diff("b", "d"));
      check("advance: 부딪힌 채로 입력이 늦게 닿아도 앞으로 간 거리와 속도는 제때 계산한 것과 같고, 옆 자리만 조금 다르다",
        shoved > 0.3 && diff("a", "s") < 1e-9 && diff("b", "s") < 1e-9 && diff("a", "v") < 1e-9 && diff("b", "v") < 1e-9 && side < 0.2
        && carOf(late, "b").d - carOf(late, "a").d > B.wide - 0.05, { shoved: r4(shoved), side: r4(side), gap: r4(carOf(late, "b").d - carOf(late, "a").d) });
    }

    // 참가자 쪽: 받은 상태를 지금 틱까지 이어 계산할 때도 같은 틱의 자리끼리 부딪힘을 잰다. 내 토끼를 받지 않을 때는 내 토끼의 그 틱 자리(보관분)와 견준다
    {
      const host = pass(), guest = pass();
      let snap = null;
      for (let t = 0; t < 30; t++) { if (t === 24) snap = host.netState(); host.step({}); guest.step({}); }
      const close = id => near(carOf(guest, id).d, carOf(host, id).d, 1e-3) && near(carOf(guest, id).s, carOf(host, id).s, 1e-3) && carOf(guest, id).edge === carOf(host, id).edge;
      const touching = Math.abs(carOf(host, "a").d + 0.25) > 0.05 && Math.abs(carOf(host, "a").s - carOf(host, "b").s) < B.long;
      carOf(guest, "a").d -= 0.7;                       // 남의 토끼(a)만 어긋나게 해 놓고, 내 토끼(b)는 지킨 채 6틱 전의 상태를 받는다
      guest.adopt(snap, "b", true, () => ({}));
      const kept = close("a");
      carOf(guest, "a").d -= 0.7; carOf(guest, "b").d += 0.5;   // 둘 다 어긋나게 해 놓고 둘 다 받는다
      guest.adopt(snap, "b", false, () => ({}));
      const both = close("a") && close("b");
      check("advance: 참가자가 받은 상태를 이어 계산할 때도 같은 틱의 자리끼리 부딪힘을 잰다(내 토끼를 받지 않으면 내 토끼의 그 틱 자리와 견준다)",
        touching && kept && both, { touching, kept, both, a: [r4(carOf(guest, "a").d), r4(carOf(host, "a").d)] });
      // 보관 길이: 받은 상태가 24틱 뒤처져 있어도(이어 계산하는 한도 adoptMax 안이다) 내 토끼의 그 틱 자리가 남아 있어야 한다.
      // 남아 있지 않은 틱을 지금 자리로 대신하면 남의 토끼가 몇 m 앞의 나에게 밀린다(2027-01-02 리뷰)
      const h3 = pass(), g3 = pass();
      let old = null;
      for (let t = 0; t < 40; t++) { if (t === 16) old = h3.netState(); h3.step({}); g3.step({}); }
      carOf(g3, "a").d -= 0.7;
      g3.adopt(old, "b", true, () => ({}));
      const lagged = near(carOf(g3, "a").d, carOf(h3, "a").d, 1e-3) && near(carOf(g3, "a").s, carOf(h3, "a").s, 1e-3);
      check("advance: 받은 상태가 24틱 뒤처져 있어도 내 토끼의 그 틱 자리와 견준다(보관 길이가 이어 계산하는 한도를 덮는다)",
        lagged && 24 <= Adv.RULES.adoptMax && Math.abs(carOf(h3, "a").d + 0.25) > 0.1, { lagged, a: [r4(carOf(g3, "a").d), r4(carOf(h3, "a").d)] });
    }

    // 끈 경기(bump: false): 늦은 입력을 되돌릴 때도, 참가자가 받은 상태를 이어 계산할 때도 밀리지 않는다
    {
      const mk = () => { const r = duo({ bump: false, history: true }); put(r, "a", "a", 20, -0.1); put(r, "b", "a", 20, 0.1); return r; };
      const host = mk(), guest = mk(), gap = r => carOf(r, "b").d - carOf(r, "a").d;
      let snap = null;
      for (let t = 0; t < 12; t++) { if (t === 6) snap = host.netState(); if (t >= 6) host.applyLate("a", host.tick - 6, {}); host.step({}); guest.step({}); }
      guest.adopt(snap, "b", false, () => ({}));
      check("advance: 끈 경기에서는 늦은 입력을 되돌릴 때도, 받은 상태를 이어 계산할 때도 밀리지 않는다", near(gap(host), 0.2, 1e-9) && near(gap(guest), 0.2, 1e-3), { host: gap(host), guest: gap(guest) });
    }

    // 알림의 간격(hitT)은 보내는 상태에 싣지 않는다(칸 수가 그대로다): 받은 쪽은 제 값을 그대로 둔다
    {
      const r = duo(), src = carOf(r, "a"), dst = carOf(duo(), "a");
      src.ext.hitT = 7; dst.ext.hitT = 3;
      const took = Adv.unpackCar(Adv.packCar(src, flat), dst, flat);
      check("advance: 부딪힘 알림의 간격은 보내는 상태에 싣지 않는다", took && dst.ext.hitT === 3, { took, hitT: dst.ext.hitT });
    }
  }

  // 13. 봇 여덟이 시드 1~10 에서 모두 결승에 들어온다.
  {
    const unfinished = [];
    for (let seed = 1; seed <= 10; seed++) {
      const players = Array.from({ length: 8 }, (_, i) => ({ id: "b" + i, assist: ABots.ASSIST[i] }));
      const race = Adv.createRace({ seed, course, line, players });
      const ctl = ABots.createController(seed, players, race);
      for (let i = 0; i < 20000 && race.phase !== "finished"; i++) race.step(ctl.inputs());
      if (!race.runners.every(r => r.car.done)) unfinished.push({ seed, done: race.runners.filter(r => r.car.done).length });
    }
    check("advance: 봇 여덟이 시드 1~10 에서 모두 결승에 들어온다", unfinished.length === 0, unfinished.slice(0, 3));
  }
}

console.log("규칙 검사: 통과 " + passed + "건, 실패 " + failures.length + "건");
for (const f of failures) console.log("  실패: " + f);
process.exit(failures.length ? 1 : 0);

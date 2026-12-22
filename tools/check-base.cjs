"use strict";
// 기반 층(base/sim.js)과 물리 층(base/physics.js) 검사. 게임 규칙 없이 이 둘만 본다.
// 실행: node tools/check-base.cjs
const Base = require("../base/sim.js");
const Phys = require("../base/physics.js");

let passed = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) { passed++; return; }
  failures.push(name + (detail === undefined ? "" : " → " + JSON.stringify(detail)));
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const throws = fn => { try { fn(); return false; } catch (e) { return true; } };

// ── 시계 ──
{
  const c = Base.clock(60);
  check("시계: 60Hz 의 한 틱은 1/60초", c.HZ === 60 && c.DT === 1 / 60);
  check("시계: 초를 가장 가까운 틱으로 바꾼다", c.ticks(1) === 60 && c.ticks(0.25) === 15 && c.ticks(0.8) === 48 && c.ticks(0) === 0);
  check("시계: 잘못된 주파수는 거부한다", throws(() => Base.clock(0)) && throws(() => Base.clock(59.5)));
}

// ── 난수 ──
{
  const a = Base.random(123), b = Base.random(123), c = Base.random(124);
  const xs = Array.from({ length: 2000 }, () => a());
  const ys = Array.from({ length: 2000 }, () => b());
  const zs = Array.from({ length: 2000 }, () => c());
  check("난수: 같은 시드면 같은 수열", xs.join() === ys.join());
  check("난수: 시드가 다르면 다른 수열", xs.join() !== zs.join());
  check("난수: 0 이상 1 미만", xs.every(x => x >= 0 && x < 1));
  const mean = xs.reduce((p, q) => p + q, 0) / xs.length;
  check("난수: 평균이 0.5 근처", near(mean, 0.5, 0.03), mean);
  const buckets = Array(10).fill(0);
  for (const x of xs) buckets[Math.floor(x * 10)]++;
  check("난수: 열 칸에 고르게 퍼진다", buckets.every(n => n > 150 && n < 250), buckets);
  // 기준값: 구현이 바뀌면(다른 기기와 결과가 달라지면) 바로 드러나게 한다.
  const fixed = Base.random(1);
  check("난수: 시드 1의 처음 세 값이 고정돼 있다", [fixed(), fixed(), fixed()].map(x => Math.floor(x * 1e9)).join() === "627073940,2735721,527447039", (() => { const f = Base.random(1); return [f(), f(), f()].map(x => Math.floor(x * 1e9)); })());
}

// ── 해시 ──
{
  // 기준값: 해시의 매직 상수·섞는 순서가 바뀌면(다른 기기와 결과가 달라지면) 바로 드러나게 한다. 위의 난수 절은 이미 고정돼 있었는데 해시만 빠져 있었다(라운드 15 T1:
  // 0x85ebca6b → 0xc2b2ae35 로 바꿔도 아래 성질 검사 네 개는 전부 통과했고, 같은 시드의 경기 결과는 7/7 달라졌다). 입력 7개의 값을 현재 출력으로 못박는다.
  const GOLDEN_HASH = [[1, 0, 0, 1396251726], [7, 3, 100, 1309205513], [42, 1, 2, 3970376193], [9, 2, 62, 1046482209], [123456, 7, 999, 4244658445], [0, 0, 1, 2626060049], [4294967295, 5, 12345, 3074216207]];
  check("해시: 대표 입력 7개의 값이 고정돼 있다", GOLDEN_HASH.every(([seed, x, y, want]) => Base.hash(seed, x, y) === want), GOLDEN_HASH.map(([seed, x, y]) => Base.hash(seed, x, y)));
  check("해시: 같은 입력이면 같은 값", Base.hash(7, 3, 100) === Base.hash(7, 3, 100));
  check("해시: 32비트 부호 없는 정수", [0, 1, 2, 3].every(i => Number.isInteger(Base.hash(9, i, i * 31)) && Base.hash(9, i, i * 31) >= 0 && Base.hash(9, i, i * 31) < 2 ** 32));
  const seen = new Set();
  for (let a = 0; a < 8; a++) for (let b = 0; b < 500; b++) seen.add(Base.hash(42, a, b));
  check("해시: 입력이 다르면 거의 겹치지 않는다", seen.size >= 3990, seen.size);
  const mod = Array(7).fill(0);
  for (let b = 0; b < 7000; b++) mod[Base.hash(42, 1, b) % 7]++;
  check("해시: 나머지가 고르게 나온다", mod.every(n => n > 850 && n < 1150), mod);
}

// ── 가중 뽑기와 섞기 ──
{
  const rng = Base.random(5);
  const tally = [0, 0, 0, 0];
  for (let i = 0; i < 20000; i++) tally[Base.pickWeighted([50, 30, 0, 20], rng())]++;
  check("가중 뽑기: 가중치 비율대로 나온다", near(tally[0] / 20000, 0.5, 0.02) && near(tally[1] / 20000, 0.3, 0.02) && near(tally[3] / 20000, 0.2, 0.02), tally);
  check("가중 뽑기: 가중치 0은 나오지 않는다", tally[2] === 0);
  check("가중 뽑기: 경계값", Base.pickWeighted([1, 1], 0) === 0 && Base.pickWeighted([1, 1], 0.999999) === 1 && Base.pickWeighted([3, 0, 0], 0.999999) === 0 && Base.pickWeighted([5], 0.5) === 0);
  const list = Base.shuffle([1, 2, 3, 4, 5, 6, 7, 8], Base.random(3));
  const again = Base.shuffle([1, 2, 3, 4, 5, 6, 7, 8], Base.random(3));
  check("섞기: 원소는 그대로이고 같은 시드면 같은 순서", list.slice().sort().join() === "1,2,3,4,5,6,7,8" && list.join() === again.join() && list.join() !== "1,2,3,4,5,6,7,8", list);
}

// ── 기록과 사건 비교 ──
{
  const h = Base.createHistory(["a", "b"], 3);
  for (let t = 0; t < 5; t++) h.push("a", { tick: t, state: { s: t }, input: {}, ctx: null });
  check("기록: 정해진 칸 수만 남긴다", h.frames("a").map(f => f.tick).join() === "2,3,4" && h.frames("b").length === 0);
  check("기록: 틱으로 찾는다", h.indexOf("a", 3) === 1 && h.indexOf("a", 0) === -1 && h.indexOf("없음", 3) === -1);
  h.log("a", [{ type: "x", tick: 1 }, { type: "y", tick: 4 }], 0);
  h.log("a", [{ type: "z", tick: 6 }], 3);
  check("기록: 오래된 사건은 버린다", h.events("a").map(e => e.type).join() === "y,z");
  h.setEvents("a", []);
  check("기록: 사건 목록을 바꿔 넣는다", h.events("a").length === 0);

  const old = [{ type: "jump", tick: 5 }, { type: "clear", tick: 9, ref: "o1" }, { type: "stumble", tick: 12, ref: "o2" }];
  const fresh = [{ type: "jump", tick: 6 }, { type: "clear", tick: 9, ref: "o1" }, { type: "clear", tick: 13, ref: "o2" }];
  const out = Base.diffEvents(old, fresh, "a", 20);
  check("사건 비교: 사라진 것은 취소, 새로 생긴 것만 내보낸다",
    out.length === 3 && out[0].type === "retract" && out[0].of === "stumble" && out[0].ref === "o2" && out[0].tick === 20 && out[0].id === "a" &&
    out[1].type === "jump" && out[1].tick === 6 && out[2].type === "clear" && out[2].ref === "o2", out);
  check("사건 비교: 같으면 아무것도 내보내지 않는다", Base.diffEvents(old, old, "a", 20).length === 0);
}

// ── 물체와 속도 ──
const DT = 1 / 60;
{
  const b = Phys.createBody({ s: 5, lane: 2 });
  check("물체: 기본값 위에 준 값이 얹힌다", b.s === 5 && b.lane === 2 && b.y === 0 && b.v === 0 && b.push === 0 && b.grounded === true && b.height === 1);
  const copy = Object.assign({}, b);
  copy.s = 9;
  check("물체: 평범한 객체라 복사해 둘 수 있다", b.s === 5 && copy.s === 9);

  check("approach: 넘어가지 않는다", Phys.approach(0, 10, 3) === 3 && Phys.approach(9, 10, 3) === 10 && Phys.approach(10, 0, 4) === 6 && Phys.approach(1, 0, 4) === 0 && Phys.approach(5, 5, 1) === 5);

  const d = Phys.createBody();
  for (let i = 0; i < 60; i++) Phys.drive(d, 8, 6, DT);
  check("drive: 가속도만큼 오른다(1초에 6m/s)", near(d.v, 6, 1e-9), d.v);
  for (let i = 0; i < 60; i++) Phys.drive(d, 8, 6, DT);
  check("drive: 목표 속도에서 멈춘다", d.v === 8);
  const slippy = Phys.createBody({ v: 10 });
  for (let i = 0; i < 60; i++) Phys.drive(slippy, 0, 6, DT, 0.1);
  check("drive: 미끄러우면 속도가 덜 바뀐다", near(slippy.v, 9.4, 1e-9), slippy.v);
  const ice = Phys.createBody({ v: 10 });
  Phys.drive(ice, 0, 6, DT, 0);
  check("drive: 완전히 미끄러우면 속도가 그대로", ice.v === 10);
}

// ── 수직 운동과 도약 궤적 ──
{
  const b = Phys.createBody();
  Phys.launch(b, 10.9);
  check("launch: 땅에서 떨어지고 수직 속도가 생긴다", b.grounded === false && b.vy === 10.9);
  let top = 0, n = 0, landed = false;
  while (!landed && n < 600) { landed = Phys.fall(b, 30, DT); top = Math.max(top, b.y); n++; }
  check("fall: 착지하면 바닥에 붙는다", landed && b.y === 0 && b.vy === 0 && b.grounded === true);
  // 등가속도 식: 최고 높이 v²/2g, 체공 2v/g. 틱 단위 적분이라 한 틱만큼의 오차는 허용한다.
  check("fall: 최고 높이가 v²/2g 와 맞는다", near(top, 10.9 * 10.9 / 60, 0.1), top);
  check("fall: 체공 시간이 2v/g 와 맞는다", near(n * DT, 2 * 10.9 / 30, 2 * DT), n * DT);

  const arc = Phys.ballistic({ jumpSpeed: 10.9, gravity: 30, dt: DT });
  check("ballistic: 실제 적분과 같은 궤적", arc.n === n && near(arc.top, top, 1e-12) && arc.ys[0] === 0 && arc.ys[arc.n] === 0, { n: arc.n, top: arc.top });
  const short = Phys.ballistic({ jumpSpeed: 10.9, cutTick: 4, cutSpeed: 5.5, gravity: 30, dt: DT });
  check("ballistic: 일찍 깎으면 낮고 짧다", short.top < arc.top * 0.6 && short.n < arc.n, { top: short.top, n: short.n });
  const floaty = Phys.ballistic({ jumpSpeed: 10.9, gravity: 14, dt: DT });
  check("ballistic: 중력이 약하면 높고 길다", floaty.top > arc.top * 1.8 && floaty.n > arc.n * 1.8);

  const high = Phys.createBody({ y: 3, grounded: false });
  let k = 0;
  while (!Phys.fall(high, 30, DT, 1) && k < 600) k++;
  check("fall: 바닥 높이를 줄 수 있다", high.y === 1 && high.grounded);
}

// ── 전진과 밀림 ──
{
  const b = Phys.createBody();
  const moved = Phys.advance(b, 9, DT);
  check("advance: 속도 × 시간만큼 간다", near(b.s, 0.15, 1e-12) && moved === b.s);

  const p = Phys.createBody({ s: 100 });
  Phys.impulse(p, -6);
  let ticks = 0, lowest = p.s;
  while (p.push !== 0 && ticks < 600) { Phys.advance(p, 0, DT, 12); lowest = Math.min(lowest, p.s); ticks++; }
  // 등감속 식: 거리 v²/2a = 1.5m, 시간 v/a = 0.5초.
  check("밀림: 뒤로 밀린 거리가 v²/2a 와 맞는다", near(100 - p.s, 1.5, 0.06), 100 - p.s);
  check("밀림: v/a 초 뒤에 멈춘다", ticks === 30 && p.push === 0, ticks);
  const q = Phys.createBody({ s: 100 });
  Phys.impulse(q, -6); Phys.impulse(q, -6);
  check("밀림: 겹치면 더해진다", q.push === -12);
  const f = Phys.createBody({ s: 0 });
  Phys.impulse(f, 4);
  Phys.advance(f, 8, DT, 12);
  check("밀림: 앞으로 밀 수도 있고 전진 속도에 더해진다", near(f.s, 12 * DT, 1e-12), f.s);
  check("밀림: 없으면 0", Phys.stepPush(Phys.createBody(), 12, DT) === 0);
}

// ── 겹침 판정 ──
{
  check("spans: 맞닿은 것은 겹친 것이 아니다", Phys.spans(0, 1, 1, 2) === false && Phys.spans(0, 1.01, 1, 2) === true && Phys.spans(3, 4, 1, 2) === false && Phys.spans(0, 10, 4, 5) === true);
  const b = Phys.createBody({ s: 10, y: 0, half: 0.3, height: 1 });
  check("hitsBox: 앞뒤와 높이가 모두 겹쳐야 닿는다", Phys.hitsBox(b, 10.2, 10.6, 0, 0.6) && !Phys.hitsBox(b, 10.3, 10.7, 0, 0.6) && !Phys.hitsBox(b, 10.2, 10.6, 1.35, 2.3));
  b.y = 0.7;
  check("hitsBox: 뛰어오르면 낮은 상자는 넘고 높은 막대에는 걸린다", !Phys.hitsBox(b, 10.2, 10.6, 0, 0.6) && Phys.hitsBox(b, 10.2, 10.6, 1.35, 2.3));
  check("blocksAt: 높이만 본다", Phys.blocksAt(0, 1, 0, 0.6) && !Phys.blocksAt(0.6, 1, 0, 0.6) && Phys.blocksAt(0.4, 1, 1.35, 2.3) && !Phys.blocksAt(0.35, 1, 1.35, 2.3));
  check("inside: 가장자리는 안쪽이 아니다", Phys.inside(b, 9, 11) && !Phys.inside(b, 10, 11) && !Phys.inside(b, 9, 10));

  const a = Phys.createBody({ s: 0, x: 0, y: 0 });
  const c = Phys.createBody({ s: 0.5, x: 0.5, y: 0.9 });
  check("bodiesOverlap: 세 방향이 모두 겹쳐야 한다", Phys.bodiesOverlap(a, c) && Phys.bodiesOverlap(c, a));
  check("bodiesOverlap: 옆 레인이면 안 겹친다", !Phys.bodiesOverlap(a, Object.assign({}, c, { x: 1.6 })));
  check("bodiesOverlap: 머리 위면 안 겹친다", !Phys.bodiesOverlap(a, Object.assign({}, c, { y: 1.0 })));
  check("bodiesOverlap: 앞뒤로 떨어지면 안 겹친다", !Phys.bodiesOverlap(a, Object.assign({}, c, { s: 0.6 })));
}

// ── 결정성: 같은 순서로 계산하면 비트까지 같다 ──
{
  const run = () => {
    const b = Phys.createBody();
    const rng = Base.random(77);
    const trace = [];
    for (let t = 0; t < 3000; t++) {
      Phys.drive(b, 8 + 6 * rng(), 6, DT, rng() < 0.1 ? 0.15 : 1);
      if (b.grounded && rng() < 0.05) Phys.launch(b, 10.9);
      if (!b.grounded) Phys.fall(b, 30, DT);
      if (rng() < 0.01) Phys.impulse(b, -6);
      Phys.advance(b, b.v, DT, 12);
      trace.push(b.s, b.y, b.v, b.push);
    }
    return trace;
  };
  const one = run(), two = run();
  check("결정성: 두 번 돌린 3,000틱이 완전히 같다", one.length === two.length && one.every((x, i) => Object.is(x, two[i])));
  check("결정성: 값이 모두 유한하다", one.every(Number.isFinite));
}

// ── 용수철(몸의 반응에 쓴다) ──
{
  const settle = (dt, frames) => { const st = { x: 1, v: 0 }; for (let i = 0; i < frames; i++) Phys.spring(st, 0, 90, 7, dt); return st; };
  const a = settle(1 / 60, 300);
  check("용수철: 목표로 가라앉는다", Math.abs(a.x) < 1e-3 && Math.abs(a.v) < 1e-2, a);
  // 덜 줄인 용수철은 목표를 지나쳤다 돌아온다(출렁인다).
  const st = { x: 1, v: 0 };
  let crossed = 0, prev = 1;
  for (let i = 0; i < 120; i++) { Phys.spring(st, 0, 90, 7, 1 / 60); if (prev > 0 !== st.x > 0) crossed++; prev = st.x; }
  check("용수철: 덜 줄이면 목표를 여러 번 지나친다", crossed >= 3, crossed);
  // 프레임 길이가 달라도 같은 시각에 거의 같은 자리다(1/120초로 나눠 계산한다).
  const at = dt => { const s2 = { x: 1, v: 0 }; for (let t = 0; t < 0.5 - 1e-9; t += dt) Phys.spring(s2, 0, 90, 7, dt); return s2.x; };
  check("용수철: 30Hz·60Hz·120Hz 에서 0.5초 뒤 자리가 0.02 안에서 같다", Math.abs(at(1 / 30) - at(1 / 120)) < 0.02 && Math.abs(at(1 / 60) - at(1 / 120)) < 0.02, [at(1 / 30), at(1 / 60), at(1 / 120)]);
  // 긴 프레임에서도 터지지 않는다.
  const big = { x: 1, v: 0 };
  for (let i = 0; i < 50; i++) Phys.spring(big, 0, 140, 14, 0.1);
  check("용수철: 0.1초짜리 프레임에서도 터지지 않는다", Number.isFinite(big.x) && Math.abs(big.x) < 1, big);
  const still = { x: 0.3, v: 2 };
  Phys.spring(still, 0, 90, 7, 0);
  check("용수철: 시간이 흐르지 않으면 그대로다", still.x === 0.3 && still.v === 2);
  const k = { x: 0, v: 0 };
  Phys.kick(k, 2);
  check("용수철: 치면 속도가 더해진다", k.v === 2 && k.x === 0);
}

console.log("기반·물리 검사: 통과 " + passed + "건, 실패 " + failures.length + "건");
for (const f of failures) console.log("  실패: " + f);
process.exit(failures.length ? 1 : 0);

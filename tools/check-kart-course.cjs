"use strict";
// 코스 검사 (advance-plan.md 2.3절의 균형 규칙, 3부, 4.5절). 길 그래프 하나를 받아 본다.
//   폭·굽은 정도의 한계, 갈림길이 실제 공간에서 다시 만나는가, 긴 길은 안전한가, 기준 선으로 완주하는가,
//   조향 보조만 켜고 아무 조향도 하지 않아도 완주하는가(짧은 길로 들어가지 않는가), 갈림길 균형 네 조건, 발판의 자리, kart/ 모듈에 게임 쪽 이름이 없는가.
//   기대 시간의 범위는 코스가 적은 값(time: [최소, 최대])을 쓰고, 적지 않았으면 55~70초다.
// 실행: node tools/check-kart-course.cjs [코스 모듈 경로=kart/sample.js] [내보낸 이름=course]
const fs = require("node:fs");
const path = require("node:path");
const Course = require("../kart/course.js");
const Drive = require("../kart/drive.js");
const Boost = require("../kart/boost.js");
const Line = require("../kart/line.js");
const Base = require("../base/sim.js");

const file = process.argv[2] ? path.resolve(process.argv[2]) : path.join(__dirname, "../kart/sample.js");
// 둘째 인자는 그 모듈 안에서 코스 정의가 있는 자리다(기본 "course"). 점으로 이어 적고, 함수를 만나면 다음 이름을 넘겨 부른다.
//   예) node tools/check-kart-course.cjs dash/maps.js get.cloud-launch.advance   →  require(...).get("cloud-launch").advance
const def = (process.argv[3] || "course").split(".").reduce((o, k) => (typeof o === "function" ? o(k) : o[k]), require(file));
let pass = 0, fail = 0;
const failed = [];
function ok(name, cond, detail) {
  if (cond) { pass++; return; }
  fail++;
  failed.push(name + (detail ? " — " + detail : ""));
}

const course = Course.build(def);
const line = Line.solve(course);
const skills = Line.skills(8);
const forks = course.ids.filter(id => course.edges[id].fork);
const LIMIT = 300 * 60;
const IDLE = { steer: 0, held: false };

// 차 한 대를 혼자 달리게 한다. opt: { skill(없으면 조향하지 않는다), assist, seed, d(출발 옆 자리), force(갈림 조각 id → 0|1|-1) }
function run(opt) {
  const rnd = Base.random((opt.seed || 1) >>> 0);
  const car = Drive.create(Object.assign({ assist: opt.assist === undefined ? 2 : opt.assist }, Course.grid(course, 1)[0]));
  if (opt.d !== undefined) car.d = opt.d;
  const m = Line.memo(), sides = {};
  let t = 0, used = 0, from = car.edge;
  while (!car.done && t < LIMIT) {
    m.force = opt.force ? opt.force(car.edge) : -1;
    const c = opt.skill ? Line.control(car, line, course, opt.skill, rnd, m) : IDLE;
    const b = Boost.step(car, c.held);
    if (b === 1) used++;
    from = car.edge;
    const ev = Drive.step(car, { steer: c.steer, drift: b === 2 }, course, null);
    if (ev === "left" || ev === "right") sides[from] = ev === "left" ? 0 : 1;
    t++;
  }
  return { time: t / 60, done: car.done, falls: car.falls, used, sides };
}

// ── 모양 ──
ok("코스를 만들 수 있다", course.total > 0);
ok("갈림길은 한두 곳이다", forks.length >= 1 && forks.length <= 2, forks.length + "곳");
for (const q of course.closure) ok("갈림길이 실제 공간에서 다시 만난다(" + q.edge + ")", q.gap < 0.5 && q.turn < 0.02 && q.rise < 0.05, "어긋남 " + q.gap.toFixed(2) + "m, 각 " + q.turn.toFixed(3));
ok("합쳐지는 곳마다 어긋남을 쟀다", course.closure.length === course.ids.filter(id => course.edges[id].from.length > 1).length);
for (const id of course.ids) {
  const e = course.edges[id];
  ok("폭이 2m 이상이다(" + id + ")", e.segs.every(g => g.w0 >= 2 && g.w1 >= 2));   // 위험형 짧은 길은 좁을 수 있다. 그보다 좁으면 차가 설 자리가 없다
  ok("굽은 정도가 반지름 15m 보다 완만하다(" + id + ")", e.segs.every(g => Math.abs(g.k) <= 1 / 15 + 1e-9));
  if (e.fork) {
    const endW = e.segs[e.segs.length - 1].w1;
    ok("갈라진 두 길의 처음 폭이 갈리기 전 폭의 절반을 넘지 않는다(" + id + ")", e.fork.every(n => course.edges[n].segs[0].w0 <= endW / 2 + 1e-6));
    // 긴 길은 언제나 안전하다: 난간이 있고 무거운 바닥이 없다
    const safe = course.edges[e.fork[e.safe]];
    ok("긴 길은 난간이 있고 무거운 바닥이 없다(" + id + " → " + safe.id + ")", safe.segs.every(g => g.rail && g.surface === "road"));
    ok("긴 길이 짧은 길보다 길다(" + id + ")", safe.length > course.edges[e.fork[1 - e.safe]].length);
  }
}
const routes = Course.routes(course);
const [tLo, tHi] = Array.isArray(def.time) && def.time.length === 2 ? def.time : [55, 70];
for (const r of routes) ok("기대 시간이 " + tLo + "~" + tHi + "초다(" + r.edges.join(">") + ")", r.time >= tLo && r.time <= tHi, r.time.toFixed(1) + "초, " + r.length.toFixed(0) + "m");

// ── 발판 ── 길 안에 있고, 조각의 양 끝·갈림 예고 구간·무거운 바닥을 피하고, 서로 겹치지 않고, 알아볼 만한 크기다(없는 코스는 그대로 통과한다)
{
  const bad = { road: [], zone: [], overlap: [], size: [] }, here = {};
  for (const id of course.ids) {
    const e = course.edges[id];
    for (const p of e.pads) {
      const name = id + " " + p.s + "m " + p.kind, ends = [p.s, (p.s + p.end) / 2, p.end - 1e-6];
      if (!ends.every(s => Math.abs(p.d) + p.w / 2 <= Course.at(course, id, s, here).w / 2 + 1e-6)) bad.road.push(name);
      if (p.s < 8 || p.end > e.length - Math.max(8, e.warn) || !ends.every(s => Course.at(course, id, s, here).surface === "road")) bad.zone.push(name);
      if (e.pads.some(q => q !== p && q.s < p.end && q.end > p.s && Math.abs(q.d - p.d) < (q.w + p.w) / 2 - 1e-6)) bad.overlap.push(name);
      if (p.len < 2 || p.len > 10 || p.w < 1.6) bad.size.push(name);
    }
  }
  ok("발판이 모두 길 안에 있다", !bad.road.length, bad.road.join(", "));
  ok("발판이 조각의 양 끝 8m·갈림 예고 구간·무거운 바닥을 피한다", !bad.zone.length, bad.zone.join(", "));
  ok("발판끼리 겹치지 않는다", !bad.overlap.length, bad.overlap.join(", "));
  ok("발판은 길이 2~10m, 폭 1.6m 이상이다", !bad.size.length, bad.size.join(", "));
}

// ── 완주 ──
// 기준 선을 따라가는 가장 숙련된 자동 조종은 어느 길로 가든 떨어지지 않고 완주한다(조향 보조 끔)
for (const r of routes) {
  const want = {};
  forks.forEach((f, i) => { want[f] = r.sides[i]; });
  const res = run({ skill: skills[0], assist: 0, seed: 7, force: edge => (want[edge] === undefined ? -1 : want[edge]) });
  ok("기준 선으로 완주한다(" + r.edges.join(">") + ")", res.done && res.falls === 0 && forks.every(f => res.sides[f] === want[f]), JSON.stringify(res));
}
// 조향 보조만 켜고 아무 조향도 하지 않아도 완주하고, 짧은 길로 들어가지 않는다(출발 자리 다섯 곳)
const w0 = course.edges[course.start].segs[0].w0;
for (const u of [-0.8, -0.4, 0, 0.4, 0.8]) {
  const res = run({ assist: 2, d: u * w0 / 2 });
  ok("조향 보조만으로 완주한다(출발 자리 " + u + ")", res.done && res.falls === 0, JSON.stringify(res));
  ok("조향 보조는 짧은 길로 들어가지 않는다(출발 자리 " + u + ")", forks.every(f => res.sides[f] === course.edges[f].safe), JSON.stringify(res.sides));
}

// ── 갈림길 균형 (2.3절) ──
// 갈림마다 두 길을 따로 달려(다른 갈림은 긴 길) 평균 시간을 견준다. 이득 = 긴 길로 간 시간 - 짧은 길로 간 시간
const mean = list => list.reduce((a, b) => a + b, 0) / list.length;
const report = [];
for (const f of forks) {
  const e = course.edges[f], shortSide = 1 - e.safe;
  const gain = (skill, assist) => {
    const longT = [], shortT = [];
    let falls = 0;
    for (let seed = 1; seed <= 24; seed++) {
      const go = side => run({ skill, assist, seed: seed * 977, force: edge => (edge === f ? side : course.edges[edge].fork ? course.edges[edge].safe : -1) });
      const a = go(e.safe), b = go(shortSide);
      longT.push(a.time); shortT.push(b.time); falls += b.falls;
    }
    return { gain: mean(longT) - mean(shortT), falls: falls / 24 };
  };
  // 세 단계 모두 조향 보조를 끄고 잰다(그 단계의 조향 실력 그대로. 보조를 켠 차는 짧은 길에 들어가지 않는다는 것은 위에서 따로 본다)
  const top = gain(skills[0], 0), mid = gain(skills[3], 0), low = gain(skills[7], 0);
  report.push(f + ": 이득(초) 최상위 " + top.gain.toFixed(2) + " · 평균 " + mid.gain.toFixed(2) + " · 최하위 " + low.gain.toFixed(2) + " (짧은 길의 추락 " + top.falls.toFixed(2) + " / " + mid.falls.toFixed(2) + " / " + low.falls.toFixed(2) + ")");
  ok("최상위가 짧은 길로 얻는 이득은 1.0초 이하다(" + f + ")", top.gain <= 1.0, top.gain.toFixed(2) + "초");
  ok("평균 실력의 두 길 시간 차는 0.5초 안이다(" + f + ")", Math.abs(mid.gain) <= 0.5, mid.gain.toFixed(2) + "초");
  ok("최하위가 짧은 길로 가면 0.3초 이상 손해다(" + f + ")", low.gain <= -0.3, low.gain.toFixed(2) + "초");
}

// ── 모듈 경계 ── kart/ 아래 파일에 게임 쪽 이름과 게임 폴더 경로가 나오지 않는다
const kartDir = path.join(__dirname, "../kart");
const GAME_WORDS = /Dash|Jury|dash[-\/]|core\/|game\/|토끼|rabbit|당근|푸딩|풍선|솜사탕/i;
for (const name of fs.readdirSync(kartDir).filter(n => n.endsWith(".js"))) {
  const hit = fs.readFileSync(path.join(kartDir, name), "utf8").split("\n").findIndex(l => GAME_WORDS.test(l));
  ok("kart/" + name + " 에 게임 쪽 이름이 없다", hit < 0, hit >= 0 ? (hit + 1) + "번째 줄" : "");
}

console.log("코스: " + path.relative(process.cwd(), file) + " · 길 조각 " + course.ids.length + "개 · 갈림 " + forks.length + "곳 · 발판 " + course.pads + "개 · 기대 시간 " + course.total.toFixed(1) + "초");
for (const r of routes) console.log("  길 " + r.edges.join(">") + ": " + r.length.toFixed(0) + "m, 기대 " + r.time.toFixed(1) + "초");
for (const r of report) console.log("  갈림 " + r);
console.log("코스 검사: 통과 " + pass + "건, 실패 " + fail + "건");
for (const f of failed) console.log("  실패: " + f);
process.exit(fail ? 1 : 0);

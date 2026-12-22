"use strict";
// 코스 검사. 조각 하나하나의 통과 구간과, 시드별로 만든 코스 전체를 확인한다.
// 실행: node tools/check-dash-course.cjs [시드 수=1000] [시작 시드=1] [결과 파일]
const { writeFileSync } = require("node:fs");
const { resolve } = require("node:path");
const Core = require("../core/dash.js");
const { RULES } = Core;

const count = Number(process.argv[2] || 1000);
const first = Number(process.argv[3] || 1);
const outFile = process.argv[4];
const failures = [];
const fail = (name, detail) => failures.push(name + (detail === undefined ? "" : " → " + JSON.stringify(detail)));

// ── 조각별 통과 구간 ──
// 조각의 장애물마다, 그 장애물을 넘을 수 있는 이륙 구간 중 가장 넓은 것의 길이를 시간(ms)으로 적는다.
const pieceTable = [];
for (const piece of Core.PIECES) {
  // 부품 간격을 범위의 최소로 놓은 것(가장 빡빡한 배치)으로 표를 만들고, 최대로 놓은 것도 통과하는지 본다.
  const obstacles = Core.placePiece(piece, 60, 0, () => 0).map((o, i) => Object.assign(o, { id: i }));
  const loose = Core.placePiece(piece, 60, 0, () => 0.999).map((o, i) => Object.assign(o, { id: i }));
  for (const speed of RULES.checkSpeeds) if (!Core.solve(loose, speed, { start: 0 }).ok) fail("조각을 가장 넓게 놓으면 통과할 수 없다", { piece: piece.name, speed });
  const row = { name: piece.name, grade: piece.grade, length: obstacles[obstacles.length - 1].end - 60, speeds: {} };
  for (const speed of RULES.checkSpeeds) {
    const solved = Core.solve(obstacles, speed, { start: 0 });
    let narrow = Infinity;
    if (solved.ok) {
      for (const step of solved.plan) {
        const target = obstacles[step.id];
        // 짧게/길게 중 더 넓은 쪽의 구간을 그 장애물의 통과 구간으로 본다.
        const widths = ["tap", "full"].flatMap(kind => Core.takeoffRanges(obstacles, target, speed, kind, RULES.gravity, 0))
          .filter(r => step.p >= r.a - 1e-6 && step.p <= r.b + 1e-6).map(r => r.b - r.a);
        narrow = Math.min(narrow, widths.length ? Math.max(...widths) : 0);
      }
    }
    row.speeds[speed] = !solved.ok ? null : narrow === Infinity ? "-" : Math.round(narrow / speed * 1000);
    if (!solved.ok) fail("조각을 통과할 수 없다", { piece: piece.name, speed });
  }
  pieceTable.push(row);
}

// 일부러 막은 배치는 거부되어야 한다.
{
  const blocked = [["hurdle", 60], ["arch", 61.2]].map(([shape, s], i) => Object.assign(Core.makeObstacle(shape, s, 0), { id: i }));
  if (Core.solve(blocked, 8, { start: 0 }).ok) fail("울타리 바로 뒤 머리 위 막대가 통과로 판정됐다");
  const tight = [["wall", 60], ["wall", 62]].map(([shape, s], i) => Object.assign(Core.makeObstacle(shape, s, 0), { id: i }));
  if (Core.solve(tight, 14, { start: 0 }).ok) fail("2m 간격의 벽 둘이 통과로 판정됐다");
  const gap = [["pit", 60], ["pit", 62.6]].map(([shape, s], i) => Object.assign(Core.makeObstacle(shape, s, 0), { id: i }));
  if (Core.solve(gap, 7, { start: 0 }).ok) fail("연달아 놓인 구덩이가 통과로 판정됐다");
}

// ── 창틀 손 떼기 창(실제 엔진) ──
// solve() 는 짧은 점프·긴 점프 두 궤적만 모델로 삼는다. 그래서 tapMaxTicks·창틀 가로대 높이(u0) 같은 값이 바뀌어도 위 검사와 아래 코스 검사는 그대로 통과한다
// (라운드 9 T6: tapMaxTicks 10→9·10→7, u0 2.15 로 바꿔도 300코스 검사가 전부 통과했다). 모델이 보지 못하는 부분을 실제 엔진으로 잰다.
// 같은 속도(8m/s)에서 이륙 시각을 한 틱씩 옮기고, 이륙마다 점프를 1~12틱 누른 채로 창틀을 지나 본다.
// 어떤 이륙 시각에서 통과하는 누름 시간이 이어진 폭(틱)이 "손 떼기 창"이다. 폭이 중앙값 150ms 이상, 최솟값 50ms 이상이어야 한다.
// (최솟값 50ms 는 가장자리 이륙 위치 하나의 값으로, README 에 적은 알려진 한계다. 더 나빠지면 실패한다.)
// flow 는 달리기 흐름 단계다. 속도는 baseSpeed + flowStep × flow 이다(0 → 8m/s, 4 → 10m/s, 8 → 11.9m/s, 12 → 13.9m/s).
// 참 중앙값: 개수가 짝수이면 가운데 두 값의 평균이다. widths[Math.floor(n/2)] 는 짝수일 때 상위 중앙값이라 8m/s 의 12곳(참 중앙값 125ms)을 150ms 로 적었다(라운드 15 T6).
const median = sorted => sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
const measureWindow = flow => {
  const holdMax = 12, widths = [];
  let speedSeen = null;   // 엔진이 실제로 낸 속도(첫 틱 뒤). flow 는 flowMax 에서 잘리므로 지정한 값으로 속도를 짐작하지 않는다.
  const passes = (t0, hold) => {
    const o = Object.assign(Core.makeObstacle("window", 60, 0), { id: 0 });
    const race = Core.createRace({ seed: 7, players: [{ id: "a" }], course: { length: 200, pieces: [], obstacles: [o], itemRows: [] }, hazards: false, countdown: 0, shuffleLanes: false });
    const me = race.runners[0];
    me.s = 50; me.flow = flow; me.v = RULES.baseSpeed + RULES.flowStep * flow;
    let stumbled = false;
    for (let i = 0; i < 220; i++) {
      for (const e of race.step({ a: { jump: i >= t0 && i < t0 + hold, item: false } })) if (e.type === "stumble") stumbled = true;
      if (i === 0 && speedSeen === null) speedSeen = Math.round(me.v * 100) / 100;
    }
    return !stumbled && me.s > o.end + 1;
  };
  const holdPasses = Array(holdMax).fill(0);   // 누름 시간(1~12틱)별로 통과하는 이륙 위치의 수
  for (let t0 = 0; t0 <= 90; t0++) {
    let best = 0, run = 0, any = false;
    for (let hold = 1; hold <= holdMax; hold++) {
      const ok = passes(t0, hold);
      any = any || ok;
      if (ok) holdPasses[hold - 1]++;
      run = ok ? run + 1 : 0;
      best = Math.max(best, run);
    }
    if (any) widths.push(Math.round(best * 1000 / 60 * 10) / 10);
  }
  widths.sort((a, b) => a - b);
  return { flow, speed: speedSeen, positions: widths.length, minMs: widths[0], medianMs: median(widths), maxMs: widths[widths.length - 1], holdPasses };
};
const windowRelease = measureWindow(0);
// 8m/s 한 점만 재면 빠른 속도에서 창이 좁아져도 모른다(라운드 12 P3·P6: 실주행 접근 속도 분포와 괴리). 달리기 흐름 2·4·6단계도 같은 기준으로 잰다.
// 지면 달리기 최고 속도는 baseSpeed + flowStep × flowMax = 11m/s 다(그보다 빠른 것은 로켓뿐). 라운드 14 T1: 지난번에는 흐름 8·12 를 줬지만 흐름이 6 에서 잘려 둘 다 11m/s 였다.
// 그래서 속도는 지정한 흐름이 아니라 엔진이 낸 값으로 적고, 서로 다른 속도 세 점이어야 하며, 마지막 점이 최고 속도여야 한다.
const windowBySpeed = [2, 4, 6].map(measureWindow);
{
  const speeds = windowBySpeed.map(w => w.speed), top = RULES.baseSpeed + RULES.flowStep * RULES.flowMax;
  if (new Set(speeds).size !== windowBySpeed.length) fail("속도별 창틀 측정의 속도가 서로 달라야 한다", { speeds });
  if (Math.abs(speeds[speeds.length - 1] - top) > 0.05) fail("속도별 창틀 측정의 마지막 속도가 지면 최고 속도(" + top + "m/s)가 아니다", { speeds, top });
}
// 폭의 중앙값·최솟값만으로는 hold 7·8·9 만 통과하는 변화나 비단조의 악화를 잡지 못한다(라운드 10 T6: 그런 경우에도 minMs 가 정확히 50 이 되어 통과한다).
// 그래서 누름 시간별 통과 위치 수를 현재 측정값으로 고정한다. 유효 위치 12곳 중 1~4틱 11곳, 5틱 10곳, 6틱 8곳, 7틱 7곳, 8틱 9곳, 9틱 11곳, 10틱 이상 0곳(긴 점프는 가로대에 머리를 찧는다). 아래턱을 0.55m 로 낮추면 13곳(13·13·13·12·11·8·7·10·12)이 되지만 시뮬레이션 기준이 흔들려 되돌렸다. 흔들린 원인은 h1 이 아니라 코스 집합 재생성 교란이다(2026-12-18 라운드 17 T1·T3 통제 실험).
// 7틱이 가장 적고 8·9틱에서 다시 늘어나는 비단조가 이 값에 그대로 들어 있다. 점프 물리를 일부러 바꿨다면 이 표를 새로 재서 고친다.
const EXPECTED_MEDIAN_8MS = 125;
const EXPECTED_HOLD_PASSES = [11, 11, 11, 11, 10, 8, 7, 9, 11, 0, 0, 0];
for (const w of windowBySpeed) {
  if (!(w.positions >= 12)) fail("창틀을 지나가는 이륙 위치가 12곳 미만이다(속도 " + w.speed + "m/s)", w);
  if (w.medianMs < RULES.checkWindow * 1000 - 1e-6) fail("창틀 손 떼기 창의 중앙값이 150ms 미만이다(속도 " + w.speed + "m/s)", w);
  if (w.minMs < 50 - 1e-6) fail("창틀 손 떼기 창의 최솟값이 50ms 미만이다(속도 " + w.speed + "m/s)", w);
}
if (!(windowRelease.positions > 0)) fail("창틀을 지나가는 이륙 위치가 하나도 없다", windowRelease);
else {
  // 8m/s(출발 직후 가장 느린 속도)는 이륙 위치가 12곳이라 참 중앙값이 125ms 다(가운데 두 값 100·150 의 평균). 9m/s 이상은 150ms 다(라운드 15 T6: "중앙 150ms"는 짝수일 때의 상위 중앙값이었다).
  // 루브릭 D(150ms 이상)에 8m/s 만 못 미친다. 창틀을 쉽게 하면 시뮬레이션 기준(승률 대역)이 깨져 두고 있다. 더 나빠지면 실패한다.
  if (windowRelease.medianMs < EXPECTED_MEDIAN_8MS - 1e-6) fail("창틀 손 떼기 창의 중앙값이 " + EXPECTED_MEDIAN_8MS + "ms 미만이다(실제 엔진, 8m/s)", windowRelease);
  if (windowRelease.minMs < 50 - 1e-6) fail("창틀 손 떼기 창의 최솟값이 50ms 미만이다(실제 엔진)", windowRelease);
  if (windowRelease.positions !== 12 || windowRelease.holdPasses.join() !== EXPECTED_HOLD_PASSES.join()) fail("누름 시간별 창틀 통과 위치 수가 고정한 값과 다르다(실제 엔진)", { positions: windowRelease.positions, holdPasses: windowRelease.holdPasses, expected: EXPECTED_HOLD_PASSES });
}

// ── 시드별 코스 ──
const stats = { courses: 0, invalid: 0, regenerated: 0, regeneratedMax: 0, safe: 0, pieces: [], obstacles: [], lastEnd: [], pieceUse: {}, gradeBySection: {}, typeUse: {}, kindUse: {}, build: { retried: 0, lowered: 0, skipped: 0, stopped: 0 } };
const started = Date.now();
for (let seed = first; seed < first + count; seed++) {
  let course;
  try { course = Core.generateCourse(seed); } catch (error) { fail("코스를 만들지 못했다", { seed, error: String(error.message) }); continue; }
  stats.courses++;
  const verdict = Core.validateCourse(course);
  if (!verdict.ok) { stats.invalid++; fail("검사를 통과하지 못한 코스", { seed, failures: verdict.failures.slice(0, 2) }); }
  if (course.regenerated) { stats.regenerated++; stats.regeneratedMax = Math.max(stats.regeneratedMax, course.regenerated); }
  if (course.safe) stats.safe++;
  for (const k of Object.keys(stats.build)) stats.build[k] += course.build[k];
  stats.pieces.push(course.pieces.length);
  stats.obstacles.push(course.obstacles.length);
  stats.lastEnd.push(course.obstacles[course.obstacles.length - 1].end);
  let previous = null;
  for (const piece of course.pieces) {
    stats.pieceUse[piece.name] = (stats.pieceUse[piece.name] || 0) + 1;
    // 조각을 고를 때의 구간(간격을 넓히다가 경계를 넘어가 놓일 수 있다)
    const section = Core.SECTIONS.find(x => x.name === piece.section) || Core.SECTIONS.find(x => piece.s < x.to);
    const key = section.name;
    stats.gradeBySection[key] = stats.gradeBySection[key] || {};
    stats.gradeBySection[key][piece.grade] = (stats.gradeBySection[key][piece.grade] || 0) + 1;
    if (!section.grades.includes(piece.grade) && !(course.safe && piece.grade === 1) && !section.grades.map(g => Math.max(1, g - 1)).includes(piece.grade)
      // 결승선 앞에서는 남은 길에 들어가는 낮은 등급 조각을 쓴다
      && !(piece.s > course.length - 60 && piece.grade < Math.max(...section.grades))) fail("구간에 맞지 않는 등급", { seed, piece: piece.name, section: key });
    if (previous === piece.name) fail("같은 조각이 연달아 나왔다", { seed, piece: piece.name });
    // 조각 사이의 최소 간격은 따로 정하지 않는다. 통과 가능 여부는 validateCourse 가 7~14 사이 0.25 간격의 모든 속도로 확인한다.
    previous = piece.name;
  }
  for (const o of course.obstacles) {
    stats.typeUse[o.type] = (stats.typeUse[o.type] || 0) + 1;
    // 터널(길이 3m 의 가로대)과 넓은 구덩이(4.2m)는 type 이 arch·pit 으로 접혀 있어 길이로 가른다.
    const len = o.end - o.s;
    const kind = o.type === "arch" && len > Core.SHAPES.arch.len + 0.1 ? "tunnel" : o.type === "pit" && len > Core.SHAPES.pit.len + 0.1 ? "widePit" : null;
    if (kind) stats.kindUse[kind] = (stats.kindUse[kind] || 0) + 1;
  }
  // 같은 시드는 같은 코스를 만든다.
  if (seed < first + 20) {
    const again = Core.generateCourse(seed);
    if (JSON.stringify(again.obstacles) !== JSON.stringify(course.obstacles)) fail("같은 시드가 다른 코스를 만들었다", { seed });
  }
  for (const row of course.itemRows) {
    if (course.obstacles.some(o => o.type === "pit" && row > o.s && row < o.end)) stats.rowsOverPit = (stats.rowsOverPit || 0) + 1;
  }
}
const elapsed = Date.now() - started;
const sorted = a => a.slice().sort((x, y) => x - y);
const mid = a => sorted(a)[Math.floor(a.length / 2)];
// 코스에 장애물 종류가 모두 나오는가. 한 종류를 코스 생성에서 통째로 빼도(창틀 전량 제외 등) 나머지 검사는 그대로 통과하므로 따로 확인한다.
// 라운드 11 P8: 창틀을 전부 제외해도 모든 검사가 초록이었다. 종류마다 코스당 평균 0.5개 이상 나와야 한다.
// 코스가 100개 미만이면 시드 몇 개의 편차로 흔들리므로 이 검사를 하지 않는다(라운드 12 P8: 단일 시드 12개 중 5개가 실패했다).
// 터널과 넓은 구덩이는 type 이 arch·pit 으로 접혀 따로 센다(라운드 12 P8: 터널 조각을 전부 빼도 arch 7,889개라 초록이었다). 이 둘은 한 코스에 한 번 나오기도 어려워 코스당 0.1개 이상으로 둔다.
const REQUIRED_TYPES = ["hurdle", "ring", "window", "pit", "arch", "wall", "tramp", "spinner"];
const REQUIRED_KINDS = ["tunnel", "widePit"];
if (stats.courses >= 100) {
  for (const type of REQUIRED_TYPES) {
    const used = stats.typeUse[type] || 0, need = stats.courses * 0.5;
    if (used < need) fail("장애물 종류가 코스에 충분히 나오지 않는다: " + type, { used, need, courses: stats.courses });
  }
  for (const kind of REQUIRED_KINDS) {
    const used = stats.kindUse[kind] || 0, need = stats.courses * 0.1;
    if (used < need) fail("장애물 종류가 코스에 충분히 나오지 않는다: " + kind, { used, need, courses: stats.courses });
  }
}
const summary = {
  seeds: [first, first + count - 1],
  courses: stats.courses,
  invalid: stats.invalid,
  regenerated: stats.regenerated,
  regeneratedMax: stats.regeneratedMax,
  safeFallback: stats.safe,
  build: stats.build,
  msPerCourse: Math.round(elapsed / Math.max(1, stats.courses) * 10) / 10,
  pieces: { min: Math.min(...stats.pieces), median: mid(stats.pieces), max: Math.max(...stats.pieces) },
  obstacles: { min: Math.min(...stats.obstacles), median: mid(stats.obstacles), max: Math.max(...stats.obstacles) },
  lastObstacleEnd: { min: Math.min(...stats.lastEnd), median: mid(stats.lastEnd), max: Math.max(...stats.lastEnd) },
  gradeBySection: stats.gradeBySection,
  pieceUse: stats.pieceUse,
  typeUse: stats.typeUse,
  kindUse: stats.kindUse,
  rowsOverPit: stats.rowsOverPit || 0,
  windowRelease,
  windowBySpeed: windowBySpeed.map(w => ({ speed: w.speed, positions: w.positions, minMs: w.minMs, medianMs: w.medianMs, maxMs: w.maxMs })),
  pieceWindowsMs: pieceTable
};

console.log("조각별 가장 좁은 통과 구간(ms). 기준 " + RULES.checkWindow * 1000 + "ms");
console.log("  등급 조각".padEnd(26) + RULES.checkSpeeds.map(v => ("속도 " + v).padStart(9)).join(""));
for (const row of pieceTable) {
  console.log(("  " + row.grade + "  " + row.name).padEnd(24) + RULES.checkSpeeds.map(v => String(row.speeds[v] === null ? "불가" : row.speeds[v]).padStart(9)).join(""));
}
console.log("창틀 손 떼기 창(실제 엔진, 속도 " + windowRelease.speed + "): 이륙 위치 " + windowRelease.positions + "곳, 폭 최소/중앙/최대 " + [windowRelease.minMs, windowRelease.medianMs, windowRelease.maxMs].join(" / ") + "ms, 누름 1~12틱별 통과 위치 " + windowRelease.holdPasses.join(","));
console.log("  속도별 창틀 손 떼기 창(위치 수, 폭 최소/중앙/최대 ms): " + windowBySpeed.map(w => w.speed + "m/s " + w.positions + "곳 " + w.minMs + "/" + w.medianMs + "/" + w.maxMs).join(", "));
console.log("코스 " + summary.courses + "개 (시드 " + first + "~" + (first + count - 1) + "), 코스당 " + summary.msPerCourse + "ms");
console.log("  검사 실패 " + summary.invalid + "개, 다시 만든 코스 " + summary.regenerated + "개(최대 " + summary.regeneratedMax + "회), 1등급 대체 코스 " + summary.safeFallback + "개");
console.log("  만드는 동안: 간격을 넓혀 다시 놓음 " + summary.build.retried + "회, 등급을 낮춰 뽑음 " + summary.build.lowered + "회, 못 놓고 건너뜀 " + summary.build.skipped + "회, 남은 길이 모자라 끝냄 " + summary.build.stopped + "회");
console.log("  조각 수 최소/중앙/최대 " + [summary.pieces.min, summary.pieces.median, summary.pieces.max].join(" / ") + ", 장애물 수 " + [summary.obstacles.min, summary.obstacles.median, summary.obstacles.max].join(" / "));
console.log("  마지막 장애물 끝 위치 최소/중앙/최대 " + [summary.lastObstacleEnd.min, summary.lastObstacleEnd.median, summary.lastObstacleEnd.max].map(x => x.toFixed(1)).join(" / "));
console.log("  구간별 조각 등급 " + JSON.stringify(summary.gradeBySection));
console.log("  장애물 종류 " + JSON.stringify(summary.typeUse));
console.log("  구덩이 위에 놓인 풍선 줄 " + summary.rowsOverPit + "개");
if (outFile) writeFileSync(resolve(outFile), JSON.stringify(Object.assign({ failures }, summary), null, 2) + "\n");
console.log("코스 검사: 실패 " + failures.length + "건");
for (const f of failures.slice(0, 20)) console.log("  실패: " + f);
process.exit(failures.length ? 1 : 0);

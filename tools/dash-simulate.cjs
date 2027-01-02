"use strict";
// 화면 없는 대전 시뮬레이션. 실력이 다른 봇 8명을 매번 함께 출발시킨다.
// 실행: node tools/dash-simulate.cjs [판수=1000] [시작시드=1] [결과파일] [워커수]
// 환경 변수 AFK=단계(0~7) 를 주면 그 단계의 봇이 아무것도 누르지 않는다(무반응 참가자 측정).
// 환경 변수 STAGES=on 이면 레인별 난이도(단계 1~5) 검증 모드로 돈다. 참가자 5명(단계 1~5, 봇 등급 7·5·4·2·0, 반응 700·500·300·140·80ms)만 돌리고 단계별 표 하나를 낸다.
// STAGES=base 는 같은 5명이지만 단계를 주지 않은 기준선(기능을 끈 상태)이다. STAGES 모드는 합격 판정도 결과 파일도 쓰지 않고 종료 코드 0 이다.
// 환경 변수 ADVANCE=1 이면 카트 모드(core/dash-advance.js) 검증 모드로 돈다. 봇 여덟(등급 0~7)을 시드마다 섞어 붙이고 등급별 표 하나를 낸다.
// 판수는 인자를 쓰되 1,000판을 넘기지 않는다(넘기면 1,000). ADVANCE 모드도 합격 판정·결과 파일 없이 종료 코드 0 이다.
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const { availableParallelism } = require("node:os");
const { writeFileSync } = require("node:fs");
const { resolve } = require("node:path");
const Core = require("../core/dash.js");
const Bots = require("../core/dash-bots.js");
const { RULES, HZ, DT } = Core;
// 환경 변수 MAP=맵id(예: sherbet-peak) 를 주면 그 맵의 코스 성격(지형 포함)으로 돈다. 없으면 맵 없는 기본 코스다 —
// 기본 코스에는 지형이 한 번도 나오지 않으므로 도약대·미끄럼틀 규칙은 MAP 을 주어야 잰다(R52 P2).
const MAPID = process.env.MAP || "";
const MAP = MAPID ? require("../dash/maps.js").get(MAPID) : null;
if (MAPID && !MAP) { console.error("없는 맵: " + MAPID); process.exit(2); }
const AFK = process.env.AFK === undefined || process.env.AFK === "" ? null : Number(process.env.AFK);
// 레인별 난이도 검증 모드. on 이면 단계를 주고, base 는 같은 참가자로 단계만 빼서 잰다. 둘 다 아닌 값은 주지 않은 것으로 본다.
const STAGES = process.env.STAGES === "on" || process.env.STAGES === "base" ? process.env.STAGES : "";
// 카트 모드(advance) 검증 모드. 1 이 아니면 주지 않은 것으로 본다.
const ADVANCE = process.env.ADVANCE === "1";

// 레인별 난이도(단계 1~5) 검증용 참가자. 단계가 높을수록 코스가 어렵고, 그 레인에는 더 잘하는 봇(등급 숫자가 작다)이 붙는다.
// 반응 시간은 등급표의 값을 쓰지 않고 여기서 직접 준다(단계와 등급은 서로 다른 축이라 섞지 않는다).
const STAGE_PLAYERS = Object.freeze([
  Object.freeze({ id: "stage-1", stage: 1, grade: 7, reactionMs: 700 }),
  Object.freeze({ id: "stage-2", stage: 2, grade: 5, reactionMs: 500 }),
  Object.freeze({ id: "stage-3", stage: 3, grade: 4, reactionMs: 300 }),
  Object.freeze({ id: "stage-4", stage: 4, grade: 2, reactionMs: 140 }),
  Object.freeze({ id: "stage-5", stage: 5, grade: 0, reactionMs: 80 })
]);

// 참가 순서(동점 판정에 쓰인다)를 시드로 섞는다. 출발 레인은 코어가 시드로 섞는다.
function shuffledRoster(seed) {
  const roster = STAGES ? STAGE_PLAYERS.map(p => Object.assign({}, p)) : Bots.roster();
  const random = Core.random((seed ^ 0x925acdd3) >>> 0);
  for (let i = roster.length - 1; i >= 1; i--) {
    const j = Math.floor(random() * (i + 1));
    [roster[i], roster[j]] = [roster[j], roster[i]];
  }
  return roster;
}

function simulate(seed) {
  const roster = shuffledRoster(seed);
  const grade = new Map(roster.map(p => [p.id, p.grade]));
  // 우승자가 정해진 뒤에도 나머지가 들어올 때까지 달리게 해서 도착 간격을 잰다.
  // STAGES=on 이면 참가자마다 그 레인의 단계를 경기에 넘긴다. base 는 넘기지 않아 예전과 같은 경기다.
  const stages = STAGES === "on" ? Object.fromEntries(roster.map(p => [p.id, p.stage])) : null;
  const race = Core.createRace(Object.assign({ seed, players: roster, continueAfterWin: true }, MAP ? { course: Core.generateCourse(seed, MAP.course) } : {}, stages ? { stages } : {}));
  const valid = Core.validateCourse(race.course).ok;
  // 기준선(base)은 단계를 주지 않은 경기와 같아야 하므로 조종기 참가자에도 단계를 넣지 않는다(등급·반응 시간만 준다).
  const contestants = STAGES ? roster.map(p => STAGES === "on"
    ? { id: p.id, grade: p.grade, stage: p.stage, reactionMs: p.reactionMs }
    : { id: p.id, grade: p.grade, reactionMs: p.reactionMs }) : roster;
  const control = Bots.createController(seed, contestants, race.course);
  const leaders = [];                 // 초마다의 선두
  const items = {};
  const rocket = new Map();           // 로켓을 쓴 순간의 순위
  const rocketGain = [];
  const hazards = {};
  const statuses = {};                // 상태이상 종류별 횟수
  const hitBy = new Map(roster.map(p => [p.id, 0]));   // 토끼별로 당한 상태이상
  const tripEvents = new Map(roster.map(p => [p.id, { pitFall: 0, stumble: 0 }]));   // 토끼별 사건 수(추락·넘어짐). 단계 모드 표에 쓴다
  const afkId = AFK === null ? null : roster.find(p => p.grade === AFK).id;
  let snap = race.snapshot();
  let winner = null, reason = null, winTime = null, climaxAt = null;
  const maxTicks = (RULES.limit + 30) * HZ;
  while (snap.tick < maxTicks) {
    const inputs = control.inputs(snap);
    if (afkId !== null) inputs[afkId] = { jump: false, item: false };
    race.step(inputs);
    snap = race.snapshot();
    if (winner === null && snap.phase === "finished") {
      winner = snap.winner; reason = snap.reason;
      winTime = reason === "goal" ? snap.players.find(p => p.id === winner).finishTime : RULES.limit;
    }
    if (winner === null && snap.tick % HZ === 0) leaders[snap.tick / HZ] = snap.ranks[0];
    for (const e of snap.events) {
      if (e.type === "useItem") {
        items[e.item] = (items[e.item] || 0) + 1;
        if (e.item === "rocket") rocket.set(e.id, snap.ranks.indexOf(e.id));
      } else if (e.type === "status") {
        statuses[e.status] = (statuses[e.status] || 0) + 1;
        hitBy.set(e.id, hitBy.get(e.id) + 1);
      } else if (e.type === "hazardWarn" && winner === null) hazards[e.hazard] = (hazards[e.hazard] || 0) + 1;
      else if (e.type === "climax") climaxAt = e.tick * DT;
      else if (e.type === "pitFall" || e.type === "stumble") { const trip = tripEvents.get(e.id); if (trip) trip[e.type] += 1; }
    }
    for (const p of snap.players) {
      if (rocket.has(p.id) && p.state !== "rocket") {
        rocketGain.push(rocket.get(p.id) - snap.ranks.indexOf(p.id));
        rocket.delete(p.id);
      }
    }
    if (snap.players.every(p => p.finishTime !== null)) break;
  }
  const finish = race.runners.map(r => r.finishTime).filter(x => x !== null).sort((a, b) => a - b);
  const allIn = finish.length === roster.length;
  const at = sec => leaders[Math.max(0, Math.floor(sec))];
  // 도착 순서별로 실수(넘어짐+추락)와 당한 상태이상을 적는다.
  const places = race.order().map(r => [grade.get(r.id), r.stumbles + r.falls, hitBy.get(r.id), r.finishTime]);
  return {
    seed,
    valid,
    regenerated: race.course.regenerated,
    winner,
    winnerGrade: winner === null ? null : grade.get(winner),
    reason,
    duration: winTime,
    climaxAt,
    leaderBefore13: winTime === null ? null : grade.get(at(winTime - 13)),
    leaderAtHalf: winTime === null ? null : grade.get(at(winTime / 2)),
    spread: allIn ? finish[finish.length - 1] - finish[0] : null,
    stumbles: race.runners.map(r => [grade.get(r.id), r.stumbles, r.falls, r.clears]),
    finishTimes: race.runners.map(r => [grade.get(r.id), r.finishTime]),
    items,
    hazards,
    statuses,
    places,
    tripEvents: Object.fromEntries(tripEvents),
    rocketGain,
    signature: JSON.stringify(race.runners.map(r => [r.id, r.s, r.finishTime, r.stumbles, r.falls]))
  };
}

if (!isMainThread) {
  parentPort.on("message", seed => parentPort.postMessage(simulate(seed)));
  return;
}

const games = Number(process.argv[2] || 1000);
const first = Number(process.argv[3] || 1);
const outFile = process.argv[4];
const workers = Math.max(1, Math.min(Number(process.argv[5]) || availableParallelism() - 1, games));
if (ADVANCE) { runAdvance(); return; }   // 카트 모드: 워커를 띄우지 않고 한 줄기로 돌려 표만 낸다

function runAll() {
  return new Promise((done, reject) => {
    const results = [];
    let next = first, finished = 0;
    for (let i = 0; i < workers; i++) {
      const worker = new Worker(__filename);
      const feed = () => {
        if (next < first + games) worker.postMessage(next++);
        else worker.terminate();
      };
      worker.on("message", r => { results.push(r); finished++; if (finished === games) done(results); feed(); });
      worker.on("error", reject);
      feed();
    }
  });
}

const sortNum = a => a.slice().sort((x, y) => x - y);
const quant = (a, q) => { const s = sortNum(a); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null; };
const round = (x, n) => x === null || x === undefined ? null : Math.round(x * 10 ** (n === undefined ? 2 : n)) / 10 ** (n === undefined ? 2 : n);
const pct = (a, b) => b ? round(a / b * 100, 1) : null;

// 레인별 난이도(STAGES) 모드의 표. 단계마다 승률이 20%(5명이면 무작위 기준)에서 얼마나 벗어나는지만 본다.
// 8명용 합격 기준도, 결과 파일도 쓰지 않는다.
function printStages(results) {
  const n = results.length;
  const rows = STAGE_PLAYERS.map(p => ({ id: p.id, stage: p.stage, grade: p.grade, reactionMs: p.reactionMs, wins: 0, pitFalls: 0, stumbles: 0, finishSum: 0, finishCount: 0 }));
  const byId = new Map(rows.map(r => [r.id, r]));
  const byGrade = new Map(rows.map(r => [r.grade, r]));
  for (const r of results) {
    if (r.winner !== null && byId.has(r.winner)) byId.get(r.winner).wins += 1;
    for (const [id, trip] of Object.entries(r.tripEvents)) {
      const row = byId.get(id);
      if (!row) continue;
      row.pitFalls += trip.pitFall;
      row.stumbles += trip.stumble;
    }
    for (const [g, t] of r.finishTimes) { const row = byGrade.get(g); if (row && t !== null) { row.finishSum += t; row.finishCount += 1; } }
  }
  const head = ["단계", "봇(반응ms·등급)", "승률(%)", "20%와 차이(%p)", "추락/판", "넘어짐/판", "평균 도착(초)"];
  const width = [4, 16, 8, 14, 7, 9, 12];
  const line = cells => cells.map((c, i) => (i < 2 ? String(c).padEnd(width[i]) : String(c).padStart(width[i]))).join(" | ");
  console.log("레인별 난이도 5단계 검증(" + STAGES + "): 대전 " + n + "판 (시드 " + results[0].seed + "~" + results[results.length - 1].seed + ", 워커 " + workers + "개)");
  console.log(line(head));
  let outside = 0;
  for (const row of rows) {
    const win = round(row.wins / n * 100, 1);
    const diff = round(win - 20, 1);
    if (win < 17 || win > 23) outside += 1;
    console.log(line([
      row.stage,
      row.reactionMs + "ms·등급 " + row.grade,
      win + "%",
      (diff >= 0 ? "+" : "") + diff.toFixed(1),
      round(row.pitFalls / n, 2),
      round(row.stumbles / n, 2),
      row.finishCount ? round(row.finishSum / row.finishCount, 1) : "-"
    ]));
  }
  console.log("17~23% 밖: " + outside + "개");
  process.exit(0);
}

// 카트 모드(advance)의 등급별 표. 봇 여덟(등급 0~7)을 시드로 섞어 붙이고, 등급마다 승률·평균 순위·실수·아이템 사용을 모은다.
// 판마다 드는 비용이 작아 워커를 쓰지 않고 한 줄기로 돈다. 합격 판정도 결과 파일도 없다.
function runAdvance() {
  const Adv = require("../core/dash-advance.js");
  const ABots = require("../core/dash-advance-bots.js");
  const KMap = require("../dash/maps.js");
  const KCourse = require("../kart/course.js");
  const KLine = require("../kart/line.js");
  const count = Math.min(1000, Math.max(1, Number(process.argv[2]) || 1000));
  const def = KMap.get("cloud-launch").advance, course = KCourse.build(def), line = KLine.solve(course);
  // 장애물 줄: 맵이 정한 대로(def.rows). ROWS=on 또는 ROWS=off 를 주면 그쪽으로 돌려 본다
  const rows = process.env.ROWS === "on" ? true : process.env.ROWS === "off" ? false : def.rows !== false;
  // 봇: 기본은 게임의 봇(쌓인 부스터를 하나씩 쓴다). COMBO=on 이면 시험용 봇(모았다가 이어 써서 겹친다)으로 돌려, 겹쳐 쓰기라는 전략이 얼마나 센지 본다
  const combo = process.env.COMBO === "on";
  const S = Array.from({ length: 8 }, () => ({
    win: 0, time: 0, fin: 0, stumbles: 0, pits: 0, roads: 0, used: 0, overs: 0, clears: 0, picks: 0, short: 0, forks: 0, rank: 0, fast: 0, slow: 0
  }));
  const gaps = [];
  let unfinished = 0;
  const started = Date.now();
  for (let seed = 1; seed <= count; seed++) {
    // 등급 0~7 을 시드로 섞는다(출발 자리와 등급이 붙지 않게).
    const rnd = Core.random((seed * 7919) >>> 0), grades = [0, 1, 2, 3, 4, 5, 6, 7];
    for (let i = 7; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [grades[i], grades[j]] = [grades[j], grades[i]]; }
    const players = grades.map((g, i) => ({ id: "b" + i, grade: g, assist: ABots.ASSIST[g] }));
    const race = Adv.createRace({ seed, course, line, players, rows });
    const control = ABots.createController(seed, players, race, { combo });
    // 발판을 밟은 수는 상태에 적지 않는다. 틱마다 나오는 사건(pad)으로 센다
    const trod = {};
    while (race.phase !== "finished") for (const e of race.step(control.inputs())) if (e.type === "pad") { const q = trod[e.id] || (trod[e.id] = [0, 0]); q[e.kind === "fast" ? 0 : 1]++; }
    const fin = race.runners.filter(r => r.car.done).map(r => r.car.finishT).sort((a, b) => a - b);
    if (fin.length < 8) unfinished++;
    if (fin.length > 1) gaps.push((fin[fin.length - 1] - fin[0]) / HZ);
    race.runners.forEach((r, i) => {
      const s = S[grades[i]], car = r.car, x = car.ext;
      if (race.winner === r.id) s.win++;
      if (car.done) { s.time += car.finishT / HZ; s.fin++; }
      s.rank += car.rank + 1;
      s.stumbles += x.stumbles; s.pits += x.pits; s.roads += x.roads; s.used += x.used;
      s.overs += x.overs; s.clears += x.clears; s.picks += x.picks;
      if (trod[r.id]) { s.fast += trod[r.id][0]; s.slow += trod[r.id][1]; }
      // 갈림길에서 짧은 쪽을 고른 비율: route 의 자리마다 고른 쪽이 그 조각의 safe 와 다르면 센다.
      for (let k = 0; k < x.route.length; k++) {
        s.forks++;
        const eid = k === 0 ? "a" : "b";
        if ((x.route[k] === "L" ? 0 : 1) !== course.edges[eid].safe) s.short++;
      }
    });
  }
  const f = (v, n) => v.toFixed(n === undefined ? 2 : n).padStart(7);
  console.log("advance 시뮬레이션: " + count + "판, " + (combo ? "시험용 봇(부스터를 모아 이어 쓴다)" : "게임의 봇") + ", 줄 " + Adv.layout(course, 1, { rows }).rowCount + "개(시드 1)·발판 " + course.pads + "개, " + ((Date.now() - started) / 1000).toFixed(1) + "초");
  console.log("등급 |  승률% | 평균순위 | 도착(초) | 넘어짐 | 구덩이 | 길밖 | 부스터 | 뛰어넘음 | 통과 | 아이템 | 짧은길% | 가속판 | 감속판");
  S.forEach((s, g) => console.log("  " + g + "  |" + f(s.win / count * 100, 1) + " |" + f(s.rank / count) + "  |" + f(s.fin ? s.time / s.fin : 0) + "  |" +
    f(s.stumbles / count) + " |" + f(s.pits / count) + " |" + f(s.roads / count) + " |" + f(s.used / count) + " |" + f(s.overs / count) + "   |" +
    f(s.clears / count) + " |" + f(s.picks / count) + " |" + f(s.forks ? s.short / s.forks * 100 : 0, 0) + " |" + f(s.fast / count) + " |" + f(s.slow / count)));
  gaps.sort((a, b) => a - b);
  const mid = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0;
  console.log("최상위 " + (S[0].win / count * 100).toFixed(1) + "% · 최하위 " + (S[7].win / count * 100).toFixed(1) + "% · 1위와 꼴찌 간격 중앙값 " + mid.toFixed(2) + "초 · 덜 끝난 판 " + unfinished);
  process.exit(0);
}

runAll().then(results => {
  results.sort((a, b) => a.seed - b.seed);
  if (STAGES) { printStages(results); return; }   // 단계 모드는 표만 내고 끝난다(합격 판정·결과 파일 없음, 종료 코드 0)
  const n = results.length;
  const durations = results.map(r => r.duration).filter(x => x !== null);
  const wins = Array(8).fill(0);
  const stumbles = Array(8).fill(0), falls = Array(8).fill(0), clears = Array(8).fill(0);
  const finishSum = Array(8).fill(0), finishCount = Array(8).fill(0);
  const placeSum = Array(8).fill(0), podium = Array(8).fill(0), diffSum = Array(7).fill(0), diffSq = Array(7).fill(0);
  const items = {}, hazards = {};
  const gains = [];
  const statuses = {};
  const tripsByPlace = Array(8).fill(0), hitsByPlace = Array(8).fill(0);
  let cleanestWins = 0, afkPlace = 0, afkWins = 0, afkGap = 0, afkGapCount = 0;
  for (const r of results) {
    for (const k in r.statuses) statuses[k] = (statuses[k] || 0) + r.statuses[k];
    r.places.forEach(([g, trips, hits, time], i) => {
      tripsByPlace[i] += trips; hitsByPlace[i] += hits;
      if (g === AFK) {
        afkPlace += i + 1;
        if (i === 0) afkWins++;
        if (time !== null && r.places[0][3] !== null) { afkGap += time - r.places[0][3]; afkGapCount++; }
      }
    });
    const sortedTrips = r.places.map(p => p[1] + p[2]).sort((x, y) => x - y);
    if (r.places[0][1] + r.places[0][2] <= sortedTrips[3]) cleanestWins++;
    if (r.winnerGrade !== null) wins[r.winnerGrade]++;
    for (const [g, st, fa, cl] of r.stumbles) { stumbles[g] += st; falls[g] += fa; clears[g] += cl; }
    for (const [g, t] of r.finishTimes) if (t !== null) { finishSum[g] += t; finishCount[g]++; }
    // 변별력: 우승은 꼴찌와 2등을 구분하지 못한다. 도착 순위 전체를 쓴다(공식 순위 race.order() 그대로).
    const placeOf = Array(8).fill(0);
    r.places.forEach(([g], i) => { placeOf[g] = i + 1; placeSum[g] += i + 1; if (i < 3) podium[g]++; });
    // 같은 판의 순위는 서로 독립이 아니므로, 이웃 단계는 판마다의 순위 차이로 비교한다(쌍체).
    for (let g = 0; g < 7; g++) { const d = placeOf[g + 1] - placeOf[g]; diffSum[g] += d; diffSq[g] += d * d; }
    for (const k in r.items) items[k] = (items[k] || 0) + r.items[k];
    for (const k in r.hazards) hazards[k] = (hazards[k] || 0) + r.hazards[k];
    for (const g of r.rocketGain) gains.push(g);
  }
  const meanPlace = placeSum.map(x => x / n);
  // 이웃 단계의 판마다 순위 차이의 평균을 그 표준오차로 나눈 값. 2 이상이면 그 두 단계는 갈린 것으로 본다.
  const placeZ = diffSum.map((sum, g) => {
    const mean = sum / n, variance = (diffSq[g] / n - mean * mean) * n / Math.max(1, n - 1);
    return variance > 0 ? mean / Math.sqrt(variance / n) : 0;
  });
  const inBand = durations.filter(d => d >= 50 && d <= 60).length;
  const spreads = results.map(r => r.spread).filter(x => x !== null);
  const perRunner = (stumbles.reduce((a, b) => a + b, 0) + falls.reduce((a, b) => a + b, 0)) / (n * 8);

  // 같은 시드를 한 번 더 돌려 결과가 같은지 본다.
  let mismatched = 0;
  for (const r of results.slice(0, Math.min(20, n))) if (simulate(r.seed).signature !== r.signature) mismatched++;

  const summary = {
    games: n,
    seeds: [first, first + games - 1],
    invalidCourses: results.filter(r => !r.valid).length,
    regeneratedCourses: results.filter(r => r.regenerated > 0).length,
    undecided: results.filter(r => r.winner === null).length,
    byGoal: results.filter(r => r.reason === "goal").length,
    byTimeout: results.filter(r => r.reason === "timeout").length,
    duration: { min: round(Math.min(...durations)), p5: round(quant(durations, 0.05)), median: round(quant(durations, 0.5)), p95: round(quant(durations, 0.95)), max: round(Math.max(...durations)) },
    withinBandPct: pct(inBand, n),
    underBand: durations.filter(d => d < 50).length,
    overBand: durations.filter(d => d > 60).length,
    winPctByGrade: wins.map(w => pct(w, n)),
    leaderBefore13DiffersPct: pct(results.filter(r => r.leaderBefore13 !== r.winnerGrade).length, n),
    leaderAtHalfDiffersPct: pct(results.filter(r => r.leaderAtHalf !== r.winnerGrade).length, n),
    tripsPerRunner: round(perRunner),
    stumblesPerRaceByGrade: stumbles.map(x => round(x / n)),
    fallsPerRaceByGrade: falls.map(x => round(x / n)),
    clearsPerRaceByGrade: clears.map(x => round(x / n, 1)),
    meanPlaceByGrade: meanPlace.map(x => round(x)),
    podiumPctByGrade: podium.map(x => pct(x, n)),
    adjacentPlaceZ: placeZ.map(x => round(x, 1)),
    separatedPairs: placeZ.filter(z => z >= 2).length,
    meanFinishByGrade: finishSum.map((x, i) => finishCount[i] ? round(x / finishCount[i]) : null),
    spread: { median: round(quant(spreads, 0.5)), p95: round(quant(spreads, 0.95)), measured: spreads.length },
    climaxPct: pct(results.filter(r => r.climaxAt !== null).length, n),
    itemsUsedPerRace: Object.fromEntries(Object.entries(items).map(([k, v]) => [k, round(v / n)])),
    hazardsPerRace: Object.fromEntries(Object.entries(hazards).map(([k, v]) => [k, round(v / n)])),
    statusesPerRace: Object.fromEntries(Object.entries(statuses).map(([k, v]) => [k, round(v / n)])),
    tripsByPlace: tripsByPlace.map(x => round(x / n)),
    statusHitsByPlace: hitsByPlace.map(x => round(x / n)),
    winnerInCleanerHalfPct: pct(cleanestWins, n),
    afk: AFK === null ? null : { grade: AFK, winPct: pct(afkWins, n), meanPlace: round(afkPlace / n), meanGapToWinner: afkGapCount ? round(afkGap / afkGapCount) : null, finished: afkGapCount },
    rocketRankGain: { uses: gains.length, mean: gains.length ? round(gains.reduce((a, b) => a + b, 0) / gains.length) : null },
    repeatMismatch: mismatched
  };
  const lowest = summary.winPctByGrade[7], top = summary.winPctByGrade[0];
  const rising = summary.stumblesPerRaceByGrade.map((x, i) => x + summary.fallsPerRaceByGrade[i]);
  // 이웃 단계의 평균 순위 차이를 표준오차로 나눈 값(adjacentPlaceZ)과 z≥2 쌍 수(separatedPairs)는 기준에 넣지 않고 보고만 한다.
  // 이 값은 표본 크기에 따라 달라진다(300판 6/7쌍, 1,000판 6/7쌍, 2,000판 7/7쌍, 라운드 13 T3). 기준으로 묶으면 시드·표본 수준의 흔들림을 실패로 만든다.
  // 변별력이 무너지는 경우는 아래 단조성 기준(평균 도착 순위·넘어짐 순서)이 막는다. 얇아지는 정도만 보고 값으로 본다.
  summary.criteria = {
    "검사 실패 코스 0": summary.invalidCourses === 0,
    "승자 미결정 0": summary.undecided === 0,
    "50~60초 판 90% 이상": summary.withinBandPct >= 90,
    "제한 시간 종료 1% 이하": summary.byTimeout / n <= 0.01,
    "최하위 단계 승률 3% 이상": Math.round(lowest) >= 3,   // 승률은 정수 %로 반올림해 견준다. 하한은 8% 에서 3% 로 낮췄다(사용자 결정 2026-12-31: 아주 느긋은 사람이 확실히 이긴다, 8봇 레이스 3~5%)
    "최상위 단계 승률 15~26%(18~26% 는 지향)": Math.round(top) >= 15 && Math.round(top) <= 26,   // 사용자 결정(2026-12-21): 최상위는 선택 조건이라 15% 만 넘으면 용인한다
    // 8명 경주에서 무작위로 정해도 13초 전 선두가 우승하지 않을 확률은 87.5% 다. 문턱 50% 는 그보다 낮아 어떤 결과도 통과해(라운드 8 P4 지적) 아무것도 가려내지 못했다.
    // 무작위(12.5%)의 두 배인 25%를 넘게 선두가 이기면(= 선두≠우승자 75% 미만) 막판 역전이 사라진 것으로 보고 실패시킨다.
    "종료 13초 전 선두의 우승이 25% 이하(무작위의 두 배 이하)": summary.leaderBefore13DiffersPct >= 75,
    // 하한을 3 → 2.5 로 낮췄다(2026-12-23 사용자 결정: 장애물 수를 전체의 2/3 로 줄이고 밀집을 없앴다. 1,000판 두 번에서 2.7회).
    "토끼당 넘어짐·추락 평균 2.5~9회": perRunner >= 2.5 && perRunner <= 9,
    "실력이 낮을수록 많이 넘어진다": rising[7] > rising[0] && rising[4] > rising[1],
    "실력 단계 순서대로 평균 도착 순위가 나빠진다": meanPlace.every((m, i) => i === 0 || m > meanPlace[i - 1]),
    // 위 기준은 부호만 본다. 두 단계의 실력이 완전히 같아져도 표본 잡음으로 부호가 절반은 맞아 통과한다(라운드 14 T3·P4·P7: z=0.1, 5.43 대 5.45 가 통과).
    // 그래서 이웃 단계의 평균 순위 차이가 표준오차의 0.5배(현재 최소 1.5배) 이상이어야 한다. 0.5 는 표본 흔들림보다 한참 낮은 문턱이라 시드·표본 수준의 편차로는 실패하지 않는다.
    "이웃 단계의 평균 순위 차이가 모두 표준오차의 0.5배 이상": placeZ.every(z => Math.round(z * 10) / 10 >= 0.5),
    "1위와 8위 도착 간격 중앙값 8초 이내": summary.spread.median !== null && summary.spread.median <= 8,
    "같은 시드 두 번 실행 일치": mismatched === 0
  };
  // 맵 코스(MAP)는 판 길이가 기본 코스와 달라 50~60초 밴드가 맞지 않는다(sherbet-peak 은 중앙 약 48초, R52 §8.2). 그 기준은 기본 코스에서만 잰다.
  if (MAP) delete summary.criteria["50~60초 판 90% 이상"];

  console.log("대전 " + n + "판 (시드 " + first + "~" + (first + games - 1) + ", 워커 " + workers + "개)");
  console.log("  판 길이 최소/5%/중앙/95%/최대: " + Object.values(summary.duration).join(" / ") + "초");
  console.log("  50~60초 " + summary.withinBandPct + "% (50초 미만 " + summary.underBand + "판, 60초 초과 " + summary.overBand + "판), GOAL " + summary.byGoal + " / 제한 시간 " + summary.byTimeout);
  console.log("  실력 단계별 승률(최상위→최하위): " + summary.winPctByGrade.join(" · ") + "%");
  console.log("  종료 13초 전 선두≠우승자 " + summary.leaderBefore13DiffersPct + "%, 중간 시점 선두≠우승자 " + summary.leaderAtHalfDiffersPct + "%");
  console.log("  토끼당 넘어짐·추락 " + summary.tripsPerRunner + "회. 단계별 넘어짐 " + summary.stumblesPerRaceByGrade.join(" · ") + " / 추락 " + summary.fallsPerRaceByGrade.join(" · "));
  console.log("  단계별 평균 도착 순위: " + summary.meanPlaceByGrade.join(" · ") + " / 3등 안에 든 비율 " + summary.podiumPctByGrade.join(" · ") + "%");
  console.log("  이웃 단계의 평균 순위 차이(표준오차의 몇 배): " + summary.adjacentPlaceZ.join(" · ") + " → 갈린 쌍 " + summary.separatedPairs + "/7");
  console.log("  단계별 평균 완주 시간: " + summary.meanFinishByGrade.join(" · "));
  console.log("  1위와 8위 도착 간격 중앙값 " + summary.spread.median + "초, 95% " + summary.spread.p95 + "초 (전원 완주 " + summary.spread.measured + "판)");
  console.log("  판당 아이템 사용: " + JSON.stringify(summary.itemsUsedPerRace));
  console.log("  판당 방해물: " + JSON.stringify(summary.hazardsPerRace) + ", 클라이맥스 " + summary.climaxPct + "%");
  console.log("  판당 상태이상: " + JSON.stringify(summary.statusesPerRace));
  console.log("  도착 순서별 넘어짐·추락(1등→8등): " + summary.tripsByPlace.join(" · ") + " / 당한 상태이상: " + summary.statusHitsByPlace.join(" · "));
  console.log("  우승자가 실수·피격이 적은 쪽 절반이었던 판 " + summary.winnerInCleanerHalfPct + "%");
  if (summary.afk) console.log("  무반응 토끼(단계 " + AFK + "): 우승 " + summary.afk.winPct + "%, 평균 " + summary.afk.meanPlace + "등, 우승자와의 간격 평균 " + summary.afk.meanGapToWinner + "초 (완주 " + summary.afk.finished + "판)");
  console.log("  로켓 " + summary.rocketRankGain.uses + "회, 평균 순위 상승 " + summary.rocketRankGain.mean + "칸");
  console.log("  다시 만든 코스 " + summary.regeneratedCourses + "개, 반복 실행 불일치 " + summary.repeatMismatch + "건");
  let failed = 0;
  for (const [name, ok] of Object.entries(summary.criteria)) { if (!ok) failed++; console.log("  " + (ok ? "합격" : "미달") + "  " + name); }
  if (outFile) writeFileSync(resolve(outFile), JSON.stringify(summary, null, 2) + "\n");
  process.exit(failed ? 1 : 0);
}).catch(error => { console.error(error); process.exit(2); });

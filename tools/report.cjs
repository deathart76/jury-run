"use strict";
// README 의 "현재 수치" 절을 도구 출력으로 만든다. 손으로 옮겨 적다가 문서와 코드가 어긋나는 것을 막는다.
// 실행: node tools/report.cjs          검사 다섯 개와 코스 1,000개·대전 1,000판을 모두 돌리고 README 를 고친다(10분쯤 걸린다)
//       node tools/report.cjs --render  돌리지 않고 저장된 결과 파일(tools/*-results.json)로 README 만 다시 쓴다
//       node tools/report.cjs --check   README 의 절이 저장된 결과와 같은지, 저장된 검사 결과에 실패가 없는지, 그 결과가 지금 소스에서 나온 것인지 본다(어느 쪽이든 어긋나면 종료 코드 1)
//                                       검사를 돌리지는 않는다. 소스를 고친 뒤에는 node tools/report.cjs 로 다시 돌려야 통과한다(저장된 결과가 옛 소스의 것이면 "오래됨"으로 실패한다)
// 종료 코드: 0 = 문서 동기화와 모든 검사 합격, 1 = 문서가 어긋났거나 검사·시뮬레이터가 실패했거나 저장된 결과가 오래됨, 2 = README 표시 없음
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { existsSync, readFileSync, readdirSync, statSync, writeFileSync } = require("node:fs");
const { resolve, join } = require("node:path");
const { RULES, HZ } = require("../core/dash.js");

const root = resolve(__dirname, "..");
const file = name => resolve(__dirname, name);
const mode = process.argv[2] || "";
const BEGIN = "<!-- report:begin (tools/report.cjs 가 쓴다. 손으로 고치지 않는다) -->";
const END = "<!-- report:end -->";

// 검사 결과가 어느 소스에서 나왔는지 알리는 지문. 검사기가 읽는 입력 전부(게임 코드 core·base·dash, 검사기·시뮬레이터·자산 생성기 tools, 캐릭터 자산 assets, 3자 라이브러리 vendor)를
// 하위 폴더까지 이름순으로 돌며 파일 내용을 해시한다. 확장자는 가리지 않는다(라운드 10: .mjs 생성기와 assets·vendor 가 지문 밖이라 캐릭터 그림을 고쳐도 --check 가 초록이었다).
// 뺄 것은 둘이다. report.cjs 자신(이 파일을 고칠 때마다 10분짜리 전체 실행을 강요하지 않으려는 것)과, 검사의 출력물인 tools/*-results.json(check-results.json 은 이 지문을 담고 있어 순환이 된다).
const FINGERPRINT_DIRS = ["core", "base", "dash", "tools", "assets", "vendor", "dev"];
function sourceFingerprint() {
  const files = [];
  const walk = rel => {
    const abs = resolve(root, rel);
    if (!existsSync(abs)) { console.error("지문 대상 폴더가 없습니다: " + rel + " (report.cjs 의 FINGERPRINT_DIRS 를 확인하세요)"); process.exit(2); }
    for (const name of readdirSync(abs).sort()) {
      const child = join(rel, name);
      if (name === ".DS_Store") continue;
      if (statSync(resolve(root, child)).isDirectory()) { walk(child); continue; }
      if (child === join("tools", "report.cjs") || /^tools[\\/][^\\/]+-results\.json$/.test(child)) continue;
      files.push(child);
    }
  };
  for (const dir of FINGERPRINT_DIRS) walk(dir);
  if (!files.length) { console.error("지문을 만들 파일이 하나도 없습니다."); process.exit(2); }
  const h = createHash("sha256");
  for (const f of files) h.update(f + "\0").update(readFileSync(resolve(root, f))).update("\0");
  return h.digest("hex").slice(0, 16);
}

// 검사 도구와, 출력에서 통과·실패 건수를 읽는 방법.
const CHECKS = [
  { key: "base", label: "기반·물리", args: ["tools/check-base.cjs"] },
  { key: "rules", label: "규칙", args: ["tools/check-dash-rules.cjs"] },
  { key: "character", label: "캐릭터", args: ["tools/check-character.cjs"] },
  { key: "track", label: "트랙(시드 200개)", args: ["tools/check-track.cjs", "200", "1"] },
  { key: "course", label: "코스(시드 1,000개)", args: ["tools/check-dash-course.cjs", "1000", "1", "tools/course-results.json"] },
  { key: "hud", label: "안내 화면(dev)", args: ["tools/check-dev-hud.cjs"] }
];
// 저장된 결과에 반드시 있어야 하는 항목. CHECKS 에서 파생하지 않고 따로 적는다 — 파생하면 CHECKS 에서 검사를 지울 때 기대 목록도 같이 줄어 아무 신호가 없다.
// 검사를 일부러 더하거나 빼면 이 목록도 함께 고친다.
const REQUIRED_KEYS = ["base", "rules", "character", "track", "course", "hud", "simulate"];

function runAll() {
  const checks = {};
  for (const c of CHECKS) {
    console.log("실행: node " + c.args.join(" "));
    const r = spawnSync(process.execPath, c.args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    const text = r.stdout || "";
    const pass = /통과 (\d+)건/.exec(text), fail = /실패 (\d+)건/.exec(text);
    const extra = {};
    const parts = /조각 수: 평균 (\d+), 최대 (\d+)/.exec(text);
    if (parts) { extra.partsMean = Number(parts[1]); extra.partsMax = Number(parts[2]); }
    checks[c.key] = Object.assign({ passed: pass ? Number(pass[1]) : null, failed: fail ? Number(fail[1]) : null, exit: r.status }, extra);
  }
  console.log("실행: node tools/dash-simulate.cjs 1000 1 tools/simulation-results.json");
  const sim = spawnSync(process.execPath, ["tools/dash-simulate.cjs", "1000", "1", "tools/simulation-results.json"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  checks.simulate = { exit: sim.status };
  const simPass = (sim.stdout || "").match(/^\s+합격\s/gm), simMiss = (sim.stdout || "").match(/^\s+미달\s/gm);
  if (simPass || simMiss) { checks.simulate.passed = simPass ? simPass.length : 0; checks.simulate.failed = simMiss ? simMiss.length : 0; }
  writeFileSync(file("check-results.json"), JSON.stringify(Object.assign({ node: process.version, date: new Date().toISOString().slice(0, 10), sourceFingerprint: sourceFingerprint() }, checks), null, 2) + "\n");
}

// 저장된 검사 결과에서 실패를 모은다. 종료 코드가 0 이 아니거나 실패 건수가 0 보다 크면 실패다.
// (코스 검사는 출력에 "통과 N건" 이 없어 passed 가 null 이다 — null 은 실패로 보지 않고 종료 코드만 본다.)
function failedChecks(checks) {
  const names = [];
  for (const [key, r] of Object.entries(checks)) {
    if (!r || typeof r !== "object") continue;
    if ((typeof r.exit === "number" && r.exit !== 0) || (typeof r.failed === "number" && r.failed > 0)) names.push(key);
  }
  return names;
}

function render() {
  const checks = JSON.parse(readFileSync(file("check-results.json"), "utf8"));
  const sim = JSON.parse(readFileSync(file("simulation-results.json"), "utf8"));
  const course = JSON.parse(readFileSync(file("course-results.json"), "utf8"));
  const windows = course.pieceWindowsMs.flatMap(p => Object.values(p.speeds)).filter(x => typeof x === "number");
  const criteria = Object.entries(sim.criteria);
  const missed = criteria.filter(([, ok]) => !ok).map(([name]) => name);
  const trips = sim.stumblesPerRaceByGrade.map((x, i) => Math.round((x + sim.fallsPerRaceByGrade[i]) * 100) / 100);
  const list = o => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + " " + v).join(", ");
  const lines = [];
  lines.push(BEGIN);
  lines.push("측정일 " + checks.date + ", Node " + checks.node + ". 이 절의 숫자가 지금 코드의 값이다. 아래 절들의 숫자는 그 절을 쓴 시점의 기록이다.");
  lines.push("");
  lines.push("| 검사 | 통과 | 실패 |");
  lines.push("|---|---:|---:|");
  for (const c of CHECKS) {
    const r = checks[c.key];
    if (c.key === "course") lines.push("| " + c.label + " | 코스 " + (course.courses - course.invalid) + "개 | " + course.failures.length + "건 |");
    else if (!r) lines.push("| " + c.label + " | 결과 없음 | 결과 없음 |");   // 빠진 항목은 --check 가 "빠진 항목" 으로 따로 알린다
    else lines.push("| " + c.label + " | " + r.passed + "건 | " + r.failed + "건 |");
  }
  lines.push("");
  lines.push("코스(시드 " + course.seeds.join("~") + ", [원본](tools/course-results.json)):");
  lines.push("");
  lines.push("| 항목 | 값 |");
  lines.push("|---|---:|");
  lines.push("| 다시 만든 코스 / 1등급 대체 코스 | " + course.regenerated + "개(최대 " + course.regeneratedMax + "회) / " + course.safeFallback + "개 |");
  lines.push("| 조각 수 최소 / 중앙 / 최대 | " + [course.pieces.min, course.pieces.median, course.pieces.max].join(" / ") + " |");
  lines.push("| 장애물 수 최소 / 중앙 / 최대 | " + [course.obstacles.min, course.obstacles.median, course.obstacles.max].join(" / ") + " |");
  lines.push("| 마지막 장애물이 끝나는 위치 | " + [course.lastObstacleEnd.min, course.lastObstacleEnd.median, course.lastObstacleEnd.max].map(x => x.toFixed(1)).join(" / ") + "m |");
  lines.push("| 조각별 가장 좁은 통과 구간(조각을 가장 좁게 놓았을 때) | " + Math.min(...windows) + "ms ~ " + Math.max(...windows) + "ms |");
  lines.push("| 구덩이 위에 놓인 풍선 줄 | " + course.rowsOverPit + "개 |");
  lines.push("| 코스 하나를 만드는 시간(데스크톱 Node) | " + course.msPerCourse + "ms |");
  lines.push("| 만드는 동안: 간격을 넓혀 다시 놓음 / 등급을 낮춰 뽑음 / 못 놓고 건너뜀 / 남은 길이 모자라 끝냄 | " + [course.build.retried, course.build.lowered, course.build.skipped, course.build.stopped].join(" / ") + "회 |");
  lines.push("| 장애물 종류별 개수 | " + list(course.typeUse) + " |");
  lines.push("| 트랙 조각 수 평균 / 최대(시드 200개) | " + checks.track.partsMean + " / " + checks.track.partsMax + " |");
  lines.push("");
  lines.push("대전(시드 " + sim.seeds.join("~") + ", " + sim.games + "판, [원본](tools/simulation-results.json)):");
  lines.push("");
  lines.push("| 항목 | 값 |");
  lines.push("|---|---:|");
  lines.push("| 판 길이 최소 / 5% / 중앙 / 95% / 최대 | " + Object.values(sim.duration).join(" / ") + "초 |");
  lines.push("| 50~60초 안에 끝난 판 | " + sim.withinBandPct + "%(50초 미만 " + sim.underBand + "판, 60초 초과 " + sim.overBand + "판) |");
  lines.push("| 실력 단계별 승률(최상위 → 최하위) | " + sim.winPctByGrade.join(" · ") + "% |");
  lines.push("| 실력 단계별 평균 도착 순위 | " + sim.meanPlaceByGrade.join(" · ") + " |");
  lines.push("| 실력 단계별 3등 안에 든 비율 | " + sim.podiumPctByGrade.join(" · ") + "% |");
  lines.push("| 이웃 단계의 평균 순위 차이(표준오차의 몇 배) | " + sim.adjacentPlaceZ.join(" · ") + " (2 이상 " + sim.separatedPairs + "/7쌍) |");
  lines.push("| 종료 13초 전 선두 ≠ 우승자 | " + sim.leaderBefore13DiffersPct + "% |");
  lines.push("| 토끼당 넘어짐·추락 | " + sim.tripsPerRunner + "회(단계별 " + trips.join(" · ") + ") |");
  lines.push("| 1위와 8위 도착 간격 중앙값 / 95% | " + sim.spread.median + " / " + sim.spread.p95 + "초 |");
  lines.push("| 판당 아이템 사용 | " + list(sim.itemsUsedPerRace) + " |");
  lines.push("| 판당 방해물 | " + list(sim.hazardsPerRace) + " |");
  lines.push("| 판당 상태이상 | " + list(sim.statusesPerRace) + " |");
  lines.push("| 스턴 길이(기본 / 코코넛 / 건전지), 미끄러짐 | " + [RULES.stunTicks, RULES.coconutStunTicks, RULES.batteryStunTicks].map(n => +(n / HZ).toFixed(2)).join(" / ") + "초, " + +(RULES.slipTicks / HZ).toFixed(2) + "초 |");
  lines.push("| 로켓 한 번의 평균 순위 상승 | " + sim.rocketRankGain.mean + "칸(" + sim.rocketRankGain.uses + "회) |");
  lines.push("| 우승자가 실수·피격이 적은 쪽 절반이었던 판 | " + sim.winnerInCleanerHalfPct + "% |");
  lines.push("| 다시 만든 코스 / 반복 실행 불일치 | " + sim.regeneratedCourses + " / " + sim.repeatMismatch + "건 |");
  lines.push("| 합격 기준 | " + (criteria.length - missed.length) + " / " + criteria.length + (missed.length ? " (미달: " + missed.join(", ") + ")" : "") + " |");
  lines.push(END);
  return lines.join("\n");
}

if (mode !== "--render" && mode !== "--check") runAll();
const storedChecks = JSON.parse(readFileSync(file("check-results.json"), "utf8"));
const bad = failedChecks(storedChecks);
// 저장된 결과가 지금 소스에서 나온 것인가. 지문이 없거나 다르면 결과는 옛 소스의 것이다.
const stale = storedChecks.sourceFingerprint !== sourceFingerprint();
// 저장된 결과에 검사 항목이 모두 있는가. 검사 하나를 CHECKS 에서 지우고 --render 만 해도 행이 조용히 사라지는 것을 막는다.
// REQUIRED_KEYS 는 CHECKS 에서 파생하지 않은 고정 목록이다(위 주석). CHECKS 와 어긋나도 알린다.
const missing = REQUIRED_KEYS.filter(k => !storedChecks[k] || typeof storedChecks[k].exit !== "number");
const unlisted = CHECKS.map(c => c.key).filter(k => !REQUIRED_KEYS.includes(k)).concat(REQUIRED_KEYS.filter(k => k !== "simulate" && !CHECKS.some(c => c.key === k)));
// 검사 항목의 통과·실패 건수는 숫자여야 한다. null·빈칸이 README 에 "null건" 으로 적히고 초록이 되는 것을 막는다(코스는 건수 대신 course-results.json 을 본다).
const badNumbers = REQUIRED_KEYS.filter(k => k !== "simulate" && k !== "course" && storedChecks[k] && !(Number.isInteger(storedChecks[k].passed) && Number.isInteger(storedChecks[k].failed)));
// 코스 실패는 README 의 코스 행에 적히는 값이다. 코스 검사만 다시 돌린 뒤 --render 하는 경로에서도 실패가 초록으로 통과하지 않게 직접 본다.
const courseStored = JSON.parse(readFileSync(file("course-results.json"), "utf8"));
const courseFailures = Array.isArray(courseStored.failures) ? courseStored.failures.length : NaN;
// 시뮬레이션 합격 기준. dash-simulate.cjs 가 미달을 찍어 exit 1 이어도 저장된 check-results.json 의 simulate.exit 는 그때의 값이라,
// 결과 파일(simulation-results.json)의 기준을 직접 보지 않으면 미달이 README 에 적힌 채 초록이 된다(라운드 12 T6·P4·P7).
// 기준이 비어 있거나 모자라도(criteria = {} → "0 / 0") 실패다. 값은 정확히 true 여야 합격이다.
// 필요한 기준은 개수가 아니라 이름 목록으로 고정한다(라운드 14 T6: 개수 12 를 하드코딩하면 기준을 하나 지우고 다른 걸 더해도 통과한다). dash-simulate.cjs 의 criteria 와 같은 이름이어야 하며,
// 기준을 일부러 더하거나 빼거나 이름을 바꾸면 이 목록도 함께 고친다(REQUIRED_KEYS 와 같은 규칙).
const REQUIRED_CRITERIA = [
  "검사 실패 코스 0", "승자 미결정 0", "50~60초 판 90% 이상", "제한 시간 종료 1% 이하", "최하위 단계 승률 8% 이상", "최상위 단계 승률 15~26%(18~26% 는 지향)",
  "종료 13초 전 선두의 우승이 25% 이하(무작위의 두 배 이하)", "토끼당 넘어짐·추락 평균 2.5~9회", "실력이 낮을수록 많이 넘어진다",
  "실력 단계 순서대로 평균 도착 순위가 나빠진다", "이웃 단계의 평균 순위 차이가 모두 표준오차의 0.5배 이상", "1위와 8위 도착 간격 중앙값 8초 이내", "같은 시드 두 번 실행 일치"
];
const simStored = JSON.parse(readFileSync(file("simulation-results.json"), "utf8"));
const criteriaEntries = simStored.criteria && typeof simStored.criteria === "object" ? Object.entries(simStored.criteria) : [];
const criteriaMissed = criteriaEntries.filter(([, ok]) => ok !== true).map(([name]) => name);
const criteriaAbsent = REQUIRED_CRITERIA.filter(name => !criteriaEntries.some(([n]) => n === name));
const criteriaProblem = criteriaAbsent.length ? "필요한 합격 기준이 없다: " + criteriaAbsent.join(", ") : criteriaMissed.length ? "미달: " + criteriaMissed.join(", ") : "";
const block = render();
// 값이 비어 "undefined"·"NaN"·"null" 이나 빈 칸이 README 에 그대로 적히면 거부한다.
if (/undefined|NaN|Infinity|\bnull\b|\|[ \t]*\|/.test(block)) { console.error("README 에 쓸 수치 절에 undefined·NaN·Infinity·null 또는 빈 칸이 있습니다. 저장된 결과 파일(tools/*-results.json)을 확인하세요."); process.exit(1); }
const readme = resolve(root, "README.md");
const text = readFileSync(readme, "utf8");
const a = text.indexOf(BEGIN), b = text.indexOf(END);
if (a < 0 || b < 0) { console.error("README.md 에 report:begin / report:end 표시가 없습니다."); process.exit(2); }
const next = text.slice(0, a) + block + text.slice(b + END.length);
if (mode === "--check") {
  console.log(next === text ? "README 의 현재 수치가 저장된 결과와 같습니다." : "README 의 현재 수치가 저장된 결과와 다릅니다. node tools/report.cjs --render 로 다시 쓰세요.");
  if (bad.length) console.log("저장된 검사 결과에 실패가 있습니다: " + bad.join(", "));
  if (missing.length) console.log("저장된 검사 결과에 빠진 항목이 있습니다: " + missing.join(", ") + ". node tools/report.cjs 로 검사를 다시 돌리세요.");
  if (unlisted.length) console.log("CHECKS 와 REQUIRED_KEYS 가 어긋납니다: " + unlisted.join(", ") + ". 검사를 일부러 더하거나 뺐다면 두 목록을 함께 고치세요.");
  if (badNumbers.length) console.log("저장된 검사 결과의 통과·실패 건수가 숫자가 아닙니다: " + badNumbers.join(", ") + ".");
  if (criteriaProblem) console.log("시뮬레이션 합격 기준 문제: " + criteriaProblem + ".");
  if (courseFailures !== 0) console.log("코스 검사에 실패가 있거나 결과가 올바르지 않습니다(failures: " + (Number.isNaN(courseFailures) ? "없음" : courseFailures + "건") + ").");
  if (stale) console.log("저장된 검사 결과가 오래됐습니다. " + FINGERPRINT_DIRS.join("·") + " 안의 파일이 결과를 만든 뒤에 바뀌었습니다. node tools/report.cjs 로 검사를 다시 돌리세요.");
  process.exit(next === text && !bad.length && !stale && !missing.length && !unlisted.length && !badNumbers.length && courseFailures === 0 && !criteriaProblem ? 0 : 1);
}
writeFileSync(readme, next);
console.log("README.md 의 현재 수치 절을 다시 썼습니다.");
const writeProblems = bad.concat(missing.map(k => "빠짐:" + k), unlisted.map(k => "목록 불일치:" + k), badNumbers.map(k => "숫자 아님:" + k), courseFailures === 0 ? [] : ["코스 실패 " + courseFailures], criteriaProblem ? ["시뮬레이션 기준(" + criteriaProblem + ")"] : []);
if (writeProblems.length) { console.error("검사·시뮬레이터 실패: " + writeProblems.join(", ") + " (README 는 다시 썼지만 종료 코드는 1 입니다)"); process.exit(1); }

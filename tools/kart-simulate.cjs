"use strict";
// 화면 없는 주행 시뮬레이션 (advance-plan.md 3부, 4.4절 4번). 실력이 다른 자동 조종 여덟 대를 함께 출발시켜
// 실력 단계별 승률, 갈림길 선택 비율, 부스터 사용 수, 추락 수를 본다. 게임을 모른다(kart/ 모듈만 쓴다).
// 실행: node tools/kart-simulate.cjs [판수=1000] [시작 시드=1] [코스 모듈 경로=kart/sample.js] [내보낸 이름=course]
// 따라잡기는 모듈의 손잡이 가운데 셋만 쓴다: 뒤따라가기 충전(pack.draft), 선두일수록 낮은 속도 상한(아래 HEADWIND), 조향 보조(단계별).
const path = require("node:path");
const Course = require("../kart/course.js");
const Drive = require("../kart/drive.js");
const Boost = require("../kart/boost.js");
const Pack = require("../kart/pack.js");
const Line = require("../kart/line.js");
const Base = require("../base/sim.js");

const games = Number(process.argv[2] || 1000);
const first = Number(process.argv[3] || 1);
const file = process.argv[4] ? path.resolve(process.argv[4]) : path.join(__dirname, "../kart/sample.js");
const course = Course.build(require(file)[process.argv[5] || "course"]);
const line = Line.solve(course);
const N = 8;
const skills = Line.skills(N);
// 시뮬레이션의 기본 따라잡기 값(게임은 자기 값을 쓴다): 순위별로 깎는 최고 속도(m/s), 실력 단계별 조향 보조(숙련된 쪽은 끈다)
const HEADWIND = [0.6, 0.4, 0.25, 0.1, 0, 0, 0, 0];
const ASSIST = [0, 0, 0, 1, 1, 2, 2, 2];
const LIMIT = 300 * 60;
const forks = course.ids.filter(id => course.edges[id].fork);

const stat = skills.map(() => ({ wins: 0, time: 0, done: 0, falls: 0, used: 0, short: 0, forks: 0 }));
let stuck = 0;
const gaps = [];

for (let g = 0; g < games; g++) {
  const seed = (first + g) >>> 0;
  const order = Array.from({ length: N }, (_, i) => i);
  Base.shuffle(order, Base.random((seed ^ 0x6b43a9b5) >>> 0));          // 출발 자리는 시드로 섞는다
  const grid = Course.grid(course, N);
  const cars = skills.map((skill, i) => Drive.create(Object.assign({ assist: ASSIST[i], ext: { skill: i } }, grid[order[i]])));
  const memos = cars.map(() => Line.memo());
  const rnds = cars.map((_, i) => Base.random((seed * 2654435761 + i * 40503) >>> 0));
  const ranked = [];
  const env = { speedLimit: car => Drive.TUNE.cruise + (car.boostT > 0 ? Drive.TUNE.boostAdd : 0) - HEADWIND[car.rank || 0] };
  let t = 0, winner = -1, left = N, firstT = 0, lastT = 0;
  while (left > 0 && t < LIMIT) {
    Pack.rank(cars, course, ranked);
    for (let i = 0; i < N; i++) {
      const car = cars[i];
      if (car.done) continue;
      Pack.draft(car, cars);
      const c = Line.control(car, line, course, skills[i], rnds[i], memos[i]);
      const b = Boost.step(car, c.held);
      if (b === 1) stat[i].used++;
      const from = car.edge;
      const ev = Drive.step(car, { steer: c.steer, drift: b === 2 }, course, env);
      if (ev === "left" || ev === "right") { stat[i].forks++; if ((ev === "left" ? 0 : 1) !== course.edges[from].safe) stat[i].short++; }
      if (car.done) {
        car.finishT = t + 1;
        left--;
        stat[i].time += (t + 1) / 60; stat[i].done++;
        // 같은 틱에 여럿이 들어오면 출발 자리 번호(시드로 섞은 것)가 작은 쪽을 우승으로 친다(목록 순서로 치면 앞 단계가 늘 이긴다)
        if (winner < 0 || (firstT === t + 1 && order[i] < order[winner])) { winner = i; firstT = t + 1; }
        lastT = t + 1;
      }
    }
    t++;
  }
  if (winner < 0) { stuck++; continue; }
  stat[winner].wins++;
  for (let i = 0; i < N; i++) stat[i].falls += cars[i].falls;
  gaps.push((lastT - firstT) / 60);
}

const pct = x => (100 * x / games).toFixed(1).padStart(5) + "%";
console.log("주행 시뮬레이션: " + games + "판 (시드 " + first + "~" + (first + games - 1) + "), 코스 " + path.relative(process.cwd(), file) + ", 기대 시간 " + course.total.toFixed(1) + "초, 갈림 " + forks.length + "곳");
console.log("단계 | 승률   | 평균 도착(초) | 추락/판 | 부스터/판 | 짧은 길 선택");
stat.forEach((s, i) => {
  console.log(String(i).padStart(4) + " | " + pct(s.wins) + " | " + (s.done ? (s.time / s.done).toFixed(2) : "-").padStart(12) + " | " + (s.falls / games).toFixed(2).padStart(7) + " | " + (s.used / games).toFixed(2).padStart(9) + " | " + (s.forks ? (100 * s.short / s.forks).toFixed(0) + "%" : "-").padStart(6));
});
gaps.sort((a, b) => a - b);
const wins = stat.map(s => 100 * s.wins / games);
console.log("최상위 " + wins[0].toFixed(1) + "% · 최하위 " + wins[N - 1].toFixed(1) + "% · 1위와 꼴찌의 도착 간격 중앙값 " + (gaps.length ? gaps[gaps.length >> 1].toFixed(2) : "-") + "초 · 끝나지 않은 판 " + stuck);

// 무리 계산 (advance-plan.md 2.5·2.6절, 3부): 순위, 선두와의 거리, 뒤따라가기 판정, 따라잡기 손잡이 조회.
//
// "얼마나 왔는가"는 course.progress(결승까지의 기대 시간 가운데 지나온 몫, 초)로 잰다. 갈림길에서도 서로 비교할 수 있다.
// 이 모듈이 다루는 차끼리의 일은 뒤따라가기뿐이다. 차끼리 부딪혀 밀리는 것은 bump.js 가 맡는다(쓰는 게임만 부른다).
// 이 모듈은 게임을 모른다. 난수를 쓰지 않는다. 의존: kart/course.js 하나.
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const api = factory(node ? require("./course.js") : root.KartCourse);
  if (node) module.exports = api;
  else root.KartPack = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (Course) {
  "use strict";

  const TUNE = Object.freeze({
    dt: 1 / 60,
    draftLen: 6,      // 앞차 뒤 이 거리(m) 안
    draftWide: 0.8    // 옆으로 이 거리(m) 안이면 뒤따라가는 것이다
  });

  // 순위를 매긴다. 차마다 prog(지나온 몫, 초)와 rank(0 이 선두)를 적고, 앞선 순서대로의 목록을 돌려준다.
  // 결승한 차는 먼저 들어온 순서(finishT 가 작은 쪽)가 앞이고, 같으면 목록의 앞쪽이 앞이다.
  function rank(cars, course, out) {
    const order = out || [];
    order.length = 0;
    for (let i = 0; i < cars.length; i++) { cars[i].prog = Course.progress(course, cars[i]); order.push(cars[i]); }
    const at = new Map(cars.map((c, i) => [c, i]));
    order.sort((a, b) => {
      if (a.done !== b.done) return a.done ? -1 : 1;
      if (a.done && a.finishT !== b.finishT) return (a.finishT || 0) - (b.finishT || 0);
      if (a.prog !== b.prog) return b.prog - a.prog;
      return at.get(a) - at.get(b);
    });
    order.forEach((c, i) => { c.rank = i; });
    return order;
  }

  // 선두와의 거리(초). rank 를 먼저 불러 prog 가 적혀 있어야 한다
  function gapToLeader(car, order) {
    return order.length ? Math.max(0, order[0].prog - car.prog) : 0;
  }

  // 뒤따라가기: 같은 길 조각에서 앞차 뒤 가까이에 붙어 있는가. 붙어 있으면 draftT(초)가 쌓이고 아니면 0 으로 돌아간다(boost.js 가 이 값으로 충전한다).
  function draft(car, cars, tune) {
    const P = tune || TUNE;
    let on = false;
    if (!car.done && !(car.fallT > 0)) {
      for (const o of cars) {
        if (o === car || o.done || o.fallT > 0 || o.edge !== car.edge) continue;
        const ahead = o.s - car.s;
        if (ahead > 0.5 && ahead <= P.draftLen && Math.abs(o.d - car.d) <= P.draftWide) { on = true; break; }
      }
    }
    car.draftT = on ? car.draftT + P.dt : 0;
    return on;
  }

  // 따라잡기 손잡이 조회. table = [[거리 상한(초), 값], ...](상한이 작은 것부터). 선두와의 거리가 상한 이하인 첫 줄의 값을 돌려준다(없으면 마지막 줄).
  function tuning(table, gap) {
    for (const row of table) if (gap <= row[0]) return row[1];
    return table[table.length - 1][1];
  }

  return { TUNE, rank, gapToLeader, draft, tuning };
});

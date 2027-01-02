// 차끼리의 충돌: 옆으로 밀기 (advance-plan.md 2.7절).
//
// 두 차가 앞뒤로 가깝고(long) 옆으로 겹치면(wide) 서로 옆으로 밀려난다. 앞으로 가는 속도는 잃지 않는다.
// 밀림은 차마다 따로, "그 틱을 돌리기 전의 자리"만으로 정한다(shove). 그래서
//   - 어느 차부터 계산해도 결과가 같고(두 차가 받는 밀림은 같은 자리에서 나온 짝이다),
//   - 한 대만 되돌려 다시 계산할 때도(netinput.js 의 replay) 다른 차들의 보관된 자리로 같은 값을 다시 낼 수 있다.
// 정한 밀림(m)은 drive.js 의 step 에 input.push 로 넘긴다. 이 모듈은 차를 옮기지 않는다.
//
//   세기       겹친 만큼. 한 틱에 rate·dt 까지다(빠르게 스쳐 지나가면 덜 밀리고 잠깐 겹친다). 앞뒤로 멀수록 약하다(long 에서 0)
//   몫         나란하면 반씩, 앞선 차가 덜 밀린다(lead). 뒤에서 비집고 들어오는 쪽이 더 비킨다
//   가장자리   밀려서는 길 가장자리 guard 안쪽으로 들어가지 않는다(밀려서 난간을 긁거나 길 밖으로 떨어지지 않는다). 갈림 쐐기 안으로도 밀려 들어가지 않는다.
//              상대가 그렇게 막혀 못 밀리는 몫은 이쪽이 받는다(가장자리에 붙은 차를 밀면 민 쪽이 밀려난다)
//   대상       같은 길 조각의 차끼리, 그리고 이어진 두 조각(앞 조각의 끝과 다음 조각의 처음)의 차끼리. 갈라진 두 길의 차끼리는 부딪히지 않는다
//   높이       보지 않는다. 차의 몸을 기둥으로 본다(뛰거나 나는 차를 빼려면 쓰는 쪽이 solid 로 뺀다)
// 이 모듈은 게임을 모른다(부딪히는 차인지는 solid 로 묻는다). 난수를 쓰지 않는다. 의존: kart/course.js 하나.
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const api = factory(node ? require("./course.js") : root.KartCourse);
  if (node) module.exports = api;
  else root.KartBump = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (Course) {
  "use strict";

  // 손잡이(모두 초안이다). shove 의 tune 으로 다른 값을 줄 수 있다.
  const TUNE = Object.freeze({
    dt: 1 / 60,
    wide: 0.8,     // 옆으로 이 거리(m)보다 가까우면 밀린다(두 몸의 반폭을 더한 값)
    long: 1.2,     // 앞뒤로 이 거리(m) 안에서만 밀린다
    rate: 6,       // 밀려나는 빠르기의 상한(m/s)
    lead: 0.3,     // 앞선 차가 덜 밀리는 정도: 0 이면 늘 반씩, 0.5 면 long 만큼 앞선 차는 밀리지 않는다
    guard: 0.3     // 밀려서는 길 가장자리에서 이 안쪽(m)으로 들어가지 않는다
  });

  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const HERE = {}, REL = { along: 0, side: 0 };   // 틱마다 다시 쓰는 조회 결과(새로 만들지 않는다)
  // 부딪히는 차(기본): 달리고 있는 차. 결승한 차, 떨어져 복귀를 기다리는 차, 출발을 놓쳐 멈춘 차는 지나쳐 간다
  const SOLID = car => !car.done && !(car.fallT > 0) && !(car.stall > 0);

  // 조각 e 의 끝에서 조각 to 로 넘어갈 때 옆 자리에 더해지는 값(course.advance 와 같은 셈). 이어지지 않으면 null
  function hop(e, to) {
    if (e.fork) { const i = e.fork.indexOf(to); return i < 0 ? null : -e.forkAt[i]; }
    return e.to === to ? e.join : null;
  }

  // a 에서 본 b 의 자리: out.along(b 가 앞이면 양수, m), out.side(b 가 오른쪽이면 양수, m). 서로 닿을 수 없는 조각이면 거짓.
  // 이어진 두 조각이면 앞 조각의 차를 다음 조각의 자리로 옮겨 잰다. relate(a, b) 와 relate(b, a) 는 부호만 다르다
  function relate(course, a, b, out) {
    if (a.edge === b.edge) { out.along = b.s - a.s; out.side = b.d - a.d; return true; }
    const ea = course.edges[a.edge], eb = course.edges[b.edge];
    let shift = hop(ea, b.edge);
    if (shift !== null) { out.along = b.s + (ea.length - a.s); out.side = b.d - (a.d + shift); return true; }
    shift = hop(eb, a.edge);
    if (shift !== null) { out.along = -(a.s + (eb.length - b.s)); out.side = (b.d + shift) - a.d; return true; }
    return false;
  }

  // 그 차가 dir(-1 왼쪽 · +1 오른쪽) 쪽으로 밀려날 수 있는 거리(m). 길 가장자리의 guard 안쪽으로는 들어가지 못하고,
  // 갈림 예고 구간에서는 가운데의 쐐기 안으로도 들어가지 못한다(drive.js 가 쐐기 밖으로 도로 내보내므로, 밀려날 자리가 없는 것으로 쳐야 상대가 그 몫을 받는다).
  // 이미 그 선을 넘어가 있으면 0 이다(밀려서 더 들어가지도, 거꾸로 끌려 나오지도 않는다)
  function room(course, car, dir, guard) {
    const here = Course.at(course, car.edge, car.s, HERE);
    let free = here.w / 2 - guard - car.d * dir;
    if (here.wedge > 0 && car.d * dir < 0) free = Math.min(free, Math.abs(car.d) - here.wedge);   // 가운데 쪽으로 밀릴 때
    return Math.max(0, free);
  }

  // 차 한 대가 이번 틱에 받는 옆 밀림(m. 오른쪽이 양수). others 는 다른 차들의 그 틱을 돌리기 전 상태다(car 자신이 들어 있어도 된다).
  //   solid(car)  부딪히는 차인가(주지 않으면 달리고 있는 차)
  //   hit         주면 적는다: hit.by = 가장 세게 민 차(없으면 null), hit.push = 돌려준 값
  function shove(car, others, course, tune, solid, hit) {
    const P = tune || TUNE, ok = solid || SOLID, step = P.rate * P.dt;
    if (hit) { hit.by = null; hit.push = 0; }
    if (!ok(car)) return 0;
    let sum = 0, best = 0, by = null;
    for (let i = 0; i < others.length; i++) {
      const o = others[i];
      if (!o || o === car || !ok(o) || !relate(course, car, o, REL)) continue;
      const along = REL.along, side = REL.side, gap = Math.abs(side);
      if (Math.abs(along) >= P.long || gap >= P.wide) continue;
      // 밀려나는 쪽: 상대의 반대편. 옆 자리가 꼭 같으면 뒤쪽이 왼쪽으로, 앞쪽이 오른쪽으로 비킨다(앞뒤까지 같으면 밀지 않는다)
      const dir = side > 0 ? -1 : side < 0 ? 1 : along > 0 ? -1 : along < 0 ? 1 : 0;
      if (dir === 0) continue;
      const size = Math.min(P.wide - gap, step) * (1 - Math.abs(along) / P.long);
      const mine = clamp(0.5 + P.lead * along / P.long, 0, 1);   // 상대가 앞이면(along > 0) 이쪽이 더 밀린다
      // 상대가 가장자리에 막혀 못 밀리는 몫은 이쪽이 받는다
      const take = size * mine + Math.max(0, size * (1 - mine) - room(course, o, -dir, P.guard));
      sum += dir * take;
      if (take > best) { best = take; by = o; }
    }
    if (sum === 0) return 0;
    const dir = sum > 0 ? 1 : -1;
    const out = dir * Math.min(Math.abs(sum), step, room(course, car, dir, P.guard));
    if (hit) { hit.by = out === 0 ? null : by; hit.push = out; }
    return out;
  }

  // 모든 차의 밀림을 한 번에 정한다: out[i] 가 cars[i] 의 밀림(m)이다. hits 를 주면 hits[i] 에 shove 의 hit 를 적는다.
  // 차를 옮기기 전에 불러야 한다(모두 같은 자리에서 셈한다)
  function all(cars, course, tune, solid, out, hits) {
    const list = out || [];
    for (let i = 0; i < cars.length; i++) list[i] = shove(cars[i], cars, course, tune, solid, hits ? hits[i] : null);
    return list;
  }

  return { TUNE, relate, shove, all };
});

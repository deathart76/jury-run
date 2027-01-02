// 차 한 대의 한 틱 (advance-plan.md 2.2·2.4절, 3부).
//
// 가속은 언제나 자동이다. 입력은 조향(-1~+1)과 미끄러지기 여부뿐이다(부스터 키의 해석은 boost.js 가 한다).
// 다른 차와 부딪혀 받는 옆 밀림은 bump.js 가 틱마다 정하고, 이 모듈은 넘겨받은 만큼(input.push) 옆으로 옮길 뿐이다.
// 범용 물리 엔진을 쓰지 않는다. 차의 상태는 숫자 몇 개이고, 같은 상태와 같은 입력이면 어느 기기에서나 같은 결과가 나온다(난수를 쓰지 않는다).
//
// 한 틱의 이동(theta 는 가운데 선에 대한 차의 방향 각, k 는 굽은 정도):
//   ds = v · cos(theta) / (1 − k·d) · DT      안쪽으로 달리면 같은 속도로 더 멀리 간다(선 잡기가 실력이 된다)
//   dd = v · sin(theta) · DT + 밀림 · DT       굽은 길에서는 바깥으로 밀린다
//
// 이 모듈은 게임을 모른다. 게임 고유의 것은 env 의 함수로 끼어든다(모두 선택):
//   env.speedLimit(car)  게임 규칙에 따른 속도 상한(m/s)
//   env.hold(car)        0 이상을 돌려주면 이번 틱의 속도를 그 값(m/s)으로 묶는다(점프가 있는 게임이 뜬 동안의 속도를 이륙 순간의 것으로 묶을 때)
//   env.locked(car)      입력이 막힌 상태인가
//   env.rescueTime(car)  떨어졌을 때 복귀까지 걸리는 시간(초)
//   env.onFall(car)      떨어진 순간에 부른다
// 의존: kart/course.js 하나.
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const api = factory(node ? require("./course.js") : root.KartCourse);
  if (node) module.exports = api;
  else root.KartDrive = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (Course) {
  "use strict";

  // 손잡이(모두 초안이다. 실측으로 정한다). step 의 마지막 인자로 다른 값을 줄 수 있다.
  const TUNE = Object.freeze({
    dt: 1 / 60,
    cruise: 12,          // 자동 가속이 향하는 속도(m/s)
    accel: 6,            // 가속(m/s²)
    brake: 10,           // 상한이 내려갔을 때의 감속(m/s²)
    maxAngle: 0.32,      // 조향을 끝까지 했을 때 가운데 선과 이루는 각(rad). 옆 속도 = v·sin(각)
    steerRate: 2.6,      // 그 각이 목표로 가는 빠르기(rad/s)
    slipK: 0.35,         // 굽은 길의 바깥 밀림: 옆 속도(m/s) = slipK · v² · k. 반지름 30m·12m/s 면 1.7m/s(조향의 44%를 써야 가운데를 지킨다)
    driftSlip: 2.6,      // 미끄러지는 동안 밀림에 곱하는 값. 반지름 30m 에서 깊이 꺾은 조향과 거의 맞먹는다(미끄러짐이 이어진다). 더 굽은 길에서는 바깥으로 밀려 나간다(위험을 감수한다)
    driftAngle: 1.25,    // 미끄러지는 동안 조향 각에 곱하는 값(더 깊이 꺾인다)
    driftMinK: 1 / 36,   // 이보다 굽은 길(반지름 36m 이하)에서만 미끄러질 수 있다. 완만한 굽이에서 오래 충전하지 못하게 한다
    heavy: 0.7,          // 무거운 바닥의 속도 비율(부스터를 쓰는 동안은 받지 않는다)
    boostAdd: 3.0,       // 부스터를 쓰는 동안 더해지는 속도(m/s)
    scrape: 8,           // 난간을 긁는 동안 잃는 속도(m/s²)
    scrapeMin: 6,        // 긁어도 이 아래로는 느려지지 않는다(m/s)
    rescue: 1.5,         // 떨어진 뒤 복귀까지(초). env.rescueTime 이 있으면 그것을 쓴다
    rescueSpeed: 6,      // 복귀한 순간의 속도(m/s)
    // 길잡이(조향 보조). car.assist: 2 켬(기본) · 1 약하게 · 0 끔
    assistEdge: 1.2,     // 가장자리에서 이 안쪽(m)으로 들어오면 안쪽으로 밀어 준다
    assistSlow: 0.9,     // 그때의 속도 비율(보조의 대가)
    assistSlip: 0.5,     // 켬: 바깥 밀림에 곱하는 값(절반을 상쇄한다)
    assistFork: 4        // 켬: 갈림 예고 구간에서 긴 길 쪽으로 옮겨 주는 옆 속도(m/s)
  });

  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const HERE = {};   // 틱마다 다시 쓰는 조회 결과(새로 만들지 않는다)

  // 차 한 대의 상태. 평범한 객체라 복사 한 번으로 저장·되돌리기가 된다(copy). ext 는 게임이 마음대로 쓴다.
  function create(opts) {
    return Object.assign({
      edge: null, s: 0, d: 0, theta: 0, v: 0,
      drifting: false, deep: false, scraping: false,
      gauge: 0, stored: 0, boostT: 0, keyT: -1, draftT: 0, cool: 0,   // 부스터(boost.js 가 돌린다). cool 은 쿨타임 부스터가 돌아오기까지 남은 시간(초)
      fallT: 0, stall: 0, falls: 0,
      assist: 2, done: false, t: 0, ext: {}
    }, opts || {});
  }
  function copy(car) { return Object.assign({}, car, { ext: Object.assign({}, car.ext) }); }

  // 한 틱을 돌린다. input = { steer: -1~+1, drift: 미끄러지기를 시도하는가, push: 이번 틱에 밖에서 받는 옆 밀림(m. 오른쪽이 양수. 선택) }.
  // 돌려주는 값: "left" | "right" | "next" | "finish"(course.advance 의 것) | "fall"(길 밖으로 떨어짐) | null
  function step(car, input, course, env, tune) {
    const P = tune || TUNE, DT = P.dt;
    if (car.done) return null;
    car.t += 1;
    if (car.fallT > 0) {
      // 떨어지는 중: 복귀를 기다린다. 돌아올 때는 그 자리의 가운데 선에 선다(쐐기 안이면 아래에서 옆으로 밀려난다).
      car.fallT -= DT;
      if (car.fallT <= 0) { car.fallT = 0; car.d = 0; car.theta = 0; car.v = P.rescueSpeed; }
      return null;
    }
    if (car.stall > 0) { car.stall = Math.max(0, car.stall - DT); car.v = 0; return null; }   // 출발을 너무 일찍 눌렀다(boost.js)

    const here = Course.at(course, car.edge, car.s, HERE);
    const half = here.w / 2, k = here.k, assist = car.assist | 0;
    const locked = !!(env && env.locked && env.locked(car));
    let steer = locked ? 0 : clamp(input && input.steer ? input.steer : 0, -1, 1);
    const edge = half - Math.abs(car.d);   // 가장자리까지 남은 거리(m)

    // 길잡이: 가장자리 가까이에서는 안쪽으로 조향을 섞는다(켬·약하게)
    if (assist > 0 && !locked && edge < P.assistEdge) {
      const m = clamp(1 - edge / P.assistEdge, 0, 1);
      steer = clamp(steer * (1 - m) - Math.sign(car.d) * m, -1, 1);
    }

    // 속도: 자동 가속. 부스터, 무거운 바닥, 길잡이의 대가, 게임의 상한을 차례로 본다
    const boosting = car.boostT > 0;
    let target = P.cruise + (boosting ? P.boostAdd : 0);
    if (here.surface === "heavy" && !boosting) target *= P.heavy;
    if (assist > 0 && edge < P.assistEdge) target *= P.assistSlow;
    const cap = env && env.speedLimit ? env.speedLimit(car) : Infinity;
    if (cap < target) target = cap;
    const hold = env && env.hold ? env.hold(car) : -1;
    if (hold >= 0) car.v = hold;
    else car.v += clamp(target - car.v, -P.brake * DT, P.accel * DT);
    if (car.v < 0) car.v = 0;

    // 미끄러지기: 충분히 굽은 길에서, 안쪽으로 꺾은 채 시도할 때만. 깊이 꺾으면 deep(충전이 빠르다)
    const inside = k > 0 ? 1 : k < 0 ? -1 : 0;
    car.drifting = !locked && !!(input && input.drift) && Math.abs(k) >= P.driftMinK && steer * inside > 0.2;
    car.deep = car.drifting && steer * inside >= 0.8;

    // 조향: 가운데 선에 대한 각이 목표로 따라간다
    const want = steer * P.maxAngle * (car.drifting ? P.driftAngle : 1);
    car.theta += clamp(want - car.theta, -P.steerRate * DT, P.steerRate * DT);

    // 이동: 바깥 밀림은 굽는 쪽의 반대로 작용한다
    const slip = -k * car.v * car.v * P.slipK * (assist === 2 ? P.assistSlip : 1) * (car.drifting ? P.driftSlip : 1);
    let dd = (car.v * Math.sin(car.theta) + slip) * DT;
    if (input && input.push) dd += input.push;   // 다른 차와 부딪혀 받은 밀림(bump.js)
    // 길잡이(켬): 갈림 예고 구간에서는 긴 길 쪽으로 옮겨 준다. 짧은 길로 들어가지 않는다
    if (assist === 2 && here.fork >= 0) {
      const side = here.fork === 0 ? -1 : 1;
      if (car.d * side < here.wedge + 0.3) dd += side * P.assistFork * DT;
    }
    const what = Course.advance(course, car, car.v * Math.cos(car.theta) / Math.max(0.35, 1 - k * car.d) * DT, dd);
    if (car.done) return what;

    const now = Course.at(course, car.edge, car.s, HERE), h2 = now.w / 2;
    // 갈림 쐐기: 예고 구간에서는 가운데 띠에 들어갈 수 없다. 가까운 쪽으로 밀려난다(한가운데면 긴 길 쪽으로)
    if (now.wedge > 0 && Math.abs(car.d) < now.wedge) car.d = (car.d < 0 || (car.d === 0 && now.fork === 0) ? -1 : 1) * now.wedge;
    if (Math.abs(car.d) > h2) {
      if (now.rail) {
        // 난간: 넘어가지 못하고 긁으며 느려진다
        car.d = (car.d < 0 ? -1 : 1) * h2;
        car.v = Math.max(P.scrapeMin, car.v - P.scrape * DT);
        if (car.theta * car.d > 0) car.theta *= 0.5;
        car.scraping = true;
      } else {
        car.fallT = env && env.rescueTime ? env.rescueTime(car) : P.rescue;
        car.v = 0; car.theta = 0; car.drifting = false; car.deep = false; car.scraping = false;
        car.falls += 1;
        if (env && env.onFall) env.onFall(car);
        return "fall";
      }
    } else car.scraping = false;
    return what;
  }

  return { TUNE, create, copy, step };
});

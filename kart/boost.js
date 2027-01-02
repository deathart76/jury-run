// 부스터 (advance-plan.md 2.5절, 3부).
//
// 저장형이다. 게이지가 차면 부스터 한 개가 되고 최대 두 개까지 든다. 채우는 법은 모두 겹친다:
//   미끄러지기   안쪽으로 깊이 꺾으면 초당 0.5개, 얕으면 초당 0.2개(위험을 감수한 시간에 비례)
//   뒤따라가기   앞차 뒤에 1.5초 붙어 있으면 그 뒤로 초당 0.25개(뒤에 있는 쪽의 기본 보상)
//   게임 고유     게임이 charge(car, "game", 양) 으로 직접 더한다
// 쓰는 법: 한 개에 정해진 시간(1.5초) 동안 빨라진다. 이어 쓰면 시간만 더해진다(속도는 겹치지 않는다. 속도는 drive.js 가 boostT 를 보고 더한다).
//
// 부스터 키 하나가 "쓰기"와 "미끄러지기"를 겸한다: 짧게 눌렀다 떼면(tap 초 안) 쓰기, 더 누르고 있으면 미끄러지기.
// 이 모듈은 게임을 모르고 다른 모듈에 기대지 않는다. 난수를 쓰지 않는다.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.KartBoost = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // 손잡이(모두 초안이다)
  const TUNE = Object.freeze({
    dt: 1 / 60,
    max: 2,               // 들 수 있는 부스터 수
    time: 1.5,            // 부스터 하나의 시간(초)
    tap: 0.15,            // 이 시간 안에 떼면 "쓰기", 더 누르면 "미끄러지기"
    cooldown: 0,          // 쿨타임 부스터: 0 보다 크면 저장분이 없어도 부스터를 쓸 수 있고, 그렇게 쓴 뒤 이 시간(초)이 지나야 다시 그렇게 쓸 수 있다. 0 이면 저장분만 쓴다
    stack: 0,             // 쿨타임 부스터를 이미 빨라진 중에 쓸 때: 0 이면 더하지 않고 한 개 분량으로 다시 채운다. 0 보다 크면 남은 시간에 더하되 이 시간(초)을 넘기지 않는다
    driftDeep: 0.5,       // 깊이 꺾은 미끄러지기의 충전(개/초)
    driftShallow: 0.2,    // 얕은 미끄러지기의 충전(개/초)
    draft: 0.25,          // 뒤따라가기의 충전(개/초)
    draftAfter: 1.5,      // 이만큼 붙어 있은 뒤부터 충전된다(초)
    assist: [1, 0.7, 0.4],   // 조향 보조 단계(0 끔 · 1 약하게 · 2 켬)별 미끄러지기 충전 비율(보조의 대가)
    startWindow: 0.25,    // 출발 부스트: 출발 신호 앞뒤 이 시간 안에 누르면 성공
    startMin: 0.5,        // 그때 받는 부스터 시간의 최소(창의 끝에서 눌렀을 때)
    startMax: 1.0,        // 최대(정확히 눌렀을 때)
    stall: 0.4            // 너무 일찍 누르면 이만큼 늦게 출발한다(초)
  });

  // 게이지를 채운다. source: "drift" | "draft" | 게임이 정한 이름. 미끄러지기만 조향 보조의 대가를 받는다.
  // 게이지가 1 을 넘으면 부스터 하나가 되고, 가득 들었으면 게이지는 1 에서 멈춘다. 돌려주는 값: 들고 있는 부스터 수
  function charge(car, source, amount, tune) {
    const P = tune || TUNE;
    car.gauge += amount * (source === "drift" ? P.assist[car.assist | 0] : 1);
    while (car.gauge >= 1) {
      if (car.stored >= P.max) { car.gauge = 1; break; }
      car.stored += 1;
      car.gauge -= 1;
    }
    return car.stored;
  }

  // 쿨타임 부스터가 준비돼 있는가(저장분과 무관하게 지금 쓸 수 있는가)
  const ready = (car, tune) => (tune || TUNE).cooldown > 0 && !(car.cool > 0);

  // 부스터 하나를 쓴다. 쿨타임 부스터가 준비돼 있으면 그것부터 쓰고(저장분은 남는다. car.cool 에 쿨타임이 적힌다), 아니면 저장분을 쓴다. 쓸 것이 없으면 거짓.
  // 쓰는 중에 저장분을 쓰면 시간이 더해진다. 쿨타임 부스터는 손잡이 stack 을 따른다: 0 이면 더하지 않고 한 개 분량으로 다시 채우고,
  // 0 보다 크면 남은 시간에 더하되 그 값을 넘기지 않는다(이미 그보다 길게 남아 있으면 그대로 둔다).
  // 어느 쪽이든 쿨타임이 부스터보다 짧은 차가 이어 눌러 시간을 끝없이 쌓아 둘 수는 없다
  function use(car, tune) {
    const P = tune || TUNE;
    if (ready(car, P)) { car.cool = P.cooldown; car.boostT = Math.max(car.boostT, Math.min(car.boostT + P.time, P.stack > 0 ? P.stack : P.time)); return true; }
    if (car.stored <= 0) return false;
    car.stored -= 1;
    car.boostT += P.time;
    return true;
  }

  // 한 틱. held 는 부스터 키를 누르고 있는가. drive.step 보다 먼저 부른다.
  // 돌려주는 값: 1 이번 틱에 부스터를 썼다 · 2 미끄러지기를 시도하는 중(drive.step 의 input.drift 로 넘긴다) · 0 그 밖
  function step(car, held, tune) {
    const P = tune || TUNE, DT = P.dt;
    let used = false;
    if (car.cool > 0) car.cool = Math.max(0, car.cool - DT);
    if (held) car.keyT = car.keyT < 0 ? 0 : car.keyT + DT;
    else {
      if (car.keyT >= 0 && car.keyT <= P.tap) used = use(car, P);
      car.keyT = -1;
    }
    if (car.boostT > 0 && !used) car.boostT = Math.max(0, car.boostT - DT);
    // 충전: 지난 틱에 미끄러졌으면(drive.js 가 적은 drifting·deep) 그만큼, 오래 뒤따라갔으면(pack.js 가 적은 draftT) 그만큼
    if (car.drifting) charge(car, "drift", (car.deep ? P.driftDeep : P.driftShallow) * DT, P);
    if (car.draftT >= P.draftAfter) charge(car, "draft", P.draft * DT, P);
    return used ? 1 : held && car.keyT > P.tap ? 2 : 0;
  }

  // 출발 부스트. offset 은 부스터 키를 누른 시각 - 출발 신호 시각(초. 음수면 신호보다 먼저). 누르지 않았으면 부르지 않는다.
  // 창 안이면 정확할수록 긴 부스터로 출발하고("boost"), 창보다 먼저 눌렀으면 잠깐 늦게 출발한다("stall"). 그 밖은 아무 일도 없다(null).
  function start(car, offset, tune) {
    const P = tune || TUNE, off = Math.abs(offset);
    if (off <= P.startWindow) { car.boostT += P.startMax - (P.startMax - P.startMin) * off / P.startWindow; return "boost"; }
    if (offset < 0) { car.stall = P.stall; return "stall"; }
    return null;
  }

  return { TUNE, charge, ready, use, step, start };
});

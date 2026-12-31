// 내 토끼 예측 (작업 순서 15단계, 계획서 4.7절·4.9절).
// 방에 참가한 사람은 방장이 계산한 상태를 받아 그린다. 그래서 점프를 눌러도 왕복 지연만큼 늦게 뛰어오르는 것처럼 보인다.
// 이 장치는 누른 순간부터 "내 화면의 내 토끼"만 먼저 뛰어오르게 그린다. 방장의 상태가 따라오면 그쪽이 그대로 보인다.
//
// - 보이는 높이만 바꾼다. 판정·순위·걸림은 방장이 정한다(방장은 늦게 도착한 입력을 누른 시각으로 되돌려 계산한다. core/dash.js 의 applyLate).
// - 땅에 서서 달리는 중에 눌렀을 때만 시작한다. 방장이 점프를 받지 않았으면(스턴·사다리 등) 0.3초 안에 조용히 사라진다.
// - 화면 쪽 장치다. 규칙 코어도 네트워크도 건드리지 않는다. three.js 를 쓰지 않는다(숫자만 다룬다).
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.DashPredict = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const GIVE_UP = 0.3;   // 이 시간(초)이 지나도 방장의 상태에서 뜨지 않았으면 점프가 받아들여지지 않은 것으로 보고 그만둔다
  const MAX = 0.9;       // 예측 하나가 살아 있는 가장 긴 시간(초). 이 뒤에는 방장의 상태만 그린다

  // opt.rules: DashCore.RULES(jumpSpeed, gravity, tapCutSpeed 를 쓴다)
  function create(opt) {
    const R = opt.rules;
    let on = false, age = 0, y = 0, vy = 0, seen = false, wasHeld = false, dropped = false;

    return {
      // 프레임마다 한 번 부른다.
      //   held   점프를 누르고 있는가(내 기기의 입력)
      //   real   방장이 보낸 내 토끼 { y, state }(보간된 높이)
      //   dt     지난 프레임 뒤 흐른 시간(초)
      // 돌려주는 값: 화면에 그릴 높이. 예측이 없으면 real.y 그대로다.
      update(held, real, dt) {
        const step = Math.max(0, Math.min(0.1, dt || 0));
        // 새로 눌렀고, 땅에서 달리는 중이면 예측을 시작한다
        if (held && !wasHeld && !on && real.state === "run" && real.y <= 0.02) { on = true; age = 0; y = 0; vy = R.jumpSpeed; seen = false; dropped = false; }
        wasHeld = held;
        if (!on) return real.y;
        age += step;
        // 규칙과 같은 식: 올라가는 동안 손을 떼면 오르는 속도를 줄인다(톡 치면 낮게)
        if (!held && vy > R.tapCutSpeed) vy = R.tapCutSpeed;
        vy -= R.gravity * step;
        y = Math.max(0, y + vy * step);
        if (real.y > 0.02) seen = true;
        // 방장이 점프를 받지 않았으면 뚝 끊지 않고 그 자리에서 내려앉힌다
        if (!seen && age > GIVE_UP && !dropped) { dropped = true; vy = Math.min(vy, -4); }
        // 그만두는 때: 다른 상태가 됐다(넘어짐·스턴·추락 등) / 내려왔다 / 너무 오래됐다
        if ((real.state !== "run" && real.state !== "air") || (y <= 0 && vy < 0) || age > MAX) { on = false; return real.y; }
        // 방장의 높이가 따라오면 그쪽이 보인다(둘 중 높은 쪽). 내려올 때는 방장의 높이가 더 높으므로 자연스럽게 넘어간다
        return Math.max(real.y, y);
      },
      get active() { return on; },
      reset() { on = false; wasHeld = false; age = 0; y = 0; vy = 0; seen = false; dropped = false; }
    };
  }

  return { create, GIVE_UP, MAX };
});

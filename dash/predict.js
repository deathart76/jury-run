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

  // 다른 토끼를 늦춰 부드럽게 그리기(작업 순서 15단계, 계획서 4.9절 "다른 토끼는 100ms 늦춰 부드럽게 그린다").
  // 상태는 3틱(50ms)마다 오지만 도착 간격은 들쭉날쭉하다. 가장 새 상태만 따라가면 늦게 온 만큼 멈췄다가 튄다.
  // 받은 상태를 잠깐 모아 두고, 지금보다 delay 만큼 이른 시각의 모습을 두 상태 사이에서 찾아 그리면 그 흔들림이 사라진다.
  // 내 토끼에는 쓰지 않는다(내 토끼는 가장 새 상태와 위의 예측으로 그린다). 판정과는 무관하다(보이는 자리만).
  //   opt.delay  늦추는 시간(ms, 기본 100)   opt.keep  모아 두는 상태 수(기본 8)
  function createBuffer(opt) {
    const delay = (opt && opt.delay) || 100, keep = (opt && opt.keep) || 8, tickMs = (opt && opt.tickMs) || 1000 / 60;
    // 두 상태 사이는 "받은 시각"이 아니라 "보낸 쪽의 시각"(틱)으로 잇는다. 받은 시각으로 이으면 늦게 온 만큼의 흔들림이 그대로 화면에 나온다.
    // 보낸 쪽 시각과 내 시계의 차이(offset)는 모아 둔 것 가운데 가장 빨리 온 것으로 잡고, 조금씩 따라가게 해서 튀지 않게 한다.
    const list = [];                          // { m: 보낸 쪽 시각(ms = 틱 × tickMs), d: 받은 시각 - 보낸 쪽 시각, s: 상태 }. 받은 순서대로
    const out = { a: null, b: null, k: 0 };   // pick 이 돌려주는 객체(프레임마다 새로 만들지 않는다)
    let offset = 0;
    return {
      // 받은 상태를 넣는다(t: 받은 시각, ms). 틱이 뒤로 가거나 같은 상태(순서가 바뀌어 늦게 온 것)는 넣지 않고 거짓을 돌려준다.
      push(t, state) {
        const last = list[list.length - 1];
        if (last && state.tick <= last.s.tick) return false;
        const m = state.tick * tickMs;
        list.push({ m, d: t - m, s: state });
        if (list.length > keep) list.shift();
        let fastest = Infinity;
        for (const e of list) if (e.d < fastest) fastest = e.d;
        offset = list.length === 1 ? fastest : offset + (fastest - offset) * 0.2;
        return true;
      },
      // now(ms)에 그릴 두 상태 a·b 와 그 사이의 비율 k(0~1). 모은 것이 없으면 null.
      // 아직 이른 시각이면 가장 오래된 상태에 머물고(k 0), 새 상태가 끊기면 가장 새 상태에서 멈춘다(k 1).
      pick(now) {
        const n = list.length;
        if (!n) return null;
        const at = now - offset - delay;      // 보낸 쪽 시각으로 본 "지금 그릴 때"
        if (at <= list[0].m) { out.a = out.b = list[0].s; out.k = 0; return out; }
        if (at >= list[n - 1].m) { out.a = list[Math.max(0, n - 2)].s; out.b = list[n - 1].s; out.k = 1; return out; }
        let j = n - 2;
        while (j > 0 && list[j].m > at) j--;
        out.a = list[j].s; out.b = list[j + 1].s; out.k = (at - list[j].m) / (list[j + 1].m - list[j].m);
        return out;
      },
      clear() { list.length = 0; offset = 0; },
      get size() { return list.length; }
    };
  }

  return { create, createBuffer, GIVE_UP, MAX };
});

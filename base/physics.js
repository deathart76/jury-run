// 가벼운 결정적 물리 층. 이 저장소의 움직임이 있는 게임이 함께 쓴다.
// 외부 물리 엔진을 쓰지 않고 식으로 직접 계산한다: 한 틱의 계산 순서가 고정이라 되돌려 다시 계산해도 같은 값이 나온다.
// 게임 규칙을 모른다. 무엇에 닿았는지만 알려 주고, 닿았을 때 어떻게 할지는 규칙 층이 정한다.
//
// 좌표: s 는 길을 따라 앞으로 간 거리, x 는 길의 좌우, y 는 발바닥 높이(바닥이 0). 단위는 미터·초.
// 물체(body)는 평범한 객체라서 Object.assign 으로 복사해 기록해 둘 수 있다.
// 브라우저에서는 전역 JuryPhysics, Node에서는 module.exports 로 쓴다.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.JuryPhysics = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // 물체 하나. v 는 앞으로 가는 속도, vx·vy 는 좌우·수직 속도, push 는 밖에서 받은 밀림 속도(앞이 +).
  // half 는 앞뒤 반길이, width 는 좌우 반폭, height 는 키.
  function createBody(fields) {
    return Object.assign({
      s: 0, x: 0, y: 0,
      v: 0, vx: 0, vy: 0,
      push: 0,
      half: 0.3, width: 0.3, height: 1.0,
      grounded: true
    }, fields);
  }

  // value 를 target 쪽으로 최대 step 만큼 옮긴다(넘어가지 않는다).
  function approach(value, target, step) {
    return value < target ? Math.min(target, value + step) : Math.max(target, value - step);
  }

  // 앞으로 가는 속도를 목표 속도에 맞춘다. grip 은 바닥을 딛는 정도(1 = 보통, 0 = 완전히 미끄러워 속도가 안 바뀜).
  function drive(body, target, accel, dt, grip) {
    body.v = approach(body.v, target, accel * dt * (grip === undefined ? 1 : grip));
    return body.v;
  }

  // 공중에 있는 물체의 수직 운동 한 틱. 바닥(floor)에 닿으면 붙이고 true 를 돌려준다.
  function fall(body, gravity, dt, floor) {
    const ground = floor === undefined ? 0 : floor;
    body.vy -= gravity * dt;
    body.y += body.vy * dt;
    if (body.y <= ground && body.vy < 0) {
      body.y = ground; body.vy = 0; body.grounded = true;
      return true;
    }
    return false;
  }

  // 수직으로 튀어 오르게 한다.
  function launch(body, speed) {
    body.grounded = false;
    body.vy = speed;
  }

  // 밀림: 순간적으로 속도를 더한다(뒤로 밀려면 음수).
  function impulse(body, dv) {
    body.push += dv;
  }

  // 밀림 속도를 drag(m/s²)로 줄이고, 이번 틱에 밀려 이동한 거리를 돌려준다.
  function stepPush(body, drag, dt) {
    if (body.push === 0) return 0;
    const moved = body.push * dt;
    body.push = approach(body.push, 0, drag * dt);
    return moved;
  }

  // 한 틱 앞으로 간다. speed 는 이번 틱에 쓸 전진 속도, drag 는 밀림이 줄어드는 정도. 이동한 거리를 돌려준다.
  function advance(body, speed, dt, drag) {
    const moved = speed * dt + (drag === undefined ? 0 : stepPush(body, drag, dt));
    body.s += moved;
    return moved;
  }

  // 용수철에 매달린 값 하나({ x, v }). 귀·꼬리처럼 몸을 늦게 따라오며 출렁이는 것에 쓴다.
  // target 쪽으로 당기고(stiffness), 움직임을 줄인다(damping). 한 번에 가는 시간은 1/120초를 넘지 않게 나눠서 계산한다
  // (프레임 길이가 달라도 같은 모양으로 출렁이고, 긴 프레임에서 터지지 않는다).
  function spring(state, target, stiffness, damping, dt) {
    if (!(dt > 0)) return state.x;
    const steps = Math.max(1, Math.ceil(dt * 120 - 1e-9)), h = dt / steps;
    for (let i = 0; i < steps; i++) {
      state.v += (-stiffness * (state.x - target) - damping * state.v) * h;
      state.x += state.v * h;
    }
    return state.x;
  }

  // 용수철에 매달린 값을 툭 친다(속도를 더한다).
  function kick(state, dv) {
    state.v += dv;
  }

  // 두 구간이 겹치는가(끝이 맞닿은 것은 겹친 것으로 보지 않는다).
  const spans = (a0, a1, b0, b1) => a1 > b0 && a0 < b1;

  // 물체의 몸이 길 위의 상자(s0~s1, 높이 h0~h1)와 겹치는가.
  function hitsBox(body, s0, s1, h0, h1) {
    return spans(body.s - body.half, body.s + body.half, s0, s1) && spans(body.y, body.y + body.height, h0, h1);
  }

  // 높이만 본다: 발 높이 y 인 몸이 h0~h1 을 막는 상자에 걸리는가.
  const blocksAt = (y, height, h0, h1) => y < h1 && y + height > h0;

  // 물체의 중심이 길 위의 구간(s0~s1) 안쪽에 있는가(구덩이·발판 판정).
  const inside = (body, s0, s1) => body.s > s0 && body.s < s1;

  // 두 물체의 몸이 겹치는가(레인을 넘나드는 게임용: 앞뒤·좌우·높이를 모두 본다).
  function bodiesOverlap(a, b) {
    return spans(a.s - a.half, a.s + a.half, b.s - b.half, b.s + b.half) &&
      spans(a.x - a.width, a.x + a.width, b.x - b.width, b.x + b.width) &&
      spans(a.y, a.y + a.height, b.y, b.y + b.height);
  }

  // 한 번의 도약을 실제 경기와 같은 적분으로 미리 계산한다.
  // jumpSpeed 로 뛰어오르고, cutTick 틱째에 올라가는 속도를 cutSpeed 이하로 깎는다(짧은 점프). cutTick 이 없으면 깎지 않는다.
  // ys[k] 는 이륙 뒤 k틱이 지난 발 높이, n 은 착지 틱, top 은 가장 높은 발 높이.
  function ballistic(opt) {
    let vy = opt.jumpSpeed;
    let y = 0;
    const ys = [0];
    const limit = opt.maxTicks || 600;
    for (let k = 1; k < limit; k++) {
      if (opt.cutTick !== undefined && k === opt.cutTick) vy = Math.min(vy, opt.cutSpeed);
      // fallGravity 가 있으면 내려올 때만 그 중력을 쓴다(풍선처럼 천천히 내려오는 도약).
      vy -= (opt.fallGravity !== undefined && vy <= 0 ? opt.fallGravity : opt.gravity) * opt.dt;
      y += vy * opt.dt;
      if (y <= 0 && vy < 0) { ys.push(0); break; }
      ys.push(y);
    }
    return { ys, n: ys.length - 1, top: Math.max(...ys) };
  }

  return Object.freeze({
    createBody, approach, drive, fall, launch, impulse, stepPush, advance, spring, kick,
    spans, hitsBox, blocksAt, inside, bodiesOverlap, ballistic
  });
});

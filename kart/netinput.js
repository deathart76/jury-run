// 온라인 입력 (advance-plan.md 2.8절, 3부): 입력 묶음, 차별 상태 보관과 되돌려 다시 계산, 남의 차 보간.
//
// - 참가자는 자기 차를 자기 화면에서 바로 움직이고(예측), 입력은 틱 번호를 붙여 묶어 보낸다. 조향은 연속 값이라 15단계로 줄인다.
// - 권위 쪽은 차마다 최근 몇 틱의 상태를 보관하고, 늦게 온 입력은 그 차만 해당 틱으로 되돌려 다시 계산한다.
//   다른 차는 다시 계산하지 않는다. 차끼리 부딪히는 게임은 되돌린 틱마다 다른 차들의 보관된 자리로 그 차가 받을 밀림을 다시 정한다(bump.js 의 shove).
//   다른 차들이 그동안 받은 밀림은 그대로 남으므로, 부딪힌 채로 늦게 닿은 입력은 제때 계산한 것과 옆 자리가 조금 다를 수 있다.
// - 남의 차는 조금 늦춰 두 상태 사이를 이어 그린다.
// 이 모듈은 게임을 모른다. 다른 모듈에 기대지 않는다(차를 복사하는 함수와 한 틱을 돌리는 함수는 부르는 쪽이 넘긴다). 난수를 쓰지 않는다.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.KartNetInput = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const LEVELS = 15;   // 조향을 줄이는 단계 수(-1 ~ +1 을 0 ~ 14 로. 7 이 가운데)

  const quant = steer => Math.max(0, Math.min(LEVELS - 1, Math.round(((steer < -1 ? -1 : steer > 1 ? 1 : steer) + 1) / 2 * (LEVELS - 1))));
  const dequant = level => level / (LEVELS - 1) * 2 - 1;

  // 입력 묶음 → 바이트. inputs = [{ steer, boost, bits }] 는 틱 tick 부터 차례로 이어진 것이다(최대 255개).
  //   bits 는 게임이 쓰는 세 비트(0~7. 점프·아이템 등). 한 입력이 한 바이트다: 조향 4비트 + 부스터 1비트 + 게임 3비트.
  //   머리 5바이트: 첫 틱 번호(부호 없는 32비트, 낮은 자리부터) + 개수.
  function pack(tick, inputs) {
    const n = Math.min(255, inputs.length), out = new Uint8Array(5 + n);
    out[0] = tick & 255; out[1] = (tick >>> 8) & 255; out[2] = (tick >>> 16) & 255; out[3] = (tick >>> 24) & 255; out[4] = n;
    for (let i = 0; i < n; i++) {
      const q = inputs[i];
      out[5 + i] = quant(q.steer || 0) | (q.boost ? 16 : 0) | (((q.bits || 0) & 7) << 5);
    }
    return out;
  }

  // 바이트 → [{ tick, steer, boost, bits }]. 형식이 틀리면 빈 목록
  function unpack(bytes) {
    if (!bytes || bytes.length < 5 || bytes.length !== 5 + bytes[4]) return [];
    const tick = (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0, out = [];
    for (let i = 0; i < bytes[4]; i++) {
      const b = bytes[5 + i], level = b & 15;
      if (level >= LEVELS) return [];
      out.push({ tick: tick + i, steer: dequant(level), boost: (b & 16) !== 0, bits: b >> 5 });
    }
    return out;
  }

  // 차 한 대의 최근 n 틱 상태와 입력을 보관한다. 틱마다 "그 틱을 돌리기 전의 상태"와 "그 틱에 쓴 입력"을 넣는다.
  function history(n) {
    const size = n || 12, ticks = new Array(size).fill(-1), cars = new Array(size).fill(null), inputs = new Array(size).fill(null);
    return {
      size,
      push(tick, car, input) { const i = tick % size; ticks[i] = tick; cars[i] = car; inputs[i] = input; },
      has: tick => tick >= 0 && ticks[tick % size] === tick,
      car: tick => (tick >= 0 && ticks[tick % size] === tick ? cars[tick % size] : null),
      input: tick => (tick >= 0 && ticks[tick % size] === tick ? inputs[tick % size] : null)
    };
  }

  // 늦게 온 입력으로 그 차만 되돌려 다시 계산한다.
  //   hist      그 차의 history          fromTick  늦게 온 입력이 적용돼야 했던 틱          nowTick  지금 돌릴 차례인 틱(아직 돌리지 않은 틱)
  //   fix(tick, 보관된 입력)  그 틱에 쓸 입력을 돌려준다(늦게 온 것을 반영해서)          copy(car)  차를 복사한다          stepFn(car, input, tick)  한 틱을 돌린다
  // 보관 범위를 벗어났으면 null 을 돌려준다(부르는 쪽이 "지금 누른 것"으로 처리한다). 되돌렸으면 다시 계산한 차를 돌려주고 보관분도 새로 쓴다.
  function replay(hist, fromTick, nowTick, fix, copy, stepFn) {
    if (!(fromTick < nowTick) || !hist.has(fromTick)) return null;
    for (let t = fromTick; t < nowTick; t++) if (!hist.has(t)) return null;
    let car = copy(hist.car(fromTick));
    for (let t = fromTick; t < nowTick; t++) {
      const input = fix(t, hist.input(t));
      hist.push(t, copy(car), input);
      stepFn(car, input, t);
    }
    return car;
  }

  // 남의 차를 그릴 자리: 두 상태 a·b 사이의 k(0~1). 같은 길 조각이면 s·d 를 잇고, 조각이 바뀌었으면 가까운 쪽을 그대로 쓴다. out 에 적는다.
  function between(a, b, k, out) {
    const o = out || {};
    if (a.edge === b.edge) { o.edge = a.edge; o.s = a.s + (b.s - a.s) * k; o.d = a.d + (b.d - a.d) * k; }
    else { const q = k < 0.5 ? a : b; o.edge = q.edge; o.s = q.s; o.d = q.d; }
    return o;
  }

  return { LEVELS, quant, dequant, pack, unpack, history, replay, between };
});

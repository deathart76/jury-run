// 결정적 시뮬레이션 기반. 이 저장소의 모든 게임이 함께 쓴다.
// 게임 규칙·화면·네트워크를 모른다. 같은 시드와 같은 입력이면 어느 기기에서나 같은 결과가 나오게 하는 도구만 둔다.
// 브라우저에서는 전역 JuryBase, Node에서는 module.exports 로 쓴다.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.JuryBase = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // 고정 틱 시계. ticks(초) 는 가장 가까운 틱 수.
  function clock(hz) {
    if (!Number.isInteger(hz) || hz <= 0) throw Error("틱 주파수는 양의 정수여야 합니다.");
    return Object.freeze({ HZ: hz, DT: 1 / hz, ticks: sec => Math.round(sec * hz) });
  }

  // 32비트 시드 난수(mulberry 계열). 0 이상 1 미만의 수를 차례로 돌려준다.
  function random(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let n = Math.imul(state ^ state >>> 15, state | 1);
      n ^= n + Math.imul(n ^ n >>> 7, n | 61);
      return ((n ^ n >>> 14) >>> 0) / 4294967296;
    };
  }

  // 시드와 정수 두 개로만 정해지는 32비트 정수. 난수 흐름을 쓰지 않아서 되돌려 다시 계산해도 같은 값이 나온다.
  function hash(seed, a, b) {
    let n = (seed ^ Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca6b)) >>> 0;
    n = Math.imul(n ^ n >>> 15, n | 1);
    n ^= n + Math.imul(n ^ n >>> 7, n | 61);
    return (n ^ n >>> 14) >>> 0;
  }

  // 가중치 목록에서 하나를 뽑아 그 번호를 돌려준다. roll 은 0 이상 1 미만.
  function pickWeighted(weights, roll) {
    let total = 0;
    for (const w of weights) total += w;
    let left = roll * total;
    let k = 0;
    while (k < weights.length - 1 && left >= weights[k]) { left -= weights[k]; k++; }
    // 가중치 0인 칸에 걸리지 않게 한다(부동소수 끝자리 보정).
    while (k > 0 && weights[k] === 0) k--;
    return k;
  }

  // 배열을 제자리에서 섞는다(피셔-예이츠).
  function shuffle(list, rng) {
    for (let i = list.length - 1; i >= 1; i--) {
      const j = Math.floor(rng() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  // 개체별 최근 틱 기록. 늦게 도착한 입력을 그 틱으로 되돌려 다시 계산할 때 쓴다.
  // 한 칸은 { tick, state, input, ctx }. limit 칸을 넘으면 오래된 것부터 버린다.
  function createHistory(ids, limit) {
    const frames = new Map(ids.map(id => [id, []]));
    const logs = new Map(ids.map(id => [id, []]));
    return {
      push(id, frame) {
        const list = frames.get(id);
        list.push(frame);
        if (list.length > limit) list.shift();
      },
      frames: id => frames.get(id) || [],
      indexOf(id, tick) {
        const list = frames.get(id);
        return list ? list.findIndex(x => x.tick === tick) : -1;
      },
      // 개체가 낸 사건 기록. keepFrom 보다 오래된 것은 버린다.
      log(id, events, keepFrom) {
        const list = logs.get(id);
        for (const e of events) list.push(e);
        while (list.length && list[0].tick < keepFrom) list.shift();
      },
      events: id => logs.get(id) || [],
      setEvents(id, list) { logs.set(id, list); }
    };
  }

  // 되돌려 다시 계산한 결과를 이미 내보낸 사건과 비교한다.
  // 사라진 사건은 취소(retract)로, 새로 생긴 사건은 그대로 돌려준다. ref 가 없는 사건은 틱으로 구분하며 취소하지 않는다.
  function diffEvents(old, fresh, id, tick) {
    // 같은 대상에서 난 같은 종류의 사건이라도 내용(how, item, hit, status, from)이 달라졌으면 다른 사건으로 본다(취소하고 새로 내보낸다).
    // 라운드 16 G15: hit·status·from 을 키에 넣지 않아, 늦은 점프로 추락이 취소되면 옛 itemHit(hit:false) 가 남고 새 itemHit(hit:true) 는 안 나가는데 status 만 나가 "맞지 않았다"와 "혼란 상태"가 동시에 성립했다.
    const key = e => e.type + ":" + (e.ref === undefined ? e.tick : e.ref) + (e.how === undefined ? "" : ":" + e.how) + (e.item === undefined ? "" : ":" + e.item) + (e.hit === undefined ? "" : ":hit=" + e.hit) + (e.status === undefined ? "" : ":status=" + e.status) + (e.from === undefined ? "" : ":from=" + e.from);
    const had = new Set(old.map(key));
    const has = new Set(fresh.map(key));
    const out = [];
    for (const e of old) if (!has.has(key(e)) && e.ref !== undefined) out.push({ type: "retract", id, tick, of: e.type, ref: e.ref });
    for (const e of fresh) if (!had.has(key(e))) out.push(e);
    return out;
  }

  return Object.freeze({ clock, random, hash, pickWeighted, shuffle, createHistory, diffEvents });
});

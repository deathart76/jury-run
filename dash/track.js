"use strict";
// Jury Run! 레이스 트랙. 코스(규칙 코어가 만든 것)와 맵(dash/maps.js)을 받아 그릴 조각 목록을 만들고,
// 그 목록으로 three.js 물체를 만든다.
//   layout(course, map)        화면 없이 도는 순수 계산. Node에서 검사한다(tools/check-track.cjs)
//   build(THREE, layout)       조각 목록을 인스턴스 묶음으로 바꾼다. 경기 중에는 새 재질·도형을 만들지 않는다
//   hazardParts(view, map)     경기 중 끼어드는 방해물(스냅숏)을 그릴 조각 목록으로 바꾼다. 이것도 순수 계산이다
// 좌표: s(길 따라 앞으로) → three.js 의 -z, x(좌우) → x, y(높이) → y.
// 원칙: 장애물의 막는 조각은 판정 부피와 보이는 부피가 같다. 꾸밈은 토끼가 지나는 자리를 가리지 않는다.
// 색(9단계): 맵은 톤(먹·몸·밝은 무늬)만 정하고, 어느 오브젝트가 어느 색을 쓰는지는 paint() 가 역할로 정한다.
// 몸은 맵과 같은 톤의 사탕색이고, 알아보는 힘은 먹색 윤곽선(조금 큰 같은 도형을 뒤집어 그린 것)에서 낸다.
// 모양: 해야 할 행동이 윤곽으로 갈린다. 넘는 것은 바닥에 붙은 덩어리, 안 뛰는 것은 기둥에 걸린 가로대, 밟는 것은 낮고 볼록한 쿠션,
// 지나갈 뿐인 띠는 부피도 윤곽선도 없는 바닥 무늬다.
// 브라우저에서는 전역 DashTrack, Node에서는 module.exports.
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const api = factory(node ? require("../core/dash.js") : root.DashCore, node ? require("../base/sim.js") : root.JuryBase);
  if (node) module.exports = api;
  if (root) root.DashTrack = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (Core, Base) {
  const { RULES, SHAPES, HZ } = Core;

  const TILE = 4;               // 바닥 타일 한 줄의 길이(m)
  const THICK = 0.8;            // 길의 두께(m). 솟는 사탕 말뚝이 내려가면 이 안에 숨는다
  const CHUNK = 40;             // 그리기 묶음 하나의 길이(m)
  const MARK = 0.012;           // 바닥 표시가 길 위로 올라온 높이(m)
  const GATE_CLEAR = 5.2;       // 문 가로대의 아래 높이. 트램펄린으로 뜬 토끼의 머리(4.63)보다 높다
  const SPIN_MOVE = Math.round(0.15 * HZ);   // 사탕 말뚝이 오르내리는 데 걸리는 틱
  const RIM = 0.05;             // 윤곽선 두께(m). 5cm 를 넘기지 않는다(막는 방향으로 판정보다 크게 보이지 않게). 20~34m 는 윤곽도 안개도 없어 맨몸이 되기 쉬워 5cm 까지 키웠다(9단계 D3)

  // 길이 가진 레인 구간. 달리는 수만큼만 레인을 만든다(빈자리는 레인이 없다, 2026-12-22). 코어의 레인 번호 0~7 가운데 first 부터 count 개를 쓴다.
  // 한 화면에 길은 하나뿐이라 모듈이 구간 하나를 들고 있고, layout 이 받은 구간으로 바꾼다. 넘기지 않으면 여덟 레인 전부다.
  // laneX 는 코어의 x(여덟 레인 기준, 가운데가 0)와 같은 값을 돌려준다. 그리는 쪽은 길이 화면 가운데에 오게 CENTER 만큼 옮겨 그린다(build 의 group.position.x).
  let LANE_FIRST = 0, LANE_COUNT = RULES.lanes, HALF_TRACK = RULES.lanes * RULES.laneWidth / 2, CENTER = 0;
  const coreX = lane => (lane - (RULES.lanes - 1) / 2) * RULES.laneWidth;
  const laneX = lane => coreX(lane) - CENTER;
  function setLanes(window) {
    const first = window && Number.isInteger(window.first) ? window.first : 0;
    const count = window && Number.isInteger(window.count) ? window.count : RULES.lanes;
    if (first < 0 || count < 1 || first + count > RULES.lanes) throw Error("레인 구간이 올바르지 않습니다: " + first + "부터 " + count + "개");
    LANE_FIRST = first; LANE_COUNT = count;
    HALF_TRACK = count * RULES.laneWidth / 2;
    CENTER = (coreX(first) + coreX(first + count - 1)) / 2;
  }

  // ───────────────────────── 솟는 사탕 말뚝(회전 막대) ─────────────────────────

  // 말뚝이 올라온 정도(0~1). 규칙이 막는 동안에는 항상 1이다.
  // 오르내림은 막지 않는 시간 안에서만 일어난다. 내려가기는 막기가 끝난 직후, 올라오기는 막기 직전.
  // 그래서 보이는 것이 판정보다 항상 넓다(안 보이는 것에 걸리는 일이 없다).
  function spinnerRaise(tick, phase) {
    const { period, block } = SHAPES.spinner;
    const p = ((tick + phase) % period + period) % period;
    if (p < block) return 1;
    const free = p - block;
    const span = period - block;
    if (free < SPIN_MOVE) return 1 - free / SPIN_MOVE;
    if (free > span - SPIN_MOVE) return (free - (span - SPIN_MOVE)) / SPIN_MOVE;
    return 0;
  }

  // ───────────────────────── 색 ─────────────────────────

  function rgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
  }

  // 두 색을 섞는다(k = 0 이면 a, 1 이면 b)
  function mix(a, b, k) {
    const x = rgb(a), y = rgb(b);
    return "#" + x.map((v, i) => Math.round((v + (y[i] - v) * k) * 255).toString(16).padStart(2, "0")).join("");
  }

  // 톤 → 역할별 색. 맵을 늘릴 때는 톤만 새로 정하면 된다.
  // 같은 행동을 요구하는 것끼리 색 계열을 나누지는 않는다(행동은 윤곽으로 가른다). 색은 정체(재료)를 말한다.
  const painted = new WeakMap();
  function paint(tone) {
    if (painted.has(tone)) return painted.get(tone);
    const B = tone.body, L = tone.light;
    const tint = (c, k) => mix(c, L, k), deep = (c, k) => mix(c, tone.ink, k);
    const P = {
      ink: tone.ink, light: L, shade: tone.shade, warn: tone.warn,
      hurdle: { wafer: [B.yellow, tint(B.yellow, 0.3)], cream: tint(B.pink, 0.62) },   // 웨이퍼 과자: 격자 두 장 사이에 크림
      wall: { brick: [B.pink, B.red], icing: L },                                      // 딸기 벽돌 탑: 맨 윗줄은 크림
      arch: { bar: [B.red, L], post: L, band: B.red },                                 // 사탕 지팡이: 빨강·흰 줄무늬
      ring: { bar: B.orange, post: deep(B.orange, 0.25) },                             // 캐러멜 고리
      window: { sill: B.blue, ledge: tint(B.blue, 0.5), bar: [B.blue, tint(B.blue, 0.5)], post: deep(B.blue, 0.2), dough: mix(B.orange, B.yellow, 0.45), icing: tint(B.pink, 0.25) },   // 도너츠(반죽·분홍 아이싱, 스프링클은 파랑)
      tramp: { base: B.green, cushion: tint(B.green, 0.4), arrow: L, pudding: tint(B.yellow, 0.35), stripe: deep(B.orange, 0.8), cherry: B.red },   // 푸딩(밟고 뛴다): 노란 몸·갈색 캐러멜·체리
      spinner: { body: B.purple, cap: L, slot: B.purple },                             // 포도 사탕 말뚝
      balloon: [B.pink, B.orange, B.blue, B.green, B.purple, B.red, B.teal, B.yellow], pickup: B.purple, string: tone.shade, gift: L,
      gate: { post: L, dark: tone.ink, light: L, start: B.blue, goal: B.pink },
      // 띠(환경 연출): 넘을 것이 아니다. 장애물과 같은 포화색(창틀 파랑·말뚝 보라·고리 주황)이면 장애물로 읽혀 오조작이 났으므로(R40 N3) 장애물 팔레트에서 빼
      // 흰빛 쪽으로 옅게 푼다: 바람은 옅은 하늘, 안개는 옅은 라일락, 볕은 옅은 노랑.
      gust: tint(B.blue, 0.6), mist: tint(B.purple, 0.6), sun: tint(B.yellow, 0.55),
      meteor: { mark: tone.warn, rock: B.yellow, tail: tint(B.yellow, 0.5), pit: tone.ink },
      drop: tone.shade,
      // 불량 토끼: 토끼 가운데 혼자 짙은 털(먹색 계열)에 선글라스. 비행접시는 참가자 색과 겹치지 않는 청록
      boss: { hull: B.teal, trim: L, lamp: B.yellow, glass: B.blue, lens: B.blue, fur: mix(tone.ink, L, 0.4), ear: B.pink, muzzle: L, star: B.yellow },
      // 던지는 것과 그것이 거는 상태이상은 같은 색이다: 바나나 = 미끄러짐, 코코넛 = 넉백, 팽이 = 혼란, 건전지 = 스턴
      item: { banana: mix(B.yellow, "#ffe03a", 0.75), peel: deep(mix(B.yellow, "#ffc400", 0.6), 0.12), peelInside: tint(B.yellow, 0.9), coconut: deep(B.orange, 0.35), top: B.purple, battery: B.teal, cell: "#a9b0bd", flameGlow: "#ffd23a", flameCore: "#ff2a2a", cloud: "#ffffff", dust: "#f2e6d3", arm: tint(B.pink, 0.45), string: "#ffffff", bolt: "#ffd21f", skyBubble: "#9fdcff", candyWrap: tint(B.pink, 0.55), balloonHeld: tint(B.red, 0.3), balloons: [B.pink, B.orange, B.blue].map(c => tint(c, 0.3)), floss: tint(B.pink, 0.8), stick: L,
        shield: B.blue, candy: B.pink, rocket: B.orange, leaf: B.green, flame: B.yellow, bomb: tone.ink, fuse: B.orange, spark: B.yellow, blast: B.orange,
        drunk: B.purple, tired: B.blue,
        // 주사위: 밝은 몸에 먹색 눈. 손해인 눈(1·2)은 경고색으로 뜬다. 느려짐은 끌고 가는 추, 큰 점프는 발밑 용수철
        dice: L, pip: tone.ink, weight: tone.shade, spring: tone.shade, springLight: tint(tone.shade, 0.58) }
    };
    painted.set(tone, P);
    return P;
  }

  // 웨이퍼 울타리의 막는 조각. 격자 무늬 과자 두 장 사이에 크림 한 층. 조각을 합친 부피가 판정 부피다.
  // emit(s0, s1, x, 폭, y0, y1, 색). 코스의 울타리와 불량 토끼가 떨어뜨리는 울타리가 같은 모양을 쓴다.
  function hurdleBody(emit, s0, s1, x, h0, h1, P, lane) {
    const wide = RULES.laneWidth * 0.9, cols = 4, cw = wide / cols, a = h0 + (h1 - h0) * 0.36, b = h0 + (h1 - h0) * 0.64;
    for (let j = 0; j < cols; j++) {
      const cx = x - wide / 2 + (j + 0.5) * cw;
      emit(s0, s1, cx, cw, h0, a, P.hurdle.wafer[(j + lane) & 1]);
      emit(s0, s1, cx, cw, b, h1, P.hurdle.wafer[(j + lane + 1) & 1]);
    }
    emit(s0, s1, x, wide, a, b, P.hurdle.cream);
  }
  // 사탕 지팡이 가로대의 막는 조각: 레인 폭을 줄무늬 넷으로 나눈다
  function archBody(emit, s0, s1, x, h0, h1, P, lane) {
    const W = RULES.laneWidth;
    for (let i = 0; i < 4; i++) emit(s0, s1, x - W / 2 + (i + 0.5) * W / 4, W / 4, h0, h1, P.arch.bar[(i + lane) & 1]);
  }

  const zoneAt = (map, s) => map.zones.find(z => s < z.to) || map.zones[map.zones.length - 1];

  // 하늘색. 구역 경계 앞뒤 15m에서 두 구역의 색을 섞는다. out 은 [r, g, b] 배열(새로 만들지 않는다).
  function skyAt(map, s, out) {
    const zones = map.zones;
    let i = zones.findIndex(z => s < z.to);
    if (i < 0) i = zones.length - 1;
    const a = rgb(zones[i].sky);
    let b = a, k = 0;
    const BLEND = 15;
    if (i > 0 && s < zones[i].from + BLEND) { b = rgb(zones[i - 1].sky); k = 0.5 - (s - zones[i].from) / (2 * BLEND); }
    else if (i < zones.length - 1 && s > zones[i].to - BLEND) { b = rgb(zones[i + 1].sky); k = 0.5 - (zones[i].to - s) / (2 * BLEND); }
    k = Math.max(0, Math.min(0.5, k));
    for (let c = 0; c < 3; c++) out[c] = a[c] + (b[c] - a[c]) * k;
    return out;
  }

  // ───────────────────────── 배경 소품 ─────────────────────────

  // 소품은 put(종류, 값들)로 조각을 놓는다. 기준점 (s, x, y)에서의 상대 위치로 적는다.
  // side 는 길 왼쪽이면 -1, 오른쪽이면 +1. 소품은 길 바깥쪽(side 방향)으로만 자란다.
  const PASTEL = ["#ff8fab", "#ffd166", "#8ecae6", "#b5e48c", "#cdb4db", "#f4978e", "#90e0ef"];
  const pick = (rng, list) => list[Math.floor(rng() * list.length)];
  const span = (rng, a, b) => a + rng() * (b - a);

  const PREFABS = {
    // 구름 덩이 위의 작은 집
    house(put, rng, side) {
      const w = span(rng, 2.4, 3.6), h = span(rng, 2.0, 3.4), d = span(rng, 2.4, 3.4);
      const cx = side * w / 2;
      put("ball", { x: cx, y: -0.5, w: w * 1.7, h: 1.6, l: d * 1.7, c: "#ffffff" });
      put("box", { x: cx, y: h / 2, w, h, l: d, c: pick(rng, ["#fff6fa", "#fdf3ff", "#f3fbff", "#fffbea"]) });
      put("cone", { x: cx, y: h + 0.8, w: w * 1.25, h: 1.6, l: d * 1.25, c: pick(rng, PASTEL) });
      put("box", { x: cx - side * (w / 2 - 0.02), y: 0.6, w: 0.1, h: 1.2, l: 0.7, c: "#c98b6b" });
      if (rng() < 0.6) put("box", { x: cx + side * 0.5, y: h + 1.2, w: 0.4, h: 0.9, l: 0.4, c: "#ffffff" });
    },
    // 떠다니는 구름
    cloud(put, rng) {
      const size = span(rng, 2.5, 6);
      const n = 3 + Math.floor(rng() * 3);
      for (let i = 0; i < n; i++) {
        const r = size * span(rng, 0.5, 1);
        put("ball", { s: span(rng, -size, size) * 0.7, x: span(rng, -size, size) * 0.6, y: span(rng, -0.3, 0.3) * size * 0.3, w: r, h: r * 0.6, l: r, c: "#ffffff" });
      }
    },
    // 길 가장자리 밑에 붙은 구름 솜. 길이 하늘에 떠 있는 것처럼 보이게 한다
    puff(put, rng, side) {
      const r = span(rng, 1.4, 2.6);
      put("ball", { x: side * r * 0.25, y: -0.9, w: r, h: r * 0.6, l: r * 1.3, c: "#ffffff" });
    },
    // 풍선이 열린 나무
    balloonTree(put, rng, side) {
      const h = span(rng, 2.6, 5.2);
      const cx = side * 0.4;
      put("ball", { x: cx, y: -0.4, w: 1.8, h: 1.0, l: 1.8, c: "#ffffff" });
      put("cyl", { x: cx, y: h / 2, w: 0.22, h, l: 0.22, c: "#c98b6b" });
      const n = 3 + Math.floor(rng() * 4);
      for (let i = 0; i < n; i++) {
        const r = span(rng, 0.7, 1.15);
        put("ball", { s: span(rng, -0.7, 0.7), x: cx + side * span(rng, 0, 1.1), y: h + span(rng, -0.4, 1.3), w: r, h: r * 1.15, l: r, c: pick(rng, PASTEL) });
      }
    },
    // 웨이퍼를 쌓아 올린 절벽
    waferCliff(put, rng, side) {
      const w = span(rng, 3.5, 6), l = span(rng, 5, 8);
      const layers = 3 + Math.floor(rng() * 4);
      let y = -1.2;
      for (let i = 0; i < layers; i++) {
        const h = span(rng, 1.4, 2.4);
        const inset = i * span(rng, 0.1, 0.5);
        put("box", { x: side * (w / 2 + inset), y: y + h / 2, w, h, l: l - i * 0.3, c: i % 2 ? "#f6d9a4" : "#dba35a" });
        put("box", { x: side * (w / 2 + inset), y: y + h + 0.09, w: w + 0.1, h: 0.18, l: l - i * 0.3 + 0.1, c: "#fff1d0" });
        y += h + 0.18;
      }
    },
    // 길가의 큰 막대사탕
    lollipop(put, rng, side) {
      const h = span(rng, 3.4, 5);
      const cx = side * 0.4;
      put("cyl", { x: cx, y: h / 2, w: 0.16, h, l: 0.16, c: "#ffffff" });
      put("cyl", { x: cx, y: h + 0.7, w: 1.7, h: 0.3, l: 1.7, c: pick(rng, PASTEL), rx: Math.PI / 2 });
      put("cyl", { x: cx, y: h + 0.7, w: 0.9, h: 0.34, l: 0.9, c: "#ffffff", rx: Math.PI / 2 });
    },
    // 발사장 조명탑
    pylon(put, rng, side) {
      const h = 6.4;
      const cx = side * 0.25;
      put("box", { x: cx, y: h / 2, w: 0.3, h, l: 0.3, c: "#ffffff" });
      put("box", { x: cx - side * 0.6, y: h - 0.2, w: 1.5, h: 0.2, l: 0.2, c: "#b6a6f2" });
      put("ball", { x: cx - side * 1.2, y: h - 0.5, w: 0.5, h: 0.5, l: 0.5, c: "#fff3b0" });
      put("box", { x: cx, y: 0.3, w: 0.6, h: 0.6, l: 0.6, c: "#b6a6f2" });
    },
    // 연료통
    tank(put, rng, side) {
      const r = span(rng, 2.2, 3.4), h = span(rng, 3, 5.5);
      const cx = side * r / 2;
      put("cyl", { x: cx, y: h / 2, w: r, h, l: r, c: "#ffffff" });
      put("cyl", { x: cx, y: h * 0.55, w: r + 0.06, h: 0.5, l: r + 0.06, c: pick(rng, ["#ff8fab", "#8ecae6", "#ffd166"]) });
      put("ball", { x: cx, y: h, w: r, h: r * 0.6, l: r, c: "#ffffff" });
    },
    // 결승 직선의 깃발
    flag(put, rng, side) {
      const cx = side * 0.2;
      put("box", { x: cx, y: 2.1, w: 0.12, h: 4.2, l: 0.12, c: "#ffffff" });
      put("box", { s: 0.45, x: cx, y: 3.75, w: 0.06, h: 0.7, l: 0.9, c: pick(rng, PASTEL) });
    },
    // 관중석(계단식 상자와 관중 머리)
    stand(put, rng, side) {
      const l = span(rng, 5, 8);
      for (let i = 0; i < 3; i++) {
        put("box", { x: side * (0.8 + i * 1.1), y: 0.4 + i * 0.4, w: 1.1, h: 0.8 + i * 0.8, l, c: i % 2 ? "#ffe3ec" : "#ffffff" });
        const heads = Math.floor(l / 0.9);
        for (let k = 0; k < heads; k++) {
          if (rng() < 0.25) continue;
          put("ball", { s: -l / 2 + 0.45 + k * 0.9, x: side * (0.8 + i * 1.1), y: 1.1 + i * 1.2, w: 0.5, h: 0.5, l: 0.5, c: pick(rng, PASTEL) });
        }
      }
    },
    // 결승선 뒤의 로켓과 발사탑. 길 한가운데 뒤쪽에 선다(side 0)
    rocket(put) {
      put("cyl", { y: 0.6, w: 11, h: 1.2, l: 11, c: "#e9e4ff" });
      put("cyl", { y: 9, w: 4.2, h: 15, l: 4.2, c: "#ffffff" });
      put("cyl", { y: 6.5, w: 4.3, h: 1.4, l: 4.3, c: "#ff8fab" });
      put("cyl", { y: 13, w: 4.3, h: 0.8, l: 4.3, c: "#8ecae6" });
      put("cone", { y: 19.4, w: 3.9, h: 5.8, l: 3.9, c: "#ff5d8f" });
      put("ball", { s: -2.0, y: 11, w: 1.5, h: 1.5, l: 0.6, c: "#8ecae6" });
      for (const sx of [-1, 1]) put("box", { x: sx * 2.9, y: 3.2, w: 1.8, h: 4.4, l: 0.5, c: "#ff5d8f" });
      put("box", { x: 5.2, y: 10, w: 1.2, h: 20, l: 1.2, c: "#b6a6f2" });
      for (let y = 4; y <= 16; y += 4) put("box", { x: 3.6, y, w: 2.2, h: 0.3, l: 0.6, c: "#b6a6f2" });
    }
  };

  // ───────────────────────── 조각 목록 만들기 ─────────────────────────

  // 조각 하나: { k(도형), g(묶음 이름), s, x, y(모두 중심), w, h, l(가로·높이·앞뒤 길이), c(색) }
  //   k: "box" | "ball" | "cyl" | "cone" | "dome"(반구, 밑이 평평) | "arc"(굽은 관, ∩ 모양)
  //   g: "floor"(길) | "mark"(바닥 표시) | "curb"(가장자리 턱) | "solid"(막는 장애물) | "pad"(트램펄린)
  //      | "trim"(장애물에 붙은 장식. 막는 방향으로 판정보다 5cm 넘게 나가지 않는다) | "rim"(윤곽선. 뒤집어 그린다)
  //      | "deco"(레인 밖의 꾸밈: 기둥 등) | "gate"(출발·결승 문) | "scenery"(배경)
  //   solid·pad·trim·rim·deco 에는 o(장애물 id)가 붙고, 레인마다 따로 있는 것에는 lane 이 붙는다. rx·ry·rz 는 회전(라디안).
  // 카메라(높이 CAM_H, 토끼보다 CAM_BACK 뒤)에서 앞쪽 거리 d, 높이 y 의 점으로 가는 시선이 [w0,w1]×[b,t](카메라로부터의 거리 × 높이) 상자에 막히는가
  const CAM_H = 3.3, CAM_BACK = 6.4;
  // camH 를 넘기면 그 높이의 카메라로 본다(경기 화면은 미리보기보다 낮고 가까운 카메라를 쓴다).
  function sightBlocked(w0, w1, b, t, d, y, camH) {
    const H = camH || CAM_H;
    const ta = Math.max(0, w0 / d), tb = Math.min(1, w1 / d);
    if (ta > tb) return false;
    const ha = H + ta * (y - H), hb = H + tb * (y - H);
    return Math.min(ha, hb) <= t && Math.max(ha, hb) >= b;
  }

  function layout(course, map, lanesWindow, stages) {
    if (!map || !Array.isArray(map.zones) || !map.zones.length) throw Error("맵 정의에 구역이 없습니다.");
    setLanes(lanesWindow);
    const parts = [];
    const start = -map.lead;
    const end = course.length + map.tail;
    const lanes = LANE_FIRST + LANE_COUNT;   // 아래 반복은 LANE_FIRST 부터 lanes 앞까지 돈다
    // 레인별 난이도(작업 순서 15단계): stages 는 레인 번호 → 단계(1~5)다. 레인마다 보는 장애물 목록이 다르고, 그 목록은 판정과 같은 곳
    // (core/dash.js 의 stageObstacles)에서 받는다. 주지 않았거나 모든 레인이 3단계면 아래의 그리기는 전과 똑같다.
    let staged = false;
    if (stages) for (let lane = LANE_FIRST; lane < lanes; lane++) if ((stages[lane] || 3) !== 3) staged = true;
    const listOf = lane => Core.stageObstacles(course, (stages && stages[lane]) || 3);
    // 한 장애물을 같은 모습으로 보는 이웃 레인끼리 묶는다: [그 모습, 묶음의 가운데 x, 레인 수, 첫 레인, 끝 레인]. 덜어낸 레인은 빠진다.
    const groups = base => {
      if (!staged) return [[base, 0, LANE_COUNT, LANE_FIRST, lanes - 1]];
      const out = [];
      for (let lane = LANE_FIRST; lane < lanes; lane++) {
        const v = listOf(lane)[base.id];
        if (v.off) continue;
        const last = out[out.length - 1];
        if (last && last[0] === v && last[4] === lane - 1) { last[4] = lane; last[2]++; }
        else out.push([v, 0, 1, lane, lane]);
      }
      for (const g of out) g[1] = (laneX(g[3]) + laneX(g[4])) / 2;
      return out;
    };
    const W = RULES.laneWidth;
    const P = paint(map.tone);

    const put = (k, g, v) => { parts.push(Object.assign({ k, g }, v)); };
    // s0~s1, y0~y1 구간을 차지하는 상자
    const slab = (g, s0, s1, x, w, y0, y1, c, extra) => put("box", g, Object.assign({ s: (s0 + s1) / 2, x, y: (y0 + y1) / 2, w, h: y1 - y0, l: s1 - s0, c }, extra));
    // 윤곽선: 감쌀 상자보다 RIM 만큼 큰 상자를 뒤집어 그린다
    const rim = (s0, s1, x, w, y0, y1, extra) => slab("rim", s0 - RIM, s1 + RIM, x, w + 2 * RIM, y0 - RIM, y1 + RIM, P.ink, extra);
    // 접지 그림자: 바닥에 붙은 것 밑에 까는 띠. 멀어서 윤곽선이 안 보일 때도 "바닥에 무엇이 있다"가 읽힌다
    const shade = (s0, s1, x, w, extra) => slab("mark", s0 - 0.12, s1 + 0.12, x, w + 0.12, 0, MARK - 0.004, P.shade, extra);

    // 길: 구덩이를 뺀 나머지 구간
    const pits = course.obstacles.filter(o => o.type === "pit").map(o => ({ s0: o.s, s1: o.end, o: o.id })).sort((a, b) => a.s0 - b.s0);
    const floors = [];
    let cursor = start;
    for (const p of pits) {
      if (p.s0 > cursor) floors.push({ s0: cursor, s1: p.s0 });
      cursor = Math.max(cursor, p.s1);
    }
    if (cursor < end) floors.push({ s0: cursor, s1: end });

    // 한 구간을 경계(타일, 묶음, 구역)에서 잘라 [a, b] 목록으로 돌려준다
    const cut = (s0, s1, step) => {
      const list = [];
      let a = s0;
      while (a < s1 - 1e-9) {
        let b = Math.min(s1, (Math.floor(a / step + 1e-9) + 1) * step);
        if (b - a < 1e-6) b = Math.min(s1, b + step);
        list.push([a, b]);
        a = b;
      }
      return list;
    };

    // 미끄럼틀(지형 slide) 구간의 바닥은 얼음빛 두 색으로 깐다(맵이 slideRoad 를 주면 그 색). 높낮이는 dash/bend.js 가 그린다.
    const SLIDE_ROAD = map.slideRoad || ["#f2fbff", "#d6f0ff"];
    const slideAt = s => (course.terrain || []).some(z => z.type === "slide" && s >= z.s && s < z.end);
    for (const f of floors) {
      // 바닥 타일. 레인과 줄이 엇갈리게 두 색을 번갈아 써서 레인과 속도감이 함께 읽힌다(레인 사이에 따로 선을 긋지 않는다)
      for (const [a, b] of cut(f.s0, f.s1, TILE)) {
        const row = Math.floor((a + 1e-6) / TILE);
        const zone = zoneAt(map, (a + b) / 2);
        for (let lane = LANE_FIRST; lane < lanes; lane++) {
          slab("floor", a, b, laneX(lane), W, -THICK, 0, (slideAt((a + b) / 2) ? SLIDE_ROAD : zone.road)[(row + lane) & 1], { lane });
        }
      }
    }
    // 레인별 난이도: 구덩이를 덜어낸 레인에는 그 자리에도 바닥을 깐다
    if (staged) for (const p of pits) for (let lane = LANE_FIRST; lane < lanes; lane++) {
      if (!listOf(lane)[p.o].off) continue;
      for (const [a, b] of cut(p.s0, p.s1, TILE)) {
        const row = Math.floor((a + 1e-6) / TILE), zone = zoneAt(map, (a + b) / 2);
        slab("floor", a, b, laneX(lane), W, -THICK, 0, (slideAt((a + b) / 2) ? SLIDE_ROAD : zone.road)[(row + lane) & 1], { lane });
      }
    }
    // 지형 표시(바닥). 사다리는 가로대를 촘촘히 깔고, 굽잇길은 굽은 쪽 가장자리에 경고색 띠를 두른다(어느 쪽 키인지가 길에서 읽히게), 오르막은 앞쪽을 가리키는 줄을 깐다.
    for (const z of course.terrain || []) {
      if (z.type === "ladder") {
        for (let at = z.s; at < z.end; at += 0.5) slab("mark", at, at + 0.14, 0, HALF_TRACK * 2, 0, MARK + 0.004, P.ink);
        for (const side of [-1, 1]) slab("mark", z.s, z.end, side * (HALF_TRACK - 0.08), 0.16, 0, MARK + 0.006, P.ink);
      } else if (z.type === "curve") {
        for (const [a, b] of cut(z.s, z.end, TILE)) if (Math.floor(a / TILE) & 1) slab("mark", a, b, z.dir * (HALF_TRACK - 0.25), 0.5, 0, MARK + 0.004, P.warn);
      } else if (z.type === "decks") {
        // 다층 발판: 위층은 살만 있는 다리로 그린다(아래층의 내 토끼를 가리지 않게). 발판 앞 도약 표시는 바닥의 경고색 띠다(여기서 뛴다).
        for (const p of z.plats) {
          for (let at = p.s; at < p.end - 0.2; at += 0.9) slab("solid", at, at + 0.28, 0, HALF_TRACK * 2, z.h - 0.12, z.h, P.balloon[(Math.round(at / 0.9)) & 7]);
          for (const side of [-1, 1]) { slab("solid", p.s, p.end, side * (HALF_TRACK - 0.06), 0.12, z.h - 0.16, z.h + 0.04, P.ink); for (const ps of [p.s + 0.1, p.end - 0.1]) slab("solid", ps - 0.08, ps + 0.08, side * (HALF_TRACK + 0.1), 0.16, 0, z.h, P.ink); }
          for (let at = p.s - RULES.deckPad; at < p.s - 0.4; at += 0.8) slab("mark", at, at + 0.4, 0, HALF_TRACK * 2, 0, MARK + 0.004, P.warn);
        }
      } else if (z.type === "climb") {
        for (let at = z.s + 1; at < z.end; at += 3) slab("mark", at, at + 0.2, 0, HALF_TRACK * 1.6, 0, MARK + 0.004, P.shade);
      }
    }
    // 폭이 있는 맵(공유구역, 계획서 2.4절). 레인 폭은 그대로 두고, 레인 경계를 가운데로 한 띠(폭 = 레인 폭 × side.band)가 공유구역이다.
    // 띠는 바닥 표시로 깔고(맵의 shared.road 두 색), 맨 끝 두 레인의 바깥 띠는 서로 같은 띠다(고리). 줄기둥은 줄마다 막힌 자리에 선다.
    if (course.side) {
      const bw = W * course.side.band, colors = (map.shared && map.shared.road) || ["#fff1c9", "#ffe2a6"];
      const edges = [];
      for (let lane = LANE_FIRST; lane <= lanes; lane++) edges.push(laneX(lane) - W / 2);
      for (const f of floors) for (const [a, b] of cut(f.s0, f.s1, TILE * 2)) {
        const row = Math.floor((a + 1e-6) / (TILE * 2));
        edges.forEach((x, i) => {
          const outer = i === 0 || i === edges.length - 1;
          slab("mark", a, b, outer ? x + (i === 0 ? bw / 4 : -bw / 4) : x, outer ? bw / 2 : bw, 0, MARK - 0.002, colors[(row + i) & 1]);
        });
      }
      // 레인별 난이도로 구덩이를 덜어낸 자리: 바닥을 깔았으니 띠도 잇는다(양옆 레인이 모두 덜어진 경계만. 살아 있는 구덩이 쪽은 띠를 깔지 않는 원래 설계 그대로)
      if (staged) for (const p of pits) for (const [a, b] of cut(p.s0, p.s1, TILE * 2)) {
        const row = Math.floor((a + 1e-6) / (TILE * 2));
        edges.forEach((x, i) => {
          for (let lane = Math.max(LANE_FIRST, LANE_FIRST + i - 1); lane <= Math.min(lanes - 1, LANE_FIRST + i); lane++) if (!listOf(lane)[p.o].off) return;
          const outer = i === 0 || i === edges.length - 1;
          slab("mark", a, b, outer ? x + (i === 0 ? bw / 4 : -bw / 4) : x, outer ? bw / 2 : bw, 0, MARK - 0.002, colors[(row + i) & 1]);
        });
      }
      const POLE = 2.6, PW = bw * 0.8;
      const pole = (g, x, wide) => {
        rim(g.s, g.s + 0.6, x, wide, 0, POLE);
        for (let i = 0; i < 4; i++) slab("solid", g.s, g.s + 0.6, x, wide, i * POLE / 4, (i + 1) * POLE / 4, P.arch.bar[i & 1]);
        shade(g.s, g.s + 0.6, x, wide);
      };
      for (const g of course.gates || []) {
        for (let lane = LANE_FIRST; lane < lanes; lane++) {
          if (g.own[lane]) pole(g, laneX(lane), PW);
          if (g.band[lane]) {
            // 오른쪽 띠. 맨 끝 레인의 오른쪽 띠는 맨 앞 레인의 왼쪽 띠와 같으므로 양 끝에 반쪽씩 세운다
            if (lane < lanes - 1) pole(g, laneX(lane) + W / 2, PW);
            else { pole(g, laneX(lane) + W / 2 - PW / 4, PW / 2); pole(g, laneX(LANE_FIRST) - W / 2 + PW / 4, PW / 2); }
          }
        }
      }
    }
    // 구덩이: 구멍으로 읽혀야 한다. ① 끊긴 길 밑에 먹색 바닥을 깔고 건너편 벽(길의 단면)을 먹색으로 칠해 "깊은 구멍"이 보이게 한다
    // ② 앞뒤 가장자리에는 경고색·흰색을 번갈아 칠한 줄무늬 띠(공사장 안전 띠)를 두른다 ③ 끊긴 자리 밑에서 구름이 삐져나온다(길 높이보다 낮아 건널 거리는 그대로 보인다)
    const TAPE = 8, TAPE_W = HALF_TRACK * 2 / TAPE;
    for (const p of pits) {
      // 레인별 난이도: 구덩이가 있는 레인의 묶음마다 그린다(단계를 주지 않으면 길 전체가 한 묶음이다)
      const spans = staged ? groups({ id: p.o }).map(g => [g[1], g[2] * W]) : [[0, HALF_TRACK * 2]];
      for (const [cx, cw] of spans) {
        slab("trim", p.s0, p.s1, cx, cw, -THICK - 0.1, -THICK, P.ink, { o: p.o });
        slab("trim", p.s1 - 0.05, p.s1, cx, cw, -THICK, 0, mix(P.ink, P.light, 0.1), { o: p.o });
        for (const [a, b] of [[p.s0 - 0.3, p.s0], [p.s1, p.s1 + 0.3]]) {
          slab("mark", a, b, cx, cw, 0, MARK + 0.003, P.warn, { o: p.o });
          for (let i = 1; i < TAPE; i += 2) { const tx = -HALF_TRACK + (i + 0.5) * TAPE_W; if (tx > cx - cw / 2 - 1e-9 && tx < cx + cw / 2 + 1e-9) slab("trim", a, b, tx, TAPE_W, MARK + 0.003, MARK + 0.006, P.light, { o: p.o }); }
        }
      }
      for (let lane = LANE_FIRST; lane < lanes; lane++) {
        if (staged && listOf(lane)[p.o].off) continue;
        for (const s of [p.s0 + 0.12, p.s1 - 0.12]) put("ball", "trim", { s, x: laneX(lane), y: -0.86, w: W * 1.08, h: 0.7, l: 1.0, c: "#ffffff", o: p.o });
      }
      // 길 양옆 턱 위에 세운 줄무늬 말뚝(앞뒤 가장자리). 멀리서도 "여기 끊겼다"가 보이고, 구덩이는 장애물이 아니므로 가로로 잇지 않는다
      const curbTop = map.lane.curbHeight;
      for (const side of [-1, 1]) {
        if (staged && listOf(side < 0 ? LANE_FIRST : lanes - 1)[p.o].off) continue;   // 맨 끝 레인에 구덩이가 없으면 그쪽 말뚝도 없다
        for (const ps of [p.s0 - 0.2, p.s1 + 0.2]) {
          const px = side * (HALF_TRACK + 0.15);
          put("cyl", "deco", { s: ps, x: px, y: curbTop + 0.4, w: 0.2, h: 0.8, l: 0.2, c: P.light, o: p.o });
          for (const k of [0.25, 0.6]) put("cyl", "deco", { s: ps, x: px, y: curbTop + 0.8 * k, w: 0.22, h: 0.18, l: 0.22, c: P.warn, o: p.o });
          put("ball", "deco", { s: ps, x: px, y: curbTop + 0.88, w: 0.26, h: 0.26, l: 0.26, c: P.warn, o: p.o });
        }
      }
    }
    // 가장자리 턱. 구덩이 위로도 이어져 끊긴 자리가 잘 보인다
    for (const zone of map.zones) {
      const z0 = zone === map.zones[0] ? start : zone.from;
      const z1 = zone === map.zones[map.zones.length - 1] ? end : zone.to;
      // 턱은 곡선을 따라가야 해서 노면과 같은 TILE(4m) 로 자른다. CHUNK(40m) 로 자르면 상자 하나가 현이 되어 굽은 길에서 2~4m 어긋난다(R49 P2).
      for (const [a, b] of cut(z0, z1, TILE)) {
        for (const side of [-1, 1]) slab("curb", a, b, side * (HALF_TRACK + 0.15), 0.3, -0.12, map.lane.curbHeight, zone.curb);
      }
    }

    // 장애물
    const fullW = (LANE_COUNT - 1) * W + W * 0.9;      // 모든 레인의 막는 조각을 한 번에 두르는 폭
    const spinners = [];
    const rings = [];
    for (const base of course.obstacles) {
      if (base.type === "pit") continue;
      const mid = (base.s + base.end) / 2;
      for (let lane = LANE_FIRST; lane < lanes; lane++) {
        const o = staged ? listOf(lane)[base.id] : base;   // 이 레인이 보는 모습(레인별 난이도)
        if (o.off) continue;                               // 이 레인에서는 덜어낸 자리
        const x = laneX(lane);
        const tag = { o: o.id, lane };
        const solid = (a, b, px, w, y0, y1, c) => slab("solid", a, b, px, w, y0, y1, c, tag);
        if (o.type === "hurdle") {
          // 웨이퍼 울타리(넘는다): 바닥에 붙은 낮은 덩어리
          hurdleBody(solid, o.s, o.end, x, o.h0, o.h1, P, lane);
          // 윗면에 뿌린 알록달록한 스프링클(장식. 판정과 무관하게 아주 작다)
          [-0.3, -0.1, 0.12, 0.32].forEach((dx, i) => put("ball", "trim", { s: mid + ((i & 1) ? 0.05 : -0.05) * (o.end - o.s), x: x + dx, y: o.h1, w: 0.1, h: 0.08, l: 0.1, c: [P.wall.brick[0], P.window.sill, P.tramp.base, P.spinner.body][(i + lane) & 3], o: o.id, lane }));
        } else if (o.type === "wall") {
          // 딸기 벽돌 탑(넘는다, 긴 점프): 두 색 벽돌을 엇갈려 쌓고 맨 윗줄은 크림. 울타리와는 높이와 벽돌 무늬로 갈린다
          // 부딪히면 그 레인의 벽이 무너져 사라지므로 벽에 딸린 조각마다 표시(brk)를 달아 둔다
          const rows = 5, cols = 2;
          const step = (o.h1 - o.h0) / rows, wide = W * 0.9 / cols;
          const brick = Object.assign({ brk: true }, tag);
          for (let i = 0; i < rows; i++) {
            for (let j = 0; j < cols; j++) {
              slab("solid", o.s, o.end, x - W * 0.45 + (j + 0.5) * wide, wide, o.h0 + i * step, o.h0 + (i + 1) * step, i === rows - 1 ? P.wall.icing : P.wall.brick[(i + j) & 1], brick);
            }
          }
          // 흘러내린 크림(앞면에 2cm 붙인 장식)
          const drip = o.h1 - step;
          for (const [dx, dh] of [[-0.46, 0.3], [-0.05, 0.16], [0.4, 0.38]]) slab("trim", o.s - 0.02, o.s, x + dx, 0.22, drip - dh, drip, P.wall.icing, brick);
          // 맨 위 크림 위의 체리. 장식은 판정 부피 위 5cm 안에 있어야 하므로(검사) 납작하게 눌러 얹는다. 벽이 무너지면 함께 사라진다
          put("ball", "trim", Object.assign({ s: mid, x, y: o.h1, w: 0.3, h: 0.1, l: 0.3, c: P.wall.brick[1] }, brick));
          rim(o.s, o.end, x, W * 0.9, o.h0, o.h1, brick);
          shade(o.s, o.end, x, W * 0.9, brick);
        } else if (o.type === "ring") {
          // 고리: 부딪히면 그 레인의 것이 부서져 사라지므로 움직이는 묶음으로 둔다
          rings.push({ o: o.id, lane, x, s0: o.s, s1: o.end, h0: o.h0, h1: o.h1, u0: o.u0, u1: o.u1, w: W * 0.9 });
        } else if (o.type === "window") {
          // 도너츠(구멍으로 지나간다): 아래 반죽 턱(h0~h1)과 위 분홍 아이싱 가로대(u0~u1)가 판정 부피이고, 그 사이 구멍(짧은 점프의 높이)이 도너츠의 구멍이다.
          // 구멍 양옆에는 반죽 구슬을 레인 가장자리(토끼가 지나는 자리 밖)에 쌓아 둥근 테두리를 이루게 한다. 아이싱에는 스프링클.
          const ledge = o.h1 - (o.h1 - o.h0) * 0.2;
          solid(o.s, o.end, x, W * 0.9, o.h0, ledge, P.window.dough);
          solid(o.s, o.end, x, W * 0.9, ledge, o.h1, mix(P.window.dough, P.light, 0.35));
          for (let i = 0; i < 4; i++) {
            slab("solid", o.s, o.end, x - W / 2 + (i + 0.5) * W / 4, W / 4, o.u0, o.u1, i & 1 ? P.window.icing : mix(P.window.icing, P.light, 0.3), Object.assign({ upper: true }, tag));
          }
          const hole = o.u0 - o.h1, n = Math.max(2, Math.round(hole / 0.42));
          for (const side of [-1, 1]) for (let k = 0; k < n; k++) {
            const t = (k + 0.5) / n, bow = Math.sin(t * Math.PI) * 0.06;
            put("ball", "deco", Object.assign({ s: mid, x: x + side * (W * 0.42 + bow), y: o.h1 + hole * t, w: 0.36, h: Math.min(0.5, hole / n + 0.08), l: Math.max(0.4, o.end - o.s), c: P.window.dough }, tag));
          }
          for (let i = 0; i < 4; i++) put("ball", "trim", Object.assign({ s: mid + ((i & 1) ? 0.05 : -0.05) * (o.end - o.s), x: x - 0.5 + i * 0.33, y: o.u1, w: 0.1, h: 0.06, l: 0.1, c: [P.wall.icing, P.tramp.base, P.window.sill, P.spinner.body][(i + lane) & 3] }, tag));
        } else if (o.type === "arch") {
          // 사탕 지팡이 가로대(뛰지 않는다): 기둥에 걸려 있고 아래가 뚫려 있다
          archBody(solid, o.s, o.end, x, o.h0, o.h1, P, lane);
        } else if (o.type === "tramp") {
          // 푸딩(밟고 뛴다. 밟지 않고 지나치면 걸린다): 노란 몸 위에 갈색 캐러멜을 얹고 맨 위에 체리. 길이 2.5m 전체가 밟는 자리다.
          const len = o.end - o.s;
          // 높이는 판정 부피(0.2m)를 넘지 않게 낮게 눌러 놓는다(검사: 보이는 부피 = 판정 부피). 캐러멜과 체리는 그 위 5cm 안의 장식이다.
          put("dome", "pad", Object.assign({ s: mid, x, y: 0.1, w: W * 0.86, h: 0.2, l: len, c: P.tramp.pudding }, tag));
          put("ball", "trim", Object.assign({ s: o.end - 0.3, x, y: 0.215, w: 0.22, h: 0.07, l: 0.22, c: P.tramp.cherry }, tag));   // 줄무늬와 겹치지 않게 판 끝쪽에 둔다
          rim(o.s, o.end, x, W * 0.86, 0, 0.2, tag);
          shade(o.s, o.end, x, W * 0.86, tag);
          // 밟는 자리 표시: 푸딩 윗면(밟는 자리 2.5m 전체)에 진한 갈색 셰브론(>) 세 줄. 꼭짓점이 진행 방향을 가리킨다.
          // R44 T4 P2: 처음에는 푸딩 앞 바닥(0.7·1.65·2.6m 전)에 화살표를 깔았는데, 거기서 누르면 판 밖이라 4/4 실패했다(판정은 판 위 2.5m ≈ 0.28초뿐).
          // 그래서 표식을 판 위로 옮겼다 — 표식이 보이는 곳이 곧 눌러서 성공하는 곳이다. 모자(R43 D4)는 줄무늬와 겹쳐 지저분해 뺐고 체리는 판 끝쪽으로 옮겼다.
          // R43 D3: 카메라가 내 레인 중심선 위라 토끼가 가운데를 덮는다 — 줄무늬를 토끼 폭(0.4m) 바깥까지 벌린다(꼭짓점 둘레 ±0.3m).
          // 색은 stripe(주황을 0.8 만큼 어둡게 한 갈색, 판 노란색 대비 3:1 이상). 높이는 돔 표면 + 0.012m(실측 0.173~0.192m, 윗면 최대 0.207m)이고, 평평한 상자라 곡면과의 잔차(바깥 줄 표면 아래 약 7mm)가 남는다.
          // R45 D4: 줄무늬를 평평한 높이(0.205)에 두면 돔 곡면의 앞뒤에서 6~12cm 떴다. 돔(타원체 반구)의 그 자리 높이 + 1cm 에 얹고, 판 가운데 쪽(길이의 1/4 안)으로 모은다.
          for (const k of [0, 1, 2]) for (const side of [-1, 1]) {
            const d = (k - 1) * 0.5, dx = side * 0.3, hh = 0.2 * Math.sqrt(Math.max(0, 1 - (d / (len / 2)) ** 2 - (dx / (W * 0.43)) ** 2));
            put("box", "trim", Object.assign({ s: mid + d, x: x + dx, y: Math.max(0.1, hh) + 0.012, w: 0.7, h: 0.03, l: 0.18, ry: -side * 0.7, c: P.tramp.stripe }, tag));
          }
        } else if (o.type === "spinner") {
          // 솟는 사탕 말뚝: 움직이는 몸통은 따로 그리고, 바닥에는 솟을 자리를 표시해 둔다
          slab("mark", o.s - 0.08, o.end + 0.08, x, W * 0.9 + 0.16, 0, MARK - 0.004, P.spinner.slot, tag);
          spinners.push({ o: o.id, lane, x, s0: o.s, s1: o.end, h0: o.h0, h1: o.h1, w: W * 0.9, phase: o.phase });
        }
      }
      // 레인을 가로질러 하나로 이어진 것은 윤곽선도 하나로 두른다(레인 사이의 틈은 먹색 금으로 보인다)
      // 레인별 난이도: 같은 모습으로 보는 이웃 레인의 묶음마다 두른다(단계를 주지 않으면 길 전체가 한 묶음이라 전과 같다)
      for (const [o, cx, n, l0] of groups(base)) {
      const fw = (n - 1) * W + W * 0.9, aw = n * W;
      if (o.type === "hurdle") { rim(o.s, o.end, cx, fw, o.h0, o.h1, { o: o.id }); shade(o.s, o.end, cx, fw, { o: o.id }); }
      if (o.type === "window") { rim(o.s, o.end, cx, fw, o.h0, o.h1, { o: o.id }); rim(o.s, o.end, cx, aw, o.u0, o.u1, { o: o.id }); shade(o.s, o.end, cx, fw, { o: o.id }); }
      if (o.type === "arch") rim(o.s, o.end, cx, aw, o.h0, o.h1, { o: o.id });
      if (o.type === "arch") {
        // 큰 캔디케인이 길 위로 머리를 내밀고 있다: 왼쪽 가장자리에 굵은 지팡이가 서서 위에서 꺾여 가로대(굵은 줄무늬 막대)가 되고,
        // 오른쪽 끝은 아래로 처진 끝자락이다. 레인 사이에 기둥을 세우지 않아 앞길이 트인다. 판정은 가로대(h0~h1) 그대로.
        const ends = o.end - o.s > 1 ? [o.s + 0.2, o.end - 0.2] : [mid];
        const left = cx - aw / 2 - 0.12, right = cx + aw / 2 + 0.12, thick = 0.34;
        const cane = l0 === LANE_FIRST;   // 길의 왼쪽 끝에서 시작하는 묶음에만 지팡이를 세운다. 길 안쪽에서 끊긴 가로대는 왼쪽에도 처진 끝자락만 단다(레인 사이에 기둥을 세우지 않는다)
        for (const ps of ends) {
          if (!cane) {
            put("cyl", "deco", { s: ps, x: left, y: (o.h0 - 0.1 + o.h1) / 2, w: thick * 0.8, h: o.h1 - o.h0 + 0.1, l: thick * 0.8, c: P.arch.post, o: o.id });
            put("ball", "deco", { s: ps, x: left, y: o.h0 - 0.1, w: thick * 0.8, h: thick * 0.8, l: thick * 0.8, c: P.arch.band, o: o.id });
          }
          if (cane) put("cyl", "deco", { s: ps, x: left, y: o.h1 / 2, w: thick, h: o.h1, l: thick, c: P.arch.post, o: o.id });
          if (cane) for (const k of [0.18, 0.4, 0.62, 0.84]) put("cyl", "deco", { s: ps, x: left, y: o.h1 * k, w: thick + 0.02, h: 0.2, l: thick + 0.02, c: P.arch.band, o: o.id });
          if (cane) put("cyl", "rim", { s: ps, x: left, y: o.h1 / 2, w: thick + 0.06, h: o.h1, l: thick + 0.06, c: P.ink, o: o.id });
          if (cane) put("ball", "deco", { s: ps, x: left, y: o.h1 - 0.02, w: thick + 0.1, h: thick + 0.1, l: thick + 0.1, c: P.arch.band, o: o.id });      // 꺾이는 모서리
          put("cyl", "deco", { s: ps, x: right, y: (o.h0 - 0.1 + o.h1) / 2, w: thick * 0.8, h: o.h1 - o.h0 + 0.1, l: thick * 0.8, c: P.arch.post, o: o.id });    // 처진 끝자락
          put("ball", "deco", { s: ps, x: right, y: o.h0 - 0.1, w: thick * 0.8, h: thick * 0.8, l: thick * 0.8, c: P.arch.band, o: o.id });
        }
      }
      }
    }

    // 풍선 줄(아이템). 풍선은 토끼마다 따로 사라지므로 움직이는 묶음으로 둔다
    const balloons = [];
    course.itemRows.forEach((s, row) => {
      for (let lane = LANE_FIRST; lane < lanes; lane++) {
        balloons.push({ row, lane, s, x: laneX(lane), y: 1.45, d: 0.6, tied: !pits.some(p => s > p.s0 && s < p.s1 && !(staged && listOf(lane)[p.o].off)), c: P.pickup });
      }
      // 폭이 있는 맵: 공유구역(레인 경계의 띠)마다 풍선 하나. 먼저 닿은 한 명만 받으므로 색을 달리한다(노랑). 맨 끝의 띠는 고리라 양 끝에 하나씩 그린다(같은 풍선).
      if (course.side) {
        for (let lane = LANE_FIRST; lane < lanes; lane++) {
          const other = lane < lanes - 1 ? lane + 1 : LANE_FIRST;
          const bs = s + RULES.bandBalloon[lane % 2];   // 띠 풍선은 줄 위치보다 앞에 놓여, 한 레인의 세 풍선이 나란히 서지 않는다
          const one = x => balloons.push({ row, lane, other, band: lane, s: bs, x, y: 1.75, d: 0.68, tied: !pits.some(p => bs > p.s0 && bs < p.s1 && !(staged && listOf(lane)[p.o].off)), c: P.balloon[7] });
          one(laneX(lane) + W / 2);
          if (lane === lanes - 1 && LANE_COUNT > 1) one(laneX(LANE_FIRST) - W / 2);
        }
      }
    });

    // 출발·결승 문과 바닥의 바둑판 띠
    const gate = (s, banner) => {
      for (const side of [-1, 1]) slab("gate", s - 0.25, s + 0.25, side * (HALF_TRACK + 0.9), 0.5, -0.12, GATE_CLEAR + 1.2, P.gate.post);
      const cells = LANE_COUNT * 2;
      const cw = (HALF_TRACK * 2 + 2.3) / cells;
      for (let i = 0; i < cells; i++) {
        for (let r = 0; r < 2; r++) {
          const dark = (i + r) & 1;
          slab("gate", s - 0.2, s + 0.2, -HALF_TRACK - 1.15 + (i + 0.5) * cw, cw, GATE_CLEAR + r * 0.6, GATE_CLEAR + (r + 1) * 0.6, dark ? banner : P.gate.light);
        }
      }
      const tw = W / 2;
      for (let i = 0; i < LANE_COUNT * 2; i++) {
        for (let r = 0; r < 2; r++) {
          slab("mark", s - 0.4 + r * 0.4, s + r * 0.4, -HALF_TRACK + (i + 0.5) * tw, tw, 0, MARK + 0.002, (i + r) & 1 ? P.gate.dark : P.gate.light);
        }
      }
    };
    gate(0, P.gate.start);
    gate(course.length, P.gate.goal);

    // 배경 소품. 코스 난수와 섞이지 않게 따로 뽑는다(같은 시드면 같은 배경)
    const rng = Base.random(((course.seed || 0) ^ 0x1f83d9ab) >>> 0);
    const place = (name, s, x, y, side) => {
      const prefab = PREFABS[name];
      if (!prefab) throw Error("모르는 배경 소품입니다: " + name);
      prefab((k, v) => put(k, "scenery", Object.assign({}, v, { s: s + (v.s || 0), x: x + (v.x || 0), y: y + (v.y || 0) })), rng, side);
    };
    for (const zone of map.zones) {
      const z0 = zone === map.zones[0] ? start : zone.from;
      const z1 = zone === map.zones[map.zones.length - 1] ? end : zone.to;
      for (const rule of zone.scenery) {
        const sides = rule.side === "left" ? [-1] : rule.side === "right" ? [1] : [-1, 1];
        for (const side of sides) {
          let s = z0 + rng() * rule.every;
          while (s < z1) {
            const off = span(rng, rule.off[0], rule.off[1]);
            const y = rule.y ? span(rng, rule.y[0], rule.y[1]) : 0;
            place(rule.prefab, s, side * (HALF_TRACK + 0.3 + off), y, side);
            s += rule.every * span(rng, 0.7, 1.3);
          }
        }
      }
    }
    if (map.finish) place(map.finish.prefab, end + map.finish.behind, 0, -0.6, 0);

    // 시야를 가릴 수 있는 장애물(가로대·창틀): 막는 높이 구간(h)과, 바로 뒤에 이어지는 다음 장애물의 시작 거리·높이(next).
    // 카메라는 토끼 5.0m 뒤 2.7m 높이에서 보므로(game/race.js 의 cam.back·cam.up) 높이 1.5m 벽은 그 뒤 10m 남짓을, 가로대(2.3m)와 창틀의 윗가로대(2.7m)는 더 먼 길을 가린다.
    // 정말 시선이 막힐 때만 반투명으로 바꾼다(build 의 ghostFor, 판정은 sightBlocked)
    // 벽은 비침 대상이 아니다(2026-12-27 사용자 지시, R49): 멀리서 비치다가 7m 에서 갑자기 실물이 되면 "나타나는 것"처럼 보인다. 벽은 항상 실물로 그린다.
    // 가로대·창틀은 가림 구간이 길어 그대로 비친다. 고리는 원래 대상이 아니다. 네 종류를 달리 다룬다.
    const ordered = course.obstacles.slice().sort((a, b) => a.s - b.s);
    // 레인별 난이도: 레인마다 모습이 다른 장애물은 비침 대상에서 뺀다(비침은 길 전체 폭으로 그린다. 없는 레인 위에 그리면 그림과 판정이 어긋난다)
    const whole = o => { const g = groups(o); return g.length === 1 && g[0][0] === o && g[0][2] === LANE_COUNT; };
    const ghostable = course.obstacles.filter(o => (o.type === "arch" || o.type === "window") && (!staged || whole(o))).map(o => {
      const next = ordered.find(q => q.s > o.s + 1e-9);
      return { id: o.id, type: o.type, s0: o.s, s1: o.end, h: o.type === "window" ? [[o.h0, o.h1], [o.u0, o.u1]] : [[o.h0, o.h1]], next: next ? { s: next.s, top: next.h1 || 0 } : null };
    });
    return {
      map: map.id, seed: course.seed, length: course.length, start, end,
      lanes: LANE_COUNT, laneFirst: LANE_FIRST, center: CENTER, laneWidth: W, half: HALF_TRACK, chunk: CHUNK,
      floors, pits, parts, spinners, rings, balloons, ghostable,
      zones: map.zones.map(z => ({ name: z.name, from: z.from, to: z.to }))
    };
  }

  // ───────────────────────── 경기 중 방해물 ─────────────────────────

  // 스냅숏의 방해물·불량 토끼·상태이상을 그릴 조각 목록으로 바꾼다(순수 계산, 매 프레임 부른다).
  //   view = { at: 경기 시각(초, 틱 사이 보간), hazards: snapshot.hazards, boss: snapshot.boss(x 를 주면 그 자리),
  //            runners: [{ x, y, s, held(든 아이템 이름), rage(분노), drunk, tired, slip, stun, confuse, shield, candy, balloon, rocket,
  //                        slow(주사위 2), bigJump(주사위 3, 아직 안 쓴 큰 점프), dice: { value, age(초) }(방금 굴린 눈) }],
  //            shots: [{ kind, k(0~1 날아간 정도), from: { x, y, s }, to: { x, y, s } }] }
  // 원칙은 장애물과 같다. 막는 것(유성 구덩이, 떨어진 울타리·막대, 돌진, 바나나)은 판정 부피 그대로 그린다.
  // 예고는 걸릴 자리의 바닥에 먼저 뜬다: 테두리는 처음부터 다 보이고 안쪽이 시간에 맞춰 채워진다(깜빡이지 않는다).
  // 띠(돌풍·안개·땡볕)는 걸리는 구간 전체를 바닥 띠와 옅은 장막(veil)으로 보이고, 무늬로 종류를 가른다. 부피도 윤곽선도 없다(막는 것으로 읽히면 안 된다).
  // 조각에 rim 이 참이면 윤곽선(뒤집어 그리는 먹색)이고, veil 이 참이면 반투명 장막이다.
  const FX_WHY = 0.8, FX_CONFETTI = 6;   // 원인별 효과물이 보이는 시간, 1위 색종이가 떨어지는 시간(초)
  function hazardParts(view, map) {
    const out = [];
    const P = paint(map.tone), W = RULES.laneWidth, at = view.at || 0, top = MARK + 0.006, EDGE = 0.12;
    const part = (k, s, x, y, w, h, l, c, extra) => { out.push(Object.assign({ k, s, x, y, w, h, l, c }, extra)); };
    const slab = (s0, s1, x, w, y0, y1, c, extra) => part("box", (s0 + s1) / 2, x, (y0 + y1) / 2, w, y1 - y0, s1 - s0, c, extra);
    const ball = (s, x, y, w, h, c, extra) => part("ball", s, x, y, w, h, w, c, extra);
    // 윤곽선: 같은 도형을 RIM 만큼 키워 먹색으로
    const rim = (k, s, x, y, w, h, l, extra) => part(k, s, x, y, w + 2 * RIM, h + 2 * RIM, l + 2 * RIM, P.ink, Object.assign({ rim: true }, extra));
    const rimSlab = (s0, s1, x, w, y0, y1) => rim("box", (s0 + s1) / 2, x, (y0 + y1) / 2, w, y1 - y0, s1 - s0);
    const rimBall = (s, x, y, w, h) => rim("ball", s, x, y, w, h, w);
    // 범위 표시: 테두리 없이 투명한 장막 한 장(조각 1개)으로 칠한다(테두리 4조각이던 것을 줄였다)
    const frame = (s0, s1, x0, x1, c) => slab(s0, s1, (x0 + x1) / 2, x1 - x0, 0, top, c, { veil: true });
    // 가로 줄무늬. 예고가 진행된 만큼(k) 가까운 쪽부터 채워진다
    const rows = (s0, s1, x0, x1, c, k) => {
      const n = Math.max(1, Math.round((s1 - s0) / 2));
      for (let i = 0; i < Math.ceil(n * k - 1e-9); i++) { const a = s0 + (i + 0.5) * (s1 - s0) / n; slab(a - 0.2, a + 0.2, (x0 + x1) / 2, x1 - x0 - EDGE * 2, 0, top, c); }
    };
    let ram = null;
    for (const h of view.hazards || []) {
      const s0 = h.s, s1 = h.s + h.length, mid = (s0 + s1) / 2;
      const live = at >= h.warnUntil;
      const k = live ? 1 : Math.max(0, Math.min(1, (at - h.warnFrom) / (h.warnUntil - h.warnFrom)));
      const x0 = laneX(Math.min(...h.lanes)) - W / 2, x1 = laneX(Math.max(...h.lanes)) + W / 2, x = (x0 + x1) / 2;
      if (h.band) {
        const c = P[h.type];
        if (!c) continue;
        if (!live) frame(s0, s1, x0, x1, c);      // 작용 중에는 아래 높은 장막이 범위를 칠한다
        rows(s0, s1, x0, x1, c, k);
        if (!live) continue;
        // 작용 중에도 높은 장막은 두지 않는다: 바닥과 장애물이 파랗게 가려져 길 읽기가 어려웠다(사용자 의견 2026-12-23). 범위는 바닥 줄무늬와 흐르는 무늬로 보인다.
        h.lanes.forEach((lane, i) => {
          for (let j = 0; j < 2; j++) {
            const u = (at * (h.type === "gust" ? 0.9 : 0.25) + i * 0.37 + j * 0.5) % 1, lx = laneX(lane) + (j ? 0.3 : -0.3);
            if (h.type === "gust") slab(s1 - u * h.length - 0.8, s1 - u * h.length + 0.8, lx, 0.06, 0.5 + j * 0.6, 0.56 + j * 0.6, c);      // 달려오는 쪽으로 흐르는 바람 줄
            else if (h.type === "mist") ball(s0 + u * h.length, lx, 0.7 + Math.sin(at * 2 + i + j * 2) * 0.2, 0.7, 0.45, c);              // 떠다니는 안개 덩이
            else slab(s0 + (i * 0.37 + j * 0.5) % 1 * h.length - 0.04, s0 + (i * 0.37 + j * 0.5) % 1 * h.length + 0.04, lx, 0.08, 0, 1.2 + u * 1.2, c);   // 내리쬐는 볕 줄기
          }
        });
      } else if (h.type === "meteor") {
        // 유성은 별사탕이다. 떨어진 자리는 먹색 구멍(구덩이)이 된다
        const c = P.meteor;
        if (!live) {
          frame(s0, s1, x0, x1, c.mark);
          if (k > 0) slab(mid - h.length * k / 2, mid + h.length * k / 2, x, (W - EDGE * 2) * k, 0, top, c.mark);
          const ms = mid + (1 - k) * 5, my = 0.5 + (1 - k) * (1 - k) * 14;
          ball(ms, x, my, 1.0, 1.0, c.rock);
          rimBall(ms, x, my, 1.0, 1.0);
          for (let i = 1; i <= 2; i++) ball(ms + i * 0.5, x, my + i * 0.9, 0.6 - i * 0.18, 0.6 - i * 0.18, c.tail);      // 꼬리
        } else {
          slab(s0, s1, x, W, 0, top, c.pit);
          slab(s0 - 0.25, s0, x, W, 0, top + 0.003, c.mark);
          slab(s1, s1 + 0.25, x, W, 0, top + 0.003, c.mark);
          for (const ex of [x0, x1]) ball(s0 + 0.35, ex, 0.1, 0.24, 0.2, c.rock);      // 레인 경계의 별사탕 부스러기(지나는 자리 밖)
        }
      } else if (h.type === "drop") {
        const lift = (1 - k) * (1 - k) * 7, lane = h.lanes[0];
        if (h.shape === "arch") {
          archBody(slab, s0, s1, x, h.h0 + lift, h.h1 + lift, P, lane);
          rimSlab(s0, s1, x, W, h.h0 + lift, h.h1 + lift);
          for (const px of [x0, x1]) part("cyl", mid, px, lift + h.h0 / 2, 0.14, h.h0, 0.14, P.arch.post);
          // 아치는 예고 범위를 칠하지 않는다: 채우면 "막힌다"로 읽혀 "밑으로 지나간다"는 뜻이 뒤집힌다
        } else {
          hurdleBody(slab, s0, s1, x, h.h0 + lift, h.h1 + lift, P, lane);
          rimSlab(s0, s1, x, W * 0.9, h.h0 + lift, h.h1 + lift);
          if (!live) slab(s0, s1, x, W * 0.9 * (0.3 + 0.7 * k), 0, top, P.drop);      // 꽉 찬 그림자 = 뛰어넘는다
        }
      } else if (h.type === "banana") {
        // 바나나 껍질: 낮고 짧다(판정 그대로). 앞뒤로 펼쳐진 껍질 자락은 바닥 높이라 막지 않는다. 꽉 찬 그림자 = 뛰어넘는다
        const c = P.item.banana;
        if (!live) for (const side of [-1, 1]) slab(mid + side * 0.55 - 0.25, mid + side * 0.55 + 0.25, x, W * 0.5, 0, top, c);
        if (live) {
          // 벗겨진 바나나: 가운데에 연한 속살 덩어리(판정 구간·높이를 그대로 채우는 반구, 검사기가 막는 몸으로 센다)와
          // 그 둘레에 바깥으로 벌어져 끝이 말린 노란 껍질 자락 넷, 꼭대기에 꼭지
          const mh = h.h1 - h.h0, my = (h.h0 + h.h1) / 2;
          part("dome", mid, x, my, 0.36, mh, s1 - s0, P.item.peelInside);
          part("dome", mid, x, my, 0.36 + 2 * RIM, mh + 2 * RIM, s1 - s0 + 2 * RIM, P.ink, { rim: true });
          // 자락 네 개를 같은 간격·같은 거리에 두면 위에서 꽃(회전 대칭)으로 읽힌다(라운드 36). 방향과 거리를 흩어 껍질답게 찢어진 모양으로 둔다
          const PEEL_ANG = [0.35, 1.55, 3.05, 4.35], PEEL_R = [0.34, 0.28, 0.4, 0.31];
          for (let f = 0; f < 4; f++) {
            const ang = PEEL_ANG[f], ds = Math.sin(ang), dc = -Math.cos(ang), r = PEEL_R[f];
            part("petal", mid + dc * r, x + ds * r, h.h0 + 0.1, 0.36, 0.95, 0.5, P.item.peel, { ry: ang });   // 겉 자락은 속살보다 한 단 진한 노랑(대비 약 2:1). 바나나 색을 그대로 쓰면 속살과 1.3:1 로 뭉개졌다(라운드 34 N-P3①)
            part("petal", mid + dc * (r + 0.03), x + ds * (r + 0.03), h.h0 + 0.125, 0.16, 0.95, 0.34, P.item.peelInside, { ry: ang });
          }
          part("cyl", mid, x, h.h1 + 0.03, 0.06, 0.09, 0.06, P.ink);                           // 꼭지
        } else { frame(s0 - 0.4, s1 + 0.4, x0, x1, c); if (k > 0) slab(s0, s1, x, W * 0.9 * k, 0, top + 0.003, c); }
      } else if (h.type === "ram") {
        frame(s0, s1, x0, x1, P.warn);
        rows(s0, s1, x0, x1, P.warn, k);
        if (live) {
          h.lanes.forEach(lane => slab(s0, s1, laneX(lane), W, h.h0, h.h1, lane & 1 ? P.boss.hull : P.boss.trim));
          rimSlab(s0, s1, x, x1 - x0, h.h0, h.h1);
        }
        ram = { s: mid, k, live: live ? Math.min(1, (at - h.warnUntil) / (h.activeUntil - h.warnUntil)) : 0 };
      }
    }
    // 불량 토끼: 큰 비행접시 위에 긴 귀가 솟은 토끼가 선글라스를 쓰고 찌푸린 눈썹으로 앉아 달려오는 쪽을 내려다본다.
    // 맴돌 때는 느리게 흔들리고, 돌진할 때는 앞으로 기울어 예고 동안 내려오며 길 왼쪽에서 들어와 가로지른다(덮개와 토끼는 판정 띠 위에만 있다).
    // 스턴이면 옆으로 기울고 머리 위에 별이 돈다.
    const b = view.boss;
    if (b) {
      const stun = b.mode === "stun", c = P.boss;
      let s = b.s, x = b.x === undefined ? laneX(b.lane) : b.x, y = stun ? 2.4 : 3.4 + Math.sin(at * 3) * 0.12;
      if (ram) { s = ram.s; y = RULES.ramHeight + 0.35 + (1 - ram.k) * 2.4; x = HALF_TRACK * (ram.k < 1 ? ram.k - 1 : ram.live); }
      const roll = stun ? 0.4 : ram ? 0 : Math.sin(at * 1.7) * 0.06, pitch = ram ? 0.3 : 0;
      const cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch);
      // 접시 중심에서 (오른쪽 dx, 위 dy, 앞 ds)만큼 떨어진 조각. 접시와 함께 기운다
      const on = (k, dx, dy, ds, w, h, l, col, extra) => {
        const rx = dx * cr - dy * sr, ry = dx * sr + dy * cr;
        part(k, s + ds * cp + ry * sp, x + rx, y + ry * cp - ds * sp, w, h, l, col, Object.assign({ rx: pitch, rz: roll }, extra));
      };
      // 접시: 지름 2.8m 로 키워 멀리서도 토끼보다 먼저 접시로 읽힌다
      on("cyl", 0, 0, 0, 2.8, 0.3, 2.8, c.hull);
      on("cyl", 0, 0, 0, 2.8 + 2 * RIM, 0.3 + 2 * RIM, 2.8 + 2 * RIM, P.ink, { rim: true });
      on("cyl", 0, -0.22, 0, 1.9, 0.18, 1.9, c.trim);
      for (let i = 0; i < 4; i++) { const a = at * 2 + i * 1.571; on("ball", Math.cos(a) * 1.05, -0.2, Math.sin(a) * 1.05, 0.22, 0.22, 0.22, c.lamp); }
      // 토끼(달려오는 쪽 = -s 를 본다): 접시 위로 높이 솟은 몸·머리·긴 귀. 선글라스(하늘빛 알+반짝임), 찌푸린 눈썹
      on("box", 0, 0.5, 0.05, 0.8, 0.6, 0.6, c.fur);                             // 몸
      on("box", 0, 0.5, 0.05, 0.8 + 2 * RIM, 0.6 + 2 * RIM, 0.6 + 2 * RIM, P.ink, { rim: true });
      on("box", 0, 1.2, 0, 0.9, 0.78, 0.78, c.fur);                              // 머리
      on("box", 0, 1.2, 0, 0.9 + 2 * RIM, 0.78 + 2 * RIM, 0.78 + 2 * RIM, P.ink, { rim: true });
      for (const side of [-1, 1]) {
        on("box", side * 0.26, 2.0, 0.04, 0.24, 1.0, 0.14, c.fur);               // 귀
        on("box", side * 0.26, 2.0, 0.04, 0.24 + 2 * RIM, 1.0 + 2 * RIM, 0.14 + 2 * RIM, P.ink, { rim: true });
        on("box", side * 0.26, 2.0, -0.04, 0.12, 0.8, 0.04, c.ear);              // 귀 안쪽
        on("box", side * 0.21, 1.3, -0.41, 0.34, 0.24, 0.04, c.lens);            // 선글라스 알(하늘빛)
        on("box", side * 0.27, 1.35, -0.44, 0.1, 0.08, 0.03, P.light);           // 알에 비친 하늘(밝은 반짝임)
        on("box", side * 0.21, 1.5, -0.4, 0.3, 0.06, 0.04, P.ink);               // 눈썹
      }
      on("box", 0, 1.3, -0.4, 0.9, 0.06, 0.05, P.ink);                           // 선글라스 테(두 알을 잇는다)
      for (const side of [-1, 1]) on("box", side * 0.21, 1.3, -0.4, 0.34 + 2 * RIM, 0.24 + 2 * RIM, 0.04, P.ink, { rim: true });
      on("box", 0, 1.02, -0.4, 0.26, 0.16, 0.04, c.muzzle);                      // 주둥이
      on("ball", 0, 0.9, 0.0, 2.0, 2.9, 2.0, c.glass, { veil: true });           // 덮개
      if (stun) for (let i = 0; i < 3; i++) { const a = at * 7 + i * 2.094; on("box", Math.cos(a) * 0.7, 2.9, Math.sin(a) * 0.7, 0.16, 0.16, 0.16, c.star); }
    }
    // 날아가는 아이템. 맞을 토끼의 발밑에 테두리가 먼저 뜬다(방울로만 막을 수 있다는 예고)
    const it = P.item;
    for (const shot of view.shots || []) {
      const c = it[shot.kind];
      if (!c || !shot.from || !shot.to) continue;
      const a = shot.from, b = shot.to, k = Math.max(0, Math.min(1, shot.k));
      const s = a.s + (b.s - a.s) * k, x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k;
      frame(b.s - 0.7, b.s + 0.7, b.x - W / 2, b.x + W / 2, c);
      if (shot.kind === "coconut") {                                                                                   // 높이 던져 올려 떨어진다. 갈색 열매에 흰 속
        const cy = y + 0.9 + 4 * k * (1 - k) * 3.2;
        ball(s, x, cy, 0.5, 0.5, c); rimBall(s, x, cy, 0.5, 0.5);
        ball(s - 0.14, x, cy + 0.1, 0.26, 0.22, it.stick);
      } else if (shot.kind === "top") {                                                                                // 바닥을 돌며 굴러간다. 거꾸로 선 뿔과 손잡이
        const ty = 0.24 + Math.abs(Math.sin(at * 14)) * 0.12;
        part("top", s, x, ty + 0.06, 0.55, 0.55, 0.55, c, { ry: at * 22 });
        part("top", s, x, ty + 0.06, 0.55 + 0.1, 0.55 + 0.1, 0.55 + 0.1, P.ink, { ry: at * 22, rim: true });
        part("cyl", s, x, ty + 0.1, 0.4, 0.04, 0.4, it.stick);
      } else if (shot.kind === "battery") {                                                                            // 지그재그 번개 줄
        // 피할 수 없으니 맞는 토끼 머리 위에서 번개가 친다: 하얀 구름이 끼고(0~0.45) 번개가 깜박이며 내리꽂힌다(0.45~1)
        const g = Math.min(1, k / 0.45);
        for (const [dx, dz, d] of [[0, 0, 1.1], [-0.55, 0.1, 0.8], [0.55, -0.05, 0.85], [0.1, 0.4, 0.7]]) part("ball", b.s + dz, b.x + dx, b.y + 4.4, d * g, d * 0.55 * g, d * g, it.cloud);
        if (k > 0.45 && Math.floor(k * 18) % 3 !== 2) {
          // 구름에서 머리까지 ⚡ 하나가 내리꽂힌다(폭 1.7m, 높이 3m: 꺾임이 뚜렷하다)
          part("bolt", b.s, b.x, b.y + 2.85, 1.7, 3.0, 1.2, it.bolt);
          part("bolt", b.s - 0.05, b.x, b.y + 2.85, 1.0, 2.3, 1.0, "#fff6c2");
        }
      } else {                                                                                                         // 솜사탕: 뭉치가 포물선을 그리며 날아간다
        const ay = y + 0.95 + 4 * k * (1 - k) * 2.4;                                                                    // 포물선: 높이 던져 올려 떨어진다(막대 없음)
        for (const [dx, dy, dz, d] of FLOSS) part("ball", s + dz, x + dx, ay + dy, d, d, d, c);
      }
    }
    // 폭탄: 인 토끼의 머리 위에서 깜박이고, 터질 범위(그 토끼의 레인과 양옆 레인, 앞뒤 2.4m)가 바닥 테두리로 따라다닌다.
    // 남은 시간은 폭탄 위의 눈금(1초에 하나)으로 보인다. 마지막 1초는 깜박임이 빨라지고 범위 안이 안쪽부터 채워진다. 터지면 범위가 잠깐 번쩍인다.
    // 폭탄만은 몸이 먹색이다(정체가 먼저 읽혀야 한다). 반짝이는 점과 주황 심지, 노란 불꽃으로 덩어리가 길 위에서 뭉개지지 않게 한다
    for (const b of view.bombs || []) {
      const reach = RULES.bombReach, half = (RULES.bombLanes + 0.5) * W;
      const span = x => [Math.max(-HALF_TRACK, x - half), Math.min(HALF_TRACK, x + half)];
      if (b.boomed) {
        if (!(b.age < 0.5) || !Number.isFinite(b.s)) continue;
        const k = b.age / 0.5, [x0, x1] = span(b.x);
        slab(b.s - reach, b.s + reach, (x0 + x1) / 2, x1 - x0, 0, top + 0.004, P.warn);
        out.push({ k: "ball", s: b.s, x: b.x, y: 1.0, w: 1.6 + k * 3.2, h: 1.6 + k * 2, l: 1.6 + k * 3.2, c: it.blast, veil: true });
        continue;
      }
      const r = b.at;
      if (!r) continue;
      const [x0, x1] = span(r.x), last = b.left < 1, big = Math.sin(at * (last ? 32 : 9)) > 0 ? 0.1 : 0;
      frame(r.s - reach, r.s + reach, x0, x1, P.warn);
      if (last) { const k = 1 - Math.max(0, b.left); slab(r.s - reach * k, r.s + reach * k, (x0 + x1) / 2, (x1 - x0) * k, 0, top + 0.003, P.warn); }
      ball(r.s, r.x, r.y + 1.85, 0.48 + big, 0.48 + big, it.bomb);
      ball(r.s - 0.14, r.x - 0.1, r.y + 1.95, 0.14, 0.14, P.light);                                                   // 반짝이는 점
      slab(r.s - 0.04, r.s + 0.04, r.x, 0.08, r.y + 2.09 + big / 2, r.y + 2.23 + big / 2, it.fuse);                   // 심지
      ball(r.s, r.x, r.y + 2.28 + big / 2, 0.12 + big, 0.12 + big, it.spark);                                         // 불꽃
      const pips = Math.min(5, Math.ceil(Math.max(0, b.left)));
      for (let i = 0; i < pips; i++) slab(r.s - 0.07, r.s + 0.07, r.x + (i - (pips - 1) / 2) * 0.24, 0.16, r.y + 2.5, r.y + 2.66, P.warn);
    }
    // 상태이상: 음주는 머리 둘레를 도는 방울 셋, 탈진은 떨어지는 땀방울 둘
    // 미끄러짐은 발밑에서 뒤로 밀리는 껍질 두 장, 스턴은 머리 둘레를 도는 노란 별 다섯, 혼란은 반대로 도는 기운 네모 넷
    // 아이템 효과: 방울은 몸을 감싼 옅은 공, 사탕은 뒤로 뻗는 줄 둘, 풍선은 머리 위 풍선 셋, 로켓은 몸 밑의 당근(앞이 뾰족하고 뒤에 잎)과 꼬리 불꽃
    for (const r of view.runners || []) {
      if (r.slip) for (const side of [-1, 1]) { const u = (at * 3 + (side + 1) / 4) % 1; slab(r.s - 0.3 - u * 0.9, r.s - u * 0.9, r.x + side * 0.22, 0.2, 0, top, it.banana); }
      if (r.stun) {                                                                                   // 스턴: 만화에서 흔한 표현대로 머리 둘레를 노란 별 다섯이 납작한 타원으로 뱅글뱅글 돈다(여덟 갈래 별, 살짝 맥동)
        for (let i = 0; i < 5; i++) {
          const a = at * 5 + i * 1.2566, pulse = 1 + 0.12 * Math.sin(at * 12 + i);
          const sx = r.s + Math.sin(a) * 0.62, sy = r.y + 2.05 + Math.sin(a) * 0.1, sxx = r.x + Math.cos(a) * 0.62;
          out.push({ k: "box", s: sx, x: sxx, y: sy, w: 0.5 * pulse, h: 0.13, l: 0.1, c: it.banana });
          out.push({ k: "box", s: sx, x: sxx, y: sy, w: 0.13, h: 0.5 * pulse, l: 0.1, c: it.banana });
          out.push({ k: "box", s: sx, x: sxx, y: sy, w: 0.36 * pulse, h: 0.11, l: 0.09, c: it.banana, rz: Math.PI / 4 });
          out.push({ k: "box", s: sx, x: sxx, y: sy, w: 0.11, h: 0.36 * pulse, l: 0.09, c: it.banana, rz: Math.PI / 4 });
        }
      }
      if (r.confuse) for (let i = 0; i < 4; i++) out.push({ k: "box", s: r.s + Math.sin(-at * 4 + i * 1.57) * 0.36, x: r.x + Math.cos(-at * 4 + i * 1.57) * 0.36, y: r.y + 1.5 + Math.sin(at * 4 + i * 1.57) * 0.14, w: 0.1, h: 0.26, l: 0.1, c: it.top, rx: 0.5 });
      // 원인별 효과물(작업 순서 13단계, 계획서 4.13절 표의 효과물 칸): 무엇에 당했는지를 0.8초 동안의 작은 조각으로 보인다.
      // why: { key(원인 이름. game/race.js 의 causeOf), age(당한 뒤 흐른 시간, 초) }. 경기 화면이 본인 토끼에게만 준다. 그리기만 한다(판정 없음).
      if (r.why && r.why.age >= 0 && r.why.age < FX_WHY) {
        const a = r.why.age, u = a / FX_WHY, key = r.why.key, left = 1 - u;
        // 흩어지는 조각: n 개가 제각기 튀어 올랐다 떨어진다(바닥 아래로는 내려가지 않는다). fwd 는 앞으로 쏠리는 속도
        const scatter = (n, colors, size, speed, y0, fwd) => {
          for (let i = 0; i < n; i++) {
            const ang = i * 2.399 + 0.7, vx = Math.cos(ang) * speed * (0.5 + (i % 3) * 0.25), vs = (fwd || 0) + Math.sin(ang) * speed * 0.5, vy = 2.2 + (i % 4) * 0.7;
            out.push({ k: "box", s: r.s + vs * a, x: r.x + vx * a, y: r.y + Math.max(size / 2, y0 + vy * a - 9 * a * a), w: size, h: size, l: size, c: colors[i % colors.length], rz: ang + a * 9 });
          }
        };
        if (key === "hurdle" || key === "tramp") scatter(6, [it.coconut, it.dust], 0.12, 1.6, 0.4, 1.5);                    // 울타리: 웨이퍼 부스러기가 앞으로 튄다
        else if (key === "wall") scatter(3, [it.candy, P.light], 0.2, 1.5, 0.9, -0.6);                                     // 벽: 벽돌 몇 장이 굴러떨어진다
        else if (key === "arch" || key === "tunnel") scatter(3, [P.light], 0.14, 0.8, 1.9, 0);                              // 가로대: 머리에서 흰 불똥 셋
        else if (key === "ring" || key === "window") scatter(8, [it.candy, it.banana, it.battery, it.top], 0.08, 1.2, 1.5, 0); // 고리·도너츠: 스프링클이 떨어진다
        else if (key === "gate") scatter(5, [P.warn, P.light], 0.13, 1.4, 1.0, 0);
        else if (key === "floss") scatter(5, [it.candy, P.light], 0.16, 0.9, 1.6, -0.8);                                     // 솜사탕: 얼굴에서 분홍 솜 조각이 뒤로 흩어진다                                         // 줄기둥: 줄무늬 조각
        else if (key === "spinner") {                                                                                      // 솟는 말뚝: 발밑에서 충격 고리가 퍼진다
          for (let i = 0; i < 8; i++) { const ang = i * Math.PI / 4, rad = 0.3 + 1.2 * u; out.push({ k: "box", s: r.s + Math.sin(ang) * rad, x: r.x + Math.cos(ang) * rad, y: r.y + 0.08, w: 0.26 * left + 0.04, h: 0.06, l: 0.26 * left + 0.04, c: P.light }); }
        } else if (key === "ram") {                                                                                        // 불량 토끼: 옆으로 먼지가 인다
          for (let i = 0; i < 4; i++) { const d = 0.2 + 0.5 * Math.sin(Math.PI * u); ball(r.s - 0.2 + i * 0.15, r.x + (i % 2 ? 1 : -1) * (0.4 + u * (0.5 + i * 0.2)), r.y + 0.15 + d / 2, d, d * 0.8, it.dust); }
        } else if (key === "battery") {                                                                                    // 건전지: 몸 둘레에 번개 줄이 번쩍인다
          if (Math.floor(a * 20) % 2 === 0) for (const [dx, dy, ds] of [[-0.5, 1.5, 0.1], [0.5, 0.9, -0.1], [0.1, 1.9, 0.3]]) part("bolt", r.s + ds, r.x + dx, r.y + dy, 0.34, 0.5, 0.3, it.bolt);
        } else if (key === "dice1") {                                                                                      // 주사위 1: 머리를 치고 통통 굴러 나간다
          const hop = Math.abs(Math.sin(a * 9)) * 0.5 * left;
          out.push({ k: "box", s: r.s + 1.6 * a, x: r.x + 1.3 * a, y: r.y + 0.2 + hop + 1.6 * Math.max(0, 0.15 - a) * 6, w: 0.34, h: 0.34, l: 0.34, c: it.dice, rz: a * 8 });
          out.push({ k: "box", s: r.s + 1.6 * a - 0.18, x: r.x + 1.3 * a, y: r.y + 0.2 + hop + 1.6 * Math.max(0, 0.15 - a) * 6, w: 0.09, h: 0.09, l: 0.03, c: P.warn, rz: a * 8 });
        } else if (key === "bomb") {                                                                                       // 폭탄: 그을음 연기 고리가 퍼진다
          for (let i = 0; i < 6; i++) { const ang = i * Math.PI / 3 + 0.4, rad = 0.4 + 1.1 * u, d = 0.3 + 0.3 * left; out.push({ k: "ball", s: r.s + Math.sin(ang) * rad, x: r.x + Math.cos(ang) * rad, y: r.y + 0.9 + 0.6 * u, w: d, h: d, l: d, c: P.shade, veil: true }); }
        } else if (key === "coconut") {                                                                                    // 코코넛: 두 쪽으로 쪼개져 흰 속이 보인다
          for (const side of [-1, 1]) { const x = r.x + side * (0.15 + 1.1 * a), y = r.y + Math.max(0.15, 1.7 + 1.2 * a - 9 * a * a), s = r.s - 0.3 + 0.8 * a; ball(s, x, y, 0.3, 0.3, it.coconut); ball(s, x - side * 0.07, y, 0.2, 0.2, P.light); }
        } else if (key === "meteor") {                                                                                     // 유성 구덩이: 불티가 솟는다
          for (let i = 0; i < 5; i++) out.push({ k: "box", s: r.s + Math.sin(i * 2.1) * 0.4, x: r.x + Math.cos(i * 2.1) * 0.4, y: r.y + 0.2 + (1.2 + i * 0.4) * a, w: 0.09 * left + 0.02, h: 0.09 * left + 0.02, l: 0.09 * left + 0.02, c: i % 2 ? it.flameGlow : it.flameCore });
        }
      }
      // 1위 색종이(13단계 도착 연출): 우승한 토끼 위로 색종이가 FX_CONFETTI 초 동안 떨어진다. confetti 는 도착한 뒤 흐른 시간(초). 모두의 화면에 보인다.
      if (r.confetti !== undefined && r.confetti >= 0 && r.confetti < FX_CONFETTI) {
        const colors = [it.candy, it.banana, it.battery, it.top, it.rocket, it.leaf], ease = Math.min(1, (FX_CONFETTI - r.confetti) / 0.8);
        for (let i = 0; i < 24; i++) {
          const ph = (r.confetti * 0.45 + i / 24) % 1;
          out.push({ k: "box", s: r.s + Math.cos(i * 1.7) * 0.9, x: r.x + Math.sin(i * 2.4) * 0.9 + Math.sin(at * 3 + i) * 0.1, y: r.y + 3.3 - ph * 3.2, w: 0.1 * ease, h: 0.14 * ease, l: 0.02, c: colors[i % colors.length], rz: at * 4 + i });
        }
      }
      if (r.shield) {                                                                                  // 방울: 바닥에 닿는 완전한 구(지름 2.1m)와 카메라 쪽 하이라이트
        for (const d of [2.1, 2.0, 1.9]) out.push({ k: "ball", s: r.s, x: r.x, y: r.y + 1.05, w: d, h: d, l: d, c: it.skyBubble, veil: true });
        ball(r.s - 0.7, r.x - 0.45, r.y + 1.65, 0.3, 0.18, P.light);
      }
      if (r.candy) {                                                                                   // 도약 사탕: 발 밑에서 먼지구름이 일었다가 뒤로 흩어진다(공 다섯 개가 시간차로 커졌다 줄어든다)
        for (let i = 0; i < 5; i++) {
          const u = (at * 1.8 + i / 5) % 1, d = 0.1 + 0.46 * Math.sin(Math.PI * u);
          ball(r.s - 0.25 - u * 1.3, r.x + Math.sin(i * 2.4) * 0.3, r.y + 0.1 + d / 2 + u * 0.3, d, d * 0.8, it.dust);
        }
      }
      if (r.balloon) {                                                                                 // 풍선: 토끼가 오른팔을 들어 줄을 쥐고, 줄 끝에 큰 풍선 셋이 떠 있다
        const sway = Math.sin(at * 3) * 0.04, hx = r.x + 0.42 + sway, hy = r.y + 1.5;
        part("cyl", r.s, r.x + 0.31 + sway / 2, r.y + 1.02, 0.14, 0.9, 0.14, it.arm, { rz: -0.28 });
        part("cyl", r.s, r.x + 0.31 + sway / 2, r.y + 1.02, 0.14 + 2 * RIM, 0.9 + 2 * RIM, 0.14 + 2 * RIM, P.ink, { rz: -0.28, rim: true });
        for (let i = 0; i < 3; i++) {
          const bx = r.x + 0.42 + (i - 1) * 0.42 + sway * 2, by = r.y + 2.6 + (i & 1) * 0.3, tx = bx - hx, ty = by - 0.3 - hy, len = Math.hypot(tx, ty);
          part("balloon", r.s - 0.1, bx, by, 0.44, 0.56, 0.44, it.balloons[i]);
          part("box", r.s - 0.1, (bx + hx) / 2, hy + ty / 2, 0.012, len, 0.012, it.string, { rz: Math.atan2(-tx, ty) });
        }
      }
      if (r.rocket) {
        // 발동 연출(13단계): 타는 순간 로켓이 튀어나오듯 커지고, 불꽃이 크게 터졌다 잦아들고, 떠난 자리에 연기가 퍼진다.
        // 로켓을 타는 동안은 걸리는 것이 없으므로 화면이 잠깐 화려해도 조작을 가리지 않는다. 그리기만 한다(규칙·판정은 그대로).
        // rocketAge(탄 뒤 흐른 시간, 초)를 넘기지 않으면(견본 화면·검사) 발동이 끝난 모습으로 그린다.
        const age = r.rocketAge === undefined ? 9 : Math.max(0, r.rocketAge), ign = Math.max(0, 1 - age / 0.45);
        const q = Math.min(1, age / 0.25) - 1, pop = age < 0.25 ? 0.4 + 0.6 * (1 + 2.7 * q * q * q + 1.7 * q * q) : 1;
        part("rocket", r.s + 0.1, r.x, r.y - 0.19, 0.7 * pop, 1.1 * pop, 0.7 * pop, it.rocket, { rx: -Math.PI / 2 });
        if (age < 0.9 && r.rocketFrom) {
          const u = age / 0.9, f = r.rocketFrom;
          for (let i = 0; i < 7; i++) {
            const a = i * 0.9 + 0.3, rad = 0.25 + u * (0.9 + (i % 3) * 0.25), d = 0.6 * (1 - u) + 0.06;
            ball(f.s - 0.2 - u * 0.7, f.x + Math.cos(a) * rad, f.y + 0.15 + Math.abs(Math.sin(a)) * rad * 0.7, d, d * 0.8, it.dust);
            // 불티: 밝은 길 위에서는 연기만으로 잘 안 보인다. 붉은 불티가 더 빨리 퍼지며 사라진다
            if (u < 0.6) { const e = 0.22 * (1 - u / 0.6) + 0.03, rr = 0.3 + u * 2.6; ball(f.s - 0.1 - u * 1.2, f.x + Math.cos(a + 0.5) * rr, f.y + 0.2 + Math.abs(Math.sin(a + 0.5)) * rr * 0.8, e, e, it.flameCore); }
          }
        }
        for (const side of [-1, 1]) slab(r.s - 0.62, r.s - 0.42, r.x + side * 0.07, 0.07, r.y - 0.2, r.y + 0.02, it.leaf);
        // 추진 불꽃: 꽁무니에서 뒤로 뻗는 바깥 주황·안쪽 노랑 불꽃(길이가 빠르게 흔들린다)과 뒤로 흐르는 바람줄
        const flick = (0.75 + 0.25 * Math.abs(Math.sin(at * 34))) * (1 + 1.2 * ign);
        // 투명한 노란 불꽃(겹쳐서 가장자리가 짙다) 안에 붉은 심. 앞은 둥글고 뒤는 뾰족한 물방울이다(rx -90°: 둥근 쪽이 로켓 쪽)
        for (const [len, wd] of [[1.25, 0.5], [1.08, 0.44], [0.9, 0.38]]) part("flame", r.s - 0.42 - len * flick / 2, r.x, r.y - 0.19, wd, len * flick, wd, it.flameGlow, { rx: -Math.PI / 2, veil: true });
        part("flame", r.s - 0.42 - 0.62 * flick / 2, r.x, r.y - 0.19, 0.26, 0.62 * flick, 0.26, it.flameCore, { rx: -Math.PI / 2 });
        for (let i = 0; i < 4; i++) {
          const u = (at * 3.2 + i * 0.27) % 1, sx = (i & 1 ? 1 : -1) * (0.38 + (i >> 1) * 0.16);
          slab(r.s - 1.0 - u * 1.8, r.s - 0.55 - u * 1.8, r.x + sx, 0.035, r.y - 0.2 + (i - 1.5) * 0.16, r.y - 0.16 + (i - 1.5) * 0.16, P.light);
        }
      }

      // 주사위의 눈: 뒤에서 보는 면과 윗면에 같은 눈을 찍는다(카메라가 뒤 위에서 본다)
      const dicePips = (s, x, y, size, value, c) => {
        for (const [px, py] of DICE_PIPS[((value - 1) % 6 + 6) % 6 + 1]) {
          part("ball", s - size / 2, x + px * size, y + py * size, size * 0.2, size * 0.2, 0.05, c);
          part("ball", s + py * size, x + px * size, y + size / 2, size * 0.2, 0.05, size * 0.2, c);
        }
      };
      // 돌아가는 주사위의 눈: 네 옆면과 윗면에 같은 눈을 찍는다. 각 눈은 상자 가운데를 축으로 돌려 놓고, 얇은 쪽(깊이)이 면의 바깥을 향하게 ry 를 맞춘다
      const heldDicePips = (s, x, y, size, value, spin) => {
        const pips = DICE_PIPS[((value - 1) % 6 + 6) % 6 + 1];
        for (let f = 0; f < 4; f++) {
          const th = f * Math.PI / 2 - spin, nx = Math.sin(th), ns = Math.cos(th), tx = Math.cos(th), ts = -Math.sin(th);
          for (const [px, py] of pips) part("ball", s + ns * (size / 2) + ts * px * size, x + nx * (size / 2) + tx * px * size, y + py * size, size * 0.2, size * 0.2, 0.05, P.item.pip, { ry: -th });
        }
        for (const [px, py] of pips) {
          const dx = px * size, dz = py * size, cs = Math.cos(spin), sn = Math.sin(spin);
          part("ball", s + dx * sn + dz * cs, x + dx * cs - dz * sn, y + size / 2, size * 0.2, 0.05, size * 0.2, P.item.pip, { ry: spin });
        }
      };
      // 든 아이템: 머리 위에 그 아이템의 모양이 떠서 천천히 돈다(종류는 모양으로 읽힌다)
      if (r.held) {
        const hy = r.y + 1.8 + Math.sin(at * 3 + r.x) * 0.06, hs = r.s, hx = r.x, spin = at * 2;
        const body = (k, dy, w, h, l, c, extra) => { const bx = hx + (extra && extra.ox || 0); part(k, hs, bx, hy + dy, w, h, l, c, extra); part(k, hs, bx, hy + dy, w + 2 * RIM, h + 2 * RIM, l + 2 * RIM, P.ink, Object.assign({ rim: true }, extra)); };
        switch (r.held) {
          case "shield":                                                                                         // 투명한 밝은 하늘색 방울: 반투명 구를 겹쳐 가장자리가 짙게 보이게 하고 하이라이트를 둔다
            for (const d of [0.58, 0.54, 0.5, 0.46, 0.42, 0.38]) part("ball", hs, hx, hy, d, d, d, it.skyBubble, { veil: true });
            part("ball", hs - 0.16, hx - 0.1, hy + 0.12, 0.13, 0.08, 0.13, "#ffffff");
            part("ball", hs - 0.18, hx + 0.12, hy - 0.08, 0.05, 0.04, 0.05, "#ffffff");
            break;
          case "candy": {
            // 포장 사탕: 가운데 둥근 사탕, 양쪽에 나팔처럼 벌어진 포장지 끝
            body("ball", 0, 0.34, 0.3, 0.3, it.candy);
            for (const side of [-1, 1]) body("cone", 0, 0.2, 0.2, 0.2, it.candyWrap, { ox: side * 0.27, rz: side * Math.PI / 2 });
            break;
          }
          case "floss":                                                                                          // 연핑크 구름 같은 솜사탕: 공 아홉 개가 한 덩어리, 아래에 막대
            for (const [dx, dy, dz, d] of FLOSS) { part("ball", hs + dz, hx + dx, hy + 0.12 + dy, d, d, d, it.floss); part("ball", hs + dz + 0.12, hx + dx, hy + 0.12 + dy, d + 2 * RIM, d + 2 * RIM, d + 2 * RIM, P.ink, { rim: true }); }   // 윤곽은 뒤로 물려 덩어리 사이 틈에 선이 생기지 않게 한다
            part("cyl", hs, hx, hy - 0.2, 0.05, 0.3, 0.05, it.stick);
            break;
          case "balloon": body("balloon", 0.12, 0.5, 0.6, 0.5, it.balloonHeld); ball(hs, hx, hy - 0.2, 0.07, 0.06, it.balloonHeld); part("box", hs, hx, hy - 0.34, 0.025, 0.22, 0.025, P.string); break;
          case "rocket": {
            // 대각선으로 기울여 띄운 로켓(머리가 오른쪽 위). 꽁무니에 꼬리날개 둘
            const tilt = -0.6, tc = Math.cos(tilt), ts = Math.sin(tilt);
            body("rocket", 0, 0.62, 0.62, 0.62, it.rocket, { rz: tilt });
            for (const side of [-1, 1]) { const fx = side * 0.13, fy = -0.2; body("box", fx * ts + fy * tc, 0.14, 0.17, 0.03, it.leaf, { ox: fx * tc - fy * ts, rz: tilt - side * 0.5 }); }
            break;
          }
          case "banana": {
            // 매끈하게 휜 바나나(전용 도형 "banana"). 돌리지 않는다(돌면 옆으로 선 막대로 보인다). 양끝에 먹색 꼭지를 단다
            // 대각선으로 조금 기울여 띄운다(rz 0.45rad ≈ 26°). 꼭지 위치는 같은 각도로 돌려서 구한다
            const tilt = 0.45, tc = Math.cos(tilt), ts = Math.sin(tilt);
            body("banana", 0, 0.85, 0.85, 0.85, it.banana, { rz: tilt });
            part("ball", hs, hx - 0.39 * tc - 0.07 * ts, hy - 0.39 * ts + 0.07 * tc, 0.07, 0.07, 0.07, P.ink);
            part("ball", hs, hx + 0.39 * tc - 0.07 * ts, hy + 0.39 * ts + 0.07 * tc, 0.06, 0.06, 0.06, P.ink);
            break;
          }
          case "coconut": body("ball", 0, 0.44, 0.44, 0.44, it.coconut); part("ball", hs - 0.2, hx, hy + 0.08, 0.1, 0.1, 0.1, P.light); break;
          case "top": {
            // 어깨가 불룩한 팽이(아래가 뾰족하다). 어깨에 밝은 띠를 둘러 돌고 있음이 보이게 한다
            body("top", 0, 0.62, 0.62, 0.62, it.top, { ry: spin });
            part("cyl", hs, hx, hy + 0.04, 0.5, 0.05, 0.5, it.stick);
            break;
          }
          case "battery": {
            // 회색 건전지: 위에 작은 단자, 가운데(카메라 쪽 면)에 노란 번개
            body("cyl", 0, 0.3, 0.5, 0.3, it.cell);
            part("cyl", hs, hx, hy + 0.3, 0.12, 0.1, 0.12, P.light);
            part("bolt", hs - 0.16, hx, hy, 0.3, 0.36, 0.3, it.bolt);
            break;
          }
          case "dice": {
            // 무엇이 나올지 모르는 주사위: 눈이 쉬지 않고 바뀐다(1초에 여섯 번)
            body("box", 0, 0.46, 0.46, 0.46, it.dice, { ry: spin });
            heldDicePips(hs, hx, hy, 0.46, 1 + Math.floor(at * 6 + r.x) % 6, spin);   // 상자가 돌므로 눈도 같이 돈다(뒷면 한 면만 보이던 것, R33 P3⑤)
            break;
          }
          case "bomb": body("ball", 0, 0.46, 0.46, 0.46, it.bomb); part("box", hs, hx, hy + 0.3, 0.05, 0.16, 0.05, it.fuse); part("ball", hs, hx, hy + 0.4, 0.12, 0.12, 0.12, it.spark); break;
          default: break;
        }
      }
      // 분노: 머리 위에 붉은 뿔 둘(찌푸린 기운). 잠깐 더 빨라진다
      if (r.rage) for (const side of [-1, 1]) { part("cone", r.s, r.x + side * 0.2, r.y + 1.95, 0.16, 0.36, 0.16, P.warn, { rz: -side * 0.35 }); part("cone", r.s, r.x + side * 0.2, r.y + 1.95, 0.16 + 2 * RIM, 0.36 + 2 * RIM, 0.16 + 2 * RIM, P.ink, { rim: true, rz: -side * 0.35 }); }
      // 주사위를 굴린 직후: 나온 눈이 머리 위에 크게 떠올랐다가 사라진다(뒤에서 보는 면과 윗면에 같은 눈)
      if (r.dice && r.dice.age < DICE_SHOW) {
        const k = Math.min(1, r.dice.age / 0.12), size = 0.7 * (0.6 + 0.4 * k), dy = r.y + 2.4 + 0.3 * k, bad = r.dice.value <= 2;
        part("box", r.s, r.x, dy, size, size, size, it.dice);
        part("box", r.s, r.x, dy, size + 2 * RIM, size + 2 * RIM, size + 2 * RIM, P.ink, { rim: true });
        dicePips(r.s, r.x, dy, size, r.dice.value, bad ? P.warn : it.pip);
      }
      // 느려짐(주사위 2): 발목에 묶인 추를 끌고 간다
      if (r.slow) {
        part("box", r.s - 0.95, r.x, r.y + 0.16, 0.34, 0.32, 0.34, it.weight);
        part("box", r.s - 0.95, r.x, r.y + 0.16, 0.34 + 2 * RIM, 0.32 + 2 * RIM, 0.34 + 2 * RIM, P.ink, { rim: true });
        part("box", r.s - 0.95, r.x, r.y + 0.37, 0.14, 0.1, 0.14, P.light);
        slab(r.s - 0.8, r.s - 0.3, r.x, 0.04, r.y + 0.1, r.y + 0.14, P.string);
      }
      // 큰 점프(주사위 3)를 아직 안 썼다: 발밑에 용수철이 달려 있다
      if (r.bigJump) for (const side of [-1, 1]) for (let i = 0; i < 4; i++) part("cyl", r.s - 0.05, r.x + side * 0.2, r.y + 0.03 + i * (0.08 + Math.abs(Math.sin(at * 8)) * 0.03), 0.3, 0.04, 0.3, i % 2 ? it.springLight : it.spring);   // 밝은 겹을 흰색으로 두면 밝은 타일에서 사라진다(R33)
      if (r.drunk) for (let i = 0; i < 3; i++) ball(r.s + Math.sin(at * 5 + i * 2.1) * 0.32, r.x + Math.cos(at * 5 + i * 2.1) * 0.32, r.y + 1.45, 0.16, 0.16, it.drunk);
      if (r.tired) for (const side of [-1, 1]) ball(r.s, r.x + side * 0.3, r.y + 1.3 - (at * 1.5 + (side + 1) / 4) % 0.5, 0.12, 0.2, it.tired);
    }
    return out;
  }

  // 굴린 눈을 띄워 두는 시간(초)과 눈의 자리(면 크기에 대한 비율)
  const DICE_SHOW = 1.2;
  // 솜사탕 뭉치: 크고 작은 공 아홉 개를 한 덩어리로 겹친다(dx 옆, dy 위, dz 앞뒤 — 음수가 카메라 쪽, 지름). 몽실몽실한 구름 모양
  const FLOSS = Object.freeze([[0, 0, 0, 0.4], [-0.2, 0.03, 0.02, 0.3], [0.2, 0.02, 0.02, 0.3], [0, 0.2, 0.02, 0.3], [-0.12, -0.14, 0, 0.28], [0.12, -0.14, 0, 0.28], [0.1, 0.1, -0.14, 0.28], [-0.1, 0.02, -0.17, 0.28], [0, -0.04, 0.17, 0.3]].map(Object.freeze));
  const DICE_PIPS = {
    1: [[0, 0]], 2: [[-0.25, 0.25], [0.25, -0.25]], 3: [[-0.25, 0.25], [0, 0], [0.25, -0.25]],
    4: [[-0.25, 0.25], [0.25, 0.25], [-0.25, -0.25], [0.25, -0.25]],
    5: [[-0.25, 0.25], [0.25, 0.25], [0, 0], [-0.25, -0.25], [0.25, -0.25]],
    6: [[-0.25, 0.27], [0.25, 0.27], [-0.25, 0], [0.25, 0], [-0.25, -0.27], [0.25, -0.27]]
  };

  // ───────────────────────── three.js 물체 만들기 ─────────────────────────

  // 조각 목록을 40m 묶음 × 도형별 인스턴스로 만든다. 돌려주는 update()를 매 프레임 부른다.
  function build(THREE, plan, map) {
    const group = new THREE.Group();
    group.name = "track";
    const geometry = {
      box: new THREE.BoxGeometry(1, 1, 1),
      ball: new THREE.IcosahedronGeometry(0.5, 1),
      sphere: new THREE.IcosahedronGeometry(0.5, 3),                  // 방울·폭발처럼 큰 공은 매끈하게(1,280 삼각형)
      cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
      // 네모뿔. 밑면이 1×1 정사각형이 되도록 돌려 둔다
      cone: new THREE.ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4),
      // 반구. 밑이 평평하고 테두리 상자가 1×1×1 이 되게 한다
      dome: new THREE.SphereGeometry(0.5, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 2, 1).translate(0, -0.5, 0),
      // 매끈한 바나나. 반지름 0.6 원호(±46°)를 따라 오각 단면을 훑고, 가운데가 굵고 양끝이 가늘다. 크기 1 이 폭 약 0.9 다(너비·높이·길이로 키운다)
      banana: (function () {
        const rings = 20, sides = 5, R = 0.6, A = 0.8, pos = [], idx = [];
        for (let i = 0; i <= rings; i++) {
          const t = i / rings, a = (t * 2 - 1) * A, cx = R * Math.sin(a), cy = R * (1 - Math.cos(a)) - 0.1;
          const nx = -Math.sin(a), ny = Math.cos(a), rad = 0.03 + 0.11 * Math.pow(Math.sin(Math.PI * t), 0.6);
          for (let k = 0; k < sides; k++) { const f = (k + 0.5) / sides * Math.PI * 2; pos.push(cx + rad * Math.cos(f) * nx, cy + rad * Math.cos(f) * ny, rad * Math.sin(f)); }
        }
        for (let i = 0; i < rings; i++) for (let k = 0; k < sides; k++) {
          const p0 = i * sides + k, p1 = i * sides + (k + 1) % sides, q0 = p0 + sides, q1 = p1 + sides;
          idx.push(p0, p1, q0, p1, q1, q0);
        }
        for (const end of [0, rings]) {                                    // 양 끝 마개
          const c = pos.length / 3, a = (end ? 1 : -1) * A;
          pos.push(R * Math.sin(a), R * (1 - Math.cos(a)) - 0.1, 0);
          for (let k = 0; k < sides; k++) { const p0 = end * sides + k, p1 = end * sides + (k + 1) % sides; idx.push(...(end ? [c, p1, p0] : [c, p0, p1])); }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        g.setIndex(idx);
        g.computeVertexNormals();
        return g;
      })(),
      // 로켓: 뾰족한 머리(곡선), 둥근 몸통, 나팔처럼 벌어진 꽁무니. 높이 1(위가 머리), 가장 굵은 곳의 지름 약 0.5
      rocket: new THREE.LatheGeometry([[0, -0.5], [0.13, -0.5], [0.17, -0.42], [0.23, -0.32], [0.25, -0.15], [0.245, 0.05], [0.21, 0.2], [0.14, 0.34], [0.06, 0.45], [0, 0.5]].map(q => new THREE.Vector2(q[0], q[1])), 10),
      // 팽이: 아래가 뾰족하고 어깨가 불룩한 몸통에 위로 손잡이. 높이 1(아래가 뾰족한 끝), 어깨 지름 약 0.8
      top: new THREE.LatheGeometry([[0, -0.5], [0.05, -0.44], [0.16, -0.26], [0.3, -0.06], [0.4, 0.1], [0.38, 0.19], [0.24, 0.26], [0.09, 0.29], [0.07, 0.36], [0.07, 0.5], [0, 0.5]].map(q => new THREE.Vector2(q[0], q[1])), 10),
      // 풍선: 위가 둥글고 아래로 갈수록 좁아지는 물방울 모양. 높이 1(위가 둥근 쪽), 가장 굵은 곳의 지름 약 0.84
      balloon: new THREE.LatheGeometry(Array.from({ length: 17 }, (_, i) => { const t = i / 16; return new THREE.Vector2(0.42 * Math.pow(Math.sin(Math.PI * Math.pow(t, 1.36)), 0.6), t - 0.5); }), 12),
      // 껍질 자락: 바닥에 깔려 끝이 위로 말린 길쭉한 잎. 높이 1·길이 1(끝이 +z)·폭 1(가운데가 가장 넓다), 두께는 높이 축 0.06
      petal: (function () {
        const rings = 10, sides = 6, pos = [], idx = [];
        for (let i = 0; i <= rings; i++) {
          const t = i / rings, cy = 0.12 * Math.pow(t, 2.2) - 0.06, hw = 0.5 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.6)), 0.7);
          for (let k = 0; k < sides; k++) { const f = k / sides * Math.PI * 2; pos.push(hw * Math.cos(f), cy + 0.03 * Math.sin(f), t - 0.5); }
        }
        for (let i = 0; i < rings; i++) for (let k = 0; k < sides; k++) {
          const p0 = i * sides + k, p1 = i * sides + (k + 1) % sides, q0 = p0 + sides, q1 = p1 + sides;
          idx.push(p0, p1, q0, p1, q1, q0);   // 바나나와 같은 감는 방향(앞 라운드까지 뒤집혀 바깥면이 컬링되고 근접 음영이 반대로 보였다, 라운드 35 N35②)
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
        g.setIndex(idx);
        g.computeVertexNormals();
        return g;
      })(),
      // 불꽃: 앞(위)이 둥글고 뒤(아래)가 뾰족한 물방울. 높이 1(위가 둥근 쪽), 가장 굵은 곳의 지름 약 0.84
      flame: new THREE.LatheGeometry(Array.from({ length: 13 }, (_, i) => { const t = i / 12; return new THREE.Vector2(i === 0 ? 0 : 0.42 * Math.pow(Math.sin(Math.PI * Math.pow(t, 1.9)), 0.7), t - 0.5); }), 10),
      // 번개 표시: 뾰족한 지그재그 외곽을 얇게 뽑은 매끈한 한 덩어리(높이 1, 폭 약 0.56, 두께 0.1)
      bolt: (function () {
        const sh = new THREE.Shape();
        [[0.12, 0.5], [-0.28, -0.02], [-0.02, -0.02], [-0.14, -0.5], [0.28, 0.1], [0.02, 0.1]].forEach((q, i) => i ? sh.lineTo(q[0], q[1]) : sh.moveTo(q[0], q[1]));
        sh.closePath();
        return new THREE.ExtrudeGeometry(sh, { depth: 0.1, bevelEnabled: false }).translate(0, 0, -0.05);
      })(),
      // 굽은 관(∩). 좌우로 벌어지고 테두리 상자가 1×1×1 이 되게 한다
      arc: new THREE.TorusGeometry(0.4, 0.1, 6, 10, Math.PI).translate(0, -0.2, 0).scale(1, 1 / 0.6, 5)
    };
    const material = new THREE.MeshLambertMaterial({ flatShading: true });
    // 윤곽선: 조금 큰 같은 도형의 안쪽 면만 그린다(캐릭터와 같은 방식). 색은 조각마다 넣는다(먹색)
    const rimMaterial = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const color = new THREE.Color();
    const compose = (x, y, s, w, h, l, rx, ry, rz) => {
      position.set(x, y, -s);
      scale.set(w, h, l);
      euler.set(rx || 0, ry || 0, rz || 0);
      quaternion.setFromEuler(euler);
      return matrix.compose(position, quaternion, scale);
    };

    // 묶음 나누기
    const count = Math.ceil((plan.end - plan.start) / plan.chunk) + 1;
    // 묶음 안에서는 도형별로, 윤곽선은 따로("rim:" + 도형) 모은다
    const buckets = Array.from({ length: count }, () => ({}));
    for (const p of plan.parts) {
      const i = Math.max(0, Math.min(count - 1, Math.floor((p.s - plan.start) / plan.chunk)));
      const key = (p.g === "rim" ? "rim:" : "") + p.k;
      (buckets[i][key] || (buckets[i][key] = [])).push(p);
    }
    // 무너질 수 있는 벽: "장애물 id|레인" → 그 벽의 벽돌들(어느 묶음의 몇 번째 조각인가)
    const walls = new Map();
    // 반투명으로 바꿀 수 있는 장애물의 고정 조각(장애물 id → 어느 묶음의 몇 번째 조각인가)
    const ghostIds = new Set(plan.ghostable.map(g => g.id));
    const ghostRefs = new Map();
    const chunks = buckets.map((bucket, i) => {
      const meshes = [];
      for (const k of Object.keys(bucket)) {
        const list = bucket[k];
        if (!list.length) continue;
        const outline = k.startsWith("rim:");
        const mesh = new THREE.InstancedMesh(geometry[outline ? k.slice(4) : k], outline ? rimMaterial : material, list.length);
        list.forEach((p, n) => {
          mesh.setMatrixAt(n, compose(p.x, p.y, p.s, p.w, p.h, p.l, p.rx, p.ry, p.rz));
          mesh.setColorAt(n, color.set(p.c));
          if (p.o !== undefined && ghostIds.has(p.o) && (p.lane !== undefined ? (p.g === "solid" || p.g === "trim" || p.g === "rim") : p.g === "rim")) {
            if (!ghostRefs.has(p.o)) ghostRefs.set(p.o, []);
            ghostRefs.get(p.o).push({ mesh, n, p });
          }
          if (p.brk) {
            const key = p.o + "|" + p.lane;
            if (!walls.has(key)) walls.set(key, { o: p.o, lane: p.lane, gone: false, bricks: [] });
            walls.get(key).bricks.push({ mesh, n, p });
          }
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
        // 보일지 말지는 카메라 거리로 직접 정한다
        mesh.frustumCulled = false;
        mesh.matrixAutoUpdate = false;
        group.add(mesh);
        meshes.push(mesh);
      }
      return { s0: plan.start + i * plan.chunk, s1: plan.start + (i + 1) * plan.chunk, meshes, shown: true };
    });

    // 움직이는 것: 사탕 말뚝, 풍선
    const dynamic = (geo, n, mat) => {
      const mesh = new THREE.InstancedMesh(geo, mat || material, Math.max(1, n));
      mesh.count = n;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      group.add(mesh);
      return mesh;
    };
    const P = paint(map.tone);
    const spinBody = dynamic(geometry.box, plan.spinners.length);
    const spinCap = dynamic(geometry.box, plan.spinners.length);
    const spinBand = dynamic(geometry.box, plan.spinners.length);      // 몸통 가운데의 밝은 띠(사탕 줄무늬)
    const spinRim = dynamic(geometry.box, plan.spinners.length, rimMaterial);
    plan.spinners.forEach((sp, n) => {
      spinBand.setColorAt(n, color.set(P.spinner.cap));
      spinBody.setColorAt(n, color.set(P.spinner.body));
      spinCap.setColorAt(n, color.set(P.spinner.cap));
      spinRim.setColorAt(n, color.set(P.ink));
    });
    // 고리 하나는 아래 살, 위 살, 양옆 기둥 둘(레인 가장자리, 바닥까지)로 그리고 조각마다 윤곽선을 두른다
    const ringBar = dynamic(geometry.box, plan.rings.length * 2);
    const ringPost = dynamic(geometry.box, plan.rings.length * 2);
    const ringRim = dynamic(geometry.box, plan.rings.length * 4, rimMaterial);
    for (let n = 0; n < plan.rings.length * 2; n++) {
      ringBar.setColorAt(n, color.set(P.ring.bar));
      ringPost.setColorAt(n, color.set(P.ring.post));
    }
    for (let n = 0; n < plan.rings.length * 4; n++) ringRim.setColorAt(n, color.set(P.ink));
    // 풍선(받는다): 떠 있고 흔들리며, 밑에 작은 선물 상자가 매달려 있다
    const balloon = dynamic(geometry.ball, plan.balloons.length);
    const balloonRim = dynamic(geometry.ball, plan.balloons.length, rimMaterial);
    const gift = dynamic(geometry.box, plan.balloons.length);
    const string = dynamic(geometry.box, plan.balloons.length);
    plan.balloons.forEach((b, n) => {
      balloon.setColorAt(n, color.set(b.c));
      balloonRim.setColorAt(n, color.set(P.ink));
      gift.setColorAt(n, color.set(P.gift));
      string.setColorAt(n, color.set(P.string));
    });
    for (const m of [spinBody, spinCap, spinBand, spinRim, ringBar, ringPost, ringRim, balloon, balloonRim, gift, string]) if (m.instanceColor) m.instanceColor.needsUpdate = true;
    // 경기 중 방해물: 조각 수가 프레임마다 달라 넉넉한 묶음을 두고 앞에서부터 채운다(넘치면 뒤의 것을 버린다)
    // 이름: 도형 그대로는 몸, "rim:" 이 붙으면 윤곽선, veil·bubble 은 반투명 장막(상자·공)
    // 막(장막)은 환경 연출·방울·폭발 같은 '넘을 것이 아닌 것'이다. 시야를 비켜 주려고 반투명으로 그리는 장애물(유령, 아래 0.28)과 같은 투명도면 둘이 구분되지 않아
    // 넘을 것과 아닌 것이 뒤바뀌어 보였다(R40 N2: 0.28 대 0.22). 막은 절반 가까이 더 옅게 해 둘을 가른다(유령은 사용자가 정한 대로 둔다).
    const veilMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.13, depthWrite: false });
    // 시야를 가리는 벽·가로대를 대신 그리는 반투명 몸(빛을 받는 재질이라 색과 입체감은 그대로 읽힌다)
    const ghostMaterial = new THREE.MeshLambertMaterial({ flatShading: true, transparent: true, opacity: 0.28, depthWrite: false });   // 0.25 → 0.12 로 낮췄다가 0.28 로 되돌렸다(2026-12-22). 0.12 에서는 가까운 가로대가 아예 안 보였다. 뒤가 안 보이던 것은 투명도가 아니라 비치는 조건이 좁아서였다
    const pool = {
      box: dynamic(geometry.box, 256), ball: dynamic(geometry.ball, 128), cyl: dynamic(geometry.cyl, 16), cone: dynamic(geometry.cone, 16), dome: dynamic(geometry.dome, 16), petal: dynamic(geometry.petal, 96), banana: dynamic(geometry.banana, 16), rocket: dynamic(geometry.rocket, 16), balloon: dynamic(geometry.balloon, 32), bolt: dynamic(geometry.bolt, 24), flame: dynamic(geometry.flame, 16), top: dynamic(geometry.top, 16),
      "rim:box": dynamic(geometry.box, 96, rimMaterial), "rim:ball": dynamic(geometry.ball, 96, rimMaterial), "rim:cyl": dynamic(geometry.cyl, 8, rimMaterial), "rim:cone": dynamic(geometry.cone, 8, rimMaterial), "rim:banana": dynamic(geometry.banana, 16, rimMaterial), "rim:dome": dynamic(geometry.dome, 16, rimMaterial), "rim:rocket": dynamic(geometry.rocket, 16, rimMaterial), "rim:balloon": dynamic(geometry.balloon, 32, rimMaterial), "rim:top": dynamic(geometry.top, 16, rimMaterial),
      ghost: dynamic(geometry.box, 256, ghostMaterial), veil: dynamic(geometry.box, 16, veilMaterial), flameVeil: dynamic(geometry.flame, 48, veilMaterial), bubble: dynamic(geometry.sphere, 64, veilMaterial)
    };
    for (const name in pool) pool[name].count = 0;
    let bossX = null, bossAt = 0;

    const sky = [0, 0, 0];
    const background = new THREE.Color();
    const fog = new THREE.Fog(0xffffff, map.fog.near, map.fog.far);
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    const CAP = 0.08;

    // 시야 가림 방지: 뒤에 다른 장애물이 이어지는 벽·가로대·터널·창틀이 그 시선을 막으면, 고정 조각을 숨기고 반투명 몸(투명도 25%)으로 대신 그린다.
    // 레인 구분 없이 장애물 전체에 적용한다(시선 판정이 레인과 무관하고, 옆 레인도 보여야 하므로). 보는 사람(경기 화면 카메라)의 시야만 다룬다.
    // 조건: 다음 장애물이 아직 토끼 앞에 있고, 카메라에서 그 바닥이나 윗면으로 가는 시선이 이 장애물에 막힐 때(지나간 직후에도 카메라와 토끼 사이를 가리면 해당).
    // 라운드 36 대응: ① 토끼 앞 6m 안으로 다가온 장애물은 높이를 읽어야 하므로 실물로 돌린다 ② 막힘이 풀려도 0.3초는 반투명을 유지해 접근 중 깜빡이지 않게 한다
    // ③ 반투명이 된 벽에는 잉크 윤곽선(가는 선)을 그대로 남긴다 ④ 부서진 벽은 그리지 않는다. 상태가 바뀐 장애물만 다시 쓴다.
    const GHOST_SOLID_NEAR = 6, GHOST_HOLD = 0.3, GHOST_FAR = 24;   // GHOST_FAR: 앞으로 이 거리(m) 안으로 들어온 큰 장애물부터 시선을 가리면 비춘다(27 로 늘렸다가 24 로 되돌렸다: 문제는 먼 쪽이 아니라 가까이서 실물로 바뀌는 거리였다, 2026-12-26)
    let ghostNow = new Set();
    const ghostLast = new Map();
    const ghostToggle = (id, on) => {
      const touched = new Set();
      for (const r of ghostRefs.get(id) || []) {
        const wall = r.p.brk ? walls.get(r.p.o + "|" + r.p.lane) : null;
        r.mesh.setMatrixAt(r.n, on || (wall && wall.gone) ? hidden : compose(r.p.x, r.p.y, r.p.s, r.p.w, r.p.h, r.p.l, r.p.rx, r.p.ry, r.p.rz));
        touched.add(r.mesh);
      }
      for (const m of touched) m.instanceMatrix.needsUpdate = true;
    };
    const ghostFor = view => {
      const want = new Set();
      if (view.ghost) {
        // 화면이 쓰는 카메라 자리(view.camBack·camH)와 가까이에서 불투명으로 두는 거리(view.ghostNear)를 받는다. 없으면 미리보기의 값이다.
        const camS = view.s - (view.camBack || CAM_BACK), camH = view.camH || CAM_H, near = typeof view.ghostNear === "number" ? view.ghostNear : GHOST_SOLID_NEAR, timed = typeof view.time === "number";
        for (const g of plan.ghostable) {
          if (g.next === null || g.next.s <= view.s + 1 || g.s1 < camS || g.s0 > view.s + GHOST_FAR) continue;
          if (g.s1 > view.s && g.s0 - view.s < near) { ghostLast.delete(g.id); continue; }
          const d = g.next.s - camS, w0 = g.s0 - camS, w1 = g.s1 - camS;
          if (g.h.some(([b, t]) => sightBlocked(w0, w1, b, t, d, 0, camH) || sightBlocked(w0, w1, b, t, d, g.next.top, camH))) {
            want.add(g.id);
            if (timed) ghostLast.set(g.id, view.time);
            continue;
          }
          const last = ghostLast.get(g.id);
          if (timed && ghostNow.has(g.id) && last !== undefined && view.time >= last && view.time - last < GHOST_HOLD) want.add(g.id);
        }
      }
      // view.ghostRange(m): 단순한 규칙. 카메라부터 토끼 앞 이 거리까지에 걸친 큰 장애물(벽·가로대·창틀)은 무조건 비친다(2026-12-22 사용자 제안).
      // 위의 시선 계산과 가까이에서 불투명으로 되돌리는 규칙을 덮는다. 경기 화면이 쓴다 — 낮고 가까운 카메라에서는 가까운 장애물이 길과 내 토끼를 가린다.
      if (view.ghost && typeof view.ghostRange === "number") {
        const camS0 = view.s - (view.camBack || CAM_BACK);
        for (const g of plan.ghostable) if (g.s1 > camS0 && g.s0 - view.s < view.ghostRange) want.add(g.id);
      }
      for (const id of ghostNow) if (!want.has(id)) ghostToggle(id, false);
      for (const id of want) if (!ghostNow.has(id)) ghostToggle(id, true);
      for (const id of ghostLast.keys()) if (!want.has(id) && !ghostNow.has(id)) ghostLast.delete(id);
      ghostNow = want;
      const body = [], rims = [];
      for (const id of want) {
        for (const r of ghostRefs.get(id) || []) {
          const wall = walls.get(r.p.o + "|" + r.p.lane);
          if (wall && wall.gone) continue;
          (r.p.g === "rim" ? rims : body).push(r.p);
        }
      }
      return { body, rims };
    };
    // 반투명 벽의 윤곽: 박스 모서리 12개를 가는 선으로 그린다(고정 윤곽선은 몸이 가려 줄 때만 가장자리로 보이므로 반투명 몸에는 쓸 수 없다)
    // 한 번에 반투명이 되는 벽은 보이는 범위(앞 24m)의 몇 개 × 레인 8 뿐이라 상자 128개면 넉넉하다(넘으면 뒤의 것은 선이 빠진다). 색은 상자마다 따로 넣는다
    const EDGE_BOXES = 128;
    const edgePos = new Float32Array(EDGE_BOXES * 24 * 3), edgeCol = new Float32Array(EDGE_BOXES * 24 * 3);
    const edgeGeo = new THREE.BufferGeometry();
    edgeGeo.setAttribute("position", new THREE.BufferAttribute(edgePos, 3).setUsage(THREE.DynamicDrawUsage));
    edgeGeo.setAttribute("color", new THREE.BufferAttribute(edgeCol, 3).setUsage(THREE.DynamicDrawUsage));
    edgeGeo.setDrawRange(0, 0);
    const edgeMaterial = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false });
    const edgeLines = new THREE.LineSegments(edgeGeo, edgeMaterial);
    edgeLines.frustumCulled = false;
    group.add(edgeLines);
    const EDGE_PAIRS = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
    const corner = new THREE.Vector3();
    let edgeWarned = false;
    const writeEdges = rims => {
      // 상자가 상한을 넘으면 뒤의 윤곽선이 말없이 빠진다. 개발 중에 알아차리도록 한 번만 알린다.
      if (rims.length > EDGE_BOXES && !edgeWarned) { edgeWarned = true; console.warn("반투명 윤곽 상자가 상한 " + EDGE_BOXES + "개를 넘어 " + (rims.length - EDGE_BOXES) + "개의 선이 빠집니다(EDGE_BOXES 를 키우세요)"); }
      const n = Math.min(rims.length, EDGE_BOXES);
      for (let b = 0; b < n; b++) {
        const p = rims[b], m = compose(p.x, p.y, p.s, p.w, p.h, p.l, p.rx, p.ry, p.rz);
        color.set(p.c);
        for (let k = 0; k < 24; k++) {
          const i = EDGE_PAIRS[k], at = (b * 24 + k) * 3;
          corner.set(i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5).applyMatrix4(m);
          corner.toArray(edgePos, at);
          edgeCol[at] = color.r; edgeCol[at + 1] = color.g; edgeCol[at + 2] = color.b;
        }
      }
      if (n) { edgeGeo.attributes.position.needsUpdate = true; edgeGeo.attributes.color.needsUpdate = true; }
      edgeGeo.setDrawRange(0, n * 24);
    };

    // view = { s: 카메라가 보는 기준 거리, tick: 경기 틱(소수 가능), time: 초, rows: 레인별로 지나온 풍선 줄 수(없으면 모두 보임),
    //          broke: 레인별로 부서진 고리·벽의 장애물 id 목록(없으면 모두 멀쩡함),
    //          at·hazards·boss·runners: 경기 중 방해물(hazardParts 참고. 없으면 그리지 않는다) }
    function update(view) {
      const s = view.s;
      for (const c of chunks) {
        const show = c.s1 > s - 24 && c.s0 < s + map.fog.far + 6;
        if (show !== c.shown) { c.shown = show; for (const m of c.meshes) m.visible = show; }
      }
      skyAt(map, s, sky);
      // 구역 색은 sRGB 값이다. 색공간을 밝히지 않으면 선형 값으로 읽혀 하늘과 안개가 정의보다 밝게 나온다
      background.setRGB(sky[0], sky[1], sky[2], THREE.SRGBColorSpace);
      fog.color.copy(background);

      plan.spinners.forEach((sp, n) => {
        const near = sp.s1 > s - 24 && sp.s0 < s + map.fog.far;
        if (!near) { for (const m of [spinBody, spinCap, spinBand, spinRim]) m.setMatrixAt(n, hidden); return; }
        const up = spinnerRaise(Math.floor(view.tick), sp.phase);
        const top = MARK + up * (sp.h1 - MARK);
        const h = sp.h1 - sp.h0;
        spinBody.setMatrixAt(n, compose(sp.x, top - CAP - (h - CAP) / 2, (sp.s0 + sp.s1) / 2, sp.w, h - CAP, sp.s1 - sp.s0));
        spinCap.setMatrixAt(n, compose(sp.x, top - CAP / 2, (sp.s0 + sp.s1) / 2, sp.w, CAP, sp.s1 - sp.s0));
        spinBand.setMatrixAt(n, compose(sp.x, top - CAP - (h - CAP) / 2, (sp.s0 + sp.s1) / 2, sp.w + 0.006, (h - CAP) * 0.3, sp.s1 - sp.s0 + 0.006));
        // 윤곽선은 말뚝이 올라온 만큼만 길 위로 나온다(다 내려가면 길 밑에 숨는다)
        spinRim.setMatrixAt(n, compose(sp.x, top + RIM * up - (h + 2 * RIM) / 2, (sp.s0 + sp.s1) / 2, sp.w + 2 * RIM, h + 2 * RIM, sp.s1 - sp.s0 + 2 * RIM));
      });
      spinBody.instanceMatrix.needsUpdate = true;
      spinCap.instanceMatrix.needsUpdate = true;
      spinBand.instanceMatrix.needsUpdate = true;
      spinRim.instanceMatrix.needsUpdate = true;

      // 벽: 상태가 바뀐 것만 다시 쓴다(무너지면 숨기고, 다시 시작하면 되살린다)
      for (const wall of walls.values()) {
        const gone = !!(view.broke && view.broke[wall.lane] && view.broke[wall.lane].includes(wall.o));
        if (gone === wall.gone) continue;
        wall.gone = gone;
        for (const b of wall.bricks) {
          b.mesh.setMatrixAt(b.n, gone ? hidden : compose(b.p.x, b.p.y, b.p.s, b.p.w, b.p.h, b.p.l, b.p.rx, b.p.ry, b.p.rz));
          b.mesh.instanceMatrix.needsUpdate = true;
        }
      }

      plan.rings.forEach((g, n) => {
        const near = g.s1 > s - 24 && g.s0 < s + map.fog.far;
        const gone = view.broke && view.broke[g.lane] && view.broke[g.lane].includes(g.o);
        if (!near || gone) { for (let k = 0; k < 2; k++) { ringBar.setMatrixAt(n * 2 + k, hidden); ringPost.setMatrixAt(n * 2 + k, hidden); } for (let k = 0; k < 4; k++) ringRim.setMatrixAt(n * 4 + k, hidden); return; }
        const mid = (g.s0 + g.s1) / 2, len = g.s1 - g.s0;
        // [x, 가운데 높이, 폭, 높이, 앞뒤 길이]: 아래 살, 위 살, 양옆 기둥
        const boxes = [[g.x, (g.h0 + g.h1) / 2, g.w, g.h1 - g.h0, len], [g.x, (g.u0 + g.u1) / 2, g.w, g.u1 - g.u0, len]];
        for (let k = 0; k < 2; k++) boxes.push([g.x + (k ? 1 : -1) * (g.w / 2 + 0.04), g.u1 / 2, 0.08, g.u1, len * 0.6]);
        boxes.forEach((v, k) => {
          (k < 2 ? ringBar : ringPost).setMatrixAt(n * 2 + (k & 1), compose(v[0], v[1], mid, v[2], v[3], v[4]));
          const t = k < 2 ? RIM : 0.02;
          ringRim.setMatrixAt(n * 4 + k, compose(v[0], v[1], mid, v[2] + 2 * t, v[3] + 2 * t, v[4] + 2 * t));
        });
      });
      ringBar.instanceMatrix.needsUpdate = true;
      ringPost.instanceMatrix.needsUpdate = true;
      ringRim.instanceMatrix.needsUpdate = true;

      plan.balloons.forEach((b, n) => {
        const taken = b.band === undefined ? view.rows && view.rows[b.lane] > b.row
          : (view.bands && view.bands.has(b.row * 16 + b.band + 1)) || (view.rows && view.rows[b.lane] > b.row && view.rows[b.other] > b.row);
        const near = b.s > s - 24 && b.s < s + map.fog.far;
        if (taken || !near) { for (const m of [balloon, balloonRim, gift, string]) m.setMatrixAt(n, hidden); return; }
        const y = b.y + Math.sin(view.time * 2.2 + b.lane * 0.9 + b.row) * 0.08;
        balloon.setMatrixAt(n, compose(b.x, y, b.s, b.d, b.d * 1.15, b.d));
        balloonRim.setMatrixAt(n, compose(b.x, y, b.s, b.d + 0.06, b.d * 1.15 + 0.06, b.d + 0.06));
        const bottom = y - b.d * 0.575;
        gift.setMatrixAt(n, compose(b.x, bottom - 0.26, b.s, 0.3, 0.3, 0.3, 0, view.time * 0.8 + b.lane));
        // 구덩이 위의 풍선은 묶을 바닥이 없으니 짧은 줄만 단다
        const foot = b.tied ? 0 : bottom - 0.6;
        string.setMatrixAt(n, compose(b.x, (bottom + foot) / 2, b.s, 0.03, bottom - foot, 0.03));
      });
      for (const m of [balloon, balloonRim, gift, string]) m.instanceMatrix.needsUpdate = true;

      // 불량 토끼는 선두의 레인을 따라 옮겨 다닌다. 레인이 바뀌면 순간이동하지 않고 미끄러져 간다
      let boss = view.boss || null;
      if (boss) {
        const want = laneX(boss.lane);
        bossX = bossX === null ? want : bossX + (want - bossX) * Math.min(1, Math.max(0, view.time - bossAt) * 6);
        boss = Object.assign({}, boss, { x: bossX });
      } else bossX = null;
      bossAt = view.time;
      const used = {};
      for (const name in pool) used[name] = 0;
      const ghosts = ghostFor(view);
      writeEdges(ghosts.rims);
      for (const p of ghosts.body) {
        if (used.ghost >= pool.ghost.instanceMatrix.count) break;
        pool.ghost.setMatrixAt(used.ghost, compose(p.x, p.y, p.s, p.w, p.h, p.l, p.rx, p.ry, p.rz));
        pool.ghost.setColorAt(used.ghost++, color.set(p.c));
      }
      if (view.hazards || boss || view.runners || view.shots || view.bombs) {
        for (const p of hazardParts({ at: view.at, hazards: view.hazards, boss, runners: view.runners, shots: view.shots, bombs: view.bombs }, map)) {
          const name = p.veil ? (p.k === "ball" ? "bubble" : p.k === "flame" ? "flameVeil" : "veil") : (p.rim ? "rim:" : "") + p.k, mesh = pool[name];
          if (!mesh || used[name] >= mesh.instanceMatrix.count) continue;
          mesh.setMatrixAt(used[name], compose(p.x, p.y, p.s, p.w, p.h, p.l, p.rx, p.ry, p.rz));
          mesh.setColorAt(used[name]++, color.set(p.c));
        }
      }
      for (const name in pool) {
        const mesh = pool[name];
        mesh.count = used[name];
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }

    function dispose() {
      for (const k of Object.keys(geometry)) geometry[k].dispose();
      material.dispose();
      rimMaterial.dispose();
      veilMaterial.dispose();
      ghostMaterial.dispose();
      edgeMaterial.dispose();
      edgeGeo.dispose();
      group.traverse(o => { if (o.isInstancedMesh) o.dispose(); });
    }

    // 조명. 그림자는 쓰지 않는다(8명이 달릴 때의 부담을 줄인다)
    const lights = new THREE.Group();
    lights.add(new THREE.HemisphereLight(map.light.sky, map.light.ground, 1.9));
    const sun = new THREE.DirectionalLight(map.light.sun, 1.5);
    sun.position.set(-4, 10, 6);
    lights.add(sun);

    return {
      group, lights, fog, background, update, dispose,
      stats: { chunks: chunks.length, meshes: group.children.length, parts: plan.parts.length, spinners: plan.spinners.length, rings: plan.rings.length, walls: walls.size, balloons: plan.balloons.length }
    };
  }

  return {
    TILE, THICK, CHUNK, MARK, GATE_CLEAR, SPIN_MOVE, HALF_TRACK, RIM,
    PREFABS, mix, paint, laneX, setLanes, center: () => CENTER, spinnerRaise, skyAt, zoneAt, layout, hazardParts, build
  };
});

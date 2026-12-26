"use strict";
// Jury Run! 맵 초안(dash/maps.js 의 drafts)이 쓰는 배경 소품. 12단계 준비용이다.
// dash/track.js 의 PREFABS 에 더해 넣는다. 초안 동안 track.js 를 건드리지 않으려고 따로 뒀고, 12단계에서 맵을 list 로 옮길 때 index.html 에 이 파일을 함께 싣는다.
// 소품은 put(도형, 값)으로 조각을 놓는다. 기준점에서의 상대 위치로 적고, 길 바깥쪽(side 방향)으로만 자란다(track.js 의 소품과 같은 약속).
// 브라우저에서는 dash/track.js 다음에 싣는다. Node 에서는 require 하면 등록된다.
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const Track = node ? require("./track.js") : root.DashTrack;
  const api = factory();
  Object.assign(Track.PREFABS, api);
  if (node) module.exports = api;
  if (root) root.DashProps = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const PASTEL = ["#ff8fab", "#ffd166", "#8ecae6", "#b5e48c", "#cdb4db", "#f4978e", "#90e0ef"];
  const pick = (rng, list) => list[Math.floor(rng() * list.length)];
  const span = (rng, a, b) => a + rng() * (b - a);

  return {
    // ── 수박 해변 ──
    // 줄무늬 파라솔과 돗자리
    parasol(put, rng, side) {
      const h = span(rng, 2.4, 3.2), cx = side * 1.2, c = pick(rng, ["#ff6f8f", "#ffb347", "#4fb8e8", "#5ecb8a"]);
      put("box", { x: cx, y: 0.03, w: 2.2, h: 0.06, l: 1.5, c: pick(rng, ["#fff1d6", "#ffe0ea", "#dff4ff"]) });
      put("cyl", { x: cx, y: h / 2, w: 0.1, h, l: 0.1, c: "#ffffff" });
      put("cone", { x: cx, y: h + 0.35, w: 3.2, h: 0.9, l: 3.2, c });
      put("cone", { x: cx, y: h + 0.5, w: 1.7, h: 0.75, l: 1.7, c: "#ffffff" });
      put("ball", { x: cx, y: h + 0.95, w: 0.22, h: 0.22, l: 0.22, c });
    },
    // 굽은 야자나무(마디 셋)와 잎 다발
    palm(put, rng, side) {
      const h = span(rng, 3.6, 5.6), lean = span(rng, 0.2, 0.7);
      for (let i = 0; i < 4; i++) put("cyl", { x: side * (0.4 + lean * i * i / 9), y: h * (i + 0.5) / 4, w: 0.34 - i * 0.04, h: h / 4 + 0.05, l: 0.34 - i * 0.04, c: i % 2 ? "#d9a066" : "#c98b55" });
      const tx = side * (0.4 + lean);
      for (let i = 0; i < 5; i++) {
        const a = i / 5 * Math.PI * 2 + rng();
        put("ball", { s: Math.cos(a) * 0.95, x: tx + Math.sin(a) * 0.95, y: h + 0.15, w: 1.5, h: 0.4, l: 1.5, c: i % 2 ? "#5ecb8a" : "#43b877" });
      }
      put("ball", { x: tx, y: h + 0.35, w: 1.1, h: 0.6, l: 1.1, c: "#6fd69a" });
      if (rng() < 0.5) put("ball", { x: tx, y: h - 0.2, w: 0.42, h: 0.42, l: 0.42, c: "#a86f3f" });
    },
    // 통수박, 가끔 반으로 자른 수박
    melon(put, rng, side) {
      const r = span(rng, 0.9, 1.7), cx = side * r / 2;
      if (rng() < 0.35) {
        put("ball", { x: cx, y: r * 0.22, w: r, h: r * 0.5, l: r, c: "#3f9f5f" });
        put("cyl", { x: cx, y: r * 0.45, w: r * 0.96, h: 0.06, l: r * 0.96, c: "#f2fbe6" });
        put("cyl", { x: cx, y: r * 0.48, w: r * 0.84, h: 0.06, l: r * 0.84, c: "#ff5d73" });
      } else {
        put("ball", { x: cx, y: r * 0.42, w: r, h: r * 0.86, l: r * 1.1, c: "#3f9f5f" });
        for (const k of [-0.3, 0, 0.3]) put("ball", { s: k * r, x: cx, y: r * 0.42, w: r * 0.99, h: r * 0.88, l: r * 0.12, c: "#2b7a48" });
        put("box", { x: cx, y: r * 0.88, w: 0.06, h: 0.14, l: 0.06, c: "#8a6a3a" });
      }
    },
    // 길 가장자리 밑의 물거품(길이 바다 위에 떠 있는 것처럼 보이게)
    foam(put, rng, side) {
      const r = span(rng, 1.4, 2.6);
      put("ball", { x: side * r * 0.3, y: -0.95, w: r * 1.2, h: r * 0.4, l: r * 1.4, c: "#ffffff" });
      put("ball", { s: r * 0.5, x: side * r * 0.9, y: -1.1, w: r * 0.8, h: r * 0.3, l: r * 0.9, c: "#dff6ff" });
    },
    // 물 위의 부표
    buoy(put, rng, side) {
      const c = pick(rng, ["#ff6f6f", "#ffb347", "#ffffff"]);
      put("ball", { y: 0.2, w: 0.9, h: 0.6, l: 0.9, c });
      put("cyl", { y: 0.7, w: 0.2, h: 0.8, l: 0.2, c: "#ffffff" });
      put("ball", { y: 1.2, w: 0.26, h: 0.26, l: 0.26, c: "#fff3b0" });
      put("ball", { x: side * 0.2, y: -0.15, w: 1.6, h: 0.2, l: 1.6, c: "#dff6ff" });
    },
    // 결승선 뒤의 등대(side 0)
    lighthouse(put) {
      put("cyl", { y: 0.8, w: 12, h: 1.6, l: 12, c: "#ffe9c4" });
      for (let i = 0; i < 5; i++) put("cyl", { y: 2.8 + i * 3, w: 4.6 - i * 0.35, h: 3, l: 4.6 - i * 0.35, c: i % 2 ? "#ffffff" : "#ff6f8f" });
      put("cyl", { y: 17.2, w: 4.4, h: 0.4, l: 4.4, c: "#5c4a6a" });
      put("cyl", { y: 18.4, w: 2.4, h: 2.0, l: 2.4, c: "#fff3b0" });
      put("cone", { y: 20.4, w: 3.4, h: 2.0, l: 3.4, c: "#ff5d73" });
      put("box", { s: -2.2, y: 2.2, w: 1.2, h: 2.0, l: 0.3, c: "#8a5a3c" });
      for (const sx of [-1, 1]) put("ball", { x: sx * 7.5, y: 0.2, w: 5, h: 1.6, l: 5, c: "#ffffff" });
    },

    // ── 빙수 봉우리 ──
    // 눈 얹은 전나무(민트 뿔 세 단)
    fir(put, rng, side) {
      const h = span(rng, 3, 5.6), cx = side * 0.8, w = h * 0.5;
      put("cyl", { x: cx, y: 0.4, w: 0.3, h: 0.8, l: 0.3, c: "#b98a6a" });
      for (let i = 0; i < 3; i++) {
        const y = 0.8 + h * (i + 0.5) / 3 * 0.9, k = 1 - i * 0.26;
        put("cone", { x: cx, y, w: w * k, h: h / 3 + 0.5, l: w * k, c: i % 2 ? "#63cfae" : "#4fbf9f" });
        put("cone", { x: cx, y: y + h / 6 + 0.02, w: w * k * 0.5, h: h / 6, l: w * k * 0.5, c: "#ffffff" });
      }
    },
    // 얼음 결정 무리(기운 기둥 몇 개)
    iceCrystal(put, rng, side) {
      const n = 2 + Math.floor(rng() * 3);
      for (let i = 0; i < n; i++) {
        const h = span(rng, 1.4, 4.2), w = span(rng, 0.5, 1.0), x = side * (0.5 + i * 0.7), s = span(rng, -0.6, 0.6);
        put("box", { s, x, y: h / 2, w, h, l: w, c: pick(rng, ["#bfe6ff", "#d6e2ff", "#c9f2f7"]), rz: side * span(rng, -0.25, 0.1), ry: rng() });
        put("cone", { s, x: x + side * 0.05, y: h + w * 0.4, w: w * 1.3, h: w * 1.0, l: w * 1.3, c: "#f2fbff" });
      }
    },
    // 눈사람
    snowman(put, rng, side) {
      const cx = side * 0.7, r = span(rng, 0.8, 1.2);
      put("ball", { x: cx, y: r * 0.45, w: r, h: r * 0.9, l: r, c: "#ffffff" });
      put("ball", { x: cx, y: r * 1.15, w: r * 0.72, h: r * 0.66, l: r * 0.72, c: "#ffffff" });
      put("ball", { x: cx, y: r * 1.68, w: r * 0.52, h: r * 0.5, l: r * 0.52, c: "#ffffff" });
      put("cone", { x: cx - side * r * 0.3, y: r * 1.68, w: 0.12, h: 0.36, l: 0.12, c: "#ff9a3c", rz: side * Math.PI / 2 });
      put("cyl", { x: cx, y: r * 1.42, w: r * 0.6, h: 0.12, l: r * 0.6, c: pick(rng, PASTEL) });
      put("cyl", { x: cx, y: r * 2.02, w: r * 0.36, h: 0.3, l: r * 0.36, c: "#6a5a8c" });
    },
    // 결승선 뒤의 빙수 봉우리: 그릇, 얼음 산, 시럽, 체리(side 0)
    sherbetPeak(put) {
      put("cyl", { y: 1.2, w: 15, h: 2.4, l: 15, c: "#dff2ff" });
      put("cyl", { y: 2.5, w: 16, h: 0.4, l: 16, c: "#8ecae6" });
      put("cone", { y: 9, w: 13.5, h: 13, l: 13.5, c: "#ffffff" });
      put("cone", { y: 12.6, w: 7.2, h: 6.2, l: 7.2, c: "#ff8fb8" });
      put("cone", { y: 14.4, w: 3.9, h: 3.2, l: 3.9, c: "#ff5d8f" });
      put("ball", { y: 16.6, w: 1.6, h: 1.6, l: 1.6, c: "#e2504f" });
      put("box", { x: 0.5, y: 18, w: 0.12, h: 1.6, l: 0.12, c: "#5c8a4a", rz: -0.3 });
      for (const sx of [-1, 1]) put("ball", { x: sx * 4.2, y: 5.2, w: 2.6, h: 2.2, l: 2.6, c: sx < 0 ? "#b5e48c" : "#ffd166" });
    },

    // ── 당근 농장 ──
    // 땅에 박힌 당근(주황 어깨와 잎)
    carrotTop(put, rng, side) {
      const cx = side * 0.4, r = span(rng, 0.35, 0.6);
      put("ball", { x: cx, y: -0.02, w: r * 2.2, h: 0.24, l: r * 2.2, c: "#b98a5a" });
      put("cyl", { x: cx, y: 0.12, w: r, h: 0.3, l: r, c: "#f08a3c" });
      for (let i = 0; i < 3; i++) put("cone", { s: (i - 1) * 0.12, x: cx + side * (i - 1) * 0.08, y: 0.3 + span(rng, 0.5, 0.9) / 2, w: 0.3, h: span(rng, 0.9, 1.5), l: 0.3, c: i % 2 ? "#5fbf5a" : "#48a84c", rz: (i - 1) * 0.3 });
    },
    // 둥근 건초 더미
    hayBale(put, rng, side) {
      const r = span(rng, 1.2, 1.8), cx = side * r / 2, flat = rng() < 0.4;
      put("cyl", Object.assign({ x: cx, y: flat ? r * 0.3 : r / 2, w: r, h: flat ? r * 0.6 : r * 1.1, l: r, c: "#f0cf6a" }, flat ? {} : { rx: Math.PI / 2 }));
      put("cyl", Object.assign({ x: cx, y: flat ? r * 0.3 : r / 2, w: r * 1.02, h: 0.12, l: r * 1.02, c: "#d9a93c" }, flat ? {} : { rx: Math.PI / 2 }));
    },
    // 해바라기
    sunflower(put, rng, side) {
      const h = span(rng, 2.2, 3.8), cx = side * 0.4;
      put("cyl", { x: cx, y: h / 2, w: 0.14, h, l: 0.14, c: "#5fb55a" });
      put("ball", { x: cx + side * 0.3, y: h * 0.45, w: 0.7, h: 0.14, l: 0.4, c: "#6fc56a" });
      put("cyl", { x: cx - side * 0.12, y: h + 0.3, w: 1.5, h: 0.12, l: 1.5, c: "#ffcb2e", rz: Math.PI / 2 });
      put("cyl", { x: cx - side * 0.2, y: h + 0.3, w: 0.75, h: 0.14, l: 0.75, c: "#8a5a2c", rz: Math.PI / 2 });
    },
    // 풍차(날개 넷은 기운 판)
    windmill(put, rng, side) {
      const cx = side * 1.6, h = span(rng, 6, 8);
      put("cyl", { x: cx, y: h / 2, w: 2.6, h, l: 2.6, c: "#fff6e6" });
      put("cone", { x: cx, y: h + 0.9, w: 3.2, h: 1.8, l: 3.2, c: pick(rng, ["#ff8f6a", "#e9a03c", "#8ecae6"]) });
      put("box", { x: cx - side * 1.3, y: 0.9, w: 0.1, h: 1.8, l: 0.9, c: "#b98a5a" });
      const turn = rng() * Math.PI / 2;
      for (let i = 0; i < 2; i++) put("box", { x: cx - side * 1.45, y: h - 0.6, w: 0.1, h: 7.2, l: 0.9, c: "#ffffff", rx: turn + i * Math.PI / 2 });
      put("ball", { x: cx - side * 1.5, y: h - 0.6, w: 0.5, h: 0.5, l: 0.5, c: "#b98a5a" });
    },
    // 결승선 뒤의 큰 당근과 헛간(side 0)
    giantCarrot(put) {
      put("cyl", { y: 0.6, w: 13, h: 1.2, l: 13, c: "#d9c08a" });
      put("cone", { y: 8.6, w: 5.6, h: 15, l: 5.6, c: "#f08a3c", rx: Math.PI });
      for (let i = 0; i < 3; i++) put("cyl", { y: 6 + i * 3.4, w: 5.0 - (2 - i) * 1.1, h: 0.22, l: 5.0 - (2 - i) * 1.1, c: "#d96f22" });
      for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; put("cone", { s: Math.cos(a) * 1.2, x: Math.sin(a) * 1.2, y: 19, w: 1.8, h: 6.5, l: 1.8, c: i % 2 ? "#5fbf5a" : "#48a84c", rz: -Math.sin(a) * 0.35, rx: Math.cos(a) * 0.35 }); }
      put("box", { x: -7.5, y: 2.6, w: 5, h: 4, l: 5, c: "#e2504f" });
      put("cone", { x: -7.5, y: 5.8, w: 6.4, h: 2.4, l: 6.4, c: "#fff6e6" });
      put("box", { s: -2.55, x: -7.5, y: 1.6, w: 1.8, h: 2.4, l: 0.1, c: "#fff6e6" });
    },

    // ── 젤리 정글 ──
    // 젤리 버섯(통통한 대와 반구 갓, 흰 점)
    jellyShroom(put, rng, side) {
      const h = span(rng, 1.2, 3.6), r = span(rng, 1.3, 2.6), cx = side * r / 2, c = pick(rng, ["#ff7fb0", "#b58af2", "#5fd0c0", "#ffb84a", "#7fc8ff"]);
      put("cyl", { x: cx, y: h / 2, w: r * 0.34, h, l: r * 0.34, c: "#fff6ea" });
      put("dome", { x: cx, y: h + r * 0.24, w: r, h: r * 0.5, l: r, c });
      put("cyl", { x: cx, y: h + 0.02, w: r * 0.92, h: 0.1, l: r * 0.92, c: "#fff0f6" });
      for (let i = 0; i < 3; i++) { const a = rng() * Math.PI * 2; put("ball", { s: Math.cos(a) * r * 0.25, x: cx + Math.sin(a) * r * 0.25, y: h + r * 0.4, w: r * 0.16, h: r * 0.1, l: r * 0.16, c: "#ffffff" }); }
    },
    // 길 쪽으로 드리운 큰 잎(낮게 깔린다)
    bigLeaf(put, rng, side) {
      const l = span(rng, 1.6, 2.8), cx = side * 0.9, c = pick(rng, ["#4fbf7a", "#63cf8a", "#3fae6f"]);
      put("cyl", { x: cx, y: 0.5, w: 0.12, h: 1.0, l: 0.12, c: "#3f9a5f" });
      put("ball", { x: cx + side * l * 0.3, y: 1.0, w: l, h: 0.16, l: l * 0.7, c, rz: side * -0.25, ry: rng() - 0.5 });
      put("box", { x: cx + side * l * 0.3, y: 1.07, w: l * 0.86, h: 0.05, l: 0.07, c: "#d6f7c9", rz: side * -0.25 });
    },
    // 덩굴 감긴 큰 나무 기둥과 수관
    vine(put, rng, side) {
      const h = span(rng, 5, 8.5), cx = side * 0.7;
      put("cyl", { x: cx, y: h / 2, w: 0.8, h, l: 0.8, c: "#a8795a" });
      for (let i = 0; i < 4; i++) put("cyl", { x: cx, y: h * (i + 0.6) / 4.6, w: 0.92, h: 0.16, l: 0.92, c: "#5fc57a", rz: (i % 2 ? 1 : -1) * 0.28 });
      for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2 + rng(); put("ball", { s: Math.cos(a) * 1.3, x: cx + Math.sin(a) * 1.3, y: h + span(rng, -0.2, 0.6), w: 2.8, h: 1.5, l: 2.8, c: i % 2 ? "#4fbf7a" : "#3fae6f" }); }
      if (rng() < 0.6) put("ball", { x: cx - side * 0.9, y: h - 1.2, w: 0.5, h: 0.6, l: 0.5, c: pick(rng, ["#ff7fb0", "#ffb84a", "#b58af2"]) });
    },
    // 결승선 뒤의 젤리 신전: 계단 단과 반투명해 보이는 젤리 지붕(side 0)
    jellyTemple(put) {
      for (let i = 0; i < 4; i++) put("box", { y: 0.8 + i * 1.6, w: 15 - i * 2.6, h: 1.6, l: 12 - i * 2.2, c: i % 2 ? "#e6f7dc" : "#c9ecc0" });
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) put("cyl", { s: sz * 1.6, x: sx * 2.4, y: 9, w: 0.8, h: 5.2, l: 0.8, c: "#fff6ea" });
      put("dome", { y: 13.6, w: 8, h: 4.2, l: 6, c: "#ff7fb0" });
      put("cyl", { y: 11.7, w: 8.3, h: 0.4, l: 6.3, c: "#fff0f6" });
      put("ball", { y: 16.4, w: 1.4, h: 1.4, l: 1.4, c: "#ffd166" });
      for (const sx of [-1, 1]) put("dome", { x: sx * 9, y: 1.4, w: 4.4, h: 2.8, l: 4.4, c: sx < 0 ? "#5fd0c0" : "#b58af2" });
    },

    // ── 별사탕 은하 ──
    // 떠 있는 별사탕(뿔 여섯 개가 난 알)
    starCandy(put, rng) {
      const r = span(rng, 0.35, 1.0), c = pick(rng, ["#ffe27a", "#ffb3d4", "#a9e6ff", "#c9b8ff", "#b8f2c9", "#ffffff"]);
      put("ball", { w: r, h: r, l: r, c });
      put("box", { w: r * 1.25, h: r * 0.36, l: r * 0.36, c });
      put("box", { w: r * 0.36, h: r * 1.25, l: r * 0.36, c });
      put("box", { w: r * 0.36, h: r * 0.36, l: r * 1.25, c });
    },
    // 고리 두른 행성
    planet(put, rng) {
      const r = span(rng, 3, 7), c = pick(rng, ["#ff9fc0", "#ffc978", "#8fd6f2", "#b9a0f2", "#9fe6c0"]), tilt = span(rng, -0.5, 0.5);
      put("ball", { w: r, h: r, l: r, c });
      put("ball", { y: r * 0.12, w: r * 1.01, h: r * 0.22, l: r * 1.01, c: "#ffffff" });
      if (rng() < 0.7) put("cyl", { w: r * 1.9, h: 0.14, l: r * 1.9, c: "#fff3c9", rz: tilt, rx: 0.3 });
      if (rng() < 0.4) put("ball", { s: r * 0.9, x: r * 0.9, y: r * 0.5, w: r * 0.22, h: r * 0.22, l: r * 0.22, c: "#ffffff" });
    },
    // 인공위성(몸통과 양쪽 판)
    satellite(put, rng, side) {
      const tilt = span(rng, -0.4, 0.4);
      put("box", { w: 0.9, h: 0.9, l: 1.3, c: "#ffffff", rz: tilt });
      for (const k of [-1, 1]) put("box", { x: k * 1.5, y: k * Math.sin(tilt) * 1.5, w: 1.8, h: 0.08, l: 1.0, c: "#7fb8ff", rz: tilt });
      put("cone", { s: -0.9, w: 0.7, h: 0.5, l: 0.7, c: "#ffd166", rx: Math.PI / 2 });
      put("ball", { s: 0.8, x: side * 0.1, y: 0.5, w: 0.2, h: 0.2, l: 0.2, c: "#ff8fab" });
    },
    // 꼬리 달린 유성(길과 나란히 흐른다)
    comet(put, rng) {
      const r = span(rng, 0.8, 1.6), c = pick(rng, ["#ffe27a", "#ffb3d4", "#a9e6ff"]);
      put("ball", { w: r, h: r, l: r, c: "#ffffff" });
      for (let i = 1; i <= 4; i++) put("ball", { s: -i * r * 0.9, y: i * r * 0.18, w: r * (1 - i * 0.18), h: r * (1 - i * 0.18), l: r * 1.3, c });
    },
    // 결승선 뒤의 은하 문: 큰 고리와 그 안의 빛(side 0)
    galaxyGate(put) {
      put("cyl", { y: 0.6, w: 12, h: 1.2, l: 12, c: "#d8d0ff" });
      put("arc", { y: 1.2, w: 19, h: 19, l: 2.2, c: "#b9a0f2" });
      put("arc", { s: -0.2, y: 1.2, w: 15.4, h: 15.6, l: 1.2, c: "#ffe27a" });
      put("cyl", { s: 0.6, y: 8, w: 13, h: 0.3, l: 13, c: "#fff6ff", rx: Math.PI / 2 });
      put("cyl", { s: 0.4, y: 8, w: 8, h: 0.34, l: 8, c: "#ffc9ec", rx: Math.PI / 2 });
      put("cyl", { s: 0.2, y: 8, w: 3.6, h: 0.38, l: 3.6, c: "#ffffff", rx: Math.PI / 2 });
      for (const sx of [-1, 1]) put("box", { x: sx * 10.6, y: 3, w: 2.2, h: 6, l: 2.2, c: "#8f7fe0" });
    },

    // ── 초콜릿 화산 ──
    // 쌓인 마시멜로
    marshmallow(put, rng, side) {
      const n = 1 + Math.floor(rng() * 3), r = span(rng, 0.9, 1.5), cx = side * r / 2;
      for (let i = 0; i < n; i++) put("cyl", { s: span(rng, -0.15, 0.15), x: cx + side * span(rng, 0, 0.2), y: r * 0.35 + i * r * 0.72, w: r * (1 - i * 0.1), h: r * 0.7, l: r * (1 - i * 0.1), c: i % 2 ? "#ffe3ec" : "#ffffff" });
    },
    // 초코칩 박힌 쿠키 바위
    cookieRock(put, rng, side) {
      const r = span(rng, 1.6, 3.2), cx = side * r / 2, h = r * span(rng, 0.5, 0.9);
      put("ball", { x: cx, y: h * 0.3, w: r, h, l: r * span(rng, 0.8, 1.2), c: pick(rng, ["#e2b06a", "#d9a05a", "#ecc07a"]) });
      for (let i = 0; i < 4; i++) { const a = rng() * Math.PI * 2, k = span(rng, 0.1, 0.32); put("ball", { s: Math.cos(a) * r * k, x: cx + Math.sin(a) * r * k, y: h * 0.72, w: r * 0.16, h: r * 0.12, l: r * 0.16, c: "#6a3a24" }); }
    },
    // 초콜릿 첨탑(시럽이 흘러내린다)
    chocoSpire(put, rng, side) {
      const h = span(rng, 4, 8), w = span(rng, 1.6, 2.8), cx = side * w / 2;
      put("cone", { x: cx, y: h / 2, w, h, l: w, c: pick(rng, ["#8a5236", "#7a4630", "#9a6040"]) });
      put("cone", { x: cx, y: h * 0.82, w: w * 0.42, h: h * 0.36, l: w * 0.42, c: "#ff7f96" });
      put("ball", { x: cx - side * w * 0.2, y: h * 0.56, w: w * 0.22, h: h * 0.16, l: w * 0.22, c: "#ff7f96" });
    },
    // 결승선 뒤의 화산: 초콜릿 산, 딸기 시럽, 연기(side 0)
    volcano(put) {
      put("cone", { y: 7, w: 30, h: 16, l: 26, c: "#8a5236" });
      put("cone", { y: 9.4, w: 20, h: 12, l: 18, c: "#9a6040" });
      put("cyl", { y: 14.6, w: 6.4, h: 1.2, l: 6.0, c: "#6a3a24" });
      put("cyl", { y: 15.1, w: 5.2, h: 0.5, l: 4.8, c: "#ff5d73" });
      for (const [x, s] of [[-2.2, -2.4], [1.6, -2.8], [0, -3.0]]) put("box", { s, x, y: 10.2, w: 1.0, h: 9, l: 0.5, c: "#ff7f96", rx: -0.5 });
      for (let i = 0; i < 4; i++) put("ball", { x: (i % 2 ? 1 : -1) * i * 0.8, y: 17.5 + i * 2.6, w: 3 + i * 1.3, h: 2.2 + i * 0.6, l: 3 + i * 1.3, c: i % 2 ? "#fff1ea" : "#ffffff" });
    },

    // ── 달빛 야시장 ──
    // 등불 기둥(길 쪽으로 팔을 뻗어 등을 건다)
    lantern(put, rng, side) {
      const h = span(rng, 3.2, 4.2), cx = side * 0.25, c = pick(rng, ["#ffb84a", "#ff8f6a", "#ffd166", "#ff9fc0"]);
      put("cyl", { x: cx, y: h / 2, w: 0.14, h, l: 0.14, c: "#6a5a8c" });
      put("box", { x: cx - side * 0.45, y: h - 0.1, w: 1.0, h: 0.1, l: 0.1, c: "#6a5a8c" });
      put("ball", { x: cx - side * 0.85, y: h - 0.62, w: 0.62, h: 0.78, l: 0.62, c });
      put("cyl", { x: cx - side * 0.85, y: h - 0.2, w: 0.3, h: 0.1, l: 0.3, c: "#5c4a6a" });
      put("cyl", { x: cx - side * 0.85, y: h - 1.04, w: 0.3, h: 0.1, l: 0.3, c: "#5c4a6a" });
    },
    // 포장마차(줄무늬 천막과 진열대)
    stall(put, rng, side) {
      const w = span(rng, 2.2, 3.2), l = span(rng, 2.6, 3.8), cx = side * w / 2, c = pick(rng, ["#ff6f8f", "#ffb347", "#4fb8e8", "#b58af2"]);
      put("box", { x: cx, y: 0.6, w, h: 1.2, l, c: "#fff1d6" });
      for (const sz of [-1, 1]) put("box", { s: sz * (l / 2 - 0.1), x: cx - side * (w / 2 - 0.1), y: 1.5, w: 0.12, h: 3.0, l: 0.12, c: "#8a6a5a" });
      const n = 4;
      for (let i = 0; i < n; i++) put("box", { s: -l / 2 + (i + 0.5) * l / n, x: cx - side * 0.2, y: 3.05, w: w + 0.6, h: 0.14, l: l / n, c: i % 2 ? "#ffffff" : c, rz: side * 0.18 });
      for (let i = 0; i < 3; i++) put("ball", { s: -l / 3 + i * l / 3, x: cx - side * w * 0.2, y: 1.38, w: 0.36, h: 0.36, l: 0.36, c: pick(rng, PASTEL) });
    },
    // 층층 탑
    pagoda(put, rng, side) {
      const tiers = 3 + Math.floor(rng() * 2), cx = side * 2;
      let y = 0;
      for (let i = 0; i < tiers; i++) {
        const w = 3.6 - i * 0.6;
        put("box", { x: cx, y: y + 1.0, w, h: 2.0, l: w, c: "#fff1e6" });
        put("cone", { x: cx, y: y + 2.5, w: w + 1.6, h: 1.0, l: w + 1.6, c: i % 2 ? "#e2504f" : "#c9406a" });
        y += 2.7;
      }
      put("cyl", { x: cx, y: y + 0.6, w: 0.16, h: 1.4, l: 0.16, c: "#ffd166" });
    },
    // 결승선 뒤의 보름달 무대: 큰 달과 달토끼의 절구(side 0)
    fullMoon(put) {
      put("cyl", { y: 0.6, w: 14, h: 1.2, l: 10, c: "#e6defa" });
      put("cyl", { s: 4, y: 13, w: 21, h: 0.8, l: 21, c: "#fff3b0", rx: Math.PI / 2 });
      put("cyl", { s: 3.5, x: -4, y: 16, w: 4.2, h: 0.9, l: 4.2, c: "#ffe58a", rx: Math.PI / 2 });
      put("cyl", { s: 3.5, x: 5, y: 10, w: 2.8, h: 0.9, l: 2.8, c: "#ffe58a", rx: Math.PI / 2 });
      put("cyl", { x: 2.6, y: 2.2, w: 2.4, h: 2.0, l: 2.4, c: "#b98a6a" });
      put("ball", { x: 2.6, y: 3.3, w: 2.0, h: 0.7, l: 2.0, c: "#ffffff" });
      put("ball", { x: -2.2, y: 2.6, w: 2.4, h: 2.8, l: 2.2, c: "#ffffff" });
      put("ball", { x: -2.2, y: 4.5, w: 1.7, h: 1.6, l: 1.6, c: "#ffffff" });
      for (const k of [-1, 1]) put("box", { x: -2.2 + k * 0.4, y: 6.0, w: 0.4, h: 1.8, l: 0.3, c: "#ffffff", rz: k * -0.12 });
      put("box", { x: 0.2, y: 4.4, w: 0.3, h: 3.4, l: 0.3, c: "#8a6a5a", rz: -0.9 });
    }
  };
});

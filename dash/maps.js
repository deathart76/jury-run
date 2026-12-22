"use strict";
// Jury Run! 레이스 맵 정의. 맵은 "어떻게 보이는가"만 정한다(색, 배경 소품, 구역 이름).
// 장애물의 자리와 판정은 규칙 코어(core/dash.js)가 정하고, 맵은 그 위에 옷을 입힌다.
// 맵을 늘릴 때는 이 파일에 정의를 하나 더하고 필요한 소품을 dash/track.js 의 PREFABS 에 더한다.
// 브라우저에서는 전역 DashMaps, Node에서는 module.exports.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.DashMaps = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {

  // 구역의 from/to 는 코스 거리(m)다. 규칙 코어의 구간(출발·중반·중후반·후반·결승 직선)과 같은 경계를 쓴다.
  // scenery 한 줄: prefab(소품 이름), every(평균 간격 m), off([길 가장자리에서 떨어진 거리 최소, 최대]),
  //                side("both" | "left" | "right"), y([높이 최소, 최대], 생략하면 0)
  const cloudLaunch = {
    id: "cloud-launch",
    name: "구름섬 발사장",
    summary: "구름섬 마을에서 출발해 풍선 숲과 웨이퍼 협곡을 지나 발사탑까지 달린다.",
    course: {},                 // DashCore.generateCourse 에 넘기는 옵션
    lead: 10,                   // 출발선 앞에 깔아 두는 길(m)
    tail: 36,                   // 결승선 뒤에 깔아 두는 길(m)
    fog: { near: 34, far: 92 },
    light: { sky: "#ffffff", ground: "#ffd9e8", sun: "#fff4e0" },
    // 톤(9단계). 맵은 오브젝트마다 색을 정하지 않고 색 묶음 하나를 정한다. 어느 오브젝트가 어느 색을 쓰는지는 dash/track.js 의 paint() 가 역할로 정한다.
    //   ink    먹: 윤곽선·무늬·구멍. 검정·회색이 아니라 맵의 주조색을 짙게 한 색 하나. 모든 길 색과 대비 4.5:1 이상
    //   body   몸: 오브젝트의 넓은 면. 배경 소품과 같은 색상에서 채도를 올리고 밝기를 한 단 내린 사탕색. 모든 길 색과 대비 2.2:1 이상
    //   light  밝은 무늬(줄무늬·크림). 길과 대비가 없으므로 혼자 쓰지 않고 윤곽선 안에서만 쓴다
    //   shade  접지 그림자(오브젝트 밑에 까는 띠), warn 위험·예고 표시
    // 알아보는 힘은 몸 색이 아니라 윤곽선(먹)에서 낸다. 기준은 tools/check-track.cjs 가 확인한다.
    lane: { curbHeight: 0.28 },
    tone: {
      ink: "#5c2a57", light: "#fff6ea", shade: "#8d5f86", warn: "#e2504f",
      body: { pink: "#f0527f", red: "#e2504f", orange: "#e76e32", yellow: "#c58320", green: "#37a466", teal: "#2ba199", blue: "#3999d5", purple: "#8a63d2" }
    },
    // 견본 화면(dev/objects.html)에서 바꿔 볼 수 있는 다른 안. 경기는 위의 tone 만 쓴다.
    toneOptions: {
      soft: {
        ink: "#6a3566", light: "#fffaf2", shade: "#a07a9a", warn: "#e97777",
        body: { pink: "#f26e93", red: "#e97777", orange: "#e97b44", yellow: "#ce8922", green: "#39ac6b", teal: "#2da9a1", blue: "#46a0d8", purple: "#a688dd" }
      },
      deep: {
        ink: "#4a1f4a", light: "#fff1e0", shade: "#7a4a72", warn: "#e35454",
        body: { pink: "#ef4374", red: "#e35454", orange: "#e05c1a", yellow: "#b4781d", green: "#32955d", teal: "#27918a", blue: "#2a8ac6", purple: "#7a50c8" }
      }
    },
    finish: { prefab: "rocket", behind: 16 },
    zones: [
      {
        name: "구름섬 마을", from: 0, to: 80,
        sky: "#bfe6ff", road: ["#ffffff", "#ffe9f3"], curb: "#ffc2d9",
        scenery: [
          { prefab: "house", every: 11, off: [2.5, 6], side: "both" },
          { prefab: "cloud", every: 9, off: [9, 30], side: "both", y: [-5, 9] },
          { prefab: "puff", every: 7, off: [0.2, 1.2], side: "both" }
        ]
      },
      {
        name: "풍선 숲", from: 80, to: 210,
        sky: "#c4f0e2", road: ["#fffdf2", "#e2f7ec"], curb: "#9fe3c5",
        scenery: [
          { prefab: "balloonTree", every: 6, off: [1.6, 9], side: "both" },
          { prefab: "cloud", every: 14, off: [12, 32], side: "both", y: [-5, 12] },
          { prefab: "puff", every: 8, off: [0.2, 1.2], side: "both" }
        ]
      },
      {
        name: "웨이퍼 협곡", from: 210, to: 340,
        sky: "#ffe1bd", road: ["#fff6e0", "#ffe4b8"], curb: "#e2a960",
        scenery: [
          { prefab: "waferCliff", every: 7, off: [1.4, 3.2], side: "both" },
          { prefab: "lollipop", every: 19, off: [1.2, 2.0], side: "both" },
          { prefab: "cloud", every: 22, off: [16, 34], side: "both", y: [6, 16] }
        ]
      },
      {
        name: "발사장 진입로", from: 340, to: 425,
        sky: "#d8cfff", road: ["#f5f1ff", "#dcd4ff"], curb: "#b6a6f2",
        scenery: [
          { prefab: "pylon", every: 13, off: [1.3, 1.3], side: "both" },
          { prefab: "tank", every: 21, off: [4.5, 9], side: "both" },
          { prefab: "cloud", every: 16, off: [14, 34], side: "both", y: [-4, 14] }
        ]
      },
      {
        name: "발사탑 앞", from: 425, to: 500,
        sky: "#ffc3d6", road: ["#ffffff", "#ffd6e4"], curb: "#ff8fab",
        scenery: [
          { prefab: "flag", every: 8, off: [1.2, 1.2], side: "both" },
          { prefab: "stand", every: 17, off: [3.2, 4.5], side: "both" },
          { prefab: "cloud", every: 18, off: [14, 34], side: "both", y: [2, 16] }
        ]
      }
    ]
  };

  const list = Object.freeze([cloudLaunch]);

  function get(id) {
    return list.find(m => m.id === id) || null;
  }

  return { list, get, DEFAULT: cloudLaunch.id };
});

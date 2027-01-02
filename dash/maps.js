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
  // advance 모드(작업 순서 18단계)의 코스: kart/course.js 의 길 그래프 정의다. 톤과 소품은 그 맵 것을 그대로 쓴다.
  // 폭 9.6m(1.6m 여섯 칸), 갈림 두 곳. 긴 길로만 가면 약 1,125m 다(기준 속도 13m/s 로 약 86초).
  // 2027-01-02 사용자 요청으로 790m 에서 키웠다: 조각마다 굽이와 곧은 길을 더하고, 가운데 조각에 폭 12.8m(여덟 칸)의 발판 광장을 넣었다.
  //   갈림 1(부스터형)  오른쪽 짧은 길의 앞 34m 가 무거운 바닥이다. 부스터를 쓰면 느려지지 않는다. 긴 길은 왼쪽으로 부풀었다 돌아온다
  //   갈림 2(위험형)    왼쪽 짧은 길이 좁고(2.8m) 난간이 없다. 긴 길은 오른쪽으로 부풀었다 돌아온다
  //   발판(pads)        가속 발판(fast)은 밟으면 잠깐 빨라지고 감속 발판(slow)은 밟는 동안 느리다. 좌우로 움직여 고르게 하려고 놓는다(같은 요청):
  //                     갈지자로 놓인 가속 둘, 가운데를 막는 감속, 한쪽은 가속·다른 쪽은 감속, 광장의 엇갈린 세 줄, 가속 바로 뒤의 감속(미끼), 좁은 틈만 남긴 감속 둘, 결승 전의 가속 둘.
  //                     장애물 줄은 발판의 앞뒤 10m 를 비우고 놓인다(core/dash-advance.js 의 layout). 갈라진 길에는 놓지 않았다(두 길의 균형을 건드리지 않는다)
  //   bump: false 를 적으면 토끼끼리 부딪히지 않고 서로 지나쳐 간다. 적지 않으면 부딪혀 옆으로 밀린다(2027-01-02 사용자: 카트 모드도 충돌 자체는 할 수 있게. kart/bump.js)
  //   rows: false 를 적으면 장애물 줄을 놓지 않는다(순수 주행. 아이템 상자는 그대로). 적지 않으면 놓는다.
  //   지금은 놓는다(2027-01-02 사용자: 아직은 토끼들이 카트장을 뛰는 것이니 장애물과 점프를 살린다. 줄 없는 구성은 실제 카트를 탈 때 쓴다.
  //   그때의 장애물은 길의 모양으로 좌우 이동을 강제하는 쪽이 된다)
  const AW = 9.6;
  const bump = (R, th, side, w, extra) => [{ len: R * th, k: side / R, w }, { len: 2 * R * th, k: -side / R, w }, { len: R * th, k: side / R, w }].map(g => Object.assign(g, extra));
  const across = (R, th) => 4 * R * Math.sin(th);   // 부푼 길이 앞으로 나아가는 거리 = 곧은 길의 길이
  const PW = 12.8;   // 발판 광장의 폭(1.6m 여덟 칸)
  const pad = (kind, s, d, w, len) => ({ kind, s, d, w, len: len || 6 });
  const cloudAdvance = {
    start: "a", ref: 13, time: [75, 95],
    edges: {
      a: { segs: [{ len: 64, w: AW }, { len: 44, k: 1 / 34, w: AW }, { len: 52, w: AW }, { len: 38, k: -1 / 36, w: AW }, { len: 56, w: AW }, { len: 34, k: -1 / 40, w: AW }, { len: 40, w: AW }],
        pads: [pad("fast", 120, -2.4, 2.4), pad("fast", 142, 2.4, 2.4), pad("slow", 206, 0, 3.2), pad("fast", 228, -3.4, 2.4), pad("slow", 228, 1.6, 4.8)],
        to: { fork: ["l1", "s1"], warn: 24, safe: "left" } },
      l1: { segs: bump(42, 0.5, -1, AW / 2), to: "b", join: -AW / 4 },
      s1: { segs: [{ len: 34, w: AW / 2, surface: "heavy" }, { len: across(42, 0.5) - 34, w: AW / 2 }], to: "b", join: AW / 4 },
      b: { segs: [{ len: 46, w: AW }, { len: 50, k: 1 / 32, w: AW }, { len: 40, w: [AW, PW] }, { len: 60, w: PW }, { len: 20, w: [PW, AW] }, { len: 40, k: -1 / 36, w: AW }, { len: 44, w: AW }],
        pads: [pad("fast", 140, -4.8, 2.4), pad("slow", 140, 0, 3.2), pad("fast", 140, 4.8, 2.4),
          pad("slow", 160, -4, 3.2), pad("fast", 160, 0, 2.4), pad("slow", 160, 4, 3.2),
          pad("fast", 180, -4.8, 2.4), pad("slow", 180, 0, 3.2), pad("fast", 180, 4.8, 2.4)],
        to: { fork: ["s2", "l2"], warn: 24, safe: "right" } },
      s2: { segs: bump(across(28, 0.72) / (4 * Math.sin(0.3)), 0.3, -1, 2.8, { rail: false }), to: "c", join: -AW / 4 },
      l2: { segs: bump(28, 0.72, 1, AW / 2), to: "c", join: AW / 4 },
      c: { segs: [{ len: 40, w: AW }, { len: 38, k: 1 / 36, w: AW }, { len: 46, w: AW }, { len: 40, k: -1 / 30, w: AW }, { len: 40, w: AW }, { len: 32, k: 1 / 36, w: AW }, { len: 96, w: AW }],
        pads: [pad("fast", 84, 2.4, 2.4), pad("slow", 104, 2.4, 3.2), pad("slow", 176, -2.8, 4), pad("slow", 176, 3.6, 2.4), pad("fast", 262, -2.4, 2.4), pad("fast", 262, 2.4, 2.4)] }
    }
  };

  const cloudLaunch = {
    id: "cloud-launch",
    name: "구름섬 발사장",
    advance: cloudAdvance,      // advance 모드의 길 그래프(없는 맵은 advance 로 달릴 수 없다)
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

  // ───────────────────────── 12단계의 맵 일곱 (2026-12-25 초안, 2026-12-26 다섯을 list 로 옮김) ─────────────────────────
  // 좌우 이동이 없는 다섯(빙수 봉우리·당근 농장·젤리 정글·별사탕 은하·초콜릿 화산)은 list 에 들어 경기에서 고를 수 있다.
  // 공유구역이 있는 둘(수박 해변·달빛 야시장)도 공유구역 규칙이 들어간 뒤 list 로 옮겼다(2026-12-31). 초안 목록(drafts)은 지금 비어 있다.
  // 소품은 dash/props.js 에 있다(index.html 과 견본 화면이 dash/track.js 다음에 싣는다).
  // 코스 성격(course)은 아래 COURSES 에서 맵마다 준다.
  // 길 색은 모두 밝게 둔다(몸 색 2.2:1, 먹 4.5:1, 참가자 표식색 3:1 기준이 밝은 길을 전제로 한다). 밤 맵도 하늘만 어둡고 길은 달빛처럼 밝다.
  const BODY = cloudLaunch.tone.body;
  const tone = (ink, light, shade, warn, body) => ({ ink, light, shade, warn, body: Object.assign({}, BODY, body) });
  const zone = (name, from, to, sky, road, curb, scenery) => ({ name, from, to, sky, road, curb, scenery });
  const draft = (id, name, summary, fog, light, t, finish, zones) =>
    ({ id, name, summary, draft: true, course: {}, lead: 10, tail: 36, fog, light, lane: { curbHeight: 0.28 }, tone: t, finish, zones });
  // 공유구역 맵(계획서 2.4절 "폭이 있는 맵과 공유구역")의 겉모습 값. 규칙(좌우 이동·어깨싸움·공유 아이템)은 12단계에서 넣는다. 지금은 아무 코드도 읽지 않는다.
  //   width  공유구역 한 줄의 폭(레인 폭에 대한 비율). 레인과 레인 사이에 이 폭의 띠가 하나씩 생기고, 맨 끝 두 레인도 띠 하나로 이웃한다(고리)
  //   road   공유구역 바닥의 두 색(구역의 길 색과 구별되게, 같은 밝기대에서 색상만 옮긴다)
  //   wrap   맨 끝 레인 바깥의 띠가 반대쪽 끝과 이어진다는 표시를 어떻게 그릴지("arrow": 바닥 화살표)
  const shared = (map, road) => Object.assign(map, { shared: { width: 0.5, road, wrap: "arrow" } });
  const both = (prefab, every, off, y) => (y ? { prefab, every, off, side: "both", y } : { prefab, every, off, side: "both" });

  const made = [
    // 여름 낮 → 노을. 모래 길, 파라솔, 수박, 등대
    shared(draft("melon-beach", "수박 해변", "파라솔 모래밭에서 출발해 야자 그늘과 수박밭을 지나 노을 진 등대까지 달린다.",
      { near: 36, far: 96 }, { sky: "#ffffff", ground: "#ffe9c4", sun: "#fff1d0" },
      tone("#1f4f55", "#fffaf0", "#5f8f8c", "#e2504f", { green: "#2fa35c", blue: "#2f95d6" }),
      { prefab: "lighthouse", behind: 16 },
      [
        zone("파라솔 모래밭", 0, 80, "#9fe6f7", ["#fffaf0", "#ffeed2"], "#ffd28a", [both("parasol", 10, [1.6, 6]), both("foam", 7, [0.2, 1.2]), both("cloud", 12, [12, 32], [4, 14])]),
        zone("야자 그늘길", 80, 210, "#a9ecdf", ["#fffbe8", "#f3f3cf"], "#9fdcc0", [both("palm", 7, [1.6, 8]), both("foam", 8, [0.2, 1.2]), both("buoy", 17, [5, 14], [-1.2, -0.6])]),
        zone("수박밭", 210, 340, "#c4f1c2", ["#fbfff0", "#e6f7d2"], "#8fd68f", [both("melon", 6, [1.5, 7]), both("palm", 16, [4, 10]), both("cloud", 20, [14, 34], [5, 15])]),
        zone("방파제", 340, 425, "#ffdcb2", ["#fff7e6", "#ffe6c2"], "#f0b070", [both("buoy", 9, [1.4, 6], [-1.2, -0.6]), both("foam", 6, [0.2, 1.4]), both("parasol", 19, [3, 8])]),
        zone("등대 앞", 425, 500, "#ffbfa6", ["#fffaf2", "#ffe0d2"], "#ff9a8a", [both("flag", 8, [1.2, 1.2]), both("melon", 11, [2.4, 6]), both("cloud", 18, [14, 34], [4, 16])])
      ]), ["#e9fbff", "#d2f1f7"]),
    // 겨울. 얼음빛 하늘, 전나무, 얼음 결정, 빙수 봉우리
    draft("sherbet-peak", "빙수 봉우리", "눈 덮인 오두막 마을을 나와 민트 전나무 숲과 얼음 계곡을 지나 빙수 봉우리에 오른다.",
      { near: 32, far: 88 }, { sky: "#ffffff", ground: "#dcefff", sun: "#f2f8ff" },
      tone("#27356b", "#ffffff", "#7a86b8", "#e2504f", { blue: "#2f8fd4", purple: "#7d62d4" }),
      { prefab: "sherbetPeak", behind: 18 },
      [
        zone("오두막 마을", 0, 80, "#d6efff", ["#ffffff", "#e9f3ff"], "#b9d9f5", [both("house", 12, [2.5, 6]), both("snowman", 9, [1.5, 4]), both("puff", 7, [0.2, 1.2])]),
        zone("민트 전나무 숲", 80, 210, "#cdf3ea", ["#fbfffd", "#dff5ee"], "#9fe0cf", [both("fir", 5, [1.5, 9]), both("puff", 8, [0.2, 1.2]), both("cloud", 16, [12, 32], [2, 12])]),
        zone("얼음 결정 계곡", 210, 340, "#d8e2ff", ["#f7f9ff", "#dfe6ff"], "#aab8f0", [both("iceCrystal", 6, [1.4, 5]), both("fir", 15, [4, 10]), both("cloud", 22, [16, 34], [6, 16])]),
        zone("시럽 폭포", 340, 425, "#ffdff0", ["#fff8fc", "#ffe3f1"], "#ffb3d4", [both("iceCrystal", 11, [1.4, 4]), both("snowman", 14, [2, 6]), both("puff", 6, [0.2, 1.2])]),
        zone("봉우리 아래", 425, 500, "#fff0cc", ["#ffffff", "#fff1d6"], "#ffd27a", [both("flag", 8, [1.2, 1.2]), both("fir", 9, [2.5, 8]), both("cloud", 18, [14, 34], [2, 16])])
      ]),
    // 들판. 당근밭, 해바라기, 풍차, 큰 당근
    draft("carrot-farm", "당근 농장", "밭두렁 길에서 출발해 당근밭과 해바라기 언덕, 풍차 길을 지나 수확 축제장으로 들어간다.",
      { near: 36, far: 96 }, { sky: "#ffffff", ground: "#e9f3c9", sun: "#fff3cf" },
      tone("#4a3a17", "#fffbe9", "#8f7f55", "#e2504f", { orange: "#e8681f", green: "#3a9f4c", yellow: "#c48a12" }),
      { prefab: "giantCarrot", behind: 14 },
      [
        zone("밭두렁 길", 0, 80, "#c9ecff", ["#fffdf2", "#f2f5d6"], "#c9dc8f", [both("hayBale", 9, [1.5, 6]), both("carrotTop", 5, [1.3, 4]), both("cloud", 12, [12, 32], [5, 15])]),
        zone("당근밭", 80, 210, "#d4f2c9", ["#fdfff0", "#e9f6cf"], "#a9d67a", [both("carrotTop", 3.5, [1.3, 9]), both("hayBale", 18, [3, 9]), both("cloud", 18, [14, 34], [6, 16])]),
        zone("해바라기 언덕", 210, 340, "#ffeeb8", ["#fffbe6", "#fff0bf"], "#f2c84a", [both("sunflower", 4.5, [1.4, 8]), both("cloud", 20, [14, 34], [6, 16]), both("carrotTop", 12, [2, 6])]),
        zone("풍차 길", 340, 425, "#ffdcc0", ["#fff8ee", "#ffe7cf"], "#f0b488", [both("windmill", 17, [3.5, 9]), both("hayBale", 10, [1.5, 5]), both("sunflower", 12, [2, 6])]),
        zone("수확 축제장", 425, 500, "#ffcfb0", ["#fffaf0", "#ffe2c8"], "#ff9f6a", [both("flag", 8, [1.2, 1.2]), both("stand", 17, [3.2, 4.5]), both("cloud", 18, [14, 34], [4, 16])])
      ]),
    // 밀림. 젤리 버섯, 큰 잎, 덩굴 기둥, 젤리 신전
    draft("jelly-jungle", "젤리 정글", "덩굴 입구로 들어가 젤리 버섯 숲과 큰 잎 늪을 건너 젤리 신전에 닿는다.",
      { near: 30, far: 84 }, { sky: "#f4fff4", ground: "#c9f0c0", sun: "#fff7d6" },
      tone("#1d4a38", "#fbfff2", "#5f9078", "#e2504f", { green: "#2f9f63", pink: "#ee4f86", purple: "#8b5fd6" }),
      { prefab: "jellyTemple", behind: 16 },
      [
        zone("덩굴 입구", 0, 80, "#c8f3d6", ["#fbfff4", "#e4f7dc"], "#8fd9a6", [both("vine", 8, [1.5, 6]), both("bigLeaf", 6, [1.3, 4]), both("puff", 8, [0.2, 1.2])]),
        zone("젤리 버섯 숲", 80, 210, "#bff0e6", ["#f8fffb", "#dcf5ee"], "#7fd6c4", [both("jellyShroom", 5, [1.5, 8]), both("vine", 14, [3, 9]), both("bigLeaf", 10, [1.3, 4])]),
        zone("큰 잎 늪", 210, 340, "#d6f2b8", ["#fcfff0", "#eaf6cc"], "#a6d66a", [both("bigLeaf", 4, [1.3, 7]), both("jellyShroom", 13, [2, 7]), both("cloud", 24, [16, 34], [8, 16])]),
        zone("폭포 다리", 340, 425, "#c2e9ff", ["#f6fcff", "#dcf0ff"], "#8ec9f0", [both("vine", 7, [1.4, 4]), both("puff", 6, [0.2, 1.4]), both("jellyShroom", 15, [3, 8])]),
        zone("신전 앞뜰", 425, 500, "#ffd9ec", ["#fffafd", "#ffe2f0"], "#ff9fc8", [both("flag", 8, [1.2, 1.2]), both("jellyShroom", 9, [2, 6]), both("vine", 13, [3, 7])])
      ]),
    // 우주. 어두운 하늘, 별사탕, 고리 행성, 은하 문
    draft("starcandy-galaxy", "별사탕 은하", "정거장을 떠나 별사탕 밭과 고리 행성 사이를 지나 은하 문으로 뛰어든다.",
      { near: 38, far: 98 }, { sky: "#e6e4ff", ground: "#c4b6f2", sun: "#fff6e0" },
      tone("#2a1f5c", "#fffdf4", "#6f64a8", "#e2504f", { purple: "#8a5fd8", blue: "#3590d8", yellow: "#c5861c" }),
      { prefab: "galaxyGate", behind: 18 },
      [
        zone("정거장", 0, 80, "#3b3a7a", ["#f7f5ff", "#e2ddff"], "#b6a6f2", [both("satellite", 13, [3, 9], [1, 7]), both("pylon", 14, [1.3, 1.3]), both("starCandy", 5, [6, 30], [-4, 16])]),
        zone("별사탕 밭", 80, 210, "#33316e", ["#fbfaff", "#e6e1ff"], "#c8b8ff", [both("starCandy", 3, [1.6, 28], [-5, 16]), both("planet", 30, [14, 30], [4, 16]), both("satellite", 26, [5, 12], [2, 8])]),
        zone("고리 행성", 210, 340, "#2c2a66", ["#f8f6ff", "#ddd8ff"], "#a99cf0", [both("planet", 14, [8, 28], [-2, 16]), both("starCandy", 6, [4, 30], [-5, 16]), both("comet", 24, [10, 28], [6, 16])]),
        zone("유성 길", 340, 425, "#3a2a6a", ["#fbf7ff", "#ebdcff"], "#c9a6f2", [both("comet", 9, [5, 26], [0, 16]), both("starCandy", 5, [3, 30], [-5, 16]), both("pylon", 14, [1.3, 1.3])]),
        zone("은하 문 앞", 425, 500, "#4a2f72", ["#fffaff", "#f3dcf7"], "#ef9fd8", [both("flag", 8, [1.2, 1.2]), both("starCandy", 4, [3, 30], [-4, 16]), both("planet", 26, [14, 30], [6, 16])])
      ]),
    // 화산. 마시멜로, 쿠키 바위, 초콜릿 첨탑, 시럽이 흐르는 분화구
    draft("choco-volcano", "초콜릿 화산", "마시멜로 마을에서 쿠키 벼랑과 시럽 강을 지나 연기 나는 분화구 아래까지 달린다.",
      { near: 30, far: 86 }, { sky: "#fff6ea", ground: "#f0c9a6", sun: "#ffe9c9" },
      tone("#4f2416", "#fff6e6", "#9a6a55", "#e2504f", { red: "#df4a43", orange: "#e5661f", yellow: "#c2831c" }),
      { prefab: "volcano", behind: 22 },
      [
        zone("마시멜로 마을", 0, 80, "#ffe8cc", ["#fffaf2", "#ffecd6"], "#f2c79a", [both("marshmallow", 6, [1.5, 6]), both("house", 14, [3, 7]), both("puff", 8, [0.2, 1.2])]),
        zone("쿠키 벼랑", 80, 210, "#ffd9b6", ["#fff8ec", "#ffe6c8"], "#dba35a", [both("cookieRock", 6, [1.4, 6]), both("waferCliff", 13, [2.5, 4.5]), both("marshmallow", 12, [1.5, 5])]),
        zone("시럽 강", 210, 340, "#f9c2a8", ["#fff7ef", "#ffe0d0"], "#f08f7a", [both("chocoSpire", 7, [1.5, 7]), both("cookieRock", 11, [1.5, 6]), both("cloud", 24, [16, 34], [8, 16])]),
        zone("연기 고개", 340, 425, "#e3a9a4", ["#fff6f2", "#f9dcd6"], "#d97f7a", [both("chocoSpire", 5, [1.4, 6]), both("cloud", 9, [8, 30], [5, 16]), both("marshmallow", 13, [1.5, 5])]),
        zone("분화구 아래", 425, 500, "#d58f98", ["#fff7f4", "#fbd9d6"], "#e0606a", [both("flag", 8, [1.2, 1.2]), both("cookieRock", 9, [2, 6]), both("cloud", 14, [10, 32], [6, 16])])
      ]),
    // 밤. 등불 골목, 포장마차, 탑, 달토끼의 보름달
    shared(draft("moon-market", "달빛 야시장", "등불 골목과 포장마차 거리를 지나 연등 다리를 건너 보름달 무대에 오른다.",
      { near: 34, far: 92 }, { sky: "#e9ecff", ground: "#c9bfe8", sun: "#fff0c2" },
      tone("#2b2a63", "#fff8e6", "#7470a6", "#e2504f", { yellow: "#c98a14", red: "#e04b4f", blue: "#3a92d6" }),
      { prefab: "fullMoon", behind: 20 },
      [
        zone("등불 골목", 0, 80, "#3d4686", ["#fbfaff", "#e6e6fb"], "#f2c66a", [both("lantern", 6, [1.3, 1.6]), both("stall", 11, [2.6, 5]), both("cloud", 16, [14, 32], [8, 16])]),
        zone("포장마차 거리", 80, 210, "#38407c", ["#fffaf4", "#ece6f6"], "#f0a888", [both("stall", 7, [2.4, 6]), both("lantern", 9, [1.3, 1.6]), both("starCandy", 9, [10, 32], [8, 16])]),
        zone("연등 다리", 210, 340, "#323a74", ["#f9f8ff", "#e0e2fb"], "#e99a9a", [both("lantern", 4, [1.3, 2.2]), both("puff", 7, [0.2, 1.2]), both("starCandy", 7, [8, 32], [6, 16])]),
        zone("탑 길", 340, 425, "#3a3878", ["#fbf8ff", "#e6defa"], "#b9a6f2", [both("pagoda", 14, [3, 8]), both("lantern", 8, [1.3, 1.6]), both("starCandy", 8, [8, 32], [6, 16])]),
        zone("보름달 무대", 425, 500, "#473c80", ["#fffaf6", "#f6e2ee"], "#ffb37a", [both("flag", 8, [1.2, 1.2]), both("stand", 17, [3.2, 4.5]), both("lantern", 9, [1.3, 1.6])])
      ]), ["#fff3d6", "#ffe6b0"])
  ];
  // ───────────────────────── 맵의 코스 성격 (2026-12-26) ─────────────────────────
  // 맵은 겉모습만 다르면 안 된다(사용자 의견 2026-12-26). 맵마다 "무엇이 자주 나오고 어디가 촘촘한가"를 다르게 준다.
  // 값의 뜻은 core/dash.js 의 courseProfile 에 있다. 구간 이름은 규칙 코어의 것(출발·중반·중후반·후반·결승 직선)이다.
  // 기본 맵(구름섬 발사장)은 성격을 주지 않는다(course: {}). 기준이 되는 고른 코스다.
  // trait 는 대기실의 자리 목록 위에 보이는 한 줄 설명이다(game/lobby.js 의 mapTrait). 지형이 있으면 지형을 먼저 적는다.
  const COURSES = {
    // 빈 길이 길어 속도가 붙고, 얼음 틈(구덩이)이 자주 나온다. 한 번 빠지면 쌓은 속도를 잃는다.
    "sherbet-peak": { trait: "긴 빙판 미끄럼틀과 스키점프. 속도가 붙는 만큼 한 번의 실수가 크다", course: {
      weights: { pit: 3, widePit: 3, tramp: 1.5, hurdle: 0.5, wall: 0.4, arch: 0.4, tunnel: 0.3, spinner: 0.3, window: 0.5, ring: 0.6 },
      sections: { "중반": { gap: [22, 32], rest: 0.4 }, "중후반": { gap: [20, 30], rest: 0.35 }, "후반": { gap: [12, 18] } },
      // 미끄럼틀 둘. 뒤의 것은 끝이 위로 휜 스키점프 도약대다(lift). 화면의 높낮이는 dash/bend.js 가 그린다.
      terrain: [{ type: "slide", section: "중반", length: [36, 48], pull: 2.5, drop: 7 }, { type: "slide", section: "중후반", length: [34, 44], pull: 2.5, drop: 7, lift: 2.5 }] } },
    // 낮은 울타리와 푸딩이 촘촘하게 이어진다. 어렵지는 않지만 쉴 틈이 적어 박자를 놓치면 줄줄이 걸린다.
    "carrot-farm": { trait: "낮은 울타리와 푸딩이 촘촘하다. 언덕을 넘으며 박자를 타는 맵", course: {
      weights: { hurdle: 3, tramp: 2.5, pit: 1.2, wall: 0.4, arch: 0.5, tunnel: 0.3, spinner: 0.3, window: 0.6, ring: 0.8 },
      sections: { "중반": { grades: [1, 2], gap: [10, 15], rest: 0.1 }, "중후반": { grades: [1, 2], gap: [9, 14], rest: 0.1 }, "후반": { grades: [2, 3], gap: [9, 13], rest: 0.1 }, "결승 직선": { grades: [3], gap: [8, 12] } },
      // 완만한 언덕: 오르막 하나(↑ 가속으로 만회)와 그 뒤의 짧은 미끄럼 내리막
      terrain: [{ type: "climb", section: "중반", length: [30, 38], drop: -4 }, { type: "slide", section: "중후반", length: [26, 32], pull: 1.5, drop: 4 }] } },
    // 가로대와 터널이 많다. 뛰지 않고 참아야 하는 곳이 뛰는 곳 사이에 끼어 손이 먼저 나가면 걸린다.
    "jelly-jungle": { trait: "굽잇길과 덩굴 사다리. 뛰지 않고 참는 곳이 많다", course: {
      weights: { arch: 3, tunnel: 3, window: 1.5, hurdle: 1, pit: 0.6, widePit: 0.5, wall: 0.5, spinner: 0.5, tramp: 0.4, ring: 0.6 },
      sections: { "중반": { grades: [2], gap: [15, 22] }, "중후반": { grades: [2, 3], gap: [14, 21] } },
      // 굽잇길 둘(왼쪽, 오른쪽)과 덩굴 사다리 하나
      terrain: [{ type: "curve", section: "중반", length: [40, 50], dir: -1, bend: 12 }, { type: "curve", section: "중후반", length: [40, 50], dir: 1, bend: 12 }, { type: "ladder", section: "후반", length: [6, 6], drop: -4 }] } },
    // 고리와 창틀(높이를 맞춰 지나가는 점프)이 많다. 드물게 놓이지만 하나하나가 정밀하다.
    "starcandy-galaxy": { trait: "별 고리와 창틀, 도약대와 별빛 다리. 높이를 맞추는 정밀한 점프", course: {
      weights: { ring: 3.5, window: 3, wall: 1, hurdle: 0.4, pit: 0.6, widePit: 0.6, arch: 0.7, tunnel: 0.6, spinner: 0.6, tramp: 0.4 },
      sections: { "중반": { grades: [2, 3], gap: [20, 28], rest: 0.35 }, "중후반": { grades: [3], gap: [18, 26], rest: 0.3 } },
      // 굽잇길 하나, 별똥 도약대(스키점프) 하나, 다층 발판(별빛 다리) 하나
      terrain: [{ type: "curve", section: "중반", length: [40, 50], dir: 1, bend: 12 }, { type: "slide", section: "중후반", length: [34, 44], pull: 2.5, drop: 7, lift: 2.5 }, { type: "decks", section: "후반", length: [52, 52] }] } },
    // 도는 말뚝과 높은 벽. 가장 험한 곳이 중턱(중반·중후반)에 있고 결승 직선은 트여 있어 막판에 뒤집힌다.
    "choco-volcano": { trait: "오르막과 사다리로 올라 미끄럼틀로 내려온다. 결승 직선에서 막판 뒤집기", course: {
      weights: { spinner: 3, wall: 2.5, widePit: 1.5, hurdle: 0.6, ring: 0.6, window: 0.7, arch: 1, tunnel: 0.8, tramp: 0.6, pit: 1 },
      sections: { "중반": { grades: [2, 3], gap: [12, 18], rest: 0.15 }, "중후반": { grades: [3, 4], gap: [10, 16], rest: 0.15, cluster: true }, "후반": { grades: [2, 3], gap: [16, 24], rest: 0.3, cluster: false }, "결승 직선": { grades: [1, 2], gap: [16, 22], rest: 0.3, cluster: false } },
      // 화산을 오른다: 오르막, 사다리, 그리고 정상에서 내려가는 미끄럼틀
      terrain: [{ type: "climb", section: "중반", length: [34, 44], drop: -5 }, { type: "ladder", section: "중후반", length: [6, 6], drop: -4 }, { type: "slide", section: "후반", length: [36, 46], pull: 2.5, drop: 9 }] } }
  };
  // 폭이 있는 맵 둘(계획서 2.4절). side 가 있으면 좌우 이동(←/→)이 켜지고, 레인 경계의 띠가 이웃과 함께 쓰는 공유구역이 된다.
  // weave 는 연속 장애물(줄기둥) 구간이다: 뛰어넘지 못하고 빈 자리로 옮겨 지나간다. 공유구역의 풍선은 먼저 닿은 한 명만 받는다.
  COURSES["melon-beach"] = { trait: "좌우로 움직인다. 이웃과 함께 쓰는 띠에서 풍선을 다툰다", course: {
    side: { band: 0.5 },
    sections: { "중반": { gap: [20, 28], rest: 0.3 }, "중후반": { gap: [18, 26], rest: 0.3 } },
    terrain: [{ type: "weave", section: "중반", length: [40, 52] }, { type: "weave", section: "후반", length: [28, 40] }] } };
  COURSES["moon-market"] = { trait: "좌우로 움직인다. 등불 기둥 사이를 누비는 구간이 길다", course: {
    side: { band: 0.5 },
    weights: { hurdle: 1.5, pit: 0.6, widePit: 0.5, wall: 0.6 },
    sections: { "중반": { gap: [20, 28], rest: 0.3 }, "중후반": { gap: [20, 28], rest: 0.3 }, "후반": { gap: [14, 20] } },
    terrain: [{ type: "weave", section: "중반", length: [52, 64] }, { type: "weave", section: "중후반", length: [52, 64] }, { type: "weave", section: "결승 직선", length: [28, 36] }] } };
  cloudLaunch.trait = "고른 코스. 뒤로 갈수록 촘촘해진다";
  for (const m of made) if (COURSES[m.id]) Object.assign(m, COURSES[m.id]);

  // 2026-12-31: 공유구역 맵 둘도 규칙이 들어가 list 로 옮겼다(여덟 종). drafts 는 비었다.
  const drafts = Object.freeze([]);
  const list = Object.freeze([cloudLaunch].concat(made.map(m => { delete m.draft; return m; })));

  function get(id) {
    return list.find(m => m.id === id) || drafts.find(m => m.id === id) || null;
  }

  // 시드로 맵 하나를 고른다(방장이 "무작위"로 둔 판). 같은 시드는 늘 같은 맵이라 대기실이 미리 만들어 둔 길을 경기가 그대로 쓴다.
  function pick(seed) {
    return list[(seed >>> 0) % list.length].id;
  }

  return { list, drafts, get, pick, DEFAULT: cloudLaunch.id };
});

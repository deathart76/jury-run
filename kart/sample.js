// 시험용 코스 (advance-plan.md 3부). 모듈만으로 도는 시험 주행 화면과 코스 검사·시뮬레이션이 기본으로 쓴다. 게임을 모른다.
//
// 굽은 길 몇 개와 갈림길 두 곳이 있다. 갈림의 긴 길은 "옆으로 부풀었다 돌아오는" 길이고 짧은 길은 곧은 길이라, 실제 공간에서 다시 만난다
// (반지름 R·각 th 의 부푼 길: 길이 4·R·th, 앞으로 나아간 거리 4·R·sin(th). 곧은 길의 길이가 그 거리와 같으면 나란히 끝난다).
//   갈림 1(부스터형): 짧은 길의 앞 40m 가 무거운 바닥이다. 부스터를 쓰는 동안만 감속이 없다. 긴 길은 왼쪽.
//   갈림 2(위험형):   짧은 길이 좁고 난간이 없으며 살짝 굽어 있다. 조향이 정확해야 이득이다. 긴 길은 오른쪽.
// 수치는 모두 초안이고 tools/check-kart-course.cjs 의 균형 규칙으로 맞춘다.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.KartSample = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const W = 12;                                   // 길의 폭(m). 갈라진 뒤에는 절반이다
  // 옆으로 부풀었다 돌아오는 길. side: -1 왼쪽으로, +1 오른쪽으로 부푼다(k 는 양수가 오른쪽)
  const bump = (R, th, side, w, extra) => [{ len: R * th, k: side / R, w }, { len: 2 * R * th, k: -side / R, w }, { len: R * th, k: side / R, w }].map(g => Object.assign(g, extra));
  const across = (R, th) => 4 * R * Math.sin(th);  // 부푼 길이 앞으로 나아가는 거리 = 곧은 길의 길이

  const H = 50;                                   // 갈림 1: 짧은 길의 무거운 바닥 길이(m)
  const DW = 2.4;                                 // 갈림 2: 짧은 길의 폭(m). 난간이 없다
  const RS = across(25, 0.87) / (4 * Math.sin(0.3)); // 갈림 2: 짧은 길도 살짝 부풀었다 돌아온다(각 0.3). 긴 길과 같은 거리를 나아가게 반지름을 맞춘다

  const course = {
    start: "a", ref: 12,
    edges: {
      a: { segs: [{ len: 45, w: W }, { len: 50, k: 1 / 30, w: W }, { len: 40, w: W }, { len: 45, k: -1 / 35, w: W }, { len: 55, w: W }],
        to: { fork: ["l1", "s1"], warn: 30, safe: "left" } },
      l1: { segs: bump(40, 0.55, -1, W / 2), to: "b", join: -W / 4 },   // 완만하게 부푼다(미끄러지기가 안 되는 굽이)
      s1: { segs: [{ len: H, w: W / 2, surface: "heavy" }, { len: across(40, 0.55) - H, w: W / 2 }], to: "b", join: W / 4 },
      b: { segs: [{ len: 35, w: W }, { len: 60, k: -1 / 30, w: W }, { len: 50, w: W }, { len: 40, k: 1 / 45, w: W }, { len: 45, w: W }],
        to: { fork: ["s2", "l2"], warn: 30, safe: "right" } },
      s2: { segs: bump(RS, 0.3, -1, DW, { rail: false }), to: "c", join: -W / 4 },
      l2: { segs: bump(25, 0.87, 1, W / 2), to: "c", join: W / 4 },
      c: { segs: [{ len: 40, w: W }, { len: 45, k: 1 / 35, w: W }, { len: 88, w: W }] }
    }
  };

  return { course };
});

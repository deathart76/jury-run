// 길 그래프를 three.js 물체로 그린다 (advance-plan.md 3부): 길 면, 가장자리(난간 또는 낭떠러지 표시), 갈림 쐐기.
//
// kart/ 에서 화면(three.js)을 쓰는 것은 이 파일 하나다. 색은 넘겨받는다(style). 게임을 모른다. 의존: kart/course.js.
// 좌표는 코스의 실제 공간 그대로다(x 오른쪽, y 위, z 출발 방향). 보는 쪽이 필요하면 묶음(group)을 돌리거나 뒤집는다.
//   style = { road: [두 색] 또는 (조각 id, 거리) => [두 색], heavy: [두 색], rail: 난간 색 또는 (조각 id, 거리) => 색, edge: 난간 없는 가장자리의 경고 색, wedge: 갈림 쐐기 색,
//             step: 잘게 나누는 간격(m, 기본 2), tile: 색을 번갈아 칠하는 간격(m, 기본 4), railHeight: 난간 높이(m, 기본 0.35) }
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const api = factory(node ? require("./course.js") : root.KartCourse);
  if (node) module.exports = api;
  else root.KartRibbonMesh = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (Course) {
  "use strict";

  const DEFAULT = { road: ["#e9e9ee", "#d9d9e2"], heavy: ["#b9a58c", "#a8937a"], rail: "#8b8fa3", edge: "#e2574c", wedge: "#f0b23c", step: 2, tile: 4, railHeight: 0.35 };

  // 길 하나를 그릴 조각 목록으로 바꾼다(순수 계산. 화면 없이 검사할 수 있다).
  // 돌려주는 값: { quads: [{ p: [네 꼭짓점 xyz ×4], c: 색 }] } — 꼭짓점은 왼쪽 앞, 오른쪽 앞, 오른쪽 뒤, 왼쪽 뒤 순서(앞 = 출발 쪽)
  function layout(course, style) {
    const S = Object.assign({}, DEFAULT, style || {}), quads = [];
    const a = {}, b = {}, here = {};
    const pt = (edge, s, d, up, o) => { const q = Course.toWorld(course, { edge, s, d }, o); return [q.x, q.y + (up || 0), q.z]; };
    for (const id of course.ids) {
      const e = course.edges[id], n = Math.max(1, Math.ceil(e.length / S.step));
      for (let i = 0; i < n; i++) {
        const s0 = e.length * i / n, s1 = e.length * (i + 1) / n, mid = (s0 + s1) / 2;
        const q0 = Course.at(course, id, s0, here), w0 = q0.w, z0 = q0.wedge;
        const q1 = Course.at(course, id, Math.min(e.length - 1e-6, s1), here), w1 = q1.w, z1 = q1.wedge;
        const qm = Course.at(course, id, mid, here);
        const colors = qm.surface === "heavy" ? S.heavy : typeof S.road === "function" ? S.road(id, mid) : S.road;
        const rail = typeof S.rail === "function" ? S.rail(id, mid) : S.rail;
        // 길 면
        quads.push({ p: [pt(id, s0, -w0 / 2, 0, a), pt(id, s0, w0 / 2, 0, b), pt(id, s1, w1 / 2, 0, a), pt(id, s1, -w1 / 2, 0, b)], c: colors[Math.floor(mid / S.tile) & 1] });
        // 가장자리: 난간이 있으면 낮은 벽, 없으면 길 위의 경고 띠(떨어질 수 있다)
        for (const side of [-1, 1]) {
          const d0 = side * w0 / 2, d1 = side * w1 / 2;
          if (qm.rail) quads.push({ p: [pt(id, s0, d0, 0, a), pt(id, s0, d0, S.railHeight, b), pt(id, s1, d1, S.railHeight, a), pt(id, s1, d1, 0, b)], c: rail });
          else quads.push({ p: [pt(id, s0, d0 - side * 0.3, 0.02, a), pt(id, s0, d0, 0.02, b), pt(id, s1, d1, 0.02, a), pt(id, s1, d1 - side * 0.3, 0.02, b)], c: S.edge });
        }
        // 갈림 쐐기: 예고 구간의 가운데 띠(들어갈 수 없는 자리). 끝으로 갈수록 넓어진다
        if (z1 > 0) quads.push({ p: [pt(id, s0, -z0, 0.04, a), pt(id, s0, z0, 0.04, b), pt(id, s1, z1, 0.04, a), pt(id, s1, -z1, 0.04, b)], c: S.wedge });
      }
    }
    return { quads };
  }

  // three.js 물체를 만든다. 돌려주는 값: { group, dispose() }
  function build(THREE, course, style) {
    const plan = layout(course, style), n = plan.quads.length;
    const position = new Float32Array(n * 18), color = new Float32Array(n * 18), tint = new THREE.Color();
    plan.quads.forEach((q, i) => {
      tint.set(q.c);
      [0, 1, 2, 0, 2, 3].forEach((v, j) => {
        const o = i * 18 + j * 3;
        position[o] = q.p[v][0]; position[o + 1] = q.p[v][1]; position[o + 2] = q.p[v][2];
        color[o] = tint.r; color[o + 1] = tint.g; color[o + 2] = tint.b;
      });
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(color, 3));
    geometry.computeVertexNormals();
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const group = new THREE.Group();
    group.add(new THREE.Mesh(geometry, material));
    return { group, dispose() { geometry.dispose(); material.dispose(); } };
  }

  return { DEFAULT, layout, build };
});

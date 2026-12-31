"use strict";
// Jury Run! 길의 모양(높낮이)을 화면에 그리는 장치. 계획서 4.14절 "맵의 특성" 순서 1.
// 규칙 코어는 한 줄(거리 s)로만 달린다. 길이 내려가거나 올라가는 모양은 화면에서만 만든다:
// 모든 재질의 꼭짓점 셰이더가 "그 자리의 길 높이 - 내가 있는 자리의 길 높이"만큼 위아래로 옮긴다.
// 그래서 내 토끼와 카메라는 늘 같은 자리에 있고, 앞의 내리막은 아래로 꺼져 보인다. 판정에는 아무 영향이 없다.
// 높이는 코스의 지형 구간(course.terrain, core/dash.js)에서 나온다: 구간마다 drop(m)만큼 부드럽게 내려간다. lift(m)가 있으면 구간의 뒤 28%에서 그만큼 다시 휘어 올라가고(스키점프 도약대. 끝이 가장 가파르다), 그 뒤 30m 는 내려앉는 비탈이다.
// three.js 를 실은 뒤에 실어야 한다. 재질에 따로 손대지 않아도 되게 Material 의 기본 onBeforeCompile 을 바꾼다
// (경기 밖 화면의 재질에도 같은 코드가 들어가지만 구간이 비어 있으면 높이가 0 이라 그대로 그려진다).
// 브라우저 전역 DashBend.
(function (root) {
  const THREE = root.THREE;
  if (!THREE) return;
  const MAX = 4;   // 한 코스의 지형 구간 수 상한(셰이더 배열 크기)
  const zones = Array.from({ length: MAX }, () => new THREE.Vector4(0, 0, 0, 0));
  const curves = Array.from({ length: MAX }, () => new THREE.Vector4(0, 0, 0, 0));
  const shared = { uBendS: { value: 0 }, uBendZ: { value: zones }, uBendC: { value: curves } };
  let turns = [];
  let list = [];

  const DECLARE = [
    "uniform float uBendS;",
    "uniform vec4 uBendZ[" + MAX + "];",
    "const float RAMP_AT = 0.72;",
    "const float LAND = 30.0;",
    "uniform vec4 uBendC[" + MAX + "];",
    "float bendX(float s) {",
    "  float x = 0.0;",
    "  for (int i = 0; i < " + MAX + "; i++) {",
    "    vec4 z = uBendC[i];",
    "    float k = clamp((s - z.x) / max(z.y - z.x, 0.001), 0.0, 1.0);",
    "    x += z.z * k * k * (3.0 - 2.0 * k);",
    "  }",
    "  return x;",
    "}",
    "float bendH(float s) {",
    "  float h = 0.0;",
    "  for (int i = 0; i < " + MAX + "; i++) {",
    "    vec4 z = uBendZ[i];",
    "    float k = clamp((s - z.x) / max(z.y - z.x, 0.001), 0.0, 1.0);",
    "    float a = z.w > 0.0 ? RAMP_AT : 1.0;",
    "    float kd = clamp(k / a, 0.0, 1.0);",
    "    float ku = clamp((k - a) / max(1.0 - a, 0.001), 0.0, 1.0);",
    "    float kl = z.w > 0.0 ? clamp((s - z.y) / LAND, 0.0, 1.0) : 0.0;",
    "    h += z.w * ku * ku - z.z * kd * kd * (3.0 - 2.0 * kd) - (z.w + 3.0) * kl * kl * (3.0 - 2.0 * kl);",
    "  }",
    "  return h;",
    "}"
  ].join("\n");
  const PROJECT = [
    "vec4 mvPosition = vec4( transformed, 1.0 );",
    "#ifdef USE_BATCHING",
    "  mvPosition = batchingMatrix * mvPosition;",
    "#endif",
    "#ifdef USE_INSTANCING",
    "  mvPosition = instanceMatrix * mvPosition;",
    "#endif",
    "vec4 bendW = modelMatrix * mvPosition;",
    "bendW.y += bendH(-bendW.z) - bendH(uBendS);",
    "bendW.x += bendX(-bendW.z) - bendX(uBendS);",
    "mvPosition = viewMatrix * bendW;",
    "gl_Position = projectionMatrix * mvPosition;"
  ].join("\n");

  THREE.Material.prototype.onBeforeCompile = function (shader) {
    if (shader.vertexShader.indexOf("#include <project_vertex>") < 0) return;
    shader.uniforms.uBendS = shared.uBendS;
    shader.uniforms.uBendZ = shared.uBendZ;
    shader.uniforms.uBendC = shared.uBendC;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\n" + DECLARE)
      .replace("#include <project_vertex>", PROJECT);
  };

  // 길의 높이(m). 셰이더의 bendH 와 같은 식이다.
  function height(s) {
    let h = 0;
    for (const z of list) {
      const k = Math.min(1, Math.max(0, (s - z.s) / Math.max(z.end - z.s, 0.001)));
      const a = z.lift > 0 ? 0.72 : 1;
      const kd = Math.min(1, Math.max(0, k / a)), ku = Math.min(1, Math.max(0, (k - a) / Math.max(1 - a, 0.001)));
      const kl = z.lift > 0 ? Math.min(1, Math.max(0, (s - z.end) / 30)) : 0;
      h += z.lift * ku * ku - z.drop * kd * kd * (3 - 2 * kd) - (z.lift + 3) * kl * kl * (3 - 2 * kl);
    }
    return h;
  }

  function side(s) {
    let x = 0;
    for (const z of turns) { const k = Math.min(1, Math.max(0, (s - z.s) / Math.max(z.end - z.s, 0.001))); x += z.dir * z.bend * k * k * (3 - 2 * k); }
    return x;
  }

  root.DashBend = {
    // 코스의 지형 구간을 건다. 없으면(null) 평평하다.
    set(terrain) {
      list = (terrain || []).filter(z => z.drop).slice(0, MAX);
      // 굽잇길(curve): 구간을 지나는 동안 길이 굽은 쪽으로 bend(m)만큼 옮겨 간다. 내 자리가 기준이라 앞쪽 길이 옆으로 휘어 보인다
      turns = (terrain || []).filter(z => z.type === "curve").slice(0, MAX);
      curves.forEach((v, i) => { const z = turns[i]; if (z) v.set(z.s, z.end, z.dir * z.bend, 0); else v.set(0, 0, 0, 0); });
      zones.forEach((v, i) => { const z = list[i]; if (z) v.set(z.s, z.end, z.drop, z.lift || 0); else v.set(0, 0, 0, 0); });
      shared.uBendS.value = 0;
    },
    // 기준이 되는 자리(내 토끼의 s)를 옮긴다. 프레임마다 부른다.
    at(s) { shared.uBendS.value = s; },
    // s 자리의 것이 화면에서 위아래로 얼마나 옮겨 그려지는가(m). 이름표처럼 셰이더 밖에서 자리를 계산할 때 쓴다.
    offset(s) { return list.length ? height(s) - height(shared.uBendS.value) : 0; },
    // s 자리의 것이 화면에서 옆으로 얼마나 옮겨 그려지는가(m)
    offsetX(s) { return turns.length ? side(s) - side(shared.uBendS.value) : 0; },
    height
  };
})(typeof globalThis !== "undefined" ? globalThis : this);

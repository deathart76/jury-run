"use strict";
// 레이스 트랙(dash/track.js)과 맵(dash/maps.js) 검사. 화면 없이 조각 목록을 보고, 앞쪽 시드 20개는 three.js 로 실제로 만들어 본다.
// 실행: node tools/check-track.cjs [시드 수=200] [시작 시드=1]
const Core = require("../core/dash.js");
const Track = require("../dash/track.js");
require("../dash/props.js");   // 12단계 맵의 소품을 PREFABS 에 더한다
const Maps = require("../dash/maps.js");
const THREE = require("../vendor/three.min.js");
const { RULES, SHAPES } = Core;

const seeds = Number(process.argv[2] || 200);
const first = Number(process.argv[3] || 1);
let pass = 0, fail = 0;
const wallChecks = [];
const ghostUse = [];
const failed = [];
function ok(name, cond, detail) {
  if (cond) { pass++; return; }
  fail++;
  if (failed.length < 30) failed.push(name + (detail ? " — " + detail : ""));
}
const near = (a, b, e) => Math.abs(a - b) <= (e || 1e-6);

// 토끼가 지나는 자리의 반폭(판정 폭의 절반)에 여유를 더한 값
const CORRIDOR = RULES.laneWidth * 0.25 / 2 + 0.1;
// 가장 높이 뜬 토끼의 머리 높이(트램펄린 꼭대기 3.63 + 몸 높이)
const HEAD_MAX = 3.63 + RULES.bodyHeight;
const HEX = /^#[0-9a-f]{6}$/i;

// ───────── 맵 정의 ─────────
ok("맵이 하나 이상 있다", Maps.list.length >= 1);
ok("기본 맵을 찾을 수 있다", !!Maps.get(Maps.DEFAULT));
ok("없는 맵은 null", Maps.get("없는-맵") === null);
for (const map of Maps.list) {
  const z = map.zones;
  ok(map.id + ": 구역이 0에서 시작한다", z[0].from === 0);
  ok(map.id + ": 구역이 코스 끝까지 덮는다", z[z.length - 1].to >= RULES.length);
  ok(map.id + ": 구역이 빈틈없이 이어진다", z.every((x, i) => i === 0 || x.from === z[i - 1].to));
  ok(map.id + ": 구역 경계가 규칙 구간 경계와 같다", Core.SECTIONS.every((sec, i) => z[i] && z[i].from === sec.from && z[i].to === sec.to));
  ok(map.id + ": 구역 색이 올바른 색 값이다", z.every(x => HEX.test(x.sky) && HEX.test(x.curb) && x.road.length === 2 && x.road.every(c => HEX.test(c))));
  ok(map.id + ": 구역의 두 바닥 색이 서로 다르다", z.every(x => x.road[0] !== x.road[1]));
  ok(map.id + ": 배경 소품이 모두 등록돼 있다", z.every(x => x.scenery.every(r => typeof Track.PREFABS[r.prefab] === "function")) && typeof Track.PREFABS[map.finish.prefab] === "function");
  // 톤(9단계). 알아보는 힘은 몸 색이 아니라 윤곽선(먹)에서 낸다. 그래서 기준이 둘이다(WCAG 대비비, 모든 구역의 길 색에 대해):
  //   먹(윤곽선·무늬) 4.5:1 이상, 몸(넓은 면)·위험 표시·접지 그림자 2.2:1 이상.
  // 몸은 검정·회색이 아니다(채도 40% 이상, HSL 밝기 40~66. 초록·청록·황토는 같은 밝기에서 눈에 더 밝아 40까지 내려간다).
  // 이전 기준(채움색 하나로 3:1)은 흰 길 위에서 어두운 색만 남겨 오브젝트가 맵의 톤과 따로 놀게 했다.
  {
    const lum = hex => { const n = parseInt(hex.slice(1), 16); const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(n >> 16 & 255) + 0.7152 * f(n >> 8 & 255) + 0.0722 * f(n & 255); };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const hsl = hex => { const n = parseInt(hex.slice(1), 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255, hi = Math.max(r, g, b), lo = Math.min(r, g, b), l = (hi + lo) / 2; return { l: l * 100, s: hi === lo ? 0 : (hi - lo) / (1 - Math.abs(2 * l - 1)) * 100 }; };
    const tone = map.tone, P = Track.paint(tone);
    const body = Object.keys(tone.body).map(k => ["body." + k, tone.body[k]]);
    const colors = [];
    const walk = (v, path) => { if (typeof v === "string") colors.push([path, v]); else if (Array.isArray(v)) v.forEach((x, i) => walk(x, path + "[" + i + "]")); else for (const k of Object.keys(v)) walk(v[k], path + "." + k); };
    walk(P, "paint");
    ok(map.id + ": 톤과 역할별 색이 모두 올바른 색 값이다", [tone.ink, tone.light, tone.shade, tone.warn].concat(body.map(x => x[1])).every(c => HEX.test(c)) && colors.length > 40 && colors.every(([, c]) => HEX.test(c)));
    const roads = z.flatMap(x => x.road);
    const worst = c => Math.min(...roads.map(r => ratio(c, r)));
    const weak = body.concat([["warn", tone.warn], ["shade", tone.shade]]).map(([path, c]) => [path, c, worst(c)]).filter(x => x[2] < 2.2);
    ok(map.id + ": 먹(윤곽선)이 모든 길 색과 대비 4.5:1 이상이다", worst(tone.ink) >= 4.5, tone.ink + " " + worst(tone.ink).toFixed(2));
    ok(map.id + ": 몸·위험 표시·접지 그림자가 모든 길 색과 대비 2.2:1 이상이다", weak.length === 0, weak.map(x => x[0] + " " + x[1] + " " + x[2].toFixed(2)).join(", "));
    const dull = body.map(([path, c]) => [path, c, hsl(c)]).filter(x => x[2].l < 40 || x[2].l > 66 || x[2].s < 40);
    ok(map.id + ": 몸 색이 맵의 톤 안이다(밝기 40~66, 채도 40% 이상) 그리고 먹은 검정·회색이 아니다(채도 15% 이상)", dull.length === 0 && hsl(tone.ink).s >= 15, dull.map(x => x[0] + " " + x[1] + " L" + x[2].l.toFixed(0) + " S" + x[2].s.toFixed(0)).join(", "));
    // 안개를 반영한 대비. 안개 깊이는 smoothstep 으로 계수가 되고(three r160), 추적 카메라 기준 플레이어 앞 d m 의 안개 깊이는 0.99·d + 6.65 m 다.
    // 안개 색을 어느 색 공간에서 섞는지는 렌더러 설정에 달려 있어(선형/sRGB) 두 방식을 모두 계산하고 나쁜 쪽을 쓴다.
    // 최고 속도로 달릴 때 2.5초 앞은 윤곽선이 가늘어 잘 안 보이는 거리다. 거기서도 몸이 길과 2:1, 먹이 4:1 이상이어야 한다.
    {
      const toLin = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      const toSrgb = c => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
      const rgb = hex => { const n = parseInt(hex.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => v / 255); }; // sRGB 0~1
      const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
      const luma = v => { const l = v.map(x => toLin(x * 255)); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; }; // v 는 sRGB 0~1
      const ratioOf = (u, w) => { const x = luma(u), y = luma(w); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const fogged = (c1, c2, sky, d) => {
        const k = smooth(map.fog.near, map.fog.far, 0.99 * d + 6.65), f = rgb(sky);
        const inSrgb = v => v.map((x, i) => x + (f[i] - x) * k);                                   // sRGB 값끼리 섞는다
        const inLinear = v => v.map((x, i) => toSrgb(toLin(x * 255) + (toLin(f[i] * 255) - toLin(x * 255)) * k)); // 선형 값끼리 섞고 sRGB 로 되돌린다
        return Math.min(ratioOf(inSrgb(rgb(c1)), inSrgb(rgb(c2))), ratioOf(inLinear(rgb(c1)), inLinear(rgb(c2))));
      };
      const lead = RULES.maxSpeed * 2.5;
      const weakFog = [];
      for (const zone of z) {
        for (const [path, c, need] of body.map(x => x.concat(2)).concat([["ink", tone.ink, 4]])) {
          const worstFog = Math.min(...zone.road.map(r => fogged(c, r, zone.sky, lead)));
          if (worstFog < need) weakFog.push(path + " " + c + " " + worstFog.toFixed(2));
        }
      }
      ok(map.id + ": 안개를 반영해도(선형·sRGB 중 나쁜 쪽) 최고 속도 2.5초 앞(" + lead + "m)에서 몸이 길과 2:1, 먹이 4:1 이상이다", weakFog.length === 0, weakFog.slice(0, 4).join(", "));
    }
    // 넘는 방법이 다른 울타리(아무 점프)와 창틀 아래 턱(짧은 점프만)은 색 계열이 달라야 한다.
    ok(map.id + ": 울타리와 창틀의 색이 서로 다르다", P.hurdle.wafer.concat(P.hurdle.cream).every(c => ![P.window.sill, P.window.ledge].concat(P.window.bar).includes(c)));
  }
  ok(map.id + ": 안개 끝이 그릴 거리 안이다", map.fog.near < map.fog.far && map.fog.far <= 100);
}

// ───────── 솟는 사탕 말뚝의 시각 ─────────
{
  const { period, block } = SHAPES.spinner;
  let always = true, hiddenWhileBlocked = false, downSome = 0, monotone = true;
  for (const phase of [0, 1, 17, 48, period - 1]) {
    for (let t = 0; t < period * 3; t++) {
      const blocking = (t + phase) % period < block;      // core/dash.js 의 판정식과 같다
      const up = Track.spinnerRaise(t, phase);
      if (blocking && up !== 1) always = false;
      if (blocking && up < 1) hiddenWhileBlocked = true;
      if (up === 0) downSome++;
      if (up < 0 || up > 1) monotone = false;
    }
  }
  ok("말뚝: 규칙이 막는 동안에는 끝까지 올라와 있다", always && !hiddenWhileBlocked);
  ok("말뚝: 올라온 정도가 0~1 사이다", monotone);
  ok("말뚝: 완전히 내려가 있는 시간이 있다", downSome > 0);
  const freeTicks = period - block;
  ok("말뚝: 완전히 내려간 시간이 0.4초 이상이다", (freeTicks - 2 * Track.SPIN_MOVE) / RULES.hz >= 0.4, String(freeTicks - 2 * Track.SPIN_MOVE));
  ok("말뚝: 음수 틱에서도 값이 나온다", Track.spinnerRaise(-5, 3) >= 0);
}

// ───────── 하늘색 ─────────
{
  const map = Maps.get(Maps.DEFAULT);
  const out = [0, 0, 0];
  let smooth = true, prev = null, inRange = true;
  for (let s = -10; s <= RULES.length + 40; s += 0.5) {
    const c = Track.skyAt(map, s, out).slice();
    if (c.some(v => !(v >= 0 && v <= 1))) inRange = false;
    if (prev && c.some((v, i) => Math.abs(v - prev[i]) > 0.02)) smooth = false;
    prev = c;
  }
  ok("하늘색: 값이 0~1 사이다", inRange);
  ok("하늘색: 구역 경계에서 튀지 않는다", smooth);
  ok("하늘색: 같은 배열을 돌려준다", Track.skyAt(map, 5, out) === out);
}

// ───────── 조각 목록 (시드별) ─────────
const map = Maps.get(Maps.DEFAULT);
let maxParts = 0, maxChunk = 0, sumParts = 0, typesSeen = new Set();
for (let seed = first; seed < first + seeds; seed++) {
  const course = Core.generateCourse(seed, map.course);
  const plan = Track.layout(course, map);
  const tag = "시드 " + seed + ": ";
  maxParts = Math.max(maxParts, plan.parts.length);
  sumParts += plan.parts.length;

  // 값이 모두 올바른 수와 색인가
  ok(tag + "조각 값이 모두 유한하고 크기가 양수다", plan.parts.every(p => [p.s, p.x, p.y, p.w, p.h, p.l].every(Number.isFinite) && p.w > 0 && p.h > 0 && p.l > 0));
  ok(tag + "조각 색이 모두 올바르다", plan.parts.every(p => HEX.test(p.c)));
  ok(tag + "조각 도형이 여섯 가지 중 하나다", plan.parts.every(p => ["box", "ball", "cyl", "cone", "dome", "arc"].includes(p.k)));

  // 길: 레인마다 구덩이를 뺀 전 구간을 빈틈·겹침 없이 덮는다
  const pits = course.obstacles.filter(o => o.type === "pit");
  let floorOk = true, floorDetail = "";
  for (let lane = 0; lane < RULES.lanes && floorOk; lane++) {
    const tiles = plan.parts.filter(p => p.g === "floor" && p.lane === lane).map(p => [p.s - p.l / 2, p.s + p.l / 2, p]).sort((a, b) => a[0] - b[0]);
    let cursor = plan.start;
    let pi = 0;
    const lanePits = pits.slice().sort((a, b) => a.s - b.s);
    for (const [a, b, p] of tiles) {
      if (pi < lanePits.length && near(cursor, lanePits[pi].s)) { cursor = lanePits[pi].end; pi++; }
      if (!near(a, cursor)) { floorOk = false; floorDetail = "레인 " + lane + " 빈틈 또는 겹침 " + cursor + "→" + a; break; }
      if (!near(p.y + p.h / 2, 0) || !near(p.x, Track.laneX(lane)) || !near(p.w, RULES.laneWidth)) { floorOk = false; floorDetail = "타일 위치"; break; }
      cursor = b;
    }
    if (floorOk && (pi !== lanePits.length || !near(cursor, plan.end))) { floorOk = false; floorDetail = "끝 " + cursor + " 구덩이 " + pi + "/" + lanePits.length; }
  }
  ok(tag + "길이 구덩이를 뺀 전 구간을 정확히 덮는다", floorOk, floorDetail);
  ok(tag + "구덩이 위에는 길 타일이 없다", plan.parts.filter(p => p.g === "floor").every(p => pits.every(o => p.s + p.l / 2 <= o.s + 1e-6 || p.s - p.l / 2 >= o.end - 1e-6)));
  ok(tag + "구덩이마다 앞뒤 테두리가 있다", pits.every(o => plan.parts.filter(p => p.g === "mark" && p.o === o.id).length === 2));

  // 장애물: 레인마다 보이는 부피 = 판정 부피
  let solidOk = true, solidDetail = "";
  for (const o of course.obstacles) {
    typesSeen.add(o.type);
    if (o.type === "pit") continue;
    for (let lane = 0; lane < RULES.lanes; lane++) {
      const x = Track.laneX(lane);
      if (o.type === "spinner") {
        const sp = plan.spinners.filter(q => q.o === o.id && q.lane === lane);
        if (sp.length !== 1 || !near(sp[0].s0, o.s) || !near(sp[0].s1, o.end) || !near(sp[0].h0, o.h0) || !near(sp[0].h1, o.h1) || sp[0].phase !== o.phase || !near(sp[0].x, x)) { solidOk = false; solidDetail = "말뚝 " + o.id; }
        continue;
      }
      if (o.type === "ring") {
        // 고리: 살 두 개의 높이가 판정과 같고, 토끼가 지나는 자리를 다 덮고, 레인을 벗어나지 않는다
        const g = plan.rings.filter(q => q.o === o.id && q.lane === lane);
        if (g.length !== 1 || !near(g[0].s0, o.s) || !near(g[0].s1, o.end) || !near(g[0].h0, o.h0) || !near(g[0].h1, o.h1) || !near(g[0].u0, o.u0) || !near(g[0].u1, o.u1)
          || !near(g[0].x, x) || g[0].w / 2 < CORRIDOR || g[0].w / 2 + 0.08 > RULES.laneWidth / 2 || g[0].w / 2 < CORRIDOR + 0.05) { solidOk = false; solidDetail = "고리 " + o.id; }
        continue;
      }
      const group = o.type === "tramp" ? "pad" : "solid";
      if (o.u1 !== undefined) {
        // 창틀의 위 가로대: 보이는 부피 = 판정 부피(u0~u1)
        const up = plan.parts.filter(p => p.g === "solid" && p.o === o.id && p.lane === lane && p.upper);
        const uy0 = Math.min(...up.map(p => p.y - p.h / 2)), uy1 = Math.max(...up.map(p => p.y + p.h / 2));
        const ux0 = Math.min(...up.map(p => p.x - p.w / 2)), ux1 = Math.max(...up.map(p => p.x + p.w / 2));
        if (!up.length || !near(uy0, o.u0) || !near(uy1, o.u1) || ux0 > x - CORRIDOR || ux1 < x + CORRIDOR
          || up.some(p => !near(p.s - p.l / 2, o.s) || !near(p.s + p.l / 2, o.end))) { solidOk = false; solidDetail = "창틀 가로대 " + o.id; }
      }
      const list = plan.parts.filter(p => p.g === group && p.o === o.id && p.lane === lane && !p.upper);
      if (!list.length) { solidOk = false; solidDetail = o.type + " " + o.id + " 레인 " + lane + " 없음"; continue; }
      const s0 = Math.min(...list.map(p => p.s - p.l / 2)), s1 = Math.max(...list.map(p => p.s + p.l / 2));
      const y0 = Math.min(...list.map(p => p.y - p.h / 2)), y1 = Math.max(...list.map(p => p.y + p.h / 2));
      const x0 = Math.min(...list.map(p => p.x - p.w / 2)), x1 = Math.max(...list.map(p => p.x + p.w / 2));
      if (!near(s0, o.s) || !near(s1, o.end)) { solidOk = false; solidDetail = o.type + " 앞뒤 길이 " + s0 + "~" + s1; }
      if (o.type === "tramp") {
        if (!near(y0, 0) || y1 > 0.2) { solidOk = false; solidDetail = "트램펄린 높이 " + y1; }
        // R44 T4 P2: 밟는 자리 표식(셰브론 6줄)은 판 위(밟는 자리 안)에 있어야 한다. 판 앞 바닥에 두면 거기서 눌러 4/4 실패한다.
        const chev = plan.parts.filter(p => p.o === o.id && p.lane === lane && p.g === "trim" && p.h <= 0.031 && p.w >= 0.6 && p.y > 0.10 && p.y < 0.23);   // R45 D4: 줄무늬는 돔 곡면 높이 + 0.012 m 에 놓인다(밑면 y 는 0.11~0.21 m 범위)
        const before = plan.parts.filter(p => p.o === o.id && p.lane === lane && p.g === "mark" && p.w > 0.5 && p.l <= 0.21 && p.s < o.s);   // 예전 바닥 화살표 막대(길이 0.2m)
        if (chev.length !== 6 || chev.some(p => { const th = Math.abs(p.ry || 0), half = (p.w / 2) * Math.abs(Math.sin(th)) + (p.l / 2) * Math.abs(Math.cos(th)); return p.s - half < o.s || p.s + half > o.end; }) || before.length) { solidOk = false; solidDetail = "푸딩 표식 " + chev.length + "줄 / 판 앞 바닥 표식 " + before.length; }
      } else {
        if (!near(y0, o.h0) || !near(y1, o.h1)) { solidOk = false; solidDetail = o.type + " 높이 " + y0 + "~" + y1; }
        // 층 사이에 빈틈이 없는지: 부피 합 = 테두리 상자 부피(같은 폭·길이의 층을 쌓거나 같은 높이의 줄무늬를 나란히 둔 경우)
        const sum = list.reduce((a, p) => a + p.w * p.h * p.l, 0);
        if (!near(sum, (x1 - x0) * (y1 - y0) * (s1 - s0), 1e-6)) { solidOk = false; solidDetail = o.type + " 부피 합"; }
      }
      // 레인 안에 있고, 토끼가 지나는 자리를 모두 막는다
      if (x0 < x - RULES.laneWidth / 2 - 1e-6 || x1 > x + RULES.laneWidth / 2 + 1e-6 || x0 > x - CORRIDOR || x1 < x + CORRIDOR) { solidOk = false; solidDetail = o.type + " 폭 " + x0 + "~" + x1; }
    }
  }
  ok(tag + "장애물의 보이는 부피가 판정 부피와 같다", solidOk, solidDetail);
  ok(tag + "말뚝 수가 회전 막대 × 레인 수다", plan.spinners.length === course.obstacles.filter(o => o.type === "spinner").length * RULES.lanes);

  // 꾸밈·배경이 토끼가 지나는 자리를 가리지 않는다.
  // 장애물에 붙은 장식(trim)과 윤곽선(rim)은 토끼 자리 안에 있어도 되지만, 막는 부피보다 5cm 넘게 나가면 안 된다(판정보다 크게 보이면 안 된다).
  // 바닥 높이(2cm 이하)의 것과 머리 위의 것은 어디에 있어도 된다.
  const byId = new Map(course.obstacles.map(o => [o.id, o]));
  const blocks = o => !o || o.type === "pit" ? [] : o.type === "tramp" ? [[0, 0.2]] : o.u1 !== undefined ? [[o.h0, o.h1], [o.u0, o.u1]] : [[o.h0, o.h1]];
  let clearOk = true, clearDetail = "";
  for (const p of plan.parts) {
    if (p.g === "floor" || p.g === "solid" || p.g === "pad") continue;
    const y0 = p.y - p.h / 2, y1 = p.y + p.h / 2;
    const x0 = p.x - p.w / 2, x1 = p.x + p.w / 2;
    if (p.g === "scenery") {
      // 배경은 길 밖(가장자리 턱 바깥)에만 놓인다. 결승선 뒤의 소품은 길이 끝난 뒤에 있으면 된다
      const outside = x0 >= plan.half + 0.3 - 1e-6 || x1 <= -plan.half - 0.3 + 1e-6;
      const behind = p.s - p.l / 2 >= plan.end;
      const under = y1 <= -0.1;      // 길 밑에 붙은 구름 솜
      if (!outside && !behind && !under) { clearOk = false; clearDetail = "배경이 길 안에 있음 s=" + p.s.toFixed(1) + " x=" + p.x.toFixed(2); }
      continue;
    }
    if (p.g === "curb") { if (Math.abs(p.x) - p.w / 2 < plan.half - 1e-6) { clearOk = false; clearDetail = "턱이 길 안"; } if (p.l > 4 + 1e-6) { clearOk = false; clearDetail = "턱 한 조각이 4m 를 넘음(곡선에서 현이 된다) l=" + p.l.toFixed(2); } continue; }
    if (p.g === "mark") { if (y1 > 0.02 || y0 < -1e-9) { clearOk = false; clearDetail = "바닥 표시 높이 " + y1; } continue; }
    if ((p.g === "trim" || p.g === "rim") && y1 <= 0.02) continue;
    // 장식·윤곽선은 그 장애물의 막는 부피에서 5cm 안, 그 밖의 꾸밈(deco, gate)은 토끼 자리 밖이거나 머리 위여야 한다
    const o = byId.get(p.o);
    const hug = (p.g === "trim" || p.g === "rim") && o && p.s - p.l / 2 >= o.s - 0.05 - 1e-6 && p.s + p.l / 2 <= o.end + 0.05 + 1e-6
      && blocks(o).some(([a, b]) => y0 >= a - 0.05 - 1e-6 && y1 <= b + 0.05 + 1e-6);
    if (hug) continue;
    for (let lane = 0; lane < RULES.lanes; lane++) {
      const x = Track.laneX(lane);
      const overlaps = x0 < x + CORRIDOR && x1 > x - CORRIDOR;
      if (overlaps && y0 < HEAD_MAX + 0.3) { clearOk = false; clearDetail = p.g + " 가 레인 " + lane + " 을 가림 y0=" + y0; }
    }
  }
  ok(tag + "꾸밈과 배경이 토끼가 지나는 자리를 가리지 않는다", clearOk, clearDetail);
  ok(tag + "비치는 장애물은 가로대·창틀뿐이다(벽·고리는 항상 실물)", (plan.ghostable || []).every(g => g.type === "arch" || g.type === "window") && (plan.ghostable || []).length === course.obstacles.filter(o => o.type === "arch" || o.type === "window").length);

  // 풍선 줄
  ok(tag + "풍선이 줄마다 레인 수만큼 레인 한가운데에 있다", plan.balloons.length === course.itemRows.length * RULES.lanes
    && plan.balloons.every(b => near(b.x, Track.laneX(b.lane)) && b.s === course.itemRows[b.row]));

  // 문
  const gateS = new Set(plan.parts.filter(p => p.g === "gate").map(p => p.s));
  ok(tag + "출발선과 결승선에 문이 있다", gateS.has(0) && gateS.has(course.length) && gateS.size === 2);

  // 그리기 부담
  const perChunk = new Map();
  for (const p of plan.parts) {
    const i = Math.floor((p.s - plan.start) / plan.chunk);
    perChunk.set(i, (perChunk.get(i) || 0) + 1);
  }
  maxChunk = Math.max(maxChunk, ...perChunk.values());
  // 9단계에서 윤곽선·장식·접지 그림자 조각이 더해져 한도를 6,000 → 7,000 으로 올렸다(실측 최대 6,299). 조각은 묶음으로 그려서 그리기 호출은 조각 수가 아니라 도형 종류 수에 달려 있다
  ok(tag + "조각 수가 7,000개 이하다", plan.parts.length <= 7000, String(plan.parts.length));

  // 같은 시드면 같은 결과
  if (seed < first + 5) {
    const again = Track.layout(Core.generateCourse(seed, map.course), map);
    ok(tag + "같은 시드로 다시 만들면 같다", JSON.stringify(again) === JSON.stringify(plan));
  }

  // 실제로 만들어 그려 본다(화면 없이). 조각 목록이 맞아도 build·update·dispose 에서 터지면 화면이 안 나온다.
  if (seed < first + 20) {
    let error = null, bad = 0, meshes = 0, sameCount = false, placed = null;
    try {
      const built = Track.build(THREE, plan, map);
      // 만든 직후, 계획의 모든 부품이 같은 월드 위치·크기의 인스턴스로 있고, 계획 밖의 인스턴스는 없는가.
      // 라운드 14 T4: plan 과 course 만 비교하면 build 가 부품을 통째로 옮겨도 모른다. 라운드 15 T6: 인스턴스 행렬은 부모(group) 변환을 뺀 로컬 값이라 group.position 을 옮겨도 그대로였다.
      // 그래서 group 의 월드 행렬을 갱신하고 (group 월드 행렬 × 인스턴스 행렬) 에서 위치(x, y, z)와 열 길이(= 크기)를 읽어 (x, y, -s, w, h, l) 과 맞춘다. 행렬은 32비트라 1e-3 안이면 같은 것으로 본다.
      // 움직이는 것(말뚝·풍선, DynamicDrawUsage)은 빼고, 남은 인스턴스(계획 밖)도 센다. 같은 값이 여러 개일 수 있어 한 번 맞춘 인스턴스는 다시 쓰지 않는다. z(앞뒤)를 0.1m 칸으로 나눠 이웃 칸까지 찾는다.
      {
        built.group.updateMatrixWorld(true);
        const cells = new Map(), world = new THREE.Matrix4(), instance = new THREE.Matrix4();
        let staticCount = 0;
        built.group.traverse(m => {
          if (!m.isInstancedMesh || m.instanceMatrix.usage === THREE.DynamicDrawUsage) return;
          for (let i = 0; i < m.count; i++) {
            m.getMatrixAt(i, instance);
            world.multiplyMatrices(m.matrixWorld, instance);
            const a = world.elements, len = c => Math.hypot(a[c * 4], a[c * 4 + 1], a[c * 4 + 2]);
            const v = [a[12], a[13], a[14], len(0), len(1), len(2)], cell = Math.round(v[2] * 10);
            if (!cells.has(cell)) cells.set(cell, []);
            cells.get(cell).push(v); staticCount++;
          }
        });
        let missing = 0, first = null;
        for (const q of plan.parts) {
          const want = [q.x, q.y, -q.s, q.w, q.h, q.l], cell = Math.round(want[2] * 10);
          let hit = false;
          for (const c of [cell, cell - 1, cell + 1]) {
            const list = cells.get(c);
            if (!list) continue;
            const at = list.findIndex(v => v.every((x, j) => Math.abs(x - want[j]) <= 1e-3));
            if (at >= 0) { list.splice(at, 1); hit = true; break; }
          }
          if (!hit) { missing++; first = first || { part: q.k + "@" + q.s, want: want.map(v => Math.round(v * 1e4) / 1e4) }; }
        }
        let extra = 0;
        for (const list of cells.values()) extra += list.length;
        placed = { missing, extra, parts: plan.parts.length, staticInstances: staticCount, first };
      }
      const lanes = RULES.lanes;
      const ringId = (plan.rings[0] || {}).o;
      for (let s = plan.start; s <= plan.end; s += 13) {
        built.update({ s, tick: Math.round(s * 7), time: s / 9, rows: new Array(lanes).fill(Math.floor(s / 60)), broke: new Array(lanes).fill(ringId === undefined ? [] : [ringId]) });
      }
      built.update({ s: 0, tick: 0, time: 0, rows: null, broke: null });
      // 시야 가림 반투명(라운드 36): 켜고 7m 간격으로 훑어 오류 없이 돌고, 쓰는 반투명 조각이 풀 크기를 넘지 않는지 센다
      {
        let most = 0;
        for (let s = plan.start; s <= plan.end; s += 7) {
          built.update({ s, tick: Math.round(s * 7), time: s / 9, ghost: true, rows: null, broke: null });
          built.group.traverse(m => {
            if (!m.isInstancedMesh || !m.material.transparent || m.material.opacity !== 0.28) return;
            let n = 0;
            for (let i = 0; i < m.count; i++) if (m.instanceMatrix.array[i * 16] !== 0) n++;
            most = Math.max(most, n);
          });
        }
        built.update({ s: 0, tick: 0, time: 0, ghost: false, rows: null, broke: null });
        ghostUse.push(most);
      }
      // 벽: 부딪힌 레인의 벽돌만 사라지고, 다시 시작하면(broke 없음) 되살아난다.
      const wallId = (course.obstacles.find(o => o.type === "wall") || {}).id;
      if (wallId !== undefined) {
        const zeros = () => { let n = 0; built.group.traverse(m => { if (!m.isInstancedMesh) return; const a = m.instanceMatrix.array; for (let i = 0; i < m.count; i++) if (a[i * 16] === 0 && a[i * 16 + 5] === 0 && a[i * 16 + 10] === 0) n++; }); return n; };
        const before = zeros();
        const broke = new Array(lanes).fill(null).map((_, lane) => lane === 2 ? [wallId] : []);
        built.update({ s: 0, tick: 0, time: 0, rows: null, broke });
        const hiddenNow = zeros() - before;
        built.update({ s: 0, tick: 0, time: 0, rows: null, broke: null });
        const pieces = plan.parts.filter(p => p.brk && p.o === wallId && p.lane === 2);      // 벽돌 10개와 거기 딸린 윤곽선·장식·그림자
        wallChecks.push(pieces.filter(p => p.g === "solid").length === 10 && hiddenNow === pieces.length && zeros() === before && built.stats.walls === course.obstacles.filter(o => o.type === "wall").length * lanes);
      }
      built.group.traverse(m => {
        if (!m.isMesh) return;
        meshes++;
        const list = [m.matrixWorld.elements];
        if (m.instanceMatrix) list.push(m.instanceMatrix.array);
        for (const a of list) for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) { bad++; break; }
      });
      sameCount = placed !== null && placed.staticInstances === plan.parts.length;   // 만들어진 인스턴스를 직접 센다(built.stats.parts 는 plan.parts.length 를 그대로 옮긴 값이라 항상 같다)
      built.dispose();
    } catch (e) { error = e; }
    ok(tag + "트랙을 만들고 움직이고 치우는 동안 오류가 없다", !error, error && error.message);
    ok(tag + "그릴 것이 있고 좌표가 모두 유한하다", !error && meshes > 0 && bad === 0, meshes + "개 중 " + bad);
    ok(tag + "만든 조각 수가 계획과 같다", sameCount);
    ok(tag + "만든 부품의 월드 위치·크기가 계획과 같고 계획 밖의 부품이 없다", !error && placed !== null && placed.missing === 0 && placed.extra === 0, JSON.stringify(placed));
  }
}
// 차선 x 좌표: 트랙은 Track.laneX, 코어는 자기 식으로 따로 계산한다(라운드 15 T2·T4·T6·T7: 둘을 비교하는 검사가 없어 laneX 에 +0.4 를 넣어도 초록이었다).
{
  const race = Core.createRace({ seed: 1, players: [1, 2, 3, 4, 5, 6, 7, 8].map(i => ({ id: "p" + i })), course: Core.generateCourse(1), hazards: false });
  const players = race.snapshot().players;
  const worst = Math.max(...players.map(p => Math.abs(p.x - Track.laneX(p.lane))));
  ok("코어의 차선 x 좌표가 Track.laneX 와 같다(차선 " + players.length + "개)", players.length === RULES.lanes && worst < 1e-9, { worst, players: players.length });
}
// 경기 중 방해물: 막는 것은 판정 부피 그대로 그리고, 예고 동안에는 바닥 표시만 있다(보이지 않는 것에 걸리거나, 아직 없는 것이 막아 보이지 않게).
{
  const W = RULES.laneWidth, time = { warnFrom: 10, warnUntil: 11, activeUntil: 17 }, all = Array.from({ length: RULES.lanes }, (_, i) => i);
  const hz = [
    { type: "meteor", lanes: [2], s: 100, length: 1.6 },
    { type: "drop", shape: "hurdle", lanes: [3], s: 120, length: SHAPES.hurdle.len, h0: SHAPES.hurdle.h0, h1: SHAPES.hurdle.h1 },
    { type: "drop", shape: "arch", lanes: [4], s: 140, length: SHAPES.arch.len, h0: SHAPES.arch.h0, h1: SHAPES.arch.h1 },
    { type: "ram", lanes: all, s: 160, length: 0.8, h0: 0, h1: 0.9 },
    { type: "banana", lanes: [1], s: 170, length: RULES.bananaLength, h0: 0, h1: RULES.bananaHeight },
    { type: "gust", band: true, lanes: [4, 5, 6], s: 180, length: 14 }
  ].map((h, id) => Object.assign({ id }, time, h));
  // 부피를 볼 때는 불량 토끼(돌진 띠 위에 얹히는 비행접시)와 상태이상 표시를 빼고 방해물만 본다
  const at = (t, extras) => Track.hazardParts(Object.assign({ at: t, hazards: hz }, extras ? { boss: { s: 150, lane: 1, mode: "hover" }, runners: [{ x: 0, y: 0, s: 90, drunk: true, tired: true, slip: true, stun: true, confuse: true, shield: true, candy: true, balloon: true, rocket: true }],
    shots: ["coconut", "top", "battery", "floss"].map((kind, i) => ({ kind, k: 0.5, from: { x: 0, y: 0, s: 80 }, to: { x: 1.6 * i, y: 0.4, s: 95 } })),
    bombs: [{ boomed: false, left: 2.4, age: -2.4, at: { x: 0, y: 0, s: 90 }, s: null, x: null }, { boomed: false, left: 0.4, age: -0.4, at: { x: -5.6, y: 0.5, s: 60 }, s: null, x: null }, { boomed: true, left: -0.2, age: 0.2, at: null, s: 70, x: 5.6 }] } : null), map);
  // 한 방해물의 자리(레인 폭 안쪽, 앞뒤 구간)에 든 불투명 조각(상자와 반구 — 반구도 테두리 상자가 판정 범위를 채워야 한다)
  const inside = (parts, h) => parts.filter(p => !p.veil && !p.rim && (p.k === "box" || p.k === "dome") && p.s + p.l / 2 > h.s + 1e-6 && p.s - p.l / 2 < h.s + h.length - 1e-6 && h.lanes.some(l => Math.abs(p.x - Track.laneX(l)) < W / 2 - 0.1));
  const live = at(12), warn = at(10.5);
  ok("방해물 조각의 좌표가 유한하고 크기가 0 보다 크다(예고 전·예고 중·작용 중)", [at(10, true), at(10.5, true), at(12, true)].every(list => list.length > 0 && list.every(p => ["x", "y", "s"].every(f => Number.isFinite(p[f])) && ["w", "h", "l"].every(f => p[f] > 0) && HEX.test(p.c))));
  ok("예고 동안에는 몸 높이(0.05~" + RULES.bodyHeight + "m)에 막는 조각이 없다", hz.every(h => inside(warn, h).every(p => p.y + p.h / 2 <= 0.05 || p.y - p.h / 2 >= RULES.bodyHeight)));
  ok("유성 구덩이는 그 레인의 판정 구간 그대로 바닥에 그린다", live.some(p => near(p.s, 100.8) && near(p.l, 1.6) && near(p.w, W) && near(p.x, Track.laneX(2)) && p.y < 0.05));
  for (const h of hz.slice(1, 5)) {
    const solid = inside(live, h).filter(p => p.y + p.h / 2 > 0.05);
    ok("작용 중인 " + (h.shape || h.type) + " 은 판정 높이(" + h.h0 + "~" + h.h1 + ")와 구간을 그대로 채운다", solid.length > 0 && near(Math.min(...solid.map(p => p.y - p.h / 2)), h.h0) && near(Math.max(...solid.map(p => p.y + p.h / 2)), h.h1) && solid.every(p => near(p.s - p.l / 2, h.s) && near(p.l, h.length)));
  }
  // 2026-12-23: 작용 중에는 높은 장막(veil)을 세우지 않는다(앞길을 가린다는 의견). 걸리는 레인과 구간은 바닥 줄무늬가 그대로 알려 준다.
  ok("띠는 작용 중에 앞길을 가리는 장막을 세우지 않고, 걸리는 레인·구간의 바닥에 줄무늬를 깐다", live.filter(p => p.veil && Math.abs(p.s - 187) < 8).length === 0 && live.some(p => !p.veil && !p.rim && p.k === "box" && p.s > 187 - 8 && p.s < 187 + 8 && near(p.x, Track.laneX(5), 1.5 * W)));
}
ok("반투명: 켜고 훑어도 풀(256)을 넘지 않고, 실제로 쓰이는 코스가 있다", ghostUse.length > 0 && ghostUse.every(n => n <= 256) && ghostUse.some(n => n > 0), "최대 " + Math.max(0, ...ghostUse));
ok("벽: 부딪힌 레인의 벽돌 10개와 거기 딸린 조각만 사라지고 다시 시작하면 되살아난다", wallChecks.length > 0 && wallChecks.every(Boolean), wallChecks.filter(Boolean).length + "/" + wallChecks.length);
ok("모든 장애물 종류가 한 번 이상 나왔다", ["hurdle", "window", "ring", "wall", "arch", "pit", "tramp", "spinner"].every(t => typesSeen.has(t)), [...typesSeen].join(","));
ok("모르는 소품 이름은 오류를 낸다", (() => {
  const bad = JSON.parse(JSON.stringify(map));
  bad.zones[0].scenery.push({ prefab: "없는소품", every: 10, off: [1, 2], side: "both" });
  try { Track.layout(Core.generateCourse(1), bad); return false; } catch (e) { return /모르는 배경 소품/.test(e.message); }
})());
ok("구역이 없는 맵은 오류를 낸다", (() => { try { Track.layout(Core.generateCourse(1), { zones: [] }); return false; } catch (e) { return true; } })());

// ───────── 연출 카메라(dash/director.js, 작업 순서 13단계) ─────────
// 화면 없이 숫자만 본다: 원인마다 컷이 다른가, 입력이 풀리기 전에 평소 카메라로 돌아오는가, 끄면 아무것도 하지 않는가.
{
  const Director = require("../dash/director.js");
  const base = { pos: [0, 4.2, 8], look: [0, 1.2, -6], fov: 60 };
  const same = (o) => near(o.pos[0], base.pos[0]) && near(o.pos[1], base.pos[1]) && near(o.pos[2], base.pos[2]) && near(o.fov, base.fov) && near(o.look[1], base.look[1]);
  const blank = { x: 0, y: 0, s: 0, rank: 0, count: 8, rocketUntil: 0, stumbleUntil: 0, stunUntil: 0, slipUntil: 0, drunkUntil: 0, tiredUntil: 0, confuseUntil: 0, nextIn: 5 };
  // 달리다가 at=1 에 당한다. 한 프레임(1/60초)씩 돌려 컷의 자취를 모은다.
  const play = (hit, opt, until) => {
    const d = Director.create(Object.assign({ rules: RULES, hz: 60, seed: 7 }, opt || {}));
    const trace = [];
    for (let f = 0; f <= Math.round((until || 2.4) * 60); f++) {
      const at = f / 60, me = Object.assign({}, blank, { state: "run" }, at >= 1 ? hit(at) : null);
      const o = d.update(base, me, at, "racing", 0);
      trace.push({ at, kind: o.kind, grade: o.grade, w: o.weight, x: o.pos[0], y: o.pos[1], z: o.pos[2], fov: o.fov, lookY: o.look[1], flash: o.fx.flash, same: same(o) });
    }
    return trace;
  };
  const stumble = (cause) => (at) => at < 1.8 ? { state: "stumble", stumbleUntil: 1.8, cause } : null;
  const stun = (cause, len) => (at) => at < 1 + len ? { state: "stun", stunUntil: 1 + len, cause } : null;
  const peak = (tr) => tr.reduce((m, t) => (t.w > m.w ? t : m), tr[0]);

  // 넘어짐: 원인 아홉 가지가 서로 다른 자취를 남긴다(자리나 시야각이 다르다)
  const trips = Object.keys(Director.TRIP);
  const marks = trips.map((c) => { const tr = play(stumble(c)); const m = peak(tr); const pop = Math.max(...tr.map((t) => t.fov)), sway = Math.max(...tr.map((t) => Math.abs(t.x))); return [m.x, m.y, m.z, m.fov, pop, sway].map((v) => v.toFixed(3)).join(","); });
  ok("연출: 넘어짐의 원인별 변주가 아홉 가지다", trips.length === 9, String(trips.length));
  ok("연출: 넘어짐 컷이 원인마다 서로 다르다", new Set(marks).size === trips.length, marks.join(" | "));
  for (const c of trips) {
    const tr = play(stumble(c));
    ok("연출: 넘어짐(" + c + ")은 당기기 등급으로 돈다", tr.some((t) => t.kind === "stumble" && t.grade === "push" && t.w > 0.9));
    // 입력은 1.8초에 풀린다. 그 0.3초 전(1.5초)부터는 평소 카메라여야 한다
    ok("연출: 넘어짐(" + c + ")은 입력이 풀리기 0.3초 전에 돌아와 있다", tr.filter((t) => t.at >= 1.8 - Director.RETURN - 1e-9).every((t) => t.same));
  }
  ok("연출: 원인을 모르는 넘어짐은 기본 컷이다", (() => { const m = peak(play(stumble(null))); return m.grade === "push" && near(m.x, 0, 1e-9); })());

  // 스턴: 넷이 서로 다르고, 카메라는 제자리 근처(0.6m 안)에 머문다
  const stuns = [["battery", RULES.batteryStunTicks / 60], ["dice1", RULES.stunTicks / 60], ["bomb", RULES.stunTicks / 60], ["coconut", RULES.coconutStunTicks / 60]];
  const stunMarks = stuns.map(([c, len]) => { const tr = play(stun(c, Math.max(len, 0.4))); return [Math.max(...tr.map((t) => Math.abs(t.x))), Math.min(...tr.map((t) => t.y)), Math.min(...tr.map((t) => t.z)), Math.max(...tr.map((t) => t.fov)), Math.max(...tr.map((t) => t.flash))].map((v) => v.toFixed(3)).join(","); });
  ok("연출: 스턴 컷이 원인마다 서로 다르다", new Set(stunMarks).size === 4, stunMarks.join(" | "));
  for (const [c, len] of stuns) {
    const tr = play(stun(c, Math.max(len, 0.4)));
    ok("연출: 스턴(" + c + ")은 흔들기 등급이고 카메라가 자리를 뜨지 않는다", tr.some((t) => t.grade === "shake") && tr.every((t) => Math.abs(t.x - base.pos[0]) < 0.6 && Math.abs(t.y - base.pos[1]) < 0.6 && Math.abs(t.z - base.pos[2]) < 0.6));
  }
  ok("연출: 번쩍은 건전지와 폭탄에만 있다", stuns.every(([c, len]) => (Math.max(...play(stun(c, Math.max(len, 0.4))).map((t) => t.flash)) > 0) === (c === "battery" || c === "bomb")));
  ok("연출: 번쩍의 세기는 0.6 이하다", Object.values(Director.STUN).every((v) => !v.flash || v.flash <= 0.6));

  // 추락: 유성 구덩이는 다른 컷(옆에서 낮게)
  const fall = (cause) => (at) => at < 2.4 ? { state: "fall", cause } : null;
  const pit = peak(play(fall("pit"), null, 3)), crater = peak(play(fall("meteor"), null, 3));
  ok("연출: 구덩이 추락은 클로즈업이다", pit.kind === "fall" && pit.grade === "close");
  ok("연출: 유성 구덩이 추락은 다른 컷이고 더 낮다", crater.kind === "crater" && crater.grade === "close" && crater.y < pit.y - 1);

  // 긴 체공: 스키점프 비행과 푸딩 큰 도약. 뒤·위로 물러나고, 내려앉기 전에 돌아온다
  const flyOf = (kind, len) => (at) => at < 1 + len ? { state: "air", y: 2, fly: { kind, landIn: 1 + len - at } } : null;
  for (const [kind, len] of [["ski", 1.6], ["pudding", 0.9]]) {
    const tr = play(flyOf(kind, len), null, 3), m = peak(tr);
    ok("연출: " + kind + " 체공은 뒤·위로 물러난다", m.kind === kind && m.grade === "back" && m.w > 0.9 && m.z > base.pos[2] + 1 && m.y > base.pos[1] + 0.5 && m.fov > base.fov);
    ok("연출: " + kind + " 체공은 내려앉기 전에 돌아와 있다", tr.filter((t) => t.at >= 1 + len - Director.LAND - 1e-9).every((t) => t.same));
  }
  ok("연출: 스키점프 비행이 푸딩 도약보다 멀리 물러난다", peak(play(flyOf("ski", 1.6))).z > peak(play(flyOf("pudding", 1.6))).z);
  // 사다리: 구간 안에서만 낮게 다가가 올려다보고, 구간 끝에서는 평소 자리다
  const ladder = (at) => at < 2 ? { state: "run", zone: "ladder", zoneU: at - 1 } : null;
  const lad = play(ladder, null, 2.4), ladMid = lad.find((t) => near(t.at, 1.5, 1e-6));
  ok("연출: 사다리 가운데에서는 낮게 다가가 올려다본다", ladMid.kind === "ladder" && ladMid.y < base.pos[1] && ladMid.z < base.pos[2] && ladMid.lookY > base.look[1]);
  ok("연출: 사다리 구간의 끝과 밖에서는 평소 카메라다", lad.filter((t) => t.at <= 1 + 1e-9 || t.at >= 2 - 1e-9).every((t) => t.same));
  ok("연출: 다층 발판·굽잇길·미끄럼틀에서는 카메라가 움직이지 않는다(조작이 필요하다)", ["decks", "curve", "slide", "climb", "weave"].every((z) => play((at) => ({ state: "run", zone: z, zoneU: 0.5 })).every((t) => t.same)));

  // 끄기와 움직임 줄이기: 컷도 번쩍도 없다
  const every = [stumble("wall"), stun("bomb", 0.4), fall("meteor"), flyOf("ski", 1.6), ladder];
  ok("연출: 끄면 아무것도 하지 않는다", every.every((h) => play(h, { off: true }).every((t) => t.same && t.flash === 0 && t.kind === null)));
  ok("연출: 움직임 줄이기에서는 컷·흔들기·번쩍이 없다", every.every((h) => play(h, { reduce: true }).every((t) => t.same && t.flash === 0)));
  // 풀리자마자 눌러야 하는 장애물이 있으면 당기기를 흔들기로 낮춘다
  ok("연출: 다음 장애물이 코앞이면 넘어짐 컷을 흔들기로 낮춘다", play((at) => at < 1.8 ? { state: "stumble", stumbleUntil: 1.8, cause: "gate", nextIn: 0.5 } : null).every((t) => t.grade !== "push"));

  // 원인별 효과물과 1위 색종이(dash/track.js 의 hazardParts): 당한 뒤 0.8초 동안만 조각이 나오고, 원인마다 모양이 다르다
  const partsOf = (runner) => Track.hazardParts({ at: 3.21, hazards: [], runners: [Object.assign({ x: 0, y: 0, s: 90 }, runner)] }, map);
  const plain = partsOf({}).length;
  const whys = ["hurdle", "wall", "arch", "ring", "gate", "floss", "spinner", "ram", "battery", "dice1", "bomb", "coconut", "meteor"];
  const shape = (key, age) => partsOf({ why: { key, age } }).map((q) => [q.k, q.c, q.w.toFixed(2), (q.x).toFixed(2), (q.y).toFixed(2), (q.s - 90).toFixed(2)].join(":")).join("|");
  for (const key of whys) {
    ok("효과물: " + key + " 은 당한 직후 조각이 나온다", partsOf({ why: { key, age: 0.2 } }).length > plain);
    ok("효과물: " + key + " 은 0.8초 뒤에는 없다", partsOf({ why: { key, age: 0.8 } }).length === plain && partsOf({ why: { key, age: -0.1 } }).length === plain);
    ok("효과물: " + key + " 의 조각은 값이 유한하고 바닥 위에 있다", [0, 0.1, 0.3, 0.5, 0.79].every((age) => partsOf({ why: { key, age } }).every((q) => [q.s, q.x, q.y, q.w, q.h, q.l].every(Number.isFinite) && q.y > 0 && q.w > 0 && q.h > 0)));
  }
  ok("효과물: 원인 열세 가지의 모양이 서로 다르다", new Set(whys.map((key) => shape(key, 0.2))).size === whys.length);
  ok("효과물: 모르는 원인과 원인 없음은 아무것도 더하지 않는다", partsOf({ why: { key: "없는원인", age: 0.2 } }).length === plain && partsOf({ why: null }).length === plain);
  ok("효과물: 색종이는 도착 뒤 6초 동안만 떨어진다", partsOf({ confetti: 1 }).length === plain + 24 && partsOf({ confetti: 6 }).length === plain && partsOf({ confetti: undefined }).length === plain);
  ok("효과물: 색종이는 토끼 머리 위에서 발밑 사이에 있다", partsOf({ confetti: 2.3 }).slice(plain).every((q) => q.y > 0 && q.y <= 3.31 && Math.abs(q.x) <= 1.01));

  // 내 토끼 예측(dash/predict.js, 15단계): 참가자 화면에서 누른 순간 먼저 뛰어오르고, 방장의 상태가 따라오면 그쪽이 보인다
  const Predict = require("../dash/predict.js");
  // 방장의 상태는 lag 초 늦게 같은 점프를 보여 준다(꾹 누른 점프)
  const realY = (t) => (t <= 0 ? 0 : Math.max(0, RULES.jumpSpeed * t - RULES.gravity * t * t / 2));
  const runPredict = (lag, accepted, holdFor) => { const pr = Predict.create({ rules: RULES }); const tr = []; pr.update(false, { y: 0, state: "run" }, 1 / 60); for (let f = 1; f <= 90; f++) { const t = f / 60, ry = accepted ? realY(t - lag) : 0; tr.push({ t, shown: pr.update(t <= (holdFor || 9), { y: ry, state: ry > 0.02 ? "air" : "run" }, 1 / 60), real: ry, on: pr.active }); } return tr; };
  const lagged = runPredict(0.12, true);
  ok("예측: 누른 다음 프레임부터 떠오른다(방장의 상태는 아직 땅이다)", lagged[1].shown > 0.2 && lagged[1].real === 0);
  ok("예측: 보이는 높이는 방장의 높이보다 낮지 않다", lagged.every((q) => q.shown >= q.real - 1e-9));
  ok("예측: 내려앉은 뒤에는 방장의 높이 그대로다", lagged.filter((q) => q.t > 1.0).every((q) => q.shown === q.real && !q.on));
  ok("예측: 보이는 높이가 프레임 사이에 뚝 끊기지 않는다", lagged.every((q, i) => i === 0 || Math.abs(q.shown - lagged[i - 1].shown) < 0.35));
  const refused = runPredict(0.12, false);
  ok("예측: 방장이 점프를 받지 않으면 0.3초 뒤 내려앉아 사라진다", refused.filter((q) => q.t > 0.75).every((q) => q.shown === 0 && !q.on) && Math.max(...refused.map((q) => q.shown)) < 2.2);
  ok("예측: 톡 치면 낮게 뜬다", Math.max(...runPredict(0.12, false, 0.05).map((q) => q.shown)) < Math.max(...refused.map((q) => q.shown)) - 0.3);
  ok("예측: 공중이나 넘어진 상태에서 누르면 시작하지 않는다", ["air", "stumble", "stun", "fall", "rocket", "done"].every((state) => { const pr = Predict.create({ rules: RULES }); pr.update(false, { y: 0, state }, 1 / 60); pr.update(true, { y: 0, state }, 1 / 60); return !pr.active; }));
  ok("예측: 뜬 채로 넘어지면 바로 방장의 상태를 따른다", (() => { const pr = Predict.create({ rules: RULES }); pr.update(false, { y: 0, state: "run" }, 1 / 60); pr.update(true, { y: 0, state: "run" }, 1 / 60); pr.update(true, { y: 0, state: "run" }, 1 / 60); return pr.update(true, { y: 0, state: "stumble" }, 1 / 60) === 0 && !pr.active; })());

  // 다른 토끼를 늦춰 그리기(dash/predict.js 의 createBuffer): 받은 상태를 모아 100ms 이른 시각의 두 상태와 비율을 고른다
  const st = (tick) => ({ tick, players: [{ s: tick * 0.15 }] });
  const shown = (buf, now) => { const q = buf.pick(now); return q ? q.a.players[0].s + (q.b.players[0].s - q.a.players[0].s) * q.k : null; };
  ok("늦춰 그리기: 모은 것이 없으면 고를 것이 없다", Predict.createBuffer().pick(1000) === null);
  ok("늦춰 그리기: 하나뿐이면 그 상태 그대로다", (() => { const b = Predict.createBuffer(); b.push(0, st(3)); const q = b.pick(500); return q.a === q.b && q.a.tick === 3 && (q.k === 0 || q.k === 1); })());
  ok("늦춰 그리기: 100ms 이른 시각이 두 상태 사이면 그 둘과 비율을 돌려준다", (() => { const b = Predict.createBuffer({ delay: 100 }); for (let i = 0; i < 6; i++) b.push(i * 50, st(i * 3)); const q = b.pick(225); return q.a.tick === 6 && q.b.tick === 9 && near(q.k, 0.5, 1e-9); })());
  ok("늦춰 그리기: 도착이 들쭉날쭉해도 보이는 자리가 뒤로 가지 않고 한 프레임에 크게 튀지 않는다", (() => {
    const b = Predict.createBuffer({ delay: 100 }), arrive = [0, 90, 100, 190, 200, 290, 300, 390, 400, 490];   // 50ms 마다 보낸 것이 번갈아 40ms 씩 늦게 온다
    let next = 0, last = -1, worst = 0, fine = true;
    for (let now = 0; now <= 480; now += 1000 / 60) {
      while (next < arrive.length && arrive[next] <= now) { b.push(arrive[next], st(next * 3)); next++; }
      const v = shown(b, now);
      if (v === null) continue;
      if (v < last - 1e-9) fine = false;
      if (last >= 0) worst = Math.max(worst, v - last);
      last = v;
    }
    // 가장 새 상태만 따라가면 한 번에 0.45m(한 꾸러미)씩 튄다. 늦춰 그리면 한 프레임의 이동이 그 절반에 못 미친다
    return fine && last > 1 && worst < 0.2;
  })());
  ok("늦춰 그리기: 새 상태가 끊기면 가장 새 상태에서 멈춘다", (() => { const b = Predict.createBuffer({ delay: 100 }); b.push(0, st(0)); b.push(50, st(3)); const q = b.pick(5000); return q.b.tick === 3 && q.k === 1; })());
  ok("늦춰 그리기: 틱이 뒤로 가거나 같은 상태는 넣지 않는다", (() => { const b = Predict.createBuffer(); return b.push(0, st(6)) === true && b.push(10, st(3)) === false && b.push(20, st(6)) === false && b.size === 1; })());
  ok("늦춰 그리기: 정해진 수만 모아 둔다", (() => { const b = Predict.createBuffer({ keep: 4 }); for (let i = 0; i < 10; i++) b.push(i * 50, st(i * 3)); return b.size === 4 && b.pick(0).a.tick === 18; })());

  // 13단계 완료 기준 "복귀"·"변화": 봇 여덟이 달리는 실제 경기의 스냅숏을 틱마다 장치에 넣어 본다(시드 넷, 토끼 여덟 모두).
  // 복귀: 입력이 먹히는 동안(달리기·공중, 긴 체공과 사다리 제외)에는 카메라가 평소 자리다. 안개·땡볕·팽이 중에도 같다.
  // 변화: 완주한 토끼는 한 판에 클로즈업을 한 번 이상 본다(출발·도착 컷 포함).
  {
    const Bots = require("../core/dash-bots.js");
    let live = 0, moved = 0, firstBad = "", runs = 0, sawClose = 0, sawMid = 0, statusTicks = 0, statusMoved = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const players = Array.from({ length: 8 }, (_, i) => ({ id: "p" + i }));
      const race = Core.createRace({ seed, players, shuffleLanes: false, continueAfterWin: true });
      const ctl = Bots.createController(seed, players.map((q, i) => ({ id: q.id, grade: i })), race.course);
      const dirs = players.map((q, i) => Director.create({ rules: RULES, hz: 60, seed: seed * 10 + i }));
      const close = players.map(() => ({ any: false, mid: false }));
      const next = players.map(() => 0);
      for (let t = 0; t < 80 * 60; t++) {
        const snap = race.snapshot();
        snap.players.forEach((q, i) => {
          const obs = race.course.obstacles;
          while (next[i] < obs.length && obs[next[i]].s <= q.s) next[i]++;
          const me = Object.assign({}, q, { rank: Math.max(0, snap.ranks.indexOf(q.id)), count: 8, nextIn: next[i] < obs.length ? (obs[next[i]].s - q.s) / RULES.baseSpeed : null });
          const b = { pos: [q.x, 2.7, -(q.s - 5)], look: [q.x, 1.2, -(q.s + 9)], fov: 62 };
          const o = dirs[i].update(b, me, snap.time, snap.phase, snap.countdown);
          if (o.grade === "close") { close[i].any = true; if (o.kind !== "intro" && o.kind !== "finish") close[i].mid = true; }
          if (snap.phase !== "racing" || (q.state !== "run" && q.state !== "air")) return;
          const off = Math.abs(o.pos[0] - b.pos[0]) + Math.abs(o.pos[1] - b.pos[1]) + Math.abs(o.pos[2] - b.pos[2]) + Math.abs(o.fov - b.fov);
          live++;
          if (off > 1e-6) { moved++; if (!firstBad) firstBad = "시드 " + seed + " " + q.id + " 틱 " + snap.tick + " " + q.state + " 컷 " + o.kind + "/" + o.grade; }
          if (q.drunkUntil > snap.time || q.tiredUntil > snap.time || q.confuseUntil > snap.time) { statusTicks++; if (off > 1e-6) statusMoved++; }
        });
        if (snap.phase === "finished" && snap.players.every((q) => q.state === "done" || q.state === "out")) break;
        race.step(ctl.inputs(snap));
      }
      race.snapshot().players.forEach((q, i) => { if (q.state !== "done") return; runs++; if (close[i].any) sawClose++; if (close[i].mid) sawMid++; });
    }
    ok("연출(봇 경기): 입력이 먹히는 동안에는 카메라가 평소 자리다", live > 50000 && moved === 0, moved + " / " + live + " 틱" + (firstBad ? " — " + firstBad : ""));
    ok("연출(봇 경기): 안개·땡볕·팽이 중에도 카메라가 평소 자리를 벗어나지 않는다", statusTicks > 500 && statusMoved === 0, statusMoved + " / " + statusTicks + " 틱");
    ok("연출(봇 경기): 완주한 토끼는 모두 클로즈업을 한 번 이상 본다", runs >= 24 && sawClose === runs, sawClose + " / " + runs);
    console.log("연출(봇 경기): 완주 " + runs + "회 가운데 출발·도착 말고도 클로즈업을 본 것 " + sawMid + "회, 입력이 먹히는 틱 " + live);
  }
}

console.log("시드 " + seeds + "개 (" + first + "~" + (first + seeds - 1) + ")");
console.log("조각 수: 평균 " + Math.round(sumParts / seeds) + ", 최대 " + maxParts + " / 40m 묶음 하나의 최대 " + maxChunk);
console.log("통과 " + pass + "건, 실패 " + fail + "건");
for (const f of failed) console.log("  실패: " + f);
process.exit(fail ? 1 : 0);

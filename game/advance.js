// 카트 모드(advance) 경기 화면 (작업 순서 18단계, advance-plan.md 4부).
// 기본 경기 화면(game/race.js)과 같은 캔버스·같은 HUD 요소를 쓰되, 규칙은 core/dash-advance.js 가 돌린다. 기본 경기의 코드와 상태는 건드리지 않는다.
//   혼자 달리기  이 기기에서만 돈다(나 + 봇).
//   방(방장)     이 기기가 규칙을 돌리고 3틱마다 상태를 모두에게 보낸다. 참가자의 입력은 참가자가 누른 틱으로 되돌려 인정한다(applyLate).
//   방(참가·관전) 같은 시드로 같은 경기를 이 기기에서도 돌린다: 내 토끼는 내 입력으로 바로 움직이고(예측), 남의 토끼는 받은 상태에서 마지막 입력으로 이어 계산한다.
//                방장이 내 마지막 입력까지 반영한 상태를 보내오면 그것으로 맞춘다(adopt).
// 조작: 조향 ← → / A D, 점프 스페이스, 부스터 Shift / ↑ / W(짧게 누르면 쓰기, 굽은 길에서 길게 누르면 미끄러지기), 아이템 E / Enter / X, 길잡이 단계 G.
//       폰: 화면 왼쪽을 좌우로 끌어 조향, 오른쪽을 눌러 점프, 부스터·아이템 단추.
//       점프는 장애물 줄이 없는 맵에서도 그대로 둔다(2027-01-02 사용자: 원래 있던 점프가 빠졌다 — 스페이스를 부스터로 돌렸다가 되돌렸다).
// 부스터는 시간이 지나면 하나씩 쌓인다(뒤처질수록 빨리. 단추에 가진 수와 다음 것까지 남은 시간이 보인다). 이어서 여러 개를 쓰면 겹친 동안 그만큼 더 빠르다.
// 발판(맵이 정한 자리의 바닥): 초록 바탕에 꺾쇠가 그려진 가속 발판은 밟으면 짧은 부스터 하나가 돌고(쓰는 중이면 겹쳐 더 빠르다), 보랏빛 바탕에 가로 줄이 그려진 감속 발판은 밟는 동안 느리다.
// 장애물은 기본 경기와 같은 과자 모양·색(웨이퍼 울타리, 딸기 벽돌 탑, 사탕 지팡이 가로대)으로 쌓아 그린다. 연출 카메라·피격 예고·레인별 난이도는 이 모드에 없다.
(function () {
  'use strict';
  const UI = window.JuryUI, C = window.DashCharacter, el = UI.el;
  const Core = window.DashCore, Adv = window.DashAdvance, Bots = window.DashAdvanceBots, Course = window.KartCourse, Line = window.KartLine;
  if (!Adv || !Bots || !Course || !Line || !window.KartRibbonMesh) return;   // 모듈이 빠져 있으면 붙지 않는다(기본 경기는 그대로 돈다)
  const { RULES, DT, HZ } = Core, A = Adv.RULES;
  const canvas = el('runCanvas');
  const ITEM = { shield: '방울', candy: '사탕', rocket: '로켓' };
  const ASSIST = ['길잡이 끔', '길잡이 약하게', '길잡이 켬'];
  const PIPS = Array.from({ length: Adv.BOOST.max + 1 }, (_, n) => '●'.repeat(n) + '○'.repeat(Adv.BOOST.max - n));   // 모아 둔 부스터의 수: 찬 점과 빈 점
  const SOUND = { jump: 'jump', land: 'land', pitFall: 'fall', fall: 'fall', respawn: 'respawn', pickup: 'pickup', block: 'block', boost: 'dash', startBoost: 'dash', charge: 'deck', stumble: 'trip', finish: 'finish', shoulder: 'shoulder' };
  const SEND_EVERY = 3;        // 방장이 상태를 보내는 간격(틱)
  const WIN_GRACE = 20000;     // 우승자가 정해진 뒤 나머지를 기다리는 시간(ms)
  const cam = { back: 5.8, up: 3.1, ahead: 9, lookUp: 1.0, fov: 62 };
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const W = {}, HERE = {}, look = new THREE.Vector3(), projected = new THREE.Vector3();
  let g = null, raf = 0, assist = 2, baseLabel = null;
  // 화면 효과(속도선·흔들림)는 이 기기의 '연출 카메라' 설정과 움직임 줄이기 설정을 따른다
  const fxOn = () => UI.read('fx') !== 'off' && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function bump() { if (!fxOn()) return; const v = el('runView'); v.classList.remove('fx-bump'); void v.offsetWidth; v.classList.add('fx-bump'); }
  // 기본 경기 화면이 남겼을 수 있는 효과(번쩍임·속도선·잠금 표시)를 지운다. 이 화면이 켠 것도 끝날 때 같은 함수로 지운다
  function clearFx() {
    el('runView').classList.remove('fx-bump', 'fx-hit', 'fx-fade');
    el('runSpeed').style.opacity = '0';
    el('runAim').classList.remove('on');
    canvas.style.filter = '';
    // 기본 경기의 점프 키 안내와 안내 글의 자리 내림도 남기지 않는다(이 화면은 자기 안내를 따로 띄운다)
    const hint = document.getElementById('runJumpHint');
    if (hint) hint.classList.add('hidden');
    el('runToast').classList.remove('below-big');
  }

  // 카트 모드로 달릴 맵: 고른 맵에 advance 코스가 있으면 그 맵, 없으면 코스가 있는 첫 맵(지금은 한 종뿐이다)
  const mapOf = (id) => window.DashMaps.list.find((m) => m.id === id && m.advance) || window.DashMaps.list.find((m) => m.advance) || null;
  const can = () => !!mapOf(null);
  const gradeOf = (p) => clamp(p.grade | 0, 0, 7);

  // ── 만들기 ──
  // 효과만 그리는 빈 트랙(기본 경기의 그리기 코드를 그대로 쓴다: DashTrack.build 가 만드는 효과 묶음에 토끼 하나의 상태를 넘긴다)
  const fxPlan = (balloons) => ({ parts: [], start: 0, end: 0, chunk: 40, ghostable: [], spinners: [], rings: [], balloons: balloons || [] });

  // 경기 장면을 만든다. 길은 kart/ribbon-mesh.js, 배경 소품·문·하늘·조명과 아이템 풍선은 기본 경기의 것(dash/track.js)을 맵 정의대로 가져다 쓴다.
  // dash/track.js 는 곧은 길(옆 x, 앞 s)을 전제로 조각을 만든다. 여기서는 조각마다 길 위의 자리와 방향으로 옮겨 넘긴다(toPart).
  function build(course, race, map) {
    const T = window.DashTrack, tone = map.tone, B = tone.body, P = T.paint(tone);
    const scene = new THREE.Scene();
    const zoneEnd = map.zones[map.zones.length - 1].to;
    // 코스 위의 자리 → 맵의 구역 거리(기본 코스의 0~500m 로 환산). 구역마다 길·하늘 색과 소품이 다르다
    const zoneS = (edge, s) => clamp(Course.progress(course, { edge, s, d: 0 }) / course.total, 0, 1) * zoneEnd;
    const zoneOf = (edge, s) => T.zoneAt(map, zoneS(edge, s));
    const ribbon = window.KartRibbonMesh.build(THREE, course, {
      road: (id, s) => zoneOf(id, s).road, heavy: [T.mix(B.orange, tone.ink, 0.2), T.mix(B.orange, tone.ink, 0.36)],
      rail: (id, s) => zoneOf(id, s).curb, edge: tone.warn, wedge: B.yellow
    });
    ribbon.group.scale.z = -1;   // 코스의 z(출발 방향)는 화면의 -z 다
    scene.add(ribbon.group);

    // 배경 소품·문·앞뒤 길: 조각 목록을 만들어 DashTrack.build 에 넘긴다
    const parts = [], rng = window.JuryBase.random(((race.seed || 0) ^ 0x1f83d9ab) >>> 0);
    const span = (lo, hi) => lo + rng() * (hi - lo);
    const road = [];   // 길의 자리들(2m 간격). 다른 갈래 위에 놓이는 소품을 걸러 낸다
    for (const id of course.ids) {
      const e = course.edges[id];
      for (let s = 0; s <= e.length; s += 2) {
        const w = Course.toWorld(course, { edge: id, s, d: 0 }, {});
        road.push({ x: w.x, z: w.z, half: Course.at(course, id, Math.min(s, e.length - 0.01), HERE).w / 2 });
      }
    }
    const onRoad = (x, z, r) => { for (const q of road) { const dx = q.x - x, dz = q.z - z, lim = q.half + r + 0.3; if (dx * dx + dz * dz < lim * lim) return true; } return false; };
    const turn = new THREE.Quaternion(), quat = new THREE.Quaternion(), euler = new THREE.Euler(), up = new THREE.Vector3(0, 1, 0);
    // 곧은 트랙 좌표의 조각 v(옆 x, 앞 s, 높이 y)를 길 위의 기준 자리(anchor: x·y·z 와 진행 방향 psi)로 옮긴다
    const toPart = (anchor, k, g, v) => {
      const vx = v.x || 0, vs = v.s || 0, c = Math.cos(anchor.psi), n = Math.sin(anchor.psi);
      turn.setFromAxisAngle(up, -anchor.psi);
      quat.setFromEuler(euler.set(v.rx || 0, v.ry || 0, v.rz || 0));
      euler.setFromQuaternion(turn.multiply(quat));
      return Object.assign({}, v, { k, g, x: anchor.x + vx * c + vs * n, s: anchor.z - vx * n + vs * c, y: anchor.y + (v.y || 0), rx: euler.x, ry: euler.y, rz: euler.z });
    };
    const anchorAt = (edge, s, d, ahead) => {
      const w = Course.toWorld(course, { edge, s, d }, {});
      return { x: w.x + (ahead || 0) * Math.sin(w.psi), y: w.y, z: w.z + (ahead || 0) * Math.cos(w.psi), psi: w.psi };
    };
    // 배경 소품: 맵의 구역 규칙대로 길 양옆에 놓는다(기본 경기의 배치와 같은 식). 길 위(다른 갈래 포함)에 걸치면 통째로 뺀다
    for (const id of course.ids) {
      const e = course.edges[id];
      for (const zone of map.zones) {
        for (const rule of zone.scenery) {
          for (const side of rule.side === 'left' ? [-1] : rule.side === 'right' ? [1] : [-1, 1]) {
            for (let s = rng() * rule.every; s < e.length; s += rule.every * span(0.7, 1.3)) {
              if (zoneOf(id, s) !== zone) continue;
              const half = Course.at(course, id, Math.min(s, e.length - 0.01), HERE).w / 2;
              const anchor = anchorAt(id, s, side * (half + 0.3 + span(rule.off[0], rule.off[1])));
              if (rule.y) anchor.y += span(rule.y[0], rule.y[1]);
              const made = [];
              T.PREFABS[rule.prefab]((k, v) => made.push(toPart(anchor, k, 'scenery', v)), rng, side);
              if (!made.some((p) => p.y - (p.h || 0) / 2 < 3 && p.y + (p.h || 0) / 2 > -0.05 && onRoad(p.x, p.s, Math.max(p.w || 0, p.l || 0) / 2))) for (const p of made) parts.push(p);
            }
          }
        }
      }
    }
    // 출발·결승 문과 바닥의 바둑판 띠(기본 경기의 문과 같은 치수·색)
    const last = course.ids.find((id) => !course.edges[id].fork && (course.edges[id].to === null || course.edges[id].to === undefined)) || course.start;
    const gate = (edge, s, banner) => {
      const anchor = anchorAt(edge, s, 0), hw = Course.at(course, edge, Math.min(s, course.edges[edge].length - 0.01), HERE).w / 2, cells = 12;
      const slab = (g, s0, s1, x, w, y0, y1, c) => parts.push(toPart(anchor, 'box', g, { s: (s0 + s1) / 2, x, y: (y0 + y1) / 2, w, h: y1 - y0, l: s1 - s0, c }));
      for (const side of [-1, 1]) slab('gate', -0.25, 0.25, side * (hw + 0.9), 0.5, -0.12, T.GATE_CLEAR + 1.2, P.gate.post);
      const cw = (hw * 2 + 2.3) / cells, tw = hw * 2 / cells;
      for (let i = 0; i < cells; i++) {
        for (let r = 0; r < 2; r++) {
          slab('gate', -0.2, 0.2, -hw - 1.15 + (i + 0.5) * cw, cw, T.GATE_CLEAR + r * 0.6, T.GATE_CLEAR + (r + 1) * 0.6, (i + r) & 1 ? banner : P.gate.light);
          slab('mark', -0.4 + r * 0.4, r * 0.4, -hw + (i + 0.5) * tw, tw, 0, T.MARK + 0.002, (i + r) & 1 ? P.gate.dark : P.gate.light);
        }
      }
    };
    gate(course.start, 0, P.gate.start);
    gate(last, course.edges[last].length, P.gate.goal);
    // 출발선 앞과 결승선 뒤의 길, 결승 뒤의 장식(맵의 finish)
    const lead = map.lead || 10, tail = map.tail || 36, startW = Course.at(course, course.start, 0, HERE).w, endW = Course.at(course, last, course.edges[last].length - 0.01, HERE).w;
    parts.push(toPart(anchorAt(course.start, 0, 0), 'box', 'scenery', { s: -lead / 2, x: 0, y: -0.41, w: startW, h: 0.8, l: lead, c: zoneOf(course.start, 0).road[0] }));
    parts.push(toPart(anchorAt(last, course.edges[last].length, 0), 'box', 'scenery', { s: tail / 2, x: 0, y: -0.41, w: endW, h: 0.8, l: tail, c: zoneOf(last, course.edges[last].length).road[0] }));
    if (map.finish && T.PREFABS[map.finish.prefab]) {
      const anchor = anchorAt(last, course.edges[last].length, 0, tail + map.finish.behind);   // 결승 뒤 길(tail)이 끝난 자리에서 behind 만큼 더 뒤(기본 경기와 같다)
      anchor.y -= 0.6;
      T.PREFABS[map.finish.prefab]((k, v) => parts.push(toPart(anchor, k, 'scenery', v)), rng, 0);
    }
    const scenery = T.build(THREE, { parts, start: -1e5, end: 1e5, chunk: 1e6, ghostable: [], spinners: [], rings: [], balloons: [] }, map);
    scene.add(scenery.group);
    scene.add(scenery.lights);
    scene.background = scenery.background;
    scene.fog = new THREE.Fog(0xffffff, 46, 170);   // 기본 경기(34~92m)보다 멀리 본다: 빠르고 굽은 길이라 앞이 보여야 한다

    // 아이템 상자: 기본 경기의 풍선(선물 상자와 줄)으로 그린다. lane 은 길 조각의 번호, row 는 그 조각 안의 순번(내가 지난 것을 숨기는 데 쓴다)
    const balloons = [];
    course.ids.forEach((id, ei) => race.boxes[id].forEach((b, i) => {
      const w = Course.toWorld(course, { edge: id, s: b.s, d: b.d }, {});
      balloons.push({ row: i, lane: ei, x: w.x, s: w.z, y: w.y + 1.45, d: 0.6, tied: w.y === 0, c: P.pickup });
    }));
    const picks = T.build(THREE, fxPlan(balloons), Object.assign({}, map, { fog: { near: 1, far: 1e9 } }));   // 먼 것을 숨기는 거리 검사는 곧은 길 전용이라 끈다
    scene.add(picks.group);

    // 장애물과 발판은 조각들을 꼭짓점 묶음(자리 + 색)으로 합쳐 그린다(조각마다 그리기 호출을 따로 쓰지 않는다)
    const group = new THREE.Group(), tint = new THREE.Color(), made = [];
    const bag = () => ({ pos: [], col: [] });
    const meshOf = (b, material, lit) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(b.pos), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(b.col), 3));
      if (lit) geo.computeVertexNormals();
      made.push(geo, material);
      return new THREE.Mesh(geo, material);
    };
    const quad = (b, c, p, q, r, t) => {
      tint.set(c);
      for (const v of [p, q, r, p, r, t]) { b.pos.push(v[0], v[1], v[2]); b.col.push(tint.r, tint.g, tint.b); }
    };
    // 길 위의 점(조각·거리·옆 자리)의 화면 좌표. 길을 따라 굽는 바닥 무늬(발판)에 쓴다
    const pt = (edge, s, d, lift) => { const w = Course.toWorld(course, { edge, s, d }, W); return [w.x, w.y + lift, -w.z]; };
    // 기준 자리 at(x·y·z·psi)에서 옆으로 dx, 앞으로 ds 옮긴 곳의 상자 모서리: a 옆(-1 왼쪽), u 높이(-1 아래 y0), k 앞뒤(-1 다가오는 쪽)
    const corner = (at, dx, ds, w, len, y0, y1) => {
      const cs = Math.cos(at.psi), sn = Math.sin(at.psi), cx = at.x + dx * cs + ds * sn, cz = -(at.z - dx * sn + ds * cs);
      return (a, u, k) => [cx + a * cs * w / 2 + k * sn * len / 2, at.y + (u > 0 ? y1 : y0), cz + a * sn * w / 2 - k * cs * len / 2];
    };
    // 상자 하나(밑면은 그리지 않는다). 면마다 바깥에서 볼 때 반시계 방향으로 돈다(앞면만 그리는 재질에서도 보인다).
    // faces 를 주면 그 면만 그린다: 1 위 · 2 뒤(다가오는 쪽) · 4 앞 · 8 왼쪽 · 16 오른쪽. 이웃 상자와 맞닿아 안으로 들어가는 면을 뺄 때 쓴다
    const TOP = 1, BACK = 2, FRONT = 4, LEFT = 8, RIGHT = 16;
    const slab = (b, c, at, dx, ds, w, len, y0, y1, faces) => {
      const K = corner(at, dx, ds, w, len, y0, y1), f = faces === undefined ? 31 : faces;
      if (f & TOP) quad(b, c, K(-1, 1, -1), K(1, 1, -1), K(1, 1, 1), K(-1, 1, 1));
      if (f & BACK) quad(b, c, K(-1, -1, -1), K(1, -1, -1), K(1, 1, -1), K(-1, 1, -1));
      if (f & FRONT) quad(b, c, K(1, -1, 1), K(-1, -1, 1), K(-1, 1, 1), K(1, 1, 1));
      if (f & LEFT) quad(b, c, K(-1, -1, 1), K(-1, -1, -1), K(-1, 1, -1), K(-1, 1, 1));
      if (f & RIGHT) quad(b, c, K(1, -1, -1), K(1, -1, 1), K(1, 1, 1), K(1, 1, -1));
    };
    // 상자의 모서리 열두 개(먹선). 장애물 하나의 윤곽이다
    const linePos = [];
    const outline = (at, w, len, y0, y1) => {
      const K = corner(at, 0, 0, w, len, y0, y1), seg = (p, q) => linePos.push(p[0], p[1], p[2], q[0], q[1], q[2]);
      for (const a of [-1, 1]) for (const u of [-1, 1]) seg(K(a, u, -1), K(a, u, 1));
      for (const a of [-1, 1]) for (const k of [-1, 1]) seg(K(a, -1, k), K(a, 1, k));
      for (const u of [-1, 1]) for (const k of [-1, 1]) seg(K(-1, u, k), K(1, u, k));
    };

    // 장애물 줄: 기본 경기와 같은 과자 모양·색으로 쌓는다(dash/track.js 의 울타리·벽·가로대와 같은 나눔). 판정 부피(높이 h0~h1, 옆 d0~d1)를 그대로 채운다.
    // 낮은 것(울타리·구덩이)은 한 묶음으로, 시야를 가릴 수 있는 큰 것(벽·가로대)은 저마다 재질을 갖는다(가까이 오면 비친다).
    // 큰 것은 바깥 면만 한 겹으로 쌓는다: 안쪽 면과 뒷면까지 그리면 비칠 때 겹겹이 섞여 덜 비친다(2027-01-02 리뷰: 0.28 로 적어도 0.5 쯤으로 보였다)
    const low = bag(), tall = [];
    for (const id of course.ids) {
      for (const row of race.rows[id]) {
        for (const o of row.parts) {
          const at = Course.toWorld(course, { edge: id, s: (o.s + o.end) / 2, d: (o.d0 + o.d1) / 2 }, {}), total = o.d1 - o.d0, len = o.end - o.s;
          const n = Math.max(1, Math.round(total / A.band)), lw = total / n;   // 칸 수와 한 칸의 폭
          if (o.type === 'pit') {
            // 구덩이: 먹색 바닥과 앞뒤의 경고 띠
            slab(low, tone.ink, at, 0, 0, total - 0.08, len, 0.012, 0.03);
            for (const side of [-1, 1]) slab(low, tone.warn, at, 0, side * (len / 2 + 0.12), total - 0.08, 0.24, 0.012, 0.036);
            continue;
          }
          const b = o.type === 'hurdle' ? low : bag();
          if (o.type === 'hurdle') {
            // 웨이퍼 울타리(뛰어넘는다): 칸마다 격자 과자 두 장 사이에 크림 한 층
            const wide = lw * 0.9, cw = wide / 4, h = o.h1 - o.h0, y1 = o.h0 + h * 0.36, y2 = o.h0 + h * 0.64;
            for (let i = 0; i < n; i++) {
              const x = -total / 2 + (i + 0.5) * lw;
              for (let j = 0; j < 4; j++) {
                slab(b, P.hurdle.wafer[(i + j) & 1], at, x - wide / 2 + (j + 0.5) * cw, 0, cw, len, o.h0, y1);
                slab(b, P.hurdle.wafer[(i + j + 1) & 1], at, x - wide / 2 + (j + 0.5) * cw, 0, cw, len, y2, o.h1);
              }
              slab(b, P.hurdle.cream, at, x, 0, wide, len, y1, y2);
            }
          } else if (o.type === 'wall') {
            // 딸기 벽돌 탑(꾹 눌러 넘거나 비킨다): 두 색 벽돌을 엇갈려 쌓고 맨 윗줄은 크림
            const layers = 5, step = (o.h1 - o.h0) / layers, cols = n * 2, wide = total / cols;   // 칸 사이를 띄우지 않고 이어 쌓는다(한 겹으로 그리려면 틈이 없어야 한다)
            for (let r = 0; r < layers; r++) for (let j = 0; j < cols; j++) {
              const faces = BACK | FRONT | (r === layers - 1 ? TOP : 0) | (j === 0 ? LEFT : 0) | (j === cols - 1 ? RIGHT : 0);
              slab(b, r === layers - 1 ? P.wall.icing : P.wall.brick[(r + j) & 1], at, -total / 2 + (j + 0.5) * wide, 0, wide, len, o.h0 + r * step, o.h0 + (r + 1) * step, faces);
            }
          } else {
            // 사탕 지팡이 가로대(밑으로 지나간다. 뛰면 걸린다): 줄무늬 막대가 기둥 둘에 걸려 있다
            const stripes = n * 4, sw = total / stripes;
            for (let i = 0; i < stripes; i++) slab(b, P.arch.bar[i & 1], at, -total / 2 + (i + 0.5) * sw, 0, sw, len, o.h0, o.h1, TOP | BACK | FRONT | (i === 0 ? LEFT : 0) | (i === stripes - 1 ? RIGHT : 0));
            for (const side of [-1, 1]) slab(b, P.arch.post, at, side * (total / 2 - 0.07), 0, 0.14, 0.14, 0, o.h0, BACK | FRONT | LEFT | RIGHT);
          }
          outline(at, o.type === 'hurdle' ? total - lw * 0.1 : total, len, o.h0, o.h1);
          if (b !== low) {
            const mat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true });   // 앞면만 그린다(바깥 면 한 겹)
            const mesh = meshOf(b, mat, true);
            mesh.renderOrder = 1;
            group.add(mesh);
            tall.push({ edge: id, s: o.s, mat });
          }
        }
      }
    }
    if (low.pos.length) group.add(meshOf(low, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), true));
    if (linePos.length) {
      const geo = new THREE.BufferGeometry(), mat = new THREE.LineBasicMaterial({ color: tone.ink });
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(linePos), 3));
      made.push(geo, mat);
      group.add(new THREE.LineSegments(geo, mat));
    }

    // 발판: 길을 따라 굽는 띠에 먹색 테두리를 두른다. 가속은 초록 바탕에 앞을 가리키는 꺾쇠, 감속은 보랏빛 바탕에 가로 줄이다(색을 못 가려도 무늬로 갈린다).
    // 무늬는 따로 묶는다(숨 쉬듯 밝아졌다 어두워진다. 움직임 줄이기 설정이면 그대로 둔다)
    const padBase = bag(), padMarks = bag(), RIM = 0.12, Y = 0.024;
    const padColor = { fast: B.green, slow: T.mix(B.purple, tone.ink, 0.35) }, markColor = { fast: tone.light, slow: T.mix(B.purple, tone.light, 0.6) };
    for (const id of course.ids) {
      for (const p of course.edges[id].pads) {
        const fast = p.kind === 'fast', L = p.d - p.w / 2, R = p.d + p.w / 2, n = Math.max(2, Math.ceil(p.len));
        for (let i = 0; i < n; i++) {
          const s0 = p.s + p.len * i / n, s1 = p.s + p.len * (i + 1) / n;
          quad(padBase, padColor[p.kind], pt(id, s0, L, Y), pt(id, s0, R, Y), pt(id, s1, R, Y), pt(id, s1, L, Y));
          for (const [d0, d1] of [[L - RIM, L], [R, R + RIM]]) quad(padBase, tone.ink, pt(id, s0, d0, Y), pt(id, s0, d1, Y), pt(id, s1, d1, Y), pt(id, s1, d0, Y));
        }
        for (const [s0, s1] of [[p.s - RIM, p.s], [p.end, p.end + RIM]]) quad(padBase, tone.ink, pt(id, s0, L - RIM, Y), pt(id, s0, R + RIM, Y), pt(id, s1, R + RIM, Y), pt(id, s1, L - RIM, Y));
        const count = Math.max(2, Math.round(p.len / 2)), pitch = p.len / count, thick = 0.5, my = Y + 0.012;
        for (let i = 0; i < count; i++) {
          const s0 = p.s + i * pitch + (pitch - thick) * 0.25;
          if (fast) {
            const tip = Math.min(0.8, pitch - thick - 0.1), inL = L + p.w * 0.16, inR = R - p.w * 0.16;
            quad(padMarks, markColor.fast, pt(id, s0, inL, my), pt(id, s0 + tip, p.d, my), pt(id, s0 + tip + thick, p.d, my), pt(id, s0 + thick, inL, my));
            quad(padMarks, markColor.fast, pt(id, s0 + tip, p.d, my), pt(id, s0, inR, my), pt(id, s0 + thick, inR, my), pt(id, s0 + tip + thick, p.d, my));
          } else quad(padMarks, markColor.slow, pt(id, s0, L + 0.3, my), pt(id, s0, R - 0.3, my), pt(id, s0 + thick, R - 0.3, my), pt(id, s0 + thick, L + 0.3, my));
        }
      }
    }
    let padMark = null;
    if (padBase.pos.length) {
      const flat = { vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
      group.add(meshOf(padBase, new THREE.MeshBasicMaterial(flat)));
      padMark = new THREE.MeshBasicMaterial(Object.assign({}, flat, { transparent: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
      group.add(meshOf(padMarks, padMark));
    }
    scene.add(group);
    return {
      scene, group, tall, scenery, picks, zoneS, padMark,
      dispose() { ribbon.dispose(); scenery.dispose(); picks.dispose(); for (const m of made) m.dispose(); }
    };
  }

  // 글자가 바뀔 때만 DOM 에 쓴다(프레임마다 같은 글자를 다시 쓰지 않는다)
  const shown = {};
  function put(id, text) { if (shown[id] !== text) { shown[id] = text; el(id).textContent = text; } }

  function toast(text, hold) { if (g) g.toast = { text, until: performance.now() + (hold || 2.5) * 1000 }; }

  // request = 대기실의 시작 요청({ seed, map, self, players, advance }). link = { net, host }(방 경기). renderer 는 기본 경기 화면의 것을 같이 쓴다.
  async function start(request, link, renderer) {
    stop();
    const map = mapOf(request.map);
    if (!map || !renderer) return false;
    const net = link ? link.net : null, guest = !!link && !link.host;
    el('runFail').classList.add('hidden');
    el('runResult').classList.add('hidden');
    UI.panel('game');
    el('runBig').textContent = map.name + ' · 카트 모드 — 길을 까는 중…';
    el('runBig').className = 'run-big small';
    const token = start.token = (start.token || 0) + 1;
    await window.JuryRunHome.rabbitSkin();
    if (token !== start.token) return false;

    const players = request.players, mine = players.findIndex((p) => p.id === request.self);   // 관전이면 -1
    const course = Course.build(map.advance), line = Line.solve(course);
    const race = Adv.createRace({ seed: request.seed, course, line, rows: map.advance.rows !== false, bump: map.advance.bump !== false, players: players.map((p) => ({ id: p.id, assist: p.bot ? Bots.ASSIST[gradeOf(p)] : 2 })), history: !!net });   // 보관(history): 방장은 늦은 입력을 되돌리는 데, 참가자는 받은 상태를 이어 계산할 때 내 토끼의 그 틱 자리를 찾는 데 쓴다
    const bots = players.filter((p) => p.bot);
    const control = !guest && bots.length ? Bots.createController(request.seed, bots.map((p) => ({ id: p.id, grade: gradeOf(p) })), race) : null;
    const view = build(course, race, map);
    const camera = new THREE.PerspectiveCamera(cam.fov, 1, 0.1, 260);

    const boxGeo = new THREE.BoxGeometry(0.5, RULES.bodyHeight, RULES.bodyLength);
    boxGeo.translate(0, RULES.bodyHeight / 2, 0);
    const actors = players.map((p) => {
      const holder = new THREE.Group(), made = window.JuryRunHome.rigFor(p);
      let body = null;
      if (made) holder.add(made.rig.object);
      else { body = new THREE.Mesh(boxGeo, new THREE.MeshLambertMaterial({ color: p.color })); holder.add(body); }
      view.scene.add(holder);
      // 이 토끼의 효과(부스터 먼지·로켓과 불꽃·방울·든 아이템·우승 색종이): 기본 경기의 그리기 코드에 토끼 하나의 상태를 넘겨 holder 밑에 그린다
      const fx = window.DashTrack.build(THREE, fxPlan(), map);
      fx.group.visible = false;
      holder.add(fx.group);
      const tag = document.createElement('div');
      tag.className = 'run-tag';
      tag.textContent = p.name;
      el('runTags').append(tag);
      const dot = document.createElement('i');
      dot.style.background = made ? made.look.fur : p.color;
      dot.style.borderColor = made ? made.look.mark : '#2b2340';
      dot.textContent = String(p.seat + 1);
      el('runProgress').append(dot);
      return { p, holder, made, body, tag, dot, animator: C.createAnimator(), a: { x: 0, y: 0, z: 0, yaw: 0 }, b: { x: 0, y: 0, z: 0, yaw: 0 }, psi: 0, off: 0, fallAt: 0,
        fx, cue: { s: 0, x: 0, y: 0 }, rocketAt: -1, doneAt: -1, roll: 0 };
    });
    if (mine >= 0) { actors[mine].dot.classList.add('is-me'); actors[mine].tag.textContent = '▲ 나'; actors[mine].tag.classList.add('is-me'); }   // 내 토끼는 발밑에 표시한다(기본 경기와 같다)

    g = {
      request, map, course, line, race, control, view, camera, renderer, actors, players, mine, boxGeo, net, guest,
      waitGo: !!net, acc: 0, last: performance.now(), psi: 0, over: false, shown: false, winAt: 0, out: [], sentAt: -99,
      held: false, boost: false, steer: 0, useItem: false, tapJump: false, tapBoost: false, sent: -1, sentTick: -9999, log: new Array(128).fill(null), lastInput: Adv.cleanInput(null),
      toast: null, count: 99, zone: '', exitArmed: 0, inputs: {}, spread: new Array(players.length).fill(0),
      bare: map.advance.rows === false, padSeen: {}, overSeen: false, heard: {}, bumpSeen: false, bumpAt: 0,
      one: [null], seen: new Set(), pickRows: new Array(course.ids.length).fill(0), sky: [0, 0, 0], speedOn: false, scrapeOn: false
    };
    clearFx();
    if (baseLabel === null) baseLabel = canvas.getAttribute('aria-label');
    canvas.setAttribute('aria-label', '카트 모드 경기 화면. 좌우 방향키로 조향하고 스페이스로 점프합니다. Shift 는 부스터(시간이 지나면 하나씩 쌓이고, 이어서 쓰면 겹쳐 더 빨라집니다), E 는 아이템입니다. 초록 가속 발판은 밟으면 빨라지고 보라 감속 발판은 밟는 동안 느려집니다. 폰에서는 화면 왼쪽을 끌어 조향하고 오른쪽을 눌러 점프하며, 부스터 단추로 부스터를 씁니다.');
    el('runBoost').classList.toggle('hidden', mine < 0);   // 관전자는 쓸 수 없으니 보이지 않는다
    el('runAssist').classList.toggle('hidden', mine < 0);
    el('runAssist').textContent = ASSIST[assist];
    el('runAgain').classList.toggle('hidden', guest);
    for (const k of Object.keys(shown)) delete shown[k];
    shown.left = 0;
    el('runBoostLeft').classList.add('hidden');
    el('runStatus').textContent = '';
    for (let i = 0; i < actors.length; i++) place(g, i, true);
    if (net) { el('runBig').textContent = '모두 준비되면 출발해요'; net.ready(); }
    renderer.compile(view.scene, camera);
    canvas.focus({ preventScroll: true });
    toast('카트 모드 — ← → 조향 · 스페이스 점프 · Shift 부스터: 쌓인 만큼, 이어 쓰면 겹쳐요 · E 아이템', 5);
    raf = requestAnimationFrame(frame);
    return true;
  }

  function stop() {
    cancelAnimationFrame(raf);
    start.token = (start.token || 0) + 1;
    if (!g) return;
    resetInput();
    for (const a of g.actors) {
      g.view.scene.remove(a.holder);
      a.fx.dispose();
      if (a.made) a.made.dispose();
      if (a.body) a.body.material.dispose();
      a.tag.remove();
      a.dot.remove();
    }
    g.view.dispose();
    g.boxGeo.dispose();
    clearFx();
    el('runBoost').classList.add('hidden');
    el('runBoostLeft').classList.add('hidden');
    el('runBoostLeft').classList.remove('is-over');
    el('runAssist').classList.add('hidden');
    el('runToast').classList.add('hidden');
    el('runStatus').textContent = '';
    if (baseLabel !== null) canvas.setAttribute('aria-label', baseLabel);
    g = null;
  }

  // ── 한 틱 ──
  // 토끼 i 의 화면 자리를 다시 잰다(틱마다). first 면 이전 자리도 같은 값으로 맞춘다(첫 틱, 순간 이동)
  function place(G, i, first) {
    const actor = G.actors[i], car = G.race.runners[i].car, x = car.ext;
    const w = Course.toWorld(G.course, car, W);
    actor.a.x = actor.b.x; actor.a.y = actor.b.y; actor.a.z = actor.b.z; actor.a.yaw = actor.b.yaw;
    actor.b.x = w.x; actor.b.y = w.y + x.y; actor.b.z = -w.z; actor.b.yaw = -(w.psi + car.theta); actor.psi = w.psi;
    if (first || Math.hypot(actor.a.x - actor.b.x, actor.a.z - actor.b.z) > 3) { actor.a.x = actor.b.x; actor.a.y = actor.b.y; actor.a.z = actor.b.z; actor.a.yaw = actor.b.yaw; }
  }

  function myInput(G) {
    // 한 틱(1/60초)보다 짧게 눌렀다 뗀 것도 잃지 않는다: 누른 순간을 적어 두었다가(tapJump·tapBoost) 다음 틱에 한 번은 누른 것으로 넣는다.
    // 프레임이 느린 기기에서는 틱이 몰아서 돌기 때문에 짧은 톡이 통째로 틱 사이에 빠질 수 있다(2027-01-01 브라우저 시험에서 확인)
    const q = { steer: G.steer, boost: G.boost || G.tapBoost, jump: G.held || G.tapJump, item: G.useItem, assist };
    G.useItem = false; G.tapJump = false; G.tapBoost = false;
    return q;
  }

  // 방 참가자는 같은 사건을 두 번 받는다: 내 쪽에서 미리 계산한 것과, 조금 뒤에 방장이 보낸 것. 같은 사건이면 한 번만 알린다(소리·안내·흔들림).
  // 판에 한 번뿐인 사건(출발·우승)은 먼저 온 쪽만, 그 밖에는 같은 종류(같은 발판·장애물)가 가까운 틱에 또 왔을 때 거른다.
  // 누름에서 바로 나오는 사건(부스터 쓰기·점프·아이템)은 사람이 빠르게 이어 누를 수 있으므로 거의 같은 틱일 때만 같은 것으로 본다
  const ONCE = { go: true, win: true }, QUICK = { boost: true, jump: true, useItem: true };
  function fresh(G, e) {
    if (!G.guest) return true;
    const key = e.type + (e.ref !== undefined ? ':' + e.ref : ''), last = G.heard[key], t = Number.isInteger(e.t) ? e.t : G.race.tick;
    if (last !== undefined && (ONCE[e.type] || Math.abs(t - last) <= (QUICK[e.type] ? 3 : 20))) return false;
    G.heard[key] = t;
    return true;
  }

  function absorb(G, events) {
    const me = G.mine >= 0 ? G.players[G.mine].id : null;
    for (const e of events) {
      if (e.type === 'over') { G.over = true; continue; }
      if (e.type !== 'go' && e.type !== 'win' && e.id !== me) continue;
      if (!fresh(G, e)) continue;
      if (e.type === 'go') { UI.sound('go'); continue; }
      if (e.type === 'win') {
        if (!G.winAt) G.winAt = performance.now();
        if (e.id === me) UI.sound('win');
        else { const w = G.players.find((p) => p.id === e.id); toast((w ? w.name : '다른 토끼') + ' 우승! 결승선까지 달려요', 3); }
        continue;
      }
      if (SOUND[e.type]) UI.sound(SOUND[e.type]);
      if (e.type === 'clear' && e.over) UI.sound('clear');
      if (e.type === 'useItem') UI.sound(e.item === 'rocket' ? 'rocket' : 'use');
      if (e.type === 'pad') {
        // 발판: 종류마다 다른 소리. 그 판에서 처음 밟을 때만 글로 알린다
        UI.sound(e.kind === 'fast' ? 'tramp' : 'shoulder');
        if (!G.padSeen[e.kind]) { G.padSeen[e.kind] = true; toast(e.kind === 'fast' ? '가속 발판 — 밟으면 잠깐 빨라져요. 부스터를 쓰는 중이면 겹쳐요' : '감속 발판 — 밟는 동안 느려져요. 비키거나 뛰어넘어요', 3); }
      }
      if (e.type === 'shoulder') {
        // 다른 토끼와 부딪혀 옆으로 밀렸다: 소리는 위의 표가 낸다. 화면은 잇달아 부딪혀도 1.5초에 한 번만 흔들고, 그 판에서 처음일 때만 글로 알린다
        const at = performance.now();
        if (at - G.bumpAt > 1500) { G.bumpAt = at; bump(); }
        if (!G.bumpSeen) { G.bumpSeen = true; toast('다른 토끼와 부딪히면 서로 옆으로 밀려요', 2); }
      }
      if (e.type === 'stumble' || e.type === 'pitFall' || e.type === 'fall') bump();
      if (e.type === 'stumble') toast(e.kind === 'arch' ? '가로대에 머리를 찧었어요 — 가로대 밑에서는 뛰지 않아요' : e.kind === 'wall' ? '벽에 걸렸어요 — 꾹 눌러 높이 뛰거나 옆으로 비켜요' : '울타리에 걸렸어요 — 뛰어넘거나 빈 칸으로 비켜요');
      else if (e.type === 'pitFall') toast('구덩이에 빠졌어요 — 꾹 눌러 건너거나 옆으로 비켜요');
      else if (e.type === 'fall') toast('길 밖으로 떨어졌어요 — 좁은 길에는 난간이 없어요');
      else if (e.type === 'pickup') toast(ITEM[e.item] + '을 받았어요 — E 또는 아이템 단추로 써요', 2);
      else if (e.type === 'block') toast('방울이 대신 막았어요', 1.5);
      else if (e.type === 'startBoost') toast('출발 부스트!', 1.5);
      else if (e.type === 'stall') toast('너무 일찍 눌렀어요 — 잠깐 늦게 출발해요', 2);
    }
  }

  function tickOnce(G) {
    const race = G.race;
    if (race.phase === 'finished') return;
    const me = G.mine >= 0 ? G.players[G.mine].id : null;
    const inputs = G.control ? G.control.inputs() : G.inputs;
    if (me) {
      const q = myInput(G), code = Adv.packInput(q);
      inputs[me] = q;
      if (G.guest) {
        G.log[race.tick & 127] = { tick: race.tick, input: q };
        G.lastInput = q;
        if (code !== G.sent) { G.sent = code; G.sentTick = race.tick; G.net.input({ t: race.tick, b: code }); }
      }
    }
    const events = race.step(inputs);
    for (let i = 0; i < G.actors.length; i++) place(G, i, false);
    absorb(G, events);
    if (G.net && !G.guest) {
      for (const e of events) G.out.push(e);
      if (race.tick - G.sentAt >= SEND_EVERY || G.over) {
        G.sentAt = race.tick;
        G.net.state(Object.assign(race.netState(), { adv: 1, tick: race.tick, ev: G.out.splice(0), over: G.over }));   // tick 은 연결 층이 순서가 뒤바뀐 상태를 거르는 데 쓴다
      }
    }
  }

  // ── 그리기 ──
  function size(G) {
    const w = canvas.clientWidth, h = canvas.clientHeight, ratio = G.renderer.getPixelRatio();
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) G.renderer.setSize(w, h, false);
    if (G.camera.aspect !== w / h) { G.camera.aspect = w / h; G.camera.updateProjectionMatrix(); }
  }

  function draw(G, now, k, dt) {
    const race = G.race, n = G.actors.length, w = canvas.clientWidth, h = canvas.clientHeight;
    const focus = G.mine >= 0 ? G.mine : (race.order.length ? race.order[0].ext.i : 0);   // 관전은 선두를 따라 본다
    // 토끼끼리는 부딪혀 옆으로 밀려나지만(규칙) 빠르게 스쳐 지나갈 때는 잠깐 겹친다. 그렇게 겹친 토끼는 화면에서만 옆으로 조금 벌려 그린다(규칙의 자리는 그대로다. 내 토끼는 옮기지 않는다)
    const want = G.spread;
    want.fill(0);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const p = race.runners[i].car, q = race.runners[j].car;
      if (p.edge !== q.edge || Math.abs(p.s - q.s) > 0.9) continue;
      const dd = q.d - p.d, gap = 0.62 - Math.abs(dd);
      if (gap <= 0) continue;
      const push = gap / 2 * (dd >= 0 ? 1 : -1);
      want[i] -= push * (i === G.mine ? 0 : j === G.mine ? 2 : 1);
      want[j] += push * (j === G.mine ? 0 : i === G.mine ? 2 : 1);
    }
    for (let i = 0; i < n; i++) {
      const actor = G.actors[i], car = race.runners[i].car, x = car.ext, a = actor.a, b = actor.b;
      let y = a.y + (b.y - a.y) * k;
      if (car.fallT > 0) { if (!actor.fallAt) actor.fallAt = now; y -= Math.min(4, (now - actor.fallAt) / 1000 * 7); } else actor.fallAt = 0;
      actor.off += (want[i] - actor.off) * Math.min(1, dt * 8);
      actor.holder.position.set(a.x + (b.x - a.x) * k + Math.cos(actor.psi) * actor.off, y, a.z + (b.z - a.z) * k + Math.sin(actor.psi) * actor.off);
      actor.holder.rotation.y = a.yaw + (b.yaw - a.yaw) * k;
      // 조향한 쪽으로 몸이 기운다(미끄러지는 동안은 더)
      actor.roll += (-(car.theta * 0.6 + (car.drifting ? Math.sign(car.theta) * 0.14 : 0)) - actor.roll) * Math.min(1, dt * 8);
      actor.holder.rotation.z = car.fallT > 0 || car.done ? 0 : actor.roll;
      const state = car.done ? 'done' : car.fallT > 0 ? 'fall' : x.rocketT > 0 || x.glide ? 'rocket' : x.stumbleT > 0 ? 'stumble' : x.air ? 'air' : race.tick < 0 ? 'idle' : 'run';
      if (actor.made) actor.made.rig.apply(actor.animator.update({ state, v: car.v, vy: x.vy, y: x.y, time: now / 1000, cause: null }, dt));
      // 효과: 부스터·미끄러지기의 먼지, 로켓과 불꽃, 방울, 남이 든 아이템(머리 위), 우승한 토끼의 색종이. 모든 토끼에게 같은 규칙으로 그린다
      const time = now / 1000, cue = actor.cue, rocket = x.rocketT > 0;
      if (!rocket) actor.rocketAt = -1; else if (actor.rocketAt < 0) actor.rocketAt = time;
      if (car.done && actor.doneAt < 0) actor.doneAt = time;
      cue.shield = x.shieldT > 0;
      cue.candy = !rocket && car.fallT <= 0 && !car.done && (car.boostT > 0 || car.drifting);
      cue.rocket = rocket;
      cue.rocketAge = rocket ? time - actor.rocketAt : undefined;
      cue.held = i === G.mine || x.item < 0 || car.done ? null : A.itemNames[x.item];
      cue.confetti = race.winner === actor.p.id && actor.doneAt >= 0 && time - actor.doneAt < 8 ? time - actor.doneAt : undefined;
      if (cue.shield || cue.candy || cue.rocket || cue.held || cue.confetti !== undefined) {
        actor.fx.group.visible = true;
        G.one[0] = cue;
        actor.fx.update({ s: 0, tick: race.tick, time, at: time, runners: G.one });
      } else if (actor.fx.group.visible) actor.fx.group.visible = false;
    }
    // 카메라: 보는 토끼의 뒤·위에서 길의 방향을 따라간다(토끼가 꺾는 각은 따라가지 않는다: 화면이 흔들리지 않게)
    const car = race.runners[focus].car, at = G.actors[focus].holder.position;
    const psi = Course.toWorld(G.course, car, W).psi;
    let turn = psi - G.psi;
    while (turn > Math.PI) turn -= 2 * Math.PI;
    while (turn < -Math.PI) turn += 2 * Math.PI;
    G.psi += turn * Math.min(1, dt * 6);
    const fx = Math.sin(G.psi), fz = -Math.cos(G.psi), ground = at.y - car.ext.y;
    G.camera.position.set(at.x - fx * cam.back, ground + cam.up, at.z - fz * cam.back);
    look.set(at.x + fx * cam.ahead, ground + cam.lookUp, at.z + fz * cam.ahead);
    G.camera.lookAt(look);
    const fov = cam.fov + (car.done ? 0 : car.ext.rocketT > 0 ? 5 : car.boostT > 0 ? 2 + 3 * Math.max(1, Adv.stackLevel(car.ext)) : 0);   // 빨라지면 시야가 넓어진다(부스터 +5, 겹칠 때마다 +3). 결승한 뒤에는 멈춘 값이 남아 있어도 넓히지 않는다
    if (Math.abs(G.camera.fov - fov) > 0.05) { G.camera.fov += (fov - G.camera.fov) * Math.min(1, dt * 5); G.camera.updateProjectionMatrix(); }
    // 카메라와 토끼 사이에 낀 벽·가로대는 비친다(내 토끼가 가려지지 않게)
    for (const o of G.view.tall) {
      const near = o.edge === car.edge && o.s < car.s + 1.5 && o.s > car.s - cam.back - 2;
      o.mat.opacity = near ? 0.28 : 1;
    }
    // 발판의 무늬가 숨 쉬듯 밝아졌다 어두워진다(화면 효과를 끈 기기에서는 그대로 둔다)
    if (G.view.padMark) { const glow = fxOn() ? 0.78 + 0.22 * Math.sin(now / 1000 * 6) : 1; if (Math.abs(G.view.padMark.opacity - glow) > 0.02) G.view.padMark.opacity = glow; }
    // 하늘색은 보는 토끼가 있는 구역을 따른다. 아이템 풍선은 흔들리고, 보는 토끼가 이미 지난 것은 숨는다
    window.DashTrack.skyAt(G.map, G.view.zoneS(car.edge, car.s), G.sky);
    G.view.scenery.background.setRGB(G.sky[0], G.sky[1], G.sky[2], THREE.SRGBColorSpace);
    G.view.scene.fog.color.copy(G.view.scenery.background);
    const here = G.course.ids.indexOf(car.edge);
    G.seen.add(here);
    for (let e = 0; e < G.pickRows.length; e++) G.pickRows[e] = e === here ? car.ext.bi : G.seen.has(e) ? 1e9 : 0;
    G.view.picks.update({ s: -1e6, tick: 0, time: now / 1000, rows: G.pickRows });
    G.renderer.render(G.view.scene, G.camera);

    // HUD
    const mineCar = G.mine >= 0 ? race.runners[G.mine].car : null, t = race.tick;
    put('runRank', (car.rank + 1) + ' / ' + n);
    put('runClock', t < 0 ? '' : (Math.min(t, car.done ? car.finishT : t) / HZ).toFixed(1) + '초');
    for (let i = 0; i < n; i++) G.actors[i].dot.style.left = (clamp((race.runners[i].car.prog || 0) / G.course.total, 0, 1) * 100).toFixed(2) + '%';
    if (mineCar) {
      const x = mineCar.ext, name = x.item >= 0 ? A.itemNames[x.item] : null;
      // 부스터: 가진 수(점)와 다음 것이 쌓이기까지 남은 시간(초. 지금 순위의 빠르기로). 가득이면 더 쌓이지 않는다
      const pips = PIPS[Math.min(PIPS.length - 1, mineCar.stored)], full = mineCar.stored >= Adv.BOOST.max;
      const cd = mineCar.done || full ? 0 : (1 - x.charge) * race.coolFor(mineCar);
      put('runStatus', '부스터 ' + pips + (mineCar.done ? '' : full ? ' · 가득' : ' · 다음 ' + cd.toFixed(1) + '초') + ' · 게이지 ' + Math.round(clamp(mineCar.gauge, 0, 1) * 100) + '%'
        + (mineCar.done ? '' : x.pad === 2 ? ' · 감속 발판' : mineCar.drifting ? ' · 미끄러지는 중' : mineCar.boostT > 0 ? (Adv.stackLevel(x) >= 2 ? ' · ' + Adv.stackLevel(x) + '겹 부스터!' : ' · 부스터!') : x.shieldT > 0 ? ' · 방울' : '') + (mineCar.draftT >= 1.5 ? ' · 바람 타는 중' : '') + (G.bare ? '' : ' · 흐름 ' + x.flow));
      const fast = fxOn() && !mineCar.done && (mineCar.boostT > 0 || x.rocketT > 0);   // 결승한 토끼는 규칙이 멈춰 부스터 값이 그대로 남는다. 효과는 끈다
      if (G.speedOn !== fast) { G.speedOn = fast; el('runSpeed').style.opacity = fast ? '0.6' : '0'; }
      if (mineCar.scraping && !G.scrapeOn) { bump(); toast('난간에 긁히면 느려져요 — 길 안쪽으로 꺾어요', 1.5); }
      G.scrapeOn = mineCar.scraping;
      put('runItemName', name ? ITEM[name] : '없음');
      if (shown.itemOff !== !name) { shown.itemOff = !name; el('runItem').setAttribute('aria-disabled', name ? 'false' : 'true'); }
      // 부스터 단추: 큰 글자는 다음 부스터가 쌓이기까지 남은 초(줄어드는 부채꼴도 같다), 가득이면 '가득'. 가진 부스터가 있으면 단추가 밝아진다
      put('runBoostCount', mineCar.done ? '–' : full ? '가득' : cd.toFixed(1));
      // 모아 둔 부스터의 수는 단추 오른쪽 위의 점으로, 쓰는 중인 부스터의 남은 시간은 단추 옆에 보인다(가장 길게 남은 것의 시간이다. 겹쳐 써도 더해지지 않는다)
      put('runBoostPips', pips);
      // 부스터가 겹친 구간(더 빠르다)에는 몇 겹인지 적고 색이 바뀐다
      const tenths = !mineCar.done && mineCar.boostT > 0 ? Math.ceil(mineCar.boostT * 10) : 0, level = tenths > 0 ? Adv.stackLevel(x) : 0, left = tenths * 8 + level;
      if (shown.left !== left) {
        if ((shown.left > 0) !== (left > 0)) el('runBoostLeft').classList.toggle('hidden', left === 0);
        if (((shown.left & 7) >= 2) !== (level >= 2)) el('runBoostLeft').classList.toggle('is-over', level >= 2);
        shown.left = left;
        if (left > 0) el('runBoostLeft').textContent = (level >= 2 ? level + '겹 부스터 ' : '부스터 ') + (tenths / 10).toFixed(1) + '초';
        if (level >= 2 && !G.overSeen) { G.overSeen = true; toast('겹친 부스터 — 겹친 동안은 더 빨라요. 여러 겹이면 더 빨라요', 3); }
      }
      const fill = mineCar.done || full ? 0 : Math.round((1 - x.charge) * 40) / 40, canUse = mineCar.stored > 0 && !mineCar.done;
      if (shown.cd !== fill) { shown.cd = fill; el('runBoost').style.setProperty('--cd', String(fill)); }
      if (shown.canUse !== canUse) {
        shown.canUse = canUse;
        el('runBoost').classList.toggle('is-ready', canUse);
      }
      // 갈림이 다가오면 한 번 알린다
      const here = Course.at(G.course, mineCar.edge, mineCar.s, HERE);
      if (here.fork >= 0 && G.zone !== mineCar.edge) {
        G.zone = mineCar.edge;
        const e = G.course.edges[mineCar.edge], short = G.course.edges[e.fork[1 - e.safe]];
        const why = short.segs.some((q) => q.surface === 'heavy') ? '무거운 바닥(부스터를 쓰면 빠르다)' : short.segs.some((q) => q.rail === false) ? '좁고 난간이 없다' : '짧다';
        toast('갈림길 — ' + (e.safe === 0 ? '왼쪽' : '오른쪽') + '이 긴 길, ' + (e.safe === 0 ? '오른쪽' : '왼쪽') + '은 짧은 길: ' + why, 4);
      }
    } else {
      put('runItemName', '관전');
      if (shown.itemOff !== true) { shown.itemOff = true; el('runItem').setAttribute('aria-disabled', 'true'); }
    }
    // 이름표: 화면 안에 있는 토끼의 머리 위
    for (let i = 0; i < n; i++) {
      const actor = G.actors[i], p = actor.holder.position;
      projected.set(p.x, i === G.mine ? p.y - race.runners[i].car.ext.y - 0.05 : p.y + 2.15, p.z).project(G.camera);
      const on = projected.z < 1 && Math.abs(projected.x) < 1.05 && Math.abs(projected.y) < 1.05;
      actor.tag.style.display = on ? 'block' : 'none';
      if (on) { actor.tag.style.left = ((projected.x + 1) / 2 * w).toFixed(1) + 'px'; actor.tag.style.top = ((1 - projected.y) / 2 * h).toFixed(1) + 'px'; }
    }
    // 큰 글자: 카운트다운과 출발
    const big = el('runBig');
    if (G.waitGo) { /* 준비 안내가 떠 있다 */ }
    else if (t < 0) {
      const left = Math.ceil(-t / HZ);
      if (left !== G.count) { G.count = left; UI.sound('count'); }
      big.textContent = String(left); big.className = 'run-big';
    } else if (t < HZ * 0.8) { big.textContent = '출발!'; big.className = 'run-big'; }
    else if (big.textContent) big.textContent = '';
    const toastEl = el('runToast');
    if (G.toast && now < G.toast.until && !G.shown) { if (toastEl.textContent !== G.toast.text) toastEl.textContent = G.toast.text; toastEl.classList.remove('hidden'); }
    else toastEl.classList.add('hidden');
  }

  function showResult(G) {
    G.shown = true;
    const race = G.race, name = (id) => G.players.find((p) => p.id === id).name;
    const me = G.mine >= 0 ? G.players[G.mine].id : null, order = race.order.map((car) => race.runners[car.ext.i]);
    const winner = race.winner !== null ? race.winner : order.length ? order[0].id : null;
    el('runResultTitle').textContent = winner === me ? '우승!' : (winner !== null ? name(winner) + ' 우승' : '경기 끝');
    el('runResultList').replaceChildren(...order.map((r) => {
      const li = document.createElement('li');
      li.textContent = name(r.id) + ' · ' + (r.car.done ? (r.car.finishT / HZ).toFixed(2) + '초' : '결승 전');
      if (r.id === me) li.className = 'is-me';
      return li;
    }));
    el('runResultNote').textContent = G.map.name + ' · 카트 모드';
    el('runToast').classList.add('hidden');
    el('runResult').classList.remove('hidden');
    const title = el('runResultTitle');
    title.tabIndex = -1;
    el('runResult').firstElementChild.scrollTop = 0;
    el('runView').scrollTop = 0;
    title.focus({ preventScroll: true });
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const G = g;
    if (!G) return;
    size(G);
    const dt = Math.min(0.1, (now - G.last) / 1000);
    G.last = now;
    if (!G.waitGo) {
      G.acc += dt;
      let n = 0;
      while (G.acc >= DT && n < 6) { tickOnce(G); G.acc -= DT; n += 1; }
      if (n >= 6) G.acc = 0;   // 오래 멈췄다 돌아오면 밀린 틱을 다 돌리지 않는다(방 경기의 참가자는 다음 상태로 맞춰진다)
    }
    draw(G, now, G.waitGo ? 1 : clamp(G.acc / DT, 0, 1), dt);
    // 끝: 모두 들어왔거나(규칙이 끝냄), 우승 뒤 기다리는 시간이 지났거나, 방장이 끝을 알렸다
    if (!G.shown && (G.race.phase === 'finished' || G.over || (G.winAt && now - G.winAt > WIN_GRACE))) {
      if (!G.over && G.net && !G.guest) { G.over = true; G.net.state(Object.assign(G.race.netState(), { adv: 1, tick: G.race.tick, ev: G.out.splice(0), over: true })); }
      G.over = true;
      showResult(G);
    }
  }

  // ── 방 경기 ──
  function onGo() { if (g) { g.waitGo = false; g.last = performance.now(); el('runBig').textContent = ''; } }
  // 참가·관전: 방장이 보낸 상태. 내가 보낸 마지막 입력을 방장이 아직 반영하지 않았으면 내 토끼는 내 쪽 계산을 그대로 둔다
  function onState(s) {
    const G = g;
    if (!G || !G.guest || !s || s.adv !== 1) return;
    const me = G.mine >= 0 ? G.players[G.mine].id : null;
    const keep = me !== null && Array.isArray(s.a) && s.a[G.mine] !== G.sentTick && G.sentTick !== -9999;
    if (!G.race.adopt(s, me, keep, (k) => { const q = G.log[k & 127]; return q && q.tick === k ? q.input : G.lastInput; })) return;
    if (Array.isArray(s.ev)) absorb(G, s.ev.filter((e) => e && typeof e === 'object' && typeof e.type === 'string'));
    if (s.over === true) G.over = true;
  }
  // 방장: 참가자의 입력. 참가자가 누른 틱(t)으로 그 토끼만 되돌려 다시 계산한다
  function onInput(id, i) {
    if (!g || g.guest || !i || typeof i !== 'object') return;
    g.race.applyLate(id, i.t, Adv.unpackInput(i.b));
  }
  function onLeave(id) { if (g && !g.guest) g.race.applyLate(id, g.race.tick, null); }

  // ── 조작 ──
  const active = () => !!g && UI.current() === 'game';
  const SIDE = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 }, sideDown = [];
  const JUMP = new Set(['Space']), BOOST = new Set(['ShiftLeft', 'ShiftRight', 'ArrowUp', 'KeyW']), USE = new Set(['KeyE', 'Enter', 'KeyX']);
  const down = new Set();
  let drag = null, press = null;
  const isBoost = (code) => BOOST.has(code);
  const isJump = (code) => JUMP.has(code);
  const anyDown = (test) => [...down].some(test);
  // 부스터 입력은 두 곳에서 온다: 키와 부스터 단추(손가락마다 따로 센다). 어느 하나라도 눌려 있으면 누른 것이다
  const btnIds = new Set();
  let btnKey = false;
  function syncBoost(pressedNow) {
    const button = btnIds.size > 0 || btnKey;
    el('runBoost').classList.toggle('is-down', button);
    if (!g) return;
    g.boost = button || anyDown(isBoost);
    if (pressedNow) g.tapBoost = true;
  }
  const keySteer = () => (sideDown.length ? SIDE[sideDown[sideDown.length - 1]] : 0);
  function resetInput() {
    sideDown.length = 0; down.clear(); drag = null; press = null; btnIds.clear(); btnKey = false;
    el('runBoost').classList.remove('is-down');   // 누른 채 창이 바뀌면 떼는 신호가 오지 않는다. 눌린 모양과 입력이 남지 않게 함께 지운다
    if (g) { g.steer = 0; g.held = false; g.boost = false; g.useItem = false; g.tapJump = false; g.tapBoost = false; }
    el('runStick').classList.remove('on');
  }
  function item() { if (g && g.mine >= 0) g.useItem = true; }
  function cycleAssist() {
    assist = (assist + 2) % 3;   // 켬 → 약하게 → 끔 → 켬
    el('runAssist').textContent = ASSIST[assist];
    toast(assist === 2 ? '길잡이 켬 — 가장자리와 갈림길에서 도와줘요(짧은 길로는 못 가요)' : assist === 1 ? '길잡이 약하게 — 가장자리에서만 도와줘요' : '길잡이 끔 — 도움이 없어요. 난간 없는 길에서는 떨어질 수 있어요', 3);
  }
  window.addEventListener('keydown', (e) => {
    if (!active() || e.repeat) return;
    const onButton = e.target && e.target.tagName === 'BUTTON' && (e.code === 'Space' || e.code === 'Enter');
    if (e.code in SIDE) { sideDown.push(e.code); if (!drag) g.steer = keySteer(); e.preventDefault(); }
    else if (isJump(e.code) && !onButton) { down.add(e.code); g.held = true; g.tapJump = true; e.preventDefault(); }
    else if (isBoost(e.code) && !onButton) { down.add(e.code); syncBoost(true); e.preventDefault(); }
    else if (USE.has(e.code) && !onButton) { item(); e.preventDefault(); }
    else if (e.code === 'KeyG') cycleAssist();
  });
  window.addEventListener('keyup', (e) => {
    const i = sideDown.indexOf(e.code);
    if (i >= 0) { sideDown.splice(i, 1); if (g && !drag) g.steer = keySteer(); return; }
    if (!down.delete(e.code) || !g) return;
    if (isJump(e.code)) g.held = press !== null || anyDown(isJump);
    if (isBoost(e.code)) syncBoost(false);
  });
  window.addEventListener('blur', resetInput);
  // 화면 왼쪽(45%)을 누르고 좌우로 끌면 조향, 그 밖을 누르면 점프(누르고 있는 동안 꾹)
  canvas.addEventListener('pointerdown', (e) => {
    if (!active()) return;
    const rect = canvas.getBoundingClientRect();
    if (e.clientX - rect.left < rect.width * 0.45 && !drag) {
      drag = { id: e.pointerId, x: e.clientX };
      const stick = el('runStick');
      stick.style.left = (e.clientX - rect.left) + 'px';
      stick.style.top = (e.clientY - rect.top) + 'px';
      el('runStickKnob').style.transform = 'translateX(0)';
      stick.classList.add('on');
    } else if (!press) { press = e.pointerId; g.held = true; g.tapJump = true; }
  });
  window.addEventListener('pointermove', (e) => {
    if (!g || !drag || e.pointerId !== drag.id) return;
    const dx = clamp(e.clientX - drag.x, -56, 56);
    g.steer = Math.abs(dx) < 6 ? 0 : dx / 56;
    el('runStickKnob').style.transform = 'translateX(' + dx + 'px)';
  });
  const release = (e) => {
    if (drag && e.pointerId === drag.id) { drag = null; if (g) g.steer = keySteer(); el('runStick').classList.remove('on'); }
    if (press === e.pointerId) { press = null; if (g) g.held = anyDown(isJump); }
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  const boostBtn = el('runBoost');
  boostBtn.addEventListener('pointerdown', (e) => { if (active()) { btnIds.add(e.pointerId); syncBoost(true); e.preventDefault(); } });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) boostBtn.addEventListener(type, (e) => { if (btnIds.delete(e.pointerId)) syncBoost(false); });
  boostBtn.addEventListener('keydown', (e) => { if (active() && (e.code === 'Space' || e.code === 'Enter') && !e.repeat) { btnKey = true; syncBoost(true); } });
  boostBtn.addEventListener('keyup', (e) => { if ((e.code === 'Space' || e.code === 'Enter') && btnKey) { btnKey = false; syncBoost(false); } });
  el('runAssist').addEventListener('click', () => { if (active()) { cycleAssist(); canvas.focus({ preventScroll: true }); } });

  // × 를 실수로 눌러 경기를 잃지 않도록 경기 중에는 한 번 더 눌러야 나간다(기본 경기와 같다). 나가도 되면 참
  function exit() {
    if (!g || g.over || performance.now() - g.exitArmed < 2500) return true;
    g.exitArmed = performance.now();
    canvas.focus({ preventScroll: true });
    toast('한 번 더 누르면 경기에서 나가요', 2.5);
    return false;
  }

  window.JuryRunAdvance = { cam, can, start, stop, exit, item, onGo, onState, onInput, onLeave, active: () => !!g, guest: () => !!g && g.guest, get game() { return g; } };
})();

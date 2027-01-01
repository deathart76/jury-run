// 카트 모드(advance) 경기 화면 (작업 순서 18단계, advance-plan.md 4부).
// 기본 경기 화면(game/race.js)과 같은 캔버스·같은 HUD 요소를 쓰되, 규칙은 core/dash-advance.js 가 돌린다. 기본 경기의 코드와 상태는 건드리지 않는다.
//   혼자 달리기  이 기기에서만 돈다(나 + 봇).
//   방(방장)     이 기기가 규칙을 돌리고 3틱마다 상태를 모두에게 보낸다. 참가자의 입력은 참가자가 누른 틱으로 되돌려 인정한다(applyLate).
//   방(참가·관전) 같은 시드로 같은 경기를 이 기기에서도 돌린다: 내 토끼는 내 입력으로 바로 움직이고(예측), 남의 토끼는 받은 상태에서 마지막 입력으로 이어 계산한다.
//                방장이 내 마지막 입력까지 반영한 상태를 보내오면 그것으로 맞춘다(adopt).
// 조작: 조향 ← → / A D, 점프 스페이스, 부스터 Shift / ↑ / W(짧게 누르면 쓰기, 굽은 길에서 길게 누르면 미끄러지기), 아이템 E / Enter / X, 길잡이 단계 G.
//       폰: 화면 왼쪽을 좌우로 끌어 조향, 오른쪽을 눌러 점프, 부스터·아이템 단추.
// 첫 구현의 한계: 장애물 그림은 맵의 색을 쓴 단순한 상자다(기본 경기의 과자 모양 조각이 아니다). 연출 카메라·피격 예고·레인별 난이도는 이 모드에 없다.
(function () {
  'use strict';
  const UI = window.JuryUI, C = window.DashCharacter, el = UI.el;
  const Core = window.DashCore, Adv = window.DashAdvance, Bots = window.DashAdvanceBots, Course = window.KartCourse, Line = window.KartLine;
  if (!Adv || !Bots || !Course || !Line || !window.KartRibbonMesh) return;   // 모듈이 빠져 있으면 붙지 않는다(기본 경기는 그대로 돈다)
  const { RULES, DT, HZ } = Core, A = Adv.RULES;
  const canvas = el('runCanvas');
  const ITEM = { shield: '방울', candy: '사탕', rocket: '로켓' };
  const ASSIST = ['길잡이 끔', '길잡이 약하게', '길잡이 켬'];
  const SOUND = { jump: 'jump', land: 'land', pitFall: 'fall', fall: 'fall', respawn: 'respawn', pickup: 'pickup', block: 'block', boost: 'dash', startBoost: 'dash', stumble: 'trip', finish: 'finish' };
  const SEND_EVERY = 3;        // 방장이 상태를 보내는 간격(틱)
  const WIN_GRACE = 20000;     // 우승자가 정해진 뒤 나머지를 기다리는 시간(ms)
  const cam = { back: 5.8, up: 3.1, ahead: 9, lookUp: 1.0, fov: 62 };
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const W = {}, HERE = {}, look = new THREE.Vector3(), projected = new THREE.Vector3();
  let g = null, raf = 0, assist = 2, baseLabel = null;

  // 카트 모드로 달릴 맵: 고른 맵에 advance 코스가 있으면 그 맵, 없으면 코스가 있는 첫 맵(지금은 한 종뿐이다)
  const mapOf = (id) => window.DashMaps.list.find((m) => m.id === id && m.advance) || window.DashMaps.list.find((m) => m.advance) || null;
  const can = () => !!mapOf(null);
  const gradeOf = (p) => clamp(p.grade | 0, 0, 7);

  // ── 만들기 ──
  function box(group, geo, mat, ink, w, h, len, at, up) {
    const m = new THREE.Mesh(geo, mat);
    m.scale.set(w, h, len);
    m.position.set(at.x, at.y + up + h / 2, -at.z);
    m.rotation.y = -at.psi;
    if (ink) m.add(new THREE.LineSegments(ink.geo, ink.mat));
    group.add(m);
    return m;
  }

  function build(course, race, map) {
    const T = window.DashTrack, tone = map.tone, B = tone.body, L = tone.light;
    const scene = new THREE.Scene();
    const sky = new THREE.Color(T.mix(L, B.blue, 0.22));
    scene.background = sky;
    scene.fog = new THREE.Fog(sky, 40, 150);
    scene.add(new THREE.HemisphereLight(map.light.sky, map.light.ground, 1.05));
    const sun = new THREE.DirectionalLight(map.light.sun, 0.65);
    sun.position.set(30, 60, 20);
    scene.add(sun);
    const ribbon = window.KartRibbonMesh.build(THREE, course, {
      road: [T.mix(L, B.pink, 0.16), T.mix(L, B.pink, 0.3)], heavy: [T.mix(B.orange, tone.ink, 0.2), T.mix(B.orange, tone.ink, 0.36)],
      rail: tone.shade, edge: tone.warn, wedge: B.yellow
    });
    ribbon.group.scale.z = -1;   // 코스의 z(출발 방향)는 화면의 -z 다
    scene.add(ribbon.group);

    const group = new THREE.Group(), unit = new THREE.BoxGeometry(1, 1, 1);
    const ink = { geo: new THREE.EdgesGeometry(unit), mat: new THREE.LineBasicMaterial({ color: tone.ink }) };
    const mats = {
      hurdle: new THREE.MeshLambertMaterial({ color: B.yellow }), pit: new THREE.MeshBasicMaterial({ color: tone.ink }),
      post: new THREE.MeshLambertMaterial({ color: L }), box: new THREE.MeshLambertMaterial({ color: B.purple })
    };
    const own = [];     // 시야를 가릴 수 있는 큰 것(벽·가로대)은 저마다 재질을 갖는다(가까이 오면 비친다)
    const tall = [];
    for (const id of course.ids) {
      for (const row of race.rows[id]) {
        for (const o of row.parts) {
          const at = Course.toWorld(course, { edge: id, s: (o.s + o.end) / 2, d: (o.d0 + o.d1) / 2 }, {}), w = o.d1 - o.d0 - 0.08, len = o.end - o.s;
          if (o.type === 'pit') box(group, unit, mats.pit, null, w, 0.04, len, at, 0.01);
          else if (o.type === 'hurdle') box(group, unit, mats.hurdle, ink, w, o.h1, len, at, 0);
          else {
            const mat = new THREE.MeshLambertMaterial({ color: o.type === 'wall' ? B.pink : B.red, transparent: true });
            own.push(mat);
            const m = o.type === 'wall' ? box(group, unit, mat, ink, w, o.h1, len, at, 0) : box(group, unit, mat, ink, w, 0.4, len, at, o.h0);
            tall.push({ edge: id, s: o.s, mat });
            if (o.type === 'arch') for (const d of [o.d0 + 0.07, o.d1 - 0.07]) box(group, unit, mats.post, null, 0.12, o.h0, 0.12, Course.toWorld(course, { edge: id, s: (o.s + o.end) / 2, d }, {}), 0);
            m.renderOrder = 1;
          }
        }
      }
      for (const b of race.boxes[id]) {
        const m = box(group, unit, mats.box, ink, 0.5, 0.5, 0.5, Course.toWorld(course, { edge: id, s: b.s, d: b.d }, {}), 0.45);
        m.userData.spin = true;
      }
    }
    // 결승선: 길을 가로지르는 띠
    const last = course.ids.find((id) => !course.edges[id].fork && (course.edges[id].to === null || course.edges[id].to === undefined));
    if (last) {
      const e = course.edges[last], at = Course.toWorld(course, { edge: last, s: e.length - 0.3, d: 0 }, {});
      box(group, unit, mats.post, null, Course.at(course, last, e.length - 0.3, HERE).w, 0.03, 0.6, at, 0.015);
    }
    scene.add(group);
    return {
      scene, group, tall,
      dispose() { ribbon.dispose(); unit.dispose(); ink.geo.dispose(); ink.mat.dispose(); for (const m of Object.values(mats)) m.dispose(); for (const m of own) m.dispose(); }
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
    const race = Adv.createRace({ seed: request.seed, course, line, players: players.map((p) => ({ id: p.id, assist: p.bot ? Bots.ASSIST[gradeOf(p)] : 2 })), history: !!net && !guest });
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
      const tag = document.createElement('div');
      tag.className = 'run-tag';
      tag.textContent = p.name;
      el('runTags').append(tag);
      const dot = document.createElement('i');
      dot.style.background = made ? made.look.fur : p.color;
      dot.style.borderColor = made ? made.look.mark : '#2b2340';
      dot.textContent = String(p.seat + 1);
      el('runProgress').append(dot);
      return { p, holder, made, body, tag, dot, animator: C.createAnimator(), a: { x: 0, y: 0, z: 0, yaw: 0 }, b: { x: 0, y: 0, z: 0, yaw: 0 }, psi: 0, off: 0, fallAt: 0 };
    });
    if (mine >= 0) actors[mine].dot.classList.add('is-me');

    g = {
      request, map, course, line, race, control, view, camera, renderer, actors, players, mine, boxGeo, net, guest,
      waitGo: !!net, acc: 0, last: performance.now(), psi: 0, over: false, shown: false, winAt: 0, out: [], sentAt: -99,
      held: false, boost: false, steer: 0, useItem: false, tapJump: false, tapBoost: false, sent: -1, sentTick: -9999, log: new Array(128).fill(null), lastInput: Adv.cleanInput(null),
      toast: null, count: 99, zone: '', exitArmed: 0, inputs: {}, spread: new Array(players.length).fill(0)
    };
    if (baseLabel === null) baseLabel = canvas.getAttribute('aria-label');
    canvas.setAttribute('aria-label', '카트 모드 경기 화면. 좌우 방향키로 조향하고 스페이스로 점프합니다. Shift 는 부스터, E 는 아이템입니다. 폰에서는 화면 왼쪽을 끌어 조향하고 오른쪽을 눌러 점프합니다.');
    el('runBoost').classList.remove('hidden');
    el('runAssist').classList.toggle('hidden', mine < 0);
    el('runAssist').textContent = ASSIST[assist];
    el('runAgain').classList.toggle('hidden', guest);
    for (const k of Object.keys(shown)) delete shown[k];
    el('runStatus').textContent = '';
    for (let i = 0; i < actors.length; i++) place(g, i, true);
    if (net) { el('runBig').textContent = '모두 준비되면 출발해요'; net.ready(); }
    renderer.compile(view.scene, camera);
    canvas.focus({ preventScroll: true });
    toast('카트 모드 — ← → 조향 · 스페이스 점프 · Shift 부스터 · E 아이템', 5);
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
      if (a.made) a.made.dispose();
      if (a.body) a.body.material.dispose();
      a.tag.remove();
      a.dot.remove();
    }
    g.view.dispose();
    g.boxGeo.dispose();
    el('runBoost').classList.add('hidden');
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

  function absorb(G, events) {
    const me = G.mine >= 0 ? G.players[G.mine].id : null;
    for (const e of events) {
      if (e.type === 'go') { UI.sound('go'); continue; }
      if (e.type === 'win') { if (!G.winAt) G.winAt = performance.now(); if (e.id === me) UI.sound('win'); continue; }
      if (e.type === 'over') { G.over = true; continue; }
      if (e.id !== me) continue;
      if (SOUND[e.type]) UI.sound(SOUND[e.type]);
      if (e.type === 'clear' && e.over) UI.sound('clear');
      if (e.type === 'useItem') UI.sound(e.item === 'rocket' ? 'rocket' : 'use');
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
    // 차끼리는 서로 막지 않는다. 겹쳐 달리는 토끼는 화면에서만 옆으로 조금 벌려 그린다(규칙의 자리는 그대로다. 내 토끼는 옮기지 않는다)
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
      const state = car.done ? 'done' : car.fallT > 0 ? 'fall' : x.rocketT > 0 || x.glide ? 'rocket' : x.stumbleT > 0 ? 'stumble' : x.air ? 'air' : race.tick < 0 ? 'idle' : 'run';
      if (actor.made) actor.made.rig.apply(actor.animator.update({ state, v: car.v, vy: x.vy, y: x.y, time: now / 1000, cause: null }, dt));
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
    const fov = cam.fov + (car.boostT > 0 || car.ext.rocketT > 0 ? 5 : 0);
    if (Math.abs(G.camera.fov - fov) > 0.05) { G.camera.fov += (fov - G.camera.fov) * Math.min(1, dt * 5); G.camera.updateProjectionMatrix(); }
    // 카메라와 토끼 사이에 낀 벽·가로대는 비친다(내 토끼가 가려지지 않게)
    for (const o of G.view.tall) {
      const near = o.edge === car.edge && o.s < car.s + 1.5 && o.s > car.s - cam.back - 2;
      o.mat.opacity = near ? 0.28 : 1;
    }
    for (const m of G.view.group.children) if (m.userData.spin) m.rotation.y += dt * 2;
    G.renderer.render(G.view.scene, G.camera);

    // HUD
    const mineCar = G.mine >= 0 ? race.runners[G.mine].car : null, t = race.tick;
    put('runRank', (car.rank + 1) + ' / ' + n);
    put('runClock', t < 0 ? '' : (Math.min(t, car.done ? car.finishT : t) / HZ).toFixed(1) + '초');
    for (let i = 0; i < n; i++) G.actors[i].dot.style.left = (clamp((race.runners[i].car.prog || 0) / G.course.total, 0, 1) * 100).toFixed(2) + '%';
    if (mineCar) {
      const x = mineCar.ext, name = x.item >= 0 ? A.itemNames[x.item] : null;
      put('runStatus', '부스터 ' + '●'.repeat(mineCar.stored) + '○'.repeat(Math.max(0, 2 - mineCar.stored)) + ' · 게이지 ' + Math.round(clamp(mineCar.gauge, 0, 1) * 100) + '%'
        + (mineCar.drifting ? ' · 미끄러지는 중' : mineCar.boostT > 0 ? ' · 부스터!' : x.shieldT > 0 ? ' · 방울' : '') + ' · 흐름 ' + x.flow);
      put('runItemName', name ? ITEM[name] : '없음');
      if (shown.itemOff !== !name) { shown.itemOff = !name; el('runItem').setAttribute('aria-disabled', name ? 'false' : 'true'); }
      put('runBoostCount', String(mineCar.stored));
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
      projected.set(p.x, p.y + 2.15, p.z).project(G.camera);
      const on = projected.z < 1 && Math.abs(projected.x) < 1.05 && Math.abs(projected.y) < 1.05 && i !== G.mine;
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
  const keySteer = () => (sideDown.length ? SIDE[sideDown[sideDown.length - 1]] : 0);
  function resetInput() {
    sideDown.length = 0; down.clear(); drag = null; press = null;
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
    else if (JUMP.has(e.code) && !onButton) { down.add(e.code); g.held = true; g.tapJump = true; e.preventDefault(); }
    else if (BOOST.has(e.code)) { down.add(e.code); g.boost = true; g.tapBoost = true; e.preventDefault(); }
    else if (USE.has(e.code) && !onButton) { item(); e.preventDefault(); }
    else if (e.code === 'KeyG') cycleAssist();
  });
  window.addEventListener('keyup', (e) => {
    const i = sideDown.indexOf(e.code);
    if (i >= 0) { sideDown.splice(i, 1); if (g && !drag) g.steer = keySteer(); return; }
    if (!down.delete(e.code) || !g) return;
    if (JUMP.has(e.code)) g.held = press !== null || [...down].some((c) => JUMP.has(c));
    if (BOOST.has(e.code)) g.boost = [...down].some((c) => BOOST.has(c)) || el('runBoost').classList.contains('is-down');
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
    if (press === e.pointerId) { press = null; if (g) g.held = [...down].some((c) => JUMP.has(c)); }
  };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  const boostBtn = el('runBoost');
  const boostSet = (on) => { boostBtn.classList.toggle('is-down', on); if (g) { g.boost = on || [...down].some((c) => BOOST.has(c)); if (on) g.tapBoost = true; } };
  boostBtn.addEventListener('pointerdown', (e) => { if (active()) { boostSet(true); e.preventDefault(); } });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) boostBtn.addEventListener(type, () => boostSet(false));
  boostBtn.addEventListener('keydown', (e) => { if (active() && (e.code === 'Space' || e.code === 'Enter') && !e.repeat) boostSet(true); });
  boostBtn.addEventListener('keyup', (e) => { if (e.code === 'Space' || e.code === 'Enter') boostSet(false); });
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

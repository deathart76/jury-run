// 경기 화면(작업 순서 11단계).
// 대기실이 넘긴 시작 요청({ seed, mode, self, players })으로 한 판을 만들어 달린다.
//   혼자 달리기  이 기기에서만 돈다(사람은 나 하나, 나머지는 봇).
//   방(방장)     이 기기가 규칙을 돌리고 3틱(0.05초)마다 상태를 모두에게 보낸다. 참가자의 입력은 도착한 틱에 적용한다.
//   방(참가·관전) 규칙을 돌리지 않는다. 받은 상태 두 장 사이를 이어 그리고, 누른 것만 방장에게 보낸다.
//   코스는 시드로 정해지므로 보내지 않고 각자 만든다. 내 토끼를 미리 움직여 보이는 예측은 아직 없다(누른 뒤 왕복 지연만큼 늦게 뛴다).
//   - 레인은 달리는 수만큼만 만든다. 코어가 정한 레인 구간(snapshot.lanes)을 트랙 그리기에 그대로 넘긴다.
//   - 규칙은 60Hz 고정 틱으로 돌고, 화면은 두 틱 사이를 이어 그린다.
//   - 조작: 점프는 화면 누르기·스페이스·↑·W, 아이템은 버튼·E·Shift·Enter·X.
// 카메라 자리는 JuryRunRace.cam 으로 바꿔 볼 수 있다(주소에 ?tune=1 을 붙이면 화면에 조절 칸이 나온다).
(function () {
  'use strict';
  const UI = window.JuryUI, C = window.DashCharacter, el = UI.el;
  const { RULES, DT, HZ } = window.DashCore;
  const lerp = (a, b, k) => a + (b - a) * k;
  const secs = (n) => Math.round(n / HZ * 10) / 10 + '초';

  // 카메라: 내 토끼 뒤·위에서 따라간다. back·up 은 토끼에서 물러난 거리와 높이, ahead·lookUp 은 바라보는 곳, side 는 토끼의 좌우 자리를 따라가는 정도.
  // 토끼가 커 보이게 미리보기(물러남 6.4, 높이 3.3)보다 당겼다(화면 리뷰 2026-12-21: 자기 토끼가 한눈에 보여야 한다. 몸 크기는 바꾸지 않는다).
  const GHOST_RANGE = 14;   // 내 토끼 앞 이 거리(m) 안의 큰 장애물은 무조건 비친다(카메라 쪽으로는 카메라까지)
  const SEND_EVERY = 3;   // 방장이 상태를 보내는 간격(틱). 3틱 = 0.05초
  const cam = { back: 5.0, up: 2.7, ahead: 9, lookUp: 1.2, fov: 62, side: 1, speedFov: 1.4 };

  const ITEMS = { shield: '방울', candy: '사탕', floss: '솜사탕', balloon: '풍선', rocket: '로켓', banana: '바나나', coconut: '코코넛', top: '팽이', battery: '건전지', bomb: '폭탄', dice: '주사위' };
  const FIX = { hurdle: '울타리는 꾹 눌러 높게', pit: '구덩이는 꾹 눌러 건너기', wall: '벽은 꾹 눌러 높게', window: '창틀은 톡 짧게', ring: '고리는 톡 짧게', arch: '머리 위 막대는 뛰지 않기', spinner: '회전 막대는 박자를 보고', tramp: '트램펄린은 밟고 지나가기', meteor: '유성 구덩이는 꾹 눌러 건너기', ram: '돌진하는 불량 토끼는 뛰어넘기' };
  const WARN = { gust: '돌풍 — 지나는 동안 느려져요', mist: '안개 — 점프가 조금 늦게 나가요', sun: '땡볕 — 속도가 잘 안 붙어요', meteor: '유성! 꾹 눌러 건너세요', hurdle: '울타리가 떨어져요 — 꾹 눌러 넘기', arch: '막대가 떨어져요 — 뛰지 마세요', ram: '불량 토끼 돌진 — 뛰어넘으세요',
    banana: '바나나 껍질 — 뛰어넘으세요', coconut: '코코넛이 날아와요', top: '팽이가 굴러와요', battery: '건전지 번개가 와요', floss: '솜사탕이 날아와요', bomb: '머리에 폭탄! 곧 터져요' };
  const HIT = { slip: '미끄러졌어요 — ' + secs(RULES.slipTicks) + ' 동안 점프 불가', confuse: '팽이에 맞았어요 — 톡이 높게, 꾹이 낮게', stun: '멈칫! 잠깐 점프와 아이템 불가' };
  const DICE = { 1: '주사위 1 — 꽝! 멈칫', 2: '주사위 2 — 꽝! 느려져요', 3: '주사위 3 — 다음 점프가 아주 높아요', 4: '주사위 4 — 빨라져요', 5: '주사위 5 — 방울 한 번', 6: '주사위 6 — 날아가요' };

  let renderer = null, scene = null, camera = null;
  const canvas = el('runCanvas');
  const look = new THREE.Vector3(), projected = new THREE.Vector3();
  let game = null, raf = 0;

  function ensureRenderer() {
    if (renderer) return true;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    } catch (error) {
      return false;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(cam.fov, 1, 0.1, 140);
    return true;
  }

  function fail(text) {
    el('gameSoon').textContent = text;
    el('runFail').classList.remove('hidden');
    UI.panel('game');
  }

  async function start(request, link) {
    stop();
    const net = link ? link.net : null, guest = !!link && !link.host;
    el('runFail').classList.add('hidden');
    el('runResult').classList.add('hidden');
    if (!ensureRenderer()) { fail('이 브라우저에서는 경기 화면을 그릴 수 없어요(WebGL 을 쓸 수 없습니다).'); return; }
    const map = window.DashMaps.get(window.DashMaps.DEFAULT);
    UI.panel('game');
    el('runBig').textContent = '코스를 만드는 중…';
    el('runBig').className = 'run-big small';
    // 코스를 만드는 동안(0.2~0.9초) 안내가 먼저 보이게 한 박자 쉰다.
    await new Promise((r) => setTimeout(r, 30));
    await window.JuryRunHome.rabbitSkin();

    const players = request.players;
    const course = window.DashCore.generateCourse(request.seed, map.course);
    // 자리 번호 순으로 왼쪽 레인부터 선다. 참가·관전은 규칙을 돌리지 않는다(방장이 보내 주는 상태를 그린다).
    const race = guest ? null : window.DashCore.createRace({ seed: request.seed, players: players.map((p) => ({ id: p.id })), course, shuffleLanes: false });
    const first = race ? race.snapshot() : null;
    // 길이 가진 레인 구간: 달리는 수만큼, 가운데부터(코어와 같은 식).
    const lanes = first ? first.lanes : { first: Math.floor((RULES.lanes - players.length) / 2), count: players.length };
    const plan = window.DashTrack.layout(course, map, lanes);
    const track = window.DashTrack.build(THREE, plan, map);
    scene.add(track.group);
    scene.add(track.lights);
    scene.fog = track.fog;
    scene.background = track.background;
    const bots = players.filter((p) => p.bot);
    const control = race && bots.length ? window.DashBots.createController(request.seed, bots.map((p) => ({ id: p.id, grade: p.grade })), race.course) : null;

    // 토끼들. 캐릭터를 못 세우면 판정 크기의 상자로 선다.
    const boxGeo = new THREE.BoxGeometry(RULES.laneWidth * 0.25, RULES.bodyHeight, RULES.bodyLength);
    boxGeo.translate(0, RULES.bodyHeight / 2, 0);
    const actors = players.map((p) => {
      const holder = new THREE.Group();
      const made = window.JuryRunHome.rigFor(p);
      let box = null;
      if (made) holder.add(made.rig.object);
      else { box = new THREE.Mesh(boxGeo, new THREE.MeshLambertMaterial({ color: p.color })); holder.add(box); }
      scene.add(holder);
      const tag = document.createElement('div');
      tag.className = 'run-tag';
      el('runTags').append(tag);
      const dot = document.createElement('i');
      dot.style.background = made ? made.look.fur : p.color;
      dot.style.borderColor = made ? made.look.mark : '#2b2340';
      dot.textContent = String(p.seat + 1);
      el('runProgress').append(dot);
      return { p, holder, made, box, tag, dot, animator: C.createAnimator(), last: 0, dropY: null, dropV: 0, cue: { x: 0, y: 0, s: 0 } };
    });
    const mine = players.findIndex((p) => p.id === request.self);   // 관전이면 -1

    game = {
      request, map, race, course, track, plan, control, actors, mine, boxGeo, net, guest,
      waitGo: !!net, sentAt: -99, out: [], remote: new Map(), gotAt: 0, sentHeld: false,
      prev: first, snap: first, acc: 0, last: 0, fresh: true,
      held: false, useItem: false, toast: null, known: new Map(), warned: new Set(), dice: new Map(),
      rows: new Array(RULES.lanes).fill(0), broke: new Array(RULES.lanes).fill(null),
      shift: window.DashTrack.center(),   // 코어의 x 를 화면의 x 로: 길이 화면 가운데에 오게 옮긴 만큼
      winAt: null, shown: false,
    };
    if (mine >= 0) actors[mine].dot.classList.add('is-me');
    el('runAgain').classList.toggle('hidden', guest);
    if (net) { el('runBig').textContent = '모두 준비되면 출발해요'; net.ready(); }
    renderer.compile(scene, camera);
    canvas.focus({ preventScroll: true });
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    cancelAnimationFrame(raf);
    if (!game) return;
    scene.remove(game.track.group);
    scene.remove(game.track.lights);
    game.track.dispose();
    for (const a of game.actors) {
      scene.remove(a.holder);
      if (a.made) a.made.dispose();
      if (a.box) a.box.material.dispose();
      a.tag.remove();
      a.dot.remove();
    }
    game.boxGeo.dispose();
    game = null;
  }

  function failText(e) {
    const id = Number(String(e.ref).slice(1));
    const hz = String(e.ref)[0] === 'h' ? game.known.get(id) : null;
    const o = hz ? { type: hz.shape || hz.type } : game.course.obstacles.find((x) => x.id === id);
    const what = e.type === 'pitFall' ? '구덩이에 빠졌어요' : e.how === 'bonk' ? '머리를 찧었어요' : e.how === 'bounce' ? '벽에 튕겼어요' : e.how === 'break' ? '고리를 부쉈어요' : '걸려 넘어졌어요';
    const fix = o && FIX[o.type];
    return what + (fix ? ' — ' + fix : '');
  }
  const say = (text, tick, hold, urgent) => { game.toast = { text, tick, hold: hold || 3, urgent: !!urgent }; };

  // 사건 가운데 내 토끼에게 일어난 것을 안내문으로 바꾼다(주사위 눈은 누구 것이든 머리 위에 띄운다).
  function absorb(events) {
    const g = game, mineId = g.mine >= 0 ? g.actors[g.mine].p.id : null;
    for (const e of events) {
      if (e.type === 'dice') {
        g.dice.set(e.id, { value: e.value, time: e.tick / HZ });
        if (e.id === mineId) say(DICE[e.value], e.tick, 3);
      }
      if (e.id !== mineId) continue;
      if (e.type === 'pickup' && !(g.toast && g.toast.urgent && e.tick - g.toast.tick < g.toast.hold * HZ)) say((ITEMS[e.item] || e.item) + ' 획득', e.tick, 2);
      else if (e.type === 'stumble' || e.type === 'pitFall') say(failText(e), e.tick, 3.5, true);
      else if (e.type === 'status' && HIT[e.status] && String(e.ref)[0] !== 'd') say(HIT[e.status], e.tick, 3, true);
      else if (e.type === 'block') say('방울이 막았어요', e.tick, 2);
      else if (e.type === 'rage') say('분노! 4초 동안 더 빨라져요', e.tick, 2.5);
    }
  }
  // 내 레인 앞에 새로 예고된 방해물과 나를 노리는 아이템을 한 번씩 알린다.
  function warn() {
    const g = game;
    for (const h of g.snap.hazards) if (!g.known.has(h.id)) g.known.set(h.id, h);
    if (g.mine < 0) return;
    const p = g.snap.players[g.mine];
    for (const h of g.snap.hazards) {
      if (g.warned.has(h.id)) continue;
      g.warned.add(h.id);
      if (WARN[h.shape || h.type] && h.lanes.includes(p.lane) && h.s + h.length > p.s) say(WARN[h.shape || h.type], g.snap.tick, 2.5, true);
    }
    for (const shot of g.snap.shots) {
      if (g.warned.has('s' + shot.id)) continue;
      g.warned.add('s' + shot.id);
      if (shot.target === p.id && WARN[shot.kind]) say(WARN[shot.kind], g.snap.tick, 2.5, true);
    }
    for (const bomb of g.snap.bombs) {
      if (bomb.boomed || g.warned.has('b' + bomb.id) || bomb.target !== p.id) continue;
      g.warned.add('b' + bomb.id);
      say(WARN.bomb, g.snap.tick, 3.5, true);
    }
  }

  function stepOnce() {
    const g = game, snap = g.snap;
    const inputs = g.control ? g.control.inputs(snap) : {};
    g.actors.forEach((a, i) => {
      if (a.p.bot) return;
      if (i === g.mine) { inputs[a.p.id] = { jump: g.held, item: g.useItem }; g.useItem = false; return; }
      // 다른 사람: 마지막으로 받은 누름 상태를 쓴다. 아이템은 한 번 쓰고 지운다.
      const r = g.remote.get(a.p.id);
      inputs[a.p.id] = { jump: !!(r && r.jump), item: !!(r && r.item) };
      if (r) r.item = false;
    });
    const events = g.race.step(inputs);
    absorb(events);
    for (const e of events) g.out.push(e);
    g.prev = snap;
    g.snap = g.race.snapshot();
    warn();
  }

  // 참가·관전: 방장이 보낸 상태를 받는다.
  function receive(state) {
    const g = game;
    if (!g || !g.guest || !state || !Array.isArray(state.players) || state.players.length !== g.actors.length) return;
    g.prev = g.snap || state;
    g.snap = state;
    g.gotAt = performance.now();
    absorb(Array.isArray(state.events) ? state.events : []);
    warn();
  }

  function frame(now) {
    if (!game) return;
    raf = requestAnimationFrame(frame);
    const g = game;
    const dt = Math.min(0.1, (now - g.last) / 1000 || 0);
    g.last = now;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
    }
    let k;
    if (g.guest) {
      // 누른 것이 바뀌었을 때만 보낸다(순서가 보장되는 연결이라 다시 보내지 않아도 된다).
      if (g.mine >= 0 && (g.held !== g.sentHeld || g.useItem)) { g.net.input({ jump: g.held, item: g.useItem }); g.sentHeld = g.held; g.useItem = false; }
      if (!g.snap) return;
      k = Math.min(1, (now - g.gotAt) / (SEND_EVERY * DT * 1000));
    } else {
      if (!g.waitGo) {
        g.acc += dt;
        let guard = 0;
        while (g.acc >= DT && guard++ < 12) { stepOnce(); g.acc -= DT; }
        if (guard >= 12) g.acc = 0;
      }
      // 방장: 3틱마다(마지막 상태는 반드시) 모두에게 보낸다. 그 사이에 생긴 사건을 함께 싣는다.
      if (g.net && (g.snap.tick - g.sentAt >= SEND_EVERY || (g.snap.phase === 'finished' && !g.sentLast))) {
        g.net.state(Object.assign({}, g.snap, { events: g.out }));
        g.sentAt = g.snap.tick; g.out = []; g.sentLast = g.snap.phase === 'finished';
      }
      k = g.acc / DT;
    }
    const a = g.prev, b = g.snap, at = lerp(a.time, b.time, k);
    let me = null;
    b.players.forEach((p, i) => {
      const q = a.players[i], actor = g.actors[i];
      const s = lerp(q.s, p.s, k), x = lerp(q.x, p.x, k) - g.shift;
      let y = lerp(q.y, p.y, k), vy = p.vy;
      if (g.fresh) { actor.animator = C.createAnimator(); actor.dropY = null; actor.last = at; }
      const step = Math.max(0, at - actor.last);
      actor.last = Math.max(actor.last, at);
      // 공중에서 결승한 토끼는 코어가 더 움직이지 않는다. 화면에서 내려앉힌다.
      if (p.state === 'done') {
        if (actor.dropY === null) { actor.dropY = y; actor.dropV = Math.min(0, p.vy); }
        ({ y: actor.dropY, vy: actor.dropV } = C.settle(actor.dropY, actor.dropV, step));
        y = actor.dropY; vy = actor.dropV;
      } else actor.dropY = null;
      actor.holder.position.set(x, y, -s);
      if (actor.made) actor.made.rig.apply(actor.animator.update({ state: p.state, v: p.v, vy, y, time: at }, step));
      const rolled = g.dice.get(p.id);
      Object.assign(actor.cue, { id: p.id, held: p.item || null, rage: p.rageUntil > at, x, y, s, drunk: p.drunkUntil > at, tired: p.tiredUntil > at, slip: p.slipUntil > at, stun: p.stunUntil > at, confuse: p.confuseUntil > at,
        shield: p.shield > 0, candy: p.candyUntil > at, balloon: p.balloonUntil > at, rocket: p.state === 'rocket', slow: p.slowUntil > at, bigJump: p.bigJumpUntil > at,
        dice: rolled && at >= rolled.time ? { value: rolled.value, age: at - rolled.time } : null });
      g.rows[p.lane] = p.rows;
      g.broke[p.lane] = p.broke;
      if (i === g.mine) me = { p, s, x, y };
    });
    // 관전: 선두를 따라간다.
    if (!me) { const lead = Math.max(0, b.players.findIndex((p) => p.id === b.ranks[0])), h0 = g.actors[lead].holder.position; me = { p: b.players[lead], s: -h0.z, x: h0.x, y: h0.y, watching: true }; }
    g.fresh = false;

    camera.fov = cam.fov + Math.max(0, me.p.v - RULES.baseSpeed) * cam.speedFov;
    camera.position.set(me.x * cam.side, cam.up + Math.max(0, me.y) * 0.35, -(me.s - cam.back));
    look.set(me.x * cam.side, cam.lookUp + Math.max(0, me.y) * 0.3, -(me.s + cam.ahead));
    camera.updateProjectionMatrix();
    camera.lookAt(look);

    const cues = g.actors.map((x) => x.cue);
    // 내 토끼 둘레의 큰 장애물은 무조건 비친다(휴대폰에서 장애물 뒤가 안 보인다는 지적과 사용자가 제안한 단순한 규칙, 2026-12-22).
    g.track.update({ s: me.s, tick: b.tick, time: now / 1000, ghost: true, camBack: cam.back, camH: cam.up, ghostRange: GHOST_RANGE, rows: g.rows, broke: g.broke, at, hazards: b.hazards,
      boss: b.boss && a.boss ? Object.assign({}, b.boss, { s: lerp(a.boss.s, b.boss.s, k) }) : b.boss, runners: cues,
      shots: b.shots.map((x) => ({ kind: x.kind, k: (at - x.firedAt) / Math.max(DT, x.hitAt - x.firedAt), from: cues.find((c) => c.id === x.from), to: cues.find((c) => c.id === x.target) })),
      bombs: b.bombs.map((x) => ({ boomed: x.boomed, left: x.boomAt - at, age: at - x.boomAt, at: cues.find((c) => c.id === x.target), s: x.s, x: x.lane === null ? null : window.DashTrack.laneX(x.lane) })) });
    renderer.render(scene, camera);
    hud(g, a, b, at, me, w, h);
  }

  function hud(g, a, b, at, me, w, h) {
    const count = b.players.length, rank = b.ranks.indexOf(me.p.id) + 1;
    el('runRank').textContent = me.watching ? '관전 중' : rank + '위 / ' + count;
    el('runClock').textContent = b.time.toFixed(1) + '초';
    // 진행 띠: 출발에서 결승까지 참가자마다 점 하나.
    g.actors.forEach((actor, i) => { actor.dot.style.left = (Math.max(0, Math.min(1, b.players[i].s / g.plan.length)) * 100).toFixed(2) + '%'; });
    // 아이템 칸
    const item = me.watching ? null : me.p.item;
    el('runItem').disabled = !item || b.phase !== 'racing';
    el('runItemName').textContent = item ? ITEMS[item] || item : '없음';
    // 상태이상
    const ill = [['stun', '멈칫'], ['slip', '미끄러짐'], ['confuse', '혼란'], ['drunk', '안개'], ['tired', '땡볕'], ['slow', '느려짐']].filter(([n]) => me.p[n + 'Until'] > at).map(([n, word]) => word + ' ' + (me.p[n + 'Until'] - at).toFixed(1) + '초');
    for (const bomb of b.bombs) if (!bomb.boomed && bomb.target === me.p.id) ill.push('폭탄 ' + Math.max(0, bomb.boomAt - at).toFixed(1) + '초');
    el('runStatus').textContent = ill.join(' · ');
    // 안내
    const toast = g.toast && b.tick - g.toast.tick < g.toast.hold * HZ ? g.toast.text : '';
    el('runToast').textContent = toast;
    el('runToast').classList.toggle('hidden', !toast);
    // 큰 글자: 3·2·1, GO!
    const big = el('runBig');
    if (b.phase === 'countdown') { big.textContent = String(Math.max(1, Math.ceil(b.countdown))); big.className = 'run-big'; }
    else if (b.phase === 'racing' && b.tick < 0.8 * HZ) { big.textContent = 'GO!'; big.className = 'run-big'; }
    else big.textContent = '';
    // 이름표: 내 토끼에는 항상, 결승한 토끼에는 등수를.
    g.actors.forEach((actor, i) => {
      const p = b.players[i], done = p.finishTime !== null, mineTag = i === g.mine;
      if (!done && !mineTag) { actor.tag.style.display = 'none'; return; }
      projected.set(actor.holder.position.x, actor.holder.position.y + 2.15, actor.holder.position.z).project(camera);
      const on = projected.z < 1 && Math.abs(projected.x) < 1.05 && Math.abs(projected.y) < 1.05;
      actor.tag.style.display = on ? 'block' : 'none';
      if (!on) return;
      actor.tag.textContent = done ? (b.ranks.indexOf(p.id) + 1) + '등' : '▼ 나';
      actor.tag.classList.toggle('is-me', mineTag);
      actor.tag.style.left = ((projected.x + 1) / 2 * w).toFixed(1) + 'px';
      actor.tag.style.top = ((1 - projected.y) / 2 * h).toFixed(1) + 'px';
    });
    // 결과: 우승자가 정해지고 2.5초 뒤, 또는 내가 들어온 뒤에 띄운다.
    if (b.phase === 'finished' && g.winAt === null) g.winAt = performance.now();
    if (g.winAt !== null && !g.shown && performance.now() - g.winAt > 2500) showResult(g, b);
  }

  function showResult(g, b) {
    g.shown = true;
    const name = (id) => g.actors.find((x) => x.p.id === id).p.name;
    const mineId = g.mine >= 0 ? g.actors[g.mine].p.id : null;
    el('runResultTitle').textContent = b.winner === mineId ? '우승!' : name(b.winner) + ' 우승';
    el('runResultList').replaceChildren(...b.ranks.map((id) => {
      const p = b.players.find((x) => x.id === id), li = document.createElement('li');
      li.textContent = name(id) + ' · ' + (p.finishTime !== null ? p.finishTime.toFixed(2) + '초' : Math.round(p.s) + 'm');
      if (id === mineId) li.className = 'is-me';
      return li;
    }));
    el('runResult').classList.remove('hidden');
    el('runAgain').focus();
  }

  // ── 조작 ──
  const racing = () => !!game && UI.current() === 'game';
  const JUMP = new Set(['Space', 'ArrowUp', 'KeyW']), ITEM = new Set(['KeyE', 'ShiftLeft', 'ShiftRight', 'Enter', 'KeyX']);
  window.addEventListener('keydown', (e) => {
    if (!racing() || e.repeat) return;
    const onButton = e.target && e.target.tagName === 'BUTTON';
    if (JUMP.has(e.code)) { if (onButton && e.code === 'Space') return; game.held = true; e.preventDefault(); }
    else if (ITEM.has(e.code)) { if (onButton && e.code === 'Enter') return; game.useItem = true; e.preventDefault(); }
  });
  window.addEventListener('keyup', (e) => { if (game && JUMP.has(e.code)) game.held = false; });
  canvas.tabIndex = 0;
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (e) => { if (!game) return; game.held = true; e.preventDefault(); });
  const release = () => { if (game) game.held = false; };
  window.addEventListener('pointerup', release);
  window.addEventListener('pointercancel', release);
  window.addEventListener('blur', release);
  el('runItem').addEventListener('click', () => { if (game) game.useItem = true; canvas.focus({ preventScroll: true }); });

  function leave(toLobby) {
    const guest = !!game && game.guest;
    stop();
    el('runResult').classList.add('hidden');
    // 참가·관전은 혼자 대기실로 돌아갈 수 없다(방장이 데려간다). 나가면 방에서 나간다.
    if (toLobby && !guest && window.JuryRunLobby.back()) return;
    window.JuryRunHome.home();
  }
  el('runExit').onclick = () => leave(true);
  el('runAgain').onclick = () => leave(true);
  el('runHome').onclick = () => leave(false);
  UI.onPanel((id) => { if (id !== 'game') stop(); });

  // 카메라 조절 칸(?tune=1). 값을 바꿔 보며 자리를 정하는 용도다.
  if (new URLSearchParams(location.search).get('tune') === '1') {
    const box = document.createElement('div');
    box.className = 'run-tune';
    for (const [key, lo, hi, stepBy] of [['back', 2, 9, 0.1], ['up', 1, 6, 0.1], ['ahead', 2, 20, 0.5], ['lookUp', 0, 3, 0.1], ['fov', 40, 90, 1], ['side', 0, 1, 0.05]]) {
      const label = document.createElement('label'), input = document.createElement('input'), out = document.createElement('output');
      input.type = 'range'; input.min = lo; input.max = hi; input.step = stepBy; input.value = cam[key];
      out.textContent = cam[key];
      input.oninput = () => { cam[key] = Number(input.value); out.textContent = input.value; };
      label.append(key, input, out);
      box.append(label);
    }
    el('runView').append(box);
  }

  window.JuryRunRace = { cam, start, stop, get game() { return game; } };
  window.JuryRunLobby.onStart = (request) => { start(request); return true; };
  // 방: 시작 알림을 받으면 각자 경기 화면을 만들고 준비를 알린다. 캐릭터는 대기실에서 받아 둔 것을 쓴다.
  window.JuryRunLobby.onNetStart = (info, net, selfId, model) => {
    const players = info.players.map((p) => { const seat = p.bot ? null : model.find(p.id); return Object.assign({}, p, { character: seat ? seat.character : null }); });
    start({ seed: info.seed, mode: info.mode, self: selfId, players }, { net, host: selfId === 'host' });
  };
  window.JuryRunLobby.onGo = () => { if (game) { game.waitGo = false; game.last = performance.now(); } };
  window.JuryRunLobby.onState = receive;
  window.JuryRunLobby.onInput = (id, i) => { if (!game || !i || typeof i !== 'object') return; const r = game.remote.get(id) || {}; game.remote.set(id, { jump: i.jump === true, item: r.item === true || i.item === true }); };
  window.JuryRunLobby.onLeave = (id) => { if (game) game.remote.set(id, { jump: false, item: false }); };
  window.JuryRunLobby.onNetBack = () => { stop(); el('runResult').classList.add('hidden'); };
})();

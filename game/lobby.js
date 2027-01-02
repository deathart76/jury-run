// 게임 대기실(작업 순서 15단계).
// 참가자 전원을 한 장면에 세우고, 방장이 자리(빈자리 / 봇과 수준)를 정하고, ready 뒤 방장이 시작한다.
// 여덟 명 고정이 아니다. 빈자리는 레인을 만들지 않으므로 시작할 때 넘기는 명단에는 달리는 쪽(사람과 봇)만 들어간다.
//
// 두 부분으로 나뉜다.
//   Model  자리 여덟 개의 상태와 규칙. 화면을 모른다. 방장 쪽에서만 바꾸고, 접속(network)이 붙으면 이 상태를 그대로 나눠 준다.
//   화면    Model 을 그려 주고 버튼을 잇는다.
// 지금은 접속 없이 이 기기 혼자 방장인 방만 연다(방 만들기, 혼자 달리기). 다른 사람이 들어오는 길은 Model 의 join·leave·setReady 로 이미 나 있다.
// 시작하면 JuryRunLobby.onStart({ seed, mode, players }) 를 부른다. 경기 화면(11단계)이 이 함수를 채운다.
// 대기실에 있는 동안 JuryRunLobby.onPrepare({ seed, count }) 로 다음 판 시드와 달리는 수를 알린다(경기 화면이 코스·트랙을 미리 만든다).
// seedHint 는 홈에서 미리 뽑아 둔 첫 시드다. 대기실이 열릴 때 한 번 이어받는다.
//   players: [{ id, name, seat, color, bot, grade(봇만), character(사람만) }]  자리 번호 순. 이 순서대로 왼쪽 레인부터 선다.
(function () {
  'use strict';
  const UI = window.JuryUI, C = window.DashCharacter, el = UI.el;
  const SEATS = 8;
  const MIN_RUNNERS = 2;   // 혼자 달리는 경기는 시작하지 않는다. 봇을 모두 빼면 막는다
  const FORCE_AFTER = 5 * 60 * 1000;   // ready 하지 않은 참가자를 이만큼 기다리면 방장이 그냥 시작할 수 있다
  const BOT_NAMES = ['연습 토끼 1', '연습 토끼 2', '연습 토끼 3', '연습 토끼 4', '연습 토끼 5', '연습 토끼 6', '연습 토끼 7', '연습 토끼 8'];
  // 봇 수준은 1~8 로 보이고 클수록 잘한다. 코어의 등급은 0 이 가장 잘하므로 뒤집는다.
  const gradeOf = (level) => SEATS - level;
  const LEVEL_WORD = ['', '아주 느긋', '느긋', '조금 느긋', '보통', '조금 빠름', '빠름', '아주 빠름', '최고'];
  // 혼자 달릴 때 처음 놓는 봇의 수준. 섞어서 놓는다.
  const SOLO_LEVELS = [5, 3, 7, 2, 6, 4, 8];

  // ── Model ──
  function createModel(now) {
    const seats = Array.from({ length: SEATS }, (_, seat) => ({ seat, kind: 'empty' }));
    const model = {
      seats,
      mode: 'room',          // 'room' 방, 'solo' 혼자 달리기
      humans: () => seats.filter((s) => s.kind === 'human'),
      runners: () => seats.filter((s) => s.kind !== 'empty'),
      find: (id) => seats.find((s) => s.kind === 'human' && s.id === id) || null,
      // 사람이 들어온다. 고른 자리(색)가 비었거나 봇이면 그 자리에, 사람이 있으면 가장 앞의 빈 자리(없으면 봇 자리)에 앉힌다.
      // 돌려주는 값은 앉은 자리 번호, 자리가 없으면 -1.
      join(person) {
        const free = (s) => s.kind !== 'human';
        let seat = Number.isInteger(person.seat) && seats[person.seat] && free(seats[person.seat]) ? person.seat : -1;
        if (seat < 0) seat = seats.findIndex((s) => s.kind === 'empty');
        if (seat < 0) seat = seats.findIndex((s) => s.kind === 'bot');
        if (seat < 0) return -1;
        seats[seat] = {
          seat, kind: 'human', id: person.id, name: person.name, host: person.host === true,
          character: person.character || { kind: 'rabbit' }, ready: false, since: now(),
        };
        return seat;
      },
      // 대기실에서 이름·자리(색)를 바꾼다. 옮길 자리에 다른 사람이 있으면 거짓. 봇이 있던 자리면 봇이 빠진다. 바꾸면 준비가 풀린다.
      update(id, next) {
        const s = model.find(id);
        if (!s) return false;
        if (Number.isInteger(next.seat) && next.seat !== s.seat) {
          const target = seats[next.seat];
          if (!target || target.kind === 'human') return false;
          seats[s.seat] = { seat: s.seat, kind: 'empty' };
          s.seat = next.seat;
          seats[next.seat] = s;
        }
        if (typeof next.name === 'string' && next.name) s.name = next.name;
        if (next.character) s.character = next.character;
        if (!s.host) { s.ready = false; s.since = now(); }
        return true;
      },
      leave(id) {
        const s = model.find(id);
        if (!s) return false;
        seats[s.seat] = { seat: s.seat, kind: 'empty' };
        return true;
      },
      setReady(id, on) {
        const s = model.find(id);
        if (!s || s.host) return false;
        s.ready = on === true;
        if (!s.ready) s.since = now();   // 기다린 시간은 ready 를 푼 때부터 다시 센다
        return true;
      },
      setBot(seat, level) {
        const s = seats[seat];
        if (!s || s.kind === 'human' || !(level >= 1 && level <= SEATS)) return false;
        seats[seat] = { seat, kind: 'bot', id: 'bot-' + (seat + 1), name: BOT_NAMES[seat], level };
        return true;
      },
      setEmpty(seat) {
        const s = seats[seat];
        if (!s || s.kind === 'human') return false;
        seats[seat] = { seat, kind: 'empty' };
        return true;
      },
      fillBots(levels) {
        let k = 0;
        for (const s of seats.slice()) if (s.kind === 'empty') model.setBot(s.seat, levels ? levels[k++ % levels.length] : 4);
      },
      clearBots() {
        for (const s of seats.slice()) if (s.kind === 'bot') model.setEmpty(s.seat);
      },
      // 방장이 시작할 수 있는가. 방장을 뺀 사람이 모두 ready 이거나, ready 하지 않은 사람을 5분 넘게 기다렸으면 된다.
      // forceIn 은 강제 시작까지 남은 시간(ms). 기다리는 사람이 없으면 0.
      startState() {
        const tooFew = model.runners().length < MIN_RUNNERS;
        const waiting = model.humans().filter((s) => !s.host && !s.ready);
        if (!waiting.length) return { ok: !tooFew, tooFew, forced: false, waiting: [], forceIn: 0 };
        const forceIn = Math.max(0, Math.max(...waiting.map((s) => s.since)) + FORCE_AFTER - now());
        return { ok: forceIn === 0 && !tooFew, tooFew, forced: forceIn === 0, waiting, forceIn };
      },
      // 경기가 끝나 대기실로 돌아오면 전원의 ready 를 푼다.
      resetReady() {
        for (const s of model.humans()) { s.ready = false; s.since = now(); }
      },
      // 시작할 때 넘기는 명단. 달리는 쪽만, 자리 번호 순.
      players() {
        return model.runners().map((s) => (s.kind === 'bot'
          ? { id: s.id, name: s.name, seat: s.seat, color: UI.colors[s.seat][1], bot: true, grade: gradeOf(s.level) }
          : { id: s.id, name: s.name, seat: s.seat, color: UI.colors[s.seat][1], bot: false, character: s.character }));
      },
    };
    return model;
  }

  // ── 장면: 달리는 쪽 전원을 두 줄로 세운다 ──
  // 렌더러는 이것 하나다(참가자마다 돌려 보기를 띄우지 않는다). 끌면 모두가 제자리에서 함께 돈다.
  const stage = (function () {
    const canvas = el('lobbyCanvas'), tags = el('lobbyTags');
    let renderer = null, scene = null, camera = null, raf = 0, running = false, yaw = 0, drag = null, rabbitSkin = null;
    const rabbitBuilt = C.build(C.rabbit());
    const actors = new Map();   // 자리 번호 → { key, group, rig, materials, texture, animator, tag, floor, ready }
    const SPACING = 1.3, ROW_BACK = 1.5, ROW_UP = 0.62;

    function ensure() {
      if (renderer) return true;
      try {
        renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
      } catch (error) {
        return false;
      }
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);
      scene.add(new THREE.HemisphereLight('#ffffff', '#ffd9e8', 1.9));
      const sun = new THREE.DirectionalLight('#fff4e0', 1.4);
      sun.position.set(2, 5, 4);
      scene.add(sun);
      canvas.style.touchAction = 'pan-y';
      canvas.style.cursor = 'grab';
      canvas.addEventListener('pointerdown', (e) => { drag = e.clientX; canvas.setPointerCapture(e.pointerId); });
      canvas.addEventListener('pointermove', (e) => { if (drag === null) return; yaw += (e.clientX - drag) * 0.012; drag = e.clientX; });
      const up = () => { drag = null; };
      canvas.addEventListener('pointerup', up);
      canvas.addEventListener('pointercancel', up);
      return true;
    }

    // 그 자리에 세울 모습이 바뀌었는지 가리는 열쇠.
    const keyOf = (s, look) => s.kind + '|' + (s.kind === 'human' ? s.name + '|' + (s.character.kind === 'rabbit' ? 'r' : s.character.kind + s.character.image.dataUrl.length + ':' + (s.character.earBand !== false)) : '') + '|' + look.fur + look.mark;
    const lookOf = (s) => (s.kind === 'human' ? C.lookFor(s.name, s.seat, window.JuryRunHome.rollOf(s.name.normalize('NFC').trim())) : C.lookFor('', s.seat));

    function drop(seat) {
      const a = actors.get(seat);
      if (!a) return;
      scene.remove(a.group);
      a.rig.dispose();
      for (const m of Object.values(a.materials)) m.dispose();
      a.texture.dispose();
      a.floor.geometry.dispose(); a.floor.material.dispose();
      a.tag.remove();
      actors.delete(seat);
    }

    function build(s, look) {
      let built = rabbitBuilt, image = null;
      if (s.kind === 'human' && s.character.kind !== 'rabbit') {
        // 받은 캐릭터는 같은 검사기로 다시 세운다. 실패하면 기본 토끼로 선다.
        try {
          const ch = s.character;
          built = ch.kind === 'skin' ? C.load({ kind: 'skin', image: ch.image, earBand: ch.earBand }) : C.load({ kind: 'model', model: ch.model, image: ch.image });
          if (ch.kind === 'model' && window.JuryRunHome.visibleShare(built, ch.image) < window.JuryRunHome.VISIBLE_MIN) throw Error('빈 그림');
          image = ch.image;
        } catch (error) {
          built = rabbitBuilt; image = null;
        }
      }
      if (!image) {
        if (!rabbitSkin) return null;
        built = C.builtFor(look);   // 이름 이스터에그의 옷·소품이 있으면 그 모델, 없으면 기본 토끼
        image = C.dressLook(rabbitSkin.rgba, look);
      }
      const texture = C.textureFrom(THREE, image.rgba, image.width, image.height);
      const materials = C.materials(THREE, texture);
      const rig = C.toThree(THREE, built, materials.skin, materials.plain, materials.outline, materials.overlay);
      const group = new THREE.Group();
      const floor = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.5, 0.06, 32), new THREE.MeshLambertMaterial({ color: look.mark }));
      floor.position.y = -0.03;
      const turn = new THREE.Group();   // 캐릭터만 돈다(받침은 그대로)
      turn.add(rig.object);
      group.add(floor, turn);
      const tag = document.createElement('div');
      tag.className = 'lobby-tag';
      tags.append(tag);
      return { group, turn, rig, materials, texture, floor, tag, animator: C.createAnimator() };
    }

    // 달리는 쪽을 자리 번호 순으로 두 줄에 놓는다. 앞줄 넷, 뒷줄은 한 단 높이고 반 칸 어긋나게.
    function sync(model, selfId) {
      if (!ensure()) return;
      const runners = model.runners();
      for (const seat of Array.from(actors.keys())) if (!runners.some((s) => s.seat === seat)) drop(seat);
      const frontCount = Math.min(4, runners.length), backCount = runners.length - frontCount;
      runners.forEach((s, i) => {
        const look = lookOf(s), key = keyOf(s, look);
        let a = actors.get(s.seat);
        if (!a || a.key !== key) {
          drop(s.seat);
          a = build(s, look);
          if (!a) return;
          a.key = key;
          scene.add(a.group);
          actors.set(s.seat, a);
        }
        const back = i >= frontCount, k = back ? i - frontCount : i, n = back ? backCount : frontCount;
        // 뒷줄이 앞줄과 같은 수면 반 칸 어긋나게 놓아 앞줄 사이로 보이게 한다. 수가 다르면 가운데 맞춤만으로 어긋난다.
        a.group.position.set((k - (n - 1) / 2) * SPACING + (back && backCount === frontCount ? SPACING / 2 : 0), back ? ROW_UP : 0, back ? -ROW_BACK : 0);
        a.back = back;
        // 봇과 방장은 준비를 누르지 않는다. 환호하는 것은 준비 완료를 누른 참가자뿐이다.
        a.ready = s.kind === 'human' && !s.host && s.ready === true;
        a.settled = s.kind === 'bot' || s.host === true || a.ready;
        a.tag.classList.toggle('is-ready', a.settled);
        a.tag.classList.toggle('is-back', back);
        a.tag.classList.toggle('is-me', s.kind === 'human' && s.id === selfId);
        a.tag.innerHTML = '';
        const num = document.createElement('b');
        num.textContent = String(s.seat + 1);
        num.style.background = look.fur;
        num.style.borderColor = look.mark;
        const name = document.createElement('span');
        name.textContent = s.name;
        const state = document.createElement('small');
        state.textContent = s.kind === 'bot' ? '봇 ' + s.level : s.host ? '방장' : s.ready ? '준비 완료' : '준비 중';
        a.tag.append(num, name, state);
      });
      frame.count = runners.length;
      frame.rows = backCount > 0 ? 2 : 1;
      frame.width = Math.max(frontCount, backCount);
    }
    const frame = { count: 0, rows: 1, width: 1 };

    function draw(time, dt) {
      const w = canvas.clientWidth || 300, h = canvas.clientHeight || 200;
      if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      }
      // 줄 전체가 화면에 들어오게 물러선다. 가로가 좁으면 더 물러선다.
      const span = Math.max(1.6, frame.width * SPACING + 0.9), tall = frame.rows === 2 ? 2.9 : 1.9;
      const half = Math.tan((camera.fov / 2) * Math.PI / 180);
      const dist = Math.max(span / 2 / (half * camera.aspect), tall / 2 / half) + 1.2;
      const midY = frame.rows === 2 ? 0.95 : 0.58, midZ = frame.rows === 2 ? -ROW_BACK / 2 : 0;
      camera.position.set(0, midY + 0.9, midZ + dist);
      camera.lookAt(0, midY, midZ);
      const v = new THREE.Vector3(), placed = [];
      for (const a of actors.values()) {
        // 캐릭터의 앞면은 −Z 다. 카메라(+Z)를 보게 반 바퀴 돌려 둔다.
        a.turn.rotation.y = Math.PI + yaw;
        a.rig.apply(a.animator.update({ state: a.ready ? 'cheer' : 'idle', v: 0, vy: 0, y: 0, time }, dt));
        // 앞줄의 이름표는 발밑에, 뒷줄은 머리 위에 둔다(뒷줄의 발밑은 앞줄에 가린다).
        v.set(a.group.position.x, a.group.position.y + (a.back ? 1.62 : -0.12), a.group.position.z).project(camera);
        placed.push({ a, x: (v.x + 1) / 2 * w, y: (1 - v.y) / 2 * h });
      }
      placeTags(placed, w, h);
      renderer.render(scene, camera);
    }
    // 이름표를 캔버스 안에 가두고, 같은 줄에서 서로 겹치지 않게 벌린다. 줄 전체가 들어가지 않으면 번호만 남긴다(이름은 아래 자리 목록에 있다).
    const TAG_GAP = 4;
    function placeTags(list, w, h) {
      const ROWS = [list.filter((p) => !p.a.back), list.filter((p) => p.a.back)];
      const tagsBox = tags;
      // 읽기를 먼저 모두 하고 쓴다(매 프레임 배치를 되풀이해 계산하지 않게).
      for (const p of list) { p.w = p.a.tag.offsetWidth; p.h = p.a.tag.offsetHeight; }
      const tooWide = ROWS.some((row) => row.reduce((sum, p) => sum + p.w + TAG_GAP, -TAG_GAP) > w - 4);
      if (tooWide !== tagsBox.classList.contains('is-compact')) { tagsBox.classList.toggle('is-compact', tooWide); return; }   // 다음 프레임에 새 폭으로 다시 잡는다
      for (const row of ROWS) {
        row.sort((l, r) => l.x - r.x);
        for (let i = 0; i < row.length; i++) {
          const p = row[i], half = p.w / 2;
          p.x = Math.max(half + 2, Math.min(w - half - 2, p.x));
          if (i > 0) p.x = Math.max(p.x, row[i - 1].x + (row[i - 1].w + p.w) / 2 + TAG_GAP);
        }
        for (let i = row.length - 1; i >= 0; i--) {
          const p = row[i], half = p.w / 2;
          p.x = Math.min(p.x, w - half - 2);
          if (i < row.length - 1) p.x = Math.min(p.x, row[i + 1].x - (row[i + 1].w + p.w) / 2 - TAG_GAP);
        }
      }
      for (const p of list) {
        // 앞줄 이름표는 위쪽 모서리가 기준(아래로 자란다), 뒷줄은 아래쪽 모서리가 기준(위로 자란다)
        const y = p.a.back ? Math.max(p.h + 2, Math.min(h - 2, p.y)) : Math.max(2, Math.min(h - p.h - 2, p.y));
        p.a.tag.style.left = p.x.toFixed(1) + 'px';
        p.a.tag.style.top = y.toFixed(1) + 'px';
      }
    }
    let before = 0;
    function loop(ms) {
      if (!running) return;
      const t = ms / 1000, dt = Math.min(0.1, t - before);
      before = t;
      draw(t, dt);
      raf = requestAnimationFrame(loop);
    }
    return {
      sync,
      async start() {
        if (!rabbitSkin) rabbitSkin = await window.JuryRunHome.rabbitSkin();
        if (!ensure() || running) return;
        running = true;
        before = performance.now() / 1000;
        raf = requestAnimationFrame(loop);
      },
      stop() { running = false; cancelAnimationFrame(raf); },
      get actors() { return actors; },
    };
  })();

  // ── 화면 ──
  let model = null, selfId = null, seed = 0, timer = 0;
  // 방장이 고른 맵. 'random' 이면 판마다 시드로 하나를 고른다(DashMaps.pick). 페이지가 열려 있는 동안 기억한다.
  let mapChoice = 'random';
  // 레인별 난이도(15단계)의 배정: ok 는 확정된 배정({ stages: { 자리 번호: 단계 }, sig }), ask 는 투표 중인 제안({ stages, by, name, yes: [찬성한 id], sig }). 없으면 null.
  let plan = { ok: null, ask: null };
  let roomMap = 'random';   // 참가·관전: 방장이 고른 맵(방 정보로 받는다)
  // 카트 모드(작업 순서 18단계 advance): 방장이 맵 고르기에서 '○○ 카트'를 고른다(혼자 달리기 포함). 참가·관전은 방 정보로 받는다. 코스가 있는 맵에서만 달린다(game/advance.js 의 can).
  //   맵 고르기의 한 줄로 둔 까닭: 대기실 머리줄에 칸을 하나 더 두면 좁고 낮은 화면(320×211)에서 줄이 늘어 무대가 밀리고 이름표가 바에 덮인다(r39 A 회귀, 2027-01-01)
  let kartOn = false, roomKart = false;
  const kartCan = () => !!window.JuryRunAdvance && window.JuryRunAdvance.can();
  const kartNow = () => (isHost() ? kartOn : roomKart) && kartCan();   // 이 방의 다음 판이 카트 모드인가(방장은 자기가 고른 것, 나머지는 방 정보)
  const KART_NO_PLAN = '카트 모드에서는 레인별 난이도를 쓰지 않아요.';
  const kartLine = () => { const m = window.DashMaps.list.find((x) => x.advance); return '카트 모드 · ' + (m ? m.name : '') + ' — 좌우로 조향하고 부스터를 모아 쓰는 굽은 길이에요(갈림길 두 곳). 레인별 난이도는 쓰지 않아요'; };
  const mapLabel = (id) => { const m = window.DashMaps.list.find((x) => x.id === id); return m ? m.name : '무작위'; };
  // 고른 맵의 한 줄 설명(dash/maps.js 의 trait). 무작위면 시작할 때 정해진다고 알린다.
  const mapTrait = (id) => { const m = window.DashMaps.list.find((x) => x.id === id); return m ? m.name + ' · ' + (m.trait || '') : '무작위 · 시작할 때 맵이 정해져요'; };
  const mapFor = (s) => (mapChoice !== 'random' && window.DashMaps.list.some((m) => m.id === mapChoice) ? mapChoice : window.DashMaps.pick(s));
  const isHost = () => { const me = model && model.find(selfId); return !!(me && me.host); };
  const noteRoom = (text) => { el('roomNotice').textContent = text; };

  function seatRow(s) {
    const li = document.createElement('li');
    li.className = 'seat seat-' + s.kind;
    const num = document.createElement('b');
    num.className = 'seat-num';
    num.textContent = String(s.seat + 1);
    num.style.background = UI.colors[s.seat][1];
    num.style.borderColor = UI.colors[s.seat][2];
    const name = document.createElement('span');
    name.className = 'seat-name';
    name.textContent = s.kind === 'empty' ? '빈자리' : s.name;
    const state = document.createElement('small');
    state.textContent = s.kind === 'human' ? (s.host ? '방장' : s.ready ? '준비 완료' : '준비 중') : s.kind === 'bot' ? '봇 · ' + LEVEL_WORD[s.level] : '레인 없음';
    li.append(num, name, state);
    if (s.kind === 'human') {
      if (s.id === selfId) { const me = document.createElement('em'); me.textContent = '나'; li.append(me); }
      else if (isHost()) {
        // 방장은 참가자를 내보낼 수 있다. 다시 못 들어오게 막는 것은 접속(network) 쪽이 맡는다.
        const kick = document.createElement('button');
        kick.className = 'chip-button kick';
        kick.textContent = '내보내기';
        kick.setAttribute('aria-label', s.name + ' 내보내기');
        kick.onclick = () => {
          const id = s.id;
          model.leave(id);
          if (typeof api.onKick === 'function') api.onKick(id);
          render();
        };
        li.append(kick);
      }
      return li;
    }
    if (!isHost()) return li;
    // 방장만 자리를 바꾼다.
    const pick = document.createElement('select');
    pick.setAttribute('aria-label', s.seat + 1 + '번 자리');
    const add = (value, text) => { const o = document.createElement('option'); o.value = value; o.textContent = text; pick.append(o); };
    add('empty', '빈자리');
    for (let level = 1; level <= SEATS; level++) add(String(level), '봇 ' + level + ' · ' + LEVEL_WORD[level]);
    pick.value = s.kind === 'bot' ? String(s.level) : 'empty';
    pick.onchange = () => {
      if (pick.value === 'empty') model.setEmpty(s.seat); else model.setBot(s.seat, Number(pick.value));
      render();
      // 다시 그리면 고르던 칸이 새로 만들어지므로 초점을 돌려준다.
      const again = el('roster').querySelector('[aria-label="' + (s.seat + 1) + '번 자리"]');
      if (again) again.focus();
    };
    li.append(pick);
    return li;
  }

  // 다음 판 코스를 미리 만들어 달라고 경기 화면에 알린다. 같은 시드·레인 수면 경기 화면이 알아서 넘어간다.
  function prepareNext() {
    if (!model || !isHost() || typeof api.onPrepare !== 'function') return;
    if (kartOn && kartCan()) return;   // 카트 모드는 기본 경기의 길을 쓰지 않는다(미리 만들지 않는다)
    api.onPrepare({ seed, count: model.runners().length, map: mapFor(seed), stages: model.runners().map((x) => stageOf(x.seat)) });
  }
  function render() {
    if (!model) return;
    const host = isHost(), runners = model.runners().length, people = model.humans().length;
    el('roster').replaceChildren(...model.seats.map(seatRow));
    // 방장은 맵 고르기 상자로 보고, 참가·관전은 이 줄에서 방장이 고른 맵을 본다.
    el('capacity').textContent = '달리는 토끼 ' + runners + ' · 사람 ' + people + ' · 레인 ' + runners + '개' + (host ? '' : ' · 맵 ' + mapLabel(roomMap));
    if (host) checkPlan();   // 달리는 자리가 바뀌었으면 난이도 배정을 푼다
    const kart = kartNow();
    el('mapTrait').textContent = kart ? kartLine() : mapTrait(host ? mapChoice : roomMap) + planLine();
    // 카트 모드는 레인이 없는 길을 달린다: 난이도 단추를 끈다(2027-01-02 사용자: 뜻이 없는데 켜져 있다). 배정은 지우지 않는다 — 기본 맵으로 돌아오면 그대로 쓴다
    el('planBtn').disabled = kart;
    el('planBtn').title = kart ? KART_NO_PLAN : '';
    el('planBtn').classList.toggle('has-ask', !kart && !!plan.ask);
    if (el('planState')) { if (el('planList').dataset.sig !== runnerSig()) fillPlanList(); paintPlan(); }   // 배정 창이 열려 있으면 함께 고친다
    el('seatTools').classList.toggle('hidden', !host);
    el('mapPickBox').classList.toggle('hidden', !host);
    el('fillBots').disabled = !model.seats.some((s) => s.kind === 'empty');
    el('clearBots').disabled = !model.seats.some((s) => s.kind === 'bot');
    el('roomInfo').textContent = model.mode === 'solo'
      ? '혼자 달리기예요. 함께 달릴 봇과 수준을 정하고 시작하세요. 빈자리는 레인이 생기지 않아요.'
      : host
        ? '자리마다 빈자리로 둘지 봇을 넣을지 정할 수 있어요. 빈자리는 레인이 생기지 않아요.'
        : model.find(selfId) ? '준비가 되면 준비 완료를 눌러 주세요. 모두 준비되면 방장이 시작해요.' : '관전 중이에요. 방장이 시작하면 경기를 함께 봐요.';
    // 버튼
    el('start').classList.toggle('hidden', !host);
    el('readyBtn').classList.toggle('hidden', host || !model.find(selfId));   // 관전자는 준비 버튼이 없다
    el('editMe').classList.toggle('hidden', !model.find(selfId));
    const st = model.startState();
    if (host) {
      el('start').disabled = !st.ok;
      el('startText').textContent = st.forced ? '그냥 시작' : '경기 시작';
      if (st.tooFew) noteRoom('달리는 토끼가 한 마리뿐이에요. 봇을 한 마리 이상 넣어야 시작할 수 있어요.');
      else if (st.waiting.length && !st.ok) {
        const sec = Math.ceil(st.forceIn / 1000);
        noteRoom('준비를 기다리는 중: ' + st.waiting.map((s) => s.name).join(', ') + '. ' + Math.floor(sec / 60) + '분 ' + String(sec % 60).padStart(2, '0') + '초 뒤에는 그냥 시작할 수 있어요.');
      } else if (st.forced) noteRoom('오래 기다렸어요. 준비하지 않은 참가자가 있어도 시작할 수 있어요.');
      else noteRoom('');
    } else {
      const me = model.find(selfId);
      el('readyBtn').setAttribute('aria-pressed', String(!!(me && me.ready)));
      el('readyText').textContent = me && me.ready ? '준비 취소' : '준비 완료';
    }
    stage.sync(model, selfId);
    if (!sharing && net && host) { sharing = true; try { net.lobby(); } finally { sharing = false; } }
    prepareNext();
  }

  // ── 방 접속 ──
  // net 은 접속(game/network.js). 혼자 달리기에서는 null 이다. 방장은 Model 을 직접 바꾸고 그릴 때마다 방 정보를 나눠 준다.
  // 참가자·관전자는 받은 방 정보로 Model 의 자리를 통째로 갈아 끼운다(자리를 직접 바꾸지 않는다).
  let net = null, sharing = false, roomCode = '', hideCode = false;
  const characters = new Map();   // 참가자·관전자가 받은 캐릭터: 참가자 id → 캐릭터
  let noticeUntil = 0, entered = false;
  let myCharacter = { kind: 'rabbit' };   // 내 캐릭터(방장이 내 것을 되돌려 보내 주지는 않는다)
  const C2 = window.DashCharacter;
  // 캐릭터를 보낼 모양으로. 그림은 PNG 글자열로 보낸다. 기본 토끼면 null.
  function wireOf(ch) {
    if (!ch || ch.kind === 'rabbit' || !ch.image || !ch.image.dataUrl) return null;
    return ch.kind === 'skin' ? { kind: 'skin', png: ch.image.dataUrl, earBand: ch.earBand !== false } : { kind: 'model', png: ch.image.dataUrl, model: ch.model };
  }
  // 받은 캐릭터를 같은 검사기로 다시 읽는다. 실패하면 null(기본 토끼로 선다).
  async function readWire(w) {
    try {
      const blob = await (await fetch(w.png)).blob();
      if (w.kind === 'skin') {
        const image = await C2.sanitizeImage(blob, 'skin');
        C2.load({ kind: 'skin', image, earBand: w.earBand !== false });
        return { kind: 'skin', image, earBand: w.earBand !== false };
      }
      if (typeof w.model !== 'string' || w.model.length > C2.LIMITS.modelBytes) return null;
      const image = await C2.sanitizeImage(blob, 'texture');
      const built = C2.load({ kind: 'model', model: w.model, image });
      if (window.JuryRunHome.visibleShare(built, image) < window.JuryRunHome.VISIBLE_MIN) return null;
      return { kind: 'model', image, model: w.model };
    } catch (error) {
      return null;
    }
  }
  const roomInfo = () => ({
    mode: model.mode,
    map: mapChoice,   // 참가자가 시작 전에 어느 맵인지 알게 한다('random' 이면 시작할 때 정해진다)
    kart: kartOn,     // 카트 모드로 달릴 판인가(참가자 화면의 맵 설명 줄에 보인다)
    plan,             // 레인별 난이도의 배정과 제안(참가자 화면에 그대로 보인다)
    seats: model.seats.map((s) => (s.kind === 'human' ? { seat: s.seat, kind: 'human', id: s.id, name: s.name, host: s.host === true, ready: s.ready === true }
      : s.kind === 'bot' ? { seat: s.seat, kind: 'bot', id: s.id, name: s.name, level: s.level } : { seat: s.seat, kind: 'empty' })),
  });
  function showCode() {
    el('roomCodeBox').classList.toggle('hidden', !roomCode);
    el('roomCode').textContent = hideCode ? '••••' : roomCode;
    if (hideCode) { el('roomCode').setAttribute('role', 'img'); el('roomCode').setAttribute('aria-label', '가려진 접속 코드'); }
    else { el('roomCode').removeAttribute('role'); el('roomCode').removeAttribute('aria-label'); }
  }
  // 받은 방 정보를 Model 에 옮긴다(참가자·관전자).
  function applyRoom(room) {
    if (!room || !Array.isArray(room.seats) || room.seats.length !== SEATS) return;
    model.mode = 'room';
    roomMap = typeof room.map === 'string' ? room.map : 'random';
    roomKart = room.kart === true;
    plan = readPlan(room.plan);
    room.seats.forEach((r, i) => {
      if (r && r.kind === 'human') model.seats[i] = { seat: i, kind: 'human', id: String(r.id), name: String(r.name || '').slice(0, 12), host: r.host === true, ready: r.ready === true, since: 0, character: (r.id === selfId ? myCharacter : characters.get(r.id)) || { kind: 'rabbit' } };
      else if (r && r.kind === 'bot' && r.level >= 1 && r.level <= SEATS) model.seats[i] = { seat: i, kind: 'bot', id: 'bot-' + (i + 1), name: BOT_NAMES[i], level: r.level };
      else model.seats[i] = { seat: i, kind: 'empty' };
    });
  }
  // 닉네임은 앞뒤 공백과 대소문자를 무시하고 견준다.
  const sameName = (a, b) => String(a).normalize('NFC').trim().toLowerCase() === String(b).normalize('NFC').trim().toLowerCase();
  const freeColors = () => model.seats.filter((s) => s.kind !== 'human').map((s) => (s.seat + 1) + '번').join(', ') || '없음';
  // 연결하는 동안에는 빈 대기실 대신 무엇을 하는 중인지 보인다.
  function waiting(text) {
    el('roomWait').classList.toggle('hidden', !text);
    el('lobbyPanel').classList.toggle('is-connecting', !!text);
    el('roomWaitText').textContent = text || '';
  }
  function failRoom(message) {
    const was = entered;
    close();
    window.JuryRunHome.home();
    UI.dialog('<h2 id="roomFailTitle"></h2><p id="roomFailText"></p><button class="primary" id="understood">알겠어요</button>');
    el('roomFailTitle').textContent = was ? '방에서 나왔어요' : '방에 들어가지 못했어요';
    el('roomFailText').textContent = message;
    el('understood').onclick = () => el('dialog').close();
  }
  function connect(request) {
    const host = request.intent === 'create';
    hideCode = host && request.hideCode === true;
    roomCode = host ? '' : request.code;
    const mine = wireOf(request.character);
    net = window.JuryNet.open({
      isHost: host, hideCode, code: request.code,
      p: request.profile ? { name: request.profile.name, color: request.profile.color } : null,
      character: mine,
      room: roomInfo,
      // 들여다보기용 참가자 목록. 이름이 이스터에그면 egg 를 참으로 알려 화면이 색 대신 ? 로 그린다.
      roster: () => model.humans().map((s) => ({ name: s.name, seat: s.seat, egg: !!C.lookFor(s.name, s.seat).special })),
      onProgress: (stageName, message) => { if (!entered) waiting((host ? '방을 만드는 중이에요. ' : '방에 들어가는 중이에요. ') + message); },
      // 방장이 보낸 안내(거절 이유 등)는 곧이어 오는 방 정보에 지워지지 않게 잠깐 붙들어 둔다.
      onNotice: (message) => { noteRoom(message); noticeUntil = message ? Date.now() + 5000 : 0; },
      onError: (message) => failRoom(message),
      // 방장: 들어온 사람을 앉힌다. 고른 색의 자리에 사람이 있으면 빈 자리로 간다(색이 바뀐다).
      // 같은 닉네임을 쓰는 사람이 있으면 이유를 알려 거절한다(2026-12-22 사용자 요청). 색은 겹쳐도 거절하지 않고 빈 색으로 앉힌다(2026-12-23). 봇이 쓰던 색이면 봇이 빠지고 앉는다.
      onJoin: (person) => {
        const seat = UI.colors.findIndex((v) => v[1] === person.color);
        const people = model.humans();
        if (people.length >= SEATS) return '참가자 여덟 명이 모두 모였어요. 관전으로 입장해 주세요.';
        if (people.some((s) => sameName(s.name, person.name))) return '같은 닉네임(' + person.name + ')을 쓰는 참가자가 있어요. 닉네임을 바꿔 다시 들어와 주세요.';
        // 고른 색을 다른 사람이 쓰고 있으면 거절하지 않고 남은 색 가운데 가장 가까운 번호로 앉힌다(2026-12-23 사용자 요청: 코드를 넣으면 없는 색을 골라 바로 재접속).
        // 이름 이스터에그의 참가자도 자리 번호는 하나를 차지하므로 여덟 명 정원은 그대로다.
        const free = [...Array(SEATS).keys()].filter((n) => !people.some((s) => s.seat === n));
        const pick = free.includes(seat) ? seat : free.reduce((best, n) => (Math.abs(n - seat) < Math.abs(best - seat) ? n : best), free[0]);
        if (pick === undefined) return '참가자 여덟 명이 모두 모였어요. 관전으로 입장해 주세요.';
        return model.join({ id: person.id, name: person.name, seat: pick, character: { kind: 'rabbit' } }) >= 0 ? true : '자리가 없어요. 관전으로 입장해 주세요.';
      },
      onLeave: (id, phase) => { if (model && model.leave(id) && phase === 'lobby') render(); if (typeof api.onLeave === 'function') api.onLeave(id); },
      onLobbyReady: (id, on) => { model.setReady(id, on); render(); },
      onProfile: (id, next) => {
        const seat = UI.colors.findIndex((v) => v[1] === next.color);
        if (model.humans().some((s) => s.id !== id && sameName(s.name, next.name))) return '같은 닉네임(' + next.name + ')을 쓰는 참가자가 있어요.';
        if (!model.update(id, { name: next.name, seat })) return (seat + 1) + '번 ' + UI.colors[seat][0] + ' 색은 다른 참가자가 쓰고 있어요. 남은 색: ' + freeColors() + '.';
        render();
        return true;
      },
      onLook: async (id, wire) => {
        // null 은 기본 토끼로 되돌린 것이다. 읽지 못한 캐릭터도 기본 토끼로 선다.
        const character = (wire ? await readWire(wire) : null) || { kind: 'rabbit' };
        if (!model) return;
        characters.set(id, character);
        const seat = model.find(id);
        if (seat) { seat.character = character; if (UI.current() === 'room') stage.sync(model, selfId); }
      },
      onInput: (id, i) => { if (typeof api.onInput === 'function') api.onInput(id, i); },
      // 레인별 난이도: 참가자의 제안과 투표를 받는다(결과는 render 가 방 정보로 나눈다). 받아들이면 참, 아니면 알릴 문구를 돌려준다
      onPlan: (id, stages) => { const answer = proposePlan(id, stages); render(); return answer; },
      onVote: (id, on) => { const answer = votePlan(id, on); render(); return answer; },
      onRoom: (room, id) => {
        entered = true;
        waiting('');
        selfId = id;
        roomCode = room.code || roomCode;
        hideCode = room.hideCode === true;
        showCode();
        if (host) return;
        applyRoom(room);
        if (room.message) noteRoom(room.message); else if (Date.now() > noticeUntil) noteRoom('');
        render();
      },
      onStart: (info) => { if (typeof api.onNetStart === 'function') api.onNetStart(info, net, selfId, model); },
      onGo: () => { if (typeof api.onGo === 'function') api.onGo(); },
      onState: (state) => { if (typeof api.onState === 'function') api.onState(state); },
      onBack: (room) => {
        if (typeof api.onNetBack === 'function') api.onNetBack();
        if (host) model.resetReady(); else applyRoom(room);
        UI.panel('room');
        noteRoom(room && room.message ? room.message : '');
        render();
      },
    });
    api.onKick = (id) => net && net.kick(id);
    // 방장이 올린 캐릭터도 참가자들이 보게 나눈다(방이 열린 뒤에 보낸다. 새로 들어오는 연결은 보관한 것을 받는다).
    if (host && mine) { const wait = setInterval(() => { if (!net) return clearInterval(wait); if (net.id) { clearInterval(wait); net.look(mine); } }, 300); }
  }

  function open(request) {
    model = createModel(() => Date.now());
    plan = { ok: null, ask: null };   // 새 대기실은 배정 없이 시작한다
    characters.clear();
    myCharacter = request.character || { kind: 'rabbit' };
    net = null; roomCode = ''; hideCode = false;
    const host = request.intent === 'create' || request.intent === 'solo';
    selfId = host ? 'host' : null;
    model.mode = request.intent === 'solo' ? 'solo' : 'room';
    if (host) model.join({ id: selfId, name: request.profile.name, seat: request.profile.seat, host: true, character: request.character });
    if (model.mode === 'solo') model.fillBots(SOLO_LEVELS);
    // 홈에서 쉬는 동안 경기 화면이 이 시드의 코스를 미리 만들어 두었으면 이어받는다(R41 P2-A). 없으면 새로 뽑는다.
    seed = Number.isInteger(api.seedHint) ? api.seedHint : (crypto.getRandomValues(new Uint32Array(1))[0]) >>> 0;
    api.seedHint = null;
    showCode();
    noteRoom('');
    UI.panel('room');
    render();
    entered = request.intent === 'solo';
    waiting(entered ? '' : request.intent === 'create' ? '방을 만드는 중이에요.' : '방에 들어가는 중이에요.');
    if (request.intent !== 'solo') connect(request);
    // 기본 토끼 그림을 읽은 뒤에 봇과 기본 토끼를 세울 수 있다. 읽고 나서 한 번 더 그린다.
    stage.start().then(() => { if (model) render(); });
    armTimer();
  }
  // 방장은 기다리는 사람의 남은 시간을 1초마다 다시 그린다. 대기실 화면이 열려 있을 때만 돈다(경기 중에는 멈춘다).
  function armTimer() {
    clearInterval(timer);
    timer = setInterval(() => { if (model && isHost() && model.startState().waiting.length) render(); }, 1000);
  }
  function close() {
    clearInterval(timer);
    stage.stop();
    if (net) { net.close(); net = null; }
    api.onKick = null;
    model = null;
  }

  // 대기실에서 내 이름·색·캐릭터를 바꾼다. 캐릭터 로비를 겹쳐 띄우고, 확정하면 반영한다.
  el('editMe').onclick = () => {
    if (!model || !model.find(selfId)) return;
    // 지금 방에서 쓰는 이름과 색에서 시작한다(들어올 때 색이 바뀌었을 수 있다).
    const now = model.find(selfId);
    el('nickname').value = now.name;
    UI.selectColor(UI.colors[now.seat][1]);
    window.JuryRunHome.editInRoom(({ profile, character }) => {
      if (!model) return;
      const wire = wireOf(character);
      myCharacter = character;
      if (isHost()) {
        if (!model.update(selfId, { name: profile.name, seat: profile.seat, character })) { noteRoom('그 색은 다른 참가자가 쓰고 있어요. 이름과 캐릭터만 바꿨어요.'); model.update(selfId, { name: profile.name, character }); }
        if (net) net.look(wire);
        render();
        return;
      }
      // 참가자: 방장에게 알리고, 방장이 나눠 주는 방 정보로 화면이 바뀐다. 내 캐릭터는 바로 바꿔 보인다.
      const me = model.find(selfId);
      if (me) me.character = character;
      net.profile({ name: profile.name, color: profile.color });
      net.look(wire);
      stage.sync(model, selfId);
    });
  };
  el('copy').onclick = async () => {
    try { await navigator.clipboard.writeText(roomCode); noteRoom('접속 코드를 복사했어요.'); }
    catch (error) { noteRoom(hideCode ? '복사하지 못했어요. 가려진 코드는 방장에게 직접 물어봐 주세요.' : '복사하지 못했어요. 접속 코드는 ' + roomCode + '예요.'); }
  };
  el('fillBots').onclick = () => { if (isHost()) { model.fillBots(); render(); } };
  el('clearBots').onclick = () => { if (isHost()) { model.clearBots(); render(); } };
  el('readyBtn').onclick = () => {
    const me = model && model.find(selfId);
    if (!me || me.host) return;
    // 방에 접속해 있으면 방장에게 알리고, 방장이 나눠 주는 방 정보로 화면이 바뀐다.
    if (net) { net.lobbyReady(!me.ready); return; }
    model.setReady(selfId, !me.ready);
    render();
  };
  el('roomWaitCancel').onclick = () => { close(); window.JuryRunHome.home(); };
  el('leave').onclick = () => { close(); window.JuryRunHome.home(); };
  // 맵 고르기: 방장(혼자 달리기 포함)만 보인다(자리 도구 줄). 바꾸면 그 맵으로 다시 미리 만든다.
  el('mapPick').replaceChildren(...[['random', '무작위']].concat(window.DashMaps.list.map((m) => [m.id, m.name]))
    .concat(window.DashAdvance ? window.DashMaps.list.filter((m) => m.advance).map((m) => ['kart:' + m.id, m.name.split(' ')[0] + ' 카트']) : []).map(([value, text]) => { const o = document.createElement('option'); o.value = value; o.textContent = text; return o; }));
  // 기기 설정: 연출 카메라와 소리. 이 기기에만 저장하고 경기 화면(game/race.js)이 'fx'·'sound' 값을 읽는다. 저장값이 없으면 켠 것으로 본다.
  [['prefFx', 'fx'], ['prefSound', 'sound']].forEach(([id, key]) => {
    el(id).checked = UI.read(key) !== 'off';
    el(id).onchange = () => UI.save(key, el(id).checked ? 'on' : 'off');
  });
  // ── 레인별 난이도(15단계): 배정안 제안과 과반 동의 (확정안: review/round42/_USER_REQUEST_difficulty.md 10절) ──
  // 달리는 사람 누구나 배정안(자리마다 1~5단계, 3단계가 지금의 코스)을 제안하고, 달리는 사람의 과반(floor(n/2)+1)이 찬성하면 확정된다.
  // 확정되지 않으면 모두 3단계로 달린다. 달리는 자리가 바뀌면 배정과 제안이 풀린다. 봇과 관전자는 제안·투표하지 않는다.
  // 상태는 방장이 갖고 방 정보에 실어 나눈다(plan). 참가자는 net.plan·net.vote 로 방장에게 알린다.
  const STAGE_WORD = ['', '1단계 · 가장 쉬움', '2단계 · 쉬움', '3단계 · 기본', '4단계 · 어려움', '5단계 · 가장 어려움'];
  const runnerSig = () => model.runners().map((x) => x.seat + (x.kind === 'human' ? 'h' + x.id : 'b')).join('|');
  const planNeed = () => Math.floor(model.humans().length / 2) + 1;
  const planYes = () => (plan.ask ? plan.ask.yes.filter((id) => model.find(id)).length : 0);
  const stageOf = (seat) => (plan.ok && plan.ok.stages[seat]) || 3;
  function settlePlan() {
    const ask = plan.ask;
    if (!ask || planYes() < planNeed()) return;
    // 모두 3단계인 배정이 확정되면 배정이 없는 것과 같다
    plan.ok = Object.values(ask.stages).every((v) => v === 3) ? null : { stages: ask.stages, sig: ask.sig };
    plan.ask = null;
  }
  function proposePlan(id, stages) {
    if (kartNow()) return KART_NO_PLAN;
    const who = model && model.find(id);
    if (!who) return '달리는 참가자만 제안할 수 있어요.';
    const clean = {};
    for (const x of model.runners()) { const v = stages && typeof stages === 'object' ? stages[x.seat] : 0; clean[x.seat] = Number.isInteger(v) && v >= 1 && v <= 5 ? v : 3; }
    plan.ask = { stages: clean, by: id, name: who.name, yes: [id], sig: runnerSig() };   // 제안한 사람은 찬성한 것으로 센다
    settlePlan();
    return true;
  }
  function votePlan(id, on) {
    if (kartNow()) return KART_NO_PLAN;
    if (!plan.ask) return '지금 제안된 배정이 없어요.';
    if (!model || !model.find(id)) return '달리는 참가자만 투표할 수 있어요.';
    plan.ask.yes = plan.ask.yes.filter((x) => x !== id);
    if (on) plan.ask.yes.push(id);
    settlePlan();
    return true;
  }
  // 달리는 자리가 바뀌었으면 배정과 제안을 푼다(방장만 판단한다. 참가자는 방 정보로 받는다)
  function checkPlan() {
    const sig = runnerSig();
    if (plan.ok && plan.ok.sig !== sig) plan.ok = null;
    if (plan.ask && plan.ask.sig !== sig) plan.ask = null;
    settlePlan();   // 사람이 줄어 찬성이 과반이 된 경우
  }
  const planLine = () => (plan.ask ? ' · 난이도 제안 중(찬성 ' + planYes() + '/' + planNeed() + ')' : plan.ok ? ' · 난이도: 레인별 배정 확정' : '');
  // 방장이 보낸 배정을 읽는다(형식이 틀린 값은 버린다)
  function readPlan(w) {
    const stages = (o) => { const out = {}; if (o && typeof o === 'object') for (const k of Object.keys(o)) { const seat = Number(k), v = o[k]; if (Number.isInteger(seat) && seat >= 0 && seat < SEATS && Number.isInteger(v) && v >= 1 && v <= 5) out[seat] = v; } return out; };
    const ok = w && w.ok && typeof w.ok === 'object' ? { stages: stages(w.ok.stages), sig: String(w.ok.sig || '') } : null;
    const ask = w && w.ask && typeof w.ask === 'object' ? { stages: stages(w.ask.stages), by: String(w.ask.by || ''), name: String(w.ask.name || '').slice(0, 12), yes: Array.isArray(w.ask.yes) ? w.ask.yes.map(String).slice(0, SEATS) : [], sig: String(w.ask.sig || '') } : null;
    return { ok, ask };
  }
  // 배정 창의 목록: 달리는 자리마다 이름과 단계 고르기. 관전자는 보기만 한다
  function fillPlanList() {
    const box = el('planList'), me = model.find(selfId);
    box.dataset.sig = runnerSig();
    box.replaceChildren(...model.runners().map((x) => {
      const li = document.createElement('li'), name = document.createElement('span'), pick = document.createElement('select');
      name.textContent = (x.seat + 1) + '번 ' + x.name;
      pick.dataset.seat = String(x.seat);
      pick.setAttribute('aria-label', x.name + '의 난이도');
      pick.disabled = !me;
      for (let v = 1; v <= 5; v++) { const o = document.createElement('option'); o.value = String(v); o.textContent = STAGE_WORD[v]; pick.appendChild(o); }
      pick.value = String((plan.ask && plan.ask.stages[x.seat]) || stageOf(x.seat));
      li.append(name, pick);
      return li;
    }));
  }
  function paintPlan() {
    const state = el('planState');
    if (!state || !model) return;
    const me = model.find(selfId), mine = !!(plan.ask && plan.ask.yes.includes(selfId));
    // 창을 연 채로 방장이 카트 맵을 고르면: 고르기·제안·찬성을 막고 까닭을 적는다(기본 맵으로 돌아오면 풀린다)
    const kart = kartNow();
    el('planList').querySelectorAll('select').forEach((x) => { x.disabled = kart || !me; });
    if (kart) {
      state.textContent = KART_NO_PLAN + ' 방장이 다른 맵을 고르면 다시 쓸 수 있어요.';
      el('planVote').classList.add('hidden');
      el('planPropose').classList.add('hidden');
      return;
    }
    const names = (st) => model.runners().map((x) => x.name + ' ' + (st[x.seat] || 3) + '단계').join(', ');
    state.textContent = plan.ask
      ? plan.ask.name + ' 님의 제안 — ' + names(plan.ask.stages) + '. 찬성 ' + planYes() + '명, 확정에 필요한 수 ' + planNeed() + '명.'
      : plan.ok ? '확정된 배정 — ' + names(plan.ok.stages) + '.' : '지금은 모두 기본 코스(3단계)로 달려요.';
    el('planVote').classList.toggle('hidden', !plan.ask || !me);
    el('planVote').setAttribute('aria-pressed', String(mine));
    el('planVote').textContent = mine ? '찬성 취소' : '찬성';
    el('planPropose').classList.toggle('hidden', !me);
  }
  function openPlan() {
    if (!model) return;
    UI.dialog(
      '<h2>레인별 난이도</h2>' +
        '<p>토끼마다 코스의 난이도를 다르게 할 수 있어요. 3단계가 기본 코스이고 1단계가 가장 쉬워요. 달리는 사람의 과반이 찬성하면 확정되고, 확정되지 않으면 모두 기본 코스로 달려요.</p>' +
        '<ul class="plan-list" id="planList"></ul>' +
        '<p class="plan-state" id="planState" role="status"></p>' +
        '<div class="plan-actions"><button class="primary" id="planPropose">이 배정을 제안</button><button class="secondary" id="planVote" aria-pressed="false">찬성</button></div>',
    );
    fillPlanList();
    paintPlan();
    el('planPropose').onclick = () => {
      const stages = {};
      el('planList').querySelectorAll('select').forEach((x) => { stages[Number(x.dataset.seat)] = Number(x.value); });
      // 방에 참가한 사람은 방장에게 알리고, 방장이 나눠 주는 방 정보로 화면이 바뀐다
      if (net && !isHost()) net.plan(stages); else { proposePlan(selfId, stages); render(); }
    };
    el('planVote').onclick = () => {
      const on = !(plan.ask && plan.ask.yes.includes(selfId));
      if (net && !isHost()) net.vote(on); else { votePlan(selfId, on); render(); }
    };
  }
  el('planBtn').onclick = openPlan;
  el('mapPick').onchange = () => { const v = el('mapPick').value; kartOn = v.startsWith('kart:') && kartCan(); mapChoice = v.startsWith('kart:') ? v.slice(5) : v; prepareNext(); render(); };   // render 가 방 정보를 다시 나눠 준다(참가자에게 맵이 보인다)
  el('start').onclick = () => {
    if (!isHost() || !model.startState().ok) return;
    // 판마다 코스가 달라지게 시드는 판마다 새로 뽑는다. 미리 만들어 둔 코스를 쓰려고 대기실에 들어올 때 뽑아 두고,
    // 이 판에 쓴 뒤 곧바로 다음 판 것을 뽑는다(경기 화면이 닫히고 대기실로 돌아오면 그 시드로 다시 미리 만든다).
    const used = seed;
    seed = (crypto.getRandomValues(new Uint32Array(1))[0]) >>> 0;
    // 레인별 난이도: 확정된 배정이 있으면 참가자마다 단계를 싣는다(없으면 모두 3단계 = 지금의 코스)
    const request = { seed: used, map: mapFor(used), mode: model.mode, self: selfId, advance: kartOn && kartCan(), players: model.players().map((p) => Object.assign(p, { stage: stageOf(p.seat) })) };
    api.last = request;
    // 방이면 모두에게 시작을 알린다. 캐릭터는 이미 나눠 가졌으므로 명단에는 싣지 않는다.
    if (net) { net.start({ seed: used, map: request.map, mode: model.mode, advance: request.advance, players: request.players.map((p) => ({ id: p.id, name: p.name, seat: p.seat, color: p.color, bot: p.bot, grade: p.grade, stage: p.stage })) }); return; }
    if (typeof api.onStart === 'function' && api.onStart(request) === true) return;
    // 경기 화면(11단계)이 붙기 전의 안내.
    el('gameSoon').textContent = '경기 화면은 아직 만드는 중이에요. 넘길 준비는 됐어요: 달리는 토끼 ' + request.players.length + '마리(사람 ' + request.players.filter((p) => !p.bot).length + ', 봇 ' + request.players.filter((p) => p.bot).length + '), 레인 ' + request.players.length + '개.';
    stage.stop();
    UI.panel('game');
  };
  // 대기실을 떠나면 그리기를 멈추고, 돌아오면 다시 그린다.
  UI.onPanel((id) => {
    if (id === 'room' && model) { stage.start(); armTimer(); prepareNext(); }
    else if (id !== 'room') { stage.stop(); clearInterval(timer); }
    if (id === 'home' && model) close();
  });

  const api = {
    onStart: null, onPrepare: null, seedHint: null, onKick: null, onLeave: null, onInput: null, onNetStart: null, onGo: null, onState: null, onNetBack: null, last: null, createModel, gradeOf, FORCE_AFTER, MIN_RUNNERS,
    get model() { return model; },
    get stage() { return stage; },
    get net() { return net; },
    get selfId() { return selfId; },
    render,
    // 경기가 끝나 대기실로 돌아온다. 전원의 ready 를 풀고 다시 그린다. 방이 없으면 거짓.
    back() {
      if (!model) return false;
      // 방이면 방장이 모두를 대기실로 데려온다(참가자는 방장을 기다린다).
      if (net) { if (isHost()) net.back(); return true; }
      model.resetReady();
      UI.panel('room');
      render();
      return true;
    },
  };
  window.JuryRunLobby = api;

  // 홈에서 넘어오는 입장 요청을 받는다. 방 만들기와 혼자 달리기만 맡고, 나머지(참가·관전)는 접속이 붙을 때까지 홈의 안내로 돌려보낸다.
  window.JuryRunHome.onEnter = (request) => {
    open(request);
    return true;
  };
})();

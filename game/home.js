// 홈과 캐릭터 로비(작업 순서 14단계).
// 화면 순서는 홈 → 캐릭터 로비 → 게임 대기실 → 경기다. 여기서는 앞의 둘을 맡고, 로비에서 확정한 내용을
// JuryRunHome.onEnter 로 넘긴다. 대기실(15단계)과 경기(11단계)가 그 함수를 채운다. 채우기 전에는 준비 중 안내만 보인다.
//   넘기는 값: { intent: 'create' | 'join' | 'solo' | 'spectate', code, hideCode, profile: { name, color, seat }, character }
//   character: { kind: 'rabbit' } | { kind: 'skin', image, earBand } | { kind: 'model', model, image }   (image = { width, height, rgba, dataUrl })
// 캐릭터를 그리는 캔버스는 하나다. 홈과 로비가 번갈아 쓴다(그리기 문맥을 둘 만들지 않는다).
(async function () {
  'use strict';
  const UI = window.JuryUI, C = window.DashCharacter, el = UI.el;
  // 올린 파일이 거부되면 캐릭터 창에 금지 표시와 ERROR 를 크게 띄우고, 자세한 원인은 안내 자리(#notice)에 적는다.
  // 다른 안내가 나오면(다시 올려 통과했거나 종류를 바꿨을 때) 표시를 지운다.
  const errorMark = document.createElement('div');
  errorMark.className = 'stage-error hidden';
  errorMark.setAttribute('aria-hidden', 'true');   // 원인은 #notice(role=status)가 읽어 준다
  errorMark.innerHTML = '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="25" /><path d="M14.5 14.5l35 35" /></svg><strong>ERROR</strong>';
  el('lockerSlot').append(errorMark);
  const note = (text) => { el('notice').textContent = text; errorMark.classList.add('hidden'); };
  const reject = (text) => { el('notice').textContent = text; errorMark.classList.remove('hidden'); };
  const homeNote = (text) => { el('homeNotice').textContent = text; };

  // ── 캐릭터 한 벌을 세우는 무대 ──
  const canvas = document.createElement('canvas');
  el('heroSlot').append(canvas);
  let table = null, live = null;
  try {
    table = DashTurntable.create(THREE, canvas, { label: '내 캐릭터', sway: true });
    live = canvas.nextElementSibling;   // 돌려 보기 부품이 캔버스 옆에 둔 알림 칸. 캔버스를 옮길 때 함께 옮긴다
  } catch (error) {
    // 3D 를 못 쓰는 브라우저에서도 닉네임과 색은 고를 수 있게 한다.
    canvas.remove();
    homeNote('이 브라우저에서는 캐릭터를 3D로 보여 주지 못해요. 닉네임과 색은 고를 수 있어요.');
  }
  function mount(slot) {
    if (!table) return;
    el(slot).prepend(canvas);
    if (live) canvas.after(live);
  }

  async function pixels(url) {
    const response = await fetch(url);
    if (!response.ok) throw Error(String(response.status));
    const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const cv = document.createElement('canvas');
    cv.width = bitmap.width; cv.height = bitmap.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    return { width: cv.width, height: cv.height, rgba: ctx.getImageData(0, 0, cv.width, cv.height).data };
  }
  // 기본 토끼 그림은 뒤에서 읽는다. 읽는 동안에도 버튼은 눌린다.
  let rabbitSkin = null;
  const skinReady = pixels('assets/characters/rabbit.png').then(
    (image) => { rabbitSkin = image; },
    (error) => { homeNote('기본 토끼 그림을 읽지 못했어요(' + error.message + '). 주소가 http 로 시작하는지 확인해 주세요.'); },
  );
  const rabbitBuilt = C.build(C.rabbit());

  // 이름으로 정해지는 숨은 차림새는 무늬를 하나 뽑는다. 글자를 칠 때마다 바뀌지 않게 이름에서 정한다.
  function rollOf(name) {
    let h = 0x811c9dc5;
    for (const ch of name) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0;
    return h / 4294967296;
  }
  const lookNow = () => C.lookFor(el('nickname').value, UI.seat(), rollOf(el('nickname').value.normalize('NFC').trim()));

  // ── 고른 캐릭터 ──
  // character 는 확정된 것(저장·전달 대상), picked 는 로비에서 누른 종류 버튼이다. 파일을 올려 검사를 통과해야 character 가 바뀐다.
  let character = { kind: 'rabbit' };
  let picked = 'rabbit';
  let touched = false;   // 보관한 캐릭터를 되살리기 전에 사람이 먼저 골랐으면 되살린 것으로 덮지 않는다
  const worn = { rig: null, materials: null, texture: null };
  function strip() {
    if (!worn.rig) return;
    table.set(null);
    worn.rig.dispose();
    for (const m of Object.values(worn.materials)) m.dispose();
    worn.texture.dispose();
    worn.rig = null;
  }
  function wear() {
    const look = lookNow();
    summary(look);
    if (!table) return;
    let built, image;
    if (character.kind === 'rabbit') {
      if (!rabbitSkin) return;
      built = C.builtFor(look);   // 이름 이스터에그의 옷·소품이 있으면 그 모델, 없으면 기본 토끼
      image = C.dressLook(rabbitSkin.rgba, look);
    } else {
      built = character.built;
      image = character.image;
    }
    strip();
    worn.texture = C.textureFrom(THREE, image.rgba, image.width, image.height);
    worn.materials = C.materials(THREE, worn.texture);
    worn.rig = C.toThree(THREE, built, worn.materials.skin, worn.materials.plain, worn.materials.outline, worn.materials.overlay);
    table.set(worn.rig.object);
    table.setFloor(look.mark);
  }
  const KIND_NAME = { rabbit: '기본 토끼', skin: '올린 스킨', model: '올린 모델' };
  function summary(look) {
    const idx = UI.seat();
    const name = el('nickname').value.trim();
    el('meChip').textContent = String(idx + 1);
    el('meChip').style.setProperty('--me-fur', look.fur);
    el('meChip').style.setProperty('--me-mark', look.mark);
    el('meName').textContent = name || '닉네임을 정해 주세요';
    el('meLook').textContent = idx + 1 + '번 ' + UI.colors[idx][0] + ' · ' + (look.special && character.kind === 'rabbit' ? look.special + '의 차림새' : KIND_NAME[character.kind]);
  }

  // 이 기기에만 보관한다. 서버에는 올리지 않는다.
  function keep() {
    if (character.kind === 'rabbit') { UI.forget('character'); return true; }
    const data = { kind: character.kind, png: character.image.dataUrl };
    if (character.kind === 'skin') data.earBand = character.earBand;
    else data.model = character.model;
    return UI.save('character', JSON.stringify(data));
  }
  async function restore() {
    const raw = UI.read('character');
    if (!raw) return;
    try {
      const data = JSON.parse(raw);
      const blob = await (await fetch(data.png)).blob();
      let found;
      if (data.kind === 'skin') {
        const image = await C.sanitizeImage(blob, 'skin');
        const earBand = data.earBand !== false;
        found = { kind: 'skin', image, earBand, built: C.load({ kind: 'skin', image, earBand }) };
      } else if (data.kind === 'model') {
        const image = await C.sanitizeImage(blob, 'texture');
        found = { kind: 'model', image, model: String(data.model), built: loadModel(String(data.model), image) };
      } else throw Error('종류를 알 수 없습니다.');
      if (touched) return;
      character = found;
      picked = found.kind;
    } catch (error) {
      // 보관한 것이 깨졌으면 버리고 기본 토끼로 둔다.
      UI.forget('character');
    }
  }

  // 모델의 면이 쓰는 그림 칸 가운데 보이는(불투명한) 칸의 비율. 그림이 비어 있으면 캐릭터가 화면에 보이지 않는다.
  // 면의 좌표는 모델이 적어 둔 그림 크기 기준이라, 실제 그림 크기에 맞춰 옮겨서 읽는다. 재질이 알파 0.5 에서 자르므로 같은 기준으로 센다.
  // 나중에 방장도 같은 검사를 해야 하므로(15단계) 그때 검사기(dash/character.js)로 옮긴다.
  const VISIBLE_MIN = 0.2;
  function visibleShare(built, image) {
    const sx = image.width / built.textureWidth, sy = image.height / built.textureHeight;
    let seen = 0, all = 0;
    for (const bone of built.bones) for (const box of bone.boxes) {
      if (!box.faces) continue;
      for (const name of C.THREE_FACES) {
        const c = box.faces[name];
        if (!c) continue;
        const x0 = Math.min(c.tl[0], c.tr[0]), x1 = Math.max(c.tl[0], c.tr[0]), y0 = Math.min(c.tl[1], c.bl[1]), y1 = Math.max(c.tl[1], c.bl[1]);
        for (let y = y0 + 0.5; y < y1; y++) for (let x = x0 + 0.5; x < x1; x++) {
          const px = Math.floor(x * sx), py = Math.floor(y * sy);
          all++;
          if (px >= 0 && py >= 0 && px < image.width && py < image.height && image.rgba[(py * image.width + px) * 4 + 3] >= 128) seen++;
        }
      }
    }
    return all ? seen / all : 0;
  }
  function loadModel(text, image) {
    const built = C.load({ kind: 'model', model: text, image });
    if (visibleShare(built, image) < VISIBLE_MIN) throw Error('그림이 거의 비어 있어 캐릭터가 보이지 않습니다. 모델에 맞는 그림인지 확인해 주세요.');
    return built;
  }

  // ── 종류 고르기와 올리기 ──
  const kindButtons = Array.from(document.querySelectorAll('[data-kind]'));
  function showKind() {
    kindButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === picked)));
    el('skinRow').classList.toggle('hidden', picked !== 'skin');
    el('earRow').classList.toggle('hidden', picked !== 'skin');
    el('modelRow').classList.toggle('hidden', picked !== 'model');
    const hint = picked === 'skin'
      ? '마인크래프트 자바 방식 스킨(64×64 또는 64×32 PNG, ' + C.LIMITS.imageBytes / 1024 + 'KB 이하)을 사람 모양 캐릭터에 입혀요.'
      : picked === 'model'
        ? '베드락 방식 모델(.geo.json, ' + C.LIMITS.modelBytes / 1024 + 'KB 이하)과 그 그림(PNG)을 함께 올려요. Blockbench에서 내보낸 파일이에요.'
        : '';
    el('kindHint').textContent = hint;
    el('kindHint').classList.toggle('hidden', !hint);
    el('earBand').checked = character.kind === 'skin' ? character.earBand : true;
  }
  kindButtons.forEach((b) => {
    b.onclick = () => {
      touched = true;
      picked = b.dataset.kind;
      if (picked === 'rabbit') {
        character = { kind: 'rabbit' };
        note('');
        wear();
      } else if (character.kind !== picked) {
        note(picked === 'skin' ? '스킨 PNG를 골라 주세요.' : '모델 파일과 그림을 골라 주세요.');
      }
      showKind();
    };
  });
  // 연달아 올리면 늦게 끝난 앞의 것이 뒤의 것을 덮지 않게 차례 번호로 가린다.
  const upload = { model: null, texture: null, turn: 0 };
  el('skinFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const turn = ++upload.turn;
    touched = true;
    try {
      const image = await C.sanitizeImage(file, 'skin');
      if (turn !== upload.turn) return;
      const earBand = el('earBand').checked;
      character = { kind: 'skin', image, earBand, built: C.load({ kind: 'skin', image, earBand }) };
      note('스킨을 입혔어요.');
      wear();
    } catch (error) {
      if (turn === upload.turn) reject('스킨을 읽지 못했어요: ' + error.message);
    }
    e.target.value = '';
  });
  el('earBand').addEventListener('change', () => {
    if (character.kind !== 'skin') return;
    character.earBand = el('earBand').checked;
    character.built = C.load({ kind: 'skin', image: character.image, earBand: character.earBand });
    wear();
  });
  async function tryModel() {
    if (!upload.model || !upload.texture) {
      note(upload.model ? '모델의 그림 PNG도 골라 주세요.' : '모델 .geo.json 도 골라 주세요.');
      return;
    }
    const turn = ++upload.turn;
    touched = true;
    try {
      // 읽기 전에 크기부터 본다(큰 파일을 통째로 읽지 않는다).
      if (upload.model.size > C.LIMITS.modelBytes) throw Error('모델 파일이 ' + C.LIMITS.modelBytes / 1024 + 'KB를 넘습니다.');
      const image = await C.sanitizeImage(upload.texture, 'texture');
      const text = await upload.model.text();
      if (turn !== upload.turn) return;
      character = { kind: 'model', image, model: text, built: loadModel(text, image) };
      note('모델을 세웠어요.');
      wear();
    } catch (error) {
      if (turn === upload.turn) reject('모델을 읽지 못했어요: ' + error.message);
    }
  }
  el('modelFile').addEventListener('change', (e) => { upload.model = e.target.files[0] || null; tryModel(); });
  el('textureFile').addEventListener('change', (e) => { upload.texture = e.target.files[0] || null; tryModel(); });

  // ── 무대의 자세 ──
  let pose = UI.current() === 'locker' ? 'rest' : 'run';
  const synthetic = (time) => {
    if (pose === 'run') return { state: 'run', v: 9, vy: 0, y: 0, time };
    if (pose === 'cheer') return { state: 'cheer', v: 0, vy: 0, y: 0, time };
    return { state: 'idle', v: 0, vy: 0, y: 0, time };
  };
  const animator = C.createAnimator();
  if (table) table.onFrame = (time, dt) => { if (worn.rig) worn.rig.apply(animator.update(synthetic(time), dt)); };
  const poseButtons = Array.from(document.querySelectorAll('[data-pose]'));
  function setPose(next) {
    pose = next;
    poseButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pose === next)));
  }
  poseButtons.forEach((b) => { b.onclick = () => setPose(b.dataset.pose); });
  el('faceFront').onclick = () => table && table.face(0);
  el('faceBack').onclick = () => table && table.face(Math.PI);

  // ── 화면 흐름 ──
  const CONFIRM = { dress: '저장', create: '이 모습으로 방 만들기', join: '이 모습으로 참가', solo: '이 모습으로 달리기', room: '이 모습으로 바꾸기' };
  const LEAD = {
    dress: '닉네임과 색, 캐릭터를 정해요. 여기서 정한 모습으로 대기실에 들어가요.',
    create: '방을 만들기 전에 모습을 확인해요. 대기실에 들어간 뒤에는 바꿀 수 없어요.',
    join: '접속 코드를 넣고 모습을 확인해요.',
    room: '대기실에서 이름과 색, 캐릭터를 바꿔요. 바꾸면 준비가 풀려요.',
    solo: '봇 일곱 마리와 달려요. 모습을 확인하고 시작해요.',
  };
  let intent = 'dress';
  function openLocker(next) {
    intent = next;
    el('confirmText').textContent = CONFIRM[next];
    el('lockerLead').textContent = LEAD[next];
    el('codeRow').classList.toggle('hidden', next !== 'join');
    peekRoom();
    note('');
    homeNote('');
    showKind();
    if (next === 'room') {
      // 대기실 위에 겹쳐 띄운다(대기실은 그대로 둔다).
      layerOpener = document.activeElement;
      el('locker').classList.add('as-layer');
      el('locker').classList.remove('hidden');
      setLayerModal(true);
      mount('lockerSlot');
      if (table) { table.setSway(false); table.reset(); table.setTour(true); }
      setPose('rest');
    } else UI.panel('locker');
    // 입력에 초점을 줄 때 브라우저가 입력이 보이게 문서를 스크롤하면 좁은 화면에서 캐릭터 미리보기가 화면 위로 밀려난다(R39 B). 스크롤은 막고 초점만 둔다.
    // 이 화면의 목적물은 캐릭터라서 미리보기를 먼저 화면에 들인다. 이미 다 보이면 움직이지 않고(block:'nearest'), 320x211 처럼 입력과 함께 들어갈 수 없는 화면에서는 입력이 아니라 캐릭터를 택한다(입력은 스크롤로 닿는다).
    (next === 'join' ? el('code') : el('nickname')).focus({ preventScroll: true });
    el('lockerSlot').scrollIntoView({ block: 'nearest' });
  }
  // 겹쳐 띄운 캐릭터 로비는 모달이다(R40 S3): 뒤의 대기실과 머리말은 inert 로 막아 Tab 이 새거나 가려진 버튼이 눌리지 않게 하고,
  // Escape 로 닫고, 닫으면 초점을 연 단추로 돌려준다.
  let layerOpener = null;
  const behindLayer = () => [el('room'), document.querySelector('header.top')].filter(Boolean);
  function setLayerModal(on) {
    const box = el('locker');
    if (on) {
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-labelledby', 'lockerTitle');
    } else {
      box.removeAttribute('role');
      box.removeAttribute('aria-modal');
      box.removeAttribute('aria-labelledby');
    }
    for (const node of behindLayer()) node.inert = on;
  }
  // 겹쳐 띄운 캐릭터 로비를 닫는다.
  function closeLayer() {
    el('locker').classList.remove('as-layer');
    el('locker').classList.add('hidden');
    setLayerModal(false);
    mount('heroSlot');
    roomEdit = null;
    const back = layerOpener;
    layerOpener = null;
    if (back && document.contains(back) && !back.closest('.hidden')) back.focus({ preventScroll: true });
  }
  el('locker').addEventListener('keydown', (e) => {
    if (!el('locker').classList.contains('as-layer')) return;
    if (e.key === 'Escape') { e.preventDefault(); el('lockerBack').onclick(); return; }
    if (e.key !== 'Tab') return;
    // 초점이 층 안에서만 돈다(맨 끝에서 Tab 은 처음으로, 처음에서 Shift+Tab 은 끝으로).
    const items = [...el('locker').querySelectorAll('a[href], button, input, select, textarea, [tabindex]')]
      .filter((n) => !n.disabled && n.tabIndex >= 0 && n.getClientRects().length > 0);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  let roomEdit = null;
  function goHome() {
    UI.panel('home');
  }
  UI.onPanel((id) => {
    if (id === 'home') { mount('heroSlot'); if (table) { table.setTour(false); table.reset(); table.setSway(true); } setPose('run'); }
    else if (id === 'locker') { mount('lockerSlot'); if (table) table.setSway(false); setPose('rest'); if (table) { table.reset(); table.setTour(true); } }
  });
  UI.onColor(() => wear());
  el('nickname').addEventListener('input', () => wear());

  el('dress').onclick = () => openLocker('dress');
  el('create').onclick = () => openLocker('create');
  el('join').onclick = () => openLocker('join');
  el('solo').onclick = () => openLocker('solo');
  el('lockerBack').onclick = () => {
    if (intent === 'room') { picked = character.kind; closeLayer(); return; }
    // 뒤로 가도 닉네임과 색은 남는다. 올리다 만 종류는 확정된 것으로 되돌린다.
    UI.identity(false);
    picked = character.kind;
    goHome();
  };
  el('brand').onclick = (e) => { e.preventDefault(); if (UI.current() === 'locker') el('lockerBack').onclick(); else goHome(); };
  el('gameBack').onclick = goHome;

  const cleanCode = (text) => text.replace(/\D/g, '').slice(0, 4);
  // 코드를 네 자리 다 넣으면 방을 잠깐 들여다보고 쓰고 있는 닉네임·색을 보여 준다(2026-12-23 사용자 요청).
  // 이름 이스터에그의 참가자는 색 대신 ? 로 그린다(번호는 하나를 차지한다). 내 색이 이미 쓰이고 있으면 비어 있는 색으로 바꿔 둔다.
  let peekSeq = 0;
  // 받침이 있으면 으로, 없거나 ㄹ 받침이면 로
  const withRo = (word) => { const c = word.charCodeAt(word.length - 1) - 0xac00; return c >= 0 && c < 11172 && c % 28 !== 0 && c % 28 !== 8 ? '으로' : '로'; };
  function showRoster(text, rows) {
    const box = el('codeRoster');
    box.replaceChildren();
    box.classList.toggle('hidden', !text && !rows);
    if (text) { const p = document.createElement('p'); p.textContent = text; box.append(p); }
    if (!rows) return;
    const list = document.createElement('ul');
    for (const who of rows) {
      const li = document.createElement('li');
      const chip = document.createElement('span');
      chip.className = 'swatch-mini';
      if (who.egg) { chip.textContent = '?'; chip.title = '비밀 차림새'; }
      else { chip.style.background = UI.colors[who.seat][1]; chip.title = who.seat + 1 + '번 ' + UI.colors[who.seat][0]; }
      const name = document.createElement('span');
      name.textContent = ' ' + who.name + (who.egg ? '' : ' · ' + (who.seat + 1) + '번 ' + UI.colors[who.seat][0]);
      li.append(chip, name);
      list.append(li);
    }
    box.append(list);
  }
  function peekRoom() {
    const code = cleanCode(el('code').value);
    const mine = ++peekSeq;
    if (code.length !== 4 || intent !== 'join') { showRoster('', null); return; }
    showRoster('방을 확인하는 중이에요…', null);
    window.JuryNet.peek(code).then((room) => {
      if (mine !== peekSeq) return;
      if (room.started) { showRoster('이미 시작된 방이에요. 다음 판 대기실에서 입장해 주세요.', null); return; }
      const rows = room.players.filter((p) => Number.isInteger(p.seat) && p.seat >= 0 && p.seat < UI.colors.length).map((p) => ({ name: String(p.name || ''), seat: p.seat, egg: p.egg === true }));
      const used = new Set(rows.map((p) => p.seat));
      const free = UI.colors.map((_, n) => n).filter((n) => !used.has(n));
      if (!free.length) { showRoster('참가자 여덟 명이 모두 모였어요. 관전으로 입장해 주세요.', rows); return; }
      let note = '쓰고 있는 닉네임과 색이에요. 닉네임만 겹치지 않으면 들어갈 수 있어요.';
      if (used.has(UI.seat())) {
        const pick = free.reduce((best, n) => (Math.abs(n - UI.seat()) < Math.abs(best - UI.seat()) ? n : best), free[0]);
        UI.selectColor(UI.colors[pick][1]);
        note += ' 고른 색을 다른 참가자가 쓰고 있어서 ' + (pick + 1) + '번 ' + UI.colors[pick][0] + withRo(UI.colors[pick][0]) + ' 바꿔 두었어요.';
      }
      showRoster(note, rows);
    }, (error) => { if (mine === peekSeq) showRoster(error && error.message ? error.message : '방을 확인하지 못했어요.', null); });
  }
  el('code').addEventListener('input', () => { el('code').value = cleanCode(el('code').value); peekRoom(); });

  // 관전은 캐릭터가 필요 없으므로 로비를 거치지 않고 코드만 묻는다.
  el('spectate').onclick = () => {
    UI.dialog(
      '<h2>관전하기</h2><p>보고 싶은 방의 접속 코드를 넣어 주세요.</p>' +
        '<label for="watchCode">접속 코드</label><input id="watchCode" maxlength="4" inputmode="numeric" autocomplete="off" placeholder="숫자 네 자리" />' +
        '<p class="notice" id="watchNotice" role="status"></p><button class="primary" id="watchGo">관전 시작</button>',
    );
    const input = el('watchCode');
    input.addEventListener('input', () => { input.value = cleanCode(input.value); });
    input.focus();
    el('watchGo').onclick = () => {
      if (input.value.length !== 4) { el('watchNotice').textContent = '접속 코드는 숫자 네 자리예요.'; input.focus(); return; }
      el('dialog').close();
      enter({ intent: 'spectate', code: input.value, hideCode: false, profile: null, character: null });
    };
  };

  el('confirm').onclick = () => {
    // 혼자 달릴 때와 저장만 할 때는 닉네임이 없어도 된다.
    const profile = UI.identity(intent === 'create' || intent === 'join' || intent === 'room');
    if (!profile) return;
    if (picked !== character.kind) {
      note(picked === 'skin' ? '스킨 PNG를 올리거나 기본 토끼를 골라 주세요.' : '모델 파일과 그림을 올리거나 기본 토끼를 골라 주세요.');
      return;
    }
    let code = '';
    if (intent === 'join') {
      code = cleanCode(el('code').value);
      if (code.length !== 4) { note('접속 코드는 숫자 네 자리예요.'); el('code').focus(); return; }
    }
    const kept = keep();
    if (intent === 'room') {
      const done = roomEdit;
      closeLayer();
      if (done) done({ profile, character: publicCharacter() });
      return;
    }
    if (intent === 'dress') {
      goHome();
      homeNote(kept ? '저장했어요.' : '모습은 정했지만 이 기기에 보관하지 못했어요. 페이지를 닫으면 올린 캐릭터는 다시 골라야 해요.');
      return;
    }
    enter({ intent, code, hideCode: intent === 'create' && el('hideCode').checked, profile, character: publicCharacter() });
  };
  // 밖으로 넘길 때는 만들어 둔 뼈대(built)를 빼고 파일 내용만 준다. 받는 쪽이 같은 검사기로 다시 세운다.
  function publicCharacter() {
    if (character.kind === 'rabbit') return { kind: 'rabbit' };
    if (character.kind === 'skin') return { kind: 'skin', image: character.image, earBand: character.earBand };
    return { kind: 'model', model: character.model, image: character.image };
  }

  // 대기실(15단계)과 경기(11단계)가 JuryRunHome.onEnter 를 채운다. 참을 돌려주면 그쪽이 화면을 넘겨받은 것이다.
  function enter(request) {
    api.last = request;
    if (typeof api.onEnter === 'function' && api.onEnter(request) === true) return;
    if (request.intent === 'solo') {
      el('gameSoon').textContent = '경기 화면은 아직 만드는 중이에요. 지금은 캐릭터를 꾸미는 데까지 할 수 있어요.';
      UI.panel('game');
    } else {
      // 방에 접속하는 부분이 아직 없을 때의 안내. 화면은 홈으로 돌려 둔다.
      goHome();
      UI.dialog('<h2>아직 준비 중이에요</h2><p>다른 사람의 방에 들어가는 기능은 만드는 중이에요. 지금은 방 만들기와 혼자 달리기로 대기실까지 볼 수 있어요.</p><button class="primary" id="understood">알겠어요</button>');
      el('understood').onclick = () => el('dialog').close();
    }
  }

  // 입장 코드 가리기 선택은 이 기기에 기억한다.
  el('hideCode').checked = UI.read('hide-code') === '1';
  el('hideCode').onchange = () => UI.save('hide-code', el('hideCode').checked ? '1' : '0');

  const api = {
    onEnter: null, last: null, home: goHome,
    // 대기실에서 이름·색·캐릭터를 바꾼다. 확정하면 done({ profile, character }) 를 부른다.
    editInRoom(done) { roomEdit = done; openLocker('room'); }, rollOf, visibleShare, VISIBLE_MIN,
    get character() { return publicCharacter(); },
    get table() { return table; },
    // 기본 토끼 그림({ width, height, rgba }). 못 읽었으면 null. 대기실이 같은 그림으로 참가자를 세운다.
    rabbitSkin: () => skinReady.then(() => rabbitSkin),
    // 참가자 한 명의 캐릭터를 세운다(경기 화면이 쓴다). who = { name, seat, bot, character }.
    // 받은 캐릭터는 같은 검사기로 다시 세우고, 실패하거나 봇이면 자리의 차림새를 입은 기본 토끼다. 기본 토끼 그림을 아직 못 읽었으면 null.
    // 돌려주는 값: { rig, look, dispose() }
    rigFor(who) {
      const name = who.bot ? '' : String(who.name || '');
      const look = C.lookFor(name, who.seat, rollOf(name.normalize('NFC').trim()));
      let built = rabbitBuilt, image = null;
      const ch = who.bot ? null : who.character;
      if (ch && ch.kind !== 'rabbit') {
        try {
          built = ch.kind === 'skin' ? C.load({ kind: 'skin', image: ch.image, earBand: ch.earBand }) : loadModel(ch.model, ch.image);
          image = ch.image;
        } catch (error) {
          built = rabbitBuilt; image = null;
        }
      }
      if (!image) {
        if (!rabbitSkin) return null;
        built = C.builtFor(look);   // 이름 이스터에그의 옷·소품(수박 등)이 있으면 그 모델
        image = C.dressLook(rabbitSkin.rgba, look);
      }
      const texture = C.textureFrom(THREE, image.rgba, image.width, image.height);
      const materials = C.materials(THREE, texture);
      const rig = C.toThree(THREE, built, materials.skin, materials.plain, materials.outline, materials.overlay);
      return { rig, look, dispose() { rig.dispose(); for (const m of Object.values(materials)) m.dispose(); texture.dispose(); } };
    },
  };
  window.JuryRunHome = api;

  setPose(pose);
  showKind();
  wear();
  await Promise.all([skinReady, restore()]);
  showKind();
  wear();
})();

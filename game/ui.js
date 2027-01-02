// 화면 공용 부품: 아이콘, 색 고르기, 패널 전환, 대화상자, 저장소.
// cotton-hop 의 game/ui.js 를 복사해 Jury Run! 에 맞게 고쳤다(작업 순서 14단계). 달라진 것:
//   - 색은 캐릭터 규격의 여덟 벌(DashCharacter.PALETTE)이다. 번호 1~8 과 함께 보인다.
//   - 패널이 넷이다(home, locker, room, game).
//   - 무한 모드 기록은 없다. 소리는 경기 화면(11단계)에서 넣는다.
// 방·접속 코드(15단계)가 복사해 올 app.js·network.js 가 찾는 이름을 그대로 둔다(전역 HopUI, el, identity, panel, dialog, device, roomSeed).
(function () {
  'use strict';
  const paths = {
    book: 'M3 5q5-2 9 1 4-3 9-1v14q-5-2-9 1-4-3-9-1z M12 6v14',
    mute: 'M11 5 6 9H3v6h3l5 4z M16 9l6 6m0-6-6 6',
    sound: 'M11 5 6 9H3v6h3l5 4z M15 9q3 3 0 6m3-9q6 6 0 12',
    flag: 'M5 21V3m0 1q4-3 8 0t7 0v9q-4 2-7-1t-8 0',
    users: 'M4 20v-2a5 5 0 0 1 10 0v2 M18 14q3 1 3 6 M12 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0m4-3q5 0 3 6',
    timer: 'M20 14a8 8 0 1 1-16 0 8 8 0 1 1 16 0 M9 2h6m-3 0v4m0 4v4l3 1',
    bunny:
      'M6 12Q2 0 6 2q3 0 5 8h2q2-9 5-8 3 1-1 10 5 3 2 7-2 3-7 3t-7-3q-2-4 1-7z M8 16h.1m7.9 0h.1m-5.2 2q1.2 1 2.4 0',
    gamepad:
      'M7 6h10q3 0 4 5l1 6q0 4-3 3l-4-4H9l-4 4q-3 1-3-3l1-6q1-5 4-5z M5.5 11h5m-2.5-2.5v5m7-3h.2m3 2h.2',
    plus: 'M12 5v14m-7-7h14',
    key: 'M14 3a6 6 0 1 1-2 11l-7 7H2v-4l7-7a6 6 0 0 1 5-7z M16 7h.1',
    shoe: 'm3 15 4-8 3 2q0 6 6 5l4 2q2 2 0 4H4q-3-1-1-5z M4 17q6 2 16 1',
    eye: 'M2 12q10-15 20 0-10 15-20 0z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    copy: 'M8 8h12v13H8z M5 16H3V3h13v2',
    trophy: 'M7 3h10v6q0 6-5 6t-5-6z M7 5H3q0 7 5 7m9-7h4q0 7-5 7m-4 3v5m-5 1h10',
    up: 'M12 20V4m-7 7 7-7 7 7',
    spark: 'm12 2 2.4 7.5L22 12l-7.6 2.5L12 22l-2.4-7.5L2 12l7.6-2.5z',
    close: 'm5 5 14 14m0-14L5 19',
  };
  function icons(container = document) {
    for (const i of container.querySelectorAll('i[data-icon]')) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'icon');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(svg.namespaceURI, 'path');
      path.setAttribute('d', paths[i.dataset.icon]);
      svg.append(path);
      i.replaceWith(svg);
    }
  }
  // 여덟 벌의 이름. 순서와 색은 캐릭터 규격(PALETTE)을 따른다. 색 값은 털색이고, 번호는 자리(1~8)다.
  const names = ['딸기', '포도', '소다', '민트', '꿀', '살구', '블루베리', '자두'];
  const colors = DashCharacter.PALETTE.map((look, i) => [names[i], look.fur, look.mark]);
  const el = (id) => document.getElementById(id);
  const read = (key) => {
    try {
      return localStorage.getItem('juryrun-' + key);
    } catch {
      return null;
    }
  };
  const save = (key, v) => {
    try {
      localStorage.setItem('juryrun-' + key, v);
      return true;
    } catch {
      return false;
    }
  };
  const forget = (key) => {
    try {
      localStorage.removeItem('juryrun-' + key);
    } catch {}
  };
  // 방장의 강퇴 차단에 쓰는 기기 토큰. 저장소를 못 쓰면 이 페이지가 열려 있는 동안만 유지한다.
  let deviceToken = null;
  function device() {
    if (deviceToken) return deviceToken;
    const saved = read('device');
    if (typeof saved === 'string' && /^[0-9a-f]{32}$/.test(saved)) return (deviceToken = saved);
    deviceToken = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
    save('device', deviceToken);
    return deviceToken;
  }
  // 방 경기 시드. 입력 문자열 "코드|회차|닉네임:색상,…"를 UTF-8 바이트 기준 FNV-1a 32비트로 해시한다.
  // 참가자는 `닉네임:색상` 문자열의 코드포인트 오름차순으로 정렬하며 관전자는 명단에 없으므로 영향이 없다.
  function codePointOrder(a, b) {
    const x = Array.from(a, (c) => c.codePointAt(0)),
      y = Array.from(b, (c) => c.codePointAt(0));
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
    return x.length - y.length;
  }
  function roomSeed(code, round, players) {
    const joined = players.map((p) => p.name + ':' + p.color).sort(codePointOrder).join(',');
    let hash = 0x811c9dc5;
    for (const byte of new TextEncoder().encode(code + '|' + round + '|' + joined)) {
      hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
    }
    return hash;
  }
  const listeners = [];
  const colorButtons = colors.map(([name, fur, mark], i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'swatch';
    button.style.setProperty('--swatch', fur);
    button.style.setProperty('--swatch-mark', mark);
    button.setAttribute('aria-label', i + 1 + '번 ' + name);
    button.title = i + 1 + '번 ' + name;
    button.textContent = String(i + 1);
    button.onclick = () => selectColor(fur);
    el('swatches').append(button);
    return button;
  });
  let selected;
  function selectColor(color) {
    let idx = colors.findIndex((v) => v[1] === color);
    if (idx < 0) idx = 0;
    selected = colors[idx][1];
    el('colorName').textContent = idx + 1 + '번 ' + colors[idx][0];
    document.documentElement.style.setProperty('--color', selected);
    colorButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === idx)));
    save('color', selected);
    for (const f of listeners) f(idx);
  }
  // 고른 자리 번호(0~7).
  const seat = () => Math.max(0, colors.findIndex((v) => v[1] === selected));
  const PANELS = ['home', 'locker', 'room', 'game'];
  function panel(id) {
    // 누르던 단추가 숨겨지면 초점이 문서 루트로 떨어져 키보드·화면 낭독 사용자가 길을 잃는다. 초점이 어딘가 있었으면 새 패널 제목으로 옮긴다.
    const hadFocus = document.activeElement && document.activeElement !== document.body;
    for (const name of PANELS) el(name).classList.toggle('hidden', name !== id);
    // :has() 를 지원하지 않는 엔진(Chrome 105 미만·Safari 15.4 미만·Firefox 121 미만)에서도 배너 위치 규칙이 동작하도록 현재 패널을 문서에 적어 둔다(R52 뿌리 5).
    document.body.dataset.panel = id;
    window.scrollTo(0, 0);
    const heading = hadFocus && el(id).querySelector('h1, h2');
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    for (const f of panelListeners) f(id);
  }
  const panelListeners = [];
  const current = () => PANELS.find((name) => !el(name).classList.contains('hidden'));
  function dialog(html) {
    el('dialogContent').innerHTML = html;
    icons(el('dialogContent'));
    if (!el('dialog').open) el('dialog').showModal();
  }
  // 닉네임과 색. required 인데 닉네임이 비었으면 안내하고 null 을 돌려준다.
  function identity(required) {
    const name = el('nickname').value.trim().slice(0, 12);
    if (!name && required) {
      el('notice').textContent = '참가자에게 보일 닉네임을 입력해 주세요.';
      el('nickname').focus();
      return null;
    }
    if (name) save('name', name);
    else forget('name');
    return { name: name || '달리는 토끼', color: selected, seat: seat() };
  }
  // ───────── 효과음 (작업 순서 13단계와 묶은 소리, 2027-01-01) ─────────
  // 파일을 쓰지 않는다. 브라우저의 소리 장치(Web Audio)로 짧은 음을 만들어 낸다(외부 파일 0개, 용량 0).
  // sound(name): 이름에 맞는 효과음 하나를 낸다. 이 기기에 'sound' 를 'off' 로 저장해 두면(대기실의 '소리' 단추) 내지 않는다.
  // 소리 하나는 음 몇 개의 차례다. 음 하나: [파형, 시작 주파수, 끝 주파수, 길이(초), 세기, 시작 시각(초)]. 파형 'noise' 는 잡음이다.
  // 세기는 모두 작게 잡았다(가장 큰 것이 0.07). 크기와 음색은 사람이 들어 보고 정한다.
  const SOUNDS = {
    jump: [['sine', 420, 720, 0.09, 0.05, 0]],
    land: [['triangle', 180, 110, 0.07, 0.04, 0]],
    clear: [['sine', 990, 1320, 0.05, 0.025, 0]],
    trip: [['sawtooth', 220, 90, 0.18, 0.05, 0], ['noise', 0, 0, 0.08, 0.03, 0]],
    fall: [['sine', 520, 120, 0.45, 0.06, 0]],
    respawn: [['sine', 300, 600, 0.15, 0.04, 0]],
    pickup: [['sine', 660, 660, 0.06, 0.05, 0], ['sine', 990, 990, 0.08, 0.05, 0.06]],
    use: [['square', 520, 780, 0.1, 0.035, 0]],
    hit: [['noise', 0, 0, 0.14, 0.06, 0], ['square', 180, 120, 0.14, 0.04, 0]],
    block: [['sine', 1200, 800, 0.12, 0.04, 0]],
    dash: [['sawtooth', 200, 620, 0.2, 0.03, 0]],
    tramp: [['sine', 300, 900, 0.18, 0.05, 0]],
    ski: [['sine', 400, 1000, 0.35, 0.045, 0]],
    deck: [['triangle', 500, 700, 0.08, 0.04, 0]],
    shoulder: [['triangle', 150, 110, 0.09, 0.06, 0]],
    rage: [['sawtooth', 300, 450, 0.12, 0.04, 0], ['sawtooth', 450, 680, 0.14, 0.04, 0.1]],
    rocket: [['sawtooth', 120, 700, 0.6, 0.04, 0], ['noise', 0, 0, 0.5, 0.025, 0]],
    dice: [['square', 700, 700, 0.03, 0.03, 0], ['square', 900, 900, 0.03, 0.03, 0.05], ['square', 800, 800, 0.03, 0.03, 0.1]],
    lock: [['square', 1320, 1320, 0.07, 0.05, 0]],
    count: [['sine', 660, 660, 0.09, 0.06, 0]],
    go: [['sine', 990, 990, 0.28, 0.07, 0]],
    finish: [['sine', 660, 660, 0.1, 0.05, 0], ['sine', 880, 880, 0.1, 0.05, 0.1], ['sine', 1320, 1320, 0.22, 0.05, 0.2]],
    win: [['sine', 784, 784, 0.1, 0.06, 0], ['sine', 988, 988, 0.1, 0.06, 0.1], ['sine', 1175, 1175, 0.1, 0.06, 0.2], ['sine', 1568, 1568, 0.32, 0.06, 0.3]]
  };
  let audio = null, noiseBuffer = null;
  function audioCtx() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    audio = audio || new AC();
    if (audio.state === 'suspended') audio.resume();
    return audio;
  }
  function sound(name) {
    const notes = SOUNDS[name];
    if (!notes || read('sound') === 'off') return false;
    try {
      if (!audioCtx()) return false;
      const t0 = audio.currentTime;
      for (const [wave, f0, f1, dur, gain, at] of notes) {
        const t = t0 + at, v = audio.createGain();
        v.gain.setValueAtTime(0.0001, t); v.gain.linearRampToValueAtTime(gain, t + 0.005); v.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        v.connect(audio.destination);
        let src;
        if (wave === 'noise') {
          if (!noiseBuffer) { noiseBuffer = audio.createBuffer(1, audio.sampleRate, audio.sampleRate); const d = noiseBuffer.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
          src = audio.createBufferSource(); src.buffer = noiseBuffer;
        } else {
          src = audio.createOscillator(); src.type = wave;
          src.frequency.setValueAtTime(f0, t); if (f1 !== f0) src.frequency.exponentialRampToValueAtTime(f1, t + dur);
        }
        src.connect(v); src.start(t); src.stop(t + dur + 0.02);
      }
      return true;
    } catch (error) { return false; }   // 소리를 못 내도 게임은 그대로 간다
  }
  // 소리 장치는 처음 만들 때 한 번 멈칫한다(R48 P3-19: 20판 중 처음 경고음 때 212ms). 사용자 조작 안(경기 시작을 누른 순간)에서 미리 만든다.
  sound.warm = () => { if (read('sound') === 'off') return; try { audioCtx(); } catch (error) { /* 소리를 못 내도 게임은 그대로 간다 */ } };
  sound.names = Object.keys(SOUNDS);
  // 레인별 난이도(15단계)의 단계 설명. 경기 화면의 출발 전 안내가 쓴다(칸 0 은 쓰지 않는다). 봇의 수준(1~8)과는 다른 것이다.
  const stageHint = ['', '장애물이 가장 적어요', '장애물이 적어요', '기본 코스예요', '창틀이 늘고 방해물 예고가 짧아요', '창틀이 가장 많고 방해물 예고가 가장 짧아요'];
  // 배경음은 없다. 복사해 온 껍데기가 부르는 이름만 둔다.
  function music() {}
  function showHelp() {
    dialog(
      '<h2>게임 방법</h2>' +
        '<p><b>결승선을 먼저 지난 토끼</b>가 이겨요. 코스는 500m이고 한 판은 1분쯤 걸려요. 80초가 지나면 가장 멀리 간 토끼가 이겨요.</p>' +
        '<ul>' +
        '<li>달리기는 토끼가 알아서 해요. 여덟 레인에서 나란히 달리고, 레인은 바뀌지 않아요. 다만 폭이 있는 맵(수박 해변·달빛 야시장)에서는 ← →·A·D로 자리를 옮길 수 있어요. 폰에서는 왼쪽 절반을 좌우로 끌어요.</li>' +
        '<li><b>점프</b>는 Space, 폰에서는 화면을 톡 누르면 돼요(왼쪽 절반은 끌면 점프가 아니라 가속·감속·좌우 이동이에요). ↑·W는 짧은 가속·사다리 오르기, ↓·S는 감속이에요. 톡 치면 낮게, 꾹 누르면 높게 뛰어요.</li>' +
        '<li>울타리·벽·구덩이는 높게, 도너츠 구멍과 고리는 낮게 뛰어 지나가요. 머리 위 캔디케인 막대는 뛰지 않는 것이 정답이고, 푸딩은 위에 그려진 갈색 줄무늬 위에서 눌러 뛰어야 해요(앞 바닥에서 누르면 걸려요). 밟고 내려오면 1초 동안은 울타리·벽 같은 장애물에 걸리지 않아요(구덩이는 그대로 빠져요). 솟는 사탕 말뚝은 내려오는 박자를 보고 지나가요.</li>' +
        '<li>맵마다 길이 달라요. 얼음빛 <b>미끄럼틀</b>에서는 저절로 빨라지고 아이템을 못 써요. 끝이 위로 휜 도약대에서는 끝에서 점프를 누르면 더 멀리 날아요. <b>굽잇길</b>은 휘는 쪽 방향키를 누르고, <b>사다리</b>는 ↑를 누르면 빨리 올라요. 발판 다리는 도약 표시에서 뛰어 올라타면 지름길이에요. 줄무늬 기둥은 뛰어넘지 못하니 빈 자리로 옮겨 지나가요.</li>' +
        '<li><b>레인별 난이도</b>: 대기실의 \'난이도\' 단추에서 토끼마다 코스의 난이도(1~5단계, 3단계가 기본)를 제안할 수 있어요. 달리는 사람의 과반이 찬성하면 확정되고, 아니면 모두 기본 코스로 달려요.</li>' +
        '<li><b>카트 모드</b>: 대기실의 맵 고르기에서 방장이 \'구름섬 카트\'를 고르면 굽은 길을 좌우로 조향하며 빠르게 달려요. 장애물 줄은 빈 칸으로 비키거나 뛰어넘어요. 바닥의 초록 가속 발판을 밟으면 잠깐 빨라지고, 보라 감속 발판은 밟는 동안 느려지니 비키거나 뛰어넘어요. ← → 로 조향, 스페이스로 점프, Shift 로 부스터 — 시간이 지나면 하나씩 쌓이고(네 개까지) 뒤처질수록 빨리 쌓여요. 가진 수는 단추 위의 점으로 보여요. 빨라진 중에 이어서 또 쓰면 겹친 동안 그만큼 더 빨라져요(모았다가 곧은 길에서 한꺼번에 쓰면 세요). 굽은 길에서 조향과 함께 길게 누르면 미끄러지며 부스터를 하나 더 모아요. E 로 아이템. 폰은 화면 왼쪽을 좌우로 끌어 조향하고, 오른쪽을 눌러 점프하고, 부스터 단추로 부스터를 써요. 다른 토끼와 부딪히면 서로 옆으로 밀려요(빨라지거나 느려지지는 않아요).</li>' +
        '<li>장애물을 깨끗하게 넘을 때마다 조금씩 빨라져요. 걸리면 잠깐 느려지고 쌓인 속도가 사라져요. 탈락은 없어요.</li>' +
        '<li><b>아이템</b>은 풍선 줄을 지나면 한 개 받고, E·Shift·Enter나 화면 오른쪽 아래의 둥근 아이템 칸으로 써요(카트 모드에서는 Shift 가 부스터라 E·Enter 로 써요). 순위가 낮을수록 센 아이템이 나와요.</li>' +
        '<li>돌풍·유성·불량 토끼 같은 방해물은 먼저 예고가 뜨고, 앞서 달리는 레인을 더 자주 노려요.</li>' +
        '</ul>' +
        '<button class="primary" id="understood">알겠어요</button>',
    );
    el('understood').onclick = () => el('dialog').close();
  }
  el('help').onclick = showHelp;
  document.querySelector('.dialog-close').onclick = () => el('dialog').close();
  el('dialog').addEventListener('click', (e) => {
    if (e.target === el('dialog')) el('dialog').close();
  });
  selectColor(read('color'));
  el('nickname').value = read('name') || '';
  icons();
  // 예상하지 못한 오류를 화면 아래에 알린다(빈 화면으로 조용히 멈추지 않게). 무엇이 어디서 났는지 적어 두어 그대로 전해 줄 수 있게 한다.
  function oops(text) {
    const box = el('oops');
    if (!box) return;
    box.textContent = '문제가 생겼어요. 새로고침해 주세요. (' + text + ')';
    box.classList.remove('hidden');
  }
  // 글을 드래그해 고른 채가 아니면 눌러서 닫는다(R50 P3: 복사할 수 있어야 하고, 가려진 조작이 눌려서도 안 된다)
  el('oops')?.addEventListener('click', (e) => {
    if (String(window.getSelection() || '')) return;
    e.currentTarget.classList.add('hidden');
  });
  window.addEventListener('error', (e) => { if (e.message) oops(e.message + (e.filename ? ' @ ' + e.filename.split('/').pop() + ':' + e.lineno : '')); });
  window.addEventListener('unhandledrejection', (e) => { oops(String((e.reason && e.reason.message) || e.reason)); });
  window.HopUI = {
    el, colors, identity, panel, current, dialog, sound, music, stageHint, icons, device, roomSeed, read, save, forget, seat, selectColor,
    onColor: (f) => listeners.push(f),
    onPanel: (f) => panelListeners.push(f),
  };
  window.JuryUI = window.HopUI;
})();

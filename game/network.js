// 방 접속. cotton-hop 의 game/network.js 를 복사해 Jury Run! 에 맞게 고쳤다(작업 순서 15단계의 접속 부분).
// 연결을 맺어 주는 것은 PeerJS 공용 서버이고, 연결된 뒤에는 방장 기기를 가운데에 두고 참가자·관전자가 직접 붙는다.
// 달라진 것:
//   - 명단을 여기서 들고 있지 않는다. 자리의 상태(사람·봇·빈자리, ready)는 대기실(game/lobby.js)의 Model 이 갖고,
//     방장은 hooks.room() 이 돌려주는 방 정보를 그대로 나눠 준다. 입장·퇴장·준비·캐릭터는 hooks 로 대기실에 알린다.
//   - 입력은 { k: 'input', epoch, seq, i } 이고 i 는 게임이 정한다({ jump, item }).
//   - 대기실 준비 { k: 'lobbyReady', on } 과 캐릭터 전달 { k: 'look', id, character } 가 생겼다.
//     (경기 직전 화면 준비를 알리는 'ready' 는 그대로 있다. 이름이 겹치지 않게 대기실 쪽을 lobbyReady 라고 했다.)
//   - 버전은 아래 version(규약이 바뀔 때마다 올린다), 접두어 jury-run-v1-. Jury Up! 의 방과 섞이지 않는다.
// hooks
//   공통  isHost, onProgress(stage, message), onError(message, retryable), onNotice(message),
//         onRoom(room, selfId), onStart(info), onGo(), onState(state), onBack(room), onLook(id, character)
//   방장  hideCode, self: { name, color }, room() → 방 정보,
//         onJoin({ id, name, color }) → 참이면 받아들임, 문자열이면 그 이유로 거절,
//         onProfile(id, { name, color }) → 참이면 바꿈, 문자열이면 그 이유로 거절,
//         onLeave(id), onLobbyReady(id, on), onInput(id, i),
//         roster() → [{ name, seat, egg }] (입장 전 들여다보기에 보여 줄 참가자 목록. egg 는 이름 이스터에그)
//   참가  code, p: { name, color } (관전이면 null), character(보낼 캐릭터. 기본 토끼면 null)
(function () {
  'use strict';
  const prefix = 'jury-run-v1-',
    version = 20;   // 20: 카트 모드에서 토끼끼리 부딪혀 옆으로 밀린다 — 같은 입력의 계산이 달라진다(2027-01-02). 19: 카트 모드에서 부스터가 겹친 구간은 더 빠르다(여러 겹) — 그 판의 상태에 칸이 넷 늘었다(2027-01-02). 18: 카트 모드의 부스터 시간·쿨타임을 늘리고 겹쳐 쓰면 더해지게 했다 — 같은 입력의 계산이 달라진다(2027-01-02). 17: 카트 맵을 키우고 발판을 넣었다 — 길과 그 판의 상태(밟고 있는 발판 칸)가 다르다(2027-01-02). 16: 카트 맵에 장애물 줄을 다시 놓는다 — 같은 맵인데 그 판의 계산이 달라진다(2027-01-02). 15: 카트 모드의 쿨타임 부스터 — 그 판의 상태에 칸이 하나 늘었다(2027-01-01). 14: 카트 모드(18단계 advance) — 시작 알림에 advance, 방 정보에 kart 가 실리고 그 판의 상태·입력 형식이 다르다(2027-01-01). 구 참가자는 기본 경기를 그린다. 13: 레인별 난이도(15단계) — 방 정보에 배정(plan)이, 시작 알림의 명단에 단계(stage)가 실리고 plan·vote 메시지가 생겼다(2027-01-01). 구 참가자는 다른 길을 그린다. 12: 상태를 줄여 보내고(기본값인 칸 생략, game/race.js 의 slim·fatten) 입력에 누른 틱(t)을 싣는다(2027-01-01). 구 참가자는 빠진 칸을 채우지 못한다. 11: 방장이 끝을 over 로 알린다(우승 뒤 30초 유예, 2026-12-26). 구 참가자는 우승 즉시 결과를 띄워 틀린 표를 보인다. 10: 시작 알림에 맵 아이디(map)가 실린다(12단계)
  const errors = {
    'peer-unavailable': '그 코드로 열린 방을 찾지 못했어요. 방장에게 4자리 코드를 다시 확인해 주세요.',
    'browser-incompatible': '이 브라우저에서 WebRTC를 사용할 수 없어요. 최신 브라우저로 HTTPS 주소를 열어 주세요.',
    'unavailable-id': '접속 코드가 사용 중이에요. 방 만들기를 다시 눌러 주세요.',
    network: '공개 연결 중개 서비스에 닿지 못했어요. 네트워크를 바꾸거나 혼자 달리기를 해 주세요.',
    webrtc: '두 기기 사이에 연결 경로를 열지 못했어요. 두 기기를 같은 일반 Wi-Fi나 한 휴대폰의 핫스팟에 연결한 뒤 다시 시도해 주세요.',
  };
  const stages = {
    broker: [15000, '공개 중개 서비스에 이 기기를 등록하고 있어요.',
      '중개 서비스 등록 시간이 초과됐어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'],
    transport: [45000, '방장 기기와 연결 중이에요. 직접 연결과 중계 경로를 확인하고 있어요.',
      '방장과의 연결 시간이 초과됐어요. 방장 화면을 열어 두고, 두 기기를 같은 일반 Wi-Fi나 한 휴대폰의 핫스팟에 연결한 뒤 다시 시도해 주세요.'],
    admission: [15000, '기기 연결을 마쳤어요. 방장의 입장 응답을 기다리고 있어요.',
      '기기는 연결됐지만 방장의 입장 응답 시간이 초과됐어요. 방장이 게임 탭을 열어 둔 뒤 다시 시도해 주세요.'],
    room: [12000, '방장이 입장을 승인했어요. 대기실 정보를 받고 있어요.',
      '입장 승인 후 대기실 정보를 받는 시간이 초과됐어요. 방장 화면을 열어 둔 뒤 다시 시도해 주세요.'],
  };
  const stageCodes = { broker: 'REG', transport: 'ICE', admission: 'JOIN', room: 'ROOM' };
  const uniqueId = () => crypto.randomUUID?.() ||
    Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, '0')).join('');
  const random = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
  // 캐릭터 한 벌의 전송 크기 상한(문자 수). 그림과 모델이 각각 32KB 이하라 이 안에 든다.
  const LOOK_LIMIT = 120000;
  const okLook = (ch) => !!ch && typeof ch === 'object' && (ch.kind === 'skin' || ch.kind === 'model') &&
    typeof ch.png === 'string' && ch.png.startsWith('data:image/png;base64,') &&
    (ch.kind === 'skin' || typeof ch.model === 'string') && JSON.stringify(ch).length <= LOOK_LIMIT;

  // TURN 자격증명 Worker (turn-worker/). 허용 출처에서만 응답하고, 자격증명은 2시간 뒤 만료된다.
  const ICE_URL = 'https://jury-run-turn.deathart.workers.dev/ice';
  const ICE_TIMEOUT_MS = 3000;
  const ICE_REUSE_MS = 3600000;
  let iceCache = null;

  // PeerJS 기본 ICE에서 이미 종료된 무료 TURN(turn.peerjs.com)을 빼고 STUN을 남긴다.
  function fallbackConfig() {
    const defaults = window.peerjs?.util?.defaultConfig;
    if (!Array.isArray(defaults?.iceServers)) return null;
    const stun = defaults.iceServers.filter((s) => !String(Array.isArray(s.urls) ? s.urls[0] : s.urls).startsWith('turn'));
    return { ...defaults, iceServers: [...stun, { urls: 'stun:stun.cloudflare.com:3478' }] };
  }

  // Worker에서 ICE 서버를 받는다. 실패·지연(3초)·형식 오류면 STUN만 쓰는 기본값으로 넘어간다.
  async function loadIce() {
    if (iceCache && Date.now() - iceCache.at < ICE_REUSE_MS) return iceCache.config;
    const fallback = fallbackConfig();
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => ctl?.abort(), ICE_TIMEOUT_MS);
    try {
      const res = await fetch(ICE_URL, { cache: 'no-store', signal: ctl?.signal });
      if (!res.ok) return fallback;
      const data = await res.json();
      if (!Array.isArray(data?.iceServers) || !data.iceServers.length) return fallback;
      const config = { ...(window.peerjs?.util?.defaultConfig || {}), iceServers: data.iceServers };
      iceCache = { at: Date.now(), config };
      return config;
    } catch {
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  }

  function open(hooks) {
    const channels = new Map(),
      pairs = new Map(),
      admissions = new Map(),
      kicked = new Set(),
      looks = new Map();   // 방장이 보관하는 캐릭터: 참가자 id → 캐릭터. 새로 들어온 연결에 모두 보낸다
    let peer,
      upstream,
      closed = false,
      phase = 'lobby',
      seq = 0,
      tries = 0,
      epoch = 0,
      lastSeen = Date.now(),
      timer,
      stage = null,
      iceInfo = null,
      stopIceWatch = null,
      heartbeat;
    let code = hooks.code,
      localId = null,
      latest = null,
      joined = false;
    const host = hooks.isHost;
    let localReady = false,
      misses = 0,
      lastStateAt = 0,
      staleNotice = false,
      prepareTimer;
    const waiting = new Set();
    const api = {
      get id() { return localId; },
      get code() { return code; },
      get latest() { return latest; },
      get phase() { return phase; },
      ready, resync, close, input, start, back, state, kick, lobby, lobbyReady, plan, vote, profile, look,
    };
    function send(c, m) {
      if (c?.open) c.send(m);
    }
    function broadcast(msg, except) {
      for (const [key, c] of channels) if (key !== except) send(c, msg);
    }
    function trackIce(c) {
      const rtc = c.peerConnection;
      if (!rtc) return;
      // 연결 실패 뒤 곧바로 읽을 판정값만 보관한다. 주소나 SDP 원문은 수집하지 않는다.
      const info = iceInfo = { answer: false, state: 'new', relay: false };
      const update = () => {
        if (rtc.remoteDescription) info.answer = true;
        if (rtc.iceConnectionState && rtc.iceConnectionState !== 'closed') info.state = rtc.iceConnectionState;
      };
      const candidate = (e) => {
        if (e.candidate?.type === 'relay' || / typ relay(?: |$)/.test(e.candidate?.candidate || '')) info.relay = true;
      };
      update();
      rtc.addEventListener('icecandidate', candidate);
      rtc.addEventListener('iceconnectionstatechange', update);
      rtc.addEventListener('signalingstatechange', update);
      stopIceWatch = () => {
        update();
        rtc.removeEventListener('icecandidate', candidate);
        rtc.removeEventListener('iceconnectionstatechange', update);
        rtc.removeEventListener('signalingstatechange', update);
        stopIceWatch = null;
      };
    }
    function beginStage(name) {
      clearTimeout(timer);
      stage = name;
      const [duration, message, reason] = stages[name];
      hooks.onProgress?.(name, message);
      const clock = setTimeout(() => { if (timer === clock && stage === name) fail(reason, true); }, duration);
      timer = clock;
    }
    function endStage() {
      clearTimeout(timer);
      stage = null;
    }
    function close() {
      if (closed) return;
      closed = true;
      stopIceWatch?.();
      endStage();
      for (const clock of admissions.values()) clearTimeout(clock);
      admissions.clear();
      clearTimeout(prepareTimer);
      clearInterval(heartbeat);
      if (host) broadcast({ k: 'end' });
      peer?.destroy();
      channels.clear();
      pairs.clear();
    }
    function fail(msg, retryable = false) {
      if (closed) return;
      stopIceWatch?.();
      if (stage === 'transport' && iceInfo) {
        msg += ' (방장 협상 응답 ' + (iceInfo.answer ? '수신' : '미수신') + ', ICE ' + iceInfo.state +
          ', 로컬 중계 후보 ' + (iceInfo.relay ? '관찰됨' : '미관찰') + ')';
      }
      const detail = stage ? ' [' + stageCodes[stage] + ']' : '';
      close();
      hooks.onError(msg + detail, retryable);
    }
    // 방장 전용. 대기실의 지금 상태를 모두에게 다시 보낸다(자리·봇·준비가 바뀔 때마다 부른다).
    function lobby() {
      if (!host || closed || !joined) return;
      const room = { ...hooks.room(), code };
      if (hooks.hideCode === true) room.hideCode = true;
      broadcast({ k: 'room', room });
      hooks.onRoom(room, localId);
    }
    function reject(c, msg) {
      send(c, { k: 'reject', msg });
      admissions.set(c, setTimeout(() => { admissions.delete(c); c.close(); }, 250));
    }
    function admit(c, hello) {
      if (channels.has(c.peer)) return reject(c, '이미 이 방에 입장한 연결이에요.');
      // 내보내진 기기는 방이 살아 있는 동안 어느 시점에도 다시 들어올 수 없다.
      if (typeof hello.device === 'string' && kicked.has(hello.device)) return reject(c, '이 방에서 내보내진 기기예요.');
      // 들여다보기: 입장하지 않고 지금 쓰는 닉네임·색만 알려 주고 연결을 닫는다(2026-12-23 사용자 요청). 채널·참가 목록에 넣지 않는다.
      if (hello.peek === true) {
        if (hello.v !== version) return reject(c, '게임 버전이 달라요. 페이지를 새로고침해 주세요.');
        send(c, { k: 'roster', started: phase !== 'lobby', players: typeof hooks.roster === 'function' ? hooks.roster() : [] });
        admissions.set(c, setTimeout(() => { admissions.delete(c); c.close(); }, 250));
        return;
      }
      if (phase !== 'lobby') return reject(c, '이미 시작된 방이에요. 다음 판 대기실에서 입장해 주세요.');
      if (hello.v !== version) return reject(c, hello.v === 8 ? '다른 게임(Jury Up!)의 방이에요. 주소를 확인해 주세요.' : '게임 버전이 달라요. 페이지를 새로고침해 주세요.');
      let id = null;
      if (!hello.watch) {
        const name = typeof hello.name === 'string' ? hello.name.trim().slice(0, 12) : '';
        if (!name || !HopUI.colors.some((v) => v[1] === hello.color)) return reject(c, '닉네임과 색을 확인해 주세요.');
        id = 'p-' + uniqueId();
        const answer = hooks.onJoin({ id, name, color: hello.color });
        if (answer !== true) return reject(c, typeof answer === 'string' ? answer : '자리가 없어요. 관전으로 입장해 주세요.');
      }
      channels.set(c.peer, c);
      const device = typeof hello.device === 'string' && /^[0-9a-f]{32}$/.test(hello.device) ? hello.device : null;
      pairs.set(c.peer, { id, ack: 0, seen: Date.now(), misses: 0, device });
      send(c, { k: 'accept', id });
      lobby();
      // 새로 들어온 연결에 보관 중인 캐릭터를 모두 보낸다.
      for (const [who, character] of looks) send(c, { k: 'look', id: who, character });
    }
    // 방장 전용. 알림을 보내고 잠시 뒤 연결을 닫아, 이후는 일반 퇴장 처리(depart)를 그대로 탄다.
    function kick(id) {
      if (!host || closed || !id || id === localId) return false;
      for (const [key, p] of pairs) {
        if (p.id !== id) continue;
        const c = channels.get(key);
        if (!c) return false;
        if (p.device) kicked.add(p.device);
        send(c, { k: 'kick' });
        setTimeout(() => c.close(), 250);
        return true;
      }
      return false;
    }
    function listen(c) {
      let hello = false, ended = false;
      function stopClock() {
        clearTimeout(admissions.get(c));
        admissions.delete(c);
      }
      function waitForHello(ms) {
        stopClock();
        if (ended || closed || hello) return;
        admissions.set(c, setTimeout(() => {
          ended = true;
          stopClock();
          c.close();
        }, ms));
      }
      // 들어온 offer와 열린 데이터 채널은 별개다. ICE 협상 중에는 입장 요청 시간을 차감하지 않는다.
      waitForHello(c.open ? 15000 : 50000);
      c.on('open', () => waitForHello(15000));
      c.on('data', (m) => {
        if (closed || ended || !m || typeof m !== 'object') return;
        if (!hello) {
          if (m.k !== 'hello') return;
          hello = true;
          stopClock();
          admit(c, m);
          return;
        }
        const p = pairs.get(c.peer);
        if (!p || channels.get(c.peer) !== c) return;
        p.seen = Date.now();
        p.misses = 0;
        if (m.k === 'ready' && m.epoch === epoch) {
          waiting.delete(c.peer);
          release();
          return;
        }
        if (m.k === 'resync' && m.epoch === epoch && latest) return send(c, { k: 'state', epoch, s: latest, full: true });
        if (m.k === 'pulse') return send(c, { k: 'pulse' });
        if (m.k === 'lobbyReady' && p.id && phase === 'lobby') {
          hooks.onLobbyReady(p.id, m.on === true);
          lobby();
          return;
        }
        // 레인별 난이도(15단계): 배정안 제안(plan)과 찬성·반대(vote). 받아들일지는 대기실이 정한다(달리는 참가자만 제안·투표한다).
        if ((m.k === 'plan' || m.k === 'vote') && p.id && phase === 'lobby' && typeof hooks.onPlan === 'function' && typeof hooks.onVote === 'function') {
          const answer = m.k === 'plan' ? hooks.onPlan(p.id, m.stages) : hooks.onVote(p.id, m.on === true);
          if (answer !== true) send(c, { k: 'notice', msg: typeof answer === 'string' ? answer : '반영하지 못했어요.' });
          lobby();
          return;
        }
        // 캐릭터는 대기실에서 한 번만 받는다. 형식과 크기만 여기서 보고, 내용은 받는 쪽이 검사기로 다시 세운다.
        if (m.k === 'look' && p.id && phase === 'lobby' && (m.character === null || okLook(m.character))) {
          // 대기실에서는 다시 보내 바꿀 수 있다. null 은 기본 토끼로 되돌린다.
          if (m.character) looks.set(p.id, m.character); else looks.delete(p.id);
          hooks.onLook(p.id, m.character);
          broadcast({ k: 'look', id: p.id, character: m.character }, c.peer);
          return;
        }
        // 대기실에서 이름·색을 바꾼다. 받아들일지는 대기실이 정한다(색의 자리에 다른 사람이 있으면 거절).
        if (m.k === 'profile' && p.id && phase === 'lobby') {
          const name = typeof m.name === 'string' ? m.name.trim().slice(0, 12) : '';
          const answer = name && HopUI.colors.some((v) => v[1] === m.color) ? hooks.onProfile(p.id, { name, color: m.color }) : '닉네임과 색을 확인해 주세요.';
          if (answer !== true) send(c, { k: 'notice', msg: typeof answer === 'string' ? answer : '바꾸지 못했어요.' });
          lobby();
          return;
        }
        if (m.k !== 'input' || !p.id || phase !== 'racing' || m.epoch !== epoch || !Number.isSafeInteger(m.seq) || m.seq <= p.ack) return;
        p.ack = m.seq;
        hooks.onInput(p.id, m.i);
      });
      const depart = () => {
        ended = true;
        stopClock();
        if (closed || channels.get(c.peer) !== c) return;
        channels.delete(c.peer);
        const p = pairs.get(c.peer);
        pairs.delete(c.peer);
        if (!p) return;
        if (p.id) { looks.delete(p.id); hooks.onLeave(p.id, phase); }
        waiting.delete(c.peer);
        release();
        if (phase === 'lobby') lobby();
      };
      c.on('close', depart);
      c.on('error', depart);
    }
    function release() {
      if (!host || phase !== 'preparing' || !localReady || waiting.size) return;
      clearTimeout(prepareTimer);
      phase = 'racing';
      broadcast({ k: 'go', epoch });
      hooks.onGo?.();
      hooks.onNotice('');
    }
    // 경기 화면을 다 만들었다고 알린다. 전원이 알리면 방장이 출발시킨다.
    function ready() {
      if (phase !== 'preparing' || localReady) return;
      localReady = true;
      if (host) release();
      else send(upstream, { k: 'ready', epoch });
    }
    // 참가자 전용. 대기실에서 이름·색을 바꾸겠다고 방장에게 알린다.
    function profile(next) {
      if (host || closed || !localId || phase !== 'lobby') return;
      send(upstream, { k: 'profile', name: next.name, color: next.color });
    }
    // 내 캐릭터를 알린다(null 이면 기본 토끼). 방장은 보관하고 모두에게, 참가자는 방장에게 보낸다.
    function look(character) {
      if (closed || !localId || phase !== 'lobby' || !(character === null || okLook(character))) return;
      if (!host) return send(upstream, { k: 'look', character });
      if (character) looks.set(localId, character); else looks.delete(localId);
      broadcast({ k: 'look', id: localId, character });
    }
    // 참가자 전용. 대기실의 준비 완료·취소.
    function lobbyReady(on) {
      if (host || closed || !localId || phase !== 'lobby') return;
      send(upstream, { k: 'lobbyReady', on: on === true });
    }
    // 참가자 전용. 레인별 난이도의 배정안을 제안하거나(stages: 자리 번호 → 단계 1~5) 지금 제안에 찬성·반대한다. 결과는 방 정보로 돌아온다.
    function plan(stages) {
      if (host || closed || !localId || phase !== 'lobby') return;
      send(upstream, { k: 'plan', stages });
    }
    function vote(on) {
      if (host || closed || !localId || phase !== 'lobby') return;
      send(upstream, { k: 'vote', on: on === true });
    }
    // 방장 전용. info 는 게임이 정한다({ seed, players, course … }). 모두에게 그대로 전한다.
    function start(info) {
      if (!host || closed || !['lobby', 'finished'].includes(phase)) return;
      phase = 'preparing';
      localReady = false;
      waiting.clear();
      for (const [key, value] of pairs) {
        value.ack = 0;
        waiting.add(key);
      }
      latest = null;
      epoch++;
      prepareTimer = setTimeout(() => {
        if (phase !== 'preparing' || closed) return;
        phase = 'lobby';
        waiting.clear();
        const room = { ...hooks.room(), code, message: '일부 화면의 준비 시간이 초과됐어요. 참가자들이 게임 탭을 열었는지 확인한 뒤 다시 시작해 주세요.' };
        broadcast({ k: 'back', room });
        hooks.onBack(room);
      }, 75000);
      broadcast({ k: 'start', epoch, info });
      hooks.onStart(info);
    }
    function back() {
      if (!host || !['finished', 'racing', 'preparing'].includes(phase)) return;
      clearTimeout(prepareTimer);
      phase = 'lobby';
      latest = null;
      const room = { ...hooks.room(), code };
      broadcast({ k: 'back', room });
      hooks.onBack(room);
    }
    function state(s) {
      if (!host || closed) return;
      latest = s;
      if (s.over) phase = 'finished';   // 우승 뒤에도 한동안 달리므로 over(방장이 끝을 알린 상태)일 때만 끝난 것으로 본다
      for (const c of channels.values()) {
        // 밀린 연결에는 건너뛴다(쌓아 보내면 더 늦어진다). 마지막 상태는 반드시 보낸다.
        if (!s.over && c.dataChannel?.bufferedAmount > 64000) continue;
        send(c, { k: 'state', epoch, s });
      }
    }
    let resyncAt = 0;
    function resync() {
      if (host || closed || !joined || phase !== 'racing' || Date.now() - resyncAt < 1500) return;
      resyncAt = Date.now();
      send(upstream, { k: 'resync', epoch });
    }
    function input(i) {
      if (host || !localId || phase !== 'racing' || closed) return seq;
      send(upstream, { k: 'input', epoch, seq: ++seq, i });
      return seq;
    }
    function receive(m) {
      if (closed || !m || typeof m !== 'object') return;
      lastSeen = Date.now();
      misses = 0;
      switch (m.k) {
        case 'reject':
          endStage();   // 방장이 이유를 알려 준 거절이다. 연결 단계 표시([JOIN] 등)를 붙이지 않는다
          fail(m.msg);
          break;
        case 'kick':
          fail('방장이 방에서 내보냈어요.');
          break;
        case 'end':
          fail('방장이 나가서 방이 닫혔어요. 새 방을 만들거나 다른 방의 코드로 입장해 주세요.');
          break;
        case 'accept':
          if (joined || stage !== 'admission') break;
          joined = true;
          localId = m.id;
          beginStage('room');
          // 올린 캐릭터가 있으면 한 번 보낸다. 기본 토끼면 보내지 않는다.
          if (localId && okLook(hooks.character)) send(upstream, { k: 'look', character: hooks.character });
          break;
        case 'room':
          if (joined && m.room && typeof m.room === 'object') {
            endStage();
            code = m.room.code || code;
            hooks.onRoom(m.room, localId);
          }
          break;
        case 'look':
          if (joined && typeof m.id === 'string' && (m.character === null || okLook(m.character))) hooks.onLook(m.id, m.character);
          break;
        case 'notice':
          if (joined && typeof m.msg === 'string') hooks.onNotice(m.msg.slice(0, 200));
          break;
        case 'back':
          phase = 'lobby';
          latest = null;
          hooks.onBack(m.room);
          break;
        case 'start':
          if (m.epoch <= epoch) break;
          epoch = m.epoch;
          phase = 'preparing';
          localReady = false;
          lastStateAt = Date.now();
          seq = 0;
          latest = null;
          hooks.onStart(m.info);
          break;
        case 'go':
          if (m.epoch === epoch && phase === 'preparing') {
            phase = 'racing';
            hooks.onGo?.();
            lastStateAt = Date.now();
            hooks.onNotice('');
          }
          break;
        case 'state':
          if (m.epoch !== epoch || !['preparing', 'racing'].includes(phase) || !m.s || (latest && m.s.tick <= latest.tick && !m.full && !m.s.over)) break;
          latest = m.s;
          lastStateAt = Date.now();
          if (m.s.over) phase = 'finished';
          if (staleNotice) {
            staleNotice = false;
            hooks.onNotice('');
          }
          hooks.onState(m.s);
          break;
      }
    }
    function connect() {
      if (closed) return;
      if (host) code = String(random(10000)).padStart(4, '0');
      beginStage('broker');
      // 명시적인 ID가 있으면 별도 HTTP ID 발급을 거치지 않는다. ICE 서버는 TURN 자격증명 Worker에서 받고, 못 받으면 STUN만으로 접속한다.
      const peerId = host ? prefix + code : 'jury-run-guest-' + uniqueId();
      loadIce().then((config) => {
        if (closed) return;
        startPeer(peerId, config);
      });
    }
    function startPeer(peerId, config) {
      const options = { debug: 0 };
      if (config) options.config = config;
      const instance = new Peer(peerId, options);
      peer = instance;
      const active = () => !closed && instance === peer;
      instance.on('open', () => {
        if (!active()) return;
        if (host) {
          endStage();
          joined = true;
          localId = 'host';
          lobby();
        } else {
          beginStage('transport');
          const c = instance.connect(prefix + code, { reliable: true, serialization: 'binary' });
          if (!c) return fail(errors.webrtc, true);
          upstream = c;
          trackIce(c);
          const current = () => active() && upstream === c;
          c.on('open', () => {
            if (!current()) return;
            stopIceWatch?.();
            beginStage('admission');
            send(c, { k: 'hello', v: version, watch: !hooks.p, device: HopUI.device(), ...(hooks.p || {}) });
          });
          c.on('data', (m) => { if (current()) receive(m); });
          const lost = () => {
            if (!current()) return;
            if (!stage) return fail('방장과의 연결이 종료됐어요. 새 방을 만들거나 다시 입장해 주세요.');
            const message = stage === 'transport' ? errors.webrtc : '입장 절차 중 방장과의 연결이 끊겼어요. 방장 화면과 코드를 확인한 뒤 다시 시도해 주세요.';
            fail(message, true);
          };
          c.on('error', lost);
          c.on('close', lost);
        }
      });
      instance.on('disconnected', () => {
        if (!active()) return;
        if (!joined) return fail('공개 중개 서비스와의 연결이 끊겼어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.', true);
        if (host) hooks.onNotice('중개 연결이 끊겼어요. 입장한 참가자는 계속 플레이할 수 있어요. 새 참가자가 들어오려면 방을 다시 만들어 주세요.');
      });
      instance.on('connection', (c) => {
        if (host && active()) listen(c);
        else c.close();
      });
      instance.on('error', (e) => {
        if (!active()) return;
        if (host && e.type === 'unavailable-id' && !joined && ++tries < 8) {
          peer = null;
          instance.destroy();
          connect();
          return;
        }
        if (host && joined && ['network', 'disconnected', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) {
          hooks.onNotice('중개 연결이 끊겼어요. 현재 연결된 참가자는 진행할 수 있어요. 새로 입장하려면 방을 다시 만들어 주세요.');
          return;
        }
        if (joined && host && ['peer-unavailable', 'webrtc'].includes(e.type)) {
          hooks.onNotice('한 참가자와 연결하지 못했어요. 해당 기기에서 코드를 다시 입력해 주세요.');
          return;
        }
        if (joined && !host && upstream?.open && e.type === 'network') return;
        fail(
          errors[e.type] || '연결을 완료하지 못했어요. 네트워크와 접속 코드를 확인하고 다시 시도해 주세요. (' + e.type + ')',
          !joined && e.type !== 'browser-incompatible' && e.type !== 'peer-unavailable',
        );
      });
    }
    heartbeat = setInterval(() => {
      if (!joined || closed) return;
      if (host) {
        for (const [key, p] of pairs) {
          if (Date.now() - p.seen > 7000 && ++p.misses >= 10 && Date.now() - p.seen > 50000) channels.get(key)?.close();
        }
      } else {
        if (Date.now() - lastSeen > 7000) {
          if (++misses === 2) hooks.onNotice('방장의 응답을 기다리고 있어요. 방장 기기에서 게임 탭을 열어 주세요.');
          if (misses >= 10 && Date.now() - lastSeen > 50000) return fail('방장 화면에서 응답이 없어요. 새 방에서 다시 시작해 주세요.');
        }
        if (['preparing', 'racing'].includes(phase) && Date.now() - lastStateAt > 6000) {
          if (!staleNotice && phase === 'racing') {
            staleNotice = true;
            hooks.onNotice('경기 상태를 다시 받는 중이에요.');
          }
          send(upstream, { k: 'resync', epoch });
        }
        send(upstream, { k: 'pulse' });
      }
    }, 2000);
    queueMicrotask(() => {
      try {
        connect();
      } catch {
        fail(errors.webrtc, true);
      }
    });
    return api;
  }
  // 입장하지 않고 방의 참가자 목록만 받아 온다. 임시 연결을 열었다 닫으므로 방에는 흔적이 남지 않는다.
  // 성공하면 { started, players: [{ name, seat, egg }] }, 실패하면 사유 문장을 담은 Error 로 거절한다.
  function peek(code) {
    return new Promise((resolve, reject) => {
      let done = false, instance = null, timer = null;
      const finish = (fn, value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { instance?.destroy(); } catch { /* 이미 닫힌 연결 */ }
        fn(value);
      };
      timer = setTimeout(() => finish(reject, new Error('방장의 응답이 없어요.')), 15000);
      loadIce().then((config) => {
        if (done) return;
        const options = { debug: 0 };
        if (config) options.config = config;
        instance = new Peer('jury-run-guest-' + uniqueId(), options);
        instance.on('open', () => {
          if (done) return;
          const c = instance.connect(prefix + code, { reliable: true, serialization: 'binary' });
          if (!c) return finish(reject, new Error(errors.webrtc));
          c.on('open', () => c.send({ k: 'hello', v: version, peek: true }));
          c.on('data', (m) => {
            if (m && m.k === 'roster') finish(resolve, { started: m.started === true, players: Array.isArray(m.players) ? m.players : [] });
            else if (m && m.k === 'reject') finish(reject, new Error(String(m.msg || '방을 확인하지 못했어요.')));
          });
          c.on('error', () => finish(reject, new Error(errors.webrtc)));
          c.on('close', () => finish(reject, new Error('방장과의 연결이 닫혔어요.')));
        });
        instance.on('error', (e) => finish(reject, new Error(errors[e.type] || '방을 확인하지 못했어요. (' + e.type + ')')));
      });
    });
  }
  window.JuryNet = { open, peek, version, prefix };
})();

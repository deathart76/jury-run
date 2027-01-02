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
  const GHOST_NEAR = 7;   // 앞으로 이 거리(m) 안으로 다가온 큰 장애물은 시선을 가려도 비추지 않고 실물로 둔다(미리보기는 6m. 8m 앞 벽이 비쳐 헷갈린다는 의견으로 10 으로 늘렸다가(2026-12-23), 뛰어넘자마자 뒤의 못 보던 장애물이 갑자기 나타난다는 의견으로 7 로 줄였다. 도움닫기 거리(약 3m)만큼 더 비춘다, 2026-12-26)
  const GHOST_RANGE = 0;   // 내 토끼 앞으로 이 거리(m)까지 걸친 큰 장애물을 무조건 비춘다. 0 이면 이미 내 토끼를 지나 카메라와 토끼 사이에 낀 것만(앞쪽은 시선이 막힐 때만 비춘다. 14 로 두었더니 비칠 때가 아닌데도 투명해져 되돌렸다, 사용자 의견 2026-12-23)
  const WIN_GRACE = 30000;   // 우승자가 정해진 뒤 나머지 토끼가 들어오길 기다리는 시간(ms). 사용자 지시 2026-12-26
  const ALL_BEAT = 1500;     // 모두 들어온 뒤 마지막 토끼의 착지를 보여 주는 시간(ms)
  const GUEST_SLACK = 4000;  // 참가·관전이 방장의 over 를 기다려 주는 여유(ms). 방장 탭이 숨겨지거나 닫혀 over 가 오지 않으면 참가자 쪽 시계로 끝낸다(R48 P2)
  const SEND_EVERY = 3;   // 방장이 상태를 보내는 간격(틱). 3틱 = 0.05초
  const cam = { back: 5.0, up: 2.7, ahead: 9, lookUp: 1.2, fov: 62, side: 1, speedFov: 1.4 };

  const ITEMS = { shield: '방울', candy: '사탕', floss: '솜사탕', balloon: '풍선', rocket: '로켓', banana: '바나나', coconut: '코코넛', top: '팽이', battery: '건전지', bomb: '폭탄', dice: '주사위' };
  const FIX = { hurdle: '울타리는 꾹 눌러 높게', pit: '구덩이는 꾹 눌러 건너기', wall: '벽은 꾹 눌러 높게', window: '도너츠는 구멍으로 톡 짧게', ring: '고리는 톡 짧게', arch: '캔디케인 막대는 뛰지 않기', spinner: '솟는 사탕 말뚝은 박자를 보고', tramp: '푸딩은 밟고 뛰기', meteor: '유성 구덩이는 꾹 눌러 건너기', ram: '돌진하는 불량 토끼는 뛰어넘기' };
  const WARN = { gust: '돌풍 — 지나는 동안 느려져요', mist: '안개 — 점프가 조금 늦게 나가요', sun: '땡볕 — 속도가 잘 안 붙어요', meteor: '유성! 꾹 눌러 건너세요', hurdle: '울타리가 떨어져요 — 꾹 눌러 넘기', arch: '막대가 떨어져요 — 뛰지 마세요', ram: '불량 토끼 돌진 — 뛰어넘으세요',
    banana: '바나나 껍질 — 뛰어넘으세요', coconut: '코코넛이 날아와요', top: '팽이가 굴러와요', battery: '건전지 번개가 와요', floss: '솜사탕이 날아와요', bomb: '머리에 폭탄! 곧 터져요' };
  const BANDS = new Set(['gust', 'mist', 'sun']);
  const HIT = { slip: '미끄러졌어요 — ' + secs(RULES.slipTicks) + ' 동안 점프 불가', confuse: '팽이에 맞았어요 — 톡이 높게, 꾹이 낮게', stun: '멈칫! 잠깐 점프와 아이템 불가' };
  const DICE = { 1: '주사위 1 — 꽝! 멈칫', 2: '주사위 2 — 꽝! 느려져요', 3: '주사위 3 — 다음 점프가 아주 높아요', 4: '주사위 4 — 빨라져요', 5: '주사위 5 — 방울 한 번', 6: '주사위 6 — 날아가요' };

  let renderer = null, scene = null, camera = null;
  const canvas = el('runCanvas');
  const look = new THREE.Vector3(), projected = new THREE.Vector3();
  let game = null, raf = 0;
  // 연출 카메라(작업 순서 13단계, dash/director.js)에 넘기는 값. 프레임마다 다시 쓴다(새로 만들지 않는다).
  const shotBase = { pos: [0, 0, 0], look: [0, 0, 0], fov: cam.fov }, shotMe = {}, shotFly = { kind: null, landIn: 0 };
  // 연출 끄기: 이 기기에 'fx' 를 'off' 로 저장해 두면 끈다(대기실의 '연출 카메라' 단추). 움직임 줄이기 설정이면 컷과 흔들기를 내지 않는다.
  // 피격 예고: 나를 노린 아이템이 맞기 AIM_LEAD 초 전부터 내 토끼에 잠금 표시(LOCKED)가 뜨고 가벼운 경고음이 난다
  // (사용자 요청 2026-12-26: 맞기 직전에 피격을 알아볼 수 있게, 게임을 방해하지 않는 짧은 연출. 조여 드는 고리보다 비행기 영화의 잠금 표시와 경고음).
  const AIM_LEAD = 0.6, AIM_BEEP = 0.2;
  // 소리: 효과음은 UI.sound(name)가 낸다(game/ui.js 의 SOUNDS. 파일 없이 만들어 내는 짧은 음). 이 기기에 'sound' 를 'off' 로 저장해 두면 내지 않는다.
  // 내 토끼에게 일어난 사건에만 낸다(개인의 영역). 사건 이름 → 소리 이름. 넘어짐·피격처럼 따로 가르는 것은 absorb 에서 고른다.
  const EVENT_SOUND = { land: 'land', clear: 'clear', pitFall: 'fall', respawn: 'respawn', pickup: 'pickup', useItem: 'use', block: 'block', dash: 'dash', trampoline: 'tramp', deck: 'deck', rage: 'rage', stumble: 'trip' };
  const AIM_COLOR = { coconut: '#8a5a2b', battery: '#e0a400', floss: '#e0559c', top: '#7a4fd0', bomb: '#d43d51' };
  const fxOff = () => UI.read('fx') === 'off';
  const fxReduce = () => !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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

  // 진입 단계별 시간 계측(R41 P2-A). 본부가 performance.getEntriesByType('mark') 로 읽어 단계마다 검증한다.
  //   track:start → skin → course(또는 course:reuse) → race → layout(또는 layout:reuse) → build(또는 build:reuse) → actors → compile
  const mark = (name) => { if (window.performance && performance.mark) performance.mark('track:' + name); };
  // 화면을 한 번 그릴 틈을 준다. 숨은 탭에서는 rAF 가 오지 않으므로 100ms 뒤에는 그냥 넘어간다.
  const nextPaint = () => new Promise((done) => {
    let fin = false;
    const go = () => { if (!fin) { fin = true; done(); } };
    requestAnimationFrame(() => setTimeout(go, 0));
    setTimeout(go, 100);
  });
  const lanesFor = (count) => ({ first: Math.floor((RULES.lanes - count) / 2), count });

  // 다음 판 미리 만들기(R41 P2-A). 코스 생성·레이아웃·트랙 빌드는 화면 없이 도는 순수 계산이라, 대기실에 있는 동안 쉬는 틈에 조금씩 해 둔다.
  // 시작을 누르면 만들어 둔 것을 가져다 쓰고 못 만든 부분만 그때 만든다. 경기 중에는 프레임이 끊기므로 하지 않는다.
  // GL 을 부르는 일(셰이더 컴파일·첫 그리기)도 미리 한다. 다만 한 번에 프로그램 하나씩 끊어서 한다(warmPlan·warmStep·warmEnd).
  //   한꺼번에 컴파일하면 GL 이 느린 기기에서 호출 하나가 메인 스레드를 몇 초씩 막아 홈·대기실이 얼어붙는다(2026-12-24 실측: 한 번에 미리 컴파일했더니 첫 클릭이 30초 넘게 먹히지 않았다).
  //   시드와 달리는 수(레인 수)가 같아야 쓴다. 코스는 시드만 같으면 레인 수가 달라도 쓴다(레이아웃·트랙만 다시).
  let prep = null, starting = 0, startToken = 0, prepFails = 0;
  function dropPrep() {
    if (!prep) return;
    prep.dead = true;
    clearTimeout(prep.timer);
    if (prep.warm) warmEnd(prep.warm);
    if (prep.track) prep.track.dispose();
    prep = null;
  }
  // 맵 아이디로 맵을 찾는다. 모르는 아이디(초안, 없는 값)는 기본 맵으로 달린다.
  const mapOf = (id) => window.DashMaps.list.find((m) => m.id === id) || window.DashMaps.get(window.DashMaps.DEFAULT);
  // 레인별 난이도(15단계): 참가자 순서대로의 단계 목록에서, 예열·재사용을 가르는 열쇠와 레인 번호별 단계를 만든다.
  // 모두 3단계(또는 목록 없음)면 열쇠는 빈 글자이고 레인별 단계는 null 이다(지금의 코스 그대로).
  const cleanStage = (v) => (Number.isInteger(v) && v >= 1 && v <= 5 ? v : 3);
  function stageKeyOf(stages, count) {
    if (!Array.isArray(stages)) return '';
    const list = Array.from({ length: count }, (_, i) => cleanStage(stages[i]));
    return list.some((v) => v !== 3) ? list.join('') : '';
  }
  function laneStages(stages, lanes) {
    if (!stageKeyOf(stages, lanes.count)) return null;
    const out = [];
    for (let i = 0; i < lanes.count; i++) out[lanes.first + i] = cleanStage(stages[i]);
    return out;
  }
  function prepare(seed, count, mapId, stages) {
    if (game || starting || !Number.isInteger(seed) || !Number.isInteger(count) || count < 1 || count > RULES.lanes) return;
    const map = mapOf(mapId);
    const stageKey = stageKeyOf(stages, count);
    if (prep && prep.seed === seed && prep.count === count && prep.map === map && prep.stageKey === stageKey) return;
    if (prep && prep.seed === seed && prep.map === map) {
      // 같은 코스에 레인 수나 레인별 난이도만 달라졌다. 코스는 남기고 길만 다시 만든다.
      if (prep.warm) warmEnd(prep.warm);
      if (prep.track) prep.track.dispose();
      prep.track = null; prep.plan = null; prep.warm = null; prep.count = count; prep.lanes = lanesFor(count);
      prep.stageKey = stageKey; prep.stages = laneStages(stages, prep.lanes);
      prep.yields = 0; prep.yieldTotal = 0;   // R45 P3: 양보 예산을 되돌린다(안 하면 재예열이 한 번도 양보하지 않는다)
      clearTimeout(prep.timer);
    } else {
      dropPrep();
      prep = { seed, count, map, lanes: lanesFor(count), stageKey, stages: null, course: null, plan: null, track: null, dead: false, timer: 0 };
      prep.stages = laneStages(stages, prep.lanes);
    }
    pump(prep, 250);
  }
  function pump(p, wait) {
    p.timer = setTimeout(() => {
      p.timer = 0;
      if (p.dead || game || starting) return;
      // 홈을 쓰는 사람이 먼저다(R42 T5): 탭이 가려져 있으면 쉬고, 눌림·입력이 처리를 기다리고 있으면 이번 단계를 잠깐 미룬다(최대 20번, 그 뒤에는 진행).
      if (document.hidden) { pump(p, 1000); return; }
      const sched = navigator.scheduling;
      // R44 T7: 양보 상한이 단계마다 20번(최대 1초)이라 입력이 계속 있으면 예열이 4배 늦어졌다. 단계당 6번(0.3초), 예열 전체로 40번(2초)까지만 양보한다.
      if (sched && sched.isInputPending && (p.yields || 0) < 6 && (p.yieldTotal || 0) < 40 && sched.isInputPending()) { p.yields = (p.yields || 0) + 1; p.yieldTotal = (p.yieldTotal || 0) + 1; pump(p, 50); return; }
      p.yields = 0;
      const t0 = performance.now();
      const map = p.map;
      try {
        if (!p.course) { p.course = window.DashCore.generateCourse(p.seed, map.course); mark('prep:course'); }
        else if (!p.plan) { p.plan = window.DashTrack.layout(p.course, map, p.lanes, p.stages); mark('prep:layout'); }
        else if (!p.track) { p.track = window.DashTrack.build(THREE, p.plan, map); mark('prep:build'); }
        else if (!p.warm) { p.warm = warmPlan(p); }
        else if (!p.warm.done) { warmStep(p.warm); }
      } catch (error) {
        // 미리 만들기가 실패해도 경기는 시작할 때 처음부터 만든다. 다만 조용히 넘기면 "진입이 느린 이유"를 알 수 없으므로 표시를 남긴다(마크 + 한 번만 경고).
        prepFails++;
        mark('prep:fail');
        if (prepFails === 1) console.warn('[경기 미리 만들기] 실패해서 시작할 때 처음부터 만듭니다:', error && error.message ? error.message : error);
        dropPrep();
        return;
      }
      // 단계 사이는 80ms 만 쉰다. 쉬는 시간을 걸린 시간에 비례해 늘렸더니(3배, 최대 1.5초) 느린 기기에서 예열이 늦게 끝나
      // 시작을 누르면 동기 build 로 떨어지는 판이 늘었다(R43 P3: 예열 완료 12회 중 5회 vs 수정 전 12회, 클릭 뒤 긴 작업 중앙 7.8초 vs 2.3초).
      // 홈 조작은 위의 isInputPending(입력이 있으면 50ms 뒤로 미룬다)과 document.hidden 이 지킨다.
      // R44 T7: 고정 80ms 가 단계 수만큼 쌓여 대기실 3초 창의 24%를 차지했다. 가벼운 단계(8ms 미만: 코스·배치)는 20ms 만 쉰다. 무거운 단계 뒤는 그대로 80ms.
      if (!p.track || !p.warm || !p.warm.done) pump(p, performance.now() - t0 < 8 ? 20 : 80);
    }, wait);
  }
  // 셰이더 미리 컴파일(R41 P2-A) — 한 번에 프로그램 하나씩.
  // 첫 진입의 가장 큰 덩어리는 셰이더 컴파일이다(실측: 진입 7~8초 가운데 5초 이상). 한꺼번에 컴파일하면(compile·compileAsync 모두) 메인 스레드가 몇 초 막혀 홈·대기실이 멎었다(2026-12-24 실측).
  // 그래서 길·토끼에 쓰이는 머티리얼을 종류별로 하나씩 골라(같은 프로그램이 되는 것끼리 묶는다) 단계마다 하나만 컴파일한다. 한 단계는 프로그램 하나의 시간만 막는다.
  // 시작할 때 renderer.compile 은 이미 만들어진 프로그램을 그대로 쓴다(같은 머티리얼 설정·조명 개수·안개면 같은 프로그램이다).
  function probeObject(o) {
    let m;
    if (o.isInstancedMesh) { m = new THREE.InstancedMesh(o.geometry, o.material, 1); if (o.instanceColor) m.setColorAt(0, new THREE.Color()); }
    else if (o.isLineSegments) m = new THREE.LineSegments(o.geometry, o.material);
    else if (o.isLine) m = new THREE.Line(o.geometry, o.material);
    else m = new THREE.Mesh(o.geometry, o.material);
    return m;
  }
  function warmPlan(p) {
    const plan = { items: [], i: 0, done: false, probe: null, made: null };
    if (!ensureRenderer()) { plan.done = true; return plan; }
    // 토끼 그림을 아직 못 읽었으면 조금 기다린다(최대 약 5초). 끝내 못 읽으면 길만 컴파일한다.
    p.skinWait = (p.skinWait || 0) + 1;
    if (!plan.made) plan.made = window.JuryRunHome.rigFor({ bot: true, seat: 0 });
    if (!plan.made && p.skinWait < 60) { p.warm = null; return null; }
    const seen = new Set();
    const collect = (root) => root.traverse((o) => {
      if (!o.material || !o.geometry) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const key = mats.map((x) => x.uuid).join('+') + '|' + (o.isInstancedMesh ? 'i' : '') + (o.instanceColor ? 'c' : '') + (o.isLine ? 'L' : '') + (o.geometry.attributes && o.geometry.attributes.color ? 'v' : '');
      if (seen.has(key)) return;
      seen.add(key);
      plan.items.push(o);
    });
    collect(p.track.group);
    if (plan.made) collect(plan.made.rig.object);
    // 조명은 종류와 개수만 프로그램을 가른다(색·세기는 아니다). 길과 같은 구성: 반구광 하나 + 방향광 하나, 그림자 없음.
    plan.probe = new THREE.Scene();
    plan.probe.fog = p.track.fog;
    plan.probe.add(new THREE.HemisphereLight(0xffffff, 0x888888, 1), new THREE.DirectionalLight(0xffffff, 1));
    p.warm = plan;
    return plan;
  }
  function warmStep(plan) {
    if (plan.i >= plan.items.length) { warmEnd(plan); return; }
    const probe = probeObject(plan.items[plan.i++]);
    // 컴파일만으로는 부족하다: 이 GL(ANGLE→Metal)은 프로그램을 처음 그릴 때 그리기 파이프라인을 만든다(실측: 컴파일 뒤에도 첫 프레임이 가장 오래 걸렸다).
    // 그래서 프로그램마다 숨어 있는 경기 캔버스에 한 번 그려 본다. 지오메트리는 실제 것을 같이 쓰므로 버퍼도 이때 올라간다. 경기 화면은 이때 보이지 않는다.
    probe.frustumCulled = false;
    try {
      renderer.compile(probe, camera, plan.probe);
      plan.probe.add(probe);
      renderer.render(plan.probe, camera);
    } catch (error) {
      // R44 T7: 예열이 중간에 끊기면 남은 셰이더는 시작할 때 만들어진다. 조용히 '끝남'으로 넘기지 말고 표시를 남긴다(마크 + 한 번만 경고).
      plan.i = plan.items.length;
      plan.failed = true;
      prepFails++;
      mark('prep:warm:fail');
      if (prepFails === 1) console.warn('[경기 미리 만들기] 셰이더 예열이 중간에 멈췄습니다:', error && error.message ? error.message : error);
    } finally {
      plan.probe.remove(probe);
      if (probe.isInstancedMesh) probe.dispose();
    }
    if (plan.i >= plan.items.length) { warmEnd(plan); if (!plan.failed) mark('prep:warm'); }
  }
  function warmEnd(plan) {
    plan.done = true;
    if (plan.made) { plan.made.dispose(); plan.made = null; }
  }
  // 시작할 때 만들어 둔 것을 가져간다. 맞지 않는 것은 버린다.
  function takePrep(seed, count, map, stageKey) {
    const p = prep;
    prep = null;
    if (!p) return {};
    p.dead = true;
    clearTimeout(p.timer);
    if (p.warm) warmEnd(p.warm);
    if (p.seed !== seed) { mark('prep:drop:seed'); if (p.track) p.track.dispose(); return {}; }
    if (p.map !== map) { mark('prep:drop:map'); if (p.track) p.track.dispose(); return {}; }   // 코스 성격이 맵마다 다를 수 있으므로 코스도 버린다
    if (p.count !== count || p.stageKey !== stageKey) { mark('prep:drop:count');   // 레인 수나 레인별 난이도가 다르면 길을 다시 만든다(코스는 쓴다)
 if (p.track) p.track.dispose(); return { course: p.course }; }
    return { course: p.course, plan: p.plan, track: p.track, lanes: p.lanes };
  }

  async function start(request, link) {
    // 카트 모드(18단계 advance): 다른 화면 모듈(game/advance.js)이 같은 캔버스에 그린다. 이 화면은 비켜 준다
    if (request && request.advance && window.JuryRunAdvance && window.JuryRunAdvance.can(request)) {
      startToken++;
      stop();
      if (!ensureRenderer()) { fail('이 브라우저에서는 경기 화면을 그릴 수 없어요(WebGL 을 쓸 수 없습니다).'); return; }
      UI.sound.warm();
      await window.JuryRunAdvance.start(request, link, renderer);
      return;
    }
    mark('start');
    UI.sound.warm();
    const token = ++startToken;
    starting++;
    try {
      await begin(request, link, token);
    } finally {
      starting--;
    }
  }

  async function begin(request, link, token) {
    const net = link ? link.net : null, guest = !!link && !link.host;
    el('runFail').classList.add('hidden');
    el('runResult').classList.add('hidden');
    // 무거운 일보다 먼저 화면을 바꾸고 진행 안내를 띄운다(R41 P2-A: 누른 뒤 0.3초 안에 멈춘 게 아니라는 표시가 있어야 한다).
    UI.panel('game');
    el('runBig').textContent = '코스를 만드는 중…';   // 맵 이름은 아래에서 맵을 찾은 뒤 덧붙인다
    el('runBig').className = 'run-big small';
    await nextPaint();
    if (token !== startToken) return;
    stop();
    if (!ensureRenderer()) { fail('이 브라우저에서는 경기 화면을 그릴 수 없어요(WebGL 을 쓸 수 없습니다).'); return; }
    const map = mapOf(request.map);
    el('runBig').textContent = map.name + ' — 코스를 만드는 중…';
    await window.JuryRunHome.rabbitSkin();
    if (token !== startToken) return;
    mark('skin');

    const players = request.players;
    // 레인별 난이도(15단계): 대기실에서 과반 동의로 확정한 배정이 참가자마다 실려 온다(players[].stage). 없으면 모두 3단계(지금의 코스)다.
    const stageList = players.map((p) => cleanStage(p.stage));
    const stageKey = stageKeyOf(stageList, players.length);
    const stageOf = {};
    players.forEach((p, i) => { stageOf[p.id] = stageList[i]; });
    const ready = takePrep(request.seed, players.length, map, stageKey);
    let course = ready.course;
    if (course) mark('course:reuse');
    else {
      course = window.DashCore.generateCourse(request.seed, map.course);
      mark('course');
      await nextPaint();
      if (token !== startToken) return;
    }
    // 자리 번호 순으로 왼쪽 레인부터 선다. 참가·관전은 규칙을 돌리지 않는다(방장이 보내 주는 상태를 그린다).
    const race = guest ? null : window.DashCore.createRace({ seed: request.seed, players: players.map((p) => ({ id: p.id })), course, shuffleLanes: false, continueAfterWin: true, history: !!net, stages: stageKey ? stageOf : undefined });   // 방 경기에서는 늦게 도착한 입력을 되돌려 계산할 기록을 켠다(계획서 4.7절)
    const first = race ? race.snapshot() : null;
    mark('race');
    // 길이 가진 레인 구간: 달리는 수만큼, 가운데부터(코어와 같은 식).
    const lanes = first ? first.lanes : lanesFor(players.length);
    // 만들어 둔 길이 코어가 정한 레인 구간과 다르면 쓰지 않는다.
    let plan = ready.plan, track = ready.track;
    if (plan && (ready.lanes.first !== lanes.first || ready.lanes.count !== lanes.count)) {
      if (track) track.dispose();
      plan = null; track = null;
    }
    if (plan) mark('layout:reuse');
    else {
      el('runBig').textContent = '길을 깔고 꾸미는 중…';
      plan = window.DashTrack.layout(course, map, lanes, laneStages(stageList, lanes));
      mark('layout');
      await nextPaint();
      if (token !== startToken) { return; }
    }
    if (track) mark('build:reuse');
    else {
      track = window.DashTrack.build(THREE, plan, map);
      mark('build');
    }
    scene.add(track.group);
    if (window.DashBend) window.DashBend.set(course.terrain);   // 길의 높낮이(지형 구간)를 화면에 건다
    scene.add(track.lights);
    scene.fog = track.fog;
    scene.background = track.background;
    const bots = players.filter((p) => p.bot);
    const control = race && bots.length ? window.DashBots.createController(request.seed, bots.map((p) => ({ id: p.id, grade: p.grade, stage: stageOf[p.id] })), race.course) : null;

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
    mark('actors');
    const mine = players.findIndex((p) => p.id === request.self);   // 관전이면 -1

    game = {
      request, map, race, course, track, plan, control, actors, mine, boxGeo, net, guest,
      waitGo: !!net, sentAt: -99, out: [], remote: new Map(), gotAt: 0, sentHeld: false,
      prev: first, snap: first, acc: 0, last: 0, fresh: true,
      zoneSaid: new Set(), held: false, steer: 0, sentSteer: 0, up: false, down: false, sentUp: false, sentDown: false, useItem: false, toasts: [], known: new Map(), warned: new Set(), dice: new Map(),
      rows: new Array(RULES.lanes).fill(0), broke: new Array(RULES.lanes).fill(null),
      shift: window.DashTrack.center(),   // 코어의 x 를 화면의 x 로: 길이 화면 가운데에 오게 옮긴 만큼
      winAt: null, allAt: null, over: false, shown: false, guestWinAt: null, guestAllAt: null,
      // 연출 카메라는 내 토끼가 달릴 때만 쓴다(개인의 영역: 관전 화면은 대상이 아니다). 참가자 쪽도 방장이 확정해 보낸 상태만 그리므로 그대로 켠다(예측을 넣으면 다시 본다).
      // 레인별 난이도: 참가자별 단계(없으면 null)와, 내 레인이 보는 장애물 목록(안내문·연출이 내 레인의 모습을 본다. 관전은 코스의 목록)
      stageOf: stageKey ? stageOf : null, obs: window.DashCore.stageObstacles(course, mine >= 0 && players[mine] ? stageOf[players[mine].id] : 3),
      // 참가·관전: 다른 토끼는 받은 상태를 잠깐 모아 100ms 늦춰 부드럽게 그린다(dash/predict.js 의 createBuffer)
      others: guest && window.DashPredict && window.DashPredict.createBuffer ? window.DashPredict.createBuffer({ delay: 100 }) : null,
      predict: guest && mine >= 0 && window.DashPredict ? window.DashPredict.create({ rules: RULES }) : null,
      director: mine >= 0 && window.DashDirector ? window.DashDirector.create({ rules: RULES, hz: HZ, off: fxOff(), reduce: fxReduce(), seed: request.seed }) : null,
      nextAt: 0,
    };
    el('runView').style.removeProperty('--fx-fade');
    el('runView').style.removeProperty('--fx-hit');
    el('runView').classList.remove('fx-hit', 'fx-fade');
    canvas.style.filter = '';
    if (camera) camera.clearViewOffset();
    el('runAim').classList.remove('on');
    if (mine >= 0) actors[mine].dot.classList.add('is-me');
    el('runAgain').classList.toggle('hidden', guest);
    if (net) { el('runBig').textContent = '모두 준비되면 출발해요'; net.ready(); }
    // 폭이 있는 맵: 좌우로 움직일 수 있다는 것을 출발 전에 한 번 알린다
    // 레인별 난이도를 쓴 판: 내 레인의 단계를 출발 전에 한 번 알린다(폭이 있는 맵에서는 아래의 좌우 안내가 먼저 보인다)
    if (stageKey && mine >= 0) say('내 레인은 ' + stageOf[players[mine].id] + '단계예요 — ' + UI.stageHint[stageOf[players[mine].id]], 0, 5, 1);
    if (course.side && mine >= 0) say('이 맵은 좌우로 움직여요 — ← → 키, 또는 화면 왼쪽을 좌우로 끌기', 0, 5, 1, '좌우 이동: ← → / 화면 왼쪽 끌기');
    renderer.compile(scene, camera);
    mark('compile');
    canvas.focus({ preventScroll: true });
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    if (window.JuryRunAdvance) window.JuryRunAdvance.stop();
    if (window.DashBend) window.DashBend.set(null);
    cancelAnimationFrame(raf);
    if (!game) return;
    resetInput();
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
    if (game.wrap) for (const m of game.wrap) { scene.remove(m); m.material.dispose(); }
    el('runSpeed').style.opacity = '0';
    el('runView').classList.remove('fx-bump');
    game.boxGeo.dispose();
    game = null;
  }

  // 실패 안내는 '무엇에 걸렸나'가 아니라 '내가 무엇을 잘못 눌렀나'를 말한다. 같은 울타리에 걸려도 늦게 눌렀는지, 낮게 떴는지, 일찍 뛰었는지에 따라 고칠 곳이 다르다(R40 N4).
  // 사건이 일어나기 직전의 내 토끼 높이로 가른다(방장은 이번 틱 계산 전 상태, 참가자는 받은 상태라 한두 틱 어긋날 수 있다).
  const CAUSE = {
    late: '늦게 눌렀어요 — 장애물 조금 앞에서 눌러요',
    none: '뛰지 않고 부딪혔어요 — 장애물 앞에서 스페이스(폰은 화면 탭)로 점프해요',
    low: '낮게 떴어요 — 더 꾹 눌러 높이 떠요',
    early: '일찍 뛰어서 내려오다 걸렸어요 — 조금 더 가까이서 눌러요',
    high: '너무 높이 떴어요 — 톡 짧게 눌러요',
    pitLate: '구덩이 앞에서 뛰지 못했어요 — 더 일찍 꾹 눌러요',
    pitShort: '짧게 떠서 빠졌어요 — 더 꾹 눌러 멀리 가요',
    bounce: '벽에 튕겼어요 — 늦지 않게 꾹 눌러 높이 떠요',
    ring: '고리를 부쉈어요 — 톡 짧게 눌러 통과해요',
  };
  function failText(e) {
    // 줄기둥(폭이 있는 맵의 연속 장애물)은 뛰어넘는 것이 아니라 옆으로 피한다
    if (String(e.ref)[0] === 'g' && e.ref !== 'goal') return '기둥에 걸렸어요 — 빈 자리로 옮겨요(← → 키, 폰은 왼쪽을 좌우로 끌기)';
    const id = Number(String(e.ref).slice(1));
    const hz = String(e.ref)[0] === 'h' ? game.known.get(id) : null;
    const o = hz ? { type: hz.shape || hz.type } : game.obs.find((x) => x.id === id);
    const q = game.mine >= 0 && game.snap ? game.snap.players[game.mine] : null;
    const air = !q || q.y <= 0.05 ? 'ground' : q.vy > 0.2 ? 'rise' : 'fall';
    if (e.type === 'pitFall') return air === 'ground' ? CAUSE.pitLate : CAUSE.pitShort;
    if (hz) {
      // 방해물에 맞은 것은 내 입력 탓이 아니다. 무엇이 날아왔는지와 넘는 법을 알린다.
      const fix = FIX[o.type];
      return '걸려 넘어졌어요' + (fix ? ' — ' + fix : '');
    }
    if (o && o.type === 'tramp') return '푸딩을 밟지 않았어요 — 푸딩 위에서 눌러요';
    if (o && o.type === 'spinner') return '사탕 말뚝에 걸렸어요 — ' + FIX.spinner;
    if (e.how === 'bonk') return o && o.type === 'arch' ? '머리를 찧었어요 — ' + FIX.arch : CAUSE.high;
    if (e.how === 'bounce') return CAUSE.bounce;
    if (e.how === 'break') return CAUSE.ring;
    // 지상에서 걸렸는데 직전 2초 안에 점프가 한 번도 없었다면 '늦게 눌렀다'가 아니라 '누르지 않았다'(R56 A3: 입력 없는 판이 '늦게 눌렀어요 18번'으로 찍혔다)
    if (air === 'ground' && !(game.lastJumpTick != null && e.tick - game.lastJumpTick <= 2 * HZ)) return CAUSE.none;
    return air === 'ground' ? CAUSE.late : air === 'rise' ? CAUSE.low : CAUSE.early;
  }
  // 안내는 한 번에 한 줄만 띄우되, 슬롯 하나를 덮어쓰지 않고 우선순위 큐로 쌓는다(R40 N6: 분노가 같은 틱의 넘어짐 안내에 덮여 163번 중 0번 보였다).
  // 우선순위: 3 분노 > 2 실패·방해·경고 > 1 획득·주사위·방울. 같은 순위면 나중 것. 시간이 지난 것은 내려간다.
  // merge 가 있는 안내(분노)는 같은 순간 살아 있는 실패·예고(우선순위 2) 뒤에 그 문구를 붙여 한 줄로 보인다. 나가기 확인처럼 merge 가 없는 3순위는 합치지 않고 그대로 보인다.
  const say = (text, tick, hold, prio, merge) => { game.toasts.push({ text, tick, hold: hold || 3, prio: prio || 1, merge: merge || '', pre: !!(game.snap && game.snap.phase === 'countdown') }); if (game.toasts.length > 12) game.toasts.shift(); };
  function currentToast(g, tick) {
    g.toasts = g.toasts.filter((t) => tick - t.tick < t.hold * HZ);
    // 출발 전(카운트다운)에 띄운 안내는 출발과 함께 내린다. 지난 안내가 GO! 뒤까지 남아 새 안내처럼 보인다(R41 P3-⑤: 102번 중 26번).
    if (g.snap && g.snap.phase !== 'countdown') g.toasts = g.toasts.filter((t) => !t.pre);
    let best = null;
    for (const t of g.toasts) if (!best || t.prio > best.prio || (t.prio === best.prio && t.tick >= best.tick)) best = t;
    // 분노(3)는 같은 순간의 실패 안내를 덮으면 안 된다(장부 U64: 틀릴 때마다 배울 기회가 사라졌다). 실패·방해 안내가 살아 있으면 뒤에 붙여 한 줄로 보인다.
    if (best && best.prio === 3 && best.merge) {
      let other = null;
      for (const t of g.toasts) if (t.prio === 2 && (!other || t.tick >= other.tick)) other = t;
      if (other) other.combo = other.combo || { text: other.text + ' · ' + best.merge, tick: other.tick };
      if (other) return other.combo;
    }
    return best;
  }

  // 내게 일어난 사건의 원인을 연출 카메라가 쓰는 이름으로 바꾼다(dash/director.js 의 TRIP·STUN 표). 모르면 null.
  function causeOf(e) {
    if (e.type === 'itemHit') return e.hit ? e.item : null;
    if (e.type === 'candyHit') return e.hit ? 'floss' : null;
    if (e.type === 'dice') return e.value === 1 ? 'dice1' : null;
    if (e.type !== 'stumble' && e.type !== 'pitFall') return null;
    const kind = String(e.ref)[0], id = Number(String(e.ref).slice(1));
    if (kind === 'g') return 'gate';
    if (kind === 'h') { const hz = game.known.get(id); return hz ? hz.shape || hz.type : null; }
    const o = game.obs.find((x) => x.id === id);
    return o ? o.type : null;
  }
  // 사건 가운데 내 토끼에게 일어난 것을 안내문으로 바꾼다(주사위 눈은 누구 것이든 머리 위에 띄운다).
  function absorb(events) {
    const g = game, mineId = g.mine >= 0 ? g.actors[g.mine].p.id : null;
    for (const e of events) {
      if (e.type === 'dice') {
        if (e.id === mineId) UI.sound('dice');
        g.dice.set(e.id, { value: e.value, time: e.tick / HZ });
        if (e.id === mineId) say(DICE[e.value], e.tick, 3, 1);
      }
      // 어깨싸움: 내가 밀렸든 내가 밀어냈든 화면을 옆으로 한 번 툭 친다(연출을 껐으면 치지 않는다)
      if (e.type === 'shoulder' && (e.id === mineId || e.by === mineId) && !fxOff() && !fxReduce()) {
        const view = el('runView');
        view.classList.remove('fx-bump'); void view.offsetWidth; view.classList.add('fx-bump');
        if (e.by === mineId) say('어깨싸움에서 밀어냈어요', e.tick, 1.6, 1);
      }
      if (e.type === 'shoulder' && (e.id === mineId || e.by === mineId)) UI.sound('shoulder');
      if (e.id !== mineId) continue;
      // 늦은 입력을 되돌려 계산한 결과 넘어짐·추락이 없던 일이 됐다(방 경기). 방금 띄운 실패 안내와 원인 연출을 내린다
      if (e.type === 'retract' && (e.of === 'stumble' || e.of === 'pitFall')) { g.toasts = g.toasts.filter((t) => !(t.prio === 2 && t.tick >= e.tick - RULES.lateTicks - 2)); g.cause = null; continue; }
      // 연출 카메라에 넘길 원인과 긴 체공(스키점프 비행, 푸딩 큰 도약)을 적어 둔다
      const why = causeOf(e);
      if (why) g.cause = { key: why, at: e.tick / HZ };
      // 효과음: 점프는 스키점프와 보통 점프를 가르고, 아이템에 맞은 것은 한 소리로 낸다. 나머지는 표대로
      if (e.type === 'jump') g.lastJumpTick = e.tick;   // 실패 안내가 '뛰긴 했나'를 가르는 데 쓴다(R56 A3)
      if (e.type === 'jump') UI.sound(e.ski ? 'ski' : 'jump');
      else if ((e.type === 'itemHit' || e.type === 'candyHit') && e.hit) UI.sound('hit');
      else if (e.type === 'finish') UI.sound(game.race ? (game.race.winner === mineId ? 'win' : 'finish') : (g.snap && g.snap.winner === mineId ? 'win' : 'finish'));
      else if (EVENT_SOUND[e.type]) UI.sound(EVENT_SOUND[e.type]);
      if (e.type === 'jump' && e.ski) { g.fly = 'ski'; g.flyAt = e.tick / HZ; }
      else if (e.type === 'trampoline') { g.fly = 'pudding'; g.flyAt = e.tick / HZ; }
      if (e.type === 'pickup') say((ITEMS[e.item] || e.item) + ' 획득', e.tick, 2, 1);
      else if (e.type === 'stumble' || e.type === 'pitFall') {
        // R44 T4 P2: 푸딩을 못 밟은 뒤 1~2m 앞 구덩이가 100% 따라붙어, 원인 문장이 18프레임(1.2m)만 보이고 구덩이 문장에 덮였다.
        // 푸딩 걸림 직후 1.5초 안의 구덩이 추락은 그 결과이므로 새 문장으로 덮지 않고 원인 문장을 남긴다.
        const tramp = e.type === 'stumble' && String(e.ref)[0] === 'o' && (g.obs.find((x) => 'o' + x.id === String(e.ref)) || {}).type === 'tramp';
        if (e.type === 'pitFall' && g.trampFailTick != null && e.tick - g.trampFailTick < 1.5 * HZ) continue;
        if (tramp) g.trampFailTick = e.tick;
        const failMsg = failText(e);
        // 결과 화면에서 '왜 졌는지' 한 줄로 말하려고, 이번 판에 가장 자주 걸린 실패 문장의 앞부분(원인)을 센다
        const failKey = String(failMsg).split(' — ')[0];
        g.failTally = g.failTally || {};
        g.failTally[failKey] = (g.failTally[failKey] || 0) + 1;
        say(failMsg, e.tick, tramp ? 3.2 : 2.4, 2);
      }
      else if (e.type === 'status' && HIT[e.status] && String(e.ref)[0] !== 'd') say(HIT[e.status], e.tick, 3, 2);
      else if (e.type === 'block') say('방울이 막았어요', e.tick, 2, 2);
      else if (e.type === 'shoulder') say('어깨싸움에서 밀려났어요', e.tick, 2, 2);
      else if (e.type === 'trampoline') say('푸딩 점프! 내려온 뒤 1초는 걸리지 않아요', e.tick, 2.4, 1, '푸딩 점프! 착지 뒤 1초 안전');
      else if (e.type === 'rage') say('분노! 4초 동안 더 빨라져요', e.tick, 2.5, 3, '분노! 4초 빨라져요');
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
      if (p.state === 'rocket' && BANDS.has(h.shape || h.type)) continue;   // 로켓을 타는 동안은 띠에 영향받지 않는다(장부 U53)
      if (WARN[h.shape || h.type] && h.lanes.includes(p.lane) && h.s + h.length > p.s) say(WARN[h.shape || h.type], g.snap.tick, 2.5, 2);
    }
    for (const shot of g.snap.shots) {
      if (g.warned.has('s' + shot.id)) continue;
      g.warned.add('s' + shot.id);
      if (shot.target === p.id && WARN[shot.kind]) say(WARN[shot.kind], g.snap.tick, 2.5, 2);
    }
    for (const bomb of g.snap.bombs) {
      if (bomb.boomed || g.warned.has('b' + bomb.id)) continue;
      if (bomb.target === p.id) { g.warned.add('b' + bomb.id); say(WARN.bomb, g.snap.tick, 3.5, 2); continue; }
      // 옆 레인(bombLanes 칸 안) 토끼의 폭탄이 터져도 내 칸까지 휩쓸린다(장부 U55: 바닥이 붉어져도 안내가 없었다).
      const carrier = g.snap.players.find((q) => q.id === bomb.target);
      // 도화선이 3~5초라 그동안 거리가 변한다. 폭발 반경에 달리는 여유 10m 를 더해, 한참 떨어진 토끼의 폭탄에는 내지 않는다(R48 P3).
      if (carrier && Math.abs(carrier.lane - p.lane) <= RULES.bombLanes && Math.abs(carrier.s - p.s) <= RULES.bombReach + 10) { g.warned.add('b' + bomb.id); say('옆 토끼의 폭탄 — 곧 터져서 내 칸도 맞아요', g.snap.tick, 3, 2); }
    }
  }

  // 방장 전용: 우승자가 정해진 뒤 나머지가 모두 들어왔거나 WIN_GRACE 가 지났는지 본다. 끝나면 over 를 세운다(그 뒤로는 틱을 돌리지 않는다).
  function settleOver(g) {
    const b = g.snap;
    if (g.over || b.phase !== 'finished') return;
    const now = performance.now();
    if (g.winAt === null) g.winAt = now;
    if (g.allAt === null && b.players.every((p) => p.state === 'done' || p.state === 'out')) g.allAt = now;
    if ((g.allAt !== null && now - g.allAt > ALL_BEAT) || now - g.winAt > WIN_GRACE) g.over = true;
  }

  function stepOnce() {
    const g = game, snap = g.snap;
    const inputs = g.control ? g.control.inputs(snap) : {};
    g.actors.forEach((a, i) => {
      if (a.p.bot) return;
      if (i === g.mine) { inputs[a.p.id] = { jump: g.held, item: g.useItem, x: g.steer, up: g.up, down: g.down }; g.useItem = false; return; }
      // 다른 사람: 마지막으로 받은 누름 상태를 쓴다. 아이템은 한 번 쓰고 지운다.
      const r = g.remote.get(a.p.id);
      inputs[a.p.id] = { jump: !!(r && r.jump), item: !!(r && r.item), x: (r && r.x) || 0, up: !!(r && r.up), down: !!(r && r.down) };
      if (r) r.item = false;
    });
    const events = g.race.step(inputs);
    absorb(events);
    for (const e of events) g.out.push(e);
    g.prev = snap;
    g.snap = g.race.snapshot();
    warn();
  }

  // 상태 줄이기(15단계, 계획서 4.9절): 방장이 3틱마다 보내는 상태에서 기본값인 칸을 빼고 숫자를 소수 셋째 자리로 줄인다.
  // 받는 쪽(fatten)이 빠진 칸을 기본값으로 다시 채운다. 참가자는 이 상태를 그리기만 하므로 자릿수를 줄여도 판정에는 영향이 없다(판정은 방장의 원본으로 한다).
  // 토끼 한 마리의 칸 가운데 평소 0 인 것들(SLIM_ZERO)과 item·finishTime(null), broke(빈 배열), state("run")가 대상이다.
  const SLIM_ZERO = ['u', 'y', 'vy', 'push', 'flow', 'shield', 'shieldUntil', 'candyUntil', 'balloonUntil', 'rocketUntil', 'immuneUntil', 'padGuardUntil', 'staggerUntil', 'stumbleUntil', 'rageUntil', 'slipUntil', 'stunUntil', 'confuseUntil', 'drunkUntil', 'tiredUntil', 'slowUntil', 'bigJumpUntil', 'diceRoll', 'rows'];
  const round3 = (key, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v);
  function slim(snap) {
    const players = snap.players.map((p) => {
      const o = {};
      for (const k in p) {
        const v = p[k];
        if ((v === 0 && SLIM_ZERO.includes(k)) || (v === null && (k === 'item' || k === 'finishTime')) || (k === 'broke' && !v.length) || (k === 'state' && v === 'run')) continue;
        o[k] = v;
      }
      return o;
    });
    return JSON.parse(JSON.stringify(Object.assign({}, snap, { players }), round3));
  }
  function fatten(state) {
    for (const p of state.players) {
      if (!p || typeof p !== 'object') continue;
      for (const k of SLIM_ZERO) if (p[k] === undefined) p[k] = 0;
      if (p.item === undefined) p.item = null;
      if (p.finishTime === undefined) p.finishTime = null;
      if (p.broke === undefined) p.broke = [];
      if (p.state === undefined) p.state = 'run';
    }
    return state;
  }

  // 참가·관전: 방장이 보낸 상태를 받는다.
  function receive(state) {
    const g = game;
    if (!g || !g.guest || !state || !Array.isArray(state.players) || state.players.length !== g.actors.length) return;
    fatten(state);
    // 순서가 바뀌어 늦게 온 옛 상태: 거기 실린 사건은 받고(한 번뿐이다) 자리는 쓰지 않는다
    if (g.snap && state.tick < g.snap.tick) { absorb(Array.isArray(state.events) ? state.events : []); return; }
    if (g.others) g.others.push(performance.now(), state);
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
      // 누른 것이 바뀌었을 때만 보낸다(순서가 보장되는 연결이라 다시 보내지 않아도 된다). t 는 누른 순간 내 화면에 보이던 경기 틱이다(방장이 그 틱으로 되돌려 계산한다).
      if (g.mine >= 0 && (g.held !== g.sentHeld || g.steer !== g.sentSteer || g.up !== g.sentUp || g.down !== g.sentDown || g.useItem)) { g.net.input({ jump: g.held, item: g.useItem, x: g.steer, up: g.up, down: g.down, t: g.seenTick }); g.sentHeld = g.held; g.sentSteer = g.steer; g.sentUp = g.up; g.sentDown = g.down; g.useItem = false; }
      if (!g.snap) return;
      k = Math.min(1, (now - g.gotAt) / (SEND_EVERY * DT * 1000));
      g.seenTick = Math.round((g.prev || g.snap).tick + (g.snap.tick - (g.prev || g.snap).tick) * k);
    } else {
      if (!g.waitGo && !g.over) {
        g.acc += dt;
        let guard = 0;
        while (g.acc >= DT && guard++ < 12) { stepOnce(); g.acc -= DT; }
        if (guard >= 12) g.acc = 0;
      }
      settleOver(g);
      // 방장: 3틱마다(마지막 상태는 반드시) 모두에게 보낸다. 그 사이에 생긴 사건을 함께 싣는다.
      if (g.net && (g.snap.tick - g.sentAt >= SEND_EVERY || (g.over && !g.sentLast))) {
        g.net.state(slim(Object.assign({}, g.snap, { events: g.out, over: g.over })));
        g.sentAt = g.snap.tick; g.out = []; g.sentLast = g.over;
      }
      k = g.acc / DT;
    }
    const a = g.prev, b = g.snap, at = lerp(a.time, b.time, k);
    let me = null;
    // 참가·관전 화면: 다른 토끼의 자리는 조금 늦춘 시각의 두 상태 사이에서 찾는다(도착 간격의 흔들림을 지운다). 내 토끼는 가장 새 상태로 그린다.
    const late = g.guest && g.others ? g.others.pick(now) : null;
    b.players.forEach((p, i) => {
      const actor = g.actors[i];
      const slow = !!late && i !== g.mine && !!late.a.players[i] && !!late.b.players[i];
      const q = slow ? late.a.players[i] : a.players[i], pp = slow ? late.b.players[i] : p, kk = slow ? late.k : k;
      // 폭이 있는 맵: 좌우 자리 u(-1~1)만큼 레인 안에서 옮겨 그린다(±1 이 레인 경계 = 공유구역 한가운데)
      const s = lerp(q.s, pp.s, kk), x = lerp(q.x, pp.x, kk) - g.shift + (g.course.side ? lerp(q.u || 0, pp.u || 0, kk) * RULES.laneWidth / 2 : 0);
      let y = lerp(q.y, pp.y, kk), vy = p.vy;
      // 참가자: 내 토끼는 누른 순간 먼저 뛰어오르게 그린다(dash/predict.js). 보이는 높이만 바뀌고 판정은 방장의 것이다
      if (g.guest && i === g.mine && g.predict) { const shown = g.predict.update(g.held, { y, state: p.state }, dt); if (shown > y) { y = shown; if (p.state === 'run') vy = 1; } }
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
      // 미끄럼틀 위에서는 몸을 뒤로 젖힌다(미끄러지는 자세)
      actor.holder.rotation.x = y <= 0.05 && p.state !== 'done' && onSlide(g, s) ? 0.4 : 0;
      // 원인별 고유 동작(13단계): 당한 원인은 내 토끼에게만 준다(개인의 영역). 도착 동작은 순위로 정해져 모두에게 준다(1위 환호, 꼴찌 주저앉기, 그 사이 숨 고르기).
      let why = i === g.mine && g.cause && at - g.cause.at < 1.6 && at >= g.cause.at - 0.1 ? g.cause.key : null;
      if (why === 'floss' && !(p.staggerUntil > at)) why = null;                       // 솜사탕은 비틀거리는 동안만
      if (i === g.mine && g.fly && p.state === 'air') why = g.fly;                      // 긴 체공: 스키점프 비행 자세, 푸딩 큰 도약의 한 바퀴
      // 자리와 때로 정해지는 동작은 모두에게 준다: 사다리 오르기, 출발 전 몸 풀기와 출발 자세
      if (p.state === 'run' && g.course.terrain && (window.DashCore.terrainAt(g.course, s) || {}).type === 'ladder') why = 'ladder';
      if (b.phase === 'countdown') why = b.countdown <= 1 ? 'set' : 'warmup';
      if (p.state === 'done') { const place = b.ranks.indexOf(p.id); why = place <= 0 ? null : place === b.players.length - 1 && b.players.length > 2 ? 'last' : 'mid'; }
      if (actor.made) actor.made.rig.apply(actor.animator.update({ state: p.state, v: p.v, vy, y, time: at, cause: why }, step));
      const rolled = g.dice.get(p.id);
      // 로켓 발동 연출: 타기 시작한 시각과 자리를 기억해 길 그리기에 넘긴다(발동 순간의 큰 불꽃과 떠난 자리의 연기).
      // 내 화면의 내 토끼에게만 낸다(개인의 영역, 사용자 지시 2026-12-26). 다른 토끼의 로켓은 발동이 끝난 모습으로 그린다.
      if (p.state !== 'rocket' || i !== g.mine) actor.rocketAt = null;
      else if (actor.rocketAt == null) { actor.rocketAt = at; actor.rocketFrom = { s, x, y }; UI.sound('rocket'); }
      // 원인별 효과물은 본인 토끼에게만, 색종이는 우승한 토끼에게(모두의 화면에). 연출을 껐거나 움직임 줄이기면 내지 않는다
      const showFx = !fxOff() && !fxReduce();
      actor.cue.why = showFx && i === g.mine && g.cause ? { key: g.cause.key, age: at - g.cause.at } : null;
      actor.cue.confetti = showFx && p.state === 'done' && b.ranks[0] === p.id && p.finishTime !== null ? at - p.finishTime : undefined;
      Object.assign(actor.cue, { rocketAge: actor.rocketAt == null ? undefined : at - actor.rocketAt, rocketFrom: actor.rocketFrom, id: p.id, held: i === g.mine ? null : p.item || null, rage: p.rageUntil > at, x, y, s, drunk: p.drunkUntil > at, tired: p.tiredUntil > at, slip: p.slipUntil > at, stun: p.stunUntil > at, confuse: p.confuseUntil > at,
        shield: p.shield > 0, candy: p.candyUntil > at, balloon: p.balloonUntil > at, rocket: p.state === 'rocket', slow: p.slowUntil > at, bigJump: p.bigJumpUntil > at,
        dice: rolled && at >= rolled.time ? { value: rolled.value, age: at - rolled.time } : null });
      g.rows[p.lane] = p.rows;
      g.broke[p.lane] = p.broke;
      if (i === g.mine) me = { p, s, x, y };
      if (i === g.mine) g.deckY = p.state === 'run' && y > 1 ? y : 0;   // 위층 발판에 서 있으면 '나' 표식도 그 높이에 둔다
    });
    // 관전: 선두를 따라간다.
    if (!me) { const lead = Math.max(0, b.players.findIndex((p) => p.id === b.ranks[0])), h0 = g.actors[lead].holder.position; me = { p: b.players[lead], s: -h0.z, x: h0.x, y: h0.y, watching: true }; }
    g.fresh = false;

    // 평소 카메라 자리를 먼저 정하고, 연출 장치가 그 위에 덮어쓴다(연출이 없으면 평소 자리가 그대로 나온다).
    shotBase.fov = cam.fov + Math.max(0, me.p.v - RULES.baseSpeed) * cam.speedFov;
    shotBase.pos[0] = me.x * cam.side; shotBase.pos[1] = cam.up + Math.max(0, me.y) * 0.35; shotBase.pos[2] = -(me.s - cam.back);
    shotBase.look[0] = me.x * cam.side; shotBase.look[1] = cam.lookUp + Math.max(0, me.y) * 0.3; shotBase.look[2] = -(me.s + cam.ahead);
    let shot = shotBase, fade = 0;
    if (g.director && !me.watching) {
      // 장치는 스냅숏을 읽기만 한다. 화면에서의 자리(x·y·s), 순위, 달리는 수, 원인, 다음 장애물까지의 여유를 더해 넘긴다.
      Object.assign(shotMe, me.p);
      shotMe.x = me.x; shotMe.y = me.y; shotMe.s = me.s;
      shotMe.rank = Math.max(0, b.ranks.indexOf(me.p.id)); shotMe.count = b.players.length;
      const rolled = g.dice.get(me.p.id);
      // 주사위 6 비행은 타는 동안 원인을 붙들어 둔다. 그 밖에는 방금(1.6초 안) 당한 사건의 원인이다(absorb 가 적어 둔다)
      shotMe.cause = rolled && rolled.value === 6 && Math.abs(at - rolled.time) < 0.3 ? 'dice' : shotMe.state === 'rocket' ? shotMe.cause : g.cause && at - g.cause.at < 1.6 ? g.cause.key : null;
      // 긴 체공: 뜬 동안만. 내려앉기까지 남은 시간은 지금 높이와 속도로 잰다(스키점프는 약한 중력으로 난다)
      if (g.fly && at - g.flyAt > 0.2 && me.y <= 0.05) g.fly = null;   // 화면은 사건보다 조금 늦게 뜨므로 뜬 직후에는 지우지 않는다
      if (g.fly) { const gr = g.fly === 'ski' ? RULES.skiGravity : RULES.gravity, vy0 = me.p.vy; shotFly.kind = g.fly; shotFly.landIn = (vy0 + Math.sqrt(Math.max(0, vy0 * vy0 + 2 * gr * Math.max(0, me.y)))) / gr; }
      shotMe.fly = g.fly ? shotFly : null;
      const zoneNow = g.course.terrain ? window.DashCore.terrainAt(g.course, me.s) : null;
      shotMe.zone = zoneNow ? zoneNow.type : null; shotMe.zoneU = zoneNow ? (me.s - zoneNow.s) / (zoneNow.end - zoneNow.s) : 0;
      // 다음 장애물까지의 여유(초): 지금 자리에서 기본 속도로 잰 거리다. 장애물은 모든 레인에 같고 출발선부터 차례로 놓여 있다.
      const obs = g.obs;   // 내 레인이 보는 목록(덜어낸 자리는 건너뛴다)
      while (g.nextAt < obs.length && (obs[g.nextAt].off || obs[g.nextAt].s <= me.s)) g.nextAt++;
      shotMe.nextIn = g.nextAt < obs.length ? (obs[g.nextAt].s - me.s) / RULES.baseSpeed : null;
      shot = g.director.update(shotBase, shotMe, at, b.phase, b.countdown);
      fade = shot.fx.fade;
    }
    // 번쩍(건전지·폭탄에 맞은 순간): 그림만 잠깐 밝아진다. 값이 바뀔 때만 쓴다
    const flashNow = shot.fx ? Math.round(shot.fx.flash * 10) / 10 : 0;
    if (flashNow !== (g.flashShown || 0)) { g.flashShown = flashNow; canvas.style.filter = flashNow > 0 ? 'brightness(' + (1 + flashNow) + ')' : ''; }
    camera.fov = shot.fov;
    if (window.DashBend) window.DashBend.at(me.s);
    // 속도선: 미끄럼틀에서 상한(14m/s)을 넘겨 달리는 동안 화면 가장자리에 줄이 흐른다(내 토끼만, 연출을 껐으면 없다)
    const fast = g.mine >= 0 && !fxOff() ? Math.max(0, Math.min(1, ((me.p ? me.p.v : 0) - RULES.maxSpeed) / RULES.slideOver)) : 0;
    const fastNow = Math.round(fast * 10) / 10;
    if (fastNow !== g.fastShown) { g.fastShown = fastNow; el('runSpeed').style.opacity = String(fastNow * 0.8); }
    // 건너편 이웃(폭이 있는 맵): 맨 끝 두 레인은 서로 이웃이다. 끝 레인의 토끼가 바깥쪽으로 나오면 반대편 끝에 그 토끼 색의 반투명 표식을 세워 "여기로 들어온다"를 보인다.
    if (g.course.side) {
      if (!g.wrap) {
        g.wrap = [0, 1].map(() => { const m = new THREE.Mesh(g.boxGeo, new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.5, depthWrite: false })); m.visible = false; scene.add(m); return m; });
      }
      const first = b.lanes.first, last = b.lanes.first + b.lanes.count - 1, width = b.lanes.count * RULES.laneWidth;
      [[first, -1, 1], [last, 1, -1]].forEach(([lane, out, move], n) => {
        const i = b.players.findIndex((p) => p.lane === lane), mesh = g.wrap[n];
        const p = i >= 0 ? b.players[i] : null;
        mesh.visible = !!p && b.lanes.count > 1 && p.u * out > 0.15 && p.state !== 'done';
        if (!mesh.visible) return;
        const h = g.actors[i].holder.position;
        mesh.position.set(h.x + move * width, h.y, h.z);
        mesh.material.color.set(g.actors[i].p.color);
        mesh.material.opacity = 0.2 + 0.45 * Math.min(1, (p.u * out - 0.15) / 0.85);
      });
    }
    // 지형 예고: 닿기 전에(22m 앞) 무엇을 누르면 좋은지 한 번 알린다(앞만 보고 달린다: 눌러야 할 것은 닿기 전에 보인다)
    if (g.mine >= 0 && g.course.terrain && b.phase === 'racing') {
      for (const z of g.course.terrain) {
        if (g.zoneSaid.has(z.s) || z.s - me.s > 22 || z.s - me.s < -2) continue;
        g.zoneSaid.add(z.s);
        const text = z.type === 'climb' ? '오르막 — ↑ 로 가속해요' : z.type === 'ladder' ? '사다리 — ↑ 를 누르고 있으면 빨리 올라요'
          : z.type === 'curve' ? (z.dir < 0 ? '왼쪽으로 굽은 길 — ← 를 누르고 있어요' : '오른쪽으로 굽은 길 — → 를 누르고 있어요')
          : z.type === 'decks' ? '발판 — 빨간 표시에서 뛰면 위층으로 올라가요'
          : z.type === 'slide' ? (z.lift ? '도약대 — 끝에서 점프를 누르면 더 멀리 날아요' : '미끄럼틀 — 아이템은 못 써요') : '';
        if (text) say(text, b.tick, 3, 1);
      }
    }
    camera.position.set(shot.pos[0], shot.pos[1], shot.pos[2]);
    look.set(shot.look[0], shot.look[1], shot.look[2]);
    // 결과 카드가 뜨면 그림을 옆(가로 화면)이나 위(세로 화면)로 밀어, 가운데 카드 뒤에 가려지던 내 토끼의 도착 동작이 보이게 한다(13단계). 0.5초에 걸쳐 민다.
    const slideTo = g.shown && !me.watching ? 1 : 0;
    const vw = canvas.clientWidth || 1, vh = canvas.clientHeight || 1, vKey = vw + 'x' + vh;
    // 다 밀린 뒤에도 창 크기가 바뀌면 다시 맞춘다(넘긴 크기의 비율이 화면 비율이 되므로, 그대로 두면 그림이 일그러진다)
    if ((g.viewShift || 0) !== slideTo || ((g.viewShift || 0) > 0 && g.viewKey !== vKey)) {
      g.viewKey = vKey;
      const tNow = performance.now(), dtShift = Math.min(0.1, (tNow - (g.shiftAt || tNow)) / 1000) || 1 / 60;
      g.shiftAt = tNow;
      g.viewShift = Math.max(0, Math.min(1, (g.viewShift || 0) + (slideTo ? 1 : -1) * dtShift / 0.5));
      const k = g.viewShift * g.viewShift * (3 - 2 * g.viewShift);
      // setViewOffset 은 화면 비율을 넘긴 크기의 비율로 덮어쓰므로 실제 그림 크기를 넘긴다(1:1 로 넘기면 그림이 일그러진다)
      if (k <= 0) camera.clearViewOffset();
      else if (vw >= vh * 1.1) camera.setViewOffset(vw, vh, 0.27 * k * vw, 0, vw, vh);
      else camera.setViewOffset(vw, vh, 0, 0.3 * k * vh, vw, vh);
    }
    camera.updateProjectionMatrix();
    camera.lookAt(look);
    // 기울임은 미끄러짐 컷의 것만 쓴다. 연출은 유효한 조작을 할 수 없거나 할 필요가 없는 구간에만 둔다(사용자 기준 2026-12-26).
    // 안개·팽이는 계속 뛰어야 하는 상태라 카메라를 움직이지 않는다(장치가 내는 fx.sway·fx.tilt 는 쓰지 않는다. 상태는 화면 위 상태 줄과 토끼 머리 위 표시로 안다).
    const roll = shot === shotBase ? 0 : shot.roll;
    if (roll) camera.rotateZ(roll);
    // 땡볕: 화면 가장자리의 색이 빠진다(CSS 가 --fx-fade 로 그린다). 카메라는 움직이지 않고 길이 보이는 가운데는 그대로다. 값이 바뀔 때만 쓴다.
    const fadeNow = Math.round(fade * 20) / 20;
    if (fadeNow !== g.fadeShown) { g.fadeShown = fadeNow; el('runView').style.setProperty('--fx-fade', String(fadeNow)); el('runView').classList.toggle('fx-fade', fadeNow > 0); }

    const cues = g.actors.map((x) => x.cue);
    // 내 토끼 둘레의 큰 장애물은 무조건 비친다(휴대폰에서 장애물 뒤가 안 보인다는 지적과 사용자가 제안한 단순한 규칙, 2026-12-22).
    g.track.update({ s: me.s, tick: b.tick, time: now / 1000, ghost: true, camBack: cam.back, camH: cam.up, ghostRange: GHOST_RANGE, ghostNear: GHOST_NEAR, rows: g.rows, bands: b.bands ? new Set(b.bands) : null, broke: g.broke, at, hazards: b.hazards,
      boss: b.boss && a.boss ? Object.assign({}, b.boss, { s: lerp(a.boss.s, b.boss.s, k) }) : b.boss, runners: cues,
      shots: b.shots.map((x) => ({ kind: x.kind, k: (at - x.firedAt) / Math.max(DT, x.hitAt - x.firedAt), from: cues.find((c) => c.id === x.from), to: cues.find((c) => c.id === x.target) })),
      bombs: b.bombs.map((x) => ({ boomed: x.boomed, left: x.boomAt - at, age: at - x.boomAt, at: cues.find((c) => c.id === x.target), s: x.s, x: x.lane === null ? null : window.DashTrack.laneX(x.lane) })) });
    renderer.render(scene, camera);
    aim(g, b, at, me, w, h);
    hud(g, a, b, at, me, w, h);
  }

  // 피격 예고를 그린다. 가장 먼저 맞을 것 하나만 본다. 카메라를 움직이지 않고 잠금 표시(DOM)·가장자리 빛·경고음만 쓴다.
  // 맞은 뒤는 지금의 넘어짐·멈칫 표시가 이어받는다. 관전이거나 로켓을 타는 중(맞지 않는다)이면 내지 않는다.
  function aim(g, b, at, me, w, h) {
    let left = Infinity, kind = null;
    if (!me.watching && (b.phase === 'racing' || (b.phase === 'finished' && !g.over)) && me.p.state !== 'rocket' && me.p.state !== 'done') {
      for (const x of b.shots) if (x.target === me.p.id && x.hitAt - at > 0 && x.hitAt - at < left) { left = x.hitAt - at; kind = x.kind; }
      for (const x of b.bombs) {
        if (x.boomed || x.boomAt - at <= 0 || x.boomAt - at >= left) continue;
        // 내 머리의 폭탄과, 옆 레인(bombLanes 칸 안) 토끼의 폭탄
        const carrier = x.target === me.p.id ? me.p : b.players.find((q) => q.id === x.target);
        // 터질 때까지 0.6초 안이라 서로 거의 움직이지 않는다. 폭발 반경(bombReach)에 달리는 여유 3m 를 더해 본다.
        if (carrier && Math.abs(carrier.lane - me.p.lane) <= RULES.bombLanes && Math.abs(carrier.s - me.p.s) <= RULES.bombReach + 3) { left = x.boomAt - at; kind = 'bomb'; }
      }
    }
    const k = left < AIM_LEAD ? 1 - left / AIM_LEAD : 0, ring = el('runAim'), view = el('runView');
    const level = Math.round(k * 20) / 20;
    if (level !== g.aimShown) { g.aimShown = level; view.style.setProperty('--fx-hit', String(level * 0.7)); view.classList.toggle('fx-hit', level > 0); }
    if (!k) { if (g.aimOn) { g.aimOn = false; ring.classList.remove('on'); } return; }
    if (kind !== g.aimKind) { g.aimKind = kind; view.style.setProperty('--aim', AIM_COLOR[kind] || '#d43d51'); }
    // 잠기는 순간과 그 뒤 AIM_BEEP 초마다 한 번씩 삑(0.6초면 세 번)
    if (!g.aimOn) { g.aimOn = true; g.aimBeepAt = -1; ring.classList.add('on'); }
    const now = performance.now() / 1000;
    if (now - g.aimBeepAt >= AIM_BEEP) { g.aimBeepAt = now; UI.sound('lock'); }
    projected.set(me.x, Math.max(0, me.y) + 0.9, -me.s).project(camera);
    ring.style.transform = 'translate(' + ((projected.x + 1) / 2 * w).toFixed(1) + 'px,' + ((1 - projected.y) / 2 * h).toFixed(1) + 'px)';
  }

  function hud(g, a, b, at, me, w, h) {
    const count = b.players.length, rank = b.ranks.indexOf(me.p.id) + 1;
    el('runRank').textContent = me.watching ? '관전 중' : rank + '위 / ' + count;
    // 내가 결승선에 들어온 뒤에는 시계를 내 기록에서 멈춘다. 30초 유예 동안 계속 올라가면 결과의 '내 기록'과 다른 숫자가 된다(R48 P3). 관전은 계속 올라간다.
    el('runClock').textContent = (!me.watching && me.p.finishTime !== null ? me.p.finishTime : b.time).toFixed(1) + '초';
    // 진행 띠: 출발에서 결승까지 참가자마다 점 하나.
    g.actors.forEach((actor, i) => { actor.dot.style.left = (Math.max(0, Math.min(1, b.players[i].s / g.plan.length)) * 100).toFixed(2) + '%'; });
    // 아이템 칸
    const item = me.watching ? null : me.p.item;
    // 못 쓸 때도 눌림은 받는다(disabled 단추는 아무 반응이 없어 '고장 났나' 싶다, R40 N5). 대신 이유를 안내로 띄운다.
    const usable = !!item && (b.phase === 'racing' || (b.phase === 'finished' && !g.over)) && me.p.state !== 'done' && !onSlide(g, me.p.s);
    el('runItem').setAttribute('aria-disabled', usable ? 'false' : 'true');
    el('runItemName').textContent = item ? ITEMS[item] || item : '없음';
    // 상태이상
    const ill = [['stun', '멈칫'], ['slip', '미끄러짐'], ['confuse', '혼란'], ['drunk', '안개'], ['tired', '땡볕'], ['slow', '느려짐']].filter(([n]) => me.p[n + 'Until'] > at).map(([n, word]) => word + ' ' + (me.p[n + 'Until'] - at).toFixed(1) + '초');
    for (const bomb of b.bombs) if (!bomb.boomed && bomb.target === me.p.id) ill.push('폭탄 ' + Math.max(0, bomb.boomAt - at).toFixed(1) + '초');
    // 푸딩을 밟고 내려온 뒤 1초 보호는 좋은 상태라 나쁜 상태 뒤에 붙여 남은 시간을 보여 준다(R43 P1·P8: 면역이 화면에 안 보인다).
    if (me.p.padGuardUntil > at) ill.push('푸딩 보호 ' + (me.p.padGuardUntil - at).toFixed(1) + '초');
    el('runStatus').textContent = ill.join(' · ');
    // 안내
    const shown = currentToast(g, b.tick), toast = shown ? shown.text : '';
    el('runToast').textContent = toast;
    el('runToast').classList.toggle('hidden', !toast);
    // 같은 문구가 이어져도 새 안내면 한 번 튀어 올라 새 실패임을 알린다(R41 장부 U6: 지난 안내가 남아 다음 장애물을 성공해도 또 틀린 것처럼 보였다).
    if (shown !== g.toastShown) {
      g.toastShown = shown;
      if (shown) { el('runToast').classList.remove('pop'); void el('runToast').offsetWidth; el('runToast').classList.add('pop'); }
    }
    // 큰 글자: 3·2·1, GO!
    const big = el('runBig');
    const bigWas = big.textContent;
    if (b.phase === 'countdown') { big.textContent = String(Math.max(1, Math.ceil(b.countdown))); big.className = 'run-big'; }
    else if (b.phase === 'racing' && b.tick < 0.8 * HZ) { big.textContent = 'GO!'; big.className = 'run-big'; }
    else big.textContent = '';
    // 점프 키 안내: 카운트다운부터 출발 7초까지 왼쪽 아래에 보인다(R55 P5-P1: 경기 화면 어디에도 점프 키가 안 보여 첫 판을 ↑ 만 누르다 끝냈다)
    el('runJumpHint').classList.toggle('hidden', !(!me.watching && (b.phase === 'countdown' || (b.phase === 'racing' && b.tick < 7 * HZ))));
    // 3·2·1 과 GO! 가 떠 있는 동안에는 안내를 숫자 아래로 내린다(R55 P2-P2-1: 375×667 에서 숫자의 71% 가 안내에 가렸다)
    el('runToast').classList.toggle('below-big', !!big.textContent && big.className === 'run-big');
    // 카운트다운 숫자가 바뀔 때와 출발할 때 한 번씩 소리를 낸다
    if (big.textContent && big.textContent !== bigWas) UI.sound(big.textContent === 'GO!' ? 'go' : 'count');
    // 이름표: 내 토끼에는 항상, 결승한 토끼에는 등수를.
    g.actors.forEach((actor, i) => {
      const p = b.players[i], done = p.finishTime !== null, mineTag = i === g.mine;
      if (!done && !mineTag) { actor.tag.style.display = 'none'; return; }
      // 내 이름표는 발 아래에 둔다. 머리 위에 두면 화면에서 내 레인 앞의 장애물을 가린다(R40 N1).
      projected.set(actor.holder.position.x + (window.DashBend ? window.DashBend.offsetX(-actor.holder.position.z) : 0), (mineTag ? (g.deckY || 0) - 0.05 : actor.holder.position.y + 2.15) + (window.DashBend ? window.DashBend.offset(-actor.holder.position.z) : 0), actor.holder.position.z).project(camera);
      const on = projected.z < 1 && Math.abs(projected.x) < 1.05 && Math.abs(projected.y) < 1.05;
      actor.tag.style.display = on ? 'block' : 'none';
      if (!on) return;
      actor.tag.textContent = done ? (b.ranks.indexOf(p.id) + 1) + '등' : '▲ 나';
      actor.tag.classList.toggle('is-me', mineTag);
      actor.tag.style.left = ((projected.x + 1) / 2 * w).toFixed(1) + 'px';
      actor.tag.style.top = ((1 - projected.y) / 2 * h).toFixed(1) + 'px';
    });
    // 결과: 우승자가 정해져도 바로 끊지 않는다. 모두 들어오거나 30초가 지나면 띄운다(방장이 판정해 over 로 알린다).
    if (g.guest && b.over) g.over = true;
    // 방장의 over 를 못 받아도 결과를 잃지 않게, 참가·관전도 우승을 본 시각부터 자기 시계로 센다.
    // 방장의 판정(30초·모두 도착 뒤 1.5초)보다 GUEST_SLACK 만큼 늦게 잡아 평소에는 방장의 신호가 먼저 온다.
    if (g.guest && !g.over && b.phase === 'finished') {
      // hud() 는 now 를 인자로 받지 않는다(R49 P2: 여기서 now 를 쓰다 매 프레임 ReferenceError 가 났다). 이 자리에서 직접 잰다.
      const tNow = performance.now();
      if (g.guestWinAt === null) g.guestWinAt = tNow;
      if (g.guestAllAt === null && b.players.every((p) => p.state === 'done' || p.state === 'out')) g.guestAllAt = tNow;
      if ((g.guestAllAt !== null && tNow - g.guestAllAt > ALL_BEAT + GUEST_SLACK) || tNow - g.guestWinAt > WIN_GRACE + GUEST_SLACK) g.over = true;
    }
    if (g.over && !g.shown) showResult(g, b);
  }

  // 내 기록 한 줄: 이번 판과, 이 기기에 남긴 직전 판의 비교. 관전이면 비운다.
  function personalNote(b, mineId) {
    if (!mineId) return '';
    const me = b.players.find((x) => x.id === mineId), rank = b.ranks.indexOf(mineId) + 1;
    if (!me) return '';
    const now = me.finishTime !== null
      ? '내 기록 ' + me.finishTime.toFixed(2) + '초 · ' + rank + '위'
      : '결승선 전에 판이 끝났어요 · ' + rank + '위(' + Math.round(me.s) + 'm)';
    let prev = null;
    try { prev = JSON.parse(UI.read('last-run') || 'null'); } catch { prev = null; }
    UI.save('last-run', JSON.stringify({ time: me.finishTime, rank, dist: Math.round(me.s) }));
    if (!prev || typeof prev !== 'object') return now + ' — 첫 기록이에요.';
    if (me.finishTime !== null && Number.isFinite(prev.time)) {
      const d = Math.round((me.finishTime - prev.time) * 100) / 100;
      return now + ' — 직전 판(' + prev.rank + '위 ' + prev.time.toFixed(2) + '초)보다 ' + (d === 0 ? '같아요.' : Math.abs(d).toFixed(2) + '초 ' + (d < 0 ? '빨라요.' : '느려요.'));
    }
    return now + ' — 직전 판은 ' + (Number.isFinite(prev.rank) ? prev.rank + '위' : '기록 없음') + (Number.isFinite(prev.time) ? ' ' + prev.time.toFixed(2) + '초' : '') + '였어요.';
  }

  function showResult(g, b) {
    g.shown = true;
    // 판이 끝나면 tick 이 멈춰 안내가 만료되지 않는다. 끝나기 2.5초 안에 뜬 안내('곧 터져요' 등)가 결과 카드 위에 남았다(R43 P7, 8판 중 7판).
    g.toasts = [];
    el('runToast').textContent = '';
    el('runToast').classList.add('hidden');
    const name = (id) => g.actors.find((x) => x.p.id === id).p.name;
    const mineId = g.mine >= 0 ? g.actors[g.mine].p.id : null;
    el('runResultTitle').textContent = b.winner === mineId ? '우승!' : name(b.winner) + ' 우승';
    el('runResultList').replaceChildren(...b.ranks.map((id) => {
      const p = b.players.find((x) => x.id === id), li = document.createElement('li');
      // 우승 뒤 30초까지 기다리므로 그 안에 들어온 토끼는 기록이 있고, 못 들어온 토끼만 결승 전이다. 시간이 없는 줄이 무엇인지 말로 적는다(R40 S5).
      // 레인별 난이도를 쓴 판은 참가자마다 단계를 적는다(기록만 보고도 어떤 코스를 달렸는지 알 수 있게)
      li.textContent = name(id) + (g.stageOf ? ' · ' + g.stageOf[id] + '단계' : '') + ' · ' + (p.finishTime !== null ? p.finishTime.toFixed(2) + '초' : '결승 전 ' + Math.round(p.s) + 'm');
      if (id === mineId) li.className = 'is-me';
      return li;
    }));
    // 어느 맵이었는지 한 줄 앞에 적는다(무작위로 고른 판은 결과에서 맵 이름을 다시 본다).
    const tally = Object.entries(g.failTally || {}).sort((x, y) => y[1] - x[1])[0];
    const whyLine = tally && mineId ? '가장 자주 걸린 곳: ' + tally[0] + ' ' + tally[1] + '번' : '';
    el('runResultNote').textContent = [g.map.name, personalNote(b, mineId), whyLine].filter(Boolean).join(' · ');
    el('runResult').classList.remove('hidden');
    // 초점을 옮길 때 브라우저가 겹침 레이어와 경기판(overflow:hidden 도 스크롤된다)을 밀어 제목이 화면 밖으로 나가지 않게 한다(R40 S1).
    // 초점은 제목에 둔다(다른 패널 전환과 같은 방식). 버튼 둘은 Tab 으로 닿는다.
    const title = el('runResultTitle');
    title.tabIndex = -1;
    el('runResult').firstElementChild.scrollTop = 0;
    el('runView').scrollTop = 0;
    title.focus({ preventScroll: true });
  }

  // ── 조작 ──
  const racing = () => !!game && UI.current() === 'game';
  // 점프는 스페이스(와 화면 누르기)다. ↑·W 는 2026-12-31 부터 점프가 아니라 짧은 가속·사다리 오르기, ↓·S 는 감속이다(사용자 결정).
  const JUMP = new Set(['Space']), ITEM = new Set(['KeyE', 'ShiftLeft', 'ShiftRight', 'Enter', 'KeyX']);
  // 좌우 이동(폭이 있는 맵에서만 쓰인다): ←/A, →/D. 둘 다 누르면 나중에 누른 쪽.
  const SIDE = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 }, sideDown = [];
  const VERT = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down' }, vertDown = new Set();
  const vertNow = (g) => { g.up = stick.v < 0 || [...vertDown].some((c) => VERT[c] === 'up'); g.down = stick.v > 0 || [...vertDown].some((c) => VERT[c] === 'down'); };
  window.addEventListener('keydown', (e) => { if (!racing() || e.repeat || !(e.code in VERT)) return; vertDown.add(e.code); vertNow(game); e.preventDefault(); });
  window.addEventListener('keyup', (e) => { if (!vertDown.delete(e.code)) return; if (game) vertNow(game); });
  const steerNow = () => (sideDown.length ? SIDE[sideDown[sideDown.length - 1]] : 0);
  window.addEventListener('keydown', (e) => { if (!racing() || e.repeat || !(e.code in SIDE) || !(game.course.side || game.course.steer)) return; sideDown.push(e.code); game.steer = stick.dir || steerNow(); e.preventDefault(); });
  window.addEventListener('keyup', (e) => { const i = sideDown.indexOf(e.code); if (i < 0) return; sideDown.splice(i, 1); if (game) game.steer = stick.dir || steerNow(); });
  window.addEventListener('keydown', (e) => {
    if (!racing() || e.repeat) return;
    const onButton = e.target && e.target.tagName === 'BUTTON';
    if (JUMP.has(e.code)) { if (onButton && e.code === 'Space') return; keysDown.add(e.code); game.held = true; e.preventDefault(); }
    else if (ITEM.has(e.code)) { if (onButton && e.code === 'Enter') return; pressItem(); e.preventDefault(); }
  });
  window.addEventListener('keyup', (e) => { if (JUMP.has(e.code)) { keysDown.delete(e.code); if (game) game.held = holding(); } });
  canvas.tabIndex = 0;
  canvas.style.touchAction = 'none';
  // 점프는 '경기판을 누르고 있는 손가락(또는 점프 키)이 하나라도 있으면' 이어진다. 아이템 단추를 짚었다 뗀 다른 손가락의 pointerup 이
  // 점프를 끊지 않도록 경기판에서 시작한 포인터만 센다(R40 N7).
  const pointersDown = new Set(), keysDown = new Set();
  const holding = () => pointersDown.size > 0 || keysDown.size > 0;
  // 가상 스틱(손가락·펜, 모든 맵): 경기판 왼쪽 절반을 짚으면 그 자리에 스틱이 뜬다. 12px 넘게 끌면 그쪽이 눌린다(위 = 가속·오르기, 아래 = 감속, 좌우 = 좌우가 있는 맵의 이동).
  // Jury Up!(cotton-hop)의 스틱과 같은 방식이다. 오른쪽 절반은 지금처럼 점프다. 키보드의 ←/→ 와 함께 눌리면 스틱이 이긴다.
  const STICK_DEAD = 12, STICK_RADIUS = 28, TAP_MS = 200, TAP_JUMP_MS = 90, stick = { id: null, cx: 0, cy: 0, dir: 0, v: 0, moved: false, hold: null, timer: 0 };
  const stickEnd = (e) => {
    if (stick.id === null || (e && e.pointerId !== stick.id)) return false;
    // R53 P2-F·R54: 왼쪽 절반을 끌지 않은 채 짚으면 스틱이 아니라 점프다(끌면 조향·가속·감속). 0.2초 안에 떼면 뗀 때 짧은 점프를 내고,
    // 0.2초를 넘기면 그때부터 점프를 누르고 있는 것으로 쳐서 뗄 때까지 이어진다("꾹 누르면 높게"). 시간은 타이머로 재므로 화면이 잠깐 멈춰도 탭이 사라지지 않는다.
    clearTimeout(stick.timer);
    const held = stick.hold;
    if (held) { pointersDown.delete(held); stick.hold = null; if (game) game.held = holding(); }
    const tap = !!e && e.type === 'pointerup' && !stick.moved && !held;
    stick.id = null; stick.dir = 0; stick.v = 0;
    if (game) vertNow(game);
    el('runStick').classList.remove('on');
    if (game) game.steer = steerNow();
    if (tap && game && racing()) tapJump();
    return true;
  };
  // 짧은 점프를 한 번 낸다(손가락이 이미 떨어졌으므로 TAP_JUMP_MS 동안만 눌린 것으로 친다).
  const tapJump = () => {
    const key = {};
    pointersDown.add(key); game.held = true;
    setTimeout(() => { pointersDown.delete(key); if (game) game.held = holding(); }, TAP_JUMP_MS);
  };
  // 포커스를 잃거나 경기가 끝나면 조향·스틱·세로 입력이 눌린 채 남지 않게 모두 놓는다(R53 P2-E).
  const resetInput = () => {
    pointersDown.clear(); keysDown.clear(); sideDown.length = 0; vertDown.clear();
    clearTimeout(stick.timer); stick.hold = null;
    stick.id = null; stick.dir = 0; stick.v = 0; stick.moved = false;
    el('runStick').classList.remove('on');
    if (game) { game.held = false; game.steer = 0; vertNow(game); }
  };
  window.addEventListener('pointermove', (e) => {
    if (e.pointerId !== stick.id || !game) return;
    const dx = e.clientX - stick.cx, dy = e.clientY - stick.cy;
    const clamp = (v) => Math.max(-STICK_RADIUS, Math.min(STICK_RADIUS, v));
    // 더 많이 끈 축 하나만 쓴다: 가로는 좌우 이동(좌우가 있는 맵에서만), 세로는 위(가속·오르기)·아래(감속)
    const wide = Math.abs(dx) >= Math.abs(dy) && (game.course.side || game.course.steer);
    el('runStickKnob').style.transform = wide ? 'translateX(' + clamp(dx) + 'px)' : 'translateY(' + clamp(dy) + 'px)';
    stick.dir = wide && Math.abs(dx) > STICK_DEAD ? (dx < 0 ? -1 : 1) : 0;
    stick.v = !wide && Math.abs(dy) > STICK_DEAD ? (dy < 0 ? -1 : 1) : 0;
    // 쓰이는 축으로 끌었을 때만 '끌었다'고 본다(좌우가 없는 맵의 가로 떨림은 점프를 없애지 않는다 — R54 T2)
    if (stick.dir || stick.v) {
      stick.moved = true;
      if (stick.hold) { pointersDown.delete(stick.hold); stick.hold = null; game.held = holding(); }
    }
    game.steer = stick.dir || steerNow();
    vertNow(game);
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (!game) return;
    const box = canvas.getBoundingClientRect();
    if (game.mine >= 0 && e.pointerType !== 'mouse' && stick.id === null && e.clientX < box.left + box.width / 2) {
      stick.id = e.pointerId; stick.cx = e.clientX; stick.cy = e.clientY; stick.dir = 0; stick.v = 0; stick.moved = false; stick.hold = null;
      clearTimeout(stick.timer);
      stick.timer = setTimeout(() => {
        if (stick.id === null || stick.moved || !game || !racing()) return;
        stick.hold = {}; pointersDown.add(stick.hold); game.held = true;
      }, TAP_MS);
      const base = el('runStick');
      base.style.left = (e.clientX - box.left) + 'px'; base.style.top = (e.clientY - box.top) + 'px';
      el('runStickKnob').style.transform = 'translateX(0)';
      base.classList.add('on');
      e.preventDefault();
      return;
    }
    pointersDown.add(e.pointerId); game.held = true; e.preventDefault();
  });
  const release = (e) => { pointersDown.delete(e.pointerId); if (game) game.held = holding(); };
  window.addEventListener('pointerup', (e) => { if (!stickEnd(e)) release(e); });
  window.addEventListener('pointercancel', (e) => { if (!stickEnd(e)) release(e); });
  window.addEventListener('blur', resetInput);
  // 아이템을 못 쓰는 이유. 쓸 수 있으면 빈 문자열이다.
  // 미끄럼틀 위인가(규칙: 미끄럼틀에서는 아이템을 쓰지 못한다)
  const onSlide = (g, s) => !!g.course.terrain && (window.DashCore.terrainAt(g.course, s) || {}).type === 'slide';
  function itemWhy(g) {
    if (g.mine < 0 || !g.snap) return '';
    const snap = g.snap, p = snap.players[g.mine];
    if (snap.phase === 'finished' && g.over) return '판이 끝났어요';
    if (snap.phase !== 'racing' && snap.phase !== 'finished') return '출발한 뒤에 쓸 수 있어요';
    if (p.state === 'done') return '이미 결승선에 들어왔어요';
    if (!p.item) return '아직 아이템이 없어요';
    if (p.state === 'rocket') return '로켓을 타는 동안은 쓸 수 없어요';
    if (onSlide(g, p.s)) return '미끄럼틀에서는 쓸 수 없어요';
    if (p.stunUntil > snap.time) return '멈칫하는 동안은 쓸 수 없어요 (' + (p.stunUntil - snap.time).toFixed(1) + '초)';
    return '';
  }
  function pressItem() {
    if (window.JuryRunAdvance && window.JuryRunAdvance.active()) { window.JuryRunAdvance.item(); return; }
    if (!game) return;
    const why = itemWhy(game);
    if (why) say(why, game.snap.tick, 2, 2);
    else game.useItem = true;
  }
  el('runItem').addEventListener('click', () => { pressItem(); canvas.focus({ preventScroll: true }); });

  function leave(toLobby) {
    const guest = (!!game && game.guest) || (!!window.JuryRunAdvance && window.JuryRunAdvance.guest());
    stop();
    el('runResult').classList.add('hidden');
    // 참가·관전은 혼자 대기실로 돌아갈 수 없다(방장이 데려간다). 나가면 방에서 나간다.
    if (toLobby && !guest && window.JuryRunLobby.back()) return;
    window.JuryRunHome.home();
  }
  // × 를 실수로 눌러 경기를 잃지 않도록, 경기 중에는 한 번 더 눌러야 나간다(장부 U18·N8). 2.5초 안에 다시 누르면 나간다.
  let exitArmed = 0;
  el('runExit').onclick = () => {
    if (window.JuryRunAdvance && window.JuryRunAdvance.active()) { if (window.JuryRunAdvance.exit()) leave(true); return; }
    const racing = game && game.snap && !game.over;
    if (!racing || performance.now() - exitArmed < 2500) { exitArmed = 0; leave(true); return; }
    exitArmed = performance.now();
    canvas.focus({ preventScroll: true });   // 초점이 × 에 남으면 스페이스(점프)가 × 를 다시 눌러 나가 버린다(장부 U72)
    say('한 번 더 누르면 경기에서 나가요', game.snap.tick, 2.5, 3);
  };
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

  // 결과 카드가 떠 있는 동안 문서에 표시를 단다. 오류 배너 위치 규칙이 :has() 없이 이 표시를 읽는다(R52 뿌리 5). 표시·숨김 자리가 여럿이라 한 곳에서 지켜본다.
  new MutationObserver(() => document.body.classList.toggle('run-result-open', !el('runResult').classList.contains('hidden')))
    .observe(el('runResult'), { attributes: true, attributeFilter: ['class'] });
  window.JuryRunRace = { cam, start, stop, prepare, slim, fatten, get game() { return game; }, get programs() { return renderer ? renderer.info.programs.length : 0; }, get prepFails() { return prepFails; }, get prepared() { return prep ? { seed: prep.seed, count: prep.count, map: prep.map.id, course: !!prep.course, plan: !!prep.plan, track: !!prep.track } : null; } };
  window.JuryRunLobby.onStart = (request) => { start(request); return true; };
  window.JuryRunLobby.onPrepare = (info) => prepare(info.seed, info.count, info.map, info.stages);
  // 홈에 있는 동안 첫 판의 코스를 미리 만들어 둔다. 혼자 달리기는 사람 하나에 봇 일곱이라 늘 여덟 레인이다. 대기실이 이 시드를 이어받는다.
  const firstSeed = (crypto.getRandomValues(new Uint32Array(1))[0]) >>> 0;
  window.JuryRunLobby.seedHint = firstSeed;
  prepare(firstSeed, RULES.lanes, window.DashMaps.pick(firstSeed));   // 대기실의 맵 고르기는 '무작위'로 시작한다(같은 식으로 고른다)
  // 방: 시작 알림을 받으면 각자 경기 화면을 만들고 준비를 알린다. 캐릭터는 대기실에서 받아 둔 것을 쓴다.
  window.JuryRunLobby.onNetStart = (info, net, selfId, model) => {
    const players = info.players.map((p) => { const seat = p.bot ? null : model.find(p.id); return Object.assign({}, p, { character: seat ? seat.character : null }); });
    start({ seed: info.seed, map: info.map, mode: info.mode, self: selfId, players, advance: info.advance === true }, { net, host: selfId === 'host' });
  };
  const kart = () => (window.JuryRunAdvance && window.JuryRunAdvance.active() ? window.JuryRunAdvance : null);   // 카트 모드가 돌고 있으면 방의 신호를 그쪽으로 넘긴다
  window.JuryRunLobby.onGo = () => { if (kart()) { kart().onGo(); return; } if (game) { game.waitGo = false; game.last = performance.now(); } };
  window.JuryRunLobby.onState = (s) => { if (kart()) kart().onState(s); else receive(s); };
  window.JuryRunLobby.onInput = (id, i) => { if (kart()) { kart().onInput(id, i); return; } if (!game || !i || typeof i !== 'object') return; const r = game.remote.get(id) || {};
    // 늦은 입력 인정(계획서 4.7절): 점프 누름·뗌이 바뀌었고 참가자가 본 틱이 적혀 있으면 그 토끼만 그 틱으로 되돌려 다시 계산한다.
    // 되돌릴 수 있는 창(RULES.lateTicks, 0.2초)을 벗어난 틱은 코어가 지금 누른 것으로 처리한다. 생긴 사건·취소(retract)는 다음 틱의 사건과 함께 나간다.
    if (game.race && game.snap && game.snap.phase === 'racing' && (i.jump === true) !== !!r.jump && Number.isInteger(i.t)) game.race.applyLate(id, { tick: i.t, jump: i.jump === true }); game.remote.set(id, { jump: i.jump === true, item: r.item === true || i.item === true, x: i.x === -1 || i.x === 1 ? i.x : 0, up: i.up === true, down: i.down === true }); };
  window.JuryRunLobby.onLeave = (id) => { if (kart()) { kart().onLeave(id); return; } if (game) game.remote.set(id, { jump: false, item: false }); };
  window.JuryRunLobby.onNetBack = () => { stop(); el('runResult').classList.add('hidden'); };
})();

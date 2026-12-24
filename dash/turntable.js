"use strict";
// 캐릭터 돌려 보기. 캔버스 하나에 캐릭터 하나를 세우고, 끌어서 360도 돌려 본다.
// 대기실(작업 순서 12단계)이 쓴다. 지금은 dev/lobby-character.html 이 쓴다.
// 하나가 WebGL 그리기 문맥 하나를 쓴다. 브라우저가 둘 수 있는 문맥 수가 적으므로(휴대폰은 더 적다) 참가자 카드 여덟 장에
// 하나씩 붙이지 말고, 고른 카드(또는 내 캐릭터) 하나에만 붙이고 나머지 카드는 그림으로 보인다. 다 쓰면 dispose() 를 부른다.
// 캐릭터만 바꿀 때는 dispose 하지 말고 set() 을 쓴다. dispose 한 캔버스는 그리기 문맥을 잃으므로 다시 쓰지 않는다(새 캔버스를 만든다).
// 브라우저에서는 전역 DashTurntable, Node에서는 module.exports(계산 부분만 검사한다).
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.DashTurntable = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {

  const TAU = Math.PI * 2;
  const LIMITS = Object.freeze({
    pitchMin: -0.15, pitchMax: 0.9,     // 위아래로 기울이는 범위(라디안). 좌우는 제한이 없다
    zoomMin: 0.7, zoomMax: 1.6,
    dragYaw: 0.012, dragPitch: 0.006,   // 1픽셀을 끌 때 도는 각도
    keyStep: Math.PI / 12,              // 화살표 한 번에 15도
    idleSpin: 0.5,                      // 가만히 두면 도는 빠르기(라디안/초)
    tourSpin: 0.65,                     // 꾸미기 화면에서 옷을 돌려 보며 살피는 빠르기(라디안/초). 12초 안에 한 바퀴 넘게 돈다
    swayRange: 1.0,                     // sway 로 오가는 범위(앞모습에서 좌우로 라디안). 얼굴이 계속 보이게 약 57도
    idleAfter: 2.5,                     // 마지막 조작 뒤 이만큼 지나면 다시 돈다(초)
    friction: 4                         // 놓았을 때 도는 힘이 줄어드는 빠르기(1/초)
  });

  // 각도를 0 이상 2π 미만으로 접는다.
  const wrap = a => ((a % TAU) + TAU) % TAU;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // 지금 보이는 쪽을 말로. yaw 0 이 앞모습이다.
  function facing(yaw) {
    const names = ["앞모습", "앞 오른쪽", "오른쪽 옆", "뒤 오른쪽", "뒷모습", "뒤 왼쪽", "왼쪽 옆", "앞 왼쪽"];
    return names[Math.round(wrap(yaw) / (TAU / 8)) % 8];
  }

  function initial() {
    return { yaw: 0, pitch: 0.25, zoom: 1, spin: 0, idle: LIMITS.idleAfter, dragging: false };
  }

  // 끈 만큼 돌린다. 오른쪽으로 끌면 캐릭터의 앞면이 오른쪽으로 따라온다(손으로 잡고 돌리는 느낌).
  function drag(state, dx, dy, dt) {
    const turn = dx * LIMITS.dragYaw;
    state.yaw = wrap(state.yaw + turn);
    state.pitch = clamp(state.pitch + dy * LIMITS.dragPitch, LIMITS.pitchMin, LIMITS.pitchMax);
    // 놓았을 때 이어서 돌 빠르기. 한 프레임에 끈 양으로 잰다.
    if (dt > 0) state.spin = clamp(turn / dt, -12, 12);
    state.idle = 0;
    return state;
  }

  function nudge(state, steps) {
    state.yaw = wrap(state.yaw + steps * LIMITS.keyStep);
    state.spin = 0;
    state.idle = 0;
    return state;
  }

  function zoom(state, factor) {
    state.zoom = clamp(state.zoom * factor, LIMITS.zoomMin, LIMITS.zoomMax);
    state.idle = 0;
    return state;
  }

  // 처음 방향으로. 끌고 있는 중이면 잡은 상태는 그대로 둔다.
  function reset(state) {
    return Object.assign(state, initial(), { idle: 0, dragging: state.dragging });
  }

  // 시간을 dt 만큼 보낸다. 잡고 있지 않으면 관성으로 돌다가 멈추고, 한동안 조작이 없으면 천천히 돈다.
  // autoSpin 이 false 면(움직임 줄이기 설정) 스스로 돌지 않는다. "sway" 는 앞모습 기준 좌우로만, "tour" 는 바로 시작해 조금 빠르게 돈다.
  function advance(state, dt, autoSpin) {
    if (state.dragging) return state;
    state.idle += dt;
    if (Math.abs(state.spin) > 0.01) {
      state.yaw = wrap(state.yaw + state.spin * dt);
      state.spin *= Math.exp(-LIMITS.friction * dt);
    } else {
      state.spin = 0;
      // 멈춰 있다가 갑자기 돌지 않게 1초에 걸쳐 빨라진다.
      if (autoSpin === "sway" && state.idle >= LIMITS.idleAfter) {
        // 앞모습 기준으로 좌우 SWAY_RANGE 안에서만 오간다. 끝에 닿으면 방향을 바꾸고, 멀리 돌려 둔 채 놓으면 앞쪽으로 돌아온다.
        const off = wrap(state.yaw + Math.PI) - Math.PI;
        if (off > LIMITS.swayRange) state.dir = -1; else if (off < -LIMITS.swayRange) state.dir = 1;
        else if (!state.dir) state.dir = 1;
        state.yaw = wrap(state.yaw + state.dir * LIMITS.idleSpin * Math.min(1, state.idle - LIMITS.idleAfter) * dt);
      } else if (autoSpin && state.idle >= LIMITS.idleAfter) state.yaw = wrap(state.yaw + (autoSpin === "tour" ? LIMITS.tourSpin : LIMITS.idleSpin) * Math.min(1, state.idle - LIMITS.idleAfter) * dt);
    }
    return state;
  }

  // 화면에 붙인다. options: { height(캐릭터 키, m. 기본 1.1), floor(받침 색), autoSpin(기본 true), sway(true 면 한 바퀴 돌지 않고 앞모습 기준 좌우로만 흔들린다), label(읽어 줄 이름) }
  function create(THREE, canvas, options) {
    const o = options || {};
    const state = initial();
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, (typeof window !== "undefined" && window.devicePixelRatio) || 1));
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    scene.add(new THREE.HemisphereLight("#ffffff", "#ffd9e8", 1.9));
    const sun = new THREE.DirectionalLight("#fff4e0", 1.4);
    sun.position.set(2, 5, 4);
    scene.add(sun);

    const height = o.height || 1.1;
    const pivot = new THREE.Group();          // 캐릭터가 도는 축
    scene.add(pivot);
    const floor = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.68, 0.08, 40), new THREE.MeshLambertMaterial({ color: o.floor || "#ffffff" }));
    floor.position.y = -0.04;
    scene.add(floor);
    // 받침의 앞쪽 표시. 캐릭터와 함께 돌아서, 지금 어느 쪽이 앞인지 알려 준다
    const front = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 0.1), new THREE.MeshBasicMaterial({ color: "#2b2340" }));
    front.position.set(0, 0.01, -0.55);
    pivot.add(front);

    let current = null;
    // 움직임 줄이기 설정이면 스스로 돌지 않는다. 설정이 바뀌면 바로 따른다.
    const motion = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    let autoSpin = o.autoSpin !== false && !(motion && motion.matches);
    const onMotion = () => { autoSpin = o.autoSpin !== false && !motion.matches; };
    if (motion && motion.addEventListener) motion.addEventListener("change", onMotion);

    function resize() {
      const w = canvas.clientWidth || 300, h = canvas.clientHeight || 300;
      // three.js 의 setSize 는 내림으로 크기를 정한다. 같은 식으로 비교해야 매 프레임 버퍼를 다시 잡지 않는다.
      if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      }
    }

    function draw() {
      resize();
      // 캐릭터의 앞면은 −Z 다. yaw 0 일 때 앞모습이 보이게 반 바퀴 돌려 둔다
      pivot.rotation.y = Math.PI + state.yaw;
      // 세로 시야각이 고정이라 캔버스가 좁아지면(종횡비 0.6 미만, 폰 320 폭 히어로 0.45) 가로 시야가 줄어 팔과 받침이 가장자리에서 잘린다(R39 H).
      // 0.6 은 팔이 여백을 두고 들어오는 390 폭 히어로의 종횡비다. 그보다 좁을 때만 그 비율만큼 물러난다(넓은 화면은 그대로).
      const fit = Math.max(1, 0.6 / camera.aspect);
      const dist = 3.6 * state.zoom * fit * (height / 1.1), cp = Math.cos(state.pitch);
      camera.position.set(0, height * 0.52 + Math.sin(state.pitch) * dist, cp * dist);
      camera.lookAt(0, height * 0.5, 0);
      renderer.render(scene, camera);
    }

    // 조작
    let last = null, lastAt = 0;
    const pointers = new Map();
    let pinch = 0, pinched = false, pitchAtDown = 0;
    let sway = !!o.sway, tour = false;   // 화면마다 바꿀 수 있다(홈은 앞모습 기준 좌우로만, 꾸미기는 한 바퀴)
    const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()) / 1000;
    const onDown = e => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) { state.dragging = true; state.spin = 0; pitchAtDown = state.pitch; last = { x: e.clientX, y: e.clientY }; lastAt = now(); }
      else if (pointers.size === 2) {
        // 두 손가락은 당기기다. 끌던 힘을 지워서 손을 뗀 뒤 혼자 돌지 않게 한다.
        const p = Array.from(pointers.values());
        pinch = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
        state.spin = 0;
        pinched = true;
      }
      canvas.setPointerCapture(e.pointerId);
    };
    const onMove = e => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const p = Array.from(pointers.values()), d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
        if (pinch > 0 && d > 0) zoom(state, pinch / d);
        pinch = d;
        state.spin = 0;
        return;
      }
      const t = now();
      drag(state, e.clientX - last.x, e.clientY - last.y, t - lastAt);
      last = { x: e.clientX, y: e.clientY };
      lastAt = t;
    };
    const onUp = e => {
      pointers.delete(e.pointerId);
      if (pointers.size === 0) {
        // 멈춘 채로 놓거나 당기기를 했으면 관성을 주지 않는다
        if (pinched || now() - lastAt > 0.08) state.spin = 0;
        pinched = false;
        state.dragging = false;
      } else if (pointers.size === 1) { last = Array.from(pointers.values())[0]; lastAt = now(); }
    };
    const onWheel = e => { e.preventDefault(); zoom(state, e.deltaY > 0 ? 1.08 : 0.925); };
    const onKey = e => {
      if (e.key === "ArrowLeft") nudge(state, -1);
      else if (e.key === "ArrowRight") nudge(state, 1);
      else if (e.key === "ArrowUp") { state.pitch = clamp(state.pitch + 0.1, LIMITS.pitchMin, LIMITS.pitchMax); state.idle = 0; }
      else if (e.key === "ArrowDown") { state.pitch = clamp(state.pitch - 0.1, LIMITS.pitchMin, LIMITS.pitchMax); state.idle = 0; }
      else if (e.key === "Home") reset(state);
      else return;
      e.preventDefault();
      describe(true);  // 키나 버튼으로 돌렸을 때만 방향을 알린다(끌거나 스스로 도는 동안에는 알리지 않는다)
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    // 세로로 쓸어 브라우저가 스크롤로 가져가면(pointercancel) 그 사이 기울어진 각도를 손가락을 댄 때로 되돌린다.
    const onCancel = e => {
      if (pointers.size === 1 && pointers.has(e.pointerId) && !pinched) state.pitch = pitchAtDown;
      onUp(e);
    };
    canvas.addEventListener("pointercancel", onCancel);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("keydown", onKey);
    canvas.tabIndex = 0;
    // 화살표 키를 직접 받으므로 application 이다(img 면 화면 읽기 프로그램이 키를 넘겨주지 않을 수 있다).
    canvas.setAttribute("role", "application");
    canvas.setAttribute("aria-roledescription", "돌려 보는 캐릭터");
    // 방향이 바뀐 것을 화면 읽기 프로그램이 읽게, 보이지 않는 알림 칸에도 적는다(초점이 있는 요소의 이름만 바꾸면 다시 읽지 않는 경우가 많다).
    let live = null;
    if (typeof document !== "undefined" && canvas.parentNode) {
      live = document.createElement("span");
      live.setAttribute("aria-live", "polite");
      live.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
      canvas.parentNode.insertBefore(live, canvas.nextSibling);
    }
    const describe = announce => {
      canvas.setAttribute("aria-label", (o.label || "캐릭터") + ", " + facing(state.yaw) + ". 끌거나 좌우 화살표로 돌려 본다. Home 은 처음 방향.");
      if (announce && live) live.textContent = facing(state.yaw);
    };
    describe(false);
    canvas.style.touchAction = "pan-y";   // 세로로 쓸면 페이지가 스크롤된다(캔버스가 화면을 덮어도 아래 버튼에 닿게). 좌우로 끌어 돌리는 것과 마우스는 그대로.
    canvas.style.cursor = "grab";

    let running = true, raf = 0, before = now();
    function frame() {
      if (!running) return;
      // 화면에서 숨은 캔버스(display:none 의 안쪽)는 그리지 않는다. 경기 화면이 열린 동안에도 꾸미기 화면의 장면이
      // 몰래 초당 수백 번 그려지고(경기 화면의 약 15%), 크기를 못 읽어 300 폭 대체값으로 큰 버퍼를 잡던 것을 막는다.
      // 다시 보이면 이어서 그린다(시간만 건너뛴다).
      if (!canvas.getClientRects().length) { before = now(); raf = requestAnimationFrame(frame); return; }
      const t = now(), dt = Math.min(0.1, t - before);
      before = t;
      advance(state, dt, autoSpin && sway ? "sway" : autoSpin && tour ? "tour" : autoSpin);
      if (api.onFrame) api.onFrame(t, dt);
      draw();
      raf = requestAnimationFrame(frame);
    }

    const api = {
      state,
      onFrame: null,                 // (시각, 지난 시간) 마다 불린다. 자세를 바꿀 때 쓴다
      // 세울 캐릭터(three.js 물체)를 바꾼다. 앞에 세웠던 것은 떼어 내기만 하고 버리지는 않는다(만든 쪽이 버린다)
      set(object) {
        if (current) pivot.remove(current);
        current = object || null;
        if (current) pivot.add(current);
      },
      setFloor(color) { floor.material.color.set(color); },
      reset() { reset(state); describe(true); },
      // 홈 히어로는 앞모습 기준 좌우로만 흔들고(true), 꾸미기 화면은 한 바퀴 돈다(false)
      setSway(on) { sway = !!on; },
      // 꾸미기 화면: 들어오자마자 한 바퀴씩 돌며 옷을 보여 준다(조작하면 평소처럼 잠시 멈췄다가 다시 돈다). reset() 뒤에 부른다
      setTour(on) { tour = !!on; if (tour) state.idle = LIMITS.idleAfter; },
      // 정한 방향을 보게 한다(0 이 앞모습, π 가 뒷모습). 버튼으로 돌릴 때 쓴다
      face(yaw) { state.yaw = wrap(yaw); state.spin = 0; state.idle = 0; describe(true); },
      draw,
      dispose() {
        running = false;
        cancelAnimationFrame(raf);
        canvas.removeEventListener("pointerdown", onDown);
        canvas.removeEventListener("pointermove", onMove);
        canvas.removeEventListener("pointerup", onUp);
        canvas.removeEventListener("pointercancel", onCancel);
        canvas.removeEventListener("wheel", onWheel);
        canvas.removeEventListener("keydown", onKey);
        if (motion && motion.removeEventListener) motion.removeEventListener("change", onMotion);
        if (current) pivot.remove(current);
        if (live && live.parentNode) live.parentNode.removeChild(live);
        floor.geometry.dispose(); floor.material.dispose();
        front.geometry.dispose(); front.material.dispose();
        renderer.dispose();
        // 그리기 문맥을 바로 돌려준다. 브라우저가 한 번에 둘 수 있는 문맥 수가 적다(휴대폰은 더 적다).
        renderer.forceContextLoss();
      }
    };
    raf = requestAnimationFrame(frame);
    return api;
  }

  return Object.freeze({ LIMITS, wrap, facing, initial, drag, nudge, zoom, reset, advance, create });
});

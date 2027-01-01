"use strict";
// Jury Run! 연출 카메라 장치(작업 순서 13단계 준비, 계획서 4.13절). 2026-12-25 초기 구현.
//
// 하는 일: 자기 토끼의 상태를 보고, 조작이 잠시 필요 없는 순간에 그 프레임의 카메라를 평소 자리에서 옮긴다.
//   입력  평소 카메라(자리·보는 곳·시야각)와 자기 토끼의 스냅숏
//   출력  그 프레임의 카메라(자리·보는 곳·시야각·기울임)와 화면 효과 세기
// 지키는 것(4.13절 원칙):
//   1. 개인의 영역. 자기 화면에서만 돈다. 네트워크로 보내는 것이 없고 규칙 코어도 모른다.
//   2. 경기를 바꾸지 않는다. 스냅숏을 읽기만 한다. 시간도 방해 시간도 건드리지 않는다.
//   3. 입력이 다시 먹히기 RETURN 초 전에 평소 카메라로 완전히 돌아와 있다.
//   4. 끌 수 있다(off). 움직임 줄이기면 컷과 흔들기를 내지 않는다.
//
// 지금 상태(2026-12-26): game/race.js 가 카메라 자리 계산 바로 뒤에서 update() 를 한 번 부른다(호출 한 곳). index.html 이 싣는다.
//   남은 일은 계획서 "12·13단계 선행 준비" 절에 적었다. 요약:
//   - 원인별 고유 동작(토끼 애니메이션·효과물)은 아직 없다. 여기에는 카메라 컷만 있다. kind 값으로 원인을 넘겨받을 자리만 만들어 뒀다.
//   - 수치(RETURN, CLOSE_EVERY, 컷마다의 자리)는 제안값이다. 사람이 해 보고 정한다.
//   - 방 경기에서 참가자 쪽은 확정된 상태에서만 켜야 한다(예측을 넣은 뒤의 일).
// 브라우저에서는 전역 DashDirector, Node 에서는 module.exports. three.js 를 쓰지 않는다(숫자만 다룬다).
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.DashDirector = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {

  const RETURN = 0.3;        // 입력이 풀리기 이만큼 전에 평소 카메라로 돌아와 있다(초)
  const IN = 0.2, OUT = 0.2; // 들어가기·나오기에 쓰는 시간(초)
  const CLOSE_MIN = 1.0;     // 막히는 시간이 이 이상이면 클로즈업(카메라가 자리를 옮긴다)
  const PUSH_MIN = 0.6;      // 이 이상이면 짧은 클로즈업(자리를 옮기지 않고 당겨 들어간다). 미만이면 흔들기만
  const CLOSE_EVERY = 6;     // 클로즈업은 한 사람에게 이 시간(초)에 한 번까지. 그 안에 또 당하면 흔들기로 낮춘다
  const BUSY_AHEAD = 1.0;    // 입력이 풀린 뒤 이 시간(초) 안에 눌러야 하는 장애물이 있으면 클로즈업을 흔들기로 낮춘다

  const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
  const ease = x => { x = clamp01(x); return x * x * (3 - 2 * x); };
  const lerp = (a, b, k) => a + (b - a) * k;

  // 컷 목록. 컷 하나: 토끼 기준의 카메라 자리와 보는 곳, 시야각. 두 이벤트가 같은 컷을 쓰지 않는다.
  //   at(u, flip)  u 는 컷 안에서의 진행(0~1), flip 은 좌우 변주(-1 | 1). 돌려주는 값은 토끼로부터의 상대 자리:
  //                side(옆, +가 오른쪽) · up(높이) · back(뒤, 음수면 토끼 앞) · lookUp(보는 높이) · fov
  // grade: "close"(자리를 옮긴다) | "push"(평소 자리에서 토끼 쪽으로 당긴다) | "shake"(자리 그대로, 효과만)
  const SHOTS = {
    // 구덩이 추락: 앞쪽 위에서 내려다본다. 떨어지는 토끼의 얼굴과 구덩이가 함께 보인다
    fall:    { at: (u, f) => ({ side: f * lerp(2.2, 1.4, u), up: lerp(3.6, 4.4, u), back: lerp(-2.6, -3.4, u), lookUp: 0.2, fov: 50 }) },
    // 당근 로켓: 옆으로 물러나 올려다보며 반 바퀴 돈다. 배경(맵)이 넓게 보인다
    rocket:  { at: (u, f) => { const a = lerp(0.5, 1.9, u); return { side: f * Math.sin(a) * 6.5, up: lerp(1.2, 2.6, u), back: Math.cos(a) * 6.5, lookUp: 1.4, fov: 68 }; } },
    // 주사위 6 비행: 로켓보다 짧다. 뒤 아래에서 올려다본다
    flight:  { at: (u, f) => ({ side: f * lerp(1.6, 2.4, u), up: lerp(0.7, 0.5, u), back: lerp(4.2, 3.4, u), lookUp: 1.8, fov: 66 }) },
    // 넘어짐: 평소 자리에서 토끼 쪽으로 당겨 들어갔다 나온다
    stumble: { push: 0.42, fov: -6 },
    // 미끄러짐·스턴: 자리 그대로. 화면 효과만 낸다(아래 fx)
    slip:    { roll: 0.07, wobble: 5 },
    stun:    { shake: 0.09, pop: 5 },
    // 출발 전: 자기 토끼를 앞에서 비추다가 뒤로 돌아 평소 자리로 간다
    //   옆을 지날 때는 이웃 토끼들의 머리 위로 넘어간다(같은 줄에 서 있어서 낮게 돌면 몸을 뚫고 지나간다)
    intro:   { at: (u, f) => { const a = lerp(2.6, 0.5, u); return { side: f * Math.sin(a) * 4.2, up: 1.3 + 2.1 * Math.sin(a), back: Math.cos(a) * 4.2, lookUp: 1.0, fov: 52 }; } },
    // 도착 뒤: 앞으로 돌아가 얼굴을 본다. 끝까지 머문다
    //   옆을 지날 때는 이웃 토끼들의 머리 위로 넘어가고(출발 컷과 같다), 자기 레인의 거의 정면에서 끝난다
    //   (옆 레인 앞에서 끝나면 나란히 들어온 이웃 토끼가 카메라 바로 앞에 서서 화면을 가린다. 2027-01-01 화면 확인)
    finish:  { at: (u, f) => { const a = lerp(0.4, 3.0, u); return { side: f * Math.sin(a) * 3.8, up: 1.4 + 1.9 * Math.sin(a), back: Math.cos(a) * 3.8, lookUp: 0.9, fov: 48 }; } },
    // 유성 구덩이 추락(원인 meteor): 옆에서 낮게 본다. 구덩이의 불빛이 보인다
    crater:  { at: (u, f) => ({ side: f * lerp(3.4, 2.8, u), up: lerp(0.9, 1.3, u), back: lerp(-0.6, -1.2, u), lookUp: 0.1, fov: 54 }) },
    // 긴 체공(me.fly): 평소 자리에서 뒤·위로 물러나 착지점이 보이게 한다. 스키점프 비행은 멀리, 푸딩 큰 도약은 조금
    ski:     { back: 3.2, up: 1.6, fov: 7 },
    pudding: { back: 1.8, up: 1.0, fov: 4 },
    // 사다리(me.zone): 조금 낮게 다가가 올려다본다. 오르는 높이가 보인다
    //   (처음 값 -1.4·-0.8·1.5 는 너무 낮아 토끼 다리가 화면 아래로 잘렸다. 2027-01-01 화면 확인)
    ladder:  { back: -0.6, up: -0.3, lookUp: 0.9, fov: -3 }
  };
  // 원인별 변주(계획서 4.13절 "이벤트별 고유 연출"의 카메라 칸). me.cause 로 고른다. 원인을 모르면 위의 기본값을 쓴다.
  // 넘어짐은 0.8초 이하라 카메라로는 크게 가를 수 없다. 당기는 세기·높이(up)·옆(side)·출렁임(bob)·시야각 튀기(pop)·옆 밀림(shove)만 조금씩 다르다.
  const TRIP = {
    hurdle:  { push: 0.42, fov: -6, up: -0.5 },              // 울타리: 낮게
    wall:    { push: 0.36, fov: -4, pop: 7 },                // 벽: 부딪는 순간 시야각이 튄다
    arch:    { push: 0.40, fov: -6, up: 1.3 },               // 가로대에 머리: 위에서
    tunnel:  { push: 0.44, fov: -8, up: 0.9 },               // 터널 천장: 위에서, 더 깊이
    ring:    { push: 0.40, fov: -5, side: 1.0 },             // 고리: 옆으로 조금
    window:  { push: 0.40, fov: -7, side: -1.0 },            // 도너츠: 반대쪽 옆
    spinner: { push: 0.38, fov: -5, bob: 0.35 },             // 솟는 말뚝: 위아래로 한 번 출렁
    ram:     { push: 0.34, fov: -3, side: 0.7, shove: 0.12 },// 불량 토끼: 옆으로 밀리는 흔들림
    gate:    { push: 0.38, fov: -5, side: 1.5 }              // 줄기둥: 옆으로 크게(빈 자리가 보인다)
  };
  // 스턴은 0.22~0.45초라 카메라는 제자리다. 흔들림의 모양만 다르다. flash 는 화면이 잠깐 밝아지는 세기(fx.flash 로 낸다).
  const STUN = {
    battery: { shake: 0.05, wobble: 26, pop: 2, flash: 0.3 },// 건전지: 잘게 떨림 + 번쩍
    dice1:   { squash: 0.3 },                                // 주사위 1: 위에서 눌리는 흔들림 한 번
    bomb:    { shake: 0.07, wobble: 9, pop: 11, flash: 0.6 },// 폭탄: 시야각이 크게 튀고 흰 번쩍
    coconut: { lurch: 0.55 }                                 // 코코넛: 앞으로 쏠린다
  };
  const LAND = 0.12;         // 긴 체공 컷은 내려앉기 이만큼 전에 평소 카메라로 돌아와 있다(초)

  // 장치 하나를 만든다. 경기 하나에 하나.
  //   opt.rules   DashCore.RULES(추락 시간을 순위로 계산하는 데 쓴다)
  //   opt.hz      틱 수(기본 60)
  //   opt.off     true 면 아무것도 하지 않는다("연출 끄기" 설정)
  //   opt.reduce  true 면 컷과 흔들기를 내지 않는다(움직임 줄이기). 상태이상의 가장자리 효과만 약하게 남긴다
  //   opt.seed    좌우 변주에 쓰는 화면 전용 난수의 씨앗(규칙 난수와 섞지 않는다)
  function create(opt) {
    const rules = opt.rules, hz = opt.hz || 60;
    let seed = (opt.seed || 1) >>> 0;
    const flipNext = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed & 0x10000 ? 1 : -1; };

    let prev = null;          // 직전 프레임의 상태 이름
    let cut = null;           // 도는 중인 컷 { kind, grade, t0, t1(평소 카메라로 돌아와 있어야 하는 시각), flip, hold }
    let lastClose = -1e9;     // 마지막 클로즈업이 시작된 시각
    let air = null;           // 도는 중인 긴 체공 컷 { kind, t0 }
    const out = { pos: [0, 0, 0], look: [0, 0, 0], fov: 60, roll: 0, kind: null, grade: null, weight: 0, fx: { shake: 0, roll: 0, sway: 0, fade: 0, tilt: 0, flash: 0 } };

    // 이 상태가 풀리는 시각(초). 스냅숏에 끝나는 시각이 있으면 그것을, 없으면(추락) 규칙의 식으로 계산한다.
    function releaseAt(me, at) {
      if (me.state === "rocket") return me.rocketUntil > at ? me.rocketUntil : at;
      if (me.state === "stumble") return me.stumbleUntil > at ? me.stumbleUntil : (me.stunUntil > at ? me.stunUntil : at);   // 코코넛 스턴은 자세만 넘어짐이고 끝은 스턴 시각이다
      if (me.state === "stun") return me.stunUntil > at ? me.stunUntil : at;
      if (me.state === "slip") return me.slipUntil > at ? me.slipUntil : at;
      if (me.state === "fall") {
        // core/dash.js 의 순위별 추락 시간과 같은 식이다(뒤 순위일수록 짧다. 꼴찌는 0.1초라 컷이 나오지 않는다). 코어의 식이 바뀌면 여기도 바꾼다.
        const n = me.count || 1, i = Math.max(0, Math.min(n - 1, me.rank || 0));
        const ticks = rules.fallTicks - (n > 1 ? Math.round(rules.fallRankRelief * i / (n - 1)) : 0);
        return at + ticks / hz;
      }
      return at;
    }

    function begin(me, at) {
      const kind = me.state === "rocket" ? (me.cause === "dice" ? "flight" : "rocket") : me.state === "fall" && me.cause === "meteor" ? "crater" : me.state;
      if (!SHOTS[kind]) return;
      const free = releaseAt(me, at), room = free - at;
      let grade = room >= CLOSE_MIN && SHOTS[kind].at ? "close" : room >= PUSH_MIN && (SHOTS[kind].at || SHOTS[kind].push) ? "push" : "shake";
      // 낮추기: 빈도 상한, 풀리자마자 눌러야 하는 장애물
      if (grade !== "shake" && (at - lastClose < CLOSE_EVERY || (me.nextIn !== undefined && me.nextIn !== null && me.nextIn < BUSY_AHEAD && kind !== "rocket" && kind !== "flight"))) grade = "shake";
      if (opt.reduce) return;
      if (grade !== "shake") lastClose = at;
      cut = { kind, grade, t0: at, t1: Math.max(at, free - RETURN), flip: flipNext(), hold: false, cause: me.cause || null };
    }

    // 프레임마다 한 번 부른다.
    //   base  평소 카메라 { pos: [x, y, z], look: [x, y, z], fov }(화면 좌표. z 는 -s)
    //   me    자기 토끼 { state, x, y, s(화면에서의 자리. 보간된 값), rank(0 이 선두), count(달리는 수),
    //                    rocketUntil, stumbleUntil, stunUntil, slipUntil, drunkUntil, tiredUntil, confuseUntil(스냅숏 그대로, 초),
    //                    cause(선택: 원인. "dice" 면 주사위 6 비행. 그 밖에는 걸린 장애물의 종류(hurdle·wall·arch·tunnel·ring·window·spinner·gate),
    //                          방해물(ram·meteor), 맞은 아이템(battery·bomb·coconut), dice1. TRIP·STUN 표에서 변주를 고른다),
    //                    fly(선택: 긴 체공 { kind: "ski" | "pudding", landIn: 내려앉기까지 남은 초 }),
    //                    zone(선택: 지금 있는 지형 종류), zoneU(선택: 그 구간 안에서의 진행 0~1),
    //                    nextIn(선택: 입력이 풀린 뒤 다음 장애물까지의 여유, 초. 당한 동안은 거의 서 있으므로 지금 자리에서 기본 속도로 잰 거리를 넘긴다) }
    //   at    경기 시각(초, 보간된 값)
    //   phase "countdown" | "racing" | "finished", countdown(남은 초)
    // 돌려주는 객체는 다음 호출 때 다시 쓴다(새로 만들지 않는다).
    function update(base, me, at, phase, countdown) {
      const fx = out.fx;
      fx.shake = fx.roll = fx.sway = fx.fade = fx.tilt = fx.flash = 0;
      out.pos[0] = base.pos[0]; out.pos[1] = base.pos[1]; out.pos[2] = base.pos[2];
      out.look[0] = base.look[0]; out.look[1] = base.look[1]; out.look[2] = base.look[2];
      out.fov = base.fov; out.roll = 0; out.kind = null; out.grade = null; out.weight = 0;
      if (opt.off || !me) return out;

      // 입력이 필요한 상태이상: 컷을 쓰지 않는다. 가장자리 효과의 세기만 낸다(그리는 것은 화면 쪽 일이다)
      const soft = opt.reduce ? 0.4 : 1;
      if (me.drunkUntil > at) fx.sway = soft * ease((me.drunkUntil - at) / 0.4);
      if (me.tiredUntil > at) fx.fade = soft * ease((me.tiredUntil - at) / 0.4);
      if (me.confuseUntil > at) fx.tilt = soft * ease((me.confuseUntil - at) / 0.4);

      // 컷을 시작한다. 카메라가 자리를 옮긴 컷(클로즈업·당기기)이 도는 중에는 또 당해도 갈아타지 않는다(컷이 연달아 튀면 길을 볼 틈이 없다)
      const state = phase === "countdown" ? "intro" : me.state === "done" ? "finish" : me.state;
      if (state !== prev) {
        // 출발 컷은 경기 시각이 아니라 남은 카운트다운으로 잰다(카운트다운 동안 경기 시각은 0 에 멈춰 있다)
        // 출발·도착 컷은 길 안쪽으로 돈다(바깥으로 돌면 출발 문·결승 문의 기둥이 토끼를 가린다). 가운데 레인은 좌우를 번갈아 쓴다
        if (state === "intro" && !opt.reduce) cut = { kind: "intro", grade: "close", t0: at, t1: at, flip: me.x > 0.5 ? -1 : me.x < -0.5 ? 1 : flipNext(), hold: false, total: Math.max(RETURN + OUT, countdown || 0) };
        else if (state === "finish" && !opt.reduce) cut = { kind: "finish", grade: "close", t0: at, t1: at + 1.6, flip: me.x > 0.5 ? -1 : me.x < -0.5 ? 1 : flipNext(), hold: true };
        // 흔들기 등급은 카메라가 평소 자리에 있으므로 새 컷으로 갈아타도 화면이 튀지 않는다(넘어진 직후에 로켓을 쓰면 로켓 컷이 나와야 한다)
        else if (!cut || at >= cut.t1 || cut.grade === "shake") { cut = null; if (state !== "run" && state !== "air") begin(me, at); }
        prev = state;
      }
      // 컷이 없을 때만: 긴 체공과 사다리. 조작이 필요 없는 구간이다(체공 중에는 누를 것이 없고, 사다리 안팎에는 장애물이 없다).
      if (!me.fly) air = null;
      if (!cut && !opt.reduce && me.fly && SHOTS[me.fly.kind] && me.state === "air") {
        if (!air || air.kind !== me.fly.kind) air = { kind: me.fly.kind, t0: at };
        const p = SHOTS[air.kind], w = Math.min(ease((at - air.t0) / 0.25), ease((me.fly.landIn - LAND) / 0.25));
        out.pos[1] += p.up * w; out.pos[2] += p.back * w; out.fov = base.fov + p.fov * w;
        out.kind = air.kind; out.grade = "back"; out.weight = w;
        return out;
      }
      if (!cut && !opt.reduce && me.zone === "ladder" && me.state === "run") {
        const p = SHOTS.ladder, w = ease(Math.min(me.zoneU || 0, 1 - (me.zoneU || 0)) * 5);
        out.pos[1] += p.up * w; out.pos[2] += p.back * w; out.look[1] += p.lookUp * w; out.fov = base.fov + p.fov * w;
        out.kind = "ladder"; out.grade = "zone"; out.weight = w;
        return out;
      }
      if (!cut) return out;
      if (cut.kind === "intro" ? phase !== "countdown" || countdown <= RETURN : !cut.hold && at >= cut.t1) { cut = null; return out; }

      const shot = SHOTS[cut.kind], span = Math.max(1e-6, cut.t1 - cut.t0), u = cut.kind === "intro" ? clamp01(1 - (countdown - RETURN) / (cut.total - RETURN)) : clamp01((at - cut.t0) / span);
      // 들고 나는 세기. 시간이 모자라면 들어가기·나오기를 같은 비율로 줄인다. 머무는 컷(도착)은 나오지 않는다. 출발 컷은 처음부터 들어가 있다.
      const k = Math.min(1, span / (IN + OUT));
      const w = cut.kind === "intro" ? ease((countdown - RETURN) / OUT) : cut.hold ? ease((at - cut.t0) / 0.6) : Math.min(ease((at - cut.t0) / (IN * k)), ease((cut.t1 - at) / (OUT * k)));
      out.kind = cut.kind; out.grade = cut.grade; out.weight = w;

      if (cut.grade === "close") {
        const p = shot.at(u, cut.flip);
        const px = me.x + p.side, py = Math.max(0, me.y) * 0.6 + p.up, pz = -(me.s - p.back);
        out.pos[0] = lerp(base.pos[0], px, w); out.pos[1] = lerp(base.pos[1], py, w); out.pos[2] = lerp(base.pos[2], pz, w);
        out.look[0] = lerp(base.look[0], me.x, w); out.look[1] = lerp(base.look[1], Math.max(0, me.y) + p.lookUp, w); out.look[2] = lerp(base.look[2], -me.s, w);
        out.fov = lerp(base.fov, p.fov, w);
      } else if (cut.grade === "push") {
        // 자리를 옮기지 않는다: 평소 자리에서 토끼 쪽으로 당기기만 한다. 자리 계산이 있는 컷(추락 등)이 낮춰져 왔으면 넘어짐의 당기기 값을 쓴다
        // 넘어짐은 원인마다 높이·옆·출렁임이 다르다(TRIP). 원인을 모르면 기본값이다.
        const v = (cut.kind === "stumble" && TRIP[cut.cause]) || {};
        const push = v.push || shot.push || SHOTS.stumble.push, k2 = push * w;
        out.pos[0] = lerp(base.pos[0], me.x + cut.flip * (v.side || 0), k2); out.pos[1] = lerp(base.pos[1], Math.max(0, me.y) + 1.2 + (v.up || 0), k2); out.pos[2] = lerp(base.pos[2], -me.s, k2);
        out.fov = base.fov + (v.fov || shot.fov || SHOTS.stumble.fov) * w;
        if (v.bob) out.pos[1] += v.bob * w * Math.sin(2 * Math.PI * u);
        if (v.pop) out.fov += v.pop * w * (1 - u);
        if (v.shove) out.pos[0] += cut.flip * v.shove * w * Math.sin((at - cut.t0) * 2 * Math.PI * 7);
      } else {
        // 흔들기 등급: 카메라는 평소 자리. 이벤트마다 다른 효과 하나씩(미끄러짐은 기울임, 그 밖은 흔들림과 시야각 튀기)
        // 스턴은 원인마다 흔들림의 모양이 다르다(STUN). 코코넛은 자세만 넘어짐이라 넘어짐 컷으로 들어온다.
        const v = (cut.kind === "stun" || cut.kind === "stumble") && STUN[cut.cause] || null;
        const beat = Math.sin((at - cut.t0) * 2 * Math.PI * ((v && v.wobble) || shot.wobble || 9));
        if (cut.kind === "slip") { out.roll = cut.flip * shot.roll * w * beat; fx.roll = w; }
        else if (v && v.squash) { fx.shake = w; out.pos[1] -= v.squash * w * Math.sin(Math.PI * u); }
        else if (v && v.lurch) { fx.shake = w; out.pos[2] -= v.lurch * w * (1 - u); out.look[1] -= 0.4 * w * (1 - u); }
        else { const s = SHOTS.stun, amp = (v && v.shake) || s.shake, pop = v && v.pop !== undefined ? v.pop : s.pop; fx.shake = w; out.pos[0] += amp * w * beat; out.pos[1] += amp * 0.6 * w * Math.cos((at - cut.t0) * 71); out.fov = base.fov + pop * w * (1 - u); }
        if (v && v.flash) fx.flash = v.flash * w * (1 - u);
      }
      return out;
    }

    return { update, reset() { prev = null; cut = null; air = null; lastClose = -1e9; } };
  }

  return { create, SHOTS, TRIP, STUN, LAND, RETURN, IN, OUT, CLOSE_MIN, PUSH_MIN, CLOSE_EVERY, BUSY_AHEAD };
});

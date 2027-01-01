// Jury Run! 규칙 코어.
// 화면·소리·네트워크를 모른다. 시드와 입력만 받아 고정 60Hz로 경기를 진행한다.
// 틱·난수·기록은 base/sim.js(JuryBase), 움직임과 충돌 판정은 base/physics.js(JuryPhysics)를 쓴다.
// 브라우저에서는 그 둘을 먼저 불러온 뒤 전역 DashCore 로, Node에서는 module.exports 로 쓴다.
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const api = factory(node ? require("../base/sim.js") : root.JuryBase, node ? require("../base/physics.js") : root.JuryPhysics);
  if (node) module.exports = api;
  if (root) root.DashCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (Base, Phys) {
  "use strict";

  const { HZ, DT, ticks } = Base.clock(60);
  const { random } = Base;

  // 수치의 근거와 조정 이력은 README "설계 결정"에 적는다. 단위는 미터·초·틱(1/60초).
  const RULES = Object.freeze({
    hz: HZ,
    length: 500,
    limit: 80,
    countdown: 3,
    lanes: 8,
    laneWidth: 1.6,
    bodyLength: 0.6,
    bodyHeight: 1.0,

    baseSpeed: 8.0,
    flowStep: 0.5,
    flowMax: 6,
    maxSpeed: 14.0,
    accel: 6.0,
    minAirSpeed: 7.0,

    gravity: 30,
    jumpSpeed: 10.9,
    tapCutSpeed: 5.5,
    // 짧은 점프: 이륙한 뒤 tapMaxTicks 틱째까지 손을 뗀 것이 보이면 짧은 점프다.
    // 누른 틱에 바로 이륙하므로 "6틱(0.1초)까지 누르면 짧은 점프, 10틱(tapMaxTicks, 0.17초)부터 긴 점프"가 되고, 7~9틱은 꼭대기가 1.04~1.26m 인 중간 점프다.
    // 일찍 떼도 깎는 것은 tapMinTicks 틱째부터다(그래야 아주 짧게 눌러도 같은 높이가 나온다).
    tapMinTicks: 4,
    // 2026-12-16 라운드 7 대응: 7 에서 10 으로 늘렸다. 7틱부터 손을 떼도 높이를 다 깎지 못하는데(이미 꼭대기 아래를 지나 올라가는 중)
    // 6틱(0.953m)과 7틱(1.89m) 사이가 한 번에 0.94m 벌어져, 창틀·고리를 지나는 손 떼기 창이 100ms 뿐이었다(15명 중 대다수가 지적).
    // 10으로 늘리면 7~9틱은 1.04·1.15·1.26m 로 조금씩 높아지고, 10틱부터 긴 점프(1.89m)다. 높이 차 0.63m, 창 150ms.
    tapMaxTicks: 10,
    bufferTicks: 6,
    coyoteTicks: 5,
    trampSpeed: 15,

    // 걸렸을 때의 결과는 장애물마다 다르다: 울타리·말뚝은 넘어짐, 벽은 튕겨 뒤로 밀림, 가로대는 머리를 찧어 멈칫, 구덩이는 추락.
    stumbleSpeed: 4.0,
    // 아이템·방해물에 당하면 그 자리에 멈춰 선다(2026-12-22 사용자: 계속 달리면 방해 효과가 무슨 소용인가). 공중에서는 착지할 때까지 나아가고 내려서서 멈춘다.
    // 스스로 장애물에 걸린 것(넘어짐·머리 찧음·고리)은 전처럼 stumbleSpeed 로 느려진 채 나아간다 — 그것까지 멈추게 하면 어떤 시간 조합에서도
    // 최하위 단계 승률이 6~7%로 내려갔다(1,000판 일곱 안, 2026-12-22. 잘하는 봇의 연달아 걸림만 줄어 실력 차가 벌어진다).
    // 멈추면 같은 시간에 잃는 거리가 약 9/5배라, 당했을 때의 시간은 0.55배로 줄였다(기본 0.4 → 0.22초, 건전지 1.0 → 0.55초, 코코넛 0.8 → 0.45초. 방해물에 걸린 넘어짐도 0.55배).
    // 다시 달릴 때는 stumbleSpeed 까지 haltKick 으로 빨리 붙고 그 뒤는 평소 가속이다(0 에서 평소 가속으로 올리면 그것만으로 4m 넘게 더 잃는다).
    haltSpeed: 0,
    haltKick: 30,
    haltScale: 0.55,              // 방해물에 걸려 멈출 때 넘어짐 시간에 곱하는 값
    hitStunTicks: ticks(0.22),    // 아이템에 당한 기본 스턴(폭탄, 주사위 1). 멈춰 선다
    breakStun: ticks(0.5),        // 고리를 부순 뒤의 스턴
    stumbleTicks: ticks(0.8),
    stumbleRankRelief: ticks(0.7),
    fallTicks: ticks(1.4),
    fallRankRelief: ticks(1.3),
    fallRespawnAhead: 0.5,
    fallSpeed: 6.0,

    headwindFrom: ticks(6.5),
    headwindMinPlayers: 4,
    // 순위별로 흐름 상한을 깎는 단계 수(1위부터). 4.5·3.5·2.5·1.5·0.5 에서 줄였다: 1위가 20% 가까이 느려져 1·2등급 승률이 17.2%로 같아졌다(라운드 4 평가 P3).
    // 2,000판(시드 1~2,000) 실측은 README "라운드 4 대응" 절에 있다.
    headwind: Object.freeze([4.0, 3.0, 2.0, 1.0, 0.5]),
    slipPerMeter: 0.12,
    slipMax: 3.0,
    // 분노: 충돌(장애물에 걸림·어깨싸움)이 rageWindow 안에 rageHits 번 쌓이면 rageTicks 동안 rageBoost 만큼 더 빨라진다. 쌓인 횟수는 발동하면 비운다(사용자 지시, 2026-12-19)
    rageHits: 3,
    rageWindow: ticks(10),
    rageTicks: ticks(4),
    rageBoost: 1.0,

    shieldTicks: ticks(5),
    candyTicks: ticks(2),
    candyBoost: 3.0,
    flossDelay: ticks(0.6),
    flossSlow: 2.0,
    flossFlow: 2,
    flossStagger: ticks(0.25),
    flossImmune: ticks(3),
    padGuard: ticks(1),   // 푸딩을 밟고 뛴 뒤 착지하면 1초 동안 고정 장애물에 걸리지 않는다(사용자 확정 2026-12-25)
    balloonTicks: ticks(3),
    balloonGravity: 8,
    // 2026-12-15: 1.5초·15m/s 로 줄였다가 2.5초·13m/s 로 되돌렸다(라운드 4). 줄였을 때 최하위 승률이 8.0 → 6.9%로 내려가고 판이 짧아져 50~60초 기준이 깨졌다.
    rocketTicks: ticks(2.5),
    rocketSpeed: 13.0,
    rocketHeight: 2.6,
    rocketExtraTicks: ticks(1.0),

    // 순위 묶음(앞·중간·뒤)별 아이템 확률(%). 순서는 itemNames 와 같다.
    // 로켓이 너무 잦다는 지적(2026-12-19)으로 뒤 묶음 로켓을 32 → 28% 로 낮추고 그 4%p 를 방울·풍선·팽이(공격이 아닌 것 위주)에서 맞췄다(사용자 결정). 18% 까지 낮추면 최하위 승률이 9.0 → 5.8% 로 내려갔다(1,000판).
    // 폭탄은 가운데 묶음에만 나오고 그 몫은 방울·사탕에서 뗐다(2026-12-19 실측: 뒤 묶음에 주면 뒤쪽 무리끼리 맞아 최하위 승률이 내려가고,
    // 팽이·솜사탕·바나나에서 떼면 앞 순위를 붙잡는 견제가 줄어 역시 내려간다. README "공격 아이템").
    // 주사위(작업 순서 10단계)는 가운데 묶음(3~5위)에만 6% 나온다. 그 몫은 방울·사탕·솜사탕·풍선에서 떼고, 앞 순위를 때리는 바나나·코코넛·팽이·폭탄은 주사위 이전보다 줄이지 않았다.
    // 뒤 묶음에는 주지 않는다(2026-12-21 실측, 시드 1~3,000): 뒤 묶음에도 주면 로켓·코코넛 같은 따라잡는 아이템이 그만큼 줄어
    // 최하위 승률이 8.0 → 6.5~6.8%(뒤 5~10%)로 내려갔다.
    // 최하위 승률(시드 1~3,000): 주사위 없음 7.4~8.3%, 10%(비율대로 뗌) 7.4%, 5% 6.7%(R33 평가 실측 5.9~6.7%), 지금 6% + 공격 비율 유지 + 눈 보정 7.8%.
    // 같은 1,000판 표본의 흔들림이 ±1.5%p 라 가중치 하나의 효과는 표본 안에서 가려지지 않는다. 3,000판으로 확인했다.
    itemNames: Object.freeze(["shield", "candy", "floss", "balloon", "rocket", "banana", "coconut", "top", "battery", "bomb", "dice"]),
    itemTable: Object.freeze([
      Object.freeze([40, 30, 10, 0, 0, 20, 0, 0, 0, 0, 0]),
      Object.freeze([7, 14, 9, 13, 0, 15, 10, 15, 3, 8, 6]),    // 중간: 방울 일부(3)를 건전지로 돌렸다(2026-12-22 사용자 제안)
      Object.freeze([2, 14, 5, 11, 28, 4, 13, 9, 14, 0, 0])    // 뒤: 방울 6→2, 건전지 10→14. 처질수록 막는 것보다 앞선 경쟁자를 늦추는 선택지가 는다
    ]),

    // 주사위: 쓰는 순간 1~6 이 나오고(순위로 조금 기운다, 아래 보정) 자기에게만 작용한다. 1 스턴 · 2 느려짐 · 3 큰 점프 한 번 · 4 가속(사탕) · 5 방어(방울) · 6 비행(로켓).
    // 이미 있는 효과를 그대로 쓴다. 새로 생긴 것은 느려짐과 큰 점프뿐이다. 비행은 로켓과 같은 속도·높이이고 시간만 짧다.
    diceSlowTicks: ticks(2.0),
    diceSlow: 2.5,
    diceJumpTicks: ticks(8),
    diceRocketTicks: ticks(1.5),
    // 눈 확률 보정: 쓰는 순간의 순위로 기울인다. 앞서갈수록 손해 눈(1·2)이 늘고, 처질수록 이득 눈(4·5·6)이 는다. 눈 3 은 그대로다.
    // 맨 앞(d=-1)은 손해 눈 +3%p·이득 눈 -2%p, 맨 뒤(d=+1)는 반대. 가운데는 거의 그대로다. 여섯 눈의 합은 언제나 100% 다(사용자 요청 2026-12-21).
    diceBadShift: 0.03,
    diceGoodShift: 0.02,

    // 상태이상. 조작이 점프와 아이템뿐이라 모두 그 둘에만 작용한다.
    slipTicks: ticks(0.6),        // 미끄러짐: 속도는 그대로, 점프 불가
    stunTicks: ticks(0.4),        // 스턴: 점프·아이템 불가, 멈칫(넘어짐 속도), 흐름은 유지
    batteryStunTicks: ticks(0.55), // 건전지에 맞은 스턴: 기본 스턴(0.4초)보다 길다(0.4초는 화면에서 거의 안 보인다는 사용자 지적, 2026-12-22)
    coconutStunTicks: ticks(0.45), // 코코넛에 맞은 스턴: 건전지(stunTicks)보다 길다(뒤에서 날아오는데 뒤로 밀리면 어색해 스턴으로 바꿨다, 2026-12-19)
    knockSpeed: 2.0,              // 넉백: 속도가 이 값으로 꺾이고
    knockPush: -8.0,              //       뒤로 밀리는 속도가 더해진다(실제로 1m쯤 뒤로 간다)
    bombPushFront: 1.0,           // 폭탄: 폭심보다 앞에 있던 토끼는 앞으로, 뒤에 있던 토끼는 뒤로 튕긴다(세기는 폭심에서 멀수록 줄어 가장자리는 절반). 앞쪽은 구덩이로 밀릴 수 있어 뒤쪽의 절반만 준다
    bombPushBack: -2.0,           //       처음엔 -8/+4 → -4/+2 → -2/+1 로 두 번 줄였다. 코코넛 스턴·로켓 28% 와 합친 최하위 승률은 7.5%(1,000판, ±1.5%p 흔들림, 소수 첫째 자리 반올림 8% 로 기준 8% 충족)
    pushDrag: 12.0,               //       밀림이 줄어드는 정도(m/s²)
    // 어깨싸움(작업 순서 5단계, 캐릭터끼리의 물리). 옆 레인의 토끼를 앞지르는 순간 둘이 어깨를 부딪친다.
    // 값은 그때 받는 밀림(m/s, 음수가 뒤로). 둘 다 0 이면 꺼진 것이다. 밀린 거리는 값² ÷ (2 × pushDrag) 이다(−3 이면 0.375m).
    jostlePassed: 0,              //       앞지름을 당한 쪽이 받는 밀림
    jostlePasser: 0,              //       앞지른 쪽이 받는 밀림
    jostleFrom: ticks(6.5),       //       출발 직후의 무리에서는 일어나지 않는다(맞바람과 같은 시각부터)
    jostleWait: ticks(0.5),       //       같은 두 토끼는 이 시간 안에 다시 부딪치지 않는다(엎치락뒤치락하며 매번 밀리지 않게)
    skiLift: 0.42, skiPush: 0.60, // 스키점프: 뜨는 세기 = 속도 × 이 값(그냥 탔을 때 / 끝에서 점프를 눌렀을 때). 소점프는 조금, 누르면 더 길게(0.40→0.42·0.55→0.60, 사용자 2026-12-30)
    rampGuardSec: 0.8,            // 도약대 끝에서 이 시간 안에 닿는 자리부터는 일반 점프를 내지 않는다(일반 점프가 뜬 채로 끝을 지나면 스키점프가 취소된다). 이 안에서 누른 점프는 스키 push 로 센다(R49~R52 P1). 값은 일반 점프의 체공 시간(2×jumpSpeed/gravity = 0.727초)보다 길어야 한다 — 0.6 으로 두었더니 가드 밖 1.2~2.4m 띠에서 시작한 점프가 끝을 넘어 스키를 취소했다(R52 판정)
    skiGravity: 16,               // 스키점프로 나는 동안의 중력
    slideOver: 5,                 // 미끄럼틀 위에서만 상한(maxSpeed)보다 이만큼 더 빨라진다(사용자 결정 2026-12-26)
    // 방향키(계획서 4.14절 "맵의 특성"). 안 써도 지나갈 수 있고 쓰면 이득이다.
    dashBoost: 3,                 //   ↑ 짧은 가속: 목표 속도에 더하는 값(m/s). 상한 maxSpeed 안에서
    dashTicks: ticks(0.6),        //   가속이 이어지는 시간
    dashWait: ticks(4),           //   다시 쓸 수 있을 때까지(누른 순간부터)
    brakeSlow: 3,                 //   ↓ 감속: 누르고 있는 동안 목표 속도에서 빼는 값. 바닥은 minAirSpeed(풀이가 본 가장 느린 속도)
    climbSlow: 2.5,               //   오르막(지형 climb): 목표 속도에서 빼는 값. ↑ 가속 중에는 빼지 않는다
    curveSlow: 2,                 //   굽잇길(지형 curve): 굽은 쪽 방향키를 누르고 있지 않으면 목표 속도에서 빼는 값
    deckHeight: 1.6, deckLength: 11, deckGap: 4, deckPad: 4,   // 다층 발판(지형 decks): 위층 높이, 발판 하나의 길이, 발판 사이 틈, 발판 앞 도약 표시의 길이(m)
    deckLaunch: 12,               //   도약 표시에서 뛰면 이 세기로 뜬다(꼭대기 2.4m, 위층에 내려앉는다)
    deckSlow: 2,                  //   발판 구간의 아래층은 이만큼 느리다
    ladderSlow: 3.5, ladderFast: 7.5,   // 사다리(지형 ladder): 그냥 오르는 속도 / ↑ 를 누르고 있을 때의 속도(m/s). 뛰지 못한다
    // 폭이 있는 맵(공유구역, 계획서 2.4절). 맵의 course.side 가 있을 때만 쓴다.
    //   토끼의 좌우 자리 u 는 -1(왼쪽 공유구역 한가운데) ~ 0(고유 구역) ~ +1(오른쪽 공유구역 한가운데)로 연속이다. |u| > 0.5 면 공유구역에 든 것이다.
    sideSpeed: 3.2,               //   좌우 이동 속도(u/초). 고유 구역 한가운데에서 공유구역 한가운데까지 0.31초
    gateGap: 12,                  //   연속 장애물(줄기둥)의 줄 사이 거리(m). 최고 속도 14m/s 에서 0.86초 — 끝에서 끝(u 2칸, 0.63초)까지 옮길 수 있다
    bandReach: 0.9,               //   같은 공유구역에서 앞뒤로 이 거리(m) 안이면 어깨싸움이 난다
    bandWait: ticks(0.6),         //   어깨싸움 뒤 이 시간 동안은 다시 부딪치지 않는다
    bandBalloon: Object.freeze([-6, -3]),   //   폭이 있는 맵: 공유구역 풍선이 줄 위치(고유 풍선)보다 앞서 놓이는 거리(m). 짝수 번 띠는 6m, 홀수 번 띠는 3m 앞 — 한 레인의 왼쪽 띠·고유·오른쪽 띠가 나란히 놓이지 않는다(R53 후속 사용자 지시)
    // 공유구역 풍선은 먹기 어렵고 어깨싸움 위험이 있어 값을 높인다(R53 P2-D). 순위 묶음(앞·중간·뒤)별로 쓰는 줄: 앞은 그대로(방어 표 — 선두에게 공세 아이템을 쥐여 주지 않는다),
    // 중간은 뒤 묶음 표, 뒤는 로켓·건전지를 더 늘린 표(R54: 단순히 한 단계 올리면 뒤 묶음은 이미 상한이라 이득이 0이었다).
    bandTable: Object.freeze([
      Object.freeze([40, 30, 10, 0, 0, 20, 0, 0, 0, 0, 0]),
      Object.freeze([2, 14, 5, 11, 28, 4, 13, 9, 14, 0, 0]),
      Object.freeze([2, 8, 4, 6, 46, 2, 9, 6, 17, 0, 0])
    ]),
    shoveLock: ticks(0.13),       //   어깨싸움에 밀린 토끼는 이 시간 동안 좌우 조작이 먹지 않는다(안 그러면 다음 틱에 조향으로 띠에 되돌아와 밀림이 사라진다 — R53 P2-C)
    glideGrip: 0.15,              // 미끄럼틀을 나온 뒤: 붙은 속도가 천천히 빠진다(초당 0.9m/s)
    slipGrip: 0.15,               // 미끄러짐: 바닥을 못 딛어 속도가 거의 안 바뀐다(관성)
    confuseTicks: ticks(3),       // 혼란: 짧게 누르면 긴 점프, 길게 누르면 짧은 점프
    drunkTicks: ticks(3),         // 음주: 점프가 0~drunkDelay틱 늦게 나간다
    drunkDelay: 6,
    tiredTicks: ticks(3),         // 탈진: 흐름 상한이 tiredCap 으로 내려간다
    tiredCap: 1,

    // 방해 아이템.
    bananaLead: 1.1,
    bananaWarn: ticks(0.8),
    bananaTicks: ticks(6),
    bananaLength: 0.6,
    bananaHeight: 0.3,
    coconutDelay: ticks(0.9),
    topDelay: ticks(0.6),
    batteryDelay: ticks(0.3),

    // 공격 아이템: 폭탄. 대상의 머리 위에 얹히고 3~5초(시드로 정한다) 뒤에 터진다.
    // 범위는 정사각형이다: 대상의 레인과 양옆 레인(가로 4.8m), 대상의 앞뒤 2.4m. 범위 안의 토끼는 스턴에 걸린다(대상도, 붙인 토끼도).
    bombFuseMin: ticks(3),
    bombFuseMax: ticks(5),
    bombReach: 2.4,
    bombLanes: 1,

    // 띠 방해물(안개=음주, 땡볕=탈진). 돌풍과 같은 모양이다.
    bandAhead: 18,
    bandLength: 10,
    bandTicks: ticks(2.5),
    bandWarn: ticks(0.8),
    hazardMix: Object.freeze([
      Object.freeze([["gust", 30], ["meteor", 40], ["mist", 15], ["sun", 15]]),
      Object.freeze([["gust", 16], ["meteor", 26], ["drop", 24], ["ram", 10], ["mist", 12], ["sun", 12]])
    ]),
    itemRows: Object.freeze([40, 100, 155, 215, 275, 330, 375, 415, 450, 480]),

    hazardFrom: 14,
    hazardSteps: Object.freeze([[14, 3.0], [26, 2.2], [42, 1.6]]),
    hazardClimax: 1.1,
    hazardRank: Object.freeze([26, 20, 15, 12, 9, 7, 6, 5]),
    hazardRoad: 5,
    gustAhead: 18,
    gustLength: 14,
    gustTicks: ticks(2.5),
    gustWarn: ticks(0.8),
    gustSlow: 2.0,
    meteorLead: 1.6,
    meteorWarn: ticks(1.0),
    meteorLength: 1.6,
    meteorTicks: ticks(6),
    dropLead: 1.3,
    dropWarn: ticks(0.9),
    dropTicks: ticks(8),
    dropArchChance: 0.4,
    ramLead: 1.2,
    ramWarn: ticks(0.8),
    ramTicks: ticks(0.5),
    ramLength: 0.8,
    ramHeight: 0.9,
    stompBand: 0.4,
    stompBounce: 7.0,
    bossFrom: 340,
    bossStun: ticks(1.0),
    climaxFrom: 425,
    climaxGap: 6,

    // ── 레인별 난이도(작업 순서 15단계. 확정안: review/round42/_USER_REQUEST_difficulty.md) ──
    // 단계는 1~5 이고 3 이 지금의 코스 그대로다. 경기를 만들 때 참가자마다 준다(createRace 의 stages). 주지 않으면 모두 3단계다.
    // 1·2단계는 장애물을 덜어낸다(부분집합이라 다시 검증하지 않아도 지나갈 수 있다). 4·5단계는 울타리 위에 가로대를 얹어 창틀로 바꾸고(정밀도)
    // 방해물 예고를 줄인다(혼합). 값은 5인 경기(단계별 1명)에서 인당 승률 20±3%p 가 되도록 시뮬레이션으로 맞춘다. 칸 0 은 쓰지 않는다.
    stageGap: [0, 12, 11.5, 0, 0, 0],          // 그 단계에 남기는 장애물 사이의 최소 간격(m). 1단계 12m = 14m/s 에서 857ms, 2단계 11.5m = 821ms
    stageKinds: [null, { wall: true, arch: true, pit: true, tramp: true }, null, null, null, null],   // 그 단계에 남기는 종류(null 이면 모두). 1단계는 짧게 뛰는 종류(울타리·고리·창틀·말뚝)를 뺀다
    stageCredit: [0, 100, 100, 0, 0, 0],       // 덜어낸 자리를 지날 때 깨끗한 통과로 쳐 주는 비율(%). 덜어낸 레인이 흐름(속도)에서 밀리지 않게 한다
    stageUpgrade: [0, 0, 0, 0, 50, 100],       // 울타리를 창틀로 바꾸는 비율(%)
    stageAim: [1, 1, 1, 1, 1.5, 4],            // 방해물이 겨냥할 토끼를 고를 때 순위 비중에 곱하는 값(4·5단계를 더 자주 노린다)
    stageWarn: [1, 1, 1, 1, 0.8, 0.6],         // 방해물 예고 시간에 곱하는 값(그 방해물이 걸치는 레인들 가운데 가장 너그러운 값을 쓴다)
    lateTicks: 12,

    // 코스 검사 기준.
    // 7~14를 0.25 간격으로 모두 본다. 실제 속도는 흐름·사탕·돌풍·순위 보정으로 이 사이를 지나가므로,
    // 몇 개 값만 보면 그 사이 속도에서 150ms 여유가 깨지는 코스가 섞인다(네 값만 볼 때 코스의 약 1/3).
    checkSpeeds: Object.freeze(Array.from({ length: 29 }, (_, i) => 7 + i * 0.25)),
    checkWindow: 0.15,
    checkPieceGround: 0.12,
    checkGapGround: 0.3
  });

  const HALF = RULES.bodyLength / 2;
  const EPS = 1e-9;

  // ───────────────────────── 장애물 정의 ─────────────────────────

  // h0~h1 은 막는 높이 구간이다. 구덩이와 트램펄린은 높이 판정을 쓰지 않는다.
  const SHAPES = Object.freeze({
    hurdle: { len: 0.4, h0: 0, h1: 0.6 },
    wall: { len: 0.6, h0: 0, h1: 1.5 },
    arch: { len: 0.4, h0: 1.35, h1: 2.3 },
    // 창틀: 아래는 울타리, 위에는 가로대(u0~u1). 짧은 점프(머리 1.95)와 7~9틱 중간 점프(머리 2.26까지)가 사이로 지나간다.
    // 아래턱 높이 h1 은 0.6 이다. 0.55 로 낮추면 8m/s 의 이륙 위치가 12곳 → 13곳, 손 떼기 창의 참 중앙값이 125ms → 150ms 가 되지만(2026-12-18 실험),
    // 이때 시뮬레이션 기준이 깨졌다(원인은 h1 이 아니다: 속도 29종×2 비교에서 0.55 는 모든 위치에서 더 쉬웠고 최하위 통과확률이 0.66→0.75 로 올랐으며, 코스 고정 통제 1000판에서 최하위는 8.3→8.6% 로 오히려 올랐다. 표본이 바뀌면 buildCourse 가 재시도되어 코스 집합이 통째로 다시 만들어지는 교란이 지표를 흔들었다): 최상위 승률 18.9% → 15.0%(기준 18~26%), 최하위 8.3% → 7.0%(기준 8% 이상), 50~60초 판 90% 미만. 그래서 되돌렸다.
    window: { len: 0.4, h0: 0, h1: 0.6, u0: 2.36, u1: 2.7 },
    // 고리: 얇은 아래 살과 위 살 사이로 지나간다. 걸리는 곳은 작고 사이는 넉넉하다(몸 1.0에 틈 1.8). 한 번 부딪히면 부서진다.
    ring: { len: 0.3, h0: 0.3, h1: 0.5, u0: 2.3, u1: 2.45 },
    tunnel: { len: 3.0, h0: 1.35, h1: 2.3, type: "arch" },
    pit: { len: 2.5 },
    widePit: { len: 4.2, type: "pit" },
    // 푸딩: 밟고 뛰어야 한다. 뛰는 순간의 창(0.15초 × 속도)이 푸딩 안에 들어와야 하므로 길이를 2.5m 로 늘렸다(전에는 1.0m 에 밟지 않아도 그냥 지나갈 수 있었다).
    tramp: { len: 2.5 },
    spinner: { len: 0.4, h0: 0, h1: 0.6, period: ticks(1.6), block: ticks(0.8) }
  });

  // 구간 조각. parts 는 [모양, 조각 시작점에서의 거리].
  // 구간 조각. parts 는 [모양, 앞 부품의 끝에서부터의 간격 최소, 최대]. 첫 부품의 간격은 쓰지 않는다.
  // 한 조각 안에는 서로 다른 입력이 필요한 장애물을 붙여 둔다(짧게 / 길게 / 안 뛰기 / 박자 / 발판).
  const PIECES_BASE = Object.freeze([
    { name: "울타리", grade: 1, parts: [["hurdle"]] },
    { name: "고리", grade: 1, parts: [["ring"]] },
    { name: "창틀", grade: 2, parts: [["window"]] },
    { name: "고리 둘", grade: 2, parts: [["ring"], ["ring", 7.5, 9]] },
    { name: "고리 가로대 고리", grade: 3, parts: [["ring"], ["arch", 3, 4.5], ["ring", 4, 5.5]] },
    { name: "구덩이 고리 벽", grade: 4, parts: [["pit"], ["ring", 6, 7.5], ["wall", 11, 12.5]] },
    { name: "좁은 구덩이", grade: 1, parts: [["pit"]] },
    // "쌍울타리"(간격 0.75~1.75m 의 붙은 울타리 둘)는 없앴다. 반응 시간 규칙(REACT_GAP)으로 간격을 4m 로 벌리면 속도 9m/s 이상에서 둘 사이에 내려앉을 수 없어 통과할 수 없고, 간격을 더 벌리면 아래 "울타리 둘"과 같다.
    { name: "울타리 둘", grade: 1, parts: [["hurdle"], ["hurdle", 7.5, 9]] },
    { name: "높은 벽", grade: 2, parts: [["wall"]] },
    { name: "가로대", grade: 2, parts: [["arch"]] },
    { name: "넓은 구덩이", grade: 2, parts: [["widePit"]] },
    { name: "울타리와 가로대", grade: 2, parts: [["hurdle"], ["arch", 3, 4.5]] },
    { name: "가로대와 울타리", grade: 2, parts: [["arch"], ["hurdle", 2.75, 4.25]] },
    { name: "징검다리", grade: 2, parts: [["pit"], ["pit", 4, 5.5]] },
    { name: "창틀과 구덩이", grade: 2, parts: [["window"], ["pit", 5.75, 7.25]] },
    { name: "턱 구덩이", grade: 2, parts: [["hurdle"], ["pit", 0, 0.25]] },
    { name: "울타리 가로대 울타리", grade: 3, parts: [["hurdle"], ["arch", 3, 4.5], ["hurdle", 3.75, 5.25]] },
    { name: "벽 가로대 구덩이", grade: 3, parts: [["wall"], ["arch", 5, 6.5], ["pit", 1.75, 3.25]] },
    { name: "말뚝 둘", grade: 3, parts: [["spinner"], ["spinner", 7.25, 8.75]] },
    { name: "푸딩과 구덩이", grade: 2, parts: [["tramp"], ["pit", 1.25, 1.25]] },
    { name: "트램펄린과 넓은 구덩이", grade: 3, parts: [["tramp"], ["widePit", 1.25, 1.25]] },
    { name: "터널과 창틀", grade: 3, parts: [["tunnel"], ["window", 3, 4.5]] },
    { name: "구덩이 가로대 창틀", grade: 3, parts: [["pit"], ["arch", 1.75, 3.25], ["window", 4.25, 5.75]] },
    { name: "징검다리 셋", grade: 3, parts: [["pit"], ["pit", 4, 5.5], ["widePit", 7, 8.5]] },
    { name: "창틀과 벽", grade: 3, parts: [["window"], ["wall", 9.5, 11]] },
    { name: "벽 가로대 넓은 구덩이 가로대", grade: 4, parts: [["wall"], ["arch", 5, 6.5], ["widePit", 3, 4.5], ["arch", 1.75, 3.25]] },
    { name: "말뚝 가로대 벽", grade: 4, parts: [["spinner"], ["arch", 3, 4.5], ["wall", 5.75, 7.25]] },
    // "쌍울타리 가로대 징검다리"(울타리 둘이 1m 안에 붙은 밀집 조각)는 없앴다. 반응 시간 규칙으로 간격을 벌리면 가로대 뒤 구덩이가 통과할 수 없다(2026-12-23).
    // "트램펄린 울타리 구덩이"는 없앴다: 푸딩(2.5m)을 밟고 뛰어야 하는 규칙과 울타리·구덩이 사이 간격 규칙을 함께 만족하는 통과 구간이 없다(2026-12-23).
    { name: "창틀 가로대 창틀 구덩이", grade: 4, parts: [["window"], ["arch", 3.25, 4.75], ["window", 4.25, 5.75], ["pit", 7, 8.5]] },
    { name: "터널 구덩이 가로대 울타리", grade: 4, parts: [["tunnel"], ["pit", 4, 5.5], ["arch", 1.75, 3.25], ["hurdle", 4, 5.5]] }
  ]);

  // 반응 시간 보장(사용자 의견 2026-12-23): 밀집한 곳에서도 장애물 사이에 플레이어가 반응할 시간 0.5초는 있어야 한다.
  // 기본 속도 8m/s 에서 0.5초 = 4m 이므로 한 조각 안의 앞뒤 장애물 사이도 4m 이상 띄운다(속도가 붙어 11m/s 가 되면 0.36초).
  // 쌍울타리(0.75~1.75m)·턱 구덩이(0~0.25m)처럼 한 번에 넘기던 붙은 조합은 이 규칙으로 따로 넘는 둘이 된다.
  // 트램펄린 바로 뒤 장애물은 발판이 쏘아 올리는 흐름이라 그대로 둔다. 조각 사이의 빈 길도 구간별 gap 이 4m 이상이다.
  const REACT_GAP = 4;
  // 앞뒤가 모두 "뛰어야 하는" 장애물이면 첫 점프가 내려앉아 땅에 닿을 거리까지 필요하다(그보다 가까우면 속도 9m/s 이상에서 둘 사이에 내려앉을 수 없어 통과할 수 없다).
  const JUMP_NEEDS = new Set(["hurdle", "wall", "ring", "window", "spinner", "pit", "widePit"]);
  const JUMP_GAP = 7.5, JUMP_GAP_PIT = 5.75;
  const PIECES = Object.freeze(PIECES_BASE.map(p => Object.freeze(Object.assign({}, p, {
    parts: p.parts.map((x, i) => {
      if (i === 0 || p.parts[i - 1][0] === "tramp") return x;
      const both = JUMP_NEEDS.has(p.parts[i - 1][0]) && JUMP_NEEDS.has(x[0]);
      const need = both ? (x[0] === "pit" || x[0] === "widePit" ? JUMP_GAP_PIT : JUMP_GAP) : REACT_GAP;
      return x[1] >= need ? x : [x[0], need, Math.max(x[2], need + 0.75)];
    })
  }))));

  // 구간. grades 는 쓸 수 있는 조각 등급, gap 은 조각 뒤 빈 길의 범위.
  // 구간. grades 는 쓸 수 있는 조각 등급, gap 은 조각 뒤 빈 길의 범위(m), rest 는 숨 돌릴 긴 길이 끼는 확률.
  // cluster 가 참인 구간(후반·결승 직선)에서만 밀집 조각(아래 isCluster)을 쓴다. 나머지 구간은 듬성듬성 놓는다.
  // 사용자 의견(2026-12-23): "장애물 배치는 특별한 1~2구간 외에는 밀집되지 않게 하고, 개수는 전체에서 2/3 정도로". 이전 간격은 아래 주석의 값.
  const SECTIONS = Object.freeze([
    // 첫 장애물 두세 개는 낮은 울타리뿐이다(아무 점프로나 넘는다). 고리·구덩이는 그 뒤부터 나온다. (이전 gap [5, 9])
    { name: "출발", from: 0, to: 80, grades: [1], gap: [12, 18], rest: 0.3, easeUntil: 50, easeOnly: ["울타리", "울타리 둘"] },
    { name: "중반", from: 80, to: 210, grades: [1, 2], gap: [18, 27], rest: 0.25 },       // 이전 [4, 8]
    { name: "중후반", from: 210, to: 340, grades: [2, 3], gap: [17, 26], rest: 0.2 },     // 이전 [3, 7]
    { name: "후반", from: 340, to: 425, grades: [3, 4], gap: [10, 16], rest: 0.15, cluster: true },     // 이전 [3, 6]
    { name: "결승 직선", from: 425, to: 500, grades: [4], gap: [8, 12], rest: 0.1, cluster: true }   // 이전 [3, 5]
  ]);

  // 밀집 조각: 부품이 넷 이상인 긴 조합(간격은 위의 REACT_GAP 로 4m 이상 보장된다).
  const isCluster = p => p.parts.length >= 4;

  const needsJump = o => o.type === "hurdle" || o.type === "window" || o.type === "ring" || o.type === "wall" || o.type === "pit" || o.type === "spinner" || o.type === "ram";
  const isBox = o => o.type !== "pit" && o.type !== "tramp";
  const sectionAtBase = s => SECTIONS.find(x => s < x.to) || SECTIONS[SECTIONS.length - 1];

  function makeObstacle(shapeName, s, piece) {
    const shape = SHAPES[shapeName];
    const o = { id: -1, type: shape.type || shapeName, s, end: s + shape.len, piece };
    if (shape.h1 !== undefined) { o.h0 = shape.h0; o.h1 = shape.h1; }
    if (shape.u1 !== undefined) { o.u0 = shape.u0; o.u1 = shape.u1; }
    return o;
  }

  // 발 높이 y 인 몸이 장애물의 어느 부분에 걸리는가. 0 = 안 걸림, 1 = 아래(h0~h1), 2 = 위 가로대(u0~u1).
  function hitPart(o, y) {
    if (Phys.blocksAt(y, RULES.bodyHeight, o.h0, o.h1)) return 1;
    if (o.u1 !== undefined && Phys.blocksAt(y, RULES.bodyHeight, o.u0, o.u1)) return 2;
    return 0;
  }

  // ───────────────────────── 점프 궤적과 통과 구간 ─────────────────────────

  // 경기와 같은 적분으로 한 번의 점프를 미리 계산한다. kind: 'tap' | 'full' | 'tramp'.
  // gravity 는 내려올 때의 중력이다(풍선 다발을 쓰면 작아진다). 올라갈 때는 늘 같은 중력을 쓴다.
  // ys[k] 는 이륙 뒤 k틱이 지난 발 높이, n 은 착지 틱, land 는 이륙점에서 착지점까지의 거리.
  const arcCache = new Map();
  function arc(speed, kind, gravity) {
    const g = gravity || RULES.gravity;
    const v = Math.round(speed * 20) / 20;
    const key = v + "|" + kind + "|" + g;
    let a = arcCache.get(key);
    if (a) return a;
    const { ys, n, top } = Phys.ballistic({
      jumpSpeed: kind === "tramp" ? RULES.trampSpeed : RULES.jumpSpeed,
      cutTick: kind === "tap" ? RULES.tapMinTicks : undefined,
      cutSpeed: RULES.tapCutSpeed,
      gravity: RULES.gravity, fallGravity: g, dt: DT
    });
    a = { speed: v, kind, gravity: g, ys, n, step: v * DT, land: n * v * DT, top };
    arcCache.set(key, a);
    return a;
  }

  // 짧은 점프의 꼭대기(발 높이). 늦게 뗀 짧은 점프도 이 높이를 넘지 않는다.
  const TAP_TOP = arc(RULES.baseSpeed, "tap").top;

  // 늦게 깎는 짧은 점프의 올라가는 속도. 꼭대기가 가장 빨리 뗀 짧은 점프(TAP_TOP)보다 높아지지 않게 누른다.
  // 이미 그보다 높이 떠 있으면 그 자리에서 더 오르지 않는다.
  function lateCutSpeed(y) {
    const room = Math.max(0, TAP_TOP - y);
    return Math.min(RULES.tapCutSpeed, Math.sqrt(2 * RULES.gravity * room) + RULES.gravity * DT / 2);
  }

  const padAt = (list, p) => list.find(o => o.type === "tramp" && p >= o.s && p <= o.end);

  // 이륙점 p 에서 뛴 궤적이 list 의 어떤 것에도 걸리지 않는지 본다. 걸리면 false.
  function arcClear(list, a, p) {
    const land = p + a.land;
    for (const o of list) {
      if (o.end <= p - HALF || o.s >= land + HALF) continue;
      if (o.type === "tramp") continue;
      if (o.type === "pit") {
        // 구덩이 위에서는 이륙만 가능하고(가장자리 유예), 착지점이 안쪽이면 추락한다.
        if (land > o.s + EPS && land < o.end - EPS) return false;
        continue;
      }
      const first = Math.max(1, Math.floor((o.s - HALF - p) / a.step) + 1);
      const last = Math.min(a.n, Math.ceil((o.end + HALF - p) / a.step) - 1);
      for (let k = first; k <= last; k++) {
        const s = p + k * a.step;
        if (s + HALF <= o.s || s - HALF >= o.end) continue;
        const y = a.ys[k];
        if (hitPart(o, y)) return false;
      }
      // 착지한 자리가 바닥을 막는 상자와 겹치면 다음 틱에 걸린다.
      if (o.h0 < RULES.bodyHeight && land + HALF > o.s && land - HALF < o.end) return false;
    }
    return true;
  }

  // 장애물 target 을 넘을 수 있는 이륙점의 구간 목록을 돌려준다. minS 보다 앞에서는 이륙하지 않는다.
  // 이륙점이 트램펄린 위면 실제 경기처럼 트램펄린 궤적으로 계산한다.
  const GRID = 0.05;
  function takeoffRanges(list, target, speed, kind, gravity, minS) {
    const base = arc(speed, kind, gravity);
    const bounce = arc(speed, "tramp", gravity);
    const reach = Math.max(base.land, bounce.land);
    const pMax = target.type === "pit" ? target.s + (RULES.coyoteTicks - 1) * base.step : target.s - HALF;
    const lo = Math.max(minS === undefined ? -Infinity : minS, target.s - reach - 1);
    const near = list.filter(o => o.end > lo - 1 && o.s < pMax + reach + 1);
    const ranges = [];
    let open = null;
    for (let i = Math.floor(pMax / GRID); i * GRID >= lo - EPS; i--) {
      const p = i * GRID;
      if (p > pMax + EPS) continue;
      const a = padAt(near, p) ? bounce : base;
      const land = p + a.land;
      const cleared = target.type === "pit" ? land >= target.end - EPS : land - HALF >= target.end - EPS;
      if (cleared && arcClear(near, a, p)) {
        if (open) open.a = p; else open = { a: p, b: p };
      } else if (open) { ranges.push(open); open = null; }
    }
    if (open) ranges.push(open);
    return ranges.reverse();
  }

  // 일정한 속도로 달릴 때 obstacles 를 처음부터 끝까지 걸리지 않고 지나는 입력을 찾는다.
  // 찾으면 [{ id, p, kind }...] , 못 찾으면 null 과 막힌 장애물을 돌려준다.
  function solve(obstacles, speed, options) {
    const opt = options || {};
    const g = opt.gravity || RULES.gravity;
    const window = (opt.window === undefined ? RULES.checkWindow : opt.window) * speed;
    const pieceGround = (opt.pieceGround === undefined ? RULES.checkPieceGround : opt.pieceGround) * speed;
    const gapGround = (opt.gapGround === undefined ? RULES.checkGapGround : opt.gapGround) * speed;
    const dead = new Set();
    let deepest = -1;
    function go(i, land, piece) {
      while (i < obstacles.length && !needsJump(obstacles[i])) i++;
      if (i >= obstacles.length) return [];
      const target = obstacles[i];
      if (i > deepest) deepest = i;
      const from = land + (target.piece === piece ? pieceGround : gapGround);
      const key = i + "|" + Math.round(from * 20);
      if (dead.has(key)) return null;
      for (const kind of ["tap", "full"]) {
        // 아직 지나지 않은 푸딩이 이 장애물 앞에 있으면, 그 푸딩을 밟고 뛰어야 한다(지나치면 걸린다). 이륙은 푸딩 안으로 한정한다.
        const pad = obstacles.find(o => o.type === "tramp" && o.end > from && o.s < target.s);
        const clip = r => pad ? { a: Math.max(r.a, pad.s, from), b: Math.min(r.b, pad.end) } : r;
        for (const r of takeoffRanges(obstacles, target, speed, kind, g, from).map(clip).filter(r => r.b >= r.a)) {
          // 격자 위에서 통과한 두 끝 사이의 거리가 그대로 여유 이상이어야 한다(격자 한 칸을 봐주면 실제 여유가 143ms까지 내려간다).
          if (r.b - r.a < window - EPS) continue;
          const margin = Math.min(window / 2, (r.b - r.a) / 2);
          const tried = new Set();
          for (const p of [(r.a + r.b) / 2, r.a + margin, r.b - margin]) {
            const q = Math.round(p / GRID) * GRID;
            if (tried.has(q)) continue;
            tried.add(q);
            const a = padAt(obstacles, q) ? arc(speed, "tramp", g) : arc(speed, kind, g);
            const next = q + a.land;
            let j = i + 1;
            while (j < obstacles.length && (obstacles[j].type === "pit" ? obstacles[j].end <= next + EPS : obstacles[j].end <= next - HALF + EPS)) j++;
            const rest = go(j, next, target.piece);
            if (rest) return [{ id: target.id, p: q, kind: a.kind, land: next }].concat(rest);
          }
        }
      }
      dead.add(key);
      return null;
    }
    const plan = go(0, opt.start === undefined ? 0 : opt.start, -1);
    return plan ? { ok: true, plan } : { ok: false, plan: null, failAt: obstacles[deepest] || null };
  }

  // ───────────────────────── 코스 ─────────────────────────

  function validateCourse(course) {
    const failures = [];
    for (const speed of RULES.checkSpeeds) {
      const r = solve(course.obstacles, speed);
      if (!r.ok) failures.push({ speed, obstacle: r.failAt ? r.failAt.id : null, piece: r.failAt ? r.failAt.piece : null });
    }
    for (let i = 1; i < course.obstacles.length; i++) {
      // 한 틱에 장애물 하나만 처리하는 경기 코드의 전제: 몸 길이만큼은 떨어져 있어야 한다.
      const a = course.obstacles[i - 1], b = course.obstacles[i];
      const need = a.type === "tramp" || a.type === "pit" || b.type === "pit" ? 0 : RULES.bodyLength;
      if (b.s < a.end + need - EPS) failures.push({ speed: 0, obstacle: b.id, piece: b.piece, reason: "간격" });
    }
    return { ok: failures.length === 0, failures };
  }

  // 레인별 난이도(15단계): 그 단계의 장애물 목록을 돌려준다. course.obstacles 와 길이·순서·id 가 같다.
  //   덜어낸 자리는 { off: true, credit }(자리만 남는다), 바꾼 자리는 새 객체(upgraded: true)다. 3단계와 모르는 값은 course.obstacles 그대로다.
  // 난수를 쓰지 않는다: 코스의 시드와 장애물 번호의 해시로만 정한다. 같은 코스·같은 단계면 언제나 같은 목록이다(한 번 만들어 코스에 붙여 둔다).
  // 규칙(advance)·봇·그리기가 모두 이 함수 하나에서 목록을 받는다(그림과 판정이 같은 자료를 본다).
  const STAGE_LISTS = new WeakMap();
  function stageObstacles(course, stage) {
    const st = stage | 0;
    if (!(st >= 1 && st <= 5) || st === 3) return course.obstacles;
    let made = STAGE_LISTS.get(course);
    if (!made) { made = {}; STAGE_LISTS.set(course, made); }
    if (made[st]) return made[st];
    const base = course.obstacles, seed = course.seed >>> 0, n = base.length;
    let list;
    if (st < 3) {
      // 덜어내기. 단위로 남기거나 뺀다: 푸딩은 그 조각의 끝까지가 한 단위다(푸딩만 빼면 뒤의 구덩이를 넘을 수 없다).
      const kinds = RULES.stageKinds[st], gap = RULES.stageGap[st];
      const keep = new Array(n).fill(false);
      let lastEnd = -Infinity;
      for (let i = 0; i < n;) {
        let j = i + 1;
        if (base[i].type === "tramp") while (j < n && base[j].piece === base[i].piece) j++;
        let allowed = true;
        for (let k = i; k < j; k++) if (kinds && !kinds[base[k].type]) allowed = false;
        if (allowed && base[i].s - lastEnd >= gap) { for (let k = i; k < j; k++) keep[k] = true; lastEnd = base[j - 1].end; }
        i = j;
      }
      list = base.map((o, i) => keep[i] ? o : Object.freeze({ id: o.id, type: "off", off: true, s: o.s, end: o.end, piece: o.piece, credit: Base.hash(seed, o.id, 0x51a9e) % 100 < RULES.stageCredit[st] }));
    } else {
      // 올리기: 울타리 위에 가로대를 얹어 창틀로 바꾼다(아래턱은 울타리와 같다). 바꾼 목록을 풀이기로 다시 검사하고, 못 지나가는 자리는 되돌린다.
      const up = o => Object.freeze(Object.assign({}, o, { type: "window", u0: SHAPES.window.u0, u1: SHAPES.window.u1, upgraded: true }));
      list = base.map(o => o.type === "hurdle" && Base.hash(seed, o.id, 0x4f7c1) % 100 < RULES.stageUpgrade[st] ? up(o) : o);
      const at = new Map(base.map((o, i) => [o.id, i]));
      for (let guard = 0; guard < 16; guard++) {
        const res = validateCourse({ obstacles: list });
        if (res.ok) break;
        // 실패한 장애물 자신과, 그 앞 12m 안에서 바꾼 것을 되돌린다(앞 장애물의 착지가 다음 이륙 창을 깎는다)
        let undone = 0;
        for (const f of res.failures) {
          const fi = at.get(f.obstacle);
          if (fi === undefined) continue;
          for (let i = fi; i >= 0 && base[fi].s - base[i].end < 12; i--) if (list[i].upgraded) { list[i] = base[i]; undone++; }
        }
        if (!undone) { list = base.slice(); break; }   // 어느 것 때문인지 못 찾으면 모두 되돌린다(3단계와 같아진다)
      }
    }
    made[st] = Object.freeze(list);
    return made[st];
  }

  // 조각을 s 에서부터 놓는다. 부품 사이의 간격은 정해진 범위에서 매번 다르게 뽑는다(외운 박자가 통하지 않게).
  // widen 은 다시 뽑을 때마다 간격을 조금씩 넓히는 값(m).
  function placePiece(template, s, pieceIndex, rng, widen) {
    let at = s;
    return template.parts.map(([shape, lo, hi], i) => {
      if (i > 0) at += Math.round((lo + rng() * (hi - lo) + (widen || 0)) * 4) / 4;
      const o = makeObstacle(shape, at, pieceIndex);
      if (shape === "spinner") o.phase = Math.floor(rng() * SHAPES.spinner.period);
      at = o.end;
      return o;
    });
  }

  // 조각을 가장 좁게 놓았을 때의 길이.
  const minLengths = new Map();
  function minLength(template) {
    let v = minLengths.get(template.name);
    if (v === undefined) {
      const placed = placePiece(template, 0, 0, () => 0);
      v = placed[placed.length - 1].end;
      minLengths.set(template.name, v);
    }
    return v;
  }

  const BUILD_SPEEDS = RULES.checkSpeeds.filter((_, i) => i % 2 === 0);

  // 맵의 코스 성격(dash/maps.js 의 course)을 조립에 쓸 값으로 푼다. 성격이 없으면 null 을 돌려주고, 그때 조립은 전과 똑같다(난수도 같은 순서로 쓴다).
  //   sections: { 구간 이름: { grades, gap, rest, cluster } } 구간의 경계는 바꾸지 못한다(맵의 구역 경계와 같아야 한다). 출발 구간의 쉬운 시작(easeUntil)도 그대로다.
  //   weights:  { 모양 이름: 배수 } 그 모양이 든 조각이 뽑히는 비중. 조각의 비중은 부품 배수의 평균이다. 적지 않은 모양은 1.
  // 어떤 성격을 주어도 통과할 수 있는 코스만 나온다(조립과 마지막 검사가 풀이로 확인한다). 성격은 "무엇이 자주 나오고 어디가 촘촘한가"만 바꾼다.
  function courseProfile(options) {
    const o = options || {};
    if (!o.sections && !o.weights && !o.terrain && !o.side) return null;
    const sections = SECTIONS.map(x => Object.assign({}, x, (o.sections && o.sections[x.name]) || {}, { name: x.name, from: x.from, to: x.to }));
    const w = o.weights || {};
    const weight = new Map(PIECES.map(p => [p.name, p.parts.reduce((a, x) => a + (w[x[0]] == null ? 1 : Math.max(0, w[x[0]])), 0) / p.parts.length]));
    return { sections, weight, terrain: o.terrain || [], side: o.side || null };
  }

  // 지형 구간(계획서 4.14절 "맵의 특성"). 코스의 terrain 은 [{ type, s, end, boost, drop }] 이고 s 순서다.
  //   climb  오르막: 목표 속도가 climbSlow 만큼 줄어든다(↑ 가속 중에는 줄지 않는다). drop 을 음수로 주면 화면에서 그만큼 올라간다.
  //   curve  굽잇길: 굽은 쪽(dir -1 왼쪽, 1 오른쪽) 방향키를 누르고 있지 않으면 curveSlow 만큼 느려진다. bend 는 화면에서 길이 옆으로 옮겨 가는 거리(m). 폭이 있는 맵에는 쓰지 않는다.
  //   decks  다층 발판: plats 는 위층 발판 [{ s, end }], h 는 높이. 발판 앞 도약 표시에서 뛰면 위층에 오른다. 아래층은 deckSlow 만큼 느리다.
  //   ladder 사다리: 구간 안에서는 ladderSlow 로 오르고 ↑ 를 누르고 있으면 ladderFast 다. 뛰지 못한다. drop 을 음수로 준다.
  //   slide  내리막 미끄럼: 바닥에 마찰이 없다. 속도가 줄지 않고 초당 pull(m/s²)만큼 계속 붙는다(상한은 maxSpeed + slideOver. 구간을 나오면 상한 위의 속도는 바로 빠져서, 구간 뒤 첫 장애물에서는 풀이가 본 속도 범위 안이다). pull 이 0 이면 빙판(들어온 속도 그대로). lift(m)가 있으면 끝이 그만큼 위로 휜 스키점프 도약대다: 끝까지 타면 달려온 속도로 날아오른다. drop 은 내려가는 높이(m, 화면용).
  // 구간 안에는 장애물을 놓지 않는다. 맵의 course.terrain 한 줄: { type, section(구간 이름), length: [최소, 최대], pull, drop }
  const terrainAt = (course, s) => { const list = course.terrain; if (list) for (const z of list) { if (s < z.s) break; if (s < z.end) return z; } return null; };
  // 다층 발판 구간에서 s 자리의 위층 발판(없으면 null)과, 도약 표시 위인가
  const deckAt = (zone, s) => { if (zone && zone.type === "decks") for (const p of zone.plats) if (s >= p.s && s < p.end) return p; return null; };
  const deckPadAt = (zone, s) => !!zone && zone.type === "decks" && zone.plats.some(p => s >= p.s - RULES.deckPad && s < p.s - 0.4);
  const TERRAIN_LEAD = 3, TERRAIN_OUT = 18, TERRAIN_OUT_RAMP = 45, TERRAIN_OUT_WEAVE = 8;   // 스키점프는 날아가는 길(최대 약 27m)과 내려앉아 속도가 빠질 길(14m)이 더 필요하다   // 구간 앞에 비워 두는 길, 구간이 끝난 뒤 첫 장애물까지의 길(m)
  function placeTerrain(rng, specs, length) {
    const out = [];
    for (const spec of specs) {
      const sec = SECTIONS.find(x => x.name === spec.section);
      if (!sec) throw Error("모르는 구간입니다: " + spec.section);
      const len = spec.length[0] + rng() * (spec.length[1] - spec.length[0]);
      const from = Math.max(sec.from, 60), to = Math.min(sec.to, length - 30) - len;
      if (to <= from) continue;
      const s = Math.round(from + rng() * (to - from));
      if (out.some(z => s < z.end + 20 && s + len > z.s - 20)) continue;
      if (spec.type === "weave") {
        // 연속 장애물(줄기둥): gateGap 마다 한 줄. 줄마다 레인의 세 자리(왼쪽 공유·고유·오른쪽 공유) 가운데 일부를 막는다. 뛰어넘지 못하고 빈 자리로 옮겨 지나간다.
        // 공유구역 i 는 레인 i 와 그 오른쪽 이웃 사이의 띠다(고리). 어느 레인이든 "고유 자리와 오른쪽 공유구역이 함께 막히지 않는다"만 지키면 달리는 수가 몇이든 빈 자리가 있다.
        const rows = [];
        for (let at = s + 6; at + 4 <= s + len; at += RULES.gateGap) {
          const band = Array.from({ length: RULES.lanes }, () => rng() < 0.4);
          // 줄의 일부(loose)는 고유 자리와 오른쪽 띠가 함께 막힐 수 있다 — 그때는 왼쪽 띠로만 지난다(R53 P2-B: 막히면 오른쪽이 항상 열려 좌우가 반사였다).
          // 달리는 수에 따라 맨 왼쪽 레인의 왼쪽 띠가 맨 오른쪽 레인의 띠로 이어지므로(seatOf), 왼쪽 띠가 될 수 있는 띠가 모두 열려 있을 때만 막는다.
          const loose = rng() < 0.5;
          const own = band.map((blocked, lane) => {
            if (rng() >= 0.6) return false;
            if (!blocked) return true;
            if (!loose) return false;
            const lefts = lane > 0 ? [lane - 1] : [];
            if (lane <= 3) lefts.push(4, 5, 6, 7);   // 달리는 수가 2~8 이면 맨 왼쪽 레인(0~3)의 왼쪽 띠는 4~7 번 띠 가운데 하나다
            return lefts.every(i => !band[i]);
          });
          rows.push({ s: Math.round(at * 20) / 20, own, band });
        }
        out.push({ type: "weave", s, end: Math.round(s + len), out: TERRAIN_OUT_WEAVE, rows });
        continue;
      }
      if (spec.type === "decks") {
        // 다층 발판: 위층 발판이 틈을 두고 이어진다. 발판 앞 도약 표시(pad)에서 뛰면 위층에 오르고, 발판 끝에서 다시 뛰면 다음 발판으로 건넌다. 놓치면 아래층(느리다)으로 내려온다.
        const plats = [];
        for (let at = s + RULES.deckPad + 1; at + RULES.deckLength <= s + len; at += RULES.deckLength + RULES.deckGap) plats.push({ s: Math.round(at * 20) / 20, end: Math.round((at + RULES.deckLength) * 20) / 20 });
        if (plats.length) out.push({ type: "decks", s, end: Math.round(s + len), h: RULES.deckHeight, plats, out: TERRAIN_OUT, lead: 10 });
        continue;
      }
      if (spec.type === "curve") { out.push({ type: "curve", s, end: Math.round(s + len), dir: spec.dir < 0 ? -1 : 1, bend: spec.bend || 10, out: TERRAIN_OUT }); continue; }
      // 사다리는 앞을 넉넉히 비운다(lead): 바로 앞의 장애물이 사다리를 가리면 닿기 전에 알아볼 수 없다(앞만 보고 달린다)
      out.push(Object.assign({ type: spec.type, s, end: Math.round(s + len), pull: spec.pull || 0, drop: spec.drop || 0, lift: spec.lift || 0, out: spec.lift ? TERRAIN_OUT_RAMP : TERRAIN_OUT }, spec.type === "ladder" ? { lead: 12 } : null));
    }
    return out.sort((a, b) => a.s - b.s);
  }

  function buildCourse(rng, length, safe, profile) {
    const sectionAt = profile ? (s => profile.sections.find(x => s < x.to) || profile.sections[profile.sections.length - 1]) : sectionAtBase;
    const pieces = [];
    const obstacles = [];
    let cursor = 22;
    let last = null;
    let guard = 0;
    // 만드는 동안 있었던 일. 조각이 잘 안 들어가는 구간이 늘면 여기서 먼저 보인다.
    //   retried: 간격을 넓혀 다시 놓은 횟수, lowered: 등급을 낮춰 뽑은 횟수, skipped: 끝내 못 놓고 3m 건너뛴 횟수, stopped: 남은 길에 들어갈 조각이 없어 끝낸 횟수
    const build = { retried: 0, lowered: 0, skipped: 0, stopped: 0 };
    const terrain = profile && profile.terrain.length ? placeTerrain(rng, profile.terrain, length) : [];
    while (guard++ < 400) {
      // 지형 구간에 닿으면 구간 뒤로 건너뛴다. 조각은 다음 지형 구간 앞(wall)까지만 놓는다.
      const inside = terrain.find(z => cursor >= z.s - (z.lead || TERRAIN_LEAD) - 4 && cursor < z.end + z.out);
      if (inside) { cursor = inside.end + inside.out; continue; }
      const ahead = terrain.find(z => z.s > cursor);
      const wall = ahead ? ahead.s - (ahead.lead || TERRAIN_LEAD) : Infinity;
      const section = sectionAt(cursor);
      let chosen = null;
      let extra = 0;
      let template = null;
      for (let attempt = 0; attempt < 30 && !chosen; attempt++) {
        // 한 번 뽑은 조각은 간격을 넓혀 가며 열 번까지 맞춰 본다(매번 다시 뽑으면 아무 데나 들어가는 조각만 남는다).
        // 20번 연속 실패하면 등급을 하나 낮춰 뽑는다.
        if (attempt % 10 === 0) {
          const lower = attempt >= 20 ? 1 : 0;
          if (lower) build.lowered++;
          const grades = safe ? [1] : section.grades.map(x => Math.max(1, x - lower));
          const grade = grades.length > 1 && rng() < 0.6 ? grades[grades.length - 1] : grades[0];
          // 결승선 앞에 남은 길에 들어가는 조각만 고른다. 그 등급에 없으면 더 낮은 등급에서 고르고,
          // 어느 것도 안 들어가면 코스를 여기서 끝낸다(긴 조각 하나 때문에 결승 직선이 비지 않게).
          const room = Math.min(length - 12, wall) - cursor;
          const fits = p => p.name !== last && minLength(p) <= room && (safe || section.cluster || !isCluster(p)) && (safe || !(cursor < section.easeUntil) || section.easeOnly.includes(p.name));
          let pool = PIECES.filter(p => p.grade === grade && fits(p));
          if (!pool.length) pool = PIECES.filter(p => p.grade <= grade && fits(p));
          if (!pool.length && ahead) { chosen = { hop: ahead.end + ahead.out }; break; }
          if (!pool.length) { chosen = { stop: true }; build.stopped++; break; }
          if (profile) {
            // 비중대로 하나 뽑는다(난수는 한 번만 쓴다). 비중이 모두 0 이면 고르게 뽑는다.
            const total = pool.reduce((a, p) => a + profile.weight.get(p.name), 0);
            const roll = rng();
            let pick = roll * total;
            template = total > 0 ? pool.find(p => (pick -= profile.weight.get(p.name)) < 0) || pool[pool.length - 1] : pool[Math.floor(roll * pool.length)];
          } else template = pool[Math.floor(rng() * pool.length)];
          extra = 0;
        }
        if (attempt % 10 > 0) { extra += 0.75; build.retried++; }
        const at = cursor + extra;
        const placed = placePiece(template, at, pieces.length, rng, extra * 0.25);
        const end = placed[placed.length - 1].end;
        // 간격을 넓히다 결승선 앞 12m를 넘으면 이 배치는 버리고 다음 시도로 넘어간다.
        if (end > length - 12 || end > wall) continue;
        // 처음부터 여기까지 이어서 달릴 수 있는지 여러 속도로 확인한다. 조각이 바짝 붙어 있어
        // 앞 착지 자리가 뒤로 이어지므로, 마지막 검사(validateCourse)와 똑같이 코스 전체로 본다.
        // 먼저 바로 앞 조각과만 맞춰 보고(싸다) 통과한 것만 전체로 확인한다.
        const prev = pieces.length ? obstacles.filter(o => o.piece === pieces.length - 1) : [];
        const near = prev.concat(placed);
        const start = prev.length ? prev[0].s - 20 : 0;
        // 만드는 동안은 0.5 간격으로만 보고(절반의 비용), 다 만든 뒤 validateCourse 가 0.25 간격 전부로 확인한다.
        if (!BUILD_SPEEDS.every(v => solve(near, v, { start }).ok)) continue;
        const all = obstacles.concat(placed);
        if (BUILD_SPEEDS.every(v => solve(all, v).ok)) chosen = { template, at, placed, end };
      }
      if (chosen && chosen.stop) break;
      if (chosen && chosen.hop) { cursor = chosen.hop; continue; }
      // 끝내 맞는 조각을 못 찾으면 조금 앞으로 가서 다시 뽑는다(코스가 거기서 끊기지 않게).
      if (!chosen) { build.skipped++; cursor += 3; if (cursor > length - 12) break; continue; }
      pieces.push({ name: chosen.template.name, grade: chosen.template.grade, s: chosen.at, end: chosen.end, section: section.name });
      for (const o of chosen.placed) { o.id = obstacles.length; obstacles.push(o); }
      last = chosen.template.name;
      // 조각 사이는 대개 바짝 붙이고, 가끔 숨 돌릴 긴 길을 둔다.
      const breather = !safe && rng() < section.rest ? 5 + rng() * 5 : 0;
      const gap = safe ? 16 : section.gap[0] + rng() * (section.gap[1] - section.gap[0]) + breather;
      cursor = Math.round((chosen.end + gap) * 20) / 20;
    }
    const made = { length, pieces, obstacles, itemRows: RULES.itemRows.filter(s => s < length), build };
    if (terrain.length) made.terrain = terrain;
    if (terrain.some(z => z.type === "curve")) made.steer = true;   // 굽잇길이 있다: 좌우 입력을 받는다
    if (profile && profile.side) {
      made.side = { band: profile.side.band || 0.5 };
      made.gates = [];
      for (const z of terrain) if (z.type === "weave") for (const row of z.rows) made.gates.push(Object.assign({ id: made.gates.length }, row));
    }
    return made;
  }

  // 시드로 코스를 만든다. 전체 검사에 실패하면 다른 난수로 다시 만들고, 끝내 실패하면 1등급 조각만 쓴다.
  function generateCourse(seed, options) {
    const length = (options && options.length) || RULES.length;
    const profile = courseProfile(options);
    for (let attempt = 0; attempt < 9; attempt++) {
      const safe = attempt === 8;
      const rng = random(((seed ^ 0x9275463b) + Math.imul(attempt, 0x9e3779b1)) >>> 0);
      const course = buildCourse(rng, length, safe, profile);
      const check = validateCourse(course);
      if (check.ok) return Object.assign(course, { seed: seed >>> 0, regenerated: attempt, safe });
    }
    throw Error("검증된 코스를 만들지 못했습니다. 조각 정의를 확인하세요.");
  }

  // ───────────────────────── 경기 ─────────────────────────

  function createRunner(id, order, lane) {
    // 토끼는 물리 층의 물체에 규칙이 쓰는 값을 얹은 것이다. x 는 레인 한가운데.
    return Phys.createBody({
      id, order, lane,
      x: (lane - (RULES.lanes - 1) / 2) * RULES.laneWidth,
      half: HALF, width: RULES.laneWidth * 0.25, height: RULES.bodyHeight,
      flow: 0,
      held: false, released: true, airTicks: 0, cut: true, tramp: false, tumble: false, ghost: false,
      bufferTick: -1, coyote: 0,
      stumbleUntil: 0, tumbleUntil: 0, fallUntil: 0, respawnS: 0, hitTicks: [], rageUntil: 0,
      item: null, pendingItem: false,
      shield: 0, shieldUntil: 0, candyUntil: 0, balloonUntil: 0, rocketUntil: 0, immuneUntil: 0, padGuardUntil: 0, padJump: false, staggerUntil: 0, u: 0, steer: 0, gi: 0, bandUntil: 0, shoveLockUntil: 0, pi: 0, gotRow: -1, deckOn: -1, upHeld: false, downHeld: false, dashUntil: 0, dashReady: 0, glide: false, ramp: false, rampLeft: 0, rampPush: false, ski: false,
      slipUntil: 0, stunUntil: 0, confuseUntil: 0, drunkUntil: 0, tiredUntil: 0, jumpFrom: 0,
      slowUntil: 0, bigJumpUntil: 0, diceRoll: 0, halted: false, haltUntil: 0, haltPending: 0,
      airV: 0,
      oi: 0, dirty: false, ghostObs: -1, ri: 0,
      hz: {}, rolled: {}, broke: [],
      finishTime: null, finishTick: -1, out: false,
      stumbles: 0, falls: 0, clears: 0
    });
  }

  const cloneRunner = r => Object.assign({}, r, { hz: Object.assign({}, r.hz), rolled: Object.assign({}, r.rolled), broke: r.broke.slice() });

  class Race {
    constructor(options) {
      const opt = options || {};
      if (!opt.players || !opt.players.length) throw Error("참가자가 없습니다.");
      if (opt.players.length > RULES.lanes) throw Error("참가자는 최대 " + RULES.lanes + "명입니다.");
      this.seed = opt.seed >>> 0;
      this.mode = opt.mode === "practice" ? "practice" : "race";
      this.course = opt.course || generateCourse(this.seed);
      this.options = {
        hazards: opt.hazards !== false,
        headwind: opt.headwind !== false,
        history: !!opt.history,
        // 어깨싸움의 세기. false 면 끈다. { passed, passer, from } 을 주면 그 값을 쓴다(검사와 시험용). 주지 않으면 RULES 의 값이다.
        jostle: opt.jostle === false ? null : {
          passed: opt.jostle && Number.isFinite(opt.jostle.passed) ? opt.jostle.passed : RULES.jostlePassed,
          passer: opt.jostle && Number.isFinite(opt.jostle.passer) ? opt.jostle.passer : RULES.jostlePasser,
          from: opt.jostle && Number.isInteger(opt.jostle.from) ? opt.jostle.from : RULES.jostleFrom
        },
        continueAfterWin: !!opt.continueAfterWin,
        countdown: opt.countdown === undefined ? ticks(RULES.countdown) : opt.countdown
      };
      const laneRng = random((this.seed ^ 0x9275463b) + 0x51ed270b);
      this.hazardRng = random(this.seed ^ 0xa76391bf);

      // 레인은 가운데부터 채우고, 누가 어느 레인에 설지는 시드로 섞는다.
      const n = opt.players.length;
      const first = Math.floor((RULES.lanes - n) / 2);
      const lanes = Array.from({ length: n }, (_, i) => first + i);
      if (opt.shuffleLanes !== false) {
        Base.shuffle(lanes, laneRng);
      }
      // 길은 달리는 수만큼의 레인만 갖는다(빈자리는 레인을 만들지 않는다, 2026-12-22). 레인 번호는 0~7 가운데 이 구간만 쓴다.
      // 방해물은 이 구간 밖의 레인을 고르지 않고, 화면(dash/track.js)은 이 구간만 그린다. 여덟이 달리면 0~7 전부다.
      this.laneFirst = first;
      this.laneCount = n;
      this.shoved = new Map();      // 폭이 있는 맵: 정해진 어깨싸움(토끼:틱 → 밀려날 자리)
      // 폭이 있는 맵의 풍선 받는 자리들: 줄마다 고유 풍선(줄 위치)과 띠마다 풍선(앞서 놓임)을 앞에서 뒤로 정렬한다. 줄의 마지막은 고유 풍선이다.
      this.pickPoints = [];
      if (this.course.side) {
        this.course.itemRows.forEach((row, ri) => {
          const pts = [{ s: row, seat: 0, row: ri, last: true }];
          for (let k = 0; k < RULES.lanes; k++) pts.push({ s: row + RULES.bandBalloon[k % 2], seat: k + 1, row: ri, last: false });
          pts.sort((a, b) => a.s - b.s || (a.last ? 1 : -1));
          for (const pt of pts) this.pickPoints.push(pt);
        });
      }
      this.bandTaken = new Map();   // 폭이 있는 맵: 풍선 줄·공유구역마다 먼저 받은 토끼
      this.runners = opt.players.map((p, i) => createRunner(p.id, i, lanes[i]));
      this.byId = new Map(this.runners.map(r => [r.id, r]));
      this.applyStages(opt.stages);
      if (this.byId.size !== n) throw Error("참가자 id가 겹칩니다.");

      this.tick = 0;
      this.countdownLeft = this.options.countdown;
      this.phase = this.countdownLeft > 0 ? "countdown" : "racing";
      this.winner = null;
      this.reason = null;
      this.climax = false;
      this.ranks = this.runners.map(r => r.id);
      this.hazards = [];
      this.shots = [];
      this.bombs = [];
      this.hazardSeq = 0;
      this.nextHazard = ticks(RULES.hazardFrom);
      this.lastHazard = null;
      this.boss = null;
      this.events = [];
      this.side = new Map();        // 옆 레인과의 앞뒤(어깨싸움). 레인 번호 → 1(이 레인이 앞) | −1
      this.sideWait = new Map();    // 레인 번호 → 그 쌍이 다시 부딪칠 수 있는 틱
      this.history = Base.createHistory(this.runners.map(r => r.id), RULES.lateTicks + 2);
    }

    get time() { return this.tick * DT; }

    // ── 입력 ──

    // 눌린 조작을 보낼 입력으로 바꾼다. held·tapped 는 { jump, item } 불리언.
    readInput(held, tapped, tick) {
      if (this.phase !== "racing") return null;
      return { t: tick === undefined ? this.tick : tick, jump: !!(held && held.jump) || !!(tapped && tapped.jump), item: !!(tapped && tapped.item), x: held && held.x ? (held.x < 0 ? -1 : 1) : 0, up: !!(held && held.up), down: !!(held && held.down) };
    }

    // 받은 입력을 검사해 새 객체로 만든다. 형식이 틀리면 null.
    cleanInput(raw) {
      if (!raw || typeof raw !== "object") return null;
      const t = raw.t;
      if (!Number.isInteger(t) || t < 0 || t > ticks(RULES.limit) + HZ) return null;
      if (typeof raw.jump !== "boolean" || typeof raw.item !== "boolean") return null;
      // x 는 좌우 이동(-1 왼쪽, 0, 1 오른쪽). 폭이 있는 맵에서만 받고, 그 밖의 맵에서는 버린다.
      if ((this.course.side || this.course.steer) && raw.x !== undefined && raw.x !== -1 && raw.x !== 0 && raw.x !== 1) return null;
      // up·down 은 방향키 위·아래(누르고 있는가). 있으면 불리언이어야 하고, 참일 때만 싣는다.
      if ((raw.up !== undefined && typeof raw.up !== "boolean") || (raw.down !== undefined && typeof raw.down !== "boolean")) return null;
      const clean = { t, jump: raw.jump, item: raw.item };
      // 좌우(x)는 폭이 있는 맵과 굽잇길이 있는 맵에서만 받는다
      if (raw.x !== undefined && (this.course.side || this.course.steer)) clean.x = raw.x;
      if (raw.up === true) clean.up = true;
      if (raw.down === true) clean.down = true;
      return clean;
    }

    out(id) {
      const r = this.byId.get(id);
      if (r && r.finishTime === null) r.out = true;
    }

    // ── 순위와 순위 보정 ──

    order() {
      return this.runners.slice().sort((a, b) => {
        if (a.out !== b.out) return a.out ? 1 : -1;
        const fa = a.finishTime !== null, fb = b.finishTime !== null;
        if (fa && fb) return a.finishTime - b.finishTime || a.order - b.order;
        if (fa !== fb) return fa ? -1 : 1;
        return b.s - a.s || a.order - b.order;
      });
    }

    context(sorted) {
      const active = sorted.filter(r => !r.out);
      const n = active.length;
      const leadS = n ? Math.min(this.course.length, active[0].s) : 0;
      const headwind = this.options.headwind && n >= RULES.headwindMinPlayers && this.tick >= RULES.headwindFrom;
      const ctx = new Map();
      active.forEach((r, i) => {
        ctx.set(r.id, {
          rank: i,
          count: n,
          cap: RULES.flowMax - (headwind ? (RULES.headwind[i] || 0) : 0),
          slip: Math.min(RULES.slipMax, Math.max(0, RULES.slipPerMeter * (leadS - r.s))),
          rec: RULES.stumbleTicks - (n > 1 ? Math.round(RULES.stumbleRankRelief * i / (n - 1)) : 0),
          fall: RULES.fallTicks - (n > 1 ? Math.round(RULES.fallRankRelief * i / (n - 1)) : 0),
          bump: 0, bumpBy: null
        });
      });
      this.jostle(active, ctx);
      return ctx;
    }

    // 어깨싸움: 옆 레인의 토끼와 앞뒤가 바뀐 순간을 찾아 이번 틱에 받을 밀림을 맥락에 적는다.
    // 맥락은 틱을 시작할 때의 자리로 한 번만 계산하고 기록해 두므로, 한 토끼를 되돌려 다시 계산해도 받은 밀림은 그대로 다시 적용된다
    // (맞바람·바람막이와 같은 방식이다. 레인끼리 서로를 다시 계산하지 않는다).
    // 둘 다 땅을 딛고 달리는 중일 때만 부딪친다: 뜬 토끼, 넘어짐·스턴·미끄러짐·추락·로켓 중인 토끼, 방금 맞아 보호받는 토끼는 빠진다.
    jostle(active, ctx) {
      const t = this.tick;
      const set = this.options.jostle;
      const on = !!set && (set.passed !== 0 || set.passer !== 0) && t >= set.from;
      const byLane = new Map();
      for (const r of active) if (r.finishTime === null) byLane.set(r.lane, r);
      const free = r => r.grounded && r.fallUntil === 0 && r.rocketUntil === 0 && t >= r.stumbleUntil && t >= r.stunUntil && t >= r.slipUntil && t >= r.immuneUntil;
      const seen = new Map();
      // 양옆에서 한꺼번에 밀려도 더하지 않는다(더하면 밀린 거리가 네 배가 된다). 더 센 쪽 하나만 받는다.
      const give = (c, push, by) => { if (Math.abs(push) > Math.abs(c.bump)) { c.bump = push; c.bumpBy = by; } };
      for (let lane = 0; lane < RULES.lanes - 1; lane++) {
        const a = byLane.get(lane), b = byLane.get(lane + 1);
        if (!a || !b) continue;
        const side = a.s > b.s ? 1 : a.s < b.s ? -1 : 0;
        const before = this.side.get(lane);
        // 나란한 순간(0)은 건너뛰고 직전의 앞뒤를 기억해 둔다.
        seen.set(lane, side === 0 ? before : side);
        if (!on || !before || !side || side === before || !free(a) || !free(b) || t < (this.sideWait.get(lane) || 0)) continue;
        const passer = side > 0 ? a : b, passed = side > 0 ? b : a;
        give(ctx.get(passer.id), set.passer, passed.id);
        give(ctx.get(passed.id), set.passed, passer.id);
        this.sideWait.set(lane, t + RULES.jostleWait);
      }
      this.side = seen;
    }

    // 되돌리기가 끝난 뒤, 되돌린 토끼와 맞닿은 두 쌍의 앞뒤 기록을 다시 적는다.
    // 앞뒤 기록(side)은 "직전 틱을 시작할 때의 자리"다. 다음 틱은 그것과 지금 자리를 견주어 앞지름을 찾는다.
    // 되돌린 토끼는 직전 틱을 시작할 때의 자리가 달라졌으므로, 기록에 남은 그 틱의 상태(되돌리며 새로 적힌 것)로 다시 견준다.
    // 다른 쌍은 건드리지 않는다(지금 자리로 덮어쓰면 직전 틱에 일어난 진짜 앞지름이 지워진다).
    // 되돌린 구간 안에서 이미 받은 밀림은 그대로 둔다(아이템 명중과 같다: 그 틱에 정해진 것은 바꾸지 않는다).
    resetSides(id) {
      const x = this.byId.get(id);
      if (!x || !this.options.history) return;
      const at = this.tick - 1;
      const startOf = r => {
        const frames = this.history.frames(r.id);
        const frame = frames.length ? frames[frames.length - 1] : null;
        return frame && frame.tick === at && frame.state ? frame.state.s : null;
      };
      const byLane = new Map();
      for (const r of this.runners) if (!r.out && r.finishTime === null) byLane.set(r.lane, r);
      for (const lane of [x.lane - 1, x.lane]) {
        const a = byLane.get(lane), b = byLane.get(lane + 1);
        if (!a || !b) continue;
        const sa = startOf(a), sb = startOf(b);
        if (sa === null || sb === null || sa === sb) continue;
        this.side.set(lane, sa > sb ? 1 : -1);
      }
    }

    // ── 토끼 한 마리의 한 틱 ──

    emit(ev, type, r, t, extra) {
      ev.push(Object.assign({ type, id: r.id, tick: t }, extra));
    }

    shielded(r, t) { return r.shield > 0 && t < r.shieldUntil; }

    spendShield(r, t, ev, ref) {
      r.shield -= 1;
      if (r.shield <= 0) { r.shield = 0; r.shieldUntil = 0; }
      this.emit(ev, "block", r, t, { ref });
    }

    // how: "trip"(넘어짐: 느려지고 잠시 못 일어난다) | "bounce"(벽에 튕김: 뒤로 밀린다) | "bonk"(가로대에 머리를 찧음: 잠깐 멈칫, 점프 불가)
    //      | "break"(고리를 부수고 지나감: 0.5초 스턴. 흐름은 그대로다)
    // 충돌을 하나 쌓는다. 창 안에 rageHits 번 쌓이면 분노가 켜진다.
    hit(r, t, ev) {
      r.hitTicks = r.hitTicks.filter(x => t - x < RULES.rageWindow);
      r.hitTicks.push(t);
      if (r.hitTicks.length < RULES.rageHits) return;
      r.hitTicks = [];
      r.rageUntil = t + RULES.rageTicks;
      this.emit(ev, "rage", r, t, {});
    }

    stumble(r, t, ctx, ev, ref, how) {
      this.hit(r, t, ev);
      const kind = how || "trip";
      r.stumbles += 1;
      if (kind === "break") {
        // 스턴은 그 자리에서 멈칫하는 것이다. 속도를 바로 꺾지 않으면 0.5초 동안 거의 잃는 것이 없다.
        r.v = Math.min(r.v, RULES.stumbleSpeed);
        r.stunUntil = t + RULES.breakStun;
        this.emit(ev, "stumble", r, t, { ref, how: kind });
        return;
      }
      r.flow = 0;
      if (kind === "bounce") { r.v = Math.min(r.v, RULES.knockSpeed); Phys.impulse(r, RULES.knockPush); }
      else {
        // 방해물(유성·떨어진 것·돌진)에 걸린 것은 당한 것이다: 멈춰 서고 시간은 줄인다. 스스로 장애물에 걸린 것은 느려진 채 나아간다.
        const struck = String(ref)[0] === "h";
        const rec = struck ? Math.round(ctx.rec * RULES.haltScale) : ctx.rec;
        r.v = Math.min(r.v, struck ? RULES.haltSpeed : RULES.stumbleSpeed);
        if (kind === "bonk") r.stunUntil = t + Math.min(struck ? RULES.hitStunTicks : RULES.stunTicks, rec);
        else r.stumbleUntil = t + rec;
        if (struck) r.haltUntil = t + rec;
      }
      if (!r.grounded) { r.tumble = true; r.vy = Math.min(r.vy, 0); }
      this.emit(ev, "stumble", r, t, { ref, how: kind });
    }

    // 걸렸을 때의 공통 처리. 방울이 있으면 방울이 대신 사라진다.
    strike(r, t, ctx, ev, ref, how) {
      if (this.shielded(r, t)) this.spendShield(r, t, ev, ref);
      else this.stumble(r, t, ctx, ev, ref, how);
    }

    // 레인별 난이도(15단계). stages: { 참가자 id: 1~5 }. 주지 않거나 값이 틀리면 3단계(지금의 코스)다.
    applyStages(stages) {
      this.staged = false;
      for (const r of this.runners) {
        const st = stages && Number.isInteger(stages[r.id]) && stages[r.id] >= 1 && stages[r.id] <= 5 ? stages[r.id] : 3;
        r.stage = st;
        if (st !== 3) this.staged = true;
      }
    }
    stageList(r) { return r.stage === 3 || r.stage === undefined ? this.course.obstacles : stageObstacles(this.course, r.stage); }
    // 방해물 예고에 곱하는 값: 걸치는 레인의 토끼들 가운데 가장 너그러운 값(쉬운 단계의 토끼가 옆 레인 때문에 손해 보지 않게)
    warnScale(lanes) {
      let k = 0;
      for (const r of this.runners) if (!lanes || lanes.includes(r.lane)) k = Math.max(k, RULES.stageWarn[r.stage] || 1);
      return k || 1;
    }

    pitUnder(r, t) {
      // 넘을 차례인 구덩이뿐 아니라, 이미 지나온 구덩이도 본다(넉백으로 밀려 돌아가면 빠진다).
      const list = this.stageList(r);
      for (let i = Math.min(r.oi, list.length - 1); i >= 0; i--) {
        const o = list[i];
        if (o.end <= r.s) break;
        if (o.type === "pit" && Phys.inside(r, o.s, o.end)) return o;
      }
      for (const h of this.hazards) {
        if (h.type === "meteor" && h.lanes[0] === r.lane && t >= h.start && t < h.end && r.hz[h.id] !== 1 && Phys.inside(r, h.s, h.sEnd)) return h;
      }
      return null;
    }

    startFall(r, t, pit, ctx, ev) {
      r.fallUntil = t + ctx.fall;
      const crater = pit.sEnd !== undefined;
      r.respawnS = (crater ? pit.sEnd : pit.end) + RULES.fallRespawnAhead;
      r.flow = 0;
      r.y = 0; r.vy = 0; r.push = 0; r.grounded = false; r.tumble = false; r.tramp = false;
      r.coyote = 0;
      // 넘을 차례였던 구덩이면 통과 점수를 주지 않는다(지나온 구덩이에 다시 빠진 것은 다음 장애물과 상관없다).
      if (!crater && this.stageList(r)[r.oi] === pit) r.dirty = true;
      r.falls += 1;
      this.emit(ev, "pitFall", r, t, { ref: (crater ? "h" : "o") + pit.id });
    }

    // 로켓이 끝날 때 내려설 자리가 비어 있는지 본다.
    landingClear(r, t) {
      const drop = Math.sqrt(2 * RULES.rocketHeight / RULES.gravity);
      const a = r.s + RULES.rocketSpeed * drop * 0.7 - 1.2;
      const b = r.s + RULES.rocketSpeed * drop + 1.2;
      for (const o of this.stageList(r)) {
        if (o.end < a) continue;
        if (o.s > b) break;
        if (o.off) continue;   // 이 레인에서 덜어낸 자리
        if (o.type !== "tramp" && o.type !== "arch") return false;
      }
      for (const h of this.hazards) {
        if (h.band || t >= h.end) continue;
        if (h.type !== "ram" && h.lanes[0] !== r.lane) continue;
        if (h.sEnd >= a && h.s <= b) return false;
      }
      return true;
    }

    // 되돌려 다시 계산할 때 같은 것이 두 번 날아가지 않게 한다.
    shoot(r, target, kind, hitTick) {
      if (!target || this.shots.some(x => x.from === r.id && x.target === target.id && x.hitTick === hitTick)) return;
      this.shots.push({ id: this.hazardSeq++, from: r.id, target: target.id, hitTick, kind });
    }

    // 상태이상을 건다. 사건 하나로 화면과 기록이 알 수 있게 한다.
    afflict(r, t, status, ev, ref, ticksOverride) {
      if (status === "slip") r.slipUntil = t + RULES.slipTicks;
      else if (status === "stun") {
        // 당한 스턴은 멈춰 선다. 뜬 채로 당했으면 착지할 때까지는 나아가고, 내려선 순간부터 같은 시간만큼 멈춘다(뛰어서 방해를 흘려 버리지 못하게).
        const span = ticksOverride || RULES.hitStunTicks;
        r.stunUntil = t + span; r.haltUntil = r.stunUntil;
        r.haltPending = r.grounded ? 0 : span;
      }
      else if (status === "knockback") { r.v = Math.min(r.v, RULES.knockSpeed); Phys.impulse(r, RULES.knockPush); }
      else if (status === "confuse") r.confuseUntil = t + RULES.confuseTicks;
      else if (status === "drunk") r.drunkUntil = t + RULES.drunkTicks;
      else if (status === "tired") r.tiredUntil = t + RULES.tiredTicks;
      else if (status === "slow") r.slowUntil = t + RULES.diceSlowTicks;
      this.emit(ev, "status", r, t, { status, ref });
    }

    useItem(r, t, ctx, ev) {
      const item = r.item;
      r.item = null;
      if (item === "shield") { r.shield = 1; r.shieldUntil = t + RULES.shieldTicks; }
      else if (item === "candy") r.candyUntil = t + RULES.candyTicks;
      else if (item === "balloon") r.balloonUntil = t + RULES.balloonTicks;
      else if (item === "rocket") {
        r.rocketUntil = t + RULES.rocketTicks;
        r.stumbleUntil = 0; r.push = 0;
        r.grounded = false; r.tumble = false; r.tramp = false; r.ghost = false;
      } else if (item === "dice") {
        // 눈은 쓰는 틱에 시드·토끼·틱으로만 정한다(함께 쓰는 난수를 소비하지 않는다). 되돌려 다시 계산해도 같은 틱이면 같은 눈이다.
        // 순위가 낮을수록(d 가 클수록) 손해 눈은 줄고 이득 눈은 는다(diceBadShift·diceGoodShift).
        const d = ctx.count > 1 ? 2 * ctx.rank / (ctx.count - 1) - 1 : 0;
        const bad = 1 / 6 - RULES.diceBadShift * d, good = 1 / 6 + RULES.diceGoodShift * d;
        const roll = 1 + Base.pickWeighted([bad, bad, 1 / 6, good, good, good], Base.hash(this.seed ^ 0x2545f491, r.order, t) / 4294967296);
        r.diceRoll = roll;
        this.emit(ev, "dice", r, t, { value: roll, ref: "d" + r.order + ":" + t });
        if (roll === 1) this.afflict(r, t, "stun", ev, "d" + r.order + ":" + t);
        else if (roll === 2) this.afflict(r, t, "slow", ev, "d" + r.order + ":" + t);
        else if (roll === 3) r.bigJumpUntil = t + RULES.diceJumpTicks;
        else if (roll === 4) r.candyUntil = t + RULES.candyTicks;
        else if (roll === 5) { r.shield = 1; r.shieldUntil = t + RULES.shieldTicks; }
        else {
          r.rocketUntil = t + RULES.diceRocketTicks;
          r.stumbleUntil = 0; r.push = 0;
          r.grounded = false; r.tumble = false; r.tramp = false; r.ghost = false;
        }
      } else {
        // 남을 노리는 아이템. 기본은 바로 앞 순위이고, 선두가 쓰면 바로 뒤 순위에게 간다.
        // 대상은 그 틱에 달리고 있던 토끼의 순위로 고른다(되돌려 다시 계산할 때도 그때의 순위를 쓴다).
        const sorted = this.activeNow;
        const i = sorted.indexOf(r);
        const near = i > 0 ? sorted[i - 1] : sorted[1];
        if (item === "floss") this.shoot(r, near, "floss", t + RULES.flossDelay);
        else if (item === "top") this.shoot(r, near, "top", t + RULES.topDelay);
        else if (item === "coconut") this.shoot(r, i > 0 ? sorted[0] : sorted[1], "coconut", t + RULES.coconutDelay);
        else if (item === "battery") {
          // 나보다 앞선 모두를 감전시킨다.
          for (const x of i > 0 ? sorted.slice(0, i) : sorted.slice(1, 2)) this.shoot(r, x, "battery", t + RULES.batteryDelay);
        } else if (item === "bomb") {
          // 되돌려 다시 계산할 때 같은 폭탄을 두 번 얹지 않는다. 터지는 시각은 시드·토끼·틱으로만 정해진다.
          if (near && !this.bombs.some(x => x.from === r.id && x.setTick === t)) {
            const fuse = RULES.bombFuseMin + Base.hash(this.seed ^ 0x51ed270b, r.order, t) % (RULES.bombFuseMax - RULES.bombFuseMin + 1);
            this.bombs.push({ id: this.hazardSeq++, from: r.id, target: near.id, setTick: t, boomTick: t + fuse, hits: null, s: null, lane: null });
          }
        } else if (item === "banana" && near) {
          // 되돌려 다시 계산할 때 같은 껍질을 두 번 놓지 않는다.
          if (!this.hazards.some(h => h.type === "banana" && h.from === r.id && h.warnFrom === t)) {
            // 놓을 자리는 그 틱에 한 번만 정한다. 되돌려 다시 계산할 때 대상의 지금 위치로 다시 찾으면 결과가 달라진다.
            const memo = this.entryNow;
            if (memo.banana === undefined) memo.banana = this.findRoad(near.s + Math.max(near.v, RULES.minAirSpeed) * RULES.bananaLead, RULES.bananaLength, near.lane);
            const s = memo.banana;
            // 놓을 빈 길이 없으면 쓰지 않은 것으로 한다.
            if (s === null) { r.item = item; return; }
            this.spawn("banana", { lanes: [near.lane], s, sEnd: s + RULES.bananaLength, h0: 0, h1: RULES.bananaHeight, from: r.id, target: near.id }, t, RULES.bananaWarn, RULES.bananaTicks);
          }
        }
      }
      this.emit(ev, "useItem", r, t, { item });
    }

    passStatic(r, t, o, ev, ctx, immune) {
      // 푸딩은 밟고 뛰어야 한다. 밟지 않고 지나치면(걸어서든 뛰어넘어서든) 걸린다. 넘어짐·스턴 중에는 면역이다.
      if (o.type === "tramp" && r.padId !== o.id && !immune && !r.ghost) {
        this.strike(r, t, ctx, ev, "o" + o.id, "trip");
        r.dirty = true;
      }
      if (!r.dirty && o.type !== "tramp") {
        r.flow = Math.min(RULES.flowMax, r.flow + 1);
        r.clears += 1;
        this.emit(ev, "clear", r, t, { ref: "o" + o.id });
      }
      r.oi += 1;
      r.dirty = false;
      r.ghostObs = -1;
    }

    advance(r, t, input, ctx, ev) {
      if (r.out || r.finishTime !== null) return;

      // 좌우 이동(폭이 있는 맵). 넘어짐·스턴·로켓 중에는 움직이지 못한다.
      r.steer = input.x || 0;
      if (this.course.side) {
        // 앞 틱에 정해진 어깨싸움을 여기서 치른다(밀린 쪽은 제 고유 구역으로, 둘 다 한동안 다시 부딪치지 않는다)
        const shove = this.shoved.get(r.id + ":" + t);
        if (shove) {
          r.bandUntil = t + RULES.bandWait;
          if (shove.u !== undefined) {
            const before = this.seatOf(r);
            r.u = shove.u;
            r.shoveLockUntil = t + RULES.shoveLock;
            // 실제로 자리가 바뀐 경우에만 사건을 낸다(이미 제 구역으로 돌아가 있었다면 화면에 밀려났다고 띄우지 않는다)
            if (this.seatOf(r) !== before) this.emit(ev, "shoulder", r, t, { ref: "s" + t + ":" + shove.by, by: shove.by });
          }
        }
        if (r.steer && t >= r.shoveLockUntil && t >= r.stumbleUntil && t >= r.stunUntil && r.rocketUntil === 0) r.u = Math.max(-1, Math.min(1, r.u + r.steer * RULES.sideSpeed * DT));
      }

      // 날아온 솜사탕.
      for (const shot of this.shots) {
        if (shot.target !== r.id || shot.hitTick !== t) continue;
        const kind = shot.kind || "floss";
        const hitType = kind === "floss" ? "candyHit" : "itemHit";
        if (r.fallUntil > 0 || r.rocketUntil > 0 || t < r.immuneUntil) this.emit(ev, hitType, r, t, { ref: "s" + shot.id, from: shot.from, item: kind, hit: false });
        else if (this.shielded(r, t)) this.spendShield(r, t, ev, "s" + shot.id);
        else if (kind !== "floss") {
          r.immuneUntil = t + RULES.flossImmune;
          this.emit(ev, hitType, r, t, { ref: "s" + shot.id, from: shot.from, item: kind, hit: true });
          this.afflict(r, t, kind === "top" ? "confuse" : "stun", ev, "s" + shot.id, kind === "coconut" ? RULES.coconutStunTicks : kind === "battery" ? RULES.batteryStunTicks : 0);
          if (kind === "coconut") r.tumbleUntil = t + RULES.coconutStunTicks;
        } else {
          r.v = Math.max(RULES.stumbleSpeed, r.v - RULES.flossSlow);
          r.flow = Math.max(0, r.flow - RULES.flossFlow);
          r.immuneUntil = t + RULES.flossImmune;
          r.staggerUntil = t + RULES.flossStagger;
          this.emit(ev, "candyHit", r, t, { ref: "s" + shot.id, from: shot.from, item: kind, hit: true });
        }
      }

      // 터진 폭탄. 휘말린 토끼는 그 틱을 시작할 때 한 번 정해 두었다(detonate).
      // 던지는 아이템과 달리 "맞은 뒤 3초 보호"를 따지지도 주지도 않는다. 3~5초 동안 보이는 것이라 몰아 맞는 일이 아니고,
      // 보호를 주면 폭탄에 맞은 앞쪽 무리가 뒤 순위의 코코넛·건전지를 3초 동안 안 맞게 되어 최하위 승률이 내려간다(2026-12-19 실측).
      for (const bomb of this.bombs) {
        if (bomb.boomTick !== t || !bomb.hits || !bomb.hits.includes(r.id)) continue;
        const ref = "b" + bomb.id;
        if (r.fallUntil > 0 || r.rocketUntil > 0) this.emit(ev, "itemHit", r, t, { ref, from: bomb.from, item: "bomb", hit: false });
        else if (this.shielded(r, t)) this.spendShield(r, t, ev, ref);
        else {
          this.emit(ev, "itemHit", r, t, { ref, from: bomb.from, item: "bomb", hit: true });
          this.afflict(r, t, "stun", ev, ref);
          // 폭심(bomb.s)을 기준으로 전후로만 민다: 뒤에 있으면 뒤로, 앞에 있으면 앞으로(좌우 밀림은 없다). 가운데에 가까울수록 세다
          const away = r.s - bomb.s, near = 1 - 0.5 * Math.min(1, Math.abs(away) / RULES.bombReach);
          Phys.impulse(r, (away > 0 ? RULES.bombPushFront : RULES.bombPushBack) * near);
        }
      }

      const edge = input.jump && !r.held;
      r.held = input.jump;
      if (edge) {
        // 음주: 누른 점프가 몇 틱 늦게 나간다. 늦는 정도는 시드·토끼·틱으로만 정해진다.
        const late = t < r.drunkUntil ? Base.hash(this.seed, r.order, t) % (RULES.drunkDelay + 1) : 0;
        r.jumpFrom = t + late;
        r.bufferTick = t + late + RULES.bufferTicks;
      }

      // 구덩이에 빠져 있는 동안은 아무것도 못 한다.
      if (r.fallUntil > 0) {
        if (t < r.fallUntil) return;
        r.fallUntil = 0;
        r.s = r.respawnS;
        r.y = 0; r.vy = 0; r.v = RULES.fallSpeed;
        r.grounded = true; r.bufferTick = -1; r.coyote = 0;
        this.emit(ev, "respawn", r, t);
      }

      // 미끄럼틀 위에서는 아이템을 쓰지 못한다(사용자 결정 2026-12-26). 누른 것은 버린다.
      const sliding = !!this.course.terrain && (terrainAt(this.course, r.s) || {}).type === "slide";
      if ((input.item || r.pendingItem) && r.item && r.rocketUntil === 0 && t >= r.stunUntil && !sliding) this.useItem(r, t, ctx, ev);
      r.pendingItem = false;

      const obstacles = this.stageList(r);   // 이 토끼의 레인이 보는 장애물 목록(레인별 난이도. 3단계면 코스의 목록 그대로다)

      // 어깨싸움: 틱을 시작할 때 정해진 밀림을 받는다.
      if (ctx.bump) {
        Phys.impulse(r, ctx.bump);
        this.hit(r, t, ev);
        // ref 를 실어 두어야 되돌리기에서 같은 사건으로 알아본다(다시 내보내지 않는다).
        this.emit(ev, "jostle", r, t, { ref: "j" + t + ":" + ctx.bumpBy, by: ctx.bumpBy, push: ctx.bump });
      }

      // 당근 로켓: 정해진 높이와 속도로 모든 것을 넘어간다.
      if (r.rocketUntil > 0) {
        const over = t >= r.rocketUntil;
        if (over && (this.landingClear(r, t) || t >= r.rocketUntil + RULES.rocketExtraTicks)) {
          r.rocketUntil = 0;
          r.ghost = true;
          r.grounded = false; r.vy = 0; r.airTicks = RULES.tapMaxTicks + 1; r.cut = true; r.airV = r.v;
        } else {
          r.v = RULES.rocketSpeed; r.y = RULES.rocketHeight; r.vy = 0; r.grounded = false;
          r.s += r.v * DT;
          while (r.oi < obstacles.length && obstacles[r.oi].end <= r.s - HALF) { r.oi += 1; r.dirty = false; r.ghostObs = -1; }
          if (r.oi < obstacles.length && obstacles[r.oi].s < r.s + HALF) r.dirty = true;
          this.afterMove(r, t, r.v, ev);
          return;
        }
      }

      // 띠 방해물: 돌풍(느려짐), 안개(음주), 땡볕(탈진).
      let gust = false;
      for (const h of this.hazards) {
        if (!h.band || t < h.start || t >= h.end || !h.lanes.includes(r.lane) || r.s < h.s || r.s > h.sEnd) continue;
        if (r.hz[h.id] === 1) continue;
        if (r.hz[h.id] === undefined && this.shielded(r, t)) { this.spendShield(r, t, ev, "h" + h.id); r.hz[h.id] = 1; continue; }
        const first = r.hz[h.id] === undefined;
        r.hz[h.id] = 2;
        if (h.type === "gust") gust = true;
        else if (first) this.afflict(r, t, h.type === "mist" ? "drunk" : "tired", ev, "h" + h.id);
      }

      // 전진 속도.
      const stumbling = t < r.stumbleUntil;
      const stunned = t < r.stunUntil;
      const locked = stunned || t < r.slipUntil;
      const halting = t < r.haltUntil;
      let target = halting ? RULES.haltSpeed : RULES.stumbleSpeed;
      // 땅에 있으면 바로 멈춘다. 공중에서 걸린 스턴은 착지하는 틱에 여기서 멈춘다(뜬 동안의 전진은 이륙 때 정한 airV 다).
      if (halting && (stumbling || stunned) && r.grounded) { r.v = Math.min(r.v, RULES.haltSpeed); r.halted = true; }
      else if (r.halted && r.v >= RULES.stumbleSpeed) r.halted = false;
      if (!stumbling && !stunned) {
        const cap = t < r.tiredUntil ? Math.min(ctx.cap, RULES.tiredCap) : ctx.cap;
        target = RULES.baseSpeed + RULES.flowStep * Math.min(r.flow, cap) + ctx.slip;
        if (t < r.candyUntil) target += RULES.candyBoost;
        if (t < r.rageUntil) target += RULES.rageBoost;
        if (t < r.slowUntil) target -= RULES.diceSlow;
        if (gust) target -= RULES.gustSlow;
        // 방향키와 지형. ↑ 는 새로 누른 순간 짧은 가속(사다리에서는 오르기라 가속이 나가지 않는다), ↓ 는 누르는 동안 감속.
        const zone = terrainAt(this.course, r.s);
        const kind = zone ? zone.type : "";
        if (input.up && !r.upHeld && kind !== "ladder" && t >= r.dashReady) { r.dashUntil = t + RULES.dashTicks; r.dashReady = t + RULES.dashWait; this.emit(ev, "dash", r, t); }
        const dashing = t < r.dashUntil;
        if (dashing) target += RULES.dashBoost;
        if (kind === "climb" && !dashing) target -= RULES.climbSlow;
        if (kind === "curve" && r.steer !== zone.dir) target -= RULES.curveSlow;
        if (input.down && r.grounded) target = Math.max(RULES.minAirSpeed, target - RULES.brakeSlow);
        if (kind === "decks" && r.grounded && r.y <= 0) target -= RULES.deckSlow;   // 발판 구간의 아래층
        if (kind === "ladder") target = input.up ? RULES.ladderFast : RULES.ladderSlow;
        target = Math.min(RULES.maxSpeed, target);   // 분노도 이 상한 안에서 합친다. 상한 밖에서 더하면 1,000판 최하위 승률이 7.5→7.2%(기준 8%)로 내려가 되돌렸다 — 사용자 결정 대기
      }
      r.upHeld = !!input.up; r.downHeld = !!input.down;
      // 미끄럼틀(지형 slide): 바닥에 마찰이 없다. 속도는 목표 속도로 끌려가지 않고(줄지 않는다) 경사가 당기는 만큼(pull) 계속 붙는다. 상한은 maxSpeed.
      // 구간을 나온 뒤에도 붙은 속도는 관성으로 천천히 빠진다(glide). 넘어지거나 스턴에 걸리면 평소대로 멈춘다.
      const ground = !stumbling && !stunned ? terrainAt(this.course, r.s) : null;
      if (ground && ground.type === "slide") { r.v = Math.min(RULES.maxSpeed + RULES.slideOver, Math.max(r.v, RULES.stumbleSpeed) + ground.pull * DT); r.glide = true; r.halted = false; r.ramp = !!ground.lift; r.rampLeft = ground.lift ? ground.end - r.s : 0; if (!ground.lift) r.rampPush = false; }
      else {
        // 스키점프: 끝이 위로 휜 미끄럼틀(lift 가 있는 구간)을 땅에 붙은 채 끝까지 타면 달려온 속도로 날아오른다(발판이 튕겨 주는 것이 아니다).
        // 뜨는 세기는 속도에 비례한다. 도약대 끝에서 점프를 누르고 있으면 더 크게 뜬다. 나는 동안은 중력이 약하고(skiGravity) 속도가 줄지 않는다.
        if (r.ramp && r.grounded && !stumbling && !stunned && r.s < this.course.length) {
          const push = !!input.jump || r.rampPush;
          r.rampPush = false;
          r.airTicks = RULES.tapMaxTicks + 1; r.released = !input.jump; r.tumble = false; r.bufferTick = -1; r.coyote = 0;
          r.airV = Math.max(r.v, RULES.minAirSpeed);
          r.tramp = false; r.padJump = false; r.cut = true; r.ski = true;
          Phys.launch(r, r.v * (push ? RULES.skiPush : RULES.skiLift));
          if (push) r.flow = Math.min(RULES.flowMax, r.flow + 1);
          this.emit(ev, "jump", r, t, { ski: true, push });
        } else if (r.grounded) r.ski = false;
        r.ramp = false; r.rampPush = false;
        if (r.glide && (stumbling || stunned || r.v <= target)) r.glide = false;
        // 상한(maxSpeed)을 넘은 속도는 미끄럼틀을 나오자마자 평소 마찰로 빨리 빠진다(풀이가 통과를 확인한 속도 범위는 상한까지다. 구간 뒤 TERRAIN_OUT 안에서 상한 아래로 돌아온다). 그 아래는 관성으로 천천히 빠진다. 공중에서도 같다.
        const over = r.v > RULES.maxSpeed || (!r.grounded && r.airV > RULES.maxSpeed);
        if (over && !r.grounded && !r.ski) r.airV = Math.max(RULES.maxSpeed, r.airV - RULES.accel * DT);
        Phys.drive(r, target, !stumbling && !stunned && r.halted ? RULES.haltKick : RULES.accel, DT, t < r.slipUntil ? RULES.slipGrip : r.glide && !over ? RULES.glideGrip : 1);
      }

      // 수직 운동.
      let landed = false;
      const tumbling = r.tumble;
      // 다층 발판: 위층에 서 있다가 발판이 끝나면 떨어지기 시작한다. 바닥 높이는 "위에서 내려온 때의 발판 위"만 위층이다(밑으로 지나가면 걸리지 않는다).
      const deckZone = this.course.terrain ? terrainAt(this.course, r.s) : null;
      const deckHere = deckAt(deckZone, r.s);
      if (r.grounded && r.y > 0 && !deckHere) { r.grounded = false; r.vy = 0; r.airV = Math.max(r.v, RULES.minAirSpeed); r.cut = true; r.airTicks = RULES.tapMaxTicks + 1; r.tramp = false; r.padJump = false; }
      const floor = deckHere && r.y >= deckZone.h - 0.05 ? deckZone.h : 0;
      if (r.grounded) {
        const pit = this.pitUnder(r, t);
        r.coyote = pit ? r.coyote + 1 : 0;
        if (pit && r.coyote > RULES.coyoteTicks) { this.startFall(r, t, pit, ctx, ev); return; }
        const rampGuard = r.ramp && r.rampLeft <= r.v * RULES.rampGuardSec;   // 도약대 끝이 가깝다: 일반 점프는 내지 않고 끝에서 스키점프로 보낸다
        // 삼킨 점프를 같은 틱 값으로 push 로 기억한다(입력 가장자리에서 읽으면 한 틱 늦은 rampLeft 라 경계 띠에서 push 가 소실됐다 — R52 부분 리뷰)
        if (rampGuard && r.bufferTick >= t && t >= r.jumpFrom && !locked) r.rampPush = true;
        const deckZoneNow = this.course.terrain ? terrainAt(this.course, r.s) : null;
        const onLadder = (deckZoneNow || {}).type === "ladder";   // 사다리에서는 뛰지 못한다(누른 점프는 버린다)
        if (r.bufferTick >= t && t >= r.jumpFrom && !locked && !rampGuard && !onLadder) {
          r.airTicks = 0;
          r.released = !input.jump;
          r.tumble = false;
          r.bufferTick = -1;
          r.coyote = 0;
          // 뜬 동안의 전진 속도는 이륙하는 순간에 정해진다(아래 "전진" 참고).
          r.airV = Math.max(r.v, RULES.minAirSpeed);
          const pad = obstacles[r.oi] && obstacles[r.oi].type === "tramp" && r.s >= obstacles[r.oi].s && r.s <= obstacles[r.oi].end;
          if (pad) {
            r.tramp = true; r.padJump = true; r.cut = true; Phys.launch(r, RULES.trampSpeed);
            r.padId = obstacles[r.oi].id;
            r.flow = Math.min(RULES.flowMax, r.flow + 2);
            this.emit(ev, "trampoline", r, t, { ref: "o" + obstacles[r.oi].id });
          } else if (t < r.bigJumpUntil) {
            // 주사위 3: 다음 점프 한 번이 트램펄린과 같은 세기로 나간다(높이를 깎지 못한다). 흐름은 주지 않는다.
            r.bigJumpUntil = 0;
            r.tramp = true; r.padJump = false; r.cut = true; Phys.launch(r, RULES.trampSpeed);
            this.emit(ev, "jump", r, t, { big: true });
          } else if (r.y <= 0 && deckPadAt(deckZoneNow, r.s)) {
            // 다층 발판의 도약 표시에서 뛰었다: 위층까지 뜬다(높이를 깎지 못한다)
            r.tramp = true; r.padJump = false; r.cut = true; Phys.launch(r, RULES.deckLaunch);
            this.emit(ev, "jump", r, t, { deck: true });
          } else {
            r.tramp = false; r.padJump = false; r.cut = false; Phys.launch(r, RULES.jumpSpeed);
            this.emit(ev, "jump", r, t);
          }
        }
      }
      if (!r.grounded) {
        r.airTicks += 1;
        if (!input.jump) r.released = true;
        if (!r.cut && t < r.confuseUntil) {
          // 혼란: 끝까지 누르고 있으면 짧은 점프, 일찍 떼면 긴 점프가 된다.
          // 짧은 점프는 평소에 가장 늦게 뗀 짧은 점프와 같은 궤적이다(그래야 창틀·고리의 위 살 밑으로 지나간다).
          if (r.airTicks >= RULES.tapMaxTicks) { if (!r.released) r.vy = Math.min(r.vy, lateCutSpeed(r.y)); r.cut = true; }
        } else if (!r.cut) {
          if (r.airTicks > RULES.tapMaxTicks) r.cut = true;
          else if (r.airTicks >= RULES.tapMinTicks && r.released) {
            // 늦게 떼도(4~6틱 누름) 꼭대기가 가장 빨리 뗀 짧은 점프보다 높아지지 않게 누른다.
            // 이렇게 하지 않으면 늦게 뗀 점프가 0.15~0.4m 더 떠서 창틀·고리의 위 살에 걸린다.
            r.vy = Math.min(r.vy, r.airTicks === RULES.tapMinTicks ? RULES.tapCutSpeed : lateCutSpeed(r.y));
            r.cut = true;
          }
        }
        // 풍선 다발은 내려올 때만 중력을 줄인다(뜨는 높이는 그대로, 더 멀리 간다).
        if (Phys.fall(r, r.ski ? RULES.skiGravity : t < r.balloonUntil && r.vy <= 0 ? RULES.balloonGravity : RULES.gravity, DT, floor)) {
          // 위층 발판에 내려앉았다: 발판마다 한 번 흐름 +1
          if (floor > 0 && r.deckOn !== deckHere.s) { r.deckOn = deckHere.s; r.flow = Math.min(RULES.flowMax, r.flow + 1); this.emit(ev, "deck", r, t, { ref: "d" + deckHere.s }); }
          // 보호는 푸딩을 실제로 밟고 뛴 점프에만 준다(주사위 3 큰 점프는 같은 세기지만 푸딩이 아니다 — R43 P8-1).
          if (r.tramp && r.padJump) r.padGuardUntil = t + RULES.padGuard;
          r.padJump = false;
          r.tramp = false; r.tumble = false; r.ghost = false;
          landed = true;
          if (r.haltPending) { r.stunUntil = t + r.haltPending; r.haltUntil = r.stunUntil; r.haltPending = 0; }
          this.emit(ev, "land", r, t);
        }
      }

      // 전진. 스스로 뛴 점프는 최저 속도를 보장해 넘어진 직후에도 구덩이를 넘을 수 있다.
      // 착지하는 틱까지 공중으로 친다(미리 계산한 궤적과 같은 거리).
      // 뜬 동안에는 이륙할 때의 속도로만 간다: 점프 거리가 뛰는 순간에 정해져야 코스 검사(arc)와 실제가 같고,
      // 사람도 뛴 뒤에 생긴 일(사탕, 돌풍, 흐름)로 착지 자리가 바뀌지 않는다. 달리는 속도(v)는 그동안에도 계속 변해 착지한 뒤에 쓰인다.
      const speed = (!r.grounded || landed) && !tumbling ? (r.airV || Math.max(r.v, RULES.minAirSpeed)) : r.v;
      const before = r.s;
      Phys.advance(r, speed, DT, RULES.pushDrag);

      // 뒤로 밀리다가 이미 지나온 장애물에 등이 닿으면 거기서 멈춘다(지나온 것을 거꾸로 뚫고 가지 않게).
      if (r.s < before && r.oi > 0) {
        const back = obstacles[r.oi - 1];
        const solid = back.type !== "pit" && back.type !== "tramp" && (back.type !== "spinner" || (t + back.phase) % SHAPES.spinner.period < SHAPES.spinner.block);
        if (solid && r.s - HALF < back.end && hitPart(back, r.y)) { r.s = back.end + HALF; r.push = 0; }
      }

      if (landed) {
        const pit = this.pitUnder(r, t);
        if (pit) { this.startFall(r, t, pit, ctx, ev); return; }
      }

      // 코스에 고정된 장애물.
      const immune = stumbling || stunned || r.ghost || t < r.padGuardUntil;
      while (r.oi < obstacles.length) {
        const o = obstacles[r.oi];
        if (o.off) {
          // 이 레인에서는 덜어낸 자리다(레인별 난이도). 걸리지 않고 지나가기만 한다. 정해진 비율로 깨끗한 통과처럼 흐름이 붙는다(사건은 내지 않는다).
          if (r.s - HALF < o.end) break;
          if (o.credit && !immune) r.flow = Math.min(RULES.flowMax, r.flow + 1);
          r.oi += 1; r.dirty = false; r.ghostObs = -1;
          continue;
        }
        if (o.type === "pit") {
          if (r.s >= o.end) { this.passStatic(r, t, o, ev, ctx, immune); continue; }
          break;
        }
        if (r.s - HALF >= o.end) { this.passStatic(r, t, o, ev, ctx, immune); continue; }
        if (o.type !== "tramp" && r.s + HALF > o.s) {
          const blocking = o.type !== "spinner" || (t + o.phase) % SHAPES.spinner.period < SHAPES.spinner.block;
          // 고리와 벽은 몸이 닿는 틱마다 그 레인의 것이 부서진다. 방울로 막았든, 넘어짐·스턴 중이든,
          // 한 번 걸린 뒤 지나가는 중이든(ghostObs) 같다. 멀쩡한 것을 뚫고 가는 장면을 어느 경로에서도 만들지 않는다.
          if ((o.type === "ring" || o.type === "wall") && hitPart(o, r.y) && !r.broke.includes(o.id)) r.broke.push(o.id);
          // 넘어짐·스턴 중에 닿은 장애물은 끝까지 그냥 지나간다(겹쳐 있는 도중에 면역이 풀려 다시 걸리지 않게).
          if (immune) { r.dirty = true; r.ghostObs = o.id; }
          else if (r.ghostObs !== o.id && blocking) {
            const part = hitPart(o, r.y);
            if (part) {
              r.ghostObs = o.id;
              r.dirty = true;
              this.strike(r, t, ctx, ev, "o" + o.id, o.type === "ring" ? "break" : part === 2 || o.type === "arch" ? "bonk" : o.type === "wall" ? "bounce" : "trip");
            }
          }
        }
        break;
      }

      // 경기 중 생긴 방해물.
      for (const h of this.hazards) {
        if (h.band || r.hz[h.id] === 3) continue;
        if (h.type !== "ram" && h.lanes[0] !== r.lane) continue;
        const ref = "h" + h.id;
        if (h.type === "meteor") {
          if (t === h.start && r.s + HALF > h.s && r.s - HALF < h.sEnd && r.y < RULES.bodyHeight) {
            r.hz[h.id] = 1;
            if (!immune) this.strike(r, t, ctx, ev, ref);
          }
          continue;
        }
        if (t < h.start || t >= h.end) continue;
        if (r.s - HALF >= h.sEnd) {
          if (r.hz[h.id] === undefined && h.type === "drop") {
            r.flow = Math.min(RULES.flowMax, r.flow + 1);
            r.clears += 1;
            this.emit(ev, "clear", r, t, { ref });
          }
          r.hz[h.id] = 3;
          continue;
        }
        if (r.s + HALF <= h.s || r.hz[h.id] === 1) continue;
        if (immune) { r.hz[h.id] = 1; continue; }
        if (h.type === "ram" && r.vy < 0 && r.y >= h.h1 && r.y <= h.h1 + RULES.stompBand) {
          // 내려오면서 머리를 밟았다.
          r.hz[h.id] = 3;
          r.vy = RULES.stompBounce;
          r.flow = Math.min(RULES.flowMax, r.flow + 2);
          this.emit(ev, "bossStun", r, t, { ref });
          continue;
        }
        if (Phys.blocksAt(r.y, r.height, h.h0, h.h1)) {
          r.hz[h.id] = 1;
          // 떨어진 가로대도 코스의 가로대처럼 머리를 찧는다.
          if (h.type !== "banana") this.strike(r, t, ctx, ev, ref, h.type === "drop" && h.shape === "arch" ? "bonk" : "trip");
          else if (this.shielded(r, t)) this.spendShield(r, t, ev, ref);
          else this.afflict(r, t, "slip", ev, ref);
        }
      }

      this.afterMove(r, t, speed, ev);
    }

    // 풍선 줄과 결승선.
    // 폭이 있는 맵에서 토끼가 선 자리. 0 = 고유 구역, 그 밖에는 공유구역 번호 + 1(공유구역 i 는 레인 i 와 오른쪽 이웃 사이, 맨 끝 레인의 오른쪽은 맨 앞 레인의 왼쪽과 같은 띠다).
    seatOf(r) {
      if (r.u > 0.5) return r.lane + 1;
      if (r.u < -0.5) return (r.lane > this.laneFirst ? r.lane - 1 : this.laneFirst + this.laneCount - 1) + 1;
      return 0;
    }

    // 어깨싸움: 같은 공유구역에 앞뒤로 가까이 든 두 토끼 가운데 뒤쪽이 제 고유 구역으로 밀려난다. 그 틱의 자리로 한 번만 정한다.
    // 여기서는 정하기만 하고(this.shoved 에 다음 틱 몫으로 적는다) 밀어내는 것은 다음 틱의 advance 가 한다.
    // 이렇게 해야 늦은 입력으로 그 토끼를 되돌려 다시 계산할 때도 같은 밀림이 다시 일어난다(여기서 u 를 직접 고치면 되돌릴 때 밀림과 사건이 사라진다 — R53 F3).
    shoulder(t) {
      const inBand = this.runners.filter(r => !r.out && r.finishTime === null && t >= r.bandUntil && this.seatOf(r) > 0);
      const busy = new Set();
      for (let i = 0; i < inBand.length; i++) for (let j = i + 1; j < inBand.length; j++) {
        const a = inBand[i], b = inBand[j];
        if (busy.has(a.id) || busy.has(b.id) || this.seatOf(a) !== this.seatOf(b) || Math.abs(a.s - b.s) > RULES.bandReach) continue;
        const back = a.s < b.s || (a.s === b.s && a.order > b.order) ? a : b, front = back === a ? b : a;
        busy.add(a.id); busy.add(b.id);
        this.shoved.set(back.id + ":" + (t + 1), { u: back.u > 0 ? 0.45 : -0.45, by: front.id });
        this.shoved.set(front.id + ":" + (t + 1), { by: null });
      }
      // 되돌릴 수 있는 범위를 넘긴 기록은 지운다
      if (t % HZ === 0) for (const key of this.shoved.keys()) if (Number(key.slice(key.lastIndexOf(":") + 1)) < t - 2 * RULES.lateTicks) this.shoved.delete(key);
    }

    afterMove(r, t, speed, ev) {
      const rows = this.course.itemRows;
      // 줄기둥: 지나는 순간 선 자리가 막혀 있으면 걸린다(뛰어넘지 못한다). 넘어짐·스턴·무적·로켓 중에는 그냥 지난다.
      const gates = this.course.gates;
      while (gates && r.gi < gates.length && r.s >= gates[r.gi].s) {
        const g = gates[r.gi], seat = this.seatOf(r);
        const blocked = seat === 0 ? g.own[r.lane] : g.band[seat - 1];
        const free = t < r.stumbleUntil || t < r.stunUntil || r.ghost || r.rocketUntil !== 0 || t < r.immuneUntil;
        if (blocked && !free) this.strike(r, t, this.ctxNow.get(r.id), ev, "g" + g.id, "trip");
        else if (!blocked) { r.flow = Math.min(RULES.flowMax, r.flow + 1); r.clears += 1; this.emit(ev, "clear", r, t, { ref: "g" + g.id }); }
        r.gi += 1;
      }
      // 폭이 있는 맵의 풍선 줄: 고유 자리의 풍선은 그 레인의 것이고, 공유구역의 풍선은 먼저 닿은 한 명만 받는다(들고 있는 사람이 닿으면 풍선은 남는다).
      if (this.course.side) {
        const pts = this.pickPoints;
        while (r.pi < pts.length && r.s >= pts[r.pi].s) {
          const pt = pts[r.pi], seat = this.seatOf(r), key = pt.row * 16 + pt.seat;
          // 그 풍선의 자리에 선 토끼만 받는다(줄 한 번에 한 개, 들고 있으면 못 받는다)
          // 한 줄에서는 한 번만 받는다: 띠 풍선을 받고 바로 쓴 뒤 같은 줄의 고유 풍선을 또 받지 못한다(R54 F2)
          if (seat === pt.seat && !r.item && r.gotRow !== pt.row) {
            const taker = seat === 0 ? undefined : this.bandTaken.get(key);
            if (taker === undefined || taker === r.id) {
              const c = this.ctxNow.get(r.id);
              const pos = (c.rank + 0.5) / c.count;
              const tier = pos < 0.25 ? 0 : pos < 0.625 ? 1 : 2;
              const row = (seat ? RULES.bandTable : RULES.itemTable)[tier];
              const item = RULES.itemNames[Base.pickWeighted(row, Base.hash(this.seed ^ 0x3c6ef372, seat === 0 ? r.order : 100 + seat, pt.row) / 4294967296)];
              r.item = item;
              r.gotRow = pt.row;
              if (seat) this.bandTaken.set(key, r.id);
              this.emit(ev, "pickup", r, t, { ref: "r" + pt.row + (seat ? "b" + (seat - 1) : ""), item, band: seat ? seat - 1 : undefined });
            }
          }
          r.pi += 1;
          if (pt.last) r.ri = pt.row + 1;
        }
      }
      while (!this.course.side && r.ri < rows.length && r.s >= rows[r.ri]) {
        if (!r.item) {
          let item = r.rolled[r.ri];
          if (item === undefined) {
            const c = this.ctxNow.get(r.id);
            const pos = (c.rank + 0.5) / c.count;
            const row = RULES.itemTable[pos < 0.25 ? 0 : pos < 0.625 ? 1 : 2];
            // 추첨은 시드·토끼·풍선 줄 번호로만 정한다. 함께 쓰는 난수를 소비하면 늦은 입력으로 되돌려
            // 다시 계산할 때 한 번 더 뽑게 되어, 그 뒤 모든 토끼의 아이템이 달라진다.
            item = RULES.itemNames[Base.pickWeighted(row, Base.hash(this.seed ^ 0x3c6ef372, r.order, r.ri) / 4294967296)];
            r.rolled[r.ri] = item;
          }
          r.item = item;
          this.emit(ev, "pickup", r, t, { ref: "r" + r.ri, item });
        }
        r.ri += 1;
      }
      if (r.s >= this.course.length) {
        r.finishTime = (t + 1) * DT - (r.s - this.course.length) / Math.max(speed, 0.1);
        r.finishTick = t;
        this.emit(ev, "finish", r, t, { ref: "goal" });
      }
    }

    // ── 한 틱 ──

    // inputs[id] = { jump: 누르고 있는가, item: 이번 틱에 눌렀는가 }. 빠진 참가자는 직전 상태를 유지한다.
    step(inputs) {
      if (this.phase === "finished" && !this.options.continueAfterWin) return this.events;
      if (this.phase === "countdown") {
        this.countdownLeft -= 1;
        if (this.countdownLeft <= 0) this.phase = "racing";
        return this.events;
      }
      const t = this.tick;
      this.sortedNow = this.order();
      this.ctxNow = this.context(this.sortedNow);
      const tickEvents = [];
      this.detonate(t);
      for (const r of this.runners) {
        if (r.out || r.finishTime !== null) continue;
        const given = inputs && inputs[r.id];
        const input = { jump: given ? !!given.jump : r.held, item: !!(given && given.item), x: given && given.x !== undefined ? (given.x < 0 ? -1 : given.x > 0 ? 1 : 0) : r.steer, up: given ? !!given.up : r.upHeld, down: given ? !!given.down : r.downHeld };
        const ctx = this.ctxNow.get(r.id);
        this.activeNow = this.sortedNow.filter(x => !x.out && x.finishTime === null);
        this.entryNow = { tick: t, state: null, input, ctx, active: this.activeNow };
        if (this.options.history) {
          this.entryNow.state = cloneRunner(r);
          this.history.push(r.id, this.entryNow);
        }
        const ev = [];
        this.advance(r, t, input, ctx, ev);
        this.record(r, ev, tickEvents);
      }
      if (this.course.side) this.shoulder(t);
      this.applyGlobal(tickEvents, t);
      this.tick = t + 1;
      this.schedule(this.tick);
      this.settle();
      return tickEvents;
    }

    // 이번 틱에 터지는 폭탄의 자리와 휘말리는 토끼를 틱을 시작할 때의 자리로 한 번만 정한다.
    // 한 토끼를 되돌려 다시 계산해도 그 틱에 정해진 것은 바꾸지 않는다(아이템 명중·어깨싸움과 같다).
    // 폭탄을 인 토끼가 이미 도착했거나 나갔으면 터지지 않는다.
    detonate(t) {
      for (const bomb of this.bombs) {
        if (bomb.boomTick !== t || bomb.hits) continue;
        const target = this.byId.get(bomb.target);
        bomb.hits = [];
        if (!target || target.out || target.finishTime !== null) continue;
        bomb.s = target.s; bomb.lane = target.lane;
        for (const r of this.runners) {
          if (r.out || r.finishTime !== null) continue;
          if (Math.abs(r.lane - target.lane) <= RULES.bombLanes && Math.abs(r.s - target.s) <= RULES.bombReach) bomb.hits.push(r.id);
        }
        this.events.push({ type: "bombBoom", id: null, tick: t, ref: "b" + bomb.id, target: bomb.target, from: bomb.from, s: bomb.s, lane: bomb.lane, hits: bomb.hits.slice() });
      }
    }

    record(r, ev, sink) {
      if (!ev.length) return;
      for (const e of ev) { sink.push(e); this.events.push(e); }
      if (this.options.history) this.history.log(r.id, ev, this.tick - RULES.lateTicks - 2);
    }

    applyGlobal(events, t) {
      for (const e of events) {
        if (e.type === "bossStun" && this.boss) this.boss.stunUntil = t + RULES.bossStun;
      }
    }

    // 늦게 도착한 입력. 그 토끼만 edge.tick 으로 되돌려 다시 계산한다. 되돌렸으면 true.
    applyLate(id, edge) {
      const r = this.byId.get(id);
      if (!r || !edge) return false;
      const now = this.tick;
      const h = this.history.frames(id);
      const from = edge.tick;
      const index = this.history.indexOf(id, from);
      const inWindow = this.options.history && this.phase === "racing" && Number.isInteger(from) && from < now && from >= now - RULES.lateTicks && index >= 0 && r.finishTime === null && !r.out;
      if (!inWindow) {
        // 되돌릴 수 없으면 지금 누른 것으로 처리한다.
        if (edge.jump !== undefined) { if (edge.jump && !r.held) r.bufferTick = now + RULES.bufferTicks; r.held = !!edge.jump; }
        if (edge.item) r.pendingItem = true;
        return false;
      }
      const log = this.history.events(id);
      const before = log.filter(e => e.tick < from);
      const old = log.filter(e => e.tick >= from);
      Object.assign(r, cloneRunner(h[index].state));
      // 되돌린 구간에서 이 토끼가 받았던 공유구역 풍선은 다시 계산하므로 표시를 지운다(다시 받으면 다시 적힌다)
      for (const [key, taker] of this.bandTaken) if (taker === id && Math.floor(key / 16) >= r.ri) this.bandTaken.delete(key);
      const fresh = [];
      const saved = { sorted: this.sortedNow, ctx: this.ctxNow };
      for (let i = index; i < h.length; i++) {
        const entry = h[i];
        entry.input = { jump: edge.jump === undefined ? entry.input.jump : !!edge.jump, item: entry.input.item, x: entry.input.x, up: entry.input.up, down: entry.input.down };   // 좌우 이동은 되돌리지 않는다(공유구역의 일은 그 틱의 자리로 한 번만 정한다)
        entry.state = cloneRunner(r);
        this.ctxNow = new Map([[id, entry.ctx]]);
        this.activeNow = entry.active;
        this.entryNow = entry;
        this.advance(r, entry.tick, entry.input, entry.ctx, fresh);
      }
      this.sortedNow = saved.sorted;
      this.ctxNow = saved.ctx;
      if (edge.item) r.pendingItem = true;

      // 이미 내보낸 사건과 비교해 사라진 것은 취소하고 새로 생긴 것만 내보낸다.
      const out = Base.diffEvents(old, fresh, id, now - 1);
      this.history.setEvents(id, before.concat(fresh));
      for (const e of out) this.events.push(e);
      this.applyGlobal(out, now - 1);
      this.resetSides(id);
      this.settle();
      return true;
    }

    // ── 방해물 ──

    roadClear(a, b, lane) {
      if (b > this.course.length - 8) return false;
      const m = RULES.hazardRoad;
      for (const o of this.course.obstacles) {
        if (o.end < a - m) continue;
        if (o.s > b + m) break;
        return false;
      }
      for (const row of this.course.itemRows) if (row > a - 1 && row < b + 1) return false;
      for (const h of this.hazards) {
        if (h.band) continue;
        if (lane !== -1 && h.type !== "ram" && h.lanes[0] !== lane) continue;
        if (h.sEnd > a - m && h.s < b + m) return false;
      }
      return true;
    }

    findRoad(at, len, lane) {
      for (let shift = 0; shift <= 10; shift++) {
        const a = Math.round((at + shift) * 20) / 20;
        if (this.roadClear(a, a + len, lane)) return a;
      }
      return null;
    }

    spawn(type, fields, t, warn, life) {
      // 레인별 난이도: 그 방해물이 걸치는 레인의 단계에 따라 예고 시간이 줄어든다(4·5단계). 단계를 주지 않은 경기는 그대로다.
      if (this.staged) warn = Math.max(ticks(0.3), Math.round(warn * this.warnScale(fields.lanes)));
      const h = Object.assign({ id: this.hazardSeq++, type, warnFrom: t, start: t + warn, end: t + warn + life }, fields);
      this.hazards.push(h);
      this.events.push({ type: "hazardWarn", id: null, tick: t, ref: "h" + h.id, hazard: type });
      return h;
    }

    schedule(t) {
      const racing = this.order().filter(r => !r.out && r.finishTime === null);
      if (!racing.length) return;
      const lead = racing[0];

      if (!this.boss && this.options.hazards && lead.s >= RULES.bossFrom) {
        this.boss = { active: true, s: lead.s + 8, lane: lead.lane, mode: "hover", stunUntil: 0 };
        this.events.push({ type: "bossAppear", id: null, tick: t });
      }
      if (this.boss) {
        this.boss.s = lead.s + 8;
        this.boss.lane = lead.lane;
        if (t >= this.boss.stunUntil && this.boss.mode === "stun") this.boss.mode = "hover";
        if (t < this.boss.stunUntil) this.boss.mode = "stun";
      }
      if (!this.climax && (lead.s >= RULES.climaxFrom || (lead.s >= RULES.bossFrom && racing.length > 1 && lead.s - racing[1].s <= RULES.climaxGap))) {
        this.climax = true;
        this.events.push({ type: "climax", id: null, tick: t });
      }
      for (const h of this.hazards) {
        if (t === h.start) this.events.push({ type: "hazardStart", id: null, tick: t, ref: "h" + h.id, hazard: h.type });
      }
      this.hazards = this.hazards.filter(h => t < h.end + HZ);
      this.shots = this.shots.filter(x => t < x.hitTick + HZ);
      this.bombs = this.bombs.filter(x => t < x.boomTick + HZ);

      if (!this.options.hazards || t < this.nextHazard) return;
      let interval = RULES.hazardSteps[0][1];
      for (const [from, every] of RULES.hazardSteps) if (t * DT >= from) interval = every;
      if (this.climax) interval = RULES.hazardClimax;
      this.nextHazard = t + ticks(interval);

      const rng = this.hazardRng;
      const bossReady = this.boss && t >= this.boss.stunUntil;
      const weights = RULES.hazardMix[bossReady ? 1 : 0].map(([name, w]) => [name, name === "ram" && this.lastHazard === "ram" ? 0 : w]);
      const type = weights[Base.pickWeighted(weights.map(w => w[1]), rng())][0];

      // 겨냥할 순위. 인원이 적으면 앞쪽 확률만 쓴다.
      // 레인별 난이도: 4·5단계의 토끼를 더 자주 노린다(stageAim). 단계를 주지 않은 경기는 순위 비중 그대로다(난수도 같은 횟수만 쓴다).
      const aim = RULES.hazardRank.slice(0, racing.length);
      if (this.staged) for (let i = 0; i < aim.length; i++) aim[i] *= RULES.stageAim[racing[i].stage] || 1;
      const tgt = racing[Base.pickWeighted(aim, rng())];
      const extra = rng();
      this.lastHazard = type;

      if (type === "gust") {
        const lanes = [tgt.lane - 1, tgt.lane, tgt.lane + 1].filter(x => x >= this.laneFirst && x < this.laneFirst + this.laneCount);
        const s = tgt.s + RULES.gustAhead;
        if (s + RULES.gustLength < this.course.length) this.spawn("gust", { band: true, lanes, s, sEnd: s + RULES.gustLength, target: tgt.id }, t, RULES.gustWarn, RULES.gustTicks);
      } else if (type === "mist" || type === "sun") {
        const lanes = [tgt.lane - 1, tgt.lane, tgt.lane + 1].filter(x => x >= this.laneFirst && x < this.laneFirst + this.laneCount);
        const s = tgt.s + RULES.bandAhead;
        if (s + RULES.bandLength < this.course.length) this.spawn(type, { band: true, lanes, s, sEnd: s + RULES.bandLength, target: tgt.id }, t, RULES.bandWarn, RULES.bandTicks);
      } else if (type === "meteor") {
        const s = this.findRoad(tgt.s + Math.max(tgt.v, RULES.minAirSpeed) * RULES.meteorLead, RULES.meteorLength, tgt.lane);
        if (s !== null) this.spawn("meteor", { lanes: [tgt.lane], s, sEnd: s + RULES.meteorLength, target: tgt.id }, t, RULES.meteorWarn, RULES.meteorTicks);
      } else if (type === "drop") {
        const shape = extra < RULES.dropArchChance ? SHAPES.arch : SHAPES.hurdle;
        const s = this.findRoad(tgt.s + Math.max(tgt.v, RULES.minAirSpeed) * RULES.dropLead, shape.len, tgt.lane);
        if (s !== null) {
          this.spawn("drop", { lanes: [tgt.lane], s, sEnd: s + shape.len, h0: shape.h0, h1: shape.h1, shape: shape === SHAPES.arch ? "arch" : "hurdle", target: tgt.id }, t, RULES.dropWarn, RULES.dropTicks);
          this.boss.mode = "drop";
        }
      } else if (type === "ram") {
        const s = this.findRoad(lead.s + Math.max(lead.v, RULES.minAirSpeed) * RULES.ramLead, RULES.ramLength, -1);
        if (s !== null) {
          this.spawn("ram", { lanes: Array.from({ length: this.laneCount }, (_, i) => this.laneFirst + i), s, sEnd: s + RULES.ramLength, h0: 0, h1: RULES.ramHeight, target: lead.id }, t, RULES.ramWarn, RULES.ramTicks);
          this.boss.mode = "ram";
        }
      }
    }

    // ── 종료 판정 ──

    settle() {
      const sorted = this.order();
      this.ranks = sorted.map(r => r.id);
      if (this.winner !== null) return;
      // 입력 시각 인정을 쓰는 방에서는 되돌릴 수 있는 시간이 지난 뒤에 결승선 통과를 확정한다.
      const hold = this.options.history ? RULES.lateTicks : 0;
      const done = sorted.filter(r => r.finishTime !== null && this.tick - 1 - r.finishTick >= hold);
      if (done.length) {
        this.winner = done[0].id;
        this.reason = "goal";
      } else if (this.tick >= ticks(RULES.limit)) {
        const alive = sorted.filter(r => !r.out);
        this.winner = alive.length ? alive[0].id : null;
        this.reason = "timeout";
      } else if (sorted.every(r => r.out)) {
        this.reason = "empty";
      } else return;
      this.phase = "finished";
    }

    // ── 상태 ──

    stateOf(r, t) {
      if (r.out) return "out";
      if (r.finishTime !== null) return "done";
      if (r.fallUntil > 0) return "fall";
      if (r.rocketUntil > 0) return "rocket";
      if (t < r.stumbleUntil || t < r.tumbleUntil) return "stumble";      // tumbleUntil: 코코넛 스턴은 자세만 넘어짐이다(속도·판정은 스턴 그대로)
      if (t < r.stunUntil) return "stun";
      if (t < r.slipUntil) return "slip";
      return r.grounded ? "run" : "air";
    }

    // 화면과 봇, 네트워크가 받는 상태. events 는 직전 snapshot 이후에 생긴 것이다.
    snapshot() {
      const t = this.tick;
      const sec = x => x > 0 ? x * DT : 0;
      const events = this.events;
      this.events = [];
      return {
        tick: t,
        time: t * DT,
        phase: this.phase,
        lanes: { first: this.laneFirst, count: this.laneCount },   // 길이 가진 레인 구간(달리는 수만큼)
        bands: this.course.side ? Array.from(this.bandTaken.keys()) : undefined,   // 폭이 있는 맵: 누가 받아 간 공유구역 풍선(줄 번호 × 16 + 공유구역 번호 + 1)
        countdown: this.countdownLeft * DT,
        winner: this.winner,
        reason: this.reason,
        climax: this.climax,
        ranks: this.ranks.slice(),
        players: this.runners.map(r => ({
          id: r.id, lane: r.lane, u: r.u, s: r.s, x: r.x, y: r.y, vy: r.vy, v: r.v, push: r.push, flow: r.flow,
          state: this.stateOf(r, t),
          item: r.item,
          shield: this.shielded(r, t) ? r.shield : 0,
          shieldUntil: sec(r.shieldUntil), candyUntil: sec(r.candyUntil), balloonUntil: sec(r.balloonUntil),
          rocketUntil: sec(r.rocketUntil), immuneUntil: sec(r.immuneUntil), padGuardUntil: sec(r.padGuardUntil), staggerUntil: sec(r.staggerUntil),
          stumbleUntil: sec(r.stumbleUntil),
          rageUntil: sec(r.rageUntil),
          slipUntil: sec(r.slipUntil), stunUntil: sec(r.stunUntil), confuseUntil: sec(r.confuseUntil),
          drunkUntil: sec(r.drunkUntil), tiredUntil: sec(r.tiredUntil),
          slowUntil: sec(r.slowUntil), bigJumpUntil: sec(r.bigJumpUntil), diceRoll: r.diceRoll,
          rows: r.ri,
          broke: r.broke.slice(),
          finishTime: r.finishTime,
          ...(this.staged ? { stage: r.stage } : null)   // 레인별 난이도를 준 경기에만 싣는다
        })),
        hazards: this.hazards.filter(h => t < h.end).map(h => ({
          id: h.id, type: h.type, band: !!h.band, lanes: h.lanes.slice(), s: h.s, length: h.sEnd - h.s,
          warnFrom: h.warnFrom * DT, warnUntil: h.start * DT, activeUntil: h.end * DT,
          shape: h.shape, h0: h.h0, h1: h.h1
        })),
        boss: this.boss ? { active: true, s: this.boss.s, lane: this.boss.lane, mode: this.boss.mode, stunUntil: sec(this.boss.stunUntil) } : null,
        // 날아가는 중인 아이템(화면이 던진 토끼에서 맞을 토끼까지 그린다). 규칙은 이 값을 쓰지 않는다.
        shots: this.shots.filter(x => t <= x.hitTick).map(x => {
          const kind = x.kind || "floss";
          return { id: x.id, kind, from: x.from, target: x.target, firedAt: (x.hitTick - RULES[kind + "Delay"]) * DT, hitAt: x.hitTick * DT };
        }),
        // 얹힌 폭탄과 방금 터진 폭탄(터진 뒤 1초까지 남는다). s·lane·hits 는 터진 뒤에만 값이 있다. 규칙은 이 값을 쓰지 않는다.
        bombs: this.bombs.map(x => ({
          id: x.id, from: x.from, target: x.target, setAt: x.setTick * DT, boomAt: x.boomTick * DT,
          boomed: t > x.boomTick, s: x.s, lane: x.lane, hits: x.hits ? x.hits.slice() : []
        })),
        events
      };
    }
  }

  function createRace(options) { return new Race(options); }

  return Object.freeze({
    DT, HZ, RULES, SHAPES, PIECES, SECTIONS, terrainAt, deckAt, deckPadAt,
    random, ticks,
    arc, takeoffRanges, arcClear, needsJump, isBox, makeObstacle, hitPart, placePiece,
    solve, generateCourse, validateCourse, stageObstacles, createRace
  });
});

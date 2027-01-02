// 기준 선과 자동 조종 (advance-plan.md 2.9절, 3부).
//
// 코스마다 "기준 선"(s 마다의 목표 옆 자리)을 미리 계산한다. 자동 조종은 그 선을 따라가되, 실력 단계에 따라 반응 지연과 흔들림을 갖는다.
// 갈림길은 실력 단계와 가진 부스터 수로 고른다(낮은 단계는 언제나 긴 길). 부스터는 직선과 무거운 바닥에서 쓰고, 낮은 단계는 받는 즉시 쓴다.
// 난수는 넘겨받은 것(rnd)만 쓴다. 이 모듈은 게임을 모른다. 의존: kart/course.js, kart/drive.js(손잡이 값).
(function (root, factory) {
  const node = typeof module === "object" && module.exports;
  const api = factory(node ? require("./course.js") : root.KartCourse, node ? require("./drive.js") : root.KartDrive);
  if (node) module.exports = api;
  else root.KartLine = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (Course, Drive) {
  "use strict";

  const STEP = 2;      // 기준 선을 적어 두는 간격(m)
  const HERE = {};
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

  // 기준 선을 만든다. 굽은 길에서는 안쪽(가운데 선 길이보다 짧게 돈다)으로 붙고, 곧은 길에서는 가운데다. 조각 안에서 부드럽게 잇는다.
  //   opts.margin  가장자리에서 띄우는 거리(m, 기본 1.0)   opts.kFull  이만큼 굽으면 안쪽 끝까지 붙는다(1/m, 기본 1/40)   opts.smooth  앞뒤로 고르는 거리(m, 기본 12)
  function solve(course, opts) {
    const margin = (opts && opts.margin) || 1.0, kFull = (opts && opts.kFull) || 1 / 40, smooth = (opts && opts.smooth) || 12;
    const lines = {};
    for (const id of course.ids) {
      const e = course.edges[id], n = Math.max(2, Math.ceil(e.length / STEP) + 1), raw = new Array(n), out = new Array(n);
      for (let i = 0; i < n; i++) {
        const q = Course.at(course, id, Math.min(e.length - 1e-6, i * STEP), HERE);
        raw[i] = (q.k > 0 ? 1 : q.k < 0 ? -1 : 0) * Math.max(0, q.w / 2 - margin) * Math.min(1, Math.abs(q.k) / kFull);
      }
      const span = Math.max(1, Math.round(smooth / STEP));
      for (let i = 0; i < n; i++) {
        let sum = 0, count = 0;
        for (let j = Math.max(0, i - span); j <= Math.min(n - 1, i + span); j++) { sum += raw[j]; count++; }
        out[i] = sum / count;
      }
      lines[id] = out;
    }
    return { step: STEP, lines };
  }

  // 그 자리의 목표 옆 자리(m). side(0 왼쪽 · 1 오른쪽)는 이 조각 끝의 갈림에서 고를 길이다(갈림이 없는 조각에서는 쓰지 않는다).
  // 갈림 예고 구간의 앞(예고 길이의 절반)부터 고른 길의 가운데로 옮겨 간다.
  function target(line, course, edge, s, side) {
    const e = course.edges[edge], list = line.lines[edge];
    const x = clamp(s / line.step, 0, list.length - 1), i = Math.floor(x), f = x - i;
    let d = list[i] + (list[Math.min(list.length - 1, i + 1)] - list[i]) * f;
    if (e.fork) {
      const u = clamp((s - (e.length - e.warn * 1.5)) / (e.warn * 0.5), 0, 1);
      if (u > 0) d += (e.forkAt[side ? 1 : 0] - d) * u;
    }
    return d;
  }

  // 실력 단계 n 개(0 이 가장 숙련). 손잡이는 모두 초안이다.
  //   lag 조향 반응 지연(틱) · wobble 흔들림의 크기 · gain 선에서 벗어난 만큼 되돌리는 세기 · feed 굽은 길의 밀림을 미리 상쇄하는 정도 · look 앞을 보는 거리(m)
  //   brave 짧은 길을 고를 수 있는가 · need 짧은 길에 필요한 부스터 수 · drift 미끄러지기를 쓰는가 · hoard 부스터를 아껴 두는가(거짓이면 받는 즉시 쓴다)
  function skills(n) {
    return Array.from({ length: n }, (_, i) => {
      const u = n > 1 ? i / (n - 1) : 0;
      return { lag: Math.round(2 + 12 * u), wobble: 0.02 + 0.45 * u, gain: 0.9 - 0.4 * u, feed: 1 - 0.6 * u, look: 8 - 3 * u, brave: u < 0.4, need: u < 0.15 ? 1 : 2, drift: u < 0.55, hoard: u < 0.7 };
    });
  }

  // 갈림에서 고를 길(0 왼쪽 · 1 오른쪽): 짧은 길을 고를 수 있는 단계이고 부스터를 충분히 가졌으면 짧은 길, 아니면 긴 길
  //   extra 는 저장분 말고도 그 길에서 쓸 수 있는 부스터 수(게임이 쿨타임 부스터 같은 것을 알려 줄 때. 기본 0)
  function pickBranch(course, edge, skill, car, extra) {
    const e = course.edges[edge];
    if (!e || !e.fork) return 0;
    return skill.brave && car.stored + (extra || 0) >= skill.need ? 1 - e.safe : e.safe;
  }

  // 자동 조종이 틱 사이에 들고 다니는 값(차마다 하나)
  //   bias(m)  기준 선에서 그만큼 옆으로 비켜 달린다 · calm  참이면 미끄러지기와 부스터 쓰기를 잠깐 참는다(둘 다 게임이 앞의 장애물을 다룰 때 적는다)
  //   ready  참이면 저장분이 없어도 지금 쓸 수 있는 부스터가 있다 · extra  갈림을 고를 때 저장분에 더해 셀 부스터 수(둘 다 쿨타임 부스터가 있는 게임이 적는다)
  //   hold  참이면 부스터를 쓰지 않고 모아 둔다 · go  참이면 아래의 조건을 보지 않고 가진 것을 쓴다(빨라진 중에도 이어 쓴다).
  //         둘 다 겹쳐 쓰면 이득인 게임이 "모아서 한꺼번에 쓰기"를 스스로 정할 때 적는다(적지 않으면 이 모듈의 기본 판단대로 쓴다)
  function memo() { return { q: [], noise: 0, edge: null, side: 0, picked: false, tap: 0, dh: 0, bias: 0, calm: false, ready: false, extra: 0, hold: false, go: false }; }

  // 한 틱의 조종: { steer: -1~+1, held: 부스터 키를 누르고 있는가 }. 돌려주는 객체는 memo 안의 것을 다시 쓴다.
  //   tune 은 drive.js 의 손잡이(주지 않으면 기본값), max 는 아끼는 단계가 이만큼 모이면 쓰는 부스터 수(기본 2)
  //   m.cap 을 주면 그것이 들 수 있는 부스터 수다(그만큼 찰 때까지 미끄러진다. 주지 않으면 max 와 같다).
  //   m.minHold(틱)를 주면 미끄러지려고 누른 키를 적어도 그만큼은 누르고 있는다: 짧은 누름을 "부스터 쓰기"로 읽는 규칙(kart/boost.js 의 tap)에서,
  //   곧 그만둔 미끄러지기가 가진 부스터를 써 버리지 않게 한다(조향은 곧바로 기준 선으로 돌아가고 키만 조금 더 누른다)
  function control(car, line, course, skill, rnd, m, tune, max) {
    const P = tune || Drive.TUNE, e = course.edges[car.edge];
    const out = m.out || (m.out = { steer: 0, held: false });
    // 조각에 들어서면 우선 긴 길로 잡아 두고, 갈림 표시가 보이는 자리(here.fork)에 닿았을 때 그때 가진 부스터로 길을 고른다.
    // m.force 를 0 이나 1 로 주면 그 길로 간다(코스 검사가 두 길을 따로 재려고 쓴다)
    const forced = m.force === 0 || m.force === 1;
    if (m.edge !== car.edge) { m.edge = car.edge; m.picked = false; m.side = forced ? m.force : e.fork ? e.safe : 0; }
    const here = Course.at(course, car.edge, car.s, HERE), k = here.k;
    if (!m.picked && here.fork >= 0) { m.picked = true; if (!forced) m.side = pickBranch(course, car.edge, skill, car, m.extra); }
    // 조향: 조금 앞의 기준 선을 보고, 굽은 길의 바깥 밀림은 미리 상쇄한다. 실력에 따라 늦고 흔들린다
    // m.bias(m)를 주면 기준 선에서 그만큼 옆으로 비켜 달린다(게임이 앞의 장애물을 피하게 할 때 쓴다)
    const want = target(line, course, car.edge, Math.min(e.length, car.s + skill.look + car.v * 0.25), m.side) + (m.bias || 0);
    const feed = k * car.v * P.slipK * ((car.assist | 0) === 2 ? P.assistSlip : 1) / P.maxAngle;
    m.noise = m.noise * 0.96 + (rnd() - 0.5) * skill.wobble;
    let steer = clamp((want - car.d) * skill.gain + feed * skill.feed + m.noise, -1, 1);
    // 미끄러지기: 충분히 굽은 길에서, 안쪽 가장자리에 여유가 있을 때 안쪽으로 깊이 꺾고 키를 누른다(부스터가 가득이면 하지 않는다)
    const inside = k > 0 ? 1 : k < 0 ? -1 : 0;
    const room = here.w / 2 - car.d * inside;   // 안쪽 가장자리까지 남은 거리
    const drifting = skill.drift && !m.calm && Math.abs(k) >= P.driftMinK && car.stored < (m.cap || max || 2) && here.fork < 0 && room > 0.7;
    const keep = !drifting && m.dh > 0 && m.dh < (m.minHold || 0);   // 미끄러지기는 그만두지만 키는 아직 뗄 수 없다
    if (drifting) steer = inside * (room > 1.6 ? 1 : 0.45);   // 안쪽에 여유가 있으면 깊이, 가장자리가 가까우면 얕게 꺾는다
    m.q.push(steer);
    out.steer = m.q.length > skill.lag ? m.q.shift() : 0;
    // 부스터 쓰기: 짧게 눌렀다 뗀다(두 틱). 아끼지 않는 단계는 받는 즉시, 아끼는 단계는 무거운 바닥이거나 곧은 길에서 가득 찼을 때
    // 짧은 길로 가기로 했으면 갈림 전에는 쓰지 않고 아껴 둔다(짧은 길의 무거운 바닥에서 쓴다)
    // (아끼는 것은 갈림이 다가왔고 그 짧은 길에 무거운 바닥이 있을 때뿐이다. 그 밖에는 평소대로 쓴다)
    const saving = skill.hoard && here.fork >= 0 && m.side !== e.safe && course.edges[e.fork[1 - e.safe]].segs.some(g => g.surface === "heavy");
    // m.ready 가 참이면 저장분이 없어도 지금 쓸 수 있는 부스터가 있다(쿨타임 부스터). 그런 부스터는 아껴도 쌓이지 않으므로 아끼는 단계도 곧은 길에서 바로 쓴다
    const free = m.ready === true;
    const auto = (car.stored > 0 || free) && car.boostT <= 0 && (!skill.hoard || here.surface === "heavy" || (!saving && Math.abs(k) < 1 / 200 && (free || car.stored >= (max || 2))));
    const wantUse = m.go === true ? car.stored > 0 || free : m.hold === true ? false : auto;
    if (m.tap > 0) { m.tap -= 1; out.held = m.tap > 0; m.dh = 0; }
    else if (wantUse && !drifting && !keep && !m.calm) { m.tap = 3; out.held = true; m.dh = 0; }
    else { out.held = drifting || keep; m.dh = out.held ? m.dh + 1 : 0; }
    return out;
  }

  return { STEP, solve, target, skills, pickBranch, memo, control };
});

// 길 그래프와 리본 좌표 (advance-plan.md 2.2·2.3절, 3부).
//
// 코스를 자유로운 3차원 공간이 아니라 "가운데 선을 따라 펼친 띠(리본)"로 본다. 차의 위치는 세 값이다.
//   edge  지금 달리는 길 조각의 id
//   s     그 조각의 시작부터 가운데 선을 따라 잰 거리(m)
//   d     가운데 선에서 옆으로 벗어난 거리(m). 왼쪽이 음수, 오른쪽이 양수
// 규칙은 이 좌표 위에서만 계산하고, 화면은 toWorld 로 실제 자리를 얻어 그린다.
//
// 이 모듈은 게임을 모른다. 캐릭터·아이템·맵 이름·화면이 없다. 다른 모듈에 기대지 않는다(Node 에서 그대로 돈다).
//
// 코스 정의(def):
//   { start: 출발 조각 id, ref: 기준 속도(m/s, 기대 시간 계산용. 기본 12), heavy: 무거운 바닥의 속도 비율(기본 0.7),
//     time: 기대 시간의 목표 범위 [최소, 최대](초. 코스 검사가 본다. 기본 [55, 70]),
//     edges: { id: { segs: [구간...], to, join, pads } } }
//   구간 = { len: 길이(m), k: 굽은 정도(1/m. 양수면 오른쪽으로 굽는다. 기본 0), w: 폭(m) 또는 [처음 폭, 끝 폭],
//            surface: "road"(기본) | "heavy"(무거운 바닥), rail: false 면 길 밖으로 떨어진다(기본 true = 난간),
//            rise: 이 구간에서 오르는 높이(m. 기본 0) }
//   to   = 다음 조각 id
//        | { fork: [왼쪽 조각 id, 오른쪽 조각 id], warn: 예고 구간의 길이(m, 기본 30), safe: "left" | "right"(긴 길 쪽. 기본 left),
//            at: [왼쪽 조각의 가운데 선 자리, 오른쪽 조각의 가운데 선 자리](기본 [-끝 폭/4, +끝 폭/4]), wedge: 갈림 쐐기의 끝 반폭(기본 끝 폭/8) }
//        | null(결승. 적지 않아도 된다)
//   join = 다음 조각에 붙을 때 이 조각의 가운데 선이 놓이는 옆 자리(m, 다음 조각 기준. 기본 0). 합쳐지는 두 조각이 서로 다른 값을 가진다
//   pads = [{ kind: "fast" | "slow", s: 조각의 시작부터 잰 거리(m), len: 길이(m), d: 가운데 선에서의 옆 자리(m), w: 폭(m) }] (선택)
//          밟으면 빨라지거나 느려지는 바닥(발판)이다. 이 모듈은 자리만 안다(padAt). 얼마나 빨라지고 느려지는지는 쓰는 쪽이 정한다
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.KartCourse = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const EPS = 1e-9;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

  // 정의를 읽어 코스를 만든다. 구간마다 시작 자리(s0)·기대 시간(t0)·실제 공간의 시작 자세(x, z, psi, y)를 미리 계산해 둔다.
  // 실제 공간: x 는 오른쪽, z 는 출발 방향, psi 는 z 축에서 시계 방향으로 잰 각(오른쪽으로 굽으면 커진다), y 는 높이.
  function build(def) {
    if (!def || !def.edges || !def.edges[def.start]) throw Error("코스 정의에 출발 조각이 없습니다.");
    const ref = def.ref || 12, heavy = def.heavy || 0.7;
    const edges = {};
    for (const id of Object.keys(def.edges)) {
      const src = def.edges[id];
      if (!Array.isArray(src.segs) || !src.segs.length) throw Error("길 조각 " + id + " 에 구간이 없습니다.");
      let s = 0, t = 0;
      const segs = src.segs.map((g, i) => {
        if (!(g.len > 0)) throw Error("길 조각 " + id + " 의 " + i + "번째 구간의 길이가 틀렸습니다.");
        const w0 = Array.isArray(g.w) ? g.w[0] : g.w, w1 = Array.isArray(g.w) ? g.w[1] : g.w;
        if (!(w0 > 0) || !(w1 > 0)) throw Error("길 조각 " + id + " 의 " + i + "번째 구간의 폭이 틀렸습니다.");
        const surface = g.surface === "heavy" ? "heavy" : "road";
        const seg = { s0: s, s1: s + g.len, len: g.len, k: g.k || 0, w0, w1, surface, rail: g.rail !== false, rise: g.rise || 0,
          t0: t, dt: g.len / (ref * (surface === "heavy" ? heavy : 1)), x: 0, z: 0, psi: 0, y: 0 };
        s += g.len; t += seg.dt;
        return seg;
      });
      const to = src.to === undefined ? null : src.to;
      const fork = to !== null && typeof to === "object";
      if (fork && (!Array.isArray(to.fork) || to.fork.length !== 2)) throw Error("길 조각 " + id + " 의 갈림 정의가 틀렸습니다(fork 는 [왼쪽, 오른쪽]).");
      const endW = segs[segs.length - 1].w1;
      const pads = (Array.isArray(src.pads) ? src.pads : []).map((p, i) => {
        const fine = p && (p.kind === "fast" || p.kind === "slow") && p.len > 0 && p.w > 0 && p.s >= 0 && p.s + p.len <= s + EPS && Number.isFinite(p.d);
        if (!fine) throw Error("길 조각 " + id + " 의 " + i + "번째 발판이 틀렸습니다.");
        return { id: 0, edge: id, kind: p.kind, s: p.s, end: p.s + p.len, len: p.len, d: p.d, w: p.w };
      }).sort((a, b) => a.s - b.s || a.d - b.d);
      edges[id] = {
        id, segs, length: s, time: t,
        to: fork ? null : to,
        fork: fork ? to.fork.slice() : null,
        warn: fork ? Math.min(s, to.warn || 30) : 0,
        safe: fork ? (to.safe === "right" ? 1 : 0) : -1,                      // 긴 길 쪽: 0 왼쪽, 1 오른쪽
        forkAt: fork ? (Array.isArray(to.at) ? to.at.slice() : [-endW / 4, endW / 4]) : null,
        wedge: fork ? (to.wedge === undefined ? endW / 8 : to.wedge) : 0,
        join: src.join || 0, rest: -1, set: false, end: null, from: [], pads
      };
    }
    for (const id of Object.keys(edges)) {
      const e = edges[id];
      for (const n of e.fork || (e.to === null ? [] : [e.to])) {
        if (!edges[n]) throw Error("길 조각 " + id + " 가 없는 조각 " + n + " 으로 이어집니다.");
        edges[n].from.push(id);
      }
    }

    // 실제 공간의 자세를 출발 조각부터 차례로 놓는다. 합쳐지는 조각은 먼저 닿은 쪽의 자세를 쓰고, 나중에 닿은 쪽과의 어긋남을 closure 에 적는다
    // (두 갈래가 실제 공간에서 다시 만나는지는 코스 검사가 이 값으로 본다).
    const closure = [];
    const place = (e, x, z, psi, y) => {
      for (const g of e.segs) {
        g.x = x; g.z = z; g.psi = psi; g.y = y;
        if (Math.abs(g.k) < EPS) { x += g.len * Math.sin(psi); z += g.len * Math.cos(psi); }
        else { x += (Math.cos(psi) - Math.cos(psi + g.k * g.len)) / g.k; z += (Math.sin(psi + g.k * g.len) - Math.sin(psi)) / g.k; psi += g.k * g.len; }
        y += g.rise;
      }
      e.end = { x, z, psi, y };
      e.set = true;
    };
    const visit = (id, x, z, psi, y) => {
      const e = edges[id];
      if (e.set) {
        const g = e.segs[0];
        closure.push({ edge: id, gap: Math.hypot(g.x - x, g.z - z), turn: Math.abs(wrap(g.psi - psi)), rise: Math.abs(g.y - y) });
        return;
      }
      place(e, x, z, psi, y);
      const q = e.end, cx = Math.cos(q.psi), sx = Math.sin(q.psi);
      // 옆으로 d 만큼 떨어진 자리 = (x + d·cos psi, z - d·sin psi)
      if (e.fork) e.fork.forEach((n, i) => visit(n, q.x + e.forkAt[i] * cx, q.z - e.forkAt[i] * sx, q.psi, q.y));
      else if (e.to !== null) visit(e.to, q.x - e.join * cx, q.z + e.join * sx, q.psi, q.y);
    };
    visit(def.start, 0, 0, 0, 0);
    for (const id of Object.keys(edges)) if (!edges[id].set) throw Error("길 조각 " + id + " 에 닿는 길이 없습니다.");

    // 결승까지 남은 기대 시간(그 조각을 다 지난 뒤의 것). 갈림에서는 두 갈래의 평균이다(균형 규칙이 둘을 비슷하게 맞춘다).
    const restOf = id => {
      const e = edges[id];
      if (e.rest >= 0) return e.rest;
      if (e.fork) e.rest = (edges[e.fork[0]].time + restOf(e.fork[0]) + edges[e.fork[1]].time + restOf(e.fork[1])) / 2;
      else e.rest = e.to === null ? 0 : edges[e.to].time + restOf(e.to);
      return e.rest;
    };
    for (const id of Object.keys(edges)) restOf(id);
    // 발판에 코스 전체의 번호를 붙인다(조각 순서, 그 안에서는 앞에서부터)
    let padCount = 0;
    for (const id of Object.keys(edges)) { for (const p of edges[id].pads) { p.id = padCount++; Object.freeze(p); } Object.freeze(edges[id].pads); }

    return { start: def.start, ref, heavy, edges, ids: Object.keys(edges), total: edges[def.start].time + edges[def.start].rest, closure, pads: padCount };
  }

  function segOf(e, s) {
    const list = e.segs;
    for (let i = 0; i < list.length; i++) if (s < list[i].s1) return list[i];
    return list[list.length - 1];
  }

  // 그 자리의 길: k(굽은 정도), w(폭), surface, rail, wedge(갈림 쐐기의 반폭. 예고 구간 밖이면 0), fork(갈림이 다가오면 긴 길 쪽 0|1, 아니면 -1).
  // out 을 주면 그 객체에 적는다(틱마다 새로 만들지 않게).
  function at(course, edge, s, out) {
    const e = course.edges[edge], g = segOf(e, s), u = clamp((s - g.s0) / g.len, 0, 1), o = out || {};
    o.k = g.k; o.w = g.w0 + (g.w1 - g.w0) * u; o.surface = g.surface; o.rail = g.rail;
    // 쐐기는 예고 구간에서만 자란다. 갈림이 다가온다는 표시(fork)는 그보다 앞(예고 길이의 2.5배)부터 켠다:
    // 쐐기가 생긴 뒤에는 가운데를 넘어갈 수 없으므로, 길을 고르거나 조향 보조가 옮겨 주는 일은 그 전에 끝나야 한다.
    const zone = e.fork !== null && s > e.length - e.warn;
    o.wedge = zone ? e.wedge * (s - (e.length - e.warn)) / e.warn : 0;
    o.fork = e.fork !== null && s > e.length - e.warn * 2.5 ? e.safe : -1;
    return o;
  }

  // 그 자리(조각·거리·옆 자리)에 깔린 발판. 없으면 null. 발판은 조각마다 앞에서부터 차례로 적혀 있다
  function padAt(course, edge, s, d) {
    const list = course.edges[edge].pads;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (s < p.s) break;
      if (s < p.end && Math.abs(d - p.d) <= p.w / 2) return p;
    }
    return null;
  }

  // pos(edge·s·d 를 가진 객체. 차 자체여도 된다)를 가운데 선 쪽으로 ds, 옆으로 dd 만큼 옮긴다.
  // 조각의 끝을 넘으면 다음 조각으로 넘어간다: 갈림이면 d 의 부호로 왼쪽·오른쪽 조각을 고르고, 합침이면 join 만큼 옆 자리를 옮긴다.
  // 결승을 지나면 pos.done 이 참이 된다. 돌려주는 값: "left" | "right"(갈림을 지남) | "next"(다음 조각) | "finish" | null
  function advance(course, pos, ds, dd) {
    pos.s += ds; pos.d += dd;
    let e = course.edges[pos.edge], what = null;
    while (pos.s >= e.length - EPS) {
      if (!e.fork && e.to === null) { pos.s = e.length; pos.done = true; return "finish"; }
      const over = pos.s - e.length;
      if (e.fork) {
        const side = pos.d < 0 ? 0 : 1;
        pos.d -= e.forkAt[side];
        pos.edge = e.fork[side];
        what = side ? "right" : "left";
      } else {
        pos.d += e.join;
        pos.edge = e.to;
        if (!what) what = "next";
      }
      pos.s = over;
      e = course.edges[pos.edge];
    }
    return what;
  }

  // 얼마나 왔는가: 결승까지의 기대 시간 가운데 지나온 몫(초). 갈림길에서도 서로 비교할 수 있다. 순위와 선두와의 거리는 이 값으로 잰다.
  function progress(course, pos) {
    const e = course.edges[pos.edge], g = segOf(e, pos.s);
    const spent = g.t0 + g.dt * clamp((pos.s - g.s0) / g.len, 0, 1);
    return course.total - (e.time - spent) - e.rest;
  }

  // 리본 좌표 → 실제 공간의 자리와 방향 { x, y, z, psi }. out 을 주면 그 객체에 적는다.
  function toWorld(course, pos, out) {
    const e = course.edges[pos.edge], g = segOf(e, pos.s), u = clamp(pos.s - g.s0, 0, g.len), psi = g.psi + g.k * u;
    let x, z;
    if (Math.abs(g.k) < EPS) { x = g.x + u * Math.sin(g.psi); z = g.z + u * Math.cos(g.psi); }
    else { x = g.x + (Math.cos(g.psi) - Math.cos(psi)) / g.k; z = g.z + (Math.sin(psi) - Math.sin(g.psi)) / g.k; }
    const d = pos.d || 0, o = out || {};
    o.x = x + d * Math.cos(psi); o.z = z - d * Math.sin(psi); o.y = g.y + g.rise * u / g.len; o.psi = psi;
    return o;
  }

  // 출발 줄: n 대가 출발 조각의 폭에 고르게 서는 자리 [{ edge, s, d }]. gap 은 이웃 사이(m, 폭이 모자라면 줄인다).
  function grid(course, n, gap) {
    const e = course.edges[course.start], w = e.segs[0].w0, step = Math.min(gap || 1.6, (w - 1) / Math.max(1, n));
    return Array.from({ length: n }, (_, i) => ({ edge: course.start, s: 0, d: (i - (n - 1) / 2) * step }));
  }

  // 출발에서 결승까지의 모든 길: [{ edges: [id...], length, time, sides: [갈림마다 0|1] }]. 검사와 시뮬레이션이 쓴다.
  function routes(course) {
    const out = [];
    const walk = (id, list, length, time, sides) => {
      const e = course.edges[id], l = list.concat(id), len = length + e.length, t = time + e.time;
      if (e.fork) e.fork.forEach((n, i) => walk(n, l, len, t, sides.concat(i)));
      else if (e.to !== null) walk(e.to, l, len, t, sides);
      else out.push({ edges: l, length: len, time: t, sides });
    };
    walk(course.start, [], 0, 0, []);
    return out;
  }

  return { build, at, padAt, advance, progress, toWorld, grid, routes };
});

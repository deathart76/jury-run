// Jury Run! 봇 조종기.
// 사람과 같은 입력(점프, 아이템)만 쓴다. 실력 8단계의 수치는 Jury Up!과 같고,
// 이 파일의 정의는 첫 시뮬레이션 전에 고정한다. 밸런스는 게임 규칙 쪽에서만 조정한다.
(function (root, factory) {
  const core = typeof module === "object" && module.exports ? require("./dash.js") : root.DashCore;
  const api = factory(core);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.DashBots = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (Core) {
  "use strict";

  const { RULES, DT, HZ } = Core;
  const HALF = RULES.bodyLength / 2;
  const lerp = (a, b, k) => a + (b - a) * k;

  // 등급 0이 가장 숙련된 봇이다.
  const profiles = Object.freeze(Array.from({ length: 8 }, (_, i) => Object.freeze({
    grade: i,
    reactionMs: [80, 169, 257, 346, 434, 540, 700, 800][i],
    timingErrorMs: Math.round(14 + i * 84 / 7),
    wrongJump: lerp(0.01, 0.08, i / 7),
    mash: lerp(0.01, 0.06, i / 7),
    trampoline: lerp(0.95, 0.6, i / 7),   // 푸딩을 밟고 뛸 확률. 밟지 않으면 걸리는 규칙(2026-12-23)이 생겨 전보다 높였다(이전 0.8 → 0.3).
    watchesLane: i < 4,
    // 정적 장애물을 알아차리는 거리(m). 아래 단계일수록 늦게 본다. 거리만 줄여서는 승률이 움직이지 않아서(R52 §9.3 실측)
    // 시야에 들어온 뒤 reactionMs 가 지나야 알아차리는 지연과 함께 쓴다(사용자 지시 2026-12-31: 봇의 인지범위를 줄인다).
    sight: [40, 40, 40, 32, 26, 20, 14, 12][i]
  })));

  const names = ["연습 토끼 1", "연습 토끼 2", "연습 토끼 3", "연습 토끼 4", "연습 토끼 5", "연습 토끼 6", "연습 토끼 7", "연습 토끼 8"];
  const colors = ["#fa91ac", "#aa89e8", "#87caff", "#57c7ac", "#f6b853", "#fa9674", "#8298ec", "#d980c1"];

  function roster() {
    return profiles.map((p, i) => ({ id: "bot-" + (i + 1), name: names[i], color: colors[i], grade: i }));
  }

  const TAP_HOLD = 2;
  const FULL_HOLD = RULES.tapMaxTicks + 2;
  const LOOK = 16;

  function createController(seed, contestants, course) {
    const random = Core.random((seed ^ 0x5bd1e995) >>> 0);
    // 표준정규분포 난수(박스-뮬러).
    const gauss = () => {
      let u = 0;
      while (u < 1e-12) u = random();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
    };
    const bots = new Map(contestants.map((c, ci) => [c.id, {
      // 반응 시간은 참가자 목록에서 따로 줄 수 있다(레인별 난이도의 단계 검증용. 등급표의 값과 섞지 않는다: 단계는 1~5, 등급은 0~7 로 서로 다른 것이다)
      profile: Number.isFinite(c.reactionMs) ? Object.freeze(Object.assign({}, profiles[c.grade === undefined ? 0 : c.grade], { reactionMs: c.reactionMs })) : profiles[c.grade === undefined ? 0 : c.grade],
      list: Core.stageObstacles(course, c.stage || 3),   // 이 봇의 레인이 보는 장애물 목록(레인별 난이도. 단계를 주지 않으면 코스의 목록 그대로다)
      hold: 0,
      plan: null,
      memo: new Map(),      // 장애물별로 한 번만 뽑는 값(오차, 실수 여부)
      seen: new Map(),      // 방해물을 알아차리는 틱
      seenObs: new Map(),   // 코스에 고정된 장애물을 알아차리는 틱
      zone: -1, zoneAt: 0, dashAt: 0, ski: -1, deck: -1, hop: -1, gate: 0, side: ci % 2 ? -1 : 1,     // 폭이 있는 맵: 다음 줄기둥 번호, 풍선을 노릴 때 나가는 쪽(-1 왼쪽, 1 오른쪽. 아래에서 정한다)
      itemAt: -1,
      confAt: -1,
      hadItem: null,
      next: 0               // 코스 장애물 탐색 시작 위치
    }]));

    function memo(bot, key, make) {
      let v = bot.memo.get(key);
      if (v === undefined) { v = make(); bot.memo.set(key, v); }
      return v;
    }

    // 지금 눈에 보이는 장애물: 코스에 고정된 것과, 알아차린 뒤의 방해물.
    function visible(bot, p, snap) {
      const list = [];
      const obstacles = bot.list;
      while (bot.next < obstacles.length && obstacles[bot.next].end < p.s - 2) bot.next++;
      for (let i = bot.next; i < obstacles.length && obstacles[i].s < p.s + bot.profile.sight; i++) {
        const o = obstacles[i];
        if (o.off) continue;   // 이 레인에서 덜어낸 자리
        // 시야에 들어온 틱부터 방해물과 같은 지연(reactionMs + 0.15초)이 지나야 알아차린다. bot.next 전진 조건은 그대로 둔다.
        let at = bot.seenObs.get(o.id);
        if (at === undefined) { at = snap.tick + Math.ceil((bot.profile.reactionMs / 1000 + 0.15) * HZ); bot.seenObs.set(o.id, at); }
        if (snap.tick < at) continue;
        list.push({ key: "o" + o.id, type: o.type, s: o.s, end: o.end, h0: o.h0, h1: o.h1, u0: o.u0, u1: o.u1, piece: o.piece });
      }
      for (const h of snap.hazards) {
        if (h.band) continue;
        if (h.type !== "ram" && h.lanes[0] !== p.lane) continue;
        const at = bot.seen.get(h.id);
        if (at === undefined || snap.tick < at) continue;
        const end = h.s + h.length;
        if (end < p.s - 2) continue;
        if (h.type === "meteor") list.push({ key: "h" + h.id, type: "pit", s: h.s, end });
        else if (h.type === "banana") { if (snap.time < h.activeUntil) list.push({ key: "h" + h.id, type: "hurdle", s: h.s, end, h0: h.h0, h1: h.h1 }); }
        else if (h.type === "drop") list.push({ key: "h" + h.id, type: h.shape === "arch" ? "arch" : "hurdle", s: h.s, end, h0: h.h0, h1: h.h1 });
        else if (snap.time < h.activeUntil) list.push({ key: "h" + h.id, type: "ram", s: h.s, end, h0: h.h0, h1: h.h1 });
      }
      list.sort((a, b) => a.s - b.s);
      return list;
    }

    // 다음에 누를 자리와 누르고 있을 틱 수를 정한다.
    function makePlan(bot, p, snap, list) {
      const prof = bot.profile;
      const speed = Math.round(Math.max(p.v, RULES.minAirSpeed) * 4) / 4;
      const gravity = snap.time < p.balloonUntil ? RULES.balloonGravity : RULES.gravity;
      const ahead = list.filter(o => (o.type === "pit" ? o.end : o.s - HALF) > p.s);
      const target = ahead.find(o => Core.needsJump(o));
      const before = o => !target || o.s < target.s;

      // 트램펄린: 성공할 차례면 발판 한가운데에서 누른다.
      const pad = ahead.find(o => o.type === "tramp" && before(o));
      if (pad && memo(bot, "t" + pad.key, () => random() < prof.trampoline)) {
        const err = memo(bot, "e" + pad.key, gauss) * prof.timingErrorMs / 1000 * (speed / 8) * speed;
        return { key: pad.key, pressS: (pad.s + pad.end) / 2 - speed * DT + err, hold: TAP_HOLD, speed, gravity };
      }
      // 연타 실수: 머리 위 막대 앞에서 뛰어 버린다.
      const arch = ahead.find(o => o.type === "arch" && before(o) && o.s - p.s < LOOK);
      if (arch && memo(bot, "m" + arch.key, () => random() < prof.mash)) {
        return { key: arch.key, pressS: arch.s - HALF - speed * 0.2, hold: TAP_HOLD, speed, gravity };
      }
      if (!target || target.s - p.s > LOOK + speed) return null;

      const widest = kind => {
        let best = null;
        // 통과 구간은 지금 위치와 상관없이 전체를 구한다. 지금 위치에서 잘라 구하면 계획을 다시 세울 때마다
        // 구간의 가운데가 앞으로 밀려 결국 구간 끝에서 누르게 된다. 이미 지나친 구간만 뺀다.
        for (const r of Core.takeoffRanges(list, target, speed, kind, gravity)) {
          if (r.b < p.s) continue;
          if (!best || r.b - r.a > best.b - best.a) best = r;
        }
        return best;
      };
      const tap = widest("tap");
      const full = widest("full");
      let kind = tap && (!full || tap.b - tap.a >= full.b - full.a) ? "tap" : "full";
      let range = kind === "tap" ? tap : full;
      // 점프 종류 실수: 짧게/길게를 반대로 고른다.
      if (memo(bot, "w" + target.key, () => random() < prof.wrongJump)) {
        kind = kind === "tap" ? "full" : "tap";
        range = (kind === "tap" ? tap : full) || range;
      }
      const err = memo(bot, "e" + target.key, gauss) * prof.timingErrorMs / 1000 * (speed / 8) * speed;
      // 통과할 자리가 없으면(이미 늦었으면) 지금 누른다.
      const center = range ? (range.a + range.b) / 2 : p.s;
      return { key: target.key, pressS: center + err, hold: kind === "tap" ? TAP_HOLD : FULL_HOLD, speed, gravity };
    }

    function inputs(snap) {
      const result = {};
      if (snap.phase !== "racing") {
        for (const id of bots.keys()) result[id] = { jump: false, item: false };
        return result;
      }
      for (const p of snap.players) {
        const bot = bots.get(p.id);
        if (!bot) continue;
        const prof = bot.profile;
        const out = { jump: false, item: false };
        result[p.id] = out;
        if (p.state === "done" || p.state === "out") continue;

        // 방향키(지형). 굽잇길에서는 굽은 쪽을 누르고, 사다리에서는 ↑ 를 누르고 있고, 오르막에 들어서면 ↑ 를 한 번 눌러 가속한다.
        // 아래 단계일수록 늦게 알아차린다(구간에 들어선 뒤 반응 지연만큼 지나서 누른다). 평지의 가속은 모든 단계가 쓴다(윗단계 넷만 쓰게 했더니 200판에서 아랫단계 승률이 0.5~4%로 떨어졌다).
        {
          const z = course.terrain ? Core.terrainAt(course, p.s) : null;
          // 스키점프 도약대: 끝이 가까우면 점프를 눌러 더 멀리 난다(도약대마다 한 번 정한다. 윗단계일수록 잘 누른다: 맨 위 100%, 맨 아래 20%)
          if (z && z.type === "slide" && z.lift && bot.ski !== z.s && z.end - p.s < p.v * 0.5) {
            bot.ski = z.s;
            if (random() < 1 - (prof.reactionMs - 80) / 400) bot.hold = Math.ceil(0.6 * HZ);
          }
          // 다층 발판: 도약 표시에서 뛰어 위층에 오르고, 발판 끝에서 다시 뛰어 건넌다(발판마다 한 번 정한다. 윗단계일수록 잘 탄다)
          if (z && z.type === "decks") {
            const plat = z.plats.find(q => q.end > p.s);
            const on = Core.deckAt(z, p.s);
            if (plat && p.y <= 0 && p.s >= plat.s - 3 && p.s < plat.s - 0.8 && bot.deck !== plat.s) {
              bot.deck = plat.s;
              if (random() < 1 - (prof.reactionMs - 80) / 500) bot.hold = 3;
            } else if (on && p.y > 1 && on.end - p.s < p.v * 0.12 && bot.hop !== on.s) {
              bot.hop = on.s;
              if (random() < 1 - (prof.reactionMs - 80) / 500) bot.hold = 3;
            }
          }
          if (z && z.type !== "slide" && z.type !== "weave" && z.type !== "decks") {
            if (bot.zone !== z.s) { bot.zone = z.s; bot.zoneAt = snap.tick + Math.ceil(prof.reactionMs / 1000 * HZ); }
            if (snap.tick >= bot.zoneAt) {
              if (z.type === "curve") out.x = z.dir;
              else if (z.type === "ladder") out.up = true;
              else if (z.type === "climb") out.up = (snap.tick - bot.zoneAt) % (Core.RULES.dashWait + 6) < 3;
            }
          } else if (!z && snap.tick >= bot.dashAt) {
            // 평지: 다음 장애물이 멀 때만 가속을 쓴다
            let ni = bot.next;
            while (ni < bot.list.length && bot.list[ni].off) ni++;   // 덜어낸 자리는 건너뛴다
            const o = bot.list[ni];
            if (!o || o.s - p.s > 20) { out.up = true; bot.dashAt = snap.tick + Core.RULES.dashWait + Math.ceil(random() * 2 * HZ); }
          }
        }

        // 폭이 있는 맵(공유구역): 좌우 자리를 고른다. 줄기둥이 시야(prof.sight)에 들어오면 지금 자리에서 가장 가까운 빈 자리로 옮기고,
        // 아이템이 없고 풍선 줄이 가까우면 공유구역으로 나가 선착순 풍선을 노린다(2026-12-31 300판: 모두 나가면 어깨싸움 판당 23.7회·최하위 4.0%, 아무도 안 나가면 0회·5.0%, 같은 날 기본 맵은 3.3%). 그 밖에는 고유 구역으로 돌아온다.
        if (course.side) {
          const gates = course.gates || [];
          while (bot.gate < gates.length && gates[bot.gate].s <= p.s) bot.gate++;
          const g = gates[bot.gate];
          const left = p.lane > snap.lanes.first ? p.lane - 1 : snap.lanes.first + snap.lanes.count - 1;
          let want = 0;
          if (g && g.s - p.s < prof.sight) {
            const open = [];
            if (!g.own[p.lane]) open.push(0);
            if (!g.band[p.lane]) open.push(1);
            if (!g.band[left]) open.push(-1);
            want = open.sort((a, b) => Math.abs(a - p.u) - Math.abs(b - p.u))[0] || 0;
          } else if (!p.item) {
            const row = course.itemRows.find(x => x > p.s);
            if (row !== undefined && row - p.s < 18) want = bot.side;
          }
          const diff = want - p.u;
          out.x = Math.abs(diff) > 0.06 ? Math.sign(diff) : 0;
        }

        // 방해물은 예고가 뜬 뒤 "반응 지연 + 0.15초"가 지나야 대응을 계획할 수 있다.
        let danger = false;
        for (const h of snap.hazards) {
          if (!bot.seen.has(h.id)) bot.seen.set(h.id, snap.tick + Math.ceil((prof.reactionMs / 1000 + 0.15) * HZ));
          if (snap.tick >= bot.seen.get(h.id) && h.lanes.includes(p.lane) && h.s + h.length > p.s && h.s - p.s < 30) danger = true;
        }

        // 폭탄: 자기나 옆 레인의 가까운 토끼 머리에 얹힌 것도 예고와 같이 본다(방울을 든 상위 단계가 그때 쓴다).
        for (const bomb of snap.bombs || []) {
          if (bomb.boomed) continue;
          const key = "b" + bomb.id;
          if (!bot.seen.has(key)) bot.seen.set(key, snap.tick + Math.ceil((prof.reactionMs / 1000 + 0.15) * HZ));
          const carrier = snap.players.find(x => x.id === bomb.target);
          if (carrier && snap.tick >= bot.seen.get(key) && Math.abs(carrier.lane - p.lane) <= RULES.bombLanes && Math.abs(carrier.s - p.s) <= RULES.bombReach * 2) danger = true;
        }

        // 아이템: 받은 뒤 "반응 지연 + 0.3~1.5초"가 지나면 쓴다.
        if (p.item !== bot.hadItem) {
          bot.hadItem = p.item;
          bot.itemAt = p.item ? snap.tick + Math.ceil((prof.reactionMs / 1000 + 0.3 + random() * 1.2) * HZ) : -1;
          bot.itemLimit = snap.tick + 6 * HZ;
        }
        if (p.item && snap.tick >= bot.itemAt && p.state !== "fall" && p.state !== "rocket") {
          // 상위 네 단계는 방울을 자기 레인의 예고를 보고 쓴다(오래 기다리지는 않는다).
          const wait = p.item === "shield" && prof.watchesLane && !danger && snap.tick < bot.itemLimit;
          // 주사위는 스턴이 나올 수 있어 앞 10m 안에 장애물이 없을 때만 쓴다(실력 단계와 무관하게 같은 기준이다).
          let blocked = false;
          if (p.item === "dice") {
            for (const o of bot.list) {
              if (o.off || o.end < p.s) continue;
              if (o.s > p.s + 10) break;
              blocked = true; break;
            }
          }
          if (!wait && !blocked) out.item = true;
        }

        if (p.state === "fall" || p.state === "rocket") { bot.hold = 0; bot.plan = null; continue; }
        if (bot.hold > 0) { bot.hold--; out.jump = true; continue; }
        if (p.state === "air") { bot.plan = null; continue; }

        const list = visible(bot, p, snap);
        const speed = Math.max(p.v, RULES.minAirSpeed);
        const stale = !bot.plan || Math.abs(bot.plan.speed - speed) > 0.2 || bot.plan.count !== list.length ||
          bot.plan.gravity !== (snap.time < p.balloonUntil ? RULES.balloonGravity : RULES.gravity);
        if (stale) {
          bot.plan = makePlan(bot, p, snap, list) || { key: null, pressS: Infinity, speed, gravity: RULES.gravity };
          bot.plan.count = list.length;
        }
        // 혼란: 걸린 것을 알아차린 뒤("반응 지연 + 0.3초")에는 짧게/길게를 바꿔 누른다.
        const confused = snap.time < p.confuseUntil;
        if (!confused) bot.confAt = -1;
        else if (bot.confAt < 0) bot.confAt = snap.tick + Math.ceil((prof.reactionMs / 1000 + 0.3) * HZ);
        if (p.s >= bot.plan.pressS) {
          out.jump = true;
          if (confused && snap.tick >= bot.confAt) bot.plan.hold = bot.plan.hold === TAP_HOLD ? FULL_HOLD : TAP_HOLD;
          bot.hold = bot.plan.hold - 1;
          bot.plan = null;
        }
      }
      return result;
    }

    return { inputs };
  }

  return Object.freeze({ profiles, roster, createController });
});

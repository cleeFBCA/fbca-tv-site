/*
  win-prob.js: each team's chance of winning, from the situation right now. Volleyball, baseball and softball, and football;
  basketball's is in boxscore/live.js (winProb), and soccer has none. Used by fbca.tv's box score.

  Estimates, not forecasts: both teams are taken as equally good, so a game starts at 50% (a little to one side once one of
  them has the ball or the serve). Only what's on the scoreboard counts. All return the HOME team's chance, 0 to 1. A game
  marked final is the caller's to say: 1, 0, or a half for a tie.

    EotaWin.volleyball(meta, sit)          sit from EotaVolleyball.replay
    EotaWin.baseball(meta, sit)            sit from EotaBaseball.current (softball too)
    EotaWin.football(sit, left, full)      sit from EotaFootball.replay; seconds left in regulation, and in a whole game
*/
(function (root) {
  'use strict';
  const normCdf = x => { const t = 1 / (1 + .3275911 * Math.abs(x) / Math.SQRT2), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - .284496736) * t + .254829592) * t * Math.exp(-x * x / 2); return x >= 0 ? (1 + y) / 2 : (1 - y) / 2; };
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const int = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(num(v))));
  const sure = d => d > 0 ? 1 : d < 0 ? 0 : .5;

  // ---------- Volleyball: exact, from the chance of winning one rally ----------
  // The team receiving the serve wins a little over half the rallies (55%, about right for high school varsity).
  const RECEIVE = .55;
  const setMemo = new Map();
  // The chance home wins a set at h-a with `serve` serving, to `target`, by 2 with no cap
  const setWin = (h, a, serve, target) => {
    if (h >= target && h - a >= 2) return 1; if (a >= target && a - h >= 2) return 0;
    // Tied one point from the end or past it, it's the same every time: the server's chance comes to 1 / (1 + 2 x RECEIVE)
    if (h === a && h >= target - 1) { const s = 1 / (1 + 2 * RECEIVE); return serve === 'home' ? s : 1 - s; }
    if (h > target || a > target) { const back = Math.min(h, a) - (target - 1); return setWin(h - back, a - back, serve, target); }
    const k = h + '|' + a + '|' + serve + '|' + target; if (setMemo.has(k)) return setMemo.get(k);
    const p = serve === 'home' ? 1 - RECEIVE : RECEIVE, v = p * setWin(h + 1, a, 'home', target) + (1 - p) * setWin(h, a + 1, 'away', target);
    setMemo.set(k, v); return v;
  };
  const volleyball = (meta, sit) => {
    const best = Number(meta && meta.bestOf) === 3 ? 3 : 5, need = (best + 1) / 2, sets = (sit && sit.sets) || {}, H = int(sets.home, 0, need), A = int(sets.away, 0, need);
    // Sets not started yet are even
    const match = (h, a) => h >= need ? 1 : a >= need ? 0 : .5 * match(h + 1, a) + .5 * match(h, a + 1);
    if (H >= need || A >= need || !sit.live) return match(H, A);
    const target = best === 5 && int(sit.set, 1, 5) === 5 ? 15 : 25, h = int(sit.sc && sit.sc.home, 0, 200), a = int(sit.sc && sit.sc.away, 0, 200);
    const p = sit.serve ? setWin(h, a, sit.serve, target) : (setWin(h, a, 'home', target) + setWin(h, a, 'away', target)) / 2;
    return p * match(H + 1, A) + (1 - p) * match(H, A + 1);
  };

  // ---------- Baseball and softball: the runs still to come, inning by inning ----------
  // What a turn at bat does, about as often as in high school ball (about 0.8 runs an inning). Then every way the rest of
  // the half inning can go, from any runners and outs, and every way the innings after it can.
  const PA = [['BB', .12], ['1B', .175], ['2B', .045], ['3B', .008], ['HR', .012], ['E', .05], ['K', .2], ['OUT', .39]];
  const FREE = .1;     // a steal, wild pitch or passed ball moves the runners up before the batter is done
  const RUNS = 16;     // 15 or more runs in a half inning are taken together
  // bases: 1 first, 2 second, 4 third (added up). Each result: [chance, bases, outs, runs]
  const after = (bases, outs) => {
    const list = [], r1 = bases & 1, r2 = bases & 2, r3 = bases & 4, add = (p, b, o, r) => { if (p > 0) list.push([p, o >= 3 ? 0 : b, o, r]); };
    for (const [what, p] of PA) {
      if (what === 'BB') add(p, r1 ? (r2 ? 7 : 3 | r3) : 1 | r2 | r3, outs, r1 && r2 && r3 ? 1 : 0);
      else if (what === '1B') { // from second he scores 6 times in 10; from first he takes third 3 times in 10, if it's open
        const r = r3 ? 1 : 0;
        for (const [q, scores] of r2 ? [[.6, 1], [.4, 0]] : [[1, 0]]) for (const [z, third] of r1 ? [[.3, 1], [.7, 0]] : [[1, 0]])
          add(p * q * z, 1 | (r2 && !scores ? 4 : 0) | (r1 ? (third && !(r2 && !scores) ? 4 : 2) : 0), outs, r + (r2 && scores ? 1 : 0));
      } else if (what === '2B') { const r = (r3 ? 1 : 0) + (r2 ? 1 : 0); if (r1) { add(p * .45, 2, outs, r + 1); add(p * .55, 6, outs, r); } else add(p, 2, outs, r); }
      else if (what === '3B') add(p, 4, outs, (r1 ? 1 : 0) + (r2 ? 1 : 0) + (r3 ? 1 : 0));
      else if (what === 'HR') add(p, 0, outs, 1 + (r1 ? 1 : 0) + (r2 ? 1 : 0) + (r3 ? 1 : 0));
      else if (what === 'E') add(p, 1 | (r1 ? 2 : 0) | (r2 ? 4 : 0), outs, r3 ? 1 : 0);
      else if (what === 'K') add(p, bases, outs + 1, 0);
      else { // an out in play: a double play 1 time in 10 with a runner on first, else a runner on third scores 3 times in 10
        const dp = r1 && outs < 2 ? .1 : 0; add(p * dp, r2 | r3, outs + 2, 0);
        const sf = r3 && outs < 2 ? .3 : 0; add(p * (1 - dp) * sf, r1 | r2, outs + 1, 1); add(p * (1 - dp) * (1 - sf), bases, outs + 1, 0);
      }
    }
    return list;
  };
  const moved = b => [(b & 1 ? 2 : 0) | (b & 2 ? 4 : 0), b & 4 ? 1 : 0];
  const restMemo = [];
  // The chance of 0, 1, 2... more runs in this half inning
  const restOf = (bases, outs) => {
    const key = bases + 8 * outs; if (restMemo[key]) return restMemo[key];
    const steps = Array.from({ length: 24 }, (_, i) => { const b = i % 8, o = Math.floor(i / 8); if (!b) return after(b, o);
      const [b2, r2] = moved(b); return [...after(b, o).map(([p, ...x]) => [p * (1 - FREE), ...x]), ...after(b2, o).map(([p, nb, no, r]) => [p * FREE, nb, no, r + r2])]; });
    let now = Array.from({ length: 24 }, () => new Float64Array(RUNS)); now[key][0] = 1; const done = new Float64Array(RUNS);
    for (let n = 0; n < 60; n++) {
      const next = Array.from({ length: 24 }, () => new Float64Array(RUNS));
      for (let i = 0; i < 24; i++) for (let r = 0; r < RUNS; r++) { const p = now[i][r]; if (p < 1e-12) continue;
        for (const [q, b, o, s] of steps[i]) { const rr = Math.min(RUNS - 1, r + s); if (o >= 3) done[rr] += p * q; else next[b + 8 * o][rr] += p * q; } }
      now = next;
    }
    const sum = done.reduce((x, y) => x + y, 0); return restMemo[key] = Array.from(done, x => x / sum);
  };
  const FAR = 25, gameMemo = {};
  // Home's chance at the start of each half inning, by how far home is ahead. Tied after the last inning, it goes on one
  // inning at a time (no runner placed on second).
  const innings = N => {
    if (gameMemo[N]) return gameMemo[N];
    const R = restOf(0, 0), lim = d => Math.max(-FAR, Math.min(FAR, d)), table = f => { const t = {}; for (let d = -FAR; d <= FAR; d++) t[d] = f(d); return t; };
    const lastBot = (d, tied) => d > 0 ? 1 : R.reduce((s, p, r) => s + p * (d + r > 0 ? 1 : d + r === 0 ? tied : 0), 0);
    const extra = tied => R.reduce((s, p, r) => s + p * lastBot(-r, tied), 0), a = extra(0), X = a / (1 - (extra(1) - a));
    const bot = [], top = []; bot[N] = table(d => lastBot(d, X)); top[N] = table(d => R.reduce((s, p, r) => s + p * bot[N][lim(d - r)], 0));
    for (let i = N - 1; i >= 1; i--) { bot[i] = table(d => R.reduce((s, p, r) => s + p * top[i + 1][lim(d + r)], 0)); top[i] = table(d => R.reduce((s, p, r) => s + p * bot[i][lim(d - r)], 0)); }
    return gameMemo[N] = { bot, top, X, lim };
  };
  const baseball = (meta, sit) => {
    const N = int((meta && meta.innings) || 7, 1, 12), G = innings(N), inn = int(sit.inn || 1, 1, 99), i = Math.min(inn, N), d = G.lim(int(sit.score && sit.score.home, 0, 99) - int(sit.score && sit.score.away, 0, 99));
    const on = (sit.bases || []).slice(0, 3).reduce((s, b, k) => s + (b ? 1 << k : 0), 0), R = restOf(on, int(sit.o, 0, 2));
    if (sit.top) return R.reduce((s, p, r) => s + p * G.bot[i][G.lim(d - r)], 0);
    if (inn < N) return R.reduce((s, p, r) => s + p * G.top[i + 1][G.lim(d + r)], 0);
    return d > 0 ? 1 : R.reduce((s, p, r) => s + p * (d + r > 0 ? 1 : d + r === 0 ? G.X : 0), 0);
  };

  // ---------- Football: how this possession may end, then the time left after it ----------
  // Between even high school teams the final margin varies by about 17 points. The rest of the game's scoring is taken as
  // random with a spread that shrinks as time runs out, as basketball's is.
  const SPREAD = 17, HAVING = 1.3;  // points that having the ball next is worth
  const TRY = .75, TWO = .42;       // an extra point, and a play from the 3, made
  const clamp = p => Math.max(0, Math.min(1, p));
  // The chance the offense scores a touchdown, or a field goal, on this possession: togo yards from the end zone
  const drive = (togo, down, dist) => {
    const near = (100 - togo) / 100, k = down <= 1 ? 1 - .02 * Math.max(0, dist - 10) : down === 2 ? 1 - .03 * Math.max(0, dist - 5) : down === 3 ? Math.max(.25, .97 - .045 * dist) : Math.max(.08, .62 - .045 * dist);
    const fg = .05 + .11 * Math.exp(-(((togo - 18) / 18) ** 2));
    return { td: clamp((.18 + .66 * near ** 1.5) * clamp(k)), fg: clamp(down === 4 && togo <= 30 ? fg * 2.5 : fg) };
  };
  const football = (sit, left, full) => {
    const H = s => s === 'home' ? 1 : -1, d = num(sit.sc && sit.sc.home) - num(sit.sc && sit.sc.away), togo = Math.max(1, Math.min(99, 100 - num(sit.spot))), dist = Math.max(1, num(sit.dist));
    const n = sit.q === 'OT' ? 1 : /^\d+OT$/.test(sit.q) ? parseInt(sit.q, 10) : 0;
    if (n) {
      // Overtime: each team has the ball once, from the 25 (from the 3rd overtime, one play from the 3). Points are what
      // matter, not time. Still tied: even again.
      if (sit.phase === 'end') return sure(d);
      const turn = (togo2, down, dist2) => { if (n >= 3) return [[2, TWO], [0, 1 - TWO]]; const x = drive(togo2, down, dist2); const fg = Math.min(1 - x.td, x.fg * 1.6); return [[7, x.td * TRY], [6, x.td * (1 - TRY)], [3, fg], [0, 1 - x.td - fg]]; };
      const fresh = turn(25, 1, 10), one = (d2, side, list) => list.reduce((s, [pts, p]) => s + p * sure(d2 + H(side) * pts), 0);
      const from = (side, second) => {
        const list = n < 3 && sit.phase === 'try' ? [[1, TRY], [0, 1 - TRY]] : turn(sit.poss ? togo : 25, sit.poss ? sit.down || 1 : 1, sit.poss ? dist : 10);
        return second ? one(d, side, list) : list.reduce((s, [pts, p]) => s + p * one(d + H(side) * pts, side === 'home' ? 'away' : 'home', fresh), 0);
      };
      return sit.poss ? from(sit.poss, !!sit.otn) : (from('home', !!sit.otn) + from('away', !!sit.otn)) / 2;
    }
    const t = Math.max(0, num(left)); if (t <= 0 && sit.phase !== 'try') return sure(d);
    // Home's chance ahead by m with x seconds left, when `next` has the ball coming ('' for nobody yet)
    const rest = (m, x, next) => x <= 0 ? sure(m) : normCdf((m + (next ? H(next) * HAVING * Math.min(1, x / 150) : 0)) / Math.sqrt(SPREAD * SPREAD * x / full + .36));
    const possession = (side, go, down, dst) => {
      const o = side === 'home' ? 'away' : 'home', x = drive(go, down, dst), later = t * t / (t + 150);  // about two and a half minutes a possession
      let td = x.td * (1 - Math.exp(-t / (8 + .9 * go))), fg = x.fg * (1 - Math.exp(-t / (4 + .6 * Math.max(0, go - 20))));
      if (H(side) * d < -3 && t < 180) { td += fg / 2; fg = 0; }                                         // a field goal isn't enough late
      return td * (TRY * rest(d + H(side) * 7, later, o) + (1 - TRY) * rest(d + H(side) * 6, later, o)) + fg * rest(d + H(side) * 3, later, o) + (1 - td - fg) * rest(d, later, o);
    };
    if (!sit.poss) return rest(d, t, '');
    const other = sit.poss === 'home' ? 'away' : 'home';
    if (sit.phase === 'try') return TRY * rest(d + H(sit.poss), t, other) + (1 - TRY) * rest(d, t, other);
    if (sit.phase === 'ko') return possession(other, num(sit.spot) <= 20 ? 58 : 72, 1, 10);               // (poss kicks; from its 20 after a safety)
    return possession(sit.poss, togo, sit.down || 1, dist);
  };

  const api = { volleyball, baseball, football, restOf };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.EotaWin = api;
})(typeof window !== 'undefined' ? window : globalThis);

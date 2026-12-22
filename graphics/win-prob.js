/*
  win-prob.js: each team's chance of winning, from the situation right now. Volleyball, baseball and softball, and football;
  basketball's is in boxscore/live.js (winProb), and soccer has none. Used by fbca.tv's box score and the Roku feed
  (workers/stat-keeper/tv.js).

  Estimates, not forecasts: both teams are taken as equally good, so a game starts at 50% (a little to one side once one of
  them has the ball or the serve). Only what's on the scoreboard counts. All return the HOME team's chance, 0 to 1. A game
  marked final is the caller's to say: 1, 0, or a half for a tie.

    EotaWin.volleyball(meta, sit)          sit from EotaVolleyball.replay
    EotaWin.baseball(meta, sit)            sit from EotaBaseball.current (softball too)
    EotaWin.football(sit, left, full)      sit from EotaFootball.replay; seconds left in regulation, and in a whole game
    EotaWin.track(sport, engine, meta, events, { status, now })   the whole game so far, for a chart (below)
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
  // The chance of 0, 1, 2... 15 or more runs in the rest of a half inning, in ten-millionths, for each set of runners (1
  // first, 2 second, 4 third, added up) with nobody out, then one out, then two. Worked out by tests/tools/run-tables.mjs
  // from what a turn at bat does about as often as in high school ball (about 0.8 runs an inning).
  const TABLES = [
    '6456154 1502315 915884 527563 289432 153044 78643 39499 19472 9451 4528 2145 1006 468 216 182',
    '4769917 1785071 1442173 895597 517835 284778 150861 77635 39039 19264 9358 4486 2127 998 465 395',
    '3332571 3132230 1493900 915657 527557 289432 153044 78643 39499 19472 9451 4528 2145 1006 468 398',
    '3005173 1814680 1736604 1440743 895558 517834 284778 150861 77635 39039 19264 9358 4486 2127 998 859',
    '1380002 5076152 1502315 915884 527563 289432 153044 78643 39499 19472 9451 4528 2145 1006 468 398',
    '1533431 3236487 1785071 1442173 895597 517835 284778 150861 77635 39039 19264 9358 4486 2127 998 859',
    '1310058 2022513 3132230 1493900 915657 527557 289432 153044 78643 39499 19472 9451 4528 2145 1006 866',
    '1201714 1803459 1814680 1736604 1440743 895558 517834 284778 150861 77635 39039 19264 9358 4486 2127 1858',
    '7880554 1063444 544173 269593 129639 60987 28217 12886 5823 2609 1160 513 226 99 43 33',
    '6458074 1467661 1030687 536705 266666 128443 60496 28016 12803 5789 2595 1155 511 225 98 76',
    '5064159 2822524 1057455 544037 269590 129639 60987 28217 12886 5823 2609 1160 513 226 99 76',
    '4721143 1781360 1424290 1029654 536681 266666 128443 60496 28016 12803 5789 2595 1155 511 225 174',
    '2852694 5027860 1063444 544173 269593 129639 60987 28217 12886 5823 2609 1160 513 226 99 76',
    '2978988 3479086 1467661 1030687 536705 266666 128443 60496 28016 12803 5789 2595 1155 511 225 174',
    '2772545 2291613 2822524 1057455 544037 269590 129639 60987 28217 12886 5823 2609 1160 513 226 175',
    '2481000 2240143 1781360 1424290 1029654 536681 266666 128443 60496 28016 12803 5789 2595 1155 511 399',
    '9155611 500505 202936 83161 34095 13979 5731 2350 963 395 162 66 27 11 5 3',
    '8336865 825129 494242 202817 83158 34095 13979 5731 2350 963 395 162 66 27 11 8',
    '7373971 1784144 498047 202889 83160 34095 13979 5731 2350 963 395 162 66 27 11 8',
    '7110680 1249379 802374 493811 202809 83158 34095 13979 5731 2350 963 395 162 66 27 19',
    '5945416 3210195 500505 202936 83161 34095 13979 5731 2350 963 395 162 66 27 11 8',
    '5883480 2453385 825129 494242 202817 83158 34095 13979 5731 2350 963 395 162 66 27 19',
    '5883480 1490491 1784144 498047 202889 83160 34095 13979 5731 2350 963 395 162 66 27 19',
    '5310000 1800680 1249379 802374 493811 202809 83158 34095 13979 5731 2350 963 395 162 66 46'
  ];
  const restMemo = [];
  const restOf = (bases, outs) => {
    const key = bases + 8 * outs; if (restMemo[key]) return restMemo[key];
    const t = TABLES[key].split(' ').map(Number), sum = t.reduce((x, y) => x + y, 0); return restMemo[key] = t.map(x => x / sum);
  };
  const FAR = 25, gameMemo = {};
  // The run rules (TAPPS bylaws, baseball Section 147 and softball Section 175): 15 ahead after 3 innings or 10 ahead after
  // 5 ends it, half an inning sooner when it's the home team.
  const ruled = (d, inn) => d >= 15 && inn >= 3 || d >= 10 && inn >= 5;
  // Home's chance at the start of each half inning, by how far home is ahead. Tied after the last inning, it goes on one
  // inning at a time as usual: TAPPS plays by the NFHS rules, where starting an extra inning with a runner on second is
  // only a suggestion for state associations to adopt, and TAPPS hasn't (checked December 2026). If one is ever put on by
  // agreement, the chance still counts him once the stat crew does.
  const innings = N => {
    if (gameMemo[N]) return gameMemo[N];
    const R = restOf(0, 0), lim = d => Math.max(-FAR, Math.min(FAR, d)), table = f => { const t = {}; for (let d = -FAR; d <= FAR; d++) t[d] = f(d); return t; };
    const lastBot = (d, tied) => d > 0 ? 1 : R.reduce((s, p, r) => s + p * (d + r > 0 ? 1 : d + r === 0 ? tied : 0), 0);
    const extra = tied => R.reduce((s, p, r) => s + p * lastBot(-r, tied), 0), a = extra(0), X = a / (1 - (extra(1) - a));
    const bot = [], top = []; bot[N] = table(d => lastBot(d, X)); top[N] = table(d => ruled(Math.abs(d), N - 1) ? sure(d) : R.reduce((s, p, r) => s + p * bot[N][lim(d - r)], 0));
    for (let i = N - 1; i >= 1; i--) { bot[i] = table(d => ruled(d, i) ? 1 : R.reduce((s, p, r) => s + p * top[i + 1][lim(d + r)], 0)); top[i] = table(d => ruled(Math.abs(d), i - 1) ? sure(d) : R.reduce((s, p, r) => s + p * bot[i][lim(d - r)], 0)); }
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
  // After a touchdown: home's chance, by worth(points added), with a kick or a play for two. choose: 'kick', 'two' (the
  // 2nd overtime's rule), or 'best' (late, when the score decides it), whichever is better for the offense.
  const tryFor = (side, worth, choose) => {
    const kick = TRY * worth(1) + (1 - TRY) * worth(0), two = TWO * worth(2) + (1 - TWO) * worth(0);
    return choose === 'kick' ? kick : choose === 'two' ? two : side === 'home' ? Math.max(kick, two) : Math.min(kick, two);
  };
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
      // matter, not time. In the 2nd, a touchdown must be followed by a try for two. Still tied: even again.
      if (sit.phase === 'end') return sure(d);
      const how = n === 2 ? 'two' : 'best', other = side => side === 'home' ? 'away' : 'home';
      // Home's chance with `side` on offense, home ahead by m; last: the other team has had its turn
      const turn = (side, m, last, go, down, dst) => {
        const next = pts => { const v = m + H(side) * pts; return last ? sure(v) : turn(other(side), v, true, 25, 1, 10); };
        if (n >= 3) return TWO * next(2) + (1 - TWO) * next(0);
        const x = drive(go, down, dst), fg = Math.min(1 - x.td, x.fg * 1.6); return x.td * tryFor(side, p => next(6 + p), how) + fg * next(3) + (1 - x.td - fg) * next(0);
      };
      const from = side => {
        const last = !!sit.otn; if (n < 3 && sit.phase === 'try') return tryFor(side, p => last ? sure(d + H(side) * p) : turn(other(side), d + H(side) * p, true, 25, 1, 10), how);
        return sit.poss ? turn(side, d, last, togo, sit.down || 1, dist) : turn(side, d, last, 25, 1, 10);
      };
      return sit.poss ? from(sit.poss) : (from('home') + from('away')) / 2;
    }
    const t = Math.max(0, num(left)); if (t <= 0 && sit.phase !== 'try') return sure(d);
    // Home's chance ahead by m with x seconds left, when `next` has the ball coming ('' for nobody yet)
    const rest = (m, x, next) => x <= 0 ? sure(m) : normCdf((m + (next ? H(next) * HAVING * Math.min(1, x / 150) : 0)) / Math.sqrt(SPREAD * SPREAD * x / full + .36));
    const how = t < 300 ? 'best' : 'kick';   // with 5 minutes left, the score decides whether to go for two
    const possession = (side, go, down, dst) => {
      const o = side === 'home' ? 'away' : 'home', x = drive(go, down, dst), later = t * t / (t + 150);  // about two and a half minutes a possession
      let td = x.td * (1 - Math.exp(-t / (8 + .9 * go))), fg = x.fg * (1 - Math.exp(-t / (4 + .6 * Math.max(0, go - 20))));
      if (H(side) * d < -3 && t < 180) { td += fg / 2; fg = 0; }                                         // a field goal isn't enough late
      return td * tryFor(side, p => rest(d + H(side) * (6 + p), later, o), how) + fg * rest(d + H(side) * 3, later, o) + (1 - td - fg) * rest(d, later, o);
    };
    if (!sit.poss) return rest(d, t, '');
    const other = sit.poss === 'home' ? 'away' : 'home';
    if (sit.phase === 'try') return tryFor(sit.poss, p => rest(d + H(sit.poss) * p, t, other), how);
    if (sit.phase === 'ko') return possession(other, num(sit.spot) <= 20 ? 58 : 72, 1, 10);               // (poss kicks; from its 20 after a safety)
    return possession(sit.poss, togo, sit.down || 1, dist);
  };

  // ---------- The game so far, for a chart ----------
  // { pts: [{ t, h, a, p, id }], marks: [[from, to, label]], endT, nowT, pNow }: home's chance p and the score (in
  // volleyball, the set's points) after each play, along t; the sets, innings or quarters along the bottom; and the chance
  // now. null when there's nothing to go on. status: '' while playing, 'half' or 'final'.
  const track = (sport, E, meta, events, { status = '', now = Date.now() } = {}) => {
    const m = meta || {}, evs = (events || []).filter(e => e && (e.side === 'home' || e.side === 'away')), final = status === 'final', pts = [{ t: 0, h: 0, a: 0, p: .5 }], marks = [];
    const add = (id, t, sc, p) => pts.push({ t, h: num(sc && sc.home), a: num(sc && sc.away), p, id }), last = () => pts[pts.length - 1];
    let endT, nowT, pNow, lead;
    if (sport === 'volleyball') {
      // Along the bottom: every rally so far, set by set
      const sit = E.newSit(); let n = 0, from = 0, set = 0; pts[0].p = volleyball(m, { sets: {}, live: false });
      for (const e of events || []) {
        E.apply(m, sit, e); if (e.type !== 'pt' || (e.side !== 'home' && e.side !== 'away')) continue;
        const was = sit.set || 1; if (was !== set) { if (set) marks.push([from, n, 'Set ' + set]); from = n; set = was; }
        add(e.id, ++n, sit.live ? sit.sc : sit.hist[sit.hist.length - 1] || sit.sc, volleyball(m, sit));
      }
      if (!n) return null;
      if (sit.live && sit.set !== set) { marks.push([from, n, 'Set ' + set]); from = n; set = sit.set; }   // (the next set has started, with no points yet)
      endT = Math.max(n, sit.live ? from + (Number(m.bestOf) !== 3 && set === 5 ? 25 : 40) : n); marks.push([from, endT, 'Set ' + set]);
      nowT = n; pNow = volleyball(m, sit); lead = sit.sets.home - sit.sets.away;
    } else if (sport === 'baseball' || sport === 'softball') {
      // Along the bottom: the innings, each half inning's plays spread through it
      const half = per => { const x = /^([TB])(\d+)$/.exec(per || ''); return x ? 2 * (+x[2] - 1) + (x[1] === 'B' ? 1 : 0) : -1; }, sit = E.current(events), halves = {};
      for (const e of evs) { const d = E.dataOf(e); if ((e.type === 'pa' || e.type === 'br') && d && d.sit && half(e.period) >= 0) (halves[half(e.period)] = halves[half(e.period)] || []).push([e, d]); }
      const order = Object.keys(halves).map(Number).sort((x, y) => x - y); if (!order.length) return null;
      pts[0].p = baseball(m, E.newSit());
      // The last out of a game that isn't tied: the bottom of the last inning or later, or enough of a lead for a run rule.
      // It's over, though the situation after it is the top of an inning that won't be played.
      const N = int(m.innings || 7, 1, 12), over = (e, d) => { const v = num(d.sit.score && d.sit.score.home) - num(d.sit.score && d.sit.score.away), i = half(e.period); return d.lob != null && i % 2 === 1 && v !== 0 && ((i + 1) / 2 >= N || ruled(Math.abs(v), (i + 1) / 2)) ? sure(v) : null; };
      for (const i of order) halves[i].forEach(([e, d], k, list) => { const o = over(e, d); add(e.id, i + (k + 1) / (list[list.length - 1][1].lob != null ? list.length : list.length + 1), d.sit.score, o == null ? baseball(m, d.sit) : o); });
      const end = halves[order[order.length - 1]].slice(-1)[0], ended = over(end[0], end[1]);
      nowT = Math.max(last().t, final ? 0 : half(E.period(sit))); endT = Math.max(2 * int(m.innings || 7, 1, 12), Math.ceil(nowT / 2) * 2);
      for (let i = 0; i < endT; i += 2) marks.push([i, i + 2, String(i / 2 + 1)]);
      // (still over, unless the stat crew has since corrected the inning or the score)
      lead = num(sit.score.home) - num(sit.score.away); pNow = ended != null && sure(lead) === ended && E.period(sit) === E.period(end[1].sit) ? ended : baseball(m, sit);
    } else if (sport === 'football') {
      // Along the bottom: the game clock. Plays carry no clock time, so each quarter's are spread evenly through it (the
      // chart needs a shape; no made-up time is shown). The chance right now goes by the clock the scorebug shares:
      // without one in a live game, there's no chart.
      const r = E.replay(m, events), sit = r.sit, Q = int(m.qMin || 12, 1, 20) * 60, full = 4 * Q, idx = q => E.otNum(q) ? 3 + E.otNum(q) : Math.max(0, E.QUARTERS.indexOf(q)), start = i => i < 4 ? i * Q : full + (i - 4) * Q / 2;
      const by = {}; for (const p of r.plays) if (p.e.type === 'play' && (p.e.side === 'home' || p.e.side === 'away')) (by[idx(p.before.q)] = by[idx(p.before.q)] || []).push(p);
      const order = Object.keys(by).map(Number).sort((x, y) => x - y); if (!order.length) return null;
      const cur = idx(sit.q), left = final || cur > 3 ? 0 : quarterLeft(m, status, sit.q, by[cur], Q, now); if (left == null) return null;
      for (const i of order) by[i].forEach((p, k, list) => {
        const len = i > 3 ? Q / 2 : i === cur && !final ? Q - left : Q, x = /^(\d+):(\d\d)$/.exec(p.e.min || ''), t = start(i) + (x && i < 4 ? Math.max(0, Q - x[1] * 60 - x[2]) : len * (k + 1) / (list.length + 1));
        add(p.e.id, Math.max(t, last().t), p.after.sc, football(p.after, i > 3 ? 0 : full - t, full));
      });
      const end = Math.max(3, cur); endT = start(end + 1);
      for (let i = 0; i <= end; i++) marks.push([start(i), start(i + 1), i < 4 ? ['1st', '2nd', '3rd', '4th'][i] : i === 4 ? 'OT' : (i - 3) + 'OT']);
      nowT = Math.max(last().t, final ? (cur > 3 ? endT : full) : cur > 3 ? 0 : start(cur) + Q - left);
      // (at halftime the 2nd quarter's last drive is dead: nobody has the ball)
      pNow = football(status === 'half' && sit.q === '2Q' ? { ...sit, poss: '', phase: 'ko' } : sit, cur > 3 ? 0 : full - start(cur) - Q + left, full); lead = sit.sc.home - sit.sc.away;
    } else return null;
    if (final) pNow = sure(lead);
    pts.push({ t: nowT, h: last().h, a: last().a, p: pNow });
    return { pts, marks, endT, nowT, pNow };
  };
  // Football: seconds left in the quarter, from the clock the scorebug shares. It stops being shared for a moment between
  // quarters (the scorebug and the stat keeper change one after the other): then the start of a quarter with no plays yet,
  // or the clock as it last was. null when there's been no clock for 10 minutes.
  const quarterLeft = (m, status, q, plays, Q, now) => {
    const c = m.clock, ago = now - num(m.clockAt), base = c ? num(c.base) : 0;
    if (status === 'half') return q === '2Q' ? 0 : Q;
    if (c && m.clockSrc === 'scorebug' && ago < 150000) return Math.max(0, Math.min(Q, (base - (c.run ? Math.max(0, now - num(c.startedAt)) : 0)) / 1000));
    if (!c) return null;
    if (!plays || !plays.length) return Q;
    return ago < 600000 ? Math.max(0, Math.min(Q, base / 1000)) : null;
  };

  const api = { volleyball, baseball, football, track, restOf };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.EotaWin = api;
})(typeof window !== 'undefined' ? window : globalThis);

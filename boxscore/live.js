/* EOTA live box score: reads the current game from the stat keeper (workers/stat-keeper) and keeps it current.
   Used by fbca.tv/boxscore and the live card on the home page.

   Which game: the soccer, basketball, baseball, softball, volleyball and football stat keepers are each read once; the one with the most recent activity
   (a play, a clock check-in from the scorebug, or a new game) is shown. Then one WebSocket keeps it live: the stat
   keeper pushes each play as it's recorded, so a page never has to ask again. That matters for Cloudflare's free
   plan (100,000 requests a day for the whole account): a viewer costs one connection plus a keep-alive every
   25 seconds (answered without waking the server), not a request every few seconds. A connection that hears
   nothing for 60 seconds has stalled: it's let go and a new one opened (2 s, 4 s, 8 s ... up to 30 s apart), and
   the page reads the game once a minute until one opens. A tab in the background closes its connection after 30
   seconds and reconnects when it's visible again; one back sooner checks its connection answers. If the WebSocket
   keeps failing the page also falls back to reading the game once a minute.

   LIVE comes from the schedule, as on the home page: a soccer or basketball game counts as live from 5 minutes before
   its start to 3 hours after (cancelled and postponed games never do), and only with stats recorded for it. The
   scorebug tells the stat keeper when the game is at halftime or final (meta.status), and the LIVE tag follows.

   ?skapi=http://localhost:PORT points at a local stat keeper for testing; ?game=soccer|basketball|baseball|softball|volleyball|football picks one.
   Baseball and softball use graphics/baseball.js (EotaBaseball) for their stats, as the stat keeper and scorebug do, and
   volleyball uses graphics/volleyball.js (EotaVolleyball), and football graphics/football.js (EotaFootball). */
(() => {
  const params = new URLSearchParams(location.search), practiceOk = params.get('practice') === '1';
  const local = params.get('skapi');
  const API = local && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(local) ? local : 'https://eota-stat-keeper.clee-625.workers.dev';
  const WS = API.replace(/^http/, 'ws');
  const GAMES = ['basketball', 'soccer', 'baseball', 'softball', 'volleyball', 'football'];
  const BALL = sport => sport === 'baseball' || sport === 'softball';
  const VB = sport => sport === 'volleyball';
  const FBALL = sport => sport === 'football';
  const SPORT_NAME = { basketball: 'Basketball', soccer: 'Soccer', baseball: 'Baseball', softball: 'Softball', volleyball: 'Volleyball', football: 'Football' };
  const SHOW_MS = 12 * 3600000;  // fbca.tv/boxscore keeps the last game up this long
  const LIVE_LEAD_MIN = 5, LIVE_DURATION_HRS = 3; // the home page's live window
  const STATS_LEAD_MS = 2 * 3600000; // stats recorded from 2 hours before the start count as this game's

  // ---------- The schedule ----------
  const sportOfScheduled = g => /soccer/i.test(g.sport || '') ? 'soccer' : /basketball/i.test(g.sport || '') ? 'basketball' : /softball/i.test(g.sport || '') ? 'softball' : /baseball/i.test(g.sport || '') ? 'baseball' : /volleyball/i.test(g.sport || '') ? 'volleyball' : /football/i.test(g.sport || '') ? 'football' : '';
  const isOff = g => /^(cancell?ed|postponed)$/i.test(g.status || '');
  // The scheduled soccer or basketball game in its live window now, if any: { sport, start, game }.
  const liveScheduled = (games, now = Date.now()) => {
    const on = (games || []).map(g => ({ g, start: Date.parse(g.start), sport: sportOfScheduled(g) }))
      .filter(x => x.sport && !isOff(x.g) && now >= x.start - LIVE_LEAD_MIN * 60000 && now <= x.start + LIVE_DURATION_HRS * 3600000)
      .sort((a, b) => b.start - a.start);
    return on[0] ? { sport: on[0].sport, start: on[0].start, game: on[0].g } : null;
  };
  // The schedule entry for a game: same sport, same day (local time) as `when` (ms, when the stat crew started it). On a
  // doubleheader day (girls at 5, boys at 7), the one whose start is closest to `when`.
  const scheduleFor = (games, sport, when) => {
    const day = d => { const x = new Date(d); return x.getFullYear() + '-' + x.getMonth() + '-' + x.getDate(); }, want = day(when);
    const same = (games || []).filter(g => sportOfScheduled(g) === sport && !isOff(g) && day(Date.parse(g.start)) === want);
    return same.sort((a, b) => Math.abs(Date.parse(a.start) - when) - Math.abs(Date.parse(b.start) - when))[0] || null;
  };
  const loadSchedule = () => fetch('/schedule.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : null).then(d => (d && d.games) || []).catch(() => null);

  // ---------- In step with the video (fbca.tv's watch page) ----------
  // The watch page's video runs 20 to 40 seconds behind the game (the encoder, Wowza's chunks, the player's buffer).
  // Told how far behind it is (watch's behindMs), the box score shows the game as it was at the moment on screen: the
  // plays entered by then, and the clock, period and halftime/final the scorebug had shared by then. 0 = live
  // (fbca.tv/boxscore, and the watch page before its video plays).
  let behind = 0;
  const now = () => Date.now() - behind;
  // Milliseconds a shared clock has run since it was started (none when the moment shown is before it started)
  const ran = c => c.run ? Math.max(0, now() - (c.startedAt || now())) : 0;
  // What the scorebug shares that changes as the game goes on (the rest of the meta, names, rosters and colors, is
  // shown as it is now)
  const TIMED_META = ['period', 'clock', 'clockAt', 'clockSrc', 'status', 'timeouts', 'dec'];

  // ---------- Reading a game ----------
  const latestAt = st => {
    if (!st || !st.meta) return 0;
    const ev = st.events || [], m = st.meta;
    return Math.max(m.startedAt || 0, m.liveAt || 0, ...ev.map(e => e.at || 0));
  };
  // Before "Start the game" on the stat page and before the first play, a new game is pregame: the matchup, records and
  // rosters at 0-0, with no clock (the gym clock may be running a JV game before ours) and no LIVE tag. The scorebug's
  // clock alone never brings a game back to show (latestAt leaves it out), for the same reason.
  const isPractice = st => !!(st && st.meta && st.meta.practice);
  const isPregame = st => !!st && !!st.meta && st.meta.status !== 'final' && !st.meta.liveAt && !(st.events || []).length;
  const B_KEYS = ['m2', 'x2', 'm3', 'x3', 'mft', 'xft', 'oreb', 'dreb', 'ast', 'stl', 'blk', 'to', 'pf'];
  const S_KEYS = ['goal', 'ast', 'sog', 'shot', 'save', 'corner', 'foul', 'offside', 'yc', 'rc', 'og'];
  const zero = keys => Object.fromEntries(keys.map(k => [k, 0]));

  // Largest lead and percent led, for basketball team stats. The same code is in boxscore/live.js and
  // graphics/basketball-scorebug.html. The scoring plays, in the order entered, give the running score: a team's largest
  // lead is the most it was ahead by at any point. Percent led is the share of the game time played that a team was
  // ahead, timed by the game clock each play is stamped with (the stat page stamps plays while the scorebug shares its
  // clock). If any scoring play has no stamp, percent led stays blank rather than guess.
  const LEAD_PTS = { m2: 2, m3: 3, mft: 1 }, LEAD_PERIODS = ['1Q', '2Q', '3Q', '4Q', 'OT', 'OT2', 'OT3', 'OT4'];
  // Game time in seconds from the opening tip to `left` seconds left in period p (the stat keeper's period names).
  const leadClock = (qMin, otMin) => {
    const q = (qMin || 8) * 60, ot = (otMin || 4) * 60, len = i => i < 4 ? q : ot;
    const at = (p, left) => { const i = LEAD_PERIODS.indexOf(p); return i < 0 || !(left >= 0) ? null : (i < 4 ? i * q : 4 * q + (i - 4) * ot) + Math.max(0, len(i) - left); };
    return { at, end: p => at(p, 0) };
  };
  // → { big: {home, away}, led: {home, away} (seconds, up to the last scoring play), last (its game time),
  //     diff (home minus away after it), timed (every scoring play had a clock stamp), endPer (latest period played) }
  const leadTrack = (events, clock) => {
    let h = 0, a = 0, last = 0, timed = true, endI = 0;
    const big = { home: 0, away: 0 }, led = { home: 0, away: 0 };
    for (const e of events) {
      endI = Math.max(endI, LEAD_PERIODS.indexOf(e.period));
      const pts = LEAD_PTS[e.type]; if (!pts || (e.side !== 'home' && e.side !== 'away')) continue;
      const m = /^(\d+):(\d\d)$/.exec(e.min || ''), t = m ? clock.at(e.period, +m[1] * 60 + +m[2]) : null;
      if (t == null) timed = false;
      else if (timed) { if (t > last) { if (h > a) led.home += t - last; else if (a > h) led.away += t - last; } last = Math.max(last, t); }
      if (e.side === 'home') h += pts; else a += pts;
      big.home = Math.max(big.home, h - a); big.away = Math.max(big.away, a - h);
    }
    return { big, led, last, diff: h - a, timed, endPer: LEAD_PERIODS[endI] };
  };
  // Percent led for each side (0 to 1) at game time `now` in seconds (the last scoring play when unknown); null when untimed.
  const leadPct = (L, now) => {
    if (!L || !L.timed) return null;
    const end = Math.max(L.last, now || 0), led = { ...L.led };
    if (L.diff > 0) led.home += end - L.last; else if (L.diff < 0) led.away += end - L.last;
    return end > 0 ? { home: led.home / end, away: led.away / end } : { home: 0, away: 0 };
  };

  // Who's on the floor and minutes played (basketball). The same code is in boxscore/live.js and
  // graphics/basketball-stats.html. The stat keeper sets each team's five starters (meta.starters) and records each
  // substitution as an "out" and an "in" play, stamped with the game clock like every play. Starters go in at the
  // opening tip. A player's minutes are the game time between going in and coming out (or now, while still on the
  // floor): game clock, so timeouts and halftime don't count. If any of a team's subs has no clock stamp (the scorebug
  // wasn't sharing its clock), that team's minutes stay blank rather than guess.
  // Game time now, in seconds from the opening tip: the shared clock, or the end of the period at halftime / the final.
  // Pregame (no "Start the game" and no plays), none: the gym clock may be running a JV game before ours.
  const gameNow = (m, clock, evs) => {
    if (m.status === 'final' || m.status === 'half') return clock.end(m.period);
    if (!m.liveAt && !(evs || []).length) return null;
    const c = m.clock;
    if (!c || m.clockSrc !== 'scorebug' || now() - (m.clockAt || 0) >= 150000) return null;
    return clock.at(m.period, Math.max(0, (c.base || 0) - ran(c)) / 1000);
  };
  // → { floor: five slots of player ids (null = open; a sub takes the slot of the player going out),
  //     secs: { id: seconds played } or null when untimed }
  const floorTrack = (events, starters, side, clock, now) => {
    const floor = (starters || []).slice(0, 5), inAt = new Map(floor.map(id => [id, 0])), secs = {};
    while (floor.length < 5) floor.push(null);
    let timed = true, lastT = 0;
    for (const e of events) {
      if (e.side !== side || (e.type !== 'in' && e.type !== 'out')) continue;
      const m = /^(\d+):(\d\d)$/.exec(e.min || ''), t = m ? clock.at(e.period, +m[1] * 60 + +m[2]) : null;
      if (t == null) timed = false; else lastT = Math.max(lastT, t);
      const slot = floor.indexOf(e.player);
      if (e.type === 'out' && slot >= 0) {
        const t0 = inAt.get(e.player);
        if (t != null && t0 != null) secs[e.player] = (secs[e.player] || 0) + Math.max(0, t - t0);
        floor[slot] = null; inAt.delete(e.player);
      } else if (e.type === 'in' && slot < 0) {
        const open = floor.indexOf(null);
        if (open >= 0) floor[open] = e.player; else floor.push(e.player);
        inAt.set(e.player, t);
      }
    }
    const end = now == null ? lastT : Math.max(now, lastT);
    for (const [id, t0] of inAt) if (t0 != null) secs[id] = (secs[id] || 0) + Math.max(0, end - t0);
    return { floor, secs: timed ? secs : null };
  };
  // Minutes as box scores show them: whole minutes, rounded.
  const minText = sec => sec == null ? '–' : String(Math.round(sec / 60));

  // ---------- Baseball and softball: the same stats as the stat keeper and scorebug (graphics/baseball.js) ----------
  const ORD = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
  const halfName = per => { const x = /^([TB])(\d+)$/.exec(per || ''); return x ? (x[1] === 'T' ? 'Top ' : 'Bottom ') + ORD(+x[2]) : per || ''; };
  const halfIdx = per => { const x = /^([TB])(\d+)$/.exec(per || ''); return x ? 2 * +x[2] + (x[1] === 'B' ? 1 : 0) : 0; };
  const BALL_PLAYS = ['pa', 'br', 'pc'];
  const computeBall = (sport, st) => {
    const BB = window.EotaBaseball, m = st.meta, evs = st.events || [], S = BB.compute(m, evs), out = { sport, meta: m, sides: {}, ball: S };
    for (const side of ['home', 'away']) {
      const roster = (m.rosters && m.rosters[side]) || [], bat = Object.values(S.bat[side]), pit = Object.values(S.pit[side]);
      const sum = (list, k) => list.reduce((n, x) => n + (x[k] || 0), 0);
      const tot = { ...S.team[side], AB: sum(bat, 'AB'), RBI: sum(bat, 'RBI'), BB: sum(bat, 'BB'), SO: sum(bat, 'SO'), HR: sum(bat, 'HR'), SB: sum(bat, 'SB'),
                    '2B': sum(bat, '2B'), '3B': sum(bat, '3B'), NP: sum(pit, 'NP') };
      out.sides[side] = { name: (m.names && m.names[side]) || (side === 'home' ? 'FBCA' : 'Opponent'), color: (m.colors && m.colors[side]) || '#333333',
                          players: roster, tot, score: S.team[side].R };
    }
    const plays = evs.filter(e => BALL_PLAYS.includes(e.type));
    out.latest = plays.length ? plays[plays.length - 1] : null;
    out.plays = evs.length; out.events = evs;
    return out;
  };
  // Who batted, in batting order (subs after), and who pitched, in the order they came in
  const ballBatters = (g, side) => {
    const BB = window.EotaBaseball, m = g.meta, lines = g.ball.bat[side], roster = g.sides[side].players, byId = new Map(roster.map(p => [p.id, p]));
    const order = BB.orderOf(m, side), seen = new Set(), out = [];
    for (const o of order) { const p = byId.get(o.id); if (p && !seen.has(p.id)) { seen.add(p.id); out.push({ p, pos: o.pos || '', line: lines[p.id] || BB.zero(BB.BAT_KEYS) }); } }
    for (const id of Object.keys(lines)) { const p = byId.get(id); if (p && !seen.has(id)) { seen.add(id); out.push({ p, pos: '', line: lines[id] }); } }
    return out;
  };
  const ballPitchers = (g, side) => {
    const lines = g.ball.pit[side], byId = new Map(g.sides[side].players.map(p => [p.id, p])), dec = g.meta.dec || {};
    return Object.keys(lines).map(id => byId.get(id)).filter(Boolean).map(p => ({ p, line: lines[p.id],
      dec: ['W', 'L', 'S'].find(k => dec[k] && dec[k].side === side && dec[k].id === p.id) || '' }));
  };
  const ballWords = (g, e) => {
    const BB = window.EotaBaseball, d = BB.dataOf(e) || {}, runs = (d.runs || []).length;
    if (e.type === 'pa') return { title: d.r === 'HR' && runs === 4 ? 'Grand slam' : (BB.RESULTS[d.r] || {}).l || d.r, runs, rbi: d.rbi || 0, d };
    if (e.type === 'br') return { title: BB.RUNS[d.r] || d.r, runs, rbi: 0, d };
    if (e.type === 'pc') return { title: 'Pitching change', runs: 0, rbi: 0, d };
    return { title: e.type, runs: 0, rbi: 0, d };
  };

  // ---------- Volleyball: the same rules and stats as the stat keeper and scorebug (graphics/volleyball.js) ----------
  // The score is sets won; the set under way shows in the middle of the scoreboard. The same words and numbers are in the
  // app (LiveStats.swift), the Lock Screen banner (workers/stat-keeper/push.js) and Roku (workers/stat-keeper/tv.js).
  const VB_PLAYS = ['pt', 'to', 'sub', 'set'];
  const computeVb = (sport, st) => {
    const V = window.EotaVolleyball, m = st.meta, evs = st.events || [], sit = V.replay(m, evs), T = V.tally(m, evs), out = { sport, meta: m, sides: {}, vb: { sit } };
    const numOf = p => { const n = parseInt(p.num, 10); return Number.isNaN(n) ? 999 : n; };
    for (const side of ['home', 'away']) {
      const roster = (m.rosters && m.rosters[side]) || [], lines = T[side].players;
      const players = roster.map(p => ({ ...p, ...(lines[p.id] || { ...V.blankLine(), blk: 0, hit: null }), any: !!lines[p.id] }))
        .sort((a, b) => numOf(a) - numOf(b) || String(a.num).length - String(b.num).length || String(a.name).localeCompare(String(b.name)));
      out.sides[side] = { name: (m.names && m.names[side]) || (side === 'home' ? 'FBCA' : 'Opponent'), color: (m.colors && m.colors[side]) || '#333333',
                          players, tot: T[side].tot, score: sit.sets[side] };
    }
    const plays = evs.filter(e => VB_PLAYS.includes(e.type) && out.sides[e.side]);
    out.latest = plays.length ? plays[plays.length - 1] : null;
    out.plays = evs.length; out.events = evs;
    return out;
  };
  // Each play's situation after it (to number the sets and give the score after every rally): from the play's own
  // data.sit when it has one, else by replaying.
  const vbAfter = g => {
    if (g.vb.after && g.vb.after.n === g.events.length) return g.vb.after.map;
    const V = window.EotaVolleyball, sit = V.newSit(), map = new Map();
    for (const e of g.events) { V.apply(g.meta, sit, e); map.set(e.id, V.clone(sit)); }
    g.vb.after = { n: g.events.length, map };
    return map;
  };
  const vbSetName = n => 'Set ' + n;
  // A play in words: { title, who, what, desc, score (after, away-home), side, big, mark }
  const vbWords = (g, e) => {
    const V = window.EotaVolleyball, d = V.dataOf(e), sit = vbAfter(g).get(e.id) || g.vb.sit, other = e.side === 'home' ? 'away' : 'home';
    const team = s => g.sides[s].name, who = (s, id) => playerName(g, s, id), sc = sit.sc;
    const out = { side: e.side, score: sc.away + '-' + sc.home, set: sit.set, big: false, mark: '' };
    if (e.type === 'pt') {
      const how = V.HOW[d.how] ? d.how : 'P', label = V.HOW[how][0], kind = V.HOW[how][1];
      out.title = label;
      if (kind === 'by') {
        out.who = how === 'B' && Array.isArray(d.blk) && d.blk.length ? d.blk.slice(0, 3).map(id => who(e.side, id)).join(' & ') : who(e.side, d.by || e.player);
        out.what = label.toLowerCase() + (how === 'K' && d.ast ? ', set by ' + who(e.side, d.ast) : '');
        out.desc = [out.who, how === 'K' && d.ast ? 'set by ' + who(e.side, d.ast) : '', how === 'A' && d.rec ? 'on ' + who(other, d.rec) : ''].filter(Boolean).join(' · ');
      } else if (kind === 'err') {
        const by = d.err && d.err !== 'team' ? who(other, d.err) + ' (' + team(other) + ')' : team(other);
        out.who = team(e.side); out.what = 'point on ' + (/^[aeiou]/i.test(label) ? 'an ' : 'a ') + label.toLowerCase() + ' by ' + by; out.desc = label + ' by ' + by;
      } else { out.who = team(e.side); out.what = how === 'PEN' ? 'penalty point' : 'point'; out.desc = how === 'PEN' ? 'Penalty point for ' + team(e.side) : ''; }
      // The rally that won a set (or the match)
      const idx = g.events.indexOf(e), before = idx > 0 ? vbAfter(g).get(g.events[idx - 1].id) : null;
      if (!sit.live && sit.hist.length && before && before.live) {
        {
          const h = sit.hist[sit.hist.length - 1], w = h.home > h.away ? 'home' : 'away';
          out.big = true;
          out.mark = sit.over ? team(sit.winner) + ' wins the match ' + Math.max(sit.sets.home, sit.sets.away) + '-' + Math.min(sit.sets.home, sit.sets.away)
            : vbSetName(sit.hist.length) + ' to ' + team(w) + ', ' + Math.max(h.home, h.away) + '-' + Math.min(h.home, h.away);
        }
      }
    } else if (e.type === 'to') {
      out.title = 'Timeout'; out.who = team(e.side); out.what = 'timeout' + (e.note ? ' (' + e.note + ')' : ''); out.desc = team(e.side) + ' ' + out.what;
    } else if (e.type === 'sub') {
      out.title = 'Substitution'; out.who = who(e.side, e.player); out.what = 'in for ' + who(e.side, d.out); out.desc = out.who + ' in for ' + who(e.side, d.out);
    } else if (e.type === 'set') {
      out.title = vbSetName(sit.set) + ' begins'; out.who = team(e.side); out.what = 'serves first'; out.desc = team(e.side) + ' serves first'; out.score = '';
    } else { out.title = V.label(e); out.who = team(e.side); out.what = out.title.toLowerCase(); out.desc = out.title; }
    return out;
  };
  // The middle of the scoreboard: the set under way and its points (away-home), or the set just finished
  const vbBoard = g => {
    const t = g.vb.sit;
    if (t.live) return { per: vbSetName(t.set), pts: t.sc.away + '-' + t.sc.home };
    if (t.hist.length && !t.over) { const h = t.hist[t.hist.length - 1]; return { per: 'End of set ' + t.hist.length, pts: h.away + '-' + h.home }; }
    return { per: t.set ? vbSetName(t.set) : 'Set 1', pts: '' };
  };

  // ---------- Football: the same rules and words as the stat keeper and scorebug (graphics/football.js) ----------
  // The quarter, possession, down, ball spot and timeouts come from the plays; only the clock comes from the scorebug.
  // The line score, drives and stat tables are the ones on graphics/football-stats.html and football-announcers.html:
  // keep them alike.
  const FB_SCRIM = ['run', 'pass', 'inc', 'sack', 'int'];
  const fbKind = p => window.EotaFootball.dataOf(p.e).k;
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
  const fbAvg = (a, b) => b ? (a / b).toFixed(1) : '0.0';
  const fbHalf = v => Number.isInteger(v) ? String(v) : v.toFixed(1); // a shared sack or tackle for loss: 1.5
  const fbYards = n => n + (Math.abs(n) === 1 ? ' yard' : ' yards');
  const computeFb = (sport, st) => {
    const F = window.EotaFootball, m = st.meta, evs = st.events || [], r = F.replay(m, evs), sit = r.sit, P = r.plays, out = { sport, meta: m, sides: {} };
    for (const side of F.SIDES) {
      const roster = (m.rosters && m.rosters[side]) || [], lines = r.tal.players[side], byId = new Map(roster.map(p => [p.id, p]));
      // The roster, and anyone with stats who has since been taken off it. A play credited to the team counts in the team's numbers only.
      const gone = Object.keys(lines).filter(id => !byId.has(id)).map(id => ({ id, num: '', name: 'Removed player' }));
      out.sides[side] = { name: (m.names && m.names[side]) || (side === 'home' ? 'FBCA' : 'Opponent'), color: (m.colors && m.colors[side]) || '#333333',
                          players: [...roster, ...gone].map(p => ({ ...F.LINE(), ...lines[p.id], ...p })), tot: r.tal.team[side], score: sit.sc[side] };
    }
    const played = P.some(p => p.e.type === 'play'), lastPer = P.map(p => p.e.type).lastIndexOf('per');
    // Between the halves: the 3rd quarter is started on the stat keeper, but nothing has been played in it
    const half2 = sit.q === '3Q' && !P.slice(lastPer + 1).some(p => p.e.type === 'play');
    // Before the game: who kicks off may be set already, but there's been no play (and the crew didn't start it partway through)
    const pre = m.status !== 'final' && !m.liveAt && !played && sit.q === '1Q' && !(sit.sc.home + sit.sc.away);
    out.fb = { sit, plays: P, tal: r.tal, names: { home: out.sides.home.name, away: out.sides.away.name }, half2, pre };
    // What the stat crew set by hand isn't a play to show
    const shown = P.filter(p => p.e.type !== 'fix' && out.sides[p.e.side]);
    out.fb.last = shown.length ? shown[shown.length - 1] : null;
    out.latest = out.fb.last && out.fb.last.e;
    out.plays = evs.length; out.events = evs;
    return out;
  };
  // Halftime only at the half: once the 3rd quarter's plays come in, the game is on even if the scorebug still says half
  const statusOf = g => {
    const s = (g.meta && g.meta.status) || '';
    return g.fb && s === 'half' && g.fb.sit.q !== '2Q' && !g.fb.half2 ? '' : s;
  };
  // "2nd quarter", "Overtime", "2nd overtime"
  const fbQ = q => { const F = window.EotaFootball, n = F.otNum(q); return n === 1 ? 'Overtime' : n ? ORD(n) + ' overtime' : F.qName(q) + ' quarter'; };
  // The ball in words with the short names: "FBCA 34", "50"
  const fbSpot = (g, side, yard) => window.EotaFootball.spotText({ poss: side, spot: yard }, { home: abbr(g.sides.home.name), away: abbr(g.sides.away.name) });
  // Points by quarter: each play's points go to the quarter it started in
  const fbLine = g => {
    const qs = ['1Q', '2Q', '3Q', '4Q'], pts = {}, F = window.EotaFootball;
    for (const p of g.fb.plays) {
      const q = p.before.q; if (!qs.includes(q)) qs.push(q);
      for (const s of F.SIDES) { const d = p.after.sc[s] - p.before.sc[s]; if (d) { pts[q] = pts[q] || { home: 0, away: 0 }; pts[q][s] += d; } }
    }
    const now = g.fb.sit.q, used = qs.filter((q, i) => i < 4 || pts[q] || q === now); if (!used.includes(now)) used.push(now);
    return { qs: used, pts, now: used.indexOf(now) };
  };
  // The drive going on (or the last one) in a run of plays: the team with the ball and its plays since it got it. Yards:
  // where the ball is (or where the drive ended) less where it started, so penalties count. at: the event that gave it the ball.
  const fbDriveOf = (P, sit) => {
    const inDrive = (p, side) => p.e.type === 'play' && p.before.phase === 'scrim' && p.before.poss === side;
    let i = P.length - 1, side = '';
    if (sit.phase === 'scrim' && sit.poss) side = sit.poss;
    else { while (i >= 0 && !(P[i].before.poss && inDrive(P[i], P[i].before.poss))) i--; if (i < 0) return null; side = P[i].before.poss; }
    let first = -1, at = -1;
    for (; i >= 0; i--) {
      const p = P[i], same = p.after.phase === p.before.phase && p.after.poss === p.before.poss;
      if (p.e.type === 'to' || ((p.e.type === 'per' || p.e.type === 'fix') && same)) continue;
      if (inDrive(p, side)) { first = i; continue; }
      at = i; break;
    }
    const drive = first < 0 ? [] : P.slice(first).filter(p => inDrive(p, side));
    const ended = !(sit.phase === 'scrim' && sit.poss === side), lp = drive[drive.length - 1];
    const start = drive.length ? drive[0].before.spot : sit.spot;
    const end = !ended ? sit.spot : !lp ? start : lp.after.phase === 'try' && lp.after.poss === side ? 100 : lp.after.phase === 'scrim' && lp.after.poss === side ? lp.after.spot : lp.before.spot;
    return { at, side, ended, start, lp, q: drive.length ? drive[0].before.q : sit.q, n: drive.filter(p => FB_SCRIM.includes(fbKind(p))).length, yds: end - start, fd: drive.filter(p => p.out.res === 'first').length };
  };
  // How a drive that's over ended, from its last play
  const fbDriveEnd = (P, d, final) => {
    const lp = d.lp; if (!lp) return '';
    const F = window.EotaFootball, k = fbKind(lp), x = F.dataOf(lp.e), opp = F.other(d.side), theirs = lp.after.sc[opp] - lp.before.sc[opp];
    const back = theirs === 6 ? ', returned for a touchdown' : theirs === 2 ? ', and a safety' : '';
    if (lp.after.sc[d.side] - lp.before.sc[d.side] === 6) return 'touchdown';
    if (k === 'fg') return x.res === 'good' ? 'field goal' : (x.res === 'blk' ? 'blocked field goal' : 'missed field goal') + back;
    if (k === 'punt') return (x.res === 'blk' ? 'blocked punt' : 'punt') + back;
    if (k === 'int') return 'interception' + back;
    if (x.fum && x.fum.rec === 'def') return 'lost fumble' + back;
    if (theirs === 2) return 'safety';
    if (lp.after.poss !== d.side) return 'turnover on downs';
    const next = P.slice(P.indexOf(lp) + 1).find(p => p.e.type === 'per' && (p.after.phase !== p.before.phase || p.after.poss !== p.before.poss));
    return next ? (next.after.q === '3Q' ? 'end of the half' : 'end of ' + (F.otNum(next.before.q) === 1 ? 'overtime' : 'the ' + fbQ(next.before.q))) : final ? 'end of the game' : '';
  };
  // Every drive that's over, newest first
  const fbDrives = g => {
    const P = g.fb.plays, final = g.status === 'final', out = [];
    for (let d = fbDriveOf(P, g.fb.sit); d; d = d.at < 0 ? null : fbDriveOf(P.slice(0, d.at + 1), { phase: '' })) {
      if (d.lp && (d.ended || final)) out.push({ ...d, how: fbDriveEnd(P, d, final) });
    }
    return out;
  };
  // A touchdown or field goal from scrimmage: the drive it ended ("7 plays, 65 yards")
  const fbScoringDrive = (g, x) => {
    const P = g.fb.plays, i = P.findIndex(p => p.e.id === x.e.id), d = ['run', 'pass', 'sack', 'fg'].includes(fbKind(x)) && x.before.phase === 'scrim' ? fbDriveOf(P.slice(0, i + 1), P[i].after) : null;
    return d && d.side === x.side && x.before.poss === x.side && d.n ? plural(d.n, 'play') + ', ' + fbYards(d.yds) : '';
  };
  // A play in words, with the players' names
  const fbDescribe = (g, p) => window.EotaFootball.describe(p.e, p.before, p.after,
    (side, id) => ((g.meta.rosters && g.meta.rosters[side]) || []).some(x => x.id === id) ? playerName(g, side, id) : 'Removed player', g.fb.names);
  // A play's title: what it scored, else what it was
  const fbTitle = p => {
    const F = window.EotaFootball, d = F.dataOf(p.e), kind = F.scoreKind(p.before, p.after, p.e), off = p.e.side;
    if (p.e.type === 'to') return 'Timeout';
    if (p.e.type === 'per') return fbQ(p.after.q) + ' begins';
    if (p.e.type === 'fix') return 'Score corrected';
    if (kind === 'TD') return 'Touchdown';
    if (kind === 'FG') return 'Field goal';
    if (kind === 'XP') return 'Extra point';
    if (kind === 'SAF') return 'Safety';
    if (kind === '2PT') return p.after.sc[off] > p.before.sc[off] ? 'Two-point try' : 'Try returned for 2';
    if (d.k === 'int') return 'Interception';
    if (d.fum && d.fum.rec === 'def') return 'Fumble lost';
    if (p.out.res === 'downs') return 'Turnover on downs';
    return d.k === 'ko' ? F.ddText({ ...p.before, phase: 'ko' }) : d.k === 'punt' ? (d.res === 'blk' ? 'Punt blocked' : 'Punt') : d.k === 'fg' ? (d.res === 'blk' ? 'Field goal blocked' : 'Field goal missed')
      : { run: 'Rush', pass: 'Pass complete', inc: 'Incomplete pass', sack: 'Sack', xp: 'Extra point no good', two: 'Two-point try no good', pen: 'Penalty', saf: 'Safety' }[d.k] || 'Play';
  };
  const fbScored = p => window.EotaFootball.SIDES.find(s => p.after.sc[s] !== p.before.sc[s]) || '';
  // Whose play it is: the team that scored, the team penalized, else the team with the ball (or the kicking team)
  const fbSide = p => { const d = window.EotaFootball.dataOf(p.e); return fbScored(p) || (d.k === 'pen' && (d.pen === 'home' || d.pen === 'away') ? d.pen : p.e.side); };
  // A score or a turnover gets the red LATEST tag
  const fbBig = p => !!fbScored(p) || ['Interception', 'Fumble lost', 'Turnover on downs'].includes(fbTitle(p));
  // "3rd & 7 at FBCA 34", for a play from scrimmage
  const fbDown = (g, p) => p.e.type === 'play' && p.before.phase === 'scrim' && p.before.poss ? window.EotaFootball.ddText(p.before) + ' at ' + fbSpot(g, p.before.poss, p.before.spot) : '';
  // The plays to list: not the quarter starts (they're headings) nor what the crew set by hand, unless it changed the score
  const fbList = g => g.fb.plays.filter(p => g.sides[p.e.side] && (p.e.type === 'play' || p.e.type === 'to' || (p.e.type === 'fix' && fbScored(p))));
  // Each player table: its name, who's in it, and its columns. A third entry in a column is what the spreadsheet has
  // instead ("4/9" would open as a date).
  const FB_TABLES = [
    ['Passing', L => L.att > 0, [['C/ATT', L => L.cmp + '/' + L.att, [['CMP', L => L.cmp], ['ATT', L => L.att]]], ['YDS', L => L.pyds], ['TD', L => L.ptd], ['INT', L => L.pint], ['LNG', L => L.plng]]],
    ['Rushing', L => L.car > 0, [['CAR', L => L.car], ['YDS', L => L.ryds], ['AVG', L => fbAvg(L.ryds, L.car)], ['TD', L => L.rtd], ['LNG', L => L.rlng]]],
    ['Receiving', L => L.rec > 0 || L.tgt > 0, [['REC', L => L.rec], ['YDS', L => L.cyds], ['TD', L => L.ctd], ['LNG', L => L.clng], ['TGT', L => L.tgt]]],
    ['Defense', L => L.tk || L.sk || L.int || L.ff || L.fr || L.pbu || L.blk || L.dtd || L.d2, [['SOLO', L => L.solo], ['AST', L => L.ast], ['TOT', L => L.tk],
      ['TFL', L => fbHalf(L.tfl)], ['SK', L => fbHalf(L.sk)], ['INT', L => L.int], ['FF', L => L.ff], ['FR', L => L.fr], ['PBU', L => L.pbu], ['BLK', L => L.blk], ['TD', L => L.dtd]]],
    ['Kicking', L => L.fga || L.xpa, [['FG', L => L.fgm + '/' + L.fga, [['FGM', L => L.fgm], ['FGA', L => L.fga]]], ['LNG', L => L.fglng], ['XP', L => L.xpm + '/' + L.xpa, [['XPM', L => L.xpm], ['XPA', L => L.xpa]]], ['PTS', L => L.fgm * 3 + L.xpm]]],
    ['Punting', L => L.pn, [['NO', L => L.pn], ['YDS', L => L.pnyds], ['AVG', L => fbAvg(L.pnyds, L.pn)], ['LNG', L => L.pnlng]]],
    ['Returns', L => L.kr || L.pr, [['KR', L => L.kr], ['YDS', L => L.kryds, [['KR YDS', L => L.kryds]]], ['PR', L => L.pr], ['YDS', L => L.pryds, [['PR YDS', L => L.pryds]]], ['TD', L => L.rettd]]]
  ];
  // A table's rows for a team, by most yards or plays
  const fbRows = (g, side, test) => {
    const rank = L => L.pyds + L.ryds + L.cyds + L.tk * 10 + L.pn, by = new Map(g.sides[side].players.map(p => [p.id, p]));
    return Object.keys(g.fb.tal.players[side]).map(id => by.get(id)).filter(p => p && test(p)).sort((a, b) => rank(b) - rank(a));
  };

  // Players and team totals for both sides, the score, and the latest play.
  const compute = (sport, st) => {
    if (BALL(sport)) return computeBall(sport, st);
    if (VB(sport)) return computeVb(sport, st);
    if (FBALL(sport)) return computeFb(sport, st);
    const m = st.meta, keys = sport === 'soccer' ? S_KEYS : B_KEYS, out = { sport, meta: m, sides: {} };
    for (const side of ['home', 'away']) {
      const roster = (m.rosters && m.rosters[side]) || [], players = new Map(roster.map(p => [p.id, { ...p, ...zero(keys), any: false }]));
      const tot = zero(keys);
      for (const e of st.events || []) {
        if (e.side !== side || !keys.includes(e.type)) continue;
        tot[e.type]++;
        const p = players.get(e.player);
        if (p) { p[e.type]++; p.any = true; }
      }
      // The whole roster, by number (#0 first, then #00, then #1...; no number goes last): players with nothing recorded yet show zeros (dimmed).
      const numOf = p => { const n = parseInt(p.num, 10); return Number.isNaN(n) ? 999 : n; };
      const list = [...players.values()].sort((a, b) => numOf(a) - numOf(b) || String(a.num).length - String(b.num).length || a.name.localeCompare(b.name));
      out.sides[side] = { name: (m.names && m.names[side]) || (side === 'home' ? 'FBCA' : 'Opponent'), color: (m.colors && m.colors[side]) || '#333333', players: list, tot,
                          score: sport === 'soccer' ? tot.goal : 2 * tot.m2 + 3 * tot.m3 + tot.mft };
    }
    // Soccer: an own goal (recorded on the defender) counts for the other team.
    if (sport === 'soccer') { out.sides.home.score += out.sides.away.tot.og; out.sides.away.score += out.sides.home.tot.og; }
    // Soccer: the penalty shootout's kicks scored ({ home, away }), or null with no shootout. Never in the score.
    out.shootout = sport === 'soccer' ? shootout(st.events || []) : null;
    const evs = st.events || [];
    const plays = evs.filter(e => e.type !== 'in' && e.type !== 'out'); // substitutions aren't plays to show
    out.latest = plays.length ? plays[plays.length - 1] : null;
    // Basketball: largest lead and percent led, and starters and minutes (all to now; see gameNow).
    if (sport === 'basketball') {
      const clock = leadClock(m.qMin, m.otMin), L = leadTrack(evs, clock), now = gameNow(m, clock, evs), pct = leadPct(L, now);
      for (const side of ['home', 'away']) {
        const t = out.sides[side], starters = ((m.starters || {})[side] || []).filter(id => t.players.some(p => p.id === id));
        Object.assign(t.tot, { lead: L.big[side], ledPct: pct ? pct[side] : null });
        t.starters = starters;
        if (starters.length) {
          const f = floorTrack(evs, starters, side, clock, now);
          for (const p of t.players) p.sec = f.secs ? f.secs[p.id] || 0 : null;
        }
      }
    }
    out.plays = evs.length;
    out.events = evs;
    return out;
  };

  // ---------- The game, play by play (basketball's Gamecast, Play-by-Play and charts) ----------
  // Each play's game time (seconds from the opening tip) from its clock stamp. Plays with no stamp (the scorebug wasn't
  // sharing its clock) are spread evenly through their quarter, so the charts still have a shape.
  const PTS_OF = { m2: 2, m3: 3, mft: 1 };
  // Win probability: an estimate, not a forecast model. It starts even, and after each basket asks how likely the
  // leader is to stay ahead with the time left, treating the rest of the game's scoring as random with a spread that
  // shrinks as time runs out (a typical high school final margin varies by about 11 points over 32 minutes). In the last
  // minute and a half the score can still swing about 3 points more than that (fouling to stop the clock, 3-pointers),
  // so up 4 with a minute left is about 90%, not 98%. The Roku app's stats use the same (workers/stat-keeper/tv.js).
  const WP_SPREAD = 11, WP_LATE = 3, WP_LATE_SECS = 90;
  const normCdf = x => { const t = 1 / (1 + .3275911 * Math.abs(x) / Math.SQRT2), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - .284496736) * t + .254829592) * t * Math.exp(-x * x / 2); return x >= 0 ? (1 + y) / 2 : (1 - y) / 2; };
  // Home (FBCA)'s chance of winning, 0-1, ahead by `diff` with `left` seconds to play in a `full`-second game.
  const winProb = (diff, left, full, final) => {
    if (final || left <= 0) return diff > 0 ? 1 : diff < 0 ? 0 : .5;
    return normCdf(diff / Math.sqrt(WP_SPREAD * WP_SPREAD * left / full + WP_LATE * WP_LATE * Math.min(1, left / WP_LATE_SECS)));
  };
  const flow = g => {
    const m = g.meta, clock = leadClock(m.qMin, m.otMin), q = (m.qMin || 8) * 60, full = 4 * q, evs = g.events || [];
    const per = e => Math.max(0, LEAD_PERIODS.indexOf(e.period)), stamp = e => { const x = /^(\d+):(\d\d)$/.exec(e.min || ''); return x ? clock.at(e.period, +x[1] * 60 + +x[2]) : null; };
    // Game time for every play, with unstamped plays spread through their quarter
    const tOf = new Map(), byPer = {};
    evs.forEach(e => (byPer[per(e)] = byPer[per(e)] || []).push(e));
    for (const [i, list] of Object.entries(byPer)) {
      const start = clock.at(LEAD_PERIODS[i], i < 4 ? q : (m.otMin || 4) * 60), end = clock.end(LEAD_PERIODS[i]);
      list.forEach((e, k) => { const t = stamp(e); tOf.set(e.id, t != null ? t : start + (end - start) * (k + 1) / (list.length + 1)); });
    }
    const lastPer = evs.length ? Math.max(...evs.map(per)) : Math.max(0, LEAD_PERIODS.indexOf(m.period));
    const curPer = Math.max(lastPer, LEAD_PERIODS.indexOf(m.period)), final = g.status === 'final';
    const endT = Math.max(full, clock.end(LEAD_PERIODS[curPer]) || full);   // the whole game so far, at least regulation
    let nowT = final ? clock.end(LEAD_PERIODS[curPer]) : gameNow(m, clock, evs);
    if (nowT == null) nowT = evs.length ? Math.max(...evs.map(e => tOf.get(e.id))) : 0;
    // Running score, by quarter, the probability and game flow series, lead changes
    let h = 0, a = 0, leader = 0, changes = 0;
    const quarters = [], series = [{ t: 0, h: 0, a: 0, p: .5 }], scoreAfter = new Map(), wpAfter = new Map();
    for (const e of evs) {
      const pts = PTS_OF[e.type];
      if (pts && (e.side === 'home' || e.side === 'away')) {
        const i = per(e); quarters[i] = quarters[i] || { home: 0, away: 0 }; quarters[i][e.side] += pts;
        if (e.side === 'home') h += pts; else a += pts;
        const lead = Math.sign(h - a); if (lead && leader && lead !== leader) changes++; if (lead) leader = lead;
        const t = tOf.get(e.id), lft = t < full ? full - t : Math.max(0, clock.end(LEAD_PERIODS[per(e)]) - t);
        series.push({ t, h, a, p: winProb(h - a, lft, full), id: e.id });
      }
      scoreAfter.set(e.id, { home: h, away: a });
      wpAfter.set(e.id, series[series.length - 1].p);
    }
    const pNow = winProb(h - a, final ? 0 : Math.max(0, (nowT < full ? full : clock.end(LEAD_PERIODS[curPer])) - nowT), full, final);
    series.push({ t: Math.max(nowT, series[series.length - 1].t), h, a, p: pNow });
    for (let i = 0; i <= Math.max(3, curPer); i++) quarters[i] = quarters[i] || { home: 0, away: 0 };
    // Who's on the floor now (needs the starters set on the stat page)
    const floor = {};
    for (const side of ['home', 'away']) {
      const t = g.sides[side], st = t.starters || [];
      floor[side] = st.length ? floorTrack(evs, st, side, clock, null).floor.filter(Boolean).map(id => t.players.find(p => p.id === id)).filter(Boolean) : null;
    }
    return { tOf, quarters, series, changes, pNow, scoreAfter, wpAfter, floor, endT, nowT, full, curPer, clock };
  };
  // Win probability for volleyball, baseball and softball, and football (graphics/win-prob.js), in the shape the chart
  // takes: series (home's chance p and the score after each play), marks (the periods along the bottom), pNow, and say
  // (a play's words, for the card under the chart). null when there's nothing to go on yet.
  const winFlow = g => {
    const Win = window.EotaWin; if (!Win || g.pregame) return null;
    const m = g.meta, final = g.status === 'final', words = new Map(), series = [{ t: 0, h: 0, a: 0, p: .5 }], marks = [];
    const add = (id, t, sc, p, title, when, desc) => { series.push({ t, h: sc.home, a: sc.away, p, id }); words.set(id, { title, when, desc }); };
    let pNow, nowT, endT, h = g.sides.home.score, a = g.sides.away.score;
    if (VB(g.sport)) {
      // Along the bottom: every rally so far, set by set
      const after = vbAfter(g), t = g.vb.sit; let n = 0, from = 0, set = 0;
      series[0].p = Win.volleyball(m, { sets: {}, live: false });
      for (const e of g.events) {
        if (e.type !== 'pt' || !g.sides[e.side]) continue;
        const s = after.get(e.id), was = s.set || 1, w = vbWords(g, e); if (was !== set) { if (set) marks.push([from, n, 'Set ' + set]); from = n; set = was; }
        const sc = s.live ? s.sc : s.hist[s.hist.length - 1] || s.sc;
        add(e.id, ++n, sc, Win.volleyball(m, s), w.title, vbSetName(was), [w.who, w.what].filter(Boolean).join(' · ') + (w.mark ? '. ' + w.mark : ''));
      }
      if (!n) return null;
      const least = t.live ? from + (m.bestOf !== 3 && set === 5 ? 25 : 40) : n; marks.push([from, Math.max(n, least), 'Set ' + set]);
      endT = Math.max(n, least); nowT = n; pNow = Win.volleyball(m, t); h = series[n].h; a = series[n].a;
    } else if (BALL(g.sport)) {
      // Along the bottom: the innings, each half inning's plays spread through it
      const BB = window.EotaBaseball, sit = g.ball.sit, plays = g.events.filter(e => (e.type === 'pa' || e.type === 'br') && g.sides[e.side] && (BB.dataOf(e) || {}).sit && halfIdx(e.period)), halves = {};
      if (!plays.length) return null;
      series[0].p = Win.baseball(m, BB.newSit());
      for (const e of plays) (halves[halfIdx(e.period) - 2] = halves[halfIdx(e.period) - 2] || []).push(e);
      const here = halfIdx(BB.period(sit)) - 2;
      for (const i of Object.keys(halves).map(Number).sort((x, y) => x - y)) halves[i].forEach((e, k) => {
        const d = BB.dataOf(e), w = ballWords(g, e), last = halves[i].length, who = e.player && e.player !== 'team' ? nameOnly(g, e.side, e.player) : g.sides[e.side].name;
        add(e.id, i + (k + 1) / (d.lob != null ? last : last + 1), d.sit.score, Win.baseball(m, d.sit), w.title, halfName(e.period), who + (w.runs ? ' · ' + w.runs + (w.runs === 1 ? ' run scores' : ' runs score') : ''));
      });
      nowT = Math.max(series[series.length - 1].t, final ? 0 : here); endT = Math.max(2 * (m.innings || 7), Math.ceil(nowT / 2) * 2);
      for (let i = 0; i < endT; i += 2) marks.push([i, i + 2, String(i / 2 + 1)]);
      pNow = Win.baseball(m, sit);
    } else if (g.fb) {
      // Along the bottom: the game clock. Plays carry no clock time, so each quarter's are spread evenly through it (the
      // chart needs a shape; no made-up time is shown). The chance right now goes by the clock the scorebug shares:
      // without one in a live game, there's no chart.
      const F = window.EotaFootball, sit = g.fb.sit, Q = Math.max(1, m.qMin || 12) * 60, full = 4 * Q, idx = q => F.otNum(q) ? 3 + F.otNum(q) : Math.max(0, F.QUARTERS.indexOf(q)), start = i => i < 4 ? i * Q : full + (i - 4) * Q / 2;
      const plays = g.fb.plays.filter(p => p.e.type === 'play' && g.sides[p.e.side]), by = {}; if (!plays.length) return null;
      for (const p of plays) (by[idx(p.before.q)] = by[idx(p.before.q)] || []).push(p);
      const cur = idx(sit.q), left = final || cur > 3 ? 0 : fbLeft(g, by[cur], Q); if (left == null) return null;
      for (const i of Object.keys(by).map(Number).sort((x, y) => x - y)) by[i].forEach((p, k) => {
        const len = i > 3 ? Q / 2 : i === cur && !final ? Q - left : Q, x = /^(\d+):(\d\d)$/.exec(p.e.min || ''), t = start(i) + (x && i < 4 ? Math.max(0, Q - x[1] * 60 - x[2]) : len * (k + 1) / (by[i].length + 1));
        add(p.e.id, Math.max(t, series[series.length - 1].t), p.after.sc, Win.football(p.after, i > 3 ? 0 : full - t, full), fbTitle(p), fbQ(p.before.q), fbDescribe(g, p));
      });
      const last = Math.max(3, cur); endT = start(last + 1);
      for (let i = 0; i <= last; i++) marks.push([start(i), start(i + 1), i < 4 ? ['1st', '2nd', '3rd', '4th'][i] : i === 4 ? 'OT' : (i - 3) + 'OT']);
      nowT = Math.max(series[series.length - 1].t, final ? (cur > 3 ? endT : full) : cur > 3 ? 0 : start(cur) + Q - left);
      pNow = Win.football(sit, cur > 3 ? 0 : full - start(cur) - Q + left, full);
    } else return null;
    if (final) { const d = g.sides.home.score - g.sides.away.score; pNow = d > 0 ? 1 : d < 0 ? 0 : .5; }
    series.push({ t: nowT, h, a, p: pNow });
    return { series, marks, pNow, nowT, endT, say: id => words.get(id) };
  };
  // Football: seconds left in the quarter, from the clock the scorebug shares. It stops being shared for a moment between
  // quarters (the scorebug and the stat keeper change one after the other): then the start of a quarter with no plays yet,
  // or the clock as it last was. null when there's been no clock for 10 minutes.
  const fbLeft = (g, plays, Q) => {
    const m = g.meta, c = m.clock, ago = now() - (m.clockAt || 0);
    if (g.status === 'half') return g.fb.sit.q === '2Q' ? 0 : Q;
    if (c && m.clockSrc === 'scorebug' && ago < 150000) return Math.max(0, Math.min(Q, ((c.base || 0) - ran(c)) / 1000));
    if (!c) return null;
    if (!plays || !plays.length) return Q;
    return ago < 600000 ? Math.max(0, Math.min(Q, (c.base || 0) / 1000)) : null;
  };
  // The plays to list, oldest first: a made basket carries the assist recorded right after it, and a player going out
  // and one coming in for the same team are one substitution. The foul that puts a player out of the game (the 5th,
  // or a 2nd technical: a foul noted T) carries out: 'fouled' or 'ejected'. The same code is in LiveStats.swift.
  const playList = g => {
    const evs = g.events || [], out = [], pf = {}, tf = {};
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i], n = evs[i + 1];
      if (e.type === 'pf' && e.player && e.player !== 'team') {
        const k = e.side + ':' + e.player, was = (pf[k] || 0) >= 5 || (tf[k] || 0) >= 2;
        pf[k] = (pf[k] || 0) + 1; if (e.note === 'T') tf[k] = (tf[k] || 0) + 1;
        if (!was && (pf[k] >= 5 || tf[k] >= 2)) { out.push({ e, out: tf[k] >= 2 ? 'ejected' : 'fouled' }); continue; }
      }
      if ((e.type === 'm2' || e.type === 'm3') && n && n.type === 'ast' && n.side === e.side && Math.abs((n.at || 0) - (e.at || 0)) < 30000) { out.push({ e, ast: n }); i++; continue; }
      if ((e.type === 'out' || e.type === 'in') && n && n.side === e.side && n.type === (e.type === 'out' ? 'in' : 'out')) {
        out.push({ e: e.type === 'in' ? e : n, sub: e.type === 'out' ? e : n, id: e.id }); i++; continue;
      }
      out.push({ e });
    }
    return out;
  };

  // ---------- Words for the page ----------
  const B_PLAY = { m2: 'made a 2-pointer', x2: 'missed a 2-pointer', m3: 'made a 3-pointer', x3: 'missed a 3-pointer', mft: 'made a free throw', xft: 'missed a free throw',
                   oreb: 'offensive rebound', dreb: 'defensive rebound', ast: 'assist', stl: 'steal', blk: 'block', to: 'turnover', pf: 'foul', timeout: 'timeout' };
  const S_PLAY = { goal: 'GOAL', ast: 'assist', sog: 'shot on target', shot: 'shot off target', save: 'save', corner: 'corner kick', foul: 'foul', offside: 'offside', yc: 'yellow card', rc: 'red card', og: 'OWN GOAL',
                   throw: 'throw-in', fk: 'free kick', goalkick: 'goal kick', hand: 'handball', pkm: 'missed penalty kick' };
  const PERIOD = { S1: 'Set 1', S2: 'Set 2', S3: 'Set 3', S4: 'Set 4', S5: 'Set 5', '1Q': '1st quarter', '2Q': '2nd quarter', '3Q': '3rd quarter', '4Q': '4th quarter', OT: 'Overtime', OT2: '2nd overtime', OT3: '3rd overtime', OT4: '4th overtime',
                   '1H': '1st half', '2H': '2nd half', OT1: 'Overtime', SO: 'Shootout', };
  const PER_SHORT = { S1: 'S1', S2: 'S2', S3: 'S3', S4: 'S4', S5: 'S5', '1Q': '1Q', '2Q': '2Q', '3Q': '3Q', '4Q': '4Q', OT: 'OT', OT2: '2OT', OT3: '3OT', OT4: '4OT', '1H': '1H', '2H': '2H', OT1: 'OT', SO: 'SO', };
  // A penalty shootout (soccer, period SO): each kick is a 'pkm' with note 'SO goal' or 'SO miss' (graphics/soccer-stats.html).
  // Its kicks never count in the score or in anyone's goals; the tally shows beside the score as "PKs 4-3".
  const soKick = e => e.type === 'pkm' && (e.note === 'SO goal' || e.note === 'SO miss');
  const shootout = evs => {
    const kicks = evs.filter(soKick); if (!kicks.length) return null;
    const out = { home: 0, away: 0 };
    for (const e of kicks) if (e.note === 'SO goal' && out[e.side] != null) out[e.side]++;
    return out;
  };
  // "PKs 4-3": away first, as on the scoreboard
  const pksText = so => 'PKs ' + so.away + '-' + so.home;
  // A soccer play in words, as in the latest play and the CSV: a shootout kick, a penalty kick goal, a second yellow's red card.
  const soccerWords = e => soKick(e) ? (e.note === 'SO goal' ? 'shootout kick scored' : 'shootout kick missed')
    : e.type === 'goal' && e.note === 'PK' ? 'PENALTY KICK GOAL' : e.type === 'rc' && e.note === '2Y' ? 'second yellow, red card' : S_PLAY[e.type] || e.type;
  const playerName = (g, side, id) => {
    if (id === 'team' || !id) return g.sides[side].name;
    const p = ((g.meta.rosters && g.meta.rosters[side]) || []).find(x => x.id === id);
    return p ? (p.num ? '#' + p.num + ' ' : '') + p.name : g.sides[side].name;
  };
  // "52'" for soccer, "3:42" left for basketball: from the play itself, so it's the time it happened.
  const playTime = (g, e) => e.min ? (g.sport === 'soccer' ? e.min + "'" : e.min) : '';
  const latestText = g => {
    const e = g.latest; if (!e) return null;
    if (BALL(g.sport)) {
      const w = ballWords(g, e), runs = w.runs ? ' · ' + w.runs + (w.runs === 1 ? ' run scores' : ' runs score') : '';
      return { when: halfName(e.period), who: e.type === 'pc' || e.player !== 'team' ? playerName(g, e.side, e.player) : g.sides[e.side].name,
               what: (e.type === 'pc' ? 'now pitching' : w.title.toLowerCase()) + runs, team: g.sides[e.side].name, side: e.side, big: w.d.r === 'HR' };
    }
    if (VB(g.sport)) {
      const w = vbWords(g, e);
      return { when: [vbSetName(w.set || 1), w.score].filter(Boolean).join(', '), who: w.who, what: w.what, team: g.sides[e.side].name, side: e.side, big: w.big };
    }
    if (FBALL(g.sport)) {
      const p = g.fb.last, side = fbSide(p), team = g.sides[side].name;
      return { when: [e.type === 'per' ? '' : fbQ(p.before.q), e.min].filter(Boolean).join(' '), who: e.type === 'per' ? fbQ(p.after.q) : e.type === 'to' ? team : fbTitle(p),
               what: e.type === 'per' ? 'begins' : e.type === 'to' ? 'timeout' : fbDescribe(g, p), team: e.type === 'per' ? '' : team, side, big: fbBig(p) };
    }
    let words = (g.sport === 'soccer' ? S_PLAY : B_PLAY)[e.type] || e.type;
    // A timeout: the team's name, then "timeout (2 left)" (the scorebug sends how many are left).
    if (e.type === 'timeout' && e.note) words += ' (' + e.note + ')';
    // A penalty kick that went in (a goal with note 'PK'), a shootout kick, a second yellow's red card
    if (g.sport === 'soccer') words = soccerWords(e);
    // An own goal: "#5 Jane Doe (TKS) · OWN GOAL", then "Goal for FBCA" where the team usually goes.
    if (e.type === 'og') {
      const other = e.side === 'home' ? 'away' : 'home', who = e.player === 'team' || !e.player ? g.sides[e.side].name + ' defender' : playerName(g, e.side, e.player) + ' (' + g.sides[e.side].name + ')';
      return { when: [PER_SHORT[e.period] || e.period, playTime(g, e)].filter(Boolean).join(' '), who, what: words, team: 'Goal for ' + g.sides[other].name, side: other, big: true };
    }
    return { when: [PER_SHORT[e.period] || e.period, playTime(g, e)].filter(Boolean).join(' '), who: playerName(g, e.side, e.player), what: words,
             team: g.sides[e.side].name, side: e.side, big: e.type === 'goal' || e.type === 'm3' || e.type === 'rc' };
  };

  // The clock: soccer's match minute (shared by the scorebug or run by the stat crew); basketball's time left,
  // shared by the scorebug while it keeps checking in.
  const clockText = g => {
    if (g.pregame) return '';
    if (BALL(g.sport)) { const t = g.ball.sit; return (t.top ? '▲ ' : '▼ ') + ORD(t.inn); } // the inning, as on the scorebug
    if (VB(g.sport)) return vbBoard(g).pts; // the set's points, away-home
    const m = g.meta, c = m.clock;
    if (!c) return '';
    // Football: no clock in overtime (it isn't timed)
    if (FBALL(g.sport) && window.EotaFootball.otNum(g.fb.sit.q)) return '';
    if (g.sport === 'soccer') {
      if (m.period === 'SO' || (!c.run && !c.base)) return ''; // no match clock in a shootout
      const ms = (c.base || 0) + ran(c);
      const half = m.halfMin || 40, ot = m.otMin || 10, start = { '1H': 0, '2H': half, OT1: 2 * half, OT2: 2 * half + ot }[m.period] || 0;
      const len = /^OT/.test(m.period) ? ot : half, into = Math.floor(ms / 60000) + 1;
      return (into > len ? `${start + len}+${into - len}` : String(start + into)) + "'";
    }
    if (m.clockSrc !== 'scorebug' || now() - (m.clockAt || 0) > 150000) return '';
    const left = Math.max(0, (c.base || 0) - ran(c)), sec = Math.ceil(left / 1000);
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  };

  // Basketball timeouts left, shared by the scorebug with its clock: { home, away, max }, or null when it isn't
  // sharing (or has stopped checking in) or the game is over. Football's come from the plays (none at halftime: both
  // teams get theirs back), one each in overtime.
  const timeoutsLeft = g => {
    const m = g.meta, t = m.timeouts;
    if (g.fb) return g.status || g.pregame ? null : { ...g.fb.sit.to, max: window.EotaFootball.otNum(g.fb.sit.q) ? 1 : 3 };
    if (g.sport !== 'basketball' || !t || g.status === 'final' || g.pregame || m.clockSrc !== 'scorebug' || now() - (m.clockAt || 0) > 150000) return null;
    return t;
  };

  // ---------- Staying connected ----------
  // watch(onUpdate): onUpdate(game | null) on load and every change. game = { sport, live, at, ...compute() }.
  // scheduledOnly (the home page): nothing (and no connection) unless a scheduled soccer or basketball game is live.
  // game.scheduled: these stats are the live scheduled game's. game.status: '', 'half' or 'final' (from the scorebug).
  // behindMs (the watch page): how far behind the game the video on screen is, in ms, asked twice a second; the
  // game is then shown as it was at that moment (see "In step with the video" above).
  const watch = (onUpdate, { only, scheduledOnly = false, behindMs = null } = {}) => {
    let sport = null, st = null, ws = null, ping = 0, retry = 0, fails = 0, poll = 0, hiddenTimer = 0, stopped = false;
    // wantLive: start() decided this page needs a live connection (coming back to the tab only reconnects then).
    // starting: start() is still working out which game (nothing connects meanwhile). picked: a game was read.
    let wantLive = false, starting = false, picked = false;
    // The keep-alive: a ping every 25 s; nothing heard (a pong, a play) for 60 s means the connection has stalled.
    const PING_MS = 25000, STALL_MS = 60000, PROBE_MS = 5000, DIAL_MS = 15000;
    let heard = 0, pinged = 0, dial = 0;
    // Each meta as it arrived, for showing the clock and period as they were a while ago (the last 10 minutes)
    let metas = [];
    const keepMeta = () => {
      if (!behindMs || !st || !st.meta) return;
      let last = metas[metas.length - 1];
      // A new game on the stat keeper: the one before it has no say in what the clock and period were
      if (last && last.meta.gameId !== st.meta.gameId) { metas = []; last = null; }
      if (last && last.meta === st.meta) return;
      const t = Date.now();
      metas.push({ t, meta: st.meta });
      while (metas.length > 1 && metas[1].t < t - 600000) metas.shift();
    };
    // The game as it stood `behind` ms ago: the plays entered by then, and the clock, period and status as they were
    // then (the first meta seen, for a moment from before the page opened). A play deleted since is gone at once: a
    // correction never waits for the video.
    const asOf = s => {
      if (!behind || !s || !s.meta) return s;
      const T = Date.now() - behind;
      let m = metas.length ? metas[0].meta : s.meta;
      for (const x of metas) { if (x.t <= T) m = x.meta; else break; }
      const meta = { ...s.meta };
      for (const k of TIMED_META) { if (m[k] === undefined) delete meta[k]; else meta[k] = m[k]; }
      return { ...s, meta, events: (s.events || []).filter(e => (e.at || 0) <= T) };
    };
    let schedule = [], sched = null, schedKey = '';
    // This game's stats: a new game started on the stat keeper, "Start the game" pressed on the stat page (meta.liveAt),
    // or plays recorded, from 2 hours before the scheduled start (the scorebug's clock checking in doesn't count). Plays
    // from before that are an earlier game's, left behind if the stat crew didn't start a new game, and are left out.
    const since = () => Date.parse((owner(st) || sched.game).start) - STATS_LEAD_MS;
    const recorded = s => Math.max((s.meta && s.meta.startedAt) || 0, (s.meta && s.meta.liveAt) || 0, ...(s.events || []).map(e => e.at || 0));
    // Which scheduled game the stat keeper's game is. On a doubleheader day (girls at 5, boys at 7), the one whose start is
    // closest to when it was started (New Game, or "Start the game" if later; else its first play), not counting anything
    // from before that day's games (a game set up the day before to enter the rosters).
    const LULL_MS = 30 * 60000;
    const owner = s => {
      if (!sched || !s) return null;
      const day = d => new Date(d).toDateString(), want = day(sched.start);
      const today = (schedule || []).filter(g => sportOfScheduled(g) === sched.sport && !isOff(g) && day(Date.parse(g.start)) === want);
      if (today.length < 2) return sched.game;
      const first = Math.min(...today.map(g => Date.parse(g.start))) - STATS_LEAD_MS, m = s.meta || {};
      const started = Math.max(...[m.startedAt, m.liveAt].filter(t => t >= first), 0);
      const at = started || Math.min(...(s.events || []).map(e => e.at || 0).filter(t => t >= first));
      return isFinite(at) ? scheduleFor(schedule, sched.sport, at) || sched.game : sched.game;
    };
    // The other game of the doubleheader shows only while it's being played: the girls' game running long stays up past the
    // boys' start until it's final (or nothing has happened in it for half an hour: the crew forgot Final), and the boys'
    // game shows as soon as the crew starts it. The girls' finished game never shows as the boys'.
    const isScheduled = () => {
      if (!(sched && st && sched.sport === sport && recorded(st) >= since())) return false;
      return owner(st) === sched.game || ((st.meta || {}).status !== 'final' && Date.now() - recorded(st) < LULL_MS);
    };
    const thisGame = () => isScheduled() ? { ...st, events: (st.events || []).filter(e => (e.at || 0) >= since()) } : st;
    // A scheduled game that's on but has no stats yet: { waiting: <schedule entry> } for fbca.tv/boxscore to say so.
    const waiting = () => sched && (!st || sport !== sched.sport || !isScheduled()) ? { waiting: sched.game } : null;
    const emit = () => {
      if (behindMs) { const b = behindMs(); behind = b > 0 ? b : 0; }
      keepMeta();
      // A practice game ("This game is a practice" on the stat page) isn't shown, as in the app and on Roku; add
      // ?practice=1 to the address to see it anyway.
      if (!st || (isPractice(st) && !practiceOk)) return onUpdate(scheduledOnly ? null : waiting());
      const scheduled = isScheduled();
      if (scheduledOnly && !scheduled) return onUpdate(null);
      if (!scheduledOnly && sched && !scheduled) return onUpdate(waiting());
      if (!scheduledOnly && Date.now() - latestAt(st) > SHOW_MS && !only && !scheduled) return onUpdate(null);
      const view = asOf(thisGame()), at = latestAt(view);
      const info = scheduled ? owner(st) : scheduleFor(schedule, sport, (st.meta && st.meta.startedAt) || at);
      shownSig = sigOf(view);
      const g = compute(sport, view);
      onUpdate({ ...g, at, scheduled, status: statusOf(g), pregame: g.fb ? g.fb.pre : isPregame(view), info, behind });
    };
    // While it's behind, the moment shown moves on: show the game again when a play or a scorebug change comes into it
    let shownSig = '';
    const sigOf = v => v ? (v.events || []).length + '|' + ((v.events || []).slice(-1)[0] || {}).id + '|' + TIMED_META.map(k => JSON.stringify(v.meta && v.meta[k])).join() + '|' + (behind > 0) : '';
    if (behindMs) setInterval(() => {
      if (!st || stopped) return;
      const b = behindMs(), was = behind; behind = b > 0 ? b : 0;
      if (sigOf(asOf(thisGame())) !== shownSig || (was > 0) !== (behind > 0)) emit();
    }, 500);
    const pickGame = async () => {
      const want = only || params.get('game') || (sched && sched.sport);
      const list = GAMES.includes(want) ? [want] : GAMES;
      const read = await Promise.all(list.map(g => fetch(API + '/state?game=' + g, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null)));
      let best = -1;
      read.forEach((s, i) => { if (s && (practiceOk || !isPractice(s)) && (best < 0 || latestAt(s) > latestAt(read[best]))) best = i; });
      if (best < 0) return false;
      if (sport !== list[best]) metas = [];
      sport = list[best]; st = read[best];
      return true;
    };
    const readState = async () => {
      try { const r = await fetch(API + '/state?game=' + sport, { cache: 'no-store' }); if (r.ok && !(ws && ws.readyState === 1)) { st = await r.json(); emit(); } } catch (e) { /* next time */ }
    };
    // now: read the game at once too (the socket just stalled, so what's shown may be old)
    const startPolling = now => {
      clearInterval(poll);
      poll = setInterval(readState, 60000);
      if (now) readState();
    };
    // Let a socket go without waiting for it to close (a stalled one can take minutes to report closing).
    const drop = () => {
      clearInterval(ping); clearTimeout(dial);
      if (ws) { const w = ws; ws = null; w.onopen = w.onclose = w.onmessage = w.onerror = null; try { w.close(); } catch (e) { /* closing */ } }
    };
    // Stalled (no answer for a minute, no answer to the check on coming back, or a connection that never opened):
    // reconnect with the backoff, reading the game once a minute meanwhile.
    const stalled = () => {
      drop();
      if (stopped) return;
      if (!poll) startPolling(true);
      fails++; scheduleRetry();
    };
    const connect = () => {
      if (stopped || ws || starting || !wantLive || !sport || document.visibilityState === 'hidden') return;
      clearTimeout(retry);
      const forSport = sport;
      try { ws = new WebSocket(WS + '/ws?game=' + sport); } catch (e) { ws = null; return scheduleRetry(); }
      const w = ws;
      clearTimeout(dial); dial = setTimeout(() => { if (ws === w && w.readyState === 0) stalled(); }, DIAL_MS);
      ws.onopen = () => {
        fails = 0; clearInterval(poll); poll = 0; clearTimeout(dial); heard = pinged = Date.now();
        clearInterval(ping);
        ping = setInterval(() => {
          if (ws !== w || w.readyState !== 1) return;
          const t = Date.now();
          if (t - heard > STALL_MS) return stalled();
          if (t - pinged >= PING_MS) { pinged = t; w.send('ping'); }
        }, 5000);
      };
      ws.onmessage = e => {
        if (ws !== w || sport !== forSport) return;   // an old connection's news, for a game no longer shown
        heard = Date.now();
        if (e.data === 'pong') return;
        let msg; try { msg = JSON.parse(e.data); } catch (err) { return; }
        if (msg.t === 'state') st = { rev: msg.rev, meta: msg.meta, events: msg.events };
        else if (!st || msg.rev !== st.rev + 1) { ws.send('sync'); return; } // missed a change: ask for the whole game
        else {
          st.rev = msg.rev;
          if (msg.t === 'add') { const have = new Set(st.events.map(x => x.id)); st.events.push(...msg.events.filter(x => !have.has(x.id))); }
          if (msg.t === 'del') st.events = st.events.filter(x => !msg.ids.includes(x.id));
          if (msg.t === 'meta') st.meta = msg.meta;
        }
        emit();
      };
      ws.onclose = () => { clearInterval(ping); clearTimeout(dial); ws = null; if (!stopped && document.visibilityState !== 'hidden') { fails++; scheduleRetry(); } };
      ws.onerror = () => { try { ws && ws.close(); } catch (e) { /* closing */ } };
    };
    // Back off 2 s, 4 s, 8 s … up to 30 s (with a little randomness so a crowd doesn't reconnect at once).
    const scheduleRetry = () => {
      clearTimeout(retry);
      if (fails >= 3 && !poll) startPolling();
      retry = setTimeout(connect, Math.min(30000, 2000 * 2 ** Math.min(fails, 4)) * (0.75 + Math.random() / 2));
    };
    document.addEventListener('visibilitychange', () => {
      clearTimeout(hiddenTimer);
      if (document.visibilityState === 'hidden') hiddenTimer = setTimeout(() => { if (ws) { const w = ws; ws = null; w.onclose = null; clearInterval(ping); w.close(); } }, 30000);
      else if (wantLive && sport && !ws) { fails = 0; connect(); }
      else if (ws && ws.readyState === 1) {
        // Back before the connection was closed: make sure it still answers (a laptop waking, a phone back on Wi-Fi).
        const w = ws, asked = Date.now();
        if (asked - heard > PING_MS + 5000) { drop(); fails = 0; connect(); return; } // gone quiet: start again now
        pinged = asked; w.send('ping');
        setTimeout(() => { if (ws === w && heard < asked) stalled(); }, PROBE_MS);
      }
    });
    const disconnect = () => { wantLive = false; clearTimeout(retry); clearInterval(poll); poll = 0; drop(); };
    // (Re)start from the schedule: which game, and whether it needs a live connection at all.
    const start = async () => {
      if (starting) return;
      starting = true; disconnect();
      try {
        const games = await loadSchedule();
        if (games) schedule = games;
        sched = liveScheduled(schedule);
        schedKey = sched ? sched.sport + sched.start : '';
        picked = true;
        if (scheduledOnly && !sched) { st = null; return onUpdate(null); }
        // Nothing read (a network blip, or only a practice game): the minute check tries again
        picked = await pickGame();
        if (!picked) return emit();
        emit();
        // Connected for the scheduled game even before its first play (the first play then shows at once), or for a
        // recent game on fbca.tv/boxscore; an old game needs no live connection.
        wantLive = !!(sched || (!scheduledOnly && (only || Date.now() - latestAt(st) < SHOW_MS)));
      } finally { starting = false; }
      if (wantLive) connect();
    };
    // Every minute: has a scheduled game come into (or gone out of) its live window? The schedule file is re-read
    // every 10 minutes in case it changed.
    let checks = 0;
    setInterval(async () => {
      if (++checks % 10 === 0) { const games = await loadSchedule(); if (games) schedule = games; }
      const next = liveScheduled(schedule), key = next ? next.sport + next.start : '';
      if (key !== schedKey || !picked) { fails = 0; start(); }
      else if (st) emit();
    }, 60000);
    start();
    return { stop: () => { stopped = true; clearTimeout(retry); clearInterval(poll); drop(); } };
  };

  // ---------- Drawing the box score (boxscore/box.css) ----------
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const lum = c => { const n = parseInt(String(c).slice(1), 16) || 0; return (.2126 * (n >> 16) + .7152 * (n >> 8 & 255) + .0722 * (n & 255)) / 255; };
  // A light team color (a white jersey, yellow) gets dark text and dark stripes; a dark one keeps white text.
  const paint = (node, color) => {
    node.style.setProperty('--c', color); node.style.setProperty('--dd', -(Date.now() % 5000) / 1000 + 's');
    node.classList.toggle('light', lum(color) > .55);
    return node;
  };
  // Team stats bar colors. The same rule is in boxscore/live.js, graphics/basketball-scorebug.html and graphics/soccer-scorebug.html.
  // FBCA is gold. Any other team gets the first of its main color, then its text color, that shows on the charcoal panel
  // (brightness at least 22%) and can't be mistaken for the other bar (color difference, CIE ΔE, at least 35: gold vs
  // yellow, old gold or orange is under that). If neither works: cream, or sage when cream is too close.
  const BAR = { gold: '#EAAF0F', fallbacks: ['#F3EFE2', '#B9C6B4'], minLum: .22, minGap: 35 };
  const barLum = c => { const n = parseInt(c.slice(1), 16); return (.2126 * (n >> 16) + .7152 * (n >> 8 & 255) + .0722 * (n & 255)) / 255; };
  const barLab = c => {
    const n = parseInt(c.slice(1), 16), lin = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
    const [r, g, b] = [lin(n >> 16), lin(n >> 8 & 255), lin(n & 255)], f = t => t > .008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    const x = f((.4124 * r + .3576 * g + .1805 * b) / .95047), y = f(.2126 * r + .7152 * g + .0722 * b), z = f((.0193 * r + .1192 * g + .9505 * b) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const barGap = (a, b) => { const p = barLab(a), q = barLab(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
  // colors: the team's [main, text] colors (the box score only has a main color); other: the bar it sits beside, if already chosen.
  const barPick = (colors, other) => [...colors.filter(c => /^#[0-9a-f]{6}$/i.test(c || '') && barLum(c) >= BAR.minLum), ...BAR.fallbacks]
    .find(c => !other || barGap(c, other) >= BAR.minGap) || BAR.fallbacks[1];
  // The box score's home side is always FBCA.
  const barsOf = g => { const home = BAR.gold; return { home, away: barPick([g.sides.away.color], home) }; };
  // On paper (Print / Save as PDF) the panel is white, so the visitors' bar is its own color when that's dark enough to
  // show on white and unlike FBCA's gold, or else charcoal (a cream or sage bar would vanish). Team stats bars use
  // barInk(bars, side): the screen color, swapped for the paper one by box.css's print rules (--pb-away).
  const paperAway = g => { const c = g.sides.away.color; return /^#[0-9a-f]{6}$/i.test(c || '') && barLum(c) <= .7 && barGap(c, BAR.gold) >= BAR.minGap ? c : '#3a3b3f'; };
  const barInk = (bars, side) => side === 'away' ? `var(--pb-away, ${bars.away})` : bars.home;
  const pct = (m, a) => a ? Math.round(100 * m / a) + '%' : '–';
  // What each sport shows: team comparison rows [label, value, attempts (shooting), kind, lower is better] and player columns.
  // kind: true = shooting (made-attempts and a %), 'share' = a 0-1 share shown as a % (blank when unknown), or (football)
  // { t: what to show, s: small print beside it, csv: in the spreadsheet }, the value then being what's compared (null: no
  // bar). lower is better 'even': neither, so no number dims.
  // The team rows match the scorebugs' team stats / match stats panels (graphics/*-scorebug.html): same stats, order and
  // labels, and the same rule for which number dims (fewer is better for turnovers, fouls, offsides and cards).
  const SPORT = {
    basketball: {
      cmp: t => [['FG', t.m2 + t.m3, t.m2 + t.m3 + t.x2 + t.x3, true], ['3PT', t.m3, t.m3 + t.x3, true], ['FT', t.mft, t.mft + t.xft, true],
                 ['Rebounds', t.oreb + t.dreb], ['Off. rebounds', t.oreb], ['Assists', t.ast], ['Steals', t.stl], ['Blocks', t.blk], ['Turnovers', t.to, null, false, true],
                 ['Fouls', t.pf, null, false, true], ['Largest lead', t.lead], ['Percent led', t.ledPct, null, 'share']],
      cols: ['PTS', 'FG', '3PT', 'FT', 'REB', 'AST', 'STL', 'BLK', 'TO', 'PF'],
      row: p => [2 * p.m2 + 3 * p.m3 + p.mft, (p.m2 + p.m3) + '-' + (p.m2 + p.m3 + p.x2 + p.x3), p.m3 + '-' + (p.m3 + p.x3), p.mft + '-' + (p.mft + p.xft),
                 p.oreb + p.dreb, p.ast, p.stl, p.blk, p.to, p.pf]
    },
    baseball: {
      cmp: t => [['Runs', t.R], ['Hits', t.H], ['Errors', t.E, null, false, true], ['Home runs', t.HR], ['Walks', t.BB], ['Strikeouts', t.SO, null, false, true],
                 ['Stolen bases', t.SB], ['Left on base', t.LOB, null, false, true], ['Pitches thrown', t.NP, null, false, true]]
    },
    // Volleyball: the same stats as the scorebug's team stats (graphics/volleyball.js tally). kind 'hit': hitting
    // percentage, shown as .312.
    volleyball: {
      cmp: t => [['Kills', t.k], ['Hitting %', t.hit, null, 'hit'], ['Aces', t.sa], ['Blocks', t.blk], ['Digs', t.dig], ['Assists', t.ast],
                 ['Attack errors', t.ae, null, false, true], ['Service errors', t.se, null, false, true], ['Serve-receive errors', t.re, null, false, true],
                 ['Ball-handling errors', t.bhe, null, false, true]],
      cols: ['K', 'E', 'TA', 'PCT', 'A', 'SA', 'SE', 'RE', 'DIG', 'B', 'PTS'],
      row: p => [p.k, p.ae, p.att, window.EotaVolleyball.hitPct(p.hit), p.ast, p.sa, p.se, p.re, p.dig, p.blk, p.pts]
    },
    soccer: {
      cmp: t => [['Shots', t.goal + t.sog + t.shot], ['Shots on goal', t.goal + t.sog], ['Corners', t.corner], ['Fouls', t.foul, null, false, true],
                 ['Offsides', t.offside, null, false, true], ['Saves', t.save], ['Yellow cards', t.yc, null, false, true], ['Red cards', t.rc, null, false, true]],
      cols: ['G', 'A', 'SH', 'SOG', 'SV', 'YC', 'RC'],
      row: p => [p.goal, p.ast, p.goal + p.sog + p.shot, p.goal + p.sog, p.save, p.yc, p.rc]
    }
  };
  // Football's team stats, as on the announcer page (3rd and 4th downs with their %)
  SPORT.football = {
    cmp: t => {
      const total = t.ryds + t.pyds, passes = t.cmp + ' of ' + t.att;
      return [['First downs', t.fd], ['By rush-pass-penalty', null, null, { t: t.fdr + '-' + t.fdp + '-' + t.fdpen, csv: t.fdr + ' rushing, ' + t.fdp + ' passing, ' + t.fdpen + ' by penalty' }, 'even'],
        ['Total yards', total, null, { t: total }], ['Plays', t.plays, null, { t: t.plays, s: fbAvg(total, t.plays) + ' a play', csv: t.plays }, 'even'],
        ['Rushing yards', t.ryds, null, { t: t.ryds, s: plural(t.car, 'rush', 'rushes') }], ['Passing yards', t.pyds, null, { t: t.pyds, s: passes }],
        ['3rd down', t.c3, t.d3, true], ['4th down', t.c4, t.d4, true],
        ['Turnovers', t.pint + t.fuml, null, false, true], ['Interceptions thrown', t.pint, null, false, true],
        ['Fumbles-lost', t.fuml, null, { t: t.fum + '-' + t.fuml, csv: t.fum + ', ' + t.fuml + ' lost' }, true],
        ['Penalties-yards', t.penyds, null, { t: t.pen + '-' + t.penyds, csv: t.pen + ' for ' + fbYards(t.penyds) }, true],
        ['Punts-average', null, null, { t: t.pn + '-' + fbAvg(t.pnyds, t.pn), csv: t.pn + ', ' + fbAvg(t.pnyds, t.pn) + ' average' }, 'even'], ['Sacks by', t.sk]];
    }
  };
  // Softball's stats are baseball's (graphics/baseball.js), so it draws with the same table
  SPORT.softball = SPORT.baseball;
  // A team's logo, as the scorebug shared it through the stat keeper (meta.logos), fetched by version. Not on past
  // games: the stat keeper keeps only each side's current logo. With none, FBCA gets its eagle; another team, its initials.
  // FBCA without a shared logo gets its eagle (as the app does): "FBCA", "FBCA Varsity", "Fort Bend Christian Academy"...
  const isFBCA = name => /\bFBCA\b/i.test(name || '') || /FORT BEND CHRISTIAN/i.test(name || '');
  const FBCA_EAGLE = '/boxscore/fbca-eagle.png';
  const logoImg = (g, side, cls) => {
    // A past game asks for the logo version it was saved with (the stat keeper keeps every version).
    const lg = g.meta.logos && g.meta.logos[side], fbca = isFBCA(g.sides[side] && g.sides[side].name);
    const src = lg && lg.v ? API + '/logo?game=' + g.sport + '&side=' + side + '&v=' + lg.v : fbca ? FBCA_EAGLE : '';
    if (!src) return null;
    const img = Object.assign(el('img', cls), { src, alt: '' });
    // A logo the stat keeper no longer has (from before it kept them): FBCA's eagle, or nothing
    img.onerror = () => { img.onerror = null; if (fbca && img.src !== FBCA_EAGLE) img.src = FBCA_EAGLE; else img.style.visibility = 'hidden'; };
    return img;
  };
  // "Fort Bend Christian Academy" → "FBCA", "Kinkaid" → "KINK" (as the Live Activity does)
  const abbr = name => {
    const w = String(name || '').split(/[^A-Za-z0-9]+/).filter(Boolean);
    return (w.length >= 2 ? w.slice(0, 4).map(x => x[0]).join('') : (w[0] || '').slice(0, 4)).toUpperCase();
  };
  // A small team mark: the logo, or the team's initials on its color
  const mark = (g, side, cls) => {
    const img = logoImg(g, side, 'mk ' + (cls || '')); if (img) return img;
    const d = paint(el('span', 'mk ini ' + (cls || ''), abbr(g.sides[side].name)), g.sides[side].color); return d;
  };
  const sideOf = (g, t) => t === g.sides.home ? 'home' : 'away';

  // The scoreboard card (with the LIVE title row on the home page)
  const boardCard = (g, head) => {
    const H = g.sides.home, A = g.sides.away, top = el('div', 'card head-card');
    if (head) {
      const h = el('div', 'ehead'), link = el('a', null, 'Full box score ›'); link.href = '/boxscore/';
      h.append(el('span', 'tag', 'Live'), el('span', 'what', (SPORT_NAME[g.sport] || '') + ' box score'), link);
      top.append(h);
    }
    const board = el('div', 'board');
    const tm = (t, cls) => {
      const d = paint(el('div', 'tm slab ' + cls), t.color), img = logoImg(g, sideOf(g, t), 'tlogo');
      if (img) d.style.setProperty('--wm', `url("${img.src}")`); // the same logo, large and faint behind, by the score
      // The team's record under its name ("12-3 · 4-1 District"), from the stat keeper; after the final, with this game in it
      const side = sideOf(g, t), recs = (g.meta.status === 'final' && g.meta.recordsAfter) || g.meta.records || {}, r = recs[side] || {};
      const rec = [r.overall, r.district && r.district + ' District'].filter(Boolean).join(' \u00b7 ');
      const tn = el('div', 'tn'); tn.append(el('span', null, t.name), ...(rec ? [el('small', 'rec', rec)] : []));
      d.append(...(img ? [img] : []), tn);
      return d;
    };
    const t9 = g.ball && g.ball.sit;
    const mid = el('div', 'mid'), clk = el('div', 'clk', '–'), per = el('div', 'per', t9 ? null : g.vb ? vbBoard(g).per : g.fb ? fbPer(g) : PERIOD[g.meta.period] || g.meta.period || '');
    // Baseball: the count (balls-strikes) and the outs as two dots, as on TV
    if (t9) {
      per.classList.add('bc'); per.setAttribute('aria-label', 'Count ' + t9.b + '-' + t9.s + ', ' + t9.o + (t9.o === 1 ? ' out' : ' outs'));
      const od = el('span', 'od'); od.title = t9.o + (t9.o === 1 ? ' out' : ' outs'); for (let i = 0; i < 2; i++) od.append(el('i', i < t9.o ? 'on' : null));
      per.append(el('b', null, t9.b + '-' + t9.s), od, el('small', null, t9.o === 1 ? 'Out' : 'Outs'));
    }
    // Baseball: the bases, lit for each runner on, as on the scorebug (2nd at the top, 3rd left, 1st right)
    if (t9) { const dmd = el('div', 'dmd'); dmd.setAttribute('role', 'img');
      const on = t9.bases.map(Boolean), names = ['1st', '2nd', '3rd'].filter((_, i) => on[i]);
      dmd.setAttribute('aria-label', names.length === 3 ? 'Bases loaded' : names.length ? 'Runner' + (names.length > 1 ? 's' : '') + ' on ' + names.join(' and ') : 'Bases empty');
      [2, 3, 1].forEach(b => dmd.append(el('i', 'b' + b + (on[b - 1] ? ' on' : ''))));
      mid.append(clk, dmd, per);
    } else mid.append(clk, per);
    // Football: the down and distance (or Kickoff, Extra point), then the ball's spot
    const ball = g.fb && fbBall(g);
    if (ball && ball.dd) { const d = el('div', 'dd'); d.append(el('b', null, ball.dd), ...(ball.at ? [el('small', null, ball.at)] : [])); mid.append(d); }
    // A penalty shootout's tally, under the period (it stays after the final; the score itself never includes it)
    if (g.shootout) mid.append(el('div', 'per pks', pksText(g.shootout)));
    // Away on the left, home on the right, as on TV. FBCA is the stat keeper's home team, so it's on the right.
    // The score, with that team's timeouts left under it as dots (lit for each one left), as on the scorebug.
    const sc = side => {
      const d = el('div', 'sc'); d.append(el('span', 'n', g.sides[side].score));
      // Volleyball: the score is sets won (labeled), and the team serving gets a dot, as on the scorebug
      if (g.vb) {
        const srv = g.vb.sit.live && g.vb.sit.serve === side && g.status !== 'final', lab = el('div', 'vsl' + (srv ? ' srv' : ''), 'Sets');
        if (srv) lab.title = g.sides[side].name + ' serving';
        d.append(lab);
      }
      // Football: a ball under the score of the team that has it (the other side keeps the space, so the scores line up)
      if (ball) {
        const has = ball.side === side, b = el('div', 'fbp' + (has ? ' on' : ''));
        if (has) { b.title = g.sides[side].name + ' ball'; b.setAttribute('role', 'img'); b.setAttribute('aria-label', b.title); }
        d.append(b);
      }
      const t = timeoutsLeft(g);
      if (t) {
        const left = t[side] || 0, dots = el('div', 'tos');
        dots.title = left + (left === 1 ? ' timeout' : ' timeouts') + ' left';
        dots.setAttribute('aria-label', dots.title);
        for (let i = 0; i < Math.max(t.max || 0, left); i++) dots.append(el('i', i < left ? 'on' : null));
        d.append(dots);
      }
      return d;
    };
    board.append(tm(A, 'L'), sc('away'), mid, sc('home'), tm(H, 'R'));
    top.append(board);
    return top;
  };

  // The middle of football's scoreboard: the quarter from the plays ("End of overtime" between overtimes; after an
  // overtime final, which one it ended in), and the ball: { side: who has it, dd, at }, null when nobody's about to play
  const fbPer = g => { const s = g.fb.sit; return g.status === 'final' ? (window.EotaFootball.otNum(s.q) ? s.q : '') : s.phase === 'end' ? 'End of ' + s.q : fbQ(s.q); };
  const fbBall = g => {
    const F = window.EotaFootball, s = g.fb.sit;
    if (g.status || g.pregame || s.phase === 'end') return null;
    return { side: s.phase === 'ko' ? '' : s.poss, dd: F.ddText(s), at: s.phase === 'scrim' && s.poss ? fbSpot(g, s.poss, s.spot) : '' };
  };

  // Team stats, the classic way (the home page): values on the outside, one split bar per stat
  const cmpCard = g => {
    const S = SPORT[g.sport], H = g.sides.home, A = g.sides.away;
    const cmp = el('div', 'card cmp' + (g.fb ? ' fb' : '')), rowsH = S.cmp(H.tot), bars = barsOf(g);
    cmp.style.setProperty('--paper-away', paperAway(g));
    S.cmp(A.tot).forEach(([label, av, aa, isPct, lowGood], i) => {
      const [, hv, ha, hk] = rowsH[i];
      const r = el('div', 'row'), mid2 = el('div'), bar = el('div', 'bar2'), lf = el('i'), rf = el('i');
      const shoot = isPct === true, share = isPct === 'share', hit = isPct === 'hit';
      const own = !!isPct && typeof isPct === 'object';
      const val = (v, a, cls, k) => {
        const d = el('div', 'v ' + cls);
        if (own) { d.append(String(k.t)); if (k.s) d.append(el('small', null, k.s)); return d; }
        d.append(shoot ? v + '-' + a : share ? (v == null ? '–' : Math.round(100 * v) + '%') : hit ? (window.EotaVolleyball.hitPct(v) || '–') : String(v));
        if (shoot) d.append(el('small', null, pct(v, a)));
        return d;
      };
      const hs = shoot ? (ha ? hv / ha : 0) : hit ? Math.max(0, hv || 0) : hv || 0, as = shoot ? (aa ? av / aa : 0) : hit ? Math.max(0, av || 0) : av || 0;
      // (yards can be below zero: no bar for that team, and it still compares as less)
      const tot = Math.max(0, hs) + Math.max(0, as);
      // Away's share fills from the left, home (FBCA gold) the rest from the right; nothing yet on either side shows an even, dimmed split.
      lf.style.cssText = `width:${tot ? 100 * Math.max(0, as) / tot : 50}%;background:${barInk(bars, 'away')}`; rf.style.background = bars.home;
      if (!tot) bar.classList.add('none');
      bar.append(lf, rf); mid2.append(el('div', 'lbl', label), ...(own && av == null ? [] : [bar]));
      const av2 = val(av, aa, 'L', isPct), hv2 = val(hv, ha, 'R', hk), better = lowGood === 'even' ? () => false : lowGood ? (a, b) => a < b : (a, b) => a > b;
      if (better(as, hs)) hv2.classList.add('lo'); if (better(hs, as)) av2.classList.add('lo');
      r.append(av2, mid2, hv2); cmp.append(r);
    });
    return cmp;
  };

  // ---------- Baseball: line score, each team's batting and pitching, play-by-play by half inning ----------
  // Who's up and who's pitching now, with their lines today (not after the final)
  const ballMatchupCard = g => {
    const BB = window.EotaBaseball, t = g.ball.sit, m = g.meta, bat = BB.batting(t), fld = BB.fielding(t);
    const bid = BB.batterOf(m, t), pid = BB.pitcherOf(m, t), find = (side, id) => g.sides[side].players.find(p => p.id === id);
    const bp = find(bat, bid), pp = find(fld, pid);
    if (!bp && !pp) return null;
    const card = el('div', 'card mu');
    const row = (label, side, p, line, val, valLabel) => {
      const r = el('div', 'r'), who = el('div', 'n');
      who.append(el('b', null, p ? (p.num ? '#' + p.num + ' ' : '') + p.name : 'Not set'), el('small', null, line));
      const v = el('div', 'v'); if (val !== '') v.append(el('b', null, val), el('small', null, valLabel));
      r.append(el('span', 'k', label), mark(g, side), who, v); card.append(r);
    };
    if (bp) {
      const o = BB.orderOf(m, bat), i = o.findIndex(x => x.id === bid), b = g.ball.bat[bat][bid];
      const next = find(bat, BB.onDeck(m, t));
      row('At bat', bat, bp, [i >= 0 && o[i].pos, BB.todayLine(b) || 'First time up today', next && next.id !== bid ? 'On deck: ' + next.name : ''].filter(Boolean).join(' · '),
          i >= 0 ? ORD(i + 1) : '', i >= 0 ? 'in the order' : '');
    }
    if (pp) {
      const q = g.ball.pit[fld][pid];
      row('Pitching', fld, pp, q && (q.outs || q.BF) ? BB.pitchLine(q) : 'No batters faced yet', String(t.np[pid] || 0), (t.np[pid] || 0) === 1 ? 'pitch' : 'pitches');
    }
    return card;
  };
  const ballLineCard = g => {
    const S = g.ball, n = Math.max(g.meta.innings || 7, S.line.away.length, S.line.home.length), card = el('div', 'card'), tbl = el('table', 'qt ls'), hr = el('tr');
    hr.append(el('th'), ...Array.from({ length: n }, (_, i) => el('th', null, String(i + 1))), ...['R', 'H', 'E'].map(x => el('th', 'rhe', x)));
    tbl.append(hr);
    for (const side of ['away', 'home']) {
      const tr = el('tr'), nm = el('td'), qn = el('div', 'qn'), t = g.sides[side]; qn.append(mark(g, side), el('span', null, t.name)); nm.append(qn);
      // Home's last inning that wasn't needed (they were ahead) shows X, as box scores do
      const cell = i => { const v = S.line[side][i]; if (v != null) return el('td', null, v);
        const x = side === 'home' && g.status === 'final' && i === S.line.home.length && i === S.line.away.length - 1 && t.score > g.sides.away.score;
        return el('td', 'zero', x ? 'X' : ''); };
      tr.append(nm, ...Array.from({ length: n }, (_, i) => cell(i)), el('td', 'tot', t.tot.R), el('td', 'tot', t.tot.H), el('td', 'tot', t.tot.E));
      tbl.append(tr);
    }
    const w = el('div', 'scroll'); w.append(tbl); card.append(w); return card;
  };
  const BAT_COLS = [['AB', b => b.AB], ['R', b => b.R], ['H', b => b.H], ['RBI', b => b.RBI], ['BB', b => b.BB], ['SO', b => b.SO], ['2B', b => b['2B']], ['3B', b => b['3B']], ['HR', b => b.HR], ['SB', b => b.SB]];
  const PIT_COLS = [['IP', p => window.EotaBaseball.ip(p.outs)], ['H', p => p.H], ['R', p => p.R], ['ER', p => p.ER], ['BB', p => p.BB], ['SO', p => p.SO], ['HR', p => p.HR], ['NP', p => p.NP]];
  const ballTables = g => {
    const table = side => {
      const t = g.sides[side], card = el('div', 'card'), th = paint(el('div', 'team-h slab'), t.color), lg = logoImg(g, side, 'tlogo');
      th.append(...(lg ? [lg] : []), el('span', null, t.name), el('small', null, t.score));
      card.append(th);
      if (!t.players.length) { card.append(el('div', 'none', 'No roster entered for this team yet.')); return card; }
      const tbl = el('table');
      // Pitching has fewer columns than batting: blank cells fill the row out
      const pad = cols => Array.from({ length: BAT_COLS.length - cols.length }, () => el('td', 'pad'));
      const header = (label, cols, cls) => { const r = el('tr', cls); r.append(el('th', null, label), ...cols.map(c => el('th', null, c[0])), ...Array.from({ length: BAT_COLS.length - cols.length }, () => el('th'))); tbl.append(r); };
      const who = (p, extra) => { const td = el('td'); if (p.num) td.append(el('b', null, '#' + p.num)); td.append(p.name); if (extra) td.append(el('small', 'pos', extra)); return td; };
      const nums = (cols, x) => cols.map(([, f]) => { const v = f(x); return el('td', v === 0 || v === '0.0' ? 'zero' : null, v); });
      header('Batting', BAT_COLS);
      const bats = ballBatters(g, side);
      if (bats.length) bats.forEach(b => { const tr = el('tr'); tr.append(who(b.p, b.pos), ...nums(BAT_COLS, b.line)); tbl.append(tr); });
      else { const tr = el('tr'); tr.append(el('td', 'zero', 'No batting order yet')); tbl.append(tr); }
      const tb = el('tr', 'tot'); tb.append(el('td', null, 'Team'), ...nums(BAT_COLS, t.tot)); tbl.append(tb);
      header('Pitching', PIT_COLS, 'sub-h');
      const pits = ballPitchers(g, side);
      if (pits.length) pits.forEach(x => { const tr = el('tr'); tr.append(who(x.p, x.dec ? '(' + x.dec + ')' : ''), ...nums(PIT_COLS, x.line), ...pad(PIT_COLS)); tbl.append(tr); });
      else { const tr = el('tr'); tr.append(el('td', 'zero', 'No pitches yet')); tbl.append(tr); }
      const sc = el('div', 'scroll'); sc.append(tbl); card.append(sc);
      return card;
    };
    const grid = el('div', 'grid2'); grid.append(table('away'), table('home')); return grid;
  };
  // One play: the team's mark and a bar (runs scored) or dots, the result, the score after a run, the half inning
  // and outs, and what happened.
  const ballPlayItem = (g, bars, e) => {
    const w = ballWords(g, e), side = e.side, row = el('div', 'pp' + (w.runs ? ' score' : ''));
    row.style.setProperty('--tc', bars[side]);
    const rail = el('div', 'rail'); rail.append(mark(g, side), el('i', w.runs ? 'bar' : 'dots')); row.append(rail);
    const body = el('div', 'pb'), top = el('div', 'pt'), sc = (w.d.sit && w.d.sit.score) || { home: 0, away: 0 };
    top.append(el('b', null, w.title));
    if (w.runs) { const nums = el('span', 'ps'), an = el('span', null, sc.away), hn = el('span', null, sc.home); (side === 'home' ? an : hn).classList.add('dim'); nums.append(an, hn); top.append(nums); }
    const outs = w.d.lob != null ? 3 : w.d.sit ? w.d.sit.o : null;
    const who = e.player && e.player !== 'team' ? nameOnly(g, side, e.player) : '';
    const desc = e.type === 'pc' ? who + ' comes in to pitch for ' + g.sides[side].name
      : [who, w.runs ? w.runs + (w.runs === 1 ? ' run scores' : ' runs score') : '', w.rbi ? w.rbi + ' RBI' : ''].filter(Boolean).join(' · ') || g.sides[side].name;
    body.append(top, el('div', 'pw', [halfName(e.period), e.type !== 'pc' && outs != null ? outs + (outs === 1 ? ' out' : ' outs') : ''].filter(Boolean).join(' - ')), el('div', 'pd', desc));
    row.append(body);
    return row;
  };
  const ballPlayCard = g => {
    const plays = (g.events || []).filter(e => BALL_PLAYS.includes(e.type) && g.sides[e.side]); if (!plays.length) return null;
    const bars = barsOf(g), card = el('section', 'card gc');
    if (g.status === 'final') card.append(markRow(g, { label: 'Final', score: { home: g.sides.home.score, away: g.sides.away.score } }));
    const halves = [...new Set(plays.map(e => e.period))].sort((a, b) => halfIdx(b) - halfIdx(a));
    for (const h of halves) { card.append(el('h2', 'gh', halfName(h))); plays.filter(e => e.period === h).reverse().forEach(e => card.append(ballPlayItem(g, bars, e))); }
    return card;
  };

  // ---------- Volleyball: the sets line score and the play-by-play by set ----------
  // Each set's points (the loser's dimmed in a finished set; the set under way marked), then sets won
  const vbLineCard = g => {
    const t = g.vb.sit, sets = [...t.hist, ...(t.live ? [t.sc] : [])], n = Math.max(1, sets.length), card = el('div', 'card'), tbl = el('table', 'qt ls'), hr = el('tr');
    hr.append(el('th'), ...Array.from({ length: n }, (_, i) => el('th', t.live && i === sets.length - 1 ? 'now' : null, String(i + 1))), el('th', 'rhe', 'S'));
    tbl.append(hr);
    for (const side of ['away', 'home']) {
      const tr = el('tr'), nm = el('td'), qn = el('div', 'qn'), o = side === 'home' ? 'away' : 'home'; qn.append(mark(g, side), el('span', null, g.sides[side].name)); nm.append(qn);
      const cell = i => { const x = sets[i]; if (!x) return el('td', 'zero', '');
        const done = i < t.hist.length; return el('td', done && x[side] < x[o] ? 'zero' : null, x[side]); };
      tr.append(nm, ...Array.from({ length: n }, (_, i) => cell(i)), el('td', 'tot', t.sets[side]));
      tbl.append(tr);
    }
    const w = el('div', 'scroll'); w.append(tbl); card.append(w); return card;
  };
  // One play: the team's mark and a bar (a point) or dots (a timeout or sub), the title, the score after a rally (the
  // winner's number bright), and what happened.
  const vbPlayItem = (g, bars, e) => {
    const w = vbWords(g, e), side = e.side, pt = e.type === 'pt', row = el('div', 'pp' + (w.big ? ' score' : ''));
    row.style.setProperty('--tc', bars[side]);
    const rail = el('div', 'rail'); rail.append(mark(g, side), el('i', pt ? 'bar' : 'dots')); row.append(rail);
    const body = el('div', 'pb'), top = el('div', 'pt'), sit = vbAfter(g).get(e.id) || g.vb.sit;
    top.append(el('b', null, w.title));
    if (pt) { const nums = el('span', 'ps'), an = el('span', null, sit.sc.away), hn = el('span', null, sit.sc.home); (side === 'home' ? an : hn).classList.add('dim'); nums.append(an, hn); top.append(nums); }
    body.append(top, el('div', 'pw', pt ? g.sides[side].name + ' point' : vbSetName(sit.set || 1)), ...(w.desc ? [el('div', 'pd', w.desc)] : []));
    if (w.mark) body.append(el('div', 'pd vm', w.mark));
    row.append(body);
    return row;
  };
  const vbPlayCard = g => {
    const plays = (g.events || []).filter(e => VB_PLAYS.includes(e.type) && e.type !== 'set' && g.sides[e.side]); if (!plays.length) return null;
    const bars = barsOf(g), card = el('section', 'card gc'), after = vbAfter(g), t = g.vb.sit;
    if (g.status === 'final' || t.over) card.append(markRow(g, { label: 'Final', score: { home: t.sets.home, away: t.sets.away } }));
    const setOf = e => (after.get(e.id) || t).set || 1, nums = [...new Set(plays.map(setOf))].sort((a, b) => b - a);
    for (const n of nums) {
      card.append(el('h2', 'gh', vbSetName(n)));
      const h = t.hist[n - 1]; if (h) card.append(markRow(g, { label: 'End of set ' + n, score: h }));
      plays.filter(e => setOf(e) === n).reverse().forEach(e => card.append(vbPlayItem(g, bars, e)));
    }
    return card;
  };

  // ---------- Football: score by quarter, the drive going on, the scoring, each team's tables, drives and plays ----------
  const fbLineCard = g => {
    const L = fbLine(g), live = !g.status && !g.pregame, card = el('div', 'card'), tbl = el('table', 'qt ls fbq'), hr = el('tr');
    hr.append(el('th'), ...L.qs.map((q, i) => el('th', live && i === L.now ? 'now' : null, i < 4 ? String(i + 1) : q)), el('th', 'rhe', 'T'));
    tbl.append(hr);
    for (const side of ['away', 'home']) {
      const tr = el('tr'), nm = el('td'), qn = el('div', 'qn'); qn.append(mark(g, side), el('span', null, g.sides[side].name)); nm.append(qn);
      tr.append(nm, ...L.qs.map((q, i) => el('td', i > L.now ? 'zero' : null, i > L.now ? '–' : (L.pts[q] || {})[side] || 0)), el('td', 'tot', g.sides[side].score));
      tbl.append(tr);
    }
    const w = el('div', 'scroll'); w.append(tbl); card.append(w); return card;
  };
  // The team with the ball and its drive so far, while the game is on
  const fbDriveCard = g => {
    if (g.status || g.pregame) return null;
    const d = fbDriveOf(g.fb.plays, g.fb.sit); if (!d || d.ended) return null;
    const card = el('div', 'card mu'), r = el('div', 'r'), n = el('div', 'n'), v = el('div', 'v');
    n.append(el('b', null, g.sides[d.side].name), el('small', null, [d.lp ? plural(d.n, 'play') : 'First play coming up', 'started at ' + fbSpot(g, d.side, d.start), d.fd ? plural(d.fd, 'first down') : ''].filter(Boolean).join(' · ')));
    if (d.lp) v.append(el('b', null, d.yds), el('small', null, Math.abs(d.yds) === 1 ? 'yard' : 'yards'));
    r.append(el('span', 'k', 'Drive'), mark(g, d.side), n, v); card.append(r);
    return card;
  };
  // One play: the team's mark (the team that scored, on a score) and a bar (a score) or dots, the title, the score after
  // a score, the down and spot with the clock when the play has one, and what happened. sum: on the scoring summary, with
  // the quarter and the drive.
  const fbPlayItem = (g, bars, p, sum) => {
    const scored = fbScored(p), side = fbSide(p), row = el('div', 'pp' + (scored ? ' score' : ''));
    row.style.setProperty('--tc', bars[side]);
    const rail = el('div', 'rail'); rail.append(mark(g, side), el('i', scored ? 'bar' : 'dots')); row.append(rail);
    const body = el('div', 'pb'), top = el('div', 'pt'); top.append(el('b', null, fbTitle(p)));
    if (scored) { const nums = el('span', 'ps'), an = el('span', null, p.after.sc.away), hn = el('span', null, p.after.sc.home); (side === 'home' ? an : hn).classList.add('dim'); nums.append(an, hn); top.append(nums); }
    const drive = sum && fbScoringDrive(g, { ...p, side });
    const when = [sum ? fbQ(p.before.q) : fbDown(g, p), p.e.min, !sum && p.out.res === 'first' ? 'First down' : '', drive && 'Drive: ' + drive].filter(Boolean).join(' · ');
    body.append(top, ...(when ? [el('div', 'pw', when)] : []), el('div', 'pd', p.e.type === 'fix' ? 'The stat crew corrected the score' : fbDescribe(g, p)));
    row.append(body);
    return row;
  };
  const fbScoringCard = g => {
    const list = fbList(g).filter(fbScored); if (!list.length) return null;
    const bars = barsOf(g), card = el('div', 'card gc'); list.forEach(p => card.append(fbPlayItem(g, bars, p, true))); return card;
  };
  const fbTables = g => {
    const table = side => {
      const t = g.sides[side], card = el('div', 'card'), th = paint(el('div', 'team-h slab'), t.color), lg = logoImg(g, side, 'tlogo');
      th.append(...(lg ? [lg] : []), el('span', null, t.name), el('small', null, t.score)); card.append(th);
      let any = false;
      for (const [name, test, cols] of FB_TABLES) {
        const rows = fbRows(g, side, test); if (!rows.length) continue;
        any = true;
        const tbl = el('table', 'fbt'), hr = el('tr'); hr.append(el('th', null, name), ...cols.map(c => el('th', null, c[0]))); tbl.append(hr);
        for (const p of rows) {
          const tr = el('tr'), nm = el('td'); if (p.num) nm.append(el('b', null, '#' + p.num)); nm.append(p.name || '');
          tr.append(nm, ...cols.map(c => { const v = c[1](p); return el('td', v === 0 || v === '0' ? 'zero' : null, v); })); tbl.append(tr);
        }
        const sc = el('div', 'scroll'); sc.append(tbl); card.append(sc);
      }
      if (!any) card.append(el('div', 'none', t.players.length ? 'No player stats yet.' : 'No roster entered for this team yet.'));
      return card;
    };
    const grid = el('div', 'grid2'); grid.append(table('away'), table('home')); return grid;
  };
  // Each team's best (the leaders card is basketball's)
  const FB_LEADERS = [
    ['Passing', p => p.pyds, p => [p.cmp + '/' + p.att, p.ptd && p.ptd + ' TD', p.pint && p.pint + ' INT'].filter(Boolean).join(', ')],
    ['Rushing', p => p.ryds, p => [plural(p.car, 'carry', 'carries'), p.rtd && p.rtd + ' TD'].filter(Boolean).join(', ')],
    ['Receiving', p => p.cyds, p => [plural(p.rec, 'catch', 'catches'), p.ctd && p.ctd + ' TD'].filter(Boolean).join(', ')],
    ['Tackles', p => p.tk, p => [p.solo + ' solo', p.sk && fbHalf(p.sk) + (p.sk <= 1 ? ' sack' : ' sacks')].filter(Boolean).join(', ')]];
  // How each drive ended, newest first
  const fbDrivesCard = g => {
    const list = fbDrives(g); if (!list.length) return null;
    const card = el('div', 'card'), tbl = el('table', 'drv'), hr = el('tr'); hr.append(...['Team', 'Result', 'Plays', 'Yards', 'Start', 'Qtr'].map(x => el('th', null, x))); tbl.append(hr);
    for (const d of list) {
      const tr = el('tr'), nm = el('td'), qn = el('div', 'qn'); qn.append(mark(g, d.side), el('span', null, abbr(g.sides[d.side].name))); nm.append(qn);
      tr.append(nm, el('td', null, d.how), el('td', null, d.n), el('td', null, d.yds), el('td', null, fbSpot(g, d.side, d.start)), el('td', null, window.EotaFootball.qName(d.q))); tbl.append(tr);
    }
    const w = el('div', 'scroll'); w.append(tbl); card.append(w); return card;
  };
  const fbPlayCard = g => {
    const plays = fbList(g); if (!plays.length) return null;
    const F = window.EotaFootball, bars = barsOf(g), card = el('section', 'card gc'), P = g.fb.plays, s = g.fb.sit;
    const cur = g.fb.half2 && !g.pregame ? '2Q' : s.q, at = F.QUARTERS.indexOf(cur), OF = { '1Q': 'End of 1st', '2Q': 'Halftime', '3Q': 'End of 3rd', '4Q': 'End of regulation' };
    // The quarters there are plays from (or the crew set), newest first, each with its end marker once it's over
    const seen = F.QUARTERS.filter(q => P.some(p => p.after.q === q)).reverse();
    for (const q of seen) {
      const list = plays.filter(p => p.before.q === q), i = F.QUARTERS.indexOf(q), last = [...P].reverse().find(p => p.before.q === q) || P[P.length - 1];
      const label = q === s.q && g.status === 'final' ? 'Final' : i < at || (q === s.q && s.phase === 'end') || (q === '2Q' && g.fb.half2) || (q === cur && g.status === 'half') ? OF[q] || 'End of ' + q : '';
      if (!list.length && label !== 'Final') continue;
      card.append(el('h2', 'gh', fbQ(q)));
      if (label) card.append(markRow(g, { label, score: label === 'Final' ? s.sc : last.after.sc }));
      list.reverse().forEach(p => card.append(fbPlayItem(g, bars, p)));
    }
    return card;
  };

  // Each team's player table: STARTERS and BENCH with minutes when the stat page set starters
  const playerTables = g => {
    const S = SPORT[g.sport], H = g.sides.home, A = g.sides.away;
    const table = t => {
      const card = el('div', 'card'), th = paint(el('div', 'team-h slab'), t.color);
      const lg = logoImg(g, sideOf(g, t), 'tlogo');
      th.append(...(lg ? [lg] : []), el('span', null, t.name), el('small', null, t.score));
      card.append(th);
      if (!t.players.length) { card.append(el('div', 'none', 'No roster entered for this team yet.')); return card; }
      const starters = t.starters || [], split = starters.length > 0, cols = split ? ['MIN', ...S.cols] : S.cols;
      const tbl = el('table');
      const header = (label, cls) => { const hr = el('tr', cls); hr.append(el('th', null, label), ...cols.map(c => el('th', null, c))); tbl.append(hr); };
      const line = p => {
        const tr = el('tr'), name = el('td');
        if (p.num) name.append(el('b', null, '#' + p.num));
        name.append(p.name);
        const vals = S.row(p), first = split ? 1 : 0;
        if (split) vals.unshift(minText(p.sec));
        tr.append(name, ...vals.map((v, i) => el('td', (i === first ? 'pts' : '') + (v === 0 || v === '0-0' || v === '0' ? ' zero' : ''), v)));
        tbl.append(tr);
      };
      if (split) {
        const byId = new Map(t.players.map(p => [p.id, p]));
        header('Starters'); starters.forEach(id => line(byId.get(id)));
        const bench = t.players.filter(p => !starters.includes(p.id));
        if (bench.length) { header('Bench', 'sub-h'); bench.forEach(line); }
      } else { header('Player'); t.players.forEach(line); }
      const tot = el('tr', 'tot'); tot.append(el('td', null, 'Team'), ...(split ? [el('td', null, '')] : []), ...S.row(t.tot).map(v => el('td', null, v)));
      tbl.append(tot);
      const sc = el('div', 'scroll'); sc.append(tbl); card.append(sc);
      return card;
    };
    const grid = el('div', 'grid2');
    grid.append(table(A), table(H)); // away, then home (FBCA), as across the top
    return grid;
  };

  // ---------- Basketball's tabs: Gamecast, Box Score, Play-by-Play, Team Stats ----------
  const nameOnly = (g, side, id) => {
    if (id === 'team' || !id) return g.sides[side].name;
    const p = ((g.meta.rosters && g.meta.rosters[side]) || []).find(x => x.id === id);
    return p ? p.name || '#' + p.num : g.sides[side].name;
  };
  // "Jordan Lee" → "J. Lee"
  const shortName = p => { const w = String(p.name || '').trim().split(/\s+/); return w.length > 1 ? w[0][0] + '. ' + w.slice(1).join(' ') : p.name || '#' + p.num; };
  const PERIOD_ORD = { '1Q': '1st', '2Q': '2nd', '3Q': '3rd', '4Q': '4th', OT: 'OT', OT2: '2OT', OT3: '3OT', OT4: '4OT' };
  const TITLE = { m2: '+2 Points', m3: '+3 Points', mft: '+1 Point', x2: 'Missed 2PT', x3: 'Missed 3PT', xft: 'Missed FT', oreb: 'Offensive Rebound',
                  dreb: 'Defensive Rebound', ast: 'Assist', stl: 'Steal', blk: 'Block', to: 'Turnover', pf: 'Foul', timeout: 'Timeout', in: 'Substitution', out: 'Substitution' };
  const playTitle = (e, it) => it && it.out ? (it.out === 'ejected' ? 'Ejected' : 'Fouled Out') : e.type === 'pf' && e.note === 'T' ? 'Technical Foul' : TITLE[e.type] || e.type;
  const DESC = { m2: 'makes a 2-pointer', m3: 'makes a 3-pointer', mft: 'makes a free throw', x2: 'misses a 2-pointer', x3: 'misses a 3-pointer',
                 xft: 'misses a free throw', oreb: 'offensive rebound', dreb: 'defensive rebound', ast: 'assist', stl: 'steal', blk: 'block', to: 'turnover' };
  const describe = (g, it) => {
    const e = it.e, who = nameOnly(g, e.side, e.player), team = g.sides[e.side].name;
    if (e.type === 'timeout') return team + ' timeout' + (e.note ? ' (' + e.note + ')' : '');
    if (e.type === 'pf') return (e.note === 'T' ? 'Technical foul on ' : 'Foul on ') + who + (it.out === 'ejected' ? ' (2nd technical)' : it.out ? ' (5th foul)' : '');
    if (it.sub) return nameOnly(g, e.side, e.player) + ' in for ' + nameOnly(g, e.side, it.sub.player);
    if (e.type === 'in') return who + ' checks in for ' + team;
    if (e.type === 'out') return who + ' checks out for ' + team;
    return who + ' ' + (DESC[e.type] || e.type) + (it.ast ? ' (' + nameOnly(g, e.side, it.ast.player) + ' assists)' : '');
  };
  const winText = (g, p) => { const home = p >= .5; return 'Win %: ' + abbr(g.sides[home ? 'home' : 'away'].name) + ', ' + (100 * (home ? p : 1 - p)).toFixed(1); };
  // One play: the team's mark, then a solid bar (a basket) or dots (anything else) in its color; the title, the
  // time, what happened, and the score after it on the right (the scoring team's number bright).
  const playItem = (g, F, bars, it) => {
    const e = it.e, side = e.side, scoring = !!PTS_OF[e.type], row = el('div', 'pp' + (scoring ? ' score' : ''));
    row.style.setProperty('--tc', bars[side]);
    const rail = el('div', 'rail'); rail.append(mark(g, side), el('i', scoring ? 'bar' : 'dots')); row.append(rail);
    const body = el('div', 'pb'), top = el('div', 'pt');
    top.append(el('b', null, playTitle(e, it)));
    const sc = F.scoreAfter.get(e.id) || { home: 0, away: 0 }, nums = el('span', 'ps');
    const an = el('span', null, sc.away), hn = el('span', null, sc.home);
    if (scoring) (side === 'home' ? an : hn).classList.add('dim'); else { an.classList.add('dim'); hn.classList.add('dim'); }
    nums.append(an, hn); top.append(nums);
    const when = el('div', 'pw', [e.min, PERIOD_ORD[e.period] || e.period].filter(Boolean).join(' - '));
    body.append(top, when, el('div', 'pd', describe(g, it)));
    if (scoring) body.append(el('div', 'pd wp', winText(g, F.wpAfter.get(e.id))));
    row.append(body);
    return row;
  };
  const section = (title, ...kids) => { const s = el('section', 'card gc'); s.append(el('h2', 'gh', title), ...kids); return s; };

  // ---------- Soccer play-by-play: every play, newest first, under its half ----------
  const S_TITLE = { goal: 'Goal', ast: 'Assist', sog: 'Shot on Target', shot: 'Shot off Target', save: 'Save', corner: 'Corner Kick', foul: 'Foul',
                    offside: 'Offside', yc: 'Yellow Card', rc: 'Red Card', og: 'Own Goal', throw: 'Throw-in', fk: 'Free Kick', goalkick: 'Goal Kick', hand: 'Handball',
                    pkm: 'Missed Penalty Kick' };
  const soccerTitle = e => soKick(e) ? (e.note === 'SO goal' ? 'Shootout Kick Scored' : 'Shootout Kick Missed')
    : e.type === 'goal' && e.note === 'PK' ? 'Penalty Kick Goal' : e.type === 'rc' && e.note === '2Y' ? 'Second Yellow, Red Card' : S_TITLE[e.type];
  // The plays, oldest first: a goal carries its assist (that team's next play, recorded within a minute), and each
  // goal (an own goal for the other team) the score after it.
  const soccerPlays = g => {
    const evs = (g.events || []).filter(e => g.sides[e.side] && S_TITLE[e.type]), out = [], used = new Set(), score = { home: 0, away: 0 }, so = { home: 0, away: 0 };
    evs.forEach((e, i) => {
      if (used.has(e.id)) return;
      const it = { e, side: e.side };
      if (e.type === 'goal' && e.note !== 'PK') {
        const n = evs.slice(i + 1).find(x => x.side === e.side);
        if (n && n.type === 'ast' && Math.abs((n.at || 0) - (e.at || 0)) < 60000) { it.ast = n; used.add(n.id); }
      }
      if (e.type === 'og') it.side = e.side === 'home' ? 'away' : 'home';   // shown for the team it counted for
      if (e.type === 'goal' || e.type === 'og') { score[it.side]++; it.goal = true; }
      if (soKick(e)) { if (e.note === 'SO goal') so[e.side]++; it.so = { ...so }; } // the shootout tally after each kick
      it.score = { ...score };
      out.push(it);
    });
    return out;
  };
  const soccerDescribe = (g, it) => {
    const e = it.e, who = nameOnly(g, e.side, e.player), team = g.sides[e.side].name, mine = e.player && e.player !== 'team';
    switch (e.type) {
      case 'goal': return e.note === 'PK' ? who + ' scores from the penalty spot' : who + ' scores' + (it.ast ? ' (assist: ' + nameOnly(g, e.side, it.ast.player) + ')' : '');
      case 'og': return 'Own goal by ' + (mine ? who + ' (' + team + ')' : team);
      case 'ast': return 'Assist by ' + who;
      case 'sog': return 'Shot on target by ' + who;
      case 'shot': return 'Shot off target by ' + who;
      case 'save': return 'Save by ' + who;
      case 'corner': return mine ? 'Corner kick by ' + who : 'Corner kick for ' + team;
      case 'foul': return 'Foul on ' + who;
      case 'offside': return who + ' offside';
      case 'yc': return 'Yellow card for ' + who;
      case 'rc': return (e.note === '2Y' ? 'Second yellow, red card for ' : 'Red card for ') + who;
      case 'throw': return 'Throw-in for ' + team;
      case 'fk': return 'Free kick for ' + team;
      case 'goalkick': return 'Goal kick for ' + team;
      case 'hand': return 'Handball on ' + who;
      case 'pkm':
        if (it.so) return who + (e.note === 'SO goal' ? ' scores' : ' misses') + ' in the shootout (' + abbr(g.sides.away.name) + ' ' + it.so.away + ', ' + abbr(g.sides.home.name) + ' ' + it.so.home + ')';
        return who + ' misses a penalty kick';
    }
    return who;
  };
  // One play, drawn like basketball's: the team's mark and a bar (a goal) or dots in its color, the title, the
  // score after a goal (the scoring team's number bright), the minute and half, and what happened.
  const soccerPlayItem = (g, bars, it) => {
    const e = it.e, side = it.side, row = el('div', 'pp' + (it.goal ? ' score' : ''));
    row.style.setProperty('--tc', bars[side]);
    const rail = el('div', 'rail'); rail.append(mark(g, side), el('i', it.goal ? 'bar' : 'dots')); row.append(rail);
    const body = el('div', 'pb'), top = el('div', 'pt');
    top.append(el('b', null, soccerTitle(e)));
    if (it.goal) {
      const nums = el('span', 'ps'), an = el('span', null, it.score.away), hn = el('span', null, it.score.home);
      (side === 'home' ? an : hn).classList.add('dim');
      nums.append(an, hn); top.append(nums);
    }
    body.append(top, el('div', 'pw', [e.min ? e.min + "'" : '', PERIOD[e.period] || e.period].filter(Boolean).join(' - ')), el('div', 'pd', soccerDescribe(g, it)));
    row.append(body);
    return row;
  };
  const soccerPlayCard = g => {
    const plays = soccerPlays(g); if (!plays.length) return null;
    const bars = barsOf(g);
    return pbpCard(g, plays, it => soccerPlayItem(g, bars, it));
  };
  // ---------- Period markers in the play-by-play: End of 1st, Halftime, End of 3rd, Final ----------
  // From the scorebug: the period it's in, halftime or final, and (basketball) its shared clock at 0:00. A period the
  // game has moved past gets its end marker too, each with the score at that point.
  const PER_SEQ = { soccer: ['1H', '2H', 'OT1', 'OT2', 'SO'], basketball: LEAD_PERIODS };
  const END_OF = {
    soccer: { '1H': 'Halftime', '2H': 'End of regulation', OT1: 'End of 1st overtime', OT2: 'End of 2nd overtime', SO: 'End of shootout' },
    basketball: { '1Q': 'End of 1st', '2Q': 'Halftime', '3Q': 'End of 3rd', '4Q': 'End of regulation', OT: 'End of OT', OT2: 'End of 2OT', OT3: 'End of 3OT', OT4: 'End of 4OT' }
  };
  const periodMarks = g => {
    const seq = PER_SEQ[g.sport], m = g.meta, evs = (g.events || []).filter(e => seq.includes(e.period)), marks = new Map();
    if (m.status !== 'final' && !m.liveAt && !(g.events || []).length) return marks;   // pregame: the clock and period may be a JV game's
    const cur = Math.max(seq.indexOf(m.period), ...evs.map(e => seq.indexOf(e.period)));
    if (cur < 0) return marks;
    // A soccer game can go from regulation straight to a shootout: an overtime with no plays before it wasn't played.
    for (let i = 0; i < cur; i++) if (!(seq[cur] === 'SO' && /^OT/.test(seq[i]) && !evs.some(e => e.period === seq[i]))) marks.set(seq[i], END_OF[g.sport][seq[i]]);
    const p = seq[cur], c = m.clock;
    const atZero = g.sport === 'basketball' && c && !c.run && (c.base || 0) <= 0 && m.clockSrc === 'scorebug' && now() - (m.clockAt || 0) < 150000;
    if (g.status === 'final') marks.set(p, 'Final');
    else if (g.status === 'half') marks.set(p, 'Halftime');
    else if (atZero) marks.set(p, END_OF.basketball[p]);
    // The score once each marked period was over
    const out = new Map();
    for (const [per, label] of marks) {
      const upTo = seq.indexOf(per), sc = { home: 0, away: 0 };
      for (const e of evs) {
        if (seq.indexOf(e.period) > upTo) continue;
        if (g.sport === 'soccer') { if (e.type === 'goal') sc[e.side]++; if (e.type === 'og') sc[e.side === 'home' ? 'away' : 'home']++; }
        else if (PTS_OF[e.type] && sc[e.side] != null) sc[e.side] += PTS_OF[e.type];
      }
      out.set(per, { label, score: sc, so: per === 'SO' ? g.shootout : null });
    }
    return out;
  };
  const markRow = (g, mk) => {
    const d = el('div', 'pmark');
    d.append(el('b', null, mk.label), el('span', null, abbr(g.sides.away.name) + ' ' + mk.score.away + ', ' + abbr(g.sides.home.name) + ' ' + mk.score.home + (mk.so ? ' (' + pksText(mk.so) + ')' : '')));
    return d;
  };
  // The play-by-play card: newest period first, its header, its end marker, then its plays newest first.
  const pbpCard = (g, items, draw) => {
    const marks = periodMarks(g), seq = PER_SEQ[g.sport], card = el('section', 'card gc');
    const pers = [...new Set([...items.map(it => it.e.period), ...marks.keys()])].sort((a, b) => seq.indexOf(b) - seq.indexOf(a));
    for (const per of pers) {
      card.append(el('h2', 'gh', PERIOD[per] || per));
      if (marks.has(per)) card.append(markRow(g, marks.get(per)));
      items.filter(it => it.e.period === per).reverse().forEach(it => card.append(draw(it)));
    }
    return card;
  };
  const moreLink = (text, go) => { const b = el('button', 'more', text); b.type = 'button'; b.onclick = go; return b; };

  // Scores by quarter, away above home
  const quarterTable = (g, F) => {
    const tbl = el('table', 'qt'), hr = el('tr'), n = F.quarters.length;
    hr.append(el('th'), ...F.quarters.map((x, i) => el('th', null, i < 4 ? String(i + 1) : i === 4 ? 'OT' : (i - 3) + 'OT')), el('th', null, 'T'));
    tbl.append(hr);
    for (const side of ['away', 'home']) {
      const tr = el('tr'), nm = el('td'), qn = el('div', 'qn'); qn.append(mark(g, side), el('span', null, g.sides[side].name)); nm.append(qn);
      tr.append(nm, ...F.quarters.map((x, i) => el('td', i > F.curPer ? 'zero' : null, i > F.curPer ? '–' : x[side])), el('td', 'tot', g.sides[side].score));
      tbl.append(tr);
    }
    const w = el('div', 'scroll'); w.append(tbl); return w;
  };
  // A player's line for On the Court
  const courtTable = (g, side, list) => {
    const wrap = el('div', 'court'), head = el('div', 'ch'); head.append(mark(g, side, 'big'), el('b', null, g.sides[side].name)); wrap.append(head);
    if (!list) { wrap.append(el('p', 'note', 'Shows once the stat crew sets the starting five.')); return wrap; }
    const tbl = el('table', 'ct'), hr = el('tr'); hr.append(...['Player', 'PTS', 'FG', 'REB', 'AST', 'PF'].map(c => el('th', null, c))); tbl.append(hr);
    for (const p of list) {
      const tr = el('tr'), nm = el('td'); nm.append(el('b', null, shortName(p)), el('small', null, p.num ? '#' + p.num : ''));
      tr.append(nm, el('td', 'pts', 2 * p.m2 + 3 * p.m3 + p.mft), el('td', null, (p.m2 + p.m3) + '-' + (p.m2 + p.m3 + p.x2 + p.x3)), el('td', null, p.oreb + p.dreb), el('td', null, p.ast), el('td', null, p.pf));
      tbl.append(tr);
    }
    wrap.append(tbl); return wrap;
  };
  // Game leaders: each team's best in points, rebounds and assists, with a stat line (no photos: a number badge)
  const leaders = (g, bars, sportCats) => {
    const box = el('div', 'gl'), head = el('div', 'glh');
    const tag = side => { const d = el('div', 'gls ' + side); d.append(mark(g, side, 'big'), el('b', null, abbr(g.sides[side].name))); return d; };
    head.append(tag('away'), tag('home')); box.append(head);
    const cats = sportCats || [
      ['Points', p => 2 * p.m2 + 3 * p.m3 + p.mft, p => `${p.m2 + p.m3}/${p.m2 + p.m3 + p.x2 + p.x3} FG, ${p.mft}/${p.mft + p.xft} FT`],
      ['Rebounds', p => p.oreb + p.dreb, p => `${p.dreb} DREB, ${p.oreb} OREB`],
      ['Assists', p => p.ast, p => `${p.to} TO` + (p.sec != null ? `, ${Math.round(p.sec / 60)} MIN` : '')]];
    for (const [label, val, line] of cats) {
      const row = el('div', 'glr');
      const cell = side => {
        const t = g.sides[side], best = [...t.players].sort((a, b) => val(b) - val(a))[0], d = el('div', 'glc ' + side);
        if (!best || !val(best)) { d.append(el('div', 'glv', '–')); return d; }
        const badge = el('span', 'badge', best.num ? '#' + best.num : abbr(t.name)); badge.style.setProperty('--tc', bars[side]);
        const v = el('div', 'glv'); v.append(badge, el('b', null, val(best)));
        const nm = el('div', 'gln'); nm.append(el('b', null, shortName(best)), el('small', null, best.num ? ' #' + best.num : ''));
        d.append(v, nm, el('div', 'gll', line(best)));
        return d;
      };
      row.append(cell('away'), el('div', 'glk', label), cell('home'));
      box.append(row);
    }
    return box;
  };

  // The charts: win probability (one line, the leader's side of the middle) and game flow (each team's score)
  const SVGNS = 'http://www.w3.org/2000/svg';
  const sv = (tag, attrs) => { const n = document.createElementNS(SVGNS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); return n; };
  const chartFrame = (F, W, Hh, yTicks) => {
    const svg = sv('svg', { viewBox: `0 0 ${W + 44} ${Hh + 26}`, class: 'chart', role: 'img' });
    const X = t => W * Math.min(1, t / F.endT), g = sv('g', {});
    // Quarter lines and labels (or the sets, innings or quarters winFlow gives)
    if (F.marks) F.marks.forEach(([from, to, label], i) => {
      for (const t of i === F.marks.length - 1 ? [from, to] : [from]) g.append(sv('line', { x1: X(t), x2: X(t), y1: 0, y2: Hh, class: 'grid' }));
      const lb = sv('text', { x: (X(from) + X(to)) / 2, y: Hh + 18, class: 'xl' }); lb.textContent = label; g.append(lb);
    });
    const qs = Math.max(4, F.curPer + 1);
    for (let i = 0; !F.marks && i <= qs; i++) {
      const t = i === 0 ? 0 : F.clock.end(LEAD_PERIODS[i - 1]); if (t == null || t > F.endT + 1) continue;
      g.append(sv('line', { x1: X(t), x2: X(t), y1: 0, y2: Hh, class: 'grid' }));
      if (i < qs) { const t2 = F.clock.end(LEAD_PERIODS[i]); if (t2 != null) { const lb = sv('text', { x: (X(t) + X(Math.min(t2, F.endT))) / 2, y: Hh + 18, class: 'xl' }); lb.textContent = PERIOD_ORD[LEAD_PERIODS[i]]; g.append(lb); } }
    }
    for (const [y, label] of yTicks) {
      g.append(sv('line', { x1: 0, x2: W, y1: y, y2: y, class: 'grid' }));
      const tx = sv('text', { x: W + 8, y: y + 5, class: 'yl' }); tx.textContent = label; g.append(tx);
    }
    svg.append(g);
    return { svg, X };
  };
  const winChart = (g, F, bars) => {
    const W = 560, Hh = 220, { svg, X } = chartFrame(F, W, Hh, [[0, '100'], [Hh / 4, ''], [Hh / 2, '50'], [3 * Hh / 4, ''], [Hh, '100']]);
    // Away at the top, home at the bottom: the line sits toward whoever's ahead.
    const Y = p => Hh * p;
    const pts = F.series.map(s => [X(s.t), Y(s.p)]);
    const d = 'M' + pts[0][0] + ',' + pts[0][1] + pts.slice(1).map(([x, y]) => `H${x.toFixed(1)}V${y.toFixed(1)}`).join('');
    const last = pts[pts.length - 1];
    svg.append(sv('path', { d: d + `H${last[0]}V${Hh / 2}H0Z`, class: 'area' }), sv('path', { d, class: 'line', stroke: '#fff' }));
    const pct = {}, wrap = el('div', 'wpc'), row = side => {
      const r = el('div', 'wpr'), k = el('i', 'key'); k.style.background = bars[side];
      const nm = el('span', 'wpn'); nm.append(mark(g, side, 'big'), el('span', null, abbr(g.sides[side].name)), k);
      pct[side] = el('b'); r.append(nm, pct[side]); return r;
    };
    // The percentages: at the picked moment, or now
    const setPct = s => { const p = s ? s.p : F.pNow; pct.home.textContent = (100 * p).toFixed(1) + '%'; pct.away.textContent = (100 * (1 - p)).toFixed(1) + '%'; };
    wrap.append(row('away'), svg, row('home'), scrub(g, F, svg, X, Hh, s => [[Y(s.p), '#fff']], 'score', setPct));
    return wrap;
  };
  const flowChart = (g, F, bars) => {
    const top = Math.max(25, Math.ceil(Math.max(g.sides.home.score, g.sides.away.score, 1) / 25) * 25), W = 560, Hh = 220;
    const ticks = []; for (let v = 0; v <= top; v += 25) ticks.push([Hh - Hh * v / top, String(v)]);
    const { svg, X } = chartFrame(F, W, Hh, ticks), Y = v => Hh - Hh * v / top;
    for (const side of ['away', 'home']) {
      const d = 'M0,' + Hh + F.series.slice(1).map(s => `H${X(s.t).toFixed(1)}V${Y(s[side === 'home' ? 'h' : 'a']).toFixed(1)}`).join('');
      svg.append(sv('path', { d, class: 'line' + (side === 'away' ? ' dash' : ''), stroke: bars[side] }));
    }
    const wrap = el('div', 'gfc'), head = el('div', 'gfh'), score = {};
    const team = side => { const d = el('div', 'gft ' + side), k = el('i', 'key' + (side === 'away' ? ' dash' : '')); k.style.color = bars[side];
      const t = el('div'); score[side] = el('b', null, g.sides[side].score); t.append(score[side]); const n = el('small'); n.append(...(side === 'away' ? [k, ' ' + abbr(g.sides[side].name)] : [abbr(g.sides[side].name) + ' ', k])); t.append(n);
      d.append(...(side === 'away' ? [mark(g, side, 'big'), t] : [t, mark(g, side, 'big')])); return d; };
    const mid = el('div', 'gfm'); mid.append(el('b', null, F.changes), el('small', null, F.changes === 1 ? 'Lead change' : 'Lead changes'));
    head.append(team('away'), mid, team('home'));
    // The scores: at the picked moment, or now
    const setScore = s => { score.away.textContent = s ? s.a : g.sides.away.score; score.home.textContent = s ? s.h : g.sides.home.score; };
    wrap.append(head, svg, scrub(g, F, svg, X, Hh, s => [[Y(s.a), bars.away], [Y(s.h), bars.home]], 'win', setScore));
    return wrap;
  };
  // Tap, drag or hover on a chart: a line and dots at the nearest basket, that play in the card below it (the score then
  // on the win probability chart; the win chance then on game flow), and the numbers above the chart as they were then
  // (onPick). Moving off the chart or lifting a finger goes back to now: the numbers as they are, the latest basket.
  const scrub = (g, F, svg, X, Hh, dotsFor, side, onPick) => {
    const pts = F.series.filter(s => s.id), card = el('div', 'pcard');
    onPick(null);
    if (!pts.length) { card.append(el('p', 'note', 'No baskets yet.')); return card; }
    const items = F.say ? null : new Map(playList(g).map(it => [it.e.id, it]));
    const over = sv('g', { class: 'scrub' }), vline = sv('line', { y1: 0, y2: Hh, class: 'vline' }); over.append(vline); svg.append(over);
    let dots = [];
    const show = s => {
      F.pick.id = s.id;
      const x = X(s.t); vline.setAttribute('x1', x); vline.setAttribute('x2', x);
      dots.forEach(d => d.remove());
      dots = dotsFor(s).map(([y, c]) => { const d = sv('circle', { cx: x, cy: y, r: 6, class: 'dot', fill: c }); over.append(d); return d; });
      const left = el('div', 'pcl'), right = el('div', 'pcr');
      if (F.say) { const w = F.say(s.id); left.append(el('b', null, w.title), el('div', 'pw', w.when), el('div', 'pd', w.desc)); }
      else {
        const it = items.get(s.id) || { e: (g.events || []).find(e => e.id === s.id) }, e = it.e; if (!e) return;
        left.append(el('b', null, playTitle(e, it)), el('div', 'pw', [e.min, PERIOD_ORD[e.period] || e.period].filter(Boolean).join(' - ')), el('div', 'pd', describe(g, it)));
      }
      if (side === 'score') for (const sd of ['away', 'home']) { const c = el('div', 'pcs'); c.append(el('b', null, sd === 'home' ? s.h : s.a), el('small', null, abbr(g.sides[sd].name))); right.append(c); }
      else { const home = s.p >= .5, c = el('div', 'pcs'); c.append(el('b', null, abbr(g.sides[home ? 'home' : 'away'].name) + ' ' + (100 * (home ? s.p : 1 - s.p)).toFixed(1) + '%'), el('small', null, 'Win %')); right.append(c); }
      card.replaceChildren(left, right);
    };
    const nearest = ev => {
      const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal, x = (ev.clientX - r.left) / r.width * vb.width;
      return pts.reduce((b, s) => Math.abs(X(s.t) - x) < Math.abs(X(b.t) - x) ? s : b, pts[0]);
    };
    const pick = ev => { const s = nearest(ev); show(s); onPick(s); };
    const now = () => { F.pick.id = null; show(pts[pts.length - 1]); F.pick.id = null; onPick(null); };
    svg.addEventListener('pointermove', pick);
    svg.addEventListener('pointerdown', pick);
    for (const t of ['pointerleave', 'pointercancel']) svg.addEventListener(t, now);
    svg.addEventListener('pointerup', ev => { if (ev.pointerType !== 'mouse') now(); });
    // A pick still under the mouse survives the game updating; otherwise the latest basket
    const kept = pts.find(s => s.id === F.pick.id);
    if (kept) { show(kept); onPick(kept); } else now();
    return card;
  };

  // Team stats the Gamecast way: shooting as each team's own bar from the outside in (the middle is 100%); counts as
  // one bar split by share.
  const STAT_ROWS = t => [
    ['Field Goal %', t.m2 + t.m3, t.m2 + t.m3 + t.x2 + t.x3, 'pct'], ['Three Point %', t.m3, t.m3 + t.x3, 'pct'], ['Free Throw %', t.mft, t.mft + t.xft, 'pct'],
    ['Rebounds', t.oreb + t.dreb], ['Assists', t.ast], ['Steals', t.stl], ['Blocks', t.blk], ['Turnovers', t.to], ['Fouls', t.pf],
    ['Largest Lead', t.lead], ['Percent Led', t.ledPct == null ? null : Math.round(100 * t.ledPct), null, 'share']];
  const statBars = (g, bars, only) => {
    const box = el('div', 'tsb'), head = el('div', 'tsh'), A = STAT_ROWS(g.sides.away.tot), H = STAT_ROWS(g.sides.home.tot);
    box.style.setProperty('--paper-away', paperAway(g));
    const key = side => { const d = el('div', 'tsk ' + side), k = el('i'); k.style.background = barInk(bars, side);
      d.append(...(side === 'away' ? [mark(g, side, 'big'), k, el('span', null, abbr(g.sides[side].name))] : [el('span', null, abbr(g.sides[side].name)), k, mark(g, side, 'big')])); return d; };
    head.append(key('away'), key('home')); box.append(head);
    A.forEach(([label, av, aa, kind], i) => {
      if (only && !only.includes(label)) return;
      const [, hv, ha] = H[i], r = el('div', 'tsr'), top = el('div', 'tst');
      const num = (v, a, side) => {
        const d = el('div', 'tsv ' + side);
        if (kind === 'pct') { const big = el('b', null, a ? Math.round(100 * v / a) + '%' : '–'), sm = el('small', null, `(${v}-${a})`); d.append(...(side === 'away' ? [big, ' ', sm] : [sm, ' ', big])); }
        else d.append(el('b', null, v == null ? '–' : v + (kind === 'share' ? '%' : '')));
        return d;
      };
      top.append(num(av, aa, 'away'), el('div', 'tsl', label), num(hv, ha, 'home'));
      const bar = el('div', 'tbar' + (kind === 'pct' ? ' two' : ''));
      if (kind === 'pct') {
        // Two tracks, each from its team's edge toward the middle: a full track is 100%
        for (const [side, v, a] of [['away', av, aa], ['home', hv, ha]]) {
          const tr = el('span', 'trk ' + side), f = el('i'); f.style.cssText = `width:${a ? 100 * v / a : 0}%;background:${barInk(bars, side)}`; tr.append(f); bar.append(tr);
        }
      } else {
        const x = +av || 0, y = +hv || 0, tot = x + y, l = el('i'), rr = el('i');
        l.style.cssText = `width:${tot ? 100 * x / tot : 50}%;background:${barInk(bars, 'away')}`; rr.style.background = bars.home;
        if (!tot) bar.classList.add('none'); else if (x && y) bar.classList.add('split'); // the dividing line only when both have some
        bar.append(l, rr);
      }
      r.append(top, bar); box.append(r);
    });
    return box;
  };
  // Team Stats tab: every number, side by side
  const statTable = g => {
    const tbl = el('table', 'tst2'), hr = el('tr'), A = g.sides.away.tot, H = g.sides.home.tot;
    const hd = side => { const th = el('th'); th.append(mark(g, side)); return th; };
    hr.append(el('th'), hd('away'), hd('home')); tbl.append(hr);
    const P = (m, a) => a ? String(Math.round(100 * m / a)) : '–';
    const rows = [
      ['FG', t => `${t.m2 + t.m3}-${t.m2 + t.m3 + t.x2 + t.x3}`], ['Field Goal %', t => P(t.m2 + t.m3, t.m2 + t.m3 + t.x2 + t.x3)],
      ['3PT', t => `${t.m3}-${t.m3 + t.x3}`], ['Three Point %', t => P(t.m3, t.m3 + t.x3)], ['FT', t => `${t.mft}-${t.mft + t.xft}`], ['Free Throw %', t => P(t.mft, t.mft + t.xft)],
      ['Rebounds', t => t.oreb + t.dreb], ['Offensive Rebounds', t => t.oreb, 1], ['Defensive Rebounds', t => t.dreb, 1], ['Assists', t => t.ast], ['Steals', t => t.stl],
      ['Blocks', t => t.blk], ['Turnovers', t => t.to], ['Fouls', t => t.pf], ['Largest Lead', t => t.lead], ['Percent Led', t => t.ledPct == null ? '–' : Math.round(100 * t.ledPct)]];
    for (const [label, f, sub] of rows) { const tr = el('tr', sub ? 'sub' : null); tr.append(el('td', null, label), el('td', null, f(A)), el('td', null, f(H))); tbl.append(tr); }
    return tbl;
  };
  // Game information from the schedule
  const ICON = {
    cal: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="5" width="18" height="16" rx="1.5"/><path d="M3 10h18M8 3v4M16 3v4"/><path d="M7 14h2M11 14h2M15 14h2M7 17.5h2M11 17.5h2"/></svg>',
    pin: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>' };
  const gameInfo = g => {
    const i = g.info; if (!i) return null;
    const box = el('div', 'gi'), line = (icon, ...kids) => { const r = el('div', 'gir'), ic = el('span', 'gii'); ic.innerHTML = ICON[icon]; const t = el('div'); t.append(...kids); r.append(ic, t); return r; };
    const d = new Date(i.start);
    box.append(line('cal', el('b', null, d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) + ', ' + d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }))));
    if (i.location) box.append(line('pin', el('b', null, i.location), el('small', null, (i.homeAway === 'away' ? 'FBCA at ' : 'FBCA vs ') + i.opponent)));
    if (i.notes) box.append(line('cal', el('small', null, i.notes)));
    return box;
  };

  const TABS = [['gamecast', 'Gamecast'], ['box', 'Box Score'], ['pbp', 'Play-by-Play'], ['team', 'Team Stats']];
  const renderTabs = (root, g) => {
    const F = flow(g), bars = barsOf(g), plays = playList(g), newest = [...plays].reverse();
    F.pick = root._pick = root._pick || { id: null };
    const want = (location.hash || '').slice(1), tab = root._tab || (TABS.some(t => t[0] === want) ? want : 'gamecast');
    root._tab = tab;
    const top = boardCard(g, false), bar = el('nav', 'tabs');
    const panes = {};
    const go = name => {
      root._tab = name;
      bar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.t === name));
      for (const [k, p] of Object.entries(panes)) p.hidden = k !== name;
      try { history.replaceState(null, '', '#' + name); } catch (e) { /* file: pages */ }
    };
    for (const [k, label] of TABS) { const b = el('button', k === tab ? 'on' : null, label); b.type = 'button'; b.dataset.t = k; b.onclick = () => { go(k); window.scrollTo({ top: Math.min(window.scrollY, root.offsetTop), behavior: 'smooth' }); }; bar.append(b); }
    top.append(bar);

    // Gamecast
    const gc = el('div', 'pane');
    if (plays.length) {
      const list = el('div', 'plays'); newest.slice(0, 5).forEach(it => list.append(playItem(g, F, bars, it)));
      gc.append(section('Recent Plays', list, moreLink('Full Play-by-Play', () => go('pbp'))));
    } else gc.append(section('Recent Plays', el('p', 'note', 'No plays recorded yet.')));
    gc.append(section('Scoring', quarterTable(g, F)));
    const court = el('div'); court.append(courtTable(g, 'away', F.floor.away), courtTable(g, 'home', F.floor.home));
    gc.append(section('On the Court', court, moreLink('Full Box Score', () => go('box'))));
    gc.append(section('Game Leaders', leaders(g, bars), moreLink('Full Box Score', () => go('box'))));
    const which = root._chart || 'wp', seg = el('div', 'seg'), chartBox = el('div');
    const drawChart = k => { root._chart = k; seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.c === k)); chartBox.replaceChildren(k === 'wp' ? winChart(g, F, bars) : flowChart(g, F, bars)); };
    for (const [k, label] of [['wp', 'Win Probability'], ['flow', 'Game Flow']]) { const b = el('button', null, label); b.type = 'button'; b.dataset.c = k; b.onclick = () => drawChart(k); seg.append(b); }
    drawChart(which);
    gc.append(section('Probabilities & Game Flow', seg, chartBox, el('p', 'fine', 'According to EOTA Analytics')));
    gc.append(section('Team Stats', statBars(g, bars, ['Field Goal %', 'Three Point %', 'Free Throw %', 'Turnovers', 'Rebounds', 'Percent Led', 'Largest Lead']), moreLink('Full Team Stats', () => go('team'))));
    const info = gameInfo(g); if (info) gc.append(section('Game Information', info));
    panes.gamecast = gc;

    // Box Score
    const bx = el('div', 'pane print'); bx.append(playerTables(g)); panes.box = bx;

    // Play-by-Play: every play, newest first, under its quarter
    const pb = el('div', 'pane');
    if (plays.length) pb.append(pbpCard(g, plays, it => playItem(g, F, bars, it)));
    else pb.append(el('p', 'note', 'No plays recorded yet.'));
    panes.pbp = pb;

    // Team Stats
    const ts = el('div', 'pane print');
    ts.append(section('Team Stats', statBars(g, bars)), section('By the Numbers', statTable(g)));
    panes.team = ts;

    for (const [k, p] of Object.entries(panes)) p.hidden = k !== tab;
    root.replaceChildren(top, ...Object.values(panes));
    root._fitW = 0; tickBox(root, g);
    if (document.fonts) document.fonts.ready.then(() => fitNames(root));
    root.querySelectorAll('.board .tlogo').forEach(img => { if (!img.complete) img.addEventListener('load', () => fitNames(root), { once: true }); });
  };

  // renderBox(root, game, { head, collapseTeamStats, tabs }): draws the whole box score into root (a .ebx element).
  //   head: a title row with the LIVE tag and a link to fbca.tv/boxscore (the home page).
  //   collapseTeamStats: team stats behind a toggle (closed at first; stays as the viewer left it).
  //   tabs: basketball on fbca.tv/boxscore: Gamecast, Box Score, Play-by-Play and Team Stats tabs.
  const renderBox = (root, g, { head = false, collapseTeamStats = false, tabs = false } = {}) => {
    if (tabs && g.sport === 'basketball') return renderTabs(root, g);
    root.classList.toggle('fball', !!g.fb);
    const parts = [boardCard(g, head)];
    // Latest play (it flashes when a new one arrives)
    const lp = latestText(g);
    if (lp) {
      const play = el('div', 'card play' + (lp.big ? ' big' : '')), txt = el('div', 'txt');
      txt.append(el('small', null, [lp.when, lp.team].filter(Boolean).join(' · ')));
      const line = el('span'); line.append(el('b', null, lp.who), ' · ', el('span', g.fb ? 'say' : 'verb', lp.what)); txt.append(line);
      play.append(el('span', 'ptag', 'Latest'), txt);
      if (root._lastPlay && g.latest.id !== root._lastPlay) play.classList.add('flash');
      root._lastPlay = g.latest.id;
      parts.push(play);
    } else parts.push(el('p', 'note', 'No plays recorded yet.'));
    if (BALL(g.sport)) {
      const mu = g.status !== 'final' && ballMatchupCard(g); if (mu) parts.push(mu);
      const s = el('section'); s.append(el('h2', 'h', 'Line score'), ballLineCard(g)); parts.push(s);
    }
    if (VB(g.sport)) { const s = el('section'); s.append(el('h2', 'h', 'Sets'), vbLineCard(g)); parts.push(s); }
    if (FBALL(g.sport)) {
      const dr = fbDriveCard(g); if (dr) parts.push(dr);
      const s = el('section'); s.append(el('h2', 'h', 'Score by quarter'), fbLineCard(g)); parts.push(s);
      // The scoring summary: behind a toggle where team stats are (the home page)
      const sum = fbScoringCard(g);
      if (sum && collapseTeamStats) {
        const d = el('details', 'sect'), prev = root.querySelector('details.sect[data-k=scoring]'); d.dataset.k = 'scoring'; d.open = prev ? prev.open : false;
        d.append(el('summary', null, 'Scoring summary'), sum); parts.push(d);
      } else if (sum) { const x = el('section'); x.append(el('h2', 'h', 'Scoring summary'), sum); parts.push(x); }
    }
    // Each team's chance of winning (fbca.tv/boxscore; basketball's is in its Gamecast tab, and soccer has none)
    const wf = !head && winFlow(g);
    if (wf) {
      wf.pick = root._pick = root._pick || { id: null };
      const s = section('Win Probability', winChart(g, wf, barsOf(g)), el('p', 'fine', 'According to EOTA Analytics')); s.classList.add('wpsec'); parts.push(s);
    }
    // Team stats. Away's numbers on the left, home's (FBCA) on the right, like the scoreboard above.
    const cmp = cmpCard(g);
    if (collapseTeamStats) {
      const d = el('details', 'sect'), sum = el('summary', null, 'Team stats');
      const prev = root.querySelector('details.sect:not([data-k])'); d.open = prev ? prev.open : false;
      d.append(sum, cmp); parts.push(d);
    } else { const s = el('section'); s.append(el('h2', 'h', 'Team stats'), cmp); parts.push(s); }
    if (g.fb && !head && g.fb.plays.some(p => p.e.type === 'play')) { const s = el('section'), c = el('div', 'card gc'); c.append(leaders(g, barsOf(g), FB_LEADERS)); s.append(el('h2', 'h', 'Game leaders'), c); parts.push(s); }
    const players = el('section'); players.append(el('h2', 'h', 'Players'), BALL(g.sport) ? ballTables(g) : g.fb ? fbTables(g) : playerTables(g));
    parts.push(players);
    const drives = g.fb && !head && fbDrivesCard(g); if (drives) { const s = el('section'); s.append(el('h2', 'h', 'Drives'), drives); parts.push(s); }
    // Soccer on fbca.tv/boxscore (not the home page's compact box score): every play, newest first
    const pbp = !head && (g.sport === 'soccer' ? soccerPlayCard(g) : BALL(g.sport) ? ballPlayCard(g) : VB(g.sport) ? vbPlayCard(g) : g.fb ? fbPlayCard(g) : null);
    if (pbp) { const s = el('section'); s.append(el('h2', 'h', 'Play-by-play'), pbp); parts.push(s); }
    // The date, time and venue from the schedule (fbca.tv/boxscore; not the home page's compact box score)
    const info = !head && gameInfo(g); if (info) parts.push(section('Game Information', info));
    root.replaceChildren(...parts);
    root._fitW = 0; tickBox(root, g);
    if (document.fonts) document.fonts.ready.then(() => fitNames(root));
    // A logo takes its width when it loads, so the names are checked again then.
    root.querySelectorAll('.board .tlogo').forEach(img => { if (!img.complete) img.addEventListener('load', () => fitNames(root), { once: true }); });
  };
  // A scoreboard team name that doesn't fit beside its logo moves below it (the name gets the slab's whole width);
  // still too long, it goes to two lines (smaller), then four. Checked again as fonts load or the screen resizes,
  // so a name that fits again goes back beside its logo on one line.
  const fitNames = root => {
    for (const tm of root.querySelectorAll('.board .tm')) {
      const s = tm.querySelector('span'); if (!s) continue;
      tm.classList.remove('long', 'longer', 'stack');
      // The name or the record under it too wide for the slab (the name block, .tn, holds both)
      const tn = tm.querySelector('.tn'), rec = tm.querySelector('.rec');
      const over = () => [s, rec, tn].some(e => e && e.scrollWidth > e.clientWidth + 1);
      if (over() && tm.querySelector('.tlogo')) tm.classList.add('stack');
      if (over()) tm.classList.add('long');
      if (tm.classList.contains('long') && s.scrollHeight > s.clientHeight + 1) tm.classList.add('longer');
    }
  };
  // tickBox: the parts that change with time (clock, status tag), every half second or so.
  const tickBox = (root, g) => {
    if (root._fitW !== root.clientWidth) { root._fitW = root.clientWidth; fitNames(root); }
    const tag = root.querySelector('.tag');
    if (tag) { tag.classList.toggle('on', isLive(g) && g.status !== 'half'); tag.textContent = statusTag(g); }
    // At halftime and after the final, the middle of the scoreboard says so instead of a clock.
    const clk = root.querySelector('.board .clk'), per = root.querySelector('.board .per');
    const done = g.status === 'final' ? 'Final' : g.status === 'half' ? 'Half' : g.pregame ? 'Pregame' : '';
    if (clk) { const t = done || clockText(g); clk.textContent = t || '–'; clk.hidden = !t; }
    if (per) per.hidden = !!done && !(g.fb && g.status === 'final' && per.textContent); // (which overtime a football game ended in)
    const dmd = root.querySelector('.board .dmd'); if (dmd) dmd.hidden = g.status === 'final' || !!g.pregame;
    // Timeouts go away when the scorebug stops sharing or the game ends, without waiting for the next play.
    const showTos = !!timeoutsLeft(g);
    root.querySelectorAll('.board .tos').forEach(d => { d.hidden = !showTos; });
  };

  // LIVE: the scheduled game, in its live window, started ("Start the game" or a play), and not marked final.
  const isLive = g => !!g && g.scheduled && g.status !== 'final' && !g.pregame;
  // The tag beside the box score: LIVE, PREGAME, HALFTIME, FINAL, or LAST GAME (a game outside its scheduled window).
  const statusTag = g => !g ? '' : g.status === 'final' ? 'Final' : g.pregame && g.scheduled ? 'Pregame' : g.status === 'half' && g.scheduled ? 'Halftime' : g.scheduled ? 'Live' : 'Last game';
  // ---------- A game as a spreadsheet (CSV), for the Download buttons ----------
  // Used by fbca.tv/boxscore and the stat keeper pages (graphics/*-stats.html). Made and attempted shots get their own
  // columns, and each play's time is written with its period ("2Q 3:42"): Excel would open "2-5" as a date and
  // "3:42" as a time of day.
  const CSV_COLS = {
    basketball: [['PTS', p => 2 * p.m2 + 3 * p.m3 + p.mft], ['FGM', p => p.m2 + p.m3], ['FGA', p => p.m2 + p.m3 + p.x2 + p.x3], ['3PM', p => p.m3],
                 ['3PA', p => p.m3 + p.x3], ['FTM', p => p.mft], ['FTA', p => p.mft + p.xft], ['OREB', p => p.oreb], ['DREB', p => p.dreb],
                 ['REB', p => p.oreb + p.dreb], ['AST', p => p.ast], ['STL', p => p.stl], ['BLK', p => p.blk], ['TO', p => p.to], ['PF', p => p.pf]],
    soccer: [['G', p => p.goal], ['A', p => p.ast], ['SH', p => p.goal + p.sog + p.shot], ['SOG', p => p.goal + p.sog], ['SV', p => p.save],
             ['YC', p => p.yc], ['RC', p => p.rc]]
  };
  const gameDate = g => new Date((g.meta && g.meta.startedAt) || Date.now());
  // One CSV cell: quoted when it has a quote, comma or line break. A name that starts with = + - @ (or a tab) gets a ' in
  // front, so Excel shows it as text instead of running it as a formula; numbers like -3 stay numbers.
  const csvCell = v => {
    let t = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(t) && !/^[-+]?\d+(\.\d+)?%?$/.test(t)) t = "'" + t;
    return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  };
  const ballCsv = g => {
    const BB = window.EotaBaseball, H = g.sides.home, A = g.sides.away, S = g.ball, rows = [];
    const date = gameDate(g).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    rows.push([SPORT_NAME[g.sport] + ' box score', date], [A.name, A.score], [H.name, H.score], []);
    const n = Math.max(g.meta.innings || 7, S.line.away.length, S.line.home.length);
    rows.push(['Line score', ...Array.from({ length: n }, (_, i) => 'Inning ' + (i + 1)), 'R', 'H', 'E', 'LOB']);
    for (const side of ['away', 'home']) { const t = g.sides[side]; rows.push([t.name, ...Array.from({ length: n }, (_, i) => S.line[side][i] != null ? S.line[side][i] : ''), t.tot.R, t.tot.H, t.tot.E, t.tot.LOB]); }
    rows.push([], ['Team', '#', 'Batter', 'Pos', ...BAT_COLS.map(c => c[0])]);
    for (const side of ['away', 'home']) {
      const t = g.sides[side];
      for (const b of ballBatters(g, side)) rows.push([t.name, b.p.num, b.p.name, b.pos, ...BAT_COLS.map(c => c[1](b.line))]);
      rows.push([t.name, '', 'Team total', '', ...BAT_COLS.map(c => c[1](t.tot))]);
    }
    rows.push([], ['Team', '#', 'Pitcher', 'Decision', ...PIT_COLS.map(c => c[0])]);
    for (const side of ['away', 'home']) for (const x of ballPitchers(g, side)) rows.push([g.sides[side].name, x.p.num, x.p.name, x.dec, ...PIT_COLS.map(c => c[1](x.line))]);
    rows.push([], ['Play-by-play'], ['Inning', 'Team', 'Player', 'Play', 'Runs', 'RBI', 'Score after']);
    for (const e of g.events || []) {
      if (!BALL_PLAYS.includes(e.type) || !g.sides[e.side]) continue;
      const w = ballWords(g, e), sc = w.d.sit && w.d.sit.score;
      rows.push([halfName(e.period), g.sides[e.side].name, e.player === 'team' ? 'Team' : playerName(g, e.side, e.player), w.title, w.runs || '', w.rbi || '', sc ? A.name + ' ' + sc.away + ', ' + H.name + ' ' + sc.home : '']);
    }
    const q = csvCell;
    return '\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
  };
  const vbCsv = g => {
    const V = window.EotaVolleyball, H = g.sides.home, A = g.sides.away, t = g.vb.sit, S = SPORT.volleyball, rows = [];
    const date = gameDate(g).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    rows.push(['Volleyball box score', date], [A.name, A.score + ' sets'], [H.name, H.score + ' sets'], []);
    const sets = [...t.hist, ...(t.live ? [t.sc] : [])];
    rows.push(['Sets', ...sets.map((_, i) => 'Set ' + (i + 1)), 'Sets won']);
    for (const side of ['away', 'home']) rows.push([g.sides[side].name, ...sets.map(x => x[side]), t.sets[side]]);
    rows.push([], ['Team stats', A.name, H.name]);
    const cA = S.cmp(A.tot);
    S.cmp(H.tot).forEach(([label, hv, , kind], i) => { const av = cA[i][1], f = v => kind === 'hit' ? V.hitPct(v) : v; rows.push([label, f(av), f(hv)]); });
    rows.push([], ['Team', '#', 'Player', ...S.cols]);
    for (const tm of [A, H]) {
      for (const p of tm.players) rows.push([tm.name, p.num, p.name, ...S.row(p)]);
      rows.push([tm.name, '', 'Team total', ...S.row(tm.tot)]);
    }
    rows.push([], ['Play-by-play'], ['Set', 'Score after', 'Team', 'Play', 'Details']);
    for (const e of g.events || []) {
      if (!VB_PLAYS.includes(e.type) || e.type === 'set' || !g.sides[e.side]) continue;
      const w = vbWords(g, e);
      rows.push([vbSetName(w.set || 1), e.type === 'pt' ? A.name + ' ' + w.score.split('-')[0] + ', ' + H.name + ' ' + w.score.split('-')[1] : '', g.sides[e.side].name, w.title, w.desc + (w.mark ? ' (' + w.mark + ')' : '')]);
    }
    const q = csvCell;
    return '\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
  };
  const fbCsv = g => {
    const H = g.sides.home, A = g.sides.away, F = window.EotaFootball, S = SPORT.football, L = fbLine(g), rows = [];
    const date = gameDate(g).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    const score = sc => A.name + ' ' + sc.away + ', ' + H.name + ' ' + sc.home, words = p => p.e.type === 'fix' ? 'The stat crew corrected the score' : fbDescribe(g, p);
    const when = p => F.qName(p.before.q) + (p.e.min ? ' ' + p.e.min : '');
    rows.push(['Football box score', date], [A.name, A.score], [H.name, H.score], []);
    rows.push(['Score by quarter', ...L.qs.map(fbQ), 'Total']);
    for (const side of ['away', 'home']) rows.push([g.sides[side].name, ...L.qs.map((q, i) => i > L.now ? '' : (L.pts[q] || {})[side] || 0), g.sides[side].score]);
    rows.push([], ['Scoring summary'], ['When', 'Team', 'Score', 'Details', 'Drive', 'Score after']);
    for (const p of fbList(g).filter(fbScored)) rows.push([when(p), g.sides[fbScored(p)].name, fbTitle(p), words(p), fbScoringDrive(g, { ...p, side: fbScored(p) }), score(p.after.sc)]);
    rows.push([], ['Team stats', A.name, H.name]);
    const cA = S.cmp(A.tot), f = ([, v, a, kind]) => kind === true ? v + ' of ' + a + ' (' + pct(v, a) + ')' : kind ? kind.csv != null ? kind.csv : kind.t + (kind.s ? ' (' + kind.s + ')' : '') : v;
    S.cmp(H.tot).forEach((row, i) => rows.push([row[0], f(cA[i]), f(row)]));
    for (const [name, test, cols] of FB_TABLES) {
      const own = cols.flatMap(c => c[2] || [c]), list = ['away', 'home'].flatMap(side => fbRows(g, side, test).map(p => [g.sides[side].name, p.num, p.name, ...own.map(c => c[1](p))]));
      if (list.length) rows.push([], [name], ['Team', '#', 'Player', ...own.map(c => c[0])], ...list);
    }
    const drives = fbDrives(g).reverse();
    if (drives.length) rows.push([], ['Drives'], ['Team', 'Quarter', 'Start', 'Plays', 'Yards', 'Result'], ...drives.map(d => [g.sides[d.side].name, F.qName(d.q), fbSpot(g, d.side, d.start), d.n, d.yds, d.how]));
    rows.push([], ['Play-by-play'], ['When', 'Team', 'Down', 'Play', 'Details', 'Score after']);
    for (const p of fbList(g)) rows.push([when(p), g.sides[fbSide(p)].name, fbDown(g, p), fbTitle(p), words(p), score(p.after.sc)]);
    const q = csvCell;
    return '﻿' + rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
  };
  const csv = g => {
    if (BALL(g.sport)) return ballCsv(g);
    if (VB(g.sport)) return vbCsv(g);
    if (FBALL(g.sport)) return fbCsv(g);
    const S = SPORT[g.sport], H = g.sides.home, A = g.sides.away, soccer = g.sport === 'soccer', rows = [];
    const date = gameDate(g).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    // Away first, then home (FBCA), as on the page.
    rows.push([(soccer ? 'Soccer' : 'Basketball') + ' box score', date], [A.name, A.score], [H.name, H.score]);
    // A penalty shootout: its kicks scored, apart from the score (they never count in it)
    if (g.shootout) rows.push(['Penalty shootout', A.name + ' ' + g.shootout.away, H.name + ' ' + g.shootout.home]);
    rows.push([]);
    // Team stats, as on the page
    rows.push(['Team stats', A.name, H.name]);
    const cA = S.cmp(A.tot);
    S.cmp(H.tot).forEach(([label, hv, ha, kind], i) => {
      const [, av, aa] = cA[i], f = (v, a) => kind === true ? v + ' of ' + a + ' (' + pct(v, a) + ')' : kind === 'share' ? (v == null ? '' : Math.round(100 * v) + '%') : v;
      rows.push([label, f(av, aa), f(hv, ha)]);
    });
    rows.push([]);
    // Every player (starters first when they were set), then each team's total
    const cols = CSV_COLS[g.sport], mins = !soccer;
    rows.push(['Team', '#', 'Player', ...(mins ? ['Starter', 'MIN'] : []), ...cols.map(c => c[0])]);
    for (const t of [A, H]) {
      const st = t.starters || [];
      const order = st.length ? [...st.map(id => t.players.find(p => p.id === id)).filter(Boolean), ...t.players.filter(p => !st.includes(p.id))] : t.players;
      for (const p of order) rows.push([t.name, p.num, p.name, ...(mins ? [st.includes(p.id) ? 'Yes' : '', p.sec == null ? '' : Math.round(p.sec / 60)] : []), ...cols.map(c => c[1](p))]);
      rows.push([t.name, '', 'Team total', ...(mins ? ['', ''] : []), ...cols.map(c => c[1](t.tot))]);
    }
    rows.push([], ['Play-by-play'], ['When', 'Team', 'Player', 'Play']);
    const WORDS = { ...(soccer ? S_PLAY : B_PLAY), in: 'checked in', out: 'checked out' };
    for (const e of g.events || []) {
      if (!g.sides[e.side]) continue;
      rows.push([(PER_SHORT[e.period] || e.period) + (e.min ? ' ' + playTime(g, e) : ''), g.sides[e.side].name,
                 e.player === 'team' ? 'Team' : playerName(g, e.side, e.player),
                 soccer && (soKick(e) || e.note === '2Y' || e.note === 'PK') ? soccerWords(e) : (WORDS[e.type] || e.type) + (e.note ? ' (' + e.note + ')' : '')]);
    }
    const q = csvCell;
    // The byte-order mark tells Excel the file is UTF-8 (names with accents, the dash).
    return '\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
  };
  // "2026-11-15 FBCA vs Visitors basketball box score.csv"
  const csvName = g => {
    const d = gameDate(g), ymd = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    return (ymd + ' ' + g.sides.home.name + ' vs ' + g.sides.away.name + ' ' + g.sport + ' box score').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim() + '.csv';
  };
  const downloadCsv = g => {
    const url = URL.createObjectURL(new Blob([csv(g)], { type: 'text/csv;charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: csvName(g) });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  // Past games, kept by the stat keeper when a new game starts (newest first), and one past game ready to draw.
  const pastGames = async () => {
    const lists = await Promise.all(GAMES.map(sport => fetch(API + '/archive?game=' + sport, { cache: 'no-store' })
      .then(r => r.ok ? r.json() : { games: [] }).then(d => (d.games || []).map(x => ({ ...x, sport }))).catch(() => [])));
    return lists.flat().sort((a, b) => (b.lastAt || b.savedAt) - (a.lastAt || a.savedAt));
  };
  const pastGame = async (sport, id) => {
    if (!GAMES.includes(sport)) return null;
    // A network error or an answer that isn't the game: null, so the page says the game isn't there
    let d;
    try {
      const r = await fetch(API + '/archive?game=' + sport + '&id=' + encodeURIComponent(id), { cache: 'no-store' });
      if (!r.ok) return null;
      d = await r.json();
    } catch (e) { return null; }
    if (!d || typeof d !== 'object') return null;
    const meta = { ...d.meta, status: 'final' }, games = await loadSchedule();
    const info = scheduleFor(games, sport, meta.startedAt || d.lastAt || d.savedAt);
    return { ...compute(sport, { meta, events: d.events || [] }), at: d.savedAt, scheduled: false, status: 'final', past: true, info };
  };
  window.EotaLive = { SPORT_NAME, watch, compute, csv, csvName, downloadCsv, pastGames, pastGame, gameDate, renderBox, tickBox, latestText, clockText, isLive, statusTag, playerName, PERIOD, PER_SHORT };
})();

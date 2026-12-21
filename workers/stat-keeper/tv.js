/*
  tv.js: the FBCA.TV Roku app's "Watch with stats" (GET /tv?game=…). Roku apps can't keep a WebSocket open, so the
  app asks every 10 seconds while its stats panel is up. Everything is worked out here and sent ready to draw (text,
  not raw plays), so BrightScript only places it on screen. The numbers are the same as fbca.tv/boxscore's: the same
  stat keys, columns and play words as boxscore/live.js, and baseball and softball use graphics/baseball.js, as the
  stat pages, scorebug and box score do. Volleyball uses graphics/volleyball.js the same way: its score is sets won,
  clock kind 'none' with per "Set 3" / "End of set 2" / "Final", line cols 1..n then 'S' (the set being played shows
  its points so far), and setScore (volleyball only) the points in the set being played.

  Shape (every field is plain text or numbers):
    { ok, sport, sportName, status: '' | 'half' | 'final', pregame (no Start yet and no plays: clock per 'Pregame', ball null), updated (ms),
      away/home: { name, abbr, color, score },
      clock: { kind: 'down' | 'up' | 'none', ms, run, per: '2nd' / '1st half' / 'Top 3rd', start, len } (the app ticks it),
      latest: { title, desc, when, side } | null,
      plays: [{ title, desc, when, side, score: '21-24' | '', big }]  newest first, up to 30,
      box: { away: table, home: table }  table: { title, cols, rows: [[name, …]], total: [...] , more?: table },
      team: [[label, away, home]],
      line: { cols: ['1', '2', …, 'R'(,'H','E')], away: [...], home: [...] } | null,
      ball: { half, outs, balls, strikes, bases: [bool, bool, bool], batter, pitcher } | null,
      bars: [[label, awayText, homeText, awayNum, homeNum]]  a few team stats, drawn as bars,
      leaders: [{ cat: 'Points', away: { num, name, val, unit, sub } | null, home: … }],
      court: { away: [{ name, line }], home: […] } | null   basketball: who's on the floor (from the starters and subs),
      win: { home, away (percent), pts: [[x, homePct]], len } | null   basketball: win probability, now and after
                 each basket (x = game minutes gone; len = the game's minutes so far, 32 plus any overtime),
      setScore: { away, home, serve: 'home' | 'away' | '' } | null   volleyball only: the set being played (between
                 sets, the last set's points; serve '' then), null pregame }
      away/home also carry logo: the team's logo (PNG from /logo) or '', and record: "12-3 · 4-1 District" or ''
    or { ok: false, none: true } when there's no game to show.
*/
import BB from '../../graphics/baseball.js';
import VB from '../../graphics/volleyball.js';

const B_KEYS = ['m2', 'x2', 'm3', 'x3', 'mft', 'xft', 'oreb', 'dreb', 'ast', 'stl', 'blk', 'to', 'pf'];
const S_KEYS = ['goal', 'ast', 'sog', 'shot', 'save', 'corner', 'foul', 'offside', 'yc', 'rc', 'og'];
const LOGO_URL = 'https://eota-stat-keeper.clee-625.workers.dev/logo';
const BALL = sport => sport === 'baseball' || sport === 'softball';
const SPORT_NAME = { basketball: 'Basketball', soccer: 'Soccer', baseball: 'Baseball', softball: 'Softball', volleyball: 'Volleyball' };
const zero = keys => Object.fromEntries(keys.map(k => [k, 0]));
const ORD = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');
const halfName = per => { const x = /^([TB])(\d+)$/.exec(per || ''); return x ? (x[1] === 'T' ? 'Top ' : 'Bot ') + ORD(+x[2]) : per || ''; };
const PER_ORD = { '1Q': '1st', '2Q': '2nd', '3Q': '3rd', '4Q': '4th', OT: 'OT', OT2: '2OT', OT3: '3OT', OT4: '4OT', '1H': '1st half', '2H': '2nd half', OT1: 'OT', SO: 'Shootout', };
// A soccer penalty shootout (period SO): each kick is a 'pkm' with note 'SO goal' or 'SO miss', never in the score (as in
// boxscore/live.js). Its tally: { home, away } kicks scored, or null with no shootout.
const soKick = e => e.type === 'pkm' && (e.note === 'SO goal' || e.note === 'SO miss');
const pksPer = so => 'PKs ' + so.away + '-' + so.home;
const shootout = evs => {
  const kicks = evs.filter(soKick); if (!kicks.length) return null;
  const out = { home: 0, away: 0 };
  for (const e of kicks) if (e.note === 'SO goal' && out[e.side] != null) out[e.side]++;
  return out;
};
const pct = (m, a) => a ? Math.round(100 * m / a) + '%' : '–';

// "FORT BEND CHRISTIAN ACADEMY" → "FBCA"; a short name stays as it is
const abbr = name => {
  const s = String(name || '').trim();
  if (s.length <= 5) return s.toUpperCase();
  const w = s.split(/\s+/).filter(x => !/^(the|of|and)$/i.test(x));
  return w.length > 1 ? w.map(x => x[0]).join('').slice(0, 4).toUpperCase() : s.slice(0, 4).toUpperCase();
};
const latestAt = st => {
  if (!st || !st.meta) return 0;
  const m = st.meta;
  return Math.max(m.startedAt || 0, m.liveAt || 0, ...(st.events || []).map(e => e.at || 0));
};
// Before "Start the game" and the first play: pregame (as fbca.tv's box score shows it). No clock, since the gym clock
// may be running a JV game before ours, and the scorebug's clock alone doesn't make a game recent (latestAt).
const isPregame = st => st.meta.status !== 'final' && !st.meta.liveAt && !(st.events || []).length;
const roster = (m, side) => (m.rosters && m.rosters[side]) || [];
const nameOnly = (m, side, id, teamName) => {
  if (id === 'team' || !id) return teamName;
  const p = roster(m, side).find(x => x.id === id);
  return p ? p.name || '#' + p.num : teamName;
};
const withNum = p => (p.num ? '#' + p.num + ' ' : '') + (p.name || '');
const shortName = p => { const w = String(p.name || '').trim().split(/\s+/); return (p.num ? p.num + ' ' : '') + (w.length > 1 ? w[0][0] + '. ' + w.slice(1).join(' ') : p.name || ''); };
const byNum = (a, b) => { const n = p => { const x = parseInt(p.num, 10); return Number.isNaN(x) ? 999 : x; }; return n(a) - n(b) || String(a.num).length - String(b.num).length; };

// ---------- Basketball and soccer ----------
const B_TITLE = { m2: '+2 Points', m3: '+3 Points', mft: '+1 Point', x2: 'Missed 2PT', x3: 'Missed 3PT', xft: 'Missed FT', oreb: 'Offensive Rebound',
  dreb: 'Defensive Rebound', ast: 'Assist', stl: 'Steal', blk: 'Block', to: 'Turnover', pf: 'Foul', timeout: 'Timeout', in: 'Substitution', out: 'Substitution' };
const B_DESC = { m2: 'makes a 2-pointer', m3: 'makes a 3-pointer', mft: 'makes a free throw', x2: 'misses a 2-pointer', x3: 'misses a 3-pointer',
  xft: 'misses a free throw', oreb: 'offensive rebound', dreb: 'defensive rebound', ast: 'assist', stl: 'steal', blk: 'block', to: 'turnover' };
const S_TITLE = { goal: 'Goal', ast: 'Assist', sog: 'Shot on Target', shot: 'Shot off Target', save: 'Save', corner: 'Corner Kick', foul: 'Foul',
  offside: 'Offside', yc: 'Yellow Card', rc: 'Red Card', og: 'Own Goal', throw: 'Throw-in', fk: 'Free Kick', goalkick: 'Goal Kick', hand: 'Handball', pkm: 'Missed Penalty Kick' };
const B_PTS = { m2: 2, m3: 3, mft: 1 };

const basketballPlays = (m, evs, names) => {
  const out = [], pf = {}, tf = {}, sc = { home: 0, away: 0 };
  const nm = (side, id) => nameOnly(m, side, id, names[side]);
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i], n = evs[i + 1];
    if (!names[e.side]) continue;
    let title = B_TITLE[e.type] || e.type, desc = '';
    if (B_PTS[e.type]) sc[e.side] += B_PTS[e.type];
    if (e.type === 'pf') {
      let outWhy = '';
      if (e.player && e.player !== 'team') {
        const k = e.side + ':' + e.player, was = (pf[k] || 0) >= 5 || (tf[k] || 0) >= 2;
        pf[k] = (pf[k] || 0) + 1; if (e.note === 'T') tf[k] = (tf[k] || 0) + 1;
        if (!was && (pf[k] >= 5 || tf[k] >= 2)) outWhy = tf[k] >= 2 ? 'ejected' : 'fouled';
      }
      title = outWhy ? (outWhy === 'ejected' ? 'Ejected' : 'Fouled Out') : e.note === 'T' ? 'Technical Foul' : 'Foul';
      desc = (e.note === 'T' ? 'Technical foul on ' : 'Foul on ') + nm(e.side, e.player) + (outWhy === 'ejected' ? ' (2nd technical)' : outWhy ? ' (5th foul)' : '');
    } else if (e.type === 'timeout') desc = names[e.side] + ' timeout' + (e.note ? ' (' + e.note + ')' : '');
    else if ((e.type === 'out' || e.type === 'in') && n && n.side === e.side && n.type === (e.type === 'out' ? 'in' : 'out')) {
      const inn = e.type === 'in' ? e : n, outp = e.type === 'out' ? e : n;
      desc = nm(e.side, inn.player) + ' in for ' + nm(e.side, outp.player); i++;
    } else if (e.type === 'in' || e.type === 'out') desc = nm(e.side, e.player) + (e.type === 'in' ? ' checks in' : ' checks out');
    else if ((e.type === 'm2' || e.type === 'm3') && n && n.type === 'ast' && n.side === e.side && Math.abs((n.at || 0) - (e.at || 0)) < 30000) {
      desc = nm(e.side, e.player) + ' ' + B_DESC[e.type] + ' (' + nm(e.side, n.player) + ' assists)'; i++;
    } else desc = nm(e.side, e.player) + ' ' + (B_DESC[e.type] || e.type);
    out.push({ title, desc, when: [e.min, PER_ORD[e.period] || e.period].filter(Boolean).join(' · '), side: e.side,
               score: B_PTS[e.type] ? sc.away + '-' + sc.home : '', big: e.type === 'm3' || /Ejected|Fouled/.test(title) });
  }
  return out;
};

const soccerPlays = (m, evs, names) => {
  const out = [], used = new Set(), sc = { home: 0, away: 0 }, so = { home: 0, away: 0 }, list = evs.filter(e => names[e.side] && S_TITLE[e.type]);
  const nm = (side, id) => nameOnly(m, side, id, names[side]);
  list.forEach((e, i) => {
    if (used.has(e.id)) return;
    const who = nm(e.side, e.player), team = names[e.side], mine = e.player && e.player !== 'team';
    let side = e.side, ast = null, desc;
    if (e.type === 'goal' && e.note !== 'PK') {
      const n = list.slice(i + 1).find(x => x.side === e.side);
      if (n && n.type === 'ast' && Math.abs((n.at || 0) - (e.at || 0)) < 60000) { ast = n; used.add(n.id); }
    }
    if (e.type === 'og') side = e.side === 'home' ? 'away' : 'home';
    const goal = e.type === 'goal' || e.type === 'og';
    if (goal) sc[side]++;
    switch (e.type) {
      case 'goal': desc = e.note === 'PK' ? who + ' scores from the penalty spot' : who + ' scores' + (ast ? ' (assist: ' + nm(e.side, ast.player) + ')' : ''); break;
      case 'og': desc = 'Own goal by ' + (mine ? who + ' (' + team + ')' : team); break;
      case 'ast': desc = 'Assist by ' + who; break;
      case 'sog': desc = 'Shot on target by ' + who; break;
      case 'shot': desc = 'Shot off target by ' + who; break;
      case 'save': desc = 'Save by ' + who; break;
      case 'corner': desc = mine ? 'Corner kick by ' + who : 'Corner kick for ' + team; break;
      case 'foul': desc = 'Foul on ' + who; break;
      case 'offside': desc = who + ' offside'; break;
      case 'yc': desc = 'Yellow card for ' + who; break;
      case 'rc': desc = (e.note === '2Y' ? 'Second yellow, red card for ' : 'Red card for ') + who; break;
      case 'throw': desc = 'Throw-in for ' + team; break;
      case 'fk': desc = 'Free kick for ' + team; break;
      case 'goalkick': desc = 'Goal kick for ' + team; break;
      case 'hand': desc = 'Handball on ' + who; break;
      case 'pkm':
        if (!soKick(e)) { desc = who + ' misses a penalty kick'; break; }
        if (e.note === 'SO goal' && so[e.side] != null) so[e.side]++;
        desc = who + (e.note === 'SO goal' ? ' scores' : ' misses') + ' in the shootout (PKs ' + so.away + '-' + so.home + ')'; break;
      default: desc = who;
    }
    const title = soKick(e) ? (e.note === 'SO goal' ? 'Shootout Kick Scored' : 'Shootout Kick Missed')
      : e.type === 'goal' && e.note === 'PK' ? 'Penalty Kick Goal' : e.type === 'rc' && e.note === '2Y' ? 'Second Yellow, Red Card' : S_TITLE[e.type];
    out.push({ title, desc,
               when: [e.min ? e.min + "'" : '', PER_ORD[e.period] || e.period].filter(Boolean).join(' · '), side,
               score: goal ? sc.away + '-' + sc.home : '', big: goal || e.type === 'rc' });
  });
  return out;
};

const courtGame = (sport, st, now) => {
  const m = st.meta, evs = st.events || [], keys = sport === 'soccer' ? S_KEYS : B_KEYS, sides = {};
  for (const side of ['home', 'away']) {
    const players = new Map(roster(m, side).map(p => [p.id, { ...p, ...zero(keys) }])), tot = zero(keys);
    for (const e of evs) {
      if (e.side !== side || !keys.includes(e.type)) continue;
      tot[e.type]++;
      const p = players.get(e.player); if (p) p[e.type]++;
    }
    sides[side] = { players: [...players.values()].sort(byNum), tot,
                    score: sport === 'soccer' ? tot.goal : 2 * tot.m2 + 3 * tot.m3 + tot.mft };
  }
  if (sport === 'soccer') { sides.home.score += sides.away.tot.og; sides.away.score += sides.home.tot.og; }
  const so = sport === 'soccer' ? shootout(evs) : null;
  const names = { home: (m.names && m.names.home) || 'FBCA', away: (m.names && m.names.away) || 'Opponent' };
  const plays = sport === 'soccer' ? soccerPlays(m, evs, names) : basketballPlays(m, evs, names);

  // Box score: basketball shows the columns a TV panel has room for; the full set is on fbca.tv/boxscore
  const table = side => {
    const t = sides[side], P = t.players, pts = p => 2 * p.m2 + 3 * p.m3 + p.mft;
    if (sport === 'soccer') {
      const row = p => [p.goal, p.ast, p.goal + p.sog + p.shot, p.goal + p.sog, p.save, p.yc, p.rc];
      return { title: names[side], cols: ['G', 'A', 'SH', 'SOG', 'SV', 'YC', 'RC'], rows: P.map(p => [shortName(p), ...row(p)]), total: ['Team', ...row(t.tot)] };
    }
    const row = p => [pts(p), p.oreb + p.dreb, p.ast, (p.m2 + p.m3) + '-' + (p.m2 + p.m3 + p.x2 + p.x3), p.m3 + '-' + (p.m3 + p.x3), p.mft + '-' + (p.mft + p.xft), p.stl, p.blk, p.to, p.pf];
    return { title: names[side], cols: ['PTS', 'REB', 'AST', 'FG', '3PT', 'FT', 'STL', 'BLK', 'TO', 'PF'], rows: P.map(p => [shortName(p), ...row(p)]), total: ['Team', ...row(t.tot)] };
  };
  const A = sides.away.tot, H = sides.home.tot;
  const team = sport === 'soccer'
    ? [['Shots', A.goal + A.sog + A.shot, H.goal + H.sog + H.shot], ['Shots on goal', A.goal + A.sog, H.goal + H.sog], ['Saves', A.save, H.save],
       ['Corners', A.corner, H.corner], ['Fouls', A.foul, H.foul], ['Offsides', A.offside, H.offside], ['Yellow cards', A.yc, H.yc], ['Red cards', A.rc, H.rc],
       ...(so ? [['Shootout (PKs)', so.away, so.home]] : [])]
    : [['FG', (A.m2 + A.m3) + '-' + (A.m2 + A.m3 + A.x2 + A.x3), (H.m2 + H.m3) + '-' + (H.m2 + H.m3 + H.x2 + H.x3)],
       ['FG %', pct(A.m2 + A.m3, A.m2 + A.m3 + A.x2 + A.x3), pct(H.m2 + H.m3, H.m2 + H.m3 + H.x2 + H.x3)],
       ['3PT', A.m3 + '-' + (A.m3 + A.x3), H.m3 + '-' + (H.m3 + H.x3)], ['FT', A.mft + '-' + (A.mft + A.xft), H.mft + '-' + (H.mft + H.xft)],
       ['Rebounds', A.oreb + A.dreb, H.oreb + H.dreb], ['Assists', A.ast, H.ast], ['Steals', A.stl, H.stl], ['Blocks', A.blk, H.blk],
       ['Turnovers', A.to, H.to], ['Fouls', A.pf, H.pf]];

  // Scoring by period: quarters (basketball) or halves (soccer), from the plays
  const PERS = sport === 'soccer' ? ['1H', '2H', 'OT1', 'OT2'] : ['1Q', '2Q', '3Q', '4Q', 'OT', 'OT2', 'OT3', 'OT4'];
  const per = { home: [], away: [] };
  let last = Math.max(sport === 'soccer' ? 1 : 3, PERS.indexOf(m.period));
  for (const e of evs) {
    const i = PERS.indexOf(e.period); if (i < 0) continue; last = Math.max(last, i);
    let side = e.side, n = 0;
    if (sport === 'soccer') { if (e.type === 'goal') n = 1; else if (e.type === 'og') { n = 1; side = e.side === 'home' ? 'away' : 'home'; } }
    else n = B_PTS[e.type] || 0;
    if (n && per[side]) per[side][i] = (per[side][i] || 0) + n;
  }
  const label = i => sport === 'soccer' ? (i < 2 ? String(i + 1) : 'OT' + (i - 1)) : (i < 4 ? String(i + 1) : i === 4 ? 'OT' : (i - 3) + 'OT');
  const idx = Array.from({ length: last + 1 }, (_, i) => i);
  const line = { cols: [...idx.map(label), 'T'], away: [...idx.map(i => per.away[i] || 0), sides.away.score], home: [...idx.map(i => per.home[i] || 0), sides.home.score] };

  // The clock: basketball's time left and soccer's match minute, both from the scorebug; the app ticks it between asks
  // In a shootout the period line carries its tally ("PKs 4-3", away first); the score never includes it.
  let clock = { kind: 'none', ms: 0, run: false, per: so ? pksPer(so) : PER_ORD[m.period] || m.period || '' };
  const c = m.clock;
  if (c && m.status !== 'final' && m.status !== 'half' && m.period !== 'SO') {
    const ran = c.run ? Math.max(0, now - (c.startedAt || now)) : 0;
    if (sport === 'soccer' && (c.run || c.base)) {
      const half = m.halfMin || 40, ot = m.otMin || 10, start = { '1H': 0, '2H': half, OT1: 2 * half, OT2: 2 * half + ot }[m.period] || 0;
      clock = { ...clock, kind: 'up', ms: (c.base || 0) + ran, run: !!c.run, start, len: /^OT/.test(m.period) ? ot : half };
    } else if (sport === 'basketball' && m.clockSrc === 'scorebug' && now - (m.clockAt || 0) <= 150000)
      clock = { ...clock, kind: 'down', ms: Math.max(0, (c.base || 0) - ran), run: !!c.run };
  }
  // Bars, leaders and (basketball) who's on the floor
  const num = s => parseInt(s, 10) || 0;
  const bars = sport === 'soccer'
    ? [['Shots', ...['away', 'home'].map(x => sides[x].tot.goal + sides[x].tot.sog + sides[x].tot.shot)], ['Shots on goal', A.goal + A.sog, H.goal + H.sog],
       ['Corners', A.corner, H.corner], ['Fouls', A.foul, H.foul]].map(([l, a, h]) => [l, String(a), String(h), a, h])
    : [['Field Goal %', team[1][1], team[1][2]], ['Three Point %', pct(A.m3, A.m3 + A.x3), pct(H.m3, H.m3 + H.x3)],
       ['Turnovers', String(A.to), String(H.to)], ['Rebounds', String(A.oreb + A.dreb), String(H.oreb + H.dreb)]]
       .map(([l, a, h]) => [l, a.replace('%', ''), h.replace('%', ''), num(a), num(h)]);
  const pts = p => 2 * p.m2 + 3 * p.m3 + p.mft;
  const cats = sport === 'soccer'
    ? [['Goals', 'G', p => p.goal, p => (p.ast ? p.ast + ' A · ' : '') + (p.goal + p.sog + p.shot) + ' SH'],
       ['Shots', 'SH', p => p.goal + p.sog + p.shot, p => (p.goal + p.sog) + ' on goal'], ['Saves', 'SV', p => p.save, () => '']]
    : [['Points', 'PTS', pts, p => (p.m2 + p.m3) + '/' + (p.m2 + p.m3 + p.x2 + p.x3) + ' FG · ' + p.mft + '/' + (p.mft + p.xft) + ' FT'],
       ['Rebounds', 'REB', p => p.oreb + p.dreb, p => p.dreb + ' DR · ' + p.oreb + ' OR'],
       ['Assists', 'AST', p => p.ast, p => p.stl + ' STL · ' + p.to + ' TO']];
  const leaders = leadersOf(cats, side => sides[side].players);
  let court = null;
  if (sport === 'basketball' && m.starters && (m.starters.home || m.starters.away)) {
    court = {};
    for (const side of ['away', 'home']) {
      const floor = (m.starters[side] || []).slice(0, 5);
      for (const e of evs) {
        if (e.side !== side || (e.type !== 'in' && e.type !== 'out')) continue;
        const i = floor.indexOf(e.player);
        if (e.type === 'out' && i >= 0) floor[i] = null;
        else if (e.type === 'in' && i < 0) { const o = floor.indexOf(null); if (o >= 0) floor[o] = e.player; else floor.push(e.player); }
      }
      const byId = new Map(sides[side].players.map(p => [p.id, p]));
      court[side] = floor.filter(Boolean).map(id => byId.get(id)).filter(Boolean)
        .map(p => ({ name: (p.num ? '#' + p.num + ' ' : '') + initialName(p), line: pts(p) + ' PTS, ' + (p.oreb + p.dreb) + ' REB, ' + p.ast + ' AST' }));
    }
  }
  const win = sport === 'basketball' ? winProb(m, evs, clock, sides) : null;
  return { names, sides, plays, box: { away: table('away'), home: table('home') }, team, line, clock, ball: null, bars, leaders, court, win };
};

// ---------- Basketball win probability ----------
// The same estimate as fbca.tv/boxscore's Gamecast chart ("According to EOTA Analytics": boxscore/live.js winProb and
// flow), so the Roku and the website always agree: the game starts even, and after each basket it asks how likely the
// leader is to stay ahead with the time left, treating the rest of the scoring as random with a spread that shrinks as
// time runs out (about 11 points over 32 minutes), plus about 3 points of swing left in the last minute and a half
// (fouling, 3-pointers), so up 4 with a minute left is about 90%. Plays without a clock stamp are spread evenly through
// their quarter. A change to one should be made to the other.
const WP_SPREAD = 11, WP_LATE = 3, WP_LATE_SECS = 90;
const normCdf = x => { const t = 1 / (1 + .3275911 * Math.abs(x) / Math.SQRT2), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - .284496736) * t + .254829592) * t * Math.exp(-x * x / 2); return x >= 0 ? (1 + y) / 2 : (1 - y) / 2; };
const homeWin = (diff, left, full, final) => {
  if (final || left <= 0) return diff > 0 ? 1 : diff < 0 ? 0 : .5;
  return normCdf(diff / Math.sqrt(WP_SPREAD * WP_SPREAD * left / full + WP_LATE * WP_LATE * Math.min(1, left / WP_LATE_SECS)));
};
const winProb = (m, evs, clock, sides) => {
  const q = (m.qMin || 8) * 60, ot = (m.otMin || 4) * 60, total = 4 * q;
  const PERS = ['1Q', '2Q', '3Q', '4Q', 'OT', 'OT2', 'OT3', 'OT4'];
  const perLen = i => i < 4 ? q : ot;
  const startOf = i => i < 4 ? i * q : total + (i - 4) * ot;        // seconds gone when period i starts
  // Seconds gone in the game at each play: from its clock time ("3:42" left) when the scorebug's clock was shared,
  // otherwise spread evenly through its period in the order the plays came in
  const byPer = {};
  evs.forEach(e => { const i = PERS.indexOf(e.period); if (i >= 0) (byPer[i] = byPer[i] || []).push(e); });
  const goneAt = new Map();
  for (const [i, list] of Object.entries(byPer)) list.forEach((e, k) => {
    const x = /^(\d+):(\d\d)$/.exec(e.min || ''), len = perLen(+i);
    const left = x ? Math.min(len, +x[1] * 60 + +x[2]) : len * (1 - (k + 1) / (list.length + 1));
    goneAt.set(e, startOf(+i) + len - left);
  });
  // Seconds left after g gone, in period i: the rest of regulation, else the rest of that overtime (0 at its end, as
  // boxscore/live.js has it: a basket at 0:00 of the 4th or an overtime leaves no time)
  const leftAfter = (g, i) => g < total ? total - g : Math.max(0, startOf(Math.max(i, 3)) + perLen(Math.max(i, 3)) - g);
  const lead = { home: 0, away: 0 }, pts = [[0, .5]];
  let last = 0, lastPer = 0;
  for (const e of evs) {
    if (!B_PTS[e.type] || !goneAt.has(e)) continue;
    lead[e.side] += B_PTS[e.type];
    const g = Math.max(last, goneAt.get(e)); last = g; lastPer = Math.max(lastPer, PERS.indexOf(e.period));
    pts.push([g, homeWin(lead.home - lead.away, leftAfter(g, PERS.indexOf(e.period)), total, false)]);
  }
  // Now: from the scorebug's clock when it's shared, else just after the last basket
  const i = Math.max(0, lastPer, PERS.indexOf(m.period));
  let gone = last;
  if (clock.kind === 'down') gone = Math.max(last, startOf(i) + perLen(i) - clock.ms / 1000);
  else if (m.status === 'half') gone = Math.max(last, 2 * q);
  const diff = sides.home.score - sides.away.score;
  const p = homeWin(diff, leftAfter(gone, i), total, m.status === 'final');
  pts.push([gone, p]);
  const home = Math.round(p * 1000) / 10;   // as the website shows it (toFixed(1))
  return { home, away: Math.round((100 - home) * 10) / 10, pts: pts.map(([g, x]) => [Math.round(g / 6) / 10, Math.round(x * 1000) / 10]),
           len: Math.max(total, i >= 4 ? startOf(i) + ot : total) / 60 };
};

// "Quentin Perkins II" → "Q. Perkins II"
const initialName = p => { const w = String(p.name || '').trim().split(/\s+/); return w.length > 1 ? w[0][0] + '. ' + w.slice(1).join(' ') : p.name || ''; };
// The leader in each category on each side (nobody with 0)
const leadersOf = (cats, playersOf) => cats.map(([cat, unit, val, sub]) => {
  const one = side => {
    let best = null, bv = 0;
    for (const p of playersOf(side)) { const v = val(p); if (v > bv) { best = p; bv = v; } }
    return best ? { num: best.num ? String(best.num) : '', name: initialName(best), val: bv, unit, sub: sub(best) } : null;
  };
  return { cat, away: one('away'), home: one('home') };
}).filter(l => l.away || l.home);

// ---------- Baseball and softball ----------
const BALL_PLAYS = ['pa', 'br', 'pc'];
const ballGame = (sport, st) => {
  const m = st.meta, evs = st.events || [], S = BB.compute(m, evs);
  const names = { home: (m.names && m.names.home) || 'FBCA', away: (m.names && m.names.away) || 'Opponent' };
  const sides = {};
  for (const side of ['home', 'away']) sides[side] = { score: S.team[side].R, tot: S.team[side] };
  const sum = (side, k) => Object.values(S.bat[side]).reduce((n, x) => n + (x[k] || 0), 0);
  const pitches = side => Object.values(S.pit[side]).reduce((n, x) => n + (x.NP || 0), 0);
  const plays = [];
  for (const e of evs) {
    if (!BALL_PLAYS.includes(e.type) || !names[e.side]) continue;
    const d = BB.dataOf(e) || {}, runs = (d.runs || []).length, who = e.player && e.player !== 'team' ? nameOnly(m, e.side, e.player, names[e.side]) : '';
    const title = e.type === 'pa' ? (d.r === 'HR' && runs === 4 ? 'Grand Slam' : (BB.RESULTS[d.r] || {}).l || d.r) : e.type === 'br' ? BB.RUNS[d.r] || d.r : 'Pitching Change';
    const outs = d.lob != null ? 3 : d.sit ? d.sit.o : null, sc = (d.sit && d.sit.score) || { home: 0, away: 0 };
    const desc = e.type === 'pc' ? who + ' comes in to pitch for ' + names[e.side]
      : [who, runs ? runs + (runs === 1 ? ' run scores' : ' runs score') : '', d.rbi ? d.rbi + ' RBI' : ''].filter(Boolean).join(' · ') || names[e.side];
    plays.push({ title, desc, when: [halfName(e.period), e.type !== 'pc' && outs != null ? outs + (outs === 1 ? ' out' : ' outs') : ''].filter(Boolean).join(' · '),
                 side: e.side, score: runs ? sc.away + '-' + sc.home : '', big: d.r === 'HR' });
  }
  const P = (side, id) => roster(m, side).find(p => p.id === id);
  const table = side => {
    const lines = S.bat[side], order = BB.orderOf(m, side), seen = new Set(), rows = [];
    const bat = b => [b.AB, b.R, b.H, b.RBI, b.BB, b.SO];
    for (const o of order) { const p = P(side, o.id); if (p && !seen.has(p.id)) { seen.add(p.id); rows.push([shortName(p) + (o.pos ? ' ' + o.pos : ''), ...bat(lines[p.id] || BB.zero(BB.BAT_KEYS))]); } }
    for (const id of Object.keys(lines)) { const p = P(side, id); if (p && !seen.has(id)) { seen.add(id); rows.push([shortName(p), ...bat(lines[id])]); } }
    const dec = m.dec || {};
    const pit = Object.keys(S.pit[side]).map(id => P(side, id)).filter(Boolean).map(p => {
      const x = S.pit[side][p.id], d = ['W', 'L', 'S'].find(k => dec[k] && dec[k].side === side && dec[k].id === p.id);
      return [shortName(p) + (d ? ' (' + d + ')' : ''), BB.ip(x.outs), x.H, x.R, x.ER, x.BB, x.SO, x.NP];
    });
    return { title: names[side], cols: ['AB', 'R', 'H', 'RBI', 'BB', 'SO'], rows,
             total: ['Team', sum(side, 'AB'), S.team[side].R, S.team[side].H, sum(side, 'RBI'), sum(side, 'BB'), sum(side, 'SO')],
             more: { title: 'Pitching', cols: ['IP', 'H', 'R', 'ER', 'BB', 'SO', 'NP'], rows: pit } };
  };
  const team = [['Runs', S.team.away.R, S.team.home.R], ['Hits', S.team.away.H, S.team.home.H], ['Errors', S.team.away.E, S.team.home.E],
    ['Home runs', sum('away', 'HR'), sum('home', 'HR')], ['Walks', sum('away', 'BB'), sum('home', 'BB')], ['Strikeouts', sum('away', 'SO'), sum('home', 'SO')],
    ['Stolen bases', sum('away', 'SB'), sum('home', 'SB')], ['Left on base', S.team.away.LOB, S.team.home.LOB], ['Pitches thrown', pitches('away'), pitches('home')]];
  const n = Math.max(m.innings || (sport === 'softball' ? 7 : 7), S.line.away.length, S.line.home.length);
  const cell = (side, i) => S.line[side][i] != null ? S.line[side][i] : '';
  const line = { cols: [...Array.from({ length: n }, (_, i) => String(i + 1)), 'R', 'H', 'E'],
                 away: [...Array.from({ length: n }, (_, i) => cell('away', i)), S.team.away.R, S.team.away.H, S.team.away.E],
                 home: [...Array.from({ length: n }, (_, i) => cell('home', i)), S.team.home.R, S.team.home.H, S.team.home.E] };
  const sit = S.sit, bat = sit.top ? 'away' : 'home', fld = sit.top ? 'home' : 'away';
  const up = P(bat, BB.batterOf(m, sit)), pid = BB.pitcherOf(m, sit), pp = P(fld, pid);
  const ball = { half: (sit.top ? 'Top ' : 'Bot ') + ORD(sit.inn), outs: sit.o || 0, balls: sit.b || 0, strikes: sit.s || 0, bases: (sit.bases || []).map(Boolean),
                 batter: up ? withNum(up) : '', pitcher: pp ? withNum(pp) + ' · ' + ((sit.np || {})[pid] || 0) + ' P' : '' };
  const clock = { kind: 'none', ms: 0, run: false, per: ball.half };
  const bars = [['Hits', S.team.away.H, S.team.home.H], ['Walks', sum('away', 'BB'), sum('home', 'BB')], ['Strikeouts', sum('away', 'SO'), sum('home', 'SO')],
    ['Left on base', S.team.away.LOB, S.team.home.LOB]].map(([l, a, h]) => [l, String(a || 0), String(h || 0), a || 0, h || 0]);
  const batters = side => Object.keys(S.bat[side]).map(id => { const p = P(side, id); return p ? { ...p, ...S.bat[side][id] } : null; }).filter(Boolean);
  const pitchers = side => Object.keys(S.pit[side]).map(id => { const p = P(side, id); return p ? { ...p, ...S.pit[side][id] } : null; }).filter(Boolean);
  const leaders = [
    ...leadersOf([['Hits', 'H', b => b.H || 0, b => (b.H || 0) + '-' + (b.AB || 0) + (b.HR ? ' · ' + b.HR + ' HR' : '')],
                  ['RBI', 'RBI', b => b.RBI || 0, b => (b.R ? b.R + ' R · ' : '') + (b.H || 0) + '-' + (b.AB || 0)]], batters),
    ...leadersOf([['Strikeouts', 'K', x => x.SO || 0, x => BB.ip(x.outs) + ' IP · ' + (x.NP || 0) + ' P']], pitchers)];
  return { names, sides, plays, box: { away: table('away'), home: table('home') }, team, line, clock, ball, bars, leaders, court: null };
};

// ---------- Volleyball ----------
// The same words and numbers as fbca.tv/boxscore and the app (the volleyball box score spec), from graphics/volleyball.js:
// replay gives the situation, tally the stats. The score is sets won; the set being played is in the line score.
const VB_ERR = ['SE', 'AE', 'BHE', 'RE', 'NET'];
const vbNames = m => ({ home: (m.names && m.names.home) || 'FBCA', away: (m.names && m.names.away) || 'Opponent' });
const vbWho = (m, side, id, team) => { const p = id && id !== 'team' && roster(m, side).find(x => x.id === id); return p ? withNum(p) : team; };
// Every play shown, oldest first: pt, to, sub and set (lineup, lib, st and fix aren't plays). Each has the Roku's fields
// and the one-liner's (who, what: "#10 Ava Reed · kill, set by #14 Young", for the latest play and the Lock Screen).
// A rally that wins a set is big, and is followed by a closing row ("Set 2 to FBCA, 25-21"; the last one "FBCA wins
// the match 3-2"), marked close: true.
export const vbPlays = (m, evs) => {
  const names = vbNames(m), out = [], sit = VB.newSit();
  for (const e of evs || []) {
    const d = VB.dataOf(e), side = e.side, team = names[side], wasLive = sit.live && !sit.over, before = { ...sit.sets };
    VB.apply(m, sit, e);
    if (!names[side]) continue;
    const who = id => vbWho(m, side, id, team), set = Math.max(1, sit.set || 1), when = 'Set ' + set;
    if (e.type === 'pt') {
      const how = VB.HOW[d.how] ? d.how : 'P', label = VB.HOW[how][0], lose = VB.other(side);
      const sc = (d.sit && d.sit.sc) || sit.sc;
      let w = team, what, desc;
      if (how === 'K' || how === 'A' || how === 'B') {
        const blk = how === 'B' && Array.isArray(d.blk) && d.blk.length ? d.blk.slice(0, 3) : null;
        w = blk ? blk.map(id => vbWho(m, side, id, team)).join(' & ') : who(d.by || e.player);
        const extra = how === 'K' && d.ast ? 'set by ' + vbWho(m, side, d.ast, team) : how === 'A' && d.rec ? 'on ' + vbWho(m, lose, d.rec, names[lose]) : '';
        what = label.toLowerCase() + (how === 'K' && d.ast ? ', ' + extra : '');
        desc = [w, extra].filter(Boolean).join(' · ');
      } else if (VB_ERR.includes(how)) {
        const p = d.err && d.err !== 'team' && roster(m, lose).find(x => x.id === d.err), by = p ? withNum(p) + ' (' + names[lose] + ')' : names[lose];
        what = 'point on ' + (/^[aeiou]/i.test(label) ? 'an ' : 'a ') + label.toLowerCase() + ' by ' + by; desc = label + ' by ' + by;
      } else { what = how === 'PEN' ? 'penalty point' : 'point'; desc = how === 'PEN' ? 'Penalty point for ' + team : team; }
      const won = wasLive && sit.sets[side] > before[side];
      out.push({ title: label, desc, when, side, score: sc.away + '-' + sc.home, big: won, who: w, what, at: when + ', ' + sc.away + '-' + sc.home });
      if (won) {
        const last = sit.hist[sit.hist.length - 1] || sc, lo = VB.other(side);
        out.push({ title: sit.over ? 'Final' : 'End of set ' + set, close: true, when, side, big: true,
                   desc: sit.over ? team + ' wins the match ' + sit.sets[side] + '-' + sit.sets[lo] : 'Set ' + set + ' to ' + team + ', ' + last[side] + '-' + last[lo],
                   score: sit.over ? sit.sets.away + '-' + sit.sets.home : last.away + '-' + last.home });
      }
    } else if (e.type === 'to') {
      const what = 'timeout' + (e.note ? ' (' + e.note + ')' : '');
      out.push({ title: 'Timeout', desc: team + ' ' + what, when, side, score: '', big: false, who: team, what, at: when + ', ' + sit.sc.away + '-' + sit.sc.home });
    } else if (e.type === 'sub') {
      if (!e.player || e.player === 'team') continue;
      const what = 'in for ' + who(d.out);
      out.push({ title: 'Substitution', desc: who(e.player) + ' ' + what, when, side, score: '', big: false, who: who(e.player), what, at: when + ', ' + sit.sc.away + '-' + sit.sc.home });
    } else if (e.type === 'set') {
      if (sit.set !== set || !sit.live) continue; // a set started after the match was won changes nothing
      out.push({ title: 'Set ' + set + ' begins', desc: team + ' serves first', when, side, score: '', big: false, who: team, what: 'serves first', at: when });
    }
  }
  return out;
};
// What the scoreboard's middle says: "Set 3" while a set is on, "End of set 2" between sets, "Final" once won
export const vbPeriod = (m, sit) => m.status === 'final' || sit.over ? 'Final' : sit.live ? 'Set ' + sit.set
  : sit.hist.length ? 'End of set ' + sit.hist.length : 'Set 1';
const vbNum = v => Math.round(v * 10) / 10; // 4.5 blocks, 7.5 points
const volleyballGame = (sport, st) => {
  const m = st.meta, evs = st.events || [], sit = VB.replay(m, evs), T = VB.tally(m, evs), names = vbNames(m);
  const sides = {};
  for (const side of ['home', 'away']) sides[side] = { score: sit.sets[side] || 0, tot: T[side].tot };
  // Liberos: anyone named a libero in a lineup this match gets an L after the name
  const libs = { home: new Set(), away: new Set() };
  for (const e of evs) if (e.type === 'lineup' && libs[e.side]) for (const id of VB.dataOf(e).libs || []) libs[e.side].add(id);
  const players = side => roster(m, side).slice().sort(byNum).map(p => ({ ...p, ...(T[side].players[p.id] || { ...VB.blankLine(), blk: 0, hit: null }) }));
  const row = x => [x.k, x.ae, x.att, VB.hitPct(x.hit), x.ast, x.sa, x.se, x.re, x.dig, vbNum(x.blk), vbNum(x.pts)];
  const table = side => ({ title: names[side], cols: ['K', 'E', 'TA', 'PCT', 'A', 'SA', 'SE', 'RE', 'DIG', 'B', 'PTS'],
    rows: players(side).map(p => [shortName(p) + (libs[side].has(p.id) ? ' L' : ''), ...row(p)]), total: ['Team', ...row(T[side].tot)] });
  const A = T.away.tot, H = T.home.tot, hit = x => VB.hitPct(x.hit) || '–';
  const team = [['Kills', A.k, H.k], ['Hitting %', hit(A), hit(H)], ['Aces', A.sa, H.sa], ['Blocks', vbNum(A.blk), vbNum(H.blk)], ['Digs', A.dig, H.dig],
    ['Assists', A.ast, H.ast], ['Attack errors', A.ae, H.ae], ['Service errors', A.se, H.se], ['Serve-receive errors', A.re, H.re], ['Ball-handling errors', A.bhe, H.bhe]];
  // Sets: columns 1..n (every set started), then S (sets won); the set being played shows its points so far
  const sets = [...sit.hist, ...(sit.live ? [sit.sc] : [])], n = Math.max(1, sets.length), cell = (side, i) => sets[i] ? sets[i][side] : '';
  const line = { cols: [...Array.from({ length: n }, (_, i) => String(i + 1)), 'S'],
                 away: [...Array.from({ length: n }, (_, i) => cell('away', i)), sit.sets.away], home: [...Array.from({ length: n }, (_, i) => cell('home', i)), sit.sets.home] };
  const clock = { kind: 'none', ms: 0, run: false, per: vbPeriod(m, sit) };
  // The points in the set being played (or the last set's, between sets), away-home, and who's serving
  const last = sit.live ? sit.sc : sit.hist[sit.hist.length - 1];
  const setScore = last ? { away: last.away, home: last.home, serve: sit.live && sit.serve ? sit.serve : '' } : null;
  const bars = [['Kills', A.k, H.k], ['Hitting %', hit(A), hit(H), Math.max(0, A.hit || 0), Math.max(0, H.hit || 0)], ['Aces', A.sa, H.sa],
    ['Blocks', vbNum(A.blk), vbNum(H.blk)], ['Digs', A.dig, H.dig]].map(([l, a, h, an, hn]) => [l, String(a), String(h), an != null ? an : a, hn != null ? hn : h]);
  const leaders = leadersOf([['Kills', 'K', p => p.k, p => (p.att ? VB.hitPct(p.hit) + ' PCT · ' : '') + p.att + ' TA'],
    ['Aces', 'SA', p => p.sa, p => p.se + ' SE'], ['Blocks', 'B', p => vbNum(p.blk), p => p.bs + ' solo · ' + p.ba + ' assisted'],
    ['Digs', 'DIG', p => p.dig, p => p.re + ' RE']], players);
  const all = vbPlays(m, evs), plays = all.map(({ who, what, at, close, ...p }) => p);
  // The latest play is the newest rally, timeout, sub or set start (not a closing row)
  const lp = [...all].reverse().find(p => !p.close);
  const latest = lp ? { title: lp.title, desc: lp.desc, when: lp.at, side: lp.side } : null;
  return { names, sides, plays, latest, box: { away: table('away'), home: table('home') }, team, line, clock, ball: null, bars, leaders, court: null, setScore };
};

// The whole answer for one game's state, or none
export const tvView = (sport, st, now = Date.now()) => {
  if (!st || !st.meta || !st.meta.names) return { ok: false, none: true };
  const m = st.meta, g = BALL(sport) ? ballGame(sport, st) : sport === 'volleyball' ? volleyballGame(sport, st) : courtGame(sport, st, now);
  const logo = s => { const l = m.logos && m.logos[s]; return l && l.v ? LOGO_URL + '?game=' + sport + '&side=' + s + '&v=' + encodeURIComponent(l.v) : ''; };
  // Each team's record, as the box score shows it: "12-3 · 4-1 District" (after the final, the records with this game)
  const recs = (m.status === 'final' && m.recordsAfter) || m.records || {};
  const record = s => { const r = recs[s] || {}; return [r.overall, r.district && r.district + ' District'].filter(Boolean).join(' \u00b7 '); };
  const side = s => ({ name: g.names[s], abbr: abbr(g.names[s]), color: (m.colors && m.colors[s]) || (s === 'home' ? '#0B5A2A' : '#444444'), score: g.sides[s].score, logo: logo(s), record: record(s) });
  const plays = g.plays.slice(-30).reverse(), latest = g.latest !== undefined ? g.latest : plays[0] || null, pregame = isPregame(st);
  // Pregame, the Roku shows "PREGAME" where the period goes, and no clock (or baseball count and bases)
  return { ok: true, sport, sportName: SPORT_NAME[sport] || sport, status: m.status || '', pregame, updated: latestAt(st),
           away: side('away'), home: side('home'), clock: pregame ? { kind: 'none', ms: 0, run: false, per: 'Pregame' } : g.clock, latest, plays,
           box: g.box, team: g.team, line: g.line, ball: pregame ? null : g.ball,
           bars: g.bars, leaders: g.leaders, court: g.court, win: g.win || null, ...(g.setScore !== undefined ? { setScore: pregame ? null : g.setScore } : {}) };
};
export { latestAt };

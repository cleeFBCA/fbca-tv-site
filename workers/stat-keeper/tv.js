/*
  tv.js: the FBCA.TV Roku app's "Watch with stats" (GET /tv?game=…). Roku apps can't keep a WebSocket open, so the
  app asks every 10 seconds while its stats panel is up. Everything is worked out here and sent ready to draw (text,
  not raw plays), so BrightScript only places it on screen. The numbers are the same as fbca.tv/boxscore's: the same
  stat keys, columns and play words as boxscore/live.js, and baseball and softball use graphics/baseball.js, as the
  stat pages, scorebug and box score do. Volleyball uses graphics/volleyball.js the same way: its score is sets won,
  clock kind 'none' with per "Set 3" / "End of set 2" / "Final", line cols 1..n then 'S' (the set being played shows
  its points so far), and setScore (volleyball only) the points in the set being played. Football uses
  graphics/football.js: the quarter, score, down and distance and the words of each play come from the plays replayed.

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
      chance: { home, away (percent), pts: [[x, homePct]], marks: [[from, to, 'Set 1' | '3' | '2nd' | 'OT']] } | null
                 volleyball, baseball, softball and football: win probability (x, from and to: percent of the chart's width);
                 football only while there's a clock to go by, or at the final,
      setScore: { away, home, serve: 'home' | 'away' | '' } | null   volleyball only: the set being played (between
                 sets, the last set's points; serve '' then), null pregame,
      down: { poss: 'away' | 'home' | '', who: 'FBCA ball' | 'FBCA kicks' | 'FBCA' | '', dd: '3rd & 7', at: 'at the TCS 34' | '', red: in the
              red zone, x: the ball, 0 (away's goal line) to 100 (home's) | null, fd: the line to gain, the same way | null,
              left: { away, home, max } timeouts } | null   football only: null pregame, at halftime and at the final }
      Football's plays can also carry full: every word of the play, when desc is a shorter version (app versions up to 1.4.3
      draw desc on one line of 484 pixels). Its box tables stack several: table.heads lists the rows that are headings
      (['PASSING', 'C/ATT', …]). Versions up to 1.4.3 draw two tables a team (table and table.more, nothing deeper) with one
      set of column names, so cols are blank there and each part's names are in its heading row.
      away/home also carry logo: the team's logo (PNG from /logo) or '', and record: "12-3 · 4-1 District" or ''
    or { ok: false, none: true } when there's no game to show.
*/
import BB from '../../graphics/baseball.js';
import VB from '../../graphics/volleyball.js';
import Win from '../../graphics/win-prob.js';
import FB from '../../graphics/football.js';

const B_KEYS = ['m2', 'x2', 'm3', 'x3', 'mft', 'xft', 'oreb', 'dreb', 'ast', 'stl', 'blk', 'to', 'pf'];
const S_KEYS = ['goal', 'ast', 'sog', 'shot', 'save', 'corner', 'foul', 'offside', 'yc', 'rc', 'og'];
const LOGO_URL = 'https://eota-stat-keeper.clee-625.workers.dev/logo';
const BALL = sport => sport === 'baseball' || sport === 'softball';
const SPORT_NAME = { basketball: 'Basketball', soccer: 'Soccer', baseball: 'Baseball', softball: 'Softball', volleyball: 'Volleyball', football: 'Football' };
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
    return best ? { num: best.num ? String(best.num) : '', name: best.name === GONE ? GONE : initialName(best), val: bv, unit, sub: sub(best) } : null;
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

// ---------- Football ----------
// graphics/football.js replays the plays: the situation, each player's line, and the words of every play. The box score's
// tables, their order and the team stats are the stat page's (TABLES, tableRows and TEAM_ROWS in graphics/football-stats.html,
// also in football-announcers.html): a change to one should be made to the others (tests/football-tv.test.mjs compares them).
const fbAvg = (a, b) => b ? (a / b).toFixed(1) : '0.0';
const fbHalf = x => Math.round(x * 2) / 2; // a shared sack or tackle for loss: 1.5
const FB_OFFENSE = [
  ['Passing', L => L.att > 0, [['C/ATT', L => L.cmp + '/' + L.att], ['YDS', L => L.pyds], ['TD', L => L.ptd], ['INT', L => L.pint], ['LNG', L => L.plng]]],
  ['Rushing', L => L.car > 0, [['CAR', L => L.car], ['YDS', L => L.ryds], ['AVG', L => fbAvg(L.ryds, L.car)], ['TD', L => L.rtd], ['LNG', L => L.rlng]]],
  ['Receiving', L => L.rec > 0 || L.tgt > 0, [['REC', L => L.rec], ['YDS', L => L.cyds], ['TD', L => L.ctd], ['LNG', L => L.clng], ['TGT', L => L.tgt]]]];
// Defense, for a TV panel's 7 columns: all tackles, TFL, SK and INT always, then those of the rest anyone on the team has
// (marked: extra). SOLO and AST are on the stat page.
const FB_REST = [
  ['Defense', L => L.tk || L.sk || L.int || L.ff || L.fr || L.pbu || L.blk || L.dtd || L.d2, [['TOT', L => L.tk], ['TFL', L => fbHalf(L.tfl)], ['SK', L => fbHalf(L.sk)],
    ['INT', L => L.int], ['TD', L => L.dtd, 'extra'], ['FF', L => L.ff, 'extra'], ['FR', L => L.fr, 'extra'], ['BLK', L => L.blk, 'extra'], ['PBU', L => L.pbu, 'extra']]],
  ['Kicking', L => L.fga || L.xpa, [['FG', L => L.fgm + '/' + L.fga], ['LNG', L => L.fglng], ['XP', L => L.xpm + '/' + L.xpa], ['PTS', L => L.fgm * 3 + L.xpm]]],
  ['Punting', L => L.pn, [['NO', L => L.pn], ['YDS', L => L.pnyds], ['AVG', L => fbAvg(L.pnyds, L.pn)], ['LNG', L => L.pnlng]]],
  ['Returns', L => L.kr || L.pr, [['KR', L => L.kr], ['YDS', L => L.kryds], ['PR', L => L.pr], ['YDS', L => L.pryds], ['TD', L => L.rettd]]]];
const FB_TEAM = [
  ['First downs', T => T.fd], ['Rushing-passing-penalty', T => T.fdr + '-' + T.fdp + '-' + T.fdpen], ['Total yards', T => T.ryds + T.pyds], ['Plays', T => T.plays],
  ['Rushing', T => T.car + '-' + T.ryds], ['Passing', T => T.cmp + '-' + T.att + '-' + T.pint + ', ' + T.pyds + ' yds'], ['3rd down', T => T.c3 + '-' + T.d3], ['4th down', T => T.c4 + '-' + T.d4],
  ['Turnovers', T => T.pint + T.fuml], ['Fumbles-lost', T => T.fum + '-' + T.fuml], ['Penalties-yards', T => T.pen + '-' + T.penyds], ['Punts-average', T => T.pn + '-' + fbAvg(T.pnyds, T.pn)], ['Sacks by', T => T.sk]];
const FB_ROWS = 12; // players in one part of a box score; the rest are counted in a last row ("+ 3 more")
const fbRank = L => L.pyds + L.ryds + L.cyds + L.tk * 10 + L.pn;
const GONE = 'Removed player'; // a player with plays who was taken off the roster, as the stat page says it
const fbTables = (tables, players, width) => {
  const rows = [], heads = [], pad = r => [...r, ...Array(Math.max(0, width + 1 - r.length)).fill('')];
  for (const [name, test, all] of tables) {
    const who = players.filter(test); if (!who.length) continue;
    const cols = all.filter(([, f, extra]) => !extra || who.some(f)).slice(0, width);
    heads.push(rows.length);
    rows.push(pad([name.toUpperCase(), ...cols.map(c => c[0])]), ...who.slice(0, FB_ROWS).map(L => pad([L.label, ...cols.map(c => c[1](L))])));
    if (who.length > FB_ROWS) rows.push(pad(['+ ' + (who.length - FB_ROWS) + ' more']));
  }
  return rows.length ? { cols: Array(width).fill(''), rows, heads } : null;
};
// How wide a line of the app's text comes out (Barlow Medium's own widths, in hundredths of its size; accents and the
// rest about 55), for the one line a play's desc has
const FB_WIDE = new Map(Object.entries({ 15: "'", 20: ' |', 25: 'lj', 27: ',Ii.', 30: '():;"!', 36: '1frt', 40: '*-', 44: '/z', 50: '7?ysvk_+', 54: '3569a8c2egnhu', 57: 'Zbd$Fopq04LT',
  60: 'JQYPSEVX', 63: 'CGRBDKOAHU', 68: '#N&', 76: 'Mw', 85: '@m%W' }).flatMap(([w, cs]) => [...cs].map(c => [c, +w])));
const fbWide = s => [...s].reduce((n, c) => n + (FB_WIDE.get(c) || 55), 0);
const FB_LINE = 1980; // 484 pixels of 24-pixel text, less a little
// A play's data for its words: 'team' in a tackler's or anyone's place says nobody, and drop takes out details
const fbData = (d, drop) => Object.fromEntries(Object.entries(d).filter(([k, v]) => (v !== 'team' || k === 'lat') && !drop.includes(k))
  .map(([k, v]) => [k, v && typeof v === 'object' ? fbData(v, drop) : v]));
const fbTitle = (d, p, kind) => {
  const y = Math.round(Number(d.yds) || 0), first = p.out.res === 'first' ? ', 1st Down' : '', k = d.k;
  if (kind) return { TD: 'Touchdown', FG: 'Field Goal', XP: 'Extra Point', SAF: 'Safety' }[kind] || (d.dret ? 'Try Returned for 2' : 'Two-Point Try Good');
  if (d.fum && d.fum.rec === 'def') return 'Fumble Lost';
  if (['run', 'pass', 'inc', 'sack', 'punt', 'fg'].includes(k) && p.out.res === 'downs') return 'Turnover on Downs';
  switch (k) {
    case 'run': return (y > 0 ? y + '-Yard Rush' : y < 0 ? 'Rush, Loss of ' + -y : 'Rush, No Gain') + first;
    case 'pass': return (y > 0 ? y + '-Yard Pass' : y < 0 ? 'Pass, Loss of ' + -y : 'Pass, No Gain') + first;
    case 'inc': return 'Incomplete Pass';
    case 'sack': return y < 0 ? 'Sack, Loss of ' + -y : 'Sack';
    case 'int': return 'Interception';
    case 'punt': return d.res === 'blk' ? 'Blocked Punt' : d.res === 'muff' ? 'Muffed Punt' : 'Punt';
    case 'ko': return d.res === 'onside' ? 'Onside Kick Recovered' : d.res === 'muff' ? 'Muffed Kickoff' : p.before.spot === 20 ? 'Free Kick' : 'Kickoff';
    case 'fg': return d.res === 'blk' ? 'Blocked Field Goal' : 'Missed Field Goal';
    case 'xp': return d.res === 'blk' ? 'Extra Point Blocked' : 'Extra Point No Good';
    case 'two': return 'Two-Point Try No Good';
    case 'pen': return 'Penalty' + (p.out.res === 'first' ? first : '');
  }
  return 'Play';
};
const footballGame = (st, now) => {
  const m = st.meta, evs = st.events || [], { sit, tal, plays: P } = FB.replay(m, evs), T = tal.team;
  const names = { home: (m.names && m.names.home) || 'FBCA', away: (m.names && m.names.away) || 'Opponent' }, SH = { home: abbr(names.home), away: abbr(names.away) };
  const at = (s, side = s.poss) => { const x = FB.spotText({ ...s, poss: side }, SH); return x && 'the ' + x; };
  const ot = FB.otNum(sit.q), lastPer = P.map(p => p.e.type).lastIndexOf('per'), final = m.status === 'final';
  // As the announcers' page has it: before the game until the first play (a fix that only says who kicks off isn't one),
  // and halftime until the first play of the 3rd (the scorebug may still say Half)
  const pregame = !final && !m.liveAt && !P.some(p => p.e.type === 'play') && sit.q === '1Q' && !(sit.sc.home + sit.sc.away);
  const half = m.status === 'half' && (sit.q === '2Q' || (sit.q === '3Q' && !P.slice(lastPer + 1).some(p => p.e.type === 'play')));
  const status = final ? 'final' : half ? 'half' : '';

  // The plays: scrimmage, kicks, penalties and timeouts (a quarter starting and a correction by hand aren't plays)
  const last = p => { const w = String(p.name || '').trim().split(/\s+/); return w.length > 1 ? w.slice(1).join(' ') : w[0]; };
  const who = (side, id) => { const p = roster(m, side).find(x => x.id === id); return p ? [p.num && '#' + p.num, last(p)].filter(Boolean).join(' ') : GONE; };
  const byNumber = (side, id) => { const p = roster(m, side).find(x => x.id === id); return p && p.num ? '#' + p.num : who(side, id); };
  // The last name alone, unless a teammate has the same one
  const byName = (side, id) => { const p = roster(m, side).find(x => x.id === id), n = p && last(p); return n && roster(m, side).filter(x => last(x) === n).length === 1 ? n : byNumber(side, id); };
  const plays = [];
  for (const p of P) {
    const { e, before, after } = p, d = FB.dataOf(e); if (!names[e.side]) continue;
    const quarter = [e.min, FB.qName(before.q)];
    if (e.type === 'to') {
      plays.push({ title: 'Timeout', desc: FB.describe(e, before, after, who, SH) + ' (' + after.to[e.side] + ' left)', when: quarter.filter(Boolean).join(' · '), side: e.side, score: '', big: false });
      continue;
    }
    if (e.type !== 'play') continue;
    const kind = FB.scoreKind(before, after, e), scorer = kind && FB.SIDES.find(s => after.sc[s] > before.sc[s]);
    // (the title and the team on the card already say touchdown or safety, and for whom)
    const say = (drop, N, w) => { let t = FB.describe({ ...e, data: fbData(d, drop) }, before, after, w, N);
      if (kind === 'TD') t = t.replace(', TOUCHDOWN ' + N[scorer], ''); return kind === 'SAF' ? t.replace(', SAFETY', '') : t; };
    const full = say([], names, who), TK = ['tk', 'rtk'];
    // The least of it: no tackler, no fumble the offense kept, no yards on a turnover's return, not where a kick came down...
    const LESS = [...TK, 'ff', 'latyds', ...(d.fum && d.fum.rec !== 'def' ? ['fum'] : []), ...(['run', 'pass', 'sack', 'int'].includes(d.k) ? ['ret'] : []),
      ...({ ko: ['at', 'yds'], punt: d.yds != null ? ['at'] : [], pen: ['first', 'lod'], inc: d.pbu ? ['to'] : [] }[d.k] || [])];
    // The fullest version that fits on the app's one line
    let desc = full;
    for (const f of [() => say([], SH, who), () => say(TK, names, who), () => say(TK, SH, who), () => say(TK, SH, byName), () => say([...TK, 'ff'], SH, byName), () => say(LESS, SH, who), () => say(LESS, SH, byName), () => say(LESS, SH, byNumber),
      () => say(LESS, SH, (side, id) => byNumber(side, id).replace('#', ''))]) {
      if (fbWide(desc) <= FB_LINE) break; desc = f();
    }
    const dd = before.phase === 'scrim' && before.poss ? FB.ddText(before) + ' at ' + at(before) : '';
    plays.push({ title: fbTitle(d, p, kind), desc, ...(desc !== full ? { full } : {}), when: [...quarter, dd].filter(Boolean).join(' · '),
                 side: scorer || (d.k === 'pen' && names[d.pen] ? d.pen : e.side), score: kind ? after.sc.away + '-' + after.sc.home : '', big: !!kind });
  }

  // Players: the roster's, then any taken off it, with their lines. A play credited to the team is in the team's numbers only.
  const players = {}, sides = {};
  for (const side of FB.SIDES) {
    const lines = tal.players[side], on = roster(m, side), ids = new Set(on.map(p => p.id));
    players[side] = [...on, ...Object.keys(lines).filter(id => !ids.has(id)).map(id => ({ id, num: '', gone: true, name: GONE }))]
      .map(p => ({ ...FB.LINE(), ...lines[p.id], num: p.num, name: p.name || '#' + p.num, label: p.gone ? GONE : p.name ? shortName(p) : '#' + p.num }));
    sides[side] = { score: sit.sc[side], tot: T[side] };
  }
  const table = side => {
    const list = [...players[side]].sort((a, b) => fbRank(b) - fbRank(a)), [a, b] = [fbTables(FB_OFFENSE, list, 5), fbTables(FB_REST, list, 7)];
    if (a || b) return { title: names[side], ...(a || b), ...(a && b ? { more: { title: 'Defense and kicking', ...b } } : {}) };
    // Nobody has stats: the app says "No players entered yet" for no rows, which is only right without a roster
    return { title: names[side], cols: Array(5).fill(''), rows: roster(m, side).length ? [['No stats yet', '', '', '', '', '']] : [], heads: [] };
  };

  // Points by quarter: each play's points go to the quarter it started in (the stat page's lineScore), then every overtime
  // started. The app's columns fit four overtimes; a fifth would put them all in one.
  const pts = {};
  for (const p of P) for (const s of FB.SIDES) { const n = p.after.sc[s] - p.before.sc[s]; if (n) { const q = pts[p.before.q] = pts[p.before.q] || { home: 0, away: 0 }; q[s] += n; } }
  const upTo = Math.max(3, FB.QUARTERS.indexOf(sit.q), ...Object.keys(pts).map(q => FB.QUARTERS.indexOf(q))), qs = FB.QUARTERS.slice(0, upTo + 1).map(q => [q]);
  const cols = qs.length > 8 ? [...qs.slice(0, 4), qs.slice(4).flat()] : qs, cell = side => q => q.reduce((n, x) => n + ((pts[x] || {})[side] || 0), 0);
  const line = { cols: [...cols.map(([q]) => FB.otNum(q) ? q : q[0]), 'T'], away: [...cols.map(cell('away')), sit.sc.away], home: [...cols.map(cell('home')), sit.sc.home] };

  // The clock: only the time left the scorebug shares, and only while it keeps checking in. Overtime has none (unless the
  // scorebug was set up with one).
  const over = sit.phase === 'end';
  let clock = { kind: 'none', ms: 0, run: false, per: final ? 'Final' : half ? 'Halftime' : over ? 'End of ' + sit.q : ot ? FB.qName(sit.q) : FB.qName(sit.q) + ' quarter' };
  const c = m.clock;
  if (c && !status && !over && !(ot && !c.len) && m.clockSrc === 'scorebug' && now - (m.clockAt || 0) <= 150000)
    clock = { kind: 'down', ms: Math.max(0, (c.base || 0) - (c.run ? Math.max(0, now - (c.startedAt || now)) : 0)), run: !!c.run, per: FB.qName(sit.q) };

  // The situation, for app versions after 1.4.3
  let down = null;
  if (!status) {
    const o = over ? '' : sit.poss, onField = y => o === 'away' ? y : 100 - y, scrim = sit.phase === 'scrim';
    down = { poss: o, who: o ? SH[o] + (scrim ? ' ball' : sit.phase === 'ko' ? ' kicks' : '') : '', dd: over ? 'End of ' + sit.q : FB.ddText(sit) || (ot ? 'Overtime' : ''),
             at: !o || sit.phase === 'try' ? '' : (scrim ? 'at ' : 'from ') + at(sit), red: !!o && scrim && sit.spot >= 80,
             x: o ? onField(sit.spot) : null, fd: o && scrim && !FB.goal(sit) ? onField(sit.spot + sit.dist) : null,
             left: { away: sit.to.away, home: sit.to.home, max: Math.max(ot ? 1 : FB.newSit().to.home, sit.to.away, sit.to.home) } };
  }

  const pair = (label, f, size = f) => [label, String(f(T.away)), String(f(T.home)), Math.max(0, size(T.away)), Math.max(0, size(T.home))];
  const bars = [pair('Total Yards', t => t.ryds + t.pyds), pair('First Downs', t => t.fd), pair('Rushing Yards', t => t.ryds), pair('Passing Yards', t => t.pyds),
    pair('3rd Down', t => t.c3 + '-' + t.d3, t => t.d3 ? t.c3 / t.d3 : 0), pair('Turnovers', t => t.pint + t.fuml), pair('Penalties-Yards', t => t.pen + '-' + t.penyds, t => t.penyds)];
  const list = (...x) => x.filter(Boolean).join(' · ');
  // Leaders as on the announcers' page: tackles from two up, a sack from half of one
  const leaders = leadersOf([
    ['Passing', 'YDS', p => p.pyds, p => list(p.cmp + '/' + p.att, p.ptd && p.ptd + ' TD', p.pint && p.pint + ' INT')],
    ['Rushing', 'YDS', p => p.ryds, p => list(p.car && p.car + ' CAR', p.rtd && p.rtd + ' TD')],
    ['Receiving', 'YDS', p => p.cyds, p => list(p.rec && p.rec + ' REC', p.ctd && p.ctd + ' TD')],
    ['Tackles', 'TKL', p => p.tk > 1 ? p.tk : 0, p => list(p.solo + ' solo', p.tfl && fbHalf(p.tfl) + ' TFL')],
    ['Sacks', 'SK', p => fbHalf(p.sk), p => p.tk + ' TKL'],
    ['Interceptions', 'INT', p => p.int, p => list(p.iyds && p.iyds + ' YDS', p.dtd && p.dtd + ' TD')]], side => players[side]);
  return { names, sides, plays, box: { away: table('away'), home: table('home') }, team: FB_TEAM.map(([l, f]) => [l, f(T.away), f(T.home)]), line, clock, ball: null, bars, leaders,
           court: null, status, pregame, down };
};

// The whole answer for one game's state, or none
// Win probability for volleyball, baseball, softball and football: the same numbers as fbca.tv/boxscore's chart
// (graphics/win-prob.js). It goes in chance, not win: app versions up to 1.4.3 draw win with basketball's quarters under it.
// At most 160 points (a TV chart has about 125 columns): the ones where it moved the most are kept.
const CHART_PTS = 160;
const chanceOf = (sport, m, evs, status, now) => {
  const E = sport === 'volleyball' ? VB : sport === 'football' ? FB : BALL(sport) ? BB : null, T = E && Win.track(sport, E, m, evs, { status, now }); if (!T) return null;
  let pts = T.pts.map(x => [Math.round(1000 * x.t / T.endT) / 10, Math.round(1000 * x.p) / 10]).filter((x, i, a) => !i || i === a.length - 1 || x[1] !== a[i - 1][1]);
  if (pts.length > CHART_PTS) { const move = pts.map((x, i) => i && i < pts.length - 1 ? Math.abs(x[1] - pts[i - 1][1]) : 1e9), cut = [...move].sort((a, b) => b - a)[CHART_PTS - 1]; let same = CHART_PTS - move.filter(v => v > cut).length; pts = pts.filter((x, i) => move[i] > cut || (move[i] === cut && same-- > 0)); }
  const home = Math.round(1000 * T.pNow) / 10;
  return { home, away: Math.round(10 * (100 - home)) / 10, pts, marks: T.marks.map(([a, b, label]) => [Math.round(1000 * a / T.endT) / 10, Math.round(1000 * b / T.endT) / 10, label]) };
};
export const tvView = (sport, st, now = Date.now()) => {
  if (!st || !st.meta || !st.meta.names) return { ok: false, none: true };
  const m = st.meta, g = BALL(sport) ? ballGame(sport, st) : sport === 'volleyball' ? volleyballGame(sport, st) : sport === 'football' ? footballGame(st, now) : courtGame(sport, st, now);
  const logo = s => { const l = m.logos && m.logos[s]; return l && l.v ? LOGO_URL + '?game=' + sport + '&side=' + s + '&v=' + encodeURIComponent(l.v) : ''; };
  // Each team's record, as the box score shows it: "12-3 · 4-1 District" (after the final, the records with this game)
  const recs = (m.status === 'final' && m.recordsAfter) || m.records || {};
  const record = s => { const r = recs[s] || {}; return [r.overall, r.district && r.district + ' District'].filter(Boolean).join(' \u00b7 '); };
  const side = s => ({ name: g.names[s], abbr: abbr(g.names[s]), color: (m.colors && m.colors[s]) || (s === 'home' ? '#0B5A2A' : '#444444'), score: g.sides[s].score, logo: logo(s), record: record(s) });
  const plays = g.plays.slice(-30).reverse(), latest = g.latest !== undefined ? g.latest : plays[0] || null, pregame = g.pregame !== undefined ? g.pregame : isPregame(st);
  // Pregame, the Roku shows "PREGAME" where the period goes, and no clock (or baseball count and bases)
  return { ok: true, sport, sportName: SPORT_NAME[sport] || sport, status: (g.status !== undefined ? g.status : m.status) || '', pregame, updated: latestAt(st),
           away: side('away'), home: side('home'), clock: pregame ? { kind: 'none', ms: 0, run: false, per: 'Pregame' } : g.clock, latest, plays,
           box: g.box, team: g.team, line: g.line, ball: pregame ? null : g.ball,
           bars: g.bars, leaders: g.leaders, court: g.court, win: g.win || null, ...(sport !== 'basketball' && sport !== 'soccer' ? { chance: pregame ? null : chanceOf(sport, m, st.events || [], (g.status !== undefined ? g.status : m.status) || '', now) } : {}), ...(g.setScore !== undefined ? { setScore: pregame ? null : g.setScore } : {}),
           ...(g.down !== undefined ? { down: pregame ? null : g.down } : {}) };
};
export { latestAt };

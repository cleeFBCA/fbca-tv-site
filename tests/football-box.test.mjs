// Football on the live box score: the home page and fbca.tv/boxscore, past games and the spreadsheet, from made-up games
// played through graphics/football.js. The numbers are held against the stat keeper page's own box score.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, browser, open, json, engine, sleep, play, ROOT } from './lib.mjs';

const F = engine('football');
let site, b;
before(async () => { site = await serve(); b = await browser(); });
after(async () => { await b.close(); site.close(); });

const START = Date.parse('2027-09-17T19:00:00-05:00'), MIN = 60000;
const SCHEDULE = { version: 1, streamUrl: 'https://x/playlist.m3u8', games: [
  { id: 'fb', start: '2027-09-17T19:00:00-05:00', sport: 'Football', opponent: 'Visitors', homeAway: 'home', location: 'Eagle Stadium', notes: null, status: null },
  { id: 'vb', start: '2027-09-21T18:00:00-05:00', sport: 'Volleyball', opponent: 'Visitors', homeAway: 'home', location: null, notes: null, status: null }] };
const R = (s, list) => list.map(([n, name]) => ({ id: s + n, num: String(n), name }));
const META = { gameId: 'fb1', startedAt: START - 30 * MIN, names: { home: 'FBCA', away: 'The Woodlands Christian' }, colors: { home: '#17402B', away: '#1F3A93' }, qMin: 12, status: '',
  rosters: { home: R('h', [[7, 'Jordan Ellis'], [22, 'Marcus Webb'], [81, 'Theo Lang'], [3, 'Kip Sanders'], [54, 'Drew Olsen'], [11, 'Cole Prentiss'], [5, '=SUM(A1)']]),
             away: R('a', [[12, 'Ty Brandt'], [28, 'Eli Novak'], [84, 'Sam Whitfield-Montgomery'], [9, 'Nico Reyes'], [55, 'Gus Harmon']]) } };
let n = 0;
// A game from [type, side, data, clock]; one play every 40 seconds from the kickoff
const game = (acts, meta = {}, from = START) => ({ rev: 1, meta: { ...META, ...meta },
  events: acts.map(([type, side, data = {}, min], i) => ({ id: 'fb' + String(++n).padStart(6, '0'), at: from + i * 40000, type, side, player: 'team', period: '', data, ...(min ? { min } : {}) })) });
const p = (side, k, d = {}, min) => ['play', side, { k, ...d }, min], per = q => ['per', 'home', { q }], fix = d => ['fix', d.poss || 'home', d];
const KO = p('away', 'ko', { by: 'a9', at: 10, res: 'ret', ret: 'h22', ryds: 20, rtk: 'a55' }), XP = (s, by, res = 'good') => p(s, 'xp', { by, res });
const DRIVE = [KO, p('home', 'run', { by: 'h22', yds: 4, tk: 'a55' }, '11:20'), p('home', 'pass', { qb: 'h7', to: 'h81', yds: 13, tk: 'a55', ast: 'a28' }, '10:41')];
const TD = [...DRIVE, p('home', 'pass', { qb: 'h7', to: 'h81', yds: 53 }, '10:02')];
// Two touchdowns, a try each way, a field goal, a safety, an interception run back, a lost fumble, a punt to a team whose
// name starts with The, a play with no player, penalties, sacks, a corrected score
const FULL = [...TD, XP('home', 'h3'), p('home', 'ko', { by: 'h3', yds: 60, res: 'tb' }),
  p('away', 'run', { by: 'a28', yds: -2, tk: 'h54', ast: 'h11' }), p('away', 'sack', { qb: 'a12', by: 'h54', ast: 'h11', yds: -7 }), p('away', 'inc', { qb: 'a12', to: 'a84', pbu: 'h11' }),
  p('away', 'punt', { by: 'a9', at: 30, res: 'ret', ret: 'h22', ryds: 6 }), per('2Q'), p('home', 'run', { by: 'team', yds: 5 }), p('home', 'pen', { pen: 'away', yds: 5, name: 'Offside' }),
  p('home', 'run', { by: 'h7', yds: 8, fum: { rec: 'def', ff: 'a55', rby: 'a28', ret: 3 } }), p('away', 'pass', { qb: 'a12', to: 'a84', yds: 30 }), p('away', 'run', { by: 'a28', yds: 1 }),
  p('away', 'inc', { qb: 'a12' }), ['to', 'away'], p('away', 'inc', { qb: 'a12' }), p('away', 'fg', { by: 'a9', dist: 31, res: 'good' }), per('3Q'),
  p('away', 'ko', { by: 'a9', at: 25, res: 'fc' }), p('home', 'run', { by: 'h22', yds: 3 }), p('home', 'pen', { pen: 'home', yds: 10, name: 'Holding' }), p('home', 'inc', { qb: 'h7', to: 'h81' }), p('home', 'run', { by: 'h22', yds: -4 }),
  p('home', 'punt', { by: 'h3', at: 20, res: 'fc' }), p('away', 'int', { qb: 'a12', by: 'h11', air: 10, ret: 30 }), p('home', 'two', { how: 'run', by: 'h22', res: 'good' }),
  p('home', 'ko', { by: 'h3', at: 2, res: 'down' }), p('away', 'run', { by: 'a28', yds: -3, tk: 'h54' }), per('4Q'), p('home', 'fg', { by: 'h3', dist: 44, res: 'miss' }), fix({ sc: { home: 21, away: 5 } })];

const state = (s, ctl = {}) => async (r, u) => {
  if (u.includes('schedule.json')) { await json(r, SCHEDULE); return true; }
  if (u.includes('/state?game=')) { ctl.asked = [...(ctl.asked || []), u.split('=')[1]]; await json(r, s && u.endsWith('=football') ? s : { rev: 0, meta: { startedAt: 0, names: {} }, events: [] }); return true; }
  if (u.includes('/archive?game=')) {
    const one = /id=/.test(u), fb = u.includes('=football');
    await json(r, one ? { id: 'fb1', savedAt: START, meta: s.meta, events: s.events } : { games: fb && s ? [{ id: 'fb1', startedAt: s.meta.startedAt, lastAt: START, savedAt: START, names: s.meta.names, score: { home: 7, away: 0 }, plays: 5 }] : [] }); return true;
  }
  return false;
};
// The box score at `now`, on fbca.tv/boxscore unless another page is asked for
const show = async (s, { url = '/boxscore/', now = START + 60 * MIN, size, ctl } = {}) => {
  const pg = await open(b, site, url, { clock: now, answer: state(s, ctl), size }); await pg.clock.runFor(1500); await sleep(250);
  pg.t = async sel => { const l = pg.locator(sel); return (await l.count()) ? (await l.first().innerText()).replace(/\s+/g, ' ').trim() : null; };
  pg.board = () => pg.t('.ebx .board'); pg.done = async () => { assert.deepEqual(pg.errors, []); await pg.context().close(); };
  // The section under a heading
  pg.sec = async h => { const l = pg.locator('.ebx > section', { has: pg.locator('h2.h', { hasText: new RegExp('^' + h + '$', 'i') }) }); return (await l.count()) ? (await l.innerText()).replace(/\s+/g, ' ').trim() : null; };
  return pg;
};
const clock = (now, base) => ({ clockSrc: 'scorebug', clock: { run: true, startedAt: now, base, len: 720000 }, clockAt: now, timeouts: { home: 1, away: 1, max: 3 } });

test('a drive under way: the quarter, the shared clock, the ball, timeouts and the drive', async () => {
  const now = START + 5 * MIN, pg = await show(game([...DRIVE, ['to', 'away']], clock(now, 9 * MIN + 30000)), { now });
  assert.match(await pg.board(), /0 9:2\d 1ST QUARTER 1ST & 10 FBCA 47 0/i);
  assert.equal(await pg.getAttribute('.board .fbp.on', 'aria-label'), 'FBCA ball'); assert.equal(await pg.locator('.board .fbp.on').count(), 1);
  // The timeouts are the plays', not the scorebug's
  assert.deepEqual(await pg.locator('.board .tos').evaluateAll(l => l.map(x => x.getAttribute('aria-label'))), ['2 timeouts left', '3 timeouts left']);
  assert.match(await pg.t('.ebx .mu'), /DRIVE FBCA 2 plays · started at FBCA 30 · 1 first down 17 yards/i);
  assert.match(await pg.t('.ebx .play'), /The Woodlands Christian · TIMEOUT/i); assert.match(await pg.t('#live'), /live/i);
  const pbp = await pg.sec('Play-by-play');
  assert.match(pbp, /2nd & 6 at FBCA 34 · 10:41 · First down #7 Jordan Ellis pass complete to #81 Theo Lang for 13 yards/); assert.ok(pbp.indexOf('10:41') < pbp.indexOf('11:20'), 'newest first');
  await pg.done();
});

test('no clock without the scorebug\'s, or when it stops checking in, or in overtime', async () => {
  const now = START + 30 * MIN;
  for (const [acts, meta] of [[DRIVE, {}], [DRIVE, { ...clock(now, 300000), clockSrc: 'crew' }], [DRIVE, clock(now - 4 * MIN, 600000)], [[...DRIVE, per('OT'), fix({ poss: 'home' })], clock(now, 0)]]) {
    const pg = await show(game(acts, meta), { now }); assert.equal(await pg.locator('.board .clk').isVisible(), false); assert.doesNotMatch(await pg.board(), /\d:\d\d/); await pg.done();
  }
});

test('a touchdown, then its try', async () => {
  let pg = await show(game(TD)); assert.match(await pg.board(), /0 1ST QUARTER EXTRA POINT 6 FBCA/i);
  assert.match(await pg.t('.ebx .play.big'), /TOUCHDOWN · #7 JORDAN ELLIS PASS COMPLETE TO #81 THEO LANG FOR 53 YARDS, TOUCHDOWN FBCA/i);
  assert.match(await pg.sec('Scoring summary'), /Touchdown 0 6 1st quarter · 10:02 · Drive: 3 plays, 70 yards/); await pg.done();
  pg = await show(game([...TD, XP('home', 'h3')])); assert.match(await pg.board(), /KICKOFF 7 FBCA/i); assert.equal(await pg.locator('.board .fbp.on').count(), 0);
  assert.match(await pg.sec('Drives'), /FBCA touchdown 3 70 FBCA 30 1st/i); await pg.done();
});

test('a field goal, a safety and turnovers are told as what they were', async () => {
  const at = (poss, spot, down = 1) => fix({ poss, phase: 'scrim', down, dist: 10, spot });
  for (const [acts, board, latest, big = true] of [
    [[at('away', 80), p('away', 'fg', { by: 'a9', dist: 37, res: 'good' })], / 3 1ST QUARTER KICKOFF 0/i, /FIELD GOAL · #9 NICO REYES 37-YARD FIELD GOAL IS GOOD/i],
    [[at('away', 3), p('away', 'sack', { qb: 'a12', by: 'h54', yds: -3 })], / 0 1ST QUARTER FREE KICK 2/i, /1st quarter · FBCA SAFETY · #12 TY BRANDT SACKED/i],
    [[at('home', 40), p('home', 'int', { qb: 'h7', by: 'a28', air: 10, ret: 5 })], /1ST & 10 FBCA 45/i, /INTERCEPTION · #7 JORDAN ELLIS PASS INTERCEPTED BY #28 ELI NOVAK, RETURNED 5 YARDS/i],
    [[at('home', 40), p('home', 'run', { by: 'h22', yds: 5, fum: { rec: 'def', rby: 'a55' } })], /1ST & 10 FBCA 45/i, /FUMBLE LOST · /i],
    [[at('home', 40, 4), p('home', 'run', { by: 'h22', yds: 5 })], /1ST & 10 FBCA 45/i, /TURNOVER ON DOWNS · /i],
    [[at('home', 40, 4), p('home', 'punt', { by: 'h3', at: 20, res: 'fc' })], /1ST & 10 TWC 20/i, /PUNT · #3 KIP SANDERS PUNT 40 YARDS TO THE WOODLANDS CHRISTIAN 20, FAIR CATCH/i, false],
  ]) { const pg = await show(game(acts)); assert.match(await pg.board(), board); assert.match(await pg.t('.ebx .play'), latest); assert.equal(await pg.locator('.ebx .play.big').count(), big ? 1 : 0); await pg.done(); }
});

test('halftime, and a third quarter the scorebug hasn\'t caught up with', async () => {
  const half = { ...clock(START + 60 * MIN, 0), status: 'half' }, first = FULL.slice(0, FULL.findIndex(a => a[2] && a[2].q === '3Q'));
  for (const acts of [first, [...first, per('3Q')]]) {
    const pg = await show(game(acts, half)); assert.match(await pg.board(), / 3 HALF 7 FBCA/i); assert.equal(await pg.t('#live'), 'HALFTIME'); assert.equal(await pg.locator('.board .tos, .board .dd, .ebx .mu').count(), 0);
    assert.match(await pg.sec('Play-by-play'), /^PLAY-BY-PLAY 2ND QUARTER HALFTIME TWC 3, FBCA 7 /i); await pg.done();
  }
  const pg = await show(game(FULL.slice(0, first.length + 3), half)); assert.match(await pg.board(), /3RD QUARTER/i); assert.equal(await pg.t('#live'), 'LIVE'); await pg.done();
});

test('final, and a final in overtime', async () => {
  let pg = await show(game(FULL, { status: 'final' })); assert.match(await pg.board(), / 5 FINAL 21 FBCA/i); assert.equal(await pg.t('#live'), 'FINAL');
  assert.match(await pg.sec('Play-by-play'), /4TH QUARTER FINAL TWC 5, FBCA 21 .*3RD QUARTER END OF 3RD .*1ST QUARTER END OF 1ST TWC 0, FBCA 7/i);
  assert.match(await pg.sec('Scoring summary'), /Score corrected .* The stat crew corrected the score$/); await pg.done();
  const tied = [...TD, XP('home', 'h3', 'miss'), fix({ sc: { home: 6, away: 6 } }), per('4Q'), per('OT'), fix({ poss: 'away' })], FG = [p('away', 'run', { by: 'a28', yds: 5 }), p('away', 'fg', { by: 'a9', dist: 37, res: 'good' })];
  pg = await show(game([...tied, ...FG])); assert.match(await pg.board(), / 9 OVERTIME 1ST & 10 TWC 25 6 /i);
  assert.deepEqual(await pg.locator('.board .tos i').count(), 2); assert.match(await pg.sec('Score by quarter'), /1 2 3 4 OT T .*0 6 0 0 3 9|1 2 3 4 OT T/i); await pg.done();
  const over = [...tied, ...FG, p('home', 'fg', { by: 'h3', dist: 42, res: 'good' })];
  pg = await show(game(over)); assert.match(await pg.board(), /9 END OF OT 9/i); await pg.done();
  pg = await show(game([...over, per('2OT'), fix({ poss: 'home' }), p('home', 'run', { by: 'h22', yds: 25 }), p('home', 'two', { how: 'run', by: 'h22', res: 'good' }), p('away', 'int', { qb: 'a12', by: 'h11', air: 3, ret: 0 })], { status: 'final' }));
  assert.match(await pg.board(), / 9 FINAL 2OT 17 /i); assert.match(await pg.sec('Play-by-play'), /^PLAY-BY-PLAY 2ND OVERTIME FINAL .*OVERTIME END OF OT TWC 9, FBCA 9 .* END OF REGULATION|^PLAY-BY-PLAY 2ND OVERTIME FINAL/i);
  assert.match(await pg.sec('Score by quarter'), /1 2 3 4 OT 2OT T/); await pg.done();
});

test('the numbers are the stat keeper page\'s', async () => {
  const g = game(FULL, { status: 'final' }), st = await open(b, site, '/graphics/football-stats.html'); await sleep(300);
  await st.evaluate(s => show(s), { meta: g.meta, events: g.events }); await st.click('[data-tab=box]'); await sleep(300);
  const tables = l => l.map(t => [...t.rows].map(r => [...r.cells].map(c => c.textContent.trim())));
  const want = await st.locator('#boxes table').evaluateAll(tables), teams = (await st.locator('#teamBox table').evaluateAll(tables))[0], line = (await st.locator('#lineBox table').evaluateAll(tables))[0]; await st.context().close();
  assert.ok(want.length >= 12, 'player tables on the stat page');
  const pg = await show(g), got = await pg.locator('.ebx table.fbt').evaluateAll(tables);
  // (the stat page has the number in its own column)
  const flat = t => t.map(r => r.join('|').replace(/^#?(\d*)\|/, '$1')).join('\n'), mine = t => t.map((r, i) => (i ? r.join('|').replace(/^#/, '') : r.slice(1).join('|'))).join('\n');
  assert.deepEqual(got.map(mine).sort(), want.map(t => flat(t.map((r, i) => i ? r : ['', ...r.slice(2)]))).sort());
  // A play credited to the team is in the team's rushing only
  const rows = Object.fromEntries((await pg.locator('.ebx .cmp .row').evaluateAll(l => l.map(r => [r.querySelector('.lbl').textContent, [...r.querySelectorAll('.v')].map(v => v.firstChild.textContent)]))));
  const T = Object.fromEntries(teams.map(r => [r[0], r.slice(1)]));
  for (const [a, k] of [['First downs', 'First downs'], ['By rush-pass-penalty', 'Rushing-passing-penalty'], ['Total yards', 'Total yards'], ['Plays', 'Plays'], ['3rd down', '3rd down'], ['4th down', '4th down'], ['Turnovers', 'Turnovers'],
    ['Fumbles-lost', 'Fumbles-lost'], ['Penalties-yards', 'Penalties-yards'], ['Punts-average', 'Punts-average'], ['Sacks by', 'Sacks by']]) assert.deepEqual(rows[a], T[k], a);
  assert.deepEqual(rows['Rushing yards'], T.Rushing.map(v => v.replace(/^\d+-/, '')));
  assert.deepEqual((await pg.locator('.ebx table.qt').first().evaluateAll(tables))[0].slice(1).map(r => r.slice(1)).sort(), line.slice(1).map(r => r.slice(1)).sort());
  const dim = await pg.locator('.ebx .cmp .row').evaluateAll(l => Object.fromEntries(l.map(r => [r.querySelector('.lbl').textContent, [...r.querySelectorAll('.v')].map(v => v.classList.contains('lo'))])));
  const low = (k, f) => { const [a, h] = ['away', 'home'].map(s => f(F.replay(g.meta, g.events).tal.team[s])); return [a > h, h > a]; };
  assert.deepEqual(dim['Penalties-yards'], low('', t => t.penyds)); assert.deepEqual(dim.Turnovers, low('', t => t.pint + t.fuml)); assert.deepEqual(dim['Total yards'], low('', t => -t.ryds - t.pyds)); assert.deepEqual(dim.Plays, [false, false]);
  await pg.done();
});

test('no roster', async () => {
  const pg = await show(game([p('away', 'ko', { yds: 60, res: 'tb' }), p('home', 'run', { by: 'team', yds: 4 })], { rosters: { home: [], away: [] } })); assert.match(await pg.sec('Players'), /No roster entered .* No roster entered/);
  assert.match(await pg.t('.ebx .play'), /RUSH · FBCA RUSH FOR 4 YARDS/i); await pg.done();
});

test('a past game, and its spreadsheet', async () => {
  const pg = await show(game(FULL), { url: '/boxscore/?past=football:fb1', now: START + 90 * 24 * 60 * MIN });
  assert.match(await pg.board(), /FINAL/i); assert.equal(await pg.t('#live'), 'FINAL'); assert.match(await pg.t('#kick'), /FOOTBALL · FBCA vs The Woodlands Christian · September 17, 2027/i); assert.match(await pg.t('#pastList'), /FOOTBALL Sep 17, 2027 The Woodlands Christian vs FBCA 0–7/i);
  const [file] = await Promise.all([pg.waitForEvent('download'), pg.click('#btnCsv')]); assert.equal(file.suggestedFilename(), '2027-09-17 FBCA vs The Woodlands Christian football box score.csv');
  const { readFile } = await import('node:fs/promises'), csv = await readFile(await file.path(), 'utf8');
  for (const line of ['Football box score,"Friday, September 17, 2027"', 'FBCA,21', 'Passing\r\nTeam,#,Player,CMP,ATT,YDS,TD,INT,LNG', 'FBCA,7,Jordan Ellis,2,3,66,1,0,53', 'Fumbles-lost,"0, 0 lost","1, 1 lost"', '1st 10:02,FBCA,1st & 10 at FBCA 47,Touchdown,']) assert.ok(csv.includes(line), line);
  // Nothing a spreadsheet would open as a date
  assert.doesNotMatch(csv, /(^|,)\d+[-/]\d+([-/]\d+)?(,|\r)/m);
  await pg.done();
  const own = await show(game([KO, p('home', 'run', { by: 'h5', yds: 4 })])); assert.match(await own.evaluate(() => new Promise(ok => { const w = EotaLive.watch(g => { if (g) { ok(EotaLive.csv(g)); w.stop(); } }, { only: 'football' }); })), /FBCA,5,'=SUM\(A1\),1,4/); await own.done();
});

test('the home page: only in the scheduled window, and never a game left over from before', async () => {
  const home = async (s, now) => { const pg = await show(s, { url: '/#boxscore', now }), t = await pg.locator('#livebox').isVisible() ? await pg.t('#livebox') : null; await pg.done(); return t; };
  const live = await home(game(TD), START + 10 * MIN); assert.match(live, /^LIVE FOOTBALL BOX SCORE/i); assert.match(live, /SCORING SUMMARY/i); assert.doesNotMatch(live, /PLAY-BY-PLAY/i);
  // Set up but not kicked off: who kicks isn't a play
  assert.match(await home(game([fix({ poss: 'away' })], {}, START - 5 * MIN), START - 3 * MIN), /^PREGAME .* 0 PREGAME 0 /i);
  const old = game(FULL, { startedAt: START - 9 * 24 * 60 * MIN }, START - 9 * 24 * 60 * MIN);
  assert.equal(await home(old, START + 10 * MIN), null); assert.equal(await home(game(TD), START + 200 * MIN), null, 'after the window'); assert.equal(await home(old, START + 4 * 24 * 60 * MIN), null);
  const page = async now => { const pg = await show(old, { now }), t = await pg.t('body'); await pg.done(); return t; };
  assert.match(await page(START + 10 * MIN), /ON NOW .*FBCA vs Visitors is on now/i); assert.match(await page(START - 3 * 24 * 60 * MIN), /NO GAME .*every play and stat is displayed here/i);
  // This game's first plays on top of a game nobody cleared: the old plays are left out
  const mixed = { ...old, events: [...old.events, ...game(DRIVE).events] }; assert.match(await home(mixed, START + 5 * MIN), / 0 1ST QUARTER 1ST & 10 FBCA 47 0 /i);
});

test('the video delay holds plays, the ball and the clock back', async () => {
  const g = game([...TD, XP('home', 'h3')]), now = START + 4 * 40000 + 5000; // the kick was 5 seconds ago
  const pg = await show(null, { now: START - 1000, url: '/boxscore/' });
  const at = await pg.evaluate(async ([g, now]) => {
    const RealNow = Date.now; Date.now = () => now; window.fetch = async u => ({ ok: true, json: async () => String(u).includes('schedule') ? { games: [] } : g });
    const see = behind => new Promise(ok => { const w = EotaLive.watch(x => { if (x) { w.stop(); ok([x.sides.home.score, x.latest && x.fb.last.after.phase, x.fb.sit.phase, x.events.length]); } }, { only: 'football', behindMs: () => behind }); });
    const out = [await see(0), await see(30000), await see(60000)]; Date.now = RealNow; return out;
  }, [g, now]);
  assert.deepEqual(at, [[7, 'ko', 'ko', 5], [6, 'try', 'try', 4], [0, 'scrim', 'scrim', 3]]); await pg.context().close();
});

test('a phone: no sideways scroll, at the live and final looks', async () => {
  for (const url of ['/boxscore/', '/#boxscore']) for (const meta of [clock(START + 60 * MIN, 125000), { status: 'final' }]) {
    const pg = await show(game(meta.status ? FULL : FULL.slice(0, -4), meta), { url, size: { width: 375, height: 800 } });
    assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), url);
    // The drives fit whole: how each ended is never off the side
    const fits = () => pg.locator('table.drv').evaluate(t => t.parentElement.clientWidth - t.scrollWidth);
    if (url === '/boxscore/') { assert.ok(await fits() >= 0, 'drives: ' + await fits());
      // and with a wide font, as on a phone that couldn't load ours
      await pg.addStyleTag({ content: '* { font-family: Verdana, "DejaVu Sans", sans-serif !important; }' }); assert.ok(await fits() >= 0, 'drives in a wide font: ' + await fits()); }
    await pg.done();
  }
});
test('a drive that ends on downs counts its last play', async () => {
  const at = (side, spot, more = {}) => play('fix', side, 'team', '', { data: { poss: side, phase: 'scrim', down: 1, dist: 10, spot, ...more } }), P = (side, data) => play('play', side, 'team', '', { data }), run = yds => P('home', { k: 'run', by: 'h3', yds }), Q = q => play('per', 'home', 'team', '', { data: { q } });
  const lod = P('home', { k: 'pen', pen: 'home', yds: 5, lod: true }), F = engine('football'), end = evs => F.replay({}, evs).plays.at(-1).out.end, OT = [Q('2Q'), Q('3Q'), Q('4Q'), Q('OT'), at('home', 75)];
  const downs = [at('home', 20), run(9), run(0), run(0), run(-4)], pen = [at('home', 30), run(9), run(0), run(0), lod], ot = [...OT, run(3), run(2), run(1), run(1)];
  assert.equal(end(downs), 25); assert.equal(end(pen), 34); assert.equal(end(ot), 82); assert.equal(end([...OT, run(3), run(2), run(1), lod]), 76);
  const { readFileSync } = await import('node:fs'), src = readFileSync(ROOT + 'boxscore/live.js', 'utf8'), a = src.indexOf('  const fbDriveOf = '), b = src.indexOf('  // How a drive that', a), FB_SCRIM = ['run', 'pass', 'inc', 'sack', 'int'];
  const driveOf = new Function('FB_SCRIM', 'fbKind', src.slice(a, b) + 'return fbDriveOf;')(FB_SCRIM, p => F.dataOf(p.e).k), yds = evs => { const r = F.replay({}, evs), d = driveOf(r.plays, { phase: '' }); return [d.side, d.yds]; };
  assert.deepEqual(yds(downs), ['home', 5]); assert.deepEqual(yds(pen), ['home', 4]); assert.deepEqual(yds(ot), ['home', 7]);
  for (const f of ['graphics/football-announcers.html', 'graphics/football-scorebug.html']) assert.ok(readFileSync(ROOT + f, 'utf8').includes('lp.out.end != null ? lp.out.end : lp.before.spot'), f);
});

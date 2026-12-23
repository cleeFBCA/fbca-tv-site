// The chance of winning (graphics/win-prob.js), and its chart on fbca.tv/boxscore.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, browser, open, json, sleep, engine, META, play, ballGame } from './lib.mjs';
import { tvView } from '../workers/stat-keeper/tv.js';

const W = engine('win-prob'), near = (got, want, by, what = '') => assert.ok(Math.abs(got - want) <= by, `${what} ${(100 * got).toFixed(1)}%, expected about ${100 * want}%`);
const vb = (h, a, { sets = [0, 0], serve = 'home', set = 1, best = 5, live = true } = {}) => W.volleyball({ bestOf: best }, { sets: { home: sets[0], away: sets[1] }, live, set, sc: { home: h, away: a }, serve });
const bb = (inn, half, o, on, h, a, innings = 7) => W.baseball({ innings }, { inn, top: half === 'top', o, bases: [on.includes(1), on.includes(2), on.includes(3)], score: { home: h, away: a } });
const fb = (d, left, o = {}) => W.football({ q: '4Q', phase: 'scrim', poss: 'home', down: 1, dist: 10, spot: 50, sc: { home: Math.max(0, d), away: Math.max(0, -d) }, ...o }, left, 2880);

test('volleyball: exact at the simple spots, and the same for both teams', () => {
  near(vb(0, 0, { live: false }), .5, 1e-9); near(vb(0, 0, { sets: [1, 0], live: false }), .6875, 1e-9); near(vb(0, 0, { sets: [2, 0], live: false }), .875, 1e-9); near(vb(0, 0, { sets: [1, 0], live: false, best: 3 }), .75, 1e-9);
  // Tied late, the serving team is a little behind, however long it goes on
  const s = 1 / 2.1; near(vb(14, 14, { sets: [2, 2], set: 5 }), s, 1e-9); near(vb(31, 31, { sets: [2, 2], set: 5 }), s, 1e-9);
  for (const [h, a] of [[0, 0], [12, 9], [24, 20], [27, 26]]) near(vb(h, a) + vb(a, h, { serve: 'away' }), 1, 1e-9, `${h}-${a}`);
  assert.equal(vb(0, 0, { sets: [3, 1] }), 1); assert.equal(vb(0, 0, { sets: [2, 3] }), 0);
});
test('volleyball: a set played out many times comes to the same number', () => {
  let x = 12345; const rnd = () => (x = x * 48271 % 2147483647) / 2147483647; let won = 0; const N = 60000;
  for (let i = 0; i < N; i++) { let h = 10, a = 12, sv = 'home'; while (!((h >= 15 || a >= 15) && Math.abs(h - a) >= 2)) { if (rnd() < (sv === 'home' ? .45 : .55)) { h++; sv = 'home'; } else { a++; sv = 'away'; } } if (h > a) won++; }
  near(vb(10, 12, { sets: [2, 2], set: 5 }), won / N, .01);
});
test('baseball: known situations, walk-offs and extra innings', () => {
  near(bb(1, 'top', 0, [], 0, 0), .5, .005); near(bb(7, 'top', 0, [], 3, 2), .79, .04); near(bb(7, 'bot', 0, [], 2, 2), .66, .04); near(bb(7, 'bot', 0, [1, 2, 3], 2, 3), .78, .06); near(bb(7, 'bot', 2, [], 2, 3), .08, .04);
  assert.equal(bb(7, 'bot', 0, [], 5, 4), 1); near(bb(7, 'top', 0, [], 2, 2), .5, .005); near(bb(11, 'bot', 1, [2], 4, 4), bb(7, 'bot', 1, [2], 1, 1), 1e-9, 'every extra inning is the same');
  assert.ok(bb(3, 'top', 0, [1, 2], 0, 0) < bb(3, 'top', 0, [], 0, 0)); assert.ok(bb(3, 'bot', 0, [3], 0, 0) > bb(3, 'bot', 2, [3], 0, 0)); assert.ok(bb(5, 'top', 0, [], 4, 2, 5) > bb(5, 'top', 0, [], 4, 2, 7), 'a 5-inning game is closer to over');
  for (let on = 0; on < 8; on++) for (const o of [0, 1, 2]) { const r = W.restOf(on, o); near(r.reduce((s, p) => s + p, 0), 1, 1e-6); }
  const runs = W.restOf(0, 0).reduce((s, p, i) => s + p * i, 0); assert.ok(runs > .7 && runs < 1, 'runs an inning: ' + runs);
});
test('baseball and softball: TAPPS run rules, and extra innings with no runner placed', () => {
  // (at the break itself it's 99-point-something until the crew presses Final)
  assert.ok(bb(6, 'top', 0, [], 12, 2) > .99); assert.ok(bb(5, 'bot', 2, [], 12, 2) > .998); assert.ok(bb(5, 'bot', 2, [], 2, 12) < .001); assert.ok(bb(5, 'bot', 0, [1, 2, 3], 2, 12) > 0, 'the home team still bats');
  assert.ok(bb(3, 'bot', 2, [], 15, 0) > .9999); for (const inn of [3, 5]) for (let d = 0; d < 20; d++) assert.ok(bb(inn, 'top', 1, [], d + 1, 0) >= bb(inn, 'top', 1, [], d, 0) - 1e-12, 'more runs never hurt');
  // A runner the crew put on second counts like any other
  assert.ok(bb(8, 'bot', 0, [2], 3, 3) > bb(8, 'bot', 0, [], 3, 3) + .05);
});
test('football: the score, the clock and the ball', () => {
  near(fb(0, 2880, { q: '1Q', phase: 'ko', poss: 'away', spot: 40 }), .52, .03); near(fb(7, 1440, { q: '2Q', phase: 'ko', poss: '' }), .72, .06); near(fb(3, 60), .97, .03); near(fb(-3, 60, { spot: 30 }), .2, .08); near(fb(21, 720), .99, .02);
  assert.ok(fb(0, 30, { spot: 80 }) > .7); assert.ok(fb(-4, 120, { spot: 90, dist: 10 }) > fb(-4, 120, { spot: 40 })); assert.ok(fb(0, 600, { down: 4, dist: 12, spot: 30 }) < fb(0, 600, { spot: 30 }));
  assert.equal(fb(1, 0), 1); assert.equal(fb(-1, 0), 0); assert.equal(fb(0, 0), .5);
  // The same for both teams, everywhere
  for (const left of [2400, 900, 100, 4]) for (const d of [-10, -3, 0, 6]) for (const phase of ['scrim', 'ko', 'try']) near(fb(d, left, { phase, spot: 70 }) + fb(-d, left, { phase, spot: 70, poss: 'away' }), 1, 1e-9, phase + ' ' + d + ' ' + left);
});
test('a game the visitors win is over on the last out, not tied in an inning that won\'t be played', () => {
  const T = acts => W.track('baseball', engine('baseball'), META, ballGame(acts)), out = n => Array(n).fill({ k: 'pa', code: 'K' }), hr = { k: 'pa', code: 'HR' };
  let t = T([hr, ...out(42)]); assert.equal(t.pNow, 0); assert.equal(t.pts.at(-2).p, 0); assert.ok(t.pts.at(-3).p > 0);
  t = T([...Array(10).fill(hr), ...out(30)]); assert.equal(t.pNow, 0, 'the 10-run rule after 5'); t = T([...Array(10).fill(hr), ...out(24)]); assert.ok(t.pNow > 0, 'not after 4');
  t = T(out(42)); near(t.pNow, .5, .005, 'tied: extra innings'); t = T([hr, ...out(42), { k: 'pa', code: '1B' }]); assert.ok(t.pNow > 0, 'the crew went on after all');
});
test('football: going for two', () => {
  const t = (q, d, left = 0, o = {}) => fb(d, left, { q, phase: 'try', spot: 97, ...o });
  near(t('4Q', -2), .21, 1e-9, 'down 2, no time: 42% to tie, then even'); near(t('4Q', 0), .875, 1e-9, 'tied: a miss still leaves overtime'); near(t('4Q', -1), .42, 1e-9, 'down 1: better to win it than tie it'); near(t('2OT', -2, 0, { otn: 1 }), .21, 1e-9); near(t('2OT', 0, 0, { otn: 1 }), .71, 1e-9, 'the 2nd overtime has no kick'); near(t('OT', 0, 0, { otn: 1 }), .875, 1e-9);
  assert.ok(fb(-8, 20, { spot: 95 }) > .08);
});
test('the run tables are the ones worked out', async () => { const { tables, runsAnInning } = await import('./tools/run-tables.mjs'); tables().forEach((t, i) => { const r = W.restOf(i % 8, Math.floor(i / 8)); t.forEach((v, k) => assert.ok(Math.abs(v / 1e7 - r[k]) < 3e-7)); }); near(runsAnInning(), .79, .02); });
test('volleyball: a new set with no points yet has its own label', () => { const t = W.track('volleyball', engine('volleyball'), META, [...VOLLEY, lineup('home'), lineup('away'), play('set', 'away', 'team', '', { data: { n: 2 } })]); assert.deepEqual(t.marks, [[0, 25, 'Set 1'], [25, 65, 'Set 2']]); });
test('football: at halftime the last drive is over', () => {
  const evs = [P('away', { k: 'ko', yds: 60, res: 'tb' }), Q('2Q'), play('fix', 'home', 'team', '', { data: { poss: 'home', phase: 'scrim', down: 1, dist: 1, spot: 98 } }), P('home', { k: 'run', by: 'h3', yds: 1 })], T = s => W.track('football', engine('football'), { ...META, ...CLOCK(0) }, evs, { status: s, now: NOW });
  near(T('half').pNow, .5, 1e-9); assert.ok(T('').pNow > .5);
});
test('football: overtime goes by possessions', () => {
  const ot = (d, o = {}) => fb(d, 0, { q: 'OT', spot: 75, ...o }); near(ot(0), .5, .05); assert.ok(ot(-7, { otn: 1 }) < .35); assert.ok(ot(0, { otn: 1 }) > .8); assert.equal(ot(3, { phase: 'end', poss: '', otn: 2 }), 1); near(ot(0, { poss: '' }), .5, 1e-9); near(ot(0, { q: '3OT', phase: 'try', spot: 97 }), .5, .05);
});
test('odd or missing values never give anything but a chance from 0 to 1', () => {
  const ok = p => assert.ok(p >= 0 && p <= 1, String(p)), bad = [undefined, null, 'x', NaN, Infinity, -5, 1e30];
  for (const v of bad) { ok(W.volleyball({ bestOf: v }, { live: true, set: v, sc: { home: v, away: v }, sets: { home: v, away: 0 }, serve: v })); ok(W.baseball({ innings: v }, { inn: v, top: true, o: v, bases: v ? [v] : undefined, score: { home: v, away: v } })); ok(W.football({ q: '4Q', phase: 'scrim', poss: 'home', down: v, dist: v, spot: v, sc: { home: v, away: 1 } }, 500, 2880)); }
});

// ---------- The chart ----------
let site, b; before(async () => { site = await serve(); b = await browser(); }); after(async () => { await b.close(); site.close(); });
const NOW = Date.now(), K = n => Array(n).fill({ k: 'pa', code: 'K' }), CLOCK = (left, ago = 0) => ({ clockSrc: 'scorebug', clockAt: NOW - ago, clock: { run: false, startedAt: NOW - ago, base: left * 1000, len: 720000 } });
const lineup = s => play('lineup', s, 'team', '', { data: { order: [1, 2, 3, 4, 5, 6].map(i => s[0] + i), libs: [] } }), rally = s => play('pt', s, s[0] + 1, '', { data: { how: 'K' } });
const VOLLEY = [lineup('home'), lineup('away'), play('set', 'home', 'team', '', { data: { n: 1 } }), ...Array.from({ length: 25 }, () => rally('home'))];
const P = (side, data) => play('play', side, 'team', '', { data }), Q = q => play('per', 'home', 'team', '', { data: { q } }), FIELD = [P('away', { k: 'ko', yds: 60, res: 'tb' }), P('home', { k: 'run', by: 'h3', yds: 75 }), P('home', { k: 'xp', by: 'h9', res: 'good' })];
const show = async (sport, evs, meta = {}, url = '/boxscore/?game=' + sport) => {
  const st = { rev: 1, meta: { ...META, startedAt: NOW - 36e5, liveAt: NOW - 35e5, status: '', ...meta }, events: evs.map((e, i) => ({ ...e, at: NOW - 30e5 + i * 1000 })) };
  const p = await open(b, site, url, { size: { width: 375, height: 800 }, answer: async (r, u) => { if (u.includes('/state?game=')) { await json(r, u.endsWith('=' + sport) ? st : { rev: 0, meta: { startedAt: 0, names: { home: '', away: '' } }, events: [] }); return true; } if (u.includes('schedule.json')) { await json(r, { games: [{ id: 's', sport: sport[0].toUpperCase() + sport.slice(1), start: new Date(NOW - 36e5).toISOString(), opponent: 'TCS', homeAway: 'home' }] }); return true; } return false; } });
  await sleep(700); const chart = p.locator('.wpsec');
  const out = { p, n: await chart.count(), errors: p.errors, close: () => p.context().close() }; if (out.n) { out.pct = (await chart.locator('.wpr b').allInnerTexts()).map(parseFloat); out.text = (await chart.innerText()).replace(/\s+/g, ' '); out.marks = await chart.locator('.xl').allTextContents(); } return out;
};
test('the chart: volleyball', async () => { const c = await show('volleyball', VOLLEY); near(c.pct[1] / 100, .6875, .001); assert.match(c.text, /KILL|Kill/); assert.deepEqual(c.marks, ['Set 1']); assert.deepEqual(c.errors, []); await c.close(); });
test('the chart: baseball and softball', async () => {
  for (const s of ['baseball', 'softball']) { const c = await show(s, ballGame([...K(3), { k: 'pa', code: 'HR' }, ...K(2)])); assert.ok(c.pct[1] > 55 && c.pct[1] < 75, s + c.pct); near((c.pct[0] + c.pct[1]) / 100, 1, .002); assert.deepEqual(c.marks, ['1', '2', '3', '4', '5', '6', '7']); assert.deepEqual(c.errors, []); await c.close(); }
  const f = await show('baseball', ballGame([...K(3), { k: 'pa', code: 'HR' }, ...K(38)]), { status: 'final' }); assert.deepEqual(f.pct, [0, 100]); await f.close();
});
test('the chart: football goes by the shared clock', async () => {
  const early = await show('football', FIELD, CLOCK(600)), late = await show('football', [...FIELD, Q('2Q'), Q('3Q'), Q('4Q'), P('home', { k: 'ko', yds: 60, res: 'tb' })], CLOCK(60)); assert.ok(late.pct[1] > early.pct[1] + 15, `${early.pct} then ${late.pct}`); assert.deepEqual(late.marks, ['1st', '2nd', '3rd', '4th']); assert.deepEqual([...early.errors, ...late.errors], []); await early.close(); await late.close();
  // Between quarters the clock isn't shared for a moment: the chart stays
  const gap = await show('football', [...FIELD, Q('2Q')], { ...CLOCK(0), clockSrc: '' }); assert.equal(gap.n, 1); await gap.close();
  const half = await show('football', [...FIELD, Q('2Q'), P('home', { k: 'ko', yds: 60, res: 'tb' })], { ...CLOCK(0, 12e5), clockSrc: '', status: 'half' }); assert.equal(half.n, 1); await half.close();
  const ot = await show('football', [...FIELD, Q('2Q'), Q('3Q'), Q('4Q'), Q('OT'), P('away', { k: 'run', by: 'a3', yds: 3 })], {}); assert.deepEqual(ot.marks.at(-1), 'OT'); await ot.close();
  const done = await show('football', FIELD, { status: 'final' }); assert.deepEqual(done.pct, [0, 100]); await done.close();
});
test('no chart: football with no clock, soccer, before the first play, and the home page', async () => {
  for (const [s, evs, meta, url] of [['football', FIELD, {}], ['football', FIELD, CLOCK(300, 11 * 6e4)], ['soccer', [play('goal', 'home', 'h1', '1H', { min: '3' })], {}], ['volleyball', [], {}], ['baseball', [], { liveAt: 0 }], ['volleyball', VOLLEY, {}, '/#boxscore']]) { const c = await show(s, evs, meta, url); assert.equal(c.n, 0, s + ' ' + (url || '')); assert.deepEqual(c.errors, []); await c.close(); }
});
test('touching the chart shows that moment, and letting go goes back to now', async () => {
  const c = await show('volleyball', VOLLEY), svg = c.p.locator('.wpsec svg'); await svg.scrollIntoViewIfNeeded(); const r = await svg.boundingBox(), txt = async () => (await c.p.locator('.wpsec .wpr b').allInnerTexts()).map(parseFloat)[1], now = await txt();
  await c.p.mouse.move(r.x + 12, r.y + 40); await sleep(100); const then = await txt(); assert.ok(then < now, `${then} at the start, ${now} now`); await c.p.mouse.move(r.x + 12, r.y + r.height + 200); await sleep(150); assert.equal(await txt(), now); await c.close();
});

// ---------- The Roku feed ----------
test('Roku gets the same numbers, small enough for a TV chart, and app versions from before are left alone', () => {
  const evs = [...VOLLEY.slice(0, 3), ...Array.from({ length: 24 }, (_, i) => [rally('home'), rally('away')]).flat(), rally('home'), rally('home')], many = [...evs]; for (let n = 2; n <= 4; n++) many.push(lineup('home'), lineup('away'), play('set', 'home', 'team', '', { data: { n } }), ...Array.from({ length: 24 }, () => [rally('home'), rally('away')]).flat(), rally(n === 4 ? 'home' : 'away'), rally(n === 4 ? 'home' : 'away'));
  const check = (sport, events, meta = {}) => {
    const m = { ...META, liveAt: NOW - 1e6, status: '', ...meta }, v = tvView(sport, { meta: m, events }, NOW), c = v.chance; if (!c) return c;
    const T = W.track(sport, engine(sport === 'softball' ? 'baseball' : sport), m, events, { status: v.status, now: NOW });
    near(c.home / 100, T.pNow, .0006, sport); assert.equal(Math.round(10 * (c.home + c.away)), 1000); assert.ok(c.pts.length <= 160, sport + ' ' + c.pts.length); assert.equal(c.pts.at(-1)[1], c.home); assert.equal(v.win, null, 'win is basketball\'s, with its quarters');
    c.pts.forEach(([x, y], i) => { assert.ok(x >= 0 && x <= 100 && y >= 0 && y <= 100); if (i) assert.ok(x >= c.pts[i - 1][0]); }); assert.equal(c.marks[0][0], 0); assert.equal(c.marks.at(-1)[1], 100); c.marks.forEach(k => assert.equal(typeof k[2], 'string')); return c;
  };
  assert.equal(check('volleyball', evs).marks.length, 1); assert.equal(check('volleyball', many).marks.length, 4); assert.equal(check('softball', ballGame(K(9))).marks.length, 7); check('baseball', ballGame([...K(3), { k: 'pa', code: 'HR' }])); assert.deepEqual([check('football', FIELD, CLOCK(300)).marks.length, check('football', FIELD, { status: 'final' }).home], [4, 100]);
  assert.equal(check('football', FIELD), null, 'no clock'); assert.equal(check('volleyball', [], { liveAt: 0 }), null, 'pregame'); assert.ok(!('chance' in tvView('soccer', { meta: { ...META }, events: [play('goal', 'home', 'h1', '1H')] }, NOW)));
});

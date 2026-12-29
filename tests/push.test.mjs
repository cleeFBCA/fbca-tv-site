// What the Lock Screen banner is sent (workers/stat-keeper/push.js bannerState). The iPhone app's
// LiveActivityController.state() says the same things: keep the two in step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bannerState, thisGames, underWay, PUSH_GAMES } from '../workers/stat-keeper/push.js';
import { META, play } from './lib.mjs';

const NOW = Date.now(), CLOCK = (left, run = true) => ({ clockSrc: 'scorebug', clockAt: NOW, clock: { run, startedAt: NOW, base: left, len: 720000 } });
const at = (side, spot, more = {}) => play('fix', side, 'team', '', { data: { poss: side, phase: 'scrim', down: 1, dist: 10, spot, ...more } });
const P = (side, data) => play('play', side, 'team', '', { data }), Q = q => play('per', 'home', 'team', '', { data: { q } }), TO = side => play('to', side, 'team', '', { data: {} });
const banner = (events, meta = {}) => bannerState('football', { ...META, liveAt: NOW, ...meta }, events, NOW);
const TD = [at('home', 90), P('home', { k: 'run', by: 'h3', yds: 10 })], XP = P('home', { k: 'xp', by: 'h9', res: 'good' });

test('football is sent to phones', () => assert.ok(PUSH_GAMES.includes('football')));
test('football: started, a play, a touchdown and its extra point', () => {
  assert.equal(banner([]).lastPlay, 'Game start');
  let b = banner([at('home', 25), P('home', { k: 'run', by: 'h3', yds: 4 })], CLOCK(400000)); assert.match(b.lastPlay, /^#3 Home P3 rush for 4 yards/); assert.equal(b.lastPlaySide, 'home'); assert.equal(b.period, '1st');
  assert.equal(b.clockRunning, true); assert.equal(b.clockText, ''); assert.ok(Math.abs(b.clockRef + 978307200 - (NOW + 400000) / 1000) < .01);
  b = banner(TD); assert.equal(b.lastPlay, 'Touchdown: #3 Home P3 rush for 10 yards'); assert.equal(b.homeScore, 6);
  b = banner([...TD, XP]); assert.match(b.lastPlay, /^Extra point: #9 Home P9/); assert.equal(b.homeScore, 7);
});
test('football: a safety is the defense\'s, and a timeout says how many are left', () => {
  let b = banner([at('away', 2), P('away', { k: 'run', by: 'a2', yds: -2 })]); assert.match(b.lastPlay, /^Safety: #2 Away Q2/); assert.doesNotMatch(b.lastPlay, /SAFETY/); assert.equal(b.lastPlaySide, 'home'); assert.equal(b.homeScore, 2);
  b = banner([...TD, XP, TO('away')]); assert.equal(b.lastPlay, 'Timeout (2 left)'); assert.equal(b.lastPlaySide, 'away');
});
test('football: a stopped clock, one that has gone quiet, halftime and Final', () => {
  assert.equal(banner(TD, CLOCK(187000, false)).clockText, '3:07'); const old = CLOCK(187000); old.clockAt = NOW - 200000; const q = banner(TD, old); assert.equal(q.clockRunning, false); assert.equal(q.clockText, '');
  let b = banner([...TD, XP, Q('2Q')], { status: 'half' }); assert.equal(b.status, 'half'); assert.equal(b.clockText, 'Half');
  b = banner([...TD, XP, Q('2Q'), Q('3Q')], { status: 'half' }); assert.equal(b.status, ''); assert.equal(b.period, '3rd');
  b = banner([...TD, XP], { status: 'final', ...CLOCK(1000) }); assert.equal(b.clockRunning, false); assert.equal(b.clockText, 'Final');
});
test('football: overtime has no clock, and quarter starts and corrections are not plays', () => {
  const b = banner([...TD, XP, Q('2Q'), Q('3Q'), Q('4Q'), Q('OT'), Q('2OT')], CLOCK(300000)); assert.equal(b.period, '2OT'); assert.equal(b.clockRunning, false); assert.equal(b.clockText, ''); assert.match(b.lastPlay, /^Extra point/);
});
test('every sport fills the same fields, so any app version can draw it', () => {
  const keys = s => Object.keys(s).filter(k => k !== 'clockRef').sort(); const want = keys(bannerState('basketball', { ...META, liveAt: NOW }, [], NOW));
  for (const g of PUSH_GAMES) { const b = bannerState(g, { ...META, liveAt: NOW }, [], NOW); assert.deepEqual(keys(b), want, g); for (const k of ['homeScore', 'awayScore']) assert.ok(Number.isInteger(b[k])); for (const k of ['period', 'status', 'clockText', 'lastPlay', 'lastPlaySide']) assert.equal(typeof b[k], 'string'); }
});
test('football: a title the words already have isn\'t said twice', () => {
  let b = banner([...TD, P('home', { k: 'two', by: 'h3', how: 'run', res: 'good' })]); assert.match(b.lastPlay, /^Two-point try: /); assert.doesNotMatch(b.lastPlay, /try: Two-point/);
  b = banner([at('away', 5), P('away', { k: 'saf' })]); assert.match(b.lastPlay, /^Safety, /); assert.doesNotMatch(b.lastPlay, /Safety: Safety/);
});
test('the last game\'s plays, left in this one, are not on the banner', () => {
  const start = NOW - 600000, m = { ...META, liveAt: NOW }, two = (id, at) => ({ ...play('m2', 'home', 'h1', '1Q'), id, at });
  const evs = [...Array(25)].map((_, i) => two('o' + i, NOW - 72 * 36e5)).concat(two('n', NOW));
  assert.equal(bannerState('basketball', m, thisGames('basketball', evs, start), NOW).homeScore, 2); assert.equal(thisGames('basketball', evs, 0).length, 26);
  const e = (id, at, inn, home, away) => ({ id, at, type: 'pa', period: 'T' + inn, side: 'away', player: 'a1', data: { r: 'HR', runs: [{ id: 'a1' }], sit: { inn, top: true, score: { home, away } } } });
  const b = bannerState('baseball', m, thisGames('baseball', [e('o', NOW - 72 * 36e5, 7, 2, 9), e('n', NOW, 7, 2, 10)], start), NOW); assert.deepEqual([b.homeScore, b.awayScore, b.clockText], [0, 1, '▲ 1st']);
});
test('setting a game up doesn\'t start it', () => {
  assert.equal(underWay('football', [at('home', 40)]).length, 0); assert.equal(underWay('volleyball', [play('lineup', 'home')]).length, 0); assert.equal(underWay('volleyball', [play('set', 'home')]).length, 1); assert.equal(underWay('football', TD).length, 1); assert.equal(underWay('basketball', [play('m2', 'home')]).length, 1);
});

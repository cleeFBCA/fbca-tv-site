// The rules of graphics/crew-reminders.js: when the stat keeper pages remind the crew to press Final and New Game.
// Run: node --test tests/crew-reminders.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const ctx = vm.createContext({ console, Intl, URL });
ctx.window = ctx;
for (const f of ['baseball.js', 'crew-reminders.js']) vm.runInContext(read('graphics/' + f), ctx);
const R = ctx.EotaCrew, BB = ctx.EotaBaseball;

const MIN = 60000;
const at = (day, time) => Date.parse(`${day}T${time}:00-06:00`); // January: Central is 6 hours behind
const sched = (id, sport, start, more = {}) => ({ id, sport, start, opponent: 'Second Baptist School', homeAway: 'home', ...more });
// The two doubleheaders, as in schedule.json when this was written
const JAN18 = [sched('gs', 'Girls Soccer', '2027-01-18T17:00:00-06:00', { opponent: 'St. Joseph High School Victoria' }), sched('bs', 'Boys Soccer', '2027-01-18T19:00:00-06:00', { opponent: 'St. Joseph High School Victoria' })];
const JAN22 = [sched('gb', 'Girls Basketball', '2027-01-22T18:00:00-06:00'), sched('bb', 'Boys Basketball', '2027-01-22T19:30:00-06:00')];
const T18 = t => at('2027-01-18', t), T22 = t => at('2027-01-22', t);

const play = t => ({ id: 'e' + t, type: 'x', at: t });
const game = (sport, period, home, away, last, meta = {}, more = {}) => ({
  sport, period, score: { home, away }, events: last ? [play(last - 30 * MIN), play(last)] : [], finalHere: sport !== 'basketball',
  meta: { gameId: 'g1', startedAt: last ? last - 100 * MIN : 0, status: '', ...meta }, ...more
});
// The scorebug's clock, checked in `ago` ms before now
const clock = (now, base, run = false, ago = 1000) => ({ clockSrc: 'scorebug', clockAt: now - ago, clock: { run, startedAt: now - ago, base } });
const words = r => r && R.wordsOf(r);
const NOW = T22('19:10');
const bball = (period, h, a, meta, last = NOW - 5000) => game('basketball', period, h, a, last, meta);

test('basketball: 0:00 of the 4th or an overtime, not tied, on the scorebug\'s clock', () => {
  assert.equal(R.looksOver(bball('4Q', 50, 48, clock(NOW, 0)), NOW), 'clock');
  assert.equal(R.looksOver(bball('OT2', 60, 58, clock(NOW, 0)), NOW), 'clock');
  assert.equal(R.looksOver(bball('4Q', 50, 50, clock(NOW, 0)), NOW), null, 'tied: overtime next');
  assert.equal(R.looksOver(bball('3Q', 50, 48, clock(NOW, 0)), NOW), null);
  assert.equal(R.looksOver(bball('4Q', 50, 48, clock(NOW, 12000)), NOW), null, 'time left');
  assert.equal(R.looksOver(bball('4Q', 50, 48, clock(NOW, 12000, true)), NOW), null, 'running');
  assert.equal(R.looksOver(bball('4Q', 50, 48, { ...clock(NOW, 0), status: 'final' }), NOW), null, 'final already');
  assert.equal(R.looksOver(bball('4Q', 50, 48, { ...clock(NOW, 0), practice: true }), NOW), null, 'a practice');
  assert.match(words(R.remind(bball('4Q', 50, 48, clock(NOW, 0)), [], NOW)), /^This game looks over: press Final on the scorebug\.$/);
});

test('no clock, or one that has gone quiet: 20 minutes with no play in the last period', () => {
  const g = (ago, meta, p = '4Q') => bball(p, 50, 48, meta, NOW - ago * MIN);
  assert.equal(R.looksOver(g(19), NOW), null);
  assert.equal(R.looksOver(g(20), NOW), 'quiet');
  assert.equal(R.looksOver(g(40, {}, '3Q'), NOW), null);
  assert.equal(R.looksOver(g(5, clock(NOW, 0, false, 200000)), NOW), null, 'an old 0:00 is not a clock to go on');
  assert.equal(R.looksOver(g(20, clock(NOW, 0, false, 200000)), NOW), 'quiet');
  assert.equal(R.looksOver(g(30, clock(NOW, 95000)), NOW), null, 'the live clock has time left');
});

test('soccer: past full time and stopped, not in a shootout', () => {
  const s = (p, h, a, meta, ago = 1) => game('soccer', p, h, a, NOW - ago * MIN, { halfMin: 40, otMin: 10, ...meta });
  assert.equal(R.looksOver(s('2H', 2, 1, clock(NOW, 40 * MIN)), NOW), 'clock');
  assert.equal(R.looksOver(s('2H', 2, 1, clock(NOW, 41 * MIN, true)), NOW), null, 'stoppage time, still running');
  assert.equal(R.looksOver(s('2H', 2, 1, clock(NOW, 39 * MIN)), NOW), null);
  assert.equal(R.looksOver(s('1H', 2, 1, clock(NOW, 40 * MIN)), NOW), null);
  assert.equal(R.looksOver(s('OT1', 1, 1, clock(NOW, 10 * MIN)), NOW), null, 'the second overtime is next');
  assert.equal(R.looksOver(s('OT2', 2, 1, clock(NOW, 10 * MIN)), NOW), 'clock');
  assert.equal(R.looksOver(s('SO', 1, 1, clock(NOW, 10 * MIN)), NOW), null, 'a shootout under way');
  assert.equal(R.looksOver(s('SO', 1, 1, clock(NOW, 10 * MIN), 25), NOW), 'quiet');
  assert.match(words(R.remind(s('2H', 1, 1, clock(NOW, 40 * MIN)), [], NOW)), /tied 1-1: mark it Final, unless there's overtime or a shootout/);
  // Run by hand on this page: never used to call the game over, but a game with time running isn't over
  const hand = (base, run) => ({ clockSrc: '', clock: { run, startedAt: NOW, base } });
  assert.equal(R.looksOver(s('2H', 2, 1, hand(41 * MIN, false)), NOW), null);
  assert.equal(R.looksOver(s('2H', 2, 1, hand(30 * MIN, true), 25), NOW), null);
  assert.equal(R.looksOver(s('2H', 2, 1, hand(41 * MIN, false), 25), NOW), 'quiet');
});

test('volleyball and football', () => {
  const v = decided => game('volleyball', 'S4', 3, 1, NOW, {}, { decided });
  assert.equal(R.looksOver(v(false), NOW), null);
  assert.equal(R.looksOver(v(true), NOW), 'won');
  assert.match(words(R.remind(v(true), [], NOW)), /^This match looks over: mark it Final\?$/);
  const f = (q, h, a, ago, meta, decided) => game('football', q, h, a, NOW - ago * MIN, meta, { decided });
  assert.equal(R.looksOver(f('4Q', 21, 14, 5), NOW), null);
  assert.equal(R.looksOver(f('4Q', 21, 14, 20), NOW), 'quiet');
  assert.equal(R.looksOver(f('4Q', 21, 21, 40), NOW), null, 'tied: overtime next');
  assert.equal(R.looksOver(f('4Q', 21, 14, 0, clock(NOW, 0)), NOW), 'clock', 'if the football scorebug ever shares its clock');
  assert.equal(R.looksOver(f('OT', 28, 21, 0, {}, true), NOW), 'won');
  assert.equal(R.looksOver(f('OT', 28, 21, 30, {}, false), NOW), null, 'the other team still has its possession');
});

test('baseball and softball: the engine\'s innings', () => {
  let n = 0;
  const id = () => 'b' + (++n), K = { k: 'pa', code: 'K' }, HR = { k: 'pa', code: 'HR' }, outs = k => Array(k).fill(K);
  const over = (acts, innings = 7) => {
    const meta = { innings, rosters: { home: [], away: [] } }, evs = [];
    for (const a of acts) evs.push(BB.apply(meta, BB.current(evs), a, id, NOW));
    return R.ballOver(meta, BB.current(evs), evs);
  };
  assert.equal(over([...outs(3), HR, ...outs(35)]), false, 'home ahead, visitors still batting in the 7th');
  assert.equal(over([...outs(3), HR, ...outs(36)]), true, 'home ahead after the top of the 7th');
  assert.equal(over(outs(42)), false, 'tied after 7');
  assert.equal(over([HR, ...outs(41)]), false, 'the bottom of the 7th is on');
  assert.equal(over([HR, ...outs(42)]), true, 'visitors win in 7');
  assert.equal(over([...outs(39), HR]), true, 'a walk-off');
  assert.equal(over([...outs(42), HR]), false, 'visitors lead in the top of the 8th');
  assert.equal(over([...outs(42), HR, ...outs(6)]), true, 'visitors win in 8');
  assert.equal(over([HR, ...outs(30)], 5), true, 'a 5-inning game');
  assert.equal(over([]), false);
});

test('January 18, 2027: girls, then boys, on the same soccer stat keeper', () => {
  const girls = (last, meta) => game('soccer', '2H', 2, 1, last, { startedAt: T18('16:30'), liveAt: T18('17:01'), ...meta });
  // Being played in the hour before the boys: nothing
  assert.equal(R.remind(girls(T18('18:14')), JAN18, T18('18:15')), null);
  // Over, not marked: Final first
  const first = R.remind(girls(T18('18:44'), clock(T18('18:45'), 40 * MIN)), JAN18, T18('18:45'));
  assert.equal(words(first), 'The next game starts at 7:00 (Boys Soccer vs St. Joseph Victoria): mark this one Final first.');
  assert.deepEqual([...first.acts], ['final']);
  // Marked final: New Game
  const next = R.remind(girls(T18('18:44'), { status: 'final' }), JAN18, T18('18:47'));
  assert.equal(words(next), 'The next game starts at 7:00 (Boys Soccer vs St. Joseph Victoria): press New Game.');
  assert.deepEqual([...next.acts], ['new']);
  // Just begun: said again, with a new key
  const begun = R.remind(girls(T18('18:44'), { status: 'final' }), JAN18, T18('19:05'));
  assert.match(words(begun), /^The next game started at 7:00/);
  assert.notEqual(begun.key, next.key);
  assert.equal(R.remind(girls(T18('18:44'), { status: 'final' }), JAN18, T18('19:31')), null, 'half an hour on');
  assert.equal(R.remind(girls(T18('17:40'), { status: 'final' }), JAN18, T18('17:59')), null, 'more than an hour before');
  // The girls running past 7: still theirs, nothing said while it's played
  assert.equal(R.remind(girls(T18('19:04')), JAN18, T18('19:05')), null);
  // New Game pressed for the boys: nothing, before and after it starts
  assert.equal(R.remind(game('soccer', '1H', 0, 0, 0, { startedAt: T18('18:50') }), JAN18, T18('18:55')), null);
  assert.equal(R.remind(game('soccer', '1H', 1, 0, T18('19:10'), { startedAt: T18('18:50'), liveAt: T18('19:00') }), JAN18, T18('19:11')), null);
});

test('January 22, 2027: girls, then boys, on the same basketball stat keeper', () => {
  const girls = (now, meta) => game('basketball', '4Q', 41, 38, T22('19:14'), { startedAt: T22('17:30'), liveAt: T22('18:00'), ...meta });
  const now = T22('19:15');
  const live = R.remind(girls(now, clock(now, 0)), JAN22, now);
  assert.equal(words(live), 'The next game starts at 7:30 (Boys Basketball vs Second Baptist): press Final on the scorebug first.');
  assert.deepEqual([...live.acts], [], 'the scorebug is there: Final comes first');
  const off = R.remind(girls(T22('19:35')), JAN22, T22('19:35'));
  assert.deepEqual([...off.acts], ['new'], 'the scorebug is off: New Game is the way on');
  assert.match(words(R.remind(girls(now, { status: 'final' }), JAN22, now)), /7:30 \(Boys Basketball vs Second Baptist\): press New Game\.$/);
});

test('the schedule file itself is read the same way (both doubleheaders, while they are in it)', () => {
  const games = JSON.parse(read('schedule.json')).games;
  for (const [sport, a, b] of [['soccer', '2027-01-18T17:00:00-06:00', '2027-01-18T19:00:00-06:00'], ['basketball', '2027-01-22T18:00:00-06:00', '2027-01-22T19:30:00-06:00']]) {
    const g1 = Date.parse(a), g2 = Date.parse(b), now = g2 - 10 * MIN;
    if (![a, b].every(t => games.some(x => x.start === t && !x.status))) continue; // moved, or a new season's file
    const r = R.remind(game(sport, sport === 'soccer' ? '2H' : '4Q', 3, 1, now - 5 * MIN, { startedAt: g1 - 30 * MIN, status: 'final' }), games, now);
    assert.match(words(r), /press New Game/);
  }
});

test('a game left from an earlier day', () => {
  const old = (meta, period = '3Q') => game('basketball', period, 20, 10, at('2027-01-15', '19:00'), { startedAt: at('2027-01-15', '17:30'), ...meta });
  const now = T22('17:20');
  assert.match(words(R.remind(old({ status: 'final' }), JAN22, now)), /starts at 6:00 \(Girls Basketball.*press New Game/);
  assert.match(words(R.remind(old({}), JAN22, now)), /Final on the scorebug first/);
  assert.equal(R.remind(old({ status: 'final' }), JAN22, T22('16:59')), null, 'over an hour away');
  // Made the day before to enter the rosters, nothing in it: it is the next game
  assert.equal(R.remind(game('basketball', '1Q', 0, 0, 0, { startedAt: at('2027-01-21', '15:00') }), JAN22, now), null);
});

test('a practice: never Final, but New Game when a scheduled game is near', () => {
  const p = game('soccer', '2H', 2, 1, T18('16:20'), { startedAt: T18('16:00'), practice: true, ...clock(T18('16:21'), 40 * MIN) });
  assert.equal(R.remind(p, [], T18('17:00')), null);
  assert.equal(R.remind(p, JAN18, T18('15:59')), null);
  const r = R.remind(p, JAN18, T18('16:21'));
  assert.equal(words(r), 'The next game starts at 5:00 (Girls Soccer vs St. Joseph Victoria): this is a practice, so press New Game.');
  assert.deepEqual([...r.acts], ['new']);
  assert.ok(R.remind(game('soccer', '1H', 0, 0, 0, { startedAt: T18('16:00'), practice: true }), JAN18, T18('16:21')), 'even with nothing in it');
});

test('cancelled, postponed, other sports, no schedule', () => {
  const g = game('soccer', '2H', 2, 1, T18('18:40'), { startedAt: T18('16:30'), status: 'final' }), now = T18('18:45');
  for (const status of ['cancelled', 'canceled', 'Postponed']) assert.equal(R.remind(g, [JAN18[0], { ...JAN18[1], status }], now), null);
  assert.equal(R.remind(g, [JAN18[0], { ...JAN18[1], sport: 'Boys Basketball' }], now), null);
  for (const none of [[], null, undefined]) assert.equal(R.remind(g, none, now), null);
  assert.equal(R.vsOf({ opponent: 'TBD' }), '');
  assert.equal(R.vsOf({ opponent: 'Houston Christian High School', homeAway: 'away' }), ' at Houston Christian');
});

test('Not yet: the key stays while nothing changes, and moves on when something does', () => {
  const k = (p, h, a, now) => R.remind(bball(p, h, a, clock(now, 0), now - 5000), [], now).key;
  assert.equal(k('4Q', 50, 48, NOW), k('4Q', 50, 48, NOW + 5 * MIN));
  assert.notEqual(k('4Q', 50, 48, NOW), k('4Q', 50, 49, NOW), 'a free throw after the buzzer');
  assert.notEqual(k('4Q', 50, 48, NOW), k('OT', 50, 48, NOW));
});

test('times are Central, summer and winter', () => {
  assert.equal(R.timeText(Date.parse('2027-01-18T19:00:00-06:00')), '7:00');
  assert.equal(R.timeText(Date.parse('2027-04-10T00:30:00Z')), '7:30');
});

// ---------- From the code review, December 2026 ----------
{
  const T0 = Date.parse('2027-02-22T19:00:00-06:00'), ev = (ago, type = 'm2') => ({ id: 'x' + ago, type, side: 'home', at: T0 - ago * 60000 });
  const G = (sport, period, home, away, more = {}) => ({ sport, period, score: { home, away }, meta: { gameId: 'g', status: '', startedAt: T0 - 9e6, ...more.meta }, events: more.events || [ev(90), ev(more.ago || 1)], finalHere: true, decided: !!more.decided });
  const C = (base, ago = 0, src = 'scorebug') => ({ clockSrc: src, clockAt: T0 - ago * 60000, clock: { run: false, startedAt: T0 - ago * 60000, base, len: 720000 } });
  const K = R;
  test('football: the scorebug on FINAL still counts as the clock run out, and last quarter\'s 0:00 doesn\'t', () => {
    assert.equal(K.looksOver(G('football', '4Q', 21, 14, { meta: C(0, 0, '') }), T0), 'clock');
    assert.equal(K.looksOver(G('football', '4Q', 21, 14, { meta: C(0, 6, ''), events: [ev(90), ev(2, 'per'), ev(1)] }), T0), null);
  });
  test('baseball and softball: a run rule is over, and a long quiet spell asks', () => {
    const sit = (inn, top, home, away) => ({ inn, top, score: { home, away } }), lob = [{ type: 'pa', data: { lob: 0 } }];
    assert.equal(K.ballOver({ innings: 7 }, sit(6, true, 1, 12), lob), true); assert.equal(K.ballOver({ innings: 7 }, sit(5, false, 12, 1), lob), true); assert.equal(K.ballOver({ innings: 7 }, sit(5, true, 12, 1), lob), false); assert.equal(K.ballOver({ innings: 7 }, sit(4, true, 16, 0), lob), true); assert.equal(K.ballOver({ innings: 7 }, sit(6, true, 1, 10), lob), false);
    assert.equal(K.looksOver(G('softball', 'T5', 6, 2, { ago: 21 }), T0), 'quiet'); assert.equal(K.looksOver(G('softball', 'T5', 6, 2, { ago: 5 }), T0), null); assert.equal(K.looksOver(G('softball', 'T5', 2, 2, { ago: 40 }), T0), null);
  });
  test('a scorebug left open with a little time on its clock doesn\'t hide the reminders', () => {
    assert.equal(K.looksOver(G('basketball', '4Q', 41, 38, { meta: C(400) }), T0), 'clock'); assert.equal(K.looksOver(G('basketball', '4Q', 41, 38, { meta: C(30000), ago: 25 }), T0), 'clock'); assert.equal(K.looksOver(G('basketball', '4Q', 41, 38, { meta: C(30000), ago: 2 }), T0), null);
    const next = [{ id: 'f', sport: 'Girls Basketball', start: new Date(T0 - 84e5).toISOString() }, { id: 'n', sport: 'Boys Basketball', start: new Date(T0 + 6e5).toISOString() }]; assert.match(K.remind(G('basketball', '4Q', 41, 38, { meta: C(95000), ago: 25 }), next, T0).text, /Final first/); assert.equal(K.remind(G('basketball', '2Q', 20, 18, { meta: { ...C(0), status: 'half' }, ago: 25 }), next, T0), null, 'a long halftime');
  });
  test('soccer: a shootout has no clock', () => assert.equal(K.looksOver(G('soccer', 'SO', 1, 1, { meta: C(0), ago: 25 }), T0), 'quiet'));
}

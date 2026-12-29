// The rules every page and server shares: graphics/baseball.js, volleyball.js and football.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engine, play, META, ballGame } from './lib.mjs';

test('baseball: a half ends with the third out, however it was made', () => {
  const BB = engine('baseball'), K = { k: 'pa', code: 'K' };
  const a = ballGame([K, K, K]); assert.equal(BB.current(a).top, false); assert.equal(a.at(-1).data.lob, 0);
  const b = ballGame([K, K, { k: 'pa', code: '1B' }, { k: 'br', code: 'CS', runner: 0 }]); assert.equal(BB.current(b).top, false); assert.ok(b.at(-1).data.lob != null);
  const c = ballGame([{ k: 'pa', code: 'HR' }]); assert.deepEqual(BB.current(c).score, { home: 0, away: 1 });
});
// Left at 9-2 in the 7th, and the crew goes on in it without New Game (the apps test the same plays)
const CARRIED = (t, e = (id, at, type, period, inn, home, away) => ({ id, at, type, period, side: 'away', player: 'a1', data: { r: 'HR', runs: [{ id: 'a1' }], sit: { inn, top: true, score: { home, away } } } })) =>
  [e('old', t - 72 * 36e5, 'pa', 'T7', 7, 2, 9), e('hr', t, 'pa', 'T7', 7, 2, 10), e('fix', t + 1, 'fix', 'T7', 1, 0, 1), e('hr2', t + 2, 'pa', 'T1', 1, 0, 2)];
test('baseball: with the last game left out, the inning and score are counted from where it left off, until corrected', () => {
  const BB = engine('baseball'), evs = CARRIED(1e12), text = evs.map(e => ({ ...e, data: JSON.stringify(e.data) })), was = JSON.stringify(evs);
  for (const list of [evs, text]) { const e = BB.from(list, 1e12), sit = x => BB.dataOf(x).sit;
    assert.deepEqual(e.map(x => [x.id, x.period, sit(x).inn, sit(x).score.away, sit(x).score.home]), [['hr', 'T1', 1, 1, 0], ['fix', 'T1', 1, 1, 0], ['hr2', 'T1', 1, 2, 0]]);
    assert.deepEqual(BB.compute({}, e).line.away, [2]); }
  assert.equal(JSON.stringify(evs), was); assert.deepEqual(BB.from(evs.slice(1), 1e12), evs.slice(1));
});
test('volleyball: a corrected score ends a set, and reopens one', () => {
  const V = engine('volleyball'), start = [play('set', 'home', 'team', '', { data: { n: 1 } })];
  const won = [...start, play('fix', 'home', 'team', '', { data: { sc: { home: 25, away: 23 } } })]; assert.deepEqual(V.replay({}, won).sets, { home: 1, away: 0 });
  const back = [...won, play('fix', 'home', 'team', '', { data: { sc: { home: 24, away: 23 } } })]; const s = V.replay({}, back); assert.deepEqual(s.sets, { home: 0, away: 0 }); assert.ok(s.live);
});
test('football: overtime, a loss of down on 4th ends the possession', () => {
  const F = engine('football'), q = v => play('per', 'home', 'team', '', { data: { q: v } }), evs = [q('2Q'), q('3Q'), q('4Q'), q('OT'), play('fix', 'home', 'team', '', { data: { poss: 'home', phase: 'scrim', down: 4, dist: 10, spot: 75 } }), play('play', 'home', 'team', '', { data: { k: 'pen', pen: 'home', yds: 5, lod: true } })], s = F.replay(META, evs).sit;
  assert.equal(s.poss, 'away'); assert.equal(s.spot, 75); assert.equal(s.down, 1); assert.equal(s.otn, 1);
});
test('football: the score comes from the plays that are left', () => {
  const F = engine('football');
  const td = side => [play('fix', side, 'team', '1Q', { data: { poss: side, phase: 'scrim', down: 1, dist: 10, spot: 90 } }), play('play', side, 'team', '1Q', { data: { k: 'run', yds: 10 } })];
  const a = td('home'), wrong = td('home'), b = td('away');
  assert.deepEqual(F.replay(META, [...a, ...wrong, ...b]).sit.sc, { home: 12, away: 6 }); assert.deepEqual(F.replay(META, [...a, ...b]).sit.sc, { home: 6, away: 6 });
});
test('football: a kick to a team whose name starts with The', () => {
  const F = engine('football'), names = { home: 'FBCA', away: 'The Woodlands' };
  const say = (side, at) => { const r = F.replay(META, [play('fix', side, 'team', '1Q', { data: { poss: side, phase: 'scrim', down: 4, dist: 10, spot: 40 } }), play('play', side, 'team', '1Q', { data: { k: 'punt', at, res: 'fc' } })]).plays[1];
    return F.describe(r.e, r.before, r.after, () => '', names); };
  assert.equal(say('home', 20), 'FBCA punt 40 yards to The Woodlands 20, fair catch'); assert.equal(say('away', 20), 'The Woodlands punt 40 yards to the FBCA 20, fair catch');
  assert.equal(say('away', 55), 'The Woodlands punt 5 yards to The Woodlands 45, fair catch'); assert.equal(say('home', 50), 'FBCA punt 10 yards to the 50, fair catch');
});

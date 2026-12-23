// The stat keeper's server, on this computer: what's kept after Final, and changes made at the same moment.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { worker, engine } from './lib.mjs';
import { finishedBeforeNext, scheduledNow } from '../workers/stat-keeper/push.js';

let w, games = [];
const sched = http.createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ games })); });
before(async () => { await new Promise(ok => sched.listen(0, '127.0.0.1', ok)); w = await worker('stat-keeper', { STAT_KEY: 'test-key', SCHEDULE_URL: `http://127.0.0.1:${sched.address().port}/` }); });
after(async () => { sched.close(); if (w) await w.stop(); });
const get = async (g, path) => (await fetch(`${w.base}${path}?game=${g}`)).json();
const post = async (g, path, b, key = 'test-key') => { const r = await fetch(`${w.base}${path}?game=${g}`, { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, d: await r.json().catch(() => null) }; };
const gameId = async g => (await get(g, '/state')).meta.gameId;

test('a change needs the key', async () => {
  const id = await gameId('soccer'); assert.equal((await post('soccer', '/meta', { gameId: id, meta: { names: { home: 'X', away: 'Y' } } }, 'wrong')).status, 401);
  assert.notEqual((await get('soccer', '/state')).meta.names.home, 'X');
});
test('football: plays undone after Final change Past games and the records', async () => {
  const F = engine('football'), g = 'football', id = await gameId(g), evs = []; let n = 0;
  await post(g, '/meta', { gameId: id, meta: { names: { home: 'FBCA', away: 'TCS' }, records: { home: { overall: '5-3' }, away: { overall: '4-4' } } } });
  const add = (side, type, data) => { const e = { id: 'fbplay' + String(++n).padStart(3, '0'), side, player: 'team', type, period: '1Q', at: Date.now() + n, data }; evs.push(e); e.data = { ...data, sit: structuredClone(F.replay({}, evs).sit) }; return e; };
  const td = side => [add(side, 'fix', { poss: side, phase: 'scrim', down: 1, dist: 10, spot: 90 }), add(side, 'play', { k: 'run', yds: 10 })];
  td('home'); const wrong = td('home'), last = td('away'); add('away', 'to', {});
  await post(g, '/events', { gameId: id, events: evs }); await post(g, '/undo', { gameId: id, ids: [wrong[1].id] });
  await post(g, '/meta', { gameId: id, meta: { status: 'final', score: { home: 6, away: 6 } } });
  const kept = async () => [(await get(g, '/archive')).games[0].score, (await get(g, '/state')).meta.recordsAfter.home.overall];
  assert.deepEqual(await kept(), [{ home: 6, away: 6 }, '5-3-1']);
  await post(g, '/undo', { gameId: id, ids: [wrong[0].id] }); assert.deepEqual(await kept(), [{ home: 6, away: 6 }, '5-3-1'], 'an old score must not come back');
  await post(g, '/undo', { gameId: id, ids: [last[1].id] }); assert.deepEqual(await kept(), [{ home: 6, away: 0 }, '6-3']);
});
test('football is on the Roku feed, by name and as the latest game', async () => {
  await post('football', '/events', { gameId: await gameId('football'), events: [{ id: 'fblatest1', side: 'home', player: 'team', type: 'to', period: '1Q', at: Date.now() + 30000, data: {} }] });
  for (const g of ['football', 'auto']) { const v = await (await fetch(`${w.base}/tv?game=${g}`)).json(); assert.deepEqual([v.ok, v.sport, v.status, v.home.score, v.away.score], [true, 'football', 'final', 6, 0], g); }
});
test('basketball keeps the final score its scorebug sent', async () => {
  const g = 'basketball', id = await gameId(g), ev = i => ({ id: 'bbplay00' + i, side: 'home', player: 'team', type: 'm2', period: '4Q', at: Date.now() + i });
  await post(g, '/events', { gameId: id, events: [ev(1), ev(2)] }); await post(g, '/meta', { gameId: id, meta: { status: 'final', score: { home: 40, away: 38 } } }); await post(g, '/undo', { gameId: id, ids: ['bbplay002'] });
  assert.deepEqual((await get(g, '/archive')).games[0].score, { home: 40, away: 38 });
});
test('a logo and a name saved at the same moment are both kept', async () => {
  const g = 'soccer', id = await gameId(g);
  for (let i = 0; i < 8; i++) {
    const png = 'data:image/png;base64,' + Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('logo' + i)]).toString('base64');
    const [logo] = await Promise.all([post(g, '/logo', { gameId: id, side: 'home', png }), post(g, '/meta', { gameId: id, meta: { names: { home: 'Team ' + i, away: 'Y' } } })]);
    const m = (await get(g, '/state')).meta; assert.equal(m.names.home, 'Team ' + i); if (logo.status === 200) assert.ok(m.logos.home);
  }
});

const T = (time, day = 18) => Date.parse(`2027-01-${day}T${time}:00-06:00`), S = (sport, start, more = {}) => ({ sport, start: new Date(start).toISOString(), ...more });
const NIGHT = [S('Girls Soccer', T('17:00')), S('Boys Soccer', T('19:00'))];
for (const [what, now, up, live, plays, status, want] of [
  ['the girls playing', '18:30', T('16:15'), T('17:00'), ['18:20'], '', false], ['the girls final, before the boys\' window', '18:50', T('16:15'), T('17:00'), ['18:20'], 'final', false],
  ['the girls final, in the boys\' window', '18:56', T('16:15'), T('17:00'), ['18:20'], 'final', true], ['the girls in overtime', '19:05', T('16:15'), T('17:00'), ['19:01'], '', false],
  ['Final forgotten', '19:06', T('16:15'), T('17:00'), ['18:35'], '', true], ['the boys before their first play', '18:56', T('18:20'), undefined, [], '', false],
  ['the boys final', '20:50', T('18:30'), T('19:02'), ['20:45'], 'final', false], ['set up the day before', '18:56', T('20:00', 17), T('17:01'), ['18:20'], 'final', true],
]) test('Roku on a doubleheader night: ' + what, () => assert.equal(finishedBeforeNext(NIGHT, 'soccer', { meta: { startedAt: up, liveAt: live, status }, events: plays.map(t => ({ at: T(t) })) }, T(now)), want));
for (const [what, up, meta, mine] of [['New Game at 16:30, no label: the first game, late', '16:30', {}, 'girls'], ['labelled FBCA Boys', '16:30', { saved: { home: 'FBCA Boys', away: '' } }, 'boys'], ['labelled FBCA Girls', '18:10', { saved: { home: 'FBCA Girls' } }, 'girls'],
  ['New Game at 18:10, no label: the second', '18:10', {}, 'boys'], ['both words say nothing', '16:30', { names: { home: 'Girls', away: 'Boys' } }, 'girls']])
  test('Roku, a first play at 19:03 and no Start the game: ' + what, () => assert.equal(finishedBeforeNext(NIGHT, 'soccer', { meta: { startedAt: T(up), status: 'final', ...meta }, events: [{ at: T('19:03') }, { at: T('20:30') }] }, T('20:40')), mine === 'girls'));
test('Roku feed: the finished first game gives way, and a single game\'s Final stays', async () => {
  const g = 'volleyball', id = await gameId(g), now = Date.now(); await post(g, '/events', { gameId: id, events: [{ id: 'vbset0001', side: 'home', player: 'team', type: 'set', period: '1', at: now, data: { n: 1 } }] }); await post(g, '/meta', { gameId: id, meta: { status: 'final' } });
  games = [S('Volleyball', now - 60000)]; const feed = async () => (await fetch(`${w.base}/tv?game=${g}`)).json();
  assert.equal((await feed()).ok, true); games = [S('Volleyball', now), S('Volleyball', now + 1000)];
  await new Promise(r => setTimeout(r, 11000)); assert.equal((await feed()).ok, false);
});
test('Roku\'s auto: a doubleheader\'s finished first match gives way to another sport\'s game', async () => {
  const g = 'baseball', id = await gameId(g), now = Date.now(), { ballGame } = await import('./lib.mjs'); await post(g, '/events', { gameId: id, events: ballGame([{ k: 'pa', code: '1B' }]).map(e => ({ ...e, at: now - 9e5 })) });
  await new Promise(r => setTimeout(r, 1000)); const d = await (await fetch(`${w.base}/tv?game=auto`)).json(); assert.equal(d.ok, true); assert.notEqual(d.sport, 'volleyball');
});
test('no Lock Screen banner for a cancelled game', async () => {
  const env = { SCHEDULE_URL: `http://127.0.0.1:${sched.address().port}/` }; games = [S('Boys Soccer', T('19:00'), { status: 'cancelled' })]; assert.equal(await scheduledNow('soccer', T('19:05'), env), 0);
  games = [S('Boys Soccer', T('19:00'))]; assert.equal(await scheduledNow('soccer', T('19:05'), env), T('19:00'));
});

test('a practice says so in Past games, also when the switch is changed after Final', async () => {
  const g = 'soccer', id = await gameId(g); await post(g, '/events', { gameId: id, events: [{ id: 'prac00001', side: 'home', player: 'team', type: 'goal', period: '1H', at: Date.now() }] });
  const last = async () => (await get(g, '/archive')).games.find(x => x.id === id);
  await post(g, '/meta', { gameId: id, meta: { practice: true } }); await post(g, '/meta', { gameId: id, meta: { status: 'final' } }); assert.equal((await last()).practice, true);
  await post(g, '/meta', { gameId: id, meta: { practice: false } }); assert.equal((await last()).practice, undefined);
  await post(g, '/meta', { gameId: id, meta: { practice: true } }); assert.equal((await last()).practice, true);
});

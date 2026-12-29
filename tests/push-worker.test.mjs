// Lock Screen banners from start to finish: the real server on this computer, with a stand-in for Apple's push service.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { worker, sleep, META, play } from './lib.mjs';

let w, games = []; const got = [];
const listen = f => new Promise(ok => { const s = http.createServer(f); s.listen(0, '127.0.0.1', () => ok(s)); });
let apple, sched;
before(async () => {
  apple = await listen((q, r) => { let b = ''; q.on('data', d => { b += d; }); q.on('end', () => { got.push({ path: q.url, method: q.method, body: b ? JSON.parse(b) : null }); if (q.url.endsWith('/channels') && q.method === 'POST') r.setHeader('apns-channel-id', 'chan' + got.length); r.statusCode = 200; r.end('{}'); }); });
  sched = await listen((q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ games })); });
  const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).replace(/\n/g, '');
  w = await worker('stat-keeper', { STAT_KEY: 'test-key', SCHEDULE_URL: `http://127.0.0.1:${sched.address().port}/`, APNS_TEST_URL: `http://127.0.0.1:${apple.address().port}`, APNS_KEY: key, APNS_KEY_ID: 'TESTKEY', APNS_TEAM_ID: 'TESTTEAM', APNS_BUNDLE: 'test.bundle' });
});
after(async () => { apple.close(); sched.close(); if (w) await w.stop(); });
const post = (path, body) => fetch(w.base + path, { method: 'POST', headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
const until = async (what, find) => { for (let i = 0; i < 80; i++) { const x = got.find(find); if (x) return x; await sleep(200); } assert.fail(what + ': ' + JSON.stringify(got.map(g => [g.path, g.body && g.body.aps && g.body.aps.event])) ); };
const E = (id, type, data) => ({ ...play(type, 'home', data.by || 'team', '1Q', { data }), id, at: Date.now() });

test('a practice game sends nothing', async () => {
  const token = 'ab'.repeat(40); assert.equal((await post('/push/register', { token, env: 'production' })).ok, true);
  const id = (await (await fetch(w.base + '/state?game=football')).json()).meta.gameId;
  games = [{ sport: 'Football', start: new Date().toISOString() }]; await post('/meta?game=football', { gameId: id, meta: { names: META.names, practice: true, live: true } }); await sleep(3500); assert.equal(got.length, 0);
});
test('a game that isn\'t on the schedule sends nothing', async () => {
  games = []; const id = (await (await fetch(w.base + '/state?game=volleyball')).json()).meta.gameId; await post('/meta?game=volleyball', { gameId: id, meta: { live: true } }); await sleep(3000); assert.equal(got.length, 0); games = [{ sport: 'Football', start: new Date().toISOString() }];
});
test('picking who kicks off sends nothing', async () => {
  const id = (await (await fetch(w.base + '/state?game=football')).json()).meta.gameId; await post('/meta?game=football', { gameId: id, meta: { practice: false, live: false } });
  await post('/events?game=football', { gameId: id, events: [E('pwtoss001', 'fix', { poss: 'home', phase: 'ko' })] }); await sleep(3500); assert.equal(got.length, 0); await post('/undo?game=football', { gameId: id, ids: ['pwtoss001'] });
  await post('/meta?game=football', { gameId: id, meta: { live: true } });
});
test('a scheduled football game starts on the phone, and a touchdown updates it', async () => {
  const s = await (await fetch(w.base + '/state?game=football')).json(), id = s.meta.gameId;
  await post('/meta?game=football', { gameId: id, meta: { practice: false, rosters: META.rosters } });
  const start = await until('start', g => g.path.startsWith('/3/device/')); assert.equal(start.body.aps.event, 'start'); assert.equal(start.body.aps.attributes.sport, 'football'); assert.equal(start.body.aps['content-state'].lastPlay, 'Game start'); assert.ok(start.body.aps['input-push-channel']);
  await post('/events?game=football', { gameId: id, events: [E('pwspot001', 'fix', { poss: 'home', phase: 'scrim', down: 1, dist: 10, spot: 90 }), E('pwtouch01', 'play', { k: 'run', by: 'h3', yds: 10 })] });
  const up = await until('update', g => g.body && g.body.aps && g.body.aps.event === 'update' && g.body.aps['content-state'].homeScore === 6); assert.match(up.path, /^\/4\/broadcasts/); assert.match(up.body.aps['content-state'].lastPlay, /^Touchdown: /);
});
test('a game going on in the last one\'s stats (no New Game) sends only its own score, from the first push', async () => {
  const id = (await (await fetch(w.base + '/state?game=basketball')).json()).meta.gameId, two = (n, at) => ({ ...play('m2', 'home', 'team', '1Q'), id: 'pwbasket' + n, at });
  games = [{ sport: 'Boys Basketball', start: new Date().toISOString() }]; const from = got.length;
  await post('/events?game=basketball', { gameId: id, events: [two('1', Date.now() - 72 * 36e5), two('2', Date.now() - 72 * 36e5), two('3', Date.now())] });
  await post('/meta?game=basketball', { gameId: id, meta: { practice: false, names: META.names } });
  const mine = g => got.indexOf(g) >= from && g.body && g.body.aps, start = await until('start', g => mine(g) && g.body.aps.event === 'start'); assert.equal(start.body.aps['content-state'].homeScore, 2);
  await post('/events?game=basketball', { gameId: id, events: [two('4', Date.now())] });
  await until('update', g => mine(g) && g.body.aps.event === 'update' && g.body.aps['content-state'].homeScore === 4);
});

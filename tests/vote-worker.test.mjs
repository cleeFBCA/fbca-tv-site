// The fan vote's server, on this computer.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { worker } from './lib.mjs';

let w, first; before(async () => { w = await worker('fan-vote', { ADMIN_KEY: 'test-key' }); }); after(() => w && w.stop());
const KEY = { Authorization: 'Bearer test-key' }, voter = i => 'voter' + String(i).padStart(20, '0');
const call = async (path, body, headers = {}) => { const r = await fetch(w.base + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) } : { headers }); return { status: r.status, d: await r.json() }; };
const admin = body => call('/admin', body, KEY), vote = (poll, choice, i) => call('/vote', { poll, choice, voter: voter(i) }), look = i => call('/poll?voter=' + (i == null ? '' : voter(i)), null, KEY);
const PIC = 'data:image/png;base64,' + 'A'.repeat(40), noms = [{ num: '1', name: 'Ann  Bee', side: 'home', photo: PIC }, { num: '2', name: 'Cat Dee of the Extremely Long Family', side: 'away' }];
const create = async () => { const r = await admin({ action: 'create', match: 'TCS at FBCA', teams: { home: { name: 'FBCA' }, away: { name: 'TCS' } }, nominees: noms }); return r.d.poll.id; };

test('a vote is not announced until it opens, and then carries that day', async () => {
  const made = await admin({ action: 'create', match: 'TCS at FBCA', nominees: noms }), id = made.d.poll.id, by = made.d.poll.at; assert.ok(id, 'the control page needs it');
  assert.equal((await call('/poll')).d.poll, null); await new Promise(ok => setTimeout(ok, 50));
  await admin({ action: 'close', poll: id }); assert.equal((await call('/poll')).d.poll, null, 'closed before it ever opened');
  await admin({ action: 'open', poll: id }); const at = (await call('/poll')).d.poll.at; assert.ok(at > by);
  await admin({ action: 'close', poll: id }); const r = (await call('/poll')).d.poll; assert.deepEqual([r.id, r.open, r.at], [id, false, at]);
});
test('a vote nobody closed closes itself, and can be reopened', async () => {
  const s = await worker('fan-vote', { ADMIN_KEY: 'test-key', OPEN_MS: 3000 }), was = w; w = s;
  try {
    const id = await create(); await admin({ action: 'open', poll: id }); assert.equal((await vote(id, 0, 1)).status, 200); assert.equal((await call('/poll')).d.poll.open, true);
    await new Promise(ok => setTimeout(ok, 3100)); const late = await vote(id, 0, 2); assert.deepEqual([late.status, late.d.error], [409, 'Voting is closed.']);
    const r = await look(1); assert.deepEqual([r.d.poll.open, r.d.total, r.d.mine], [false, 1, 0]);
    await admin({ action: 'open', poll: id }); assert.equal((await vote(id, 1, 2)).status, 200);
  } finally { w = was; await s.stop(); }
});
test('one vote per device, and the running count matches', async () => {
  first = await create(); assert.equal((await vote(first, 0, 1)).status, 409, 'not open yet'); await admin({ action: 'open', poll: first });
  await Promise.all(Array.from({ length: 40 }, (_, i) => vote(first, i % 4 ? 0 : 1, i))); await vote(first, 1, 3);
  const r = await look(3); assert.deepEqual(r.d.totals, [30, 10]); assert.equal(r.d.mine, 0); assert.deepEqual(r.d.pct, [75, 25]);
});
test('counts need the key; photos and names are kept small', async () => {
  const r = await call('/poll'); assert.equal(r.d.totals, undefined); assert.equal(r.d.poll.nominees[0].photo, true); assert.deepEqual(r.d.poll.nominees.map(n => n.name), ['Ann Bee', 'Cat Dee of the Extremely Long']);
  assert.equal((await call('/admin', { action: 'close', poll: first }, { Authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await call('/poll', null, { Origin: 'https://example.com' })).status, 403); assert.equal((await call('/poll', null, { ...KEY, Origin: 'null' })).status, 200);
});
test('150 votes from one connection, and no more', async () => {
  await Promise.all(Array.from({ length: 110 }, (_, i) => vote(first, 0, 100 + i))); assert.equal((await vote(first, 0, 999)).status, 429); assert.equal((await look()).d.total, 150);
});
test('Clear removes only the vote the control page is showing', async () => {
  await admin({ action: 'close', poll: first }); assert.equal((await vote(first, 0, 998)).status, 409);
  const second = await create(); assert.equal((await admin({ action: 'clear', poll: first })).status, 409); assert.equal((await look()).d.poll.id, second);
  assert.equal((await admin({ action: 'clear', poll: second })).status, 200); assert.equal((await look()).d.poll, null, 'the earlier vote must not come back');
});

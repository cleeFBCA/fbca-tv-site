// The signup sheet sync and the daily schedule check, with made-up sheets and a made-up password.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ROOT } from './lib.mjs';
import { seal, open } from '../tools/crew-crypto.mjs';

const PW = 'made-up';
const copy = async () => { const d = await mkdtemp(path.join(tmpdir(), 'eota-crew-')); await cp(ROOT + 'tools', path.join(d, 'tools'), { recursive: true }); return d; };
const run = (dir, tool, env) => new Promise(ok => { let log = ''; const p = spawn(process.execPath, ['tools/' + tool], { cwd: dir, env: { PATH: process.env.PATH, HOME: process.env.HOME, CREW_PASSWORD: PW, ...env } }); p.stdout.on('data', d => { log += d; }); p.stderr.on('data', d => { log += d; }); p.on('close', code => ok({ code, log })); });

const sync = async file => {
  const dir = await copy(), out = path.join(dir, 'duties-signups.json'), book = await readFile(new URL('./fixtures/' + file, import.meta.url));
  const s = http.createServer((q, r) => { r.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); r.end(book); }); await new Promise(ok => s.listen(0, '127.0.0.1', ok));
  await writeFile(out, JSON.stringify(await seal('LAST GOOD', PW)));
  const r = await run(dir, 'crew-sync.mjs', { SIGNUP_SHEET_URL: `http://127.0.0.1:${s.address().port}/`, CREW_SYNC_TODAY: '2026-12-21' }); s.close();
  const text = await open(JSON.parse(await readFile(out, 'utf8')), PW); await rm(dir, { recursive: true, force: true }); return { ...r, text };
};
test('the signup sheet: times, dates typed as text, and order', async () => {
  const { code, log, text } = await sync('signups.xlsx'); assert.equal(code, 0, log);
  const { games } = JSON.parse(text), g = n => games.find(x => x.opponent === n);
  assert.equal(g('Chapel').call, '11:45 AM'); assert.equal(g('Chapel').game, '12:30 PM'); assert.equal(g('Early').call, '9:00 AM'); assert.equal(g('Whole').game, '7:00 PM');
  assert.equal(g('TextDate').date, '2027-02-11'); assert.ok(games.indexOf(g('Early')) < games.indexOf(g('Late'))); assert.equal(games.filter(x => x.opponent === 'Twin').length, 2);
  assert.doesNotMatch(log, /Secret|555-1234/, 'no names or numbers in the public log');
});
test('the signup sheet without its Date column: an error, and the last good copy kept', async () => { const r = await sync('signups-no-date.xlsx'); assert.notEqual(r.code, 0); assert.equal(r.text, 'LAST GOOD'); });

const G = (id, start, opponent) => ({ id, start: `2099-03-0${start}:00-06:00`, sport: 'Softball', opponent, homeAway: 'home', location: null, notes: null, status: null }), R = (date, game, opponent, sport = 'Softball') => ({ date: '2099-03-0' + date, sport, game, opponent, ha: 'Home' });
const check = async (change = () => {}) => {
  const x = { games: [G('a', '2T16:00', 'A'), G('b', '2T18:00', 'A'), G('c', '5T18:00', 'C')], sheet: [R(2, '6:00 PM', 'A'), R(2, '4:00 PM', 'A'), R(5, '6:00 PM', 'C')] }; change(x);
  const dir = await copy(); await writeFile(path.join(dir, 'schedule.json'), JSON.stringify({ version: 1, team: 'x', school: 'x', timezone: 'America/Chicago', streamUrl: 'https://x', archiveUrl: 'https://x', updated: '2026-12-01T00:00:00-06:00', games: x.games }));
  await writeFile(path.join(dir, 'duties-signups.json'), JSON.stringify(await seal(JSON.stringify({ games: x.sheet }), PW))); const r = await run(dir, 'check-schedule.mjs'); await rm(dir, { recursive: true, force: true }); return r;
};
test('the schedule check: a doubleheader that agrees', async () => { const r = await check(); assert.equal(r.code, 0, r.log); });
test('the schedule check: a wrong time in a doubleheader', async () => { const r = await check(x => { x.sheet[1].game = '4:30 PM'; }); assert.equal(r.code, 1); assert.match(r.log, /4:30 PM, schedule.json says 4:00 PM/); });
test('the schedule check: a game only on the sheet is a reminder', async () => { const r = await check(x => x.sheet.push(R(8, '6:00 PM', 'Z', 'Baseball'))); assert.equal(r.code, 0); assert.match(r.log, /::warning::.*Baseball/); });
test('the schedule check: a game missing from the sheet', async () => { const r = await check(x => x.games.push(G('d', '9T18:00', 'D'))); assert.equal(r.code, 1); });
test('the site\'s own schedule.json', async () => { const r = await run(ROOT, 'check-schedule.mjs', { CREW_PASSWORD: '' }); assert.equal(r.code, 0, r.log); });

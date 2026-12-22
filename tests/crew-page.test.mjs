// The Final and New Game reminders on the stat keeper pages (the rules themselves: crew-reminders.test.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, browser, open, json, sleep, META, play } from './lib.mjs';

let site, b; before(async () => { site = await serve(); b = await browser(); }); after(async () => { await b.close(); site.close(); });
const NOW = Date.now(), MIN = 60000, near = sport => [{ id: 'next', sport, start: new Date(NOW + 20 * MIN).toISOString(), opponent: 'TCS', homeAway: 'home' }];
const clock = (left, more = {}) => ({ clockSrc: 'scorebug', clockAt: Date.now() + 1e5, clock: { run: false, startedAt: NOW, base: left, len: 480000 }, ...more });
const page = async (sport, { meta = {}, events = [], games = [], cache, quietSocket = false } = {}) => {
  const st = { rev: 5, meta: { ...META, startedAt: NOW - 3e6, liveAt: NOW - 3e6, status: '', period: '4Q', ...meta }, events };
  const p = await open(b, site, `/graphics/${sport}-stats.html`, { init: (cache ? `localStorage.setItem('eota-${sport === 'basketball' ? '' : sport + '-'}stats-cache', ${JSON.stringify(JSON.stringify(cache))});` : '') + (quietSocket ? '' : `window.__game = ${JSON.stringify(st)};`), answer: async (r, u) => { if (!u.includes('schedule.json')) return false; await json(r, { games }); return true; } });
  p.st = st; p.said = () => p.evaluate(() => { const x = document.getElementById('crewReminder'); return x && !x.hidden && getComputedStyle(x).display !== 'none' ? x.innerText.replace(/\s+/g, ' ') : ''; }); return p;
};
const until = async (p, want, ms = 7000) => { const end = Date.now() + ms; let t = ''; while (Date.now() < end) { t = await p.said(); if (want.test(t)) return t; await sleep(200); } assert.fail(`wanted ${want}, saw "${t}"`); };

test('Not yet stays away while the scorebug has time on its clock', async () => {
  const p = await page('basketball', { meta: { ...clock(480000), period: '1Q', startedAt: NOW - 7 * 864e5, liveAt: NOW - 7 * 864e5 }, events: [{ ...play('m2', 'home', 'h1', '4Q'), at: NOW - 7 * 864e5 }], games: near('Girls Basketball') });
  await until(p, /press Final on the scorebug first/); await p.evaluate(() => [...document.querySelectorAll('#crewReminder button')].find(x => x.textContent === 'Not yet').click()); await sleep(6000); assert.equal(await p.said(), ''); assert.deepEqual(p.errors, []); await p.context().close();
});
for (const sport of ['basketball', 'soccer', 'baseball', 'volleyball', 'football']) test('nothing is said about the copy saved on the device until the game comes: ' + sport, async () => {
  const old = { rev: 2, meta: { ...META, gameId: 'girls0001', startedAt: NOW - 9e6, liveAt: NOW - 9e6, status: 'final', period: '4Q' }, events: [{ ...play(sport === 'soccer' ? 'goal' : 'm2', 'home', 'h1', '2H'), at: NOW - 5e6 }] };
  const p = await page(sport, { cache: old, quietSocket: true, games: near(sport === 'soccer' ? 'Boys Soccer' : sport) }); await sleep(5000); assert.equal(await p.said(), ''); await p.context().close();
});
test('a connection warning has the space, and the reminder waits without a dot', async () => {
  const p = await page('volleyball', { meta: { status: 'final' }, events: [play('set', 'home', 'team', '', { data: { n: 1 } })], games: near('Volleyball') }); await until(p, /press New Game/);
  await p.evaluate(() => { const w = document.getElementById('playsWarn'); new MutationObserver(() => { if (w.hidden) w.hidden = false; }).observe(w, { attributes: true }); w.textContent = 'No connection'; w.hidden = false; }); await sleep(2500);
  assert.equal(await p.evaluate(() => document.body.classList.contains('crew-waiting')), false); assert.equal(await p.evaluate(() => document.querySelector('.crew-say').textContent), ''); await p.context().close();
});

// Crew Duties and the camera guide, with made-up people and games.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { serve, browser, open, json, sleep } from './lib.mjs';
let site, b; before(async () => { site = await serve(); b = await browser(); }); after(async () => { await b.close(); site.close(); });
const b64 = x => Buffer.from(x).toString('base64'), PHONE = { width: 390, height: 844 }, DESK = { width: 1440, height: 900 };
const seal = async t => {
  const salt = webcrypto.getRandomValues(new Uint8Array(16)), iv = webcrypto.getRandomValues(new Uint8Array(12)), iter = 1000;
  const k = await webcrypto.subtle.importKey('raw', new TextEncoder().encode('pw'), 'PBKDF2', false, ['deriveBits']);
  const bits = await webcrypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, k, 512);
  const key = await webcrypto.subtle.importKey('raw', new Uint8Array(bits).slice(0, 32), 'AES-GCM', false, ['encrypt']);
  return { salt: b64(salt), iter, iv: b64(iv), ct: b64(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(t))), updated: '2026-12-20T12:00:00Z' };
};
const GUIDE = '# Camera\n## Setup (Home)\n- [ ] Home step\n## Setup (Away)\n- [ ] Away step\n- [ ] Dugout {Baseball}\n- [ ] Hoop {Basketball}\n' + Array.from({ length: 30 }, (_, i) => `- [ ] Step ${i}\n`).join('') + '# Equipment list\n- [ ] Tape\n- [ ] Bat rack {Baseball}\n';
const day = n => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const g = (n, sport, opponent, ha, crew) => ({ date: day(n), sport, opponent, ha, call: '4:00', game: '6:00', crew: crew.map(c => [...c, 'Audio Bag'].slice(0, 3)) });
const GAMES = [g(1, 'Girls Basketball', 'Alpha', 'Home', [['Cam 1', 'Pat Q'], ['Cam 2', '']]), g(3, 'Boys Basketball', 'Beta', 'Away', [['Cam 1', 'Ann Z'], ['Cam 2', 'Lee R']]),
  g(6, 'Baseball', 'Gamma', 'Away', [['Cam 2', 'Ann Z']]), g(9, 'Baseball', 'Delta', 'Home', [['Cam 1', 'Ann Z']])];
const duties = async (me, size, hash = '') => {
  const st = { games: structuredClone(GAMES) }; let sig, guide = await seal(GUIDE); st.seal = async () => { sig = await seal(JSON.stringify({ games: st.games, equipment: [{ title: 'Audio', kits: [{ name: 'Audio Bag', items: [['Mic', 'Mic 1']] }] }] })); }; await st.seal();
  const p = await open(b, site, '/duties.html' + hash, { size, init: `localStorage.setItem('eota-duties-pw','pw');localStorage.setItem('eota-duties-me',${JSON.stringify(me)});`,
    answer: async (r, u) => { if (u.includes('duties-signups')) { await json(r, sig); return true; } if (u.includes('duties-guide')) { await json(r, guide); return true; } if (u.includes('schedule.json')) { await json(r, { games: [] }); return true; } return false; } });
  await p.locator('#app').waitFor({ state: 'attached' }); await p.locator('#v .vh, #v .jobh').first().waitFor({ timeout: 8000 }); await sleep(200);
  return Object.assign(p, { st, poster: () => p.locator('#poster h1').innerText(), v: () => p.locator('#v').innerText(), done: async () => { assert.deepEqual(p.errors, []); await p.context().close(); },
    fresh: async () => { await st.seal(); await p.evaluate(() => { const n = Date.now; Date.now = () => n() + 60000; dispatchEvent(new Event('pageshow')); }); await sleep(700); } });
};
for (const view of ['job', 'duties', 'equipment', 'scorebug']) test('duties: on an upright phone, ' + view + ' scrolls to its end', async () => {
  const p = await duties('Ann Z', PHONE, '#' + view); if (view !== 'job') for (const s of await p.locator('#v details > summary').all()) await s.click();
  const [client, scroll, bottom, bar] = await p.evaluate(() => { const q = document.getElementById('panel'); q.scrollTop = 1e6; return [q.clientHeight, q.scrollHeight, q.lastElementChild.lastElementChild.getBoundingClientRect().bottom, document.querySelector('.bar').getBoundingClientRect().top]; });
  assert.ok(scroll > client, 'there is more than one screen'); assert.ok(bottom <= bar + 1, `the end (${bottom}) is above the bar (${bar})`);
  if (view === 'job') await p.locator('[data-lock]').click({ trial: true }); await p.done();
});
test('duties: opens in your own game\'s Home or Away setup, and yours stays through a refresh', async () => {
  const p = await duties('Ann Z', DESK, '#duties'); assert.match(await p.poster(), /at Beta/i); const on = () => p.locator('[data-mode][aria-pressed=true]').innerText(); assert.equal(await on(), 'Away');
  await p.locator('[data-mode=home]').click(); p.st.games[0].crew[1][1] = 'New N'; await p.fresh(); assert.equal(await on(), 'Home'); await p.done();
});
test('duties: the steps and equipment are the selected game\'s sport, with the menu on both', async () => {
  const p = await duties('Ann Z', DESK, '#duties'); await p.locator('#v summary').first().click(); assert.match(await p.v(), /Hoop/); assert.doesNotMatch(await p.v(), /Dugout/);
  await p.locator('#sportPick').selectOption('Football'); assert.equal(await p.locator('#sportPick').inputValue(), 'Football');
  await p.locator('#games button').nth(2).click(); assert.equal(await p.locator('#sportPick').inputValue(), 'Baseball'); if (!await p.locator('#v details[open]').count()) await p.locator('#v summary').first().click(); assert.match(await p.v(), /Dugout/);
  await p.locator('nav a[data-view=equipment]').click(); assert.match(await p.v(), /Bat rack/); assert.equal(await p.locator('#sportPick').inputValue(), 'Baseball'); await p.done();
});
test('duties: every one of your games is one tap away', async () => {
  let p = await duties('Ann Z', DESK); const seen = []; for (let i = 0; i < 3; i++) { await p.locator('.you .btn', { hasText: 'My other game' }).click(); seen.push(await p.poster()); }
  assert.deepEqual(seen.map(s => s.toLowerCase()), ['at gamma', 'vs. delta', 'at beta']); await p.done();
  p = await duties('Ann Z', PHONE, '#job'); assert.equal(await p.locator('.mygames button').count(), 3); await p.locator('.mygames button').nth(2).click(); assert.match(await p.poster(), /Delta/i); await p.done();
});
test('duties: My Job goes back to your own checklist, and an open card follows the sheet', async () => {
  const p = await duties('Ann Z', DESK, '#crew'); await p.locator('[data-pos="Cam 2"]').click(); assert.match(await p.v(), /Lee R/);
  p.st.games[1].crew[1][1] = 'Sam T'; await p.fresh(); assert.match(await p.v(), /Sam T/); assert.doesNotMatch(await p.v(), /Lee R/);
  await p.locator('nav a[data-view=job]').click(); assert.match(await p.v(), /Your position\s+Cam 1/i); assert.equal(await p.evaluate(() => document.documentElement.dataset.view), 'job'); await p.done();
});
test('on a phone, an address with the panel closed opens it', async () => {
  let p = await duties('Ann Z', PHONE, '#game'); assert.ok((await p.v()).length > 50); assert.equal(await p.locator('nav a[aria-current]').count(), 1); await p.done();
  p = await open(b, site, '/crew.html#football/field', { size: PHONE }); await sleep(400); assert.ok((await p.locator('#v').innerText()).length > 50);
  await p.locator('nav a[data-view=practice]').click(); await p.keyboard.press('Escape'); await p.locator('.quiz .opt').first().click(); assert.ok(await p.locator('#again').isVisible()); assert.deepEqual(p.errors, []); await p.context().close();
});
test('crew: the schedule never changes the sport once someone has started', async () => {
  for (const [act, stays] of [[null, 'basketball'], [p => p.locator('.pick [data-me="2"]').click(), 'football'], [p => p.locator('#ctls button').nth(1).click(), 'football']]) {
    const p = await open(b, site, '/crew.html', { size: DESK, answer: async (r, u) => { if (!u.includes('schedule.json')) return false; await sleep(1500); await json(r, { games: [{ id: 'x', sport: 'Boys Basketball', opponent: 'Alpha', start: new Date(Date.now() + 36e5).toISOString() }] }).catch(() => {}); return true; } });
    await p.locator('.pick').waitFor(); if (act) await act(p); await sleep(2000); assert.equal(await p.evaluate(() => document.documentElement.dataset.sport), stays); await p.context().close();
  }
});
test('crew: nothing covers the camera buttons, at any width', async () => {
  for (const [width, height] of [[900, 700], [1024, 768], [1280, 800], [1440, 900], [844, 390], [667, 375]]) for (const sport of ['football', 'basketball', 'baseball', 'soccer', 'volleyball']) {
    const p = await open(b, site, '/crew.html#' + sport, { size: { width, height } }); await sleep(250);
    const bad = await p.evaluate(() => [...document.querySelectorAll('.pick .p, .pickrow .x')].filter(e => { const r = e.getBoundingClientRect(); return [r.left + 3, r.right - 3].some(x => { const t = document.elementFromPoint(x, r.top + r.height / 2); return !t || !e.contains(t); }); }).map(e => e.innerText || 'close'));
    assert.deepEqual(bad, [], `${sport} at ${width}`); await p.context().close();
  }
});

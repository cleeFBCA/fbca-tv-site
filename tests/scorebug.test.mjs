// The baseball scorebug on air: the batter and pitcher box, and which half it thinks it is.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, browser, open, sleep, META, ballGame } from './lib.mjs';

let site, b, ctl, bug;
const STORE = 'eota-baseball-bug-v1';
before(async () => {
  site = await serve(); b = await browser();
  const url = '/graphics/baseball-scorebug.html';
  ctl = await open(b, site, url); await sleep(500);
  await ctl.evaluate(k => { const x = JSON.parse(localStorage.getItem(k) || '{}'); Object.assign(x, { src: 'keeper', game: 'baseball', boxOn: true, on: true }); localStorage.setItem(k, JSON.stringify(x)); }, STORE);
  await ctl.reload(); await sleep(600); bug = await open(b, site, url + '#bug', { context: ctl.context() }); await sleep(600);
});
after(async () => { await b.close(); site.close(); });

const K = { k: 'pa', code: 'K' }, outs = n => Array(n).fill(K), ball = { k: 'pitch', p: 'B' };
const wrong = { fix: { inn: 3, top: true, o: 2, bases: [{ id: 'a1', pit: 'h1' }, null, null] } };
for (const [what, acts, box, half, status = ''] of [
  ['mid at-bat', outs(2), true, 'top 1'], ['the third out', outs(3), false, 'bot 1'], ['the first pitch after the break', [...outs(3), ball], true, 'bot 1'],
  ['a third out on the bases', [...outs(2), { k: 'pa', code: '1B' }, { k: 'br', code: 'CS', runner: 0 }], false, 'bot 1'],
  ['a wrong third out corrected by hand', [...outs(15), wrong], true, 'top 3'], ['then a pitch', [...outs(15), wrong, ball], true, 'top 3'],
  ['final after the last out', outs(42), false, 'bot 7', 'final'],
]) test('baseball on air: ' + what, async () => {
  const meta = { ...META, status };
  await ctl.evaluate(s => show(s), { meta, events: ballGame(acts, meta) }); await sleep(1100);
  assert.equal(await bug.evaluate(() => !document.getElementById('bp').classList.contains('out')), box, 'batter and pitcher box');
  const L = await ctl.evaluate(k => JSON.parse(localStorage.getItem(k)).live, STORE); assert.equal((L.top ? 'top ' : 'bot ') + L.inn, half);
  assert.deepEqual([...ctl.errors, ...bug.errors], []);
});

test('baseball on air: Jr. stays with the last name', async () => {
  const meta = structuredClone(META); meta.rosters.away[0].name = 'Quentin Perkins Jr.'; meta.rosters.home[0].name = 'Bo III';
  await ctl.evaluate(s => show(s), { meta, events: ballGame([{ k: 'pitch', p: 'B' }], meta) }); await sleep(1100);
  const row = await bug.evaluate(() => { const r = document.querySelector('#bp .row'); return { text: r.innerText.replace(/\s+/g, ' '), fits: r.scrollWidth <= r.clientWidth + 1 }; });
  assert.match(row.text, /1\. PERKINS JR\./); assert.ok(row.fits); assert.match(await bug.evaluate(() => document.getElementById('bp').innerText), /III/);
});

// Basketball and soccer share their clock with the stat keeper four times a second when something changes. A key it turns
// down is tried again every 15 seconds, not at every check (one page left open sent 14,000 requests an hour, December
// 24, 2026), and a new key goes at once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, browser, open, json, sleep, META } from './lib.mjs';

let site, b;
before(async () => { site = await serve(); b = await browser(); });
after(async () => { await b.close(); site.close(); });

for (const sport of ['basketball', 'soccer']) test(sport + ': a wrong key waits, a right one goes at once', { concurrency: false }, async () => {
  const sent = [], good = 'Bearer right';
  const p = await open(b, site, `/graphics/${sport}-scorebug.html`, { init: "if (!localStorage['eota-stats-key']) localStorage['eota-stats-key'] = JSON.stringify('wrong');",
    answer: async (r, u) => {
      if (u.includes('/state?game=')) { await json(r, { rev: 1, meta: META, events: [] }); return true; }
      if (!u.includes('/meta?game=')) return false;
      const key = r.request().headers().authorization; sent.push({ key, at: Date.now() });
      await json(r, key === good ? { ok: true, meta: META } : { error: 'Wrong stat keeper key' }, key === good ? 200 : 401); return true;
    } });
  const says = () => p.evaluate(() => document.getElementById('clockShareStatus').textContent);
  await p.evaluate(m => window.__ws && show({ meta: m, events: [] }), META);
  for (let i = 0; i < 60 && !sent.length; i++) await sleep(100);
  assert.equal(sent.length, 1, 'tried once'); await sleep(5000);
  assert.equal(sent.length, 1, 'not again within 5 seconds'); assert.match(await says(), /turned down/);
  // Final pressed meanwhile: it's still tied to its game right away (a Reset next leaves that game alone)
  const store = `eota-${sport}-bug-v1`, press = q => p.evaluate(q => document.querySelector(`[data-p="${q}"]`).click(), q), had = await p.evaluate(k => JSON.parse(localStorage[k] || '{}').period, store);
  await press('FINAL'); await sleep(900); assert.equal(await p.evaluate(k => JSON.parse(localStorage[k]).finalGame, store), META.gameId); assert.equal(sent.length, 1); await press(had || '1Q');
  for (let i = 0; i < 130 && sent.length < 2; i++) await sleep(100);
  assert.equal(sent.length, 2, 'tried again'); assert.ok(sent[1].at - sent[0].at >= 14500, 'after 15 seconds');
  await p.evaluate(() => { document.getElementById('skKey').value = 'right'; document.getElementById('skKeySave').click(); });
  for (let i = 0; i < 20 && !sent.some(x => x.key === good); i++) await sleep(50);
  assert.ok(sent.some(x => x.key === good), 'the new key goes at once'); await sleep(500); assert.match(await says(), /Clock shared/);
  const before = sent.length; await sleep(2000); assert.equal(sent.length, before, 'quiet once shared'); assert.deepEqual(p.errors, []);
  await p.close();
});

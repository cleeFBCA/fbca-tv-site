// Records on the scorebugs change at the final, and the control page's preview fits its text as the output does.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, browser, open, sleep, play, META, ballGame } from './lib.mjs';
let site, b; before(async () => { site = await serve(); b = await browser(); }); after(async () => { await b.close(); site.close(); });
const REC = { home: { overall: '16-5', district: '1-0' }, away: { overall: '3-7', district: '0-0' } }, AFTER = { home: { overall: '17-5', district: '2-0' }, away: { overall: '3-8', district: '0-1' } };
const EV = { football: [play('per', 'home', 'team', '', { data: { q: '2Q' } })], basketball: [play('m2', 'home', 'h1', '1Q')], soccer: [play('sog', 'home', 'h1', '1H')], volleyball: [], baseball: ballGame([{ k: 'pa', code: 'K' }]) };
const pair = async (sport, more = {}) => {
  const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 }, serviceWorkers: 'block' }), key = 'eota-' + sport + '-bug-v1';
  const init = `;window.confirm=()=>true;localStorage.setItem('eota-football-follow','1');if(!localStorage.getItem('seeded')){localStorage.setItem('seeded','1');localStorage.setItem('${key}',JSON.stringify(${JSON.stringify({ v: 1, keyV: 2, sheetOn: true, src: 'keeper', visible: true, ...more })}));}`;
  const c = await open(b, site, `/graphics/${sport}-scorebug.html`, { context: ctx, init }), o = await open(b, site, `/graphics/${sport}-scorebug.html#bug`, { context: ctx, init }); await sleep(900);
  const show = async m => { await c.evaluate(g => window.show(g), { meta: { ...META, startedAt: 1, liveAt: 1, records: REC, district: true, ...m }, events: EV[sport] }); await sleep(900); };
  return { c, o, show, ctx, records: () => o.evaluate(() => [...new Set((document.body.innerText + ' ' + document.body.textContent).match(/\b\d+-\d+(?=\s*(?:·|$|\D))/g) || [])].filter(x => ['16-5', '17-5', '3-7', '3-8'].includes(x)).sort()), done: () => ctx.close() };
};
const recs = (p, sel) => p.o.evaluate(sel => [...document.querySelectorAll(sel)].map(n => n.textContent), sel);
for (const [sport, sel] of [['football', '.pan .rec'], ['basketball', '.info .rc'], ['volleyball', '.info .rc']]) test(sport + ': the record on the bug goes up at the final, and back when it\'s reopened', async () => {
  const p = await pair(sport); await p.show({}); assert.deepEqual(await recs(p, sel), ['3-7', '16-5']); await p.show({ status: 'final', recordsAfter: AFTER }); assert.deepEqual(await recs(p, sel), ['3-8', '17-5']);
  await p.show({ status: '' }); assert.deepEqual(await recs(p, sel), ['3-7', '16-5']); assert.deepEqual([...p.c.errors, ...p.o.errors], []); await p.done();
});
const BUG = { football: '.pan .rec', basketball: '.info .rc', volleyball: '.info .rc' };
const typed = (sport, h, a) => ['baseball', 'volleyball'].includes(sport) ? { teams: { home: { name: 'Eagles', school: 'FBCA', rec: h, bg: '#063E0C', fg: '#FFFFFF' }, away: { name: 'Lions', school: 'TCS', rec: a, bg: '#1F3A93', fg: '#FFFFFF' } } }
  : sport === 'soccer' ? { match: { homeRec: h, awayRec: a } } : { home: { name: 'FBCA', rec: h, bg: '#063E0C', fg: '#FFFFFF', score: 0, to: 3, fouls: 0, full: '', mascot: '', logo: '' }, away: { name: 'TCS', rec: a, bg: '#1F3A93', fg: '#FFFFFF', score: 0, to: 3, fouls: 0, full: '', mascot: '', logo: '' } };
const box = (p, sport) => p.c.evaluate(sport => ['home', 'away'].map(sd => { const i = sport === 'soccer' ? document.getElementById(sd === 'home' ? 'mHomeRec' : 'mAwayRec') : ['baseball', 'volleyball'].includes(sport) ? document.querySelector(`[data-team="${sd}"] [data-f="rec"]`)
  : [...document.querySelectorAll('[data-k="rec"]')].find(x => (x.closest('[data-side]') || x.closest('.panel') || document).textContent.includes(sd === 'home' ? 'Home' : 'Away') && x.dataset.k) && [...document.querySelectorAll('[data-k="rec"]')][sd === 'home' ? 1 : 0]; return [i.style.display !== 'none', i.style.display === 'none' ? i._rec.textContent : i.value]; }), sport);
const off = (p, sport) => p.c.evaluate(sport => { window.confirm = () => true; if (sport === 'football') { const f = document.getElementById('follow'); f.checked = false; f.onchange({ target: f }); } else if (['baseball', 'volleyball'].includes(sport)) document.querySelector('[data-src="hand"]').click(); else document.getElementById('btnKeeper').click(); }, sport);
const on = (p, sport) => p.c.evaluate(sport => { if (sport === 'football') { const f = document.getElementById('follow'); f.checked = true; f.onchange({ target: f }); } else if (['baseball', 'volleyball'].includes(sport)) document.querySelector('[data-src="keeper"]').click(); else document.getElementById('btnKeeper').click(); }, sport);
for (const sport of ['football', 'basketball', 'soccer', 'baseball', 'volleyball']) test(sport + ': connected, the records are the stat keeper\'s and there is nothing to type; not connected, they are typed', async () => {
  const p = await pair(sport, typed(sport, '9-9', '8-8')), bug = async () => BUG[sport] ? (await recs(p, BUG[sport])).sort() : null; await p.show({});
  if (BUG[sport]) assert.deepEqual(await bug(), ['16-5', '3-7'], 'an old typed record is ignored');
  assert.deepEqual((await box(p, sport)).sort(), [[false, '16-5 · 1-0 District (from the stat keeper)'], [false, '3-7 · 0-0 District (from the stat keeper)']]);
  await p.show({ records: { home: { overall: '16-5', district: '' }, away: { overall: '', district: '' } } }); if (BUG[sport]) assert.deepEqual(await bug(), ['', '16-5']); assert.ok((await box(p, sport)).some(([, t]) => /^None\. Enter it/.test(t)));
  await p.show({}); await off(p, sport); await sleep(600); assert.deepEqual((await box(p, sport)).sort(), [[true, '16-5'], [true, '3-7']], 'the records showing went in the boxes'); if (BUG[sport]) assert.deepEqual(await bug(), ['16-5', '3-7'], 'and stay up');
  await on(p, sport); await sleep(900); assert.ok((await box(p, sport)).every(([typing]) => !typing)); assert.deepEqual([...p.c.errors, ...p.o.errors], []); await p.done();
});
test('without team-records.js the scorebugs still work', async () => {
  for (const sport of ['football', 'basketball', 'soccer', 'baseball', 'volleyball']) { const p = await open(b, site, `/graphics/${sport}-scorebug.html`, { answer: async (r, u) => { if (!u.includes('team-records.js')) return false; await r.abort(); return true; } }); await sleep(700); assert.deepEqual(p.errors, [], sport); await p.context().close(); }
});
test('the title card on the air: the records change at the final', async () => {
  for (const [sport, up] of [['basketball', { panel: 'match' }], ['soccer', { panel: 'match' }], ['football', { panel: 'match' }], ['baseball', { gfx: 'match' }], ['volleyball', { gfx: 'match' }]]) {
    const p = await pair(sport); await p.show({}); await p.c.evaluate(sport => { const t = [...document.querySelectorAll('button[data-g], #tiles button')].find(x => /^title/i.test(x.textContent.trim())); t.click(); t.ondblclick && t.ondblclick(new Event('dblclick')); if (sport === 'football') [...document.querySelectorAll('[data-gp="tc"] button')].find(x => /^show/i.test(x.textContent.trim())).click(); }, sport); await sleep(1500);
    assert.deepEqual(await p.records(), ['16-5', '3-7'], sport + ' before'); await p.show({ status: 'final', recordsAfter: AFTER }); await sleep(900); assert.deepEqual(await p.records(), ['17-5', '3-8'], sport + ' after'); assert.deepEqual([...p.c.errors, ...p.o.errors], [], sport); await p.done(); }
});
test('something changed while another tab is open: the preview fits its text as the output does', async () => {
  for (const sport of ['basketball', 'football', 'soccer', 'volleyball', 'baseball']) {
    const p = await pair(sport), press = t => p.c.evaluate(t => [...document.querySelectorAll('button')].find(x => t.test ? 0 : x.textContent.trim().toLowerCase() === t).click(), t), f = p.c.frames().find(f => f !== p.c.mainFrame());
    const fits = w => w.evaluate(() => [...document.querySelectorAll('body *')].filter(n => /scaleX/.test(n.style.transform)).map(n => n.textContent.trim().slice(0, 40) + ' ' + Number(/scaleX\(([\d.]+)/.exec(n.style.transform)[1]).toFixed(2)).sort());
    await p.show({}); const live = await p.c.evaluate(() => { const v = document.querySelector('#vLive, .view[data-view="live"]'), t = [...document.querySelectorAll('nav button, .views button, [data-vp], [data-v]')].filter(x => /setup|connections/i.test(x.textContent)); t[0].click(); return [v.hidden, document.getElementById('preview').getBoundingClientRect().width > 0, getComputedStyle(v).visibility]; });
    assert.deepEqual(live, [true, true, 'hidden'], sport); await p.show({ names: { home: 'Fort Bend Christian Academy of Sugar Land', away: 'Logos Preparatory Academy of Texas' }, mascots: { home: 'Mighty Mountain Eagles', away: 'Lions' } }); await sleep(500);
    await press('live'); await sleep(500); assert.deepEqual(await fits(f), await fits(p.o), sport); assert.equal(await p.c.evaluate(() => getComputedStyle(document.querySelector('#vLive, .view[data-view="live"]')).visibility), 'visible'); await p.done(); }
});
test('disconnected: a typed record stays when the stat keeper had none, and the title card keeps the district record', async () => {
  for (const sport of ['football', 'basketball', 'soccer', 'baseball', 'volleyball']) {
    const p = await pair(sport, typed(sport, '9-9', '9-2')); await p.show({ records: { home: { overall: '16-5', district: '1-0' }, away: { overall: '', district: '' } } }); await off(p, sport); await sleep(500);
    assert.deepEqual((await box(p, sport)).map(x => x[1]).sort(), ['16-5', '9-2'], sport); assert.deepEqual([...p.c.errors, ...p.o.errors], []); await p.done(); }
  const p = await pair('basketball'); await p.show({}); await p.c.evaluate(() => { const t = document.querySelector('#tiles button'); t.click(); t.ondblclick(); }); await sleep(900); await off(p, 'basketball'); await sleep(500);
  assert.deepEqual((await recs(p, '.pg-team .rc')).sort(), ['16-5 · 1-0 District', '3-7 · 0-0 District']); await p.done();
});
const title = (p, lower) => p.c.evaluate(lower => { const t = [...document.querySelectorAll('button.tile')].find(x => /^title/i.test(x.textContent.trim())); t.click(); if (lower) document.querySelector('[data-tcs="lower"]').click(); t.ondblclick(); }, lower);
test('volleyball: a title card that\'s up takes the final\'s records in both styles, and keeps each record with its team when the sides are swapped', async () => {
  for (const lower of [false, true]) { const p = await pair('volleyball', typed('volleyball', '', '')); await p.show({}); await title(p, lower); await sleep(1500);
    const seen = () => p.o.evaluate(lower => (lower ? ['.tcl .tx.L', '.tcl .tx.R'] : ['#pgL', '#pgR']).map(q => document.querySelector(q).textContent.replace(/.*(Eagles|Lions)/i, '$1 ')), lower);
    assert.deepEqual(await seen(), ['Lions 3-7 · 0-0 District', 'Eagles 16-5 · 1-0 District']); await p.show({ status: 'final', recordsAfter: AFTER }); assert.deepEqual(await seen(), ['Lions 3-8 · 0-1 District', 'Eagles 17-5 · 2-0 District']);
    await p.c.evaluate(() => [...document.querySelectorAll('button')].find(x => /swap/i.test(x.textContent)).click()); await sleep(700); assert.deepEqual(await seen(), ['Eagles 17-5 · 2-0 District', 'Lions 3-8 · 0-1 District']); assert.deepEqual([...p.c.errors, ...p.o.errors], []); await p.done(); }
});
test('baseball: a record entered, or cleared, while the title card is up', async () => {
  const p = await pair('baseball', typed('baseball', '', '')), R = (h, a) => ({ records: { home: { overall: h, district: '' }, away: { overall: a, district: '' } } }); await p.show(R('16-5', '')); await title(p, false); await sleep(1500);
  const seen = () => p.o.evaluate(() => ['mtL', 'mtR'].map(i => { const n = document.querySelector('#' + i + ' .rc'); return getComputedStyle(n).visibility === 'hidden' ? '' : n.textContent; })); assert.deepEqual(await seen(), ['', '16-5']); await p.show(R('16-5', '3-7')); assert.deepEqual(await seen(), ['3-7', '16-5']); await p.show(R('', '3-7')); assert.deepEqual(await seen(), ['3-7', '']); assert.deepEqual([...p.c.errors, ...p.o.errors], []); await p.done();
});

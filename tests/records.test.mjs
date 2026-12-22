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
test('a record typed on the scorebug: the one going in goes up too, any other stays as typed', async () => {
  const t = (name, rec) => ({ name, rec, bg: '#063E0C', fg: '#FFFFFF', score: 0, to: 3, fouls: 0, full: '', mascot: '', logo: '' });
  for (const [sport, sel] of [['football', '.pan .rec'], ['basketball', '.info .rc']]) { const p = await pair(sport, { home: t('FBCA', '16-5'), away: t('TCS', '4-7') }); await p.show({}); assert.deepEqual(await recs(p, sel), ['4-7', '16-5'], sport); await p.show({ status: 'final', recordsAfter: AFTER }); assert.deepEqual(await recs(p, sel), ['4-7', '17-5'], sport); await p.done(); }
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

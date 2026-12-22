// What the announcer pages say, from made-up games.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, browser, open, text, sleep, META, play, ballGame } from './lib.mjs';

let site, b;
before(async () => { site = await serve(); b = await browser(); });
after(async () => { await b.close(); site.close(); });
const page = async sport => { const p = await open(b, site, `/graphics/${sport}-announcers.html`); await sleep(200);
  p.show = async (meta, events) => { await p.evaluate(s => show(s), { meta: { ...META, ...meta }, events }); await sleep(60); };
  p.per = () => text(p, '#sb .per'); p.tab = t => p.click(`[data-tab=${t}]`); p.pane = t => text(p, `[data-pane=${t}]`); return p; };
const K = n => Array(n).fill({ k: 'pa', code: 'K' });

test('baseball: Mid and End, Final, and an inning corrected by hand', async () => {
  const p = await page('baseball');
  for (const [acts, meta, want] of [[K(3), {}, /Mid 1st/i], [K(6), {}, /End 1st/i], [K(42), { status: 'final' }, /^Final$/i], [K(48), { status: 'final' }, /8 inn/i],
    [[...K(15), { fix: { inn: 3, top: true, o: 2, bases: [null, null, null] } }], {}, /Top 3rd/i]]) { await p.show(meta, ballGame(acts)); assert.match(await p.per(), want); }
  await p.show({ order: undefined }, ballGame(['1B', '2B', '3B', 'HR'].map(code => ({ k: 'pa', code })), { ...META, order: undefined }));
  assert.doesNotMatch(await p.pane('talk'), /cycle/i); assert.deepEqual(p.errors, []); await p.context().close();
});
test('soccer: a shootout, an own goal, Halftime and Final', async () => {
  const p = await page('soccer'), goal = (s, per = '1H') => play('goal', s, s === 'home' ? 'h7' : 'a5', per, { min: '12' });
  await p.show({ period: 'SO' }, [goal('home'), goal('away'), play('pkm', 'home', 'h7', 'SO', { note: 'SO goal' })]);
  assert.match(await text(p, '#last'), /scored in the shootout/); assert.match(await p.per(), /1.0/);
  await p.show({ period: '1H' }, [play('og', 'away', 'a5', '1H', { min: '12' })]); await p.tab('players'); assert.match(await p.pane('players'), /FBCA\W+1/); await p.tab('talk');
  await p.show({ period: '1H', status: 'half', clock: { run: false, base: 2400000 } }, [goal('home')]); assert.match(await p.per(), /Halftime/i);
  await p.show({ period: '2H', status: 'final', clock: { run: false, base: 2970000 } }, [goal('home'), goal('home', '2H'), goal('away', '2H')]);
  assert.match(await p.per(), /Final/i); assert.match(await p.pane('talk'), /won/); assert.deepEqual(p.errors, []); await p.context().close();
});
test('basketball: Halftime and Final', async () => {
  const p = await page('basketball'), k = [play('m2', 'home', 'h1', '1Q'), play('m3', 'away', 'a1', '2Q'), play('m2', 'home', 'h2', '4Q')];
  await p.show({ period: '2Q', status: 'half' }, k.slice(0, 2)); assert.match(await p.per(), /Halftime/i);
  await p.show({ period: '4Q', status: 'final' }, k); assert.match(await p.per(), /Final/i); assert.match(await p.pane('talk'), /won/); assert.doesNotMatch(await p.pane('talk'), /leads/);
  assert.deepEqual(p.errors, []); await p.context().close();
});
test('volleyball: a run from a set\'s first serve', async () => {
  const p = await page('volleyball'), pt = (s, id) => play('pt', s, id, '', { data: { how: 'K' } });
  const start = [play('lineup', 'home', 'team', '', { data: { order: [1, 2, 3, 4, 5, 6].map(i => 'h' + i), libs: [] } }), play('lineup', 'away', 'team', '', { data: { order: [1, 2, 3, 4, 5, 6].map(i => 'a' + i), libs: [] } }), play('set', 'home', 'team', '', { data: { n: 1 } })];
  await p.show({}, [...start, ...Array.from({ length: 5 }, () => pt('home', 'h1'))]); assert.match(await p.pane('talk'), /5 straight points/);
  await p.show({}, [...start, pt('away', 'a1'), ...Array.from({ length: 5 }, () => pt('home', 'h1'))]); assert.match(await p.pane('talk'), /4 straight points/);
  assert.deepEqual(p.errors, []); await p.context().close();
});

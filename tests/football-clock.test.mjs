// The football scorebug shares its game clock with the stat keeper's server (on this computer), and the announcer page
// shows it. The scorebug, server and page are the real ones.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, browser, open, worker, engine, text, sleep, META, ROOT } from './lib.mjs';

let site, b, w, bug, id, n = 0;
const F = engine('football'), evs = [], KEY = 'test-key';
const get = async () => (await fetch(w.base + '/state?game=football')).json();
const post = (path, body) => fetch(`${w.base}${path}?game=football`, { method: 'POST', headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const play = async (type, data, side = 'home') => { const e = { id: 'fcplay' + String(++n).padStart(3, '0'), side, player: 'team', type, period: '', at: Date.now(), data }; evs.push(e); e.data = { ...data, sit: structuredClone(F.replay({}, evs).sit) }; await post('/events', { gameId: id, events: [e] }); };
// How the pages work it out: the time left now, or null when no clock is shared
const left = m => m.clockSrc === 'scorebug' && m.clock ? (m.clock.base - (m.clock.run ? Date.now() - m.clock.startedAt : 0)) / 1000 : null;
const until = async (what, ok) => { for (let i = 0; i < 40; i++) { const m = (await get()).meta; if (ok(m)) return m; await sleep(150); } assert.fail(what + ': ' + JSON.stringify((await get()).meta.clock)); };
const click = sel => bug.evaluate(sel => document.querySelector(sel).click(), sel);
const status = () => bug.evaluate(() => document.getElementById('clockShareStatus').textContent);

// The real connection, not the made-up one: the page's own WebSocket and fetch, to the worker on this computer
const real = async url => { const c = await b.newContext({ serviceWorkers: 'block' }), p = await c.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(String(e)));
  await p.route('**/*', r => /^http:\/\/(127\.0\.0\.1|localhost)|^(data|blob):/.test(r.request().url()) ? r.continue() : r.abort()); return { p, go: () => p.goto(site.base + url) }; };
before(async () => {
  site = await serve(); b = await browser(); w = await worker('stat-keeper', { STAT_KEY: KEY }); w.base = w.base.replace('127.0.0.1', 'localhost'); id = (await get()).meta.gameId;
  await post('/meta', { gameId: id, meta: { names: META.names } });
  const o = await real('/graphics/football-scorebug.html?api=' + encodeURIComponent(w.base)); bug = o.p; await bug.addInitScript(() => localStorage.setItem('eota-football-follow', '1')); await o.go(); await sleep(1200);
});
after(async () => { await b.close(); await w.stop(); site.close(); });

test('it asks for the key once, and says when the key is wrong', async () => {
  assert.match(await status(), /Enter the stat keeper key/); const enter = k => bug.evaluate(k => { document.getElementById('skKey').value = k; document.getElementById('skKeySave').click(); }, k);
  await enter('nope'); await sleep(900); assert.match(await status(), /turned down/); assert.equal(left((await get()).meta), null);
  await enter(KEY); const m = await until('shared', m => left(m) === 720); assert.equal(m.clock.run, false); await sleep(400); assert.match(await status(), /clock shared/);
});
test('starting, setting and stopping the clock', async () => {
  await play('fix', { poss: 'home', phase: 'scrim', down: 1, dist: 10, spot: 25 }); await play('play', { k: 'run', yds: 4 });
  await click('#btnRun'); await until('running', m => m.clock.run); await sleep(1500);
  const shown = await bug.evaluate(() => document.getElementById('cClk').textContent), m = (await get()).meta, [mm, ss] = shown.split(':').map(Number); assert.ok(Math.abs(mm * 60 + ss - left(m)) < 1.6, `${shown} on the bug, ${left(m)} shared`);
  const revs = (await get()).rev; await sleep(2000); assert.equal((await get()).rev, revs, 'a running clock isn\'t sent over and over');
  await click('#btnRun'); await until('stopped', m => !m.clock.run); await bug.evaluate(() => { document.getElementById('setClk').value = '3:07'; document.getElementById('btnSet').click(); }); await until('set', m => left(m) === 187);
});
test('one second either way goes out at once', async () => {
  await sleep(600); await click('[data-adj="-1000"]'); await until('3:06', m => left(m) === 186); await sleep(400); await click('[data-adj="1000"]'); await until('3:07', m => left(m) === 187);
});
test('a backup scorebug on another computer leaves the clock and halftime alone, until something is changed there', async () => {
  const o = await real('/graphics/football-scorebug.html?api=' + encodeURIComponent(w.base)); await o.p.addInitScript(k => { localStorage.setItem('eota-football-follow', '1'); localStorage.setItem('eota-stats-key', JSON.stringify(k)); }, KEY); await o.go(); await sleep(2500);
  const b2 = sel => o.p.evaluate(sel => document.querySelector(sel).click(), sel), seen = async ms => { const all = []; for (let i = 0; i < ms / 200; i++) { const m = (await get()).meta; all.push([left(m), m.status || '']); await sleep(200); } return new Set(all.map(String)); };
  assert.deepEqual([...await seen(1600)], ['187,'], 'just opened, at 12:00'); await b2('[data-q="3"]'); assert.deepEqual([...await seen(1600)], ['187,'], 'on another quarter');
  await click('#btnRun'); await until('the on-air one still shares', m => m.clock.run); await click('#btnRun'); await until('stopped', m => !m.clock.run); await bug.evaluate(() => { document.getElementById('setClk').value = '3:07'; document.getElementById('btnSet').click(); }); await until('back', m => left(m) === 187);
  await b2('[data-q="1"]'); await o.p.evaluate(() => { document.getElementById('setClk').value = '2:00'; document.getElementById('btnSet').click(); }); await until('taking over', m => left(m) === 120); await o.p.context().close();
  await bug.evaluate(() => { document.getElementById('setClk').value = '3:07'; document.getElementById('btnSet').click(); }); await click('[data-adj="-1000"]'); await click('[data-adj="1000"]'); await sleep(300); await click('#btnRun'); await until('running again', m => m.clock.run); await click('#btnRun'); await until('stopped', m => !m.clock.run);
  await bug.evaluate(() => { document.getElementById('setClk').value = '3:07'; document.getElementById('btnSet').click(); }); await until('3:07 again', m => left(m) === 187); assert.deepEqual(o.p.errors, []);
});
const set = (p, v) => p.evaluate(v => { document.getElementById('setClk').value = v; document.getElementById('btnSet').click(); }, v);
const steady = async (ms, ok, what) => { for (let i = 0; i < ms / 150; i++) { const m = (await get()).meta; assert.ok(ok(m), what + ': ' + JSON.stringify([m.clock, m.status])); await sleep(150); } };
test('a backup sends nothing by itself: a lost connection, a timeout on its own running clock, a Final taken back, its clock running out', async () => {
  const o = await real('/graphics/football-scorebug.html?api=' + encodeURIComponent(w.base)), c = o.p.context(); await o.p.addInitScript(k => { localStorage.setItem('eota-football-follow', '1'); localStorage.setItem('eota-stats-key', JSON.stringify(k)); }, KEY); await o.go(); await sleep(1800);
  assert.match(await o.p.evaluate(() => document.getElementById('clockShareStatus').textContent), /Another computer/);
  await post('/meta', { gameId: id, meta: { status: 'final' } }); await sleep(600); await post('/meta', { gameId: id, meta: { status: '' } }); await steady(1500, m => left(m) === 187 || left(m) === null, 'Final taken back'); await until('on air again', m => left(m) === 187);
  await o.p.evaluate(() => { const f = document.getElementById('follow'); for (const on of [false, true]) { f.checked = on; f.onchange({ target: f }); } }); await steady(2000, m => left(m) === 187, 'connected again');
  // started by hand on the backup, then taken back on the air
  await set(o.p, '0:09'); await until('the backup', m => left(m) === 9); await o.p.evaluate(() => document.getElementById('btnRun').click()); await until('it runs', m => m.clock.run); await set(bug, '3:07'); await until('on air', m => left(m) === 187);
  await play('to', {}, 'home'); await steady(1500, m => left(m) === 187, 'a timeout'); await o.p.evaluate(() => document.getElementById('btnRun').click()); await until('the backup, by hand', m => m.clock.run); await sleep(300); await set(bug, '3:07'); await until('on air', m => left(m) === 187 && !m.clock.run); await steady(9500, m => left(m) === 187, 'the backup at 0:00');
  assert.deepEqual(o.p.errors, []); await c.close();
});
test('the page on the air is reloaded: it still shares, even when its last change never got through', async () => {
  await click('#btnRun'); await until('running', m => m.clock.run); await bug.route('**/meta?game=football', r => r.abort()); await click('#btnRun'); await sleep(500); await bug.unroute('**/meta?game=football'); assert.equal((await get()).meta.clock.run, true);
  await bug.reload(); await until('stopped', m => !m.clock.run); await sleep(400); await set(bug, '3:07'); await until('3:07', m => left(m) === 187);
});
test('a stopped clock set a few hundredths off is shared exactly', async () => {
  await bug.evaluate(() => { const b = document.querySelector('[data-adj="1000"]'), was = b.dataset.adj; b.dataset.adj = '-30'; b.click(); b.dataset.adj = was; }); await until('186.97', m => left(m) === 186.97); await sleep(300); await set(bug, '3:07'); await until('3:07', m => left(m) === 187);
});
test('a long run of failed sends: the page on the air still knows the clock is its own', async () => {
  let n = 0; await bug.route('**/meta?game=football', r => { n++; return r.fulfill({ status: 503, body: '{}' }); }); await click('#btnRun'); for (let i = 0; i < 150 && n < 10; i++) await sleep(250); assert.ok(n >= 10, n + ' tries');
  assert.match(await status(), /Couldn't share/); await bug.unroute('**/meta?game=football'); await until('it runs', m => m.clock.run); await click('#btnRun'); await until('stopped', m => !m.clock.run); await set(bug, '3:07'); await until('3:07', m => left(m) === 187);
});
test('a scorebug that isn\'t the one sharing says so only while another one is', async () => {
  const o = await real('/graphics/football-scorebug.html?api=' + encodeURIComponent(w.base)); await o.p.addInitScript(k => { localStorage.setItem('eota-football-follow', '1'); localStorage.setItem('eota-stats-key', JSON.stringify(k)); }, KEY); await o.go(); await sleep(1500);
  const says = () => o.p.evaluate(() => document.getElementById('clockShareStatus').textContent); assert.match(await says(), /Another computer/); await post('/meta', { gameId: id, meta: { clockSrc: '' } }); await sleep(700); assert.match(await says(), /isn't being shared/); await o.p.context().close();
  await set(bug, '3:08'); await until('back', m => left(m) === 188); await sleep(300); await set(bug, '3:07'); await until('3:07', m => left(m) === 187);
});
test('the announcer page shows it', async () => {
  const o = await real('/graphics/football-announcers.html?api=' + encodeURIComponent(w.base)); await o.go(); await sleep(1200);
  assert.match(await text(o.p, '#sb'), /1st.*3:07/i); await o.p.context().close();
});
test('fbca.tv\'s box score and Roku show it too', async () => {
  const o = await real('/boxscore/?game=football&skapi=' + encodeURIComponent(w.base)); await o.go(); await sleep(1800);
  const t = (await o.p.innerText('body')).replace(/\s+/g, ' '); assert.match(t, /3:07 1ST QUARTER/i); assert.match(t, /2nd & 6/i); assert.deepEqual(o.p.errors, []); await o.p.context().close();
  const d = await (await fetch(w.base + '/tv?game=football')).json(); assert.equal(d.ok, true); assert.equal(d.clock.kind, 'down'); assert.equal(d.clock.ms, 187000); assert.equal(d.down.dd, '2nd & 6');
});
test('between quarters no clock is shown until both are on the same quarter', async () => {
  await click('[data-q="2"]'); await until('held back', m => left(m) === null); await sleep(700); assert.match(await status(), /same quarter/);
  await play('per', { q: '2Q' }); await until('shared again', m => left(m) === 720);
});
test('halftime, and the 3rd quarter', async () => {
  await click('[data-q="HALF"]'); await until('halftime', m => m.status === 'half' && left(m) === null);
  await bug.reload(); await sleep(1500); assert.equal((await get()).meta.status, 'half', 'reloaded at halftime'); await click('[data-q="2"]'); await until('HALF was a mistake', m => m.status !== 'half');
  await click('[data-q="HALF"]'); await until('halftime', m => m.status === 'half'); await play('per', { q: '3Q' }); await until('halftime over', m => m.status !== 'half'); await click('[data-q="3"]'); await until('3rd', m => left(m) === 720);
});
test('Final is the stat keeper\'s, and the scorebug leaves it alone', async () => {
  await click('#btnRun'); await until('running', m => m.clock.run); await post('/meta', { gameId: id, meta: { status: 'final', score: { home: 0, away: 0 } } }); await sleep(700); const rev = (await get()).rev;
  await click('#btnRun'); await click('[data-q="FINAL"]'); await sleep(1200); const s = await get(); assert.equal(s.meta.status, 'final'); assert.equal(s.rev, rev); assert.deepEqual(bug.errors, []);
});
test('Follow turned off: the clock comes down, and nothing more is shared', async () => {
  await post('/meta', { gameId: id, meta: { status: '' } }); await sleep(400); await click('[data-q="3"]'); await click('#btnRun'); await until('running', m => m.clock.run && left(m) !== null); await bug.evaluate(() => { const f = document.getElementById('follow'); f.checked = false; f.onchange({ target: f }); }); await until('down', m => left(m) === null); await sleep(400);
  const rev = (await get()).rev; await click('[data-q="3"]'); await click('#btnRun'); await sleep(1500); assert.equal((await get()).rev, rev);
});

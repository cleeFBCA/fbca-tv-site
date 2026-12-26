// The home page and fbca.tv/boxscore: which game shows on a doubleheader night, and the page around the player.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, browser, open, json, text, sleep } from './lib.mjs';

let site, b;
before(async () => { site = await serve(); b = await browser(); });
after(async () => { await b.close(); site.close(); });

// What the bar and the caption under the video say: "LIVE · GIRLS BASKETBALL"
const onAir = p => p.evaluate(() => (document.getElementById('tag').textContent + ' · ' + document.getElementById('capK').textContent.replace(/^[^:]*: /, '').replace(/,.*/, '')).toUpperCase());
const GAMES = '#games [data-id]';
const at = (day, time) => Date.parse(`2027-01-${day}T${time}:00-06:00`);
const G = (id, start, sport) => ({ id, start: `2027-01-${start}:00-06:00`, sport, opponent: 'Visitors', homeAway: 'home', location: null, notes: null, status: null });
const SCHEDULE = { version: 1, streamUrl: 'https://x/playlist.m3u8', games: [
  G('sg', '18T17:00', 'Girls Soccer'), G('sb', '18T19:00', 'Boys Soccer'), G('gb', '22T18:00', 'Girls Basketball'), G('bb', '22T19:30', 'Boys Basketball'), G('one', '26T18:00', 'Boys Basketball')] };
const game = (sport, who, startedAt, plays, status = '') => ({ rev: 1, events: plays.map((t, i) => ({ id: `ev${who}${String(i).padStart(4, '0')}`, side: 'home', player: 'h00001', type: sport === 'soccer' ? 'goal' : 'm2', period: sport === 'soccer' ? '1H' : '1Q', at: t })),
  meta: { gameId: 'g' + who, names: { home: 'FBCA ' + who, away: 'OPP' }, colors: { home: '#17402B', away: '#1F3A93' }, rosters: { home: [{ id: 'h00001', num: '1', name: 'Player One' }], away: [] }, startedAt, period: sport === 'soccer' ? '1H' : '4Q', status } });
const every = (from, to) => { const o = []; for (let t = from; t <= to; t += 300000) o.push(t); return o; };
const EMPTY = { rev: 0, meta: { startedAt: 0, names: { home: '', away: '' } }, events: [] };
const answers = (state, sport, ctl = {}) => async (r, u) => {
  if (u.includes('schedule.json')) { ctl.reads = (ctl.reads || 0) + 1; await (ctl.fail ? r.abort() : json(r, SCHEDULE)); return true; }
  if (u.includes('/state?game=')) { await json(r, state && u.endsWith('=' + sport) ? state : EMPTY); return true; }
  if (u.includes('hls') && u.endsWith('.js')) { await r.fulfill({ contentType: 'text/javascript', body: PLAYER }); return true; }
  return false;
};

// [what, sport, now, the stat keeper's game, the box score, the game named under the video]
const bb = 'basketball', so = 'soccer', girls = (a, z, s) => game(bb, 'Girls', at(22, '17:30'), every(a, z), s);
const NIGHTS = [
  ['the girls, before the boys', bb, at(22, '18:30'), girls(at(22, '18:02'), at(22, '18:29')), 'Girls', 'GIRLS BASKETBALL'],
  ['the girls running past the boys\' window', bb, at(22, '19:26'), girls(at(22, '18:02'), at(22, '19:25')), 'Girls', 'GIRLS BASKETBALL'],
  ['the girls in overtime', bb, at(22, '19:40'), girls(at(22, '18:02'), at(22, '19:38')), 'Girls', 'GIRLS BASKETBALL'],
  ['the girls final, before the boys\' window', bb, at(22, '19:20'), girls(at(22, '18:02'), at(22, '19:15'), 'final'), 'Girls', 'GIRLS BASKETBALL'],
  ['the girls final, in the boys\' window', bb, at(22, '19:26'), girls(at(22, '18:02'), at(22, '19:20'), 'final'), null, 'BOYS BASKETBALL'],
  ['the girls over, Final forgotten', bb, at(22, '20:00'), girls(at(22, '18:02'), at(22, '19:20')), null, 'BOYS BASKETBALL'],
  ['the boys started early', bb, at(22, '19:20'), game(bb, 'Boys', at(22, '19:18'), []), 'Boys', 'BOYS BASKETBALL'],
  ['the boys', bb, at(22, '20:00'), game(bb, 'Boys', at(22, '19:28'), every(at(22, '19:33'), at(22, '19:59'))), 'Boys', 'BOYS BASKETBALL'],
  ['the girls\' game set up the day before', bb, at(22, '18:30'), game(bb, 'Girls', at(21, '14:00'), every(at(22, '18:02'), at(22, '18:29'))), 'Girls', 'GIRLS BASKETBALL'],
  ['last week\'s game still on the stat keeper', bb, at(22, '18:10'), game(bb, 'Old', at(15, '18:00'), every(at(15, '18:02'), at(15, '19:20')), 'final'), null, 'GIRLS BASKETBALL'],
  ['soccer: the girls started a little early', so, at(18, '19:05'), game(so, 'Girls', at(18, '16:30'), [at(18, '16:53'), at(18, '17:30'), at(18, '18:58')]), 'Girls', 'GIRLS SOCCER'],
  ['soccer: the boys', so, at(18, '19:40'), game(so, 'Boys', at(18, '18:50'), [at(18, '19:05'), at(18, '19:39')]), 'Boys', 'BOYS SOCCER'],
  ['New Game pressed early for the boys, with no Start', bb, at(22, '20:30'), game(bb, 'Boys', at(22, '18:40'), every(at(22, '19:33'), at(22, '20:05')), 'final'), 'Boys', 'BOYS BASKETBALL'],
  ['the boys, New Game pressed early, starting 2 minutes early', bb, at(22, '20:30'), game(bb, 'Boys', at(22, '18:20'), every(at(22, '19:28'), at(22, '20:05')), 'final'), 'Boys', 'BOYS BASKETBALL'],
  ['the girls delayed past the boys\' start, with no Start', bb, at(22, '20:30'), game(bb, 'Girls', at(22, '17:30'), every(at(22, '19:40'), at(22, '20:20')), 'final'), null, 'BOYS BASKETBALL'],
  ['the boys, New Game pressed before the girls\' start', bb, at(22, '20:30'), game(bb, 'Boys', at(22, '17:30'), every(at(22, '19:33'), at(22, '20:05')), 'final'), 'Boys', 'BOYS BASKETBALL'],
  ['a single game set up the day before', bb, at(26, '18:30'), game(bb, 'Boys', at(25, '18:00'), every(at(26, '18:02'), at(26, '18:29'))), 'Boys', 'BOYS BASKETBALL'],
];
for (const [what, sport, now, state, shows, named] of NIGHTS) test('doubleheaders: ' + what, async () => {
  let p = await open(b, site, '/#boxscore', { clock: now, answer: answers(state, sport) });
  await p.clock.runFor(1500); await sleep(300);
  const box = await p.evaluate(() => document.getElementById('livebox').hidden ? null : document.getElementById('livebox').innerText.toUpperCase());
  assert.equal(box && ['Girls', 'Boys', 'Old'].find(w => box.includes('FBCA ' + w.toUpperCase())), shows, 'home page box score');
  assert.equal(await onAir(p), 'LIVE · ' + named);
  // An early goal of the girls' counts (the score isn't cut off at the boys' start)
  if (what.includes('a little early')) assert.match(box, /\b3\b/);
  assert.deepEqual(p.errors, []); await p.context().close();
  p = await open(b, site, '/boxscore/', { clock: now, answer: answers(state, sport) });
  await p.clock.runFor(1500); await sleep(300);
  const page = (await p.innerText('body')).toUpperCase();
  if (shows) assert.ok(page.includes('FBCA ' + shows.toUpperCase()), 'box score page'); else assert.ok(!/FBCA (GIRLS|BOYS|OLD)/.test(page), 'box score page waits for the next game');
  assert.deepEqual(p.errors, []); await p.context().close();
});

for (const [zone, note] of [['America/Chicago', ''], ['America/Denver', ' CT'], ['Asia/Tokyo', ' CT']]) test('times are Central in ' + zone, async () => {
  const p = await open(b, site, '/#schedule', { clock: at(22, '17:20'), zone, answer: answers() });
  await p.clock.runFor(1500); await sleep(200);
  assert.match(await text(p, '#games .poster .ln'), new RegExp('^Friday, January 22, 6:00 PM' + note + '$'));
  assert.equal(await text(p, '#games .gslab .d'), 'JAN 22 FRI'.replace(/^JAN/, 'Jan').replace(/FRI$/, 'Fri')); assert.equal(await text(p, '#games .ggl .tm'), '7:30 PM');
  assert.equal(await text(p, '#nowS'), 'Girls Basketball, starts at 6:00 PM' + note);
  await p.locator(GAMES).first().click(); assert.equal(await text(p, '#modalWhen'), 'Friday, January 22, 6:00 PM Central');
  await p.context().close();
});

test('a tab left open keeps up with the schedule', async () => {
  const p = await open(b, site, '/', { clock: at(18, '20:30'), answer: answers() });
  await p.clock.runFor(1500); await sleep(200); assert.equal(await onAir(p), 'LIVE · BOYS SOCCER');
  await p.clock.fastForward(2 * 3600e3); await p.clock.runFor(31000); await sleep(200);
  assert.equal(await onAir(p), 'REPLAY · BOYS SOCCER'); assert.match(await p.locator('#games .poster .k').textContent(), /Girls Basketball/);
  await p.clock.fastForward(at(22, '17:30') - at(18, '22:31')); await p.clock.runFor(31000); await sleep(200);
  assert.match(await onAir(p), /SOON · GIRLS BASKETBALL/);
  await p.context().close();
});

test('a schedule that failed to load is asked for again, and a loaded one is kept', async () => {
  const ctl = { fail: true }, p = await open(b, site, '/', { clock: at(18, '12:00'), answer: answers(null, '', ctl) });
  await p.clock.runFor(1500); assert.equal(await p.locator(GAMES).count(), 0);
  ctl.fail = false; await p.clock.runFor(31000); await sleep(200); assert.equal(await p.locator(GAMES).count(), 5);
  ctl.fail = true; await p.clock.runFor(660000); await sleep(200); assert.equal(await p.locator(GAMES).count(), 5);
  await p.context().close();
});

// hls.js, played by a minute of silence
const PLAYER = `(() => { const wav = () => { const n = 480000, b = new Uint8Array(44 + n), d = new DataView(b.buffer), w = (o, s) => [...s].forEach((c, i) => { b[o + i] = c.charCodeAt(0); });
  w(0, 'RIFF'); d.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, 8000, true); d.setUint32(28, 8000, true); d.setUint16(32, 1, true); d.setUint16(34, 8, true); w(36, 'data'); d.setUint32(40, n, true); b.fill(128, 44); return URL.createObjectURL(new Blob([b], { type: 'audio/wav' })); };
  class H { static isSupported() { return true; } constructor() { this.h = {}; this.levels = []; } loadSource() {} attachMedia(v) { v.src = wav(); setTimeout(() => this.h.m && this.h.m(), 50); } on(e, f) { if (e === 'm') this.h.m = f; } destroy() { this.h = {}; } startLoad() {} }
  H.Events = { MANIFEST_PARSED: 'm', ERROR: 'e' }; H.ErrorTypes = {}; window.Hls = H; })();`;
for (const [what, js, want] of [
  ['just watching', '0', [false, true]], ['paused', 'btnWatch.click(); setTimeout(() => video.pause(), 100)', [true, false]],
  ['sound on from the player', 'video.muted = false', [false, false]], ['muted again', 'btnWatch.click(); setTimeout(() => { video.muted = true; }, 100)', [false, true]],
]) test('the player keeps the viewer\'s choice when it reconnects: ' + what, async () => {
  const p = await open(b, site, '/', { answer: answers() }); await sleep(500);
  await p.evaluate(js); await sleep(300);
  for (let i = 0; i < 2; i++) { await p.evaluate('reloadStream()'); await sleep(700); }
  assert.deepEqual(await p.evaluate('[video.paused, video.muted]'), want); await p.context().close();
});

test('the opening gets out of the way by itself, even when the video never loads', async () => {
  const p = await open(b, site, '/', { intro: true, answer: answers() }); assert.equal(await p.locator('#open').isVisible(), true);
  await p.locator('#open').waitFor({ state: 'hidden', timeout: 15000 }); assert.deepEqual(p.errors, []); await p.context().close();
});
test('every door opens beside the video, and Escape or Back closes it', async () => {
  const p = await open(b, site, '/', { size: { width: 1280, height: 800 }, clock: at(18, '12:00'), answer: answers() }); await p.clock.runFor(1500);
  for (const [name, id] of [['Schedule', 'schedule'], ['Box score', 'boxscore'], ['Archives', 'archives'], ['Vote', 'vote'], ['Ways to Watch', 'ways']]) {
    await p.locator('#nav').getByRole('link', { name, exact: true }).click(); await p.clock.runFor(1200); await sleep(800);
    assert.ok(await p.locator('#v-' + id).isVisible(), name); const [v, panel] = await Promise.all(['#player', '#panel'].map(s => p.locator(s).boundingBox()));
    assert.ok(v.width > 300 && v.x + v.width <= panel.x + 1, name + ' leaves the video uncovered');
    await p.keyboard.press('Escape'); await p.clock.runFor(1200); await sleep(800); assert.equal(await p.locator('#v-' + id).isVisible(), false, name + ' closed');
  }
  assert.deepEqual(p.errors, []); await p.context().close();
});
test('the archive wall has no hole at the end, for any sport', async () => {
  for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 800 }]) {
    const p = await open(b, site, '/#archives', { size, answer: answers() });
    for (const name of await p.locator('#rchips button').allInnerTexts()) {
      await p.locator('#rchips').getByRole('button', { name, exact: true }).click();
      const [wall, last] = await p.evaluate(() => ['#wall', '#wall .rep:last-child'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.right, r.bottom].map(Math.round); }));
      assert.deepEqual(last, wall, name + ' at ' + size.width);
    }
    assert.deepEqual(p.errors, []); await p.context().close();
  }
});

// ---- The bar, the box score and the archives during a game ----
const LIVE = at(22, '18:30'), show = async (state, sport, size, url = '/#boxscore', o = {}) => { const p = await open(b, site, url, { size, clock: LIVE, answer: answers(state, sport), ...o }); await p.clock.runFor(2500); await sleep(500); return p; };
const named = (g, home, away) => { g.meta.names = { home, away }; return g; };
test('the page keeps going through the start of the second game', async () => {
  const p = await open(b, site, '/', { clock: Date.parse('2027-01-22T19:29:57-06:00'), answer: answers(girls(at(22, '18:02'), at(22, '19:28')), bb) });
  await p.clock.runFor(8000); await sleep(200); assert.deepEqual(p.errors, []); assert.match(await onAir(p), /LIVE/); await p.context().close();
});
test('FBCA is never cut short in the bar, and both names show on the scoreboard', async () => {
  for (const [width, height] of [[1024, 768], [1280, 800], [1440, 900], [1920, 1080], [390, 844], [844, 390]]) {
    const p = await show(named(girls(at(22, '18:02'), at(22, '18:29')), 'FBCA', 'SECOND BAPTIST'), bb, { width, height });
    const r = await p.evaluate(() => { const cut = e => e.scrollWidth > e.clientWidth + 1, q = s => [...document.querySelectorAll(s)];
      return { bar: q('#score .n').filter(e => e.offsetParent && (e.textContent === 'FBCA' ? cut(e) : e.clientWidth < e.scrollWidth * .7)).length, slabs: q('#livebox .board .tm').map(e => Math.round(e.getBoundingClientRect().width)), names: q('#livebox .board .tm .tn > span').map(e => [e.textContent, e.clientWidth, cut(e)]),
        over: q('#livebox .board').some(e => e.scrollWidth > e.clientWidth + 1) }; });
    assert.equal(r.bar, 0, 'bar at ' + width); assert.equal(r.over, false, 'board at ' + width); assert.ok(r.slabs.every(w => w > 44), width + ': ' + r.slabs); assert.ok(r.names.every(([, w, c]) => w > 30 && !c), width + ': ' + JSON.stringify(r.names));
    await p.context().close();
  }
});
test('Watch on a phone: both sides of the game panel are level, and it goes back to the next game after', async () => {
  const p = await show(named(girls(at(22, '18:02'), at(22, '18:29')), 'FBCA', 'SECOND BAPTIST SCHOOL'), bb, { width: 390, height: 844 }, '/');
  const r = await p.evaluate(() => ['.nm', '.sc'].map(s => [...document.querySelectorAll('#poster1 ' + s)].map(e => [Math.round(e.getBoundingClientRect().top), e.textContent])));
  assert.equal(r[0].length, 2); assert.equal(r[1].length, 2); assert.equal(r[0][0][0], r[0][1][0], 'names'); assert.equal(r[1][0][0], r[1][1][0], 'scores');
  assert.deepEqual(r[1].map(x => x[1]), ['0', '12']); assert.match(r[0][1][1], /FBCA/); assert.equal(await p.locator('#poster1 .cd').count(), 0);
  await p.evaluate(() => { liveGame = null; barGame = null; renderWatch(); }); assert.equal(await p.locator('#poster1 .cd').count(), 1); assert.deepEqual(p.errors, []); await p.context().close();
});
test('the bar says Pregame before the game, and the note before the first play can be read', async () => {
  const p = await show(named(game(bb, 'Girls', at(22, '18:20'), []), 'FBCA', 'TCS'), bb, { width: 1280, height: 800 });
  const s = await p.evaluate(() => { const n = document.querySelector('#livebox .note'); return [document.querySelector('#score .clk').textContent, n && getComputedStyle(n).color]; });
  assert.equal(s[0], 'Pregame'); assert.equal(s[1], 'rgb(60, 90, 66)'); await p.context().close();
});
test('football: the bar has the quarter the plays are in', async () => {
  const p = await open(b, site, '/', { answer: answers() }); await sleep(300);
  const clk = q => p.evaluate(q => { barGame = { sport: 'football', meta: { period: '1Q', gameId: 'f' }, status: '', fb: { sit: { q, to: {} } }, sides: { home: { name: 'FBCA', score: 7 }, away: { name: 'TCS', score: 0 } } }; renderBar(); return document.querySelector('#score .clk').textContent; }, q);
  assert.match(await clk('4Q'), /^4Q/); assert.match(await clk('1Q'), /^1Q/); await p.context().close();
});
test("the box score keeps its own look on the homepage", async () => {
  const p = await show(named(girls(at(22, '18:02'), at(22, '18:29')), 'FBCA', 'TCS'), bb, { width: 1280, height: 800 });
  const h = await p.evaluate(() => [...document.querySelectorAll('#livebox .team-h')].map(e => e.getBoundingClientRect().height)); assert.ok(h.length && h.every(x => x < 70), 'team headers: ' + h);
  assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('#livebox .bar, #livebox th.now, #livebox .slab')].filter(e => getComputedStyle(e).position === 'fixed' || (e.matches('th') && getComputedStyle(e).display !== 'table-cell')).length), 0); await p.context().close();
});
test('Finals wait for the video, leave practices out, and open the game that was picked', async () => {
  const p = await open(b, site, '/', { answer: answers() }); await sleep(300);
  await p.evaluate(() => { finals = [{ id: 'now', sport: 'basketball', names: { home: 'FBCA', away: 'TCS' }, score: { home: 50, away: 40 }, savedAt: 2 }, { id: 'old', sport: 'volleyball', names: { home: 'FBCA', away: 'KIN' }, score: { home: 3, away: 1 }, savedAt: 1 }];
    boxSeen = true; barGame = { meta: { gameId: 'now' }, status: '' }; renderFinals(); });
  assert.deepEqual(await p.locator('#finals .fin').evaluateAll(a => a.map(e => e.dataset.f)), ['old']);
  await p.evaluate(() => { barGame.status = 'final'; renderFinals(); }); assert.equal(await p.locator('#finals .fin').count(), 2);
  await p.evaluate(() => { location.hash = 'boxscore'; EotaLive.pastGame = async (sport, id) => ({ ...EotaLive.compute('basketball', { meta: { gameId: id, names: { home: 'FBCA', away: 'KIN' }, rosters: { home: [], away: [] }, status: 'final' }, events: [] }), status: 'final', past: true }); });
  await p.locator('[data-f=old]').click(); await sleep(300); assert.equal(await p.locator('#pastbox .ehead a').getAttribute('href'), '/boxscore/?past=volleyball:old');
  await p.route('**/archive?game=*', r => json(r, { games: [{ id: 'p', practice: true, savedAt: 1 }, { id: 'r', savedAt: 2 }] })); assert.ok((await p.evaluate(() => EotaLive.pastGames())).every(g => g.id === 'r'));
  assert.deepEqual(p.errors, []); await p.context().close();
});
test('an archive video: the live channel stays quiet when it reconnects, and Back goes to the live moment', async () => {
  const p = await open(b, site, '/', { answer: answers() }); await sleep(600); await p.evaluate('soundOn()'); await sleep(200);
  await p.evaluate(() => { video.pause(); viewerPaused = false; playReplay({ id: 'abc', sport: 'Football', opp: 'TCS', date: '2026-10-01' }); reloadStream(); }); await sleep(900);
  assert.equal(await p.evaluate('video.paused'), true); assert.equal(await p.locator('#airplay').isHidden(), true); assert.equal(await p.locator('#btnWatch').isHidden(), false);
  await p.evaluate(() => { document.getElementById('stage').requestFullscreen = undefined; renderButton(); }); assert.equal(await p.locator('#btnWatch').isHidden(), true);
  await p.evaluate(() => { hls.latestLevelDetails = { live: true }; hls.liveSyncPosition = 40; document.getElementById('back').click(); }); await sleep(300);
  assert.ok(await p.evaluate('video.currentTime') >= 40); assert.equal(await p.evaluate('video.paused'), false); assert.equal(await p.locator('#btnWatch').isHidden(), false); await p.context().close();
});

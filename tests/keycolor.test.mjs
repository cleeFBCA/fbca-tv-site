// On a chroma key, nothing see-through: a soft shadow over the key color would key as a fringe. And switching asks first.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, browser, open, sleep, META, ballGame } from './lib.mjs';
let site, b; before(async () => { site = await serve(); b = await browser(); }); after(async () => { await b.close(); site.close(); });
// The share of the key color showing in a picture taken over two key colors, counted where a whole 3 x 3 patch is part see-through
const soft = (p, shots) => p.evaluate(async shots => { const px = await Promise.all(shots.map(async s => { const i = new Image(); i.src = 'data:image/png;base64,' + s; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return x.getImageData(0, 0, i.width, i.height); }));
  const [A, B] = px, W = A.width, H = A.height, m = new Uint8Array(W * H); let key = 0; for (let i = 0; i < W * H; i++) { const v = [A.data[i * 4] - B.data[i * 4], B.data[i * 4 + 1] - A.data[i * 4 + 1], A.data[i * 4 + 2] - B.data[i * 4 + 2]].sort((x, y) => x - y)[1]; if (v > 245) key++; m[i] = v > 10 && v < 245 ? 1 : 0; }
  let n = 0; for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { let all = 1; for (let d = -1; d < 2 && all; d++) for (let e = -1; e < 2; e++) if (!m[(y + d) * W + x + e]) { all = 0; break; } n += all; } return { n, key: key / W / H }; }, shots);
test('baseball: the home run and the starting defense are solid on a chroma key', async () => {
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 }, serviceWorkers: 'block' }), init = ';window.confirm=()=>true;localStorage.setItem("eota-baseball-bug-v1",localStorage.getItem("eota-baseball-bug-v1")||JSON.stringify({ keyMode: "chroma" }));';
  const c = await open(b, site, '/graphics/baseball-scorebug.html', { context: ctx, init }), o = await open(b, site, '/graphics/baseball-scorebug.html#bug', { context: ctx, init }); await sleep(700); await c.evaluate(g => window.show(g), { meta: { ...META, startedAt: 1, liveAt: 1 }, events: ballGame([{ k: 'pa', code: 'HR' }]) }); await sleep(700);
  for (const [id, ms] of [['fd', 7000], ['hr', 2800]]) {
    await c.evaluate(id => { const t = document.querySelector('button.tile[data-g="' + id + '"]'); t.click(); t.ondblclick(); }, id); await sleep(ms); const shots = [];
    await o.evaluate(() => { document.getAnimations().filter(a => a.playState === 'running').forEach(a => a.pause()); const t = document.getElementById('kk') || document.head.appendChild(Object.assign(document.createElement('style'), { id: 'kk' })); t.textContent = ''; });
    for (const col of ['#FF00FF', '#00FF00']) { await o.evaluate(col => { document.getElementById('kk').textContent = ':root{--key:' + col + ' !important}'; }, col); shots.push((await o.screenshot()).toString('base64')); }
    const r = await soft(c, shots); assert.ok(r.key > .1 && r.key < .97, id + ' is up: ' + r.key); assert.ok(r.n < 50, id + ': ' + r.n + ' see-through'); await c.evaluate(() => { const t = [...document.querySelectorAll('button')].find(x => x.offsetParent && /^take down/i.test(x.textContent.trim())); t && t.click(); }); await sleep(1500);
  }
  await ctx.close();
});
test('baseball, volleyball: switching between fill + key and chroma asks first, and a team\'s color near the key color is warned about', async () => {
  for (const sport of ['baseball', 'volleyball']) { const p = await open(b, site, `/graphics/${sport}-scorebug.html`, {}); await sleep(600);
    const go = yes => p.evaluate(yes => { window.confirm = () => yes; const a = document.getElementById('alpha'); a.checked = false; a.onchange({ target: a }); return [a.checked, document.getElementById('chromaBox').hidden]; }, yes);
    assert.deepEqual(await go(false), [true, true], sport); assert.deepEqual(await go(true), [false, false], sport);
    const warn = c => p.evaluate(c => { document.querySelector(`[data-keypreset="${c}"]`).click(); return [document.getElementById('keyWarn').textContent, document.getElementById('atemNote').textContent]; }, c);
    assert.match((await warn('#00FF00'))[0], /home color is close/, sport); assert.match((await warn('#0000FF'))[0], /visitors' color is close/, sport); const [w, n] = await warn('#FF00FF'); assert.equal(w, '', sport); assert.match(n, /Chroma, keying out #FF00FF/, sport); assert.deepEqual(p.errors, []); await p.context().close(); }
});

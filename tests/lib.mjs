// Shared by the tests: the site on a local address, a browser that can't reach the internet, and made-up games.
import http from 'node:http';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
export const engine = name => require(path.join(ROOT, 'graphics', name + '.js'));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

export const serve = async () => {
  const s = http.createServer(async (q, r) => {
    let p = path.normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (p.endsWith('/')) p += 'index.html';
    try { const b = await readFile(path.join(ROOT, p)); r.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' }); r.end(b); }
    catch { r.writeHead(404); r.end('not found'); }
  });
  await new Promise(ok => s.listen(0, '127.0.0.1', ok));
  return { base: `http://127.0.0.1:${s.address().port}`, close: () => { s.closeAllConnections(); s.close(); } };
};

export const browser = async () => (await import('playwright')).chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

// The stat keeper's live connection, played by the test: show({ meta, events }) sends a game to the page.
export const FAKE_SOCKET = `(() => {
  class F { constructor() { this.readyState = 0; window.__ws = this; setTimeout(() => { this.readyState = 1; this.onopen && this.onopen({}); if (window.__game) this.push(window.__game); }, 20); }
    push(s) { this.onmessage && this.onmessage({ data: JSON.stringify({ t: 'state', rev: 1, ...s }) }); } send() {} close() { this.readyState = 3; } }
  F.OPEN = 1; window.WebSocket = F; window.show = s => { window.__game = s; window.__ws.push(s); };
})();`;

export const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }, body: JSON.stringify(body) });

// A page that only sees the local site. answer(route, url) may handle anything else (true when it did); the rest fails.
export const open = async (b, site, url, { answer, clock, zone = 'America/Chicago', size = { width: 1100, height: 1400 }, init = '', context, intro = false } = {}) => {
  const c = context || await b.newContext({ viewport: size, timezoneId: zone, serviceWorkers: 'block' });
  const p = await c.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(String(e)));
  await p.route('**/*', async r => {
    const u = r.request().url();
    if (r.request().method() === 'OPTIONS') return json(r, {});
    if (answer && await answer(r, u)) return;
    if (u.startsWith(site.base) || /^(data|blob):/.test(u)) return r.continue();
    return r.abort();
  });
  // The home page's opening plays once per visit: the tests start after it (a test of it passes intro: true)
  await p.addInitScript(FAKE_SOCKET + (intro ? '' : 'try { sessionStorage.eotaOpen2 = 1; } catch (e) {}') + init);
  if (clock) await p.clock.install({ time: clock });
  await p.goto(site.base + url);
  return p;
};

export const text = async (p, sel) => (await p.innerText(sel)).replace(/\s+/g, ' ').trim();

// A made-up game: two teams of nine with batting orders
const POS = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF'], nine = [1, 2, 3, 4, 5, 6, 7, 8, 9];
export const META = { names: { home: 'FBCA', away: 'TCS' }, colors: { home: '#17402B', away: '#1F3A93' }, gameId: 'g',
  rosters: { home: nine.map(i => ({ id: 'h' + i, num: String(i), name: 'Home P' + i })), away: nine.map(i => ({ id: 'a' + i, num: String(i), name: 'Away Q' + i })) },
  order: { home: nine.map(i => ({ id: 'h' + i, pos: POS[i - 1] })), away: nine.map(i => ({ id: 'a' + i, pos: POS[i - 1] })) } };
let n = 0;
export const play = (type, side, player = 'team', period = '', more = {}) => ({ id: 'ev' + String(++n).padStart(6, '0'), at: 1000 * n, type, side, player, period, ...more });
// Baseball plays from the stat keeper's own actions; { fix: {...} } sets the situation by hand
export const ballGame = (acts, meta = META) => { const BB = engine('baseball'), evs = [];
  for (const a of acts) { const sit = BB.current(evs); evs.push(BB.apply(meta, sit, a.fix ? { k: 'fix', sit: { ...sit, ...a.fix } } : a, () => 'bb' + String(++n).padStart(6, '0'))); }
  return evs; };

// A worker on this computer, with an empty database of its own. wrangler now and then never answers when several start at
// once, so a start that takes too long is given up and tried again.
export const worker = async (dir, vars) => {
  for (let tries = 1; ; tries++) { try { return await startWorker(dir, vars); } catch (e) { if (tries === 3) throw e; console.log('Trying again: ' + String(e.message).slice(0, 600)); } }
};
const startWorker = async (dir, vars) => {
  const port = await new Promise(ok => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
  const db = await mkdtemp(path.join(tmpdir(), 'eota-test-'));
  const bin = path.join(ROOT, 'tests/node_modules/.bin/wrangler');
  const p = spawn(bin, ['dev', '--local', '--port', String(port), '--inspector-port', '0', '--persist-to', db, ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])],
    { cwd: path.join(ROOT, 'workers', dir), detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' } });
  let log = ''; p.stdout.on('data', d => { log += d; }); p.stderr.on('data', d => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 40 && !up; i++) { try { up = (await fetch(base + '/', { signal: AbortSignal.timeout(5000) })).status > 0; } catch { await sleep(1000); } }
  const stop = async () => { try { process.kill(-p.pid, 'SIGTERM'); } catch { /* gone */ } await sleep(1000); try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ } await rm(db, { recursive: true, force: true }).catch(() => {}); };
  if (!up) { await stop(); throw new Error('The worker did not start:\n' + log.slice(-2000)); }
  return { base, stop, log: () => log };
};

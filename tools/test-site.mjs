// The test site: a copy of fbca.tv, with whatever is changed on this computer, at its own address. It has its own stat
// keeper and fan vote servers, so nothing done there touches a real game, the fans' vote or anyone's phone. Use it to
// see a change on the output machine before it goes to fbca.tv.
//
//   node tools/test-site.mjs            put it up (or update it); asks Cloudflare to sign in the first time
//   node tools/test-site.mjs --check    make the copies and check them, putting nothing up
//
// Its stat keeper key and fan vote key are the same made-up key, kept in ../EOTA test site key.txt (never in this
// folder, which is public). Pages say TEST SITE, except the outputs (#bug, #key), which look as they will on air.

import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), CHECK = process.argv.includes('--check');
const ACCOUNT = 'clee-625.workers.dev', SITE = 'eota-test-site', SERVERS = { 'stat-keeper': 'STAT_KEY', 'fan-vote': 'ADMIN_KEY' };
const KEY_FILE = path.join(ROOT, '..', 'EOTA test site key.txt');
const out = mkdtempSync(path.join(tmpdir(), 'eota-test-site-')), site = path.join(out, 'site');

// Every address on the live site that a page or server uses, as the test site's own
const toTest = text => text
  .replaceAll(`eota-stat-keeper.${ACCOUNT}`, `eota-test-stat-keeper.${ACCOUNT}`)
  .replaceAll(`eota-fan-vote.${ACCOUNT}`, `eota-test-fan-vote.${ACCOUNT}`)
  .replaceAll('https://fbca.tv/schedule.json', `https://${SITE}.${ACCOUNT}/schedule.json`)
  .replace("const SITE_ORIGINS = ['https://fbca.tv'", `const SITE_ORIGINS = ['https://${SITE}.${ACCOUNT}'`)
  .replace(/<script[^>]*cloudflareinsights[^>]*><\/script>/g, '');
// The label on every page but the outputs. It takes no clicks and no space.
const LABEL = `<script>if (!/^#(bug|key)/.test(location.hash)) addEventListener('DOMContentLoaded', () => {
  document.title = 'TEST · ' + document.title;
  const d = document.createElement('div'); d.textContent = 'TEST SITE'; d.setAttribute('aria-hidden', 'true');
  d.style.cssText = 'position:fixed;left:50%;bottom:6px;transform:translateX(-50%);z-index:2147483647;pointer-events:none;background:#B3261E;color:#fff;font:700 13px system-ui,sans-serif;letter-spacing:.12em;padding:4px 12px;border-radius:99px;opacity:.9';
  document.body.append(d);
});</script>`;

// The files the site is made of, as they are on this computer now (committed or not), without the parts only GitHub or
// this computer uses, the crew's signups, and files too big for Cloudflare (25 MB: the app's preview video)
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8 }).split('\0')
  .filter(f => f && existsSync(path.join(ROOT, f)) && !/^(\.|workers\/|tests\/|tools\/|lab\/|duties-|CNAME$|robots\.txt$)|\.md$|(^|\/)\./.test(f) && statSync(path.join(ROOT, f)).size < 25e6);
for (const f of files) {
  const from = path.join(ROOT, f), to = path.join(site, f); mkdirSync(path.dirname(to), { recursive: true });
  if (!/\.(html|js|mjs)$/.test(f)) { cpSync(from, to); continue; }
  let text = toTest(readFileSync(from, 'utf8'));
  if (f.endsWith('.html')) text = text.replace(/<head>/i, m => m + '\n' + LABEL);
  writeFileSync(to, text);
}
writeFileSync(path.join(site, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
writeFileSync(path.join(site, '_headers'), '/*\n  X-Robots-Tag: noindex\n  Cache-Control: no-cache\n');
writeFileSync(path.join(out, 'wrangler.toml'), `name = "${SITE}"\nmain = "worker.js"\ncompatibility_date = "2025-06-01"\nworkers_dev = true\npreview_urls = false\n[assets]\ndirectory = "site"\nbinding = "ASSETS"\nhtml_handling = "none"\nnot_found_handling = "none"\n`);
// Addresses without a file name, as GitHub Pages serves them: /vote/ is vote/index.html, /duties is duties.html
writeFileSync(path.join(out, 'worker.js'), `export default { async fetch(request, env) {
  const u = new URL(request.url), p = u.pathname, get = f => env.ASSETS.fetch(new Request(u.origin + f));
  if (p.endsWith('/')) return get(p + 'index.html');
  const page = await get(p + '.html'); if (page.ok) return page;
  return (await get(p + '/index.html')).ok ? Response.redirect(u.origin + p + '/' + u.search, 302) : new Response('Not found', { status: 404 });
} };\n`);

// Its servers: the same code under other names, with databases of their own. No Apple push settings: no banners.
mkdirSync(path.join(out, 'graphics')); for (const f of ['baseball', 'volleyball', 'football', 'win-prob']) cpSync(path.join(ROOT, 'graphics', f + '.js'), path.join(out, 'graphics', f + '.js'));
for (const w of Object.keys(SERVERS)) {
  const from = path.join(ROOT, 'workers', w), to = path.join(out, 'workers', w); mkdirSync(to, { recursive: true });
  for (const f of ['worker.js', 'tv.js', 'push.js']) if (existsSync(path.join(from, f))) writeFileSync(path.join(to, f), toTest(readFileSync(path.join(from, f), 'utf8')));
  let conf = readFileSync(path.join(from, 'wrangler.toml'), 'utf8').replace(/^name = "eota-/m, 'name = "eota-test-').replace(/^database_id = .*\n/m, '').replace(/^(database_name = ")eota-/m, '$1eota-test-').replace(/^\[vars\]\n(?:[A-Z_]+ = .*\n?)*/m, '');
  if (!conf.includes(`name = "eota-test-${w}"`) || /database_id|APNS_KEY_ID/.test(conf)) throw new Error(`workers/${w}/wrangler.toml isn't laid out as expected: nothing was put up.`);
  writeFileSync(path.join(to, 'wrangler.toml'), conf);
}

// Nothing in the copy may still use a live server
const live = spawnSync('grep', ['-rlE', `eota-(stat-keeper|fan-vote)\\.${ACCOUNT}`, out], { encoding: 'utf8' }).stdout.trim();
if (live) throw new Error('Still points at a live server, so nothing was put up:\n' + live);

const wrangler = (dir, args, input) => {
  const r = spawnSync('npx', ['--yes', 'wrangler', ...args], { cwd: dir, stdio: [input ? 'pipe' : 'inherit', 'inherit', 'inherit'], input, env: { ...process.env, WRANGLER_HIDE_BANNER: 'true' } });
  if (r.status !== 0) { console.error(`\nThat step failed: ${args.join(' ')}. fbca.tv isn't affected. The copy is in ${out}`); process.exit(1); }
};
if (CHECK) {
  for (const w of Object.keys(SERVERS)) wrangler(path.join(out, 'workers', w), ['deploy', '--dry-run', '--outdir', path.join(out, 'built-' + w)]);
  wrangler(out, ['deploy', '--dry-run']); console.log('\nThe copy is good. It is in ' + out); process.exit(0);
}
const key = existsSync(KEY_FILE) ? readFileSync(KEY_FILE, 'utf8').trim().split('\n').pop().trim() : randomBytes(18).toString('base64url');
if (!existsSync(KEY_FILE)) writeFileSync(KEY_FILE, `Stat keeper key and fan vote admin key for the TEST site only (https://${SITE}.${ACCOUNT}):\n${key}\n`, { mode: 0o600 });
for (const [w, name] of Object.entries(SERVERS)) { const dir = path.join(out, 'workers', w); wrangler(dir, ['deploy']); wrangler(dir, ['secret', 'put', name], key + '\n'); }
wrangler(out, ['deploy']);
rmSync(out, { recursive: true, force: true });
console.log(`\nThe test site is up: https://${SITE}.${ACCOUNT}/graphics/index.html\nIts key is in ${path.resolve(KEY_FILE)}`);

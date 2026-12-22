// Every graphics page opens without an error: the control page, the outputs, the stat keeper and announcer pages.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { serve, browser, open, sleep, ROOT } from './lib.mjs';

let site, b;
before(async () => { site = await serve(); b = await browser(); });
after(async () => { await b.close(); site.close(); });

const pages = readdirSync(ROOT + 'graphics').filter(f => f.endsWith('.html')).flatMap(f => f.endsWith('-scorebug.html') ? [f, f + '#bug', f + '#key'] : [f]);
for (const f of pages) test('opens: ' + f, async () => {
  const missing = [], p = await open(b, site, '/graphics/' + f, { answer: async (r, u) => { if (u.startsWith(site.base)) missing.push(u); return false; } });
  await sleep(700); assert.deepEqual(p.errors, []);
  const bad = []; for (const u of new Set(missing)) if ((await fetch(u)).status === 404) bad.push(u); assert.deepEqual(bad, [], 'files the page asks for');
  await p.context().close();
});

test('the offline copy lists only files that exist, and every graphics page', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const list = eval(/const PRECACHE = (\[[\s\S]*?\]);/.exec(readFileSync(ROOT + 'graphics/graphics-sw.js', 'utf8'))[1]);
  assert.deepEqual(list.filter(f => !existsSync(ROOT + 'graphics/' + f)), []);
  assert.deepEqual(readdirSync(ROOT + 'graphics').filter(f => /-(scorebug|stats|announcers)\.html$/.test(f) && !list.includes(f)), []);
  const scripts = new Set(list.filter(f => f.endsWith('-scorebug.html') || f.endsWith('-stats.html')).flatMap(f => [...readFileSync(ROOT + 'graphics/' + f, 'utf8').matchAll(/<script src="([^":?]+)/g)].map(m => m[1])));
  assert.deepEqual([...scripts].filter(f => !list.includes(f.replace(/^\//, '../'))), []);
});

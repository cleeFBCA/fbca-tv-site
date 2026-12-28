// The fan vote: the page fans see, and the vote run from each control page (graphics/fan-vote.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, browser, open, json, sleep } from './lib.mjs';

let site, b;
before(async () => { site = await serve(); b = await browser(); });
after(async () => { await b.close(); site.close(); });
const PIC = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const poll = (o = {}) => ({ poll: { id: 'p1', match: 'TCS at FBCA', open: o.open !== false, teams: { home: { name: 'FBCA', bg: '#063E0C', fg: '#EAAF0F' }, away: { name: 'TCS', bg: '#112244', fg: '#FFFFFF' } },
  nominees: [{ num: '1', name: 'Ann Bee', pos: 'G', side: 'home', stat: o.stat || '', photo: true }, { num: '2', name: 'Cat Dee', pos: 'F', side: 'away', stat: '', photo: false }], logos: { home: false, away: false } }, pct: o.pct || [60, 40], leaders: [0], mine: o.mine ?? null });
const phone = async (st, clock = Date.now()) => {
  const p = await open(b, site, '/vote/?only', { size: { width: 390, height: 844 }, clock, answer: async (r, u) => {
    if (!u.includes('eota-fan-vote.')) return false;
    if (u.includes('/media')) { st.media = (st.media || 0) + 1; await (st.media <= (st.photoFails || 0) ? r.abort() : json(r, { photos: [PIC, ''], logos: {} })); return true; }
    if (r.request().method() === 'POST') { if (st.hang) return true; if (st.refuse) { await r.fulfill({ status: 429, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ error: 'Too many votes from this connection.', ...poll(st) }) }); return true; } st.mine = JSON.parse(r.request().postData()).choice; await json(r, poll(st)); return true; }
    if (st.hold) { st.hold = false; st.held = { r, body: poll(st) }; return true; }
    await json(r, poll(st)); return true;
  } });
  await p.waitForSelector('.nom'); await sleep(150); return p;
};
const tick = async p => { await p.clock.runFor(15100); await sleep(250); };

test('a refresh updates the ballot in place', async () => {
  const st = {}, p = await phone(st); await p.evaluate(() => { window.B = document.querySelector('.nom'); B.focus(); });
  st.stat = '12 PTS'; await tick(p); assert.ok(await p.evaluate(() => document.contains(B) && document.activeElement === B)); assert.equal(await p.locator('.nom .st').first().innerText(), '12 PTS');
  await p.context().close();
});
test('a refresh that answers after the vote doesn\'t bring the buttons back', async () => {
  const st = {}, p = await phone(st); st.hold = true; await tick(p); await p.evaluate(() => document.querySelector('.nom').click()); await sleep(250);
  await json(st.held.r, st.held.body); await sleep(250); assert.equal(await p.locator('.nom').count(), 0); await p.context().close();
});
test('why a vote was refused stays up while the ballot does', async () => {
  const st = { refuse: true }, p = await phone(st), warn = () => p.locator('.msg.warn:visible').allInnerTexts();
  await p.evaluate(() => document.querySelector('.nom').click()); await sleep(250); assert.match((await warn()).join(), /Too many votes/);
  await tick(p); await tick(p); assert.match((await warn()).join(), /Too many votes/); assert.equal(await p.locator('.nom').count(), 2);
  st.open = false; await tick(p); assert.deepEqual(await warn(), []); await p.context().close();
});
test('a vote that has just been replaced: the reason goes with the next refresh, and the new ballot stays', async () => {
  const st = {}, p = await phone(st), warn = () => p.locator('.msg.warn:visible').allInnerTexts();
  const next = () => { const d = poll(st); d.poll.id = 'p2'; return d; };
  await p.route('**/vote', async r => { if (r.request().method() !== 'POST') return r.fallback(); await r.fulfill({ status: 409, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ error: 'This vote has ended.', ...next() }) }); });
  await p.route('**/poll?*', async r => { await json(r, next()); });
  await p.evaluate(() => document.querySelector('.nom').click()); await sleep(250); assert.match((await warn()).join(), /has ended/);
  await tick(p); assert.deepEqual(await warn(), []); assert.equal(await p.locator('.nom').count(), 2); await p.context().close();
});
test('?api= stays on the ballot, so a test vote never reaches the real server', async () => {
  const asked = [], p = await open(b, site, '/vote/?api=http://localhost:9', { answer: async (r, u) => { if (/eota-fan-vote|localhost:9\//.test(u)) { asked.push(u); await json(r, { poll: null }); return true; } return false; } });
  await sleep(500); assert.match(p.url(), /\/vote\/\?api=/); assert.ok(asked.length && asked.every(u => u.startsWith('http://localhost:9/')), asked.join()); await p.context().close();
});
test('photos that failed to load are asked for again', async () => { const p = await phone({ photoFails: 1 }); await tick(p); assert.equal(await p.locator('.nom img.ph').count(), 1); await p.context().close(); });
test('a vote that gets no answer says so', async () => {
  const st = { hang: true }, p = await phone(st, undefined); await p.context().close();
  const q = await open(b, site, '/vote/?only', { answer: async (r, u) => { if (!u.includes('eota-fan-vote.')) return false; if (r.request().method() !== 'POST') await json(r, u.includes('/media') ? { photos: [], logos: {} } : poll()); return true; } });
  await q.click('.nom'); await sleep(10800); assert.ok(await q.locator('.nom').first().isEnabled()); assert.match((await q.locator('.warn').allInnerTexts()).join(), /didn.t go through/); await q.context().close();
});

// Logos arrive as small copies, as the scorebugs send them (224 px at most)
test('logos show sharp, and only one that blends into its color gets an outline', async () => {
  const p = await open(b, site, '/vote/?only', { answer: async (r, u) => { if (!u.includes('eota-fan-vote.')) return false; await json(r, { poll: null }); return true; } });
  const small = await p.evaluate(async () => { const im = new Image(); im.src = '/graphics/fbca-eagle.png'; await im.decode();
    const cv = f => { const c = document.createElement('canvas'); c.width = 224; c.height = 164; f(c.getContext('2d')); return c.toDataURL('image/webp', .8); };
    return { eagle: cv(x => x.drawImage(im, 10, 14, 204, 204 * im.height / im.width)), rings: cv(x => { x.strokeStyle = '#fff'; x.lineWidth = 3; for (const r of [70, 60, 50]) { x.beginPath(); x.arc(112, 82, r, 0, 7); x.stroke(); } }), blue: cv(x => { x.fillStyle = '#13244a'; x.fillRect(40, 20, 140, 120); }) }; });
  await p.context().close();
  const look = async away => { const d = poll(); d.poll.logos = { home: true, away: true }; d.poll.nominees.forEach(n => n.photo = false);
    const q = await open(b, site, '/vote/?only', { answer: async (r, u) => { if (!u.includes('eota-fan-vote.')) return false; await json(r, u.includes('/media') ? { photos: ['', ''], logos: { home: small.eagle, away } } : d); return true; } });
    await q.waitForSelector('.tm.R img'); await sleep(200);
    const out = await q.evaluate(() => Object.fromEntries(['L', 'R'].map(s => { const i = document.querySelector('.tm.' + s + ' img'); return [s, { w: i.naturalWidth, edge: getComputedStyle(i).filter !== 'none' }]; }))); out.ballot = await q.locator('.nom img.lg').count(); await q.context().close(); return out; };
  const a = await look(small.rings); assert.ok(a.R.w > 900, 'the full-size eagle, not the small copy: ' + a.R.w); assert.ok(a.L.w > 400); assert.deepEqual([a.L.edge, a.R.edge, a.ballot], [false, false, 2]);
  assert.equal((await look(small.blue)).L.edge, true);
});

test('on a phone the teams sit at opposite edges, and a winner\'s whole name is on the line under "Winner:"', async () => {
  for (const [size, name] of [[{ width: 390, height: 844 }, 'Layden McGrady'], [{ width: 320, height: 568 }, 'Christopher Montgomery-Williams'], [{ width: 1280, height: 800 }, 'Christopher Montgomery-Williams']]) {
    const d = poll(); d.poll.open = false; d.poll.nominees[0].name = name; d.poll.logos = { home: true, away: true }; d.poll.nominees.forEach(n => n.photo = false); d.leaders = [0];
    const dot = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150"><rect width="200" height="150" fill="#fff"/></svg>');
    const p = await open(b, site, '/vote/?only', { size, answer: async (r, u) => { if (!u.includes('eota-fan-vote.')) return false; await json(r, u.includes('/media') ? { photos: ['', ''], logos: { home: dot, away: dot } } : d); return true; } });
    await p.waitForSelector('.tm.R img'); await p.waitForSelector('.winner'); await sleep(600); if (process.env.SHOTS) await p.screenshot({ path: process.env.SHOTS + size.width + '.png' });
    const r = await p.evaluate(() => { const q = s => document.querySelector(s).getBoundingClientRect(), m = q('#matchup'), w = document.querySelector('.winner'); return { L: q('.tm.L img').left - m.left, R: m.right - q('.tm.R img').right, text: document.querySelector('.thanks').textContent, below: w.getBoundingClientRect().top - q('.thanks').top, rows: w.getBoundingClientRect().height / parseFloat(getComputedStyle(w).fontSize), cut: w.scrollWidth > w.clientWidth + 1 }; });
    if (size.width < 800) assert.ok(Math.abs(r.L - r.R) <= 1 && r.R < 20, 'edges: ' + JSON.stringify(r));
    assert.equal(r.text, 'Winner: ' + name); assert.ok(r.below > 25 && r.rows < 1.2 && !r.cut, JSON.stringify(r));
    // Whatever font it gets: a wide one, as when the site's own doesn't load
    const wide = await p.evaluate(async () => { const w = document.querySelector('.winner'); w.style.fontFamily = 'monospace'; dispatchEvent(new Event('resize')); await new Promise(f => setTimeout(f, 100)); return [w.scrollWidth, w.clientWidth]; });
    assert.ok(wide[0] <= wide[1] + 1, 'a wide font still fits: ' + wide); assert.deepEqual(p.errors, []); await p.context().close();
  }
});

// The vote server as the control pages see it, cleaning names as the real one does
const server = () => { const S = { sent: [], d: { poll: null } }, cut = (v, m) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, m).trim();
  S.answer = async (r, u) => {
    if (!u.includes('eota-fan-vote.')) return false;
    if (u.includes('/admin')) { const x = JSON.parse(r.request().postData()); S.sent.push(x);
      if (x.action === 'create') S.d = { poll: { id: 'P9', match: x.match, open: false, nominees: x.nominees.map(n => ({ num: cut(n.num, 3), name: cut(n.name, 30), pos: cut(n.pos, 20), side: n.side, stat: n.stat, photo: !!n.photo })) }, pct: [75, 25], leaders: [0], totals: [3, 1], total: 4 };
      if (x.action === 'open' || x.action === 'close') S.d.poll.open = x.action === 'open';
      if (x.action === 'clear') S.d = { poll: null }; }
    if (S.down) await r.abort(); else await json(r, S.d); return true;
  }; return S; };
for (const sport of ['soccer', 'basketball', 'football', 'volleyball']) test('the vote from the control page: ' + sport, async () => {
  const S = server(), p = await open(b, site, `/graphics/${sport}-scorebug.html`, { answer: S.answer, init: "localStorage.setItem('eota-fan-vote-key', 'k');" });
  p.on('dialog', d => d.accept()); await sleep(900);
  const fill = (id, v) => p.evaluate(([id, v]) => { const e = document.getElementById(id); e.removeAttribute('maxlength'); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, [id, v]);
  const press = async id => { await p.evaluate(id => document.getElementById(id).click(), id); await sleep(700); }, label = () => p.evaluate(() => document.getElementById('fvOpen').textContent), status = () => p.evaluate(() => document.getElementById('fvStatus').textContent);
  await press('fvOpen'); assert.match(await status(), /at least two/);
  await fill('fvNum0', '7'); await fill('fvName0', 'Christopher  Montgomery-Featherstonehaugh'); await fill('fvNum1', '8'); await fill('fvName1', 'Bo Long');
  await press('fvOpen'); assert.equal(await label(), 'Voting is open'); assert.match(await status(), /4 votes/);
  const made = S.sent.find(x => x.action === 'create'); assert.equal(made.nominees.length, 2); assert.ok(made.match && made.teams.home.name && /^#/.test(made.teams.home.bg));
  await press('fvClose'); assert.equal(await label(), 'Reopen voting'); await press('fvOpen'); assert.equal(S.sent.filter(x => x.action === 'create').length, 1, 'reopened, not started again');
  assert.match(await p.evaluate(() => document.getElementById('fvTally').textContent), /3 · 75%/);
  S.down = true; await press('fvClose'); assert.match(await status(), /Can't reach/); S.down = false;
  // A reload with an empty form fills it from the server's vote
  await p.reload(); await sleep(900); for (const i of [0, 1]) await fill('fvName' + i, ''); S.d.pct = [50, 50]; await sleep(4500); assert.equal(await p.evaluate(() => document.getElementById('fvName1').value), 'Bo Long');
  await press('fvClear'); assert.deepEqual(S.sent.at(-1), { action: 'clear', poll: 'P9' }); assert.match(await status(), /Vote cleared/);
  assert.deepEqual(p.errors, []); await p.context().close();
});

test('a second tap on Open voting starts one vote', async () => {
  const S = server(), p = await open(b, site, '/graphics/soccer-scorebug.html', { answer: S.answer, init: "localStorage.setItem('eota-fan-vote-key', 'k');" }); p.on('dialog', d => d.accept()); await sleep(900);
  await p.evaluate(() => { const set = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }; set('fvName0', 'Ann Bee'); set('fvName1', 'Bo Long'); const o = document.getElementById('fvOpen'); o.onclick(); o.onclick(); o.onclick(); }); await sleep(1200);
  assert.equal(S.sent.filter(x => x.action === 'create').length, 1); assert.equal(S.sent.filter(x => x.action === 'open').length, 1); await p.context().close();
});
for (const sport of ['soccer', 'basketball', 'football', 'volleyball']) test('without fan-vote.js the rest of the page still works: ' + sport, async () => {
  const p = await open(b, site, `/graphics/${sport}-scorebug.html`, { answer: async (r, u) => { if (!u.includes('fan-vote.js')) return false; await r.abort(); return true; } }); await sleep(900);
  assert.deepEqual(p.errors, []); assert.match(await p.evaluate(() => document.getElementById('fvStatus').textContent), /couldn't load/); assert.ok(await p.evaluate(() => document.getElementById('fvOpen').disabled)); await p.context().close();
});

// Going from page to page must not change the buttons
for (const [name, size] of Object.entries({ 'phone upright': { width: 390, height: 844 }, 'small phone': { width: 320, height: 568 }, 'phone on its side': { width: 844, height: 390 }, tablet: { width: 900, height: 700 }, computer: { width: 1440, height: 900 } }))
  test('every page for fans has the home page\'s buttons: ' + name, async () => {
    const doors = async path => { const p = await open(b, site, path, { size, answer: async (r, u) => { if (!u.includes('eota-fan-vote.')) return false; await json(r, { poll: null }); return true; } }); await sleep(300);
      const got = await p.evaluate(() => ({ list: [...document.querySelectorAll('nav[aria-label=Main] a')].filter(a => a.offsetWidth).map(a => [a.textContent.trim(), (a.pathname + (a.hash === '#watch' ? '' : a.hash)).replace(/^\/vote\/?$/, '/#vote').replace(/^\/vote\/#/, '/#')]), cur: document.querySelector('nav[aria-label=Main] [aria-current]')?.textContent.trim(),
        out: [...document.querySelectorAll('nav[aria-label=Main] a')].filter(a => a.offsetWidth).some(a => { const r = a.getBoundingClientRect(); return r.left < -1 || r.right > innerWidth + 1 || a.scrollWidth > a.clientWidth + 1; }) }));
      if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name}${path.replaceAll('/', '_')}.png` }); await p.context().close(); return got; };
    const others = ['/vote/?only', '/support.html', '/privacypolicy.html', '/app/', '/404.html'], [home, ...got] = await Promise.all(['/', ...others].map(doors)); assert.ok(home.list.length >= 5);
    got.forEach((g, i) => { assert.deepEqual(g.list, home.list, others[i]); assert.equal(g.cur, others[i] === '/vote/?only' ? 'Vote' : undefined, others[i]); assert.equal(g.out, false, 'every button fits: ' + others[i]); });
  });

test('Vote opens beside the video: the video is never reloaded, a vote goes through, and the ballot stops asking once it is closed', async () => {
  for (const [name, size] of Object.entries({ computer: { width: 1440, height: 900 }, 'phone upright': { width: 390, height: 844 }, 'phone on its side': { width: 844, height: 390 } })) {
    const st = {}; let asks = 0, voted = null;
    const p = await open(b, site, '/', { size, answer: async (r, u) => { if (!u.includes('eota-fan-vote.')) return false;
      if (u.includes('/media')) await json(r, { photos: [PIC, ''], logos: {} }); else if (r.request().method() === 'POST') { voted = st.mine = JSON.parse(r.request().postData()).choice; await json(r, poll(st)); } else { asks++; await json(r, poll(st)); } return true; } });
    await sleep(300); await p.evaluate(() => { window.kept = document.querySelector('#player'); window.starts = 0; kept.addEventListener('emptied', () => starts++); });
    await sleep(200); const before = await p.evaluate(() => starts); assert.equal(asks, 0, 'nothing is asked until Vote is open');
    await p.locator('#nav').getByRole('link', { name: 'Vote', exact: true }).click(); const f = p.frameLocator('#v-vote iframe'); await f.locator('.nom').first().waitFor(); await sleep(900);
    assert.ok(await p.evaluate(() => window.kept === document.querySelector('#player') && document.contains(kept)), 'same page, same player'); assert.equal(await p.evaluate(() => starts), before, 'the video was not loaded again');
    const [v, panel] = await Promise.all(['#player', '#panel'].map(s => p.locator(s).boundingBox())); assert.ok(v.x + v.width <= panel.x + 1 || v.y + v.height <= panel.y + 1, name + ': the video is uncovered');
    assert.equal(await f.locator('.bar').isVisible(), false, 'one set of buttons'); if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/in ${name}.png` });
    await f.locator('.nom').nth(1).click(); await f.locator('.thanks').waitFor(); assert.equal(voted, 1); if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/voted ${name}.png` });
    assert.equal(await p.evaluate(() => { const d = document.querySelector('#v-vote iframe').contentDocument.documentElement; return d.scrollWidth > d.clientWidth + 1; }), false, 'nothing runs off the side');
    await f.locator('.thanks').click(); await p.keyboard.press('Escape'); await sleep(400); assert.equal(await p.locator('#v-vote iframe').count(), 0, 'closed'); assert.deepEqual(p.errors, []); await p.context().close();
  }
});

test('fbca.tv/vote goes to the vote beside the video, right away, and Back does not get stuck', async () => {
  const p = await open(b, site, '/support.html', { intro: true, size: { width: 390, height: 844 }, answer: async (r, u) => { if (!u.includes('eota-fan-vote.')) return false; await json(r, u.includes('/media') ? { photos: [], logos: {} } : poll()); return true; } });
  await p.goto(site.base + '/vote/').catch(() => {}); await p.frameLocator('#v-vote iframe').locator('.nom').first().waitFor(); assert.equal(await p.evaluate(() => location.pathname + location.hash), '/#vote');
  assert.equal(await p.locator('#open').isVisible(), false, 'no opening in front of the ballot'); await p.goBack(); await sleep(400); assert.equal(new URL(p.url()).pathname, '/support.html'); await p.context().close();
});

// Saved teams on the five scorebugs: a new team never saves over an old one. The server is played by the test, in memory.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, browser, open, json, sleep } from './lib.mjs';
let site, b; before(async () => { site = await serve(); b = await browser(); }); after(async () => { await b.close(); site.close(); });
const EMERY = { key: 'the emery weiner school', name: 'EWS', abbr: 'EWS', school: 'The Emery Weiner School', mascot: 'Jaguars', bg: '#1B2A5B', fg: '#FFFFFF' };
const FBCA = { key: 'fort bend christian academy', name: 'FBCA', abbr: 'FBCA', school: 'Fort Bend Christian Academy', mascot: 'Eagles', bg: '#063E0C', fg: '#EAAF0F' };
const LOGOS = 'Logos Preparatory Academy';
const pane = '#setupAway ', k = { full: '[data-k="full"]', name: '[data-k="name"]', mascot: '[data-k="mascot"]', bg: '[data-k="bg"]', rank: '[data-k="rank"]' };
const TEAM = { box: '[data-team="away"] ', full: '[data-f="school"]', name: '[data-f="abbr"]', mascot: '[data-f="name"]', bg: '[data-f="bg"]', rank: '[data-f="rank"]' };
const SPORTS = {
  basketball: { box: 'BB', ...k, full: '.full-in' }, football: { box: pane, ...k },
  soccer: { box: pane, full: '#awayFull', name: '#awayName', mascot: '#awayMascot', bg: '#awayBg', rank: '#mAwayRank' }, baseball: TEAM, volleyball: TEAM };
const setup = async (sport, saved = [EMERY, FBCA], { visible = false } = {}) => {
  let teams = structuredClone(saved); const posts = [], asked = [], key = `eota-${sport}-bug-v1`;
  const p = await open(b, site, `/graphics/${sport}-scorebug.html`, { size: { width: 1600, height: 1100 },
    init: `if(!localStorage.getItem('seeded')){localStorage.setItem('seeded','1');localStorage.setItem('eota-stats-key','"k"');localStorage.setItem('${key}',JSON.stringify({v:1,keyV:2,sideV:2,src:'hand',visible:${visible}}))}`,
    answer: async (r, u) => {
      if (u.includes('schedule.json')) { await json(r, { school: FBCA.school, games: [] }); return true; }
      if (!/\/teams$/.test(u)) return false;
      if (r.request().method() === 'POST') { const q = JSON.parse(r.request().postData()); posts.push(q);
        if (q.action === 'save') { const t = teams.find(x => x.key === q.team.key); if (t) Object.assign(t, q.team); else teams.push({ ...q.team }); } }
      await json(r, { ok: true, teams }); return true;
    } });
  let yes = true; p.on('dialog', d => { asked.push(d.message()); yes ? d.accept() : d.dismiss(); });
  await sleep(900);
  const S = SPORTS[sport];
  const box = await p.evaluateHandle(([sel, full]) => { if (sel !== 'BB') return document.querySelector(sel);
    let e = document.querySelector('[data-match="awayFull"]'); while (e && !e.querySelector('.saved-pick')) e = e.parentElement; return e; }, [S.box, S.full]);
  await box.evaluate(e => { for (let n = e; n && n !== document.body; n = n.parentElement) { n.hidden = false; if (getComputedStyle(n).display === 'none') n.style.display = 'block'; } });
  const q = s => box.$(s), btn = async words => (await box.$$('button')).reduce(async (a, x) => (await a) || ((await x.textContent()) === words ? x : null), null);
  const type = async (f, v) => { const i = await q(S[f]); await i.click(); await i.fill(v); await i.evaluate(e => e.blur()); await sleep(120); };
  return { p, posts, asked, q, S, type, btn, no: () => { yes = false; }, list: () => teams, emery: () => teams.find(t => t.key === EMERY.key), logos: () => teams.find(t => t.school === LOGOS),
    color: v => q(S.bg).then(i => i.evaluate((e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, v)),
    pick: async key => { await (await q('select')).evaluate((e, v) => { e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, key); await sleep(400); },
    val: async f => (await q(S[f])).evaluate(e => e.value), save: async () => { await (await btn('Save team')).click(); await sleep(300); },
    ask: () => p.evaluate(() => { const d = document.querySelector('.eota-ask'); return d ? d.innerText : ''; }), answer: async i => { await p.locator('.eota-ask button').nth(i).click(); await sleep(150); },
    status: () => box.evaluate(e => e.innerText), done: async () => { assert.deepEqual(p.errors, []); await p.context().close(); } };
};
for (const sport of Object.keys(SPORTS)) {
  test(sport + ': New team clears the opponent, and what is typed next is a new team', async () => {
    const t = await setup(sport); await t.pick(EMERY.key); assert.equal(await t.val('full'), EMERY.school); await t.type('rank', '5');
    await (await t.btn('New team')).click(); await sleep(200);
    assert.deepEqual(t.asked, [], 'a saved team, off the air: nothing to ask');
    for (const f of ['full', 'mascot', 'rank']) assert.equal(await t.val(f), '', f); assert.notEqual((await t.val('bg')).toUpperCase(), EMERY.bg);
    assert.ok(await (await t.q(t.S.full)).evaluate(e => e === document.activeElement), 'the cursor is in Full team name');
    await t.type('full', LOGOS); assert.equal(await t.ask(), ''); await t.type('mascot', 'Lions'); await t.type('name', 'LPA'); assert.match(await t.status(), /New team, not saved yet/);
    await t.color('#071e40'); await t.save(); await sleep(1700);
    assert.deepEqual(t.emery(), EMERY); const l = t.logos(); assert.equal(l.key, LOGOS.toLowerCase()); assert.equal(l.mascot, 'Lions'); assert.equal(l.bg.toUpperCase(), '#071E40'); await t.done();
  });
  test(sport + ": another school's name typed over a saved team asks, and New team leaves the old one alone", async () => {
    const t = await setup(sport); await t.pick(EMERY.key); await t.type('full', LOGOS);
    assert.match(await t.ask(), /Is Logos Preparatory Academy a new team\?[\s\S]*Rename The Emery Weiner School/); assert.equal(t.posts.length, 0); await t.answer(0);
    assert.equal(await t.val('full'), LOGOS); assert.equal(await t.val('mascot'), ''); assert.notEqual(await t.val('name'), 'EWS');
    await t.type('mascot', 'Lions'); await t.color('#071e40'); await t.save(); await sleep(1700);
    assert.deepEqual(t.emery(), EMERY); assert.equal(t.logos().mascot, 'Lions'); await t.done();
  });
  test(sport + ': Rename keeps it the same team', async () => {
    const t = await setup(sport); await t.pick(EMERY.key); await t.type('full', LOGOS); await t.answer(1); await sleep(1800);
    assert.equal(t.list().length, 2); assert.equal(t.emery().school, LOGOS); assert.equal(t.emery().mascot, 'Jaguars'); await t.done();
  });
  test(sport + ': closing the question saves nothing over the old team, whatever is typed next', async () => {
    const t = await setup(sport); await t.pick(EMERY.key); await t.type('full', LOGOS); await t.p.keyboard.press('Escape'); await sleep(150); assert.equal(await t.ask(), '');
    await t.type('mascot', 'Lions'); await t.color('#071e40'); await t.save(); await sleep(1700); assert.deepEqual(t.emery(), EMERY); await t.done();
  });
  test(sport + ': the same school written another way is not asked about', async () => {
    const t = await setup(sport); await t.pick(EMERY.key); await t.type('full', 'Emery Weiner'); assert.equal(await t.ask(), ''); await t.type('mascot', 'Jags'); await sleep(1800);
    assert.equal(t.list().length, 2); assert.equal(t.emery().mascot, 'Jags'); await t.done();
  });
  test(sport + ': another short name typed over a saved team leaves it alone', async () => {
    const t = await setup(sport); await t.pick(EMERY.key); await t.type('name', 'LPA'); if (await t.ask()) await t.answer(0);
    await t.type('mascot', 'Lions'); await t.color('#071e40'); await sleep(1800); assert.deepEqual(t.emery(), EMERY); await t.done();
  });
  test(sport + ': on the air, New team asks first; Cancel changes nothing', async () => {
    const t = await setup(sport, undefined, { visible: true }); await t.pick(EMERY.key); t.no(); await (await t.btn('New team')).click(); await sleep(200);
    assert.match(t.asked.join(), /Emery Weiner[\s\S]*on the air/); assert.equal(await t.val('full'), EMERY.school); await t.done();
  });
  test(sport + ": a team saved over another school's key doesn't come up for that school, which saves on its own", async () => {
    const mixed = { ...EMERY, name: 'LP', abbr: 'LP', school: LOGOS, mascot: 'Lions' }, t = await setup(sport, [mixed, FBCA]);
    await t.type('full', EMERY.school); assert.equal(await t.val('full'), EMERY.school); assert.notEqual(await t.val('mascot'), 'Lions');
    await t.type('mascot', 'Jaguars'); if (!(await t.val('name')) || /^(AWAY|VISITOR)$/.test(await t.val('name'))) await t.type('name', 'EWS');
    await t.save(); await sleep(400); assert.deepEqual(t.emery(), mixed); assert.equal(t.list().find(x => x.school === EMERY.school).mascot, 'Jaguars'); await t.done();
  });
}

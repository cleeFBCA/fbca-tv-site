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
const setup = async (sport, saved = [EMERY, FBCA], { visible = false, slowLogo = 0, games = [] } = {}) => {
  let teams = structuredClone(saved); const posts = [], asked = [], key = `eota-${sport}-bug-v1`;
  const p = await open(b, site, `/graphics/${sport}-scorebug.html`, { size: { width: 1600, height: 1100 },
    init: `if(!localStorage.getItem('seeded')){localStorage.setItem('seeded','1');localStorage.setItem('eota-stats-key','"k"');localStorage.setItem('${key}',JSON.stringify({v:1,keyV:2,sideV:2,src:'hand',visible:${visible}}))}`,
    answer: async (r, u) => {
      if (u.includes('schedule.json')) { await json(r, { school: FBCA.school, games }); return true; }
      if (/\/teams\/logo/.test(u)) { await sleep(slowLogo); await r.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64') }).catch(() => {}); return true; }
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
  test(sport + ': Escape leaves the question up, and Go back puts the team back as it was', async () => {
    const t = await setup(sport); await t.pick(EMERY.key); await t.type('full', LOGOS); await t.p.keyboard.press('Escape'); await t.p.keyboard.press('Escape'); await sleep(150);
    assert.match(await t.ask(), /Is Logos Preparatory Academy a new team/); await t.answer(2); assert.equal(await t.ask(), '');
    assert.equal(await t.val('full'), EMERY.school); await t.save(); await sleep(1700); assert.equal(t.list().length, 2); for (const k in EMERY) assert.equal(String(t.emery()[k]).toUpperCase(), EMERY[k].toUpperCase(), k); await t.done();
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
    const t = await setup(sport, undefined, { visible: true }); await t.pick(EMERY.key); await (await t.btn('New team')).click(); await sleep(200);
    assert.deepEqual(t.asked, [], "not the browser's box, which stops the page and its clocks"); assert.match(await t.ask(), /Emery Weiner[\s\S]*on the air/); await t.p.keyboard.press('Escape'); await sleep(150);
    assert.equal(await t.ask(), ''); assert.equal(await t.val('full'), EMERY.school);
    await (await t.btn('New team')).click(); await sleep(200); await t.answer(0); assert.equal(await t.val('full'), ''); await t.done();
  });
  test(sport + ": a team saved over another school's key doesn't come up for that school, which saves on its own", async () => {
    const mixed = { ...EMERY, name: 'LP', abbr: 'LP', school: LOGOS, mascot: 'Lions' }, t = await setup(sport, [mixed, FBCA]);
    await t.type('full', EMERY.school); assert.equal(await t.val('full'), EMERY.school); assert.notEqual(await t.val('mascot'), 'Lions');
    await t.type('mascot', 'Jaguars'); if (!(await t.val('name')) || /^(AWAY|VISITOR)$/.test(await t.val('name'))) await t.type('name', 'EWS');
    await t.save(); await sleep(400); assert.deepEqual(t.emery(), mixed); assert.equal(t.list().find(x => x.school === EMERY.school).mascot, 'Jaguars'); await t.done();
  });
  test(sport + ': a better spelling of the saved school is kept', async () => {
    const JOE = { ...EMERY, key: 'st joseph high school', name: 'SJ', abbr: 'SJ', school: 'St Joseph High School' }, t = await setup(sport, [JOE, FBCA]); await t.pick(JOE.key);
    await t.type('full', 'St. Joseph High School'); assert.equal(await t.val('full'), 'St. Joseph High School'); assert.equal(await t.ask(), ''); await sleep(1800);
    assert.equal(t.list().length, 2); assert.equal(t.list().find(x => x.key === JOE.key).school, 'St. Joseph High School'); await t.done();
  });
  test(sport + ': an Academy and a High School with the same name are two teams', async () => {
    const TA = { ...EMERY, key: 'trinity academy', name: 'TA', abbr: 'TA', school: 'Trinity Academy' }, t = await setup(sport, [TA, FBCA]); await t.pick(TA.key);
    await t.type('full', 'Trinity High School'); assert.match(await t.ask(), /Is Trinity High School a new team/); await t.answer(0); await t.type('mascot', 'Titans'); await t.save(); await sleep(1700);
    assert.deepEqual(t.list().find(x => x.key === TA.key), TA); assert.equal(t.list().find(x => x.school === 'Trinity High School').mascot, 'Titans'); await t.done();
  });
  test(sport + ": a new team's short name that another school also uses doesn't bring that school in", async () => {
    const CC = { ...EMERY, key: 'cypress christian school', name: 'CCS', abbr: 'CCS', school: 'Cypress Christian School', mascot: 'Warriors' }, t = await setup(sport, [CC, FBCA]);
    await (await t.btn('New team')).click(); await sleep(150); await t.type('full', 'Christ Covenant School'); await t.type('mascot', 'Crusaders'); await t.type('name', 'CCS');
    assert.equal(await t.val('full'), 'Christ Covenant School'); assert.equal(await t.val('mascot'), 'Crusaders'); await t.save(); await sleep(1700);
    assert.deepEqual(t.list().find(x => x.key === CC.key), CC); assert.equal(t.list().find(x => x.school === 'Christ Covenant School').mascot, 'Crusaders'); await t.done();
  });
  test(sport + ': typing a saved short name over another opponent still brings that school in', async () => {
    const KIN = { ...EMERY, key: 'the kinkaid school', name: 'KIN', abbr: 'KIN', school: 'The Kinkaid School', mascot: 'Falcons' }, t = await setup(sport, [EMERY, KIN, FBCA]); await t.pick(EMERY.key);
    await t.type('name', 'KIN'); assert.equal(await t.ask(), ''); assert.equal(await t.val('full'), KIN.school); assert.equal(await t.val('mascot'), 'Falcons'); await sleep(1700); assert.deepEqual(t.emery(), EMERY); await t.done();
  });
  test(sport + ": New team before the last team's logo arrives: that logo never comes on", async () => {
    const t = await setup(sport, [{ ...EMERY, logoV: 7 }, FBCA], { slowLogo: 900 }); await t.pick(EMERY.key); await (await t.btn('New team')).click(); await sleep(1500);
    const st = JSON.parse(await t.p.evaluate(k => localStorage.getItem(k), `eota-${sport}-bug-v1`)); const away = st.teams ? st.teams.away.logo : sport === 'soccer' ? st.awayLogo : st.away.logo; assert.equal(away || '', ''); await t.done();
  });
  test(sport + ': New team asks before clearing a team not saved yet, even with no short name', async () => {
    const t = await setup(sport); await (await t.btn('New team')).click(); await sleep(150); await t.type('mascot', 'Lions'); await t.type('full', LOGOS); await (await t.btn('New team')).click(); await sleep(200);
    assert.match(await t.ask(), /Logos Preparatory Academy[\s\S]*will be lost/); await t.answer(1); assert.equal(await t.val('mascot'), 'Lions'); await t.done();
  });
  test(sport + ': typed names after a team brought in with Enter are asked about that team', async () => {
    const VIL = { ...EMERY, key: 'the village school', name: 'VIL', abbr: 'VIL', school: 'The Village School', mascot: 'Vikings' }, t = await setup(sport, [EMERY, VIL, FBCA]); await t.pick(EMERY.key);
    const i = await t.q(t.S.full); await i.click(); await i.fill(VIL.school); await i.press('Enter'); await sleep(200); await i.fill('Woodlands Village Prep'); await i.press('Enter'); await sleep(200);
    assert.match(await t.ask(), /The Village School is the saved team here now/); await t.answer(1); await sleep(1700); assert.deepEqual(t.emery(), EMERY); await t.done();
  });
}
for (const sport of ['baseball', 'volleyball']) {
  test(sport + ": another school's short name asks even when the saved team never had one here", async () => {
    const { abbr, ...NO } = EMERY, t = await setup(sport, [NO, FBCA]); await t.pick(NO.key); const was = await t.val('name'); await t.type('name', 'KIN');
    assert.match(await t.ask(), /Is KIN a new team/); await t.p.keyboard.press('Escape'); assert.notEqual(await t.ask(), ''); await t.answer(2); assert.equal(await t.val('name'), was);
    await sleep(1700); assert.ok(!/KIN/.test(JSON.stringify(t.list()))); await t.done();
  });
}
for (const sport of ['basketball', 'football', 'soccer']) {
  test(sport + ': a game on the schedule finds its saved team under another wording, and a reload keeps a half-typed new team', async () => {
    const PIUS = { ...EMERY, key: 'st. pius x high school', name: 'ST. PIUS', abbr: '', school: 'St. Pius X High School', mascot: 'Panthers' };
    const game = { id: 'g1', sport: { basketball: 'Boys Basketball', football: 'Football', soccer: 'Boys Soccer' }[sport], opponent: 'St. Pius X Catholic School', start: new Date(Date.now() + 864e5).toISOString(), homeAway: 'home' };
    const t = await setup(sport, [PIUS, FBCA], { games: [game] }); assert.equal(await t.val('mascot'), 'Panthers'); assert.match(await t.status(), /Saved as St\. Pius X High School/);
    await (await t.btn('New team')).click(); await sleep(200); const typed = async () => t.p.evaluate(k => localStorage.getItem(k), `eota-${sport}-bug-v1`);
    await t.type('mascot', 'Lions'); await t.p.reload(); await sleep(1200); assert.match(await typed(), /Lions/); assert.doesNotMatch(await typed(), /Panthers/); await t.done();
  });
}

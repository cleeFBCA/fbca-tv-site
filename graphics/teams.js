/*
  teams.js: saved teams for the scorebugs, shared by every sport and every computer (window.EotaTeams).

  A saved team is a school's bug name, full school name, short name, mascot, colors and logo, kept on the stat keeper
  server (GET/POST /teams, see workers/stat-keeper/worker.js). Picking one in Team setup, or picking a game on the
  schedule, fills them in; uploading a logo or changing a color saves them again, so there's no separate save step.

  The logo is kept as a "source": trimmed to the logo, background see-through, up to 600 px. Each scorebug fits it its
  own way (the basketball end cap, the soccer pregame card, the baseball title card). Basketball also keeps its fit
  (size, left/right, up/down).

  Saving needs the stat keeper key (the one the stat pages and scorebugs already share on this computer). Reading
  doesn't. The list is kept on this computer too, so it's there offline.

    EotaTeams.list()                 the saved teams, by school name
    EotaTeams.find(...names)         the saved team with that key, school, bug name or short name (case ignored), or null.
                                     With more than one, the first is the full school name: a short name after it never
                                     brings in another school's team (one left in its box while a new team is typed in)
    EotaTeams.forGame(opponent, short)   the saved team for a game on the schedule, which may word the school's name differently
    EotaTeams.typed(short, full, own)    the saved team a short name typed in means, given the full name in the box above it
    EotaTeams.sameSchool(a, b)       are two full names the same school, written differently
    EotaTeams.sameTeam(sk, full, short)  is the stat keeper's team, by its name there, this one
    EotaTeams.changed(full, short, was, { onNew, onRename, onBack })   a full name was typed in: true when it's another
                                     school's than the saved team that was there (was, or the one with that short name). It
                                     then asks "new team, renaming, or go back?" and calls the one picked
    EotaTeams.changedShort(short, full, old, { onNew, onRename, onBack })   the same for a short name that can't be that school's
    EotaTeams.startNew(name, saved, onAir, go)   the New team button: asks first when that clears a team on the air or not saved
    EotaTeams.logo(team)             Promise: its logo as a data URL ('' when it has none)
    EotaTeams.saveNow(fields, logo?) the same, right away (the Save team button)
    EotaTeams.status(fields)         { text, cls } for the line under the menu: saved (when), saving, not saved and why
    EotaTeams.save(fields, logo?)    add or update one; fields { key?, name, school?, abbr?, mascot?, bg?, fg?, fit? },
                                     logo a data URL, '' to remove it, or left out to keep it. Waits a moment so a
                                     color being dragged saves once.
    EotaTeams.fits(name, school)     could this bug name be that school (a word in common, or its initials)
    EotaTeams.remove(key)            Promise: { ok } or { ok: false, why: 'nokey' | 'badkey' | 'error' }
    EotaTeams.forget(team)           the Forget button: asks first, then removes it, and says why if it couldn't
                                     (no stat keeper key on this computer, a wrong key, or no answer from the server)
    EotaTeams.onChange(fn)           called when the list changes
    EotaTeams.menu(select, onPick)   fills a <select> with the saved teams; onPick(team) when one is picked
*/
(() => {
  const qs = new URLSearchParams(location.search), local = qs.get('skapi') || qs.get('api');
  const API = (local && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(local) ? local : 'https://eota-stat-keeper.clee-625.workers.dev').replace(/\/$/, '');
  const CACHE = 'eota-teams-cache', KEY = 'eota-stats-key';
  const read = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const statKey = () => read(KEY, '');
  let teams = read(CACHE, []);
  const subs = new Set(), menus = new Set(), logos = new Map(); // logos: key + version -> Promise<data URL>
  const notify = () => subs.forEach(fn => { try { fn(teams); } catch (e) {} });
  const norm = v => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const set = list => {
    teams = Array.isArray(list) ? list : [];
    try { localStorage.setItem(CACHE, JSON.stringify(teams)); } catch (e) {}
    menus.forEach(fn => fn()); notify();
  };
  const refresh = () => fetch(API + '/teams', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => { if (d && d.teams) set(d.teams); }).catch(() => {});
  if (location.hash !== '#bug' && location.hash !== '#key') { refresh(); setInterval(refresh, 5 * 60000); } // the outputs don't use it
  // Another fbca.tv page on this computer saved one: pick it up.
  addEventListener('storage', e => { if (e.key === CACHE) { teams = read(CACHE, []); menus.forEach(fn => fn()); notify(); } });

  // The same school, written another way ("Emery Weiner", "The Emery Weiner School"; "St." and "Saint"; "Prep")
  const SAME = { ST: 'SAINT', PREP: 'PREPARATORY' };
  const core = v => String(v || '').toUpperCase().replace(/['\u2019.]/g, '').replace(/[^A-Z0-9]+/g, ' ').split(' ')
    .filter(w => w && !/^(THE|SCHOOL|HIGH|HS|ACADEMY|OF|AND|AT)$/.test(w)).map(w => SAME[w] || w).join(' ');
  // "Trinity Academy" and "Trinity High School" are two schools; "Emery Weiner" and "The Emery Weiner School" are one.
  const kind = v => { const w = norm(v).split(/[^a-z]+/), a = w.includes('academy'), s = w.some(x => /^(high|hs|school)$/.test(x)); return a === s ? '' : a ? 'academy' : 'school'; };
  const clash = (a, b) => !!kind(a) && !!kind(b) && kind(a) !== kind(b);
  const sameSchool = (a, b) => norm(a) === norm(b) || (!!core(a) && core(a) === core(b) && !clash(a, b));
  // The same school with a word more or less ("St. Pius X Catholic School", "St. Pius X High School"). Not enough by
  // itself: only with the same short name, for a game on the schedule.
  const EXTRA = /^(CATHOLIC|CHRISTIAN|COLLEGE|PREPARATORY|LUTHERAN|EPISCOPAL|BAPTIST)$/;
  const nearSchool = (a, b) => {
    const A = core(a).split(' '), B = core(b).split(' '), main = w => w.filter(x => !EXTRA.test(x)).join(' '), more = w => w.filter(x => EXTRA.test(x)), x = more(A), y = more(B);
    return !!main(A) && main(A) === main(B) && !clash(a, b) && (x.every(w => y.includes(w)) || y.every(w => x.includes(w)));
  };
  // Could this saved team be the school with that full name?
  const isSchool = (t, full) => !norm(full) || (t.school ? sameSchool(t.school, full) : fits(t.name, full));
  // A team saved under one school's name and since renamed keeps its key, so a key counts only while it still fits.
  const find = (...names) => {
    const full = names.length > 1 ? names[0] : '';
    for (const v of names) {
      const n = norm(v); if (!n) continue;
      const ok = x => v === full || isSchool(x, full), short = x => norm(x.name) === n || norm(x.abbr) === n;
      const t = teams.find(x => norm(x.school) === n && ok(x)) || teams.find(x => x.key === n && ok(x) && (!x.school || sameSchool(x.school, n) || short(x)))
        || teams.find(x => norm(x.name) === n && ok(x)) || teams.find(x => norm(x.abbr) === n && ok(x)) || teams.find(x => x.school && sameSchool(x.school, n) && ok(x));
      if (t) return t;
    }
    return null;
  };
  // The saved team for a game on the schedule
  const forGame = (opponent, short) => {
    const n = norm(short), like = v => !!norm(v) && (norm(v).startsWith(n) || n.startsWith(norm(v))); // ("ST. PIUS", "ST. PIUS X")
    const near = teams.filter(x => x.school && nearSchool(x.school, opponent)), words = core(opponent).split(' ').filter(w => !EXTRA.test(w));
    return find(opponent, short) || (n && near.find(x => like(x.name) || like(x.abbr)))
      || (near.length === 1 && words.length > 1 ? near[0] : null) || null; // (soccer's short name is initials: only for a name of two words or more)
  };
  // The saved team a short name typed in means. With a full name in its box, only that school's team counts, unless the
  // short name can't be that school's (another opponent typed over it). own: the full name is a new team's, so it stays.
  const typed = (short, full, own) => {
    const n = norm(short); if (!n) return null;
    return teams.find(x => (norm(x.name) === n || norm(x.abbr) === n || norm(x.school) === n) && isSchool(x, full))
      || (!norm(full) || (!own && !fits(short, full)) ? find(short) : null);
  };
  // Is the stat keeper's team (its name there) the one on this side of the scorebug?
  const sameTeam = (sk, full, short) => {
    if (!norm(sk)) return false;
    if (norm(sk) === norm(short) || (norm(full) && sameSchool(sk, full))) return true;
    const main = v => core(v).split(' ').filter(w => w.length > 2 && !EXTRA.test(w)), mine = [...main(full), ...main(short)];
    if (main(sk).some(w => mine.includes(w))) return true;
    const one = norm(sk).replace(/[^a-z0-9]/g, ''), inits = String(full || '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean).map(w => w[0]).join('').toLowerCase();
    return one.length >= 2 && !/\s/.test(norm(sk)) && inits.includes(one);
  };
  const byKey = k => (k && teams.find(x => x.key === k)) || null;
  const saved = f => byKey(f.key) || find(f.school, f.name);
  const toData = blob => new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = fail; r.readAsDataURL(blob); });
  const logo = t => {
    if (!t || !t.logoV) return Promise.resolve('');
    const id = t.key + '@' + t.logoV;
    if (!logos.has(id)) logos.set(id, fetch(API + '/teams/logo?k=' + encodeURIComponent(t.key) + '&v=' + t.logoV)
      .then(r => { if (!r.ok) throw new Error('No logo'); return r.blob(); }).then(toData)
      .catch(e => { logos.delete(id); throw e; }));
    return logos.get(id);
  };
  // Up to 600 px and WebP, under the server's 150 KB: smaller and lower quality until it fits.
  const shrink = url => new Promise(ok => {
    if (!url) { ok(''); return; }
    const img = new Image();
    img.onload = () => {
      for (const [px, q] of [[600, .92], [600, .8], [480, .8], [360, .75]]) {
        const k = Math.min(1, px / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
        const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, 0, 0, c.width, c.height);
        const out = c.toDataURL('image/webp', q);
        if (out.length < 190000) { ok(out); return; }
      }
      ok('');
    };
    img.onerror = () => ok('');
    img.src = url;
  });

  // Saves wait 1.5 s (a color being dragged, a fit being nudged), then go one at a time; a failed one is tried again later.
  const waiting = new Map(); // key -> { fields, logo?, timer }
  const named = f => !!f && !!(String(f.key || '').trim() || String(f.name || '').trim() || String(f.school || '').trim());
  // A new team never takes a key another team already has (one renamed since: Logos Prep saved over Emery Weiner's)
  const keyFor = f => {
    const t = saved(f); if (t) return t.key;
    const base = norm(f.key || f.school || f.name); let key = base;
    for (let i = 2; byKey(key); i++) key = base + ' ' + i;
    return key;
  };
  // How each team's saving is going, for the line under the menu: waiting (about to save), saving, saved, nokey,
  // badkey, error (tries again in 30 s), at (when).
  const state = new Map();
  const mark = (key, st, msg) => { state.set(key, { st, msg: msg || '', at: Date.now() }); notify(); };
  const send = async (key, job) => {
    const k = statKey(); if (!k) { mark(key, 'nokey'); return; }
    mark(key, 'saving');
    const body = { action: 'save', team: { ...job.fields, key } };
    if ('logo' in job) body.logo = await shrink(job.logo);
    if ('logo' in job && job.logo && !body.logo) delete body.logo; // couldn't make it small enough: keep the old one
    try {
      const r = await fetch(API + '/teams', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + k }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.teams) {
        if ('logo' in body && d.team && d.team.logoV && body.logo) logos.set(key + '@' + d.team.logoV, Promise.resolve(body.logo));
        state.set(key, { st: 'saved', at: Date.now() }); set(d.teams);
        if ('logo' in job && job.logo && !body.logo) mark(key, 'error', "The logo is too big to save; the rest was saved. Try a smaller picture.");
      }
      else if (r.status === 401) mark(key, 'badkey');
      else if (r.status >= 500) throw new Error('later');
      else mark(key, 'error', d.error || 'The server turned it down (' + r.status + ').');
    } catch (e) { mark(key, 'error'); setTimeout(() => save({ ...job.fields, key }, ...('logo' in job ? [job.logo] : [])), 30000); }
  };
  const save = (fields, ...rest) => {
    if (!fields || !named(fields)) return;
    const key = keyFor(fields), job = waiting.get(key) || { fields: {} };
    clearTimeout(job.timer);
    for (const f in fields) if (fields[f] !== undefined && f !== 'key') job.fields[f] = fields[f];
    if (rest.length) job.logo = rest[0];
    job.timer = setTimeout(() => { waiting.delete(key); send(key, job); }, 1500);
    waiting.set(key, job);
    if (!statKey()) mark(key, 'nokey'); else mark(key, 'waiting');
  };
  // The Save team button: the same, sent right away.
  const saveNow = (fields, ...rest) => {
    save(fields, ...rest);
    if (!fields || !named(fields)) return;
    const key = keyFor(fields), job = waiting.get(key);
    if (job) { clearTimeout(job.timer); waiting.delete(key); send(key, job); }
  };
  // The line under the menu: { text, cls } (cls: ok, wait or bad), for a side's team as it is now.
  const ago = at => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const status = fields => {
    if (!named(fields)) return { text: "Type the team's name to save it.", cls: '' };
    const key = keyFor(fields), st = state.get(key), t = saved(fields);
    if (st && st.st === 'waiting') return { text: 'Changes not saved yet…', cls: 'wait' };
    if (st && st.st === 'saving') return { text: 'Saving…', cls: 'wait' };
    if (st && st.st === 'nokey') return { text: 'Not saved: add the stat keeper key on this computer (Connections), then Save team.', cls: 'bad' };
    if (st && st.st === 'badkey') return { text: 'Not saved: the stat keeper key on this computer is wrong (Connections).', cls: 'bad' };
    if (st && st.st === 'error') return { text: st.msg || "Not saved yet: couldn't reach the stats server. Trying again…", cls: 'bad' };
    if (t) return { text: 'Saved as ' + label(t) + (t.logoV ? ', with its logo' : ', no logo yet') + ' · ' + ago((st && st.at) || t.savedAt), cls: 'ok' };
    return { text: 'New team, not saved yet. Click Save team to keep it.', cls: '' };
  };
  const remove = key => {
    const k = statKey(); if (!k) return Promise.resolve({ ok: false, why: 'nokey' });
    if (!key) return Promise.resolve({ ok: false, why: 'error' });
    return fetch(API + '/teams', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + k }, body: JSON.stringify({ action: 'delete', key }) })
      .then(async r => {
        const d = await r.json().catch(() => ({}));
        if (r.status === 401) return { ok: false, why: 'badkey' };
        if (d.teams) set(d.teams);
        return r.ok && d.ok ? { ok: true } : { ok: false, why: 'error' };
      }).catch(() => ({ ok: false, why: 'error' }));
  };
  // Forget needs the key: without one it says so before asking, rather than asking and then doing nothing.
  const NOKEY = 'Forget needs the stat keeper key, and it isn\'t saved on this computer.\n\nSave it once (in this scorebug\'s setup, or on the stat keeper page on this computer), then try again.';
  const forget = async t => {
    if (!t) return false;
    const name = t.school || t.name;
    if (!statKey()) { alert(NOKEY); return false; }
    if (!confirm('Forget ' + name + ' from Saved teams on every scorebug? What\'s on this page now stays.')) return false;
    const r = await remove(t.key);
    if (r.ok) return true;
    alert(r.why === 'nokey' ? NOKEY
      : r.why === 'badkey' ? name + ' wasn\'t forgotten: the stat keeper key saved on this computer is wrong. Save the right one, then try again.'
      : name + ' wasn\'t forgotten: couldn\'t reach the stats server. Check the internet, then try again.');
    return false;
  };
  // Could this bug name be that school? A word in common (EMERY WEINER, The Emery Weiner School) or its initials (TEWS,
  // EWS). A name typed in that isn't means the full name (from the schedule, say) is another team's.
  const fits = (name, full) => {
    const W = v => String(v || '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
    const fw = W(full), nw = W(name), n = nw.join('');
    if (!fw.length || !nw.length) return true;
    if (nw.some(w => w.length >= 3 && fw.includes(w))) return true;
    const all = fw.map(w => w[0]).join(''), core = fw.filter(w => !/^(THE|SCHOOL|HIGH|ACADEMY|OF|PREP|CATHOLIC|CHRISTIAN)$/.test(w)).map(w => w[0]).join('');
    return n.length >= 2 && (all.includes(n) || core === n);
  };
  // ---- A new team, or the same one renamed? ----
  // A box in the page rather than confirm(): its buttons say what they do, and the clocks keep running behind it.
  // must: Escape doesn't close it (the boxes behind it hold two schools' details until one is picked), and if it's
  // closed some other way, that's the last button.
  const ask = (title, text, choices, must) => {
    const d = document.createElement('dialog'); d.className = 'eota-ask';
    d.style.cssText = 'margin:auto;max-width:460px;padding:22px 24px;border:1px solid rgba(255,255,255,.2);border-radius:12px;background:#232428;color:#fff;font:16px/1.45 Barlow,system-ui,sans-serif;box-shadow:0 30px 80px rgba(0,0,0,.6)';
    let picked = false;
    const h = document.createElement('div'), p = document.createElement('p'), row = document.createElement('div');
    h.textContent = title; h.style.cssText = 'font-weight:700;font-size:20px;line-height:1.25;margin-bottom:8px'; p.textContent = text; p.style.cssText = 'margin:0 0 18px;color:#cfd1d6';
    row.style.cssText = 'display:flex;flex-wrap:wrap;gap:10px';
    for (const [words, act, main] of choices) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = words;
      b.style.cssText = 'flex:1 1 auto;min-height:44px;padding:8px 16px;border:0;border-radius:8px;font:700 16px Barlow,system-ui,sans-serif;color:#fff;cursor:pointer;background:' + (main ? '#2F6FDE' : '#4a4c53');
      b.onclick = () => { picked = true; d.close(); if (act) act(); };
      row.append(b);
    }
    d.append(h, p, row); d.setAttribute('aria-label', title);
    d.addEventListener('keydown', e => { e.stopPropagation(); if (must && e.key === 'Escape') e.preventDefault(); }); // not the page's shortcuts
    d.addEventListener('cancel', e => { if (must) e.preventDefault(); });
    d.addEventListener('close', () => { d.remove(); if (must && !picked) choices[choices.length - 1][1](); });
    document.body.append(d); d.showModal();
  };
  const changed = (full, short, was, { onNew, onRename, onBack }) => {
    if (!norm(full) || find(full)) return false;
    const old = (was && byKey(was.key)) || find(short);
    if (!old || isSchool(old, full)) return false;
    const name = old.school || old.name;
    ask('Is ' + full + ' a new team?', name + ' is the saved team here now. A new team starts fresh and leaves ' + name + ' as it is. Pick rename only if it’s the same school with its name corrected.', [
      ['New team', onNew, true],
      ['Rename ' + name, () => { const t = byKey(old.key); if (t) t.school = full; onRename(); }], // (the list here first, so the save goes to that team)
      ['Go back to ' + name, () => onBack(old)]
    ], true);
    return true;
  };
  const changedShort = (short, full, old, { onNew, onRename, onBack }) => {
    const had = old && (old.abbr || old.name); // (basketball, football and soccer save only a bug name)
    if (!had || norm(had) === norm(short) || norm(old.name) === norm(short) || fits(short, full || old.school)) return false;
    const name = old.school || old.name;
    ask('Is ' + short + ' a new team?', name + ' (' + had + ') is the saved team here now. A new team starts fresh and leaves ' + name + ' as it is.', [
      ['New team', onNew, true], ['New short name for ' + name, onRename], ['Go back to ' + had, () => onBack(old)]
    ], true);
    return true;
  };
  // The New team button. go() clears the side: right away for a saved team off the air, otherwise once it's agreed to.
  const startNew = (name, isSaved, onAir, go) => {
    if (!name || (isSaved && !onAir)) { go(); return; }
    ask('Start a new team?', 'This clears ' + name + ' from this scorebug' + (onAir ? ', on the air too. ' : '. ')
      + (isSaved ? name + ' stays in Saved teams.' : name + ' isn\u2019t in Saved teams, so its details here will be lost.'), [['Start a new team', go, true], ['Cancel', null]]);
  };
  const label = t => t.school && norm(t.school) !== norm(t.name) ? t.school + (t.name ? ' (' + t.name + ')' : '') : t.school || t.name;
  // The menu is rebuilt only when what it lists changes, and never while it's open or has the keyboard (the list is
  // refreshed every 5 minutes and after each save: rebuilding it then closed it under the operator's pointer). A change
  // that comes in meanwhile is drawn when it lets go.
  const menu = (select, onPick) => {
    let shown = null, later = 0;
    const draw = () => {
      const first = teams.length ? 'Pick a saved team…' : statKey() ? 'No saved teams yet' : 'Saved teams (add the stat keeper key to save)';
      const items = teams.map(t => [label(t) + (t.logoV ? '' : ' · no logo'), t.key]), sig = JSON.stringify([first, items]);
      if (sig === shown) return;
      clearTimeout(later);
      if (document.activeElement === select) { later = setTimeout(draw, 1000); return; } // drawn on blur (or a second later)
      shown = sig;
      select.replaceChildren(new Option(first, ''), ...items.map(([text, key]) => new Option(text, key)));
      select.value = '';
    };
    select.addEventListener('blur', draw);
    select.addEventListener('change', () => { const t = teams.find(x => x.key === select.value); select.value = ''; if (t) onPick(t); });
    menus.add(draw); draw();
  };
  window.EotaTeams = { list: () => teams, find, forGame, typed, sameTeam, sameSchool, fits, changed, changedShort, startNew, logo, save, saveNow, status, remove, forget, menu, onChange: fn => subs.add(fn), canSave: () => !!statKey(), refresh };
})();

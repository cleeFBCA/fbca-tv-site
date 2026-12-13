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
    EotaTeams.find(...names)         the saved team with that key, school, bug name or short name (case ignored), or null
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

  const find = (...names) => {
    for (const n of names.map(norm).filter(Boolean)) {
      const t = teams.find(x => x.key === n) || teams.find(x => norm(x.school) === n) || teams.find(x => norm(x.name) === n) || teams.find(x => norm(x.abbr) === n);
      if (t) return t;
    }
    return null;
  };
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
  const keyFor = f => { const t = find(f.key, f.school, f.name); return t ? t.key : norm(f.key || f.school || f.name); };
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
    const key = keyFor(fields), st = state.get(key), t = find(fields.key, fields.school, fields.name);
    if (st && st.st === 'waiting') return { text: 'Changes not saved yet…', cls: 'wait' };
    if (st && st.st === 'saving') return { text: 'Saving…', cls: 'wait' };
    if (st && st.st === 'nokey') return { text: 'Not saved: add the stat keeper key on this computer (Connections), then Save team.', cls: 'bad' };
    if (st && st.st === 'badkey') return { text: 'Not saved: the stat keeper key on this computer is wrong (Connections).', cls: 'bad' };
    if (st && st.st === 'error') return { text: st.msg || "Not saved yet: couldn't reach the stats server. Trying again…", cls: 'bad' };
    if (t) return { text: 'Saved as ' + label(t) + (t.logoV ? ', with its logo' : ', no logo yet') + ' · ' + ago((st && st.at) || t.savedAt), cls: 'ok' };
    return { text: 'Not in Saved teams yet.', cls: '' };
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
  window.EotaTeams = { list: () => teams, find, fits, logo, save, saveNow, status, remove, forget, menu, onChange: fn => subs.add(fn), canSave: () => !!statKey(), refresh };
})();

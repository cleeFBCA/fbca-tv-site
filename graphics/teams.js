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
    EotaTeams.save(fields, logo?)    add or update one; fields { key?, name, school?, abbr?, mascot?, bg?, fg?, fit? },
                                     logo a data URL, '' to remove it, or left out to keep it. Waits a moment so a
                                     color being dragged saves once.
    EotaTeams.remove(key)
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
  const subs = new Set(), logos = new Map(); // key + version -> Promise<data URL>
  const norm = v => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const set = list => {
    teams = Array.isArray(list) ? list : [];
    try { localStorage.setItem(CACHE, JSON.stringify(teams)); } catch (e) {}
    subs.forEach(fn => { try { fn(teams); } catch (e) {} });
  };
  const refresh = () => fetch(API + '/teams', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => { if (d && d.teams) set(d.teams); }).catch(() => {});
  if (location.hash !== '#bug' && location.hash !== '#key') { refresh(); setInterval(refresh, 5 * 60000); } // the outputs don't use it
  // Another fbca.tv page on this computer saved one: pick it up.
  addEventListener('storage', e => { if (e.key === CACHE) { teams = read(CACHE, []); subs.forEach(fn => { try { fn(teams); } catch (err) {} }); } });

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
  const keyFor = f => { const t = find(f.key, f.school, f.name); return t ? t.key : norm(f.key || f.school || f.name); };
  const send = async (key, job) => {
    const k = statKey(); if (!k) return;
    const body = { action: 'save', team: { ...job.fields, key } };
    if ('logo' in job) body.logo = await shrink(job.logo);
    if ('logo' in job && job.logo && !body.logo) delete body.logo; // couldn't make it small enough: keep the old one
    try {
      const r = await fetch(API + '/teams', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + k }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.teams) { if ('logo' in body && d.team && d.team.logoV && body.logo) logos.set(key + '@' + d.team.logoV, Promise.resolve(body.logo)); set(d.teams); }
      else if (r.status >= 500) throw new Error('later');
    } catch (e) { setTimeout(() => save({ ...job.fields, key }, ...('logo' in job ? [job.logo] : [])), 30000); }
  };
  const save = (fields, ...rest) => {
    if (!fields || !(String(fields.name || '').trim() || String(fields.school || '').trim())) return;
    const key = keyFor(fields), job = waiting.get(key) || { fields: {} };
    clearTimeout(job.timer);
    for (const f in fields) if (fields[f] !== undefined && f !== 'key') job.fields[f] = fields[f];
    if (rest.length) job.logo = rest[0];
    job.timer = setTimeout(() => { waiting.delete(key); send(key, job); }, 1500);
    waiting.set(key, job);
  };
  const remove = key => {
    const k = statKey(); if (!k || !key) return Promise.resolve(false);
    return fetch(API + '/teams', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + k }, body: JSON.stringify({ action: 'delete', key }) })
      .then(r => r.json()).then(d => { if (d.teams) set(d.teams); return !!d.ok; }).catch(() => false);
  };
  const label = t => t.school && norm(t.school) !== norm(t.name) ? t.school + (t.name ? ' (' + t.name + ')' : '') : t.name || t.school;
  const menu = (select, onPick) => {
    const draw = () => {
      const first = new Option(teams.length ? 'Pick a saved team…' : statKey() ? 'No saved teams yet' : 'Saved teams (add the stat keeper key to save)', '');
      select.replaceChildren(first, ...teams.map(t => new Option(label(t) + (t.logoV ? '' : ' · no logo'), t.key)));
      select.value = '';
    };
    select.addEventListener('change', () => { const t = teams.find(x => x.key === select.value); select.value = ''; if (t) onPick(t); });
    subs.add(draw); draw();
  };
  window.EotaTeams = { list: () => teams, find, logo, save, remove, menu, onChange: fn => subs.add(fn), canSave: () => !!statKey(), refresh };
})();

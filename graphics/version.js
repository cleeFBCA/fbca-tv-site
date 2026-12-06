/*
  version.js: which version of a scorebug is running, and a warning when something is out of date.

  Each scorebug names its version in its <head>: <meta name="eota-version" content="2026.12.05a"> (the date of the
  change, and a letter for a second change that day). It goes up with every change to the page.

  On the control page, the version shows in the top bar, at the end of the status lights. It turns amber when:
    - a newer version is on fbca.tv (checked a few seconds after opening, then every 5 minutes): reload this page
    - an output window (#bug, #key) is running another version: it says which, and offers to reload that window
  The outputs say which version they are every few seconds over a BroadcastChannel; the preview inside the control
  page doesn't count (it reloads with the page). A fill or key window opened before this file existed says nothing,
  so it can't be checked: reload those once.
*/
(() => {
  const meta = document.querySelector('meta[name="eota-version"]');
  const V = meta ? meta.content : '';
  if (!V) return;
  const ch = (() => { try { return new BroadcastChannel('eota-version:' + location.pathname); } catch (e) { return null; } })();
  const role = location.hash === '#bug' ? 'fill' : location.hash === '#key' ? 'key' : '';

  // ---- An output: say which version this is, and reload when the control page asks ----
  if (role) {
    if (window.top !== window || !ch) return; // the preview inside the control page
    const id = Math.random().toString(36).slice(2);
    const hi = () => ch.postMessage({ kind: 'hi', id, role, v: V });
    ch.onmessage = e => { const m = e.data || {}; if (m.kind === 'ask') hi(); if (m.kind === 'reload' && m.ids && m.ids.includes(id)) location.reload(); };
    hi(); setInterval(hi, 4000);
    return;
  }
  if (new URLSearchParams(location.search).has('busy')) return; // the "another control page is open" notice

  // ---- The control page ----
  const outs = new Map(); // id -> { role, v, at }
  let newer = '', node = null;
  const css = document.createElement('style');
  css.textContent = `
    body.ctl .eota-ver { font: 600 12px var(--font-body, system-ui); color: var(--chalk-dim, #A3A7AF); background: none; padding: 3px 9px;
      border: 1px solid transparent; border-radius: 999px; white-space: nowrap; cursor: default; min-height: 0; box-shadow: none; }
    body.ctl .eota-ver.warn, body.ctl .eota-ver.warn:hover, body.ctl .eota-ver.warn:active { color: #1A1300; background: #F2B233; border-color: #F2B233; cursor: pointer; opacity: 1; }
    body.ctl .eota-ver.warn:hover { background: #FFC94D; }
    body.ctl .eota-ver:not(.warn):hover { background: none; border-color: transparent; }`;
  document.head.append(css);
  const name = r => r === 'fill' ? 'fill' : 'key';
  const render = () => {
    if (!node) return;
    const now = Date.now();
    for (const [id, o] of outs) if (now - o.at > 12000) outs.delete(id); // closed
    const old = [...outs.entries()].filter(([, o]) => o.v !== V);
    const behind = old.filter(([, o]) => o.v < V), ahead = old.filter(([, o]) => o.v > V);
    const tips = ['This page: version ' + V + '.'];
    if (newer) tips.push('Version ' + newer + ' is on fbca.tv: reload this page to use it.');
    behind.forEach(([, o]) => tips.push('The ' + name(o.role) + ' window runs version ' + o.v + ', older than this page: reload it.'));
    ahead.forEach(([, o]) => tips.push('The ' + name(o.role) + ' window runs version ' + o.v + ', newer than this page: reload this page.'));
    const roles = list => [...new Set(list.map(([, o]) => name(o.role)))].join(' and ');
    const text = behind.length ? 'Reload the ' + roles(behind) + ' window' + (new Set(behind.map(([, o]) => o.role)).size > 1 ? 's' : '')
      : (newer || ahead.length) ? 'Update ready: reload' : 'v' + V;
    node.textContent = text;
    node.title = tips.join('\n');
    node.classList.toggle('warn', text !== 'v' + V);
    node.dataset.behind = behind.map(([id]) => id).join(',');
  };
  const onClick = () => {
    if (!node.classList.contains('warn')) return;
    const ids = node.dataset.behind ? node.dataset.behind.split(',') : [];
    if (ids.length) {
      if (confirm(node.title + '\n\nReload it now? It goes blank for a second or two while it reloads, so do it when nothing important is on air.')) ch && ch.postMessage({ kind: 'reload', ids });
      return;
    }
    if (confirm(node.title + '\n\nReload this page now? The game is kept. Do it when no graphic is on air.')) location.reload();
  };
  const mount = () => {
    const bar = document.querySelector('header.bar .lights') || document.querySelector('header.bar');
    if (!bar) return;
    node = document.createElement('button'); node.type = 'button'; node.className = 'eota-ver'; node.onclick = onClick;
    bar.append(node); render();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
  if (ch) { ch.onmessage = e => { const m = e.data || {}; if (m.kind === 'hi') { outs.set(m.id, { role: m.role, v: String(m.v), at: Date.now() }); render(); } }; ch.postMessage({ kind: 'ask' }); }
  setInterval(render, 3000);

  // Is there a newer version on fbca.tv? (Offline, the saved copy answers: the same version, so no warning.)
  const check = () => fetch(location.pathname, { cache: 'no-store' }).then(r => r.ok ? r.text() : '').then(html => {
    const m = /<meta name="eota-version" content="([^"]+)"/.exec(html);
    newer = m && m[1] > V ? m[1] : ''; render();
  }).catch(() => {});
  setTimeout(check, 8000); setInterval(check, 5 * 60000);
})();

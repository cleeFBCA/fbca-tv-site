/*
  fan-vote.js: the Player of the Game vote (fbca.tv/vote), as run from the control pages. One copy for all of them:
  the vote server (workers/fan-vote), the admin key, opening, closing and clearing a vote, and the stat lines sent to
  phones while voting is open. Each page keeps its own nominee form, player picker and on-air results.

    const FV = EOTA_VOTE.start({
      read()              the vote as the page has it: { poll, match, nominees, open, pct, leaders, totals, total, form }
      write(next, form)   keep these (form only when an empty nominee form is filled from the server's vote), and save
      render()            draw the Fan vote tab again (FV.msg or FV.busy changed)
      keyHint             where the admin key goes: 'in Graphics setup → Fan vote'
      match()             'EWS at FBCA'
      team(side)          { name, bg, fg, logo }
      stat(nominee)       their stat line now: '2 GOALS · 1 ASSIST' ('' for none)
      photo(nominee)      their headshot ('' for none); nominee.full is the name before it was cut to length
    });
    FV.msg, FV.busy, FV.key(), FV.saveKey(text), FV.say(text)
    FV.nominees()         the form's nominees, as the server will store them
    FV.isCurrent()        true when those are the nominees of the server's vote (Open then reopens it)
    FV.open(), FV.close(), FV.clear()     from the buttons; clear() is true once cleared
*/
(() => {
  const KEY = 'eota-fan-vote-key'; // kept out of the shared state on purpose
  // ?fvapi=http://localhost:PORT points at a local copy for testing.
  const API = (() => {
    const o = new URLSearchParams(location.search).get('fvapi');
    return o && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o) ? o : 'https://eota-fan-vote.clee-625.workers.dev';
  })();
  const giveUp = ms => (window.AbortSignal && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);

  // As the vote server stores them (its clean()): one space at a time, cut to length. Otherwise a long name never matches
  // the server's copy, and Reopen starts a new vote with an empty tally.
  const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  const sideOf = v => (v === 'away' ? 'away' : 'home');
  // The same player, on a roster and as a nominee: the name, and the number when both have one
  const same = (a, b) => clean(a.name, 30).toLowerCase() === clean(b.name, 30).toLowerCase()
    && (!a.num || !b.num || String(a.num).trim() === String(b.num).trim());
  const sig = list => JSON.stringify((list || []).map(n => [n.num || '', n.name, n.pos || '', sideOf(n.side)]));
  const hex = (v, fallback) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : fallback);

  // A small copy of a picture, so phones download little (once per vote). Photos keep the top (the head).
  const thumb = (src, w, h, contain) => new Promise(ok => {
    if (!src) return ok('');
    const img = new Image();
    img.onload = () => {
      const k = contain ? Math.min(w / img.width, h / img.height, 1) : Math.max(w / img.width, h / img.height);
      const c = document.createElement('canvas');
      c.width = contain ? Math.max(1, Math.round(img.width * k)) : w; c.height = contain ? Math.max(1, Math.round(img.height * k)) : h;
      c.getContext('2d').drawImage(img, contain ? 0 : (w - img.width * k) / 2, 0, img.width * k, img.height * k);
      let out = c.toDataURL('image/webp', .8);
      if (out.length > 76000) out = c.toDataURL('image/webp', .55);
      ok(out.length > 76000 ? '' : out);
    };
    img.onerror = () => ok('');
    img.src = src;
  });

  const start = page => {
    const key = () => { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } };
    const FV = { msg: '', busy: false, key };
    FV.say = text => { FV.msg = text; page.render(); };
    FV.saveKey = text => {
      try { localStorage.setItem(KEY, String(text || '').trim()); } catch (e) { /* not kept: the note below says so */ }
      FV.say(key() ? 'Admin key saved on this computer.' : 'Admin key cleared.');
      refresh();
    };

    // The server's current vote becomes the page's, so the output's results follow it. The counts come only with the
    // admin key; on air it's the shares, as on fbca.tv/vote.
    const apply = d => {
      const p = d && d.poll, v = page.read();
      const next = p ? { poll: p.id, match: p.match || '', open: !!p.open, pct: d.pct || [], leaders: d.leaders || [], totals: d.totals || [], total: d.total || 0,
                         nominees: (p.nominees || []).map(n => ({ num: n.num || '', name: n.name || '', pos: n.pos || '', side: sideOf(n.side), stat: n.stat || '' })) }
                     : { poll: '', match: '', open: false, pct: [], leaders: [], totals: [], total: 0, nominees: [] };
      if (JSON.stringify(next) === JSON.stringify(Object.fromEntries(Object.keys(next).map(k => [k, v[k]])))) return;
      // A vote started elsewhere (or before a reload) fills an empty nominee form, so Open reopens that vote instead of
      // starting a new one.
      const empty = next.nominees.length && v.form.every(n => !String(n.name || '').trim());
      page.write(next, empty ? [0, 1, 2, 3].map(i => { const n = next.nominees[i] || {}; return { side: sideOf(n.side), num: n.num || '', name: n.name || '', pos: n.pos || '' }; }) : null);
    };

    // A refresh asked for before a button was pressed is dropped: it would undo what the button just did
    let asked = 0;
    const post = (body, ms) => fetch(API + '/admin', { method: 'POST', signal: giveUp(ms), body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key() } });
    const admin = async body => {
      if (!key()) { FV.say('Enter the admin key ' + page.keyHint + ' first.'); return null; }
      FV.busy = true; asked++; page.render();
      try {
        const r = await post(body, 15000), d = await r.json().catch(() => ({}));
        asked++;
        if (!r.ok) { FV.msg = d.error || 'The vote server answered ' + r.status + '.'; return null; }
        FV.msg = ''; apply(d); return d;
      } catch (e) {
        FV.msg = "Can't reach the vote server. Check the internet connection."; return null;
      } finally { FV.busy = false; page.render(); }
    };
    const refresh = async () => {
      const me = asked;
      try {
        const r = await fetch(API + '/poll', { cache: 'no-store', signal: giveUp(8000), headers: key() ? { Authorization: 'Bearer ' + key() } : {} });
        const d = r.ok ? await r.json() : null;
        if (d && me === asked) apply(d);
      } catch (e) { /* tried again on the next round */ }
    };
    // The tally kept fresh while there's a vote
    setInterval(() => { if (page.read().poll) refresh(); }, 4000);
    refresh();

    FV.nominees = () => page.read().form.filter(n => String(n.name || '').trim())
      .map(n => ({ num: clean(n.num, 3), name: clean(n.name, 30), pos: clean(n.pos, 20), side: sideOf(n.side), full: String(n.name).trim() }));
    FV.isCurrent = () => { const v = page.read(); return !!v.poll && sig(FV.nominees()) === sig(v.nominees); };

    // While voting is open, the stat lines on fbca.tv/vote keep up with the stat keeper (checked every 20 seconds, sent
    // when they change).
    let sent = '';
    const pushStats = async () => {
      const v = page.read();
      if (!key() || !v.poll || !v.open || !(v.nominees || []).length) return;
      const stats = v.nominees.map(n => page.stat(n)), now = v.poll + JSON.stringify(stats);
      if (now === sent || JSON.stringify(stats) === JSON.stringify(v.nominees.map(n => n.stat || ''))) { sent = now; return; }
      const me = asked;
      try {
        const r = await post({ action: 'stats', poll: v.poll, stats }, 8000);
        if (r.ok) { sent = now; const d = await r.json(); if (me === asked) apply(d); }
      } catch (e) { /* tried again next time */ }
    };
    setInterval(pushStats, 20000);

    // Sent with a new vote: the teams (names, colors, logos) and each nominee with a photo and stat line
    const payload = async noms => ({
      teams: Object.fromEntries(await Promise.all(['home', 'away'].map(async side => { const t = page.team(side);
        return [side, { name: t.name, bg: hex(t.bg, '#063E0C'), fg: hex(t.fg, '#FFFFFF'), logo: await thumb(t.logo || '', 240, 240, true) }]; }))),
      nominees: await Promise.all(noms.map(async n => ({ num: n.num, name: n.name, pos: n.pos, side: n.side, stat: page.stat(n), photo: await thumb(page.photo(n), 220, 264) })))
    });
    FV.open = async () => {
      if (FV.busy) return;   // (a second tap would start a second vote)
      const noms = FV.nominees(), v = page.read();
      if (noms.length < 2) { FV.say('Add at least two nominees.'); return; }
      // Same nominees: reopen that vote. Different ones: a new vote with a fresh tally.
      if (!FV.isCurrent()) {
        if (v.poll && v.total && !confirm('Start a new vote with these nominees? The current tally will be replaced.')) return;
        FV.busy = true; FV.say('Getting the photos and logos ready…');
        let ready = null;
        try { ready = await payload(noms); } catch (e) { FV.say("Couldn't get the photos ready. Try again."); } finally { FV.busy = false; }
        if (!ready) { page.render(); return; }
        if (!await admin({ action: 'create', match: page.match(), ...ready })) return;
      }
      await admin({ action: 'open', poll: page.read().poll });
      sent = ''; pushStats();
    };
    FV.close = () => admin({ action: 'close', poll: page.read().poll });
    // Between games: fbca.tv/vote goes back to "no vote right now". The nominee names stay in the form.
    FV.clear = async () => {
      if (!confirm("Clear the vote? fbca.tv/vote will show that no vote is running, and this vote's results are deleted.")) return false;
      return !!await admin({ action: 'clear', poll: page.read().poll });
    };
    return FV;
  };

  window.EOTA_VOTE = { start, clean, same };
})();

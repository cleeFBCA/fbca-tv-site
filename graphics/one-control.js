/*
  one-control.js: one control page at a time for a scorebug.

  Two control pages for the same sport (the page opened twice, a tab Chrome restored, the old layout opened as well)
  would both write the game: each would undo the other's clicks, and both would read the scoreboard and count its
  goals and points. So the first control page holds a lock (navigator.locks) for as long as it's open, and another one
  opened while it is shows a notice instead of the controls, with a button to use that page instead (the first one
  then shows the notice). The outputs (#bug, #key) don't take part: any number of them can be open.

    EOTA_ONE.claim(name, sport)   at the start of the control page. Returns { busy, ok }:
      busy    true when this page is the notice: the page stops there (it sets nothing up)
      ok(fn)  call at the start of anything that writes the shared game (save, store): true when this page is the
              control page. For the moment after opening, before that's known, it's false and fn runs once it is;
              on a page that turns out not to be the control page, fn never runs (the page turns into the notice).
*/
(() => {
  const BUSY = 'busy';
  const here = () => new URL(location.href);
  const withBusy = on => { const u = here(); if (on) u.searchParams.set(BUSY, '1'); else u.searchParams.delete(BUSY); return u.pathname + u.search + u.hash; };

  const claim = (name, sport) => {
    if (!navigator.locks) return { busy: false, ok: () => true }; // an old browser: no check
    if (here().searchParams.has(BUSY)) { notice(name, sport); return { busy: true, ok: () => false }; }
    let role = 'pending';
    const waiting = new Set();
    const toNotice = () => { role = 'other'; waiting.clear(); location.replace(withBusy(true)); };
    navigator.locks.request(name, { ifAvailable: true }, lock => {
      if (!lock) { toNotice(); return; }
      role = 'mine';
      const run = [...waiting]; waiting.clear();
      run.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
      return new Promise(() => {}); // held for as long as this page is open
    }).catch(toNotice); // another page took over (Use this page instead, there)
    return {
      busy: false,
      ok: fn => { if (role === 'mine') return true; if (role === 'pending' && fn) waiting.add(fn); return false; }
    };
  };

  // The notice, in place of the controls
  const notice = (name, sport) => {
    const ctl = document.getElementById('control'); if (ctl) ctl.hidden = true;
    document.title = 'Paused: ' + document.title;
    const box = document.createElement('div');
    box.setAttribute('role', 'alert');
    box.style.cssText = 'position:fixed;inset:0;z-index:10000;display:grid;place-items:center;background:#0F1012;color:#F1F2F4;font:16px/1.45 Barlow,system-ui,sans-serif';
    box.innerHTML = `
      <div style="max-width:560px;padding:28px 32px;background:#1A1C20;border:1px solid #3A3D44;border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,.5)">
        <h1 style="margin:0 0 10px;font:800 30px/1.1 'Big Shoulders Display',Impact,sans-serif;letter-spacing:.03em;text-transform:uppercase;color:#EAAF0F"></h1>
        <p style="margin:0 0 10px"></p>
        <p style="margin:0 0 18px;color:#A3A7AF"></p>
        <button style="font:700 16px Barlow,system-ui,sans-serif;padding:10px 18px;border-radius:8px;border:1px solid #EAAF0F;background:#EAAF0F;color:#03260A;cursor:pointer">Use this page instead</button>
        <p style="margin:14px 0 0;color:#A3A7AF;font-size:14px"></p>
      </div>`;
    const h = box.querySelector('h1'), btn = box.querySelector('button'), [p1, p2, st] = box.querySelectorAll('p');
    h.textContent = 'Another ' + sport + ' control page is open';
    p1.textContent = "It's in another tab or window on this computer. Only one control page can run the graphics at a time, so this one is paused. Nothing here changes what's on air.";
    p2.textContent = 'Use this page instead to run the graphics from here: the other page then pauses.';
    btn.onclick = () => {
      btn.disabled = true;
      navigator.locks.request(name, { steal: true }, () => { location.replace(withBusy(false)); return new Promise(() => {}); });
    };
    document.body.append(box);
    // Whether the other page is still open, so it's clear what the button will do
    const look = () => navigator.locks.query().then(q => {
      st.textContent = q.held.some(l => l.name === name) ? 'The other control page is still open.' : 'The other control page has closed. Use this page instead to carry on here.';
    }).catch(() => {});
    look(); setInterval(look, 1500);
  };

  window.EOTA_ONE = { claim };
})();

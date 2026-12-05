/*
  ready.js: makes a scorebug's graphics look right the first time they're called, not just the second.

  Loaded in the <head> of each scorebug (basketball, soccer, baseball), before anything draws.

  1. Fonts. Chrome downloads a font weight only when something on screen first uses it, so the first lower third
     (or pop-up, or spotlight) could draw in a stand-in font and then jump, and any text fitted to its box was
     measured in the wrong font. Every weight the graphics use is loaded here, up front, from fbca.tv (fonts/).
  2. Pictures. Photos and logos are decoded the first time they're drawn, so a graphic could slide in with a
     blank spot that fills a moment later. Every picture the page has saved on this computer is decoded here
     when the window opens, and each picture is kept in memory so it stays decoded.
  3. The output windows (#bug, #key, and the preview, which is #bug) stay blank until the fonts and saved
     pictures are ready, at most a few seconds after opening. Later, a change that brings a picture not yet
     decoded waits for it (never more than 0.8 s) so the graphic comes in whole.
  4. Offline. It registers graphics-sw.js, which keeps a copy of the pages, scripts and fonts on this computer,
     so an output that reloads while the internet is down still opens (see that file).

  The page uses it as window.EOTA_READY:
    gate(state, apply)  run apply() now, or once the fonts are in and the pictures in state are decoded
                        (in order; a picture holds things up 0.8 s at most)
    fonts               a promise, done when every font is loaded (5 s at most): draw the first time after it
    warm(value)         start decoding every picture found in value (a string, or any object or list)
    has(src)            true once that picture is decoded
    warmDbs(names)      decode every picture saved in these IndexedDB databases on this computer
*/
(() => {
  const isOut = /^#(bug|key)$/.test(location.hash);
  const later = (p, ms) => Promise.race([p, new Promise(ok => setTimeout(ok, ms))]);

  // ---- Fonts: every face the graphics use (fonts/fonts.css), loaded now rather than on first use ----
  const FACES = ['600 40px "Big Shoulders Display"', '700 40px "Big Shoulders Display"', '800 40px "Big Shoulders Display"',
                 '400 20px Barlow', '500 20px Barlow', '600 20px Barlow', '700 20px Barlow'];
  const fonts = document.fonts
    ? later(Promise.all(FACES.map(f => document.fonts.load(f, 'AZaz09:-').catch(() => {}))), 5000)
    : Promise.resolve();

  // The output keeps its background (black fill, white matte) but shows nothing until it's ready.
  if (isOut) {
    const st = document.createElement('style');
    st.textContent = 'html.eota-wait body > * { visibility: hidden !important; }';
    document.head.append(st);
    document.documentElement.classList.add('eota-wait');
  }

  // ---- Pictures: decoded once and kept, so drawing one later is instant ----
  const pics = new Map(); // src -> { img, done, ok }
  const IS_PIC = /^(data:image\/|blob:)|^https?:\/\/\S+\.(png|jpe?g|webp|gif|svg|avif)(\?\S*)?$/i;
  const one = src => {
    let p = pics.get(src);
    if (!p) {
      const img = new Image();
      p = { img, ok: false };
      img.src = src;
      p.done = (img.decode ? img.decode() : new Promise((ok, no) => { img.onload = ok; img.onerror = no; }))
        .then(() => { p.ok = true; }, () => { p.ok = true; }); // a picture that can't load mustn't hold anything up
      pics.set(src, p);
    }
    return p;
  };
  // Every picture in a value: strings that are pictures, and any found inside objects and lists.
  const find = (v, out = new Set(), depth = 0) => {
    if (typeof v === 'string') { if (v.length > 10 && IS_PIC.test(v)) out.add(v); }
    else if (v && typeof v === 'object' && depth < 10) for (const x of Array.isArray(v) ? v : Object.values(v)) find(x, out, depth + 1);
    return out;
  };
  const warm = v => [...find(v)].map(src => one(src).done);
  const has = src => !!(pics.get(src) || {}).ok;

  // Changes in order: one waiting on a picture holds back the ones after it (they'd undo it otherwise).
  // Nothing goes through before the fonts are in, so no text is ever measured in a stand-in font.
  let waiting = 1, queue = fonts.then(() => { waiting--; });
  const gate = (state, apply) => {
    const srcs = [...find(state)], cold = srcs.filter(s => !has(s));
    cold.forEach(one);
    // A change that fails to draw is logged and passed over: it must never hold up the changes after it
    const run = () => { try { apply(); } catch (e) { console.error(e); } };
    if (!cold.length && !waiting) { run(); return; }
    waiting++;
    const ready = later(Promise.all(cold.map(s => one(s).done)), 800);
    queue = queue.then(() => ready).then(() => { waiting--; run(); });
  };

  // Every picture saved in these databases. A database this computer doesn't have yet is left alone (opening it
  // here would create it empty, and the page would then find it without its stores).
  const warmDbs = async names => {
    if (!window.indexedDB) return;
    let have = null;
    try { if (indexedDB.databases) have = new Set((await indexedDB.databases()).map(d => d.name)); } catch (e) {}
    if (!have) return;
    await Promise.all(names.filter(n => have.has(n)).map(name => new Promise(ok => {
      let open; try { open = indexedDB.open(name); } catch (e) { ok(); return; }
      open.onerror = () => ok();
      open.onblocked = () => ok();
      open.onsuccess = () => {
        const db = open.result, stores = [...db.objectStoreNames];
        if (!stores.length) { db.close(); ok(); return; }
        try {
          const tx = db.transaction(stores, 'readonly'), got = [];
          stores.forEach(n => { const r = tx.objectStore(n).getAll(); r.onsuccess = () => got.push(r.result); });
          tx.oncomplete = () => { db.close(); Promise.all(warm(got)).then(ok); };
          tx.onerror = tx.onabort = () => { db.close(); ok(); };
        } catch (e) { db.close(); ok(); }
      };
    })));
  };

  // The output shows once the fonts and the pictures known so far are ready (the page names its databases and
  // warms its saved state right after this file loads, so those count too). Never more than 4 seconds.
  let dbWarm = Promise.resolve();
  const reveal = () => document.documentElement.classList.remove('eota-wait');
  if (isOut) {
    const start = Date.now();
    fonts.then(() => new Promise(ok => setTimeout(ok, 0))) // let the page start its picture warm-up first
      .then(() => later(Promise.all([dbWarm, ...[...pics.values()].map(p => p.done)]), Math.max(0, 4000 - (Date.now() - start))))
      .then(() => requestAnimationFrame(reveal));
    setTimeout(reveal, 6000); // whatever happens, never stay blank
  }

  window.EOTA_READY = {
    fonts, gate, warm, has,
    warmDbs: names => (dbWarm = warmDbs(names).catch(() => {}))
  };

  // 4. A copy on this computer (graphics-sw.js), so a window that reloads with no internet still opens
  const me = document.currentScript;
  if (me && 'serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    addEventListener('load', () => navigator.serviceWorker.register(new URL('graphics-sw.js', me.src)).catch(() => {}));
  }
})();

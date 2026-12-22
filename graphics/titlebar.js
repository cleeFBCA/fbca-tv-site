/*
  titlebar.js: the title card as a lower third, as on the baseball scorebug. Both teams on a wide bar (each half in
  its team's color, with its logo and names), the EOTA box in the middle, and a gray box under it with the date and
  venue. The logos land with a flash like lightning, which strikes again every 12 seconds while it's up. The look
  is in titlebar.css. Used by the basketball and soccer scorebugs.

    EOTA_TITLEBAR.create()            the bar's element (class "tcl"); the page puts it on its 1920 x 1080 stage
    EOTA_TITLEBAR.fill(node, d)       d: { L: team, R: team, when, venue, sub }: sub, the subtitle, in a tab on top
                                      team: { bg, fg, logo, abbr, small, big, rec, rank }: small is the line above the big
                                      name (a full school name, say), rec the line under it, rank a ranking ("5") shown
                                      small and raised before the big name (none: just the name)
    EOTA_TITLEBAR.set(node, on, at)   bring it in or take it out (each only once: calling it again changes nothing).
                                      at: when it was shown (saved in the page's state), so the fill and key windows
                                      strike the lightning at the same moment
*/
(() => {
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const html = `
    <div class="ven"></div>
    <div class="stab"><div class="stx"><span></span></div></div>
    <div class="bgL"><i class="wm"></i></div><div class="bgR"><i class="wm"></i></div><div class="lines"><i class="edge"></i><i class="topl"></i></div>
    <div class="gw"><i class="glow"></i></div>
    <div class="fx"><i class="wash"></i><i class="burst L"></i><i class="burst R"></i></div>
    <div class="tx L"></div><div class="tx R"></div>
    <div class="shn"></div>
    <div class="mid"><i class="logo"></i></div>
    <div class="crest lg L"></div><div class="crest lg R"></div>
    <div class="tcd"><div class="tcd-in"><span class="pill"></span><i class="sep s2"></i><span class="vn"></span></div></div>`;
  const create = () => { const n = el('div', 'tcl'); n.dataset.st = 0; n.innerHTML = html; return n; };

  // A line too long for its space: narrower first (to 70%), then smaller as well. box: the space it takes narrows with
  // it (a negative right margin; the node is squeezed from its left edge), so a box sized to it (the venue's) fits it
  const fit = (node, max, box) => {
    node.style.transform = ''; node.style.fontSize = ''; if (box) node.style.marginRight = '';
    const w = node.scrollWidth; if (!w || w <= max) return;
    let k = max / w;
    if (k < .7) { node.style.fontSize = parseFloat(getComputedStyle(node).fontSize) * k / .7 + 'px'; k = .7; }
    node.style.transform = `scaleX(${k})`;
    if (box) node.style.marginRight = -node.offsetWidth * (1 - k) + 'px';
  };
  // The subtitle: narrowed to fit, and its tab narrows with it (a plain squeeze would leave the tab at the full width)
  const squeeze = (sp, max) => { sp.style.transform = sp.style.marginLeft = sp.style.marginRight = ''; const w = sp.offsetWidth; if (!w || w <= max) return; const m = (w - max) / 2; sp.style.transform = `scaleX(${max / w})`; sp.style.marginLeft = -m + 'px'; sp.style.marginRight = `calc(-.3em - ${m}px)`; };
  const initials = name => String(name || '').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 4).toUpperCase();

  const fill = (node, d) => {
    const q = sel => node.querySelector(sel);
    const sides = [['L', d.L || {}], ['R', d.R || {}]];
    for (const [k, t] of sides) {
      for (const n of [q('.bg' + k), q('.tx.' + k), q('.lg.' + k)]) { n.style.setProperty('--c', t.bg || '#333333'); n.style.setProperty('--f', t.fg || '#ffffff'); }
      // (quoted for CSS: a quote or backslash in the address mustn't end the url() early)
      q('.bg' + k + ' .wm').style.setProperty('--wm', t.logo ? `url("${String(t.logo).replace(/[\\"]/g, '\\$&').replace(/[\n\r\f]/g, '')}")` : 'none');
      const lg = q('.lg.' + k);
      lg.replaceChildren(t.logo ? Object.assign(new Image(), { src: t.logo, alt: '' }) : el('span', 'ini', t.abbr || initials(t.big)));
      const s1 = el('span', 's1', t.small || ''), s2 = el('span', 's2'), s3 = el('span', 's3', t.rec || '');
      const rank = String(t.rank || '').replace(/\D/g, '').replace(/^0+/, '').slice(0, 3);
      s2.replaceChildren(...(rank ? [el('span', 'rk', rank)] : []), t.big || '');
      q('.tx.' + k).replaceChildren(s1, s2, s3);
    }
    q('.pill').textContent = d.when || ''; q('.vn').textContent = d.venue || '';
    const sub = String(d.sub || '').trim(); q('.stab span').textContent = sub; q('.stab').classList.toggle('has', !!sub);
    q('.sep.s2').classList.toggle('off', !(d.when && d.venue));
    q('.tcd').hidden = !(d.when || d.venue); // nothing to say: no box
    // Keep each school's lines inside the gold dividers, and the venue in its box
    const fits = () => { node.querySelectorAll('.tx .s1, .tx .s2').forEach(n => fit(n, 410)); fit(q('.vn'), 620, true); squeeze(q('.stab span'), 760); };
    requestAnimationFrame(fits); if (document.fonts) document.fonts.ready.then(fits);
  };

  // In: the halves open and EOTA's box pops (1), then the logos, names and the box under it (2). Out: the reverse.
  const set = (node, on, shownAt) => {
    // by which way it's going, not how far it has got: an Out a moment after an In (before the In's first step) still
    // cancels the In's steps, so the card doesn't come up anyway
    if (on ? node.dataset.dir === 'in' : node.dataset.dir !== 'in') return;
    (node._t || []).forEach(clearTimeout); node._t = []; clearTimeout(node._zt); node._zap = 0;
    const at = (ms, fn) => node._t.push(setTimeout(fn, ms));
    if (on) { node.dataset.dir = 'in'; node._at = shownAt || Date.now(); at(20, () => node.dataset.st = 1); at(250, () => { node.dataset.st = 2; zap(node); }); }
    else { node.dataset.dir = 'out'; node.dataset.st = 1; at(170, () => node.dataset.st = 0); }
  };
  // While it's up, the lightning strikes again every 12 seconds, counted from when it was shown. Each window times the
  // next strike to that exact moment (not a regular check, which could leave the fill and key apart by a frame or more).
  const zap = node => {
    clearTimeout(node._zt);
    if (node.dataset.st !== '2' || node.dataset.dir === 'out') return; // set() starts it again next time
    const k = Math.floor((Date.now() - node._at - 1500) / 12000);
    if (k >= 1 && k !== node._zap) {
      node._zap = k;
      node.getAnimations({ subtree: true }).filter(a => ['tclLand', 'tclBurst', 'tclWash'].includes(a.animationName)).forEach(a => { a.currentTime = 0; a.play(); });
    }
    const next = node._at + 1500 + 12000 * (k + 1) - Date.now() + 2;
    node._zt = setTimeout(() => zap(node), Math.max(20, Math.min(next, 1000)));
  };
  window.EOTA_TITLEBAR = { create, fill, set };
})();

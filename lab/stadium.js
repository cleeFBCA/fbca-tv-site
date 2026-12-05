/*
  Stadium: the starting defense on a ballpark seen from the press box. Shared by the lab and the baseball scorebug.

  The field is laid out in feet, to a real high school field, and seen through a camera 140 ft behind home plate,
  120 ft up, tilted down 18 degrees:
    bases 90 ft apart; pitcher's rubber 60.5 ft; mound 18 ft across; infield arc 95 ft from the rubber;
    base paths 6 ft wide (3 ft each side of the line, so the clay edge runs alongside the chalk); dirt circles
    13 ft around home and each base; batter's boxes 4 x 6 ft, 6 in off the plate; foul lines start at the front of
    the boxes; catcher's box behind; on-deck circles in foul ground; 320 ft down the lines, 380 to center.

  window.EOTA_STADIUM.build(d, h) returns the graphic's root element (class "sd").
    d: { team: { name, full, abbr, bg, fg, logo }, kicker, title, foot,
         players: [{ pos, num, name, photo }] }   photo: an image address, or '' for the team logo
    h: helpers from the page: { el, crest(team) -> element, logo() -> element }
  The page sets data-st on the root (1 title, 2 ballpark lights up, 3 players in) and data-dir="out" to take it off,
  with the CSS in stadium.css.
*/
(() => {
  const W = 1600, H = 888;
  // ---- Camera ----
  const CAM = { d: 140, h: 120, a: 18 * Math.PI / 180, F: 1191 };
  const ca = Math.cos(CAM.a), sa = Math.sin(CAM.a);
  const HOME_Y = 800; // where home plate lands on screen
  const raw = (x, y, z = 0) => { const cz = (y + CAM.d) * ca + (CAM.h - z) * sa, cy = (y + CAM.d) * sa + (z - CAM.h) * ca; return [CAM.F * x / cz, -CAM.F * cy / cz, cz]; };
  const OFF = HOME_Y - raw(0, 0)[1];
  const P = (x, y, z = 0) => { const r = raw(x, y, z); return [W / 2 + r[0], r[1] + OFF]; };
  const depth = (x, y) => raw(x, y)[2];
  const D = Math.PI / 180, R2 = Math.SQRT2;

  // ---- Field geometry (feet; x to the right as seen from home, y toward center field) ----
  const B1 = [63.64, 63.64], B2 = [0, 127.28], B3 = [-63.64, 63.64], RUB = [0, 60.5];
  // The fence: 320 at the poles, 380 to center, rounded between (angle from the center field line)
  const fenceR = phi => 380 - 60 * Math.pow(Math.abs(phi) / 45, 1.6);
  const fencePt = (phi, extra = 0) => { const r = fenceR(phi) + extra, t = (90 - phi) * D; return [r * Math.cos(t), r * Math.sin(t)]; };
  const fence = (extra = 0, n = 60) => Array.from({ length: n + 1 }, (_, i) => fencePt(45 - 90 * i / n, extra)); // right field pole to left field pole
  const circle = (c, r, n = 36) => Array.from({ length: n }, (_, i) => [c[0] + r * Math.cos(i / n * 2 * Math.PI), c[1] + r * Math.sin(i / n * 2 * Math.PI)]);
  // Infield skin: the 95 ft arc around the rubber, out to the outer edges of the base paths (3 ft into foul ground
  // on each side), which meet behind home at (0, -4.24)
  const skinPoly = () => {
    const at = t => [RUB[0] + 95 * Math.cos(t * D), RUB[1] + 95 * Math.sin(t * D)];
    // how far a point is outside a base line, in feet (1: the first base line, -1: the third base line)
    const out = (p, sgn) => (sgn * p[0] - p[1]) / R2;
    const find = (sgn, lo, hi) => { for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2, v = out(at(m), sgn) - 3; if (v > 0) lo = m; else hi = m; } return (lo + hi) / 2; };
    const tR = find(1, 0, 90), tL = find(-1, 180, 90);
    const arc = Array.from({ length: 49 }, (_, i) => at(tL + (tR - tL) * i / 48));
    return [[0, -3 * R2], ...arc];
  };
  // The infield grass: the square inside the base paths (3 ft in from each line)
  const inGrass = () => { const k = 3 * R2, e = B2[1] - k; return [[0, k], [(e - k) / 2, (e + k) / 2], [0, e], [-(e - k) / 2, (e + k) / 2]]; };
  // Players stand here (feet)
  const SPOT = { P: [0, 58], C: [-19, -7], '1B': [74, 84], '2B': [46, 142], SS: [-46, 142], '3B': [-72, 84], LF: [-152, 252], CF: [0, 300], RF: [152, 252] };
  // Light towers: beyond the fence in the gaps (feet), 70 ft tall, placed so their lamps show either side of the title
  const TOWERS = [[-260, 320], [-200, 400], [200, 400], [260, 320]], TOWER_H = 70;

  const NS = 'http://www.w3.org/2000/svg';
  const S = (tag, a = {}) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); return e; };
  const pts = (list, z = 0) => list.map(([x, y]) => P(x, y, z));
  const dPoly = list => 'M' + list.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L') + 'Z';
  const dLine = list => 'M' + list.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L');
  const quad = (a, b, c, d) => dPoly(pts([a, b, c, d]));

  const build = (d, h) => {
    const { el } = h, t = d.team;
    const root = el('div', 'sd');
    root.style.setProperty('--c', t.bg); root.style.setProperty('--f', t.fg);
    const win = el('div', 'win'), cam = el('div', 'cam');
    const svg = S('svg', { class: 'park', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });
    const defs = S('defs');
    const uid = 'sd' + Math.random().toString(36).slice(2, 7); // ids unique to this copy
    defs.innerHTML = `
      <linearGradient id="${uid}sky" x2="0" y2="1"><stop offset="0" stop-color="#03050b"/><stop offset=".55" stop-color="#0b1426"/><stop offset="1" stop-color="#1a2638"/></linearGradient>
      <linearGradient id="${uid}stand" x2="0" y2="1"><stop offset="0" stop-color="#0b0f17"/><stop offset="1" stop-color="#151b26"/></linearGradient>
      <linearGradient id="${uid}wall" x2="0" y2="1"><stop offset="0" stop-color="#17432a"/><stop offset="1" stop-color="#0b2617"/></linearGradient>
      <linearGradient id="${uid}beam" x2="0" y2="1"><stop offset="0" stop-color="#fff6d8" stop-opacity=".34"/><stop offset="1" stop-color="#fff6d8" stop-opacity="0"/></linearGradient>
      <linearGradient id="${uid}streak"><stop offset="0" stop-color="#fff8dc" stop-opacity="0"/><stop offset=".5" stop-color="#fff8dc" stop-opacity=".7"/><stop offset="1" stop-color="#fff8dc" stop-opacity="0"/></linearGradient>
      <radialGradient id="${uid}lamp" cy=".6"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#fff4cf"/><stop offset="1" stop-color="#ffd98a"/></radialGradient>
      <radialGradient id="${uid}pool"><stop offset="0" stop-color="#fffbe6" stop-opacity=".22"/><stop offset="1" stop-color="#fffbe6" stop-opacity="0"/></radialGradient>
      <radialGradient id="${uid}glow"><stop offset="0" stop-color="#fffdf2" stop-opacity="1"/><stop offset=".16" stop-color="#fff3c4" stop-opacity=".6"/><stop offset=".45" stop-color="#ffe9a0" stop-opacity=".14"/><stop offset="1" stop-color="#ffe9a0" stop-opacity="0"/></radialGradient>
      <filter id="${uid}clay" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="4" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 .32  0 0 0 0 .18  0 0 0 0 .08  0 0 0 .5 0" result="c"/><feComposite in="c" in2="SourceGraphic" operator="in" result="t"/><feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="t"/></feMerge></filter>
      <filter id="${uid}grass" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency=".6 2.4" numOctaves="2" seed="9" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 .1  0 0 0 0 0  0 0 0 .35 0" result="c"/><feComposite in="c" in2="SourceGraphic" operator="in" result="t"/><feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="t"/></feMerge></filter>
      <clipPath id="${uid}fair"><path d="${dPoly(pts([[0, 0], ...fence(-15)]))}"/></clipPath>
      <clipPath id="${uid}ground"><path d="${dPoly(groundPoly())}"/></clipPath>`;
    svg.append(defs);

    // ---- Sky, stands, towers (behind the wall) ----
    const back = S('g', { class: 'back' });
    back.append(S('rect', { x: 0, y: 0, width: W, height: H, fill: `url(#${uid}sky)` }));
    // the stands: a band above the wall, tallest behind home's sight line, with specks of crowd
    const standTop = fence(0, 60).map(([x, y]) => P(x * 1.08, y * 1.08, 34 + 10 * Math.cos(Math.atan2(x, y) * 2)));
    const standBase = fence(0, 60).map(([x, y]) => P(x, y, 8)).reverse();
    back.append(S('path', { d: dPoly([[0, standTop[0][1] + 40], ...standTop, [W, standTop[standTop.length - 1][1] + 40], [W, H], [0, H]]), fill: `url(#${uid}stand)` }));
    const crowd = S('g', { class: 'crowd' });
    for (let i = 0; i < 260; i++) {
      const phi = -48 + 96 * ((i * 0.618) % 1), k = (i * 0.37) % 1, [x, y] = fencePt(phi, 8 + 34 * k), [sx, sy] = P(x, y, 10 + 24 * k);
      crowd.append(S('circle', { cx: sx.toFixed(1), cy: sy.toFixed(1), r: (1.1 + (i % 3) * .5).toFixed(1), fill: ['#3b4456', '#4c566b', '#2c3342', '#6b5a3c'][i % 4] }));
    }
    back.append(crowd);
    // light towers: a lattice pole up to a bank of lamps
    const towers = S('g', { class: 'towers' }), glows = S('g', { class: 'glows' }), beams = S('g', { class: 'beams' });
    TOWERS.forEach(([x, y], i) => {
      const base = P(x, y, 0), top = P(x, y, TOWER_H), cz = depth(x, y), k = 1191 / cz;
      const w = 34 * k, hgt = 22 * k;
      const pole = S('g', { class: 'tw' });
      // a lattice mast: two rails narrowing to the top, braced with a zigzag
      const yTop = top[1] + hgt / 2 + 4 * k, wb = 4 * k, wt = 1.6 * k, segs = 9;
      const rail = (sx, t) => [base[0] + (top[0] - base[0]) * t + sx * (wb + (wt - wb) * t), base[1] + (yTop - base[1]) * t];
      const [bl, tl, br, tr] = [rail(-1, 0), rail(-1, 1), rail(1, 0), rail(1, 1)];
      let zz = '';
      for (let j = 0; j <= segs; j++) { const q = rail(j % 2 ? 1 : -1, j / segs); zz += (j ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1); }
      pole.append(S('path', { class: 'mast', d: `M${bl[0]} ${bl[1]}L${tl[0]} ${tl[1]}M${br[0]} ${br[1]}L${tr[0]} ${tr[1]}${zz}` }));
      // the bank: a steel frame with a catwalk under it, holding rows of round lamps, each in its own hood
      const bank = S('g', { class: 'bank', style: `--d:${i * 120}ms` });
      const fx = top[0] - w / 2, fy = top[1] - hgt / 2, cols = 6, rows = 4, cw = w / cols, rh = hgt / rows, lr = Math.min(cw, rh) * .42;
      bank.append(S('rect', { class: 'frame', x: (fx - 2).toFixed(1), y: (fy - 2).toFixed(1), width: (w + 4).toFixed(1), height: (hgt + 4).toFixed(1), rx: 1.5 }));
      bank.append(S('path', { class: 'walk', d: `M${(fx - 4).toFixed(1)} ${(fy + hgt + 4 * k * .4 + 2).toFixed(1)}h${(w + 8).toFixed(1)}` }));
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const cx = fx + (c + .5) * cw, cy = fy + (r + .5) * rh;
        bank.append(S('circle', { class: 'lamp', cx: cx.toFixed(1), cy: cy.toFixed(1), r: lr.toFixed(2) }));
        bank.append(S('circle', { class: 'hot', cx: cx.toFixed(1), cy: (cy + lr * .12).toFixed(1), r: (lr * .82).toFixed(2), fill: `url(#${uid}lamp)` }));
        bank.append(S('path', { class: 'hood', d: `M${(cx - lr * 1.05).toFixed(1)} ${(cy - lr * .25).toFixed(1)}A${(lr * 1.05).toFixed(2)} ${(lr * 1.05).toFixed(2)} 0 0 1 ${(cx + lr * 1.05).toFixed(1)} ${(cy - lr * .25).toFixed(1)}` }));
      }
      pole.append(bank); towers.append(pole);
      // glare around the bank, and a streak across it
      const gl = S('g', { class: 'gl', style: `--d:${i * 120}ms` });
      gl.append(S('circle', { cx: top[0], cy: top[1], r: 95 * Math.min(1.3, k * 1.6), fill: `url(#${uid}glow)` }));
      gl.append(S('rect', { class: 'streak', x: top[0] - 150, y: top[1] - 1, width: 300, height: 2, rx: 1, fill: `url(#${uid}streak)` }));
      glows.append(gl);
      // a beam down onto the field, and the pool of light it makes
      const aim = [x * .35, y * .45], ac = P(...aim), spread = 150;
      const beam = S('path', { class: 'beam', style: `--d:${i * 120}ms`, d: `M${top[0] - w / 2} ${top[1]}L${top[0] + w / 2} ${top[1]}L${ac[0] + spread} ${ac[1]}L${ac[0] - spread} ${ac[1]}Z`, fill: `url(#${uid}beam)` });
      beams.append(beam);
    });
    svg.append(back);

    // ---- The ground: foul ground and fair grass, mown in a checkerboard ----
    const field = S('g', { class: 'field' });
    field.append(S('path', { class: 'g0', d: dPoly(groundPoly()), filter: `url(#${uid}grass)` }));
    const mow = S('g', { 'clip-path': `url(#${uid}fair)`, class: 'mow' });
    // 15 ft stripes parallel to each foul line; where they cross, the grass is checked
    for (const dir of [1, -1]) {
      const u = [dir / R2, 1 / R2], n = [1 / R2, -dir / R2], st = 15;
      // a point on the edge line c (feet from home, across the stripes), at y = Y
      const at = (c, Y) => { const t = (Y - n[1] * c) / u[1]; return [n[0] * c + u[0] * t, Y]; };
      for (let k = -32; k < 32; k += 2) mow.append(S('path', { class: 'm', d: quad(at(k * st, -2), at((k + 1) * st, -2), at((k + 1) * st, 400), at(k * st, 400)) }));
    }
    field.append(mow);
    // warning track inside the fence, and the base of the wall
    field.append(S('path', { class: 'track', d: dPoly([...pts(fence(0)), ...pts(fence(-15)).reverse()]) }));
    // the infield: skin, then the grass square, then the dirt circles and the mound
    field.append(S('path', { class: 'clay', d: dPoly(pts(skinPoly())), filter: `url(#${uid}clay)` }));
    field.append(S('path', { class: 'ig', d: dPoly(pts(inGrass())), filter: `url(#${uid}grass)` }));
    for (const c of [B1, B2, B3]) field.append(S('path', { class: 'clay', d: dPoly(pts(circle(c, 13))) }));
    field.append(S('path', { class: 'clay', d: dPoly(pts(circle([0, .7], 13))) }));
    field.append(S('path', { class: 'mound', d: dPoly(pts(circle([0, 59], 9))) }));
    // on-deck circles, in foul ground toward each dugout
    for (const sx of [-1, 1]) field.append(S('path', { class: 'deck', d: dPoly(pts(circle([sx * 34, -16], 2.6, 24))) }));
    // light pools on the grass
    TOWERS.forEach(([x, y]) => { const c = P(x * .35, y * .45), w = 360; field.append(S('ellipse', { class: 'pool', cx: c[0], cy: c[1], rx: w, ry: w * .38, fill: `url(#${uid}pool)` })); });
    svg.append(field);

    // ---- The wall and the poles ----
    const wall = S('g', { class: 'wall' });
    const f0 = pts(fence(0)), f8 = pts(fence(0), 8);
    wall.append(S('path', { d: dPoly([...f0, ...f8.slice().reverse()]), fill: `url(#${uid}wall)` }));
    wall.append(S('path', { class: 'cap', d: dLine(f8) }));
    // distance markers
    for (const [phi, txt] of [[41, '320'], [-41, '320'], [0, '380'], [22, '355'], [-22, '355']]) {
      const [x, y] = fencePt(phi), p = P(x, y, 4), k = 1191 / depth(x, y);
      const tx = S('text', { x: p[0].toFixed(1), y: (p[1] + 5 * k).toFixed(1), 'font-size': (11 * k).toFixed(1), class: 'dist' }); tx.textContent = txt; wall.append(tx);
    }
    // the wall carries on past each pole into foul ground
    for (const sx of [-1, 1]) {
      const pl = fencePt(sx * 45), far = [pl[0] + Math.sign(pl[0]) * 220 / R2, pl[1] - 220 / R2];
      const seg = [pl, far], lo = pts(seg), hi = pts(seg, 8);
      wall.append(S('path', { d: dPoly([...lo, ...hi.slice().reverse()]), fill: `url(#${uid}wall)` }), S('path', { class: 'cap', d: dLine(hi) }));
    }
    for (const sx of [-1, 1]) { const [x, y] = fencePt(sx * 45); const a = P(x, y, 0), b = P(x, y, 46); wall.append(S('path', { class: 'pole', d: `M${a[0]} ${a[1]}L${b[0]} ${b[1]}` })); }
    svg.append(wall);

    // ---- Chalk, bases, plate, rubber ----
    const lines = S('svg', { class: 'lines', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });
    const chalk = S('g', { class: 'chalk' });
    const BOX = { in: 1.208, out: 5.208, back: -2.292, front: 3.708 };
    // foul lines: from the front of each batter's box out to the pole
    for (const sx of [-1, 1]) {
      const pole = fencePt(sx * 45);
      chalk.append(S('path', { class: 'ln', d: dLine(pts([[sx * BOX.front, BOX.front], pole])) }));
      chalk.append(S('path', { class: 'ln bx', d: dPoly(pts([[sx * BOX.in, BOX.back], [sx * BOX.out, BOX.back], [sx * BOX.out, BOX.front], [sx * BOX.in, BOX.front]])) }));
      // the catcher's box: from the back of the batter's boxes, 8 ft back, 43 in wide
      chalk.append(S('path', { class: 'ln bx', d: dLine(pts([[sx * 1.79, BOX.back], [sx * 1.79, BOX.back - 8]])) }));
    }
    chalk.append(S('path', { class: 'ln bx', d: dLine(pts([[-1.79, BOX.back - 8], [1.79, BOX.back - 8]])) }));
    lines.append(chalk);
    const bases = S('g', { class: 'bases' });
    const sq = (c, r = .625) => dPoly(pts([[c[0], c[1] - r * R2], [c[0] + r * R2, c[1]], [c[0], c[1] + r * R2], [c[0] - r * R2, c[1]]]));
    bases.append(S('path', { d: sq([B1[0] - .625 * R2, B1[1]]) }), S('path', { d: sq(B2) }), S('path', { d: sq([B3[0] + .625 * R2, B3[1]]) }));
    bases.append(S('path', { d: dPoly(pts([[0, 0], [.708, .708], [.708, 1.417], [-.708, 1.417], [-.708, .708]])) }));
    bases.append(S('path', { d: dPoly(pts([[-1, 60.5], [1, 60.5], [1, 61], [-1, 61]])) }));
    lines.append(bases);
    // The lights go in their own layer, above the night that lifts off the field when they come on
    const lit = S('svg', { class: 'lit', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });
    lit.append(towers, beams, glows);
    const fw = el('div', 'fieldwrap'); fw.append(svg, lines, el('div', 'night'), lit);
    // ---- The players: cards standing on their spots, far ones behind near ones ----
    const order = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'];
    const homeCz = depth(0, 0);
    const pls = (d.players || []).map(p => {
      const i = Math.max(0, order.indexOf(p.pos)), n = el('div', 'pl' + (p.pos === 'DH' ? ' dh' : ''));
      let x, y, s;
      if (p.pos === 'DH' || !SPOT[p.pos]) { x = 150; y = 830; s = .95; }
      else { [x, y] = P(...SPOT[p.pos]); s = Math.max(.62, Math.min(.9, .25 + .8 * homeCz / depth(...SPOT[p.pos]))); }
      n.style.left = x.toFixed(1) + 'px'; n.style.top = y.toFixed(1) + 'px'; n.style.setProperty('--s', s.toFixed(3)); n.style.setProperty('--i', i); n.style.zIndex = Math.round(y);
      const card = el('div', 'card'), ph = el('div', 'ph'), nm = el('div', 'nm');
      if (p.photo) ph.append(Object.assign(el('img', 'pic'), { src: p.photo, alt: '' })); else ph.append(h.crest(t));
      ph.append(el('div', 'pos', p.pos));
      const line = el('span', 'fit'); if (p.num) line.append(el('i', null, '#' + p.num), ' '); line.append(p.name); nm.append(line);
      requestAnimationFrame(() => { const wdt = line.scrollWidth; if (wdt > 132) line.style.transform = `scaleX(${Math.max(.62, 132 / wdt)})`; });
      card.append(ph, nm);
      n.append(el('div', 'gshadow'), el('div', 'ring'), card);
      return n;
    });
    fw.append(...pls);
    cam.append(fw, el('div', 'vig'));
    win.append(cam);
    // ---- Title slab and footer ----
    const hd = el('div', 'hd'), tt = el('div', 't');
    tt.append(el('span', 'k', d.kicker || ''), el('span', 'b', d.title || 'Starting Defense'));
    const logo = h.logo();
    hd.append(h.crest(t), tt, logo);
    requestAnimationFrame(() => { const b = tt.lastChild, wdt = b.scrollWidth; if (wdt > 480) b.style.transform = `scaleX(${Math.max(.6, 480 / wdt)})`; });
    root.append(win, hd, el('div', 'ft', d.foot || ''));
    return root;
  };
  // The edge of the playing field in feet: behind home, foul ground out past the edges of the picture, then the
  // wall from each foul pole out to the side, and the fence between the poles
  function groundFt() {
    const R = fencePt(45), L = fencePt(-45), off = 220 / R2; // fencePt(45) is the right field pole
    const backstop = Array.from({ length: 13 }, (_, i) => { const t = (215 + 110 * i / 12) * D; return [70 * Math.cos(t), 70 * Math.sin(t)]; });
    return [...backstop, [R[0] + off, R[1] - off], ...fence(0), [L[0] - off, L[1] - off]];
  }
  // Everything the camera sees of the ground: fair territory to the fence, foul ground out to the side walls, and
  // the backstop behind home
  function groundPoly() {
    return pts(groundFt());
  }
  window.EOTA_STADIUM = { build, P, W, H };
})();

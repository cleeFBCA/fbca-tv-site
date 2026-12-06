/*
  defense.js: the designs for baseball's On the field graphic (the starting defense), shared by the baseball
  scorebug (graphics/baseball-scorebug.html) and the lab (lab/defense-designs.html). The look is in defense.css.

    EOTA_DEFENSE.DESIGNS   [{ id, name, inAt, holdAt, prime }]: the steps in ([ms, data-st]), when the hold starts, and
                           (Stadium) how long to give it with data-prime set, to draw it before it starts moving
    EOTA_DEFENSE.build(id, d, h)  the graphic's root element (class "dz dz-<id>"), for the 1920 x 1080 stage
      d: { team: { name, full, abbr, bg, fg, logo }, kicker, title, foot, players: [{ pos, num, name, photo }] }
         photo: an image address, or '' for the team logo
      h: { crest(team) -> element (the team logo, or its letters), logo(cls) -> element (EOTA's mark) }
  The page sets data-st on the root (1, 2, 3 going in), then data-dir="out" with data-st 2 and then 0 to take it
  off. A root with hold(on, t0) does something while it holds (the Scorebook's spotlight): call hold(true, t0) at
  holdAt after it went in (t0: when the hold started, the same in every window) and hold(false) as it goes out.

  Designs:
    sd  Stadium: the field in perspective from the press box, drawn to scale (in feet) through a camera; the light
        towers come on, the night lifts, and each player stands on their spot as a card
    co  Callouts: a glowing diagram of the field, the players called out on both sides like a telestrator
    cf  Cards: big player cards in formation under stadium light rays
    sb  Scorebook: the nine in scorebook order with the same numbers on the diamond; a spotlight walks them
*/
(() => {
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const svgEl = (tag, attrs) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const polyD = pts => 'M' + pts.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L') + ' Z';
  const lineD = pts => 'M' + pts.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L');
  // The page's helpers, for the build under way (build sets them)
  let H = null;
  const crest = t => H.crest(t);
  const eota = cls => H.logo(cls);
  const paint = (node, t) => { node.style.setProperty('--c', t.bg); node.style.setProperty('--f', t.fg); return node; };
  const photoOr = (p, t) => p.photo ? Object.assign(el('img', 'pic'), { src: p.photo, alt: '' }) : crest(t);
  // Squeezes a line too long for its space
  const squeeze = (node, max) => requestAnimationFrame(() => { const w = node.scrollWidth; if (w > max) node.style.transform = `scaleX(${Math.max(.62, max / w)})`; });
  const nameLine = p => { const s = el('span', 'fit'); if (p.num) s.append(el('i', null, '#' + p.num)); s.append(p.num ? ' ' + p.name : p.name); return s; };

  // Scorebook order, and the numbers on the Scorebook design
  const ORDER = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'];
  const BOOK = { P: 1, C: 2, '1B': 3, '2B': 4, '3B': 5, SS: 6, LF: 7, CF: 8, RF: 9, DH: 'DH' };
  // Where each position stands, on a flat field drawn 1500 x 654 with home plate at (750, 640)
  const AT = { CF: [750, 105], LF: [499, 168], RF: [1001, 168], SS: [642, 318], '2B': [858, 318], '3B': [575, 440], '1B': [925, 440], P: [750, 484], C: [750, 664] };
  const HOME = [750, 640];
  const arc = (r, a0, a1, n = 40) => { const pts = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([HOME[0] + r * Math.cos(a), HOME[1] - r * Math.sin(a)]); } return pts; };
  const D = Math.PI / 180;
  const FENCE = 600, INF = 330;
  const BASES = { home: [750, 640], first: [906, 484], second: [750, 328], third: [594, 484] };

  // The grain on the grass and the clay: a small tile of fine noise, made once and repeated (a live noise filter
  // across the whole field took a long first draw, a hitch just as the graphic opened)
  const grainTiles = {};
  const grainTile = kind => {
    if (grainTiles[kind]) return grainTiles[kind];
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d'), im = g.createImageData(256, 256), px = im.data;
    const [r, gr, b, a] = kind === 'clay' ? [82, 46, 20, .5] : [0, 26, 0, .35];
    let seed = kind === 'clay' ? 4 : 9; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < px.length; i += 4) {
      // grass grain runs in short streaks across (as mown blades catch the light); clay is even speckle
      const prev = i % 1024 ? px[i - 1] / 255 / a : rnd(), n = kind === 'clay' ? rnd() : rnd() * .6 + prev * .4;
      px[i] = r; px[i + 1] = gr; px[i + 2] = b; px[i + 3] = Math.round(Math.min(1, n) * a * 255);
    }
    g.putImageData(im, 0, 0);
    return (grainTiles[kind] = c.toDataURL('image/png'));
  };

  // ================= 1. STADIUM =================
  /*
    The field is laid out in feet, to a real high school field, and seen through a camera 140 ft behind home plate,
    120 ft up, tilted down 18 degrees:
      bases 90 ft apart; pitcher's rubber 60.5 ft; mound 18 ft across; infield arc 95 ft from the rubber;
      base paths 6 ft wide (3 ft each side of the line, so the clay edge runs alongside the chalk); dirt circles
      13 ft around home and each base; batter's boxes 4 x 6 ft, 6 in off the plate; foul lines start at the front of
      the boxes; catcher's box behind; on-deck circles in foul ground; 320 ft down the lines, 380 to center.
  */
  const buildStadium = (() => {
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
      const root = el('div', 'dz dz-sd');
      root.style.setProperty('--c', t.bg); root.style.setProperty('--f', t.fg);
      const win = el('div', 'win'), cam = el('div', 'cam');
      const svg = S('svg', { class: 'park', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });
      const defs = S('defs');
      const uid = 'dzsd' + Math.random().toString(36).slice(2, 7); // ids unique to this copy
      defs.innerHTML = `
        <linearGradient id="${uid}sky" x2="0" y2="1"><stop offset="0" stop-color="#03050b"/><stop offset=".55" stop-color="#0b1426"/><stop offset="1" stop-color="#1a2638"/></linearGradient>
        <linearGradient id="${uid}stand" x2="0" y2="1"><stop offset="0" stop-color="#0b0f17"/><stop offset="1" stop-color="#151b26"/></linearGradient>
        <linearGradient id="${uid}wall" x2="0" y2="1"><stop offset="0" stop-color="#17432a"/><stop offset="1" stop-color="#0b2617"/></linearGradient>
        <linearGradient id="${uid}beam" x2="0" y2="1"><stop offset="0" stop-color="#fff6d8" stop-opacity=".34"/><stop offset="1" stop-color="#fff6d8" stop-opacity="0"/></linearGradient>
        <linearGradient id="${uid}streak"><stop offset="0" stop-color="#fff8dc" stop-opacity="0"/><stop offset=".5" stop-color="#fff8dc" stop-opacity=".7"/><stop offset="1" stop-color="#fff8dc" stop-opacity="0"/></linearGradient>
        <radialGradient id="${uid}lamp" cy=".6"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#fff4cf"/><stop offset="1" stop-color="#ffd98a"/></radialGradient>
        <radialGradient id="${uid}pool"><stop offset="0" stop-color="#fffbe6" stop-opacity=".22"/><stop offset="1" stop-color="#fffbe6" stop-opacity="0"/></radialGradient>
        <radialGradient id="${uid}glow"><stop offset="0" stop-color="#fffdf2" stop-opacity="1"/><stop offset=".16" stop-color="#fff3c4" stop-opacity=".6"/><stop offset=".45" stop-color="#ffe9a0" stop-opacity=".14"/><stop offset="1" stop-color="#ffe9a0" stop-opacity="0"/></radialGradient>
        <pattern id="${uid}gn" patternUnits="userSpaceOnUse" width="256" height="256"><image href="${grainTile('grass')}" width="256" height="256"/></pattern>
        <pattern id="${uid}cn" patternUnits="userSpaceOnUse" width="256" height="256"><image href="${grainTile('clay')}" width="256" height="256"/></pattern>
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
      const towers = S('g', { class: 'towers' }), glows = el('div', 'glows'), beams = [];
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
        // (plain elements, not SVG, so their flicker and breathing are faded by the graphics card, with no redrawing)
        const gl = el('div', 'gl'), gr = 95 * Math.min(1.3, k * 1.6);
        gl.style.cssText = `--d:${i * 120}ms; left:${top[0].toFixed(1)}px; top:${top[1].toFixed(1)}px; --r:${gr.toFixed(1)}px`;
        gl.append(el('div', 'halo'), el('div', 'streak'));
        glows.append(gl);
        // a beam down onto the field, and the pool of light it makes
        const aim = [x * .35, y * .45], ac = P(...aim), spread = 150;
        const beam = S('path', { class: 'beam', style: `--d:${i * 120}ms`, d: `M${top[0] - w / 2} ${top[1]}L${top[0] + w / 2} ${top[1]}L${ac[0] + spread} ${ac[1]}L${ac[0] - spread} ${ac[1]}Z`, fill: `url(#${uid}beam)` });
        // each beam is its own small picture, so it fades on its own layer without redrawing the towers
        const bsv = S('svg', { class: 'beam', style: beam.getAttribute('style'), viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' });
        beam.removeAttribute('class'); beam.removeAttribute('style'); bsv.append(S('defs'), beam);
        bsv.firstChild.innerHTML = `<linearGradient id="${uid}beam${i}" x2="0" y2="1"><stop offset="0" stop-color="#fff6d8" stop-opacity=".34"/><stop offset="1" stop-color="#fff6d8" stop-opacity="0"/></linearGradient>`;
        beam.setAttribute('fill', `url(#${uid}beam${i})`);
        beams.push(bsv);
      });
      svg.append(back);

      const grained = (shape, pat) => [shape, S('path', { d: shape.getAttribute('d'), fill: `url(#${uid}${pat})`, 'pointer-events': 'none' })];
      // ---- The ground: foul ground and fair grass, mown in a checkerboard ----
      const field = S('g', { class: 'field' });
      field.append(...grained(S('path', { class: 'g0', d: dPoly(groundPoly()) }), 'gn'));
      const mow = S('g', { 'clip-path': `url(#${uid}fair)`, class: 'mow' });
      // 15 ft stripes parallel to each foul line; where they cross, the grass is checked
      for (const dir of [1, -1]) {
        const u = [dir / R2, 1 / R2], n = [1 / R2, -dir / R2], st = 15;
        // a point on the edge line c (feet from home, across the stripes), at y = Y
        const at = (c, Y) => { const t = (Y - n[1] * c) / u[1]; return [n[0] * c + u[0] * t, Y]; };
        for (let k = -32; k < 32; k += 2) mow.append(S('path', { class: 'm', d: quad(at(k * st, -2), at((k + 1) * st, -2), at((k + 1) * st, 400), at(k * st, 400)) }));
      }
      field.append(mow);
      // foul ground a shade darker, so the field of play stands out
      field.append(S('path', { class: 'foul', 'fill-rule': 'evenodd', d: dPoly(groundPoly()) + ' ' + dPoly(pts([[0, 0], ...fence(0)])) }));
      // the team's logo, large and faint, mown into center field (laid flat on the grass, in perspective)
      {
        const cx = 0, cy = 240, w = 250, dp = 175, k = [P(cx - w / 2, cy + dp / 2), P(cx + w / 2, cy + dp / 2), P(cx - w / 2, cy - dp / 2), P(cx + w / 2, cy - dp / 2)]; // far left, far right, near left, near right
        const ax = [(k[1][0] - k[0][0] + k[3][0] - k[2][0]) / 2, (k[1][1] - k[0][1] + k[3][1] - k[2][1]) / 2];
        const ay = [(k[2][0] - k[0][0] + k[3][0] - k[1][0]) / 2, (k[2][1] - k[0][1] + k[3][1] - k[1][1]) / 2];
        const c = k.reduce((m, q) => [m[0] + q[0] / 4, m[1] + q[1] / 4], [0, 0]);
        const g = S('g', { class: 'cflogo', transform: `matrix(${[ax[0], ax[1], ay[0], ay[1], c[0] - (ax[0] + ay[0]) / 2, c[1] - (ax[1] + ay[1]) / 2].map(v => v.toFixed(3)).join(' ')})` });
        if (t.logo) g.append(S('image', { href: t.logo, x: 0, y: 0, width: 1, height: 1, preserveAspectRatio: 'xMidYMid meet' }));
        else { const tx = S('text', { x: .5, y: .72, 'font-size': .62, 'text-anchor': 'middle', textLength: .96, lengthAdjust: 'spacingAndGlyphs' }); tx.textContent = t.abbr || t.name || ''; g.append(tx); }
        const wrap = S('g', { 'clip-path': `url(#${uid}fair)` }); wrap.append(g); field.append(wrap);
      }
      // warning track inside the fence, and the base of the wall
      field.append(...grained(S('path', { class: 'track', d: dPoly([...pts(fence(0)), ...pts(fence(-15)).reverse()]) }), 'cn'));
      // the infield: skin, then the grass square, then the dirt circles and the mound (all the dirt with the clay's grain)
      field.append(...grained(S('path', { class: 'clay', d: dPoly(pts(skinPoly())) }), 'cn'));
      field.append(...grained(S('path', { class: 'ig', d: dPoly(pts(inGrass())) }), 'gn'));
      // first and third: the circle stops at the base path's outer edge (3 ft into foul ground), a straight line along it
      const inPath = (list, sgn) => list.map(p => { const o = (sgn * p[0] - p[1]) / R2 - 3; return o > 0 ? [p[0] - o * sgn / R2, p[1] + o / R2] : p; });
      field.append(...grained(S('path', { class: 'clay', d: dPoly(pts(inPath(circle(B1, 13, 72), 1))) }), 'cn'));
      field.append(...grained(S('path', { class: 'clay', d: dPoly(pts(circle(B2, 13))) }), 'cn'));
      field.append(...grained(S('path', { class: 'clay', d: dPoly(pts(inPath(circle(B3, 13, 72), -1))) }), 'cn'));
      field.append(...grained(S('path', { class: 'clay', d: dPoly(pts(circle([0, .7], 13))) }), 'cn'));
      field.append(...grained(S('path', { class: 'mound', d: dPoly(pts(circle([0, 59], 9))) }), 'cn'));
      // on-deck circles, in foul ground toward each dugout
      for (const sx of [-1, 1]) field.append(...grained(S('path', { class: 'deck', d: dPoly(pts(circle([sx * 34, -16], 2.6, 24))) }), 'cn'));
      // light pools on the grass
      TOWERS.forEach(([x, y]) => { const c = P(x * .35, y * .45), w = 360; field.append(S('ellipse', { class: 'pool', cx: c[0], cy: c[1], rx: w, ry: w * .38, fill: `url(#${uid}pool)` })); });
      svg.append(field);

      // ---- The wall and the poles ----
      const wall = S('g', { class: 'wall' });
      const f0 = pts(fence(0)), f8 = pts(fence(0), 8);
      wall.append(S('path', { d: dPoly([...f0, ...f8.slice().reverse()]), fill: `url(#${uid}wall)` }));
      wall.append(S('path', { class: 'cap', d: dLine(f8) }));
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
      lit.append(towers);
      const fw = el('div', 'fieldwrap'); fw.append(svg, lines, el('div', 'night'), ...beams, lit, glows);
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
    return build;
  })();

  // ================= 2. CALLOUTS =================
  const buildCallouts = d => {
    const t = d.team, root = paint(el('div', 'dz dz-co'), t);
    const bg = el('div', 'bg'), wm = el('div', 'wm'); wm.append(crest(t)); bg.append(wm);
    // the diagram: field coordinates scaled into 700 x 640
    const map = ([x, y]) => [(x - 326) * .825, 40 + (y - 40) * .93];
    const svg = svgEl('svg', { class: 'dia', viewBox: '0 0 700 640' });
    svg.append(svgEl('path', { class: 'turf', d: polyD([HOME, ...arc(FENCE, 135 * D, 45 * D)].map(map)) }));
    svg.append(svgEl('path', { class: 'dirt', d: polyD([HOME, ...arc(INF, 135 * D, 45 * D)].map(map)) }));
    svg.append(svgEl('path', { class: 'gl', d: lineD([...arc(FENCE, 135 * D, 45 * D)].map(map)) + ' ' + polyD([HOME, ...arc(FENCE, 135 * D, 135 * D, 1)].map(map)) + ' ' +
      lineD([arc(FENCE, 45 * D, 45 * D, 1)[0], HOME, arc(FENCE, 135 * D, 135 * D, 1)[0]].map(map)) + ' ' + lineD(arc(INF, 135 * D, 45 * D).map(map)) + ' ' +
      polyD([BASES.home, BASES.first, BASES.second, BASES.third].map(map)) }));
    for (const k of ['first', 'second', 'third', 'home']) { const [x, y] = map(BASES[k]); svg.append(svgEl('rect', { class: 'gb', x: x - 8, y: y - 8, width: 16, height: 16, transform: `rotate(45 ${x} ${y})` })); }
    // the players: left column and right column, each top to bottom by where they stand
    const left = ['LF', 'SS', '3B', 'P', 'DH'], right = ['CF', 'RF', '2B', '1B', 'C'];
    const ROW = 132, TOP = 190, LX = 40, RX = 1640 - 40 - 430;
    const lead = svgEl('svg', { class: 'lead', viewBox: '0 0 1640 900' });
    const pls = [];
    const place = (pos, col, row) => {
      const p = d.players.find(x => x.pos === pos); if (!p) return;
      const i = d.players.indexOf(p), L = col === 'L', y = TOP + row * ROW;
      const n = el('div', 'pl ' + col); n.style.left = (L ? LX : RX) + 'px'; n.style.top = y + 'px'; n.style.setProperty('--i', i);
      const nm = el('div', 'nm'), line = nameLine(p); nm.append(line); squeeze(line, 250);
      n.append(Object.assign(el('div', 'ph'), {}), el('div', 'pos', p.pos), nm);
      n.firstChild.append(photoOr(p, t));
      pls.push(n);
      if (pos === 'DH') return; // the DH has no spot on the field
      const [fx, fy] = map(AT[pos]), dx = 470 + fx, dy = 170 + fy;
      const ex = L ? LX + 430 : RX, ey = y + 37, mx = L ? ex + 40 : ex - 40;
      const path = `M${dx} ${dy} L${mx} ${ey} L${ex} ${ey}`, len = Math.hypot(mx - dx, ey - dy) + 40;
      const ln = svgEl('path', { class: 'ln', d: path }); ln.style.setProperty('--len', len); ln.style.setProperty('--i', i);
      const rip = svgEl('circle', { class: 'rip', cx: dx, cy: dy, r: 12 }); rip.style.setProperty('--i', i);
      const dot = svgEl('circle', { class: 'dot', cx: dx, cy: dy, r: 11 }); dot.style.setProperty('--i', i);
      lead.append(ln, rip, dot);
    };
    left.forEach((p, r) => place(p, 'L', r)); right.forEach((p, r) => place(p, 'R', r));
    const hd = el('div', 'hd'), k = el('div', 'k'); k.append(crest(t), el('span', null, d.kicker || t.full));
    const b = el('div', 'b', d.title || 'Starting Defense'); squeeze(b, 1100); hd.append(k, b);
    const ey = eota('ey');
    root.append(bg, svg, lead, ...pls, hd, ey, el('div', 'ft', d.foot));
    return root;
  };

  // ================= 3. CARD FORMATION =================
  const buildCards = d => {
    const t = d.team, root = paint(el('div', 'dz dz-cf'), t);
    const bg = el('div', 'bg'), wm = el('div', 'wm'); wm.append(crest(t)); bg.append(el('div', 'rays'), wm);
    const lines = svgEl('svg', { class: 'lines', viewBox: '0 0 1500 760' });
    const map = ([x, y]) => [x, 40 + y * 1.1];
    lines.append(svgEl('path', { d: lineD(arc(FENCE, 135 * D, 45 * D).map(map)) + ' ' + lineD([arc(FENCE, 135 * D, 135 * D, 1)[0], HOME, arc(FENCE, 45 * D, 45 * D, 1)[0]].map(map)) + ' ' + polyD([BASES.home, BASES.first, BASES.second, BASES.third].map(map)) }));
    bg.append(lines);
    // where each card stands (center top), spread so none overlap
    const SPOT = { CF: [840, 200], LF: [480, 262], RF: [1200, 262], SS: [650, 410], '2B': [1030, 410], '3B': [440, 560], '1B': [1240, 560], P: [840, 478], C: [840, 690], DH: [180, 690] }; // card tops
    const pls = d.players.map((p, i) => {
      const n = el('div', 'pl' + (p.pos === 'DH' ? ' dh' : '')), [x, y] = SPOT[p.pos];
      n.style.left = x + 'px'; n.style.top = y + 'px'; n.style.setProperty('--i', i);
      const card = el('div', 'card'), inn = el('div', 'in'), ph = el('div', 'ph'), nm = el('div', 'nm');
      ph.append(photoOr(p, t)); if (p.num) ph.append(el('div', 'num', p.num)); ph.append(el('div', 'pos', p.pos));
      const line = el('span', 'fit', p.name); nm.append(line); squeeze(line, 130);
      inn.append(ph, nm); card.append(inn, el('div', 'sheen'));
      if (p.pos === 'DH') n.append(el('div', 'tag', 'Designated hitter'));
      n.append(card);
      return n;
    });
    const hd = el('div', 'hd'), tt = el('div', 't');
    tt.append(el('span', 'k', d.kicker || t.full), el('span', 'b', d.title || 'Starting Defense'));
    squeeze(tt.lastChild, 900);
    const ey = eota();
    hd.append(crest(t), tt, ey);
    root.append(bg, ...pls, hd, el('div', 'ft', d.foot));
    return root;
  };

  // ================= 4. SCOREBOOK =================
  const buildBook = d => {
    const t = d.team, root = paint(el('div', 'dz dz-sb'), t);
    const bg = el('div', 'bg'), rt = el('div', 'rt'), wm = el('div', 'wm'); wm.append(crest(t)); rt.append(wm); bg.append(rt);
    // the diamond, real colors, in 854 x 740
    const map = ([x, y]) => [27 + (x - 326) * .94, 30 + (y - 40) * 1.04];
    const svg = svgEl('svg', { class: 'dia', viewBox: '0 0 854 740' }), g = svgEl('g', { class: 'diaw' });
    g.append(svgEl('path', { class: 'g1', d: polyD([HOME, ...arc(FENCE, 135 * D, 45 * D)].map(map)) }));
    g.append(svgEl('path', { class: 'cl', d: polyD([HOME, ...arc(INF, 135 * D, 45 * D)].map(map)) }));
    const inset = (p, k) => [750 + (p[0] - 750) * k, 484 + (p[1] - 484) * k];
    g.append(svgEl('path', { class: 'g2', d: polyD([BASES.home, BASES.first, BASES.second, BASES.third].map(p => map(inset(p, .8)))) }));
    g.append(svgEl('path', { class: 'ck', d: lineD([arc(FENCE, 135 * D, 135 * D, 1)[0], HOME, arc(FENCE, 45 * D, 45 * D, 1)[0]].map(map)) + ' ' + lineD(arc(FENCE, 135 * D, 45 * D).map(map)) }));
    svg.append(g); rt.append(svg);
    const marks = {};
    d.players.forEach((p, i) => {
      if (p.pos === 'DH') return;
      const [x, y] = map(AT[p.pos]), m = el('div', 'mk', String(BOOK[p.pos]));
      m.style.left = x + 'px'; m.style.top = (70 + y) + 'px'; m.style.setProperty('--i', i);
      m.append(el('span', 'tg', p.name));
      rt.append(m); marks[p.pos] = m;
    });
    const lt = el('div', 'lt'), rows = {};
    d.players.forEach((p, i) => {
      const r = el('div', 'r' + (p.pos === 'DH' ? ' dh' : '')); r.style.setProperty('--i', i);
      const ph = el('div', 'ph'); ph.append(photoOr(p, t));
      const nm = el('div', 'nm'), line = el('span', 'fit'); if (p.num) line.append(el('i', null, '#' + p.num)); line.append(p.name); nm.append(line); squeeze(line, 470);
      r.append(el('div', 'hl'), el('div', 'no', String(BOOK[p.pos])), ph, el('div', 'p', p.pos), nm);
      lt.append(r); rows[p.pos] = r;
    });
    const hd = el('div', 'hd'), k = el('div', 'k'); k.append(crest(t), el('span', null, d.kicker || t.full));
    const bt = el('div', 'b', d.title || 'Starting Defense'); hd.append(k, bt); squeeze(bt, 700);
    const ey = eota('ey');
    root.append(bg, lt, hd, ey, el('div', 'ft', d.foot));
    // while it holds: the spotlight walks the nine, one every 1.6 s, counted from t0 (a time both output windows share)
    let cur = -1, timer = 0;
    const clearOn = () => { Object.values(rows).forEach(r => r.classList.remove('on')); Object.values(marks).forEach(m => m.classList.remove('on')); };
    root.hold = (on, t0 = Date.now()) => {
      clearInterval(timer); clearOn(); cur = -1;
      const here = ORDER.filter(pos => rows[pos]);
      if (!on || !here.length) return;
      const tick = () => {
        const k = Math.floor(Math.max(0, Date.now() - t0) / 1600) % here.length; if (k === cur) return; cur = k;
        clearOn(); const pos = here[k]; rows[pos].classList.add('on'); if (marks[pos]) marks[pos].classList.add('on');
      };
      timer = setInterval(tick, 100); tick();
    };
    return root;
  };


  const B = { sd: buildStadium, co: buildCallouts, cf: buildCards, sb: buildBook };
  const DESIGNS = [
    { id: 'sd', name: 'Stadium', inAt: [[0, 1], [350, 2], [1900, 3]], holdAt: 3400, prime: 160 }, // prime: ms to draw it (data-prime on the root) before it starts
    { id: 'co', name: 'Callouts', inAt: [[0, 1], [380, 2], [1200, 3]], holdAt: 2800 },
    { id: 'cf', name: 'Cards', inAt: [[0, 1], [300, 2], [900, 3]], holdAt: 2400 },
    { id: 'sb', name: 'Scorebook', inAt: [[0, 1], [300, 2], [900, 3]], holdAt: 2400 }
  ];
  const build = (id, d, h) => {
    H = { ...h, el };
    try {
      const team = { name: '', full: '', abbr: '', bg: '#333333', fg: '#ffffff', logo: '', ...(d.team || {}) };
      return (B[id] || B.sd)({ ...d, team, players: (d.players || []).filter(p => ORDER.includes(p.pos)) }, H);
    } finally { H = null; }
  };
  window.EOTA_DEFENSE = { DESIGNS, build };
})();

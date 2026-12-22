// Works out the run tables in graphics/win-prob.js: the chance of 0, 1, 2... more runs in a half inning, from any runners
// and outs. Too slow to do in the stat keeper's server, so the answers are kept in win-prob.js; tests/win-prob.test.mjs
// checks they match. After changing what a turn at bat does: node tests/tools/run-tables.mjs, and paste.
// What a turn at bat does, about as often as in high school ball (about 0.8 runs an inning). Then every way the rest of
// the half inning can go, from any runners and outs, and every way the innings after it can.
const PA = [['BB', .12], ['1B', .175], ['2B', .045], ['3B', .008], ['HR', .012], ['E', .05], ['K', .2], ['OUT', .39]];
const FREE = .1;     // a steal, wild pitch or passed ball moves the runners up before the batter is done
const RUNS = 16;     // 15 or more runs in a half inning are taken together
// bases: 1 first, 2 second, 4 third (added up). Each result: [chance, bases, outs, runs]
const after = (bases, outs) => {
  const list = [], r1 = bases & 1, r2 = bases & 2, r3 = bases & 4, add = (p, b, o, r) => { if (p > 0) list.push([p, o >= 3 ? 0 : b, o, r]); };
  for (const [what, p] of PA) {
    if (what === 'BB') add(p, r1 ? (r2 ? 7 : 3 | r3) : 1 | r2 | r3, outs, r1 && r2 && r3 ? 1 : 0);
    else if (what === '1B') { // from second he scores 6 times in 10; from first he takes third 3 times in 10, if it's open
      const r = r3 ? 1 : 0;
      for (const [q, scores] of r2 ? [[.6, 1], [.4, 0]] : [[1, 0]]) for (const [z, third] of r1 ? [[.3, 1], [.7, 0]] : [[1, 0]])
        add(p * q * z, 1 | (r2 && !scores ? 4 : 0) | (r1 ? (third && !(r2 && !scores) ? 4 : 2) : 0), outs, r + (r2 && scores ? 1 : 0));
    } else if (what === '2B') { const r = (r3 ? 1 : 0) + (r2 ? 1 : 0); if (r1) { add(p * .45, 2, outs, r + 1); add(p * .55, 6, outs, r); } else add(p, 2, outs, r); }
    else if (what === '3B') add(p, 4, outs, (r1 ? 1 : 0) + (r2 ? 1 : 0) + (r3 ? 1 : 0));
    else if (what === 'HR') add(p, 0, outs, 1 + (r1 ? 1 : 0) + (r2 ? 1 : 0) + (r3 ? 1 : 0));
    else if (what === 'E') add(p, 1 | (r1 ? 2 : 0) | (r2 ? 4 : 0), outs, r3 ? 1 : 0);
    else if (what === 'K') add(p, bases, outs + 1, 0);
    else { // an out in play: a double play 1 time in 10 with a runner on first, else a runner on third scores 3 times in 10
      const dp = r1 && outs < 2 ? .1 : 0; add(p * dp, r2 | r3, outs + 2, 0);
      const sf = r3 && outs < 2 ? .3 : 0; add(p * (1 - dp) * sf, r1 | r2, outs + 1, 1); add(p * (1 - dp) * (1 - sf), bases, outs + 1, 0);
    }
  }
  return list;
};
const moved = b => [(b & 1 ? 2 : 0) | (b & 2 ? 4 : 0), b & 4 ? 1 : 0];
const restMemo = [];
// The chance of 0, 1, 2... more runs in this half inning
const restOf = (bases, outs) => {
  const key = bases + 8 * outs; if (restMemo[key]) return restMemo[key];
  const steps = Array.from({ length: 24 }, (_, i) => { const b = i % 8, o = Math.floor(i / 8); if (!b) return after(b, o);
    const [b2, r2] = moved(b); return [...after(b, o).map(([p, ...x]) => [p * (1 - FREE), ...x]), ...after(b2, o).map(([p, nb, no, r]) => [p * FREE, nb, no, r + r2])]; });
  let now = Array.from({ length: 24 }, () => new Float64Array(RUNS)); now[key][0] = 1; const done = new Float64Array(RUNS);
  for (let n = 0; n < 60; n++) {
    const next = Array.from({ length: 24 }, () => new Float64Array(RUNS));
    for (let i = 0; i < 24; i++) for (let r = 0; r < RUNS; r++) { const p = now[i][r]; if (p < 1e-12) continue;
      for (const [q, b, o, s] of steps[i]) { const rr = Math.min(RUNS - 1, r + s); if (o >= 3) done[rr] += p * q; else next[b + 8 * o][rr] += p * q; } }
    now = next;
  }
  const sum = done.reduce((x, y) => x + y, 0); return restMemo[key] = Array.from(done, x => x / sum);
};
export const tables = () => Array.from({ length: 24 }, (_, i) => restOf(i % 8, Math.floor(i / 8)).map(p => Math.round(p * 1e7)));
export const runsAnInning = () => restOf(0, 0).reduce((s, p, r) => s + p * r, 0);
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) console.log(tables().map(t => "    '" + t.join(' ') + "'").join(',\n'));

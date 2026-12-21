/*
  Volleyball rules for Eagles on the Air (NFHS, which TAPPS plays by): shared by the volleyball stat keeper
  (graphics/volleyball-stats.html) and the volleyball scorebug (graphics/volleyball-scorebug.html).

  The match: best of 5 (varsity) or best of 3 (JV), meta.bestOf. Sets to 25, win by 2, no cap; the deciding set of a
  best of 5 is to 15 (win by 2, no cap). A best of 3 plays all three sets to 25 (NFHS 5-2-1 note).
  Rally scoring: every rally is a point. The team that wins a rally it didn't serve gains the serve and rotates one
  spot clockwise before serving (5-3-2). The team not serving first in the last set serves first in the next; the
  deciding set's first serve goes by a coin toss (9-2-4), so the stat keeper picks it.

  Rotation: each team's lineup is six players in serving order, slots 0-5 (slot 0 serves first). sit.at[side] is the
  slot now at right back (the server when that team serves). A slot's court position is ((slot - at) mod 6) + 1:
  1 right back, 2 right front, 3 center front, 4 left front, 5 left back, 6 center back. 2-4 are the front row.

  Subs (10-3): 18 a team per set; a sub takes the slot of the player replaced, and a player coming back must come
  back to the slot they first played in this set (orig). Any player may enter any number of times within the 18.
  Libero (10-4): replaces any back-row player, unlimited and not a sub, and only the player replaced can take
  the libero's place. When that slot rotates to the front row the libero comes off (the player goes back in).
  A team may designate up to two liberos a set, one on the court at a time.

  Every play is one event on the eota-stat-keeper worker (game "volleyball"). The situation is worked out by replaying
  the plays in order (replay), so plays from two stat keepers merge, and Undo just takes a play away. Each play also
  carries the situation after it in data.sit, for the worker's score (archive, records) and anything that reads
  only the last play.

  Event types (side, player, data):
    set     a set starts. side: the team serving first. data { n: set number }
    lineup  a team's lineup for the set (side). data { order: [6 player ids, serving order], libs: [up to 2 ids] }
            Sent before the set starts; sent after points in the set, it corrects the lineup in place.
    pt      a rally. side: the team that won it. player: who earned it (kill, ace, solo block) or 'team'.
            data { how, by?, ast?, blk?: [2 ids], err?, rec? }   how: K kill (ast: the setter), A ace (rec: who was aced),
            B block (by: solo, or blk: two block assists), SE / AE / BHE / RE / NET opponent's error (err: who made it;
            SE is the server), PEN penalty point (a red card), P a point with nothing more recorded.
    st      a stat with no point. player, data { how: 'dig' | 'att' (an attack kept in play) | 'ast' (assist, rare) }
    sub     side, player: the sub coming in. data { out }
    lib     side. data { in: libero id ('' takes the libero off), for: the back-row player replaced }
    to      a timeout (side)
    fix     the keeper set the situation by hand. data { sc?, sets?, serve?, at?, set? } (any of them)
*/
(function (root) {
  'use strict';
  const SIDES = ['home', 'away'];
  const other = s => s === 'home' ? 'away' : 'home';
  const MAX_SUBS = 18, MAX_TO = 2;
  const clone = o => JSON.parse(JSON.stringify(o));
  const dataOf = e => { if (!e || !e.data) return {}; if (typeof e.data === 'string') { try { return JSON.parse(e.data) || {}; } catch (x) { return {}; } } return e.data; };

  // How a rally was won: [label, who's credited ('by' the winning team, 'err' the losing team, '' nobody), short]
  const HOW = {
    K: ['Kill', 'by', 'K'], A: ['Ace', 'by', 'ACE'], B: ['Block', 'by', 'BLK'],
    SE: ['Service error', 'err', 'SE'], AE: ['Attack error', 'err', 'AE'], BHE: ['Ball-handling error', 'err', 'BHE'],
    RE: ['Serve-receive error', 'err', 'RE'], NET: ['Net or line fault', 'err', 'FLT'],
    PEN: ['Penalty point', '', 'PEN'], P: ['Point', '', 'PT']
  };
  const POS = ['', 'RB', 'RF', 'CF', 'LF', 'LB', 'CB'];
  const POS_NAME = ['', 'Right back', 'Right front', 'Center front', 'Left front', 'Left back', 'Center back'];

  const bestOf = meta => (meta && Number(meta.bestOf) === 3) ? 3 : 5;
  const toWin = meta => Math.floor(bestOf(meta) / 2) + 1;
  // Points to win set n: 15 in the 5th set of a best of 5, else 25
  const target = (meta, n) => bestOf(meta) === 5 && n === 5 ? 15 : 25;
  const deciding = (meta, n) => n === bestOf(meta);

  const pair = v => ({ home: v, away: v });
  const newSit = () => ({
    set: 0,            // the set being played (0 before the first starts)
    live: false,       // a set is under way (started and not won yet)
    over: false,       // the match is won
    sc: pair(0), sets: pair(0), hist: [],             // this set's points, sets won, each finished set's score
    serve: null, first: null,                          // who serves now, who served first this set
    lineup: { home: [], away: [] },                    // this set's starting six, serving order
    rot: { home: [], away: [] },                       // who's in each slot now (subs change it)
    at: pair(0),                                       // the slot at right back
    libs: { home: [], away: [] },                      // this set's liberos
    lib: { home: { id: '', for: '' }, away: { id: '', for: '' } }, // the libero on the court, and who for
    subs: pair(0), to: pair(0),                        // subs and timeouts used this set
    orig: { home: {}, away: {} },                      // player id -> the slot they first played this set
    run: { side: null, n: 0 },                         // the current scoring run
    winner: null                                       // the match winner, once over
  });

  // The court position (1-6) of a slot
  const posOf = (sit, side, slot) => ((slot - sit.at[side] + 6) % 6) + 1;
  const slotAt = (sit, side, pos) => (sit.at[side] + pos - 1) % 6;
  const front = pos => pos >= 2 && pos <= 4;
  // Who's on the court: [pos 1 ... pos 6] (index 0 is right back), the libero in place of the player replaced
  const court = (sit, side) => {
    const out = [];
    for (let pos = 1; pos <= 6; pos++) {
      const id = sit.rot[side][slotAt(sit, side, pos)] || '';
      out.push(sit.lib[side].id && sit.lib[side].for === id && id ? sit.lib[side].id : id);
    }
    return out;
  };
  const server = sit => sit.serve ? court(sit, sit.serve)[0] || '' : '';
  const backRow = (sit, side) => [1, 5, 6].map(p => sit.rot[side][slotAt(sit, side, p)]).filter(Boolean);
  const onCourt = (sit, side) => court(sit, side).filter(Boolean);

  // The libero comes off when the player replaced rotates to the front row
  const libCheck = (sit, side) => {
    const L = sit.lib[side];
    if (!L.id) return null;
    const slot = sit.rot[side].indexOf(L.for);
    if (slot < 0 || front(posOf(sit, side, slot))) { const was = { ...L }; sit.lib[side] = { id: '', for: '' }; return was; }
    return null;
  };

  const startSet = (meta, sit, n, first) => {
    const prevFirst = sit.first;
    sit.set = n; sit.live = true; sit.sc = pair(0); sit.subs = pair(0); sit.to = pair(0);
    sit.first = SIDES.includes(first) ? first : prevFirst ? other(prevFirst) : 'home';
    sit.serve = sit.first; sit.at = pair(0); sit.run = { side: null, n: 0 };
    sit.lib = { home: { id: '', for: '' }, away: { id: '', for: '' } };
    for (const s of SIDES) {
      sit.rot[s] = sit.lineup[s].slice();
      sit.orig[s] = {}; sit.lineup[s].forEach((id, i) => { if (id) sit.orig[s][id] = i; });
    }
  };

  const point = (meta, sit, winner) => {
    if (!sit.live || sit.over) return;
    const loser = other(winner);
    sit.sc[winner]++;
    sit.run = sit.run.side === winner ? { side: winner, n: sit.run.n + 1 } : { side: winner, n: 1 };
    // Side-out: the team gaining the serve rotates before serving (not on the set's first serve: that's set by 'set')
    if (sit.serve !== winner) { sit.serve = winner; sit.at[winner] = (sit.at[winner] + 1) % 6; libCheck(sit, winner); }
    const t = target(meta, sit.set);
    if (sit.sc[winner] >= t && sit.sc[winner] - sit.sc[loser] >= 2) {
      sit.sets[winner]++; sit.hist.push({ ...sit.sc }); sit.live = false;
      if (sit.sets[winner] >= toWin(meta)) { sit.over = true; sit.winner = winner; }
    }
  };

  // One play onto the situation (in place). Returns the situation.
  const apply = (meta, sit, e) => {
    const d = dataOf(e), side = e.side;
    switch (e.type) {
      case 'set': {
        // A set that was won ends; a set started again by mistake (same number, no points) just restarts
        const n = Math.max(1, Math.round(Number(d.n)) || sit.set + 1);
        if (sit.live && (sit.sc.home || sit.sc.away) && n === sit.set) break;
        if (sit.over) break; // the match is won: no more sets (a set started after it would make it look live again)
        startSet(meta, sit, n, side);
        break;
      }
      case 'lineup': {
        if (!SIDES.includes(side)) break;
        const order = (Array.isArray(d.order) ? d.order : []).slice(0, 6).map(x => typeof x === 'string' ? x : '');
        while (order.length < 6) order.push('');
        sit.lineup[side] = order;
        sit.libs[side] = (Array.isArray(d.libs) ? d.libs : []).filter(x => typeof x === 'string' && x).slice(0, 2);
        // Before the set's first rally (or between sets): the rotation is the lineup. After points: corrected in place.
        if (!sit.live || (!sit.sc.home && !sit.sc.away)) {
          sit.rot[side] = order.slice(); sit.orig[side] = {}; order.forEach((id, i) => { if (id) sit.orig[side][id] = i; });
          if (!sit.live) sit.at[side] = 0;
        } else {
          sit.rot[side] = order.slice(); order.forEach((id, i) => { if (id && sit.orig[side][id] == null) sit.orig[side][id] = i; });
        }
        if (sit.lib[side].id && !sit.libs[side].includes(sit.lib[side].id)) sit.lib[side] = { id: '', for: '' };
        break;
      }
      case 'pt': if (SIDES.includes(side)) point(meta, sit, side); break;
      case 'sub': {
        if (!SIDES.includes(side)) break;
        const out = d.out, inn = e.player, slot = sit.rot[side].indexOf(out);
        if (slot < 0 || !inn || inn === 'team') break;
        // The libero was in for the player going out: the libero comes off with them
        if (sit.lib[side].for === out) sit.lib[side] = { id: '', for: '' };
        sit.rot[side][slot] = inn; sit.subs[side]++;
        if (sit.orig[side][inn] == null) sit.orig[side][inn] = slot;
        break;
      }
      case 'lib': {
        if (!SIDES.includes(side)) break;
        if (!d.in) { sit.lib[side] = { id: '', for: '' }; break; }
        const forId = d.for || sit.lib[side].for; // a libero for libero swap keeps the same player out
        const slot = sit.rot[side].indexOf(forId);
        if (slot < 0 || front(posOf(sit, side, slot))) break;
        sit.lib[side] = { id: d.in, for: forId };
        break;
      }
      case 'to': if (SIDES.includes(side)) sit.to[side]++; break;
      case 'fix': {
        const wasLive = sit.live;
        const n = v => Math.max(0, Math.min(99, Math.round(Number(v)) || 0));
        if (d.sc) sit.sc = { home: n(d.sc.home), away: n(d.sc.away) };
        if (d.sets) sit.sets = { home: n(d.sets.home), away: n(d.sets.away) };
        if (SIDES.includes(d.serve)) sit.serve = d.serve;
        if (d.at) for (const s of SIDES) if (d.at[s] != null) sit.at[s] = n(d.at[s]) % 6;
        if (d.set) sit.set = Math.max(1, n(d.set));
        if (d.live != null) sit.live = !!d.live;
        // A fixed score that wins the set, or no longer does (a rally missed or counted twice at its end): the set ends
        // with it, or opens again; a finished set fixed to another winning score keeps that score (and its winner)
        if (d.sc && d.sets == null && d.live == null && sit.set) {
          const t = target(meta, sit.set), won = x => sit.sc[x] >= t && sit.sc[x] - sit.sc[other(x)] >= 2;
          const w = won('home') ? 'home' : won('away') ? 'away' : null;
          if (wasLive && w) { sit.sets[w]++; sit.hist.push({ ...sit.sc }); sit.live = false; }
          else if (!wasLive && sit.hist.length >= sit.set) { // this set was finished: its score is the last in hist
            const last = sit.hist[sit.hist.length - 1], lw = last.home > last.away ? 'home' : 'away';
            if (!w) { sit.hist.pop(); sit.sets[lw] = Math.max(0, sit.sets[lw] - 1); sit.live = true; }
            else { sit.hist[sit.hist.length - 1] = { ...sit.sc }; if (w !== lw) { sit.sets[lw] = Math.max(0, sit.sets[lw] - 1); sit.sets[w]++; } }
          }
        }
        sit.over = sit.sets.home >= toWin(meta) || sit.sets.away >= toWin(meta);
        sit.winner = sit.over ? (sit.sets.home > sit.sets.away ? 'home' : 'away') : null;
        if (sit.over) sit.live = false;
        for (const s of SIDES) libCheck(sit, s);
        break;
      }
      default: break;
    }
    return sit;
  };

  // The situation after every play, in order
  const replay = (meta, events) => {
    const sit = newSit();
    for (const e of events || []) apply(meta, sit, e);
    return sit;
  };

  // What's next, for the stat keeper: start set n, or the match is over
  const nextSet = (meta, sit) => sit.over ? 0 : sit.live ? sit.set : sit.set + 1;
  // Who serves first in the next set by rule: the team that didn't serve first in the last; the deciding set by coin toss
  const nextFirst = (meta, sit) => {
    const n = nextSet(meta, sit);
    if (!n || n === 1 || deciding(meta, n)) return null;
    return sit.first ? other(sit.first) : null;
  };
  // Set point / match point: the team that wins the set (or the match) with the next rally
  const setPoint = (meta, sit) => {
    if (!sit.live) return null;
    const t = target(meta, sit.set);
    for (const s of SIDES) {
      const o = other(s);
      if (sit.sc[s] + 1 >= t && sit.sc[s] + 1 - sit.sc[o] >= 2) return { side: s, match: sit.sets[s] + 1 >= toWin(meta) };
    }
    return null;
  };

  // Warnings for a sub before it's sent (nothing is blocked: the officials decide)
  const subCheck = (sit, side, out, inn) => {
    const w = [], slot = sit.rot[side].indexOf(out);
    if (slot < 0) w.push('That player isn\'t on the court.');
    if (sit.subs[side] >= MAX_SUBS) w.push('That would be sub ' + (sit.subs[side] + 1) + ': the limit is ' + MAX_SUBS + ' a set (only an injury sub is allowed now).');
    if (sit.rot[side].includes(inn)) w.push('That player is already on the court.');
    if (sit.libs[side].includes(inn)) w.push('That player is a libero this set.');
    const o = sit.orig[side][inn];
    if (slot >= 0 && o != null && o !== slot) w.push('That player first played in another spot in the serving order this set, so they can only come back in there.');
    return w;
  };

  // Stats: every player's numbers, and each team's, from the plays. Serve attempts and points served come from who was
  // serving each rally. Hitting percentage: (kills - attack errors) / attempts.
  const blankLine = () => ({ k: 0, ae: 0, att: 0, ast: 0, sa: 0, se: 0, sva: 0, bs: 0, ba: 0, dig: 0, re: 0, bhe: 0, pts: 0, srvPts: 0 });
  const tally = (meta, events) => {
    const sit = newSit(), out = { home: { players: {}, tot: blankLine() }, away: { players: {}, tot: blankLine() } };
    const line = (side, id) => {
      if (!SIDES.includes(side) || !id || id === 'team') return null;
      return out[side].players[id] || (out[side].players[id] = blankLine());
    };
    const add = (side, id, f, n = 1) => { const L = line(side, id); if (L) L[f] += n; if (SIDES.includes(side)) out[side].tot[f] += n; };
    for (const e of events || []) {
      const d = dataOf(e);
      if (e.type === 'pt' && sit.live && !sit.over) {
        const win = e.side, lose = other(win), srvSide = sit.serve, srv = server(sit);
        if (srvSide && srv) { add(srvSide, srv, 'sva'); if (srvSide === win) add(srvSide, srv, 'srvPts'); }
        const how = d.how || 'P';
        if (how === 'K') { add(win, d.by || e.player, 'k'); add(win, d.by || e.player, 'att'); add(win, d.by || e.player, 'pts'); if (d.ast) add(win, d.ast, 'ast'); }
        else if (how === 'A') { add(win, d.by || e.player, 'sa'); add(win, d.by || e.player, 'pts'); if (d.rec) add(lose, d.rec, 're'); }
        else if (how === 'B') {
          if (Array.isArray(d.blk) && d.blk.length) for (const id of d.blk.slice(0, 3)) { add(win, id, 'ba'); add(win, id, 'pts', 0.5); }
          else { add(win, d.by || e.player, 'bs'); add(win, d.by || e.player, 'pts'); }
          if (d.err) { add(lose, d.err, 'ae'); add(lose, d.err, 'att'); } // the hitter who was blocked: an attack error
        }
        else if (how === 'SE') add(lose, d.err || (srvSide === lose ? srv : ''), 'se');
        else if (how === 'AE') { add(lose, d.err, 'ae'); add(lose, d.err, 'att'); }
        else if (how === 'BHE') add(lose, d.err, 'bhe');
        else if (how === 'RE') add(lose, d.err, 're');
      } else if (e.type === 'st') {
        const how = d.how;
        if (how === 'dig') add(e.side, e.player, 'dig');
        else if (how === 'att') add(e.side, e.player, 'att');
        else if (how === 'ast') add(e.side, e.player, 'ast');
      }
      apply(meta, sit, e);
    }
    for (const s of SIDES) for (const L of [out[s].tot, ...Object.values(out[s].players)]) {
      L.blk = L.bs + L.ba / 2;
      L.hit = L.att ? (L.k - L.ae) / L.att : null;
    }
    return out;
  };
  const hitPct = v => v == null ? '' : (v < 0 ? '-' : '') + Math.abs(v).toFixed(3).replace(/^0/, '');

  const label = e => {
    const d = dataOf(e);
    if (e.type === 'pt') return (HOW[d.how] || HOW.P)[0];
    if (e.type === 'st') return { dig: 'Dig', att: 'Attack attempt', ast: 'Assist' }[d.how] || 'Stat';
    return { set: 'Set start', lineup: 'Lineup', sub: 'Substitution', lib: d.in ? 'Libero in' : 'Libero out', to: 'Timeout', fix: 'Correction' }[e.type] || e.type;
  };
  const period = sit => 'S' + Math.max(1, sit.set || 1);

  const api = { SIDES, other, MAX_SUBS, MAX_TO, HOW, POS, POS_NAME, bestOf, toWin, target, deciding, newSit, posOf, slotAt, front,
                court, server, backRow, onCourt, apply, replay, nextSet, nextFirst, setPoint, subCheck, tally, blankLine, hitPct, label,
                period, dataOf, clone };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.EotaVolleyball = api;
})(typeof window !== 'undefined' ? window : this);

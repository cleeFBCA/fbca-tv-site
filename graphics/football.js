/*
  Football rules and stats for Eagles on the Air: NCAA rules with the TAPPS exceptions (TAPPS plays by NCAA rules,
  not NFHS: tapps.biz, "TAPPS Exceptions to NCAA Football Rules"). Kickoffs from the 40 and free kicks after a safety
  from the 20; a free kick's touchback (or a fair catch behind the 25) at the 25, a punt's touchback at the 20; the try
  from the 3; 12-minute quarters; three timeouts a half. Overtime is the NCAA tiebreaker: each team a possession from
  the other team's 25 (no kickoff), a two-point try required after a touchdown from the 2nd overtime, and alternating
  two-point plays from the 3 from the 3rd. One timeout each in the 1st and 2nd overtimes, then one for the rest. Shared by the football stat keeper
  (graphics/football-stats.html) and the football scorebug (graphics/football-scorebug.html).

  Every play is one event on the eota-stat-keeper worker (game "football"). The situation (score, possession, down,
  distance, ball spot, quarter, timeouts) is worked out by replaying the plays in order (replay), so Undo just takes a
  play away. Each play also carries the situation after it in data.sit, for the worker's score (archive, records) and
  anything that reads only the last play.

  The ball spot is yards from the possessing team's own goal line: 25 is its own 25, 75 the other team's 25. At a
  kickoff it's the kicking team's spot (its 40, or its 20 after a safety); at a try, the 3 yard line (97).
  phase: 'ko' a kickoff or free kick is next, 'scrim' a play from scrimmage, 'try' the try after a touchdown, 'end' an
  overtime period is over (both teams have had the ball). In overtime, otn counts the possessions in the period.

  Event types (side, player, data):
    play  a play. side: the team with the ball (the kicking team on a kickoff or a punt). data { k, ... }:
            run    { by, yds, tk?, ast?, fum? }      a rush (a kneel is a run for a loss). tk: the tackler; ast: a second
                                                     tackler (each then gets an assisted tackle)
            pass   { qb, to, yds, tk?, ast?, fum? }  a completed pass
            inc    { qb, to?, pbu? }                 an incomplete pass (to: the intended receiver; pbu: who broke it up)
            sack   { qb, by?, ast?, yds (a loss, negative), fum? }  ast: a second sacker (a half sack each)
            int    { qb, by, air, ret, rtk? }        intercepted air yards past the line of scrimmage, returned ret yards
            punt   { by, yds, at?, res, ret?, ryds?, rtk?, rast?, blkBy?, rec? }  res: ret, fc (fair catch), tb (touchback),
                                                     oob, down, blk. at: where it was caught, downed or went out, as the
                                                     receiving team's yard line (0: in the end zone); yds: the kick's yards
                                                     from the line of scrimmage (worked out from at). rtk, rast: tacklers on
                                                     the return (the kicking team). blk: blkBy blocked it, and rec 'off' (the
                                                     kicking team) or 'def' recovered it at at, ret returning it ryds yards.
            ko     { by, yds, at?, res, ret?, ryds?, rtk?, rast? }  a kickoff (or the free kick after a safety). res: ret,
                                                     fc, tb, oob, down, onside (at: where the kicking team recovered it), muff
          A kick muffed (res muff, punt or kickoff): ret muffed it at at; rec 'off' (the kicking team: rby recovered it,
            there, no advance) or 'def' (the receivers, returning it ryds).
          A lateral (run, pass, int, a kick return): lat took it latyds more; the play's yards (yds, ret, ryds) are all of it.
          A missed field goal returned (fg res ret): caught at at, returned ret, ryds.
          An interception return fumbled: ifum { rec, ff?, rby?, ret? }, as on a kick return (ret then runs to the fumble).
          A kick returned and fumbled (res ret): rfum { rec: 'off' | 'def', ff?, rby?, ret? }. ryds then runs to where it
            was fumbled (rec 'def': where it was recovered); the kicking team recovering returns it ret yards.
            fg     { by, dist, res, blkBy?, rec?, yds?, ret?, ryds? }  res: good, miss, blk (blocked: as on a punt, yds
                                                     from the line of scrimmage to where it was recovered)
            xp     { by, res, blkBy?, dret?, dby? }  a kicked try. res: good, miss, blk. dret: the defense returned it for 2
            two    { how: 'run' | 'pass', by, to?, res, dret?, dby? }  a two-point try. res: good, fail
            pen    { pen: side penalized, yds, name, first?, lod? }  first: automatic first down; lod: loss of down
            saf    {}                                a safety with nothing more recorded (the defense scores 2)
          fum (run, pass, sack): { by?: who fumbled (the runner, receiver or passer), ff?: who forced it, rec: 'off' | 'def',
            rby?: who recovered, ret?: return yards }. yds then runs to where the ball was fumbled (rec 'off': where it
            was recovered).
    per   a quarter starts. data { q: '1Q' | '2Q' | '3Q' | '4Q' | 'OT' | '2OT' ... }. The 3rd starts the second half:
          timeouts back to three, and a kickoff (the keeper picks the kicking team on it). The 1st and 2nd overtimes:
          a possession from the 25 for the team the keeper picks, one timeout each. The 3rd and later: two-point plays.
    to    a timeout (side)
    fix   the keeper set the situation by hand. data { poss?, phase?, down?, dist?, spot?, sc?, q?, to? } (any of them)
*/
(function (root) {
  'use strict';
  const SIDES = ['home', 'away'];
  const other = s => s === 'home' ? 'away' : 'home';
  const clone = o => JSON.parse(JSON.stringify(o));
  const dataOf = e => { if (!e || !e.data) return {}; if (typeof e.data === 'string') { try { return JSON.parse(e.data) || {}; } catch (x) { return {}; } } return e.data; };
  const num = v => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : 0; };
  const QUARTERS = ['1Q', '2Q', '3Q', '4Q', 'OT', '2OT', '3OT', '4OT', '5OT'];
  const TO_HALF = 3, TO_OT = 1, KO_SPOT = 40, FREE_SPOT = 20, TB_SPOT = 20, KO_TB_SPOT = 25, TRY_SPOT = 97, OT_SPOT = 75;
  const otNum = q => q === 'OT' ? 1 : /^\d+OT$/.test(q) ? parseInt(q, 10) : 0;  // 1 for OT, 2 for 2OT... 0 in regulation

  const newSit = () => ({ q: '1Q', poss: '', phase: 'ko', down: 0, dist: 10, spot: KO_SPOT, sc: { home: 0, away: 0 }, to: { home: TO_HALF, away: TO_HALF } });

  // ---- Applying plays ----
  const score = (sit, side, pts) => { sit.sc[side] += pts; };
  const series = (sit, side, spot) => {
    sit.poss = side; sit.phase = 'scrim'; sit.down = 1; sit.spot = Math.max(1, Math.min(99, spot)); sit.dist = Math.min(10, 100 - sit.spot);
  };
  const td = (sit, side) => { score(sit, side, 6); sit.poss = side; sit.phase = 'try'; sit.down = 0; sit.spot = TRY_SPOT; sit.dist = 3; };
  // A safety: the scoring team gets 2, and the team scored on free-kicks from its 20
  const safety = (sit, scorer) => { score(sit, scorer, 2); sit.poss = other(scorer); sit.phase = 'ko'; sit.down = 0; sit.spot = FREE_SPOT; sit.dist = 10; };
  const kickAfter = (sit, scorer) => { sit.poss = scorer; sit.phase = 'ko'; sit.down = 0; sit.spot = KO_SPOT; sit.dist = 10; };
  // A change of possession: spot is the new team's (a touchdown at 100 or past, a touchback at 0 or behind: tb, the 20
  // unless said, the 25 for a kickoff). from: where the new team got the ball, on its yard line, when it's known: got in
  // the field of play and downed in its own end zone is a safety, not a touchback (the momentum exception aside: Fix).
  // Given only when the team took the ball in itself (its own return, its own fumble): the other team's fumble or muff
  // rolling into the end zone is a touchback.
  const turnover = (sit, side, spot, tb = TB_SPOT, from = 0) => {
    if (spot >= 100) td(sit, side); else if (spot <= 0 && from > 0) safety(sit, other(side)); else series(sit, side, spot <= 0 ? tb : spot);
  };
  // The offense gains yds (no change of possession). Returns 'td', 'saf', 'first', 'downs' (turned over on downs) or ''.
  // Where a kick came down (or a blocked one was recovered), on the kicking team's yard line: from at (the receiving
  // team's yard line, 0 the end zone) when the play has it, else yds past the spot
  const landOf = (d, spot) => d.at != null && d.at !== '' && d.res !== 'tb' && !(d.k === 'ko' && d.res === 'oob') ? 100 - num(d.at) : spot + num(d.yds);
  // A kick muffed, or returned and fumbled: who has it after (true when that's what happened)
  const kickLoose = (sit, d, off, def, land, tb, o) => {
    if (d.res === 'muff') {
      if (d.rec === 'off') turnover(sit, off, land); // the kickers' ball where they recovered it (a TD in the end zone)
      else turnover(sit, def, 100 - land + num(d.ryds), tb); // (a muff rolling into the end zone: a touchback, not a safety)
    } else if (d.res === 'ret' && d.rfum) {
      const at = 100 - land + num(d.ryds); // where it was fumbled, on the receivers' yard line
      if (d.rfum.rec === 'off') turnover(sit, off, 100 - at + num(d.rfum.ret), TB_SPOT, 100 - at); else turnover(sit, def, at, tb, 100 - land);
    } else return false;
    if (sit.phase === 'try') o.res = 'td';
    return true;
  };
  const gain = (sit, yds) => {
    const off = sit.poss, ns = sit.spot + yds, line = sit.spot + sit.dist;
    if (ns >= 100) { td(sit, off); return 'td'; }
    if (ns <= 0) { safety(sit, other(off)); return 'saf'; }
    if (ns >= line) { series(sit, off, ns); return 'first'; }
    sit.down++; sit.dist = line - ns; sit.spot = ns;
    if (sit.down > 4) { series(sit, other(off), 100 - ns); return 'downs'; }
    return '';
  };
  // Penalty yards as enforced: half the distance to the goal when the yards are more than that
  const halfDist = (yds, toGoal) => yds > toGoal / 2 ? Math.floor(toGoal / 2) : yds;

  // Applies one event to sit (changed in place, and returned). out, when given, gets what happened: { res, pen, end }
  // (end: where the ball was, on the offense's yard line, when the series ended on downs or on a loss of down)
  const apply = (meta, sit, e, out) => {
    const d = dataOf(e), o = out || {};
    if (e.type === 'fix') {
      for (const k of ['poss', 'phase', 'q']) if (d[k] != null) sit[k] = d[k];
      for (const k of ['down', 'dist', 'spot']) if (d[k] != null) sit[k] = num(d[k]);
      if (d.sc) for (const s of SIDES) if (d.sc[s] != null) sit.sc[s] = Math.max(0, num(d.sc[s]));
      if (d.to) for (const s of SIDES) if (d.to[s] != null) sit.to[s] = Math.max(0, num(d.to[s]));
      return sit;
    }
    if (e.type === 'per') {
      const q = String(d.q || '');
      if (!QUARTERS.includes(q)) return sit;
      sit.q = q;
      if (q === '3Q') { sit.to = { home: TO_HALF, away: TO_HALF }; sit.phase = 'ko'; sit.poss = ''; sit.down = 0; sit.spot = KO_SPOT; }
      const n = otNum(q);
      if (n && n <= 3) sit.to = { home: TO_OT, away: TO_OT };  // from the 3rd: one for the rest of the game
      if (n) { sit.otn = 0; sit.poss = ''; sit.down = n <= 2 ? 1 : 0; sit.dist = n <= 2 ? 10 : 3; sit.spot = n <= 2 ? OT_SPOT : TRY_SPOT; sit.phase = n <= 2 ? 'scrim' : 'try'; }
      return sit;
    }
    if (e.type === 'to') { if (sit.to[e.side] > 0) sit.to[e.side]--; return sit; }
    if (e.type !== 'play') return sit;
    const was = { poss: sit.poss || e.side, phase: sit.phase };
    applyPlay(sit, e, d, o);
    const n = otNum(sit.q), lod = d.k === 'pen' && sit.phase === 'scrim' && was.phase === 'scrim' && sit.poss !== was.poss;
    if (o.res === 'downs' || lod) o.end = 100 - sit.spot;   // (before overtime moves the ball)
    // (a penalty only when it ends the possession: a loss of down on 4th)
    if (n && (d.k !== 'pen' || lod)) {
      // Overtime: no kickoffs. A possession ends with a score (and its try), a turnover or a stop; then the other team
      // starts from the 25, or the period is over once both have had the ball. From the 3rd: one two-point play each.
      // (an interception ends it even when the passing team gets the ball back on the return)
      const ended = n >= 3 ? was.phase === 'try' : (sit.phase === 'ko' || (sit.phase === 'scrim' && (sit.poss !== was.poss || (d.k === 'int' && was.phase === 'scrim'))));
      // A touchdown by the defense (an interception or fumble returned) ends the game: no try
      if (n <= 2 && was.phase === 'scrim' && sit.phase === 'try' && sit.poss !== was.poss) { sit.otn = 2; sit.phase = 'end'; sit.poss = ''; sit.down = 0; }
      else if (ended) {
        sit.otn = (sit.otn || 0) + 1;
        if (sit.otn >= 2) { sit.phase = 'end'; sit.poss = ''; sit.down = 0; }
        else if (n >= 3) { sit.poss = other(was.poss); sit.phase = 'try'; sit.spot = TRY_SPOT; sit.down = 0; sit.dist = 3; }
        else series(sit, other(was.poss), OT_SPOT);
      }
    }
    return sit;
  };
  const applyPlay = (sit, e, d, o) => {
    const k = d.k, off = e.side, def = other(off);
    if (k === 'pen') {
      const on = d.pen === 'home' || d.pen === 'away' ? d.pen : off;
      const yds = Math.max(0, num(d.yds));
      if (!sit.poss) sit.poss = off;
      const isOff = on === sit.poss;
      if (sit.phase === 'scrim') {
        if (isOff) {
          const y = halfDist(yds, sit.spot);
          sit.spot -= y; sit.dist += y; o.pen = -y;
          if (d.lod) { sit.down++; if (sit.down > 4) series(sit, other(sit.poss), 100 - sit.spot); }
        } else {
          const y = halfDist(yds, 100 - sit.spot), line = sit.spot + sit.dist;
          sit.spot += y; o.pen = y;
          if (d.first || sit.spot >= line) { series(sit, sit.poss, sit.spot); o.res = 'first'; } else sit.dist = line - sit.spot;
        }
      } else {
        // A kickoff or a try: the spot moves, and the kick or try is played again
        const y = isOff ? -halfDist(yds, sit.spot) : halfDist(yds, 100 - sit.spot);
        sit.spot = Math.max(1, Math.min(99, sit.spot + y)); o.pen = y;
      }
      return sit;
    }
    if (k === 'saf') { if (!sit.poss) sit.poss = off; safety(sit, other(off)); o.res = 'saf'; return sit; }
    if (k === 'ko') {
      sit.poss = off;
      const land = landOf(d, sit.spot);
      if (kickLoose(sit, d, off, def, land, KO_TB_SPOT, o)) return sit;
      if (d.res === 'onside') series(sit, off, land);
      // (a kick into the end zone that's returned is played from where the return ends: out to the field, or a TD)
      else if (d.res === 'tb' || (land >= 100 && d.res !== 'ret' && d.res !== 'down')) series(sit, def, KO_TB_SPOT);
      else if (d.res === 'oob') series(sit, def, 100 - (sit.spot + 30)); // NCAA: 30 yards past the kicking team's line (the receivers' 30 from a kick at the 40)
      else if (d.res === 'fc') series(sit, def, Math.max(KO_TB_SPOT, 100 - land)); // a fair catch behind the 25: at the 25
      else { turnover(sit, def, 100 - land + (d.res === 'ret' ? num(d.ryds) : 0), KO_TB_SPOT, 100 - land); if (sit.phase === 'try') o.res = 'td'; }
      return sit;
    }
    if (sit.phase === 'try' || k === 'xp' || k === 'two') {
      sit.poss = off;
      if (k === 'xp' && d.res === 'good') { score(sit, off, 1); o.res = 'good'; }
      if (k === 'two' && d.res === 'good') { score(sit, off, 2); o.res = 'good'; }
      // A blocked kick, or a failed two-point try, the defense returns all the way: 2 points to the defense
      if (d.dret && d.res !== 'good') { score(sit, def, 2); o.res = 'd2'; }
      kickAfter(sit, off);
      return sit;
    }
    // From scrimmage
    if (sit.poss !== off) { sit.poss = off; if (sit.phase !== 'scrim') { sit.phase = 'scrim'; sit.down = 1; sit.dist = Math.min(10, 100 - sit.spot); } }
    const before = { down: sit.down, spot: sit.spot };
    if (k === 'punt') {
      const land = landOf(d, sit.spot);
      // Blocked: the kicking team recovering it plays on from there (a down used: short of the line on 4th, a turnover
      // on downs); the receiving team's ball where it recovered, plus any return
      if (d.res === 'blk' && d.rec === 'off') { o.res = gain(sit, land - sit.spot); return sit; }
      if (kickLoose(sit, d, off, def, land, TB_SPOT, o)) return sit;
      if (d.res === 'tb' || (land >= 100 && d.res !== 'ret')) series(sit, def, TB_SPOT);
      else { turnover(sit, def, 100 - land + (d.res === 'ret' || d.res === 'blk' ? num(d.ryds) : 0), TB_SPOT, 100 - land); if (sit.phase === 'try') o.res = 'td'; }
      return sit;
    }
    if (k === 'fg') {
      if (d.res === 'good') { score(sit, off, 3); kickAfter(sit, off); o.res = 'good'; }
      else if (d.res === 'blk' && d.rec === 'off') o.res = gain(sit, landOf(d, sit.spot) - sit.spot);
      else if (d.res === 'blk' && d.rec === 'def') { const l = landOf(d, sit.spot); turnover(sit, def, 100 - l + num(d.ryds), TB_SPOT, 100 - l); if (sit.phase === 'try') o.res = 'td'; }
      // Short, and returned: from where it was caught (at), as a punt return
      else if (d.res === 'ret') { const l = landOf(d, sit.spot); turnover(sit, def, 100 - l + num(d.ryds), TB_SPOT, 100 - l); if (sit.phase === 'try') o.res = 'td'; }
      else series(sit, def, Math.max(TB_SPOT, 100 - sit.spot));
      return sit;
    }
    if (k === 'int') {
      const caught = 100 - (sit.spot + num(d.air)), at = caught + num(d.ret); // on the defense's yard line
      // Fumbled on the return, and the passing team got it back: its ball (a new series) where it recovered it, plus any return
      if (d.ifum && d.ifum.rec === 'off') turnover(sit, off, 100 - at + num(d.ifum.ret));
      else turnover(sit, def, at, TB_SPOT, caught);
      o.res = sit.phase === 'try' ? 'td' : 'to'; o.third = before.down;
      return sit;
    }
    if (k === 'run' || k === 'pass' || k === 'sack' || k === 'inc') {
      const yds = k === 'inc' ? 0 : num(d.yds), f = d.fum;
      if (f && f.rec === 'def') {
        turnover(sit, def, 100 - (sit.spot + yds) + num(f.ret)); // (recovered in its end zone after the offense's fumble: a touchback)
        o.res = sit.phase === 'try' ? 'td' : 'to';
      } else o.res = gain(sit, yds);
      o.third = before.down;
      return sit;
    }
    return sit;
  };

  // ---- Stats ----
  const LINE = () => ({
    cmp: 0, att: 0, pyds: 0, ptd: 0, pint: 0, plng: 0,         // passing
    car: 0, ryds: 0, rtd: 0, rlng: 0,                        // rushing (a sack is a rush for a loss, as in high school stats)
    rec: 0, cyds: 0, ctd: 0, clng: 0, tgt: 0,                // receiving
    tk: 0, solo: 0, ast: 0, tfl: 0, sk: 0, int: 0, iyds: 0, ff: 0, fr: 0, pbu: 0, blk: 0, dtd: 0, d2: 0,
      // defense. tk: all tackles (solo + assisted); tfl and sk count a half for each of two; dtd: a touchdown on an
      // interception, fumble or blocked kick return; d2: a try returned for 2 points
    fum: 0, fuml: 0,                                         // fumbles, and fumbles lost
    fgm: 0, fga: 0, fglng: 0, xpm: 0, xpa: 0,                // kicking
    pn: 0, pnyds: 0, pnlng: 0,                               // punting
    kr: 0, kryds: 0, pr: 0, pryds: 0, rettd: 0,              // returns
    two: 0                                                   // two-point tries made
  });
  const TEAM = () => ({ fd: 0, fdr: 0, fdp: 0, fdpen: 0, car: 0, ryds: 0, cmp: 0, att: 0, pyds: 0, pint: 0, fum: 0, fuml: 0,
    pen: 0, penyds: 0, d3: 0, c3: 0, d4: 0, c4: 0, pn: 0, pnyds: 0, sk: 0, plays: 0,
    tg3: 0 });                                               // tg3: yards to go on third downs, all told (average: tg3 / d3)
  const emptyTally = () => ({ players: { home: {}, away: {} }, team: { home: TEAM(), away: TEAM() }, scoring: [] });
  const lineOf = (tal, side, id) => { if (!id || id === 'team') return null; return tal.players[side][id] || (tal.players[side][id] = LINE()); };
  const add = (L, k, v) => { if (L) L[k] += v; };
  const long = (L, k, v) => { if (L && v > L[k]) L[k] = v; };

  // Counts one play into tal. before / after: the situation around it; out: what apply() said happened.
  const count = (tal, e, before, after, out) => {
    if (e.type !== 'play') return;
    const d = dataOf(e), k = d.k, off = e.side, def = other(off), T = tal.team[off], P = (side, id) => lineOf(tal, side, id);
    const scrim = ['run', 'pass', 'inc', 'sack', 'int'].includes(k);
    if (scrim) {
      T.plays++;
      if (out.res === 'first' || (out.res === 'td' && before.phase === 'scrim' && !(d.fum && d.fum.rec === 'def') && k !== 'int')) {
        T.fd++; if (k === 'run' || k === 'sack') T.fdr++; else T.fdp++;
      }
      const conv = (out.res === 'first' || (out.res === 'td' && k !== 'int' && !(d.fum && d.fum.rec === 'def')));
      if (before.down === 3) { T.d3++; T.tg3 += Math.max(0, num(before.dist)); if (conv) T.c3++; }
      if (before.down === 4) { T.d4++; if (conv) T.c4++; }
    }
    const yds = num(d.yds);
    const scoredTd = out.res === 'td' || (after.phase === 'try' && before.phase !== 'try');
    // Who it's for: the team with the ball for the try, or the one that scored six (an overtime TD by the defense ends it)
    const tdFor = s => after.poss === s || after.sc[s] - before.sc[s] === 6;
    // A tackle: one tackler a solo, two an assist each (a tackle behind the line: a tackle for loss, halved for two)
    const tackle = (side, a, b, loss) => {
      const who = [a, b].filter(x => x && x !== 'team'); if (!who.length) return;
      for (const id of who) { const L = P(side, id); add(L, 'tk', 1); add(L, who.length > 1 ? 'ast' : 'solo', 1); if (loss) add(L, 'tfl', 1 / who.length); }
    };
    // A lateral: lat took it latyds more (in the play's yards); the TD is his
    const latY = d.lat ? num(d.latyds) : 0, LP = side => d.lat ? P(side, d.lat) : null;
    if (k === 'run' || k === 'sack') {
      const r = k === 'run' ? d.by : d.qb, L = P(off, r);
      add(L, 'car', 1); add(L, 'ryds', yds - latY); long(L, 'rlng', yds - latY); T.car++; T.ryds += yds;
      if (k === 'run' && d.lat) { add(LP(off), 'ryds', latY); long(LP(off), 'rlng', latY); }
      if (k === 'sack') {
        const who = [d.by, d.ast].filter(x => x && x !== 'team');
        for (const id of who) add(P(def, id), 'sk', 1 / who.length);
        tackle(def, d.by, d.ast, true); tal.team[def].sk++;
      } else tackle(def, d.tk, d.ast, yds < 0);
      if (scoredTd && tdFor(off)) add(k === 'run' && d.lat ? LP(off) : L, 'rtd', 1);
    }
    if (k === 'pass') {
      const Q = P(off, d.qb), R = P(off, d.to);
      add(Q, 'cmp', 1); add(Q, 'att', 1); add(Q, 'pyds', yds); long(Q, 'plng', yds);
      add(R, 'rec', 1); add(R, 'tgt', 1); add(R, 'cyds', yds - latY); long(R, 'clng', yds - latY);
      if (d.lat) add(LP(off), 'cyds', latY);
      T.cmp++; T.att++; T.pyds += yds;
      tackle(def, d.tk, d.ast, yds < 0);
      if (scoredTd && tdFor(off)) { add(Q, 'ptd', 1); add(d.lat ? LP(off) : R, 'ctd', 1); }
    }
    if (k === 'inc') { add(P(off, d.qb), 'att', 1); add(P(off, d.to), 'tgt', 1); T.att++; if (d.pbu) add(P(def, d.pbu), 'pbu', 1); }
    if (k === 'int') {
      add(P(off, d.qb), 'att', 1); add(P(off, d.qb), 'pint', 1); T.att++; T.pint++;
      const D = P(def, d.by); add(D, 'int', 1); add(D, 'iyds', num(d.ret) - latY); if (d.lat) add(LP(def), 'iyds', latY);
      if (scoredTd && tdFor(def)) add(d.lat ? LP(def) : D, 'dtd', 1);
      if (!d.ifum) tackle(off, d.rtk, null, false);
      // Fumbled on the return: the interceptor's fumble (lost when the passing team got it back)
      if (d.ifum) {
        const lost = d.ifum.rec === 'off', Dt = tal.team[def], who = d.lat || d.by;
        add(P(def, who), 'fum', 1); Dt.fum++; add(P(off, d.ifum.ff), 'ff', 1);
        if (lost) { add(P(def, who), 'fuml', 1); Dt.fuml++; add(P(off, d.ifum.rby), 'fr', 1); if (scoredTd && tdFor(off)) add(P(off, d.ifum.rby), 'dtd', 1); }
      }
    }
    if (d.fum && (k === 'run' || k === 'pass' || k === 'sack')) {
      const who = d.fum.by || d.lat || (k === 'pass' ? d.to : k === 'sack' ? d.qb : d.by), lost = d.fum.rec === 'def';
      add(P(off, who), 'fum', 1); T.fum++; add(P(def, d.fum.ff), 'ff', 1);
      if (lost) { add(P(off, who), 'fuml', 1); T.fuml++; add(P(def, d.fum.rby), 'fr', 1); if (scoredTd && tdFor(def)) add(P(def, d.fum.rby), 'dtd', 1); }
      else if (d.fum.rby) add(P(off, d.fum.rby), 'fr', 1);
    }
    if (k === 'punt') {
      const L = P(off, d.by), py = d.res === 'blk' ? 0 : d.res === 'tb' ? 100 - before.spot : landOf(d, before.spot) - before.spot; add(L, 'pn', 1); add(L, 'pnyds', py); long(L, 'pnlng', py); T.pn++; T.pnyds += py;
      if (d.res === 'ret') { const R = P(def, d.ret); add(R, 'pr', 1); add(R, 'pryds', num(d.ryds) - latY); if (d.lat) add(LP(def), 'pryds', latY);
        if (scoredTd && tdFor(def)) add(d.lat ? LP(def) : R, 'rettd', 1); tackle(off, d.rtk, d.rast, false); }
    }
    // A kick muffed or a return fumbled: the receiver's fumble (lost when the kickers recover), forced by, recovered by
    if ((k === 'punt' || k === 'ko') && (d.res === 'muff' || (d.res === 'ret' && d.rfum))) {
      const f = d.res === 'muff' ? { rec: d.rec, rby: d.rby } : d.rfum, lost = f.rec === 'off', Rt = tal.team[def];
      const fb = d.lat || d.ret;
      add(P(def, fb), 'fum', 1); Rt.fum++;
      if (lost) { add(P(def, fb), 'fuml', 1); Rt.fuml++; add(P(off, f.rby), 'fr', 1); if (scoredTd && tdFor(off)) add(P(off, f.rby), 'dtd', 1); }
      add(P(off, f.ff), 'ff', 1);
    }
    if (k === 'ko' && d.res === 'ret') { const R = P(def, d.ret); add(R, 'kr', 1); add(R, 'kryds', num(d.ryds) - latY); if (d.lat) add(LP(def), 'kryds', latY);
      if (scoredTd && tdFor(def)) add(d.lat ? LP(def) : R, 'rettd', 1); tackle(off, d.rtk, d.rast, false); }
    // A missed field goal returned: a return (as a punt return) and its TD
    if (k === 'fg' && d.res === 'ret') { const R = P(def, d.ret); add(R, 'pr', 1); add(R, 'pryds', num(d.ryds)); if (scoredTd && tdFor(def)) add(R, 'rettd', 1); }
    // A blocked kick: the blocker, and a touchdown for whoever took it back
    if ((k === 'punt' || k === 'fg' || k === 'xp') && d.res === 'blk') {
      add(P(def, d.blkBy), 'blk', 1);
      if (d.rec === 'def' && scoredTd && tdFor(def)) add(P(def, d.ret), 'dtd', 1);
    }
    if ((k === 'xp' || k === 'two') && d.dret) add(P(def, d.dby), 'd2', 1);
    if (k === 'fg') { const L = P(off, d.by); add(L, 'fga', 1); if (d.res === 'good') { add(L, 'fgm', 1); long(L, 'fglng', num(d.dist)); } }
    if (k === 'xp') { const L = P(off, d.by); add(L, 'xpa', 1); if (d.res === 'good') add(L, 'xpm', 1); }
    if (k === 'two' && d.res === 'good') { add(P(off, d.by), 'two', 1); if (d.how === 'pass') add(P(off, d.to), 'two', 1); }
    if (k === 'pen') {
      const on = d.pen === 'home' || d.pen === 'away' ? d.pen : off;
      // (offsetting fouls: one on each team, no yards)
      if (d.name === 'Offsetting fouls') for (const s of SIDES) tal.team[s].pen++;
      else { tal.team[on].pen++; tal.team[on].penyds += Math.abs(out.pen || 0); }
      if (out.res === 'first') tal.team[other(on)].fdpen++, tal.team[other(on)].fd++;
    }
  };

  // Replays every event: { sit, tal, plays: [{ e, before, after, out }] } (plays: each event with the situation around it)
  const replay = (meta, events) => {
    const sit = newSit(), tal = emptyTally(), plays = [];
    for (const e of events || []) {
      const before = clone(sit), out = {};
      apply(meta, sit, e, out);
      const after = clone(sit);
      count(tal, e, before, after, out);
      const scored = SIDES.some(s => after.sc[s] !== before.sc[s]);
      if (scored) tal.scoring.push({ e, before, after, side: after.sc.home !== before.sc.home ? 'home' : 'away' });
      plays.push({ e, before, after, out });
    }
    return { sit, tal, plays };
  };

  // ---- Words ----
  const ORD = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th' };
  const goal = sit => sit.spot + sit.dist >= 100;
  // "2nd & 7", "1st & Goal", "Kickoff", "Extra point"
  const ddText = sit => sit.phase === 'end' ? '' : sit.phase === 'ko' ? (sit.spot === FREE_SPOT ? 'Free kick' : 'Kickoff') : sit.phase === 'try' ? (otNum(sit.q) >= 2 ? 'Two-point try' : 'Extra point')
    : !sit.poss ? '' : (ORD[sit.down] || sit.down + 'th') + ' & ' + (goal(sit) ? 'Goal' : sit.dist < 1 ? 'Inches' : sit.dist);
  // The ball's spot in words: "FBCA 34" (the side of the field it's on), or "50"
  const spotText = (sit, names) => {
    if (!sit.poss) return '';
    const s = sit.spot;
    return s === 50 ? '50' : s < 50 ? names[sit.poss] + ' ' + s : names[other(sit.poss)] + ' ' + (100 - s);
  };
  const qName = q => ({ '1Q': '1st', '2Q': '2nd', '3Q': '3rd', '4Q': '4th', OT: 'OT' }[q] || q);
  const nextQ = q => QUARTERS[Math.min(QUARTERS.length - 1, QUARTERS.indexOf(q) + 1)] || '2Q';
  const PEN_NAMES = ['False start', 'Offside', 'Encroachment', 'Holding', 'Pass interference', 'Personal foul', 'Roughing the passer', 'Facemask',
    'Delay of game', 'Illegal formation', 'Illegal motion', 'Illegal block', 'Clipping', 'Unsportsmanlike conduct', 'Illegal procedure', 'Kick-catch interference',
    'Intentional grounding', 'Illegal forward pass', 'Too many players', 'Illegal use of hands', 'Block in the back', 'Horse collar', 'Targeting',
    'Roughing the kicker', 'Running into the kicker', 'Chop block', 'Tripping', 'Offsetting fouls', 'Other'];
  // Most-used yards, whether it's an automatic first down (on the defense), and a loss of down (on the offense), for
  // each penalty name. Offsetting fouls: no yards, the down is played again.
  const PEN_DEFAULT = { 'False start': [5], Offside: [5], Encroachment: [5], Holding: [10], 'Pass interference': [15, true], 'Personal foul': [15, true],
    'Roughing the passer': [15, true], Facemask: [15, true], 'Delay of game': [5], 'Illegal formation': [5], 'Illegal motion': [5], 'Illegal block': [10],
    Clipping: [15], 'Unsportsmanlike conduct': [15], 'Illegal procedure': [5], 'Kick-catch interference': [15],
    'Intentional grounding': [5, false, true], 'Illegal forward pass': [5, false, true], 'Too many players': [5], 'Illegal use of hands': [10],
    'Block in the back': [10], 'Horse collar': [15, true], Targeting: [15, true], 'Roughing the kicker': [15, true], 'Running into the kicker': [5],
    'Chop block': [15, true], Tripping: [10], 'Offsetting fouls': [0], Other: [5] };
  const RES_WORDS = { ret: 'returned', fc: 'fair catch', tb: 'touchback', oob: 'out of bounds', down: 'downed', blk: 'blocked', muff: 'muffed', onside: 'onside, recovered by the kicking team' };

  // A play in words. who(side, id): a player's name ("#7 J. Ellis"). names: the teams' names.
  const describe = (e, before, after, who, names) => {
    const d = dataOf(e), off = e.side, def = other(off), y = n => { n = num(n); return n === 1 || n === -1 ? n + ' yard' : n + ' yards'; };
    const W = (side, id) => id && id !== 'team' ? who(side, id) : '';
    // (six points: an overtime touchdown by the defense ends the game, so no try follows it)
    const tdSide = SIDES.find(s => after.sc[s] - before.sc[s] === 6);
    const tdNote = after.phase === 'try' && before.phase !== 'try' ? ', TOUCHDOWN ' + names[after.poss] : tdSide ? ', TOUCHDOWN ' + names[tdSide] : '';
    // (a safety for either team: the defense's, or the kicking team's when a returner is downed in his own end zone)
    const safNote = before.phase !== 'try' && after.phase === 'ko' && SIDES.some(s => after.sc[s] - before.sc[s] === 2) ? ', SAFETY' : '';
    const lat = side => d.lat ? ', lateral to ' + (W(side, d.lat) || 'a teammate') + (num(d.latyds) ? ' (' + y(d.latyds) + ' after it)' : '') : '';
    const ifum = () => {
      if (!d.ifum) return ''; const f = d.ifum;
      return ', fumbled' + (f.ff ? ' (forced by ' + W(off, f.ff) + ')' : '') + ', recovered by ' + (f.rec === 'off'
        ? (W(off, f.rby) || names[off]) + (num(f.ret) ? ' and returned ' + y(f.ret) : '') : names[def]);
    };
    const both = (side, a, b) => [W(side, a), W(side, b)].filter(Boolean).join(' and ');
    const fum = () => {
      if (!d.fum) return ''; const f = d.fum;
      return ', fumbled' + (f.ff ? ' (forced by ' + W(def, f.ff) + ')' : '')
        + (f.rec === 'def' ? ', recovered by ' + (W(def, f.rby) || names[def]) + (num(f.ret) ? ' and returned ' + y(f.ret) : '') : ', recovered by ' + (W(off, f.rby) || names[off]));
    };
    const tk = () => d.tk ? ' (tackle by ' + both(def, d.tk, d.ast) + ')' : '';
    const rtk = () => d.rtk ? ' (tackle by ' + both(off, d.rtk, d.rast) + ')' : '';
    // "the FBCA 12", but "The Woodlands 12" for a team whose name has its own The
    const the = name => /^the\s/i.test(name || '') ? name : 'the ' + name;
    // Where a kick came down: "the FBCA 12", "the 50", "the end zone" (at: the receiving team's yard line)
    const kickAt = () => d.at == null ? '' : ' to ' + (num(d.at) <= 0 ? 'the end zone' : num(d.at) === 50 ? 'the 50' : num(d.at) < 50 ? the(names[def]) + ' ' + num(d.at) : the(names[off]) + ' ' + (100 - num(d.at)));
    const blocked = () => 'BLOCKED' + (d.blkBy ? ' by ' + W(def, d.blkBy) : '') + (d.rec === 'off' ? ', recovered by ' + names[off] : d.rec === 'def' ? ', recovered by ' + (W(def, d.ret) || names[def]) + (num(d.ryds) ? ' and returned ' + y(d.ryds) : '') : '');
    const dret = () => d.dret ? ', returned' + (d.dby ? ' by ' + W(def, d.dby) : '') + ' for 2 points ' + names[def] : '';
    const kickFum = () => {
      if (d.res === 'muff') return 'muffed' + (d.ret ? ' by ' + W(def, d.ret) : '') + ', recovered by ' + (d.rec === 'off' ? W(off, d.rby) || names[off]
        : names[def] + (num(d.ryds) ? ' and returned ' + y(d.ryds) : ''));
      if (!d.rfum) return '';
      const f = d.rfum;
      return ', fumbled' + (f.ff ? ' (forced by ' + W(off, f.ff) + ')' : '') + ', recovered by ' + (f.rec === 'off'
        ? (W(off, f.rby) || names[off]) + (num(f.ret) ? ' and returned ' + y(f.ret) : '') : names[def]);
    };
    const kickRes = () => d.res === 'muff' ? kickFum() : d.res === 'ret' ? 'returned ' + y(d.ryds) + (d.ret ? ' by ' + W(def, d.ret) : '') + lat(def) + (d.rfum ? '' : rtk()) + kickFum() : RES_WORDS[d.res] || '';
    // Turned over on downs: the other team has the ball after a play with no turnover or score
    const downsNote = before.phase === 'scrim' && after.phase === 'scrim' && after.poss !== before.poss && !(d.fum && d.fum.rec === 'def') ? ', turnover on downs' : '';
    const gainY = n => num(n) < 0 ? 'a loss of ' + y(-num(n)) : y(n);
    if (e.type === 'per') return 'Start of the ' + (/OT$/.test(d.q) ? (d.q === 'OT' ? 'overtime' : d.q) : qName(d.q) + ' quarter');
    if (e.type === 'to') return 'Timeout ' + names[e.side];
    if (e.type === 'fix' && Object.keys(d).filter(k => k !== 'sit').join() === 'poss' && after.phase === 'ko') return names[after.poss] + ' to kick off';
    if (e.type === 'fix') return 'Situation set: ' + (after.poss ? names[after.poss] + ' ball, ' + ddText(after) + (after.phase === 'scrim' ? ' at ' + spotText(after, names) : '') : '') + ' · ' + names.home + ' ' + after.sc.home + ', ' + names.away + ' ' + after.sc.away;
    switch (d.k) {
      case 'run': return (W(off, d.by) || names[off]) + ' rush for ' + gainY(d.yds) + lat(off) + tk() + fum() + tdNote + safNote + downsNote;
      case 'pass': return (W(off, d.qb) || names[off]) + ' pass complete to ' + (W(off, d.to) || 'a receiver') + ' for ' + gainY(d.yds) + lat(off) + tk() + fum() + tdNote + safNote + downsNote;
      case 'inc': return (W(off, d.qb) || names[off]) + ' pass incomplete' + (d.to ? ' intended for ' + W(off, d.to) : '') + (d.pbu ? ', broken up by ' + W(def, d.pbu) : '') + downsNote;
      case 'sack': return (W(off, d.qb) || names[off]) + ' sacked' + (d.by ? ' by ' + both(def, d.by, d.ast) : '') + ' for a loss of ' + y(Math.abs(num(d.yds))) + fum() + safNote + downsNote;
      case 'int': return (W(off, d.qb) || names[off]) + ' pass intercepted by ' + (W(def, d.by) || names[def]) + (num(d.ret) ? ', returned ' + y(d.ret) : '') + lat(def) + (d.ifum ? ifum() : rtk()) + tdNote + safNote;
      case 'punt': return (W(off, d.by) || names[off]) + ' punt ' + (d.res === 'blk' ? blocked() + safNote + (d.rec === 'off' ? downsNote : '') : y(d.res === 'tb' ? 100 - before.spot : landOf(d, before.spot) - before.spot) + kickAt() + ', ' + kickRes() + safNote) + tdNote;
      case 'ko': return (W(off, d.by) || names[off]) + (before.spot === FREE_SPOT ? ' free kick' : ' kickoff')
        + (d.at != null && d.res !== 'tb' && d.res !== 'oob' ? kickAt() : num(d.yds) ? ' ' + y(d.yds) : '') + ', ' + kickRes() + tdNote + safNote;
      case 'fg': return (W(off, d.by) || names[off]) + ' ' + num(d.dist) + '-yard field goal ' + (d.res === 'good' ? 'is GOOD' : d.res === 'blk' ? blocked() + tdNote + (d.rec === 'off' ? downsNote : '')
        : d.res === 'ret' ? 'no good, short and returned ' + y(d.ryds) + (d.ret ? ' by ' + W(def, d.ret) : '') + tdNote + safNote : 'no good');
      case 'xp': return (W(off, d.by) || names[off]) + ' extra point kick ' + (d.res === 'good' ? 'is GOOD' : d.res === 'blk' ? blocked() : 'no good') + dret();
      case 'two': return 'Two-point try: ' + (d.how === 'pass' ? (W(off, d.by) || names[off]) + ' pass to ' + (W(off, d.to) || 'a receiver') : (W(off, d.by) || names[off]) + ' rush') + (d.res === 'good' ? ', GOOD' : ', no good') + dret();
      case 'pen': { const on = d.pen === 'home' || d.pen === 'away' ? d.pen : off;
        const onOff = on === (before.poss || off), scrimPen = before.phase === 'scrim';
        if (d.name === 'Offsetting fouls') return 'Offsetting fouls, the down is played again';
        return 'Penalty ' + names[on] + ': ' + (d.name || 'penalty') + ', ' + y(Math.abs(num(d.yds))) + (d.first && scrimPen && !onOff ? ', automatic first down' : '') + (d.lod && scrimPen && onOff ? ', loss of down' : ''); }
      case 'saf': return 'Safety, 2 points ' + names[def];
    }
    return 'Play';
  };
  // A scoring play's kind, for the scorebug and the scoring summary: 'TD', 'FG', 'XP', '2PT', 'SAF' or ''
  const scoreKind = (before, after, e) => {
    const d = dataOf(e), pts = SIDES.reduce((a, s) => a + after.sc[s] - before.sc[s], 0);
    if (pts === 6) return 'TD'; if (pts === 3) return 'FG'; if (pts === 1) return 'XP';
    if (pts === 2) return d.k === 'two' || d.k === 'xp' ? '2PT' : 'SAF';
    return '';
  };

  // Positions a roster line can end with ("7 Jordan Ellis WR")
  const POSITIONS = ['QB', 'RB', 'FB', 'HB', 'TB', 'WR', 'SB', 'TE', 'OL', 'LT', 'LG', 'C', 'RG', 'RT', 'OT', 'OG', 'DL', 'DE', 'DT', 'NT', 'NG', 'LB', 'ILB', 'OLB', 'MLB',
    'DB', 'CB', 'S', 'FS', 'SS', 'K', 'P', 'LS', 'KR', 'PR', 'ATH'];
  const api = { otNum, POSITIONS, SIDES, other, clone, dataOf, QUARTERS, PEN_NAMES, PEN_DEFAULT, newSit, apply, replay, ddText, spotText, qName, nextQ, describe, scoreKind, goal, LINE };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.EotaFootball = api;
})(typeof window !== 'undefined' ? window : globalThis);

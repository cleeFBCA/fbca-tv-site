/*
  crew-reminders.js: reminds the stat crew to press Final when a game ends, and New Game before the next one.
  The box score on fbca.tv needs both, most of all on a doubleheader day (girls, then boys, on the same stat keeper).

  Loaded by each stat keeper page (basketball, soccer, baseball and softball, volleyball, football). It only reminds:
  its buttons open the page's own Final and New Game steps, which ask first. It never starts, ends or clears anything.

  The top half is the rules: plain functions of the game, the schedule and the time (tests/crew-reminders.test.mjs).
  Which scheduled game the loaded game is follows boxscore/live.js (owner, scheduleFor): keep the two alike.
  The bottom half, start(), shows the reminder in the page's notice slot, whose space is always kept, so nothing moves.

  Game clocks: only the clock the scorebug shares counts, and only while it keeps checking in. With no clock to go on,
  the reminder waits for QUIET_MS with no play in the last period.
*/
(() => {
  const MIN = 60000;
  // Longer than an injury, a timeout or the break before overtime, and shorter than the 30 minutes after which
  // fbca.tv takes an unfinished game as over (LULL_MS in boxscore/live.js), so the crew is asked first.
  const QUIET_MS = 20 * MIN;
  const AHEAD_MS = 60 * MIN;       // the next game is close from an hour before its start
  const BEGUN_MS = 30 * MIN;       // to half an hour after it
  const LEAD_MS = 120 * MIN;       // stats from 2 hours before a start count as that game's (STATS_LEAD_MS in live.js)
  const CLOCK_LIVE_MS = 150000;    // the scorebug checks in about once a minute; silent this long, its clock is old

  // ---------- The schedule ----------
  const sportOf = g => ['soccer', 'basketball', 'softball', 'baseball', 'volleyball', 'football'].find(s => new RegExp(s, 'i').test(g.sport || '')) || '';
  const isOff = g => /^(cancell?ed|postponed)$/i.test(g.status || '');
  const startOf = g => Date.parse(g.start);
  const fmt = (opts, locale = 'en-US') => new Intl.DateTimeFormat(locale, { timeZone: 'America/Chicago', ...opts });
  const dayFmt = fmt({ year: 'numeric', month: '2-digit', day: '2-digit' }), timeFmt = fmt({ hour: 'numeric', minute: '2-digit' });
  const dayOf = ms => dayFmt.format(ms);                                           // the day in Central time
  const timeText = ms => timeFmt.format(ms).replace(/\s*[AP]M$/i, '');             // "7:00", in Central time
  const ofSport = (games, sport) => (Array.isArray(games) ? games : [])
    .filter(g => g && sportOf(g) === sport && !isOff(g) && isFinite(startOf(g))).sort((a, b) => startOf(a) - startOf(b));
  // " vs St. Joseph Victoria", or nothing while the opponent isn't known
  const vsOf = g => {
    const opp = String(g.opponent || '').replace(/\s+High School\b|\s+School$/i, '').trim();
    return opp && !/^tb[ad]$/i.test(opp) ? (g.homeAway === 'away' ? ' at ' : ' vs ') + opp : '';
  };

  // ---------- The loaded game: { sport, meta, events, score: { home, away }, period, decided, finalHere } ----------
  // decided: the page's engine says it's won. finalHere: Final can be pressed on this page (else it's on the scorebug).
  const lastPlay = g => Math.max(0, ...g.events.map(e => e.at || 0));
  const recorded = g => Math.max(g.meta.startedAt || 0, g.meta.liveAt || 0, lastPlay(g));
  const isFinal = g => g.meta.status === 'final';
  const tied = g => g.score.home === g.score.away;

  // The scheduled game this one is, among that day's: the one whose start is closest to when it was started
  // (New Game, or Start the game if later; else its first play), leaving out anything from before that day's games.
  const ownerOf = (games, g, day) => {
    const today = ofSport(games, g.sport).filter(x => dayOf(startOf(x)) === day);
    if (!today.length) return null;
    const first = startOf(today[0]) - LEAD_MS;
    const started = Math.max(...[g.meta.startedAt, g.meta.liveAt].filter(t => t >= first), 0);
    const plays = Math.min(...g.events.map(e => e.at || 0).filter(t => t >= first));
    // New Game can be pressed early, after the first game: with no "Start the game", a first play from 10 minutes before a
    // later game's start says it's that one (as boxscore/live.js owner)
    const late = !(g.meta.liveAt >= first) && isFinite(plays) ? today.filter(x => startOf(x) - 10 * 60000 <= plays).pop() : null;
    // (or the first game starting late: the team's saved label says, else New Game pressed before the first game's start does)
    if (late && late !== today[0]) {
      const said = [...new Set((JSON.stringify([g.meta.saved, g.meta.names]).match(/\b(girls|boys)\b/gi) || []).map(x => x.toLowerCase()))], its = said.length === 1 ? today.filter(x => String(x.sport).toLowerCase().includes(said[0])) : [];
      if (its.length === 1) return its[0];
      if (g.meta.startedAt > startOf(today[0])) return late;
    }
    const at = started || plays;
    if (!isFinite(at)) return null;
    return today.reduce((a, b) => Math.abs(startOf(b) - at) < Math.abs(startOf(a) - at) ? b : a);
  };
  // Whether the loaded game is from before the scheduled game `next`
  const isEarlier = (games, g, next) => {
    const start = startOf(next), rec = recorded(g);
    if (rec < start - LEAD_MS) return true;
    if (isFinal(g) && rec < start) return true;   // over before this one began
    const own = ownerOf(games, g, dayOf(start));
    return !!own && startOf(own) < start;
  };

  // ---------- Is the game over? ----------
  // The shared clock: { live: the scorebug is checking in, run, left: time left in the period }. null with no clock.
  const clockOf = (g, now) => {
    const m = g.meta, c = m.clock;
    if (g.sport === 'soccer' && g.period === 'SO') return null;   // no match clock in a shootout
    if (!c || !(c.base || c.run || m.clockSrc === 'scorebug')) return null;
    const ran = c.run ? Math.max(0, now - (c.startedAt || now)) : 0;
    const len = (/^OT/.test(g.period) ? m.otMin || 10 : m.halfMin || 40) * MIN; // soccer counts up
    return { live: m.clockSrc === 'scorebug' && now - (m.clockAt || 0) < CLOCK_LIVE_MS, run: !!c.run, left: g.sport === 'soccer' ? len - (c.base || 0) - ran : (c.base || 0) - ran };
  };
  const timeLeft = (g, now) => { const c = clockOf(g, now); return !!c && c.live && (c.run || c.left > 0); };
  const quiet = (g, now) => { const at = lastPlay(g); return at > 0 && now - at >= QUIET_MS; };

  // Football's clock at 0:00 with sharing stopped since: the scorebug was put on FINAL, and isn't on the stat keeper's
  // quarter any more. (Not a 0:00 left from the quarter before: it was shared after this quarter started.)
  const ranOut = g => { const c = g.meta.clock, q = Math.max(0, ...g.events.filter(e => e.type === 'per').map(e => e.at || 0)); return !!c && !c.run && !((c.base || 0) > 0) && (g.meta.clockAt || 0) > Math.max(q, lastPlay(g) - 5 * MIN); };
  // A stopped clock as good as out: under a second, or under a minute with nothing going on (stopped at 0:00.4, or 39:58)
  const asGoodAsOut = (g, c, now) => !c.run && (c.left < 1000 || (c.left < MIN && quiet(g, now)));

  // Baseball and softball: decided once the visitors have batted in the last inning with the home team ahead, the home
  // team takes the lead in the last inning or later (a walk-off), or the last inning (or an extra one) ends with a leader.
  // Or by TAPPS's run rules: 15 ahead after 3 innings, or 10 after 5, half an inning sooner for the home team.
  const ruled = (lead, inn) => lead >= 15 && inn >= 3 || lead >= 10 && inn >= 5;
  const ballOver = (meta, sit, events) => {
    const last = (meta && meta.innings) || 7, h = sit.score.home, a = sit.score.away;
    if (h === a) return false;
    if (!sit.top) return h > a && (sit.inn >= last || ruled(h - a, sit.inn));
    if (sit.inn <= last && !ruled(Math.abs(h - a), sit.inn - 1)) return false;
    // The top of an extra inning (or one a run rule means isn't played) with a leader: over only if nothing has happened since the last out (data.lob)
    const e = [...events].reverse().find(x => x.type === 'pa' || x.type === 'br' || x.type === 'pitch' || (x.type === 'fix' && !(x.data && x.data.what)));
    return !!(e && e.data && e.data.lob != null);
  };

  // null, or why it looks over: 'clock' (the shared clock ran out), 'won' (the engine), 'quiet' (no play for QUIET_MS)
  const looksOver = (g, now) => {
    if (!g.events.length || g.meta.practice || isFinal(g) || g.meta.status === 'half') return null;
    if (g.sport === 'volleyball') return g.decided ? 'won' : null;
    // (a time limit or the weather can end one early: a long quiet spell, then)
    if (g.sport === 'baseball' || g.sport === 'softball') return g.decided ? 'won' : !tied(g) && quiet(g, now) ? 'quiet' : null;
    const p = g.period, c = clockOf(g, now);
    if (g.sport === 'football' && /OT$/.test(p)) return g.decided ? 'won' : null;
    if (g.sport === 'soccer') {
      if (!/^(2H|OT[12]|SO)$/.test(p)) return null;
      if (p === 'SO') return quiet(g, now) ? 'quiet' : null;
      // After the first overtime comes the second, so its clock running out ends nothing
      if (c && c.live) return p !== 'OT1' && asGoodAsOut(g, c, now) ? 'clock' : null;
    } else {
      if (!/^(4Q|OT\d*)$/.test(p) || tied(g)) return null;
      if (g.sport === 'football' && !(c && c.live) && ranOut(g)) return 'clock';
      if (c && c.live) return asGoodAsOut(g, c, now) ? 'clock' : null;
    }
    if (c && c.run && c.left > 0) return null;    // a clock running by hand, with time left: still playing
    return quiet(g, now) ? 'quiet' : null;
  };

  // ---------- What to remind the crew of, if anything ----------
  // → { key, acts: ['final' | 'new'], and the words, in order: head, sport, vs, text }. vs, the opponent, is left out on
  // a phone, where there's no room (a screen reader still reads it). The key changes when something meaningful does,
  // which is when a reminder put away with Not yet comes back.
  const remind = (g, games, now) => {
    if (!g || !g.meta) return null;
    const m = g.meta, id = m.gameId, why = looksOver(g, now), word = g.sport === 'volleyball' ? 'match' : 'game';
    const last = g.events[g.events.length - 1];
    const overKey = why ? [g.period, g.score.home, g.score.away, why === 'clock' ? '' : last.id].join() : '';
    // A game with nothing in it yet is the next game already (a practice isn't)
    const fresh = !g.events.length && !m.liveAt && !isFinal(g) && !m.practice;
    const near = ofSport(games, g.sport).filter(x => now >= startOf(x) - AHEAD_MS && now <= startOf(x) + BEGUN_MS);
    const next = fresh ? null : near.find(x => m.practice || isEarlier(games, g, x));
    if (next) {
      const start = startOf(next), begun = now >= start;
      const out = { head: 'The next game ' + (begun ? 'started' : 'starts') + ' at ' + timeText(start), sport: ' (' + next.sport, vs: vsOf(next), key: ['new', id, next.id || next.start, begun].join() };
      if (m.practice) return { ...out, text: '): this is a practice, so press New Game.', acts: ['new'] };
      if (isFinal(g)) return { ...out, text: '): press New Game.', acts: ['new'] };
      // Not final. Said only when it isn't still being played: it looks over, it's from earlier, or it has gone quiet (with
      // the clock stopped, whatever time was left on it: a scorebug left open keeps saying so all night).
      const c = clockOf(g, now);
      if (why || recorded(g) < start - LEAD_MS || (quiet(g, now) && !(c && c.live && c.run) && m.status !== 'half')) {
        return { ...out, key: ['first', id, next.id || next.start, begun, overKey].join(),
          text: g.finalHere ? '): mark this one Final first.' : '): press Final on the scorebug first.',
          // The scorebug is off: its Final can't be pressed, so the way on is New Game (which saves this one)
          acts: g.finalHere ? ['final'] : c && c.live ? [] : ['new'] };
      }
      return null;
    }
    if (!why) return null;
    const key = ['final', id, overKey].join();
    const ask = g.finalHere ? 'mark it Final' : 'press Final on the scorebug';
    if (tied(g)) return { key, head: 'This ' + word + ' looks over, tied ' + g.score.home + '-' + g.score.away, text: ': ' + ask + ', unless there\'s overtime or a shootout.', acts: g.finalHere ? ['final'] : [] };
    return { key, head: 'This ' + word + ' looks over', text: ': ' + ask + (g.finalHere ? '?' : '.'), acts: g.finalHere ? ['final'] : [] };
  };

  const wordsOf = r => r.head + (r.sport || '') + (r.vs || '') + r.text;

  // ---------- On the page ----------
  /* start({
       game()     the loaded game (above), or null
       live()     whether the page is connected to the stat keeper
       final()    the page's own Final (not on basketball: its Final is on the scorebug)
     })
     The page has <div class="notice"> on its Plays tab with #playsWarn first in it, and its New game card on Setup. */
  const start = ({ game, live, final }) => {
    const slot = document.querySelector('.notice'); if (!slot) return null;
    const SETTLE_MS = 2000;   // a reminder shows once it has held true this long
    const HANDS_OFF_MS = 1000; // nothing changes while a finger is down, or this soon after a tap
    const REFRESH_MS = 10 * MIN, RETRY_MS = MIN;
    const LS = 'eota-crew-notyet';
    const css = document.createElement('style');
    css.textContent = `
      .notice .crew { display: flex; align-items: center; flex-wrap: nowrap; gap: 8px; width: 100%; height: 100%; min-height: 0; margin: 0; padding: 1px 10px; border: 1px solid var(--wait); border-radius: 10px; }
      .notice .crew[hidden], .notice.reminding > .gostart, #playsWarn:not([hidden]) ~ .crew { display: none !important; }
      .notice .crew .gs-text { flex: 1 1 auto; min-width: 0; font-size: 14px; line-height: 1.25; color: var(--chalk); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
      .notice .crew .gs-text b { color: var(--wait); }
      .notice .crew button { min-height: 40px; padding: 4px 14px; flex: 0 0 auto; }
      .crew-say { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
      /* On another tab: a dot on Plays, where the reminder is */
      .crew-waiting .tabs button[data-tab="plays"]:not(.on)::after { content: ''; display: inline-block; width: 10px; height: 10px; margin: 0 -18px 0 8px; border-radius: 50%; background: var(--wait); }
      @media (max-width: 560px) { .notice .crew { gap: 5px; padding: 0 6px; } .notice .crew .gs-text { font-size: 12px; line-height: 1.15; } .notice .crew .vs { display: none; } .notice .crew button { padding: 4px 8px; font-size: 14px; } }`;
    document.head.append(css);

    const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
    const box = mk('div', 'crew'), words = mk('span', 'gs-text'), head = mk('b'), sport = mk('span'), vs = mk('span', 'vs'), rest = mk('span');
    const go = mk('button', 'primary'), later = mk('button', '', 'Not yet');
    go.type = later.type = 'button'; box.hidden = true; box.id = 'crewReminder';
    words.append(head, sport, vs, rest); box.append(words, go, later); slot.append(box);
    // For screen readers, on every tab: always in the page, so what's put in it is read out
    const say = mk('div', 'crew-say'); say.setAttribute('role', 'status'); document.body.append(say);

    let games = [], tried = 0, loading = false, ok = false;
    const load = async () => {
      if (loading) return;
      loading = true; tried = Date.now();
      const ctl = new AbortController(), giveUp = setTimeout(() => ctl.abort(), 10000);
      try {
        const r = await fetch('/schedule.json', { cache: 'no-cache', signal: ctl.signal }), d = r.ok ? await r.json() : null;
        ok = !!(d && Array.isArray(d.games)); if (ok) games = d.games;
      } catch (e) { ok = false; } // the last good schedule stays; with none, no New Game reminder
      clearTimeout(giveUp); loading = false;
    };

    // Not yet, kept on this device (a reload doesn't bring the reminder back)
    let put = [];
    try { put = JSON.parse(localStorage.getItem(LS)) || []; } catch (e) { /* none */ }
    if (!Array.isArray(put)) put = [];
    const keep = list => { put = list.slice(-30); try { localStorage.setItem(LS, JSON.stringify(put)); } catch (e) { /* this visit only */ } };

    let down = false, touched = 0, shown = null, want = '', since = 0, leaving = false;
    addEventListener('pointerdown', () => { down = true; touched = Date.now(); }, true);
    for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => { down = false; touched = Date.now(); }, true);
    addEventListener('blur', () => { down = false; });

    // Nothing from the copy saved on this device before the stat keeper has answered, and no New Game while offline:
    // another device may have started the next game already, and a new one would clear its plays.
    let joined = false, hadTime = null;
    const current = () => {
      const on = live(); joined = joined || on; if (!joined) return null;
      const g = game(); if (!g || !g.meta) return null;
      const now = Date.now(), mine = ',' + g.meta.gameId + ',';
      // Time put back on the clock, or a new period: the game went on, so its end is asked about afresh. (Only when it's put
      // back: a clock with time on it all along would undo every Not yet.)
      const time = timeLeft(g, now), back = hadTime && hadTime.id === g.meta.gameId && !hadTime.time && time; hadTime = { id: g.meta.gameId, time };
      if (back && put.some(k => /^(final|first),/.test(k) && k.includes(mine))) keep(put.filter(k => !(/^(final|first),/.test(k) && k.includes(mine))));
      const r = remind(g, games, now);
      return r && !put.includes(r.key) && (on || r.acts[0] !== 'new') ? r : null;
    };
    // The page's own New game card, on Setup: real or practice is picked there, and Start a new game asks first
    const newGame = () => {
      document.querySelector('.tabs [data-tab="setup"]').click();
      const first = document.querySelector('input[name="nextKind"]');
      first.closest('.card').scrollIntoView({ block: 'center' }); first.focus({ preventScroll: true });
    };
    const show = r => {
      shown = r;
      box.hidden = !r; slot.classList.toggle('reminding', !!r); document.body.classList.toggle('crew-waiting', !!r);
      if (r) {
        head.textContent = r.head; sport.textContent = r.sport || ''; vs.textContent = r.vs || ''; rest.textContent = r.text;
        go.hidden = !r.acts.length; go.textContent = r.acts[0] === 'new' ? 'New Game' : 'Final';
      }
      say.textContent = r ? wordsOf(r) : '';
    };
    const tick = () => {
      const now = Date.now();
      if (now - tried > (ok ? REFRESH_MS : RETRY_MS)) load();
      if (leaving || down || now - touched < HANDS_OFF_MS) return;
      let r = null;
      const warn = document.getElementById('playsWarn');     // a connection warning has the space: the reminder waits
      if (!(warn && !warn.hidden)) try { r = current(); } catch (e) { console.error(e); } // a reminder must never get in the way of the page
      const sig = r ? r.key + wordsOf(r) + r.acts : '';
      if (sig !== want) { want = sig; since = now; }
      if (!r) { if (shown) show(null); return; }
      if (now - since < SETTLE_MS || (shown && shown.sig === sig)) return;
      show({ ...r, sig });
    };
    go.onclick = () => {
      if (leaving || !shown) return;
      const r = current(); // the game as it is at the tap, not as it was drawn
      if (!r || r.acts[0] !== shown.acts[0]) return;
      if (r.acts[0] === 'new') newGame(); else final();
    };
    later.onclick = () => {
      if (leaving || !shown) return;
      keep([...put, shown.key]);
      // Away after a moment, so a double tap can't land on what's behind it
      leaving = true; setTimeout(() => { leaving = false; want = ''; show(null); }, 500);
    };
    load(); setInterval(tick, 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - tried > RETRY_MS) load(); });
    return { tick };
  };

  globalThis.EotaCrew = { QUIET_MS, AHEAD_MS, BEGUN_MS, sportOf, ofSport, vsOf, wordsOf, timeText, ownerOf, isEarlier, clockOf, ballOver, looksOver, remind, start };
})();

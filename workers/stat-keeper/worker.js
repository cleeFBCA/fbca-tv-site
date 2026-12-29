// Stat keeper: live basketball stats for the EOTA broadcasts.
//
// The stat keeper page (graphics/basketball-stats.html) records each play as an event.
// The basketball scorebug control page listens over a WebSocket and turns the events into
// player and team stats for the bug, lower thirds and stats panel.
//
// One game is kept per name ("basketball", or "soccer" for the soccer stat page) in a Durable Object, so every tap is
// stored in one place in order, and two stat keepers can write to the same game.
//
//   GET  /state?game=basketball         the game: { rev, meta, events }. Reading (GET and /ws) is only for the games
//                 basketball, soccer, baseball, softball, volleyball and football (and /pushlog?game=push): any other name is 404.
//   GET  /pushlog?game=basketball       the Lock Screen banner's pushes: started, the last state sent, Apple's answers
//   GET  /ws?game=basketball            WebSocket: the game on connect, then each change
//   POST /events  { gameId, events: [{ id, side, player, type, period, at, min?, note? }] }
//                 answers { ok, rev, stored: [ids], rejected: [{ id, why: 'bad' | 'full' }], added: n }. stored: every id the
//                 page can forget (in the game now or already, or turned down for good: those are in rejected too).
//                 Pages send up to 200 a time; more are taken (up to the game's limit) so a long dropout loses nothing.
//   POST /undo    { gameId, ids: [...] }
//   POST /meta    { gameId, meta: { keepers, period, names, colors, rosters, starters } }   (any subset)
//                 starters (basketball): { home: [player ids], away: [...] }, up to five each, set on the stat page.
//                 Soccer also: halfMin, otMin, clock { run, startedAt, base } (time played), clockSrc.
//                 Basketball also: qMin, otMin, clock { run, startedAt, base, len } (time LEFT in the quarter,
//                 counting down), clockSrc: the basketball scorebug shares its clock the way the soccer one does.
//                 timeouts { home, away, max }: each team's timeouts left and the game's allotment, shared with
//                 the clock (the box score shows them under the score).
//                 Football: qMin (12), clock and timeouts as basketball's. Its plays carry data (graphics/football.js).
//                 Volleyball: bestOf 5 (varsity) or 3 (JV). Its plays carry data, as baseball's do (graphics/volleyball.js).
//                 Both: status '' | 'half' | 'final', set from the scorebug's period (for the live box score).
//                 records { home: { overall, district }, away }: each team's record going into the game ("12-3", or
//                 "5-2-1" with ties; '' when not kept), typed on the stat pages. district: true for a district game.
//                 score { home, away }: the scorebug's score, sent with the final (the result is decided by it).
//                 While a game is final its names, saved labels, records and district are kept as they were (the answer
//                 lists any it left in frozen: [...]); reopening it (status '' or 'half') makes them editable again.
//   meta.recordsAfter  the records once the game is final: the winner gets a win and the loser a loss (a tie, a tie),
//                 the district records too on a district game; a record left blank stays blank. Not for a practice.
//                 Saved teams keep each team's records (the ones after the final), so its next game starts with them;
//                 reopening the final puts the going-in records back.
//   POST /reset   { keepRosters, archive }   starts a new game; the finished one is kept in the archive first,
//                 or, with archive false (a test game), taken out of it
//   A game is also kept in the archive when the scorebug marks it final (meta.status), and kept up to date if a play
//   is added or undone after that, so it's in Past games without waiting for the next new game.
//   GET  /logo?game=basketball&side=home   a team's logo (PNG), as shared by the scorebug; meta.logos[side] = { v, name }
//                 With &v=, that version even after the side's logo has changed, so past games keep their logos.
//                 says which version is current and which team it belongs to (the app and box scores fetch it by v)
//   POST /logo    { side, name, png: 'data:image/png;base64,…' }  (png '' removes it)
//   POST /archive { action: 'delete', id } removes a past game; { action: 'logo', id, side, name, png } gives one a logo
//   GET  /archive?game=basketball      past games, newest first: { games: [{ id, startedAt, savedAt, names, score, plays, practice? }] }
//   GET  /archive?game=basketball&id=X one past game: { id, savedAt, meta, events }
//   POST /archive { action: 'delete', id }   forgets a past game
//   GET  /library                      saved teams: { teams: [{ name, team?, color?, roster, overall?, district?, savedAt }] }
//   POST /library { action: 'save', teams: [{ name, team?, mascot?, color, roster }] } | { action: 'delete', name }
//            name is the saved team's label ("FBCA Girls"); team, when different, is the name the box score shows ("FBCA").
//   GET  /teams                        the scorebugs' saved teams, every sport: { teams: [{ key, name, school?, abbr?, mascot?,
//                 bg?, fg?, fit?, logoV?, savedAt }] }. Kept apart from the games, in the object named "teams".
//   GET  /teams/logo?k=<key>&v=<logoV> a saved team's logo (trimmed, see-through background), cached for good with v
//   POST /teams   { action: 'save', team: { key?, name, school?, abbr?, mascot?, bg?, fg?, fit? }, logo?: data URL | '' }
//                 adds or updates one (fields left out are kept; logo '' removes it) | { action: 'delete', key }
//   POSTs and /library need Authorization: Bearer <STAT_KEY>.
//   POST /push/register { token, env, old? }   the FBCA.TV app's push-to-start token (hex), env 'production' | 'sandbox':
//                 its Lock Screen game banner then starts on its own when a game gets going (push.js). Open to the app.
//   meta.push     { production, sandbox }: the game's Apple broadcast channels, which the app's banner follows.
//   meta.practice true for a practice game (POST /reset { practice }, or /meta { practice }): nothing goes to phones.
//   meta.liveAt   when the stat page's "Start the game" was pressed (/meta { live: true }; { live: false } takes it back):
//                 the game is on before its first play, so the Lock Screen banner starts ("Game start") and fbca.tv's
//                 box score opens at 0-0. Without it, the first play does both. A new game starts without it.
//
// Saved teams outlive new games, so FBCA (varsity, JV) and opponents seen before are a pick
// from a menu. They're kept by name, case and spacing ignored.
//
// Events carry a random id made on the device, so a play sent twice (a retry after a
// dropped connection) is stored once, and gameId, so plays queued offline during an
// earlier game are turned away after a reset.

import { DurableObject } from 'cloudflare:workers';
import { tvView, latestAt as tvLatestAt } from './tv.js';
import FB from '../../graphics/football.js';
import VB from '../../graphics/volleyball.js';
import { PUSH_GAMES, ENVS, FINAL_STAYS_MIN, pushReady, signApns, createChannel, deleteChannel, broadcast, toDevice, scheduledNow, scheduledGames, finishedBeforeNext, underWay,
         attributes, bannerState, thisGames, payload } from './push.js';

const SITE_ORIGINS = ['https://fbca.tv', 'https://www.fbca.tv'];
// Plays each sport records. A game named "soccer…" is soccer; anything else is basketball.
const TYPES_BY_SPORT = {
  // in / out: a substitution, stamped with the game clock like any play (minutes and who's on the floor).
  // timeout: a team's timeout (player 'team'; note says how many it has left), from the scorebug or the stat page.
  basketball: ['m2', 'x2', 'm3', 'x3', 'mft', 'xft', 'oreb', 'dreb', 'ast', 'stl', 'blk', 'to', 'pf', 'in', 'out', 'timeout'],
  // og: an own goal, recorded on the defender who put it in (their side); it counts for the other team.
  // A penalty kick that goes in is a goal with note 'PK'. throw (throw-in), fk (free kick) and goalkick are the
  // team's (player 'team'); hand (handball) and pkm (a missed penalty kick) are a player's or the team's. Those five
  // are for the play-by-play only: no stats.
  soccer: ['goal', 'ast', 'sog', 'shot', 'save', 'corner', 'foul', 'offside', 'yc', 'rc', 'og', 'throw', 'fk', 'goalkick', 'hand', 'pkm'],
  // Baseball and softball (graphics/baseball.js): every pitch and play, each carrying the situation after it in data.
  baseball: ['pitch', 'pa', 'br', 'pc', 'fix'],
  // Volleyball (graphics/volleyball.js): set starts, lineups, rallies (pt), stats with no point, subs, libero, timeouts,
  // corrections. Each carries its details in data, and the situation after it in data.sit.
  volleyball: ['set', 'lineup', 'pt', 'st', 'sub', 'lib', 'to', 'fix'],
  // Football (graphics/football.js): plays, quarter starts, timeouts, corrections, each with its details and the
  // situation after it (score, possession, down and distance, ball spot) in data.sit.
  football: ['play', 'per', 'to', 'fix']
};
const sportOf = game => /^soccer/.test(game || '') ? 'soccer' : /^(baseball|softball)/.test(game || '') ? 'baseball'
  : /^volleyball/.test(game || '') ? 'volleyball' : /^football/.test(game || '') ? 'football' : 'basketball';
// The games the pages read (GET and /ws need no key, so a made-up name would make a new game object): the ones on
// phones (push.js), which are every sport the stat keeper keeps.
const READ_GAMES = PUSH_GAMES;
const MAX_DATA = 3000; // a baseball play's details and situation, as JSON
const MAX_SEASON = 400000; // one team's season record (typed or imported totals plus each game's lines)
const SIDES = ['home', 'away'];
const MAX_TEAMS = 400, LOGO_RE = /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/;
const MAX_PHONES = 20000;
const PUSH_GAP = 5000; // the Lock Screen banner: updates at least this far apart (ms)
// Final or practice: the banners come down only once the game has stayed that way this long, so a FINAL tapped by
// mistake (or read off the gym scoreboard at the end of a tied 4th) doesn't end them before overtime.
const PUSH_HOLD = 90000;
const MAX_STARTS = 3; // start alerts on every phone, per game at most (a game reopened or switched back from practice)
const PUSH_TRIES = 8; // a push Apple turned down (429, 5xx) or that never got there: tried again this many times
const pushBackoff = n => Math.min(300000, 5000 * 2 ** n); // 5 s, 10 s, 20 s … up to 5 minutes
// POST /push/register is open to the app: at most this many per address (a gym's Wi-Fi shares one) per 10 minutes and per day
const REG_WINDOW = 600000, REG_PER_WINDOW = 600, REG_PER_DAY = 5000;
let jwtMemo = null; // Apple's sign-in token, remembered between pushes (apns())
const MAX_EVENTS = 3000, MAX_ROSTER = 30, MAX_ROSTER_FOOTBALL = 99, MAX_SAVED = 150, MAX_ARCHIVE = 400, MAX_LOGO = 200000; // a logo's data URL, ~150 KB of PNG // ~two seasons of games per sport

const allowedOrigin = origin => SITE_ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
const cors = origin => ({
  'Access-Control-Allow-Origin': allowedOrigin(origin) ? origin : SITE_ORIGINS[0],
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
  'Vary': 'Origin'
});
const json = (body, status = 200, origin = '') => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(origin) }
});

// Answers from the game object, with this request's CORS headers in place of its own.
const withCors = (r, origin) => {
  const h = new Headers(r.headers);
  for (const [k, v] of Object.entries(cors(origin))) h.set(k, v);
  return new Response(r.body, { status: r.status, headers: h });
};

const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const colorOk = v => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
const DEFAULT_COLORS = { home: '#17402B', away: '#1F3A93' };
const idOk = v => typeof v === 'string' && /^[A-Za-z0-9_-]{6,40}$/.test(v);
const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 16);

const keyMatches = async (given, real) => {
  if (!real || !given) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([given, real].map(t => crypto.subtle.digest('SHA-256', enc.encode(t))));
  return crypto.subtle.timingSafeEqual ? crypto.subtle.timingSafeEqual(a, b)
    : new Uint8Array(a).every((x, i) => x === new Uint8Array(b)[i]);
};

// A team's record: "12-3", or "5-2-1" with ties (dashes of any kind, spaces ignored). Anything else is no record.
const recOk = v => { const t = clean(v, 14).replace(/[\u2010-\u2015]/g, '-').replace(/\s/g, ''); return /^\d{1,3}-\d{1,3}(-\d{1,3})?$/.test(t) ? t : ''; };
const cleanRecords = r => Object.fromEntries(SIDES.map(s => [s, { overall: recOk(r && r[s] && r[s].overall), district: recOk(r && r[s] && r[s].district) }]));
// One more game on a record: 'W', 'L' or 'T'. A blank record stays blank; a tie adds the third number.
const addResult = (rec, result) => {
  if (!rec) return '';
  const n = rec.split('-').map(Number); if (n.length < 3) n.push(0);
  n[{ W: 0, L: 1, T: 2 }[result]]++;
  return n[2] ? n.join('-') : n[0] + '-' + n[1];
};

// A football roster runs to 99, and its players can carry a position ("WR")
const cleanRoster = (list, sport) => (Array.isArray(list) ? list : []).slice(0, sport === 'football' ? MAX_ROSTER_FOOTBALL : MAX_ROSTER).map(p => ({
  id: idOk(p && p.id) ? p.id : newId(), num: clean(p && p.num, 3), name: clean(p && p.name, 40), ...(p && p.pos ? { pos: clean(p.pos, 4) } : {})
})).filter(p => p.num || p.name);

// Soccer also keeps a match clock (shared by every stat device, for goal minutes) and its half length.
const defaultMeta = (sport = 'basketball') => ({
  gameId: newId(), startedAt: Date.now(), keepers: 1, period: sport === 'soccer' ? '1H' : sport === 'baseball' ? 'T1' : sport === 'volleyball' ? 'S1' : '1Q',
  names: { home: 'FBCA', away: 'Opponent' }, colors: { ...DEFAULT_COLORS }, rosters: { home: [], away: [] },
  ...(sport === 'soccer' ? { halfMin: 40, clock: { run: false, startedAt: 0, base: 0 } } : {}),
  ...(sport === 'baseball' ? { innings: 7, order: { home: [], away: [] }, sp: { home: '', away: '' } } : {}),
  ...(sport === 'volleyball' ? { bestOf: 5 } : {}),  // varsity best of 5, JV best of 3
  ...(sport === 'football' ? { qMin: 12 } : {})
});

export class Game extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY, seq INTEGER NOT NULL, side TEXT NOT NULL, player TEXT NOT NULL,
      type TEXT NOT NULL, period TEXT NOT NULL, at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0)`);
    this.sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    // Finished games, saved when a new game starts: a summary for the list and the whole game (meta and plays).
    this.sql.exec('CREATE TABLE IF NOT EXISTS archive (id TEXT PRIMARY KEY, savedAt INTEGER NOT NULL, summary TEXT NOT NULL, data TEXT NOT NULL)');
    // The minute of a play (soccer goals), added after the first games were stored.
    try { this.sql.exec('ALTER TABLE events ADD COLUMN min TEXT'); } catch (e) { /* already there */ }
    // A short note on a play ("2 left" on a timeout), added later still.
    try { this.sql.exec('ALTER TABLE events ADD COLUMN note TEXT'); } catch (e) { /* already there */ }
    // A baseball play's details (JSON), added for baseball.
    try { this.sql.exec('ALTER TABLE events ADD COLUMN data TEXT'); } catch (e) { /* already there */ }
    this.sport = 'basketball';
    // Keep-alive pings from the pages are answered without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  get(k, fallback) { const r = this.sql.exec('SELECT v FROM kv WHERE k = ?', k).toArray()[0]; return r ? JSON.parse(r.v) : fallback; }
  put(k, v) { this.sql.exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, JSON.stringify(v)); }
  meta() {
    let m = this.get('meta');
    if (!m) { m = defaultMeta(this.sport); this.put('meta', m); }
    if (!m.colors) m.colors = { ...DEFAULT_COLORS }; // games started before team colors
    return m;
  }
  rev() { return this.get('rev', 0); }
  bump() { const r = this.rev() + 1; this.put('rev', r); return r; }
  events() {
    return this.sql.exec('SELECT id, side, player, type, period, at, min, note, data FROM events WHERE deleted = 0 ORDER BY seq').toArray()
      .map(e => { if (!e.min) delete e.min; if (!e.note) delete e.note; if (e.data) { try { e.data = JSON.parse(e.data); } catch (x) { delete e.data; } } else delete e.data; return e; });
  }
  state() { return { rev: this.rev(), meta: this.meta(), events: this.events() }; }
  // The score from the plays, worked out the way the pages do.
  scoreOf(events) {
    const score = { home: 0, away: 0 }, PTS = { m2: 2, m3: 3, mft: 1 };
    let again = null;
    if (this.sport === 'baseball') { const last = [...events].reverse().find(e => e.data && e.data.sit); if (last) Object.assign(score, last.data.sit.score); }
    // Football, and volleyball (decided by sets won, so that's the score kept: 3-1): the plays run through again, as the
    // stat page does. The score stamped on the last play is only the fallback: it's from when that play was logged, and
    // is out of date once a play before it was undone.
    else if ((this.sport === 'football' || this.sport === 'volleyball') && (again = this.replayScore(events))) return again;
    else if (this.sport === 'football') { const last = [...events].reverse().find(e => e.data && e.data.sit && e.data.sit.sc); if (last) for (const s of SIDES) score[s] = Math.max(0, Math.round(Number(last.data.sit.sc[s])) || 0); }
    else if (this.sport === 'volleyball') { const last = [...events].reverse().find(e => e.data && e.data.sit && e.data.sit.sets); if (last) for (const s of SIDES) score[s] = Math.max(0, Math.round(Number(last.data.sit.sets[s])) || 0); }
    else for (const e of events) {
      if (this.sport === 'soccer') { if (e.type === 'goal') score[e.side]++; if (e.type === 'og') score[e.side === 'home' ? 'away' : 'home']++; }
      else score[e.side] += PTS[e.type] || 0;
    }
    return score;
  }
  replayScore(events) {
    try {
      const meta = this.meta(), t = this.sport === 'football' ? FB.replay(meta, events).sit.sc : VB.replay(meta, events).sets;
      return Object.fromEntries(SIDES.map(s => [s, Math.max(0, Math.round(Number(t[s])) || 0)]));
    } catch (e) { return null; }
  }
  // Each team's record after the final (see meta.recordsAfter above), from the scorebug's final score when it sent
  // one, else the plays. null before the final, for a practice, or with no records kept.
  recordsAfter(meta, events) {
    if (meta.status !== 'final' || meta.practice || !meta.records) return null;
    const sc = meta.finalScore || this.scoreOf(events);
    const result = side => { const o = side === 'home' ? 'away' : 'home'; return sc[side] > sc[o] ? 'W' : sc[side] < sc[o] ? 'L' : 'T'; };
    return Object.fromEntries(SIDES.map(side => {
      const r = meta.records[side] || {};
      return [side, { overall: addResult(r.overall, result(side)), district: meta.district ? addResult(r.district, result(side)) : (r.district || '') }];
    }));
  }
  // Saved teams keep each team's records: the ones after the final, else the ones going in. A team that isn't saved
  // yet is added (its name, and its records) once it has a record.
  saveRecords(meta) {
    const now = meta.recordsAfter || meta.records;
    if (!now) return;
    const lib = this.get('library', {}), keyOf = n => clean(n, 60).toLowerCase();
    let changed = false;
    for (const side of SIDES) {
      const label = clean((meta.saved && meta.saved[side]) || meta.names[side], 60), r = now[side] || {}, k = keyOf(label);
      if (!label || (!lib[k] && !r.overall && !r.district)) continue;
      const t = { ...(lib[k] || { name: label, roster: [], savedAt: Date.now(), ...(meta.saved && meta.saved[side] ? { team: meta.names[side] } : {}) }) };
      for (const f of ['overall', 'district']) if (r[f]) t[f] = r[f]; else delete t[f];
      if (JSON.stringify(t) !== JSON.stringify(lib[k])) { lib[k] = t; changed = true; }
    }
    if (changed) this.put('library', lib);
  }
  // A play added or undone at the final changes the score, so the one sent when Final was tapped no longer holds: Past
  // games and the records go by the plays again. Not basketball's: its scorebug keeps sending the score it shows (with
  // corrections made there), and that one wins.
  dropFinalScore() {
    const meta = this.meta();
    if (this.sport === 'basketball' || !meta.finalScore) return;
    const next = { ...meta }; delete next.finalScore;
    this.put('meta', next);
    this.send({ t: 'meta', rev: this.bump(), meta: next });
  }
  // After a play is added or undone at the final (no final score from the scorebug): the records again, if they moved.
  refreshRecords() {
    const meta = this.meta(), after = this.recordsAfter(meta, this.events());
    if (JSON.stringify(after) === JSON.stringify(meta.recordsAfter || null)) return;
    const next = { ...meta };
    if (after) next.recordsAfter = after; else delete next.recordsAfter;
    this.put('meta', next);
    this.send({ t: 'meta', rev: this.bump(), meta: next });
    this.saveRecords(next);
  }
  // Keeps the current game in the archive (if it has any plays): the final score the pages sent when it was marked
  // final, else its score worked out the way the pages do.
  archiveCurrent() {
    const meta = this.meta(), events = this.events();
    if (!events.length) return;
    const score = meta.status === 'final' && meta.finalScore ? meta.finalScore : this.scoreOf(events);
    const savedAt = Date.now(), lastAt = Math.max(...events.map(e => e.at || 0));
    const summary = { id: meta.gameId, startedAt: meta.startedAt, lastAt, savedAt, names: meta.names, score, plays: events.length, ...(meta.practice ? { practice: true } : {}) };
    this.sql.exec(`INSERT INTO archive (id, savedAt, summary, data) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET savedAt = excluded.savedAt, summary = excluded.summary, data = excluded.data`,
      meta.gameId, savedAt, JSON.stringify(summary), JSON.stringify({ meta, events }));
    this.sql.exec('DELETE FROM archive WHERE id NOT IN (SELECT id FROM archive ORDER BY savedAt DESC LIMIT ?)', MAX_ARCHIVE);
  }
  send(msg) {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) { try { ws.send(text); } catch (e) { /* closing */ } }
  }

  async fetch(request) {
    const url = new URL(request.url);
    this.sport = sportOf(url.searchParams.get('game'));
    if (url.pathname.startsWith('/push/')) return this.phones(request, url);
    // The game's name, for the Lock Screen pushes sent later from alarm() (which has no request)
    const name = url.searchParams.get('game');
    if (name && PUSH_GAMES.includes(name) && this.get('name') !== name) this.put('name', name);
    if (url.pathname === '/ws') {
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify({ t: 'state', ...this.state() }));
      return new Response(null, { status: 101, webSocket: client });
    }
    if (request.method === 'GET' && url.pathname === '/state') return json(this.state());
    // The Lock Screen banner's pushes: what was last sent, and Apple's answers (pushTick)
    if (request.method === 'GET' && url.pathname === '/pushlog') {
      // ?game=push: the phones whose banners start on their own, by environment, and Apple's answers to the start pushes
      if (url.searchParams.get('game') === 'push') {
        this.phonesTables();
        const phones = Object.fromEntries(this.sql.exec('SELECT env, COUNT(*) AS n FROM phones GROUP BY env').toArray().map(r => [r.env, r.n]));
        return json({ phones, waiting: this.sql.exec('SELECT COUNT(*) AS n FROM outbox').one().n, starts: this.get('startLog', {}) });
      }
      const ps = this.get('push') || {};
      return json({ gameId: ps.gameId || null, started: !!ps.channels, ended: !!ps.ended, waitUntil: ps.waitUntil || null,
                    lastAt: (ps.last || {}).at || null, last: ps.last && ps.last.s ? JSON.parse(ps.last.s) : null, apple: ps.log || {},
                    finalAt: ps.finalAt || null, practiceAt: ps.practiceAt || null, tries: ps.tries || 0, starts: ps.starts || 0,
                    oldGames: this.oldBanners().length });
    }
    if (url.pathname === '/teams' || url.pathname === '/teams/logo') return this.teams(request, url);
    if (request.method === 'GET' && url.pathname === '/logo') {
      const side = url.searchParams.get('side'), v = url.searchParams.get('v') || '';
      let logo = SIDES.includes(side) ? this.get('logo:' + side) : null;
      // A past game's logo: kept by version (logov:<v>) when it was shared
      if (v && (!logo || logo.v !== v) && /^[0-9a-f]{12}$/.test(v)) { const old = this.get('logov:' + v); logo = old ? { v, ...old } : null; }
      if (!logo) return new Response('No logo', { status: 404 });
      const bytes = Uint8Array.from(atob(logo.png.split(',')[1] || ''), c => c.charCodeAt(0));
      // Versioned by ?v=, so it can be cached for good; without one, briefly.
      return new Response(bytes, { headers: { 'Content-Type': 'image/png',
        'Cache-Control': url.searchParams.get('v') === logo.v ? 'public, max-age=31536000, immutable' : 'public, max-age=60' } });
    }
    if (request.method === 'GET' && url.pathname === '/archive') {
      const id = url.searchParams.get('id');
      if (id) {
        const r = this.sql.exec('SELECT savedAt, data FROM archive WHERE id = ?', id).toArray()[0];
        return r ? json({ id, savedAt: r.savedAt, ...JSON.parse(r.data) }) : json({ error: 'No saved game with that id' }, 404);
      }
      // Practice games saved before their summaries said so: marked once, from the game itself
      if (!this.get('practiceMarked')) {
        for (const r of this.sql.exec("SELECT id, summary, data FROM archive WHERE data LIKE '%\"practice\":true%'").toArray()) {
          const s = JSON.parse(r.summary); if (JSON.parse(r.data).meta.practice && !s.practice) this.sql.exec('UPDATE archive SET summary = ? WHERE id = ?', JSON.stringify({ ...s, practice: true }), r.id);
        }
        this.put('practiceMarked', 1);
      }
      return json({ games: this.sql.exec('SELECT summary FROM archive ORDER BY savedAt DESC').toArray().map(r => JSON.parse(r.summary)) });
    }
    // Season stats (baseball): one record per team name. GET is open (the numbers go on air); changes need the key.
    const seasons = () => this.sql.exec("SELECT v FROM kv WHERE k LIKE 'season:%'").toArray().map(r => JSON.parse(r.v));
    if (request.method === 'GET' && url.pathname === '/season') return json({ teams: seasons() });
    const library = () => Object.values(this.get('library', {})).sort((a, b) => a.name.localeCompare(b.name));
    if (request.method === 'GET' && url.pathname === '/library') return json({ teams: library() });

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return json({ error: 'Send JSON' }, 400);
    const meta = this.meta();
    const stale = () => json({ error: 'That game was reset. Reload to join the new game.', reset: true, state: this.state() }, 409);

    if (url.pathname === '/events') {
      if (body.gameId !== meta.gameId) return stale();
      // Every play sent is looked at (a page that queued a long dropout's plays in one request loses none of them), up to
      // the game's limit. stored: the ids the page can forget, because they're in the game now (or already were) or can
      // never be stored; rejected says which were turned down and why ('bad': not a valid play, 'full': the game is full).
      const list = Array.isArray(body.events) ? body.events.slice(0, MAX_EVENTS) : [];
      let seq = this.get('seq', 0), count = this.sql.exec('SELECT COUNT(*) AS n FROM events').one().n;
      const added = [], stored = [], rejected = [];
      const turnDown = (id, why) => { rejected.push({ id, why }); stored.push(id); };
      for (const e of list) {
        if (!e || !idOk(e.id)) continue;
        if (!SIDES.includes(e.side) || !TYPES_BY_SPORT[this.sport].includes(e.type)) { turnDown(e.id, 'bad'); continue; }
        if (count >= MAX_EVENTS) {
          if (this.sql.exec('SELECT 1 FROM events WHERE id = ?', e.id).toArray().length) stored.push(e.id); else turnDown(e.id, 'full');
          continue;
        }
        const ev = { id: e.id, side: e.side, player: idOk(e.player) || e.player === 'team' ? e.player : 'team',
                     type: e.type, period: clean(e.period, 4) || meta.period, at: Number(e.at) || Date.now(), ...(e.min ? { min: clean(e.min, 6) } : {}),
                     ...(e.note ? { note: clean(e.note, 20) } : {}) };
        let data = null;
        if (this.sport === 'baseball' || this.sport === 'volleyball' || this.sport === 'football') {
          const text = e.data && typeof e.data === 'object' ? JSON.stringify(e.data) : '';
          if (!text || text.length > MAX_DATA) { turnDown(e.id, 'bad'); continue; }
          data = text; ev.data = e.data;
        }
        // INSERT OR IGNORE: a retried play, or one already undone (kept as deleted), changes nothing.
        const r = this.sql.exec('INSERT OR IGNORE INTO events (id, seq, side, player, type, period, at, min, note, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          ev.id, seq + 1, ev.side, ev.player, ev.type, ev.period, ev.at, ev.min || null, ev.note || null, data);
        if (r.rowsWritten > 0) { seq++; count++; added.push(ev); }
        stored.push(e.id);
      }
      this.put('seq', seq);
      if (added.length) { this.send({ t: 'add', rev: this.bump(), events: added }); if (meta.status === 'final') { this.dropFinalScore(); this.archiveCurrent(); this.refreshRecords(); } await this.pushSoon(); }
      return json({ ok: true, rev: this.rev(), stored: [...new Set(stored)], rejected, added: added.length });
    }

    if (url.pathname === '/undo') {
      if (body.gameId !== meta.gameId) return stale();
      const ids = (Array.isArray(body.ids) ? body.ids : []).filter(idOk).slice(0, 200), gone = [];
      for (const id of ids) {
        // A tombstone for an id we haven't seen yet, so the play is ignored if it arrives later.
        const r = this.sql.exec(`INSERT INTO events (id, seq, side, player, type, period, at, deleted) VALUES (?, 0, 'home', 'team', 'pf', '', 0, 1)
          ON CONFLICT(id) DO UPDATE SET deleted = 1 WHERE deleted = 0`, id);
        if (r.rowsWritten > 0) gone.push(id);
      }
      if (gone.length) { this.send({ t: 'del', rev: this.bump(), ids: gone }); if (meta.status === 'final') { this.dropFinalScore(); this.archiveCurrent(); this.refreshRecords(); } await this.pushSoon(); }
      return json({ ok: true, rev: this.rev() });
    }

    if (url.pathname === '/library') {
      const lib = this.get('library', {}), keyOf = n => clean(n, 60).toLowerCase(); // team names up to 60 ("Fort Bend Christian Academy Lady Eagles")
      if (body.action === 'save') {
        for (const t of (Array.isArray(body.teams) ? body.teams : []).slice(0, 4)) {
          const name = clean(t && t.name, 60), team = clean(t && t.team, 60), mascot = clean(t && t.mascot, 40), roster = cleanRoster(t && t.roster, this.sport);
          if (!name) continue; // a team with no players yet is kept too (its name and color); the roster can come later
          // The team's records stay as they are: they're kept through the game (saveRecords), not this list
          const old = lib[keyOf(name)] || {};
          lib[keyOf(name)] = { name, roster, savedAt: Date.now(), ...(team && team !== name ? { team } : {}), ...(mascot ? { mascot } : {}), ...(colorOk(t.color) ? { color: t.color.toUpperCase() } : {}),
            ...(old.overall ? { overall: old.overall } : {}), ...(old.district ? { district: old.district } : {}) };
        }
        // Over the limit: forget the teams saved longest ago.
        const keys = Object.keys(lib).sort((a, b) => lib[b].savedAt - lib[a].savedAt);
        for (const k of keys.slice(MAX_SAVED)) delete lib[k];
      } else if (body.action === 'delete') delete lib[keyOf(body.name)];
      else return json({ error: 'Unknown action' }, 400);
      this.put('library', lib);
      return json({ ok: true, teams: library() });
    }

    if (url.pathname === '/season') {
      const name = clean(body.name, 60), k = 'season:' + name.toLowerCase();
      if (!name) return json({ error: 'Send the team name' }, 400);
      const rec = this.get(k, { name, asOf: 0, base: { players: [] }, games: [] });
      const players = list => (Array.isArray(list) ? list : []).slice(0, 60);
      if (body.action === 'base') { rec.base = { players: players(body.players) }; rec.asOf = Math.max(0, Number(body.asOf) || 0); rec.source = clean(body.source, 30); }
      else if (body.action === 'game') {
        if (!idOk(body.id)) return json({ error: 'Send the game id' }, 400);
        const g = { id: body.id, at: Number(body.at) || Date.now(), opp: clean(body.opp, 60), players: players(body.players) };
        rec.games = [...(rec.games || []).filter(x => x.id !== g.id), g].sort((a, b) => a.at - b.at);
      } else if (body.action === 'dropgame') rec.games = (rec.games || []).filter(x => x.id !== body.id);
      else if (body.action === 'delete') { this.sql.exec('DELETE FROM kv WHERE k = ?', k); return json({ ok: true, teams: seasons() }); }
      else return json({ error: 'Unknown action' }, 400);
      rec.name = name; rec.updatedAt = Date.now();
      if (JSON.stringify(rec).length > MAX_SEASON) return json({ error: 'That season record is too big' }, 413);
      this.put(k, rec);
      this.send({ t: 'season', name });
      return json({ ok: true, teams: seasons() });
    }

    if (url.pathname === '/meta') {
      if (body.gameId !== meta.gameId) return stale();
      const m = body.meta && typeof body.meta === 'object' ? body.meta : {}, next = { ...meta };
      // A final game's team names, Saved teams labels and records stay as they were at the final (until it's reopened):
      // the records after it were worked out from them, so records typed or picked from Saved teams now (which already
      // have this result) would count it twice, and a new name would give this result to another team. frozen: what was left.
      const staysFinal = meta.status === 'final' && (m.status == null || m.status === 'final');
      const frozen = staysFinal ? ['names', 'saved', 'records', 'district'].filter(k => m[k] != null) : [];
      if (frozen.length) { delete m.names; delete m.saved; delete m.records; delete m.district; }
      if (m.keepers === 1 || m.keepers === 2) next.keepers = m.keepers;
      if (m.period != null) next.period = clean(m.period, 4) || meta.period;
      const n = v => Math.max(0, Math.min(1e13, Number(v) || 0));
      if (this.sport === 'soccer') {
        if (m.halfMin != null) next.halfMin = Math.max(1, Math.min(90, Math.round(Number(m.halfMin)) || 40));
        if (m.clock) next.clock = { run: !!m.clock.run, startedAt: n(m.clock.startedAt), base: n(m.clock.base) };
        if (m.otMin != null) next.otMin = Math.max(1, Math.min(30, Math.round(Number(m.otMin)) || 10));
      } else if (this.sport === 'volleyball') {
        if (m.bestOf != null) next.bestOf = Number(m.bestOf) === 3 ? 3 : 5;
      } else {
        // Basketball counts down: base is the time left when it was sent (startedAt), len the quarter's length.
        if (m.qMin != null) next.qMin = Math.max(1, Math.min(20, Math.round(Number(m.qMin)) || 8));
        if (m.otMin != null) next.otMin = Math.max(1, Math.min(10, Math.round(Number(m.otMin)) || 4));
        if (m.clock) next.clock = { run: !!m.clock.run, startedAt: n(m.clock.startedAt), base: Math.min(n(m.clock.base), 3600000), len: Math.min(n(m.clock.len), 3600000) };
        if (m.timeouts) { const to = v => Math.max(0, Math.min(11, Math.round(Number(v)) || 0)); next.timeouts = { home: to(m.timeouts.home), away: to(m.timeouts.away), max: to(m.timeouts.max) }; }
      }
      // A practice game (the stat pages' switch): nothing goes to phones (push.js), and the app leaves it alone
      if (m.practice != null) { if (m.practice) next.practice = true; else delete next.practice; }
      // "Start the game" on the stat page: the game is on from now, before its first play (push.js, fbca.tv's box score)
      if (m.live != null) { if (m.live) next.liveAt = meta.liveAt || Date.now(); else delete next.liveAt; }
      // Halftime or final, as set on the scorebug (fbca.tv's box score turns LIVE off at the final).
      if (m.status != null) next.status = m.status === 'half' || m.status === 'final' ? m.status : '';
      // The scorebug shares its clock: who set it, and when (the stat pages follow it while it keeps checking in).
      if (m.clockSrc != null) next.clockSrc = m.clockSrc === 'scorebug' ? 'scorebug' : '';
      if (m.clock) next.clockAt = Date.now();
      if (m.names) next.names = Object.fromEntries(SIDES.map(s => [s, clean(m.names[s], 60) || meta.names[s]]));
      // Each side's Saved teams label, when it differs from the name shown ("FBCA Girls" for FBCA)
      // A side left out keeps what it had (a stat keeper of one team sends only its own); '' clears it
      const side = (sent, was, fix) => Object.fromEntries(SIDES.map(s => [s, sent[s] == null ? (was || {})[s] ?? fix(null) : fix(sent[s])]));
      if (m.saved && typeof m.saved === 'object') next.saved = side(m.saved, meta.saved, v => clean(v, 60));
      // Each side's mascot ("Eagles"), for the announcer pages
      if (m.mascots && typeof m.mascots === 'object') next.mascots = side(m.mascots, meta.mascots, v => clean(v, 40));
      // Records: each team's going in (typed on the stat pages), whether it's a district game, and the scorebug's
      // final score. The records after the final are worked out below.
      if (m.records && typeof m.records === 'object') next.records = side(m.records, meta.records, r => cleanRecords({ home: r }).home);
      if (m.district != null) { if (m.district) next.district = true; else delete next.district; }
      if (m.score) { const pts = v => Math.max(0, Math.min(999, Math.round(Number(v)) || 0)); next.finalScore = { home: pts(m.score.home), away: pts(m.score.away) }; }
      if (next.status !== 'final') delete next.finalScore;
      if (m.colors) next.colors = Object.fromEntries(SIDES.map(s => [s, colorOk(m.colors[s]) ? m.colors[s].toUpperCase() : meta.colors[s]]));
      if (m.rosters) next.rosters = Object.fromEntries(SIDES.map(s => [s, m.rosters[s] ? cleanRoster(m.rosters[s], this.sport) : meta.rosters[s]]));
      // Starters: up to five player ids per team, each once. A side left out keeps what it had.
      if (this.sport === 'baseball') {
        if (m.innings != null) next.innings = Math.max(1, Math.min(12, Math.round(Number(m.innings)) || 7));
        // Batting orders: up to 12 slots per team, each a player id and a position. A side left out keeps what it had.
        if (m.order) {
          const was = meta.order || { home: [], away: [] };
          next.order = Object.fromEntries(SIDES.map(s => [s, Array.isArray(m.order[s])
            ? m.order[s].filter(o => o && idOk(o.id)).slice(0, 12).map(o => ({ id: o.id, pos: clean(o.pos, 4) })) : (was[s] || [])]));
        }
        // Pitching decisions (win, loss, save), picked when the game is marked final. Sent whole; empty clears.
        if (m.dec) next.dec = Object.fromEntries(['W', 'L', 'S'].filter(k => m.dec[k] && SIDES.includes(m.dec[k].side) && idOk(m.dec[k].id)).map(k => [k, { side: m.dec[k].side, id: m.dec[k].id }]));
        // Starting pitchers: one player id per team (or none). They bat only if they're also in the order.
        if (m.sp) {
          const was = meta.sp || { home: '', away: '' };
          next.sp = Object.fromEntries(SIDES.map(s => [s, m.sp[s] == null ? (was[s] || '') : idOk(m.sp[s]) ? m.sp[s] : '']));
        }
      }
      if (m.starters && this.sport === 'basketball') {
        const was = meta.starters || { home: [], away: [] };
        next.starters = Object.fromEntries(SIDES.map(s => [s, Array.isArray(m.starters[s])
          ? [...new Set(m.starters[s].filter(idOk))].slice(0, 5) : (was[s] || [])]));
      }
      // The records after the final: worked out when the game is marked final (from the records going in, which are then
      // frozen), again only if the final score or the practice switch changes, and taken away when it's reopened.
      if (next.status !== 'final') delete next.recordsAfter;
      else if (meta.status !== 'final' || m.score || m.practice != null) {
        const after = this.recordsAfter(next, this.events());
        if (after) next.recordsAfter = after; else delete next.recordsAfter;
      }
      this.put('meta', next);
      this.send({ t: 'meta', rev: this.bump(), meta: next });
      // Marked final: into Past games now (and again if the final score is sent again, corrected)
      if (next.status === 'final' && (meta.status !== 'final' || m.score || m.practice != null)) this.archiveCurrent();
      // Saved teams follow the records: when they're typed, and at (or after reopening) the final
      if (m.records || m.district != null || m.score || m.practice != null || m.status != null) this.saveRecords(next);
      await this.pushSoon();
      return json({ ok: true, rev: this.rev(), meta: next, ...(frozen.length ? { frozen } : {}) });
    }

    if (url.pathname === '/logo') {
      const side = body.side, png = typeof body.png === 'string' ? body.png : '';
      if (!SIDES.includes(side)) return json({ error: 'side must be home or away' }, 400);
      if (png && (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(png) || png.length > MAX_LOGO)) return json({ error: 'Send a PNG data URL under 150 KB' }, 400);
      const name = clean(body.name, 60), was = this.get('logo:' + side);
      const v = png ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(png)))].slice(0, 6).map(b => b.toString(16).padStart(2, '0')).join('') : '';
      // Every version is kept too, so a past game's box score still shows the logos it had (one copy per logo).
      // Before the unchanged check, so a logo first shared before versions were kept gets its copy on a re-send.
      if (png && !this.get('logov:' + v)) this.put('logov:' + v, { name, png });
      // The game as it is now: the digest above lets other requests run, and the copy read before it would put back
      // whatever they changed (a Final, the clock, names)
      const cur = this.meta(), inMeta = (cur.logos || {})[side];
      // Unchanged only when the game's info still has it too: a logo that dropped out of it is put back by a re-send
      if ((was ? was.v : '') === v && (!was || was.name === name) && (png ? inMeta && inMeta.v === v : !inMeta)) return json({ ok: true, v, unchanged: true });
      if (png) this.put('logo:' + side, { v, name, png }); else this.sql.exec('DELETE FROM kv WHERE k = ?', 'logo:' + side);
      const next = { ...cur, logos: { ...(cur.logos || {}) } };
      if (png) next.logos[side] = { v, name }; else delete next.logos[side];
      this.put('meta', next);
      this.send({ t: 'meta', rev: this.bump(), meta: next });
      await this.pushSoon();
      return json({ ok: true, v });
    }

    if (url.pathname === '/archive') {
      if (typeof body.id !== 'string') return json({ error: 'Unknown action' }, 400);
      // A logo for a past game that was saved without one: { action: 'logo', id, side, name, png }
      if (body.action === 'logo') {
        if (!this.sql.exec('SELECT id FROM archive WHERE id = ?', body.id).toArray().length) return json({ error: 'No saved game with that id' }, 404);
        const side = body.side, png = typeof body.png === 'string' ? body.png : '';
        if (!SIDES.includes(side) || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(png) || png.length > MAX_LOGO) return json({ error: 'Send a side and a PNG data URL under 150 KB' }, 400);
        const name = clean(body.name, 60);
        const v = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(png)))].slice(0, 6).map(b => b.toString(16).padStart(2, '0')).join('');
        if (!this.get('logov:' + v)) this.put('logov:' + v, { name, png });
        // Read after the digest (other requests can run during it, and re-archive this game)
        const r = this.sql.exec('SELECT data FROM archive WHERE id = ?', body.id).toArray()[0];
        if (!r) return json({ error: 'No saved game with that id' }, 404);
        const data = JSON.parse(r.data);
        data.meta.logos = { ...(data.meta.logos || {}), [side]: { v, name } };
        this.sql.exec('UPDATE archive SET data = ? WHERE id = ?', JSON.stringify(data), body.id);
        return json({ ok: true, v });
      }
      if (body.action !== 'delete') return json({ error: 'Unknown action' }, 400);
      this.sql.exec('DELETE FROM archive WHERE id = ?', body.id);
      return json({ ok: true });
    }

    if (url.pathname === '/reset') {
      // The last game's Lock Screen banners come down, and its channels are deleted (alarm)
      const was = this.get('push');
      // Kept in a list, so two new games close together don't lose the first one's channels; an ended banner needs
      // only its channels deleted.
      if (was && was.channels) {
        this.put('pushOld', [...this.oldBanners(), { id: was.gameId || newId(), channels: was.channels, ended: !!was.ended,
          state: bannerState(this.get('name') || this.sport, meta, thisGames(this.get('name') || this.sport, this.events(), was.start)) }].slice(-10));
        this.sql.exec("DELETE FROM kv WHERE k = 'push'"); await this.pushSoon(0);
      }
      if (body.archive !== false) this.archiveCurrent();
      else this.sql.exec('DELETE FROM archive WHERE id = ?', meta.gameId); // a test game, saved when it was marked final
      const next = defaultMeta(this.sport);
      if (body.practice) next.practice = true; // the stat page asks: a real game or a practice
      if (body.keepRosters) { if (meta.innings) next.innings = meta.innings; if (meta.bestOf) next.bestOf = meta.bestOf; next.rosters = meta.rosters; next.names = meta.names; if (meta.saved) next.saved = meta.saved; if (meta.mascots) next.mascots = meta.mascots; next.colors = meta.colors; next.keepers = meta.keepers; if (meta.halfMin) next.halfMin = meta.halfMin; if (meta.logos) next.logos = meta.logos; if (meta.records) next.records = meta.recordsAfter || meta.records; }
      else for (const side of SIDES) this.sql.exec('DELETE FROM kv WHERE k = ?', 'logo:' + side); // new teams: their logos come from the scorebug
      this.sql.exec('DELETE FROM events');
      this.put('seq', 0); this.put('meta', next);
      this.bump();
      this.send({ t: 'state', ...this.state() });
      return json({ ok: true, ...this.state() });
    }
    return json({ error: 'Not found' }, 404);
  }

  // Saved teams for the scorebugs (only in the object named "teams"): a school's bug name, full name, colors and logo,
  // so an opponent seen before is set up with one pick, on any computer and in any sport. Kept by key: the full school
  // name when known ("the emery weiner school"), else the bug name, lower case.
  async teams(request, url) {
    const list = () => this.sql.exec("SELECT v FROM kv WHERE k LIKE 'team:%'").toArray().map(r => JSON.parse(r.v))
      .sort((a, b) => (a.school || a.name).localeCompare(b.school || b.name));
    const keyOf = v => clean(v, 80).toLowerCase();
    if (request.method === 'GET' && url.pathname === '/teams') return json({ teams: list() });
    if (request.method === 'GET') {
      const logo = this.get('tlogo:' + keyOf(url.searchParams.get('k')));
      if (!logo) return new Response('No logo', { status: 404 });
      const [head, b64] = logo.url.split(','), bytes = Uint8Array.from(atob(b64 || ''), c => c.charCodeAt(0));
      return new Response(bytes, { headers: { 'Content-Type': head.slice(5).split(';')[0],
        'Cache-Control': url.searchParams.get('v') === logo.v ? 'public, max-age=31536000, immutable' : 'public, max-age=60' } });
    }
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return json({ error: 'Send JSON' }, 400);
    if (body.action === 'delete') {
      const k = keyOf(body.key);
      this.sql.exec('DELETE FROM kv WHERE k = ? OR k = ?', 'team:' + k, 'tlogo:' + k);
      return json({ ok: true, teams: list() });
    }
    if (body.action !== 'save') return json({ error: 'Unknown action' }, 400);
    const t = body.team && typeof body.team === 'object' ? body.team : {};
    const key = keyOf(t.key || t.school || t.name);
    if (!key) return json({ error: 'Send a team name' }, 400);
    if ('logo' in body && body.logo && (!LOGO_RE.test(body.logo) || body.logo.length > MAX_LOGO)) return json({ error: 'Send a PNG, WebP or JPEG data URL under 150 KB' }, 400);
    const rec = this.get('team:' + key, { key });
    const text = { name: 40, school: 80, abbr: 6, mascot: 40 };
    for (const f in text) if (typeof t[f] === 'string') { const v = clean(t[f], text[f]); if (v) rec[f] = f === 'name' || f === 'abbr' ? v.toUpperCase() : v; else delete rec[f]; }
    for (const f of ['bg', 'fg']) if (colorOk(t[f])) rec[f] = t[f].toUpperCase();
    if (t.fit && typeof t.fit === 'object') rec.fit = { z: Math.min(200, Math.max(50, Number(t.fit.z) || 100)), x: Math.min(50, Math.max(-50, Number(t.fit.x) || 0)), y: Math.min(50, Math.max(-50, Number(t.fit.y) || 0)) };
    if ('logo' in body) {
      if (body.logo) { const old = this.get('tlogo:' + key); if (!old || old.url !== body.logo) { rec.logoV = Date.now().toString(36); this.put('tlogo:' + key, { v: rec.logoV, url: body.logo }); } }
      else { delete rec.logoV; this.sql.exec('DELETE FROM kv WHERE k = ?', 'tlogo:' + key); }
    }
    if (!rec.name && !rec.school) return json({ error: 'Send a team name' }, 400);
    rec.savedAt = Date.now();
    this.put('team:' + key, rec);
    // Over the limit: forget the teams saved longest ago.
    const all = list().sort((a, b) => b.savedAt - a.savedAt);
    for (const old of all.slice(MAX_TEAMS)) this.sql.exec('DELETE FROM kv WHERE k = ? OR k = ?', 'team:' + old.key, 'tlogo:' + old.key);
    return json({ ok: true, team: rec, teams: list() });
  }

  // ---- Lock Screen banners (push.js)

  // A change to the game: the banner hears about it in a moment (changes close together go as one push).
  async pushSoon(delay = 1200) {
    try {
      if (!pushReady(this.env) || !PUSH_GAMES.includes(this.get('name'))) return;
      const at = await this.ctx.storage.getAlarm();
      if (at == null || at > Date.now() + delay) await this.ctx.storage.setAlarm(Date.now() + delay);
    } catch (e) { console.error('pushSoon', e); }
  }

  // Apple's sign-in token, one for the whole stat keeper (push.js): kept by the object named "push", which the games ask.
  // Each game remembers it in memory too, so it asks only when the worker has restarted or the token is 40 minutes old.
  apns() {
    // this.env with jwt added (through the prototype, so every binding and secret still reads the same)
    return Object.assign(Object.create(this.env), { jwt: async fresh => {
      const now = Date.now() / 1000;
      if (!fresh && jwtMemo && now - jwtMemo.iat < 2400) return jwtMemo.token;
      if (this.get('name') === 'push') jwtMemo = await this.sharedJwt(fresh);
      else {
        const r = await this.env.GAME.get(this.env.GAME.idFromName('push')).fetch('https://stat-keeper/push/jwt', { method: 'POST', body: JSON.stringify({ fresh: !!fresh }) });
        if (!r.ok) throw new Error('push/jwt ' + r.status);
        jwtMemo = await r.json();
      }
      return jwtMemo.token;
    } });
  }
  // A new token after 40 minutes, or when Apple calls it expired, but never within 20 minutes of the last
  async sharedJwt(fresh) {
    const now = Math.floor(Date.now() / 1000);
    let t = this.get('apnsJwt');
    if (!t || now - t.iat >= 2400 || (fresh && now - t.iat >= 1200)) { t = await signApns(this.env); this.put('apnsJwt', t); }
    return t;
  }

  async alarm() {
    if (this.get('name') === 'push') return this.phonesAlarm();
    try { await this.pushTick(); } catch (e) { console.error('push', e.stack || e); await this.alarmIn(pushBackoff(2)); }
  }

  // An alarm in ms from now, unless one is due sooner
  async alarmIn(ms) {
    const at = await this.ctx.storage.getAlarm(), when = Date.now() + Math.max(0, ms);
    if (at == null || at > when) await this.ctx.storage.setAlarm(when);
  }

  // The banners of earlier games still to come down (POST /reset). Before it was a list: one game's.
  oldBanners() { const o = this.get('pushOld'); return !o ? [] : Array.isArray(o) ? o : [{ id: 'old', ...o }]; }

  // One push to each of the game's channels. Answers: the channels it didn't reach and should be tried again (Apple busy,
  // 429 or 5xx, or no answer at all), and a note of each answer in log (GET /pushlog). Other refusals aren't tried again.
  async toChannels(env, channels, p, log) {
    const again = {};
    for (const w of ENVS) if (channels[w]) {
      let r;
      try { r = await broadcast(env, w, channels[w], p); } catch (e) { r = { status: 0, reason: String(e.message || e).slice(0, 80) }; }
      if (r.status !== 200) console.error(`broadcast ${w}: ${r.status} ${r.reason}`);
      if (r.status === 0 || r.status === 429 || r.status >= 500) again[w] = channels[w];
      if (log) {
        const l = log[w] = log[w] || { ok: 0, failed: 0 };
        if (r.status === 200) l.ok++; else l.failed++;
        Object.assign(l, { at: Date.now(), event: p.aps.event, status: r.status, reason: r.reason || '' });
      }
    }
    return again;
  }
  // Channels deleted, as well as they can be (a channel left over does no harm)
  async dropChannels(env, channels) {
    for (const w of ENVS) if (channels && channels[w]) {
      try { await deleteChannel(env, w, channels[w]); } catch (e) { console.error('delete channel', w, e.message); }
    }
  }
  // The game's banners have come down: no channels in meta.push any more
  clearMetaPush(gameId) {
    const m = this.meta();
    if (m.gameId !== gameId || !m.push) return;
    const next = { ...m }; delete next.push;
    this.put('meta', next);
    this.send({ t: 'meta', rev: this.bump(), meta: next });
  }

  async pushTick() {
    const game = this.get('name'), env = this.apns();
    if (!PUSH_GAMES.includes(game) || !pushReady(env)) return;
    this.sport = sportOf(game);
    const now = Date.now(), secs = Math.floor(now / 1000);
    let soon = 0; // ms to the next look, when one is needed
    const later = ms => { ms = Math.max(50, ms); if (!soon || ms < soon) soon = ms; };
    const done = async () => { if (soon) await this.alarmIn(soon); };

    // The last games' banners: ended now, and their channels deleted. Tried again later if Apple didn't take the end.
    const olds = this.oldBanners();
    if (olds.length) {
      const results = {};
      for (const o of olds) {
        const left = o.ended ? {} : await this.toChannels(env, o.channels, payload('end', o.state, { 'dismissal-date': secs }));
        const tries = (o.tries || 0) + 1;
        // channels: the ones still to get the end; all: every one of them, deleted at the end
        if (Object.keys(left).length && tries < PUSH_TRIES) { results[o.id] = { ...o, all: o.all || o.channels, channels: left, tries }; later(pushBackoff(tries - 1)); }
        else { results[o.id] = null; await this.dropChannels(env, o.all || o.channels); }
      }
      // Another new game may have been started while Apple was answering: its entry is kept as it is
      const keep = this.oldBanners().map(o => o.id in results ? results[o.id] : o).filter(Boolean);
      if (keep.length) this.put('pushOld', keep); else this.sql.exec("DELETE FROM kv WHERE k = 'pushOld'");
    }

    const meta = this.meta(), events = this.events(), final = meta.status === 'final';
    let ps = this.get('push');
    if (!ps || ps.gameId !== meta.gameId) ps = { gameId: meta.gameId };
    // Saved only while it's still this game: a new game may have started while Apple was answering
    const same = () => this.meta().gameId === meta.gameId;
    const save = () => { if (same()) this.put('push', ps); };

    // A practice game: nothing goes to phones. Made a practice after its banners started: they come down once it has
    // stayed a practice for PUSH_HOLD (a switch tapped by mistake changes nothing), and its channels go.
    if (meta.practice) {
      if (ps.channels) {
        if (!ps.practiceAt) { ps.practiceAt = now; ps.tries = 0; save(); later(PUSH_HOLD); return done(); }
        if (now - ps.practiceAt < PUSH_HOLD) { later(ps.practiceAt + PUSH_HOLD - now); return done(); }
        const left = ps.ended ? {} : await this.toChannels(env, ps.endLeft || ps.channels,
          payload('end', bannerState(game, meta, thisGames(game, events, ps.start), now), { 'dismissal-date': secs }), ps.log = ps.log || {});
        ps.tries = (ps.tries || 0) + 1;
        if (Object.keys(left).length && ps.tries < PUSH_TRIES) { ps.endLeft = left; save(); later(pushBackoff(ps.tries - 1)); return done(); }
        await this.dropChannels(env, ps.channels);
        if (!same()) return done();
        ps = { gameId: meta.gameId, starts: ps.starts || 0, log: ps.log };
        this.put('push', ps);
        this.clearMetaPush(meta.gameId);
      }
      return done();
    }
    if (ps.practiceAt) { delete ps.practiceAt; delete ps.endLeft; ps.tries = 0; save(); }

    // Reopened after its banners ended (overtime after a FINAL that stayed up): new channels, and the banner starts again.
    if (ps.ended && !final) {
      const was = ps.channels;
      ps = { gameId: meta.gameId, starts: ps.starts || 0, log: ps.log };
      this.put('push', ps);
      this.clearMetaPush(meta.gameId);
      await this.dropChannels(env, was);
    }
    if (ps.ended) return done();
    let state = bannerState(game, meta, thisGames(game, events, ps.start), now);

    if (!ps.channels) {
      // Not started: wait for a game on the schedule to get going: "Start the game" on the stat page, or its first play.
      // The clock alone never starts it: the scorebug shares the gym clock, which runs for a JV game before ours (a banner
      // at 4:10 for a 6:00 game, 2026-12-10).
      const plays = underWay(game, events), lastAt = Math.max(meta.liveAt || 0, ...plays.map(e => e.at || 0));
      if (final || !(plays.length || meta.liveAt) || now - lastAt > 30 * 60000) return done();
      if (ps.waitUntil && now < ps.waitUntil) return done();
      // Started MAX_STARTS times already (reopened, or switched back from practice, again and again): phones aren't alerted again
      if ((ps.starts || 0) >= MAX_STARTS) return done();
      // PUSH_TEST: '1' (local testing, .dev.vars) any game. 'sandbox' or 'production' (a deployed test: wrangler deploy
      // --var PUSH_TEST:sandbox) any game, but only phones in that environment get it: 'sandbox' reaches builds run from
      // Xcode; 'production' reaches TestFlight and App Store phones, so use it only before a version with the banner is
      // released (then only testers have it). A plain deploy turns it off.
      const testing = env.PUSH_TEST === '1' || ENVS.includes(env.PUSH_TEST);
      let start = 0;
      try { start = testing ? now : await scheduledNow(game, now, env); }
      catch (e) { console.error('schedule', e.message); ps.waitUntil = now + 60000; save(); return done(); }
      if (!start) { ps.waitUntil = now + 10 * 60000; save(); return done(); }
      state = bannerState(game, meta, thisGames(game, events, start), now);
      const channels = {};
      for (const w of ENVS.includes(env.PUSH_TEST) ? [env.PUSH_TEST] : ENVS) {
        try { channels[w] = await createChannel(env, w); } catch (e) { console.error(e.message); }
      }
      if (!Object.keys(channels).length) { ps.waitUntil = now + 5 * 60000; save(); return done(); }
      // A new game, or a practice, while the channels were being made: they're not this game's
      const m2 = this.meta();
      if (m2.gameId !== meta.gameId || m2.practice || this.get('push') && this.get('push').channels) { await this.dropChannels(env, channels); return done(); }
      ps = { gameId: meta.gameId, start, channels, last: { s: JSON.stringify(state), at: now }, starts: (ps.starts || 0) + 1, log: ps.log };
      this.put('push', ps);
      // The app follows the channel too (a phone that opens the app during the game)
      const next = { ...m2, push: channels };
      this.put('meta', next);
      this.send({ t: 'meta', rev: this.bump(), meta: next });
      // Started on every registered phone, joined to the channel
      const attrs = attributes(game, m2), title = `${attrs.homeName} vs ${attrs.awayName}`;
      const starts = Object.fromEntries(Object.entries(channels).map(([w, ch]) => [w, payload('start', state, {
        'attributes-type': 'GameActivityAttributes', attributes: attrs, 'input-push-channel': ch,
        alert: { title, body: 'Live on FBCA.TV. Follow the score here.' } })]));
      try { await this.env.GAME.get(this.env.GAME.idFromName('push')).fetch('https://stat-keeper/push/start', { method: 'POST', body: JSON.stringify(starts) }); }
      catch (e) { console.error('push/start', e.message); }
      return done();
    }

    // Started: send what changed, 5 seconds apart at most (Apple turned faster ones down: 429 TooManyRequests), and every
    // 10 minutes anyway (ahead of the stale date). At the final the banner shows Final at once, and ends once the game has
    // stayed final for PUSH_HOLD.
    // A running clock's moment of reaching 0:00 moves by a few milliseconds with each scorebug report: under a second
    // doesn't count as a change.
    if (final && !ps.finalAt) { ps.finalAt = now; ps.tries = 0; save(); }
    if (!final && ps.finalAt) { delete ps.finalAt; delete ps.endLeft; ps.tries = 0; save(); }
    const ending = final && now - ps.finalAt >= PUSH_HOLD;
    if (final && !ending) later(ps.finalAt + PUSH_HOLD - now);
    const s = JSON.stringify({ ...state, ...(state.clockRef != null ? { clockRef: Math.round(state.clockRef) } : {}) }), last = ps.last || { s: '', at: 0 };
    if (!ending && s === last.s && now - last.at < 10 * 60000) return done();
    if (now - last.at < PUSH_GAP) { later(last.at + PUSH_GAP - now); return done(); }
    const p = ending ? payload('end', state, { 'dismissal-date': secs + FINAL_STAYS_MIN * 60 }) : payload('update', state);
    const left = await this.toChannels(env, ending ? ps.endLeft || ps.channels : ps.channels, p, ps.log = ps.log || {});
    const missed = Object.keys(left).length > 0;
    ps.tries = missed ? (ps.tries || 0) + 1 : 0;
    if (ending) {
      // Ended only once Apple took the end (or after PUSH_TRIES tries); until then only the channels it missed are tried again
      if (missed && ps.tries < PUSH_TRIES) { ps.endLeft = left; later(pushBackoff(ps.tries - 1)); }
      else { ps.ended = true; delete ps.endLeft; ps.tries = 0; }
      ps.last = { s, at: now };
    } else {
      // An update Apple didn't take goes again (the same state to a channel that had it does no harm)
      ps.last = { s: missed && ps.tries < PUSH_TRIES ? '' : s, at: now };
      if (missed && ps.tries < PUSH_TRIES) later(Math.max(PUSH_GAP, pushBackoff(ps.tries - 1)));
    }
    // A new game started while Apple was answering: this one's banners are already on their way down (pushOld)
    if (this.meta().gameId === meta.gameId && this.get('push')) this.put('push', ps);
    return done();
  }

  // The phones whose banners start on their own (only in the object named "push")
  phonesTables() {
    this.sql.exec('CREATE TABLE IF NOT EXISTS phones (token TEXT PRIMARY KEY, env TEXT NOT NULL, at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL, env TEXT NOT NULL, body TEXT NOT NULL)');
    // A start push that didn't get through is tried again: how many times so far, and not before when
    try { this.sql.exec('ALTER TABLE outbox ADD COLUMN tries INTEGER NOT NULL DEFAULT 0'); } catch (e) { /* already there */ }
    try { this.sql.exec('ALTER TABLE outbox ADD COLUMN after INTEGER NOT NULL DEFAULT 0'); } catch (e) { /* already there */ }
    // Registrations per address (POST /push/register): k is the address and the window, gone after exp
    this.sql.exec('CREATE TABLE IF NOT EXISTS reglimit (k TEXT PRIMARY KEY, n INTEGER NOT NULL, exp INTEGER NOT NULL)');
    if (this.get('name') !== 'push') this.put('name', 'push');
  }
  // One more registration from this address: false when it has had its share (REG_PER_WINDOW, REG_PER_DAY)
  regAllowed(ip) {
    const now = Date.now(), w = Math.floor(now / REG_WINDOW), d = Math.floor(now / 86400000);
    this.sql.exec('DELETE FROM reglimit WHERE exp < ?', now);
    const keys = [['w:' + w + ':' + ip, (w + 1) * REG_WINDOW, REG_PER_WINDOW], ['d:' + d + ':' + ip, (d + 1) * 86400000, REG_PER_DAY]];
    for (const [k, , max] of keys) { const r = this.sql.exec('SELECT n FROM reglimit WHERE k = ?', k).toArray()[0]; if (r && r.n >= max) return false; }
    for (const [k, exp] of keys) this.sql.exec('INSERT INTO reglimit (k, n, exp) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = n + 1', k, exp);
    return true;
  }
  async phones(request, url) {
    this.phonesTables();
    if (url.pathname === '/push/register') {
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      if (!this.regAllowed(ip)) return json({ error: 'Too many registrations from this address. Try again later.' }, 429);
    }
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return json({ error: 'Send JSON' }, 400);
    // Apple's tokens are bytes in hex: an even number of hex digits, 32 bytes or more
    const tokenOk = t => typeof t === 'string' && t.length % 2 === 0 && /^[0-9a-f]{64,400}$/i.test(t);
    if (url.pathname === '/push/register') {
      if (!tokenOk(body.token) || !ENVS.includes(body.env)) return json({ error: 'Send a token and env' }, 400);
      if (body.old != null && body.old !== '' && !tokenOk(body.old)) return json({ error: 'old must be a token' }, 400);
      if (tokenOk(body.old) && body.old.toLowerCase() !== body.token.toLowerCase()) this.sql.exec('DELETE FROM phones WHERE token = ?', body.old.toLowerCase());
      this.sql.exec('INSERT INTO phones (token, env, at) VALUES (?, ?, ?) ON CONFLICT(token) DO UPDATE SET env = excluded.env, at = excluded.at',
        body.token.toLowerCase(), body.env, Date.now());
      this.sql.exec('DELETE FROM phones WHERE token NOT IN (SELECT token FROM phones ORDER BY at DESC LIMIT ?)', MAX_PHONES);
      return json({ ok: true });
    }
    // Apple's sign-in token for a game (apns())
    if (url.pathname === '/push/jwt') return json(await this.sharedJwt(!!body.fresh));
    if (url.pathname === '/push/start') {
      // A game started: a start push for every phone, sent from the outbox a batch at a time (alarm)
      for (const w of ENVS) if (body[w]) this.sql.exec('INSERT INTO outbox (token, env, body) SELECT token, env, ? FROM phones WHERE env = ?', JSON.stringify(body[w]), w);
      await this.ctx.storage.setAlarm(Date.now() + 100);
      return json({ ok: true });
    }
    return json({ error: 'Not found' }, 404);
  }
  async phonesAlarm() {
    this.phonesTables();
    const batch = this.sql.exec('SELECT id, token, env, body, tries FROM outbox WHERE after <= ? ORDER BY id LIMIT 40', Date.now()).toArray();
    for (let i = 0; i < batch.length; i += 8) {
      await Promise.all(batch.slice(i, i + 8).map(async j => {
        let r;
        try { r = await toDevice(this.apns(), j.env, j.token, JSON.parse(j.body)); }
        catch (e) { console.error('start', e.message); r = { status: 0, reason: String(e.message || e).slice(0, 80) }; }
        // Apple's answer, for GET /pushlog?game=push
        const log = this.get('startLog', {}), l = log[j.env] = log[j.env] || { ok: 0, failed: 0 };
        if (r.status === 200) l.ok++; else l.failed++;
        Object.assign(l, { at: Date.now(), status: r.status, reason: r.reason || '' });
        this.put('startLog', log);
        if (r.status !== 200) console.error(`start ${j.env}: ${r.status} ${r.reason}`);
        // A phone that deleted the app, or a token that's no good: forgotten
        if (r.status === 410 || (r.status === 400 && /BadDeviceToken|DeviceTokenNotForTopic/.test(r.reason))) this.sql.exec('DELETE FROM phones WHERE token = ?', j.token);
        // No answer, or Apple busy (429, 5xx): tried again a little later, up to PUSH_TRIES times
        const again = r.status === 0 || r.status === 429 || r.status >= 500;
        if (again && j.tries + 1 < PUSH_TRIES) this.sql.exec('UPDATE outbox SET tries = tries + 1, after = ? WHERE id = ?', Date.now() + pushBackoff(j.tries), j.id);
        else this.sql.exec('DELETE FROM outbox WHERE id = ?', j.id);
      }));
    }
    const next = this.sql.exec('SELECT MIN(after) AS a, COUNT(*) AS n FROM outbox').one();
    if (next.n) await this.ctx.storage.setAlarm(Math.max(Date.now() + 500, next.a || 0));
  }

  // The pages ask for the whole game when they notice they missed a change.
  async webSocketMessage(ws, msg) {
    if (msg === 'sync') ws.send(JSON.stringify({ t: 'state', ...this.state() }));
  }
  async webSocketClose(ws, code) { try { ws.close(code, 'bye'); } catch (e) { /* already closed */ } }
}

const TV_GAMES = ['basketball', 'soccer', 'baseball', 'softball', 'volleyball', 'football'], TV_SHOW_MS = 12 * 3600000;
// The /tv answers, kept in this worker's memory for as long as they'd be cached (Cloudflare's cache does nothing on
// workers.dev): Roku viewers polling at once cost the games one read between them, per Cloudflare location. A miss
// already being worked out is shared too.
const tvMemo = new Map();
const tvAnswer = async (url, env, origin) => {
  const want = url.searchParams.get('game') || 'auto', practiceOk = url.searchParams.get('practice') === '1';
  if (want !== 'auto' && !TV_GAMES.includes(want)) return json({ error: 'Bad game name' }, 400, origin);
  const memoKey = want + (practiceOk ? '?p' : ''), ttl = (want === 'auto' ? 30 : 5) * 1000;
  let memo = tvMemo.get(memoKey);
  if (!memo || Date.now() > memo.until) {
    memo = { until: Date.now() + ttl, text: tvBody(want, practiceOk, env) };
    tvMemo.set(memoKey, memo);
    memo.text.catch(() => tvMemo.delete(memoKey));
  }
  const text = await memo.text;
  return new Response(text, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + ttl / 1000, ...cors(origin) } });
};
const tvBody = async (want, practiceOk, env) => {
  const read = async g => {
    const r = await env.GAME.get(env.GAME.idFromName(g)).fetch(new Request('https://do/state?game=' + g));
    return r.ok ? r.json() : null;
  };
  const usable = st => st && st.meta && (practiceOk || !st.meta.practice) && Date.now() - tvLatestAt(st) < TV_SHOW_MS;
  // A doubleheader's finished first game isn't the next one's stats (a schedule that can't be read changes nothing): with
  // auto, the next latest game shows instead
  const games = await scheduledGames(env).catch(() => []), showing = (g, st) => usable(st) && !finishedBeforeNext(games, g, st);
  let body = { ok: false, none: true };
  if (want === 'auto') {
    const all = await Promise.all(TV_GAMES.map(g => read(g).catch(() => null)));
    let best = -1;
    all.forEach((st, i) => { if (showing(TV_GAMES[i], st) && (best < 0 || tvLatestAt(st) > tvLatestAt(all[best]))) best = i; });
    if (best >= 0) body = tvView(TV_GAMES[best], all[best]);
  } else {
    const st = await read(want).catch(() => null);
    if (showing(want, st)) body = tvView(want, st);
  }
  return JSON.stringify(body);
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url), origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors(origin) });
    if (origin && !allowedOrigin(origin)) return json({ error: 'Not allowed from this site' }, 403, origin);

    // Saved teams (every sport): GET is open, since they're names, colors and logos that go on air anyway.
    if (url.pathname === '/teams' || url.pathname === '/teams/logo') {
      if (request.method === 'POST' && !await keyMatches((request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''), env.STAT_KEY))
        return json({ error: 'Wrong stat keeper key' }, 401, origin);
      if (request.method !== 'GET' && request.method !== 'POST') return json({ error: 'Not found' }, 404, origin);
      return withCors(await env.GAME.get(env.GAME.idFromName('teams')).fetch(request), origin);
    }

    // The FBCA.TV app's push-to-start token, so its Lock Screen game banner starts on its own (push.js)
    if (url.pathname === '/push/register' && request.method === 'POST') return env.GAME.get(env.GAME.idFromName('push')).fetch(request);

    // The FBCA.TV Roku app's "Watch with stats" (tv.js): one game's scoreboard, plays and box score, ready to draw.
    // ?game=auto finds the game with the latest activity (practice games and games over 12 hours old don't count).
    // Answers are cached for a few seconds, so Roku viewers asking at once cost the game one read between them.
    if (url.pathname === '/tv' && request.method === 'GET') return tvAnswer(url, env, origin);

    const game = clean(url.searchParams.get('game') || 'basketball', 32);
    if (!/^[a-z0-9-]+$/.test(game)) return json({ error: 'Bad game name' }, 400, origin);
    const stub = env.GAME.get(env.GAME.idFromName(game));

    // Reading needs no key, so only the games the pages and apps read can be read (and /pushlog?game=push): a made-up name
    // would otherwise make a new game object.
    const reading = url.pathname === '/ws' || request.method === 'GET' && ['/state', '/archive', '/logo', '/season', '/pushlog'].includes(url.pathname);
    if (reading && !READ_GAMES.includes(game) && !(game === 'push' && url.pathname === '/pushlog')) return json({ error: 'No such game' }, 404, origin);
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return json({ error: 'WebSocket only' }, 426, origin);
      return stub.fetch(request);
    }
    if (request.method === 'GET' && (url.pathname === '/state' || url.pathname === '/archive' || url.pathname === '/logo' || url.pathname === '/season' || url.pathname === '/pushlog')) {
      const r = await stub.fetch(request);
      return withCors(r, origin);
    }
    if (['/events', '/undo', '/meta', '/reset', '/library', '/archive', '/logo', '/season'].includes(url.pathname) && (request.method === 'POST' || url.pathname === '/library')) {
      const given = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
      if (!await keyMatches(given, env.STAT_KEY)) return json({ error: 'Wrong stat keeper key' }, 401, origin);
      const r = await stub.fetch(request);
      return withCors(r, origin);
    }
    return json({ error: 'Not found' }, 404, origin);
  }
};

// Fan vote: stores Player of the Game votes for the EOTA broadcasts.
//
// fbca.tv/vote shows the current vote and sends one vote per device. The soccer graphics
// control page (with the admin key) creates a vote, opens and closes it, and reads the
// tally for the on-air results. Votes live in a D1 database (binding DB).
//
//   GET  /poll?voter=ID        current vote, percentages, and this device's pick
//                              (vote counts too, with the admin key)
//   GET  /media?poll=ID        that vote's player photos and team logos (small images, sent once and
//                              cached, so /poll stays small for phones refreshing every 15 seconds)
//   POST /vote                 { poll, choice, voter }
//   POST /admin                { action: 'create', match, teams, nominees } | { action: 'open' | 'close', poll }
//                              | { action: 'stats', poll, stats } (each nominee's stat line, during the game)
//                              | { action: 'clear', poll } (that vote and its votes; no vote until the next one is created)
//                              with Authorization: Bearer <ADMIN_KEY>
//   Nominees: { num, name, pos, side, stat, photo }; teams: { home: { name, bg, fg, logo }, away: {...} }.
//   Photos and logos are small data: URLs the control page makes; anything else is dropped.

const SITE_ORIGINS = ['https://fbca.tv', 'https://www.fbca.tv'];
// Votes allowed from one internet connection per vote. Loose on purpose: a whole
// stand on the school Wi-Fi shares one address.
const IP_LIMIT = 150;
const MAX_NOMINEES = 6;
// A vote nobody closed closes itself this long after it was opened, so it can't still be running at the next game.
// (OPEN_MS is only set by the tests.)
const openFor = env => Number(env.OPEN_MS) || 6 * 60 * 60 * 1000;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS polls (
     id TEXT PRIMARY KEY, match TEXT NOT NULL, nominees TEXT NOT NULL,
     open INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, closed_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS votes (
     poll_id TEXT NOT NULL, voter TEXT NOT NULL, choice INTEGER NOT NULL,
     ip TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (poll_id, voter))`,
  `CREATE INDEX IF NOT EXISTS votes_by_ip ON votes (poll_id, ip)`,
  `CREATE INDEX IF NOT EXISTS polls_by_time ON polls (created_at)`
];
// The running count per nominee, kept by the database itself as each vote goes in. Every phone asks for the shares
// every 15 seconds, and counting all the votes each time would use up the free plan's daily reads in a big game.
const TALLY = [
  `CREATE TABLE IF NOT EXISTS tally (
     poll_id TEXT NOT NULL, choice INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (poll_id, choice))`,
  `CREATE TRIGGER IF NOT EXISTS votes_tally AFTER INSERT ON votes BEGIN
     INSERT INTO tally (poll_id, choice, n) VALUES (NEW.poll_id, NEW.choice, 1)
       ON CONFLICT (poll_id, choice) DO UPDATE SET n = n + 1;
   END`,
  // Votes from before the tally was kept
  `INSERT OR IGNORE INTO tally (poll_id, choice, n) SELECT poll_id, choice, COUNT(*) FROM votes GROUP BY poll_id, choice`
];
let schemaReady = false;
const ensureSchema = async db => {
  if (schemaReady) return;
  await db.batch(SCHEMA.map(sql => db.prepare(sql)));
  // Added later: the teams (names and colors), the vote's pictures, which pictures there are (so a refresh doesn't
  // read the pictures themselves), whether the vote was cleared, and when it was last opened. Older databases get the columns once.
  const { results } = await db.prepare('PRAGMA table_info(polls)').all();
  const have = new Set(results.map(r => r.name));
  for (const [col, type] of [['teams', 'TEXT'], ['media', 'TEXT'], ['pics', 'TEXT'], ['cleared', 'TEXT'], ['opened_at', 'INTEGER']]) if (!have.has(col)) {
    try { await db.prepare(`ALTER TABLE polls ADD COLUMN ${col} ${type}`).run(); }
    catch (e) { if (!/duplicate column/i.test(String(e))) throw e; }   // another copy of the worker just added it
  }
  // One transaction, so no vote falls between the count and the trigger that keeps it.
  if (!await db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'trigger' AND name = 'votes_tally'").first())
    await db.batch(TALLY.map(sql => db.prepare(sql)));
  schemaReady = true;
};

// The site (and local testing) may read and vote; the control page may also be opened
// as a local file (Origin "null"), which is fine for calls that carry the admin key.
const allowedOrigin = (origin, admin) =>
  SITE_ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) || (admin && origin === 'null');

const cors = origin => ({
  'Access-Control-Allow-Origin': origin || SITE_ORIGINS[0],
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
  'Vary': 'Origin'
});
const json = (body, status, origin) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(origin) }
});

const clean = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim();   // (the control pages' fvClean does the same)
// A small picture from the control page: an image data: URL, or nothing.
const MAX_PIC = 80000;
const pic = v => typeof v === 'string' && v.length <= MAX_PIC && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : '';
const color = v => /^#[0-9a-f]{6}$/i.test(v || '') ? v : '';
const team = t => ({ name: clean(t?.name, 30), bg: color(t?.bg), fg: color(t?.fg) });
const voterOk = v => typeof v === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(v);

const sha256 = async text => {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
};

// Constant-time comparison for the admin key.
const sameKey = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

// The newest vote, without its pictures (up to about 480 KB); none if it was cleared. Left open too long, it's closed here.
const currentPoll = async env => {
  const p = await env.DB.prepare('SELECT id, match, nominees, open, created_at, opened_at, closed_at, teams, pics, cleared FROM polls ORDER BY created_at DESC LIMIT 1').first();
  if (!p || p.cleared) return null;
  const now = Date.now(), old = now - openFor(env);
  if (p.open && (p.opened_at || p.created_at) <= old) {
    // Checked again as it's written: Open may have been pressed since
    const r = await env.DB.prepare('UPDATE polls SET open = 0, closed_at = ? WHERE id = ? AND open = 1 AND COALESCE(opened_at, created_at) <= ?').bind(now, p.id, old).run();
    if (r.meta.changes) { p.open = 0; p.closed_at = now; }
  }
  return p;
};
// Made but not opened yet: the control page makes a vote, then opens it. Fans aren't told of it until then.
const unopened = p => !p.open && !p.opened_at && !p.closed_at;
// Which pictures a vote has: { photos: [true, false…], logos: { home, away } }
const picsOf = media => ({ photos: (media.photos || []).map(x => !!x), logos: { home: !!(media.logos || {}).home, away: !!(media.logos || {}).away } });

// The network a vote came from: an IPv4 address, or an IPv6 address's first half (/64). One phone or home has the whole
// second half to itself, so counting full IPv6 addresses would limit nothing.
const network = ip => {
  const v = String(ip || 'unknown').toLowerCase().split('%')[0];
  if (!v.includes(':')) return v;
  const v4 = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) return v4[1];
  const [a, b] = v.split('::'), head = a ? a.split(':') : [], tail = b ? b.split(':') : [];
  const full = v.includes('::') ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return full.slice(0, 4).map(x => x.replace(/^0+(?=.)/, '')).join(':') + '::/64';
};

// What every caller gets back: the vote, each player's share, who leads, and (for a voter)
// their own pick. Vote counts stay private: only the control page, with the key, gets them.
const state = async (env, voter, counts = false) => {
  const db = env.DB, p = await currentPoll(env);
  if (!p || (unopened(p) && !counts)) return { poll: null };
  const nominees = JSON.parse(p.nominees);
  const totals = nominees.map(() => 0);
  const { results } = await db.prepare('SELECT choice, n FROM tally WHERE poll_id = ?').bind(p.id).all();
  for (const r of results) if (r.choice >= 0 && r.choice < totals.length) totals[r.choice] = r.n;
  let mine = null;
  if (voterOk(voter)) {
    const row = await db.prepare('SELECT choice FROM votes WHERE poll_id = ? AND voter = ?').bind(p.id, voter).first();
    if (row) mine = row.choice;
  }
  const total = totals.reduce((a, b) => a + b, 0), top = Math.max(...totals);
  // Which pictures exist (the pictures themselves come from /media, once per vote). A vote from before this was kept
  // has it worked out once.
  let pics = p.pics ? JSON.parse(p.pics) : null;
  if (!pics) {
    const m = await db.prepare('SELECT media FROM polls WHERE id = ?').bind(p.id).first();
    pics = picsOf(m && m.media ? JSON.parse(m.media) : {});
    await db.prepare('UPDATE polls SET pics = ? WHERE id = ?').bind(JSON.stringify(pics), p.id).run();
  }
  return {
    poll: { id: p.id, match: p.match, open: !!p.open, at: p.opened_at || p.created_at,   // at: when it was last opened (ms), for the date on old results
            teams: p.teams ? JSON.parse(p.teams) : null,
            nominees: nominees.map((n, i) => ({ ...n, photo: !!pics.photos[i] })),
            logos: pics.logos },
    pct: totals.map(t => total ? Math.round(t / total * 100) : 0),
    leaders: total ? totals.flatMap((t, i) => t === top ? [i] : []) : [],
    mine,
    ...(counts ? { totals, total } : {})
  };
};

const vote = async (request, env, origin) => {
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Send JSON.' }, 400, origin); }
  const { poll, choice, voter } = body || {};
  if (!voterOk(voter)) return json({ error: 'Missing device id.' }, 400, origin);
  const p = await currentPoll(env);
  if (!p || p.id !== poll) return json({ error: 'This vote has ended.', ...(await state(env, voter)) }, 409, origin);
  if (!p.open) return json({ error: unopened(p) ? 'Voting isn’t open yet.' : 'Voting is closed.', ...(await state(env, voter)) }, 409, origin);
  const n = JSON.parse(p.nominees).length;
  if (!Number.isInteger(choice) || choice < 0 || choice >= n) return json({ error: 'Pick one of the players.' }, 400, origin);

  const ip = await sha256(p.id + '|' + network(request.headers.get('CF-Connecting-IP')));
  const used = await env.DB.prepare('SELECT COUNT(*) AS n FROM votes WHERE poll_id = ? AND ip = ?').bind(p.id, ip).first();
  if (used.n >= IP_LIMIT) return json({ error: 'Too many votes from this connection.', ...(await state(env, voter)) }, 429, origin);

  // First vote counts; voting again from the same device changes nothing. Only while the vote is open, checked as the
  // vote goes in: Close may have been pressed since the check above.
  await env.DB.prepare('INSERT OR IGNORE INTO votes (poll_id, voter, choice, ip, at) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM polls WHERE id = ? AND open = 1)')
    .bind(p.id, voter, choice, ip, Date.now(), p.id).run();
  const now = await state(env, voter);
  if (now.mine == null) return json({ error: 'Voting is closed.', ...now }, 409, origin);
  return json(now, 200, origin);
};

const hasKey = (request, env) =>
  !!env.ADMIN_KEY && sameKey((request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''), env.ADMIN_KEY);

const admin = async (request, env, origin) => {
  if (!hasKey(request, env)) return json({ error: 'Wrong admin key.' }, 401, origin);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'Send JSON.' }, 400, origin); }
  const { action } = body || {};

  if (action === 'create') {
    const given = (Array.isArray(body.nominees) ? body.nominees : []).filter(n => clean(n?.name, 30)).slice(0, MAX_NOMINEES);
    const nominees = given.map(n => ({ num: clean(n?.num, 3), name: clean(n?.name, 30), pos: clean(n?.pos, 20),
                                       side: n?.side === 'away' ? 'away' : 'home', stat: clean(n?.stat, 60) }));
    if (nominees.length < 2) return json({ error: 'Add at least two players.' }, 400, origin);
    const t = body.teams || {};
    const teams = { home: team(t.home), away: team(t.away) };
    const media = { photos: given.map(n => pic(n?.photo)), logos: { home: pic(t.home?.logo), away: pic(t.away?.logo) } };
    const id = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO polls (id, match, nominees, open, created_at, teams, media, pics) VALUES (?, ?, ?, 0, ?, ?, ?, ?)')
      .bind(id, clean(body.match, 60), JSON.stringify(nominees), Date.now(), JSON.stringify(teams), JSON.stringify(media), JSON.stringify(picsOf(media))).run();
    return json(await state(env, null, true), 200, origin);
  }

  // During the game: each nominee's current stat line ("2 GOALS · 1 ASSIST").
  if (action === 'stats') {
    const p = await currentPoll(env);
    if (!p || p.id !== body.poll) return json({ error: 'That vote is no longer the current one.' }, 409, origin);
    const stats = Array.isArray(body.stats) ? body.stats : [];
    const nominees = JSON.parse(p.nominees).map((n, i) => ({ ...n, stat: clean(stats[i], 60) }));
    await env.DB.prepare('UPDATE polls SET nominees = ? WHERE id = ?').bind(JSON.stringify(nominees), p.id).run();
    return json(await state(env, null, true), 200, origin);
  }

  if (action === 'open' || action === 'close') {
    const p = await currentPoll(env);
    if (!p || p.id !== body.poll) return json({ error: 'That vote is no longer the current one.' }, 409, origin);
    await (action === 'open' ? env.DB.prepare('UPDATE polls SET open = 1, opened_at = ?, closed_at = NULL WHERE id = ?')
      : env.DB.prepare('UPDATE polls SET open = 0, closed_at = ? WHERE id = ? AND open = 1')).bind(Date.now(), p.id).run();
    return json(await state(env, null, true), 200, origin);
  }

  // Between games: remove this vote's votes, so fbca.tv/vote shows that nothing is running. Only the vote the control
  // page was showing: another sport may have started a new one since. Its row stays, marked cleared (an earlier vote
  // must not come back as the current one), and earlier votes keep their results but not their players' photos.
  if (action === 'clear') {
    const p = await currentPoll(env);
    if (!body.poll) return json({ error: 'Reload the control page, then clear the vote again.' }, 409, origin);
    if (!p || p.id !== body.poll) return json({ error: 'That vote is no longer the current one, so nothing was cleared.' }, 409, origin);
    await env.DB.batch([
      env.DB.prepare('UPDATE polls SET cleared = 1, open = 0, closed_at = ? WHERE id = ?').bind(Date.now(), p.id),
      env.DB.prepare('DELETE FROM votes WHERE poll_id = ?').bind(p.id),
      env.DB.prepare('DELETE FROM tally WHERE poll_id = ?').bind(p.id),
      env.DB.prepare('UPDATE polls SET media = NULL WHERE media IS NOT NULL AND created_at <= (SELECT created_at FROM polls WHERE id = ?)').bind(p.id)
    ]);
    return json(await state(env, null, true), 200, origin);
  }

  return json({ error: 'Unknown action.' }, 400, origin);
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const isAdmin = url.pathname === '/admin';
    // The control page also reads the tally (/poll, with the key), and may be a local file
    const keyed = isAdmin || (url.pathname === '/poll' && hasKey(request, env));
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors(allowedOrigin(origin, true) ? origin : '') });
    if (origin && !allowedOrigin(origin, keyed)) return json({ error: 'Not allowed from this site.' }, 403, '');

    await ensureSchema(env.DB);
    if (request.method === 'GET' && url.pathname === '/poll')
      return json(await state(env, url.searchParams.get('voter'), hasKey(request, env)), 200, origin);
    if (request.method === 'GET' && url.pathname === '/media') {
      const p = await env.DB.prepare('SELECT media FROM polls WHERE id = ?').bind(url.searchParams.get('poll') || '').first();
      const media = p && p.media ? JSON.parse(p.media) : { photos: [], logos: {} };
      // A vote's pictures never change, so phones keep them for the day.
      return new Response(JSON.stringify(media), { status: p ? 200 : 404, headers: { 'Content-Type': 'application/json',
        'Cache-Control': p ? 'public, max-age=86400, immutable' : 'no-store', ...cors(origin) } });
    }
    if (request.method === 'POST' && url.pathname === '/vote') return vote(request, env, origin);
    if (request.method === 'POST' && isAdmin) return admin(request, env, origin);
    return json({ error: 'Not found.' }, 404, origin);
  }
};

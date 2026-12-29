// Live scores on iPhone Lock Screens: the FBCA.TV app's game banner (a Live Activity), sent through Apple's push service.
//
// iOS 18 banners can follow a broadcast channel: one push to the channel updates every phone showing that game, so the
// stat keeper never needs to know who's watching. Each game gets a channel in each of Apple's two environments
// (production: App Store and TestFlight builds; sandbox: builds run from Xcode), shared with the app in meta.push.
//
//   1. The app sends its push-to-start token (POST /push/register), kept in the object named "push".
//   2. When a game on fbca.tv's schedule gets going ("Start the game" on the stat page, or its first play; not the clock
//      alone, which also runs for a JV game before ours), the game makes its
//      channels and the banner is started on every registered phone, already joined to the channel. Phones that open
//      the app during the game join the channel the same way.
//   3. Each change to the score, clock, period or latest play goes to the channel (5 seconds apart at most). At the
//      final the banner shows Final at once and ends once the game has stayed final 90 seconds (a FINAL taken back for
//      overtime doesn't end it); it then stays on the Lock Screen half an hour. A game reopened after that starts again.
//      A push Apple turns down (429, 5xx) or that gets no answer is tried again, a little later each time.
//   4. A new game (POST /reset) clears the last one's banners and deletes its channels.
//
// The banner's content is GameActivityAttributes in the app (GameActivity.swift), filled the way the app's
// LiveActivityController.state() fills it: keep the two in step.
//
// Volleyball (the volleyball box score spec): the score is sets won, the period "Set 3" ("End of set 2" between sets),
// and the clock line the set's points, away-home ("18-15"), never running.
//
// Football: the score and quarter from the plays (graphics/football.js), the clock as basketball's, and none in overtime.
// The banner only draws what it's sent, so app versions from before football show it too.
//
// Settings: APNS_KEY (secret: the .p8 key's text), APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE (wrangler.toml [vars]).

import VB from '../../graphics/volleyball.js';
import FB from '../../graphics/football.js';
import BB from '../../graphics/baseball.js';
import { vbPlays, vbPeriod } from './tv.js';

export const PUSH_GAMES = ['basketball', 'soccer', 'baseball', 'softball', 'volleyball', 'football']; // the games the app follows
export const ENVS = ['production', 'sandbox'];
const HOST = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' };
const MANAGE = { production: 'https://api-manage-broadcast.push.apple.com:2196', sandbox: 'https://api-manage-broadcast.sandbox.push.apple.com:2195' };
// What the crew sets up before a game, which doesn't mean it has started: football's coin toss, volleyball's lineups, the
// batter or a starting pitcher picked. (A set starting, a pitch or a play does.)
const SETUP = { football: ['fix'], volleyball: ['lineup', 'lib', 'fix'], baseball: ['fix', 'pc'], softball: ['fix', 'pc'] };
export const underWay = (game, events) => events.filter(e => !(SETUP[game] || []).includes(e.type));
export const STALE_MIN = 20, FINAL_STAYS_MIN = 30;
// APNS_TEST_URL (local testing only, .dev.vars: a stand-in for Apple on this computer, e.g. http://127.0.0.1:18800)
// takes the place of both of Apple's addresses. Never set it on a deployed worker.
const host = (env, which) => env.APNS_TEST_URL || HOST[which];
const manage = (env, which) => env.APNS_TEST_URL || MANAGE[which];

export const pushReady = env => !!(env.APNS_KEY && env.APNS_KEY_ID && env.APNS_TEAM_ID && env.APNS_BUNDLE);

// ---- Signing in to Apple: a JWT signed with the .p8 key, good for an hour; a new one every 40 minutes.
// Apple allows a new one at most every 20 minutes for the whole key (more often: 429 TooManyProviderTokenUpdates), so
// the stat keeper shares one, kept in storage by the object named "push" (worker.js apns()), which passes env.jwt.
// The fallback here, kept only in memory, is lost whenever Cloudflare restarts the worker.

let signed = null;
const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = s => new TextEncoder().encode(s);
export async function signApns(env) {
  const now = Math.floor(Date.now() / 1000);
  const der = Uint8Array.from(atob(env.APNS_KEY.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc(JSON.stringify({ alg: 'ES256', kid: env.APNS_KEY_ID }))), claims = b64u(enc(JSON.stringify({ iss: env.APNS_TEAM_ID, iat: now })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc(head + '.' + claims)));
  return { iat: now, token: head + '.' + claims + '.' + b64u(sig) };
}
async function apnsToken(env, fresh = false) {
  if (env.jwt) return env.jwt(fresh);
  if (!signed || fresh || Date.now() / 1000 - signed.iat >= 2400) signed = await signApns(env);
  return signed.token;
}

// One request to Apple, signed; once more with a new token if Apple says the old one expired.
async function apple(env, url, { method = 'POST', headers = {}, body } = {}) {
  for (let i = 0; i < 2; i++) {
    const r = await fetch(url, { method, headers: { authorization: 'bearer ' + await apnsToken(env, i > 0), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await r.text();
    let reason = '';
    try { reason = JSON.parse(text).reason || ''; } catch (e) { /* no body */ }
    if (r.status === 403 && reason === 'ExpiredProviderToken' && i === 0) continue;
    return { status: r.status, reason, channel: r.headers.get('apns-channel-id') || '' };
  }
}

export async function createChannel(env, which) {
  // Message storage 1: Apple keeps the latest push for phones that were offline, so they catch up when they're back.
  const r = await apple(env, `${manage(env, which)}/1/apps/${env.APNS_BUNDLE}/channels`,
    { headers: { 'content-type': 'application/json' }, body: { 'message-storage-policy': 1, 'push-type': 'LiveActivity' } });
  if (r.status !== 201 && r.status !== 200 || !r.channel) throw new Error(`${which} channel: ${r.status} ${r.reason}`);
  return r.channel;
}
export const deleteChannel = (env, which, id) =>
  apple(env, `${manage(env, which)}/1/apps/${env.APNS_BUNDLE}/channels`, { method: 'DELETE', headers: { 'apns-channel-id': id } });

// Apple requires apns-expiration on a broadcast (without it, every one is turned down). Our channels keep the latest push
// (message storage 1), so a phone that was offline gets it when it's back, until it expires: an update after STALE_MIN
// (the banner shows as out of date by then anyway), an end after FINAL_STAYS_MIN.
export const broadcast = (env, which, channel, payload) => {
  const secs = Math.floor(Date.now() / 1000), event = payload && payload.aps && payload.aps.event;
  const expires = secs + (event === 'end' ? FINAL_STAYS_MIN : STALE_MIN) * 60;
  return apple(env, `${host(env, which)}/4/broadcasts/apps/${env.APNS_BUNDLE}`, {
    headers: { 'apns-channel-id': channel, 'apns-push-type': 'liveactivity', 'apns-priority': '10', 'apns-expiration': String(expires),
               'content-type': 'application/json' }, body: payload });
};

export const toDevice = (env, which, token, payload) => apple(env, `${host(env, which)}/3/device/${token}`, {
  headers: { 'apns-push-type': 'liveactivity', 'apns-topic': env.APNS_BUNDLE + '.push-type.liveactivity', 'apns-priority': '10',
             'content-type': 'application/json' }, body: payload });

// ---- Is a game of this sport on fbca.tv's schedule now? (So a test game on the stat page doesn't start banners.)

// The game's scheduled start (ms), or 0 if none is on now.
const isOff = g => [g.status, g.notes].some(x => /^(cancell?ed|postponed)$/i.test(String(x || '').trim()));
export async function scheduledGames(env) {
  const r = await fetch((env && env.SCHEDULE_URL) || 'https://fbca.tv/schedule.json', { cf: { cacheTtl: 300 } });
  return r.ok ? (await r.json()).games || [] : [];
}
export async function scheduledNow(game, now = Date.now(), env = null) {
  const g = (await scheduledGames(env)).find(g => String(g.sport || '').toLowerCase().includes(game)
    && !isOff(g)
    && now >= Date.parse(g.start) - 2 * 3600e3 && now <= Date.parse(g.start) + 4 * 3600e3);
  return g ? Date.parse(g.start) : 0;
}

// On a doubleheader day (girls at 5, boys at 7): is this game the earlier one, over, with the next one's window open? Its
// stats must not show as the next game's until the crew starts that one. Over: final, or nothing in it for 30 minutes.
// The same rule as fbca.tv's (owner and isScheduled in boxscore/live.js). Days are Central: the server's clock is UTC.
export const finishedBeforeNext = (games, game, st, now = Date.now()) => {
  const day = ms => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  const m = st.meta, plays = (st.events || []).map(e => e.at || 0), lastAt = Math.max(m.startedAt || 0, m.liveAt || 0, ...plays);
  if (m.status !== 'final' && now - lastAt < 30 * 60000) return false;
  const those = (games || []).filter(g => String(g.sport || '').toLowerCase().includes(game) && !isOff(g) && day(Date.parse(g.start)) === day(lastAt)), today = those.map(g => Date.parse(g.start));
  if (today.length < 2) return false;
  const since = Math.min(...today) - 2 * 3600e3, started = Math.max(0, ...[m.startedAt, m.liveAt].filter(t => t >= since));
  const at = started || Math.min(...plays.filter(t => t >= since), lastAt);
  // (New Game can be pressed early, after the first game: with no "Start the game", a first play from 10 minutes before
  // the later game's start says it's that one. Or it's the first game starting late: the team's saved label says, else New
  // Game pressed before the first game's start does)
  const firstPlay = Math.min(...plays.filter(t => t >= since)), found = !(m.liveAt >= since) && isFinite(firstPlay) ? Math.max(0, ...today.filter(t => t - 10 * 60000 <= firstPlay)) : 0;
  const said = [...new Set((JSON.stringify([m.saved, m.names]).match(/\b(girls|boys)\b/gi) || []).map(x => x.toLowerCase()))], its = said.length === 1 ? those.filter(g => String(g.sport).toLowerCase().includes(said[0])) : [];
  const late = found <= Math.min(...today) ? 0 : its.length === 1 ? Date.parse(its[0].start) : m.startedAt > Math.min(...today) ? found : 0;
  const mine = late || [...today].sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0];
  return today.some(t => t > mine && now >= t - 5 * 60000 && now <= t + 3 * 3600e3);
};

// ---- The banner's content, as LiveActivityController.state() in the app works it out

const PERIODS = { '1Q': '1st', '2Q': '2nd', '3Q': '3rd', '4Q': '4th', OT: 'OT', OT2: '2OT', OT3: '3OT', OT4: '4OT', '1H': '1st half', '2H': '2nd half', OT1: 'OT', SO: 'Shootout' };
// A soccer penalty shootout (period SO): each kick is a 'pkm' with note 'SO goal' or 'SO miss', never in the score (as in
// boxscore/live.js). With kicks taken, the banner's period line carries the tally, "PKs 4-3" (away first).
const soKick = e => e.type === 'pkm' && (e.note === 'SO goal' || e.note === 'SO miss');
const BASKETBALL = { m2: 'made a 2-pointer', x2: 'missed a 2-pointer', m3: 'made a 3-pointer', x3: 'missed a 3-pointer', mft: 'made a free throw',
  xft: 'missed a free throw', oreb: 'offensive rebound', dreb: 'defensive rebound', ast: 'assist', stl: 'steal', blk: 'block', to: 'turnover', pf: 'foul', timeout: 'timeout' };
const SOCCER = { goal: 'GOAL', ast: 'assist', sog: 'shot on target', shot: 'shot off target', save: 'save', corner: 'corner kick', foul: 'foul',
  offside: 'offside', yc: 'yellow card', rc: 'red card', og: 'OWN GOAL', throw: 'throw-in', fk: 'free kick', goalkick: 'goal kick', hand: 'handball', pkm: 'missed penalty kick' };
const RESULTS = { '1B': 'Single', '2B': 'Double', GRD: 'Ground-rule double', '3B': 'Triple', HR: 'Home run', BB: 'Walk', IBB: 'Intentional walk',
  HBP: 'Hit by pitch', K: 'Strikeout swinging', KL: 'Strikeout looking', GO: 'Ground out', FO: 'Fly out', LO: 'Line out', PO: 'Pop out',
  E: 'Reached on error', FC: "Fielder's choice", SAC: 'Sacrifice bunt', SF: 'Sacrifice fly', DP: 'Double play', TP: 'Triple play',
  KD: 'Dropped 3rd strike, safe', CI: "Catcher's interference" };
const RUNS = { SB: 'Stolen base', CS: 'Caught stealing', WP: 'Wild pitch', PB: 'Passed ball', BK: 'Balk', PK: 'Picked off',
  E: 'Advanced on an error', ADV: 'Runner advanced', OUT: 'Runner out' };
const ord = n => n + ([11, 12, 13].includes(n % 100) ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
const isBall = game => game === 'baseball' || game === 'softball';
// This game's plays, given its scheduled start (ms): those from more than 2 hours before it are the last game's, left behind
// if the crew didn't start a new one. Left out, as in the app and on fbca.tv, or the banner went back and forth between the two.
export const thisGames = (game, events, start) => !start ? events
  : isBall(game) ? BB.from(events, start - 2 * 3600e3) : events.filter(e => (e.at || 0) >= start - 2 * 3600e3);
// Swift's default date coding: seconds since 1 January 2001
const swiftDate = ms => ms / 1000 - 978307200;

/** "Fort Bend Christian Academy" → "FBCA", "St. Thomas" → "ST", "Kinkaid" → "KINK" */
export function initials(name) {
  const words = String(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length >= 2) return words.slice(0, 4).map(w => w[0]).join('').toUpperCase();
  return (words[0] || String(name)).slice(0, 4).toUpperCase();
}
const isFBCA = name => /\bFBCA\b/.test(String(name).toUpperCase()) || String(name).toUpperCase().includes('FORT BEND CHRISTIAN');
const teamName = (meta, side) => (meta.names || {})[side] || (side === 'home' ? 'FBCA' : 'Opponent');

export function attributes(game, meta) {
  const name = s => teamName(meta, s), color = s => (meta.colors || {})[s] || '#333333';
  return { gameId: (meta.gameId || '') + '-' + game, sport: game, homeName: name('home'), awayName: name('away'),
           homeAbbr: initials(name('home')), awayAbbr: initials(name('away')), homeColor: color('home'), awayColor: color('away') };
}

export function bannerState(game, meta, events, now = Date.now()) {
  const m = meta, period = m.period || '', status = m.status || '';
  const playerName = (side, id) => {
    const p = id !== 'team' && ((m.rosters || {})[side] || []).find(x => x.id === id);
    return p ? (p.num ? '#' + p.num + ' ' : '') + p.name : teamName(m, side);
  };
  // Each team's logo: the one the scorebug shared (the app saves the file), or FBCA's built-in eagle.
  const logo = side => {
    const v = ((m.logos || {})[side] || {}).v;
    return v ? `${game}-${side}-${v}.png` : isFBCA(teamName(m, side)) ? 'bundle:fbca-eagle' : '';
  };
  const base = { status, homeLogo: logo('home'), awayLogo: logo('away') };

  if (isBall(game)) {
    const last = [...events].reverse().find(e => e.data && e.data.sit), t = (last && last.data.sit) || {};
    const sc = t.score || {}, e = [...events].reverse().find(x => ['pa', 'br', 'pc'].includes(x.type));
    let lastPlay = '', side = '';
    if (e) {
      const d = e.data || {}, runs = (d.runs || []).length, r = d.r || '';
      const title = e.type === 'pa' ? (r === 'HR' && runs === 4 ? 'Grand slam' : RESULTS[r] || r) : e.type === 'br' ? RUNS[r] || r : 'Pitching change';
      const who = e.type === 'pc' || e.player !== 'team' ? playerName(e.side, e.player) : teamName(m, e.side);
      lastPlay = who + ' · ' + (e.type === 'pc' ? 'now pitching' : title.toLowerCase()) + (runs ? ` · ${runs} ` + (runs === 1 ? 'run scores' : 'runs score') : '');
      side = e.side;
    } else if (m.liveAt) lastPlay = 'Game start';
    return { homeScore: sc.home || 0, awayScore: sc.away || 0, period: `${t.b || 0}-${t.s || 0} · ${t.o || 0} out`, ...base,
             clockRunning: false, clockText: (t.top === false ? '▼ ' : '▲ ') + ord(t.inn || 1), lastPlay, lastPlaySide: side };
  }

  if (game === 'volleyball') {
    // The latest play as fbca.tv's box score words it: "#10 Ava Reed · kill, set by #14 Young", "FBCA · timeout (1 left)"
    const t = VB.replay(m, events), lp = [...vbPlays(m, events)].reverse().find(p => !p.close);
    const pts = t.live ? t.sc : t.hist[t.hist.length - 1];
    return { homeScore: t.sets.home || 0, awayScore: t.sets.away || 0, period: vbPeriod(m, t), ...base, clockRunning: false,
             clockText: pts ? pts.away + '-' + pts.home : '', lastPlay: lp ? lp.who + ' · ' + lp.what : m.liveAt ? 'Game start' : '',
             lastPlaySide: lp ? lp.side : '' };
  }

  if (game === 'football') {
    const names = { home: teamName(m, 'home'), away: teamName(m, 'away') }, g = FB.replay(m, events), q = g.sit.q, ot = /OT/.test(q);
    // Halftime is the scorebug's; it's over once the 3rd quarter starts, whatever the scorebug still says
    const st = status === 'half' && q !== '2Q' ? '' : status, c = m.clock;
    const fresh = !ot && !!c && m.clockSrc === 'scorebug' && now - (m.clockAt || 0) < 150000;
    const running = fresh && !!c.run && !st, left = fresh ? Math.max(0, (c.base || 0) - (c.run ? Math.max(0, now - (c.startedAt || now)) : 0)) : 0, sec = Math.ceil(left / 1000);
    // The latest play or timeout. A score says so first: the banner has one line for it.
    const p = [...g.plays].reverse().find(x => x.e.type === 'play' || x.e.type === 'to');
    let lastPlay = m.liveAt ? 'Game start' : '', side = '';
    if (p) {
      const kind = p.e.type === 'play' ? FB.scoreKind(p.before, p.after, p.e) : '', scorer = kind && FB.SIDES.find(s => p.after.sc[s] > p.before.sc[s]);
      side = scorer || p.e.side;
      if (p.e.type === 'to') lastPlay = `Timeout (${p.after.to[p.e.side]} left)`;
      else {
        lastPlay = FB.describe(p.e, p.before, p.after, playerName, names);
        if (kind) {
          // (the words of a two-point try or a safety with nothing more to tell already start with it)
          const title = { TD: 'Touchdown', FG: 'Field goal', XP: 'Extra point', SAF: 'Safety' }[kind] || (FB.dataOf(p.e).dret ? 'Try returned for 2' : 'Two-point try');
          const words = lastPlay.replace(', TOUCHDOWN ' + names[scorer], '').replace(', SAFETY', '');
          lastPlay = words.startsWith(title) ? words : title + ': ' + words.replace(/^Two-point try: /, '');
        }
      }
    }
    return { homeScore: g.sit.sc.home, awayScore: g.sit.sc.away, period: { '1Q': '1st', '2Q': '2nd', '3Q': '3rd', '4Q': '4th' }[q] || q, ...base, status: st, clockRunning: running,
             ...(running ? { clockRef: swiftDate((c.startedAt || 0) + (c.base || 0)) } : {}),
             clockText: running ? '' : st === 'final' ? 'Final' : st === 'half' ? 'Half' : fresh ? Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0') : '', lastPlay, lastPlaySide: side };
  }

  const score = { home: 0, away: 0 };
  for (const e of events) {
    if (game === 'soccer') { if (e.type === 'goal') score[e.side]++; if (e.type === 'og') score[e.side === 'home' ? 'away' : 'home']++; }
    else score[e.side] += { m2: 2, m3: 3, mft: 1 }[e.type] || 0;
  }
  // The clock: running on its own on the Lock Screen from a reference moment, or the time shown while stopped.
  const c = m.clock || {}, half = (m.halfMin || 40) * 60000, ot = (m.otMin || 10) * 60000;
  const fresh = m.clockSrc === 'scorebug' && now - (m.clockAt || 0) < 150000;
  let running = false, ref = null, text = '';
  if (c.run && status !== 'final' && status !== 'half' && period !== 'SO') { // no match clock in a shootout
    if (game === 'soccer') { running = true; ref = (c.startedAt || 0) - (c.base || 0) - ({ '2H': half, OT1: 2 * half, OT2: 2 * half + ot }[period] || 0); }
    else if (fresh) { running = true; ref = (c.startedAt || 0) + (c.base || 0); }
  }
  if (!running) {
    if (status === 'final') text = 'Final';
    else if (status === 'half') text = 'Half';
    else if (m.clock && game === 'soccer' && period !== 'SO' && (c.run || c.base)) {
      const ms = (c.base || 0) + (c.run ? Math.max(0, now - (c.startedAt || now)) : 0), hm = m.halfMin || 40, om = m.otMin || 10;
      const start = { '1H': 0, '2H': hm, OT1: 2 * hm, OT2: 2 * hm + om }[period || '1H'] || 0, len = period.startsWith('OT') ? om : hm;
      const into = Math.floor(ms / 60000) + 1;
      text = (into > len ? `${start + len}+${into - len}` : `${start + into}`) + "'";
    } else if (m.clock && game !== 'soccer' && m.clockSrc === 'scorebug' && now - (m.clockAt || 0) <= 150000) {
      const sec = Math.ceil(Math.max(0, (c.base || 0) - (c.run ? Math.max(0, now - (c.startedAt || now)) : 0)) / 1000);
      text = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
    }
  }
  // The latest play: "#24 Hayden Woodbury · block", "Timeout (2 left)"
  let lastPlay = '', side = '';
  const e = [...events].reverse().find(x => x.type !== 'in' && x.type !== 'out');
  if (e) {
    let what = (game === 'soccer' ? SOCCER : BASKETBALL)[e.type] || e.type;
    if (e.type === 'timeout' && e.note) what += ` (${e.note})`;
    if (game === 'soccer' && e.type === 'goal' && e.note === 'PK') what = 'PENALTY KICK GOAL';
    if (game === 'soccer' && soKick(e)) what = e.note === 'SO goal' ? 'shootout kick scored' : 'shootout kick missed';
    if (game === 'soccer' && e.type === 'rc' && e.note === '2Y') what = 'second yellow, red card';
    let who = playerName(e.side, e.player);
    if (e.type === 'og') { const own = teamName(m, e.side); who = e.player === 'team' ? own + ' defender' : who + ` (${own})`; }
    lastPlay = e.type === 'timeout' ? what[0].toUpperCase() + what.slice(1) : who + ' · ' + what.toLowerCase();
    side = e.side;
  } else if (m.liveAt) lastPlay = 'Game start'; // "Start the game" pressed, no plays yet
  const kicks = game === 'soccer' ? events.filter(soKick) : [];
  const pks = kicks.length ? 'PKs ' + ['away', 'home'].map(s => kicks.filter(e => e.side === s && e.note === 'SO goal').length).join('-') : '';
  return { homeScore: score.home, awayScore: score.away, period: pks || PERIODS[period] || period, ...base, clockRunning: running,
           ...(ref != null ? { clockRef: swiftDate(ref) } : {}), clockText: running ? '' : text, lastPlay, lastPlaySide: side };
}

/** The push for a banner: started on a phone (start), changed (update) or over (end). */
export function payload(event, state, extra = {}) {
  const now = Date.now(), secs = Math.floor(now / 1000);
  return { aps: { timestamp: secs, event, 'content-state': state, 'stale-date': secs + STALE_MIN * 60, ...extra } };
}

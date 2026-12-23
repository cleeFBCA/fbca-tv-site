// Service worker for the graphics at /graphics. It keeps a copy of the scorebugs and everything they load
// (scripts, fonts, the eagle, the schedule) on this computer, so an output window that reloads while the
// venue's internet is down still opens: without it, Chrome's error page would go to air through the key.
// Scope is /graphics only; the rest of fbca.tv is untouched. ready.js registers it.
//
// Every file is fetched network-first, so with internet the pages are always the latest, and the saved copy
// is refreshed each time. If the network fails, or doesn't answer within a few seconds, the saved copy is
// used instead. Other sites (the stat keeper, fan vote and relay workers) never go through here.
//
// Slow is not down: only a failed network starts the stretch when files come straight from the saved copy (a slow
// answer once did too, so for 15 s a page fresh from the network got old scripts, and a version reload could open the
// old page again). And a page that came fresh from the network waits longer for its own files, so it
// doesn't run with an older one.

const CACHE = 'eota-graphics-v1';
const PRECACHE = [
  './', 'index.html', 'basketball-scorebug.html', 'soccer-scorebug.html', 'baseball-scorebug.html', 'volleyball-scorebug.html', 'football-scorebug.html',
  'basketball-stats.html', 'soccer-stats.html', 'baseball-stats.html', 'volleyball-stats.html', 'football-stats.html',
  'basketball-announcers.html', 'soccer-announcers.html', 'baseball-announcers.html', 'volleyball-announcers.html', 'football-announcers.html',
  'ready.js', 'one-control.js', 'version.js', 'teams.js', 'titlebar.js', 'team-records.js', 'fan-vote.js', 'crew-reminders.js', 'titlebar.css', 'defense.js', 'defense.css', 'baseball.js', 'volleyball.js', 'football.js', 'fbca-eagle.png', 'fbca-fb.png',
  'previews/football.webp', 'previews/volleyball.webp', 'previews/basketball.webp', 'previews/soccer.webp', 'previews/baseball.webp',
  'fonts/fonts.css',
  'fonts/big-shoulders-display-latin.woff2', 'fonts/big-shoulders-display-latin-ext.woff2',
  'fonts/barlow-400-latin.woff2', 'fonts/barlow-400-latin-ext.woff2', 'fonts/barlow-500-latin.woff2', 'fonts/barlow-500-latin-ext.woff2',
  'fonts/barlow-600-latin.woff2', 'fonts/barlow-600-latin-ext.woff2', 'fonts/barlow-700-latin.woff2', 'fonts/barlow-700-latin-ext.woff2',
  '../schedule.json', '../assets/teams.js', '../boxscore/live.js'
];
const NETWORK_TIMEOUT_MS = 3000;
const FRESH_PAGE_TIMEOUT_MS = 10000;   // a fresh page's own files (a failed network still falls back at once)
const freshPages = new Set();          // the windows whose page came from the network (by client id; the last 50)
// Once the network has failed, the next files come straight from the saved copy for a while (the network
// is still asked, to refresh it), so a page and its scripts and fonts don't each wait out the timeout in turn
const DOWN_MS = 15000;
let downUntil = 0;

self.addEventListener('install', event => {
  // One file that can't be fetched mustn't keep the rest from being saved
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => Promise.all(PRECACHE.map(path => {
        const url = new URL(path, self.registration.scope).href;
        return fetch(url, { cache: 'no-cache' }).then(res => keep(res) ? cache.put(url, res) : null).catch(() => null);
      })))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('eota-graphics-') && k !== CACHE).map(k => caches.delete(k))))
      // Copies kept under an address with a query (?v=..., one for every output window opened, before the copies were kept
      // by page): dropped, as the page's own copy (no query) is the one used now
      .then(() => caches.open(CACHE)).then(cache => cache.keys().then(reqs => Promise.all(reqs.filter(r => new URL(r.url).search).map(r => cache.delete(r)))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  event.respondWith(networkFirst(req, event));
});

// Only whole, ordinary answers are worth keeping (not an error page, a redirect or part of a file)
const keep = res => res && res.status === 200 && res.type === 'basic';

// One copy per file, kept under its address without the query: the control page opens each output window at a new
// address (?v=... so the browser can't hand it an older copy), and a window opened while the internet is down has to
// find the page's copy under any query. Each fresh answer from the network replaces that copy, so an updated page is
// what opens offline next time.
const keyOf = url => { const u = new URL(url); return u.origin + u.pathname; };

async function networkFirst(req, event) {
  const nav = req.mode === 'navigate';
  const wait = !nav && freshPages.has(event.clientId) ? FRESH_PAGE_TIMEOUT_MS : NETWORK_TIMEOUT_MS;
  const cache = await caches.open(CACHE);
  const key = keyOf(req.url);
  const net = fetch(req).then(res => {
    if (keep(res)) cache.put(key, res.clone()).catch(() => {});
    return res;
  });
  const saved = cache.match(key);
  if (Date.now() < downUntil) { const res = await saved; if (res) { net.catch(() => {}); return res; } }
  // Whichever comes first: the network's answer, or (after a few seconds, or as soon as the network fails) the saved copy
  return new Promise(resolve => {
    let done = false;
    const use = (res, fresh) => {
      if (done || !res) return;
      done = true; resolve(res);
      // a page from the network: its own files (scripts, styles, fonts) wait for the network too
      if (nav && fresh && event.resultingClientId) { freshPages.add(event.resultingClientId); if (freshPages.size > 50) freshPages.delete(freshPages.values().next().value); }
    };
    // failed: the network is down (the next files go straight to the saved copy for a while); otherwise only slow
    const fallback = failed => saved.then(res => {
      if (failed) downUntil = Date.now() + DOWN_MS;
      if (res) use(res);
      else net.then(use, () => use(Response.error())); // nothing saved: the network's answer, however long it takes
    });
    const timer = setTimeout(() => fallback(false), wait);
    net.then(res => {
      if (res.ok || res.status === 304 || res.type === 'opaqueredirect') { clearTimeout(timer); use(res, true); }
      else { clearTimeout(timer); saved.then(s => use(s || res)); } // a server error: the saved copy if there is one
    }, () => { clearTimeout(timer); fallback(true); });
  });
}

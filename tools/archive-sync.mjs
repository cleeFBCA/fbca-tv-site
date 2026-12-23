// Adds new videos from the Eagles on the Air YouTube channel to the homepage's Archives (assets/replays.js).
// Run every few hours by .github/workflows/archive-sync.yml. By hand:
//
//   node tools/archive-sync.mjs
//
// It reads the channel's public feed, which lists the 15 newest uploads and needs no key. Shorts are left out. The
// sport, opponent and date come from the title: "FBCA Boys Basketball vs The Emery Weiner School - Dec. 10, 2026".
// "Highlights" in the title marks a highlights reel. A title with no sport and opponent is shown as it is, and one with
// no date gets the day it was uploaded. Videos stay on the list after they leave the feed.
//
// A title corrected on YouTube is corrected here too, while it's among the newest 15. To keep an entry as typed in
// replays.js, add "keep": 1 to it. To take a video off for good, leave its entry and add "hide": 1.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FEED = 'https://www.youtube.com/feeds/videos.xml?channel_id=UC1XlYdj4ScXM3FbMMVSJd1Q';
const FILE = new URL('../assets/replays.js', import.meta.url);
const HEAD = `/* The homepage's Archives, newest first. tools/archive-sync.mjs adds new YouTube videos by itself every few hours.
   hl: a highlights reel. By hand: "keep": 1 stops the sync changing an entry, "hide": 1 takes it off the page. */
window.REPLAYS = [
`;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATE = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b\.?/i;
const SLASHED = /\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/;

const decode = s => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (_, d, h, n) =>
  n ? { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[n.toLowerCase()] : String.fromCodePoint(d ? +d : parseInt(h, 16)));
const central = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
const tidy = s => s.replace(/#\S+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–—|:,]+|[\s\-–—|:,]+$/g, '').trim();
const word = w => w[0].toUpperCase() + w.slice(1).toLowerCase();

export function fromTitle(title, published) {
  let date = central(published), rest = title;
  const w = DATE.exec(title), n = !w && SLASHED.exec(title), hit = w || n;
  if (hit) {
    const [y, m, d] = w ? [+w[3], MONTHS.indexOf(w[1].toLowerCase()) + 1, +w[2]] : [+n[3] < 100 ? 2000 + +n[3] : +n[3], +n[1], +n[2]];
    const day = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, real = new Date(day + 'T12:00:00Z');
    // A day that doesn't exist, or one after the upload, is a typing mistake
    if (!isNaN(real) && real.toISOString().startsWith(day) && day <= date) date = day;
    rest = title.slice(0, hit.index) + ' | ' + title.slice(hit.index + hit[0].length);
  }
  const hl = /\bhighlights?\b/i.test(title) ? { hl: 1 } : {};
  const game = /^(.*?)\s+(?:vs?\.?|versus|at|@)\s+(.+)$/i.exec(rest), sport = game && /\b(football|volleyball|basketball|soccer|baseball|softball)\b/i.exec(game[1]);
  if (sport) {
    const opp = tidy(game[2].split(/\s+[-–—|]\s|\(|\bhighlights?\b/i)[0]);
    const level = /\b(JV|MS)\b/i.exec(game[1]), who = /\b(boys|girls)\b/i.exec(game[1]);
    if (opp && !/\bFBCA\b/i.test(opp)) return { sport: [level && level[1].toUpperCase(), who && word(who[1]), word(sport[1])].filter(Boolean).join(' '), opp, date, ...hl };
  }
  return { sport: 'Special event', opp: tidy(rest.replace(/\s\|\s/g, ' ').replace(/^\s*(\d{4}\s+)?FBCA\s+/i, '')) || 'Eagles on the Air', date, ...hl };
}

export function readFeed(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => {
    const get = re => (re.exec(e) || [])[1] || '';
    return { id: get(/<yt:videoId>([\w-]{11})<\/yt:videoId>/), title: decode(get(/<title>([\s\S]*?)<\/title>/)), published: get(/<published>([^<]+)<\/published>/), link: get(/<link rel="alternate" href="([^"]+)"/) };
  }).filter(v => v.id && v.title && !isNaN(Date.parse(v.published)) && !v.link.includes('/shorts/'));
}

export function merge(list, feed) {
  const known = new Map(list.map(r => [r.id, r]));
  const added = feed.filter(v => !known.has(v.id)).map(v => ({ id: v.id, ...fromTitle(v.title, v.published) }));
  const now = new Map(feed.map(v => [v.id, v]));
  const kept = list.map(r => now.has(r.id) && !r.keep && !r.hide ? { id: r.id, ...fromTitle(now.get(r.id).title, now.get(r.id).published) } : r);
  return [...added, ...kept].sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);   // the same day: as they were, new ones first
}

export const parse = js => { const w = {}; new Function('window', js)(w); return w.REPLAYS; };
export const write = list => HEAD + list.map(r => '  ' + JSON.stringify(r).replace(/":/g, '": ').replace(/,"/g, ', "')).join(',\n') + '\n];\n';

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let xml = '', why = '';
  for (let i = 0; i < 5 && !xml; i++) {       // the feed has a bad moment now and then
    if (i) await new Promise(r => setTimeout(r, 30000));
    try { const r = await fetch(FEED, { signal: AbortSignal.timeout(20000) }); why = 'HTTP ' + r.status; const t = r.ok ? await r.text() : ''; if (t.includes('<entry>')) xml = t; } catch (e) { why = String(e.message || e); }
  }
  if (!xml) { console.error('::error::The YouTube feed could not be read (' + why + '). The Archives stay as they are.'); process.exit(1); }
  const before = readFileSync(FILE, 'utf8'), old = parse(before), list = merge(old, readFeed(xml)), after = write(list);
  const had = new Set(old.map(r => r.id));
  for (const r of list) if (!had.has(r.id)) console.log(`New: ${r.date} ${r.sport}: ${r.opp}${r.hl ? ' (highlights)' : ''}`);
  if (after === before) console.log('No changes.'); else { writeFileSync(FILE, after); console.log(`Saved ${list.length} videos.`); }
}

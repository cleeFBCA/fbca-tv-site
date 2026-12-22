// Reads the crew signup spreadsheet from OneDrive and writes the upcoming games
// and who signed up for each position to duties-signups.json, encrypted with the
// crew password. The GitHub Action in .github/workflows/crew-sync.yml runs this
// every 5 minutes. It needs two secrets:
//
//   SIGNUP_SHEET_URL  the "Anyone with the link" share link to the spreadsheet
//   CREW_PASSWORD     the password crew members type on fbca.tv/duties
//
// Run it by hand the same way:
//   SIGNUP_SHEET_URL=... CREW_PASSWORD=... node tools/crew-sync.mjs
//
// The sheet is read as typed. Each tab is a season, each row a game, and every
// column with a number above its header in row 1 is a position. A row with no
// date isn't scheduled yet ("Playoff" is a placeholder), so it's skipped, and so
// are games before today. Times are PM unless the sheet shows AM. A name in a
// column with no header is shown with the game as a note.
//
// A tab laid out like a season but with no Date column stops the sync with an
// error and leaves the last good file, so a renamed header can't wipe its games.
// The Actions log is public: it never shows anyone's name, only tab names, row
// numbers and dates.
//
// Two more tabs describe equipment. "Equipment" lists the kits (see
// equipmentSections). "Assignments" is laid out like a season tab, with the kit
// each position takes to each game; it's matched to games by date and sport,
// and for two games of a sport on one day by time, opponent, or order.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { seal, macFor } from './crew-crypto.mjs';

const OUT = new URL('../duties-signups.json', import.meta.url);
const ZONE = 'America/Chicago';

const url = process.env.SIGNUP_SHEET_URL;
const password = process.env.CREW_PASSWORD;
if (!url || !password) {
  console.error('Set SIGNUP_SHEET_URL and CREW_PASSWORD.');
  process.exit(1);
}

// --- Download ---------------------------------------------------------------

// SharePoint answers the share link with a guest cookie and a redirect to the
// file, which only downloads if that cookie comes along. fetch doesn't keep
// cookies across redirects, so follow them by hand.
async function download(start) {
  const jar = new Map();
  let next = start;
  for (let hop = 0; hop < 10; hop++) {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(next, { redirect: 'manual', headers: cookie ? { cookie } : {} });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
    const to = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !to) return res;
    next = new URL(to, next);
  }
  throw new Error('Too many redirects');
}

const link = new URL(url);
link.searchParams.set('download', '1');
const res = await download(link);
const type = res.headers.get('content-type') || '';
if (!res.ok || !type.includes('spreadsheetml')) {
  // A sign-in page or an error means the link stopped being public. Leave the
  // last good file in place rather than wiping the schedule.
  console.error(`Couldn't download the sheet: HTTP ${res.status} ${type}. Is the link still "Anyone with the link"?`);
  process.exit(1);
}
const xlsx = Buffer.from(await res.arrayBuffer());

// --- Unzip (an .xlsx is a zip of XML files) ---------------------------------

function unzip(buf) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('Not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = {};
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    files[name] = (method === 8 ? inflateRawSync(raw) : raw).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

// --- Read the workbook --------------------------------------------------------

const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
const textOf = (xml) => unescape([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));
const attr = (tag, name) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];

const files = unzip(xlsx);
const strings = [...(files['xl/sharedStrings.xml'] || '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
const rels = Object.fromEntries([...files['xl/_rels/workbook.xml.rels'].matchAll(/<Relationship\b[^>]*>/g)]
  .map((m) => [attr(m[0], 'Id'), attr(m[0], 'Target')]));
const sheets = [...files['xl/workbook.xml'].matchAll(/<sheet\b[^>]*>/g)].map((m) => {
  const target = rels[attr(m[0], 'r:id')].replace(/^\//, '');
  return { name: unescape(attr(m[0], 'name')).trim(), path: target.startsWith('xl/') ? target : 'xl/' + target };
});

// Which cell styles show a time with AM or PM. Excel stores "11:45 AM" as a plain
// number, so the style is the only sign that the sheet says AM.
const styles = files['xl/styles.xml'] || '';
const formats = Object.fromEntries([...styles.matchAll(/<numFmt\b[^>]*>/g)].map((m) => [attr(m[0], 'numFmtId'), unescape(attr(m[0], 'formatCode') || '')]));
const showsAmPm = [...(styles.match(/<cellXfs\b[\s\S]*?<\/cellXfs>/)?.[0] || '').matchAll(/<xf\b[^>]*>/g)].map((m) => {
  const id = attr(m[0], 'numFmtId');
  return id in formats ? /am\/pm|a\/p/i.test(formats[id].replace(/"[^"]*"/g, '')) : id === '18' || id === '19';
});
const AMPM = Symbol('columns showing AM or PM');

const colNum = (letters) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

/** A sheet as rows of { column number: value }, keyed by row number. */
function readSheet(xml) {
  const rows = {};
  for (const r of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    for (const c of (r[1] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(c[1], 'r'), t = attr(c[1], 't'), body = c[2] || '';
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value;
      if (t === 's') value = strings[+v];
      else if (t === 'inlineStr') value = textOf(body);
      else if (t === 'str' || t === 'e') value = v == null ? undefined : unescape(v);
      else if (v != null) value = Number(v);
      if (value === undefined || value === '') continue;
      const [, col, row] = ref.match(/([A-Z]+)(\d+)/);
      (rows[row] ??= {})[colNum(col)] = value;
      if (typeof value === 'number' && showsAmPm[+(attr(c[1], 's') || 0)]) (rows[row][AMPM] ??= new Set()).add(colNum(col));
    }
  }
  return rows;
}

// --- Dates and times ----------------------------------------------------------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n) => String(n).padStart(2, '0');
// CREW_SYNC_TODAY (YYYY-MM-DD) pretends it's another day, for testing.
const today = process.env.CREW_SYNC_TODAY || new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date());

/** A game's date as YYYY-MM-DD, or null if it isn't scheduled yet. */
function dateOf(value, firstYear) {
  if (typeof value === 'number') {
    // Excel counts days from December 30, 1899.
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(value + 1e-6) * 86400000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  // Typed as text, like "Friday, October 23". The school year starts in the fall.
  const m = String(value).toLowerCase().match(/(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:\D+(\d{4}))?/);
  if (!m) {
    // Or in numbers: 10/23, 10/23/2026, 10/23/26 or 2026-10-23.
    const t = String(value).trim();
    const iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})\b/);
    const us = t.match(/(?:^|\s)(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?(?!\d)/);
    if (!iso && !us) return null;
    const [mo, d] = iso ? [+iso[2], +iso[3]] : [+us[1], +us[2]];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const y = iso ? +iso[1] : us[3] ? (us[3].length === 2 ? 2000 : 0) + +us[3] : mo >= 7 ? firstYear : firstYear + 1;
    return `${y}-${pad(mo)}-${pad(d)}`;
  }
  const month = MONTHS.indexOf(m[1]) + 1;
  const year = m[3] ? +m[3] : month >= 7 ? firstYear : firstYear + 1;
  return `${year}-${pad(month)}-${pad(+m[2])}`;
}

/**
 * A time like "7:00 PM". Every time is PM unless it says AM. ampm: the cell shows
 * AM or PM, so a morning number is a morning time (from 7:00 on: nobody is called
 * earlier, so "5:00 AM" there is a 5:00 typed without its PM).
 */
function timeOf(value, ampm = false) {
  if (value == null) return '';
  let h, min, am = false;
  if (typeof value === 'number') {
    // A plain 7 (not a time) is 7:00.
    const total = Number.isInteger(value) && value >= 1 && value <= 12 ? value * 60 : Math.round((value % 1) * 1440);
    h = Math.floor(total / 60) % 24; min = total % 60;
    am = ampm && h >= 7 && h < 12;
    if (h >= 12) h -= 12;
  } else {
    const m = String(value).match(/(\d{1,2})(?::(\d{2}))?\s*([ap])?/i);
    if (!m) return String(value).trim();
    h = +m[1] % 12; min = +(m[2] || 0); am = /a/i.test(m[3] || '');
  }
  return `${h === 0 ? 12 : h}:${pad(min)} ${am ? 'AM' : 'PM'}`;
}

/** Minutes after midnight for a time timeOf wrote, or null. */
function minutesOf(time) {
  const m = time.match(/^(\d{1,2}):(\d{2}) ([AP])M$/);
  return m ? ((+m[1] % 12) + (m[3] === 'P' ? 12 : 0)) * 60 + +m[2] : null;
}

/** A row's call and game times. */
function timesOf(row, col) {
  const read = (c) => timeOf(row[c], row[AMPM]?.has(c));
  const call = read(col.call);
  let game = read(col.game);
  // A game can't start before its call: 7:00 AM after a 5:00 PM call was meant as PM.
  if (typeof row[col.game] === 'number' && game.endsWith('AM') && minutesOf(call) > minutesOf(game)) game = game.replace('AM', 'PM');
  return { call, game };
}

// --- Games --------------------------------------------------------------------

const clean = (v) => (v == null ? '' : String(v).trim());
// Column names that differ between tabs ("Tech Dir." and "Tech Director").
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
const ALIAS = { techdir: 'techdirector', social: 'socialmedia' };
const posKey = (name) => ALIAS[slug(name)] || slug(name);

const HEADERS = [/^opponent/i, /^h\s*\/\s*a/i, /^sport/i, /^game\s*time/i, /^call\s*time/i];

/** The dated rows of a tab laid out like the signup sheet, with each position's cell. */
function scheduleRows(rows, tab) {
  const title = clean(rows[1]?.[1]);
  const firstYear = +(title.match(/(\d{4})\s*-\s*\d{4}/)?.[1] || new Date().getFullYear());
  const header = rows[2] || {};
  const find = (re) => Number(Object.keys(header).find((c) => re.test(clean(header[c]))));
  const col = {
    show: find(/^show/i), date: find(/^(game\s*)?date/i), opponent: find(/^opponent/i), ha: find(/^h\s*\/\s*a/i),
    sport: find(/^sport/i), game: find(/^game\s*time/i), call: find(/^call\s*time/i),
  };
  // Positions are the columns numbered in row 1.
  const positions = Object.keys(rows[1] || {}).map(Number).filter((c) => c > 1 && typeof rows[1][c] === 'number' && clean(header[c])).sort((a, b) => a - b);
  const last = Math.max(0, ...positions);
  if (!col.date) {
    // Laid out like a season (even with its header row moved) but no Date column: every game would vanish.
    const headers = (r) => HEADERS.filter((re) => Object.values(rows[r] || {}).some((v) => re.test(clean(v)))).length;
    const moved = Object.keys(rows).map(Number).filter((r) => r <= 10).some((r) => headers(r) >= 2);
    if (moved || (positions.length >= 3 && headers(2) >= 1)) {
      console.error(`The "${tab}" tab has no Date header in row 2, so its games can't be read. Nothing was changed. Put the headers back in row 2, with one called "Date".`);
      process.exit(1);
    }
    return [];
  }
  const missing = ['opponent', 'sport', 'ha', 'call'].filter((k) => !col[k]);
  if (missing.length && !/assign/i.test(tab)) console.warn(`::warning::The "${tab}" tab has no header in row 2 for: ${missing.map((k) => ({ ha: 'H/A', call: 'call time' })[k] || k).join(', ')}.`);
  const out = [];
  for (const r of Object.keys(rows).map(Number).filter((r) => r > 2).sort((a, b) => a - b)) {
    const row = rows[r];
    const date = row[col.date] == null ? null : dateOf(row[col.date], firstYear);
    if (!date && /\d/.test(clean(row[col.date]))) {
      // Something with a number in it that isn't a date. Only show it if it's all digits and punctuation.
      const text = clean(row[col.date]);
      console.warn(`::warning::Row ${r} of the "${tab}" tab was skipped: its date can't be read${/^[\d\s/.,-]{1,12}$/.test(text) ? ` ("${text}")` : ''}.`);
    }
    if (!date || date < today) continue;
    out.push({ row, date, col, header, positions, last });
  }
  return out;
}

/**
 * The Equipment tab: sections of kits, separated by blank rows. A section
 * starts with a header row: its title in column A, then a part name per column.
 * Each row under it is a kit (the kit's name in column A, then what it uses for
 * each part). A row with no name is a kit named after the section. A cell that
 * says "n/a" means the kit doesn't have that part, and a cell listing several
 * things separated by commas is one item each.
 *
 * A header row with only a title starts a list instead: one box, named by the
 * title, with an item on each row below it.
 */
const NONE = /^(n\/?a|none|-+)$/i;
function equipmentSections(rows) {
  const sections = [];
  let current = null;
  for (const r of Object.keys(rows).map(Number).sort((a, b) => a - b)) {
    const row = rows[r];
    const cols = Object.keys(row).map(Number).sort((a, b) => a - b);
    if (!cols.length) continue;
    if (!current || !rows[r - 1]) {
      const parts = cols.filter((c) => c > 1).map((c) => [c, clean(row[c])]);
      current = { title: clean(row[1]), parts, kits: parts.length ? [] : [{ name: clean(row[1]), items: [] }] };
      sections.push(current);
      continue;
    }
    if (!current.parts.length) {
      // A list: the row's cells, read left to right, are one item.
      const text = cols.map((c) => clean(row[c])).filter(Boolean).join(' · ');
      for (const v of text.split(/\s*,\s*/)) if (v) current.kits[0].items.push(['', v]);
      continue;
    }
    // A cell listing several things, "HDMI, SDI", is one item per comma.
    const name = clean(row[1]) || current.title;
    current.kits.push({ name, items: current.parts.flatMap(([c, part]) => clean(row[c]).split(/\s*,\s*/).map((v) => [part, v])).filter(([, v]) => v && !NONE.test(v)) });
  }
  return sections.map(({ title, parts, kits }) => ({ title, parts: parts.map((p) => p[1]), kits }));
}

const games = [];
const kitsFor = new Map(); // "date|sport" → one per row, in order: { opponent, game, kits: { position key: what's in the cell } }
const dayKey = (date, sport) => `${date}|${slug(sport)}`;
let equipment = [];

for (const sheet of sheets) {
  const rows = readSheet(files[sheet.path]);
  if (/^equipment/i.test(sheet.name)) { equipment = equipmentSections(rows); continue; }
  if (/assign/i.test(sheet.name)) {
    for (const { row, date, col, header, positions } of scheduleRows(rows, sheet.name)) {
      const kits = {};
      for (const c of positions) if (clean(row[c])) kits[posKey(clean(header[c]))] = clean(row[c]);
      const key = dayKey(date, clean(row[col.sport]));
      if (!kitsFor.has(key)) kitsFor.set(key, []);
      kitsFor.get(key).push({ opponent: slug(clean(row[col.opponent])), game: timesOf(row, col).game, kits });
    }
    continue;
  }
  for (const { row, date, col, header, positions, last } of scheduleRows(rows, sheet.name)) {
    // Anything typed in an unlabeled column near the positions goes with the game as a note.
    const notes = Object.keys(row).map(Number)
      .filter((c) => c > last && c <= last + 4 && !clean(header[c]) && clean(row[c]))
      .map((c) => clean(row[c]));
    games.push({
      season: sheet.name,
      show: clean(row[col.show]),
      date,
      opponent: clean(row[col.opponent]),
      ha: clean(row[col.ha]),
      sport: clean(row[col.sport]),
      ...timesOf(row, col),
      // [position, who, kits], kits from the Assignments tab.
      crew: positions.map((c) => [clean(header[c]), clean(row[c])]),
      notes,
    });
  }
}
// One Assignments row covers every game of that sport that day. With several, each game takes its own: the row with
// its time and opponent, then its time, then its opponent, then whichever is next in order.
for (const [key, entries] of kitsFor) {
  const same = games.filter((g) => dayKey(g.date, g.sport) === key);
  const taken = new Map();
  if (entries.length === 1) same.forEach((g) => taken.set(g, entries[0]));
  else {
    const left = [...entries];
    const time = (g, e) => e.game && e.game === g.game, opp = (g, e) => e.opponent && e.opponent === slug(g.opponent);
    for (const fits of [(g, e) => time(g, e) && opp(g, e), time, opp, () => true]) {
      for (const g of same) {
        if (taken.has(g)) continue;
        const i = left.findIndex((e) => fits(g, e));
        if (i >= 0) taken.set(g, left.splice(i, 1)[0]);
      }
    }
  }
  for (const [g, { kits }] of taken) g.crew = g.crew.map(([pos, who]) => [pos, who, kits[posKey(pos)] || '']);
}
for (const g of games) g.crew = g.crew.map(([pos, who, kit = '']) => [pos, who, kit]);
// By date, then call time (or game time, with no call time yet), with any unknown time last.
const startOf = (g) => minutesOf(g.call) ?? minutesOf(g.game) ?? 1440;
games.sort((a, b) => a.date.localeCompare(b.date) || startOf(a) - startOf(b));

// --- Encrypt, and write only if something changed ------------------------------

const text = JSON.stringify({ games, equipment });
const previous = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : null;
if (previous && (await macFor(text, password, previous)) === previous.mac) {
  console.log(`No changes. ${games.length} upcoming games.`);
  process.exit(0);
}
const envelope = { ...(await seal(text, password, previous)), updated: new Date().toISOString() };
writeFileSync(OUT, JSON.stringify(envelope) + '\n');
console.log(`Updated. ${games.length} upcoming games.`);

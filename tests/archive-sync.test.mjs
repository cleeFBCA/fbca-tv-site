// The homepage's Archives list, kept up from the YouTube channel (tools/archive-sync.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromTitle, readFeed, merge, parse, write } from '../tools/archive-sync.mjs';
import { ROOT } from './lib.mjs';

const UP = '2027-04-22T03:00:00+00:00', t = (title, up = UP) => { const r = fromTitle(title, up); return [r.sport, r.opp, r.date, !!r.hl]; };
test('titles, as the channel writes them', () => {
  assert.deepEqual(t('FBCA Boys Basketball vs The Emery Weiner School - Dec. 10, 2026'), ['Boys Basketball', 'The Emery Weiner School', '2026-12-10', false]);
  assert.deepEqual(t("FBCA Football vs St. John's School Highlights - Sep. 25, 2026 (GREAT GAME!)"), ['Football', "St. John's School", '2026-09-25', true]);
  assert.deepEqual(t('FBCA Football vs Cypress Christian Highlights - Oct. 16 2026 (GAME OF THE YEAR CONTENDER!)'), ['Football', 'Cypress Christian', '2026-10-16', true]);
  assert.deepEqual(t('FBCA Volleyball vs Second Baptist - Sept. 29, 2026'), ['Volleyball', 'Second Baptist', '2026-09-29', false]);
  assert.deepEqual(t('FBCA MS Volleyball vs St  Marks - Oct. 7, 2020'), ['MS Volleyball', 'St Marks', '2020-10-07', false]);
  assert.deepEqual(t('2026 FBCA Christmas Chapel - Dec. 10, 2026'), ['Special event', 'Christmas Chapel', '2026-12-10', false]);
});
test('titles written another way', () => {
  assert.deepEqual(t('FBCA Baseball at Cypress Lakes High School - February 25, 2027'), ['Baseball', 'Cypress Lakes High School', '2027-02-25', false]);
  assert.deepEqual(t('Baseball vs. Texas Twelve 3/16/27'), ['Baseball', 'Texas Twelve', '2027-03-16', false]);
  assert.deepEqual(t('FBCA Baseball vs Second Baptist School'), ['Baseball', 'Second Baptist School', '2027-04-21', false], 'no date: the upload day, Central');
  assert.deepEqual(t('FBCA Baseball vs Logos - Mar. 30, 2072')[2], '2027-04-21', 'a date after the upload is a typing mistake');
  assert.deepEqual(t('FBCA Baseball vs Logos - Feb. 30, 2027')[2], '2027-04-21');
  assert.deepEqual(t('Emery Weiner vs FBCA Baseball - Apr. 20, 2027'), ['Special event', 'Emery Weiner vs FBCA Baseball', '2027-04-20', false]);
  assert.deepEqual(t('Meet the 2027 seniors #eota'), ['Special event', 'Meet the 2027 seniors', '2027-04-21', false]);
});
const entry = (id, title, link = 'watch?v=' + id, up = UP) => `<entry><yt:videoId>${id}</yt:videoId><title>${title}</title><link rel="alternate" href="https://www.youtube.com/${link}"/><published>${up}</published></entry>`;
test('new videos go in by date, Shorts stay out, and nothing already there is lost', () => {
  const list = [{ id: 'aaaaaaaaaaa', sport: 'Football', opp: 'Old', date: '2026-09-01' }, { id: 'kkkkkkkkkkk', sport: 'Football', opp: 'By hand', date: '2026-08-01', keep: 1 }];
  const feed = readFeed(entry('bbbbbbbbbbb', 'FBCA Baseball vs St. John&#39;s &amp; Co - Apr. 20, 2027') + entry('sssssssssss', 'Funny #shorts', 'shorts/sssssssssss') + entry('kkkkkkkkkkk', 'FBCA Football vs Other - Aug. 1, 2026') + entry('ccccccccccc', 'FBCA Football vs Between - Aug. 20, 2026'));
  const out = merge(list, feed); assert.deepEqual(out.map(r => r.opp), ["St. John's & Co", 'Old', 'Between', 'By hand']);
  assert.deepEqual(merge(out, feed), out, 'a second run changes nothing'); assert.deepEqual(parse(write(out)), out);
  assert.equal(merge(out, readFeed(entry('bbbbbbbbbbb', 'FBCA Baseball vs Fixed - Apr. 20, 2027')))[0].opp, 'Fixed', 'a title corrected on YouTube');
});
test('the list on the site is whole', () => {
  const src = readFileSync(ROOT + 'assets/replays.js', 'utf8'), list = parse(src); assert.equal(write(list), src); assert.ok(list.length >= 20);
  assert.equal(new Set(list.map(r => r.id)).size, list.length); for (const r of list) { assert.match(r.id, /^[\w-]{11}$/); assert.match(r.date, /^\d{4}-\d\d-\d\d$/); assert.ok(r.sport && r.opp); }
});

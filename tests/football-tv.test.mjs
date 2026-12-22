// Football on the Roku app: the stat keeper's /tv feed (workers/stat-keeper/tv.js), checked against what StatsView.brs
// reads (versions 1.4.2 and 1.4.3 included) and against the rules in graphics/football.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { engine, ROOT, ballGame, play, META as NINE } from './lib.mjs';
import { tvView } from '../workers/stat-keeper/tv.js';
import GAMES, { NOW, H, A, META, log } from './fixtures/football-games.mjs';

const F = engine('football'), copy = x => JSON.parse(JSON.stringify(x));
const view = (g, now = NOW) => copy(tvView('football', copy(g), now)), replay = g => F.replay(g.meta, g.events), allSides = ['away', 'home'];
const text = (v, max, what) => { assert.equal(typeof v, 'string', what + ' is text'); assert.ok(v.length <= max && !/undefined|null|NaN|\[object/.test(v), what + ': ' + v); };
const number = (v, what) => assert.ok(typeof v === 'number' && Number.isFinite(v), what + ' is a number: ' + v);
const cell = (v, what) => { if (typeof v === 'number') number(v, what); else text(v, 20, what); };

// Everything the app reads, as it reads it: a wrong type stops a BrightScript screen
const shape = v => {
  assert.deepEqual([v.ok, v.sport, v.sportName], [true, 'football', 'Football']);
  assert.ok(['', 'half', 'final'].includes(v.status)); assert.equal(typeof v.pregame, 'boolean'); number(v.updated, 'updated');
  for (const s of allSides) { const t = v[s]; text(t.name, 60, 'name'); text(t.abbr, 5, 'abbr'); assert.match(t.color, /^#[0-9A-F]{6}$/i); assert.ok(Number.isInteger(t.score) && t.score >= 0); text(t.logo, 200, 'logo'); text(t.record, 40, 'record'); }
  // The other sports' cards must not come up: these null, and no setScore
  for (const k of ['ball', 'court', 'win']) assert.equal(v[k], null, k); assert.ok(!('setScore' in v));
  assert.ok(['down', 'none'].includes(v.clock.kind)); number(v.clock.ms, 'ms'); assert.ok(v.clock.ms >= 0); assert.equal(typeof v.clock.run, 'boolean'); text(v.clock.per, 12, 'per'); assert.ok(v.clock.per);
  const n = v.line.cols.length; assert.ok(n >= 5 && n <= 9, 'columns fit'); v.line.cols.forEach(c => text(c, 3, 'line heading'));
  for (const s of allSides) { assert.equal(v.line[s].length, n); v.line[s].forEach(x => number(x, 'line')); assert.equal(v.line[s].at(-1), v[s].score); assert.equal(v.line[s].slice(0, -1).reduce((a, b) => a + b, 0), v[s].score, 'the quarters add up'); }
  assert.ok(v.bars.length); for (const b of v.bars) { assert.equal(b.length, 5); text(b[0], 20, 'bar'); text(b[1], 7, 'bar'); text(b[2], 7, 'bar'); number(b[3]); number(b[4]); assert.ok(b[3] >= 0 && b[4] >= 0, 'no bar runs backwards'); }
  for (const r of v.team) { assert.equal(r.length, 3); text(r[0], 30, 'team'); cell(r[1], 'team'); cell(r[2], 'team'); }
  for (const l of v.leaders) { text(l.cat, 16, 'cat'); assert.ok(l.away || l.home); for (const s of allSides) if (l[s]) { text(l[s].num, 3, 'num'); text(l[s].name, 40, 'leader'); number(l[s].val); assert.ok(l[s].val > 0); text(l[s].unit, 4, 'unit'); text(l[s].sub, 24, 'sub'); } else assert.equal(l[s], null); }
  assert.ok(v.plays.length <= 30);
  for (const p of v.plays) {
    text(p.title, 26, 'title'); assert.ok(p.title && p.title !== 'Play'); text(p.desc, /Removed player/.test(p.desc) ? 200 : 58, 'desc'); assert.ok(p.desc); text(p.when, 45, 'when'); assert.ok(allSides.includes(p.side)); assert.equal(typeof p.big, 'boolean');
    assert.match(p.score, /^(\d+-\d+)?$/); assert.equal(p.big, p.score !== '', 'scores, and only scores, are big'); if ('full' in p) { text(p.full, 400, 'full'); assert.notEqual(p.full, p.desc); }
    assert.doesNotMatch(p.desc + (p.full || ''), /\bby [,)]|\bby $|\(tackle by \)|\bteam\b/);
  }
  if (v.plays.length) assert.deepEqual(v.latest, v.plays[0]); else assert.equal(v.latest, null);
  const tableShape = (t, cols, more) => {
    assert.equal(t.cols.length, cols); t.cols.forEach(c => assert.equal(c, '')); text(t.title, 60, 'title'); assert.ok(!('total' in t));
    t.rows.forEach(r => { assert.equal(r.length, cols + 1, 'every row is full'); r.slice(1).forEach(x => cell(x, 'cell')); text(r[0], 40, 'row'); });
    t.heads.forEach((h, i) => { assert.ok(Number.isInteger(h) && h < t.rows.length); if (i) assert.ok(h > t.heads[i - 1] + 1, 'a heading has players under it'); assert.match(t.rows[h][0], /^[A-Z]+$/); });
    if (t.heads.length) assert.equal(t.heads[0], 0); if (!more) assert.ok(!('more' in t), 'the app draws one table after the first');
  };
  for (const s of allSides) { const t = v.box[s]; tableShape(t, t.cols.length, true); if (t.more) { assert.equal(t.cols.length, 5); tableShape(t.more, 7, false); } }
  const d = v.down; assert.ok(d !== undefined);
  assert.equal(d === null, v.pregame || v.status !== '');
  if (d) {
    assert.ok(['', ...allSides].includes(d.poss)); text(d.who, 12, 'who'); text(d.dd, 14, 'dd'); assert.ok(d.dd); text(d.at, 20, 'at'); assert.equal(typeof d.red, 'boolean');
    for (const k of ['x', 'fd']) if (d[k] !== null) assert.ok(Number.isInteger(d[k]) && d[k] >= 0 && d[k] <= 100, k); assert.equal(d.x === null, d.poss === ''); if (d.fd !== null) assert.ok(d.poss === 'away' ? d.fd > d.x : d.fd < d.x, 'toward the goal');
    for (const s of allSides) assert.ok(Number.isInteger(d.left[s]) && d.left[s] >= 0 && d.left[s] <= d.left.max);
  }
};

for (const [name, g] of Object.entries(GAMES)) test('every field is what the app reads: ' + name, () => {
  const v = view(g), { sit, tal } = replay(g); shape(v);
  assert.deepEqual([v.away.score, v.home.score], [sit.sc.away, sit.sc.home]);
  // The numbers: the engine's own
  const bar = l => v.bars.find(b => b[0] === l).slice(1, 3), T = tal.team;
  assert.deepEqual(bar('Total Yards'), allSides.map(s => String(T[s].ryds + T[s].pyds))); assert.deepEqual(bar('First Downs'), allSides.map(s => String(T[s].fd))); assert.deepEqual(bar('Turnovers'), allSides.map(s => String(T[s].pint + T[s].fuml)));
  assert.deepEqual(bar('3rd Down'), allSides.map(s => T[s].c3 + '-' + T[s].d3)); assert.deepEqual(bar('Penalties-Yards'), allSides.map(s => T[s].pen + '-' + T[s].penyds));
  for (const [cat, k, least] of [['Passing', 'pyds', 1], ['Rushing', 'ryds', 1], ['Receiving', 'cyds', 1], ['Tackles', 'tk', 2], ['Sacks', 'sk', .5], ['Interceptions', 'int', 1]]) for (const s of allSides) {
    const top = Math.max(0, ...Object.values(tal.players[s]).map(L => L[k])), l = v.leaders.find(x => x.cat === cat); assert.equal(l && l[s] ? l[s].val : 0, top < least ? 0 : top, cat);
  }
});

test('the box score and team stats are the stat page\'s and the announcers\'', async () => {
  // Their tables, taken from the pages themselves
  const defs = async (file, name, end) => { const h = await readFile(path.join(ROOT, 'graphics', file), 'utf8'), i = h.indexOf('const ' + name + ' = ['); assert.ok(i > 0); return h.slice(i + name.length + 9, h.indexOf('\n  ];', i) + 4); };
  const avg = (a, b) => b ? (a / b).toFixed(1) : '0.0', half = x => Math.round(x * 2) / 2, build = src => new Function('pct', 'avg', 'half', 'num', 'return ' + src)(avg, avg, half, half);
  const stat = build(await defs('football-stats.html', 'TABLES')), ann = build(await defs('football-announcers.html', 'TABLES')), rows = build(await defs('football-stats.html', 'TEAM_ROWS'));
  const rank = L => L.pyds + L.ryds + L.cyds + L.tk * 10 + L.pn;
  for (const k of ['drive', 'turnover', 'otOver', 'long']) {
    const g = GAMES[k], v = view(g), { tal } = replay(g);
    assert.deepEqual(v.team, rows.map(([l, f]) => [l, f(tal.team.away), f(tal.team.home)]));
    for (const s of allSides) for (const TABLES of [stat, ann]) {
      const got = [v.box[s], v.box[s].more].filter(Boolean).flatMap(t => t.heads.map((h, i) => t.rows.slice(h, t.heads[i + 1]).map(r => r.map(String))));
      const want = TABLES.map(([name, test, cols]) => [name, cols, Object.entries(tal.players[s]).filter(([, L]) => test(L)).sort((a, b) => rank(b[1]) - rank(a[1]))]).filter(x => x[2].length);
      assert.deepEqual(got.map(t => t[0][0]), want.map(x => x[0].toUpperCase()));
      want.forEach(([name, cols, players], i) => {
        const [head, ...body] = got[i], more = players.length - 12;
        assert.equal(body.length, Math.min(12, players.length) + (more > 0)); if (more > 0) assert.equal(body.pop()[0], `+ ${more} more`);
        const used = head.slice(1).filter(Boolean); if (name !== 'Defense') assert.deepEqual(used, cols.map(c => c[0])); else assert.deepEqual(used.slice(0, 4), ['TOT', 'TFL', 'SK', 'INT']);
        const byLabel = r => players.find(([id]) => { const p = g.meta.rosters[s].find(x => x.id === id); return r[0].startsWith(p.num + ' ') && r[0].endsWith(p.name.split(' ').slice(1).join(' ')) || r[0] === '#' + p.num; });
        for (const r of body) { const [, L] = byLabel(r); let from = 0; used.forEach((c, j) => { const at = name === 'Defense' ? cols.findIndex(x => x[0] === c) : from++; assert.equal(r[j + 1], String(cols[at][1](L)), name + ' ' + c); }); }
      });
    }
  }
});

test('the plays use the engine\'s words, newest first, and say who scored', () => {
  const v = view(GAMES.otOver), by = t => v.plays.filter(p => p.title === t);
  assert.deepEqual([v.plays[0].title, v.plays[0].score, v.plays[0].side], ['Extra Point', '20-20', 'away']);
  const [, , ret, first] = by('Touchdown').map(p => [p.side, p.score, p.full || p.desc]).concat().slice(-4);
  assert.deepEqual(first, ['home', '0-6', '#12 Ellis pass complete to #81 De La Cruz for 35 yards']); assert.equal(ret[0], 'away', 'a kick returned for a touchdown is the returning team\'s'); assert.match(ret[2], /returned 90 yards by #22 Moss$/);
  assert.deepEqual([by('Safety')[0].side, by('Safety')[0].score], ['away', '5-7']); assert.deepEqual([by('Field Goal')[0].desc, by('Field Goal')[0].score], ['#2 Foot 32-yard field goal is GOOD', '3-7']);
  assert.ok(by('Fumble Lost').length && by('Interception').length && by('Timeout').length); assert.equal(by('Timeout')[0].desc, 'Timeout WCA (2 left)');
  assert.equal(by('Penalty, 1st Down')[0].side, 'home'); assert.equal(by('23-Yard Pass, 1st Down')[0].when, '1st · 2nd & 4 at the FBCA 31'); assert.equal(by('23-Yard Pass, 1st Down')[0].desc, 'Ellis pass complete to Reed for 23 yards');
  assert.ok(!v.plays.some(p => /Situation|Start of/.test(p.desc)));
  assert.equal(view(GAMES.long).plays.length, 30);
});

test('a play credited to the team is never one player\'s', () => {
  const v = view(GAMES.noRoster); assert.deepEqual(v.leaders, []); assert.deepEqual([v.box.away.rows, v.box.home.rows], [[], []]);
  assert.ok(v.plays.every(p => !/#/.test(p.desc))); assert.equal(v.bars[0][2], '40');
  const same = { meta: { ...META, rosters: { ...META.rosters, home: META.rosters.home.map(p => p.num === '7' ? { ...p, name: 'Joe Ellis' } : p) } }, events: GAMES.drive.events };
  assert.equal(view(same).plays.find(p => /^23/.test(p.title)).desc, '#12 pass complete to #7 for 23 yards', 'two players with one last name go by number');
  assert.equal(view(GAMES.pregame).box.home.rows[0][0], 'No stats yet'); assert.deepEqual(view(GAMES.noRosterYet).box.home.rows, []);
});

test('quarter, clock, halftime and final', () => {
  const c = k => { const v = view(GAMES[k]); return [v.status, v.clock.kind, v.clock.per]; };
  assert.deepEqual(c('pregame'), ['', 'none', 'Pregame']); assert.deepEqual(c('coinToss'), ['', 'none', 'Pregame']); assert.deepEqual(c('started'), ['', 'none', '1st quarter']);
  assert.deepEqual(c('half'), ['half', 'none', 'Halftime']); assert.deepEqual(c('half3'), ['half', 'none', 'Halftime']); assert.deepEqual(c('clockHalf'), ['half', 'none', 'Halftime']);
  assert.deepEqual(c('halfLeftOn'), ['', 'none', '4th quarter'], 'the scorebug still on Half once the second half is played'); assert.deepEqual(c('final'), ['final', 'none', 'Final']);
  assert.deepEqual(c('clock'), ['', 'down', '1st']); assert.deepEqual([view(GAMES.clock).clock.ms, view(GAMES.clock).clock.run], [241000, true]);
  assert.deepEqual(c('clockStale'), ['', 'none', '1st quarter']); assert.deepEqual(c('clockOther'), ['', 'none', '1st quarter']);
  // The quarter is the plays', never the page's
  assert.equal(view({ ...GAMES.turnover, meta: { ...META, period: '4Q' } }).clock.per, '2nd quarter');
  assert.equal(view({ ...GAMES.ot, meta: { ...GAMES.clock.meta, clock: { run: false, base: 0, len: 0 } } }).clock.kind, 'none', 'overtime has no clock');
  assert.equal(view(GAMES.final).home.record, '6-1 · 3-0 District');
});

test('overtime', () => {
  assert.deepEqual([view(GAMES.ot).clock.per, view(GAMES.ot).line], ['OT', { cols: ['1', '2', '3', '4', 'OT', 'T'], away: [3, 2, 8, 0, 0, 13], home: [7, 0, 0, 6, 7, 20] }]);
  assert.equal(view(GAMES.otOver).clock.per, 'End of OT'); assert.equal(view(GAMES.otStart).down.dd, 'Overtime'); assert.equal(view(GAMES.otStart).down.left.max, 1);
  assert.deepEqual(view(GAMES.fiveOt).line, { cols: ['1', '2', '3', '4', 'OT', 'T'], away: [3, 2, 8, 0, 13, 26], home: [7, 0, 0, 6, 13, 26] });
});

test('the situation: ball, line to gain, red zone, timeouts', () => {
  const d = k => view(GAMES[k]).down;
  assert.deepEqual(d('drive'), { poss: 'home', who: 'FBCA ball', dd: '2nd & 11', at: 'at the WCA 35', red: false, x: 35, fd: 24, left: { away: 3, home: 3, max: 3 } });
  assert.deepEqual([d('second').red, d('second').x, d('second').fd], [true, 85, 95]); assert.deepEqual([d('safety').dd, d('safety').at, d('safety').who], ['Free kick', 'from the FBCA 20', 'FBCA kicks']);
  assert.deepEqual([d('touchdown').dd, d('touchdown').who, d('touchdown').x], ['Extra point', 'FBCA', 3]); assert.deepEqual(d('turnover').left, { away: 2, home: 3, max: 3 });
  const goal = view({ meta: META, events: log(['home', 'fix', { poss: 'home', phase: 'scrim', down: 3, dist: 4, spot: 96 }]) }).down; assert.deepEqual([goal.dd, goal.fd, goal.red], ['3rd & Goal', null, true]);
});

test('about the size of the other sports', () => {
  const hoop = [], who = ['h1', 'h2', 'h3', 'h4', 'h5'];
  for (let i = 0; i < 150; i++) hoop.push(play(['m2', 'x2', 'm3', 'dreb', 'mft', 'pf'][i % 6], i % 2 ? 'home' : 'away', i % 2 ? who[i % 5] : 'a' + (1 + i % 9), (1 + Math.floor(i / 40)) + 'Q'));
  const size = (sport, st) => JSON.stringify(tvView(sport, st, NOW)).length, others = [size('basketball', { meta: { ...NINE, starters: { home: who, away: ['a1', 'a2', 'a3', 'a4', 'a5'] } }, events: hoop }),
    size('baseball', { meta: NINE, events: ballGame(Array.from({ length: 80 }, (_, i) => ({ k: 'pa', code: ['1B', 'K', 'BB', 'HR'][i % 4] }))) })];
  const mine = Math.max(...Object.values(GAMES).map(g => size('football', g)));
  assert.ok(mine < 2 * Math.max(...others), `football ${mine}, others ${others}`);
});

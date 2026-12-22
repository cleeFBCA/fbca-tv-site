// Made-up football games, logged with the rules in graphics/football.js: { name: { meta, events } }. NOW is when they're read.
import { engine } from '../lib.mjs';
const F = engine('football');
export const NOW = Date.parse('2026-10-02T20:30:00-05:00');
const man = (s, num, name, pos = '') => ({ id: s + num.padStart(6, '0'), num, name, pos });
const ros = (s, names) => names.map(([num, name, pos]) => man(s, num, name, pos));
export const META = {
  gameId: 'fbgame01', startedAt: NOW - 7200000, liveAt: NOW - 5400000, period: '1Q', qMin: 12, status: '', names: { home: 'FBCA', away: 'The Woodlands Christian Academy' },
  colors: { home: '#17402B', away: '#1F3A93' }, records: { home: { overall: '5-1', district: '2-0' }, away: { overall: '4-2', district: '' } }, logos: { home: { v: 'abc', name: 'FBCA' } },
  rosters: {
    home: ros('h', [['12', 'Jordan Ellis', 'QB'], ['5', 'Marcus Washington-Smith', 'RB'], ['7', 'Caleb Reed', 'WR'], ['81', 'Tobias De La Cruz', 'TE'], ['44', 'Sam Stone', 'LB'], ['52', 'Will Hart', 'DL'], ['3', 'Ben Cole', 'K'], ['9', '', 'DB'], ['', 'Noah Nonumber', 'WR']]),
    away: ros('a', [['10', 'Quentin Perkins II', 'QB'], ['22', 'Dale Moss', 'RB'], ['88', 'Christopher Montgomery', 'WR'], ['55', 'Rex Bull', 'LB'], ['56', 'Theo Marsh', 'LB'], ['2', 'Max Foot', 'K']]) }
};
export const H = Object.fromEntries(META.rosters.home.map(p => [p.num || 'x', p.id])), A = Object.fromEntries(META.rosters.away.map(p => [p.num, p.id]));

// log([side, type, data], …): events as the stat page makes them, each with the situation after it
export const log = (...steps) => {
  const evs = [];
  for (const [side, type, data = {}] of steps) {
    const q = F.replay({}, evs).sit.q, e = { id: 'fb' + String(evs.length + 1).padStart(6, '0'), side, player: data.by || data.qb || 'team', type, period: type === 'per' ? data.q : q, at: NOW - 5000000 + evs.length * 1000, data: { ...data } };
    evs.push(e); e.data.sit = structuredClone(F.replay({}, evs).sit);
  }
  return evs;
};
const p = (side, k, d) => [side, 'play', { k, ...d }], per = q => ['home', 'per', { q }];
const kick = [['away', 'fix', { poss: 'away' }], p('away', 'ko', { by: A[2], at: 5, yds: 55, res: 'ret', ret: H[7], ryds: 20, rtk: A[55], rast: A[56] })]; // FBCA's ball at its 25
const drive = [...kick,
  p('home', 'run', { by: H[5], yds: 6, tk: A[55] }), p('home', 'pass', { qb: H[12], to: H[7], yds: 23, tk: A[55], ast: A[56] }), p('home', 'inc', { qb: H[12], to: H[81], pbu: A[56] }),
  p('home', 'sack', { qb: H[12], by: A[55], ast: A[56], yds: -7 }), p('home', 'pass', { qb: H[12], to: H[81], yds: 19, tk: A[22] }), p('home', 'run', { by: 'team', yds: -1 })]; // the TWCA 35
const td = [...drive, p('home', 'pass', { qb: H[12], to: H[81], yds: 35 })], xp = [...td, p('home', 'xp', { by: H[3], res: 'good' })];
const second = [...xp, p('home', 'ko', { by: H[3], at: 0, yds: 60, res: 'tb' }), p('away', 'run', { by: A[22], yds: 12, tk: H[44] }), p('away', 'pass', { qb: A[10], to: A[88], yds: 48, tk: H[9], fum: { by: A[88], ff: H[9], rec: 'off', rby: A[88] } })];
const fg = [...second, p('away', 'fg', { by: A[2], dist: 32, res: 'good' })];
const safety = [...fg, per('2Q'), p('away', 'ko', { by: A[2], at: 2, yds: 58, res: 'down' }), p('home', 'sack', { qb: H[12], by: A[55], yds: -4 })];
const turnover = [...safety, p('home', 'ko', { by: H[3], at: 20, yds: 60, res: 'fc' }), p('away', 'int', { qb: A[10], by: H[9], air: 10, ret: 15, rtk: A[88] }), p('home', 'run', { by: H[5], yds: 4, tk: A[56], fum: { by: H[5], ff: A[55], rec: 'def', rby: A[56], ret: 8 } }),
  ['away', 'to'], p('away', 'pen', { pen: 'home', yds: 15, name: 'Facemask', first: true })];
const half = turnover, third = [...half, per('3Q')];
const fourth = [...third, ['home', 'fix', { poss: 'home' }], p('home', 'ko', { by: H[3], at: 10, yds: 50, res: 'ret', ret: A[22], ryds: 90 }), p('away', 'two', { how: 'pass', by: A[10], to: A[88], res: 'good' }), per('4Q'),
  p('away', 'ko', { by: A[2], at: 25, yds: 35, res: 'fc' }), p('home', 'run', { by: H[5], yds: 75, lat: H[7], latyds: 40 }), p('home', 'xp', { by: H[3], res: 'blk', blkBy: A[55] })]; // 13-13
const otStart = [...fourth, per('OT')], ot = [...otStart, ['home', 'fix', { poss: 'home' }], p('home', 'run', { by: H[5], yds: 25 }), p('home', 'xp', { by: H[3], res: 'good' })];
const otOver = [...ot, p('away', 'run', { by: A[22], yds: 25 }), p('away', 'xp', { by: A[2], res: 'good' })];
const twoPt = s => p(s, 'two', { how: 'run', by: s === 'home' ? H[5] : A[22], res: 'good' });
const many = [...otOver, per('2OT'), ...['3OT', '4OT', '5OT'].flatMap(q => [per(q), ['home', 'fix', { poss: 'home' }], twoPt('home'), twoPt('away')])];
// A long game: 150 plays, everyone in the box score
const long = [...kick], big = { ...META, rosters: { home: [...META.rosters.home, ...Array.from({ length: 30 }, (_, i) => man('hh', String(20 + i), 'Defender Number' + i))], away: [...META.rosters.away, ...Array.from({ length: 30 }, (_, i) => man('aa', String(20 + i), 'Tackler Number' + i))] } };
for (let i = 0, side = 'home'; i < 150; i++) {
  const s = F.replay({}, log(...long)).sit; if (s.phase === 'ko') { long.push(p(s.poss, 'ko', { by: 'team', at: 15, yds: 45, res: 'ret', ret: s.poss === 'home' ? A[22] : H[7], ryds: 15 })); continue; }
  side = s.poss; const own = side === 'home' ? H : A, qb = side === 'home' ? H[12] : A[10], back = side === 'home' ? H[5] : A[22], wr = side === 'home' ? H[7] : A[88], tk = big.rosters[side === 'home' ? 'away' : 'home'].at(-1 - i % 30).id;
  if (s.phase === 'try') long.push(p(side, 'xp', { by: side === 'home' ? own[3] : own[2], res: 'good' }));
  else if (s.down === 4) long.push(p(side, 'punt', { by: side === 'home' ? own[3] : own[2], at: Math.max(1, 100 - s.spot - 30), res: 'down' }));
  else long.push(i % 3 ? p(side, 'run', { by: back, yds: (i * 7) % 9, tk }) : p(side, 'pass', { qb, to: wr, yds: (i * 5) % 17, tk }));
}
const g = (events, meta = {}) => ({ meta: { ...META, ...meta }, events });
const clock = { clockSrc: 'scorebug', clock: { run: true, startedAt: NOW - 10000, base: 251000, len: 720000 } };
const teamOnly = log(...kick, ...drive.slice(2)).map(e => ({ ...e, player: 'team', data: Object.fromEntries(Object.entries(e.data).map(([k, v]) => [k, typeof v === 'string' && /^[ha]0/.test(v) ? 'team' : v])) }));
const GAMES = {
  pregame: g([], { liveAt: undefined }), coinToss: g(log(kick[0]), { liveAt: undefined }), started: g([]), opening: g(log(kick[0])),
  drive: g(log(...drive)), touchdown: g(log(...td)), tried: g(log(...xp)), second: g(log(...second)), fieldGoal: g(log(...fg)), safety: g(log(...safety)), turnover: g(log(...turnover)),
  half: g(log(...half), { status: 'half' }), half3: g(log(...third), { status: 'half' }), halfLeftOn: g(log(...fourth), { status: 'half' }),
  final: g(log(...fourth, per('OT'), ...ot.slice(otStart.length)), { status: 'final', recordsAfter: { home: { overall: '6-1', district: '3-0' }, away: { overall: '4-3' } } }),
  otStart: g(log(...otStart)), ot: g(log(...ot)), otOver: g(log(...otOver)), fiveOt: g(log(...many)),
  clock: g(log(...drive), { ...clock, clockAt: NOW - 5000 }), clockStale: g(log(...drive), { ...clock, clockAt: NOW - 150001 }), clockOther: g(log(...drive), { ...clock, clockSrc: '', clockAt: NOW }), clockHalf: g(log(...half), { ...clock, clockAt: NOW, status: 'half' }),
  noRoster: g(teamOnly, { rosters: { home: [], away: [] } }), noRosterYet: g([], { rosters: undefined }), removed: g(log(...second), { rosters: { home: META.rosters.home.slice(1), away: [] } }),
  loss: g(log(['away', 'fix', { poss: 'home', phase: 'scrim', down: 1, dist: 10, spot: 25 }], p('home', 'run', { by: H[5], yds: -9 }))),
  long: { meta: big, events: log(...long) }
};
export default GAMES;

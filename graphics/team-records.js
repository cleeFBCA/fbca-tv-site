/*
  team-records.js: each team's record ("16-5", and "1-0" in the district) on the five scorebugs.

  Connected to the stat keeper, the records are the stat keeper's: Game setup shows what came in and has nothing to type,
  so an old record can't stay on the air, and they change by themselves at the final. Not connected, they're typed in Game
  setup. "Connected" is the setting (follow, or stats from the stat keeper), not the network: a dropped connection changes
  nothing. Turning it off copies the record on the air to the box, so it doesn't disappear.

    EotaRecords.from(meta)                 { home, away }: the stat keeper's records now (after the final, with this game)
    EotaRecords.long(on, recs, side, typed)   for the title cards: "16-5 · 1-0 District"
    EotaRecords.short(on, recs, side, typed)  for the bug: the overall record
    EotaRecords.field(input, on, recs, side)  Game setup's box: the input, or the stat keeper's record in its place
*/
(() => {
  const SIDES = ['home', 'away'];
  const from = meta => { const m = meta || {}, r = (m.status === 'final' && m.recordsAfter) || m.records || {};
    return Object.fromEntries(SIDES.map(s => [s, { overall: String((r[s] || {}).overall || ''), district: String((r[s] || {}).district || '') }])); };
  const of = (recs, side) => (recs || {})[side] || {};
  const typedIn = v => String(v || '').trim();
  const long = (on, recs, side, typed) => { if (!on) return typedIn(typed); const r = of(recs, side); return [r.overall, r.district && r.district + ' District'].filter(Boolean).join(' · '); };
  const short = (on, recs, side, typed) => { if (!on) return typedIn(typed); const r = of(recs, side); return r.overall || (r.district ? r.district + ' Dist.' : ''); };
  const field = (input, on, recs, side) => {
    let n = input._rec;
    if (!n) { n = input._rec = document.createElement('span'); n.className = 'rec-sk'; n.style.cssText = 'display:none;font-size:14px;line-height:1.35;padding:8px 0;text-transform:none;letter-spacing:normal'; input.after(n); }
    const got = !!(recs && recs[side]), text = long(true, recs, side);
    const show = !got ? 'Waiting for the stat keeper…' : text ? text + ' (from the stat keeper)' : 'None. Enter it on the stat keeper page, in Setup.';
    if (n.textContent !== show) n.textContent = show;
    n.style.color = text ? '' : '#F2B233';
    n.style.display = on ? 'block' : 'none'; input.style.display = on ? 'none' : '';
  };
  window.EotaRecords = { from, long, short, field };
})();

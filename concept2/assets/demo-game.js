/* ?preview=game: a made-up basketball game against Logos Prep, to see the page with the live box score on it.
   It all happens inside this page. Every request to the stat keeper is answered here and never leaves the browser, so
   the real box score, apps and scorebugs can't see it. It runs only from a folder or this computer, never on fbca.tv.
   The players are invented. */
(() => {
  if (new URLSearchParams(location.search).get("preview") !== "game" || !(location.protocol === "file:" || /^(localhost|127\.0\.0\.1)$/.test(location.hostname))) return;
  window.DEMO_GAME = true;
  const OPENED = Date.now(), START = OPENED - 55*60e3, Q = 480;
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, pick = a => a[Math.floor(rnd() * a.length)];
  const team = (s, list) => list.map(([num, name], i) => ({ id:s + String(i + 1).padStart(5, "0"), num, name }));
  const rosters = {
    home: team("h", [["3","Sample Carter"],["5","Demo Brooks"],["11","Test Ramirez"],["15","Example Hayes"],["24","Mock Sullivan"],["30","Practice Ellis"],["32","Trial Bennett"]]),
    away: team("a", [["2","Sample Nolan"],["4","Demo Whitaker"],["10","Test Okafor"],["21","Example Pruitt"],["33","Mock Delgado"],["40","Trial Vance"]])
  };
  const events = []; let n = 0;
  const min = s => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
  const add = (side, type, period, left, at, who) => { const p = who || pick(rosters[side].slice(0, 6)).id; const e = { id:"demo" + String(++n).padStart(5, "0"), side, player:p, type, period, min:min(left), at }; events.push(e); return e; };
  // One trip down the floor: a shot, make or miss, and what follows it
  const trip = (side, period, left, at) => {
    const them = side === "home" ? "away" : "home", r = rnd(), good = side === "home" ? .5 : .41, three = rnd() < .33, t = k => at + k*400;
    if (r < .13){ add(side, "to", period, left, t(0)); if (rnd() < .6) add(them, "stl", period, left, t(1)); return; }
    if (r < .25){ add(them, "pf", period, left, t(0)); const w = pick(rosters[side].slice(0, 6)).id; add(side, "mft", period, left, t(1), w); add(side, rnd() < .65 ? "mft" : "xft", period, left, t(2), w); return; }
    if (rnd() < (three ? good - .1 : good + .05)){ const s = add(side, three ? "m3" : "m2", period, left, t(0)); if (rnd() < .55) add(side, "ast", period, left, t(1), pick(rosters[side].slice(0, 6).filter(p => p.id !== s.player)).id); return; }
    add(side, three ? "x3" : "x2", period, left, t(0)); if (rnd() < .12) add(them, "blk", period, left, t(1));
    add(rnd() < .27 ? side : them, "dreb", period, left, t(2)).type = events.at(-1).side === side ? "oreb" : "dreb";
  };
  // Three quarters already played, then the 4th from 5:40
  let side = "home", g = 0; const total = 3*Q + 140;
  for (; g < total; g += 19 + rnd()*9){ const q = Math.floor(g / Q); trip(side, (q + 1) + "Q", Q - g % Q, START + g/total * 53*60e3); side = side === "home" ? "away" : "home"; }
  let left = 340, status = "";
  const meta = () => ({ gameId:"demo-game", startedAt:START - 10*60e3, liveAt:START, keepers:1, period:"4Q", names:{ home:"FBCA", away:"Logos Prep" }, colors:{ home:"#063E0C", away:"#071E40" },
    mascots:{ home:"Eagles", away:"Lions" }, rosters, qMin:8, otMin:4, timeouts:{ home:3, away:2, max:5 }, status,
    clockSrc:"scorebug", clockAt:Date.now(), clock:{ run:!status, startedAt:Date.now(), base:left*1000, len:Q*1000 } });
  let rev = 1; const state = () => ({ rev, meta:meta(), events:events.slice() });
  const socks = new Set(), push = () => { rev++; for (const s of socks) s.say({ t:"state", ...state() }); };

  // The stat keeper, played by this page: nothing goes out to the real one
  const SK = /eota-stat-keeper/, realFetch = window.fetch.bind(window), RealWS = window.WebSocket;
  const answer = d => Promise.resolve(new Response(JSON.stringify(d), { status:200, headers:{ "Content-Type":"application/json" } }));
  window.fetch = (u, o) => {
    const url = String(u && u.url || u);
    if (SK.test(url)) return answer(/game=basketball/.test(url) ? state() : null);
    if (url === "/schedule.json") return realFetch("https://fbca.tv/schedule.json", { cache:"no-cache" }).then(r => r.json()).then(d => answer(window.demoSchedule(d)));
    return realFetch(u, o);
  };
  window.demoSchedule = d => { const x = d.games.find(g => /logos/i.test(g.opponent) && /basketball/i.test(g.sport)); if (x) x.start = new Date(START).toISOString(); return d; };
  class DemoSocket {
    constructor(){ this.readyState = 0; setTimeout(() => { this.readyState = 1; socks.add(this); this.onopen && this.onopen({}); this.say({ t:"state", ...state() }); }, 60); }
    say(m){ this.onmessage && this.onmessage({ data:JSON.stringify(m) }); }
    send(m){ if (m === "ping") this.onmessage && this.onmessage({ data:"pong" }); else if (m === "sync") this.say({ t:"state", ...state() }); }
    close(){ this.readyState = 3; socks.delete(this); }
  }
  DemoSocket.OPEN = 1;
  window.WebSocket = function(u, p){ return SK.test(u) ? new DemoSocket() : new RealWS(u, p); };

  // Then a play every 6 seconds or so. The first is a three, so there's something to see right away; the Eagles win it.
  let step = 0, last = Date.now();
  const tick = () => {
    const t = Date.now(); left = Math.max(0, left - (t - last)/1000); last = t;
    if (left <= 1){ left = 0; const s = x => events.filter(e => e.side === x).reduce((a, e) => a + ({ m2:2, m3:3, mft:1 }[e.type] || 0), 0); if (s("home") <= s("away")) add("home", "m3", "4Q", 0, t); status = "final"; push(); return; }
    if (step++ === 0){ const s = add("home", "m3", "4Q", left, t - 900); add("home", "ast", "4Q", left, t - 500, rosters.home.find(p => p.id !== s.player).id); }
    else { trip(side, "4Q", left, t - 1200); side = side === "home" ? "away" : "home"; }
    push(); setTimeout(tick, 6000);
  };
  setTimeout(tick, 9000);
})();

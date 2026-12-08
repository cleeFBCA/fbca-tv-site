# Stat keeper (Cloudflare Worker)

Live basketball stats for EOTA broadcasts. The stat crew records plays on
**fbca.tv/graphics/basketball-stats.html** (phone, tablet or laptop; control room,
scorer's table or next to the announcers). Each play reaches the basketball
scorebug control page (`graphics/basketball-scorebug.html`, **Data sources →
Stats come from → Stat keeper page**) in well under a second, where it drives the
score, team fouls, player lower thirds and the team stats panel.

Address: `https://eota-stat-keeper.clee-625.workers.dev`

- One game at a time, in a Durable Object, so plays are stored in order and two
  stat keepers can write to the same game.
- One stat keeper (default) keeps both teams. **Setup → Stat keepers → Two** splits
  it: each device picks a team and sees only that team's players and plays.
- Plays are saved on the device first. During a Wi-Fi dropout the page says
  "Offline · N waiting" and sends them when it reconnects; a play is never stored twice.
- Anyone on fbca.tv may read the current game (the stats go on air anyway).
  Recording plays, rosters, new games and the saved teams list need the stat keeper key.

Soccer has its own stat keeper at **fbca.tv/graphics/soccer-stats.html** (game "soccer"):
goals with minutes from a shared match clock, assists, shots on and off target, saves,
corners, fouls, offsides and cards. The soccer scorebug connects under **Setup →
Stats come from → Stat keeper page**, and gets the score, cards, team stats and goal list
the Excel sheet used to supply. Same stat keeper key as basketball.
Soccer announcers follow it at **fbca.tv/graphics/soccer-announcers.html**.

Announcers follow the same game, read-only, at
**fbca.tv/graphics/basketball-announcers.html** (phone first, works on a laptop): ready-to-read
lines (score, runs, leaders, shooting, quarters, foul trouble, double-doubles), each player's
line, a team comparison and the play log. No key needed.

## Game night

1. Stat crew: open the stat keeper page, **Setup** → paste the key → **Save** (once per device).
2. Enter both rosters (`3 Jordan Lee`, one per line), or pick them from **Saved teams**,
   → **Save teams and rosters**. Every saved roster is kept in Saved teams by team name
   (e.g. "FBCA Varsity", "FBCA JV", each opponent) for next time; **Forget** removes one.
   **Start a new game** clears the last game's plays; leave "Keep the teams and rosters" ticked to reuse them.
   The scorebugs keep their own **Saved teams** (Game setup, each side): a school's bug name, full
   name, colors and logo, shared by the basketball, soccer and baseball scorebugs on every computer. Picking a game
   from the schedule fills a saved opponent in; a new logo or color saves the team again; **Forget** removes one.
   Saving needs the stat keeper key on that computer.
3. Scorebug control page: **Data sources** → Stats come from **Stat keeper page** →
   **Connect to the stat keeper**, then tick what the stats should run (score, fouls, players, team stats).
4. During the game: tap a player, then the play (or the play, then the player).
   After a made basket the page offers the assist. Change the period with the buttons at the top.

## Set up (once) and deploy

In this folder: `npx wrangler login` (once), `npx wrangler deploy`, then
`npx wrangler secret put STAT_KEY` and paste a long random key. That's the key
for the stat crew. If the address changes, update `API` in
`graphics/basketball-stats.html` and `SK_API` in `graphics/basketball-scorebug.html`.

## Testing locally

Put `STAT_KEY=some-test-key` in `.dev.vars` (ignored by git), run
`npx wrangler dev --local --port 8788`, and open
`graphics/basketball-stats.html?api=http://localhost:8788` and
`graphics/basketball-scorebug.html?skapi=http://localhost:8788`.

## Check it's working

- Stat keeper page: the badge says **Live**. "Wrong key" means the saved key
  doesn't match the `STAT_KEY` secret.
- Scorebug: "Live from the stat keeper. N plays this game".
- Cloudflare: Workers & Pages → eota-stat-keeper → Logs.

## Lock Screen game banners (FBCA.TV app)

`push.js` starts and updates the app's Live Activity through Apple's push service (iOS 18 and later):
phones register their push-to-start token (`POST /push/register`), and when a game on fbca.tv's schedule
gets going (a play, or the clock running) the game makes an Apple broadcast channel in each environment
(`meta.push`), starts the banner on every registered phone, then sends each score, clock, period and
latest-play change to the channel. The final ends it; a new game deletes the channels.

- The key is the secret `APNS_KEY` (`npx wrangler secret put APNS_KEY < AuthKey_7SKQ3LN7ZY.p8`); the Key ID,
  Team ID and bundle ID are `[vars]` in `wrangler.toml`. The .p8 zip is kept in OneDrive
  (1.1 Broadcast EOTA Files/iOS App push key).
- Apple's Broadcast capability must be on for `tv.fbca.eaglesontheair` (Certificates, Identifiers & Profiles
  → Identifiers → the app → Push Notifications); without it Apple answers `BroadcastFeatureNotEnabled`
  and no banners start (the stat keeper keeps working and tries again every 5 minutes).
- Practice games: the stat pages ask "a real game or a practice?" at each new game, and Setup has a
  Practice game switch (`meta.practice`). A practice never reaches phones; switching a game to practice takes
  its banners down and deletes its channels. The app doesn't show practice games either.
- Testing outside a scheduled game: a copy of the worker with the secret `PUSH_TEST = 1` skips the schedule
  check. Apple needs HTTP/2, so `wrangler dev` can't reach it; test on a deployed copy.

# Tests

Made-up games run through the real pages and workers, in a browser with no internet: nothing here reads or writes the
live stat keeper or fan vote. GitHub runs them on every change (`.github/workflows/tests.yml`) and emails a failure. The
site publishes either way, so before a change to the graphics, run them here first:

    cd tests
    npm ci                              # once
    npx playwright install chromium     # once
    npm test                            # everything
    node --test home.test.mjs           # one file

- `home`: doubleheader nights on the home page and fbca.tv/boxscore, Central times, tabs left open, pause and mute
- `football-box`: football on the live box score: the home page and fbca.tv/boxscore, past games and the spreadsheet
- `pages`: every graphics page opens without an error, as the control page, the bug and the key
- `scorebug`: baseball's halves and hand corrections on air
- `football-clock`: the football scorebug's clock and halftime, through the stat keeper's server to the announcer page
- `announcers`: Mid and End, shootouts, own goals, Final and Halftime
- `vote`: fbca.tv/vote on a phone, and the vote run from each control page
- `vote-worker`, `stats-worker`: the servers, on this computer (wrangler dev)
- `push`, `push-worker`: what the iPhone Lock Screen banner is sent, and when (with a stand-in for Apple)
- `crew`: the signup sheet sync and the schedule check, with made-up sheets
- `crew-reminders`, `crew-page`: when the stat keeper pages remind the crew to press Final and New Game
- `football-tv`: football on the Roku app, field by field, against the engine and the stat page's tables
- `win-prob`: the chance of winning (graphics/win-prob.js) and its chart on fbca.tv/boxscore
- `engines`: the rules in graphics/baseball.js, volleyball.js and football.js

When a bug is fixed, add the game that showed it.

## The test site

To see a change on the output machine before it's on fbca.tv: `node tools/test-site.mjs` puts what's on this computer at
https://eota-test-site.clee-625.workers.dev/graphics/index.html, with a stat keeper and fan vote of its own.

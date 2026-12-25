# Roadmap

One big new thing per release, then let him play it and pick what comes next.

| Release | Target | What's in it |
|---|---|---|
| 1. Tidy up | Sat, Jan 2, 2027 | ~~Split `index.html` into files~~ (done), work offline, his name for the XM-90 |
| 2. Pilot school | Sat, Jan 9 | Easy / Normal / Real settings for landing by hand, mission badges that save |
| 3. Space station | Sat, Jan 23 | Fly the ER-47 to a station and dock by hand |
| 4. Rovers | Sat, Feb 6 | Drive on the Moon and Mars, collect samples, find craters |
| 5. His pick | Sat, Feb 20 | Whatever he asks for most |

## Ideas for release 5
- Booster landing: fly the first stage back to the pad
- Tanker docking: refuel in Earth orbit before Mars (builds on release 3)
- Outer planets probe: swing past Jupiter to reach Saturn
- "Houston, we have a problem": surprise failures to fix in flight
- Design your own rocket: stages, engines, paint, then see if it reaches orbit

## Every deployment
1. Work on a branch.
2. `node tests/flights.js`, and raise every `?v=` in `index.html`
3. `python3 server.py`, then try it on the iPad over Wi-Fi.
4. Merge to `main` and push. Live in a minute or two.
5. Tag it (`v1.1`, `v1.2`...). To undo a bad release: `git revert`, then push.

Avoid pushing just before he plays.

## Done
- Mars, the XM-90, Moon refuelling, solar system map
- Moon landing, ER-47 shuttle, hangar, more separations
- First version: SL-84 to orbit

# EZ Space flight control panel

A touch-screen rocket control panel for a kid who loves space and knows a lot about it.
It is played on an iPad, added to the Home Screen from GitHub Pages. Pushing `main` makes it live:
https://ben-schmid.github.io/EZSpace-SL-84-Control-Panel/ (the address is case-sensitive)

## Rules for every change
- **It is a toy first.** Every button must do something when pressed: a sound, a light, or a friendly message saying why not. Never a dead button.
- **It is also realistic.** He notices mistakes. Real numbers and real procedures; if something is simplified, know that it is. Explain limits in the message (no parachutes on the Moon because there is no air).
- **Forgiving.** Overheated engines recover. Crashes end in a cheerful "RUD!" card with FLY AGAIN.
- **Touch first.** Big targets, no hover, nothing needs a keyboard. Dangerous buttons are press-and-hold.
- **Names:** company EZ Space (logo is the hand-drawn one, `logo.jpg`), SL-84 Hyper Speed, ER-47 Space Shuttle. XM-90 Red Pioneer is a placeholder until he names it.
- Do not push without being asked. A push goes live within minutes, possibly while he is playing.

## Commands
    python3 server.py              # play at http://localhost:8080; also prints the address for the iPad
    node tests/flights.js          # fly every mission on autopilot (about 15 s, no packages)
    node tests/flights.js mars -v  # only flights with "mars" in the name, with the mission log

Run the flights after any change to physics, autopilot or ship numbers. They do not cover drawing,
buttons or flying by hand, so look at the page too, at 1180x820, 1080x810 and 820x1180.

## How it is built
Plain files, no build step, no dependencies. `index.html` loads the scripts in this order, and each one uses only those before it:

| File | What is in it |
|---|---|
| `index.html` | The panel in three columns: left (power, preheat, launch), center (camera, data, maps), right (throttle, autopilot, steering, brakes, actions). Then the hangar and the end-of-flight card |
| `style.css` | All the styling. The iPad size adjustments are near the end on purpose |
| `ships.js` | `Ships`: every rocket, planet and constant. Numbers only |
| `physics.js` | `Core`: the simulation, commands and autopilot. No page access, so the tests can run it in Node. Keep it that way |
| `graphics.js` | `Graphics`: everything drawn on a canvas. `Graphics.view` holds what the cabin and map buttons change |
| `ui.js` | Sound, buttons, `updateUI` (one small function per panel), hangar, main loop |

**When you deploy, raise every `?v=` in `index.html`** to the same new number, or the iPad can mix old and new files.
They are ordinary scripts, not ES modules, because `?v=` would not reach files that modules import from each other.

### Core
- `S` is the whole game state, rebuilt by `reset(ship, mission)`. `V` is the current ship from `VEH`.
- Ships (in `ships.js`): `VEH.SL84`, `VEH.ER47`, `VEH.XM90`. Stages are listed bottom to top; `S.stage` is the one doing the work. SI units throughout (kg, N, m, s).
- 2D flight around one body at a time (`S.body`: EARTH, MOON, MARS, SUN), switching at each sphere of influence. `alt`/`phi` are polar position; `vx`/`vy` are sideways/upward speed.
- `step(dt)` handles thrust, air and ground at 0.02 s. `coastStep` jumps ahead in space with RK4. `advance(t)` picks between them; `autoWarp()` sets the AUTO time speed.
- Commands (`stageSep`, `apMode`, `deployChute`...) return null when they work, or the message to show when refused.
- Autopilot modes: ASCENT, MOON, MARS, HOME, ALT, SPD. `S.ap.stage` is the step within a mode. It should be able to pick up from any state, because players switch it off and on.
- Moon and Mars trips aim by flying copies of the ship ahead (`toSOI`, `simBurn`, `planEject`, `lambert`), then fix small errors with trim burns.

### Drawing
- `drawScene` builds one frame's facts in `sceneFrame`, then runs the drawing steps in order, back to front.
- `PART` holds one drawing per ship piece; `layout()` stacks them; `HT` is each piece's height. A new stage needs all three, and `pkey` maps stage number to piece.

## Known simplifications
Planets move in perfect circles in one plane. Earth does not spin. The Moon base, Mars base and XM-90 are invented.
The Moon trip flies direct with no docking. Trim burns still work when the tank is empty.

## Not tested yet
A real iPad in every orientation, and landing by hand on the Moon, Mars or the runway.

See ROADMAP.md for what is next.

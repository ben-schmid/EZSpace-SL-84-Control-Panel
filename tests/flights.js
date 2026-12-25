/* Test flights: loads the flight simulation (physics.js) and flies every mission on autopilot.
   Run from the project folder:   node tests/flights.js          (all flights)
                                  node tests/flights.js mars     (only names containing "mars")
                                  node tests/flights.js mars -v  (with the mission log)
   Exits with code 1 if any flight fails. No packages needed. */
const args = process.argv.slice(2), verbose = args.includes('-v'), only = args.find(a => a !== '-v');

const C = require('../physics.js');
C.hooks.log = m => { if (verbose) console.log('     ', C.S.met == null ? 'T-' : 'T+' + Math.round(C.S.met) + 's', m); };

/* ---------- helpers ---------- */
const FRAME = 1 / 30;
let left = 0;
/* play the game forward with AUTO time until cond(S) is true; fails after maxSeconds of play */
function fly(cond, maxSeconds) {
  for (let t = 0; t < maxSeconds; t += FRAME) {
    if (cond(C.S)) return true;
    left = C.advance(left + FRAME * C.autoWarp());
    if (C.S.done === 'LOST' || !isFinite(C.S.alt)) return false;
  }
  return cond(C.S);
}
/* moonAngle fixes where the Moon is, so each flight repeats exactly */
function launch(ship, mission, moonAngle = 1) {
  C.reset(ship, mission); C.S.moon0 = moonAngle; left = 0;
  C.powerAll(); C.togglePreheat();
  for (let i = 0; i < 700; i++) C.step(C.DT);
  C.setCover(true); C.toggleArm(); C.apToggle(); C.startCountdown();
}
const landedOn = body => S => S.done === 'LANDED' && S.body === body;
const inOrbit = () => fly(S => S.ap.stage === 'ORBIT', 900);
const land = body => fly(landedOn(body), 2500);
const goHome = () => { C.apMode('HOME'); if (!C.S.ap.on) C.apToggle(); return land('EARTH'); };
const engage = mode => { const no = C.apMode(mode); if (no) return false; if (!C.S.ap.on) C.apToggle(); return true; };

/* ---------- the flights ---------- */
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

for (const ship of ['SL84', 'ER47', 'XM90']) test(`${ship} orbit and home`, () => { launch(ship, 'ORBIT'); return inOrbit() && goHome(); });
for (const [ship, km] of [['SL84', 120], ['SL84', 400], ['SL84', 1500], ['ER47', 300]])
  test(`${ship} to ${km} km and home`, () => { launch(ship, 'ORBIT'); C.S.ap.alt = km; return inOrbit() && goHome(); });
test('ER47 satellite release', () => { launch('ER47', 'ORBIT'); return inOrbit() && !C.toggleBay() && !C.toggleArmBot() && !C.deploySat() && goHome(); });

for (const a of [0, 0.7, 1.5, 2.3, 3.1, 3.9, 4.7, 5.5, 6.2]) test(`SL84 moon and home, Moon at ${a}`, () => { launch('SL84', 'MOON', a); return land('MOON') && goHome(); });
test('XM90 moon and home', () => { launch('XM90', 'TOUR'); return land('MOON') && goHome(); });
test('SL84 orbit, then changes to moon', () => { launch('SL84', 'ORBIT'); return inOrbit() && engage('MOON') && land('MOON'); });
test('SL84 turns back on the way to the moon', () => { launch('SL84', 'MOON'); return fly(S => S.alt > 1e8, 900) && goHome(); });
test('SL84 turns back in moon orbit', () => { launch('SL84', 'MOON'); return fly(S => S.ap.stage === 'DOI', 1500) && goHome(); });
test('SL84 abort during moon descent', () => { launch('SL84', 'MOON'); return fly(S => S.body === 'MOON' && S.alt < 5000, 1500) && !C.abort() && land('EARTH'); });

for (const a of [1, 4]) test(`XM90 direct to mars and home, Moon at ${a}`, () => { launch('XM90', 'MARS', a); return land('MARS') && goHome(); });
for (const a of [0, 1.3, 2.6, 3.9, 5.2]) test(`XM90 moon, mars and home, Moon at ${a}`, () => { launch('XM90', 'TOUR', a); return land('MOON') && engage('MARS') && land('MARS') && goHome(); });
test('SL84 moon, boards ship to mars, home', () => { launch('SL84', 'MOON'); return land('MOON') && !C.goMars() && C.V.id === 'XM90' && land('MARS') && goHome(); });
test('XM90 waits 100 days on the moon, then mars', () => { launch('XM90', 'TOUR'); if (!land('MOON')) return false; C.S.time += 100 * C.DAY; return engage('MARS') && land('MARS'); });
test('XM90 autopilot off and on during mars burn', () => { launch('XM90', 'MARS'); if (!fly(S => S.ap.stage === 'XBURN' && S.apo > 3e6, 2500)) return false; C.apOff(); C.apToggle(); return land('MARS'); });
test('XM90 autopilot off for 15 min during mars burn', () => { launch('XM90', 'MARS'); if (!fly(S => S.ap.stage === 'XBURN' && S.apo > 3e6, 2500)) return false; C.apOff(); for (let i = 0; i < 900; i++) C.advance(1); C.apToggle(); return land('MARS'); });

for (const [ship, times] of [['SL84', [3, 20, 60, 100, 140, 200, 300, 450, 560]], ['ER47', [3, 20, 60, 100, 140, 200, 300, 450, 560]], ['XM90', [3, 20, 60, 100, 160, 300, 560]]])
  for (const t of times) test(`${ship} abort at T+${t}s`, () => { launch(ship, 'ORBIT'); return fly(S => S.met > t, 900) && !C.abort() && land('EARTH'); });

for (const [ship, mission, body] of [['SL84', 'MOONPRAC', 'MOON'], ['XM90', 'MARSPRAC', 'MARS'], ['ER47', 'RUNWAY', 'EARTH']])
  test(`${mission} practice landing`, () => { C.reset(ship, mission); left = 0; C.apToggle(); return land(body); });

/* things the game must refuse, with a friendly message */
const says = m => typeof m === 'string' && m.length > 0;
test('refuses: shuttle to moon or mars', () => { C.reset('ER47', 'ORBIT'); return says(C.apMode('MOON')) && says(C.apMode('MARS')); });
test('refuses: SL84 straight to mars', () => { C.reset('SL84', 'ORBIT'); return says(C.apMode('MARS')); });
test('refuses: launch before the checklist is done', () => { C.reset('SL84', 'ORBIT'); return says(C.startCountdown()); });
test('refuses: parachute on the moon', () => { C.reset('SL84', 'MOONPRAC'); return says(C.deployChute()); });
test('refuses: U-turn halfway to mars', () => { launch('XM90', 'MARS'); return fly(S => S.body === 'SUN', 2500) && says(C.apMode('HOME')); });

/* ---------- run ---------- */
let bad = 0, n = 0;
for (const [name, fn] of tests) {
  if (only && !name.toLowerCase().includes(only.toLowerCase())) continue;
  n++; let ok = false, err = '';
  try { ok = fn() === true; } catch (e) { err = ' ' + e.stack; }
  if (!ok) bad++;
  const S = C.S;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok ? '' : `   [${S.body} ${(S.alt / 1000).toFixed(1)} km, stage ${S.stage}, "${S.ap.sub}", ${S.done}]${err}`}`);
}
console.log(`\n${n - bad} of ${n} flights passed`);
process.exit(bad || !n ? 1 : 0);

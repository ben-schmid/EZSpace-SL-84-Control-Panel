/* Test flights: loads the flight simulation (physics.js) and flies every mission on autopilot.
   Run from the project folder:   node tests/flights.js          (all flights)
                                  node tests/flights.js mars     (only names containing "mars")
                                  node tests/flights.js mars -v  (with the mission log)
                                  node tests/flights.js 1/4      (the first quarter; run 1/4 to 4/4 at once to go faster)
   Exits with code 1 if any flight fails. No packages needed. */
const args = process.argv.slice(2), verbose = args.includes('-v'), part = args.find(a => /^\d+\/\d+$/.test(a));
const only = args.find(a => a !== '-v' && a !== part), [slot, slots] = part ? part.split('/').map(Number) : [1, 1];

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

/* the small rockets */
test('SL47 satellite release and home', () => {
  launch('SL47', 'ORBIT');
  return inOrbit() && !C.toggleBay() && !C.toggleArmBot() && !C.deploySat() && goHome();
});
test('SL47 to 500 km and home', () => { launch('SL47', 'ORBIT'); C.S.ap.alt = 500; return inOrbit() && goHome(); });
test('SH12 hop above 100 km and home', () => { launch('SH12', 'HOP'); return land('EARTH') && C.S.maxAlt > 100000 && C.S.maxAlt < 125000; });
test('SH12 come home during the climb', () => { launch('SH12', 'HOP'); return fly(S => S.met > 40, 300) && goHome(); });
for (const [ship, times] of [['SL47', [3, 60, 140, 300]], ['SH12', [3, 40, 100, 200]]])
  for (const t of times) test(`${ship} abort at T+${t}s`, () => { launch(ship, 'ORBIT'); return fly(S => S.met > t, 900) && !C.abort() && land('EARTH'); });

/* abort on the pad, cold and after a stopped countdown */
for (const ship of ['SL84', 'XM90', 'SL47', 'SH12']) test(`${ship} pad abort`, () => {
  C.reset(ship, 'ORBIT'); left = 0;
  return !C.abort() && C.S.launched && land('EARTH') && C.S.maxAlt > 400 && C.S.maxG < 10;
});
test('ER47 pad evacuation, then a normal launch', () => {
  C.reset('ER47', 'ORBIT');
  if (C.abort() || C.S.launched) return false;
  launch('ER47', 'ORBIT');
  return inOrbit();
});
test('SL84 countdown stops first, second abort escapes', () => {
  launch('SL84', 'ORBIT');
  return !C.abort() && C.S.cd === null && !C.S.launched && !C.abort() && C.S.launched && land('EARTH');
});

/* the space station */
const docked = () => fly(S => S.docked, 1500);
const atPort = ship => { C.reset(ship, 'DOCKPRAC'); C.powerAll(); left = 0; };
for (const ship of ['SL47', 'ER47', 'ST33']) {
  for (const a of [1, 3]) test(`${ship} to the station and home, run ${a}`, () => { launch(ship, 'STATION'); return docked() && goHome(); });
  for (const a of [0, 0.6, 1.4, 2.2, 3, 3.8, 4.6, 5.4, 6.2]) test(`${ship} orbit first, then the station at ${a}, and home`, () => {
    launch(ship, 'ORBIT'); C.S.sta0 = a;
    return inOrbit() && engage('DOCK') && docked() && goHome();
  });
  test(`${ship} docks, undocks, docks again`, () => {
    atPort(ship); C.apToggle();
    if (!docked() || C.dockButton() || C.S.docked) return false;
    for (let i = 0; i < 300; i++) C.advance(0.1);
    return !C.dockButton() && docked() && goHome();
  });
  test(`${ship} autopilot off and on during the approach`, () => {
    launch(ship, 'STATION');
    if (!fly(S => S.ap.stage === 'ARC', 1500)) return false;
    C.apOff(); for (let i = 0; i < 600; i++) C.advance(1); C.apToggle();
    return docked() && goHome();
  });
  test(`${ship} docks by hand with the joystick`, () => {
    atPort(ship);
    const clamp = (v, m) => Math.max(-m, Math.min(m, v)), [px, py] = C.V.port;
    for (let i = 0; i < 9000 && !C.S.docked; i++) {
      const p = C.rel(), lined = Math.abs(C.docking().side) < 1;
      const wx = px ? (lined ? clamp(-p.x / 20, 1) - 0.2 * px : 0) : clamp(-p.x / 20, 1);
      const wy = py ? (lined ? clamp(-p.y / 20, 1) - 0.2 * py : 0) : clamp(-p.y / 20, 1);
      C.S.joy = { x: clamp((wx - p.u) * 2, 1), y: clamp((wy - p.v) * 2, 1), active: true };
      C.advance(0.04);
    }
    C.S.joy = { x: 0, y: 0, active: false };
    return C.S.docked;
  });
  test(`${ship} rams the port and only bounces`, () => {
    atPort(ship); C.S.joy = { x: -C.V.port[0], y: -C.V.port[1], active: true };
    for (let i = 0; i < 3000; i++) C.advance(0.04);
    C.S.joy = { x: 0, y: 0, active: false };
    return !C.S.docked && C.S.done === null && C.S.bumpT > 0 && engage('DOCK') && docked();
  });
  test(`${ship} abort at the station`, () => { atPort(ship); C.apToggle(); return docked() && !C.abort() && land('EARTH'); });
}

/* the steel rocket */
test('ST33 orbit and home, the tower catches the booster', () => {
  launch('ST33', 'ORBIT');
  return inOrbit() && C.S.fuel[0] > 0 && goHome() && C.S.catchT === 0 && C.S.gear;
});
test('ST33 satellite release and home', () => {
  launch('ST33', 'ORBIT');
  return inOrbit() && !C.toggleBay() && !C.toggleArmBot() && !C.deploySat() && goHome();
});
test('ST33 to 500 km and home', () => { launch('ST33', 'ORBIT'); C.S.ap.alt = 500; return inOrbit() && goHome(); });
test('ST33 come home during the climb', () => { launch('ST33', 'ORBIT'); return fly(S => S.met > 60, 300) && goHome(); });
test('ST33 belly flop practice', () => { C.reset('ST33', 'FLOPPRAC'); left = 0; C.apToggle(); return land('EARTH') && C.S.maxG < 6; });
for (const t of [3, 20, 60, 100, 140, 200, 300, 450]) test(`ST33 abort at T+${t}s`, () => {
  launch('ST33', 'ORBIT');
  return fly(S => S.met > t, 900) && !C.abort() && land('EARTH');
});
test('ST33 pad evacuation, then a normal launch', () => {
  C.reset('ST33', 'ORBIT');
  if (C.abort() || C.S.launched) return false;
  launch('ST33', 'ORBIT');
  return inOrbit();
});

/* things the game must refuse get a friendly message */
const says = m => typeof m === 'string' && m.length > 0;

/* the rover */
const explore = () => fly(S => { if (S.rover && Math.abs(S.rover.v) < 0.3) C.grabRock(); return !!S.roverDone; }, 900);
for (const [ship, mission] of [['SL84', 'ROVERMOON'], ['XM90', 'ROVERMARS']])
  test(`${mission} finds everything, then flies home`, () => {
    C.reset(ship, mission); left = 0; C.apToggle();
    return explore() && C.S.rover === null && goHome();
  });
for (const [ship, mission] of [['SL84', 'ROVERMOON'], ['XM90', 'ROVERMARS']])
  test(`${mission} full throttle both ways stays on the ground plan`, () => {
    C.reset(ship, mission); left = 0;
    for (const x of [1, -1]) {
      C.S.joy = { x, y: 0, active: true };
      for (let i = 0; i < 9000; i++) C.advance(0.02);
      if (Math.abs(C.S.rover.x - x * 330) > 1) return false;
    }
    C.S.joy = { x: 0, y: 0, active: false };
    return !C.toggleRover() && fly(S => !S.rover, 300);
  });
test('SL84 lands, drives the rover, flies home', () => { launch('SL84', 'MOON'); return land('MOON') && !C.toggleRover() && !C.apToggle() && explore() && goHome(); });

/* trip times, in minutes of play from liftoff to landing with AUTO time */
const minutes = (body) => {
  let t = 0;
  return fly(S => { if (S.launched) t += FRAME; return S.done === 'LANDED' && S.body === body; }, 2500) ? t / 60 : NaN;
};
test('the Moon takes about 10 minutes', () => { launch('SL84', 'MOON'); const m = minutes('MOON'); return m > 9 && m < 11; });
test('Mars takes about 20 minutes', () => { launch('XM90', 'MARS'); const m = minutes('MARS'); return m > 19 && m < 21; });

for (const ship of ['SL47', 'ER47', 'ST33']) test(`${ship} reaches the station in under 13 minutes`, () => {
  let t = 0;
  launch(ship, 'STATION');
  return fly(S => { if (S.launched) t += FRAME; return S.docked; }, 1500) && t < 13 * 60;
});

for (const [ship, mission, body] of [['XM90', 'ROVERMOON', 'MOON'], ['XM90', 'ROVERMARS', 'MARS']])
  test(`refuelling on ${body} takes one minute, then flies home`, () => {
    C.reset(ship, mission); left = 0;
    if (C.S.rover) C.toggleRover();
    if (!fly(S => !S.rover, 300) || C.refuel()) return false;
    let t = 0;
    const full = fly(S => { t += FRAME; return !S.wait; }, 200) && C.S.fuel[3] === C.V.stages[3].fuel;
    return full && t > 58 && t < 62 && goHome();
  });
test('coming home from mars: a minute of refuelling, then a short wait for the planets', () => {
  C.reset('XM90', 'ROVERMARS'); left = 0; C.toggleRover();
  if (!fly(S => !S.rover, 300) || !engage('HOME')) return false;
  let t = 0;
  return fly(S => { if (S.wait) t += FRAME; return S.ready; }, 300) && t > 58 && t < 80 && land('EARTH');
});

/* faults: the flight must end well with nobody repairing anything, and with an engineer who does */
const Faults = require('../faults.js');
const right = f => { // the button a good engineer would press
  switch (Faults.JOBS[f.k].game) {
    case 'seq': return f.step;
    case 'low': return f.v.indexOf(Math.min(...f.v));
    case 'code': return +f.code[f.step];
    case 'find': return f.hole;
    case 'dial': return (f.goal - f.at + 12) % 12 < 7 ? 1 : -1;
    case 'flip': return f.off.find(n => !C.S.sys[n]);
  }
  return 0;
};
function rough(cond, maxSeconds, engineer) {
  let tick = 0;
  return fly(S => {
    if (S.launched && !S.surprises) C.setSurprises(true);
    C.trouble(FRAME);
    if (S.fault && engineer && ++tick % 15 === 0) C.repair(right(S.fault));
    return cond(S);
  }, maxSeconds);
}
for (const [ship, mission, body] of [['SL84', 'ORBIT', 'EARTH'], ['SL84', 'MOON', 'MOON'], ['XM90', 'MARS', 'MARS'], ['ER47', 'STATION', ''], ['SL47', 'STATION', ''], ['ST33', 'STATION', '']])
  for (const engineer of [false, true]) for (const run of [1, 2]) test(`${ship} ${mission} with faults, ${engineer ? 'repaired' : 'nobody repairs'}, run ${run}`, () => {
    launch(ship, mission);
    if (body === 'EARTH') { if (!rough(S => S.ap.stage === 'ORBIT', 1500, engineer)) return false; }
    else if (!rough(S => body ? S.done === 'LANDED' && S.body === body : S.docked, 4500, engineer)) return false;
    C.apMode('HOME'); if (!C.S.ap.on) C.apToggle();
    return rough(landedOn('EARTH'), 5000, engineer) && !C.S.fault && (!engineer || C.S.fixed > 1);
  });
test('every kind of fault can be repaired, and wrong buttons never break anything', () => {
  for (const k of Object.keys(Faults.JOBS)) for (let n = 0; n < 30; n++) {
    launch('SL84', 'ORBIT');
    Object.assign(C.S, { launched: true, alt: 200000, vy: 100, engine: true, thrustFrac: 1 });
    C.startFault(k);
    if (!C.S.fault) return false;
    for (const a of [7, -1, 'x', null, 'length', 0, 3]) if (C.S.fault) C.repair(a);
    for (let i = 0; i < 60 && C.S.fault; i++) { C.bench(); C.repair(right(C.S.fault)); }
    if (C.S.fault || C.S.fixed !== 1 || !C.S.engOK.every(Boolean) || !C.S.sys.comms) return false;
  }
  return true;
});
test('the backup system steps in, and time runs normally during a fault', () => {
  launch('SL84', 'ORBIT');
  if (!inOrbit()) return false;
  C.startFault('COMPUTER');
  if (!C.S.fault || C.autoWarp() > 1) return false;
  for (let i = 0; i < 76 * 30; i++) C.trouble(FRAME);
  return !C.S.fault && C.S.fixed === 0;
});
test('no surprises unless they are switched on, and none on the pad or while landing', () => {
  launch('SL84', 'ORBIT');
  if (!fly(S => { C.trouble(FRAME); return S.fault || S.ap.stage === 'ORBIT'; }, 900) || C.S.fault) return false;
  C.reset('SL84', 'MOONPRAC'); left = 0; C.apToggle(); C.setSurprises(true); C.S.nextFault = 0;
  return fly(S => { C.trouble(FRAME); return S.fault || S.done; }, 900) && !C.S.fault;
});
test('a drill works on the pad and stops for the countdown', () => {
  C.reset('ST33', 'ORBIT'); left = 0;
  if (C.drill() || !C.S.fault || !says(C.drill())) return false;
  C.trouble(1);
  if (!C.S.fault) return false;
  C.S.cd = 10; C.trouble(1);
  return !C.S.fault && says(C.drill());
});

/* skipping the cruise must land just as safely, and save most of the wait */
const skipped = body => {
  let t = 0, cruise = 0;
  const ok = fly(S => {
    if (S.launched) t += FRAME;
    if (C.cruising()) { cruise += FRAME; if (!S.quick && S.ap.on) C.skipCruise(); }
    return S.done === 'LANDED' && S.body === body;
  }, 2500);
  if (verbose) console.log('      play minutes', (t / 60).toFixed(1), 'cruise seconds', cruise.toFixed(0));
  return ok && cruise < 45 && !C.S.quick;
};
const skipHome = () => { C.apMode('HOME'); if (!C.S.ap.on) C.apToggle(); return skipped('EARTH'); };
for (const a of [0, 1, 2, 3, 4, 5]) test(`SL84 skips to the Moon and home, Moon at ${a}`, () => { launch('SL84', 'MOON', a); return skipped('MOON') && skipHome(); });
for (const a of [1, 4]) test(`XM90 skips to Mars and home, Moon at ${a}`, () => { launch('XM90', 'MARS', a); return skipped('MARS') && skipHome(); });
test('XM90 skips Moon to Mars', () => { launch('XM90', 'TOUR'); return skipped('MOON') && engage('MARS') && skipped('MARS'); });
test('skip stops when the autopilot is switched off', () => {
  launch('XM90', 'MARS');
  if (!fly(S => S.body === 'SUN', 900) || C.skipCruise()) return false;
  C.advance(1); C.apOff(); C.advance(1);
  return !C.S.quick && typeof C.skipCruise() === 'string' && !C.apToggle() && land('MARS');
});
test('refuses: skipping on the pad and in orbit', () => { launch('SL84', 'ORBIT'); return typeof C.skipCruise() === 'string' && inOrbit() && typeof C.skipCruise() === 'string'; });

/* refusals */
test('refuses: shuttle to moon or mars', () => { C.reset('ER47', 'ORBIT'); return says(C.apMode('MOON')) && says(C.apMode('MARS')); });
test('refuses: SL84 straight to mars', () => { C.reset('SL84', 'ORBIT'); return says(C.apMode('MARS')); });
test('refuses: small rockets to moon or mars', () => ['SL47', 'SH12'].every(s => { C.reset(s, 'ORBIT'); return says(C.apMode('MOON')) && says(C.apMode('MARS')); }));
test('refuses: other ships to the station', () => ['SL84', 'XM90', 'SH12'].every(s => { C.reset(s, 'ORBIT'); return says(C.apMode('DOCK')); }));
test('refuses: steel ship to moon or mars, and parachutes', () => {
  C.reset('ST33', 'FLOPPRAC');
  return says(C.apMode('MOON')) && says(C.apMode('MARS')) && says(C.deployChute());
});
test('refuses: engines, staging and bay doors while docked', () => {
  C.reset('ER47', 'DOCKPRAC'); left = 0; C.apToggle();
  return docked() && says(C.setEngine(true)) && says(C.stageSep()) && says(C.toggleBay()) && says(C.apMode('DOCK'));
});
test('refuses: shuttle docking with closed doors', () => {
  C.reset('ER47', 'DOCKPRAC'); C.toggleBay(); C.S.joy = { x: 0.1, y: 1, active: true };
  for (let i = 0; i < 1500; i++) C.advance(0.04);
  C.S.joy = { x: 0, y: 0, active: false };
  return !C.S.docked && C.S.done === null;
});
test('refuses: flying away while driving the rover', () => {
  C.reset('SL84', 'ROVERMOON');
  return says(C.apMode('HOME')) && says(C.setEngine(true)) && says(C.stageSep()) && says(C.goMars()) && says(C.grabRock());
});
test('refuses: rover while flying', () => { C.reset('SL84', 'MOONPRAC'); return says(C.toggleRover()); });
test('refuses: launch before the checklist is done', () => { C.reset('SL84', 'ORBIT'); return says(C.startCountdown()); });
test('refuses: parachute on the moon', () => { C.reset('SL84', 'MOONPRAC'); return says(C.deployChute()); });
test('refuses: U-turn halfway to mars', () => { launch('XM90', 'MARS'); return fly(S => S.body === 'SUN', 2500) && says(C.apMode('HOME')); });

/* ---------- run ---------- */
let bad = 0, n = 0, seen = 0;
for (const [name, fn] of tests) {
  if (only && !name.toLowerCase().includes(only.toLowerCase())) continue;
  if (seen++ % slots !== slot - 1) continue;
  n++; let ok = false, err = '';
  try { ok = fn() === true; } catch (e) { err = ' ' + e.stack; }
  if (!ok) bad++;
  const S = C.S;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok ? '' : `   [${S.body} ${(S.alt / 1000).toFixed(1)} km, stage ${S.stage}, "${S.ap.sub}", ${S.done}]${err}`}`);
}
console.log(`\n${n - bad} of ${n} flights passed`);
process.exit(bad || !n ? 1 : 0);

/* ===================== FLIGHT SIMULATION =====================
   No page access here, so the tests can run it in Node.
   S is the whole game state, V is the current ship. Commands return null when they work, or the message to show when refused. */
const Core = (() => {
  'use strict';
  const data = typeof require === 'undefined' ? Ships : require('./ships.js');
  const Drive = typeof require === 'undefined' ? Rover : require('./rover.js');
  const Trouble = typeof require === 'undefined' ? Faults : require('./faults.js');
  const { G0, BODY, PL, DAY, DM, WM, SOI, VEH, STATION, DOCK, SAT, SHIP_A, RETRO_F, RETRO_ISP, CHUTE_MAXG, RCS_A, SYS } = data;
  const DT = 0.02, D2R = Math.PI / 180, R2D = 180 / Math.PI, TAU = Math.PI * 2;
  const hooks = {
    log() {},
    sound() {},
    toast() {}
  };
  const speed = () => Math.hypot(S.vx, S.vy);
  const retroDeg = () => Math.atan2(-S.vy, -S.vx) * R2D; // pointing backwards along the flight path

  function cutEngine() {
    S.engine = false;
    S.throttle = 0;
  }

  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const wrap = a => ((a + 180) % 360 + 360) % 360 - 180;
  const mod = a => ((a % TAU) + TAU) % TAU;
  let S, V = VEH.SL84;

  function fresh() {
    return {
      veh: V.id, mission: 'ORBIT', body: 'EARTH', time: 0, moon0: Math.random() * TAU,
      sun0: Math.random() * TAU, noMoon: false, helio: [], hpred: null, wait: null, base: null, worlds: [],
      met: null, cd: null, cdHold: false, stage: 0, fuel: V.stages.map(s => s.fuel),
      boost: { on: !!V.boost, fuel: V.boost ? V.boost.fuel : 0, lit: false }, tower: V.tower > 0,
      sat: V.cargo != null, padAbort: false, quick: false, docked: false, visited: false, prox: null, sta0: Math.random() * TAU, bumpT: 0,
      catchT: 0, rover: null, trips: {}, roverDone: null,
      alt: 0, phi: 0, vx: 0, vy: 0, pitch: 90, roll: 0, throttle: 0, engine: false,
      temps: V.stages[0].labels.map(() => 15), engOK: V.stages[0].labels.map(() => true),
      sys: Object.fromEntries(SYS.map(s => [s[0], false])), preheat: false, cover: false, armed: false,
      ap: {
        on: false, mode: 'ASCENT', alt: 200, spd: 800, sub: 'STANDBY', stage: '', i: 0, eta: 0, dir: 1,
        tBurn: 0
      },
      apPitch: null, apRoll: null, att: 'MAN', airbrake: false, retro: false, retroOn: false, ebrake: 0,
      chute: 'STOWED', gear: false,
      warp: 1, autoW: true, trail: [], trailT: 0, far: [], pred: null, launched: false, done: null,
      rollout: false, abort: false, g: 1, q: 0, hull: 15, cabin: 101.3, fault: null, surprises: false, nextFault: 30, lastFault: '', fixed: 0,
      maxQ: 0, maxG: 0, maxAlt: 0, maxV: 0, thrustFrac: 0, boostFrac: 0, mass: 0, apo: 0, peri: -6371000,
      orb: null, joy: { x: 0, y: 0, active: false },
      sepT: 0, les: 0, rcs: null, seps: 0, bay: false, arm: false, satOut: false, flag: false, flags2: {},
      rocks: 0, runway: null, moonVisited: false,
      apDiscT: 0, flags: {}, events: []
    };
  }

  const B = () => BODY[S.body];
  const stg = () => V.stages[S.stage];
  const last = () => V.stages.length - 1;
  const isShuttle = () => V.id === 'ER47';
  const capsule = () => S.stage === last() && !isShuttle() && !V.flop;
  const marsShip = () => V.reuse && S.stage === 3;
  const orbiter = () => isShuttle() && S.stage === 1;
  const steelShip = () => !!V.flop && S.stage === 1; // the ST-33 without its booster
  const cargoStage = () => V.cargo != null && S.stage === V.cargo;
  function log(m, c) { hooks.log(m, c || ''); }
  function sound(n, a) { hooks.sound(n, a); }
  function toast(m, c) { hooks.toast(m, c); }
  function once(k, fn) {
    if (!S.flags[k]) {
      S.flags[k] = 1;
      fn();
    }
  }

  function massNow() {
    let m = 0;
    for (let i = S.stage; i < V.stages.length; i++) m += V.stages[i].dry + S.fuel[i];
    if (S.boost.on) m += V.boost.dry + S.boost.fuel;
    if (S.tower) m += V.tower;
    if (S.sat) m += SAT;
    return m;
  }

  function preheatReady() { return S.stage > 0 || S.temps.every((t, i) => !S.engOK[i] || t >= 600); }

  function checklist() {
    return [
      ['AVIONICS', S.sys.avionics], ['FUEL PUMPS', S.sys.fuel], ['HYDRAULICS', S.sys.hyd],
      ['COOLANT', S.sys.cool], ['PREHEAT', preheatReady()], ['MASTER ARM', S.armed]
    ];
  }

  function firstNoGo() {
    const c = checklist().find(x => !x[1]);
    return c ? c[0] : null;
  }

  /* the engine that failed, as a number, or -1 */
  const broken = () => S.fault && S.fault.k === 'ENGINE' ? S.fault.i : -1;
  const engines = () => +(/×(\d+)/.exec(stg().eng) || [0, 1])[1];

  /* how much of the thrust is left. Big rockets show many engines on one gauge, and only one of those fails */
  function working() {
    const b = broken(), ok = S.engOK.filter((e, i) => e || i === b).length / S.engOK.length;
    return Math.max(0, ok - (b >= 0 ? 1 / engines() : 0));
  }

  function canIgnite() {
    if (!stg().thrust) return 'The capsule has no main engine — it comes home on parachutes!';
    if (!S.sys.fuel) return 'Turn on the FUEL PUMPS first!';
    if (!S.sys.avionics) return 'Turn on AVIONICS first!';
    if (S.fuel[S.stage] <= 0) return 'This stage is out of propellant!';
    if (!S.engOK.some(Boolean)) return 'Engines are cooling down — wait a moment!';
    if (S.stage === 0 && Math.max(...S.temps.filter((t, i) => S.engOK[i])) < 450) {
      return 'Engines are too cold — PREHEAT them!';
    }
    return null;
  }

  function deltaV() {
    let m = massNow(), dv = 0;
    if (S.boost.on) {
      const f = S.boost.fuel;
      dv += V.boost.isp * G0 * Math.log(m / (m - f));
      m -= f + V.boost.dry;
    }
    if (S.tower) m -= V.tower;
    for (let i = S.stage; i < V.stages.length; i++) {
      const s = V.stages[i];
      if (!s.thrust) break;
      dv += s.isp * G0 * Math.log(m / (m - S.fuel[i]));
      m -= S.fuel[i] + s.dry;
    }
    return dv;
  }

  /* ---------- commands (return a message string if refused) ---------- */
  function toggleSys(k) {
    if (!SYS.some(s => s[0] === k)) return;
    S.sys[k] = !S.sys[k];
    const n = SYS.find(s => s[0] === k)[1];
    log(`${n} ${S.sys[k] ? 'ONLINE' : 'OFFLINE'}`, S.sys[k] ? 'ok' : 'warn');
    if (k === 'avionics' && !S.sys[k]) apOff('AVIONICS OFFLINE');
    if (!S.sys[k] && S.preheat && (k === 'fuel' || k === 'avionics')) {
      S.preheat = false;
      log('PREHEAT STOPPED', 'warn');
    }
    if (k === 'comms' && S.sys[k]) log(`EZ CONTROL: "${V.short}, we read you five by five."`, 'info');
  }

  function powerAll(quiet) {
    ['avionics', 'fuel', 'hyd', 'cool', 'comms', 'o2', 'lights'].forEach(k => S.sys[k] = true);
    if (!quiet) log('POWER-UP SEQUENCE COMPLETE — ALL BUSES NOMINAL', 'ok');
  }

  function togglePreheat() {
    if (S.stage > 0) return 'These engines need no preheat!';
    if (!S.preheat && (!S.sys.fuel || !S.sys.avionics)) return 'Preheat needs FUEL PUMPS and AVIONICS on!';
    S.preheat = !S.preheat;
    log(S.preheat ? 'TURBOPUMP CHILL-DOWN & PREHEAT STARTED' : 'PREHEAT OFF', S.preheat ? 'info' : '');
    return null;
  }

  function setCover(o) {
    S.cover = o;
    if (!o && S.armed && !S.launched) {
      S.armed = false;
      log('MASTER ARM — SAFE', 'warn');
    }
  }

  function toggleArm() {
    S.armed = !S.armed;
    log(S.armed ? 'MASTER ARM — ARMED' : 'MASTER ARM — SAFE', S.armed ? 'warn' : '');
  }

  function startCountdown() {
    if (S.launched) return 'Already flying!';
    if (S.cd !== null) return 'Countdown is already running!';
    const n = firstNoGo();
    if (n) return `Not ready: ${n} is NO-GO`;
    S.cd = 10;
    S.cdHold = false;
    log('LAUNCH DIRECTOR: "All stations GO. Starting terminal count."', 'ok');
    return null;
  }

  function toggleCdHold() {
    if (S.cd === null) return 'No countdown running.';
    S.cdHold = !S.cdHold;
    if (!S.cdHold) {
      const n = firstNoGo();
      if (n) {
        S.cdHold = true;
        return `Can't resume: ${n} is NO-GO`;
      }
    }
    if (S.cdHold) S.engine = false;
    log(S.cdHold ? 'HOLD HOLD HOLD — COUNTDOWN HOLDING' : 'COUNTDOWN RESUMED', S.cdHold ? 'warn' : 'ok');
    return null;
  }

  /* ---------- separations ---------- */
  function nextSep() {
    if (S.boost.on) return { k: 'BOOST', n: V.boost.name };
    if (S.stage === 0) return { k: 'STG', n: V.stages[0].name };
    if (S.tower) return { k: 'TOWER', n: 'ESCAPE TOWER' };
    if (S.stage < last()) return { k: 'STG', n: stg().name };
    return null;
  }

  function sepsLeft() { return (S.boost.on ? 1 : 0) + (S.tower ? 1 : 0) + last() - S.stage; }

  function stageSep() {
    const n = nextSep();
    if (!n) return 'Nothing left to separate!';
    if (!S.launched) return 'Can\'t separate on the launch pad!';
    if (S.rover) return 'Park the rover first! Tap PARK ROVER.';
    if (S.docked) return 'Undock from the station first!';
    if (S.done && S.body === 'EARTH') return 'Already home!';
    if (marsShip() && S.body !== 'EARTH') {
      return S.body === 'SUN' || !S.done
        ? 'Keep the Mars ship — the capsule can\'t get home without it!'
        : 'You need the whole Mars ship to fly home!';
    }
    if (S.rollout) return 'Not on the runway!';
    if (n.k === 'BOOST' && V.boost.solid && S.boost.fuel > 0) {
      return 'Solid boosters can\'t be dropped while they\'re burning!';
    }
    if (n.k === 'STG' && V.cargo === S.stage) { // the payload bay goes with the cargo module
      S.bay = S.arm = false;
      if (S.sat) log('THE SATELLITE STAYS IN THE CARGO MODULE', 'warn');
      S.sat = false;
    }
    S.seps++;
    S.events.push({ t: 'sep', k: n.k, stage: S.stage, alt: S.alt });
    sound('sep');
    if (n.k === 'BOOST') {
      S.boost.on = false;
      S.boost.lit = false;
      log(`${n.n} SEPARATION`, 'ok');
      return null;
    }
    if (n.k === 'TOWER') {
      S.tower = false;
      log('ESCAPE TOWER JETTISONED', 'ok');
      return null;
    }
    S.stage++;
    const L = stg().labels;
    S.temps = L.map(() => 300);
    S.engOK = L.map(() => true);
    S.preheat = false;
    S.sepT = 1.5;
    if (!stg().thrust) S.engine = false;
    if (steelShip()) boosterHome();
    log(`${n.n} SEPARATION CONFIRMED`, 'ok');
    if (S.done && S.body === 'MOON') log('DESCENT STAGE STAYS ON THE MOON AS THE LAUNCH PAD', 'info');
    return null;
  }

  /* the ST-33 booster turns around by itself and the launch tower catches it */
  function boosterHome() {
    if (S.fuel[0] > 0.03 * V.stages[0].fuel) {
      S.catchT = S.time + 330;
      log('THE BOOSTER TURNS AROUND AND FLIES BACK TO THE TOWER', 'info');
    } else {
      log('THE BOOSTER HAS NO FUEL LEFT TO FLY HOME — IT DROPS INTO THE SEA', 'warn');
    }
  }

  function dropToCapsule() {
    while (nextSep()) {
      if (stageSep()) break;
    }
  }

  function abort() {
    if (!S.launched) {
      if (S.cd === null) return padAbort();
      S.cd = null;
      S.cdHold = false;
      S.armed = false;
      S.cover = false;
      S.engine = false;
      log('LAUNCH SCRUBBED — VEHICLE SAFED', 'warn');
      toast(isShuttle() || V.flop ? 'Countdown stopped! Hold ABORT again to evacuate the crew' : 'Countdown stopped! Hold ABORT again to fire the escape system', '');
      return null;
    }
    if (S.done || S.rollout) return 'Already on the ground.';
    sound('alarm');
    if (S.body === 'SUN') {
      S.ap.on = true;
      return 'No U-turns in space! The safest way home is to keep going. Autopilot is flying.';
    }
    if (S.body === 'MARS' && S.vy < 0 && (S.orb.eps >= 0 || S.alt < 125000)) {
      return 'Too late to turn back — the only way out is to land!';
    }
    if (S.body !== 'EARTH' || S.alt > 140000) {
      log('ABORT! — AUTOPILOT IS BRINGING YOU HOME', 'bad');
      if (!V.reuse && S.body === 'MOON' && S.stage < 4 && S.alt < 60000) dropTo(4);
      S.ap.mode = 'HOME';
      S.ap.stage = '';
      S.ap.on = true;
      return null;
    }
    apOff();
    S.abort = true;
    if (!(isShuttle() && S.boost.on && S.boost.fuel > 0)) cutEngine();
    if (isShuttle()) {
      log(
        S.boost.on && S.boost.fuel > 0
          ? 'ABORT ARMED — RIDING OUT THE SOLID BOOSTERS FIRST'
          : 'ABORT! — GLIDING TO AN EMERGENCY RUNWAY', 'bad'
      );
      return null;
    }
    if (V.flop) {
      log(S.stage === 0 ? 'ABORT! — THE SHIP BREAKS AWAY FROM THE BOOSTER' : 'ABORT! — COMING STRAIGHT BACK', 'bad');
      dropTo(1);
      return null;
    }
    if (S.tower || V.pusher && S.stage < Math.min(3, last())) {
      escape();
    } else {
      log('ABORT! ABORT! ABORT! — CAPSULE SEPARATING', 'bad');
      dropToCapsule();
    }
    return null;
  }

  /* the escape tower (or the capsule's own thrusters) pulls the crew away */
  function escape() {
    log(S.tower ? 'ABORT! ABORT! — ESCAPE TOWER FIRING!' : 'ABORT! ABORT! — ESCAPE THRUSTERS FIRING!', 'bad');
    S.tower = false;
    S.events.push({ t: 'les' });
    dropToCapsule();
    S.les = 3;
    sound('ignite');
  }

  /* abort while still on the pad: the capsule flies up from the top of the rocket and lands under parachutes */
  function padAbort() {
    S.preheat = S.armed = S.cover = false;
    cutEngine();
    sound('alarm');
    if (V.flop) {
      S.events.push({ t: 'basket' });
      log('PAD EVACUATION — THIS SHIP HAS NO ESCAPE ROCKET', 'bad');
      log('THE CREW RIDES THE ESCAPE BASKETS TO A BUNKER. CREW SAFE!', 'ok');
      toast('This ship has no escape tower. The crew slides down a wire to safety!', 'good');
      return null;
    }
    if (isShuttle()) { // the real Shuttle had no escape rocket on the pad, only baskets on a wire
      S.events.push({ t: 'basket' });
      log('PAD EVACUATION — CREW INTO THE ESCAPE BASKETS!', 'bad');
      log('THE BASKETS SLIDE DOWN A WIRE TO A BUNKER. CREW SAFE!', 'ok');
      toast('The Shuttle has no escape tower. The crew slides down a wire to safety!', 'good');
      return null;
    }
    apOff();
    S.padAbort = true;
    S.launched = true;
    S.met = 0;
    S.abort = true;
    S.alt = 95; // the capsule starts at the top of the rocket
    S.events.push({ t: 'padabort' });
    escape();
    toast('🚀 PAD ABORT! Hold on tight!', 'good');
    return null;
  }

  function dropTo(i) {
    while (S.stage < i && !stageSep()) {}
  }

  function setEngine(on) {
    if (S.rover) return 'You\'re in the rover! Steer with the joystick.';
    if (S.docked && on) return 'Not while docked — the exhaust would hit the station! UNDOCK first.';
    if (!S.launched || S.done === 'LOST') {
      if (on) return 'Use HOLD TO LAUNCH to start the engines.';
    }
    if (on) {
      const r = canIgnite();
      if (r) return r;
      S.engine = true;
      S.abort = false;
      if (S.throttle < 0.05) S.throttle = 0.5;
      log(`${stg().eng} IGNITION`, 'ok');
      sound('ignite');
    } else {
      if (S.engine) {
        log(
          S.boost.on && V.boost.solid && S.boost.fuel > 0
            ? 'MAIN ENGINES OFF — BUT SOLID BOOSTERS CAN\'T BE SHUT DOWN!'
            : 'ENGINE CUTOFF', 'info'
        );
      }
      S.engine = false;
    }
    return null;
  }

  function setThrottle(t) {
    S.throttle = clamp(t, 0, 1);
    if (S.rover) roverManual();
  }

  function apOff(reason) {
    if (S.ap.on) {
      if (S.ap.stage === 'XBURN') S.ap.cut = S.time;
      S.ap.on = false;
      S.apPitch = null;
      S.apRoll = null;
      S.rcs = null;
      S.apDiscT = 4;
      log('AUTOPILOT DISENGAGED' + (reason ? ' — ' + reason : ''), 'warn');
      sound('apdisc');
    }
  }

  function apToggle() {
    if (S.rover) {
      const r = S.rover;
      r.auto = !r.auto;
      r.home = false;
      S.throttle = 0;
      log(r.auto ? 'ROVER SELF-DRIVING ON' : 'ROVER SELF-DRIVING OFF', r.auto ? 'ok' : 'warn');
      sound(r.auto ? 'apon' : 'apdisc');
      return null;
    }
    if (S.ap.on) {
      apOff();
      return null;
    }
    if (!S.sys.avionics) return 'Autopilot needs AVIONICS on!';
    if (S.done === 'LOST') return 'Vehicle lost.';
    if (S.rollout || S.done && S.body === 'EARTH') return 'You\'re home! Start a NEW MISSION to fly again.';
    if (S.done && S.body === 'MOON' && S.ap.mode === 'MARS' && !V.reuse) board();
    if (S.done && S.body !== 'EARTH' && S.ap.mode !== 'HOME' && !(S.ap.mode === 'MARS' && S.body === 'MOON')) {
      return S.body === 'MARS'
        ? 'You\'re already on Mars! Choose COME HOME to fly back.'
        : 'You\'re on the Moon! Choose COME HOME or GO TO MARS.';
    }
    if (S.docked && S.ap.mode !== 'HOME') return 'You\'re docked! Choose COME HOME, or tap UNDOCK.';
    S.ap.on = true;
    S.abort = false;
    S.ap.stage = '';
    S.ap.i = 0;
    if (S.ap.cut != null && S.ap.mode === 'MARS' && S.body === 'EARTH' && S.orb.eps < 0 && S.peri > 100000) {
      S.ap.stage = 'XWAIT';
      S.ap.tBurn = S.time + (S.time - S.ap.cut < 180 ? 0 : toPeri() - 40);
    }
    S.ap.cut = null;
    log(`AUTOPILOT ENGAGED — ${modeName(S.ap.mode)}`, 'ok');
    sound('apon');
    return null;
  }

  function modeName(m) {
    return {
      ASCENT: V.hop ? 'HOP TO SPACE' : 'FLY TO ORBIT', MOON: 'MOON LANDING', MARS: 'GO TO MARS', HOME: 'COME HOME',
      DOCK: 'GO TO THE STATION', ALT: 'ALTITUDE HOLD', SPD: 'SPEED HOLD'
    }[m];
  }

  function apMode(m) {
    if (S.rover) return 'Park the rover first! Tap PARK ROVER.';
    if (isShuttle() && m === 'MOON') {
      return 'A Space Shuttle can\'t reach the Moon — it only carries about 300 m/s of fuel in orbit, and the Moon needs over 3,000! Fly the SL-84.';
    }
    if (isShuttle() && m === 'ALT') return 'A Space Shuttle can\'t hover!';
    if (m === 'DOCK') {
      const no = dockRefusal();
      if (no) return no;
    }
    if (V.flop && (m === 'MOON' || m === 'MARS')) {
      return 'This ship could go that far, but reaching orbit empties its tanks. It needs about 10 tanker flights to fill up in space first!';
    }
    if (V.hop && (m === 'MOON' || m === 'MARS')) {
      return 'This little rocket goes about 3,600 km/h. Reaching orbit takes 28,000! Pick a bigger rocket.';
    }
    if (V.near && m === 'MOON') return 'This rocket is built to carry satellites to Earth orbit. Fly the SL-84 to the Moon!';
    if (V.near && m === 'MARS' && !isShuttle()) return 'This rocket stays near Earth. Fly the XM-90 to Mars!';
    if (m === 'MOON' && S.stage > 3) return 'The Moon lander is already gone!';
    if (m === 'MOON' && (S.body === 'MARS' || S.body === 'SUN')) {
      return 'We\'re a long way past the Moon! Finish the Mars trip first.';
    }
    if (m === 'MARS' && isShuttle()) {
      return 'A Space Shuttle can\'t leave Earth orbit! Fly the XM-90 to Mars.';
    }
    if (m === 'MARS' && !V.reuse && !onMoon()) {
      return 'The SL-84 can\'t reach Mars by itself. Land on the Moon, then board the Mars ship at the Moon base!';
    }
    if (m === 'MARS' && V.reuse && S.stage > 3) return 'The Mars ship is already gone!';
    if (m === 'MARS' && S.done && S.body === 'MARS') return 'You\'re already on Mars!';
    if ((m === 'HOME' || m === 'ASCENT') && S.body === 'SUN' && S.ap.to !== 'EARTH') {
      return 'No U-turns in space! Turning around would take far more fuel than we have. Land on Mars, refuel, then come home.';
    }
    if (m === 'MARS' && S.body === 'SUN' && S.ap.to === 'EARTH') return 'We\'re already on the way home!';
    if (m === 'ASCENT' && (S.body === 'MARS' || S.body === 'SUN')) m = 'HOME';
    if (S.wait && m !== S.ap.mode) S.wait = null;
    S.ap.mode = m;
    S.ap.stage = '';
    S.ap.i = 0;
    S.rcs = null;
    log(`AP MODE: ${modeName(m)}`, 'info');
    return null;
  }

  function manualOverride() {
    if (S.ap.on) apOff('MANUAL OVERRIDE');
    if (S.rover) roverManual();
    S.att = 'MAN';
  }

  /* ---------- hand controls: everything the page may change in the flight goes through a command ---------- */
  function manualThrottle(t) {
    if (S.ap.on) apOff('MANUAL THROTTLE');
    setThrottle(t);
  }

  function joystick(x, y, active) {
    S.joy = { x: active ? clamp(x, -1, 1) : 0, y: active ? clamp(y, -1, 1) : 0, active: !!active };
  }

  function setAtt(a) {
    const names = { MAN: 'MANUAL', VERT: 'STRAIGHT UP', PRO: 'PROGRADE', RETRO: 'RETROGRADE', HRZN: 'HORIZON' };
    if (a === 'LEVEL') {
      S.roll = 0;
      log('ROLL LEVELED', 'info');
      return null;
    }
    if (!names[a]) return null;
    if (S.ap.on) apOff('SAS MODE CHANGE');
    if (!S.sys.hyd) return 'Attitude hold needs HYDRAULICS';
    S.att = a;
    log(`SAS: ${names[a]}`, 'info');
    return null;
  }

  function setRetro(on) { S.retro = !!on; }

  /* time speed: 0 = AUTO */
  function setWarp(w) {
    if (!w) {
      S.autoW = true;
      return null;
    }
    if (w > 5 && S.launched && !S.done && S.body === 'EARTH' && S.alt < 70000) {
      return 'Fast-forward above 5× only works in space (70 km+)';
    }
    S.autoW = false;
    S.warp = clamp(w, 1, 1000);
    return null;
  }

  /* autopilot targets: 'alt' in km, 'spd' in m/s */
  function adjust(what, d) {
    if (what === 'alt') S.ap.alt = clamp(S.ap.alt + d, 1, 2000);
    if (what === 'spd') S.ap.spd = clamp(S.ap.spd + d, 0, 9000);
  }

  /* co-op: show the captain's flight. The state object stays the same one, so the page can keep hold of it */
  function load(veh, values, gone = []) {
    V = VEH[veh] || V;
    gone.forEach(k => delete S[k]);
    Object.assign(S, values);
  }

  function deployChute() {
    if (S.chute === 'OPEN') {
      S.chute = 'CUT';
      log('PARACHUTE RELEASED', 'info');
      return null;
    }
    if (S.chute === 'CUT') return 'Parachute already used!';
    if (!S.launched) return 'No parachute on the launch pad!';
    if (S.body === 'MOON' || S.body === 'SUN') return 'There\'s no air here — parachutes don\'t work!';
    if (S.body === 'MARS') {
      return 'Mars air is about 60 times thinner than Earth\'s — this ship is far too heavy for a parachute. Land on the engines!';
    }
    if (isShuttle()) {
      if (!S.rollout) return 'The Shuttle\'s drag chute is for the runway — use it after touchdown!';
      S.chute = 'OPEN';
      log('DRAG CHUTE DEPLOYED', 'ok');
      sound('chute');
      return null;
    }
    if (V.flop) return 'This ship is too heavy for parachutes — it flips upright and lands on its engines!';
    const v = speed();
    if (S.alt > 15000) return 'Too high for parachute! Wait until below 15 km.';
    if (v > 450) return 'Too fast! Slow below 450 m/s first.';
    S.chute = 'OPEN';
    log('DROGUE CHUTES OUT!', 'ok');
    sound('chute');
    return null;
  }

  function hasLegs() { return isShuttle() || S.stage <= V.legs; }

  function toggleGear() {
    if (V.legs === -1) return 'This ship lands on parachutes, so it has no legs!';
    if (!hasLegs()) return 'The landing legs were on the lander — they\'re gone now!';
    if (S.rover) return 'Park the rover before you touch the ship\'s legs!';
    S.gear = !S.gear;
    log(
      isShuttle()
        ? (S.gear ? 'LANDING GEAR DOWN & LOCKED' : 'LANDING GEAR UP')
        : (S.gear ? 'LANDING LEGS DOWN & LOCKED' : 'LANDING LEGS STOWED'), 'info'
    );
    sound('gear');
    return null;
  }

  function toggleAirbrake() {
    S.airbrake = !S.airbrake;
    const n = isShuttle() ? 'SPEED BRAKE' : 'GRID FINS';
    log(
      `${n} ${S.airbrake ? 'OPEN' : 'CLOSED'}` +
        (S.body === 'MOON' || S.body === 'SUN' ? ' (no air here, so it does nothing!)' : ''), 'info'
    );
    sound('gear');
  }

  function eBrake() {
    if (S.rover) {
      roverManual();
      S.throttle = 0;
      S.ebrake = 2;
      log('ROVER EMERGENCY STOP', 'warn');
      sound('alarm');
      return;
    }
    apOff('EMERGENCY BRAKE');
    cutEngine();
    S.airbrake = true;
    S.ebrake = 6;
    log('EMERGENCY BRAKE — ENGINE CUT, BRAKES OUT, RETROS FIRING', 'bad');
    sound('alarm');
  }

  /* ---------- payload bay & moonwalk ---------- */
  const inSpace = () => S.launched && !S.done && S.body === 'EARTH' && S.alt > 100000;

  function toggleBay() {
    if (V.cargo == null) return 'This ship has no payload bay!';
    if (S.stage > V.cargo) return 'The cargo module is already gone!';
    if (!cargoStage()) {
      return !S.launched
        ? 'Only open the bay doors in space!'
        : isShuttle() ? 'Drop the fuel tank first!'
        : 'Drop the rocket stages first!';
    }
    if (!inSpace()) return 'Only open the bay doors in space!';
    if (S.docked) return 'The station is attached — keep the doors as they are!';
    S.bay = !S.bay;
    if (!S.bay) S.arm = false;
    log(S.bay ? 'PAYLOAD BAY DOORS OPEN — RADIATORS COOLING' : 'PAYLOAD BAY DOORS CLOSED & LATCHED', 'ok');
    sound('gear');
    return null;
  }

  function toggleArmBot() {
    if (!S.bay) return 'Open the BAY DOORS first!';
    S.arm = !S.arm;
    log(S.arm ? 'CANADARM EXTENDED' : 'CANADARM STOWED', 'info');
    sound('gear');
    return null;
  }

  function deploySat() {
    if (!S.sat && !S.satOut) return 'No satellite on this flight — the bay is full of food and water for the station!';
    if (!S.sat) return 'The satellite is already flying free!';
    if (S.docked) return 'Undock first, so the satellite can\'t bump the station!';
    if (!S.bay) return 'Open the BAY DOORS first!';
    if (!S.arm) return 'Use the CANADARM to lift it out!';
    if (S.peri < 100000) return 'Get into a full orbit first!';
    S.sat = false;
    S.satOut = true;
    S.events.push({ t: 'sat' });
    log('SATELLITE RELEASED — EZ-SAT 1 IS IN ORBIT!', 'ok');
    toast('🛰️ SATELLITE DEPLOYED!', 'good');
    sound('success');
    return null;
  }

  const onMoon = () => S.body === 'MOON' && S.done === 'LANDED';
  const onMars = () => S.body === 'MARS' && S.done === 'LANDED';
  const onWorld = () => onMoon() || onMars();

  /* ---------- faults and repairs ----------
     Everything here runs on real seconds, not on fast-forwarded time. A fault can never lose the flight: it only comes
     in a quiet part of it, and a backup system steps in when nobody repairs it. */
  const BACKUP = 75; // seconds until the backup system takes over

  /* a part of the flight in which something may break */
  function quiet() {
    if (!S.launched || S.done || S.abort || S.rollout || S.rover || S.quick || S.wait || S.les > 0 || S.sepT > 0) return false;
    if (S.docked || S.body === 'SUN') return true;
    if (nearStation() || S.prox) return false;
    if (S.body === 'EARTH') return S.vy > 0 && S.alt > 5000 && S.ap.mode !== 'HOME' || S.peri > 120000 || S.alt > 2e6;
    return S.alt > 1e6 || S.peri > (S.body === 'MARS' ? 130000 : 9000);
  }

  function possible() {
    const pad = !S.launched, on = S.engine && S.thrustFrac > 0, list = ['COMPUTER', 'POWER', 'DISH', 'FILTER', 'BATTERY'];
    if (!pad) list.push('AIR');
    if (!pad && S.alt > 150000) list.push('SOLAR');
    if (on && engines() > 2) list.push('ENGINE', 'ENGINE', 'ENGINE');
    if (on) list.push('PUMP', 'LEAK');
    return list.filter(k => k !== 'POWER' || SAFE_OFF.some(n => S.sys[n]));
  }

  const SAFE_OFF = ['comms', 'o2', 'lights']; // breakers that may trip without hurting the flight

  function startFault(k) {
    const list = possible();
    k = k || Trouble.pick(list.filter(q => q !== S.lastFault), Math.random);
    if (!list.includes(k)) return;
    const extra = {};
    if (k === 'ENGINE') {
      const up = S.engOK.map((e, i) => e ? i : -1).filter(i => i >= 0);
      if (!up.length) return;
      extra.i = Trouble.pick(up, Math.random);
      extra.label = stg().labels[extra.i];
    }
    if (k === 'POWER') extra.off = SAFE_OFF.filter(n => S.sys[n]);
    const f = S.fault = Trouble.make(k, Math.random, extra), J = Trouble.JOBS[k];
    f.id = S.fixed + ':' + S.time;
    f.left = BACKUP;
    f.stage = S.stage;
    S.lastFault = k;
    if (k === 'ENGINE') S.engOK[f.i] = false;
    if (k === 'POWER') f.off.forEach(n => S.sys[n] = false);
    log(`${J.calm ? 'ENGINEER, TIME TO ' : 'PROBLEM: '}${J.name}${f.label ? ' — ' + f.label : ''}`, J.calm ? 'info' : 'bad');
    toast(`${J.icon} ${J.name}${f.label ? ' — ' + f.label : ''}!`, J.calm ? '' : 'bad');
    sound(J.calm ? 'radio' : 'alarm');
  }

  /* put everything right again */
  function endFault(how) {
    const f = S.fault, J = Trouble.JOBS[f.k];
    S.fault = null;
    S.nextFault = 35 + Math.random() * 45;
    if (f.k === 'ENGINE' && f.stage === S.stage) S.engOK[f.i] = true;
    if (f.k === 'POWER') f.off.forEach(n => S.sys[n] = true);
    if (how === 'fixed') {
      S.fixed++;
      log(`${J.name} — ${J.calm ? 'DONE' : 'FIXED'} BY THE ENGINEER!`, 'ok');
      toast(`🔧 ${J.calm ? 'Good work' : 'Fixed'}, engineer!`, 'good');
      sound('success');
    } else if (how === 'backup') {
      log(`${J.name} — THE BACKUP SYSTEM TOOK OVER`, 'info');
    } else {
      log(`${J.name} — LEFT BEHIND WITH THE OLD STAGE`, 'info');
    }
  }

  /* call with the real seconds that passed while the flight is running */
  function trouble(dt) {
    const f = S.fault;
    if (f) {
      if (S.stage !== f.stage && ['ENGINE', 'LEAK', 'PUMP'].includes(f.k)) return endFault('gone');
      f.left -= dt;
      if (f.k === 'LEAK' && S.thrustFrac > 0) S.fuel[S.stage] = Math.max(0, S.fuel[S.stage] - stg().fuel * 0.00012 * dt);
      if (f.k === 'POWER' && f.off.every(n => S.sys[n])) return endFault('fixed');
      const pad = !S.launched && S.cd === null; // a drill on the launch pad
      if (f.left <= 0 || !pad && !quiet()) endFault('backup');
      return;
    }
    if (!S.surprises || !quiet()) return;
    S.nextFault -= dt;
    if (S.nextFault <= 0) startFault();
  }

  /* the engineer presses a button on the bench */
  function repair(a) {
    const f = S.fault;
    if (!f) return 'Nothing is broken. Well done!';
    if (f.k === 'POWER') {
      if (!f.off.includes(a)) return null;
      if (!S.sys[a]) toggleSys(a);
      if (f.off.every(n => S.sys[n])) endFault('fixed');
      return null;
    }
    const r = Trouble.press(f, a);
    if (r === true) endFault('fixed');
    return typeof r === 'string' ? r : null;
  }

  /* the bench asks for something to do */
  function drill() {
    if (S.fault) return 'Fix this one first!';
    if (S.launched ? !quiet() : S.cd !== null) return 'Not now! Practice when the ship is flying quietly.';
    startFault();
    return null;
  }

  function setSurprises(on) { S.surprises = !!on; }

  /* what the bench shows */
  function bench() {
    const f = S.fault;
    if (!f) return null;
    const v = Trouble.view(f);
    if (f.k === 'POWER') {
      v.cols = 3;
      v.btns = f.off.map(n => [n, SYS.find(s => s[0] === n)[1], S.sys[n] ? 'on' : 'OFF', S.sys[n] ? 'done' : 'go']);
    }
    return v;
  }

  /* ---------- bases: refuelling and changing ships ---------- */
  function board() { // SL-84 crew moves into the Mars ship parked at the Moon base
    V = VEH.XM90;
    S.veh = V.id;
    S.stage = 3;
    S.fuel = V.stages.map((s, i) => i === 3 ? s.fuel * 0.08 : i === 4 ? s.fuel : 0);
    S.temps = [15, 15, 15];
    S.engOK = [true, true, true];
    S.tower = false;
    S.gear = true;
    S.wait = null;
    S.events.push({ t: 'board' });
    log('CREW TRANSFER — WELCOME ABOARD THE XM-90 MARS SHIP!', 'ok');
    sound('success');
    toast('🚀 You\'re aboard the Mars ship!', 'good');
  }

  const FUELSRC = { MOON: 'MOON ICE', MARS: 'MARS ICE' };

  const REFUEL_S = 60; // the base made the fuel ahead of time, so pumping it in takes one minute

  /* fill the tanks, then wait until `days` from now for the planets to line up (0 = no waiting) */
  function startWait(days, why) {
    const full = S.time + REFUEL_S;
    S.wait = { t0: S.time, full, t1: Math.max(full, S.time + days * DAY), f0: S.fuel[S.stage], why };
    S.gear = true;
    log(`REFUELLING FROM ${FUELSRC[S.body]} — SUNLIGHT SPLITS WATER INTO HYDROGEN + OXYGEN`, 'info');
  }

  function waitStep(t) {
    const w = S.wait;
    t = Math.min(t, w.t1 - S.time);
    S.time += t;
    if (S.met !== null) S.met += t;
    const full = V.stages[S.stage].fuel, k = clamp((S.time - w.t0) / REFUEL_S, 0, 1);
    if (k >= 1 && !w.told && w.t1 > w.full) {
      w.told = true;
      log(`TANKS FULL — THE PLANETS LINE UP IN ${Math.ceil((w.t1 - S.time) / DAY)} DAYS`, 'ok');
    }
    S.fuel[S.stage] = Math.max(S.fuel[S.stage], w.f0 + (full - w.f0) * k);
    S.mass = massNow();
    S.ap.sub = k < 1
      ? `REFUELLING · ${Math.round(S.fuel[S.stage] / full * 100)}% · ${Math.ceil(w.full - S.time)} s LEFT`
      : `WAITING FOR THE PLANETS · ${Math.ceil((w.t1 - S.time) / DAY)} DAYS LEFT`;
    S.temps = S.temps.map(() => 15);
    S.hull = S.body === 'MARS' ? -60 : -20;
    if (S.time >= w.t1 - 0.01) {
      S.fuel[S.stage] = full;
      S.wait = null;
      S.base = S.body + S.time;
      S.ready = true;
      log('TANKS FULL — GO FOR LAUNCH!', 'ok');
      toast('⛽ Tanks full. Launching!', 'good');
      sound('success');
    }
  }

  function refuel() {
    if (!onWorld()) return 'Land at a base first!';
    if (S.rover) return 'Park the rover first! Tap PARK ROVER.';
    if (!V.reuse) return 'The SL-84\'s ascent stage can\'t be refuelled. Board the Mars ship instead!';
    if (S.wait) return 'Already refuelling!';
    if (S.fuel[3] >= V.stages[3].fuel * 0.999) return 'Tanks are already full!';
    startWait(0, 'fuel');
    return null;
  }

  function goMars() {
    const m = apMode('MARS');
    if (m) return m;
    return S.ap.on ? null : apToggle();
  }

  function plantFlag() {
    if (!onWorld()) return 'Land on the Moon or Mars first!';
    if (S.flag) return 'The flag is already flying!';
    S.flag = true;
    log(`EZ SPACE FLAG PLANTED ON ${S.body === 'MARS' ? 'MARS' : 'THE MOON'}!`, 'ok');
    toast('🚩 FLAG PLANTED!', 'good');
    sound('success');
    return null;
  }

  function grabRock() {
    if (!onWorld()) return 'Land on the Moon or Mars first!';
    if (S.rover) return roverCollect();
    if (S.rocks >= 30) return 'The sample box is full!';
    S.rocks++;
    const k = (S.body === 'MARS'
      ? ['hematite blueberries', 'jarosite', 'olivine basalt', 'clay mudstone', 'rusty regolith']
      : ['basalt', 'anorthosite', 'breccia', 'orange volcanic glass', 'regolith core'])[Math.floor(Math.random() *
      5)];
    log(`${S.body} SAMPLE ${S.rocks} COLLECTED: ${k.toUpperCase()}`, 'ok');
    return null;
  }

  /* ---------- space station ----------
     Positions are measured from the station's docking port to the ship's: x metres ahead along the orbit, y metres up. */
  const STA_R = BODY.EARTH.R + STATION.alt, STA_W = Math.sqrt(BODY.EARTH.GM / Math.pow(STA_R, 3));
  const PROX = 2000; // closer than this we fly on the small thrusters, m
  let lag = 0; // during a step the clock is this far ahead of the ship's position
  const staPhi = t => S.sta0 + STA_W * t;

  function rel() {
    const r = STA_R + S.alt - STATION.alt;
    return {
      x: STA_R * wrap((S.phi - staPhi(S.time - lag)) * R2D) * D2R, y: S.alt - STATION.alt,
      u: STA_R * (S.vx / r - STA_W), v: S.vy
    };
  }

  function setRel(x, y, u, v) {
    S.alt = STATION.alt + y;
    S.phi = staPhi(S.time - lag) + x / STA_R;
    S.vx = (u / STA_R + STA_W) * (STA_R + y);
    S.vy = v;
  }

  /* distances for flying in: d metres left to the port, side metres off centre, close speed towards it */
  function docking() {
    const [ax, ay] = V.port, p = rel();
    return {
      d: p.x * ax + p.y * ay, side: p.x * ay - p.y * ax, close: -(p.u * ax + p.v * ay),
      slide: p.u * ay - p.v * ax, range: Math.hypot(p.x, p.y), speed: Math.hypot(p.u, p.v)
    };
  }

  /* close to the station and moving along with it */
  function nearStation() {
    if (!V.port || !cargoStage() || S.docked || !S.launched || S.done || S.body !== 'EARTH') return false;
    if (Math.abs(S.alt - STATION.alt) > PROX) return false;
    const q = docking();
    return q.range < PROX && q.speed < 45;
  }

  function dockRefusal() {
    if (V.hop) return 'This rocket goes high enough, but not fast enough! The station flies at 28,000 km/h.';
    if (!V.port) return 'This ship has no docking port. Fly the SL-47, the ER-47 or the ST-33 to the station!';
    if (S.docked) return 'You\'re already at the station!';
    if (S.stage > V.cargo) return 'The docking module is already gone!';
    return null;
  }

  function undock() {
    const [ax, ay] = V.port;
    S.docked = false;
    setRel(ax * 0.5, ay * 0.5, ax * 0.3, ay * 0.3);
    log('UNDOCKED — HATCHES CLOSED, BACKING AWAY SLOWLY', 'ok');
    sound('sep');
  }

  /* the DOCK button: undock, or let the autopilot take us there */
  function dockButton() {
    if (S.docked) {
      undock();
      return null;
    }
    const no = S.done ? 'Start a new mission to visit the station!' : apMode('DOCK');
    return no || (S.ap.on ? null : apToggle());
  }

  function dock() {
    const first = !S.visited;
    S.docked = S.visited = true;
    S.engine = false;
    S.rcs = S.prox = null;
    S.att = 'MAN';
    if (S.ap.on) {
      S.ap.on = false;
      S.apPitch = S.apRoll = null;
    }
    S.ap.mode = 'HOME';
    S.ap.stage = '';
    setRel(0, 0, 0, 0);
    log('CONTACT… CAPTURE… DOCKED WITH THE EZ SPACE STATION!', 'ok');
    if (first) log(S.mission === 'STATION' ? 'HATCH OPEN — FRESH FOOD AND WATER DELIVERED!' : 'HATCH OPEN — THE STATION CREW SAYS HELLO!', 'ok');
    toast('🛰️ DOCKED! Welcome to the space station!', 'good');
    sound('success');
  }

  /* did we touch the station? Gentle and centred docks; anything else is a soft bump, never a crash */
  function contact() {
    const q = docking(), [ax, ay] = V.port;
    if (q.d > 0.15 || q.d < -110 || Math.abs(q.side) > 60) return;
    const closed = isShuttle() && !S.bay;
    if (!closed && Math.abs(q.side) <= DOCK.side && q.close <= DOCK.speed && q.d > -5) return dock();
    if (S.time - S.bumpT > 4 || !S.bumpT) {
      S.bumpT = S.time;
      sound('boomlet');
      log('BUMP! — BOUNCED OFF THE DOCKING PORT', 'warn');
      toast(
        closed
          ? 'Bump! Open the BAY DOORS first — the docking port is inside!'
          : q.close > DOCK.speed ? `Bump! ${q.close.toFixed(1)} m/s is too fast. Stay under ${DOCK.speed} m/s`
          : 'Bump! You missed the port. Back off and line up again', ''
      );
    }
    setRel(ax * 1 + ay * q.side, ay * 1 - ax * q.side, ax * 0.5, ay * 0.5);
  }

  /* thruster push that keeps us still next to the station, plus what is asked for */
  function hold(ax, ay) {
    const r = STA_R + S.alt - STATION.alt;
    S.prox = { x: ax + 2 * S.vx * S.vy / r, y: ay + BODY.EARTH.GM / (r * r) - S.vx * S.vx / r, ax, ay };
  }

  /* by hand: the joystick pushes, letting go drifts, BRAKES stops */
  function handDock() {
    const p = rel(), brake = S.retro || S.ebrake > 0;
    if (S.joy.active && S.sys.hyd) return hold(S.joy.x * 0.35, S.joy.y * 0.35);
    if (brake) return hold(clamp(-p.u * 1.5, -0.8, 0.8), clamp(-p.v * 1.5, -0.8, 0.8));
    hold(0, 0);
  }

  /* fly to a point d metres out from the port and side metres off centre, at up to vmax */
  function flyTo(d, side, vmax) {
    const [ax, ay] = V.port, q = docking(), ed = d - q.d, es = side - q.side, e = Math.hypot(ed, es);
    const v = Math.min(vmax, e / 22 + 0.02), wd = e ? ed / e * v : 0, ws = e ? es / e * v : 0;
    const lim = a => clamp(a / 2, -0.8, 0.8), fd = lim(wd + q.close), fs = lim(ws - q.slide);
    hold(fd * ax + fs * ay, fd * ay - fs * ax);
    return e;
  }

  function closeIn() {
    const ap = S.ap, q = docking();
    cutEngine();
    S.apPitch = 0;
    ap.eta = 0;
    if (isShuttle() && !S.bay && S.sepT <= 0) toggleBay();
    if (q.d < 40 && Math.abs(q.side) > 4) { // not in front of the port: go around, not through
      const out = Math.sign(q.side) * 150;
      if (Math.abs(q.side) < 110) flyTo(q.d, out, 4);
      else flyTo(160, out, 8);
      ap.sub = 'FLYING AROUND THE STATION';
    } else if (q.d > 90) {
      flyTo(80, 0, clamp(q.range / 45, 1, 25));
      ap.sub = `CLOSING IN · ${q.range < 1000 ? q.range.toFixed(0) + ' m' : (q.range / 1000).toFixed(1) + ' km'}`;
    } else if (Math.abs(q.side) > 1.5 && q.d > 5) {
      flyTo(q.d, 0, 1.5);
      ap.sub = `LINING UP · ${Math.abs(q.side).toFixed(1)} m OFF CENTRE`;
    } else {
      flyTo(-4, 0, clamp(q.d / 22, 0.2, 2));
      ap.sub = `FINAL APPROACH · ${Math.max(0, q.d).toFixed(1)} m · ${q.close.toFixed(2)} m/s`;
    }
  }

  /* small burn now that puts us at the station's offset point at time t (Newton's method on copies of the ship) */
  function aimAt(t, off) {
    const [ax, ay] = V.port, a = staPhi(t) + ax * off / STA_R, R = STA_R + ay * off;
    const gx = R * Math.cos(a), gy = R * Math.sin(a), p0 = cart(), T = t - S.time + lag;
    const end = (u, v) => {
      const p = { ...p0, u: p0.u + u, v: p0.v + v }, n = Math.ceil(T / 20);
      for (let i = 0; i < n; i++) rk4(p, T / n);
      return [p.x - gx, p.y - gy];
    };
    let u = 0, v = 0;
    for (let i = 0; i < 6; i++) {
      const e = end(u, v);
      if (Math.hypot(e[0], e[1]) < 5) break;
      const a1 = end(u + 0.5, v), b1 = end(u, v + 0.5);
      const m = [(a1[0] - e[0]) * 2, (b1[0] - e[0]) * 2, (a1[1] - e[1]) * 2, (b1[1] - e[1]) * 2];
      const D = m[0] * m[3] - m[1] * m[2];
      if (!D) return 0;
      u -= (e[0] * m[3] - m[1] * e[1]) / D;
      v -= (m[0] * e[1] - e[0] * m[2]) / D;
    }
    const dv = Math.hypot(u, v);
    if (dv > 0.02 && dv < 150) {
      const c = Math.cos(S.phi), s = Math.sin(S.phi);
      S.rcs = { x: v * c - u * s, y: u * c + v * s };
    }
    return dv;
  }

  /* autopilot to the station: low orbit, catch up, climb across, match speed, close in */
  function toStation(dt, g, r, mass) {
    const ap = S.ap;
    if (['', 'UP', 'COAST', 'CIRC'].includes(ap.stage) && S.peri < 140000) {
      if (ap.stage === '') {
        ap.dir = 1;
        ap.stage = 'UP';
      }
      if (ascend(340e3, dt, g, r, mass)) {
        cutEngine();
        ap.stage = 'READY';
        orbitDone();
      }
      return;
    }
    if (S.stage < V.cargo || S.tower) {
      cutEngine();
      if (S.sepT <= 0) stageSep();
      return;
    }
    if (nearStation() && ap.stage !== 'ARC' && ap.stage !== 'MATCH') {
      if (ap.stage !== 'CLOSE') {
        ap.stage = 'CLOSE';
        log('THE STATION IS IN SIGHT — SMALL THRUSTERS ONLY FROM HERE', 'ok');
      }
      return closeIn();
    }
    const a1 = -BODY.EARTH.GM / (2 * S.orb.eps), low = a1 < STA_R;
    if (['', 'READY', 'CLOSE', 'UP', 'COAST', 'CIRC'].includes(ap.stage)) {
      ap.stage = Math.abs(a1 - STA_R) < 20e3 ? 'LOWER' : 'PHASE';
      if (ap.stage === 'LOWER') log('SAME HEIGHT AS THE STATION — DROPPING LOWER, BECAUSE LOWER ORBITS ARE FASTER', 'info');
    }
    if (ap.stage === 'LOWER') {
      if (S.peri > 330e3) return burn('DROPPING LOWER TO CATCH UP', retroDeg(), burnThr(mass));
      ap.stage = 'ROUND';
    }
    if (ap.stage === 'ROUND') {
      if (S.apo - S.peri < 9e3) {
        ap.stage = 'PHASE';
      } else {
        const t = toPeri(), T = TAU / Math.sqrt(BODY.EARTH.GM / a1 ** 3), late = T - t < 200;
        if (t > 25 && !late) return coast('COASTING DOWN TO THE LOWER ORBIT', t - 25, retroDeg());
        return burn('ROUNDING OUT THE LOWER ORBIT', retroDeg(), burnThr(mass) * clamp((S.apo - S.peri) / 40e3, 0.1, 1));
      }
    }
    if (ap.stage === 'PHASE') {
      const w1 = Math.sqrt(BODY.EARTH.GM / a1 ** 3), T = Math.PI * Math.sqrt(((r + STA_R) / 2) ** 3 / BODY.EARTH.GM);
      const lead = Math.PI - STA_W * T; // where the station must be when we start the climb
      const now = mod(staPhi(S.time) - S.phi), rate = w1 - STA_W;
      const wait = mod((now - lead) * Math.sign(rate)) / Math.abs(rate);
      const every = TAU / Math.abs(rate);
      if (wait > 3 && every - wait > 30) {
        coast(`CATCHING UP WITH THE STATION · ${km(STA_R * now)} km ahead`, wait);
        ap.eta = Math.min(wait, 1500 + wait / 4);
        return;
      }
      ap.stage = 'XFER';
      log('IN POSITION — CLIMBING ACROSS TO THE STATION', 'ok');
    }
    if (ap.stage === 'XFER') {
      if (low ? S.apo < STATION.alt : S.peri > STATION.alt) {
        return burn('TRANSFER BURN', low ? proDeg() : retroDeg(), burnThr(mass) * clamp(Math.abs((low ? S.apo : S.peri) - STATION.alt) / 15e3, 0.08, 1));
      }
      cutEngine();
      ap.stage = 'ARC';
      ap.tArr = S.time + (low ? toApo() : toPeri());
      ap.fix = [0, 0.5, 0.85].map(k => S.time + k * (ap.tArr - S.time));
    }
    if (ap.stage === 'ARC') {
      const left = ap.tArr - S.time, p = rel(), dv = Math.hypot(p.u, p.v), acc = stg().thrust / mass;
      if (ap.fix.length && S.time >= ap.fix[0] - 0.01) {
        ap.fix.shift();
        const x = aimAt(ap.tArr, 900);
        if (x > 0.1) log(`COURSE CORRECTION · ${x.toFixed(1)} m/s`, 'info');
        return;
      }
      const start = dv / acc / 2 + 25;
      if (left > start) {
        coast(`CLIMBING TO THE STATION · ${km(Math.hypot(p.x, p.y))} km to go`, Math.min(left - start, ap.fix.length ? ap.fix[0] - S.time : 1e9));
        return;
      }
      ap.stage = 'MATCH';
      log('BRAKING BURN — MATCHING SPEED WITH THE STATION', 'ok');
    }
    if (ap.stage === 'MATCH') {
      const p = rel(), dv = Math.hypot(p.u, p.v), acc = stg().thrust / mass, left = ap.tArr - S.time;
      const dir = Math.atan2(-p.v, -p.u) * R2D;
      if (dv < 2 || S.fuel[S.stage] <= 0 || left < -400) { // the last bit on the small thrusters
        cutEngine();
        if (Math.hypot(p.x, p.y) > 40e3) {
          ap.stage = 'READY';
        } else {
          ap.stage = 'NEAR';
        }
        return;
      }
      if (left > dv / acc / 2 + 1) {
        cutEngine();
        S.apPitch = dir;
        ap.sub = 'TURNING FOR THE BRAKING BURN';
        return;
      }
      return burn(`MATCHING SPEED · ${dv.toFixed(0)} m/s to go`, dir, clamp(dv / acc / 3, 0.05, 1));
    }
    cutEngine(); // NEAR: a few km off, too far for closeIn
    S.apPitch = 0;
    ap.eta = 0;
    const q = flyTo(80, 0, 25);
    ap.sub = `CLOSING IN · ${(q / 1000).toFixed(1)} km`;
  }

  /* ---------- rover ---------- */
  function toggleRover() {
    if (!onWorld()) return 'The rover is parked at the bases. Land on the Moon or Mars first!';
    if (S.wait) return 'Wait until the tanks are full!';
    const r = S.rover;
    if (r) {
      if (Math.abs(r.x - 14) > 15) {
        r.home = r.auto = true;
        toast('Driving back to the base first…', '');
        return null;
      }
      parkRover();
      return null;
    }
    S.ap.on = false;
    cutEngine();
    S.att = 'MAN';
    S.rover = S.trips[S.body] = S.trips[S.body] || Drive.create(S.body);
    S.rover.auto = S.rover.home = false;
    log(`${S.rover.car.name} — ALL ABOARD!`, 'ok');
    toast('Joystick left or right to drive. Hold BRAKES to stop!', 'good');
    sound('gear');
    return null;
  }

  function parkRover() {
    S.rover.v = 0;
    S.rover = null;
    S.throttle = 0;
    log('ROVER PARKED AT THE BASE', 'info');
    sound('gear');
  }

  function roverManual() {
    if (S.rover.auto) log('ROVER SELF-DRIVING OFF — YOU HAVE THE WHEEL', 'warn');
    S.rover.auto = S.rover.home = false;
  }

  function roverCollect() {
    const r = S.rover, n = Drive.next(r), here = Drive.siteHere(r);
    if (!here) {
      return n.kind === 'base'
        ? 'You found everything! Drive back to the base.'
        : `Nothing here. ${n.name} is ${Math.abs(n.x - r.x).toFixed(0)} m ${n.x > r.x ? 'right ▶' : '◀ left'}`;
    }
    if (Math.abs(r.v) > .5) return 'Stop the rover first!';
    r.found.push(here.name);
    if (here.kind !== 'mirror' && here.kind !== 'robot') S.rocks++;
    log(`${here.name}: ${here.fact}`, 'ok');
    toast(`${here.name}! ${here.fact}`, 'good');
    sound('success');
    if (Drive.allFound(r)) log('ALL PLACES FOUND — DRIVE BACK TO THE BASE', 'info');
    return null;
  }

  function roverStep(dt) {
    const r = S.rover, b = B();
    const input = r.auto
      ? Drive.steer(r)
      : { drive: S.joy.active ? S.joy.x : S.throttle, brake: S.retro || S.ebrake > 0 };
    const event = Drive.step(r, input, b.GM / (b.R * b.R), dt);
    if (event === 'jump') sound('gear');
    if (event === 'land') {
      sound('boomlet');
      once('hop' + S.body, () => log(`BIG JUMP! GRAVITY HERE IS ONLY ${S.body === 'MOON' ? 'ONE SIXTH' : 'ABOUT ONE THIRD'} OF EARTH'S`, 'info'));
    }
    if (event === 'limit') {
      S.throttle = 0;
      toast('Far enough! The crew must be able to walk back if the rover breaks. Apollo had this rule too.', '');
    }
    if (Math.abs(r.x - 14) < 8 && Math.abs(r.v) < .3) {
      if (Drive.allFound(r) && !r.finished) {
        r.finished = true;
        S.roverDone = { body: S.body, odo: r.odo, found: r.found.length };
        log(`ROVER MISSION COMPLETE — ${Math.round(r.odo)} m DRIVEN!`, 'ok');
        sound('success');
        parkRover();
      } else if (r.home) parkRover();
    }
  }

  /* ---------- orbital mechanics ---------- */
  function orbitCalc() {
    const b = B();
    const r = b.R + S.alt;
    const v2 = S.vx * S.vx + S.vy * S.vy;
    const eps = v2 / 2 - b.GM / r;
    const h = r * S.vx;
    const p = h * h / b.GM;
    const e = Math.sqrt(Math.max(0, 1 + 2 * eps * p / b.GM));
    if (eps < 0) {
      const a = -b.GM / (2 * eps);
      S.apo = a * (1 + e) - b.R;
      S.peri = a * (1 - e) - b.R;
    } else {
      S.apo = Infinity;
      S.peri = p / (1 + e) - b.R;
    }
    let nu = 0;
    if (e > 1e-6) {
      nu = Math.acos(clamp((p / r - 1) / e, -1, 1));
      if (S.vy < 0) nu = -nu;
      if (S.vx < 0) nu = -nu;
    }
    S.orb = { p, e, eps, h, w: S.phi - nu };
  }

  function tPeri(r, vr, h, E, GM) { // seconds to next periapsis (negative = already past, on an escape path)
    const e = Math.sqrt(Math.max(1e-12, 1 + 2 * E * h * h / (GM * GM)));
    const a = -GM / (2 * E);
    const n = Math.sqrt(GM / Math.abs(a * a * a));
    if (E < 0) {
      const x = Math.acos(clamp((1 - r / a) / e, -1, 1)), M = x - e * Math.sin(x);
      return vr < 0 ? M / n : (TAU - M) / n;
    }
    const F = Math.acosh(Math.max(1, (1 - r / a) / e)), M = e * Math.sinh(F) - F;
    return vr < 0 ? M / n : -M / n;
  }

  const toPeri = () => {
    const b = B();
    return tPeri(b.R + S.alt, S.vy, S.orb.h, S.orb.eps, b.GM);
  };

  function toApo() {
    const b = B(), a = -b.GM / (2 * S.orb.eps), T = TAU * Math.sqrt(a * a * a / b.GM), t = toPeri();
    return t > T / 2 ? t - T / 2 : t + T / 2;
  }

  const moonAng = t => S.moon0 + WM * t;

  function moonState(t) {
    const a = moonAng(t), c = Math.cos(a), s = Math.sin(a), w = DM * WM;
    return { x: DM * c, y: DM * s, u: -w * s, v: w * c };
  }

  /* p = cartesian state in the frame of body p.b */
  function planet(k, t) {
    const p = PL[k];
    const a = S.sun0 + (k === 'MARS' ? S.mars0 : 0) + p.w * t;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const w = p.a * p.w;
    return { x: p.a * c, y: p.a * s, u: -w * s, v: w * c };
  }

  function cart() {
    const r = B().R + S.alt, c = Math.cos(S.phi), s = Math.sin(S.phi);
    return {
      nm: S.noMoon, b: S.body, x: r * c, y: r * s, u: S.vy * c - S.vx * s, v: S.vy * s + S.vx * c, t: S.time
    };
  }

  function uncart(p) {
    const r = Math.hypot(p.x, p.y), c = p.x / r, s = p.y / r, a = Math.atan2(p.y, p.x);
    S.body = p.b;
    S.alt = r - BODY[p.b].R;
    S.vy = p.u * c + p.v * s;
    S.vx = p.v * c - p.u * s;
    S.phi += wrap((a - S.phi) * R2D) * D2R;
    S.time = p.t;
  }

  function rk4(p, h) {
    const GM = BODY[p.b].GM;
    const f = (x, y) => {
      const r2 = x * x + y * y, k = -GM / (r2 * Math.sqrt(r2));
      return [k * x, k * y];
    };
    const { x, y, u, v } = p, [a1, b1] = f(x, y), h2 = h / 2;
    const u2 = u + a1 * h2;
    const v2 = v + b1 * h2;
    const [a2, b2] = f(x + u * h2, y + v * h2);
    const u3 = u + a2 * h2;
    const v3 = v + b2 * h2;
    const [a3, b3] = f(x + u2 * h2, y + v2 * h2);
    const u4 = u + a3 * h;
    const v4 = v + b3 * h;
    const [a4, b4] = f(x + u3 * h, y + v3 * h);
    p.x += h / 6 * (u + 2 * u2 + 2 * u3 + u4);
    p.y += h / 6 * (v + 2 * v2 + 2 * v3 + v4);
    p.u += h / 6 * (a1 + 2 * a2 + 2 * a3 + a4);
    p.v += h / 6 * (b1 + 2 * b2 + 2 * b3 + b4);
    p.t += h;
  }

  function hStep(p) {
    if (p.b === 'SUN') {
      let d = 1e12;
      for (const k in PL) {
        const q = planet(k, p.t);
        d = Math.min(d, Math.hypot(p.x - q.x, p.y - q.y) - PL[k].soi * 0.98);
      }
      return clamp(d / 60000, 300, 30000);
    }
    return clamp(0.012 * Math.hypot(p.x, p.y) / Math.hypot(p.u, p.v), 0.5, 200);
  }

  const shift = (p, q, k, b) => {
    p.b = b;
    p.x += k * q.x;
    p.y += k * q.y;
    p.u += k * q.u;
    p.v += k * q.v;
    return true;
  };

  function soi(p) {
    if (p.b === 'SUN') {
      for (const k in PL) {
        const q = planet(k, p.t);
        if (Math.hypot(p.x - q.x, p.y - q.y) < PL[k].soi) return shift(p, q, -1, k);
      }
      return false;
    }
    if (p.b !== 'MOON' && Math.hypot(p.x, p.y) > PL[p.b].soi * 1.005) {
      return shift(p, planet(p.b, p.t), 1, 'SUN');
    }
    if (p.b === 'MARS' || p.nm && p.b === 'EARTH') return false;
    const m = moonState(p.t);
    if (p.b === 'EARTH') {
      if (Math.hypot(p.x - m.x, p.y - m.y) < SOI) {
        p.b = 'MOON';
        p.x -= m.x;
        p.y -= m.y;
        p.u -= m.u;
        p.v -= m.v;
        return true;
      }
    } else if (Math.hypot(p.x, p.y) > SOI * 1.005) {
      p.b = 'EARTH';
      p.x += m.x;
      p.y += m.y;
      p.u += m.u;
      p.v += m.v;
      return true;
    }
    return false;
  }

  const ang = p => p.x * p.v - p.y * p.u;
  const en = p => (p.u * p.u + p.v * p.v) / 2 - BODY[p.b].GM / Math.hypot(p.x, p.y);
  const hWant = (E, rp, GM) => rp * Math.sqrt(Math.max(0, 2 * (E + GM / rp)));
  const rot = (p, a) => {
    const c = Math.cos(a), s = Math.sin(a);
    return {
      nm: p.nm, b: p.b, x: p.x * c - p.y * s, y: p.x * s + p.y * c, u: p.u * c - p.v * s,
      v: p.u * s + p.v * c, t: p.t
    };
  };

  /* fly a copy forward until it enters the other body's gravity */
  function toSOI(p) {
    p = { ...p };
    for (let i = 0; i < 20000; i++) {
      rk4(p, hStep(p));
      if (soi(p)) return p;
      if (Math.hypot(p.x, p.y) < BODY[p.b].R) return null;
    }
    return null;
  }

  function flightPath(p) {
    const out = [];
    p = { ...p };
    let t0 = p.t, near = false;
    for (let i = 0; i < 9000 && p.t - t0 < 9e5; i++) {
      const m = p.b === 'MOON' ? moonState(p.t) : { x: 0, y: 0 };
      if (i % 6 === 0) out.push([p.x + m.x, p.y + m.y]);
      const r = Math.hypot(p.x, p.y), vr = p.x * p.u + p.y * p.v;
      rk4(p, hStep(p));
      if (soi(p)) {
        near = true;
        continue;
      }
      if (near && vr < 0 && p.x * p.u + p.y * p.v >= 0 || r < BODY[p.b].R + 30000) break;
    }
    return out;
  }

  function secant(f, a, b, tol) {
    let fa = f(a), fb = f(b);
    for (let i = 0; i < 30 && Math.abs(fb) > tol && fb !== fa; i++) {
      const c = b - fb * (b - a) / (fb - fa);
      a = b;
      fa = fb;
      b = c;
      fb = f(c);
      if (!isFinite(fb)) return NaN;
    }
    return b;
  }

  /* simulate a prograde burn with the current stage until orbital energy reaches E */
  function simBurn(p, E) {
    p = { ...p };
    const s = stg();
    let m = massNow(), t = 0, h = 0.5;
    while (E - en(p) > 1e-3 && t < 3000) {
      const v = Math.hypot(p.u, p.v), ac = s.thrust * burnThr(m) / m;
      h = Math.min(0.5, (E - en(p)) / (ac * v));
      const a = s.thrust * burnThr(m) / m * h;
      p.u += a * p.u / v;
      p.v += a * p.v / v;
      m -= s.thrust * burnThr(m) / (s.isp * G0) * h;
      rk4(p, h);
      t += h;
    }
    return { p, t };
  }

  const burnThr = m => Math.min(1, V.glim * G0 * m / stg().thrust);

  /* Lambert's problem: the orbit around the Sun that joins two points in a given time */
  function lambert(p1, p2, T) {
    const mu = BODY.SUN.GM;
    const r1 = Math.hypot(p1.x, p1.y);
    const r2 = Math.hypot(p2.x, p2.y);
    const th = mod(Math.atan2(p2.y, p2.x) - Math.atan2(p1.y, p1.x));
    const A = Math.sin(th) * Math.sqrt(r1 * r2 / (1 - Math.cos(th)));
    if (Math.abs(Math.sin(th)) < 1e-3) return null;
    const C2 = z => z > 1e-6
      ? (1 - Math.cos(Math.sqrt(z))) / z
      : z < -1e-6 ? (Math.cosh(Math.sqrt(-z)) - 1) / -z
      : 0.5;
    const C3 = z => z > 1e-6
      ? (Math.sqrt(z) - Math.sin(Math.sqrt(z))) / Math.pow(z, 1.5)
      : z < -1e-6 ? (Math.sinh(Math.sqrt(-z)) - Math.sqrt(-z)) / Math.pow(-z, 1.5)
      : 1 / 6;
    const Y = z => r1 + r2 + A * (z * C3(z) - 1) / Math.sqrt(C2(z));
    const F = z => {
      const y = Y(z);
      return y < 0 ? -1e30 : Math.pow(y / C2(z), 1.5) * C3(z) + A * Math.sqrt(y) - Math.sqrt(mu) * T;
    };
    let lo = -30, hi = 39.4;
    for (let i = 0; i < 70; i++) {
      const m = (lo + hi) / 2;
      if (F(m) < 0) {
        lo = m;
      } else {
        hi = m;
      }
    }
    const z = (lo + hi) / 2, y = Y(z);
    if (Math.abs(F(z)) > Math.sqrt(mu) * T * 1e-3) return null;
    const f = 1 - y / r1, g = A * Math.sqrt(y / mu), gd = 1 - y / r2;
    return {
      u: (p2.x - f * p1.x) / g, v: (p2.y - f * p1.y) / g, u2: (gd * p2.x - p1.x) / g,
      v2: (gd * p2.y - p1.y) / g
    };
  }

  /* best flight time for leaving at time t, and how much speed it takes */
  function transfer(from, to, t) {
    const a = planet(from, t);
    let best = null;
    for (let d = 150; d <= 320; d += 6) {
      const b = planet(to, t + d * DAY), L = lambert(a, b, d * DAY);
      if (!L) continue;
      const v1 = Math.hypot(L.u - a.u, L.v - a.v);
      const v2 = Math.hypot(L.u2 - b.u, L.v2 - b.v);
      const c = v1 + 0.35 * v2 + d * 2;
      if (!best || c < best.c) best = { c, T: d * DAY, v1, v2, wx: L.u - a.u, wy: L.v - a.v };
    }
    return best || { c: 1e9, T: 220 * DAY, v1: 9e3, v2: 9e3, wx: 1, wy: 0 };
  }

  function moonLeaveCost(q, t) {
    const m = moonState(t);
    const d = Math.hypot(q.wx, q.wy);
    const W = Math.sqrt(d * d + 2 * BODY.EARTH.GM / DM);
    const x = q.wx / d * W - m.u;
    const y = q.wy / d * W - m.v;
    return x * x + y * y;
  }

  /* days until the planets (and the Moon) line up */
  function windowDays(from, to, t, moon) {
    const L = [];
    let min = 1e9;
    for (let d = 0; d <= 800; d += moon && d < 90 ? 1 : 4) {
      const q = transfer(from, to, t + d * DAY);
      const c = moon
        ? Math.sqrt(moonLeaveCost(q, t + d * DAY) + 2 * BODY.MOON.GM / 1.837e6) * 1.6 + q.c * 0.2
        : q.c;
      L.push([d, c]);
      if (c < min) min = c;
    }
    for (const [d, c] of L) {
      if (c <= min * 1.03) return d;
    }
    return 0;
  }

  let phase0 = null;

  function windowPhase() {
    if (phase0 == null) {
      S.sun0 = S.sun0 || 0;
      let b = 1e9;
      for (let a = 0; a < TAU; a += 0.02) {
        S.mars0 = a;
        const c = transfer('EARTH', 'MARS', 4 * DAY).c;
        if (c < b) {
          b = c;
          phase0 = a;
        }
      }
    }
    return phase0;
  }

  /* ---------- attitude ---------- */
  function attitude(dt) {
    if (S.rollout) {
      S.pitch += clamp(-S.pitch, -4 * dt, 4 * dt);
      S.roll = 0;
      return;
    }
    if (!S.launched || S.done) {
      S.pitch = 90;
      S.roll += clamp(-S.roll, -40 * dt, 40 * dt);
      if (orbiter()) S.pitch = 0;
      return;
    }
    if (S.docked || !S.ap.on && nearStation() && !(S.engine && S.throttle > 0)) { // held level: the joystick slides us sideways instead
      S.pitch = wrap(S.pitch + clamp(-S.pitch, -15 * dt, 15 * dt));
      S.roll = wrap(S.roll + clamp(-S.roll, -40 * dt, 40 * dt));
      return;
    }
    const hyd = S.sys.hyd, rate = hyd ? V.flop && S.alt < 3000 && S.stage === 1 ? 32 : 15 : 0;
    if (S.joy.active) {
      if (hyd) {
        S.pitch = wrap(S.pitch + S.joy.y * (orbiter() && S.alt < 40000 ? 10 : 30) * dt);
        S.roll = wrap(S.roll + S.joy.x * 60 * dt);
      }
      return;
    }
    const v = speed();
    let tgt = S.apPitch;
    if (tgt == null) {
      switch (S.att) {
        case 'PRO':
          tgt = v > 2 ? Math.atan2(S.vy, S.vx) * R2D : null;
          break;
        case 'RETRO':
          tgt = v > 2 ? retroDeg() : null;
          break;
        case 'VERT':
          tgt = 90;
          break;
        case 'HRZN':
          tgt = 0;
          break;
      }
    }
    if (tgt != null) {
      const d = wrap(tgt - S.pitch);
      S.pitch = wrap(S.pitch + clamp(d, -rate * dt, rate * dt));
    }
    const rt = S.apRoll != null ? S.apRoll : 0;
    if (S.att !== 'MAN' || S.apPitch != null) {
      S.roll = wrap(S.roll + clamp(wrap(rt - S.roll), -rate * 2 * dt, rate * 2 * dt));
    }
  }

  /* wing & heat-shield aerodynamics */
  const wingCL = a => 2.4 * Math.sin(a) * Math.cos(a), wingCD = a => 0.05 + 2 * Math.sin(a) * Math.sin(a);

  function aero(q, v) {
    if (q <= 0 || v < 0.1) return { D: 0, L: 0 };
    let D, L = 0;
    if (orbiter()) {
      const a = S.pitch * D2R - Math.atan2(S.vy, S.vx);
      D = q * V.wing * (wingCD(a) + (S.airbrake ? 0.06 : 0) + (S.gear ? 0.025 : 0));
      L = q * V.wing * wingCL(a) * Math.cos(S.roll * D2R);
    } else if (steelShip()) { // belly first is a giant brake, nose or tail first is not
      const a = Math.abs(Math.sin(S.pitch * D2R - Math.atan2(S.vy, S.vx)));
      D = q * (60 + V.flop * 1.1 * a + (S.airbrake ? 20 : 0));
      L = v > 400 && S.vy < 100 ? 0.35 * D * a * Math.cos(S.roll * D2R) : 0;
    } else if (marsShip() && S.body === 'MARS' && S.vy < 0) {
      D = q * SHIP_A * (S.flags.mburn ? 0.5 : 1) * (S.airbrake ? 1.15 : 1);
      L = S.flags.mburn ? 0 : 0.4 * D * Math.cos(S.roll * D2R);
    } else if (capsule()) {
      D = q * (16 + (S.airbrake ? 9 : 0));
      L = 0.32 * D * Math.cos(S.roll * D2R) * (S.chute === 'STOWED' ? 1 : 0);
    } else {
      D = q * ((S.stage === 0 ? V.cda : 16) + (S.airbrake ? 12 : 0) + (S.gear ? 1 : 0));
    }
    return { D, L };
  }

  /* ---------- autopilot ---------- */
  function ensureEngine() {
    if (!S.engine && S.launched && !canIgnite()) {
      S.engine = true;
      log(`${stg().eng} IGNITION (AP)`, 'ok');
      sound('ignite');
    }
  }

  const proDeg = () => speed() > 2 ? Math.atan2(S.vy, S.vx) * R2D : 90;
  const aligned = p => Math.abs(wrap(p - S.pitch)) < 8;
  const rcsBusy = () => S.rcs != null;

  function coast(sub, eta, p) {
    cutEngine();
    S.apPitch = p == null ? proDeg() : p;
    S.ap.sub = sub;
    S.ap.eta = Math.max(0, eta);
  }

  function burn(sub, p, thr) {
    S.apPitch = p;
    S.throttle = aligned(p) ? thr : 0;
    ensureEngine();
    S.ap.sub = sub;
  }

  const km = m => Math.round(m / 1000).toLocaleString('en-US');
  const dur = t => t > 172800
    ? `${(t / 86400).toFixed(1)} days`
    : t > 5400 ? `${(t / 3600).toFixed(1)} h`
    : t > 90 ? `${Math.round(t / 60)} min`
    : `${Math.max(0, Math.round(t))} s`;

  function burnTime(dv) {
    let m = massNow() - (S.tower ? V.tower : 0), t = 0;
    for (let i = S.stage; i < V.stages.length; i++) {
      const s = V.stages[i];
      if (!s.thrust) break;
      const ve = s.isp * G0, cap = ve * Math.log(m / (m - S.fuel[i])), d = Math.min(dv, cap);
      t += m * ve / s.thrust * (1 - Math.exp(-d / ve));
      dv -= d;
      if (dv <= 0) break;
      m -= S.fuel[i] + s.dry;
    }
    return t;
  }

  function autoStage() {
    if (S.boost.on && S.boost.fuel <= 0) stageSep();
    if (S.tower && S.stage >= 1 && S.alt > 75000 && S.sepT <= 0) stageSep();
    if (V.flop && S.stage === 0 && S.fuel[0] < 0.08 * V.stages[0].fuel && S.sepT <= 0) { // it needs the rest to fly home
      log('HOT STAGING — THE SHIP LIGHTS ITS ENGINES WHILE STILL ATTACHED', 'info');
      stageSep();
      return;
    }
    if (S.fuel[S.stage] <= 0 && S.stage < last() && !(orbiter())) {
      log(`${stg().name} BURNOUT`, 'info');
      stageSep();
    }
  }

  /* launch to a circular orbit at tgt metres: gravity turn, then closed-loop steering */
  function ascend(tgt, dt, g, r, mass) {
    const ap = S.ap;
    const b = B();
    const moon = S.body === 'MOON';
    const mars = S.body === 'MARS';
    const d = ap.dir;
    const vx = S.vx * d;
    const sh = isShuttle();
    const face = p => d > 0 ? p : 180 - p;
    autoStage();
    const F = stg().thrust * working() + (S.boost.on && S.boost.fuel > 0 ? V.boost.thrust : 0);
    if (ap.stage === 'COAST') {
      const vc = Math.sqrt(b.GM / (b.R + S.apo));
      const va = S.orb.h * d / (b.R + S.apo);
      const tb = burnTime(Math.max(0, vc - va));
      const ta = toApo();
      if (ta < tb / 2 + 3 || S.vy < 0 && S.alt > S.apo - 4000) {
        ap.stage = 'CIRC';
        log('CIRCULARIZATION BURN START', 'info');
      } else {
        coast(`COASTING UP TO ${km(S.apo)} km`, ta - tb / 2 - 3);
      }
      return false;
    }
    if (ap.stage === 'CIRC') {
      const dv = Math.sqrt(b.GM / r) - vx;
      burn(
        `CIRCULARIZING · Δv ${Math.max(0, dv).toFixed(0)} m/s`,
        face(clamp(-S.vy * (sh ? 1.5 : .6), -25, 25)), clamp(dv * mass / F / 1.5, 0.05, 1)
      );
      return dv <= 0.3 || S.peri >= Math.min(tgt, S.alt) - 1500;
    }
    const hI = sh ? 115e3 : moon ? Math.min(tgt, 20e3) : mars ? 110e3 : Math.min(tgt, 185e3);
    const a = b.R + (hI + Math.max(tgt, hI)) / 2;
    const eT = -b.GM / (2 * a);
    if (S.orb.eps >= eT) {
      cutEngine();
      if (S.peri > hI - 40000 && tgt < hI + 6000) return true;
      if (S.stage === 0) log('MECO — MAIN ENGINE CUTOFF', 'ok');
      if (sh && S.stage === 0) stageSep();
      ap.stage = 'COAST';
      return false;
    }
    let p;
    if (moon && S.alt < 150) {
      p = 90;
    } else if (!moon && (S.alt < (mars ? 30000 : 50000) || S.boost.on)) {
      p = S.alt < 900
        ? 90
        : 90 -
          90 *
            Math.pow(
              clamp((S.alt - 900) / (sh ? 82000 : mars ? 70000 : 88000), 0, 1),
              sh ? 0.46 : mars ? 0.42 : 0.52
            );
    } else {
      const vT = Math.sqrt(b.GM * (2 / (b.R + hI) - 1 / a));
      const t = Math.max(5, burnTime(Math.max(0, vT - vx)));
      const ay = 6 * (hI - S.alt) / (t * t) - 4 * S.vy / t + g - S.vx * S.vx / r;
      p = Math.asin(clamp(ay * mass / F, -0.35, 0.8)) * R2D;
    }
    let thr = Math.min(1, V.glim * G0 * mass / F);
    if (S.q > 30000) {
      thr = Math.min(thr, 0.65);
      once('maxq', () => log('THROTTLING DOWN FOR MAX-Q', 'info'));
    } else if (S.flags.maxq) {
      once('maxq2', () => log('THROTTLE UP — GO AT THROTTLE UP', 'ok'));
    }
    S.apPitch = face(p);
    S.throttle = thr;
    ensureEngine();
    ap.sub = S.sepT > 0
      ? 'STAGE SEPARATION'
      : moon ? 'CLIMBING TO LUNAR ORBIT'
      : mars ? 'CLIMBING TO MARS ORBIT'
      : S.alt < 900 ? 'VERTICAL CLIMB — CLEARING TOWER'
      : S.boost.on ? 'GRAVITY TURN'
      : `${stg().name} BURN`;
    return false;
  }

  /* Moon trip out: wait for the window, burn, trim */
  function tli() {
    const ap = S.ap, E = -B().GM / (2 * (B().R + (S.alt + 530e6) / 2));
    if (ap.stage === 'TLI') {
      if (S.orb.eps < E && S.fuel[S.stage] > 0) {
        burn(`TRANS-LUNAR INJECTION · ${km(Math.min(S.apo, 530e6))} km`, proDeg(), burnThr(massNow()));
        return;
      }
      if (S.fuel[S.stage] <= 0 && S.orb.eps < E && S.stage < 3) {
        stageSep();
        return;
      }
      cutEngine();
      log('TLI COMPLETE — WE\'RE GOING TO THE MOON!', 'ok');
      toast('🌙 NEXT STOP: THE MOON!', 'good');
      sound('success');
      dropTo(3);
      ap.stage = 'CRUISE';
      ap.tBurn = S.time + 14400;
      S.pred = flightPath(cart());
      return;
    }
    if (ap.stage !== 'WAIT') {
      if (S.stage === 1) stageSep();
      if (S.tower) stageSep();
      if (S.sepT > 0) {
        coast('PARKING ORBIT', 2);
        return;
      }
      const p0 = cart(), sb = simBurn(p0, E), q = sb.p, n = S.vx / (B().R + S.alt);
      const f = { ...q };
      while (Math.hypot(f.x, f.y) < DM && f.t < q.t + 1e6) rk4(f, hStep(f));
      let a0 = mod((moonAng(f.t) - Math.atan2(f.y, f.x))) / (1 - WM / n);
      if (a0 < 0.05) a0 += TAU;
      const err = a => {
        const s = rot(q, a);
        s.t = q.t + a / n;
        const e = toSOI(s);
        if (!e) return NaN;
        return ang(e) + hWant(en(e), BODY.MOON.R + 110e3, BODY.MOON.GM);
      };
      let a = secant(err, a0, a0 + 0.002, 1e6);
      if (!isFinite(a) || Math.abs(a - a0) > 0.3) a = a0;
      ap.tBurn = S.time + Math.max(1, a / n);
      ap.stage = 'WAIT';
      log(`PARKING ORBIT ${km(S.apo)} × ${km(S.peri)} km — MOON WINDOW IN ${dur(ap.tBurn - S.time)}`, 'info');
    }
    const w = ap.tBurn - S.time;
    coast(`WAITING FOR MOON WINDOW · ${dur(w)}`, w);
    if (w <= 0.02) {
      ap.stage = 'TLI';
      log('GO FOR TRANS-LUNAR INJECTION', 'ok');
    }
  }

  function trimPeri(rp, sign) { // small thruster burn, sets periapsis around the current body
    const b = B();
    const r = b.R + S.alt;
    const f = x => {
      const vx = S.vx + x, E = (vx * vx + S.vy * S.vy) / 2 - b.GM / r;
      return r * vx - sign * hWant(E, b.R + rp, b.GM);
    };
    const x = secant(f, 0, 0.5, 1e3);
    if (isFinite(x) && Math.abs(x) > 0.02 && Math.abs(x) < 400) {
      S.rcs = { x, y: 0 };
      return Math.abs(x);
    }
    return 0;
  }

  function cruiseOut() {
    const ap = S.ap;
    if (ap.stage !== 'CRUISE' && ap.stage !== 'CRUISE2') {
      ap.stage = 'CRUISE';
      ap.tBurn = S.time + 5;
    }
    const w = ap.tBurn - S.time, dm = moonDist();
    if (ap.stage === 'CRUISE') {
      coast(`COASTING TO THE MOON · ${km(dm)} km to go`, w);
      if (w <= 0.02) {
        const p = cart(), r = Math.hypot(p.x, p.y), tx = -p.y / r, ty = p.x / r;
        const err = x => {
          const e = toSOI({ ...p, u: p.u + tx * x, v: p.v + ty * x });
          return e ? ang(e) + hWant(en(e), BODY.MOON.R + 110e3, BODY.MOON.GM) : NaN;
        };
        const x = secant(err, 0, 0.5, 1e6);
        if (isFinite(x) && Math.abs(x) < 300) {
          S.rcs = { x, y: 0 };
          log(`MID-COURSE CORRECTION · ${Math.abs(x).toFixed(1)} m/s`, 'info');
        }
        ap.stage = 'CRUISE2';
      }
      return;
    }
    const e = (dm - SOI) / 1100;
    if (!S.flags.pred2 && !rcsBusy()) {
      S.flags.pred2 = 1;
      S.pred = flightPath(cart());
    }
    coast(`COASTING TO THE MOON · ${km(dm)} km to go`, Math.max(200, e));
  }

  /* ---------- planet to planet ---------- */
  /* find the burn (energy + angle around the orbit) whose path, flown forward, matches the Lambert orbit */
  function planEject(to) {
    const from = S.body === 'MARS' ? 'MARS' : 'EARTH', moon = S.body === 'MOON', b = B();
    S.noMoon = !moon;
    const p0 = cart();
    const n = S.vx / (b.R + S.alt);
    const q0 = transfer(from, to, S.time);
    const tA = S.time + q0.T;
    const tgt = planet(to, tA);
    S.ap.tArr = tA;
    S.ap.to = to;
    let wx = q0.wx, wy = q0.wy;
    if (moon) {
      const m = moonState(S.time), d = Math.hypot(wx, wy), W = Math.sqrt(d * d + 2 * BODY.EARTH.GM / DM);
      wx = wx / d * W - m.u;
      wy = wy / d * W - m.v;
    }
    let E = (wx * wx + wy * wy) / 2, al = 0;
    const fly = (E, a) => {
      const s = simBurn(p0, E), q = rot(s.p, a);
      q.t = s.p.t + a / n;
      q.nm = !moon;
      let e = toSOI(q);
      if (e && moon) {
        e.nm = true;
        e = toSOI(e);
      }
      return e && e.b === 'SUN' ? e : null;
    };
    const f = (E, a) => {
      const e = fly(E, a);
      if (!e) return null;
      const L = lambert(e, tgt, tA - e.t);
      return L ? [e.u - L.u, e.v - L.v] : null;
    };
    /* aim the way out */
    {
      const s = simBurn(p0, E), e = toSOI({ ...s.p, nm: !moon });
      if (e) {
        const c = e.b === 'SUN' ? planet(from, e.t) : moonState(e.t);
        al = Math.atan2(wy, wx) - Math.atan2(e.v - c.v, e.u - c.u);
      }
    }
    al = n > 0 ? mod(al) : -mod(-al);
    if (Math.abs(al) < 0.12) al += TAU * Math.sign(n);
    let F = f(E, al), ok = false;
    for (let i = 0; i < 14 && F; i++) {
      if (Math.hypot(F[0], F[1]) < 1.5) {
        ok = true;
        break;
      }
      const dE = E * 1e-3, da = 1e-3, A = f(E + dE, al), C = f(E, al + da);
      if (!A || !C) break;
      const a = (A[0] - F[0]) / dE;
      const bb = (C[0] - F[0]) / da;
      const c = (A[1] - F[1]) / dE;
      const d = (C[1] - F[1]) / da;
      const D = a * d - bb * c;
      let sE = -(d * F[0] - bb * F[1]) / D, sa = -(a * F[1] - c * F[0]) / D;
      const k = Math.min(1, 0.35 * E / Math.abs(sE), 0.35 / Math.abs(sa));
      E += sE * k;
      al += sa * k;
      const G = f(E, al);
      if (!G) break;
      F = G;
    }
    if (al * n < 0) al += TAU * Math.sign(n);
    S.ap.ejE = E;
    S.ap.tBurn = S.time + al / n;
    S.ap.miss = F ? Math.hypot(F[0], F[1]) : -1;
    return ok;
  }

  function eject(to) {
    const ap = S.ap, T = to === 'MARS' ? 'MARS' : 'EARTH';
    if (ap.stage === 'XBURN') {
      if (S.orb.eps < ap.ejE && S.fuel[S.stage] > 0) {
        burn(`TRANS-${T} INJECTION · ${speed().toFixed(0)} m/s`, proDeg(), burnThr(massNow()));
        return;
      }
      if (S.fuel[S.stage] <= 0 && S.orb.eps < ap.ejE && S.stage < 3) {
        stageSep();
        return;
      }
      cutEngine();
      ap.stage = 'XOUT';
      log(`TRANS-${T} INJECTION COMPLETE!`, 'ok');
      toast(to === 'MARS' ? '🔴 NEXT STOP: MARS!' : '🌍 HEADING HOME TO EARTH!', 'good');
      sound('success');
      if (S.stage < 3) dropTo(3);
      return;
    }
    if (ap.stage !== 'XWAIT') {
      if (S.stage < (S.body === 'EARTH' ? 2 : 3)) dropTo(S.body === 'EARTH' ? 2 : 3);
      if (S.sepT > 0) {
        coast('PARKING ORBIT', 2);
        return;
      }
      planEject(to);
      ap.stage = 'XWAIT';
      log(
        `BURN POINT IN ${dur(ap.tBurn - S.time)} · FLIGHT TIME ${Math.round((ap.tArr - S.time) / DAY)} DAYS`,
        'info'
      );
    }
    const w = ap.tBurn - S.time;
    coast(`WAITING FOR THE BURN POINT · ${dur(w)}`, w);
    if (w <= 0.02) {
      ap.stage = 'XBURN';
      log(`GO FOR TRANS-${T} INJECTION`, 'ok');
    }
  }

  function soiEta() {
    const r = B().R + S.alt, b = S.body === 'MOON' ? SOI : PL[S.body].soi;
    return Math.max(60, (b - r) / Math.max(300, S.vy) * 0.9);
  }

  function helioPath(p, t1) {
    const o = [];
    p = { ...p };
    for (let i = 0; i < 6000 && p.t < t1; i++) {
      if (i % 8 === 0) o.push([p.x, p.y]);
      rk4(p, 20000);
    }
    return o;
  }

  const MARS_CRUISE = 600; // seconds of play for the flight to Mars, so launch to landing takes about 20 minutes
  /* shown one by one on the long flight to Mars */
  const CRUISE_NEWS = [
    'ROUTE CHECK — WE FLY A HALF CIRCLE AROUND THE SUN TO CATCH MARS',
    'CREW EXERCISE — TWO HOURS A DAY KEEPS BONES AND MUSCLES STRONG',
    'WATER RECYCLER OK — YESTERDAY\'S SWEAT IS TODAY\'S DRINKING WATER',
    'RADIO CHECK — MESSAGES TO EARTH NOW TAKE MINUTES, NOT SECONDS',
    'HALFWAY! — EARTH IS JUST A BRIGHT BLUE STAR BEHIND US',
    'SOLAR STORM DRILL — THE WATER TANKS MAKE A GOOD SHELTER',
    'SUNLIGHT HERE IS ONLY ABOUT HALF AS BRIGHT AS AT EARTH',
    'HEAT SHIELD INSPECTION — ALL GOOD FOR MARS ENTRY',
    'LANDING REHEARSAL — MARS IS GETTING BIGGER IN THE WINDOW'
  ];

  function cruiseSun(to) {
    const ap = S.ap, p = cart();
    if (ap.to !== to || !ap.tArr || ap.tArr < S.time + 5 * DAY && dist(to) > 4e9) {
      ap.to = to;
      let b = null;
      for (let d = 60; d < 900; d += 10) {
        const g = planet(to, S.time + d * DAY), L = lambert(p, g, d * DAY);
        if (!L) continue;
        const c = Math.hypot(L.u - p.u, L.v - p.v);
        if (!b || c < b.c) b = { c, d };
      }
      ap.tArr = S.time + b.d * DAY;
      ap.tFix = S.time;
    }
    if (ap.tFix == null) ap.tFix = S.time + DAY;
    const left = ap.tArr - S.time, name = to === 'MARS' ? 'MARS' : 'EARTH';
    if (to === 'MARS') {
      if (!ap.cruise) ap.cruise = left;
      const n = Math.floor((1 - left / ap.cruise) * (CRUISE_NEWS.length + 1));
      if (n >= 1 && n <= CRUISE_NEWS.length && !S.quick) once('news' + n, () => log(CRUISE_NEWS[n - 1], 'info'));
    }
    if (S.time >= ap.tFix - 1 && left > 2 * DAY) {
      const L = lambert(p, planet(to, ap.tArr), left);
      ap.tFix = S.time + (left > 30 * DAY ? left * 0.5 : left > 8 * DAY ? left - 6 * DAY : 1e9);
      if (L) {
        const du = L.u - p.u;
        const dv = L.v - p.v;
        const m = Math.hypot(du, dv);
        const c = Math.cos(S.phi);
        const s = Math.sin(S.phi);
        S.hpred = helioPath({ ...p, u: L.u, v: L.v }, ap.tArr);
        if (m > 0.05) {
          S.rcs = { x: dv * c - du * s, y: du * c + dv * s };
          log(`COURSE CORRECTION · ${m.toFixed(1)} m/s`, 'info');
          return;
        }
      }
    }
    const D = dist(to);
    once('half' + to, () => {
      log(to === 'MARS' ? 'SETTLING IN — ABOUT 7 MONTHS TO MARS' : 'SETTLING IN — THE LONG WAY HOME', 'info');
    });
    coast(
      `FLYING TO ${name} · ${Math.round(left / DAY)} days · ${(D / 1e9).toFixed(1)} million km`,
      Math.max(300, Math.min(ap.tFix - S.time, (D - PL[to].soi) / 9000 + 300))
    );
  }

  function dist(k) {
    if (S.body === k) return S.alt;
    const c = cart();
    if (S.body === 'SUN') {
      const q = planet(k, S.time);
      return Math.hypot(c.x - q.x, c.y - q.y) - BODY[k].R;
    }
    const h = planet(S.body === 'MOON' ? 'EARTH' : S.body, S.time), q = planet(k, S.time);
    return Math.hypot(h.x + c.x - q.x, h.y + c.y - q.y);
  }

  function toMars(dt, g, r, mass) {
    const ap = S.ap;
    if (S.body === 'MARS') return marsLand(dt, g, r, mass);
    if (S.body === 'SUN') return cruiseSun('MARS');
    if (S.body === 'MOON') {
      if (S.done === 'LANDED' || S.alt < 10 && S.vy >= 0 && ap.stage !== 'ORBIT') {
        if (!S.ready) {
          if (!S.wait) startWait(windowDays('EARTH', 'MARS', S.time + DAY * 3, true) + 3, 'MARS');
          return;
        }
        ap.dir = -1;
        ap.stage = 'UP';
        S.gear = false;
        S.apPitch = 90;
        S.throttle = 1;
        ensureEngine();
        ap.sub = 'LUNAR LIFTOFF — NEXT STOP MARS';
        return;
      }
      S.ready = false;
      if (ap.stage === 'XOUT' || !ap.stage.startsWith('X') && S.orb.eps >= 0 && S.vy > 0) {
        coast(`LEAVING THE MOON · ${km(S.alt)} km`, soiEta());
        return;
      }
      if (['UP', 'COAST', 'CIRC'].includes(ap.stage) ||
        S.peri < 9000 && !ap.stage.startsWith('X') && S.apo < 1e6) {
        if (ap.stage === '') ap.dir = S.vx < 0 ? -1 : 1;
        if (ascend(60e3, dt, g, r, mass)) {
          cutEngine();
          ap.stage = '';
        }
        return;
      }
      if (!ap.stage.startsWith('X') && (S.orb.eps >= 0 || S.apo > 1e6 || ap.stage === 'LOI')) return loi();
      if (S.stage < 3) dropTo(3);
      return eject('MARS');
    }
    if (ap.stage === 'XOUT' || S.orb.eps > 0 && S.alt > 1e6 && S.vy > 0 && ap.stage !== 'XBURN') {
      S.noMoon = true;
      coast(`LEAVING EARTH · ${km(S.alt)} km`, soiEta());
      return;
    }
    if (ap.stage === 'XWAIT' || ap.stage === 'XBURN' || S.peri > 100000 && ap.stage === '' ||
      ap.stage === 'TLI0') {
      return eject('MARS');
    }
    ap.dir = 1;
    if (ap.stage === '') ap.stage = 'UP';
    if (ascend(185e3, dt, g, r, mass)) {
      cutEngine();
      ap.stage = 'TLI0';
      orbitDone();
    }
  }

  const MARS_PERI = 22000;

  function marsLand(dt, g, r, mass) {
    const ap = S.ap, b = B(), v = speed(), F = stg().thrust * working();
    if (S.done) return;
    if (S.orb.eps > 0 && S.vy > 0 && S.alt > b.top) {
      coast('FLYING PAST MARS', soiEta());
      return;
    }
    if (S.alt > b.top) {
      if (S.stage < 3) dropTo(3);
      if (S.peri > 60000 && S.apo < 1e8) {
        const p = retroDeg();
        burn('DEORBIT BURN', p, 0.1);
        return;
      }
      cutEngine();
      if (S.vy < 0 && S.alt > 1e8 && !S.flags.mt1) {
        S.flags.mt1 = 1;
        const x = trimPeri(MARS_PERI, 1);
        log(`AIMING FOR THE LANDING CORRIDOR · ${x.toFixed(1)} m/s`, 'info');
        return;
      }
      if (S.vy < 0 && S.alt < 4e7 && S.alt > 2e6 && !S.flags.mt2) {
        S.flags.mt2 = 1;
        trimPeri(MARS_PERI, 1);
        return;
      }
      if (!S.sys.shield && S.alt < 2e6) {
        S.sys.shield = true;
        log('HEAT SHIELD READY (AUTO)', 'info');
      }
      coast(
        `APPROACHING MARS · ${km(S.alt)} km`,
        S.alt > 4.2e7
          ? Math.max(60, (S.alt - 3.9e7) / 3000)
          : S.vy < 0 ? Math.max(1, Math.min(toPeri() * 0.6, (S.alt - b.top) / -S.vy))
          : 60, proDeg() + 60
      );
      return;
    }
    if (!S.gear && S.alt < 3500) {
      S.gear = true;
      log('LANDING LEGS DOWN & LOCKED', 'info');
      sound('gear');
    }
    const sg = Math.max(0.12, -S.vy / Math.max(1, v)), aM = 0.62 * F / mass - g * sg;
    if (!S.flags.mburn) {
      S.apPitch = proDeg() + 62;
      S.apRoll = v > 700 ? entrySteer(v > 2500 ? 32 : 14, 1, SHIP_A, 0.4, g, mass) : 0;
      cutEngine();
      once('mentry', () => log('MARS ATMOSPHERE — SEVEN MINUTES OF TERROR BEGIN', 'warn'));
      ap.sub = v > 3000 ? 'MARS ENTRY — BELLY FIRST' : 'SLOWING IN THE THIN AIR';
      if (S.vy < 0 && v < 1500 && S.alt < v * v / (2 * aM) * sg * 1.1 + (-S.vy) * 8 + 500) {
        S.flags.mburn = 1;
        log('FLIP & BURN — LANDING ENGINES!', 'ok');
      }
      return;
    }
    if (ap.stage !== 'FINAL') {
      S.apRoll = 0;
      const p = retroDeg(), s = Math.max(20, (S.alt - 90) / sg), a = v * v / (2 * s) + g * sg;
      S.apPitch = p;
      S.throttle = Math.abs(wrap(p - S.pitch)) < 25 ? clamp(a * mass / F, 0, 1) : 0;
      ensureEngine();
      ap.sub = `LANDING BURN · ${(S.alt / 1000).toFixed(1)} km · ${v.toFixed(0)} m/s`;
      if (v < 26 || S.alt < 40) {
        ap.stage = 'FINAL';
        log('FINAL DESCENT — PICKING A SMOOTH SPOT', 'ok');
      }
      return;
    }
    finalDescent(g, mass, F);
  }

  function moonDist() {
    if (S.body === 'MOON') return S.alt;
    const p = cart(), m = moonState(S.time);
    return Math.hypot(p.x - m.x, p.y - m.y) - BODY.MOON.R;
  }

  function loi() {
    const ap = S.ap, b = B(), retro = retroDeg(), E = -b.GM / (2 * (b.R + 105e3));
    if (!S.flags.loiTrim && S.vy < 0 && S.alt > 3e6) {
      S.flags.loiTrim = 1;
      const x = trimPeri(110e3, S.vx < 0 ? -1 : 1);
      log(`IN THE MOON'S GRAVITY — TRIM BURN ${x.toFixed(1)} m/s`, 'info');
    }
    if (ap.stage === 'LOI') {
      if (S.orb.eps > E) {
        burn(`LUNAR ORBIT INSERTION · ${S.apo > 1e8 ? 'CAPTURING' : km(S.apo) + ' km'}`, retro, 1);
        if (S.fuel[S.stage] <= 0) autoStage();
        return;
      }
      cutEngine();
      ap.stage = '';
      log(`LUNAR ORBIT ${km(S.apo)} × ${km(S.peri)} km`, 'ok');
      toast('🌙 IN LUNAR ORBIT!', 'good');
      sound('success');
      return;
    }
    const vp = Math.sqrt(2 * (S.orb.eps + b.GM / (b.R + S.peri)));
    const tb = burnTime(vp - Math.sqrt(b.GM / (b.R + 105e3)));
    const t = toPeri();
    if (t <= tb / 2 + 1 && S.alt < 3e6 || t < 0) {
      ap.stage = 'LOI';
      log('LUNAR ORBIT INSERTION BURN', 'ok');
      return;
    }
    coast(`APPROACHING THE MOON · ${km(S.alt)} km`, t - tb / 2 - 25, t < tb / 2 + 40 ? retro : proDeg());
  }

  function moonLand(dt, g, r, mass) {
    const ap = S.ap;
    const F = stg().thrust * working();
    const d = S.vx < 0 ? -1 : 1;
    const vx = Math.abs(S.vx);
    const face = p => d > 0 ? p : 180 - p;
    if (ap.stage !== 'PDI' && ap.stage !== 'FINAL') {
      if (S.apo > 1e6 || S.orb.eps >= 0 || ap.stage === 'LOI') return loi();
      if (S.peri > 17000) {
        const w = ap.stage === 'DOI' || S.stage > 2;
        if (S.stage < 3) {
          dropTo(3);
          return;
        }
        if (w && ap.stage !== 'DOI') {
          ap.stage = 'DOI';
          log('DESCENT ORBIT INSERTION', 'info');
        }
        burn(`LOWERING ORBIT · ${km(S.peri)} km`, retroDeg(), 0.15);
        return;
      }
      const t = toPeri();
      if (S.alt > 19000 && t > 25 && S.vy <= 5 || S.alt > 19000 && S.vy > 5) {
        coast(
          `COASTING DOWN · ${(S.alt / 1000).toFixed(1)} km`, Math.max(1, (S.vy > 5 ? t : t - 25)),
          S.vy <= 5 && t < 110 ? face(180) : null
        );
        return;
      }
      ap.stage = S.alt < 250 && vx < 15 ? 'FINAL' : 'PDI';
      log('POWERED DESCENT — ENGINE START', 'ok');
    }
    if (S.stage < 3) dropTo(3);
    if (!S.gear && S.alt < 14000 && hasLegs()) {
      S.gear = true;
      log('LANDING LEGS DOWN & LOCKED', 'info');
      sound('gear');
    }
    if (S.alt < 11000) {
      once('1202', () => {
        log('1202 PROGRAM ALARM!', 'warn');
        log('EZ CONTROL: "We\'re GO on that alarm!"', 'ok');
        sound('apdisc');
      });
    }
    if (ap.stage === 'PDI') {
      const ah = Math.min(3.7, 0.72 * F / mass);
      const t = Math.max(6, vx / ah);
      const ax = vx / t;
      const ay = 6 * (140 - S.alt) / (t * t) - (4 * S.vy + 2 * -5) / t + g - S.vx * S.vx / r;
      S.apPitch = face(180 - Math.atan2(Math.max(-0.3 * ax, ay), ax) * R2D);
      S.throttle = Math.abs(wrap(S.apPitch - S.pitch)) < 20 ? clamp(Math.hypot(ax, ay) * mass / F, 0, 1) : 0;
      ensureEngine();
      ap.sub = `POWERED DESCENT · ${(S.alt / 1000).toFixed(1)} km · ${vx.toFixed(0)} m/s`;
      if (vx < 16) {
        ap.stage = 'FINAL';
        log('FINAL DESCENT — PICKING A SMOOTH SPOT', 'ok');
      }
      return;
    }
    finalDescent(g, mass, F);
  }

  function finalDescent(g, mass, F) {
    const ap = S.ap;
    const des = S.alt > 250 ? -25 : -clamp(S.alt * 0.1, 1.2, 12);
    const ay = Math.max(0.35, (des - S.vy) * 1.2 + g);
    const ax = clamp(-S.vx * 0.35, -1.2, 1.2);
    S.apPitch = 90 - clamp(Math.atan2(ax, Math.max(0.6, ay)) * R2D, -28, 28);
    S.throttle = clamp(Math.hypot(ax, ay) * mass / F, 0, 1);
    ensureEngine();
    if (S.alt < 60) once('60ft' + S.body, () => log('60 METRES… PICKING UP SOME DUST', 'info'));
    ap.sub = `FINAL DESCENT · ${S.alt.toFixed(0)} m · ${Math.abs(S.vy).toFixed(1)} m/s`;
  }

  /* Moon trip home */
  function tei() {
    const ap = S.ap, vinf = 880, E = vinf * vinf / 2;
    if (ap.stage === 'TEI') {
      if (S.orb.eps < E && S.fuel[S.stage] > 0) {
        burn(`TRANS-EARTH INJECTION · ${speed().toFixed(0)} m/s`, proDeg(), 1);
        return;
      }
      cutEngine();
      ap.stage = 'OUT';
      S.pred = flightPath(cart());
      log('TEI COMPLETE — HEADING HOME TO EARTH!', 'ok');
      toast('🌍 HEADING HOME!', 'good');
      sound('success');
      return;
    }
    if (ap.stage !== 'TWAIT') {
      if (S.stage < 3) dropTo(3);
      const p0 = cart();
      const q = simBurn(p0, E).p;
      const n = S.vx / (B().R + S.alt);
      const sg = Math.sign(n);
      const e0 = x => {
        const s = rot(q, x * sg);
        s.t = q.t + x / Math.abs(n);
        return toSOI(s);
      };
      const err = x => {
        const e = e0(x);
        return e ? ang(e) - hWant(en(e), BODY.EARTH.R + ENTRY_PERI, BODY.EARTH.GM) : NaN;
      };
      let best = null, pa = 0.05, pf = err(pa);
      for (let i = 1; i <= 100; i++) {
        const a = 0.05 + i * TAU / 100, f = err(a);
        if (isFinite(f) && isFinite(pf) && f * pf < 0) {
          let lo = pa, hi = a, fl = pf;
          for (let k = 0; k < 22; k++) {
            const m = (lo + hi) / 2, fm = err(m);
            if (fm * fl > 0) {
              lo = m;
              fl = fm;
            } else {
              hi = m;
            }
          }
          const x = (lo + hi) / 2;
          const e = e0(x);
          const rr = Math.hypot(e.x, e.y);
          const vr = (e.x * e.u + e.y * e.v) / rr;
          const tt = tPeri(rr, vr, ang(e), en(e), BODY.EARTH.GM);
          if (Math.abs(err(x)) < 1e10 && (!best || tt < best.tt)) best = { x, tt };
        }
        pa = a;
        pf = f;
      }
      ap.tBurn = S.time + (best ? best.x / Math.abs(n) : 1);
      ap.stage = 'TWAIT';
      log(`HOME WINDOW IN ${dur(ap.tBurn - S.time)}`, 'info');
    }
    const w = ap.tBurn - S.time;
    coast(`WAITING FOR HOME WINDOW · ${dur(w)}`, w);
    if (w <= 0.02) {
      ap.stage = 'TEI';
      log('GO FOR TRANS-EARTH INJECTION', 'ok');
    }
  }

  const ENTRY_PERI = 46000;

  function cruiseHome() {
    const t = toPeri();
    if (S.orb.eps > 0 && S.vy > 0) {
      coast(`LEAVING EARTH · ${km(S.alt)} km`, soiEta());
      return;
    }
    if (!S.flags.tcc1) {
      S.flags.tcc1 = 1;
      const x = trimPeri(ENTRY_PERI, 1);
      log(`MID-COURSE CORRECTION · ${x.toFixed(1)} m/s`, 'info');
      return;
    }
    if (!rcsBusy() && !S.flags.pred3) {
      S.flags.pred3 = 1;
      S.pred = flightPath(cart());
    }
    if (S.vy < 0 && S.alt < 6e7 && !S.flags.tcc2) {
      S.flags.tcc2 = 1;
      trimPeri(ENTRY_PERI, 1);
      return;
    }
    coast(
      `COASTING HOME · ${km(S.alt)} km to go`,
      Math.max(
        1,
        S.alt > 7e7
          ? Math.max(t - 20000, t * 0.3) * 0.95
          : Math.max(1, (S.alt - 195000) / Math.max(100, -S.vy))
      )
    );
  }

  function comeHome(dt, g, r, mass) {
    const ap = S.ap;
    if (S.body === 'MOON') {
      if (S.done === 'LANDED' || S.alt < 10 && S.vy >= 0 && ap.stage !== 'ORBIT') {
        if (V.reuse && !S.ready && S.fuel[3] < 60000) {
          if (!S.wait) startWait(0, 'HOME');
          return;
        }
        if (S.stage === 3 && !V.reuse) stageSep();
        ap.dir = -1;
        ap.stage = 'UP';
        S.gear = false;
        S.apPitch = 90;
        S.throttle = 1;
        if (S.sepT <= 0) ensureEngine();
        ap.sub = 'LUNAR LIFTOFF';
        return;
      }
      S.ready = false;
      if (ap.stage === 'OUT' || ap.stage !== 'TEI' && S.orb.eps >= 0 && S.vy > 0) {
        coast(`LEAVING THE MOON · ${km(S.alt)} km`, Math.max(60, (SOI - S.alt) / 1200));
        return;
      }
      if (['UP', 'COAST', 'CIRC'].includes(ap.stage) || S.peri < 9000 && ap.stage !== 'TEI' && S.apo < 1e6) {
        if (ap.stage === '') ap.dir = S.vx < 0 ? -1 : 1;
        if (ascend(60e3, dt, g, r, mass)) {
          cutEngine();
          ap.stage = '';
          S.peri < 9000 || log(`BACK IN LUNAR ORBIT ${km(S.apo)} × ${km(S.peri)} km`, 'ok');
        }
        return;
      }
      if (ap.stage === 'TEI' || ap.stage === 'TWAIT') return tei();
      if (S.orb.eps >= 0 || S.apo > 1e6 || ap.stage === 'LOI') return loi();
      return tei();
    }
    if (S.body === 'MARS') {
      if (S.done === 'LANDED' || S.alt < 10 && S.vy >= 0 && ap.stage !== 'ORBIT') {
        if (!S.ready) {
          if (!S.wait) startWait(windowDays('MARS', 'EARTH', S.time), 'HOME');
          return;
        }
        ap.dir = 1;
        ap.stage = 'UP';
        S.gear = false;
        S.apPitch = 90;
        S.throttle = 1;
        ensureEngine();
        ap.sub = 'LIFTOFF FROM MARS';
        return;
      }
      S.ready = false;
      if (S.orb.eps >= 0 && S.vy < 0 || S.flags.mentry && S.vy < 0 && S.peri < 60000 && ap.stage === '') {
        return marsLand(dt, g, r, mass);
      }
      if (ap.stage === 'XOUT' || !ap.stage.startsWith('X') && S.orb.eps >= 0) {
        coast(`LEAVING MARS · ${km(S.alt)} km`, soiEta());
        return;
      }
      if (['UP', 'COAST', 'CIRC'].includes(ap.stage) || S.peri < 90000 && !ap.stage.startsWith('X')) {
        if (ap.stage === '') ap.dir = 1;
        if (ascend(200e3, dt, g, r, mass)) {
          cutEngine();
          ap.stage = 'XPLAN';
          log(`IN MARS ORBIT ${km(S.apo)} × ${km(S.peri)} km`, 'ok');
        }
        return;
      }
      return eject('EARTH');
    }
    if (S.body === 'SUN') return cruiseSun('EARTH');
    if (S.docked) {
      undock();
      ap.stage = 'BACK';
    }
    if (ap.stage === 'BACK') {
      if (nearStation() && docking().d < 150) {
        cutEngine();
        S.apPitch = 0;
        flyTo(170, 0, 2.5);
        ap.sub = `BACKING AWAY · ${docking().d.toFixed(0)} m`;
        return;
      }
      ap.stage = '';
    }
    if (S.apo > 1e8 && S.alt > 200000) return cruiseHome();
    const want = isShuttle() ? 35000 : 45000;
    if (S.alt > 125000 && S.peri > want + (ap.stage === 'DEORBIT' ? 0 : 15000)) {
      if (ap.stage !== 'DEORBIT') {
        ap.stage = 'DEORBIT';
        if (S.bay) {
          S.bay = S.arm = false;
          log('PAYLOAD BAY DOORS CLOSED & LATCHED (AUTO)', 'info');
        }
        if (isShuttle() && S.stage === 0) stageSep();
        log('DEORBIT BURN', 'ok');
      }
      const p = retroDeg();
      if (!stg().thrust || S.fuel[S.stage] <= 0) {
        if (!S.rcs) S.rcs = { x: -Math.sign(S.vx) * 20, y: 0 };
        ap.sub = 'DEORBIT ON THRUSTERS';
        S.apPitch = p;
      } else {
        burn(
          aligned(p) ? `DEORBIT BURN · periapsis ${km(S.peri)} km` : 'TURNING AROUND — TAIL FIRST', p,
          Math.min(1, 1.0 * G0 * mass / stg().thrust)
        );
      }
      return;
    }
    if (!V.flop || S.alt > 100000) cutEngine();
    if (ap.stage === 'DEORBIT') {
      ap.stage = 'ENTRY';
      log('DEORBIT BURN COMPLETE', 'ok');
    }
    entry(dt, g, mass);
  }

  /* re-entry: steer the lift to hold a gentle, steady deceleration */
  function entrySteer(aD, CD, A, LD, g, mass) {
    const v = Math.max(50, speed());
    const r = B().R + S.alt;
    const b = B();
    const rho = 2 * mass * aD / (CD * A * v * v);
    const hR = Math.max(S.body === 'MARS' ? 7000 : -1e9, -b.H * Math.log(rho / b.rho0));
    const vc = clamp((hR - S.alt) / 22, -260, 60) - (hR > 7000 || S.body === 'EARTH' ? 2 * b.H * aD / v : 0);
    const D = S.q * CD * A / mass;
    const L = D * LD;
    let c = L > 0.3
      ? clamp(((vc - S.vy) * 0.12 + g - S.vx * S.vx / r) / L, -1, 1)
      : (S.vx * S.vx / r > g * 1.05 ? -1 : 1);
    const side = Math.floor(S.time / 70) % 2 ? 1 : -1;
    return side * Math.acos(c) * R2D;
  }

  function entry(dt, g, mass) {
    const ap = S.ap, v = speed();
    S.apRoll = 0;
    if (!S.sys.shield && S.alt < 300000 && v > 1500) {
      S.sys.shield = true;
      log('HEAT SHIELD READY (AUTO)', 'info');
    }
    if (S.alt > 140000) {
      coast(
        'COASTING TO THE ATMOSPHERE',
        S.vy < 0 ? Math.min(toPeri() * 0.5, (S.alt - 132000) / Math.max(40, -S.vy)) : Math.max(20, toApo()),
        isShuttle() ? proDeg() + 40 : null
      );
      return;
    }
    if (isShuttle()) return glide(dt, g, mass);
    if (S.stage < last() || S.boost.on || S.tower) {
      if (S.sepT <= 0) stageSep();
      ap.sub = 'SEPARATING FOR RE-ENTRY';
      S.apPitch = proDeg();
      return;
    }
    if (V.flop) return bellyFlop(dt, g, mass);
    S.apPitch = v > 2 ? retroDeg() : 90;
    S.att = 'RETRO';
    if (v > 1200 && S.les <= 0) S.apRoll = entrySteer(v > 8000 ? 30 : 26, 1, 16, 0.32, g, mass);
    if (S.chute === 'STOWED' && S.alt < 7500 && v < 420 && S.vy < 0) deployChute();
    if (S.chute === 'OPEN') S.apPitch = 90;
    ap.sub = S.alt > 85000
      ? 'ENTRY INTERFACE'
      : v > 2500 ? 'RE-ENTRY — PLASMA BLACKOUT!'
      : S.chute === 'OPEN' ? 'UNDER PARACHUTES'
      : S.vy > 0 ? 'COASTING UP'
      : 'FALLING — CHUTES AT 7.5 km';
  }

  /* the ST-33 way down: fall belly first like a skydiver, flip upright at the last moment, land on the engines */
  function bellyFlop(dt, g, mass) {
    const ap = S.ap, v = speed(), F = stg().thrust * working();
    if (S.fuel[1] > 60000 && (S.abort || S.alt < 60000)) { // too heavy to land: get rid of the fuel
      S.fuel[1] = Math.max(60000, S.fuel[1] - 25000 * dt);
      once('dump', () => log('DUMPING FUEL — A FULL SHIP IS TOO HEAVY TO LAND', 'warn'));
      if (S.alt < 4000 && S.vy < 60) {
        S.apPitch = 90;
        S.throttle = 1;
        ensureEngine();
        ap.sub = 'CLIMBING WHILE DUMPING FUEL';
        return;
      }
    }
    if (!S.flags.flip) {
      cutEngine();
      S.apRoll = v > 1200 && S.vy < 100 ? entrySteer(22, 1, V.flop, 0.33, g, mass) : 0;
      S.apPitch = S.vy > 0 ? proDeg() : v > 1200 ? proDeg() + 62 : v > 400 ? proDeg() + 75 : 0;
      ap.sub = S.alt > 85000
        ? 'ENTRY INTERFACE — BELLY FIRST'
        : v > 2500 ? 'RE-ENTRY — PLASMA ALL AROUND!'
        : S.vy > 0 ? 'COASTING UP'
        : 'BELLY FLOP — FALLING LIKE A SKYDIVER';
      if (v < 500 && S.vy < 0) once('flop', () => log('BELLY FLOP — THE FLAPS STEER US DOWN', 'info'));
      if (S.vy < 0 && v < 600 && S.alt < v * v / 24 + v * 3.6 + 160) {
        S.flags.flip = 1;
        log('FLIP! — ENGINES LIT, STANDING UP', 'ok');
        sound('ignite');
      }
      return;
    }
    if (!S.gear) {
      S.gear = true;
      log('LANDING LEGS DOWN & LOCKED', 'info');
    }
    S.apRoll = 0;
    if (S.vy < -28 && S.alt > 60) {
      const a = v * v / (2 * Math.max(15, S.alt - 60)) + g;
      S.apPitch = retroDeg();
      S.throttle = Math.abs(wrap(S.apPitch - S.pitch)) < 35 ? clamp(a * mass / F, 0, 1) : 0.05;
      ensureEngine();
      ap.sub = `LANDING BURN · ${S.alt.toFixed(0)} m · ${v.toFixed(0)} m/s`;
      return;
    }
    finalDescent(g, mass, F);
  }

  function glide(dt, g, mass) {
    const ap = S.ap, v = speed(), gam = Math.atan2(S.vy, S.vx), A = V.wing;
    if (S.boost.on && S.boost.fuel > 0) {
      ap.sub = 'RIDING OUT THE SOLID BOOSTERS';
      S.apPitch = S.alt < 900 ? 90 : 90 - 90 * Math.pow(clamp((S.alt - 900) / 82000, 0, 1), 0.46);
      S.throttle = 0.7;
      ensureEngine();
      return;
    }
    cutEngine();
    if (S.stage === 0) {
      if (S.sepT <= 0) stageSep();
      return;
    }
    if (v > 900) {
      const al = (v > 3200 ? 40 : 14 + 26 * (v - 900) / 2300) * D2R;
      S.apPitch = (gam + al) * R2D;
      S.apRoll = entrySteer(v > 3000 ? 9 : 7, wingCD(al), A, wingCL(al) / wingCD(al), g, mass);
      if (v < 2500) S.apRoll = clamp(S.apRoll, -60, 60);
      if (Math.abs(S.apRoll) > 30) {
        once('sturn', () => log('ROLLING INTO S-TURNS TO BLEED OFF SPEED', 'info'));
      }
      ap.sub = S.alt > 95000
        ? 'ENTRY INTERFACE — NOSE UP 40°'
        : v > 3500 ? 'RE-ENTRY — PLASMA BLACKOUT!'
        : 'S-TURNS · SLOWING DOWN';
      return;
    }
    once('taem', () => log('SUBSONIC SOON — LINING UP WITH THE RUNWAY', 'info'));
    const q = Math.max(200, S.q), eas = Math.sqrt(2 * q / 1.225);
    let vc;
    const fl = S.alt < (S.vy * S.vy - 1) / 4.8 + 15 || S.flags.flare;
    if (!fl) {
      vc = v * Math.sin(clamp(-16 - (150 - eas) * 0.25, -32, -5) * D2R);
    } else {
      vc = -Math.sqrt(1.2 + 4.4 * S.alt);
      once('flare', () => log('FLARE — NOSE UP', 'info'));
    }
    const n = clamp((vc - S.vy) * (fl ? 1.6 : 0.35) + g * Math.cos(gam), 0, 22);
    const cl = clamp(n * mass / (q * A), 0, 0.75);
    const al = 0.5 * Math.asin(clamp(2 * cl / 2.4, 0, 1));
    S.apPitch = (gam + al) * R2D;
    if (S.alt < 130 && !S.gear) {
      S.gear = true;
      log('LANDING GEAR DOWN & LOCKED (AUTO)', 'info');
      sound('gear');
    }
    ap.sub = !fl ? `FINAL APPROACH · ${(S.alt / 1000).toFixed(1)} km` : 'FLARE — ALMOST HOME!';
  }

  function autopilot(dt, g, r, mass) {
    const ap = S.ap, v = speed(), Fmax = stg().thrust * working();
    S.apPitch = null;
    S.apRoll = null;
    ap.eta = 0;
    if (S.rollout) {
      ap.sub = 'ROLLING OUT — BRAKING';
      if (S.chute === 'STOWED' && S.vx < 95) deployChute();
      S.airbrake = true;
      return;
    }
    if (S.done === 'LANDED' &&
      !(S.body !== 'EARTH' && (ap.mode === 'HOME' || ap.mode === 'MARS' && S.body === 'MOON'))) {
      ap.sub = 'LANDED — AP STANDBY';
      return;
    }
    if (!S.launched) {
      ap.sub = S.cd !== null ? 'READY — WAITING FOR LIFTOFF' : 'ARMED — START THE COUNTDOWN';
      return;
    }
    if (rcsBusy()) {
      S.engine = false;
      S.apPitch = proDeg();
      ap.sub = 'TRIM BURN — SMALL THRUSTERS';
      return;
    }
    if (ap.mode === 'ASCENT') {
      if (S.body !== 'EARTH') {
        ap.mode = 'HOME';
        return;
      }
      if (V.hop) return hop(dt, g, r, mass);
      if (ap.stage === '') {
        ap.dir = 1;
        ap.stage = S.peri > 100000 ? 'ORBIT' : 'UP';
      }
      if (ap.stage === 'ORBIT') {
        coast(`IN ORBIT ${km(S.apo)} × ${km(S.peri)} km`, 0);
        return;
      }
      if (ascend(ap.alt * 1000, dt, g, r, mass)) {
        cutEngine();
        ap.stage = 'ORBIT';
        orbitDone();
        if (V.cargo != null) dropTo(V.cargo);
      }
      return;
    }
    if (ap.mode === 'MOON') {
      if (S.body === 'MOON') return moonLand(dt, g, r, mass);
      if (ap.stage === 'TLI' || ap.stage === 'WAIT') return tli();
      if (S.apo > 3e8) return cruiseOut();
      if (ap.stage === 'TLI0' || S.peri > 100000 && ap.stage === '') return tli();
      ap.dir = 1;
      if (ap.stage === '') ap.stage = 'UP';
      if (ascend(185e3, dt, g, r, mass)) {
        cutEngine();
        ap.stage = 'TLI0';
        orbitDone();
      }
      return;
    }
    if (ap.mode === 'MARS') return toMars(dt, g, r, mass);
    if (ap.mode === 'DOCK') return toStation(dt, g, r, mass);
    if (ap.mode === 'HOME') return comeHome(dt, g, r, mass);
    if (ap.mode === 'ALT') {
      if (S.boost.on && S.boost.fuel <= 0) stageSep();
      const tgt = ap.alt * 1000, des = clamp((tgt - S.alt) * 0.04, -120, 120);
      S.apPitch = 90;
      const F = Fmax + (S.boost.on && S.boost.fuel > 0 ? V.boost.thrust : 0);
      const aNeed = g - S.vx * S.vx / r + (des - S.vy) * 0.9;
      S.throttle = F > 0 ? clamp(mass * aNeed / F, 0, 1) : 0;
      ensureEngine();
      if (S.fuel[S.stage] <= 0 && S.stage < 3) stageSep();
      ap.sub = `HOLDING ${ap.alt} km · ${Math.abs(S.alt - tgt) < 500 ? 'ON TARGET' : (S.alt < tgt ? 'CLIMBING' : 'DESCENDING')}`;
      return;
    }
    if (ap.mode === 'SPD') {
      const err = ap.spd - v;
      ap.i = clamp(ap.i + err * dt, -300, 1500);
      S.throttle = clamp(0.02 * err + 0.0008 * ap.i, 0, 1);
      if (S.throttle > 0.02) ensureEngine();
      ap.sub = `CRUISE ${ap.spd} m/s · now ${v.toFixed(0)}`;
    }
  }

  /* suborbital flight: straight up, cut the engine when we are fast enough, float, and fall back under parachutes */
  function hop(dt, g, r, mass) {
    const ap = S.ap, top = S.alt + S.vy * S.vy / (2 * g);
    if (S.stage === 0 && S.vy >= 0 && S.fuel[0] > 0 && top < ap.alt * 1000 && ap.stage !== 'FLOAT') {
      S.apPitch = S.alt < 500 ? 90 : 89.5; // lean out over the sea a little
      S.throttle = Math.min(1, V.glim * G0 * mass / stg().thrust);
      ensureEngine();
      ap.sub = `CLIMBING · WILL REACH ${km(top)} km`;
      return;
    }
    if (ap.stage !== 'FLOAT') {
      ap.stage = 'FLOAT';
      cutEngine();
      log('ENGINE CUTOFF — NOW WE COAST UP TO SPACE', 'ok');
    }
    if (S.stage === 0) {
      S.apPitch = 90;
      ap.sub = 'COASTING UP';
      if (S.alt < 50000 && S.vy > 0) return;
      stageSep();
      log('THE BOOSTER FLIES HOME TO LAND BY ITSELF', 'info');
      return;
    }
    if (S.alt > 80000) {
      once('float', () => {
        log('WEIGHTLESS! UNBUCKLE AND FLOAT AROUND THE CABIN', 'ok');
        toast('You are weightless for about 3 minutes!', 'good');
      });
      S.apPitch = 90;
      ap.sub = S.vy > 0 ? `FLOATING UP · ${km(S.alt)} km` : `FLOATING DOWN · ${km(S.alt)} km`;
      return;
    }
    entry(dt, g, mass);
  }

  function orbitDone() {
    orbitCalc();
    log(`ORBIT ACHIEVED! ${km(S.apo)} × ${km(S.peri)} km`, 'ok');
    sound('success');
    toast('🛰️ ORBIT ACHIEVED — GO EZ SPACE!', 'good');
  }

  /* ---------- touchdown ---------- */
  function touchdown() {
    const vz = -S.vy, vh = Math.abs(S.vx), moon = S.body !== 'EARTH';
    S.alt = 0;
    const lose = () => {
      S.done = 'LOST';
      S.engine = false;
      S.boost.lit = false;
      S.ap.on = false;
      S.events.push({ t: 'lost', vz, vh });
      log(`RUD — RAPID UNSCHEDULED DISASSEMBLY at ${Math.hypot(vz, vh).toFixed(0)} m/s`, 'bad');
      sound('boom');
    };
    if (orbiter()) {
      if (vz <= 9 && S.vx > 0 && S.vx < 190) {
        S.rollout = true;
        S.vy = 0;
        cutEngine();
        S.runway = S.phi;
        S.events.push({ t: 'land', vz, vh });
        S.landV = vz;
        log(
          S.gear ? `MAIN GEAR TOUCHDOWN — ${vh.toFixed(0)} m/s` : 'BELLY LANDING! SPARKS EVERYWHERE!',
          S.gear ? 'ok' : 'warn'
        );
        sound('gear');
        if (!S.ap.on) toast('Now brake! DRAG CHUTE + RETRO', 'good');
      } else {
        lose();
      }
      return;
    }
    const lim = S.chute === 'OPEN' ? 13 : moon ? (S.gear ? 8 : 4) : S.gear ? 15 : 7;
    const tip = moon && Math.abs(S.pitch - 90) > 45;
    if (vz <= lim && vh <= (moon ? 10 : 30) && !tip && !isShuttle()) {
      landed(vz, vh);
    } else {
      lose();
    }
  }

  function landed(vz, vh) {
    const moon = S.body === 'MOON', mars = S.body === 'MARS';
    if (!S.worlds.includes(S.body)) S.worlds.push(S.body);
    S.wait = null;
    S.ready = false;
    S.done = 'LANDED';
    cutEngine();
    S.abort = false;
    S.rollout = false;
    if (S.ap.on) {
      S.ap.on = false;
      S.apPitch = null;
      S.apRoll = null;
    }
    S.events.push({ t: 'land', vz, vh });
    S.landV = vz;
    S.vy = 0;
    S.vx = 0;
    sound('success');
    if (mars) {
      S.marsVisited = true;
      S.ap.mode = 'HOME';
      S.ap.stage = '';
      log('TOUCHDOWN CONFIRMED — WE ARE SAFE ON MARS!', 'ok');
      log(
        `"EZ CONTROL, THE ${V.short} IS ON THE RED PLANET!" (message takes ${lightMin()} min to reach Earth)`,
        'ok'
      );
    } else if (moon) {
      S.moonVisited = true;
      S.ap.mode = S.mission === 'TOUR' && !S.marsVisited ? 'MARS' : 'HOME';
      S.ap.stage = '';
      log('CONTACT LIGHT! ENGINE STOP.', 'ok');
      log(`"EZ CONTROL, TRANQUILITY BASE HERE — THE ${V.short} HAS LANDED!"`, 'ok');
    } else if (isShuttle()) {
      log(`WHEELS STOP — WELCOME HOME, ${V.short}!`, 'ok');
    } else {
      log(
        S.stage === last() && !V.flop
          ? `SPLASHDOWN at ${vz.toFixed(1)} m/s — WELCOME HOME!`
          : `TOUCHDOWN at ${vz.toFixed(1)} m/s — THE ${V.short} HAS LANDED!`, 'ok'
      );
    }
  }

  const lightMin = () => Math.max(1, Math.round(dist('EARTH') / 2.998e8 / 60));

  /* ---------- slow-changing systems ---------- */
  function systems(dt, rho, v, q) {
    const st = stg(), tf = S.thrustFrac;
    for (let i = 0; i < S.temps.length; i++) {
      let tgt = 15, tau = 20;
      if (S.preheat && S.sys.fuel && S.sys.avionics && S.stage === 0) {
        tgt = 660 + i * 7;
        tau = 2.2 + i * 0.35;
      }
      if (S.engine && S.engOK[i] && tf > 0) {
        tgt = 640 + S.throttle * 300 + (S.sys.cool ? S.fault && S.fault.k === 'PUMP' ? 110 : 0 : 420);
        tau = 3;
      }
      S.temps[i] += (tgt - S.temps[i]) * (1 - Math.exp(-dt / tau));
      const lbl = st.labels[i];
      if (S.temps[i] > 1100 && S.engOK[i]) {
        S.engOK[i] = false;
        log(`${lbl} AUTO-SHUTDOWN — OVERTEMP! Turn on COOLANT`, 'bad');
        sound('alarm');
        toast(`${lbl} overheated! Turn on COOLANT`, 'bad');
      }
      if (!S.engOK[i] && S.temps[i] < 700 && i !== broken()) {
        S.engOK[i] = true;
        log(`${lbl} COOLED — BACK ONLINE`, 'ok');
      }
    }
    const H = Math.sqrt(rho) * v * v * v, hullT = 15 + H / 1e10 * 3300 * (S.sys.shield ? 0.55 : 1);
    S.hull += (hullT - S.hull) * (1 - Math.exp(-dt / 6));
    const amb = S.body === 'EARTH'
      ? 101.3 * Math.exp(-S.alt / 8500)
      : S.body === 'MARS' ? 0.6 * Math.exp(-S.alt / 11100)
      : 0;
    S.cabin += ((S.sys.o2 ? S.fault && S.fault.k === 'AIR' ? 66 : 101.3 : amb) - S.cabin) * (1 - Math.exp(-dt / (S.sys.o2 ? S.fault && S.fault.k === 'AIR' ? 15 : 6 : 60)));
    if (S.launched && !S.done) {
      if (S.body === 'EARTH') {
        if (q > S.maxQ) {
          S.maxQ = q;
        } else if (S.maxQ > 15000 && q < S.maxQ * 0.97) {
          once('maxqpass', () => log(`MAX-Q PASSED (${(S.maxQ / 1000).toFixed(1)} kPa)`, 'info'));
        }
        if (v > 343 && S.alt < 20000) {
          once('mach1', () => {
            log('SUPERSONIC — MACH 1!', 'info');
            sound('boomlet');
          });
        }
        if (S.alt > 400 && isShuttle()) {
          once('rollp', () => {
            log('ROLL PROGRAM — FLYING UPSIDE DOWN UNDER THE TANK', 'info');
            log('EZ CONTROL: "Roger roll, ER-47."', 'ok');
          });
        }
        if (S.alt > 100000) {
          once('karman', () => {
            log('CROSSED THE KÁRMÁN LINE — WELCOME TO SPACE!', 'ok');
            toast('✨ YOU ARE IN SPACE! (100 km)', 'good');
            sound('success');
          });
        }
      }
      S.maxG = Math.max(S.maxG, S.g);
      if (S.body === 'EARTH') S.maxAlt = Math.max(S.maxAlt, S.alt);
      S.maxV = Math.max(S.maxV, v);
    }
    if (S.catchT && S.time > S.catchT) {
      S.catchT = 0;
      log('THE TOWER ARMS CAUGHT THE BOOSTER! IT CAN FLY AGAIN', 'ok');
      if (!S.done) toast('🦾 The tower caught the booster!', 'good');
    }
    S.trailT += dt;
    const every = S.body === 'SUN' ? 1e9 : S.alt > 1e7 ? 600 : S.alt > 150000 ? 10 : 1;
    if (S.body === 'SUN') {
      const p = cart(), l = S.helio[S.helio.length - 1];
      if (!l || Math.hypot(l[0] - p.x, l[1] - p.y) > 2e9) S.helio.push([p.x, p.y]);
    }
    if (S.launched && S.trailT >= every && !S.done) {
      S.trailT = 0;
      S.trail.push([S.phi, S.alt, S.body]);
      if (S.trail.length > 4000) S.trail.shift();
      if (S.body === 'MOON' || S.body === 'EARTH' && S.alt > 2e6 && S.alt < 1e9) {
        const p = cart();
        const m = S.body === 'MOON' ? moonState(S.time) : { x: 0, y: 0 };
        const X = p.x + m.x;
        const Y = p.y + m.y;
        const l = S.far[S.far.length - 1];
        if (!l || Math.hypot(l[0] - X, l[1] - Y) > 2e6) S.far.push([X, Y]);
      }
    }
    if (S.apDiscT > 0) S.apDiscT -= dt;
  }

  function bodyChanged() {
    S.flag = false;
    S.trail.length = 0;
    if (S.body === 'SUN') {
      log('INTERPLANETARY SPACE — NOW ORBITING THE SUN', 'ok');
      toast('☀️ You are orbiting the Sun!', 'good');
      S.ap.tFix = S.time + DAY;
      S.noMoon = true;
      S.flags.tcc1 = S.flags.tcc2 = 0;
    } else if (S.body === 'MARS') {
      log('MARS IS PULLING US IN!', 'ok');
      toast('🔴 Mars dead ahead!', 'good');
      S.flags.mt1 = S.flags.mt2 = S.flags.mburn = S.flags.mentry = 0;
    } else if (S.body === 'MOON') {
      log('ENTERING THE MOON\'S GRAVITY', 'ok');
      toast('🌙 The Moon is pulling you in!', 'good');
    } else {
      log(
        S.vy > 0
          ? 'LEAVING THE MOON BEHIND'
          : S.noMoon ? 'EARTH IS PULLING US HOME!'
          : 'BACK IN EARTH\'S GRAVITY', 'ok'
      );
      S.flags.tcc1 = S.flags.tcc2 = 0;
    }
    S.flags.loiTrim = 0;
  }

  /* ---------- countdown ---------- */
  function countdown(dt) {
    if (!S.cdHold && firstNoGo()) {
      S.cdHold = true;
      S.engine = false;
      log(`AUTO HOLD — ${firstNoGo()} NO-GO`, 'warn');
      sound('apdisc');
    }
    if (!S.cdHold) {
      const prev = Math.ceil(S.cd);
      S.cd -= dt;
      const now = Math.ceil(S.cd);
      if (now !== prev && now >= 0) {
        sound('tick', now);
        if (isShuttle() && now === 6) {
          log('MAIN ENGINE START — THREE AT 100%', 'info');
          sound('ignite');
          S.engine = true;
          S.throttle = 1;
        }
        if (!isShuttle() && now === 3) log('IGNITION SEQUENCE START', 'info');
        if (now === 1) log('…ALL ENGINES RUNNING', 'info');
      }
      if (S.cd <= 0) {
        S.cd = null;
        S.met = 0;
        if (S.ap.mode === 'DOCK') { // we wait for the moment the station's orbit lines up
          S.sta0 = S.phi + V.lead - STA_W * S.time;
          log('LAUNCH WINDOW — THE STATION IS PASSING OVERHEAD', 'info');
        }
        S.engine = true;
        S.boost.lit = true;
        S.preheat = false;
        if (S.throttle < 0.05) S.throttle = 1;
        log(isShuttle() ? 'SOLID BOOSTER IGNITION — LIFTOFF COMMIT' : 'T-0 — LIFTOFF COMMIT', 'ok');
        sound('ignite');
      }
    }
  }

  /* ---------- main step (powered, atmospheric or ground) ---------- */
  function step(dt) {
    if (!S || S.done === 'LOST') return;
    S.time += dt;
    lag = dt;
    if (S.rover) roverStep(dt);
    if (S.cd !== null && !S.launched) countdown(dt);
    if (S.met !== null) S.met += dt;
    if (S.sepT > 0) S.sepT -= dt;
    const b = B(), r = b.R + S.alt, g = b.GM / (r * r), mass = massNow();
    S.mass = mass;
    if (S.engine && !S.sys.fuel) {
      S.engine = false;
      log('FLAMEOUT — FUEL PUMPS OFFLINE', 'bad');
    }
    if (S.engine && S.fuel[S.stage] <= 0) {
      S.engine = false;
      if (!S.ap.on) {
        log(`${stg().name} PROPELLANT DEPLETED`, 'warn');
        if (S.stage < last()) toast(`${stg().name} is empty — STAGE SEP!`, '');
      }
    }
    S.prox = null;
    if (S.ap.on && !S.sys.avionics) apOff('AVIONICS OFFLINE');
    if (S.ap.on) {
      autopilot(dt, g, r, mass);
    } else if (S.abort && !S.rollout) {
      S.ap.eta = 0;
      entry(dt, g, mass);
    } else {
      S.apPitch = null;
      S.apRoll = null;
    }
    if (S.ebrake > 0) {
      S.ebrake -= dt;
      cutEngine();
    }
    attitude(dt);
    if (S.docked) {
      lag = 0;
      setRel(0, 0, 0, 0);
      S.engine = S.retroOn = false;
      S.thrustFrac = S.boostFrac = S.q = S.g = 0;
      systems(dt, 0, speed(), 0);
      orbitCalc();
      return;
    }
    if (!S.ap.on && !S.abort && !S.engine && nearStation()) handDock();
    const st = stg(), v = speed(), th = S.pitch * D2R, m = massNow();
    const tf = S.engine && S.sepT <= 0 ? S.throttle * working() : 0;
    S.thrustFrac = tf;
    let F = st.thrust * tf;
    S.fuel[S.stage] = Math.max(0, S.fuel[S.stage] - F / (st.isp * G0) * dt);
    S.boostFrac = 0;
    if (S.boost.on && S.boost.lit && S.boost.fuel > 0) {
      const bf = V.boost.solid ? 1 : tf;
      S.boostFrac = bf;
      F += V.boost.thrust * bf;
      S.boost.fuel = Math.max(0, S.boost.fuel - V.boost.thrust * bf / (V.boost.isp * G0) * dt);
      if (S.boost.fuel <= 0) {
        log(`${V.boost.name} BURNOUT`, 'info');
        if (!S.ap.on) toast('Boosters are empty — STAGE SEP!', '');
      }
    }
    let ax = F * Math.cos(th) / m, ay = F * Math.sin(th) / m;
    if (S.les > 0) {
      S.les -= dt;
      ax += 55 * Math.cos(th) * 0.5 + (S.padAbort ? 30 : 12); // from the pad, lean well out over the sea
      ay += 55;
    }
    if (S.rcs) {
      const n = Math.hypot(S.rcs.x, S.rcs.y), k = Math.min(1, RCS_A * dt / n);
      ax += S.rcs.x * k / dt;
      ay += S.rcs.y * k / dt;
      S.fuel[S.stage] = Math.max(0, S.fuel[S.stage] - m * n * k / (290 * G0));
      S.rcs.x *= 1 - k;
      S.rcs.y *= 1 - k;
      if (k >= 1) S.rcs = null;
    }
    if (S.prox) {
      ax += S.prox.x;
      ay += S.prox.y;
    }
    S.retroOn = !S.prox && (S.retro || S.ebrake > 0) && S.sys.fuel && S.fuel[S.stage] > 0 && v > 0.3 && S.launched &&
      !S.done && !S.rollout;
    if (S.retroOn) {
      const a = Math.min(4, RETRO_F / m);
      ax -= a * S.vx / v;
      ay -= a * S.vy / v;
      S.fuel[S.stage] = Math.max(0, S.fuel[S.stage] - a * m / (RETRO_ISP * G0) * dt);
    }
    const rho = b.rho0 && S.alt < 150000 ? b.rho0 * Math.exp(-S.alt / b.H) : 0, q = 0.5 * rho * v * v;
    S.q = q;
    if (S.rollout) {
      let d = 0.6 + (S.gear ? 0 : 3) + (S.airbrake ? 0.8 : 0) +
        (S.retro || S.ebrake > 0 || S.ap.on || S.abort ? 2.6 : 0) +
        (S.chute === 'OPEN' ? q * 45 / m * 2 : 0) + q * V.wing * 0.06 / m;
      S.vx -= d * dt;
      S.phi += S.vx / b.R * dt;
      S.vy = 0;
      S.g = d / G0;
      if (S.vx <= 0.3) {
        S.vx = 0;
        landed(S.landV, 0);
      }
      orbitCalc();
      systems(dt, rho, v, q);
      return;
    }
    if (S.chute === 'OPEN' && S.alt < 1800 && !S.flags.mains && !isShuttle()) {
      S.flags.mains = 1;
      log('THREE GOOD MAIN PARACHUTES!', 'ok');
      sound('chute');
    }
    let { D, L } = aero(q, v);
    if (S.chute === 'OPEN') D += Math.min(q * (S.alt > 1800 ? 0.03 : 0.25) * m, CHUTE_MAXG * m * G0);
    if (v > 0.01) {
      ax -= (D * S.vx + L * S.vy) / v / m;
      ay -= (D * S.vy - L * S.vx) / v / m;
    }
    S.g = Math.hypot(ax, ay) / G0;
    ay += -g + S.vx * S.vx / r;
    ax += -S.vx * S.vy / r;
    S.vx += ax * dt;
    S.vy += ay * dt;
    S.alt += S.vy * dt;
    S.phi += S.vx / r * dt;
    lag = 0;
    if (S.prox && S.alt > 1e5) contact();
    const onSurf = !S.launched || S.done === 'LANDED';
    if (S.alt <= 0) {
      if (onSurf) {
        S.alt = 0;
        if (S.vy < 0) S.vy = 0;
        S.vx *= Math.max(0, 1 - 3 * dt);
        S.g = g / G0;
      } else {
        touchdown();
      }
    }
    if (!S.launched && S.alt > 2) {
      S.launched = true;
      log('LIFTOFF! WE HAVE LIFTOFF!', 'ok');
      sound('liftoff');
      toast('🚀 LIFTOFF!', 'good');
    }
    if (S.done === 'LANDED' && S.alt > 2) {
      S.done = null;
      S.flags.loiTrim = 0;
      S.flags.mburn = S.flags.mentry = S.flags.mt1 = S.flags.mt2 = 0;
      log(
        S.body === 'MOON'
          ? 'LIFTOFF FROM THE MOON!'
          : S.body === 'MARS' ? 'LIFTOFF FROM MARS!'
          : 'LIFTOFF — HOP!', 'ok'
      );
    }
    systems(dt, rho, v, q);
    if (S.launched && S.alt > 1e6) {
      const p = cart();
      if (soi(p)) {
        uncart(p);
        bodyChanged();
      }
    }
    orbitCalc();
  }

  /* ---------- fast, exact coasting in space ---------- */
  function canCoast() {
    return S.launched && !S.done && !S.rollout && !S.docked && !S.prox && S.ap.stage !== 'NEAR' && !nearStation() &&
      S.alt > B().top + (S.body === 'MOON' ? 3000 : 0) &&
      S.thrustFrac === 0 && S.boostFrac === 0 && !S.rcs && !S.retro && S.ebrake <= 0 && S.sepT <= 0 &&
      S.les <= 0 && !S.joy.active && !(S.engine && S.throttle > 0);
  }

  function coastStep(h) {
    S.mass = massNow();
    S.q = 0;
    S.g = 0;
    S.retroOn = false;
    if (S.ap.on) {
      const b = B(), r = b.R + S.alt;
      autopilot(0, b.GM / (r * r), r, S.mass);
    } else if (S.abort) {
      S.ap.eta = 0;
      entry(0, 9.8, S.mass);
    } else {
      S.apPitch = null;
    }
    if (S.ap.on && !canCoast() || S.ap.on && S.ap.eta <= DT) {
      h = DT;
    } else if (S.ap.on) {
      h = Math.min(h, S.ap.eta);
    }
    if (!canCoast()) {
      step(DT);
      return DT;
    }
    attitude(Math.min(h, 60));
    const p = cart(), b0 = B();
    h = Math.min(h, hStep(p));
    if (b0.top && S.vy < 0) h = Math.min(h, Math.max(0.5, (S.alt - b0.top + 1000) / -S.vy * 0.5));
    rk4(p, h);
    const ch = soi(p);
    uncart(p);
    if (S.met !== null) S.met += h;
    if (ch) bodyChanged();
    systems(h, 0, speed(), 0);
    orbitCalc();
    return h;
  }

  function advance(t) {
    if (S.wait && S.done === 'LANDED') {
      waitStep(t);
      return 0;
    }
    let n = 0;
    while (t >= DT && n++ < 1500) t -= S.done !== 'LOST' && canCoast() ? coastStep(t) : (step(DT), DT);
    if (S.quick && (!cruising() || !S.ap.on || !S.autoW)) skipOver();
    return n >= 1500 ? 0 : Math.max(0, t);
  }

  /* on the long quiet way between two worlds, thousands of km from either */
  function cruising() {
    if (!S.launched || S.done || S.abort) return false;
    return S.body === 'SUN' || S.alt > 3e6 && (S.apo > 1e8 || S.orb && S.orb.eps >= 0);
  }

  /* fast-forward the cruise. Course corrections still happen; it ends by itself close to the next world */
  function skipCruise() {
    if (!cruising()) return 'You can skip once the ship is cruising between worlds!';
    if (!S.ap.on) return 'Engage AUTOPILOT first — it steers while we skip!';
    if (S.quick) return 'Already skipping. Hold on tight!';
    if (S.fault) return 'Something is broken! Let the engineer fix it first.';
    S.quick = S.autoW = true;
    log('CREW ASLEEP — SKIPPING THE CRUISE', 'info');
    sound('success');
    return null;
  }

  function skipOver() {
    S.quick = false;
    if (!cruising() && !S.done) {
      log('CREW AWAKE — END OF THE CRUISE', 'ok');
      toast(`Wake up! ${S.body === 'MOON' ? 'The Moon' : S.body === 'MARS' ? 'Mars' : 'Earth'} is right ahead!`, 'good');
    }
  }

  /* while something is broken, time runs at normal speed so the engineer can keep up */
  function autoWarp() {
    return S.fault ? Math.min(1, warpNow()) : warpNow();
  }

  function warpNow() {
    if (S.wait && S.done === 'LANDED') {
      const w = S.wait, L = w.t1 - w.full;
      if (S.time < w.full) return S.autoW ? 1 : Math.min(S.warp, 50);
      return clamp(Math.min(L / 14, (w.t1 - S.time) / 1.5 + L / 200), 2000, 1e7);
    }
    const E = S.body === 'EARTH', M = S.body === 'MARS';
    if (S.docked) return S.autoW ? 1 : Math.min(S.warp, 50);
    if (nearStation() && S.ap.on && S.autoW || S.prox && S.ap.on && S.autoW) {
      const q = docking();
      return q.range > 2000 ? 25 : q.range > 300 ? 12 : q.d > 70 ? 6 : q.d > 12 ? 3 : 1.5;
    }
    if (!S.launched || S.done || S.rollout) return 1;
    if (!S.autoW) {
      if (E && S.alt < 70000) return Math.min(S.warp, 5);
      return S.thrustFrac > 0 ? Math.min(S.warp, 50) : S.warp;
    }
    if (!S.ap.on && !S.abort) return 1;
    const toMoon = S.ap.mode === 'MOON' && !S.abort;
    if (S.rcs && S.alt > 1e6) return S.quick ? 60 : 10;
    if (S.thrustFrac > 0 && S.ap.stage === 'XBURN') return 12;
    if (S.thrustFrac > 0 || S.sepT > 0 || S.boostFrac > 0) {
      return E
        ? (S.alt > 90000 ? toMoon ? 9 : 6 : V.hop && S.alt > 5000 ? 2 : 1)
        : M ? (S.vy < 0 && S.alt < B().top ? (S.alt > 3000 ? 2 : 1) : S.alt > 40000 ? 6 : 1)
        : S.body === 'SUN' ? 6
        : (S.ap.mode === 'MARS' && S.vy > -1
          ? (S.alt > 3000 ? 5 : 1)
          : toMoon ? (S.alt > 4000 ? 7 : S.alt > 1500 && S.ap.stage === 'PDI' ? 5 : 1)
          : S.alt > 3000 ? 5
          : 1);
    }
    if (canCoast()) {
      if (S.quick) { // the lowest speed is safe because coastStep never jumps past a planned event
        return S.body === 'SUN' ? clamp(S.ap.eta / .6, 3e5, 1.5e7) : clamp(S.ap.eta / .6, 5000, 2e5);
      }
      if (S.body === 'SUN' && S.ap.cruise && S.ap.to === 'MARS') return S.ap.cruise / MARS_CRUISE;
      if (toMoon && S.body === 'MOON' && S.ap.eta >= 60) return clamp(S.ap.eta / 2.5, 1, 60000);
      const w = clamp(S.ap.eta / (S.body === 'SUN' ? 3 : 4), 1, S.body === 'SUN' ? 1.5e6 : 60000);
      return S.ap.eta < 60
        ? w
        : Math.max(
          w,
          S.body === 'SUN'
            ? 2.5e5
            : S.ap.stage === 'XOUT' && S.vy > 0 && S.alt > 3e7 ? 20000
            : S.alt > 2e8 ? 12000
            : 1
        );
    }
    if (M && S.alt < B().top && S.vy < 0) {
      return S.flags.mburn ? (S.alt > 3000 ? 2 : 1) : S.alt > 30000 ? 4 : 2;
    }
    return E && !S.les
      ? (S.alt > 45000
        ? (V.hop ? 4 : 12)
        : S.alt > 25000 ? 5
        : S.alt > 4000 ? 4
        : S.chute === 'OPEN' && S.alt > 1800 ? 9
        : S.chute === 'OPEN' && S.alt > 250 ? 5
        : 1)
      : 1;
  }

  function warnings() {
    const w = {}, L = S.launched && !S.done && !S.rollout, E = S.body === 'EARTH';
    w['OVERTEMP'] = S.temps.some((t, i) => S.engOK[i] && t > 1000) ? 2 : 0;
    w['ENGINE OUT'] = S.engOK.some(o => !o) ? 2 : 0;
    const ff = S.fuel[S.stage] / stg().fuel;
    w['LOW FUEL'] = stg().thrust && !S.rover && ff < 0.1 && ff > 0 ? 1 : 0;
    w['STAGE EMPTY'] = stg().thrust && S.fuel[S.stage] <= 0 || S.boost.on && S.boost.fuel <= 0 ? 2 : 0;
    w['MAX-Q'] = S.q > 28000 && S.vy > 0 ? 1 : 0;
    w['HIGH G'] = S.g > 5 ? (S.g > 8 ? 2 : 1) : 0;
    w['HULL HEAT'] = S.hull > 1100 && !S.sys.shield ? 2 : S.hull > 400 ? 1 : 0;
    w['NO HYDRAULICS'] = L && !S.sys.hyd ? 1 : 0;
    w['COMMS LOST'] = L && !S.sys.comms ? 1 : 0;
    w['CABIN PRESS'] = S.cabin < 70 ? 2 : 0;
    w['AP DISCONNECT'] = S.apDiscT > 0 ? 1 : 0;
    w['LEGS UP'] = L && !S.gear && hasLegs() && S.vy < -1 && S.chute !== 'OPEN' && !capsule() &&
        S.alt < (isShuttle() ? 120 : V.flop ? 400 : E ? 3000 : 2000)
      ? 2
      : 0;
    return w;
  }

  function phase() {
    if (S.done === 'LOST') return 'VEHICLE LOST';
    if (S.done === 'LANDED') {
      return S.wait
        ? (S.time < S.wait.full ? 'REFUELLING' : 'WAITING FOR THE PLANETS')
        : S.rover ? 'DRIVING'
        : S.body === 'MOON' ? 'ON THE MOON'
        : S.body === 'MARS' ? 'ON MARS'
        : 'LANDED';
    }
    if (S.rollout) return 'ROLLOUT';
    if (S.docked) return 'DOCKED';
    if (S.abort) return 'ABORT / RECOVERY';
    if (!S.launched) {
      return S.cd !== null
        ? (S.cdHold ? 'COUNTDOWN HOLD' : 'TERMINAL COUNT')
        : S.armed ? 'ARMED'
        : S.preheat ? 'ENGINE PREHEAT'
        : 'PRE-FLIGHT';
    }
    if (S.les > 0) return V.tower ? 'ESCAPE TOWER!' : 'ESCAPE THRUSTERS!';
    if (S.body === 'MOON') {
      if (S.peri > 8000 && S.apo < 1e7) return 'LUNAR ORBIT';
      if (S.thrustFrac > 0) return S.vy < 0 ? 'LUNAR DESCENT' : 'LUNAR ASCENT';
      return S.orb && S.orb.eps > 0 ? (S.vy < 0 ? 'MOON APPROACH' : 'LEAVING MOON') : 'ABOVE THE MOON';
    }
    if (S.body === 'SUN') return S.ap.to === 'EARTH' ? 'FLYING HOME' : 'FLYING TO MARS';
    if (S.body === 'MARS') {
      if (S.peri > 90000 && S.apo < 1e7) return 'MARS ORBIT';
      if (S.vy < 0) {
        if (S.flags.mburn) return 'LANDING BURN';
        return S.alt < B().top ? 'MARS ENTRY' : 'MARS APPROACH';
      }
      return S.thrustFrac > 0 ? 'MARS ASCENT' : S.orb && S.orb.eps > 0 ? 'LEAVING MARS' : 'COASTING UP';
    }
    if (S.apo > 1e8) {
      return S.vy > 0 ? (S.ap.mode === 'MARS' ? 'LEAVING EARTH' : 'TO THE MOON') : 'COMING HOME';
    }
    if (nearStation()) return 'AT THE STATION';
    if (S.peri > 100000) return 'IN ORBIT';
    if (S.thrustFrac > 0 || S.boostFrac > 0) return S.vy >= 0 ? 'POWERED ASCENT' : 'POWERED DESCENT';
    if (S.chute === 'OPEN') return 'UNDER CANOPY';
    if (S.alt < 122000 && S.hull > 300) return 'RE-ENTRY';
    if (orbiter() && S.alt < 40000) return 'GLIDING';
    if (steelShip() && S.vy < 0) return S.flags.flip ? 'FLIP & LAND' : 'BELLY FLOP';
    return S.vy >= 0 ? 'COASTING UP' : 'FALLING';
  }

  /* ---------- missions ---------- */
  function reset(veh, mission) {
    V = VEH[veh] || V;
    S = fresh();
    S.mission = mission || 'ORBIT';
    S.mars0 = 0;
    S.mars0 = windowPhase();
    S.ap.mode = { MOON: 'MOON', TOUR: 'MOON', MARS: 'MARS', STATION: 'DOCK' }[S.mission] || 'ASCENT';
    if (S.mission === 'STATION') S.sat = false;
    const drill = S.mission === 'DOCKPRAC' || S.mission === 'FLOPPRAC';
    if (V.hop) S.ap.alt = V.hop;
    const atBase = S.mission === 'ROVERMOON' || S.mission === 'ROVERMARS';
    if (S.mission === 'MOONPRAC' || S.mission === 'RUNWAY' || S.mission === 'MARSPRAC' || atBase || drill) {
      powerAll(true);
      S.sys.shield = true;
      S.launched = true;
      S.armed = S.cover = true;
      S.met = 0;
      S.boost.on = false;
      S.tower = false;
      S.fuel[0] = 0;
      S.flags.karman = S.flags.mach1 = S.flags.maxqpass = S.flags.rollp = 1;
    }
    if (S.mission === 'MOONPRAC') {
      S.stage = 3;
      S.body = 'MOON';
      S.fuel[3] = 26000;
      S.alt = 2600;
      S.vx = -95;
      S.vy = -22;
      S.pitch = 60;
      S.temps = [300];
      S.engOK = [true];
      S.gear = true;
      S.engine = true;
      S.throttle = 0.3;
      S.ap.mode = 'MOON';
      S.flags['1202'] = 1;
    }
    if (S.mission === 'RUNWAY') {
      S.stage = 1;
      S.sat = false;
      S.alt = 9000;
      S.vx = 215;
      S.vy = -60;
      S.pitch = -8;
      S.fuel[1] = 2000;
      S.temps = [15, 15];
      S.engOK = [true, true];
      S.ap.mode = 'HOME';
      S.flags.taem = 1;
    }
    if (S.mission === 'MARSPRAC') {
      S.stage = 3;
      S.body = 'MARS';
      S.time = 200 * DAY;
      S.fuel[3] = 45000;
      S.alt = 122000;
      const v = 5600, ga = 12.5 * D2R;
      S.vx = v * Math.cos(ga);
      S.vy = -v * Math.sin(ga);
      S.pitch = 50;
      S.temps = [15, 15, 15];
      S.engOK = [true, true, true];
      S.ap.mode = 'MARS';
      S.noMoon = true;
    }
    if (drill) {
      S.temps = V.stages[V.cargo || 1].labels.map(() => 15);
      S.engOK = S.temps.map(() => true);
    }
    if (S.mission === 'DOCKPRAC') { // floating 120 m from the port, a little off centre
      const [ax, ay] = V.port;
      S.stage = V.cargo;
      S.sat = false;
      S.bay = isShuttle();
      S.pitch = 0;
      S.fuel[S.stage] *= V.flop ? 0.08 : 0.6;
      S.ap.mode = 'DOCK';
      setRel(ax * 120 + ay * 14, ay * 120 - ax * 14, 0, 0);
    }
    if (S.mission === 'FLOPPRAC') { // like the first test flights from 10 km
      S.stage = 1;
      S.alt = 10000;
      S.vy = -60;
      S.pitch = 0;
      S.fuel[1] = 40000;
      S.ap.mode = 'HOME';
    }
    if (atBase) { // already landed at the base, with the rover waiting
      const mars = S.mission === 'ROVERMARS';
      S.stage = 3;
      S.body = mars ? 'MARS' : 'MOON';
      S.done = 'LANDED';
      S.gear = true;
      if (mars) {
        S.time = 260 * DAY;
        S.noMoon = S.marsVisited = true;
        S.fuel[3] *= .1;
      } else {
        S.moonVisited = true;
        S.fuel[3] *= .05;
      }
      S.temps = stg().labels.map(() => 15);
      S.engOK = stg().labels.map(() => true);
      S.worlds.push(S.body);
      S.ap.mode = 'HOME';
      toggleRover();
    }
    S.mass = massNow();
    orbitCalc();
  }

  reset('SL84', 'ORBIT');
  return {
    docking, nearStation, dockButton, rel, staPhi, steelShip, STATION, DOCK, manualThrottle, joystick, setAtt, setRetro, setWarp, adjust, load,
    toggleRover, cargoStage, cruising, skipCruise, trouble, repair, drill, setSurprises, bench, startFault, quiet,
    get S() { return S; }, get V() { return V; }, VEH, BODY, DM, DT, SYS, clamp, D2R, TAU, hooks, body: B,
    planet, PL, dist, lightMin, onMars, onWorld, capsule, marsShip, refuel, goMars, windowDays, transfer,
    DAY, stg, step, advance, autoWarp, reset, checklist, firstNoGo, preheatReady, canIgnite, deltaV,
    warnings, phase, moonState, moonDist, cart, isShuttle, orbiter, hasLegs, nextSep, sepsLeft, onMoon,
    working,
    toggleSys, powerAll, togglePreheat, setCover, toggleArm, startCountdown, toggleCdHold, stageSep, abort,
    setEngine, setThrottle,
    apToggle, apMode, apOff, modeName, manualOverride, deployChute, toggleGear, toggleAirbrake, eBrake,
    toggleBay, toggleArmBot, deploySat, plantFlag, grabRock
  };
})();
if (typeof module !== 'undefined') module.exports = Core;

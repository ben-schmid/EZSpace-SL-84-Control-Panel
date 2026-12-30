/* Co-op tests: a captain and crew members, each with their own copy of the game, joined by pretend cables.
   Run from the project folder:   node tests/crew.js */
const path = require('path');
const makeCoop = require('../coop.js');

/* a fresh copy of the game, like another iPad */
function ipad() {
  ['physics.js', 'ships.js', 'rover.js', 'faults.js'].forEach(f => delete require.cache[path.join(__dirname, '..', f)]);
  const Core = require('../physics.js'), Coop = makeCoop(Core), heard = [];
  Coop.on.said = m => heard.push(m);
  Coop.on.offered = () => heard.push('OFFER');
  Coop.on.lost = () => heard.push('LOST');
  Coop.on.ended = (was, why) => heard.push('ENDED ' + (why || ''));
  Coop.on.mission = (v, m) => Core.reset(v, m);
  Core.hooks.log = (...a) => Coop.relay('log', a);
  return { Core, Coop, C: Coop.core, heard };
}
/* two ends of a cable; messages arrive when we call deliver() */
let post = [];
function cable() {
  const end = () => ({ onmessage() {}, onclose() {}, buffered: () => 0, open: true });
  const a = end(), b = end();
  for (const [x, y] of [[a, b], [b, a]]) {
    x.send = t => { if (x.open) post.push(() => y.onmessage(t)); };
    x.close = () => {
      if (!x.open) return;
      x.open = false;
      x.onclose();
      post.push(() => y.close());
    };
  }
  return [a, b];
}
const deliver = () => { while (post.length) post.shift()(); };
const run = (pads, seconds) => {
  for (let i = 0; i < seconds * 30; i++) {
    pads.forEach(p => p.Coop.pump(1 / 30));
    deliver();
  }
};
function crew(...names) {
  post = [];
  const cap = ipad();
  cap.Coop.host('Cap');
  const pads = names.map((n, i) => {
    const g = ipad(), [a, b] = cable();
    g.wire = b;
    g.key = 'secret-key-' + i;
    cap.Coop.addLink(a);
    g.Coop.guest(b, n, g.key);
    deliver();
    return g;
  });
  run([cap, ...pads], 0.2);
  return [cap, ...pads];
}
/* are both iPads showing the same flight? */
const text = S => JSON.stringify(Object.keys(S).sort().map(k => [k, S[k]]), (k, v) => v === Infinity ? 'inf' : v);
const same = (a, b) => text(a.Core.S) === text(b.Core.S) && a.Core.V.id === b.Core.V.id;

const tests = [];
const test = (n, f) => tests.push([n, f]);
const says = m => typeof m === 'string' && m.length > 0;

test('four players get four different jobs, a fifth is sent away', () => {
  const p = crew('Opi', 'Omi', 'Ben', 'Late');
  return p[0].Coop.players.length === 4 && new Set(p[0].Coop.players.map(q => q.job)).size === 4 &&
    p[4].heard.some(h => /full/.test(h)) && p[4].Coop.mode === null;
});
test('nobody but the pilot can fly, not even by cheating', () => {
  const [cap, opi] = crew('Opi');
  if (!says(opi.C.apToggle()) || !says(opi.C.manualThrottle(1)) || !says(opi.C.joystick(1, 1, true)) || !says(opi.C.abort())) return false;
  for (const n of cap.Coop.ORDERS.FLY.concat('abort')) opi.wire.send(JSON.stringify({ t: 'do', n, a: [1] }));
  for (const t of ['accept', 'back', 'offer']) opi.wire.send(JSON.stringify({ t }));
  opi.wire.send('{"t":"do","n":"reset","a":["SL84","MOON"]}');
  opi.wire.send('{"t":"do","n":"load","a":[]}');
  opi.wire.send('rubbish');
  const before = text(cap.Core.S);
  deliver();
  return text(cap.Core.S) === before && cap.Coop.holder.id === 1;
});
test('the captain offers, the other says yes, and the captain takes back at any time', () => {
  const [cap, opi] = crew('Opi');
  opi.C.powerAll();
  deliver();
  if (cap.Coop.offerTo(2) !== null) return false;
  deliver();
  if (!opi.heard.includes('OFFER') || cap.Coop.holder.id !== 1) return false; // not yet: Opi has to say yes
  opi.Coop.accept();
  deliver();
  if (cap.Coop.holder.id !== 2 || !opi.Coop.flying || cap.Coop.flying) return false;
  if (!says(cap.C.manualThrottle(1))) return false;
  opi.C.joystick(0.5, 0.5, true);
  opi.C.manualThrottle(0.4);
  deliver();
  if (cap.Core.S.throttle !== 0.4 || !cap.Core.S.joy.active) return false;
  cap.Coop.takeBack();
  if (cap.Core.S.joy.active || !cap.Coop.flying) return false;
  opi.C.manualThrottle(0.9); // sent before Opi knows
  deliver();
  return cap.Core.S.throttle === 0.4 && !opi.Coop.flying && says(opi.C.manualThrottle(0.9));
});
test('saying no keeps the controls with the captain, and an old offer can not be used later', () => {
  const [cap, opi] = crew('Opi');
  cap.Coop.offerTo(2);
  deliver();
  opi.Coop.decline();
  deliver();
  opi.Coop.accept();
  deliver();
  if (cap.Coop.holder.id !== 1) return false;
  cap.Coop.offerTo(2);
  cap.Coop.takeBack(); // changed their mind
  opi.Coop.accept();
  deliver();
  return cap.Coop.holder.id === 1;
});
test('the engineer runs the engines, the captain can not; jobs without a player go to the captain', () => {
  const [cap, opi] = crew('Opi');
  if (!says(cap.C.powerAll()) || cap.C.setWarp(5) !== null) return false;
  opi.C.powerAll();
  opi.C.togglePreheat();
  deliver();
  return cap.Core.S.preheat && cap.Core.S.sys.avionics && cap.Core.S.sys.fuel;
});
test('swapping jobs', () => {
  const [cap, opi, omi] = crew('Opi', 'Omi');
  cap.Coop.setJob(2, 'NAVIGATOR');
  deliver();
  return opi.Coop.me.job === 'NAVIGATOR' && omi.Coop.me.job === 'ENGINEER' && says(opi.C.powerAll()) && omi.C.powerAll() === null;
});
test('the navigator sends ideas to the pilot, but changes nothing', () => {
  const [cap, , omi] = crew('Opi', 'Omi');
  const mode = cap.Core.S.ap.mode;
  omi.C.apMode('MOON');
  deliver();
  return cap.Core.S.ap.mode === mode && cap.heard.some(h => /Omi says: MOON/.test(h));
});
test('the pilot drops out: the captain has the controls, and the seat is kept', () => {
  const [cap, opi] = crew('Opi');
  cap.Coop.offerTo(2);
  deliver();
  opi.Coop.accept();
  deliver();
  opi.C.joystick(1, 1, true);
  deliver();
  run([cap], 8); // silence from Opi's iPad
  if (cap.Coop.holder.id !== 1 || cap.Core.S.joy.active || cap.Coop.get(2).on) return false;
  const [a, b] = cable();
  cap.Coop.addLink(a);
  opi.Coop.guest(b, 'Opi', opi.key);
  run([cap, opi], 0.3);
  return cap.Coop.players.length === 2 && cap.Coop.get(2).on && opi.Coop.me.job === 'ENGINEER' && same(cap, opi);
});
test('the captain drops out: the crew notices', () => {
  const [, opi] = crew('Opi');
  run([opi], 8);
  return opi.heard.includes('LOST') && says(opi.C.powerAll());
});
test('the captain closes the game, or removes a player', () => {
  const [cap, opi, omi] = crew('Opi', 'Omi');
  cap.Coop.remove(3);
  deliver();
  if (omi.Coop.mode !== null || opi.Coop.players.length !== 2) return false;
  cap.Coop.leave();
  deliver();
  return opi.Coop.mode === null && cap.Coop.mode === null && cap.C.powerAll() == null;
});
test('an older version is asked to reload', () => {
  const [cap] = crew('Opi'), [a, b] = cable();
  let answer = '';
  b.onmessage = t => answer = t;
  cap.Coop.addLink(a);
  b.send('{"t":"hello","v":0,"name":"Old"}');
  deliver();
  return /older version/.test(answer) && cap.Coop.players.length === 2;
});
test('rover: the specialist drives, the pilot can still park it', () => {
  const [cap, opi] = crew('Opi');
  cap.Coop.setJob(2, 'SPECIALIST');
  cap.Core.reset('SL84', 'ROVERMOON');
  cap.Coop.mission('SL84', 'ROVERMOON');
  run([cap, opi], 0.2);
  if (!same(cap, opi) || !says(cap.C.joystick(1, 0, true)) || opi.C.joystick(1, 0, true) !== null) return false;
  deliver();
  return cap.Core.S.joy.x === 1 && !says(cap.C.toggleRover());
});
test('only the engineer repairs, both see the fault, the captain may switch surprises', () => {
  const [cap, opi] = crew('Opi');
  cap.Core.reset('SL84', 'ORBIT');
  cap.Coop.mission('SL84', 'ORBIT');
  cap.Core.startFault('FILTER');
  run([cap, opi], 0.2);
  if (!same(cap, opi) || !opi.C.bench() || !says(cap.C.repair(0)) || opi.C.repair(0) !== null) return false;
  deliver();
  if (cap.Core.S.fault.step !== 1) return false;
  opi.C.repair(0); // the wrong button: a friendly message comes back
  deliver();
  if (!opi.heard.some(h => /done already/.test(h))) return false;
  opi.C.repair(1);
  opi.C.repair(2);
  run([cap, opi], 0.2);
  return cap.C.setSurprises(true) == null && cap.Core.S.fixed === 1 && opi.Core.S.fault === null && opi.C.bench() === null;
});
/* whole flights: every iPad must show exactly the captain's flight the whole time */
for (const [ship, mission, sec, warp] of [['SL84', 'MOON', 700, 1], ['XM90', 'MARS', 1300, 1], ['ER47', 'STATION', 700, 1], ['ST33', 'STATION', 600, 1]])
  test(`${ship} ${mission}: both iPads show the same flight all the way`, () => {
    const [cap, opi] = crew('Opi');
    cap.Core.reset(ship, mission);
    cap.Core.S.moon0 = 1;
    cap.Coop.mission(ship, mission);
    run([cap, opi], 0.1);
    opi.C.powerAll();
    opi.C.togglePreheat();
    deliver();
    let left = 0, bytes = 0, n = 0;
    for (let i = 0; i < 700; i++) cap.Core.step(0.02);
    cap.C.setCover(true);
    cap.C.toggleArm();
    cap.C.apToggle();
    cap.C.startCountdown();
    const send = opi.wire;
    const old = send.onmessage;
    send.onmessage = t => {
      bytes += t.length;
      n++;
      old(t);
    };
    for (let i = 0; i < sec * 30; i++) {
      left = cap.Core.advance(left + cap.Core.autoWarp() / 30);
      run([cap, opi], 1 / 30);
      if (i % 151 === 0 && !same(cap, opi)) return false;
      if (cap.Core.S.done) break;
    }
    if (process.argv.includes('-v')) console.log(`      ${(bytes / n / 1000).toFixed(1)} kB each, ended ${cap.Core.S.done} ${cap.Core.S.body}`);
    return cap.Core.S.done !== 'LOST' && same(cap, opi) && opi.Core.phase() === cap.Core.phase() && opi.Core.S.trail.length > 10;
  });

let bad = 0;
for (const [name, fn] of tests) {
  let ok = false, err = '';
  try { ok = fn() === true; } catch (e) { err = ' ' + e.stack; }
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${err}`);
}
console.log(`\n${tests.length - bad} of ${tests.length} crew tests passed`);
process.exit(bad ? 1 : 0);

/* ===================== ROVER =====================
   The ground, the places to visit and how the rover drives, on the Moon and Mars.
   x is metres from the base (right is positive). No page access, so the tests can run it in Node. */
const Rover = (() => {
  'use strict';
  /* Moon: the numbers of the Apollo Lunar Roving Vehicle. Mars: an invented crew rover with a cabin. */
  const CARS = {
    MOON: { name: 'MOON ROVER', mass: 700, power: 750, top: 5, battery: 8.7, wheel: .41 }, // kg, W, m/s, kWh, m
    MARS: { name: 'MARS ROVER', mass: 4000, power: 15000, top: 7, battery: 90, wheel: .6 }
  };
  const LIMIT = 330; // how far from the base the crew may drive, m
  const REACH = 6; // close enough to collect, m
  const SITES = {
    MOON: [
      { x: 70, kind: 'rock', color: '#5d5f66', name: 'DARK BASALT', fact: 'Lava that cooled more than 3 billion years ago!' },
      { x: 150, kind: 'soil', color: '#e8803a', name: 'ORANGE SOIL', fact: 'Tiny glass beads from a volcano, like Apollo 17 found!' },
      { x: 240, kind: 'mirror', color: '#8fd0ff', name: 'LASER MIRROR', fact: 'A laser from Earth bounces off it and is back in about 2.5 seconds!' },
      { x: -90, kind: 'rock', color: '#eceef2', name: 'WHITE ANORTHOSITE', fact: 'A piece of the Moon\'s first crust, like the Genesis Rock from Apollo 15!' },
      { x: -180, kind: 'ice', color: '#bfeaff', name: 'SHADOW CRATER ICE', fact: 'Water ice hides where the Sun never shines!' }
    ],
    MARS: [
      { x: 80, kind: 'soil', color: '#59617a', name: 'BLUEBERRIES', fact: 'Little iron balls that formed in water. The rover Opportunity found them in 2004!' },
      { x: 170, kind: 'rock', color: '#cdb08a', name: 'LAKE MUDSTONE', fact: 'Mud from an ancient lake, like Curiosity found in Gale Crater!' },
      { x: 270, kind: 'ice', color: '#d8f2ff', name: 'BURIED ICE', fact: 'Water ice under the dust. The Phoenix lander dug some up in 2008!' },
      { x: -90, kind: 'rock', color: '#4a4648', name: 'IRON METEORITE', fact: 'It fell from space! Opportunity found one in 2005.' },
      { x: -190, kind: 'robot', color: '#d9c9a8', name: 'SLEEPING ROBOT ROVER', fact: 'Opportunity drove 45 km in 14 years. Say thank you!' }
    ]
  };
  const CRATERS = { MOON: [-180, -130, 110, 200, 295], MARS: [-140, 125, 225, 310] };
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  /* height of the ground in metres: gentle hills plus craters, flat around the base */
  function ground(world, x) {
    const far = clamp((Math.abs(x) - 22) / 30, 0, 1), calm = far * far * (3 - 2 * far);
    let y = calm * (1.1 * Math.sin(x / 15) + 1.6 * Math.sin(x / 37 + 1) + .15 * Math.sin(x / 3.1));
    for (const c of CRATERS[world]) {
      const u = Math.abs(x - c) / 12;
      if (u < 1) y -= 1 + Math.cos(Math.PI * u); // bowl 2 m deep
      y += .7 * Math.exp(-Math.pow((u - 1.15) * 5, 2)); // raised rim
    }
    return y;
  }
  const slope = (world, x) => (ground(world, x + .3) - ground(world, x - .3)) / .6;

  function create(world) {
    return {
      world, car: CARS[world], x: 14, y: ground(world, 14), v: 0, vy: 0, tilt: 0, air: 0, wheel: 0, odo: 0,
      used: 0, min: 14, max: 14, found: [], auto: false, home: false, sub: '', parked: false
    };
  }

  const allFound = r => r.found.length >= SITES[r.world].length;
  /* the nearest place still to visit, or the base when everything is done */
  function next(r) {
    if (r.home || allFound(r)) return { x: 14, name: 'BASE', kind: 'base' };
    return SITES[r.world].filter(s => !r.found.includes(s.name))
      .reduce((a, b) => Math.abs(b.x - r.x) < Math.abs(a.x - r.x) ? b : a);
  }
  const siteHere = r => SITES[r.world].find(s => !r.found.includes(s.name) && Math.abs(s.x - r.x) <= REACH);

  /* self-driving: head for the next place and stop beside it */
  function steer(r) {
    const n = next(r), d = n.x - r.x;
    if (Math.abs(d) < 2.5) {
      r.sub = n.kind === 'base' ? 'BACK AT THE BASE' : `AT ${n.name} — PRESS COLLECT!`;
      return { drive: 0, brake: true };
    }
    r.sub = `DRIVING TO ${n.name} · ${Math.abs(d).toFixed(0)} m`;
    const want = Math.sign(d) * Math.min(r.car.top * .8, Math.sqrt(.7 * Math.abs(d)));
    return { drive: clamp((want - r.v) * 1.5, -1, 1), brake: false };
  }

  /* one time step; drive is -1 (left) to 1 (right). Returns 'jump', 'land', 'limit' or null */
  function step(r, { drive, brake }, g, dt) {
    const c = r.car, x0 = r.x;
    let event = null;
    if (r.air > 0) { // flying off a bump: nothing to push against
      r.vy -= g * dt;
      r.y += r.vy * dt;
      r.x += r.v * dt;
      r.air += dt;
    } else {
      const k = slope(r.world, r.x), cos = 1 / Math.sqrt(1 + k * k), grip = .55 * g * cos;
      let a = drive * Math.min(grip, c.power / (c.mass * Math.max(.6, Math.abs(r.v))));
      if (Math.abs(r.v) > c.top && drive * r.v > 0) a = 0;
      const drag = brake ? grip : .03 * g + (drive ? 0 : .35 * Math.abs(r.v)); // rolling, and motors slowing us down
      const pull = a - g * k * cos;
      if (Math.abs(r.v) < .05 && Math.abs(pull) <= (drive ? .03 * g : grip)) {
        r.v = 0; // parked: the wheels hold on a hill
      } else {
        const v = r.v + pull * dt, slow = drag * dt;
        r.v = Math.abs(v) <= slow ? 0 : v - Math.sign(v) * slow;
      }
      r.v = clamp(r.v, -c.top * 1.3, c.top * 1.3);
      r.x += r.v * cos * dt;
      const y = ground(r.world, r.x), vy = (y - r.y) / dt;
      if (r.vy - g * dt > vy + .12 && Math.abs(r.v) > 1.5) { // the ground drops away faster than we fall
        r.air = dt;
        r.vy -= g * dt;
        r.y += r.vy * dt;
        event = 'jump';
      } else {
        r.y = y;
        r.vy = vy;
      }
      r.tilt += (Math.atan(k) - r.tilt) * Math.min(1, dt * 12);
    }
    if (r.air > 0 && r.y <= ground(r.world, r.x)) {
      if (r.air > .5) event = 'land';
      r.y = ground(r.world, r.x);
      r.vy = 0;
      r.air = 0;
    }
    if (Math.abs(r.x) > LIMIT) {
      r.x = clamp(r.x, -LIMIT, LIMIT);
      if (Math.abs(r.v) > .5) event = 'limit';
      r.v = 0;
    }
    r.odo += Math.abs(r.x - x0);
    r.wheel += (r.x - x0) / c.wheel;
    r.min = Math.min(r.min, r.x);
    r.max = Math.max(r.max, r.x);
    r.used += (Math.abs(drive) * c.power / .7 + 100) * dt / 3.6e6; // kWh
    return event;
  }

  const battery = r => Math.max(0, 1 - r.used / r.car.battery);
  return { CARS, SITES, LIMIT, ground, slope, create, allFound, next, siteHere, steer, step, battery };
})();
if (typeof module !== 'undefined') module.exports = Rover;

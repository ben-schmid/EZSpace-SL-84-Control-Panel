/* ===================== CO-OP CREW =====================
   Who is on board, who may press what, and who has the controls.
   The captain's iPad (the host) flies the real simulation and checks every order. The others send orders and
   get the flight back many times a second. No page access here, so the tests can run it in Node. */
const makeCoop = Core => {
  'use strict';
  const VERSION = 2, MAX = 4, CAPTAIN = 1, SILENT = 7000;
  /* the jobs: change the names here */
  const JOBS = {
    CAPTAIN: { name: 'CAPTAIN', icon: '👨‍🚀', does: 'picks the mission and decides who flies' },
    ENGINEER: { name: 'ENGINEER', icon: '🔧', does: 'power, preheat, refuelling, and repairs everything that breaks' },
    NAVIGATOR: { name: 'NAVIGATOR', icon: '🧭', does: 'time speed, skipping the cruise, ideas where to go' },
    SPECIALIST: { name: 'SPECIALIST', icon: '🦾', does: 'bay doors, robot arm, flag, rocks and the rover' }
  };
  const FREE = ['ENGINEER', 'NAVIGATOR', 'SPECIALIST'];
  /* which orders belong to which job. FLY belongs to whoever has the controls */
  const ORDERS = {
    FLY: [
      'manualThrottle', 'joystick', 'manualOverride', 'setAtt', 'setRetro', 'setEngine', 'apToggle', 'apMode', 'adjust',
      'setCover', 'toggleArm', 'startCountdown', 'toggleCdHold', 'stageSep', 'deployChute', 'toggleGear',
      'toggleAirbrake', 'eBrake', 'goMars', 'dockButton'
    ],
    ENGINEER: ['toggleSys', 'powerAll', 'togglePreheat', 'refuel', 'repair', 'drill', 'setSurprises'],
    NAVIGATOR: ['setWarp', 'skipCruise'],
    SPECIALIST: ['toggleBay', 'toggleArmBot', 'deploySat', 'plantFlag', 'grabRock', 'toggleRover'],
    ABORT: ['abort']
  };
  const DRIVE = ['manualThrottle', 'joystick', 'manualOverride', 'apToggle', 'setRetro', 'eBrake']; // in the rover
  const groupOf = new Map();
  Object.entries(ORDERS).forEach(([g, list]) => list.forEach(n => groupOf.set(n, g)));

  /* what the page shows; ui.js fills these in */
  const on = { crew() {}, mission() {}, said() {}, offered() {}, ended() {}, lost() {} };

  let mode = null; // null = flying alone, 'host' or 'guest'
  let me = CAPTAIN, players = [], holder = CAPTAIN, offer = null;
  let links = new Map(); // host: player id -> connection
  let up = null; // guest: connection to the captain
  let nextId = 2, clock = 0, sent = new Map(), grown = {}, full = true, sinceSend = 0, lastHeard = 0, live = false;

  const get = id => players.find(p => p.id === id);
  const captain = () => players[0];
  const owner = job => players.find(p => p.on && p.job === job) || captain();
  const clean = s => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 14);

  /* ---------- who may do what ---------- */
  function allowed(n) {
    const g = groupOf.get(n);
    if (Core.S.rover && DRIVE.includes(n)) return [owner('SPECIALIST').id];
    if (g === 'ABORT') return [CAPTAIN, holder];
    if (n === 'setSurprises') return [owner('ENGINEER').id, CAPTAIN];
    if (n === 'toggleRover') return [owner('SPECIALIST').id, holder];
    if (g === 'FLY') return [holder];
    return g ? [owner(g).id] : [];
  }

  /* null if this player may give the order, or a friendly reason why not */
  function refusal(id, n) {
    const ok = allowed(n);
    if (ok.includes(id)) return null;
    const who = get(ok[0]) || captain(), g = groupOf.get(n);
    if (Core.S.rover && DRIVE.includes(n)) return `${who.name} is driving the rover!`;
    if (g === 'FLY' || g === 'ABORT') {
      return id === CAPTAIN
        ? `${who.name} has the controls. Tap TAKE BACK CONTROL first!`
        : `${who.name} has the controls. Only the captain can hand them over.`;
    }
    return who.job === g ? `That is the ${JOBS[g].name}'s job. Ask ${who.name}!` : `${who.name} does that. Ask the captain for the ${JOBS[g].name} job!`;
  }

  const can = n => mode ? refusal(me, n) : null;

  /* every button on the page comes through here */
  function order(n, args) {
    if (!mode) return Core[n](...args);
    if (mode === 'guest' && !up) return 'Looking for the captain… hold on!';
    const no = refusal(me, n);
    if (no) {
      if (n === 'apMode' && get(me).job === 'NAVIGATOR') {
        if (mode === 'guest') up.send(JSON.stringify({ t: 'idea', m: args[0] }));
        return `Your idea goes to ${get(holder).name}, who has the controls!`;
      }
      return no;
    }
    if (mode === 'host') return Core[n](...args);
    up.send(JSON.stringify({ t: 'do', n, a: args }));
    return null;
  }

  const simple = a => a === null || typeof a === 'boolean' || typeof a === 'number' && isFinite(a) ||
    typeof a === 'string' && a.length < 40;

  /* ---------- captain's side ---------- */
  const tell = (id, m) => {
    const l = links.get(id);
    if (l) l.send(JSON.stringify(m));
  };
  const tellAll = m => {
    const text = JSON.stringify(m);
    links.forEach(l => l.send(text));
  };

  function crewChanged() {
    tellAll({ t: 'crew', p: players, holder, offer });
    on.crew();
  }

  function host(name) {
    mode = 'host';
    me = holder = CAPTAIN;
    offer = null;
    players = [{ id: CAPTAIN, name: clean(name) || 'Captain', job: 'CAPTAIN', on: true }];
    links = new Map();
    keys.clear();
    nextId = 2;
    full = true;
    on.crew();
  }

  const keys = new Map(); // player id -> secret key, so a player who drops out gets the same seat back

  function addLink(link) {
    let id = 0;
    const early = setTimeout(() => { if (!id) link.close(); }, SILENT);
    link.onmessage = text => {
      let m;
      try {
        m = JSON.parse(text);
      } catch (e) {
        return;
      }
      if (!m || mode !== 'host') return;
      if (!id) {
        if (m.t !== 'hello') return;
        clearTimeout(early);
        id = welcome(link, m);
        return;
      }
      const p = get(id);
      if (!p || links.get(id) !== link) return;
      p.heard = clock;
      fromGuest(id, p, m);
    };
    link.onclose = () => {
      clearTimeout(early);
      if (id && links.get(id) === link) dropped(id);
    };
  }

  function welcome(link, m) {
    const no = why => {
      link.send(JSON.stringify({ t: 'no', why }));
      link.close();
      return 0;
    };
    if (m.v !== VERSION) return no('One iPad has an older version of the game. Reload the page on both!');
    const key = String(m.key || '');
    let p = players.find(q => q.id !== CAPTAIN && key.length > 5 && keys.get(q.id) === key);
    if (p) {
      const old = links.get(p.id);
      links.delete(p.id);
      if (old) old.close();
    } else {
      if (players.length >= MAX) { // a seat that somebody left can be used again
        const gone = players.find(q => !q.on);
        if (!gone) return no('This rocket is full: 4 people is the most!');
        players = players.filter(q => q !== gone);
        keys.delete(gone.id);
      }
      p = { id: nextId++, name: clean(m.name) || 'Astronaut', job: FREE.find(j => !players.some(q => q.job === j)) };
      players.push(p);
      keys.set(p.id, key);
    }
    p.on = true;
    p.heard = clock;
    links.set(p.id, link);
    tell(p.id, { t: 'you', id: p.id });
    tell(p.id, { t: 'mission', veh: Core.V.id, mis: Core.S.mission, live });
    full = true;
    crewChanged();
    Core.hooks.log(`${p.name.toUpperCase()} IS ON BOARD — ${JOBS[p.job].name}`, 'ok');
    return p.id;
  }

  function fromGuest(id, p, m) {
    if (m.t === 'do') {
      if (!groupOf.has(m.n) || !Array.isArray(m.a) || m.a.length > 4 || !m.a.every(simple)) return;
      const no = refusal(id, m.n);
      if (m.n === 'apMode' && !no && !Core.modeName(m.a[0])) return;
      const r = no || Core[m.n](...m.a);
      if (typeof r === 'string') tell(id, { t: 'said', m: r, c: 'bad' });
    } else if (m.t === 'accept') {
      if (offer === id) giveTo(id);
    } else if (m.t === 'decline') {
      if (offer !== id) return;
      offer = null;
      on.said(`${p.name} says: not now`, '');
      crewChanged();
    } else if (m.t === 'back') {
      if (holder === id) takeBack();
    } else if (m.t === 'idea') {
      if (p.job !== 'NAVIGATOR' || !simple(m.m) || !Core.modeName(m.m)) return;
      const text = `🧭 ${p.name} says: ${Core.modeName(m.m)}!`;
      if (holder === CAPTAIN) on.said(text, 'good');
      else tell(holder, { t: 'said', m: text, c: 'good' });
    } else if (m.t === 'bye') {
      remove(id);
    }
  }

  /* let go of the stick and the brakes when the controls change hands */
  function handsOff() {
    Core.joystick(0, 0, false);
    Core.setRetro(false);
  }

  function dropped(id) {
    const p = get(id);
    links.delete(id);
    if (!p) return;
    p.on = false;
    if (offer === id) offer = null;
    Core.hooks.log(`${p.name.toUpperCase()} LOST THE CONNECTION`, 'warn');
    if (holder === id) {
      holder = CAPTAIN;
      on.said(`${p.name} is gone. YOU have the controls!`, 'bad');
    }
    handsOff();
    crewChanged();
  }

  function remove(id) {
    if (mode !== 'host' || id === CAPTAIN || !get(id)) return;
    const l = links.get(id);
    if (l) {
      dropped(id);
      l.send(JSON.stringify({ t: 'no', why: 'You left the rocket.' }));
      l.close();
    }
    players = players.filter(p => p.id !== id);
    keys.delete(id);
    crewChanged();
  }

  /* only the captain can offer the controls, and the other player has to say yes */
  function offerTo(id) {
    const p = get(id);
    if (mode !== 'host') return 'Only the captain can hand over the controls!';
    if (!p || !p.on) return 'They are not connected right now.';
    if (holder !== CAPTAIN) return 'Take back the controls first!';
    offer = id;
    tell(id, { t: 'offer' });
    crewChanged();
    return null;
  }

  function giveTo(id) {
    offer = null;
    holder = id;
    handsOff();
    Core.hooks.log(`${get(id).name.toUpperCase()}: "I HAVE CONTROL"`, 'ok');
    crewChanged();
  }

  function takeBack() {
    if (mode !== 'host') return;
    offer = null;
    if (holder !== CAPTAIN) {
      holder = CAPTAIN;
      handsOff();
      Core.hooks.log(`${captain().name.toUpperCase()}: "I HAVE CONTROL"`, 'ok');
    }
    crewChanged();
  }

  /* two players with the same job swap */
  function setJob(id, job) {
    const p = get(id);
    if (mode !== 'host' || !p || id === CAPTAIN || !FREE.includes(job)) return;
    const other = players.find(q => q.job === job && q !== p);
    if (other) other.job = p.job;
    p.job = job;
    handsOff();
    crewChanged();
  }

  /* the captain picked a mission: everybody starts it */
  function mission(veh, mis) {
    if (mode !== 'host') return;
    live = true;
    full = true;
    if (holder !== CAPTAIN || offer) {
      holder = CAPTAIN;
      offer = null;
    }
    tellAll({ t: 'mission', veh, mis, live });
    crewChanged();
  }

  /* pass on messages, log lines and sounds */
  function relay(kind, args) {
    if (mode === 'host' && links.size) tellAll({ t: 'hook', k: kind, a: args });
  }

  /* ---------- the flight, as small changes ----------
     Endless numbers don't exist in JSON, so they travel as a sign. */
  const pack = v => JSON.stringify(v, (k, x) => x === Infinity ? '∞' : x === -Infinity ? '-∞' : x);
  const unpack = t => JSON.parse(t, (k, x) => x === '∞' ? Infinity : x === '-∞' ? -Infinity : x);
  const GROWS = ['trail', 'far', 'helio']; // long lines on the map: only send the new points

  function snapshot() {
    const S = Core.S, d = {}, a = {};
    if (full) {
      sent = new Map();
      grown = {};
    }
    const gone = [...sent.keys()].filter(k => !(k in S));
    gone.forEach(k => sent.delete(k));
    for (const k of Object.keys(S)) {
      if (GROWS.includes(k)) {
        const list = S[k], g = grown[k], at = g && g.list === list ? (g.last ? list.lastIndexOf(g.last) : -1) : -2;
        const restart = at === -2 || at === -1 && g.last;
        const fresh = restart ? list : list.slice(at + 1);
        if (restart || fresh.length) a[k] = [restart ? 1 : 0, fresh];
        grown[k] = { list, last: list[list.length - 1] };
        continue;
      }
      if (S[k] === undefined) continue;
      const text = pack(S[k]);
      if (sent.get(k) === text) continue;
      sent.set(k, text);
      d[k] = S[k];
    }
    const m = { t: 's', v: Core.V.id, d, a, gone, full };
    full = false;
    return pack(m);
  }

  function apply(m) {
    const S = Core.S, next = m.d;
    Object.entries(m.a).forEach(([k, [restart, list]]) => {
      const old = restart ? [] : S[k];
      for (const p of list) old.push(p);
      while (old.length > 4000) old.shift();
      next[k] = old;
    });
    Core.load(m.v, next, m.full ? Object.keys(S).filter(k => !(k in next)) : m.gone);
  }

  /* ---------- crew member's side ---------- */
  function guest(link, name, key) {
    mode = 'guest';
    up = link;
    lastHeard = clock;
    link.onmessage = text => {
      if (up !== link) return;
      let m;
      try {
        m = unpack(text);
      } catch (e) {
        return;
      }
      lastHeard = clock;
      fromCaptain(m);
    };
    link.onclose = () => {
      if (up !== link) return;
      up = null;
      on.lost();
    };
    link.send(JSON.stringify({ t: 'hello', v: VERSION, name: clean(name), key }));
  }

  function fromCaptain(m) {
    if (m.t === 's') {
      if (players.length) apply(m);
    } else if (m.t === 'you') {
      me = m.id;
    } else if (m.t === 'crew') {
      players = m.p;
      holder = m.holder;
      offer = m.offer;
      on.crew();
    } else if (m.t === 'mission') {
      live = m.live;
      on.mission(m.veh, m.mis, m.live);
    } else if (m.t === 'offer') {
      on.offered();
    } else if (m.t === 'said') {
      on.said(m.m, m.c);
    } else if (m.t === 'hook') {
      if (['log', 'toast', 'sound'].includes(m.k)) Core.hooks[m.k](...m.a);
    } else if (m.t === 'no') {
      leave(m.why);
    }
  }

  const reply = t => { if (mode === 'guest' && up) up.send(JSON.stringify({ t })); };

  /* leave the game, or close it when you are the captain */
  function leave(why) {
    if (!mode) return;
    const was = mode;
    if (was === 'host') {
      handsOff();
      tellAll({ t: 'no', why: 'The captain closed the game.' });
      const all = [...links.values()];
      links = new Map();
      all.forEach(l => l.close());
    } else if (up) {
      const l = up;
      if (!why) l.send(JSON.stringify({ t: 'bye' }));
      up = null;
      l.close();
    }
    mode = null;
    players = [];
    me = holder = CAPTAIN;
    offer = null;
    if (was === 'guest') live = false;
    on.crew();
    on.ended(was, why);
  }

  /* call every frame with the seconds since the last one */
  function pump(dt) {
    if (!mode) return;
    clock += dt * 1000;
    sinceSend += dt;
    if (mode === 'host') {
      players.forEach(p => {
        if (p.on && p.id !== CAPTAIN && clock - p.heard > SILENT) {
          const l = links.get(p.id);
          dropped(p.id);
          if (l) l.close();
        }
      });
      if (sinceSend < 1 / 31 || !links.size) return;
      sinceSend = 0;
      if ([...links.values()].some(l => l.buffered() > 200000)) return; // slow Wi-Fi: wait, the next one has it all
      const text = snapshot();
      links.forEach(l => l.send(text));
    } else {
      if (up && clock - lastHeard > SILENT) up.close();
      if (sinceSend < 2) return;
      sinceSend = 0;
      reply('here');
    }
  }

  /* the same as Core, but every order is checked first */
  const core = Object.create(Core);
  groupOf.forEach((g, n) => { core[n] = (...a) => order(n, a); });

  return {
    core, JOBS, FREE, ORDERS, on, host, addLink, guest, leave, pump, can, offerTo, takeBack, setJob, remove, mission, relay,
    accept: () => reply('accept'), decline: () => reply('decline'), giveBack: () => reply('back'),
    beat: () => reply('here'),
    owner, get, refusal,
    get mode() { return mode; }, get me() { return get(me); }, get players() { return players; },
    get holder() { return get(holder); }, get offer() { return offer; }, get online() { return mode !== 'guest' || !!up; },
    get flying() { return !mode || holder === me; }, set live(v) { live = v; }, get live() { return live; }
  };
};
const Coop = typeof module === 'undefined' ? makeCoop(Core) : null;
if (typeof module !== 'undefined') module.exports = makeCoop;

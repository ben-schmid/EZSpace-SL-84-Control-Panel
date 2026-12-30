/* ===================== FAULTS & REPAIRS =====================
   Things that go wrong in flight, and the little jobs that fix them. physics.js decides when they happen and what
   they do to the ship. No page access, so the tests can run it in Node.
   Add a job here: name, how to fix it, and one of the games below (seq, low, pump, dial, code, find, flip). */
const Faults = (() => {
  'use strict';
  /* calm: a normal chore, not an alarm */
  const JOBS = {
    ENGINE: { name: 'ENGINE FAILURE', icon: '🔥', game: 'seq', how: 'Follow the checklist', steps: ['SHUT FUEL VALVE', 'BLOW OUT THE PIPE', 'RESTART ENGINE'] },
    LEAK: { name: 'FUEL LEAK', icon: '⛽', game: 'low', how: 'One pipe is losing pressure. Close the one with the LOWEST number', rounds: 2, unit: '%', act: 'close valve' },
    PUMP: { name: 'COOLANT PUMP STUCK', icon: '🌡️', game: 'pump', how: 'The engines are getting hot! Tap fast to pump by hand', taps: 12 },
    COMPUTER: { name: 'COMPUTER ALARM', icon: '💻', game: 'code', how: 'Type the restart code' },
    AIR: { name: 'AIR LEAK', icon: '💨', game: 'find', how: 'Air is hissing out! Tap the wall to find the hole, then patch it' },
    POWER: { name: 'BREAKERS TRIPPED', icon: '⚡', game: 'flip', how: 'Switch these back on' },
    DISH: { name: 'RADIO SIGNAL LOST', icon: '📡', game: 'dial', how: 'Turn the dish until the signal is 100%', unit: 'SIGNAL' },
    SOLAR: { name: 'TURN THE SOLAR PANELS', icon: '☀️', game: 'dial', how: 'Turn the panels to the Sun until they make 100%', unit: 'POWER', calm: true },
    FILTER: { name: 'CHANGE THE AIR FILTER', icon: '🧽', game: 'seq', how: 'Follow the checklist', steps: ['OPEN THE HATCH', 'SWAP THE FILTER', 'CLOSE THE HATCH'], calm: true },
    BATTERY: { name: 'CHARGE THE BATTERIES', icon: '🔋', game: 'low', how: 'Always charge the one with the LOWEST number', rounds: 4, unit: '%', act: 'charge', calm: true }
  };
  const pick = (list, rnd) => list[Math.floor(rnd() * list.length)];

  function shuffle(n, rnd) {
    const a = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /* four different numbers, one clearly the lowest */
  function levels(rnd) {
    const low = Math.floor(rnd() * 4);
    return [0, 1, 2, 3].map(i => i === low ? 20 + Math.floor(rnd() * 25) : 60 + i * 9 + Math.floor(rnd() * 8));
  }

  /* a new fault. extra: {i, label} for engines, {off} for breakers */
  function make(k, rnd = Math.random, extra = {}) {
    const J = JOBS[k], f = { k, step: 0, ...extra };
    if (J.game === 'seq') f.order = shuffle(J.steps.length, rnd);
    if (J.game === 'low') f.v = levels(rnd);
    if (J.game === 'code') f.code = Array.from({ length: 4 }, () => 1 + Math.floor(rnd() * 9)).join('');
    if (J.game === 'find') {
      f.hole = Math.floor(rnd() * 9);
      f.tried = {};
    }
    if (J.game === 'dial') {
      f.at = Math.floor(rnd() * 12);
      f.goal = (f.at + 3 + Math.floor(rnd() * 7)) % 12;
    }
    return f;
  }

  const signal = f => {
    const d = Math.abs(f.at - f.goal), n = Math.min(d, 12 - d);
    return Math.round(100 - n * 16);
  };

  /* press button a. Returns true when fixed, or a friendly message when it was the wrong one, or null */
  function press(f, a, rnd = Math.random) {
    const J = JOBS[f.k];
    switch (J.game) {
      case 'seq':
        if (a !== f.step) return a < f.step ? 'That one is done already!' : `First: ${J.steps[f.step]}`;
        return ++f.step >= J.steps.length || null;
      case 'low':
        if (!(a in f.v)) return null;
        if (f.v[a] !== Math.min(...f.v)) return 'Not that one. Look for the lowest number!';
        if (++f.step >= J.rounds) return true;
        f.v = levels(rnd);
        return null;
      case 'pump':
        return ++f.step >= J.taps || null;
      case 'code':
        if (String(a) !== f.code[f.step]) {
          f.step = 0;
          return 'Wrong number. Start again from the first one!';
        }
        return ++f.step >= f.code.length || null;
      case 'find':
        if (!(a >= 0 && a < 9)) return null;
        if (a === f.hole) return true;
        f.tried[a] = Math.max(Math.abs(a % 3 - f.hole % 3), Math.abs((a / 3 | 0) - (f.hole / 3 | 0))) === 1 ? 1 : 2;
        return null;
      case 'dial':
        if (a !== 1 && a !== -1) return null;
        f.at = (f.at + a + 12) % 12;
        return f.at === f.goal || null;
    }
    return null;
  }

  /* what to show: {title, how, big, cols, btns: [[press, label, small text, look]]} */
  function view(f) {
    const J = JOBS[f.k], v = { title: `${J.icon} ${J.name}${f.label ? ' — ' + f.label : ''}`, how: J.how, big: '', cols: 1, btns: [] };
    if (J.game === 'seq') {
      v.big = J.steps.map((s, i) => `${i < f.step ? '✓' : i + 1 + '.'} ${s}`).join('\n');
      v.btns = f.order.map(i => [i, J.steps[i], '', i < f.step ? 'done' : '']);
    } else if (J.game === 'low') {
      v.cols = 4;
      v.btns = f.v.map((n, i) => [i, n + J.unit, J.act, '']);
      v.how += ` (${f.step + 1} of ${J.rounds})`;
    } else if (J.game === 'pump') {
      v.big = '▮'.repeat(f.step) + '▯'.repeat(J.taps - f.step);
      v.btns = [[0, 'PUMP!', 'tap tap tap', 'go']];
    } else if (J.game === 'code') {
      v.big = [...f.code].map((c, i) => i < f.step ? '✓' : c).join(' ');
      v.cols = 3;
      v.btns = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => [n, String(n), '', '']);
    } else if (J.game === 'find') {
      v.cols = 3;
      v.btns = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => [i, ['WALL ' + (i + 1), 'CLOSE!', 'quiet'][f.tried[i] || 0], '', ['', 'warm', 'done'][f.tried[i] || 0]]);
    } else if (J.game === 'dial') {
      v.big = `${J.unit} ${signal(f)}%`;
      v.cols = 2;
      v.btns = [[-1, '◀ TURN', '', ''], [1, 'TURN ▶', '', '']];
    }
    return v; // flip: physics.js knows the switches
  }

  return { JOBS, make, press, view, pick };
})();
if (typeof module !== 'undefined') module.exports = Faults;

/* ===================== USER INTERFACE =====================
   Sound, buttons, the numbers on the panel, the hangar and the main loop. */
(() => {
  'use strict';
  const C = Coop.core; // orders go through the crew rules first
  const { clamp } = Core;
  const { view, fmtAlt, fmtKm } = Graphics;
  const $ = id => document.getElementById(id);

  /* ---------- audio ---------- */
  const A = { ctx: null, on: true, rg: null, lp: null, buf: null };

  function audioInit() {
    if (A.ctx) return;
    try {
      const c = new (window.AudioContext || window.webkitAudioContext)();
      A.ctx = c;
      const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = buf.getChannelData(0);
      let l = 0;
      for (let i = 0; i < d.length; i++) {
        l = (l + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        d[i] = l * 3.5;
      }
      const src = c.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 260;
      const g = c.createGain();
      g.gain.value = 0;
      src.connect(lp).connect(g).connect(c.destination);
      src.start();
      A.rg = g;
      A.lp = lp;
      A.buf = buf;
    } catch (e) {}
  }

  function tone(f, dur = .06, type = 'square', vol = .05, when = 0, slide) {
    if (!A.ctx || !A.on) return;
    const c = A.ctx, t = c.currentTime + when, o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + dur + .05);
  }

  function noise(dur, vol, freq) {
    if (!A.ctx || !A.on) return;
    const c = A.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = A.buf;
    f.type = 'lowpass';
    f.frequency.value = freq || 800;
    g.gain.setValueAtTime(vol, c.currentTime);
    g.gain.exponentialRampToValueAtTime(.0001, c.currentTime + dur);
    s.connect(f).connect(g).connect(c.destination);
    s.start();
    s.stop(c.currentTime + dur + .05);
  }

  const click = () => tone(1500, .025, 'square', .025);
  const nopeSnd = () => {
    tone(220, .12, 'sawtooth', .05);
    tone(165, .16, 'sawtooth', .05, .1);
  };
  const SND = {
    tick: n => n === 0 ? tone(1600, .5, 'sine', .12) : tone(1000, .12, 'sine', .1),
    ignite: () => noise(1.6, .6, 500),
    liftoff: () => {
      noise(2.5, .7, 300);
      [523, 659, 784].forEach((f, i) => tone(f, .2, 'triangle', .06, i * .12));
    },
    sep: () => {
      tone(90, .4, 'sine', .3, 0, 40);
      noise(.5, .4, 1200);
    },
    alarm: () => {
      for (let i = 0; i < 3; i++) {
        tone(880, .15, 'square', .06, i * .3);
        tone(660, .15, 'square', .06, i * .3 + .15);
      }
    },
    apdisc: () => {
      tone(1200, .15, 'sine', .08);
      tone(900, .15, 'sine', .08, .18);
      tone(600, .25, 'sine', .08, .36);
    },
    apon: () => {
      tone(600, .1, 'sine', .08);
      tone(900, .1, 'sine', .08, .12);
      tone(1200, .18, 'sine', .08, .24);
    },
    success: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, .25, 'triangle', .08, i * .13)),
    boom: () => {
      noise(3, 1, 400);
      tone(60, 1.5, 'sine', .5, 0, 25);
    },
    chute: () => {
      noise(.6, .3, 2000);
      tone(300, .3, 'sine', .08, .2, 500);
    },
    gear: () => {
      tone(180, .25, 'sawtooth', .05, 0, 90);
      tone(120, .1, 'square', .08, .27);
    },
    boomlet: () => { noise(.4, .6, 600); }
  };
  addEventListener('pointerdown', () => {
    audioInit();
    if (A.ctx && A.ctx.state === 'suspended') A.ctx.resume();
  }, { capture: true });
  const buzz = ms => {
    try {
      navigator.vibrate && navigator.vibrate(ms);
    } catch (e) {}
  };

  /* ---------- toast + log ---------- */
  let toastT;
  const toastEl = $('toast');

  function toast(m, c) {
    toastEl.textContent = m;
    toastEl.className = 'toast show ' + (c || '');
    clearTimeout(toastT);
    toastT = setTimeout(() => toastEl.className = 'toast', 2600);
  }

  const hms = t => {
    t = Math.max(0, Math.floor(t));
    if (t >= 86400) {
      return `${Math.floor(t / 86400)}d ` + (t >= 8640000 ? hms(t % 86400).slice(0, 5) : hms(t % 86400));
    }
    return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map(x => String(x).padStart(2, '0')).join(':');
  };

  function metStr() {
    const s = C.S;
    if (s.met != null) return 'T+' + hms(s.met);
    if (s.cd != null) return 'T-' + hms(Math.ceil(s.cd));
    return 'T- --:--:--';
  }

  const logEl = $('log');
  const logLine = (m, c) => {
    const li = document.createElement('li');
    li.className = c;
    const i = document.createElement('i');
    i.textContent = metStr();
    li.append(i, document.createTextNode(m));
    logEl.prepend(li);
    while (logEl.children.length > 80) logEl.lastChild.remove();
  };

  /* what the simulation says also goes to the rest of the crew */
  const share = (kind, fn) => {
    C.hooks[kind] = (...a) => {
      fn(...a);
      Coop.relay(kind, a);
    };
  };
  share('log', logLine);
  share('toast', toast);
  share('sound', (n, a) => { if (SND[n]) SND[n](a); });

  /* ---------- button helpers (every button always responds) ---------- */
  function refuse(el, msg) {
    nopeSnd();
    buzz([30, 40, 30]);
    el.classList.remove('nope');
    void el.offsetWidth;
    el.classList.add('nope');
    if (msg) toast(msg, 'bad');
  }

  function result(el, msg) {
    if (msg) {
      refuse(el, msg);
      return false;
    }
    return true;
  }

  function tap(el, fn) {
    el.addEventListener('click', e => {
      click();
      buzz(10);
      const m = fn(e);
      result(el, m);
    });
  }

  function onRelease(el, fn) {
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => el.addEventListener(ev, fn));
  }

  /* press and hold for ms, then fn runs; pre can refuse at once with a message */
  function holdBtn(el, ms, fn, pre) {
    let t0 = 0, raf = 0;
    const cancel = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      el.style.setProperty('--p', 0);
      el.classList.remove('pressed');
    };
    const stepf = () => {
      const p = Math.min(1, (performance.now() - t0) / ms);
      el.style.setProperty('--p', p);
      if (p >= 1) {
        cancel();
        const m = fn();
        if (result(el, m)) {
          el.classList.add('flash');
          setTimeout(() => el.classList.remove('flash'), 400);
          buzz(40);
        }
        return;
      }
      if (Math.random() < .25) tone(400 + p * 900, .03, 'sine', .03);
      raf = requestAnimationFrame(stepf);
    };
    el.addEventListener('pointerdown', e => {
      e.preventDefault();
      audioInit();
      if (pre) {
        const m = pre();
        if (m) {
          refuse(el, m);
          return;
        }
      }
      try {
        el.setPointerCapture(e.pointerId);
      } catch (_) {}
      t0 = performance.now();
      el.classList.add('pressed');
      click();
      buzz(10);
      raf = requestAnimationFrame(stepf);
    });
    onRelease(el, () => {
      if (raf) cancel();
    });
  }

  /* repeats while held; fn gets the count so it can speed up */
  function repeatBtn(el, fn) {
    let to, iv, n = 0;
    const stop = () => {
      clearTimeout(to);
      clearInterval(iv);
    };
    el.addEventListener('pointerdown', e => {
      e.preventDefault();
      try {
        el.setPointerCapture(e.pointerId);
      } catch (_) {}
      n = 0;
      const no = fn(n++);
      if (no) return refuse(el, no);
      click();
      buzz(8);
      to = setTimeout(() => {
        iv = setInterval(() => {
          fn(n++);
          tone(1300, .015, 'square', .015);
        }, 70);
      }, 380);
    });
    onRelease(el, stop);
  }

  addEventListener('contextmenu', e => e.preventDefault());

  /* ---------- build dynamic bits ---------- */
  const sysEl = $('sys');
  C.SYS.forEach(([k, l]) => {
    const b = document.createElement('button');
    b.className = 'sw';
    b.dataset.k = k;
    b.innerHTML = `<span>${l}</span><span class="tog"></span>`;
    tap(b, () => {
      const no = C.toggleSys(k);
      if (no) return no;
      tone(C.S.sys[k] ? 700 : 300, .08, 'sine', .06);
    });
    sysEl.append(b);
  });
  const ANN = [
    'OVERTEMP', 'ENGINE OUT', 'LOW FUEL', 'STAGE EMPTY', 'MAX-Q', 'HIGH G', 'HULL HEAT', 'NO HYDRAULICS',
    'COMMS LOST', 'CABIN PRESS', 'AP DISCONNECT', 'LEGS UP'
  ];
  const annEl = $('annun');
  ANN.forEach(n => {
    const d = document.createElement('div');
    d.className = 'an';
    d.textContent = n;
    d.dataset.n = n;
    annEl.append(d);
  });
  const tempsEl = $('temps');

  function buildTemps() {
    const s = C.S, lbls = C.stg().labels;
    tempsEl.innerHTML = '';
    lbls.forEach((l, i) => {
      tempsEl.insertAdjacentHTML(
        'beforeend',
        `<div class="tcol"><b data-t="${i}">15°</b><div class="tbar" data-b="${i}"><div class="fill"></div><div class="mk" style="bottom:50%"></div><div class="mk r" style="bottom:83.3%"></div></div><span>${l}</span></div>`
      );
    });
    tempsEl.dataset.stage = C.V.id + s.stage;
  }

  buildTemps();
  const lb = $('lightbar');
  for (let i = 0; i < 10; i++) lb.append(document.createElement('i'));
  const warpEl = $('warp');
  ['A', 1, 5, 50, 1000].forEach(w => {
    const b = document.createElement('button');
    b.className = 'btn sm';
    b.textContent = w === 'A' ? 'AUTO ▶▶' : w + '×';
    b.dataset.w = w;
    tap(b, () => {
      const no = C.setWarp(w === 'A' ? 0 : w);
      if (!no && w === 'A') toast('AUTO time: skips the long waits when autopilot is flying', '');
      return no;
    });
    warpEl.append(b);
  });

  /* ---------- wire controls ---------- */
  holdBtn($('powerAll'), 700, () => {
    const no = C.powerAll();
    if (no) return no;
    SND.success();
  });
  tap($('preheat'), () => C.togglePreheat());
  const guard = $('guard');
  tap($('cover'), () => {
    const no = C.setCover(!C.S.cover);
    if (no) return no;
    tone(C.S.cover ? 500 : 250, .12, 'triangle', .08);
  });
  tap($('arm'), () => {
    if (!C.S.cover) return 'Lift the safety cover first!';
    const no = C.toggleArm();
    if (no) return no;
    if (C.S.armed) SND.alarm();
  });
  holdBtn($('launch'), 1200, () => C.startCountdown(), () => C.S.launched
    ? 'Already flying!'
    : C.S.cd !== null ? 'Countdown running!'
    : C.firstNoGo() ? `Not ready: ${C.firstNoGo()} is NO-GO`
    : null);
  tap($('cdhold'), () => C.toggleCdHold());
  holdBtn($('stage'), 700, () => C.stageSep(), () => !C.nextSep()
    ? 'Nothing left to separate!'
    : !C.S.launched ? 'Can\'t separate on the pad!'
    : null);
  holdBtn($('abort'), 1200, () => C.abort());
  holdBtn($('reset'), 800, () => { openHangar(); });

  let surprises = null; // null: on when there is an engineer on board, off when flying alone
  let applied = false; // what we last set, to notice when the engineer changed it
  const wantSurprises = () => surprises == null ? Coop.mode === 'host' && Coop.players.some(p => p.job === 'ENGINEER' && p.on) : surprises;

  /* the captain's mission also starts on the other iPads; there it is only shown (remote) */
  function newMission(veh, mis, remote, stay) {
    if (Coop.mode === 'guest' && !remote) return 'Only the captain picks the mission!';
    if (!remote && C.S.surprises !== applied) surprises = C.S.surprises;
    C.reset(veh, mis);
    if (!remote) {
      Core.setSurprises(applied = wantSurprises());
      Coop.live = true;
      Coop.mission(veh, mis);
    }
    const V = C.V;
    logEl.innerHTML = '';
    acked.clear();
    ovlShown = null;
    $('ovl').classList.add('hidden');
    if (!stay) $('hangar').classList.add('hidden');
    buildTemps();
    Graphics.clearScene();
    acc = 0;
    document.querySelectorAll('.col').forEach(c => c.scrollTop = 0);
    if (remote) {
      if (!stay) toast(`🚀 ${V.name}`, 'good');
    } else if (mis === 'ROVERMOON' || mis === 'ROVERMARS') {
      C.hooks.log(`${C.S.rover.car.name} READY AT THE BASE. Find all 5 places!`, 'info');
    } else if (mis === 'MOONPRAC' || mis === 'RUNWAY' || mis === 'MARSPRAC' || mis === 'FLOPPRAC') {
      C.apToggle();
      C.hooks.log(
        mis === 'MARSPRAC'
          ? 'XM-90 MARS SHIP AT THE EDGE OF THE ATMOSPHERE'
          : mis === 'RUNWAY' ? 'ER-47 ON FINAL APPROACH'
          : mis === 'FLOPPRAC' ? 'ST-33 FALLING BELLY FIRST FROM 10 km'
          : 'SL-84 LANDER 2.6 km ABOVE THE MOON', 'info'
      );
      toast('Autopilot is on. Grab the joystick or throttle any time to fly it yourself!', 'good');
    } else if (mis === 'DOCKPRAC') {
      C.hooks.log(`${V.short} FLOATING 120 m FROM THE SPACE STATION`, 'info');
      toast('Push with the joystick, let go to drift. Or let the AUTOPILOT dock!', 'good');
    } else {
      C.hooks.log(`EZ SPACE — ${V.name} ON PAD 39A. Follow the green STEP hints!`, 'info');
      toast(`🚀 ${V.short} is on the pad!`, 'good');
    }
  }

  // throttle
  const thr = $('thr');

  function thrFromEv(e) {
    const r = thr.getBoundingClientRect();
    const t = 1 - clamp((e.clientY - r.top - 25) / (r.height - 50), 0, 1);
    if (Math.round(t * 20) !== thr._n) tone(600 + t * 800, .015, 'square', .02);
    thr._n = Math.round(t * 20);
    if (C.manualThrottle(Math.round(t * 100) / 100)) thr._d = false; // the controls were taken back
  }

  thr.addEventListener('pointerdown', e => {
    e.preventDefault();
    const no = Coop.can('manualThrottle');
    if (no) return refuse(thr, no);
    thr.setPointerCapture(e.pointerId);
    thr._d = true;
    buzz(8);
    thrFromEv(e);
  });
  thr.addEventListener('pointermove', e => {
    if (thr._d) thrFromEv(e);
  });
  ['pointerup', 'pointercancel'].forEach(ev => thr.addEventListener(ev, () => thr._d = false));
  document.querySelectorAll('[data-thr]').forEach(b => tap(b, () => C.manualThrottle(+b.dataset.thr)));
  tap($('engine'), () => C.setEngine(!C.S.engine));
  // autopilot
  tap($('ap'), () => C.apToggle());
  document.querySelectorAll('[data-mode]').forEach(b => tap(b, () => {
    const m = C.apMode(b.dataset.mode);
    if (m) return m;
    if ((b.dataset.mode === 'HOME' && C.onWorld() || b.dataset.mode === 'MARS' && C.onMoon()) && !C.S.ap.on) {
      return C.apToggle();
    }
  }));
  tap($('flag'), () => C.plantFlag());
  tap($('rock'), () => C.grabRock());
  tap($('skip'), () => C.skipCruise());
  tap($('rover'), () => C.toggleRover());
  tap($('refuel'), () => C.refuel());
  tap($('goMars'), () => {
    if (!C.onMoon()) return 'Land on the Moon first — the Moon base has the fuel!';
    return C.goMars();
  });
  tap($('ovlMars'), () => {
    $('ovl').classList.add('hidden');
    return C.goMars();
  });
  tap($('bay'), () => C.toggleBay());
  tap($('armBot'), () => C.toggleArmBot());
  tap($('sat'), () => C.deploySat());
  tap($('dock'), () => C.dockButton());
  // engineer
  tap($('drill'), () => C.drill());
  tap($('surprises'), () => {
    const on = !C.S.surprises, no = C.setSurprises(on);
    if (no) return no;
    toast(on ? 'Surprises are on. Something may break in flight!' : 'Surprises are off', '');
  });
  tap($('fixIt'), () => {
    const no = Coop.can('repair');
    if (no) return no;
    $('bench').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  repeatBtn($('altM'), n => C.adjust('alt', -(n > 20 ? 25 : n > 8 ? 5 : 1)));
  repeatBtn($('altP'), n => C.adjust('alt', n > 20 ? 25 : n > 8 ? 5 : 1));
  repeatBtn($('spdM'), n => C.adjust('spd', -(n > 20 ? 100 : n > 8 ? 50 : 10)));
  repeatBtn($('spdP'), n => C.adjust('spd', n > 20 ? 100 : n > 8 ? 50 : 10));
  // joystick
  const joy = $('joy'), knob = joy.querySelector('.knob');

  function joyDrop() {
    joy._d = false;
    knob.style.setProperty('--jx', '0px');
    knob.style.setProperty('--jy', '0px');
  }

  function joyMove(e) {
    const r = joy.getBoundingClientRect(), rad = r.width / 2 - 40;
    let dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2;
    const m = Math.hypot(dx, dy);
    if (m > rad) {
      dx *= rad / m;
      dy *= rad / m;
    }
    knob.style.setProperty('--jx', dx + 'px');
    knob.style.setProperty('--jy', dy + 'px');
    if (C.joystick(dx / rad, -dy / rad, true)) joyDrop(); // the controls were taken back
  }

  joy.addEventListener('pointerdown', e => {
    e.preventDefault();
    const no = C.manualOverride();
    if (no) return refuse(joy, no);
    joy.setPointerCapture(e.pointerId);
    joy._d = true;
    buzz(10);
    click();
    if (!C.S.sys.hyd) {
      refuse(joy, 'No hydraulic pressure! Turn on HYDRAULICS');
    } else if (!C.S.launched) {
      toast('Steering works once you\'re flying!', '');
    }
    joyMove(e);
  });
  joy.addEventListener('pointermove', e => {
    if (joy._d) joyMove(e);
  });
  ['pointerup', 'pointercancel'].forEach(ev => joy.addEventListener(ev, () => {
    if (joy._d) C.joystick(0, 0, false);
    joyDrop();
  }));
  document.querySelectorAll('[data-att]').forEach(b => tap(b, () => C.setAtt(b.dataset.att)));
  // brakes
  tap($('airbrake'), () => C.toggleAirbrake());
  tap($('gear'), () => C.toggleGear());
  holdBtn($('chute'), 600, () => C.deployChute());
  holdBtn($('ebrake'), 900, () => C.eBrake());
  const rb = $('retro');
  rb.addEventListener('pointerdown', e => {
    e.preventDefault();
    try {
      rb.setPointerCapture(e.pointerId);
    } catch (_) {}
    const no = C.setRetro(true);
    if (no) return refuse(rb, no);
    rb.classList.add('on');
    buzz(15);
    click();
    if (!C.S.launched) toast('Retro thrusters only work in flight', '');
  });
  onRelease(rb, () => {
    if (rb.classList.contains('on')) C.setRetro(false);
    rb.classList.remove('on');
  });
  // fun
  const RADIO = [
    'EZ SPACE CAPCOM: "SL-84, EZ Control — loud and clear!"',
    'CAPCOM: "Looking good, SL-84. Trajectory is nominal."', 'FLIGHT: "All stations, we are GO."',
    'EZ SPACE: "Godspeed, SL-84 Hyper Speed. The whole team is watching!"',
    'CAPCOM: "Copy that. Enjoy the view up there!"'
  ];
  tap($('radio'), () => {
    if (!C.S.sys.comms) return 'Radio is off — turn on COMMS';
    [1200, 1200, 900].forEach((f, i) => tone(f, .08, 'sine', .06, i * .12));
    logLine(
      RADIO[Math.floor(Math.random() * RADIO.length)].replace(/SL-84( Hyper Speed)?/g, C.V.short) +
        (C.S.body === 'MARS' || C.S.body === 'SUN' ? ` (signal took ${C.lightMin()} min)` : ''), 'info'
    );
  });
  tap($('horn'), () => {
    for (let i = 0; i < 4; i++) tone(i % 2 ? 520 : 700, .22, 'sawtooth', .07, i * .22);
  });
  tap($('cabinLt'), () => {
    view.cabin = (view.cabin + 1) % 4;
    $('cabinLt').classList.toggle('on', view.cabin > 0);
    $('cabinLt').textContent = ['CABIN LIGHTS', 'CABIN: WHITE', 'CABIN: RED (NIGHT)', 'CABIN: PARTY'][view.cabin];
  });
  tap($('landLt'), () => {
    view.landLights = !view.landLights;
    $('landLt').classList.toggle('on', view.landLights);
  });
  tap($('camera'), () => {
    tone(2000, .03, 'square', .05);
    noise(.15, .2, 4000);
    view.flash = 1;
    const s = C.S;
    logLine(`📸 PHOTO TAKEN at ${fmtAlt(s.alt)}, ${Math.hypot(s.vx, s.vy).toFixed(0)} m/s`, 'info');
  });
  tap($('status'), () => {
    const s = C.S, dv = C.deltaV();
    toast(`${C.phase()} · ${fmtAlt(s.alt)} · Δv left ${dv.toFixed(0)} m/s`, '');
    logLine(
      `STATUS: ${C.phase()} — ALT ${fmtAlt(s.alt)}, Δv ${dv.toFixed(0)} m/s, MAX G ${s.maxG.toFixed(1)}`,
      'info'
    );
  });
  // header
  let acked = new Set();
  tap($('mc'), () => {
    Object.entries(C.warnings()).forEach(([k, v]) => v && acked.add(k));
    tone(500, .08, 'sine', .06);
  });
  tap($('snd'), () => {
    A.on = !A.on;
    $('snd').textContent = A.on ? 'SOUND ON' : 'SOUND OFF';
  });
  tap($('fs'), () => {
    const d = document;
    if (!d.fullscreenElement) {
      (d.documentElement.requestFullscreen || d.documentElement.webkitRequestFullscreen || (() => {})).call(d.documentElement);
    } else {
      d.exitFullscreen && d.exitFullscreen();
    }
  });
  tap($('trajMode'), () => {
    view.map = { AUTO: 'LOCAL', LOCAL: 'GLOBAL', GLOBAL: 'SYSTEM', SYSTEM: 'SOLAR', SOLAR: 'AUTO' }[view.map];
    $('trajMode').textContent = view.map;
  });
  let ovlShown = null;
  tap($('ovlAgain'), () => {
    $('ovl').classList.add('hidden');
    if (!C.onWorld()) openHangar();
  });
  tap($('ovlClose'), () => {
    $('ovl').classList.add('hidden');
    if (C.onWorld() && !Coop.can('apMode')) {
      C.apMode('HOME');
      if (!C.S.ap.on) return C.apToggle();
    }
  });

  /* ---------- UI update ---------- */
  const sysBtns = [...sysEl.children];
  function setOn(el, on) { el.classList.toggle('on', !!on); }
  const setT = (el, t) => {
    if (el.firstChild.textContent !== t) el.firstChild.textContent = t;
  };
  const setS = (el, t) => {
    const q = el.querySelector('.sub');
    if (q && q.textContent !== t) q.textContent = t;
  };
  let alarmT = 0, fbKey = '';

  function fuelBars(s, V) {
    const el = $('fuelBars');
    if (fbKey !== V.id) {
      fbKey = V.id;
      el.innerHTML = '';
      const mk = (id, n, p) => el.insertAdjacentHTML(
        'beforeend',
        `<div class="fbar" data-f="${id}"><i></i><span><em>${n}${p ? ' · ' + p : ''}</em><b></b></span></div>`
      );
      if (V.boost) mk('B', V.boost.name, V.boost.solid ? 'SOLID' : '');
      V.stages.forEach((q, i) => mk(i, q.name, q.thrust ? q.prop : ''));
    }
    el.querySelectorAll('.fbar').forEach(d => {
      const k = d.dataset.f;
      const bo = k === 'B';
      const i = +k;
      const gone = bo ? !s.boost.on : i < s.stage;
      const f = bo ? s.boost.fuel / V.boost.fuel : s.fuel[i] / V.stages[i].fuel;
      const act = bo ? s.boostFrac > 0 : i === s.stage;
      const cap = !bo && !V.stages[i].thrust;
      d.className = 'fbar' + (gone ? ' gone' : act ? ' act' : '');
      d.querySelector('i').style.width = (gone ? 0 : cap ? 100 : f * 100) + '%';
      d.querySelector('b').textContent = gone ? 'DROPPED' : cap ? 'CREW' : Math.round(f * 100) + '%';
    });
  }

  function hintText(s, ready) {
    const ap = s.ap, n = C.nextSep();
    if (s.done === 'LOST') return '💥 Hold NEW MISSION to rebuild';
    if (s.wait) return s.time < s.wait.full ? '⛽ REFUELLING ▸ one minute until the tanks are full!' : '🪐 WAITING ▸ watch the planets move on the map!';
    if (s.rover) {
      const n = Rover.next(s.rover), site = Rover.siteHere(s.rover);
      if (site) return `🪨 ${site.name}! Stop, then tap COLLECT`;
      if (s.rover.auto) return `SELF-DRIVING ▸ ${n.name}`;
      return `${n.kind === 'base' ? '🏁 ALL FOUND! Drive to the BASE' : `🚙 DRIVE TO ${n.name}`} ${n.x > s.rover.x ? '▶' : '◀'} ${Math.abs(n.x - s.rover.x).toFixed(0)} m`;
    }
    if (s.done === 'LANDED') {
      return s.body === 'MARS'
        ? (s.flag
          ? '🌍 COME HOME refuels, waits for the planets, then flies back'
          : '🔴 YOU\'RE ON MARS! Plant the flag, then grab some rocks')
        : s.body === 'MOON' ? (s.flag
          ? `🔴 GO TO MARS${C.V.reuse ? '' : ' (board the Mars ship)'} or 🌍 COME HOME`
          : '🌙 YOU\'RE ON THE MOON! Plant the flag, then grab some rocks')
        : '🏁 HOME SAFE! Hold NEW MISSION to fly again';
    }
    if (s.rollout) return 'BRAKE! ▸ DRAG CHUTE and hold WHEEL BRAKES';
    if (s.padAbort) return '🪂 PAD ABORT! The capsule lands by itself on parachutes';
    const cargo = C.V.cargo != null;
    if (s.docked) return '🧑‍🚀 WELCOME ABOARD! ▸ UNDOCK, or AUTOPILOT ▸ COME HOME';
    if (s.launched && !ap.on && C.nearStation()) {
      if (C.isShuttle() && !s.bay) return 'Open the BAY DOORS ▸ the docking port is inside!';
      return 'DOCK BY HAND ▸ joystick pushes, let go to drift, hold STOP DRIFTING to stop';
    }
    if (s.launched) {
      if (ap.on) {
        if (cargo && ap.stage === 'ORBIT') {
          if (!s.sat && !s.satOut) return 'IN ORBIT! ▸ AUTOPILOT ▸ SPACE STATION';
          return !s.sat
            ? 'SATELLITE AWAY! ▸ AUTOPILOT ▸ COME HOME'
            : !s.bay ? 'IN ORBIT! ▸ Open the BAY DOORS'
            : !s.arm ? 'Now extend the CANADARM'
            : 'Release the satellite!';
        }
        return `AUTOPILOT FLYING ▸ ${C.modeName(ap.mode)}`;
      }
      if (s.boost.on && s.boost.fuel <= 0 || n && C.stg().thrust && s.fuel[s.stage] <= 0) {
        return `EMPTY! ▸ Hold DROP to separate the ${n.n}`;
      }
      if (s.body !== 'EARTH') return 'TIP ▸ AUTOPILOT can land — or steer with the joystick and throttle';
      if (C.orbiter() && s.alt < 40000) return 'GLIDING ▸ joystick up to flare, legs down, land gently';
      if (s.peri > 100000) {
        return cargo
          ? 'IN ORBIT! Try the BAY DOORS, the SPACE STATION or COME HOME'
          : C.V.reuse ? 'IN ORBIT! Try MOON LANDING, GO TO MARS or COME HOME'
          : 'IN ORBIT! Try AUTOPILOT ▸ MOON LANDING or COME HOME';
      }
      return 'TIP ▸ ENGAGE AUTOPILOT and it will fly for you';
    }
    if (s.cd !== null) return s.cdHold ? 'COUNTDOWN HOLDING ▸ tap RESUME COUNT' : 'HERE WE GO! 🚀';
    if (!['avionics', 'fuel', 'hyd', 'cool'].every(k => s.sys[k])) {
      return 'STEP 1 ▸ POWER UP SYSTEMS (avionics, pumps, hydraulics, coolant)';
    }
    if (!ready) {
      return s.preheat ? 'STEP 2 ▸ ENGINES WARMING UP… watch the bars' : 'STEP 2 ▸ PREHEAT ENGINES';
    }
    if (!s.cover) return 'STEP 3 ▸ LIFT THE RED SAFETY COVER';
    if (!s.armed) return 'STEP 4 ▸ TAP MASTER ARM';
    if (!ap.on) return 'STEP 5 ▸ ENGAGE AUTOPILOT (or skip it and fly by hand!)';
    return 'STEP 6 ▸ HOLD THE GREEN LAUNCH BUTTON!';
  }

  /* in co-op the launch steps say who has to do them */
  function crewHint(text) {
    const step = /^STEP (\d) ▸ (.*)/.exec(text);
    if (!Coop.mode || !step) return text;
    const p = +step[1] < 3 ? Coop.owner('ENGINEER') : Coop.holder;
    return p === Coop.me ? text : `WAITING FOR ${p.name.toUpperCase()} ▸ ${step[2]}`;
  }

  /* clock, phase and power switches */
  function updateHeader(f) {
    const { s, V } = f;
    $('clock').textContent = metStr();
    $('phase').textContent = C.phase();
    setT($('shipName'), V.name);
    sysBtns.forEach(b => setOn(b, s.sys[b.dataset.k]));
    $('sysCount').textContent = `${Object.values(s.sys).filter(Boolean).length}/8`;
  }

  /* engine temperatures */
  function updatePreheat(f) {
    const { s, V, st, ready } = f;
    if (tempsEl.dataset.stage !== V.id + s.stage) buildTemps();
    $('engLbl').textContent = st.eng;
    s.temps.forEach((t, i) => {
      const b = tempsEl.querySelector(`[data-b="${i}"]`), l = tempsEl.querySelector(`[data-t="${i}"]`);
      if (!b) return;
      b.querySelector('.fill').style.height = clamp(t / 1200 * 100, 0, 100) + '%';
      l.textContent = Math.round(t) + '°';
      b.classList.toggle('out', !s.engOK[i]);
    });
    const phs = $('phStat');
    if (s.stage > 0) {
      phs.textContent = st.thrust ? 'NO PREHEAT NEEDED' : 'CAPSULE — THRUSTERS ONLY';
      phs.className = 'status info';
    } else if (s.engOK.some(o => !o)) {
      phs.textContent = 'ENGINE COOLING DOWN…';
      phs.className = 'status bad';
    } else if (ready) {
      phs.textContent = '✓ ENGINES HOT — READY';
      phs.className = 'status ok';
    } else if (s.preheat) {
      phs.textContent = `HEATING… ${Math.round(Math.min(...s.temps) / 600 * 100)}%`;
      phs.className = 'status warn';
    } else {
      phs.textContent = 'ENGINES COLD';
      phs.className = 'status';
    }
    setOn($('preheat'), s.preheat);
    setT($('preheat'), s.preheat ? 'PREHEAT ON' : 'PREHEAT ENGINES');
  }

  /* checklist, arming, countdown and staging */
  function updateLaunch(f) {
    const { s, st, ready, sh } = f;
    $('check').innerHTML = C.checklist().map(([n, ok]) => `<li><em>${n}</em><span class="${ok ? 'ok' : 'bad'}">${ok ? 'GO' : 'NO-GO'}</span></li>`).join('');
    guard.classList.toggle('open', s.cover);
    setOn($('arm'), s.armed);
    $('arm').classList.add('a');
    setT($('arm'), s.armed ? 'MASTER ARM: ARMED' : 'MASTER ARM: SAFE');
    $('next').textContent = crewHint(hintText(s, ready));
    const Lb = $('launch');
    Lb.classList.toggle('locked', !!C.firstNoGo() || s.launched || s.cd !== null);
    setT(Lb, s.cd !== null ? `T-${Math.ceil(s.cd)}` : s.launched ? 'LAUNCHED' : 'HOLD TO LAUNCH');
    setOn($('cdhold'), s.cdHold);
    $('cdhold').textContent = s.cdHold ? 'RESUME COUNT' : 'HOLD COUNT';
    const n = C.nextSep(), sb = $('stage');
    sb.classList.toggle('locked', !n || !s.launched);
    setT(sb, n ? 'HOLD: DROP' : 'ALL STAGES DROPPED');
    setS(sb, n ? `${n.n} · ${C.sepsLeft()} left` : 'crew cabin only');
    setS($('abort'), s.launched
      ? (s.rover ? 'only for flying' : 'get the crew home safely')
      : s.cd !== null ? 'stop the countdown'
      : sh || f.V.flop ? 'crew to the escape baskets'
      : 'fire the escape system');
    setOn(
      sb,
      !!n && s.launched && !s.ap.on &&
        (s.boost.on && s.boost.fuel <= 0 || !s.boost.on && st.thrust && s.fuel[s.stage] <= 0)
    );
  }

  /* flight data */
  function updateReadouts(f) {
    const { s, V, st, v, moon, mars, sun, noair } = f;
    const far = s.body === 'EARTH' && s.ap.mode !== 'MARS' && !s.noMoon && (s.apo > 1e8 || s.alt > 2e7);
    $('lAlt').textContent = sun ? 'FROM THE SUN' : 'ALTITUDE';
    $('rAlt').textContent = fmtAlt(s.alt);
    $('rVel').textContent = `${v.toFixed(0)} m/s`;
    $('rVs').textContent = `${s.vy >= 0 ? '▲' : '▼'} ${Math.abs(s.vy).toFixed(Math.abs(s.vy) < 20 ? 1 : 0)}`;
    if (sun) {
      const to = s.ap.to || 'MARS';
      $('lDr').textContent = 'TO ' + to;
      $('rDr').textContent = fmtAlt(C.dist(to));
    } else {
      $('lDr').textContent = far && s.vy > 0 ? 'TO THE MOON' : moon ? 'SIDEWAYS' : 'DOWNRANGE';
      $('rDr').textContent = far && s.vy > 0
        ? fmtAlt(C.moonDist())
        : moon ? `${Math.abs(s.vx).toFixed(1)} m/s`
        : `${(s.phi * C.body().R / 1000).toFixed(s.phi > .02 ? 0 : 1)} km`;
    }
    $('rApo').textContent = s.launched && !s.done ? fmtKm(s.apo) : '—';
    $('rPeri').textContent = s.launched && !s.done ? fmtKm(s.peri) : '—';
    $('rG').textContent = `${s.g.toFixed(1)} g`;
    const sos = s.alt < 11000 ? 340 - 0.0041 * s.alt : 295;
    $('rMach').textContent = !noair && s.alt < 80000 ? (v / (mars ? 230 : sos)).toFixed(2) : 'NO AIR';
    $('rQ').textContent = `${(s.q / 1000).toFixed(1)} kPa`;
    $('rDv').textContent = `${C.deltaV().toFixed(0)} m/s`;
    const g = C.body().GM / Math.pow(C.body().R + s.alt, 2);
    const th = st.thrust * C.working() + (s.boost.on && s.boost.fuel > 0 ? V.boost.thrust : 0);
    $('rTwr').textContent = s.alt > 5e6 ? '—' : (th / (s.mass * g)).toFixed(2);
    $('rHull').textContent = `${Math.round(s.hull)}°C`;
    $('rHull').style.color = s.hull > 1100 ? '#ff6b6b' : s.hull > 400 ? '#ffb020' : '';
    $('adiTxt').textContent = `PITCH ${Math.round(s.pitch)}°`;
    $('lVs').textContent = s.rover ? 'SLOPE' : 'VERT SPEED';
    if (s.rover) {
      const r = s.rover, d = r.x - 14;
      $('lAlt').textContent = 'DRIVEN';
      $('rAlt').textContent = `${Math.round(r.odo)} m`;
      $('rVel').textContent = `${Math.abs(r.v * 3.6).toFixed(0)} km/h`;
      $('rVs').textContent = r.air > .1 ? 'JUMP!' : `${r.tilt >= 0 ? '▲' : '▼'} ${Math.abs(r.tilt * 57.3).toFixed(0)}°`;
      $('lDr').textContent = 'FROM BASE';
      $('rDr').textContent = `${Math.abs(d).toFixed(0)} m`;
    }
  }

  /* throttle, engine and fuel */
  function updateThrottle(f) {
    const { s, V, st } = f;
    thr.style.setProperty('--t', s.throttle);
    $('thrHd').textContent = Math.round(s.throttle * 100);
    $('thrTxt').textContent = `${Math.round(s.thrustFrac * 100)}% THRUST`;
    const eb = $('engine');
    setOn(eb, s.engine);
    eb.textContent = s.engine
      ? 'ENGINE RUNNING — TAP TO CUT'
      : !st.thrust ? 'CAPSULE — NO MAIN ENGINE'
      : s.launched ? 'ENGINE OFF — TAP TO IGNITE'
      : 'ENGINE: SEQUENCER CONTROL';
    fuelBars(s, V);
  }

  /* autopilot and steering modes */
  function updateAutopilot(f) {
    const { s, V, sh } = f;
    if (s.rover) {
      const r = s.rover;
      setOn($('ap'), r.auto);
      $('ap').textContent = r.auto ? 'SELF-DRIVING ON' : 'START SELF-DRIVING';
      $('apLbl').textContent = 'ROVER';
      $('apStat').textContent = r.auto ? r.sub : 'YOU ARE DRIVING';
      $('sasLbl').textContent = 'STEER THE ROVER';
      document.querySelectorAll('[data-mode]').forEach(b => {
        setOn(b, false);
        b.classList.add('locked');
      });
      document.querySelectorAll('[data-att]').forEach(b => setOn(b, false));
      return;
    }
    setOn($('ap'), s.ap.on);
    $('ap').textContent = s.ap.on ? 'AUTOPILOT ENGAGED' : 'ENGAGE AUTOPILOT';
    $('apLbl').textContent = s.ap.on ? C.modeName(s.ap.mode) : 'OFF';
    $('apStat').textContent = s.ap.on ? s.ap.sub : `STANDBY — ${C.modeName(s.ap.mode)}`;
    const mm = $('modeMoon');
    mm.dataset.mode = V.port ? 'DOCK' : 'MOON'; // ships that can dock get the station in place of the Moon
    setT(mm, V.port ? 'SPACE STATION' : 'MOON LANDING');
    setS(mm, V.port ? (s.docked ? 'docked!' : 'fly there & dock') : V.near ? 'too far for this ship' : 'fly there & land');
    document.querySelectorAll('[data-mode]').forEach(b => {
      setOn(b, s.ap.mode === b.dataset.mode);
      b.classList.toggle(
        'locked',
        (sh && b.dataset.mode === 'ALT') || V.near && ['MOON', 'MARS'].includes(b.dataset.mode) ||
          b.dataset.mode === 'MARS' && !V.reuse && !C.onMoon()
      );
    });
    setT($('modeOrbit'), V.hop ? 'HOP TO SPACE' : 'ORBIT');
    setS($('modeOrbit'), V.hop ? 'up and back down' : 'fly to orbit');
    setS($('modeMars'), sh ? 'not in a shuttle!' : V.near ? 'too far for this ship' : V.reuse ? 'land on the red planet' : 'from the Moon base');
    setS(
      $('modeHome'),
      s.body !== 'EARTH' ? 'fly back to Earth' : sh ? 're-enter & glide to runway' : V.flop ? 'belly flop & land' : 're-enter & splash down'
    );
    $('altV').textContent = `${s.ap.alt} km`;
    $('spdV').textContent = `${s.ap.spd} m/s`;
    document.querySelectorAll('[data-att]').forEach(b => setOn(b, !s.ap.on && s.att === b.dataset.att));
    $('sasLbl').textContent = s.ap.on ? 'AUTOPILOT' : s.att;
  }

  /* brakes, legs and parachute */
  function updateBrakes(f) {
    const { s, V, sh, mars, noair } = f;
    const ab = $('airbrake'), gr = $('gear'), ch = $('chute');
    setOn(ab, s.airbrake);
    setT(ab, sh ? 'SPEED BRAKE' : 'AIR BRAKES');
    setS(ab, noair ? 'no air here!' : sh ? 'split rudder' : V.flop ? 'flaps' : 'grid fins');
    setT(rb, s.rover ? 'ROVER BRAKES' : s.rollout ? 'WHEEL BRAKES' : C.nearStation() ? 'STOP DRIFTING' : 'RETRO THRUST');
    setOn(gr, s.gear && C.hasLegs());
    setT(gr, sh ? 'LANDING GEAR' : 'LANDING LEGS');
    setS(gr, V.legs === -1 ? 'none on this ship' : !C.hasLegs() ? 'left with the lander' : s.gear ? 'down & locked' : 'stowed');
    gr.classList.toggle('locked', !C.hasLegs());
    setOn(ch, s.chute === 'OPEN');
    setT(
      ch,
      s.chute === 'OPEN'
        ? 'HOLD: CUT CHUTE'
        : s.chute === 'CUT' ? 'CHUTE USED'
        : sh ? 'HOLD: DRAG CHUTE'
        : 'HOLD: PARACHUTE'
    );
    setS(ch, mars ? 'air too thin!' : noair ? 'no air here!' : sh ? 'on the runway' : V.flop ? 'lands on engines' : 'below 15 km');
  }

  /* flag, rocks, refuelling and payload bay */
  function updateActions(f) {
    const { s, V, moon, mars } = f;
    const cargo = V.cargo != null;
    $('actSL').hidden = cargo || !!V.hop;
    $('actER').hidden = !cargo;
    $('actPanel').hidden = !!V.hop;
    $('actLbl').textContent = s.rover ? s.rover.car.name : cargo ? 'PAYLOAD BAY' : mars ? 'ON MARS' : moon ? 'MOONWALK' : 'SURFACE';
    $('goMars').classList.toggle('locked', !C.onMoon());
    $('refuel').classList.toggle('locked', !C.onWorld() || !V.reuse);
    setOn($('refuel'), s.wait);
    setT($('goMars'), V.reuse ? 'GO TO MARS' : 'BOARD MARS SHIP');
    setOn($('rover'), s.rover);
    $('rover').classList.toggle('locked', !C.onWorld() || !!s.wait);
    setT($('rover'), s.rover ? 'PARK ROVER' : 'DRIVE ROVER');
    setS($('rover'), s.rover ? 'drives back to the base' : C.onWorld() ? 'explore around the base' : 'waiting on the Moon and Mars');
    setT($('rock'), s.rover ? 'COLLECT' : 'GRAB ROCK');
    ['flag', 'rock'].forEach(k => $(k).classList.toggle('locked', !C.onWorld()));
    setOn($('flag'), s.flag);
    setS($('rock'), `${s.rocks} collected`);
    setOn($('bay'), s.bay);
    setOn($('armBot'), s.arm);
    setOn($('sat'), s.satOut);
    $('bay').classList.toggle('locked', !C.cargoStage());
    $('armBot').classList.toggle('locked', !s.bay);
    $('sat').classList.toggle('locked', !s.arm && !s.satOut);
    setS($('sat'), s.satOut ? 'in orbit!' : s.sat ? 'ready' : 'food on board');
    setOn($('dock'), s.docked);
    $('dock').classList.toggle('locked', !!s.done || s.stage > V.cargo);
    setT($('dock'), s.docked ? 'UNDOCK' : 'GO TO THE SPACE STATION');
    setS($('dock'), s.docked ? 'back away slowly' : 'fly there and dock');
  }

  /* time speed buttons */
  function updateWarp({ s }) {
    warpEl.querySelectorAll('button').forEach(b => setOn(
      b, b.dataset.w === 'A' ? s.autoW : !s.autoW && +b.dataset.w === s.warp
    ));
  }

  /* warning lights and cabin lights */
  function updateWarnings(f) {
    const { s } = f;
    const w = C.warnings();
    const active = Object.keys(w).filter(k => w[k]);
    acked.forEach(k => {
      if (!w[k]) acked.delete(k);
    });
    annEl.querySelectorAll('.an').forEach(d => {
      const lv = w[d.dataset.n];
      d.className = 'an' + (lv === 2 ? ' l2' : lv === 1 ? ' l1' : '');
    });
    const unacked = active.filter(k => !acked.has(k));
    $('mc').classList.toggle('alarm', unacked.length > 0);
    if (unacked.some(k => w[k] === 2) && performance.now() - alarmT > 1500) {
      alarmT = performance.now();
      tone(880, .12, 'square', .04);
      tone(660, .12, 'square', .04, .14);
    }
    const t = performance.now() / 1000;
    lb.querySelectorAll('i').forEach((d, i) => {
      d.style.background = s.sys.lights
        ? (view.cabin === 3
          ? `hsl(${(t * 200 + i * 36) % 360},100%,55%)`
          : ((Math.floor(t * 4) % 10) === i ? '#3dff8a' : '#123'))
        : '#1a1f25';
    });
  }

  /* the engineer's bench: what is broken and the buttons that fix it */
  let benchWas = '';
  function updateBench({ s }) {
    const v = C.bench(), mine = !Coop.can('repair');
    $('fixCount').textContent = `${s.fixed} FIXED`;
    $('fixJob').hidden = !v;
    $('fixIdle').hidden = !!v;
    $('fixName').textContent = v ? v.title : 'ALL SYSTEMS GOOD';
    $('fixName').className = 'status ' + (!v ? 'ok' : Faults.JOBS[s.fault.k].calm ? 'info' : 'bad');
    $('bench').classList.toggle('broken', !!v);
    setOn($('surprises'), s.surprises);
    setT($('surprises'), `SURPRISES: ${s.surprises ? 'ON' : 'OFF'}`);
    const go = $('fixIt');
    go.hidden = !v || !!s.done;
    go.classList.toggle('red', !!v && !Faults.JOBS[s.fault.k].calm);
    if (!v) {
      benchWas = '';
      return;
    }
    setT(go, v.title);
    setS(go, mine ? 'TAP TO FIX IT!' : `${Coop.owner('ENGINEER').name} is on it`);
    $('fixLeft').style.width = clamp(s.fault.left / 75 * 100, 0, 100) + '%';
    const now = s.fault.id + JSON.stringify(v);
    if (now === benchWas) return;
    benchWas = now;
    $('fixHow').textContent = v.how;
    $('fixBig').textContent = v.big;
    $('fixBig').hidden = !v.big;
    const box = $('fixBtns');
    box.style.gridTemplateColumns = `repeat(${v.cols}, minmax(0, 1fr))`;
    /* keep the same buttons while a job lasts, so fast taps are never lost */
    while (box.children.length > v.btns.length) box.lastChild.remove();
    while (box.children.length < v.btns.length) {
      const b = document.createElement('button');
      tap(b, () => C.repair(b._press));
      box.append(b);
    }
    v.btns.forEach(([press, name, sub, look], i) => {
      const b = box.children[i];
      b._press = press;
      b.className = 'btn' + ({ go: ' grn big', done: ' locked', warm: ' a on' }[look] || '');
      b.replaceChildren(name);
      if (sub) {
        const e = document.createElement('span');
        e.className = 'sub';
        e.textContent = sub;
        b.append(e);
      }
    });
  }

  /* end-of-flight card */
  function updateFlightCard(f) {
    const { s, V, sh, moon, mars } = f;
    const drove = s.roverDone && s.roverDone.body === s.body ? s.roverDone : null;
    const atBase = s.mission === 'ROVERMOON' || s.mission === 'ROVERMARS';
    const card = drove ? 'ROVER' + s.body : s.done + s.body;
    if (s.done && !drove && atBase && s.met < 1) ovlShown = card; // we start on the ground: no landing card
    if (s.done && !s.rover && ovlShown !== card) {
      ovlShown = card;
      const ev = s.events[s.events.length - 1] || {};
      const stats = `Farthest: ${fmtAlt(s.maxAlt)}\nTop speed: ${s.maxV.toFixed(0)} m/s ${s.maxV < 12000 ? `(Mach ${(s.maxV / 340).toFixed(1)})` : 'around the Sun'}\nMax G: ${s.maxG.toFixed(1)} g · Separations: ${s.seps}\nMission time: ${hms(s.met || 0)}`;
      const T = $('ovlT');
      const Z = $('ovlS');
      $('ovlMars').hidden = !(moon && s.done === 'LANDED');
      setT($('ovlAgain'), 'FLY AGAIN');
      setT($('ovlClose'), 'KEEP LOOKING');
      if (s.done === 'LOST') {
        T.textContent = '💥 RUD!';
        T.className = 'bad';
        Z.textContent = `Rapid Unscheduled Disassembly at ${Math.hypot(ev.vz || 0, ev.vh || 0).toFixed(0)} m/s.\n${s.body !== 'EARTH' ? 'Tip: legs down, and touch down slower than 8 m/s.' : sh ? 'Tip: pull the nose up just before the runway.' : V.flop ? 'Tip: stand the ship up and light the engines about 600 m up, or AUTOPILOT ▸ COME HOME.' : 'Tip: parachute below 15 km, or AUTOPILOT ▸ COME HOME.'}\n\n${stats}`;
      } else if (drove) {
        T.textContent = '🚙 ROVER MISSION COMPLETE!';
        T.className = 'ok';
        setT($('ovlMars'), V.reuse ? 'REFUEL & GO TO MARS' : 'BOARD THE MARS SHIP & GO!');
        Z.textContent = `You found all ${drove.found} places and drove ${Math.round(drove.odo)} m!\n${moon ? 'The Apollo 17 crew drove 36 km on the Moon in 1972.' : 'No one has driven on Mars yet. You are the first!'}\nSamples in the box: ${s.rocks}`;
        setT($('ovlAgain'), 'KEEP EXPLORING');
        setT($('ovlClose'), mars ? 'REFUEL & FLY HOME' : 'FLY HOME TO EARTH');
      } else if (mars) {
        T.textContent = '🔴 MARS LANDING!';
        T.className = 'ok';
        Z.textContent = `You are on another planet!\nTouchdown at ${(s.landV || 0).toFixed(1)} m/s after ${Math.round((s.met || 0) / 86400)} days.\nA radio message takes ${C.lightMin()} minutes to reach Earth.\n\n${stats}`;
        setT($('ovlAgain'), 'EXPLORE MARS');
        setT($('ovlClose'), 'REFUEL & FLY HOME');
      } else if (moon) {
        T.textContent = '🌙 MOON LANDING!';
        T.className = 'ok';
        setT($('ovlMars'), V.reuse ? 'REFUEL & GO TO MARS' : 'BOARD THE MARS SHIP & GO!');
        Z.textContent = `The ${V.short} touched down at ${(s.landV || 0).toFixed(1)} m/s.\nGo plant the EZ Space flag!\n\n${stats}`;
        setT($('ovlAgain'), 'EXPLORE THE MOON');
        setT($('ovlClose'), 'FLY HOME TO EARTH');
      } else if (s.padAbort) {
        T.textContent = '🪂 CREW SAFE!';
        T.className = 'ok';
        Z.textContent = `The escape system pulled the crew ${fmtAlt(s.maxAlt)} into the sky and the parachutes did the rest.\nThis saved two cosmonauts for real in 1983, when their Soyuz rocket caught fire on the pad!\n\nMax G: ${s.maxG.toFixed(1)} g`;
      } else if (V.hop && s.maxAlt > 100000) {
        T.textContent = '✨ YOU TOUCHED SPACE!';
        T.className = 'ok';
        Z.textContent = `${fmtAlt(s.maxAlt)} high, past the edge of space at 100 km, and safely home!\nAlan Shepard made a hop like this in 1961.\n\n${stats}`;
      } else {
        T.textContent = sh ? '🛬 WHEELS STOP!' : V.flop ? '🤸 STUCK THE LANDING!' : '🌊 SPLASHDOWN!';
        T.className = 'ok';
        Z.textContent = `${s.marsVisited ? (s.moonVisited ? 'The Moon, Mars, and home again!\n' : 'You flew to Mars and back!\n') : s.moonVisited ? 'You flew to the Moon and back!\n' : s.visited ? 'You docked with the space station!\n' : ''}${s.satOut ? 'Satellite delivered!\n' : ''}${V.flop ? 'From belly flop to standing up, on its own engines!\n' : ''}Welcome home, ${V.short}!${s.fixed ? `\nRepaired by the engineer: ${s.fixed}` : ''}${s.rocks ? `\nSpace rocks brought back: ${s.rocks}` : ''}\n\n${stats}`;
      }
      if (Coop.can('apMode')) { // crew members just look; the pilot decides where to go next
        $('ovlMars').hidden = true;
        setT($('ovlClose'), 'KEEP LOOKING');
      }
      $('ovlAgain').hidden = Coop.mode === 'guest';
      setTimeout(() => {
        if (C.S === s && s.done) $('ovl').classList.remove('hidden');
      }, s.done === 'LOST' ? 1500 : 900);
    }
    if (!s.done) ovlShown = null;
  }

  function updateUI() {
    const s = C.S, moon = s.body === 'MOON', mars = s.body === 'MARS', sun = s.body === 'SUN';
    const f = {
      s, V: C.V, st: C.stg(), sh: C.isShuttle(), v: Math.hypot(s.vx, s.vy), moon, mars, sun,
      noair: moon || sun, ready: C.preheatReady()
    };
    document.body.classList.toggle('driving', !!s.rover || !s.ap.on && C.nearStation());
    const to = sun ? s.ap.to : s.ap.mode === 'HOME' || moon && s.vy > 0 ? 'EARTH' : s.ap.mode;
    $('skip').hidden = !!s.fault || !C.cruising();
    setOn($('skip'), s.quick);
    setT($('skip'), s.quick ? 'SKIPPING… ▶▶' : `SKIP TO ${{ EARTH: 'EARTH', MARS: 'MARS', MOON: 'THE MOON' }[to] || 'ARRIVAL'} ▶▶`);
    updateHeader(f);
    updatePreheat(f);
    updateLaunch(f);
    updateReadouts(f);
    updateThrottle(f);
    updateAutopilot(f);
    updateBrakes(f);
    updateActions(f);
    updateWarp(f);
    updateWarnings(f);
    updateBench(f);
    updateFlightCard(f);
    updateCrew();
  }

  /* ---------- hangar: pick a ship and a mission ---------- */
  const MIS = {
    SL84: [
      ['ORBIT', '🌍 FLY TO ORBIT', 'then splash down at sea'],
      ['MOON', '🌙 LAND ON THE MOON', 'fly there, plant the flag'],
      ['MOONPRAC', '🎯 MOON LANDING PRACTICE', 'start above the Moon'],
      ['ROVERMOON', '🚙 DRIVE THE MOON ROVER', 'find 5 places']
    ],
    XM90: [
      ['MARS', '🔴 FLY TO MARS', '8 months in space'],
      ['TOUR', '🌙 MOON, THEN 🔴 MARS', 'refuel at the Moon base'],
      ['MARSPRAC', '🎯 MARS LANDING PRACTICE', 'seven minutes of terror!'],
      ['ROVERMARS', '🚙 DRIVE THE MARS ROVER', 'find ice, a meteorite and more']
    ],
    SL47: [
      ['ORBIT', '🛰️ SATELLITE MISSION', 'release it, splash down'],
      ['STATION', '🧑‍🚀 SPACE STATION', 'catch up, dock, bring food'],
      ['DOCKPRAC', '🎯 DOCKING PRACTICE', 'start 120 m away']
    ],
    ST33: [
      ['ORBIT', '🛰️ SATELLITE MISSION', 'release it, belly flop home'],
      ['STATION', '🧑‍🚀 SPACE STATION', 'catch up, dock, bring food'],
      ['DOCKPRAC', '🎯 DOCKING PRACTICE', 'start 120 m away'],
      ['FLOPPRAC', '🤸 BELLY FLOP PRACTICE', 'start 10 km up, falling']
    ],
    SH12: [['HOP', '✨ HOP TO SPACE', '100 km up, then float']],
    ER47: [
      ['ORBIT', '🛰️ SATELLITE MISSION', 'release it, glide home'],
      ['STATION', '🧑‍🚀 SPACE STATION', 'catch up, dock, bring food'],
      ['DOCKPRAC', '🎯 DOCKING PRACTICE', 'start 120 m away'],
      ['RUNWAY', '🛬 RUNWAY LANDING PRACTICE', 'start in the glide']
    ]
  };
  document.querySelectorAll('[data-ship]').forEach(card => {
    const id = card.dataset.ship, box = card.querySelector('.mis');
    MIS[id].forEach(([m, t, d]) => {
      const b = document.createElement('button');
      b.className = 'btn';
      b.innerHTML = `${t}<span class="sub">${d}</span>`;
      tap(b, () => newMission(id, m));
      box.append(b);
    });
  });

  function showTab(coop) {
    $('coop').hidden = !coop;
    $('ships').hidden = coop;
    setOn($('tabCoop'), coop);
    setOn($('tabShips'), !coop);
    if (!coop) requestAnimationFrame(drawHangar);
  }

  tap($('tabShips'), () => showTab(false));
  tap($('tabCoop'), () => showTab(true));

  function openHangar(coop) {
    if (Coop.mode === 'guest') coop = true;
    if (Coop.live) Coop.relay('toast', ['⏸ The captain is in the hangar', '']);
    showTab(!!coop);
    $('hangar').classList.remove('hidden');
    requestAnimationFrame(drawHangar);
  }

  function drawHangar() {
    document.querySelectorAll('[data-ship]').forEach(card => Graphics.drawShipCard(
      card.querySelector('canvas'), C.VEH[card.dataset.ship]
    ));
  }

  tap($('hangarX'), () => $('hangar').classList.add('hidden'));
  /* open straight away, then draw again once the logo has loaded */
  openHangar();
  const redrawHangar = () => {
    if (!$('hangar').classList.contains('hidden')) drawHangar();
  };
  $('logoImg').addEventListener('load', redrawHangar);
  addEventListener('resize', redrawHangar);

  /* ---------- co-op: joining, the crew list and handing over the controls ---------- */
  const store = (box, k, v) => {
    try {
      return v === undefined ? box.getItem(k) : box.setItem(k, v);
    } catch (e) {
      return null;
    }
  };
  const myKey = store(sessionStorage, 'ezKey') || Math.random().toString(36).slice(2) + Date.now().toString(36);
  store(sessionStorage, 'ezKey', myKey);
  let net = null, crewCode = '', joining = false, retry = 0, lock = null;
  $('coName').value = store(localStorage, 'ezName') || '';
  const coSay = m => { $('coStat').textContent = m || ''; };

  function myName() {
    const n = $('coName').value.trim();
    if (n) store(localStorage, 'ezName', n);
    return n;
  }

  /* keep the iPad from falling asleep: that would cut the connection */
  async function stayAwake() {
    try {
      if (Coop.mode && !document.hidden) lock = await navigator.wakeLock.request('screen');
    } catch (e) {}
  }
  document.addEventListener('visibilitychange', stayAwake);
  setInterval(Coop.beat, 1500); // "still here", even when the drawing is slow

  function shutNet() {
    clearTimeout(retry);
    if (net) net.close();
    net = null;
    joining = false;
    if (lock) lock.release().catch(() => {});
    lock = null;
  }

  tap($('coHost'), () => {
    if (!myName()) return 'Type your astronaut name first!';
    if (joining) return 'Hold on, still joining…';
    if (!window.RTCPeerConnection) return 'This browser can\'t play co-op.';
    crewCode = '';
    Coop.host(myName());
    net = Net.host({
      code(c) {
        crewCode = c;
        crewList();
      },
      link: l => Coop.addLink(l),
      problem(m) {
        Coop.leave();
        coSay(m);
        toast(m, 'bad');
      }
    });
    coSay('');
    stayAwake();
  });

  function connect() {
    joining = true;
    net = Net.join(crewCode, {
      link(l) {
        joining = false;
        Coop.guest(l, myName(), myKey);
        coSay('');
        stayAwake();
      },
      problem(m) {
        joining = false;
        if (Coop.mode === 'guest') { // we were on board already: keep looking
          retry = setTimeout(connect, 2500);
          return;
        }
        net = null;
        coSay(m);
        toast(m, 'bad');
      }
    });
  }

  tap($('coJoin'), () => {
    const c = $('coCode').value.replace(/\D/g, '');
    if (!myName()) return 'Type your astronaut name first!';
    if (c.length !== 4) return 'The code has 4 numbers. It is on the captain\'s iPad!';
    if (joining) return 'Hold on, still joining…';
    if (!window.RTCPeerConnection) return 'This browser can\'t play co-op.';
    crewCode = c;
    coSay('Looking for the captain…');
    connect();
  });

  holdBtn($('coLeave'), 700, () => Coop.leave());
  tap($('coGo'), () => {
    if (Coop.mode === 'host') showTab(false);
    else if (Coop.live) $('hangar').classList.add('hidden');
    else return 'Waiting for the captain to pick a mission!';
  });

  Coop.on.mission = (veh, mis, live) => newMission(veh, mis, true, !live);
  Coop.on.said = toast;
  Coop.on.offered = () => {
    $('offerT').textContent = '🕹️ TAKE THE CONTROLS?';
    $('offerS').textContent = `${Coop.players[0].name} wants to hand you the controls of the ${C.V.short}.`;
    $('offer').classList.remove('hidden');
    SND.apon();
  };
  tap($('offerYes'), () => {
    $('offer').classList.add('hidden');
    Coop.accept();
  });
  tap($('offerNo'), () => {
    $('offer').classList.add('hidden');
    Coop.decline();
  });
  Coop.on.lost = () => {
    toast('Lost the captain! Trying to get back…', 'bad');
    nopeSnd();
    joyDrop();
    thr._d = false;
    crewList();
    connect();
  };
  Coop.on.ended = (was, why) => {
    shutNet();
    $('offer').classList.add('hidden');
    if (was !== 'guest') return;
    toast(why || 'You left the rocket.', '');
    newMission('SL84', 'ORBIT', true, true); // back to an empty launch pad of our own
    openHangar(true);
  };

  let wasFlying = true;
  Coop.on.crew = () => {
    if (Coop.mode === 'host' && surprises == null && C.S.surprises === applied) Core.setSurprises(applied = wantSurprises());
    if (Coop.mode) {
      if (Coop.offer !== Coop.me?.id) $('offer').classList.add('hidden');
      if (Coop.flying !== wasFlying) {
        toast(Coop.flying ? '🕹️ YOU HAVE CONTROL!' : `🕹️ ${Coop.holder.name} has the controls`, Coop.flying ? 'good' : '');
        if (!Coop.flying) {
          joyDrop();
          thr._d = false;
          rb.classList.remove('on');
        }
      }
      wasFlying = Coop.flying;
    } else {
      wasFlying = true;
    }
    crewList();
  };

  const make = (tag, cls, text) => {
    const e = document.createElement(tag);
    e.className = cls;
    if (text) e.textContent = text;
    return e;
  };

  /* the lobby and the crew bar at the top */
  function crewList() {
    const on = Coop.mode, host = on === 'host', me = Coop.me;
    $('coStart').hidden = !!on;
    $('coLobby').hidden = !on;
    const bar = $('crewBar');
    bar.hidden = !on;
    bar.replaceChildren();
    if (!on || !me) return;
    $('coTitle').textContent = host ? 'CREW CODE' : 'GAME';
    $('coShow').textContent = crewCode || '····';
    $('coHint').textContent = host
      ? 'Your crew opens the game on their iPads, taps CO-OP and types this code.'
      : Coop.online ? 'You are on board! The captain picks the mission and can change your job.' : 'Looking for the captain…';
    $('coGo').textContent = host ? 'CHOOSE A MISSION' : 'GO TO THE COCKPIT';
    const box = $('coCrew');
    box.replaceChildren();
    Coop.players.forEach(p => {
      const job = Coop.JOBS[p.job], row = make('div', 'crewrow' + (p.on ? '' : ' away'));
      const who = make('div', 'who');
      who.append(make('b', '', `${job.icon} ${p.name}${p === me ? ' (you)' : ''}`),
        make('span', '', p.on ? `${job.name}: ${job.does}` : 'lost the connection'));
      row.append(who);
      if (host && p !== me) {
        Coop.FREE.forEach(j => {
          const b = make('button', 'btn sm' + (p.job === j ? ' on' : ''), Coop.JOBS[j].name);
          tap(b, () => Coop.setJob(p.id, j));
          row.append(b);
        });
        const x = make('button', 'btn sm red hold', 'HOLD: REMOVE');
        holdBtn(x, 700, () => Coop.remove(p.id));
        row.append(x);
      }
      box.append(row);
    });
    for (let i = Coop.players.length; i < 4; i++) box.append(make('div', 'crewrow empty', 'EMPTY SEAT'));

    if (!Coop.online) bar.append(make('b', 'seek', 'LOOKING FOR THE CAPTAIN…'));
    Coop.players.forEach(p => {
      const flies = p === Coop.holder, give = host && p !== me && p.on && me === Coop.holder;
      const b = make(give ? 'button' : 'div', `crewchip${give ? ' btn hold' : ''}${flies ? ' flies' : ''}${p.on ? '' : ' away'}`);
      b.append(make('b', '', `${flies ? '🕹️' : Coop.JOBS[p.job].icon} ${p.name}`), make('span', 'sub', !p.on ? 'not connected'
        : Coop.offer === p.id ? 'asking…'
        : give ? 'hold: give controls'
        : flies ? 'has the controls'
        : Coop.JOBS[p.job].name));
      if (give) holdBtn(b, 700, () => Coop.offerTo(p.id));
      bar.append(b);
    });
    bar.append(make('div', 'spacer'));
    if (host && (me !== Coop.holder || Coop.offer)) {
      const b = make('button', 'btn red big', me !== Coop.holder ? 'TAKE BACK CONTROL' : 'STOP ASKING');
      tap(b, () => Coop.takeBack());
      bar.append(b);
    } else if (!host && Coop.flying) {
      const b = make('button', 'btn a big', 'GIVE BACK CONTROLS');
      tap(b, () => Coop.giveBack());
      bar.append(b);
    }
    const c = make('button', 'btn sm', 'CREW');
    tap(c, () => openHangar(true));
    bar.append(c);
  }

  /* dim the buttons that belong to somebody else's job */
  const LOCKS = Object.entries({
    '#thr, [data-thr]': 'manualThrottle', '#engine': 'setEngine', '#ap': 'apToggle', '[data-mode]': 'apMode',
    '#joy': 'joystick', '[data-att]': 'setAtt', '#altM, #altP, #spdM, #spdP': 'adjust', '#guard': 'toggleArm',
    '#launch': 'startCountdown', '#cdhold': 'toggleCdHold', '#stage': 'stageSep', '#abort': 'abort',
    '#airbrake': 'toggleAirbrake', '#retro': 'setRetro', '#gear': 'toggleGear', '#chute': 'deployChute',
    '#ebrake': 'eBrake', '#goMars': 'goMars', '#dock': 'dockButton', '#sys .sw': 'toggleSys', '#powerAll': 'powerAll',
    '#preheat': 'togglePreheat', '#refuel': 'refuel', '#fixBtns': 'repair', '#drill': 'drill', '#surprises': 'setSurprises', '#warp button': 'setWarp', '#skip': 'skipCruise',
    '#bay': 'toggleBay', '#armBot': 'toggleArmBot', '#sat': 'deploySat', '#flag': 'plantFlag', '#rock': 'grabRock',
    '#rover': 'toggleRover'
  }).map(([q, n]) => [[...document.querySelectorAll(q)], n]);

  function updateCrew() {
    LOCKS.forEach(([els, n]) => {
      const no = !!Coop.can(n);
      els.forEach(e => e.classList.toggle('notmine', no));
    });
    /* with an engineer on board, the pilot doesn't need the power and preheat panels */
    document.body.classList.toggle('noeng', !!Coop.mode && Coop.flying && Coop.owner('ENGINEER') !== Coop.me);
    $('reset').firstChild.textContent = Coop.mode === 'guest' ? 'HOLD: CREW LIST' : 'HOLD: NEW MISSION';
  }

  /* ---------- engine rumble ---------- */
  function audioUpdate() {
    if (!A.rg) return;
    const s = C.S, c = A.ctx.currentTime;
    const atm = s.body !== 'EARTH' ? .15 : clamp(1 - s.alt / 60000, 0.08, 1);
    const tgt = A.on
      ? (Math.max(s.thrustFrac, s.boostFrac) * 0.5 * atm + (s.retroOn ? .08 : 0) +
        Math.min(.25, s.q / 200000))
      : 0;
    A.rg.gain.setTargetAtTime(tgt, c, .08);
    A.lp.frequency.setTargetAtTime(180 + s.thrustFrac * 350 * atm + Math.min(600, s.q / 80), c, .1);
  }

  /* ---------- main loop ---------- */
  let last = performance.now(), acc = 0, uiT = 1;

  function frame(now) {
    const rdt = Math.min(.1, (now - last) / 1000);
    Coop.pump(Math.min(1, (now - last) / 1000));
    last = now;
    if (Coop.mode !== 'guest' && $('hangar').classList.contains('hidden')) {
      acc = C.advance(acc + rdt * C.autoWarp());
      C.trouble(rdt);
    }
    Graphics.drawScene(rdt);
    Graphics.drawADI();
    Graphics.drawTraj();
    uiT += rdt;
    if (uiT > .08) {
      uiT = 0;
      updateUI();
    }
    audioUpdate();
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
})();

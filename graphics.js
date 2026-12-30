/* ===================== GRAPHICS =====================
   Everything drawn on a canvas: the camera view, the attitude ball, the maps and the hangar ships. */
const Graphics = (() => {
  'use strict';
  const C = Core, { clamp, D2R, TAU } = Core, $ = id => document.getElementById(id);
  /* what the cabin buttons change: cabin 0 off, 1 white, 2 red, 3 party */
  const view = { cabin: 0, landLights: false, flash: 0, map: 'AUTO' };

  /* ---------- formatting ---------- */
  function fmtAlt(m) {
    return Math.abs(m) < 10000
      ? `${Math.round(m)} m`
      : m < 1e6 ? `${(m / 1000).toFixed(1)} km`
      : `${m < 1e9 ? Math.round(m / 1000).toLocaleString('en-US') + ' km' : (m / 1e9).toFixed(1) + ' M km'}`;
  }

  function fmtKm(m) {
    if (!isFinite(m)) return 'ESCAPE!';
    if (m < 0) return '—';
    return m < 1e6
      ? `${(m / 1000).toFixed(1)} km`
      : m < 1e9 ? `${Math.round(m / 1000).toLocaleString('en-US')} km`
      : `${(m / 1e9).toFixed(0)} M km`;
  }

  /* ---------- canvases ---------- */
  function cv(id) {
    const el = $(id), o = { el, ctx: el.getContext('2d'), w: 1, h: 1 };
    const fit = () => {
      const r = el.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
      el.width = Math.max(1, r.width * dpr);
      el.height = Math.max(1, r.height * dpr);
      o.w = r.width || 1;
      o.h = r.height || 1;
      o.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    new ResizeObserver(fit).observe(el);
    fit();
    return o;
  }

  const scene = cv('scene'), adi = cv('adi'), traj = cv('traj');
  const stars = Array.from({ length: 220 }, () => ({
    x: Math.random(), y: Math.random(), s: Math.random() * 1.6 + .3, t: Math.random() * 6
  }));
  const clouds = Array.from({ length: 14 }, () => ({
    x: Math.random(), y: Math.random(), w: .15 + Math.random() * .25, a: 2000 + Math.random() * 9000
  }));
  const marks = Array.from({ length: 70 }, (_, i) => ({
    a: (i + Math.random()) / 70 * TAU, r: .7 + Math.random() * .28, s: .012 + Math.random() * .035
  }));
  const logoEl = $('logoImg'), particles = [], debris = [];
  let camY = 0;
  let camX = 0;
  let shake = 0;
  let vsc = 0, atSta = 0;
  let flip = 1;
  let side = 50; // which side of the steel ship faces us, degrees
  let evIdx = 0;
  let leftDesc = null;
  let satT = 0;
  let parkSL = false;
  let shipY = null;
  let padSeen = false; // the pad abort has started on screen
  let basketT = -1; // seconds since the crew jumped into the escape baskets
  let lastLes = 0;
  let camR = null; // rover camera, metres

  /* the ship and mission changed: forget everything that was on screen */
  function clearScene() {
    particles.length = 0;
    debris.length = 0;
    evIdx = 0;
    leftDesc = null;
    parkSL = false;
    vsc = atSta = 0;
    flip = 1;
    side = 50;
    shake = 0;
    satT = 0;
    padSeen = false;
    basketT = -1;
    lastLes = 0;
    camR = null;
  }

  function lerpC(a, b, t) { return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`; }
  const poly = (x, c, p) => {
    x.fillStyle = c;
    x.beginPath();
    p.forEach((q, i) => i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]));
    x.closePath();
    x.fill();
  };
  const box = (x, c, X, Y, W, H) => {
    x.fillStyle = c;
    x.fillRect(X, Y, W, H);
  };
  const dot = (x, c, X, Y, r) => {
    x.fillStyle = c;
    x.beginPath();
    x.arc(X, Y, r, 0, TAU);
    x.fill();
  };

  function tube(x, W, y, h) {
    const g = x.createLinearGradient(-W, 0, W, 0);
    g.addColorStop(0, '#aeb8c2');
    g.addColorStop(.35, '#ffffff');
    g.addColorStop(1, '#98a4b0');
    box(x, g, -W, y, W * 2, h);
  }

  function bell(x, c, X, y, w, h) {
    poly(x, c, [[X - w * .5, y], [X + w * .5, y], [X + w, y + h], [X - w, y + h]]);
  }

  function decal(x, cy, len, maxW, fl) {
    if (!logoEl.complete || !logoEl.naturalWidth) return;
    x.save();
    x.translate(0, cy);
    if (fl < 0) x.scale(-1, 1);
    x.rotate(-Math.PI / 2);
    const lh = Math.min(maxW, len * logoEl.naturalHeight / logoEl.naturalWidth);
    x.drawImage(logoEl, -len / 2, -lh / 2, len, lh);
    x.restore();
  }

  function label(x, txt, cy, px, X, fl) {
    x.save();
    x.translate(X || 0, cy);
    if (fl < 0) x.scale(-1, 1);
    x.rotate(-Math.PI / 2);
    x.fillStyle = '#1a2bd6';
    x.font = `900 ${px}px ui-monospace,monospace`;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(txt, 0, 0);
    x.restore();
  }

  function flame(x, X, y, w, L, vac, blue) {
    const J = L * (.88 + Math.random() * .24);
    const f = w * (1 + vac * 1.5);
    const g = x.createLinearGradient(0, y, 0, y + J);
    if (blue) {
      g.addColorStop(0, '#fff');
      g.addColorStop(.25, '#a8d4ffcc');
      g.addColorStop(1, '#4a7dff00');
    } else {
      g.addColorStop(0, '#fff8e0');
      g.addColorStop(.25, '#ffd050');
      g.addColorStop(.6, '#ff6a20cc');
      g.addColorStop(1, '#ff300000');
    }
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(X - w * .8, y);
    x.quadraticCurveTo(X - f * 1.3, y + J * .45, X, y + J);
    x.quadraticCurveTo(X + f * 1.3, y + J * .45, X + w * .8, y);
    x.fill();
  }

  /* each piece is drawn from y=0 (its top) downward, in ship units */
  const cabinCol = t => view.cabin === 3
    ? `hsl(${(t * 200) % 360},100%,60%)`
    : view.cabin === 2 ? '#ff4040'
    : view.cabin === 1 ? '#fffbe0'
    : '#183a55';
  const PART = {
    TOWER(x) {
      box(x, '#c33', -1.5, 0, 3, 17);
      bell(x, '#666', -3, 9, 1.5, 4);
      bell(x, '#666', 3, 9, 1.5, 4);
      x.strokeStyle = '#c33';
      x.lineWidth = 1;
      x.beginPath();
      x.moveTo(-1, 16);
      x.lineTo(-5, 26);
      x.moveTo(1, 16);
      x.lineTo(5, 26);
      x.moveTo(-3, 21);
      x.lineTo(3, 21);
      x.stroke();
    },
    5(x, s, t) {
      const hot = clamp((s.hull - 200) / 900, 0, 1);
      poly(
        x, hot > 0 ? lerpC([225, 230, 236], [255, 120, 40], hot) : '#e1e6ec',
        [[-3.5, 0], [3.5, 0], [12, 22], [-12, 22]]
      );
      dot(x, cabinCol(t), 0, 12, 3);
      poly(x, '#5b3a22', [[-12, 22], [12, 22], [9, 26], [-9, 26]]);
    },
    4(x, s, t) {
      box(x, '#c9ced6', -9, 0, 18, 12);
      box(x, '#8b94a0', -9, 4, 18, 1.5);
      dot(x, '#e8b64a', -9, 7, 4);
      dot(x, '#e8b64a', 9, 7, 4);
      bell(x, '#555', 0, 12, 3, 6);
    },
    3(x, s) {
      poly(x, '#d9a43a', [[-11, 0], [11, 0], [13, 5], [13, 13], [-13, 13], [-13, 5]]);
      box(x, '#f3cf72', -8, 2, 5, 9);
      box(x, '#b98524', 3, 2, 5, 9);
      bell(x, '#444', 0, 13, 3.5, 6);
      x.strokeStyle = '#c9ced6';
      x.lineWidth = 1.8;
      x.beginPath();
      if (s.gear) {
        x.moveTo(-12, 4);
        x.lineTo(-23, 24);
        x.moveTo(-12, 12);
        x.lineTo(-19, 17);
        x.moveTo(12, 4);
        x.lineTo(23, 24);
        x.moveTo(12, 12);
        x.lineTo(19, 17);
        x.moveTo(-27, 24);
        x.lineTo(-19, 24);
        x.moveTo(19, 24);
        x.lineTo(27, 24);
      } else {
        x.moveTo(-13, 2);
        x.lineTo(-15, 15);
        x.moveTo(13, 2);
        x.lineTo(15, 15);
      }
      x.stroke();
    },
    SHROUD(x) {
      const g = x.createLinearGradient(-14, 0, 14, 0);
      g.addColorStop(0, '#aeb8c2');
      g.addColorStop(.35, '#fff');
      g.addColorStop(1, '#98a4b0');
      poly(x, g, [[-12, 0], [12, 0], [14, 40], [-14, 40]]);
      box(x, '#3fd0ff', -13.5, 34, 27, 2.5);
    },
    2(x, s, t, fl) {
      tube(x, 14, 0, 30);
      box(x, '#111', -14, 26, 28, 2);
      label(x, 'SL-84', 13, 8, 0, fl);
      bell(x, '#444', 0, 30, 4, 8);
      if (s.stage < 2) box(x, '#2a2f36', -14, 30, 28, 8);
    },
    1(x, s, t, fl) {
      tube(x, 16, 0, 46);
      box(x, '#cc0030', -16, 5, 32, 3);
      decal(x, 26, 30, 24, fl);
      [-9, 0, 9].forEach(o => bell(x, '#444', o, 46, 2.8, 7));
      if (s.stage < 1) box(x, '#2a2f36', -16, 46, 32, 7);
    },
    0(x, s, t, fl) {
      tube(x, 18, 0, 78);
      box(x, '#111', -18, 3, 36, 3);
      box(x, '#111', -18, 70, 36, 2);
      decal(x, 36, 44, 30, fl);
      [-12, -6, 0, 6, 12].forEach((o, i) => bell(x, s.engOK[i] === false ? '#ff3b3b' : '#33383f', o, 78, 3,
        8));
    },
    LB(x) {
      poly(x, '#e8edf2', [[0, 0], [7, 16], [-7, 16]]);
      tube(x, 7, 16, 76);
      box(x, '#cc0030', -7, 24, 14, 4);
      bell(x, '#33383f', 0, 92, 4, 7);
    },
    SRB(x) {
      poly(x, '#e9e9e4', [[0, 0], [5.5, 12], [-5.5, 12]]);
      tube(x, 5.5, 12, 104);
      [30, 56, 82].forEach(y => box(x, '#777', -5.5, y, 11, 1));
      bell(x, '#777', 0, 114, 4, 8);
    },
    ET(x) {
      const g = x.createLinearGradient(-15, 0, 15, 0);
      g.addColorStop(0, '#a5521d');
      g.addColorStop(.4, '#dc8038');
      g.addColorStop(1, '#8c4214');
      x.fillStyle = g;
      x.beginPath();
      x.moveTo(-15, 34);
      x.quadraticCurveTo(-14, 10, 0, 0);
      x.quadraticCurveTo(14, 10, 15, 34);
      x.lineTo(15, 134);
      x.quadraticCurveTo(0, 148, -15, 134);
      x.fill();
      x.strokeStyle = '#7a3a10';
      x.lineWidth = .7;
      [50, 60].forEach(y => {
        x.beginPath();
        x.moveTo(-15, y);
        x.lineTo(15, y);
        x.stroke();
      });
    }
  };

  /* ---------- ships that look different from every side ----------
     A point is [side, up, y]: side = towards a wing tip, up = away from the belly, y = down from the nose.
     Rolling turns side and up around the nose, so the ship keeps its thickness from every angle. */
  let rollNow = 0; // roll of the ship being drawn, radians: 0 = seen from the side, a quarter turn = seen from the top

  function turned(r) {
    const c = Math.cos(r), n = Math.sin(r);
    return {
      c, n, at: ([a, u, y]) => [a * n - u * c, y], depth: (a, u) => u * n + a * c
    };
  }

  /* a rounded body. rows: [y, half width, top, belly]; dark: how far the black tiles reach around the belly, radians */
  function roundBody(x, T, rows, dark, skin, tiles) {
    const L = [], R = [], bl = [], br = [];
    rows.forEach(([y, a, top, low]) => {
      const m = (top - low) / 2, h = (top + low) / 2, X = -m * T.c, d = Math.hypot(h * T.c, a * T.n);
      L.push([X - d, y]);
      R.unshift([X + d, y]);
      let p = 1e9, q = -1e9;
      for (let i = -16; i <= 16; i++) { // the part of the belly that faces us
        const o = Math.PI + i / 16 * dark, u = Math.cos(o), l = Math.sin(o);
        if (u * a * T.n + l * h * T.c < -.02 * a) continue;
        const X2 = X + l * a * T.n - u * h * T.c;
        p = Math.min(p, X2);
        q = Math.max(q, X2);
      }
      if (p < q) {
        bl.push([p, y]);
        br.unshift([q, y]);
      }
    });
    const path = L.concat(R);
    poly(x, skin, path);
    if (bl.length > 2) poly(x, tiles, bl.concat(br));
    return { path, L, R, tiles: bl.concat(br) };
  }

  /* a thin flat piece (wing, tail, flap) with an edge, so it never vanishes */
  function slab(x, T, c, pts, edge = 1.4) {
    const P = pts.map(T.at);
    poly(x, c, P);
    x.strokeStyle = c;
    x.lineWidth = edge;
    x.lineJoin = 'round';
    x.beginPath();
    P.forEach((p, i) => i ? x.lineTo(...p) : x.moveTo(...p));
    x.closePath();
    x.stroke();
  }

  /* glowing hot belly during re-entry */
  function hotBelly(x, T, B, hot) {
    if (hot <= 0) return;
    const col = a => `rgba(255,${120 + hot * 60 | 0},40,${hot * a})`;
    if (B.tiles.length > 4) poly(x, col(.45), B.tiles);
    const E = T.c >= 0 ? B.R : B.L, d = T.c >= 0 ? 2.5 : -2.5;
    x.strokeStyle = col(.85 * Math.abs(T.c));
    x.lineWidth = 5;
    x.beginPath();
    E.forEach(([X, Y], i) => i ? x.lineTo(X + d, Y) : x.moveTo(X + d, Y));
    x.stroke();
  }

  const ORB_ROWS = [
    [0, .6, -3, 4], [2, 3.4, -1, 6.4], [6, 5.6, 2, 7.6], [11, 7.4, 4.6, 8], [15, 8.3, 7.6, 8], [22, 9, 10, 8],
    [40, 9, 10, 8], [60, 9, 10, 8], [82, 9, 10, 8]
  ];

  /* the Space Shuttle orbiter */
  PART.ORB = (x, s, t) => {
    const T = turned(rollNow), top = T.n >= 0, hot = clamp((s.hull - 200) / 900, 0, 1);
    const wing = d => {
      slab(x, T, top ? '#dfe4ea' : '#3a424c', [[d * 7, -4, 36], [d * 13, -5, 56], [d * 27, -5, 75], [d * 27, -5, 82], [d * 7, -5, 81]]);
      slab(x, T, '#23272d', [[d * 7, -5, 82], [d * 27, -5, 82], [d * 26, -5, 84], [d * 7, -5, 84]], .6);
    };
    const tail = () => {
      slab(x, T, '#dfe4ea', [[0, 9, 58], [0, 27, 78], [0, 27, 85], [0, 9, 81]]);
      slab(x, T, '#23272d', [[0, 25, 77], [0, 28, 79], [0, 28, 85], [0, 25, 85]], .8);
    };
    const gear = () => {
      if (!s.gear) return;
      x.strokeStyle = '#777';
      x.lineWidth = 1.6;
      [[0, 18, 2.6], [-6, 62, 3.2], [6, 62, 3.2]].forEach(([a, y, r]) => {
        const p = T.at([a, -7, y]), q = T.at([a, -15, y]);
        x.beginPath();
        x.moveTo(...p);
        x.lineTo(...q);
        x.stroke();
        dot(x, '#111', q[0], q[1], r);
      });
    };
    const near = T.c >= 0 ? 1 : -1;
    [[0, 5, 79], [-4.5, -1, 80], [4.5, -1, 80]].forEach(p => bell(x, '#555', T.at(p)[0], p[2], 2.6, 7));
    wing(-near);
    if (top) gear(); else tail();
    const B = roundBody(x, T, ORB_ROWS, 1.05, '#f4f6f8', '#3a424c');
    /* black nose, cockpit windows and engine pods */
    const face = o => Math.cos(o) * T.n + Math.sin(o) * T.c;
    const skin = (o, y, a, top, low) => {
      const m = (top - low) / 2, h = (top + low) / 2;
      return T.at([Math.sin(o) * a, m + Math.cos(o) * h, y]);
    };
    for (let i = -3; i < 3; i++) {
      const o = (i + .5) * .42;
      if (face(o) < .12) continue;
      const g = .035;
      poly(x, cabinCol(t), [
        skin(i * .42 + g, 11.5, 7.5, 5, 8), skin((i + 1) * .42 - g, 11.5, 7.5, 5, 8),
        skin((i + 1) * .42 - g, 16.5, 8.5, 8, 8), skin(i * .42 + g, 16.5, 8.5, 8, 8)
      ]);
    }
    [-1, 1].forEach(d => {
      if (face(d * .7) < 0) return;
      const p = T.at([d * 6, 8, 66]);
      x.fillStyle = '#d5dbe2';
      x.beginPath();
      x.ellipse(p[0], 73, 3.2, 9, 0, 0, TAU);
      x.fill();
    });
    /* cargo bay on the back */
    const back = o => [skin(o, 26, 9, 10, 8), skin(o, 61, 9, 10, 8)];
    const seen = [];
    for (let i = -10; i <= 10; i++) if (face(i * .1) > 0) seen.push(back(i * .1));
    if (seen.length > 1) {
      const area = seen.map(p => p[0]).concat(seen.map(p => p[1]).reverse());
      if (s.bay) {
        poly(x, '#3a3f46', area);
      } else {
        x.strokeStyle = '#aab4be';
        x.lineWidth = .6;
        x.beginPath();
        area.forEach((p, i) => i ? x.lineTo(...p) : x.moveTo(...p));
        x.closePath();
        if (face(0) > .05) {
          x.moveTo(...skin(0, 26, 9, 10, 8));
          x.lineTo(...skin(0, 61, 9, 10, 8));
        }
        x.stroke();
      }
    }
    if (s.bay) {
      [-near, near].forEach(d => slab(x, T, '#e8ecf0', [[d * 8, 6, 26], [d * 17, 11, 27], [d * 17, 11, 60], [d * 8, 6, 61]], 1));
      if (s.docked || C.nearStation() || !s.sat && !s.satOut) { // the docking ring stands up out of the bay
        const p = T.at([0, 13, 32]);
        x.save();
        x.translate(p[0], p[1]);
        x.scale(.35 + .65 * Math.abs(T.c), 1);
        box(x, '#9aa3ad', -4, -4, 8, 8);
        box(x, '#e8b64a', -5 * near, -5, 2, 10);
        x.restore();
      } else if (s.sat && !s.arm && T.n > -.4) {
        SATD(x, T.at([0, 8, 46])[0], 46, .55, 0);
      }
      if (s.arm) {
        x.strokeStyle = '#fff';
        x.lineWidth = 1.4;
        x.beginPath();
        x.moveTo(...T.at([3, 9, 28]));
        x.lineTo(...T.at([10, 24, 34]));
        x.lineTo(...T.at([6, 30, 46]));
        x.stroke();
        dot(x, '#d22', ...T.at([10, 24, 34]), 1.4);
        if (s.sat) SATD(x, ...T.at([6, 32, 50]), .7, 0);
      }
    } else if (Math.abs(T.c) > .3 && T.n > -.4) {
      x.save();
      x.translate(-4 * T.c, 48);
      x.scale(T.c, near); // upside down when the ship is
      label(x, 'ER-47', -4, 5.5, 0, 1);
      x.translate(1, 12);
      x.rotate(-Math.PI / 2);
      if (logoEl.complete && logoEl.naturalWidth) x.drawImage(logoEl, -6, -3.6, 11, 7.6);
      x.restore();
    }
    hotBelly(x, T, B, hot);
    if (top) tail(); else gear();
    wing(near);
  };

  /* polished steel */
  function steel(x, r) {
    const g = x.createLinearGradient(-r, 0, r, 0);
    g.addColorStop(0, '#7f8890');
    g.addColorStop(.28, '#f2f5f7');
    g.addColorStop(.5, '#b9c1c8');
    g.addColorStop(.72, '#dfe5e9');
    g.addColorStop(1, '#6d757d');
    return g;
  }

  /* the steel ship: nose cone, four flaps, black heat tiles on the belly */
  const S1_ROWS = [
    [0, 1, 1, 1], [3, 4, 4, 4], [8, 7, 7, 7], [15, 9.8, 9.8, 9.8], [24, 11.6, 11.6, 11.6], [32, 12, 12, 12],
    [70, 12, 12, 12], [106, 12, 12, 12]
  ];
  PART.S1 = (x, s, t) => {
    const T = turned(rollNow), hot = clamp(((s.hull || 0) - 200) / 900, 0, 1), near = T.c >= 0 ? 1 : -1;
    const flaps = d => {
      const c = T.n >= 0 ? '#aeb7bf' : '#3a424c';
      slab(x, T, c, [[d * 9, 1, 13], [d * 17, 1, 20], [d * 18, 1, 29], [d * 11, 1, 31]]);
      slab(x, T, c, [[d * 11, 1, 76], [d * 23, 1, 90], [d * 23, 1, 105], [d * 11, 1, 106]]);
    };
    if (C.S === s && (s.docked || C.nearStation())) { // the nose cap is open for docking
      box(x, '#9aa3ad', -4, -3, 8, 8);
      box(x, '#e8b64a', -5, -4, 10, 2.5);
    }
    [-7, 0, 7].forEach((o, i) => bell(x, s.stage === 1 && s.engOK && (s.engOK[i] === false || s.engOK[i + 3] === false) ? '#ff3b3b' : '#33383f', o, 105, 3, 7));
    if (s.gear) [-9, -3, 3, 9].forEach(o => box(x, '#555c63', o - 1, 105, 2, 11));
    flaps(-near);
    const B = roundBody(x, T, S1_ROWS, Math.PI / 2, steel(x, 12), '#343b44');
    x.strokeStyle = 'rgba(60,70,80,.35)';
    x.lineWidth = .5;
    [40, 52, 64, 76, 88, 100].forEach(y => {
      x.beginPath();
      x.moveTo(-12, y);
      x.lineTo(12, y);
      x.stroke();
    });
    if (T.n > -.2) { // name and windows on the shiny side
      const X = -6 * T.c;
      x.save();
      x.translate(X, 0);
      x.scale(.45 + .55 * Math.abs(T.n), 1);
      [-4.5, 0, 4.5].forEach(o => dot(x, cabinCol(t), o, 24, 1.5));
      if (s.bay) { // the payload bay with its two doors
        box(x, '#20262d', -8, 34, 16, 30);
        poly(x, '#dfe5e9', [[-8, 34], [-17, 31], [-17, 61], [-8, 64]]);
        poly(x, '#aeb7bf', [[8, 34], [17, 31], [17, 61], [8, 64]]);
        if (s.sat && !s.arm) SATD(x, 0, 49, .5, Math.PI / 2);
      } else {
        label(x, 'ST-33', 46, 6, 0, 1);
      }
      if (logoEl.complete && logoEl.naturalWidth) x.drawImage(logoEl, -7, s.bay ? 68 : 56, 14, 9.5);
      x.restore();
    }
    if (s.arm) { // the robot arm reaches out over the edge
      x.strokeStyle = '#f4f6f8';
      x.lineWidth = 2;
      x.beginPath();
      x.moveTo(-6 * T.c, 60);
      x.lineTo(-24, 66);
      x.lineTo(-34, 46);
      x.stroke();
      dot(x, '#cc0030', -24, 66, 1.8);
      dot(x, '#cc0030', -34, 46, 1.8);
      if (s.sat) SATD(x, -39, 40, .7, 0);
    }
    hotBelly(x, T, B, hot);
    flaps(near);
  };

  /* its giant booster, with grid fins and the open ring for hot staging */
  PART.S0 = (x, s) => {
    for (let i = -10; i <= 10; i += 2.5) { // the outer, middle and inner engines
      const ring = Math.abs(i) > 6 ? 0 : Math.abs(i) > 3 ? 1 : 2, out = s.stage === 0 && s.engOK && s.engOK[ring] === false;
      bell(x, out && (i > 0 || ring === 2 && i === 0) ? '#ff3b3b' : '#33383f', i, 154, 1.5, 5);
    }
    box(x, steel(x, 12), -12, 0, 24, 155);
    for (let i = -10; i <= 8; i += 4.6) box(x, '#22272c', i, 1.5, 2.8, 5);
    box(x, '#8a939b', -12, 8, 24, 1);
    [-1, 1].forEach(d => {
      box(x, '#5d666e', d > 0 ? 12 : -19, 13, 7, 8);
      x.strokeStyle = '#2b3036';
      x.lineWidth = .6;
      x.strokeRect(d > 0 ? 13 : -18, 14, 5, 6);
      poly(x, '#8a939b', [[d * 12, 120], [d * 14.5, 126], [d * 14.5, 152], [d * 12, 154]]);
    });
    x.strokeStyle = 'rgba(60,70,80,.35)';
    x.lineWidth = .5;
    for (let y = 26; y < 150; y += 13) {
      x.beginPath();
      x.moveTo(-12, y);
      x.lineTo(12, y);
      x.stroke();
    }
    label(x, 'EZ SPACE', 70, 5, 0, 1);
  };

  /* the satellite rocket's cargo module: doors, satellite and robot arm */
  PART.CM = (x, s, t, fl) => {
    poly(x, '#d5dbe2', [[-12, 0], [12, 0], [15, 5], [-15, 5]]);
    tube(x, 15, 5, 31);
    box(x, '#3fd0ff', -15, 33, 30, 2);
    if (s.bay) {
      box(x, '#20262d', -9, 8, 18, 22);
      poly(x, '#e8ecf0', [[-15, 8], [-24, 5], [-24, 27], [-15, 30]]);
      poly(x, '#e8ecf0', [[15, 8], [24, 5], [24, 27], [15, 30]]);
      if (s.sat && !s.arm) SATD(x, 0, 19, .5, Math.PI / 2);
      if (s.arm) {
        x.strokeStyle = '#f4f6f8';
        x.lineWidth = 1.8;
        x.beginPath();
        x.moveTo(-6, 26);
        x.lineTo(-22, 10);
        x.lineTo(-34, 18);
        x.stroke();
        if (s.sat) SATD(x, -38, 18, .7, 0);
      }
    } else {
      label(x, 'SL-47', 19, 8, 0, fl);
    }
    [-6, 6].forEach(o => bell(x, '#444', o, 36, 2.6, 6));
    if (s.stage < 2) box(x, '#2a2f36', -15, 36, 30, 10);
  };
  /* the suborbital rocket: booster and round capsule with big windows */
  PART.H0 = (x, s, t, fl) => {
    tube(x, 11, 0, 82);
    box(x, '#111', -11, 0, 22, 4);
    [-1, 1].forEach(d => {
      poly(x, '#cc0030', [[d * 11, 8], [d * 17, 11], [d * 17, 15], [d * 11, 15]]);
      poly(x, '#1a2bd6', [[d * 11, 64], [d * 18, 82], [d * 11, 82]]);
    });
    label(x, 'SH-12', 24, 9, 0, fl);
    decal(x, 53, 30, 18, fl);
    bell(x, s.engOK && s.engOK[0] === false ? '#ff3b3b' : '#33383f', 0, 82, 4, 8);
  };
  PART.HC = (x, s, t) => {
    const hot = clamp(((s.hull || 0) - 200) / 900, 0, 1);
    x.fillStyle = hot > 0 ? lerpC([236, 240, 244], [255, 120, 40], hot) : '#ecf0f4';
    x.beginPath();
    x.moveTo(-11, 22);
    x.quadraticCurveTo(-10, 1, 0, 0);
    x.quadraticCurveTo(10, 1, 11, 22);
    x.fill();
    [-5, 4].forEach(X => {
      x.fillStyle = cabinCol(t);
      x.beginPath();
      x.ellipse(X, 12, 2.6, 4.5, 0, 0, TAU);
      x.fill();
    });
    box(x, '#5b3a22', -10, 22, 20, 3);
  };
  /* the Mars rocket, bottom stage to top */
  PART.X0 = (x, s, t, fl) => {
    tube(x, 19, 0, 92);
    box(x, '#c8321e', -19, 0, 38, 5);
    box(x, '#c8321e', -19, 80, 38, 3);
    poly(x, '#8f2314', [[-19, 70], [-28, 92], [-19, 92]]);
    poly(x, '#8f2314', [[19, 70], [28, 92], [19, 92]]);
    for (let y = 16; y < 76; y += 15) box(x, 'rgba(0,0,0,.12)', -19, y, 38, 1);
    decal(x, 42, 48, 32, fl);
    [-14, -7, 0, 7, 14].forEach(o => bell(x, '#33383f', o, 92, 2.8, 7));
  };
  PART.X1 = (x, s, t, fl) => {
    tube(x, 17, 0, 32);
    box(x, '#c8321e', -17, 3, 34, 3);
    label(x, 'XM-90', 17, 8.5, 0, fl);
    [-9, 0, 9].forEach(o => bell(x, '#444', o, 32, 2.8, 7));
    if (s.stage < 1) box(x, '#2a2f36', -17, 32, 34, 7);
  };
  PART.X2 = (x, s, t) => {
    poly(x, '#eef2f6', [[-10, 4], [-25, 9], [-25, 21], [-10, 18]]);
    poly(x, '#eef2f6', [[10, 4], [25, 9], [25, 21], [10, 18]]);
    x.strokeStyle = '#b9c3cc';
    x.lineWidth = .8;
    [-20, -15, 15, 20].forEach(X => {
      x.beginPath();
      x.moveTo(X, 8);
      x.lineTo(X, 20);
      x.stroke();
    });
    const g = x.createLinearGradient(-11, 0, 11, 0);
    g.addColorStop(0, '#a8782a');
    g.addColorStop(.4, '#f0cf7a');
    g.addColorStop(1, '#98691e');
    box(x, g, -11, 0, 22, 20);
    x.strokeStyle = '#8b94a0';
    x.lineWidth = 1.4;
    x.beginPath();
    x.moveTo(-7, 20);
    x.lineTo(7, 27);
    x.moveTo(7, 20);
    x.lineTo(-7, 27);
    x.stroke();
    dot(x, '#1c2026', 0, 10, 5);
    x.fillStyle = '#ffd91a';
    [0, 1, 2].forEach(i => {
      x.beginPath();
      x.moveTo(0, 10);
      x.arc(0, 10, 4.4, i * TAU / 3 - 2.1, i * TAU / 3 - 1.05);
      x.fill();
    });
    dot(x, '#1c2026', 0, 10, 1.4);
    [-6, 0, 6].forEach(o => bell(x, '#565d66', o, 26, 2, 8));
    if (s.stage < 2) box(x, '#2a2f36', -17, 34, 34, 2);
  };
  PART.X3 = (x, s, t, fl) => {
    const hot = clamp((s.hull - 250) / 900, 0, 1);
    if (s.gear) {
      x.strokeStyle = '#8b94a0';
      x.lineWidth = 2.2;
      x.beginPath();
      [-1, 1].forEach(d => {
        x.moveTo(d * 13, 36);
        x.lineTo(d * 24, 58);
        x.moveTo(d * 14, 47);
        x.lineTo(d * 21, 53);
        x.moveTo(d * 19, 58);
        x.lineTo(d * 29, 58);
      });
      x.moveTo(0, 46);
      x.lineTo(0, 58);
      x.moveTo(-4, 58);
      x.lineTo(4, 58);
      x.stroke();
    }
    poly(x, '#a92a18', [[-12, 8], [-20, 16], [-20, 23], [-14, 22]]);
    poly(x, '#a92a18', [[12, 8], [20, 16], [20, 23], [14, 22]]);
    poly(x, '#a92a18', [[-16, 34], [-25, 44], [-25, 50], [-16, 48]]);
    poly(x, '#a92a18', [[16, 34], [25, 44], [25, 50], [16, 48]]);
    [-8, 0, 8].forEach(o => bell(x, '#444', o, 48, 2.8, 7));
    const g = x.createLinearGradient(-16, 0, 16, 0);
    g.addColorStop(0, '#b4bec8');
    g.addColorStop(.35, '#fff');
    g.addColorStop(1, '#d3dae1');
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(-9, 0);
    x.lineTo(9, 0);
    x.quadraticCurveTo(16, 12, 16, 26);
    x.lineTo(16, 48);
    x.lineTo(-16, 48);
    x.lineTo(-16, 26);
    x.quadraticCurveTo(-16, 12, -9, 0);
    x.fill();
    x.fillStyle = '#20242a';
    x.beginPath();
    x.moveTo(5, 0);
    x.lineTo(9, 0);
    x.quadraticCurveTo(16, 12, 16, 26);
    x.lineTo(16, 48);
    x.lineTo(10, 48);
    x.lineTo(10, 24);
    x.quadraticCurveTo(10, 10, 5, 0);
    x.fill();
    box(x, '#c8321e', -16, 40, 26, 3);
    dot(x, cabinCol(t), -5, 9, 2);
    dot(x, cabinCol(t), 1, 9, 2);
    decal(x, 26, 20, 13, fl);
    if (hot > 0) {
      x.strokeStyle = `rgba(255,${110 + hot * 70 | 0},40,${.25 + hot * .7})`;
      x.lineWidth = 6;
      x.beginPath();
      x.moveTo(8, -24);
      x.quadraticCurveTo(24, 0, 24, 26);
      x.lineTo(23, 50);
      x.stroke();
    }
  };
  /* how each rocket looks, by stage number: the piece, then flame width, flame length and blue flame or not.
     side: half the ship's width, for the lights */
  const LOOK = {
    SL84: { part: [0, 1, 2, 3, 4, 5], w: [15, 12, 5, 4, 3.5], len: [130, 70, 55, 36, 26], blue: [0, 1, 1, 1, 1], side: 13 },
    XM90: { part: ['X0', 'X1', 'X2', 'X3', 5], w: [17, 12, 7, 8], len: [150, 70, 70, 60], blue: [0, 1, 1, 1], side: 15 },
    SL47: { part: [0, 1, 'CM', 5], w: [15, 12, 7], len: [130, 70, 34], blue: [0, 1, 1], side: 14 },
    SH12: { part: ['H0', 'HC'], w: [6], len: [80], blue: [1], side: 10 },
    ST33: { part: ['S0', 'S1'], w: [12, 9], len: [170, 60], blue: [1, 1], side: 12 }
  };
  const pkey = (V, st) => LOOK[V.id] ? LOOK[V.id].part[st] : st;

  /* ---------- bases ---------- */
  function drawBase(x, w, gy, s, t, mars) {
    const Y = gy + 3, c = mars ? '#e9d5c4' : '#e4e7eb';
    x.save();
    const X = w * .03;
    dot(x, c, X + 34, Y, 26);
    box(x, mars ? '#a65231' : '#8d8e92', X - 2, Y, 150, 30);
    x.strokeStyle = '#9aa3ad';
    x.lineWidth = 1;
    [14, 20].forEach(q => {
      x.beginPath();
      x.arc(X + 34, Y, q, Math.PI, 0);
      x.stroke();
    });
    box(x, '#3a3f46', X + 29, Y - 13, 10, 13);
    [-14, 14].forEach(d => dot(x, '#ffe28a', X + 34 + d, Y - 12, 2.5));
    [78, 98].forEach((q, i) => {
      x.fillStyle = i ? '#cfe6f5' : '#f2f4f6';
      x.beginPath();
      x.roundRect(X + q - 8, Y - 34, 16, 34, 7);
      x.fill();
      x.fillStyle = '#1a2bd6';
      x.font = '800 7px ui-monospace,monospace';
      x.textAlign = 'center';
      x.fillText(i ? 'O₂' : 'H₂', X + q, Y - 14);
    });
    x.save();
    x.translate(X + 124, Y - 20);
    x.rotate(-.35);
    box(x, '#2347a8', -13, -7, 26, 14);
    x.strokeStyle = '#8fb0ff';
    x.lineWidth = .7;
    [-6, 0, 6].forEach(q => {
      x.beginPath();
      x.moveTo(q, -7);
      x.lineTo(q, 7);
      x.stroke();
    });
    x.restore();
    box(x, '#9aa3ad', X + 123, Y - 14, 2, 14);
    if (s.wait) {
      x.strokeStyle = '#ffb020';
      x.lineWidth = 3;
      x.setLineDash([7, 5]);
      x.lineDashOffset = -t * 30;
      x.beginPath();
      x.moveTo(X + 106, Y - 6);
      x.quadraticCurveTo((X + 106 + w / 2) / 2, Y + 16, w / 2 - 14, Y - 26);
      x.stroke();
      x.setLineDash([]);
    }
    x.restore();
  }

  function parked(x, X, gy, k, kind) {
    x.save();
    x.translate(X, gy - (kind === 'XM' ? 84 : 67) * k);
    x.scale(k, k);
    const s = { gear: true, stage: 3, engOK: [], hull: 15, sys: {} };
    PART[5](x, s, 0);
    x.translate(0, 26);
    if (kind === 'XM') {
      PART.X3(x, s, 0, 1);
    } else {
      PART[4](x, s, 0);
      x.translate(0, 18);
      PART[3](x, s);
    }
    x.restore();
  }

  function SATD(x, X, Y, k, r) {
    x.save();
    x.translate(X, Y);
    x.rotate(r);
    x.scale(k, k);
    box(x, '#d9a43a', -4, -5, 8, 10);
    box(x, '#2b55c9', -20, -3, 14, 6);
    box(x, '#2b55c9', 6, -3, 14, 6);
    x.strokeStyle = '#ccc';
    x.lineWidth = 1;
    x.beginPath();
    x.moveTo(-6, 0);
    x.lineTo(6, 0);
    x.moveTo(0, -5);
    x.lineTo(0, -10);
    x.stroke();
    x.restore();
  }

  const HT = {
    X0: 99, X1: 39, X2: 36, X3: 51, TOWER: 26, 5: 26, 4: 18, 3: 19, SHROUD: 40, 2: 38, 1: 53, 0: 86,
    CM: 46, H0: 90, HC: 25, S0: 159, S1: 112
  };

  /* tank, boosters and orbiter around the middle of the stack, the farthest away first */
  function shuttleStack(s) {
    const c = Math.cos(rollNow), n = Math.sin(rollNow), all = [[0, 'ET', 3 * c, 0], [21 * n - .01, 'ORB', -21 * c, 54]];
    if (s.boost.on) all.push([-13 * c, 'SRB', 3 * c - 13 * n, 24], [13 * c + .02, 'SRB', 6 * c + 13 * n, 26]);
    return all.sort((a, b) => a[0] - b[0]).map(a => a.slice(1));
  }

  function layout(s, V) { // [part, x, y] with y from the top of the ship
    if (V.id === 'ER47') {
      return s.stage === 0
        ? {
          h: 150,
          p: shuttleStack(s)
        }
        : { h: 88, p: [['ORB', 0, 0]] };
    }
    const p = [];
    let y = 0;
    const add = k => {
      p.push([k, 0, y]);
      y += HT[k];
    };
    if (s.tower) add('TOWER');
    if (V.id !== 'SL84') { // top to bottom, without the pieces already dropped
      const part = LOOK[V.id].part;
      for (let i = part.length - 1; i >= s.stage; i--) add(part[i]);
      if (s.boost.on) p.unshift(['LB', -25.5, y - 100], ['LB', 25.5, y - 100]);
      return { h: y, p };
    }
    add(5);
    if (s.stage < 3) {
      add('SHROUD');
    } else {
      if (s.stage <= 4) add(4);
      if (s.stage === 3) add(3);
    }
    if (s.stage < 3) add(2);
    if (s.stage < 2) add(1);
    if (s.stage < 1) add(0);
    if (s.boost.on) p.unshift(['LB', -25.5, y - 100], ['LB', 25.5, y - 100]);
    return { h: y, p };
  }

  function drawShip(x, s, V, t, roll = 0) { // origin at the ship's middle, nose up
    rollNow = roll;
    const fl = 1, rc = Math.cos(roll), rn = Math.sin(roll);
    const L = layout(s, V);
    const top = -L.h / 2;
    const vac = s.body === 'MOON' || s.body === 'SUN'
      ? 1
      : s.body === 'MARS' ? .8
      : clamp(s.alt / 60000, 0, 1);
    const tf = s.thrustFrac;
    x.save();
    x.translate(0, top);
    if (V.id !== 'ER47') {
      const K = LOOK[V.id];
      if (tf > 0) {
        const w = K.w[s.stage] || 0, len = K.len[s.stage] || 0;
        if (w) {
          flame(
            x, 0, L.h - 1, w, (len * .4 + len * .6 * tf) * (1 + vac * .6), vac * .7, K.blue[s.stage]
          );
        }
      }
      if (s.boostFrac > 0) [-25.5, 25.5].forEach(X => flame(x, X, L.h - 2, 6, 110 * (1 + vac * .6), vac));
    } else if (s.stage === 0) {
      if (tf > 0) flame(x, -21 * rc, 140, 6, (20 + 40 * tf) * (1 + vac * .5), vac * .6, 1);
      if (s.boostFrac > 0) {
        flame(x, 3 * rc - 13 * rn, 146, 7, 150 * (1 + vac * .5), vac);
        flame(x, 6 * rc + 13 * rn, 148, 7, 150 * (1 + vac * .5), vac);
      }
    } else if (tf > 0) {
      [-5, 5].forEach(a => flame(x, a * rn - 9 * rc, 82, 2.4, 26 * tf + 8, 1, 1)); // the two pods beside the tail
    }
    L.p.forEach(([k, X, Y]) => {
      x.save();
      x.translate(X, Y);
      PART[k](x, s, t, fl);
      x.restore();
    });
    if (s.airbrake) {
      if (V.id === 'ER47') {
        poly(x, '#ddd', [[-27 * rc, L.h - 10], [-36 * rc, L.h - 2], [-27 * rc, L.h - 4]]);
      } else if (!V.flop) {
        box(x, '#555', -24, L.h * .3, 9, 5);
        box(x, '#555', 15, L.h * .3, 9, 5);
      }
    }
    if (s.sys.lights && Math.sin(t * 6) > 0) {
      const K = LOOK[V.id], side = !K ? 9 : V.id === 'SL84' && s.stage > 2 ? 7 : K.side;
      dot(x, '#ff3030', K ? -side : -10 * rc, L.h * .45, 2);
      dot(x, '#30ff60', K ? side : 8 * rc, L.h * .45, 2);
    }
    if (s.retroOn) {
      x.fillStyle = 'rgba(255,255,255,.8)';
      [-1, 1].forEach(d => {
        x.beginPath();
        x.ellipse(d * (17 + Math.random() * 4), 12, 8, 3, 0, 0, TAU);
        x.fill();
      });
    }
    if (s.rcs) {
      dot(x, 'rgba(255,255,255,.8)', (s.rcs.x > 0 ? -1 : 1) * (16 + Math.random() * 4), L.h * .3, 4);
    }
    if (s.les > 0) {
      const top = V.tower ? -12 : 16; // the escape tower fires above the capsule, the XM-90 and SH-12 from its sides
      if (V.tower) {
        x.save();
        x.translate(0, -26);
        PART.TOWER(x);
        x.restore();
      }
      flame(x, -5, top, 3, 60, .3);
      flame(x, 5, top, 3, 60, .3);
    }
    if (V.id !== 'ER47' && !V.flop && s.stage === V.stages.length - 1 && s.hull > 300) {
      x.strokeStyle = `rgba(255,150,50,${clamp((s.hull - 300) / 700, 0, .9)})`;
      x.lineWidth = 6;
      x.beginPath();
      x.arc(0, 10, 20, .15 * Math.PI, .85 * Math.PI);
      x.stroke();
    }
    if (V.id === 'ER47' && s.chute === 'OPEN') {
      x.strokeStyle = '#ddd';
      x.lineWidth = .8;
      for (let i = -2; i <= 2; i++) {
        x.beginPath();
        x.moveTo(-16, 80);
        x.lineTo(-16 + i * 9, 150);
        x.stroke();
      }
      x.fillStyle = '#ff6a20';
      x.beginPath();
      x.arc(-16, 150, 20, 0, Math.PI);
      x.fill();
      x.fillStyle = '#fff';
      x.beginPath();
      x.arc(-16, 150, 8, 0, Math.PI);
      x.fill();
    }
    if (view.landLights) {
      x.fillStyle = 'rgba(255,255,220,.2)';
      if (V.id === 'ER47') {
        poly(x, 'rgba(255,255,220,.2)', [[8, 18], [60, -120], [100, -90]]);
      } else {
        poly(x, 'rgba(255,255,220,.2)', [[-10, L.h], [-70, L.h + 170], [70, L.h + 170], [10, L.h]]);
      }
    }
    x.restore();
    return L;
  }

  function drawGlobe(x, w, h, s, kind) {
    const mars = kind === 'MARS';
    const moon = kind === 'MOON' || mars;
    const R = C.BODY[kind].R;
    const a0 = mars ? 200e3 : moon ? 100e3 : 325e3;
    const alt = s.alt;
    const ek = clamp(moon ? alt / a0 : (alt - 25000) / 300000, 0, 1);
    const f = alt > a0 ? (R + a0) / (R + alt) : 1;
    const er = w * (4 - ek * 2.6) * f;
    const ey = h - h * (.12 + ek * .25) * Math.pow(f, .3) + er * 1;
    const g = x.createRadialGradient(w / 2, ey, er * .8, w / 2, ey, er);
    if (moon) {
      g.addColorStop(0, mars ? '#8c3f22' : '#77787c');
      g.addColorStop(1, mars ? '#d0744a' : '#a9aaad');
    } else {
      const lo = clamp((alt - 3000) / 30000, 0, 1);
      g.addColorStop(0, lerpC([60, 110, 60], [11, 61, 122], lo));
      g.addColorStop(.97, lerpC([80, 135, 75], [47, 127, 208], lo));
      g.addColorStop(1, lerpC([130, 170, 140], [159, 216, 255], lo));
    }
    x.save();
    x.globalAlpha = moon ? 1 : clamp((alt - 150) / 1500, 0, 1);
    x.fillStyle = g;
    x.beginPath();
    x.arc(w / 2, ey, er, 0, TAU);
    x.fill();
    x.clip();
    marks.forEach((m, i) => {
      let a = ((m.a - s.phi) % TAU + TAU) % TAU;
      if (a > Math.PI) a -= TAU;
      if (Math.abs(a) > 1.45 || Math.abs(Math.sin(a) * er) > w) return;
      const px = w / 2 + Math.sin(a) * er * m.r;
      const py = ey - Math.cos(a) * er * m.r;
      const k = m.s * er * (moon ? 1 : 2.2);
      x.fillStyle = mars
        ? (i % 3 ? 'rgba(90,35,20,.35)' : 'rgba(235,170,125,.35)')
        : moon ? (i % 3 ? 'rgba(60,60,66,.35)' : 'rgba(215,215,220,.35)')
        : (i % 3 === 0 ? 'rgba(255,255,255,.35)' : 'rgba(70,135,70,.45)');
      x.beginPath();
      x.ellipse(px, py, k, k * (er > w ? .28 : .8), a, 0, TAU);
      x.fill();
    });
    x.restore();
    if (mars && alt > 15000) {
      const cy = ey - er * .93;
      if (er < w) {
        x.fillStyle = 'rgba(255,255,255,.8)';
        x.beginPath();
        x.ellipse(w / 2, cy, er * .24, er * .06, 0, 0, TAU);
        x.fill();
      }
      x.strokeStyle = 'rgba(255,190,150,.4)';
      x.lineWidth = 2;
      x.beginPath();
      x.arc(w / 2, ey, er + 1, 0, TAU);
      x.stroke();
    }
    if (!moon && alt > 25000) {
      x.strokeStyle = 'rgba(120,200,255,.45)';
      x.lineWidth = Math.max(1.5, 6 * Math.min(1, f * 1.3));
      x.beginPath();
      x.arc(w / 2, ey, er + x.lineWidth / 2, 0, TAU);
      x.stroke();
    }
  }

  /* ---------- the camera view ---------- */
  /* everything the drawing steps need to know about this frame */
  function sceneFrame(dt) {
    const { ctx: x, w, h } = scene;
    const s = C.S;
    const V = C.V;
    const alt = s.alt;
    const sun = s.body === 'SUN';
    const mars = s.body === 'MARS';
    const moon = s.body === 'MOON';
    const earth = s.body === 'EARTH';
    const land = moon || mars;
    const sh = C.isShuttle();
    const cap = C.capsule();
    const t = performance.now() / 1000;
    const pow = Math.max(s.thrustFrac, s.boostFrac);
    /* ship size: zooms in as stages drop away */
    const L = layout(s, V);
    const orb = C.orbiter();
    const want = (h / 360) * Math.min(sh ? 1.75 : 2.7, sh ? (orb ? 1.75 : 270 / L.h) : 275 / L.h);
    if (!vsc) vsc = want;
    /* at the station the camera backs off and moves over, so that both fit */
    const at = s.docked ? 1 : C.nearStation() ? clamp(1.25 - C.docking().range / 500, 0, 1) : 0;
    atSta += (at - atSta) * Math.min(1, dt * 1.2);
    const back = atSta > .001 && V.port && V.port[0] !== 0;
    vsc += (want * (1 - atSta * (back ? .48 : .28)) - vsc) * Math.min(1, dt * 1.5);
    const sc = vsc;
    const flat = orb && (s.rollout || s.done || alt < 1500);
    const off = (flat ? 18 : L.h / 2 + (V.flop && s.gear ? 4 : s.stage === 3 && s.gear && !sh ? (V.reuse ? 7 : 5) : 0)) * sc;
    const cx0 = w * (.5 - (back ? .28 * atSta : 0));
    if (s.padAbort && !padSeen) { // the capsule leaves from the top of the rocket, wherever that is on screen
      padSeen = true;
      shipY = h * .84 - off - alt * h / 120;
    }
    const cy0 = s.launched && !(s.done || s.rollout) ? h * (back ? .5 + .1 * atSta : .5 + .3 * atSta) : Math.min(h * .5, h * .84 - off);
    const pxm = h / 120;
    if (shipY == null || !s.launched) shipY = cy0;
    shipY += (cy0 - shipY) * Math.min(1, dt * 1.5);
    const cy = shipY, gy = cy + off + alt * pxm;
    return {
      x, w, h, s, V, t, alt, moon, mars, sun, earth, land, sh, cap, orb, flat, pow, L, sc, cx0, cy, gy, pxm
    };
  }

  /* sky colour, darker with height */
  function drawSky(f) {
    const { x, w, h, alt, moon, mars, sun } = f;
    const k = moon || sun ? 1 : clamp(alt / 60000, 0, 1);
    const g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, lerpC(mars ? [176, 122, 88] : [70, 140, 215], [2, 3, 10], Math.pow(k, .6)));
    g.addColorStop(1, lerpC(mars ? [226, 178, 138] : [170, 210, 240], [6, 10, 28], Math.pow(k, .5)));
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
  }

  /* stars, Sun, Earth and Moon in the sky */
  function drawSkyThings(f) {
    const { x, w, h, s, t, alt, moon, mars, sun } = f;
    const sa = moon || sun ? 1 : clamp((alt - 15000) / 40000, 0, 1);
    if (sa > 0) {
      x.fillStyle = '#fff';
      stars.forEach(p => {
        x.globalAlpha = sa * (moon ? .8 : .5 + .5 * Math.sin(t * 1.5 + p.t));
        x.fillRect(p.x * w, p.y * h, p.s, p.s);
      });
      x.globalAlpha = 1;
    }
    if (moon) {
      dot(x, '#2f7fd0', w * .16, h * .3, 13);
      x.fillStyle = 'rgba(255,255,255,.75)';
      x.beginPath();
      x.ellipse(w * .16, h * .285, 9, 3, .4, 0, TAU);
      x.fill();
      x.fillStyle = 'rgba(70,150,80,.9)';
      x.beginPath();
      x.ellipse(w * .165, h * .315, 5, 3, 0, 0, TAU);
      x.fill();
    } else if (sun) {
      drawSolarSky(x, w, h, s, t);
    } else if (mars) {
      dot(x, 'rgba(255,244,220,.25)', w * .16, h * .24, 13);
      dot(x, '#fff6e0', w * .16, h * .24, 7);
      dot(x, '#c9b8a8', w * .86, h * .2, 2.6);
      dot(x, '#c9b8a8', w * .72, h * .13, 1.6);
    } else if (alt > 60000 && alt < 9e8) {
      const d = C.moonDist(), r = Math.max(6, h * 1.6 * 1737400 / Math.max(d, 1e6));
      x.globalAlpha = clamp((alt - 60000) / 60000, 0, 1);
      dot(x, '#c9cacd', w * .84, h * .3, r);
      dot(x, '#9a9ba0', w * .84 - r * .3, h * .3 - r * .2, r * .28);
      dot(x, '#a5a6aa', w * .84 + r * .35, h * .3 + r * .3, r * .2);
      x.globalAlpha = 1;
    }
  }

  /* clouds drift past below 16 km */
  function drawClouds(f, dt) {
    const { x, w, h, s, alt, earth } = f;
    camY += clamp(s.vy * dt * .0006, -.05, .05);
    camX += clamp(s.vx * dt * .0004, -.05, .05);
    if (earth && alt < 16000) {
      clouds.forEach(c => {
        const ca = clamp(1 - Math.abs(alt - c.a) / 6000, 0, 1) * clamp(1 - alt / 15000, 0, 1);
        const yy = ((c.y + camY) % 1 + 1) % 1, xx = ((c.x - camX) % 1 + 1) % 1;
        x.globalAlpha = Math.max(ca, alt < 300 ? .6 : 0) * .8;
        x.fillStyle = '#fff';
        const cx = xx * w * 1.3 - w * .15, cy = yy * h, cw = c.w * w;
        x.beginPath();
        x.ellipse(cx, cy, cw / 2, cw / 7, 0, 0, TAU);
        x.ellipse(cx + cw * .2, cy - cw * .06, cw / 3, cw / 6, 0, 0, TAU);
        x.fill();
      });
    }
    x.globalAlpha = 1;
  }

  /* launch pad, runway, ocean, Moon or Mars surface */
  function drawGround(f) {
    if (f.s.padAbort) return drawPadAbort(f);
    const { x, w, h, s, t, alt, mars, sun, land, sh, cap, gy, pxm } = f;
    if (sun || gy >= h + 60) return;
    const sx = ((s.phi * C.body().R * pxm) % 4000);
    if (land) {
      box(x, mars ? '#a65231' : '#8d8e92', -20, gy, w + 40, h);
      if (mars) {
        x.fillStyle = '#8f4327';
        for (let i = 0; i < 5; i++) {
          const X = ((i * 260 - sx * .3) % (w + 300) + w + 300) % (w + 300) - 150;
          x.beginPath();
          x.moveTo(X - 90, gy);
          x.lineTo(X - 45, gy - 22 - (i * 13) % 20);
          x.lineTo(X + 40, gy - 22 - (i * 13) % 20);
          x.lineTo(X + 80, gy);
          x.fill();
        }
      }
      for (let i = 0; i < 16; i++) {
        const X = ((i * 173 - sx) % (w + 160) + w + 160) % (w + 160) - 80;
        x.fillStyle = mars ? (i % 2 ? '#8a3f22' : '#c06a42') : i % 2 ? '#77787c' : '#a3a4a8';
        x.beginPath();
        x.ellipse(X, gy + 12 + (i * 29) % 60, 14 + (i * 7) % 22, 4 + (i % 3) * 2, 0, 0, TAU);
        x.fill();
      }
    } else {
      box(x, '#2f5a2a', -20, gy, w + 40, h);
      if (sh && s.launched) {
        box(x, '#3b3d42', -20, gy, w + 40, 26);
        x.fillStyle = '#fff';
        for (let i = -1; i < w / 90 + 2; i++) x.fillRect(i * 90 - ((sx % 90) + 90) % 90, gy + 12, 46, 3);
      } else if (!cap || !s.launched) {
        box(x, '#4f4f55', w / 2 - 80, gy - 1, 160, 9);
        if (!s.launched || alt < 200) {
          padTower(x, w / 2 - (sh ? 84 : 62), gy, h);
        }
      } else if (cap) {
        box(x, '#1c5c96', -20, gy - 2, w + 40, h);
        x.fillStyle = '#ffffff55';
        for (let i = 0; i < 9; i++) {
          x.fillRect((i * 97 + Math.sin(t + i) * 8) % w, gy + 6 + i * 7 % 40, 34, 2);
        }
      }
      if (!cap) {
        x.fillStyle = '#1d3d1a';
        for (let i = 0; i < 12; i++) {
          const X = ((i * 97 - (sh && s.launched ? sx * .3 : 0)) % (w + 60) + w + 60) % (w + 60) - 30;
          if (!sh || !s.launched || i % 3 === 0) {
            x.beginPath();
            x.arc(X, gy, sh && s.launched ? 7 : 13, Math.PI, 0);
            x.fill();
          }
        }
      }
    }
  }

  /* pad abort: the rocket still stands on the pad while the capsule flies out over the sea */
  function drawPadAbort(f) {
    const { x, w, h, s, V, t, gy, pxm } = f;
    if (gy >= h * 1.8) return;
    const X = w / 2 - s.phi * C.body().R * pxm, coast = X + 55 * pxm;
    box(x, '#1c5c96', -20, gy - 2, w + 40, h);
    x.fillStyle = '#ffffff55';
    for (let i = 0; i < 9; i++) x.fillRect((i * 97 + Math.sin(t + i) * 8) % w, gy + 6 + i * 7 % 40, 34, 2);
    if (coast > -20) {
      box(x, '#2f5a2a', -20, gy, coast, h);
      poly(x, '#d9c48f', [[coast - 26, gy - 2], [coast, gy - 2], [coast + 20, gy + 12], [coast - 26, h + gy]]);
    }
    if (X < -200) return;
    box(x, '#4f4f55', X - 80, gy - 1, 160, 9);
    padTower(x, X - 62, gy, h);
    const full = { stage: 0, boost: { on: !!V.boost }, tower: false, engOK: [], sys: {}, hull: 15 };
    const L = layout(full, V), k = (h / 360) * Math.min(2.7, 275 / L.h);
    x.save();
    x.translate(X, gy - L.h * k);
    x.scale(k, k);
    L.p.forEach(([p, px, py]) => {
      if (p === pkey(V, V.stages.length - 1)) return;
      x.save();
      x.translate(px, py);
      PART[p](x, full, t, 1);
      x.restore();
    });
    x.restore();
  }

  function padTower(x, X, gy, h) {
    box(x, '#8a2a1f', X, gy - h * .72, 9, h * .72);
    for (let i = 0; i < 14; i++) box(x, '#8a2a1f', X, gy - h * .72 + i * h * .05, 22, 2);
  }

  /* the Shuttle crew slides from the launch tower to a bunker in baskets on a wire */
  function drawBaskets(f, dt) {
    const { x, w, h, s, gy } = f;
    if (basketT < 0 || s.launched) return;
    basketT += dt;
    if (basketT > 14) {
      basketT = -1;
      return;
    }
    const x0 = w / 2 - (f.sh ? 84 : 60), y0 = gy - h * .6, x1 = Math.max(26, w * .05), y1 = gy - 8;
    x.strokeStyle = '#d5dbe2';
    x.lineWidth = 1.5;
    x.beginPath();
    x.moveTo(x0, y0);
    x.lineTo(x1, y1);
    x.stroke();
    box(x, '#7d8690', x1 - 22, gy - 16, 26, 16);
    [0, 1.1].forEach(wait => {
      const k = clamp((basketT - wait) / 4, 0, 1), q = k * k, X = x0 + (x1 - x0) * q + wait * 12 * k, Y = y0 + (y1 - y0) * q;
      box(x, '#e8a13a', X - 8, Y, 16, 10);
      if (k < 1) [-4, 3].forEach(d => dot(x, '#ff6a20', X + d, Y - 3, 3.4));
    });
    if (basketT > 5.5) astronaut(x, x1 + 34, gy, performance.now() / 1000, 0);
  }

  /* ---------- driving the rover ---------- */
  /* origin on the ground between the wheels, in metres */
  function roverCar(x, r, t, face) {
    const mars = r.world === 'MARS', R = r.car.wheel, spin = r.wheel;
    const wheel = X => {
      dot(x, '#2b2f35', X, -R, R);
      dot(x, '#aab3bc', X, -R, R * .7);
      x.strokeStyle = '#4a5159';
      x.lineWidth = .06;
      for (let i = 0; i < 3; i++) {
        const a = spin + i * Math.PI / 3;
        x.beginPath();
        x.moveTo(X - Math.cos(a) * R * .7, -R - Math.sin(a) * R * .7);
        x.lineTo(X + Math.cos(a) * R * .7, -R + Math.sin(a) * R * .7);
        x.stroke();
      }
    };
    x.save();
    x.scale(face, 1);
    if (mars) { // a cabin on six wheels
      x.fillStyle = '#eef1f4';
      x.beginPath();
      x.roundRect(-2.4, -2.9, 4.7, 1.9, .5);
      x.fill();
      box(x, '#c8321e', -2.4, -1.75, 4.7, .16);
      poly(x, '#7fd0ff', [[1.1, -2.65], [2, -2.55], [2.25, -1.9], [1.1, -1.9]]);
      [-1.5, -.4].forEach(X => dot(x, view.cabin ? '#fffbe0' : '#274b66', X, -2.25, .27));
      box(x, '#2347a8', -2.1, -3.08, 2.6, .12);
      box(x, '#3a3f46', -2.5, -1.05, 5, .22);
      [-1.9, 0, 1.9].forEach(wheel);
    } else { // open rover with two seats, like Apollo
      box(x, '#c9ced6', -1.5, -.75, 3, .14);
      box(x, '#d9a43a', .95, -1, .55, .28);
      x.strokeStyle = '#d5dbe2';
      x.lineWidth = .06;
      x.beginPath();
      x.moveTo(1.3, -1);
      x.lineTo(1.3, -2.3);
      x.moveTo(-1.35, -.75);
      x.lineTo(-1.35, -1.5);
      x.stroke();
      x.strokeStyle = '#e8b64a';
      x.lineWidth = .1;
      x.beginPath();
      x.arc(1.55, -2.45, .42, 2.2, 4.6);
      x.stroke();
      [-.45, .25].forEach((X, i) => { // the crew
        box(x, '#6d7680', X - .3, -1.35, .1, .65);
        box(x, i ? '#fff' : '#e4e8ec', X - .22, -1.5, .48, .75);
        box(x, '#fff', X + .1, -.92, .5, .2);
        dot(x, '#fff', X + .02, -1.72, .26);
        dot(x, '#d9a43a', X + .1, -1.72, .17);
      });
      [-1.15, 1.15].forEach(X => {
        poly(x, '#e8803a', [[X - .5, -.75], [X + .5, -.75], [X + .4, -.95], [X - .4, -.95]]);
        wheel(X);
      });
    }
    if (view.landLights) {
      poly(x, 'rgba(255,255,210,.22)', [[mars ? 2.3 : 1.5, -1.1], [11, -2.6], [11, .6]]);
    }
    x.restore();
  }

  function drawSite(x, X, Y, k, site, found, t) {
    x.save();
    x.translate(X, Y);
    if (found) x.globalAlpha = .55;
    if (site.kind === 'rock') {
      poly(x, site.color, [[-1 * k, 0], [-.8 * k, -.7 * k], [-.1 * k, -1.1 * k], [.7 * k, -.8 * k], [1.05 * k, 0]]);
      poly(x, 'rgba(255,255,255,.18)', [[-.8 * k, -.7 * k], [-.1 * k, -1.1 * k], [.1 * k, -.5 * k], [-.5 * k, -.3 * k]]);
    } else if (site.kind === 'soil' || site.kind === 'ice') {
      x.fillStyle = site.color;
      x.beginPath();
      x.ellipse(0, 0, 1.8 * k, .3 * k, 0, 0, TAU);
      x.fill();
      for (let i = 0; i < 6; i++) dot(x, site.color, (i - 2.5) * .5 * k, -.1 * k, (.12 + i % 3 * .06) * k);
      if (site.kind === 'ice') dot(x, '#fff', Math.sin(t * 2) * k, -.15 * k, .09 * k);
    } else if (site.kind === 'mirror') {
      box(x, '#aab3bc', -.1 * k, -.6 * k, .2 * k, .6 * k);
      poly(x, site.color, [[-.7 * k, -.55 * k], [.5 * k, -1.2 * k], [.65 * k, -.95 * k], [-.55 * k, -.3 * k]]);
      if (found) {
        x.strokeStyle = `rgba(80,255,120,${.35 + .3 * Math.sin(t * 5)})`;
        x.lineWidth = 2;
        x.beginPath();
        x.moveTo(0, -.8 * k);
        x.lineTo(-6 * k, -30 * k);
        x.stroke();
      }
    } else { // an old robot rover, covered in dust
      box(x, site.color, -.8 * k, -.75 * k, 1.6 * k, .3 * k);
      box(x, '#38496b', -1 * k, -.85 * k, 2 * k, .1 * k);
      box(x, '#c9ced6', .5 * k, -1.6 * k, .1 * k, .8 * k);
      box(x, '#eee', .3 * k, -1.75 * k, .5 * k, .22 * k);
      [-.7, 0, .7].forEach(q => dot(x, '#4a4038', q * k, -.2 * k, .22 * k));
    }
    x.globalAlpha = 1;
    x.textAlign = 'center';
    x.font = '800 12px ui-monospace,monospace';
    x.fillStyle = found ? '#3dff8a' : '#ffd050';
    x.shadowColor = '#000';
    x.shadowBlur = 5;
    if (found) {
      x.fillText('✓', 0, -2 * k);
    } else {
      x.fillText(site.name, 0, -3.9 * k);
      x.fillText('▼', 0, -3.3 * k + Math.sin(t * 4) * 3);
    }
    x.shadowBlur = 0;
    x.restore();
  }

  function drawRoverScene(f, dt) {
    const { x, w, h, s, V, t, mars } = f, r = s.rover;
    const k = h / 15; // pixels per metre
    const ground = X => Rover.ground(r.world, X);
    if (!camR) camR = { x: r.x, y: ground(r.x) };
    camR.x += (r.x + r.v * 1.1 - camR.x) * Math.min(1, dt * 2.5);
    camR.y += (ground(camR.x) - camR.y) * Math.min(1, dt * 2.5);
    const px = X => w / 2 + (X - camR.x) * k, py = Y => h * .68 - (Y - camR.y) * k;
    /* far hills move slowly */
    [[.08, .30, mars ? '#b5674a' : '#5d5e63'], [.2, .17, mars ? '#9c4e30' : '#737479']].forEach(([par, top, c], i) => {
      x.fillStyle = c;
      x.beginPath();
      x.moveTo(-10, h);
      for (let X = -10; X <= w + 12; X += 12) {
        const u = X / w * 6 + camR.x * par * k / w * 6;
        x.lineTo(X, h * .68 - h * top * (.45 + .3 * Math.sin(u * 1.1 + i * 2) + .22 * Math.sin(u * 2.7 + i)));
      }
      x.lineTo(w + 10, h);
      x.fill();
    });
    const lander = px(0), gy = py(0);
    x.fillStyle = mars ? '#a65231' : '#96979b';
    x.beginPath();
    x.moveTo(-10, h + 10);
    for (let X = -10; X <= w + 6; X += 5) x.lineTo(X, py(ground(camR.x + (X - w / 2) / k)));
    x.lineTo(w + 10, h + 10);
    x.fill();
    /* wheel tracks */
    x.strokeStyle = mars ? '#7a3419' : '#66676b';
    x.lineWidth = 3;
    x.beginPath();
    for (let X = Math.max(0, px(r.min)), first = 1; X <= Math.min(w, px(r.max)); X += 5) {
      const Y = py(ground(camR.x + (X - w / 2) / k)) + 2;
      if (first) x.moveTo(X, Y);
      else x.lineTo(X, Y);
      first = 0;
    }
    x.stroke();
    /* pebbles stay where they are */
    const i0 = Math.floor((camR.x - w / 2 / k) / 1.7), i1 = Math.ceil((camR.x + w / 2 / k) / 1.7);
    for (let i = i0; i <= i1; i++) {
      const q = Math.abs(Math.sin(i * 12.9898) * 43758.5) % 1, X = i * 1.7 + q;
      dot(x, mars ? (i % 2 ? '#8a3f22' : '#c06a42') : i % 2 ? '#77787c' : '#b3b4b8', px(X), py(ground(X)) + 6 + q * h * .2, 2 + q * 5);
    }
    /* the base and the ship we came in */
    if (lander > -w && lander < w * 2) {
      x.save();
      x.translate(px(-20) - w * .03, 0);
      drawBase(x, w, gy, s, t, mars);
      x.restore();
      const L = layout(s, V), z = (V.reuse ? 10 : 7.5) * k / L.h;
      x.save();
      x.translate(lander, gy - (L.h / 2 + (V.reuse ? 7 : 5)) * z);
      x.scale(z, z);
      drawShip(x, s, V, t);
      x.restore();
      if (s.flag) {
        box(x, '#ddd', px(7), gy - 60, 2.5, 60);
        if (logoEl.naturalWidth) x.drawImage(logoEl, px(7) + 3, gy - 60, 50, 32);
      }
    }
    Rover.SITES[r.world].forEach(q => {
      const X = px(q.x);
      if (X > -120 && X < w + 120) drawSite(x, X, py(ground(q.x)), k, q, r.found.includes(q.name), t);
    });
    /* the rover and its dust */
    const X = px(r.x), Y = py(r.y);
    if (Math.abs(r.v) > .8 && !r.air) {
      particles.push({
        x: X - Math.sign(r.v) * 1.4 * k, y: Y - 3, vx: -r.v * k * .4 + (Math.random() - .5) * 20,
        vy: -20 - Math.random() * 40, r: 2, gr: mars ? 12 : 4, life: .8, max: .8, a: .35, c: mars ? '#d08a62' : '#c9cacd'
      });
    }
    if (Math.abs(r.v) > .1) r.face = Math.sign(r.v);
    x.save();
    x.translate(X, Y);
    x.scale(k, k);
    x.rotate(-r.tilt);
    roverCar(x, r, t, r.face || 1);
    x.restore();
    /* which way to go */
    const n = Rover.next(r), d = n.x - r.x;
    if (Math.abs(px(n.x) - w / 2) > w * .42) {
      const right = d > 0;
      x.font = '900 15px ui-monospace,monospace';
      x.textAlign = right ? 'right' : 'left';
      x.fillStyle = '#ffd050';
      x.shadowColor = '#000';
      x.shadowBlur = 6;
      x.fillText(`${right ? '' : '◀ '}${n.name} ${Math.abs(d).toFixed(0)} m${right ? ' ▶' : ''}`, right ? w - 12 : 12, h * .3);
      x.shadowBlur = 0;
    }
  }

  /* base, parked ships, things left behind, flag and astronaut */
  function drawSurfaceThings(f) {
    const { x, w, h, s, V, t, alt, moon, mars, land, sc, gy, pxm } = f;
    if (land && gy < h + 60 && (s.done || Math.abs(s.vx) < 12)) {
      drawBase(x, w, gy, s, t, mars);
      if (s.done) { // the rover waits beside the ship
        const world = s.body, k = h / 24;
        x.save();
        x.translate(w * .73, gy + 4);
        x.scale(k, k);
        roverCar(x, { world, car: Rover.CARS[world], wheel: 0 }, t, 1);
        x.restore();
      }
      if (moon && V.id === 'SL84') parked(x, w * .9, gy, sc * .8, 'XM');
      if (moon && parkSL) parked(x, w * .9, gy, sc * .8, 'SL');
    }
    if (leftDesc != null && moon) {
      const X = w / 2 + clamp((leftDesc - s.phi) * C.body().R * pxm, -1e5, 1e5);
      if (gy < h + 60 && Math.abs(X - w / 2) < w) {
        x.save();
        x.translate(X, gy - 24 * sc);
        x.scale(sc, sc);
        PART[3](x, { gear: true });
        x.restore();
      }
    }
    if (land && (s.done || alt < 200 && s.flag) && gy < h + 60) {
      const X = w / 2 + w * .17;
      if (s.flag) {
        box(x, '#ddd', X, gy - 66, 2.5, 66);
        box(x, '#ddd', X, gy - 66, 58, 2);
        if (logoEl.naturalWidth) x.drawImage(logoEl, X + 3, gy - 64, 54, 37);
      }
      if (s.done && !s.wait) astronaut(x, w / 2 - w * .15, gy, t, s.rocks);
    }
  }

  /* turn new separation events into tumbling pieces */
  function spawnSeparations(f) {
    const { s, V, alt, moon, sh, L, sc, cx0, cy } = f;
    while (evIdx < s.events.length) {
      const e = s.events[evIdx++];
      if (e.t === 'board') parkSL = true;
      if (e.t === 'basket') basketT = 0;
      if (s.padAbort) continue; // the rocket stays on the pad
      if (e.t !== 'sep') continue;
      const a = (90 - s.pitch) * D2R;
      const dx = -Math.sin(a);
      const dy = Math.cos(a);
      const keep = moon && (s.done || alt < 20) && e.stage === 3;
      if (keep) {
        leftDesc = s.phi;
        continue;
      }
      const mk = (k, sx, sy, v, vr) => debris.push({
        k, x: cx0 + sx, y: cy + sy, vx: v * dx + (k === 'LB' || k === 'SRB' ? sx * .9 : 0), vy: v * dy, a,
        vr, sc, life: 9, gear: s.gear, hull: 15
      });
      const d = L.h / 2 * sc;
      if (e.k === 'BOOST') {
        const K = sh ? 'SRB' : 'LB', o = (sh ? 10 : 26) * sc;
        mk(K, Math.cos(a) * -o, Math.sin(a) * -o, 30, -.35);
        mk(K, Math.cos(a) * o, Math.sin(a) * o, 34, .35);
      } else if (e.k === 'TOWER') {
        mk('TOWER', -dx * d, -dy * d, -170, .6);
      } else {
        mk(sh ? 'ET' : pkey(V, e.stage), dx * (d + 20), dy * (d + 20), 48, sh ? .12 : .16);
      }
      for (let i = 0; i < 14; i++) {
        particles.push({
          x: cx0 + dx * d, y: cy + dy * d, vx: (Math.random() - .5) * 160, vy: (Math.random() - .5) * 160,
          r: 3, gr: 12, life: 1, max: 1, a: .6, c: '#fff'
        });
      }
    }
  }

  /* separated pieces fall away */
  function drawDebris(f, dt) {
    const { x, t } = f;
    for (let i = debris.length - 1; i >= 0; i--) {
      const d = debris[i];
      d.life -= dt;
      if (d.life <= 0) {
        debris.splice(i, 1);
        continue;
      }
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.a += d.vr * dt;
      d.sc *= 1 - dt * .06;
      x.save();
      x.globalAlpha = clamp(d.life / 2, 0, 1);
      x.translate(d.x, d.y);
      x.rotate(d.a);
      x.scale(d.sc, d.sc);
      x.translate(0, -(HT[d.k] || 110) / 2);
      PART[d.k](x, { stage: 9, engOK: [], gear: d.gear, hull: 15, sys: {} }, t, 1);
      x.restore();
    }
  }

  /* ---------- the space station ---------- */
  /* drawn from its rear port at 0,0 to the right. The port underneath is at 196,46 */
  function stationBody(x, t) {
    const glow = .6 + .4 * Math.sin(t * 3), lit = cabinCol(t) === '#183a55' ? '#ffe9a8' : cabinCol(t);
    const wing = (X, Y, H) => { // a pair of solar wings on its mast
      box(x, '#c9ced6', X + 10, Math.min(Y, Y + H), 2, Math.abs(H));
      [0, 13].forEach(o => {
        const top = H < 0 ? Y + H : Y + 10, tall = Math.abs(H) - 10;
        box(x, '#b8862e', X + o, top, 9.5, tall);
        x.fillStyle = '#24427f';
        for (let y = top + 1; y < top + tall - 5; y += 7) x.fillRect(X + o + .9, y, 7.7, 5.7);
      });
    };
    const tubeX = (a, b, Y, r, c = '#dfe4ea') => { // a module lying down
      const g = x.createLinearGradient(0, Y - r, 0, Y + r);
      g.addColorStop(0, '#fff');
      g.addColorStop(.45, c);
      g.addColorStop(1, '#7d8690');
      x.fillStyle = g;
      x.beginPath();
      x.roundRect(a, Y - r, b - a, r * 2, 4);
      x.fill();
    };
    const tubeY = (X, a, b, r, c = '#dfe4ea') => { // a module standing up
      const g = x.createLinearGradient(X - r, 0, X + r, 0);
      g.addColorStop(0, '#fff');
      g.addColorStop(.45, c);
      g.addColorStop(1, '#7d8690');
      x.fillStyle = g;
      x.beginPath();
      x.roundRect(X - r, a, r * 2, b - a, 4);
      x.fill();
    };
    /* the long truss with sixteen solar wings and the white radiators */
    [18, 50, 322, 354].forEach(q => wing(q, -62, -118));
    [18, 50, 322, 354].forEach(q => wing(q, -54, 40));
    [108, 134, 236, 262].forEach(q => {
      box(x, '#eef2f6', q, -122, 20, 60);
      x.fillStyle = '#c4ccd4';
      for (let y = -117; y < -66; y += 7) x.fillRect(q, y, 20, 1.2);
    });
    box(x, '#aab2bb', 8, -62, 378, 8);
    x.strokeStyle = '#6d757d';
    x.lineWidth = 1;
    x.beginPath();
    for (let i = 8; i < 380; i += 12) {
      x.moveTo(i, -54);
      x.lineTo(i + 6, -62);
      x.lineTo(i + 12, -54);
    }
    x.stroke();
    box(x, '#9aa3ad', 190, -56, 12, 40);
    /* modules above and below the main row */
    tubeY(96, -46, -12, 11, '#d9c9a0');
    tubeY(96, 12, 42, 10);
    tubeY(290, -44, -12, 11);
    tubeY(290, 12, 40, 12, '#d9c9a0');
    dot(x, '#8fd3ff', 290, 41, 8); // the round window looking at the Earth
    dot(x, '#dff3ff', 288, 39, 3);
    /* the main row */
    tubeX(0, 8, 0, 8, '#e8b64a');
    tubeX(7, 62, 0, 14);
    tubeX(60, 68, 0, 10, '#9aa3ad');
    tubeX(66, 124, 0, 17, '#d9c9a0');
    tubeX(122, 130, 0, 10, '#9aa3ad');
    tubeX(128, 256, 0, 18);
    tubeX(254, 262, 0, 10, '#9aa3ad');
    tubeX(260, 322, 0, 16);
    tubeX(320, 328, 0, 10, '#9aa3ad');
    tubeX(326, 376, 0, 13, '#d9c9a0');
    tubeX(374, 384, 0, 8, '#9aa3ad');
    poly(x, '#e1e6ec', [[383, -9], [398, -6], [402, 0], [398, 6], [383, 9]]); // a visiting capsule
    tubeY(196, 16, 38, 8, '#b9c1c8'); // the port underneath
    box(x, '#e8b64a', 186, 38, 20, 8);
    [20, 34, 48, 80, 96, 110, 142, 160, 216, 234, 274, 290, 306, 340, 356].forEach(q => dot(x, lit, q, -3, 3));
    x.fillStyle = '#1a2bd6';
    x.font = '800 9px ui-monospace,monospace';
    x.textAlign = 'center';
    x.fillText('EZ SPACE STATION', 192, 12);
    if (logoEl.complete && logoEl.naturalWidth) x.drawImage(logoEl, 178, -14, 20, 13);
    /* its own robot arm, slowly swinging */
    const a = Math.sin(t * .3) * .3;
    x.save();
    x.translate(236, -18);
    x.rotate(a);
    x.strokeStyle = '#f4f6f8';
    x.lineWidth = 3;
    x.beginPath();
    x.moveTo(0, 0);
    x.lineTo(16, -24);
    x.lineTo(40, -26);
    x.stroke();
    dot(x, '#cc0030', 16, -24, 2.6);
    dot(x, '#cc0030', 40, -26, 2.6);
    x.restore();
    /* an astronaut out on a spacewalk */
    x.save();
    x.translate(150 + Math.sin(t * .4) * 6, 34 + Math.cos(t * .5) * 4);
    x.strokeStyle = '#8ba0b4';
    x.lineWidth = .8;
    x.beginPath();
    x.moveTo(0, 0);
    x.quadraticCurveTo(14, 4, 12, -18);
    x.stroke();
    x.rotate(Math.sin(t * .35) * .5);
    box(x, '#c9ced6', -5, -3, 3, 7);
    box(x, '#fff', -3, -3, 6, 8);
    box(x, '#fff', -3, 5, 2.4, 5);
    box(x, '#fff', .8, 5, 2.4, 5);
    box(x, '#fff', 3, -2, 5, 2.2);
    dot(x, '#fff', 0, -6, 3.6);
    dot(x, '#e8b64a', .8, -6, 2.3);
    x.restore();
    dot(x, `rgba(255,60,60,${glow})`, 8, -58, 3);
    dot(x, `rgba(60,255,110,${glow})`, 386, -58, 3);
  }

  function drawStation(f) {
    const { x, w, h, s, V, t, sc, cx0, cy, L, pxm } = f;
    if (!V.port || !s.launched || s.done || s.body !== 'EARTH' || !C.cargoStage()) return;
    const p = C.rel(), far = Math.hypot(p.x, p.y);
    if (far > 40000) return;
    /* true size at the port; farther away it shrinks and stays near the edge of the picture */
    const back = V.port[0] !== 0, k = 1 / (1 + far / 90), edge = back ? (w - cx0) * .45 : h * .4;
    const px = far > 0 ? edge * (1 - Math.exp(-far * pxm / edge)) / far : 0;
    const X = cx0 - p.x * px + (back ? L.h / 2 * sc : 12 * sc), Y = cy + p.y * px - (back ? 0 : 17 * sc);
    const u = Math.min(h / 360, w / 480) * (back ? .77 : .84) * Math.max(.03, k);
    x.save();
    x.translate(X, Y);
    x.scale(u, u);
    if (!back) x.translate(-196, -46); // the Shuttle uses the port underneath
    stationBody(x, t);
    x.restore();
    if (far > 250) {
      x.strokeStyle = '#3fd0ff';
      x.lineWidth = 1.5;
      x.strokeRect(X - 16, Y - 20, 44, 30);
      x.fillStyle = '#3fd0ff';
      x.font = '700 11px ui-monospace,monospace';
      x.textAlign = 'center';
      x.fillText(`STATION ${fmtAlt(far)}`, X + 6, Y - 26);
    }
  }

  /* what a pilot needs for docking: distance, speed and how far off centre */
  function drawDockGauge(f) {
    const { x } = f;
    if (!C.nearStation()) return;
    const q = C.docking(), ok = '#3dff8a', bad = '#ff5a4a', D = C.DOCK, up = C.V.port[0] !== 0;
    const slow = q.close <= Math.max(D.speed, q.d / 14), mid = Math.abs(q.side) <= D.side;
    const left = q.d > 0, X = 10, Y = 40;
    x.fillStyle = 'rgba(6,14,22,.78)';
    x.beginPath();
    x.roundRect(X, Y, 206, 74, 8);
    x.fill();
    x.textAlign = 'left';
    x.font = '700 12px ui-monospace,monospace';
    x.fillStyle = '#fff';
    x.fillText(left ? `TO PORT  ${q.d.toFixed(q.d < 100 ? 1 : 0)} m` : 'PAST THE PORT!', X + 10, Y + 19);
    x.fillStyle = slow ? ok : bad;
    x.fillText(`SPEED    ${q.close.toFixed(2)} m/s${slow ? '' : ' SLOW!'}`, X + 10, Y + 37);
    /* the arrow shows which way to fly. side +: we are above the rear port, or behind the lower port */
    const o = up ? (q.side > 0 ? '▼' : '▲') : (q.side > 0 ? '▶' : '◀');
    x.fillStyle = mid ? ok : '#ffb020';
    x.fillText(mid ? 'CENTRED  ✓' : `${o} ${Math.abs(q.side).toFixed(1)} m OFF`, X + 10, Y + 55);
    x.fillStyle = '#8ba0b4';
    x.font = '600 10px ui-monospace,monospace';
    x.fillText(`dock slower than ${D.speed} m/s`, X + 10, Y + 68);
  }

  /* the ship, its smoke and dust, and its parachutes */
  function drawFlyingShip(f, dt) {
    const { x, s, V, t, alt, mars, earth, land, sh, flat, pow, L, sc, cx0, cy, gy } = f;
    if (s.done === 'LOST') return;
    const ft = sh && s.stage === 0 && s.launched && alt > 400 ? -1 : 1;
    flip += clamp(ft - flip, -dt * .7, dt * .7);
    const falling = V.flop && s.stage === 1 && s.launched && !s.done && !s.flags.flip && s.vy < 0 && s.ap.mode === 'HOME';
    side += clamp((falling ? 12 : 50) - side, -dt * 25, dt * 25); // the steel ship shows its belly side when it falls
    const roll = (sh ? 12 + (1 - flip) * 90 + (flat ? 0 : s.roll) : side + s.roll) * D2R;
    if (pow > 0 && earth && alt < 14000 && Math.random() < .9) {
      const a = (90 - s.pitch) * D2R, b = (L.h / 2 + 60) * sc;
      particles.push({
        x: cx0 - Math.sin(a) * b, y: Math.min(gy, cy + Math.cos(a) * b),
        vx: (Math.random() - .5) * (alt < 150 ? 260 : 80), vy: (Math.random() - .2) * 50, r: 8 * sc,
        gr: 34 * sc, life: 2.5, max: 2.5, a: .45, c: '#ddd'
      });
    }
    if (pow > 0 && land && alt < 60 && !s.done) {
      particles.push({
        x: cx0 + (Math.random() - .5) * 40, y: gy,
        vx: (Math.random() < .5 ? -1 : 1) * (150 + Math.random() * 250), vy: -Math.random() * 30, r: 3,
        gr: 5, life: 1, max: 1, a: .5, c: mars ? '#c9764e' : '#b5b5b8'
      });
    }
    if (s.rollout && !s.gear) {
      for (let i = 0; i < 3; i++) {
        particles.push({
          x: cx0 - Math.random() * 70, y: gy, vx: -200 - Math.random() * 200, vy: -Math.random() * 120,
          r: 2, gr: -1, life: .5, max: .5, a: 1, c: '#ffb020'
        });
      }
    }
    x.save();
    x.translate(cx0, cy);
    x.rotate((90 - s.pitch) * D2R);
    x.scale(sc, sc);
    drawShip(x, s, V, t, roll);
    x.restore();
    if (s.prox) { // little puffs from the small thrusters
      [[s.prox.ax, -1, 0, L.h / 2], [s.prox.ay, 0, 1, 12]].forEach(([a, px, py, o]) => {
        if (Math.abs(a) < .04) return;
        const k = Math.sign(a) * (o * sc + 6 + Math.random() * 6), r = 3 + Math.min(6, Math.abs(a) * 9);
        dot(x, 'rgba(255,255,255,.75)', cx0 + px * k, cy + py * k, r);
      });
    }
    if (!sh && s.chute === 'OPEN') {
      const T = cy - L.h / 2 * sc, big = alt < 1800 ? 1 : .45;
      x.strokeStyle = '#ddd';
      x.lineWidth = 1;
      for (let i = -3; i <= 3; i++) {
        x.beginPath();
        x.moveTo(cx0, T);
        x.lineTo(cx0 + i * 22 * big, T - 90 * big);
        x.stroke();
      }
      ['#ff6a20', '#fff', '#ff6a20'].forEach((c, i) => {
        x.fillStyle = c;
        x.beginPath();
        x.ellipse(cx0 + (i - 1) * 46 * big, T - 88 * big, 32 * big, 26 * big, 0, Math.PI, 0);
        x.fill();
      });
    }
  }

  /* smoke, dust and sparks */
  function drawParticles(x, dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.r = Math.max(.5, p.r + p.gr * dt);
      x.globalAlpha = Math.max(0, p.life / p.max) * p.a;
      x.fillStyle = p.c;
      x.beginPath();
      x.arc(p.x, p.y, p.r, 0, TAU);
      x.fill();
    }
  }

  /* RUD! */
  function explode(f) {
    const { s, cx0, cy } = f;
    if (s.done !== 'LOST' || s.flags._boom) return;
    s.flags._boom = 1;
    shake = 3;
    for (let i = 0; i < 160; i++) {
      const a = Math.random() * 6.3, sp = 50 + Math.random() * 350;
      particles.push({
        x: cx0, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 3 + Math.random() * 8, gr: 10,
        life: 1.5 + Math.random() * 2, max: 3, a: 1, c: ['#ffb020', '#ff3b3b', '#fff2a0', '#555'][i % 4]
      });
    }
  }

  /* height, speed, phase, countdown and time speed */
  function drawCaptions(f) {
    const { x, w, h, s, alt, sun } = f;
    const bar = x.createLinearGradient(0, h - 34, 0, h);
    bar.addColorStop(0, '#0000');
    bar.addColorStop(1, '#000a');
    x.fillStyle = bar;
    x.fillRect(0, h - 34, w, 34);
    x.fillStyle = '#fff';
    x.font = '600 12px ui-monospace,monospace';
    x.textAlign = 'left';
    if (s.rover) {
      x.fillText(
        `SPEED ${(Math.abs(s.rover.v) * 3.6).toFixed(0)} km/h   BATTERY ${Math.round(Rover.battery(s.rover) * 100)}%`, 10, h - 11
      );
    } else x.fillText(
      `${sun ? 'FROM SUN' : 'ALT'} ${fmtAlt(alt)}   SPD ${Math.hypot(s.vx, s.vy).toFixed(0)} m/s`, 10,
      h - 11
    );
    x.textAlign = 'right';
    x.fillText(C.phase(), w - 10, h - 11);
    if (s.cd !== null) {
      x.textAlign = 'center';
      x.font = '900 72px ui-monospace,monospace';
      x.fillStyle = '#ffb020';
      x.shadowColor = '#000';
      x.shadowBlur = 12;
      x.fillText(Math.ceil(s.cd), w * .78, h * .4);
      x.shadowBlur = 0;
      if (s.cdHold) {
        x.font = '800 18px ui-monospace,monospace';
        x.fillText('HOLDING', w * .78, h * .4 + 28);
      }
    }
    const wp = C.autoWarp();
    if (s.wait) {
      x.textAlign = 'center';
      x.font = '900 30px ui-monospace,monospace';
      x.fillStyle = '#fff';
      x.shadowColor = '#000';
      x.shadowBlur = 8;
      x.fillText(
        s.time < s.wait.full
          ? `REFUELLING ${Math.floor((s.time - s.wait.t0) / (s.wait.full - s.wait.t0) * 100)}%`
          : `DAY ${Math.floor((s.time - s.wait.t0) / 86400)}`, w / 2, 46
      );
      x.shadowBlur = 0;
      x.font = '800 13px ui-monospace,monospace';
      x.fillText('FILLING THE TANKS', w / 2, 66);
    } else if (wp > 1.5) {
      x.textAlign = 'center';
      x.font = '800 15px ui-monospace,monospace';
      x.fillStyle = '#3fd0ff';
      x.fillText(
        wp > 86400
          ? `▶▶ ${(wp / 86400).toFixed(0)} ${wp < 129600 ? 'DAY' : 'DAYS'} EVERY SECOND`
          : `▶▶ TIME ×${Math.round(wp).toLocaleString('en-US')}`, w / 2, 24
      );
    }
  }

  /* one frame of the external camera */
  function drawScene(dt) {
    const f = sceneFrame(dt), { x, w, h, s, t, alt, earth, sun, pow, cx0, cy } = f;
    drawSky(f);
    shake = Math.max(0, shake - dt * 2);
    const jig = (pow * (!earth || alt > 20000 ? .5 : 3) + shake * 10 + (s.hull > 500 ? 2 : 0)) *
      (Math.random() - .5);
    x.save();
    x.translate(jig, jig * .6);
    drawSkyThings(f);
    if (s.rover) {
      drawRoverScene(f, dt);
      drawParticles(x, dt);
      x.globalAlpha = 1;
      x.restore();
      cabinTint(f, dt);
      drawCaptions(f);
      return;
    }
    if (!sun) drawGlobe(x, w, h, s, s.body);
    drawClouds(f, dt);
    drawGround(f);
    drawSurfaceThings(f);
    spawnSeparations(f);
    if (lastLes > 0 && s.les <= 0 && f.V.tower) { // the burnt-out escape tower lets go
      debris.push({ k: 'TOWER', x: cx0, y: cy - 30, vx: 25, vy: -60, a: 0, vr: 1.2, sc: f.sc, life: 5, hull: 15 });
    }
    lastLes = s.les;
    drawBaskets(f, dt);
    drawDebris(f, dt);
    if (s.satOut && satT < 40) {
      satT += dt;
      SATD(x, cx0 - (40 + satT * 7) * 1.6, cy - 40 - satT * 4, 1.8, satT * .15);
    }
    drawStation(f);
    drawFlyingShip(f, dt);
    drawParticles(x, dt);
    x.globalAlpha = 1;
    x.restore();
    explode(f);
    if (s.launched && s.met < 4 && pow > 0) shake = Math.max(shake, .4);
    cabinTint(f, dt);
    drawDockGauge(f);
    drawCaptions(f);
  }

  /* coloured cabin lights and the camera flash */
  function cabinTint({ x, w, h, t }, dt) {
    if (view.cabin === 3) {
      x.fillStyle = `hsla(${(t * 120) % 360},100%,60%,.10)`;
      x.fillRect(0, 0, w, h);
    }
    if (view.cabin === 2) {
      x.fillStyle = 'rgba(255,0,0,.08)';
      x.fillRect(0, 0, w, h);
    }
    if (view.flash > 0) {
      x.fillStyle = `rgba(255,255,255,${view.flash})`;
      x.fillRect(0, 0, w, h);
      view.flash = Math.max(0, view.flash - dt * 3);
    }
  }

  function drawSolarSky(x, w, h, s, t) {
    const X = w * .15, Y = h * .27, g = x.createRadialGradient(X, Y, 2, X, Y, 70);
    g.addColorStop(0, 'rgba(255,240,190,.95)');
    g.addColorStop(.25, 'rgba(255,205,110,.45)');
    g.addColorStop(1, 'rgba(255,180,80,0)');
    dot(x, g, X, Y, 70);
    dot(x, '#fffbe8', X, Y, 17);
    const de = C.dist('EARTH'), dm = C.dist('MARS'), R = d => clamp(3e10 / d, 2, 26);
    dot(x, '#3f8fe0', w * .2, h * .72, R(de));
    x.fillStyle = '#9fc4e8';
    x.font = '700 10px ui-monospace,monospace';
    x.textAlign = 'left';
    x.fillText('EARTH', w * .2 + R(de) + 5, h * .72 + 4);
    dot(x, '#d0683c', w * .86, h * .42, R(dm));
    x.fillStyle = '#e8b49a';
    x.textAlign = 'center';
    x.fillText('MARS', w * .86, h * .42 + R(dm) + 13);
  }

  function astronaut(x, X, gy, t, rocks) {
    const b = Math.abs(Math.sin(t * 1.6)) * 7, y = gy - b;
    x.save();
    x.translate(X, y);
    box(x, '#d8dce2', -9, -30, 5, 17);
    box(x, '#f4f6f8', -6, -31, 13, 19);
    box(x, '#f4f6f8', -5, -13, 5, 12);
    box(x, '#f4f6f8', 2, -13, 5, 12);
    box(x, '#8a8f96', -6, -2, 6, 3);
    box(x, '#8a8f96', 2, -2, 6, 3);
    dot(x, '#f4f6f8', 1, -37, 8);
    dot(x, '#d9a43a', 3, -37, 5.5);
    box(x, '#cc0030', -6, -22, 13, 2);
    x.strokeStyle = '#f4f6f8';
    x.lineWidth = 4;
    x.beginPath();
    x.moveTo(6, -27);
    x.lineTo(13, -24 - Math.sin(t * 3) * 8);
    x.stroke();
    x.restore();
    for (let i = 0; i < rocks; i++) {
      dot(x, i % 2 ? '#6b6c70' : '#57585c', X - 26 - (i % 7) * 6, gy - 2 - Math.floor(i / 7) * 5, 3);
    }
  }

  function drawADI() {
    const { ctx: x, w, h } = adi, s = C.S;
    x.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2, rad = Math.min(w, h) * 0.44;
    let p = s.pitch, rl = s.roll;
    if (p > 90) {
      p = 180 - p;
      rl += 180;
    } else if (p < -90) {
      p = -180 - p;
      rl += 180;
    }
    const ppd = rad / 50;
    x.save();
    x.beginPath();
    x.arc(cx, cy, rad, 0, 7);
    x.clip();
    x.translate(cx, cy);
    x.rotate(-rl * D2R);
    x.translate(0, p * ppd);
    const k = s.body !== 'EARTH' ? 1 : clamp(s.alt / 70000, 0, 1);
    x.fillStyle = lerpC([40, 120, 200], [8, 12, 40], k);
    x.fillRect(-rad * 3, -rad * 8, rad * 6, rad * 8);
    x.fillStyle = lerpC([120, 70, 30], [70, 40, 20], k);
    x.fillRect(-rad * 3, 0, rad * 6, rad * 8);
    x.strokeStyle = '#fff';
    x.lineWidth = 2;
    x.beginPath();
    x.moveTo(-rad * 3, 0);
    x.lineTo(rad * 3, 0);
    x.stroke();
    x.lineWidth = 1.2;
    x.fillStyle = '#fff';
    x.font = '10px ui-monospace,monospace';
    x.textAlign = 'center';
    for (let d = -90; d <= 90; d += 10) {
      if (!d) continue;
      const y = -d * ppd, l = d % 30 ? rad * .18 : rad * .32;
      x.beginPath();
      x.moveTo(-l, y);
      x.lineTo(l, y);
      x.stroke();
      if (!(d % 30)) {
        x.fillText(Math.abs(d), -l - 12, y + 3);
        x.fillText(Math.abs(d), l + 12, y + 3);
      }
    }
    x.restore();
    x.strokeStyle = '#3fd0ff88';
    x.lineWidth = 2;
    x.beginPath();
    x.arc(cx, cy, rad, 0, 7);
    x.stroke();
    x.strokeStyle = '#ffb020';
    x.lineWidth = 4;
    x.beginPath();
    x.moveTo(cx - rad * .5, cy);
    x.lineTo(cx - rad * .15, cy);
    x.lineTo(cx, cy + rad * .1);
    x.lineTo(cx + rad * .15, cy);
    x.lineTo(cx + rad * .5, cy);
    x.stroke();
    x.fillStyle = '#ffb020';
    x.beginPath();
    x.arc(cx, cy, 3, 0, 7);
    x.fill();
    // roll pointer
    x.save();
    x.translate(cx, cy);
    x.rotate(-rl * D2R);
    x.fillStyle = '#fff';
    x.beginPath();
    x.moveTo(0, -rad + 2);
    x.lineTo(-6, -rad + 12);
    x.lineTo(6, -rad + 12);
    x.fill();
    x.restore();
    if (!s.sys.avionics) {
      x.fillStyle = '#000c';
      x.fillRect(0, 0, w, h);
      x.fillStyle = '#ff6b6b';
      x.font = '700 13px ui-monospace,monospace';
      x.textAlign = 'center';
      x.fillText('AVIONICS OFF', cx, cy);
    }
  }

  /* ---------- trajectory maps ---------- */
  /* which map to show: AUTO picks the one that fits where the ship is */
  function mapMode(s) {
    const mars = s.body === 'MARS', moon = s.body !== 'EARTH';
    let mode = view.map;
    if (mode === 'SYSTEM' && (mars || s.body === 'SUN') || mode !== 'SOLAR' && s.body === 'SUN') {
      mode = 'SOLAR';
    }
    if (mode === 'AUTO' && (s.wait || s.ap.on && s.ap.stage === 'XOUT' && s.alt > 1e8)) mode = 'SOLAR';
    if (mode === 'AUTO') {
      mode = mars
        ? (s.alt > 12000 ? 'GLOBAL' : 'LOCAL')
        : (moon ? s.alt > 1.2e7 : s.alt > 2e7 || s.apo > 1e8) ? 'SYSTEM'
        : (moon ? s.alt > 12000 : s.alt > 70000 || s.apo > 120000) ? 'GLOBAL'
        : 'LOCAL';
    }
    return mode;
  }

  /* the part of the trail around this planet; the flight path map also skips the time spent in space */
  function mapTrail(s, mode) {
    const moon = s.body !== 'EARTH';
    let trail = s.trail.filter(p => p[2] === s.body);
    if (mode === 'LOCAL') {
      let i = trail.length;
      while (i > 0 && trail[i - 1][1] < (moon ? 60000 : 130000)) i--;
      trail = trail.slice(i);
    }
    return trail;
  }

  function drawTraj() {
    const { ctx: x, w, h } = traj, s = C.S, mode = mapMode(s);
    x.clearRect(0, 0, w, h);
    x.font = '10px ui-monospace,monospace';
    x.fillStyle = '#8ba0b4';
    x.textAlign = 'left';
    if (s.rover) return drawRoverMap(x, w, h, s);
    ({ SOLAR: drawSolarMap, SYSTEM: drawMoonMap, LOCAL: drawPathMap, GLOBAL: drawOrbitMap })[mode](
      x, w, h, s, mapTrail(s, mode)
    );
  }

  /* the rover's trip from the side: hills, craters and places to find */
  function drawRoverMap(x, w, h, s) {
    const r = s.rover, X = m => 12 + (m + Rover.LIMIT) / (2 * Rover.LIMIT) * (w - 24);
    const Y = m => h * .62 - Rover.ground(r.world, m) * h * .035;
    x.strokeStyle = r.world === 'MARS' ? '#d0683c' : '#b5b6ba';
    x.lineWidth = 1.5;
    x.beginPath();
    for (let m = -Rover.LIMIT; m <= Rover.LIMIT; m += 3) x.lineTo(X(m), Y(m));
    x.stroke();
    box(x, '#e4e7eb', X(-6), Y(0) - 7, 6, 7);
    x.textAlign = 'center';
    x.fillText('BASE', X(0), Y(0) + 18);
    Rover.SITES[r.world].forEach(q => {
      const got = r.found.includes(q.name);
      dot(x, got ? '#3dff8a' : '#ffd050', X(q.x), Y(q.x) - 5, 4);
    });
    poly(x, '#3fd0ff', [[X(r.x), Y(r.x) - 10], [X(r.x) - 6, Y(r.x) - 21], [X(r.x) + 6, Y(r.x) - 21]]);
    x.textAlign = 'left';
    x.fillText(`ROVER MAP · ${r.found.length}/${Rover.SITES[r.world].length} FOUND`, 8, 14);
    x.fillText(`DRIVEN ${Math.round(r.odo)} m`, 8, h - 8);
  }

  /* Sun, Earth and Mars */
  function drawSolarMap(x, w, h, s) {
    const cx = w / 2;
    const cy = h / 2 + 4;
    const k = Math.min(w, h - 14) * .46 / 2.42e11;
    const P = (X, Y) => [cx + X * k, cy - Y * k];
    const E = C.planet('EARTH', s.time);
    const M = C.planet('MARS', s.time);
    [['EARTH', '#3f8fe055'], ['MARS', '#d0683c66']].forEach(([n, c]) => {
      x.strokeStyle = c;
      x.lineWidth = 1.2;
      x.beginPath();
      x.arc(cx, cy, C.PL[n].a * k, 0, TAU);
      x.stroke();
    });
    if (s.hpred && s.body === 'SUN') {
      x.strokeStyle = '#ffb020bb';
      x.setLineDash([4, 4]);
      x.lineWidth = 1.5;
      x.beginPath();
      s.hpred.forEach((q, i) => {
        const a = P(q[0], q[1]);
        i ? x.lineTo(a[0], a[1]) : x.moveTo(a[0], a[1]);
      });
      x.stroke();
      x.setLineDash([]);
    }
    x.strokeStyle = '#3fd0ff';
    x.lineWidth = 2;
    x.beginPath();
    s.helio.forEach((q, i) => {
      const a = P(q[0], q[1]);
      const b = i && Math.hypot(q[0] - s.helio[i - 1][0], q[1] - s.helio[i - 1][1]) < 2e10;
      b ? x.lineTo(a[0], a[1]) : x.moveTo(a[0], a[1]);
    });
    x.stroke();
    dot(x, 'rgba(255,205,110,.3)', cx, cy, 11);
    dot(x, '#ffe9a8', cx, cy, 6);
    const e = P(E.x, E.y), m = P(M.x, M.y);
    dot(x, '#3f8fe0', e[0], e[1], 5);
    dot(x, '#d0683c', m[0], m[1], 4.5);
    const q = C.cart(), z = s.body === 'SUN' ? P(q.x, q.y) : s.body === 'MARS' ? m : e;
    dot(x, '#ffb020', z[0], z[1], 3);
    x.fillStyle = '#8ba0b4';
    x.fillText('SOLAR SYSTEM MAP', 8, 14);
    x.fillText('EARTH', clamp(e[0] + 8, 0, w - 34), clamp(e[1] + 4, 24, h - 4));
    x.fillText('MARS', clamp(m[0] + 8, 0, w - 30), clamp(m[1] + 4, 24, h - 4));
  }

  /* Earth and Moon */
  function drawMoonMap(x, w, h, s) {
    const moon = s.body !== 'EARTH';
    const cx = w / 2;
    const cy = h / 2 + 4;
    const k = Math.min(w, h - 16) * .46 / (C.DM * 1.08);
    const P = (X, Y) => [cx + X * k, cy - Y * k];
    const m = C.moonState(s.time);
    const p = C.cart();
    x.strokeStyle = '#ffffff18';
    x.lineWidth = 1;
    x.beginPath();
    x.arc(cx, cy, C.DM * k, 0, TAU);
    x.stroke();
    if (s.pred) {
      x.strokeStyle = '#ffb020bb';
      x.setLineDash([4, 4]);
      x.lineWidth = 1.5;
      x.beginPath();
      s.pred.forEach((q, i) => {
        const a = P(q[0], q[1]);
        i ? x.lineTo(a[0], a[1]) : x.moveTo(a[0], a[1]);
      });
      x.stroke();
      x.setLineDash([]);
    }
    x.strokeStyle = '#3fd0ff';
    x.lineWidth = 2;
    x.beginPath();
    s.far.forEach((q, i) => {
      const a = P(q[0], q[1]);
      i ? x.lineTo(a[0], a[1]) : x.moveTo(a[0], a[1]);
    });
    x.stroke();
    dot(x, '#2f7fd0', cx, cy, 8);
    dot(x, '#59b36a', cx - 2, cy - 1, 3);
    const M = P(m.x, m.y);
    dot(x, '#c9cacd', M[0], M[1], 5);
    const q = moon ? P(p.x + m.x, p.y + m.y) : P(p.x, p.y);
    dot(x, '#ffb020', q[0], q[1], 3.5);
    x.fillStyle = '#8ba0b4';
    x.fillText('EARTH–MOON MAP', 8, 14);
    x.fillText('EARTH', cx + 11, cy + 4);
    x.fillText('MOON', clamp(M[0] + 8, 0, w - 30), M[1] + 4);
  }

  /* height against distance flown */
  function drawPathMap(x, w, h, s, trail) {
    const R = C.body().R, moon = s.body !== 'EARTH';
    x.fillText('FLIGHT PATH', 8, 14);
    const p0 = trail.length ? trail[0][0] : 0;
    const D = p => Math.abs(p[0] - p0) * R / 1000;
    const pts = trail.concat([[s.phi, s.alt]]);
    let mx = 10, my = 5;
    pts.forEach(p => {
      mx = Math.max(mx, D(p));
      my = Math.max(my, p[1] / 1000);
    });
    mx *= 1.15;
    my *= 1.2;
    const L = 34;
    const Bt = h - 20;
    const Tp = 22;
    const Rt = w - 10;
    const X = v => L + v / mx * (Rt - L);
    const Y = v => Bt - v / my * (Bt - Tp);
    x.strokeStyle = '#1b2633';
    x.fillStyle = '#6b8196';
    x.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const yv = my * i / 4;
      x.beginPath();
      x.moveTo(L, Y(yv));
      x.lineTo(Rt, Y(yv));
      x.stroke();
      x.textAlign = 'right';
      x.fillText(yv.toFixed(yv < 10 ? 1 : 0), L - 4, Y(yv) + 3);
    }
    x.textAlign = 'center';
    x.fillText('distance km →', (L + Rt) / 2, h - 5);
    x.strokeStyle = '#3fd0ff';
    x.lineWidth = 2;
    x.beginPath();
    pts.forEach((p, i) => { i ? x.lineTo(X(D(p)), Y(p[1] / 1000)) : x.moveTo(X(D(p)), Y(p[1] / 1000)); });
    x.stroke();
    dot(x, '#ffb020', X(D([s.phi])), Y(s.alt / 1000), 4);
    if (!moon && my > 100) {
      x.strokeStyle = '#b77bff55';
      x.setLineDash([4, 4]);
      x.beginPath();
      x.moveTo(L, Y(100));
      x.lineTo(Rt, Y(100));
      x.stroke();
      x.setLineDash([]);
      x.fillStyle = '#b77bff';
      x.textAlign = 'left';
      x.fillText('KÁRMÁN LINE', L + 4, Y(100) - 3);
    }
  }

  /* orbit around the current planet */
  function drawOrbitMap(x, w, h, s, trail) {
    const R = C.body().R, moon = s.body !== 'EARTH', mars = s.body === 'MARS';
    const cx = w / 2;
    const cy = h / 2;
    const maxr = R +
      Math.max(s.alt, moon ? 150e3 : 300e3, isFinite(s.apo) ? Math.min(s.apo, R * 1.5) : R * 1.5);
    const k = Math.min(w, h) * .45 / maxr;
    const P = (a, r) => [cx + Math.sin(a - s.phi) * r * k, cy - Math.cos(a - s.phi) * r * k];
    const g = x.createRadialGradient(cx, cy - R * k * .3, R * k * .1, cx, cy, R * k);
    g.addColorStop(0, mars ? '#d8784c' : moon ? '#b5b6b9' : '#2a7fd0');
    g.addColorStop(1, mars ? '#6a2a15' : moon ? '#55565b' : '#0b2e5a');
    dot(x, g, cx, cy, R * k);
    marks.forEach((m, i) => {
      if (i % 3) return;
      const [a, c] = P(m.a, R * (m.r - .12));
      dot(x, moon ? 'rgba(40,40,46,.4)' : 'rgba(80,160,90,.55)', a, c, R * k * m.s * 1.6);
    });
    if (!moon) {
      x.strokeStyle = '#3fd0ff33';
      x.setLineDash([3, 4]);
      x.beginPath();
      x.arc(cx, cy, (R + 100000) * k, 0, TAU);
      x.stroke();
      x.setLineDash([]);
    }
    const o = s.orb;
    if (o && s.launched && !s.done) {
      x.strokeStyle = '#ffb020aa';
      x.lineWidth = 1.5;
      x.setLineDash([5, 4]);
      x.beginPath();
      let pen = false;
      for (let i = 0; i <= 240; i++) {
        const th = i / 240 * TAU, d = 1 + o.e * Math.cos(th - o.w), r = o.p / d;
        if (d <= .02 || r < R || r > maxr * 3) {
          pen = false;
          continue;
        }
        const [a, c] = P(th, r);
        pen ? x.lineTo(a, c) : x.moveTo(a, c);
        pen = true;
      }
      x.stroke();
      x.setLineDash([]);
    }
    x.strokeStyle = '#3fd0ff';
    x.lineWidth = 2;
    x.beginPath();
    trail.slice(-700).forEach((p, i) => {
      const [a, c] = P(p[0], R + p[1]);
      i ? x.lineTo(a, c) : x.moveTo(a, c);
    });
    x.stroke();
    const [rx, ry] = P(s.phi, R + s.alt);
    if (C.V.port && !moon && s.launched) { // the space station and its orbit
      const [a, c] = P(C.staPhi(s.time), R + C.STATION.alt);
      x.strokeStyle = '#3dff8a55';
      x.lineWidth = 1;
      x.beginPath();
      x.arc(cx, cy, (R + C.STATION.alt) * k, 0, TAU);
      x.stroke();
      box(x, '#3dff8a', a - 4, c - 1.5, 8, 3);
      box(x, '#3dff8a', a - 1.5, c - 4, 3, 8);
      if (!s.docked) {
        x.fillStyle = '#3dff8a';
        x.textAlign = a > cx ? 'left' : 'right';
        x.fillText('STATION', a + (a > cx ? 8 : -8), c + 3);
      }
    }
    dot(x, '#ffb020', rx, ry, 4);
    x.fillStyle = '#8ba0b4';
    x.textAlign = 'left';
    x.fillText(mars ? 'MARS ORBIT' : moon ? 'MOON ORBIT' : 'EARTH ORBIT', 8, 14);
    x.textAlign = 'right';
    x.fillText('dashed = predicted', w - 8, h - 6);
  }

  /* a ship standing in the hangar */
  function drawShipCard(c, V) {
    const r = c.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
    if (!r.width) return;
    c.width = r.width * d;
    c.height = r.height * d;
    const x = c.getContext('2d');
    x.setTransform(d, 0, 0, d, 0, 0);
    const s = {
      stage: 0, boost: { on: !!V.boost, fuel: 1 }, tower: V.tower > 0, engOK: [], sys: {}, alt: 0, hull: 15,
      thrustFrac: 0, boostFrac: 0
    };
    const k = Math.min((r.height - 14) / layout(s, V).h, r.width / (V.id === 'ER47' ? 64 : V.flop ? 48 : 68));
    x.translate(r.width / 2 + (V.id === 'ER47' ? 12 * k : 0), r.height / 2);
    x.scale(k, k);
    const L = view.landLights;
    view.landLights = false;
    drawShip(x, s, V, 0, V.flop ? .87 : .2);
    view.landLights = L;
  }

  return { view, fmtAlt, fmtKm, clearScene, drawScene, drawADI, drawTraj, drawShipCard };
})();

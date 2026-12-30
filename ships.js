/* ===================== SHIPS & PLANETS =====================
   Numbers only: change a rocket or a planet here. SI units throughout (kg, N, m, s). */
const Ships = (() => {
  'use strict';
  const G0 = 9.80665; // standard gravity, m/s²
  /* R radius (m), GM gravity, top edge of the air (m), rho0 air density at the ground, H how fast the air thins (m) */
  const BODY = {
    EARTH: { name: 'EARTH', R: 6371000, GM: 3.986004e14, top: 140000, rho0: 1.225, H: 8500 },
    MOON: { name: 'MOON', R: 1737400, GM: 4.9028e12, top: 0, rho0: 0, H: 1 },
    MARS: { name: 'MARS', R: 3389500, GM: 4.2828e13, top: 125000, rho0: 0.02, H: 11100 },
    SUN: { name: 'SUN', R: 6.957e8, GM: 1.32712e20, top: 0, rho0: 0, H: 1 }
  };
  /* planets on round orbits at their true average distances; positions are in the Sun's frame */
  const PL = { EARTH: { a: 1.496e11, soi: 9.24e8 }, MARS: { a: 2.2794e11, soi: 5.77e8 } };
  for (const k in PL) PL[k].w = Math.sqrt(BODY.SUN.GM / Math.pow(PL[k].a, 3));
  const DAY = 86400; // seconds
  const DM = 384.4e6; // Moon distance, m
  const WM = 2.6617e-6; // Moon orbital rate, rad/s
  const SOI = 66.1e6; // Moon sphere of influence, m
  /* Every stage is listed bottom to top. S.stage is the one doing the work.
     glim: most g the engines may pull. legs: the last stage that has landing legs (-1: none). near: built for flights near Earth only.
     port: which side of the station it docks from [along the orbit, up]. lead: how far ahead the station is at liftoff, radians.
     flop: falls belly first and lands standing on its engines */
  const VEH = {
    SL84: {
      id: 'SL84', name: 'SL-84 HYPER SPEED', short: 'SL-84', tower: 4000, glim: 4, cda: 28, legs: 3,
      boost: { name: 'SIDE BOOSTERS', dry: 70000, fuel: 700000, thrust: 16e6, isp: 290, solid: false },
      stages: [
        {
          name: 'STAGE 1', dry: 100000, fuel: 1350000, thrust: 26e6, isp: 300, eng: 'HYPER-1 ×5',
          labels: ['E1', 'E2', 'E3', 'E4', 'E5'], prop: 'RP-1/LOX'
        },
        {
          name: 'STAGE 2', dry: 38000, fuel: 520000, thrust: 5.8e6, isp: 430, eng: 'HYPER-2 ×5',
          labels: ['E1', 'E2', 'E3', 'E4', 'E5'], prop: 'LH2/LOX'
        },
        {
          name: 'STAGE 3', dry: 11000, fuel: 132000, thrust: 1.3e6, isp: 450, eng: 'HYPER-3',
          labels: ['E1'], prop: 'LH2/LOX'
        },
        {
          name: 'MOON LANDER', dry: 5000, fuel: 36000, thrust: 2.6e5, isp: 450, eng: 'DESCENT ENGINE',
          labels: ['DPS'], prop: 'LH2/LOX'
        },
        {
          name: 'ASCENT STAGE', dry: 2000, fuel: 14000, thrust: 9e4, isp: 320, eng: 'ASCENT ENGINE',
          labels: ['APS'], prop: 'HYPERGOLIC'
        },
        {
          name: 'CREW CAPSULE', dry: 5500, fuel: 300, thrust: 0, isp: 290, eng: 'RCS THRUSTERS',
          labels: ['RCS'], prop: 'RCS'
        }
      ]
    },
    ER47: {
      id: 'ER47', name: 'ER-47 SPACE SHUTTLE', short: 'ER-47', tower: 0, glim: 3, cda: 38, wing: 250, cargo: 1,
      near: true, port: [0, -1], lead: 0.4,
      boost: {
        name: 'SOLID ROCKET BOOSTERS', dry: 170000, fuel: 1000000, thrust: 21e6, isp: 268, solid: true
      },
      stages: [
        {
          name: 'EXTERNAL TANK', dry: 27000, fuel: 775000, thrust: 7.2e6, isp: 450, eng: 'MAIN ENGINES ×3',
          labels: ['ME-1', 'ME-2', 'ME-3'], prop: 'LH2/LOX'
        },
        {
          name: 'ORBITER', dry: 100000, fuel: 11000, thrust: 53400, isp: 316, eng: 'OMS ENGINES ×2',
          labels: ['OMS-L', 'OMS-R'], prop: 'OMS'
        }
      ]
    },
    /* the Mars rocket: change its name here */
    XM90: {
      id: 'XM90', name: 'XM-90 RED PIONEER', short: 'XM-90', tower: 0, pusher: true, reuse: true, glim: 4,
      legs: 3, cda: 34, boost: null,
      stages: [
        {
          name: 'SUPER BOOSTER', dry: 240000, fuel: 2850000, thrust: 57e6, isp: 302, eng: 'HYPER-1 ×19',
          labels: ['RING A', 'RING B', 'RING C', 'CORE'], prop: 'CH4/LOX'
        },
        {
          name: 'STAGE 2', dry: 38000, fuel: 520000, thrust: 5.8e6, isp: 440, eng: 'HYPER-2 ×5',
          labels: ['E1', 'E2', 'E3', 'E4', 'E5'], prop: 'LH2/LOX'
        },
        {
          name: 'NUCLEAR STAGE', dry: 25000, fuel: 112000, thrust: 1.1e6, isp: 900,
          eng: 'NUCLEAR ENGINES ×3', labels: ['NTR-1', 'NTR-2', 'NTR-3'], prop: 'LH2'
        },
        {
          name: 'MARS SHIP', dry: 14000, fuel: 89000, thrust: 1.8e6, isp: 455, eng: 'SHIP ENGINES ×3',
          labels: ['S1', 'S2', 'S3'], prop: 'LH2/LOX'
        },
        {
          name: 'CREW CAPSULE', dry: 5700, fuel: 300, thrust: 0, isp: 290, eng: 'RCS THRUSTERS',
          labels: ['RCS'], prop: 'RCS'
        }
      ]
    },
    /* the satellite rocket: change its name here. cargo is the stage with the payload bay */
    SL47: {
      id: 'SL47', name: 'SL-47 STAR HAULER', short: 'SL-47', tower: 4000, glim: 4, cda: 24, cargo: 2, legs: -1,
      near: true, port: [-1, 0], lead: 0.4,
      boost: { name: 'SIDE BOOSTERS', dry: 40000, fuel: 360000, thrust: 8e6, isp: 290, solid: false },
      stages: [
        {
          name: 'STAGE 1', dry: 30000, fuel: 420000, thrust: 8e6, isp: 300, eng: 'HYPER-1 ×5',
          labels: ['E1', 'E2', 'E3', 'E4', 'E5'], prop: 'RP-1/LOX'
        },
        {
          name: 'STAGE 2', dry: 12000, fuel: 110000, thrust: 1.5e6, isp: 440, eng: 'HYPER-2 ×3',
          labels: ['E1', 'E2', 'E3'], prop: 'LH2/LOX'
        },
        {
          name: 'CARGO MODULE', dry: 8000, fuel: 8000, thrust: 60e3, isp: 316, eng: 'ORBIT ENGINES ×2',
          labels: ['OMS-L', 'OMS-R'], prop: 'OMS'
        },
        {
          name: 'CREW CAPSULE', dry: 5500, fuel: 300, thrust: 0, isp: 290, eng: 'RCS THRUSTERS',
          labels: ['RCS'], prop: 'RCS'
        }
      ]
    },
    /* the big steel rocket, with numbers close to SpaceX's Starship: change its name here */
    ST33: {
      id: 'ST33', name: 'ST-33 SILVER STAR', short: 'ST-33', tower: 0, glim: 3.5, cda: 70, legs: 1, near: true,
      cargo: 1, port: [-1, 0], lead: 0.4, flop: 450, boost: null, // flop: belly area, m²
      stages: [
        {
          name: 'GIANT BOOSTER', dry: 275000, fuel: 3400000, thrust: 74e6, isp: 335, eng: 'STAR ENGINES ×33',
          labels: ['OUTER 20', 'MIDDLE 10', 'INNER 3'], prop: 'CH4/LOX'
        },
        {
          name: 'STEEL SHIP', dry: 120000, fuel: 1200000, thrust: 14.7e6, isp: 365, eng: 'STAR ENGINES ×6',
          labels: ['E1', 'E2', 'E3', 'V1', 'V2', 'V3'], prop: 'CH4/LOX'
        }
      ]
    },
    /* the suborbital rocket: change its name here. hop is how high it goes, km */
    SH12: {
      id: 'SH12', name: 'SH-12 SKY HOPPER', short: 'SH-12', tower: 0, pusher: true, glim: 3, cda: 6, hop: 110,
      legs: -1, near: true, boost: null,
      stages: [
        {
          name: 'BOOSTER', dry: 14000, fuel: 22000, thrust: 6e5, isp: 390, eng: 'HOPPER ENGINE',
          labels: ['E1'], prop: 'LH2/LOX'
        },
        {
          name: 'CREW CAPSULE', dry: 3600, fuel: 100, thrust: 0, isp: 290, eng: 'RCS THRUSTERS',
          labels: ['RCS'], prop: 'RCS'
        }
      ]
    }
  };
  /* the space station: 400 km up like the real one, so once around the Earth takes 92 minutes */
  const STATION = { name: 'EZ SPACE STATION', alt: 400e3 };
  /* docking: most speed at contact (m/s) and most distance off centre (m) */
  const DOCK = { speed: 0.6, side: 2.5 };
  const SAT = 12000; // satellite mass, kg
  const SHIP_A = 250; // Mars ship belly drag area, m²
  const RETRO_F = 60e3; // retro thrusters, N
  const RETRO_ISP = 290;
  const CHUTE_MAXG = 2.8; // parachutes open gently
  const RCS_A = 3; // trim thrusters, m/s²
  /* switches on the power panel */
  const SYS = [
    ['avionics', 'AVIONICS'], ['fuel', 'FUEL PUMPS'], ['hyd', 'HYDRAULICS'], ['cool', 'COOLANT'],
    ['comms', 'COMMS'], ['o2', 'CABIN O₂'], ['shield', 'HEAT SHIELD'], ['lights', 'NAV LIGHTS']
  ];
  return {
    G0, BODY, PL, DAY, DM, WM, SOI, VEH, STATION, DOCK, SAT, SHIP_A, RETRO_F, RETRO_ISP, CHUTE_MAXG, RCS_A, SYS
  };
})();
if (typeof module !== 'undefined') module.exports = Ships;

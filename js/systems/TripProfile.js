/**
 * TripProfile - what a climb or descent between two debris fields costs her, flown with the real thruster
 * (DECISIONS §33 rows 6 and 10, FEATURE_FLAGS.FIELDS_BY_HEIGHT).
 *
 * PURE: numbers in, numbers out. TransferTrip plays the result; FieldRegistry and the "where next" list read days and gas.
 *
 * Model: a continuous push along (or against) her motion on a circular spiral, the standard low-thrust result:
 *
 *     da/dt = 2 * sqrt(a^3 / mu) * (dir * cos * T / m  -  d)        (a: semi-major axis, d: the drag slowing her)
 *     dm/dt = -T / (Isp * g0)                                       (Tsiolkovsky's differential)
 *
 * `dir` is +1 for a climb, -1 for a descent (nose against her motion: the drag helps). `cos` is the share of the push that
 * goes the way she wants (1 when she can turn to the burn attitude; less when a daughter out on her line keeps her where
 * she points: the engine still burns T, only cos x T pushes along the way). `d` comes from `atmosphericDrag` (Vallado's
 * published air, Cd 2.2; returns a DECELERATION in km/s2, not a force) with her drag area: nose-first, radiators at their
 * angle (capped at the burn band's edge, 146 deg: `tripDragAreaM2`), wings tracking the sun (MotherDragArea). Without an
 * area it takes the 146 deg reference.
 * Stepped by explicit midpoint (RK2) at TRIP.PROFILE_STEP_S game seconds; the last step is cut to land on the target.
 *
 * Checked in test-TripProfile.js against a separate integrator (the research doc's 17.17 days / 1.602 kg for 350 -> 500
 * km at 18 mN) and a step-by-step position-and-velocity simulation.
 *
 * Not here: the gas multiplier c (PlayerSatellite's consumptionMultiplier: thrust-bus power share, 1.18 = 1 / 0.85 at the
 * default 40 % share, times the paid Efficient Ion Drive upgrade, 0.8) is folded into the Isp the caller passes in
 * (FieldRegistry.planTo: isp / c), so the profile's kg is what the tank is billed.
 *
 * Owed: the thruster's 600 W and Earth's shadow (the profile assumes a steady push); air that turns with the Earth; node
 * drift between heights (J2).
 */
import { Constants } from '../core/Constants.js';
import { atmosphericDrag, atmosphericDragOn } from '../entities/OrbitalMechanics.js';
import { dayAirMultiplier, dayOf, kpOnDay } from './SunStorms.js';
import { motherDragAreaM2, referenceDragAreaM2, wingNormalAt } from '../entities/MotherDragArea.js';
import { DEG2RAD, clamp01, clamp } from '../core/MathUtil.js';

const SECONDS_PER_DAY = 86400;
/** `tripDragAreaM2` cache by radiator angle (radians, exact): a handful of angles are asked for again and again. */
const _areaByTheta = new Map();
/** The most samples a profile keeps (a long climb may take 70 000 steps). */
const MAX_SAMPLES = 1200;

/**
 * The real thrust of the loaded gas, N: the BHT-600's 39 mN on xenon times the gas's `thrustScale` (argon 0.46 = 18 mN).
 * @param {{thrustScale?: number}|null} fuel a FUELS entry
 * @returns {number}
 */
export function realThrustN(fuel) {
  const s = fuel && fuel.thrustScale > 0 ? fuel.thrustScale : 1;
  return Constants.TRIP.XENON_THRUST_N * s;
}

/**
 * The drag area a trip is flown with: nose-first, radiators at THEIR angle capped at the burn band's edge
 * (TRIP.BURN_POSE_MAX_DEG, 146 deg: above it she gets no push and waits for them), both wings out and tracking the sun
 * (mean over the wing's turn, as `referenceDragAreaM2` takes it). At 146 deg it IS the reference area; at another angle the
 * radiators show another area across her nose (measured: 7.41 m2 at 90 deg, 4.72 m2 at 30 deg, 5.79 m2 at 146 deg,
 * wings included).
 * @param {number} [thetaRad] her radiators' angle; missing or not a number = the burn band's edge
 * @returns {number} m2
 */
export function tripDragAreaM2(thetaRad) {
  const cap = Constants.TRIP.BURN_POSE_MAX_DEG * DEG2RAD;
  const th = Number.isFinite(thetaRad) ? clamp(thetaRad, 0, cap) : cap;
  const hit = _areaByTheta.get(th);
  if (hit !== undefined) return hit;
  const N = 180;                                       // midpoints of 1-degree bins over the wing's turn 0..180 deg
  const wings = [{ scale: 1, nx: 0, ny: 0, nz: 0 }, { scale: 1, nx: 0, ny: 0, nz: 0 }];
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const n = wingNormalAt((i + 0.5) * DEG2RAD);
    for (const w of wings) { w.nx = n.nx; w.ny = n.ny; w.nz = n.nz; }
    sum += motherDragAreaM2(0, 0, 1, th, wings);
  }
  const area = sum / N;
  if (_areaByTheta.size > 64) _areaByTheta.clear();
  _areaByTheta.set(th, area);
  return area;
}

/** A trip wait's bound in real seconds: `baseS`, or at most Constants.TRIP.SKIP_S with the dev `?skipTrip=1`. */
export function tripWaitCap(baseS) {
  const k = Constants.TRIP.SKIP_S;
  return k > 0 ? Math.min(baseS, k) : baseS;
}

/** Real seconds a trip of `days` plays in (row 10: "sped up to 1-2 minutes"): clamp(PLAY_BASE_S + PLAY_PER_DAY_S x days, PLAY_MIN_S, PLAY_MAX_S). */
export function playSeconds(days) {
  const T = Constants.TRIP;
  if (T.SKIP_S > 0) return T.SKIP_S;                // dev `?skipTrip=1` (days, gas and credits follow the share played)
  const d = Number.isFinite(days) && days > 0 ? days : 0;
  return clamp(T.PLAY_BASE_S + T.PLAY_PER_DAY_S * d, T.PLAY_MIN_S, T.PLAY_MAX_S);
}

/**
 * The days a trip takes on the ship's clock when its push waits `waitS` real seconds for her nose first. The trip counts a
 * wait as flown time (`TransferTrip._flownDays`: days x real seconds flown / seconds it plays in), so the wait adds
 * `days x waitS / playSeconds(days)`.
 * @param {number} days the profile's days @param {number} waitS real seconds the push waits for her nose (>= 0)
 * @returns {number} days
 */
export function daysWithTurnWait(days, waitS) {
  if (!(days > 0) || !(waitS > 0)) return days;
  const play = playSeconds(days);
  return play > 0 ? days * (1 + waitS / play) : days;
}

/**
 * @param {object} p
 * @param {number} p.fromKm        altitude she leaves (km above the surface)
 * @param {number} p.toKm          altitude she wants (km)
 * @param {number} p.massKg        her mass at departure (live)
 * @param {number} p.thrustN       the engine's thrust (N): `realThrustN(fuel)`
 * @param {number} p.ispS          the gas's Isp (s)
 * @param {number} [p.areaM2]      her drag area (m2); default `referenceDragAreaM2()` (radiators at 146 deg; FieldRegistry.planTo
 *                                 passes `tripDragAreaM2(her radiator angle)`)
 * @param {number} [p.cos=1]       the share of the push that goes the way she wants, 0..1 (the cos of her angle to it)
 * @param {boolean} [p.drag=true]  false = the air is off (the research doc's "drag off" case)
 * @param {number} [p.stepS]       game seconds per step (default `Constants.TRIP.PROFILE_STEP_S`)
 * @param {{startMs: number, seed: number}|null} [p.sky] the calendar (plan sky-1116): the departure date (ms, UTC) and the save's storm seed.
 *                                 With it every day of the trip has its own Sun level and storm (SunStorms.dayAirMultiplier); without it
 *                                 the air is the installed air model's (SunStorms for today in the game, the plain table in a test).
 * @returns {{ok: boolean, reason: (string|null), dir: number, fromKm: number, toKm: number, days: number, tEndS: number,
 *   m0: number, m1: number, gasKg: number, dvMps: number,
 *   samples: Array<{t: number, a: number, m: number}>,
 *   storm?: {days: Array<{dayIdx: number, kp: number}>, gasExtraKg: number, daysExtra: number, sinkExtraKm: number}}}
 *   `storm` (only when the trip crosses a storm day): the days, and what the storm cost against the same trip on quiet days
 *   (the Sun's level kept): extra gas, extra days, and extra sinking (km the air took off her, summed over the flight).
 *   `samples`: t game seconds from departure, a semi-major axis in km, m mass in kg (at most ~1200, first and last included).
 *   `ok` false: `reason` 'drag' (the air beats the push and she never gets there), 'push' (no push the way she wants),
 *   'days' (not arrived by TRIP.PROFILE_MAX_DAYS), 'input' (a number was not usable).
 */
export function tripProfile(p) {
  const C = Constants;
  const RE = C.EARTH_RADIUS_KM;
  const mu = C.MU_EARTH;
  const fromKm = Number(p && p.fromKm);
  const toKm = Number(p && p.toKm);
  const m0 = Number(p && p.massKg);
  const T = Number(p && p.thrustN);
  const isp = Number(p && p.ispS);
  const cosIn = p && p.cos !== undefined ? Number(p.cos) : 1;
  const area = p && p.areaM2 !== undefined ? Number(p.areaM2) : referenceDragAreaM2();
  const dragOn = !(p && p.drag === false);
  const stepS = p && p.stepS > 0 ? p.stepS : C.TRIP.PROFILE_STEP_S;
  const bad = (reason) => ({
    ok: false, reason, dir: 0, fromKm, toKm, days: 0, tEndS: 0, m0, m1: m0, gasKg: 0, dvMps: 0, samples: [],
  });
  if (![fromKm, toKm, m0, T, isp, cosIn, area].every(Number.isFinite) || !(m0 > 0) || !(T > 0) || !(isp > 0)
      || !(fromKm > 0) || !(toKm > 0)) return bad('input');

  const dir = toKm > fromKm ? 1 : (toKm < fromKm ? -1 : 0);
  if (dir === 0) {
    const s = [{ t: 0, a: RE + fromKm, m: m0 }];
    return { ok: true, reason: null, dir: 0, fromKm, toKm, days: 0, tEndS: 0, m0, m1: m0, gasKg: 0, dvMps: 0, samples: s };
  }
  const cos = clamp01(cosIn);
  if (!(cos > 1e-9)) return bad('push');

  const ve = isp * C.G0;                          // exhaust speed, m/s
  const mdot = T / ve;                            // kg/s: the engine burns T whatever way it points
  const push = dir * cos * T;                     // N along her motion (signed)
  const aTarget = RE + toKm;
  const tMax = C.TRIP.PROFILE_MAX_DAYS * SECONDS_PER_DAY;
  // The calendar (plan sky-1116): with `sky` the trip walks the days one by one, each with its own Sun level and storm; without it the air is
  // the installed air model's (today's multiplier in the game, 1 in a test or in training).
  const sky = p && p.sky && Number.isFinite(p.sky.startMs) ? p.sky : null;

  /** One flight from `fromKm`. `quiet`: the quiet-day twin (the Sun's level on every day, no storm). */
  const fly = (quiet) => {
    let lastD = 0;                                // the drag the last `rate` call used, km/s2
    const rate = (a, m, t) => {
      const v = Math.sqrt(mu / a);                // circular speed, km/s
      let d = 0;                                  // km/s2, positive slows her
      if (dragOn) {
        d = sky
          ? atmosphericDragOn(a - RE, v, area, m, dayAirMultiplier(sky.seed, dayOf(sky.startMs + t * 1000), a - RE, !quiet))
          : atmosphericDrag(a - RE, v, area, m);
      }
      lastD = d;
      return 2 * Math.sqrt(a * a * a / mu) * (push / m / 1000 - d);
    };

    let a = RE + fromKm;
    let m = m0;
    let t = 0;
    let sinkKm = 0;                               // the height the air took off her, summed over the flight
    let day = null;
    const stormDays = [];
    const ts = [0];
    const as = [a];
    const ms = [m];
    let ok = true;
    let reason = null;
    while (true) {
      if (sky && !quiet) {                        // the storm days the flight passes through
        const dn = dayOf(sky.startMs + t * 1000);
        if (dn !== day) { day = dn; const kp = kpOnDay(sky.seed, dn); if (kp >= 5) stormDays.push({ dayIdx: dn, kp }); }
      }
      const r0 = rate(a, m, t);
      if (!(dir * r0 > 0)) { ok = false; reason = dir > 0 ? 'drag' : 'push'; break; }
      const aMid = a + 0.5 * stepS * r0;
      const mMid = m - 0.5 * stepS * mdot;
      const rMid = rate(aMid, mMid, t + 0.5 * stepS);
      const sinkMid = 2 * Math.sqrt(aMid * aMid * aMid / mu) * lastD;   // km/s
      const a1 = a + stepS * rMid;
      const m1 = m - stepS * mdot;
      const done = dir > 0 ? a1 >= aTarget : a1 <= aTarget;
      if (done) {
        const frac = clamp01((aTarget - a) / (a1 - a));
        t += frac * stepS;
        m -= frac * stepS * mdot;
        sinkKm += sinkMid * frac * stepS;
        a = aTarget;
        ts.push(t); as.push(a); ms.push(m);
        break;
      }
      a = a1; m = m1; t += stepS;
      sinkKm += sinkMid * stepS;
      ts.push(t); as.push(a); ms.push(m);
      if (t >= tMax) { ok = false; reason = 'days'; break; }
    }
    return { ok, reason, ts, as, ms, t, m, sinkKm, stormDays };
  };

  const main = fly(false);
  const { ok, reason, ts, as, ms } = main;
  const t = main.t;
  const m = main.m;
  // A storm inside the trip: fly the quiet-day twin and keep the difference (what the storm cost: gas, days, and sinking in km).
  let storm = null;
  if (ok && main.stormDays.length > 0) {
    const q = fly(true);
    if (q.ok) storm = { days: main.stormDays, gasExtraKg: (m0 - m) - (m0 - q.m), daysExtra: (t - q.t) / SECONDS_PER_DAY, sinkExtraKm: main.sinkKm - q.sinkKm };
  }

  // At most MAX_SAMPLES, evenly by index, the last always kept.
  const n = ts.length;
  const samples = [];
  if (n <= MAX_SAMPLES) {
    for (let i = 0; i < n; i++) samples.push({ t: ts[i], a: as[i], m: ms[i] });
  } else {
    for (let k = 0; k < MAX_SAMPLES - 1; k++) {
      const i = Math.round(k * (n - 1) / (MAX_SAMPLES - 1));
      samples.push({ t: ts[i], a: as[i], m: ms[i] });
    }
    samples.push({ t: ts[n - 1], a: as[n - 1], m: ms[n - 1] });
  }
  const gasKg = m0 - m;
  return {
    ok, reason, dir, fromKm, toKm,
    days: t / SECONDS_PER_DAY, tEndS: t,
    m0, m1: m, gasKg, dvMps: ve * Math.log(m0 / m),
    samples,
    ...(storm ? { storm } : {}),
  };
}

/**
 * A plan whose numbers the caller already knows (plan route-1130 lane B: the rows a boss adds to the "where next" list price their
 * own legs; the trip then flies and bills exactly what the row showed). It has `FieldRegistry.planTo`'s shape, so `TransferTrip.begin(onArrive,
 * {field, plan})` takes it instead of asking `planTo`. The profile's height and mass run in a straight line over its days (two samples;
 * `profileAt` interpolates), `gasKg` and `days` are the given ones, `playS` is `playSeconds(days)`.
 * @param {object} p
 * @param {number} p.fromKm @param {number} p.toKm heights (km above the surface) she leaves and reaches
 * @param {number} p.days the leg's days on the ship's clock (> 0 unless the heights are equal)
 * @param {number} p.gasKg the gas the leg bills (kg, >= 0)
 * @param {number} p.massKg her mass at departure (kg)
 * @param {number} p.ispS the Isp the gas is billed with (s; the caller's, already divided by the gas multiplier)
 * @param {number} [p.gasAboardKg=0] the gas in the tank now (kg): `enough` = this >= gasKg
 * @param {number} [p.areaM2] her drag area (m2; default the reference area)
 * @returns {{field: null, fromKm: number, profile: object, ispS: number, areaM2: number, gasAboardKg: number, enough: boolean, playS: number}|null}
 *   null when a number is not usable
 */
export function readyPlan(p) {
  const fromKm = Number(p && p.fromKm);
  const toKm = Number(p && p.toKm);
  const days = Number(p && p.days);
  const gasKg = Number(p && p.gasKg);
  const m0 = Number(p && p.massKg);
  const ispS = Number(p && p.ispS);
  const gasAboardKg = p && p.gasAboardKg !== undefined ? Number(p.gasAboardKg) : 0;
  const areaM2 = p && p.areaM2 !== undefined ? Number(p.areaM2) : referenceDragAreaM2();
  if (![fromKm, toKm, days, gasKg, m0, ispS, gasAboardKg, areaM2].every(Number.isFinite)
      || !(fromKm > 0) || !(toKm > 0) || !(days >= 0) || !(gasKg >= 0) || !(m0 > gasKg) || !(ispS > 0)) return null;
  const RE = Constants.EARTH_RADIUS_KM;
  const tEndS = days * SECONDS_PER_DAY;
  const m1 = m0 - gasKg;
  // Equal heights (a leg along the same orbit) push prograde: dir 0 would read as "no push the way she goes" (TransferTrip._aimCos).
  // Heights within 1 km count as equal: her live height drifts a few metres from the orbit she flies along.
  const dir = toKm < fromKm - 1 ? -1 : 1;
  const samples = tEndS > 0
    ? [{ t: 0, a: RE + fromKm, m: m0 }, { t: tEndS, a: RE + toKm, m: m1 }]
    : [{ t: 0, a: RE + toKm, m: m0 }];
  const profile = {
    ok: true, reason: null, dir, fromKm, toKm, days, tEndS, m0, m1, gasKg,
    dvMps: ispS * Constants.G0 * Math.log(m0 / m1), samples,
  };
  return { field: null, fromKm, profile, ispS, areaM2, gasAboardKg, enough: gasAboardKg >= gasKg - 1e-9, playS: playSeconds(days) };
}

/**
 * Where the profile has her at `fraction` of its length in time (0..1): t, semi-major axis a (km), altitude (km), mass m.
 * Linear between samples; fractions outside 0..1 clamp. A profile with no samples answers its departure numbers.
 * @param {{samples: Array<{t: number, a: number, m: number}>, tEndS: number, fromKm: number, m0: number}} profile
 * @param {number} fraction
 * @returns {{t: number, a: number, altKm: number, m: number, fraction: number}}
 */
export function profileAt(profile, fraction) {
  const RE = Constants.EARTH_RADIUS_KM;
  const s = profile && profile.samples;
  const f = Number.isFinite(fraction) ? clamp01(fraction) : 0;
  if (!s || s.length === 0) {
    return { t: 0, a: RE + (profile ? profile.fromKm : 0), altKm: profile ? profile.fromKm : 0, m: profile ? profile.m0 : 0, fraction: f };
  }
  const t = f * profile.tEndS;
  let lo = 0;
  let hi = s.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (s[mid].t <= t) lo = mid; else hi = mid;
  }
  const A = s[lo];
  const B = s[hi];
  const w = B.t > A.t ? clamp01((t - A.t) / (B.t - A.t)) : 0;
  const a = A.a + w * (B.a - A.a);
  return { t, a, altKm: a - RE, m: A.m + w * (B.m - A.m), fraction: f };
}

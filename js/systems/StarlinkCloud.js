/**
 * StarlinkCloud.js - the model of the Starlink break-up cloud (plan route-1130-starlink, lane A, A1; DECISIONS §121 rows 1-2):
 * 35 pieces thrown out of one point at 550 km in her orbit plane, each kicked about 2.3 m/s per axis (Gaussian, like the
 * real Starlink 35956 break-up of Dec 2025), spreading along the orbit and closing into a ring after `ringDays`.
 *
 * Pure and Node-safe (no THREE, no events, no DOM). Time is the cloud's own clock in DAYS since the break-up (the boss turns ship days
 * into it, C1); lengths are metres, speeds m/s.
 *
 *   - Frame: Clohessy-Wiltshire relative motion about the reference circular orbit at 550 km through the break-up point: x radial
 *     out, y along the track, z across it. A piece with kick (vx, vy, vz) at t = 0 is at (full CW solution, `pieceState`):
 *       x = (vx/n) sin nt + (2 vy/n)(1 - cos nt)
 *       y = -(2 vx/n)(1 - cos nt) + (vy/n)(4 sin nt - 3 nt)          the secular drift is -3 vy t
 *       z = (vz/n) sin nt
 *     and the matching velocities. A piece with a different `vy` has a different period (a different height), so the cloud
 *     spreads along the orbit at 3 |dvy| and the pieces meet again as a ring after `ringDays` = 2 pi / (max dn - min dn), dn = -3 vy / a.
 *   - Her place is `{ride: idx}` (matched to a piece she went to: she is `GROUP.AHEAD_M` behind it, at its velocity) or
 *     `{ride: null, yM}` (on the reference orbit at along-track place yM, no velocity).
 *   - A leg (`legTo`, C5) is the same price formula the probe tmp/r11cloud/cloud5.mjs used, with her live mass, thrust and Isp:
 *     match the piece's drift speed (dvt) and, when its cross-track swing is over `COVER_M`, its cross-track speed (dvz), then
 *     close the along-track gap with a push and a brake (`F tp`, tp = sqrt(gap / (0.75 F))), where the gap is measured on the
 *     true CW positions at the arrival time (fixed point, damped). Gas is `m (1 - exp(-dv / ve))`.
 *   - A group (`groupOf`, C4) is the target plus every uncaught piece within `GROUP.RADIUS_M` of it AND within `GROUP.DV_MPS` of its
 *     velocity in all three axes at arrival, on the true CW state.
 *
 * Pinned by test-StarlinkCloud; used by StarlinkCascadeBoss (the game) and scripts/starlink-cloud-report.mjs (the numbers).
 *
 * @module systems/StarlinkCloud
 */
import { Constants } from '../core/Constants.js';

const CFG = Constants.STARLINK_BOSS;
const DAY_S = 86400;
const TWO_PI = 2 * Math.PI;
const G0 = 9.80665;
const MU_M3 = Constants.MU_EARTH * 1e9;
/** The reference orbit's radius (m) and mean motion (rad/s). */
export const A_M = (Constants.EARTH_RADIUS_KM + CFG.ORBIT.altKm) * 1000;
export const N_RAD_S = Math.sqrt(MU_M3 / (A_M * A_M * A_M));
export const PIECE_COUNT = CFG.FRAG_COUNT;

/** Mulberry32, the stream tmp/r11cloud/cloud5.mjs used (so seeds 1-20 give the same clouds). */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(TWO_PI * r());

/**
 * The cloud of one seed: the kick of every piece and the day it closes into a ring.
 * @param {number} seed
 * @param {{sigma?: number, count?: number}} [opts] `sigma` the kick per axis (m/s), default `STARLINK_BOSS.KICK_MPS`
 * @returns {{seed: number, sigma: number, count: number, vx: number[], vy: number[], vz: number[], ringDays: number}}
 */
export function makeCloud(seed, { sigma = CFG.KICK_MPS, count = PIECE_COUNT } = {}) {
  const r = rng(seed);
  const vx = []; const vy = []; const vz = [];
  for (let k = 0; k < count; k++) {
    vy.push(sigma * gauss(r));   // along the track: sets the period, so the drift
    vx.push(sigma * gauss(r));   // radial
    vz.push(sigma * gauss(r));   // across the track
  }
  const cloud = { seed, sigma, count, vx, vy, vz, ringDays: 0 };
  cloud.ringDays = ringDay(cloud);
  return cloud;
}

/** Days until the cloud closes into a ring: 2 pi / (max dn - min dn), dn = -3 vy / a (the fastest and slowest drifters meet). */
export function ringDay(cloud) {
  const dn = cloud.vy.map((v) => -3 * v / A_M);
  return TWO_PI / (Math.max(...dn) - Math.min(...dn)) / DAY_S;
}

/** Piece `i` at cloud day `tDay`: `{x, y, z, vx, vy, vz}` (m, m/s) about the reference orbit; all pieces start at the break-up point. */
export function pieceState(cloud, i, tDay) {
  const n = N_RAD_S;
  const t = tDay * DAY_S;
  const nt = n * t;
  const s = Math.sin(nt);
  const c = Math.cos(nt);
  const vx = cloud.vx[i]; const vy = cloud.vy[i]; const vz = cloud.vz[i];
  return {
    x: (vx / n) * s + (2 * vy / n) * (1 - c),
    y: -(2 * vx / n) * (1 - c) + (vy / n) * (4 * s - 3 * nt),
    z: (vz / n) * s,
    vx: vx * c + 2 * vy * s,
    vy: -2 * vx * s + vy * (4 * c - 3),
    vz: vz * c,
  };
}

/** Her state `{x, y, z, vx, vy, vz}` at cloud day `tDay`: riding a piece (a little behind it) or on the reference orbit. */
export function herState(cloud, her, tDay) {
  if (her && her.ride != null) {
    const p = pieceState(cloud, her.ride, tDay);
    return { ...p, y: p.y - CFG.GROUP.AHEAD_M };
  }
  return { x: 0, y: her && Number.isFinite(her.yM) ? her.yM : 0, z: 0, vx: 0, vy: 0, vz: 0 };
}

/** The drift kick (`vy`, m/s) and cross-track kick she carries: her ridden piece's, or 0 on the reference orbit. */
function herKicks(cloud, her) {
  return her && her.ride != null ? { vt: cloud.vy[her.ride], vz: cloud.vz[her.ride] } : { vt: 0, vz: 0 };
}

const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * C4. The group a leg to `target` arrives at, at cloud day `tDay`: the target first, then every other uncaught piece within
 * `GROUP.RADIUS_M` of it and within `GROUP.DV_MPS` of its velocity in x, y and z, nearest first.
 * @param {object} cloud
 * @param {number} tDay
 * @param {number} target
 * @param {Set<number>|number[]} [caught] indices already caught
 * @returns {number[]}
 */
export function groupOf(cloud, tDay, target, caught = []) {
  const gone = caught instanceof Set ? caught : new Set(caught);
  const T = pieceState(cloud, target, tDay);
  const near = [];
  for (let i = 0; i < cloud.count; i++) {
    if (i === target || gone.has(i)) continue;
    const P = pieceState(cloud, i, tDay);
    const d = dist3(P, T);
    if (d > CFG.GROUP.RADIUS_M) continue;
    if (Math.abs(P.vx - T.vx) > CFG.GROUP.DV_MPS || Math.abs(P.vy - T.vy) > CFG.GROUP.DV_MPS || Math.abs(P.vz - T.vz) > CFG.GROUP.DV_MPS) continue;
    near.push({ i, d });
  }
  near.sort((a, b) => a.d - b.d);
  return [target, ...near.map((e) => e.i)];
}

/** Every uncaught piece's group at `tDay` (an array of index arrays, target first; a piece can sit in several). For the report and tests. */
export function groups(cloud, tDay, caught = []) {
  const gone = caught instanceof Set ? caught : new Set(caught);
  const out = [];
  for (let i = 0; i < cloud.count; i++) if (!gone.has(i)) out.push(groupOf(cloud, tDay, i, gone));
  return out;
}

/**
 * Where the members of a group are laid round her on arrival: the target `GROUP.AHEAD_M` ahead and at rest, the rest at their
 * true place and speed relative to it. `{idx, drM, dyM, dzM, dvxMps, dvyMps, dvzMps}` in her frame (x radial out, y along track, z cross track).
 */
export function layout(cloud, tDay, members) {
  const T = pieceState(cloud, members[0], tDay);
  return members.map((idx, k) => {
    if (k === 0) return { idx, drM: 0, dyM: CFG.GROUP.AHEAD_M, dzM: 0, dvxMps: 0, dvyMps: 0, dvzMps: 0 };
    const P = pieceState(cloud, idx, tDay);
    return { idx, drM: P.x - T.x, dyM: P.y - T.y + CFG.GROUP.AHEAD_M, dzM: P.z - T.z, dvxMps: P.vx - T.vx, dvyMps: P.vy - T.vy, dvzMps: P.vz - T.vz };
  });
}

/**
 * C5. What the leg from `her` to piece `j` costs and where it ends.
 * @param {object} cloud
 * @param {{ride: (number|null), yM?: number}} her
 * @param {number} j the target piece
 * @param {{tDay: number, massKg: number, thrustN: number, ispS: number, caught?: Set<number>|number[]}} o `tDay`: the cloud day she leaves
 * @returns {{targetIdx: number, days: number, gasKg: number, dvMps: number, arriveDay: number, aheadM: number,
 *   groupIdx: number[], offsets: object[]}} `days`/`gasKg` the leg alone (the climb to 550 km is the boss's); `aheadM` how far along the track the
 *   piece is from her now (positive: ahead); `arriveDay` is on the cloud clock
 */
export function legTo(cloud, her, j, { tDay, massKg, thrustN, ispS, caught = [] }) {
  const F = thrustN / massKg;                 // acceleration, m/s^2
  const VE = ispS * G0;
  const { vt: hvt, vz: hvz } = herKicks(cloud, her);
  const dvt = Math.abs(cloud.vy[j] - hvt);
  const dvz = Math.abs(cloud.vz[j]) / N_RAD_S > CFG.COVER_M ? Math.abs(cloud.vz[j] - hvz) : 0;
  const tm = (dvt + dvz) / F;
  const gapAt = (dtS) => {
    const tt = tDay + dtS / DAY_S;
    return Math.abs(pieceState(cloud, j, tt).y - herState(cloud, her, tt).y);
  };
  let dt = tm;
  for (let k = 0; k < 40; k++) dt = 0.5 * dt + 0.5 * (tm + Math.sqrt(gapAt(dt) / (0.75 * F)));
  const tp = Math.sqrt(gapAt(dt) / (0.75 * F));
  dt = tm + tp;
  const dv = dvt + dvz + F * tp;
  const arriveDay = tDay + dt / DAY_S;
  const groupIdx = groupOf(cloud, arriveDay, j, caught);
  return {
    targetIdx: j,
    days: dt / DAY_S,
    gasKg: massKg * (1 - Math.exp(-dv / VE)),
    dvMps: dv,
    arriveDay,
    aheadM: pieceState(cloud, j, tDay).y - herState(cloud, her, tDay).y,
    groupIdx,
    offsets: layout(cloud, arriveDay, groupIdx),
  };
}

/** The soonest-arrival leg to every uncaught piece, soonest first. */
export function legsFrom(cloud, her, o) {
  const gone = o.caught instanceof Set ? o.caught : new Set(o.caught || []);
  const legs = [];
  for (let j = 0; j < cloud.count; j++) if (!gone.has(j)) legs.push(legTo(cloud, her, j, { ...o, caught: gone }));
  legs.sort((a, b) => a.arriveDay - b.arriveDay);
  return legs;
}

/** The cloud as a saved object (the seed is the cloud: the kicks come back from it). */
export function serializeCloud(cloud) {
  return { seed: cloud.seed, sigma: cloud.sigma, count: cloud.count };
}

/** @returns {object|null} the cloud of a saved `{seed, sigma, count}`, or null when it is not one */
export function restoreCloud(data) {
  if (!data || !Number.isFinite(data.seed)) return null;
  return makeCloud(data.seed, {
    sigma: Number.isFinite(data.sigma) && data.sigma > 0 ? data.sigma : undefined,
    count: Number.isInteger(data.count) && data.count > 0 ? data.count : undefined,
  });
}

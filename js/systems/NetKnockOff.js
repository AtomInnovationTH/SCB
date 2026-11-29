/**
 * NetKnockOff.js — a net never breaks a piece; a corner weight may knock a loose part off it (DECISIONS §117 rows 1-2, owner
 * 2026-11-28/29). PURE + Node-safe: callers pass the year and the training flag.
 *
 * The part is a solar panel or an antenna (a wireframe zone with that name, `DebrisWireframe.getWireframeData`). It comes off
 * more often on an old piece and with a hard corner-weight hit; the catch itself is decided by the cling roll as before, and
 * the part becomes a new piece to catch (`DebrisField.knockOffPart`).
 *
 *   chance = P_MAX × wear × min(1, cornerHitJ / E_REF_J)
 *
 * The corner weights carry the net's energy (research/2026-11-reality-catching.md "How net catches go wrong"): every net flies
 * at 10 m/s, so the hit is the weights' whirl, hardest from the 3 m and 6 m nets and on a short throw (the spin bleeds in
 * flight). Wear is the launch year over `AGE_FULL_YEARS` when the piece has one, else its brittleness stands in for it.
 * Constants: `Constants.NET_KNOCK_OFF` (the coordinator's estimates, Reality 18).
 *
 * @module systems/NetKnockOff
 */

import { Constants } from '../core/Constants.js';
import { clamp01 } from '../core/MathUtil.js';
import { getWireframeData } from '../ui/DebrisWireframe.js';

/** The zones that count as loose: a solar panel or an antenna. */
const LOOSE_ZONE_RE = /solar panel|antenna/i;

/**
 * Kinetic energy of one rim (corner) weight at contact: half its mass × (rim whirl speed² + launch speed²).
 * @param {{RIM_WEIGHT_MASS:number, SPIN_HZ:number, DIAMETER:number, LAUNCH_SPEED:number}} netClass a Constants.CAPTURE_NET class
 * @param {number} spinFraction share of the full spin left at contact, 0..1
 * @returns {number} joules
 */
export function cornerHitJ(netClass, spinFraction) {
  if (!netClass) return 0;
  const f = clamp01(Number.isFinite(spinFraction) ? spinFraction : 0);
  const rim = 2 * Math.PI * netClass.SPIN_HZ * f * (netClass.DIAMETER / 2);
  return 0.5 * netClass.RIM_WEIGHT_MASS * (rim * rim + netClass.LAUNCH_SPEED * netClass.LAUNCH_SPEED);
}

/**
 * How worn the piece is, 0..1: the launch year over AGE_FULL_YEARS when known, else its brittleness (missing = 0.5).
 * @param {object|null} target debris (owner.launchYear or launch_year, brittleness)
 * @param {number} yearNow the game year
 * @returns {number} 0..1
 */
export function pieceWear(target, yearNow) {
  const K = Constants.NET_KNOCK_OFF;
  const year = target && ((target.owner && target.owner.launchYear) ?? target.launch_year);
  if (Number.isFinite(year) && Number.isFinite(yearNow)) {
    return clamp01((yearNow - year) / K.AGE_FULL_YEARS);
  }
  return clamp01(target && Number.isFinite(target.brittleness) ? target.brittleness : 0.5);
}

/**
 * The loose parts a piece still has: its solar-panel and antenna zones not yet lost. Never on a bag, a piece cut from a
 * bigger one, or a piece with no mass. A plural zone ("Solar Panels") gives one panel, half of its mass. Zone mass is a
 * share of the piece's WHOLE mass (`_wholeMassKg`, set at its first loss), not of what is left.
 * @param {object|null} target debris
 * @returns {Array<{name:string, massKg:number}>}
 */
export function loosePartsOf(target) {
  if (!target || target.isBag === true || target.cutParentId != null) return [];
  const whole = target._wholeMassKg ?? target.mass;
  if (!(Number.isFinite(whole) && whole > 0)) return [];
  const lost = Array.isArray(target._lostParts) ? target._lostParts : [];
  const zones = getWireframeData(target.type, target.id).zones || [];
  const out = [];
  for (const z of zones) {
    if (!LOOSE_ZONE_RE.test(z.name) || lost.includes(z.name)) continue;
    const plural = /solar panels/i.test(z.name);
    out.push({ name: z.name, massKg: whole * (z.massPercent / 100) * (plural ? 0.5 : 1) });
  }
  return out;
}

/**
 * 'solar panel' or 'antenna' for a zone name (what the radio line says).
 * @param {string} zoneName
 * @returns {'solar panel'|'antenna'}
 */
export function partKindOf(zoneName) {
  return /antenna/i.test(zoneName) ? 'antenna' : 'solar panel';
}

/**
 * Chance that a net's corner weight knocks a loose part off this piece. 0 in training 1-3 and when there is no loose part.
 * @param {object} p
 * @param {object|null} p.target debris
 * @param {object} p.netClass a Constants.CAPTURE_NET class
 * @param {number} p.spinFraction spin left at contact, 0..1
 * @param {number} p.yearNow the game year
 * @param {boolean} [p.training=false] training 1-3: nothing comes off (a new piece mid-lesson could strand the lesson)
 * @returns {number} 0..1
 */
export function knockOffChance({ target, netClass, spinFraction, yearNow, training = false } = {}) {
  if (training || loosePartsOf(target).length === 0) return 0;
  const K = Constants.NET_KNOCK_OFF;
  return clamp01(K.P_MAX * pieceWear(target, yearNow) * Math.min(1, cornerHitJ(netClass, spinFraction) / K.E_REF_J));
}

export default { cornerHitJ, pieceWear, loosePartsOf, partKindOf, knockOffChance };

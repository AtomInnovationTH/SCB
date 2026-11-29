/**
 * NetLineupOdds.js — the mother's Large Net catch chance, "line up and scan" (owner pick 2026-11-07). PURE + Node-safe.
 *
 * The ONE function the roll (CaptureNet `_resolveCatch`, from a snapshot taken at release) and the screen (TargetPanel via
 * ToolOdds) both read, so the % on the panel is the % rolled (Ruling 0, honest numbers).
 *
 *   p_catch = A0(range) × Q(lineup) × Hs(roughness, profiled) × fT(tumble, winch)
 *
 *   A0  aim: 1 inside AIM_CLOSE_M; beyond it, (spin × distance factor at range / the same at AIM_CLOSE_M)², clamped to 0..1.
 *       Spin is the net's own decay in flight (ToolOdds.estimateSpinFractionAtContact), distance factor is §3.3's.
 *   Q   line-up: Q_MIN + (1 − Q_MIN) × u, u in 0..1 (1 = fully lined up; wave 1 has no meter, every throw is u = 1).
 *   Hs  hold: 1 when the piece was scanned up close (net-profiled: the neck closes at the right moment); else it loses
 *       HOLD_MISS / roughness (roughness floored like §3.3), so a smooth piece slips out more.
 *   fT  tumble: 1 up to the limit (10 °/s, 15 °/s with the closing winch), then down TUMBLE_SLOPE per °/s to TUMBLE_FLOOR.
 *
 * No pBase and no sure-shot floor: a close, still, scanned piece is 100 % by construction. Daughter nets keep §3.3.
 * Constants: `Constants.NET_LINEUP`. A net never breaks a piece (DECISIONS §117), so the shown % is this catch chance alone;
 * the separate chance that a corner weight knocks a loose part off is `NetKnockOff.knockOffChance` (`snapshot.knockOff`).
 * Import cycle (CaptureNet → NetLineupOdds → ToolOdds → CaptureNet): imports are used
 * only inside function bodies.
 *
 * @module systems/NetLineupOdds
 */

import { Constants } from '../core/Constants.js';
import { RAD2DEG, clamp, clamp01 } from '../core/MathUtil.js';
import { estimateSpinFractionAtContact } from './ToolOdds.js';
import { knockOffChance } from './NetKnockOff.js';
import { gameDateMs } from './GameDate.js';
import { isTrainingNow } from './TrainingHintGate.js';

/** §3.3's distance factor (same expression as CaptureNet.computeDistanceModifier; inlined, no CaptureNet import needed). */
function distanceFactor(rangeM) {
  return clamp(1.1 - 0.003 * rangeM, 0.85, 1.1);
}

/**
 * Aim part A0 of the model.
 * @param {number} rangeM range to the target at release (m)
 * @returns {number} 0..1
 */
export function computeAimPart(rangeM) {
  const L = Constants.NET_LINEUP;
  const r = Math.max(0, Number.isFinite(rangeM) ? rangeM : 0);
  if (r <= L.AIM_CLOSE_M) return 1;
  const net = Constants.CAPTURE_NET.LARGE;
  const at = (x) => estimateSpinFractionAtContact(x, net) * distanceFactor(x);
  const ref = at(L.AIM_CLOSE_M);
  if (!(ref > 0)) return 0;
  const ratio = clamp01(at(r) / ref);
  return ratio * ratio;
}

/**
 * Hold part Hs of the model.
 * @param {number} roughness surface roughness (0.4 smooth .. 1.0 rough); missing counts as 1.0
 * @param {boolean} profiled the piece got a close look from an S scan (netProfiled; reach: SensorSystem.closeLookReachM)
 * @returns {number} 0..1
 */
export function computeHoldPart(roughness, profiled) {
  if (profiled) return 1;
  const L = Constants.NET_LINEUP;
  const rough = (typeof roughness === 'number' && Number.isFinite(roughness)) ? roughness : 1.0;
  const floor = Constants.CAPTURE_NET.ROUGHNESS_FLOOR ?? 0;
  return 1 - L.HOLD_MISS / Math.max(floor, rough);
}

/**
 * Tumble part fT of the model.
 * @param {number|null|undefined} tumbleRadS the piece's tumble rate in rad/s (ToolOdds/DebrisField unit); null = untracked
 * @param {boolean} winch the closing winch is fitted (wave 2; wave 1 always false)
 * @returns {number} TUMBLE_FLOOR..1
 */
export function computeTumblePart(tumbleRadS, winch) {
  if (typeof tumbleRadS !== 'number' || !Number.isFinite(tumbleRadS)) return 1;
  const L = Constants.NET_LINEUP;
  const limit = winch ? L.WINCH_TUMBLE_LIMIT_DEG : L.TUMBLE_LIMIT_DEG;
  const omegaDeg = Math.abs(tumbleRadS) * RAD2DEG;
  if (omegaDeg <= limit) return 1;
  return Math.max(L.TUMBLE_FLOOR, 1 - L.TUMBLE_SLOPE * (omegaDeg - limit));
}

/**
 * The mother Large Net's catch chance (cling roll).
 * @param {object} p
 * @param {number} p.rangeM range to the target at release (m)
 * @param {number|null} [p.tumbleRadS] target tumble rate (rad/s)
 * @param {number} [p.roughness=1] surface roughness
 * @param {boolean} [p.profiled=false] net-profiled by a close scan
 * @param {number} [p.lineup=1] line-up u in 0..1 (1 = lined up; 0 = quick shot)
 * @param {boolean} [p.winch=false] closing winch fitted
 * @returns {number} p_catch in 0..1
 */
export function computeLineupCatch({ rangeM, tumbleRadS = null, roughness = 1.0, profiled = false, lineup = 1, winch = false } = {}) {
  const L = Constants.NET_LINEUP;
  const u = clamp01(typeof lineup === 'number' && Number.isFinite(lineup) ? lineup : 1);
  const q = L.Q_MIN + (1 - L.Q_MIN) * u;
  return clamp01(computeAimPart(rangeM) * q * computeHoldPart(roughness, profiled) * computeTumblePart(tumbleRadS, winch));
}

/**
 * The % the player sees and the roll delivers: the catch chance alone. A net never breaks a piece (DECISIONS §117), so
 * nothing is taken off it for a break-up chance.
 * @param {object} catchInputs computeLineupCatch inputs
 * @returns {number} 0..1
 */
export function computeLineupShown(catchInputs = {}) {
  return computeLineupCatch(catchInputs);
}

/**
 * Where `buildLineupSnapshot` asks whether the closing winch is fitted when the caller does not say (net-odds-1107 D13). main.js
 * registers `() => player.hasNetWinch()` once at boot, so the release, the panel and the ring all see the same answer without
 * passing it. Unset (tests, headless) means no winch.
 * @type {(() => boolean)|null}
 */
let _winchSource = null;

/**
 * Register (or clear, with null) the closing-winch provider.
 * @param {(() => boolean)|null} fn
 */
export function setNetWinchSource(fn) {
  _winchSource = (typeof fn === 'function') ? fn : null;
}

/** @returns {boolean} the provider's answer; false when none is set or it throws */
function winchFromSource() {
  if (!_winchSource) return false;
  try { return !!_winchSource(); } catch (_e) { return false; }
}

/**
 * The inputs and results of the model for one piece at one moment: read by the panel with the live range, and stored on a
 * mother Large Net at release, which then rolls exactly these numbers (so the last panel frame shows the rolled %).
 * Reads the piece the way the roll does: tumble only while LASER_DESPIN is on, roughness `|| 1.0`, brittleness `?? 0.5`.
 * @param {object|null} target debris (surfaceRoughness, tumbleRate rad/s, netProfiled, and for the knock-off chance its
 *   zones, launch year and brittleness)
 * @param {number} rangeM range to the target (m)
 * @param {{lineup?: number, winch?: boolean}} [opt] lineup defaults to 1 (lined up); winch defaults to the registered provider
 *   (`setNetWinchSource`), false when none
 * @returns {{rangeM:number, tumbleRadS:number|null, roughness:number, profiled:boolean, lineup:number, winch:boolean,
 *   knockOff:number, pCatch:number, pShown:number}} `knockOff` is the chance a loose part comes off (it never changes the
 *   catch); `pShown` is `pCatch`
 */
export function buildLineupSnapshot(target, rangeM, opt = {}) {
  const net = Constants.CAPTURE_NET.LARGE;
  const tumbleOn = !Constants.isFeatureEnabled || Constants.isFeatureEnabled('LASER_DESPIN');
  const tumbleRadS = (tumbleOn && target && typeof target.tumbleRate === 'number') ? target.tumbleRate : null;
  const roughness = (target && target.surfaceRoughness) || 1.0;
  const profiled = !!(target && target.netProfiled);
  const lineup = (typeof opt.lineup === 'number') ? opt.lineup : 1;
  const winch = (typeof opt.winch === 'boolean') ? opt.winch : winchFromSource();
  const knockOff = knockOffChance({
    target, netClass: net, spinFraction: estimateSpinFractionAtContact(rangeM, net),
    yearNow: new Date(gameDateMs()).getUTCFullYear(), training: isTrainingNow(),
  });
  const pCatch = computeLineupCatch({ rangeM, tumbleRadS, roughness, profiled, lineup, winch });
  return { rangeM, tumbleRadS, roughness, profiled, lineup, winch, knockOff, pCatch, pShown: pCatch };
}

export default { computeLineupCatch, computeLineupShown, computeAimPart, computeHoldPart, computeTumblePart, buildLineupSnapshot, setNetWinchSource };

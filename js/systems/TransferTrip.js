/**
 * TransferTrip - the burn to the next debris field (owner 2026-10-19, DECISIONS §29 rows 1 and 4:
 * "they need to be melted down in the furnace during the long ion burn/transition to next debris field").
 *
 * A mission ends, the daughters come home, the ship turns to the way it is going and burns with the world clock at
 * 100x, the four radiator-tip furnaces melt the catches parked on them, and the next field appears when the burn ends.
 *
 * Owns (GameFlowManager creates it, feeds it `update(dt)` and clears it on a reset):
 *   - the state machine  idle -> wait (daughters first) -> burn -> idle, and the one callback that runs when the burn
 *     ends (`start()` of the mission, i.e. scoringSystem.checkMissionTransition() -> MISSION_START);
 *   - the end rule (no tip catch melting and nothing waiting can move to a tip, after TRIP.MIN_REAL_S, or at TRIP.MAX_REAL_S);
 *   - the gas bill (TRIP.DV_MPS, once per trip, through the ship's own Δv -> gas conversion), the plume, the words;
 *   - the module-level answers other systems ask: `tripMelting()` (TipCargo's cook gate), `tripRefuses(kind)` (the launch /
 *     net / lasso / autopilot guards), `isTripBurning()` and `tripWarpArgs()` (main.js: the world-clock target).
 *
 * Imports only core modules, TimeAuthority and the pure TripProfile, so the entities that ask it things (ArmManager,
 * CaptureNet, TipCargo) form no import cycle with it. Every other collaborator is injected (`setDeps`).
 *
 * FIELDS BY HEIGHT (FEATURE_FLAGS.FIELDS_BY_HEIGHT): `begin(onArrive, { field })` with the flag on and the `fields` dep set
 * flies her to another debris field. The burn then PLAYS TripProfile's climb or descent for her real thruster: P real
 * seconds (clamp(60 + 1.5 x days, 60, 120)), each frame her orbit's semi-major axis is set from the profile at the fraction
 * played (eccentricity eased to 0, tilt and node held at their departure values, the anomaly runs on), the strip reads
 * "Climbing to 425 km · day d of D", and the burn ends when the profile has played (a carry still running extends it).
 * A descent holds her nose against her motion.
 *
 * The push follows where her nose really points, ALL the way (Ruling 0): the profile is computed once, at burn start, for the
 * push she was planned with (`_planCos`: 1 when she can turn, her measured angle when a daughter out keeps her where she
 * points). Each frame the fraction played advances by (her cosine to the way she goes now / the planned one) x dt / P: a nose
 * 60 deg off plays at half pace, one at 90 deg or more plays nothing (no push, no gas, the strip says so) until it comes back -
 * for ever once she has pushed; a trip that has not pushed once waits TURN_WAIT_MAX_S and then stays, as at burn start. The gas
 * is billed by the time the engine really pushed, at the profile's steady flow (its kg / P per real second), and the ship's
 * clock gets the whole burn's real time x days / P (a pause counts: her orbit moves while she waits), so a slow push costs more
 * gas and more days. The flat 20 m/s trip that does not move her is untouched (flag off, or no field given).
 *
 * Power (Ruling 0): at an empty battery she cannot hold her nose, the autopilot's trip hold lets go of its turn, and a descent
 * pauses with the strip saying "no power to turn". The hold asks for the turn again once the battery holds TRIP.TURN_POWER_WH.
 * That wait has NO time limit (the bound above is for a turn that is not waiting for power).
 *
 * The resupply satellite (`Constants.RESUPPLY`): a trip to it is a field trip to a place at 500 km (`begin(onArrive, {field:
 * satellite})`); only its words differ (`isSatelliteTarget`). `_end` hands the registry the satellite's id: it berths her there.
 *
 * A CALLED satellite (DECISIONS §33 row 7 "Stuck: call it to you for 1,000 credits"): phase `call`, `beginCall(onArrive, {sat, days})`.
 * No burn, no gas, no clock warp: she holds where she is while the satellite comes to her over `playSeconds(days)` real seconds
 * (60-120 s, as a trip). The strip reads "Resupply satellite on its way · day d of N", `RESUPPLY_BERTH {phase: 'coming', satId,
 * altKm, playS}` goes out once, and at the end the registry berths her where she is (`fields.arrive(id, {here: true})`), `lastLeg`
 * carries the N days and `onArrive` runs (GameFlowManager: the berth proper). `isActive()` is true meanwhile, so every credit guard
 * that holds while a trip is on holds here too.
 *
 * Where next: with the flag on and floor 4 there to ask on, a mission boundary does not pick the field for her. The trip waits in
 * phase `choose` (before `wait`): `isActive()` is true (a catch landing meanwhile starts no mission, the stop stays open, a boundary
 * reached is deferred), `update()` does nothing, nothing burns, saves are written. GameFlowManager keeps what happens after the pick in
 * the payload it hands `choose()`; `Events.WHERE_NEXT` says when the list opens and closes (js/ui/WhereNextList.js). `abort()` drops a
 * pending choice, so game over, a win, the menu and a new run leave nothing behind.
 *
 * ION START-UP (owner 2026-10-25, DECISIONS §37 row 7: "seeing them flicker to life and ramp up to full power [is] a great visual reward"):
 * the burn begins with a lighting stage of Constants.ION_STARTUP (about 4 s real); `isBurning()` is true from its first frame. The four
 * tail boxes light in two opposite pairs (top+bottom, then right+left, so the push stays balanced), each sputtering then swelling to full
 * (`ionStartupLevels`, set straight on the ship's glow). The push follows what is lit: the profile's pace and the flat trip's gas bill are
 * multiplied by the lit share (the integral of the levels, so any frame length gives the same answer), so the trip arrives about the
 * lighting loss later and bills the same. The world clock stays at the base rate until all four burn (`tripWarpArgs`), when the trip
 * line, the strip's trip text and the hum's cruise level come; the camera's close view holds `CAM_HOLD_S` longer, then hands back
 * (`Events.ION_STARTUP_BEGIN / HUM / LIT / END`; CameraSystem and AudioSystem listen).
 *
 * Time: `update(dt)` takes REAL seconds; GameFlowManager hands it 0 while the world is held (the workbench drawer), so the
 * trip timer, the gas bill and the melt (TipCargo.update gets the same 0) pause together. The 100x world clock speeds none
 * of them: melting is `dt x BASE_SCALE x sun`, real dt.
 */
import { Constants } from '../core/Constants.js';
import { eventBus as defaultBus } from '../core/EventBus.js';
import { Events } from '../core/Events.js';
import { TimeAuthority } from './TimeAuthority.js';
import { profileAt, playSeconds, tripWaitCap } from './TripProfile.js';
import { degToRad, radToDeg, clamp01, smoothstep01 } from '../core/MathUtil.js';

/** The plain words (DECISIONS §29; plain language, no phase names). */
export const TRIP_LINES = Object.freeze({
  REFUSED: 'Burning to the next field.',
  ARRIVED: 'Arrived at the next field.',
  ARRIVED_LAST_GAS: 'Arrived on the last of the gas.',
});

/** The plain words of a trip to a named field (heights in km, as the strip says them). */
export function fieldStartLine(dir, toKm, n) {
  const go = `${dir < 0 ? 'Descending' : 'Climbing'} to the ${Math.round(toKm)} km field.`;
  if (!(n > 0)) return go;
  return `${go} The furnaces melt ${n} ${n === 1 ? 'catch' : 'catches'}.`;
}
export function fieldArrivedLine(toKm) { return `Arrived at the ${Math.round(toKm)} km field.`; }
export function fieldNoGasLine(toKm) { return `Not enough gas to reach the ${Math.round(toKm)} km field.`; }
/** Her nose cannot be pointed the way the push must go: `dir` +1 = along her motion (a climb), -1 = against it. */
export function fieldNoPointLine(dir, toKm) {
  return `Cannot point the ship ${dir < 0 ? 'against' : 'along'} its motion to reach the ${Math.round(toKm)} km field.`;
}

// The resupply satellite's words (Constants.RESUPPLY): a place, not "the 500 km field"
/** @param {{id?: string}|null} target @returns {boolean} the trip's target is a resupply satellite (not a field) */
export function isSatelliteTarget(target) {
  const sats = Constants.RESUPPLY && Constants.RESUPPLY.SATS;
  return !!(target && Array.isArray(sats) && sats.some((s) => s.id === target.id));
}
/** @param {number} dir +1 climb, -1 descent @param {number} n catches the furnaces melt */
export function satelliteStartLine(dir, n) {
  const go = `${dir < 0 ? 'Descending' : 'Climbing'} to the resupply satellite.`;
  if (!(n > 0)) return go;
  return `${go} The furnaces melt ${n} ${n === 1 ? 'catch' : 'catches'}.`;
}
export const SATELLITE_ARRIVED_LINE = 'Arrived at the resupply satellite.';
export const SATELLITE_NO_GAS_LINE = 'Not enough gas to reach the resupply satellite.';
/** @param {number} dir +1 along her motion, -1 against it */
export function satelliteNoPointLine(dir) {
  return `Cannot point the ship ${dir < 0 ? 'against' : 'along'} its motion to reach the resupply satellite.`;
}
/** The one line when a called satellite sets out; the berth line follows on arrival (GameFlowManager). @param {number} days */
export function calledStartLine(days) {
  const d = Math.max(1, Math.round(days));
  return `Resupply satellite called. It is about ${d} ${d === 1 ? 'day' : 'days'} out.`;
}
/** The one line when she starts waiting for the station's orbit to line up (`beginWait`). @param {number} days @param {string} [name] the station object's short name (route-1107-d2; default "the station") */
export function waitStartLine(days, name) {
  const d = Math.max(1, Math.round(days));
  return `Waiting here for ${name ? `${name}'s` : "the station's"} orbit to line up: about ${d} ${d === 1 ? 'day' : 'days'}.`;
}
// The free place's words: a push-down trip ends at a height that is no field and no satellite
/** @param {{id?: string}|null} target @returns {boolean} the trip's target is the free place of a push-down (FieldRegistry's `FREE_ID`) */
export function isFreeTarget(target) { return !!target && target.id === 'free'; }
/** @param {number} dir +1 climb, -1 descent @param {number} toKm @param {number} n catches the furnaces melt */
export function freeStartLine(dir, toKm, n) {
  const go = `${dir < 0 ? 'Descending' : 'Climbing'} to ${Math.round(toKm)} km.`;
  if (!(n > 0)) return go;
  return `${go} The furnaces melt ${n} ${n === 1 ? 'catch' : 'catches'}.`;
}
export function freeArrivedLine(toKm) { return `Arrived at ${Math.round(toKm)} km.`; }
export function freeNoGasLine(toKm) { return `Not enough gas to reach ${Math.round(toKm)} km.`; }
/** @param {number} dir +1 along her motion, -1 against it @param {number} toKm */
export function freeNoPointLine(dir, toKm) {
  return `Cannot point the ship ${dir < 0 ? 'against' : 'along'} its motion to reach ${Math.round(toKm)} km.`;
}
// The words for the destination (a field, a satellite, or the free place)
const tripStartLine = (dir, f, n) => (isFreeTarget(f) ? freeStartLine(dir, f.altKm, n) : isSatelliteTarget(f) ? satelliteStartLine(dir, n) : fieldStartLine(dir, f.altKm, n));
const tripArrivedLine = (f) => (isFreeTarget(f) ? freeArrivedLine(f.altKm) : isSatelliteTarget(f) ? SATELLITE_ARRIVED_LINE : fieldArrivedLine(f.altKm));
const tripNoGasLine = (f) => (isFreeTarget(f) ? freeNoGasLine(f.altKm) : isSatelliteTarget(f) ? SATELLITE_NO_GAS_LINE : fieldNoGasLine(f.altKm));
const tripNoPointLine = (dir, f) => (isFreeTarget(f) ? freeNoPointLine(dir, f.altKm) : isSatelliteTarget(f) ? satelliteNoPointLine(dir) : fieldNoPointLine(dir, f.altKm));

/** "Burning to the next field. The furnaces melt N catches." (or just the first part with none). */
export function startLine(n) {
  if (!(n > 0)) return 'Burning to the next field.';
  return `Burning to the next field. The furnaces melt ${n} ${n === 1 ? 'catch' : 'catches'}.`;
}

/** "Radiator N furnace melted the <size> m <name>." (`what`: "<size> m <name>", empty when unknown). */
export function meltLine(tipIndex, what) {
  return what
    ? `Radiator ${tipIndex + 1} furnace melted the ${what}.`
    : `Radiator ${tipIndex + 1} furnace melted a catch.`;
}

const CATCH_NAMES = Object.freeze({
  fragment: 'fragment',
  rocketBody: 'rocket body',
  defunctSat: 'dead satellite',
  missionDebris: 'piece of mission debris',
});

/** "<size> m <name>" for a catch (size = the piece's long side, one decimal); '' when nothing is known. */
export function describeCatch(d) {
  if (!d) return '';
  const name = CATCH_NAMES[d.type] || 'piece of debris';
  const s = d.sizeMeter;
  return Number.isFinite(s) && s > 0 ? `${s.toFixed(1)} m ${name}` : name;
}

const SA = Constants.ARM_STATES;
/** Home (docked on her strut): the trip does not wait for her. */
const HOME_STATES = new Set([SA.DOCKED, SA.RELOADING, SA.HOLDING_CATCH]);
/** Will never dock by herself (lost, sacrificed, or waiting for the player's reel). */
const NOT_WAITED_STATES = new Set([SA.EXPENDED, SA.DEORBITING, SA.ADRIFT]);
/**
 * A mother net in any of these states is OUT (P34 L3-fix3, Ruling 0: no ion burn with a net deployed): flying, closing, reeling a catch home or
 * coming back empty. A net that has berthed, is collared, is transferring to a tip, or is stowed is not.
 */
const NS = Constants.CAPTURE_NET.STATES;
const NET_OUT_STATES = new Set([NS.LAUNCHING, NS.SPINNING_UP, NS.FLIGHT, NS.CONTACT, NS.BRAKE, NS.ENVELOP, NS.CINCH_CLOSING, NS.SECURE_CHECK, NS.CAPTURED, NS.MISSED, NS.REELING]);

const PLUME_ON = Object.freeze({ x: 0, y: 0, z: 1 });
const PLUME_OFF = Object.freeze({ x: 0, y: 0, z: 0 });
/** The strip's status while the engines light (FmaStrip: "Starting the ion engines"); the trip's text replaces it once all four burn. */
const LIGHTING_STATUS = Object.freeze({ lighting: true });

// Ion start-up: the levels the four tail boxes take while they light (pure; Constants.ION_STARTUP)
/** Length of the lighting stage, s: the second pair starts PAIR_GAP_S after the first; each sputters, swells; then all settle at full. */
export function ionStartupStageS() {
  const I = Constants.ION_STARTUP;
  return I.PAIR_GAP_S + I.FLICKER_S + I.RAMP_S + I.SETTLE_S;
}

/** One pair's level, 0..1, `u` s after it began: the sputter's pulses (dark between), a smoothstep swell, then full. */
export function ionPairLevel(u) {
  const I = Constants.ION_STARTUP;
  if (!(u > 0)) return 0;
  if (u < I.FLICKER_S) {
    for (const [from, to, lvl] of I.FLICKERS) if (u >= from && u < to) return lvl;
    return 0;
  }
  const x = (u - I.FLICKER_S) / I.RAMP_S;
  return x >= 1 ? 1 : smoothstep01(x);
}

/** Integral of `ionPairLevel` from 0 to `u`: seconds of full output so far (closed form, exact for any frame length). */
export function ionPairLitS(u) {
  const I = Constants.ION_STARTUP;
  if (!(u > 0)) return 0;
  let sum = 0;
  for (const [from, to, lvl] of I.FLICKERS) {
    const hi = Math.min(u, to, I.FLICKER_S);
    if (hi > from) sum += (hi - from) * lvl;
  }
  if (u > I.FLICKER_S) {
    const x = Math.min(1, (u - I.FLICKER_S) / I.RAMP_S);
    sum += I.RAMP_S * (x * x * x - x * x * x * x / 2);          // the integral of 3x^2 - 2x^3
    if (u > I.FLICKER_S + I.RAMP_S) sum += u - I.FLICKER_S - I.RAMP_S;
  }
  return sum;
}

/**
 * The four boxes' levels `t` s after the burn began, in the order of Constants.THRUSTERS (top, bottom, right, left):
 * the first pair lights at 0, the second PAIR_GAP_S later. Fills `out` (length 4) in place.
 */
export function ionStartupLevels(t, out) {
  const a = ionPairLevel(t);
  const b = ionPairLevel(t - Constants.ION_STARTUP.PAIR_GAP_S);
  out[0] = a; out[1] = a; out[2] = b; out[3] = b;
  return out;
}

/** Lit share, 0..1: the mean level of the four boxes `t` s into the burn (the push right then). */
export function ionStartupShare(t) {
  return (ionPairLevel(t) + ionPairLevel(t - Constants.ION_STARTUP.PAIR_GAP_S)) / 2;
}

/** Seconds of full push by `t` (the integral of the lit share). */
export function ionStartupLitS(t) {
  return (ionPairLitS(t) + ionPairLitS(t - Constants.ION_STARTUP.PAIR_GAP_S)) / 2;
}

/** Seconds of push the lighting costs: the stage's length less the full push it made (the trip arrives this much later). */
export function ionStartupLossS() {
  const stage = ionStartupStageS();
  return stage - ionStartupLitS(stage);
}

/** The burning trip (module-level so the guards need no wiring), or null. */
let _burning = null;

/** True while a trip burns (after the daughters are home). */
export function isTripBurning() { return _burning !== null; }

/** The tip furnaces cook only while a trip burns (TipCargo's cook gate: `FURNACE_COOK || tripMelting()`). */
export function tripMelting() { return _burning !== null; }

/**
 * Refusal guard for what a burning ship cannot do (daughter launch, mother net, lasso, the player's autopilot): true
 * (refuse) while a trip burns, saying "Burning to the next field." once per `kind` per TRIP.REFUSAL_GAP_S of trip time
 * (a held key does not spam the comms).
 * @param {string} [kind] 'daughter' | 'net' | 'lasso' | 'autopilot' ...
 */
export function tripRefuses(kind = 'action') {
  return _burning !== null ? _burning.refuse(kind) : false;
}

/**
 * The leash's own start asks the burning trip. A profile trip shows ONE flown pass; once begun, no second leash starts (the
 * catch goes to a tip unflown); the shown pass's own leash is let through (the nose route's second leg, a started leash's retry).
 * Read in `CaptureNet._tryLeash`. False when no trip burns, or on the flat path.
 * @param {object} net the COLLARED catch the leash would take
 * @returns {boolean} true = the leash does not start
 */
export function tripLeashRefuses(net) {
  return _burning !== null && _burning.leashRefused(net);
}

/**
 * The per-frame TimeAuthority arguments (main.js). With a trip burning the world clock targets TRIP.TIME_RATE whatever
 * the floor or the ladder state; the open drawer holds it at 0 and a conjunction alert clamps it to 1x (safety wins).
 * So does the full-screen shop (any state that is not gameplay: `gameplay` false): the trip is paused there like under
 * the drawer (see the header), so the clock is held at 0 too - no 100x while shopping, and on leaving it ramps up from 0
 * instead of jumping. Without a trip: the ladder's floor cap. Fills `out` in place (hot path).
 * @param {object} out the reused TimeAuthority args object
 * @param {{dtReal:number, ladderActive:boolean, floorCap:number, workbenchOpen:boolean, alertActive:boolean, gameplay?:boolean}} p
 *   `gameplay` false = the game is in a non-gameplay state (the shop screen); omitted = gameplay
 * @returns {object} out
 */
export function tripWarpArgs(out, p) {
  const burning = _burning !== null;
  out.dtReal = p.dtReal;
  if (burning) {
    out.active = true;
    // While a leash hand-off or a carry runs the target drops to the base rate (a hand-off holds a fixed attitude in space;
    // at TIME_RATE the orbit frame turns ~1.1 rad per real second under it); same while the four engines light.
    const rate = (_burning.clockSlow() || _burning.lighting()) ? Constants.TRIP.HANDOFF_RATE : Constants.TRIP.TIME_RATE;
    out.targetCap = TimeAuthority.calmCap(rate, !!p.workbenchOpen || p.gameplay === false);
  } else {
    out.active = !!p.ladderActive;
    out.targetCap = p.floorCap;
  }
  out.dangerActive = (burning || !!p.ladderActive) && !!p.alertActive;
  return out;
}

export class TransferTrip {
  constructor(deps = {}) {
    this._d = {};
    this._bus = deps.bus || defaultBus;
    this._phase = 'idle';           // 'idle' | 'choose' (player picking the next field) | 'wait' | 'burn' | 'call' (a called satellite on its way) | 'lineup' (waiting for the station's orbit to line up)
    this._onArrive = null;
    this._choice = null;            // what the flow manager keeps while the player chooses (opaque here)
    this._waitS = 0;
    this._elapsedS = 0;
    this._billedDv = 0;
    this._gasShort = false;
    this._turned = false;
    this._refusedAt = Object.create(null);
    this._desc = new Map();         // debris id -> "<size> m <name>", noted while the bag is on the tip
    this._offProcessed = null;
    this._noseAgeS = 0;
    this._noseCached = false;
    this._carryAgeS = 0;
    this._carryWasBusy = false;     // a carry ran last frame (its end re-asks "is a nose catch waiting" at once)
    this._carrySaid = Object.create(null);   // '<arm>|<reason>' -> said this trip
    this._passStarted = false;      // the one flown pass of a field trip has started (profile path)
    this._passWasBusy = false;      // a carry or a leash ran last frame (the rising edge is the pass starting)
    this._passKind = null;          // the shown pass: 'radial' (a direct carry), 'nose' (the nose route: its leash is leg 2), 'leash' (a mother catch's)
    this._passNet = null;
    this._unflown = 0;              // catches handed to the tips without flying them this trip
    this._rackAgeS = 0;
    this._rackCached = false;
    this.melted = 0;
    // Null/0 unless the trip flies to a field
    this._field = null;
    this._readyPlan = null;         // a plan the caller priced itself (`begin(.., {plan})`): the gas check and the burn use it instead of `planTo`
    this._readyLines = null;        // the words a ready plan's caller gave for its start and arrival (`begin(.., {line, arrivedLine})`)
    this._profile = null;           // TripProfile's answer, fixed at burn start
    this._playP = 0;                // P: real seconds the profile plays in
    this._playS = 0;                // real seconds of the profile played so far (stands still while the push is blocked)
    this._overS = 0;                // real seconds since the profile ended (a carry still running holds the end)
    this._turnWaitS = 0;            // real seconds the push has waited for her nose to come round
    this._pausedS = 0;              // real seconds the push has waited with her nose not along the way she goes (cos <= 0)
    this._ionS = 0;                 // real s since the burn began (the lighting stage's clock)
    this._ionLit = true;            // all four tail boxes burn (true outside a burn: nothing is gated)
    this._ionBegun = false;         // ION_STARTUP_BEGIN went out and END has not
    this._ionLine = null;
    this._ionLevels = [0, 0, 0, 0];
    this._litS = 0;                 // seconds of full push the burn has made (the flat trip's gas and end follow it)
    this._pushS = 0;                // real seconds the engine has really pushed (the gas is billed by this, not by the profile's fraction)
    this._flownS = 0;               // real seconds of the burn up to the end of the profile, pauses included (the ship's days follow this)
    this._wasPower = false;         // last frame the turn was let go of for want of power (its return restarts the turn wait)
    this._billedKg = 0;
    this._veEff = 0;                // exhaust speed of the profile (m/s, the gas multiplier c folded in)
    this._dep = null;               // her tilt, node and perigee at departure (held for the whole trip)
    this._poseAsked = false;
    this._planCos = 1;              // the share of the push along the way she wants that the profile was planned with (the pace is her cosine now over this)
    // phase 'call': a called satellite on its way
    this._callSat = null;
    this._callDays = 0;
    this._callPlayS = 0;            // real s the wait plays in
    this._callS = 0;                // real s played so far
    // phase 'lineup': she waits for the station's orbit to line up (`beginWait`)
    this._lineupDays = 0;
    this._lineupKm = null;
    this._lineupPlayS = 0;          // real s the wait plays in
    this._lineupS = 0;              // real s played so far
    /** The last leg flown ({fieldId, altKm, days, gasKg}), set when a field trip arrives; GameFlowManager reads it in `onArrive`. */
    this.lastLeg = null;
    /** Owner of work that rides a profile burn on the ship's clock (see `setBurnWork`), and whether it is running */
    this._work = null;
    this._workOn = false;
    this.setDeps(deps);
  }

  /**
   * @param {object} deps
   * @param {object} [deps.player] the ship: tipCargo, setActiveThrustDirection(dir), billBurnGas(dvMps), leashDriver
   * @param {object} [deps.armManager] arms[], getRotationLockTier(), carryCheck/requestCarry/isCarrying/rackCanCarry
   * @param {object} [deps.autopilot] holdPrograde({turn}), releasePrograde(), engaged, disengage(reason)
   * @param {function} [deps.noseWaiting] () => true when a nose catch is waiting that can still move to a tip
   * @param {function} [deps.carryBusy] () => true while a daughter carries (default: armManager.isCarrying())
   * @param {function} [deps.rackCanCarry] () => true when a rack catch can still be carried, now or once its tip frees
   *   (default: armManager.rackCanCarry())
   * @param {function} [deps.describe] (debris) => "<size> m <name>"
   * @param {object} [deps.fields] {planTo(field, {cos}), depart(), arrive(fieldId, {here})} (FieldRegistry's trip face; `here`: a called satellite)
   * @param {object} [deps.bus] event bus (tests)
   */
  setDeps(deps) {
    if (!deps) return;
    for (const k of ['player', 'armManager', 'autopilot', 'noseWaiting', 'carryBusy', 'rackCanCarry', 'describe', 'fields']) {
      if (deps[k] !== undefined) this._d[k] = deps[k];
    }
    if (deps.bus) this._bus = deps.bus;
  }

  /**
   * Work that rides a profile burn on the SHIP'S clock (the tip furnaces melting a big piece). The burn's ship time is
   * `profile.days x 86,400` s played over `playSeconds` real s, so an event at ship time t shows at t / burnShipS x playSeconds:
   * the work is told the fraction of the profile played. `begin({days, playSeconds})` once the burn has begun,
   * `tick({frac, days, playSeconds})` every frame the profile plays (0..1; it stands still while the push waits), `end({completed})` once:
   * `completed` true when the profile has played out (`_end`: the work finishes everything it started), false when the trip stopped
   * without arriving (`abort`, a trip that stays, a reset): nothing more is melted and the work puts its drawing back.
   * @param {{begin?: function, tick?: function, end?: function}|null} work
   */
  setBurnWork(work) {
    this._work = work || null;
  }

  /** @private Profile trips only (a flat trip has no days). */
  _workBegin() {
    if (!this._work || !this._profile || this._workOn) return;
    this._workOn = true;
    if (typeof this._work.begin === 'function') this._work.begin({ days: this._profile.days, playSeconds: this._playP });
  }

  _workTick(frac) {
    if (!this._workOn || !this._work || typeof this._work.tick !== 'function') return;
    this._work.tick({ frac, days: this._profile ? this._profile.days : 0, playSeconds: this._playP });
  }

  _workEnd(completed) {
    if (!this._workOn) return;
    this._workOn = false;
    if (this._work && typeof this._work.end === 'function') this._work.end({ completed: !!completed });
  }

  /** Pending, burning, or choosing (the mission start waits for it). */
  isActive() { return this._phase !== 'idle'; }
  /** The player is picking the next field (nothing burns, nothing waits for the daughters yet). */
  isChoosing() { return this._phase === 'choose'; }
  get choice() { return this._phase === 'choose' ? this._choice : null; }
  isCalling() { return this._phase === 'call'; }
  isWaiting() { return this._phase === 'wait'; }
  isBurning() { return this._phase === 'burn'; }
  /** The burn has begun and not all four tail engines burn yet (the world clock holds the base rate meanwhile). */
  lighting() { return this._phase === 'burn' && !this._ionLit; }
  get elapsedS() { return this._elapsedS; }
  /** False: it burns as the ship points (not turned to prograde). */
  get turned() { return this._turned; }
  get gasShort() { return this._gasShort; }
  /** Δv (m/s) billed so far. */
  get billedDv() { return this._billedDv; }
  get field() { return this._field; }
  get profile() { return this._profile; }
  get playSeconds() { return this._playP; }
  get progress() { return this._profile && this._playP > 0 ? Math.min(1, this._playS / this._playP) : 0; }
  get billedKg() { return this._billedKg; }
  /**
   * Which day of how many the trip is on at fraction `f` (0..1) of the profile (default: now): `day = min(days, floor(f x days) + 1)`,
   * `days` the profile's days rounded, at least 1. The one formula: the strip's "Day d of N" (`_pushStatus`) and the range map's caption.
   * @returns {{day: number, days: number}} (no profile: day 1 of 1)
   */
  tripDay(f = this.progress) {
    const days = this._profile ? Math.max(1, Math.round(this._profile.days)) : 1;
    const g = Number.isFinite(f) ? f : 0;
    return { day: Math.min(days, Math.floor(g * days) + 1), days };
  }

  /**
   * A mission boundary: begin a trip instead of starting the next mission at once. `onArrive` runs when the burn ends (it
   * starts the mission). A second call while a trip is pending or burning is ignored (the first one's `onArrive` asks the
   * scorer, which starts whichever mission is due).
   * @param {function} [onArrive]
   * @param {{field?: object, plan?: object, line?: string, arrivedLine?: string}} [opts] `field` (a FieldRegistry field) flies her there with FIELDS_BY_HEIGHT on and the `fields`
   *   dep set. False when the gas does not cover the whole profile (nothing begins, the words are said); without a field, or
   *   with the flag off, the flat trip. `plan` (`TripProfile.readyPlan`, `planTo`'s shape): the gas check and the burn use it
   *   instead of asking `planTo` (the rows a boss adds to the list price their own legs); billing, `lastLeg`, the end sweep and
   *   `arrive` are unchanged (a `field.id` of FREE_ID arrives at the free place). Without a `field` it is ignored. With a `plan`, `line`
   *   and `arrivedLine` replace the start and arrival words (a leg along the orbit is no "climb"); the plan's own `dir` says up or down.
   * @returns {boolean} true = the trip was begun
   */
  begin(onArrive, opts) {
    if (this._phase !== 'idle') return false;
    let field = null;
    let given = null;
    const want = opts && opts.field;
    if (want && this._d.fields && Constants.isFeatureEnabled('FIELDS_BY_HEIGHT')) {
      given = opts.plan && opts.plan.profile ? opts.plan : null;
      const plan = given || this._d.fields.planTo(want, { cos: 1 });
      if (!plan || !plan.enough) {
        this._say(tripNoGasLine(want), { _keep: true });
        return false;                // no start without the gas for the whole profile
      }
      field = want;
    }
    this._field = field;
    this._readyPlan = field ? given : null;
    this._readyLines = this._readyPlan && opts
      ? { start: typeof opts.line === 'string' && opts.line ? opts.line : null, arrived: typeof opts.arrivedLine === 'string' && opts.arrivedLine ? opts.arrivedLine : null }
      : null;
    this._profile = null;
    this._poseAsked = false;
    this._onArrive = typeof onArrive === 'function' ? onArrive : null;
    this._phase = 'wait';
    this._waitS = 0;
    this._elapsedS = 0;
    this._billedDv = 0;
    this._gasShort = false;
    this._turned = false;
    this.melted = 0;
    this._refusedAt = Object.create(null);
    this._carrySaid = Object.create(null);
    this._passStarted = false;
    this._passWasBusy = false;
    this._passKind = null;
    this._passNet = null;
    this._unflown = 0;
    this._carryAgeS = 0;
    this._rackAgeS = 0;
    this._rackCached = false;
    const am = this._d.armManager;
    if (am && typeof am.resetCarryGiveUps === 'function') am.resetCarryGiveUps();   // a daughter whose last carry failed may try again
    if (am && typeof am.setTripPhase === 'function') am.setTripPhase('wait');         // the mission scheduler stands aside; no new carry until the burn
    this._desc.clear();
    if (field) this._askBurnPose();
    return true;
  }

  /**
   * The boundary asks the player where to go instead of picking for her. The trip waits in phase `choose` until `leaveChoice()`;
   * `Events.WHERE_NEXT {open: true}` tells the list to open. Only from idle.
   * @param {*} payload what the caller needs back after the pick (the mission start); read through `choice`
   * @param {{again?: boolean}} [opts] `again`: a refused pick puts the choice back (the list is rebuilt, not a first opening)
   * @returns {boolean} true = now choosing
   */
  choose(payload, opts) {
    if (this._phase !== 'idle') return false;
    this._phase = 'choose';
    this._choice = payload === undefined ? null : payload;
    this._bus.emit(Events.WHERE_NEXT, opts && opts.again ? { open: true, again: true } : { open: true });
    return true;
  }

  /**
   * The pick was made (or dropped): back to idle and `Events.WHERE_NEXT {open: false}`. The caller then begins a trip or starts the
   * mission; if its trip is refused it calls `choose(payload, {again: true})`.
   * @returns {*} the payload given to `choose()` (null when she was not choosing)
   */
  leaveChoice() {
    if (this._phase !== 'choose') return null;
    const payload = this._choice;
    this._choice = null;
    this._phase = 'idle';
    this._bus.emit(Events.WHERE_NEXT, { open: false });
    return payload;
  }

  /**
   * A satellite was called to her (the caller pays the 1,000 credits). She holds where she is for `playSeconds(days)` real seconds,
   * then the registry berths her here and `onArrive` runs (the berth proper). Only from idle (after `leaveChoice()`).
   * @param {{sat: {id: string, altKm: number}, days: number}} opts the satellite and the days it takes (the ship's clock gets them)
   * @returns {boolean} true = the wait began
   */
  beginCall(onArrive, opts) {
    const sat = opts && opts.sat;
    const days = opts && opts.days;
    if (this._phase !== 'idle' || !sat || !(days > 0)) return false;
    this._phase = 'call';
    this._callSat = sat;
    this._callDays = days;
    this._callPlayS = playSeconds(days);
    this._callS = 0;
    this._onArrive = typeof onArrive === 'function' ? onArrive : null;
    this.lastLeg = null;
    // The strip's hold word (TRANSFER) without turning her nose or pushing
    const ap = this._d.autopilot;
    if (ap && typeof ap.holdPrograde === 'function') ap.holdPrograde({ turn: false });
    this._callStatus();
    this._bus.emit(Events.RESUPPLY_BERTH, { phase: 'coming', satId: sat.id, altKm: this._fromKm(), playS: this._callPlayS });
    this._say(calledStartLine(days), { _keep: true });
    return true;
  }

  /**
   * Route-1101 lane S2 (DECISIONS §62 row 2): she waits where she is for the station's orbit to line up (Earth's bulge turns her node
   * and the station's at different rates: js/systems/NodeDrift.js). No burn, no gas, no turn, no clock warp: phase `lineup` plays
   * `playSeconds(days)` real seconds, as a called satellite does, then `lastLeg` carries the days (`{wait: true, altKm, days, gasKg: 0}`:
   * GameFlowManager adds them to the ship's clock and moves the node gap) and `onArrive` runs. `isActive()` is true meanwhile (no
   * mission starts, every credit guard holds). Only from idle (after `leaveChoice()`).
   * @param {function} onArrive @param {{days: number, altKm?: number, name?: string, line?: string}} opts the days to wait, her height (the leg's), the station object's short name for the line, and
   *   `line` (a boss's wait, plan route-1130 lane B: said instead of the station's "orbit to line up" line)
   * @returns {boolean} true = the wait began
   */
  beginWait(onArrive, opts) {
    const days = opts && opts.days;
    if (this._phase !== 'idle' || !(days > 0) || !Number.isFinite(days)) return false;
    this._phase = 'lineup';
    this._lineupDays = days;
    this._lineupKm = opts && Number.isFinite(opts.altKm) ? opts.altKm : this._fromKm();
    this._lineupPlayS = playSeconds(days);
    this._lineupS = 0;
    this._onArrive = typeof onArrive === 'function' ? onArrive : null;
    this.lastLeg = null;
    this._say(opts && typeof opts.line === 'string' && opts.line ? opts.line : waitStartLine(days, opts && opts.name), { _keep: true });
    return true;
  }

  /** She is waiting for the station's orbit to line up (phase `lineup`, `beginWait`). */
  isLiningUp() { return this._phase === 'lineup'; }

  /** @private The wait is over: the leg (days only, no gas) is kept, `onArrive` runs. */
  _endLineup() {
    this.lastLeg = { fieldId: null, altKm: this._lineupKm, days: this._lineupDays, gasKg: 0, wait: true };
    const cb = this._onArrive;
    this._onArrive = null;
    this._finish();
    if (cb) cb();
  }

  /** One frame; `dt` real seconds (0 while the world is held). */
  update(dt) {
    if (this._phase === 'idle' || this._phase === 'choose' || !(dt > 0)) return;     // choosing: nothing runs
    if (this._phase === 'call') { this._tickCall(dt); return; }
    if (this._phase === 'lineup') { this._lineupS += dt; if (this._lineupS >= this._lineupPlayS) this._endLineup(); return; }
    if (this._phase === 'wait') {
      this._waitS += dt;
      const home = this.daughtersHome();
      // a mother net that is out is waited for too (it ends: a miss reels home, a catch berths): a net's reel ducks every holder's strut
      // (`ArmManager._netDuck`), which would move a held piece through an open sun-oven ball mid-burn; the cap bounds this wait as well
      // (the cap case with the daughters home but a net still out burns as the ship points too: no prograde turn with a net on its line, Ruling 0)
      if ((home && !this.motherNetOut()) || this._waitS >= tripWaitCap(Constants.TRIP.WAIT_DOCK_MAX_S)) this._startBurn(home && !this.motherNetOut());
      return;
    }
    this._tickBurn(dt);
  }

  /**
   * Stop without arriving (reset, game over, menu): releases the hold and the plume, forgets the callback -
   * the mission is NOT started. Safe when idle.
   */
  abort() {
    if (this._phase === 'idle') return;
    if (this._phase === 'choose') { this.leaveChoice(); return; }      // nothing set up yet: drop the choice (and close the list)
    if (this._phase === 'call') { this._onArrive = null; this._finish(); return; }
    if (this._phase === 'lineup') { this._onArrive = null; this._finish(); return; }   // a wait stopped: no days, nothing moves
    // A game over / reset / load mid-carry: she snaps docked, her catches stay on her rack, the strut and the radiators go
    // back, the tip reservation is cleared (ArmUnit.abortCarry)
    const am = this._d.armManager;
    if (am && typeof am.abortAllCarries === 'function') am.abortAllCarries('trip abort');
    this._finish();
    this._onArrive = null;
  }

  /**
   * Is every daughter that can still come home home? Docked, reloading or holding a catch is home; lost, sacrificed, detached
   * and adrift ones are not waited for (they cannot dock by themselves); every other state ends in docking and is waited for,
   * unknown future states too, bounded by TRIP.WAIT_DOCK_MAX_S.
   * @returns {boolean}
   */
  daughtersHome() {
    const arms = this._d.armManager && this._d.armManager.arms;
    if (!Array.isArray(arms)) return true;
    for (const a of arms) {
      if (!a || a.isDetached) continue;
      const s = a.state;
      if (HOME_STATES.has(s) || NOT_WAITED_STATES.has(s)) continue;
      return false;
    }
    return true;
  }

  /**
   * Is a mother net out (flying, closing, reeling a catch home or coming back empty)? Read from the arm manager's claim world, the same
   * list the daughters' duck reads. False without an arm manager or a net list (a headless stub).
   * @returns {boolean}
   */
  motherNetOut() {
    const am = this._d.armManager;
    const world = am && typeof am.claimWorld === 'function' ? am.claimWorld() : null;
    const nets = world && Array.isArray(world.nets) ? world.nets : [];
    for (const n of nets) if (n && n._isMother && n.isActive !== false && NET_OUT_STATES.has(n.state)) return true;
    return false;
  }

  /** See `tripRefuses`. */
  refuse(kind) {
    if (this._phase !== 'burn') return false;
    const last = this._refusedAt[kind];
    if (last === undefined || this._elapsedS < last || this._elapsedS - last >= Constants.TRIP.REFUSAL_GAP_S) {
      this._refusedAt[kind] = this._elapsedS;
      this._say(TRIP_LINES.REFUSED, { _reactive: true });
    }
    return true;
  }

  /** @private Turn (when nothing limits it), light the plume, say the start line, register as the burning trip. */
  _startBurn(allHome) {
    const p = this._d.player;
    const ap = this._d.autopilot;
    // The player's autopilot would fly a rendezvous burn through applyCartesianImpulse (battery, orbit): off.
    if (ap && ap.engaged && typeof ap.disengage === 'function') ap.disengage('TRANSFER');
    // Prograde turn only when every daughter is home and the rotation lock lets the ship turn: a daughter still on
    // her line is never swung round (the 60 s cap case burns as the ship points).
    const turn = allHome && this._canTurn();
    // A field trip is planned HERE, with her mass, radiators and attitude as they are now. When she can turn the whole push goes
    // the way she wants; when a daughter out on her line keeps her where she points, only the share along her nose does (the
    // profile still burns full thrust). No gas for it, or no push that way: she stays.
    let plan = null;
    if (this._field) {
      this._askBurnPose();
      const fields = this._d.fields;
      // A ready plan carries its own direction (equal heights push prograde): her live height is a few metres off a same-height
      // leg's height and would flip "up or down", and a nose that cannot turn would then refuse the trip.
      const dirWanted = this._readyPlan ? (this._readyPlan.profile.dir < 0 ? -1 : 1) : (this._field.altKm >= this._fromKm() ? 1 : -1);
      const cos = turn ? 1 : this._aimCos(dirWanted);
      if (!(cos > 1e-9)) {                // she cannot turn and her nose is not along (or against) her motion: no push that way, she stays
        this._say(this._noPointLine(dirWanted), { _keep: true });
        this._stay();
        return;
      }
      plan = this._readyPlan || (fields && Constants.isFeatureEnabled('FIELDS_BY_HEIGHT') ? fields.planTo(this._field, { cos }) : null);
      this._planCos = cos;
      if (!plan || !plan.enough) {
        this._say(tripNoGasLine(this._field), { _keep: true });
        this._stay();
        return;
      }
    }
    this._turned = turn;
    if (ap && typeof ap.holdPrograde === 'function') ap.holdPrograde(plan ? { turn, retro: plan.profile.dir < 0, reask: true } : { turn });
    if (p && typeof p.setActiveThrustDirection === 'function') p.setActiveThrustDirection(PLUME_ON);

    this._phase = 'burn';
    this._elapsedS = 0;
    this._noteTips();
    _burning = this;
    const amB = this._d.armManager;
    if (amB && typeof amB.setTripPhase === 'function') amB.setTripPhase('burn');
    this._offProcessed = this._bus.on(Events.CATCH_PROCESSED, (e) => this._onProcessed(e));

    const n = this._tipCount() + (this._noseWaiting(true) ? 1 : 0);
    this._beginIonStartup();
    if (plan) {
      this._beginProfile(plan);
      this._ionLine = this._readyLines && this._readyLines.start
        ? `${this._readyLines.start}${n > 0 ? ` The furnaces melt ${n} ${n === 1 ? 'catch' : 'catches'}.` : ''}`
        : tripStartLine(plan.profile.dir, this._field, n);
    } else {
      this._ionLine = startLine(n);
    }
    this._pushStatus(0);
  }

  /** @private The lighting stage starts (all four dark); the camera and the hum are told. */
  _beginIonStartup() {
    this._ionS = 0;
    this._litS = 0;
    this._ionLit = false;
    this._ionBegun = true;
    this._ionLine = null;
    this._ionLevels[0] = this._ionLevels[1] = this._ionLevels[2] = this._ionLevels[3] = 0;
    const p = this._d.player;
    if (p && typeof p.setIonStartGlow === 'function') p.setIonStartGlow(this._ionLevels);
    const ap = this._d.autopilot;
    if (ap && typeof ap.setTripStatus === 'function') ap.setTripStatus(LIGHTING_STATUS);
    this._bus.emit(Events.ION_STARTUP_BEGIN, {});
  }

  /**
   * @private One frame of the lighting stage: advances the stage's clock, sets the boxes' levels on the ship, tells the hum, and
   * when the stage is done lights the trip line and the strip.
   * @param {number} dt real seconds
   * @returns {number} 0..1 the share of a full push the engines made over this frame (integral of the lit share / dt, so a long
   *   frame pushes the same as many short ones); 1 once all four burn
   */
  _ionStep(dt) {
    if (this._ionLit) { this._litS += dt; return 1; }
    const t0 = this._ionS;
    const t1 = t0 + dt;
    this._ionS = t1;
    const litDt = ionStartupLitS(t1) - ionStartupLitS(t0);
    this._litS += litDt;
    const share = dt > 0 ? clamp01(litDt / dt) : 1;
    const p = this._d.player;
    if (t1 >= ionStartupStageS()) {
      this._ionLit = true;
      if (p && typeof p.setIonStartGlow === 'function') p.setIonStartGlow(null);        // all four are at 1: the glow follows its own targets from here, no jump
      this._bus.emit(Events.ION_STARTUP_LIT, {});
      this._sayStartLine();
      return share;
    }
    if (p && typeof p.setIonStartGlow === 'function') p.setIonStartGlow(ionStartupLevels(t1, this._ionLevels));
    this._bus.emit(Events.ION_STARTUP_HUM, { lit: ionStartupShare(t1) });
    return share;
  }

  /** @private The ship's glow is its own again; END goes out once per BEGIN (hum off, camera home). */
  _endIonStartup() {
    this._ionLit = true;
    this._ionLine = null;
    if (!this._ionBegun) return;
    this._ionBegun = false;
    const p = this._d.player;
    if (p && typeof p.setIonStartGlow === 'function') p.setIonStartGlow(null);
    this._bus.emit(Events.ION_STARTUP_END, {});
  }

  /** @private All four burn: the trip line and the strip's trip text. */
  _sayStartLine() {
    const line = this._ionLine;
    this._ionLine = null;
    if (this._profile) this._pushStatus(0);
    else {
      const ap = this._d.autopilot;
      if (ap && typeof ap.setTripStatus === 'function') ap.setTripStatus(null);
    }
    if (line) this._say(line, { _keep: true });
  }

  /** @private Her height now, km (from her orbit), else the destination's. */
  _fromKm() {
    const o = this._d.player && this._d.player.orbit;
    return o && Number.isFinite(o.semiMajorAxis)
      ? o.semiMajorAxis / Constants.SCENE_SCALE - Constants.EARTH_RADIUS_KM
      : (this._field ? this._field.altKm : (this._callSat ? this._callSat.altKm : 0));
  }

  /** @private Cosine of the angle between her nose (+Z) and her motion; null when either is unknown (a stub, no velocity). */
  _noseCos() {
    const p = this._d.player;
    if (!p || !p.quaternion || typeof p.getVelocity !== 'function') return null;
    let v;
    try { v = p.getVelocity(); } catch (_e) { return null; }
    const len = v ? Math.hypot(v.x, v.y, v.z) : 0;
    if (!(len > 0)) return null;
    const q = p.quaternion;
    const nx = 2 * (q.x * q.z + q.w * q.y);      // third column of her rotation: her +Z in the world
    const ny = 2 * (q.y * q.z - q.w * q.x);
    const nz = 1 - 2 * (q.x * q.x + q.y * q.y);
    return (nx * v.x + ny * v.y + nz * v.z) / len;
  }

  /**
   * @private How much of her thrust goes the way the trip wants, 0..1, from where her nose points RIGHT NOW: cos of the angle between
   * the nose and her motion (a climb pushes along it, a descent against it), nothing below zero. 1 when it cannot be read.
   * @param {number} dir +1 climb, -1 descent
   */
  _aimCos(dir) {
    const c = this._noseCos();
    return c === null ? 1 : clamp01(dir * c);
  }

  /**
   * @private The radiators above the burn band's edge are brought down to it (the public pose command, once per trip). While a petal
   * is held for a catch hand-off or a daughter carries, the ship refuses every pose command and speaks the PLAYER's refusal line
   * ("Radiators held for the catch hand-off."): the trip does not ask then (as ThermalSystem's auto-open does not), keeps the
   * request unspent and asks again on a later frame (the push waits for the radiators meanwhile).
   */
  _askBurnPose() {
    const p = this._d.player;
    if (this._poseAsked || !p || typeof p.setFlowerPose !== 'function') return;
    if (!this._radiatorsAboveBurnBand()) return;
    if (p.flowerCommandsLocked === true) return;
    this._poseAsked = true;
    p.setFlowerPose('STOW');                     // 146 deg, the burn band's edge
  }

  _radiatorsAboveBurnBand() {
    const p = this._d.player;
    const th = p && p._flowerThetaRad;
    return Number.isFinite(th) && radToDeg(th) > Constants.TRIP.BURN_POSE_MAX_DEG + 0.01;
  }

  /** @private Fix the plan at burn start. */
  _beginProfile(plan) {
    this._profile = plan.profile;
    this._playP = plan.playS;
    this._playS = 0;
    this._overS = 0;
    this._turnWaitS = 0;
    this._pausedS = 0;
    this._pushS = 0;
    this._flownS = 0;
    this._wasPower = false;
    this._billedKg = 0;
    this._veEff = plan.ispS * Constants.G0;
    const o = this._d.player && this._d.player.orbit;
    this._dep = o ? { e0: o.eccentricity || 0, inclination: o.inclination, raan: o.raan, argPerigee: o.argPerigee } : null;
    this._d.fields.depart();                     // the field she leaves keeps its pieces: stored, not simulated
    this._workBegin();                           // the furnaces start on the ship's clock (the strip status waits for LIT)
  }

  /**
   * @private The words when she cannot point the ship for the push: a ready plan that brought its own words (a boss's leg along the
   * orbit) names no height she is already at; any other trip says the destination's words as before.
   * @param {number} dir +1 along her motion, -1 against it
   */
  _noPointLine(dir) {
    if (this._readyLines && this._readyLines.start) return `Cannot point the ship ${dir < 0 ? 'against' : 'along'} its motion for this leg.`;
    return tripNoPointLine(dir, this._field);
  }

  /** @private No gas for it once planned with the real mass and attitude: she stays, the mission starts. */
  _stay() {
    const cb = this._onArrive;
    this._onArrive = null;
    this._finish();
    if (cb) cb();
  }

  /** @private The strip while a called satellite is on its way: which day of how many (same rounding as a trip's days). */
  _callStatus() {
    const ap = this._d.autopilot;
    if (!ap || typeof ap.setTripStatus !== 'function') return;
    const days = Math.max(1, Math.round(this._callDays));
    const f = this._callPlayS > 0 ? Math.min(1, this._callS / this._callPlayS) : 1;
    ap.setTripStatus({ call: true, day: Math.min(days, Math.floor(f * days) + 1), days });
  }

  _tickCall(dt) {
    this._callS += dt;
    this._callStatus();
    if (this._callS >= this._callPlayS) this._endCall();
  }

  /** @private The called satellite has come: the registry berths her where she is, the leg (days only) is kept, `onArrive` runs. */
  _endCall() {
    const sat = this._callSat;
    this.lastLeg = { fieldId: sat.id, altKm: this._fromKm(), days: this._callDays, gasKg: 0, called: true };
    if (this._d.fields) this._d.fields.arrive(sat.id, { here: true });
    const cb = this._onArrive;
    this._onArrive = null;
    this._finish();
    if (cb) cb();
  }

  /** @private No push while the radiators are above the burn band, or her nose is still coming round (bounded). */
  _pushBlocked(dt) {
    if (this._radiatorsAboveBurnBand()) { this._askBurnPose(); return true; }
    const ap = this._d.autopilot;
    // Sloth mode: the steering gas is out and the tail boxes turn her, minutes for a turn. As with TURN_POWER_WH: without the
    // means to turn she waits, with no time limit, instead of burning after TURN_WAIT_MAX_S.
    const slow = this._slowTurn();
    if (ap && typeof ap.tripTurnErrorRad === 'function' && (slow || this._turnWaitS < tripWaitCap(Constants.TRIP.TURN_WAIT_MAX_S))
        && ap.tripTurnErrorRad() > degToRad(Constants.TRIP.TURN_OK_DEG)) {
      if (!slow) this._turnWaitS += dt;
      return true;
    }
    return false;
  }

  /** @private Height from the profile at `f` (0..1); shape and plane held, the anomaly runs on. */
  _applyProfile(f) {
    const o = this._d.player && this._d.player.orbit;
    const dep = this._dep;
    if (!o || !dep) return;
    const s = profileAt(this._profile, f);
    o.semiMajorAxis = s.a * Constants.SCENE_SCALE;
    o.meanMotion = Math.sqrt(Constants.MU_EARTH / (s.a * s.a * s.a));
    o.eccentricity = dep.e0 * (1 - f);
    o.inclination = dep.inclination;
    o.raan = dep.raan;
    // Keep her place along the orbit (argument of latitude) while the perigee is held: a push that nudged the shape must not
    // move her round the circle
    const u = o.argPerigee + o.trueAnomaly;
    o.argPerigee = dep.argPerigee;
    o.trueAnomaly = u - dep.argPerigee;
  }

  /**
   * @private Bill the gas for the time the engine has really pushed: the profile's steady flow, its kg / P per real second,
   * through the ship's own gas bill (`billBurnGas`). At the planned pace this IS the profile's mass drop at the fraction played;
   * a slow push burns longer and so bills more, a pause bills nothing.
   */
  _billPush() {
    const p = this._d.player;
    if (!p || typeof p.billBurnGas !== 'function' || !(this._playP > 0)) return;
    const due = this._profile.gasKg * this._pushS / this._playP;
    const chunk = due - this._billedKg;
    if (!(chunk > 0)) return;
    const mNow = p.mass;
    this._billedKg = due;
    if (!(mNow > 0) || !(this._veEff > 0)) return;
    const dv = chunk * this._veEff / mNow;        // billBurnGas bills c * m_ship * dv / (Isp g0): this makes it `chunk` kg
    this._billedDv += dv;
    if (p.billBurnGas(dv) < 1 - 1e-9) this._gasShort = true;
  }

  /**
   * @private The days on the ship's clock: the burn's real time up to the end of the profile x the profile's days / P. A pause
   * counts (her orbit moves while she waits), a slow push takes longer. Time after the profile has played (a carry still
   * finishing) does not: she has arrived.
   */
  _flownDays() {
    return this._profile && this._playP > 0 ? this._profile.days * this._flownS / this._playP : 0;
  }

  /** @private Sloth mode: the turn is a slow one on the tail boxes (steering gas out): the push waits for it. */
  _slowTurn() {
    const ap = this._d.autopilot;
    return !!(ap && typeof ap.tripTurnIsSlow === 'function' && ap.tripTurnIsSlow());
  }

  /** @private The turn is let go of for want of power (the autopilot's trip hold waits for the battery). */
  _waitsForPower() {
    if (Constants.TRIP.SKIP_S > 0) return false;                     // dev `?skipTrip=1`: the trip never pauses for power
    const ap = this._d.autopilot;
    return !!(ap && typeof ap.tripTurnWaitsForPower === 'function' && ap.tripTurnWaitsForPower());
  }

  /** @private The strip's words: where, which day of how many; `paused` = the push waits for her nose or for power to turn. */
  _pushStatus(f, paused = false) {
    const ap = this._d.autopilot;
    if (!ap || typeof ap.setTripStatus !== 'function' || !this._profile) return;
    if (!this._ionLit) { ap.setTripStatus(LIGHTING_STATUS); return; }       // the trip's text waits for all four
    const { day, days } = this.tripDay(f);
    ap.setTripStatus({
      dir: this._profile.dir, toKm: this._field.altKm, day, days,
      // a ready plan that stays at its height (a leg along the orbit): the strip must not say "Climbing"
      ...(this._readyPlan && Math.abs(this._profile.fromKm - this._field.altKm) < 1 ? { along: true } : {}),
      ...(paused ? { wait: this._waitsForPower() ? 'power' : 'nose' } : {}),
    });
  }

  /**
   * @private One frame of the profile burn (see the header): the fraction played advances by pace x dt / P;
   * the gas follows the time pushed. Ends the trip once the profile has played.
   */
  _tickProfile(dt) {
    this._elapsedS += dt;
    this._noseAgeS += dt;
    const lit = this._ionStep(dt);                // share of a full push the lit engines make (1 once all four burn)
    let paused = false;
    if (this._playS < this._playP) {
      let used = dt;                              // real time flown this frame: all of it, a pause or a wait for the turn included
      const power = this._waitsForPower();
      if (this._wasPower && !power) this._turnWaitS = 0;   // the power is back and the turn is asked for again: it gets its own wait
      this._wasPower = power;
      if (!this._pushBlocked(dt)) {
        const cosNow = this._aimCos(this._profile.dir);
        if (cosNow > 1e-9) {                      // (the floor is numeric noise: an exact 90 deg reads +-1e-16)
          const pace = cosNow / this._planCos;
          const left = this._playP - this._playS;
          const adv = Math.min(left, pace * lit * dt);     // a part-lit ship pushes that part
          this._playS += adv;
          this._pushS += adv / pace;              // the last frame counts only the time it needed; while the engines light, only the lit share
          used = adv / pace;
        } else {
          paused = true;                          // her nose is not along the way she goes: no push, no gas, until it is
          // A pause for want of power has no bound (the turn comes back with the battery). A trip that has not pushed once and
          // cannot for another reason (the turn never completes) would wait for ever: after the turn wait's own bound she stays,
          // as at burn start.
          if (!this._waitsForPower() && !this._slowTurn()) {
            this._pausedS += dt;
            if (this._pushS === 0 && this._pausedS >= Constants.TRIP.TURN_WAIT_MAX_S) {
              this._say(this._noPointLine(this._profile.dir), { _keep: true });
              this._stay();
              return;
            }
          }
        }
      }
      this._flownS += used;
    }
    const f = this._playP > 0 ? this._playS / this._playP : 1;
    this._applyProfile(f);
    this._billPush();
    this._pushStatus(f, paused);
    this._noteTips();
    this._tickCarry(dt);
    this._workTick(f);                           // the furnaces' work at the fraction of the burn played
    if (this._playS < this._playP) return;
    // The profile is over. The shown pass (a carry, or a leash) still running holds the end; the end sweep then delivers and melts the rest.
    // The end waits one tick after the profile's last step. That step lowers her orbit in this tick; the pieces on her take it when the
    // arm loop pins them at the end of the frame, so a piece the arrival lets go in the SAME tick left from the pin before the step and
    // started one step (measured 5.9 m radial at 1/60 s, tens of metres on a slow frame) off its rack seat. A tick later she has settled.
    const settled = this._overS > 0;
    this._overS += dt;
    if (this._endHold()) return;
    if (!settled) return;
    this._endSweep();
    this._end();
  }

  _canTurn() {
    const am = this._d.armManager;
    if (!am) return true;
    if (typeof am.getRotationLockTier === 'function' && am.getRotationLockTier() !== 'none') return false;
    const arms = am.arms;
    if (Array.isArray(arms) && arms.some((a) => a && a.state === SA.LAUNCHING)) return false;
    return true;
  }

  /** @private */
  _tickBurn(dt) {
    if (this._profile) { this._tickProfile(dt); return; }
    const T = Constants.TRIP;
    this._elapsedS += dt;
    this._noseAgeS += dt;
    this._ionStep(dt);
    this._billGas();
    this._noteTips();
    this._tickCarry(dt);
    // A daughter who has just put her catch on the nose leaves it for the leash, which could not turn the ship while she flew
    // (`_noseWaiting` read "no" all that time and is cached for 0.25 s): ask again the frame her carry ends, or the trip ends under it
    const busyNow = this._carryBusy();
    if (this._carryWasBusy && !busyNow) this._noseAgeS = 1e9;
    this._carryWasBusy = busyNow;
    if (this._elapsedS >= T.MAX_REAL_S) {
      // At the cap no new carry starts, and a carry in flight finishes (CARRY_BACK to docked) before the trip ends; one still
      // running FINISH_GRACE_S later (stuck) is aborted, she snaps docked
      if (this._carryBusy()) {
        if (this._elapsedS < T.MAX_REAL_S + Constants.CARRY.FINISH_GRACE_S) return;
        const am = this._d.armManager;
        if (am && typeof am.abortAllCarries === 'function') am.abortAllCarries('trip cap');
      }
      this._end();
      return;
    }
    if (this._litS >= T.MIN_REAL_S && this._tipCount() === 0 && !this._noseWaiting()
        && !this._carryBusy() && !this._rackCanCarry()) this._end();
  }

  _carryBusy() {
    const f = this._d.carryBusy;
    if (typeof f === 'function') return !!f();
    const am = this._d.armManager;
    return !!(am && typeof am.isCarrying === 'function' && am.isCarrying());
  }

  /** @private A rack catch can still be carried, now or once its tip / the bags / the hand-off free up (cached 0.25 s). */
  _rackCanCarry(force = false) {
    const f = this._d.rackCanCarry;
    const am = this._d.armManager;
    const ask = typeof f === 'function' ? f : (am && typeof am.rackCanCarry === 'function' ? () => am.rackCanCarry() : null);
    if (!ask) return false;
    if (force || this._rackAgeS >= 0.25) {
      this._rackAgeS = 0;
      this._rackCached = !!ask();
    }
    return this._rackCached;
  }

  /**
   * @private Once per CARRY.CHECK_S (real) while burning, before the cap: if no daughter is carrying, start the first one that can
   * (first free tip first, ties by daughter index). A catch that will never carry (does not fit a tip, a row the gate does not
   * allow, no fuel) says so once per trip; the end rule ignores it. Waits for a busy tip or a hand-off are silent.
   */
  _tickCarry(dt) {
    this._rackAgeS += dt;
    if (this._profile) this._trackPass();
    const am = this._d.armManager;
    if (!am || typeof am.carryCheck !== 'function' || typeof am.requestCarry !== 'function') return;
    this._carryAgeS += dt;
    if (this._carryAgeS < Constants.CARRY.CHECK_S) return;
    this._carryAgeS = 0;
    // The cap: no new carry (a field trip's cap is the end of its profile, P)
    if (this._profile ? this._playS >= this._playP : this._elapsedS >= Constants.TRIP.MAX_REAL_S) return;
    if (this._carryBusy()) return;
    if (this._profile && this._passStarted) { this._unflownStep(); return; }   // the one flown pass has started: the rest go unflown
    // The look itself is the arm manager's (the same one a mission uses); the trip owns when and what it says
    if (typeof am.scheduleCarry === 'function') {
      am.scheduleCarry({ mission: false, said: this._carrySaid, say: (text) => this._say(text, { _keep: true }) });
      if (this._profile) this._trackPass();                       // she may have begun: see the edge now, not a frame late
      return;
    }
    const tc = this._d.player && this._d.player.tipCargo;
    const arms = (am.arms || []).filter((a) => a && !a.isDetached);
    const tipTaken = (a) => (tc && typeof tc.debrisAt === 'function' && tc.debrisAt(a.index) ? 1 : 0);
    arms.sort((a, b) => tipTaken(a) - tipTaken(b) || a.index - b.index);
    for (const arm of arms) {
      const r = am.carryCheck(arm);
      if (r.ok) {
        am.requestCarry(arm);
        return;
      }
      const sayIt = r.text && (r.reason === 'fit' || r.reason === 'gate' || r.reason === 'fuel');
      if (sayIt) {
        const key = `${arm.index}|${r.reason}`;
        if (!this._carrySaid[key]) {
          this._carrySaid[key] = true;
          this._say(r.text, { _keep: true });
        }
      }
    }
  }

  _leashBusy() {
    const drv = this._d.player && this._d.player.leashDriver;
    return !!(drv && drv.busy);
  }

  _passBusy() { return this._carryBusy() || this._leashBusy(); }

  /**
   * @private One shown pass (profile path only): the first rising edge, during the burn, of "a carry or a leash runs" (a carry from
   * `scheduleCarry`, one `ArmManager._tickLifts` started from a wait, a mother catch's leash, the nose route's second leg) is the one
   * pass this trip shows. It flies normally; from this frame the scheduler stands down (`_tickCarry` takes the unflown entry
   * instead) and every pending lift wait is cancelled, so no second flown carry begins.
   */
  _trackPass() {
    const busy = this._passBusy();
    if (busy && !this._passWasBusy && !this._passStarted) {
      this._passStarted = true;
      const am = this._d.armManager;
      if (am && typeof am.cancelCarryWaits === 'function') am.cancelCarryWaits();
      const drv = this._d.player && this._d.player.leashDriver;
      if (this._leashBusy()) {
        this._passKind = 'leash';
      } else {
        const a = am && Array.isArray(am.arms) ? am.arms.find((x) => x && x.isCarrying) : null;
        this._passKind = a && a.carryKind === 'nose' ? 'nose' : 'radial';
      }
      this._passNet = null;
      if (drv && this._passKind === 'leash') this._passNet = typeof drv.handoffNet === 'function' ? drv.handoffNet() : null;
    }
    this._passWasBusy = busy;
    if (this._passStarted && this._passKind === 'nose' && !this._passNet && this._leashBusy()) {     // the nose route's second leg: that net is the pass's
      const drv = this._d.player.leashDriver;
      this._passNet = typeof drv.handoffNet === 'function' ? drv.handoffNet() : null;
    }
  }

  /**
   * @private The leash asks (`tripLeashRefuses`) whether this catch may start one. Before the shown pass has begun: yes (the first
   * leash is the pass). After it: only the pass's own, i.e. the nose route's second leg (its net is unknown until that leash runs, and
   * no other catch can be at the nose while a daughter flies the nose route) or the net whose leash began the pass (a retry after a
   * decline). A direct carry's pass has no leash: a catch at the nose that the ship could not turn for while she flew waits for the
   * trip's unflown look.
   * @returns {boolean} true = refuse
   */
  leashRefused(net) {
    if (!this._profile || !this._passStarted) return false;
    if (this._passKind === 'radial') return true;
    return !!this._passNet && net !== this._passNet;
  }

  /**
   * @private After the shown pass has started and is done (no carry, no leash), one catch is handed to a tip without flying every
   * CARRY.CHECK_S while play remains (the bags appear and melt). A catch on the nose goes first; while one waits (it fits and the
   * leash cannot take it) no rack catch takes any tip, so the last free tip is always its.
   */
  _unflownStep() {
    if (this._leashBusy()) return;
    this._deliverOneUnflown();
  }

  /**
   * @private One unflown delivery, the nose catch first. With a deliverable nose catch waiting and no free tip for it, nothing else goes.
   * @returns {boolean} a catch was delivered
   */
  _deliverOneUnflown() {
    const drv = this._d.player && this._d.player.leashDriver;
    const am = this._d.armManager;
    if (drv && typeof drv.noseCatchForUnflown === 'function' && drv.noseCatchForUnflown()) {
      const r = typeof drv.deliverNoseCatchUnflown === 'function' ? drv.deliverNoseCatchUnflown() : null;
      if (r) { this._noteDelivered(); return true; }
      return false;
    }
    if (am && typeof am.deliverUnflown === 'function'
        && am.deliverUnflown({ said: this._carrySaid, say: (text) => this._say(text, { _keep: true }) })) {
      this._noteDelivered();
      return true;
    }
    return false;
  }

  /**
   * @private A bag on a tip lowers the radiators (the ship retargets the slew to the band row on its next frame, and nothing raises
   * them again). The sweep melts each bag the moment it is stowed, long before that frame, so the next catch would be judged at the
   * angle the radiators had with the tips empty. After each delivery the ship's own rule runs now (`_updateFlower(0)` moves nothing:
   * no step, no billing); the radiators are then judged where the bags that have been on the tips hold them.
   */
  _radiatorsFollowBag() {
    const p = this._d.player;
    if (p && typeof p._updateFlower === 'function') p._updateFlower(0);
  }

  /** @private Count it, and note what the tip holds (the melt line names it after the body is gone). */
  _noteDelivered() {
    this._unflown++;
    this._noteTips();
  }

  /**
   * @private The profile is over. The shown pass (a daughter's carry or the leash) holds the end, up to CARRY.FINISH_GRACE_S past P; at
   * that bound daughter carries are aborted, and a leash still running is left (it latches after arrival).
   * @returns {boolean} true = keep holding
   */
  _endHold() {
    if (!this._passBusy()) return false;
    if (this._overS < Constants.CARRY.FINISH_GRACE_S) return true;
    const am = this._d.armManager;
    if (am && typeof am.abortAllCarries === 'function') {
      // A daughter aborted mid-carry snaps docked, and the piece she carried jumps from the carry to her rack; the arm loop writes
      // its scene position at the end of the frame, so the trip ends one tick LATER (as after the last profile step above): a
      // piece the arrival lets go in this tick would leave from the carry position, not its seat.
      if (am.abortAllCarries('trip cap') > 0) return true;
    }
    return false;
  }

  /**
   * @private The end sweep, before `_end()` (melting still on): repeat { finish every melt in progress; deliver the nose catch, then every
   * rack catch that qualifies, unflown } until a round changes nothing (at most catches + 4 rounds). Every catch that qualifies ends
   * melted; the rest stay where they are, their lines said once. One line says what the daughters did on the way. Never on `abort()`.
   */
  _endSweep() {
    const p = this._d.player;
    const tc = p && p.tipCargo;
    const am = this._d.armManager;
    const drv = p && p.leashDriver;
    // A leash left running at the grace bound has chosen its tip and nothing reserves it: keep the sweep's deliveries off it
    const lt = drv && typeof drv.handoffTip === 'function' ? drv.handoffTip() : -1;
    const held = tc && lt >= 0 && typeof tc.reserve === 'function' ? tc.reserve(lt) : false;
    let catches = 4;
    for (const a of (am && am.arms) || []) if (a && Array.isArray(a.heldCatches)) catches += a.heldCatches.length;
    for (let round = 0; round < catches; round++) {
      let changed = 0;
      if (tc && typeof tc.finishMelts === 'function') changed += tc.finishMelts();
      for (let k = 0; k < catches && this._deliverOneUnflown(); k++) { changed++; this._radiatorsFollowBag(); }
      if (!changed) break;
    }
    if (held && typeof tc.unreserve === 'function') tc.unreserve(lt);
    const n = this._unflown;
    if (n > 0) this._say(`On the way the daughters handed ${n} ${n === 1 ? 'catch' : 'catches'} to the furnaces.`, { _keep: true, _result: true });   // a result (t14 P)
  }

  /** A leash hand-off or a carry runs: the world clock drops to TRIP.HANDOFF_RATE. */
  clockSlow() {
    if (this._phase !== 'burn') return false;
    if (this._carryBusy()) return true;
    const drv = this._d.player && this._d.player.leashDriver;
    return !!(drv && drv.busy);
  }

  /**
   * @private Bill TRIP.DV_MPS of gas once per trip, spread over the first TRIP.MIN_REAL_S of the burn (never shorter), with the ship's
   * own Δv -> gas conversion (`player.billBurnGas`, the one `applyCartesianImpulse` uses). A tank with less is drained and the trip
   * still arrives (`gasShort`). No battery is drawn and the orbit is not touched: this is not an impulse.
   */
  _billGas() {
    const T = Constants.TRIP;
    const want = T.DV_MPS * Math.min(1, this._litS / Math.max(1e-6, T.MIN_REAL_S));      // by the push really made, not the clock
    const chunk = want - this._billedDv;
    if (!(chunk > 0)) return;
    this._billedDv = want;
    const p = this._d.player;
    if (!p || typeof p.billBurnGas !== 'function') return;
    const paid = p.billBurnGas(chunk);
    if (paid < 1 - 1e-9) this._gasShort = true;
  }

  _tipCount() {
    const tc = this._d.player && this._d.player.tipCargo;
    return tc && typeof tc.count === 'function' ? tc.count() : 0;
  }

  /** @private A nose catch is waiting that can still move to a tip (cached 0.25 s: it reads reach geometry). */
  _noseWaiting(force = false) {
    const f = this._d.noseWaiting;
    if (typeof f !== 'function') return false;
    if (force || this._noseAgeS >= 0.25) {
      this._noseAgeS = 0;
      this._noseCached = !!f();
    }
    return this._noseCached;
  }

  /** @private What each tip bag holds, so the melt line can name it after the body is gone. */
  _noteTips() {
    const tc = this._d.player && this._d.player.tipCargo;
    const describe = this._d.describe || describeCatch;
    if (!tc || typeof tc.debrisAt !== 'function') return;
    for (let i = 0; i < 4; i++) {
      const d = tc.debrisAt(i);
      if (d && d.id !== undefined && !this._desc.has(d.id)) this._desc.set(d.id, describe(d) || '');
    }
  }

  _onProcessed(e) {
    if (this._phase !== 'burn' || !e || e.source !== 'tip' || e.digested !== true) return;
    this.melted++;
    const what = this._desc.get(e.debrisId) || '';
    this._desc.delete(e.debrisId);
    this._say(meltLine(e.tipIndex >= 0 ? e.tipIndex : 0, what), { _keep: true, _result: true });   // a result (t14 P)
  }

  /** @private Settle the gas, say it, stop the plume and the hold, then run the callback. */
  _end() {
    let line;
    this._workEnd(true);          // the burn has played out, so every part the furnaces started is finished (the work is planned to fit)
    if (this._profile) {
      // She lands exactly on the field's height (circular), the registry records the arrival (it lays the field out at the mission
      // start, not here), the leg is kept for the caller: the days of the whole burn, pauses included, and the gas billed for the
      // time the engine pushed (not the profile's, when her nose was off).
      this._applyProfile(1);
      this.lastLeg = { fieldId: this._field.id, altKm: this._field.altKm, days: this._flownDays(), gasKg: this._billedKg,
        // route-1101 lane S2: where she left from and the profile's height samples, for the station node gap's advance (NodeDrift.gapChangeOverLeg)
        fromKm: this._profile.fromKm, samples: this._profile.samples };
      if (this._profile.storm) this.lastLeg.storm = this._profile.storm;   // plan sky-1116: a storm inside the trip, for the landing line (GameFlowManager._reportStormLeg)
      if (this._d.fields) {
        // plan route-1109 lane D, Locked 4: her own trip to a satellite brings her back to the satellites' plane (the tilt was flown in the profile), so the
        // registry forgets the node she gave up. It is read BEFORE `arrive` clears it and handed on with the leg: the station gap takes it back
        // (`GameFlowManager._advanceStationGap`).
        const f = this._d.fields;
        const satOff = isSatelliteTarget(this._field) && typeof f.satNodeGapDeg === 'function' ? f.satNodeGapDeg() : 0;
        if (isFreeTarget(this._field)) f.arrive(this._field.id, { altKm: this._field.altKm });      // the free place needs its height
        else f.arrive(this._field.id);
        if (Number.isFinite(satOff) && satOff !== 0) this.lastLeg.satOffsetDeg = satOff;
      }
      line = this._gasShort ? TRIP_LINES.ARRIVED_LAST_GAS
        : (this._readyLines && this._readyLines.arrived) || tripArrivedLine(this._field);
    } else {
      // Gas not billed yet (a frame that ended it early) is billed now: exactly one trip's worth.
      const rest = Constants.TRIP.DV_MPS - this._billedDv;
      if (rest > 1e-9) {
        this._billedDv = Constants.TRIP.DV_MPS;
        const p = this._d.player;
        if (p && typeof p.billBurnGas === 'function' && p.billBurnGas(rest) < 1 - 1e-9) this._gasShort = true;
      }
      line = this._gasShort ? TRIP_LINES.ARRIVED_LAST_GAS : TRIP_LINES.ARRIVED;
    }
    const cb = this._onArrive;
    this._onArrive = null;
    this._finish();             // idle and no longer "burning" BEFORE the mission starts (the field spawns, melting is off)
    this._say(line, { _keep: true });
    if (cb) cb();
  }

  _finish() {
    this._workEnd(false);         // an abort, a trip that stays, a reset: no more is melted (a no-op after `_end`)
    this._phase = 'idle';
    this._field = null;
    this._readyPlan = null;
    this._readyLines = null;
    this._profile = null;
    this._dep = null;
    this._callSat = null;
    if (_burning === this) _burning = null;
    this._endIonStartup();
    const amF = this._d.armManager;
    if (amF && typeof amF.setTripPhase === 'function') amF.setTripPhase(null);      // carries are a mission thing again
    if (this._offProcessed) { this._offProcessed(); this._offProcessed = null; }
    const ap = this._d.autopilot;
    if (ap && typeof ap.releasePrograde === 'function') ap.releasePrograde();
    const p = this._d.player;
    if (p && typeof p.setActiveThrustDirection === 'function') p.setActiveThrustDirection(PLUME_OFF);
    this._desc.clear();
  }

  /** @private */
  _say(text, tag) {
    this._bus.emit(Events.COMMS_MESSAGE, { text, priority: 'info', ...tag });
  }
}

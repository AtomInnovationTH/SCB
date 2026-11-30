/**
 * GameFlowManager.js — Manages game state transitions, event wiring,
 * save/load orchestration, and all game flow logic.
 * @module systems/GameFlowManager
 */

import * as THREE from 'three';
import { Constants } from '../core/Constants.js';
import { eventBus } from '../core/EventBus.js';
import { Events } from '../core/Events.js';
import { gameState, GameStates } from '../core/GameState.js';
import { getMissionProgress, isGuidedChapterNumber, missionName } from '../core/missionProgress.js';
import timerManager from './TimerManager.js';
import { isTrainingNow } from './TrainingHintGate.js';
import { TimeAuthority } from './TimeAuthority.js';
import { gasAccess, bestTool, toolDef, toolFits, createJob, advanceJob, jobMovedKg } from './GasJobs.js';
import { CameraViews } from './CameraSystem.js';
import { scoringSystem, computeSaleValue } from './ScoringSystem.js';
import { audioSystem } from './AudioSystem.js';
import { persistenceManager } from './PersistenceManager.js';
import { powerDistribution } from './PowerDistribution.js';
import { targetSelector } from './TargetSelector.js';
import { kesslerSystem } from './KesslerSystem.js';
import { captureNetSystem } from '../entities/CaptureNet.js';
import { bigPieces, isBigPiece, pieceName, pieceNameCap, FATES } from './BigPieces.js';
import { fatePay, payLine, pieceValues } from './BigPieceValues.js';
import {
  DAY_S, HOLD_FULL_LINE, packedSizeM, partKgFor, partKgSmall, meltPartKg, pieceType, planBurn, valuesAtCatch, meltAccount, metalListedCrPerKg, tripLine, tooShortLine, noFurnaceLine, noAbleFurnaceLine, tipCanMelt,
} from './BigMelt.js';
import { lifetimeYears, dragAreaM2, sailLifeYears } from './OrbitLifetime.js';
import { FREE_ID } from './FieldRegistry.js';
import { dossierSystem } from './DossierSystem.js';
import { DebrisField } from '../entities/DebrisField.js';
import { activeResupplySatellite } from '../entities/ResupplySatellite.js';
import { trawlManager } from './TrawlManager.js';
import { openingDance } from './OpeningDance.js';
import { orbitToSceneCartesian, reseatOrbitFromScene } from '../entities/OrbitalMechanics.js';
import { computeStartOrbit } from './startOrbitMath.js';
import { gameClock, gameEarthAngleRad, earthAngleRad } from './GameDate.js';   // Reality 7: her start orbit is aimed with Earth's turn angle at the game date
import { getLanguage, isSupportedLanguage } from '../core/Languages.js';   // route-1109 lane C: a save's own start city (startLang)
import { regimeFromStartOrbit } from '../entities/CatalogConverter.js';
import { settingsManager } from './SettingsManager.js';
import { TransferTrip, isSatelliteTarget } from './TransferTrip.js';
import { initialGapDeg, gapChangeOverLeg, isLinedUp, stationFieldId, wrapDeg, stationInOwnPlane, stationOrbit, cityStation, cityStationKey } from './NodeDrift.js'; import { finishBurn, finishReserve, planeAfterFinish, tiltBackNote } from './RouteCost.js';     // route-1101 lane S2: the station node gap; route-1106 lane S4: the finish burn to the station's plane (one line: test-CodexAdr2026 pins GameFlowManager line numbers)
import { WAIT_ID } from './WhereNextRows.js';
import {
  postFirstJob, postRemovalJob, postPressJob, postInsurerJob, postPartJob, isJobPiece, jobMember, bodyMassKg, bountyPayLine, removalPayLine, jobPayCr, jobPartPayCr,
  jobSupplementCr, insurerPayLine, partTakenLine, partPayCr, insurerRows, nextRemovalTier, pressDue, insurerDue, partDue, recordPosted, recordClosed, newBoardState,
  boardToSave as jobBoardToSave, toSave as jobToSave, boardFromSave as jobBoardFromSave, JOBS, partGoesByCapsule, capsulesMassKg, capsuleMassKg, capsuleCanDrop, capsulePriceCr, capsuleDropLine, capsuleTooHighLine,
} from './JobsBoard.js';
import { buildWhereNextRows, STAY_ID, CALL_ID, PUSH_KIND, PUSH_PREFIX, EXTRA_PREFIX, OPEN_LINE, MID_OPEN_LINE, BERTH_LINE, BERTH_MISSION_LINE, STUCK_CALL_LINE, kgText, daysText } from './WhereNextRows.js';
import { salvageGasKg, coldGasKgToPool, coldGasPoolToKg, engineGasKg } from './ResourceSystem.js';
import { realThrustN, readyPlan, tripDragAreaM2 } from './TripProfile.js';
import { shipFramePos } from './RoutePlanner.js';
import { suggestCargoArm } from './CoMCalculator.js';
import { shipWear } from './ShipWear.js';
import { UPGRADES } from '../ui/ShopScreen.js';
import { upgradePrereqsMet, upgradeCostNow } from '../ui/shopGating.js';
import { cityLabels } from '../scene/CityLabels.js';
import { launchCameo, padFor, LAUNCH_FLASH_S } from '../scene/LaunchCameo.js';
import { ambientLaunchScheduler } from './AmbientLaunchScheduler.js';
import { VIEW_INFO_LEVELS } from '../ui/HUD.js';
import {
  resolveEffectRoute,
  RESOURCE_SYSTEM, PLAYER, ARM_MANAGER, SENSOR_EVENT, DAUGHTER_NET, DAUGHTER_NET_EFFECT_TYPE,
  KESSLER_SYSTEM, CAPTURE_NET, RUNTIME, ARM_MANAGER_EVENT, CARGO_SYSTEM,
} from './upgradeEffectRoutes.js';
import { clamp01 } from '../core/MathUtil.js';
import { massShown, formatMassBand } from './ScanMass.js';

/**
 * Shop cadence — the depot stop fires at every MISSION boundary, i.e. every
 * DEBRIS_PER_MISSION credited clears. ONE source of truth: the same number
 * ScoringSystem's mission counter and missionProgress.js divide by (never a
 * hardcoded `% 5`; archive/ladder/02-traps.md T8). Exported so test-shop-cadence
 * can pin the equality with ScoringSystem's mission length.
 */
export const SHOP_CADENCE = Constants.MISSIONS.DEBRIS_PER_MISSION;

/**
 * Where the end of a mission leads, in the words of the lines that promise it ("Clear 4 more for ..."): the resupply
 * satellite when it is the stop (flag on, floor 4 there), else "depot resupply". `self` may be a test stub without
 * `_satelliteIsTheStop`.
 * @param {object} self a GameFlowManager @returns {string}
 */
function stopWords(self) {
  return self && typeof self._satelliteIsTheStop === 'function' && self._satelliteIsTheStop() ? 'the resupply satellite' : 'depot resupply';
}

/** @private "23 years" / "1 year" for a life in years (rounded, never under a year). */
function yearsWords(y) {
  const n = Math.max(1, Math.round(y));
  return `${n} ${n === 1 ? 'year' : 'years'}`;
}

/** The boot trickle's last line ("Sensor array calibrating...") is at 2600 ms; a non-dance new game says its start lines after it. */
const START_LINES_AFTER_TRICKLE_MS = 2700;

/** @private "5 weeks" / "10 days" for a life in years (days under two weeks, never under a day). */
function lifeWords(years) {
  const days = Math.max(1, Math.round(years * 365.25));
  if (days < 14) return `${days} ${days === 1 ? 'day' : 'days'}`;
  const weeks = Math.round(days / 7);
  if (weeks <= 52) return `${weeks} weeks`;
  return yearsWords(years);
}

/** @private A bag let go drifts away from her at this speed (km/s: 0.5 m/s, an estimate) and is gone this many seconds later. */
const BAG_DRIFT_KMS = 0.0005;
const BAG_GONE_S = 8;
/** A kept piece never falls below this when its salvage moves into her stores (kg): a small positive floor, not a zero-mass body. */
const HELD_PIECE_MIN_KG = 0.01;
/** @private A gas job's piece must read "not aboard" this many real seconds in a row before the job ends early: a hand-off between the nose and a rack clears the pin flags for a frame or two (DECISIONS §106). */
const GAS_JOB_GONE_GRACE_S = 1.5;
/** @private P34 L3-fix3: a holder that has not reached her burn-lift pose this many real seconds after the time she needs to get there is given up on (`_meltLiftTimeout`). */
const LIFT_SETTLE_EXTRA_S = 2;

export class GameFlowManager {
  constructor() {
    /** @type {boolean} */
    this.paused = false;

    /** @type {object|null} */
    this.approachTarget = null;

    /** @type {boolean} */
    this.approachComplete = false;

    /** @type {number|null} */
    this._shopTimeoutId = null;

    /**
     * True from the WORKBENCH_STOP this manager emits (the ladder-on-gameplay depot entry, `_stopAtWorkbench`) until the
     * hub's WORKBENCH_RESUME (both drawers closed) or any exit from gameplay. `isDepotStopPending()` reads it alongside
     * the dwell timer so the mission-keyed onsets (MissionCoach, the bosses) hold through the break exactly as they held
     * through the full-screen SHOP. Never set with the ladder off.
     */
    this._workbenchBreak = false;

    /**
     * The open depot INVITATION, or null — `{ chapter, debrisCleared }` from the boundary catch that opened it.
     * In-memory only (never saved). Closed by any SHOP entry ('entered'), the next credited catch ('lapsed'; owner
     * 2026-09-04), terminal states and resetGame ('reset').
     */
    this._depotInvitation = null;

    /**
     * owner 2026-10-17, DECISIONS §26: true while the ship is "at the resupply stop" — the only time credits may be
     * spent or earned in the shop. OPENS when a mission is completed (`_onMissionBoundary`), when GAMEOVER_CONTINUE
     * sends the player to the shop, and when a save made at a mission boundary is continued. CLOSES at the next
     * credited catch, and on game over / win / menu / reset. Nothing else closes it (not the invitation's 'entered',
     * not WORKBENCH_RESUME, not SHOP_DEPLOY). Pushed to the shop through `_setResupplyStop`; read by `atResupplyStop()`.
     * In-memory: a reload re-derives it from the saved mission count.
     */
    this._atResupplyStop = false;

    /**
     * owner 2026-10-19: the burn between missions. A completed mission begins this trip instead of starting the next
     * mission at once; the mission starts (MISSION_START, the next field) when the burn ends. The station unloads
     * nothing (the tip furnaces melt the parked catches on the trip). Created in `init` once the ship exists.
     * In-memory only: a save holds no trip.
     * @type {TransferTrip}
     */
    this._trip = new TransferTrip();
    /** The boundary count a credit reached during a trip, run after the trip's mission start, or null. */
    this._deferredBoundary = null;
    /**
     * Demo mode (owner 2026-10-29; systems/DemoEnd.js): `(missionsCompleted) => boolean`, set by main.js through
     * `setDemoEndCheck` (this file does not import ShowMode). Null = never ends. The demo ends on the engines after mission 1:
     * `_demoArmed` is set by the credit that completes the mission (everything leads on as ever: the "where next" list, the
     * pick, the trip), and from then on no route starts the next mission; `_demoEnded` is the latch of Events.DEMO_END (once
     * the camera's engine swing of the first burn is over, or at once when no burn will come). `resetGame` clears both.
     */
    this._demoEndCheck = null;
    this._demoArmed = false;
    this._demoEnded = false;
    /**
     * FEATURE_FLAGS.FIELDS_BY_HEIGHT: floor 4 exists and hosts the "where next" list (main.js sets it once the list is
     * built, inside the ladder block). With the flag on and this set, a mission boundary opens the choice instead of
     * flying to `defaultNext()`; with `?ladder=0` (no floor 4) or in a rig that never wired it, `defaultNext()`.
     */
    this._whereNextOn = false;
    /**
     * The jobs board's one posting (js/systems/JobsBoard.js), or null before it is posted. Posted when the "where next" list opens after
     * mission 1; saved (`jobs`). `_jobDoneOn`: the "Done" line is on the list that is open now (shown once, then never again).
     */
    this._job = null;
    this._jobDoneOn = false;
    /**
     * The jobs board's agency job (JobsBoard.js, plan route-1101 J2 and J4): one at a time, A (the one agency job at Japan's rate) or B (the later ones
     * at NASA's ceiling). `_pressJob`: the good-press job (a company's own dead satellite, a flat pay), its own slot. `_jobState`: the counts, the
     * mission each slot last closed in and `bigPiecesRemoved` (JobsBoard.newBoardState). Posted when the list opens; saved together (`jobBoard`).
     * When a job closes and its line has been shown it is replaced by the next due one. `_removalTold` / `_pressTold`: the closed ones, for the list that
     * is open now (shown once; not saved).
     */
    this._removalJob = null;
    this._removalTold = null;
    this._pressJob = null;
    this._pressTold = null;
    /**
     * Plan route-1101 J5: the insurer's job (`_insurerJob`: its dead microsatellite handed over whole to the resupply satellite, a flat pay on top) and the station's
     * part job (`_partJob`: the melt keeps one part of its piece whole, she takes it to the station field lined up; its `aboard` is the part she carries), each its own
     * slot, saved in `jobBoard` and told once when closed (`_insurerTold`, `_partTold`) like the press job.
     */
    this._insurerJob = null;
    this._insurerTold = null;
    this._partJob = null;
    this._partTold = null;
    this._jobState = newBoardState();

    /**
     * The first INVITATION pays the first-depot floor and persists FIRST_DEPOT_VISITED, but the player has not come
     * down yet — so the first-visit framing (the REFIT drawer's RECOMMENDED starter chip) is OWED to the next
     * workbench stop. `_stopAtWorkbench` consumes it (read + clear). In-memory only: a reload between the invitation
     * and the visit loses the chip, never the credits.
     */
    this._firstVisitOwed = false;

    /**
     * The next mission's start, held while the credited catch is still sitting at the nose.
     * `{ debrisId, elapsedS, start }` or null, `start` being the continuation that fires the mission transition.
     * Only set for a PARKED credit that crosses a mission boundary with the depot invitation branch live (ladder on).
     * Released by the catch leaving the nose (see `_releaseMissionStart`) or by `update(dt)` once
     * `Constants.MISSIONS.START_AFTER_CATCH_MAX_S` game seconds have passed.
     * In-memory only: a save during the hold is as safe as any Continue (the mission number is derived from
     * `debrisCleared`; loading emits no start).
     * @type {{debrisId: number|string, elapsedS: number, start: () => void}|null}
     */
    this._pendingMissionStart = null;

    /**
     * Plan route-1130 lane B: the rows a boss adds to the "where next" list (`setExtraRowsSource`); null = none.
     * @type {{rows: Function, pick?: Function, arrived?: Function, departed?: Function, satellitesOpen?: Function}|null}
     */
    this._extra = null;

    /**
     * Seconds of running gameplay the ship has been stranded (both gas tanks empty, no way to buy a resupply —
     * mid-mission, or at the stop with too little to pay — nothing under way that could pay). Ends the run at
     * Constants.STRANDED_GRACE_S.
     * @type {number}
     */
    this._strandedS = 0;
    /**
     * This stranded spell has already been offered the call to the resupply satellite (the line was said and the list
     * opened, or she was choosing). Declined (she picked Stay), the countdown runs as usual. Cleared when the spell
     * ends and on a new run.
     * @type {boolean}
     */
    this._callOffered = false;

    /** @type {number|null} Timer for delayed score-group HUD activation in ORBITAL_VIEW */
    this._scoreGroupTimer = null;

    /** @type {object|null} */
    this._refs = null;

    /** @type {boolean} Guard: elevator contract win already triggered */
    this._elevatorWinTriggered = false;

    /** @type {boolean} Guard against duplicate GAME_WIN handling */
    this._winTriggered = false;

    /** @type {boolean} Tracks wireframe assessment state */
    this._wireframeAssessed = false;

    /** @type {boolean} First ORBITAL_VIEW entry this game (for auto-target + opening comms) */
    this._firstOrbitalView = true;
    /** @type {boolean} Suppress the menu→sim intro zoom on the next new-game ORBITAL_VIEW entry (set when the player
     *  SKIPS the menu departure — MENU_START { skipped:true }). Consumed once, then reset. */
    this._suppressIntroZoom = false;
    /** @type {Set<string>} One-shot comms already sent this game */
    this._firstTimeComms = new Set();

    // --- Onboarding gating ---
    // Whether the OnboardingDirector pipeline is running (gates the opening comms below). Target acquisition belongs
    // to AutoLockController from the first frame.
    /** @type {boolean} */
    this._onboardingRunning = false;
    eventBus.on(Events.ONBOARDING_STARTED, () => {
      this._onboardingRunning = true;
    });
    eventBus.on(Events.ONBOARDING_COMPLETE, () => {
      this._onboardingRunning = false;
    });
    if (Events.GAME_RESET) {
      eventBus.on(Events.GAME_RESET, () => {
        this._onboardingRunning = false;
      });
    }
  }

  /**
   * Initialize with references to required game systems and entities.
   * Must be called after all systems are created in init().
   *
   * Remaining _refs (11):
   *   Core:     player, debrisField, armManager, cameraSystem
   *   Screens:  shopScreen (_hasUpgrade, saveGame)
   *   Systems:  resourceSystem, cargoSystem, lassoSystem, autopilotSystem, fieldRegistry, sunLight
   *
   * targetSelector, kesslerSystem and trawlManager are imported singletons (not in _refs).
   *
   * Other screens, HUD, overlays and systems listen on the EventBus, not _refs. Who listens to what:
   *   Screens:  menuScreen, gameOverScreen → GAME_STATE_CHANGE
   *             briefingScreen → GAME_STATE_CHANGE (payload.targets)
   *   UI:       hud → GAME_STATE_CHANGE + VIEW_CONFIG_CHANGE + HUD_TARGET_CLICK + PAUSE events
   *   Overlays: targetReticle, navSphere, dockingReticle, orbitMFD
   *             → VIEW_CONFIG_CHANGE / GAME_STATE_CHANGE / HUD_TARGET_CLICK
   *             debrisWireframe → TARGET_SELECTED/CLEARED + GAME_RESET + DEBRIS_REMOVED + WIREFRAME_ASSESSED
   *   Systems:  sensorSystem → SENSOR_UPGRADE (from applyUpgradeEffect)
   *             tutorialSystem → GAME_STATE_CHANGE + PERSISTENCE_LOADED
   *             commsSystem → GAME_STATE_CHANGE + COMMS_SEND + GAME_RESET
   *             inputManager → ARM_RETURNED + ARM_EXPENDED
   *             subsystemEvents → PERSISTENCE_LOADED + PERSISTENCE_GATHER
   *             kesslerSystem → COLLISION_GAME_OVER + GAME_RESET + GAMEOVER_CONTINUE (shield self-managed)
   *             trawlManager → GAME_STATE_CHANGE + TRAWL_START (self-managed toggle + auto-start)
   *
   * @param {object} refs
   */
  init(refs) {
    this._refs = refs;
    this._syncTripDeps();
    this._bindBigPieces();   // the ledger reads the holders (nets, racks) through these
    // The real game starts mid-mission: the shop's trade gate is closed until the first completed mission (a shop
    // that was never told stays permissive, so bare test rigs are unaffected).
    this._setResupplyStop(false);
    // Plan hold-mass-1106: the hold's weight is part of her mass (ArmManager.getMassBudget reads it through this source: the
    // metal in the hold and the part kept for the station). Guarded: a mock arm manager may lack the setter.
    if (refs && refs.armManager && typeof refs.armManager.setHoldMassSource === 'function') {
      refs.armManager.setHoldMassSource(() => this.holdMassKg());
    }
  }

  /**
   * Is the ship at the resupply stop right now (a completed mission, or the game-over shop, and no credited catch
   * since)? The shop's trade gate and the REFIT chips read this through the shop's pushed flag.
   * @returns {boolean}
   */
  atResupplyStop() {
    return this._atResupplyStop;
  }

  /**
   * Is `count` credited clears exactly a completed mission (a positive multiple of the mission length)? The same
   * pure getMissionProgress pairing `_startMissionAfterCredit` uses — no second modulo.
   * @param {number} count
   * @returns {boolean}
   * @private
   */
  _isMissionBoundaryCount(count) {
    const { perMission, debrisUntilShop } = getMissionProgress(count);
    return count > 0 && debrisUntilShop === perMission;
  }

  /**
   * The ONE writer of the resupply-stop state: the flag here plus the guarded push to the shop
   * (many test rigs have no shop or a stub without the setter).
   * @param {boolean} open
   * @private
   */
  _setResupplyStop(open) {
    this._atResupplyStop = !!open;
    const shop = this._refs && this._refs.shopScreen;
    if (shop && typeof shop.setResupplyStop === 'function') shop.setResupplyStop(this._atResupplyStop);
    this._pushTradeWording();
  }

  /** Demo mode: main.js hands in the end test (`(missionsCompleted) => boolean`; DemoEnd.shouldEndDemo with the live switch). */
  setDemoEndCheck(fn) { this._demoEndCheck = typeof fn === 'function' ? fn : null; }

  /** @returns {boolean} true once the demo has ended in this run (the latch) */
  isDemoEnded() { return this._demoEnded === true; }

  /**
   * @private Has this save already ended the demo? (CONTINUE only.) Latches and emits Events.DEMO_END once, `immediate`: the
   * card opens at once; true on every later call until `resetGame`.
   * @param {number} debrisCount gameState.debrisCleared
   * @returns {boolean}
   */
  _demoEndReached(debrisCount) {
    if (this._demoEnded) return true;
    if (!this._demoCheck(debrisCount)) return false;
    this._demoFire(debrisCount, true);
    return true;
  }

  /** @private Does the demo-end check say this count is the end? (false with no check wired, or when it throws) */
  _demoCheck(debrisCount) {
    if (!this._demoEndCheck) return false;
    const { missionsCompleted } = getMissionProgress(debrisCount);
    try { return !!this._demoEndCheck(missionsCompleted); } catch (_) { return false; }
  }

  /**
   * @private The credit that completes the demo's last mission arms the end: from now no route starts the next mission
   * (`_demoStart`), and the first burn's engine swing opens the card (`_demoWatchBurn`).
   * @param {number} debrisCount gameState.debrisCleared at the boundary
   */
  _demoArm(debrisCount) {
    if (this._demoArmed) return;
    if (this._demoCheck(debrisCount)) this._demoArmed = true;
  }

  /**
   * @private Emit Events.DEMO_END once. Clears every held start (nothing leads on from here).
   * @param {number} [debrisCount]
   * @param {boolean} [immediate] the card opens at once (a CONTINUE, or no burn will come)
   */
  _demoFire(debrisCount, immediate) {
    if (this._demoEnded) return;
    this._demoArmed = true;
    this._demoEnded = true;
    this._pendingMissionStart = null;
    this._deferredBoundary = null;
    const dc = Number.isFinite(debrisCount) ? debrisCount : gameState.debrisCleared;
    eventBus.emit(Events.DEMO_END, { mission: getMissionProgress(dc).missionsCompleted, debrisCleared: dc, immediate: immediate === true });
  }

  /**
   * @private Once armed, the mission start every route holds (the pick, the trip's arrival, a Stay, a pick that cannot go) is
   * replaced by the end: the card opens at once. Unarmed it hands `start` back unchanged.
   * @param {() => void} start
   * @returns {() => void}
   */
  _demoStart(start) {
    if (!this._demoArmed) return start;
    return () => { this._demoFire(undefined, true); };
  }

  /**
   * @private Armed, the first burn ends the demo: the first frame the engines are lit and the camera's swing behind her is
   * over (the moment the range map shows again, RangeMap._decide); the card follows after Events.DEMO_END's delay.
   */
  _demoWatchBurn() {
    if (!this._demoArmed || this._demoEnded) return;
    const t = this._trip;
    if (!t.isBurning() || t.lighting()) return;
    const cam = this._refs && this._refs.cameraSystem;
    if (cam && typeof cam.isIonStartupActive === 'function' && cam.isIonStartupActive()) return;
    this._demoFire(undefined, false);
  }

  /**
   * FEATURE_FLAGS.FIELDS_BY_HEIGHT, DECISIONS §33 row 7: is the resupply SATELLITE where buying happens? True with the
   * flag on AND floor 4 there to ask on (the "where next" list: with `?ladder=0` there is no list, so no satellite to fly
   * to and the stop after every mission stays). Read live (the flags are flipped per rig).
   * @returns {boolean}
   * @private
   */
  _satelliteIsTheStop() {
    const reg = this._refs && this._refs.fieldRegistry;
    return !!(reg && typeof reg.isOn === 'function' && reg.isOn() && this._whereNextOn);
  }

  /** @private Tell the shop which place its trade refusal names (the stop after a mission, or the satellite). Guarded: many rigs have none. */
  _pushTradeWording() {
    const shop = this._refs && this._refs.shopScreen;
    if (shop && typeof shop.setSatelliteStop === 'function') shop.setSatelliteStop(this._satelliteIsTheStop());
  }

  applyViewConfig() {
    const { cameraSystem } = this._refs;
    const view = cameraSystem ? cameraSystem.getView() : 'CHASE';
    const config = VIEW_INFO_LEVELS[view] || VIEW_INFO_LEVELS.CHASE;
    eventBus.emit(Events.VIEW_CONFIG_CHANGE, config);
  }

  /**
   * Transition to a new game state, managing UI visibility.
   * @param {string} state - Target GameState
   * @param {*} [payload] - Optional data
   */
  transitionToState(state, payload) {
    const {
      cameraSystem, debrisField, player,
    } = this._refs;
    const from = gameState.currentState;

    // With the ladder on, GAMEPLAY never enters the SHOP GameState: every gameplay caller (the chapter 1–3 boundary
    // dwell, the B key, the glass STORE chip, any legacy timer) is redirected into the WORKBENCH BREAK (the hub rides
    // the player down and opens the REFIT drawer). GAME_OVER → SHOP continue, or ladder off → the plain flip below.
    if (state === GameStates.SHOP && this._ladderOn() && gameState.isGameplay()) {
      this._stopAtWorkbench(false);
      return;
    }
    // The break is a GAMEPLAY condition: any exit from gameplay (GAME_OVER / WIN / the pause menu's MENU) ends it;
    // nothing may stay pending into the next run.
    if (state === GameStates.GAME_OVER || state === GameStates.WIN || state === GameStates.MENU) {
      this._workbenchBreak = false;
      this._setResupplyStop(false);   // game over / win / menu end the stop
      this._trip.abort();             // a trip belongs to the run that just ended (the mission is NOT started)
      this._deferredBoundary = null;
      this._clearBerth();             // nor does a berth at the resupply satellite
    }

    // First-depot visit signal, computed BEFORE the flag is persisted (the write below would flip it to true before
    // ShopScreen reads storage in its own GAME_STATE_CHANGE handler).
    let firstDepotVisit = false;

    if (state === GameStates.GAME_OVER || state === GameStates.WIN) {
      if (this._shopTimeoutId) { timerManager.clear(this._shopTimeoutId); this._shopTimeoutId = null; }
      this._closeDepotInvitation('reset');
      this._pendingMissionStart = null;   // a held start belongs to the run that just ended
    }

    if (from === state && state === GameStates.MENU) {
      gameState.currentState = GameStates.MENU;
    } else if (from !== state) {
      const valid = gameState.setState(state, payload);
      if (!valid) {
        console.warn(`[GameFlow] Rejected transition: ${from} → ${state}`);
        return; // Don't force invalid transitions
      }
    }

    switch (state) {
      case GameStates.MENU:
        this.paused = false;
        break;

      case GameStates.BRIEFING: {
        // BriefingScreen receives targets via GAME_STATE_CHANGE payload
        const targets = debrisField.getTargetList(player.getOrbitalElements());
        payload = { targets, playerOrbit: player.getOrbitalElements() };
        break;
      }

      case GameStates.ORBITAL_VIEW:
        this.applyViewConfig();
        this.approachTarget = null;
        this.approachComplete = false;

        // Score-group HUD panel activates after a short delay. Gated on _firstOrbitalView so the timer runs once, on the
        // first ORBITAL_VIEW entry of a new game: no duplicate timers on SHOP → ORBITAL_VIEW returns, no re-fire on
        // saved-game continues (MENU_CONTINUE sets _firstOrbitalView = false and emits HUD_GROUP_ACTIVATE directly).
        if (this._firstOrbitalView) {
          // Menu→sim intro settle: chase offset starts scaled and eases into formation. Skipped under reduced motion
          // or when the player skipped the menu departure (scale stays 1.0).
          const reduced = this._prefersReducedMotion();
          if (cameraSystem) {
            if (reduced || this._suppressIntroZoom) {
              cameraSystem.skipIntroZoom();
            } else {
              cameraSystem.startIntroZoom();
            }
          }
          this._suppressIntroZoom = false;

          // Comms boot trickle during the ~1.5-2 s settle, staggered. owner=this for grouped teardown; inner guards
          // no-op on state change. "EVA crew clear." lands first: the astronaut cleared the hull, which UNLOCKS the
          // power-up (the start lines then read as the result). Tagged _onboarding so it passes the tier-0 suppression
          // gate (raw HOUSTON lines are muted at tier 0).
          timerManager.setTimeout(() => {
            eventBus.emit(Events.COMMS_MESSAGE, {
              source: 'HOUSTON', channel: 'CMD', priority: 'info',
              text: 'EVA crew clear.', _onboarding: true,
            });
          }, 300, { owner: this });
          timerManager.setTimeout(() => {
            eventBus.emit(Events.COMMS_OPENED);
            eventBus.emit(Events.COMMS_MESSAGE, {
              source: 'SYSTEM', channel: 'CMD', priority: 'info',
              text: 'Comm link online',
            });
          }, 800, { owner: this });
          timerManager.setTimeout(() => {
            // "Systems coming alive" flavor ONLY. The telemetry call-out belongs to the Director's `handshake` beat
            // (~1.3 s later): do NOT add a telemetry clause here or two near-identical lines stack in the comms panel.
            eventBus.emit(Events.COMMS_MESSAGE, {
              source: 'HOUSTON', channel: 'CMD', priority: 'info',
              text: 'Comms are up, Cowboy. Loud and clear.', _onboarding: true,
            });
          }, 1700, { owner: this });
          timerManager.setTimeout(() => {
            eventBus.emit(Events.COMMS_MESSAGE, {
              source: 'SYSTEM', channel: 'CMD', priority: 'info',
              text: 'Sensor array calibrating...',
            });
          }, 2600, { owner: this });

          // Score-group HUD panel powers on during the settle, overlapping the camera easing into formation.
          if (this._scoreGroupTimer !== null) timerManager.clear(this._scoreGroupTimer);
          this._scoreGroupTimer = timerManager.setTimeout(() => {
            this._scoreGroupTimer = null;
            eventBus.emit(Events.HUD_GROUP_ACTIVATE, { group: 'score' });
          }, 2000, { owner: this });
        }

        break;

      case GameStates.APPROACH:
        this.applyViewConfig();
        if (this.approachTarget && cameraSystem) {
          const targetCart = orbitToSceneCartesian(this.approachTarget.orbit);
          const targetPos = new THREE.Vector3(targetCart.position.x, targetCart.position.y, targetCart.position.z);
          cameraSystem.setLockTarget(targetPos);
        }
        break;

      case GameStates.INTERACTION:
        this.applyViewConfig();
        break;

      case GameStates.SHOP:
        // The first-visit floor is paid at the resupply stop only (a mid-mission look at the full-screen shop pays
        // nothing — the first invitation pays it, and the framing is owed to the next stop).
        firstDepotVisit = this._atResupplyStop ? this._applyFirstDepotFloor() : false;
        // Any depot entry (the doorway, the B key, the iPad chip) takes the open invitation up — the notch glow ends.
        this._closeDepotInvitation('entered');
        break;

      case GameStates.GAME_OVER:
        // The ONLY save that carries the game-over flag; menu CONTINUE reads it
        this.saveGame({ gameOver: true }); // Persist progress before game over
        break;

      case GameStates.WIN:
        this.saveGame(); // Persist final score on victory
        break;
    }

    eventBus.emit(Events.GAME_STATE_CHANGE, { from, to: state, payload, firstDepotVisit });

    console.log(`[GameState] ${from} → ${state}`);
  }

  setupEventHandlers() {
    const {
      debrisField, player, armManager, cameraSystem,
      resourceSystem,
      shopScreen,
    } = this._refs;

    // --- Menu events ---

    // Menu → Start (skip briefing, go straight to orbital gameplay)
    eventBus.on(Events.MENU_START, (data) => {
      // keepOpeningDance is inferred HERE: at MENU_START "a dance is running" means "the bind below takes it over", so
      // resetGame must not land it on endState. It must NOT be a bare `true`: on a flag-off, reduced-motion or ?shot
      // boot no dance runs, and resetGame is the ONLY production endState call (true there booted the daughters
      // stowed at α 0 instead of the one open pose). Without the dance the start lines wait for the boot trickle
      // below (EVA crew clear, Comms are up ...) so they are the last lines before the first action; with it, comms
      // is held until the hand-over.
      const danceRuns = openingDance.isActive();
      this.resetGame({ keepOpeningDance: danceRuns, newGame: true, deferStartLine: !danceRuns, armNow: true });
      if (!danceRuns) {
        timerManager.setTimeout(() => { openingDance.postStartLine(); }, START_LINES_AFTER_TRICKLE_MS, { owner: this });
      }
      // If the player SKIPPED the menu departure, suppress the sim intro zoom too. Set AFTER resetGame(), which clears
      // the flag.
      this._suppressIntroZoom = !!(data && data.skipped);
      this._applyStartLocation();   // place ground track over the player's home region
      this._stageOpeningLight();    // fresh M1 spawn opens sunlit (new-game paths only)
      gameState.currentState = GameStates.MENU; // Allow transition from MENU
      persistenceManager.backupSave(); // back up before New Game clears it
      persistenceManager.deleteSave(); // New Game clears any existing save
      // The sim ship joins the unfold HERE: after resetGame() (whose snapFlowerToStow / furl reset just ran), in the
      // same tick, so no frame draws a deployed ship after the cut. A skipped menu still starts the game side from the
      // cut-time state (2.70 s). With no dance running (?shot / harness, reduced motion, flag off) resetGame() already
      // landed the ship on openingDance.endState().
      if (openingDance.isActive()) {
        openingDance.advanceClockToCutTime();
        openingDance.bindShip(this._refs.player);
      }
      this.transitionToState(GameStates.ORBITAL_VIEW);
    });

    // Menu → Fast Start (LEGACY / reserved hook, 2026-07 menu overhaul).
    // The KeyF "fast start" shortcut was removed from MenuScreen — no emitter
    // remains for MENU_FAST_START. This handler is kept as a reserved hook
    // (matching the codebase convention of retaining unused Events constants,
    // e.g. PERSISTENCE_SAVED) and is MENU_START above without its opening-dance, start-line and intro-zoom handling.
    eventBus.on(Events.MENU_FAST_START, () => {
      // NOT keepOpeningDance: unlike MENU_START this reserved hook never binds
      // the sim ship to the dance, so it must land on the finished pose.
      this.resetGame({ newGame: true });
      this._applyStartLocation();   // place ground track over the player's home region
      this._stageOpeningLight();    // fresh M1 spawn opens sunlit (new-game paths only)
      gameState.currentState = GameStates.MENU;
      persistenceManager.backupSave(); // back up before New Game clears it
      persistenceManager.deleteSave(); // New Game clears any existing save
      this.transitionToState(GameStates.ORBITAL_VIEW);
    });

    // Menu → Continue (load saved game)
    eventBus.on(Events.MENU_CONTINUE, () => {
      const save = persistenceManager.load();
      if (!save) {
        eventBus.emit(Events.MENU_START);
        return;
      }
      audioSystem.init();
      audioSystem.resume();

      // Clean slate first, then restore saved progression (the start lines wait for the saved field)
      this.resetGame({ deferStartLine: true });
      gameClock.reset();   // a Continue wakes at the save's own date: no carry from the menu's no-date clock
      // route-1109 lane C (owner 2026-11-09): the orbit, station and field plane follow the SAVE's start city, not the language set now;
      // a save without a supported code (an old one) uses the settings language and its next save writes the code.
      // Reality 7: over that city at the SAVE's game date (a save with none: the clock's now).
      const saveDateMs = Number.isFinite(save.skyStartMs)
        ? save.skyStartMs + (Number.isFinite(save.shipDays) && save.shipDays > 0 ? save.shipDays : 0) * 86400000
        : undefined;
      this._applyStartLocation(isSupportedLanguage(save.startLang) ? getLanguage(save.startLang) : null, saveDateMs);
      gameState.currentState = GameStates.MENU; // Allow transition from MENU

      // Skip first-experience guidance for returning players (must be AFTER resetGame, which resets these flags)
      this._firstOrbitalView = false;
      this._firstTimeComms = new Set([
        'orbital_view_opening', 'first_target',
        'first_capture', 'drift_recovery',
      ]);

      scoringSystem.restore({
        totalScore: save.totalScore,
        credits: save.credits,
        debrisCleared: save.debrisCleared,
        captureCreditsEarned: save.captureCreditsEarned,
        currentStreak: 0,
        bestStreak: save.stats?.bestStreak || 0,
        debrisByTier: save.stats?.debrisByTier || { data: 0, deorbit: 0, capture: 0 },
      });

      // Restore upgraded resource capacities and the saved gas levels (battery starts at half)
      resourceSystem.restore(save.resourceMaxes || {});

      powerDistribution.restore(save.power || null);

      shopScreen.restorePurchases(save.upgrades || []);

      if (save.contractMassKg && shopScreen) {
        shopScreen.setContractMass(save.contractMassKg);
        eventBus.emit(Events.CONTRACT_UPDATE, {
          contractMassKg: save.contractMassKg,
          targetMassKg: (Constants.ELEVATOR_CONTRACT && Constants.ELEVATOR_CONTRACT.TARGET_MASS_KG) || 10000,
        });
      }

      // Subsystem degradation trackers: SubsystemEvents self-restores via PERSISTENCE_LOADED

      // Re-apply upgrade effects (PlayerSatellite, SensorSystem, ArmManager, KesslerSystem). ResourceSystem maxes and the
      // power-infra effects (supercapUpgrade/rtgPower/powerBeaming) are already restored by resourceSystem.restore() above,
      // so { restore: true } skips their RESOURCE_SYSTEM leg (no double-counting of the cumulative +=). Non-resource legs
      // (e.g. supercapUpgrade → player MPD-cooling flag) still re-apply.
      shopScreen.forEachPurchasedUpgrade((data) => {
        this.applyUpgradeEffect(data, { restore: true });
      });

      // Restore the launch-speed dial AFTER the upgrade replay so a saved speed clamps to the restored spring tier's
      // ceiling (old saves carry no key → the clamped default stands).
      if (typeof save.launchSpeed === 'number' && this._refs.armManager) {
        this._refs.armManager.setFleetLaunchSpeed(save.launchSpeed);
      }

      // Reaction wheels: the stored spin goes back AFTER the upgrade replay has re-installed the kit (a game-over save
      // carries none: CONTINUE after it is a fresh attempt). An old save, or one without the kit, has no `wheelH`: wheels stay empty.
      if (save.gameOver !== true && Array.isArray(save.wheelH) && this._refs.player
        && typeof this._refs.player.restoreWheelState === 'function') {
        this._refs.player.restoreWheelState(save.wheelH);
      }

      // §34 row 10: the daughters' ion fuel and cold gas, back on the daughters they were saved from. AFTER resetGame's
      // armManager.reset() (ArmUnit.reset() fills both tanks) and AFTER the upgrade replay (armFuelMax can raise a full
      // tank). An old save, and a game-over save, carry none: the tanks stay full.
      if (save.gameOver !== true && Array.isArray(save.daughters) && this._refs.armManager
        && typeof this._refs.armManager.restoreSupplyState === 'function') {
        this._refs.armManager.restoreSupplyState(save.daughters);
      }

      // Rollout backfill: FIRST_DEPOT_VISITED is newer than some saves. Without this, _applyFirstDepotFloor() would fire its
      // one-time "first cleanup contract settled" credit floor on the next depot visit of every PRE-EXISTING player. A loaded
      // save with any progression (debris cleared or upgrades bought) is past its true first depot, so mark the flag seen;
      // fresh profiles start via MENU_START and still earn the bonus. With the satellite as the stop the first stop is the
      // first BERTH, and a reload before it must not mark it visited (the 600 floor still pays there); a berth marks it by
      // paying (`_applyFirstDepotFloor`).
      const pastFirstDepot = !this._satelliteIsTheStop() && ((save.debrisCleared || 0) > 0
        || (Array.isArray(save.upgrades) && save.upgrades.length > 0));
      if (pastFirstDepot && !persistenceManager.getCeremonyFlag('FIRST_DEPOT_VISITED')) {
        persistenceManager.setCeremonyFlag('FIRST_DEPOT_VISITED', true);
      }

      gameState.debrisCleared = save.debrisCleared || 0;
      gameState.score = save.totalScore || 0;

      // With the map OFF nothing else tells the field which mission this is (a load fires no MISSION_START and GAME_RESET left
      // 1): a saved mission 3 would run the mission-1 shard law, no extras, the mission-1 hide and the 2 km cull. Map ON gets
      // the number through the registry's restore below. AFTER `debrisCleared` is set (the scorer's mission number reads it).
      if (save.gameOver !== true && !(this._refs.fieldRegistry && this._refs.fieldRegistry.isOn())
          && this._refs.debrisField && typeof this._refs.debrisField.setMissionNumber === 'function') {
        this._refs.debrisField.setMissionNumber(scoringSystem.getMissionNumber());
      }

      // FIELDS_BY_HEIGHT: resetGame put her at the start altitude; with the flag on, the field the save was made in puts her
      // back at ITS height with ITS remaining pieces (DebrisField lays them out on its next update: a load fires no
      // MISSION_START). A game-over save restarts at the start field (the CONTINUE rule below).
      gameState.shipDays = Number.isFinite(save.shipDays) && save.shipDays > 0 ? save.shipDays : 0;
      // The game date's first-start day and the storm calendar's seed (SunStorms.js); an older save has neither and is stamped on first use.
      gameState.skyStartMs = Number.isFinite(save.skyStartMs) ? save.skyStartMs : null;
      gameState.skySeed = Number.isFinite(save.skySeed) ? save.skySeed : null;
      // DECISIONS §70 row 2: the stored pieces' spins (an old save has none: pieces return as they always did)
      if (this._refs.debrisField && typeof this._refs.debrisField.importStoredSpins === 'function') this._refs.debrisField.importStoredSpins(save.fieldSpins || {});
      // Ship wear (ShipWear.js): the worn parts come back; a save without it wears nothing on its first frame (wearShipDays =
      // shipDays). ResourceSystem.restore (above) set the wings to 1: they start at their age.
      shipWear.restore(save.shipWear, gameState.shipDays);
      // CONTINUE after a game over is a fresh attempt: all three parts new, day 0 (a spent engine could end the run again at
      // once). The game-over save below hands off to the same GAMEOVER_CONTINUE listener the in-session continue runs
      // (shipWear.reset() there, resourceSystem.reset() for the battery and wings); this is the same, so the two paths match.
      if (save.gameOver === true) shipWear.reset();
      shipWear.applyToResources(resourceSystem);
      if (save.gameOver !== true && this._refs.fieldRegistry && this._refs.fieldRegistry.isOn()) {
        // The scorer's own UNCAPPED mission number (the one MISSION_START carries and the registry's `at` follows); the arc's
        // `missionNum` stops at 12, so past 60 catches a boundary save would never look owed.
        this._refs.fieldRegistry.restore(save.fields, { missionNumber: scoringSystem.getMissionNumber() });
      }
      // route-1101 lane S2: the station node gap as saved; a save from before it gets its start city's gap (NodeDrift.initialGapDeg)
      gameState.stationNodeGapDeg = Number.isFinite(save.stationNodeGapDeg) ? wrapDeg(save.stationNodeGapDeg) : null;
      if (gameState.stationNodeGapDeg == null) gameState.stationNodeGapDeg = this.stationGapDeg();
      gameState.stationJoined = save.stationJoined === true && (typeof save.stationJoinedCity === 'string' ? save.stationJoinedCity : null) === cityStationKey(this._herIncDeg());   // route-1107-d2: an old save has none; a save joined at another city's object (her tilt now differs) is not joined
      // The big pieces she was still holding come back on their holders (nothing pays at load). AFTER the arms' reset and
      // the registry's restore; a game-over save carries none.
      if (save.gameOver !== true && Array.isArray(save.bigPieces)) this._restoreBigPieces(save.bigPieces);
      // The jobs board's postings and counts come back as they were (a save without the keys, or a malformed one, is "not posted yet", every count 0). An old
      // save holds only the Vespa bounty (`jobs`); its agency and press jobs are posted at the next list when due.
      const board = save.gameOver !== true ? jobBoardFromSave(save, { herIncDeg: this._herIncDeg() }) : { bounty: null, removal: null, press: null, insurer: null, part: null, state: newBoardState() };
      this._job = board.bounty;
      this._removalJob = board.removal;
      this._pressJob = board.press;
      this._insurerJob = board.insurer;
      this._partJob = board.part;
      this._jobState = board.state;
      this._removalTold = null;
      this._pressTold = null;
      this._insurerTold = null;
      this._partTold = null;
      this._jobDoneOn = false;
      // big-rules (§49 row 3): the characterising steps already paid for pieces over her catch limit come back (nothing pays at load).
      if (save.gameOver !== true) dossierSystem.restoreInspect(save.inspectPaid);
      // The hold comes back (entries only: the capacity is the upgrades' replay above). An old save has none: the hold stays.
      if (save.gameOver !== true && save.cargoHold && Array.isArray(save.cargoHold.entries)
        && this._refs.cargoSystem && typeof this._refs.cargoSystem.restore === 'function') {
        this._refs.cargoSystem.restore({ entries: save.cargoHold.entries });
      }

      // TutorialSystem listens to this to skip the tutorial for veterans
      eventBus.emit(Events.PERSISTENCE_LOADED);

      // A save written on entering GAME_OVER is continued by the SAME rule as the game-over screen's CONTINUE (half the
      // credits, fresh mission, start-fill gas, upgrades kept, then the shop): this hands off to the same GAMEOVER_CONTINUE
      // listeners (no welcome-back comms, no flight route). MENU -> SHOP is not a valid transition and GAME_OVER -> SHOP is,
      // so the state is set by hand first. The listener's own save carries no flag, so a second CONTINUE does not halve again.
      if (save.gameOver === true) {
        gameState.currentState = GameStates.GAME_OVER;
        this._continueAfterGameOver();
        return;
      }

      // The start lines, now that the saved field is known ("Arrived ...", "Systems... nominal.", the silent wings arm, the
      // StartOpening arm), once. A game-over save returned above (GAMEOVER_CONTINUE -> endState posts its own).
      openingDance.postStartLine();

      // A save made at a mission boundary (a multiple of DEBRIS_PER_MISSION cleared, no catch since) reloads AT the stop —
      // closing the game must not close the shop. Any other count reloads mid-mission (resetGame above closed it; the
      // gameOver save returned earlier and GAMEOVER_CONTINUE opens its own stop). A save written inside the game-over shop
      // carries `resupplyStop: true` (0 cleared, so the count cannot say); old saves without the key keep the boundary-count
      // rule. With the satellite as the stop a boundary count opens nothing (the stop is at the satellite): only a save that
      // says so (`resupplyStop`: written berthed, or inside the game-over shop) or a registry that loaded berthed reopens buying.
      const loadedReg = this._refs.fieldRegistry;
      const berthedAtLoad = !!(loadedReg && loadedReg.isOn() && loadedReg.isBerthed());
      this._setResupplyStop(berthedAtLoad || save.resupplyStop === true
        || (!this._satelliteIsTheStop() && this._isMissionBoundaryCount(gameState.debrisCleared)));

      // Returning players already know the score bar: activate it at once (the ORBITAL_VIEW settle timer is gated behind
      // _firstOrbitalView, false here).
      eventBus.emit(Events.HUD_GROUP_ACTIVATE, { group: 'score' });

      // Continue routes straight to flight (no BRIEFING card). _firstOrbitalView is false, so ORBITAL_VIEW entry skips the
      // new-player intro zoom / boot trickle / score-group timer. MENU → ORBITAL_VIEW is a valid transition
      // (GameState.js VALID_TRANSITIONS).
      this.transitionToState(GameStates.ORBITAL_VIEW);

      // Demo mode (DemoEnd.js): a save already at or past the end of the demo opens the end card at once; no welcome-back line.
      if (this._demoEndReached(gameState.debrisCleared)) { this._setResupplyStop(false); return; }

      // route-1101 J5: a load fires no MISSION_START / FIELD_ARRIVED, so a save made at the station field, lined up, with a part aboard hands it over here (the jobs
      // board, the node gap and the registry are restored above; resetGame aborted any trip, so none is under way)
      this._stationHandOver();

      // Welcome-back comms: mission # and objective arrive as a short HOUSTON trickle AFTER the handoff, emitted after the
      // transition so CommsSystem has self-started on GAME_STATE_CHANGE → ORBITAL_VIEW (CommsSystem.js constructor).
      // Mission-arc math is shared with BriefingScreen via getMissionProgress (missionProgress.js) so the line cannot
      // drift from the briefing card; getStats() reads debrisCleared from gameState (set above), so it reflects the
      // restored save.
      const stats = scoringSystem.getStats();
      const { perMission, missionNum, debrisUntilShop } = getMissionProgress(stats.debrisCleared);
      const objectiveText = debrisUntilShop >= perMission
        ? (stopWords(this) === 'depot resupply' ? `Clear ${perMission} debris to reach the depot.` : `Clear ${perMission} debris, then pick your next field on the LEO map.`)
        : `Clear ${debrisUntilShop} more debris for ${stopWords(this)}.`;

      // Both lines tagged _onboarding to pass the tier-0 suppression gate: on continue resetGame()'s GAME_RESET restarts the
      // OnboardingDirector pipeline, so comms may sit at tier 0 when these fire (untagged lines are muted there;
      // commsSuppression.js messagePassesSuppression). channel: 'HOUSTON' passes at ramp tier 1. owner=this for teardown.
      timerManager.setTimeout(() => {
        eventBus.emit(Events.COMMS_MESSAGE, {
          source: 'HOUSTON', channel: 'HOUSTON', priority: 'info',
          text: `Welcome back, Cowboy. Resuming ${missionName(missionNum, 'mid')}.`, _onboarding: true,
        });
      }, 900, { owner: this });
      timerManager.setTimeout(() => {
        eventBus.emit(Events.COMMS_MESSAGE, {
          source: 'HOUSTON', channel: 'HOUSTON', priority: 'info',
          text: objectiveText, _onboarding: true,
        });
      }, 2200, { owner: this });
    });

    // --- Briefing events (retry path only: GAMEOVER_RETRY → BRIEFING) ---

    eventBus.on(Events.BRIEFING_COMMENCE, (data) => {
      if (data.target) {
        const debris = debrisField.getDebrisById(data.target.id);
        if (debris) {
          this.approachTarget = debris;
          this.approachComplete = false;
          targetSelector.setTarget(debris);  // imported singleton
          this.transitionToState(GameStates.APPROACH);
        }
      }
    });

    eventBus.on(Events.BRIEFING_SKIP, () => {
      this.transitionToState(GameStates.ORBITAL_VIEW);
    });

    // --- Shop events ---

    eventBus.on(Events.SHOP_DEPLOY, () => {
      this.applyUpgrades();
      this.saveGame();
      this.transitionToState(GameStates.ORBITAL_VIEW);

      // Elevator contract win, after returning to gameplay (SHOP → WIN is not a valid transition, so via ORBITAL_VIEW)
      if (this._elevatorWinTriggered) this._fireElevatorWin();
    });

    // The WORKBENCH BREAK ends: the hub emits this when both drawers are closed after a WORKBENCH_STOP (a ride up closes
    // REFIT; leaving gameplay never gets here — the redirect's exit rule releases the flag instead). Does what SHOP_DEPLOY
    // does for the full-screen shop: the save (upgrades already applied live on UPGRADE_PURCHASED; `applyUpgrades` is the
    // shipped no-op) and the release of the onset hold. No state flip: the player never left ORBITAL_VIEW.
    // MissionMilestones keeps its own listener for the recap.
    eventBus.on(Events.WORKBENCH_RESUME, () => {
      if (!this._workbenchBreak) return;
      this._workbenchBreak = false;
      this.saveGame();
    });

    // --- Game over events ---

    eventBus.on(Events.GAMEOVER_RETRY, () => {
      persistenceManager.deleteSave(); // clear stale save on retry
      // The start lines wait for the way back into the field (GAME_OVER -> BRIEFING wipes the comms log): see the
      // GAME_STATE_CHANGE listener below.
      this.resetGame({ deferStartLine: true, atStart: true });
      this._applyStartLocation();   // place ground track over the player's home region
      this.transitionToState(GameStates.BRIEFING);
    });

    eventBus.on(Events.GAMEOVER_MENU, () => {
      this.resetGame();
      this.transitionToState(GameStates.MENU);
    });

    // Game over → Continue (roguelite: keep upgrades, 50% credit penalty)
    eventBus.on(Events.GAMEOVER_CONTINUE, () => {
      const carriedCredits = Math.floor(scoringSystem.credits * 0.5);
      // A fresh attempt: nothing is pending (cleared BEFORE the arms reset, so a rack that drops its piece says nothing)
      bigPieces.clear();
      this._job = null;                     // a fresh attempt: the board is posted again
      this._removalJob = null;
      this._removalTold = null;
      this._pressJob = null;
      this._pressTold = null;
      this._insurerJob = null;
      this._insurerTold = null;
    this._partJob = null;
    this._partTold = null;
    /** The ship day and gap of the last refused finish burn (route-1106 lane S4): the same refusal is said once per day and gap. Not saved. */
    this._finishRefused = null;
      this._jobState = newBoardState();
      this._jobDoneOn = false;
      this._unplacedBig = [];
      this._meltFinals = [];                // no melted piece waits to be let go, no save is owed
      this._meltBallsReset();               // no tip waits for its sun oven to fold, no receiver glows
      this._goneBags = [];                  // no let-go bag is left to take off the field
      this._gasJobs = null;                 // no gas job runs or waits (DECISIONS §106 rule 8; the tools come back with the upgrade replay below)
      this._meltSaveOwed = false;

      // Reset game counters but keep gameState.currentState at GAME_OVER for valid → SHOP transition
      gameState.score = 0;
      gameState.debrisCleared = 0;
      gameState.missionTime = 0;
      gameState.shipDays = 0;   // the FieldRegistry resets itself on this event
      shipWear.reset();         // every part new (resourceSystem.reset() below restores the battery and the wings)

      scoringSystem.reset();
      scoringSystem.credits = carriedCredits;

      resourceSystem.reset();

      player.orbit.semiMajorAxis = Constants.EARTH_RADIUS + Constants.START_ALTITUDE;
      player.orbit.trueAnomaly = 0;
      gameState.stationNodeGapDeg = null;   // route-1101 lane S2: set again from her start node by _applyStartLocation just below
      gameState.stationJoined = false;
      this._applyStartLocation(isSupportedLanguage(gameState.startLang) ? getLanguage(gameState.startLang) : null);   // route-1109 lane C: the run's own start city, not the language set now

      // Reset target selection (emits TARGET_CLEARED → DebrisWireframe self-clears); silent: not a real target loss, so
      // no audio earcon.
      targetSelector.setTarget(null, { silent: true });

      // Reset arms (field-resets the existing ArmUnit instances — stored upgrades re-applied below)
      if (armManager) armManager.reset();
      // Nothing of the reel push (gathered Δv, the turn it kicked) survives into the next run
      if (player && player.clearReelPushState) player.clearReelPushState();
      // Reaction wheels: a fresh attempt starts with empty wheels (the upgrade replay below re-installs the kit)
      if (player && player.resetWheelState) player.resetWheelState();

      // Opening dance: this is the ONE game-over exit that does its own partial reset instead of calling resetGame(), so
      // it needs the invariant call by hand: a collision inside the ~17.5 s unfold is possible, and without this the dance
      // would keep running through the SHOP and fire its hand-over (pose snap, Houston line) after the player redeploys.
      // A retry restarts at the start field (FieldRegistry's own GAMEOVER_CONTINUE listener resets it too): said as
      // `atStart`, so the "Arrived" wording never depends on which listener ran first. The lines wait for the way back
      // into the field: GAME_OVER -> SHOP wipes the comms log (CommsSystem.reset), so they are posted when the shop is
      // left (GAME_STATE_CHANGE listener below).
      if (player) openingDance.endState(player, { atStart: true, deferStartLine: true });

      this.approachTarget = null;
      this.approachComplete = false;

      if (cameraSystem) cameraSystem.setView(CameraViews.CHASE);

      // KesslerSystem self-resets via GAMEOVER_CONTINUE listener

      shopScreen.forEachPurchasedUpgrade((data) => {
        this.applyUpgradeEffect(data);
      });

      // The game-over shop is a resupply stop: open BEFORE the save (a reload inside the shop keeps it) and before the
      // shop shows (its first render already trades); stays open through SHOP_DEPLOY until the first credited catch.
      this._setResupplyStop(true);
      this.saveGame();

      eventBus.emit(Events.COMMS_MESSAGE, {
        text: 'Continuing mission. Upgrades retained, 50% credit penalty applied',
        priority: 'high',
      });

      this.transitionToState(GameStates.SHOP);
    });

    // --- HUD / scoring / interaction events ---

    // HUD target click → select target (TargetReticle, NavSphere, HUD and DebrisWireframe self-manage via their listeners)
    eventBus.on(Events.HUD_TARGET_CLICK, (data) => {
      const debris = debrisField.getDebrisById(data.id);
      if (debris) {
        targetSelector.setTarget(debris);  // imported singleton — emits TARGET_SELECTED → wireframe hears it
      }
    });

    // Plan route-1101 J5: the station takes a part she carries when she is lined up at the station field: on arrival at a field and at a mission start (a new mission at the station). A load fires neither: the MENU_CONTINUE handler calls it itself (the
    // third call site is the end of a wait, `_pickWait`; a load is the fourth).
    eventBus.on(Events.FIELD_ARRIVED, () => { this._stationHandOver(); });
    eventBus.on(Events.MISSION_START, () => { this._stationHandOver(); });

    eventBus.on(Events.SCORE_UPDATE, (data) => {
      gameState.score = data.total;
      gameState.debrisCleared = data.debrisCleared || gameState.debrisCleared;
    });

    eventBus.on(Events.INTERACTION_DEORBIT, () => {
      gameState.clearDebris();
      timerManager.setTimeout(() => {
        if (gameState.currentState === GameStates.INTERACTION) {
          // Shop visit at every mission boundary (SHOP_CADENCE = Constants.MISSIONS.DEBRIS_PER_MISSION)
          if (gameState.debrisCleared % SHOP_CADENCE === 0 && gameState.debrisCleared > 0) {
            this.transitionToState(GameStates.SHOP);
          } else {
            this.transitionToState(GameStates.ORBITAL_VIEW);
          }
        }
      }, 1500, { owner: this });
    });

    eventBus.on(Events.INTERACTION_CAPTURE, () => {
      gameState.clearDebris();
      timerManager.setTimeout(() => {
        if (gameState.currentState === GameStates.INTERACTION) {
          if (gameState.debrisCleared % SHOP_CADENCE === 0 && gameState.debrisCleared > 0) {
            this.transitionToState(GameStates.SHOP);
          } else {
            this.transitionToState(GameStates.ORBITAL_VIEW);
          }
        }
      }, 1500, { owner: this });
    });

    // --- Game over conditions ---

    // KesslerSystem absorbs shields itself: it listens for GAME_KESSLER, GAME_COLLISION, ACTIVE_SAT_COLLISION and emits
    // COLLISION_GAME_OVER only when shields are depleted.
    eventBus.on(Events.COLLISION_GAME_OVER, ({ reason }) => {
      this.transitionToState(GameStates.GAME_OVER, reason);
    });

    eventBus.on(Events.GAME_WIN, () => {
      // Idempotency guard: handle the win once
      if (this._winTriggered) return;
      this._winTriggered = true;
      this.transitionToState(GameStates.WIN);
    });

    // --- Elevator contract win (second win path) ---
    // Accumulate ELEVATOR_CONTRACT.TARGET_MASS_KG of refined metal via the space elevator. ShopScreen._contributeToElevator()
    // awards credits and emits CONTRACT_COMPLETE at the threshold; here we only flag the win — SHOP → WIN is invalid, so
    // GAME_WIN fires in the SHOP_DEPLOY handler after returning to ORBITAL_VIEW. With the ladder on, the contribution comes
    // from the CARGO pane IN gameplay and a boss crossing the target (awardElevatorMass) would never reach a SHOP_DEPLOY,
    // so when the contract completes in a gameplay state the win fires NOW (ORBITAL_VIEW → WIN is legal). Ladder off: flag
    // and wait for SHOP_DEPLOY. The flag is set before either fire and `_winTriggered` keeps the WIN single (test-win-race).

    eventBus.on(Events.CONTRACT_COMPLETE, () => {
      this._elevatorWinTriggered = true;
      if (this._ladderOn() && gameState.isGameplay()) this._fireElevatorWin();
    });

    eventBus.on(Events.RESOURCE_DEPLETED, (data) => {
      if (gameState.isGameplay()) {
        this.transitionToState(GameStates.GAME_OVER, data.reason || 'fuel');
      }
    });

    // --- Upgrade / save events ---

    eventBus.on(Events.UPGRADE_PURCHASED, (data) => {
      this.applyUpgradeEffect(data); if (data && data.id === 'reentry_capsule') this._capsuleHandOver();     // plan route-1107-d2 D-B4: a capsule bought with a part aboard drops it at once
      this.saveGame();
    });

    // --- Camera events ---

    eventBus.on(Events.CAMERA_VIEW_CHANGE, () => {
      this.applyViewConfig();
    });

    // --- Arm deployment: engineered auto-failure; the camera stays in place (no auto-switch to TARGET_LOCK: the
    // perpendicular framing caused a disorienting 90° CW swing every time G was pressed) ---

    eventBus.on(Events.ARM_DEPLOYED, (data) => {
      // Engineered auto-capture failure: after clearing 8+ debris,
      // give high-tumble targets a failure chance to teach manual piloting
      if (gameState.debrisCleared >= 8) {
        const arm = armManager ? armManager.arms.find(a => a.id === data.armId) : null;
        if (arm && !arm._manualCapture) {
          arm._autoFailChance = 0.7; // 70% chance of auto-failure on high-tumble targets
        }
      }
    });

    // --- V3 arm capture completion → score + debris removal ---

    // Dock completion: ArmUnit._updateDocking emits DEBRIS_CAPTURED (parked:true) once the daughter docks with her catch
    // (~3s after arrival).
    //
    // Capturing does not remove the debris at the mother: the catch parks cinched in the net at the daughter's strut tip
    // (state HOLDING_CATCH). So there is intentionally NO removeDebris wired to DEBRIS_CAPTURED — the event is only the
    // capture-secured signal (e.g. the first_capture teaching beat, in TeachingSystem).

    // Salvage + scoring + field removal fire on CATCH_PROCESSED (ARCHITECTURE.md, Captured-debris lifecycle), emitted by
    // ArmUnit._updateHoldingCatch once the parked catch finishes its furnace-transfer window — the moment the catch clears
    // so the daughter reloads (otherwise 4 parked catches stall capture), not on ARM_RETURNED (dock arrival). Arm pilot
    // exit on ARM_RETURNED stays self-managed by InputManager.
    // Comms narrate the staged breakdown (the chop begins ~2 s into the park) here (single owner); completion comms fire
    // on CATCH_PROCESSED below. Gameplay keys off CATCH_PROCESSED only — this handler is comms-only.
    eventBus.on(Events.CATCH_BREAKDOWN_START, (data) => {
      // Nothing is chopped for a furnace that does not exist (the event cannot fire with the cook off; the guard keeps a
      // stray emit from printing a line that promises one).
      if (!Constants.isFeatureEnabled('FURNACE_COOK')) return;
      eventBus.emit(Events.COMMS_SEND, {
        source: (data.armId || 'DAUGHTER').toUpperCase(),
        text: `Chopping the catch for the furnace. Feeding ${data.chunkCount || 5} sections`,
        priority: 'INFO',
      });
    });

    eventBus.on(Events.CATCH_PROCESSED, (data) => {
      if (data.debrisId != null) {
        const debris = debrisField ? debrisField.getDebrisById(data.debrisId) : null;

        // Get arm data BEFORE removal (manual capture + fuel efficiency)
        const returningArm = armManager ? armManager.arms.find(a => a.id === data.armId) : null;
        const manualCapture = returningArm ? returningArm._manualCapture : false;

        let fuelEfficient = false;
        if (returningArm && manualCapture) {
          const fuelUsed = (returningArm._fuelAtDeploy || 100) - (returningArm.fuel || 0);
          const avgFuelPerCapture = 100 / Math.max(1, returningArm.config.capturesPerFuel || 3);
          fuelEfficient = fuelUsed < avgFuelPerCapture * 0.5; // Used less than 50% of average
        }

        // Field removal happens HERE (the furnace consumes the catch), deferred off ARM_RETURNED / DEBRIS_CAPTURED: the
        // catch stayed alive + pinned at the strut through the dock + transfer window, then is broken down for salvage.

        const assessed = this._wireframeAssessed;

        const hasSalvage = debris && debris.hasSalvage && debris.salvage;

        // Credit pays ONCE per body, however many times CATCH_PROCESSED fires for it. A mated body is KEPT ({ parked: true }
        // skips the removal below) and stays re-targetable: [K] re-seats its orbit and clears _captured, so a re-capture
        // mates it again and re-emits { parked: true }; a mated-then-transferred piece later digests on a daughter rack,
        // whose feed-end emit carries no digested flag. The emitter-side digested contract cannot see either path, so
        // the handler keeps its own ledger on the body. The credit legs skip a body already paid; comms and field
        // removal still run — the consumption is real.
        const creditPaid = !!(debris && debris._credited);
        // The COUNT is split from the PAY. `countCatch` (not a digest completion, not yet credited) drives everything the
        // count drove: the field row, `clearDebris`, the mission start, the save, the boundary. The pay (`awardPoints`,
        // salvage) is per body and skips a BIG piece (high-field stage, satellite, a bag's big member): it pays on `disposeBigPiece`.
        const countCatch = !data.digested && !creditPaid;

        // A credited catch has left its field, even one kept aboard ({ parked: true }: mated at the nose collar or parked
        // on a rack, paid but not removed below; the removal is the only other place a row leaves). The row leaves HERE,
        // before the credit legs (the boundary's where-next list and the credit's save read the rows in this handler); the
        // later DEBRIS_REMOVED (a digest, a burn) finds it gone. Explicit, not a registry listener: that would depend on
        // main.js building the registry before this handler's init. No field tag, no body: nothing changes.
        if (debris && this._refs && this._refs.fieldRegistry) this._refs.fieldRegistry.markCaught(debris);
        // A scoop bag has no field row of its own; each member's row leaves its field here, as a solo catch's does (a member's
        // live `fieldId` is parked while it is in the bag; its snapshot in `bagMembers` carries the row).
        const bodies = this._creditBodies(debris);
        if (debris && debris.isBag === true && this._refs && this._refs.fieldRegistry) {
          for (const m of (debris.bagMembers || [])) this._refs.fieldRegistry.markCaught(m);
        }
        // The bodies this catch counts but does not pay (type rocketBody|defunctSat with an owner, the map on), and whether
        // the body held is itself pending (a big solo piece, or a bag with big members).
        const bigOn = countCatch && this._bigPiecesOn();
        const deferred = bigOn ? bodies.filter((b) => isBigPiece(b, true)) : [];
        const bigHeld = bigOn && isBigPiece(debris, true);

        // A collar completion carries { digested: true } — a SECOND CATCH_PROCESSED for a body already credited at the mate
        // ({ parked: true }). The comms split and the field removal still run below (the body IS consumed now), but credit
        // pays NOTHING twice: score, manual-capture bookkeeping, salvage, the cleared counter and the autosave all belong to
        // the single credited event.
        if (countCatch) {
        // The mission's one count, told to whoever else counts catches (RewardSystem's "Five captures this sweep", first capture,
        // 10 / 25 / 50): same rule, so a reloaded already-credited piece, a digest completion and a re-caught bag member add
        // nothing there either. Emitted here, before the field removal below that can clear a cluster (RewardSystem's own
        // CLUSTER_CLEARED reset), so the count never depends on listener registration order.
        eventBus.emit(Events.CATCH_COUNTED, {
          debrisId: debris ? debris.id : data.debrisId,
          bodyIds: bodies.filter(Boolean).map((b) => b.id),
          armId: data.armId || null,
          method: data.method || 'arm',
          // What the secured-catch toast names (HUD): who held it and what it is.
          armType: (returningArm && returningArm.type) || data.type || null,
          debrisType: (debris && debris.type) || null,
          mass: (debris && Number(debris.mass)) || 0,
        });
        // Award score via scoring system. `method` honours the emitter — 'arm' for daughters, 'mother' for a berthed whale
        // (§4.8/§19). ScoringSystem's METHOD_BONUS[method] || 1.0 accepts any string, so a new method needs no scoring-model
        // change.
        // A scoop bag pays EVERY member exactly as if it had been caught alone (one award each, with that member's own
        // salvage flag); `gameState.clearDebris()` below still runs once, so the bag is one of the mission's five catches.
        // "a bag of N pieces" counts exactly the members THIS credit pays (not already-paid ones, not big ones that pay
        // later), the same set as the summed credits; kg is those members' own mass (their `bagMembers` snapshot, else the body's).
        const bagInfo = (debris && debris.isBag === true && Array.isArray(debris.bagMembers))
          ? (() => {
            const paidNow = bodies.filter((b) => b && !deferred.includes(b));
            const massOf = (b) => {
              const m = debris.bagMembers.find((x) => x && x.piece === b);
              return Number(m && m.massKg) || Number(b.mass) || 0;
            };
            return { id: debris.id, count: paidNow.length, massKg: paidNow.reduce((a, b) => a + massOf(b), 0) };
          })()
          : null;
        for (const body of bodies) {
          // A big body is counted (below) and pays nothing here; it is never paid again on its own either
          if (deferred.includes(body)) { if (body && body !== debris) body._credited = true; continue; }
          scoringSystem.awardPoints({
            debris: body || { type: 'fragment', mass: 100, tumbleRate: 0, brittleness: 0 },
            method: data.method || 'arm',
            captureTier: 3, // CAPTURE tier (physical capture)
            tacticalAssessment: assessed,
            manualCapture: manualCapture,
            fuelEfficient: fuelEfficient,
            salvageRecovered: !!(body && body.hasSalvage && body.salvage),
            detachedCapture: returningArm?.isDetached || false,
            // The payoff line shows a bag as one catch ("a bag of 12 pieces"), summing its members' awards
            bag: bagInfo,
          });
          if (body && body !== debris) body._credited = true;      // a member: never paid again on its own
        }

        if (returningArm) {
          returningArm._manualCapture = false;
        }

        // Mark the body paid — a re-mate after jettison + re-capture, or the rack feed-end of a transferred piece, skips
        // every credit leg above and below.
        if (debris) debris._credited = true;
        // A pending big piece waits in the ledger (`_credited` stays true, `_disposal` holds its pay) and the player is told
        // in plain words that it will pay later. The streak is not advanced by it (it paid nothing).
        if (bigHeld && bigPieces.register(debris)) {
          eventBus.emit(Events.COMMS_MESSAGE, {
            source: 'HOUSTON', channel: 'CMD', priority: 'good', _keep: true,
            text: `${pieceNameCap(debris)} aboard. It pays when you dispose of it: press U to choose.`,
          });
        }
        } // end countCatch (count and credit legs)

        // Comms notification (via EventBus — CommsSystem self-manages). §4.8: honour data.source so a mother catch stops
        // reading "DAUGHTER". A mother catch emits CATCH_PROCESSED { parked: true } at the PARK boundary (credit lands but
        // the body still sits at the nose in its net), so "fully processed" would run ahead of the visual: only digested
        // (daughter furnace feed-end, or the collar's digestion completion) → processed. A daughter's rack credit
        // ({ parked: true, source: 'rack' }) is not "at the nose" (ArmUnit says its own "Catch secured at the strut" line),
        // and with no furnace "fully processed" is never true: say nothing. A mother catch's "parked at the nose" line is
        // not said here, before anyone knows where the catch goes (a radiator leash or a daughter's rack take it); when the
        // catch really stays at the nose, CaptureNet's reason line (`_tryCargoTransfer`) says where.
        if (!data.parked && Constants.isFeatureEnabled('FURNACE_COOK')) {
          eventBus.emit(Events.COMMS_SEND, {
            source: (data.source || data.armId || 'DAUGHTER').toUpperCase(),
            text: 'Catch fully processed. Salvage in the bin',
            priority: 'INFO',
          });
        }

        // --- Salvage recovery ---
        // One pass per paid body (a solo catch: itself; a scoop bag: each member, its own salvage; the bag's own is empty)
        const outerDebris = debris;     // the loop variable below shadows the held body
        for (const debris of (countCatch ? bodies.filter((b) => !deferred.includes(b)) : [])) {
        const hasSalvage = debris && debris.hasSalvage && debris.salvage;
        if (hasSalvage) {
          const salvage = debris.salvage;
          const refineryMult = this._hasUpgrade('refinery_arm') ? 1.5 : 1.0;
          // Every kg of this body's salvage that lands in a store her mass budget weighs (cold gas, indium store, the hold; engine gas lands
          // later, at the end of a gas job: `_finishGasJob` does its own before/after) is read
          // off these stores before and after (below), so a kept piece gives up what moved and the kg count once.
          const storesBefore = this._weighedStoresKg();

          // Engine gas (xenon pool units) and hydrazine are NOT given at the catch any more (DECISIONS §99 row 3, §106: "gas from dead
          // satellites is near-tech"). A bought gas tool takes them as a timed job at the mother, while she holds the piece (below,
          // `_offerGasJob`): the gas lands in the tank at the job's end, hydrazine as cold gas with the Hazmat Handler. The refinery
          // no longer multiplies either. In training 1-3 no job starts and nothing is said: the gas stays on the piece. A catch that
          // is not kept ({ parked } false: a furnace feed-end, flag off as shipped) is gone at once, so it offers no job either.
          if ((salvage.xenon > 0 || salvage.hydrazine > 0) && resourceSystem && data.parked && outerDebris && !isTrainingNow()) {
            this._offerGasJob(debris, outerDebris, salvage);
          }
          // Indium → the mother's indium store (DECISIONS §4 "Docked servicing": salvaged indium goes to a mother-side store,
          // never straight into a daughter tank; a daughter's tank only fills through a docked cartridge swap). What does not
          // fit the store is lost, and one plain line says so.
          if (salvage.indium > 0 && resourceSystem) {
            const wantKg = salvage.indium * refineryMult;
            const gotKg = resourceSystem.addIndium(wantKg);
            const grams = (kg) => Math.round(kg * 1000);
            eventBus.emit(Events.COMMS_MESSAGE, {
              text: gotKg >= wantKg - 1e-9
                ? `\u26CF Indium recovered \u2014 ${grams(wantKg)} g into the ion-fuel store`
                : (gotKg > 0
                  ? `\u26CF Indium recovered \u2014 ${grams(gotKg)} g stored, ${grams(wantKg - gotKg)} g lost: the ion-fuel store is full`
                  : `\u26CF Indium recovered, but the ion-fuel store is full \u2014 ${grams(wantKg)} g lost`),
              priority: 'good', _result: true,   // a result (g recovered) (t14 P)
            });
          }

          if (salvage.gaAs > 0 && resourceSystem) {
            resourceSystem.replenishPanelHealth(salvage.gaAs * refineryMult);
            eventBus.emit(Events.COMMS_MESSAGE, {
              text: `\u26CF GaAs cells recovered \u2014 panel health +${(salvage.gaAs * 100).toFixed(1)}%`,
              priority: 'good', _result: true,   // a result (t14 P)
            });
          }

          if (salvage.battery > 0 && resourceSystem) {
            resourceSystem.replenish('battery', salvage.battery * refineryMult);
            eventBus.emit(Events.COMMS_MESSAGE, {
              text: `\u26A1 Battery salvage \u2014 +${salvage.battery.toFixed(0)} Wh`,
              priority: 'info', _result: true,   // a result (t14 P)
            });
          }

          if (salvage.hydrazine > 0 && resourceSystem && !this._hasUpgrade('hazmat_handler')) {
            // With the Hazmat Handler the hydrazine rides the gas job (`_offerGasJob`); without it, it is discarded at the catch as before
            eventBus.emit(Events.COMMS_MESSAGE, {
              text: `\u26A0 N\u2082H\u2084 detected but no Hazmat Handler \u2014 discarded safely`,
              priority: 'warning',
            });
          }

          // Lithium → MPD thruster propellant
          if (salvage.lithium > 0 && resourceSystem) {
            const liAmount = salvage.lithium * refineryMult;
            resourceSystem.addLithium(liAmount);
            eventBus.emit(Events.COMMS_MESSAGE, {
              text: `⚗ Lithium salvaged. +${liAmount.toFixed(1)} units (MPD propellant)`,
              priority: 'good', _result: true,   // a result (t14 P)
            });
          }

          // --- Metal cargo storage ---
          // A kept catch ({ parked: true }: at the nose collar or on a rack) stays aboard at its full mass while its salvage goes into stores
          // that now weigh (the hold's metal, the indium store; the engine and cold gas of a gas job follow at its end); the kg that moved into them leave the piece (plan
          // hold-mass-1106 H5b, review extension): the kg count once.
          const metalSalvage = (salvage.metals || []).filter(s => s.type === 'metal');
          for (const metal of metalSalvage) {
            eventBus.emit(Events.CARGO_STORE, {
              metalId: metal.subtype,
              name: metal.name,
              massKg: metal.amount,
              color: metal.color,
              ispAsThrust: metal.ispAsThrust,
              marketValue: metal.amount > 0 ? metal.value / metal.amount : 0, // per-kg value
            });
          }
          if (data.parked && outerDebris && Number.isFinite(outerDebris.mass)) {
            const movedKg = this._weighedStoresKg() - storesBefore;
            if (movedKg > 0) this._setHeldPieceMass(outerDebris, Math.max(HELD_PIECE_MIN_KG, outerDebris.mass - movedKg));
          }

          eventBus.emit(Events.SALVAGE_RECOVERED, { debris, salvage });

          const revealMetals = (salvage.metals || []).map(m => ({
            name: m.name || m.subtype || 'Unknown',
            subtype: m.subtype,
            amount: m.amount || 0,
            massKg: m.amount || 0,
          }));
          const totalMass = revealMetals.reduce((sum, m) => sum + m.amount, 0);
          eventBus.emit(Events.SALVAGE_REVEAL, {
            metals: revealMetals,
            totalMass,
            debrisType: debris ? (debris.type || 'debris') : 'debris',
            // The members of one bag share an id, so the HUD's materials line can sum the whole bag
            ...(outerDebris && outerDebris.isBag === true ? { bagId: outerDebris.id } : null),
          });
        }
        }

        // Was a trip ALREADY running when this credit landed? Read before `_startMissionAfterCredit` below, which begins the
        // trip for a boundary credit: that credit's own boundary runs at once.
        const tripRunningBeforeCredit = this._trip.isActive();
        if (countCatch) gameState.clearDebris();
        // The mission boundary check runs HERE, right after the increment — not inside awardPoints() above, where it read the
        // pre-catch count and fired MISSION_START one catch late. The 5th catch starts mission 2 with { missionNumber: 2 };
        // the ONE depot decision (_onMissionBoundary below) follows it in the same tick. A digested / already-paid body
        // (countCatch false) moved no counter and starts nothing. A parked boundary credit holds this start.
        if (countCatch) this._startMissionAfterCredit(data, () => { scoringSystem.checkMissionTransition(); });

        // Furnace consumed the catch — remove it from the field (emits DEBRIS_REMOVED; wireframe/pins self-clear).
        // { parked: true } (a mother catch at the end of its securing timer) keeps the body — credit landed, but the catch
        // MATES at the nose collar inside its net instead of being removed on camera. The collar's digestion completion
        // carries { digested: true } — removal runs (the body IS consumed).
        if (debrisField && data.debrisId != null && !data.parked) {
          debrisField.removeDebris(data.debrisId);
        }

        // Auto-save after successful capture (this catch is about to close any open stop below, so the save must not carry
        // it; during the trip nothing closes it, so the save carries the stop as it is)
        if (countCatch) this.saveGame({ resupplyStop: this._trip.isActive() && this._atResupplyStop === true });

        // Auto-clear dead target — only if current target is the captured debris. InputManager.handleCaptureAdvance already
        // selects the next-best target on ARM_CAPTURED / LASSO_CAPTURED; this is the fallback if nothing is selected.
        const currentTarget = targetSelector.activeTarget;
        if (currentTarget && debris && currentTarget.id === (debris.id ?? data.debrisId)) {
          // Silent: capture bookkeeping — the capture voice (clamp/success/ka-ching) already tells the story; a descending
          // "target lost" earcon would contradict the reward.
          targetSelector.setTarget(null, { silent: true });
        }
        if (!targetSelector.activeTarget) {
          const playerPos = player ? player.getPosition() : null;
          if (playerPos && debrisField) {
            const nearby = debrisField.getDebrisNear(playerPos, 0.5); // wide radius
            // The NEAREST eligible piece within AUTOLOCK.RANGE_M, else nothing — a 385 km auto-pick emptied the argon in
            // mission 2.
            const rangeM = Constants.AUTOLOCK.RANGE_M;
            let nextTarget = null;
            for (const d of nearby) {
              if (!d || !d.discovered || !d.alive || d._captured || d._disposed || d.hazard === true) continue;     // (never a piece that was disposed of)
              if (!(d.distanceKm * 1000 <= rangeM)) continue;
              if (!nextTarget || d.distanceKm < nextTarget.distanceKm) nextTarget = d;
            }
            if (nextTarget) {
              const original = debrisField.getDebrisById(nextTarget.id);
              if (original) {
                targetSelector.setTarget(original, { autoTarget: true });
              }
            }
          }
        }

        // Auto-camera: return to COMMAND view after capture delivery. TARGET_LOCK is currently unreachable (removed from
        // CameraSystem's VIEW_CYCLE), so this revert is a no-op today; kept so it works if TARGET_LOCK is re-enabled.
        if (cameraSystem && cameraSystem.currentView === CameraViews.TARGET_LOCK) {
          timerManager.setTimeout(() => {
            if (cameraSystem.currentView === CameraViews.TARGET_LOCK) {
              cameraSystem.setView(CameraViews.CHASE);
            }
          }, 2000, { owner: this }); // 2 second delay for cinematic hold
        }

        // ── Mission boundary: every SHOP_CADENCE (= DEBRIS_PER_MISSION) debris cleared ──
        // (digested completions and bodies the ledger already paid didn't advance the counter — the modulo would re-fire on
        // the mate's multiple.) The ONE depot decision per catch lives in _onMissionBoundary.
        const debrisCount = gameState.debrisCleared;
        if (countCatch && debrisCount > 0 && debrisCount % SHOP_CADENCE === 0) {
          if (gameState.isGameplay()) {
            // A boundary reached by a credit while the trip waits or burns (five credits in one trip) must not run mid-trip:
            // the invitation, the stop and the saved state belong to the arrival. It runs after the trip's mission start
            // (`_beginTripThen`).
            if (tripRunningBeforeCredit) this._deferredBoundary = debrisCount;
            else this._onMissionBoundary(debrisCount);
          }
        } else if (countCatch) {
          // The player has flown out for the next mission — the stop closes at this credited catch whether or not the
          // invitation was still open (a visit closes the invitation as 'entered'; it does not close the stop). DECISIONS §26:
          // not while the trip waits or burns — the player has not flown anywhere yet; the stop and its invitation close at
          // the first credited catch AFTER the trip.
          if (!this._trip.isActive()) {
            this._setResupplyStop(false);
            // owner 2026-09-04: the invitation window is "until the next credited catch"; a catch that is not a boundary
            // lapses it.
            this._closeDepotInvitation('lapsed');
          }
          // The per-catch progress line (guided chapters only; the boundary catch above is the ceremony's, not this line's).
          this._postMissionProgressLine();
        }
      }
    });

    // The credited catch leaving the nose releases a held mission start. Registered AFTER the credit handler above, so on a
    // digestion the field removal has already run when the start fires. Ids are matched: a piece cut off a big catch emits
    // its own transferComplete while the catch itself still sits at the nose — that must not start it.
    eventBus.on(Events.CATCH_PROCESSED, (data) => {
      if (data && data.digested) this._releaseMissionStartFor(data.debrisId);
    });
    eventBus.on(Events.CARGO_TRANSFER_COMPLETE, (data) => {
      this._releaseMissionStartFor(data && data.debrisId);
    });
    eventBus.on(Events.NET_RELEASED, (data) => {
      this._releaseMissionStartFor(data && data.debrisId);
    });
    this._wireBigPieceFates();   // BIG_PIECE_FATE reaches the fate executors

    eventBus.on(Events.ARM_LOST, (data) => {
      const penalty = Constants.DETACH_FAIL_PENALTY;
      scoringSystem.totalScore += penalty;
      scoringSystem.credits += penalty;
      eventBus.emit(Events.SCORE_UPDATE, {
        total: scoringSystem.totalScore,
        credits: scoringSystem.credits,
        delta: penalty,
      });
      console.log(`[GameFlow] Arm ${data.armId} lost. Penalty ${penalty}`);
    });

    // DebrisWireframe self-clears on DEBRIS_REMOVED; TargetSelector auto-clears dead targets in update()

    // preferType deploy goes via Events.ARM_DEPLOY_TO (TargetSelector).

    // --- Trawl deployment ---
    // TrawlManager self-manages toggle + start via its TRAWL_START listener; GFM only handles the legacy
    // armManager.deployTrawl() call when trawl STARTS (not ends)
    eventBus.on(Events.TRAWL_START, (data) => {
      if (data && data.cluster) return;  // notification from TrawlManager auto-start
      if (data && data.armId) return;    // notification from an arm

      // Deploy physical trawl net only when trawl is starting (not ending).
      // TrawlManager's handler fires first (registered earlier), updating active state.
      if (trawlManager.active && armManager) {
        armManager.deployTrawl();
      }
    });

    // --- Wireframe assessment tracking ---
    eventBus.on(Events.WIREFRAME_ASSESSED, () => {
      this._wireframeAssessed = true;
    });
    eventBus.on(Events.TARGET_SELECTED, () => {
      this._wireframeAssessed = false;
    });
    eventBus.on(Events.TARGET_CLEARED, () => {
      this._wireframeAssessed = false;
    });

    // --- Trawl comms: target entering/exiting/window closing ---

    eventBus.on(Events.TRAWL_TARGET_ENTERING, ({ debrisId, type, mass, sizeMeter }) => {
      const typeName = ({ fragment: 'fragment', missionDebris: 'small junk', rocketBody: 'rocket stage',
        defunctSat: 'dead satellite', cubesat: 'cubesat' })[type] || 'debris';
      // Small junk reads as a range from its size (DECISIONS §92 row 1); whole bodies keep their real mass.
      const shown = mass ? massShown({ id: debrisId, type, mass, sizeMeter }) : null;
      const massText = !shown ? '' : ', ' + (shown.exact !== undefined ? `${shown.exact.toFixed(0)} kg` : formatMassBand(shown.lo, shown.hi));
      eventBus.emit(Events.COMMS_MESSAGE, {
        text: `Target entering range. ${typeName}${massText}`,
        priority: 'info',
      });
    });

    eventBus.on(Events.TRAWL_TARGET_WINDOW_CLOSING, () => {
      eventBus.emit(Events.COMMS_MESSAGE, {
        text: 'Target window closing. Capture now or lose it!',
        priority: 'warning',
      });
    });

    eventBus.on(Events.TRAWL_TARGET_EXITED, ({ debrisId }) => {
    });

    eventBus.on(Events.PAUSE_RESUME, () => {
      this.paused = false;
    });

    eventBus.on(Events.PAUSE_MENU, () => {
      this.paused = false;
      this.transitionToState(GameStates.MENU);
    });

    // --- First experience: contextual comms guidance (§7) ---
    // One-shot messages keyed by _firstTimeComms Set. Resets on resetGame().

    // First ORBITAL_VIEW: opening comms guidance trickles in AFTER the boot comms + settle, the two lines split into
    // separate timers so they never land together.
    eventBus.on(Events.GAME_STATE_CHANGE, ({ from, to }) => {
      // A retry / game-over CONTINUE held its start lines (the game-over exit wipes the comms log): the player is back
      // in the field when the shop or the briefing is left for flight. Once; nothing pending = nothing happens.
      if ((from === 'SHOP' || from === 'BRIEFING') && (to === 'ORBITAL_VIEW' || to === 'APPROACH')) {
        openingDance.postStartLine();
      }
      // Any ORBITAL_VIEW entry WITHOUT the opening beats (Continue, or returning from a screen): no scripted cameo is
      // coming, so the ambient scheduler's defer window is pointless — open it immediately (else Continue sessions waited
      // out the 30 s defer and the watchable window for pads like Sriharikota-on-th, ~17–26 s, closed unfired).
      if (to === 'ORBITAL_VIEW' && !this._firstOrbitalView) {
        ambientLaunchScheduler.skipScriptedDefer();
      }
      if (to === 'ORBITAL_VIEW' && this._firstOrbitalView) {
        this._firstOrbitalView = false;

        // Opening comms hint — after the boot trickle (last boot line at 2600ms).
        timerManager.setTimeout(() => {
          const { debrisField, player } = this._refs;
          if (!player || !debrisField) return;

          // Opening dance: this fires at cut+3.6 s — mid-unfold. The dance is wordless (suppress at source, do NOT hold — a
          // held line would replay at hand-over); the onboarding pipeline that starts at hand-over owns the teaching.
          // Consumed, not deferred, so it never lands later either.
          if (openingDance.isActive()) {
            this._firstTimeComms.add('orbital_view_opening');
            return;
          }

          // Target acquisition is owned by AutoLockController from the first frame — no auto-target call here.
          if (!this._firstTimeComms.has('orbital_view_opening')) {
            this._firstTimeComms.add('orbital_view_opening');
            eventBus.emit(Events.COMMS_MESSAGE, {
              sender: 'SPACECRAFT',
              text: 'Multiple contacts nearby. Press S to scan.',
              priority: 'info',
              // an invitation: training 1-3 hold it until she has done nothing useful for ~10 s (DECISIONS §65 row 1)
              _kind: 'hint',
              _hintKey: 'S',
            });
          }
        }, 3600, { owner: this });

        // Deliberately no "Place names are on your Earth view. Press 5 to hide them." line: it names a key on a keyless device.

        // Launch cameo — a single plume rises from the player's home spaceport during the opening pass. The pad may not be
        // above the horizon at the 7 s mark (measured with a pad-visibility probe: th's Wenchang is in view 6-31 s, es's Semnan from 60 s; en
        // has no scripted pad, none is in view from 7 s), so poll every 2 s for up to 90 s and fire
        // the moment it's in view; give up silently after that (no distraction mid-game).
        timerManager.setTimeout(() => {
          if (this._firstTimeComms.has('orbital_view_cameo')) return;
          this._firstTimeComms.add('orbital_view_cameo');
          const lang = settingsManager.getLanguageEntry();
          const pad = padFor(lang && lang.code, cityLabels.getCities());
          if (!pad) return;
          const announce = () => {
            // Tie the 3D event to the reference layer: a short cyan flash on the pad's pill at ignition ("launching NOW").
            cityLabels.pulse(pad.name, LAUNCH_FLASH_S);
            // Opening dance: the cameo poll first lands at cut+7 s — exactly the hand-over instant. The plume still rises; only
            // the comms line waits (the dance is wordless, and the Houston hand-over line + onboarding boot beat own that
            // moment). A later poll announces normally if the pad is still unfired.
            if (openingDance.isActive()) return;
            eventBus.emit(Events.COMMS_MESSAGE, {
              sender: 'SPACECRAFT',
              text: `${pad.vehicle} lifting off from ${pad.name} — 350 km below you.`,
              priority: 'info',
              _quiet: true,   // scenery stays hidden
            });
          };
          let tries = 0;
          const attempt = () => {
            if (launchCameo.fire(pad)) {
              // The scripted fire owns this pad for the pass — ambient must not double-fire it when the pad's watchable edge registers.
              ambientLaunchScheduler.markFiredExternally(pad.name);
              announce();
              return;
            }
            // 45 × 2 s = 90 s of coverage — a pad that rises late on her eastward track (es's Semnan ≈ 60 s) is caught inside the pass.
            if (++tries < 45) timerManager.setTimeout(attempt, 2000, { owner: this });
          };
          attempt();
        }, 7000, { owner: this });
      }
    });

    // First target selected: hint approach (skip auto-target — only player-initiated)
    eventBus.on(Events.TARGET_SELECTED, (data) => {
      if (data && data.autoTarget) return;
      if (!this._firstTimeComms.has('first_target')) {
        this._firstTimeComms.add('first_target');
        const target = targetSelector.getActiveTarget();
        if (target) {
          const typeLabel = target.type === 'fragment' ? 'Fragment' :
            target.type === 'defunctSat' ? 'Satellite' : 'Contact';
          eventBus.emit(Events.COMMS_MESSAGE, {
            sender: 'SPACECRAFT',
            // No key name: the Director's one step (the net chip) is the voice.
            text: `${typeLabel} locked.`,
            priority: 'info',
          });
        }
      }
    });

    // First net launch — one SCI line teaching the yo-yo despin physics the player just watched (canister blossoms open and
    // the spin visibly slows with NO thruster firing). Pairs with the Codex entry 'net_yo_yo_despin' (also unlocked by NET_FIRED).
    eventBus.on(Events.NET_FIRED, () => {
      if (!this._firstTimeComms.has('first_net_physics')) {
        this._firstTimeComms.add('first_net_physics');
        eventBus.emit(Events.COMMS_MESSAGE, {
          source: 'SCI', channel: 'SCI',
          // Ruling 0: two short plain sentences, no tag, no symbols, no bracketed key.
          text: 'Watch the net slow its spin as it opens, like a skater opening her arms. Press I to read more.',
          priority: 'info',
        });
      }
    });

    // Arrival advice (N lasso / D daughter) comes from AutopilotSystem's single "In position." line.
    eventBus.on(Events.AUTOPILOT_ARRIVED, () => {
      if (!this._firstTimeComms.has('drift_recovery')) {
        const arrivedTarget = targetSelector.getActiveTarget();
        if (arrivedTarget) {
          timerManager.setTimeout(() => {
            if (this._firstTimeComms.has('first_capture')) return; // already caught it
            if (this._firstTimeComms.has('drift_recovery')) return;
            if (!arrivedTarget.alive) return;
            if (arrivedTarget._captured) return;   // grabbed meanwhile: it is not drifting

            const { player } = this._refs;
            if (!player) return;
            const cart = orbitToSceneCartesian(arrivedTarget.orbit);
            if (!cart || !cart.position) return;
            const targetPos = new THREE.Vector3(cart.position.x, cart.position.y, cart.position.z);
            const dist = player.getPosition().distanceTo(targetPos);

            if (dist > 0.005) { // > ~500m = drifted significantly
              this._firstTimeComms.add('drift_recovery');
              // The whole line is a nudge (she let the piece drift): ONE hint, held in training 1-3 until she is stuck for ~10 s
              // (DECISIONS §65 row 1).
              eventBus.emit(Events.COMMS_MESSAGE, {
                sender: 'SPACECRAFT',
                text: 'Target drifting. Press A to re-approach.',
                priority: 'info',
                _keep: true,   // the next step - never folded into "x N queued"
                _kind: 'hint',
                _hintKey: 'A',
                // she netted it (or it is gone), or she closed in herself: it is no longer drifting away from us
                _hintStale: () => {
                  if (arrivedTarget._captured === true || arrivedTarget.alive === false || this._firstTimeComms.has('first_capture')) return true;
                  try {
                    const c = orbitToSceneCartesian(arrivedTarget.orbit);
                    const p = this._refs.player;
                    if (!c || !c.position || !p) return false;
                    return p.getPosition().distanceTo(new THREE.Vector3(c.position.x, c.position.y, c.position.z)) <= 0.005;
                  } catch (_e) { return false; }
                },
              });
            }
          }, 8000, { owner: this });
        }
      }
    });

    // Said at the SECURED catch (CATCH_COUNTED: once per body the mission counts), not the grab: a grab can still tear, be let go
    // or snap its tether (11-06 training browser run, Ruling 0). A free-flying daughter's catch is never counted, so it says nothing here.
    const onFirstCapture = () => {
      // During onboarding the Director owns the post-capture flow (`captured` → `solo_intro` → `solo_practice` beats teach
      // "find another"): skip this duplicate "Press T" line then.
      if (this._onboardingRunning) return;
      if (!this._firstTimeComms.has('first_capture')) {
        this._firstTimeComms.add('first_capture');
        if (!isTrainingNow()) {
          // mission 4+: the ONE original line (nothing holds there, so no split)
          eventBus.emit(Events.COMMS_MESSAGE, {
            sender: 'HOUSTON',
            text: 'Got it! Press T for next target.',
            priority: 'info',
          });
          return;
        }
        eventBus.emit(Events.COMMS_MESSAGE, {
          sender: 'HOUSTON',
          text: 'Got it!',
          priority: 'info', _result: true,   // a result (a catch) (t14 P)
        });
        // the invitation waits for her to be stuck in training 1-3 (DECISIONS §65 row 1)
        eventBus.emit(Events.COMMS_MESSAGE, {
          sender: 'HOUSTON',
          text: 'Press T for next target.',
          priority: 'info',
          _kind: 'hint',
          _hintKey: 'T',
        });
      }
    };
    eventBus.on(Events.CATCH_COUNTED, onFirstCapture);
  }

  /**
   * @private OS "reduce motion" preference (false without window/matchMedia, i.e. in Node tests). Skips the intro zoom.
   * @returns {boolean}
   */
  _prefersReducedMotion() {
    try {
      return !!(typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_e) {
      return false;
    }
  }

  /**
   * Apply the per-language starting orbit (ground track over the player's home region). Called on ALL restart
   * paths (New Game, Continue, game-over Continue/Retry).
   *
   * Two staging tweaks:
   *  • ABEAM (START_ABEAM_DEG): the track is re-aimed at a point offset perpendicular to the pass, so the home city
   *    slides ~200 km off the STARBOARD side instead of vanishing under the nose.
   *  • LEAD (START_TRACK_LEAD_DEG): the spawn is backed off along-track so the city first appears AHEAD, then drifts
   *    past abeam.
   *
   * Languages.descending picks the southbound (descending) solution of subPointToOrbit (e.g. English over the
   * Eastern Seaboard).
   *
   * The same orbit also re-derives the FIELD regime (regimeFromStartOrbit → DebrisField.reseatFieldRegime), so a
   * mid-menu language switch doesn't leave the field on the boot language's plane. Orbits only (sma/ecc preserved);
   * an unchanged language is a value-compared no-op. Runs after the player writes so the welcome cluster's lazy
   * first-frame spawn lands on the re-seated plane.
   *
   * route-1109 lane C: `entry` is the start city's language entry; absent, the settings language (every new start). Continue
   * passes the save's own (`gameState.startLang`, saved), so a save made at 45 degrees stays at 45 under another language.
   * The UI language is not touched.
   *
   * @param {object|null} [entry] language entry whose start city to use (default: the settings language)
   * @param {number} [dateMs] the game date she starts at (Reality 7: Earth's turn angle at it aims her track over the city); default the game clock's now
   */
  _applyStartLocation(entry, dateMs) {
    const { player, debrisField } = this._refs;
    if (!player || !player.orbit) return;
    const lang = entry || settingsManager.getLanguageEntry();
    const orbit = computeStartOrbit(lang, Number.isFinite(dateMs) ? earthAngleRad(dateMs) : gameEarthAngleRad());
    if (!orbit) return;

    player.orbit.inclination = orbit.inclination;
    player.orbit.raan = orbit.raan;
    player.orbit.trueAnomaly = orbit.trueAnomaly;
    // subPointToOrbit() (OrbitalMechanics.js) assumes a circular orbit with argPerigee=0; nothing else resets them
    // on restart, so a thrusted session would mis-aim the anchor pass.
    player.orbit.eccentricity = 0.0001;
    player.orbit.argPerigee = 0;
    // route-1101 lane S2: a new game's node gap to the station, from her start city's node (English: -169.6 deg). A load sets it
    // again from the save right after this (or from the start city's table, for a save from before it).
    gameState.stationNodeGapDeg = initialGapDeg(lang && lang.code);
    gameState.stationJoined = false;     // route-1107-d2: a new start is in her own plane
    gameState.startLang = lang && typeof lang.code === 'string' ? lang.code : null;   // route-1109 lane C: the city this orbit came from (saved)

    // The field shares the player's plane from the SAME orbit computation. The typeof guard keeps legacy mocks
    // (no reseatFieldRegime) working.
    if (debrisField && typeof debrisField.reseatFieldRegime === 'function') {
      debrisField.reseatFieldRegime(regimeFromStartOrbit(orbit));
    }
  }

  /**
   * Stage the opening light for a FRESH game start. Called ONLY from the new-game menu paths (MENU_START /
   * MENU_FAST_START), right after _applyStartLocation, so the start orbit IS the spawn point. Deliberately NOT called
   * on Continue (saved games keep the real-clock sky), game-over Retry/Continue, or any mid-session path; the staged
   * offset becomes the anchor the stylized day/night cycle runs forward from (SunLight.stageOpeningLight).
   * The typeof guard keeps legacy mocks (refs without sunLight) working.
   */
  _stageOpeningLight() {
    const { player, sunLight } = this._refs;
    if (!sunLight || typeof sunLight.stageOpeningLight !== 'function') return;
    if (!player || !player.orbit) return;
    const cart = orbitToSceneCartesian(player.orbit);
    if (cart && cart.position) sunLight.stageOpeningLight(cart.position);
  }

  /**
   * Reset game state for new attempt.
   *
   * @param {object} [opts]
   * @param {boolean} [opts.keepOpeningDance=false] — true only for a NEW-GAME start (MENU_START / MENU_FAST_START),
   *   which binds the sim ship to a live opening dance right after this returns, so the finished pose must NOT be
   *   applied here. Every other caller lands on `openingDance.endState()`, which also stops a dance in flight.
   */
  resetGame(opts) {
    const keepOpeningDance = !!(opts && opts.keepOpeningDance);
    // owner 2026-10-28: a new game says "first debris field" even when the field map is off; CONTINUE posts the start
    // lines itself after the load (the saved field is known only then).
    const newGame = !!(opts && opts.newGame);
    const deferStartLine = !!(opts && opts.deferStartLine);
    const armNow = !!(opts && opts.armNow);
    const atStart = !!(opts && opts.atStart);
    const {
      player, armManager,
      cameraSystem, resourceSystem,
    } = this._refs;
    // targetSelector, debrisWireframe, kesslerSystem: singletons / self-reset via GAME_RESET

    // No big piece is pending any more. Cleared BEFORE GAME_RESET and the arms' reset, so a rack that drops its
    // piece says nothing and the restored-piece retry list is forgotten.
    this._demoArmed = false;                // demo mode: a new run (a new game, a CONTINUE) starts un-armed, un-ended (DemoEnd.js)
    this._demoEnded = false;
    bigPieces.clear();
    this._job = null;                       // the jobs board starts again (a CONTINUE brings the saved posting back after this)
    this._removalJob = null;
    this._removalTold = null;
    this._pressJob = null;
    this._pressTold = null;
    this._insurerJob = null;
    this._insurerTold = null;
    this._partJob = null;
    this._partTold = null;
    this._jobState = newBoardState();
    this._jobDoneOn = false;
    this._unplacedBig = [];
    this._meltFinals = [];                  // no melted piece waits to be let go, no save is owed
    this._meltBallsReset();                 // no tip waits for its sun oven to fold, no receiver glows
    this._goneBags = [];                    // no let-go bag is left to take off the field
    this._gasJobs = null;                   // no gas job runs or waits (DECISIONS §106 rule 8: jobs live in memory only)
    this._meltSaveOwed = false;

    // Notify self-resetting systems (CommsSystem, KesslerSystem, TutorialSystem, TrawlManager)
    eventBus.emit(Events.GAME_RESET);

    gameState.reset();
    // A NEW game gets its own first-start date and storm calendar (stamped on first use, SunStorms.js); a continue loads the save's after this,
    // and a game-over retry (no newGame) keeps the date it had.
    if (newGame) { gameState.skyStartMs = null; gameState.skySeed = null; gameClock.reset(); }   // (the game's no-date clock starts fresh too)
    scoringSystem.reset();
    resourceSystem.reset();

    player.orbit.semiMajorAxis = Constants.EARTH_RADIUS + Constants.START_ALTITUDE;
    player.orbit.trueAnomaly = 0;

    // A retry never inherits a furled array.
    if (player.resetRosaFurlState) player.resetRosaFurlState();
    // owner 2026-09-09: a run can end with the flower FOLDED (lock armed, FEEP inhibited, ROSA held centred); retry
    // snaps it to the STOW bud, lock + hold cleared (one THERMAL_FLOWER_RELEASED if armed). No-op unfitted.
    if (player.snapFlowerToStow) player.snapFlowerToStow();

    // silent: a reset clear, not a real target loss (no audio earcon). Emits TARGET_CLEARED → DebrisWireframe self-clears.
    targetSelector.setTarget(null, { silent: true });

    if (armManager) armManager.reset();
    // Nothing of the reel push (gathered Δv, the turn it kicked) survives into the next run.
    if (player && player.clearReelPushState) player.clearReelPushState();
    // The standard wheel kit stays aboard (DECISIONS §57 rows 4-5, `resetWheelState` keeps it); only the wheels' spin is cleared, and
    // the run's bought wheel kit (a continued save's old purchase replays idempotently) goes with its purchases.
    if (player && player.resetWheelState) player.resetWheelState();

    // Every path that does NOT run the opening dance (CONTINUE, GAMEOVER retry, reduced motion, flag off, ?shot
    // harness) lands on the open pose, so a packed ship is never seen outside a running dance. AFTER
    // armManager.reset() (which parks the daughters at α 0) so the strut latch survives. The new-game start is the
    // one exception (`keepOpeningDance`): it binds the sim ship to the live progress in the same tick.
    if (player && !keepOpeningDance) {
      openingDance.endState(player, { newGame, deferStartLine, armNow, atStart });
    }

    this.approachTarget = null;
    this.approachComplete = false;

    if (cameraSystem) {
      cameraSystem.setView(CameraViews.CHASE);
    }

    powerDistribution.reset();

    const { shopScreen } = this._refs;
    if (shopScreen) shopScreen.setContractMass(0);
    this._elevatorWinTriggered = false;
    this._winTriggered = false;

    this._firstOrbitalView = true;
    this._suppressIntroZoom = false;
    this._firstTimeComms = new Set();

    if (this._scoreGroupTimer !== null) {
      timerManager.clear(this._scoreGroupTimer);
      this._scoreGroupTimer = null;
    }
    // Also kill the shop-trigger debounce, so no stale "return to depot" transition fires after a Game Over reset.
    if (this._shopTimeoutId !== null) {
      timerManager.clear(this._shopTimeoutId);
      this._shopTimeoutId = null;
    }
    // An open depot invitation belongs to the game that just ended.
    this._closeDepotInvitation('reset');
    this._setResupplyStop(false);         // a new run starts mid-mission
    this._pendingMissionStart = null;     // ... with no held mission start
    this._trip.abort();                   // ... and no trip (no mission start, the plume and the hold released)
    this._deferredBoundary = null;        // a boundary deferred by that trip dies with it
    this._strandedS = 0;                  // no stranded spell
    this._callOffered = false;            // nor an offered call
    timerManager.clearByOwner(this);
  }

  // --- upgrades ---

  /** Apply purchased upgrades to game systems */
  applyUpgrades() {
    // Upgrades are applied via individual events as they're bought
  }

  /**
   * The elevator-contract GAME_WIN, in ONE place: fired from SHOP_DEPLOY after the full-screen shop (SHOP → WIN is
   * invalid, so it waits for ORBITAL_VIEW) and directly from CONTRACT_COMPLETE when the contribution lands in
   * gameplay (the CARGO pane). The GAME_WIN handler's `_winTriggered` guard keeps the WIN single whichever path
   * fires first. Tags the win so the GameOverScreen shows the elevator variant and the endgame codex unlocks gate.
   * @private
   */
  _fireElevatorWin() {
    const { shopScreen } = this._refs || {};
    const totalMassKg = (shopScreen && typeof shopScreen.getContractMass === 'function')
      ? shopScreen.getContractMass() : 0;
    eventBus.emit(Events.GAME_WIN, {
      ...scoringSystem.getStats(),
      winType: 'elevator',
      totalMassKg,
    });
  }

  /**
   * Apply a specific upgrade effect — routes to the correct system(s) via the exported EFFECT_ROUTES map. Every
   * catalog effect is guaranteed a route by test-shop-effects.js, so a shop item can't be silently inert.
   * @param {object} data — { effect, value, id, ... } (the catalog row)
   * @param {{ restore?: boolean }} [opts] — restore=true is the MENU_CONTINUE load path, where
   *   ResourceSystem.restore() has already set absolute maxes; the RESOURCE_SYSTEM route is then skipped for
   *   RESOURCE_RESTORED_EFFECTS to avoid double-counting cumulative bumps (e.g. batteryMax). Purchase and
   *   GAMEOVER_CONTINUE (from a reset base) pass no opts → full route.
   */
  applyUpgradeEffect(data, opts = {}) {
    const { player, armManager, resourceSystem, cargoSystem } = this._refs;
    // kesslerSystem / captureNetSystem: imported singletons

    for (const target of resolveEffectRoute(data.effect, opts)) {
      switch (target) {
        case RESOURCE_SYSTEM:
          resourceSystem.applyUpgrade(data);
          break;
        case PLAYER:
          player.applyUpgrade(data);
          break;
        case ARM_MANAGER:
          if (armManager) armManager.applyUpgrade(data, opts);
          break;
        case CARGO_SYSTEM:
          if (cargoSystem) cargoSystem.applyUpgrade(data);
          break;
        case SENSOR_EVENT:
          eventBus.emit(Events.SENSOR_UPGRADE, data);
          break;
        case KESSLER_SYSTEM:
          kesslerSystem.applyUpgrade(data);
          break;
        case CAPTURE_NET:
          captureNetSystem.loadOneMotherNet();
          break;
        case DAUGHTER_NET:
          // One net into the first docked daughter of that type with room (a consumable: no ownership record).
          if (armManager) armManager.addDaughterNet(DAUGHTER_NET_EFFECT_TYPE[data.effect]);
          break;
        case RUNTIME:
          // No apply-time action — checked at runtime via _hasUpgrade.
          break;
        case ARM_MANAGER_EVENT:
          // Handled by ArmManager's own UPGRADE_PURCHASED listener — do not
          // re-dispatch here (would double-apply on purchase).
          break;
      }
    }

    // UPGRADE_APPLIED is emitted here, the single point every applied upgrade flows through (purchase, restore,
    // gameover-continue), so codex entries keyed to it (tether_materials, trackable_vs_dark, mpd_burst fallback)
    // unlock and legacy saves repair on load. Codex unlock is idempotent, so re-emitting on restore is harmless.
    eventBus.emit(Events.UPGRADE_APPLIED, {
      id: data.id,
      effect: data.effect,
      name: data.name,
    });
  }

  // --- save / load ---

  /**
   * Save current game state to localStorage.
   * @param {{ gameOver?: boolean }} [opts] - `gameOver: true` ONLY from the GAME_OVER entry; the save then carries
   *   `gameOver: true` so menu CONTINUE applies the game-over CONTINUE rule. Every other call writes no flag.
   */
  saveGame(opts) {
    // No save mid-flight to a field: it would hold the gas billed so far and the field she LEFT (a trip is not saved as
    // a trip). A reload then finds the mission-boundary save (field she left, gas before the trip); the arrival writes
    // the next. A game-over save is always written.
    // Nor while a called satellite is on its way (the 1,000 credits are paid in memory, the berth is not there yet): a
    // reload finds the save from before the call, and the stuck spell offers the call again.
    if (this._trip && (this._trip.isCalling() || (this._trip.isBurning() && this._trip.field)) && !(opts && opts.gameOver === true)) return;
    const { shopScreen, resourceSystem } = this._refs;
    const scoring = scoringSystem.serialize();
    const resources = resourceSystem.serialize();
    // A spin kit a daughter carries is out of the mother's stock (taken at launch) but not lost: a save while she is out counts it back
    // (plan debris-1 K fix F1), so a reload (she starts docked) finds the stock whole, at most `SPIN_KIT.MAX_ABOARD`.
    const kitsAboard = ((this._arms() || {}).arms || []).filter((a) => a && a._kitAboard === true).length;
    if (kitsAboard > 0) resources.spinKits = Math.min(Constants.SPIN_KIT.MAX_ABOARD, (Number(resources.spinKits) || 0) + kitsAboard);
    // A game-over save carries no gas levels: CONTINUE after a game over is a fresh attempt (like retry), so the load
    // falls back to the start fill. Every other save keeps the levels.
    if (gameState.currentState === GameStates.GAME_OVER) {
      delete resources.xenon;
      delete resources.coldGas;
      delete resources.indiumStoreKg;   // a fresh attempt starts the indium store empty too
      delete resources.dragSails; delete resources.capsules;       // ... and with no drag sails and no reentry capsules
      delete resources.spinKits;                                   // ... and no spin kits
    }
    const upgrades = shopScreen.getSerializableUpgrades();

    const saveData = {
      gameOver: !!(opts && opts.gameOver === true),
      // The stop survives a reload inside the game-over shop (see MENU_CONTINUE).
      resupplyStop: (opts && typeof opts.resupplyStop === 'boolean') ? opts.resupplyStop : this._atResupplyStop === true,
      credits: scoring.credits,
      totalScore: scoring.totalScore,
      missionNumber: scoring.missionNumber,
      debrisCleared: scoring.debrisCleared,
      captureCreditsEarned: scoring.captureCreditsEarned,
      upgrades: upgrades,
      resourceMaxes: resources,
      power: powerDistribution.serialize(),
      // Fleet launch-speed dial (restored after the upgrade replay so the equipped spring tier clamps it).
      launchSpeed: this._refs.armManager?.getFleetLaunchSpeed?.(),
      contractMassKg: shopScreen ? shopScreen.getContractMass() : 0,
      // Preserve profile-permanent ceremony flags, else the whitelist resets to defaults (false) and drops flags
      // like FIRST_NET_DEPLOY / FIRST_DEPOT_VISITED set via setCeremonyFlag.
      ceremonyFlags: persistenceManager.peek()?.ceremonyFlags || {},
      stats: {
        totalCaptures: scoring.totalCaptures,
        manualCaptures: scoring.manualCaptures,
        missionsCompleted: scoring.missionsCompleted,
        bestMissionScore: scoring.bestMissionScore,
        bestStreak: scoring.bestStreak,
        debrisByTier: scoring.debrisByTier,
      },
    };

    // DECISIONS §34 row 10: each daughter's ion fuel and cold gas ride in the save, so a reload keeps the fuel she had
    // spent. A game-over save carries none (CONTINUE is a fresh attempt: every tank full).
    if (gameState.currentState !== GameStates.GAME_OVER && this._refs.armManager && typeof this._refs.armManager.getSupplyState === 'function') {
      saveData.daughters = this._refs.armManager.getSupplyState();
    }

    // Reaction wheels: the stored spin (N·m·s, [x, y, z]) rides in the save when the kit is aboard; a game-over save
    // carries none. No kit: no key.
    if (gameState.currentState !== GameStates.GAME_OVER && this._refs.player && typeof this._refs.player.getWheelState === 'function') {
      const wheelH = this._refs.player.getWheelState();
      if (wheelH) saveData.wheelH = wheelH;
    }

    // FIELDS_BY_HEIGHT: the field she is at, which pieces of each field are left, and the days the trips have added.
    // `serialize()` answers null with the flag off.
    const fieldsSave = this._refs.fieldRegistry ? this._refs.fieldRegistry.serialize() : null;
    if (fieldsSave) {
      saveData.fields = fieldsSave;
      if (gameState.shipDays > 0) saveData.shipDays = gameState.shipDays;
      const spins = this._refs.debrisField && typeof this._refs.debrisField.exportStoredSpins === 'function' ? this._refs.debrisField.exportStoredSpins() : null;
      if (spins) saveData.fieldSpins = spins;   // DECISIONS §70 row 2: the spins of the pieces she left, with the ship day each was left
    }
    // Plan sky-1116: the game date's first-start day and the storm calendar's seed, once stamped (SunStorms.js); no key before, so older and test saves are unchanged.
    if (Number.isFinite(gameState.skyStartMs)) saveData.skyStartMs = gameState.skyStartMs;
    if (Number.isFinite(gameState.skySeed)) saveData.skySeed = gameState.skySeed;
    // route-1101 lane S2: the station node gap, with the fields block (after it, not beside `shipDays`: lane W2 adds its line there)
    if (fieldsSave && Number.isFinite(gameState.stationNodeGapDeg)) saveData.stationNodeGapDeg = gameState.stationNodeGapDeg;
    if (typeof gameState.startLang === 'string') saveData.startLang = gameState.startLang;   // route-1109 lane C: the start city her tilt, node and station come from, so a load under another language keeps them
    if (fieldsSave && gameState.stationJoined === true) { saveData.stationJoined = true; saveData.stationJoinedCity = cityStationKey(this._herIncDeg()); }     // route-1107-d2: with the city key of her tilt (null at New York), so a load under another language does not keep it
    // The worn parts (ShipWear.serialize: null while nothing is worn, so a fresh save is byte-identical).
    const wearSave = shipWear.serialize();
    if (wearSave) saveData.shipWear = wearSave;

    // The big pieces still aboard (counted at the catch, paid when disposed of), each with its fate and holder, so a
    // reload puts them back on her. A game-over save carries none.
    if (gameState.currentState !== GameStates.GAME_OVER) {
      const pending = bigPieces.serialize(this._refs.player && this._refs.player.quaternion);
      if (pending.length) saveData.bigPieces = pending;
      const jobs = jobToSave(this._job);                         // the jobs board's posting (none: no key; a game-over save carries none)
      if (jobs) saveData.jobs = jobs;
      const board = jobBoardToSave(this._jobState, this._removalJob, this._pressJob, { insurer: this._insurerJob, part: this._partJob });   // the agency, press, insurer and part jobs and the counts (none: no key, so an old reader sees the bounty alone)
      if (board) saveData.jobBoard = board;
      // The hold (orbit metal the furnaces made, and the small catches' metal). Written only when it holds something.
      const cs = this._refs.cargoSystem;
      const hold = cs && typeof cs.serialize === 'function' ? cs.serialize() : null;
      if (hold && hold.entries.length) saveData.cargoHold = { entries: hold.entries };
    }

    // Let self-managing systems contribute their state (e.g. SubsystemEvents)
    eventBus.emit(Events.PERSISTENCE_GATHER, saveData);

    persistenceManager.save(saveData);
  }

  // --- depot and chapters (docs/ladder/08-workbench.md §5 D3) ---

  /**
   * Is a depot STOP pending: the boundary dwell timer (`_shopTimeoutId`: the card's COMPLETE_CARD_MS with the ladder
   * on, a silent 2500 ms with it off) scheduled and not yet fired? The mission-keyed onsets (MissionCoach chapters,
   * the ISS / Starlink bosses) ARM on MISSION_START, which fires on the boundary catch in the same handler BEFORE
   * `_onMissionBoundary` schedules the stop, and hold while this is true, so a boss never starts under the depot
   * overlay; they fire on the first gameplay frame after the SHOP closes (the timer nulls itself when it fires).
   * An invitation (every chapter with the ladder on — owner 2026-10-05, DECISIONS §14 — unless
   * MISSIONS.FORCED_DEPOT_STOP is on) schedules nothing → false → the onset fires at once. Wired to the three
   * consumers as a predicate by main.js (`_bossLifecycle.MissionOnset` is the shared rule). Read-only.
   *
   * With the ladder on the stop is not a GameState (the break happens IN gameplay, the REFIT drawer open), so the
   * hold ALSO covers the WORKBENCH BREAK: true from `_stopAtWorkbench` (WORKBENCH_STOP) until the hub's
   * WORKBENCH_RESUME (both drawers closed) or any exit from gameplay. Ladder off, `_workbenchBreak` is never set.
   * @returns {boolean}
   */
  isDepotStopPending() {
    return this._shopTimeoutId != null || this._workbenchBreak;
  }

  /** @private The ladder flag, read live (tests flip it per rig). */
  _ladderOn() {
    return !!(Constants.LADDER && Constants.LADDER.ENABLED);
  }

  /**
   * What a credited catch does with the mission start.
   *
   * The credit tick pays, narrates and (on a boundary) invites; it does not also start the next mission while the
   * catch is still at the nose (that piled the mission's pieces, lines and a collision-avoidance burn on top of it;
   * archive/research/2026-10-capture-repros.md, Repro C). So a PARKED credit (the catch sits at the nose) that lands
   * on a mission boundary with the depot-invitation branch live (the same test `_onMissionBoundary` applies) keeps
   * `start` until the catch is off the nose (`_releaseMissionStartFor`) or the cap runs out (`update`). Everything
   * else (a daughter-fed catch, a non-boundary clear, the forced stop, the ladder off) runs `start` at once.
   * A credit arriving during a hold drops the old hold first, then decides itself (ScoringSystem's dedupe means one
   * start).
   * @param {{debrisId?: number|string, parked?: boolean}} data - the CATCH_PROCESSED payload
   * @param {() => void} start - fires the mission transition (scoringSystem.checkMissionTransition)
   * @private
   */
  _startMissionAfterCredit(data, start) {
    // A catch credited while the trip waits for its daughters or burns starts nothing: the burn's end runs the
    // scorer (`start` of the trip), which starts whichever mission is then due.
    if (this._trip.isActive()) return;
    const M = Constants.MISSIONS;
    const debrisCount = gameState.debrisCleared;
    const { missionsCompleted, perMission, debrisUntilShop } = getMissionProgress(debrisCount);
    const atBoundary = debrisCount > 0 && debrisUntilShop === perMission;
    // Demo mode (DemoEnd.js): the credit that completes the demo's last mission arms the end; the mission after it never starts.
    // Once armed, a later non-boundary credit (a daughter's catch while the 5th waits at the nose) must neither start the
    // mission nor drop the held start: the hold stays and its release goes through `_demoStart` (the card opens).
    if (this._demoArmed && !atBoundary) return;
    this._pendingMissionStart = null;
    if (atBoundary) this._demoArm(debrisCount);
    // At a boundary the next mission starts when the burn to it ends, not now. `go` is also the continuation a held
    // start releases into (every release path ends in `p.start()`): hold until the catch is off the nose, burn, start.
    const go = atBoundary ? () => this._beginTripThen(start) : start;
    // Mirror of _onMissionBoundary's invitation test; keep the two in step (test-FifthCatchCalm pins that they agree).
    const invites = this._ladderOn() &&
      (!M.FORCED_DEPOT_STOP || missionsCompleted > M.FORCED_DEPOT_CHAPTERS);
    // A daughter's rack credit (source 'rack') is not a catch sitting at the nose: nothing to wait for.
    if (data && data.parked && data.source !== 'rack' && data.debrisId != null && atBoundary && invites && gameState.isGameplay()) {
      this._pendingMissionStart = { debrisId: data.debrisId, elapsedS: 0, start: go };
      return;
    }
    go();
  }

  /**
   * Begin the transfer trip, with `start` (the mission transition) as what runs when the burn ends.
   * The trip needs a ship and gameplay; without them (or with FEATURE_FLAGS.TRANSFER_TRIP off) the mission starts
   * at once.
   * @param {() => void} start
   * @private
   */
  _beginTripThen(start) {
    if (this._demoEnded) return;   // demo mode: nothing leads on once the end is out (DemoEnd.js)
    start = this._demoStart(start);
    const r = this._refs;
    if (!Constants.isFeatureEnabled('TRANSFER_TRIP') || !r || !r.player || !gameState.isGameplay()) { start(); return; }
    this._syncTripDeps();
    // FIELDS_BY_HEIGHT on: the boundary flies her to another field: the one the player picks on the "where next"
    // list, or with no floor 4 to ask on the nearest she can reach (`FieldRegistry.defaultNext`); none = she stays
    // and the next mission starts at once. The arrival adds the profile's days to the ship's clock, starts the
    // mission (MISSION_START lays the field out) and saves.
    const reg = r.fieldRegistry;
    if (reg && reg.isOn()) {
      if (this._trip.isActive()) return;           // a trip is already on its way (or she is choosing): its arrival starts whichever mission is due
      // With floor 4 there to ask on, the player picks the field (or Stay) on the LEO map; the trip waits in phase `choose`.
      if (this._whereNextOn) { this._openWhereNext(start); return; }
      // A berthed save loaded with no list to ask on (`?ladder=0`) lets go of the satellite first, so buying closes;
      // the nearest field is read while she is still berthed (every field counts, from the satellite) and flown to
      // with the berth gone (a trip that cannot go would otherwise open a choice nobody can answer). With nowhere to
      // fly she goes back to her field.
      const berth = typeof reg.berthedSatellite === 'function' ? reg.berthedSatellite() : null;
      const field = reg.defaultNext();
      if (berth) { this._leaveBerth(berth); this._clearBerth(); }
      if (!(field && this._flyToField(field, start))) {
        if (berth && typeof reg.setHeight === 'function') reg.setHeight(reg.currentField().altKm);
        start();
      }
      return;
    }
    // A credit that reached the next boundary DURING the trip ran no boundary then (see the credit handler); it runs
    // now, once the burn has ended and the mission it started has fired MISSION_START.
    this._trip.begin(() => {
      start();
      this._runDeferredBoundary();
    });
  }

  /**
   * @private Begin the trip to `field`. The arrival adds the profile's days to the ship's clock, starts the mission
   * (MISSION_START lays the field out), runs the boundary a mid-trip credit reached, and saves.
   * @param {object} field a FieldRegistry field
   * @param {() => void} start the mission transition
   * @returns {boolean} false = the gas does not cover the whole profile (nothing begins; the words were said)
   */
  _flyToField(field, start) {
    const reg = this._refs && this._refs.fieldRegistry;
    const toSat = !!(reg && typeof reg.satelliteById === 'function' && reg.satelliteById(field.id));
    const fromBerth = !!(reg && typeof reg.isBerthed === 'function' && reg.isBerthed());
    const fromFree = !!(reg && typeof reg.isFree === 'function' && reg.isFree());       // the free place of a push-down is no field to start a mission at
    const began = !!this._trip.begin(() => {
      const leg = this._trip.lastLeg;
      this._trip.lastLeg = null;
      if (leg) gameState.shipDays += leg.days;
      if (leg) this._advanceStationGap(leg);                    // route-1101 lane S2: the node gap moves with the leg's days
      // A trip to the satellite that arrived berths her (no mission starts: the same start waits for the field she
      // picks from there). One that could not go (`_stay`: no gas once planned with her real mass, her nose could not
      // be pointed) is a refused pick, from the berth too: she is where she was and the list is back.
      if (toSat && leg) { this._arriveAtSatellite(field, start); return; }
      if (!leg && (toSat || fromBerth || fromFree)) { this._tripCouldNotGo(start, fromBerth); return; }
      // route-1101 lane S2: she is at a new field (the ISS boss arms here when she is at the station field, lined up)
      if (leg) eventBus.emit(Events.FIELD_ARRIVED, { fieldId: field.id, altKm: field.altKm, stationNodeGapDeg: gameState.stationNodeGapDeg });
      start();
      this._runDeferredBoundary();
      if (leg) this.saveGame();
    }, { field });
    if (began) this._extraDeparted();                           // plan route-1130 lane B: a boss forgets the pieces she leaves, only once the trip has really begun
    return began;
  }

  /**
   * @private The trip to the resupply satellite has arrived (the registry has berthed her). The berth opens (buying,
   * collar catches handed over), the game saves, and the list opens again from here with the SAME mission start kept:
   * no mission starts at the satellite, and a boundary a mid-choice credit deferred waits for the field she picks.
   * @param {object} sat the satellite @param {() => void} start the mission transition kept for the field pick
   */
  _arriveAtSatellite(sat, start) {
    this._enterBerth(sat, false); this._capsuleHandOver();    // fix F2: a capsule aboard takes a kept part home at the satellite berth too (the route walker pays it there)
    this.saveGame();
    this._openWhereNext(start, { said: true });
  }

  /**
   * @private The berth proper (arrival, or a trip from it that could not go and put her back). `again`: the second
   * kind (the floor and the line were done at the first berth).
   * @param {object} sat @param {boolean} again
   */
  _enterBerth(sat, again) {
    this._handOverCollarCatches();
    this._handOverMarkedPieces();                                        // every big piece on a rack marked for the satellite
    this._setResupplyStop(true);                                         // buying and selling open (the same flag today's stop uses)
    if (!again) {
      // The first-depot floor moves here (the boundary no longer opens the invitation that paid it): once per profile.
      if (this._applyFirstDepotFloor()) this._firstVisitOwed = true;
      eventBus.emit(Events.COMMS_MESSAGE, { text: this._berthLine(), priority: 'info', _keep: true });
    }
    eventBus.emit(Events.RESUPPLY_BERTH, { phase: 'berthed', satId: sat.id, altKm: sat.altKm });
  }

  /**
   * @private A catch still mated at her nose collar (no free tip on the trip) goes to the satellite first. It was
   * paid at the mate (CATCH_PROCESSED { parked: true }), so the hand-over credits nothing: the net leaves the system
   * and the body leaves the field (`removeDebris`: its row was already taken at the credit). Catches on the daughters'
   * racks and the radiator tips stay with her.
   */
  _handOverCollarCatches() {
    const cns = captureNetSystem;
    const df = this._refs && this._refs.debrisField;
    if (!cns || typeof cns.handOverCollarCatch !== 'function') return;
    // A pending big piece at the collar is one no daughter could take; the satellite berths at the collar, so it takes
    // that piece too (any fate) and PAYS it as the satellite fate: planned first, gone (paid) only when a line out
    // passes. Until then it stays on the collar and the satellite waits (`setDockGate`): nothing is paid for a piece
    // it cannot take.
    const atCollar = bigPieces.pendingAboard().filter((e) => e.holder === 'collar').map((e) => e.debris);
    if (atCollar.length && this._askSatellite(atCollar, { atCollar: true })) return;
    for (let i = 0; i < 8; i++) {                                        // (one collar: the loop is only a bound)
      const id = cns.handOverCollarCatch();
      if (id == null) break;
      // No satellite entity to draw it (a headless run): the body leaves at once. Partly melted: paid on what is left, no collector.
      const body = df && typeof df.getDebrisById === 'function' ? df.getDebrisById(id) : null;
      if (body && bigPieces.isPending(body)) {
        const pay = this._satellitePay(body);
        const lead = this._meltShare(body) < 1 ? `The satellite took what was left of the ${pieceName(body)} from your nose: `
          : `No daughter could take the ${pieceName(body)}, so the satellite takes it: `;
        this._takeBySatellite(body);
        this.disposeBigPiece(id, { fate: 'satellite', totalCr: pay.totalCr, line: `${lead}${payLine(body, pay)}` });
        continue;
      }
      if (df && typeof df.removeDebris === 'function') df.removeDebris(id);
    }
  }

  // --- hand a big piece to the resupply satellite (DECISIONS §33 row 16 "hand it to a satellite") ---

  /** @private The share of a piece still to pay: 1 whole, less when the furnaces have melted part of it (`_disposal.meltDoneKg` of `massAtCatch`). */
  _meltShare(d) {
    const x = d && d._disposal;
    const done = x && Number.isFinite(x.meltDoneKg) ? x.meltDoneKg : 0;
    if (!(done > 0)) return 1;
    const total = Number.isFinite(x.massAtCatch) && x.massAtCatch > 0 ? x.massAtCatch : d.mass;
    return total > 0 ? clamp01(1 - done / total) : 1;
  }

  /**
   * @private What the satellite pays for a piece: whole, `fatePay(d, 'satellite')`; partly melted, (removal fee +
   * parts after the owner's share) x the share still left, collector 0 (not whole). Valued on the mass it had when caught.
   */
  _satellitePay(d) {
    const r = this._meltShare(d);
    if (r >= 1) return fatePay(d, 'satellite');
    const x = d._disposal || {};
    const view = (d.isBag === true || !(x.massAtCatch > 0)) ? d : { type: d.type, owner: d.owner, mass: x.massAtCatch };
    const lines = [];
    for (const l of fatePay(view, 'satellite').lines) {
      if (l.key === 'collector') continue;
      const cr = Math.round(l.cr * r);
      if (cr > 0) lines.push({ ...l, cr, ...(l.shareCr > 0 ? { shareCr: Math.round(l.shareCr * r) } : {}) });
    }
    return { fate: 'satellite', totalCr: lines.reduce((t, l) => t + l.cr, 0), lines };
  }

  /**
   * @private The satellite's arm takes the piece (pinned to the grip until the stow, then removed); with no satellite
   * entity to draw it (a headless run) it is removed at once. Callers ask `canTake` BEFORE freeing or paying a piece
   * (`_handOverPiece`), so a take the satellite refuses never gets here with a satellite present.
   */
  _takeBySatellite(d) {
    const df = this._refs && this._refs.debrisField;
    const remove = () => { if (df && typeof df.removeDebris === 'function') df.removeDebris(d.id); };
    d._disposed = true;                                                  // never lockable or catchable again
    const sat = activeResupplySatellite();
    if (sat && typeof sat.takePiece === 'function') {
      // A satellite that refuses takes nothing: the piece is NOT removed undrawn.
      if (sat.takePiece(d, { debrisField: df, onDone: remove })) return true;
      d._disposed = false;
      return false;
    }
    remove();
    return true;
  }

  /**
   * @private Ask the satellite to take these pieces (still on their holders). It plans each in the order it will take
   * them, against her hull, her daughters and the other pieces (`ResupplySatellite.requestTakes`: rack pieces after the
   * radiators have folded to 90 deg, planning spread over the next frames) and calls back with the ones it can take:
   * each is detached, taken and paid in that frame. A piece it cannot reach gets a comms line and stays aboard, unpaid,
   * its fate still `satellite`: nothing vanishes. The satellite waits at hover until its plans are done; a piece on the
   * collar it cannot take keeps the collar occupied. A piece moving between holders (`_pieceInTransit`) is not planned:
   * the satellite waits for it (`ResupplySatellite.awaitSeated`) and it is asked for again once seated.
   * @param {object[]} pieces the ledger's bodies
   * @param {{atCollar?: boolean, noWait?: boolean}} [o] `atCollar`: the berth's own hand-over of the nose piece (its own pay line); `noWait`: ask now even for a
   *   piece in transit (the wait for it timed out: the old answer, a line)
   * @returns {boolean} false = there is no satellite entity to ask (the caller hands them over as before)
   */
  _askSatellite(pieces, { atCollar = false, noWait = false } = {}) {
    const sat = activeResupplySatellite();
    if (!sat || typeof sat.requestTakes !== 'function') return false;
    const asked = pieces.filter((d) => d && bigPieces.isPending(d) && !sat.hasPiece(d));
    const waits = !noWait && typeof sat.awaitSeated === 'function' ? asked.filter((d) => this._pieceInTransit(d)) : [];
    const list = waits.length ? asked.filter((d) => !waits.includes(d)) : asked;
    const collar = list.filter((d) => bigPieces.holderOf(d.id) === 'collar');
    const racks = list.filter((d) => !collar.includes(d));
    const waitFor = (ds) => sat.awaitSeated(ds, {
      moving: (d) => this._pieceInTransit(d),
      // Asked for again only if it is still on the collar (the collar asks for pieces of any fate) or is marked for the
      // satellite: a push or keep piece that flew from the nose to a rack is no business of hers (she would fold her
      // radiators and plan a take for nothing).
      onSeated: (seated, timedOut) => {
        const mine = (d) => bigPieces.isPending(d) && (bigPieces.holderOf(d.id) === 'collar' || (d._disposal && d._disposal.fate === 'satellite'));
        this._askSatellite(seated.filter(mine), { atCollar, noWait: timedOut });
      },
    });
    const settle = (group, ok, collarGroup) => {
      for (const d of group) {
        if (!bigPieces.isPending(d)) continue;                           // (disposed some other way while it was planned)
        if (!collarGroup && !(d._disposal && d._disposal.fate === 'satellite')) continue;   // (the fate was changed while it was planned)
        if (ok.has(d) && this._handOverPiece(d, { collarLead: collarGroup && atCollar })) continue;
        // The piece left its holder while it was planned (the nose hand-off came due in the middle): wait for it again.
        if (!noWait && typeof sat.awaitSeated === 'function' && this._pieceInTransit(d) && waitFor([d])) continue;
        // No line out (or it could not be taken after all: the plan went stale, it could not be freed): it stays aboard, unpaid, its fate unchanged
        eventBus.emit(Events.COMMS_MESSAGE, { text: `The satellite could not reach the ${pieceName(d)}. It stays aboard.`, priority: 'info', _keep: true });
      }
      // A piece still on the collar (no line out, or not freed): the satellite waits for the collar to clear before it
      // docks; after the cap (`TAKE_WAIT_MAX_S`) it says so and goes away WITHOUT docking: no hover for good, no
      // visits for swaps while it is on her nose.
      if (collarGroup && group.some((d) => bigPieces.isPending(d) && bigPieces.holderOf(d.id) === 'collar')) {
        sat.setDockGate(() => bigPieces.pendingAboard().some((e) => e.holder === 'collar'), {
          onGiveUp: () => {
            for (const e of bigPieces.pendingAboard()) {
              if (e.holder === 'collar') eventBus.emit(Events.COMMS_MESSAGE, { text: `The ${pieceName(e.debris)} is on her nose ring, so the satellite cannot berth. Pick another fate for it.`, priority: 'info', _keep: true });
            }
          },
        });
      }
    };
    if (collar.length) sat.requestTakes(collar, { collar: true, onReady: (ok) => settle(collar, ok, true) });
    if (racks.length) sat.requestTakes(racks, { fold: true, onReady: (ok) => settle(racks, ok, false) });
    if (waits.length) waitFor(waits);
    return true;
  }

  /**
   * @private Is this held piece moving between holders right now: the mother net around it not yet collared and
   * processed, flying to a daughter (TRANSFERRING) or on a leash, or its daughter carrying it or not yet holding it?
   * Its holder would refuse to let go (`handOverCollarCatch`, `detachHeldCatch`: the same refusals), and a plan made
   * on it is stale within frames (`ResupplySatellite._planFits`). A piece held by nothing is not.
   * @param {object} d the ledger's body @returns {boolean}
   */
  _pieceInTransit(d) {
    if (!d) return false;
    const holder = bigPieces.holderOf(d.id);
    if (!holder) return false;
    if (holder === 'collar') {
      const S = Constants.CAPTURE_NET.STATES;
      const nets = (captureNetSystem && captureNetSystem.activeNets) || [];
      const net = nets.find((n) => n && n._isMother && n.targetDebris && n.targetDebris.id === d.id);
      if (!net) return false;
      if (net.state !== S.COLLARED || !net._berthProcessed || !!net._leash || !!net._leashNoseReel) return true;
      // Seated, but the nose hand-off is about to start: the first-tick decision not yet made (`_cargoDeclined` false),
      // or the retry armed (`releaseNoseRetry` sets `_cargoRetryS` over `RETRY_S`: the next net tick tries the
      // transfer). A plan made now would meet a flying piece. (The 0.5 s cadence itself is not read: a retry that comes
      // due in the middle of a plan is caught by `settle`, which waits again for a piece that has left.)
      const CT = (Constants.CAPTURE_NET && Constants.CAPTURE_NET.CARGO_TRANSFER) || {};
      return net._cargoDeclined === false || (net._cargoRetryS || 0) >= (CT.RETRY_S ?? 0.5);
    }
    const am = this._refs && this._refs.armManager;
    const arm = am && (am.arms || []).find((a) => a && a.id === holder.armId);
    return !!arm && (arm.state !== Constants.ARM_STATES.HOLDING_CATCH || !!arm._carry);
  }

  /**
   * @private Hand one held big piece (a rack, or the collar while berthed) to the satellite and pay it: the take, the
   * detach, the pay. With a satellite entity the piece must be one it planned a take for (`canTake`): it is asked
   * BEFORE anything is freed or paid, and the take is ACCEPTED before the piece is detached: a satellite that refuses
   * leaves the piece on its holder, untouched; a holder that cannot let go (in transit, being cut) has the take taken
   * back (`cancelTake`). The piece is never loose and unpaid.
   * @param {object} d the ledger's body
   * @param {{collarLead?: boolean}} [o] `collarLead`: the berth's own line for the nose piece
   * @returns {boolean} false when it could not be detached (in transit, being cut, held by nothing) or the arm cannot take it (it stays aboard)
   */
  _handOverPiece(d, { collarLead = false } = {}) {
    if (!d || !bigPieces.isPending(d)) return false;
    const sat = activeResupplySatellite();
    if (sat && typeof sat.canTake === 'function' && !sat.canTake(d)) return false;
    const pay = this._satellitePay(d);
    let body;
    if (sat && typeof sat.takePiece === 'function') {
      if (!this._takeBySatellite(d)) return false;                       // (refused after all: nothing was freed or paid; it is still on its holder)
      body = this.detachHeldPiece(d.id);
      if (!body) {                                                        // (the holder cannot let go: the take is taken back, the piece stays as it was)
        if (typeof sat.cancelTake === 'function') sat.cancelTake(d);
        d._disposed = false;
        return false;
      }
      if (typeof sat.repinTakes === 'function') sat.repinTakes();
    } else {
      body = this.detachHeldPiece(d.id);
      if (!body) return false;
      this._takeBySatellite(body);                                       // (no satellite entity to draw it: removed at once)
    }
    const whole = this._meltShare(body) >= 1;
    const lead = collarLead
      ? (whole ? `No daughter could take the ${pieceName(body)}, so the satellite takes it: ` : `The satellite took what was left of the ${pieceName(body)} from your nose: `)
      : (whole ? `Handed the ${pieceName(body)} to the satellite: ` : `Handed what was left of the ${pieceName(body)} to the satellite: `);
    return this.disposeBigPiece(body.id, { fate: 'satellite', totalCr: pay.totalCr, line: `${lead}${payLine(body, pay)}` });
  }

  /** @private At a berth, every held big piece marked for the satellite on a rack goes over; unmarked ones stay with her, pay pending. */
  _handOverMarkedPieces() {
    const marked = bigPieces.pendingAboard().filter((e) => e.fate === 'satellite' && e.holder && e.holder !== 'collar').map((e) => e.debris);
    if (!marked.length) return;
    if (this._askSatellite(marked)) return;
    for (const d of marked) this._handOverPiece(d);                      // no satellite entity: they go as before
  }

  /**
   * The fate list picked "hand it to a satellite" (the pick is recorded by `setFate`). Berthed: the piece is planned and goes over
   * (a rack piece after the radiators have folded); not berthed: nothing here, the berth does it (`_handOverMarkedPieces`). Acts only on a
   * piece whose pending fate is `satellite`.
   * @param {{debrisId: (number|string), fate: string}} e
   */
  _fateSatellite(e) {
    const d = e && bigPieces.get(e.debrisId);
    if (!d || !d._disposal || d._disposal.fate !== 'satellite') return;
    const reg = this._refs && this._refs.fieldRegistry;
    if (!(reg && typeof reg.isBerthed === 'function' && reg.isBerthed())) return;
    if (!this._askSatellite([d])) this._handOverPiece(d);
  }

  // --- big pieces pay when they are DISPOSED OF (BigPieces.js) ---

  /** @private Is the map on (with `?fields=0` nothing is a big piece and every catch pays at the catch)? Read live. */
  _bigPiecesOn() {
    const reg = this._refs && this._refs.fieldRegistry;
    return !!(reg && typeof reg.isOn === 'function' && reg.isOn());
  }

  /** @private Hand the ledger the holders it reads: the capture system's nets and the arm manager's daughters (read live). */
  _bindBigPieces() {
    const refs = this._refs || {};
    bigPieces.bind({
      nets: () => (captureNetSystem && captureNetSystem.activeNets) || [],
      arms: () => (refs.armManager && refs.armManager.arms) || [],
    });
  }

  /**
   * Record the way a pending big piece will be disposed of (`satellite|push|sail|keep|melt`) and save. The fate list calls it on a
   * pick, then emits BIG_PIECE_FATE for the executor.
   * @param {number|string} id the piece's debris id @param {string} fate @returns {boolean} false for an unknown piece or fate
   */
  setFate(id, fate) {
    if (!FATES.includes(fate)) return false;
    // A piece the furnaces have melted a part of stays there until it is melted: no new fate once meltDoneKg > 0.
    const inFurnaces = bigPieces.get(id);
    if (inFurnaces && this._inFurnaces(inFurnaces)) {
      eventBus.emit(Events.COMMS_MESSAGE, {
        source: 'HOUSTON', channel: 'CMD', text: `The ${pieceName(inFurnaces)} is in the furnaces: it stays there until it is melted.`, priority: 'info', _keep: true,
      });
      return false;
    }
    if (!bigPieces.setFate(id, fate)) return false;
    this.saveGame();
    return true;
  }

  /**
   * Free a pending big piece from the holder it is on, for a disposal that moves it (a push or a sail lets it go, a hand-over takes it).
   * It stays in the field, unpinned and alive; the caller re-seats its orbit, lets it go or removes it. The collar is freed, or that
   * ONE daughter's rack entry is removed (her rack is then empty and she reloads). It is NOT paid and stays pending until
   * `disposeBigPiece`.
   * @param {number|string} id @returns {object|null} the field's own body, or null (not held, in transit, being cut or leashed)
   */
  detachHeldPiece(id) {
    const d = bigPieces.get(id);
    if (!d) return null;
    const holder = bigPieces.holderOf(id);
    if (!holder) return null;
    const r = this._refs || {};
    let freed = false;
    if (holder === 'collar') {
      freed = !!(captureNetSystem && typeof captureNetSystem.handOverCollarCatch === 'function'
        && captureNetSystem.handOverCollarCatch(id) != null);
    } else if (r.armManager && typeof r.armManager.detachHeldCatch === 'function') {
      freed = !!r.armManager.detachHeldCatch(id);
    }
    if (!freed) return null;
    // The holder's own entry may be a snapshot: the field's body must be free of every pin too.
    if (captureNetSystem && typeof captureNetSystem._clearCatchPins === 'function') captureNetSystem._clearCatchPins(d);
    d._capturedByArm = null;
    d._rackFromMotherNet = false;
    return d;
  }

  /** How many big pieces she has removed herself this game (push, hand-over, melt, a sail that brings it down within 25 years; never keep): A needs one. */
  get bigPiecesRemoved() { return this._jobState.removed; }

  /**
   * @private The open agency and press jobs a held piece (or a bag's big member) is the posted one of, each with its body: `[{posting, body}]`. Asked
   * BEFORE the ledger lets go of the piece's note (`jobMember`).
   * @param {object|null} held
   */
  _jobsOf(held) {
    const out = [];
    for (const posting of [this._removalJob, this._pressJob, this._insurerJob, this._partJob]) {
      const body = posting ? jobMember(posting, held) : null;
      if (body) out.push({ posting, body });
    }
    return out;
  }

  /** @private The open postings that pay by the piece's mass or a flat share of the fee (agency A and B, good press): what the melt's parts and a disposal's fee carry. @param {Array<{posting: object, body: object}>} jobs */
  _feeJobs(jobs) { return jobs.filter((j) => j.posting.kind === 'removal' || j.posting.kind === 'press'); }

  /** @private Every open posting's piece, as `{fieldId, row}`: no piece goes in two postings (`JobsBoard` pickers' `exclude`, plan route-1101 J5 D4). */
  _openJobPieces() {
    const out = [];
    for (const j of [this._job, this._removalJob, this._pressJob, this._insurerJob, this._partJob]) {
      if (j && j.posted && !j.done && !j.missed) out.push({ fieldId: j.fieldId, row: j.row });
    }
    return out;
  }

  /** @private A job closed (paid or missed) now: its slot's spacing starts at this mission, and a paid A unlocks the later agency jobs. */
  _closeJob(posting) { recordClosed(this._jobState, posting, scoringSystem.getMissionNumber()); }

  /**
   * A pending big piece is disposed of and paid. Adds `totalCr` to the wallet and the score total, says `line` (written by the caller:
   * its action words + `payLine`), emits BIG_PIECE_DISPOSED, clears the pending pay and saves. Pays once: false when nothing is pending
   * under `id` (a second call, an unknown piece, a piece that broke loose).
   * `bounty: false`: this disposal pays no removal fee because the piece stays up over the 25-year rule (a sail let go with a life over
   * `BIG_PIECES.RULE_YEARS`): the jobs board pays no bonus then and closes the posting as missed, and it is not a removal (`bigPiecesRemoved`).
   * @param {number|string} id @param {{fate?: string, totalCr?: number, line?: string, bounty?: boolean}} [o] @returns {boolean}
   */
  disposeBigPiece(id, { fate = null, totalCr = 0, line = '', bounty = true } = {}) {
    const held = bigPieces.get(id);
    const isJob = fate !== 'keep' && isJobPiece(this._job, held);      // asked before the ledger lets go of its note
    // The agency and press jobs' pieces (asked now too): their mass is what the caller's fee was figured on. A lone piece shrinks as the furnaces melt
    // it, so `bodyMassKg` is what is left of it; a bag's MEMBERS do not shrink (only the bag, `_setHeldPieceMass`), so the member's full mass is scaled by
    // the share of the bag still to pay (`_meltShare`): the melted part was already paid at the job rate part by part (`_meltFinishPart`), never twice.
    const jobs = fate !== 'keep' ? this._jobsOf(held).map((j) => ({ ...j, kg: bodyMassKg(j.body) * (held && held.isBag === true ? this._meltShare(held) : 1) })) : [];
    const meltDone = held && held._disposal && Number.isFinite(held._disposal.meltDoneKg) ? held._disposal.meltDoneKg : 0;   // kg of it melted already (the insurer wants it whole)
    const d = bigPieces.remove(id);
    if (!d) return false;
    if (fate !== 'keep' && bounty) this._jobState.removed += 1;      // one removal per piece (a melt disposes once, at its last part); keep and a sail left over 25 years are none. A bag counts once though `bigBodiesOf` could list several big members: it cannot hold two, as the high-field pieces lie over 100 m apart (test-HighFields.js:371) and a net's mouth is 6 m (CAPTURE_NET.LARGE.DIAMETER), so `pickScoopMembers` (scoopRule.js:106) never joins two of them
    // The jobs board: the posted piece (its field AND its row) pays the client's bonus on top of this disposal (keep is no disposal)
    if (isJob && !bounty) {
      this._job.missed = true;                                       // let go but still up over 25 years: not removed, no bonus, closed
    } else if (isJob) {
      totalCr = Math.max(0, Number(totalCr) || 0) + JOBS.BONUS_CR;
      line = `${line ? `${line} ` : ''}${bountyPayLine(this._job)}`;
      this._job.done = true;
    }
    // The agency and press jobs (JobsBoard.js): the piece pays its job pay INSTEAD of the ordinary fee. The caller's `totalCr` already holds the ordinary
    // fee, so only the difference is added. A melt pays it part by part as the furnaces finish (`_meltFinishPart`): nothing more here.
    // A sail that brings the piece down within `RULE_YEARS` (`bounty` true) is a removal like any other: it pays the job pay too (test R5c); only a
    // sail that leaves it up past the rule misses the job.
    for (const { posting, kg } of jobs) {
      if (posting.kind === 'insurer') {
        // The insurer's job (JobsBoard kind 'insurer', plan route-1101 J5): a hand-over of the posted piece with no part melted pays its flat pay ON TOP of the
        // ordinary hand-over pay (already in `totalCr`; `awardDisposal` does not taper it). A push, a sail (either outcome) or a melt misses it. A hand-over
        // after a part was melted cannot happen in play (`setFate` refuses a new fate once `meltDoneKg` > 0): guarded, it pays the ordinary pay only and misses.
        if (fate === 'satellite' && !(meltDone > 0)) {
          const cr = jobPayCr(posting, kg);
          totalCr = Math.max(0, Number(totalCr) || 0) + cr;
          posting.paidCr = (posting.paidCr || 0) + cr;
          line = `${line ? `${line} ` : ''}${insurerPayLine(posting)}`;
          posting.done = true;
        } else posting.missed = true;
        this._closeJob(posting);
        continue;
      }
      if (posting.kind === 'part') {
        // The station's part job (kind 'part'): a part kept aboard cannot be missed (the piece goes on melting; the station pays for the part). The posted piece
        // leaving by a hand-over, a push, a sail, or a melt that kept no part is a miss.
        if (posting.aboard) continue;
        posting.missed = true;
        this._closeJob(posting);
        continue;
      }
      if (!bounty) {
        posting.missed = true;                                       // let go but still up over 25 years: no fee, no job pay, closed
      } else {
        if (fate !== 'melt') {
          totalCr = Math.max(0, Number(totalCr) || 0) + jobSupplementCr(posting, kg);
          posting.paidCr = (posting.paidCr || 0) + jobPayCr(posting, kg);
        }
        line = `${line ? `${line} ` : ''}${removalPayLine(posting)}`;
        posting.done = true;
      }
      this._closeJob(posting);
    }
    const paid = scoringSystem.awardDisposal(totalCr);
    if (line) {
      eventBus.emit(Events.COMMS_MESSAGE, { source: 'HOUSTON', channel: 'CMD', text: line, priority: paid > 0 ? 'good' : 'info', _keep: true, _result: true });
    }
    eventBus.emit(Events.BIG_PIECE_DISPOSED, { debrisId: id, fate, totalCr: paid });
    this.saveGame();
    return true;
  }

  /**
   * Wire BIG_PIECE_FATE once: each pick is handed to the executor of its fate (`_fateSatellite`, `_fateSail`, `_fateMelt`).
   * `push` and `keep` need none: the push is a trip the where-next list owns, keep is the default.
   * @private
   */
  _wireBigPieceFates() {
    if (this._offBigFate) this._offBigFate();
    const run = { satellite: '_fateSatellite', sail: '_fateSail', melt: '_fateMelt' };
    this._offBigFate = eventBus.on(Events.BIG_PIECE_FATE, (e) => {
      const fn = e && run[e.fate];
      if (fn && typeof this[fn] === 'function') this[fn](e);
    });
  }

  /**
   * Load: rebuild the saved ledger onto its holders (nothing pays). Each entry becomes a real field body (`restoreHeldPiece`; a bag of two
   * or more big pieces is re-bagged with `mergeIntoBag`), then goes onto its holder: the daughter it was saved on (else any free daughter),
   * else the collar. A piece no holder could take yet is tried again every frame (`_placeUnplacedBig`) so it is never lost to a busy collar.
   * @private
   * @param {Array<object>} list the save's `bigPieces`
   */
  _restoreBigPieces(list) {
    const r = this._refs || {};
    const df = r.debrisField;
    if (!Array.isArray(list) || !list.length || !df || typeof df.restoreHeldPiece !== 'function') return;
    const orbit = r.player && r.player.orbit ? r.player.orbit : null;
    const shipQuat = r.player && r.player.quaternion ? r.player.quaternion : null;   // a saved `seat` is set against her attitude now
    const result = bigPieces.restore(list, {
      makeBody: (spec) => df.restoreHeldPiece(spec, { orbit, shipQuat }),
      makeBag: (parts) => (typeof df.mergeIntoBag === 'function' ? df.mergeIntoBag(parts) : null),
      place: (body, holder) => this._placeBigPiece(body, holder),
    });
    this._unplacedBig = result.unplaced;
  }

  /**
   * @private Seat one restored piece on a holder. Saved on a daughter's rack: that daughter, else any free one
   * (ArmManager.restoreHeldCatch), else the collar. Saved at the collar: the collar (a piece no daughter could take
   * stays at the nose); on a retry (`retry`: the collar was busy) a free daughter's rack too.
   * @param {object} body @param {('collar'|{armId: string}|null)} holder @param {boolean} [retry=false] @returns {boolean} true when it is held
   */
  _placeBigPiece(body, holder, retry = false) {
    const am = this._refs && this._refs.armManager;
    const onRack = (hint) => !!(am && typeof am.restoreHeldCatch === 'function' && am.restoreHeldCatch(body, hint) != null);
    const atCollar = () => {
      const cns = captureNetSystem;
      if (!cns || typeof cns.adoptDaughterCatch !== 'function') return false;
      const net = cns.adoptDaughterCatch(body);
      if (!net) return false;
      if (typeof cns.releaseNoseRetry === 'function') cns.releaseNoseRetry(net);
      return true;
    };
    if (holder && typeof holder === 'object') return onRack(holder.armId) || atCollar();
    return atCollar() || (retry && onRack(null));
  }

  /** @private Frame hook: try the restored pieces no holder could take yet (usually an empty list: one length check). */
  _placeUnplacedBig() {
    if (!this._unplacedBig || !this._unplacedBig.length) return;
    const still = [];
    for (const body of this._unplacedBig) {
      if (!body || body.alive === false || !bigPieces.isPending(body)) continue;
      if (!this._placeBigPiece(body, 'collar', true)) still.push(body);
    }
    this._unplacedBig = still;
  }

  // --- melt it for metal (DECISIONS §33 row 16-17; BigMelt.js has the pure rules) ---
  //
  // A big piece marked "melt" is cut into parts and the four radiator-tip furnaces melt them during trip burns, on the
  // ship's clock: the schedule is planned when the burn begins (BigMelt.planBurn) and played over the burn's real
  // seconds (TransferTrip.setBurnWork: begin, tick with the fraction played, end). At each cut the piece is drawn
  // shorter; the part's bag shrinks on its tip while it melts; when the part is melted the piece's mass falls by it,
  // the metal goes to the hold and its share of the removal fee (less the owner's share of the metal) is paid. The
  // last part removes the piece and says the trip's line. Nothing is paid or stored until a part is melted; every
  // started part finishes.

  /**
   * @private Has a part of this piece been melted? It then keeps the fate `melt` until it is gone. A piece that is only
   * scheduled in the burn, or has a part cut and not yet melted, may still change its fate: the work drops it
   * (`_meltAdvance`) and draws it whole again.
   */
  _inFurnaces(d) {
    return !!(d && d._disposal && (d._disposal.meltDoneKg || 0) > 0);
  }

  /** @private One line from Houston, kept in the log. */
  _meltSay(text, priority = 'good', coach = false) {
    eventBus.emit(Events.COMMS_MESSAGE, { source: 'HOUSTON', channel: 'CMD', text, priority, _keep: true, _result: coach });   // coach: a result line (t14 P)
  }

  /**
   * BIG_PIECE_FATE `melt` (the fate list's pick): says where the piece goes. The work is done by the trip: nothing moves, melts or pays now.
   * @private @param {{debrisId: (number|string), fate: string}} e
   */
  _fateMelt(e) {
    const d = e ? bigPieces.get(e.debrisId) : null;
    if (!d || !d._disposal || d._disposal.fate !== 'melt') return;
    this._meltSay(`The ${pieceName(d)} goes into the furnaces on your next trip.`, 'info');
  }

  /** @private The face the trip plays the furnaces' work through (one object, stable: `TransferTrip.setBurnWork`). */
  _burnWorkFace() {
    if (!this._burnWork) {
      this._burnWork = {
        begin: (info) => this._meltBegin(info),
        tick: (info) => this._meltTick(info),
        end: (info) => this._meltEnd(info),
      };
    }
    return this._burnWork;
  }

  /**
   * @private The ship's sun-oven balls (P34, `SunOvenBall.js`), or null on a ship without them (a stub): every tip then counts
   * as working and the melt keeps its old drawing (a part bag at the tip).
   */
  _balls() {
    const b = this._refs && this._refs.player && this._refs.player.sunOvenBalls;
    return b && typeof b.stateOf === 'function' ? b : null;
  }

  /** @private The balls object when tip `i` has a ball (a station that was not built has none), else null. */
  _ballAt(i) {
    const b = this._balls();
    if (!b) return null;
    if (typeof b.receiverNode === 'function' && !b.receiverNode(i)) return null;
    return b;
  }

  /** @private Tip `i`'s receiver glow (0..1); a no-op when the tip has no ball. */
  _meltGlow(i, k) {
    const b = this._ballAt(i);
    if (b && typeof b.setReceiverGlow === 'function') b.setReceiverGlow(i, k);
  }

  /** @private Tip `i`'s melting metal for the drawing (`null` = nothing melts): the steel tip swings its plate in, the pot tip lights its coil. A no-op when the tip has no ball or the ball cannot draw it. */
  _meltMetal(i, metal) {
    const b = this._ballAt(i);
    if (b && typeof b.setMeltMetal === 'function') b.setMeltMetal(i, metal);
  }

  /**
   * @private Take a tip's drawing down: its part bag (a ship without balls) and its receiver glow. A real melt's ball stays
   * up and stowed or not as the work decides: only the glow goes out.
   */
  _meltClearTip(i) {
    const tc = this._refs && this._refs.player && this._refs.player.tipCargo;
    if (tc && typeof tc.clearPartBags === 'function') tc.clearPartBags(i);
    this._meltMetal(i, null);
    this._meltGlow(i, 0);
  }

  /** @private Radiator angle of tip `i`'s petal, rad (NaN when the ship does not say). */
  _tipThetaRad(i) {
    const p = this._refs && this._refs.player;
    if (!p) return NaN;
    const az = Constants.THERMAL.FLOWER.AZIMUTHS_DEG[i];
    return typeof p.petalThetaRad === 'function' ? p.petalThetaRad(az) : p._flowerThetaRad;
  }

  /**
   * @private D10 (extended, plan P34 L3-fix2): the burn's radiators are asked to 146 degrees, once, unless they already stand there (a
   * ball opens only with its radiator at rest, and the fit was planned at 146): any used tip's radiator off 146 (or about to be), asked
   * only while the ship takes pose commands (a held petal or a carry refuses them: asked again the next tick).
   * (A move the radiator band guard drops, a daughter's catch in the way, is NOT asked again: each drop says its line, so a retry
   * would say it every frame; the schedule pauses until the radiators open, which is the ball's own rule.)
   */
  _meltPose(m) {
    if (m.poseAsked || !m.ballTips.length) return;
    const p = this._refs && this._refs.player;
    if (!p || typeof p.setFlowerPose !== 'function') return;
    const top = Constants.THERMAL.FLOWER.POSE_STOW_DEG * Math.PI / 180;
    const eps = Constants.THERMAL.FLOWER.SETTLE_EPS_RAD + 1e-9;           // an arrival lands within the drive's settle band of its target
    const target = p._flowerTargetTheta;
    const away = m.ballTips.some((i) => { const th = this._tipThetaRad(i); return Number.isFinite(th) && Math.abs(th - top) > eps; })
      || (Number.isFinite(target) && Math.abs(target - top) > eps);
    if (!away) return;
    if (p.flowerCommandsLocked === true) return;
    if (p.setFlowerPose('STOW') !== null) m.poseAsked = true;     // 146 degrees, the burn's top angle (TransferTrip._askBurnPose)
  }

  /** @private Has a used tip with an unfinished part (cut, delivered or melting) a ball that is not working? Then there is no melt. */
  _meltBallsIdle(m) {
    for (const i of m.ballTips) {
      const b = this._ballAt(i);
      if (!b || typeof b.isWorking !== 'function' || b.isWorking(i)) continue;
      if (m.parts.some((x) => x.tip === i && (x.st === 1 || x.st === 2))) return true;
    }
    return false;
  }

  /**
   * @private A tip's work is over (its last part, or the burn): its ball folds and the tip stays reserved until the ball is
   * stowed (`_meltFrame` drains the list); without a ball the tip is free at once.
   */
  _meltLetGo(i) {
    const tc = this._refs && this._refs.player && this._refs.player.tipCargo;
    const b = this._ballAt(i);
    if (!b) { if (tc && typeof tc.unreserve === 'function') tc.unreserve(i); return; }
    b.requestDown(i);
    this._meltMetal(i, null);
    this._meltGlow(i, 0);
    if (b.stateOf(i) === 'stowed') { if (tc && typeof tc.unreserve === 'function') tc.unreserve(i); return; }   // it never came up (or is already folded)
    if (!this._meltUnreserve) this._meltUnreserve = [];
    if (!this._meltUnreserve.includes(i)) this._meltUnreserve.push(i);
  }

  /** @private Reserved tips whose ball has folded are free for a small catch again. */
  _meltDrainTips() {
    const list = this._meltUnreserve;
    if (!list || !list.length) return;
    const tc = this._refs && this._refs.player && this._refs.player.tipCargo;
    const rest = [];
    for (const i of list) {
      const b = this._ballAt(i);
      if (b && b.stateOf(i) !== 'stowed') { rest.push(i); continue; }
      if (tc && typeof tc.unreserve === 'function') tc.unreserve(i);
    }
    this._meltUnreserve = rest;
  }

  /** @private A new run or a reset: no tip waits for its oven to fold, no holder is kept lifted and no receiver glows (`stowAll` leaves the glow set). */
  _meltBallsReset() {
    this._meltUnreserve = [];
    this._meltLiftSet(false);
    const b = this._balls();
    if (b && typeof b.setReceiverGlow === 'function') for (let i = 0; i < 4; i++) b.setReceiverGlow(i, 0);
    if (b && typeof b.setMeltMetal === 'function') for (let i = 0; i < 4; i++) b.setMeltMetal(i, null);
  }

  /** @private The ship's arm manager (the daughters), or null on a stub. */
  _arms() {
    const r = this._refs || {};
    return r.armManager || (r.player && r.player.armManager) || null;
  }

  /**
   * @private P34 L3-fix2 (owner: "Hold the piece higher"): while a melt with ovens runs, every daughter holding a rack piece keeps her
   * radiator-lift pose (`ArmManager.setBurnLift`), so the four balls open beside the raised piece instead of inside it.
   */
  _meltLiftSet(on) {
    const am = this._arms();
    if (am && typeof am.setBurnLift === 'function') am.setBurnLift(on);
    this._meltLiftOn = on === true;
    if (!on) this._meltLiftTips = [];
  }

  /**
   * @private After a burn the holders go back to their hold pose only once the balls are stowed (the piece would sweep through a folding
   * ball); a new burn that has ovens of its own keeps the lift.
   */
  _meltLiftDrain() {
    if (!this._meltLiftOn) return;
    if (this._melt && this._melt.ballTips && this._melt.ballTips.length) return;
    const b = this._balls();
    if (b && (this._meltLiftTips || []).some((i) => b.stateOf(i) !== 'stowed')) return;
    this._meltLiftSet(false);
  }

  /** @private The tips whose furnace is free now: the tip exists, holds no catch, is not reserved for a carry and its sun oven is stowed. */
  _freeTips() {
    const tc = this._refs && this._refs.player && this._refs.player.tipCargo;
    if (!tc || typeof tc.has !== 'function') return [];
    const balls = this._balls();
    const tips = [];
    for (let i = 0; i < 4; i++) {
      if (tc.has(i) || (typeof tc.isReserved === 'function' && tc.isReserved(i))) continue;
      if (balls && balls.stateOf(i) !== 'stowed') continue;       // a ball still folding from the last trip: not a free tip
      if (typeof tc.latchWorldInto === 'function' && tc.latchWorldInto(i, new THREE.Vector3()) === null) continue;   // no such tip on this ship
      tips.push(i);
    }
    return tips;
  }

  /**
   * @private P34 L3-fix rule 2, L3-fix2: of the free tips, the ones whose sun oven can work this trip. A tip with a ball is usable only if
   * (a) when its radiator is not at 146 deg (or its target is not) the 146 deg request would be taken: the ship takes pose commands
   * (`flowerCommandsLocked` false) and, from below the band, the radiator band guard is not 'never' (its own check,
   * `armManager.radiatorBandBlocked`; a 'wait' clears and the ball's pause covers it); when no tip is left for that reason the line says
   * "cannot open where they stand" if a radiator stands in the band on a ship that takes no command, else "past 88°" (L3-fix3); (b) the ball opens only with its radiator at
   * rest, so its envelope must clear every held piece at that rest angle (146 deg when the radiators are asked there, else where
   * they stand), the daughter's piece placed at her lift pose, where the burn keeps her (`SunOvenBalls.blockerAcross`, lifted);
   * (c) the steering tank pays its inflate (`inflatesAffordable`, first tips first). A tip without a ball (a station not built) and a
   * ship without balls keep the old rules: every free tip is a furnace.
   * @param {number[]} tipsFree
   * @returns {{tips: number[], say: (string|null), inWay: (object|null), fitRejected: number}} `say`: why none can work (only when `tips` has no oven tip); `inWay`/`fitRejected`: a held piece kept this many ovens shut
   */
  _meltOvens(tipsFree) {
    const balls = this._balls();
    const cand = tipsFree.filter((i) => this._ballAt(i));
    const p = this._refs && this._refs.player;
    if (!balls || !cand.length || !p) return { tips: tipsFree, say: null, inWay: null, fitRejected: 0 };
    const DEG = Math.PI / 180;
    const minRad = Constants.SUN_OVEN_BALL.MIN_DEG * DEG;
    const maxRad = Constants.SUN_OVEN_BALL.TOP_DEG * DEG;
    const topRad = Constants.THERMAL.FLOWER.POSE_STOW_DEG * DEG;
    const eps = Constants.THERMAL.FLOWER.SETTLE_EPS_RAD + 1e-9;
    const bandLo = Constants.REEL_HOLD.BAND_LO_DEG * DEG;
    const am = p.armManager;
    const target = p._flowerTargetTheta;
    const locked = p.flowerCommandsLocked === true;
    if (am && typeof am._forceWingProfiles === 'function' && Array.isArray(am.arms)) {
      // a rack piece whose wing profile is still pending has no known lift pose and reads 'wait' on the band guard: finish the pending ones
      // now (the mother-net press does the same; a bounded few ms of work), so the answers are the ones the burn will get
      for (const a of am.arms) if (a && !a.isDetached && Array.isArray(a.heldCatches)) am._forceWingProfiles(a);
    }
    let never = null;
    const bandNever = () => {
      if (never === null) never = !!(am && typeof am.radiatorBandBlocked === 'function' && am.radiatorBandBlocked() === 'never');
      return never;
    };
    let inWay = null;
    let fitRejected = 0;
    let stuckInBand = false;           // a radiator stands in the band and cannot be asked to 146 (the ship takes no pose command)
    const ok = [];
    for (const i of cand) {
      const th = this._tipThetaRad(i);
      const moves = !Number.isFinite(th) || Math.abs(th - topRad) > eps || (Number.isFinite(target) && Math.abs(target - topRad) > eps);
      let rest = th;                                                // the angle the radiator will come to rest at
      if (moves) {
        if (locked) { if (Number.isFinite(th) && th >= minRad - 1e-6) stuckInBand = true; continue; }   // the pose request would be refused: this tip's radiator stays where it is
        if (Number.isFinite(th) && th <= bandLo + 1e-9 && bandNever()) continue;   // the band guard would drop the move
        rest = topRad;
      }
      if (!Number.isFinite(rest) || rest < minRad - 1e-6 || rest > maxRad + 1e-6) continue;   // no ball opens there
      const w = typeof balls.blockerAcross === 'function' ? balls.blockerAcross(i, rest, rest, true, true) : null;
      if (w) { inWay = inWay || w; fitRejected++; continue; }
      ok.push(i);
    }
    const afford = typeof balls.inflatesAffordable === 'function' ? balls.inflatesAffordable() : Infinity;
    const usable = new Set(ok.slice(0, afford));
    const tips = tipsFree.filter((i) => !this._ballAt(i) || usable.has(i));
    if (!tips.length) {
      const head = 'The sun ovens cannot open this trip: ';
      const say = ok.length ? `${head}the steering tank is empty.`
        : inWay ? `${head}the ${pieceName(inWay)} on the rack is in the way.`
          : stuckInBand ? `${head}the radiators cannot open where they stand.`
            : `${head}the radiators cannot open past ${Constants.SUN_OVEN_BALL.MIN_DEG}\u00b0.`;
      return { tips, say, inWay, fitRejected };
    }
    return { tips, say: null, inWay, fitRejected };
  }

  /**
   * What the hold weighs, kg (plan hold-mass-1106, DECISIONS §33 row 11): every kg in the cargo hold (all entries) plus the part
   * kept for the station's part job while it is aboard (`_partAboard`, which hides a done or missed job) plus the reentry capsules in her stock
   * (plan route-1107-d2 D-B3: 56.3 kg each, `ResourceSystem.capsules`). Her mass budget
   * (`ArmManager.getHoldMassKg`) reads this: ship mass, the gas-flow law, every trip and route bill, the HUD. No allocation.
   * @returns {number}
   */
  holdMassKg() {
    const cs = this._refs && this._refs.cargoSystem;
    const metal = cs && typeof cs.getTotalMassKg === 'function' ? cs.getTotalMassKg() : 0;
    const part = this._partAboard();
    const partKg = part && Number.isFinite(part.kg) && part.kg > 0 ? part.kg : 0;
    return (metal > 0 ? metal : 0) + partKg + this._capsulesKg();
  }

  /** @private The reentry capsules in her stock, kg (0 without a ResourceSystem or with none). */
  _capsulesKg() {
    const rs = this._refs && this._refs.resourceSystem;
    return rs ? capsulesMassKg(rs.capsules) : 0;
  }

  /**
   * @private Kg in the stores her mass budget weighs and a catch's salvage can fill: engine gas, cold gas, the indium store and the hold's
   * metal (`ArmManager.getMassBudget`). A kept catch gives up the kg that moved into these (CATCH_PROCESSED salvage pass; a gas job's end).
   * @returns {number}
   */
  _weighedStoresKg() {
    const r = this._refs || {};
    const rs = r.resourceSystem;
    const cs = r.cargoSystem;
    let kg = cs && typeof cs.getTotalMassKg === 'function' ? cs.getTotalMassKg() : 0;
    if (rs) {
      kg += engineGasKg(rs) + coldGasPoolToKg(Number.isFinite(rs.coldGas) ? rs.coldGas : 0)
        + (Number.isFinite(rs.indiumStoreKg) ? rs.indiumStoreKg : 0);
    }
    return kg;
  }

  /** @private Room in the hold for orbit metal, kg: free kilograms, 0 when the 20 stacks are full and orbit metal has none. */
  _holdRoomKg() {
    const cs = this._refs && this._refs.cargoSystem;
    if (!cs || typeof cs.serialize !== 'function') return Infinity;
    const s = cs.serialize();
    const id = Constants.BIG_MELT.METAL_ID;
    if (!s.entries.some((e) => e.metalId === id) && s.entries.length >= (Constants.CARGO_CAPACITY_SLOTS || 20)) return 0;
    // The kept part of the station's part job (`_meltKeepPart`) sits in the hold until the station takes it: its kg count against the room, and in her live mass (`holdMassKg`)
    const partKg = this._partJob && this._partJob.aboard && Number.isFinite(this._partJob.aboard.kg) ? this._partJob.aboard.kg : 0;
    return Math.max(0, s.capacityKg - s.totalMassKg - partKg - this._capsulesKg());     // the reentry capsules in her stock take hold room too (route-1107-d2 D-B3)
  }

  /** @private Put melted metal in the hold, listed so that a sale of 50 kg or more nets the in-orbit price per kg. */
  _storeOrbitMetal(kg) {
    if (!(kg > 0)) return;
    const m = Constants.BIG_MELT;
    eventBus.emit(Events.CARGO_STORE, {
      metalId: m.METAL_ID, name: m.METAL_NAME, massKg: kg, color: m.METAL_COLOR, ispAsThrust: 0, marketValue: metalListedCrPerKg(),
    });
  }

  /**
   * @private A piece's mass falls to `mass` (a part was melted): the field's body, the collar net's ledger and every
   * rack entry that holds it, and her inertia (her live mass reads these, so range and handling follow the melt).
   * @param {object} d @param {number} mass kg
   */
  _setHeldPieceMass(d, mass) {
    d.mass = mass;
    for (const n of (captureNetSystem && captureNetSystem.activeNets) || []) {
      const t = n && n.targetDebris;
      if (!t || t.id !== d.id) continue;
      if (t !== d) t.mass = mass;
      n.capturedMass = mass;
    }
    const r = this._refs || {};
    for (const a of (r.armManager && r.armManager.arms) || []) {
      if (!a) continue;
      if (Array.isArray(a.heldCatches)) for (const h of a.heldCatches) if (h && h.id === d.id && h !== d) h.mass = mass;
      if (a.capturedDebris && a.capturedDebris.id === d.id && a.capturedDebris !== d) a.capturedDebris.mass = mass;
    }
    const p = r.player;
    if (p && '_attitudeInertia' in p) p._attitudeInertia = null;
  }

  /** @private Draw a piece at the share of its mass the cuts have left (`_meltK`, read by DebrisField's three matrix writers). */
  _meltReshape(d, inFlightKg = 0) {
    const L = d && d._disposal;
    if (!L || !(L.massAtCatch > 0)) return;
    const k = (L.massAtCatch - (L.meltDoneKg || 0) - inFlightKg) / L.massAtCatch;
    if (k < 1) d._meltK = Math.max(0, k); else delete d._meltK;
  }

  /** @private A piece the work can still act on: pending in the ledger, alive, with the fate `melt`. */
  _meltAlive(d) {
    return !!d && d.alive !== false && bigPieces.isPending(d) && !!d._disposal && d._disposal.fate === 'melt';
  }

  /**
   * Burn begins: plan the trip's work from what is aboard now. Melt-marked pieces oldest first, the free tips as furnaces, the hold's room.
   * Says why when nothing can run. @private @param {{days: number, playSeconds: number}} info planned days of the burn
   */
  _meltBegin({ days }) {
    this._melt = null;
    if (!(days > 0)) return;
    const tipsFree = this._freeTips();
    const aboard = bigPieces.pendingAboard().filter((x) => x.fate === 'melt' && this._meltAlive(x.debris) && !(x.debris.mass <= 0));
    if (!aboard.length) return;
    const specs = aboard.map((x) => {
      const d = x.debris;
      const at = d._disposal.massAtCatch > 0 ? d._disposal.massAtCatch : d.mass;
      const v = valuesAtCatch(d, at);
      // Furnace 2: `metal` is the piece's material (its tips' tools melt it or not, at their rates); `smallKg` the part size of the plate and the pot (0.3 m receiver)
      return { id: d.id, kg: d.mass, partKg: partKgFor(pieceType(d)), smallKg: partKgSmall(pieceType(d)), metal: d.material, metalPerKg: at > 0 ? v.scrapKg / at : 0, d };
    });
    const burnShipS = days * DAY_S;
    const ovens = this._meltOvens(tipsFree);
    if (!ovens.tips.length && ovens.say) { this._meltSay(ovens.say, 'info'); return; }     // no oven can work this trip: nothing is planned, the pieces stay
    const plan = planBurn({ burnShipS, pieces: specs, tips: ovens.tips, roomKg: this._holdRoomKg() });
    // Furnace 2: a piece no FREE tip's tool can melt is left for a later trip; it says so by name (other tips may be free, and other pieces may melt)
    const waitLine = (id) => {
      const s = specs.find((x) => x.id === id);
      // an able tip that is free but whose sun oven cannot open this trip is not "busy": say so
      const cannotWork = s ? tipsFree.filter((i) => tipCanMelt(i, s.metal) && !ovens.tips.includes(i)) : [];
      return s ? noAbleFurnaceLine(pieceName(s.d), s.metal, undefined, cannotWork) : null;
    };
    const sayWaits = () => { for (const id of plan.skipped || []) { const l = waitLine(id); if (l) this._meltSay(l, 'info'); } };
    if (!plan.parts.length) {
      const skipped = plan.skipped && specs.find((x) => x.id === plan.skipped[0]);
      const name = pieceName(skipped ? skipped.d : specs[0].d);
      if (plan.stop === 'furnaces' && plan.skipped && plan.skipped.length) sayWaits();
      else if (plan.stop === 'furnaces') this._meltSay(noFurnaceLine(name), 'info');
      else if (plan.stop === 'hold') this._meltSay(HOLD_FULL_LINE, 'info');
      else this._meltSay(tooShortLine(name), 'info');
      return;
    }
    sayWaits();
    const byId = new Map(specs.map((x) => [x.id, x.d]));
    const tc = this._refs.player && this._refs.player.tipCargo;
    const used = [...new Set(plan.parts.map((x) => x.tip))];
    // A furnace that is working is not a tip a small catch can take: the tip is held for the trip's work.
    if (tc && typeof tc.reserve === 'function') for (const i of used) tc.reserve(i);
    for (const d of byId.values()) if (plan.parts.some((x) => x.pieceId === d.id)) d._meltBusy = true;
    this._melt = {
      burnShipS, plan, tips: used,
      partsBefore: new Map(specs.map((x) => [x.id, meltPartKg(x) > 0 ? Math.round(((x.d._disposal && x.d._disposal.meltDoneKg) || 0) / meltPartKg(x)) : 0])),   // parts of each piece finished on earlier trips (the numbering of a part across trips)
      parts: plan.parts.map((x) => ({ ...x, st: 0, d: byId.get(x.pieceId) })),   // st: 0 waiting, 1 cut (being delivered), 2 melting, 3 over
      inFlight: new Map(),                                                       // piece id -> kg cut and not yet melted
      totals: new Map(),                                                         // piece id -> this trip's totals, for the line
      said: new Set(),
      released: new Set(),                                                       // tips let go before the burn ended (their last part is over)
      holdFull: false,                                                           // a part's metal did not fit when it melted: the work stopped
      // sun ovens (P34 D8-D10): the balls move in real seconds, the ship's clock runs at trip speed
      ballTips: used.filter((i) => this._ballAt(i)),                             // used tips that have a ball
      graceT: 0, graceS: 0,                                                      // real seconds since the burn began / the start-up window
      lastFrac: 0, pausedS: 0,                                                   // the fraction last played; ship seconds the burn played with a used ball not working
      poseAsked: false,                                                          // the radiators were asked up to 146 degrees
      liftS: 0, liftChecked: true,                                               // her lift time (s) and whether the holders' settle check still has to run (P34 L3-fix3)
    };
    const balls = this._balls();
    const m = this._melt;
    if (ovens.inWay && ovens.fitRejected > 0 && m.ballTips.length) {
      // some ovens stay shut because of a piece on the rack: the count is the ovens THIS plan uses (not every one that could open)
      this._meltSay(`${m.ballTips.length} of 4 sun ovens open this trip: the ${pieceName(ovens.inWay)} on the rack is in the way of the others.`, 'info');
    }
    if (balls && m.ballTips.length) {
      // start-up window (real seconds): the radiators moving to 146 degrees, the holders lifting to their lift pose (the radiators wait for it
      // when they must cross the band), the inflate, and a second to spare; a burn that starts with everything in place has no pause until
      // INFLATE_S + 1 s have gone by
      const topRad = Constants.THERMAL.FLOWER.POSE_STOW_DEG * Math.PI / 180;
      let rise = 0;
      for (const i of m.ballTips) {
        const th = this._tipThetaRad(i);
        if (Number.isFinite(th)) rise = Math.max(rise, Math.abs(topRad - th) / Constants.THERMAL.FLOWER.SLEW_RATE_RAD_S);
      }
      this._meltLiftSet(true);                                                   // the holders keep their lift pose through the burn
      this._meltLiftTips = m.ballTips.slice();
      const am = this._arms();
      let lift = 0;
      if (am && typeof am.burnLiftPoseOf === 'function' && Array.isArray(am.arms)) {
        for (let a = 0; a < am.arms.length; a++) {
          const rad = am.burnLiftPoseOf(a);
          const arm = am.arms[a];
          if (rad !== null && arm && typeof arm.getAimAlpha === 'function') lift = Math.max(lift, Math.abs(rad - arm.getAimAlpha()) / Constants.OCTOPUS_V5.STRUT_SLEW_RATE);
        }
      }
      m.graceS = rise + lift + Constants.SUN_OVEN_BALL.INFLATE_S + 1;
      m.liftS = lift;
      m.liftChecked = false;                                                     // `_meltTick` checks that every holder has arrived at lift time + LIFT_SETTLE_EXTRA_S
      this._meltPose(m);                                                         // radiators to 146 first: the ball's rest angle is its target
      for (const i of m.ballTips) balls.requestUp(i);                            // latched: the ball inflates once its radiator is at rest in the band and her piece is lifted
    }
  }

  /** @private Tick: play everything due at `frac` of the burn (less the ship seconds a used oven was not working). */
  _meltTick({ frac }) {
    const m = this._melt;
    if (!m) return;
    const f = clamp01(frac);
    const df = Math.max(0, f - m.lastFrac);
    m.lastFrac = f;
    this._meltPose(m);
    if (!m.liftChecked) {
      // P34 L3-fix5: the hold ends the frame every holder has settled (no line), or at the timeout check (lift time + LIFT_SETTLE_EXTRA_S)
      const am = this._arms();
      if (m.graceT >= m.liftS + LIFT_SETTLE_EXTRA_S) { m.liftChecked = true; this._meltLiftTimeout(m); }
      else if (m.liftS > 0 && am && typeof am.burnLiftSettled === 'function' && am.burnLiftSettled()) m.liftChecked = true;
    }
    this._meltRefit(m);                                                          // a holder gained a piece: the open balls are checked against the new rack
    if (!m.liftChecked && m.liftS > 0) {
      // P34 L3-fix5 (Ruling 0: no oven works before the piece is lifted clear): the schedule holds while a holder's lift is in play and the settle
      // check has not run. The held fraction is paused (a held schedule never catches up) and nothing is cut, delivered or finished.
      if (df > 0) m.pausedS += df * m.burnShipS;
      return;
    }
    if (df > 0 && m.graceT >= m.graceS && this._meltBallsIdle(m)) m.pausedS += df * m.burnShipS;
    this._meltAdvance(m, Math.max(0, f * m.burnShipS - m.pausedS));
  }

  /**
   * @private P34 L3-fix3 (item 5): a holder that has not arrived at her lift pose by her lift time + LIFT_SETTLE_EXTRA_S (the lift was refused, a
   * carry's lift stands above it, her strut stalled) gives it up for this burn (`ArmManager.releaseUnsettledBurnLift`): she keeps the pose
   * she really holds, today's. The ovens are checked again with her piece placed over every angle she can have; those that still fit open, the
   * others are dropped from the plan (their parts stay on the piece, their tips are let go) and one line says so. Without this the ball
   * would wait for a lift that never comes and the schedule would stand still past the start-up window with nothing said.
   */
  _meltLiftTimeout(m) {
    const am = this._arms();
    const balls = this._balls();
    if (!am || !balls || typeof am.burnLiftSettled !== 'function' || typeof am.releaseUnsettledBurnLift !== 'function' || am.burnLiftSettled()) return;
    if (am.releaseUnsettledBurnLift() === 0) return;
    const open = [];
    let inWay = null;
    for (const i of m.ballTips) {
      // the angle THIS radiator comes to rest at (a held petal's own target, else the shared one, else where it stands: P34 L3-fix4 item 3)
      const ra = typeof balls.restAngleOf === 'function' ? balls.restAngleOf(i) : NaN;
      const rest = Number.isFinite(ra) ? ra : this._tipThetaRad(i);
      const w = Number.isFinite(rest) && typeof balls.blockerAcross === 'function' ? balls.blockerAcross(i, rest, rest, true, false) : null;
      if (w) { inWay = inWay || w; this._meltDropTip(m, i); } else open.push(i);
    }
    if (open.length === m.ballTips.length) return;                              // every oven still fits: nothing changes
    m.ballTips = open;
    const name = inWay ? pieceName(inWay) : 'piece';
    this._meltSay(open.length
      ? `${open.length} of 4 sun ovens open this trip: a daughter could not lift her ${name} clear, so it is in the way of the others.`
      : `The sun ovens cannot open this trip: a daughter could not lift her ${name} clear, so it is in the way.`, 'info');
  }

  /**
   * @private P34 L3-fix4 (item 1): a holder gained a piece during the burn (`ArmManager.takeBurnLiftRefits`; a daughter that was out on her line
   * at the 60 s cap docks with a catch, the player's own launches being refused while the trip burns). She took the live lift pose again and
   * the fit of every ball that is not stowed is checked against the new rack at its rest angle: a ball that no longer fits is folded (its
   * parts stay on their pieces, its tip is let go) and one line says so.
   */
  _meltRefit(m) {
    const am = this._arms();
    const balls = this._balls();
    if (!am || !balls || typeof am.takeBurnLiftRefits !== 'function' || am.takeBurnLiftRefits() === 0) return;
    let shut = 0;
    for (let i = 0; i < 4; i++) {
      const s = this._ballAt(i) ? balls.stateOf(i) : 'stowed';
      if (s === 'stowed' || s === 'folding') continue;                       // a ball that is inflating or up, not one that is already going down
      const ra = typeof balls.restAngleOf === 'function' ? balls.restAngleOf(i) : NaN;
      const rest = Number.isFinite(ra) ? ra : this._tipThetaRad(i);
      if (!Number.isFinite(rest) || balls.fits(i, rest)) continue;
      shut++;
      if (m.ballTips.includes(i)) { m.ballTips = m.ballTips.filter((t) => t !== i); this._meltDropTip(m, i); } else balls.requestDown(i);
    }
    if (shut > 0) this._meltSay(`${shut} of 4 sun ovens closed: a daughter took a new piece on her rack.`, 'info');
  }

  /** @private A tip's oven is dropped from the plan: the parts still to do there stay on their pieces (cuts drawn whole again), its ball goes down and the tip is let go. */
  _meltDropTip(m, i) {
    const b = this._ballAt(i);
    if (b) b.requestDown(i);
    const touched = new Set();
    for (const p of m.parts) {
      if (p.tip !== i || p.st === 3) continue;
      p.st = 3;
      if (p.cut) {
        m.inFlight.set(p.d.id, Math.max(0, (m.inFlight.get(p.d.id) || 0) - p.kg));
        touched.add(p.d);
      }
    }
    for (const d of touched) this._meltReshape(d, m.inFlight.get(d.id) || 0);
    this._meltClearTip(i);
  }

  /** @private A tip whose last scheduled part is over is free for a small catch again, not only when the burn ends (once its oven has folded). */
  _meltReleaseTips(m) {
    for (const i of m.tips) {
      if (m.released.has(i) || m.parts.some((x) => x.tip === i && x.st !== 3)) continue;
      m.released.add(i);
      this._meltLetGo(i);
    }
  }

  /** @private Play the schedule up to ship time `t` (seconds from the burn's start). */
  _meltAdvance(m, t) {
    const tc = this._refs && this._refs.player && this._refs.player.tipCargo;
    for (const p of m.parts) {
      if (p.st === 3) continue;
      const d = p.d;
      if (!this._meltAlive(d)) {                       // it broke loose, was taken another way, had its fate changed, or was removed: the part is dropped
        p.st = 3;
        this._meltClearTip(p.tip);
        const fl = m.inFlight.get(d.id) || 0;
        if (p.cut) {
          m.inFlight.set(d.id, Math.max(0, fl - p.kg));
          this._meltReshape(d, m.inFlight.get(d.id));  // the cut it undoes is drawn whole again (a piece still held; a gone one is not drawn)
        }
        continue;
      }
      if (p.st === 0 && p.cutS <= t) this._meltCut(m, p);
      if (p.st === 1 && p.startS <= t && !this._meltKeepPart(m, p)) p.st = 2;      // (a kept part is settled and over, st 3: it never melts)
      if (p.st === 2) {
        if (p.endS <= t) this._meltFinishPart(m, p);
        else if (this._ballAt(p.tip)) {
          // the part is inside the opaque receiver: what shows is its aperture glowing (D3); no bag at the tip, so the
          // tip-bag ceiling never lowers the radiators for it
          const b = this._balls();
          this._meltMetal(p.tip, d.material);                        // before the glow: the glow lands on the part that holds this metal (plate hole, coil or aperture)
          this._meltGlow(p.tip, typeof b.isWorking !== 'function' || b.isWorking(p.tip) ? 1 : 0);
        } else if (tc && typeof tc.showPartBag === 'function') {
          tc.showPartBag(p.tip, { type: pieceType(d), sizeM: packedSizeM(p.kg), frac: 1 - (t - p.startS) / Math.max(1, p.endS - p.startS) });
        }
      }
    }
    this._meltReleaseTips(m);
  }

  /** @private A part is cut: the piece loses the length (the first cut of a piece fixes `massAtCatch`). */
  _meltCut(m, p) {
    const d = p.d;
    const L = d._disposal;
    if (!(L.massAtCatch > 0)) { L.massAtCatch = d.mass; L.meltDoneKg = 0; }
    p.cut = true;
    p.st = 1;
    m.inFlight.set(d.id, (m.inFlight.get(d.id) || 0) + p.kg);
    this._meltReshape(d, m.inFlight.get(d.id));
  }

  /**
   * @private The hold cannot take a part's metal when it melts (small catches on other tips added metal during the
   * burn): the work stops for this trip. Every part not yet melted is dropped (bags cleared, the cuts drawn whole
   * again); nothing of them is paid or stored, their kg stay in the remainder, and the trip says the hold is full
   * once, at its end.
   */
  _meltStopWork(m) {
    m.holdFull = true;
    const touched = new Set();
    for (const p of m.parts) {
      if (p.st === 3) continue;
      p.st = 3;
      this._meltClearTip(p.tip);
      if (p.cut) {
        m.inFlight.set(p.d.id, Math.max(0, (m.inFlight.get(p.d.id) || 0) - p.kg));
        touched.add(p.d);
      }
    }
    for (const d of touched) this._meltReshape(d, m.inFlight.get(d.id) || 0);
  }

  /**
   * @private A part is melted: the piece's mass falls by it, its metal goes in the hold, its share of the fee (less the owner's share) is paid.
   * `keep` (plan route-1101 J5, the station's part job): the part is set aside WHOLE instead of melted: the same account for the piece (its mass falls by the part,
   * the part's share of the fee and of any job pay is paid exactly as a melted part's, so the parts still sum to the whole), but no metal is made: the metal kg and
   * the owner's share of the metal (`meltAccount`'s `metalKg` and `shareCr`) are 0 for it, nothing goes to the hold.
   */
  _meltFinishPart(m, p, keep = false) {
    const d = p.d;
    const L = d._disposal;
    const before = L.meltDoneKg || 0;
    const kg = Math.min(p.kg, d.mass);
    const isLast = kg >= d.mass - 1e-9;
    const after = isLast ? L.massAtCatch : before + kg;
    const acct0 = meltAccount(d, L.massAtCatch, before, after);
    // The agency and press jobs (JobsBoard.js): a part of the posted piece is paid at the job pay in place of the ordinary fee, so the part's
    // fee (and its net) carry the difference. Shares of the piece as the melt's own account takes them (cumulative, rounded once per point; the flat
    // press pay is shared the same way, so its parts add up to exactly the whole). The insurer's and the part job pay flat elsewhere (`_feeJobs`).
    const f0 = L.massAtCatch > 0 ? before / L.massAtCatch : 0;
    const f1 = L.massAtCatch > 0 ? after / L.massAtCatch : 0;
    const jobShares = this._feeJobs(this._jobsOf(d)).map(({ posting, body }) => ({ posting, base: body === d ? L.massAtCatch : bodyMassKg(body) }));
    const jobSup = jobShares.reduce((sum, j) => sum + jobSupplementCr(j.posting, j.base, f0, f1), 0);
    let acct = jobSup > 0 ? { ...acct0, feeCr: acct0.feeCr + jobSup, netCr: acct0.netCr + jobSup } : acct0;
    if (keep) acct = { ...acct, metalKg: 0, shareCr: 0, netCr: acct.feeCr };       // no metal: no metal kg, no owner's share of it
    if (acct.metalKg > this._holdRoomKg() + 1e-9) {   // room is checked where the metal goes in: other tips' catches add metal mid-burn
      this._meltStopWork(m);
      return;
    }
    this._meltClearTip(p.tip);
    p.st = 3;
    L.meltDoneKg = after;
    for (const j of jobShares) j.posting.paidCr = (j.posting.paidCr || 0) + jobPartPayCr(j.posting, j.base, f0, f1);
    // The insurer wants its satellite whole: the first melted part of it misses that job (`_insurerJob`; a kept part is only ever the part job's piece)
    if (!keep) this._missInsurerOn(d);
    m.inFlight.set(d.id, Math.max(0, (m.inFlight.get(d.id) || 0) - p.kg));
    this._setHeldPieceMass(d, isLast ? 0 : L.massAtCatch - after);
    this._meltReshape(d, m.inFlight.get(d.id));
    this._storeOrbitMetal(acct.metalKg);
    let t = m.totals.get(d.id);
    if (!t) { t = { name: pieceName(d), kg: 0, metalKg: 0, feeCr: 0, shareCr: 0, netCr: 0, holder: acct.holder }; m.totals.set(d.id, t); }
    t.kg += keep ? 0 : acct.kg; t.metalKg += acct.metalKg; t.feeCr += acct.feeCr; t.shareCr += acct.shareCr; t.netCr += acct.netCr;
    if (!isLast) { this.payBigPieceShare(d.id, { cr: acct.netCr }); return; }
    // last part: the piece is gone, paid once, the trip says its line
    m.said.add(d.id);
    this._meltFinals = this._meltFinals || [];
    this._meltFinals.push({ id: d.id, cr: acct.netCr, line: tripLine(t) });
    this._meltSettleFinals();
  }

  /** @private The insurer's job misses when a part of its piece is melted: it wanted the satellite whole (JobsBoard kind 'insurer'). @param {object} d the piece */
  _missInsurerOn(d) {
    const j = this._insurerJob;
    if (!j || !jobMember(j, d)) return;
    j.missed = true;
    this._closeJob(j);
  }

  /**
   * @private The station's part job (plan route-1101 J5, JobsBoard kind 'part'): while it is open and nothing is aboard for it, the posted piece's FIRST part cut on a
   * trip is set aside whole at the step where it would begin to melt (state 1 to 2), not melted. The piece's mass falls by it and its share of the fee and of any
   * job pay is paid as a melted part's (`_meltFinishPart(m, p, true)`: no metal, so no metal kg and no owner's share of metal); its tip frees and the burn is not
   * re-planned (that tip idles for the part's slot). It becomes the posting's `aboard` record (kg), which counts against the hold's room (`_holdRoomKg`) until the
   * station takes it. Never the piece's last part (`isLast`: no keep, melted as usual), never a part over the capsule's `E_MAX_KG`, never a part of a piece that has
   * melted something already (an E piece is in orbit when posted: its first cut is its first part).
   * @param {object} m the melt @param {object} p the part about to begin melting @returns {boolean} true = kept (the part is over)
   */
  _meltKeepPart(m, p) {
    const post = this._partJob;
    const d = p.d;
    const L = d && d._disposal;
    if (!post || post.done || post.missed || post.aboard || !L || !jobMember(post, d)) return false;
    if ((L.meltDoneKg || 0) > 0 || !(L.massAtCatch > 0)) return false;
    if (p.kg >= d.mass - 1e-9 || p.kg > Constants.BIG_PIECES.JOB_RULES.E_MAX_KG) return false;      // the piece's last part melts as usual
    const kg = p.kg;
    post.aboard = { kg };
    this._meltFinishPart(m, p, true);
    if (p.st !== 3) { post.aboard = null; return false; }          // (cannot happen: a kept part makes no metal, so the hold's room never stops it)
    if (post.byCapsule === true) {            // plan route-1107-d2 D-B4: no crewed station takes it; a reentry capsule takes it home
      const rs = this._refs && this._refs.resourceSystem;
      const have = rs && rs.capsules > 0;
      this._meltSay(`The ${Math.round(kg)} kg part of the ${pieceName(d)} is kept whole for a reentry capsule: ${have ? 'it goes home in your capsule at the next stop.' : `buy one at the resupply satellite (${Math.round(capsulePriceCr()).toLocaleString('en-US')} cr) and it goes home.`}`, 'info');
      return true;
    }
    this._meltSay(`The ${Math.round(kg)} kg part of the ${pieceName(d)} is kept whole for the station's return capsule: fly to the station field lined up with it and the station takes the part.`, 'info');
    return true;
  }

  /**
   * @private The station's hand-over (JobsBoard kind 'part', plan route-1101 J5): she is lined up at the station field (`stationLinedUp`) with a part aboard, and no trip
   * is under way: the station takes the part for its return capsule (a Dragon-class capsule, off-screen): pays `JOB_E_USD` over `USD_PER_CREDIT` untapered
   * (`awardDisposal`), frees the part's hold room, closes the job paid and says one line. The finish burn to the station's plane (`finishStationBurn`,
   * route-1106 lane S4) is billed first: a refused finish (too little gas, a worn-out engine) keeps the part aboard. Not lined up, another field, berthed, or a trip under way: nothing.
   * Called on arrival at a field (FIELD_ARRIVED), at a mission start (MISSION_START: a new mission at the station), at a load (MENU_CONTINUE, which fires neither event) and when a wait has gone by.
   * @returns {boolean} true = the station took the part
   */
  _stationHandOver() {
    const post = this._partJob;
    if (post && post.byCapsule === true) return this._capsuleHandOver();     // plan route-1107-d2 D-B4: the part goes home by capsule, never by the station (its four callers need no edit)
    if (!post || post.done || post.missed || !post.aboard) return false;
    if (!this._bigPiecesOn()) return false;                        // the map off: no station, no field (`stationLinedUp` is true then)
    if (this._trip && this._trip.isActive() && !this._trip.isChoosing()) return false;     // a trip under way (one leaving the station field still reads lined up)
    if (!this.stationLinedUp()) return false;
    if (!this.finishStationBurn()) return false;                   // route-1106 lane S4: the part is taken in the station's plane; too little gas = it stays aboard
    const cr = partPayCr();
    const paid = scoringSystem.awardDisposal(cr);
    post.partKg = post.aboard.kg;
    const line = partTakenLine(post, paid);
    post.aboard = null;
    post.paidCr = (post.paidCr || 0) + paid;
    post.done = true;
    this._closeJob(post);
    eventBus.emit(Events.COMMS_MESSAGE, { source: 'HOUSTON', channel: 'CMD', text: line, priority: paid > 0 ? 'good' : 'info', _keep: true, _result: true });
    this.saveGame();
    return true;
  }

  /**
   * Does her part go home by reentry capsule now (route-1107-d2 D-B1: her tilt is not the ISS's)? While a part posting is open (aboard or not) the posting's own `byCapsule` answers
   * (a save loaded under another city keeps the way the part was posted: her tilt after a load comes from the settings language, not the save); with none open, her tilt does.
   * @returns {boolean}
   */
  partByCapsule() {
    const post = this._partJob;
    if (post && !post.done && !post.missed) return post.byCapsule === true;
    return partGoesByCapsule(this._herIncDeg());
  }

  /**
   * Is the reentry capsule on sale now (route-1107-d2 fix F4)? Only while a part posting that goes by capsule is open (the part aboard or not yet kept), so a capsule cannot be bought with no job
   * and ride as unsellable mass. main.js hands this to the shop and the refit pane as their `capsuleCity`.
   * @returns {boolean}
   */
  capsuleOffered() {
    const post = this._partJob;
    return !!post && !post.done && !post.missed && post.byCapsule === true;
  }

  /**
   * @private What the where-next rows need about the reentry capsule (route-1107-d2 D-B5): `{byCapsule, partAboard, partKg, capsules, payCr, priceCr}` while the part job is
   * open and goes home by capsule; `{byCapsule: false}` otherwise (New York, no part job).
   */
  _capsuleRowsOpts() {
    const post = this._partJob;
    if (!post || post.done || post.missed || post.byCapsule !== true) return { byCapsule: false };
    const rs = this._refs && this._refs.resourceSystem;
    const ab = this._partAboard();
    return {
      byCapsule: true, partAboard: !!ab, partKg: ab ? ab.kg : 0, capsules: rs && rs.capsules > 0 ? Math.floor(rs.capsules) : 0,
      payCr: partPayCr(), priceCr: capsulePriceCr(),
    };
  }

  /**
   * @private The reentry capsule's drop (plan route-1107-d2 D-B4; JobsBoard kind 'part' with `byCapsule`): the part job is open with the part aboard, a capsule is in her stock, no trip is
   * under way, and the capsule's motor can bring the part down from her height (`capsuleCanDrop`): pays `partPayCr()` the way the station does (`awardDisposal`), uses up one capsule
   * (its mass leaves hers with the part), closes the job paid and says one HOUSTON line. Above the motor's reach: one line a ship day, nothing paid. No capsule: nothing (the satellite sells it;
   * buying one calls this at once). Called by `_stationHandOver` (FIELD_ARRIVED, MISSION_START, a load, a wait) and by a capsule purchase.
   * @returns {boolean} true = the part went home
   */
  _capsuleHandOver() {
    const post = this._partJob;
    if (!post || post.byCapsule !== true || post.done || post.missed || !post.aboard) return false;
    const rs = this._refs && this._refs.resourceSystem;
    if (!rs || !(rs.capsules > 0)) return false;
    if (!this._bigPiecesOn()) return false;
    if (this._trip && this._trip.isActive() && !this._trip.isChoosing()) return false;
    const reg = this._refs && this._refs.fieldRegistry;
    const altKm = reg && typeof reg.altitudeKm === 'function' ? reg.altitudeKm() : null;
    if (!Number.isFinite(altKm)) return false;
    if (!capsuleCanDrop(altKm, post.aboard.kg)) {
      const day = Math.floor(gameState.shipDays || 0);
      if (this._capsuleSaidDay !== day) {
        this._capsuleSaidDay = day;
        eventBus.emit(Events.COMMS_MESSAGE, { source: 'HOUSTON', channel: 'CMD', text: capsuleTooHighLine(post, altKm), priority: 'info', _keep: true });
      }
      return false;
    }
    rs.capsules = Math.max(0, Math.floor(rs.capsules) - 1);
    if (typeof rs._syncToPlayer === 'function') rs._syncToPlayer();
    const paid = scoringSystem.awardDisposal(partPayCr());
    post.partKg = post.aboard.kg;
    const line = capsuleDropLine(post, paid);
    post.aboard = null;
    post.paidCr = (post.paidCr || 0) + paid;
    post.done = true;
    this._closeJob(post);
    eventBus.emit(Events.COMMS_MESSAGE, { source: 'HOUSTON', channel: 'CMD', text: line, priority: paid > 0 ? 'good' : 'info', _keep: true, _result: true });
    this.saveGame();
    return true;
  }

  /**
   * Pay a share of a pending big piece (a part of a melt): credits and score, no event, no line; it stays pending. 0 if not pending.
   * @param {number|string} id @param {{cr?: number}} [o] @returns {number} what was paid
   */
  payBigPieceShare(id, { cr = 0 } = {}) {
    if (!bigPieces.get(id)) return 0;
    const paid = scoringSystem.awardDisposal(cr);
    this.saveGame();
    return paid;
  }

  /** @private Pay pieces whose last part is melted as disposed; one the collar or rack cannot let go of yet is retried every frame. */
  _meltSettleFinals() {
    const list = this._meltFinals;
    if (!list || !list.length) return;
    const df = this._refs && this._refs.debrisField;
    const still = [];
    for (const f of list) {
      const d = bigPieces.get(f.id);
      if (!d) continue;                                               // gone another way: nothing is owed
      if (bigPieces.holderOf(f.id) && !this.detachHeldPiece(f.id)) { still.push(f); continue; }
      if (df && typeof df.removeDebris === 'function') df.removeDebris(f.id);
      d._meltBusy = false;
      this.disposeBigPiece(f.id, { fate: 'melt', totalCr: f.cr, line: f.line });
    }
    this._meltFinals = still;
  }

  /**
   * @private The burn is over. `completed`: the profile played out, so every started part is finished and each piece worked
   * on says its line; otherwise nothing more is melted. The drawing is put back: no part bags, tips free, pieces at what is left.
   * @param {{completed: boolean}} info
   */
  _meltEnd({ completed }) {
    const m = this._melt;
    this._melt = null;
    if (!m) return;
    if (completed) this._meltAdvance(m, Math.max(0, m.burnShipS - m.pausedS) + 1e-6);   // `planBurn` accepts endS <= burn + 1e-9: a part past the paused schedule is unfinished
    const tc = this._refs && this._refs.player && this._refs.player.tipCargo;
    if (tc && typeof tc.clearPartBags === 'function') tc.clearPartBags();
    for (const i of m.tips) { this._meltMetal(i, null); this._meltGlow(i, 0); }
    // a released tip is already waiting for its oven (`requestDown` at its release); the rest are let go now: the oven folds and
    // the tip stays reserved until it is stowed (free at once without ovens or when the ball never came up). A released tip may be a carry's by now
    for (const i of m.tips) if (!m.released.has(i)) this._meltLetGo(i);
    this._meltLiftDrain();     // holders keep their lift pose until every oven of this burn is stowed (a ball that never came up: now)
    const pieces = new Set(m.parts.map((x) => x.d));
    if (completed) {
      // a part that was cut and not melted by the paused schedule's end stays on its piece: no pay, one line (a part never cut is just a part left)
      for (const p of m.parts) {
        if (p.st === 3 || !p.cut || m.holdFull || !bigPieces.has(p.d.id)) continue;
        const n = (m.partsBefore.get(p.d.id) || 0) + m.parts.filter((x) => x.d === p.d).indexOf(p) + 1;   // across trips: the parts melted before this trip come first
        this._meltSay(`Part ${n} of ${pieceName(p.d)} was not finished before the burn ended: it stays for the next trip.`, 'info');
      }
    }
    for (const d of pieces) {
      d._meltBusy = false;
      if (m.said.has(d.id) || !bigPieces.has(d.id)) continue;      // a piece that is gone (finished, or the run was reset) says nothing more
      const t = m.totals.get(d.id);
      if (t && t.kg > 0) this._meltSay(tripLine(t), 'good', true);
      this._meltReshape(d, 0);
    }
    if ((m.plan.stop === 'hold' || m.holdFull) && completed) this._meltSay(HOLD_FULL_LINE, 'info');
    // nothing saves during a burn: a completed one owes the save; one cut short (a reset, the menu) leaves the earlier boundary save
    this._meltSaveOwed = !!completed;
  }

  /** @private Frame hook: retry pieces whose last part is melted, and save once the burn is over. */
  _meltFrame() {
    if (this._meltFinals && this._meltFinals.length) this._meltSettleFinals();
    this._meltDrainTips();
    this._meltLiftDrain();
    if (this._meltSaveOwed && !this._trip.isBurning()) {
      this._meltSaveOwed = false;
      this.saveGame();
    }
  }

  /**
   * @private A trip begun from the list that did not go (the trip said why): the choice is put back, rebuilt. From the berth she
   * never left: buying opens again and `RESUPPLY_BERTH {berthed}` says so (no line, no floor).
   * @param {() => void} start @param {boolean} fromBerth
   */
  _tripCouldNotGo(start, fromBerth) {
    const reg = this._refs && this._refs.fieldRegistry;
    const sat = fromBerth && reg ? reg.berthedSatellite() : null;
    if (sat) this._enterBerth(sat, true);
    this._trip.choose({ start }, { again: true });
  }

  _leaveBerth(sat) {
    this._setResupplyStop(false);
    eventBus.emit(Events.RESUPPLY_BERTH, { phase: 'left', satId: sat.id, altKm: sat.altKm });
  }

  _clearBerth() {
    const reg = this._refs && this._refs.fieldRegistry;
    if (reg && typeof reg.clearBerth === 'function') reg.clearBerth();
  }

  /** @private Mother nets aboard now (the list pre-focuses the satellite with none), or undefined when unreadable. */
  _motherNetsAboard() {
    return captureNetSystem && typeof captureNetSystem.getMotherNetCount === 'function' ? captureNetSystem.getMotherNetCount() : undefined;
  }

  /**
   * Is a mission start owed (the scorer's mission number is above the last mission that started)? False mid-mission: the list
   * opened because she is out of gas, and trips wait for the mission's end.
   * @returns {boolean}
   */
  missionStartOwed() {
    const reg = this._refs && this._refs.fieldRegistry;
    if (!reg || typeof reg.lastMissionStarted !== 'function') return true;
    return scoringSystem.getMissionNumber() > reg.lastMissionStarted();
  }

  /** What the "where next" rows need besides the registry (main.js `getRows` and every list built here read it). */
  whereNextRowsOpts() {
    return {
      motherNets: this._motherNetsAboard(), credits: scoringSystem.credits, gasCredits: this._gasBuyPrice(), startOwed: this.missionStartOwed(),
      turnWaitS: this._turnWaitsS(),
      bigPieces: this._bigPiecesOn() ? bigPieces.pendingAboard() : [],      // the push rows and the satellite rows' hand-over words
      job: this._jobForRows(),                                              // the jobs board's line and the tag on its field's row
      station: this._stationRowsOpts(),                                     // route-1101 lane S2: the wait row and the station field's note
      capsule: this._capsuleRowsOpts(),                                     // route-1107-d2 D-B5: the part goes home by reentry capsule (no station note; the satellite row's capsule note)
      extra: this._extraRows(),                                             // plan route-1130 lane B: the rows a boss adds
      satellitesOpen: this._satellitesOpen(),                               // ... and whether the satellites can be picked with no mission start owed
    };
  }

  // ---- plan route-1130 lane B: rows a boss adds to the list, picks of them, the list opened mid-mission ----

  /**
   * A boss gives the "where next" list its own rows (the Starlink break-up). `src.rows(ctx)` answers rows with ids starting `x:` (see
   * `buildWhereNextRows` `extra`); `src.pick(id, ctx)` answers `{plan, altKm}` (a trip to the free place at that height, flown with that plan),
   * `{wait: {days, altKm, line}}`, `{stay: true}` or null (refused); `src.arrived(id, leg)` runs on the end of such a trip or wait and may answer
   * `{stayHere: true}`; `src.departed()` runs right after a trip or wait to a field, satellite or push height has begun; `src.satellitesOpen()` true
   * opens the resupply satellite rows with no mission start owed. Null removes the source.
   * @param {{rows: Function, pick?: Function, arrived?: Function, departed?: Function, satellitesOpen?: Function}|null} src
   */
  setExtraRowsSource(src) { this._extra = src || null; }

  /**
   * @private What a boss's rows are priced from: her mass, thrust, Isp and gas now, her drag area, where she is, and the two pricing
   * helpers (`planTo(altKm)`: the registry's plan to a height at the free place; `readyPlan(args)`: `TripProfile.readyPlan`, handed over so a boss
   * never imports it).
   * @returns {object|null} null without a registry
   */
  _extraCtx() {
    const reg = this._refs && this._refs.fieldRegistry;
    if (!reg) return null;
    const inp = typeof reg.burnInputs === 'function' ? reg.burnInputs() : null;
    const player = this._refs.player;
    const herAltKm = typeof reg.altitudeKm === 'function' && Number.isFinite(reg.altitudeKm()) ? reg.altitudeKm() : NaN;
    return {
      shipDays: gameState.shipDays,
      massKg: inp ? inp.massKg : NaN, thrustN: inp ? inp.thrustN : NaN, ispS: inp ? inp.ispS : NaN, gasAboardKg: inp ? inp.gasAboardKg : 0,
      areaM2: tripDragAreaM2(player ? player._flowerThetaRad : undefined),
      herAltKm,
      atFreePlace: typeof reg.isFree === 'function' && reg.isFree(),
      owed: this.missionStartOwed(),
      berthed: typeof reg.isBerthed === 'function' && reg.isBerthed(),
      planTo: (altKm) => reg.planTo({ id: FREE_ID, altKm }, { cos: 1 }),
      readyPlan,
    };
  }

  /** @private The rows the extra-rows source gives now ([] without a source, a registry or when it throws: the list must never break on a boss). */
  _extraRows() {
    const src = this._extra;
    if (!src || typeof src.rows !== 'function') return [];
    const ctx = this._extraCtx();
    if (!ctx) return [];
    try {
      const rows = src.rows(ctx);
      return Array.isArray(rows) ? rows : [];
    } catch (e) {
      console.error('[GameFlowManager] extra rows source:', e);
      return [];
    }
  }

  /** @private The source says the satellite rows may be picked with no mission start owed. */
  _satellitesOpen() {
    const src = this._extra;
    if (!src || typeof src.satellitesOpen !== 'function') return false;
    try { return src.satellitesOpen() === true; } catch (e) { console.error('[GameFlowManager] satellitesOpen:', e); return false; }
  }

  /** @private A trip or wait to a field, satellite or push height has begun: the source forgets and removes the pieces she leaves (never called for an `x:` pick or a called satellite). */
  _extraDeparted() {
    const src = this._extra;
    if (!src || typeof src.departed !== 'function') return;
    try { src.departed(); } catch (e) { console.error('[GameFlowManager] extra departed:', e); }
  }

  /**
   * Open the "where next" list by itself, outside a mission boundary (the Starlink boss: every piece of the group she is at is caught, let go or
   * far). Only with the list available and her idle: no trip, no wait, not already choosing, no catch still at the nose waiting. A mission start
   * that is owed stays owed (the choice carries the scorer's check; it starts nothing of its own otherwise).
   * @returns {boolean} true = the list is open
   */
  openWhereNextNow() {
    const r = this._refs;
    const reg = r && r.fieldRegistry;
    if (!reg || typeof reg.isOn !== 'function' || !reg.isOn() || !this._whereNextOn || this._demoEnded) return false;
    if (!gameState.isGameplay() || this._trip.isActive()) return false;
    if (this._pendingMissionStart || this._noseCanLeash()) return false;
    const owed = this.missionStartOwed();
    this._syncTripDeps();
    if (!owed) eventBus.emit(Events.COMMS_MESSAGE, { text: MID_OPEN_LINE, priority: 'info', _keep: true });
    this._openWhereNext(owed ? () => { scoringSystem.checkMissionTransition(); } : () => {}, { said: !owed });
    return this._trip.isChoosing();
  }

  /**
   * @private An `x:` row was picked. The row must be on the list and selectable; the source decides (`pick`): a trip to the free place at its
   * height with ITS plan (the row's gas and days are what the trip bills and adds), a wait with its own line, Stay with the group she is at, or
   * a refusal (the list comes back). A berth is handled as `_pickPush` does. No `FIELD_ARRIVED` anywhere: this is no field.
   * @param {string} id @param {object} choice the open choice @param {() => void} start the mission transition kept @param {object|null} berth
   * @returns {boolean} true = the trip or wait began, or she stays
   */
  _pickExtra(id, choice, start, berth) {
    const trip = this._trip;
    const reg = this._refs && this._refs.fieldRegistry;
    const src = this._extra;
    if (!reg || !src || typeof src.pick !== 'function') return false;
    const row = this._extraRows().find((x) => x.id === id);
    if (!row || !row.selectable) return false;
    const atSat = !!berth && !(typeof reg.berthedHere === 'function' && reg.berthedHere());
    const ctx = this._extraCtx();
    this._syncTripDeps();
    trip.leaveChoice();                                                    // idle again, so `begin` accepts the trip
    let res = null;
    try { res = src.pick(id, ctx); } catch (e) { console.error('[GameFlowManager] extra pick:', e); }
    const back = () => { trip.choose(choice, { again: true }); return false; };
    if (!res) return back();
    if (res.stay === true) {
      if (atSat) return back();                                           // the satellite she flew to is no place to stay at
      if (berth) { this._leaveBerth(berth); this._clearBerth(); }         // a called satellite: the field is hers again
      start();
      this._runDeferredBoundary();
      this.saveGame();
      return true;
    }
    const fromBerth = atSat;
    const done = () => this._extraArrived(id, start, fromBerth);
    let began = false;
    if (res.wait && res.wait.days > 0) {
      began = trip.beginWait(done, { days: res.wait.days, altKm: res.wait.altKm, line: res.wait.line });
    } else if (res.plan && Number.isFinite(res.altKm)) {
      began = trip.begin(done, {
        field: { id: FREE_ID, altKm: res.altKm }, plan: res.plan,
        ...(typeof res.line === 'string' ? { line: res.line } : {}), ...(typeof res.arrivedLine === 'string' ? { arrivedLine: res.arrivedLine } : {}),
      });
    }
    if (began) {
      if (berth) this._leaveBerth(berth);
      return true;
    }
    return back();
  }

  /**
   * @private An `x:` trip or wait ended (no `FIELD_ARRIVED`: the ISS boss and the station hand-over see nothing). The days go on the ship's clock,
   * the station gap moves, the pieces still here age; the source hears of it (`arrived`). `{stayHere: true}` (it laid a group around her): the owed
   * mission start runs now, nothing laid by a field, and the list stays closed. Anything else (the point before the break-up, a wait's end): the
   * game saves and the list opens again with the SAME start kept. A trip that could not go is a refused pick.
   * @param {string} id @param {() => void} start @param {boolean} fromBerth
   */
  _extraArrived(id, start, fromBerth) {
    const trip = this._trip;
    const leg = trip.lastLeg;
    trip.lastLeg = null;
    if (!leg) { this._tripCouldNotGo(start, fromBerth); return; }
    gameState.shipDays += leg.days;
    this._advanceStationGap(leg);
    this._refs?.debrisField?.ageLivePieces?.();
    let res = null;
    const src = this._extra;
    if (src && typeof src.arrived === 'function') {
      try { res = src.arrived(id, leg); } catch (e) { console.error('[GameFlowManager] extra arrived:', e); }
    }
    if (res && res.stayHere) {
      start();
      this._runDeferredBoundary();
      this.saveGame();
      return;
    }
    this.saveGame();
    this._openWhereNext(start, { said: true });
  }

  /**
   * @private Post the jobs board's one job once a mission is complete and the piece is still out at its field (idempotent: nothing
   * happens while one is posted, or without a field registry). Once posted it stays until the piece is disposed of: no deadline.
   */
  _postJobIfDue() {
    const reg = this._refs && this._refs.fieldRegistry;
    // A closed agency or press job whose closing line has been shown is replaced by the next one that is due (the one that closes is told once, see `_openWhereNext`)
    const gone = (j) => !!j && (j.done || j.missed) && j.doneShown;
    const rjGone = gone(this._removalJob);
    const pjGone = gone(this._pressJob);
    const ijGone = gone(this._insurerJob);
    const tjGone = gone(this._partJob);
    if (this._job && this._removalJob && this._pressJob && this._insurerJob && this._partJob && !rjGone && !pjGone && !ijGone && !tjGone) return;
    if (!reg || typeof reg.isOn !== 'function' || !reg.isOn()) return;
    if (getMissionProgress(gameState.debrisCleared).missionsCompleted < 1) return;
    if (!this._job) this._job = postFirstJob(reg);
    const mission = scoringSystem.getMissionNumber();
    // No piece is in two open postings (route-1101 J5 D4): every picker below skips the pieces of the postings that are open when it picks (read again for each, so a
    // posting made a line earlier counts)
    // The agency slot (A, then B): what is due by the counts, the removals so far and the spacing (JobsBoard.nextRemovalTier); the piece with the cheapest
    // trip from where she is (JobsBoard.postRemovalJob)
    if (!this._removalJob || rjGone) {
      const tier = nextRemovalTier(this._jobState, mission);
      const p = tier ? postRemovalJob(reg, tier, { exclude: this._openJobPieces() }) : null;
      if (p) recordPosted(this._jobState, p);
      this._removalJob = p;
    }
    // The press slot (C): a company's own dead satellite (JobsBoard.postPressJob)
    if (!this._pressJob || pjGone) {
      const p = pressDue(this._jobState, mission) ? postPressJob(reg, { exclude: this._openJobPieces() }) : null;
      if (p) recordPosted(this._jobState, p);
      this._pressJob = p;
    }
    // The insurer's slot (D): its dead microsatellite, once a game, from mission 4 (JobsBoard.postInsurerJob)
    if (!this._insurerJob || ijGone) {
      const p = insurerDue(this._jobState, mission) ? postInsurerJob(reg, { exclude: this._openJobPieces() }) : null;
      if (p) recordPosted(this._jobState, p);
      this._insurerJob = p;
    }
    // The station's part slot (E): a part of a big piece, from mission 4, at most twice, 3 missions apart (JobsBoard.postPartJob). The insurer's piece is never
    // picked while D is still to come or open: the insurer wants that one whole.
    if (!this._partJob || tjGone) {
      const insurerOpen = !!this._insurerJob && !this._insurerJob.done && !this._insurerJob.missed;
      const skipRows = insurerOpen || (this._jobState.insurerPosted || 0) < Constants.BIG_PIECES.JOB_RULES.D_MAX ? insurerRows() : [];
      const p = partDue(this._jobState, mission) ? postPartJob(reg, { exclude: this._openJobPieces(), skipRows, byCapsule: partGoesByCapsule(this._herIncDeg()) }) : null;
      if (p) recordPosted(this._jobState, p);
      this._partJob = p;
    }
  }

  /**
   * @private The postings the list shows now, in this order: the Vespa bounty (an open one, or a finished one only on the list that is open
   * since it was done), the agency, press, insurer and part jobs that closed since the last list (that list only), then the open agency, press, insurer and part
   * jobs. Several ride on the first as `also` (the list has one job slot; `jobLine` makes one line each). Null with none. A lone posting is returned as it is.
   */
  _jobForRows() {
    this._postJobIfDue();
    const choosing = !!(this._trip && this._trip.isChoosing());
    const shown = [];
    const j = this._job;
    if (j && !((j.done || j.missed) && !(this._jobDoneOn && choosing))) shown.push(j);
    if (this._removalTold && choosing) shown.push(this._removalTold);
    if (this._pressTold && choosing) shown.push(this._pressTold);
    if (this._insurerTold && choosing) shown.push(this._insurerTold);
    if (this._partTold && choosing) shown.push(this._partTold);
    for (const r of [this._removalJob, this._pressJob, this._insurerJob, this._partJob]) if (r && !r.done && !r.missed) shown.push(this._withLivePay(r));
    if (!shown.length) return null;
    return shown.length === 1 ? shown[0] : { ...shown[0], also: shown.slice(1) };
  }

  /** @private An open job's posting with `payCr` at the live mass of its piece when she holds it (else the posting as it is, with its estimate). */
  _withLivePay(r) {
    if (!r || r.done || r.missed || !this._bigPiecesOn()) return r;
    const live = bigPieces.pendingAboard().map((e) => jobMember(r, e.debris)).find((b) => !!b);
    return live ? { ...r, payCr: jobPayCr(r, bodyMassKg(live)) } : r;
  }

  /** The jobs board's Vespa bounty (a copy), or null. */
  jobPosting() { return this._job ? { ...this._job } : null; }

  /**
   * Every posting the board holds that is open or has just closed (copies, each in the shape of `jobPosting()` plus `kind`: 'bounty' (Vespa), 'removal' (an
   * agency job, with `tier` 'A' or 'B') or 'press' (good press); `payCr`: that piece's pay at its live mass when she holds it, else the posting's estimate
   * (the row's middle mass x the rate, or the flat press pay); `paidCr`: what the job has paid so far). A posting whose closing line has been shown is gone.
   * The route panel reads this (`routePanelState().jobPostings`) and `RouteCost.pieceValue` prices a job's piece by it.
   * @returns {object[]}
   */
  jobPostings() {
    const out = [];
    const choosing = !!(this._trip && this._trip.isChoosing());
    const j = this._job;
    if (j && !((j.done || j.missed) && j.doneShown && !(this._jobDoneOn && choosing))) out.push({ ...j });
    if (this._removalTold && choosing) out.push({ ...this._removalTold });
    if (this._pressTold && choosing) out.push({ ...this._pressTold });
    if (this._insurerTold && choosing) out.push({ ...this._insurerTold });
    if (this._partTold && choosing) out.push({ ...this._partTold });
    for (const r of [this._removalJob, this._pressJob, this._insurerJob, this._partJob]) {
      if (!r || ((r.done || r.missed) && r.doneShown)) continue;
      out.push({ ...this._withLivePay(r) });
    }
    return out;
  }

  /**
   * @private Real seconds a trip begun now would wait for her nose, up and down (the list's days include it: the trip counts
   * that wait as flown time). Undefined when the attitude cannot be read.
   * @returns {{up: number, down: number}|undefined}
   */
  _turnWaitsS() {
    if (!this._shipCanTurn()) return { up: 0, down: 0 };       // the trip flies no turn (TransferTrip._canTurn), so no wait
    const ap = this._refs && this._refs.autopilotSystem;
    return ap && typeof ap.tripTurnWaitsS === 'function' ? (ap.tripTurnWaitsS() || undefined) : undefined;
  }

  /**
   * @private Nothing limits the ship's turn: the two limits `TransferTrip._canTurn` reads (a daughter out on a tether holds the
   * rotation lock; one clamped for a launch).
   * @returns {boolean}
   */
  _shipCanTurn() {
    const am = this._refs && this._refs.armManager;
    if (!am) return true;
    if (typeof am.getRotationLockTier === 'function' && am.getRotationLockTier() !== 'none') return false;
    return !(Array.isArray(am.arms) && am.arms.some((a) => a && a.state === Constants.ARM_STATES.LAUNCHING));
  }

  /**
   * @private What one engine-gas buy costs now (`upgradeCostNow`, the ONE price accessor): a call needs it on top of its own
   * price, else at the berth "credits + cargo below the gas price = stranded" ends the run 15 s after arrival.
   * @returns {number} credits (0 when the price cannot be read: the call then needs only its own price)
   */
  _gasBuyPrice() {
    const { resourceSystem } = this._refs || {};
    const row = UPGRADES.find((u) => u.id === 'gas_resupply');
    const price = row && resourceSystem ? upgradeCostNow(row, resourceSystem) : 0;
    return Number.isFinite(price) && price > 0 ? price : 0;
  }

  /** @private A satellite called to her mid-mission sends her to Stay here (no field to fly to), else the usual line. */
  _berthLine() {
    const reg = this._refs && this._refs.fieldRegistry;
    return reg && typeof reg.berthedHere === 'function' && reg.berthedHere() && !this.missionStartOwed() ? BERTH_MISSION_LINE : BERTH_LINE;
  }

  /** main.js: floor 4 exists and hosts the "where next" list (see `_whereNextOn`). @param {boolean} on */
  setWhereNextAvailable(on) {
    this._whereNextOn = !!on;
    this._pushTradeWording();                  // with the list there the satellite is the stop: the shop's refusal names it
  }

  /**
   * @private Open the "where next" choice. Nothing she can pick (no reachable field, nothing left here) says so and starts the
   * next mission where she is; otherwise the trip waits in phase `choose` with the mission start kept for the pick, one comms
   * line says what to do, and `Events.WHERE_NEXT` opens the list on floor 4 (main.js). No timeout. Berthed at the resupply
   * satellite nothing starts here ever: with nothing she can pick the list stays open with "Buy gas at the workbench, then
   * pick a field." and the opening line is the berth's (not "Mission done").
   * @param {() => void} start the mission transition
   * @param {{said?: boolean}} [opts] `said`: the line was just said (the berth arrival says its own)
   */
  _openWhereNext(start, opts) {
    if (this._demoEnded) return;   // demo mode: no "where next" list once the end is out (DemoEnd.js)
    start = this._demoStart(start);
    const reg = this._refs.fieldRegistry;
    this._postJobIfDue();                                                  // the list's first opening after mission 1 already carries the job
    const berthed = typeof reg.isBerthed === 'function' && reg.isBerthed();
    // the free height of a push-down is no field to start a mission at (nothing is laid out): she stays, as at a berth
    const freeHere = !berthed && typeof reg.isFree === 'function' && reg.isFree();
    const rows = buildWhereNextRows(reg, this.whereNextRowsOpts());
    if (rows.line) {
      eventBus.emit(Events.COMMS_MESSAGE, { text: rows.line, priority: 'info', _keep: true });
      if (!berthed && !freeHere) { start(); return; }
      if (freeHere) opts = { ...opts, said: true };                        // the line above is the opening line: not "Mission done"
    }
    this._syncTripDeps();
    if (!(opts && opts.said)) eventBus.emit(Events.COMMS_MESSAGE, { text: berthed ? this._berthLine() : OPEN_LINE, priority: 'info', _keep: true });
    // A job done since the last list is told on this one, once: the list reads `_jobDoneOn` while it is open, then it is gone for good
    this._jobDoneOn = !!(this._job && (this._job.done || this._job.missed) && !this._job.doneShown);
    if (this._jobDoneOn) this._job.doneShown = true;
    // The agency and press jobs that closed since the last list are told on this list once (`_removalTold`, `_pressTold`), then the next due one is posted in place
    this._removalTold = null;
    this._pressTold = null;
    this._insurerTold = null;
    this._partTold = null;
    let closedNow = false;
    for (const [key, told] of [['_removalJob', '_removalTold'], ['_pressJob', '_pressTold'], ['_insurerJob', '_insurerTold'], ['_partJob', '_partTold']]) {
      const jb = this[key];
      if (jb && (jb.done || jb.missed)) {
        if (!jb.doneShown) { jb.doneShown = true; this[told] = { ...jb }; }
        this[key] = null;
        closedNow = true;
      }
    }
    if (closedNow) this._postJobIfDue();
    this._trip.choose({ start });
  }

  /**
   * The player's pick on the "where next" list. A field id begins the trip to it; STAY_ID starts the next mission where she is,
   * runs the boundary a mid-choice credit reached and always saves (the boundary save says the trip is still owed). A pick that
   * cannot be flown (the gas changed, the field was emptied) puts the choice back and rebuilds the list: leaving the choice
   * would let the next catch start the mission unasked.
   * @param {string} id a field id ('f400') or STAY_ID
   * @returns {boolean} true = the trip began or the mission started here; false = nothing happened (not choosing, or refused)
   */
  pickWhereNext(id) {
    const trip = this._trip;
    const reg = this._refs && this._refs.fieldRegistry;
    if (!trip.isChoosing() || !reg) return false;
    const choice = trip.choice;
    const start = choice && typeof choice.start === 'function' ? choice.start : () => {};
    // berthed at the satellite she FLEW to: no field is hers and there is no Stay; the satellite itself is a pick only from a
    // field. A satellite CALLED to her leaves her field hers: Stay lets go of it, the mission goes on here.
    const berth = typeof reg.berthedSatellite === 'function' ? reg.berthedSatellite() : null;
    const atSat = !!berth && !(typeof reg.berthedHere === 'function' && reg.berthedHere());
    const owed = this.missionStartOwed();
    // the pieces the next mission lays out at a field: the owed rows less the ones the training rule holds back (FieldRegistry.layableCount)
    const layable = (fid) => (typeof reg.layableCount === 'function' ? reg.layableCount(fid) : reg.remainingCount(fid));
    if (id === CALL_ID) return this._callSatellite(choice, start);
    if (id === WAIT_ID) return this._pickWait(choice, start);           // route-1101 lane S2
    if (typeof id === 'string' && id.startsWith(PUSH_PREFIX)) return this._pickPush(id, choice, start, berth);
    if (typeof id === 'string' && id.startsWith(EXTRA_PREFIX)) return this._pickExtra(id, choice, start, berth);       // plan route-1130 lane B
    if (id === STAY_ID) {
      if (atSat) return false;
      // at the free place with a boss's rows the list offers this Stay only when nothing else can be picked (WhereNextRows): then it is the way out
      const bossFree = typeof reg.isFree === 'function' && reg.isFree() && this._extraRows().length > 0;
      if (owed && !bossFree && layable(reg.currentId()) <= 0) return false;  // nothing here to stay for (a high field's rows held back in training, DECISIONS §64 row 1, are not pieces to stay for)
      trip.leaveChoice();
      if (berth) { this._leaveBerth(berth); this._clearBerth(); }          // a called satellite: the field is hers again
      start();
      this._runDeferredBoundary();
      this.saveGame();
      return true;
    }
    const sat = typeof reg.satelliteById === 'function' ? reg.satelliteById(id) : null;
    const field = sat || reg.fieldById(id);
    if (!field) return false;
    if (!owed && !(sat && this._satellitesOpen())) return false;           // a boss running (plan route-1130 lane B): the satellites stay open, fields keep the gate
    if (sat ? !!(berth && berth.id === sat.id) : (!atSat && field.id === reg.currentId())) return false;     // already there
    if (!sat && layable(field.id) <= 0) return false;
    this._syncTripDeps();
    trip.leaveChoice();                                                    // idle again, so `begin` accepts the trip
    if (this._flyToField(field, start)) {
      if (berth) this._leaveBerth(berth);
      return true;
    }
    trip.choose(choice, { again: true });                                  // the gas changed: back to the list, refusal said
    return false;
  }

  // push it down and let go; drag sail and let go

  /**
   * @private A push row was picked. The row must be there and selectable (the piece still held, marked "push", her gas covers
   * the push and the climb back). It flies a trip to the piece's own height (the free place, `{id: 'free', altKm}`): the piece
   * stays on her rack or collar the whole way and lets go ONLY on arrival (`_pushArrived`). A piece she is already at or below
   * needs no trip: it lets go here. A trip that cannot begin puts the list back with the refusal said.
   * @param {string} id the row id (`push:<debrisId>`) @param {object} choice the open choice @param {() => void} start the mission transition kept
   * @param {object|null} berth the satellite she is berthed at, if any
   * @returns {boolean} true = the trip began or the piece let go
   */
  _pickPush(id, choice, start, berth) {
    const trip = this._trip;
    const reg = this._refs && this._refs.fieldRegistry;
    if (!reg || !this._bigPiecesOn() || !this.missionStartOwed()) return false;
    const row = buildWhereNextRows(reg, this.whereNextRowsOpts()).rows.find((r) => r.id === id && r.kind === PUSH_KIND);
    if (!row || !row.selectable || bigPieces.fateOf(row.debrisId) !== 'push') return false;
    if (row.state === 'here') {
      trip.leaveChoice();
      const ok = this._letGoBig(row.debrisId, 'push');
      this._openWhereNext(start, { said: ok });
      return true;
    }
    this._syncTripDeps();
    trip.leaveChoice();
    const field = { id: FREE_ID, altKm: row.targetKm };
    const fromBerth = !!berth && !(typeof reg.berthedHere === 'function' && reg.berthedHere());
    const began = trip.begin(() => this._pushArrived(row.debrisId, field, start, fromBerth), { field });
    if (began) {
      if (berth) this._leaveBerth(berth);
      this._extraDeparted();
      return true;
    }
    trip.choose(choice, { again: true });
    return false;
  }

  /**
   * @private The push trip ended; the registry has put her at the free place (`arrive('free', {altKm})`, in TransferTrip._end).
   * The days go on the clock; the piece lets go NOW (never before) and is paid; the game saves; the list opens again from here
   * (no Stay: the place has no pieces) with the SAME mission start kept. A trip that could not go (no gas once planned with her
   * real mass, her nose could not be pointed) is a refused pick: she is where she was.
   * @param {number|string} id the piece @param {{id: string, altKm: number}} field the free place @param {() => void} start @param {boolean} fromBerth
   */
  _pushArrived(id, field, start, fromBerth) {
    const leg = this._trip.lastLeg;
    this._trip.lastLeg = null;
    if (!leg) { this._tripCouldNotGo(start, fromBerth); return; }
    gameState.shipDays += leg.days;
    this._advanceStationGap(leg);                               // route-1101 lane S2
    const reg = this._refs && this._refs.fieldRegistry;
    const here = reg && typeof reg.altitudeKm === 'function' && Number.isFinite(reg.altitudeKm()) ? reg.altitudeKm() : field.altKm;
    // the fate list can change the piece's fate during the trip: it lets go only if "push" still stands; otherwise she keeps it
    // (it pays nothing here), says so, and the list opens from the free height
    const still = bigPieces.has(id) && bigPieces.fateOf(id) === 'push';
    let said = false;
    if (still) said = this._letGoBig(id, 'push', { altKm: here });
    else {
      const d0 = bigPieces.get(id);
      if (d0) { eventBus.emit(Events.COMMS_MESSAGE, { text: `You changed the fate of the ${pieceName(d0)} on the way, so it stays aboard. It pays when you dispose of it.`, priority: 'info', _keep: true }); said = true; }
    }
    this.saveGame();
    this._openWhereNext(start, { said });
  }

  // let-go-bag: a parked bag of small pieces nobody wants is let go where she is

  /**
   * K with nothing at the mother's collar: the bag a daughter holds on her rack is let go when none of its pieces carries
   * salvage. Nothing parking added needs reversing: pieces paid at parking stay credited (`_credited`; that credit is the
   * removal) and a bag without salvage never took the bonus or resources. A bag with salvage is kept: one line, no change.
   * The rack gives the bag up (`detachHeldCatch`: her net is used up, NET_CONSUMED, she reloads; null while she carries it),
   * then the bag is disposed of as `_letGoBig` does and pushed away from her so it visibly drifts off; `_goneBagsFrame` takes
   * it off the field a few seconds later.
   * @returns {boolean} the bag was let go
   */
  letGoRackBag() {
    const am = this._refs && this._refs.armManager;
    const offer = am && typeof am.rackBagOffer === 'function' ? am.rackBagOffer() : null;
    if (!offer) return false;
    const say = (text) => eventBus.emit(Events.COMMS_MESSAGE, { source: 'HOUSTON', channel: 'CMD', text, priority: 'info', _keep: true });
    if (offer.notSelected) { say('The selected daughter holds no bag: select the one that does.'); return false; }
    if (offer.ambiguous) { say('Two daughters hold bags: select the one to let go.'); return false; }
    if (offer.salvage) { say('This bag has salvage: bring it in.'); return false; }
    const bag = offer.bag;
    const reg = this._refs && this._refs.fieldRegistry;
    const df = this._refs && this._refs.debrisField;
    const player = this._refs && this._refs.player;
    const altKm = reg && typeof reg.altitudeKm === 'function' && Number.isFinite(reg.altitudeKm()) ? reg.altitudeKm()
      : (player && typeof player.getAltitudeKm === 'function' ? player.getAltitudeKm() : NaN);
    const years = lifetimeYears(altKm, bag.mass, dragAreaM2(bag));
    // where she holds it NOW: the pin is the authority while held (the drawn position can be a frame old); the rack gives it up below
    const pin = bag._armPinPos && Number.isFinite(bag._armPinPos.x) ? { x: bag._armPinPos.x, y: bag._armPinPos.y, z: bag._armPinPos.z } : null;
    // the net art stays drawn around the drifting bag until it is gone (CaptureNetVisual reads the mark; the release would end it)
    bag._letGoDrift = true;
    if (!am.detachHeldCatch(bag.id)) { bag._letGoDrift = false; say('The bag is not free to let go yet.'); return false; }
    const canon = df && typeof df.getDebrisById === 'function' ? df.getDebrisById(bag.id) : null;
    // the rack's entry may be a snapshot of the field's body: its pins go too (as `detachHeldPiece` does)
    for (const b of [bag, canon]) {
      if (!b) continue;
      if (captureNetSystem && typeof captureNetSystem._clearCatchPins === 'function') captureNetSystem._clearCatchPins(b);
      b._capturedByArm = null;
      b._rackFromMotherNet = false;
    }
    const bodies = [bag];
    if (canon && canon !== bag) { canon._letGoDrift = true; bodies.push(canon); }
    // K's release computation, plus a push away from her (the piece shares her velocity otherwise)
    const v = player && typeof player.getVelocity === 'function' ? player.getVelocity() : null;
    const pp = player && typeof player.getPosition === 'function' ? player.getPosition() : null;
    for (const b of bodies) {
      let reseated = false;
      if (pin && b._scenePosition && typeof b._scenePosition.set === 'function') b._scenePosition.set(pin.x, pin.y, pin.z);
      if (v && pp && b._scenePosition && b.orbit) {
        const dx = b._scenePosition.x - pp.x, dy = b._scenePosition.y - pp.y, dz = b._scenePosition.z - pp.z;
        const len = Math.hypot(dx, dy, dz) || 0;
        const u = len > 0 ? { x: dx / len, y: dy / len, z: dz / len } : { x: 0, y: 0, z: 1 };
        reseated = reseatOrbitFromScene(b.orbit, b._scenePosition,
          { x: v.x + u.x * BAG_DRIFT_KMS, y: v.y + u.y * BAG_DRIFT_KMS, z: v.z + u.z * BAG_DRIFT_KMS });
      }
      if (!reseated && captureNetSystem && typeof captureNetSystem.reseatBodyOrbit === 'function') captureNetSystem.reseatBodyOrbit(b);
      b.fieldId = null;                                                    // the departure removal, not the field store, decides its end
      b.fieldRow = null;
      b._disposed = true;
    }
    if (!this._goneBags) this._goneBags = [];
    this._goneBags.push({ id: bag.id, t: 0 });
    say(Number.isFinite(years) ? `Bag let go. It burns up in about ${lifeWords(years)}.` : 'Bag let go. It stays up.');
    this.saveGame();
    return true;
  }

  /** @private A bag let go BAG_GONE_S seconds ago drifts out of sight and is taken off the field (departure removal is the fallback). */
  _goneBagsFrame(dt) {
    const df = this._refs && this._refs.debrisField;
    const keep = [];
    for (const g of this._goneBags) {
      g.t += dt > 0 ? dt : 0;
      if (g.t < BAG_GONE_S) { keep.push(g); continue; }
      if (df && typeof df.removeDebris === 'function') df.removeDebris(g.id);
    }
    this._goneBags = keep;
  }

  /**
   * @private Let a held big piece go where she is, and pay it (push and sail). `detachHeldPiece` takes it off its holder (null:
   * not held, in transit or being cut: said, the piece stays pending); the body is put on its OWN orbit in the same tick
   * (`CaptureNet.reseatBodyOrbit`) and its field row cleared, so it neither flies the stale held orbit nor is stored at her next
   * departure; it is `_disposed` (never locked or caught again; `DebrisField` removes it then). `disposeBigPiece` pays once and saves.
   * @param {number|string} id @param {'push'|'sail'} fate
   * @param {{altKm?: number, sail?: boolean}} [o] `altKm`: where she is (default her height now); `sail`: fit one drag sail first
   * @returns {boolean} the piece was let go and paid
   */
  _letGoBig(id, fate, o = {}) {
    const rs = this._refs && this._refs.resourceSystem;
    const df = this._refs && this._refs.debrisField;
    const reg = this._refs && this._refs.fieldRegistry;
    const d0 = bigPieces.get(id);
    if (!d0) return false;
    const d = this.detachHeldPiece(id);
    if (!d) {
      eventBus.emit(Events.COMMS_MESSAGE, { source: 'HOUSTON', channel: 'CMD', text: `The ${pieceName(d0)} is not free to let go yet.`, priority: 'info', _keep: true });
      return false;
    }
    const altKm = Number.isFinite(o.altKm) ? o.altKm
      : (reg && typeof reg.altitudeKm === 'function' && Number.isFinite(reg.altitudeKm()) ? reg.altitudeKm() : NaN);
    const bodies = [d];
    const canon = df && typeof df.getDebrisById === 'function' ? df.getDebrisById(id) : null;
    if (canon && canon !== d) bodies.push(canon);
    for (const b of bodies) {
      if (captureNetSystem && typeof captureNetSystem.reseatBodyOrbit === 'function') captureNetSystem.reseatBodyOrbit(b);
      b.fieldId = null;                                                    // the departure removal, not the field store, decides its end
      b.fieldRow = null;
      b._disposed = true;
    }
    let line; let pay; let stays = false;                                  // `stays`: a sail whose life is over the 25-year rule (no fee, no bounty)
    if (o.sail) {
      if (rs) { rs.dragSails = Math.max(0, Math.floor(rs.dragSails || 0) - 1); if (typeof rs._syncToPlayer === 'function') rs._syncToPlayer(); }
      const years = sailLifeYears(d, altKm);
      pay = fatePay(d, 'sail', { lifeYears: years });
      const A = Constants.BIG_PIECES.SAIL.areaM2;
      for (const b of bodies) b.areaM2 = (dragAreaM2(b) || 0) + A;       // drag area includes the sail (the lifetime maths read it)
      if (df && typeof df.attachSail === 'function') df.attachSail(canon || d);
      const lead = `Drag sail out, let go: it ${Number.isFinite(years) ? `re-enters in about ${yearsWords(years)}` : 'would stay up'}.`;
      const over = !(Number.isFinite(years) && years <= Constants.BIG_PIECES.RULE_YEARS);
      stays = over;
      const v = pieceValues(d);
      const who = !v.holder.name || v.holder.status === 'abandoned' ? 'nobody' : v.holder.name;
      line = !over ? `${lead} ${payLine(d, pay)}`
        : (who === 'nobody' ? `${lead} Over ${Constants.BIG_PIECES.RULE_YEARS} years, so no removal fee is paid.` : `${lead} Over ${Constants.BIG_PIECES.RULE_YEARS} years, so ${who} pays nothing.`);
    } else {
      const years = lifetimeYears(altKm, d.mass, dragAreaM2(d));
      pay = fatePay(d, 'push', { lifeYears: years });
      line = `Let go at ${Number.isFinite(altKm) ? Math.round(altKm) : '?'} km: it ${Number.isFinite(years) ? `re-enters in about ${yearsWords(years)}` : 'stays up'}. ${payLine(d, pay)}`;
    }
    return this.disposeBigPiece(id, { fate, totalCr: pay.totalCr, line, bounty: !stays });
  }

  /**
   * @private The fate list picked "drag sail" for a held big piece (`BIG_PIECE_FATE`, from `_wireBigPieceFates`). Acts only when
   * the ledger says the fate IS sail and the piece is still held. One sail is used (its mass leaves her with the piece), the
   * piece lets go where she is, drawn with the sail, and pays the removal fee only when its life with the sail is within 25
   * years. With no sail aboard: one line, the piece stays pending.
   * @param {{debrisId: (number|string), fate: string}} e
   * @returns {boolean} the sail was fitted and the piece let go
   */
  _fateSail(e) {
    const id = e && e.debrisId;
    if (id == null || bigPieces.fateOf(id) !== 'sail') return false;
    const d0 = bigPieces.get(id);
    const rs = this._refs && this._refs.resourceSystem;
    if (!d0) return false;
    if (this._trip && this._trip.isBurning()) {                            // no hands on the piece while the thruster fires
      eventBus.emit(Events.COMMS_MESSAGE, { source: 'HOUSTON', channel: 'CMD', text: 'Fit the sail after the burn.', priority: 'info', _keep: true });
      return false;
    }
    if (!rs || !(rs.dragSails > 0)) {
      eventBus.emit(Events.COMMS_MESSAGE, { source: 'HOUSTON', channel: 'CMD', text: `No drag sail aboard for the ${pieceName(d0)}.`, priority: 'info', _keep: true });
      return false;
    }
    return this._letGoBig(id, 'sail', { sail: true });
  }

  /**
   * @private §33 row 7 "Stuck: call it to you for 1,000 credits": the call row was picked (it must be on the list and
   * selectable: not berthed, the satellite cannot be flown to, the wallet covers the call). The credits go at once; she holds
   * where she is while the satellite comes (TransferTrip phase `call`, RESUPPLY_BERTH {coming}); on arrival the days go on the
   * ship's clock and she is berthed here (`_arriveAtSatellite`), the list again with the SAME start kept. A call that cannot
   * begin gives the credits back and puts the list back.
   * @param {object} choice the open choice (put back on a refusal) @param {() => void} start the mission transition kept for the pick
   * @returns {boolean} true = the satellite is on its way
   */
  _callSatellite(choice, start) {
    const trip = this._trip;
    const reg = this._refs && this._refs.fieldRegistry;
    if (!reg || !this._satelliteIsTheStop() || (typeof reg.isBerthed === 'function' && reg.isBerthed())) return false;
    const row = buildWhereNextRows(reg, this.whereNextRowsOpts()).rows.find((r) => r.id === CALL_ID);
    if (!row || !row.selectable) return false;
    const sat = reg.satelliteById(row.satId);
    const price = Constants.RESUPPLY.CALL_CREDITS;
    if (!sat || !scoringSystem.spendCredits(price)) return false;
    this._syncTripDeps();
    trip.leaveChoice();
    const began = trip.beginCall(() => {
      const leg = trip.lastLeg;
      trip.lastLeg = null;
      if (leg) gameState.shipDays += leg.days;
      if (leg) this._advanceStationGap(leg);                    // route-1101 lane S2 (she held at her height)
      this._arriveAtSatellite(reg.berthedSatellite() || sat, start);
    }, { sat, days: row.days });
    if (began) return true;
    scoringSystem.addCredits(price);
    trip.choose(choice, { again: true });
    return false;
  }

  // ---- route-1101 lane S2: the station node gap, the wait, the ISS boss's "lined up" (DECISIONS §62 row 2) ----

  /** main.js wires the ISS boss here: the wait row shows only while it is still to come (not armed, running or done). */
  setIssBoss(boss) { this._issBoss = boss || null; }

  /** @private Her tilt now (deg), or null without a ship. */
  _herIncDeg() {
    const o = this._refs && this._refs.player && this._refs.player.orbit;
    return o && Number.isFinite(o.inclination) ? o.inclination * 180 / Math.PI : null;
  }

  /**
   * The station's node minus hers (deg, (-180, 180]): the saved, moving gap (`gameState.stationNodeGapDeg`); before a game has set
   * it, from the start city's table (js/systems/NodeDrift.js). Null without either.
   * @returns {number|null}
   */
  stationGapDeg() {
    if (Number.isFinite(gameState.stationNodeGapDeg)) return gameState.stationNodeGapDeg;
    const o = this._refs && this._refs.player && this._refs.player.orbit;
    return o && Number.isFinite(o.raan) ? initialGapDeg(gameState.startLang) : null;
  }

  /**
   * @private A trip that crossed a storm day says so on landing, with what the storm cost against quiet days (plan sky-1116: extra gas in grams and
   * extra sinking in km, both from `tripProfile`'s `storm`, which `TransferTrip._end` hands on in `leg.storm`). A leg with no storm says nothing.
   * Called from `_advanceStationGap`, which every flown, called and waited leg already passes through.
   */
  _reportStormLeg(leg) {
    const st = leg && leg.storm;
    if (!st || !Array.isArray(st.days) || st.days.length === 0) return;
    const worst = st.days.reduce((m, d) => Math.max(m, d.kp), 0);
    const n = st.days.length;
    const gasG = Math.round(Math.abs(st.gasExtraKg) * 1000);
    const km = Math.abs(st.sinkExtraKm).toFixed(1);
    const more = st.gasExtraKg >= 0;
    const text = `A storm crossed the trip (${n === 1 ? 'one day' : `${n} days`}, up to Kp ${worst}): the thicker air cost ${gasG} g ${more ? 'more' : 'less'} gas and ${km} km ${st.sinkExtraKm >= 0 ? 'more' : 'less'} sinking than quiet days.`;
    eventBus.emit(Events.COMMS_MESSAGE, { source: 'HOUSTON', channel: 'CMD', text, priority: 'info', _keep: true, _result: true });
  }

  /** @private A leg's days have gone on the ship's clock: the gap moves by the station's rate minus hers over them (NodeDrift.gapChangeOverLeg).
   *  Any leg of more than 0 days takes her out of the station object's plane again (`stationJoined`, route-1107-d2). A leg that took her back to the
   *  satellites' plane (`leg.satOffsetDeg`, from `TransferTrip._end`: the node she gave up at a finish) puts that node back on the gap
   *  (plan route-1109 lane D, Locked 4: gap = station node minus hers, and hers has moved back by the offset). */
  _advanceStationGap(leg) {
    this._reportStormLeg(leg);
    if (leg && leg.days > 0) gameState.stationJoined = false;
    const g = this.stationGapDeg();
    const inc = this._herIncDeg();
    if (!leg || !Number.isFinite(g) || !Number.isFinite(inc)) return;
    const back = Number.isFinite(leg.satOffsetDeg) ? leg.satOffsetDeg : 0;
    gameState.stationNodeGapDeg = wrapDeg(g + gapChangeOverLeg(leg, inc) + back);
  }

  /** The real object her start protects (`Constants.CITY_STATIONS` entry, `NodeDrift.cityStation`), or null at New York (the ISS). main.js wires the boss here. */
  stationObject() { return cityStation(this._herIncDeg()); }

  /** @private The station object's short name for her start ("Hubble"), or null for New York (the ISS: lines say "the station"; route-1107-d2). */
  _stationName() {
    const c = this.stationObject();
    return c ? c.short : null;
  }

  /**
   * The station object's plane in her scene (route-1106 lane S4, D2; route-1107-d2: every start): `{inclination, raan}` in radians, the
   * object's tilt (the ISS's 51.6 deg, or the start city's real object) and her node plus the gap. Null for a tilt that is no start's
   * or without a gap or a ship.
   * @returns {{inclination: number, raan: number}|null}
   */
  stationPlane() {
    const inc = this._herIncDeg();
    const gap = this.stationGapDeg();
    const o = this._refs && this._refs.player && this._refs.player.orbit;
    if (!stationInOwnPlane(inc) || !Number.isFinite(gap) || !o || !Number.isFinite(o.raan)) return null;
    return { inclination: stationOrbit(inc).incDeg * Math.PI / 180, raan: o.raan + gap * Math.PI / 180 };
  }

  /**
   * The finish burn to the station object's plane (route-1106 lane S4, D4; route-1107-d2: every start, priced at the object's height with
   * the tilt difference counted): she is lined up and a station action is due (the boss is about to arm, or a part is to be handed over).
   * Prices `RouteCost.finishBurn` on the registry's `burnInputs`; refuses (false, nothing billed, one line naming the gas) when the gas is
   * short or the engine worn out, and (DECISIONS §67 row 6, `RouteCost.finishReserve`) when after the burn she would not have the gas left to
   * reach the nearest resupply satellite (one line, same throttle: it waits and is asked again at the next mission start or arrival; no test
   * for a registry without `satellites()` / `planTo` or a height that is no number); else bills the gas, adds the days, closes the gap, sets `stationJoined` and says one line. While joined
   * (no leg of days since the last finish) it bills nothing. True without billing when the field map is off or the plane angle is under
   * 1e-4 deg.
   * @returns {boolean} true = the finish is flown (or nothing was owed)
   */
  finishStationBurn() {
    const reg = this._refs && this._refs.fieldRegistry;
    if (!reg || typeof reg.isOn !== 'function' || !reg.isOn()) return true;
    const gap = this.stationGapDeg();
    if (!this.stationPlane() || !Number.isFinite(gap)) return true;
    if (gameState.stationJoined) return true;                                       // she is in the object's plane: nothing more to fly
    const inp = typeof reg.burnInputs === 'function' ? reg.burnInputs() : null;
    const player = this._refs.player;
    if (!inp || !player || typeof player.billBurnGas !== 'function') return true;
    // plan route-1109 lane D, Locked 2: the plane leg starts from the tilt she is in NOW (the registry's; the start tilt until a first finish), while the
    // start tilt stays the city key: a second finish pays only its node gap
    const fromInc = typeof reg.planeTiltDeg === 'function' && Number.isFinite(reg.planeTiltDeg()) ? reg.planeTiltDeg() : this._herIncDeg();
    const satGap = typeof reg.satNodeGapDeg === 'function' ? reg.satNodeGapDeg() : 0;
    const fb = finishBurn({ gapDeg: gap, herIncDeg: this._herIncDeg(), fromIncDeg: fromInc, massKg: inp.massKg, thrustN: inp.thrustN, ispS: inp.ispS, gasAboardKg: inp.gasAboardKg });
    if (fb.dvMps === 0 && fb.gasKg === 0 && fb.days === 0) {                        // no plane angle to close (a gap of 0 at New York's tilt; float residue of a wait)
      if (Math.abs(gap) < 1e-4) gameState.stationNodeGapDeg = 0;
      if (typeof reg.setPlane === 'function') reg.setPlane(planeAfterFinish({ herIncDeg: this._herIncDeg(), satNodeGapDeg: satGap, gapDeg: Math.abs(gap) < 1e-4 ? gap : 0 }));
      gameState.stationJoined = true;
      return true;
    }
    const nm = this._stationName();
    const plane = nm ? `${nm}'s plane` : `the station's plane`;
    const say = (text, priority) => eventBus.emit(Events.COMMS_MESSAGE, { source: 'HOUSTON', channel: 'CMD', text, priority, _keep: true });
    if (!fb.feasible || inp.wornOut) {
      // the boss and the hand-over both ask on an arrival and again at the mission start: one line per ship day and gap
      const last = this._finishRefused;
      if (!last || last.shipDays !== gameState.shipDays || last.gapDeg !== gap) {
        this._finishRefused = { shipDays: gameState.shipDays, gapDeg: gap };
        say(inp.wornOut ? `The finish burn to ${plane} needs ${kgText(fb.gasKg)} kg of gas and a working engine.` : `The finish burn to ${plane} needs ${kgText(fb.gasKg)} kg of gas.`, 'warn');
      }
      return false;
    }
    // DECISIONS §67 row 6: the finish only begins if, after the burn, she still has the gas to reach the nearest resupply satellite. No test for
    // a registry without `satellites()` / `planTo` or a height that is no number (a null plan must never refuse the finish for ever).
    const herKm = typeof reg.altitudeKm === 'function' ? reg.altitudeKm() : NaN;
    // plan route-1109 lane D, Locked 5: the reserve prices the trip on to the satellite from the plane AFTER the finish (the object's tilt, the node taken), so
    // the tilt back to the satellites' plane is in it
    const after = planeAfterFinish({ herIncDeg: this._herIncDeg(), satNodeGapDeg: satGap, gapDeg: gap });
    const rsv = finishReserve(reg, { fromKm: herKm, lessKg: fb.gasKg, gasLeftKg: inp.gasAboardKg - fb.gasKg, plane: after });
    if (rsv && !rsv.holds) {
      const last = this._finishRefused;
      if (!last || last.shipDays !== gameState.shipDays || last.gapDeg !== gap) {
        this._finishRefused = { shipDays: gameState.shipDays, gapDeg: gap };
        // two decimals: the refusal can be a few hundredths short, and a rounded 0.6 + 0.3 against 0.9 aboard would not read as short
        const onTo = rsv.tripKg === null ? `the thruster could not then fly on to the ${Math.round(rsv.sat.altKm)} km resupply satellite` : `the trip on to the ${Math.round(rsv.sat.altKm)} km resupply satellite ${rsv.tripKg.toFixed(2)} kg more${rsv.tiltBackDeg > 0 ? ` (${tiltBackNote(rsv.tiltBackDeg)})` : ''}`;
        // the shortfall rounded UP to 0.01 kg, so a few thousandths short still reads as short (none when the trip cannot be flown at all)
        const shortTxt = rsv.tripKg === null ? '' : `, ${Math.max(0.01, Math.ceil((fb.gasKg + rsv.tripKg - inp.gasAboardKg) * 100 - 1e-9) / 100).toFixed(2)} kg short`;
        say(`The finish burn to ${plane} waits: it takes ${fb.gasKg.toFixed(2)} kg of gas, and ${onTo}; ${inp.gasAboardKg.toFixed(2)} kg aboard${shortTxt}.`, 'warn');
      }
      return false;
    }
    player.billBurnGas(fb.dvMps);
    gameState.shipDays += fb.days;
    this._refs?.debrisField?.ageLivePieces?.();      // DECISIONS §70 row 2: the days away slow the pieces still here
    if (typeof reg.setPlane === 'function') reg.setPlane(after);                    // she is in the object's plane now (route-1109 lane D): the satellites' is the tilt back
    gameState.stationNodeGapDeg = 0;
    gameState.stationJoined = true;
    say(`Finish burn to ${plane}: ${Math.round(fb.dvMps)} m/s, ${kgText(fb.gasKg)} kg gas, ${daysText(fb.days)}.`, 'info');
    return true;
  }

  /**
   * The ISS boss's dependency (main.js): she is at the station field (`NodeDrift.stationFieldId`; not berthed, not at the free place)
   * with the gap within `ISS_BOSS.LINED_UP_DEG`. With the field map off there are no fields and no wait: true (the old game, the boss
   * arms at its mission as before).
   * @returns {boolean}
   */
  stationLinedUp() {
    const reg = this._refs && this._refs.fieldRegistry;
    if (!reg || typeof reg.isOn !== 'function' || !reg.isOn()) return true;
    if ((typeof reg.isBerthed === 'function' && reg.isBerthed()) || (typeof reg.isFree === 'function' && reg.isFree())) return false;
    const id = stationFieldId(reg, this._herIncDeg());
    return !!id && reg.currentId() === id && isLinedUp(this.stationGapDeg());
  }

  /** @private The "where next" rows' `station` option: the boss still to come (mission 5 on, a boss wired and not armed, running or done), the gap, her tilt,
   *  the station object's short name (null at New York) and whether she is joined to its plane (no finish to show). */
  _stationRowsOpts() {
    const cfg = Constants.ISS_BOSS;
    const boss = this._issBoss;
    const pending = !!(cfg && boss && scoringSystem.getMissionNumber() >= cfg.MISSION
      && !(boss.isArmed() || boss.isActive() || boss.hasCompleted()));
    return { pending, gapDeg: this.stationGapDeg(), incDeg: this._herIncDeg(), partCr: this._partAboard() ? partPayCr() : 0, name: this._stationName(), joined: gameState.stationJoined === true };
  }

  /** @private The part she carries for the station's part job (`{kg}`), or null: the station's row says what it pays while one is aboard. */
  _partAboard() {
    const post = this._partJob;
    return post && !post.done && !post.missed && post.aboard ? post.aboard : null;
  }

  /**
   * @private The wait row was picked (it must be on the list and selectable). She waits where she is (TransferTrip phase `hold`, no gas);
   * on its end the days go on the ship's clock, the gap moves, the game saves, and the list opens again with the SAME start kept (the
   * station field's trip now lines her up). A wait that cannot begin puts the list back.
   * @param {object} choice the open choice @param {() => void} start the mission transition kept for the pick
   * @returns {boolean} true = the wait began
   */
  _pickWait(choice, start) {
    const trip = this._trip;
    const reg = this._refs && this._refs.fieldRegistry;
    if (!reg || !this.missionStartOwed()) return false;
    const row = buildWhereNextRows(reg, this.whereNextRowsOpts()).rows.find((r) => r.id === WAIT_ID);
    if (!row || !row.selectable) return false;
    this._syncTripDeps();
    trip.leaveChoice();
    const began = trip.beginWait(() => {
      const leg = trip.lastLeg;
      trip.lastLeg = null;
      if (leg) { gameState.shipDays += leg.days; this._advanceStationGap(leg); this._refs?.debrisField?.ageLivePieces?.(); }
      this._stationHandOver();                                // route-1101 J5: a wait that lines her up at the station field with a part aboard
      const f = reg.fieldById(row.stationFieldId);
      const atStation = !!f && reg.currentId() === f.id;      // she waited at the station field itself: nothing to fly
      if (f) { const who = this._stationName(); const own = who ? `${who}'s` : `The station's`; eventBus.emit(Events.COMMS_MESSAGE, { source: 'HOUSTON', channel: 'CMD', text: atStation ? `${own} orbit is lined up.` : `${own} orbit lines up from here. Fly to the ${Math.round(f.altKm)} km field.`, priority: 'info', _keep: true }); }
      this.saveGame();
      this._openWhereNext(start, { said: !!f });
    }, { days: row.days, altKm: row.altKm, name: this._stationName() });
    if (began) { this._extraDeparted(); return true; }
    trip.choose(choice, { again: true });
    return false;
  }

  /**
   * @private The mission boundary credit saves while the trip to the next field is still to be flown (a mid-flight save is
   * skipped), so a reload finds her at the field she left with the next mission's catch count. The save says so (`FieldRegistry`
   * keeps the last mission that started); once her field is laid out after the load, the boundary is taken again: the trip begins
   * from here, with the gas she had before it. With floor 4 there to ask on, `_beginTripThen` opens the "where next" list.
   * @param {number} dt real seconds (0 while the world is held)
   */
  _resumeOwedTrip(dt) {
    const reg = this._refs && this._refs.fieldRegistry;
    if (!reg || typeof reg.takeResumeTrip !== 'function' || !(dt > 0) || this._trip.isActive() || !gameState.isGameplay()) return;
    if (!reg.takeResumeTrip()) return;
    // the one mission check that follows no clearDebris(): the start a load found owed (test-ScoringSystem pins it)
    this._beginTripThen(() => { scoringSystem.checkMissionTransition(); });
  }

  /** @private trip-melt-2 D12a: the boundary a mid-trip credit reached runs after the trip's mission start. */
  _runDeferredBoundary() {
    const n = this._deferredBoundary;
    this._deferredBoundary = null;
    if (n == null || !gameState.isGameplay()) return;
    this._onMissionBoundary(n);
  }

  /** @private Hand the trip its collaborators (cheap; also run from init; tests set _refs directly). */
  _syncTripDeps() {
    const r = this._refs || {};
    const am = r.armManager;
    this._trip.setDeps({
      player: r.player,
      armManager: r.armManager,
      autopilot: r.autopilotSystem,
      noseWaiting: () => this._noseCanLeash(),
      carryBusy: () => !!(am && typeof am.isCarrying === 'function' && am.isCarrying()),
      rackCanCarry: () => !!(am && typeof am.rackCanCarry === 'function' && am.rackCanCarry()),
      // the trip's face of the field registry (the piece store is DebrisField's; the selection is cleared: a stored piece may be the target)
      fields: r.fieldRegistry ? {
        planTo: (f, o) => r.fieldRegistry.planTo(f, o),
        depart: () => { r.fieldRegistry.depart(); targetSelector.setTarget(null, { silent: true }); },
        arrive: (id, o) => r.fieldRegistry.arrive(id, o),
        satNodeGapDeg: () => (typeof r.fieldRegistry.satNodeGapDeg === 'function' ? r.fieldRegistry.satNodeGapDeg() : 0),      // route-1109 lane D: the node she gave up at a finish, read by `TransferTrip._end` before the arrival at a satellite clears it
      } : null,
    });
    this._trip.setBurnWork(this._burnWorkFace());   // the tip furnaces' melt rides the burn on the ship's clock
  }

  /** The transfer trip (tests and main.js read its state). */
  get trip() { return this._trip; }

  /** True while a trip burns: the world clock targets Constants.TRIP.TIME_RATE (main.js). */
  isTripRunning() { return this._trip.isBurning(); }

  /** The boundary waits for a pick on the "where next" list (the FMA strip's line). */
  isWhereNextPending() { return this._trip.isChoosing(); }

  /**
   * Can she restock right now? True while the "where next" list is open (the satellite can be picked) and while the stop /
   * berth is open (buying open); false mid-mission. The one answer `resupplyWords.resupplyIsOpenNow` reads (main.js wires it).
   * @returns {boolean}
   */
  isResupplyOpenNow() {
    return this._atResupplyStop === true || (!!this._trip && this._trip.isChoosing());
  }

  /**
   * Is she on her way to the resupply satellite right now (her own trip, or the called satellite coming to her)? Not "open"
   * yet (nothing can be bought until she is berthed), but the out-of-nets line says "when you arrive", not "after this
   * mission". `resupplyWords.resupplyIsOnTheWay` reads it (main.js wires it).
   * @returns {boolean}
   */
  isResupplyOnTheWay() {
    const t = this._trip;
    if (!t || !t.isActive() || t.isChoosing() || this._atResupplyStop === true) return false;
    return t.isCalling() || isSatelliteTarget(t.field);
  }

  /**
   * Is a catch at the nose collar waiting to move to a radiator tip that the hand-off can still take? A hand-off under way
   * counts. Read-only mirror of `CaptureNetSystem._tryLeash`'s preconditions (fits a tip, a tip is free and in reach, enough
   * gas); a catch failing one is not waited for. Rack catches are not asked here.
   * @returns {boolean}
   * @private
   */
  _noseCanLeash() {
    const player = this._refs && this._refs.player;
    const drv = player && player.leashDriver;
    const tc = player && player.tipCargo;
    const nets = captureNetSystem && captureNetSystem.activeNets;
    if (!drv || !tc || !Array.isArray(nets)) return false;
    const COLLARED = Constants.CAPTURE_NET.STATES.COLLARED;
    const cook = Constants.isFeatureEnabled('FURNACE_COOK');
    for (const net of nets) {
      if (!net || !net._isMother) continue;
      // a hand-off with the catch still on its way to a tip: wait for it to land (a driver only putting the radiators back is not a reason to burn on)
      if (net._leash || net._leashNoseReel) return true;
      if (net.state !== COLLARED || net._leashFailed) continue;
      const d = net.targetDebris;
      if (!d) continue;
      if (!tc.fits(DebrisField.trueReachM(d, 2))) continue;
      const tip = tc.pickTip(d.material);               // Furnace 2: only a tip whose tool can melt the catch
      if (tip == null) continue;
      if (!(drv.canReach(d, tip) || drv.canReachAtNose(net, d, tip))) continue;
      // a hand-off the driver refuses now (daughter on her tether, radiators busy, a turn under way) is not waited for:
      // `_tryLeash` would decline it too, and the trip would burn to its 120 s cap for nothing
      if (typeof drv.refusal === 'function' && drv.refusal(net)) continue;
      if (!cook && typeof drv.gasShort === 'function' && drv.gasShort(net, d, tip, { noseReel: !drv.canReach(d, tip) })) continue;
      return true;
    }
    return false;
  }

  /**
   * The bodies a credit pays. A solo catch (or no body at all) is `[debris]`; a scoop bag is its members' own bodies
   * (`bagMembers[i].piece`), so every member is scored and salvaged as if caught alone, while the caller still counts ONE
   * catch (`gameState.clearDebris()` once). A member already paid is left out.
   * @param {object|null} debris the held body the credit came for
   * @returns {Array<object|null>}
   * @private
   */
  _creditBodies(debris) {
    if (debris && debris.isBag === true && Array.isArray(debris.bagMembers)) {
      return debris.bagMembers.map((m) => m.piece).filter((p) => p && !p._credited);
    }
    return [debris];
  }

  /**
   * Release the held mission start if `debrisId` is the catch it waits on; any other id (a piece cut off it, another net) is ignored.
   * @param {number|string|undefined} debrisId
   * @private
   */
  _releaseMissionStartFor(debrisId) {
    const p = this._pendingMissionStart;
    if (!p || debrisId == null || debrisId !== p.debrisId) return;
    this._releaseMissionStart();
  }

  /** @private Fire the held mission start now (clears the hold first). */
  _releaseMissionStart() {
    const p = this._pendingMissionStart;
    if (!p) return;
    this._pendingMissionStart = null;
    p.start();
  }

  /**
   * @private The hold is inside the bus and counts in her inertia (CoMCalculator, plan hold-mass-1106), but no event says that
   * the hold's weight changed (a sale, a melt's metal, a kept part, a burned cargo fuel): when `holdMassKg` differs from the
   * last frame's, her cached attitude inertia is dropped so the next read recomputes it. The first frame records the hold and also
   * drops the cache (a hold restored by a load was never seen by a cached read).
   */
  _syncHoldInertia() {
    const kg = this.holdMassKg();
    const first = this._holdKgSeen === undefined;
    if (!first && kg === this._holdKgSeen) return;
    this._holdKgSeen = kg;
    const p = this._refs && this._refs.player;
    if (p && '_attitudeInertia' in p) p._attitudeInertia = null;
  }

  /**
   * Per-frame tick (main.js, right after gameState.update): counts GAME time toward the held mission start's cap. Never a
   * timer: the hold must follow a paused or held world (dt 0 counts nothing); the depot flow pins that no boundary timer exists.
   * @param {number} dt - seconds of game time this frame (0 while the world is held)
   */
  update(dt) {
    // first, before the held-mission-start early return below (it returns on almost every frame)
    this._syncHoldInertia();
    this._updateStranded(dt);
    this._resumeOwedTrip(dt);
    if (this._unplacedBig && this._unplacedBig.length) this._placeUnplacedBig();   // a restored piece no holder could take yet
    if (this._goneBags && this._goneBags.length) this._goneBagsFrame(dt);                  // a bag that drifted off is taken off the field
    if (this._melt) this._melt.graceT += dt > 0 ? dt : 0;                                   // real seconds since the burn began (the sun ovens' start-up window)
    if ((this._meltFinals && this._meltFinals.length) || this._meltSaveOwed || (this._meltUnreserve && this._meltUnreserve.length) || this._meltLiftOn) this._meltFrame();   // a melted piece to let go of, a save owed, a tip waiting for its oven to fold, the holders still lifted for the ovens
    // the burn between missions (waits for the daughters, then burns; `dt` is 0 while the world is held)
    this._trip.update(dt);
    this._demoWatchBurn();                                        // demo mode: the first burn's engine swing ends the demo (DemoEnd.js)
    this._gasJobsFrame(dt);                                       // the gas tool's job at the mother (DECISIONS §106): before the early return below, which is taken on almost every frame
    const p = this._pendingMissionStart;
    if (!p) return;
    if (!(dt > 0) || !gameState.isGameplay()) return;
    // with no furnace a catch the nose cannot place never leaves it by itself, so the hold has nothing to wait for once the
    // hand-off has been tried and declined (a hand-off still under way keeps the hold, and its cap)
    if (!Constants.isFeatureEnabled('FURNACE_COOK') && typeof captureNetSystem.getNoseFullLine === 'function' && captureNetSystem.getNoseFullLine()) { this._releaseMissionStart(); return; }
    p.elapsedS += dt;
    // while the leash hand-off carries the catch to a radiator tip the idle cap does not run (the hand-off is ~45-120 s; the
    // catch leaving the nose releases the start by itself). LEASH.MISSION_WAIT_MAX_S game seconds in total still ends the wait.
    // leashDriver is built in main.js; absent in headless tests.
    if (p.elapsedS >= Constants.LEASH.MISSION_WAIT_MAX_S) { this._releaseMissionStart(); return; }
    const busy = !!(this._refs && this._refs.player && this._refs.player.leashDriver && this._refs.player.leashDriver.busy);
    if (busy) return;
    p.idleS = (p.idleS || 0) + dt;
    const cap = Constants.MISSIONS.START_AFTER_CATCH_MAX_S;
    if (p.idleS >= cap) this._releaseMissionStart();
  }

  /**
   * Menu CONTINUE of a game-over save runs the game-over screen's CONTINUE listeners (the GFM one above, KesslerSystem's
   * self-reset). A method, not an inline emit, so the GAMEOVER_CONTINUE listener stays the first place the event name appears
   * in this file (test-OpeningDance and test-SunStaging slice that listener's body by source text).
   * @private
   */
  _continueAfterGameOver() {
    eventBus.emit(Events.GAMEOVER_CONTINUE);
  }

  // STRANDED: out of gas and unable to pay for more ends the run

  /**
   * The two "empty" levels the thrust paths use, in the tanks' own units.
   *  - `ion`: engine pool units one second of full ion thrust costs. Mirrors `ionGasUnits` (PlayerSatellite.js):
   *    ṁ = c·m·Δv/(Isp·g0), pool = ṁ/kgFull·100, Δv = Constants.AUTOPILOT.MAX_ACCEL (× the tank gas's thrustScale) for 1 s,
   *    m = total ship mass (armManager.getMassBudget), c = Efficient Ion Drive gain × THRUST-bus split (`consumptionMultiplier`).
   *  - `cold`: cold-gas units one second of full RCS attitude command costs: `_coldGasRate` × RCS_ATTITUDE_N2_FACTOR.
   * A float residue (1e-6) is below both, so it counts as empty.
   * @returns {{ion: number, cold: number}}
   * @private
   */
  _strandedThresholds() {
    return { ion: this._strandedIonThreshold(), cold: this._strandedColdThreshold() };
  }

  /** Cold-gas half of `_strandedThresholds` (no mass lookup). @private */
  _strandedColdThreshold() {
    const { player } = this._refs;
    const rate = player && Number.isFinite(player._coldGasRate) ? player._coldGasRate : 0.5;
    return rate * ((Constants.ATTITUDE && Constants.ATTITUDE.RCS_ATTITUDE_N2_FACTOR) ?? 1.0);
  }

  /** Engine-pool half of `_strandedThresholds` (does the `getMassBudget` lookup). @private */
  _strandedIonThreshold() {
    const { player, armManager, resourceSystem } = this._refs;
    const fuels = Constants.FUELS || {};
    const tank = fuels[resourceSystem.tankGasId] || fuels[Constants.DEFAULT_FUEL];
    let massKg = 0;
    try {
      const b = armManager && typeof armManager.getMassBudget === 'function' ? armManager.getMassBudget() : null;
      massKg = b && b.shipMassKg > 0 ? b.shipMassKg : 0;
    } catch (_) { massKg = 0; }
    if (!(massKg > 0)) massKg = Constants.OCTOPUS_V5.CORE_DRY_MASS;
    const base = player && player._baseIonXenonRate;
    const gain = base > 0 && Number.isFinite(player._ionThrustXenonRate) ? player._ionThrustXenonRate / base : 1;
    const tm = powerDistribution.thrustMultiplier;
    const c = gain * (tm > 0 ? 1 / tm : 1);
    const dv = Constants.AUTOPILOT.MAX_ACCEL * (tank.thrustScale > 0 ? tank.thrustScale : 1);   // m/s in 1 s
    const kg = c * massKg * dv / (tank.isp * Constants.G0);
    return tank.kgFull > 0 ? kg / tank.kgFull * 100 : 0;
  }

  /**
   * Credits the CARGO pane would pay right now for everything in the hold: SELL ALL (ShopScreen._sellAllCargo ->
   * computeSaleValue: SELL_PRICE_MODIFIER, plus the bulk bonus on the total), plus the elevator's per-kg bonus on
   * refined metal while the contract is still open. Needs neither depot nor thrust. 0 with no cargo system.
   * @returns {number}
   * @private
   */
  _strandedCargoCredits() {
    const { cargoSystem } = this._refs;
    if (!cargoSystem || typeof cargoSystem.getManifest !== 'function') return 0;
    let totalValue = 0, totalMass = 0, bonus = 0;
    const perKg = (Constants.ELEVATOR_CONTRACT && Constants.ELEVATOR_CONTRACT.BONUS_CREDITS_PER_KG) || 5;
    for (const item of cargoSystem.getManifest()) {
      if (!item || typeof item.metalId !== 'string') continue;
      totalValue += item.value || 0;
      totalMass += item.massKg || 0;
      if (!this._elevatorWinTriggered && item.metalId.startsWith('refined_')) bonus += Math.round((item.massKg || 0) * perKg);
    }
    return computeSaleValue(totalValue, totalMass).saleValue + bonus;
  }

  /**
   * Has this held piece been paid for? A catch pays exactly once, in the CATCH_PROCESSED handler above (`payCredit`), which
   * marks the FIELD object `debris._credited = true` (looked up by id). A holder may keep a shallow SNAPSHOT instead (a mother
   * net's `targetDebris`, the object `_stowHeldCatch` pushes onto a rack), so the field object is read first, then the piece's
   * own flag. A piece that is missing, or has no id, counts as NOT paid.
   * @param {object|null|undefined} piece - a rack entry, a tip-cargo debris, a daughter's in-hand catch, a net's target
   * @returns {boolean}
   * @private
   */
  _piecePaid(piece) {
    if (!piece || piece.id == null) return false;
    const { debrisField } = this._refs || {};
    if (debrisField && typeof debrisField.getDebrisById === 'function') {
      const field = debrisField.getDebrisById(piece.id);
      if (field && field._credited === true) return true;
    }
    return piece._credited === true;
  }

  /**
   * Is anything under way that could still pay credits or load gas without the mother thrusting?
   * Credits, salvage and gas all land in ONE place, the catch's CATCH_PROCESSED credit (see `_piecePaid`); a paid catch can
   * never pay again, however long it takes to digest, so a held catch blocks only until it is paid.
   * Predicates (each guarded: headless tests wire only some of these):
   *  - a daughter out: any arm whose state is not DOCKED / EXPENDED / ADRIFT / RELOADING / HOLDING_CATCH (ArmManager
   *    `getDeployedCount` counts ADRIFT and RELOADING too, which must not block). She winches home within seconds, so every
   *    other out state blocks. ADRIFT stays non-blocking: R drops an adrift daughter's catch unpaid (ArmUnit.recall).
   *  - a daughter holding a catch: any piece on her rack (arm.heldCatches) not yet paid; HOLDING_CATCH blocks only while a
   *    rack piece or her in-hand capturedDebris is unpaid. A rack digests in max(6 s, 2 s/kg) (up to 2000 s, slower in
   *    eclipse) but pays nothing at its end once the mate or an earlier digestion has paid.
   *  - tip cargo: a piece on a radiator tip (player.tipCargo.debrisAt(i)) not yet paid; always already paid in the game.
   *  - a mother-net catch or net in flight: any active mother net (CaptureNet.activeNets) not in {FOLDED, STOWED, MISSED,
   *    RELEASED}, i.e. BERTHED / COLLARED / TRANSFERRING and the flight states before them (ArmManager `netInFlight`).
   *    A COLLARED or TRANSFERRING net blocks only while its catch is unpaid (`net._berthProcessed` is set when the mate
   *    pays); a paid catch can sit at the collar for good (over 2000 kg, no daughter to take it, a cut plan under way).
   *  - a leash hand-off carrying a catch: player.leashDriver.isActive().
   *  - the lasso: lassoSystem.active.
   * @returns {boolean}
   * @private
   */
  _paymentUnderWay() {
    const { player, armManager, lassoSystem } = this._refs;
    const A = Constants.ARM_STATES;
    const arms = (armManager && Array.isArray(armManager.arms)) ? armManager.arms : [];
    for (const arm of arms) {
      if (!arm) continue;
      const rack = arm.heldCatches;
      if (rack && rack.length > 0) {
        for (let i = 0; i < rack.length; i++) if (!this._piecePaid(rack[i])) return true;
      }
      const st = arm.state;
      if (st === A.HOLDING_CATCH) {
        if (arm.capturedDebris && !this._piecePaid(arm.capturedDebris)) return true;
        continue;
      }
      if (st !== A.DOCKED && st !== A.EXPENDED && st !== A.ADRIFT && st !== A.RELOADING) return true;
    }
    const tc = player && player.tipCargo;
    const tipCount = (tc && typeof tc.count === 'function') ? tc.count() : 0;
    if (tipCount > 0) {
      // TipCargo has 4 slots (SLOT_COUNT, not exported); an empty slot reads null. Any bag this loop cannot read
      // (no debrisAt, a slot past the scan) counts as unpaid and blocks.
      let seen = 0;
      if (typeof tc.debrisAt === 'function') {
        for (let i = 0; i < 16 && seen < tipCount; i++) {
          const d = tc.debrisAt(i);
          if (!d) continue;
          if (!this._piecePaid(d)) return true;
          seen++;
        }
      }
      if (seen < tipCount) return true;
    }
    const S = Constants.CAPTURE_NET.STATES;
    const OVER = [S.FOLDED, S.STOWED, S.MISSED, S.RELEASED];
    const nets = Array.isArray(captureNetSystem.activeNets) ? captureNetSystem.activeNets : [];
    for (const n of nets) {
      if (!n || !n._isMother || OVER.includes(n.state)) continue;
      if ((n.state === S.COLLARED || n.state === S.TRANSFERRING) && (n._berthProcessed || this._piecePaid(n.targetDebris))) continue;
      return true;
    }
    const ld = player && player.leashDriver;
    if (ld && typeof ld.isActive === 'function' && ld.isActive()) return true;
    if (lassoSystem && lassoSystem.active) return true;
    return false;
  }

  /**
   * Is the ship stranded RIGHT NOW? All hold: gameplay; both tanks empty (below one second of thrust); the ship is not at
   * the resupply stop (nothing can be bought mid-mission), or it is and the credits plus the cargo's sale value cannot buy
   * the engine-gas resupply row (or it is not purchasable); nothing under way could still pay.
   * @returns {boolean}
   * @private
   */
  _isStranded() {
    if (!gameState.isGameplay()) return false;
    // she has paid for the call and the satellite is on its way: not stranded, waiting (else the grace would end the run mid-wait)
    if (this._trip && this._trip.isCalling()) return false;
    const { resourceSystem, shopScreen } = this._refs || {};
    if (!resourceSystem) return false;
    const fuel = typeof resourceSystem.getCurrentFuel === 'function' ? resourceSystem.getCurrentFuel() : null;
    if (fuel && fuel.fromCargo) return false;                         // a cargo-fed fuel counts as engine gas present
    if (!(resourceSystem.coldGas < this._strandedColdThreshold())) return false;   // cold gas for >= 1 s
    const row = UPGRADES.find((u) => u.id === 'gas_resupply');
    const owned = shopScreen && shopScreen.purchasedUpgrades;
    const purchasable = !!row && upgradePrereqsMet(row, owned || new Map(), (f) => Constants.isFeatureEnabled(f));
    // owner 2026-10-17: there is no store in the middle of space. Credits and cargo can pay for gas only AT the resupply
    // stop: mid-mission nothing can be bought, whatever the wallet; at the stop it holds when credits plus the cargo's sale
    // value fall short of the resupply price
    if (purchasable && this._atResupplyStop) {
      const wealth = scoringSystem.credits + this._strandedCargoCredits();
      if (wealth >= upgradeCostNow(row, resourceSystem)) return false;
    }
    // Last of the tank checks: it needs the ship-mass lookup, so a frame with gas or money never pays for it.
    if (!(resourceSystem.xenon < this._strandedIonThreshold())) return false;   // engine gas for >= 1 s of thrust
    // while the list is open with a call she can pay for, she is not stranded: the call is the way out and the choice waits for
    // her (declined, the stranded countdown runs)
    if (this._trip && this._trip.isChoosing() && this._callSelectable()) return false;
    return !this._paymentUnderWay();
  }

  /**
   * @private Both tanks below one second of thrust, nothing else considered (the wallet, the stop, payments under way): what
   * `_isStranded` starts from. Ends an offered call's spell when gas comes back.
   * @returns {boolean}
   */
  _outOfGas() {
    const { resourceSystem } = this._refs || {};
    if (!resourceSystem) return false;
    const fuel = typeof resourceSystem.getCurrentFuel === 'function' ? resourceSystem.getCurrentFuel() : null;
    if (fuel && fuel.fromCargo) return false;
    return resourceSystem.coldGas < this._strandedColdThreshold() && resourceSystem.xenon < this._strandedIonThreshold();
  }

  /**
   * @private Would the list show a call row she can pick right now, for a ship that is OUT OF GAS (every caller has established
   * that)? The satellite is the stop, she is not berthed, there is a satellite, and the wallet covers the call. Out of gas the
   * satellite row cannot be flown to (a trip needs gas for its whole profile), so the call row is there: this needs no rows
   * (a trip plan per field; this runs every frame while she looks at the list). `_callSatellite` asks the real rows.
   * @returns {boolean}
   */
  _callSelectable() {
    const reg = this._refs && this._refs.fieldRegistry;
    if (!reg || !this._satelliteIsTheStop() || (typeof reg.isBerthed === 'function' && reg.isBerthed())) return false;
    if (typeof reg.satellites !== 'function' || reg.satellites().length === 0) return false;
    return scoringSystem.credits >= Constants.RESUPPLY.CALL_CREDITS + this._gasBuyPrice();
  }

  /**
   * @private §33 row 7: out of gas away from the satellite with the call covered by her wallet, the countdown does not run:
   * ONE line says she can call it, and the list opens (mid-mission the kept start is the scorer's own check, a no-op unless a
   * mission is due). Offered once per spell: she may stay (then the countdown runs). While a trip waits or burns, the usual rules hold.
   * @returns {boolean} true = she is being offered the call (no countdown)
   */
  _strandedCallOffer() {
    const trip = this._trip;
    if (trip.isActive()) return false;           // choosing: `_isStranded` already says "not stranded" while the call is on the list
    if (this._callOffered) return false;         // she was offered it and stayed
    if (!this._callSelectable()) return false;
    this._callOffered = true;
    eventBus.emit(Events.COMMS_MESSAGE, { text: STUCK_CALL_LINE, priority: 'high', _critical: true, _keep: true });
    this._openWhereNext(() => { scoringSystem.checkMissionTransition(); }, { said: true });
    return true;
  }

  /**
   * Per-frame step: the stranded timer. A held world (dt 0) advances nothing and changes nothing. When `_isStranded` stops
   * holding, the timer resets and the spell may announce again. At STRANDED_GRACE_S emits RESOURCE_DEPLETED
   * { reason: 'stranded' } once (the listener moves to GAME_OVER) and resets.
   * @param {number} dt - seconds of game time this frame
   * @private
   */
  _updateStranded(dt) {
    if (!this._refs) return;
    if (!(dt > 0)) return;
    if (!this._isStranded()) {
      this._strandedS = 0;
      // an offered call's spell lasts while she is out of gas; a list already open at a boundary (nothing offered yet) says the
      // same line once, here, where the countdown would have started (only while it matters, so normal flight skips the tank lookup)
      if (this._callOffered || this._trip.isChoosing()) {
        if (!this._outOfGas()) this._callOffered = false;
        else if (!this._callOffered && this._trip.isChoosing() && this._callSelectable()) {
          this._callOffered = true;
          eventBus.emit(Events.COMMS_MESSAGE, { text: STUCK_CALL_LINE, priority: 'high', _critical: true, _keep: true });
        }
      }
      return;
    }
    if (this._strandedCallOffer()) { this._strandedS = 0; return; }
    const grace = Constants.STRANDED_GRACE_S;
    if (this._strandedS === 0) {
      // mid-mission the wallet is irrelevant (nothing can be bought); at the stop it is the reason
      const why = this._atResupplyStop ? 'Out of gas, and not enough credits to buy more.' : 'Out of gas.';
      eventBus.emit(Events.COMMS_MESSAGE, {
        text: `${why} The mission ends in ${grace} s unless a catch is under way.`,
        priority: 'high',
        _critical: true,                // pass the onboarding comms filter (commsSuppression)
      });
    }
    this._strandedS += dt;
    if (this._strandedS >= grace) {
      this._strandedS = 0;
      eventBus.emit(Events.RESOURCE_DEPLETED, { reason: 'stranded' });
    }
  }

  /**
   * The ONE ladder-on-gameplay depot entry. Called by the `transitionToState(SHOP)` redirect and by the boundary dwell; never
   * with the ladder off, never outside gameplay. Does the depot bookkeeping (`_applyFirstDepotFloor`, invitation close
   * 'entered'), then opens the break and emits WORKBENCH_STOP for the hub (ride down + open the REFIT drawer with the
   * first-visit chip). A stop while the break is already open (B at the workbench; the dwell after a B-key visit) is a no-op.
   * @param {boolean} boundary - true from the chapter dwell, false from B / the STORE chip / a legacy caller
   * @private
   */
  _stopAtWorkbench(boundary) {
    if (this._workbenchBreak) return;
    // First visit = the floor pays now, OR the first invitation already paid it and the framing is still owed (consumed here,
    // once). The floor is paid at the resupply stop only; a mid-mission look pays nothing.
    const floorPaid = this._atResupplyStop ? this._applyFirstDepotFloor() : false;
    const owed = this._firstVisitOwed;
    this._firstVisitOwed = false;
    const firstDepotVisit = floorPaid || owed;
    this._closeDepotInvitation('entered');
    const { missionsCompleted } = getMissionProgress(gameState.debrisCleared);
    this._workbenchBreak = true;
    eventBus.emit(Events.WORKBENCH_STOP, {
      chapter: missionsCompleted + 1,
      missionsCompleted,
      firstDepotVisit,
      boundary: !!boundary,
    });
  }

  /**
   * The ONE depot decision at a mission boundary, called by the CATCH_PROCESSED handler when a credited catch lands exactly
   * on a SHOP_CADENCE multiple while in gameplay (the legacy INTERACTION_* timers below are production-unreachable, see
   * test-shop-cadence "legacy INTERACTION paths").
   *
   *   • Ladder OFF (`?ladder=0` / LADDER.ENABLED false): the shipped path, byte-identical: the comms line + the silent
   *     2500 ms `_shopTimeoutId` → SHOP (an invitation needs the ladder's rail: 08-workbench §10).
   *   • Chapters 1..FORCED_DEPOT_CHAPTERS with `MISSIONS.FORCED_DEPOT_STOP` true (OFF since docs/DECISIONS.md §14; kept behind
   *     the flag, not deleted): the forced stop made CEREMONIAL. The comms line stays; a "MISSION N COMPLETE" card lands on the
   *     shipped teaching toast (TEACHING_MOMENT_FORCE → TeachingSystem._forceShow → TeachingOverlay; owner decision: reuse, no
   *     new DOM surface) and the SAME `_shopTimeoutId` timer, now the card's dwell (MISSIONS.COMPLETE_CARD_MS; owner decision:
   *     a fixed 2.5 s, the old timer's length), flips into the SHOP as the card finishes fading (dwell − TEACHING.FADE_OUT_MS).
   *   • Every chapter (flag false, the default) or chapter FORCED_DEPOT_CHAPTERS+1 on (flag true): NO forced stop, the depot
   *     is an INVITATION (`_openDepotInvitation`): comms "UPGRADES AVAILABLE" (owner wording 2026-09-05), ONE
   *     `DEPOT_INVITATION { open: true }` (the WHERE rail's notch 1 AND the REFIT tab glow, VisualLaw VALUE, steady), and the
   *     first-depot 600 cr floor moves to the first invitation if the depot was never entered (the SAME
   *     `_applyFirstDepotFloor`). The window is "until the next credited catch" (owner decision): the CATCH_PROCESSED handler
   *     lapses it; any SHOP entry closes it as 'entered'.
   *   • `_satelliteIsTheStop()` (flag on, floor 4 there): none of the above. The boundary opens NO stop and no invitation
   *     (buying moved to the resupply satellite, reached from the "where next" list); only the MISSION_COMPLETE headline stays.
   *
   * @param {number} debrisCount - gameState.debrisCleared at the boundary (a positive multiple of SHOP_CADENCE)
   * @private
   */
  _onMissionBoundary(debrisCount) {
    const M = Constants.MISSIONS;
    const ladderOn = !!(Constants.LADDER && Constants.LADDER.ENABLED);
    const { missionsCompleted } = getMissionProgress(debrisCount);
    // DECISIONS §33 row 7: with the resupply satellite as the stop (flag on, floor 4 there to ask on) a completed mission opens
    // NO stop and no depot invitation: all buying moved to the satellite, reached by the "where next" list the 5th catch opens
    if (this._satelliteIsTheStop()) {
      eventBus.emit(Events.MISSION_COMPLETE, { mission: missionsCompleted, debrisCleared: debrisCount });
      return;
    }
    // a completed mission opens the resupply stop on EVERY path below; it stays open until the next credited catch
    this._setResupplyStop(true);
    if (ladderOn && (!M.FORCED_DEPOT_STOP || missionsCompleted > M.FORCED_DEPOT_CHAPTERS)) {
      this._openDepotInvitation(debrisCount, missionsCompleted);
      return;
    }
    // The forced stop (every chapter with the ladder off; chapters 1..N with it on); the comms line is the shipped text
    eventBus.emit(Events.COMMS_MESSAGE, {
      text: `${debrisCount} debris cleared. Return to depot for resupply`,
      priority: 'high',
    });
    let dwellMs = 2500;   // the shipped silent cut (ladder off)
    if (ladderOn) {
      // the card ceremony: the dwell becomes the card's
      dwellMs = M.COMPLETE_CARD_MS;
      const fadeMs = (Constants.TEACHING && Constants.TEACHING.FADE_OUT_MS) || 500;
      eventBus.emit(Events.TEACHING_MOMENT_FORCE, {
        id: `mission_complete_${missionsCompleted}`,
        title: `${missionName(missionsCompleted, 'upper')} COMPLETE`,
        body: `${debrisCount} debris cleared. Opening the depot for resupply.`,
        duration: Math.max(0, dwellMs - fadeMs),
        icon: '\u25C6',
      });
    }
    this._shopTimeoutId = timerManager.setTimeout(() => {
      if (gameState.isGameplay()) {
        // ladder on: the dwell lands on the WORKBENCH (ride down + REFIT drawer), the boundary flagged so the hub can tell
        // the ceremony from a B-key visit; ladder off: the shipped SHOP flip, byte-identical
        if (this._ladderOn()) this._stopAtWorkbench(true);
        else this.transitionToState(GameStates.SHOP);
      }
      this._shopTimeoutId = null;
    }, dwellMs, { owner: this });
  }

  /**
   * Open the depot invitation: after every mission with the ladder on (docs/DECISIONS.md §14; chapter
   * FORCED_DEPOT_CHAPTERS+1 on only when MISSIONS.FORCED_DEPOT_STOP is true). Re-opening one already open is harmless
   * (the notch glow is idempotent).
   * @param {number} debrisCount
   * @param {number} missionsCompleted - the chapter just completed
   * @private
   */
  _openDepotInvitation(debrisCount, missionsCompleted) {
    // the first-depot floor moves to the first INVITATION when the depot was never entered (a visited profile pays nothing)
    const firstInvitation = this._applyFirstDepotFloor();
    if (firstInvitation) this._firstVisitOwed = true;   // the framing waits for the visit
    this._depotInvitation = { chapter: missionsCompleted + 1, debrisCleared: debrisCount };
    // a headline that fades by itself and one success cue (HUD / AudioSystem listen); not a stop: no card, no hold (DECISIONS §14)
    eventBus.emit(Events.MISSION_COMPLETE, { mission: missionsCompleted, debrisCleared: debrisCount });
    eventBus.emit(Events.COMMS_MESSAGE, {
      text: `UPGRADES AVAILABLE \u2014 ${debrisCount} debris cleared. Come down when ready, or fly on. The stop closes at your next catch.`,
      priority: 'high',
      _keep: true,   // the next step: never folded into "x N queued"
    });
    eventBus.emit(Events.DEPOT_INVITATION, {
      open: true, chapter: missionsCompleted + 1, debrisCleared: debrisCount, firstInvitation,
    });
  }

  /**
   * Close the open depot invitation, if any: ONE `DEPOT_INVITATION { open: false, reason }`. Idempotent: nothing open,
   * nothing emitted (every caller is a "maybe": SHOP entry, the next catch, terminal states, resetGame).
   * @param {'entered'|'lapsed'|'reset'} reason
   * @private
   */
  _closeDepotInvitation(reason) {
    if (!this._depotInvitation) return;
    const was = this._depotInvitation;
    this._depotInvitation = null;
    eventBus.emit(Events.DEPOT_INVITATION, { open: false, reason, chapter: was.chapter });
  }

  /**
   * Per-catch progress line (missions 1–3 only): after each credited clear that is NOT a mission boundary, one short HOUSTON
   * line, "Mission N: k/5 cleared. Clear m more for depot resupply."
   * owner report: a cluster "drifts away / vanishes" with nothing saying how much is left.
   *
   *   • Guided chapters only: `isGuidedChapterNumber(missionNum)`, the profile's `guidedCluster` flag, missions 1–3
   *     (FORCED_DEPOT_CHAPTERS). From mission 4 on the chapter count is ambient: no line (the depot is an invitation after
   *     every mission, DECISIONS §14; the line still says how far off the next one is). The mission number comes from the
   *     pure `getMissionProgress(gameState.debrisCleared)`, which IS correct on a bare Continue (no MISSION_START fires on
   *     restore; DebrisField's profile-based isGuidedChapter() would read M1 there).
   *   • The boundary catch is skipped (debrisUntilShop === perMission ⇔ the count just landed on a multiple):
   *     `_onMissionBoundary` already shows the invitation there. Callers: the CATCH_PROCESSED non-boundary branch (the guard
   *     is belt-and-braces) (the only credited-clear path).
   *   • Suppression: `_postOnboarding` passes from tier 1 on; at tier 0, while the Director's first beats run, it is muted BY
   *     DESIGN: `first_catch` / `second_catch` narrate those catches.
   * @private
   */
  _postMissionProgressLine() {
    const { perMission, missionNum, debrisUntilShop } = getMissionProgress(gameState.debrisCleared);
    if (debrisUntilShop >= perMission) return;           // a boundary — the ceremony owns it
    if (!isGuidedChapterNumber(missionNum)) return;      // missions 4+ — no line
    const cleared = perMission - debrisUntilShop;
    eventBus.emit(Events.COMMS_MESSAGE, {
      source: 'HOUSTON', channel: 'HOUSTON', priority: 'info',
      text: `${missionName(missionNum)}: ${cleared}/${perMission} cleared. Clear ${debrisUntilShop} more for ${stopWords(this)}.`,
      _postOnboarding: true,
      _keep: true,   // mission progress: never folded into "x N queued"
    });
  }

  /**
   * First-depot settlement: on the true first depot visit only (profile-permanent FIRST_DEPOT_VISITED ceremony flag) tops the
   * wallet UP TO Constants.SHOP.FIRST_DEPOT_FLOOR, so one ~500 starter is affordable without gifting two upgrades or the 800
   * net. Survives GAMEOVER_CONTINUE (which resets debrisCleared but not the flag). Called on SHOP entry (never SHOP_DEPLOY)
   * and at the first depot INVITATION (after every mission, DECISIONS §14): the floor moves to the invitation when the depot
   * was never entered, and the first-visit framing is owed to the next workbench stop (`_firstVisitOwed`).
   * @returns {boolean} true when this was the first depot visit (the shop renders its one-time framing + recommended-starter ⭐).
   *   The flag is persisted here, so callers use this return value rather than re-reading it.
   * @private
   */
  _applyFirstDepotFloor() {
    if (persistenceManager.getCeremonyFlag('FIRST_DEPOT_VISITED')) return false;

    const FLOOR = (Constants.SHOP && Constants.SHOP.FIRST_DEPOT_FLOOR) || 600;
    const topUp = Math.max(0, FLOOR - scoringSystem.credits);
    if (topUp > 0) {
      scoringSystem.addCredits(topUp);
      eventBus.emit(Events.COMMS_MESSAGE, {
        sender: 'HOUSTON',
        text: `First cleanup contract settled \u2014 +$${topUp} cr to your refit budget.`,
        priority: 'success', _result: true,   // a result (credits) (t14 P)
      });
    }

    // persist the new credits, then mark the flag (read-modify-write preserves the saved wallet + other ceremony flags)
    this.saveGame();
    persistenceManager.setCeremonyFlag('FIRST_DEPOT_VISITED', true);
    return true;
  }

  // ── Gas jobs (DECISIONS §99 row 3, §106; Reality 13; math in GasJobs.js, numbers in Constants.GAS_TOOLS) ──────────────────────────────────
  // A caught dead craft's leftover gas is taken by a BOUGHT tool, as a timed job at the mother while she holds the piece: it draws her
  // battery and ends with one award into the tank. One job runs at a time (one tool kit aboard), the rest wait in catch order. Jobs live
  // in memory only: a small held piece is not saved, so a reload has no piece to finish on (`resetGame` and `GAMEOVER_CONTINUE` clear them).

  /** @private The jobs' state, made on first use: `{ running, queue, pausedSaid }`. */
  _gj() {
    if (!this._gasJobs) this._gasJobs = { running: null, queue: [], pausedSaid: false };
    return this._gasJobs;
  }

  /** @private The gas tools she owns, fastest first. @returns {string[]} */
  _ownedGasTools() {
    return Constants.GAS_TOOLS.ORDER.filter((id) => this._hasUpgrade(id));
  }

  /** @private The name of the gas in the engine tank (the default gas without a resource system). */
  _tankGasName() {
    const rs = this._refs && this._refs.resourceSystem;
    return (Constants.FUELS[rs && rs.tankGasId] || Constants.FUELS[Constants.DEFAULT_FUEL]).name;
  }

  /** @private "1.0 kg of Argon" / "1.0 kg of Argon and 2.0 kg of hydrazine" / "2.0 kg of hydrazine". */
  _gasWhat(gasKg, hydraKg) {
    const parts = [];
    if (gasKg > 0) parts.push(`${gasKg.toFixed(1)} kg of ${this._tankGasName()}`);
    if (hydraKg > 0) parts.push(`${hydraKg.toFixed(1)} kg of hydrazine`);
    return parts.join(' and ');
  }

  /** @private One gas-job comms line (a result, like the old salvage line: the panel queue cap spares it). */
  _gasSay(text, priority = 'good') {
    eventBus.emit(Events.COMMS_MESSAGE, { text, priority, _result: true });
  }

  /**
   * @private A job's piece is still aboard: not removed from the field, and at least one of the flags that hold a piece at the nose
   * collar, on a rack or in a tip slot is set (`_captured`, `_armPinned`, `_motherParked`: each is cleared when the piece leaves, by
   * `CaptureNet._clearCatchPins`, `ArmUnit._releaseCapturedDebris`, `TipCargo` release). Tested on the HELD body (a scoop bag: the bag,
   * never a member, whose own body leaves play when bagged). 'gone' = removed (melted, handed over); 'free' = no flag set (let go, or
   * a hand-off's blip: the caller waits `GAS_JOB_GONE_GRACE_S` before it believes it).
   * @param {{held: object, heldId: *}} e
   * @returns {'aboard'|'free'|'gone'}
   */
  _gasPieceState(e) {
    const h = e.held;
    if (!h || h.alive === false) return 'gone';
    const field = this._refs && this._refs.debrisField;
    if (field && typeof field.getDebrisById === 'function' && !field.getDebrisById(e.heldId)) return 'gone';
    return (h._captured === true || h._armPinned === true || h._motherParked === true) ? 'aboard' : 'free';
  }

  /**
   * @private The salvage pass offers one job for one paid body (rules 1-4, 9): the best owned tool that fits it, or one line saying what
   * holds the gas and which tool would take it. Job kg = engine gas (+ hydrazine with the Hazmat Handler); no refinery multiplier.
   * @param {object} body the paid body (a scoop bag's member, its own gas and id) @param {object} held the body she holds (`outerDebris`)
   * @param {object} salvage `body.salvage`
   */
  _offerGasJob(body, held, salvage) {
    const gasKg = salvage.xenon > 0 ? salvageGasKg(salvage.xenon) : 0;
    const hydraKg = salvage.hydrazine > 0 && this._hasUpgrade('hazmat_handler') ? salvage.hydrazine : 0;
    const kg = gasKg + hydraKg;
    if (!(kg > 0)) return;
    const access = gasAccess(body.id);
    const owned = this._ownedGasTools();
    const toolId = bestTool(access, owned);
    const say = pieceName(body);
    const what = this._gasWhat(gasKg, hydraKg);
    if (!toolId) {
      if (!owned.length) {
        this._gasSay(`${pieceNameCap(body)} holds about ${what}. Taking it needs a gas tool from the shop.`);
      } else {
        const need = Constants.GAS_TOOLS.ORDER.find((id) => toolFits(id, access));
        this._gasSay(`${pieceNameCap(body)} holds about ${what}, but it has no fuel port${access === 'tank' ? ' or reachable fuel line' : ''}: the ${toolDef(need).name.toLowerCase()} can take it.`);
      }
      return;
    }
    const g = this._gj();
    const e = { toolId, kg, gasKg, hydraKg, held, heldId: held.id, say, what, job: createJob(toolId, kg), goneS: 0 };
    if (g.running) {
      g.queue.push(e);
      this._gasSay(`${toolDef(toolId).name} next for the ${say} (${what}), after the job under way.`);
    } else {
      this._startGasJob(e);
    }
  }

  /** @private Make `e` the running job and say so. */
  _startGasJob(e) {
    const g = this._gj();
    g.running = e;
    g.pausedSaid = false;
    const min = Math.round(e.job.plan.totalS / 60);
    this._gasSay(`${toolDef(e.toolId).name} on the ${e.say}: taking about ${e.what}, about ${min} min of ship time.`);
  }

  /**
   * @private Start the next waiting job whose piece is still aboard; one removed, or free for `GAS_JOB_GONE_GRACE_S`, is dropped without
   * a word. A free piece waits out the grace first (a hand-off's blip, as the running job does; review 11-25).
   * @param {number} [dt] real seconds this frame (0 from `_finishGasJob`)
   */
  _nextGasJob(dt = 0) {
    const g = this._gj();
    while (g.queue.length && !g.running) {
      const e = g.queue[0];
      const st = this._gasPieceState(e);
      if (st === 'aboard') { g.queue.shift(); e.goneS = 0; this._startGasJob(e); continue; }
      if (st === 'free' && (e.goneS += dt) < GAS_JOB_GONE_GRACE_S) return;
      g.queue.shift();
    }
  }

  /**
   * @private The running job ends: at its end (`early` false, the whole load) or when its piece left (`early` true, the moved share of
   * the transfer phase). The gas goes into the tank through `resupplyEngineGas(..., { source: 'salvage' })` (the range map's "catches
   * gave" keeps counting it), hydrazine as cold gas; what does not fit stays in the piece (lost). A kept piece loses the kg that moved
   * (`_weighedStoresKg` before and after, the rule the instant award used). A paying job writes a save.
   * @param {boolean} early
   */
  _finishGasJob(early) {
    const g = this._gj();
    const e = g.running;
    if (!e) return;
    g.running = null;
    const rs = this._refs && this._refs.resourceSystem;
    const f = early ? (e.kg > 0 ? Math.min(1, jobMovedKg(e.job) / e.kg) : 0) : 1;
    const wantGas = e.gasKg * f;
    const wantHydra = e.hydraKg * f;
    const tool = toolDef(e.toolId).name;
    const gas = this._tankGasName();
    const before = this._weighedStoresKg();
    let gotGas = 0;
    let gotCold = 0;
    if (rs && wantGas > 0) gotGas = rs.resupplyEngineGas(wantGas, { source: 'salvage' });
    if (rs && wantHydra > 0) {
      const poolBefore = rs.coldGas;
      rs.replenish('coldGas', coldGasKgToPool(wantHydra * Constants.SALVAGE_HYDRAZINE_COLDGAS_RATIO));
      gotCold = coldGasPoolToKg(rs.coldGas - poolBefore);
    }
    if (!early) {
      const moved = this._weighedStoresKg() - before;
      if (moved > 0 && e.held && Number.isFinite(e.held.mass)) this._setHeldPieceMass(e.held, Math.max(HELD_PIECE_MIN_KG, e.held.mass - moved));
      const min = Math.round(e.job.plan.totalS / 60);
      if (e.gasKg > 0) {
        const left = wantGas - gotGas;
        this._gasSay(left > 1e-9
          ? `\u26CF ${tool} done: ${gotGas.toFixed(1)} kg of ${gas} into the tank, ${left.toFixed(1)} kg left in the ${e.say}: the engine tank is full.`
          : `\u26CF ${tool} done: ${gotGas.toFixed(1)} kg of ${gas} from the ${e.say} into the tank (${min} min of ship time).`);
      }
      if (e.hydraKg > 0) {
        this._gasSay(`\u26A0 Hazmat: ${e.hydraKg.toFixed(1)} kg N\u2082H\u2084 \u2192 ${gotCold.toFixed(1)} kg cold gas`, 'warning');
      }
    } else {
      const taken = gotGas > 0 ? `${gotGas.toFixed(1)} kg of ${gas} taken.`
        : (wantGas > 1e-9 ? 'No gas taken: the engine tank is full.' : (gotCold > 0 ? '' : 'No gas taken.'));
      const cold = gotCold > 0 ? `${taken ? ' ' : ''}${gotCold.toFixed(1)} kg cold gas taken.` : '';
      this._gasSay(`${tool} stopped: the ${e.say} left the ship. ${taken}${cold}`.trimEnd());
    }
    if (gotGas > 0 || gotCold > 0) this.saveGame();
    this._nextGasJob();
  }

  /**
   * @private Once a frame (`update(dt)`, the same `dt` the furnace's `tipCargo.update` gets: 0 while the world is held). The running job
   * advances `dt x TimeAuthority.fixedClockScale()` game seconds (as `TipCargo` advances the furnace) and draws the mother's battery
   * (`watts x game s / 3600` Wh). Below `Constants.GAS_TOOLS.MIN_BATTERY_FRAC` of her current battery max, or when the battery gives less
   * than asked, it waits (one line per wait, not per frame). A piece that left ends the job at once and pays the moved share.
   * @param {number} dt real seconds of game time this frame
   */
  _gasJobsFrame(dt) {
    const g = this._gasJobs;
    if (!g || (!g.running && !g.queue.length)) return;
    if (!(dt > 0) || !gameState.isGameplay()) return;
    if (!g.running) this._nextGasJob(dt);
    const e = g.running;
    if (!e) return;
    const st = this._gasPieceState(e);
    if (st === 'gone') { this._finishGasJob(true); return; }
    if (st === 'free') {
      e.goneS += dt;
      if (e.goneS >= GAS_JOB_GONE_GRACE_S) this._finishGasJob(true);
      return;
    }
    e.goneS = 0;
    const rs = this._refs && this._refs.resourceSystem;
    if (!rs) return;
    const T = Constants.GAS_TOOLS;
    // Once paused it goes on only above RESUME_BATTERY_FRAC: a battery the sun holds near the floor would otherwise flip the job, and
    // post its paused line, every few frames (review 11-25).
    const floor = g.pausedSaid ? T.RESUME_BATTERY_FRAC : T.MIN_BATTERY_FRAC;
    const low = !(rs.batteryMax > 0) || rs.battery < floor * rs.batteryMax;
    const r = low ? { paused: true, done: false } : advanceJob(e.job, dt * TimeAuthority.fixedClockScale(), (wh) => rs.drawUpTo('battery', wh));
    if (r.paused) {
      if (!g.pausedSaid) {
        g.pausedSaid = true;
        this._gasSay(`${toolDef(e.toolId).name} paused: the battery is below ${Math.round(T.MIN_BATTERY_FRAC * 100)} %. It goes on as the sun charges it.`, 'info');
      }
      return;
    }
    g.pausedSaid = false;
    if (r.done) this._finishGasJob(false);
  }

  /**
   * @param {string} upgradeId - e.g. 'hazmat_handler', 'salvage_scanner'
   * @returns {boolean}
   */
  _hasUpgrade(upgradeId) {
    const { shopScreen } = this._refs;
    if (!shopScreen) return false;
    let found = false;
    shopScreen.forEachPurchasedUpgrade((data) => {
      if (data.id === upgradeId) found = true;
    });
    return found;
  }

  /** Deploy a V3 Octopus arm at the selected debris target. */
  deployArm() {
    const { armManager } = this._refs;
    const target = targetSelector.getActiveTarget();
    if (!target || !target.alive) {
      eventBus.emit(Events.COMMS_MESSAGE, {
        text: 'DAUGHTER: No target selected. Press [T] to cycle targets',
        priority: 'warning',
      });
      return;
    }
    if (!armManager) return;

    const dockedBefore = (armManager.arms || []).filter(a => a.state === Constants.ARM_STATES.DOCKED);
    const deployed = armManager.deployArm(target);

    // deployArm returns true at the START of a rotation ceremony or a strut-only launch (the mother cannot turn): no arm has
    // left the dock yet, so the "deployed" confirmation is suppressed (AutopilotSystem posts "Rotating to launch attitude")
    const ceremonyInFlight = (armManager._autopilot
      && typeof armManager._autopilot.isAiming === 'function'
      && armManager._autopilot.isAiming())
      || (dockedBefore.length > 0 && dockedBefore.every(a => a.state === Constants.ARM_STATES.DOCKED));

    if (deployed && !ceremonyInFlight) {
      eventBus.emit(Events.COMMS_MESSAGE, {
        text: 'Daughter deployed. Press her number to fly her.',
        source: 'SYSTEM',
        channel: 'CMD',
        priority: 'info',
      });
    } else if (!deployed && !armManager._armOnlyRefusedFlag) {   // (the strut-only refusal has said its one line)
      // ArmManager.deployArm() already emits specific comms for the common rejections; the one silent path is a docked arm
      // whose ArmUnit.deploy() returns false (state mismatch, spring uncharged): backstop with a reason read from the fleet
      const arms = armManager.arms || [];
      const docked   = arms.filter(a => a.state === Constants.ARM_STATES.DOCKED);
      const charged  = docked.filter(a => a.springCharged !== false);
      let reason;
      if (arms.length === 0) {
        reason = 'No arms installed. Visit shipyard';
      } else if (docked.length === 0) {
        reason = 'All arms deployed or returning. Press [Shift+R] to reel in all';
      } else if (charged.length === 0) {
        reason = 'All docked arms are reloading springs. Wait for charge';
      } else if (target.mass && charged.every(a => target.mass > (a.config?.maxCaptureMass || 0))) {
        const maxCap = Math.max(...charged.map(a => a.config?.maxCaptureMass || 0));
        reason = `Target too massive (${Math.round(target.mass)} kg > ${maxCap} kg max capture)`;
      } else {
        reason = 'Launch refused. Check status panel';
      }
      eventBus.emit(Events.COMMS_MESSAGE, {
        text: `DAUGHTER: ${reason}`,
        priority: 'warning',
      });
    }
  }

  /**
   * What the Routes section of the "where next" list needs from the live game (plan route-1101, lane R2; RoutePlanner.plan reads it).
   * Plain data, no game objects but the pieces' own bodies (for `pieceValue`). Null when the field map is off or she has no height.
   *   dryMassKg, gasKg, carriedKg   her mass without the engine gas and without what she carries; the engine gas; what she carries
   *                                 (ArmManager.getCargoMassKg, ArmManager.js:4558, plus the hold's weight: ArmManager.getHoldMassKg)
   *   holdKg, holdSaleCr            the metal in the hold, kg (without the kept part), and what SELL ALL pays for it now (`_strandedCargoCredits`)
   *   altKm, fieldId                her height; the field she is in (null berthed at the satellite she flew to, or at the free place)
   *   thrustN, ispS, areaM2         the thruster and the Isp and drag area the list prices a trip with (FieldRegistry.planTo)
   *   catchesLeft                   catches that finish the mission she is in: 0 when the list is open for a pick (a mission start is
   *                                 owed), else the quota less the catches of this block (`debrisCleared` mod `DEBRIS_PER_MISSION`)
   *   pieces                        the live pieces of her field her scanner has found (`discovered`), with their place in her frame, metres
   *   fields, satellites            every field with its rows left; the resupply satellites
   *   held                          the big pieces aboard (BigPieces.pendingAboard), each with `fate`; `melting`/`meltLeftKg` when marked for the furnaces
   *   holdSlots, holdRoomKg         big pieces she can hold in all (those aboard + the places the game's `suggestCargoArm` would still give, + the
   *                                 collar when free; tips not counted), room for orbit metal
   *   furnaces                      free radiator tips (`_freeTips`)
   *   jobPostings                   the jobs board's open and just-closed postings (`jobPostings()`, J2's getter; none until it exists)
   * @returns {object|null}
   */
  routePanelState() {
    const r = this._refs || {};
    const reg = r.fieldRegistry;
    const p = r.player;
    const df = r.debrisField;
    if (!reg || !p || !df || typeof reg.isOn !== 'function' || !reg.isOn()) return null;
    const herKm = typeof reg.altitudeKm === 'function' ? reg.altitudeKm() : null;
    if (!Number.isFinite(herKm)) return null;
    const probe = reg.planTo({ id: 'free', altKm: herKm + 1 });                     // her thruster as the list prices a trip: Isp over the gas multiplier, drag area
    if (!probe || typeof reg._loadedGas !== 'function') return null;
    const quota = Constants.MISSIONS.DEBRIS_PER_MISSION;
    const owed = this.missionStartOwed();
    const caught = gameState.debrisCleared % quota;
    const gasKg = engineGasKg(p.resources);
    const furnaceTips = this._freeTips();
    const holdKgNow = r.cargoSystem && typeof r.cargoSystem.getTotalMassKg === 'function' ? Math.max(0, r.cargoSystem.getTotalMassKg()) : 0;
    // What she carries = the catches aboard (racks, berth, tips) + the hold's weight (the metal in it and the kept part): the same sources `p.mass` adds, so
    // `dryMassKg` below stays her true dry mass (plan hold-mass-1106 H5).
    const carriedKg = (r.armManager && typeof r.armManager.getCargoMassKg === 'function' ? r.armManager.getCargoMassKg() : 0)
      + (r.armManager && typeof r.armManager.getHoldMassKg === 'function' ? r.armManager.getHoldMassKg() : 0);
    const out = !!(reg.atSatellite && reg.atSatellite()) || !!(reg.isFree && reg.isFree());   // no field is hers
    const fieldId = out ? null : reg.currentId();
    const pieces = [];
    if (!out) {
      const pos = p.getPosition();
      const vel = orbitToSceneCartesian(p.orbit).velocity;
      for (const d of df.debrisList) {
        if (!d.alive || d.hazard || d.discovered !== true || !(d.mass > 0) || d._captured || d._capturedByArm || !d._scenePosition) continue;
        if (!(d.welcomeSpawn || d.fieldId != null) || bigPieces.has(d.id)) continue;
        pieces.push({
          id: d.fieldRow != null ? `${fieldId}#${d.fieldRow}` : `${fieldId}:${d.id}`, debrisId: d.id, fieldId: d.fieldId ?? fieldId, fieldRow: d.fieldRow ?? null,
          discovered: true, hazard: false, captured: false, piece: d,
          posM: shipFramePos(pos, vel, d._scenePosition, Constants.SCENE_UNITS_PER_METER),
        });
      }
    }
    const aboard = (this._bigPiecesOn() ? bigPieces.pendingAboard() : []).filter((e) => e && e.debris);
    const held = aboard.map((e) => {
      const x = e.debris._disposal || {};
      const melting = e.fate === 'melt';                                            // marked for the furnaces: the route starts with it melting (GameFlowManager :2900 _meltAlive)
      const done = Number.isFinite(x.meltDoneKg) ? x.meltDoneKg : 0;                // `debris.mass` is what is left of a piece being melted (BigPieces.js header)
      return {
        id: `held:${e.debris.id}`, debrisId: e.debris.id, piece: e.debris, fieldId: e.debris.fieldId ?? null, fieldRow: e.debris.fieldRow ?? null, fate: e.fate,
        melting, meltLeftKg: melting ? Math.max(0, e.debris.mass) : null, meltDoneKg: done, massAtCatchKg: Number.isFinite(x.massAtCatch) ? x.massAtCatch : null,
      };
    });
    // Places for the NEXT big catch, by the game's own rule: `suggestCargoArm` (CoMCalculator.js:839; one catch per daughter, home, not booked, the last
    // daughter that can still catch is never loaded; a small catch on a rack counts). Ask it again with each pick booked until it says no. The collar
    // is one more place while no piece sits there (a piece at the collar goes to a daughter if one is free, so the same count holds).
    const booked = new Set();
    if (r.armManager && r.armManager.arms && r.armManager.arms.length) {
      for (let i = 0; i < r.armManager.arms.length; i++) {
        const idx = suggestCargoArm(r.armManager, p, 1, 0, booked);
        if (idx === null || idx === undefined) break;
        booked.add(idx);
      }
    }
    const collarFree = !aboard.some((e) => e.holder === 'collar');
    return {
      dryMassKg: p.mass - gasKg - carriedKg, gasKg, carriedKg, altKm: herKm, fieldId,
      thrustN: realThrustN(reg._loadedGas()), ispS: probe.ispS, areaM2: probe.areaM2,
      owed, catchesLeft: owed ? 0 : quota - caught,
      nextMissionNumber: typeof reg.nextMissionNumber === 'function' ? reg.nextMissionNumber() : null,    // the planner skips the high rows the training rule holds back (DECISIONS §64 row 1)
      pieces,
      fields: reg.fields().map((f) => ({ id: f.id, altKm: f.altKm, kind: f.kind === 'high' ? 'high' : 'low', remaining: reg.remainingRows(f.id) })),
      satellites: reg.satellites().map((s) => ({ id: s.id, altKm: s.altKm, name: s.name })),
      held,
      holdSlots: held.length + booked.size + (collarFree ? 1 : 0),
      furnaces: furnaceTips.length,                                                 // the free radiator tips (the game's `_freeTips`), not a fixed 4
      furnaceTips,                                                                  // which ones: a busy tip 0 is not "the first of the order" (the tools differ per tip)
      holdRoomKg: this._holdRoomKg(),
      captureCreditsEarned: scoringSystem.captureCreditsEarned,
      jobPostings: this.jobPostings?.() ?? [],
      // Plan route-1101 J5 Task 12: what the route walker needs to price the station stop (the node gap moves with the route's days; the part aboard is paid
      // at the station field when she arrives lined up)
      gapDeg: this.stationGapDeg(), incDeg: this._herIncDeg(), stationFieldId: stationFieldId(reg, this._herIncDeg()),      // (the tilt selects the city's station field after lane A; ignored before)
      partAboard: this._partAboard() ? this._partAboard().kg : 0,
      // plan route-1109 lane D: the plane she is in against the satellites' (the walker's satellite stop pays the tilt back from it; its station stop's finish starts from it)
      planeTiltDeg: typeof reg.planeTiltDeg === 'function' ? reg.planeTiltDeg() : null, satNodeGapDeg: typeof reg.satNodeGapDeg === 'function' ? reg.satNodeGapDeg() : 0,
      capsulesAboard: this._refs.resourceSystem && this._refs.resourceSystem.capsules > 0 ? Math.floor(this._refs.resourceSystem.capsules) : 0,      // route-1107-d2 D-B5: the capsules in her stock (their mass is in `carriedKg`)
      // Plan hold-mass-1106 H5: the metal already in the hold (kg, without the kept part) and what SELL ALL pays for it now: the walk carries the kg until the
      // route's first satellite stop sells it (RouteCost `holdKg`, `holdSaleCr`)
      holdKg: holdKgNow, holdSaleCr: this._strandedCargoCredits(),
    };
  }
}

export const gameFlowManager = new GameFlowManager();

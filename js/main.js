/**
 * main.js — Game bootstrap: initializes renderer, scene, game loop,
 * and delegates game flow to GameFlowManager.
 * @module main
 */

import * as THREE from 'three';

// Shared-iPad show mode. FIRST import on purpose: its module body finishes a cut-short New player
// reset and applies ?show= before any store below reads storage (SettingsManager builds at import).
import './systems/ShowMode.js';

import { Constants } from './core/Constants.js';
import { eventBus } from './core/EventBus.js';
import { Events } from './core/Events.js';
import { gameState, GameStates } from './core/GameState.js';
import { runtimeAdapt, TIER_ORDER } from './systems/QualityManager.js';

import { SceneManager } from './scene/SceneManager.js';
import { portraitDirFor, portraitUpFor } from './scene/portraitFraming.js';
import { Earth } from './scene/Earth.js';
import { Starfield, raDec2xyz, constellationMaskWanted } from './scene/Starfield.js';
import { BRIGHT_STARS, CONSTELLATION_FIGURES, galacticBasis } from './scene/starCatalog.js';
import { SunLight } from './scene/SunLight.js';

import { PlayerSatellite } from './entities/PlayerSatellite.js';
import { DebrisField } from './entities/DebrisField.js';
import { FieldRegistry, FREE_ID } from './systems/FieldRegistry.js';
import { regimeFromStartOrbit } from './entities/CatalogConverter.js';
import { computeStartOrbit } from './systems/startOrbitMath.js';
import { ActiveSatellites } from './entities/ActiveSatellite.js';
import { ResupplySatellite } from './entities/ResupplySatellite.js';
import { ArmManager, armCanLaunchNow } from './entities/ArmManager.js';
import { DaughterReachBubble } from './ui/DaughterReachBubble.js';
import { isTrainingNow } from './systems/TrainingHintGate.js';
import { orbitToSceneCartesianInto, subSatellitePoint } from './entities/OrbitalMechanics.js';
import { CeremonyTimeScale } from './systems/CeremonyTimeScale.js';

// Systems
import { scoringSystem } from './systems/ScoringSystem.js';
import { targetSelector } from './systems/TargetSelector.js';
import { audioSystem, scheduleAudioPrewarm } from './systems/AudioSystem.js';
import { CameraSystem } from './systems/CameraSystem.js';
import { CommsSystem } from './systems/CommsSystem.js';
import { ResourceSystem, engineGasKg } from './systems/ResourceSystem.js';
import { SensorSystem } from './systems/SensorSystem.js';
import { wingsHint } from './systems/WingsHint.js';
import { StartOpening, shipOpeningActuators } from './systems/StartOpening.js';
import { dossierSystem } from './systems/DossierSystem.js';
import { kesslerSystem } from './systems/KesslerSystem.js';
import { CargoSystem } from './systems/CargoSystem.js';
import { ConjunctionSystem } from './systems/ConjunctionSystem.js';
import { InputManager } from './systems/InputManager.js';
import { gameFlowManager } from './systems/GameFlowManager.js';
import { AutoLockController } from './systems/AutoLockController.js';
import { powerDistribution } from './systems/PowerDistribution.js';
import { openingDance } from './systems/OpeningDance.js';
import timerManager from './systems/TimerManager.js';
import { trawlManager } from './systems/TrawlManager.js';
import { AutopilotSystem } from './systems/AutopilotSystem.js';
import { SkillsSystem } from './systems/SkillsSystem.js';
import { MissionCoach } from './systems/MissionCoach.js';
import { ApproachCostLine } from './systems/ApproachCostLine.js';
import { IssConjunctionBoss } from './systems/IssConjunctionBoss.js';
import { StarlinkCascadeBoss } from './systems/StarlinkCascadeBoss.js';
import { LassoSystem } from './systems/LassoSystem.js';
import { despinLaser } from './systems/DespinLaser.js';
import { setNetWinchSource } from './systems/NetLineupOdds.js';
import { RewardSystem } from './systems/RewardSystem.js';
import { CodexSystem } from './systems/CodexSystem.js';import { loadCodexData } from './systems/codex/codexData.js';
import { SpaceWeatherSystem } from './systems/SpaceWeatherSystem.js';
import { sunStorms } from './systems/SunStorms.js';
import { SubsystemEvents } from './systems/SubsystemEvents.js';
import { CollisionAvoidanceSystem } from './systems/CollisionAvoidanceSystem.js';
import { MissionEventSystem } from './systems/MissionEventSystem.js';
import { ReputationSystem } from './systems/ReputationSystem.js';
import { EnvironmentSystem } from './systems/EnvironmentSystem.js';
import { catalogLoader } from './systems/CatalogLoader.js';

// UI
import { HUD } from './ui/HUD.js';
import { MotherCallouts, MOTHER_CALLOUT_SYSTEMS } from './ui/MotherCallouts.js';
import { MenuScreen } from './ui/MenuScreen.js';
import { UpdateWatch } from './core/UpdateWatch.js';
import { BriefingScreen } from './ui/BriefingScreen.js';
import { ShopScreen, recommendedStarter, UPGRADES } from './ui/ShopScreen.js';
import { GameOverScreen } from './ui/GameOverScreen.js';
import { TargetReticle } from './ui/TargetReticle.js';
import { NavSphere } from './ui/NavSphere.js';
import { DebrisMap } from './ui/DebrisMap.js';
// HUD.js creates the DebrisWireframe; main also imports it for the scenario probe's bounding-radius reads
// (getBoundingRadius is a static cached accessor).
import { DebrisWireframe } from './ui/DebrisWireframe.js';
import { drawnRimRadiusAtDepth, contentsFloorRadius, contentsFloorRadiusBox, contentsFloorClamped, contentsBoxValid, chordBoxPenetration } from './ui/NetMeshKit.js';
import { DockingReticle } from './ui/DockingReticle.js';
import { VelocityStreaks } from './ui/VelocityStreaks.js';
import { DebugOverlay } from './ui/DebugOverlay.js';
import { SweepReportUI } from './ui/SweepReportUI.js';
import { CodexViewerUI } from './ui/CodexViewerUI.js';
import { GlossaryState } from './systems/codex/GlossaryState.js';
import { HotkeyOverlay } from './ui/HotkeyOverlay.js';
import { SkillsPane } from './ui/hud/SkillsPane.js';
import { TestsPane } from './ui/hud/TestsPane.js';
import { TeachingSystem } from './systems/TeachingSystem.js';
import { armIdleAdvisor } from './systems/ArmIdleAdvisor.js';
import { setNResolver } from './systems/netRouting.js';
import { wireScanShowsTargets } from './ui/hud/TargetPanel.js';
import { guidanceTelemetry } from './systems/GuidanceTelemetry.js';
import { navRecoveryAdvisor } from './systems/NavRecoveryAdvisor.js';
import { targetAcquisition } from './systems/TargetAcquisition.js';
import { missionMilestones } from './systems/MissionMilestones.js';
import { cityLabels, makeCityCalm } from './scene/CityLabels.js';
import { launchCameo } from './scene/LaunchCameo.js';
import { menuOrbitPreview } from './systems/MenuOrbitPreview.js';
import { ambientLaunchScheduler } from './systems/AmbientLaunchScheduler.js';
import { TeachingOverlay } from './ui/TeachingOverlay.js';
import { OnboardingDirector } from './systems/OnboardingDirector.js';
import { GuidanceDirector } from './systems/GuidanceDirector.js';
import { settingsManager } from './systems/SettingsManager.js';
import { persistenceManager } from './systems/PersistenceManager.js';
import { showMode } from './systems/ShowMode.js';   // shared-iPad show mode (the side-effect import at the top ran its boot work)
import { isHeldByAutoPlay, resetForNewPlayer, idleOverrideS, shouldFreezeMenu, menuFreezeS, MENU_FREEZE_S } from './systems/IdleReset.js';
import { wireStillPlaying, wireIdleTimers } from './ui/StillPlayingCard.js';
import { wireRateMission } from './ui/RateMission.js';
import { wireReportProblem } from './ui/ReportProblem.js';
import { createReportOutbox } from './core/ReportOutbox.js';
import { shouldEndDemo, wireDemoEnd } from './systems/DemoEnd.js';   // demo mode: the game ends after mission 1, on the engines (owner 2026-10-29)
import { DemoEndCard } from './ui/DemoEndCard.js';
import { WheelRouter } from './systems/WheelRouter.js';
import { LadderController, INTRO_RIDE_MS, INTRO_DIVE_MS, INTRO_DANCE_LANDING_Z01, INTRO_DANCE_DRIFT_Z01, INTRO_DANCE_DOLLY_MS, INTRO_DANCE_DWELL_CEILING_MS, INTRO_DANCE_HANDOVER_Z01, INTRO_DANCE_PULLBACK_MS } from './systems/LadderController.js';
import { LadderAudioBeds } from './systems/LadderAudioBeds.js';
import { FloorMask } from './ui/hud/FloorMask.js';
import { GlobeSteps, globeStepsKinds } from './ui/hud/GlobeSteps.js';
import { setChipsUnderDrawer } from './ui/hud/FooterChip.js';
import { LadderViewStore } from './systems/LadderViewStore.js';
import { LadderSfx } from './systems/LadderSfx.js';
import { clusterSelected } from './systems/LadderBridge.js';
import { NavcomFloor } from './systems/NavcomFloor.js';
import { earthTurnTrigger } from './systems/EarthTurn.js';
import { ProxNetFloor, buildFieldMap } from './systems/ProxNetFloor.js';
import { SdaFloor } from './systems/SdaFloor.js';
import { PageRow, createDebrisPage } from './ui/PageRow.js';
import { AirPage } from './systems/AirPage.js';
import { RealSkyLayer } from './ui/RealSkyLayer.js';
import { OpeningDive, diveOn, diveVeil } from './ui/OpeningDive.js';
import { RealSkyCard } from './ui/RealSkyCard.js';
import { createStarlinkRims } from './ui/StarlinkRims.js';
import { HullCamFloor } from './systems/HullCamFloor.js';
import { RefitPane } from './ui/RefitPane.js';
import { LibraryPane } from './ui/LibraryPane.js';
import { WorkbenchPane } from './ui/WorkbenchPane.js';
import { shouldYieldSpecsTab } from './ui/WorkbenchPane.js';
import { resolveSubject as resolveSpecsSubject } from './systems/SpecsSubject.js';
import { TimeAuthority } from './systems/TimeAuthority.js';
import { MapClock } from './systems/MapClock.js';
import { MapClockSlider, speedText as mapClockSpeedText } from './ui/MapClockSlider.js';
import { tripWarpArgs, isTripBurning } from './systems/TransferTrip.js';
import { SimClock, netsFlying } from './systems/SimClock.js';
import { MissionGasTally, bindMissionGasTally } from './systems/MissionGasTally.js';
import { RangeMap } from './ui/RangeMap.js';
import { RouteMap, tripLineText } from './ui/RouteMap.js';
import { FloorContract } from './core/FloorContract.js';
import { RailIndicator } from './ui/RailIndicator.js';
import { DetailSlider, shortSliderRect } from './ui/DetailSlider.js';
import { isShortScreen } from './ui/hud/PhoneFold.js';
import { CargoPane } from './ui/hud/CargoPane.js';
import * as LeftStack from './ui/hud/LeftStack.js';
import { OverridePane } from './ui/hud/OverridePane.js';
import { HudReboot } from './ui/hud/HudReboot.js';
import { OrbitPane, ORBIT_GEOMETRY } from './ui/hud/OrbitPane.js';
import { FmaStrip, DaughtersFoldKeeper } from './ui/hud/FmaStrip.js';
import { NextPane } from './ui/hud/NextPane.js';
import { CopilotVoice } from './systems/CopilotVoice.js';
import { GestureSplash } from './ui/GestureSplash.js';
import { TouchMapStore } from './systems/TouchMapStore.js';
import { StrutAutoStore } from './systems/StrutAuto.js';
import { FloorWordsStore, floorWordsToShow, railKeptOut, FLOOR_WORDS_MS } from './systems/FloorWordsStore.js';
import { RAIL_GEOMETRY, footerBand } from './ui/RailGeometry.js';
import { installHudScale } from './ui/HudScale.js';
import { EdgeChrome } from './ui/EdgeChrome.js';
import { TouchControls } from './ui/TouchControls.js';
import { FocusPauseCard } from './ui/FocusPauseCard.js';
import { TouchTelemetry } from './ui/touchTelemetry.js';
import { GestureHints } from './ui/hud/GestureHints.js';
import { nearestWithin as tapNearestWithin, TAP_SLOP_PX, TAP_SLOP_MS } from './systems/TapPick.js';
import { pressKey as dispatchKeyPress } from './core/KeyDispatch.js';
import { holdKey as dispatchKeyHold, releaseKey as dispatchKeyRelease } from './core/KeyDispatch.js';   // DE-SPIN holds KeyL
import { TouchActionChip } from './ui/TouchActionChip.js';
import { TouchVerbButton } from './ui/TouchVerbButton.js';
import { WhereNextList, ROUTE_SORT_LABELS } from './ui/WhereNextList.js';
import { HeightScale } from './ui/HeightScale.js';
import { buildWhereNextRows } from './systems/WhereNextRows.js';
import { plan as planRoutes } from './systems/RoutePlanner.js';
import { FateList } from './ui/FateList.js';
import { buildFateRows, fateContext } from './systems/FateRows.js';
import { pendingAboard } from './systems/BigPieces.js';
import { fieldsFromSearch, setResupplyOpenGetter, setResupplyOnTheWayGetter } from './systems/resupplyWords.js';
import { captureNetVisual, worldTumbleForKitAttitude, boxRowsForKitAttitude } from './ui/CaptureNetVisual.js';
import { furnaceBreakdownVisual } from './ui/FurnaceBreakdownVisual.js';
import { LeashVisual } from './ui/LeashVisual.js';
import { captureNetSystem, isInsideCone, coneRadiusAtDepth } from './entities/CaptureNet.js';
import { TipCargo } from './systems/TipCargo.js';
import { LeashDriver } from './systems/LeashDriver.js';
import perfReportOverlay, { captureBootInfo } from './ui/PerfReportOverlay.js';
import { isAvifSupported } from './scene/Earth.js';
import { profileFlags } from './core/ProfileFlags.js';
import { devShotGate } from './core/DevShotGate.js';
import { isDevHost, devSearch, devStartMission, devStartBoss, devStartTrip, installDevStart } from './core/DevHost.js';
import { PlayRecorder } from './systems/PlayRecorder.js';
import { wirePlayNotes } from './systems/PlayNotes.js';
import { stageHoldScenario, holdStatus, netBlockFor } from './dev/holdScenario.js';
import { installBlackFrameProbe } from './core/BlackFrameProbe.js';
import { installBlackPatchHeal } from './core/BlackPatchHeal.js';
import { viewCover, coverSkipsPaint } from './ui/viewCover.js';
import { FrameSched, SAMPLE_WINDOW, MAX_SAMPLE_MS } from './core/FrameSched.js';
import { AutoProfileSweep } from './systems/AutoProfileSweep.js';
import { gameState as _gameStateRefForProfile } from './core/GameState.js';
// Typeface law's JS mirror: asks for the four B612 faces once at boot; the epoch tells cached textures when the
// face question is settled. OUTSIDE every ladder gate.
import { loadFaces, fontEpoch } from './core/Typeface.js';
import { degToRad, radToDeg, clamp01, clamp } from './core/MathUtil.js';
import { gameClock, gameEarthAngleRad, SEEDED_RUN_DATE_MS } from './systems/GameDate.js';

// The game's ONE date (Reality 7): the first-start real date + ship days (SunStorms.dateMs) + the world seconds since it moved. The globe
// turns by GMST of it, the real-sky dots, her start orbit, the ground readers and the sun / Moon seed read the same clock.
// Dev host + `?shot` only: `window.__setGameDate(ms)` (below) sets `_devGameDateMs`; NaN = the normal date. Nothing else writes it, so off a
// dev host the source is exactly `sunStorms.dateMs()`. The hook also resets the clock's sum, so the date is `ms` at once (even when the
// clock had no date yet) and keeps ticking with the world clock.
let _devGameDateMs = NaN;
gameClock.setSource(() => (Number.isFinite(_devGameDateMs) ? _devGameDateMs : sunStorms.dateMs()));


// ============================================================================
// GLOBALS
// ============================================================================
let sceneManager;
let earth;
let starfield;
let sunLight;
let leashVisual = null;   // built after the capture-net visual (CAPTURE_NET on), updated each frame
let motherCarriedRoot = null;   // identity group: net / leash / lasso / furnace drawings that ride with the mother (see _syncMotherCarried)
// `?bfp=1|2` black-flicker probe (js/core/BlackFrameProbe.js). Null in normal play: the per-frame hook is one falsy check.
let blackFrameProbe = null;
let blackPatchHeal = null; // black-box self-repair (core/BlackPatchHeal.js); ?heal=0 builds nothing
// One-frame draw-call meter, armed only by window.__scbDrawCalls() inside the ?shot block. Null in normal play.
let _shotDrawMeter = null;
let lastTime = 0;

// `?logPause=1`: opt-in per-second pause/state log, parsed once at module load. The gameLoop emits a one-line
// summary every ~1 s; shows which `gameState.currentState` is live when the game looks paused but the GPU is busy.
const _logPauseEnabled = (() => {
  try {
    return new URLSearchParams(devSearch(window.location)).get('logPause') === '1';
  } catch (_e) { return false; }
})();
let _logPauseLastEmit = 0;
let _logPauseFramesRendered = 0;
let _logPauseFramesSkipped = 0;
if (_logPauseEnabled) {
  console.info('[logPause] enabled via ?logPause=1. Per-second pause/state diagnostic active');
}

// `?logBoot=1`: opt-in boot timeline profiler. Captures `performance.now()` deltas between init phases (catalog
// load, scene/earth construct, debris build, renderer.compile, first rAF, first frame, async texture loads) and
// dumps a sorted summary so the dominant phase pops out. The Mac fan reacts to brief die-temp impulses, so boot
// spikes matter, not only steady CPU%.
// External modules call `window.__bootMark?.('phase')`; the global is attached only when the flag is on.
const _logBootEnabled = (() => {
  try {
    return new URLSearchParams(devSearch(window.location)).get('logBoot') === '1';
  } catch (_e) { return false; }
})();
const _bootT0 = (typeof performance !== 'undefined') ? performance.now() : 0;
let _bootMarks = [];
let _bootFirstFrameMarked = false;
// Marks keep being appended (init phases, audio lifecycle, per-frame spikes); `window.__dumpBootTimeline()` snapshots
// at any moment. Auto-capture window is 60 s.
const _bootSpikeWindowMs = 60_000;
const _bootSpikeThresholdMs = 30; // Any render() > 30 ms is recorded as a spike
let _bootSpikeCount = 0;
function _bootMark(phase) {
  if (!_logBootEnabled) return;
  const t = performance.now() - _bootT0;
  const prev = _bootMarks.length ? _bootMarks[_bootMarks.length - 1].t : 0;
  _bootMarks.push({ phase, t, dt: t - prev });
}
/**
 * Spike detector, called from gameLoop with the elapsed render time. Marks renders over the threshold so post-boot
 * spikes (entering ORBITAL_VIEW, opening Strategic Map) are captured. Stops after 60 s to bound memory.
 */
function _bootSpikeDetect(renderMs) {
  if (!_logBootEnabled) return;
  const t = performance.now() - _bootT0;
  if (t > _bootSpikeWindowMs) return;
  if (renderMs > _bootSpikeThresholdMs) {
    _bootSpikeCount++;
    _bootMark(`SPIKE: render() took ${renderMs.toFixed(1)} ms`);
  }
}
function _emitBootTimeline(reason) {
  if (!_logBootEnabled) return;
  const pad = (n, w) => String(Math.round(n)).padStart(w);
  console.group(`[logBoot] BOOT TIMELINE. ${reason} (T0 = main.js eval, after imports)`);
  for (const m of _bootMarks) {
    console.log(`[logBoot] T+${pad(m.t, 5)}ms  (+${pad(m.dt, 4)}ms)  ${m.phase}`);
  }
  const top = _bootMarks.slice().sort((a, b) => b.dt - a.dt).slice(0, 8);
  console.log('[logBoot] --- TOP 8 PHASES BY DURATION ---');
  for (const m of top) {
    console.log(`[logBoot]   +${pad(m.dt, 4)}ms  @ T+${pad(m.t, 5)}ms  ${m.phase}`);
  }
  console.log(`[logBoot] total marks=${_bootMarks.length} spike-detections=${_bootSpikeCount}`);
  console.groupEnd();
}
if (_logBootEnabled) {
  console.info('[logBoot] enabled via ?logBoot=1. Boot timeline diagnostic active. Call window.__dumpBootTimeline() from DevTools at any moment to snapshot.');
  if (typeof window !== 'undefined') {
    window.__bootMark = _bootMark;
    window.__dumpBootTimeline = () => _emitBootTimeline('on-demand dump');
  }
  _bootMark('main.js eval (post-imports, T0)');
}

// rAF gate: `_rafScheduled` debounce. gameLoop must not re-schedule `requestAnimationFrame(gameLoop)` every tick: a
// pumping rAF keeps the compositor awake (~40 % Renderer GPU while paused) even when render() is skipped. Next-frame
// scheduling goes through `_scheduleNextFrame()`, which dedups via `_rafScheduled`; gameLoop re-schedules only when
// there is real work. Wake hooks (visibility change, PAUSE_RESUME) call `_scheduleNextFrame()` to restart the loop.
let _rafScheduled = false;
// The pending rAF's id, so every pending frame is cancellable. Without it a wake hook (focus, PAUSE_RESUME,
// STATE_CHANGE, visibilitychange) firing while an rAF was pending scheduled a SECOND loop, permanently.
let _rafHandle = 0;
// Belt-and-braces for the same leak: all rAF callbacks of one animation frame share ONE DOMHighResTimeStamp, so a
// gameLoop entry with the SAME timestamp is a duplicate loop; it returns without rescheduling and dies.
let _lastLoopTs = -1;
// Window-blur throttle flag. `visibilitychange` fires only when the *tab* is hidden, not on Cmd-Tab to another app
// (`document.hidden` stays false), so the sim pauses on `window blur/focus` and sets this flag. The
// `document.hasFocus()` cross-check in the blur handler filters false positives (DevTools, iframe, child popup).
// See archive/GPU_PROFILING_REPORT.md §14.1.
let _windowBlurred = false;
// Pause card on focus loss and on a key pause (P / Esc): the freeze stays; the first click/tap/key resumes (restore code in
// the focus handler). A key-pause lift also unpauses through InputManager.togglePause (the one body; it emits PAUSE_RESUME).
// "Report a problem" button on the card (Telemetry 6): `_reportProblem` is built later, where the play log starts.
let _reportProblem = null;
const focusPauseCard = new FocusPauseCard({
  onReport: () => _reportProblem && _reportProblem.open(),
  isReporting: () => !!(_reportProblem && _reportProblem.isOpen()),
  isRunning: () => gameState.isGameplay(),
  isPaused: () => !!(gameFlowManager && gameFlowManager.paused),
  touch: () => TouchControls.detect(),
  resume: () => {
    _windowBlurred = false;
    onboardingDirector?.setFrozen(document.hidden);
    lastTime = performance.now();
    _syncAudioCtxState();
    _flushScheduledFrame();
  },
  unpause: () => { if (gameFlowManager && gameFlowManager.paused && inputManager) inputManager.togglePause(); },
});
// Last keepalive present timestamp while blurred (see the gameLoop blurred branch).
let _blurKeepalivePresentTs = 0;
// Tracks every _scheduleNextFrame() call (caller + when); one console row per second under `?logPause=1`.
let _rafCallerCounts = Object.create(null);
let _rafLastReport = 0;
// Pending throttle setTimeout handle: STATE_CHANGE and PAUSE_RESUME cancel it and reschedule at the new state's
// interval (else transitions lag up to 200 ms).
let _scheduleTimeoutHandle = null;

/**
 * State-aware rAF dispatch interval (ms): 0 follows display refresh (active gameplay only); >0 throttles via
 * setTimeout before rAF (menu / pause / hidden), letting the browser and Apple Silicon efficiency cores sleep
 * (lower Energy Impact, which drives the SMC fan). Not noticeable on UI screens: the camera barely moves and the
 * entity sim is already at 10 %.
 */
function _getScheduleIntervalMs() {
  // ESC pause: 5 Hz; render() is skipped anyway.
  if (gameFlowManager.paused) return 200;
 // Tab hidden: gameLoop early-returns at `document.hidden` without calling _scheduleNextFrame, so this branch is
 // only hit when an event listener wakes the loop while hidden.
 if (document.hidden) return 200;
 // Window blurred (Cmd-Tab / click into another app): still ON-SCREEN, so ~30 fps; a 30 fps present cadence leaves
 // the compositor no purge window (black-rectangle flicker persisted with 5 Hz keepalive presents). The sim stays
 // frozen (gameLoop blurred branch); only present cost remains.
 if (_windowBlurred) return 33;
  // Menu / Briefing / Shop / Game-over / Win: 30 Hz is indistinguishable from display refresh for static-camera
  // scenes (entity sim already runs at 10 % speed in `!isActive`); cuts compositor + JS work 2-4×.
  if (!gameState.isGameplay()) return 33; // ~30 fps
  // Active gameplay — display refresh.
  return 0;
}

function _scheduleNextFrame() {
  if (_logPauseEnabled) {
    // Caller histogram: take only the location part of the stack row.
    const stack = new Error().stack || '';
    const lines = stack.split('\n');
    // Skip the Error() row + this function's row → caller is index 2.
    const caller = (lines[2] || lines[1] || '?').trim().replace(/^at\s+/, '');
    _rafCallerCounts[caller] = (_rafCallerCounts[caller] || 0) + 1;
  }
  if (_rafScheduled) return;
  _rafScheduled = true;
  const intervalMs = _getScheduleIntervalMs();
  if (intervalMs > 0) {
    _scheduleTimeoutHandle = setTimeout(() => {
      _scheduleTimeoutHandle = null;
      _rafHandle = requestAnimationFrame(gameLoop);
    }, intervalMs);
  } else {
    _rafHandle = requestAnimationFrame(gameLoop);
  }
}

/**
 * Cancel any pending throttle setTimeout and reschedule immediately at the current state's interval. Call from
 * handlers that change the required frame rate (STATE_CHANGE, PAUSE_RESUME, PAUSE_MENU, visibility).
 */
function _flushScheduledFrame() {
  if (_scheduleTimeoutHandle != null) {
    clearTimeout(_scheduleTimeoutHandle);
    _scheduleTimeoutHandle = null;
  }
  // A directly-pending rAF must be cancelled too, or this flush schedules a SECOND loop beside it; both reschedule
  // at the end of their own gameLoop entry and survive forever (doubling every frame's sim + composer render).
  if (_rafHandle) {
    cancelAnimationFrame(_rafHandle);
    _rafHandle = 0;
  }
  _rafScheduled = false;
  _scheduleNextFrame();
}

/**
 * Predicate: should the AudioContext be 'running' now? False for paused, hidden tab, menu / briefing / shop;
 * true for active gameplay AND end-screens (GAME_OVER / WIN stings may still play).
 */
function _shouldAudioRun() {
  if (!audioSystem || !audioSystem.ctx) return false;
  if (gameFlowManager.paused) return false;
  if (document.hidden) return false;
  if (_windowBlurred) return false; // app-switch via Cmd-Tab
  if (gameState.isGameplay()) return true;
  // End-screen stings: keep ctx alive.
  if (gameState.currentState === GameStates.GAME_OVER) return true;
  if (gameState.currentState === GameStates.WIN) return true;
  return false; // MENU, BRIEFING, SHOP
}

/**
 * Single suspend/resume point for the AudioContext. Idempotent: acts only when `ctx.state` disagrees with policy.
 * Called from STATE_CHANGE, PAUSE_RESUME, PAUSE_MENU, visibilitychange, window blur/focus, and the gameLoop pause branch.
 */
function _syncAudioCtxState() {
  if (!audioSystem || !audioSystem.ctx) return;
  const should = _shouldAudioRun();
  const state = audioSystem.ctx.state;
  // 'interrupted' is WebKit's non-standard park state: an iPadOS audio interruption that ended while the page was
  // hidden stays there on return (visibilitychange lands HERE; the one-shot InputManager unlock never re-fires).
  // Resuming from it is the only way sound comes back; pinned (test-main-wiring). 'closed' is never resumed.
  if (should && (state === 'suspended' || state === 'interrupted')) {
    const p = audioSystem.ctx.resume();
    if (p && typeof p.catch === 'function') p.catch(() => {});   // never an unhandled rejection
  } else if (!should && state === 'running') {
    audioSystem.ctx.suspend();
  }
}

/**
 * Hide the whole HUD overlay during pause (silences CSS animations / composite work on `.hud-panel`). Uses
 * `visibility: hidden`, not `display: none`, to avoid layout churn on every toggle. The pause card (FocusPauseCard) lives
 * outside `#hud-overlay` (on `document.body`), so it stays visible.
 * @param {boolean} hide
 */
function _setHudHidden(hide) {
  const hud = document.getElementById('hud-overlay');
  if (hud) hud.style.visibility = hide ? 'hidden' : 'visible';
  // Body-mounted priority panels (mission objective + control mode) live OUTSIDE #hud-overlay but must still hide
  // on pause/menu.
  if (typeof document.querySelectorAll === 'function') {
    document.querySelectorAll('.hud-top-priority').forEach((el) => {
      el.style.visibility = hide ? 'hidden' : 'visible';
    });
  }
}
function _emitRafCallerDiagnostic(timestamp) {
  if (!_logPauseEnabled) return;
  if (timestamp - _rafLastReport < 1000) return;
  _rafLastReport = timestamp;
  const entries = Object.entries(_rafCallerCounts);
  if (entries.length === 0) return;
  _rafCallerCounts = Object.create(null);
  const summary = entries
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${v}× ${k}`)
    .join(' | ');
  console.log(`[logPause] _scheduleNextFrame callers/s: ${summary}`);
}

// Adaptive frame schedule (the policy laws live in js/core/FrameSched.js; this block owns the loop state). Pacing is
// "draw every Nth refresh" by FRAME COUNTING against the MEASURED rAF period, never a time threshold (a ms interval
// against a 120 Hz rAF stream skips unevenly: judder).
let frameCount = 0;
// Rolling rAF-to-rAF deltas (bounded at FrameSched.SAMPLE_WINDOW; deltas over MAX_SAMPLE_MS are scheduling gaps,
// not display cadence, and are dropped).
const _rafDeltas = [];
let _lastRafTs = 0;
// Last boost-worthy input (pointer / touch / wheel / key / pane edge / purchase), on the rAF/performance.now clock.
let _schedLastInputMs = -1e9;
let _schedTick = 0;                 // rAF-entry counter for the Nth-beat draw
// The cadence median is CACHED, recomputed on drawn ticks only (a skipped tick must not pay a 30-sample clone+sort),
// and plan() reads ONE reused args object (no per-frame allocation). null until the sample window fills → N = 1.
let _rafPeriodMs = null;
const _planArgs = { cover: 'none', nowMs: 0, lastInputMs: 0, riding: false, dragLive: false, mechLive: false, mapRest: false, periodMs: null, perf: Constants.PERF };
// Map-floor rest rate (sky-speed-1119): ONE reused args object for FrameSched.mapRest, and the settled map floor (4-5, null while
// riding / off the ladder) that the bloom gate below reads on drawn frames.
const _mapRestArgs = { floor: null, clockStep: 1, trip: false, viewMotion: false, perf: Constants.PERF };
let _mapFloorSettled = null;
let _launchCeremonyLive = false;    // intro ride (LAUNCH_CEREMONY_* events)
// The published policy witness (one object, fields mutated per frame; the headless gate asserts POLICY, mode + n,
// never fps: SwiftShader runs ~4 fps and its measured period clamps N to 1 by design).
const _frameSched = { mode: 'rest', n: 1 };
if (typeof window !== 'undefined' && isDevHost()) window.__frameSched = _frameSched;
// Scratch for the arrow-blanking shim around inputManager.processInput (one reused object).
const _turnSaved = { up: false, down: false, left: false, right: false };
/** Note a boost-worthy input on the rAF clock (passive; never wakes the loop —
 *  in gameplay the loop always has a pending rAF, so the next entry sees it). */
function _noteSchedInput() {
  _schedLastInputMs = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}
/** One real input (pointer, touch, wheel, key): the frame schedule boost AND the shared-iPad idle clock. Used by the capture-phase
 *  listener set below only: `_noteSchedInput` is also called for programmatic edges (a pane sliding by itself), which are not input. */
function _noteRealInput() {
  _noteSchedInput();
  if (_idleKit) _idleKit.noteInput();
  _menuUntouchedSince = performance.now();   // the menu freeze's own clock (also while the card is up)
  if (_menuFrozen) _wakeMenuFreeze();        // the waking tap is not swallowed: passive listener, the target still gets it
}
/** Show mode: the untouched start screen freezes into a still picture after `_menuFreezeS` seconds.
 *  `_menuUntouchedSince` is set at boot, on entering MENU and on every real input; `_menuFrozen` is true
 *  from the freeze until the wake. Both loops stop: gameLoop returns without scheduling, and the hero scene's own rAF is paused. */
let _menuUntouchedSince = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
let _menuFrozen = false;
let _menuFreezeS = MENU_FREEZE_S;
function _menuHeroScene() { return (menuScreen && menuScreen._menuScene3D) || null; }
/** Called from gameLoop (the menu runs at ~30 fps, so every frame sees it). True = stop here, schedule nothing. */
function _menuShouldFreeze(nowMs) {
  if (!shouldFreezeMenu({ showOn: showMode.isOn(), state: gameState.currentState, nowMs, menuUntouchedSince: _menuUntouchedSince, freezeS: _menuFreezeS })) return false;
  _menuFrozen = true;
  const hero = _menuHeroScene();
  if (hero && typeof hero.pause === 'function') hero.pause();
  return true;
}
/** Wake both loops at once; only when frozen (callers check). Counts from now again. */
function _wakeMenuFreeze() {
  _menuFrozen = false;
  _menuUntouchedSince = performance.now();
  lastTime = _menuUntouchedSince;
  const hero = _menuHeroScene();
  if (hero && typeof hero.resume === 'function') hero.resume();
  _flushScheduledFrame();
}
/** Shared-iPad show mode: the idle clock + "Still playing?" card, built once at boot (see `wireStillPlaying`). */
let _idleKit = null;
/** Demo mode's end after mission 1 (DemoEnd.js): its card and walk-away clock, built once at boot. */
let _demoEndKit = null;

// mechLive: is any mother actuator (flower / ROSA furl / ROSA feather / ROSA wing tilt / struts) ACTUALLY MOVING
// right now? Detected from motion, never from intent/target latches or armManager.strutsDeployed(): both can read
// true while nothing moves (a daughter strut resting open at 90°). The scheduler runs on EVERY rAF entry, before
// the sim; the sim (and these actuators) only advance on DRAWN ticks, after it. So the comparison is latched once
// per DRAWN frame, after armManager.update, and consumed at the NEXT frame's plan() site (comparing at the plan
// site itself would throw away a skipped tick's unchanged read).
let _mechLive = false;
// Two reused arrays, swapped by re-filling `_mechCur` then copying into `_mechPrev` (never allocate per frame).
let _mechPrev = [];
let _mechCur = [];
// A live mechanism reads as "moving" above a SPEED, not a per-frame step, so the answer agrees at both frame rates
// (10 fps hold vs native boost); an eased motion near its end can otherwise flip-flop. ~0.34°/s (1e-4 rad per
// 60 Hz frame); every real actuator is far above it (the slowest slew is 15°/s = 0.26 rad/s).
const MECH_EPS_RAD_PER_S = 0.006;

/** Fill `out` (a reused array) with this drawn frame's live actuator values. Guards every read (player/armManager
 *  may be absent before boot); a throw here must read as "not moving", never crash the loop. @returns {number[]} `out`. */
function _fillMechValues(out) {
  out.length = 0;
  try {
    if (player) {
      out.push(player._flowerThetaRad || 0);
      // a held petal swings while the shared angle stands still; four values, always (same length every frame)
      if (typeof player.petalThetaRad === 'function') {
        for (const az of Constants.THERMAL.FLOWER.AZIMUTHS_DEG) out.push(player.petalThetaRad(az) || 0);
      }
      out.push(player._rosaFurlProgress || 0);
      out.push(player._rosaFeatherProgress || 0);
      out.push(player.panelRightPivot ? player.panelRightPivot.rotation.x : 0);
      out.push(player.panelLeftPivot ? player.panelLeftPivot.rotation.x : 0);
    }
    if (armManager && Array.isArray(armManager.arms)) {
      for (const arm of armManager.arms) {
        out.push((arm && typeof arm.getAimAlpha === 'function') ? arm.getAimAlpha() : 0);
      }
    }
  } catch (e) { /* a throw here reads as "not moving" — never crash the loop */ }
  return out;
}

// Quality tier auto-adapt rolling FPS history + cooldown counter. Owned here (not in SceneManager) so the gameLoop
// owns both the producer (frame timing) and the consumer (runtimeAdapt); SceneManager owns renderer/post state via
// sceneManager.applyTier().
const _fpsHistory = [];
let _framesSinceLastTierChange = Constants.PERF.ADAPT_COOLDOWN_FRAMES; // start "cooled down" so the first decision is gated only by history length
const _ADAPT_CHECK_INTERVAL = 60; // call runtimeAdapt every N frames

// Runtime-adapt holdoff while the ladder is actually moving (mid-ride, or within the derived 900 ms gesture+settle
// window of the last ladder input — LadderController.ADAPT_HOLDOFF_MS). Ride frames are camera-flight transients
// (FOV/near/far swaps, full-disc Earth fill, first-use texture binds); feeding them to runtimeAdapt flip-flops the
// tier on boundary machines, and every applyTier() rebuild is a visible full-screen flash. While held off we neither
// SAMPLE fps history nor RUN the check. Constants.LADDER.ENABLED short-circuits first (flag off: byte-identical).
const _ladderAdaptHoldoff = (nowMs) => !!(Constants.LADDER && Constants.LADDER.ENABLED &&
  ladderController && ladderController.adaptHoldoff && ladderController.adaptHoldoff(nowMs));

// Draw-call profiling frame counter (separate from _ADAPT_CHECK_INTERVAL).
let _profileFrameCount = 0;

// GPU probe one-shot flag: once the probe window completes (GPU_PROBE_FRAMES samples) we check the median and
// optionally downshift; then the probe is disabled for the session.
let _gpuProbeComplete = false;

// Once-only flag: the sound-system prewarm is scheduled after the first draw has finished (independent of ?logBoot,
// which gates only the marks).
let _audioPrewarmScheduled = false;

// Perf warmup/settle guard (Constants.PERF.ADAPT_WARMUP_MS). Timestamp (rAF / performance.now clock) before which
// adaptive tier changes are suppressed, so startup transients (shader compile, texture upload, scene build) can't
// trigger a spurious permanent downgrade. Initialised on the first active frame and re-armed on each
// GAME_STATE_CHANGE into a heavier (non-MENU) state.
let _perfSettleUntil = 0;

// Catch slo-mo state
let slowMoTimer = 0;
let slowMoFactor = 1.0;

// Game time ×8 while the wheels turn her (SimClock; DECISIONS §57 row 5). One instance; its gate inputs are ONE reused
// object filled per frame in gameLoop (no allocation).
const _simClock = new SimClock();
let _playRecorder = null;   // the play log (PlayRecorder), built at the end of init(); the game loop feeds it the game clock
const _simSig = {
  gameplay: false, dance: false, paused: false, worldHold: false, taRate: 1, trip: false, slowMo: false,
  netInFlight: false, lasso: false, netLineup: false, ceremony: false, leash: false, conjunction: false, daughterByHand: false, arrowKeys: false,
};

// Scratch outputs for `orbitToSceneCartesianInto` in the per-frame approach-distance check (APPROACH state).
const _approachCartPos = { x: 0, y: 0, z: 0 };
const _approachCartVel = { x: 0, y: 0, z: 0 };
const _approachTargetVec3 = new THREE.Vector3();
// Scratch for the per-frame lasso forward-dir (avoids a Vector3 alloc each frame).
const _lassoVelScratch = new THREE.Vector3();

// Entities
let player;
let debrisField;
let fieldRegistry; // the debris fields by height and which of their pieces are left (FIELDS_BY_HEIGHT)
let activeSatellites;
let resupplySatellite; // the resupply satellite's look (its own group; never an ActiveSatellite)
let armManager;
let floorWordsStore = null;   // which floors' "LEO means ..." line this player has seen (built in init, read in the game loop)
let motherCallouts;
// Systems (targetSelector, kesslerSystem, trawlManager imported as singletons above)
let cameraSystem;
let commsSystem;
let autoLockController;
/** Live OUT-OF-RANGE flag for the selected target, fed into the OnboardingDirector contextProvider for the
 *  `range_wall` gate. */
let _onboardingTargetOutOfRange = false;
let touchActionChip = null;   // the touch net / daughter button (glass only)
let touchVerbButton = null;   // FLY THERE (floor 4) and DE-SPIN (floors 2-3, hold) - glass only
let whereNextList = null;     // the "where next" list floor 4 hosts (ui/WhereNextList.js); built in the ladder block
let fateList = null;          // the fate list of a big catch (ui/FateList.js); built after the input manager, U opens it
let whereNextJumpOwed = false; // the choice opened and the ladder has not yet taken her to floor 4
/**
 * Take her to floor 4 once, when the "where next" choice opens. A jump the ladder refuses (a ride is running, it is
 * not engaged yet) is tried again each frame until she is there; it never pulls her back after that, and it waits
 * while the depot drawer is open. Leaving floor 4 keeps the choice pending (the list is there again on return).
 */
function whereNextJump() {
  if (!whereNextJumpOwed || !ladderController) return;
  if (!ladderController.isActive()) return;
  if (ladderController.isRiding()) return;
  if (ladderController.currentFloor() === 4) { whereNextJumpOwed = false; return; }
  if (gameFlowManager && gameFlowManager.isDepotStopPending()) return;
  ladderController.jump({ toFloor: 4 });
}
/**
 * The game would swallow a Space - the same cases as the FLY THERE chip's `isInputBlocked` (the chip exists on glass
 * only; the list also takes mouse clicks). A tap on a "where next" row does nothing then.
 */
function whereNextInputBlocked() {
  return !gameState.isGameplay() || !!(gameFlowManager && gameFlowManager.paused)
    || !!(codexViewerUI && codexViewerUI.isVisible && codexViewerUI.isVisible())
    || !!(hotkeyOverlay && hotkeyOverlay.isVisible && hotkeyOverlay.isVisible())
    || !!(debrisMap && debrisMap.isVisible && debrisMap.isVisible())
    || !!(cameraSystem && ((cameraSystem._launchCeremony && cameraSystem._launchCeremony.active)
      || (cameraSystem._netCeremony && cameraSystem._netCeremony.active)));
}
/**
 * The ONE daughter that D would launch at the selected piece, and can she go. SEND DAUGHTER is
 * offered only for her (one helper feeds `hasDaughter`, the far state, the range-wall `daughterReady` flag and the
 * "daughter" line chips), so no chip offers a launch the game would refuse. D's own choice, mirrored:
 *   · a DOCKED daughter selected with 1-4 is the one (InputManager KeyD -> deployArmByIndex), else
 *   · ArmManager.deployArm: the type by mass (a piece above SPINNER_MAX_CAPTURE_MASS wants a weaver, else a spinner),
 *     `_findDockedArm` (docked, spring charged, fuel > 5, not held back for aiming; the dock best aligned with the
 *     piece, else the most fuel), the other type when the first has none.
 * She can go when she passes that same gate, still has nets, can hold the piece's mass (ArmUnit.deploy) and the piece is
 * within her reach (tetherMax x ARM_DEPLOY_RANGE_FRACTION, the "Target 492m away (max 400m)" refusal), and the game's
 * `ArmManager.daughterLaunchReadiness` agrees (safe mode, ARM power). An "any daughter" test is wrong: the daughter
 * D picks can be out of reach.
 * @param {object} [target] the piece (default: the selected one; none = no mass or reach test)
 */
function _daughterReadyWithNets(target) {
  const arms = armManager && Array.isArray(armManager.arms) ? armManager.arms : null;
  if (!arms) return false;
  const S = Constants.ARM_STATES;
  const t = target !== undefined ? target
    : (targetSelector && targetSelector.getActiveTarget ? targetSelector.getActiveTarget() : null);
  const gate = (a) => !!a && a.state === S.DOCKED && !!a.springCharged && a.fuel > 5 && !a._aimReserved;
  const sel = armManager.selectedArmIndex >= 0 ? arms[armManager.selectedArmIndex] : null;
  // The game's own launch rule (safe mode, ARM power, the arm deployArm picks and its mass), read without
  // side effects. The two branches below mirror KeyD (InputManager): a daughter picked with 1-4 and docked launches by
  // index (deployArmByIndex: safe mode and ARM power refuse; nothing else the query adds), else deployArm (the query's
  // `ready`). Both then pass the checks below that the query does not make (nets, reach of THAT arm).
  const readiness = typeof armManager.daughterLaunchReadiness === 'function' ? armManager.daughterLaunchReadiness(t || null) : null;
  let arm = null;
  if (sel && sel.state === S.DOCKED) {
    if (readiness && (readiness.why === 'safe' || readiness.why === 'power')) return false;
    arm = sel;
  } else if (readiness && !readiness.ready) {
    return false;
  } else if (typeof armManager._findDockedArm === 'function') {
    const mass = (t && t.mass) || 1;
    const want = mass > Constants.SPINNER_MAX_CAPTURE_MASS ? 'weaver' : 'spinner';
    let dir = null;
    const ps = armManager.playerSatellite;
    if (t && t._scenePosition && ps) {
      const pp = ps.position || (ps.mesh && ps.mesh.position);
      if (pp) {
        dir = t._scenePosition.clone().sub(pp);
        if (ps.quaternion) dir.applyQuaternion(ps.quaternion.clone().invert());
      }
    }
    arm = armManager._findDockedArm(want, dir) || armManager._findDockedArm(want === 'weaver' ? 'spinner' : 'weaver', dir);
  }
  if (!gate(arm)) return false;
  if (typeof arm.getNetInventory === 'function' && arm.getNetInventory() <= 0) return false;
  if (t && arm.config) {
    if ((t.mass || 0) > arm.config.maxCaptureMass) return false;
    const tp = t._scenePosition;
    if (tp && arm.position && arm.config.tetherMax > 0) {
      const dx = tp.x - arm.position.x, dy = tp.y - arm.position.y, dz = tp.z - arm.position.z;
      if (Math.sqrt(dx * dx + dy * dy + dz * dz) / Constants.SCENE_UNITS_PER_METER > arm.config.tetherMax * Constants.ARM_DEPLOY_RANGE_FRACTION) return false;
    }
    // D would still be refused while the ship must hold still (a hand-off running...) and her strut cannot reach the piece:
    // ArmManager.launchHoldRefusal, the D press's own answer. No chip, no "can send" until it clears.
    if (typeof armManager.launchHoldRefusal === 'function' && armManager.launchHoldRefusal(t, arm)) return false;
  }
  return true;
}
/**
 * R would bring home a daughter that is out and idle - adrift (fuel spent, still on the tether), holding
 * station or trawling - so the REEL chip frees her. KeyR acts on ONE arm (ArmManager.recallClosestDeployed): the
 * selected daughter if she can be recalled, else the closest recallable one. So this asks about THAT arm:
 * the selected recallable arm must be idle; with no selected recallable arm, every recallable arm must be idle
 * (whichever is closest).
 * Recallable = the game's own rule: not docked / expended / returning / docking / holding a catch / carrying one /
 * cut loose. Not mid-flight (REEL would cancel the catch she was sent for).
 */
function _daughterReelable() {
  const arms = armManager && Array.isArray(armManager.arms) ? armManager.arms : null;
  if (!arms) return false;
  const S = Constants.ARM_STATES;
  const recallable = (a) => !!a && !a.isDetached && !a._carry
    && a.state !== S.DOCKED && a.state !== S.EXPENDED && a.state !== S.RETURNING && a.state !== S.DOCKING
    && a.state !== S.HOLDING_CATCH && !/^CARRY_/.test(String(a.state));
  const idle = (a) => a.state === S.ADRIFT || a.state === S.STATION_KEEP || a.state === S.TRAWLING;
  const sel = armManager.selectedArmIndex >= 0 ? arms[armManager.selectedArmIndex] : null;
  if (sel && recallable(sel)) return idle(sel);
  const out = arms.filter(recallable);
  return out.length > 0 && out.every(idle);
}
/**
 * For a selected piece beyond net reach, once the tutorial is over: can a docked daughter with nets reach it
 * (InputManager's own test for OUT_OF_NET_RANGE_LINE), and is the autopilot already flying? null = no piece, or the
 * tutorial still teaches (its range-wall beat owns the autopilot lesson).
 */
function _touchFarState() {
  if (!onboardingDirector || !onboardingDirector.isMastered()) return null;
  const t = targetSelector && targetSelector.getActiveTarget ? targetSelector.getActiveTarget() : null;
  if (!t) return null;
  let daughterCan = false;
  try { daughterCan = !!(inputManager && inputManager._beyondNetReachButDaughterCan(t)) && _daughterReadyWithNets(t); } catch (_e) { /* best-effort */ }
  return { daughterCan, autopilot: !!(autopilotSystem && autopilotSystem.engaged) };
}
let _onboardingTargetInRange = false;   // the selected target is within net reach (the range wall's net nudge)
let missionCoach;
let approachCostLine;
let issConjunctionBoss;
let starlinkCascadeBoss;
let resourceSystem;
let rangeMap = null;          // the orbital range map beside the where-next list (ui/RangeMap.js); built in the ladder block
let routeMap = null;          // the floor 3 route map (ui/RouteMap.js; Sky 54): the routes drawn from her ship when zoomed out; built with the where-next list
let missionGasTally = null;   // "this mission" engine gas for the range map's second gas line (built with the where-next list)
let sensorSystem;
let cargoSystem;
let conjunctionSystem;
let skillsSystem;
let skillsPane;
let testsPane = null;
let lassoSystem;
let rewardSystem;
let codexSystem;
let spaceWeatherSystem;
let subsystemEvents;
let autopilotSystem;
let collisionAvoidanceSystem;
let missionEventSystem;
let reputationSystem;
let environmentSystem;

// UI
let hud;
let menuScreen;
let updateWatch;      // the menu UPDATE card's watcher (flag-independent)
let briefingScreen;
let shopScreen;
let gameOverScreen;
let targetReticle;
let navSphere;
let debrisMap = null;
let debrisWireframe;
let dockingReticle;
let velocityStreaks;
let debugOverlay;
let sweepReportUI;
let codexViewerUI;
let glossaryState;
let hotkeyOverlay;
let teachingSystem;
let teachingOverlay;
let onboardingDirector;
let guidanceDirector;

// Zoom Ladder (behind Constants.LADDER.ENABLED)
let wheelRouter;
let ladderController;
/** The ship opens on the player's first action (systems/StartOpening.js); built in init. */
let startOpening = null;
let railIndicator;
// The DETAIL slider (js/ui/DetailSlider.js; owner 2026-09-07: a volume-control-style slider instead of the rail):
// ONE horizontal track in the footer's left slot, one tick per pane-density rung, the thumb at the visible count;
// drag / tap → PaneDensity.setLevel, level 0 = pure scenery. Constructed ONLY inside the LADDER.ENABLED gate; shown
// on F2–F5 by LadderController (`detailSlider` dep); its edge-chrome phase is written per frame in the anchor block
// below; refreshed per frame (≤ 4 Hz inside).
let detailSlider = null;
let touchControls;

// The ONE world-time choke point. Owns dtWorld/warp; pins the shipped base rate whenever the ladder is disengaged.
let timeAuthority;
// The map clock slider (floors 4-5, owner 2026-11-18): the state (MapClock) and its row of buttons. The chosen step is one more
// term in the warp target below; every hold still wins when lower.
const mapClock = new MapClock();
let mapClockSlider = null;
// The globe's `-` / `+` steps (Sky 30, DECISIONS §102 rows 1 and 3): the stack, and the one flag it keeps for the time buttons (the panel and
// the kind boxes keep theirs in RealSkyCard / RealSkyLayer).
let globeSteps = null;
let _globeClockHidden = false;
// Reused per-frame arg object for timeAuthority.update: it runs on the flag-off path too, so no per-frame
// allocation; update destructures synchronously and retains nothing.
const _taFrameArgs = { dtReal: 0, active: false, targetCap: 1, dangerActive: false, daughterOut: false };
// Drawer-open signal: true while the workbench drawer (the ONE pane: SPECS + the F1 REFIT block) is open. Feeds
// TimeAuthority.calmCap so the world clock STOPS while reading (rail: HOLD), the viewCover 'partial' value (the
// frame scheduler's heartbeat) and the camera's turntable gate. Written by _syncWorkbenchPanes (the ONE pane edge)
// from the shell's onOpenChange; false whenever the ladder is off.
let _workbenchPaneOpen = false;
// The WORKBENCH BREAK is open: set on GameFlowManager's WORKBENCH_STOP (after the ride + the pane open took),
// cleared when the hub emits WORKBENCH_RESUME (the drawer closed, from the SAME _syncWorkbenchPanes edge) or when
// gameplay ends. Lives here, not in GameFlowManager's flag, because the END of a break is a drawer edge only the
// hub sees. False whenever the ladder is off.
let _workbenchBreak = false;
// Level-phase sound edge state: last frame's camera leveling flag (rise edge → one LadderSfx settle cue). False
// whenever the ladder is disengaged.
let _ladderLevelingPrev = false;
// Build-stamp floor law: the hub writes `body[data-ladder-floor]` = the engaged floor's id (CSS hides #build-stamp
// for floors ≠ 1: menu + F1 only). Last-written value, so the per-frame block writes the attribute ONLY on change.
// null = no attribute (menu / pause → menu / ?ladder=0 → the stamp shows).
let _ladderFloorAttr = null;
let _introDiveAttr = false;   // body[data-intro-dive] last written: the opening dive is in flight (DECISIONS §107)
let _railFloorPrev = null;   // the floor seen by the last frame's rail rule (a change re-reads the first-visit memory)
let _rail4Known = false;     // this floor-4 visit began with floor 4 already taught: the rail stays hidden for the visit
let _vitalsUnderDrawer = false;   // the meters hide under the open F1 drawer (last written)
// Starfield's constellation MASK, the hub's one writer (owner 2026-09-09 MENU; 2026-11-21 floors 4-5: "constellations should not be
// visible in floor 4"; floor 5 is the page row opened from it). Last-written value: Starfield is touched only on change.
let _constellationMask = null;
function syncConstellationMask(state = gameState.currentState) {
  if (!starfield || typeof starfield.setMenuSuppressed !== 'function') return;
  // The core's floorId (allocation-free; it holds the real floor through a pause, a ride and the opening dive's first frames).
  const l = ladderController && ladderController.ladder;
  const floor = (l && l.floorId) ? l.floorId() : null;
  const want = constellationMaskWanted(state === GameStates.MENU, floor);
  if (want === _constellationMask) return;
  _constellationMask = want;
  starfield.setMenuSuppressed(want);
}

// F6 (NAVCOM) floor content orchestrator. Constructed in the ladder block, injected into LadderController
// (activates/ticks on F6), and ticked explicitly from the loop with the live projector below.
let navcomFloor;
// The trigger's memory for the floor-4 turn to the focused field (EarthTurn.earthTurnTrigger).
let f4WasSettled = false;
let f4LastFocusId = null;

// Floor orchestrators F5 (PROX NET), F7 (SDA), F3 (HULL CAM). Same lifecycle as navcomFloor: constructed in the
// ladder block, injected into LadderController (which owns activate/deactivate + Space verbs), ticked from the loop
// below. Inert while LADDER.ENABLED is false.
let proxNetFloor;
// The daughters' reach as a faint wire sphere round the mother on floors 2-3 (ui/DaughterReachBubble.js, plan sky-bubble-1119).
let daughterReachBubble = null;
let sdaFloor;
// The row of pages to the right of the globe (ui/PageRow.js, plan sky-top-1121): floor 4 is the top floor, floor 5's chart is page 1.
let pageRow = null;
let pageRowLastT = 0;   // the frame time the row last ticked (ms)
// The real catalogue as dots on floors 4-5 (ui/RealSkyLayer.js, plan sky-1116). Built in the ladder block; its clock is ticked from gameLoop.
let realSkyLayer = null;
let realSkyPanel = null;   // its object panel (RealSkyCard), for the frame loop: the time buttons tell it whether they are on screen (Sky 30 F)
let hullcamFloor;
// The F1 REFIT section engine (RefitPane: the seven-subsystem index, the ranked fits, BUY, the wallet). A HOSTED
// section engine: renders into the slot the WorkbenchPane shell mounts it in; owns no root / tab / slide.
// UNLIKE the floor orchestrators above it is only CONSTRUCTED while Constants.LADDER.ENABLED is true: a ?ladder=0
// boot builds no pane, wires no onPartClick, and the shipped part-click → Library path stays byte-identical
// (pinned in test-LadderController).
let refitPane;
// The SPECS section engine (LibraryPane: the shipped viewer's entry as a dossier: portrait, summary, specs,
// RELATED). Hosted by the WorkbenchPane shell like refitPane. Same construction law: built ONLY while
// Constants.LADDER.ENABLED is true, so a ?ladder=0 boot keeps every shipped codex path (part click → full-screen
// Library, I key, deep links) byte-identical (pinned in test-LadderController).
let libraryPane;
// The ONE workbench pane (js/ui/WorkbenchPane.js): the drawer, left on every floor (§13 r5; gestures follow it,
// §13 r6), hosts BOTH engines above (Identity → Upgrade → Learn) and owns the root, the footer-band SPECS tab, the
// slide, the idle fade, the edge-chrome tab phase, the invitation glow, ONE open state and ONE onOpenChange edge.
// Everything the hub says to the workbench goes through it; the engines are touched only at construction. Built
// ONLY inside the LADDER gate.
let workbenchPane;
// The CARGO pane (js/ui/hud/CargoPane.js): the manifest + SELL / SELL ALL / -> ELEVATOR over ShopScreen's public
// wrappers, a pane-density rung. Built ONLY inside the LADDER.ENABLED gate (a ?ladder=0 boot builds no pane,
// pushes no rung).
let cargoPane = null;
// Left-arm overlay riders (Cargo → Orbit → Autopilot → Pin). Built ONCE inside the LADDER gate after the panes exist.
let _leftRiders = null;
// SAFETY OVERRIDE demo panel (owner 2026-09-07) — LADDER gate only.
let overridePane = null;
// The FURNACE gag's "systems reboot": every shown HUD element dark, then back top → bottom; the pane's `reboot` dep.
// Gate only.
let hudReboot = null;
// The three instruments + the copilot's voice: ORBIT (js/ui/hud/OrbitPane.js, the fixed text slots, text only),
// COPILOT (js/ui/hud/FmaStrip.js, the flight-mode annunciator inside the left column + js/systems/CopilotVoice.js,
// the spoken phrases) and NEXT (js/ui/hud/NextPane.js, the upcoming events). Same construction law as CARGO: built
// ONLY inside the LADDER.ENABLED gate.
let orbitPane = null;
let fmaStrip = null;
let nextPane = null;
let copilotVoice = null;
// The first-run gesture splash (owner 2026-09-07; js/ui/GestureSplash.js: a 3 s MEMO naming PINCH and HOLD on glass,
// WHEEL and N on the desktop) and its player-owned record (js/systems/TouchMapStore.js, StorageKeys.TOUCH_MAP).
// Built ONLY inside the LADDER.ENABLED gate, and only for a FIRST RUN.
let touchMapStore = null;
let gestureSplash = null;
/**
 * The ?shot harness boots a fresh context every run, so the splash (a first-run surface) and the intro ride (every
 * New Game) would land in EVERY gate picture; the harness suppresses both unless the run asks for them with
 * `&intro=1` (read once at boot beside the other URL flags: a dev-only override, never a `shot` reader; DevShotGate
 * stays the ONE of those).
 */
let _introForced = false;
/**
 * The intro ride flies ONCE PER MENU DEPARTURE (owner 2026-09-09: "fly-by every time"): set when armed on
 * GAME_RESET, re-opened by the GAME_STATE_CHANGE → MENU listener inside the ladder gate (every New Game entered from
 * the menu flies), and otherwise left CLOSED: a GAMEOVER retry's GAME_RESET in the same session (no MENU visit) must
 * not replay the descent (its first engage may be an APPROACH frame), and a CONTINUE's disarm (PERSISTENCE_LOADED)
 * leaves it closed too; the next MENU visit re-opens it.
 */
let _introFlown = false;
/** The opening dive's dots driver (ui/OpeningDive.js): built at the first New Game that dives (the default; `?dive=0` on a dev host turns it off), else null. */
let _openingDive = null;
/**
 * Is this boot a FIRST-TIME player's run? The MAP store's first-run bit under the harness policy (the same policy
 * _introRideAllowed applies; that helper reads no first-run bit). Gates ONLY the GestureSplash, not the intro ride.
 */
function _introFirstRun() {
  if (!touchMapStore || typeof touchMapStore.isFirstRun !== 'function') return false;
  if (devShotGate.requested && !_introForced) return false;
  try { return !!touchMapStore.isFirstRun(); } catch (_e) { return false; }
}
/**
 * owner 2026-09-09: the intro fly-by runs on every New Game entered from the menu (no first-run read here).
 * May this boot fly it at all? Same harness policy as _introFirstRun: the ?shot harness boots a fresh context
 * every run, so the ride would land in EVERY gate picture - suppressed unless the run asks with `&intro=1`
 * (_introForced; DevShotGate stays the ONE `shot` reader).
 */
function _introRideAllowed() {
  return !(devShotGate.requested && !_introForced);
}
/** The intro is PLACED, not ridden, when the player asked for reduced motion. */
function _prefersReducedMotion() {
  try {
    return !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (_e) { return false; }
}
/**
 * Does this New Game dive (lane sky-dive-1118; the default since sky-diveon-1119)? True unless `?dive=0` on a dev host, with the
 * dance on and reduced motion off. The first true builds the dots driver (ui/OpeningDive.js) the frame loop updates.
 * @param {boolean} danceCamera Constants.FEATURE_FLAGS.OPENING_DANCE (the dive lands before the dance's hand-over)
 * @returns {boolean}
 */
function _openingDiveOn(danceCamera) {
  if (!danceCamera || _prefersReducedMotion() || !diveOn()) return false;
  if (!_openingDive && realSkyLayer && ladderController) {
    _openingDive = new OpeningDive({
      ladder: ladderController,
      layer: realSkyLayer,
      dance: openingDance,
      getDistM: () => (cameraSystem && player)
        ? cameraSystem.camera.position.distanceTo(player.getPosition()) / Constants.SCENE_UNITS_PER_METER
        : NaN,
      suppress: (on) => { if (motherCallouts && motherCallouts.setSuppressed) motherCallouts.setSuppressed(on); },
    });
  }
  return true;
}
/**
 * Does this New Game's departure end in the opening dive, so the picture should dissolve through black at the cut (lane
 * sky-divecut-1119)? The same gate as `_openingDiveOn`: true unless `?dive=0` on a dev host; false where no dive plays (reduced
 * motion, dance flag off, a `?shot=` capture without `&intro=1`), and a Continue never begins it (MENU_START departures only).
 * @returns {boolean}
 */
function _diveVeilWanted() {
  return !!(Constants.FEATURE_FLAGS.OPENING_DANCE) && !_prefersReducedMotion() && _introRideAllowed() && diveOn();
}
/** The hint ticker's band from the bottom (its BOTTOM_PX + ROW_HEIGHT_PX) — the ORBIT pane's floor never enters it. */
const _HINT_BAND_PX = ((Constants.ONBOARDING && Constants.ONBOARDING.TICKER) || {}).BOTTOM_PX + ((Constants.ONBOARDING && Constants.ONBOARDING.TICKER) || {}).ROW_HEIGHT_PX;
// The DARK COCKPIT's edge law (owner 2026-09-07).
// `edgeChrome` is the ONE pure core (js/ui/EdgeChrome.js: timestamps, no timers) every piece of EDGE CHROME reads
// per frame — the WHERE rail (inside RailIndicator.refresh), the DETAIL slider and the SPECS tab (the anchor block
// below, write-on-change). `_FOOTER` is the FOOTER BAND (RailGeometry.footerBand: { bottom, top } offsets from the
// viewport bottom — 132 / 164 on both surfaces), the one fixed strip directly above the transient band that the
// tabs and the slider live in and every other rider's floor stops at. Both are built only inside the LADDER gate
// (null flag-off → every consumer no-ops).
let edgeChrome = null;
let _FOOTER = null;
/** The desktop edge-hover wake's last evaluation (≤ 10 Hz by timestamp). */
let _edgeHoverAtMs = -Infinity;
const _EDGE_HOVER_MIN_MS = 100;
/**
 * THE EDGE-WAKE BANDS, the one band test both input surfaces feed (the desktop document pointer listener;
 * TouchControls' `onEdgeTouch` on glass). Edge-scoped, never any-touch: a centre tap wakes nothing.
 *   right band  x ≥ innerWidth − EDGE_WAKE_PX            → rail + slider
 *   left band   x ≤ EDGE_WAKE_PX                         → tab
 *   footer band innerHeight − top ≤ y ≤ innerHeight − bottom → slider + tab
 * (§13 ruling 5: the DETAIL slider lives in the right slot, the SPECS tab in the left — each band wakes the
 * chrome that lives in it.)
 * Returns which band(s) matched (a probe / test witness) or null. Flag-off / before init: `edgeChrome` is null → nothing.
 * @param {number} x @param {number} y @param {number} [nowMs]
 * @returns {string|null}
 */
function _edgeBandWake(x, y, nowMs) {
  if (!edgeChrome || !_FOOTER || typeof window === 'undefined') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const t = (nowMs != null) ? nowMs
    : ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());
  const band = RAIL_GEOMETRY.EDGE_WAKE_PX;
  const w = window.innerWidth, h = window.innerHeight;
  let hit = null;
  if (x >= w - band) { edgeChrome.wake('rail', t); edgeChrome.wake('slider', t); hit = 'right'; }
  else if (x <= band) { edgeChrome.wake('tab', t); hit = 'left'; }
  if (y >= h - _FOOTER.top && y <= h - _FOOTER.bottom) {
    edgeChrome.wake('slider', t); edgeChrome.wake('tab', t);
    hit = hit ? `${hit}+footer` : 'footer';
  }
  // On a short screen the slider sits bottom centre, off every band above, so a tap on its own spot
  // (grown 16 px each side) wakes it. The globals are guarded (test-EdgeChrome evaluates this function's source in a sandbox).
  if (typeof isShortScreen === 'function' && typeof shortSliderRect === 'function' && isShortScreen(h)) {
    const r = shortSliderRect(w, h, typeof _glassBoot !== 'undefined' && !!_glassBoot);
    const grow = 16;
    if (x >= r.left - grow && x <= r.right + grow && y >= r.top - grow && y <= r.bottom + grow) {
      edgeChrome.wake('slider', t);
      if (!hit || hit.indexOf('footer') < 0) hit = hit ? `${hit}+slider` : 'slider';
    }
  }
  return hit;
}
/**
 * The LEFT HUD column's bottom edge — the ORBIT pane's ceiling. ONE layout read per second by the frame clock,
 * cached; null while the column is empty / unlaid (= no ceiling) or headless.
 * @param {number} nowMs
 * @returns {number|null}
 */
let _leftColBottom = null;
let _leftColAt = -Infinity;
const _daughtersFold = new DaughtersFoldKeeper();   // folds / gives back DAUGHTERS for the flying strip
const _LEFT_COL_MS = 1000;
function _leftColumnBottom(nowMs) {
  if (nowMs - _leftColAt < _LEFT_COL_MS) return _leftColBottom;
  _leftColAt = nowMs;
  const col = (typeof document !== 'undefined') ? document.getElementById('hud-left-column') : null;
  const r = (col && typeof col.getBoundingClientRect === 'function') ? col.getBoundingClientRect() : null;
  _leftColBottom = (r && r.height > 0) ? r.bottom : null;
  return _leftColBottom;
}
/** The debris clusters for the NEXT pane's TRANSFER row, re-bucketed at most every CLUSTERS_MS (getDebrisClusters walks every debris). */
let _clustersCache = null;
let _clustersAt = -Infinity;
const _CLUSTERS_MS = 10000;
// THE TARGET COLOUR LAW's hub inputs (owner 2026-09-07): ONE reused object (zero per-frame allocation), rebuilt per
// frame while the ladder is active and handed to TargetReticle (`colorLaw`) and, through HUD.update, to TargetPanel
// (`targetLaw`) — the same debris wears the same colour on its bracket, its arrow and its row (js/ui/hud/TargetColorLaw.js).
//   reachKm    the ready TETHER reach TargetPanel computes (hud.reachKm(); 0 = no arm ready)
//   threatId / threatTier   the conjunction threat record (getStatus().currentThreat: RED = danger, YELLOW = CLOSE PASS)
//   apTargetId the autopilot's locked debris (AUTOPILOT_TARGET_LOCK / UNLOCK — one gated listener pair below)
// Flag-off / disengaged: the consumers receive null → their shipped palettes, byte-identical.
let _apTargetId = null;
const _targetLaw = { reachKm: 0, threatId: null, threatTier: null, apTargetId: null };
function _refreshTargetLaw() {
  const st = (conjunctionSystem && typeof conjunctionSystem.getStatus === 'function') ? conjunctionSystem.getStatus() : null;
  const t = st && st.currentThreat;
  _targetLaw.threatId = t ? t.debrisId : null;
  _targetLaw.threatTier = t ? t.tier : null;
  _targetLaw.apTargetId = _apTargetId;
  _targetLaw.reachKm = (hud && typeof hud.reachKm === 'function') ? hud.reachKm() : 0;
  return _targetLaw;
}
function _instrumentClusters() {
  if (!debrisField || typeof debrisField.getDebrisClusters !== 'function') return null;
  const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  if (_clustersCache && (now - _clustersAt) < _CLUSTERS_MS) return _clustersCache;
  let list = null;
  try { list = debrisField.getDebrisClusters(); } catch (_e) { list = null; }
  // The row is 280 px wide: the subject is the cluster ID (`iss-400`), upper-cased — not the long display name;
  // the live members ride along so the pane phases the window from the representative orbit (clusterToOrbitKm).
  _clustersCache = Array.isArray(list)
    ? list.map((c) => ({ id: c.id, name: String(c.id || c.name || '').toUpperCase(), label: String(c.name || ''), avgAltKm: c.avgAltKm, targets: c.targets }))   // `label` = the display name (`ISS Band, 180-400 km`), plain-word NEXT rows
    : null;
  _clustersAt = now;
  return _clustersCache;
}
/** The boot's ONE glass read (TouchControls' narrow detectGlass gate; module scope: init sets it, the gameLoop reads it). */
let _glassBoot = false;
// `loadFaces()` result: null until the four faces settle, then true (every face usable) or false (a face failed /
// headless: the fallback is drawn). Read by the `?shot` probe (`__fontsOk`); nothing in the game branches on it.
let _fontsOk = null;
// "The library follows": retarget an OPEN SPECS pane to the current floor's subject (set inside the LADDER.ENABLED
// gate; null flag-off, so the controller's onSubjectChange dep is a no-op there).
let _specsFollow = null;
// The PLAYER-owned view store (FloorMask's per-floor room memory + the F3 pane open-state), its own key
// `sc_ladder_view_v1`, separate from the run save — the SettingsManager rule. Built ONLY while
// Constants.LADDER.ENABLED is true, so a ?ladder=0 boot never reads or writes the key (pinned in test-LadderController).
let ladderViewStore;

// The three ladder objects below are built in the ladder block, injected into LadderController, and inert while
// LADDER.ENABLED is false. Audio beds and sfx take AudioSystem GETTERS (the unlock pattern).
// Per-floor audio beds: crossfaded on floor arrivals, faded to silence on disengage.
let ladderAudioBeds;
// FloorMask: per-floor HUD pane tiers (shown/faint/gone) over the pane-density rung layer; applies rooms on floor
// arrivals, restores the shipped cockpit on disengage.
let ladderFloorMask;
// Interaction sfx (the optional `sfx` dep): ratchet from `charge`, clunk from `cross.direction`, flick tick, undo chime.
let ladderSfx;

// World→screen projector off the live ladder camera, for NavcomFloor's cluster icons and ship chevron;
// |z| <= 1 keeps only points inside the camera near/far planes visible.
const _navProjV = new THREE.Vector3();
/** The batch projector: the caller refreshes the camera matrices ONCE (the reach bubble's 193 points; floor 3's route map and arcs), then every point skips the per-call refresh. */
const _reachProject = (p) => navcomProject(p, true);
function navcomProject(worldVec3, poseFresh) {
  const cam = cameraSystem && cameraSystem.camera;
  if (!cam) return { x: 0, y: 0, visible: false };
  // The view matrix must be THIS frame's pose, not the one the last render left: cameraSystem.update has already moved
  // the camera, but `matrixWorldInverse` is only refreshed by a render, so without this the field label, "You" and the
  // reach band are placed with last frame's camera and jitter against the globe while she drags (CityLabels and
  // RealSkyLayer refresh it the same way; sky-jitter-1118).
  if (!poseFresh) cam.updateMatrixWorld();   // `poseFresh`: the caller refreshed it once for a batch (the reach bubble's 193 points)
  const v = _navProjV.copy(worldVec3).project(cam);
  return {
    x: (v.x * 0.5 + 0.5) * window.innerWidth,
    y: (-v.y * 0.5 + 0.5) * window.innerHeight,
    visible: Math.abs(v.z) <= 1,
  };
}

// Scratch vectors (no per-frame allocation): HULL CAM projection; the LIBRARY photo subject (open / entry edge
// only); the SPECS part portrait (ship-frame → world conversions via _shipDirToWorld, ship up / fore for the image up).
const _hullTmp = new THREE.Vector3();
const _photoTmp = new THREE.Vector3();
const _portraitDir = new THREE.Vector3();
const _portraitUp = new THREE.Vector3();
const _portraitFore = new THREE.Vector3();
const _portraitQuat = new THREE.Quaternion();
// The ONE reused canvas the portrait's RGBA8 readback is blitted onto (rows flipped — readRenderTargetPixels is
// bottom-up) for the pane's drawImage. Built on the first framed photo, resized only when the render size changes.
let _portraitCanvas = null;
let _portraitImage = null;
// The last framed portrait's frame facts (part id, `single` instance, ship-frame dir, fill, fit method / distance /
// roll) — a ?shot probe (window.__scbLastPortraitFrame); null until a framed photo lands. Written per click.
let _lastPortraitFrame = null;

/**
 * Turn a SHIP-frame direction (+X stbd / +Y up / +Z fore — the MotherCallouts PORTRAIT_OVERRIDES table's frame,
 * `PlayerSatellite`'s local axes) into a WORLD unit direction through the player's world quaternion.
 * Reads the live attitude, so the same table row follows the LVLH roll. Null when there is no player / a degenerate input.
 * @param {number[]|{x:number,y:number,z:number}} dir
 * @param {THREE.Vector3} [out] scratch (default _portraitDir)
 * @returns {THREE.Vector3|null}
 */
function _shipDirToWorld(dir, out = _portraitDir) {
  if (!player || !dir) return null;
  if (Array.isArray(dir)) out.set(Number(dir[0]), Number(dir[1]), Number(dir[2]));
  else out.set(Number(dir.x), Number(dir.y), Number(dir.z));
  if (!Number.isFinite(out.x) || !Number.isFinite(out.y) || !Number.isFinite(out.z) || out.lengthSq() < 1e-24) return null;
  player.getWorldQuaternion(_portraitQuat);
  return out.applyQuaternion(_portraitQuat).normalize();
}

/**
 * The framed PART PORTRAIT for the LIBRARY pane's photo edge: the clicked part's world pick-mesh box
 * (MotherCallouts.getPartFrame) → the view direction (the pose table's ship-frame row through _shipDirToWorld,
 * else the player's side, else the §2.2 default — portraitDirFor) → the image up (ship up, or ship fore for a
 * top/bottom-down shot — portraitUpFor) → ONE SceneManager.renderPartPortrait with the callout layer, every
 * outline (MotherCallouts.withHiddenForPortrait) and the inspect hull outline (PlayerSatellite.withHullOutlineHidden)
 * hidden → the RGBA8 readback blitted (rows flipped) onto the reused _portraitCanvas. Returns { canvas, framed:
 * true } or null on ANY miss (no callouts / no frame / a null render / no 2D context) — the pane then takes the
 * live crop, byte-identical. Never throws; per click, never per frame.
 * @param {string} partId
 * @returns {{ canvas: HTMLCanvasElement, framed: true }|null}
 */
function _portraitFor(partId) {
  if (!motherCallouts || !sceneManager || typeof sceneManager.renderPartPortrait !== 'function') return null;
  const camPos = sceneManager.camera ? sceneManager.camera.position : null;
  // Amendment (b)/(d): the frame is a SHIP-LOCAL box + the ship matrix; the
  // camera position decides the `single` instance (nearest, ties → lowest index).
  const frame = motherCallouts.getPartFrame(partId, camPos);
  if (!frame || !frame.box) return null;
  const centre = frame.box.getCenter(_photoTmp);
  if (frame.matrix) centre.applyMatrix4(frame.matrix);        // the world centre for the player's-side direction
  const dir = portraitDirFor(camPos, centre, frame.dir ? _shipDirToWorld(frame.dir) : null);
  const up = portraitUpFor(dir, _shipDirToWorld([0, 1, 0], _portraitUp), _shipDirToWorld([0, 0, 1], _portraitFore));
  const req = { box: frame.box, matrix: frame.matrix || undefined, dir, fill: frame.fill || undefined, up };
  // The part itself is tinted teal while it is drawn (L4), so the picture shows which part the words are about. The
  // tint method belongs to the callouts lane: guarded so this works before and after it lands.
  const shot = motherCallouts.withHiddenForPortrait(() => {
    const draw = () => (
      (player && typeof player.withHullOutlineHidden === 'function')
        ? player.withHullOutlineHidden(() => sceneManager.renderPartPortrait(req))
        : sceneManager.renderPartPortrait(req)
    );
    return (typeof motherCallouts.withPartTinted === 'function') ? motherCallouts.withPartTinted(partId, draw) : draw();
  });
  if (!shot || !shot.data || !(shot.width > 0) || !(shot.height > 0)) return null;
  _lastPortraitFrame = {
    id: frame.id, instance: frame.instance || null, local: !!frame.local, dir: frame.dir ? frame.dir.slice() : null,
    fill: frame.fill || null, method: shot.method || null, distanceM: Number.isFinite(shot.distance) ? shot.distance * 1e5 : null, rolled: !!shot.rolled,
    exM: Number.isFinite(shot.ex) ? shot.ex * 1e5 : null, eyM: Number.isFinite(shot.ey) ? shot.ey * 1e5 : null,
  };
  if (typeof document === 'undefined') return null;
  const w = shot.width, h = shot.height;
  if (!_portraitCanvas) _portraitCanvas = document.createElement('canvas');
  if (_portraitCanvas.width !== w || _portraitCanvas.height !== h) {
    _portraitCanvas.width = w; _portraitCanvas.height = h;
    _portraitImage = null;
  }
  const ctx = _portraitCanvas.getContext('2d');
  if (!ctx) return null;
  if (!_portraitImage || _portraitImage.width !== w || _portraitImage.height !== h) _portraitImage = ctx.createImageData(w, h);
  // readRenderTargetPixels hands rows BOTTOM-UP; the canvas wants top-down.
  const src = shot.data, dst = _portraitImage.data, row = w * 4;
  for (let y = 0; y < h; y++) dst.set(src.subarray((h - 1 - y) * row, (h - y) * row), y * row);
  ctx.putImageData(_portraitImage, 0, 0);
  return { canvas: _portraitCanvas, framed: true };
}
// The long-press hit-test's scratch (the selected target's position — read per hold).
const _holdTmp = new THREE.Vector3();

let inputManager;

async function init() {
  _bootMark('init() entry');
  // u9-big-text (DECISIONS §32): the HUD scale (1.25 on a screen >= 1280 x 880, else 1) is written on <html> before any
  // panel is built, so the first layout is already the scaled one; write-on-change on resize (js/ui/HudScale.js).
  installHudScale();
  // The ONE explicit request for the four B612 faces — the first line of the boot, before anything rasterises text.
  // Headless (no document.fonts) → resolves false. The typeface applies to EVERY boot, ?ladder=0 included:
  // deliberately OUTSIDE every Constants.LADDER.ENABLED gate.
  const _fontsReady = loadFaces((typeof document !== 'undefined' && document.fonts) ? document.fonts : null);
  _fontsReady.then((ok) => { _fontsOk = ok; });
  // URL flag parsing (must run before any module reads Constants.DEBUG). SceneManager handles its own `?tier=`
  // override; only `?debug=1` is handled here, so the diagnostics gate is on for the first _logDiagnostics() call.
  try {
    const urlParams = new URLSearchParams(devSearch(window.location));
    if (urlParams.get('debug') === '1') {
      Constants.DEBUG.LOG_RENDERER_DIAGNOSTICS = true;
      Constants.DEBUG.DEBUG_OVERLAY_HOTKEY = true;
      console.info('[Debug] verbose diagnostics enabled via ?debug=1');
    }
    // Dev: ?skipTrip=1 plays every between-mission trip (flown or called satellite) in about 3 s and caps its dock/turn waits at 3 s,
    // with no pause for power (Constants.TRIP.SKIP_S; credits, gas, days and arrival as a real trip). Not saved, this boot only.
    if (urlParams.get('skipTrip') === '1') {
      Constants.TRIP.SKIP_S = 3;
      console.info('[Dev] trips skipped via ?skipTrip=1 (3 s)');
    }
    // ?profile=1: per-60-frame draw-call logging.
    if (urlParams.get('profile') === '1') {
      Constants.DEBUG.LOG_DRAW_CALLS = true;
      console.info('[Profile] draw-call profiling enabled via ?profile=1');
    }
    // ?perfReport=1: the overlay attaches near the end of init(), once SceneManager + DebrisField exist.
    if (urlParams.get('perfReport') === '1') {
      Constants.DEBUG.PERF_REPORT_OVERLAY = true;
      console.info('[PerfReport] overlay scheduled via ?perfReport=1');
    }
    // Zoom Ladder per-boot override. owner 2026-09-02: the source default is TRUE (test-FloorContract pins it), so ?ladder=1
    // is a no-op and ?ladder=0 is the useful one: a symmetric force-OFF for this boot only (A/B against the legacy
    // zoom). Every consumer (LadderController engage, WheelRouter ownership, InputManager floor keys, CameraSystem
    // anchors, main's adapt-holdoff) reads Constants.LADDER.ENABLED LIVE, so a boot-time flip is behaviorally
    // identical to shipping the other value.
    {
      const lp = urlParams.get('ladder');
      if (lp === '1') {
        Constants.LADDER.ENABLED = true;
        console.info('[Ladder] enabled via ?ladder=1 (dev/test boot override)');
      } else if (lp === '0') {
        Constants.LADDER.ENABLED = false;
      }
    }
    // `&intro=1` lets a ?shot harness run see the intro ride and the first-run GestureSplash (both suppressed under
    // the harness otherwise — see _introRideAllowed / _introFirstRun).
    _introForced = urlParams.get('intro') === '1';
    // ?guidanceLog=1: dev-only guidance telemetry (prompt-to-action latency, contradiction + overlap counts);
    // snapshot via window.__dumpGuidanceLog(). No-op in the default build.
    if (urlParams.get('guidanceLog') === '1') {
      guidanceTelemetry.enable();
    }
    if (profileFlags.autoProfile) {
      console.info('[AutoProfile] scheduled via ?autoProfile=1. Will auto-start once scene settles. To re-run in another game state, call window.startAutoProfile() from DevTools.');
    }
  } catch (_e) {
    // Non-browser env or malformed URL — ignore.
  }

  const canvas = document.getElementById('game-canvas');
  if (!canvas) {
    console.error('[main] #game-canvas not found');
    // Non-throwing early return: index.html's error handlers won't fire, so surface the failure card explicitly.
    if (typeof window !== 'undefined' && typeof window.__showBootFailure === 'function') {
      window.__showBootFailure('SYSTEMS OFFLINE', 'Render canvas missing — the page did not load correctly.');
    }
    return;
  }

  // Offline catalogue — fetch before entities so DebrisField can use real NORAD-tagged debris (hybrid mode). On
  // failure catalogLoader.init() resolves false and DebrisField falls back to procedural generation.
  try {
    await catalogLoader.init();
  } catch (e) {
    console.warn('[main] CatalogLoader init threw unexpectedly:', e);
  }
  _bootMark('CatalogLoader.init complete');

  sceneManager = new SceneManager(canvas);
  // Glass renders at pixel ratio 1.0 — the retina render target quadruples fragment work. The NARROW glass gate
  // (a coarse PRIMARY pointer + real touch points: TouchControls.detectGlass) keeps a mouse-driven hybrid laptop's
  // hi-DPI picture; the broad detect() stays the touch-affordance gate below. The current tier's ratio re-applies
  // inside the setter.
  _glassBoot = TouchControls.detectGlass();   // the ONE glass read this boot (pixel cap, the rail hit boxes, the tab floor)
  if (_glassBoot) sceneManager.setGlassPixelRatioCap(true);
  // The FOOTER BAND for this boot — read per frame by the ladder's riders and the footer's occupants. Gated: a
  // ?ladder=0 boot has no footer.
  _FOOTER = (Constants.LADDER && Constants.LADDER.ENABLED) ? footerBand({ glass: _glassBoot, hintBandPx: _HINT_BAND_PX }) : null;
  const scene = sceneManager.getScene();
  const camera = sceneManager.getCamera();
  // Everything that rides with the mother as its own scene object (net, leash, lasso web, furnace chunks) is
  // parented to this identity group, so it hides and shows with her in ONE place (_syncMotherCarried): a group at
  // the origin with no rotation or scale moves nothing. Held DEBRIS is the other half (DebrisField.syncHeldWithMother).
  motherCarriedRoot = new THREE.Group();
  motherCarriedRoot.name = 'MotherCarried';
  scene.add(motherCarriedRoot);
  _bootMark('SceneManager constructed (renderer + composer + bloom)');

  earth = new Earth(scene, { renderer: sceneManager.renderer });
  sceneManager.setEarth(earth);
  // `?bfp=1|2` installs the black-flicker verdict probe (null when the flag is off).
  blackFrameProbe = installBlackFrameProbe({ sceneManager, earth });
  // Black-box self-repair (owner 2026-10-08, BLACK_SCREEN_TRIAGE.md Producer 4): getLadder is a getter because ladderController is
  // assigned later (and never on a ?ladder=0 boot); onResize is hoisted, so the 'canvas' step can use it.
  blackPatchHeal = installBlackPatchHeal({ sceneManager, earth, getLadder: () => ladderController, steps: { canvas: () => onResize() } });
  _bootMark('Earth constructor returned (textures still decoding async)');

  starfield = new Starfield(scene);
  // Constellations ship OFF by default and are REMEMBERED (owner 2026-09-07). The objects are born hidden inside
  // Starfield, so the very first frame (the MENU backdrop included) is already clean. A stored `true` restores the
  // figures for a veteran who turned them on. Global by design: applies to the menu and `?ladder=0` too.
  if (starfield && settingsManager.getConstellations()) {
    starfield.setConstellationsVisible(true);
  }
  // owner 2026-09-09: constellation figures must not show on the MENU (they distract from the hero mother).
  // The MENU MASK: Starfield's second bit (`setMenuSuppressed`) hides the objects while the game state is MENU and
  // leaves the INTENT untouched — so the 6 key, the Sky-labels rung prior and the F5 SDA prior (three writers
  // already sharing the one intent bit with capture/restore priors) cannot race it: a mask composes, a fourth prior
  // would not. Applied once from the current state (no GAME_STATE_CHANGE fires for the initial MENU) and then on
  // every GAME_STATE_CHANGE (payload `{ from, to }`). MENU only: SHOP / BRIEFING / PAUSED / the end screens are not
  // the hero view. OUTSIDE the ladder gate on purpose: a `?ladder=0` boot gets the same clean menu.
  // owner 2026-11-21: the same mask also hides them on floor 4 and its pages (floors 4-5), following the ladder floor every frame
  // (syncConstellationMask in gameLoop: opening dive, rides, page swipes, jumps all change the core's floor). Intent untouched,
  // so floor 3 and below show exactly what the player had.
  if (starfield && typeof starfield.setMenuSuppressed === 'function') {
    syncConstellationMask();
    eventBus.on(Events.GAME_STATE_CHANGE, ({ to } = {}) => {
      syncConstellationMask(to);
    });
  }

  sunLight = new SunLight(scene, sceneManager);
  sunLight.setEarthClock(() => gameClock.dateMs());   // the real Sun on floors 4-5 is drawn for the date Earth's turn reads (Sky 32)

  player = new PlayerSatellite(scene);

  // Reaction wheels are standard hardware (owner 2026-10-29, DECISIONS §57 row 4; Constants.WHEELS.STANDARD): aboard from the first
  // frame, through the same install path an old save's purchase uses. `resetWheelState` keeps them on a new run, retry and continue.
  player.installStandardWheels();

  // P2 aft flower — ON by default (owner 2026-08-27, FEATURE_FLAGS.FLOWER_PREINSTALLED: "just flip it on. you can
  // flip it off later p3"). Both pairs install at boot through the SAME applyUpgrade path a shop purchase drives
  // (stowed bud — press O); the two shop rows are hidden while the flag is ON. The `?flower` URL param is the
  // preview override for when the flag is off:
  //   ?flower or ?flower=2 → both pairs   ?flower=1 → pair A only
  //   ?flower=bloom        → both pairs + slews open to the 90° cargo bloom
  {
    const fp = new URLSearchParams(devSearch(window.location)).get('flower');
    const pre = Constants.FEATURE_FLAGS.FLOWER_PREINSTALLED;
    if (pre || fp !== null) {
      player.applyUpgrade({ effect: 'flowerPairA', value: 1 });
      if (!(fp === '1' && !pre)) player.applyUpgrade({ effect: 'flowerPairB', value: 1 });
      if (fp === 'bloom') player.setFlowerPose('CARGO');
    }
  }
  // `?fields` turns on fields by height for this boot (FEATURE_FLAGS.FIELDS_BY_HEIGHT, on by default); `?fields=0` /
  // `off` / `false` mean OFF. The mission boundary then flies her to another debris field instead of burning in place.
  { const fieldsParam = fieldsFromSearch(devSearch(window.location)); if (fieldsParam !== null) Constants.FEATURE_FLAGS.FIELDS_BY_HEIGHT = fieldsParam; }
  // Per-material orbital envMap on the gold MLI foil (near-mirror foil needs a contrasty environment to reflect, not
  // the near-uniform RoomEnvironment). Per-material envMap ignores scene.environmentIntensity; brightness set via
  // envMapIntensity here.
  player.applyFoilEnv(sceneManager.getRenderer(), 1.0);
  // Render the ship in the near-field depth pass. At 1 unit = 100 km with a log-depth buffer + far=500, the ~2 m ship
  // sits on the flat toe of the depth curve and its hull layers (PV cells, seams, caps…) z-fight; the near-field pass
  // re-renders it in a tight depth range (~500× more precision). Registered AFTER SunLight so registerNearFieldRoot()
  // can tag the scene lights too.
  // GUARDED: a stale service-worker-cached SceneManager.js would lack this method — degrade (z-fix inactive until
  // the cache refreshes) instead of hard-crashing init into "SYSTEMS OFFLINE".
  if (typeof sceneManager.registerNearFieldRoot === 'function') {
    sceneManager.registerNearFieldRoot(player);
  } else {
    console.warn('[main] SceneManager.registerNearFieldRoot missing — likely a ' +
      'stale service-worker cache. Near-field z-fix inactive; hard-refresh to update.');
  }
  _bootMark('Starfield + SunLight + Player constructed');

  // `?seed=N` (dev host only, like every debug switch): the same field again (orbits and the mover/group/high-field specs; scripts/play/drive-training.mjs).
  // Without it, or on a public host: Date.now() exactly as before. It also pins the game date: Earth turns, so her start orbit and every
  // piece's world-fixed tumble depend on the hour; the seeded run uses one fixed date (SEEDED_RUN_DATE_MS) wherever the game would stamp
  // the real time at a fresh start (the game clock's no-date stamp in training 1-3, SunStorms' first start), set BEFORE the first read below.
  const _seedQ = new URLSearchParams(devSearch(window.location)).get('seed');
  const _fieldSeed = /^\d{1,10}$/.test(_seedQ || '') ? (Number(_seedQ) >>> 0) : (Date.now() >>> 0);
  if (/^\d{1,10}$/.test(_seedQ || '')) { gameClock.setNow(() => SEEDED_RUN_DATE_MS); sunStorms.setNow(() => SEEDED_RUN_DATE_MS); }

  // The debris field is ONE orbital regime centred on the boot language's start orbit — the same computeStartOrbit
  // read that GameFlowManager's _applyStartLocation makes on every start path, so it is co-orbital with the player by
  // construction. A mid-menu language switch re-derives the regime (_applyStartLocation calls
  // DebrisField.reseatFieldRegime: orbits only, same-regime no-op). Per-boot seed, logged so a reported field is
  // reproducible.
  let _fieldRegime = null;
  try {
    _fieldRegime = regimeFromStartOrbit(computeStartOrbit(settingsManager.getLanguageEntry(), gameEarthAngleRad()));
  } catch (e) {
    console.warn('[main] field regime derivation failed, DebrisField default applies:', e?.message);
  }
  debrisField = new DebrisField(scene, { catalogLoader, seed: _fieldSeed, fieldRegime: _fieldRegime });
  // A piece the ship holds is drawn in the near-field pass while it is near the ship (the hull cannot paint over
  // it). Guarded like registerNearFieldRoot above (a stale cached module just leaves the pieces in the far pass).
  if (typeof debrisField.attachNearField === 'function') debrisField.attachNearField(sceneManager, player);
  _bootMark('DebrisField constructed (5 authored + ~795 hazard + 5000 background)');
  fieldRegistry = new FieldRegistry();
  fieldRegistry.init({ debrisField, player, missionNumber: () => scoringSystem.getMissionNumber() });
  // The start lines' "Arrived ..." wording follows the field she is at (null with the field map off: new game only).
  openingDance.setFieldProvider(() => (fieldRegistry ? fieldRegistry.startLineField() : null));
  debrisField.setFieldSource(fieldRegistry);
  // The resupply satellite's look (RESUPPLY_BERTH events): its own group in the scene, NOT one of the
  // ActiveSatellites below (those end the run on contact); near-field membership is its own (within 8.5 m of her).
  // Hidden on floors 4 and 5 through a getter (ladderController is built later in boot). Ticked after player.update.
  resupplySatellite = new ResupplySatellite({
    scene, sceneManager, player, fieldRegistry,
    floor: () => ((ladderController && ladderController.isActive()) ? ladderController.currentFloor() : null),
  });

  activeSatellites = new ActiveSatellites(scene);

  armManager = new ArmManager(scene, player);
  armManager.setDebrisField(debrisField);
  // Daughter arms mostly move themselves; the once-per-player full-range show (DECISIONS §25 ruling 5).
  armManager.setStrutAutoStore(new StrutAutoStore());
  floorWordsStore = new FloorWordsStore();   // LEO / GEO explained once, kept across reloads and New Game
  // Bags held on the radiator tips. Always built; empty until the leash stows a bag.
  player.tipCargo = new TipCargo({ player, debrisField, armManager, eventBus });
  armManager.setCatalogLoader(catalogLoader);    // active-sat treaty guard
  // Daughters join the near-field depth pass when docked/close, so it doesn't occlude them or z-fight the mother's
  // strut-tip collars.
  if (typeof armManager.setSceneManager === 'function') {
    armManager.setSceneManager(sceneManager);
  }
  // The welcome-cluster re-seat safety net asks "is a daughter flying to this id?" before it moves a lost piece back
  // in front of the mother — the same test CollisionAvoidanceSystem._isArmTarget makes (mirrored here, not
  // imported, so DebrisField never holds an ArmManager reference). Optional-method guard.
  if (typeof debrisField.setReseatGuard === 'function') {
    debrisField.setReseatGuard((id) => !!(armManager && Array.isArray(armManager.arms) &&
      armManager.arms.some((a) => a && a.target && a.target.id === id)));
  }

  resourceSystem = new ResourceSystem();
  resourceSystem.setPlayer(player);
  scoringSystem.setPlayer(player);  // ΔV tracking
  armManager.setResourceSystem(resourceSystem);
  sensorSystem = new SensorSystem();
  // DECISIONS §15 rows 2/4/5/6: scans pay battery (and so heat); the ship's heat lump registers on the resource
  // system (getThermalSnapshot) and is ticked in the loop right after resourceSystem.update.
  sensorSystem.setResourceSystem(resourceSystem);
  resourceSystem.createThermalSystem(player);
  cargoSystem = new CargoSystem();
  conjunctionSystem = new ConjunctionSystem();
  autopilotSystem = new AutopilotSystem();
  collisionAvoidanceSystem = new CollisionAvoidanceSystem();
  // The leash hand-off driver: CaptureNetSystem._tryCargoTransfer asks it; the game loop ticks it.
  player.leashDriver = new LeashDriver({ player, autopilot: autopilotSystem, captureNetSystem, debrisField, armManager, eventBus });

  skillsSystem = new SkillsSystem();
  lassoSystem = new LassoSystem(motherCarriedRoot);
  lassoSystem.setSkillsSystem(skillsSystem); // hint-gating + veteran downgrade
  lassoSystem.setPlayer(player); // cosmetic launch-recoil mesh kick
  // The lasso web around a held piece is drawn in the same pass as the piece.
  if (typeof lassoSystem.attachNearField === 'function') lassoSystem.attachNearField(sceneManager, player);

  rewardSystem = new RewardSystem();
  sweepReportUI = new SweepReportUI();

  // Codex content is offline-first JSON (data/codex.json); on any failure the system constructs empty (graceful).
  const codexData = await loadCodexData();
  codexSystem = new CodexSystem(codexData);
  // Lets the manage_codex SM-2 reminder resurface unread entries.
  skillsSystem.setCodexSystem(codexSystem);
  sunStorms.install();   // the Sun's level and the day's storm go into the air (and every piece feels its own drag outside training 1-3), plan sky-1116
  spaceWeatherSystem = new SpaceWeatherSystem({ catalogLoader, sunStorms, getAltKm: () => (player ? player.getAltitudeKm() : NaN) });
  subsystemEvents = new SubsystemEvents();

  missionEventSystem = new MissionEventSystem();
  reputationSystem = new ReputationSystem();

  missionEventSystem.loadNewsEvents();

  environmentSystem = new EnvironmentSystem(eventBus, player, powerDistribution, resourceSystem, skillsSystem);
  environmentSystem.init();
  _bootMark('Subsystems constructed (resource/sensor/cargo/conjunction/autopilot/skills/lasso/rewards/codex/spaceWeather/missionEvents/environment)');

  // Codex viewer: the full-screen reader mirrors the SPECS pane's imagery — an unlocked HARDWARE entry floats its
  // rendered part portrait beside the prose with a HARDWARE facts block. The adapter matches the entry's
  // hardwareNames to its MOTHER_CALLOUT_SYSTEMS part (one scan, then that part's id), reuses the ONE _portraitFor
  // renderer, and hands the viewer a PRIVATE canvas copy (the reused _portraitCanvas is redrawn by the next framed
  // photo — copying it at once, whole, keeps this render stable). The copy is skipped (null) when the render or the
  // 2D context misses — the reader is then text-only. Ladder-gated like the SPECS pane's own wiring: a ?ladder=0
  // boot passes NO deps at all.
  codexViewerUI = new CodexViewerUI(codexSystem, (Constants.LADDER && Constants.LADDER.ENABLED) ? {
    portraitFor: (entry) => {
      if (!entry || !Array.isArray(entry.hardwareNames) || !entry.hardwareNames.length) return null;
      const names = new Set(entry.hardwareNames);
      let part = null;
      for (const sys of MOTHER_CALLOUT_SYSTEMS) {
        for (const p of (sys && sys.parts) || []) {
          if (p && p.name && names.has(p.name)) { part = p; break; }
        }
        if (part) break;
      }
      if (!part) return null;
      let framed = null;
      try { framed = _portraitFor(part.id); } catch (_e) { framed = null; }
      if (!framed || !framed.canvas) return null;
      try {
        const copy = document.createElement('canvas');
        copy.width = framed.canvas.width;
        copy.height = framed.canvas.height;
        const ctx = copy.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(framed.canvas, 0, 0);
        return { canvas: copy, massKg: part.massKg, specs: part.specs };
      } catch (_e) { return null; }
    },
    // The reader closed on `lastEntryId` (maybe after a chip jump): an open SPECS drawer follows it, so close returns
    // you to the page you were reading (L8). Same entry or a closed drawer: nothing to do. `libraryPane` is read
    // lazily (it is built after the viewer).
    onClose: (lastEntryId) => {
      if (!lastEntryId || !libraryPane || typeof libraryPane.isOpen !== 'function' || !libraryPane.isOpen()) return;
      if (libraryPane.currentEntryId() !== lastEntryId) libraryPane.openEntry(lastEntryId);
    },
  } : undefined);

  // Inline glossary first-use seen-state (§11.8): the first-use cue stops nagging veterans.
  glossaryState = new GlossaryState();

  hotkeyOverlay = new HotkeyOverlay();

  teachingOverlay = new TeachingOverlay(document.body);
  teachingSystem = new TeachingSystem(eventBus);
  teachingSystem.onShow = (moment) => teachingOverlay.show(moment);
  teachingSystem.setSkillsSystem(skillsSystem); // veteran downgrade + hint-gating
  teachingSystem.init();

  // OnboardingDirector: the 16-beat first-experience pipeline (boot → handshake → arrows → struts → zoom → inspect
  // → scan → target → autopilot → decision → lasso/daughter → complete). Subscribes to MISSION_START and walks each
  // beat: HOUSTON comms, bottom-screen ticker, soft chime, brightens the related HUD panel via SKILL_DISCOVERED.
  // Escalates un-satisfied beats to TeachingSystem after 15 s.
  guidanceDirector = new GuidanceDirector({ skillsSystem, settingsManager });

  // Track the live in/out-of-range state of the selected target so the Director's `range_wall` beat
  // (requiresOutOfRange) holds until the reticle actually reports OUT OF RANGE (AutoLockController's crossing events).
  //
  // IMPORTANT (ordering): these flag-setters MUST be registered BEFORE the OnboardingDirector below. EventBus
  // delivers in registration order, and the Director re-checks the range_wall gate on TARGET_OUT_OF_RANGE via its
  // contextProvider (which reads this flag). If the Director's handler ran first, it would read the stale `false`,
  // leave the gate closed, and the gate would only open on the next nudge event (AUTOPILOT_ENGAGE) — which is also
  // range_wall's trigger, collapsing the teach into a single tick.
  eventBus.on(Events.TARGET_OUT_OF_RANGE, () => { _onboardingTargetOutOfRange = true; _onboardingTargetInRange = false; });
  eventBus.on(Events.TARGET_IN_RANGE, () => { _onboardingTargetOutOfRange = false; _onboardingTargetInRange = true; });
  eventBus.on(Events.TARGET_CLEARED, () => { _onboardingTargetOutOfRange = false; _onboardingTargetInRange = false; });
  if (Events.GAME_RESET) eventBus.on(Events.GAME_RESET, () => { _onboardingTargetOutOfRange = false; _onboardingTargetInRange = false; });

  onboardingDirector = new OnboardingDirector({
    eventBus,
    scoringSystem,
    skillsSystem,
    teachingSystem,
    persistenceManager,
    guidanceDirector,
    // Live game context for conditional onboarding beats: counts/distances deciding whether a beat is actionable yet.
    contextProvider: () => {
      let trackedContacts = 0;
      let nearestDebrisM = null;
      // degrees between her heading (the velocity direction, the game's "forward": AutoLock's arc) and that nearest piece;
      // null = unknown. The tease_lock line says "in front" only while this is under 45° when it SHOWS (a held hint).
      let nearestDebrisFrontDeg = null;
      try {
        if (debrisField && typeof debrisField.getDiscoveredCount === 'function') {
          trackedContacts = debrisField.getDiscoveredCount(true);
        }
        const playerPos = player && player.getPosition ? player.getPosition() : null;
        if (debrisField && playerPos && typeof debrisField.getDebrisNear === 'function') {
          // Nearest discovered debris distance (metres). 5 km search window: getDebrisNear takes SCENE units
          // (1 unit = 100 km, Constants.SCENE_SCALE = 0.01 per km), so 5 km is 5 * SCENE_SCALE.
          const near = debrisField.getDebrisNear(playerPos, 5 * Constants.SCENE_SCALE);
          let bestKm = Infinity;
          let bestSp = null;
          for (const d of (near || [])) {
            if (!d) continue; const live = debrisField.getDebrisById ? debrisField.getDebrisById(d.id) : null; if ((live ? live.discovered : d.discovered) === false) continue; // canonical flag: the frame cache can hold pre-reveal snapshots
            if (typeof d.distanceKm === 'number' && d.distanceKm > 5) continue; // getDebrisNear reuses a same-frame wider (500 km sensor) result unfiltered when the radius shrinks: keep to the 5 km we asked for
            if (typeof d.distanceKm === 'number' && d.distanceKm < bestKm) { bestKm = d.distanceKm; bestSp = d._scenePosition || null; }
          }
          if (bestKm < Infinity) nearestDebrisM = bestKm * 1000;
          const vel = player && player.getVelocity ? player.getVelocity() : null;
          if (bestSp && vel) {
            const tx = bestSp.x - playerPos.x; const ty = bestSp.y - playerPos.y; const tz = bestSp.z - playerPos.z;
            const tl = Math.hypot(tx, ty, tz); const vl = Math.hypot(vel.x, vel.y, vel.z);
            if (tl > 1e-12 && vl > 1e-12) {
              nearestDebrisFrontDeg = Math.acos(Math.max(-1, Math.min(1, (tx * vel.x + ty * vel.y + tz * vel.z) / (tl * vl)))) * 180 / Math.PI;
            }
          }
        }
      } catch (_e) { /* context is best-effort */ }
      const hasTarget = !!(targetSelector && targetSelector.getActiveTarget && targetSelector.getActiveTarget());
      // Zoom Ladder, owner 2026-09-02: away from the flying view (F3 hull / F5–F7 icon floors) the player is exploring,
      // not stuck — the Director
      // defers its stall escalation and ignores ladder inputs. ladderController is constructed later in boot; read live, guarded.
      let ladderAway = false;
      try {
        ladderAway = !!(ladderController && ladderController.isActive() && ladderController.currentFloor() !== 2);
      } catch (_e) { /* best-effort */ }
      // The cargo berth: the same answer N's refusal reads (LassoSystem.collarBusyNow -> netRouting.collarBusyState). Best-effort: free if unreadable.
      let collarBusy = false;
      let collarWaitS = NaN;
      try {
        const berth = lassoSystem && typeof lassoSystem.collarBusyNow === 'function' ? lassoSystem.collarBusyNow() : null;
        collarBusy = !!(berth && berth.busy);
        if (berth) collarWaitS = berth.waitS;
      } catch (_e) { collarBusy = false; }
      // D's own refusal for the selected piece (ArmManager.launchHoldRefusal, the D press's answer): the out-of-mother-nets line says
      // the wait while it holds, with the hand-off's seconds. null = D is free (or no piece selected).
      let dHold = null;
      try {
        const sel = targetSelector && targetSelector.getActiveTarget ? targetSelector.getActiveTarget() : null;
        dHold = (sel && armManager && typeof armManager.launchHoldRefusal === 'function' ? armManager.launchHoldRefusal(sel) : null) || null;
      } catch (_e) { dHold = null; }
      return { trackedContacts, nearestDebrisM, nearestDebrisFrontDeg, hasTarget, targetOutOfRange: _onboardingTargetOutOfRange, targetInRange: _onboardingTargetInRange, daughterReady: _daughterReadyWithNets(), ladderAway, collarBusy, dHold, dHoldWaitS: collarWaitS };
    },
    // Live floor for the DETAIL onboarding beat. ladderController is constructed later; read live (GestureSplash idiom).
    floorProvider: () => ((ladderController && !ladderController.isRiding() && !(ladderController.introInFlight && ladderController.introInFlight())) ? ladderController.currentFloor() : null),
    // The ORBITAL_VIEW start defers while the opening-dance unfold is running — the dance is wordless; the boot beat
    // waits for OPENING_DANCE_HANDOVER (the Director listens for it itself). Flag off / ?shot / reduced motion →
    // isActive() is false → unchanged behavior.
    deferWhile: () => openingDance.isActive(),
    // The magazine a run starts with at the bought fibre tier (6/8/10), not the start-tier 4.
    getMotherNetCapacity: () => captureNetSystem.getMotherNetCapacity(),
  });


  resourceSystem.setCargoSystem(cargoSystem);   // dual-mode fuel
  player.setResourceSystem(resourceSystem);
  player.setCargoSystem(cargoSystem);

  cameraSystem = new CameraSystem(camera, canvas, scene, sceneManager);
  cameraSystem.setPlayer(player);   // pod-muzzle anchor for the mother net ceremony
  // Floor 3's route map looks across her orbit plane from the Sun's side (Sky 54 lane D, DECISIONS §128 row 1)
  cameraSystem.setLadderSunDirSource(() => (sunLight ? sunLight.sunDirection : null));

  // Mothership inspection callouts (in-world 3D labels); gated internally on the inspection events.
  motherCallouts = new MotherCallouts(player, camera, {
    canvas,
    // With the ladder ON, the F1 click verb is the part's DOSSIER: clicking a hull part or its card shows the part
    // in the ONE workbench pane — `WorkbenchPane.showPart(part)` focuses the REFIT block on the part's subsystem
    // (8→7 refitIndex; detached parts, THERMAL), opens the SPECS entry with `via` = the clicked callout name + the
    // click anchor (the framed portrait — the record's `screen` / `bounds` / `id` ride the call, so nothing goes
    // stale), OPENS the pane if it was closed, and files the Subnautica unlock request (scanPart: a LOCKED entry →
    // CODEX_UNLOCK_REQUEST over the one path). workbenchPane is constructed in the ladder block BELOW (late-binding
    // closure, the getLadderController style); the guard makes a pre-construction click a no-op. Flag-off
    // (?ladder=0): NO onPartClick key is passed at all, so MotherCallouts' one CODEX_OPEN_ENTRY emitter runs
    // unchanged (pinned in test-LadderController).
    ...((Constants.LADDER && Constants.LADDER.ENABLED) ? {
      onPartClick: (part) => { if (workbenchPane) workbenchPane.showPart(part); },
    } : {}),
  });

  const startPos = player.getPosition();
  camera.position.copy(startPos);
  camera.position.y += 0.00008;

  // Training missions 1-3 (DECISIONS §65 row 1): the ONE mission getter. CommsSystem holds "do this" lines until she is
  // stuck and drops colour lines while `isTrainingNow()` (TrainingHintGate) says so; EnvironmentSystem and the other
  // colour emitters ask the same function. It is read live, never a flag set on MISSION_START (not emitted for mission 1).
  commsSystem = new CommsSystem({ getMissionNumber: () => scoringSystem.getMissionNumber() });

  // MissionCoach (chapters 2+; chapter 1 stays with OnboardingDirector): the chapter onset keys on MISSION_START and
  // holds while a depot stop is pending — the predicate is GameFlowManager's (the ONE depot decision per catch);
  // gameFlowManager is the imported singleton, read lazily per gameplay frame, so init() order is moot.
  const depotStopPending = () => gameFlowManager.isDepotStopPending();
  missionCoach = new MissionCoach({ eventBus, scoringSystem, persistenceManager, commsSystem, depotStopPending, fieldRegistry });
  missionCoach.init();
  // After every autopilot approach, in every mission (training 1-3 and the real ones), the coach says the gas it used (DECISIONS §38 row 10).
  approachCostLine = new ApproachCostLine({ eventBus });
  approachCostLine.init();

  // Late-bind live-data + codex context into the inspection callouts (not in the constructor: motherCallouts is
  // built before commsSystem); every reference is optional and cards degrade to static rows if missing.
  if (motherCallouts?.setLiveCtx) {
    motherCallouts.setLiveCtx({
      resourceSystem, commsSystem, codexSystem,
      powerDistribution, despinLaser, player, armManager,
    });
  }

  hud = new HUD();
  hud.setCityLabels(cityLabels);
  // NetInventoryPanel is SUSPENDED (never displayed) pending a UX redesign (archive/ROADMAP.md). The panel still
  // mounts so internal event tracking works, but setVisible is never called.
  menuScreen = new MenuScreen(sceneManager ? sceneManager.currentTier : null);
  menuScreen.setHelpOpener(() => hotkeyOverlay && hotkeyOverlay.toggle());   // menu "?" = the ? key's list
  // The menu NEW VERSION READY card's watcher. With a service worker the truth is a build installed and waiting
  // (js/core/UpdateWatch.js); data/build-tag.json (sw.js serves it local-first, from the running build's cache) is
  // the baseline read here at boot and the truth when there is no worker. Checked once per start (the first MENU
  // entry, or a return after ≥ 1 h hidden — the iPad resumed days later), once more a minute later if nothing was
  // found, then not again (owner 2026-10-18, DECISIONS §16); also on a serviceWorker controllerchange (a reason to
  // re-read, never a second truth). A new hash → Events.UPDATE_AVAILABLE once per build → MenuScreen mounts the card
  // (menu ONLY); before a game has begun, Events.UPDATE_AUTO_APPLY → the menu switches to it by itself.
  // Flag-INDEPENDENT by owner law: a ?ladder=0 fallback build must still be able to say "update ready" (the module
  // never reads Constants.LADDER; no DOM until a change). Started BEFORE the boot MENU transition below so the
  // first menu counts.
  updateWatch = new UpdateWatch({ eventBus, events: Events, menuState: GameStates.MENU });
  updateWatch.start();
  menuScreen.setUpdateChecker(() => updateWatch.checkNow());   // the notes card's "Check for updates" (owner 2026-10-26)
  briefingScreen = new BriefingScreen();
  shopScreen = new ShopScreen();
  // The scan's close-look reach follows the instruments she owns (DECISIONS §92 row 2). Read LIVE from the shop's
  // ownership map, so a purchase or a loaded save counts with no event.
  sensorSystem.setUpgradeCheck((id) => (shopScreen.purchasedUpgrades.get(id) || 0) > 0);
  gameOverScreen = new GameOverScreen();

  targetReticle = new TargetReticle(camera);
  targetReticle.setVisible(false);

  navSphere = new NavSphere(camera);
  navSphere.setVisible(false);

  debrisWireframe = hud.debrisWireframe;   // created by HUD (integrated right-column layout)

  dockingReticle = new DockingReticle(camera, scene);
  dockingReticle.setVisible(false);
  // The glass captions name a button only while it is on screen; both are read when a caption is drawn.
  dockingReticle.setGlassControls({
    hasStepButton: (label) => !!(hud && hud.hintTicker && hud.hintTicker.hasStepButton(label)),
    isDespinUp: () => !!(touchVerbButton && touchVerbButton._despinShown),
    isTurnPadUp: () => !!(touchControls && touchControls.isTurnPadShown()),
    // The piloted daughter's CHANGE TOOL button is on her DAUGHTERS row (StatusPanel.toolButtonUp).
    toolButtonUp: () => {
      const a = inputManager && inputManager.armPilotMode && cameraSystem && cameraSystem.getPilotedArm ? cameraSystem.getPilotedArm() : null;
      return !!(a && hud && hud.statusPanel && hud.statusPanel.toolButtonUp(a.index));
    },
  });

  velocityStreaks = new VelocityStreaks();
  // Canvas starts visible — empty overlay is transparent, no visual impact;
  // STATE_CHANGE listener hides/clears when leaving gameplay states

  debrisMap = new DebrisMap();

  debugOverlay = new DebugOverlay();
  _bootMark('UI constructed (HUD/Menu/Briefing/Shop/GameOver/Reticles/NavSphere/DebrisMap/DebugOverlay)');

  hud.setCommsSystem(commsSystem);

  // The right pane column reserves its slot for the NavSphere and reclaims it when the sphere is minimized/hidden.
  if (typeof hud.setNavSphere === 'function') hud.setNavSphere(navSphere);
  // On a short screen the corner orb sits under the right column (comms, NEXT) instead of over it.
  // The closure reads `nextPane` lazily (a module-level `let`, built later); no layout read, cached numbers only.
  if (typeof navSphere.setCornerTopProvider === 'function') {
    navSphere.setCornerTopProvider(() => {
      const top = hud.rightColumnTopPx ? hud.rightColumnTopPx() : null;
      if (top == null) return null;
      return top + ((nextPane && nextPane.isShown()) ? nextPane.heightPx() : -10);
    });
  }

  // Pane-density pure-scenery rung also drops the constellation name labels, the Sun / Moon / planet name labels
  // (sky-labels rung) and can hide the mother ship for an empty-orbit view.
  if (typeof hud.setStarfield === 'function') hud.setStarfield(starfield);
  if (typeof hud.setSunLight === 'function') hud.setSunLight(sunLight);
  if (typeof hud.setMotherCraft === 'function') hud.setMotherCraft(player);

  if (armManager) hud.setArmManager(armManager);
  // Her row's CHANGE TOOL button shows only for the daughter being piloted (read when a row is drawn).
  hud.statusPanel.setPilotedArmGetter(() => (inputManager && inputManager.armPilotMode && cameraSystem && cameraSystem.getPilotedArm ? cameraSystem.getPilotedArm() : null));
  if (armManager) player.setArmManager(armManager);
  debrisField.setMotherDragSource(player);   // the welcome pieces share her drag coefficient (the area and mass her last drag step used)
  setNetWinchSource(() => player.hasNetWinch());   // net-odds-1107 D13: the release, the panel and the ring all read the closing winch from the player
  if (lassoSystem && typeof hud.setLassoSystem === 'function') hud.setLassoSystem(lassoSystem);   // NetInventoryPanel polls initial ammo state

  if (Constants.FEATURE_FLAGS.CAPTURE_NET) {
    captureNetSystem.init({ player, debrisField, audioSystem, armManager, lassoSystem });   // initialize mother pod inventory + set _initialized; deps back the mother-pod anchor provider + pin API + winch pitch + corridor test
    player.setCaptureNetSystem(captureNetSystem);     // §4.4: berthed-mass translational scaling in _applyThrust
    lassoSystem.setCaptureNetSystem(captureNetSystem);   // a lassoed catch adopts onto the nose-collar berth (the one holding model)
    debrisField.setReseatNetSource(captureNetSystem);   // the welcome re-seat never moves a piece a mother net is flying at or holding
    cameraSystem.setLassoSystem(lassoSystem);   // the short lasso catch cut reads the live cast state
    captureNetVisual.init(motherCarriedRoot, player, captureNetSystem, sceneManager, scene);   // sceneManager backs the LOW-tier garnish gate
    // Staged furnace-breakdown choreography (chunks → furnace, net drawn in).
    furnaceBreakdownVisual.init(motherCarriedRoot, player);
    // The leash hand-off — line, real-size bags, cone swivel (reads player.leashDriver.view()).
    leashVisual = new LeashVisual({ scene: motherCarriedRoot, player, sceneManager, netVisual: captureNetVisual });   // drawn in the near-field pass with the ship
  }

  if (Constants.FEATURE_FLAGS.LASER_DESPIN) {
    despinLaser.init({ scene, player, targetSelector, resourceSystem, armManager, debrisField });
  }

  // Reward-first onboarding: front-arc autolock + net-range tracking. Auto-selects the nearest forward debris so a
  // new player gets the lock + first catch in the first ~10 s; emits TARGET_IN_RANGE/OUT_OF_RANGE (reticle flip,
  // in-range-only lock earcon, range→AP gate).
  autoLockController = new AutoLockController({ player, debrisField, settingsManager });

  hud.setCodexSystem(codexSystem);
  // Feed glossary seen-state to the comms panel so inline terms drop their first-use cue once seen.
  if (glossaryState && hud.commsPanel && typeof hud.commsPanel.setGlossaryState === 'function') {
    hud.commsPanel.setGlossaryState(glossaryState);
  }
  eventBus.on('codex:toggleUI', () => { if (codexViewerUI) codexViewerUI.toggle(); });
  // Glossary deep-link (§11.8): a clicked inline term opens the viewer on its entry.
  // `anchor` rides through: Houston's "manual" lands on page one's WARNING box.
  eventBus.on(Events.CODEX_OPEN_ENTRY, (data) => {
    if (codexViewerUI && data && data.id) codexViewerUI.openEntry(data.id, { anchor: data.anchor, via: data.via });
  });

  gameOverScreen.setShopScreen(shopScreen);

  shopScreen.setCargoSystem(cargoSystem);
  shopScreen.setResourceSystem(resourceSystem);   // the resupply is priced by the tank gas
  shopScreen.setCapsuleCity(() => gameFlowManager.capsuleOffered());   // route-1107-d2: the reentry capsule row is sold only while a capsule part posting is open (F4)
  shopScreen.setScoringSystem(scoringSystem);

  // CH5 ISS conjunction boss (protect-the-asset). Needs the shop (elevator-mass award) + debrisField (ISS-track
  // spawn), so it is constructed after shopScreen is wired, unlike MissionCoach above. Onset: MISSION_START into
  // mission 5 + the same depotStopPending hold.
  issConjunctionBoss = new IssConjunctionBoss({
    eventBus, scoringSystem, debrisField, shopScreen, persistenceManager, depotStopPending,
    // DECISIONS §62 row 2: it arms only at the station field, lined up with the station (route-1101 lane S2)
    stationLinedUp: () => gameFlowManager.stationLinedUp(),
    // route-1106 lane S4: the finish burn is billed before the boss arms; the pieces are built in the station's own plane (51.6 deg start only)
    finishStationBurn: () => gameFlowManager.finishStationBurn(),
    stationPlane: () => gameFlowManager.stationPlane(),
    // route-1107-d2: the real object a start city protects instead of the ISS (its height, lines and plane rule); null at New York
    stationObject: () => gameFlowManager.stationObject(),
    // never two bosses at once: not while the Starlink boss (mission 9, built just below) is armed or running
    otherBossBusy: () => !!starlinkCascadeBoss && (starlinkCascadeBoss.isArmed() || starlinkCascadeBoss.isActive()),
  });
  issConjunctionBoss.init();
  gameFlowManager.setIssBoss(issConjunctionBoss);    // the "where next" list's wait row shows while the boss is still to come

  // CH9 Starlink fragmentation boss (race-the-cascade).
  // Plan route-1130-starlink (DECISIONS §121 rows 1-2, 5): the boss runs on SHIP DAYS and adds its own rows to the "where next" list.
  //  - getShipDays: the clock (without it the break-up and the judgement start late);
  //  - climbDays: her trip days to the satellite's height from where she is, read once at the warning (the lead is at least that + 2 days);
  //  - seed: `?seed=N` on a dev host (the same cloud again), else rolled at the warning;
  //  - openWhereNext: the list opens by itself when every piece of the group she is at is caught, let go or far.
  const _cloudSeedQ = new URLSearchParams(devSearch(window.location)).get('seed');
  starlinkCascadeBoss = new StarlinkCascadeBoss({
    eventBus, scoringSystem, debrisField, shopScreen, persistenceManager, depotStopPending,
    openWhereNext: () => gameFlowManager.openWhereNextNow(),
    getShipDays: () => gameState.shipDays,
    climbDays: () => {
      const plan = fieldRegistry && fieldRegistry.planTo({ id: FREE_ID, altKm: Constants.STARLINK_BOSS.ORBIT.altKm }, { cos: 1 });
      return plan && plan.profile && Number.isFinite(plan.profile.days) ? plan.profile.days : null;
    },
    seed: /^\d{1,10}$/.test(_cloudSeedQ || '') ? Number(_cloudSeedQ) : null,
  });
  starlinkCascadeBoss.init();
  gameFlowManager.setExtraRowsSource(starlinkCascadeBoss.rowsSource());   // the dead satellite's rows, the pieces' rows, the wait row

  // GameFlowManager gets reduced refs: the other 13 (screens, reticles, hud, comms, subsystemEvents, debrisWireframe,
  // kessler, trawl, targetSelector ...) are decoupled via EventBus (GAME_STATE_CHANGE, VIEW_CONFIG_CHANGE, ...).
  gameFlowManager.init({
    player, debrisField, armManager, cameraSystem,
    shopScreen,
    resourceSystem, cargoSystem,
    lassoSystem, // a lasso in flight blocks the stranded rule
    sunLight, // opening-light staging (_stageOpeningLight, new-game paths only)
    autopilotSystem, // the transfer trip's prograde hold (holdPrograde / releasePrograde)
    fieldRegistry, // the field she is at, the save block, where the trip goes (FIELDS_BY_HEIGHT)
  });

  autopilotSystem.init({
    player, targetSelector, trawlManager, debrisField, armManager,
    targetAcquisition,
  });
  // Aim-before-launch: give ArmManager the autopilot for the daughter ceremony.
  if (typeof armManager.setAutopilot === 'function') armManager.setAutopilot(autopilotSystem);
  // Her "launch the net" / "In position" lines say the berth wait while N would be refused (the lasso's one predicate).
  autopilotSystem.setCollarBusyProbe(() => lassoSystem.collarBusyNow());

  // Earth city labels (5 key, off by default, persisted): offline-first local JSON, attached to the command-view Earth.
  cityLabels.load().then((count) => {
    if (!count) return;
    cityLabels.attach({
      parent: earth.getGroup(),
      radius: Constants.EARTH_RADIUS,
      camera,
      container: document.getElementById('hud-overlay'),
      // The command-view Earth uses a default SphereGeometry equirectangular texture (prime meridian at +X, east
      // toward -Z). latLonToPosition runs east toward +Z, so mirror longitude to align labels with continents.
      mirrorLon: true,
      // In-view peaks are 22-39 labels, so 28 binds only in the densest stretches. 6 = measured
      // global peak pads-in-one-view, so pads are never truncated.
      maxVisible: 28,
      maxVisibleLaunch: 6,
      // Floor 4 zooms out to 1300 u (2026-11-21; 500 u from 2026-11-19): names stay whole up to 400 u and fade out by 500 u rather than
      // smear, so none show past 500 u (the same fade, not tied to the stop).
      farFadeNear: 400,
      farFadeEnd: 500,
      // Floor 4 mid zoom (camera 1.5+ radii out): a name that would run past Earth's edge flips onto the planet, or fades.
      discFlipFrom: Constants.EARTH_RADIUS * 1.5,
      // Hide a dot inside the ship's screen circle (live position; radius covers every radiator pose).
      occluders: cityLabels.shipOccluders(() => player && player.position),
      // A city name that would touch a lit object's name box or ring gives way (Sky 30 F: names show with any Highlight list on).
      blockers: () => (realSkyLayer && realSkyLayer.litBoxes ? realSkyLayer.litBoxes() : null),
      // Globe only: names fade out ~10 s after she arrives or last grab-drags Earth; a drag brings them back (§102 row 5).
      calmFade: makeCityCalm(
        () => {
          if (!(ladderController && ladderController.isActive())) return null;
          const l = ladderController.ladder;   // allocation-free floor read (currentFloor() builds an object)
          return (l && l.floorId) ? l.floorId() : ladderController.currentFloor();
        },
        () => (cameraSystem && cameraSystem.ladderGrabMs ? cameraSystem.ladderGrabMs() : -Infinity)),
      // Globe only: place names smaller and dimmer than the satellite names (Sky 52, owner 12-02, DECISIONS §127 row 4).
      quiet: () => {
        if (!(ladderController && ladderController.isActive())) return false;
        const l = ladderController.ladder;   // allocation-free floor read, as calmFade's
        return ((l && l.floorId) ? l.floorId() : ladderController.currentFloor()) === 4;
      },
    });

    // Launch cameo: one plume from the home spaceport, same Earth group + mirrorLon as the city labels;
    // fired by GameFlowManager on first ORBITAL_VIEW.
    launchCameo.attach({
      parent: earth.getGroup(),
      radius: Constants.EARTH_RADIUS,
      camera,
      mirrorLon: true,
      sunLight,
    });
    // A reset within the 16 s cameo window must clear _active, or the next game's fire() is silently refused.
    eventBus.on(Events.GAME_RESET, () => launchCameo.reset());

    // Ambient launches: any pad fires a plume as it orbits into view. Silent by design (the pad's label pill
    // pulses instead of a comms line). Cooldown-limited.
    ambientLaunchScheduler.init({
      camera,
      parent: earth.getGroup(),
      radius: Constants.EARTH_RADIUS,
      mirrorLon: true,
      cities: cityLabels.getCities(),
    });
  }).catch((e) => console.warn('[main] cityLabels:', e));

  inputManager = new InputManager();
  // Skills pane mounts on #hud-overlay, after the HUD build.
  const hudOverlay = document.getElementById('hud-overlay');
  skillsPane = new SkillsPane(hudOverlay);
  testsPane = new TestsPane(hudOverlay); // closed Tests fold-out (sound list inside); inert unless ?tests=1 / ?sounds=1
  hud.enableSkillReveal();

  inputManager.init({
    gameState, player, armManager, cameraSystem, targetSelector,
    debrisField, debrisWireframe, dockingReticle, hud, targetReticle,
    navSphere, debrisMap, audioSystem, debugOverlay, sensorSystem,
    lassoSystem, autopilotSystem, codexViewerUI, hotkeyOverlay,
    // Unified acquire helper (Shift+N / Shift+A route here).
    targetAcquisition,
    // Mother Large Net routing (>500 kg → fireMotherNet).
    captureNetSystem,
    // Key 6 = constellation labels toggle.
    starfield,
    // Smart-default Space key consults the Director.
    onboardingDirector,
    transitionToState: (s, p) => gameFlowManager.transitionToState(s, p),
    deployArm: () => gameFlowManager.deployArm(),
    applyUpgrades: () => gameFlowManager.applyUpgrades(),
    setPaused: (val) => { gameFlowManager.paused = val; },
    // P / Esc just paused: show the pause card (its lift unpauses). Never from togglePause itself (show mode's cards pause first).
    onKeyPause: () => focusPauseCard.onKeyPause(),
    getPaused: () => gameFlowManager.paused,
    setLastTime: (t) => { lastTime = t; },
    setApproachTarget: (t) => { gameFlowManager.approachTarget = t; },
    setApproachComplete: (v) => { gameFlowManager.approachComplete = v; },
    // Zoom Ladder keys (00-spec §5: Esc / PgUp / PgDn / Space). A closure, not a direct ref: LadderController
    // is constructed in the ladder block BELOW this init call. InputManager forwards these keys only while
    // ladderController.isActive() (flag on + gameplay + engaged).
    getLadderController: () => ladderController,
    // U opens / closes the fate list of a big catch (late-binding: the list is built right after this init).
    getFateList: () => fateList,
    // K with nothing at the collar lets go of a no-salvage bag on a daughter's rack (late-binding).
    letGoRackBag: () => gameFlowManager.letGoRackBag(),
    // SAFETY OVERRIDE radiator sweep (owner 2026-09-09): while the OVERRIDE panel is engaged (grid up) the O key
    // runs PlayerSatellite.toggleFlowerOverride (the full FOLDED ↔ DEPLOYED travel) instead of the STOW ↔ CARGO
    // toggle. Late-binding (overridePane is built in the ladder block below); absent / collapsed → false.
    isOverrideEngaged: () => !!(overridePane && typeof overridePane.isExpanded === 'function' && overridePane.isExpanded()),
    // The F key runs the F1-bar FURNACE gag (late-binding).
    pressFurnace: () => { if (overridePane && typeof overridePane.pressFurnace === 'function') overridePane.pressFurnace(); },
  });
  inputManager.start();
  // The lasso catch cut never STARTS over active piloting: a key held before wrap contact produces no fresh
  // keydown, so the cut's any-input abort alone could not protect that player.
  cameraSystem.setLassoCutInputProbe(() => inputManager.anyKeyHeld());
  _bootMark('InputManager started + gameFlowManager.init');

  // --- Fate list ---
  // A big caught piece pays when disposed of, so the player picks the way here: U (floors 2-4) or the CHOOSE chip on glass opens the
  // list for the pieces aboard; a pick goes to `setFate`, and only a true answer emits BIG_PIECE_FATE for the fate's executor. Built here,
  // BEFORE the ladder block, so its capture-phase key listener runs ahead of the ladder's. While open, the where-next list (floor 4)
  // is held hidden (`holdWhereNext`: stays pending, returns on close). Not inside the ladder gate: `?ladder=0` has no floors,
  // and a big piece must still have a way to be disposed of there.
  fateList = new FateList({
    doc: document,
    getPieces: () => pendingAboard(),
    getRows: (piece) => buildFateRows(piece, fateContext({
      registry: fieldRegistry, player, resourceSystem,
      turnWaitS: gameFlowManager.whereNextRowsOpts().turnWaitS,
    })),
    setFate: (id, fate) => gameFlowManager.setFate(id, fate),
    glass: () => GestureHints.isGlass(),
    isInputBlocked: () => whereNextInputBlocked(),
    getFloor: () => ((ladderController && ladderController.isActive && ladderController.isActive() && ladderController.currentFloor)
      ? ladderController.currentFloor() : null),
    inGameplay: () => gameState.isGameplay(),
    onOpenChange: (open) => { if (navcomFloor && navcomFloor.holdWhereNext) navcomFloor.holdWhereNext(open); },
  });
  // The Targets pane's selected row says what a big piece pays when disposed of (owner and value ride on the field body).
  if (hud && hud.targetPanel && hud.targetPanel.setPieceLookup) hud.targetPanel.setPieceLookup((id) => debrisField.getDebrisById(id));

  // --- Zoom Ladder (archive/ladder/03-plan.md M1) ---
  // The single WheelRouter owns ALL wheel input: it replaces the three shipped listeners (InputManager
  // window-capture, CameraSystem canvas, the deleted strategic map's canvas) and dispatches to the arm-SK branch,
  // the ladder (flag on), or the legacy zoom (flag off). LadderController owns the pure ZoomLadder core + the
  // CameraSystem ride engine + the per-floor render block. Everything is inert while Constants.LADDER.ENABLED
  // is false (?ladder=0).
  // The edge-chrome core is built FIRST, gated (the openShop ternary), and handed to the rail (RailIndicator
  // applies its phase per refresh) and to the controller (floor / ride / pure-scenery wake sources).
  // Flag-off: null → `new RailIndicator({ edgeChrome: null })`.
  edgeChrome = (Constants.LADDER && Constants.LADDER.ENABLED) ? new EdgeChrome({ reducedMotion: _prefersReducedMotion() }) : null;
  railIndicator = new RailIndicator({ edgeChrome });
  // F6 (NAVCOM) content orchestrator. Constructed INSIDE the ladder block (EventBus/costume order =
  // construction order) and injected into LadderController, which activates/ticks it on F6 arrival and
  // dispatches its 'plan-transfer' Space verb. The world→screen projector is built off the ladder camera;
  // onPlanTransfer routes the planned transfer into the shipped approach autopilot. Never activated while
  // LADDER.ENABLED is false.
  // The real catalogue (data/sky.json, fetched on the first entry to floor 4 or 5) as dots; both floors show/hide it from their
  // activate()/deactivate(). ActiveSatellites' hand-placed template orbits are hidden while it shows (nothing invented on 4-5).
  // The globe's panel (Sky 48, DECISIONS §122): a first visit (nothing saved) shows five closed boxes with Famous lit, or the menu language's country (its flag) when it is in
  // the Country list; after that the card keeps what is ticked itself (RealSkyCard, REAL_SKY_PANEL). Esc unticks every lit box.
  const realSkyCard = new RealSkyCard({
    getFlag: () => settingsManager.getLanguageEntry().flag,
    // Starlink layers (Sky 37 plan, Sky 39): the rings / bands / labels of a lit layer; the card passes isGlass and isOn (globe only), the viewport is bound here
    starlinkRims: (o) => createStarlinkRims({ ...o, getViewport: () => ({ w: window.innerWidth, h: window.innerHeight }) }),
    reducedMotion: _prefersReducedMotion,   // no "Launched by" Play under reduced motion
  });
  realSkyLayer = new RealSkyLayer({
    scene,
    getCamera: () => (cameraSystem ? cameraSystem.camera : null),
    getViewport: () => ({ w: window.innerWidth, h: window.innerHeight }),
    dateMs: () => sunStorms.dateMs(),
    clock: gameClock,
    isGlass: () => GestureHints.isGlass(),
    card: realSkyCard,
    // Mouse hover on floors 4-5 (lane sky-look-1119): a pointer cursor over a dot that a click would open.
    setCursor: (c) => { const cv = document.getElementById('game-canvas'); if (cv) cv.style.cursor = c; },
    // Floor 4 "fly to a dot" (double-click / double-tap a dot, a search hit, double-click the card's name): the globe turns to it, and
    // that turn is HER move, so the floor-4 idle wait turns the view back to the field afterwards (owesReturn; plan sky-trio-1118).
    onFlyTo: (dir) => (cameraSystem ? cameraSystem.ladderTurnEarthDir(dir, { owesReturn: true }) : false),
    hideWhileActive: activeSatellites ? [activeSatellites.group] : [],
  });
  realSkyCard.attachLayer(realSkyLayer);   // the Highlight menu calls the layer (setHighlight, flyTo, select, setKeepOut)
  realSkyPanel = realSkyCard;
  // The real Moon on floors 4-5 (owner 2026-11-21): SunLight places it from the ephemeris at the dots' own sky time.
  if (sunLight && typeof sunLight.setSkyClock === 'function') sunLight.setSkyClock(() => realSkyLayer.skyDateMs());
  navcomFloor = new NavcomFloor({
    realSky: realSkyLayer,
    simple: () => !!(hud && hud.isSimpleTargets && hud.isSimpleTargets()),   // plain trip lines at the simple level
    clusterSource: debrisField,
    player,
    project: navcomProject,
    // LadderBridge re-emits DEBRIS_MAP_CLUSTER_SELECTED (the retired debris map's wire) before the transfer engages.
    onPlanTransfer: (cluster) => { clusterSelected(eventBus, Events, cluster); return autopilotSystem.engageCluster(cluster); },
    // F6 fuel reachability: Tsiolkovsky remaining-ΔV SSOT. Optional dep; without it the floor renders as before.
    getMassBudget: () => armManager.getMassBudget(),
  });
  // The You box at the end of the globe's key (Sky 48, DECISIONS §122 row 6): "range" shows or hides the blue band around Earth (ReachOrb; DECISIONS §103 row 5), "details" draws her own
  // orbit as a ring and keeps the field card of her ship open (NavcomFloor `youDetails`), "orbit on hover" (Mac only) draws a hovered dot's orbit. Each is its own saved
  // switch, not a kind: the `-` steps reach them through the card's You box.
  {
    const redraw = () => realSkyCard.refreshKinds();
    // The You box all off hides her marker, her word, her edge arrow and her card (Sky 57); one tick on any row brings her back the next frame.
    navcomFloor.setShipShown(() => realSkyCard.youShown());
    realSkyCard.setYouSwitches({
      range: {
        isOn: () => navcomFloor.reachOrb.isEnabled(),
        setOn: (on) => { navcomFloor.reachOrb.setEnabled(on); redraw(); },
      },
      details: {
        isOn: () => navcomFloor.youDetails.isOn(),
        setOn: (on) => { navcomFloor.youDetails.setOn(on); redraw(); },
      },
      // "orbit on hover" (owner 12-01, DECISIONS §125 row 2: "maybe under "YOU" for now"): the Mac's faint orbit under the mouse (§122 row 4), saved, on by default
      hover: {
        isOn: () => realSkyLayer.hoverOrbitOn(),
        setOn: (on) => { realSkyLayer.setHoverOrbit(on); redraw(); },
      },
    });
  }
  // F5 (PROX NET) content orchestrator. Same contract as navcomFloor: built inside the ladder block, injected
  // into LadderController (activates on debrisMode 'tactical', dispatches its 'approach' Space verb).
  // getFocusedCluster is the F6→F5 handoff: the cluster focused on NAVCOM is the corridor target here.
  proxNetFloor = new ProxNetFloor({
    simple: () => !!(hud && hud.isSimpleTargets && hud.isSimpleTargets()),   // title line only at the simple level
    debrisSource: debrisField,
    player,
    // F5 corner minimap ('NavSphere:corner-minimap'): the shipped orb, re-mounted small while PROX NET is active.
    navSphere,
    getFocusedCluster: () => navcomFloor.getFocusedCluster(),
    // The route map (floor 3 zoomed out to 2 u and beyond, DECISIONS §128): every field and resupply satellite by height.
    getFieldMap: () => buildFieldMap(fieldRegistry),
    onApproach: (cluster, arrivalPoint) => {
      clusterSelected(eventBus, Events, cluster);   // LadderBridge, before engage
      return autopilotSystem.engageCluster(cluster, { arrivalPoint });
    },
  });
  // How far a ready daughter can be sent (deploy gate = live tether length x ARM_DEPLOY_RANGE_FRACTION), floors 2-3, not in training 1-3.
  daughterReachBubble = new DaughterReachBubble({
    getArms: () => (armManager ? armManager.arms : []),
    canLaunch: armCanLaunchNow,
    // Allocation-free floor read (the core's floorId; currentFloor() builds a state object): this runs every frame, hidden or not.
    getFloor: () => {
      if (!(ladderController && ladderController.isActive())) return null;
      const l = ladderController.ladder;
      return (l && l.floorId) ? l.floorId() : ladderController.currentFloor();
    },
    isTraining: isTrainingNow,
  });
  // F7 (SDA) content orchestrator: screen-space mass-band chart over live cluster/active-sat/Kessler
  // aggregates. Activated on debrisMode 'massBands'; Space flips the VALUE↔THREAT lens.
  sdaFloor = new SdaFloor({
    realSkyLayer,
    clusterSource: debrisField,
    satSource: () => catalogLoader.getAllActiveSats(),
    realSkySource: () => catalogLoader.getRealSky(),
    kessler: kesslerSystem,
    // the page 1 falling pieces stand still in a paused game (Sky 31, DECISIONS §103 row 3; the time buttons' Pause button is gone since Sky 34, owner 2026-11-25)
    isPaused: () => !!(gameFlowManager && gameFlowManager.paused),
  });
  // The page row (plan sky-top-1121): floor 4 is the top floor and floor 5 is "the row is open". PAGE LIST: page 1 = the debris
  // chart (an adapter over sdaFloor), page 2 = the air chart (systems/AirPage.js: her height and today's Sun, no game state of its own).
  const debrisPage = createDebrisPage(sdaFloor);
  const airPage = new AirPage({
    sunStorms,
    getShipAltKm: () => (player ? player.getAltitudeKm() : null),
    // the same field bands page 1 lists in its footer (data/real-sky.json) and the station's height (data/active-sats.json, norad 25544)
    getFieldBands: () => { const r = catalogLoader.getRealSky(); return r ? r.fieldBands : null; },
    getStationKm: () => { const s = catalogLoader.getActiveSat('25544'); return s && s.tle ? s.tle.alt_km : null; },
  });
  pageRow = new PageRow({
    pages: [debrisPage, airPage],
    enterFloor: () => !!(ladderController && ladderController.enterPageFloor()),
    leaveFloor: () => !!(ladderController && ladderController.leavePageFloor()),
    reducedMotion: _prefersReducedMotion,
  });
  // F3 (HULL CAM) content orchestrator: ship-local blueprint callouts. The projector composes
  // player.localToWorld with the SAME world→screen projector navcomFloor uses; anchor positions resolve from the
  // live ship meshes once per name (the anchor meshes are static, e.g. AftThrusterDeck). Providers feed the
  // detail-lens live rows; every ref guarded, and HullCamFloor swallows provider throws (best-effort).
  // The providers object is HOISTED so the REFIT pane consumes the SAME rows (08-workbench §2). `power` and
  // `cargo` have no provider: the static spec rows of the blueprint manifest carry those two cards.
  const hullcamProviders = {
    engineering: () => {
      // Fuel row honesty: a cargo-fed metal is NOT drawn from the xenon tank, so never report xenon kg under its name.
      if (!resourceSystem || !resourceSystem.getStatus) return [];
      const st = resourceSystem.getStatus();
      const fuel = resourceSystem.getCurrentFuel ? resourceSystem.getCurrentFuel() : null;
      // The pool is a percentage of the base tank, not kg: print the real kilograms.
      const gasNow = Math.round(engineGasKg(st));
      const gasCap = Math.round(engineGasKg({ xenon: st.xenonMax, tankGasId: st.tankGasId }));
      if (fuel && !fuel.fromCargo) return [`FUEL ${st.currentFuelName} ${gasNow}/${gasCap} kg`];
      if (fuel) return [`FUEL ${st.currentFuelName} (CARGO)`];
      return [`FUEL ${gasNow}/${gasCap} kg`];
    },
    // Tier 3 = nothing suppressed, so SUPPRESSED only below it.
    comms: () => (commsSystem && commsSystem.getSuppressionTier
      ? [`LINK: ${commsSystem.getSuppressionTier() < 3 ? 'SUPPRESSED' : 'NOMINAL'}`] : []),
    // thermal: omitted until the flower refit lands (the static MLI spec rows carry that card).
  };
  hullcamFloor = new HullCamFloor({
    player,
    shipMeshSource: {
      _cache: new Map(),
      getAnchorLocalU(name) {
        if (this._cache.has(name)) return this._cache.get(name);
        const m = player.getObjectByName(name);
        let out = null;
        if (m) {
          m.getWorldPosition(_hullTmp);
          player.worldToLocal(_hullTmp);
          out = { x: _hullTmp.x, y: _hullTmp.y, z: _hullTmp.z };
        }
        this._cache.set(name, out);   // static mesh — resolve once per name
        return out;
      },
    },
    project: (localU) => {            // ship-local → world → the navcom projector
      _hullTmp.set(localU.x, localU.y, localU.z);
      player.localToWorld(_hullTmp);
      return navcomProject(_hullTmp);
    },
    providers: hullcamProviders,
  });
  setResupplyOpenGetter(() => gameFlowManager.isResupplyOpenNow());   // the out-of-nets line says "restock at ..." only where she can
  setResupplyOnTheWayGetter(() => gameFlowManager.isResupplyOnTheWay());   // ... and "when you arrive" while the trip to the satellite is under way
  // REFIT section engine (seven-subsystem index, exactly three ranked alternatives, one-click BUY): a block
  // INSIDE the one workbench pane (floor 1 only); Space toggles that pane via the controller's `workbench` dep
  // below. Constructed ONLY while the ladder flag is on, the same live Constants.LADDER.ENABLED every ladder
  // consumer reads (?ladder=0 boots build no pane; test-LadderController pins it). Beside hullcamFloor by
  // design: it shares hullcamProviders. The SPECS engine joins it in the same gate; the WorkbenchPane shell
  // that hosts both is constructed right after them.
  if (Constants.LADDER && Constants.LADDER.ENABLED) {
    // The "where next" list floor 4 hosts. Inside the ladder gate: with ?ladder=0 there is no floor 4, the flow
    // manager is never told it can ask, and a mission boundary flies to defaultNext().
    whereNextList = new WhereNextList({
      doc: (typeof document !== 'undefined') ? document : null,
      // With no mother nets aboard (mission 1 used all four) the resupply satellite is the pre-focused row. The wallet
      // (the call row) and whether a mission start is owed (a mission going on keeps trips for later) come from the flow manager.
      getRows: () => buildWhereNextRows(fieldRegistry, gameFlowManager.whereNextRowsOpts()),
      // The Routes section: the best three routes at her live mass and gas (RoutePlanner, cached on its inputs; asked when the rows rebuild)
      getRoutes: (sortBy) => { const s = gameFlowManager.routePanelState(); return s ? planRoutes(s, { sortBy }) : null; },
      onPick: (id) => { if (rangeMap) rangeMap.notePick(id); return gameFlowManager.pickWhereNext(id); },   // the map keeps the rows she picked from
      glass: () => GestureHints.isGlass(),
      isInputBlocked: () => whereNextInputBlocked(),
    });
    navcomFloor.setWhereNext(whereNextList);
    // The floor 3 route map (Sky 54, DECISIONS §128): the same three routes as the list's Routes section, drawn from her ship when she
    // is zoomed out on floor 3, with one button that picks the first stop (the same pick: notePick + pickWhereNext).
    routeMap = new RouteMap({
      doc: (typeof document !== 'undefined') ? document : null,
      getPlan: () => { const s = gameFlowManager.routePanelState(); return s ? planRoutes(s, { sortBy: whereNextList.sortBy() }) : null; },
      selectable: () => buildWhereNextRows(fieldRegistry, gameFlowManager.whereNextRowsOpts()).selectable,
      onFly: (id) => { if (rangeMap) rangeMap.notePick(id); return gameFlowManager.pickWhereNext(id); },
      sortText: () => ROUTE_SORT_LABELS[whereNextList.sortBy()] || whereNextList.sortBy(),
      // cheap plain flags: a mission start owed and a choice pending (the planner is never asked on a timer)
      stateKey: () => `${gameFlowManager.missionStartOwed() ? 1 : 0}${gameFlowManager.trip && gameFlowManager.trip.isChoosing() ? 1 : 0}`,
      isInputBlocked: () => whereNextInputBlocked(),
      tripLine: () => tripLineText(gameFlowManager.trip),
      glass: () => GestureHints.isGlass(),
    });
    // The events that change a route (the same ones the where-next list re-plans on): ask the planner at the next frame.
    for (const ev of [Events.DEBRIS_CAPTURED, Events.ARM_CAPTURED, Events.BIG_PIECE_FATE, Events.BIG_PIECE_DISPOSED, Events.SCAN_DISCOVERY, Events.TARGET_DISCOVERED]) {
      eventBus.on(ev, () => { if (routeMap) routeMap.markDirty(); });
    }
    // What her catches gave and her own moves used since the last where-next pick (a trip's burn is not counted).
    missionGasTally = new MissionGasTally({ counters: () => resourceSystem, isBurning: isTripBurning });
    missionGasTally.mark();
    bindMissionGasTally(missionGasTally, eventBus, Events);
    // The fields and the satellite by height beside her marker (draws only with the fields flag on). The height
    // column yields to the range map (the map stands in the column's place on the left while it shows).
    navcomFloor.setHeightScale(new HeightScale({ registry: () => fieldRegistry, list: whereNextList, glass: () => GestureHints.isGlass(), yieldTo: () => !!(rangeMap && rangeMap.isShown()) }));
    // Rings by height around Earth, her reach with the gas aboard, her path to the pick (left side of floor 4, the height
    // column's place; follows the list's focus, keeps the pick through wait, hides for the engines' start-up and follows
    // the trip). Updated each frame after the navcom tick.
    rangeMap = new RangeMap({
      list: whereNextList,
      registry: () => fieldRegistry,
      trip: () => gameFlowManager.trip,
      camera: () => cameraSystem,
      floorActive: () => !!(navcomFloor && navcomFloor.isActive()),
      gas: () => ({ aboardKg: engineGasKg(resourceSystem), tankKg: engineGasKg({ xenon: resourceSystem.xenonMax, tankGasId: resourceSystem.tankGasId }) }),
      tally: () => missionGasTally,
      reducedMotion: _prefersReducedMotion,
      // The floor rail (right edge, mid-height) is what the map keeps clear of on a narrow screen; null = its design place.
      rail: () => (railIndicator ? { left: railIndicator.leftPx(), bottom: railIndicator.bottomPx() } : null),
      // The bottom-left transfer-window box grows to three-plus lines on a trip; the text block stays above its live top.
      box: () => (navcomFloor && navcomFloor.transferWindows && navcomFloor.transferWindows.heightPx ? { height: navcomFloor.transferWindows.heightPx() } : null),
    });
    gameFlowManager.setWhereNextAvailable(true);
    // The choice opens / closes (TransferTrip phase `choose`): show the rows and take her to floor 4; a refused pick that
    // puts the choice back (`again`) only rebuilds the rows.
    eventBus.on(Events.WHERE_NEXT, (d) => {
      const open = !!(d && d.open);
      if (whereNextList) whereNextList.setPending(open);
      if (open && !d.again) whereNextJumpOwed = true;
      if (!open) whereNextJumpOwed = false;
      whereNextJump();
    });
    // ONE workbench-pane edge, four consumers (never a second signal path). The shell's ONE onOpenChange calls
    // this; it also re-fires when an OPEN pane changes anchor side, so the side-signed feeds below flip with the
    // drawer. It writes:
    //   1. `_workbenchPaneOpen`: the held-world signal the loop applies through TimeAuthority.calmCap (drawer open
    //      → clock 0), the scheduler's 'partial' cover and the turntable gate;
    //   2. the ONE `CameraSystem.setLadderPaneInset` value, SIGNED BY SIDE: the drawer is left on every floor
    //      (§13 r5; gestures follow it, §13 r6) → +width (the subject lands right of centre), closed → 0. The
    //      camera does the rest (270 ms ease, reduced-motion snap, released on ride/close/disengage);
    //   3. the MotherCallouts pane-edge inset pair, so the callout columns stay out from under the pane: the
    //      drawer's own side gets the pane's width, the other edge 0 (the left column carries Mother and Daughters).
    // widthPx() is a layout read: edges only, never per frame.
    // The END of a workbench break is this same edge: drawer closed while a break is open → ONE WORKBENCH_RESUME
    // (GameFlowManager releases its onset hold + saves; MissionMilestones recaps). Leaving gameplay never emits
    // (GameFlowManager's exit rule releases the flag itself; the GAME_STATE_CHANGE listener below drops ours).
    const _endWorkbenchBreak = (reason) => {
      if (!_workbenchBreak) return;
      _workbenchBreak = false;
      if (!gameState.isGameplay()) return;
      eventBus.emit(Events.WORKBENCH_RESUME, { reason });
    };
    const _syncWorkbenchPanes = () => {
      const open = !!(workbenchPane && workbenchPane.isOpen());
      _workbenchPaneOpen = open;
      // A pane slide is a boost-worthy edge (FrameSched: the drawer animates at native rate); the camera learns the
      // drawer state for the floor-1 TURNTABLE drag gate (live re-gate; no ride needed to arm/disarm).
      _noteSchedInput();
      if (cameraSystem.setLadderPaneOpen) cameraSystem.setLadderPaneOpen(open);
      // The drawer's anchor side: left on every floor (§13 r5; gestures follow it, §13 r6); `isLeft()` is the read.
      const left = !!(workbenchPane && workbenchPane.isLeft && workbenchPane.isLeft());
      const w = open ? workbenchPane.widthPx() : 0;
      cameraSystem.setLadderPaneInset(left ? w : -w);                      // LEFT pane → +width, RIGHT → negative
      motherCallouts.setPaneInsets(left ? w : 0, left ? 0 : w);
      // Consumer 4: the controller records the pane open-state into the player store as the player's intent, only
      // while engaged and never for its own teardown close / the engage re-open (it tells them apart itself).
      // Write-on-change inside the store. ladderController is constructed below: read live, guarded.
      if (ladderController) ladderController.notePaneChange();
      // Drawer closed during a break → the break ends.
      if (!open) _endWorkbenchBreak('closed');
    };
    // (Session U: the below-~1100-px one-pane rule and LibraryPane's breakpoint
    // export retired: there is one pane; nothing collapses.)
    // The SPECS SUBJECT: what the player is looking at on the CURRENT floor, gathered from live reads on an edge
    // (pane open / target selected / floor arrival / lens flip, never per frame) and resolved by the ONE pure table
    // module. Every read is guarded: modules construct in ladder-block order and some are absent flag-off.
    const _specsSubject = () => {
      const floor = (ladderController && ladderController.currentFloor) ? ladderController.currentFloor() : null;
      const part = (motherCallouts && motherCallouts.getFocusedPart) ? motherCallouts.getFocusedPart() : null;
      return resolveSpecsSubject({
        floor,
        partCodexId: (part && part.codexId) || null,
        refitCodexId: (refitPane && refitPane.focusedCodexId) ? refitPane.focusedCodexId() : null,
        target: targetSelector.getActiveTarget(),
        // The focused NAVCOM cluster OBJECT: SpecsSubject resolves it to its inclination-family entry
        // (cluster_<family>) with the altitude band as `secondary`; `clusterFocused` stays the flag-only fallback
        // (hohmann_transfer) for a cluster it cannot name.
        cluster: (navcomFloor && navcomFloor.getFocusedCluster) ? navcomFloor.getFocusedCluster() : null,
        clusterFocused: !!(navcomFloor && navcomFloor.getFocusedCluster && navcomFloor.getFocusedCluster()),
        lens: (sdaFloor && sdaFloor.getLens) ? sdaFloor.getLens() : null,
      });
    };
    // "The library follows": retarget an OPEN workbench pane to the current subject through the shell's ONE
    // openEntry path (keeps the anchor, never runs the entry-less open); a CLOSED pane forgets its page so the next
    // open lands on the new subject. Never opens a closed pane (a floor arrival / selection is not the player's
    // open verb); a null subject leaves an open pane's entry alone. Module-level so the controller's
    // onSubjectChange dep (constructed after the gate) can reach it. The hull CLICK does not ride this (showPart
    // opens the pane itself).
    _specsFollow = () => {
      if (!workbenchPane) return;
      if (!workbenchPane.isOpen()) {
        workbenchPane.forgetEntry();
        return;
      }
      const id = _specsSubject();
      if (id) workbenchPane.openEntry(id);
    };
    // SAFETY OVERRIDE panel (owner 2026-09-07): ONE actuators object, two consumers: RefitPane's chips and
    // OverridePane's buttons drive the SAME toggles (a tap reverses the COMMANDED state, the pane re-reads truth).
    // "OVERRIDE engaged" = the panel's grid is up (main button pressed). Late-binding: overridePane is constructed
    // below; absent / collapsed / disposed → false.
    const _isOverrideEngaged = () => !!(overridePane && typeof overridePane.isExpanded === 'function' && overridePane.isExpanded());
    // RADIATOR rest angle from the REST_POSE name (REST_POSE 'CLOSED' → POSE_CLOSED_DEG); POSE_STOW_DEG (146°)
    // while either is absent.
    const _flowerRestDeg = (FL) => {
      const deg = FL.REST_POSE ? FL[`POSE_${FL.REST_POSE}_DEG`] : undefined;
      return Number.isFinite(deg) ? deg : FL.POSE_STOW_DEG;
    };
    // Toggle direction (the "." law): a COMMANDED θ (rad) nearer the open angle (FL.OPEN_DEG, 146°;
    // DECISIONS §15 "Radiator angles") than the rest pose is "open", so a tap closes it.
    const _flowerCommandedOpen = (thetaRad, FL) => {
      const deg = radToDeg(thetaRad);
      return Math.abs(deg - FL.OPEN_DEG) < Math.abs(deg - _flowerRestDeg(FL));
    };
    // The ONE radiator readout (F1 bar + REFIT chip): MOVING while a slew is pending (incl. the 180° → open-angle
    // settle), else getFlowerStatus().openFrac >= 0.5 → OPEN (the open angle and 180° both read 1), below → CLOSED.
    const _flowerReadout = () => {
      const st = player.getFlowerStatus();
      if (!st) return 'NOT FITTED';
      if (player._flowerTargetTheta !== undefined) return 'MOVING';
      return st.openFrac >= 0.5 ? 'OPEN' : 'CLOSED';
    };
    const ladderActuators = {
      rosaFurl: {
        get: () => (player && typeof player.setRosaFurl === 'function')
          ? (player._rosaFurlTarget < 0.5 ? 'FURLED' : 'DEPLOYED') : null,
        toggle: () => {
          const target = player.setRosaFurl(player._rosaFurlTarget < 0.5 ? 1.0 : 0.0);
          audioSystem?.playClick?.();
          eventBus.emit(Events.ROSA_FURL_INPUT, { target });
        },
      },
      rosaFeather: {
        get: () => (player && typeof player.setRosaFeather === 'function')
          ? (player._rosaFeatherTarget >= 0.5 ? 'FEATHERED' : 'FLAT') : null,
        toggle: () => {
          const feathered = player.setRosaFeather(player._rosaFeatherTarget >= 0.5 ? 0.0 : 1.0) >= 0.5;
          audioSystem?.playClick?.();
          eventBus.emit(Events.ROSA_FEATHER_INPUT, { feathered });
        },
      },
      struts: {
        // No chip unless a DOCKED daughter can take the write (toggleStruts returns null otherwise); daughters
        // away → no STRUTS chip until one berths.
        get: () => (armManager && armManager.arms && typeof armManager.strutsDeployed === 'function'
          && armManager.arms.some((a) => a && a.state === Constants.ARM_STATES.DOCKED))
          ? (armManager.strutsDeployed() ? 'DEPLOYED' : 'STOWED') : null,
        toggle: () => {
          if (!armManager || typeof armManager.toggleStruts !== 'function' || armManager.toggleStruts() === null) return;
          audioSystem?.playClick?.();
          eventBus.emit(Events.STRUT_DEPLOY_INPUT);
        },
        // F1 bar (DECISIONS §15 row 9): a docked strut mid-swing reads MOVING.
        moving: () => !!(armManager && armManager.arms
          && armManager.arms.some((a) => a && a.state === Constants.ARM_STATES.DOCKED && a._strutTargetAlpha !== undefined)),
      },
      // RADIATOR open / closed (F1 bar + REFIT chip). REST pose = the closed one (THERMAL.FLOWER.REST_POSE 'CLOSED' /
      // POSE_CLOSED_DEG, falling back to STOW / POSE_STOW_DEG while absent); a tap opens to THERMAL.FLOWER.OPEN_POSE
      // (OPEN_DEG, 146°; the ruling is cited at _flowerCommandedOpen). `getFlowerStatus().openFrac` is 0 at rest,
      // 1 from the 90° mark up: >= 0.5 reads OPEN (the one rule for every radiator readout).
      flower: {
        get: () => {
          if (!player || typeof player.getFlowerPairCount !== 'function') return null;
          if (player.getFlowerPairCount() === 0) return 'NOT FITTED';
          const FL = Constants.THERMAL && Constants.THERMAL.FLOWER;
          if (!FL || typeof player.getFlowerStatus !== 'function') return null;
          // Owner amendment 2026-09-09: a flower left FOLDED by the SAFETY OVERRIDE sweep (launch lock armed,
          // commanded / live θ at the fold, 0°) reads 'FOLDED' on the REFIT chip too, unpressed; otherwise the
          // bar's readout. (The rest is 0° too, so the lock, not the angle, tells a fold from the rest.)
          const cmd = player._flowerTargetTheta ?? player._flowerThetaRad;
          if (player.flowerLaunchLocked === true && cmd <= (FL.POSE_LAUNCH_DEG * Math.PI) / 180 + 1e-9) return 'FOLDED';
          return _flowerReadout();
        },
        toggle: () => {
          if (!player || player.getFlowerPairCount() === 0) return;
          const FL = Constants.THERMAL.FLOWER;
          // Reverse the COMMANDED pose (a mid-swing tap reverses the swing).
          const deploying = !_flowerCommandedOpen(player._flowerTargetTheta ?? player._flowerThetaRad, FL);
          if (player.setFlowerPose(deploying ? FL.OPEN_POSE : (FL.REST_POSE || 'STOW')) === null) return;
          audioSystem?.playClick?.();
          eventBus.emit(Events.THERMAL_FLOWER_INPUT, { deploying });
          eventBus.emit(Events.COMMS_MESSAGE, {
            sender: 'THERMAL',
            text: deploying ? 'Radiator opening.' : 'Radiator folding.',
            priority: 'info',
            _reactive: true,
          });
        },
      },
      // The F1 bar's RADIATOR button (DECISIONS §15 row 9): the O key's plain toggle (KeyO's else-branch in
      // InputManager), never the override sweep. State is the LIVE `getFlowerStatus().openFrac` (>= 0.5 OPEN, else
      // CLOSED), MOVING while a slew is pending. The pane drops taps inside VENT_DOUBLE_TAP_MS
      // (deps.tapDebounceMs), so a touch double-tap never VENTs.
      flowerDeploy: {
        get: () => {
          if (!player || typeof player.getFlowerStatus !== 'function') return null;
          return _flowerReadout();
        },
        toggle: () => {
          if (!player || typeof player.toggleFlowerDeploy !== 'function'
            || typeof player.getFlowerPairCount !== 'function' || player.getFlowerPairCount() === 0) return;
          // A tap inside VENT_DOUBLE_TAP_MS of the last O press / tap would read as the push-through (vent / fold);
          // the bar never sends that gesture.
          const lastTap = player._lastFlowerTap;
          if (lastTap !== undefined && performance.now() - lastTap < Constants.THERMAL.FLOWER.VENT_DOUBLE_TAP_MS) return;
          const deploying = player.toggleFlowerDeploy();
          if (deploying === null) return;   // radiators held for the catch hand-off: the ship already said so
          audioSystem?.playClick?.();
          eventBus.emit(Events.THERMAL_FLOWER_INPUT, { deploying });
          eventBus.emit(Events.COMMS_MESSAGE, {
            sender: 'THERMAL',
            text: deploying ? 'Radiator opening.' : 'Radiator folding.',
            priority: 'info',
            _reactive: true,
          });
        },
        // Hold on the RADIATORS button (touch has no double press): 180° from any angle, through the same
        // PlayerSatellite method the O key's double press uses. The ship's own warning line says the rest.
        vent: () => {
          if (!player || typeof player.pushFlowerToVent !== 'function'
            || typeof player.getFlowerPairCount !== 'function' || player.getFlowerPairCount() === 0) return;
          if (player.pushFlowerToVent() === null) return;   // radiators held for the catch hand-off: the ship already said so
          audioSystem?.playClick?.();
          eventBus.emit(Events.THERMAL_FLOWER_INPUT, { deploying: true });
        },
      },
      // SAFETY OVERRIDE radiator sweep (owner 2026-09-09: "when player presses override button, and press "O" or
      // clicks radiator button, they need to see how radiator struts move, full range of motion"). The OverridePane's
      // RADIATOR chip reads THIS actuator (not `flower`): FOLDED (LAUNCH θ 0, packs along the barrel, wings folded) ↔
      // DEPLOYED (STOW 146) over the whole travel, 'SLEWING' while moving. The toggle is
      // PlayerSatellite.toggleFlowerOverride, the ONE production path that arms the launch lock, reachable ONLY while
      // the pane is engaged (isExpanded): a collapsed pane makes this a no-op, so REFIT / plain O / autopilot never
      // fold the flower. The O key takes the same path through isOverrideEngaged (InputManager deps). FEEP thrust
      // stays inhibited the whole time the lock is armed or θ < 90°; the HUD thermal line says so.
      // DECISIONS §10: the wings DODGE clear themselves (the tilt law clamps through
      // PlayerSatellite._rosaDodgeLimitRad while a fold is in flight); nothing here to sequence, and since
      // DECISIONS §11 nothing gates the fold at all: it runs to 0° whatever the struts are doing.
      flowerSweep: {
        get: () => {
          if (!player || typeof player.getFlowerPairCount !== 'function') return null;
          if (player.getFlowerPairCount() === 0) return 'NOT FITTED';
          const FL = Constants.THERMAL && Constants.THERMAL.FLOWER;
          if (!FL) return null;
          if (player._flowerTargetTheta !== undefined) return 'SLEWING';
          const mid = degToRad((FL.POSE_LAUNCH_DEG + FL.POSE_STOW_DEG) / 2);
          return (player._flowerThetaRad <= mid) ? 'FOLDED' : 'DEPLOYED';
        },
        toggle: () => {
          if (!_isOverrideEngaged()) return;
          if (!player || typeof player.toggleFlowerOverride !== 'function' || player.getFlowerPairCount() === 0) return;
          const deploying = player.toggleFlowerOverride();
          if (deploying === null) return;
          audioSystem?.playClick?.();
          eventBus.emit(Events.THERMAL_FLOWER_INPUT, { deploying, override: true });
          // The KeyO OVERRIDE comms lines, verbatim (InputManager's handler is the source).
          eventBus.emit(Events.COMMS_MESSAGE, {
            sender: 'THERMAL',
            text: deploying
              ? 'OVERRIDE — aft radiator deploying: struts swing out to 146°, wings open between 60° and 90°.'
              : 'OVERRIDE — aft radiator folding: struts swing fore to the closed rest (0°), wings fold between 90° and 60°. Engines keep working.',
            priority: 'info',
            _reactive: true,
          });
        },
      },
    };
    refitPane = new RefitPane({
      providers: hullcamProviders,
      getCredits: () => scoringSystem.credits,
      // "N catches away" (08-workbench §2): average credits per catch from the running totals; null before the
      // first catch → the pane shows cost only.
      getAvgCreditsPerCatch: () => (gameState.debrisCleared > 0
        ? scoringSystem.captureCreditsEarned / gameState.debrisCleared
        : null),
      getUpgradeLevel: (id) => shopScreen.purchasedUpgrades.get(id) || 0,
      // One-click LIVE buy through the shop's guarded flow (maxLevel / prereqs / wallet): ShopScreen.purchaseUpgrade.
      purchase: (id) => shopScreen.purchaseUpgrade(id),
      // Buying happens only at the resupply stop after a mission: mid-mission the chips read "buy at the resupply
      // stop" and the tab's gold count promises nothing.
      getAtStop: () => gameFlowManager.atResupplyStop(),
      capsuleCity: () => gameFlowManager.capsuleOffered(),   // route-1107-d2: the capsule row's gate (an open capsule part posting)
      // Alternative hover → the hull hardware pulses cyan (MotherCallouts ghost outlines).
      onGhost: (ids) => motherCallouts.setGhostOutline(ids),
      // Live alternative rows: the fittingCatalog `current` adapters read these deps. A GETTER returning a fresh
      // object, so every read resolves the LIVE module bindings (kesslerSystem/captureNetSystem are imported
      // singletons; the rest are init()-order lets, some constructed after this pane). hasUpgrade mirrors
      // getUpgradeLevel's truth (ShopScreen.purchasedUpgrades). The catalog's safeAdapter turns any missing/throwing
      // read into undefined → the static base.
      adapterDeps: () => ({
        player, resourceSystem, kesslerSystem, sensorSystem, cargoSystem,
        armManager, captureNetSystem,
        hasUpgrade: (id) => (shopScreen.purchasedUpgrades.get(id) || 0) > 0,
      }),
      // Card title / spec term → the SPECS dossier on that entry while the workbench exists (08-workbench §3; the
      // full-screen viewer stays one click away via MAXIMIZE). The shell's openEntry keeps the anchor, opens the pane
      // if closed and never runs the entry-less open. Without the shell the emit below is the flag-off path (no pane
      // is ever built there).
      onOpenEntry: (codexId) => {
        if (!codexId) return;
        if (workbenchPane) { workbenchPane.openEntry(codexId); return; }
        eventBus.emit(Events.CODEX_OPEN_ENTRY, { id: codexId });
      },
      // No `onOpenChange` / `footerBottomPx` here: both live on the WorkbenchPane shell constructed below.
      // The first-visit RECOMMENDED chip: the shop's own pure starter pick (un-owned + affordable, fades once any
      // starter is owned), read once on open({ firstVisit }).
      getRecommended: () => recommendedStarter(UPGRADES, shopScreen.purchasedUpgrades, scoringSystem.credits),
      // The boot's glass answer: actuator chips wear the 44 pt box, and so do BUY buttons, alternative rows and the
      // subsystem chips.
      glass: _glassBoot,
      // REFIT cards gain actuator toggles through the SAME PlayerSatellite / ArmManager surface the hotkeys drive
      // (InputManager Comma / Period / KeyO) and the same input events. The get()s read the COMMANDED target each
      // toggle writes (the pane refreshes on interaction edges, so a progress read would leave the chip stale until
      // the next tap); PlayerSatellite has no public readers for the three targets (MotherCallouts.js
      // `_rosaFurlProgress` precedent). A chip that SHOWS the commanded state must REVERSE it on a tap: the hotkeys'
      // toggle*() decide from the live animated pose, so a second tap before the slew's mid-point re-asserted the same
      // target (a dead window of half a slew: ~1.25 s arrays, ~1.9 s flower). The chips therefore go through the
      // public SETTERS (setRosaFurl / setRosaFeather / setFlowerPose) and flip what the label shows; the keys keep
      // their law.
      actuators: ladderActuators,
    });
    // The TECH LIBRARY pane engine (08-workbench §10's LibraryPane, the adapter over the shipped viewer), hosted in
    // the workbench pane's HEAD + TAIL containers. Reads the SAME codexSystem the viewer reads; every routed action
    // rides an EXISTING path:
    //   onMaximize    → the CODEX_OPEN_ENTRY deep link (the full-screen viewer);
    //   requestUnlock → CODEX_UNLOCK_REQUEST (the ONE unlock path: CodexSystem's queue → ticker ack chip → chime +
    //                   CODEX_UNLOCKED on its own schedule);
    //   onViewed      → CODEX_VIEWED (CodexSystem.markSeen stays the one seen-writer).
    // owner 2026-09-07: "still 3 SPECS toasts along the bottom at start — that is clutter; suppress all SPECS popups
    // for now". The "+ SPECS: <title>" unlock chips are silenced while the ladder is on; the unlocks still land
    // (queue, chime, CODEX_UNLOCKED) and the SPECS badge counts them. Inside the gate: ?ladder=0 keeps the chips.
    if (codexSystem && codexSystem.setAckChips) codexSystem.setAckChips(false);
    libraryPane = new LibraryPane({
      codex: codexSystem,
      // MAXIMIZE carries the clicked part's name as `via`, so the viewer can say where you came from (L8).
      onMaximize: (id, ctx) => {
        if (!id) return;
        const via = (ctx && typeof ctx.via === 'string' && ctx.via) ? ctx.via : undefined;
        eventBus.emit(Events.CODEX_OPEN_ENTRY, via ? { id, via } : { id });
      },
      // `opts.immediate` (a part clicked on your own ship) unlocks the entry this tick, not through the queue (3.2).
      requestUnlock: (id, opts) => {
        if (!id) return;
        eventBus.emit(Events.CODEX_UNLOCK_REQUEST, (opts && opts.immediate === true) ? { id, immediate: true } : { id });
      },
      onViewed: (id) => {
        if (id) eventBus.emit(Events.CODEX_VIEWED, { id });
      },
      // What the player is looking at, for an ENTRY-LESS open (tab click / toggle / the swipe): the pane lands on it
      // instead of the prompt. PER FLOOR, through the ONE resolver (SpecsSubject.resolveSubject, pure, pinned
      // tables): floor 1 the focused hull part (MotherCallouts.getFocusedPart, live in the COMPONENT band, null
      // elsewhere), else the REFIT card's manifest deep link (RefitPane.focusedCodexId); floors 2–3 the SELECTED
      // TARGET's entry (catalog name → catalog_* entry, untracked → dark debris, else the mass band → the tool that
      // catches it); floor 4 the focused cluster → the transfer physics, else the window concept; floor 5 the chart
      // lens. A GETTER: read on the open edge only, never per frame. The floor comes from the controller
      // (constructed below, read live).
      subject: () => _specsSubject(),
      // "The photo you just took" (08-workbench §2; owner decision): the pane crops the LIVE render canvas around the
      // subject. The subject point is the ship's projection (the callout anchor itself is not exposed) in
      // drawing-buffer px (canvas.width/height, not CSS px: drawImage source space). The pane defers the read ONE
      // animation frame (a synchronous read in the click task is blank on the shipped renderer: preserveDrawingBuffer
      // is false; the next rAF runs after this loop's render, before present: the BlackFrameProbe legality) and falls
      // back to the emoji header on any failure. A GETTER, read per photo on the open / entry edge only.
      // owner 2026-09-08: the pane passes the edge's anchor and a hint. `hint === 'live'` (the pane's retry after a
      // blank framed read) or a portrait miss → the live crop. Otherwise the FRAMED PART PORTRAIT: the part id is the
      // click anchor's `partId`, or, for an entry-less open (tab / toggle), the focused hull part
      // (MotherCallouts.getFocusedPart, COMPONENT band only); _portraitFor renders it once (callouts + outlines
      // hidden, the inspect hull outline hidden) onto the reused portrait canvas → { canvas, framed: true } and the
      // pane crops nothing (the whole canvas is the photo). Any miss (no callouts, a card-only part, a null render)
      // → the live crop.
      photoSource: (anchor, hint) => {
        if (hint !== 'live') {
          let id = (anchor && typeof anchor.partId === 'string') ? anchor.partId : null;
          if (!id && motherCallouts && typeof motherCallouts.getFocusedPart === 'function') {
            const focused = motherCallouts.getFocusedPart();
            if (focused && typeof focused.id === 'string') id = focused.id;
          }
          if (id) {
            let framed = null;
            try { framed = _portraitFor(id); } catch (_e) { framed = null; }
            if (framed) return framed;
          }
        }
        _photoTmp.copy(player.getPosition()).project(camera);
        return {
          canvas,
          x: (_photoTmp.x * 0.5 + 0.5) * canvas.width,
          y: (-_photoTmp.y * 0.5 + 0.5) * canvas.height,
        };
      },
      // No `onOpenChange` / `footerBottomPx`: the WorkbenchPane shell below owns both.
    });
    // The ONE workbench pane: the shell that hosts the two engines above (library → HEAD + TAIL, refit → the floor-1
    // slot between them) and owns the root (#ladder-workbench, LEFT, width clamp(380px, 28vw, 440px), body
    // shrink-wrapped to content), the footer-band SPECS tab (LEFT slot: bottom = the band's bottom − the root's 96
    // = 36 px, the ONE band table; the count is the F1 GOLD affordable-refit count when > 0, else the unread count),
    // the slide, the idle fade, the edge-chrome tab phase (written per frame below), the reduced-motion + RTL laws,
    // the DEPOT_INVITATION glow, ONE open state and ONE onOpenChange edge → _syncWorkbenchPanes (calm cap, camera
    // inset, callout insets, pane memory, the break end). Everything the hub says to the workbench goes through this
    // object; the engines are touched only at their construction above. `glass`: the boot's answer (44 pt targets).
    // Inside the gate: a ?ladder=0 boot builds no shell.
    workbenchPane = new WorkbenchPane({
      library: libraryPane,
      refit: refitPane,
      glass: _glassBoot,
      footerBottomPx: _FOOTER ? _FOOTER.bottom : undefined,
      onOpenChange: () => _syncWorkbenchPanes(),
      // The floor-1 drawer's MAIN MENU button (second tap) -> the live pause-menu handler
      onMainMenu: () => eventBus.emit(Events.PAUSE_MENU),
      // REPORT A PROBLEM above it (Telemetry 6, D-R5): pause first (the report always sits over a paused game with the pause card)
      onReport: () => {
        if (!(gameFlowManager && gameFlowManager.paused) && inputManager) inputManager.togglePause();
        focusPauseCard.onKeyPause();
        if (_reportProblem) _reportProblem.open();
      },
      // Only while the state machine allows MENU (INTERACTION does not: the flow manager would abort the trip and the berth, then refuse)
      canLeave: () => gameState.canTransitionTo(GameStates.MENU),
    });
    // Tab truth on change, never per frame: a landed unlock repaints the unread count (and fires the shell's ONE
    // pulse); a read entry drops it. Registered inside the gate: a ?ladder=0 boot adds no listeners.
    eventBus.on(Events.CODEX_UNLOCKED, () => { if (workbenchPane) workbenchPane.refresh(); });
    eventBus.on(Events.CODEX_VIEWED, () => { if (workbenchPane) workbenchPane.refresh(); });
    // The tab's gold "can buy" count is cached from the last refresh: repaint it the moment the resupply stop opens
    // or closes, so it never stays gold after the stop ends.
    if (shopScreen && typeof shopScreen.onResupplyStopChange === 'function') {
      shopScreen.onResupplyStopChange(() => { if (workbenchPane) workbenchPane.refresh(); });
    }
    // "The unlock chip's tap opens SPECS on the new entry": the ticker's "+ Library" ack row (CodexSystem posts it
    // with `codexId`) is tappable ONLY while this sink is wired, and it lands on the workbench pane through the
    // shell's ONE openEntry path (the pane opens if closed: a tap on a doorway is the player's verb). Inside the
    // gate: a ?ladder=0 boot wires no sink.
    if (hud && hud.hintTicker && hud.hintTicker.setChipTap) {
      hud.hintTicker.setChipTap(({ id }) => { if (id && workbenchPane) workbenchPane.openEntry(id); });
    }
    // A TARGET SELECTION is a subject change on the flying floors: (1) the Subnautica rule generalises from hull
    // parts to targets: a selected target whose entry is LOCKED requests its unlock through the workbench's ONE
    // scanPart path (CodexSystem's queue: ack chip now, chime + CODEX_UNLOCKED on its own schedule; startUnlocked
    // entries are safe no-ops); (2) an OPEN pane follows the selection. TARGET_SELECTED is the ONE downstream of
    // every selection path (HUD row click, Tab/T, canvas tap, autopilot's re-acquire), so one listener covers
    // them all. Floors 2–3 only: the target is the subject there; elsewhere the floor's own subject stands.
    eventBus.on(Events.TARGET_SELECTED, () => {
      if (!workbenchPane || !ladderController) return;
      const floor = ladderController.currentFloor();
      if (floor !== 2 && floor !== 3) return;
      const id = _specsSubject();
      if (id) workbenchPane.scanPart({ codexId: id });
      _specsFollow();
    });
    // The CAPTURE-phase key router (LadderController.routeKeyDown): arrows under the turntable (the keydown-path
    // autopilot disengage in InputManager runs before any per-frame shim could blank the key; here the press writes
    // the public key bit and never reaches InputManager's bubble-phase handler), Tab on floors 3/4 (the
    // insertion-candidate / cluster cycles). Capture on window runs BEFORE InputManager's own window listener
    // (bubble); stopImmediatePropagation drops the event for it. Inside the gate: a ?ladder=0 boot installs nothing,
    // and the router is inert while disengaged.
    window.addEventListener('keydown', (e) => {
      if (ladderController && ladderController.routeKeyDown(e)) e.stopImmediatePropagation();
    }, true);
    // The depot INVITATION (08-workbench §5): from chapter 4 on GameFlowManager (the ONE depot decision per catch)
    // emits DEPOT_INVITATION instead of forcing the stop. The glow points at the WORKBENCH: the rail's notch-1 gold
    // (WHERE: come down) AND the workbench tab's gold edge (WHAT: the drawer holds the shop), both until
    // { open: false } (entered / lapsed / reset). ONE listener, two write-on-change setters; the rail stays
    // EventBus-free and the controller is not involved (no chapter knowledge in the hub). Inside the gate: a
    // ?ladder=0 boot adds no listener and never emits it.
    eventBus.on(Events.DEPOT_INVITATION, (d) => {
      if (railIndicator) railIndicator.setDepotInvitation(!!(d && d.open));
      if (workbenchPane && workbenchPane.setInvitation) workbenchPane.setInvitation(!!(d && d.open));
    });
    // The WORKBENCH BREAK. GameFlowManager's ONE ladder-on depot entry (the chapter 1–3 dwell, the B key, the glass
    // STORE chip: every transitionToState(SHOP) from gameplay is redirected there) emits WORKBENCH_STOP; the hub
    // answers with the CEREMONY RIDE (LadderController.rideToWorkbench: floor 1 at the crossing duration, the same
    // _apply path as every ride; the workbench learns floor 1 on arrival, so its REFIT block shows) and opens the
    // workbench pane (the shop is its REFIT block) with the first-visit RECOMMENDED chip when GameFlowManager says
    // so (the shell's open({ firstVisit }) focuses the RECOMMENDED card FIRST, then adopts the subject). The world
    // is held under the drawer. The break ends on the drawer edge above (_endWorkbenchBreak → WORKBENCH_RESUME).
    // If the ride/open could not take (the ladder not engaged: no screen to hold), the break ends at once so
    // nothing stays pending. Inside the gate: never emitted with the ladder off.
    eventBus.on(Events.WORKBENCH_STOP, (d) => {
      if (ladderController && ladderController.rideToWorkbench) ladderController.rideToWorkbench();
      if (workbenchPane) workbenchPane.open({ firstVisit: !!(d && d.firstDepotVisit) });
      // No cargo force-show here: it overrode DEFAULT_ROOMS[1]'s cargo:'gone' and the persisted flip meant the pane
      // never left. Selling stays reachable through the REFIT block and the `+` walk.
      _workbenchBreak = true;
      if (!_workbenchPaneOpen) _endWorkbenchBreak('refused');
    });
    // Leaving gameplay ends the break without a RESUME (GameFlowManager's own exit rule released its flag; the
    // ladder disengages and closes the drawer).
    eventBus.on(Events.GAME_STATE_CHANGE, () => {
      if (_workbenchBreak && !gameState.isGameplay()) _workbenchBreak = false;
    });
    // D5 persistence of view prefs + floor (08-workbench §11), two stores by ownership (owner decisions 1a / 1b,
    // 2026-09-04):
    //   PLAYER store `sc_ladder_view_v1` (LadderViewStore, the SettingsManager pattern: own key, load in ctor, save
    //   on change, private-mode-safe): FloorMask's per-floor rooms + the F3 pane open-state. Survives New Game: a
    //   rearranged room belongs to the player, not the run. The controller imports the rooms at construction,
    //   exports them on every floor change, records the panes on the ONE edge above, re-opens them at engage on F3.
    //   RUN save `save.ladder = { floor, z01 }`: gathered here on PERSISTENCE_GATHER (LadderController.viewState:
    //   the hull, never the doorway mid-ride), restored on PERSISTENCE_LOADED into the core BEFORE the first engage
    //   (MENU_CONTINUE emits it before ORBITAL_VIEW), so a continue re-engages where the player left; a NEW game has
    //   no save → the intro ride. GAME_RESET clears the run's floor memory (the core back to the initial view) and
    //   arms the new game's first engage to forget the player's reveals of default-hidden panes (a `+` past a
    //   floor's room); every other room entry stays, and a continue (PERSISTENCE_LOADED) keeps the room exactly.
    // All inside the gate: a ?ladder=0 boot constructs no store, registers no listener, never writes the key, and
    // its save never carries `ladder` (PersistenceManager omits the key when absent).
    ladderViewStore = new LadderViewStore();
    // The MAP store: player-owned like the view store (its own key, load in ctor, save on change, private-mode-safe);
    // its first-run bit is the ONE signal for the GestureSplash (every New Game from the menu flies; see GAME_RESET below).
    touchMapStore = new TouchMapStore();
    eventBus.on(Events.PERSISTENCE_GATHER, (saveData) => {
      if (!saveData || !ladderController) return;
      const view = ladderController.viewState();
      if (view) saveData.ladder = view;
    });
    eventBus.on(Events.PERSISTENCE_LOADED, () => {
      if (!ladderController) return;
      // A CONTINUE is not a new game: an intro ride armed by the GAME_RESET that resetGame() emitted a moment ago is
      // dropped here, and the saved view is restored. The `_introFlown` latch stays CLOSED: a GAMEOVER retry after
      // a continue must not dive onto an APPROACH frame either; the MENU listener below is the ONE re-open.
      ladderController.disarmIntroRide();
      const save = persistenceManager.peek();
      ladderController.restoreView(save ? save.ladder : null);
    });
    eventBus.on(Events.GAME_RESET, () => {
      if (!ladderController) return;
      ladderController.resetView();
      // owner 2026-09-09: "the menu→game fly-by is gone — fly-by every time". EVERY New Game entered from the menu
      // flies the intro FLYBY at the first engage: the silent DIVE from the top floor to the HULL (the shot), one
      // breath, then the silent pull-back to the FLYING floor where the game starts; the workbench (callouts,
      // REFIT, specs) waits for the first WORKBENCH_STOP. Player input mid-flyby cancels the rest of it. Reduced
      // motion places the core on the landing floor instead (no ride). The ?shot harness (unless &intro=1) keeps
      // the shipped floor (_introRideAllowed). The `_introFlown` latch: a GAMEOVER retry's GAME_RESET in the same
      // session (no MENU visit) never replays the descent onto an APPROACH frame; the latch re-opens only on the
      // GAME_STATE_CHANGE → MENU below. A CONTINUE disarms this on PERSISTENCE_LOADED (above). The first-run bit
      // (_introFirstRun) gates only the GestureSplash.
      if (_introRideAllowed() && !_introFlown) {
        // Opening dance: while it runs, the flyby is the dance's: the dive lands CLOSE on the hull (z01 0.23 ≈ 2.575 m)
        // as the petals crack, the dwell's dolly drifts out to z01 0.82 ≈ 4.923 m through the wings' roll-out (2.0 s,
        // ending before the 8.70 s hand-over), and OPENING_DANCE_HANDOVER (the listener right below) ends the dwell the
        // moment the wings are out; dwellMs is only the CEILING (hand-over + 2 s) for a dropped event, never the
        // duration. Flag OFF (Constants.FEATURE_FLAGS.OPENING_DANCE): no dance runs and no hand-over ever fires, so arm
        // the plain flyby (dive → the 800 ms breath → pull), never the ceiling, or the camera would squat at the hull
        // for the full ceiling with nothing to wait for.
        const _danceCamera = !!(Constants.FEATURE_FLAGS.OPENING_DANCE);
        // The opening dive (the default; `?dive=0` on a dev host turns it off; lane sky-dive-1118, on by default in sky-diveon-1119):
        // a 5.5 s dive through the real dots instead
        // of the 2.4 s one, no dolly, the dots fading near the ship (_openingDiveOn, ui/OpeningDive.js). `?dive=0`: the old ride.
        const _dive = typeof _openingDiveOn === 'function' && _openingDiveOn(_danceCamera);
        ladderController.armIntroRide({
          rideMs: _dive ? INTRO_DIVE_MS : INTRO_RIDE_MS,
          entryZ01: _danceCamera ? INTRO_DANCE_LANDING_Z01 : undefined,
          dwellMs: _danceCamera ? INTRO_DANCE_DWELL_CEILING_MS : undefined,
          dolly: (_danceCamera && !_dive) ? { toZ01: INTRO_DANCE_DRIFT_Z01, rideMs: INTRO_DANCE_DOLLY_MS } : undefined,
          handoverZ01: _danceCamera ? INTRO_DANCE_HANDOVER_Z01 : undefined,
          pullbackMs: _danceCamera ? INTRO_DANCE_PULLBACK_MS : undefined,
          dive: _dive,
          reducedMotion: _prefersReducedMotion(),
        });
        _introFlown = true;
      }
    });
    // The opening dive's dots (on by default, `?dive=0` off): start fetching data/sky.json at the NEW-GAME click (MENU_DEPARTURE_START,
    // about 2.7 s before the cut where the dive begins) and again at MENU_START; never awaited (the dots fade in on arrival).
    eventBus.on(Events.MENU_DEPARTURE_START, ({ event } = {}) => {
      if (event === Events.MENU_START && realSkyLayer && !_prefersReducedMotion() && _introRideAllowed() && diveOn()) realSkyLayer.preload();
    });
    eventBus.on(Events.MENU_START, () => {
      if (realSkyLayer && !_prefersReducedMotion() && _introRideAllowed() && diveOn()) realSkyLayer.preload();
    });
    // The menu -> dive dissolve (on by default, `?dive=0` off; lane sky-divecut-1119): the picture fades to black over the last 0.45 s of
    // the departure, is black at the cut (MENU_START, a skip's early one included), and the dive fades up from black at its first
    // frame (OpeningDive.update). Measured: the cut is one frame in which Earth jumps 2,606 px and 97 % smaller. `?dive=0`: nothing runs.
    eventBus.on(Events.MENU_DEPARTURE_START, ({ event, durationMs } = {}) => {
      if (event === Events.MENU_START && _diveVeilWanted()) diveVeil.begin(durationMs);
    });
    eventBus.on(Events.MENU_START, () => { diveVeil.cut(); });
    eventBus.on(Events.MENU_CONTINUE, () => { diveVeil.clear(); });
    eventBus.on(Events.GAME_STATE_CHANGE, ({ to } = {}) => { if (to === 'MENU') diveVeil.clear(); });
    // The dance's HANDOVER is the ONE signal that ends the intro dwell (normal completion AND the skip arrive here), so
    // the camera never waits on its ceiling when the dance has handed over, and never jumps ahead of it (the ceiling
    // is the fallback; the event is the truth). Inside the gate a ?ladder=0 boot registers nothing.
    eventBus.on(Events.OPENING_DANCE_HANDOVER, () => {
      if (ladderController) ladderController.endIntroDwellEarly();
    });
    // The ONE re-open of the `_introFlown` latch (owner 2026-09-09: "fly-by every time"): back on the MENU (a game
    // over's MENU button, a pause quit; the boot menu needs none, the latch starts open), the next New Game flies again.
    // Payload `{ from, to }` (GameFlowManager.transitionToState). MENU only: BRIEFING (a retry's route), SHOP, PAUSED
    // and the end screens are not a menu departure. Inside the gate: a ?ladder=0 boot registers nothing.
    eventBus.on(Events.GAME_STATE_CHANGE, ({ to } = {}) => {
      if (to === GameStates.MENU) _introFlown = false;
    });
    // D5 room-memory write gap: a pane shown/hidden by its key (0/9/8, the density -/+ or the iPad slider) and then a
    // reload with NO floor change in between was never persisted, since FloorMask captures only inside setFloor().
    // The four player edges emit ONE ladder-agnostic signal AFTER the bit flips (Events.HUD_PANE_VISIBILITY); this ONE
    // listener (inside the gate, so a ?ladder=0 boot registers nothing) captures the applied floor's room and exports
    // it to the player store (write-on-change inside the store; an event-rate edge, never per frame).
    // ladderController is constructed below: read live, guarded.
    // The DETAIL slider: getter deps only (it imports no bus and never sees the HUD): the rung count and the live
    // visible count (the ONE pane-visibility bit), the level sink (PaneDensity.setLevel walks real down()/up() steps,
    // quiet: the slider IS the readout; each step's `_onFlip` emits the HUD_PANE_VISIBILITY edge the listener below
    // captures, as for the `-`/`+` keys; a level of 0 bows the rails out, pure scenery, and any higher level brings
    // them back), the interact sink (its own touch wakes it), and the footer's bottom from the ONE band table.
    detailSlider = new DetailSlider({
      // Positions = the steps that can show right now (visible, or hidden by the ladder): before the
      // first scan the target marks and both target panes wait, so the slider has fewer positions.
      total: () => {
        const pd = hud && hud.paneDensity;
        if (!pd) return 0;
        return typeof pd.availableCount === 'function' ? pd.availableCount() : pd.total;
      },
      level: () => ((hud && hud.paneDensity && typeof hud.paneDensity.visibleCount === 'function') ? hud.paneDensity.visibleCount() : 0),
      onLevel: (n) => {
        const pd = hud && hud.paneDensity;
        if (!pd || typeof pd.setLevel !== 'function') return;
        pd.setLevel(n, { quiet: true });
        if (ladderController) ladderController.setRailsShy(pd.visibleCount() === 0);
      },
      onInteract: () => { if (edgeChrome) edgeChrome.wake('slider'); },
      footerBottomPx: _FOOTER ? _FOOTER.bottom : undefined,
      glass: _glassBoot,
      reducedMotion: _prefersReducedMotion(),
    });
    eventBus.on(Events.HUD_PANE_VISIBILITY, () => {
      // CLEAN VIEW is a MODE, not a room edit (owner 2026-09-06): while the density holds a `-` stash, no flip is
      // remembered: the room memory keeps the pre-clear room, so a reload (or the next floor) brings the HUD back;
      // `+` restores from the stash. Every other flip captures.
      const pd = hud && hud.paneDensity;
      const cleanView = !!(pd && typeof pd.hasStash === 'function' && pd.hasStash());
      if (ladderController && !cleanView) ladderController.noteRoomChange();
      // The SPECS tab + build stamp follow hudClear() (density flips only: FloorMask applies never emit this event,
      // so F1 keeps SPECS pinned). Rails still sleep only at level 0 via setRailsShy in onLevel / HUD_DENSITY_DOWN/UP.
      if (ladderController && typeof ladderController.setHudClear === 'function' && pd && typeof pd.hudClear === 'function') ladderController.setHudClear(pd.hudClear());
      // Any pane flip (the `-`/`+` keys, 0/9/8, the slider's own detents) is a slider WAKE source, and the thumb
      // follows now (forced: the per-frame refresh is throttled to 4 Hz).
      if (edgeChrome) edgeChrome.wake('slider');
      if (detailSlider) detailSlider.refresh({ force: true });
    });
    // The autopilot's locked target (owner 2026-09-07): ONE gated listener pair (graph-safe: both events have their
    // emitters in AutopilotSystem._refreshTargetLock / _releaseTargetLock). While the AP flies to a debris the
    // reticle and the TARGETS row paint it magenta (computer-managed); the cluster variant carries `targetId` and no
    // `debrisId` → null, harmless. `?ladder=0` never adds these.
    eventBus.on(Events.AUTOPILOT_TARGET_LOCK, (d) => {
      _apTargetId = (d && d.debrisId != null) ? d.debrisId : null;
    });
    eventBus.on(Events.AUTOPILOT_TARGET_UNLOCK, () => { _apTargetId = null; });
    // `-` / `+` (owner 2026-09-07, reversing the 2026-09-06 one-press CLEAN VIEW): the bare keys walk ONE rung per
    // press, PaneDensity.down()/up(); clearOnDown stays false, so the stash machinery sleeps (kept for the API;
    // hasStash() reads false and every flip captures through D5). The walk runs ALL THE WAY OUT: when a `-` press
    // finds the rungs already clear, the RAILS bow out too (pure scenery), and the first `+` brings the rails back
    // before the rungs restore. Any ride or a fresh engage also ends the shy state (LadderController).
    // Inside the gate: a ?ladder=0 boot never adds these listeners.
    // Floor 5 (both side pages) shows only its own things (Sky 20): the pane-step keys do nothing there (floors 1-4 unchanged).
    const _sidePageKeysLocked = () => !!(ladderController && ladderController.isActive() && ladderController.currentFloor() === 5);
    if (hud && hud.paneDensity) hud.paneDensity.keyLock = _sidePageKeysLocked;
    // The globe (floor 4) runs its own step stack on `-` / `+` (Sky 30, owner 2026-11-24, DECISIONS §102 rows 1 and 3): the score bar is the first `+`,
    // then the ladder; below the arrival view each `-` turns a highlight that is on off (Sky 33), then hides the object panel, the time buttons, then one ticked box at a time from the bottom of
    // the list up. The rails stay at every step. Floors 1-3 keep the one-rung walk above. The iPad has no touch control that sends these keys (its
    // slider calls PaneDensity.setLevel directly and is not hooked).
    globeSteps = new GlobeSteps({
      isGlobe: () => !!(ladderController && ladderController.isActive() && ladderController.currentFloor() === 4),
      paneDensity: () => (hud ? hud.paneDensity : null),
      mask: () => ladderFloorMask,
      panel: {
        isShown: () => realSkyCard.isShown() && !realSkyCard.panelHidden(),
        setHidden: (h) => realSkyCard.setPanelHidden(h),
      },
      clock: {
        isHidden: () => _globeClockHidden,
        setHidden: (h) => { _globeClockHidden = h === true; },
      },
      // The boxes `-` and `+` count (GlobeSteps `globeStepsKinds`, one function the tests build too): the five top boxes, You last (Sky 48, rule 10).
      kinds: globeStepsKinds({ card: realSkyCard }),
      // Every lit box goes off first (the panel that holds the key is the next step); `+` lights the same boxes again in the same colours.
      highlight: { isOn: () => realSkyCard.hlIsOn(), off: () => realSkyCard.hlTurnOff(), restore: (snap) => realSkyCard.hlRestore(snap) },
    });
    if (hud && hud.paneDensity) hud.paneDensity.stepHook = globeSteps;
    eventBus.on(Events.HUD_DENSITY_DOWN, () => {
      const pd = hud && hud.paneDensity;
      if (!ladderController || !pd || typeof pd.visibleCount !== 'function') return;
      if (typeof pd.keyLock === 'function' && pd.keyLock()) return;   // a side page: the key does nothing (the rails stay too)
      if (globeSteps && globeSteps.active()) return;                 // the globe's steps keep the rails at every step
      if (pd.visibleCount() === 0) ladderController.setRailsShy(true);
    });
    eventBus.on(Events.HUD_DENSITY_UP, () => {
      if (ladderController) ladderController.setRailsShy(false);
    });
    // The CARGO pane: the cargo manifest with SELL / SELL ALL / -> ELEVATOR through ShopScreen's PUBLIC wrappers (the
    // one sale pipeline), a pane-density RUNG like TARGET / DAUGHTERS. A DIRECT child of #hud-overlay, not a column:
    // HUD.js dims both columns to 0.35 + pointer-events:none under the hull callouts, and the shop floor IS the callout
    // floor. Its rung is insertBefore('debris') below, before ladderFloorMask is constructed and long before the first
    // setFloor (FloorMask._resolve caches the rung map ONCE at that first apply; the DETAIL slider reads the same live
    // array). Fed per frame by setDodge in the gameLoop. Inside the gate: a ?ladder=0 boot builds no pane and pushes no
    // rung (the HUD.js base 10 rungs are the `?ladder=0` order).
    cargoPane = new CargoPane({
      cargo: cargoSystem,
      shop: shopScreen,
      glass: _glassBoot,
    });
    // ORBIT, COPILOT, NEXT: three more RUNG panes of the CARGO shape, constructed HERE (before ladderFloorMask, before
    // the first setFloor: FloorMask._resolve caches the rung map once) with GETTER deps (timeAuthority is constructed
    // after this block; every other source is read live, guarded). Rooms: FloorMask.DEFAULT_ROOMS (ORBIT + COPILOT
    // F2/F3, COPILOT faint F4, NEXT F3/F4). Anchors and 1 Hz ticks ride the gameLoop below. Inside the gate: a
    // ?ladder=0 boot builds none of this and pushes no rung.
    orbitPane = new OrbitPane({
      glass: _glassBoot,
      player,
      inShadow: () => !!(player && player._inShadow),           // no public reader (MotherCallouts precedent)
      budget: () => (armManager && armManager.getMassBudget) ? armManager.getMassBudget() : null,
      missionTime: () => gameState.missionTime,
      sunDir: () => (sunLight ? sunLight.sunDirection : null),
      sunDirAt: (aheadS, out) => ((sunLight && sunLight.directionAt) ? sunLight.directionAt(aheadS, out) : null),
      clock: () => ({ rate: timeAuthority ? timeAuthority.rate : 1, baseScale: TimeAuthority.BASE_SCALE }),
      earthAngle: gameEarthAngleRad,   // her ground point is read against the turning Earth
    });
    // The voice: SpeechSynthesis when the platform has it, armed by the first
    // pointer / key gesture (iPad Safari speaks only inside a gesture — the
    // wake-lock precedent), silent under ?shot (the devShotGate singleton —
    // the ONE reader), silent whenever the audio policy says the game is not
    // audible (no AudioSystem, ?noAudio=1, paused / hidden / blurred / menu),
    // ducking the mix through AudioSystem's reserved TTS hook while it speaks.
    copilotVoice = new CopilotVoice({
      synth: (typeof window !== 'undefined' && window.speechSynthesis) ? window.speechSynthesis : null,
      Utterance: (typeof window !== 'undefined' && window.SpeechSynthesisUtterance) ? window.SpeechSynthesisUtterance : null,
      enabled: !devShotGate.requested && !!(Constants.LADDER && Constants.LADDER.COPILOT_VOICE),
      isMuted: () => !(audioSystem && audioSystem.available) || !_shouldAudioRun(),
      duck: (on) => { if (audioSystem && typeof audioSystem.duckForVoice === 'function') audioSystem.duckForVoice(on); },
    });
    copilotVoice.attach(window);
    fmaStrip = new FmaStrip({
      fma: () => ((autopilotSystem && autopilotSystem.fmaState) ? autopilotSystem.fmaState() : null),
      onPhaseChange: (prev, next, state) => { if (copilotVoice) copilotVoice.phase(prev, next, state); },
      // Floors 2 and 4 show the strip while the autopilot flies, in plain words at the simple level.
      floor: () => (ladderFloorMask && ladderFloorMask.getAppliedFloor ? ladderFloorMask.getAppliedFloor() : null),
      simple: () => !!(hud && hud.isSimpleTargets && hud.isSimpleTargets()),
      // The boundary waits for her pick of the next field ("Where next? Pick on the LEO map").
      choosing: () => !!(gameFlowManager && gameFlowManager.isWhereNextPending && gameFlowManager.isWhereNextPending()),
    });
    // The strip holds no listener (test-FmaStrip pins that): the hub tells it at once, not at the next 1 s poll.
    eventBus.on(Events.AUTOPILOT_ENGAGE, () => { if (fmaStrip) fmaStrip.setFlying(true); });
    eventBus.on(Events.AUTOPILOT_DISENGAGE, () => { if (fmaStrip) fmaStrip.setFlying(false); });
    nextPane = new NextPane({
      glass: _glassBoot,
      // NEXT is the right arm's LAST column child (Targets → Debris → Next), position:relative inside
      // #hud-right-column; the per-frame setDodge is a no-op now (the column glides as one).
      parent: hud.rightColumnEl,
      simple: () => !!(hud && hud.isSimpleTargets && hud.isSimpleTargets()),   // plain words at the simple level
      clusters: _instrumentClusters,
      playerAltKm: () => (player ? player.getAltitudeKm() : null),
      orbit: () => (player ? player.getOrbitalElements() : null),
      tca: () => {
        const st = (conjunctionSystem && conjunctionSystem.getStatus) ? conjunctionSystem.getStatus() : null;
        const t = st && st.currentThreat;
        if (!t) return null;
        return { id: t.debrisId, label: t.debrisType || t.debrisId, tcaS: t.tca, distM: t.distMeters, tier: t.tier };
      },
      eclipse: () => (orbitPane ? orbitPane.eclipse() : null),
      subPoint: subSatellitePoint,
      earthAngle: gameEarthAngleRad,   // the angle Earth has turned to now; the pass sweep adds Earth's rate over the sweep
      stations: () => {
        const list = (catalogLoader && catalogLoader.getAllGroundStations) ? catalogLoader.getAllGroundStations() : null;
        if (!Array.isArray(list) || !list.length) return null;
        return list.map((g) => ({ name: g.name || g.id, lat: g.lat_deg, lon: g.lon_deg }));
      },
    });
    // SAFETY OVERRIDE demo panel (owner 2026-09-07). Bottom-centre, a direct child of #hud-overlay; the SAME actuators
    // object as RefitPane; the gag never touches game state. A member of `experimental` via addMember (still the last
    // `+`); hidden by default on every floor. addMember BEFORE the first FloorMask setFloor (its _resolve caches the
    // rung map once): the mask's MASK_PANES.override row + every DEFAULT_ROOMS row say 'gone'.
    // FURNACE gag: the systems reboot rides in as the pane's `reboot` dep: RECOVER darkens every shown HUD element
    // under the veil and returns them top → bottom with relay clacks (HudReboot.js). Constructed first so the dep is
    // live at the pane's construction; the module owns no game state and no visibility bit (classes only).
    hudReboot = new HudReboot({ doc: document, audio: audioSystem });
    overridePane = new OverridePane({
      actuators: ladderActuators,
      audio: audioSystem,
      bus: eventBus,
      events: Events,
      gameplayStates: [GameStates.ORBITAL_VIEW, GameStates.APPROACH, GameStates.INTERACTION],
      doc: document,
      glass: _glassBoot,
      webdriver: !!(typeof navigator !== 'undefined' && navigator.webdriver),
      reboot: hudReboot,
      // F1 bar (DECISIONS §15 row 9): live state refresh + the radiator tap debounce.
      barTick: true,
      tapDebounceMs: Constants.THERMAL.FLOWER.VENT_DOUBLE_TAP_MS,
      // The workbench's ONE open state: the bar tick keeps the bar clear of the open drawer.
      drawerOpen: () => !!(workbenchPane && workbenchPane.isOpen()),
      // FURNACE test: its demo melt bags are drawn on the tips through TipCargo (read live: the ship is built before the pane).
      tipCargo: () => (player && player.tipCargo) || null,
      // The comms panel is hidden on floor 1: the gag's lines are also captioned in the F1 hint strip.
      caption: (text, ms) => { if (motherCallouts && typeof motherCallouts.showCaption === 'function') motherCallouts.showCaption(text, ms); },
    });
    hotkeyOverlay.mountF1Button(document.getElementById('hud-overlay'));   // H1: floor-1 "?" (FloorMask f1bar pane)
    if (hud && hud.paneDensity) {
      // Ladder reorder rev 3 (plan tmp/plans/1788867799156-hud-pane-ladder-reorder.md):
      // insertBefore splices instruments ahead of debris; the gag joins
      // experimental. Final top-level ids: experimental, decor, copilot, next,
      // orbit, cargo, debris, targets, targetmarks, arms, comms, score, motherbox
      // (composite: vitals + mother members), craft (composite: ships + city labels, ONE step) (14; the
      // alerts ride the HUD as a follower, not a rung). All BEFORE new FloorMask ( _resolve caches once).
      const pd = hud && hud.paneDensity;
      if (pd && typeof pd.insertBefore === 'function') pd.insertBefore('debris', cargoPane.rung());
      if (pd && typeof pd.insertBefore === 'function') pd.insertBefore('cargo', orbitPane.rung());
      if (pd && typeof pd.insertBefore === 'function') pd.insertBefore('orbit', nextPane.rung());
      if (pd && typeof pd.insertBefore === 'function') pd.insertBefore('next', fmaStrip.rung());
      // The target-marks step exists only on floors where the ladder lets the marks show (not F4/F5).
      if (hud && typeof hud.setTargetMarksFloorGate === 'function') {
        hud.setTargetMarksFloorGate(() => !(ladderController && typeof ladderController.reticlesSuppressed === 'function' && ladderController.reticlesSuppressed()));
      }
      const exp = pd && typeof pd.find === 'function' ? pd.find('experimental') : null;
      if (exp && typeof exp.addMember === 'function') exp.addMember(overridePane.rung());
      if (detailSlider && typeof detailSlider.setMilestones === 'function' && pd && Array.isArray(pd.rungs)) {
        // Scenery · Ships · Flight · Ops · Instruments · All. Ships = the one last step (ships + city labels).
        // Flight = the suffix starting at the target marks: marks, daughters, comms, score, the mother box, ships &
        // city labels. Alerts & indicators are no step: they hide with the last HUD step.
        // The slider counts only the steps that can show right now, so levels are read live
        // (DetailSlider.refresh calls this on every unthrottled read).
        const lvl = (id) => (typeof pd.levelOf === 'function' ? pd.levelOf(id) : null);
        const milestones = () => [0, lvl('craft'), lvl('targetmarks'), lvl('debris'), lvl('copilot'),
          typeof pd.availableCount === 'function' ? pd.availableCount() : pd.rungs.length].filter(n => Number.isFinite(n));
        detailSlider.setMilestones(milestones);
      }
      // Left-arm overlay riders, once, after the rungs exist. Order top→bottom: Cargo, Orbit, Autopilot, Pin.
      // hidden() is the density bit (hud.isRungVisible).
      _leftRiders = [
        {
          id: 'cargo',
          hidden: () => !(hud && typeof hud.isRungVisible === 'function' && hud.isRungVisible('cargo')),
          naturalPx: () => cargoPane.naturalPx(),
          compactPx: () => cargoPane.compactPx(),
          minPx: () => cargoPane.minPx(),
          apply: (top, height, mode) => { if (cargoPane && cargoPane.setStack) cargoPane.setStack(top, height, mode); },
        },
        {
          id: 'orbit',
          hidden: () => !(hud && typeof hud.isRungVisible === 'function' && hud.isRungVisible('orbit')),
          naturalPx: () => orbitPane.naturalPx(),
          compactPx: () => null,
          minPx: () => null,
          apply: (top, height, mode) => { if (orbitPane && orbitPane.setStack) orbitPane.setStack(top, height, mode); },
        },
        {
          id: 'copilot',
          // The strip held on screen by the autopilot flying on floor 2 takes its room under the last visible pane.
          hidden: () => !((fmaStrip && fmaStrip.isFlyingShown && fmaStrip.isFlyingShown())
            || (hud && typeof hud.isRungVisible === 'function' && hud.isRungVisible('copilot'))),
          naturalPx: () => fmaStrip.naturalPx(),
          compactPx: () => null,
          minPx: () => null,
          apply: (top, height, mode) => {
            if (fmaStrip && fmaStrip.setStack) fmaStrip.setStack(top, height, mode);
            // No room on a short screen = DAUGHTERS folds, once per flight (the keeper, stepped each frame below).
            _daughtersFold.setMode(mode);
          },
        },
        {
          id: 'pin',
          hidden: () => !(hud && typeof hud.isRungVisible === 'function' && hud.isRungVisible('pin')),
          naturalPx: () => (hud && typeof hud.pinNaturalPx === 'function') ? hud.pinNaturalPx() : 27,
          compactPx: () => null,
          minPx: () => null,
          apply: (top, height, mode) => { if (hud && hud.setPinAnchor) hud.setPinAnchor(top, height, mode); },
        },
      ];
    }
    // First-run gesture splash: the LAST child of #hud-left-column (on the flying floor it follows the fleet rows;
    // the rail's existing column dodge covers it). Not a rung, not a room pane: shows for 3 s on the first F2
    // landing, once per player (the store's bit, sc_touch_map_v1).
    // owner 2026-09-07: the intro lands on the flying floor (F2).
    // The floor getter reads null while the intro flyby is in flight / a ride is riding, so the splash lands only
    // AFTER the intro settled on F2 (its own descent never counts as the player's arrival).
    // Built only for a first run under the harness policy (a ?shot boot without &intro=1 never sees it).
    if (_introFirstRun()) {
      gestureSplash = new GestureSplash({
        glass: _glassBoot,
        store: touchMapStore,
        floor: () => ((ladderController && !ladderController.isRiding() && !(ladderController.introInFlight && ladderController.introInFlight())) ? ladderController.currentFloor() : null),
        // The arrival is about the wings; in mission 1 the zoom memo waits for the 3rd catch (the detail chip's gate).
        quiet: () => scoringSystem.getMissionNumber() === 1 && !(gameState.debrisCleared >= 3),
      });
    }
  }
  // Per-floor audio beds (FloorContract audioBed). GETTERS, not refs: audioSystem.ctx/padBus are null until the
  // menu-click gesture runs audioSystem.init() (unlock pattern); the beds resolve them lazily on the first
  // post-unlock floor change. Beds ride padBus → sfxBus → master (alarm ducking, setVolume, §12.12 suspend gate).
  ladderAudioBeds = new LadderAudioBeds({
    context: () => audioSystem.ctx,
    destination: () => audioSystem.padBus || audioSystem.master,
  });
  // FloorMask reads hud.paneDensity.rungs (the ONE pane visibility bit).
  // owner 2026-09-07: no vitals line (cryptic, every number duplicated elsewhere), so no rate getter.
  ladderFloorMask = new FloorMask({
    hud,
  });
  // Floors 4-5: the radio box shows only a NEW message for a few seconds (DECISIONS §74 row 2); it reads the applied floor.
  if (hud && hud.commsPanel && typeof hud.commsPanel.setFloorGetter === 'function') {
    hud.commsPanel.setFloorGetter(() => ladderFloorMask.getAppliedFloor());
  }
  // Interaction sfx. GETTERS, not refs (unlock pattern above). tickBus, NOT padBus: input confirms belong to the
  // TICK family (AudioSystem.playClick → tickBus; FAMILY_GAIN.tick 0.8); same sfxBus → master ducking/suspend rules.
  ladderSfx = new LadderSfx({
    context: () => audioSystem.ctx,
    destination: () => audioSystem.tickBus || audioSystem.master,
  });
  ladderController = new LadderController({
    cameraSystem,
    sceneManager,
    gameState,
    rail: railIndicator,
    // The DETAIL slider: shown on F2–F5 (setShown(floor !== 1) at every floor apply), hidden at disengage.
    detailSlider,
    // Edge-chrome core: woken on every floor apply (+ boxes the arrival notch) and on a ride; put to SLEEP instead of
    // hiding the WHERE rail under pure scenery (asleep is wakeable: the edge touch is the way back on glass).
    edgeChrome,
    // owner 2026-09-07: PURE SCENERY completion: when the `-` walk has cleared every rung and bowed the rails out,
    // ONE body attribute also hides the SPECS tab and #build-stamp (index.html `body[data-pure-scenery]`;
    // CSS !important beats inline writes, the data-density-hidden discipline). Transient: `+`, any ride or a fresh
    // engage clears it. Gated: ?ladder=0 passes null.
    pureScenery: (Constants.LADDER && Constants.LADDER.ENABLED) ? {
      hide: () => document.body.toggleAttribute('data-pure-scenery', true),
      show: () => document.body.toggleAttribute('data-pure-scenery', false),
    } : null,
    navcom: navcomFloor,
    proxNet: proxNetFloor,
    sdaFloor,
    // The page row owns floor 5's content (every entry activates its current page; every way off deactivates it).
    pageRow,
    // The PUBLIC key-state map (turntable): held arrows orbit the camera while a drawer is open on the workbench
    // floor (the controller maps them to ladderDragNudge; the gameLoop shim blanks them around processInput so the
    // ship never sees them). InputManager itself is untouched (do-not-edit; `keys` is public).
    inputKeys: inputManager.keys,
    // owner 2026-09-02: NO `hullcam` injection. HullCamFloor/BlueprintOverlay are NOT the F3 costume; MotherCallouts
    // is (in-world cards: 26 parts in 8 colour-coded systems, zoom bands = the 5 m lens split, live rows, Library
    // links; activates itself on the camera's F3 arrival signal, INSPECT_HULL_OUTLINE).
    // hullcamFloor stays constructed above as the seven-subsystem refit index (fittingCatalog imports its manifest);
    // its per-frame tick below is guarded on isActive() and stays inert. The controller's `hullcam` seam is pinned.
    // The ONE workbench pane is the controller's pane dep. Enabled on every floor and told the floor at every
    // apply (setEnabled(true) + setFloor(floor): the REFIT block shows on floor 1 only, the tab is pinned awake
    // there); disabled + closed at disengage. owner 2026-09-03: Space's 'lens-toggle' toggles it; Esc closes it
    // through closeTopPane(); the horizontal swipe pages it two-position on every floor. Flag-off: workbenchPane is
    // undefined → the dep is null, and Space on F1 stays the shipped silent no-op.
    workbench: workbenchPane,
    // The floor's SUBJECT changed (arrival, lens flip, plan) → an OPEN SPECS pane follows through its ONE
    // openEntry path. Flag-off: _specsFollow stays null → no-op.
    onSubjectChange: () => { if (_specsFollow) _specsFollow(); },
    // Floor 2's Space verb 'approach-autopilot' = the A path (AutopilotSystem.toggle, the SAME call InputManager's
    // KeyA makes).
    autopilot: autopilotSystem,
    audioBeds: ladderAudioBeds,
    floorMask: ladderFloorMask,
    // The PLAYER-owned view store: FloorMask's rooms + the F3 pane open-state persist through it.
    // Flag-off: ladderViewStore is undefined → the dep is null.
    viewStore: ladderViewStore,
    sfx: ladderSfx,
    // F7 hides the constellation figures under the SDA chart and restores the player's 6-key prior on
    // leave/disengage.
    starfield,
    // F5 (SDA) also suppresses the Earth city/landmark pills under the chart: transient (never persisted), so the
    // 5-key preference owns the resting state on leave/disengage.
    cityLabels,
    // The Highlight menu's layer: while a highlight is on (floor 4) the city names hide (Sky 23 H3), through the same one switch.
    realSky: realSkyLayer,
    // Reticle gating (F4/F5 ship-is-icon floors): the controller hides the aiming reticles on floors >= 4 and
    // restores them on <= 3 / disengage. Optional deps, inert while LADDER.ENABLED is false.
    targetReticle,
    dockingReticle,
  });
  // Render-block content refs (T1 'ship-to-icon'): SceneManager hides the full debris meshes + the world ship mesh
  // on floors whose debrisMode iconizes them (F6 'clusters'), and re-asserts the hide across applyTier().
  // The starfield ref drives the Earth-anchored floors' camera-follow star shell (SceneManager.setLadderFloorFidelity
  // toggles Starfield.setFollowCamera; the per-frame starfield.update() already receives the camera).
  // With LADDER.ENABLED false nothing fires.
  if (sceneManager.setLadderContentRefs) {
    sceneManager.setLadderContentRefs({ debrisField, ship: player, starfield });
  }
  // The ONE dtReal/dtWorld choke point (T2). Ticked each frame from the game loop; pins the shipped base rate
  // while the ladder is disengaged.
  timeAuthority = new TimeAuthority();
  mapClockSlider = new MapClockSlider({
    getLanguage: () => settingsManager.getLanguage(),
    onPick: (i) => { mapClock.setStep(i); },
  });
  wheelRouter = new WheelRouter({
    canvas,
    inputManager,
    cameraSystem,
    ladderController,
  });
  wheelRouter.start();

  // Owner 2026-10-20 (DECISIONS "Opening at the start"): every start leaves the ship closed (wings rolled up,
  // radiators 0°, daughter struts 0°) until the player's FIRST ACTION (any key, tap, drag or scroll); then the wings
  // roll out, the radiators open to 146° and the struts go to 34°, on Mac and iPad, with one comms line saying why.
  // OpeningDance arms it whenever the start state is applied (hand-over + endState); the listeners judge the input
  // at capture time and act after the input's own handlers (systems/StartOpening.js).
  // Unconditional: the ladder gate does not touch it (a ?ladder=0 boot opens too).
  const _openingShip = shipOpeningActuators({ getPlayer: () => player, getArmManager: () => armManager });
  startOpening = new StartOpening({
    isGameplay: () => gameState.isGameplay(),
    beforeLine: () => openingDance.postStartLine(),   // a start line still waiting goes out before the opening line
    inShadow: () => !!(player && player._inShadow),   // the ship's own cached flag (the MotherCallouts precedent)
    introInFlight: () => !!(ladderController && typeof ladderController.introInFlight === 'function'
      && ladderController.introInFlight()),
    actuators: _openingShip.actuators,
    commanded: _openingShip.commanded,
    timers: {
      setTimeout: (fn, ms) => timerManager.setTimeout(fn, ms, { owner: 'startOpening' }),
      clear: (id) => timerManager.clear(id),
    },
  });
  startOpening.install(window);
  openingDance.setOnStartApplied(() => startOpening.arm());
  // A menu visit ends the run: no poll, no armed state until the next start applies it.
  eventBus.on(Events.GAME_STATE_CHANGE, ({ to } = {}) => {
    if (to === GameStates.MENU) openingDance.cancelPendingStart();   // a deferred start never fires after a return to the menu
    if (to === GameStates.MENU && startOpening) startOpening.disarm();
  });

  // --- iPad port (Ipad.md §4.5): touch controls, real-detection gated. Desktop and headless contexts see zero
  // listeners + zero DOM by construction. Pinch synthesizes wheel input through the SAME WheelRouter dispatch as the
  // physical wheel. Two-thumb grammar: a one-finger canvas drag turns the SHIP by writing the PUBLIC
  // inputManager.keys arrows (or orbits the camera while a drawer is open: the turntable); a long-press on the
  // selected target opens the radial (verbs press keys through KeyDispatch, the SAME key paths).
  //
  // THE TAP: the ONE selection universe. On the flying floors (2–3) the nearest member of the TARGET PANE's list
  // (the SAME TPI-sorted list Tab/T cycle: TargetAcquisition.getEligibleTargets) projected through the live camera
  // (navcomProject, CSS px), within TapPick.TAP_RADIUS_PX 44 → the ONE selection event HUD_TARGET_CLICK {id}.
  // On floor 3 an insertion candidate's screen point wins first (ProxNetFloor.lastInsertionPoints →
  // selectInsertion(zone); the overlay canvas is pointer-events:none, so the hit-test lives here). Tap empty →
  // SCAN_QUICK (the S key's event) unless `opts.scanOnMiss === false` (the desktop click below: tap-empty = scan is
  // glass grammar, desktop has S). Floor 1 is MotherCallouts' pointer path, floor 4's cluster icons take their own
  // taps, floor 5 has no tap verb; the ladder disengaged → nothing. Allocation at tap rate only.
  // The resolver is hoisted out of the touch gate so the desktop canvas click (below) resolves through it too.
  const _touchTap = ({ x, y }, opts) => {
    // Paused: a tap never acts on the frozen world (on c07bd10f a canvas tap under the old invisible pause screen ran a
    // quick scan, about 55 Wh, spent on resume). Every pause now has a full-window card; this is the backstop.
    if (gameFlowManager && gameFlowManager.paused) return null;
    if (!ladderController || !ladderController.isActive()) return null;
    const floor = ladderController.currentFloor();
    // Floor 3, zoomed out: a tap on a drawn route line picks that route (RouteMap's 20 px band); a drag never reaches here
    if (floor === 3 && routeMap && routeMap.tapAt(x, y)) return 'route';
    if (floor === 3 && proxNetFloor && proxNetFloor.lastInsertionPoints) {
      const hit = tapNearestWithin(proxNetFloor.lastInsertionPoints(), x, y);
      if (hit) { proxNetFloor.selectInsertion(hit.point.zone); return 'insertion'; }
    }
    // Floor 4 and floor 5's page 1 (the debris chart; the layer is on show at 5 only there): a tap on a real catalogue dot opens its card
    // (RealSkyLayer.tap: the nearest painted dot inside the tap radius; Sky 20, owner 2026-11-23); a miss keeps today's behaviour (nothing).
    // Page 2 (air) has no dots and picks nothing.
    if (floor === 4 || (floor === 5 && realSkyLayer && realSkyLayer.floor() === 5)) return (realSkyLayer && realSkyLayer.tap(x, y, { mouse: !!(opts && opts.mouse) })) ? 'sky' : null;
    if (floor === 5) return null;
    if (floor !== 2 && floor !== 3) return null;
    // The ONE eligibility rule is TargetAcquisition.getEligibleTargets (the same rule InputManager._cycleTarget
    // applies), so the tap can never split the selection universe from the Tab/T cycle.
    const list = targetAcquisition.getEligibleTargets();
    const pts = [];
    for (const t of list) {
      const d = debrisField.getDebrisById(t.id);
      const pos = d && d._scenePosition;
      if (!pos) continue;
      const p = navcomProject(pos);
      pts.push({ id: t.id, x: p.x, y: p.y, visible: p.visible });
    }
    const hit = tapNearestWithin(pts, x, y);
    if (hit) { eventBus.emit(Events.HUD_TARGET_CLICK, { id: hit.point.id }); return 'target'; }
    if (opts && opts.scanOnMiss === false) return null;
    // This tap is the player's first action: it opens the wings (StartOpening); the next empty tap scans.
    if (startOpening && startOpening.isPointerPending()) return 'opening';
    eventBus.emit(Events.SCAN_QUICK);
    return 'scan';
  };
  if (TouchControls.detect()) {
    // On glass every verb hint SPEAKS ITS GESTURE (the ONE key→gesture table, GestureHints, read at render time;
    // the data stays key-based). Flipped once, here, under the broad touch gate.
    GestureHints.setGlass(true);
    // On touch the step chip IS the button: a tap presses the SAME key (KeyDispatch -> window).
    if (hud && hud.hintTicker && hud.hintTicker.setStepTap) {
      // Owner 2026-10-20: a tap on a wings chip is the first action; its pointerdown already waits in StartOpening,
      // which sets the wings out after this click. The chip's own comma press is a toggle, so hold it back while that
      // tap waits (it could only roll the wings back up).
      hud.hintTicker.setStepTap((code) => {
        if (startOpening && startOpening.ownsStepTap(code)) return;
        dispatchKeyPress(code);
      });
      // Whenever the game asks for the net or a daughter, that button is on screen (floors 2-3).
      touchActionChip = new TouchActionChip({
        eventBus,
        ticker: hud.hintTicker,
        getFloor: () => ((ladderController && ladderController.isActive && ladderController.isActive() && ladderController.currentFloor)
          ? ladderController.currentFloor() : null),
        getMotherNets: () => captureNetSystem.getMotherNetCount(),
        hasDaughter: _daughterReadyWithNets,
        // "A daughter is holding" is read from the arm's state (the same lookup N uses), never from enter/exit events.
        getHolding: () => {
          const a = inputManager && inputManager.nDaughter ? inputManager.nDaughter() : null;   // pilot-aware
          return a && !(a.isInspecting && a.isInspecting()) ? (a.selectedTool || 'NET') : null;   // an inspecting daughter has no net to launch: no chip
        },
        getFarState: _touchFarState,
        getReelable: _daughterReelable,
        // A mother-net line-up is running (the ring is filling): the chip reads "Throw now" (a second N throws early).
        getNetLineup: () => (inputManager && inputManager.getNetLineup ? inputManager.getNetLineup() : null),
        // The CHOOSE button (U) stands whenever any big piece is aboard (picked or not: a pick can be changed)
        // and the fate list is closed, as a state chip; the catch line only adds it first, for 30 s.
        getChoosePending: () => !!(fateList && !fateList.isOpen() && pendingAboard().length > 0),
        // A daughter holds a bag with no salvage on her rack (K lets it go)
        getRackBag: () => { if (captureNetSystem.getDockedCatch()) return false; const o = armManager && armManager.rackBagOffer ? armManager.rackBagOffer() : null; return !!(o && o.bag && !o.salvage); },
        // The manual-capture lesson's LAUNCH NET waits for a piloted daughter in flight (N then nets by hand).
        getPilotState: () => {
          if (!inputManager || !inputManager.armPilotMode || !cameraSystem || !cameraSystem.getPilotedArm) return null;
          const a = cameraSystem.getPilotedArm();
          return a ? a.state : null;
        },
      });
    }
    // FLY THERE (floor 4) and DE-SPIN (hold, floors 2-3). Both press keys through KeyDispatch, so the
    // ladder's Space verb and the held-L laser read are the keyboard's own paths. Parent is <body>: #hud-overlay is a
    // z-10 stacking context under the world labels.
    touchVerbButton = new TouchVerbButton({
      doc: document,
      parent: document.body,
      bus: eventBus,
      events: Events,
      getFloor: () => ((ladderController && ladderController.isActive && ladderController.isActive() && ladderController.currentFloor)
        ? ladderController.currentFloor() : null),
      isRiding: () => !!(ladderController && ladderController.isRiding && ladderController.isRiding()),
      getFocusedCluster: () => (navcomFloor && navcomFloor.getFocusedCluster ? navcomFloor.getFocusedCluster() : null),
      // While the "where next" list is open the chip is the pick (FLY THERE / STAY; its tap is Space).
      getChoiceLabel: () => (navcomFloor && navcomFloor.choiceLabel ? navcomFloor.choiceLabel() : null),
      // Space / KeyL are swallowed or ignored in exactly these cases (InputManager: the codex, help and old-map intercepts,
      // the launch / net ceremony Space-skips, processInput's overlayOpen); a paused or non-gameplay game acts on neither.
      isInputBlocked: () => !gameState.isGameplay() || !!(gameFlowManager && gameFlowManager.paused)
        || !!(codexViewerUI && codexViewerUI.isVisible && codexViewerUI.isVisible())
        || !!(hotkeyOverlay && hotkeyOverlay.isVisible && hotkeyOverlay.isVisible())
        || !!(debrisMap && debrisMap.isVisible && debrisMap.isVisible())
        || !!(cameraSystem && ((cameraSystem._launchCeremony && cameraSystem._launchCeremony.active)
          || (cameraSystem._netCeremony && cameraSystem._netCeremony.active))),
      press: (code) => dispatchKeyPress(code),
      hold: (code) => dispatchKeyHold(code),
      release: (code) => dispatchKeyRelease(code),
      // The KeyL path's own target rule (InputManager KeyL / processInput): piloting -> the daughter's station-keep target.
      getDespinTarget: () => {
        if (!inputManager) return null;
        if (inputManager.armPilotMode) return inputManager._getPilotedSkDespinTarget();
        return targetSelector ? targetSelector.getActiveTarget() : null;
      },
      getTargetDistanceM: (t) => {
        const mp = player && player.getPosition ? player.getPosition() : null;
        const tp = t && t._scenePosition;
        return mp && tp ? mp.distanceTo(tp) / 0.00001 : null;   // DespinLaser: scene units per metre
      },
      getActiveTarget: () => targetSelector && targetSelector.getActiveTarget(),   // WIDE SCAN deps
      isPiloting: () => !!(inputManager && inputManager.armPilotMode),
      isWideScanLearned: () => !!(skillsSystem && skillsSystem.isDiscovered('scan_wide')),
      getWideScanState: () => sensorSystem && sensorSystem.getScanStatus(),
      // CHOOSE (U) in the glass button row, floors 2-4 (floors 3-4 have no hint strip for the chip).
      getChoosePending: () => !!(fateList && !fateList.isOpen() && pendingAboard().length > 0),
      isChooseChipUp: () => !!(touchActionChip && touchActionChip.isChooseUp && touchActionChip.isChooseUp()),
    });
    const stampEl = (typeof document !== 'undefined') ? document.getElementById('build-stamp') : null;
    const touchTelemetry = new TouchTelemetry({
      build: stampEl ? stampEl.textContent : null,
      getFloor: () => (ladderController && ladderController.currentFloor
        ? ladderController.currentFloor() : null),
    });
    touchTelemetry.start();
    // THE HOLD: a long-press on the SELECTED target (within the same 44 px of
    // its projection, floors 2–3, ladder engaged) → the radial opens.
    const _touchHold = ({ x, y }) => {
      if (!ladderController || !ladderController.isActive()) return false;
      const floor = ladderController.currentFloor();
      if (floor !== 2 && floor !== 3) return false;
      if (!targetSelector.getActiveTarget()) return false;
      const pos = targetSelector.getActiveTargetPositionInto(_holdTmp);
      if (!pos) return false;
      const p = navcomProject(pos);
      return !!tapNearestWithin([{ x: p.x, y: p.y, visible: p.visible }], x, y);
    };
    touchControls = new TouchControls({
      canvas,
      wheelRouter,
      ladderController,
      gameState,
      // owner 2026-09-07: no STORE tap chip with the ladder on: on glass the route is pinch to F1, tap REFIT, with no
      // one-tap shop in the thumb rest. `?ladder=0` (flag off) keeps the shipped full-screen shop. (The chip is
      // built by TouchControls only when this dep is a function; null → no dock, no element — pinned in
      // test-TouchControls.) The SPECS tab (F1) and the left-edge swipe open the pane.
      openShop: (Constants.LADDER && Constants.LADDER.ENABLED) ? null : () => {
        if (gameState.getState() === GameStates.ORBITAL_VIEW) {
          gameFlowManager.transitionToState(GameStates.SHOP);
          audioSystem?.playClick?.();
        }
      },
      telemetry: touchTelemetry,
      // The two-thumb grammar's sinks:
      inputKeys: inputManager.keys,      // the PUBLIC key map (InputManager untouched) — the turn pad = ship turn
      cameraSystem,                       // ladderDragNudge(dx, dy, 'touch') — one-finger drag = turn the view (floors 1-4)
      onTap: _touchTap,
      onHold: _touchHold,
      pressKey: (code) => dispatchKeyPress(code),   // the radial's verbs press the SAME keys (KeyDispatch → window)
      pairOffered: () => !!(autopilotSystem && autopilotSystem.getPairOffer && autopilotSystem.getPairOffer()),   // pair-shot: the PAIR button shows only then
      // The edge-band swipe: the workbench pane's own open()/close() (its onOpenChange edge carries the held world +
      // the camera inset). The drawer is left on every floor (§13 r5); gestures follow it (§13 r6, 2026-09-26): the
      // LEFT edge band pages it ('library' is TouchControls' name for the drawer); the right band's swipes still
      // classify but dispatch nothing. A disabled shell (disengaged / flag-off) ignores open().
      openPane: (which, open) => {
        if (which !== 'library' || !workbenchPane) return;
        if (open) workbenchPane.open(); else workbenchPane.close();
      },
      // Where a touch LANDED (canvas touchstart, the rail grip) → the hub's edge-wake bands. Coordinates only.
      // Gated like openShop: ?ladder=0 passes null.
      onEdgeTouch: (Constants.LADDER && Constants.LADDER.ENABLED) ? (x, y) => { _edgeBandWake(x, y); } : null,
    });
    touchControls.start();
    _bootMark('TouchControls started');
  }

  // DESKTOP CLICK-TO-SELECT (owner call 2026-09-06): a canvas `click` resolves through the SAME _touchTap above (one selection universe,
  // two input surfaces). Rules: (1) inside the LADDER gate: a ?ladder=0 boot binds nothing (the shipped desktop has
  // no canvas click verb; pinned); (2) pointer-typed: a `touch` pointer belongs to TouchControls (its tap already
  // resolved; its preventDefault suppresses the trailing click anyway), so only mouse / pen presses count;
  // (3) MotherCallouts' slop law (TapPick's TAP_SLOP_PX/MS, the ONE copy): a drag-release (the floors 3/4 camera
  // drag, the floor-1 turntable) is never a click; (4) select-only (`scanOnMiss:false`): a click on empty sky does
  // nothing, the desktop has S. HUD surfaces sit on #hud-overlay children with their own pointer-events, so only
  // canvas clicks arrive here. Allocation at click rate only.
  if (Constants.LADDER && Constants.LADDER.ENABLED) {
    let _clickDown = null;
    canvas.addEventListener('pointerdown', (e) => {
      _clickDown = (e.isPrimary === false) ? null
        : { x: e.clientX, y: e.clientY, t: performance.now(), type: e.pointerType };
    });
    canvas.addEventListener('click', (e) => {
      const d = _clickDown;
      _clickDown = null;
      if (!d || d.type === 'touch') return;
      if (Math.abs(e.clientX - d.x) > TAP_SLOP_PX || Math.abs(e.clientY - d.y) > TAP_SLOP_PX || (performance.now() - d.t) > TAP_SLOP_MS) return;
      _touchTap({ x: e.clientX, y: e.clientY }, { scanOnMiss: false, mouse: true });
    });
    // Floor 4: a double-click on a real-catalogue dot turns the globe to it (its two clicks already selected it). The browser's own
    // `dblclick` follows the OS double-click speed; touch uses RealSkyLayer.tap's two-taps rule instead.
    canvas.addEventListener('dblclick', (e) => {
      if (gameFlowManager && gameFlowManager.paused) return;
      if (!ladderController || !ladderController.isActive() || ladderController.currentFloor() !== 4) return;
      if (realSkyLayer) realSkyLayer.flyAt(e.clientX, e.clientY, { mouse: true });
    });
    // Mouse hover on floor 4 and on floor 5's page 1 (lane sky-look-1119; owner 2026-11-19; page 1 since Sky 20, 2026-11-23): the layer picks under the pointer once per frame, at most. Canvas events
    // only, so a card, a menu or any other element over the spot never gets a hover; touch and pen (pointerType !== 'mouse') and a held button
    // (a drag) clear it. The layer itself ignores it with no floor-4/5 layer on show and during the opening dive.
    const _hoverFloor = () => {
      const f = (ladderController && ladderController.isActive()) ? ladderController.currentFloor() : null;
      return f === 4 || (f === 5 && !!realSkyLayer && realSkyLayer.floor() === 5);
    };
    let _hoverDown = null;   // {x, y} of the press in progress (for the hover restore on pointerup)
    canvas.addEventListener('pointermove', (e) => {
      if (!realSkyLayer) return;
      if (!_hoverFloor() || (gameFlowManager && gameFlowManager.paused)) { realSkyLayer.hoverClear(); return; }
      realSkyLayer.hoverMove(e.clientX, e.clientY, { mouse: e.pointerType === 'mouse', buttons: e.buttons });
    }, { passive: true });
    canvas.addEventListener('pointerleave', () => { if (realSkyLayer) realSkyLayer.hoverClear(); }, { passive: true });
    canvas.addEventListener('pointerdown', (e) => { _hoverDown = { x: e.clientX, y: e.clientY }; if (realSkyLayer) realSkyLayer.hoverClear(); }, { passive: true });
    // After the button is released the dot may still be under the pointer: put the hover back at once (no mouse move needed) unless the
    // press became a drag (moved more than 5 px since the press); the next pointermove restores it after a drag.
    canvas.addEventListener('pointerup', (e) => {
      const d = _hoverDown; _hoverDown = null;
      if (!realSkyLayer || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
      if (!_hoverFloor() || (gameFlowManager && gameFlowManager.paused)) return;
      realSkyLayer.hoverMove(e.clientX, e.clientY, { mouse: e.pointerType === 'mouse', buttons: e.buttons });
    }, { passive: true });
    // The DESKTOP edge wake: ONE passive `document` handler for `pointermove` (≤ 10 Hz by timestamp: a hover sweep
    // costs one band test per 100 ms) and `pointerdown` (never throttled: a click on faded chrome lands on the canvas
    // and MUST wake it). Coordinates only, no preventDefault (InputManager's window capture listeners and the frame
    // scheduler's `_noteSchedInput` are untouched; no document-level pointermove existed before this one). Chosen over
    // transparent edge strips, which would steal canvas drags. Glass fires the same band test through TouchControls'
    // `onEdgeTouch` (its canvas handler preventDefaults the touch, and a `pointerdown` still arrives here first:
    // idempotent).
    const _onEdgePointer = (e) => {
      const t = performance.now();
      if (e.type === 'pointermove') {
        if (t - _edgeHoverAtMs < _EDGE_HOVER_MIN_MS) return;
        _edgeHoverAtMs = t;
      }
      _edgeBandWake(e.clientX, e.clientY, t);
    };
    document.addEventListener('pointermove', _onEdgePointer, { passive: true });
    document.addEventListener('pointerdown', _onEdgePointer, { passive: true });
  }

  // --- Item 3: anti-stuck idle watchdog (data-driven, veteran-gated) ---
  // owner 2026-10-26: one answer to "does N work her tool now" (InputManager.nWorksDaughter), read by the
  // idle tool chips (dep below) and by the lines said for a daughter (Comms in-position line, ArmUnit retry lines: registry).
  const _armOf = (a) => ((a && typeof a === 'object') ? a : (armManager.arms || []).find((x) => x && x.id === a) || null);
  const _nWorks = (a, holdPiece = null) => {
    const arm = _armOf(a);
    return !!(arm && inputManager && inputManager.nWorksDaughter(arm, holdPiece));
  };
  // While he flies a daughter N works HER tool; a mother-net line says "Esc, then N" (or waits when Esc would recall her).
  const _pilotedArm = () => ((inputManager && inputManager.armPilotMode && cameraSystem && cameraSystem.getPilotedArm) ? cameraSystem.getPilotedArm() : null);
  setNResolver({
    works: _nWorks,
    digit: (a) => { const arm = _armOf(a); return arm && Number.isInteger(arm.index) ? arm.index + 1 : null; },
    isPiloted: () => !!_pilotedArm(),
    escLeaves: () => {
      if (ladderController && ladderController.isActive && ladderController.isActive()) return true;
      const p = _pilotedArm();
      return !(p && p.state === Constants.ARM_STATES.STATION_KEEP);   // no ladder: Esc on a holding daughter recalls her (InputManager Esc)
    },
  });
  armIdleAdvisor.init({
    armManager,
    skillsSystem,
    getPilotMode: () => (inputManager ? inputManager._controlMode : null),
    getActiveNetForArm: (idx) => (captureNetSystem.getActiveNetForArm
      ? captureNetSystem.getActiveNetForArm(idx) : null),
    nWorks: (arm) => _nWorks(arm),
    isPiloted: (arm) => !!(inputManager && inputManager.armPilotMode && cameraSystem && cameraSystem.getPilotedArm && cameraSystem.getPilotedArm() === arm),
  });

  // owner 2026-10-26: "pressing S scan should probably make Targets pane appear, if it was hidden."
  // Every scan press (S, Shift+S, the touch SCAN / WIDE SCAN buttons, a tap on empty canvas) shows the Targets pane, even when
  // the scanner refuses (cooldown): he asked to see the targets. Reveal only (TargetPanel.show never hides). Only on the flying
  // floor (2): floors 1, 3, 4, 5 keep Targets away by design (FloorMask rooms), so nothing changes there.
  wireScanShowsTargets({
    bus: eventBus,
    getPanel: () => (hud && hud.targetPanel) || null,
    getFloor: () => ((ladderController && ladderController.isActive && ladderController.isActive()) ? ladderController.currentFloor() : null),
  });

  // --- "You're lost" recovery advisor (empty-scan bearing + out-of-range watchdog) ---
  navRecoveryAdvisor.init({
    player,
    debrisField,
    targetSelector,
    skillsSystem,
  });

  // --- Scan auto-select: one helper for every programmatic acquire ---
  // After a scan settles with nothing selected, auto-select the best pane contact and coach the next verb (N/D in
  // range, A out of range). Also backs Shift+N / Shift+A and autopilot's no-target fallback. Purely event-driven.
  // Wired after HUD/reticle/navSphere exist.
  targetAcquisition.init({
    player,
    debrisField,
    sensorSystem,
    targetSelector,
    hud,
    targetReticle,
    navSphere,
    debrisWireframe,
    skillsSystem,
    guidanceDirector,
  });

  // --- Dual-objective milestone comms (25/50/75/90% of either win track) ---
  // Live getters keep the SHOP_DEPLOY recap correct across save restore (event caches alone go stale).
  missionMilestones.init({
    getCleared: () => gameState.debrisCleared,
    getContractKg: () => (shopScreen && typeof shopScreen.getContractMass === 'function'
      ? shopScreen.getContractMass() : 0),
  });

  // --- Collision Avoidance System (after inputManager so ref is valid) ---
  collisionAvoidanceSystem.init({
    player, debrisField, armManager, inputManager, resourceSystem,
  });

  // --- Event listeners for game flow (delegated to GameFlowManager) ---
  // Dev only: ?mission=2|3 starts a NEW game at that training mission (DevHost.devStartMission is null on a public host). Installed
  // BEFORE the game flow manager's MENU_START handler so it is armed before that handler enters the orbit view.
  {
    const devMission = devStartMission(window.location);
    if (devMission) {
      installDevStart({ eventBus, Events, gameState, scoringSystem, onboardingDirector, mission: devMission, debrisPerMission: Constants.MISSIONS.DEBRIS_PER_MISSION, orbitalView: GameStates.ORBITAL_VIEW });
      console.info(`[Dev] new games start at training mission ${devMission} via ?mission=${devMission}`);
    } else if (devStartTrip(window.location)) {
      // ?trip=1: a new game reaches the boundary after training mission 3 with "Where next?" open (the floor 3 route map, Sky 54 lane B).
      installDevStart({ eventBus, Events, gameState, scoringSystem, onboardingDirector, mission: 4, debrisPerMission: Constants.MISSIONS.DEBRIS_PER_MISSION, orbitalView: GameStates.ORBITAL_VIEW, openWhereNext: () => gameFlowManager.openWhereNextNow() });
      console.info('[Dev] new games start at the boundary after training mission 3 with "Where next?" open via ?trip=1');
    } else if (devStartBoss(window.location)) {
      // ?boss=starlink: a new game starts at the boundary into mission 9, so Houston's Starlink warning comes with the start kit (plan route-1130-starlink W2).
      const bossMission = Constants.STARLINK_BOSS.MISSION;
      installDevStart({ eventBus, Events, gameState, scoringSystem, onboardingDirector, mission: bossMission, debrisPerMission: Constants.MISSIONS.DEBRIS_PER_MISSION, orbitalView: GameStates.ORBITAL_VIEW });
      console.info(`[Dev] new games start at mission ${bossMission} (the Starlink break-up) via ?boss=starlink`);
    }
  }
  gameFlowManager.setupEventHandlers();

  // Sim mode: NO slo-mo on capture (real capture is unremarkable momentum transfer). The detach slo-mo below stays
  // (losing an arm is a significant event).

  // --- Tether detach slo-mo + dramatic moment ---
  eventBus.on(Events.ARM_DETACHED, () => {
    slowMoTimer = Constants.DETACH_SLOWMO_DURATION;
    slowMoFactor = Constants.DETACH_SLOWMO_FACTOR;
  });

  // --- Welcome field on first mission ever ---
  // On the player's very first MISSION_START we seed the curated 7–8 fragment welcome cluster in the player's own
  // orbit so the onboarding `scan` and `target` beats have guaranteed contacts. Later missions / continues skip it
  // (the public method is idempotent against _welcomeFieldSpawned).
  eventBus.on(Events.MISSION_START, (data) => {
    try {
      const firstEver = !(persistenceManager?.peek?.()?.stats?.missionsCompleted > 0);
      const forced = Constants.DEBUG?.FORCE_WELCOME_FIELD === true;
      const isMission1 = !data || data.missionNumber === 1 || data.missionNumber == null;
      if ((firstEver && isMission1) || forced) {
        const playerOrbit = player?.getOrbitalElements?.();
        if (playerOrbit && debrisField && typeof debrisField.spawnWelcomeField === 'function') {
          debrisField.spawnWelcomeField(playerOrbit);
        }
      }
    } catch (e) {
      console.warn('[main] welcome-field spawn failed:', e?.message);
    }
  });

  // --- Brighten struts when the `struts` beat enters ---
  eventBus.on('onboarding:beatEnter', (data) => {
    if (!data || data.beatId !== 'struts') return;
    if (player && typeof player.highlightStrutsForBeat === 'function') {
      player.highlightStrutsForBeat(4000);
    }
  });

  // --- Unpause: reset lastTime to avoid time-jump on unpause ---
  // Also wake the rAF loop AND restore HUD visibility: gameLoop is hard-throttled to ~5 Hz while paused (see
  // `_scheduleNextFrame()` design note) and the HUD is hidden via `_setHudHidden()`. PAUSE_RESUME and PAUSE_MENU are
  // the unpause channels; both must restore the HUD + wake the loop.
  // §12.12 Unified unpause path. _syncAudioCtxState() handles ctx.resume (only if policy says we need audio).
  // _flushScheduledFrame cancels the 5 Hz pause throttle so the next frame runs at once, not after the 200 ms timeout.
  eventBus.on(Events.PAUSE_RESUME, () => {
    focusPauseCard.onUnpaused();
    lastTime = performance.now();
    _setHudHidden(false);
    _syncAudioCtxState();
    _flushScheduledFrame();
  });
  eventBus.on(Events.PAUSE_MENU, () => {
    focusPauseCard.onUnpaused();
    lastTime = performance.now();
    _setHudHidden(false);
    _syncAudioCtxState();
    _flushScheduledFrame();
  });

  // §12.12 State-aware resource sync. Fires on every game-state transition:
  //   (a) Stop looping audio when LEAVING a gameplay state, so a thruster hum or ΔV alarm doesn't drone over the
  //       briefing / shop / game-over screen (once per transition, not 120 ×/sec per frame).
  //   (b) _syncAudioCtxState: suspend ctx when entering menu / briefing / shop, resume when entering gameplay.
  //   (c) _flushScheduledFrame: the new state's frame interval differs (e.g. menu 30 fps → gameplay display-refresh);
  //       reschedule now rather than letting the old throttle's setTimeout(33 ms) delay the first gameplay frame.
  eventBus.on(Events.STATE_CHANGE, ({ from, to }) => {
    const gameplayStates = [
      GameStates.ORBITAL_VIEW,
      GameStates.APPROACH,
      GameStates.INTERACTION,
    ];
    const wasGameplay = gameplayStates.includes(from);
    const nowGameplay = gameplayStates.includes(to);
    if (wasGameplay && !nowGameplay && audioSystem) {
      // Leaving gameplay — kill loops defensively.
      if (typeof audioSystem.stopThrusterHum === 'function') audioSystem.stopThrusterHum();
      if (typeof audioSystem.stopDeltaVAlarm === 'function') audioSystem.stopDeltaVAlarm();
    }
    if (wasGameplay && !nowGameplay) focusPauseCard.onUnpaused();   // left gameplay: a key-pause card has nothing to resume
    _syncAudioCtxState();
    if (to === GameStates.MENU) _menuUntouchedSince = performance.now();   // the menu freeze counts from entering MENU
    if (_menuFrozen) _wakeMenuFreeze();   // a state change without input still wakes both loops
    _flushScheduledFrame();
  });

  // --- Backdrop reveal: hide the gameplay ship during MENU ---
  // The menu canvas is transparent, so the live orbital scene shows through behind the MenuScene3D hero plate; the
  // gameplay PlayerSatellite would otherwise appear as a "second Mother" behind the hero. Hide the player root (+
  // docked arm visuals) on entering MENU and restore on ANY exit (start, continue, and the pause→menu path). The slow
  // follow-camera still frames Earth/debris (it tracks the hidden ship's position).
  // Owned here (not in MenuScreen) so the screen doesn't touch gameplay entities.
  const _setPlayerShipHidden = (hide) => {
    if (player) player.visible = !hide;
    // Docked daughters are separate scene objects tracking the struts; at MENU they're always deployed on their
    // struts, so hide their groups too so nothing peeks out behind the hero.
    if (armManager && Array.isArray(armManager.arms)) {
      for (const arm of armManager.arms) {
        if (arm && arm.group) arm.group.visible = !hide;
      }
    }
  };
  eventBus.on(Events.GAME_STATE_CHANGE, ({ to }) => {
    const inMenu = to === GameStates.MENU;
    _setPlayerShipHidden(inMenu);
    // Boost the background debris cloud so it reads as a visible dust field behind the transparent menu, and restore
    // it on any exit. Restoring re-applies whatever hidden state was active (e.g. the Mission-1 hide).
    if (debrisField && typeof debrisField.setMenuBackdropBoost === 'function') {
      debrisField.setMenuBackdropBoost(inMenu);
    }
    // Re-arm the perf warmup/settle guard when entering a heavier state (menu → briefing → sim). Building the
    // mission scene spikes GPU time / drops FPS for a beat; the settle window suppresses both FPS sampling and
    // runtimeAdapt until it elapses (see gameLoop), so that transient never enters the history.
    // Also clear any stale pre-transition gameplay samples so the post-settle window starts empty.
    if (!inMenu) {
      _perfSettleUntil = performance.now() + Constants.PERF.ADAPT_WARMUP_MS;
      _fpsHistory.length = 0;
    }
  });

  // Reveal the real player ship EARLY (~65% of the menu→sim pull-back, still in MENU) so it is rendered + lit
  // behind the receding hero and the swap at the cut has no visibility pop / first-render hitch. Idempotent with
  // the GAME_STATE_CHANGE unhide that follows at MENU_START.
  eventBus.on(Events.MENU_DEPARTURE_REVEAL, () => {
    _setPlayerShipHidden(false);
    // The sim ship is revealed BEHIND the still-frame-filling hero: pack it now (belt and braces; the live dance
    // pose is applied at MENU_START's bind). Only on a NEW-GAME departure: CONTINUE's short departure never arms
    // the dance, and packing there would flash furled wings at the returning player.
    if (_danceDeparture) openingDance.applyPacked(player);
  });

  // Opening dance: arm the clock at MENU_DEPARTURE_START. t = 0 is jet-off (0.26 × the departure duration), NOT the
  // departure start (no new jet-off event; MenuScene3D's own astronaut timeline shares the figure).
  // Only the NEW-GAME departure arms it: CONTINUE fires MENU_DEPARTURE_START too (600 ms short pull-back) but lands
  // on endState instead, and the ?shot / harness policy mirrors _introRideAllowed (suppressed unless &intro=1).
  // Reduced motion never emits this event at all (straight cut). _danceDeparture latches for the reveal handler above.
  let _danceDeparture = false;
  eventBus.on(Events.MENU_DEPARTURE_START, ({ event, durationMs } = {}) => {
    _danceDeparture = (event === Events.MENU_START) && _introRideAllowed();
    if (!_danceDeparture) return;
    const durMs = Number.isFinite(durationMs) ? durationMs : Constants.OPENING_DANCE.MENU_DEPARTURE_MS;
    openingDance.start({
      t0Ms: performance.now() + Constants.OPENING_DANCE.BEAT_JETOFF * durMs,
    });
    // ONE deferred tick at jet-off: the t = 0 beat edges (latch clunk + the ship's own STOW latch) fire while the
    // state is still MENU, where the game loop's openingDance.tick site (inside the isGameplay gate) has not been
    // reached yet. Idempotent edges make a late fire harmless.
    const jetoffMs = Math.max(0, Math.round(Constants.OPENING_DANCE.BEAT_JETOFF * durMs));
    timerManager.setTimeout(() => {
      try { openingDance.tick(0); } catch (e) { console.error('[GameLoop] openingDance jet-off tick:', e); }
    }, jetoffMs, { owner: 'openingDance' });
  });
  // Reset the latch when the menu returns (a later CONTINUE departure must not pack the ship on reveal).
  if (Events.GAME_STATE_CHANGE) {
    eventBus.on(Events.GAME_STATE_CHANGE, ({ to } = {}) => {
      if (to === 'MENU') _danceDeparture = false;
    });
  }

  // Power-up FLASH mask at the menu→sim cut, ONLY for the 'partial' orientation treatment: the randomly-chosen
  // 'flyaround' treatment is already orientation-seamless and needs no mask. MenuScene3D announces the per-departure
  // mode via MENU_ORIENT_MODE. A brief blue-white "reactor ignition" surge centered on the ship, spanning the
  // handoff frame; gentler under prefers-reduced-motion.
  let _orientMode = 'partial';
  eventBus.on(Events.MENU_ORIENT_MODE, ({ mode } = {}) => { _orientMode = mode || 'partial'; });
  let _powerupFlashEl = null;
  const _triggerPowerupFlash = () => {
    if (_orientMode === 'flyaround') return;   // seamless — no mask needed
    if (diveVeil.active()) return;             // the dive's black veil covers this cut (a blue flash on it would show through the fade-up)
    if (!_powerupFlashEl) {
      _powerupFlashEl = document.createElement('div');
      _powerupFlashEl.id = 'powerup-flash';
      _powerupFlashEl.style.cssText = [
        'position:fixed', 'inset:0', 'pointer-events:none', 'z-index:9998',
        'opacity:0', 'mix-blend-mode:screen',
        'background:radial-gradient(circle at 50% 58%,' +
          ' rgba(206,228,255,0.95) 0%, rgba(120,178,255,0.42) 34%, rgba(48,96,190,0) 70%)',
      ].join(';');
      document.body.appendChild(_powerupFlashEl);
    }
    const reduced = !!(window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const peak = reduced ? 0.34 : 0.92;
    const fade = reduced ? 0.28 : 0.42;
    const el = _powerupFlashEl;
    el.style.transition = 'none';
    el.style.opacity = String(peak);
    void el.offsetHeight;            // force reflow so the peak applies before the fade
    requestAnimationFrame(() => {
      el.style.transition = `opacity ${fade}s ease-out`;
      el.style.opacity = '0';
    });
  };
  eventBus.on(Events.MENU_START, _triggerPowerupFlash);
  eventBus.on(Events.MENU_CONTINUE, _triggerPowerupFlash);

  // iPad web-app (Ipad.md §3): viewport truth lives in visualViewport: bar swipes and the home-screen container
  // resize it without a window resize event, so BOTH sources are wired. onResize renders synchronously (~2–3 ms
  // GPU, see its comment), and one rotation gesture fires both sources, so the size-key guard makes each effective
  // size change pay exactly once.
  let _lastResizeKey = '';
  const _resizeDeduped = () => {
    const vv = window.visualViewport;
    const key = `${window.innerWidth}x${window.innerHeight}` +
      (vv ? `|${Math.round(vv.width)}x${Math.round(vv.height)}@${vv.scale}` : '');
    if (key === _lastResizeKey) return;
    _lastResizeKey = key;
    onResize();
  };
  window.addEventListener('resize', _resizeDeduped);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', _resizeDeduped);
  }

  // --- Pause the render loop on a hidden tab (saves CPU/GPU, prevents a dt-spike on resume) and stop looping audio ---
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      // §12.12 Newly hidden: silence loops AND suspend the AudioContext (_syncAudioCtxState suspends it since
      // _shouldAudioRun()→false when hidden).
      if (audioSystem) {
        if (typeof audioSystem.stopThrusterHum === 'function') audioSystem.stopThrusterHum();
        if (typeof audioSystem.stopDeltaVAlarm === 'function') audioSystem.stopDeltaVAlarm();
        if (typeof audioSystem.stopAmbientLoop === 'function') audioSystem.stopAmbientLoop();
        if (typeof audioSystem.stopLassoWireWhistle === 'function') audioSystem.stopLassoWireWhistle();
        if (typeof audioSystem.stopAlignmentTone === 'function') audioSystem.stopAlignmentTone();
        if (typeof audioSystem._stopNetLoops === 'function') audioSystem._stopNetLoops();   // mother net whistle + winch
      }
      _syncAudioCtxState();
      onboardingDirector?.setFrozen(true);   // tutorial timers stop with the sim
      if (focusPauseCard.onBlur()) _windowBlurred = true;   // card up: the sim stays frozen on return
    } else {
      // Newly visible: reset the last-frame timer so next dt is small.
      const now = performance.now();
      lastTime = now;
      focusPauseCard.onVisible();
      onboardingDirector?.setFrozen(_windowBlurred);
      _syncAudioCtxState();   // resumes ctx if state policy says so
      if (_menuFrozen) _wakeMenuFreeze();   // a frozen menu wakes both loops when the tab is seen again
      _flushScheduledFrame(); // wakes loop (gameLoop's hidden early-return skipped scheduling the next rAF)
    }
  });

  // §14.1 Window blur/focus: pause the sim when the user Cmd-Tabs to another macOS application. `visibilitychange`
  // does NOT fire then (the tab is still on-screen, document.hidden stays false). The `document.hasFocus()`
  // cross-check filters false positives from DevTools gaining focus, iframe focus, or child-popup focus: the
  // *window* receives `blur` but `document.hasFocus()` often stays true because focus moved within the same
  // browsing context.
  // NOTE: window.blur is not stub-able in the Node test runner (jsdom lacks the Page Visibility / Focus APIs);
  // manual browser testing required. See §14.1 in archive/GPU_PROFILING_REPORT.md.
  window.addEventListener('blur', () => {
    if (document.hasFocus()) return;
    _windowBlurred = true;
    focusPauseCard.onBlur();
    onboardingDirector?.setFrozen(true);   // tutorial timers stop with the sim
    if (audioSystem) {
      if (typeof audioSystem.stopThrusterHum === 'function') audioSystem.stopThrusterHum();
      if (typeof audioSystem.stopDeltaVAlarm === 'function') audioSystem.stopDeltaVAlarm();
      if (typeof audioSystem.stopAmbientLoop === 'function') audioSystem.stopAmbientLoop();
      if (typeof audioSystem.stopLassoWireWhistle === 'function') audioSystem.stopLassoWireWhistle();
      if (typeof audioSystem.stopAlignmentTone === 'function') audioSystem.stopAlignmentTone();
      if (typeof audioSystem._stopNetLoops === 'function') audioSystem._stopNetLoops();   // mother net whistle + winch
    }
    _syncAudioCtxState();
    // Do NOT call _setHudHidden(true): when the user alt-tabs back the HUD should still be visible (only hide on
    // actual ESC pause).
    _flushScheduledFrame(); // reschedule at throttled 5 Hz interval
  });
  window.addEventListener('focus', () => {
    if (focusPauseCard.onFocus()) return;   // card up: stays frozen until the player's first input
    _windowBlurred = false;
    onboardingDirector?.setFrozen(document.hidden);
    const now = performance.now();
    lastTime = now;
    _syncAudioCtxState();
    _flushScheduledFrame();
  });

  // Boost sources for the adaptive frame schedule (FrameSched): any pointer / touch / wheel / key input returns the
  // loop to native refresh for PERF.BOOST_MS (HOLD_BOOST_MS under an open drawer). Capture-phase + passive: sees
  // every input regardless of target/preventDefault, costs one timestamp write. Hover changes ride the pointermove
  // note; pane slides and purchases are noted below (the pane edge in _syncWorkbenchPanes, UPGRADE_PURCHASED here:
  // a card click is already a pointerdown, the event covers keyboard/queued purchases).
  for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart']) {
    window.addEventListener(ev, _noteRealInput, { capture: true, passive: true });
  }
  eventBus.on(Events.UPGRADE_PURCHASED, _noteSchedInput);

  // Shared-iPad show mode (owner 2026-10-28; DECISIONS "shared iPad"): after 60 s without a touch, "Still playing?" -> New player
  // wipes the per-player keys and reloads. The clock only runs while show mode is on. It is fed by the capture-phase
  // listener above (`_noteRealInput`), ticks on its own timer (a paused loop schedules no frames), and holds while a trip,
  // a daughter's reel or flight plays itself out (`isHeldByAutoPlay`).
  _idleKit = wireStillPlaying({
    doc: document,
    getLanguage: () => settingsManager.getLanguage(),
    enabled: () => showMode.isOn() && !(_demoEndKit && _demoEndKit.isActive()),   // the end card has its own walk-away clock
    onMenu: () => gameState.currentState === GameStates.MENU,
    holds: () => isHeldByAutoPlay({
      trip: gameFlowManager.trip, cameraSystem, autopilot: autopilotSystem, arms: armManager ? armManager.arms : null,
    }),
    reset: () => resetForNewPlayer({ lockSaves: () => persistenceManager.lockForReset() }),
    pause: {
      isGameplay: () => gameState.isGameplay(),
      isPaused: () => gameFlowManager.paused === true,
      toggle: () => (inputManager ? inputManager.togglePause() : null),
    },
    idleS: idleOverrideS(devSearch(), showMode.isOn()) || undefined,   // ?idleS= (look checks), show mode only
  });
  // The 250 ms timer and the come-back tick exist only while show mode is on (off = no timer, no listener).
  wireIdleTimers({ showMode, kit: _idleKit, doc: document });
  // Demo mode: after mission 1 the game ends on a card (DemoEnd.js, ui/DemoEndCard.js). GameFlowManager arms the end at the
  // mission's last catch and emits DEMO_END when the first burn's engine swing is over; the card opens 4 s later (a CONTINUE of a
  // save already past it, or a pick that starts no burn: at once), pauses the game behind it, and
  // "Play again" is the same New player reset as above. `?idleS=N` (dev host, demo mode) scales its walk-away clock (N s, then N/3 s).
  {
    const idleOv = idleOverrideS(devSearch(), showMode.isOn());
    let demoEnd = null;
    const demoCard = new DemoEndCard({
      doc: document,
      getLanguage: () => settingsManager.getLanguage(),
      onPlayAgain: () => demoEnd.playAgain(),
      onTouch: () => demoEnd.touch(),
    });
    demoEnd = wireDemoEnd({
      bus: eventBus,
      card: demoCard,
      reset: () => resetForNewPlayer({ lockSaves: () => persistenceManager.lockForReset() }),
      getCaught: () => scoringSystem.getStats().debrisCleared,
      pause: {
        isGameplay: () => gameState.isGameplay(),
        isPaused: () => gameFlowManager.paused === true,
        toggle: () => (inputManager ? inputManager.togglePause() : null),
      },
      idleS: idleOv || undefined,
      countdownS: idleOv ? Math.max(1, idleOv / 3) : undefined,
    });
    _demoEndKit = demoEnd;
    gameFlowManager.setDemoEndCheck((missionsCompleted) => shouldEndDemo({ demoOn: showMode.isOn(), missionsCompleted }));
  }
  // Show mode: the untouched start screen freezes after 2 min (`?idleS=N` scales it to 2 x N, show mode and dev host only, §47 row 8).
  _menuFreezeS = menuFreezeS(idleOverrideS(devSearch(), showMode.isOn()));
  _menuUntouchedSince = performance.now();
  // The intro launch ceremony is a camera ride: native while it flies (the same TeachingSystem blocker signal pair).
  if (Events.LAUNCH_CEREMONY_START) eventBus.on(Events.LAUNCH_CEREMONY_START, () => { _launchCeremonyLive = true; });
  if (Events.LAUNCH_CEREMONY_COMPLETE) eventBus.on(Events.LAUNCH_CEREMONY_COMPLETE, () => { _launchCeremonyLive = false; });
  // A SKIPPED ceremony (ESC/Space/Enter/D, or the dead-arm guard) never emits COMPLETE: without this _launchCeremonyLive
  // stays true and the scheduler boosts to native for the rest of the session.
  if (Events.LAUNCH_CEREMONY_ABORT) eventBus.on(Events.LAUNCH_CEREMONY_ABORT, () => { _launchCeremonyLive = false; });

  // --- Hide loading screen ---
  // The ONE place the loading screen is dismissed: it fires only after init() has succeeded this far, so a failed
  // boot leaves the screen up and the index.html error handler can surface a failure card. The `__bootOk` flag tells
  // those handlers boot succeeded, so post-boot runtime errors don't get mistaken for a boot failure.
  if (typeof window !== 'undefined') window.__bootOk = true;
  const loadingScreen = document.getElementById('loading-screen');
  if (loadingScreen) {
    loadingScreen.classList.add('hidden');
    setTimeout(() => loadingScreen.remove(), 1500);
  }

  // --- Start in MENU state ---
  gameState.currentState = GameStates.MENU;
  gameFlowManager.transitionToState(GameStates.MENU);

  // --- Menu orbit preview: aim the live backdrop at the selected language's home corridor, and re-aim it
  // (rate-capped ramp up/down) on LANGUAGE_CHANGED. Cosmetic only: game start paths re-stage the same orbit
  // authoritatively.
  menuOrbitPreview.init({ player });

  console.log('[Space Cowboy] Engine initialized. Starting game loop…');

  // Pre-compile shaders before the first RAF to avoid first-frame stutter.
  _bootMark('renderer.compile(). START (synchronous shader compile of all materials + composer passes)');
  try {
    sceneManager.renderer.compile(sceneManager.scene, sceneManager.camera);
  } catch (e) {
    console.warn('[Perf] renderer.compile failed:', e);
  }
  _bootMark('renderer.compile(). END');

  // Perf Report overlay (?perfReport=1); attached after SceneManager + DebrisField exist so refs are live.
  if (Constants.DEBUG && Constants.DEBUG.PERF_REPORT_OVERLAY) {
    try {
      const boot = captureBootInfo({
        sceneManager,
        avifSupported: isAvifSupported(),
        initialTierReason: (() => {
          try {
            const p = new URLSearchParams(devSearch(window.location));
            return p.get('tier') ? 'url-override' : 'capability-detect';
          } catch (_e) { return 'capability-detect'; }
        })(),
      });
      console.info('[PerfReport] boot snapshot:', boot);
      perfReportOverlay.attach({
        sceneManager,
        debrisField,
        fpsHistory: _fpsHistory,
      }, boot);
    } catch (e) {
      console.warn('[PerfReport] overlay attach failed:', e);
    }
  }

  // GPU profiling: wire [`AutoProfileSweep`](js/systems/AutoProfileSweep.js) when `?autoProfile=1`. Auto-starts after
  // a 5 s settle so the user can reach ORBITAL_VIEW first; a global re-trigger allows a re-run in another state.
  if (profileFlags.autoProfile) {
    try {
      const sweep = new AutoProfileSweep({
        sceneManager,
        earth,
        gameState: _gameStateRefForProfile,
      });
      // Global trigger — call this from DevTools after switching game state.
      window.startAutoProfile = () => {
        sweep.start().catch((e) => console.error('[AutoProfile] start() rejected:', e));
      };
      console.info('[AutoProfile] ready. Auto-starting in 5 s. To re-run later: call window.startAutoProfile() from DevTools (e.g. after entering ORBITAL_VIEW).');
      setTimeout(() => { window.startAutoProfile(); }, 5000);
    } catch (e) {
      console.warn('[AutoProfile] init failed:', e);
    }
  }

  // ── Flick-trace recorder (?trace=1): read-only gesture instrument, docs/ladder/07-flick-tuning.md ──
  if (new URLSearchParams(devSearch(window.location)).get('trace') === '1') {
    import('./dev/FlickTraceRecorder.js')
      .then(({ FlickTraceRecorder }) => { new FlickTraceRecorder({ probe: ladderController }).start(); })   // publishes window.__FLICK_TRACE
      .catch((e) => console.warn('[FlickTrace] init failed:', e));
  }

  // --- Net-visual screenshot loop ---
  // Dev-only, gated by `?shot=1` or `?shotauto=1` — the ONE shared predicate
  // (js/core/DevShotGate.js), which also flips on `preserveDrawingBuffer` in SceneManager. Lets an agent read back
  // the exact #game-canvas pixels — no screen-recording permission, no foreground window, no pause overlay.
  //
  //   window.__netPause(true|false) → freeze / resume the current frame
  //   window.__netShot('name')      → download ~/Downloads/netshot-<name>-<ts>.png
  //   window.__netAuto(true|false)  → auto-capture at each net FSM key beat
  //
  // Auto-capture (on by default with `?shotauto=1`, or `__netAuto(true)`) snaps a frame at the net's ceremony beats
  // (fired / envelop / brake / cinch / captured / reel / berth / reelin / secured) for BOTH the Mother (lasso:*)
  // and Daughter (net:*). Files: netshot-auto-<beat>-<ts>.png.
  try {
    if (devShotGate.requested) {
      const _netCapture = (name) => {
        const cv = document.getElementById('game-canvas');
        if (!cv) { console.error('[netShot] #game-canvas not found'); return; }
        // preserveDrawingBuffer (set by the same DevShotGate predicate) keeps the last frame readable while paused.
        // The frame's alpha is 0 in most pixels (the composer writes colour without alpha), so a direct toDataURL()
        // yields a *transparent* PNG shown as white — composite onto opaque black first.
        const flat = document.createElement('canvas');
        flat.width = cv.width;
        flat.height = cv.height;
        const ctx = flat.getContext('2d');
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, flat.width, flat.height);
        ctx.drawImage(cv, 0, 0);
        const url = flat.toDataURL('image/png');
        if (url.length < 1000) {
          console.warn('[netShot] canvas read-back looks empty — is ?shot=1 or ?shotauto=1 set and a frame rendered?');
        }
        const safe = String(name || 'frame').replace(/[^a-z0-9_-]/gi, '');
        const ts = new Date().toISOString().replace(/[:.]/g, '-');
        const a = document.createElement('a');
        a.href = url;
        a.download = `netshot-${safe}-${ts}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        console.info(`[netShot] saved ${a.download}`);
        return a.download;
      };

      window.__netPause = (val) => {
        const next = (val === undefined) ? !gameFlowManager.paused : !!val;
        gameFlowManager.paused = next;
        if (!next) {   // resume only: pausing shows no card (dev hook for net screenshots)
          lastTime = performance.now();
          eventBus.emit(Events.PAUSE_RESUME);
        }
        return next;
      };
      window.__netShot = _netCapture;
      window.__overridePane = overridePane;   // SAFETY OVERRIDE panel (its black veil #hud-override-veil is a DOM element, never the black-screen bug class — BLACK_SCREEN_TRIAGE.md)
      window.__hudReboot = hudReboot;         // systems reboot (HudReboot.js) — a ?shot boot builds no veil by law, so the witness drives play() directly

      // ── Inspection camera hook ──
      //   window.__scbInspect(thetaDeg, phiDeg, distM)
      //     → ORBIT view at the given orbit angles + camera-ship distance in metres; engages the zoom-inspection
      //       sub-state when distM < 12 via the normal Schmitt trigger (vignette/FOV/callouts follow the real path).
      //   window.__scbInspectView(distM)
      //     → discrete INSPECTION view at the given distance.
      //
      //   BOTH THROW WHILE THE ZOOM LADDER IS ENGAGED. The ladder is the highest-priority camera driver —
      //   CameraSystem's "Zoom Ladder override (S2)" branch bypasses the normal view path — so the orbit/inspection
      //   fields these hooks write are never read again. A silent no-op there once left every screenshot at the
      //   wrong distance. They THROW (not return an error) because callers discard return values
      //   (`await page.evaluate(() => window.__scbInspect(...))`); a throw crosses page.evaluate as a rejected
      //   promise and fails the harness process.
      //   Harness scripts aim through scripts/visual-ab/camera-aim.mjs, which drives __scbInspectAxis and CHECKS
      //   the result against __scbCamPose() — a measured camera-to-ship distance, not an echo.
      // Distances map to callout bands: SYSTEM ≥ 9 m, PART 5.5–8 m, COMPONENT < 5.5 m (BAND in ui/MotherCallouts.js).
      const _camHookRefusal = (hook, code, why) => {
        const floor = (window.__ladder && window.__ladder.currentFloor) ? window.__ladder.currentFloor() : null;
        const err = new Error(`[scb] ${hook} refused (${code}, floor ${floor}): ${why}`);
        err.code = code;
        err.hook = hook;
        err.hint = 'scripts/visual-ab/camera-aim.mjs aimCamera()';
        err.floor = floor;
        return err;
      };
      const _ladderRefusesCamHook = (hook) => {
        const lc = cameraSystem && cameraSystem._ladderCam;
        if (!lc || !lc.active) return;
        throw _camHookRefusal(hook, 'ladder-engaged',
          'the zoom ladder overrides the orbit/inspection camera every frame, so this call would be '
          + 'silently discarded and any screenshot would be taken at whatever distance the ladder '
          + 'chose. Use __scbInspectAxis(dir, distM).');
      };
      window.__scbInspect = (thetaDeg = 0, phiDeg = 90, distM = 10) => {
        if (!cameraSystem) return 'no cameraSystem';
        _ladderRefusesCamHook('__scbInspect');
        cameraSystem.setView('ORBIT');
        const o = cameraSystem.orbit;
        o.theta = degToRad(thetaDeg);
        o.phi = degToRad(phiDeg);
        o.distance = distM * 1e-5;
        o.velocityTheta = 0;
        o.velocityPhi = 0;
        cameraSystem._evaluateInspectZoom();
        return { view: cameraSystem.currentView, inspectActive: o.inspectActive, distM };
      };
      window.__scbInspectView = (distM = 7) => {
        if (!cameraSystem) return 'no cameraSystem';
        _ladderRefusesCamHook('__scbInspectView');
        cameraSystem.setView('INSPECTION');
        cameraSystem.inspection.distance = distM * 1e-5;
        return { view: cameraSystem.currentView, distM };
      };

      // ── Axis-aim hook ──
      //   window.__scbInspectAxis(dir, distM)
      //     dir: 'fore'|'aft'|'port'|'starboard'|'up'|'down' or a ship-frame [x,y,z] direction the camera sits on
      //     (e.g. [1, 0.6, 0.9] = starboard-high-fore quarter). Model-truth regardless of the ship's LVLH attitude
      //     (NOT deterministic across runs — scripts/visual-ab/capture.mjs), which is why __scbInspect's raw theta
      //     cannot aim at "the nose". Ladder off → writes the legacy orbit. Ladder engaged → writes the
      //     ship-anchored ladder pose (lc.local) and pins the distance.
      //     dir may also be { thetaDeg, phiDeg }: the legacy __scbInspect angles (LVLH frame — phi from the radial
      //     pole, theta round it from ahead toward lateral, _computeOrbit's convention).
      //   REFUSES (throws) wherever its own write would be discarded (DECISIONS.md "must fail loudly"):
      //     • ladder on an EARTH-anchored floor: the orbit fallback below would write fields the ladder never reads;
      //     • ladder mid-ride: the ride lerp overwrites curDistU every frame until it lands
      //       (CameraSystem._updateLadderCamera).
      //   window.__scbCamPose() — the read-back: the MEASURED camera-to-ship distance plus which driver owns the
      //     camera. Check this; a hook reporting what it wrote is not a measurement.
      //   window.__THREE — the module namespace, for the harness truth log (project a mesh's world position to screen).
      window.__THREE = THREE;
      window.__scbInspectAxis = (dir = 'fore', distM = 3) => {
        if (!cameraSystem || !player) return 'no cameraSystem/player';
        const lc = cameraSystem._ladderCam;
        if (lc && lc.active && lc.anchor !== 'ship') {
          throw _camHookRefusal('__scbInspectAxis', 'ladder-earth-anchored',
            `the ladder is on an Earth-anchored floor (anchor '${lc.anchor}'), which ignores the ship `
            + 'pose this hook writes. Jump to a ship floor first (window.__ladder.jump({ toFloor })).');
        }
        if (lc && lc.active && lc.riding) {
          throw _camHookRefusal('__scbInspectAxis', 'ladder-riding',
            'a ladder ride is in flight and overwrites the camera distance every frame until it lands. '
            + 'Wait for !window.__ladder.isRiding() first.');
        }
        let worldDir;                                        // anchor → camera unit direction (world)
        if (dir && typeof dir === 'object' && !Array.isArray(dir)) {
          const th = degToRad(dir.thetaDeg ?? 0);
          const ph = Math.min(Math.PI - 0.1, Math.max(0.1, degToRad(dir.phiDeg ?? 90))); // _computeOrbit's gimbal clamp
          worldDir = new THREE.Vector3()
            .addScaledVector(cameraSystem._lvlhRadial, Math.cos(ph))
            .addScaledVector(cameraSystem._lvlhForward, Math.sin(ph) * Math.cos(th))
            .addScaledVector(cameraSystem._lvlhLateral, Math.sin(ph) * Math.sin(th))
            .normalize();
        } else {
          const AX = { fore: [0, 0, 1], aft: [0, 0, -1], starboard: [1, 0, 0], port: [-1, 0, 0], up: [0, 1, 0], down: [0, -1, 0] };
          const local = new THREE.Vector3(...(Array.isArray(dir) ? dir : (AX[dir] || AX.fore))).normalize();
          const q = new THREE.Quaternion(); player.getWorldQuaternion(q);
          worldDir = local.applyQuaternion(q);
        }
        if (lc && lc.active) {
          cameraSystem._ladderWorldToLocal(worldDir, lc.local);   // (r,t,n) on the live orbital frame
          lc.localSeeded = true;
          lc.curDistU = lc.targetDistU = distM * 1e-5;
          return { mode: 'ladder', floor: window.__ladder && window.__ladder.currentFloor(), distM };
        }
        const { theta, phi } = cameraSystem.solveOrbitAnglesForDirection(worldDir.clone().negate()); // offset̂ = −dir
        cameraSystem.setView('ORBIT');
        const o = cameraSystem.orbit;
        o.theta = theta; o.phi = Math.min(Math.PI - 0.1, Math.max(0.1, phi)); o.distance = distM * 1e-5;
        o.velocityTheta = 0; o.velocityPhi = 0;
        cameraSystem._evaluateInspectZoom();
        return { mode: 'orbit', theta, phi, distM };
      };
      window.__scbCamPose = () => {
        if (!cameraSystem || !player) return null;
        const cam = cameraSystem.camera;
        const lc = cameraSystem._ladderCam;
        const ladder = !!(lc && lc.active);
        const shipPos = player.getWorldPosition(new THREE.Vector3());
        const camPos = cam.getWorldPosition(new THREE.Vector3());
        const off = camPos.clone().sub(shipPos).normalize();   // ship → camera, in __scbInspect's LVLH angles
        return {
          driver: ladder ? 'ladder' : 'view',
          // Flag on but not yet engaged = the ladder is ABOUT to take the camera (it engages on its next update once
          // gameplay starts); an aim written in that window is discarded a frame later.
          ladderEnabled: !!(Constants.LADDER && Constants.LADDER.ENABLED),
          view: cameraSystem.currentView,
          floor: (ladder && window.__ladder) ? window.__ladder.currentFloor() : null,
          anchor: ladder ? lc.anchor : null,
          riding: ladder ? !!lc.riding : false,
          distM: camPos.distanceTo(shipPos) * 1e5,   // MEASURED, 1 u = 100 km
          phiDeg: radToDeg(Math.acos(Math.max(-1, Math.min(1, off.dot(cameraSystem._lvlhRadial))))),
          thetaDeg: radToDeg(Math.atan2(off.dot(cameraSystem._lvlhLateral), off.dot(cameraSystem._lvlhForward))),
          fov: cam.fov,
        };
      };

      // ── Flower portrait hook ──
      //   window.__scbFlower(pairs)   → install aft-flower pair A (≥1) / pairs A+B (≥2) through the SAME
      //     applyUpgrade effect path a shop purchase drives, then report getFlowerStatus().
      //   window.__scbFlowerPose(p, opts) → drive the slew latch to a named ladder pose ('STOW' | 'PARK' | 'CARGO').
      //     'LAUNCH' (the fore-folded fairing pose) is refused from orbit unless the caller passes { force: true } —
      //     the dev-only override the frames harness uses; no production path arms it.
      //   window.__scbLaunchConfig(on) → the whole ship in its launch configuration (ROSA furled, docked struts to
      //     α 0 in their channels, flower LAUNCH) in one call; `false` restores what `true` recorded and releases
      //     the flower to STOW through the ordinary release path (the lock clears at 90°).
      window.__scbFlower = (pairs = 2) => {
        if (!player) return 'no player';
        if (pairs >= 1) player.applyUpgrade({ effect: 'flowerPairA', value: 1 });
        if (pairs >= 2) player.applyUpgrade({ effect: 'flowerPairB', value: 1 });
        return player.getFlowerStatus();
      };
      window.__scbFlowerPose = (pose = 'CARGO', opts = undefined) => {
        if (!player) return 'no player';
        const o = (pose === 'LAUNCH' && opts && opts.force === true) ? { force: true } : undefined;
        return { target: player.setFlowerPose(pose, o), status: player.getFlowerStatus() };
      };
      window.__scbLaunchConfig = (on = true) => {
        if (!player) return 'no player';
        const am = player.armManager || armManager;
        const docked = (am && am.arms ? am.arms : []).filter((a) => a && a.state === 'DOCKED');
        if (on) {
          window.__scbLaunchConfigPrev = {
            rosaManual: player._rosaManualControl,
            rosaTarget: player._rosaFurlTarget,
            alphas: docked.map((a) => (a._strutTargetAlpha ?? (a.getAimAlpha ? a.getAimAlpha() : 0))),
          };
          player._rosaManualControl = true;      // furl the coils (the launch state)
          player._rosaFurlTarget = 0;
          for (const a of docked) a._strutTargetAlpha = 0;   // daughters into their channels
          const target = player.setFlowerPose('LAUNCH', { force: true });
          return { on: true, struts: docked.length, flower: target, status: player.getFlowerStatus() };
        }
        const prev = window.__scbLaunchConfigPrev;
        if (prev) {
          player._rosaManualControl = prev.rosaManual;
          player._rosaFurlTarget = prev.rosaTarget;
          docked.forEach((a, i) => { if (prev.alphas[i] !== undefined) a._strutTargetAlpha = prev.alphas[i]; });
        } else {
          player._rosaManualControl = false;
          player._rosaFurlTarget = 1.0;
        }
        // The release back to the orbit rest (CLOSED per DECISIONS §15 row 4): the lock clears at the 0° rest.
        const target = player.setFlowerPose(Constants.THERMAL.FLOWER.REST_POSE || 'STOW');
        return { on: false, struts: docked.length, flower: target, status: player.getFlowerStatus() };
      };

      // ── Sky-pose hook ──
      //   window.__scbSkyPose(target, distM)
      //     → ORBIT view centred on a fixed patch of sky. `target` is either { ra, dec } (RA hours, Dec degrees)
      //       or a figure name like 'CYGNUS' (averages that figure's star directions and normalizes). Unlike
      //       __scbInspect's raw theta/phi (in the ship's rotating LVLH frame), this points at a fixed patch of sky
      //       regardless of where the ship is in its orbit.
      //     Returns the solved { theta, phi } plus an `occluded` flag — true when the target's angle to the
      //     Earth-centre direction is inside the limb angle (a figure behind Earth is physics, not a tooling failure).
      window.__scbSkyPose = (target, distM = 60) => {
        if (!cameraSystem) return 'no cameraSystem';
        const R = Constants.STAR_SPHERE_RADIUS;
        // Resolve the target to a unit world-space sky direction via Starfield's raDec2xyz (one basis convention).
        let dir;
        if (typeof target === 'string') {
          const fig = CONSTELLATION_FIGURES.find((f) => f.name === target.toUpperCase());
          if (!fig) return { error: `unknown figure "${target}"` };
          dir = new THREE.Vector3();
          for (const name of fig.stars) {
            const s = BRIGHT_STARS[name];
            dir.add(raDec2xyz(s.ra, s.dec, R));
          }
          dir.normalize();
        } else if (target && typeof target.ra === 'number' && typeof target.dec === 'number') {
          dir = raDec2xyz(target.ra, target.dec, R).normalize();
        } else {
          return { error: 'target must be { ra, dec } or a figure name' };
        }

        // Solve the orbit angles that centre `dir` and write them as __scbInspect does. The basis must be current
        // (update() caches it every frame).
        const { theta, phi } = cameraSystem.solveOrbitAnglesForDirection(dir);
        cameraSystem.setView('ORBIT');
        const o = cameraSystem.orbit;
        o.theta = theta;
        o.phi = phi;
        o.distance = distM * 1e-5;
        o.velocityTheta = 0;
        o.velocityPhi = 0;

        // Occlusion: is the target inside the Earth limb as seen from the camera? Reuses _limbFadeFactor's
        // geometry (0 = fully inside the limb, 1 = clear). The star's world position includes the shell group's
        // offset: (0,0,0) world-fixed (shipped), or the camera pose while the ladder's F6/F7 follow mode is on
        // (Starfield.setFollowCamera) — without the add, this hook desyncs from the followed shell.
        let occluded = false;
        const cam = cameraSystem.camera;
        if (cam && starfield) {
          const worldPos = dir.clone().multiplyScalar(R).add(starfield.group.position);
          occluded = starfield._limbFadeFactor(worldPos, cam) === 0;
        }
        return { theta, phi, occluded };
      };

      // Renderer info snapshot for the sky perf baseline: draw calls / points / triangles, read at HIGH and LOW.
      window.__scbRendererInfo = () => {
        if (!sceneManager || !sceneManager.renderer) return null;
        const r = sceneManager.renderer.info.render;
        return { calls: r.calls, points: r.points, triangles: r.triangles, lines: r.lines };
      };
      // Whole-frame draw calls for the "≤ +12 draw calls" gate. renderer.info auto-resets at EVERY
      // renderer.render(), and the composer runs several passes per frame, so __scbRendererInfo() read between
      // frames sees only the LAST pass. __scbDrawCalls() arms a one-frame meter in the game loop: autoReset off +
      // info.reset() right before sceneManager.render(), a read right after it, autoReset restored — one Promise
      // per call, resolving { calls, triangles, points, lines } for ONE complete composer frame (null when nothing renders).
      window.__scbDrawCalls = () => new Promise((resolve) => {
        if (!sceneManager || !sceneManager.renderer) { resolve(null); return; }
        const r = sceneManager.renderer;
        _shotDrawMeter = {
          before() { r.info.autoReset = false; r.info.reset(); },
          after() {
            const i = r.info.render;
            if (i.calls === 0) return;   // paint skipped this tick — stay armed for a real frame
            const out = { calls: i.calls, triangles: i.triangles, points: i.points, lines: i.lines };
            r.info.autoReset = true;
            _shotDrawMeter = null;
            resolve(out);
          },
        };
      });
      // Raw handle for the perf harness (it controls info.autoReset for per-frame totals across composer passes).
      window.__scbSceneManager = () => sceneManager;
      // The camera system (dev host + ?shot): a probe aims the floor-4 globe view (`_ladderCam.dir`, `curDistU`) at a place on Earth (Sky 32 B).
      window.__scbCameraSystem = () => cameraSystem;
      window.__scbEarth = () => earth;   // the probe reads Earth's sun direction (`sunDirection`, the uniform's value) and turn (`group.rotation.y`)
      // Ion start-up (DECISIONS §37 row 7) - CAPTURE ONLY: starts the trip's burn from a loaded game so a witness can film
      // the four engines lighting (frames every 0.5 s). The flat trip by default; `{ field: true }` flies the nearest
      // reachable field instead. Either way the arrival callback starts NO mission. Returns
      // `{ begun, phase }` (phase 'wait' until the next frame starts the burn: the daughters are home) or `{ begun: false, why }`.
      // `{ read: true }` starts nothing and returns the lighting stage's state `{ phase, elapsedS, ionS, lighting, glow: the four glow levels, camera, comms: the store's last three lines, panel: what the panel has waiting / on screen }`.
      // `{ comms: true }` first ends the tutorial's comms silence (tier 3), so the trip line shows in the panel
      // as at the end of a real mission; a fresh capture game is at tier 0, which hides every non-tutorial line.
      window.__scbTripBurnDemo = (opts = {}) => {
        const trip = gameFlowManager && gameFlowManager.trip;
        if (!trip) return { begun: false, why: 'no trip' };
        if (opts && opts.read) {
          const g = player && player._ionStartGlow;
          return { phase: trip._phase, elapsedS: trip._elapsedS, ionS: trip._ionS, lighting: trip.lighting(), glow: g ? g.slice() : null, camera: cameraSystem.ionStartupState(), comms: commsSystem && commsSystem.getMessages ? commsSystem.getMessages().slice(-3).map((m) => m.text) : null,
            panel: hud && hud.commsPanel && Array.isArray(hud.commsPanel._waiting) ? { waiting: hud.commsPanel._waiting.length, shown: hud.commsPanel._shown.map((m) => m.text).slice(-2), sinceShownS: Number.isFinite(hud.commsPanel._sinceShown) ? hud.commsPanel._sinceShown : null } : null };
        }
        if (trip.isActive()) return { begun: false, why: 'a trip is already active', phase: trip._phase };
        if (opts && opts.comms && commsSystem && typeof commsSystem._endTutorialSilence === 'function') commsSystem._endTutorialSilence();
        gameFlowManager._syncTripDeps();
        let field;
        if (opts && opts.field) {
          field = fieldRegistry && fieldRegistry.isOn() ? fieldRegistry.defaultNext() : null;
          if (!field) return { begun: false, why: 'no field to fly to' };
        }
        const begun = trip.begin(() => { trip.lastLeg = null; }, field ? { field } : undefined);
        return { begun: !!begun, phase: trip._phase };
      };
      // Last PART PORTRAIT render's stats: the near render's draw calls / triangles (read from renderer.info right
      // after it, before the output quad resets them), CPU-blocking ms of render + output + readback, count / nulls /
      // the last null's reason, ok, and the target size. One render per hull click, never per frame.
      window.__scbPortraitCalls = () => (sceneManager && sceneManager.getPortraitStats ? sceneManager.getPortraitStats() : null);
      // …and the last framed portrait's frame facts (part id, the `single` instance, dir, fill, fit method /
      // distance m / roll).
      window.__scbLastPortraitFrame = () => _lastPortraitFrame;

      // Project a sky direction (ra hours, dec degrees) to canvas pixels: { x, y, behind } in CSS pixels. The
      // shell-group offset keeps this honest in the ladder's F6/F7 camera-follow mode (Starfield.setFollowCamera);
      // world-fixed (shipped) the group sits at the origin and the add is a no-op.
      window.__scbProject = (ra, dec) => {
        const cam = cameraSystem && cameraSystem.camera;
        if (!cam) return null;
        const v = raDec2xyz(ra, dec, Constants.STAR_SPHERE_RADIUS)
          .add(starfield.group.position)
          .project(cam);
        const cv = document.getElementById('game-canvas');
        return {
          x: (v.x * 0.5 + 0.5) * cv.width,
          y: (-v.y * 0.5 + 0.5) * cv.height,
          behind: v.z > 1,
        };
      };

      // ── Body-info hook ──
      //   window.__scbBodyInfo()
      //     → for each of Sun / Moon / the 5 planets: world position, ra/dec (inverse of Starfield's raDec2xyz
      //       convention), live material.opacity + blending, geometry radius, angular diameter, and the projected
      //       screen x/y + px diameter. Bodies are read from SunLight's own structures (never guess object names).
      //       px/° uses the camera's *live* vertical FOV (inspect zoom and ARM_PILOT change it, so
      //       Constants.CAMERA_FOV is not safe here).
      window.__scbBodyInfo = () => {
        const cam = cameraSystem && cameraSystem.camera;
        const cv = document.getElementById('game-canvas');
        if (!cam || !cv || !sunLight) return null;
        const pxPerDeg = cv.height / cam.fov;   // live FOV — see note above
        const _v = new THREE.Vector3();
        const project = (mesh, radiusWorld) => {
          mesh.getWorldPosition(_v);
          const dist = _v.distanceTo(cam.position);
          const p = _v.clone().project(cam);
          // Inverse of raDec2xyz: +Y north, RA 0 at +X, Z negated.
          const dir = _v.clone().normalize();
          const raRad = Math.atan2(-dir.z, dir.x);
          const raH = ((raRad * 12 / Math.PI) % 24 + 24) % 24;
          const decDeg = radToDeg(Math.asin(clamp(dir.y, -1, 1)));
          const angDeg = radToDeg(2 * Math.atan(radiusWorld / dist));
          return {
            x: (p.x * 0.5 + 0.5) * cv.width,
            y: (-p.y * 0.5 + 0.5) * cv.height,
            behind: p.z > 1,
            dist,
            ra: raH,
            dec: decDeg,
            angularDiameterDeg: angDeg,
            pxDiameter: angDeg * pxPerDeg,
          };
        };
        const blendingName = (b) => ({
          [THREE.NormalBlending]: 'NormalBlending',
          [THREE.AdditiveBlending]: 'AdditiveBlending',
          [THREE.CustomBlending]: 'CustomBlending',
        })[b] || String(b);
        const out = { pxPerDeg, bodies: {} };

        // Sun: glare sprite scale is the full width at distance 450 (half-extent 7.5).
        if (sunLight.sunSprite) {
          out.bodies.Sun = Object.assign(project(sunLight.sunSprite, sunLight.sunSprite.scale.x / 2), {
            opacity: sunLight.sunSprite.material.opacity,
            blending: blendingName(sunLight.sunSprite.material.blending),
            geometryRadius: sunLight.sunSprite.scale.x / 2,
            visible: sunLight.sunSprite.visible,
            kind: 'glare-sprite',
          });
        }
        // Moon: CircleGeometry(radius 5.6).
        if (sunLight.moonMesh) {
          out.bodies.Moon = Object.assign(project(sunLight.moonMesh, sunLight.moonMesh.geometry.parameters.radius), {
            opacity: sunLight._moonMaterial.uniforms
              ? sunLight._moonMaterial.uniforms.uOpacity.value   // ShaderMaterial
              : sunLight._moonMaterial.opacity,
            blending: blendingName(sunLight._moonMaterial.blending),
            geometryRadius: sunLight.moonMesh.geometry.parameters.radius,
            visible: sunLight.moonMesh.visible,
            kind: 'disc',
          });
        }
        // Planets: SunLight._planets holds { name, disc, glow, label, depthMask, deg, radius }.
        // Saturn's disc is a PlaneGeometry(planeSize²) — report the globe radius (radius) as the body's angular
        // size, and the plane half-extent as the ring span, since the two answer different questions.
        if (sunLight._planets) {
          for (const p of sunLight._planets) {
            const gp = p.disc.geometry.parameters;
            const isPlane = typeof gp.width === 'number';   // PlaneGeometry has .width, CircleGeometry has .radius
            const bodyRadius = p.radius;                    // the def's globe radius, always meaningful
            out.bodies[p.name] = Object.assign(project(p.disc, bodyRadius), {
              opacity: p.disc.material.opacity,
              blending: blendingName(p.disc.material.blending),
              geometryRadius: isPlane ? gp.width / 2 : gp.radius,
              kind: isPlane ? 'ring-plane' : 'disc',
              visible: p.disc.visible,
              // Ring span for the ring-plane bodies: the drawn rings end at ~2.27 globe radii on a texture where
              // globeR = 0.19 × size, so the visible span is ~0.86 of the plane. Report the plane's angular width;
              // the harness measures the real span from pixels.
              planeAngularWidthDeg: isPlane
                ? radToDeg(2 * Math.atan(gp.width / 2 / p.disc.position.distanceTo(cam.position)))
                : undefined,
            });
          }
        }
        return out;
      };

      // ── Moon-phase hook ──
      //   window.__scbSetMoonPhase(frac)
      //     → forces the moon's elongation so it can be captured at any phase: 0 = new (beside the sun),
      //       0.5 = full (opposite the sun). _updateMoon builds the direction from
      //       `moonAngle = sunAngle + _moonAzOffset`, so _moonAzOffset *is* the elongation; setting it to
      //       frac × 2π makes the existing dot-product phase math follow (no parallel phase variable).
      //       Returns the applied offset in degrees.
      window.__scbSetMoonPhase = (frac) => {
        if (!sunLight || typeof frac !== 'number' || !isFinite(frac)) return null;
        sunLight._moonAzOffset = frac * 2 * Math.PI;
        return { moonAzOffsetDeg: frac * 360 };
      };
      // Debug handle for click-path / layout introspection.
      window.__callouts = motherCallouts;
      // The REFIT engine handle for the witness harness (undefined on a ?ladder=0 boot — never constructed there).
      // A hosted section engine — open/close/tab live on __workbench below.
      window.__refit = refitPane;
      // The SPECS engine handle (its photo counters / current entry are what scripts/visual-ab/specs-portraits.mjs reads).
      window.__library = libraryPane;
      // The ONE workbench pane — the shell's open / close / toggle / openEntry / showPart / isOpen / widthPx
      // (undefined on a ?ladder=0 boot).
      window.__workbench = workbenchPane;
      // The help overlay, the tech library and the conjunction monitor.
      window.__codex = codexViewerUI;
      window.__hotkeyOverlay = hotkeyOverlay;
      window.__conjunction = conjunctionSystem;
      // The world-clock handle (rate 0 under HOLD — the policy witness beside window.__frameSched, which is always
      // published). ?shot-gated like every harness handle here.
      window.__timeAuthority = timeAuthority;
      window.__mapClock = mapClock;   // the map clock slider's choice (floors 4-5); the slider itself is #map-clock-slider
      // The update watcher (booted hash / check() / pending()) — always constructed (flag-independent).
      window.__updateWatch = updateWatch;
      // The controller (floor / turntable / isActive probes); the DETAIL slider (null on a ?ladder=0 boot — never
      // constructed there).
      window.__ladder = ladderController;
      window.__detailSlider = detailSlider;
      // The edge-chrome core (null on a ?ladder=0 boot); wake it with `EVAL=window.__edgeChrome.wake()`.
      window.__edgeChrome = edgeChrome;
      window.__edgeBandWake = _edgeBandWake;
      // The target colour law's live inputs (a getter — the reused object; its fields are null / 0 on a ?ladder=0 boot).
      window.__targetLaw = () => _targetLaw;
      // The alert hierarchy's state (policy, inhibit, visible, held).
      window.__alerts = () => (hud && hud.alertState ? hud.alertState() : null);
      // The HUD itself (seeds the arbiter through showNotification / showWarning; the house `__cargoPane` idiom).
      window.__hud = () => hud;
      // The typeface epoch (0 until the four faces settle, then 1) and the boot's loadFaces() answer (null / true / false).
      window.__fontEpoch = () => fontEpoch.value();
      window.__fontsOk = () => _fontsOk;
      // The CARGO pane (null on a ?ladder=0 boot — never constructed).
      window.__cargoPane = cargoPane;
      // The instruments + the voice (null on a ?ladder=0 boot).
      window.__orbitPane = orbitPane;
      window.__fmaStrip = fmaStrip;
      window.__nextPane = nextPane;
      window.__copilotVoice = copilotVoice;
      // The first-run gesture splash + its store (the splash is null unless this boot is a first run under the
      // harness policy).
      window.__gestureSplash = gestureSplash;
      window.__touchMapStore = touchMapStore;
      // Getters (the __scbSceneManager pattern): the debris field (to project a target for the tap), the input
      // manager (its PUBLIC keys map), the autopilot (the F2 Space verb).
      window.__scbDebrisField = () => debrisField;
      window.__scbRealSky = () => realSkyLayer;   // the real catalogue dots (plan sky-1116): the browser probe reads dots, picks, the card
      window.__scbInputManager = () => inputManager;
      window.__scbAutopilot = () => autopilotSystem;
      window.__touchControls = () => touchControls;   // undefined on a no-touch boot (never constructed)
      // Debug handle for SunLight — inspect bodies and (for verification) temporarily reposition an occluded body.
      // Read-only intent; mutations are the harness's responsibility.
      window.__scbSunLight = sunLight;
      // Dev host + ?shot: set the game date (Unix ms) and let it keep ticking; `__setGameDate(null)` returns to the real game date.
      // The globe, the dots and the real Sun on floors 4-5 all read this one clock. Off a dev host this block does not run.
      if (isDevHost()) window.__setGameDate = (ms) => { _devGameDateMs = (ms === null || ms === undefined) ? NaN : Number(ms); gameClock.reset(); return gameClock.dateMs(); };   // reset(): a date set while the clock still had NO date (a fresh game) would otherwise be carried on from the real time, i.e. ignored

      // ── Galactic-coordinate hook ──
      //   window.__scbGalactic(L_deg, b_deg) → { ra, dec }
      //     Converts galactic longitude/latitude (degrees) to RA/Dec using the real galactic basis (the band
      //     centerline is b=0); inverse of the basis that orients the band.
      window.__scbGalactic = (Ldeg, bdeg) => {
        const b = galacticBasis();
        const L = degToRad(Ldeg), lat = degToRad(bdeg);
        const cl = Math.cos(L) * Math.cos(lat), sl = Math.sin(L) * Math.cos(lat), sb = Math.sin(lat);
        const x = b.center.x * cl + b.e2.x * sl + b.pole.x * sb;
        const y = b.center.y * cl + b.e2.y * sl + b.pole.y * sb;
        const z = b.center.z * cl + b.e2.z * sl + b.pole.z * sb;
        // Inverse of raDec2xyz: +Y north, RA 0 at +X, Z negated.
        const ra = Math.atan2(-z, x) * 12 / Math.PI;
        const dec = radToDeg(Math.asin(clamp(y, -1, 1)));
        return { ra: ((ra % 24) + 24) % 24, dec };
      };

      // ── Deterministic auto-capture at net FSM key beats ──
      let _autoOn = devShotGate.shotautoRequested;
      const _beatsDone = new Set();   // debounce: one shot per beat per net cycle
      // Snap after the new state has had two frames to render (and a touch of settle), so the frame shows the beat.
      const _snap = (beat, delayMs = 140) => {
        if (!_autoOn || _beatsDone.has(beat)) return;
        _beatsDone.add(beat);
        setTimeout(() => {
          requestAnimationFrame(() => requestAnimationFrame(() => _netCapture(`auto-${beat}`)));
        }, delayMs);
      };
      const _resetCycle = () => { _beatsDone.clear(); };

      window.__netAuto = (on) => {
        _autoOn = (on === undefined) ? !_autoOn : !!on;
        console.info(`[netShot] auto-capture ${_autoOn ? 'ON' : 'OFF'}`);
        return _autoOn;
      };

      if (eventBus && Events) {
        // Mother (LassoSystem) — current production launch path
        if (Events.LASSO_FIRED)   eventBus.on(Events.LASSO_FIRED,   () => { _resetCycle(); _snap('fired', 550); });
        if (Events.LASSO_CONTACT) eventBus.on(Events.LASSO_CONTACT, () => _snap('contact'));
        if (Events.LASSO_CAPTURED)eventBus.on(Events.LASSO_CAPTURED,() => _snap('captured', 250));
        if (Events.LASSO_STOWED)  eventBus.on(Events.LASSO_STOWED,  () => _snap('reel', 250));
        // Daughter / unified (CaptureNet) ceremony beats
        if (Events.NET_FIRED)       eventBus.on(Events.NET_FIRED,       () => { _resetCycle(); _snap('fired', 550); });
        if (Events.NET_ENVELOP_PEAK)eventBus.on(Events.NET_ENVELOP_PEAK,() => _snap('envelop'));
        if (Events.NET_BRAKE_FIRED) eventBus.on(Events.NET_BRAKE_FIRED, () => _snap('brake'));
        if (Events.NET_CINCH_PROGRESS) eventBus.on(Events.NET_CINCH_PROGRESS, (p) => {
          if (p && typeof p.fraction === 'number' && p.fraction >= 0.85) _snap('cinch');
        });
        if (Events.NET_CATCH_SUCCESS) eventBus.on(Events.NET_CATCH_SUCCESS, () => _snap('captured', 250));
        if (Events.NET_REEL_STARTED)  eventBus.on(Events.NET_REEL_STARTED,  () => _snap('reel', 250));
        // Mother beats: the berth, reel-in end, and secured beats. NET_BERTHED fires the clunk-settle at the
        // launcher (the REEL_IN cinematic is released here, so `berth` captures its resolved pose);
        // NET_REEL_COMPLETED marks the reel-in cinematic's end. `secured` is wired to NET_BERTHED + HALF the securing
        // timer — NOT NET_CEREMONY_COMPLETE: that fires at catch time, microseconds after NET_CATCH_SUCCESS, so it
        // would make `secured` a duplicate of `captured`. Mid-hold is the truthful secured pose (catch settled at
        // the pod) with a safe margin before CATCH_PROCESSED removes it at the full BERTH_SECURE_S.
        if (Events.NET_BERTHED)         eventBus.on(Events.NET_BERTHED,         () => {
          _snap('berth', 350);
          _snap('secured', (Constants.CAPTURE_NET?.BERTH_SECURE_S ?? 4.0) * 500);
        });
        if (Events.NET_REEL_COMPLETED)  eventBus.on(Events.NET_REEL_COMPLETED,  () => _snap('reelin', 300));
      }

      // ── Deterministic whale-capture scenario ──
      //   window.__netScenario()
      //     → stages the identical mother-net capture every run: skips the intro zoom, pins a fixed rocketBody whale
      //       25 m off the nose, fires pod 0 with every capture roll overridden (cling 0 = catch, frag/strain 1 =
      //       never), so before/after screenshots compare the LOOK, not the RNG. Pair with __netAuto(true) to
      //       collect the 9 ceremony beats.
      //     Returns { ok, whaleId, mass, distanceM, podIndex } or { ok: false, reason } — guarded, never throws.
      //     Options: `__netScenario({ tumble })` where `tumble` is 'nominal' (default), 'adverse', 'off', or
      //       { kitAxis, kitDeg }: the catch's tumble attitude is pinned in the KIT frame so both live gates measure
      //       one attitude instead of a per-run draw. Read the applied pin back with `__netScenarioTumblePin()`.
      let _scenarioPinReleaseOff = null;
      let _scenarioNet = null;
      let _scenarioAimInvariant = null;
      let _scenarioTumblePin = null;
      // ── The catch's pinned tumble presets ──────────────
      // Attitudes are KIT-frame (kit −Z is the launch bearing, so X/Y lie across the bag mouth), measured over the
      // shared NetMeshKit.chordBoxPenetration export:
      //   nominal x@120° → chord 0.447 m, flat to ±10 mm per ±5°, presents 2.58 m
      //   adverse y@150° → chord 0.666 m (the box-core plateau), flat to ±1 mm
      // Never re-pick a preset by trying attitudes until a gate reads well: the pixel band and the before/after
      // comparison derive from these numbers, so a move must re-run the sweep.
      const _SCENARIO_TUMBLE_PRESETS = {
        nominal: { name: 'nominal', kitAxis: { x: 1, y: 0, z: 0 }, kitDeg: 120 },
        adverse: { name: 'adverse', kitAxis: { x: 0, y: 1, z: 0 }, kitDeg: 150 },
      };
      /** Resolve the `tumble` option: undefined ⇒ nominal, 'off'/null ⇒ no pin. */
      const _resolveScenarioTumble = (t) => {
        if (t === undefined) return _SCENARIO_TUMBLE_PRESETS.nominal;
        if (t === null || t === false || t === 'off' || t === 'none') return null;
        if (typeof t === 'string') return _SCENARIO_TUMBLE_PRESETS[t] || null;
        if (typeof t === 'object' && t.kitAxis) {
          const a = t.kitAxis;
          // Pass the numbers through UNCOERCED — `+x || 0` would turn a typo'd angle into a silent 0° pin.
          // worldTumbleForKitAttitude rejects anything non-finite, so a bad custom spec becomes "no pin" and the
          // harness fails loudly.
          return {
            name: t.name || 'custom',
            kitAxis: { x: a.x ?? a[0], y: a.y ?? a[1], z: a.z ?? a[2] },
            kitDeg: Number(t.kitDeg),
          };
        }
        return null;
      };
      // Read-back for the aim-invariant unit test.
      window.__netScenarioAimInvariant = () => _scenarioAimInvariant;
      // Read-back for the harness's provenance line and its achieved-vs-intended attitude check (null ⇒ no pin applied).
      window.__netScenarioTumblePin = () => _scenarioTumblePin;
      // ── The ship-attitude hold ─────────────
      // The tumble pin holds the CATCH's attitude exactly, but from REELING on
      // CaptureNet._applyCatchOrientation rewrites it every frame as shipQuat ⊗ _qLocal, and the ship tracks
      // PROGRADE (PlayerSatellite's rigid path rebuilds quaternion = prograde ⊗ _manualRotation from the live
      // orbital velocity each frame). As the orbit propagates at 10× world time, the ship's rotation conjugates the
      // catch away from the pin (measured 4.5–9.0° drift by end of window). The chord metric is a MAX over the seated
      // window and the berth hold's length is wall-clock/frame-rate luck (setTimeout snaps under the dt cap), so
      // without this hold the headline max was run-length-dependent. The hold latches the ship's quaternion at
      // NET_CATCH_SUCCESS (the value _qLocal is latched against at reel entry, so the catch's attitude stays EXACTLY
      // the pin in both auto-reel orderings) and overwrites the compose every frame until CATCH_PROCESSED.
      // Staging-only; zero production change.
      //   `ship` option: undefined ⇒ hold whenever a tumble pin is applied;
      //   'off'/null/false ⇒ never hold.
      //   TUMBLE off ⇒ never hold.
      const _SHIP_HOLD = { armed: false, engaged: false, everEngaged: false, quat: null };
      let _scenarioShipHoldOff = null;
      const _resolveScenarioShip = (s) => {
        if (s === undefined) return true;    // default: hold when a tumble pin applies
        if (s === null || s === false || s === 'off' || s === 'none') return false;
        return s === true || s === 'hold';
      };
      // Smooth handback: fold the held offset into _manualRotation so the next prograde compose equals the held
      // attitude and the RECENTER_RATE servo eases it back to prograde — no ~10° snap in a long-lived dev page.
      // NOTE: everEngaged is deliberately NOT cleared here — it survives disengagement so the harness's end-of-window
      // check can distinguish "held the whole window, then processed" from "never engaged" (a run that reaches
      // CATCH_PROCESSED before the drift read is a VALID held run). It resets only where no held measurement can
      // exist: re-staging, fire-refusal, and a catch MISS (all start a fresh hold lifecycle).
      const _disengageShipHold = () => {
        try {
          if (_SHIP_HOLD.engaged && _SHIP_HOLD.quat && player?._manualRotation) {
            const pg = typeof player._progradeQuat === 'function'
              ? player._progradeQuat(new THREE.Quaternion()) : null;
            if (pg) player._manualRotation.copy(pg.invert()).multiply(_SHIP_HOLD.quat);
          }
        } catch (_e) { /* dev-only handback; never break the scenario */ }
        _SHIP_HOLD.armed = false; _SHIP_HOLD.engaged = false; _SHIP_HOLD.quat = null;
      };
      // Called once per frame from gameLoop, IMMEDIATELY after player.update — the call site is load-bearing: the
      // reel/berth ticks read player.quaternion inside captureNetSystem.update later this frame, so the overwrite
      // must land after the prograde compose and before that read (an end-of-loop site would be overwritten before
      // the net ever sees it). One null-check per frame when disarmed (the freeze hooks' cost contract).
      window.__netShipHoldTick = () => {
        if (!_SHIP_HOLD.armed) return;
        try {
          if (_SHIP_HOLD.engaged && _SHIP_HOLD.quat) player.quaternion.copy(_SHIP_HOLD.quat);
        } catch (_e) { /* dev-only hold must never break the game loop */ }
      };
      // Read-back for the harness's provenance line and its engaged check.
      window.__netScenarioShipHold = () => ({
        armed: _SHIP_HOLD.armed,
        engaged: _SHIP_HOLD.engaged,
        everEngaged: _SHIP_HOLD.everEngaged,
        quat: _SHIP_HOLD.quat
          ? { x: +_SHIP_HOLD.quat.x.toFixed(6), y: +_SHIP_HOLD.quat.y.toFixed(6), z: +_SHIP_HOLD.quat.z.toFixed(6), w: +_SHIP_HOLD.quat.w.toFixed(6) }
          : null,
      });
      // Dev-only live-net accessor for scenario forensics (read-only — never mutate through it).
      window.__scbScenarioNet = () => _scenarioNet;
      // The DRAWN catch scale, decomposed from the instance matrix the pin actually wrote, beside the clamp-aware
      // SSOT read — the direct probe-vs-pixels agreement witness. On-demand pure function, no tick, no per-frame cost
      // (the __net* cost contract).
      window.__netDrawnScale = () => {
        try {
          const M = 0.00001;
          const whale = _scenarioNet?.targetDebris;
          if (!whale || whale.id == null || !debrisField) return { ok: false, reason: 'no scenario catch' };
          const lookup = debrisField._instanceLookup?.get(whale.id);
          const mesh = lookup && debrisField.instancedMeshes?.[lookup.meshKey];
          if (!mesh) return { ok: false, reason: 'no instance slot' };
          const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
          mesh.getMatrixAt(lookup.instanceIndex, m);
          m.decompose(p, q, s);
          DebrisWireframe.getGeometry(whale.type, whale.id);   // br cache (uncached ⇒ 1)
          const br = DebrisWireframe.getBoundingRadius(whale.type, whale.id) || 1;
          const probeScale = DebrisField.effectiveRenderScale(whale);
          return {
            ok: true,
            netState: _scenarioNet?.state ?? null,
            drawnScale: s.x,
            drawnRadiusM: +(s.x * br / M).toFixed(3),
            probeScale,
            probeRadiusM: +(probeScale * br / M).toFixed(3),
            agreeM: +((s.x - probeScale) * br / M).toFixed(4),
            catchRenderMin: typeof whale._catchRenderMin === 'number' ? whale._catchRenderMin : null,
          };
        } catch (e) { return { ok: false, reason: String(e) }; }
      };
      // hold-look: jump straight into "a daughter is home holding a real 3-5 m piece" (js/dev/holdScenario.js; ?shot=1 only).
      //   __holdScenario({ daughter: 1, sizeM: 4, radiatorsDeg: 146, fillOthers: null, motherTarget: null })  ->  { ok, pieces, status }
      //   __holdStatus()  ->  daughters' state / strut angle / catch size / wing-profile state, radiators' angle
      window.__holdScenario = (opts) => stageHoldScenario({
        player, armManager, debrisField, targetSelector, cameraSystem,
        isPlate: (d) => DebrisWireframe.isPlateVariant((d.id >>> 0) % (Constants.DEBRIS_FRAGMENT_VARIANTS || 7)),
      }, opts || {});
      window.__holdStatus = () => holdStatus({ player, armManager });
      //   __holdNetBlock(sizeM, deg?)  ->  what an N press at a sizeM target would be told now (deg: radiators there first, no slew)
      window.__holdNetBlock = (sizeM, deg) => netBlockFor({ player, armManager }, sizeM, deg);
      //   no console on an iPad: ?shot=1&hold=4 stages it by itself 3 s after his first key/tap once the daughters are up
      //   (&d=1 daughter, &rad=146 radiators, &att=23 her piece's attitude, &target=6 a mother-net target, &fill=1 the others hold that size)
      try {
        const q = new URLSearchParams(location.search);
        if (q.has('hold')) {
          const num = (k) => (q.has(k) && q.get(k) !== '' && Number.isFinite(+q.get(k)) ? +q.get(k) : null);
          const opts = { daughter: num('d') ?? 1, sizeM: num('hold') ?? 4, radiatorsDeg: num('rad') ?? 146, fillOthers: num('fill'), motherTarget: num('target') };
          if (num('att') !== null) opts.attSeed = num('att');
          let input = false;
          const seen = () => { input = true; };
          window.addEventListener('keydown', seen, { once: true, capture: true });
          window.addEventListener('pointerdown', seen, { once: true, capture: true });
          const t0 = performance.now();
          const tick = () => {
            let up = false;
            try { up = input && window.__holdStatus().daughters.length === 4; } catch (_) { /* sim not up yet */ }
            if (up) { setTimeout(() => console.log('[hold-look] staged', window.__holdScenario(opts)), 3000); return; }
            if (performance.now() - t0 < 600000) setTimeout(tick, 500);
          };
          tick();
        }
      } catch (e) { console.warn('[hold-look] auto-stage failed', e); }
      window.__netScenario = (opts) => {
        try {
          if (!player || !debrisField || !cameraSystem) return { ok: false, reason: 'sim not up' };
          const list = debrisField.debrisList || [];
          if (!list.length) return { ok: false, reason: 'debris field empty' };

          // `subject` option: 'whale' (default) = the ~2 m cubesat staging below, byte-identical (the regression
          // subject every recorded gate ran against). 'fragment' = the owner's REAL catch class: a live welcome-field
          // icosahedron fragment, sub-metre logical size, real fragment mass, and — deliberately — NO
          // `_catchRenderMin` freeze: the production readability floor (CN.MOTHER_CATCH_MIN_RENDER_M ramp from reel
          // entry) is part of the look under diagnosis (the "geometric ball" IS the floored icosahedron).
          // Everything else (25 m prograde pin, aimed fire, roll overrides, tumble pin, ship hold) is shared so the
          // two subjects differ ONLY in the catch.
          const subject = (opts && opts.subject === 'fragment') ? 'fragment' : 'whale';

          // 1. The intro zoom eases over real dt — kill it so framing is fixed.
          cameraSystem.skipIntroZoom?.();

          // 2. Pick the whale deterministically from the LIVE welcome cluster.
          //    On mission 1 DebrisField's enforcement pass (blanket hide + distance cull) kills every piece that is
          //    not `welcomeSpawn` — `alive = false`, `tracked = false`, instance scaled to zero. A naive
          //    `find(type === 'rocketBody')` therefore returns a CORPSE: dead pieces are skipped by the update loop,
          //    so their `_scenePosition` freezes (5817 km out, drifting at the ship's own 7.7 km/s) and the net has
          //    nothing to fly at (pre-flight range refusal: no envelop/brake/cinch beats). Restrict to live welcome
          //    pieces, prefer a rocketBody, else take the heaviest and raise its mass to whale grade.
          //    `_meshKey` is still NEVER reassigned (see Traps) — only mass, which MOTHER_MIN_MASS gates on.
          const live = list.filter(d => d && d.alive && d.welcomeSpawn);
          let whale;
          if (subject === 'fragment') {
            // The welcome cluster is mostly `fragment` rows (#1–#6), so a live pick always exists on mission 1.
            // Prefer a CHUNK variant — the plate variants are flat shards, and the diagnosis under repro
            // ("geometric ball") is the icosahedron BODY read.
            // Deterministic: first match in list order, same idiom as the
            // whale's find().
            const NV = Constants.DEBRIS_FRAGMENT_VARIANTS || 7;
            const frags = live.filter(d => d.type === 'fragment');
            whale = frags.find(d => !DebrisWireframe.isPlateVariant((d.id >>> 0) % NV)) || frags[0];
          } else {
            whale = live.find(d => d.type === 'rocketBody')
              || live.slice().sort((a, b) => (b.mass || 0) - (a.mass || 0))[0];
          }
          if (!whale) return { ok: false, reason: 'no live welcome-field debris (mission-1 enforcement hides catalog pieces)' };

          // 3. Fixed silhouette + physics. sizeMeter is NOT the rendered size: the renderer scales the instance
          //    by sceneSize, and the rendered extent is renderScale × DebrisWireframe.getBoundingRadius(type, id).
          //    Derive the size from a DESIRED RENDERED RADIUS, then raise it to CN.MOTHER_CATCH_MIN_RENDER_M so
          //    the net-held readability clamp (DebrisField._updateInstanceTransform) is a no-op and the catch
          //    cannot pop 1.5× larger at the CAPTURED transition.
          //    600 kg clears the 500 kg whale threshold (MOTHER_MIN_MASS), ~12% of the LARGE net's 5000 kg
          //    rating so the strain roll never arms; oversize_aspect is safe (presentedWidthForApproach reads
          //    lengthM/sizeMeter — 2.0 m ≪ the 8 m DIAMETER). Scenario-only knock-ons: the berth standoff is
          //    2.0 m (not 4.5 m) and the HUD target panel / ToolOdds / ToolRecommender see a 2.0 m target.
          if (subject === 'fragment') {
            // Production-faithful on purpose, the OPPOSITE of the whale branch below:
            //   • 0.5 m logical size — the owner's 0.3–0.6 m band; rendered radius = 0.5 × br(variant) ≈ 0.5–0.65 m.
            //   • 2 kg — the real fragment mass band (0.01–5 kg), so the collar digestion runs the digestSpanS
            //     FLOOR (60 game-s ≈ 6 wall-s) and the filmstrip can include the whole chop/feed tail inside CAP_MS.
            //   • NO `_catchRenderMin` freeze and NO mass raise — the production readability floor
            //     (CN.MOTHER_CATCH_MIN_RENDER_M ramp from reel entry, CaptureNet._catchFloorScale) and the real
            //     small-catch arithmetic ARE the look under diagnosis.
            whale.mass = 2;
            DebrisField.setDebrisSize(whale, 0.5);
            whale.brittleness = 0.3;
          } else {
          whale.mass = 600;
          // Freeze the staged whale's `_catchRenderMin` at 0 — swallow the per-frame floor writes from the
          // reel/berth ticks. The production floor (a rendered-radius floor in metres) is a READABILITY aid
          // that deliberately draws a sub-floor held catch larger than physics and fattens the bag's contents
          // box to match (CaptureNetVisual reads the clamp-aware effectiveRenderScale). This scenario's
          // measurement subject is the opposite contract (SCALE-GATE + popFactor ≈ 1.00: the rendered whale
          // IS the whale physics believes in); without the freeze the floor fires (rendered radius
          // 1.522 → 2.000 m, popFactor 1.314). A per-frame zeroing tick CANNOT work — the reel/berth ticks
          // rewrite the field later the same frame, before the visual's floor read. Freezing the property on
          // the staged object is the only race-free opt-out: dev-only, per-debris, no production change.
          // It covers BOTH matrix writers: `pinCapturedDebris` reads the floor through `effectiveRenderScale`
          // too, whose predicate reads this getter's 0 exactly as `_updateInstanceTransform`'s does.
          try {
            Object.defineProperty(whale, '_catchRenderMin', {
              get: () => 0, set: () => {}, configurable: true,
            });
          } catch (_e) { /* non-configurable (paranoia) — the floor then fires as in production */ }
          const TARGET_RENDER_RADIUS_M = 1.5;
          DebrisWireframe.getGeometry(whale.type, whale.id);   // populate the br cache (uncached ⇒ 1)
          const br = DebrisWireframe.getBoundingRadius(whale.type, whale.id) || 1;
          DebrisField.setDebrisSize(whale, Math.max(
            TARGET_RENDER_RADIUS_M / br,
            Constants.CAPTURE_NET.MOTHER_CATCH_MIN_RENDER_M,
          ));                               // cubesat br 0.7610 ⇒ sizeMeter 2.0 ⇒ rendered radius 1.522 m
          whale.brittleness = 0.3;
          }   // end whale-subject staging (fragment branch above)

          // 4. Put the whale 25 m ahead — CO-ORBITAL FIRST, then pinned.
          //    `_onboardingPinned` alone does NOT move a distant body (measured: a whale 5817 km away stayed
          //    there with every pin precondition satisfied; the orbit branch keeps authoring `_scenePosition`).
          //    The tease pin is a hold-in-place override for pieces ALREADY co-orbital with the mother
          //    (spawnWelcomeField repositions them first), not a teleport. So copy the mother's elements onto
          //    the whale and advance its true anomaly by the along-track angle for 25 m; then the orbit branch
          //    and the pin agree, and the net's 11 s flight envelope reaches it.
          //
          //    25 m, not 60: `launchDirection` is frozen at fire (CaptureNet.js constructor) while the pinned whale rides the
          //    ROTATING LVLH frame, and the orbit propagates at TIME_SCALE_GAMEPLAY 10× wall while the net
          //    flies at ~0.5× ceremony dilation — per metre of flight the frame rotates ~2.3 mrad, so a 60 m
          //    stage lands ~7 m wide of the mouth (measured: netToWhaleM min 7.0 m vs the 4 m LARGE radius).
          //    At 25 m the error is ~1.4 m ≪ 4 m, the shot is inside CN.CLOSE_RANGE (30 m) so
          //    CATCH_RADIUS_FORGIVENESS applies, and the catch resolves inside the ceremony beats.
          const M = 0.00001; // 1 metre in scene units (same M as InputManager)
          const pElems = (typeof player.getOrbitalElements === 'function')
            ? player.getOrbitalElements() : null;
          if (!pElems) return { ok: false, reason: 'no player orbit' };
          if (!whale.orbit) whale.orbit = {};
          whale.orbit.semiMajorAxis = pElems.semiMajorAxis;
          whale.orbit.eccentricity  = pElems.eccentricity;
          whale.orbit.inclination   = pElems.inclination;
          whale.orbit.raan          = pElems.raan;
          whale.orbit.argPerigee    = pElems.argPerigee;
          whale.orbit.meanMotion    = pElems.meanMotion;
          // Along-track angle for 25 m (elements in scene units: 1 scene unit = 100 km).
          const dNu = (25 * M) / Math.max(1e-9, pElems.semiMajorAxis);
          whale.orbit.trueAnomaly = pElems.trueAnomaly + dNu;
          // Pin as well: it holds the piece steady in the mother's frame, and registering the id is what makes
          // DebrisField compute the _motherFwd/_motherRight basis at all.
          whale._onboardingPinned = true;
          whale._onboardingPinFwd = 25 * M;
          whale._onboardingPinLat = 0;
          debrisField._onboardingPinIds?.add(whale.id);

          // 5. Select it so every aiming/reticle path agrees on the target.
          targetSelector.setTarget(whale, { source: 'onboarding_pick' });

          // 6. Fire pod 0 AT the pinned whale, not along ship +Z: the pin sits on the prograde axis, and
          //    nose ≠ prograde whenever the attitude is driven, so an aimed shot is the only
          //    attitude-independent fire. pinnedPos = playerPos + prograde × 25 m; dir = muzzle → pin.
          const pOrbit = (typeof player.getOrbitalElements === 'function')
            ? player.getOrbitalElements() : null;
          if (!pOrbit) return { ok: false, reason: 'no player orbit' };
          // Only the velocity (_cv) is consumed; _cp is a throwaway write-slot the helper requires.
          const _cp = { x: 0, y: 0, z: 0 }, _cv = { x: 0, y: 0, z: 0 };
          orbitToSceneCartesianInto(pOrbit, _cp, _cv);
          void _cp;
          const vl = Math.hypot(_cv.x, _cv.y, _cv.z) || 1;
          const playerPos = player.getPosition();
          const pinnedPos = {
            x: playerPos.x + (_cv.x / vl) * 25 * M,
            y: playerPos.y + (_cv.y / vl) * 25 * M,
            z: playerPos.z + (_cv.z / vl) * 25 * M,
          };
          // Freeze the whale's pin basis at FIRE-time prograde. The ceremony runs ~19 s wall-clock but the
          // orbit propagates at TIME_SCALE_GAMEPLAY×10 (~190 s), slewing prograde ~12.5°. The pin normally
          // tracks live prograde (DebrisField._motherFwd rebuilt each frame), so the whale would walk
          // laterally out of the frozen capture cone. Build the basis with DebrisField's exact construction
          // (fwd = prograde, right = fwd×radial).
          const _rl = Math.hypot(playerPos.x, playerPos.y, playerPos.z) || 1;
          const _fx = _cv.x / vl, _fy = _cv.y / vl, _fz = _cv.z / vl;
          const _rx = playerPos.x / _rl, _ry = playerPos.y / _rl, _rz = playerPos.z / _rl;
          let _gx = _fy * _rz - _fz * _ry, _gy = _fz * _rx - _fx * _rz, _gz = _fx * _ry - _fy * _rx;
          const _gl = Math.hypot(_gx, _gy, _gz) || 1; _gx /= _gl; _gy /= _gl; _gz /= _gl;
          debrisField._onboardingPinBasisOverrides?.set(whale.id, {
            fwd: { x: _fx, y: _fy, z: _fz },
            right: { x: _gx, y: _gy, z: _gz },
          });
          const posScene = (typeof player.getNetPodPosition === 'function')
            ? player.getNetPodPosition(0) : playerPos;
          const b = new THREE.Vector3(pinnedPos.x - posScene.x, pinnedPos.y - posScene.y, pinnedPos.z - posScene.z);
          if (b.lengthSq() > 0) b.normalize();
          let dir = { x: b.x, y: b.y, z: b.z };
          // The direct muzzle→pin bearing IS the correct aim: the pinned whale's _scenePosition and pinnedPos
          // are the same formula (playerPos + prograde×25 m, DebrisField.js update, the tease-pin branch), both relative to playerPos, so ship
          // translation cancels and the only residual drift is prograde rotation (~1.1e-3 rad/s × 25 m ≈
          // 0.03 m/s ≈ 7 cm over the flight). A lead term or off-axis bias is unjustified (the old one flew
          // the net ~4.9 m wide) — do not reintroduce one.
          // TRAP: the pod accessor returns SCENE UNITS, NetProjectile works in METRES — divide by M.
          const posMetres = { x: posScene.x / M, y: posScene.y / M, z: posScene.z / M };

          // 7. Release the pin the moment the catch resolves (either way): the reel/berth drives the whale via
          //    its own _armPinned pins, and _updateInstanceTransform checks _onboardingPinned FIRST — an
          //    unreleased tease pin would glue the whale at 25 m while the net reels in empty.
          //    BACKSTOP ONLY: DebrisField's own NET_CATCH_SUCCESS listener already releases the pin. An
          //    unconditional second _clearOnboardingPin re-syncs the orbit with _onboardingPinFwd already
          //    zeroed (trueAnomaly = the ship's exact phase) and TELEPORTS the whale onto the ship, so the reel
          //    "completes" instantly and REEL_IN never chains. Gate on the pin still being held.
          if (typeof _scenarioPinReleaseOff === 'function') _scenarioPinReleaseOff();
          const release = () => {
            if (debrisField._onboardingPinIds?.has(whale.id)) {
              debrisField._clearOnboardingPin(whale.id);
            }
            debrisField._onboardingPinBasisOverrides?.delete(whale.id);   // un-freeze this whale's pin basis
            _scenarioPinReleaseOff = null;
          };
          const offOk  = eventBus.on(Events.NET_CATCH_SUCCESS, release);
          const offNo  = eventBus.on(Events.NET_CATCH_MISS, release);
          _scenarioPinReleaseOff = () => { offOk?.(); offNo?.(); };

          // Scenario fire-time forensics: the net flies a frozen world-space line, so WHICH point it aims at
          // decides whether the whale passes through the mouth. Reports lead direction vs direct bearing and
          // the aimed world point vs the whale's live rendered position, ship-relative metres.
          try {
            const ship = player.getPosition?.();
            const rel = (v) => (v && ship)
              ? [+((v.x - ship.x) / M).toFixed(2), +((v.y - ship.y) / M).toFixed(2), +((v.z - ship.z) / M).toFixed(2)]
              : null;
            const sp = whale?._scenePosition;
            const muzzRel = rel(posScene);
            const aimRel = rel(pinnedPos);
            const whaleRel = rel(sp);
            const leadPoint = { x: posScene.x + dir.x * 25 * M, y: posScene.y + dir.y * 25 * M, z: posScene.z + dir.z * 25 * M };
            const leadRel = rel(leadPoint);
            let whaleAimGap = null;
            if (sp && leadPoint) {
              whaleAimGap = +(Math.hypot(sp.x - leadPoint.x, sp.y - leadPoint.y, sp.z - leadPoint.z) / M).toFixed(2);
            }
            console.info(`[netScenario/fire] muzzle=${JSON.stringify(muzzRel)} aim(prograde+25m)=${JSON.stringify(aimRel)} leadDir=[${dir.x.toFixed(4)},${dir.y.toFixed(4)},${dir.z.toFixed(4)}] leadAim25m=${JSON.stringify(leadRel)} whaleLive=${JSON.stringify(whaleRel)} whaleAimGapM=${whaleAimGap}`);
          } catch (_e) { /* best-effort */ }

          // ── 7.5 Pin the catch's tumble ──
          // Without the pin the frozen attitude both live gates measure is FOUR independent draws: spawn
          // tumbleAxis, tumbleAngle, tumbleRate and the frame-quantized time to capture. Nothing is frozen
          // before capture (DebrisField._advanceTumble only early-returns on _capturedByArm/_armPinned, first
          // set at REELING entry), so the pixel gate's pinned CINCH still is grabbed off a live 10 °/s tumble
          // (DEBRIS_MAX_VISUAL_TUMBLE_DEG_S clamp), and after capture CaptureNet._applyCatchOrientation
          // rewrites the attitude every frame from the ship frame plus a spawn-rate-dependent carryover spin
          // (measured on identical code: whalePxFrac spanned [0.184, 0.361], chordPierceM 0.243–0.666).
          //
          // The pin is three writes, no production change: rate 0 makes _advanceTumble a no-op AND zeroes
          // _tumbleCarryover (min(0, cap)), so the attitude holds from staging through BERTHED. It is
          // expressed in the KIT frame (the frame the floor/chord maths and the CINCH camera read:
          // qB2K = qKit⁻¹ ⊗ tumble) via the one shared conversion in CaptureNetVisual. NOMINAL x@120° was
          // chosen on a 312-attitude sweep: chord 0.447 m (mid-family, 0.2 m under the live 0.65 sanity bound),
          // flattest neighbourhood (±10 mm per ±5°); ADVERSE y@150° is the measured core plateau
          // (0.666 ±1 mm), kept selectable so pinning does not hide the worst case.
          // The harness catch no longer spins down in the bag, and one attitude is not orientation coverage: that lives in
          // tmp/g6-attitude-sweep.mjs and the ADVERSE pass.
          _scenarioTumblePin = null;
          try {
            const spec = _resolveScenarioTumble(opts && opts.tumble);
            if (spec) {
              const pin = worldTumbleForKitAttitude(dir, spec.kitAxis, degToRad(spec.kitDeg));
              if (pin) {
                if (whale.tumbleAxis && typeof whale.tumbleAxis.set === 'function') {
                  whale.tumbleAxis.set(pin.axis.x, pin.axis.y, pin.axis.z);
                } else {
                  whale.tumbleAxis = new THREE.Vector3(pin.axis.x, pin.axis.y, pin.axis.z);
                }
                whale.tumbleAngle = pin.angle;
                whale.tumbleRate = 0;            // holds the attitude AND kills the carryover
                whale._initialTumbleRate = 0;    // E1 despin doctrine stays coherent
                _scenarioTumblePin = {
                  preset: spec.name,
                  kitAxis: [spec.kitAxis.x, spec.kitAxis.y, spec.kitAxis.z],
                  kitDeg: spec.kitDeg,
                  worldAxis: { x: +pin.axis.x.toFixed(6), y: +pin.axis.y.toFixed(6), z: +pin.axis.z.toFixed(6) },
                  worldAngleDeg: +(radToDeg(pin.angle)).toFixed(3),
                  // Rows the box spec will carry (v_box = R·v_kit ⇒ matrix of qB2K⁻¹): the harness compares the
                  // LIVE spec against them, so a convention slip or a lost pin fails loudly.
                  boxInKitRows: boxRowsForKitAttitude(spec.kitAxis, degToRad(spec.kitDeg)),
                };
              }
            }
          } catch (_e) { /* dev-only staging aid; never break the scenario */ }

          // ── 7.6 Arm the ship-attitude hold ──
          // The latch listens for the SAME catch event the pin release above uses; engagement is the latch +
          // the per-frame overwrite in __netShipHoldTick (call site there is load-bearing). Disengagement at
          // CATCH_PROCESSED hands back smoothly via _manualRotation; a miss or a re-stage disarms.
          if (typeof _scenarioShipHoldOff === 'function') _scenarioShipHoldOff();
          _scenarioShipHoldOff = null;
          _disengageShipHold();   // smooth handback if a prior hold was engaged; resets flags either way
          _SHIP_HOLD.everEngaged = false;   // a fresh staging starts a new hold lifecycle
          try {
            if (_scenarioTumblePin && _resolveScenarioShip(opts && opts.ship)) {
              _SHIP_HOLD.armed = true;
              // Filter by the scenario whale's id: a daughter-net catch/miss in a
              // busy dev page must not latch (or drop) the mother catch's hold.
              const engageHold = (e) => {
                if (e && e.debrisId !== undefined && e.debrisId !== whale.id) return;
                if (!_SHIP_HOLD.armed || _SHIP_HOLD.engaged) return;
                _SHIP_HOLD.quat = player.quaternion.clone();
                _SHIP_HOLD.engaged = true;
                _SHIP_HOLD.everEngaged = true;
              };
              const disarmHold = (e) => {
                if (e && e.debrisId !== undefined && e.debrisId !== whale.id) return;
                _SHIP_HOLD.armed = false; _SHIP_HOLD.engaged = false; _SHIP_HOLD.everEngaged = false; _SHIP_HOLD.quat = null;
                if (typeof _scenarioShipHoldOff === 'function') _scenarioShipHoldOff();
                _scenarioShipHoldOff = null;
              };
              const offHoldOk = eventBus.on(Events.NET_CATCH_SUCCESS, engageHold);
              const offHoldNo = eventBus.on(Events.NET_CATCH_MISS, disarmHold);
              const offHoldDone = eventBus.on(Events.CATCH_PROCESSED, (e) => {
                if (e && e.debrisId === whale.id) {
                  _disengageShipHold();   // keeps everEngaged — the run WAS held
                  if (typeof _scenarioShipHoldOff === 'function') _scenarioShipHoldOff();
                  _scenarioShipHoldOff = null;
                }
              });
              _scenarioShipHoldOff = () => { offHoldOk?.(); offHoldNo?.(); offHoldDone?.(); };
            }
          } catch (_e) { /* dev-only staging aid; never break the scenario */ }

          const net = captureNetSystem.fireMotherNet(0, posMetres, dir, whale);
          if (!net) {
            release();
            if (typeof _scenarioShipHoldOff === 'function') _scenarioShipHoldOff();
            _scenarioShipHoldOff = null;
            _SHIP_HOLD.armed = false; _SHIP_HOLD.engaged = false; _SHIP_HOLD.everEngaged = false; _SHIP_HOLD.quat = null;
            return { ok: false, reason: 'fire refused (magazine / cooldown / shot fouls collar cargo)' };
          }

          // 8. Override the rolls ON THE NET — never forceResolve(), which
          //    skips the flight/envelop/brake/cinch beats being photographed.
          net._clingRollOverride = 0;     // guaranteed catch
          net._knockOffRollOverride = 1.0; // never knocks a part off
          net._strainRollOverride = 1.0;  // never strain-slips
          _scenarioNet = net;

          // Invariant the harness unit test asserts: the fired launchDirection is within 0.5° of the direct
          // muzzle→pin bearing (a lead/bias would violate it). Fire-time snapshot; never read back into gameplay.
          _scenarioAimInvariant = {
            launchDirection: { x: dir.x, y: dir.y, z: dir.z },
            muzzleScene: { x: posScene.x, y: posScene.y, z: posScene.z },
            pinnedPosScene: { x: pinnedPos.x, y: pinnedPos.y, z: pinnedPos.z },
          };

          const out = { ok: true, subject, whaleId: whale.id, type: whale.type,
            mass: whale.mass, sizeMeter: whale.sizeMeter, distanceM: 25, podIndex: 0 };
          console.info(`[netScenario] staged deterministic ${subject} capture: ${JSON.stringify(out)}`);
          return out;
        } catch (e) {
          console.warn('[netScenario] failed:', e);
          return { ok: false, reason: String((e && e.message) || e) };
        }
      };

      // The drawn rim at the whale's depth + the pierce metric, computed ONLY through the NetMeshKit exports
      // (identical open-cone clamp the mesh uses) so probe/recorder and mesh can never drift. With a
      // contentsBox on the handle the floor varies per spoke angle: drawnRim = MIN over angles; pierceM = MAX
      // over angles of (hull surface distance − drawn rim), so positive pierceM means the film cuts into the
      // catch. Sphere fallback keeps the bounding-sphere-vs-rim semantics. `natural` is drawnRimRadiusAtDepth
      // at the whale's depth (scene units); renderRadiusM is the bounding-sphere render radius in METRES.
      // Returns the SHARED scratch `_netDp` (allocation-free; the recorder calls this every frame): callers
      // read fields immediately and never retain the reference.
      const _netDp = { drawnRimM: null, pierceM: null, fillFrac: null, boxFloorM: null, chordPierceM: null };
      const _netDpBox = [null, null, null];
      function _netDrawnRimPierce(kh, lpZ, natural, renderRadiusM, M) {
        // Open-cone clamp the mesh applies at the whale's depth: the static cone radius mouthRadius·(a/H) at
        // the ring's DRAPED z (the ring AT this depth); mouthRadius at/past the mouth plane.
        const openCone = kh.mouthRadius * clamp01(-lpZ / kh.coneHeight);
        const cB = kh._contentsBox ?? null;
        if (kh._drape > 0 && contentsBoxValid(cB)) {
          let drawnMin = Infinity, violMax = null, surfMax = 0;
          for (let s = 0; s < kh.radialSpokes; s++) {
            const a = (2 * Math.PI * s) / kh.radialSpokes;
            const ca = Math.cos(a), sa = Math.sin(a);
            const floorS = contentsFloorClamped(lpZ, ca, sa, openCone, kh._contentsZ ?? 0, kh._contentsR ?? 0, cB, Constants.CAPTURE_NET.NET_CEREMONY.CONTENTS_FLOOR_MARGIN, -kh.coneHeight);
            const drawnS = Math.max(natural, floorS);
            const surfS = contentsFloorRadiusBox(lpZ, ca, sa, cB, 1, -kh.coneHeight);   // margin 1 = the hull itself (incl. bicone)
            if (drawnS < drawnMin) drawnMin = drawnS;
            if (surfS > 0) {
              if (surfS > surfMax) surfMax = surfS;
              const viol = surfS - drawnS;
              if (violMax === null || viol > violMax) violMax = viol;
            }
          }
          _netDp.drawnRimM = +(drawnMin / M).toFixed(3);
          _netDp.pierceM = violMax === null ? null : +(violMax / M).toFixed(3);
          _netDp.fillFrac = (drawnMin > 0 && surfMax > 0) ? +(surfMax / drawnMin).toFixed(3) : null;
          _netDpBox[0] = +(cB.hx / M).toFixed(3);
          _netDpBox[1] = +(cB.hy / M).toFixed(3);
          _netDpBox[2] = +(cB.hz / M).toFixed(3);
          _netDp.boxFloorM = _netDpBox;
          // The DRAWN polyline, not just the envelope: worst chord penetration into the UNMARGINED box over
          // every lattice edge (positive = the film touches the hull; same sign as pierceM). The kit export
          // reads the handle's LIVE membranePositions, so bicone tents are included and probe ≡ mesh.
          // ~17k point evals; dev-only.
          const chordWorst = chordBoxPenetration(kh.membranePositions, kh.rings, kh.radialSpokes, cB);
          _netDp.chordPierceM = chordWorst === null ? null : +(chordWorst / M).toFixed(3);
          return _netDp;
        }
        // Legacy sphere fallback — unreachable from the production drivers (they always supply a valid box
        // with contentsRadius); kept for parity with the kit's sphere branch and its test contract.
        const floor = (kh._drape > 0)
          ? Math.min(contentsFloorRadius(lpZ, kh._contentsZ ?? 0, kh._contentsR ?? 0), openCone)
          : 0;
        const drawn = Math.max(natural, floor) / M;
        _netDp.drawnRimM = +drawn.toFixed(3);
        _netDp.pierceM = +(renderRadiusM - drawn).toFixed(3);
        _netDp.fillFrac = drawn > 0 ? +(renderRadiusM / drawn).toFixed(3) : null;
        _netDp.boxFloorM = null;
        _netDp.chordPierceM = null;   // box-era metric; no chord hull on the sphere path
        return _netDp;
      }

      // ── Scenario probe: window.__netScenarioProbe() ──
      // Live state of the staged scenario: the net's FSM state and flight progress, and the whale's ACTUAL
      // distance from the pod muzzle. If whaleDistM is not ~25, the prograde pin never took and the net is
      // flying at empty space (a flight time-out, not a real contact).
      window.__netScenarioProbe = () => {
        try {
          const M = 0.00001;
          const net = _scenarioNet;
          const whale = net?.targetDebris;
          const pod = (player && typeof player.getNetPodPosition === 'function')
            ? player.getNetPodPosition(0) : null;
          const sp = whale?._scenePosition;
          const whaleDistM = (pod && sp)
            ? Math.hypot(sp.x - pod.x, sp.y - pod.y, sp.z - pod.z) / M : null;
          return {
            netState:      net?.state ?? null,
            catchResult:   net?.catchResult ?? null,
            // Collar digestion's live phase: the filmstrip needs to know when the chop runs and when the body
            // is consumed (`_digestedOut`, set the tick the net is spliced), so the capture loop holds
            // through the whole tail instead of stopping at COLLARED entry.
            digestPhaseT:  net?._digestPhaseT != null ? +net._digestPhaseT.toFixed(2) : null,
            breakdownActive: !!whale?._breakdownActive,
            digested:      net?._digestedOut === true,
            // Live perf tier (written only inside SceneManager: initial _detectInitialTier and applyTier, so a
            // plain read is race-free). Reported on every call so a capture run cannot quietly measure the
            // LOW-tier degraded path.
            tier:          sceneManager?.currentTier ?? null,
            flightTime:    net ? +net.flightTime.toFixed(2) : null,
            travelledM:    net ? +net.distanceTraveled.toFixed(1) : null,
            whaleDistM:    whaleDistM != null ? +whaleDistM.toFixed(1) : null,
            pinned:        !!whale?._onboardingPinned,
            pinFwdM:       whale ? +((whale._onboardingPinFwd || 0) / M).toFixed(1) : null,
            motherFwdSet:  !!debrisField?._motherFwd,
            motherRightSet: !!debrisField?._motherRight,
            pinIds:        debrisField?._onboardingPinIds?.size ?? null,
            clingOverride: net?._clingRollOverride ?? null,
            // Decisive: the net's OWN distance to the whale; if it stays ~25 m while travelledM climbs, the
            // net is flying off-axis.
            netToWhaleM: (() => {
              if (!net?.position || !sp) return null;
              return +(Math.hypot(sp.x / M - net.position.x, sp.y / M - net.position.y,
                                  sp.z / M - net.position.z)).toFixed(1);
            })(),
            // Cone-containment: the whale in the ceremony bag's LOCAL frame (apex z=0, mouth z=-coneH). Inside
            // the bag ⇔ zM ∈ [-coneH, 0] and rM (lateral off-axis) ≤ mouthRadius × t. netToWhaleM cannot see an
            // off-axis whale; this can. The harness tracks the min rM and whether insideCone was ever true
            // through CONTACT→CINCH.
            whaleLocal: (() => {
              try {
                const vis0 = captureNetVisual?._activeVisuals?.get('pod_0')
                  ?? [...(captureNetVisual?._activeVisuals?.values() ?? [])].find(v => v?.useCeremony);
                const kh = vis0?.kitHandle;
                if (!kh || !sp) return null;
                kh.group.updateMatrixWorld(true);
                const lp = new THREE.Vector3(sp.x, sp.y, sp.z);
                kh.group.worldToLocal(lp);
                const zM = lp.z / M, rM = Math.hypot(lp.x, lp.y) / M;
                const mouthRM = kh.mouthRadius / M, coneHM = kh.coneHeight / M;
                // Containment uses the SHARED predicate so probe, harness and tests cannot drift.
                const coneR = coneRadiusAtDepth(mouthRM, coneHM, -zM);
                const clearance = coneR - rM;
                // The deficit must use the RENDERED radius (sizeMeter/2 is not the rendered size).
                DebrisWireframe.getGeometry(whale.type, whale.id);
                const brL = DebrisWireframe.getBoundingRadius(whale.type, whale.id) || 1;
                const whaleHalfM = DebrisField.effectiveRenderScale(whale) * brL / M;
                return {
                  zM: +zM.toFixed(2), rM: +rM.toFixed(2),
                  aM: +(-zM).toFixed(2),
                  t: +(-zM / coneHM).toFixed(2),
                  coneRadiusAtZM: +coneR.toFixed(2),
                  insideCone: isInsideCone(zM, rM, mouthRM, coneHM),
                  clearanceM: +clearance.toFixed(2),
                  silhouetteDeficitM: +(rM + whaleHalfM - coneR).toFixed(2),
                };
              } catch (_e) { return null; }
            })(),
            // ── Scale-aware witness block ──
            // sizeMeter is NOT the rendered size: the renderer scales the instance by sceneSize (raised to
            // _catchRenderMin while _armPinned) and the rendered extent is renderScale × boundingRadius. This
            // block measures the RENDERED whale against the DRAWN bag rim. All metre fields are true metres;
            // renderScale/sceneSize are scene units.
            whaleScale: (() => {
              try {
                if (!whale) return null;
                // Populate the br cache FIRST — getBoundingRadius returns 1 for an uncached key, which would
                // mis-size everything downstream by up to 31%.
                DebrisWireframe.getGeometry(whale.type, whale.id);
                const br = DebrisWireframe.getBoundingRadius(whale.type, whale.id) || 1;
                // Read the effective scale through the shared helper so probe and renderer cannot drift.
                const renderScale = DebrisField.effectiveRenderScale(whale);
                const renderRadiusM = renderScale * br / M;
                const sm = whale.sizeMeter ?? null;
                const ss = whale.sceneSize ?? null;
                const consistent = (typeof sm === 'number' && typeof ss === 'number')
                  ? Math.abs(ss - sm * 1e-5) < 1e-12 : null;
                // Drawn rim at the whale's depth, via the NetMeshKit exports, including the contents floor the
                // driver stores on the handle (absent ⇒ floor 0 ⇒ the natural drape/cinch radius).
                let drapeFrac = null, cinchFrac = null, drawnRimM = null, pierceM = null, fillFrac = null, boxFloorM = null, chordPierceM = null;
                let membraneOpacity = null;
                const vis0 = captureNetVisual?._activeVisuals?.get('pod_0')
                  ?? [...(captureNetVisual?._activeVisuals?.values() ?? [])].find(v => v?.useCeremony);
                const kh = vis0?.kitHandle;
                if (kh && sp) {
                  kh.group.updateMatrixWorld(true);
                  const lp = new THREE.Vector3(sp.x, sp.y, sp.z);
                  kh.group.worldToLocal(lp);
                  drapeFrac = kh._drape ?? null;
                  cinchFrac = kh._cinchFrac ?? null;
                  // The film's LIVE opacity: the harness reads the material the mesh renders with, not a
                  // re-derived constant.
                  membraneOpacity = kh.membraneMat ? +kh.membraneMat.opacity.toFixed(4) : null;
                  const natural = drawnRimRadiusAtDepth(-lp.z, kh.mouthRadius, kh.coneHeight,
                    kh._drape ?? 0, kh._cinchFrac ?? 0,
                    Constants.CAPTURE_NET.NET_CEREMONY.DRAWSTRING_RADIUS_FRAC_CLOSED);
                  // The shared helper applies the IDENTICAL floor + open-cone clamp the mesh uses, so probe and
                  // mesh never drift.
                  const dp = _netDrawnRimPierce(kh, lp.z, natural, renderRadiusM, M);
                  drawnRimM = dp.drawnRimM;
                  pierceM = dp.pierceM;
                  fillFrac = dp.fillFrac;
                  boxFloorM = dp.boxFloorM;
                  chordPierceM = dp.chordPierceM;
                }
                return {
                  type: whale.type ?? null,
                  boundingRadius: +br.toFixed(4),
                  sizeMeter: sm, sceneSize: ss,
                  sceneSizeConsistent: consistent,
                  renderScale,
                  renderRadiusM: +renderRadiusM.toFixed(3),
                  drapeFrac, cinchFrac,
                  membraneOpacity,
                  drawnRimAtWhaleM: drawnRimM, pierceM, fillFrac,
                  boxFloorM,
                  chordPierceM,
                };
              } catch (_e) { return null; }
            })(),
            // Pin-branch forensics: is the whale the object the field actually renders?
            hasInstance:   !!debrisField?._instanceLookup?.has(whale?.id),
            sameAsMapRef:  debrisField?.debrisMap?.get(whale?.id) === whale,
            sameAsListRef: debrisField?.debrisList?.find(d => d && d.id === whale?.id) === whale,
            alive:         whale?.alive,
            // Must read 1 after every scenario run (the ceremony releases the time scale on exit; a stuck
            // value would dilate the whole world).
            ceremonyTimeScale: (typeof CeremonyTimeScale !== 'undefined' && CeremonyTimeScale.get)
              ? +CeremonyTimeScale.get().toFixed(3) : null,
            // Sun state for the determinism contract. Capture scripts pin _sunPhase0/_sunYaw0/elapsedTime
            // before staging (defaults are seeded from the real wall clock, SunLight._seedSkyFromClock, so
            // unpinned runs are lit by luck of capture date and A/B is meaningless).
            sun: (() => {
              if (!sunLight) return null;
              const d = sunLight.sunDirection;
              return {
                phase0: +((sunLight._sunPhase0 ?? NaN).toFixed?.(4) ?? null),
                yaw0:   +((sunLight._sunYaw0 ?? NaN).toFixed?.(4) ?? null),
                elapsedS: +((sunLight.elapsedTime ?? NaN).toFixed?.(2) ?? null),
                dir: d ? [+d.x.toFixed(4), +d.y.toFixed(4), +d.z.toFixed(4)] : null,
              };
            })(),
            // Reel-internals forensics: the post-catch pin writes net.position AND whale._scenePosition to the
            // same point. Name the garbage term: _remainingM (m), _lateral (scene units), _fwdLagged (should be
            // unit), and the absolute magnitudes that expose a frame mix-up.
            reelRemainingM:  net?._remainingM != null ? +net._remainingM.toFixed(2) : null,
            reelLateralMag:  net?._lateral ? +net._lateral.length().toExponential(2) : null,
            reelFwdLaggedMag: net?._fwdLagged ? +net._fwdLagged.length().toFixed(4) : null,
            whaleAbsMagM:    sp ? +(Math.hypot(sp.x, sp.y, sp.z) / M).toFixed(0) : null,
            shipAbsMagM:     (() => { const pp = player?.getPosition?.(); return pp ? +(Math.hypot(pp.x, pp.y, pp.z) / M).toFixed(0) : null; })(),
            floatOriginMagM: (() => { const fo = debrisField?._floatingOrigin; return fo ? +(Math.hypot(fo.x, fo.y, fo.z) / M).toFixed(0) : null; })(),
            // Attitude-transient forensics: the capture tug's angular kick (CaptureNet.js _applyCaptureTug) injects _recoilPitchVel
            // with I = mShip×0.25 (0.5 m radius of gyration for a ~5 m hull, ~100× under the real MOI).
            // Watch the actual rad/s at catch.
            recoilPitchVel:   player?._recoilPitchVel   != null ? +player._recoilPitchVel.toFixed(4)   : null,
            recoilPitchAngle: player?._recoilPitchAngle != null ? +player._recoilPitchAngle.toFixed(4) : null,
            recoilYawVel:     player?._recoilYawVel     != null ? +player._recoilYawVel.toFixed(4)     : null,
            recoilYawAngle:   player?._recoilYawAngle   != null ? +player._recoilYawAngle.toFixed(4)   : null,
            whaleSma:      whale?.orbit ? +whale.orbit.semiMajorAxis.toFixed(4) : null,
            playerSma:     +((player?.orbit?.semiMajorAxis) ?? 0).toFixed(4),
            whaleInc:      whale?.orbit ? +whale.orbit.inclination.toFixed(4) : null,
            playerInc:     +((player?.orbit?.inclination) ?? 0).toFixed(4),
            expectedPinM:  (() => {
              const f = debrisField?._motherFwd, pp = player?.getPosition?.();
              if (!f || !pp || !pod) return null;
              const fwd = (whale?._onboardingPinFwd || 0);
              const ex = pp.x + f.x * fwd, ey = pp.y + f.y * fwd, ez = pp.z + f.z * fwd;
              return +(Math.hypot(ex - pod.x, ey - pod.y, ez - pod.z) / M).toFixed(1);
            })(),
            sceneVsExpectedM: (() => {
              const f = debrisField?._motherFwd, pp = player?.getPosition?.();
              if (!f || !pp || !sp) return null;
              const fwd = (whale?._onboardingPinFwd || 0);
              const ex = pp.x + f.x * fwd, ey = pp.y + f.y * fwd, ez = pp.z + f.z * fwd;
              return +(Math.hypot(sp.x - ex, sp.y - ey, sp.z - ez) / M).toFixed(1);
            })(),
            // Per-visual web density + camera distance, keyed by visual key ('pod_0', 'arm_1', …). There is no
            // runtime density LOD: density is fixed at build density (20×6, 140 membrane verts), so this
            // reports the raw kit density. memVerts is DERIVED from the membrane buffer (NetMeshKit sizes it
            // (rings+1) × radialSpokes × 3).
            nets: (() => {
              try {
                const cam = sceneManager?.camera;
                const shipP = player?.getPosition?.();
                const relM = (v) => (v && shipP)
                  ? [+((v.x - shipP.x) / M).toFixed(1), +((v.y - shipP.y) / M).toFixed(1), +((v.z - shipP.z) / M).toFixed(1)]
                  : null;
                const visuals = {};
                for (const [vKey, vis] of (captureNetVisual?._activeVisuals ?? [])) {
                  const kh = vis.kitHandle;
                  const gp = vis.group?.position;
                  visuals[vKey] = {
                    state: vis.detached ? 'detached'
                      : (captureNetVisual._getNet?.(vis.armIndex, vis.podIndex)?.state ?? null),
                    radialSpokes: kh?.radialSpokes ?? null,
                    rings: kh?.rings ?? null,
                    memVerts: kh?.membranePositions ? kh.membranePositions.length / 3 : null,
                    // vis.group is added directly to the scene, so .position IS world space.
                    camDM: (cam && gp) ? +(gp.distanceTo(cam.position) / M).toFixed(1) : null,
                    groupRelShipM: relM(gp),
                  };
                }
                return {
                  count: captureNetVisual?._activeVisuals?.size ?? 0,
                  cameraRelShipM: relM(cam?.position),
                  visuals,
                };
              } catch { return null; }
            })(),
            // ── Ceremony-camera forensics (harness-only) ──
            // The captured/reel/secured beats land inside SECURED_SETTLE, whose mother-path pose is anchored
            // 5 m BEHIND the pod muzzle (the shared ARM_PILOT_START branch): the camera can sit in/behind the
            // hull with the ship occluding the whale. Fields:
            //   camInsideHullConst — camera within the 12 m contact radius
            //   camBehindPodM     — signed distance along pod→whale (neg = behind)
            //   whaleOccluded     — cam→whale segment passes inside the hull radius
            ceremony: (() => {
              try {
                const cs = cameraSystem, c = cs?._netCeremony, cam = cs?.camera;
                if (!c || !cam || !player) return null;
                const beat = c.beats?.[c.beatIndex];
                const ship = player.getPosition?.();
                if (!ship) return { active: c.active, beatKey: beat?.key ?? null };
                const dxS = cam.position.x - ship.x, dyS = cam.position.y - ship.y, dzS = cam.position.z - ship.z;
                const camToShipM = Math.hypot(dxS, dyS, dzS) / M;
                const hullR = Constants?.COLLISION_MODEL?.HULL_RADIUS_M ?? 12;
                let boundR = null;
                try {
                  const sph = new THREE.Box3().setFromObject(player).getBoundingSphere(new THREE.Sphere());
                  if (isFinite(sph.radius) && sph.radius > 0) boundR = +(sph.radius / M).toFixed(1);
                } catch { /* measured bound is best-effort */ }
                let camBehindPodM = null, camToWhaleM = null, hullHitM = null, whaleOccluded = null;
                if (pod && sp) {
                  const pwX = sp.x - pod.x, pwY = sp.y - pod.y, pwZ = sp.z - pod.z;
                  const pwLen = Math.hypot(pwX, pwY, pwZ);
                  if (pwLen > 0) {
                    camBehindPodM = +(((cam.position.x - pod.x) * pwX + (cam.position.y - pod.y) * pwY
                                     + (cam.position.z - pod.z) * pwZ) / pwLen / M).toFixed(2);
                  }
                  camToWhaleM = +(Math.hypot(sp.x - cam.position.x, sp.y - cam.position.y, sp.z - cam.position.z) / M).toFixed(1);
                  // Decisive occlusion test: raycast camera→whale against the actual ship meshes; a hull mesh
                  // hit before the whale means the ship is between camera and catch. (A "segment passes near
                  // ship centre" proxy is useless: near-hull cameras always trip it.)
                  try {
                    const ray = new THREE.Raycaster(
                      cam.position.clone(),
                      new THREE.Vector3(sp.x - cam.position.x, sp.y - cam.position.y, sp.z - cam.position.z).normalize());
                    ray.params.Line.threshold = 0; ray.params.Points.threshold = 0;
                    ray.layers.enableAll();   // ship meshes sit on the near-field layer
                    const hits = ray.intersectObject(player, true).filter(h => h.object.isMesh);
                    if (hits.length) {
                      hullHitM = +(hits[0].distance / M).toFixed(2);
                      whaleOccluded = hullHitM < camToWhaleM - 0.5;
                    } else {
                      hullHitM = null; whaleOccluded = false;
                    }
                  } catch { /* raycast best-effort */ }
                }
                return {
                  active: c.active, beatKey: beat?.key ?? null, beatIndex: c.beatIndex,
                  beatTimer: +c.beatTimer.toFixed(2),
                  // Whether the trailing REEL_IN beat chained after the capture beats
                  // (CameraSystem._tryChainReelBeat).
                  reelBeatChained: c._reelBeatChained === true,
                  // The live beat list + the first-ever 7-beat contract. A reused browser profile (or a second
                  // net) gets the 5-beat highlights cut: different beats and durations, uncomparable numbers.
                  // The capture script aborts when this reads false.
                  beatKeys: (c.beats || []).map(b => b.key),
                  beatListOk: (() => {
                    const keys = (c.beats || []).map(b => b.key);
                    if (!keys.length) return null;
                    const WANT = ['POD_MUZZLE_PREFIRE', 'MUZZLE_EXIT_SPINUP', 'GLAMOUR_SHOT',
                                  'APPROACH_DOLLY', 'BRAKE_ENVELOP', 'CINCH', 'SECURED_SETTLE'];
                    return keys.length >= 7 && keys.slice(0, 7).every((k, i) => k === WANT[i]);
                  })(),
                  camToShipM: +camToShipM.toFixed(2), hullRadiusM: hullR, shipBoundRadiusM: boundR,
                  camInsideHullConst: camToShipM < hullR,
                  camInsideBound: boundR != null ? camToShipM < boundR : null,
                  camBehindPodM, camToWhaleM, hullHitM, whaleOccluded,
                  // Raw anchor forensics (ship-relative metres): whichever jumps to 1e5+ is the corrupted
                  // ceremony input.
                  _rel: (() => {
                    const rel = (v) => v ? [+((v.x - ship.x) / M).toFixed(1), +((v.y - ship.y) / M).toFixed(1), +((v.z - ship.z) / M).toFixed(1)] : null;
                    return {
                      cam: rel(cam.position),
                      pod: rel(pod),
                      armPos: rel(c._scratchLauncherPos),
                      netPos: rel(c._scratchNetPos),
                      debrisPos: rel(sp),
                    };
                  })(),
                };
              } catch { return null; }
            })(),
          };
        } catch (e) {
          return { error: String((e && e.message) || e) };
        }
      };

      // ── Lasso capture probe (dev-only, ?shot=1) ──
      // The lasso path has no __netScenario staging: a stateless getter for the live cast + cut +
      // adopted-bag geometry, all ship-relative metres. Same devShotGate surface as the __net* family above.
      window.__scbLassoProbe = () => {
        try {
          const M = 0.00001;
          const ship = player?.getPosition?.();
          if (!ship) return null;
          const rel = (v) => v
            ? [+((v.x - ship.x) / M).toFixed(1), +((v.y - ship.y) / M).toFixed(1), +((v.z - ship.z) / M).toFixed(1)]
            : null;
          const ls = lassoSystem;
          const lc = cameraSystem?._lassoCut;
          const cam = sceneManager?.camera;
          const piece = ls?.target || lc?.debris || null;
          const sp = piece?._scenePosition || null;
          const kh = ls?._netKit;
          const vis0 = captureNetVisual?._activeVisuals?.get('pod_0');
          return {
            lasso: ls ? {
              active: ls.active, reeling: ls._reelingIn,
              reelP: +(ls._reelProgress ?? 0).toFixed(3),
              proj: rel(ls.projectilePos),
              netVisible: ls._netGroup?.visible ?? null,
              seatD0M: +((ls._wrapSeatD0 ?? 0) / M).toFixed(2),
              webFade: !!ls._webFade,
              dbgContact: ls._dbgContact ?? null,
              dbgReel: ls._dbgReel ?? null,
            } : null,
            piece: sp ? { pos: rel(sp), pinned: piece._armPinned === true, alive: piece.alive !== false } : null,
            pieceToProjM: (sp && ls?.projectilePos)
              ? +(Math.hypot(sp.x - ls.projectilePos.x, sp.y - ls.projectilePos.y, sp.z - ls.projectilePos.z) / M).toFixed(2)
              : null,
            kit: kh ? {
              drape: +(kh._drape ?? 0).toFixed(2), cinch: +(kh._cinchFrac ?? 0).toFixed(2),
              contentsZM: +((kh._contentsZ ?? 0) / M).toFixed(2),
              contentsRM: +((kh._contentsR ?? 0) / M).toFixed(2),
              jiggle: +(kh._jiggleAmp ?? 0).toExponential(1),
              memOp: kh.membraneMat ? +kh.membraneMat.opacity.toFixed(3) : null,
            } : null,
            cut: lc ? {
              active: lc.active, t: +(lc.t ?? 0).toFixed(2),
              settleT: lc.settleT != null ? +lc.settleT.toFixed(2) : null,
              view: cameraSystem?.currentView ?? null,
            } : null,
            cam: cam ? {
              pos: rel(cam.position),
              toShipM: +(Math.hypot(cam.position.x - ship.x, cam.position.y - ship.y, cam.position.z - ship.z) / M).toFixed(1),
              toPieceM: sp ? +(Math.hypot(cam.position.x - sp.x, cam.position.y - sp.y, cam.position.z - sp.z) / M).toFixed(1) : null,
            } : null,
            adoptedBag: vis0 ? {
              detached: !!vis0.detached,
              groupPos: rel(vis0.group?.position),
              cinch: vis0.kitHandle ? +(vis0.kitHandle._cinchFrac ?? 0).toFixed(2) : null,
              contentsZM: vis0.kitHandle ? +((vis0.kitHandle._contentsZ ?? 0) / M).toFixed(2) : null,
              threadOp: vis0.kitHandle?.coneMesh?.material ? +vis0.kitHandle.coneMesh.material.opacity.toFixed(3) : null,
            } : null,
            netState: captureNetSystem?.getActiveNetForPod?.(0)?.state ?? null,
          };
        } catch (e) {
          return { error: String((e && e.message) || e) };
        }
      };

      // ── Lasso per-frame flight recorder (dev-only) ──
      // One clamped SwiftShader frame of apparent orbital travel IS ~7700 m, so a one-frame-stale anchor and a
      // genuine teleport look identical at 1 Hz capture cadence. This ring buffer samples END-OF-FRAME truth
      // every rAF tick while armed (same call-site doctrine as __netProbeTick): ship, camera, cut/view state,
      // and the piece's anchors (rendered _scenePosition, the lasso arm pin), ship-relative metres, so the
      // frame the garbage lands names its source FIELD. Zero cost beyond one boolean check unless
      // __scbLassoRec(true).
      const _LREC = { on: false, buf: [], cap: 4000, n: 0 };
      window.__scbLassoRec = (on) => { _LREC.on = !!on; return _LREC.on; };
      window.__scbLassoRecDump = () => ({ n: _LREC.n, samples: _LREC.buf });
      window.__scbLassoRecClear = () => { _LREC.buf.length = 0; _LREC.n = 0; return true; };
      window.__scbLassoRecTick = (nowMs) => {
        if (!_LREC.on) return;
        try {
          const M = 0.00001;
          const ship = player?.getPosition?.();
          if (!ship) return;
          const rel = (v) => v
            ? [+((v.x - ship.x) / M).toFixed(1), +((v.y - ship.y) / M).toFixed(1), +((v.z - ship.z) / M).toFixed(1)]
            : null;
          const ls = lassoSystem;
          const lc = cameraSystem?._lassoCut;
          const cam = sceneManager?.camera;
          const piece = (ls && ls.target) || (lc && lc.debris) || null;
          const s = {
            i: _LREC.n, t: +(nowMs / 1000).toFixed(3),
            ship: [+ship.x.toFixed(5), +ship.y.toFixed(5), +ship.z.toFixed(5)],
            cam: cam ? rel(cam.position) : null,
            view: cameraSystem?.currentView ?? null,
            trans: cameraSystem && cameraSystem._transitioning
              ? +cameraSystem._transitionProgress.toFixed(2) : null,
            cut: lc && lc.active ? +(lc.t ?? 0).toFixed(2) : null,
            la: ls ? (ls.active ? (ls._reelingIn ? 'reel' : 'fly') : null) : null,
            reelP: ls && ls.active ? +(ls._reelProgress ?? 0).toFixed(3) : null,
            proj: ls && ls.active ? rel(ls.projectilePos) : null,
            sp: piece && piece._scenePosition ? rel(piece._scenePosition) : null,
            pin: piece && piece._armPinPos ? rel(piece._armPinPos) : null,
            ob: piece ? (piece._onboardingPinned === true) : null,
            ap: piece ? (piece._armPinned === true) : null,
          };
          _LREC.buf[_LREC.n % _LREC.cap] = s;
          _LREC.n++;
        } catch (_e) { /* the recorder must never break the loop */ }
      };

      // ── Per-frame probe recorder ──
      // `__netScenarioProbe()` is a stateless getter polled at 1 Hz, too coarse to see the brake instant (a
      // single frame inside a slow-motion beat). This recorder captures a SLIM sample every frame while
      // enabled; it deliberately does NOT call __netScenarioProbe() per frame (~40 fields, includes a
      // raycast). Ring buffer, capped; off by default; zero cost beyond one boolean check when disabled.
      //   __netProbeRecord(true|false) → enable/disable capture
      //   __netProbeDump()             → { samples, dropped, startedAtMs, hz }
      //   __netProbeClear()            → empty the buffer
      const _PROBE_REC = {
        on: false,
        buf: [],
        dropped: 0,
        cap: 20000,          // ~5.5 min at 60 fps
        startedAtMs: null,
        lastTsMs: null,
      };
      window.__netProbeRecord = (on) => { _PROBE_REC.on = !!on; if (on) _PROBE_REC.startedAtMs ??= performance.now(); return _PROBE_REC.on; };
      window.__netProbeClear = () => { _PROBE_REC.buf.length = 0; _PROBE_REC.dropped = 0; _PROBE_REC.startedAtMs = null; _PROBE_REC.lastTsMs = null; return true; };
      window.__netProbeDump = () => {
        const n = _PROBE_REC.buf.length;
        const spanMs = (_PROBE_REC.lastTsMs != null && _PROBE_REC.startedAtMs != null)
          ? Math.max(0, _PROBE_REC.lastTsMs - _PROBE_REC.startedAtMs) : 0;
        return {
          samples: _PROBE_REC.buf,
          dropped: _PROBE_REC.dropped,
          startedAtMs: _PROBE_REC.startedAtMs,
          hz: spanMs > 0 ? +(n / (spanMs / 1000)).toFixed(1) : null,
        };
      };
      // Called once per frame from gameLoop. Builds the slim sample inline; any failure leaves the buffer
      // untouched.
      window.__netProbeTick = (nowMs) => {
        if (!_PROBE_REC.on) return;
        try {
          const M = 0.00001;
          const net = _scenarioNet;
          const whale = net?.targetDebris;
          const sp = whale?._scenePosition;
          if (!net || !sp) return;
          const cs = cameraSystem, c = cs?._netCeremony;
          const beat = c?.beats?.[c.beatIndex];
          // Cone-local whale via the SHARED predicates (same frame as the probe).
          let aM = null, rM = null, zM = null, coneR = null, inside = null;
          // Scale-aware fields on the SLIM sample: br via the cached accessor (getGeometry first — uncached
          // returns 1); render scale via the shared effectiveRenderScale helper.
          let whaleType = null, whaleRenderRadiusM = null, sceneSizeConsistent = null;
          let drapeFrac = null, cinchFrac = null, drawnRimAtWhaleM = null, pierceM = null, chordPierceM = null;
          const vis0 = captureNetVisual?._activeVisuals?.get('pod_0')
            ?? [...(captureNetVisual?._activeVisuals?.values() ?? [])].find(v => v?.useCeremony);
          const kh = vis0?.kitHandle;
          if (kh) {
            kh.group.updateMatrixWorld(true);
            const lp = new THREE.Vector3(sp.x, sp.y, sp.z);
            kh.group.worldToLocal(lp);
            zM = +(lp.z / M).toFixed(2);
            rM = +(Math.hypot(lp.x, lp.y) / M).toFixed(2);
            aM = +(-lp.z / M).toFixed(2);
            const mouthRM = kh.mouthRadius / M, coneHM = kh.coneHeight / M;
            coneR = +coneRadiusAtDepth(mouthRM, coneHM, aM).toFixed(2);
            inside = isInsideCone(zM, rM, mouthRM, coneHM);
            // Scale witness: rendered whale radius vs the DRAWN rim at its depth
            // (natural drape/cinch radius + the contents floor when supplied; absent ⇒ natural only).
            DebrisWireframe.getGeometry(whale.type, whale.id);
            const br = DebrisWireframe.getBoundingRadius(whale.type, whale.id) || 1;
            whaleType = whale.type ?? null;
            whaleRenderRadiusM = +(DebrisField.effectiveRenderScale(whale) * br / M).toFixed(3);
            const sm = whale.sizeMeter, ss = whale.sceneSize;
            sceneSizeConsistent = (typeof sm === 'number' && typeof ss === 'number')
              ? Math.abs(ss - sm * 1e-5) < 1e-12 : null;
            drapeFrac = kh._drape ?? null;
            cinchFrac = kh._cinchFrac ?? null;
            const natural = drawnRimRadiusAtDepth(-lp.z, kh.mouthRadius, kh.coneHeight,
              kh._drape ?? 0, kh._cinchFrac ?? 0,
              Constants.CAPTURE_NET.NET_CEREMONY.DRAWSTRING_RADIUS_FRAC_CLOSED);
            // Shared helper: identical floor + open-cone clamp as the mesh; probe/recorder and mesh must never drift.
            const dp = _netDrawnRimPierce(kh, lp.z, natural, whaleRenderRadiusM, M);
            drawnRimAtWhaleM = dp.drawnRimM;
            pierceM = dp.pierceM;
            chordPierceM = dp.chordPierceM;
          }
          // Per-frame recorder sample. Cone-local rM/aM/clearanceM are the containment witnesses (metres).
          const netToWhaleM = net.position
            ? +(Math.hypot(sp.x / M - net.position.x, sp.y / M - net.position.y, sp.z / M - net.position.z)).toFixed(2)
            : null;
          const s = {
            tMs: Math.round(nowMs),
            // `tMs` (rAF timestamp) is NOT unique: gameLoop can run TWICE per rAF (second pass at dt ≈ 0).
            // `frameCount` (advanced once per pass, inside the isActive block) lets the gate prove
            // Δframe = 1 across the buffer and print the DUP-FRAMES witness.
            frame: frameCount,
            netState: net.state ?? null,
            beatKey: beat?.key ?? null,
            flightTime: +net.flightTime.toFixed(2),
            travelledM: +net.distanceTraveled.toFixed(1),
            netToWhaleM,
            aM, rM, zM,
            coneRadiusAtZM: coneR,
            clearanceM: (coneR != null && rM != null) ? +(coneR - rM).toFixed(2) : null,
            insideCone: inside,
            pinned: !!whale._onboardingPinned,
            // Scale witness (null when no kit handle).
            whaleType, whaleRenderRadiusM, sceneSizeConsistent,
            drapeFrac, cinchFrac, drawnRimAtWhaleM, pierceM,
            // Drawn-polyline chord clearance (null off the box path).
            chordPierceM,
          };
          if (_PROBE_REC.buf.length >= _PROBE_REC.cap) { _PROBE_REC.dropped++; return; }
          _PROBE_REC.buf.push(s);
          _PROBE_REC.lastTsMs = nowMs;
          } catch (_e) { /* recorder must never break the game loop */ }
      };


      // Net-visual gate: dev-only, same `window.__net*` convention as __netScenarioProbe.
      //   __netFreeze(true|false)        → alias of __netPause (freeze sim/sun/camera so two captures are the same instant).
      //   __netVisualToggle(part, on)    → set .visible on kit meshes, part ∈ {membrane, web, nodes, tether, all}.
      //   __netRoi()                     → project the ceremony bag's mouth-rim ring + apex into screen space
      //                                    and report a deterministic ROI plus membrane material/env info.
      window.__netFreeze = (val) => window.__netPause(val);

      // Force one render while paused (the game loop early-returns before
      // render() when paused, so a visibility toggle would otherwise never
      // reach the canvas). Two calls flush the composer/renderer. Returns true.
      window.__netRender = () => {
        try { sceneManager?.render(); sceneManager?.render(); } catch (_e) {}
        return true;
      };

      // Grab the current #game-canvas as an opaque-black RGBA data URL. Used by
      // the gate harness to read back each toggle's frozen frame.
      window.__netGrab = () => {
        try {
          const cv = document.getElementById('game-canvas');
          if (!cv) return null;
          const flat = document.createElement('canvas');
          flat.width = cv.width; flat.height = cv.height;
          const ctx = flat.getContext('2d');
          ctx.fillStyle = '#000'; ctx.fillRect(0, 0, flat.width, flat.height);
          ctx.drawImage(cv, 0, 0);
          const url = flat.toDataURL('image/png');
          return url.length > 1000 ? url : null;
        } catch (_e) { return null; }
      };


      // Dev-only style override for live ceremony visuals: lineWidthPx = web thread width,
      // membraneOpacity = membrane material opacity. A null field is left untouched.
      window.__netWebStyle = (cfg = {}) => {
        try {
          const snap = {};
          for (const [key, vis] of (captureNetVisual?._activeVisuals ?? [])) {
            if (!vis?.useCeremony || !vis.kitHandle) continue;
            if (typeof cfg.lineWidthPx === 'number') {
              vis.kitHandle.coneMesh.material.linewidth = cfg.lineWidthPx;
            }
            if (typeof cfg.membraneOpacity === 'number') {
              vis.kitHandle.membraneMat.opacity = cfg.membraneOpacity;
            }
            snap[key] = {
              linewidth: vis.kitHandle.coneMesh.material.linewidth,
              membraneOpacity: vis.kitHandle.membraneMat?.opacity ?? null,
            };
          }
          return snap;
        } catch (e) { return { error: String((e && e.message) || e) }; }
      };

      // Dev-only membrane configuration + visibility A/B. The shipped membrane mesh is built hidden and
      // no FSM shows it; this forces it visible and applies material fields one at a time.
      // Fields: { visible, transmission, opacity, side('front'|'double'),
      //          renderOrder, depthWrite, roughness, sheen, envMapIntensity }.
      // Omitted fields are left untouched. Returns the applied values.
      window.__netMembraneCfg = (cfg = {}) => {
        try {
          const snap = {};
          for (const [key, vis] of (captureNetVisual?._activeVisuals ?? [])) {
            if (!vis?.useCeremony || !vis.kitHandle) continue;
            const mm = vis.kitHandle.membraneMesh, mat = vis.kitHandle.membraneMat;
            if (mm && typeof cfg.visible === 'boolean') mm.visible = cfg.visible;
            if (mat) {
              if (typeof cfg.transmission === 'number') mat.transmission = cfg.transmission;
              if (typeof cfg.opacity === 'number') mat.opacity = cfg.opacity;
              if (typeof cfg.renderOrder === 'number') mm.renderOrder = cfg.renderOrder;
              if (typeof cfg.depthWrite === 'boolean') mat.depthWrite = cfg.depthWrite;
              if (typeof cfg.roughness === 'number') mat.roughness = cfg.roughness;
              if (typeof cfg.sheen === 'number') mat.sheen = cfg.sheen;
              if (typeof cfg.envMapIntensity === 'number') mat.envMapIntensity = cfg.envMapIntensity;
              if (cfg.side === 'front') mat.side = 0;      // THREE.FrontSide
              else if (cfg.side === 'double') mat.side = 2; // THREE.DoubleSide
              mat.needsUpdate = true;
            }
            snap[key] = {
              visible: mm?.visible ?? null,
              opacity: mat ? +mat.opacity.toFixed(3) : null,
              transmission: mat ? +mat.transmission.toFixed(3) : null,
              side: mat ? mat.side : null,
              renderOrder: mm?.renderOrder ?? null,
            };
          }
          return snap;
        } catch (e) { return { error: String((e && e.message) || e) }; }
      };

      // Dev-only whale visibility toggle: zero-scales the scenario whale's instance so
      // |A − A_noWhale| isolates exactly the whale's pixels.
      let _whaleSavedMatrix = null;
      window.__netWhaleToggle = (on) => {
        try {
          const whale = _scenarioNet?.targetDebris;
          const df = debrisField;
          if (!whale || !df) return { ok: false, reason: 'no whale/debrisField' };
          const lookup = df._instanceLookup?.get(whale.id);
          const mesh = lookup && df.instancedMeshes?.[lookup.meshKey];
          if (!mesh) return { ok: false, reason: 'no instance/mesh' };
          if (!on) {
            if (!_whaleSavedMatrix) _whaleSavedMatrix = new THREE.Matrix4();
            mesh.getMatrixAt(lookup.instanceIndex, _whaleSavedMatrix);
            mesh.setMatrixAt(lookup.instanceIndex, new THREE.Matrix4().makeScale(0, 0, 0));
          } else if (_whaleSavedMatrix) {
            mesh.setMatrixAt(lookup.instanceIndex, _whaleSavedMatrix);
          }
          mesh.instanceMatrix.needsUpdate = true;
          return { ok: true, on: !!on };
        } catch (e) { return { ok: false, reason: String((e && e.message) || e) }; }
      };

      // Dev-only physics→screen projection: net.position, whale._scenePosition and the pod muzzle
      // through the camera, to check the RENDERED whale/bag sit where the physics says.
      window.__netProject = () => {
        try {
          const M = 1e-5; // 1 metre in scene units (same M as the probe)
          const cam = sceneManager?.camera;
          const renderer = sceneManager?.renderer;
          if (!cam || !renderer) return { error: 'no camera/renderer' };
          const bufW = renderer.domElement?.width ?? 0;
          const bufH = renderer.domElement?.height ?? 0;
          cam.updateMatrixWorld();
          cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
          const proj = (x, y, z) => {
            const v = new THREE.Vector4(x, y, z, 1)
              .applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix);
            if (v.w <= 0) return null;
            return [Math.round((v.x / v.w * 0.5 + 0.5) * bufW), Math.round((1 - (v.y / v.w * 0.5 + 0.5)) * bufH)];
          };
          const net = _scenarioNet;
          const whale = net?.targetDebris;
          const sp = whale?._scenePosition;
          const pod = (player && typeof player.getNetPodPosition === 'function') ? player.getNetPodPosition(0) : null;
          // Cone-containment: the whale in the ceremony kit's LOCAL frame.
          // local -Z = launch axis; inside the bag ⇔ local z ∈ [-coneH, 0] and local radius < mouthRadius(t).
          let whaleLocal = null, insideCone = null;
          try {
            const vis0 = captureNetVisual?._activeVisuals?.get('pod_0')
              ?? [...(captureNetVisual?._activeVisuals?.values() ?? [])].find(v => v?.useCeremony);
            const kh = vis0?.kitHandle;
            if (kh && sp) {
              kh.group.updateMatrixWorld(true);
              const lp = new THREE.Vector3(sp.x, sp.y, sp.z);
              kh.group.worldToLocal(lp);
              const zM = lp.z / M, rM = Math.hypot(lp.x, lp.y) / M;
              const mouthRM = kh.mouthRadius / M, coneHM = kh.coneHeight / M;
              const t = -zM / coneHM;
              whaleLocal = { zM: +zM.toFixed(2), rM: +rM.toFixed(2), t: +t.toFixed(2), mouthRadiusM: +mouthRM.toFixed(2), coneHeightM: +coneHM.toFixed(2) };
              // Shared predicate (same as probe + recorder) so the containment tools cannot drift.
              insideCone = isInsideCone(zM, rM, mouthRM, coneHM);
            }
          } catch (_e) {}
          return {
            bufW, bufH,
            netPos: net?.position ? proj(net.position.x * M, net.position.y * M, net.position.z * M) : null,
            whalePos: sp ? proj(sp.x, sp.y, sp.z) : null,
            podPos: pod ? proj(pod.x, pod.y, pod.z) : null,
            netToWhaleM: (net?.position && sp)
              ? +(Math.hypot(sp.x / M - net.position.x, sp.y / M - net.position.y, sp.z / M - net.position.z)).toFixed(2) : null,
            whaleLocal, insideCone,
          };
        } catch (e) { return { error: String((e && e.message) || e) }; }
      };

      window.__netVisualToggle = (part, on) => {
        try {
          const on2 = !!on;
          const snap = {};
          for (const [key, vis] of (captureNetVisual?._activeVisuals ?? [])) {
            if (!vis?.useCeremony || !vis.kitHandle) continue;
            const set = (m, v) => { if (m) m.visible = v; };
            if (part === 'all' || part === 'web') set(vis.kitHandle.coneMesh, on2);
            if (part === 'all' || part === 'membrane') set(vis.kitHandle.membraneMesh, on2);
            if (part === 'all' || part === 'nodes') {
              for (const w of vis.kitHandle.rimWeights) set(w, on2);
              set(vis.kitHandle.apexHub, on2);
            }
            if (part === 'all' || part === 'tether') set(vis.tetherLine, on2);
            snap[key] = {
              web: vis.kitHandle.coneMesh.visible,
              membrane: vis.kitHandle.membraneMesh?.visible ?? null,
              tether: vis.tetherLine.visible,
            };
          }
          return snap;
        } catch (e) { return { error: String((e && e.message) || e) }; }
      };

      window.__netRoi = () => {
        try {
          const cam = sceneManager?.camera;
          const renderer = sceneManager?.renderer;
          if (!cam || !renderer) return { error: 'no camera/renderer' };
          const bufW = renderer.domElement?.width
            ?? renderer.getSize(new THREE.Vector2()).width;
          const bufH = renderer.domElement?.height
            ?? renderer.getSize(new THREE.Vector2()).height;
          cam.updateMatrixWorld();
          cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
          const proj = cam.projectionMatrix;
          const v4 = new THREE.Vector4();
          const lp = new THREE.Vector3();

          let best = null;
          const visuals = {};
          for (const [key, vis] of (captureNetVisual?._activeVisuals ?? [])) {
            if (!vis?.useCeremony || !vis.kitHandle) continue;
            const kh = vis.kitHandle;
            kh.group.updateMatrixWorld(true);
            const mat = kh.group.matrixWorld;

            const pts = [];
            pts.push([0, 0, 0]);                       // apex
            pts.push([0, 0, -kh.coneHeight]);          // mouth centre
            const spokes = Math.max(8, kh.radialSpokes || 20);
            for (let s = 0; s < spokes; s++) {
              const a = (2 * Math.PI * s) / spokes;
              pts.push([
                Math.cos(a) * kh.mouthRadius,
                Math.sin(a) * kh.mouthRadius,
                -kh.coneHeight,
              ]);
            }
            let minPxX = Infinity, minPxY = Infinity, maxPxX = -Infinity, maxPxY = -Infinity;
            let behind = 0, off = 0;
            for (const [x, y, z] of pts) {
              v4.set(x, y, z, 1).applyMatrix4(mat).applyMatrix4(cam.matrixWorldInverse).applyMatrix4(proj);
              if (v4.w <= 0) { behind++; continue; }
              const nx = v4.x / v4.w, ny = v4.y / v4.w;
              if (nx < -1 || nx > 1 || ny < -1 || ny > 1) off++;
              const px = (nx * 0.5 + 0.5) * bufW;
              const py = (1 - (ny * 0.5 + 0.5)) * bufH;
              if (px < minPxX) minPxX = px;
              if (py < minPxY) minPxY = py;
              if (px > maxPxX) maxPxX = px;
              if (py > maxPxY) maxPxY = py;
            }
            if (!isFinite(minPxX)) continue;
            const x0 = Math.max(0, Math.round(minPxX - 1));
            const y0 = Math.max(0, Math.round(minPxY - 1));
            const x1 = Math.min(bufW, Math.round(maxPxX + 1));
            const y1 = Math.min(bufH, Math.round(maxPxY + 1));
            // camInsideBag: camera inside the cone (local z in [-coneH,0], radius < mouthRadius there).
            let camInsideBag = false;
            try {
              lp.copy(cam.position);
              kh.group.worldToLocal(lp);
              const r = Math.hypot(lp.x, lp.y);
              const t = -lp.z / Math.max(1e-9, kh.coneHeight);
              if (t >= 0 && t <= 1 && r < kh.mouthRadius * (t + 0.05)) camInsideBag = true;
            } catch {}
            const entry = {
              key,
              roi: { x0, y0, x1, y1 },
              roiClipped: behind > 0 || off > 0,
              roiAreaPx: Math.max(0, (x1 - x0) * (y1 - y0)),
              camInsideBag,
              behindPoints: behind,
              offPoints: off,
              camDM: kh.group
                ? +((kh.group.getWorldPosition(new THREE.Vector3()).distanceTo(cam.position)) / 1e-5).toFixed(1)
                : null,
            };
            visuals[key] = entry;
            if (!best || entry.roiAreaPx > best.roiAreaPx) best = entry;
          }
          const out = { bufW, bufH, visuals };
          if (best) {
            const kh = visuals[best.key] && captureNetVisual._activeVisuals.get(best.key)?.kitHandle;
            if (kh) {
              out.primary = best.key;
              out.roi = best.roi;
              out.roiClipped = best.roiClipped;
              out.camInsideBag = best.camInsideBag;
              out.membrane = {
                visible: kh.membraneMesh?.visible ?? null,
                opacity: kh.membraneMat ? +kh.membraneMat.opacity.toFixed(3) : null,
                transmission: kh.membraneMat ? +kh.membraneMat.transmission.toFixed(3) : null,
                roughness: kh.membraneMat ? +kh.membraneMat.roughness.toFixed(2) : null,
                envMapIntensity: kh.membraneMat ? +kh.membraneMat.envMapIntensity.toFixed(2) : null,
                envMapSet: !!kh.membraneMat?.envMap,
                sceneEnvSet: !!sceneManager?.scene?.environment,
              };
            }
          }
          return out;
        } catch (e) { return { error: String((e && e.message) || e) }; }
      };

      //   window.__netContentsBox() → the ceremony kit handle's stored contents spec exactly as the
      //   floor/chord maths sees it: the 15-number box (metres for lengths, unitless rotation rows)
      //   + the full drape state (drape/cinch/jiggle).
      window.__netContentsBox = () => {
        try {
          const M = 0.00001;
          const vis0 = captureNetVisual?._activeVisuals?.get('pod_0')
            ?? [...(captureNetVisual?._activeVisuals?.values() ?? [])].find(v => v?.useCeremony);
          const kh = vis0?.kitHandle;
          if (!kh) return null;
          const b = kh._contentsBox;
          return {
            drape: kh._drape ?? 0,
            cinchFrac: kh._cinchFrac ?? 0,
            jigglePhase: kh._jigglePhase ?? 0,
            jiggleAmpM: +((kh._jiggleAmp ?? 0) / M).toFixed(4),
            contentsZM: +((kh._contentsZ ?? 0) / M).toFixed(4),
            contentsRadiusM: +((kh._contentsR ?? 0) / M).toFixed(4),
            box: b ? {
              ox: +(b.ox / M).toFixed(4), oy: +(b.oy / M).toFixed(4), oz: +(b.oz / M).toFixed(4),
              r00: b.r00, r01: b.r01, r02: b.r02,
              r10: b.r10, r11: b.r11, r12: b.r12,
              r20: b.r20, r21: b.r21, r22: b.r22,
              hx: +(b.hx / M).toFixed(4), hy: +(b.hy / M).toFixed(4), hz: +(b.hz / M).toFixed(4),
            } : null,
          };
        } catch (e) { return { error: String((e && e.message) || e) }; }
      };
      // Armed cinch freeze: pins the pixel gate's capture instant to a probe quantity, never a
      // wall-clock poll (under the 0.1 s dt cap the beat's wall duration varies 8–20+ s with
      // headless frame rate). Freezes the sim ITSELF on the first frame where the ceremony kit's
      // cinchFrac reaches the target during the CINCH beat (frame-quantized to ≤ 2.5 % of the cinch).
      //   __netArmCinchFreeze(target) → arm (null/omitted disarms)
      //   __netCinchFreezeStatus()    → { armed, target, fired }
      // Dev-only; one boolean check per frame when disarmed.
      const _CINCH_FREEZE = { armed: false, target: 0, fired: null };
      window.__netArmCinchFreeze = (target) => {
        if (typeof target === 'number' && isFinite(target)) {
          _CINCH_FREEZE.armed = true;
          _CINCH_FREEZE.target = target;
          _CINCH_FREEZE.fired = null;
        } else {
          _CINCH_FREEZE.armed = false;
          _CINCH_FREEZE.fired = null;
        }
        return { armed: _CINCH_FREEZE.armed, target: _CINCH_FREEZE.target };
      };
      window.__netCinchFreezeStatus = () => ({
        armed: _CINCH_FREEZE.armed,
        target: _CINCH_FREEZE.target,
        fired: _CINCH_FREEZE.fired,
      });
      // Called once per frame from gameLoop, right after __netProbeTick (after updateCamera + render),
      // so the frame the freeze holds is exactly the frame this check observes. The beatKey conjunct
      // is load-bearing: cinchFrac stays 1 through REELING/BERTHED, so without it a late cinch would
      // freeze a SECURED_SETTLE frame and call it CINCH.
      window.__netCinchFreezeTick = () => {
        if (!_CINCH_FREEZE.armed) return;
        try {
          const c = cameraSystem?._netCeremony;
          const beat = c?.beats?.[c.beatIndex];
          if (beat?.key !== 'CINCH') return;
          // Allocation-free kit-handle lookup (per-frame path).
          const av = captureNetVisual?._activeVisuals;
          let vis0 = av?.get('pod_0');
          if (!vis0 && av) for (const v of av.values()) { if (v?.useCeremony) { vis0 = v; break; } }
          const cinchFrac = vis0?.kitHandle?._cinchFrac;
          if (typeof cinchFrac !== 'number' || cinchFrac < _CINCH_FREEZE.target) return;
          _CINCH_FREEZE.fired = {
            cinchFrac: +cinchFrac.toFixed(3),
            beatKey: beat.key,
            beatPhase: +(c.beatTimer / beat.duration).toFixed(3),
            netState: _scenarioNet?.state ?? null,
          };
          _CINCH_FREEZE.armed = false;   // one-shot
          window.__netPause(true);       // the SAME pause path the manual freeze uses
        } catch (_e) { /* freeze hook must never break the game loop */ }
      };
      // Armed beat-PHASE freeze: pins the fabric gate's per-beat capture instants to the ceremony
      // clock, never a wall-clock poll. Phase-keyed sibling of the cinch freeze: pauses the sim on
      // the first frame where beatTimer/beat.duration reaches the target phase DURING the named
      // beat (frame-quantized to ≤ 0.1/duration of the phase). CINCH keeps the cinch hook
      // (cinchFrac is the composition quantity there); this hook is for the other beats.
      //   __netArmBeatFreeze(beatKey, targetPhase) → arm (null disarms)
      //   __netBeatFreezeStatus()                 → { armed, beatKey, targetPhase, fired }
      // Dev-only; one boolean check per frame when disarmed.
      const _BEAT_FREEZE = { armed: false, beatKey: null, targetPhase: 0, fired: null };
      window.__netArmBeatFreeze = (beatKey, targetPhase) => {
        if (typeof beatKey === 'string' && typeof targetPhase === 'number' && isFinite(targetPhase)) {
          _BEAT_FREEZE.armed = true;
          _BEAT_FREEZE.beatKey = beatKey;
          _BEAT_FREEZE.targetPhase = targetPhase;
          _BEAT_FREEZE.fired = null;
        } else {
          _BEAT_FREEZE.armed = false;
          _BEAT_FREEZE.beatKey = null;
          _BEAT_FREEZE.fired = null;
        }
        return { armed: _BEAT_FREEZE.armed, beatKey: _BEAT_FREEZE.beatKey, targetPhase: _BEAT_FREEZE.targetPhase };
      };
      window.__netBeatFreezeStatus = () => ({
        armed: _BEAT_FREEZE.armed,
        beatKey: _BEAT_FREEZE.beatKey,
        targetPhase: _BEAT_FREEZE.targetPhase,
        fired: _BEAT_FREEZE.fired,
      });
      // Same call-site and same-frame doctrine as the cinch tick (after __netProbeTick, post
      // updateCamera + render). The beatKey conjunct is load-bearing: beatTimer keeps its value when
      // a beat force-advances or the ceremony exits, so without it a late arm could freeze a frame
      // from the WRONG beat. A beat whose phase never reaches the target (e.g. APPROACH_DOLLY
      // force-advancing on NET_BRAKE_FIRED below it) never fires — the harness fails loudly
      // instead of certifying a mis-timed still.
      window.__netBeatFreezeTick = () => {
        if (!_BEAT_FREEZE.armed) return;
        try {
          const c = cameraSystem?._netCeremony;
          // `active` is load-bearing alongside the beatKey conjunct: beatIndex and beatTimer KEEP their
          // values when the ceremony exits, so a late arm would fire on a frame whose camera has moved
          // on and label it with the beat's name. A missed target must fail loudly in the harness.
          if (c?.active !== true) return;
          const beat = c.beats?.[c.beatIndex];
          if (!beat || beat.key !== _BEAT_FREEZE.beatKey) return;
          if (!(beat.duration > 0)) return;          // no phase without a duration
          const phase = c.beatTimer / beat.duration;
          if (!(phase >= _BEAT_FREEZE.targetPhase)) return;
          _BEAT_FREEZE.fired = {
            beatKey: beat.key,
            beatPhase: +phase.toFixed(3),
            netState: _scenarioNet?.state ?? null,
          };
          _BEAT_FREEZE.armed = false;   // one-shot
          window.__netPause(true);       // the SAME pause path the manual freeze uses
        } catch (_e) { /* freeze hook must never break the game loop */ }
      };
      console.info('[netRoi] ready. __netRoi(), __netVisualToggle(part, on), __netFreeze(true).');


      // Menu→sim handoff apparent-size probe. Analytic (no pixel classification): projects each
      // model's bounding sphere through its own camera to a vertical screen-height fraction.
      //   hero  = receding menu MenuScene3D Mother at the handoff (orbitR→8)
      //   ship  = sim PlayerSatellite in chase at INTRO_START_SCALE (the cut)
      // fracH  = 2·atan(radius / distance) / vFOV — units cancel per model.
      window.__handoffProbe = () => {
        const out = {};
        try {
          const ms = menuScreen && menuScreen._menuScene3D;
          if (ms && ms.camera && ms._mother) {
            const box = new THREE.Box3().setFromObject(ms._mother);
            const r = box.getBoundingSphere(new THREE.Sphere()).radius;
            const vfov = degToRad(ms.camera.fov);
            const dStart = ms._departureBaseOrbitR; // 5.5 (idle)
            const dEnd = ms._departureOrbitR;        // 8.0 (fully receded @ handoff)
            out.hero = {
              fovDeg: ms.camera.fov, radius: r, distIdle: dStart, distHandoff: dEnd,
              fracIdle: 2 * Math.atan(r / dStart) / vfov,
              fracHandoff: 2 * Math.atan(r / dEnd) / vfov,
            };
          }
          if (player && cameraSystem && cameraSystem.camera && cameraSystem.chase) {
            const box = new THREE.Box3().setFromObject(player);
            const r = box.getBoundingSphere(new THREE.Sphere()).radius;
            const vfov = degToRad(cameraSystem._baseFov || cameraSystem.camera.fov);
            const ob = cameraSystem.chase.offsetBehind;
            const oa = cameraSystem.chase.offsetAbove;
            const chaseDist = Math.hypot(ob, oa);
            const scale = Constants.EARTH.INTRO_START_SCALE;
            out.sim = {
              fovDeg: cameraSystem._baseFov || cameraSystem.camera.fov,
              radius: r, chaseDist, scale,
              distCut: chaseDist * scale, distSettled: chaseDist,
              fracCut: 2 * Math.atan(r / (chaseDist * scale)) / vfov,
              fracSettled: 2 * Math.atan(r / chaseDist) / vfov,
            };
          }
          if (out.hero && out.sim) {
            out.matchRatio = out.sim.fracCut / out.hero.fracHandoff; // want ≈1.0 (<20% off)
            // Solve the scale that makes ship apparent size == hero-at-handoff:
            // 2·atan(r/(chaseDist·s)) = fracHandoff·vfov → s = r / (chaseDist·tan(θ/2))
            const vfov = degToRad(cameraSystem._baseFov || cameraSystem.camera.fov);
            const theta = out.hero.fracHandoff * vfov;
            const t = Math.tan(theta / 2);
            out.suggestedScale = t > 0 ? out.sim.radius / (out.sim.chaseDist * t) : null;
          }
        } catch (e) {
          out.error = String(e && e.message || e);
        }
        return out;
      };
      console.info('[handoffProbe] ready. __handoffProbe() → analytic hero/ship apparent-size + suggestedScale.');
    }
  } catch (e) {
    console.warn('[netShot] hook setup failed:', e);
  }

  // --- Play log (js/systems/PlayRecorder.js): always on, memory only, saved from the help page's "Save play log" button. ---
  // READ-ONLY: it listens and reads; every field read is wrapped inside the recorder (a missing field logs null).
  try {
    const _pcPos = { x: 0, y: 0, z: 0 }, _pcVel = { x: 0, y: 0, z: 0 }, _ppPos = { x: 0, y: 0, z: 0 }, _ppVel = { x: 0, y: 0, z: 0 };
    const _selfHome = /DOCKED|HOLDING_CATCH|RELOADING|DOCKING/;
    const _M = Constants.SCENE_UNITS_PER_METER;
    const _rangeToTarget = () => {
      const t = targetSelector.getActiveTarget();
      const sp = t && t._scenePosition;
      if (!sp) return null;
      const pp = player.getPosition();
      return Math.hypot(sp.x - pp.x, sp.y - pp.y, sp.z - pp.z) / _M;
    };
    /** The pieces laid out for the current mission (welcome-field pieces of this chapter): id, name, kg, m, range m, spin deg/s, drift m/s. */
    const _pieceTable = () => {
      const mission = scoringSystem.getMissionNumber();
      const pp = player.getPosition();
      const po = player.getOrbitalElements();
      let haveVp = false;
      try { orbitToSceneCartesianInto(po, _ppPos, _ppVel); haveVp = true; } catch (_e) { haveVp = false; }
      const rows = [];
      for (const d of debrisField.debrisList) {
        if (!d.alive || !d.welcomeSpawn || d.welcomeChapter !== mission || d._captured || d.hazard || d._disposed) continue;
        const sp = d._scenePosition;
        let driftMps = null;
        if (haveVp && d.orbit) {
          try { orbitToSceneCartesianInto(d.orbit, _pcPos, _pcVel); driftMps = Math.hypot(_pcVel.x - _ppVel.x, _pcVel.y - _ppVel.y, _pcVel.z - _ppVel.z) * 1000; } catch (_e) { driftMps = null; }
        }
        rows.push({
          id: d.id, name: d.name || d.type || null, massKg: d.mass, sizeM: d.sizeMeter,
          distM: sp ? Math.hypot(sp.x - pp.x, sp.y - pp.y, sp.z - pp.z) / _M : null,
          spinDegS: Number.isFinite(d.tumbleRate) ? d.tumbleRate * 180 / Math.PI : null,
          driftMps,
        });
      }
      for (const r of rows) for (const k of ['massKg', 'sizeM', 'distM', 'spinDegS', 'driftMps']) r[k] = Number.isFinite(r[k]) ? Math.round(r[k] * 100) / 100 : null;
      return { mission, rows };
    };
    _playRecorder = new PlayRecorder({
      eventBus, Events,
      win: window,
      missionTime: () => gameState.missionTime,
      metaProbe: () => ({
        game: Constants.VERSION_LABEL,
        fieldSeed: _fieldSeed,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        input: _glassBoot ? 'touch' : 'mouse',
        mission: scoringSystem.getMissionNumber(),
      }),
      pieces: _pieceTable,
      fields: {
        mission: () => scoringSystem.getMissionNumber(),
        beat: () => { const c = missionCoach._seq && missionCoach._seq.current(); return c ? c.id : onboardingDirector.getActiveBeatId(); },
        catches: () => gameState.debrisCleared,
        nets: () => captureNetSystem.getMotherNetCount(),
        gasKg: () => resourceSystem.coldGas * Constants.OCTOPUS_CORE_COLD_GAS / Constants.COLD_GAS_MAX,
        argonKg: () => engineGasKg(resourceSystem),
        battery: () => resourceSystem.battery,
        heatC: () => resourceSystem.getThermalSource().tempC,
        target: () => { const t = targetSelector.getActiveTarget(); return t ? t.id : null; },
        targetM: _rangeToTarget,
        daughtersOut: () => armManager.arms.filter((a) => !_selfHome.test(String(a.state))).length,
        floor: () => ((ladderController && ladderController.isActive()) ? ladderController.currentFloor() : null),
        // Newest native-frame rate from the quality tier's history (filled in normal play, not only under the perf overlay:
        // gameplay frames after the warmup, one per native frame; empty after a tier change or a screen change -> null).
        fps: () => (_fpsHistory.length ? Math.round(_fpsHistory[_fpsHistory.length - 1]) : null),
      },
    });
    // Short play notes, sent quietly in the background (telemetry 6, DECISIONS §120/§123). Before the recorder starts: it builds
    // each note on a microtask, after the log has the event that ended the span. Both the notes and "Report a problem" hand
    // their content to the ONE outbox (js/core/ReportOutbox.js): saved first, sealed, sent to the Nostr servers and ntfy.sh.
    // A failure here must not skip the recorder's start below (storage defaults inside the outbox, wrapped).
    let _reportOutbox = null;
    try { _reportOutbox = createReportOutbox({ win: window, isDevHost, getInput: () => (_glassBoot ? 'touch' : 'mouse'), demo: () => showMode.isOn() }); }
    catch (e) { console.warn('[main] report outbox setup failed:', e); }
    const _reportSubmit = (c) => (_reportOutbox ? _reportOutbox.submit(c) : Promise.resolve('off'));
    wirePlayNotes({ win: window, doc: document, bus: eventBus, recorder: _playRecorder, submit: _reportSubmit, enabled: () => settingsManager.getPlayNotes() });
    _playRecorder.start();
    // What the comms panel really draws (the raw COMMS_MESSAGE also carries held or dropped lines). The original runs first;
    // its behaviour and return value are unchanged.
    const _cp = hud && hud.commsPanel;
    if (_cp && typeof _cp._pushShown === 'function') {
      const _origPushShown = _cp._pushShown;
      _cp._pushShown = function (...args) {
        const r = _origPushShown.apply(this, args);
        try { _playRecorder.noteCoachLine(args[0]); } catch (_e) { /* the log never breaks the panel */ }
        return r;
      };
    }
    if (hotkeyOverlay && typeof hotkeyOverlay.setPlayLog === 'function') hotkeyOverlay.setPlayLog(_playRecorder);   // the help page's button (works on the live site)
    // The "Rate mission" button at a mission's end (dev hosts only: this Mac, or the iPad over --lan; null on the public site).
    wireRateMission({ doc: document, win: window, gameState, recorder: _playRecorder, getInput: () => (_glassBoot ? 'touch' : 'mouse') });
    // "Report a problem" (Telemetry 6, DECISIONS §120/§123): the pause card's button and the side drawer's button both open it.
    // Built on every host (the public site too; nothing leaves the page until the outbox, `submit`, is wired). The picture is
    // the 3D view only (the panels' text comes with the play log): `sceneManager.render()` then, in the SAME task, the WebGL
    // canvas is drawn onto a 2D canvas (valid with preserveDrawingBuffer off, SceneManager.js:88-98), at most 800 px wide over
    // black (as LibraryPane's photo). The paused loop does not render (gameLoop), so this render is the one frame; if the
    // picture is still blank a second render flushes the composer (as `window.__netRender`).
    let _reportShotRenders = 0;   // how many renders the last picture needed (1, or 2 when the first read blank)
    const captureShot = () => {
      try {
        const cv = sceneManager && sceneManager.renderer && sceneManager.renderer.domElement;
        if (!cv || !(cv.width > 0) || !(cv.height > 0)) return null;
        const grab = () => {
          const w = Math.min(800, cv.width);
          const h = Math.max(1, Math.round(cv.height * w / cv.width));
          const c2 = document.createElement('canvas');
          c2.width = w; c2.height = h;
          const ctx = c2.getContext('2d');
          if (!ctx) return null;
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(cv, 0, 0, cv.width, cv.height, 0, 0, w, h);
          return { c2, ctx, w, h };
        };
        const lit = (g) => {   // any pixel above near-black on a coarse grid
          const px = g.ctx.getImageData(0, 0, g.w, g.h).data;
          for (let i = 0; i < px.length; i += 4 * 37) if (px[i] > 12 || px[i + 1] > 12 || px[i + 2] > 12) return true;
          return false;
        };
        sceneManager.render();
        _reportShotRenders = 1;
        let g = grab();
        if (g && !lit(g)) { sceneManager.render(); _reportShotRenders = 2; g = grab(); }
        if (!g) return null;
        const url = g.c2.toDataURL('image/jpeg', 0.7);
        const i = typeof url === 'string' ? url.indexOf(',') : -1;
        if (i < 0 || url.length < 64) return null;
        return { w: g.w, h: g.h, mime: 'image/jpeg', b64: url.slice(i + 1) };
      } catch (_e) { return null; }
    };
    _reportProblem = wireReportProblem({
      doc: document, win: window, recorder: _playRecorder, captureShot, submit: _reportSubmit,
      getMission: () => scoringSystem.getMissionNumber(),
      getFloor: () => ((ladderController && ladderController.isActive()) ? ladderController.currentFloor() : null),
    });
    if (isDevHost()) window.__reportProblem = {
      open: () => _reportProblem.open(), isOpen: () => _reportProblem.isOpen(), lastContent: () => _reportProblem.lastContent,
      shotRenders: () => _reportShotRenders,
    };
    // `refs`: the game objects the scripted driver (scripts/play/drive-training.mjs) reads; the same set the old per-session drivers
    // reached through a route that appended a hook to this file. Dev host only.
    if (isDevHost()) window.__playLog = {
      snapshot: () => _playRecorder.snapshot(), download: () => _playRecorder.download(),
      note: (t) => _playRecorder.noteText(t), elapsedMs: () => _playRecorder.elapsedMs(),
      refs: () => ({ eventBus, Events, commsSystem, hud, gameState, missionCoach, onboardingDirector, targetSelector, player, captureNetSystem, inputManager, autopilotSystem, resourceSystem, debrisField, TimeAuthority, Constants, lassoSystem, armManager, railIndicator, despinLaser, cameraSystem, scoringSystem, _simClock }),
    };
  } catch (e) {
    console.warn('[main] play log setup failed:', e);
  }

  _bootMark('init() complete. First rAF scheduled');
  _scheduleNextFrame();
}

// ============================================================================
// GAME LOOP
// ============================================================================

/**
 * Diagnostic emitter for `?logPause=1`. Flushes a one-line summary every ~1 s
 * with the current `gameFlowManager.paused` flag, `gameState.currentState`,
 * and the rendered/skipped frame counts since the last emit. Opt-in only
 * (gated by `_logPauseEnabled` at every call site); zero overhead in normal
 * play. Module scope so the gameLoop can call it without per-frame allocation.
 *
 * @param {number} timestamp - rAF high-res timestamp (ms)
 * @param {boolean} skippedThisFrame - true if pause early-return fired
 */
function _emitPauseDiagnostic(timestamp, skippedThisFrame) {
  if (timestamp - _logPauseLastEmit < 1000) return;
  _logPauseLastEmit = timestamp;
  const rendered = _logPauseFramesRendered;
  const skipped = _logPauseFramesSkipped;
  _logPauseFramesRendered = 0;
  _logPauseFramesSkipped = 0;
  // AudioContext state: 'running' while paused = audio scheduler ticking
  // at 44.1 kHz, keeping an efficiency core warm and preventing low-power state.
  const audioCtxState = (audioSystem && audioSystem.ctx)
    ? audioSystem.ctx.state
    : 'n/a';
  // frameInterval = the throttle target the schedule policy picked
  // for this state (0 = display refresh, 33 = 30 fps menu, 200 = 5 fps pause).
  const intervalMs = _getScheduleIntervalMs();
  console.log(
    `[logPause] state=${gameState.currentState} paused=${gameFlowManager.paused} `
    + `hidden=${document.hidden} blurred=${_windowBlurred} `
    + `lastFrameSkipped=${skippedThisFrame} rendered/s=${rendered} skipped/s=${skipped} `
    + `audioCtx=${audioCtxState} frameInterval=${intervalMs}ms`,
  );
}

/**
 * ONE rule: whatever rides with the mother is drawn exactly when she is. Her visibility is `player.visible` (the floor-4/5
 * ship-is-icon costume writes it through SceneManager._ladderShip, the menu and the Ships step of `-` write it too). The
 * held DEBRIS follows through DebrisField (live read in both held-piece writers, plus an edge redraw here, since a floor
 * change lands after this frame's field update); the net / leash / lasso / furnace drawings hang on motherCarriedRoot.
 */
function _syncMotherCarried() {
  if (motherCarriedRoot && player) motherCarriedRoot.visible = player.visible !== false;
  const hidden = player ? player.visible === false : false;
  const armMask = (armManager && typeof armManager.syncAttachedWithMother === 'function') ? armManager.syncAttachedWithMother(hidden) : 0;
  if (debrisField && typeof debrisField.syncHeldWithMother === 'function') debrisField.syncHeldWithMother(armMask);
}

function gameLoop(timestamp) {
  // One-shot mark on the very first rAF dispatch (?logBoot=1): the delta from
  // "init() complete" measures rAF latency, separate from the first render() cost.
  if (_logBootEnabled && !_bootFirstFrameMarked) {
    _bootMark('first gameLoop() entry (rAF fired)');
  }
  // Duplicate-loop guard. Every rAF callback of one animation frame receives the SAME
  // DOMHighResTimeStamp, so a second entry with an identical timestamp is always a duplicate
  // scheduled loop. Return WITHOUT touching _rafScheduled and WITHOUT rescheduling — the extra
  // loop dies here; the frame's real entry already owns the reschedule.
  if (timestamp === _lastLoopTs) return;
  _lastLoopTs = timestamp;
  // Clear the dedup flag so wakeups can re-schedule. The next frame is scheduled only at the end
  // (when we want to keep running); wake hooks call `_scheduleNextFrame()` to restart after an inert period.
  _rafScheduled = false;

  // Skip work entirely when the tab is hidden. Reset lastTime so the first frame after resume has a
  // small dt (not a multi-second spike). We do NOT schedule the next frame — `visibilitychange` wakes us.
  if (document.hidden) {
    lastTime = timestamp;
    return;
  }
  // Show mode: an untouched start screen is a still picture after 2 min (both loops). Checked BEFORE the blurred branch
  // on purpose: a frozen menu does not keep the 30 fps presents (§14.1) that a blurred window otherwise needs.
  if (_menuShouldFreeze(timestamp)) return;
  // Window blurred (§14.1; user clicked another macOS app, browser window may still be fully VISIBLE).
  // The sim halts (zero update work, dt frozen via lastTime), but the canvas layer is KEPT ALIVE by
  // re-presenting one frame on EVERY blurred wake (~30 fps schedule, see _getScheduleIntervalMs):
  // after seconds with no present, Chromium's compositor purges the layer's tiles and the visible-but-
  // unfocused window shows a flickering BLACK RECTANGLE (probe evidence: js/core/BlackFrameProbe.js
  // dumps — rAF starvations with visibilityState 'visible'). Cadences of 1 per 2 s and 5 Hz still
  // flickered on Chrome 152 + ANGLE-Metal. Presenting at ~30 fps keeps the §14.1 energy goal
  // ("GPU idles when switching apps").
  if (_windowBlurred) {
    lastTime = timestamp;
    _blurKeepalivePresentTs = timestamp;
    try {
      if (earth) earth.tickStrips(); // st7: earth.update does not run here, so the Earth picture strips would stall
      _syncMotherCarried();
      if (sceneManager) sceneManager.render();
      if (blackFrameProbe) blackFrameProbe.tick(timestamp);
    } catch (_e) { /* keepalive must never break the halt path */ }
    _scheduleNextFrame(); // ~33 ms interval while blurred (_getScheduleIntervalMs)
    return;
  }

  // Measure the display's real rAF cadence (median of the last SAMPLE_WINDOW deltas → FrameSched.medianPeriodMs).
  // UNPAUSED GAMEPLAY entries only, skipped ticks included (the sample measures the DISPLAY, not the draw rate):
  // menu/shop/briefing run on a ~33 ms setTimeout throttle and ESC pause on 200 ms, both under MAX_SAMPLE_MS,
  // and would enter the window as fake cadence. Deltas above MAX_SAMPLE_MS are scheduling gaps, not cadence.
  // `_lastRafTs` still advances on every entry so the first gameplay delta is against a real neighbour.
  if (_lastRafTs > 0 && gameState.isGameplay() && !gameFlowManager.paused) {
    const _rafDelta = timestamp - _lastRafTs;
    if (_rafDelta > 0 && _rafDelta <= MAX_SAMPLE_MS) {
      _rafDeltas.push(_rafDelta);
      if (_rafDeltas.length > SAMPLE_WINDOW) _rafDeltas.shift();
    }
  }
  _lastRafTs = timestamp;

  // Debug overlay frame time: recorded on DRAWN frames only, below — a skipped tick is not a frame
  // (recording on every rAF entry against `lastTime` painted a sawtooth under the 10 fps hold).

  if (gameFlowManager.paused) {
    audioSystem.stopThrusterHum();
    audioSystem.stopDeltaVAlarm();
    // Suspend ctx via the centralised policy helper.
    _syncAudioCtxState();
    // Hide the HUD overlay so CSS animations + composite work on `.hud-panel` stop. Idempotent.
    _setHudHidden(true);
    if (_logPauseEnabled) {
      _logPauseFramesSkipped++;
      _emitPauseDiagnostic(timestamp, true);
      _emitRafCallerDiagnostic(timestamp);
    }
    // Do NOT schedule next rAF — let the browser compositor sleep; `PAUSE_RESUME` / `PAUSE_MENU`
    // handlers wake the loop. Pumping rAF at display refresh while paused kept the compositor in
    // 120 Hz mode (~40 % of the Renderer-process GPU on macOS).
    return;
  }
  if (_logPauseEnabled) {
    _logPauseFramesRendered++;
    _emitPauseDiagnostic(timestamp, false);
  }
  // Active frame — schedule the next rAF here (not at the top) so the `document.hidden` and
  // `gameFlowManager.paused` early-returns above genuinely halt the loop.
  _scheduleNextFrame();

  // Render policy: ONE viewCover signal per frame, computed HERE so both consumers read the same value —
  // the frame SCHEDULER below ('partial' = a workbench drawer is open → held-world heartbeat) and the
  // paint skip at the render site ('full' = an opaque plate covers the canvas → composer + HUD write skipped).
  // _workbenchPaneOpen is the same signal that zeroes the world clock through TimeAuthority.calmCap.
  const _cover = viewCover({
    codexVisible: !!(codexViewerUI && codexViewerUI.isVisible && codexViewerUI.isVisible()),
    shopVisible: !!(shopScreen && shopScreen.visible),
    paneOpen: _workbenchPaneOpen,
  });
  const _skipPaint = coverSkipsPaint(_cover, { diagnosticsArmed: !!blackFrameProbe || !!devShotGate.requested });

  // Adaptive frame schedule (FrameSched). Draw every Nth REFRESH by frame counting; a skipped
  // refresh skips the WHOLE tick (sim + render) after the reschedule above, so `dt` accumulates to
  // the drawn frame — identical to a slower display. Gameplay only: menus/pause/hidden/blur keep
  // their interval throttles above. Diagnostics that read the framebuffer force native
  // (?bfp; a pending ?shot capture) — same law as coverSkipsPaint.
  _schedTick++;
  if (gameState.isGameplay()) {
    const _dragS = (cameraSystem && cameraSystem._ladderCam) ? cameraSystem._ladderCam.drag : null;
    // ONE reused args object (the _taFrameArgs pattern) and the CACHED cadence median — a skipped
    // tick must stay near-free: no object literal nor 30-sample clone+sort here at native refresh;
    // the median refreshes on drawn ticks below.
    _planArgs.cover = _cover;
    _planArgs.nowMs = timestamp;
    _planArgs.lastInputMs = _schedLastInputMs;
    _planArgs.riding = _launchCeremonyLive
      || !!(ladderController && ladderController.isRiding && ladderController.isRiding());
    _planArgs.dragLive = !!(_dragS && (_dragS.isDragging
      || Math.abs(_dragS.velocityTheta) > 6e-3 || Math.abs(_dragS.velocityPhi) > 6e-3));   // rad/s (1e-4 rad per frame at 60 fps)
    _planArgs.mechLive = _mechLive;
    // Floors 4-5 at a calm picture rest at MAP_REST_FPS (FrameSched.mapRest). Allocation-free reads (floorId, not getState).
    // Skipped ticks still advance gameplay time: lastTime moves on drawn ticks only, so realDt below spans the skipped ones.
    {
      _planArgs.mapRest = FrameSched.mapRestFrom(_mapRestArgs, {
        ladderController, riding: _planArgs.riding, mapClock, gameFlowManager, cameraSystem, perf: Constants.PERF,
      });
      const _mf = _mapRestArgs.floor;
      _mapFloorSettled = (_mf != null && Constants.PERF.MAP_FLOORS.includes(_mf)) ? _mf : null;
    }
    _planArgs.periodMs = _rafPeriodMs;
    const _sched = FrameSched.plan(_planArgs);
    _frameSched.mode = _sched.mode;
    _frameSched.n = (blackFrameProbe || devShotGate.requested) ? 1 : _sched.n;
    if (!FrameSched.shouldDraw(_schedTick, _frameSched.n)) {
      if (_logPauseEnabled) _logPauseFramesSkipped++;
      return; // whole tick skipped — next rAF is already scheduled
    }
    // Drawn tick: refresh the cached cadence median at the DRAW rate (10/s under hold, 60 at rest,
    // native under boost), not every rAF entry. A ≤ 100 ms lag is invisible; N only errs toward
    // drawing more (a stale, larger period → a smaller N).
    _rafPeriodMs = FrameSched.medianPeriodMs(_rafDeltas);
  } else {
    _mapFloorSettled = null;
    _frameSched.mode = 'rest';
    _frameSched.n = 1;
    // Gameplay is not running — reset the mechLive latch so a stale "moving" read can never
    // survive into the next gameplay tick.
    _mechLive = false;
  }

  // Delta time in seconds (cap to prevent spiral of death)
  const realDt = Math.min((timestamp - lastTime) / 1000, 0.1);
  // Debug overlay frame time — DRAWN frames only, unclamped: the true time between two presented
  // frames (100 ms under the 10 fps hold; 8.3 under boost on 120 Hz), never a skipped-tick ramp.
  if (debugOverlay && lastTime > 0) debugOverlay.recordFrame(timestamp - lastTime);
  lastTime = timestamp;

  // Quality tier FPS sampling + auto-adapt. After the paused early-return so we never feed inflated
  // frametimes (pause keeps `lastTime` stale) into the runtimeAdapt window. Uses the cap-clamped
  // `realDt`; computed locally because getLastFps() on DebugOverlay isn't gated on pause.
  if (realDt > 0) {
    // Perf warmup/settle guard — start the clock on the first active frame so the GPU probe +
    // runtimeAdapt below ignore startup transients (see Constants.PERF.ADAPT_WARMUP_MS).
    if (_perfSettleUntil === 0) _perfSettleUntil = timestamp + Constants.PERF.ADAPT_WARMUP_MS;
    const fps = 1 / realDt;
    // Only sample real gameplay frames, AND only after the warmup/settle window has elapsed.
    // Menu / briefing / shop / game-over are throttled to ~30 fps (see _getScheduleIntervalMs),
    // below the 50 fps downshift threshold — feeding them to runtimeAdapt would read the
    // deliberate throttle as a slow GPU and downshift the tier on a static UI screen. The
    // `timestamp >= _perfSettleUntil` gate keeps startup/mission-build transients (shader compile,
    // texture upload, scene build) out of the history. Startup/non-gameplay assessment is the GPU
    // probe's job (it measures per-frame GPU ms, which the frame-schedule throttle does not skew).
    // Ladder ride/gesture frames are excluded the same way (deliberate camera-flight transients,
    // see _ladderAdaptHoldoff above).
    // Only NATIVE frames feed the history (`_frameSched.n === 1`): when the scheduler is
    // deliberately skipping (hold n≈6-12, rest n=2 on a >60 Hz display), 1/realDt measures the
    // SCHEDULE, not the machine (idle in a drawer sampled ~10-20 fps and drove HIGH → MEDIUM → LOW,
    // a full post-chain rebuild flash). The gate self-heals for genuine slowness: a machine that
    // cannot hold the target stretches the measured rAF period until skipFactor collapses to n = 1.
    const _adaptHold = _ladderAdaptHoldoff(timestamp);
    if (gameState.isGameplay() && timestamp >= _perfSettleUntil && !_adaptHold && Number.isFinite(fps) && fps > 0 && _frameSched.n === 1) {
      _fpsHistory.push(fps);
      if (_fpsHistory.length > Constants.PERF.FPS_HISTORY_SIZE) _fpsHistory.shift();
    }
    _framesSinceLastTierChange++;
    // Cadence: every N frames since last tier change, on our own counter (`frameCount` only ticks
    // during gameplay). runtimeAdapt is gated on isGameplay() too, so a throttled UI screen can
    // never drive an FPS-based tier change.
    //
    // `?autoProfile=1` needs tier stability across configurations (else the disable-X delta
    // measures tier-change drift): skip runtimeAdapt while a profile sweep session is live.
    // Never DECIDE under an open drawer either (`_cover === 'partial'`): the world is held, the
    // history is pre-hold data, and an applyTier rebuild is a visible full-screen flash while the
    // player reads. Adapt resumes on the close edge with the same history.
    if (sceneManager && gameState.isGameplay() && !profileFlags.autoProfile && !profileFlags.pinTier && timestamp >= _perfSettleUntil && !_adaptHold && _cover !== 'partial' && (_framesSinceLastTierChange % _ADAPT_CHECK_INTERVAL) === 0) {
      const decision = runtimeAdapt({
        currentTier: sceneManager.currentTier,
        fpsHistory: _fpsHistory,
        framesSinceLastChange: _framesSinceLastTierChange,
        threshold: Constants.PERF.ADAPT_FPS_THRESHOLD,
        cooldownFrames: Constants.PERF.ADAPT_COOLDOWN_FRAMES,
        // Auto-upshift gate: wider cooldown + threshold make a hysteresis band that prevents tier ping-pong.
        upshiftThreshold: Constants.PERF.ADAPT_UPSHIFT_FPS_THRESHOLD,
        upshiftCooldownFrames: Constants.PERF.ADAPT_UPSHIFT_COOLDOWN_FRAMES,
        historySize: Constants.PERF.FPS_HISTORY_SIZE,
      });
      if (decision.changed) {
        const from = sceneManager.currentTier;
        const to = decision.nextTier;
        const reason = decision.direction === 'up' ? 'auto-upshift' : 'auto-downshift';
        const arrow = decision.direction === 'up' ? '↑' : '↓';
        console.log(`[Perf] tier ${reason} ${arrow}: ${from} → ${to} (median fps ${decision.medianFps.toFixed(1)})`);
        sceneManager.applyTier(to);
        _framesSinceLastTierChange = 0;
        // Clear history so the next decision uses post-change samples only.
        _fpsHistory.length = 0;
        eventBus.emit(Events.PERF_TIER_CHANGED, {
          from,
          to,
          reason,
        });
      }
    }
  }

  // Apply slo-mo factor (catch juice)
  let dt = realDt;
  if (slowMoTimer > 0) {
    slowMoTimer -= realDt;
    dt *= slowMoFactor;
    if (slowMoTimer <= 0) {
      slowMoFactor = 1.0;
    }
  }

  // --- The ONE world-time choke point ---
  // `dt` above is dtReal (real, slow-mo-scaled) — it drives camera, UI, ceremonies, attitude,
  // resources, animations. The TimeAuthority derives the world-simulation delta
  // `dtWorld = dtReal × BASE_SCALE × warp` from it, once per frame, and hands it to the
  // orbital/environmental systems below. Warp only leaves 1× when the ladder is engaged (flag on +
  // gameplay); while disengaged the authority pins the shipped base rate with no ramp, so
  // `dtWorld === dt × Constants.TIME_SCALE_GAMEPLAY` bit-for-bit.
  //
  // The warp target is the CURRENT floor's timeCap; during a crossing the ZoomLadder core already
  // reports the DESTINATION floor as current, so this pre-ramps toward the arrival rate during the
  // ride. An active conjunction alert clamps warp back to 1×.
  //
  // docs/ladder/08-workbench.md §8, "the roll is its own phase": while a cross-anchor ride is going
  // UP (F5→F6) — and until its post-ride level phase completes — the camera reports the DEPARTURE
  // floor as a hold, whose cap wins, so the time-lapse engages only after arrival + leveling, never
  // during the flight. Down-rides report no hold: the destination pre-ramp settles time first
  // (TimeAuthority.ladderTargetCap is the pure rule).
  const _ladderActive = !!(ladderController && ladderController.isActive && ladderController.isActive());
  // owner 2026-10-22, DECISIONS §13 row 5 rule extended: the full-screen help page (a tap on a HUD pane opens the
  // codex SPECS page) stops the world exactly like the side drawer. ONE combined value per frame, read by BOTH clamps below
  // (calmCap and tripWarpArgs), so every consumer the drawer reaches (dtWorld -> _worldHeld -> GameFlowManager, TipCargo,
  // the hazard systems; the trip clock) follows with no other edit. TimeAuthority.worldHoldOpen is the testable rule.
  const _worldHoldOpen = TimeAuthority.worldHoldOpen({
    paneOpen: _workbenchPaneOpen,
    codexVisible: !!(codexViewerUI && codexViewerUI.isVisible && codexViewerUI.isVisible()),
    gameplay: gameState.isGameplay(),
  });
  let _floorCap = 1;
  let _mapFloor = null;   // the engaged (destination) floor while the ladder is on; null otherwise (the map clock choice resets)
  if (_ladderActive && ladderController.ladder && ladderController.ladder.getState) {
    const _lf = ladderController.ladder.getState().floor;
    _mapFloor = _lf;
    mapClock.observeFloor(_lf);   // below floor 4 the slider's choice goes back to the 10x default
    const _lfRow = FloorContract.byId(_lf);
    _floorCap = _lfRow ? _lfRow.timeCap : 1;
    // Floors 4-5: the player's slider step replaces the floor's own cap (10x by default); every hold below still wins.
    _floorCap = mapClock.capFor(_lf, _floorCap);
    const _hold = (cameraSystem && cameraSystem.ladderWarpHoldFloor) ? cameraSystem.ladderWarpHoldFloor() : null;
    const _holdRow = (_hold != null) ? FloorContract.byId(_hold) : null;
    const _holdCap = _holdRow ? mapClock.capFor(_hold, _holdRow.timeCap) : null;
    _floorCap = TimeAuthority.ladderTargetCap(_floorCap, _holdCap);
    // Held world: an open workbench drawer clamps the warp target to 0 — the world clock STOPS
    // while you shop or read (the rail reads HOLD; the frame scheduler is on its 10 fps heartbeat).
    // Applied AFTER the hold rule above; a clamp, never a raise.
    _floorCap = TimeAuthority.calmCap(_floorCap, _worldHoldOpen);
  }
  // One settle cue on the RISE edge of the camera's post-arrival level-to-north phase (~600 ms).
  // _ladderActive false pins the edge state false.
  const _leveling = _ladderActive &&
    !!(cameraSystem && cameraSystem.isLadderLeveling && cameraSystem.isLadderLeveling());
  if (_leveling && !_ladderLevelingPrev && ladderSfx) ladderSfx.onLevelPhase();
  _ladderLevelingPrev = _leveling;
  // Danger cap: only meaningful while warp can apply (ladder engaged or a trip burning), so skip
  // the getStatus() read otherwise (no per-frame allocation). timeAuthority.update ignores dangerActive when inactive.
  // DECISIONS §29 (owner 2026-10-19): while the burn to the next field runs, the world clock targets
  // Constants.TRIP.TIME_RATE whatever the floor or the ladder state - `tripWarpArgs` (TransferTrip.js)
  // fills the args. The open drawer still holds the clock at 0 and a conjunction alert still clamps it to 1x (safety
  // wins). Without a trip it hands the ladder's own values through unchanged.
  const _alertActive = (_ladderActive || gameFlowManager.isTripRunning()) &&
    !!(conjunctionSystem && conjunctionSystem.getStatus && conjunctionSystem.getStatus().alertActive);
  tripWarpArgs(_taFrameArgs, {
    dtReal: dt, ladderActive: _ladderActive, floorCap: _floorCap,
    workbenchOpen: _worldHoldOpen, alertActive: _alertActive,
    gameplay: gameState.isGameplay(),   // the full-screen shop (ladder off) pauses the trip's clock like the drawer
  });
  // ONE CLOCK, REAL TIME ONLY NEAR THE PIECE (owner 2026-11-20, DECISIONS §70 rows 6 and 10; plan debris-1 D6): while any daughter is
  // near her piece (`anyNear`: from 400 m out until she holds a catch) the target is clamped to real speed on every floor; while one is
  // out but none is near the world runs at the field's rate (10x floors 1-2, 40x floor 3, floors 4-5 min(slider step, 10x): `outCap`);
  // the floor's cap or the slider's step returns through the ordinary ramp once all are home. A burning trip keeps its own rates (its
  // daughters fly ship-relative carries), and with the ladder off the clock is pinned at the base rate as before; `setArmRealClock`
  // tells the arms the same thing (their motion then steps on the world's seconds, `TimeAuthority.armDt`).
  const _tripBurnNow = isTripBurning();
  const _daughterClock = _ladderActive && !_tripBurnNow;
  const _daughterOut = _daughterClock && !!(armManager && armManager.anyOut && armManager.anyOut());
  const _daughterNear = _daughterOut && !!(armManager.anyNear && armManager.anyNear());
  TimeAuthority.setArmRealClock(_daughterClock);
  _taFrameArgs.daughterOut = _daughterOut;
  _taFrameArgs.daughterNear = _daughterNear;
  _taFrameArgs.outCap = (_mapFloor != null && FloorContract.TIME_RULES.MAP_CLOCK_FLOORS.includes(_mapFloor)) ? TimeAuthority.FIELD_CAP : Infinity;
  timeAuthority.update(_taFrameArgs);
  const dtWorld = timeAuthority.dtWorld;
  // The map clock slider's row: on floors 4-5 only; dimmed with the trip's own speed while a transfer trip burns (D4: a trip
  // keeps its rates). Near a piece the row shows real speed lit and the steps above it dimmed; out on the far leg her step (10x at most) is lit
  // and 100x / 1000x are dimmed (her choice is kept and returns when she is home). Write-on-change inside; the per-frame calls are cheap.
  if (_mapFloor == null) mapClock.observeFloor(null);
  if (mapClockSlider) {
    // Page 1 of the page row (the debris chart, SdaFloor active) shows the speed control in the globe's spot (Sky 20, owner 2026-11-23);
    // page 2 (air) has none (base hid it on page 1 only and showed it on page 2; Sky 20 shows it on page 1 and hides it on page 2). MapClock keeps the step she set (this only shows / hides the row; the
    // game clock above is untouched).
    const _page1 = _mapFloor === 5 && !!(sdaFloor && sdaFloor.isActive());
    const _mapShow = _mapFloor != null && FloorContract.TIME_RULES.MAP_CLOCK_FLOORS.includes(_mapFloor)
      && (_mapFloor !== 5 || _page1);
    if (globeSteps) globeSteps.sync(!(_mapFloor != null && _mapFloor <= 3));   // leaving the globe for floor 3 or below gives the panel and the time buttons back (GlobeSteps); a pause or a side page keeps the steps
    // The globe's `-` steps hide the time buttons (DECISIONS §102 row 3): the row is only not shown, its state and the game clock are untouched.
    const _clockUp = _mapShow && !(_mapFloor === 4 && _globeClockHidden);
    mapClockSlider.setShown(_clockUp);
    if (realSkyPanel) realSkyPanel.setClockShown(_clockUp);   // the object panel stands under the buttons, the radio box under the panel (Sky 30 F)
    if (_mapShow) {
      const _tripBurn = !!(gameFlowManager.isTripRunning && gameFlowManager.isTripRunning());
      mapClockSlider.setState(mapClock.step(), _tripBurn, _tripBurn ? mapClockSpeedText(timeAuthority.rate, TimeAuthority.BASE_SCALE) : '', _daughterOut, _daughterNear);
      mapClockSlider.setLayout({ floor: _mapFloor, glass: GestureHints.isGlass(), page1: _page1 });
    }
  }
  // THE HELD WORLD IS HELD. While a workbench drawer is open the world clock is 0 (calmCap → 0, the rail reads
  // HOLD). The ONE gate: a system that can change the player's fate (ISS TCA, the Starlink boss's armed onset and group poll, MMOD damage rolls /
  // SAFE_MODE, the collision-consequence scan) does not tick while the world clock is stopped. Inactive
  // TimeAuthority pins rate 1 → dtWorld > 0; the ~0.6 s ramp to 0 on the open edge still ticks (rate > 0), by design.
  const _worldHeld = !(dtWorld > 0);
  // GAME TIME ×8 WHILE THE WHEELS TURN HER (SimClock, DECISIONS §57 row 5). k targets SIM_SPEEDUP.K while the autopilot
  // turns the ship on the wheels and no gate is up; it ramps on the WALL clock (realDt) and any gate drops it to 1 this
  // frame. A TimeAuthority rate ≠ 1 is a gate, so k never multiplies a warped or held world. frame() cuts this frame's
  // game time (dt × k) into steps of ≤ MAX_STEP_S that the game-time systems below run in; at k = 1 it is one step of
  // exactly (dt, dtWorld). A daughter out is a gate since 2026-11-19 (DECISIONS §70 row 6: one clock while she is out, nothing speeds
  // the orbits then): `s.daughterOut` below. Her physics still runs in the same steps.
  const _simWheelTurn = !!(autopilotSystem && autopilotSystem.isWheelTurnActive && autopilotSystem.isWheelTurnActive());
  {
    const s = _simSig;
    const _keys = (inputManager && inputManager.keys) || null;
    s.gameplay = gameState.isGameplay();
    s.dance = !!(openingDance && openingDance.isActive && openingDance.isActive());
    s.paused = !!gameFlowManager.paused;
    s.worldHold = _worldHoldOpen || _worldHeld;
    s.taRate = timeAuthority.rate;
    s.daughterOut = _daughterOut;
    s.trip = !!(gameFlowManager.isTripRunning && gameFlowManager.isTripRunning());
    s.slowMo = slowMoTimer > 0;
    s.netInFlight = !!(captureNetSystem && ((captureNetSystem.hasMotherNetInFlight && captureNetSystem.hasMotherNetInFlight())
      || netsFlying(captureNetSystem.activeNets)));
    s.lasso = !!(lassoSystem && lassoSystem.active);
    // The net line-up's meter has started (aim first within 0.5°): the automatic speed-up ends so the ring fills over its real 3 s.
    s.netLineup = !!(inputManager && inputManager.isNetLineupMeterRunning && inputManager.isNetLineupMeterRunning());
    s.ceremony = CeremonyTimeScale.get() < 1 || CeremonyTimeScale.owner() != null;
    s.leash = !!(player && player.leashDriver && player.leashDriver.busy);
    // getStatus() only while the speed-up is asked for or still on (the read the danger cap above also avoids).
    s.conjunction = (_simWheelTurn || _simClock.k > 1) && !!(conjunctionSystem && conjunctionSystem.getStatus
      && conjunctionSystem.getStatus().alertActive);
    // Real hand flying only (pilot view AND a hand-flying key held): the pilot view alone is not a gate, the game
    // enters it by itself after a launch (training 2: k stuck at 1 for minutes while a daughter was reeled home).
    s.daughterByHand = !!(inputManager && inputManager.isArmHandFlying && inputManager.isArmHandFlying());
    s.arrowKeys = !!(_keys && (_keys.ArrowUp || _keys.ArrowDown || _keys.ArrowLeft || _keys.ArrowRight));
  }
  _simClock.update(realDt, _simWheelTurn, _simSig);
  _simClock.frame(dt, dtWorld);
  if (_playRecorder) _playRecorder.tick(_simClock.gameDt);   // the play log's game clock (read-only)
  gameClock.tick(_simClock.gameDtWorld);   // the game's one clock (also the real sky's): game seconds since the game date last moved
  if (realSkyLayer) realSkyLayer.tickClock(_simClock.gameDtWorld);   // the sky's highlight clock and pending clear (the shared clock is ticked above)
  const _simK = _simClock.k;
  const _simN = _simClock.n, _simStepDt = _simClock.stepDt, _simStepDw = _simClock.stepDtWorld;
  const _simGameDt = _simClock.gameDt, _simGameDw = _simClock.gameDtWorld;
  // One clock (DECISIONS §70 row 10, plan debris-1 C2): the world systems below that keep their own clock on the fixed BASE_SCALE rate slow with
  // the orbits while a daughter is near her piece (1 at home and on a far leg: unchanged). The factor multiplies each system's own dt at its
  // call site; `_simGameDt` itself stays whole (lasso, input, coach, conjunction, dossier and subsystem events share it and are not world clocks).
  const _worldSlow = TimeAuthority.worldSlowFactor();
  // Rail warp readout (VisualLaw.RAIL.SHOWS 'warp-readout'): the live rate, only while the ladder is engaged.
  // setRate is write-on-change and ≤ 4 Hz internally, so the per-frame call is free. × k: the player sees the speed-up
  // ("8×") while the wheels turn her (Ruling 0); k is 1 whenever the rate is not.
  if (_ladderActive && railIndicator && railIndicator.setRate) railIndicator.setRate(timeAuthority.rate * _simK);
  // While game time is sped up the rail (and its "8×") stays awake: the edge chrome would fade it after its idle time
  // mid-turn (measured 11-04: hidden in 33 of 76 samples at 8×). It fades as usual once k is back to 1.
  if (_simK > 1 && _ladderActive && edgeChrome) edgeChrome.wake('rail', timestamp);
  // Constellation figures are masked on floors 4-5 (owner 2026-11-21): follow the core's floor, write-on-change.
  syncConstellationMask();
  // Build-stamp floor law: write `body[data-ladder-floor]` = the engaged floor's id, write-on-change. Disengaged
  // (menu, pause → menu, ?ladder=0) → null → removeAttribute → the stamp shows. The pure-scenery rule still hides
  // it on F1 transiently (index.html). Gated on the flag: ?ladder=0 does ZERO DOM writes.
  if (Constants.LADDER && Constants.LADDER.ENABLED) {
    const _floorNow = _ladderActive ? ladderController.currentFloor() : null;
    const _floorAttr = (_floorNow != null) ? String(_floorNow) : null;   // never "null" — a null core read writes no attribute
    if (_floorAttr !== _ladderFloorAttr) {
      _ladderFloorAttr = _floorAttr;
      if (_floorAttr) document.body.setAttribute('data-ladder-floor', _floorAttr);
      else document.body.removeAttribute('data-ladder-floor');
    }
    // The ladder rail is out of sight on floor 4 once the player has been there before (owner 2026-11-25, DECISIONS §105 row 5):
    // floor 4 is the top floor, no rung is clickable there, and the globe is crowded. Whether floor 4 was already taught is read on
    // the frame the floor BECOMES 4, before the floor-words block below marks it in the same frame, so the visit that teaches the
    // word keeps the rail for its whole stay. Floors 2 and 3 never show it (owner 2026-11-25, Sky 34); floors 1 and 5 (the pages,
    // where rung 4 is the way back) are as ever.
    if (_floorNow !== _railFloorPrev) {
      _railFloorPrev = _floorNow;
      _rail4Known = (_floorNow === 4) && !!(floorWordsStore && floorWordsStore.isTaught(4));
    }
    if (railIndicator && railIndicator.setSuppressed) railIndicator.setSuppressed(railKeptOut({ floor: _floorNow, taughtOnArrival: _rail4Known }));
    // The first player-chosen arrival on floor 4 / 5 says what the rail's word means, once. One call a
    // frame; the rule is pure (floorWordsToShow). Nothing is sent or marked while toasts are muted.
    if (_ladderActive && floorWordsStore && _floorNow != null && !floorWordsStore.allTaught()) {
      const _fwText = floorWordsToShow({
        floor: _floorNow,
        riding: ladderController.isRiding(),
        intro: !!(ladderController.introInFlight && ladderController.introInFlight()),
        quiet: !!(hud && hud.toastsQuiet && hud.toastsQuiet()),
        taught: (f) => floorWordsStore.isTaught(f),
      });
      if (_fwText) {
        eventBus.emit(Events.SHOW_NOTIFICATION, { text: _fwText, duration: FLOOR_WORDS_MS, kind: 'prompt' });
        floorWordsStore.markTaught(_floorNow);
      }
    }
    const _hideVitals = _floorAttr === '1' && !!(workbenchPane && workbenchPane.isOpen && workbenchPane.isOpen());
    if (_hideVitals !== _vitalsUnderDrawer) {   // write-on-change; the drawer covers the meters only on F1 (measured)
      _vitalsUnderDrawer = _hideVitals; const _vEl = document.getElementById('hud-vitals'); if (_vEl) _vEl.style.visibility = _hideVitals ? 'hidden' : '';
      setChipsUnderDrawer(_hideVitals);   // the drawer's bar reaches the DISCOVERIES / ORB chips too
    }
  }
  // The DETAIL slider follows the live visible count (≤ 4 Hz inside; a pane-flip edge forces it at once through the
  // listener in the ladder gate) and wears its EDGE-CHROME phase, read per frame. Its bottom-left slot is the footer
  // band; the hub never measures it.
  if (_ladderActive && detailSlider) {
    detailSlider.refresh();
    // Both side pages (floor 5) hide it: page 1 since Sky 19 (it woke over the timeline), page 2 since Sky 20 (owner 2026-11-23: the pages show
    // only their own things, so there is no pane count to step).
    if (edgeChrome) detailSlider.setPhase((_mapFloor === 5) ? 'hidden' : edgeChrome.phase('slider', timestamp));
  }
  // The hull callout columns clear the WHERE rail — the rail is MotherCallouts' SECOND inset source, merged with
  // the drawers' by max (write-on-change inside setRailInsets). The accessor is a cached number from the rail's own
  // 1 Hz dodge read — no layout read here; a hidden rail reads null and that side falls back to the drawer's inset.
  // The LEFT side is always null: the DETAIL slider lives in the footer band, below the callout columns' reach.
  if (_ladderActive && motherCallouts && motherCallouts.setRailInsets) {
    const wl = (railIndicator && railIndicator.leftPx) ? railIndicator.leftPx() : null;
    motherCallouts.setRailInsets(null, wl == null ? null : window.innerWidth - wl);
  }
  // THE FOOTER BAND, owner 2026-09-07: "consistent place directly above right thumb area". ONE fixed strip —
  // `_FOOTER` (132–164 px from the bottom on both surfaces). The SPECS tab (right; the ONE workbench pane's tab)
  // and the DETAIL slider (left) LIVE in it (their own `bottom`); every other rider's FLOOR is the footer's top —
  // CARGO, NEXT and ORBIT each subtract their own GAP_PX inside, so they sit 8 px above the band. The SPECS tab is
  // EDGE CHROME off the workbench: its phase is written here per frame from the ONE core (pinned on F1 / open
  // anywhere = awake inside the shell's truth table). Every input is a cached number — no layout read here.
  const footerFloor = window.innerHeight - (_FOOTER ? _FOOTER.top : (_glassBoot ? RAIL_GEOMETRY.THUMB_REST_PX : 0));
  if (_ladderActive && workbenchPane && workbenchPane.setTabPhase && edgeChrome) {
    workbenchPane.setTabPhase(edgeChrome.phase('tab', timestamp));
  }
  // On a phone an open DAUGHTERS pane covers the SPECS tab - the tab steps aside (write-on-change inside).
  // With the ladder off the yield is released (once, on change), so it never sticks.
  if (workbenchPane && workbenchPane.setTabYield) {
    const _sp = hud && hud.statusPanel;
    workbenchPane.setTabYield(_ladderActive && shouldYieldSpecsTab({
      drawerOpen: workbenchPane.isOpen(),
      short: isShortScreen(window.innerHeight),
      armsShown: !!(_sp && _sp.isArmsShown && _sp.isArmsShown()),
      armsFolded: !!(_sp && _sp.isFolded && _sp.isFolded()),
    }));
  }
  // SAFETY OVERRIDE panel: STATIC — its root writes `bottom: max(12px, env(safe-area-inset-bottom))` once in
  // _build; nothing here feeds the gag.
  // Left-arm overlay stack (Cargo → Orbit → Autopilot → Pin), guarded by `_ladderActive`. Ceiling is the left
  // HUD column's cached bottom + GAP; floor is the footer band − GAP. Skip
  // when the column is unlaid (null ceiling) so riders do not flash-hide.
  if (_ladderActive && _leftRiders) {
    // Before the layout, so a fold / give-back is seen by it this frame.
    if (fmaStrip && _daughtersFold.step(fmaStrip.isFlyingShown(), hud && hud.statusPanel)) _leftColAt = -Infinity;   // re-read the column bottom now
    const _leftCeil = _leftColumnBottom(timestamp);
    if (_leftCeil != null) {
      LeftStack.layout({
        ceilingPx: _leftCeil + LeftStack.LEFT_STACK_GAP_PX,
        floorPx: footerFloor - LeftStack.LEFT_STACK_GAP_PX,
        riders: _leftRiders,
      });
    }
  }

  // owner 2026-09-07: the hub sets the toast policy on engage, clears on disengage (null = every kind shows). setToastPolicy is
  // write-on-change, so the per-frame call is free: engaged → the ONE drop table kills
  // confirmations/notices/views/inspect/memo (density per-step toasts included — force does not save them).
  if (hud && hud.setToastPolicy) hud.setToastPolicy(_ladderActive ? 'engaged' : null);
  // INTRO INHIBIT — while the engaged intro flyby is in flight (LadderController.introInFlight: the dive, the dwell,
  // the pull) every alert below red is held and replays when the window closes. Write-on-change inside; false off the
  // ladder / disengaged; the live-approach window is HUD's own (the 2 Hz targets tick).
  // The opening dance does NOT extend this inhibit: an inhibited HUD prompt is HELD and REPLAYED when the window
  // closes, so extending it across the unfold would parade every held alert at hand-over. Silence during the dance is
  // enforced AT SOURCE (PlayerSatellite._danceDrivesMe gates, GameFlowManager's opening-comms and cameo gates,
  // OnboardingDirector's deferWhile).
  if (hud && hud.setToastInhibit) hud.setToastInhibit(_ladderActive && !!(ladderController && ladderController.introInFlight && ladderController.introInFlight()));
  // No floor-1 buttons over the opening dive (owner 2026-11-25, DECISIONS §107): while the intro is in flight (the dive, the dwell,
  // the pull) body[data-intro-dive] hides the bar, its "?" and the SPECS tab (index.html). The ride's destination is floor 1, so
  // FloorMask shows them from the dive's first frame. When it ends the bar and "?" fade in with FloorMask's own arrive fade; the tab
  // just returns (its edge-chrome opacity is inline, and the arrive fade's fill would pin it at 1). Written only on change.
  {
    const dive = _ladderActive && !!(ladderController && ladderController.introInFlight && ladderController.introInFlight());
    // The dive shows every kind of dot, whatever the player unticked on floor 4 (owner 2026-11-25); the saved ticks are untouched and
    // apply again when it ends. Called every tick (a no-op unless it changes) so a layer built after the dive began is caught too.
    if (realSkyLayer && realSkyLayer.setShowAllKinds) realSkyLayer.setShowAllKinds(dive);
    if (dive !== _introDiveAttr) {
      _introDiveAttr = dive;
      if (dive) document.body.setAttribute('data-intro-dive', '');
      else {
        document.body.removeAttribute('data-intro-dive');
        for (const id of ['hud-f1-bar', 'hud-f1-help']) {
          const el = document.getElementById(id);
          if (!el || !el.classList) continue;
          el.classList.remove('floor-mask-arrive');
          void el.offsetHeight;   // restart the finite fade
          el.classList.add('floor-mask-arrive');
        }
      }
    }
  }

  const currentState = gameState.currentState;

  // Render policy: `_cover` / `_skipPaint` were computed at the TOP of the tick (the ONE viewCover signal per
  // frame — the frame scheduler consumes 'partial' there). Under a 'full' cover (Tech Library open / ShopScreen
  // plate — both ~opaque) the scene paint and the HUD DOM writes are skipped below; the SIM POLICY IS UNCHANGED
  // (every system still ticks). MenuScreen is not a cover (its plate is translucent). Never skipped while the
  // BlackFrameProbe (?bfp) or the ?shot harness is armed — both read the framebuffer and a skipped render would
  // read as the black they triage.

  // --- Always update visuals (scene renders behind menus) ---
  // Held world: freeze the sky — sun, Earth and starfield — by passing dt=0 rather than skipping the call.
  // sunDir is still the return value and is consumed below by spaceWeatherSystem / player.update (Earth reads
  // sunLight.seenSunDirection since Sky 32: the real Sun on floors 4-5); a skipped call would leave it stale. Side effect: the eclipse-intensity blend and
  // _updateAutoExposure also key off dt, so exposure stops adapting while held. _worldHeld only turns true once the
  // ~0.6 s world-clock ramp to 0 finishes, so the sun runs at full rate through the ramp and then stops.
  // The sun runs on GAME time (dt × SimClock k): while the wheels turn her at 8× the battery's sun and the eclipse
  // predictor (SunLight.directionAt, same unit as the orbit's dt) keep pace with the orbit. Near a piece the orbit runs at real speed, so the
  // sun's ELAPSED clock slows by `_worldSlow` with it (the third argument: only the elapsed increment, not the eclipse blend or exposure).
  // Earth's clouds and the stars are scenery on the wall clock.
  const sunDir = sunLight.update(_worldHeld ? 0 : _simGameDt, player.getPosition(), _worldSlow, dt);
  earth.setSunDirection(sunLight.seenSunDirection);   // the SEEN sun: the real Sun on floors 4-5, `sunDir` (the stylized one, the game's) elsewhere; game logic below keeps `sunDir` (Sky 32, DECISIONS §104 row 5)
  earth.setTurn(gameEarthAngleRad());   // the globe turns by GMST of the game date, every frame on every floor (Reality 7)
  earth.update(_worldHeld ? 0 : dt);
  // Bloom gate — skips the whole UnrealBloom mip chain on frames where nothing can cross the threshold. NOT
  // sun-only: Venus rides the brightness ladder at 2.74 (> Constants.BLOOM_THRESHOLD) and its visibility is
  // independent of the sun's, so the gate asks SunLight for any visible threshold-crossing source.
  // Floors 4-5 (settled, not riding) skip it too: the mip chain was 3-5 ms of GPU per frame there for a strength-0.08 glow.
  sceneManager.setBloomEnabled(FrameSched.bloomOn({ floor: _mapFloorSettled, sourceVisible: sunLight.isBloomSourceVisible(), perf: Constants.PERF }));
  // Feed the renderer's CAPPED pixel ratio (HIGH tier caps at 1.5), not window.devicePixelRatio (=2.0), so
  // gl_PointSize maps to the true physical render-target and stars aren't ~33% oversized.
  starfield.update(_worldHeld ? 0 : dt, sceneManager.getRenderer().getPixelRatio(), sceneManager.getCamera());
  // City-label cull/fade (no-op while hidden)
  try { cityLabels.update(); } catch (e) { console.error('[GameLoop] cityLabels:', e); }
  try { launchCameo.update(dt); } catch (e) { console.error('[GameLoop] launchCameo:', e); }
  try { ambientLaunchScheduler.update(dt); } catch (e) { console.error('[GameLoop] ambientLaunch:', e); }
  try { menuOrbitPreview.update(dt); } catch (e) { console.error('[GameLoop] menuOrbitPreview:', e); }

  // --- Update entities only in active gameplay states ---
  const isActive = gameState.isGameplay();

  if (isActive) {
    // Advance frame counter + set on debrisField for spatial query caching
    frameCount++;
    debrisField.setFrameId(frameCount);

    // Process input. TURNTABLE shim: while a drawer is open on the workbench floor, the ARROWS belong to the camera
    // turntable (LadderController maps them to ladderDragNudge in its update below) and must never steer the SHIP —
    // no attitude command, no RCS puff, at held time. InputManager is do-not-edit; its `keys` map is a PUBLIC
    // object, so the arrows are blanked around this ONE consumer and restored immediately — the physical key state
    // survives for the controller's read and for ordinary flying the moment the drawer closes.
    // (The keydown-path side effect — autopilot disengage on the FIRST arrow press, InputManager.js _handleKeyDown — is out of this
    // shim's reach.)
    const _turntable = !!(ladderController && ladderController.turntableActive
      && ladderController.turntableActive());
    if (_turntable) {
      const k = inputManager.keys;
      _turnSaved.up = !!k.ArrowUp; _turnSaved.down = !!k.ArrowDown;
      _turnSaved.left = !!k.ArrowLeft; _turnSaved.right = !!k.ArrowRight;
      k.ArrowUp = k.ArrowDown = k.ArrowLeft = k.ArrowRight = false;
      // The restore rides a finally — a throw inside processInput must never leave the arrows blanked (the
      // physical key state would be dead until the next keydown re-set it).
      try {
        inputManager.processInput(_simGameDt);
      } finally {
        k.ArrowUp = _turnSaved.up; k.ArrowDown = _turnSaved.down;
        k.ArrowLeft = _turnSaved.left; k.ArrowRight = _turnSaved.right;
      }
    } else {
      // One call with the frame's GAME dt (dt × SimClock k, ≤ 0.8 s; not stepped): its dt feeds game logic (the net
      // lead's frame clock and reach tracker, the daughters' wait for the net). Arrow keys and flying a daughter by
      // hand are SimClock gates, so piloting always sees k = 1.
      inputManager.processInput(_simGameDt);
    }

    // ── GAME-TIME STEPS (SimClock). The near field and the ship run in _simN steps of (_simStepDt, _simStepDw): the
    // frame's game time dt × k cut so each step is ≤ SIM_SPEEDUP.MAX_STEP_S (0.1 s), the step every system already gets
    // at a 10 fps frame. Inside each step `dt` / `dtWorld` ARE that step (shadowed), so the lines below read as before;
    // at k = 1 it is one step of exactly (dt, dtWorld) and the frame is unchanged. Daughters (armManager) step in this
    // loop with the ship; nets, the leash and the tip cargo run the same _simN steps in a later loop against the ship's
    // end-of-frame pose (a berthed catch may lag the ship by up to _simN−1 steps inside one frame; review 11-04).
    for (let _si = 0; _si < _simN; _si++) {
    const dt = _simStepDt, dtWorld = _simStepDw;   // this step's game time (SimClock)
    // F15: Autopilot steering + thrust (before player.update applies thrustInput)
    try { autopilotSystem.update(dt, dtWorld); } catch (e) { console.error('[GameLoop] autopilotSystem:', e); }

    // Collision Avoidance — after autopilot, before player.update (dodge impulse applied to _rcsVelocity)
    // Held world: no scan, no dodge, no consequence while the clock is 0.
    if (!_worldHeld) { try { collisionAvoidanceSystem.update(dt, dtWorld); } catch (e) { console.error('[GameLoop] collisionAvoidance:', e); } }

    // Game state timer: pass zero when held rather than skipping the call — the body is missionTime += dt
    // followed by the GAME_WIN check, and the win check must stay live even while a drawer is open.
    gameState.update(_worldHeld ? 0 : dt);
    gameFlowManager.update(_worldHeld ? 0 : dt);

    // Update entities (with error boundaries — single system crash won't freeze game)
    try { player.update(dt, sunDir, dtWorld); } catch (e) { console.error('[GameLoop] player.update:', e); }
    // Ship-attitude hold (dev-only). Runs IMMEDIATELY after the prograde compose so the overwrite lands before the
    // net's reel/berth ticks read player.quaternion in captureNetSystem.update below — an end-of-loop site would be
    // overwritten by the next frame's compose BEFORE the net sees it. One null-check per frame when disarmed.
    if (window.__netShipHoldTick) window.__netShipHoldTick();
    try { debrisField.update(dt, player.getPosition(), player.getOrbitalElements(), dtWorld); } catch (e) { console.error('[GameLoop] debrisField:', e); }
    try { activeSatellites.update(dt, player.getPosition(), dtWorld); } catch (e) { console.error('[GameLoop] activeSats:', e); }

    // Arm manager. Held world, owner 2026-09-23: fate clocks (pulse-scan cooldowns, auto-capture feed, furnace
    // digestion, resourceSystem) stop with the drawer open. Zero time still runs arm.update for every arm, so a
    // DOCKED daughter keeps re-clamping to the ship's live position/attitude (it must, so it stays attached if the
    // ship turns) — passing zero rather than skipping the call does both.
    if (armManager) { try { armManager.update(_worldHeld ? 0 : dt); } catch (e) { console.error('[GameLoop] armManager:', e); } }
    }   // end of the near-field game-time steps

    // Latch mechLive for the NEXT frame's scheduler decision. Must run AFTER armManager.update (the
    // struts) and the flower/ROSA writes inside player.update above, and on
    // DRAWN frames only — see the comment above _mechPrev. (Once per frame, on the frame's wall dt.)
    _fillMechValues(_mechCur);
    _mechLive = FrameSched.anyMoved(_mechPrev, _mechCur, MECH_EPS_RAD_PER_S * dt);
    { const _tmp = _mechPrev; _mechPrev = _mechCur; _mechCur = _tmp; }

    // Sync docked-arm mesh visibility (must run AFTER arm._updateDocked)
    try { player.postArmUpdate(); } catch (e) { console.error('[GameLoop] postArmUpdate:', e); }

    // Opening dance: beat-edge emission only — the pose itself is
    // derived from the wall clock so the menu loop and this loop always agree.
    // The game loop only reaches here post-cut (isGameplay); the ONE pre-cut
    // beat edge (t = 0, jet-off) is fired by the deferred tick scheduled in the
    // MENU_DEPARTURE_START handler while the state is still MENU.
    try { openingDance.tick(dt); } catch (e) { console.error('[GameLoop] openingDance:', e); }

    // The catch side steps on game time too, the same _simN steps (SimClock; one step at k = 1).
    for (let _si = 0; _si < _simN; _si++) {
    const dt = _simStepDt;   // this step's game time (SimClock)
    // Capture net FSM + visual effects (flag-gated internally)
    try { captureNetSystem.update(dt); } catch (e) { console.error('[GameLoop] captureNetSystem:', e); }
    // The resupply satellite sits on her nose collar: after player.update (Rule G), real time (its arm plays while the world is held).
    // The take of a big piece runs on game time, so its second argument is zero while the world is held.
    try { resupplySatellite.update(dt, _worldHeld ? 0 : dt); } catch (e) { console.error('[GameLoop] resupplySatellite:', e); }
    // The leash hand-off: radiators, ship turn, pin and push (zero time while the world is held).
    if (player.leashDriver) { try { player.leashDriver.update(_worldHeld ? 0 : dt); } catch (e) { console.error('[GameLoop] leashDriver:', e); } }
    // Bags on the radiator tips: pin every frame, cook on the rack's clock (zero time while the world is held).
    if (player.tipCargo) { try { player.tipCargo.update(_worldHeld ? 0 : dt); } catch (e) { console.error('[GameLoop] tipCargo:', e); } }
    }   // end of the catch-side game-time steps
    try { captureNetVisual.update(dt); } catch (e) { console.error('[GameLoop] captureNetVisual:', e); }
    // After the driver, tip cargo and the net visual — it reads the view and the pinned catches.
    if (leashVisual) { try { leashVisual.update(dt); } catch (e) { console.error('[GameLoop] leashVisual:', e); } }
    try { furnaceBreakdownVisual.update(dt); } catch (e) { console.error('[GameLoop] furnaceBreakdownVisual:', e); }

    // De-spin laser (flag-gated internally). Second argument: the game-clock step (0 while the world is held), the one the
    // tumble animation turns by; the first is the real frame time. Stepped on game time with the rest (SimClock).
    for (let _si = 0; _si < _simN; _si++) {
    const dt = _simStepDt, dtWorld = _simStepDw;   // this step's game time (SimClock)
    try { despinLaser.update(dt, dtWorld); } catch (e) { console.error('[GameLoop] despinLaser:', e); }
    }

    // Drain deferred teaching overlays (≤1 per QUEUE_DRAIN_INTERVAL_S). Held world: zero time stalls the
    // _drainTimer countdown, so a QUEUED tip normally waits for the drawer to close; a tip already due when the
    // drawer opened can still show once.
    try { teachingSystem.update(_worldHeld ? 0 : dt); } catch (e) { console.error('[GameLoop] teachingSystem:', e); }

    // Anti-stuck idle watchdog (1 Hz internally; veteran-gated)
    try { armIdleAdvisor.update(dt); } catch (e) { console.error('[GameLoop] armIdleAdvisor:', e); }

    // Lost-in-space recovery advisor (5 s scan cadence internally; veteran-gated watchdog)
    try { navRecoveryAdvisor.update(dt); } catch (e) { console.error('[GameLoop] navRecoveryAdvisor:', e); }

    // MissionCoach beat timers: a narrative beat's reading dwell on the wall clock (dt); an interactive beat's nag waits
    // on game events, so it runs on game time (dt × SimClock k).
    try { if (missionCoach) missionCoach.update(dt, _simGameDt); } catch (e) { console.error('[GameLoop] missionCoach:', e); }
    // ISS conjunction boss TCA countdown and the Starlink boss's armed onset and group poll (game-time; its own clock is SHIP DAYS,
    // `gameState.shipDays`, followed each frame). Held world: the countdown (and an armed onset) wait for the world clock — a boss
    // cannot start while you shop or read. Game time: dt × SimClock k (one call; the conjunction alert is a SimClock gate anyway).
    if (!_worldHeld) {
      try { if (issConjunctionBoss) issConjunctionBoss.update(_simGameDt); } catch (e) { console.error('[GameLoop] issConjunctionBoss:', e); }
      try { if (starlinkCascadeBoss) starlinkCascadeBoss.update(_simGameDt); } catch (e) { console.error('[GameLoop] starlinkCascadeBoss:', e); }
    }

    // Update target selector
    try { targetSelector.update(dt); } catch (e) { console.error('[GameLoop] targetSelector:', e); }

    // Reward-first autolock + net-range tracking (after targetSelector so a
    // dead target is cleared first, allowing immediate reacquire).
    try { if (autoLockController) autoLockController.update(dt); } catch (e) { console.error('[GameLoop] autoLockController:', e); }

    // Extracted systems. Held world: fate clocks stop while a drawer is open.
    // Battery, solar, analysis load and ship heat step on game time with the ship (SimClock; one step at k = 1).
    for (let _si = 0; _si < _simN; _si++) {
    const dt = _simStepDt;   // this step's game time (SimClock)
    if (!_worldHeld) { try { resourceSystem.update(dt); } catch (e) { console.error('[GameLoop] resourceSystem:', e); } }
    // Scan analysis load + ship heat on the battery's clock, held with
    // it. Held: what the battery bills meanwhile (base load) neither heats the
    // ship nor spikes the power meter on release; a running analysis pauses.
    if (!_worldHeld) { try { sensorSystem.drawAnalysis(dt); const _heat = resourceSystem.getThermalSource(); if (_heat) _heat.update(dt); } catch (e) { console.error('[GameLoop] thermal:', e); } }
    else { try { resourceSystem.discardHeldFrame(); const _heat = resourceSystem.getThermalSource(); if (_heat) _heat.skipHeld(); } catch (e) { console.error('[GameLoop] thermal (held):', e); } }
    }
    try { if (missionGasTally) missionGasTally.update(); } catch (e) { console.error('[GameLoop] missionGasTally:', e); }
    // Scan timers and cooldowns: game time (one call). The ship's own instrument, on the same clock as the
    // analysis bill above: NOT slowed near a piece (coord, Debris 4 review; weather feeds sensors every frame).
    try { sensorSystem.update(_simGameDt, player.getPosition(), debrisField); } catch (e) { console.error('[GameLoop] sensorSystem:', e); }
    // The wings hint stays until the wings are out. Outside the held-world guard on
    // purpose: it is a screen row, not a fate clock, and it must go the frame the wings are out.
    try { wingsHint.update(player, hud && hud.hintTicker); } catch (e) { console.error('[GameLoop] wingsHint:', e); }
    try { if (hud) hud.syncHintPlacement(); } catch (e) { console.error('[GameLoop] hintPlacement:', e); }
    // Close-range survey → Full Profile. Game time (dt × SimClock k), one call.
    try {
      dossierSystem.update(_simGameDt, {
        playerPos: player.getPosition(),
        armManager,
        target: targetSelector.getActiveTarget ? targetSelector.getActiveTarget() : null,
        gameDt: _simGameDw,      // the time authority's step (warp included) × SimClock k, the one the tumble animation turns by
        worldHeld: _worldHeld,   // the characterising clocks run on game time and wait with the world
      });
    } catch (e) { console.error('[GameLoop] dossierSystem:', e); }
    if (!_worldHeld) { try { kesslerSystem.update(_simGameDt * _worldSlow); } catch (e) { console.error('[GameLoop] kesslerSystem:', e); } }

    // Trawl manager (game time: it advances the mother's anomaly)
    try {
      trawlManager.update(_simGameDt, {
        playerPos: player.getPosition(),
        debrisField,
        armManager,
        player,
      });
    } catch (e) { console.error('[GameLoop] trawlManager:', e); }

    // Skills system
    if (skillsSystem) {
      try { skillsSystem.update(dt); } catch (e) { console.error('[GameLoop] skillsSystem:', e); }
    }
    if (skillsPane) {
      try { skillsPane.update(dt); } catch (e) { console.error('[GameLoop] skillsPane:', e); }
    }

    // Lasso system (projectile flight + reel-in)
    try {
      // The lasso geometry (muzzle, flight, reel-in destination, cargo cells) is built around this "forward" dir.
      // Feed it the ship's actual NOSE (+Z) rather than the velocity vector, so after the mother slews to face the
      // debris the catch reels straight back to the current nose. When idle the nose already tracks prograde.
      const _noseDir = player.quaternion
        ? _lassoVelScratch.set(0, 0, 1).applyQuaternion(player.quaternion).normalize()
        : (() => { const _lv = player.getVelocity();
            return (_lv && (_lv.x || _lv.y || _lv.z))
              ? _lassoVelScratch.set(_lv.x, _lv.y, _lv.z).normalize() : null; })();
      // Game time (a lasso out is a SimClock gate, so its flight always steps at k = 1; idle cooldowns run on game time).
      lassoSystem.update(_simGameDt, player.getPosition(), debrisField, targetSelector.getActiveTarget(), _noseDir);
    } catch (e) { console.error('[GameLoop] lassoSystem:', e); }

    // Reward system (milestone checks)
    try { rewardSystem.update(dt, armManager); } catch (e) { console.error('[GameLoop] rewardSystem:', e); }

    // Mission event system (mid-mission complications)
    if (!_worldHeld) { try { missionEventSystem.update(dt); } catch (e) { console.error('[GameLoop] missionEventSystem:', e); } }

    // Learning systems (Codex + Space Weather). Codex popups pace on the wall clock; the weather runs on game time.
    try { codexSystem.update(dt); } catch (e) { console.error('[GameLoop] codexSystem:', e); }
    if (!_worldHeld) {
      try {
        spaceWeatherSystem.update(_simGameDt * _worldSlow, {
          playerOrbit: player.getOrbitalElements(),
          sunDirection: sunDir,
        });
      } catch (e) { console.error('[GameLoop] spaceWeatherSystem:', e); }
    }

    // Environment hazards (AO, MMOD, Safe-Mode, Radiation, Battery DOD)
    // Held world: no erosion, no MMOD roll, no DOD tick while the clock is 0. Game time (dt × SimClock k).
    if (environmentSystem && !_worldHeld) {
      try { environmentSystem.update(_simGameDt * _worldSlow); } catch (e) { console.error('[GameLoop] environmentSystem:', e); }
    }

    // Subsystem events (spacecraft subsystem ambiance), game time
    if (!_worldHeld) {
      try {
        subsystemEvents.update(_simGameDt, {
          playerOrbit: player.getOrbitalElements(),
          armManager,
          deployedArms: armManager ? armManager.getDeployedCount() : 0,
          codexProgress: codexSystem ? codexSystem.getProgress().unlocked : 0,
        });
      } catch (e) { console.error('[GameLoop] subsystemEvents:', e); }
    }

    // Conjunction alert system. dtWorld drives the MOID
    // timer; above ~10× warp detection switches to MOID screening. Game time for both clocks (dt × SimClock k): an
    // alert is a SimClock gate, so its timers always run at k = 1.
    try {
      conjunctionSystem.update(_simGameDt, gameState, debrisField.debrisList,
        player.getPosition(), player.getVelocity(), inputManager.isArmPilotMode(),
        _simGameDw, timeAuthority.isMoidScreening());
    } catch (e) { console.error('[GameLoop] conjunctionSystem:', e); }

    // Power distribution (warnings for dangerous configs)
    try {
      powerDistribution.update(dt, {
        armsDeployed: armManager ? armManager.getDeployedCount() : 0,
      });
    } catch (e) { console.error('[GameLoop] powerDistribution:', e); }

    // Check altitude game over
    const alt = player.getAltitudeKm();
    if (alt < Constants.LEO_MIN_ALT) {
      gameFlowManager.transitionToState(GameStates.GAME_OVER, 'reentry');
    }

    // Fuel game-over is handled by ResourceSystem → Events.RESOURCE_DEPLETED event

    // Approach state logic (scratch-output variant).
    if (currentState === GameStates.APPROACH && gameFlowManager.approachTarget && gameFlowManager.approachTarget.alive) {
      orbitToSceneCartesianInto(
        gameFlowManager.approachTarget.orbit, _approachCartPos, _approachCartVel
      );
      _approachTargetVec3.set(_approachCartPos.x, _approachCartPos.y, _approachCartPos.z);
      const targetPos = _approachTargetVec3;
      const dist = player.getPosition().distanceTo(targetPos);

      // Update target lock position for camera
      if (cameraSystem) {
        cameraSystem.setLockTarget(targetPos);
      }

      if (dist < 0.005) { // Within 500m → enter interaction
        if (!gameFlowManager.approachComplete) {
          gameFlowManager.approachComplete = true;
          gameFlowManager.transitionToState(GameStates.INTERACTION);
        }
      }
    }

    // --- Camera update via CameraSystem ---
    updateCamera(dt, timestamp);

    // The target colour law's inputs, rebuilt ONCE per frame here (the reused object) and handed to the HUD
    // (→ TargetPanel rows) and, below, to the reticle — null off the ladder (both consumers paint their shipped
    // palettes).
    const _lawFrame = _ladderActive ? _refreshTargetLaw() : null;
    // HUD update — skipped under a 'full' viewCover (the HUD is invisible
    // behind the plate; it re-syncs on the first uncovered frame — its own
    // 10 Hz / 2 Hz timers keep polling, nothing is event-driven inside).
    if (!_skipPaint) hud.update(dt, {
      player,
      debrisField,
      activeSatellites,
      targetSelector,
      sensorSystem,
      autopilotSystem,
      cameraSystem,
      armManager,                          // daughter wireframe + arm count
      cargoStatus: cargoSystem.getStatus(),
      targetLaw: _lawFrame,                // → TargetPanel rows / dot / odds
    });
    // The instruments' 1 Hz ticks (each self-throttles on the frame clock and writes on change; under a full
    // cover the DOM is invisible, so they wait with the HUD). Never constructed / never called off the ladder.
    if (!_skipPaint && _ladderActive) {
      if (orbitPane) orbitPane.update(timestamp);
      if (fmaStrip) fmaStrip.update(timestamp);
      if (nextPane) nextPane.update(timestamp);
      if (gestureSplash) gestureSplash.update(timestamp);   // the first-run splash's per-frame tick
      // SPLASH HOLD — while the 3 s memo shows, every piece of edge chrome stays awake, so a first-time player sees
      // where the rail, the slider and the tab live; the chrome then fades IDLE_FADE_MS after the splash ends (or
      // after the first input).
      if (edgeChrome && gestureSplash && gestureSplash.isActive()) edgeChrome.wake(undefined, timestamp);
    }

    // Debris Map update
    if (debrisMap) {
      debrisMap.update(dt, { debrisField, player, autopilotSystem });
    }

    // There is no per-frame ΔV alarm poll: the ONE driver is StatusPanel's 10 Hz DELTAV_UPDATE event →
    // AudioSystem's listener. STATE_CHANGE / pause / blur / visibilitychange all call stopDeltaVAlarm().

    // Target Reticle update (Canvas 2D overlay)
    if (targetReticle) {
      // ARM PILOT: use daughter arm position/velocity so distances, closure
      // rates, and range indicators are accurate from the arm's perspective.
      let reticlePos = player.getPosition();
      let reticleVel = player.getVelocity();
      if (inputManager && inputManager.isArmPilotMode() && cameraSystem) {
        const pilotArm = cameraSystem.getPilotedArm();
        if (pilotArm && pilotArm.position) {
          reticlePos = pilotArm.position.clone();
          // Arm velocity is in scene units/s — convert to km/s like player velocity
          if (pilotArm.velocity) {
            const v = pilotArm.velocity;
            const toKmS = 1 / Constants.SCENE_SCALE;
            reticleVel = { x: v.x * toKmS, y: v.y * toKmS, z: v.z * toKmS };
          }
        }
      }
      // During ARM_PILOT + STATION_KEEP we want the on-screen target brackets
      // to fade away so the pilot can focus on the one piece of debris they're
      // working on (no visual clutter from neighbouring debris reticles).
      const _pilotArmForReticle = (inputManager.isArmPilotMode() && cameraSystem)
        ? cameraSystem.getPilotedArm() : null;
      const _skTargetIdForReticle = (_pilotArmForReticle
          && _pilotArmForReticle.state === Constants.ARM_STATES.STATION_KEEP
          && _pilotArmForReticle._stationKeepTarget)
        ? _pilotArmForReticle._stationKeepTarget.id : null;
      targetReticle.update(dt, {
        debrisField,
        activeSatellites,
        playerPos: reticlePos,
        playerVel: reticleVel,
        targetSelector,
        playerOrbit: player.orbit,
        skTargetId: _skTargetIdForReticle,
        // The pair's second piece gets its own mark while a pair is offered (AutopilotSystem.getPairOffer)
        pairPiece: (() => { const o = autopilotSystem && autopilotSystem.getPairOffer ? autopilotSystem.getPairOffer() : null; return o ? o.t2 : (autopilotSystem && autopilotSystem.getPairSetupMarkPiece ? autopilotSystem.getPairSetupMarkPiece() : null); })(),
        // owner 2026-09-07: the score strip's rect as the exclusion band for debris brackets (cached by HUD; null off the ladder).
        exclusionRect: _ladderActive ? hud.scoreStripRect() : null,
        // The target colour law's inputs — same idiom; null off the ladder → the reticle's shipped palette.
        colorLaw: _lawFrame,
        telemetry: {
          deltaVSpent: player.getDeltaVSpent(),
          thrustDirection: player.getThrustDirection(),
          lastThrustType: player.getLastThrustType(),
        },
      });
    }

    // Nav Sphere update (Canvas 2D radar)
    if (navSphere) {
      const _pilotArm = (inputManager.isArmPilotMode() && cameraSystem) ? cameraSystem.getPilotedArm() : null;
      navSphere.update(dt, {
        playerPos: player.getPosition(),
        playerVel: player.getVelocity(),
        debrisField,
        activeSatellites,
        sunDirection: sunDir,
        targetSelector,
        sensorSystem,
        armManager,
        pilotedArmId: _pilotArm ? _pilotArm.id : null,
      });
    }

    // Debris Wireframe update is handled by HUD.update() (integrated layout)

    // Docking Reticle update (ARM PILOT overlay)
    if (dockingReticle) {
      // While the engaged floor iconizes the ship, the ladder suppresses the aiming reticles
      // (LadderController._setReticlesHidden owns the hide). This per-frame re-show must not fight it — while
      // suppressed, fall to the else branch so the overlay stays hidden every frame. reticlesSuppressed() is
      // allocation-free and false whenever the ladder is off/disengaged.
      const _ladderReticleSuppress = !!(ladderController
        && ladderController.reticlesSuppressed && ladderController.reticlesSuppressed());
      if (!_ladderReticleSuppress && inputManager.isArmPilotMode() && cameraSystem) {
        const pilotArm = cameraSystem.getPilotedArm();
        if (pilotArm) {
          dockingReticle.setArmData(pilotArm, pilotArm.target);
          dockingReticle.setVisible(true);
        }
      } else {
        dockingReticle.setVisible(false);
      }
      // The mother net's line-up ring (net-odds-1107 D11) needs no daughter: it draws whenever a line-up runs (and not while the
      // ladder hides the aiming reticles).
      dockingReticle.setNetLineup(!_ladderReticleSuppress && inputManager.getNetLineup ? inputManager.getNetLineup() : null);
      dockingReticle.update(dt);
    }
    // A teaching / coach card ("NET IT") folds to its title line while a net line-up runs, so it never covers the ring (idempotent).
    if (teachingOverlay && teachingOverlay.setFolded) teachingOverlay.setFolded(!!(inputManager && inputManager.getNetLineup && inputManager.getNetLineup()));

    // Velocity Streaks update (Canvas 2D acceleration overlay)
    if (velocityStreaks) {
      velocityStreaks.update(dt);
    }

    // Comms System update
    if (commsSystem) {
      commsSystem.update(dt, { debrisField, player, activeSatellites });
    }
  } else {
    // The thruster-hum / ΔV-alarm stops live in the STATE_CHANGE listener (init() above), once per transition.

    // Menu/briefing/shop states — still animate scene slowly
    try { player.update(dt * 0.1, sunDir, undefined, true); /* true: no motor billing off-play */ } catch (e) { console.error('[GameLoop] player.update (bg):', e); }
    try { debrisField.update(dt * 0.1); } catch (e) { console.error('[GameLoop] debrisField (bg):', e); }
    try { activeSatellites.update(dt * 0.1); } catch (e) { console.error('[GameLoop] activeSats (bg):', e); }
    if (armManager) { try { armManager.update(dt * 0.1, { noStrutAuto: true }); } catch (e) { console.error('[GameLoop] armManager (bg):', e); } }
    try { player.postArmUpdate(); } catch (e) { /* bg visibility sync */ }

    // Camera still follows (slow) for nice menu background
    updateCamera(dt, timestamp);
  }

  // Debug overlay update
  if (debugOverlay && debugOverlay.visible) {
    const renderer = sceneManager.getRenderer();
    const renderInfo = renderer ? renderer.info : {};
    debugOverlay.update({
      gameState: gameState.currentState,
      cameraView: cameraSystem ? cameraSystem.getView() : '?',
      debrisCount: debrisField ? debrisField.getAliveCount() : 0,
      bgDebrisCount: debrisField ? (debrisField.backgroundCount || 0) : 0,
      activeSatCount: activeSatellites ? activeSatellites.getCount() : 0,
      armsDeployed: armManager ? armManager.getDeployedCount() : 0,
      armsDocked: armManager ? armManager.getDockedCount() : 0,
      armsExpended: armManager ? armManager.getExpendedCount() : 0,
      drawCalls: renderInfo.render?.calls || 0,
      triangles: renderInfo.render?.triangles || 0,
      textures: renderInfo.memory?.textures || 0,
      // Mission-1 welcome-field per-piece size/position/visibility diagnostics (empty array on later missions).
      welcomeDebris: (debrisField && typeof debrisField.getWelcomeFieldDiagnostics === 'function')
        ? debrisField.getWelcomeFieldDiagnostics(player ? player.getPosition() : null)
        : [],
    });
  }

  // Render. When the strategic map is open, render the map scene directly (no composer);
  // otherwise use the normal EffectComposer pipeline.
  // Boot timeline (?logBoot=1): bracket the first render() call to separate "rAF dispatch latency" (gameLoop entry
  // mark above) from the actual GPU work on the first frame (lazy Metal pipeline state object compile, 16K texture
  // upload + mipmap-gen — both deferred by Three.js until first use even though renderer.compile() was called at
  // boot). EVERY render() also feeds the spike-detector for post-boot spikes.
  const _bootFirstRenderCall = (_logBootEnabled && !_bootFirstFrameMarked);
  const _bootRenderStart = _logBootEnabled ? performance.now() : 0;
  if (_bootFirstRenderCall) {
    _bootMark('first sceneManager.render(). START');
  }
  _syncMotherCarried();   // held pieces + net/leash visuals go with the mother this frame (floor changes land after the field update)
  if (_shotDrawMeter) _shotDrawMeter.before();   // ?shot draw-call meter (null in play)
  if (!_skipPaint) {
    // viewCover 'full' (Tech Library / ShopScreen plate): the whole composer pipeline is skipped — the canvas keeps
    // its last presented frame under the ~opaque plate. Never skipped while ?bfp / ?shot are armed.
    sceneManager.render();
  }
  if (_shotDrawMeter) _shotDrawMeter.after();
  if (_bootFirstRenderCall) {
    _bootMark('first sceneManager.render(). END');
  }
  // The first draw is done — build the sound system in an idle moment (desktop only, see scheduleAudioPrewarm) so
  // the first click does not pay for it. The menu keeps the context suspended (_syncAudioCtxState).
  if (!_audioPrewarmScheduled) {
    _audioPrewarmScheduled = true;
    scheduleAudioPrewarm({ win: window, audio: audioSystem, afterInit: _syncAudioCtxState });
  }
  if (_logBootEnabled) {
    _bootSpikeDetect(performance.now() - _bootRenderStart);
  }

  // Black-flicker triage (?bfp): must run INSIDE this rAF task, right after the
  // frame's final render, so its readbacks see this frame's buffer pre-present.
  if (blackFrameProbe) blackFrameProbe.tick(timestamp);
  // Black-box self-repair: same rAF task, same pre-present buffer. Skipped when this frame's scene render was
  // (viewCover plate) — the buffer then holds no scene. Never part of diagnosticsArmed / _frameSched.n.
  if (blackPatchHeal && !_skipPaint) blackPatchHeal.tick(timestamp);

  // Boot timeline: mark the very first rendered frame. Continuous capture mode — call window.__dumpBootTimeline()
  // from DevTools for a snapshot; one auto-summary is still emitted after 5 s. Idempotent via `_bootFirstFrameMarked`.
  if (_logBootEnabled && !_bootFirstFrameMarked) {
    _bootFirstFrameMarked = true;
    _bootMark('first frame rendered (top-of-gameLoop work + render() done)');
    setTimeout(() => _emitBootTimeline('first frame + 5 s settle (auto)'), 5000);
  }

  // GPU probe — poll completed timer queries every frame while the probe is enabled. Two phases:
  //   1. Startup probe (samples until GPU_PROBE_FRAMES, then evaluates tier).
  //   2. AutoProfileSweep — keeps the probe alive past the startup window when `?autoProfile=1` is set so the
  //      sweep can measure each config.
  if (sceneManager.gpuProbe && sceneManager.gpuProbeEnabled) {
    sceneManager.gpuProbe.poll();
  }
  if (!_gpuProbeComplete && sceneManager.gpuProbeEnabled && sceneManager.gpuProbe) {
    const probe = sceneManager.gpuProbe;
    if (timestamp < _perfSettleUntil && !profileFlags.autoProfile) {
      // Warmup: discard transient shader-compile / texture-upload / scene-build
      // samples so the probe window fills with steady-state frames only. Without
      // this the median of the first 60 frames is inflated by one-time load cost
      // and falsely downshifts a machine that holds the tier at steady state.
      probe.resetSamples();
    } else if (probe.getSampleCount() >= Constants.PERF.GPU_PROBE_FRAMES) {
      _gpuProbeComplete = true;
      const medianMs = probe.getMedianMs();
      const threshold = Constants.PERF.GPU_PROBE_THRESHOLD_MS;
      console.log(`[Perf] GPU probe complete: median=${medianMs.toFixed(2)}ms threshold=${threshold}ms (${probe.getSampleCount()} samples)`);
      // Skip the tier-downshift action when `?autoProfile=1` is set: the sweep must measure each config at a fixed
      // tier. The downshift recommendation is still logged.
      if (medianMs > threshold && sceneManager.currentTier !== 'LOW' && !profileFlags.autoProfile && !profileFlags.pinTier) {
        // Find one step down from the current tier
        const idx = TIER_ORDER.indexOf(sceneManager.currentTier);
        const nextTier = (idx >= 0 && idx < TIER_ORDER.length - 1)
          ? TIER_ORDER[idx + 1]
          : 'LOW';
        const from = sceneManager.currentTier;
        console.log(`[Perf] GPU probe → tier downshift: ${from} → ${nextTier} (median ${medianMs.toFixed(1)}ms > ${threshold}ms)`);
        sceneManager.applyTier(nextTier);
        _framesSinceLastTierChange = 0;
        _fpsHistory.length = 0;
        eventBus.emit(Events.PERF_TIER_CHANGED, {
          from,
          to: nextTier,
          reason: 'gpu-probe',
        });
      } else if (medianMs > threshold && (profileFlags.autoProfile || profileFlags.pinTier)) {
        console.log(`[Perf] GPU probe: median ${medianMs.toFixed(1)}ms > ${threshold}ms but tier downshift suppressed (?autoProfile=1 or ?pinTier=1)`);
      }
      // Keep the probe alive when `?autoProfile=1` is set. Otherwise dispose to free GL queries (startup probe is
      // one-shot).
      if (profileFlags.autoProfile) {
        probe.resetSamples();
        console.log('[Perf] GPU probe kept alive for AutoProfileSweep (?autoProfile=1)');
      } else {
        sceneManager.gpuProbeEnabled = false; // Stop wrapping render with queries
        probe.dispose();
      }
    }
  }

  // Draw-call profiling (every 60 frames when ?profile=1).
  if (Constants.DEBUG.LOG_DRAW_CALLS) {
    _profileFrameCount++;
    if (_profileFrameCount >= 60) {
      _profileFrameCount = 0;
      const info = sceneManager.renderer.info.render;
      console.log(`[Profile] calls=${info.calls} triangles=${info.triangles} points=${info.points} lines=${info.lines}`);
    }
  }

  // Per-frame probe recorder. One boolean check when
  // disabled; builds a slim cone-containment sample when __netProbeRecord(true).
  if (window.__netProbeTick) window.__netProbeTick(timestamp);
  // Lasso flight recorder — same end-of-loop doctrine: the sample
  // is END-OF-FRAME truth for exactly the rendered frame.
  if (window.__scbLassoRecTick) window.__scbLassoRecTick(timestamp);
  // Armed cinch freeze. Runs after the recorder tick
  // (end of loop, post-render) so the frame the freeze holds is exactly the
  // frame the check observes. One boolean check when disarmed.
  if (window.__netCinchFreezeTick) window.__netCinchFreezeTick();
  // Armed beat-phase freeze. Same call-site doctrine as the
  // cinch tick above (end of loop, post-render ⇒ the frozen frame IS the
  // rendered frame). One boolean check when disarmed.
  if (window.__netBeatFreezeTick) window.__netBeatFreezeTick();
}

// ============================================================================
// CAMERA UPDATE
// ============================================================================

/**
 * Update camera via CameraSystem.
 * @param {number} dt - Delta time in seconds
 * @param {number} timestamp - rAF high-res timestamp (ms) — the monotonic clock
 *   the ladder core runs on (same domain as performance.now(); the WheelRouter
 *   feeds ladder.wheel() from the same clock).
 */
function updateCamera(dt, timestamp) {
  if (!cameraSystem) return;

  const playerPos = player.getPosition();
  const playerVel = player.getVelocity();
  const playerQuat = player.quaternion;

  // Compute thrust magnitude for head-bob
  const thrustMag = Math.sqrt(
    player.thrustInput.x ** 2 +
    player.thrustInput.y ** 2 +
    player.thrustInput.z ** 2
  );
  cameraSystem.setThrustMagnitude(Math.min(1.0, thrustMag * 1000));

  // Tick the ladder core (charge decay, settle-back, alarm/ride escalation) + apply decisions BEFORE the camera
  // update reads the ladder frame. `timestamp` is the shared performance.now-based monotonic clock the WheelRouter
  // also feeds ladder.wheel(). Internally gated on the flag + gameplay (inert when Constants.LADDER.ENABLED is false).
  if (ladderController) ladderController.update(timestamp);
  if (whereNextJumpOwed) whereNextJump();       // a "where next" jump the ladder refused is tried again

  // Update the camera system
  cameraSystem.update(dt, playerPos, playerVel, playerQuat);
  // Floors 4-5: the real Moon rides the camera (planets hidden); SunLight placed it before the camera moved this frame, so put it on
  // the camera's final pose (no one-frame lag while she zooms or drags).
  if (sunLight && typeof sunLight.syncFollowToCamera === 'function') sunLight.syncFollowToCamera();

  // NAVCOM: tick the floor content AFTER the camera update so the cluster icons + ship chevron read THIS frame's
  // camera pose (no one-frame lag). This is the SINGLE navcom ticker. NavcomFloor.update() self-gates on active; we
  // ALSO gate the projector/heading work on isActive() so the flag-off path does zero extra per-frame work.
  // Navcom is active only on F6 while the ladder is engaged.
  if (navcomFloor && navcomFloor.isActive()) {
    const shipPos = player.getPosition();
    const vel = player.getVelocity();
    const vmag = Math.hypot(vel.x, vel.y, vel.z) || 1;
    const eps = 0.05; // world-unit nudge along velocity (heading direction only, scale-free)
    const s0 = navcomProject(shipPos);
    const s1 = navcomProject({
      x: shipPos.x + (vel.x / vmag) * eps,
      y: shipPos.y + (vel.y / vmag) * eps,
      z: shipPos.z + (vel.z / vmag) * eps,
    });
    const shipAngleRad = Math.atan2(s1.y - s0.y, s1.x - s0.x);
    // owner 2026-10-25, wait 60 s since 2026-11-24 09:54Z (15 s from 11-18): 60 s after his last mouse, wheel or touch activity on floor 4 the camera asks for the view back. Answer it with a
    // gentle turn (3-6 s, owner 2026-11-24 "more gentle, less jarring") to the framing the arrival uses, direction only (no frameZoomTo: the zoom stays where he put it).
    if (cameraSystem.ladderViewReturnDue()) {
      const back = navcomFloor.framing({ shipPos, shipVel: vel, project: navcomProject, fovDeg: cameraSystem.camera.fov });
      if (back) cameraSystem.ladderTurnEarthDir(back.dir, { gentle: true });
    }
    navcomFloor.update({ project: navcomProject, shipPos, shipAngleRad });
    // On floor 4 the camera re-frames (about 1 s): once each time a ride into floor 4 ends,
    // and each time the focus changes while there (Tab, a click on an icon).
    // It turns to where your ship AND the field are both in view, and glides out until the whole
    // low-orbit shell they move in fits clear of the panels (EarthTurn.earthFrame); the field wins when
    // both cannot. A drag stops it (the 60 s view return then restores it); the wheel/pinch only ends the zoom glide.
    const f4Focus = navcomFloor.getFocusedCluster();
    // Coming back from a page lands on the globe exactly where she left it: the arrival re-frame does not run (plan sky-top-1121).
    const f4PageBack = !!(ladderController.pageReturnPending && ladderController.pageReturnPending());
    const f4 = earthTurnTrigger({
      floor: ladderController.currentFloor(), riding: ladderController.isRiding(),
      focusId: f4Focus ? f4Focus.id : null, prevSettled: f4WasSettled || f4PageBack,
      prevFocusId: f4PageBack ? (f4Focus ? f4Focus.id : null) : f4LastFocusId,
    });
    if (f4PageBack && f4.settled) ladderController.clearPageReturn();
    if (f4.turn) {
      const fr = navcomFloor.framing({ shipPos, shipVel: vel, project: navcomProject, fovDeg: cameraSystem.camera.fov });
      if (fr && cameraSystem.ladderTurnEarthDir(fr.dir)) ladderController.frameZoomTo({ distU: fr.distU });
    }
    f4WasSettled = f4.settled; f4LastFocusId = f4.focusId;
  } else {
    f4WasSettled = false; f4LastFocusId = null;   // so the next arrival on floor 4 re-frames again
  }
  // The range map reads the list, the trip and the camera of THIS frame; it hides itself when floor 4 is not active
  try { if (rangeMap) rangeMap.update(); } catch (e) { console.error('[GameLoop] rangeMap:', e); }

  // PROX NET (F5): same single-ticker pattern as navcom — after cameraSystem.update so the overlay reads this
  // frame's pose. F5 and F6 are never active together, so at most one block runs per frame.
  if (proxNetFloor && proxNetFloor.isActive()) {
    const shipPos = player.getPosition();
    const vel = player.getVelocity();
    const vmag = Math.hypot(vel.x, vel.y, vel.z) || 1;
    const eps = 0.05;
    const s0 = navcomProject(shipPos);
    const s1 = navcomProject({
      x: shipPos.x + (vel.x / vmag) * eps,
      y: shipPos.y + (vel.y / vmag) * eps,
      z: shipPos.z + (vel.z / vmag) * eps,
    });
    const shipAngleRad = Math.atan2(s1.y - s0.y, s1.x - s0.x);
    // Sky 59 fix 3: the camera's matrices are refreshed ONCE here, and the overlay (the route map's ~7,000 arc points at 3 u) projects
    // through `_reachProject`, which skips the per-call refresh (0.97 ms -> 0.46 ms per arc rebuild at 3 u, measured).
    const proxCam = cameraSystem && cameraSystem.camera;
    if (proxCam) proxCam.updateMatrixWorld();
    proxNetFloor.update({ project: proxCam ? _reachProject : navcomProject, shipPos, shipAngleRad, cameraPos: proxCam ? proxCam.position : null });
  }

  // The floor 3 route map (Sky 54): after the camera moved; shows only on floor 3 at `mapFromU` or farther, hides itself otherwise.
  if (routeMap) {
    try {
      const rmOn = !!(ladderController && ladderController.isActive() && ladderController.currentFloor() === 3
        && gameState.isGameplay() && !(gameFlowManager && gameFlowManager.paused) && cameraSystem && cameraSystem.camera);
      if (rmOn) {
        cameraSystem.camera.updateMatrixWorld();
        routeMap.update({ active: true, project: _reachProject, shipPos: player.getPosition(), shipVel: player.getVelocity(), camPos: cameraSystem.camera.position });   // the matrices were refreshed on the line above: no per-call refresh (Sky 59 fix 3)
      } else {
        routeMap.update({});
      }
    } catch (e) { console.error('[GameLoop] routeMap:', e); }
  }

  // Daughter reach bubble (floors 2-3): same slot, after the camera moved; hides itself on other floors, in training 1-3
  // and with no daughter ready.
  if (daughterReachBubble) {
    try {
      // Hidden (floors 1, 4, 5, training 1-3): no position / velocity copies, no matrix refresh; update({}) only hides it.
      if (daughterReachBubble.wantsFrame()) {
        if (cameraSystem && cameraSystem.camera) cameraSystem.camera.updateMatrixWorld();
        daughterReachBubble.update({ shipPos: player.getPosition(), shipVel: player.getVelocity(), project: _reachProject, camPos: (cameraSystem && cameraSystem.camera) ? cameraSystem.camera.position : null });
      } else {
        daughterReachBubble.update({});
      }
    } catch (e) { console.error('[GameLoop] daughterReachBubble:', e); }
  }

  // SDA (F7): screen-space chart — no projector or ship pose needed; the floor self-throttles its data refresh
  // (2 s cadence). With the page row, the row ticks it (page 1 = this chart) and the slide between places; without, as before.
  if (pageRow) {
    const prT = Number.isFinite(timestamp) ? timestamp : performance.now();
    pageRow.update(Math.min(100, Math.max(0, prT - (pageRowLastT || prT))));   // real ms: the slide never follows the sim clock or pause
    pageRowLastT = prT;
  }
  else if (sdaFloor && sdaFloor.isActive()) sdaFloor.update();
  // The real catalogue dots (floors 4-5): after the camera moved, so floor 5's projection reads this frame's pose; self-gated.
  if (realSkyLayer) realSkyLayer.update();
  // The opening dive's dots (on by default, `?dive=0` off; null until the first dive): opacity by the camera's distance, the skip, the hand-back.
  if (_openingDive) _openingDive.update();

  // HULL CAM (F3): the camera→subject distance in METRES drives the overview/detail lens split; centerX (the
  // subject's screen x) picks the rail side for the callout cards. Reads this frame's camera pose, so it stays in
  // the same after-cameraSystem.update slot as navcom.
  if (hullcamFloor && hullcamFloor.isActive()) {
    const _hcam = cameraSystem.camera;
    const distM = _hcam.position.distanceTo(playerPos) / Constants.SCENE_UNITS_PER_METER;
    hullcamFloor.update({ distM, centerX: navcomProject(playerPos).x });
  }

  // Detail-LOD cull: feed the fresh camera→craft distance (scene units)
  // to the Mother + daughters so their inert mm-scale hardware hides when far.
  // Craft code stays camera-agnostic; this is the single owner of the distance.
  const _cam = sceneManager.getCamera();
  if (_cam) {
    const camDist = _cam.position.distanceTo(playerPos);
    if (typeof player.setCameraDistance === 'function') player.setCameraDistance(camDist);
    if (typeof player.setCameraWorldPos === 'function') player.setCameraWorldPos(_cam.position);
    if (armManager && typeof armManager.setCameraDistance === 'function') {
      armManager.setCameraDistance(camDist);
    }
  }

  // Inspection callouts — run AFTER the camera so band/facing use this frame's
  // camera pose. Cheap no-op internally unless inspection is engaged.
  if (motherCallouts) {
    try { motherCallouts.update(dt); }
    catch (e) { console.error('[GameLoop] motherCallouts:', e); }
  }
}


// ============================================================================
// RESIZE HANDLER
// ============================================================================

function onResize() {
  sceneManager.resize();
  // Resize-tick repaint: during a live window drag the compositor rescales the LAST rendered frame into the new
  // canvas box instantly (no JS), while the screen-anchored DOM overlays (city/station labels) only move when the
  // next rAF frame reprojects them — so the Earth visibly stretches ahead of its labels. Rendering + reprojecting
  // synchronously in the SAME resize tick keeps them locked together. Cost: one extra render per resize event
  // (~2–3 ms GPU on the reference M4), only while resizing.
  try {
    _syncMotherCarried();
    sceneManager.render();
    cityLabels.update();
  } catch (_e) { /* resize repaint must never break the handler */ }
}

// ============================================================================
// START
// ============================================================================

init();

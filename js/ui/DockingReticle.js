/**
 * DockingReticle.js — Orbiter-heritage docking crosshair Canvas2D overlay, visible ONLY during ARM PILOT mode.
 * @module ui/DockingReticle
 */

import * as THREE from 'three';
import { eventBus } from '../core/EventBus.js';
import { Events } from '../core/Events.js';
import { GameStates } from '../core/GameState.js';
import { Constants } from '../core/Constants.js';
import { audioSystem } from '../systems/AudioSystem.js';
import {
  getNetClassForType, computeLeadAim, assessNetFit, presentedWidthForApproach,
  netMaxReachM, renderedSpanM, renderedSpanOverflows,
} from '../entities/CaptureNet.js';
import { dossierSystem } from '../systems/DossierSystem.js';
import { toolShortLabel } from '../systems/ToolOdds.js';
import { loosePartsOf } from '../systems/NetKnockOff.js';
import { isTrainingNow } from '../systems/TrainingHintGate.js';   // nothing comes off in training 1-3: no PART chip there
import { calmBreathe, finitePulse } from './hudPulse.js';
import { FONT_MONO } from '../core/Typeface.js';
import { setDespinProbe, despinButtonUp, despinTimeSuffix, keysDespinWords } from './hud/DespinHint.js';   // one "is DE-SPIN up" rule, shared with ToolOdds
import { GestureHints } from './hud/GestureHints.js';   // the aiming-mark captions follow glass, read when drawn
import { RAD2DEG, clamp01, clamp, lerp } from '../core/MathUtil.js';
import { VisualLaw } from '../core/VisualLaw.js';

/** 1 meter in scene units (1 scene unit = 100 km) */
const M = 0.00001;

/** Daughter states in which net guidance is still meaningful (pre-capture). */
const PRE_CAPTURE_STATES = new Set(['TRANSIT', 'APPROACH']);

const C = {
  primary:    VisualLaw.COLORS.PLAYER,
  primaryDim: 'rgba(0, 255, 136, 0.3)',
  primaryGlow:'rgba(0, 255, 136, 0.15)',
  warning:    VisualLaw.COLORS.CAUTION,
  warningDim: 'rgba(255, 170, 0, 0.3)',
  danger:     '#ff4444',
  dangerDim:  'rgba(255, 68, 68, 0.3)',
  white:      '#ffffff',
  gray:       'rgba(255, 255, 255, 0.35)',
  bg:         'rgba(0, 0, 0, 0.6)',
};

const FONT = FONT_MONO;

/** The mother net's line-up ring (net-odds-1107 D11): radius in CSS px, and a scratch for projecting the piece. The ring clears the
 *  selected target bracket's corners (half 48 px, diagonal ~68 px, `TargetReticle.SELECTED_BRACKET_MAX_PX`) and the range label
 *  under it (baseline 70 px below the centre, bold 22 px), which the old 36 px ring ran through (and a 76 px one still touched
 *  at 1366 x 1024). Its centre sits NET_RING_DY_PX below the piece: the label side gets 86 px, the top only 74, so on the iPad,
 *  where the target is high, the arc's start is not under the folded coach card. */
const NET_RING_R_PX = 80;
const NET_RING_DY_PX = 6;
const NET_RING_TRACK = { width: 2, color: 'rgba(255, 255, 255, 0.2)' };   // the unfilled circle: dim grey
const NET_RING_ARC_PX = 4;                                                // the filled arc: bright and thick
const _ringVec = new THREE.Vector3();

/**
 * A catch chance (0..1) as the number on the panel's badge: "100" only when exactly 1.0 (a rolled certainty), else at most 99
 * (`TOOL_ODDS.DISPLAY_CAP`).
 * @param {number} p
 * @returns {number}
 */
function ringPct(p) {
  const cap = (Constants.TOOL_ODDS && Constants.TOOL_ODDS.DISPLAY_CAP) ?? 0.99;
  return p >= 1 ? 100 : Math.round(Math.min(p, cap) * 100);
}

export class DockingReticle {
  /**
   * @param {THREE.PerspectiveCamera} camera - For projection math
   */
  constructor(camera, scene) {
    this._camera = camera;
    this._scene = scene || null;

    /** @type {HTMLCanvasElement} */
    this._canvas = null;
    /** @type {CanvasRenderingContext2D} */
    this._ctx = null;
    this._width = 0;
    this._height = 0;

    this._visible = false;
    this._arm = null;
    this._target = null;
    this._time = 0;
    /** @type {{target: object, u: number, p: number|null}|null} the mother net's line-up the ring draws (setNetLineup) */
    this._netLineup = null;
    this._netRing = null;        // what the ring drew last frame ({x, y, u, sweep, pct, text}), null when nothing
    this._ringOnly = false;      // the canvas is showing the ring alone (no arm-pilot overlay)
    // when net readiness last arrived: drives the decaying-breathe cue in _drawNetStatus (null = not ready)
    this._netReadySince = null;
    // when the fired net last entered CAPTURED: drives the finite flourish in _drawOddsStripInFlight
    this._capturedSince = null;

    this._range = 0;
    this._closureRate = 0;
    this._lastRange = -1;
    this._clrSmooth = null;   // CLR line: smoothed closure rate (m/s); the raw one above stays for getAlignment()
    this._clrArrow = 0;       // CLR line: +1 closing, -1 opening, 0 none (hysteresis state)
    this._offsetX = 0;     // meters lateral
    this._offsetY = 0;     // meters vertical

    this._lastBeepTime = 0;
    this._alignmentToneActive = false;

    this._tmpVec = new THREE.Vector3();
    this._tmpVec2 = new THREE.Vector3();
    this._tmpVec3 = new THREE.Vector3();

    this._skActive = false;

    // What a touch player really has on screen, read at call time (main.js wires it). Null = nothing known.
    this._glassControls = null;

    this._createCanvas();
    this._onResize();
    this._resizeHandler = () => this._onResize();
    window.addEventListener('resize', this._resizeHandler);

    eventBus.on(Events.GAME_STATE_CHANGE, ({ to }) => {
      const gameplay = (to === GameStates.ORBITAL_VIEW || to === GameStates.APPROACH || to === GameStates.INTERACTION);
      if (!gameplay) this.setVisible(false);
    });
  }

  _createCanvas() {
    this._canvas = document.createElement('canvas');
    this._canvas.id = 'docking-reticle-canvas';
    this._canvas.style.cssText = `
      position: fixed; top: 0; left: 0;
      width: 100%; height: 100%;
      pointer-events: none; z-index: 12;
      display: none;
    `;
    document.body.appendChild(this._canvas);
    this._ctx = this._canvas.getContext('2d');
  }

  _onResize() {
    const dpr = Math.min(window.devicePixelRatio, 2);
    this.dpr = dpr;
    this._width = window.innerWidth;
    this._height = window.innerHeight;
    this._canvas.width = this._width * dpr;
    this._canvas.height = this._height * dpr;
    this._canvas.style.width = this._width + 'px';
    this._canvas.style.height = this._height + 'px';
    this._ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._ctx.imageSmoothingEnabled = true;
    this._ctx.imageSmoothingQuality = 'high';
  }

  /**
   * Tell the reticle which touch controls are on screen, so its glass captions name only those.
   * Both closures are read when a caption is drawn, never cached.
   * @param {{hasStepButton?: (label:string)=>boolean, isDespinUp?: ()=>boolean, isTurnPadUp?: ()=>boolean}|null} controls
   */
  setGlassControls(controls) {
    this._glassControls = controls || null;
    // ToolOdds' odds hint reads the same answer (no controls handle of its own), and words the past-5-km case from
    // the mother's distance to the target (this frame's parent position of the piloted daughter).
    setDespinProbe(this._glassControls && typeof this._glassControls.isDespinUp === 'function' ? {
      up: () => this._glassDespinUp(),
      distanceM: (t) => {
        const a = this._arm;
        const from = a && a._frameParentPos;
        const to = t && t._scenePosition;
        return from && to && typeof from.distanceTo === 'function' ? from.distanceTo(to) / Constants.SCENE_UNITS_PER_METER : null;
      },
    } : null);
  }

  /** @private glass is read when drawn, never at construction. */
  _glassNow() {
    return GestureHints.isGlass();
  }

  /** @private is the step chip with this label on screen right now? (glass captions only) */
  _chipUp(label) {
    const c = this._glassControls;
    return !!(c && typeof c.hasStepButton === 'function' && c.hasStepButton(label));
  }

  /** @private the daughter-tool button on screen now ('LAUNCH NET', 'STICK PAD', 'CLOSE GRIPPER', 'USE MAGNET', 'CLIP KIT' or 'MATCH SPIN'), else '' */
  _glassNetChip() {
    return ['LAUNCH NET', 'STICK PAD', 'CLOSE GRIPPER', 'USE MAGNET', 'CLIP KIT', 'MATCH SPIN'].find((label) => this._chipUp(label)) || '';
  }

  /** @private is the piloted daughter's CHANGE TOOL button on her DAUGHTERS row right now? (main.js closure -> StatusPanel.toolButtonUp) */
  _toolButtonUp() {
    const c = this._glassControls;
    if (!c || typeof c.toolButtonUp !== 'function') return false;
    try { return !!c.toolButtonUp(); } catch (_e) { return false; }
  }

  /** @private is the hold-to-fire DE-SPIN button on screen right now? */
  _glassDespinUp() {
    return despinButtonUp(this._glassControls);   // the shared rule (DespinHint.js)
  }

  setVisible(visible) {
    this._visible = visible;
    this._canvas.style.display = visible ? 'block' : 'none';
    if (!visible) {
      this._ctx.clearRect(0, 0, this._width, this._height);
      this._lastRange = -1;
      this._clrSmooth = null;
      this._clrArrow = 0;
      if (this._alignmentToneActive) {
        this._alignmentToneActive = false;
        audioSystem.stopAlignmentTone();
      }
      this._skActive = false;
    }
  }

  /**
   * @param {import('../entities/ArmUnit.js').ArmUnit} arm
   * @param {object|null} target - Debris object with .mesh.position
   */
  setArmData(arm, target) {
    // Drop the odds-display easing state when the arm or target changes, else the strip counts up from the previous
    // context's odds and shows phantom trend arrows.
    if (arm !== this._arm || target !== this._target) {
      this._oddsEase = null;
      // the CLR line measures arm to target: a new pair starts the average over
      this._lastRange = -1;
      this._clrSmooth = null;
      this._clrArrow = 0;
    }
    this._arm = arm;
    this._target = target;
  }

  /** @param {number} dt - seconds */
  update(dt) {
    if (!this._visible || !this._arm) { this._updateNetRingOnly(); return; }
    this._time += dt;
    this._lastDt = dt;   // the odds-strip display easing needs frame dt
    this._computeMetrics(dt);
    this._updateApproachAudio();
    this._render();
    if (this._netLineup && this._ctx) this._drawNetRing(this._ctx, this._netLineup);   // a line-up while piloting (not possible today): still drawn
    this._updateSkActiveFlag();
  }

  /**
   * The mother Large Net's line-up to draw (InputManager.getNetLineup(): `{ target, u, p }`), or null. Read by `update`.
   * @param {{target: object, u: number, p: number|null}|null} lineup
   */
  setNetLineup(lineup) {
    this._netLineup = lineup || null;
  }

  /**
   * @private The ring needs no daughter: when the reticle is not in arm-pilot mode, `update` lands here. A line-up is drawn on the
   * (otherwise hidden) canvas; when it ends the canvas is cleared and hidden again.
   */
  _updateNetRingOnly() {
    if (!this._canvas || !this._ctx) return;
    const l = this._netLineup;
    if (l) {
      this._canvas.style.display = 'block';
      this._ctx.clearRect(0, 0, this._width, this._height);
      this._ringOnly = true;
      this._drawNetRing(this._ctx, l);
    } else if (this._ringOnly) {
      this._ringOnly = false;
      this._netRing = null;
      this._ctx.clearRect(0, 0, this._width, this._height);
      if (!this._visible) this._canvas.style.display = 'none';
    }
  }

  /**
   * @private The line-up ring (net-odds-1107 D11): centred on the piece's projected screen position, radius NET_RING_R_PX; a dim grey 2 px full circle (the track), an arc from 12 o'clock clockwise sweeping u x 360 deg in the bright HUD green, 4 px, and the shown % ("what a shot now gets") to
   * its right. Hidden when the piece is off screen. The drawn state is kept in `_netRing` ({x, y, u, sweep, pct, text}) for tests.
   * @param {CanvasRenderingContext2D} ctx
   * @param {{target: object, u: number, p: number|null}} lineup
   */
  _drawNetRing(ctx, lineup) {
    this._netRing = null;
    const pos = lineup && lineup.target && lineup.target._scenePosition;
    if (!pos || !this._camera) return;
    const v = _ringVec.set(pos.x, pos.y, pos.z).project(this._camera);
    if (!(v.z >= -1 && v.z <= 1) || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) return;   // behind the camera or off screen
    const x = (v.x * 0.5 + 0.5) * this._width;
    const y = (-v.y * 0.5 + 0.5) * this._height + NET_RING_DY_PX;   // the ring's centre (the piece's, a little lower)
    const u = clamp01(Number.isFinite(lineup.u) ? lineup.u : 0);
    const sweep = u * Math.PI * 2;
    const pct = (typeof lineup.p === 'number' && Number.isFinite(lineup.p)) ? ringPct(lineup.p) : null;
    const text = pct == null ? null : `${pct}%`;
    this._netRing = { x, y, u, sweep, pct, text };

    ctx.save && ctx.save();
    ctx.lineWidth = NET_RING_TRACK.width;
    ctx.strokeStyle = NET_RING_TRACK.color;
    ctx.beginPath();
    ctx.arc(x, y, NET_RING_R_PX, 0, Math.PI * 2);
    ctx.stroke();
    if (sweep > 0) {
      ctx.lineWidth = NET_RING_ARC_PX;
      ctx.strokeStyle = C.primary;
      ctx.beginPath();
      ctx.arc(x, y, NET_RING_R_PX, -Math.PI / 2, -Math.PI / 2 + sweep);
      ctx.stroke();
    }
    if (text) {
      ctx.font = `bold 14px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = C.primary;
      ctx.fillText(text, x + NET_RING_R_PX + 8, y);
    }
    ctx.restore && ctx.restore();
  }

  /** True if within net deployment range. */
  isNetReady() {
    if (!this._arm) return false;
    // The net's REAL reach, the number the shot is bound by (NetProjectile._updateFlight ends it at
    // min(TETHER_MAX, LAUNCH_SPEED x MAX_FLIGHT_TIME) = 80 m for both daughters' nets) and that the InputManager
    // refusal, ToolOdds and this reticle's "too far" advisory read (`netMaxReachM`, CaptureNet.js). Not 2 x the net's
    // diameter: that fell below her 8 m station-keep distance, so NET READY never showed at the default distance.
    const netRange = netMaxReachM(getNetClassForType(this._arm.type));
    return this._range < netRange && this._range > 0;
  }

  dispose() {
    window.removeEventListener('resize', this._resizeHandler);
    if (this._canvas && this._canvas.parentNode) {
      this._canvas.parentNode.removeChild(this._canvas);
    }
    this._canvas = null;
    this._ctx = null;
  }

  /** @private Compute range, closure rate, and alignment offsets */
  _computeMetrics(dt) {
    if (!this._arm || !this._target?._scenePosition) {
      this._range = 0;
      this._closureRate = 0;
      this._clrSmooth = null;
      this._clrArrow = 0;
      this._offsetX = 0;
      this._offsetY = 0;
      return;
    }

    const armPos = this._arm.position;
    const targetPos = this._target._scenePosition;

    const rangeScene = armPos.distanceTo(targetPos);
    this._range = rangeScene / M;

    // Closure rate: delta range per second, positive = closing
    if (this._lastRange >= 0) {
      this._closureRate = (this._lastRange - this._range) / Math.max(dt, 0.001);
      // The CLR line shows an exponential average (about 0.3 s) with an arrow that switches on at 0.15 m/s and off
      // below 0.08 m/s (the fleet pane's closing-word edges), so noise around 0.1 m/s cannot flip the arrow or colour
      // every frame (owner 10-27: a closing readout flashed).
      const raw = this._closureRate;
      this._clrSmooth = this._clrSmooth == null
        ? raw
        : lerp(this._clrSmooth, raw, 1 - Math.exp(-Math.max(dt, 0.001) / 0.3));
      const a = Math.abs(this._clrSmooth);
      if (this._clrArrow === 0) this._clrArrow = a >= 0.15 ? Math.sign(this._clrSmooth) : 0;
      else if (a < 0.08 || Math.sign(this._clrSmooth) !== this._clrArrow) {
        this._clrArrow = a >= 0.15 ? Math.sign(this._clrSmooth) : 0;
      }
    } else {
      this._clrSmooth = null;
      this._clrArrow = 0;
    }
    this._lastRange = this._range;

    // target offset in the arm's local frame
    const toTarget = this._tmpVec.copy(targetPos).sub(armPos);

    let forward;
    if (toTarget.lengthSq() > 1e-16) {
      forward = this._tmpVec2.copy(toTarget).normalize();
    } else {
      forward = this._tmpVec2.set(0, 0, 1);
    }

    const up = this._tmpVec3.copy(armPos).normalize(); // radial up
    const right = new THREE.Vector3().crossVectors(forward, up).normalize();
    const localUp = new THREE.Vector3().crossVectors(right, forward).normalize();

    // lateral/vertical offset (meters)
    this._offsetX = toTarget.dot(right) / M;
    this._offsetY = toTarget.dot(localUp) / M;
  }

  /** @private Docking approach beeps and alignment confirmation tone */
  _updateApproachAudio() {
    const range = this._range;
    const now = performance.now() / 1000;

    // No close-range beeps (or alignment tone) once the arm reaches station-keep or any post-approach state: the
    // pilot is parked at standoff (≤20 m) or capturing, so they are spam. HOLDING_CATCH (owner 2026-10-22 bug): she
    // is parked on her strut with the catch on her rack, 0.7 m from her old target, so the range beeps never stopped.
    const POST_APPROACH_STATES = new Set([
      'STATION_KEEP', 'NETTING', 'GRAPPLED', 'REELING', 'DOCKING',
      'TRAWLING', 'HAULING', 'HOLDING_CATCH',
    ]);
    const inPostApproach = this._arm && POST_APPROACH_STATES.has(this._arm.state);
    if (inPostApproach) {
      if (this._alignmentToneActive) {
        this._alignmentToneActive = false;
        audioSystem.stopAlignmentTone();
      }
      return;
    }

    // Range-based sonar-ping beeps; fires only during APPROACH itself (post-approach states return above).
    // Close tier stays 0.4 s / 1000 Hz: faster and higher beeps annoyed the owner.
    let interval = null, freq = 600, vol = 0.1;
    if (range > 0 && range <= 200) {
      if (range > 100)      { interval = 2.0; freq = 600;  vol = 0.10; }
      else if (range > 50)  { interval = 1.0; freq = 800;  vol = 0.15; }
      else if (range > 20)  { interval = 0.5; freq = 900;  vol = 0.20; }
      else                  { interval = 0.4; freq = 1000; vol = 0.22; }
    }

    if (interval && now - this._lastBeepTime >= interval) {
      this._lastBeepTime = now;
      audioSystem.playDockingBeep(freq, vol);
    }

    // Alignment confirmation tone: H+V within 5 m, range < 25 m
    const aligned = Math.abs(this._offsetX) < 5 && Math.abs(this._offsetY) < 5
                    && range > 0 && range < 25;
    if (aligned && !this._alignmentToneActive) {
      this._alignmentToneActive = true;
      audioSystem.startAlignmentTone();
    } else if (!aligned && this._alignmentToneActive) {
      this._alignmentToneActive = false;
      audioSystem.stopAlignmentTone();
    }
  }

  /** @private Full redraw */
  _render() {
    const ctx = this._ctx;
    const w = this._width;
    const h = this._height;
    const cx = w / 2;
    const cy = h / 2;

    ctx.clearRect(0, 0, w, h);

    this._drawVignette(ctx, cx, cy, w, h);

    // owner 2026-10-23: no centre crosshair, target diamond or station-keep dot ("bright green + over daughter after
    // launch"): the diamond sat on the crosshair every frame (its offsets are measured along the line to the
    // target, so always 0) and the cyan TargetReticle bracket already marks the piece.

    // RNG/CLR are hand-flying instruments (closure rate to feather the final approach): MANUAL PILOT ONLY. Under
    // autopilot they are noise, and RNG duplicates the per-debris TargetReticle distance.
    if (this._arm.isManual && this._arm.isManual()) {
      this._drawRangeReadout(ctx, cx);
      this._drawClosureRate(ctx, cx);
    }

    this._drawAlignmentBars(ctx, cx, cy, w, h);
    this._drawNetStatus(ctx, cx, h);
    this._drawArmInfo(ctx, w, h);

    // The capture-odds strip carries the station-keep feedback; no raw θ/φ/R readout box.
    // Per-arm tool-selection panel (the capture-odds strip)
    if (Constants.isFeatureEnabled('DAUGHTER_MULTITOOL')) {
      this._drawToolSelectionPanel(ctx, cx, cy);
    }
  }

  /** @private Darken corners — narrow-FOV camera feel */
  _drawVignette(ctx, cx, cy, w, h) {
    const maxR = Math.sqrt(cx * cx + cy * cy);
    const grad = ctx.createRadialGradient(cx, cy, maxR * 0.35, cx, cy, maxR);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.6, 'rgba(0,0,0,0.15)');
    grad.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  /** @private Top-center range readout: RNG: 145m */
  _drawRangeReadout(ctx, cx) {
    const y = 50;

    let color;
    if (this._range < 50) color = C.primary;
    else if (this._range <= 200) color = C.warning;
    else color = C.danger;

    const rangeStr = this._range < 1000
      ? `RNG: ${this._range.toFixed(1)}m`
      : `RNG: ${(this._range / 1000).toFixed(2)}km`;

    ctx.font = `bold 14px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 4;
    ctx.fillText(rangeStr, cx, y);
    ctx.shadowBlur = 0;
  }

  /** @private Below range: CLR: -2.3 m/s with directional arrow */
  _drawClosureRate(ctx, cx) {
    const y = 70;

    const absRate = Math.abs(this._clrSmooth ?? this._closureRate);
    let color, arrow;

    if (this._clrArrow > 0) {
      color = C.primary;
      arrow = '▼';
    } else if (this._clrArrow < 0) {
      color = C.danger;
      arrow = '▲';
    } else {
      color = C.warning;
      arrow = '●';
    }

    const rateStr = `CLR: ${arrow} ${absRate.toFixed(1)} m/s`;

    ctx.font = `13px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(rateStr, cx, y);
  }

  /** @private Left/bottom alignment bars with moving pips */
  _drawAlignmentBars(ctx, cx, cy, w, h) {
    const barLen = 200;
    const barThick = 4;
    const pipSize = 8;

    // Left bar: vertical offset (target above/below)
    const lbX = 40;
    const lbY = cy - barLen / 2;

    ctx.fillStyle = 'rgba(0, 255, 136, 0.08)';
    ctx.fillRect(lbX - barThick / 2, lbY, barThick, barLen);

    ctx.fillStyle = C.primaryDim;
    ctx.fillRect(lbX - 6, cy - 0.5, 12, 1);

    // Pip position: offset clamped to [-100, 100] m, mapped to the bar
    const vClamp = clamp(this._offsetY, -100, 100);
    const vPipY = cy - (vClamp / 100) * (barLen / 2);

    ctx.fillStyle = Math.abs(this._offsetY) < 10 ? C.primary : C.warning;
    ctx.beginPath();
    ctx.moveTo(lbX - pipSize, vPipY);
    ctx.lineTo(lbX, vPipY - pipSize / 2);
    ctx.lineTo(lbX, vPipY + pipSize / 2);
    ctx.closePath();
    ctx.fill();

    ctx.font = `10px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = C.gray;
    ctx.fillText('V', lbX, lbY - 8);

    // Bottom bar: horizontal offset (target left/right)
    const bbX = cx - barLen / 2;
    const bbY = h - 100;

    ctx.fillStyle = 'rgba(0, 255, 136, 0.08)';
    ctx.fillRect(bbX, bbY - barThick / 2, barLen, barThick);

    ctx.fillStyle = C.primaryDim;
    ctx.fillRect(cx - 0.5, bbY - 6, 1, 12);

    const hClamp = clamp(this._offsetX, -100, 100);
    const hPipX = cx + (hClamp / 100) * (barLen / 2);

    ctx.fillStyle = Math.abs(this._offsetX) < 10 ? C.primary : C.warning;
    ctx.beginPath();
    ctx.moveTo(hPipX, bbY + pipSize);
    ctx.lineTo(hPipX - pipSize / 2, bbY);
    ctx.lineTo(hPipX + pipSize / 2, bbY);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = C.gray;
    ctx.fillText('H', bbX - 10, bbY + 3);
  }

  /**
   * @private Bottom center: net readiness / verb hint, STATE-AWARE. One hint line, no stacking:
   *   • STATION_KEEP: N/`/R/Esc verb bar — Space does NOTHING in SK (the SK fire verb is N).
   *   • TRANSIT/APPROACH + ready: N fire.
   *   • Not ready: get closer.
   *   • Any post-capture / retrieval state (NETTING, GRAPPLED, HAULING, REELING, RETURNING, …): draw NOTHING — the
   *     net is already committed, so a lingering "NET READY" / "get closer" line is obsolete.
   */
  _drawNetStatus(ctx, cx, h) {
    const y = h - 55;
    const state = this._arm && this._arm.state;
    const inSK = state === 'STATION_KEEP';
    // Net guidance is only meaningful before the net is committed. Leaving the pre-capture states also re-arms the
    // arrival cue, so the next ready window gets a fresh cue instead of the settled tail of the previous one.
    if (!inSK && !PRE_CAPTURE_STATES.has(state)) {
      this._netReadySince = null;
      return;
    }

    const ready = this.isNetReady();

    // Readiness transitions give the prompt a single calm arrival cue (decaying breathe that settles to steady),
    // not an infinite blink. Colour/glyph carry the standing state.
    if (ready) {
      if (this._netReadySince == null) this._netReadySince = this._time;
    } else {
      this._netReadySince = null;
    }
    // Shared calm-pulse helper: 0.8 s fade-in, ~0.29 Hz breathe, amplitude eases ±0.16 → ±0.05 over ~6 s then settles
    // near-steady (TargetReticle.js "▸ N" shape). Steady 1.0 under prefers-reduced-motion.
    const shownFor = this._netReadySince == null ? 0 : this._time - this._netReadySince;
    const readyAlpha = this._netReadySince == null
      ? 1
      : calmBreathe(this._time, shownFor);

    if (inSK) {
      const tool = (this._arm.selectedTool || 'NET').toUpperCase();
      ctx.font = `bold 13px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = ready ? `rgba(0, 255, 136, ${readyAlpha})` : C.gray;
      if (this._glassNow()) {
        // Each clause names a button only while it is on screen; Esc has no touch control and the tool cycle's
        // (CHANGE TOOL) sits on her DAUGHTERS row, so neither is named here. Nothing left -> nothing drawn.
        const clauses = [];
        const net = this._glassNetChip();
        if (net) clauses.push(`tap ${net}`);
        if (this._chipUp('REEL')) clauses.push('tap REEL');
        if (clauses.length) ctx.fillText(`\u25CF ${tool} \u00B7 ${clauses.join(' \u00B7 ')}`, cx, y);
      } else {
        ctx.fillText(`\u25CF [N] ${tool} \u00B7 [\`] cycle \u00B7 [R] reel \u00B7 [Esc] recall`, cx, y);
      }
    } else if (ready) {
      ctx.font = `bold 14px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = `rgba(0, 255, 136, ${readyAlpha})`;
      ctx.shadowColor = C.primary;
      ctx.shadowBlur = 10;
      if (this._glassNow()) {
        const net = this._glassNetChip();
        ctx.fillText(net ? `\u25CF NET READY: tap ${net}` : '\u25CF NET READY', cx, y);
      } else {
        ctx.fillText('\u25CF NET READY: [N] launch', cx, y);
      }
      ctx.shadowBlur = 0;
    } else {
      ctx.font = `13px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = C.gray;
      ctx.fillText('\u25CB NET: get closer to deploy', cx, y);
    }
  }

  /** @private Bottom-right: arm ID, fuel, tether */
  _drawArmInfo(ctx, w, h) {
    if (!this._arm) return;

    const x = w - 20;
    let y = h - 80;
    const lineH = 16;

    ctx.font = `12px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = C.primary;
    const armName = this._arm.displayName || `${this._arm.id} [${this._arm.type}]`;
    ctx.fillText(armName.toUpperCase(), x, y);
    y += lineH;

    const fuel = Math.round(this._arm.fuel ?? 0);
    let fuelColor;
    if (fuel > 50) fuelColor = C.primary;
    else if (fuel > 20) fuelColor = C.warning;
    else fuelColor = C.danger;
    ctx.fillStyle = fuelColor;
    ctx.fillText(`FUEL: ${fuel}%`, x, y);
    y += lineH;

    const tether = Math.round(this._arm.tetherLength ?? 0);
    const tetherMax = this._arm.config?.tetherMax ?? 2000;
    const tetherPct = (tether / tetherMax * 100).toFixed(0);
    let tetherColor;
    if (tether / tetherMax > 0.9) tetherColor = C.danger;
    else if (tether / tetherMax > 0.7) tetherColor = C.warning;
    else tetherColor = C.primary;
    ctx.fillStyle = tetherColor;
    ctx.fillText(`TETHER: ${tether}m (${tetherPct}%)`, x, y);
  }

  /**
   * @private Capture Odds Strip — one widget, four context states:
   *   AIM       (STATION_KEEP)        — live odds strip; % is the hero.
   *   IN FLIGHT (NETTING, net away)   — strip dims to labels; `NET AWAY — 34m`.
   *   REELING   (GRAPPLED/REELING + payload) — TENSION bar with RIP/SNAP ticks.
   *   RESULT    — the full-screen flashes (NET FAILED / TETHER SNAP) handle it; the widget draws nothing.
   */
  _drawToolSelectionPanel(ctx, cx, cy) {
    const arm = this._arm;
    if (!arm) return;
    if (arm.state === 'STATION_KEEP') {
      this._drawOddsStripAim(ctx, cx, cy);
    } else if (arm.state === 'NETTING') {
      this._drawOddsStripInFlight(ctx, cx, cy);
    } else if ((arm.state === 'GRAPPLED' || arm.state === 'REELING') && arm.capturedDebris) {
      this._drawTensionBar(ctx, cx, cy);
    }
  }

  /** @private Widget frame shared by all states. Returns {left, top, boxW}. */
  _oddsPanelFrame(ctx, cx, cy, boxH) {
    const HUD = Constants.TOOL_HUD || {};
    const boxW = HUD.PANEL_WIDTH_PX || 180;
    const left = cx - boxW / 2;
    const top = cy + 142;
    ctx.fillStyle = 'rgba(0, 20, 40, 0.7)';
    ctx.fillRect(left, top - 4, boxW, boxH);
    ctx.strokeStyle = 'rgba(0, 255, 170, 0.4)';
    ctx.lineWidth = 1;
    ctx.strokeRect(left, top - 4, boxW, boxH);
    return { left, top, boxW };
  }

  _oddsColLabel(kind) {
    return toolShortLabel(kind);
  }

  /** @private Odds → colour tier (always paired with a symbol/word: colourblind-safe). */
  _oddsColor(pct) {
    const HUD = Constants.TOOL_HUD || {};
    if (pct >= 80) return HUD.COLOR_GOOD || '#00ffaa';
    if (pct >= 50) return HUD.COLOR_MID || '#ffd166';
    if (pct >= 1) return HUD.COLOR_LOW || '#ff7755';
    return HUD.COLOR_ZERO || 'rgba(180,200,210,0.45)';
  }

  /**
   * @private Ease the displayed odds toward the truth (~300 ms lerp) and track the trend rate, so de-spinning reads
   * as a live count-up: 41%↑ 48%↑ 57%↑ (teaches "pull a lever → odds climb").
   */
  _easeOdds(kind, pTrue) {
    const TO = Constants.TOOL_ODDS || {};
    const dt = this._lastDt || 0.016;
    if (!this._oddsEase) this._oddsEase = {};
    let e = this._oddsEase[kind];
    if (!e) e = this._oddsEase[kind] = { shown: pTrue, rate: 0, lastTrue: pTrue };
    // Trend rate (smoothed Δp/s) from the TRUE value, so the arrow leads the easing
    const inst = dt > 0 ? (pTrue - e.lastTrue) / dt : 0;
    e.rate = e.rate * 0.85 + inst * 0.15;
    e.lastTrue = pTrue;
    const tau = TO.DISPLAY_LERP_S || 0.3;
    const k = 1 - Math.exp(-dt / tau);
    e.shown += (pTrue - e.shown) * k;
    if (Math.abs(e.shown - pTrue) < 0.002) e.shown = pTrue;
    return e;
  }

  /** @private AIM state — the live Capture Odds Strip. */
  _drawOddsStripAim(ctx, cx, cy) {
    const arm = this._arm;
    const toolset = (typeof arm.availableTools === 'function' ? arm.availableTools() : arm.toolset) || [];
    if (toolset.length === 0) return;

    const HUD = Constants.TOOL_HUD || {};
    const TO = Constants.TOOL_ODDS || {};
    const odds = arm._toolOdds || {};
    const selected = arm.selectedTool || 'NET';
    const netCount = (typeof arm.getNetInventory === 'function') ? arm.getNetInventory() : 0;
    // Before Full Profile the est-mass strain band is uncertain (NET % renders with ~) and wear is unknown
    // (the PART chip shows ?).
    const skTarget = arm._stationKeepTarget || arm.target;
    const profiled = skTarget ? dossierSystem.isProfiled(skTarget.id) : true;

    const headerH = 14;
    const oddsRowH = 18;
    const labelRowH = 11;
    const blockerRowH = 10;
    const advisoryH = 13;
    const footerH = 13;
    const boxH = headerH + oddsRowH + labelRowH + blockerRowH + advisoryH + footerH + 6;
    const { left, top, boxW } = this._oddsPanelFrame(ctx, cx, cy, boxH);

    const armLabel = arm.type === 'weaver' ? 'LARGE' : arm.type === 'spinner' ? 'SMALL' : 'DAUGHTER';
    ctx.font = `bold 10px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0, 255, 170, 0.7)';
    ctx.fillText(armLabel, left + 8, top + 5);

    // Fixed columns in cycle order (the eye learns positions)
    const colW = Math.min(HUD.COL_WIDTH_PX || 48, (boxW - 8) / Math.max(1, toolset.length));   // four tools (a spin kit aboard) still fit the box
    const stripW = toolset.length * colW;
    const stripLeft = left + (boxW - stripW) / 2;
    const oddsY = top + headerH + oddsRowH / 2;
    const labelY = top + headerH + oddsRowH + labelRowH / 2;
    const blockerY = labelY + labelRowH / 2 + blockerRowH / 2;
    const cap = TO.DISPLAY_CAP ?? 0.99;
    const trendRate = TO.TREND_RATE_PER_S ?? 0.02;

    let selectedPct = null;
    for (let i = 0; i < toolset.length; i++) {
      const kind = toolset[i];
      const o = odds[kind];
      const colCx = stripLeft + i * colW + colW / 2;
      const isSel = kind === selected;

      let text;
      let color;
      let pct = null;
      let rising = false;
      let falling = false;

      if (!o || o.p == null) {
        // Empty magazine / offline: '--', not 0% (different cause, different fix)
        text = '--';
        color = HUD.COLOR_ZERO || 'rgba(180,200,210,0.45)';
        if (this._oddsEase) delete this._oddsEase[kind];
      } else {
        const e = this._easeOdds(kind, o.p);
        pct = Math.round(Math.min(e.shown, cap) * 100);
        color = this._oddsColor(pct);
        rising = e.rate > trendRate;
        falling = e.rate < -trendRate;
        // Unprofiled target: est-mass strain band is uncertain → ~
        const approx = (kind === 'NET' && !profiled) ? '~' : '';
        text = `${approx}${pct}%${rising ? '\u2191' : falling ? '\u2193' : ''}`;
      }
      if (isSel) selectedPct = pct;

      // Steady: the ↑/↓ glyph already encodes the trend.
      ctx.font = `bold ${HUD.ODDS_FONT_PX || 14}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = color;
      ctx.fillText(text, colCx, oddsY);

      // Label row: ▶ on selected, ·n magazine count on NET
      let label = this._oddsColLabel(kind);
      if (kind === 'NET') label += `\u00B7${netCount}`;
      ctx.font = `${isSel ? 'bold ' : ''}${HUD.LABEL_FONT_PX || 9}px ${FONT}`;
      ctx.fillStyle = isSel
        ? (HUD.HIGHLIGHT_COLOR || '#ffd166')
        : 'rgba(180, 200, 210, 0.6)';
      ctx.fillText((isSel ? '\u25B6' : '') + label, colCx, labelY);

      if (isSel) {
        ctx.strokeStyle = (pct == null) ? (HUD.COLOR_ZERO || 'rgba(180,200,210,0.45)') : color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(colCx - colW / 2 + 8, labelY + 6);
        ctx.lineTo(colCx + colW / 2 - 8, labelY + 6);
        ctx.stroke();
      }

      // Blocker word, ONLY when the verb is dead (0% / --). The NET column carries the live aspect chip instead when
      // the target is elongated and the mouth sits between widthM and lengthM: the % already encodes it, the chip
      // explains WHY.
      const aspectChip = (kind === 'NET') ? this._netAspectChip(skTarget) : null;
      if (aspectChip) {
        ctx.font = `bold ${HUD.BLOCKER_FONT_PX || 8}px ${FONT}`;
        ctx.fillStyle = aspectChip.color;
        ctx.fillText(aspectChip.text, colCx, blockerY);
      } else if (o && (o.p === 0 || o.p == null) && o.blocker) {
        ctx.font = `bold ${HUD.BLOCKER_FONT_PX || 8}px ${FONT}`;
        ctx.fillStyle = HUD.COLOR_BLOCKER || '#ff5555';
        ctx.fillText(o.blocker, colCx, blockerY);
      }
    }

    // One advisory line: the single biggest lever
    const advisoryY = blockerY + blockerRowH / 2 + advisoryH / 2;
    const adv = this._buildOddsAdvisory(odds, selected, selectedPct);
    if (adv) {
      ctx.font = `9px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = adv.color;
      ctx.fillText(adv.text, cx, advisoryY);
    }

    // Footer: keys + PART chip (a loose part may come off; only on a piece that has one, amber, never red)
    const footerY = advisoryY + advisoryH / 2 + footerH / 2;
    ctx.font = `9px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(0, 255, 170, 0.5)';
    if (this._glassNow()) {
      // The tool cycle has no touch control; the launch button is named only while it is up.
      const net = this._glassNetChip();
      if (net) ctx.fillText(`tap ${net}`, left + 8, footerY);
    } else {
      ctx.fillText('[`] cycle   [N] launch', left + 8, footerY);
    }
    // The PART chip: only on a piece that has a loose part (a solar panel or an antenna). A lost part does not fail the
    // catch, so it is never red. None in training 1-3, where the chance is 0 (NetKnockOff.knockOffChance).
    if (skTarget && !isTrainingNow() && loosePartsOf(skTarget).length > 0) {
      const knockOff = arm._toolOddsKnockOff || 0;
      if (!profiled) {
        // Wear and brittleness unknown until the close-range survey
        ctx.textAlign = 'right';
        ctx.fillStyle = 'rgba(255, 170, 0, 0.55)';
        ctx.fillText('PART ?', left + boxW - 8, footerY);
      } else if (knockOff >= (TO.KNOCK_CHIP_MIN ?? 0.10)) {
        ctx.textAlign = 'right';
        ctx.fillStyle = VisualLaw.COLORS.CAUTION;
        ctx.fillText(`PART ${Math.round(knockOff * 100)}%`, left + boxW - 8, footerY);
      }
    }
    ctx.textAlign = 'left';
  }

  /**
   * @private Live aspect chip for the NET column. Non-null only when the target is elongated AND the mouth ∈
   * (widthM, lengthM): the catch is orientation-dependent, so name the current presentation.
   * @returns {{text:string, color:string}|null}
   */
  _netAspectChip(target) {
    if (!target) return null;
    if (Constants.isFeatureEnabled && !Constants.isFeatureEnabled('ASPECT_CAPTURE')) return null;
    const arm = this._arm;
    const lengthM = (target.lengthM != null) ? target.lengthM : (target.sizeMeter || 0);
    const widthM = (target.widthM != null) ? target.widthM : (target.sizeMeter || 0);
    if (!(lengthM > widthM)) return null;
    const dia = getNetClassForType(arm.type).DIAMETER || 0;
    if (!(dia > widthM && dia < lengthM)) return null;   // orientation can't change the verdict
    const tp = target._scenePosition;
    if (!tp || !arm.position) return null;
    const presented = presentedWidthForApproach(target, {
      x: tp.x - arm.position.x,
      y: tp.y - arm.position.y,
      z: tp.z - arm.position.z,
    });
    const HUD = Constants.TOOL_HUD || {};
    // ✓ when presented width fits the mouth with the tunable margin (1.0 = exact fit; <1 demands slack first)
    const fitMargin = (Constants.ASPECT_CAPTURE && Constants.ASPECT_CAPTURE.END_ON_FIT_MARGIN) ?? 1.0;
    return presented <= dia * fitMargin
      ? { text: 'END-ON \u2713', color: HUD.COLOR_GOOD || '#00ffaa' }
      : { text: 'BROADSIDE', color: HUD.COLOR_BLOCKER || '#ff5555' };
  }

  /**
   * @private "better tool, press the tool-cycle key" offer. The tool cycle has no touch control, so on glass there is
   * no such offer to make: null, and the caller moves on to the next advisory.
   */
  _switchOffer(kind, p) {
    if (this._glassNow()) return null;
    return { text: `${this._oddsColLabel(kind)} ${Math.round(p * 100)}% \u2014 switch [\`]`, color: '#ffd166' };
  }

  /**
   * @private One advisory line, driven by the selected tool's top blocker, in the priority chain for NET (width →
   * range → off-axis → tumble with the live de-spin readout). If a different tool beats the selected by more than
   * SWITCH_ADVISE_MARGIN, offer the switch.
   */
  _buildOddsAdvisory(odds, selected, selectedPct) {
    const arm = this._arm;
    const TO = Constants.TOOL_ODDS || {};
    const target = arm._stationKeepTarget || arm.target;
    const sel = odds[selected];

    // Deterministic blockers on the selected tool: the fix is the advisory
    if (sel && sel.p == null) {
      return { text: sel.hint || 'unavailable', color: '#ff7755' };
    }

    // Switch offer: another tool beats the selected by > SWITCH_ADVISE_MARGIN (20 pts)
    const switchMargin = TO.SWITCH_ADVISE_MARGIN ?? 0.20;
    let bestKind = null;
    let bestP = (sel && sel.p) || 0;
    for (const kind of Object.keys(odds)) {
      if (kind === selected) continue;
      const o = odds[kind];
      if (o && o.p != null && o.p > bestP + switchMargin) {
        bestKind = kind;
        bestP = o.p;
      }
    }

    if (selected === 'NET') {
      const range = (typeof arm._standoffR === 'number' && arm._standoffR > 0)
        ? arm._standoffR : 50;
      const netAdv = this._buildNetAdvisory(target, range, selectedPct ?? 0);
      // NET-dead + better tool available: the switch IS the fix
      if (sel && sel.p === 0 && bestKind) {
        const offer = this._switchOffer(bestKind, bestP);
        if (offer) return offer;
      }
      if (netAdv) return { text: netAdv.text, color: netAdv.color };
      if (bestKind) {
        const offer = this._switchOffer(bestKind, bestP);
        if (offer) return offer;
      }
      // nothing more urgent: offer the knowledge fix
      if (target && !dossierSystem.isProfiled(target.id)) {
        const surveyM = (Constants.DOSSIER && Constants.DOSSIER.DETAIL_SCAN_RANGE_M) || 50;
        return { text: `close to ${surveyM}m to survey`, color: 'rgba(0, 255, 170, 0.6)' };
      }
      return null;
    }

    if (sel && sel.p === 0 && sel.hint) {
      return { text: sel.hint, color: '#ff7755' };
    }
    if (bestKind) {
      const offer = this._switchOffer(bestKind, bestP);
      if (offer) return offer;
    }
    if (sel && sel.hint && sel.p < 0.5) {
      return { text: sel.hint, color: 'rgba(0, 255, 170, 0.6)' };
    }
    return null;
  }

  /**
   * @private Map the fired net's FSM state → {label, color} for the in-flight readout. The net mesh stays ivory
   * Dyneema, so the capture phase is signalled here; each colour is paired with a WORD (colourblind-safe).
   * Returns null for pre-contact flight (caller shows the distance readout).
   * @param {object} net — arm._firedNet (NetProjectile) or null
   * @returns {{ label: string, color: string }|null}
   */
  _netPhaseReadout(net) {
    const S = Constants.CAPTURE_NET && Constants.CAPTURE_NET.STATES;
    if (!net || !S) return null;
    switch (net.state) {
      case S.CONTACT:       return { label: 'CONTACT',        color: '#ffdd44' };
      case S.BRAKE:         return { label: 'TETHER LOCK',    color: '#ff9933' };
      case S.ENVELOP:       return { label: 'ENVELOPING',     color: '#ff6655' };
      case S.CINCH_CLOSING: return { label: 'CINCHING',       color: '#ff66dd' };
      case S.SECURE_CHECK:  return { label: 'SECURING\u2026', color: '#aaff44' };
      case S.CAPTURED:      return { label: 'CAPTURED \u2713', color: '#66ff99' };
      case S.MISSED:        return { label: 'MISS',           color: C.danger };
      default:              return null; // FOLDED/LAUNCHING/SPINNING_UP/FLIGHT → distance
    }
  }

  /** @private IN FLIGHT — strip dims to labels only; the status line carries `NET AWAY — 34m` (pre-contact) or
   * the colour-coded capture phase (CONTACT → … → SECURING) once the net reaches the target. */
  _drawOddsStripInFlight(ctx, cx, cy) {
    const arm = this._arm;
    const toolset = (typeof arm.availableTools === 'function' ? arm.availableTools() : arm.toolset) || [];
    if (toolset.length === 0) return;
    const HUD = Constants.TOOL_HUD || {};
    const boxH = 14 + 14 + 16 + 6;
    const { left, top, boxW } = this._oddsPanelFrame(ctx, cx, cy, boxH);

    ctx.font = `bold 10px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0, 255, 170, 0.4)';
    const armLabel = arm.type === 'weaver' ? 'LARGE' : arm.type === 'spinner' ? 'SMALL' : 'DAUGHTER';
    ctx.fillText(armLabel, left + 8, top + 5);

    // Dim labels only: no stale odds during flight
    const colW = Math.min(HUD.COL_WIDTH_PX || 48, (boxW - 8) / Math.max(1, toolset.length));
    const stripLeft = left + (boxW - toolset.length * colW) / 2;
    ctx.font = `9px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(180, 200, 210, 0.35)';
    for (let i = 0; i < toolset.length; i++) {
      ctx.fillText(this._oddsColLabel(toolset[i]), stripLeft + i * colW + colW / 2, top + 14 + 7);
    }

    const net = arm._firedNet;
    const phase = this._netPhaseReadout(net);
    const statusY = top + 14 + 14 + 8;
    ctx.font = `bold 11px ${FONT}`;
    if (phase) {
      // CAPTURED gets a single 0.5 Hz breathe before the arm hands off to the tension bar; the rest read steady.
      const S = Constants.CAPTURE_NET.STATES;
      if (net.state === S.CAPTURED) {
        if (this._capturedSince == null) this._capturedSince = this._time;
        ctx.globalAlpha = finitePulse(this._time - this._capturedSince, { cycles: 1 });
      } else {
        this._capturedSince = null;
      }
      ctx.fillStyle = phase.color;
      ctx.fillText(phase.label, cx, statusY);
      ctx.globalAlpha = 1;
    } else {
      const distM = net ? Math.round(net.distanceTraveled || 0) : null;
      ctx.fillStyle = '#66ddff';
      ctx.fillText(distM != null ? `NET AWAY \u2014 ${distM}m` : 'NET AWAY', cx, statusY);
    }
    ctx.textAlign = 'left';
  }

  /**
   * @private REELING — the strip swaps to the TENSION bar: tether tension with the SNAP tick + payload kg. Below
   * it, a thin NET STRAIN bar (payload / rated mass) carries the RIP tick on its own axis: boost-rip risk is driven
   * by strain, not tether tension, so the two never share a scale.
   */
  _drawTensionBar(ctx, cx, cy) {
    const arm = this._arm;
    const boxH = 14 + 12 + 16 + 12 + 14 + 6;
    const { left, top, boxW } = this._oddsPanelFrame(ctx, cx, cy, boxH);

    ctx.font = `bold 10px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0, 255, 170, 0.7)';
    ctx.fillText('TENSION', left + 8, top + 5);
    const payloadKg = (arm.capturedDebris && arm.capturedDebris.mass) || 0;
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(0, 255, 170, 0.6)';
    ctx.fillText(`${Math.round(payloadKg)} kg`, left + boxW - 8, top + 5);

    const barX = left + 10;
    const barW = boxW - 20;
    const barY = top + 14 + 10;
    const barH = 8;

    // Tension as a fraction of tether break strength (SNAP at 1.0)
    const breakN = arm.tetherBreakStrength || 100;
    const frac = clamp01((arm.tetherTension || 0) / breakN);
    const warnFrac = Constants.REEL_TENSION_WARNING ?? 0.7;
    const critFrac = Constants.REEL_TENSION_CRITICAL ?? 0.9;

    // Solid colour tiers (no gradient API: headless tests)
    ctx.fillStyle = 'rgba(0, 255, 170, 0.12)';
    ctx.fillRect(barX, barY, barW, barH);
    // Steady fill at every tier, including critical: the red tier, the SNAP tick and the event-driven tension audio
    // carry the urgency.
    const fillCol = frac < warnFrac ? '#00ffaa' : frac < critFrac ? '#ffd166' : '#ff4444';
    ctx.fillStyle = fillCol;
    ctx.fillRect(barX, barY, barW * frac, barH);

    // SNAP tick (tether axis only; RIP lives on the strain bar below)
    ctx.strokeStyle = '#ff4444';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(barX + barW - 1, barY - 3);
    ctx.lineTo(barX + barW - 1, barY + barH + 3);
    ctx.stroke();
    ctx.font = `8px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ff4444';
    ctx.fillText('SNAP', barX + barW, barY - 7);

    // NET STRAIN bar: the axis rip probability lives on (payloadMass / _netRatedMass vs NET_STRAIN_SAFE_FRACTION, as
    // _updateReeling rolls boost-rip). Only meaningful for a net catch with a known rated mass.
    const strainY = barY + barH + 8;
    const strainH = 4;
    const ratedKg = arm._netRatedMass || 0;
    const isNetCatch = !arm._captureToolKind || arm._captureToolKind === 'NET';
    if (isNetCatch && ratedKg > 0 && payloadKg > 0) {
      const safe = Constants.NET_STRAIN_SAFE_FRACTION ?? 0.8;
      const strain = clamp01(payloadKg / ratedKg);
      ctx.fillStyle = 'rgba(0, 255, 170, 0.12)';
      ctx.fillRect(barX, strainY, barW, strainH);
      ctx.fillStyle = strain > safe ? VisualLaw.COLORS.CAUTION : 'rgba(0, 255, 170, 0.8)';
      ctx.fillRect(barX, strainY, barW * strain, strainH);
      ctx.strokeStyle = VisualLaw.COLORS.CAUTION;
      ctx.beginPath();
      ctx.moveTo(barX + barW * safe, strainY - 2);
      ctx.lineTo(barX + barW * safe, strainY + strainH + 2);
      ctx.stroke();
      ctx.font = `8px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillStyle = strain > safe ? VisualLaw.COLORS.CAUTION : 'rgba(255, 170, 0, 0.55)';
      ctx.fillText('RIP', barX + barW * safe, strainY + strainH + 7);
    }

    if (Constants.isFeatureEnabled && Constants.isFeatureEnabled('REEL_BOOST')) {
      ctx.font = `9px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillStyle = arm._boostReel ? '#ffd166' : 'rgba(0, 255, 170, 0.5)';
      // Shift has no touch control, so on glass the hint is left out; the live BOOST REEL state still shows.
      if (!this._glassNow()) {
        ctx.fillText(arm._boostReel ? 'BOOST REEL \u00D72' : 'hold [\u21E7] fast reel', left + 8, strainY + strainH + 16);
      } else if (arm._boostReel) {
        ctx.fillText('BOOST REEL \u00D72', left + 8, strainY + strainH + 16);
      }
    }
    ctx.textAlign = 'left';
  }

  /**
   * @private The broadside advisory. Glass: she can be orbited by touch only while she holds station (STATION_KEEP),
   * with the TURN PAD; name the pad only then and only while it is on screen, else just the state.
   */
  _aspectBroadside() {
    if (!this._glassNow()) return 'ASPECT: BROADSIDE \u2014 orbit to end-on';
    return this._glassTurnPadUp() && this._arm && this._arm.state === 'STATION_KEEP'
      ? 'ASPECT: BROADSIDE \u2014 use the TURN PAD to turn her end-on'
      : 'ASPECT: BROADSIDE';
  }

  _glassTurnPadUp() {
    const c = this._glassControls;
    return !!(c && typeof c.isTurnPadUp === 'function' && c.isTurnPadUp());
  }

  /**
   * @private NET advisory chain (the % itself lives in the odds strip's NET column, so no duplicate % is shown).
   * Priority: width → range → off-axis → tumble (with the live de-spin readout).
   * @returns {{ text: string, color: string }|null}
   */
  _buildNetAdvisory(target, range, pct) {
    const arm = this._arm;
    if (!target) return null;
    const netClass = getNetClassForType(arm.type);
    const CN = Constants.CAPTURE_NET;
    const tumbleOn = Constants.isFeatureEnabled && Constants.isFeatureEnabled('LASER_DESPIN');
    const tumbleRate = tumbleOn ? (target.tumbleRate ?? null) : null;

    let advisory = '';
    let advisoryCol = 'rgba(0, 255, 170, 0.6)';

    // Off-axis warning: the auto-aim leads the target, but a big lead angle (fast transverse drift) makes the shot
    // fragile; teach the player to re-aim / match velocity before firing.
    let offAxisDeg = 0;
    const tScene = (typeof arm._getTargetScenePos === 'function') ? arm._getTargetScenePos() : null;
    if (tScene && arm.position) {
      const relVel = (arm._leadTargetVelValid && arm._leadTargetVel) ? arm._leadTargetVel : null;
      const launchSpeedScene = (netClass.LAUNCH_SPEED || 10) * M;
      const lead = computeLeadAim(arm.position, tScene, relVel, launchSpeedScene);
      offAxisDeg = lead.offAxisDeg;
    }
    const offAxisWarn = CN.OFF_AXIS_WARN_DEG || 12;

    // Width fork: wider-than-mouth debris is a deterministic reel-time net failure; warn BEFORE the player commits.
    // Orientation-aware: the live approach bearing lets a long body read ASPECT (fits end-on) instead of TOO_WIDE.
    let approachDir = null;
    if (tScene && arm.position) {
      approachDir = {
        x: tScene.x - arm.position.x,
        y: tScene.y - arm.position.y,
        z: tScene.z - arm.position.z,
      };
    }
    const fit = assessNetFit(target, netClass, approachDir, arm.id);   // her id: a piece she circles in step is not "DE-SPIN FIRST" to her (lane M)

    if (fit.fit === 'TOO_WIDE') {
      // Only advise GRIPPER when this arm carries one (the Spinner doesn't: point at the Weaver)
      const toolset = (Constants.DAUGHTER_TOOLSETS && Constants.DAUGHTER_TOOLSETS[arm.type])
        || (typeof arm.availableTools === 'function' ? arm.availableTools() : arm.toolset) || [];
      if (this._glassNow()) {
        // The tool cycle has no touch control. Name REEL / SEND DAUGHTER only while their chips are up.
        const reel = this._chipUp('REEL');
        const send = this._chipUp('SEND DAUGHTER');
        // A daughter who carries a gripper and whose row shows CHANGE TOOL: that button is the way to it.
        advisory = toolset.includes('GRIPPER') && this._toolButtonUp()
          ? 'too wide for this net \u2014 tap CHANGE TOOL for the gripper'
          : 'too wide for this net'
            + (reel && send ? ' \u2014 tap REEL, then SEND DAUGHTER' : reel ? ' \u2014 tap REEL' : send ? ' \u2014 tap SEND DAUGHTER' : '');
      } else {
        advisory = toolset.includes('GRIPPER')
          ? 'too wide \u2014 use GRIPPER [`]'
          : 'too wide \u2014 recall [R], send the Large [D]';
      }
      advisoryCol = '#ff5555';
    } else if (fit.fit === 'ASPECT') {
      // Broadside on a body that fits end-on. Tumble makes θ sweep: de-spin first to freeze the aspect, THEN orbit.
      const inSpec = (Constants.NET_TUMBLE_PENALTY?.IN_SPEC_DEG) || 10;
      const deg = Math.abs(tumbleRate || 0) * RAD2DEG;
      if (tumbleRate != null && deg > inSpec && !target._despinning) {
        // On glass the de-spin clause stays only while the DE-SPIN button is up; else the plain broadside advice.
        advisory = !this._glassNow() ? keysDespinWords(target, 'de-spin to freeze aspect [L]')
          : this._glassDespinUp() ? `de-spin to freeze aspect: hold DE-SPIN${despinTimeSuffix(target)}`
            : this._aspectBroadside();
        advisoryCol = '#ffd166';
      } else {
        advisory = this._aspectBroadside();
        advisoryCol = '#ffd166';
      }
    } else if (range > (netMaxReachM(netClass) || CN.ENVELOPE_RANGE || 100)) advisory = 'too far. Close in';
    else if (range > (CN.BASELINE_RANGE_MAX || 75)) advisory = 'edge of envelope';
    else if (offAxisDeg > offAxisWarn) {
      advisory = `OFF AXIS ${Math.round(offAxisDeg)}°. Re-aim`;
      advisoryCol = '#ff7755';
    } else if (tumbleRate != null) {
      const deg = Math.abs(tumbleRate) * RAD2DEG;
      const inSpec = (Constants.NET_TUMBLE_PENALTY?.IN_SPEC_DEG) || 10;
      // Live °/s readout: while holding the de-spin key the tumble converges toward the in-spec threshold; the time to it
      // (screen clock, D8) is told wherever the laser has a mass and length to work with, and counts down while it fires.
      if (target._despinning) {
        advisory = `de-spinning ${deg.toFixed(1)}\u00B0/s \u2192 ${inSpec}\u00B0/s${despinTimeSuffix(target)}`;
        advisoryCol = '#66ddff';
      } else if (deg > inSpec) {
        advisory = `tumbling ${Math.round(deg)}\u00B0/s`
          + (!this._glassNow() ? ` \u2014 ${keysDespinWords(target)}`
            : this._glassDespinUp() ? ` \u2014 hold DE-SPIN${despinTimeSuffix(target)}` : '');
      }
    }
    // A NET ✓ whose DRAWN span outspans the bag gets an amber qualifier instead of silence (the verdict stays
    // logical; advisory-only). Fires only when the chain above was silent; 'good shot' remains the final fallback.
    if (!advisory && fit.fit === 'OK' && renderedSpanOverflows(target, netClass)) {
      advisory = `renders ~${Math.round(renderedSpanM(target))} m — the ${netClass.DIAMETER} m bag will visibly overflow`;
      advisoryCol = '#ffd166';
    }
    if (!advisory && pct >= 80) advisory = 'good shot';
    return advisory ? { text: advisory, color: advisoryCol } : null;
  }

  /**
   * @private Update the _skActive flag (no in-class reader since the station-keep centre dot was removed; kept for
   * callers and tests).
   */
  _updateSkActiveFlag() {
    this._skActive = !!(this._arm && this._arm.state === 'STATION_KEEP');
  }

}

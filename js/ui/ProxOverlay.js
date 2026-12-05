/**
 * ProxOverlay.js — the Zoom Ladder PROX NET (id 3) tactical overlay.
 *
 * On PROX NET the near field stays live (fidelity.debrisMode 'tactical') but the working range is 100 m – 2,000 km (since 2026-12-02, the
 * route map; the markers below keep their old 120 km search radius): individual meshes are sub-pixel, so this layer draws the tactical read over them:
 *   - VALUE-CODED OBJECT MARKERS from DebrisField.getEnhancedTargetList() (estimatedPoints/risk): VisualLaw VALUE
 *     gold, steady, radius exaggerated by value (MARKER_MIN_PX..MARKER_MAX_PX against VALUE_REF_PTS), never
 *     colour-alone. At most `labelBudget` (PROX NET = 7) markers carry a text label, ranked by estimatedPoints.
 *   - PLAYER MARKER: a PLAYER-green chevron rotated to the screen-space velocity heading (ClusterIcons ship grammar).
 *   - WIREFRAME DENSITY SHELLS: 2–3 translucent rings in the player's orbital plane at the FieldRiskModel sampling
 *     radii, each labelled with its zone and opacity-weighted by its measured shell density.
 *   - ROUTE MAP (DECISIONS §128, from `camera.mapFromU` = 2 u = 200 km from her ship out): every field and resupply satellite as an arc at its
 *     height in her orbit plane (Earth-centred), one label each ("525 km", "350 km · you are here · 4 found", "resupply satellite · 500 km"),
 *     a hollow dot per piece on another field's arc (its place is found when she arrives), one filled dot per satellite (the legend line
 *     is off, `MAP_LEGEND_SHOWN`). From there on the density-shell labels and the insertion trajectories are hidden, the arrival points too except one she
 *     PICKED (Sky 57 A1: its tag stays pinned to its place), and ONE still line sits under her ship ("Here: crowded" / "busy" / "quiet",
 *     from her local density, placed from her ship's screen point every frame). `render()` returns it as `map`.
 *   - INSERTION POINTS (when a target cluster is set): the InsertionPlanner's edge/mid/core candidates with
 *     risk-coloured trajectories, a VisualLaw gradient (INFO cyan at risk 0 → THREAT red-orange at risk 1) double-encoded
 *     in line width; the SELECTED candidate reads SELECTION blue with a heavier ring (white is LABEL).
 *
 * Same overlay style as ClusterIcons/ReachOrb: one full-screen canvas, pointer-events:none (selection is CYCLED by
 * the floor controller, so no hitboxes), built lazily on show(), opacity-transitioned, DOM-guarded (inert headless).
 * render() always computes and RETURNS the frame descriptors so tests assert layout/ranking/colours without a
 * browser; painting happens only when the canvas exists and the layer is shown.
 *
 * ProxNetFloor feeds render() from its own per-frame tick with an injected projector `(worldVec3) -> {x, y, visible}`;
 * the overlay has no camera, debris source or game loop.
 *
 * @module ui/ProxOverlay
 */

import { VisualLaw } from '../core/VisualLaw.js';
import { FloorContract } from '../core/FloorContract.js';
import { Constants } from '../core/Constants.js';
import { mono } from '../core/Typeface.js';
import { lerp } from '../core/MathUtil.js';
import { localDensity } from '../entities/FieldRiskModel.js';
import { placeBox, textWidth, clipOutRects, rectsKey, sharedHudKeepOut, publishArcLabelBoxes } from './HudKeepOut.js';

/** Value-marker radius band (px): radius = MIN + (MAX−MIN)·√(min(1, pts/REF)); √ keeps mid-value targets distinguishable. */
export const MARKER_MIN_PX = 3;
export const MARKER_MAX_PX = 14;
export const VALUE_REF_PTS = 1500;

/** Density-shell sampling (points per ring). */
export const SHELL_SEGMENTS = 48;

/** Trajectory stroke width band (px): width = MIN + (MAX−MIN)·risk. */
export const TRAJ_WIDTH_MIN_PX = 1;
export const TRAJ_WIDTH_MAX_PX = 3;

/** Insertion-point ring radius (px); the selected ring draws 1.4×. */
export const INSERTION_RING_PX = 8;

/** The PROX NET (id 3) contract row (labelBudget source). */
const FLOOR = FloorContract.byId(3);

/**
 * The route map (owner 2026-12-02, DECISIONS §128 rows 1 and 6): from this distance from her ship on (`camera.mapFromU`, 2 u =
 * 200 km) floor 3 draws every field and resupply satellite as an arc at its height, in her orbit plane. The arcs fade in over
 * MAP_FADE_U more (coordinator's call), and what has no meaning that far out (the density-shell labels, the insertion
 * trajectories) fades out the same way.
 */
export const MAP_FROM_U = (FLOOR.camera.mapFromU != null) ? FLOOR.camera.mapFromU : 2;
export const MAP_FADE_U = 2.5;
/** A hollow dot (a piece whose place is found when she arrives): diameter and spacing in px (coordinator's call). */
export const MAP_DOT_PX = 4;
export const MAP_DOT_GAP_PX = 8;
/** At most this many dots per field (more pieces: the label says "N pieces" again, as the dots are no longer the whole count). */
export const MAP_DOTS_MAX = 12;
/** Is the legend line drawn? No since Sky 57 A5 (owner's pick 2026-12-05: no colour key on floor 3; C8: this is the only legend there). The ONE switch. */
export const MAP_LEGEND_SHOWN = false;
/** The one legend line under the arc labels: what the hollow dots are. The canvas takes no pointer events, so no hover text. */
export const MAP_LEGEND = '\u25cb a piece: its place is found when she arrives';
/** Arc label line height (px) and the screen margin kept clear at the view's right edge. */
const MAP_LABEL_H_PX = 13;
/** The size the labels are drawn at (the 10 px mono face `_paint` sets); the text boxes are measured at it. */
const MAP_LABEL_PX = 10;
const MAP_EDGE_PX = 14;
/** Chord error allowed when sampling an arc (px): the step in angle follows from the camera distance. */
const MAP_SAG_PX = 0.5;
/** Arc sampling (Sky 57 A4): the widest angular step (rad), the most samples either side of her ship, and the halvings that find where an arc's visibility ends. */
const MAP_STEP_MAX = 0.05;
const MAP_N_MAX = 600;
const MAP_EDGE_ITERS = 12;
/** "You are here" shows on an arc only while her real height is within this many km of it: on a trip the registry's field stays the one
 *  she left until she arrives, and no arc says "you are here" in between. */
export const MAP_HERE_KM = 5;
/** The cached map is rebuilt when a probe point moves more than this on screen (px), or her height changes by this many km. */
const MAP_CACHE_PX = 1;
const MAP_CACHE_KM = 0.5;

/**
 * The one still line at her ship on the route map (Sky 57 A1, plan C5; the three words and their thresholds are ours): her local
 * density (`localDensity` of the shell counts round her ship, the number the old tag's "~N/min" came from) in a plain word.
 * A word changes at its threshold only once the density is HERE_HYSTERESIS past it, so a value sitting on a threshold cannot flicker.
 * The line sits below her marker, outside her keep-out box, and its text is the same for as long as the shells are (they refresh at 2 Hz).
 */
export const HERE_WORDS = Object.freeze({ crowded: 'Here: crowded', busy: 'Here: busy', quiet: 'Here: quiet' });
export const HERE_CROWDED_MIN = 0.6;
export const HERE_BUSY_MIN = 0.25;
export const HERE_HYSTERESIS = 0.05;
/** The line's top edge below her marker's centre (px) and its box height: clear of her 40 x 28 keep-out box (RouteMap SHIP_BOX_HALF_H_PX 14). */
const HERE_LINE_TOP_PX = 16;
const HERE_LINE_H_PX = 13;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function hexRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
const INFO_RGB = hexRgb(VisualLaw.COLORS.INFO);
const THREAT_RGB = hexRgb(VisualLaw.COLORS.THREAT);

export class ProxOverlay {
  constructor() {
    this._canvas = null;
    this._ctx2d = null;
    this._built = false;
    this._visible = false;
    this._mapCache = null;     // the route map's last build: {key, probes:[{w, x, y}], map} (see _cachedMap)
    this._hereWord = null;     // the word of the still line at her ship now (hysteresis memory)
    this._pin = null;          // Sky 59 fix 2: the picked point on the map: {zone, src:{x,y,z}, off:{x,y,z}} (see `_pinnedPos`)
  }

  /**
   * Sky 59 fix 2: where the PICKED arrival point stands on the route map this frame. The plan is re-read every 500 ms and each read places the
   * point about the same way from her ship (it lies on the line from the field's centre toward her), while the camera follows her every frame:
   * a point held fixed in space slid 27 px x 4 then snapped back. So between two reads the point keeps its offset from HER ship (it moves
   * with her, as the still line does); a new read (the plan's position changed) takes the new offset, which differs from the old by a sliver.
   * @param {{zone:string,pos:{x,y,z}}} c @param {{x,y,z}|null} ship
   * @returns {{x:number,y:number,z:number}}
   */
  _pinnedPos(c, ship) {
    if (!ship) { this._pin = null; return c.pos; }
    const p = c.pos, k = this._pin;
    if (!k || k.zone !== c.zone || k.src.x !== p.x || k.src.y !== p.y || k.src.z !== p.z) {
      this._pin = { zone: c.zone, src: { x: p.x, y: p.y, z: p.z }, off: { x: p.x - ship.x, y: p.y - ship.y, z: p.z - ship.z } };
    }
    const o = this._pin.off;
    return { x: ship.x + o.x, y: ship.y + o.y, z: ship.z + o.z };
  }

  isVisible() { return this._visible; }

  /**
   * Value-exaggerated marker radius for an estimatedPoints value.
   * @returns {number} px ∈ [MARKER_MIN_PX, MARKER_MAX_PX]
   */
  static markerRadiusPx(estimatedPoints) {
    const v = clamp01((estimatedPoints || 0) / VALUE_REF_PTS);
    return lerp(MARKER_MIN_PX, MARKER_MAX_PX, Math.sqrt(v));
  }

  /** Rank targets for the label budget: highest estimatedPoints first (ties stable by id), truncated to `budget`. */
  static rankByValue(targets, budget) {
    const list = Array.isArray(targets) ? targets.slice() : [];
    list.sort((a, b) => {
      const dv = (b.estimatedPoints || 0) - (a.estimatedPoints || 0);
      if (dv !== 0) return dv;
      return String(a.id).localeCompare(String(b.id));
    });
    return list.slice(0, Math.max(0, budget | 0));
  }

  /**
   * The VisualLaw gradient: risk 0 → INFO cyan, risk 1 → THREAT red-orange (linear RGB lerp). Colour is never the
   * sole channel: callers double-encode risk in stroke width (trajWidthPx).
   * @returns {string} 'rgb(r,g,b)'
   */
  static riskColor(risk01) {
    const t = clamp01(risk01 || 0);
    const r = Math.round(lerp(INFO_RGB[0], THREAT_RGB[0], t));
    const g = Math.round(lerp(INFO_RGB[1], THREAT_RGB[1], t));
    const b = Math.round(lerp(INFO_RGB[2], THREAT_RGB[2], t));
    return `rgb(${r}, ${g}, ${b})`;
  }

  /** Risk-scaled trajectory stroke width (px), the non-colour risk channel. */
  static trajWidthPx(risk01) {
    return TRAJ_WIDTH_MIN_PX + (TRAJ_WIDTH_MAX_PX - TRAJ_WIDTH_MIN_PX) * clamp01(risk01 || 0);
  }

  /**
   * Orthonormal in-plane basis of the player's orbital plane (the ReachOrb plane rule): normal = pos × vel; a
   * degenerate/missing velocity falls back to the scene equator. Orients the density-shell rings.
   * @param {{x,y,z}} posU
   * @param {{x,y,z}|null} velU
   * @returns {{e1:{x,y,z}, e2:{x,y,z}}}
   */
  static planeBasis(posU, velU) {
    const p = posU || { x: 1, y: 0, z: 0 };
    const v = velU || { x: 0, y: 0, z: 0 };
    let nx = p.y * v.z - p.z * v.y;
    let ny = p.z * v.x - p.x * v.z;
    let nz = p.x * v.y - p.y * v.x;
    let nLen = Math.hypot(nx, ny, nz);
    const pLen = Math.hypot(p.x, p.y, p.z) || 1;
    if (!(nLen > 1e-9 * pLen)) { nx = 0; ny = 0; nz = 1; nLen = 1; }
    nx /= nLen; ny /= nLen; nz /= nLen;
    let e1x = p.x - (p.x * nx + p.y * ny + p.z * nz) * nx;
    let e1y = p.y - (p.x * nx + p.y * ny + p.z * nz) * ny;
    let e1z = p.z - (p.x * nx + p.y * ny + p.z * nz) * nz;
    let e1Len = Math.hypot(e1x, e1y, e1z);
    if (!(e1Len > 1e-12)) { e1x = 1; e1y = 0; e1z = 0; e1Len = 1; }
    e1x /= e1Len; e1y /= e1Len; e1z /= e1Len;
    return {
      e1: { x: e1x, y: e1y, z: e1z },
      e2: {
        x: ny * e1z - nz * e1y,
        y: nz * e1x - nx * e1z,
        z: nx * e1y - ny * e1x,
      },
    };
  }

  /**
   * Sample a circle of radius `radiusU` around `centerU` in the plane basis: world-space points, no projection.
   * @returns {Array<{x:number,y:number,z:number}>}
   */
  static ringPoints(centerU, radiusU, basis, n = SHELL_SEGMENTS) {
    const { e1, e2 } = basis;
    const pts = [];
    for (let i = 0; i < n; i++) {
      const th = (i / n) * Math.PI * 2;
      const c = Math.cos(th) * radiusU;
      const s = Math.sin(th) * radiusU;
      pts.push({
        x: centerU.x + c * e1.x + s * e2.x,
        y: centerU.y + c * e1.y + s * e2.y,
        z: centerU.z + c * e1.z + s * e2.z,
      });
    }
    return pts;
  }

  /**
   * How much of the route map shows at a camera distance from her ship (scene units): 0 below `MAP_FROM_U`, a straight ramp to 1
   * over `MAP_FADE_U` more. At exactly MAP_FROM_U it is 0 (the arcs are being built and not yet visible).
   */
  static mapAlpha(distU) {
    if (!(distU >= MAP_FROM_U)) return 0;
    return clamp01((distU - MAP_FROM_U) / MAP_FADE_U);
  }

  /**
   * The word of the still line at her ship: 'crowded' / 'busy' / 'quiet' from her local density ∈ [0,1]. `prev` (the word shown now)
   * only changes once the density is HERE_HYSTERESIS past the threshold, so a density sitting on one cannot flicker.
   * @param {number} density01 @param {('crowded'|'busy'|'quiet'|null)} [prev]
   * @returns {'crowded'|'busy'|'quiet'}
   */
  static hereWord(density01, prev = null) {
    const d = clamp01(density01 || 0);
    const h = HERE_HYSTERESIS;
    const crowdedAt = prev === 'crowded' ? HERE_CROWDED_MIN - h : prev === 'busy' || prev === 'quiet' ? HERE_CROWDED_MIN + h : HERE_CROWDED_MIN;
    if (d >= crowdedAt) return 'crowded';
    const busyAt = prev === 'busy' ? HERE_BUSY_MIN - h : prev === 'quiet' ? HERE_BUSY_MIN + h : HERE_BUSY_MIN;
    return d >= busyAt ? 'busy' : 'quiet';
  }

  /**
   * The words of a field's or satellite's label (the route map). Pure; `found` is only given for her own field.
   * Sky 57 A5 (owner's pick 2026-12-05): a field's label is its height ("750 km"); the dots say how many pieces, so the words "N pieces" and
   * "high field" are gone. Exceptions: more than MAP_DOTS_MAX pieces (the dot row is not the whole truth: "N pieces" again) and none left
   * ("no pieces left": a missing dot row alone would read as unscanned). Her own field keeps "you are here" and her count.
   */
  static arcLabel(item, { here = false, found = null } = {}) {
    const km = `${Math.round(item.altKm)} km`;
    if (item.kind === 'sat') return `resupply satellite \u00b7 ${km}${here ? ' \u00b7 you are here' : ''}`;
    if (here) return `${km} \u00b7 you are here${found != null ? ` \u00b7 ${found} found` : ''}`;
    const n = Math.max(0, item.pieces | 0);
    if (n > MAP_DOTS_MAX) return `${km} \u00b7 ${n} pieces`;
    return n > 0 ? km : `${km} \u00b7 no pieces left`;
  }

  /**
   * World-space samples of the arc of radius `radiusU` round the origin (Earth's centre) in the plane basis, from `-halfSpan` to
   * `+halfSpan` radians either side of the basis' e1 (her ship's direction), `2n + 1` points, the middle one (index n) on e1.
   * @returns {Array<{x:number,y:number,z:number}>}
   */
  static arcPoints(radiusU, basis, halfSpan, n) {
    const { e1, e2 } = basis;
    const pts = [];
    const m = Math.max(1, n | 0);
    for (let k = -m; k <= m; k++) {
      const th = (k / m) * halfSpan;
      const c = Math.cos(th) * radiusU;
      const s = Math.sin(th) * radiusU;
      pts.push({ x: c * e1.x + s * e2.x, y: c * e1.y + s * e2.y, z: c * e1.z + s * e2.z });
    }
    return pts;
  }

  /**
   * Is the point behind the globe from the camera? The camera-to-point segment enters Earth's sphere (radius `Constants.EARTH_RADIUS`, centre
   * the origin) before it reaches the point (the test RealSkyLayer uses for its dots). No camera: nothing is hidden. Pure.
   * @param {{x,y,z}|null} cam @param {{x,y,z}} p @returns {boolean}
   */
  static hiddenByEarth(cam, p) {
    if (!cam) return false;
    const dx = p.x - cam.x, dy = p.y - cam.y, dz = p.z - cam.z;
    const a = dx * dx + dy * dy + dz * dz;
    if (a < 1e-12) return false;
    const b = 2 * (cam.x * dx + cam.y * dy + cam.z * dz);
    const c = cam.x * cam.x + cam.y * cam.y + cam.z * cam.z - Constants.EARTH_RADIUS * Constants.EARTH_RADIUS;
    const disc = b * b - 4 * a * c;
    if (disc <= 0) return false;
    const t1 = (-b - Math.sqrt(disc)) / (2 * a);
    return t1 > 0 && t1 < 1;
  }

  /**
   * The runs of an arc to stroke: consecutive visible samples, each run extended to the exact place its visibility ends - the camera's
   * plane or Earth's limb - found by bisecting the angle (the stroke used to drop the segment that crossed the plane, so a band stopped a
   * sample short of the screen's edge: 35 px at 8 u). `pts` are the 2n + 1 samples from -half to +half; `at(th)` is the projected point at
   * angle th, or null when it is not visible. Pure over `at`.
   * @returns {Array<Array<{x:number,y:number,visible:true}>>}
   */
  static arcRuns(pts, at, half, n) {
    const runs = [];
    let run = null;
    const angle = (i) => ((i - n) / n) * half;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p.visible) {
        if (!run) {
          run = [];
          if (i > 0) { const e = ProxOverlay._edge(at, angle(i), angle(i - 1)); if (e) run.push(e); }
        }
        run.push({ x: p.x, y: p.y, visible: true });
      } else if (run) {
        const e = ProxOverlay._edge(at, angle(i - 1), angle(i));
        if (e) run.push(e);
        runs.push(run);
        run = null;
      }
    }
    if (run) runs.push(run);
    return runs;
  }

  /** @private The last visible point between a visible angle `vis` and an invisible one `hid` (bisection, MAP_EDGE_ITERS halvings). */
  static _edge(at, vis, hid) {
    let a = vis, b = hid, best = null;
    for (let k = 0; k < MAP_EDGE_ITERS; k++) {
      const m = (a + b) / 2;
      const p = at(m);
      if (p) { a = m; best = p; } else b = m;
    }
    return best;
  }

  /**
   * One frame of the route map's arcs and dots (see MAP_FROM_U). Pure over its inputs and the projector.
   * @param {{x,y,z}} shipPos
   * @param {{x,y,z}|null} shipVel
   * @param {number} distU camera distance from her ship (scene units)
   * @param {{fields?:Array<{id,altKm,kind?,pieces?}>, sats?:Array<{id,altKm}>, hereId?:(string|null)}} fieldMap `hereId` reads "you are
   *   here" only while her real height (from `shipPos`) is within MAP_HERE_KM of that arc
   * @param {number|null} found pieces of her own field she has found, or null when not known
   * @param {(pos:{x,y,z}) => {x,y,visible}} proj
   * @param {{viewW:number, viewH:number}} view
   * @param {Array<{l,t,r,b}>|null} [keepOut] the HUD panels' rectangles (HudKeepOut): no label or legend line lies on one
   * @param {{x,y,z}|null} [camPos] the camera's place: the part of an arc the globe hides from it is not drawn (null: nothing is hidden)
   * @private
   */
  static _buildMap(shipPos, shipVel, distU, fieldMap, found, proj, view, keepOut = null, camPos = null) {
    const basis = ProxOverlay.planeBasis(shipPos, shipVel);
    const shipR = Math.hypot(shipPos.x, shipPos.y, shipPos.z);
    const herKm = (shipR - Constants.EARTH_RADIUS) * 100;
    const items = [];
    for (const f of (fieldMap.fields || [])) {
      if (f && f.altKm > 0) items.push({ id: f.id, kind: f.kind === 'high' ? 'high' : 'field', altKm: f.altKm, pieces: f.pieces | 0 });
    }
    for (const s of (fieldMap.sats || [])) {
      if (s && s.altKm > 0) items.push({ id: s.id, kind: 'sat', altKm: s.altKm, pieces: 0 });
    }
    // Stepping: the chord's sag stays under MAP_SAG_PX: sag = r th^2 / 8, one px = 2 tan(fov/2) d / viewH.
    const tanHalf = Math.tan((FLOOR.camera.fov * Math.PI / 360));
    const pxU = (2 * tanHalf * distU) / Math.max(1, view.viewH);
    const arcs = [];
    for (const it of items) {
      const r = Constants.EARTH_RADIUS + it.altKm / 100;
      // Sky 57 A4 (plan C9: the owner's "bands full length"): the whole circle, half = PI, the half the globe hides cut at its limb
      // (`hiddenByEarth`). Before, 1.7 distU / r + 0.05 rad either side: the band stopped on the screen from a slant view.
      const half = Math.PI;
      const step = Math.min(MAP_STEP_MAX, Math.sqrt(8 * MAP_SAG_PX * pxU / r));
      const n = Math.min(MAP_N_MAX, Math.max(4, Math.ceil(half / Math.max(step, 1e-4))));
      const wpts = ProxOverlay.arcPoints(r, basis, half, n);
      const pts = wpts.map((q) => {
        const p = proj(q) || { x: 0, y: 0, visible: false };
        if (p.visible && ProxOverlay.hiddenByEarth(camPos, q)) return { x: p.x, y: p.y, visible: false };
        return p;
      });
      const runs = ProxOverlay.arcRuns(pts, (th) => {
        const c = Math.cos(th) * r, sn = Math.sin(th) * r;
        const q = { x: c * basis.e1.x + sn * basis.e2.x, y: c * basis.e1.y + sn * basis.e2.y, z: c * basis.e1.z + sn * basis.e2.z };
        const p = proj(q);
        return (p && p.visible && !ProxOverlay.hiddenByEarth(camPos, q)) ? { x: p.x, y: p.y, visible: true } : null;
      }, half, n);
      const here = it.id != null && it.id === fieldMap.hereId && Math.abs(it.altKm - herKm) <= MAP_HERE_KM;
      const labelText = ProxOverlay.arcLabel(it, { here, found: (here && it.kind !== 'sat') ? found : null });
      arcs.push({
        id: it.id, kind: it.kind, altKm: it.altKm, radiusU: r, here, pieces: it.pieces,
        labelText, label: null, anchor: null, labelBox: null, pts, runs, dots: [],
      });
    }
    // Dots: where her ship's own direction crosses each arc (index n, the middle sample). A hollow dot per piece on another
    // field's arc (its place is not known until she arrives), laid in a short row along the arc; a satellite is one filled dot.
    let hollow = false;
    for (const a of arcs) {
      const mid = (a.pts.length - 1) / 2;
      const p0 = a.pts[mid], p1 = a.pts[mid + 1];
      if (!p0 || !p0.visible) continue;
      let tx = 1, ty = 0;
      if (p1 && p1.visible) {
        const l = Math.hypot(p1.x - p0.x, p1.y - p0.y);
        if (l > 1e-6) { tx = (p1.x - p0.x) / l; ty = (p1.y - p0.y) / l; }
      }
      if (a.kind === 'sat') {
        a.dots.push({ x: p0.x, y: p0.y, visible: true, filled: true });
      } else if (!a.here && a.pieces > 0) {
        const k = Math.min(a.pieces, MAP_DOTS_MAX);
        for (let i = 0; i < k; i++) {
          const o = (i - (k - 1) / 2) * MAP_DOT_GAP_PX;
          a.dots.push({ x: p0.x + tx * o, y: p0.y + ty * o, visible: true, filled: false });
        }
        hollow = true;
      }
    }
    // Labels once each, nearest height to hers first. A label sits at the first point along its arc, from the view's right edge
    // inwards, where its box (the measured text) is inside the view and clear of every HUD panel and of every label already placed;
    // none found: dropped (the farthest arc's goes first, as it is placed last).
    const maxX = view.viewW - MAP_EDGE_PX;
    const font = MAP_LABEL_PX;
    const order = arcs.slice().sort((a, b) => Math.abs(a.altKm - herKm) - Math.abs(b.altKm - herKm));
    const boxes = [];
    // The still line at her ship is placed first: no label lies on it (its box is the widest of its three words, so a changed word moves nothing).
    const shipPt = proj(shipPos);
    const lineBox = (shipPt && shipPt.visible) ? ProxOverlay.hereLineBox(shipPt, font) : null;
    if (lineBox) boxes.push(lineBox);
    for (const a of order) {
      const w = textWidth(a.labelText, font);
      const cands = a.pts.filter((p) => p.visible && p.x <= maxX && p.x >= 0 && p.y >= 0 && p.y <= view.viewH).sort((p, q) => q.x - p.x);
      const hit = placeBox({
        cands, view, keepOut, placed: boxes, margin: 2,
        boxAt: (p) => ({ l: p.x - 4 - w, r: p.x - 4, t: p.y - 5 - MAP_LABEL_H_PX, b: p.y - 5 }),
      });
      if (!hit) continue;
      a.anchor = { x: hit.cand.x, y: hit.cand.y };
      a.labelBox = hit.box;
      boxes.push(hit.box);
      a.label = a.labelText;
    }
    // The legend line: under the labels, the same rule (rows downwards, each from the right edge inwards).
    let legend = null;
    if (hollow && MAP_LEGEND_SHOWN) {
      const low = boxes.reduce((m, b) => Math.max(m, b.b), view.viewH * 0.4);
      const lw = textWidth(MAP_LEGEND, font);
      const cands = [];
      for (let y = low + 18; y <= view.viewH - 8 && cands.length < 3000; y += 16) for (let x = maxX; x - lw >= 8; x -= 48) cands.push({ x, y });
      const hit = placeBox({
        cands, view, keepOut, placed: boxes, margin: 2,
        boxAt: (c) => ({ l: c.x - lw, r: c.x, t: c.y - MAP_LABEL_H_PX, b: c.y }),
      });
      if (hit) legend = { text: MAP_LEGEND, x: hit.cand.x, y: hit.cand.y, box: hit.box };
    }
    return { distU, arcs, legend, shipLineBox: lineBox };
  }

  /** The box of the still line below her marker at screen point `p`: centred on it, the width of the widest of the three words. */
  static hereLineBox(p, font = MAP_LABEL_PX) {
    const w = Math.max(...Object.values(HERE_WORDS).map((t) => textWidth(t, font)));
    return { l: p.x - w / 2, r: p.x + w / 2, t: p.y + HERE_LINE_TOP_PX, b: p.y + HERE_LINE_TOP_PX + HERE_LINE_H_PX };
  }

  /**
   * The route map for this frame, rebuilt only when it changed: `_buildMap` samples 14 arcs of up to 31 points and builds every label,
   * which is too much to do at 60 fps. The last build is kept and reused while the field map (the same object: ProxNetFloor re-reads
   * it at its 500 ms refresh), her count found, the camera distance (0.1 %), the view's size and her height (0.5 km) are unchanged and three
   * probe points (her ship and one `distU` along each of the plane's axes, fixed in the world) land within 1 px of where they were
   * drawn. The probes carry everything the projection depends on: her position (the arcs follow her along the orbit), the camera's
   * place and turn, the lens.
   * @returns {{distU, arcs, legend}} the cached build: treat as read-only (render copies it before adding `alpha`)
   * @private
   */
  _cachedMap(frame, distU, proj, view, keepOut) {
    const found = Number.isFinite(frame.found) ? frame.found : null;
    const herKm = (Math.hypot(frame.shipPos.x, frame.shipPos.y, frame.shipPos.z) - Constants.EARTH_RADIUS) * 100;
    const c = this._mapCache;
    // The panels' rectangles are part of the key (the labels dodge them): the same array, or the same numbers.
    const keepSame = !!c && (c.keepOut === keepOut || c.keepKey === rectsKey(keepOut));
    if (c && keepSame && c.fieldMap === frame.fieldMap && c.found === found && Math.abs(c.distU - distU) <= 0.001 * distU && c.viewW === view.viewW
        && c.viewH === view.viewH && Math.abs(c.herKm - herKm) <= MAP_CACHE_KM) {
      let same = true;
      for (const pr of c.probes) {
        const q = proj(pr.w);
        if (!q || !!q.visible !== pr.visible || (pr.visible && Math.hypot(q.x - pr.x, q.y - pr.y) > MAP_CACHE_PX)) { same = false; break; }
      }
      if (same) return c.map;
    }
    const map = ProxOverlay._buildMap(frame.shipPos, frame.shipVel || null, distU, frame.fieldMap, found, proj, view, keepOut, frame.cameraPos || null);
    const { e1, e2 } = ProxOverlay.planeBasis(frame.shipPos, frame.shipVel || null);
    const s = frame.shipPos;
    const probes = [s, { x: s.x + e1.x * distU, y: s.y + e1.y * distU, z: s.z + e1.z * distU },
      { x: s.x + e2.x * distU, y: s.y + e2.y * distU, z: s.z + e2.z * distU }].map((w) => {
      const q = proj(w) || { x: 0, y: 0, visible: false };
      return { w, x: q.x, y: q.y, visible: !!q.visible };
    });
    this._mapCache = { fieldMap: frame.fieldMap, found, distU, viewW: view.viewW, viewH: view.viewH, herKm, probes, map, keepOut, keepKey: rectsKey(keepOut) };
    return map;
  }

  _build() {
    if (this._built || typeof document === 'undefined' || !document.body) return;
    this._built = true;
    const canvas = document.createElement('canvas');
    canvas.id = 'ladder-prox-overlay';
    // z-index 32 (ReachOrb's slot; the two never coexist: orb is NAVCOM, this is PROX NET), beneath the cluster icons
    // (33) + transfer panel (34). No hitboxes: selection cycling is dispatch-driven (ProxNetFloor.cycleInsertion).
    canvas.style.cssText = [
      'position:absolute', 'left:0', 'top:0', 'width:100%', 'height:100%',
      'pointer-events:none', 'z-index:32', 'opacity:0', 'transition:opacity 0.3s',
    ].join(';');
    document.body.appendChild(canvas);
    this._canvas = canvas;
    this._ctx2d = canvas.getContext ? canvas.getContext('2d') : null;
  }

  show() { this._build(); this._visible = true; if (this._canvas) this._canvas.style.opacity = '1'; }

  hide() {
    this._visible = false;
    publishArcLabelBoxes([]);
    if (this._canvas) {
      this._canvas.style.opacity = '0';
      // Clear at once so a re-shown overlay never flashes a stale frame.
      if (this._ctx2d) this._ctx2d.clearRect(0, 0, this._canvas.width, this._canvas.height);
    }
  }

  /**
   * Compute (and, when the DOM layer is shown, paint) one overlay frame.
   *
   * @param {object} frame
   * @param {Array} [frame.targets] - merged marker records:
   *                 {id, estimatedPoints, risk, posU:{x,y,z}} (ProxNetFloor
   *                 merges getEnhancedTargetList entries with live positions)
   * @param {{x,y,z}} [frame.shipPos] - player position (scene units)
   * @param {number} [frame.shipAngleRad] - screen-space velocity heading
   * @param {{x,y,z}|null} [frame.shipVel] - player velocity (shell plane)
   * @param {Array} [frame.shells] - FieldRiskModel shell reads:
   *                 {radiusU, radiusKm, sat01, cumCount} (rings center on ship)
   * @param {object|null} [frame.insertion] - {candidates, selectedIndex} from
   *                 the InsertionPlanner via ProxNetFloor
   * @param {number} [frame.labelBudget] - default FLOOR.labelBudget (7)
   * @param {{x,y,z}|null} [frame.cameraPos] - camera position: with the ship's, the distance that gates the route map
   * @param {Array<{l,t,r,b}>} [frame.keepOut] - the HUD panels' rectangles in CSS px (default: the page's, read by HudKeepOut)
   * @param {object|null} [frame.fieldMap] - {fields:[{id,altKm,kind,pieces}], sats:[{id,altKm}], hereId} (ProxNetFloor.buildFieldMap)
   * @param {number|null} [frame.found] - pieces of her own field she has found (her arc's label), null = not known
   * @param {number} [frame.viewW] @param {number} [frame.viewH] - the view in px (default: the window, else 1629 x 998)
   * @param {(pos:{x,y,z}) => {x,y,visible}} project - world→screen
   * @returns {{
   *   markers: Array<{id, x, y, visible, rPx, color, labeled, label, risk}>,
   *   ship: {x, y, visible, angleRad}|null,
   *   shells: Array<{radiusKm, sat01, alpha, zoneLabel, pts:Array<{x,y,visible}>}>,
   *   insertion: {
   *     points: Array<{zone, x, y, visible, selected, risk01, color, label}>,
   *     trajectories: Array<{zone, selected, risk01, color, widthPx, pts:Array<{x,y,visible}>}>,
   *   }|null,
   *   map: {distU, alpha, clip, arcs: Array<{id, kind, altKm, radiusU, here, labelText, label, anchor, labelBox, pts, dots}>, legend}|null,
   * }}
   */
  render(frame = {}, project) {
    const budget = (frame.labelBudget != null) ? frame.labelBudget : FLOOR.labelBudget;
    // The route map (from MAP_FROM_U out): her distance to the camera. Without a camera position there is no map.
    const cp = frame.cameraPos, sp = frame.shipPos;
    const distU = (cp && sp) ? Math.hypot(cp.x - sp.x, cp.y - sp.y, cp.z - sp.z) : 0;
    const mapOn = distU >= MAP_FROM_U;
    const mapAlpha = ProxOverlay.mapAlpha(distU);
    const proj = (typeof project === 'function')
      ? project
      : () => ({ x: 0, y: 0, visible: false });

    const targets = Array.isArray(frame.targets) ? frame.targets : [];
    const labeledIds = new Set(ProxOverlay.rankByValue(targets, budget).map((t) => t.id));
    const markers = [];
    for (const t of targets) {
      if (!t || !t.posU) continue;
      const p = proj(t.posU) || { x: 0, y: 0, visible: false };
      const labeled = labeledIds.has(t.id);
      markers.push({
        id: t.id,
        x: p.x, y: p.y, visible: !!p.visible,
        rPx: ProxOverlay.markerRadiusPx(t.estimatedPoints),
        color: VisualLaw.COLORS.VALUE,      // gold, STEADY (never pulses)
        labeled,
        label: labeled ? `${t.estimatedPoints || 0}` : null,
        risk: t.risk || null,
      });
    }

    let ship = null;
    if (frame.shipPos) {
      const p = proj(frame.shipPos) || { x: 0, y: 0, visible: false };
      ship = { x: p.x, y: p.y, visible: !!p.visible, angleRad: frame.shipAngleRad || 0 };
    }

    const shells = [];
    // A5 (route map): the density shells are rings round her ship, seen from far out their labels stack on it. From MAP_FROM_U on
    // they lose their labels and fade out as the arcs fade in.
    if (frame.shipPos && Array.isArray(frame.shells) && frame.shells.length && mapAlpha < 1) {
      const basis = ProxOverlay.planeBasis(frame.shipPos, frame.shipVel || null);
      for (const s of frame.shells) {
        if (!(s && s.radiusU > 0)) continue;
        const pts3 = ProxOverlay.ringPoints(frame.shipPos, s.radiusU, basis);
        shells.push({
          radiusKm: s.radiusKm,
          sat01: clamp01(s.sat01 || 0),
          alpha: 1 - mapAlpha,
          zoneLabel: mapOn ? null : `${s.radiusKm} km \u00b7 ${s.cumCount || 0}`,
          pts: pts3.map((q) => proj(q) || { x: 0, y: 0, visible: false }),
        });
      }
    }

    let insertion = null;
    let pinnedNow = false;
    const cands = frame.insertion && Array.isArray(frame.insertion.candidates)
      ? frame.insertion.candidates : null;
    if (cands && cands.length) {
      const sel = frame.insertion.selectedIndex | 0;
      const picked = Number.isInteger(frame.insertion.pickedIndex) ? frame.insertion.pickedIndex : -1;
      const points = [];
      const trajectories = [];
      for (let i = 0; i < cands.length; i++) {
        const c = cands[i];
        if (!c || !c.pos) continue;
        // Sky 57 A1: on the route map the arrival points are not drawn at all, except the one she PICKED (cycled or tapped to), pinned to
        // its own place. The default point sits ~1 km from her ship, so from far out its ring and tag lay on her arrow and, as the plan is
        // re-read every 500 ms while the camera follows her, slid along 4 steps and snapped back.
        if (mapOn && i !== picked) continue;
        const selected = i === sel;
        const risk01 = clamp01(c.riskScore || 0);
        const pin = mapOn && i === picked;
        if (pin) pinnedNow = true;
        const p = proj(pin ? this._pinnedPos(c, frame.shipPos) : c.pos) || { x: 0, y: 0, visible: false };
        const riskPct = Math.round(risk01 * 100);
        const rate = Number.isFinite(c.estScavengeRate) ? c.estScavengeRate.toFixed(1) : '\u2014';
        const dv = Number.isFinite(c.dvEstimate) ? `${Math.round(c.dvEstimate)} m/s` : '\u2014';
        points.push({
          zone: c.zone,
          x: p.x, y: p.y, visible: !!p.visible,
          selected,
          risk01,
          // Selection is SELECTION blue (VisualLaw.COLORS.SELECTION); unselected points read
          // the risk gradient. Selection double-encodes via the heavier ring.
          color: selected ? VisualLaw.COLORS.SELECTION : ProxOverlay.riskColor(risk01),
          label: `${(c.zone || '').toUpperCase()} \u00b7 risk ${riskPct}% \u00b7 ~${rate}/min \u00b7 \u0394V ${dv}`,
        });
        trajectories.push({
          zone: c.zone,
          selected,
          risk01,
          color: ProxOverlay.riskColor(risk01),
          widthPx: ProxOverlay.trajWidthPx(risk01) + (selected ? 1 : 0),
          pts: (c.waypoints || []).map((q) => proj(q) || { x: 0, y: 0, visible: false }),
        });
      }
      // A5 (route map): the trajectories are drawn to the ship's own scale and read broken from far out; the arrival points stay.
      insertion = { points, trajectories: mapOn ? [] : trajectories };
    }

    let map = null;
    if (mapOn && frame.shipPos && frame.fieldMap) {
      const view = {
        viewW: Number.isFinite(frame.viewW) ? frame.viewW : (typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1629),
        viewH: Number.isFinite(frame.viewH) ? frame.viewH : (typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 998),
      };
      // The panels' rectangles (frame.keepOut, else the page's HUD reader): no label lies on one, and the arcs pass behind them.
      const keepOut = Array.isArray(frame.keepOut) ? frame.keepOut : sharedHudKeepOut().rects();
      map = this._cachedMap(frame, distU, proj, view, keepOut);
      // The still line at her ship (A1): its place is read from her ship's screen point every frame (so it cannot slide); its word from her
      // local density, which only the 2 Hz refresh changes. No shell counts: no line.
      let shipLine = null;
      if (ship && ship.visible && Array.isArray(frame.shells) && frame.shells.length) {
        this._hereWord = ProxOverlay.hereWord(localDensity(frame.shells), this._hereWord);
        shipLine = { text: HERE_WORDS[this._hereWord], x: ship.x, y: ship.y + HERE_LINE_TOP_PX + HERE_LINE_H_PX - 3, color: VisualLaw.COLORS.INFO };
      } else {
        this._hereWord = null;
      }
      map = { ...map, alpha: mapAlpha, clip: keepOut, shipLine };
    }
    if (!map) this._hereWord = null;
    if (!pinnedNow) this._pin = null;   // off the map, or nothing picked: the next pick pins afresh

    // The route map's labels on the other canvas keep clear of these (RouteMap asks `arcLabelBoxes()`).
    publishArcLabelBoxes(map ? map.arcs.filter((a) => a.labelBox).map((a) => a.labelBox).concat(map.legend ? [map.legend.box] : [], map.shipLine && map.shipLineBox ? [map.shipLineBox] : []) : []);
    const out = { markers, ship, shells, insertion, map };
    this._paint(out);
    return out;
  }

  _paint(f) {
    const canvas = this._canvas;
    const g = this._ctx2d;
    if (!canvas || !g || !this._visible) return;
    const w = (typeof window !== 'undefined') ? window.innerWidth : canvas.width;
    const h = (typeof window !== 'undefined') ? window.innerHeight : canvas.height;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    g.clearRect(0, 0, w, h);
    g.font = mono(10);

    // The route map's arcs under everything else (context first, never occludes the actionables); they pass behind the HUD panels.
    if (f.map) {
      g.save();
      clipOutRects(g, w, h, f.map.clip);
      this._paintMap(g, f.map);
      g.restore();   // the font and the dash reset to what they were at save() (the canvas label size, set above)
    }

    // Density shells first (context, never occludes the actionables).
    for (const s of f.shells) {
      const fade = (s.alpha != null) ? s.alpha : 1;
      g.strokeStyle = VisualLaw.COLORS.INFO;
      g.globalAlpha = (0.12 + 0.28 * s.sat01) * fade;   // density-weighted translucency
      g.lineWidth = 1;
      this._strokePolyline(g, s.pts, false);
      const tag = s.zoneLabel ? s.pts.find((p) => p.visible) : null;
      if (tag) {
        g.globalAlpha = 0.5 * fade;
        g.fillStyle = VisualLaw.COLORS.INFO;
        g.textAlign = 'left';
        g.fillText(s.zoneLabel, tag.x + 4, tag.y - 4);
      }
      g.globalAlpha = 1;
    }

    // Trajectories under their arrival points.
    if (f.insertion) {
      for (const t of f.insertion.trajectories) {
        g.strokeStyle = t.color;
        g.lineWidth = t.widthPx;
        g.globalAlpha = t.selected ? 0.9 : 0.45;
        this._strokePolyline(g, t.pts, true);
        g.globalAlpha = 1;
      }
      for (const p of f.insertion.points) {
        if (!p.visible) continue;
        const r = INSERTION_RING_PX * (p.selected ? 1.4 : 1);
        g.strokeStyle = p.color;
        g.lineWidth = p.selected ? 2 : 1;
        g.beginPath();
        g.arc(p.x, p.y, r, 0, Math.PI * 2);
        g.stroke();
        // Cross-hair tick (shape channel: selection/risk never colour-alone).
        g.beginPath();
        g.moveTo(p.x - r - 3, p.y); g.lineTo(p.x - r + 3, p.y);
        g.moveTo(p.x + r - 3, p.y); g.lineTo(p.x + r + 3, p.y);
        g.stroke();
        g.fillStyle = p.color;
        g.textAlign = 'left';
        g.fillText(p.label, p.x + r + 5, p.y + 3);
      }
    }

    for (const m of f.markers) {
      if (!m.visible) continue;
      g.strokeStyle = m.color;
      g.lineWidth = 1;
      g.globalAlpha = 0.9;
      g.beginPath();
      // Diamond (VisualLaw debris shape) sized by value.
      g.moveTo(m.x, m.y - m.rPx);
      g.lineTo(m.x + m.rPx, m.y);
      g.lineTo(m.x, m.y + m.rPx);
      g.lineTo(m.x - m.rPx, m.y);
      g.closePath();
      g.stroke();
      if (m.labeled) {
        g.fillStyle = m.color;
        g.textAlign = 'center';
        g.fillText(m.label, m.x, m.y - m.rPx - 4);
      }
      g.globalAlpha = 1;
    }

    // Player chevron (heritage green, points along the screen velocity).
    if (f.ship && f.ship.visible) {
      const { x, y, angleRad } = f.ship;
      const L = 7;
      g.strokeStyle = VisualLaw.COLORS.PLAYER;
      g.lineWidth = 2;
      g.beginPath();
      const tipX = x + Math.cos(angleRad) * L;
      const tipY = y + Math.sin(angleRad) * L;
      const backA = angleRad + Math.PI * 0.75;
      const backB = angleRad - Math.PI * 0.75;
      g.moveTo(x + Math.cos(backA) * L, y + Math.sin(backA) * L);
      g.lineTo(tipX, tipY);
      g.lineTo(x + Math.cos(backB) * L, y + Math.sin(backB) * L);
      g.stroke();
    }
  }

  /** @private Paint the route map: the arcs, their dots, their labels, the one legend line. */
  _paintMap(g, map) {
    const a0 = map.alpha;
    if (!(a0 > 0)) return;
    g.lineWidth = 1;
    for (const a of map.arcs) {
      g.strokeStyle = a.here ? VisualLaw.COLORS.PLAYER : VisualLaw.COLORS.INFO;
      g.globalAlpha = (a.here ? 0.6 : 0.38) * a0;
      g.setLineDash && g.setLineDash(a.kind === 'sat' ? [5, 4] : []);
      for (const run of (a.runs || [a.pts])) this._strokePolyline(g, run, true);
    }
    g.setLineDash && g.setLineDash([]);
    for (const a of map.arcs) {
      for (const d of a.dots) {
        g.globalAlpha = 0.9 * a0;
        g.beginPath();
        if (d.filled) {
          g.fillStyle = VisualLaw.COLORS.INFO;
          g.arc(d.x, d.y, MAP_DOT_PX * 0.75, 0, Math.PI * 2);
          g.fill();
        } else {
          g.strokeStyle = VisualLaw.COLORS.INFO;
          g.arc(d.x, d.y, MAP_DOT_PX / 2, 0, Math.PI * 2);
          g.stroke();
        }
      }
    }
    g.textAlign = 'right';
    for (const a of map.arcs) {
      if (!a.label || !a.anchor) continue;
      g.globalAlpha = (a.here ? 0.95 : 0.75) * a0;
      g.fillStyle = a.here ? VisualLaw.COLORS.PLAYER : VisualLaw.COLORS.INFO;
      g.fillText(a.label, a.anchor.x - 4, a.anchor.y - 5);
    }
    if (map.legend) {
      g.globalAlpha = 0.7 * a0;
      g.fillStyle = VisualLaw.COLORS.INFO;
      g.textAlign = 'right';
      g.fillText(map.legend.text, map.legend.x, map.legend.y);
    }
    if (map.shipLine) {
      g.globalAlpha = 0.85 * a0;
      g.fillStyle = map.shipLine.color;
      g.textAlign = 'center';
      g.fillText(map.shipLine.text, map.shipLine.x, map.shipLine.y);
    }
    g.globalAlpha = 1;
  }

  /** @private Stroke a projected polyline, skipping invisible segments. `open` connects i→i+1 only; closed rings join last→first. */
  _strokePolyline(g, pts, open) {
    if (!pts || pts.length < 2) return;
    g.beginPath();
    const n = pts.length;
    const last = open ? n - 1 : n;
    for (let i = 0; i < last; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      if (!a.visible || !b.visible) continue;
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
    }
    g.stroke();
  }

  /** Remove the whole layer. */
  dispose() {
    publishArcLabelBoxes([]);
    if (this._canvas && this._canvas.remove) this._canvas.remove();
    this._canvas = null;
    this._ctx2d = null;
    this._built = false;
    this._visible = false;
    this._mapCache = null;
  }
}

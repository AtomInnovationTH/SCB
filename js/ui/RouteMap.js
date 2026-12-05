/**
 * RouteMap.js — the floor 3 route map (Sky 54 lane B; owner 2026-12-02, DECISIONS §128 rows 1-6): zoomed out on floor 3, up to three
 * routes are drawn from her ship, each with its gas, days and pay, and one button names the first stop and flies her there.
 *
 * Two layers, both here:
 *   - a canvas (the ProxOverlay pattern): each route is a line from her ship; every climb is a short spiral leg between her orbit's radius
 *     and the stop's height radius, drawn over 4 degrees of her orbit ahead of her (the real climb is hundreds of turns: the leg's label
 *     says how many). The picked route is drawn bright and 3 px wide in the selection blue, the others 1.5 px grey; routes that share a
 *     leg sit 4 px apart. The canvas takes no pointer events: a tap on a line is hit-tested by main.js's tap path (`tapAt`), the same way
 *     the insertion points are, so a drag, the wheel and a pinch always pass through.
 *   - a small panel (DOM, Mac and iPad): one row per route (name, gas, days, pay; the best of each column marked), the sort words in a
 *     header line, and a button named for the picked route's first stop ("Fly to 525 km field"). When a pick cannot happen the button is
 *     shown disabled with the reason, never hidden. No risk column (step 3).
 *
 * Shown on floor 3 while the camera is at `mapFromU` or farther from her ship and the game runs; while a trip is under way it shows one line
 * instead ("On the way to 525 km field · day 3 of 38"). `update()` always computes and RETURNS the frame, paints only where a canvas exists.
 * Heights draw at `Constants.EARTH_RADIUS + altKm / 100` in her orbit plane (`ProxOverlay.planeBasis`, e1 toward her, e2 along her track).
 *
 * @module ui/RouteMap
 */

import { VisualLaw } from '../core/VisualLaw.js';
import { Constants } from '../core/Constants.js';
import { FloorContract } from '../core/FloorContract.js';
import { mono } from '../core/Typeface.js';
import { ProxOverlay } from './ProxOverlay.js';
import { placeBox, textWidth, clipOutRects, sharedHudKeepOut, arcLabelBoxes } from './HudKeepOut.js';
import { STOPPED_EVENTS } from './WhereNextList.js';
import { creditsText, daysText, kgText, STAY_ID, PUSH_PREFIX, CALL_ID, WAIT_ID } from '../systems/WhereNextRows.js';

/** The distance from her ship (scene units, 100 km each) from which the map shows; floor 3's own `camera.mapFromU` (lane A) when it has one. */
export const MAP_FROM_FALLBACK_U = 2;
/** One climb is drawn over this many degrees of her orbit ahead of her (coordinator's call: the real climb is hundreds of turns). */
export const LEG_DEG = 4;
/** Sample points per spiral leg. */
export const LEG_SEGMENTS = 14;
/** A tap within this many px of a route line picks the route (a 20 px band). */
export const HIT_PX = 10;
/** Routes that share a leg sit this many px apart. */
export const LANE_PX = 4;
/** Line widths (px): the picked route and the others. */
export const PICKED_WIDTH_PX = 3;
export const OTHER_WIDTH_PX = 1.5;
/** The others are grey; the picked route is the selection blue. */
export const OTHER_COLOR = '#9aa3ad';
/** The panel: its distance above the viewport bottom (CSS px; over the iPad's bottom-centre floor 3 buttons, which end 136 px up) and its width. */
export const PANEL_BOTTOM_PX = 144;
export const PANEL_WIDTH_PX = 520;
/** Row and button heights (CSS px): the iPad's touch target is 44. */
export const ROW_PX_DESKTOP = 28;
export const ROW_PX_GLASS = 44;
export const BUTTON_PX_DESKTOP = 36;
export const BUTTON_PX_GLASS = 44;
/** The panel's element ids. */
export const PANEL_ID = 'route-map-panel';
export const CANVAS_ID = 'route-map-canvas';

/** The words (plain, no code names). */
export const TRIPS_CLOSED_TEXT = 'Trips open when this mission ends';
export const CANT_FLY_TEXT = "Can't fly this route now";
export const NO_ROUTES_TEXT = 'No routes from here';
export const BEST_MARK = '\u2605';
/** The column labels. The gas column is gas USED (`totals.gasKg`); the where-next list says "kg left" for the same route, so the words differ. */
export const COLUMN_LABELS = { gas: 'gas used', days: 'days', pay: 'pay' };
/** The columns' least widths (CSS px) so the labels line up over the values. */
const COLUMN_MIN_PX = { gas: 76, days: 76, pay: 84 };

const DEG = Math.PI / 180;
const SECONDS_PER_DAY = 86400;
const CAMERA_FLOOR = 3;
/** The canvas labels' size (px; the 10 px mono face `_paintCanvas` sets): their boxes are measured at it. */
const LABEL_PX = 10;
/** A label's text box on the canvas (10 px mono, drawn with a 3 px outline): height above and below the baseline, and the side padding. */
const TEXT_ABOVE_PX = 12;
const TEXT_BELOW_PX = 5;
const TEXT_PAD_PX = 2;
/** The box kept clear round her ship's screen point (where the zone tag is drawn): half width and half height. */
export const SHIP_BOX_HALF_W_PX = 20;
export const SHIP_BOX_HALF_H_PX = 14;
/** The route badge: its circle's radius and its distance above (or below) its point. */
const BADGE_R_PX = 8;
const BADGE_UP_PX = 14;

/** Her orbital period (s) at Earth-centred radius `radiusU`: the 400 km period scaled by (r / r400)^1.5 (Kepler's third law). */
export function periodSAt(radiusU) {
  const r400 = Constants.EARTH_RADIUS + 400 / 100;
  return Constants.ORBITAL_PERIOD_400KM * Math.pow(Math.max(1e-6, radiusU) / r400, 1.5);
}

/** The map's distance from her ship (scene units): floor 3's `camera.mapFromU` when set, else 2. */
export function mapFromU() {
  const row = FloorContract.byId(CAMERA_FLOOR);
  const v = row && row.camera ? row.camera.mapFromU : undefined;
  return Number.isFinite(v) ? v : MAP_FROM_FALLBACK_U;
}

/** "about 600 orbits": hundreds to the nearest ten, never "about 0". */
export function orbitsText(orbits) {
  const n = orbits >= 100 ? Math.round(orbits / 10) * 10 : Math.max(1, Math.round(orbits));
  return `about ${n} ${n === 1 ? 'orbit' : 'orbits'}`;
}

/**
 * The name of a place a route stops at (names: Sky 54 plan, interface 5). A resupply satellite is "resupply satellite (500 km)", a station
 * stop its object's name when one is given, any other field "525 km field".
 * @param {{what?: string, id?: string, altKm?: number}} move a `move` step @param {string|null} [stationName] the station's own name, for a station stop
 * @returns {string}
 */
export function placeName(move, stationName = null) {
  const km = Math.round(move && Number.isFinite(move.altKm) ? move.altKm : 0);
  if (move && move.what === 'sat') return `resupply satellite (${km} km)`;
  if (move && move.station && stationName) return stationName;
  return `${km} km field`;
}

/** The `move` steps a route draws as climbs: a field or a satellite (a push stays where she is). At most two (RouteCost). */
export function climbSteps(route) {
  return ((route && route.steps) || []).filter((s) => s && s.kind === 'move' && (s.what === 'field' || s.what === 'sat')).slice(0, 2);
}

/**
 * The short name of a stop in a route row (Sky 55 F4): a field "800 km", a resupply satellite "satellite 500 km", a station its own name.
 * The button keeps the longer `placeName` words.
 * @param {{what?: string, altKm?: number, station?: boolean}} move @param {(string|null)} [stationName]
 */
export function shortPlaceName(move, stationName = null) {
  const km = Math.round(move && Number.isFinite(move.altKm) ? move.altKm : 0);
  if (move && move.what === 'sat') return `satellite ${km} km`;
  if (move && move.station && stationName) return stationName;
  return `${km} km`;
}

/** The labelled pieces a route catches at one of its stops (the steps after that move, up to the next move), two at most: "Vespa + ORBCOMM OG2". */
function catchesAt(route, move) {
  const steps = (route && route.steps) || [];
  const at = steps.indexOf(move);
  if (at < 0) return '';
  const out = [];
  for (let i = at + 1; i < steps.length && steps[i].kind !== 'move'; i++) {
    if (steps[i].kind === 'catch' && steps[i].label) out.push(steps[i].label);
  }
  return out.slice(0, 2).join(' + ');
}

/**
 * A route's name in the panel, in short words: its stops in order ("800 km, then satellite 825 km"); "Stay here, then ..." when it catches
 * here first; "Stay here" when it only stays. `detail` adds the pieces it catches at each stop ("800 km (Vespa), then ..."): the panel
 * asks for it when two routes would otherwise read the same.
 * @param {object} route a planner route @param {(string|null)} [stationName] @param {{detail?: boolean}} [opts]
 */
export function routeName(route, stationName = null, opts = {}) {
  const moves = climbSteps(route);
  const names = moves.map((m) => {
    const n = shortPlaceName({ ...m, station: !!(route.stops && route.stops[m.stop] && route.stops[m.stop].kind === 'station') }, stationName);
    const d = opts.detail ? catchesAt(route, m) : '';
    return d ? `${n} (${d})` : n;
  }).join(', then ');
  const pushes = ((route && route.steps) || []).some((s) => s && s.kind === 'move' && s.what === 'push');
  if (!moves.length) return pushes ? 'Push it down' : 'Stay here';
  return route.firstRowId === STAY_ID ? `Stay here, then ${names}` : names;
}

/**
 * The button's words for a route: named for the first stop (Sky 54 interface 5). A field "Fly to 525 km field", a satellite "Fly to resupply
 * satellite (500 km)", Stay "Stay here", a push "Push it down", the call "Call the satellite", the wait "Wait for the station".
 * @param {object} route @returns {string}
 */
export function buttonText(route, stationName = null) {
  const id = route && route.firstRowId;
  if (id === STAY_ID) return 'Stay here';
  if (id === CALL_ID) return 'Call the satellite';
  if (id === WAIT_ID) return 'Wait for the station';
  if (typeof id === 'string' && id.startsWith(PUSH_PREFIX)) return 'Push it down';
  const first = climbSteps(route).find((m) => m.id === id) || climbSteps(route)[0];
  return first ? `Fly to ${placeName({ ...first, station: !!(route.stops && route.stops[first.stop] && route.stops[first.stop].kind === 'station') }, stationName)}` : 'Fly there now';
}

/**
 * The one line a trip under way shows: "On the way to 525 km field · day 3 of 38" (the day only while the burn runs, from the trip's own
 * `tripDay`). Null when no trip runs (idle, or the choice is open).
 * @param {object|null} trip a TransferTrip (or a stand-in with the same methods) @returns {string|null}
 */
export function tripLineText(trip) {
  if (!trip || typeof trip.isActive !== 'function' || !trip.isActive()) return null;
  if (typeof trip.isChoosing === 'function' && trip.isChoosing()) return null;
  if (typeof trip.isLiningUp === 'function' && trip.isLiningUp()) return 'Waiting here for the station to line up';
  if (typeof trip.isCalling === 'function' && trip.isCalling()) return 'Calling the resupply satellite';
  const f = trip.field;
  const sat = f && Constants.RESUPPLY && Array.isArray(Constants.RESUPPLY.SATS) && Constants.RESUPPLY.SATS.some((s) => s.id === f.id);
  const place = f && Number.isFinite(f.altKm) ? placeName({ what: sat ? 'sat' : 'field', altKm: f.altKm }) : null;
  let s = place ? `On the way to ${place}` : 'On the way';
  if (typeof trip.isBurning === 'function' && trip.isBurning() && trip.profile && typeof trip.tripDay === 'function') {
    const d = trip.tripDay();
    if (d && Number.isFinite(d.day) && Number.isFinite(d.days)) s += ` \u00b7 day ${d.day} of ${d.days}`;
  }
  return s;
}

/** The shortest distance (px) from a point to a polyline of `{x, y, visible}` points (visible segments only); Infinity when none. */
export function distToPolyline(pts, x, y) {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (!a.visible || !b.visible) continue;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
  }
  return best;
}

/**
 * One spiral leg in the world: `LEG_SEGMENTS + 1` points, radius linear from `r0` to `r1`, angle from `phi0` to `phi0 + LEG_DEG` (radians
 * from her own place, positive ahead of her along her track), in the basis' plane around Earth's centre.
 */
export function legPoints(basis, r0, r1, phi0) {
  const { e1, e2 } = basis;
  const pts = [];
  for (let k = 0; k <= LEG_SEGMENTS; k++) {
    const t = k / LEG_SEGMENTS;
    const r = r0 + (r1 - r0) * t;
    const phi = phi0 + LEG_DEG * DEG * t;
    const c = Math.cos(phi) * r, s = Math.sin(phi) * r;
    pts.push({ x: c * e1.x + s * e2.x, y: c * e1.y + s * e2.y, z: c * e1.z + s * e2.z });
  }
  return pts;
}

const lowest = (xs) => xs.reduce((a, b) => (b < a ? b : a), Infinity);
const highest = (xs) => xs.reduce((a, b) => (b > a ? b : a), -Infinity);

export class RouteMap {
  /**
   * @param {object} deps
   * @param {Document|null} [deps.doc] the page's document (null = headless: frames only)
   * @param {() => ({routes: object[], owed?: boolean, sortBy?: string}|null)} deps.getPlan the planner's answer (main.js: `planRoutes(routePanelState(), {sortBy})`)
   * @param {() => string[]} [deps.selectable] ids of the where-next rows that can be picked now (empty while no choice is pending)
   * @param {(rowId: string) => boolean} deps.onFly the pick (main.js: notePick + `pickWhereNext`)
   * @param {() => string} [deps.sortText] the list's sort words ("most credits"); a change re-plans
   * @param {() => string} [deps.stateKey] a cheap key of the owed state and whether a choice is pending (main.js: both are plain flags); a change re-plans
   * @param {() => boolean} [deps.isInputBlocked] the game would swallow input
   * @param {() => (string|null)} [deps.tripLine] the line a trip under way shows (`tripLineText`)
   * @param {() => boolean} [deps.glass] on the iPad (44 px targets)
   * @param {() => (string|null)} [deps.stationName] the station object's own name
   * @param {() => Array<{l,t,r,b}>} [deps.keepOut] the HUD panels' rectangles in CSS px (default with a document: the page's, read by HudKeepOut)
   */
  constructor(deps = {}) {
    this._doc = deps.doc || null;
    this._keepOut = typeof deps.keepOut === 'function' ? deps.keepOut : (this._doc ? () => sharedHudKeepOut().rects() : () => []);
    this._getPlan = typeof deps.getPlan === 'function' ? deps.getPlan : () => null;
    this._selectable = typeof deps.selectable === 'function' ? deps.selectable : () => [];
    this._onFly = typeof deps.onFly === 'function' ? deps.onFly : () => false;
    this._sortText = typeof deps.sortText === 'function' ? deps.sortText : () => '';
    this._stateKey = typeof deps.stateKey === 'function' ? deps.stateKey : () => '';
    this._blocked = typeof deps.isInputBlocked === 'function' ? deps.isInputBlocked : () => false;
    this._tripLine = typeof deps.tripLine === 'function' ? deps.tripLine : () => null;
    this._glass = typeof deps.glass === 'function' ? deps.glass : () => false;
    this._stationName = typeof deps.stationName === 'function' ? deps.stationName : () => null;
    this._shown = false;
    this._picked = 0;
    this._plan = null;            // {routes (top 3), owed, selectable}
    this._dirty = true;           // the planner is asked at the next frame: set on show, after a pick, by `markDirty()`
    this._askKey = null;          // the sort + state the plan was asked under
    this._rev = 0;                // moves when the plan or the pick changes (the panel repaints only then)
    this._asks = 0;
    this._last = null;            // the last frame (hit tests read its screen polylines)
    this._canvas = null; this._g = null;
    this._root = null; this._paintKey = null; this._rowEls = [];
    this._btnEl = null; this._disposed = false;
  }

  isShown() { return this._shown; }
  /** How many times the planner was asked (it is never asked on a timer). */
  asks() { return this._asks; }
  pickedIndex() { return this._picked; }
  lastFrame() { return this._last; }

  /**
   * Ask the planner again at the next frame (main.js: the events that change a route, as the where-next list does: a catch, a piece found,
   * a fate marked, a hand-over).
   */
  markDirty() { this._dirty = true; }

  /**
   * @private Ask the planner, only when the map starts to show, after a pick, when `markDirty()` was called, or when the sort or the
   * state key moved (the planner's memo key moves with her height and every piece, so a timer would miss it each time: 38-51 ms).
   * A throwing planner leaves no routes.
   */
  _ask() {
    let key = '';
    try { key = `${this._sortText()}|${this._stateKey()}`; } catch (_e) { key = ''; }
    if (!this._dirty && key === this._askKey) return;
    this._dirty = false;
    this._askKey = key;
    this._asks++;
    let r = null;
    try { r = this._getPlan(); } catch (_e) { r = null; }
    let sel = [];
    try { sel = this._selectable() || []; } catch (_e) { sel = []; }
    const routes = r && Array.isArray(r.routes) ? r.routes.slice(0, 3) : [];
    // the picked route stays picked while the planner still offers it (a re-plan can reorder); else the first
    const keyOf = (x) => `${(x && x.ids ? x.ids.join('>') : '')}|${x ? x.firstRowId : ''}|${x && x.steps ? x.steps.map((s) => s.kind + (s.id ?? '')).join(',') : ''}`;
    const was = this._plan && this._plan.routes[this._picked] ? keyOf(this._plan.routes[this._picked]) : null;
    this._plan = r ? { routes, owed: r.owed !== false, selectable: Array.isArray(sel) ? sel : [] } : null;
    const at = was === null ? -1 : routes.findIndex((x) => keyOf(x) === was);
    this._picked = at >= 0 ? at : 0;
    this._rev++;
  }

  /** The route to draw as picked: tapping a row or a line, or the first when the map first shows. @returns {boolean} the pick stands */
  selectRoute(i) {
    const n = this._plan ? this._plan.routes.length : 0;
    if (!(i >= 0 && i < n)) return false;
    this._picked = i;
    this._rev++;
    this._paintKey = null;
    return true;
  }


  /**
   * The button's state for the picked route.
   * @returns {{text: string, rowId: (string|null), disabled: boolean, reason: (string|null)}|null} null when there is no route
   */
  button() {
    const p = this._plan;
    if (!p || !p.routes.length) return null;
    const route = p.routes[this._picked] || p.routes[0];
    const text = buttonText(route, this._safeStation());
    const rowId = route.firstRowId ?? null;
    let blocked = false;
    try { blocked = !!this._blocked(); } catch (_e) { blocked = true; }
    if (!p.owed) return { text, rowId, disabled: true, reason: TRIPS_CLOSED_TEXT };
    if (rowId == null || !p.selectable.includes(rowId)) return { text, rowId, disabled: true, reason: CANT_FLY_TEXT };
    if (blocked) return { text, rowId, disabled: true, reason: null };
    return { text, rowId, disabled: false, reason: null };
  }

  _safeStation() { try { return this._stationName(); } catch (_e) { return null; } }

  /**
   * The button's press: the pick of the picked route's first stop (main.js `onFly`: the same pick the where-next list makes).
   * Nothing happens while the button is disabled.
   * @returns {boolean} the pick went through
   */
  fly() {
    const b = this._shown ? this.button() : null;
    if (!b || b.disabled || b.rowId == null) return false;
    let ok = false;
    try { ok = !!this._onFly(b.rowId); } catch (_e) { ok = false; }
    if (ok) this._dirty = true;
    return ok;
  }

  /**
   * A tap or click at (x, y) in CSS px: a route line within `HIT_PX` picks that route (nearest wins) and the tap is taken; nothing else
   * changes. The caller (main.js `_touchTap`) is the only way in, so a drag over a line never gets here.
   * @returns {boolean} the tap hit a route line
   */
  tapAt(x, y) {
    const f = this._last;
    if (!this._shown || !f || f.mode !== 'routes') return false;
    try { if (this._blocked()) return false; } catch (_e) { return false; }
    let best = -1, bestD = Infinity;
    for (const r of f.routes) {
      const d = distToPolyline(r.polyline, x, y);
      if (d <= HIT_PX && d < bestD) { best = r.i; bestD = d; }
    }
    if (best < 0) return false;
    this.selectRoute(best);
    return true;
  }

  /** The panel's model: header, the rows (best marks), the button, or the one line. Pure over the plan. */
  panelModel() {
    const p = this._plan;
    if (!p || !p.routes.length) return { mode: 'none', header: NO_ROUTES_TEXT, rows: [], button: null };
    const rs = p.routes;
    const gas = rs.map((r) => r.totals.gasKg), days = rs.map((r) => Math.round(r.totals.days)), pay = rs.map((r) => Math.round(r.totals.valueCr));
    const differs = (xs) => xs.length > 1 && xs.some((v) => v !== xs[0]);
    const bestGas = differs(gas) ? lowest(gas) : null, bestDays = differs(days) ? lowest(days) : null, bestPay = differs(pay) ? highest(pay) : null;
    const st = this._sortText();
    // Short names (F4): two routes that would read the same get the pieces each catches at its stops added.
    const station = this._safeStation();
    const base = rs.map((r) => routeName(r, station));
    const names = rs.map((r, i) => (base.some((n, j) => j !== i && n === base[i]) ? routeName(r, station, { detail: true }) : base[i]));
    return {
      mode: 'routes',
      header: st ? `Routes \u00b7 sorted by ${st}` : 'Routes',
      columns: COLUMN_LABELS,
      rows: rs.map((r, i) => ({
        i, picked: i === this._picked, name: `${i + 1} \u00b7 ${names[i]}`,
        gas: `${kgText(gas[i])} kg`, days: daysText(r.totals.days), pay: `${creditsText(pay[i])} cr`,
        bestGas: bestGas !== null && gas[i] === bestGas, bestDays: bestDays !== null && days[i] === bestDays, bestPay: bestPay !== null && pay[i] === bestPay,
      })),
      button: this.button(),
    };
  }

  /**
   * One frame: decide whether the map shows, ask the planner (only when it starts to show, after a pick, or when the sort, the owed state or an event changed a route), lay the routes out, update the panel and the canvas.
   * @param {object} frame
   * @param {boolean} frame.active floor 3 is the floor she is on and the game runs (not paused)
   * @param {(p:{x,y,z}) => {x:number,y:number,visible:boolean}} frame.project world to screen
   * @param {{x,y,z}} frame.shipPos @param {{x,y,z}|null} [frame.shipVel] @param {{x,y,z}} frame.camPos
   * @returns {{shown: boolean, mode: ('none'|'routes'|'trip'), line: (string|null), routes: object[], distU: number}}
   */
  update(frame = {}) {
    const { active, project, shipPos, shipVel, camPos } = frame;
    let distU = 0;
    if (shipPos && camPos) distU = Math.hypot(camPos.x - shipPos.x, camPos.y - shipPos.y, camPos.z - shipPos.z);
    const show = !!active && !!shipPos && !!camPos && typeof project === 'function' && distU >= mapFromU() && !this._disposed;
    if (!show) {
      if (this._shown) this._hide();
      this._last = { shown: false, mode: 'none', line: null, routes: [], distU };
      return this._last;
    }
    const first = !this._shown;
    this._shown = true;
    if (first) { this._picked = 0; this._plan = null; this._dirty = true; this._rev++; }
    let line = null;
    try { line = this._tripLine(); } catch (_e) { line = null; }
    if (line) {
      this._last = { shown: true, mode: 'trip', line, routes: [], distU };
      this._paintPanel(this._last);
      this._clearCanvas();
      return this._last;
    }
    this._ask();
    let keep = [];
    try { keep = this._keepOut() || []; } catch (_e) { keep = []; }
    const view = {
      viewW: Number.isFinite(frame.viewW) ? frame.viewW : (typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 1629),
      viewH: Number.isFinite(frame.viewH) ? frame.viewH : (typeof window !== 'undefined' && window.innerHeight ? window.innerHeight : 998),
    };
    const shipBox = this._shipBox(project, shipPos);
    const routes = this._layout(project, shipPos, shipVel || null, view, keep, shipBox);
    this._last = { shown: true, mode: this._plan && this._plan.routes.length ? 'routes' : 'none', line: null, routes, distU, clip: keep, shipBox };
    this._paintPanel(this._last);
    this._paintCanvas(this._last);
    return this._last;
  }

  /** @private The small box round her ship's screen point that no label may cover; null when she is off screen. */
  _shipBox(project, shipPos) {
    const p = project(shipPos);
    if (!p || !p.visible) return null;
    return { l: p.x - SHIP_BOX_HALF_W_PX, r: p.x + SHIP_BOX_HALF_W_PX, t: p.y - SHIP_BOX_HALF_H_PX, b: p.y + SHIP_BOX_HALF_H_PX };
  }

  /** @private Every drawn route: its legs, stops, badge and one polyline in screen px; then each label's place (HUD panels, her ship and other labels kept clear). */
  _layout(project, shipPos, shipVel, view, keep, shipBox) {
    const p = this._plan;
    if (!p || !p.routes.length) return [];
    const basis = ProxOverlay.planeBasis(shipPos, shipVel);
    const herR = Math.hypot(shipPos.x, shipPos.y, shipPos.z);
    const period = periodSAt(herR);
    const ER = Constants.EARTH_RADIUS;
    const sharing = new Map();
    const out = [];
    // pass 1: the legs of every route
    for (let i = 0; i < p.routes.length; i++) {
      const route = p.routes[i];
      const legs = [];
      let r0 = herR, km0 = (herR - ER) * 100;
      climbSteps(route).forEach((m, k) => {
        const r1 = ER + m.altKm / 100;
        const key = `${k}:${Math.round(km0)}-${Math.round(m.altKm)}`;
        const tl = (route.legs || []).find((l) => l && l.kind === 'transfer' && l.stop === m.stop);
        const days = tl && Number.isFinite(tl.days) ? tl.days : null;
        const pts = legPoints(basis, r0, r1, k * LEG_DEG * DEG).map((q) => project(q) || { x: 0, y: 0, visible: false });
        legs.push({ k, key, fromKm: km0, toKm: m.altKm, days, orbits: days !== null ? days * SECONDS_PER_DAY / period : null, name: placeName({ ...m, station: !!(route.stops && route.stops[m.stop] && route.stops[m.stop].kind === 'station') }, this._safeStation()), pts, what: m.what });
        if (!sharing.has(key)) sharing.set(key, []);
        sharing.get(key).push(i);
        r0 = r1; km0 = m.altKm;
      });
      out.push({ i, route, legs });
    }
    // pass 2: the shared legs sit 4 px apart (across the leg's chord), then the descriptors
    const res = [];
    for (const o of out) {
      const picked = o.i === this._picked;
      for (const leg of o.legs) {
        const group = sharing.get(leg.key);
        const lane = group.indexOf(o.i);
        const off = (lane - (group.length - 1) / 2) * LANE_PX;
        if (group.length > 1 && off !== 0) {
          const a = leg.pts[0], b = leg.pts[leg.pts.length - 1];
          const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
          const nx = -dy / len, ny = dx / len;
          leg.pts = leg.pts.map((q) => ({ x: q.x + nx * off, y: q.y + ny * off, visible: q.visible }));
        }
        const mid = leg.pts[Math.floor(leg.pts.length / 2)];
        leg.mid = { x: mid.x, y: mid.y, visible: mid.visible };
        // Sky 57 A5 (owner's pick 2026-12-05): the days only; "about N orbits" is gone from the map (`orbitsText` stays exported, unused here).
        leg.label = leg.days !== null ? daysText(leg.days) : 'climb';
      }
      const polyline = [];
      for (const leg of o.legs) for (const q of leg.pts) polyline.push(q);
      const stops = o.legs.map((leg) => {
        const e = leg.pts[leg.pts.length - 1];
        return { x: e.x, y: e.y, visible: e.visible, label: `stop ${leg.k + 1}`, altKm: leg.toKm, name: leg.name };
      });
      const end = polyline.length ? polyline[polyline.length - 1] : null;
      res.push({
        i: o.i, picked, name: routeName(o.route, this._safeStation()), rowId: o.route.firstRowId ?? null,
        color: picked ? VisualLaw.COLORS.SELECTION : OTHER_COLOR, widthPx: picked ? PICKED_WIDTH_PX : OTHER_WIDTH_PX,
        legs: o.legs, polyline, stops, badge: end ? { x: end.x, y: end.y, visible: end.visible, text: String(o.i + 1) } : null,
      });
    }
    this._placeLabels(res, view, keep, shipBox);
    return res;
  }

  /**
   * @private Where each label goes, so none lies on a HUD panel, on her ship or on another label (Sky 55 F1, F3). The first place that
   * fits is taken, nearest the natural one: a badge (its circle) at the end of its line or back along it; the picked route's "stop N"
   * beside its dot; its leg labels at the leg's middle or along it. None fits: dropped (`badge` null, `labelAt` null). Badges are placed
   * first (the picked route's first), then the stop labels, then the leg labels.
   */
  _placeLabels(res, view, keep, shipBox) {
    const font = LABEL_PX;
    const placed = (shipBox ? [shipBox] : []).concat(arcLabelBoxes());   // her ship, and the arc labels already on the other canvas
    const textBox = (x, y, w, align) => {
      const l = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
      return { l: l - TEXT_PAD_PX, r: l + w + TEXT_PAD_PX, t: y - TEXT_ABOVE_PX, b: y + TEXT_BELOW_PX };
    };
    const byPick = res.slice().sort((a, b) => Number(b.picked) - Number(a.picked));
    for (const r of byPick) {
      const b = r.badge;
      if (!b || !b.visible) { if (b) { b.box = null; } continue; }
      const cands = [];
      for (let k = r.polyline.length - 1; k >= 0 && cands.length < 120; k--) {
        const q = r.polyline[k];
        if (!q.visible) continue;
        cands.push({ x: q.x, y: q.y - BADGE_UP_PX }, { x: q.x, y: q.y + BADGE_UP_PX });
      }
      const hit = placeBox({
        cands, view, keepOut: keep, placed, margin: 2,
        boxAt: (c) => ({ l: c.x - BADGE_R_PX - 1, r: c.x + BADGE_R_PX + 1, t: c.y - BADGE_R_PX - 1, b: c.y + BADGE_R_PX + 1 }),
      });
      if (hit) { b.cx = hit.cand.x; b.cy = hit.cand.y; b.box = hit.box; placed.push(hit.box); } else { r.badge = null; }
    }
    const pickedRoute = res.find((r) => r.picked) || null;
    for (const r of res) for (const s of r.stops) s.labelAt = null;
    for (const r of res) for (const l of r.legs) l.labelAt = null;
    if (!pickedRoute) return;
    for (const s of pickedRoute.stops) {
      if (!s.visible) continue;
      const w = textWidth(s.label, font);
      const cands = [
        { x: s.x + 8, y: s.y + 4, align: 'left' }, { x: s.x - 8, y: s.y + 4, align: 'right' }, { x: s.x, y: s.y - 10, align: 'center' }, { x: s.x, y: s.y + 18, align: 'center' },
        // crowded (three routes end at one height): further out, to either side and above or below
        { x: s.x + 8, y: s.y - 16, align: 'left' }, { x: s.x + 8, y: s.y + 24, align: 'left' }, { x: s.x - 8, y: s.y - 16, align: 'right' }, { x: s.x - 8, y: s.y + 24, align: 'right' },
        { x: s.x, y: s.y - 32, align: 'center' }, { x: s.x, y: s.y + 40, align: 'center' },
      ];
      const hit = placeBox({ cands, view, keepOut: keep, placed, margin: 2, boxAt: (c) => textBox(c.x, c.y, w, c.align) });
      if (hit) { s.labelAt = { x: hit.cand.x, y: hit.cand.y, align: hit.cand.align, box: hit.box }; placed.push(hit.box); }
    }
    for (const leg of pickedRoute.legs) {
      const w = textWidth(leg.label, font);
      const n = leg.pts.length, mid = Math.floor(n / 2);
      const cands = [];
      for (let d = 0; d < n; d++) {
        for (const k of d === 0 ? [mid] : [mid - d, mid + d]) {
          const q = leg.pts[k];
          if (!q || !q.visible) continue;
          cands.push({ x: q.x, y: q.y - 8, align: 'center' }, { x: q.x, y: q.y + 18, align: 'center' });
        }
      }
      const hit = placeBox({ cands, view, keepOut: keep, placed, margin: 2, boxAt: (c) => textBox(c.x, c.y, w, c.align) });
      if (hit) { leg.labelAt = { x: hit.cand.x, y: hit.cand.y, align: hit.cand.align, box: hit.box }; placed.push(hit.box); }
    }
  }

  // ---- painting ----

  _hide() {
    this._shown = false;
    if (this._root) { this._root.style.display = 'none'; this._root.setAttribute('aria-hidden', 'true'); }
    this._clearCanvas();
    this._paintKey = null;
  }

  _clearCanvas() {
    if (this._canvas) {
      this._canvas.style.opacity = '0';
      if (this._g) this._g.clearRect(0, 0, this._canvas.width, this._canvas.height);
    }
  }

  _buildCanvas() {
    if (this._canvas || !this._doc || !this._doc.body || typeof this._doc.createElement !== 'function') return;
    const c = this._doc.createElement('canvas');
    c.id = CANVAS_ID;
    c.style.cssText = ['position:absolute', 'left:0', 'top:0', 'width:100%', 'height:100%', 'pointer-events:none', 'z-index:33', 'opacity:0', 'transition:opacity 0.3s'].join(';');
    this._doc.body.appendChild(c);
    this._canvas = c;
    this._g = c.getContext ? c.getContext('2d') : null;
  }

  _paintCanvas(f) {
    if (f.mode !== 'routes') { this._clearCanvas(); return; }
    this._buildCanvas();
    const canvas = this._canvas, g = this._g;
    if (!canvas || !g) return;
    const w = (typeof window !== 'undefined') ? window.innerWidth : canvas.width;
    const h = (typeof window !== 'undefined') ? window.innerHeight : canvas.height;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    canvas.style.opacity = '1';
    g.clearRect(0, 0, w, h);
    g.font = mono(10);
    g.lineJoin = 'round';
    // Lines, dots and labels pass behind the HUD panels (Sky 55 F2); the labels are placed clear of them anyway.
    g.save();
    clipOutRects(g, w, h, f.clip);
    const text = (s, x, y, color, align = 'center') => {
      g.textAlign = align;
      g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,0.75)'; g.strokeText(s, x, y);
      g.fillStyle = color; g.fillText(s, x, y);
    };
    // the others first, the picked route on top
    const order = f.routes.slice().sort((a, b) => Number(a.picked) - Number(b.picked));
    for (const r of order) {
      g.strokeStyle = r.color;
      g.lineWidth = r.widthPx;
      g.globalAlpha = r.picked ? 1 : 0.8;
      for (const leg of r.legs) {
        g.beginPath();
        for (let k = 0; k + 1 < leg.pts.length; k++) {
          const a = leg.pts[k], b = leg.pts[k + 1];
          if (!a.visible || !b.visible) continue;
          g.moveTo(a.x, a.y); g.lineTo(b.x, b.y);
        }
        g.stroke();
      }
      g.globalAlpha = 1;
      for (const s of r.stops) {
        if (!s.visible) continue;
        g.fillStyle = r.color;
        g.beginPath(); g.arc(s.x, s.y, r.picked ? 4 : 3, 0, Math.PI * 2); g.fill();
        if (r.picked && s.labelAt) text(s.label, s.labelAt.x, s.labelAt.y, VisualLaw.COLORS.INFO, s.labelAt.align);
      }
      if (r.picked) for (const leg of r.legs) if (leg.labelAt) text(leg.label, leg.labelAt.x, leg.labelAt.y, VisualLaw.COLORS.INFO, leg.labelAt.align);
      if (r.badge && r.badge.visible && r.badge.box) {
        const b = r.badge;
        g.fillStyle = 'rgba(0,0,0,0.7)';
        g.beginPath(); g.arc(b.cx, b.cy, BADGE_R_PX, 0, Math.PI * 2); g.fill();
        g.strokeStyle = r.color; g.lineWidth = 1.5; g.stroke();
        g.fillStyle = r.picked ? VisualLaw.COLORS.INFO : OTHER_COLOR;
        g.textAlign = 'center';
        g.fillText(b.text, b.cx, b.cy + 3);
      }
    }
    g.restore();
  }

  _buildPanel() {
    if (this._root || !this._doc || !this._doc.body || typeof this._doc.createElement !== 'function') return;
    const root = this._doc.createElement('div');
    root.id = PANEL_ID;
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', 'Routes');
    Object.assign(root.style, {
      position: 'absolute', left: '50%', bottom: `${PANEL_BOTTOM_PX}px`, transform: 'translateX(-50%)', boxSizing: 'border-box',
      width: `min(${PANEL_WIDTH_PX}px, calc(100vw - 24px))`, padding: '8px 10px', border: `1px solid ${VisualLaw.COLORS.INFO}`,
      borderRadius: '4px', background: 'rgba(0,16,32,0.93)', color: VisualLaw.COLORS.INFO,
      fontFamily: 'var(--font-mono)', fontSize: '0.8rem', letterSpacing: '0.04em', zIndex: '34',
      pointerEvents: 'auto', display: 'none', touchAction: 'none',   // a pinch on the panel must not zoom the page (as WhereNextList)
    });
    const stop = (e) => { if (e && typeof e.stopPropagation === 'function') e.stopPropagation(); };
    for (const t of STOPPED_EVENTS) root.addEventListener(t, stop);
    this._doc.body.appendChild(root);
    this._root = root;
  }

  _paintPanel(f) {
    this._buildPanel();
    const root = this._root, doc = this._doc;
    if (!root) return;
    root.style.display = 'block';
    root.setAttribute('aria-hidden', 'false');
    const glass = !!this._glass();
    // rebuild only when an input changed: the plan or the pick (`_rev`), the trip line, the touch size, the sort words, the station's
    // name, whether input is blocked (the button's state). Every one of them is a cheap read; the model is built after the key matches.
    let blocked = false;
    try { blocked = !!this._blocked(); } catch (_e) { blocked = true; }
    const key = [f.mode, f.line, this._rev, glass, blocked, this._sortText(), this._safeStation()].join('\u0001');
    if (key === this._paintKey) return;
    this._paintKey = key;
    const model = f.mode === 'trip' ? { mode: 'trip', header: f.line, rows: [], button: null } : this.panelModel();
    for (const el of this._rowEls) root.removeChild(el);
    this._rowEls = [];
    const add = (el) => { root.appendChild(el); this._rowEls.push(el); return el; };
    const head = doc.createElement('div');
    head.textContent = model.header;
    head.setAttribute('data-part', 'header');
    Object.assign(head.style, { opacity: model.mode === 'routes' ? '0.85' : '1', marginBottom: model.rows.length ? '4px' : '0' });
    add(head);
    if (model.columns && model.rows.length) {
      // the column labels, over the values (the gas column is gas USED: the where-next list's "kg left" is another number)
      const cols = doc.createElement('div');
      cols.setAttribute('data-part', 'columns');
      Object.assign(cols.style, { display: 'flex', alignItems: 'center', boxSizing: 'border-box', padding: '0 7px', opacity: '0.7', fontSize: '0.72rem', whiteSpace: 'nowrap' });
      const spacer = doc.createElement('span');
      Object.assign(spacer.style, { flex: '1 1 auto', minWidth: '0' });
      cols.appendChild(spacer);
      for (const part of ['gas', 'days', 'pay']) {
        const c = doc.createElement('span');
        c.setAttribute('data-column', part);
        c.textContent = model.columns[part];
        Object.assign(c.style, { flex: '0 0 auto', minWidth: `${COLUMN_MIN_PX[part]}px`, marginLeft: '8px', textAlign: 'right', boxSizing: 'border-box' });
        cols.appendChild(c);
      }
      add(cols);
    }
    const rowPx = glass ? ROW_PX_GLASS : ROW_PX_DESKTOP;
    for (const r of model.rows) {
      const row = doc.createElement('div');
      row.setAttribute('role', 'button');
      row.setAttribute('data-route', String(r.i));
      row.setAttribute('aria-pressed', r.picked ? 'true' : 'false');
      Object.assign(row.style, {
        display: 'flex', alignItems: 'center', boxSizing: 'border-box', minHeight: `${rowPx}px`, padding: '2px 6px', marginTop: '2px', borderRadius: '3px', cursor: 'pointer',
        border: `1px solid ${r.picked ? VisualLaw.COLORS.SELECTION : 'transparent'}`, background: r.picked ? 'rgba(68,136,255,0.18)' : 'transparent',
        color: VisualLaw.COLORS.INFO, overflow: 'hidden', whiteSpace: 'normal',   // the picked row reads by its SELECTION border and fill (a SELECTION reader never reads LABEL: test-ColourLaw-ladder); a long name wraps, never an ellipsis (Sky 55 F4)
      });
      const name = doc.createElement('span');
      name.textContent = r.name;
      Object.assign(name.style, { flex: '1 1 auto', minWidth: '0', whiteSpace: 'normal', overflowWrap: 'anywhere' });
      row.appendChild(name);
      for (const [part, text, best] of [['gas', r.gas, r.bestGas], ['days', r.days, r.bestDays], ['pay', r.pay, r.bestPay]]) {
        const cell = doc.createElement('span');
        cell.setAttribute('data-cell', part);
        if (best) cell.setAttribute('data-best', 'true');
        cell.textContent = best ? `${BEST_MARK} ${text}` : text;
        Object.assign(cell.style, { flex: '0 0 auto', minWidth: `${COLUMN_MIN_PX[part]}px`, marginLeft: '8px', boxSizing: 'border-box', fontWeight: best ? '700' : '400', textAlign: 'right', whiteSpace: 'nowrap' });
        row.appendChild(cell);
      }
      row.addEventListener('click', (e) => { if (e && typeof e.stopPropagation === 'function') e.stopPropagation(); this.selectRoute(r.i); });
      add(row);
    }
    const b = model.button;
    if (b) {
      const btnPx = glass ? BUTTON_PX_GLASS : BUTTON_PX_DESKTOP;
      const btn = doc.createElement('div');
      btn.setAttribute('role', 'button');
      btn.setAttribute('data-part', 'fly');
      btn.setAttribute('aria-disabled', b.disabled ? 'true' : 'false');
      btn.textContent = b.text;
      Object.assign(btn.style, {
        display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box', minHeight: `${btnPx}px`, marginTop: '8px', padding: '4px 10px', borderRadius: '3px',
        border: `2px solid ${VisualLaw.COLORS.SELECTION}`, background: b.disabled ? 'transparent' : 'rgba(68,136,255,0.35)', color: b.disabled ? VisualLaw.COLORS.INFO : VisualLaw.COLORS.INFO,
        opacity: b.disabled ? '0.5' : '1', cursor: b.disabled ? 'default' : 'pointer', fontWeight: '700', overflow: 'hidden', whiteSpace: 'normal', textAlign: 'center',
      });
      btn.addEventListener('click', (e) => { if (e && typeof e.stopPropagation === 'function') e.stopPropagation(); this.fly(); });
      add(btn);
      this._btnEl = btn;
      if (b.reason) {
        const why = doc.createElement('div');
        why.textContent = b.reason;
        why.setAttribute('data-part', 'reason');
        Object.assign(why.style, { marginTop: '4px', color: VisualLaw.COLORS.CAUTION, fontSize: '0.75rem' });
        add(why);
      }
    }
  }

  dispose() {
    this._disposed = true;
    this._shown = false;
    if (this._root && this._root.parentNode) this._root.parentNode.removeChild(this._root);
    if (this._canvas && this._canvas.remove) this._canvas.remove();
    this._root = null; this._canvas = null; this._g = null;
  }
}

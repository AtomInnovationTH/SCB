/**
 * CityLabels.js — Earth city labels (UX-11 #5): each curated city (data/cities.json)
 * is a screen-space HTML dot + name pill. Each frame the city's 3D surface point is
 * projected to screen, so labels keep a constant on-screen size. Far-hemisphere
 * labels are culled; labels fade with camera distance.
 *
 * One instance manages several LAYERS (command-view Earth with the gameplay camera;
 * Strategic Map wireframe Earth with the map camera) so toggle/persistence state is shared.
 *
 * Toggle: 5 key (Events.CITY_LABELS_TOGGLE). ON by default; an explicit hide persists
 * in localStorage.
 *
 * A layer shows iff `_visible && !_suppressed && !_densityHidden` (5-key preference ·
 * F1/F5 suppression · `citypills` density rung). The 5 key ON path clears the density
 * gate (own-key re-reveal; CommsPanel.js `_setupListeners` COMMS_FOCUS, NavSphere.js `toggleMinimized`).
 *
 * Calm labels: (1) within a tier a label shown last frame outranks a hidden one, and a
 * shown label that loses its slot is held 0.5 s before it hides (a per-frame distance
 * sort made same-tier neighbours swap and blink); (2) the layer root is the FIRST child
 * of its container, so HUD panes paint over the pills; (3) attach({ occluders }) hides
 * a dot behind the ship's screen circle; (4) a tier-1 label that loses every pill slot
 * but has a free dot square keeps its dot; (5) at floor-4 mid zoom (discFlipFrom) a pill that would cross Earth's screen-disc
 * edge takes the inward slot or fades (pickSlotOnDisc).
 *
 * Pure helpers (`parseCityList`, `isCityVisible`, `distanceFade`, `compareLabelPriority`,
 * `holdAfterLoss`, `occluderCircle`) are Node-testable; THREE/DOM lives behind init guards.
 *
 * @module scene/CityLabels
 */

import * as THREE from 'three';
import { eventBus } from '../core/EventBus.js';
import { Events } from '../core/Events.js';
import { latLonToPosition } from './Ephemeris.js';
import { StorageKeys } from '../core/StorageKeys.js';
import { fetchData } from '../core/dataUrl.js';
import { MONO_ADVANCE_EM } from '../core/Typeface.js';
import { smoothstep01 } from '../core/MathUtil.js';

/** Hard cap on rendered labels (performance + clutter). */
export const MAX_CITIES = 420;

/**
 * Recognised label categories; unknown/missing kinds fall back to 'city'.
 * 'site' = a human-made facility (Skyroot HQ) — a filled disc, not terrain.
 */
export const CITY_KINDS = ['city', 'launch', 'strait', 'landmark', 'site'];

/** Number of LOD tiers. tier 1 = always shown; higher tiers reveal as the camera zooms in. */
export const TIER_MAX = 3;

/** Marker-dot diameter in CSS px. */
const DOT_PX = 8;

// Screen-space declutter geometry (estimated label box, for collision).
/** Per-character advance for the 12px B612 Mono label text: face advance (Typeface.MONO_ADVANCE_EM 0.65) + 0.5 px
 * letter-spacing. */
const CHAR_PX = 12 * MONO_ADVANCE_EM + 0.5;
/** Per-character advance for the 11px tier-2/3 B612 Mono label text. */
const CHAR_PX_SMALL = 11 * MONO_ADVANCE_EM + 0.5;
/** Fixed label-box width overhead: dot + gap + pill padding (CSS px). */
const LABEL_FIXED_PX = 24;
/**
 * The globe's quieter place names (Sky 52, owner 2026-12-02, DECISIONS §127 row 4: "place names drawn smaller and dimmer than satellite
 * names"): while the `quiet` option says so (floor 4), a name's text is QUIET_FONT_PX (tier 1) / QUIET_FONT_PX_SMALL (tiers 2-3) instead of
 * 12 / 11 px (the satellite names are 12 px, RealSkyLayer), and the whole label (dot and pill) is drawn at QUIET_OPACITY of its strength.
 */
export const QUIET_FONT_PX = 10;
export const QUIET_FONT_PX_SMALL = 9;
export const QUIET_OPACITY = 0.6;
/** Estimated label-box height in CSS px (one text line + pill padding). */
const LABEL_H_PX = 18;

/**
 * Text-pill placement slots around the anchored dot, evaluated in order. Only the
 * pill moves, never the dot. E = right of the dot (default), W = left, NE/SE =
 * stacked above/below.
 */
export const LABEL_SLOTS = ['E', 'W', 'NE', 'SE'];
/** Vertical offset for the NE/SE slots. Must exceed LABEL_H_PX, else a blocker on E also blocks NE and SE. */
const SLOT_DY = 20;

/**
 * Limb-fade band on the facing dot: hidden at/below LO, fully opaque at/above HI.
 * The pinned path reuses LO as its geometric cutoff — a pinned label skips the
 * dimming but must not render where no other label would appear. Deliberately
 * narrow so a label at the horizon is readable (24 % alpha on the silhouette).
 */
export const LIMB_FADE_LO = 0.03;
export const LIMB_FADE_HI = 0.09;

const STORAGE_KEY = StorageKeys.CITY_LABELS;

/**
 * Per-kind dot/text styling: filled amber disc for cities, hollow amber ring for
 * natural landmarks (settlement vs terrain without a new hue), cyan-white launch
 * pads, pale blue-grey straits.
 */
const KIND_STYLE = {
  city: {
    dot: '#fff3cc',
    dotGlow: '0 0 6px 2px rgba(255,210,90,0.9),0 0 2px 1px rgba(255,235,160,1)',
    text: '#ffedb0',
  },
  landmark: {
    dot: '#fff3cc',
    // Hollow ring reads optically smaller, so it gets a tighter glow.
    dotGlow: '0 0 5px 1px rgba(255,210,90,0.75)',
    text: '#ffedb0',
    ring: true,
  },
  // Human-made facility: the city's filled disc (a ring says "terrain").
  site: {
    dot: '#fff3cc',
    dotGlow: '0 0 6px 2px rgba(255,210,90,0.9),0 0 2px 1px rgba(255,235,160,1)',
    text: '#ffedb0',
  },
  launch: {
    dot: '#e6faff',
    dotGlow: '0 0 7px 2px rgba(80,210,255,0.95),0 0 2px 1px rgba(200,245,255,1)',
    text: '#cfefff',
  },
  strait: {
    dot: '#dbe9ef',
    dotGlow: '0 0 5px 2px rgba(130,190,215,0.75)',
    text: '#dceaf0',
  },
};

/** Resolved dot style for a kind; `ring === true` marks a hollow ring. Unknown kinds fall back to 'city'. */
export function dotStyleFor(kind) {
  return KIND_STYLE[kind] || KIND_STYLE.city;
}

// Module scratch vectors (update() runs every frame; no per-frame allocation).
const _center = new THREE.Vector3();
const _world = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _proj = new THREE.Vector3();
const _occV = new THREE.Vector3();
const _discV = new THREE.Vector3();

/**
 * Declutter priority comparator (pure): lower tier wins, then a label SHOWN last
 * frame beats a hidden one (a label in its slot-loss grace does not count), then
 * the label nearer the camera. The middle key stops the blink of two same-tier
 * labels at near-equal distance swapping order on a float hair every frame.
 * @param {{tier:number, shown:boolean, _lostAt?:number, _dist:number}} a
 * @param {{tier:number, shown:boolean, _lostAt?:number, _dist:number}} b
 */
export function compareLabelPriority(a, b) {
  return (a.tier - b.tier) || (_incumbent(b) - _incumbent(a)) || (a._dist - b._dist);
}
/**
 * An incumbent is shown AND holding its place. A label in slot-loss grace
 * (`_lostAt >= 0`) is drawn but NOT an incumbent: otherwise two shown labels whose
 * distance order swaps each frame reset each other's grace and neither is ever hidden.
 */
function _incumbent(it) { return it.shown && !(it._lostAt >= 0) ? 1 : 0; }
const _byPriority = compareLabelPriority;

/** How long a shown label may sit without a slot before it is hidden (ms). */
export const SLOT_LOSS_GRACE_MS = 500;

/**
 * Hysteresis for a label shown last frame that found no free slot this frame
 * (pure): stays drawn until it has been without a slot for SLOT_LOSS_GRACE_MS, then fades out (CITY_FADE_OUT_MS).
 * Limb, off-screen, behind-camera and occluder hides fade at once (no grace).
 * @param {boolean} shown — was displayed last frame
 * @param {number} lostAt — ms timestamp the loss began, or -1 if not losing yet
 * @returns {boolean} true = keep it drawn this frame
 */
export function holdAfterLoss(shown, lostAt, nowMs, graceMs = SLOT_LOSS_GRACE_MS) {
  if (!shown) return false;
  if (lostAt < 0) return true;           // first frame of the loss
  return (nowMs - lostAt) < graceMs;
}

/**
 * A city name never vanishes in one frame, whatever takes it away (zoom, a drag past the edge or the limb, the Earth-edge rule, a lost slot, the
 * ship in front, a lit name, the calm): the opacity it is DRAWN at follows its target (all those factors multiplied) no faster than this: down over
 * CITY_FADE_OUT_MS, up over CITY_FADE_IN_MS (owner 2026-11-24, DECISIONS §103 row 8: "cities/landmarks disappear suddenly, change to fade"; the
 * 0.6 s / 0.3 s are the coordinator's estimates). A frame that is itself long (over 250 ms) counts as 250 ms.
 */
export const CITY_FADE_OUT_MS = 600;
export const CITY_FADE_IN_MS = 300;

/**
 * One step of the drawn opacity toward its target (pure): at most dt / CITY_FADE_IN_MS up, dt / CITY_FADE_OUT_MS down.
 * @param {number} level 0..1 now @param {number} target 0..1 @param {number} dtMs wall time since the last step (ms)
 * @returns {number} 0..1
 */
export function slewLevel(level, target, dtMs) {
  const dt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
  const lv = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
  const tg = Number.isFinite(target) ? Math.max(0, Math.min(1, target)) : 0;
  return tg > lv ? Math.min(tg, lv + dt / CITY_FADE_IN_MS) : Math.max(tg, lv - dt / CITY_FADE_OUT_MS);
}

/** The fade of a label that is wanted (placed) or not: slewLevel toward 1 or 0. */
export function fadeLevelStep(level, dtMs, placed) { return slewLevel(level, placed ? 1 : 0, dtMs); }

/** Margin (CSS px) around an occluder's screen circle before a dot counts as covered. */
export const OCCLUDER_MARGIN_PX = 4;

/**
 * Screen circle of a world sphere (pure). `ndcX/ndcY` = projected centre,
 * `viewDepth` = distance along the camera axis, `focalPx` = projectionMatrix[5] * H / 2.
 * Writes {x, y, r} in CSS px (origin top-left) into `out`.
 */
export function occluderCircle(out, ndcX, ndcY, viewDepth, radius, focalPx, W, H) {
  out.x = (ndcX * 0.5 + 0.5) * W;
  out.y = (ndcY * -0.5 + 0.5) * H;
  out.r = radius * focalPx / viewDepth;
  return out;
}

/** Is a dot at (sx, sy) inside any of the first `n` screen circles (+margin)? */
export function dotInOccluder(sx, sy, circles, n, marginPx = OCCLUDER_MARGIN_PX) {
  for (let i = 0; i < n; i++) {
    const c = circles[i];
    const dx = sx - c.x, dy = sy - c.y, rr = c.r + marginPx;
    if (dx * dx + dy * dy <= rr * rr) return true;
  }
  return false;
}

const EMPTY = [];

/**
 * The player ship's occluder radius (metres): the farthest any non-FX vertex sits
 * from the ship origin over every reachable radiator pose. MEASURED by
 * tmp/probes/occluder-radius-probe.mjs on `js/test/_flowerFold.js` (orbit hull):
 * 0° folded 2.34 m · 90° 3.16 m · 120° 3.48 m · 146°/160° 3.61 m (tip pads) ·
 * 180° 3.54 m. Poses past 90° are reachable, so the circle covers the 3.61 m peak,
 * rounded up to 3.7 m.
 */
export const SHIP_OCCLUDER_RADIUS_M = 3.7;

/**
 * Validate + clamp a parsed cities.json payload ({ cities: [...] } or bare array).
 * @returns {Array<{name:string, lat:number, lon:number, tier:number, kind:string}>}
 */
export function parseCityList(json, maxCount = MAX_CITIES) {
  const raw = Array.isArray(json) ? json : (json && Array.isArray(json.cities) ? json.cities : []);
  const out = [];
  for (const c of raw) {
    if (!c || typeof c.name !== 'string' || !c.name.trim()) continue;
    const lat = Number(c.lat), lon = Number(c.lon);
    if (!isFinite(lat) || !isFinite(lon)) continue;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) continue;
    // Tier clamped to [1, TIER_MAX]; default 2 when missing/invalid.
    const tRaw = Math.round(Number(c.tier));
    const tier = isFinite(tRaw) ? Math.min(Math.max(tRaw, 1), TIER_MAX) : 2;
    const kind = CITY_KINDS.includes(c.kind) ? c.kind : 'city';
    const entry = { name: c.name.trim(), lat, lon, tier, kind };
    // `pin: true`: ignores the zoom-LOD gate and is placed BEFORE every other label
    // (launch pads too), so it never loses a collision. Use sparingly: each pinned
    // label takes a slot from the curated set at far zoom.
    if (c.pin === true) entry.pin = true;
    // Optional pill displacement [dx, dy] in CSS px; the dot stays on the TRUE lat/lon.
    // Separates genuinely-close labels (a city and an airport ~18 km away is ~9 px at the limb).
    if (Array.isArray(c.pillOffsetPx) && c.pillOffsetPx.length === 2) {
      const dx = Number(c.pillOffsetPx[0]), dy = Number(c.pillOffsetPx[1]);
      if (isFinite(dx) && isFinite(dy)) entry.pillOffsetPx = [dx, dy];
    }
    out.push(entry);
    if (out.length >= maxCount) break;
  }
  return out;
}

/**
 * Highest LOD tier to show at a camera distance: TIER_MAX at/under `near`, tier 1
 * only at/beyond `far`.
 * @param {number} camDist — camera-to-Earth-center distance (scene units)
 * @returns {number} max tier ∈ [1, TIER_MAX]
 */
export function lodMaxTier(camDist, near, far) {
  return 1 + Math.round(distanceFade(camDist, near, far) * (TIER_MAX - 1));
}

/**
 * Cosine of the angle between a city's surface normal and the direction to the
 * camera: ~1 at the sub-camera point, 0 at the geometric limb, <0 on the far hemisphere.
 */
export function cityFacingDot(cityWorldPos, earthCenter, camPos) {
  const nx = cityWorldPos.x - earthCenter.x;
  const ny = cityWorldPos.y - earthCenter.y;
  const nz = cityWorldPos.z - earthCenter.z;
  const nLen = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  const cx = camPos.x - cityWorldPos.x;
  const cy = camPos.y - cityWorldPos.y;
  const cz = camPos.z - cityWorldPos.z;
  const cLen = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
  return (nx * cx + ny * cy + nz * cz) / (nLen * cLen);
}

/**
 * Far-hemisphere cull: visible when the surface normal points toward the camera.
 * @param {number} [threshold=0.05] — small positive bias hides limb labels
 */
export function isCityVisible(cityWorldPos, earthCenter, camPos, threshold = 0.05) {
  return cityFacingDot(cityWorldPos, earthCenter, camPos) > threshold;
}

/**
 * Soft limb fade: smoothstep on the facing dot from 0 (at/over the limb) to 1.
 * @param {number} [lo=LIMB_FADE_LO] @param {number} [hi=LIMB_FADE_HI] — fade band on the dot
 * @returns {number} fade ∈ [0, 1] (0 = hidden beyond the limb)
 */
export function limbFade(cityWorldPos, earthCenter, camPos, lo = LIMB_FADE_LO, hi = LIMB_FADE_HI) {
  const d = cityFacingDot(cityWorldPos, earthCenter, camPos);
  if (d <= lo) return 0;
  if (d >= hi) return 1;
  const t = (d - lo) / (hi - lo);
  return smoothstep01(t);   // smoothstep
}

/** Distance fade: 1.0 inside `near`, linear to 0.0 at `far` (scene units). */
export function distanceFade(dist, near, far) {
  if (!(far > near)) return 1;
  if (dist <= near) return 1;
  if (dist >= far) return 0;
  return 1 - (dist - near) / (far - near);
}

/**
 * Whole-label fade for a far camera (owner 2026-11-19, floor 4 zooms out to 500 u): 1 up to `near`, smoothstep to 0 at `far`.
 * Either bound missing or `far <= near` → 1 (no fade: the layer's default). At 500 u Earth is a 14.5° disc and 22-39 in-view
 * labels would crowd into it, so the names go out between 400 and 500 u instead of smearing.
 * @param {number} dist camera-to-Earth-centre distance (scene units)
 * @param {number|null|undefined} near @param {number|null|undefined} far
 * @returns {number} 0..1
 */
export function farLabelFade(dist, near, far) {
  if (!(Number.isFinite(near) && Number.isFinite(far) && far > near)) return 1;
  if (dist <= near) return 1;
  if (dist >= far) return 0;
  const t = (dist - near) / (far - near);
  return 1 - t * t * (3 - 2 * t);
}

/** City names on the globe (floor 4) go quiet this long after she arrives or her last grab-drag of Earth (owner 2026-11-24, §102 row 5). */
export const CITY_CALM_IDLE_MS = 10000;
/** The fade out once that time is up, and the fade back in when she drags Earth again. */
export const CITY_CALM_OUT_MS = 1000;
export const CITY_CALM_IN_MS = 300;

/**
 * One step of the globe's calm fade for city names: 1 = fully shown, 0 = gone. Idle for CITY_CALM_IDLE_MS or more → falls to 0
 * over CITY_CALM_OUT_MS; any less idle time (a drag) → rises to 1 over CITY_CALM_IN_MS.
 * @param {number} level current level, 0..1
 * @param {number} dtMs wall time since the last step (ms, >= 0)
 * @param {number} idleMs wall time since arrival or the last grab-drag (ms)
 * @returns {number} new level, 0..1
 */
export function calmFadeStep(level, dtMs, idleMs) {
  const dt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
  const lv = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 1;
  return idleMs >= CITY_CALM_IDLE_MS
    ? Math.max(0, lv - dt / CITY_CALM_OUT_MS)
    : Math.min(1, lv + dt / CITY_CALM_IN_MS);
}

/**
 * The calm fade for the `calmFade` option: floor 4 only (every other floor reads 1), except floor 3, which reads 0 (no place names on the route map). The clock starts when she arrives on the
 * globe (the floor changed, or the layer was not asked for over half a second, e.g. while the Highlight hid the names) and
 * restarts at her last grab-drag of Earth (getGrabMs). Wheel zoom and time speed never touch it.
 * @param {() => (number|null)} getFloor current floor id, or null off the ladder
 * @param {() => number} getGrabMs wall time (ms) of her last grab-drag, -Infinity if none; the held drag counts as now
 * @returns {(nowMs:number) => number} 0..1
 */
export function makeCityCalm(getFloor, getGrabMs) {
  let level = 1, prevMs = null, floor = null, arriveMs = 0;
  return (nowMs) => {
    const f = getFloor();
    const gap = prevMs === null ? Infinity : nowMs - prevMs;
    const dt = prevMs === null ? 0 : gap;
    prevMs = nowMs;
    if (f !== floor || gap > 500) { floor = f; arriveMs = nowMs; level = 1; }
    // Sky 57 A5 (owner's pick 2026-12-05, "floor 3 shows only what helps pick the next trip"): no place names on the route map (13 words at
    // 2,000 km, none of them a route choice). The layer fades the drawn names out (CITY_FADE_OUT_MS); the plan's guard at RealSkyLayer is not
    // where they come from (that layer runs on floors 4-5 only).
    if (f === 3) { level = 0; return 0; }
    if (f !== 4) { level = 1; return 1; }
    const grab = getGrabMs();
    const idleMs = nowMs - Math.max(arriveMs, Number.isFinite(grab) ? grab : -Infinity);
    level = calmFadeStep(level, dt, idleMs);
    return level;
  };
}

/**
 * The text size of a name: 12 px for tier 1, 11 px for tiers 2-3; on the globe (quiet) QUIET_FONT_PX / QUIET_FONT_PX_SMALL. Pure.
 * @param {number} tier @param {boolean} quiet @returns {number} CSS px
 */
export function labelFontPx(tier, quiet) {
  if (quiet) return tier === 1 ? QUIET_FONT_PX : QUIET_FONT_PX_SMALL;
  return tier === 1 ? 12 : 11;
}

/** Put one name in or out of the globe's quiet look: its text size and its estimated pill width (the collision box) follow. */
function setQuiet(item, quiet) {
  const px = labelFontPx(item.tier, quiet);
  if (item.textEl && item.textEl.style) item.textEl.style.fontSize = `${px}px`;
  item.w = LABEL_FIXED_PX + item.name.length * (px * MONO_ADVANCE_EM + 0.5);
}

/**
 * The text-pill collision box for a label whose dot is at screen (sx, sy), in a
 * slot. CSS px, origin top-left. Pass `out` to reuse an object (hot loop).
 * @param {number} textW — estimated pill width
 * @param {string} slot — one of LABEL_SLOTS
 * @returns {{x:number, y:number, w:number, h:number}}
 */
export function slotBox(sx, sy, textW, slot, out, offX = 0, offY = 0) {
  const gap = DOT_PX / 2 + 6;
  let x, y = sy - LABEL_H_PX / 2;
  switch (slot) {
    case 'W':  x = sx - gap - textW; break;
    case 'NE': x = sx + gap; y = sy - LABEL_H_PX / 2 - SLOT_DY; break;
    case 'SE': x = sx + gap; y = sy - LABEL_H_PX / 2 + SLOT_DY; break;
    case 'E':
    default:   x = sx + gap; break;
  }
  const b = out || {};
  b.x = x + offX; b.y = y + offY; b.w = textW; b.h = LABEL_H_PX;
  return b;
}

/**
 * Furthest a label's dot or pill can reach from its anchor, in any slot and with
 * any pill offset — the margin an off-viewport reject must allow.
 * @returns {{x:number, y:number}} half-extents in CSS px
 */
export function labelReach(textW, offX = 0, offY = 0) {
  const gap = DOT_PX / 2 + 6;
  return {
    x: gap + textW + Math.abs(offX) + DOT_PX,
    y: LABEL_H_PX / 2 + SLOT_DY + Math.abs(offY) + DOT_PX,
  };
}

/**
 * Can a label anchored at (sx, sy) put ANY pixel (dot or pill, any slot) inside a
 * W×H viewport? Perspective projection sends points just outside the frustum to
 * enormous coordinates (x ≈ 729518 measured); without this reject they would
 * consume maxVisible slots and DOM writes while invisible.
 * @param {number} W @param {number} H — viewport size in CSS px
 * @returns {boolean}
 */
export function isLabelInViewport(sx, sy, textW, W, H, offX = 0, offY = 0) {
  if (!isFinite(sx) || !isFinite(sy)) return false;
  const r = labelReach(textW, offX, offY);
  return sx > -r.x && sx < W + r.x && sy > -r.y && sy < H + r.y;
}

/**
 * The CSS `transform` moving a label's pill into its slot. The rendered
 * counterpart of `slotBox`; the two MUST agree, else the pill renders where
 * collision did not reserve.
 * @returns {string} CSS transform value
 */
export function slotTransform(slot, textW, offX = 0, offY = 0) {
  const gap = DOT_PX / 2 + 6;
  switch (slot) {
    case 'W':  return `translate(${-(textW + gap) + offX}px, ${offY}px)`;
    case 'NE': return `translate(${gap + offX}px, ${-SLOT_DY + offY}px)`;
    case 'SE': return `translate(${gap + offX}px, ${SLOT_DY + offY}px)`;
    case 'E':
    default:   return `translate(${gap + offX}px, ${offY}px)`;
  }
}

/**
 * Is the whole box inside the W x H viewport? owner 2026-10-21: a label is drawn
 * whole or not at all ("Niagara Falls" read "agara Falls" at the left edge).
 */
export function boxInViewport(b, W, H) {
  return b.x >= 0 && b.y >= 0 && b.x + b.w <= W && b.y + b.h <= H;
}

/** Does ANY slot put the whole pill inside the viewport, with the dot too? If none, the label is not drawn at all. */
export function labelFitsViewport(sx, sy, textW, W, H, offX = 0, offY = 0) {
  _fitDot.x = sx - DOT_PX / 2; _fitDot.y = sy - DOT_PX / 2;
  if (!boxInViewport(_fitDot, W, H)) return false;
  for (const slot of LABEL_SLOTS) {
    slotBox(sx, sy, textW, slot, _fitBox, offX, offY);
    if (boxInViewport(_fitBox, W, H)) return true;
  }
  return false;
}

/**
 * Lit objects' name boxes and rings on the globe (Sky 30 F, owner 2026-11-24 14:45Z: city names show with any Highlight list on, and give way where they
 * would touch a lit object's name or ring). The boxes come from `RealSkyLayer.litBoxes()` as `{ n, a }`: `a` is a Float32Array, four numbers
 * (x, y, w, h; CSS px, top-left origin) per box, `n` boxes in use.
 * Does the box (x, y, w, h) come within `pad` px of any of them? Pure, allocation-free.
 * @param {number} x @param {number} y @param {number} w @param {number} h
 * @param {{n:number, a:Float32Array}|null|undefined} lit @param {number} [pad=2]
 * @returns {boolean}
 */
export function touchesLitBox(x, y, w, h, lit, pad = 2) {
  if (!lit || !(lit.n > 0)) return false;
  const a = lit.a;
  for (let i = 0, n = lit.n * 4; i < n; i += 4) {
    if (x < a[i] + a[i + 2] + pad && x + w > a[i] - pad && y < a[i + 1] + a[i + 3] + pad && y + h > a[i + 1] - pad) return true;
  }
  return false;
}

/** A city name that would touch a lit object's name or ring fades out over this long (and back in over the same once clear), ms. */
export const CITY_YIELD_MS = 300;

/**
 * One step of a city name's give-way level: 1 = fully shown, 0 = gone. Blocked → falls to 0 over CITY_YIELD_MS; clear → rises to 1.
 * @param {number} level 0..1 @param {number} dtMs wall time since the last step @param {boolean} blocked
 * @returns {number} 0..1
 */
export function yieldStep(level, dtMs, blocked) {
  const dt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
  const lv = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 1;
  return blocked ? Math.max(0, lv - dt / CITY_YIELD_MS) : Math.min(1, lv + dt / CITY_YIELD_MS);
}

/** Axis-aligned box overlap. */
function _boxesOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

// Scratch boxes (no per-frame allocation): pickSlot scan; dot-only free test; labelFitsViewport / held-slot check.
const _scanBox = { x: 0, y: 0, w: 0, h: 0 };
const _dotBox = { x: 0, y: 0, w: DOT_PX, h: DOT_PX };
const _fitDot = { x: 0, y: 0, w: DOT_PX, h: DOT_PX };
const _fitBox = { x: 0, y: 0, w: 0, h: 0 };

/**
 * Is a label held through a short slot loss still drawn WHOLE where it was? Its dot
 * must be fully on screen and, unless a bare dot, so must its pill in the held slot.
 * @param {{_sx:number,_sy:number,w:number,_slot?:string,_dotOnly?:boolean,offX?:number,offY?:number}} item
 * @param {number} W @param {number} H  the viewport
 */
export function heldWhole(item, W, H) {
  _fitDot.x = item._sx - DOT_PX / 2; _fitDot.y = item._sy - DOT_PX / 2;
  if (!boxInViewport(_fitDot, W, H)) return false;
  if (item._dotOnly) return true;
  slotBox(item._sx, item._sy, item.w, item._slot || 'E', _fitBox, item.offX, item.offY);
  return boxInViewport(_fitBox, W, H);
}

/**
 * Pick the first free slot for a label; `prevSlot` is tried first if still
 * collision-free (prevents flicker). `keptBoxes` = already-reserved {x,y,w,h} boxes
 * (pills and dot squares); only the first `keptCount` count. `view` {W,H} rejects
 * pills a screen edge would cut.
 * @returns {string|null} slot name, or null when every slot is blocked
 */
export function pickSlot(sx, sy, textW, keptBoxes, prevSlot = null, keptCount = keptBoxes.length,
                         offX = 0, offY = 0, view = null) {
  const order = prevSlot && LABEL_SLOTS.includes(prevSlot)
    ? [prevSlot, ...LABEL_SLOTS.filter(s => s !== prevSlot)]
    : LABEL_SLOTS;
  for (const slot of order) {
    slotBox(sx, sy, textW, slot, _scanBox, offX, offY);
    if (view && !boxInViewport(_scanBox, view.W, view.H)) continue;
    let blocked = false;
    for (let j = 0; j < keptCount; j++) {
      if (_boxesOverlap(_scanBox, keptBoxes[j])) { blocked = true; break; }
    }
    if (!blocked) return slot;
  }
  return null;
}

/**
 * Earth's screen disc, for keeping name pills over the planet (owner 2026-11-22: names that run past the edge of Earth, floor 4
 * mid zoom). A pill whose box crosses the disc edge by more than DISC_TOL_PX moves to another slot (E to W is the inward flip
 * for a dot on the left half); when every free slot still crosses, the label fades over DISC_FADE_PX of overflow.
 * DISC_TOL_PX also gives the flip a hysteresis: the slot held last frame stays while it crosses by at most this much, a new
 * slot must lie fully inside.
 */
export const DISC_TOL_PX = 3;
export const DISC_FADE_PX = 20;
/** Bias (px) in favour of the held slot when no slot lies inside the disc and the least-overflowing one is picked. */
const DISC_STAY_BIAS_PX = 6;

/**
 * Per-frame disc state; `on` is false when the disc is not usable (centre behind the camera). Camera-space centre
 * (cx, cy, cz), its length, the limb half-angle `theta`, the projection's x/y focal terms e0/e5 (NDC per unit tan), the
 * viewport and the focal length in px.
 */
export function makeDisc() {
  return { on: false, cx: 0, cy: 0, cz: 0, len: 1, theta: 0, e0: 1, e5: 1, W: 1, H: 1, f: 1 };
}

/**
 * Fill `disc` for a sphere of world radius `radius` whose centre is (cx, cy, cz) in camera space. A perspective
 * silhouette of a sphere is exactly the set of view rays within asin(radius / dist) of the centre direction, so no
 * circle approximation is needed whatever the camera's aim.
 * @returns {object} `disc` (`on` false when the centre is behind the camera or the camera is inside the sphere)
 */
export function setupDisc(disc, cx, cy, cz, radius, e0, e5, W, H) {
  const len = Math.sqrt(cx * cx + cy * cy + cz * cz);
  disc.on = cz < 0 && len > radius && e0 > 0 && e5 > 0;
  if (!disc.on) return disc;
  disc.cx = cx; disc.cy = cy; disc.cz = cz; disc.len = len;
  disc.theta = Math.asin(radius / len);
  disc.e0 = e0; disc.e5 = e5; disc.W = W; disc.H = H; disc.f = e5 * H * 0.5;
  return disc;
}

/**
 * How far (px) the box pokes outside the disc: the worst of its four corners (a convex disc: a box is inside iff its
 * corners are, and the distance outside a convex set peaks at a vertex). <= 0 = inside. Pixel scale is the radial scale
 * of the projection at the corner, exact for a centred disc.
 */
export function boxOverflowPx(b, disc) {
  let worst = -Infinity;
  for (let k = 0; k < 4; k++) {
    const x = (k & 1) ? b.x + b.w : b.x;
    const y = (k & 2) ? b.y + b.h : b.y;
    const dx = ((x / disc.W) * 2 - 1) / disc.e0;
    const dy = (1 - (y / disc.H) * 2) / disc.e5;
    const t2 = dx * dx + dy * dy;
    let cosA = (disc.cx * dx + disc.cy * dy - disc.cz) / (disc.len * Math.sqrt(t2 + 1));
    cosA = cosA > 1 ? 1 : (cosA < -1 ? -1 : cosA);
    const o = (Math.acos(cosA) - disc.theta) * disc.f * (1 + t2);
    if (o > worst) worst = o;
  }
  return worst;
}

/**
 * pickSlot with the disc rule. Tries the held slot first (like pickSlot), skipping slots a screen edge cuts or another
 * label blocks. First slot lying in the disc wins (held slot: up to DISC_TOL_PX over the edge allowed). If none does,
 * the least-overflowing free slot (the held one favoured by DISC_STAY_BIAS_PX) is used and `out.fade` is
 * 1 - smoothstep((overflow - DISC_TOL_PX) / DISC_FADE_PX); `out.hide` is set when that is ~0. A `pinned` label is
 * never faded or hidden: it takes the least-overflowing slot at full strength.
 * @param {{fade:number, hide:boolean}} out written on every call
 * @returns {string|null} slot, or null when every slot is blocked (or `out.hide`)
 */
export function pickSlotOnDisc(sx, sy, textW, keptBoxes, prevSlot, keptCount, offX, offY, view, disc, pinned, out) {
  out.fade = 1; out.hide = false;
  const order = prevSlot && LABEL_SLOTS.includes(prevSlot)
    ? [prevSlot, ...LABEL_SLOTS.filter(s => s !== prevSlot)]
    : LABEL_SLOTS;
  let best = null, bestScore = Infinity, bestO = 0;
  for (const slot of order) {
    slotBox(sx, sy, textW, slot, _scanBox, offX, offY);
    if (view && !boxInViewport(_scanBox, view.W, view.H)) continue;
    let blocked = false;
    for (let j = 0; j < keptCount; j++) {
      if (_boxesOverlap(_scanBox, keptBoxes[j])) { blocked = true; break; }
    }
    if (blocked) continue;
    const held = slot === prevSlot;
    const o = boxOverflowPx(_scanBox, disc);
    if (o <= (held ? DISC_TOL_PX : 0)) return slot;
    const score = held ? o - DISC_STAY_BIAS_PX : o;
    if (score < bestScore) { bestScore = score; best = slot; bestO = o; }
  }
  if (!best) return null;
  if (!pinned) {
    const t = Math.min(1, Math.max(0, (bestO - DISC_TOL_PX) / DISC_FADE_PX));
    out.fade = 1 - smoothstep01(t);
    if (out.fade < 0.01) { out.hide = true; return null; }
  }
  return best;
}

// Browser-only past this point.

export class CityLabels {
  constructor() {
    /** @type {Array<{name,lat,lon}>} */
    this._cities = [];
    this._layers = [];
    /** Master visibility: the 5-key preference (persisted; default ON). */
    this._visible = true;
    /** F1/F5 transient hide (LadderController); never persisted, so F7 can't clobber the saved choice. */
    this._suppressed = false;
    /** Ladder `citypills` rung gate (NOT persisted); the 5 key ON path clears it. */
    this._densityHidden = false;
    this._vDt = 0; this._vPrev = null;   // the frame step of the names' fade (update())
    this._loadPreference();

    eventBus.on(Events.CITY_LABELS_TOGGLE, () => this.toggle());
  }

  isVisible() { return this._visible; }

  /** @returns {boolean} true while the ladder's F7 chart suppresses the pills. */
  isSuppressed() { return this._suppressed; }

  /**
   * Occluder provider for attach({ occluders }): the player ship as one reused sphere.
   * `getPosition` must return the LIVE world position — pass `() => player.position`,
   * not the cloning `player.getPosition()`.
   * @param {() => THREE.Vector3} getPosition
   * @param {number} [radiusM=SHIP_OCCLUDER_RADIUS_M] — metres
   * @returns {() => Array<{position: THREE.Vector3, radius: number}>}
   */
  shipOccluders(getPosition, radiusM = SHIP_OCCLUDER_RADIUS_M) {
    const list = [{ position: null, radius: radiusM * 1e-5 }];   // 1 m = 1e-5 scene units
    return () => {
      list[0].position = getPosition();
      return list[0].position ? list : EMPTY;
    };
  }

  /**
   * Can the pills show at all: the 5-key preference is on and F1/F5 do not suppress
   * them. The ladder's `citypills` step exists only while this is true. Ignores the
   * density gate (the ladder's own bit) and whether a pill is in view this frame.
   */
  canShow() { return this._visible && !this._suppressed; }

  /** @returns {boolean} true while the density ladder's `citypills` rung is hidden. */
  isDensityHidden() { return this._densityHidden; }

  /** @private Combined display gate: 5-key preference · F1/F5 suppression · density. */
  _shouldShow() {
    return this._visible && !this._suppressed && !this._densityHidden;
  }

  /**
   * Transient hide for the Zoom Ladder's F7 (SDA DOWNLINK) chart, where pills read
   * as clutter. Unlike setVisible() this NEVER persists: the 5-key preference owns
   * the resting state.
   * @param {boolean} v
   */
  setSuppressed(v) {
    v = !!v;
    if (v === this._suppressed) return;
    this._suppressed = v;
    for (const layer of this._layers) {
      layer.root.style.display = this._shouldShow() ? 'block' : 'none';
    }
    // update() is skipped while suppressed, so positions are stale on un-suppress.
    if (this._shouldShow()) this.update();
  }

  /**
   * Density-ladder gate for the `citypills` rung; orthogonal to the other two gates.
   * Clearing it re-runs update() when they allow a show (positions went stale).
   * @param {boolean} hidden
   */
  setDensityHidden(hidden) {
    hidden = !!hidden;
    if (hidden === this._densityHidden) return;
    this._densityHidden = hidden;
    for (const layer of this._layers) {
      layer.root.style.display = this._shouldShow() ? 'block' : 'none';
    }
    if (this._shouldShow()) this.update();
  }

  /** Whether the player has ever toggled labels (stored '0' or '1'); gates the first-timer "press 5" hint. */
  hasStoredPreference() {
    try {
      if (typeof localStorage !== 'undefined') {
        return localStorage.getItem(STORAGE_KEY) !== null;
      }
    } catch (_) { /* private mode etc. */ }
    return false;
  }

  getCities() { return this._cities; }

  /**
   * Load the curated list. Goes through fetchData so a cache-first Service Worker
   * copy cannot answer it: the label DOM is built once in attach(), so a stale boot
   * is permanent (js/core/dataUrl.js).
   * @returns {Promise<number>} number of cities loaded
   */
  async load(url = 'data/cities.json') {
    try {
      const res = await fetchData(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this._cities = parseCityList(await res.json());
    } catch (e) {
      console.warn('[CityLabels] load failed. Labels disabled:', e.message);
      this._cities = [];
    }
    return this._cities.length;
  }

  /**
   * Attach a render layer (one Earth + camera + DOM container).
   * @param {object} opts
   * @param {THREE.Object3D} opts.parent — group/mesh the cities ride with (Earth)
   * @param {number} opts.radius — sphere radius in the parent's local units
   * @param {THREE.Camera} opts.camera — camera used to project city points
   * @param {HTMLElement} opts.container — overlay element labels are appended to
   * @param {Function} [opts.isActive] — () => boolean; layer skipped when false
   * @param {number} [opts.lonOffsetDeg=0] — longitude calibration (degrees), applied after mirroring
   * @param {boolean} [opts.mirrorLon=false] — negate longitude to match a default-SphereGeometry
   *   equirectangular texture (command-view Earth); false for the wireframe Strategic Map
   *   so labels co-locate with ground stations.
   * @param {number} [opts.fadeNear=radius*2] @param {number} [opts.fadeFar=radius*18]
   * @param {number} [opts.farFadeNear] @param {number} [opts.farFadeEnd] — the whole label (pinned too) fades out between
   *   these camera distances (farLabelFade); both absent = no far fade
   * @param {Function} [opts.calmFade] — (nowMs) => 0..1, a whole-layer multiplier asked once per frame (the globe's
   *   10 s calm, calmFadeStep); 0 hides every label; absent = 1
   * @param {Function} [opts.quiet] — () => boolean, asked once per frame: true draws the names smaller and dimmer (QUIET_FONT_PX,
   *   QUIET_OPACITY; the globe, Sky 52); absent = never
   * @param {Function} [opts.blockers] — () => ({n, a}) | null, asked once per frame: the lit objects' name boxes and rings (see
   *   `touchesLitBox`). A name whose pill or dot would touch one fades out over CITY_YIELD_MS and stays gone while it does; absent = none
   * @param {number} [opts.discFlipFrom] — from this camera distance outward a pill that would cross Earth's screen-disc
   *   edge goes to the inward slot, or fades when none fits (pickSlotOnDisc); absent = rule off. Below it (the orbit
   *   floors, camera within ~1.1 radii) the horizon is not a disc edge and labels behave as before.
   * @param {number} [opts.lodNear=radius*3] — at/under this camera distance all
   *   tiers show; @param {number} [opts.lodFar=radius*10] — at/over this only tier 1.
   * @param {number} [opts.maxVisible=Infinity] — cap on placed non-launch labels per frame
   * @param {number} [opts.maxVisibleLaunch=Infinity] — separate cap for launch pads
   * @param {Function} [opts.occluders] — () => Array<{position: THREE.Vector3
   *   (world), radius: number (scene units)}>; called every frame, must reuse its
   *   objects. A label whose DOT lies inside a projected circle (+OCCLUDER_MARGIN_PX)
   *   is hidden at once. A camera inside the sphere skips it.
   */
  attach({ parent, radius, camera, container, isActive = null,
           lonOffsetDeg = 0, mirrorLon = false,
           fadeNear, fadeFar, lodNear, lodFar, farFadeNear, farFadeEnd, discFlipFrom, calmFade = null, quiet = null, blockers = null,
           maxVisible = Infinity, maxVisibleLaunch = Infinity,
           occluders = null }) {
    if (!parent || !camera || !this._cities.length) return null;
    if (typeof document === 'undefined') return null;

    // Per-layer wrapper: one write shows/hides the layer.
    const root = document.createElement('div');
    root.className = 'sc-city-labels';
    root.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;';
    root.style.display = this._shouldShow() ? 'block' : 'none';
    // FIRST child of the container: later siblings (HUD panes) paint over the pills
    // by DOM order. No z-index involved.
    if (container) container.insertBefore(root, container.firstChild);

    const items = [];
    // Anchor exactly on the surface: any radial lift would project pins outward from
    // disk-centre, pushing limb/coastal cities into the ocean.
    const surfaceLift = radius;
    for (const city of this._cities) {
      const lonDeg = (mirrorLon ? -city.lon : city.lon) + lonOffsetDeg;
      const pos = latLonToPosition(city.lat, lonDeg, surfaceLift);
      const el = this._makeLabelEl(city.name, city.kind, city.tier);
      root.appendChild(el);
      const tier = city.tier || 2;
      const charPx = tier === 1 ? CHAR_PX : CHAR_PX_SMALL;
      items.push({
        el, textEl: el._textEl, dotEl: el._dotEl, name: city.name, kind: city.kind, tier,
        pin: city.pin === true,
        // Pill displacement; the dot stays on the true point.
        offX: Array.isArray(city.pillOffsetPx) ? city.pillOffsetPx[0] : 0,
        offY: Array.isArray(city.pillOffsetPx) ? city.pillOffsetPx[1] : 0,
        // Estimated pill width (fixed-pitch ⇒ length-proportional).
        w: LABEL_FIXED_PX + city.name.length * charPx,
        anchor: new THREE.Vector3(pos.x, pos.y, pos.z),
        shown: false, _sx: 0, _sy: 0, _op: 1, _dist: 0,
        _slot: null,
        // Drawn opacity (0..1): follows the target (_op x tier x _discFade x _yl) at the slew rate of slewLevel, so nothing it multiplies in can make
        // the label vanish in one frame (owner 2026-11-24, DECISIONS §103 row 8). `_dom` = its element is displayed (a fading-out label is `shown`
        // false but still displayed).
        _vis: 0, _dom: false,
        // Disc rule fade (pickSlotOnDisc): 1 = pill lies on the disc.
        _discFade: 1,
        // Give-way level (yieldStep): 1 = clear of every lit object's name and ring, 0 = gone for touching one.
        _yl: 1,
        // ms timestamp this shown label lost its pill slot (-1 = not losing); dot drawn with no pill.
        _lostAt: -1, _dotOnly: false,
        // Tier 1 full strength, 2/3 dimmer.
        _opScale: tier === 1 ? 1.0 : (tier === 2 ? 0.85 : 0.70),
        // ms timestamp when the cameo pulse ends (0 = inactive).
        _pulseEnd: 0,
        _pillShadow: el._pillShadow,
      });
    }

    const layer = {
      parent, camera, root, items, isActive,
      // Per-frame declutter scratch (no per-frame allocation).
      _cand: [],
      // Collision-box pool: 2 boxes (pill + dot) per placeable label.
      _kept: [],
      // Occluder provider + screen circles (grown, never shrunk).
      occluders: typeof occluders === 'function' ? occluders : null,
      _occ: [],
      fadeNear: fadeNear != null ? fadeNear : radius * 2,
      fadeFar: fadeFar != null ? fadeFar : radius * 18,
      lodNear: lodNear != null ? lodNear : radius * 3,
      lodFar: lodFar != null ? lodFar : radius * 10,
      farFadeNear: Number.isFinite(farFadeNear) ? farFadeNear : null,
      farFadeEnd: Number.isFinite(farFadeEnd) ? farFadeEnd : null,
      discFlipFrom: Number.isFinite(discFlipFrom) ? discFlipFrom : null,
      calmFade: typeof calmFade === 'function' ? calmFade : null,
      quiet: typeof quiet === 'function' ? quiet : null, _quiet: false,
      blockers: typeof blockers === 'function' ? blockers : null, _yPrev: null,
      radius, disc: makeDisc(), _pick: { fade: 1, hide: false },
      maxVisible, maxVisibleLaunch,
    };
    // Pinned labels bypass both caps, so they need boxes on top of the two budgets.
    const pinnedCount = items.reduce((n, it) => n + (it.pin ? 1 : 0), 0);
    const poolSize = 2 * Math.min(
      items.length,
      pinnedCount +
      (isFinite(maxVisible) ? maxVisible : items.length) +
      (isFinite(maxVisibleLaunch) ? maxVisibleLaunch : items.length),
    );
    for (let i = 0; i < poolSize; i++) layer._kept.push({ x: 0, y: 0, w: 0, h: 0 });
    this._layers.push(layer);
    return layer;
  }

  /**
   * Per-frame update: project each city to screen space, apply zoom LOD, cull
   * far-hemisphere / behind-camera labels, position the DOM. Allocation-free.
   * @param {number} [nowMs] — clock for the slot-loss grace (default performance.now())
   */
  update(nowMs) {
    if (!this._shouldShow() || typeof window === 'undefined') return;
    const W = window.innerWidth, H = window.innerHeight;
    const now = nowMs != null ? nowMs
      : (typeof performance !== 'undefined' ? performance.now() : Date.now());
    // wall ms since the last frame: steps every name's fade level (`_hide` and `draw` read it); a long gap counts as one 250 ms step
    this._vDt = this._vPrev === null ? 0 : Math.min(250, Math.max(0, now - this._vPrev));
    this._vPrev = now;
    for (const layer of this._layers) {
      const active = (!layer.isActive || layer.isActive()) && layer.parent.visible !== false;
      if (layer.root.style.display !== (active ? 'block' : 'none')) {
        layer.root.style.display = active ? 'block' : 'none';
      }
      if (!active) continue;

      const camera = layer.camera;
      // View matrix must be current regardless of render order.
      camera.updateMatrixWorld();
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      camera.getWorldPosition(_cam);
      layer.parent.updateMatrixWorld();
      layer.parent.getWorldPosition(_center);

      const maxTier = lodMaxTier(_cam.distanceTo(_center), layer.lodNear, layer.lodFar);
      // The globe's quieter names (Sky 52): on a change, every name's text size and estimated width follow; the dim rides farFade.
      const quiet = !!(layer.quiet && layer.quiet());
      if (quiet !== layer._quiet) { layer._quiet = quiet; for (const item of layer.items) setQuiet(item, quiet); }
      // Far camera (floor 4 out to 1300 u): the whole label fades out between farFadeNear and farFadeEnd.
      const farFade = farLabelFade(_cam.distanceTo(_center), layer.farFadeNear, layer.farFadeEnd) *
        (layer.calmFade ? Math.max(0, Math.min(1, layer.calmFade(now))) : 1) * (quiet ? QUIET_OPACITY : 1);
      if (farFade <= 0) {
        for (const item of layer.items) this._hide(item);
        continue;
      }

      // Earth's screen disc for the keep-on-disc rule (floor 4 mid zoom); off below discFlipFrom and for a layer without it.
      const disc = layer.disc;
      // The lit objects' name boxes and rings (null = none): a city name touching one gives way (yieldStep).
      const lit = layer.blockers ? layer.blockers() : null;
      const yDt = layer._yPrev === null ? 0 : Math.min(250, Math.max(0, now - layer._yPrev));
      layer._yPrev = now;
      if (layer.discFlipFrom !== null && _cam.distanceTo(_center) >= layer.discFlipFrom) {
        _discV.copy(_center).applyMatrix4(camera.matrixWorldInverse);
        const pe = camera.projectionMatrix.elements;
        setupDisc(disc, _discV.x, _discV.y, _discV.z, layer.radius * layer.parent.matrixWorld.getMaxScaleOnAxis(),
                  pe[0], pe[5], W, H);
      } else {
        disc.on = false;
      }

      // Occluders (the ship): one screen circle each per frame.
      let occN = 0;
      if (layer.occluders) {
        const list = layer.occluders();
        const focalPx = camera.projectionMatrix.elements[5] * H * 0.5;
        for (let i = 0; list && i < list.length; i++) {
          const o = list[i];
          _occV.copy(o.position).applyMatrix4(camera.matrixWorldInverse);
          const depth = -_occV.z;
          // Behind the camera or camera INSIDE the sphere: no silhouette; don't blank the screen.
          if (!(depth > 0) || _occV.length() <= o.radius) continue;
          _proj.copy(o.position).project(camera);
          while (layer._occ.length <= occN) layer._occ.push({ x: 0, y: 0, r: 0 });
          occluderCircle(layer._occ[occN++], _proj.x, _proj.y, depth, o.radius, focalPx, W, H);
        }
      }

      // PASS 1: gather on-screen candidates (LOD + hemisphere + frustum).
      const cand = layer._cand;
      cand.length = 0;
      for (const item of layer.items) {
        // Pinned labels opt out of the LOD gate.
        if (item.tier > maxTier && !item.pin) {
          let track = false;
          if (item._vis > 0) {   // still fading (zoomed out past its tier): project so the pill keeps to its city (Sky 31 review)
            _world.copy(item.anchor); layer.parent.localToWorld(_world); _proj.copy(_world).project(camera);
            track = _proj.z <= 1;
            if (track) { item._sx = (_proj.x * 0.5 + 0.5) * W; item._sy = (_proj.y * -0.5 + 0.5) * H; }
          }
          this._hide(item, track);
          continue;
        }

        _world.copy(item.anchor);
        layer.parent.localToWorld(_world);

        // Soft limb fade (0 culls the far hemisphere). Pinned labels skip the DIMMING but
        // keep limbFade's `lo` as cutoff: a looser one drew the pinned label alone in a
        // sliver on the horizon silhouette, floating above the ground.
        const lf = item.pin
          ? (cityFacingDot(_world, _center, _cam) > LIMB_FADE_LO ? 1 : 0)
          : limbFade(_world, _center, _cam);
        if (lf <= 0) { this._hide(item); continue; }

        _proj.copy(_world).project(camera);
        if (_proj.z > 1) { this._hide(item); continue; }   // behind the camera

        item._sx = (_proj.x * 0.5 + 0.5) * W;
        item._sy = (_proj.y * -0.5 + 0.5) * H;
        // Off-viewport reject (see isLabelInViewport).
        // `true`: _sx/_sy are this frame's, so a fading pill keeps to its city during a drag (Sky 31 review)
        if (!isLabelInViewport(item._sx, item._sy, item.w, W, H, item.offX, item.offY)) {
          this._hide(item, true);
          continue;
        }
        if (occN && dotInOccluder(item._sx, item._sy, layer._occ, occN)) {
          this._hide(item, true);
          continue;
        }
        item._dist = _world.distanceTo(_cam);
        // Pinned labels skip the distance dimming (floor 0.55 otherwise).
        item._op = (item.pin
          ? lf
          : (0.55 + 0.45 * distanceFade(item._dist, layer.fadeNear, layer.fadeFar)) * lf) * farFade;
        cand.push(item);
      }

      // PASS 2: screen-space placement with slots; order per compareLabelPriority.
      cand.sort(_byPriority);
      const kept = layer._kept;
      const view = { W, H };   // the viewport a whole label must fit in
      let keptCount = 0;
      let placedLaunch = 0, placedOther = 0;

      // Free dot square: no reserved pill or dot box overlaps it.
      const dotFree = (item) => {
        _dotBox.x = item._sx - DOT_PX / 2; _dotBox.y = item._sy - DOT_PX / 2;
        for (let j = 0; j < keptCount; j++) if (_boxesOverlap(_dotBox, kept[j])) return false;
        return true;
      };

      // Writes only what changed; no pill when `dotOnly`.
      const draw = (item, slot, dotOnly) => {
        item.el.style.transform =
          `translate(${item._sx.toFixed(1)}px, ${item._sy.toFixed(1)}px) translate(${-DOT_PX / 2}px, -50%)`;
        if (dotOnly !== item._dotOnly) {
          item.textEl.style.display = dotOnly ? 'none' : '';
          item._dotOnly = dotOnly;
        }
        if (!dotOnly && slot !== item._slot) {
          item.textEl.style.transform = slotTransform(slot, item.w, item.offX, item.offY);
          item._slot = slot;
        }
        item._vis = slewLevel(item._vis, item._op * item._opScale * item._discFade * item._yl, this._vDt);
        item.el.style.opacity = item._vis.toFixed(3);
        if (!item._dom) { item.el.style.display = 'flex'; item._dom = true; }
        item.shown = true;

        // Cameo pulse: the fired pad's pill breathes cyan until _pulseEnd (one label at a time).
        if (item._pulseEnd) {
          if (now >= item._pulseEnd) {
            item._pulseEnd = 0;
            item.dotEl.style.transform = '';
            item.textEl.style.boxShadow = item._pillShadow;
          } else {
            const k = 0.5 + 0.5 * Math.sin(now / 150);   // ~1 Hz breathing
            item.dotEl.style.transform = `scale(${(1 + 0.6 * k).toFixed(3)})`;
            item.textEl.style.boxShadow =
              `0 0 ${(5 + 7 * k).toFixed(1)}px ${(1 + 2 * k).toFixed(1)}px rgba(80,210,255,${(0.55 + 0.35 * k).toFixed(3)})`;
          }
        }
      };

      // A label that lost its slot (or cap place). A SHOWN one is held until
      // SLOT_LOSS_GRACE_MS has passed; while held it reserves no box and counts toward
      // no cap. A hidden one stays hidden.
      const lose = (item) => {
        // Held only while that place is still whole on screen.
        if (item.shown && holdAfterLoss(true, item._lostAt, now) && heldWhole(item, W, H)) {
          if (item._lostAt < 0) item._lostAt = now;
          draw(item, item._slot || 'E', item._dotOnly);
        } else {
          this._hide(item, true);
        }
      };

      // Give way to the lit objects' name boxes and rings (Sky 30 F): steps the item's level (down while its pill, if any, or its dot
      // touches one; up when clear) and returns true when it is gone (level 0 while blocked): hidden, nothing reserved.
      const giveWay = (item, slot, withPill) => {
        let blocked = false;
        if (lit) {
          blocked = touchesLitBox(item._sx - DOT_PX / 2, item._sy - DOT_PX / 2, DOT_PX, DOT_PX, lit);
          if (!blocked && withPill) {
            slotBox(item._sx, item._sy, item.w, slot, _scanBox, item.offX, item.offY);
            blocked = touchesLitBox(_scanBox.x, _scanBox.y, _scanBox.w, _scanBox.h, lit);
          }
        }
        if (item._yl < 1 || blocked) item._yl = yieldStep(item._yl, yDt, blocked);
        if (blocked && item._yl <= 0) { this._hide(item); return true; }
        return false;
      };

      // Place one candidate: free slot (with hysteresis), reserve pill box AND dot
      // square, position the DOM. Returns true if placed (counts toward the caps).
      const place = (item) => {
        // Drawn whole or not at all: an edge-cut dot or pill fades the label out (no dot-only
        // fallback; that is for a pill blocked by another label).
        if (!labelFitsViewport(item._sx, item._sy, item.w, W, H, item.offX, item.offY)) {
          this._hide(item, true);
          return false;
        }
        const slot = disc.on
          ? pickSlotOnDisc(item._sx, item._sy, item.w, kept, item._slot, keptCount,
                           item.offX, item.offY, view, disc, item.pin, layer._pick)
          : pickSlot(item._sx, item._sy, item.w, kept, item._slot, keptCount,
                     item.offX, item.offY, view);
        if (disc.on && layer._pick.hide) {   // every free slot is too far off the disc: the label faded out
          this._hide(item);
          return false;
        }
        item._discFade = disc.on ? layer._pick.fade : 1;
        if (slot) {
          // Gives way to a lit object's name or ring it would touch: fades out (yieldStep), then not drawn at all.
          if (giveWay(item, slot, true)) return false;
          // Pill box, then dot square (no pill may cover another entry's dot).
          slotBox(item._sx, item._sy, item.w, slot, kept[keptCount++], item.offX, item.offY);
          const d = kept[keptCount++];
          d.x = item._sx - DOT_PX / 2; d.y = item._sy - DOT_PX / 2; d.w = DOT_PX; d.h = DOT_PX;
          item._lostAt = -1;
          draw(item, slot, false);
          return true;
        }
        // Every pill slot is blocked. A tier-1 label with a free dot square keeps its
        // DOT (Hyderabad lost every slot to the pinned Skyroot HQ). A pill label gets
        // the grace first; a never-pilled label shows at once.
        if (item.tier === 1 && dotFree(item)
            && (item._dotOnly || !item.shown || !holdAfterLoss(true, item._lostAt, now))) {
          if (giveWay(item, null, false)) return false;
          const d = kept[keptCount++];
          d.x = item._sx - DOT_PX / 2; d.y = item._sy - DOT_PX / 2; d.w = DOT_PX; d.h = DOT_PX;
          item._lostAt = -1;
          item._discFade = 1;
          draw(item, null, true);
          return true;
        }
        lose(item);
        return false;
      };

      // PASS 2a-pre: pinned labels go first, outside both budgets (still limb/frustum culled).
      for (const item of cand) {
        if (!item.pin) continue;
        place(item);
      }
      // PASS 2a: launch pads (own budget); they never lose a collision to a city.
      for (const item of cand) {
        if (item.kind !== 'launch' || item.pin) continue;
        if (placedLaunch >= layer.maxVisibleLaunch) { lose(item); continue; }
        if (place(item)) placedLaunch++;
      }
      // PASS 2b: everything else, colliding against the pads' reserved boxes.
      for (const item of cand) {
        if (item.kind === 'launch' || item.pin) continue;
        if (placedOther >= layer.maxVisible) { lose(item); continue; }
        if (place(item)) placedOther++;
      }
    }
  }

  /**
   * @private A label that can no longer be shown fades out over CITY_FADE_OUT_MS (never a one-frame hide; DECISIONS §103 row 8): it counts as
   * not shown from now on (no box reserved, no cap place), its element stays on screen where it was while its level falls, and is hidden for
   * good when the level reaches 0. Called every frame for every label that is not drawn, so a label already gone returns at once.
   * `track` (the caller has this frame's screen position `_sx`, `_sy`): the fading label follows its dot while it fades.
   */
  _hide(item, track = false) {
    item._lostAt = -1;
    const was = item.shown;
    item.shown = false;
    if (item._dom && item._vis > 0) {
      item._vis = slewLevel(item._vis, 0, this._vDt);
      if (item._vis > 0) {
        item.el.style.opacity = item._vis.toFixed(3);
        if (track) item.el.style.transform = `translate(${item._sx.toFixed(1)}px, ${item._sy.toFixed(1)}px) translate(${-DOT_PX / 2}px, -50%)`;
        return;
      }
    }
    item._vis = 0;
    if (item._dom || was) { item.el.style.display = 'none'; item._dom = false; }
    // Next show starts fresh (pill, not dot-only).
    if (item._dotOnly) { item.textEl.style.display = ''; item._dotOnly = false; }
    // A pulse must not leave stale glow/scale styles for the next show.
    if (item._pulseEnd) {
      item._pulseEnd = 0;
      item.dotEl.style.transform = '';
      item.textEl.style.boxShadow = item._pillShadow;
    }
  }

  /** Toggle on/off (5 key) — persists and announces the new state. */
  toggle() {
    const turningOn = !this._visible;
    // Own-key re-reveal: 5 ON clears the density gate (CommsPanel.js `_setupListeners`, NavSphere.js `toggleMinimized`); 5 OFF never touches it.
    const wasDensityHidden = turningOn && this._densityHidden;
    if (wasDensityHidden) this._densityHidden = false;
    this.setVisible(!this._visible);
    if (wasDensityHidden) {
      eventBus.emit(Events.HUD_PANE_VISIBILITY, { pane: 'citypills', shown: true });
    }
    eventBus.emit(Events.COMMS_MESSAGE, {
      text: this._visible ? 'City labels ON (5 to hide)' : 'City labels OFF (5 to show)',
      priority: 'info',
      // Reactive: must reach comms even at suppression tier 0 (onboarding / just after Continue).
      _reactive: true,
    });
  }

  /** @param {boolean} v */
  setVisible(v) {
    this._visible = !!v;
    for (const layer of this._layers) {
      layer.root.style.display = this._shouldShow() ? 'block' : 'none';
    }
    this._savePreference();
    if (this._shouldShow()) this.update();
  }

  /** @private */
  _loadPreference() {
    // Default ON: only an explicit '0' (a 5-press to hide) turns labels off.
    try {
      if (typeof localStorage !== 'undefined') {
        this._visible = localStorage.getItem(STORAGE_KEY) !== '0';
        return;
      }
    } catch (_) { /* fall through to default */ }
    this._visible = true;
  }

  /** @private */
  _savePreference() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, this._visible ? '1' : '0');
      }
    } catch (_) { /* private mode etc. — non-fatal */ }
  }

  /**
   * @private Build a label element: marker dot + city name, styled inline. The text
   * span carries the slot `transform`, so it can shift around the dot.
   */
  _makeLabelEl(name, kind = 'city', tier = 1) {
    const style = dotStyleFor(kind);
    const el = document.createElement('div');
    el.className = 'sc-city-label';
    el.style.cssText = [
      'position:absolute',
      'top:0', 'left:0',
      'display:none',
      'align-items:center',
      'pointer-events:none',
      'white-space:nowrap',
    ].join(';');

    const dot = document.createElement('span');
    const dotCss = [
      `width:${DOT_PX}px`, `height:${DOT_PX}px`,
      'border-radius:50%',
      'box-sizing:border-box',        // keep the ring inside DOT_PX (load-bearing)
      `box-shadow:${style.dotGlow}`,
      'flex:0 0 auto',
    ];
    if (style.ring) {
      dotCss.push('background:transparent', `border:1.5px solid ${style.dot}`);
    } else {
      dotCss.push(`background:${style.dot}`);
    }
    dot.style.cssText = dotCss.join(';');

    const text = document.createElement('span');
    text.textContent = name;
    const fontPx = labelFontPx(tier, false);
    text.style.cssText = [
      // Negative margin puts the pill's left edge on the dot centre (sx), so
      // slotTransform()'s offsets are exact and match the slotBox()/pickSlot() collision box.
      `margin-left:${-DOT_PX / 2}px`,
      `font:400 ${fontPx}px/1 var(--font-mono)`,
      'letter-spacing:0.5px',
      `color:${style.text}`,
      // Dark pill keeps the name legible over bright clouds, ice and the sunlit limb.
      'padding:2px 5px',
      'border-radius:3px',
      'background:rgba(4,10,18,0.5)',
      'box-shadow:0 0 0 1px rgba(120,170,150,0.12)',
      'text-shadow:0 1px 2px rgba(0,0,0,0.95),0 0 3px rgba(0,0,0,0.9)',
      'will-change:transform',
    ].join(';');

    el.appendChild(dot);
    el.appendChild(text);
    el._textEl = text;
    el._dotEl = dot;
    el._pillShadow = '0 0 0 1px rgba(120,170,150,0.12)';  // base pill shadow (pulse restores this)
    return el;
  }

  /**
   * Highlight a label (the launch cameo's pad pill breathes cyan). No-op for unknown names.
   * @param {string} name — city name as listed in cities.json
   * @param {number} durationS — seconds
   */
  pulse(name, durationS = 16) {
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const end = now + durationS * 1000;
    for (const layer of this._layers) {
      for (const item of layer.items) {
        if (item.name === name) item._pulseEnd = end;
      }
    }
  }

  /** Remove all layers + DOM elements. */
  dispose() {
    for (const layer of this._layers) {
      layer.root.remove();
    }
    this._layers = [];
  }
}

/** Singleton (wired in main.js). */
export const cityLabels = new CityLabels();
export default CityLabels;

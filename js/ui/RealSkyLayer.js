/**
 * RealSkyLayer.js — the real catalogue as small fixed-size dots on floors 4 (NAVCOM) and 5 (SDA) (plan sky-1116, lane L-sky).
 *
 * Data: `data/sky.json` (scripts/build-sky.mjs: Space-Track GP mean elements, GCAT sizes, CelesTrak working / dead), fetched once on the
 * first entry to floor 4 or 5 (never at boot). Positions: SkyPropagator (two-body + J2 secular rates from the dated snapshot) at
 * "sky time" = the game date (`dateMs()`, moves when a trip lands) + the game seconds that have run since it last changed. Nothing is
 * invented: no hashed nodes, no hand-placed objects.
 *
 *   floor 4: one THREE.Points (screen-fixed size, one colour per class) in the same scene frame as the Earth, plus the picked
 *            object's orbit as one fat line (Line2, with a dark edge) and a bigger highlight dot;
 *   floor 5: SdaChart is a screen-static 2D canvas with its own altitude -> radius map, so 3D dots would not line up. The layer paints
 *            its own canvas just above the chart: radius = SdaChart's `radiusPxForAltKm` of the object's height, angle = the direction
 *            of the object as the camera sees it, measured from Earth's projected centre. Repainted every drawn frame (skipped while the clock is paused and the view still).
 *
 * Gates: shows on floors 4 and 5 only (also in training 1-3, DECISIONS §74 row 5). The cost is bounded: ROWS_PER_FRAME rows propagated per
 * frame (the whole sky is refreshed in under a second), every row carried forward from its stored velocity each frame so the dots move
 * smoothly, one `Points` draw call.
 *
 * Everything the game gives it is injected (scene, camera getter, viewport, fetch, clock, gates, card), so it runs headless.
 *
 * @module ui/RealSkyLayer
 */

import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { Constants } from '../core/Constants.js';
import { fetchData } from '../core/dataUrl.js';
import { SkyPropagator, WGS72, GP_HEIGHT_RADIUS_KM, rotateInto } from '../systems/SkyPropagator.js';
import { ringRule } from './GroupRings.js';
import { ringText } from './RingFacts.js';
import { GameClock } from '../systems/GameDate.js';
import { meoRadialMap, radiusPxForAltKm, chartTextBoxes, chartTextVersion } from './SdaChart.js';
import { cardFields, CLASS_COLORS, CLASS_NAMES, CLS_STARLINK, isStarlinkRow, MIL_COLOR } from './RealSkyCard.js';
import { displayName, famousStory, famousShort, countryFlag } from './HighlightItems.js';
import { StorageKeys } from '../core/StorageKeys.js';
import { LOOK_IDS, buildLook, ringTextureBytes, dotTextureBytes, lookFromSearch, installSkyLookHooks, measureClutter } from './SkyLook.js';
import { devGlareB } from '../core/DevHost.js';
import {
  FADE_DEFAULT, NAMES_MAX, NAMES_MAX_GLASS, RING_CAP, HL_RING_PX, HL_RING_PX_GLASS, HL_LIT_PX, HL_LIT_PX_GLASS, HL_LIT_LIFT, HL_DIM, kindMask, groupKindOn, NAME_BOX_H, NAME_GAP, STACK_GAP, stackHeight, nameWidthPx, linearRgb, greyLinear, fadedHex,
  maskOf, litIndexes, groupIndexOf, fillHighlightColours, rowColourInto, placeNames, placeMore, sideOffset, smoothSpeed, readableNext,
} from './SkyHighlight.js';

export { CLASS_COLORS };

/** Rows propagated exactly per frame: about 1 ms on the dev Mac (measured: 0.38 ms per 1,500 rows in Node); the whole sky is refreshed in 9 frames, 0.15 s at 60 fps. Between refreshes a row is carried forward from its stored velocity (see `_extrapolate`). */
export const ROWS_PER_FRAME = 4000;
/** A sky-clock step bigger than this (sky seconds between two frames) refreshes every row at once instead of carrying old states forward. */
export const JUMP_S = 120;
/** No row's stored state is carried forward more than about this many sky seconds (measured error at 120 s: a few km for a low orbit). */
export const MAX_AGE_S = 120;
/** Dot size, CSS px: mouse / glass. */
export const DOT_PX = 2;
export const DOT_PX_GLASS = 3;
/** Tap radius, CSS px: mouse / glass (the nearest painted dot inside it opens the card). */
export const PICK_PX = 12;
export const PICK_PX_GLASS = 24;
/** Hover (mouse only, floors 4-5; lane sky-look-1119): the pointer is picked at most once per frame, and only when it moved or this many ms passed (the dots move). */
export const HOVER_MIN_MS = 100;
/** The hover ring's diameter, CSS px (the selected dot's mark is 9 px on floor 4, a 14 px ring on floor 5). */
export const HOVER_RING_PX = 24;
/** A Highlight ring or name box fades in or out over this many ms (Sky 25; it used to pop). */
export const HL_FADE_MS = 150;
/** A name's offset from its ring eases over this many ms of wall time (the ring never does). A name sits on the left only (§102 row 6), so this eases a position, never a side change. */
export const HL_SLIDE_MS = 200;
/** A name keeps its place in the name cap this many ms after it appeared, unless it can no longer be placed. */
export const HL_HOLD_MS = 2000;
/** The "+N more" box tries this many unplaced names' dots, first to last, for a spot that fits (Sky 48 B4). */
export const HL_MORE_TRIES = 4;
/** Show a Highlight element: visible at once, opacity up over HL_FADE_MS. @param {HTMLElement} el */
function hlShow(el) { el.style.opacity = '1'; el.style.visibility = 'visible'; el.style.transition = `opacity ${HL_FADE_MS}ms linear, visibility 0s`; }
/** Hide a Highlight element: opacity down over HL_FADE_MS, then hidden (which also stops clicks) when the fade ends. @param {HTMLElement} el */
function hlHide(el) { el.style.opacity = '0'; el.style.visibility = 'hidden'; el.style.transition = `opacity ${HL_FADE_MS}ms linear, visibility 0s linear ${HL_FADE_MS}ms`; }
/** Hide a Highlight element at once (another floor, page 1, Off). @param {HTMLElement} el */
function hlHideNow(el) { el.style.opacity = '0'; el.style.visibility = 'hidden'; el.style.transition = 'none'; }
/* Floor 5 repaints its chart every drawn frame (sky-smooth-1118: one repaint measured 2.6 ms median, 32.6k fillRects, 1728x1117); it skips a frame only while nothing moved. */
/** The picked object's orbit ring on floor 4: this many segments (129 points), redrawn this often (ms). */
export const ORBIT_SEGMENTS = 128;
export const ORBIT_REFRESH_MS = 2000;
/** The ring's width, CSS px: mouse / glass; its dark edge is RING_EDGE_PX wider (plan sky8: the 1 px ring was too weak on both screens). */
export const RING_PX = 3;
export const RING_PX_GLASS = 4;
export const RING_EDGE_PX = 2;
/** The group orbit rings (Sky 48 B2): width CSS px mouse / glass, opacity, and at most this many drawn at once (largest groups first). */
export const GROUP_RING_PX = 1.5;
export const GROUP_RING_PX_GLASS = 2;
export const GROUP_RING_OPACITY = 0.55;
/**
 * The Famous box's rings (its "All famous" and "Heaviest" rows and the inner colour groups of All famous: PanelState `compose` ids `famous`,
 * `famous/inner<k>`, `heavy`) are fainter (Sky 52, owner 2026-12-02, DECISIONS §127 row 5: "Famous's rings fainter"); the first look lights Famous.
 */
export const FAMOUS_RING_OPACITY = 0.3;
/** A group ring's opacity from its group id (see FAMOUS_RING_OPACITY). Pure. @param {string} groupId @returns {number} */
export function groupRingOpacity(groupId) {
  return /^(famous|heavy)(\/|:|$)/.test(String(groupId || '')) ? FAMOUS_RING_OPACITY : GROUP_RING_OPACITY;
}
export const GROUP_RING_MAX = 40;
/**
 * Naming a group ring (Sky 57 B6, owner 12-04: "I don't know what the rings are"): a pointer within this many CSS px of a ring (mouse / finger) that is
 * not on a dot names the ring (ui/RingFacts.js); the named ring is drawn RING_NAMED_WIDTH times as wide; a tapped name stays RING_TAP_MS; the ring
 * already named keeps the name until another is nearer by more than RING_KEEP_PX (no flicker between two close rings).
 */
export const RING_HIT_PX = 6;
export const RING_HIT_PX_GLASS = 10;
export const RING_NAMED_WIDTH = 2;
export const RING_TAP_MS = 5000;
export const RING_KEEP_PX = 2;
/** The Mac hover orbit (Sky 48 B3): the hovered dot's orbit, drawn faintly in its kind colour under the pointer (same widths as the group rings). */
export const HOVER_ORBIT_OPACITY = 0.35;
/** The rule is run again when the sky clock has moved this far (s) from where a group's nodes were taken: J2 moves Starlink's node 4.7°/day, so the clusters age. */
export const GROUP_RING_RECLUSTER_S = 30 * 86400;
/** A double-tap on floor 4 (touch): two taps on the same dot within this many ms and CSS px turn the globe to it (a mouse uses the browser's `dblclick`). */
export const DOUBLE_TAP_MS = 350;
export const DOUBLE_TAP_PX = 24;
/**
 * The dive's peak dot opacity, 0.7 (owner 2026-11-19: the dive's dots are "too bright, too cartoonish"). Multiplies the dive's fade, so
 * the fade's shape is unchanged.
 */
export const DIVE_PEAK = 0.7;
/**
 * The military ring (Sky 32, DECISIONS §104 row 3): a thin ring this many CSS px wider than the dot it rings (mouse / glass), so a 2 px dot (mouse)
 * wears a 7 px ring and a 3 px dot (glass) a 9 px one; the ring is drawn from the one soft-annulus texture (SkyLook.ringTextureBytes: 62-97 % of the
 * radius), about 1 px wide on a mouse. MIL_COLOR (RealSkyCard) is a quiet lilac, not red.
 */
export const MIL_RING_EXTRA = 5;
export const MIL_RING_EXTRA_GLASS = 6;
/** The kinds a military ring can sit on: dead, working, "no report" and Starlink satellites (CLASS_NAMES indexes). Debris, stages and unknown get none (coordinator's call). */
const MIL_RING_CLS = Object.freeze([2, 3, 4, CLS_STARLINK]);

const FLOOR_NAVCOM = 4;
const FLOOR_SDA = 5;
const KM_PER_UNIT = 1 / Constants.SCENE_SCALE;
const DAY_S = 86400;

/** Search: a number finds that NORAD number; text ranks exact name > name starts with > a word starts with > contains. @returns {number} row index or -1 */
export function searchRows(rows, query) {
  const q = String(query == null ? '' : query).trim().toLowerCase();
  if (!q) return -1;
  if (/^\d+$/.test(q)) {
    const n = Number(q);
    for (let i = 0; i < rows.length; i++) if (rows[i][0] === n) return i;
    return -1;
  }
  let best = -1, bestScore = Infinity;
  for (let i = 0; i < rows.length; i++) {
    const name = String(rows[i][1]).toLowerCase();
    const at = name.indexOf(q);
    if (at < 0) continue;
    let rank;
    if (name === q) rank = 0;
    else if (at === 0) rank = 1;
    else if (/[\s(\-[/]/.test(name[at - 1])) rank = 2;
    else rank = 3;
    // class: the working / satellite objects before debris, then the shorter name, then the lower number (rows are sorted by NORAD)
    const kind = rows[i][2] === 3 || rows[i][2] === 4 || rows[i][2] === 2 ? 0 : 1;
    const score = rank * 1e6 + kind * 1e5 + name.length;
    if (score < bestScore) { bestScore = score; best = i; }
  }
  return best;
}

const defaultFetchJson = async (url) => {
  const res = await fetchData(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

export class RealSkyLayer {
  /**
   * @param {object} [deps] every one optional (headless tests inject stubs)
   * @param {object} [deps.scene] THREE.Scene (add / remove)
   * @param {function} [deps.getCamera] () => THREE.PerspectiveCamera
   * @param {function} [deps.getViewport] () => {w, h} CSS px of the game canvas
   * @param {function} [deps.fetchJson] (url) => Promise<object>; default: fetchData(url).json()
   * @param {function} [deps.dateMs] () => game date ms (SunStorms.dateMs); NaN before the first start
   * @param {object} [deps.clock] the game's shared GameClock (systems/GameDate.js); default: one of its own that reads `dateMs`
   * @param {function} [deps.isGlass] () => true on touch (bigger dots, bigger tap radius)
   * @param {function} [deps.pixelRatio] () => device pixel ratio
   * @param {function} [deps.now] () => monotonic ms
   * @param {object} [deps.card] RealSkyCard (show / hide / setObject / setNoMatch / setCredit)
   * @param {Document} [deps.document]
   * @param {number} [deps.rowsPerFrame]
   */
  constructor(deps = {}) {
    this._scene = deps.scene || null;
    this._getCamera = deps.getCamera || (() => null);
    this._getViewport = deps.getViewport || (() => ({ w: 1728, h: 1117 }));
    this._fetchJson = deps.fetchJson || defaultFetchJson;
    // data/highlights.json (the Famous list, countries): fetched beside sky.json with the game's own loader. A test that injects `fetchJson`
    // (it answers every url with the sky) gets no highlights unless it also injects `fetchHighlights`; a failed or missing file is null.
    this._fetchHighlights = deps.fetchHighlights || (deps.fetchJson ? null : defaultFetchJson);
    this._dateMs = deps.dateMs || (() => NaN);
    // The sky's clock is the game's ONE clock (systems/GameDate.js): main.js hands in the shared one, so the globe, the dots and the
    // readouts read the same date; headless tests get their own from `dateMs`.
    this._sharedClock = !!deps.clock;
    this._clock = deps.clock || new GameClock({ source: this._dateMs });
    this._isGlass = deps.isGlass || (() => false);
    this._pixelRatio = deps.pixelRatio || (() => (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    this._now = deps.now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this._card = deps.card || null;
    // Floor 4 "fly to a dot": onFlyTo(sceneDir) turns the globe to put that direction in the middle (main.js: cameraSystem.ladderTurnEarthDir).
    this._onFlyTo = typeof deps.onFlyTo === 'function' ? deps.onFlyTo : null;
    this._storage = deps.storage !== undefined ? deps.storage : (() => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (_) { return null; } })();
    this._hideCls = new Uint8Array(CLASS_NAMES.length);   // 1 = that kind is switched off (index = class number); read from storage now
    this._loadHiddenKinds();
    this._hideReal = this._hideCls;     // the player's saved ticks; `_hideCls` (what the draw reads) is swapped for an all-zero array while the opening dive shows every kind
    this._showAll = false;
    this._milOn = false;                // the "military" box inside Satellites is ticked (rings drawn); saved, off by default
    this._loadMilitary();
    this._hoverOrbitOn = true;          // the "orbit on hover" box under You (owner 12-01, DECISIONS §125 row 2); saved, on by default (§122 row 4)
    try { this._hoverOrbitOn = !(this._storage && this._storage.getItem(StorageKeys.HOVER_ORBIT) === '0'); } catch (_) { this._hoverOrbitOn = true; }
    this._mil = null;                   // Uint8Array(N): 1 = a military satellite row (data/sky.json `mil`); null when the data has no such field
    this._milGroups = [];               // [{size, pts, geo, idx}] one ring Points per ring size, built only while the box is ticked
    this._milTex = null;
    this._idxAttr = null;               // the draw index floor 4 uses while a kind is hidden (created once, reused)
    this._lastTap = null;               // the previous floor 4 touch tap that hit a dot: {i, x, y, t}
    // mouse hover (lane sky-look-1119): setCursor(css) sets the game canvas's cursor; the ring and label are DOM elements made on the first hover
    this._setCursor = typeof deps.setCursor === 'function' ? deps.setCursor : null;
    this._hover = -1;                   // row under the mouse, or -1
    this._hoverPtr = null;              // {x, y} last mouse position over the canvas (CSS px), or null
    this._hoverMoved = false;           // the pointer moved since the last hover pick
    this._hoverPickMs = -Infinity;
    this._hoverText = '';
    this._hoverRing = null;
    this._hoverLabel = null;
    this._hoverScr = { x: 0, y: 0 };    // scratch for _screenOf (no allocation per frame)
    this._hoverShown = { ring: false, label: false, rx: NaN, ry: NaN, lx: NaN, ly: NaN };   // last written ring / label state: a style is written only on change
    this._cursorOn = false;
    this._ringHover = -1;               // index in _grLines of the ring the mouse names (Sky 57 B6), or -1
    this._ringTap = null;               // {idx, x, y, ms}: the ring a tap named (a finger has no hover), until RING_TAP_MS or the next tap
    this._ringText = '';                // the named ring's two lines
    this._labelRingMode = false;        // the hover label is wearing its ring style (two lines, wider)
    // floor 4 look (lane sky-look-1121; DECISIONS §83 row 1: variant 'b' is the game's look on every host). Variant '0' = the old fixed-size
    // dots, the base scene built exactly as before; the other variants add Points beside it (one per dot size, one per lit size, one for rings) and hide the
    // original. Dev host only: `?look=<id>`, `window.__skyLook(id)`, `window.__skyLookStats()` switch it for comparing.
    const lookLoc = deps.location !== undefined ? deps.location : globalThis.location;
    this._lookWant = lookFromSearch(lookLoc);   // the variant to build when the data arrives (DEFAULT_LOOK 'b' on a public host)
    // Floor 4 glare balance (owner 2026-11-22, `?glare=b` on a dev host): every dot Points is drawn in the transparent queue, after Earth's clouds,
    // the atmosphere shell, the glint and the Sun (renderOrder 0 there). A plain (opaque-queue) Points is drawn BEFORE all of them whatever its
    // renderOrder, so those effects covered the smallest dots. The dots keep the depth test, so a dot behind Earth stays hidden.
    this._glareB = devGlareB(lookLoc);
    this._lookId = '0';
    this._lookData = null;              // buildLook() of the current variant (also made for '0' when a stat is asked)
    this._lookGlass = null;
    this._lookBaseCol = null;           // today's per-row colours (never changed)
    this._lookGroups = [];              // [{size, pts, geo, idx}] sorted by size, then the lit Points ({lit: true}, Sky 44), rings last
    this._lookRing = null;
    this._lookTex = null;
    this._lookTexs = [];                // the round-dot maps of the look's bigger Points
    const lookWin = deps.lookWindow !== undefined ? deps.lookWindow : (typeof window !== 'undefined' ? window : null);
    installSkyLookHooks(this, lookLoc, lookWin);
    if (this._card && this._card.setHandlers) {
      this._card.setHandlers({
        onSearch: (q) => this.search(q), onClose: () => this.select(-1),
        onToggleKind: (name) => this.setKindHidden(name, !this.isKindHidden(name)),
        isKindHidden: (name) => this.isKindHidden(name),
        isMilitary: () => this._milOn, onToggleMilitary: () => this.setMilitary(!this._milOn), hasMilitary: () => this.hasMilitary(),
        onFlyName: () => this.flySelected(),
      });
    }
    this._doc = deps.document !== undefined ? deps.document : (typeof document !== 'undefined' ? document : null);
    this._rowsPerFrame = deps.rowsPerFrame || ROWS_PER_FRAME;
    // Objects that draw made-up positions on floors 4-5 (ActiveSatellites' group): hidden while the layer shows, restored after.
    this._hideWhileActive = Array.isArray(deps.hideWhileActive) ? deps.hideWhileActive : [];
    this._hidden = null;                // [{obj, was}] while they are hidden
    this._loadPromise = null;

    this._floor = null;                 // 4 or 5 while a floor asks for the layer, else null
    this._loadState = 'idle';           // idle | loading | ready | failed
    this._fetchCount = 0;
    this._sky = null;                   // data/sky.json
    this._rows = [];
    this._prop = null;
    this._snapshotMs = NaN;
    this._pos = null;                   // Float32Array(3N): scene units, the Points' position attribute too (the DRAWN position: carried forward to now)
    this._base = null;                  // Float32Array(3N): position at the row's last exact refresh
    this._vel = null;                   // Float32Array(3N): velocity then, scene units per sky second
    this._acc = null;                   // Float32Array(3N): two-body acceleration then, scene units per sky second squared
    this._t0 = null;                    // Float64Array(N): sky time of that refresh
    this._lastT = null;                 // sky time of the last extrapolation
    this._cursor = 0;
    this._lastBatch = 0;
    this._points = null;
    this._geo = null;
    this._posAttr = null;
    this._hiPoints = null;
    this._orbitLine = null;
    this._hoverOrbit = null;            // Line2 of the hovered dot's orbit (Mac, floor 4; Sky 48 B3), made with the scene
    this._hoverOrbitRow = -1;           // the row it is filled for, or -1
    this._hoverOrbitMs = -Infinity;     // wall ms of its last fill
    this._selected = -1;
    this._globePick = null;             // the globe's pick while page 1 is open (null = none kept aside; -1 = she had none)
    this._lastOrbitMs = -Infinity;
    this._tmp = new Float64Array(3 * (ORBIT_SEGMENTS + 1));
    this._tmp3 = new Float64Array(3);
    this._tmpV = new Float64Array(3);

    // the clock
    // the clock lives in `this._clock` (the game's shared GameClock)

    // floor 5
    this._canvas = null;
    this._ctx = null;
    this._sx = null;
    this._sy = null;
    this._cls = null;                   // Uint8Array(N): class per row (0-5 the data's class, 6 = Starlink; floor 5 paints by class from it)
    this._starlink = 0;
    this._lastPaintMs = -Infinity;      // -Infinity = repaint at once (a show, a selection change)
    this._lastPaintKey = '';
    this._lastPaintT = NaN;
    this._lastVP = new Float64Array(16);
    this._painted5 = 0;

    this._vp = new THREE.Matrix4();
    this._inv = new THREE.Matrix4();
    this._gate = '';
    this._creditShown = '';

    // the shared highlight (Sky 23 lane H2; docs/research/2026-11-floor4-hook.md): see setHighlight
    this._baseColAttr = null;           // the colour attribute `_buildScene` made (today's palette, never written)
    this._lookColAttr = null;           // the colour attribute the current look's Points use (the base one, or the look's own)
    this._highlights = null;            // data/highlights.json, parsed, or null
    this._byNorad = null;               // Map norad -> row index (built at load)
    this._catalogue = null;
    this._hl = null;                    // the highlight now on (a normalised copy of what setHighlight got), or null
    this._hlListeners = [];
    this._hlMask = null;                // Uint8Array(N): 1 = lit
    this._hlLit = null;                 // Int32Array: the lit rows' indexes
    this._hlCol = null;                 // Float32Array(3N): the layer's OWN colour copy while a fade is drawn (the look's buffer is never written)
    this._hlAttr = null;                // its BufferAttribute (set on every dot Points while the fade shows)
    this._hlHide = null;                // Uint8Array(N) of the rows hidden from the dot buffer (hideBase), or null
    this._hlGroupIdx = null; this._hlGroupRgb = null; this._hlGroupHex = null;
    this._hlKindOpts = { kinds: null, groupKinds: null, starlinkCls: CLS_STARLINK };   // which kinds a group's colour may paint (`groupKinds`, a group's own `kinds` first; kinds null = Starlink only)
    this._hlShowMask = null;            // Uint8Array(N): 1 = a lit row drawn though its kind is hidden (`showHidden` on the highlight or a group), or null
    this._grGroup = null;               // THREE.Group of the group orbit rings (Sky 48 B2), made at the first ring set
    this._grLines = [];                 // the rings now drawn: { line, groupId, type, ... }
    this._grCache = new Map();          // group norads signature -> { t, res } (the ring rule's answer, GroupRings.ringRule)
    this._grLastMs = -Infinity;
    this._hlGrey = greyLinear();
    this._hlFaded = null;               // page 1: each kind's faded canvas colour
    this._hlOverlay = null;
    this._hlClock = null;               // { hold, skyMs } while a highlight owns the clock
    this._hlClockSumS = 0;              // sky seconds counted from `skyMs` since the override began
    this._hlClearPending = false;       // hide() left no floor: the highlight clears at the next frame unless a show() comes first
    this._hlNameRows = new Int32Array(0); this._hlNameText = [];
    this._hlSx = new Float32Array(0); this._hlSy = new Float32Array(0); this._hlWid = new Float32Array(0);
    this._hlBoxX = new Float32Array(0); this._hlBoxY = new Float32Array(0); this._hlBoxOk = new Uint8Array(0);
    this._hlSide = new Int8Array(0);    // the side each name's box used last frame (1 = left, -1 none)
    this._hlHold = new Uint8Array(0); this._hlSince = new Float64Array(0); this._hlSlideSide = new Int8Array(0);   // name hold and side slide (see _hlFrame)
    this._hlSlideT0 = new Float64Array(0); this._hlDrawDx = new Float32Array(0); this._hlDrawDy = new Float32Array(0);
    this._hlFromDx = new Float32Array(0); this._hlFromDy = new Float32Array(0);
    // names only while readable (§103 row 4): each name's pin speed on screen from its own motion, and whether it may show
    this._hlPrev = new Float32Array(0); this._hlPrevOk = new Uint8Array(0); this._hlSpd = new Float32Array(0);
    this._hlReadable = new Uint8Array(0); this._hlHidAt = new Float64Array(0); this._hlPlSx = new Float32Array(0); this._hlPlSy = new Float32Array(0);
    this._hlSpdT = -1;                  // wall ms of the last speed sample (-1 = none: off the globe or just built)
    // names of objects on one dot stack (Sky 42): each name's stack lead (-1 = not placeable this frame: off screen, behind Earth or too fast), its place in the stack, and per lead the member count, widest name and stack height
    this._hlLead = new Int32Array(0); this._hlOrd = new Int32Array(0); this._hlStN = new Int32Array(0);
    this._hlStW = new Float32Array(0); this._hlStH = new Float32Array(0); this._hlCx = new Float32Array(0); this._hlCy = new Float32Array(0);
    this._hlOff = { x: 0, y: 0 }; this._hlOff2 = { x: 0, y: 0 };
    this._hlRingSx = new Float32Array(RING_CAP); this._hlRingSy = new Float32Array(RING_CAP);
    this._hlLitBox = { n: 0, a: new Float32Array(4 * RING_CAP) };   // the name boxes and rings drawn this frame (x, y, w, h each), for the city names to keep clear of (`litBoxes`)
    this._hlRingEls = []; this._hlRingShown = [];     // pooled DOM rings and what each last showed {on, x, y, row}
    this._hlNameEls = []; this._hlNameShown = [];
    this._hlMoreEl = null; this._hlMoreShown = { on: false, x: NaN, y: NaN, text: '' };   // the "+N more" box and what it shows (Sky 48 B4)
    this._hlMoreN = 0; this._hlMoreOver = false; this._hlMoreXY = { x: 0, y: 0 };
    this._hlScr = { x: 0, y: 0 };
    this._keepOut = null;               // the side panel's box {x0, y0, x1, y1}, CSS px, or null
    this._hlColOn = false;              // true while the fade copy is the colour attribute of the dot Points
    this._hlOpts = null; this._hlPlace = null; this._hlDomOn = false;
  }

  /* ---------------------------------------------------------------- gates and loading */

  /** A floor (4 or 5) asks for the layer. The first call starts the one fetch of data/sky.json. */
  show(floor) {
    if (floor !== FLOOR_NAVCOM && floor !== FLOOR_SDA) return;
    // Page 1 (floor 5) opens with no card (Sky 20): the globe's pick is kept aside (`_globePick`) and the card starts empty.
    // It comes back when floor 4 takes the layer again, by any route (page 1 -> globe directly, or through page 2 / a trip),
    // and the page-1 pick is dropped then: the order of the two floors' calls is not guaranteed (page 1 -> globe runs
    // show(4) before hide(5), which then returns early).
    if (floor === FLOOR_SDA && this._floor !== FLOOR_SDA) {
      if (this._globePick === null) this._globePick = this._selected;
      if (this._selected >= 0) this.select(-1);
    }
    this._floor = floor;
    this._hlClearPending = false;       // a floor took the layer in the same frame as the old floor's hide(): the highlight stays
    if (floor === FLOOR_NAVCOM && this._globePick !== null) {
      const back = this._globePick;
      this._globePick = null;
      this.select(back);
    }
    if (this._loadState === 'idle' || this._loadState === 'failed') this._loadPromise = this._load();
    this._lastPaintMs = -Infinity;      // a re-show repaints floor 5 at once
    this._apply();
  }

  /** The floor that asked leaves; ignored when another floor has taken the layer since (activation order is not guaranteed). */
  hide(floor) {
    if (floor != null && this._floor !== floor) return;
    // Leaving page 1: the card is empty again (Sky 20).
    if (this._floor === FLOOR_SDA && this._selected >= 0) this.select(-1);
    this._floor = null;
    // E7: leaving with no floor taking the layer (floor 4 -> 3, page 1 -> page 2, a trip) ends the highlight. Globe <-> page 1 keeps it.
    // The game's order is not the same both ways: globe -> page 1 runs hide(4) BEFORE show(5) (LadderController._applyFloorContent), page 1 ->
    // globe runs show(4) before hide(5). So a hide that leaves no floor only marks the clear as pending; a show() of either floor cancels it,
    // and the next update() / tickClock() (both run every frame) clears it if no floor has taken the layer by then.
    if (this._hl) this._hlClearPending = true;
    this._apply();
  }

  /**
   * The open card's box on screen (CSS px {x0,y0,x1,y1}) for the chart to keep clear of, or null with no card on page 1 (Sky 20). Cached in
   * the card at its write moments: no layout read here.
   */
  cardBox() { return this._floor === FLOOR_SDA && this._card && typeof this._card.box === 'function' ? this._card.box() : null; }

  /** Floors 4-5 are showing the layer's slot: the layer draws (once loaded), in training too. */
  isActive() { return this._floor !== null; }

  floor() { return this._floor; }
  fetchCount() { return this._fetchCount; }
  loadState() { return this._loadState; }
  dotCount() { return this._rows.length; }
  /** Rows drawn as the Starlink kind (computed at load). */
  starlinkCount() { return this._starlink; }
  /** Rows of each kind now drawn (index = CLASS_NAMES index), hidden kinds included; for tests and probes. */
  kindCounts() { const out = new Array(CLASS_NAMES.length).fill(0); if (this._cls) for (let i = 0; i < this._cls.length; i++) out[this._cls[i]]++; return out; }
  rows() { return this._rows; }
  snapshotUtc() { return this._sky ? this._sky.snapshotUtc : null; }
  /** The catalogue for menus: `{ rows, fields, states, snapshotUtc, credit }` (`states` = the header's State codes, [] if the data has none), or null before the data has loaded. */
  catalogue() { return this._loadState === 'ready' ? this._catalogue : null; }
  /** Row index of a NORAD number, or -1 (also before the data has loaded). */
  rowOf(norad) { if (!this._byNorad) return -1; const i = this._byNorad.get(norad); return i === undefined ? -1 : i; }
  /** The parsed data/highlights.json, or null (not loaded, missing, or failed). */
  highlights() { return this._highlights; }
  selected() { return this._selected; }
  lastBatch() { return this._lastBatch; }
  propagator() { return this._prop; }
  /** The Points (floor 4) and the 2D canvas (floor 5), for the browser probe. */
  points() { return this._points; }
  canvas() { return this._canvas; }
  /** Number of dots the last floor-5 paint drew. */
  paintedCount() { return this._painted5; }

  /** Resolves when the load that a show() started has finished (tests, probes). */
  whenLoaded() { return this._loadPromise || Promise.resolve(); }

  async _load() {
    this._loadState = 'loading';
    this._fetchCount++;
    try {
      // data/highlights.json is fetched beside sky.json (in parallel); missing or failed = null, never an error
      const hlP = this._fetchHighlights
        ? Promise.resolve().then(() => this._fetchHighlights('data/highlights.json')).then((j) => (j && typeof j === 'object' && !Array.isArray(j) ? j : null), () => null)
        : Promise.resolve(null);
      const sky = await this._fetchJson('data/sky.json');
      if (!sky || !Array.isArray(sky.rows)) throw new Error('data/sky.json: no rows');
      this._highlights = await hlP;
      this._ingest(sky);
      this._loadState = 'ready';
      if (this._lookWant !== '0') { this._lookId = this._lookWant; this._lookBuild(); }   // 'b' by default, or a dev host `?look=<id>`; its _apply follows
      else if (this._milOn) this._milBuild();                                            // look '0' builds no Points of its own; the saved military box still draws its rings
      if (this._hl) this._hlBuild();     // a highlight set before the data arrived
      this._apply();
    } catch (err) {
      this._loadState = 'failed';
      this._apply();                    // the card says the data could not load; the game's own objects stay visible
      if (typeof console !== 'undefined') console.warn('[RealSkyLayer] data/sky.json not loaded:', err && err.message);
    }
  }

  _ingest(sky) {
    this._sky = sky;
    this._rows = sky.rows;
    this._snapshotMs = Date.parse(sky.snapshotUtc);
    this._prop = new SkyPropagator(sky.rows, sky.fields);
    const N = sky.rows.length;
    this._pos = new Float32Array(3 * N);
    this._base = new Float32Array(3 * N);
    this._vel = new Float32Array(3 * N);
    this._acc = new Float32Array(3 * N);
    this._t0 = new Float64Array(N);
    this._lastT = null;
    this._sx = new Float32Array(N).fill(NaN);
    this._sy = new Float32Array(N).fill(NaN);
    const col = new Float32Array(3 * N);
    this._cls = new Uint8Array(N);
    const c = new THREE.Color();
    const palette = CLASS_COLORS.map((h) => { c.setStyle(h); return [c.r, c.g, c.b]; });
    this._starlink = 0;
    for (let i = 0; i < N; i++) {
      const k = sky.rows[i][2];
      let ci = k >= 0 && k < CLS_STARLINK ? k : CLS_STARLINK - 1;   // an unknown class number draws as "unknown"
      if (isStarlinkRow(sky.rows[i])) { ci = CLS_STARLINK; this._starlink++; }   // computed here, not in the data: no rebuild, no DATA_VERSION change
      this._cls[i] = ci;
      const p = palette[ci];
      col[3 * i] = p[0]; col[3 * i + 1] = p[1]; col[3 * i + 2] = p[2];
    }
    const milAt = Array.isArray(sky.fields) ? sky.fields.indexOf('mil') : -1;   // a build with no `mil` field: no ring, no mark
    this._mil = null;
    if (milAt >= 0) { this._mil = new Uint8Array(N); for (let i = 0; i < N; i++) this._mil[i] = sky.rows[i][milAt] === 1 ? 1 : 0; }
    if (this._card && this._card.setStatusJoined) this._card.setStatusJoined(sky.statusJoined === true);
    this._byNorad = new Map();
    for (let i = 0; i < N; i++) this._byNorad.set(sky.rows[i][0], i);
    this._catalogue = { rows: sky.rows, fields: sky.fields, states: Array.isArray(sky.states) ? sky.states : [], snapshotUtc: sky.snapshotUtc, credit: sky.credit };
    this._buildScene(col);
    this._applyHiddenDraw();
    this.refreshAll();
    this._lookBaseCol = col;
  }

  _buildScene(col) {
    const geo = new THREE.BufferGeometry();
    this._posAttr = new THREE.BufferAttribute(this._pos, 3);
    this._posAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this._posAttr);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this._baseColAttr = geo.getAttribute('color');
    this._lookColAttr = this._baseColAttr;
    // The dots go through the composer's OutputPass (ACES) like the rest of the frame, so the colours in CLASS_COLORS are chosen for ACES
    // (see there); a material flag could not change that. Lane sky-look-1119.
    const mat = new THREE.PointsMaterial({ size: DOT_PX, sizeAttenuation: false, vertexColors: true, depthWrite: false, transparent: this._glareB });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;                       // positions move every frame; no bounding sphere to keep right
    pts.renderOrder = Constants.RENDER_ORDER.SPACECRAFT_TRANSPARENT;
    pts.visible = false;
    pts.name = 'real-sky-dots';
    this._geo = geo;
    this._points = pts;

    const hg = new THREE.BufferGeometry();
    hg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
    const hm = new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, color: 0xffffff, depthWrite: false, transparent: this._glareB });
    this._hiPoints = new THREE.Points(hg, hm);
    this._hiPoints.frustumCulled = false;
    this._hiPoints.renderOrder = Constants.RENDER_ORDER.SPACECRAFT_TRANSPARENT + 0.1;
    this._hiPoints.visible = false;
    this._hiPoints.name = 'real-sky-selected';

    // The ring is a fat line (Line2: a plain THREE.Line is 1 px in WebGL whatever its width, "visible but weak" on the Mac, "hard to see" on the iPad;
    // plan sky8). Kind colour, RING_PX / RING_PX_GLASS wide, over a dark edge RING_EDGE_PX wider (a second Line2 on the same points, a child so it
    // shows and hides with the ring) so it reads over Earth's bright land and cloud. Widths are in CSS px (the resolution is the CSS viewport).
    const lg = new LineGeometry();
    lg.setPositions(new Float32Array(3 * (ORBIT_SEGMENTS + 1)));
    this._orbitLine = new Line2(lg, new LineMaterial({ color: 0xffffff, linewidth: RING_PX, transparent: true, opacity: 1, depthWrite: false }));
    this._orbitLine.frustumCulled = false;
    this._orbitLine.renderOrder = Constants.RENDER_ORDER.SPACECRAFT_TRANSPARENT;
    this._orbitLine.visible = false;
    this._orbitLine.name = 'real-sky-orbit';
    this._orbitShadow = new Line2(lg, new LineMaterial({ color: 0x000000, linewidth: RING_PX + RING_EDGE_PX, transparent: true, opacity: 0.8, depthWrite: false }));
    this._orbitShadow.frustumCulled = false;
    this._orbitShadow.renderOrder = Constants.RENDER_ORDER.SPACECRAFT_TRANSPARENT - 0.1;
    this._orbitShadow.name = 'real-sky-orbit-shadow';
    this._orbitLine.add(this._orbitShadow);
    // the Mac hover orbit (Sky 48 B3): a second, fainter ring for the dot under the mouse, with its own geometry (the selected ring keeps its own)
    const hg2 = new LineGeometry();
    hg2.setPositions(new Float32Array(3 * (ORBIT_SEGMENTS + 1)));
    this._hoverOrbit = new Line2(hg2, new LineMaterial({ color: 0xffffff, linewidth: GROUP_RING_PX, transparent: true, opacity: HOVER_ORBIT_OPACITY, depthWrite: false }));
    this._hoverOrbit.frustumCulled = false;
    this._hoverOrbit.renderOrder = Constants.RENDER_ORDER.SPACECRAFT_TRANSPARENT - 0.05;
    this._hoverOrbit.visible = false;
    this._hoverOrbit.name = 'real-sky-hover-orbit';
    this._ringSize();

    if (this._scene && this._scene.add) {
      this._scene.add(this._points);
      this._scene.add(this._hiPoints);
      this._scene.add(this._orbitLine);
      this._scene.add(this._hoverOrbit);
    }
  }

  /**
   * Apply the gates to everything drawn: Points on floor 4, canvas on floor 5, card on both. The dots, the highlight and the hiding of
   * the game's own template satellites wait for the data (`ready`); the card shows when the data is ready or when the fetch failed
   * (then it says so, and the game's own objects stay visible).
   */
  _apply() {
    const on = this.isActive();
    const ready = this._loadState === 'ready';
    const failed = this._loadState === 'failed';
    const showSky = on && ready;
    const f4 = showSky && this._floor === FLOOR_NAVCOM;
    const f5 = showSky && this._floor === FLOOR_SDA;
    // opening dive (lane sky-dive-1118): the dots show while the dive flies, though no floor holds the layer (_floor is null)
    const diveDots = this._dive === true && ready && this._diveAlpha > 0;
    if (this._dive === true) this._diveMaterial(this.diveAlpha());   // the Points are built when the data arrives, possibly mid-dive
    if (this._points) {
      // a look variant draws its own Points on floor 4 instead; the opening dive always draws these plain dots (the look's Points carry no dive fade)
      this._points.visible = this._lookGroups.length === 0 ? (f4 || diveDots) : (diveDots && !f4);
      for (const g of this._lookGroups) g.pts.visible = f4;
      for (const g of this._milGroups) g.pts.visible = f4;
      this._points.material.size = this._isGlass() ? DOT_PX_GLASS : DOT_PX;   // 3 px on glass, 2 px with a mouse
      const sel = this._selected >= 0;
      this._hiPoints.visible = f4 && sel;
      this._orbitLine.visible = f4 && sel;
    }
    this._hoverOrbitShow();
    if (this._grGroup) this._grGroup.visible = f4;
    if (this._canvas) this._canvas.style.opacity = f5 ? '1' : '0';
    if (!f4 && !f5 && (this._hover >= 0 || this._cursorOn)) this.hoverClear();   // another floor, a menu, the opening dive: no hover
    if (!f4) { this._hlDomHide(); this._ringNameClear(); }   // rings and names belong to the globe
    if (this._card) {
      if (this._card.setLayout) this._card.setLayout(this._isGlass(), this._floor);
      if (this._card.setLoadFailed) this._card.setLoadFailed(on && failed);
      if (on && (ready || failed)) this._card.show(); else this._card.hide();
    }
    this._gate = `${on}|${this._loadState}`;
    if (showSky || (this._dive === true && ready)) {
      if (!this._hidden) {
        this._hidden = this._hideWhileActive.map((obj) => ({ obj, was: obj.visible }));
        for (const h of this._hidden) h.obj.visible = false;
      }
    } else if (this._hidden) {
      for (const h of this._hidden) h.obj.visible = h.was;
      this._hidden = null;
    }
  }

  /* ---------------------------------------------------------------- the clock */

  /**
   * Game seconds that ran this frame (the world clock, held and warped as the game holds and warps it). Called every frame from the
   * game loop, on every floor. With the shared clock (main.js) the game loop ticks that clock itself (`gameClock.tick`), so here it
   * only runs a highlight's own clock and the clear that hide() left pending; a headless layer with its own clock ticks it here.
   */
  tickClock(dtWorldS) {
    if (!this._sharedClock) this._clock.tick(dtWorldS);
    this._hlRunPendingClear();
    // a highlight's own clock runs from its date, unless `clock.hold` froze it (the live clock never stops)
    const ov = this._hlClock;
    if (ov && !ov.hold && ov.skyMs !== undefined && dtWorldS > 0 && Number.isFinite(dtWorldS)) this._hlClockSumS += dtWorldS;
  }

  /** The clear that hide() left pending runs now when no floor has taken the layer since. */
  _hlRunPendingClear() {
    if (!this._hlClearPending) return;
    this._hlClearPending = false;
    if (this._floor === null) this.clearHighlight();
  }

  /**
   * The sky clock without any highlight override, ms. With the game's shared clock it is always the clock's `dateMs()` (in training
   * 1-3, with no game date, the real time the clock stamped + the world seconds), the same value the globe turns to, so every dot sits
   * over its own ground. Only a headless layer with its own clock and no date falls back to the snapshot + the seconds.
   */
  _liveSkyMs() {
    const d = this._clock.dateMs();
    if (Number.isFinite(d) && (this._sharedClock || Number.isFinite(this._clock.baseMs()))) return d;
    return this._snapshotMs + this._clock.sinceDateS() * 1000;
  }

  /** Game seconds since `dateMs()` last changed. */
  sinceDateS() { return this._clock.sinceDateS(); }

  /** Sky time as seconds after the snapshot: `skyDateMs()` counted from the snapshot. */
  skySeconds() {
    return (this.skyDateMs() - this._snapshotMs) / 1000;
  }

  /**
   * The sky's clock as a date, ms: a highlight's own clock while one owns it, else the live clock (`_liveSkyMs`). The real Moon on
   * floors 4-5 (SunLight) reads it so it is where the dots' own clock says. The globe turns on the game clock only: a highlight that
   * sets its own date (none does yet; a crash replay would) moves the dots off their ground unless it also turns the globe or the dots.
   */
  skyDateMs() {
    if (this._hlClock && this._hlClock.skyMs !== undefined) return this._hlClock.skyMs + this._hlClockSumS * 1000;
    return this._liveSkyMs();
  }

  /** The credit line; after a year the snapshot is called old. Without the CelesTrak status join it does not claim "Working / not working: CelesTrak." */
  creditLine() {
    if (!this._sky) return '';
    let credit = this._sky.credit;
    if (this._sky.statusJoined !== true) credit = credit.replace(/\s*Working \/ not working: CelesTrak\.?/, '');
    const days = Math.floor(this.skySeconds() / DAY_S);
    return days > 365 ? `${credit} Snapshot ${days} days old.` : credit;
  }

  /* ---------------------------------------------------------------- per frame */

  /** One frame: propagate the row budget, move the highlight, repaint floor 5 when due. No-op while the layer is off. */
  update() {
    this._hlRunPendingClear();
    const on = this.isActive();
    // the load never depends on the moment the floor was entered: a floor with the layer and nothing loaded starts it here
    if (on && this._loadState === 'idle') this._loadPromise = this._load();
    if (`${on}|${this._loadState}` !== this._gate) this._apply();
    if (this._card && this._card.setLayout) this._card.setLayout(this._isGlass(), this._floor);   // a first touch / a floor change moves the panel clear of Earth
    if (this._points) { const s = this._isGlass() ? DOT_PX_GLASS : DOT_PX; if (this._points.material.size !== s) this._points.material.size = s; }
    if (this._lookData && this._isGlass() !== this._lookGlass) this._lookBuild();   // the mouse / touch sizes differ
    this._ringSize();
    if (!on || this._loadState !== 'ready') { this._lastBatch = 0; return; }
    const t = this.skySeconds();
    this._propagateBatch(t);
    const credit = this.creditLine();
    if (credit !== this._creditShown) { this._creditShown = credit; if (this._card && this._card.setCredit) this._card.setCredit(credit); }
    if (this._selected >= 0) this._moveSelection(t);
    if (this._floor === FLOOR_SDA) this._paint5(t);
    if (this._hl) this._hlFrame(t);
    if (this._grLines.length) this._ringsTick(t);
    if (this._ringTap && this._now() - this._ringTap.ms > RING_TAP_MS) this._ringNameClear();
    this._hoverTick();
  }

  /**
   * One batch of rows is propagated exactly (position, velocity, gravity at that moment, and the sky time); then EVERY row is drawn at
   * its stored state carried forward to now, in one pass (`_extrapolate`). Without that, a row only moved when its batch came round
   * (every 9 frames) and a dot jumped tens of px at the floor's 200x clock (lane sky-smooth-1118).
   */
  _propagateBatch(t) {
    const N = this._rows.length;
    // the budget grows with the clock so no row is ever more than MAX_AGE_S sky seconds old (the carry-forward error grows with its cube)
    const dtT = this._lastT === null ? 0 : Math.abs(t - this._lastT);
    const jump = dtT > JUMP_S;                       // a clock jump (a trip landed, the date changed): every stored state is too old to carry forward
    const n = jump ? Math.min(N, this._rowsPerFrame) : Math.min(N, Math.max(this._rowsPerFrame, Math.ceil(N * dtT / MAX_AGE_S)));
    let c = this._cursor;
    let left = n;
    if (jump) { this.refreshAll(); left = 0; }
    while (left > 0) {
      const take = Math.min(left, N - c);
      this._propagateRange(c, c + take, t);
      left -= take;
      c = (c + take) % N;
    }
    this._cursor = c;
    this._lastBatch = n;
    this._extrapolate(t);
  }

  /** Propagate rows [from, to) exactly at sky time t and store their state for `_extrapolate`. */
  _propagateRange(from, to, t) {
    const prop = this._prop, base = this._base, vel = this._vel, acc = this._acc, t0 = this._t0;
    const p = this._tmp3, v = this._tmpV, S = Constants.SCENE_SCALE, GM = WGS72.MU * S;
    for (let i = from; i < to; i++) {
      prop.positionVelocityInto(i, t, p, 0, v, 0);
      const k = 3 * i;
      const r2 = p[0] * p[0] + p[1] * p[1] + p[2] * p[2];
      const g = -GM / (r2 * Math.sqrt(r2));              // two-body pull: acceleration = (km position) * g, already in scene units
      base[k] = p[0] * S; base[k + 1] = p[1] * S; base[k + 2] = p[2] * S;
      vel[k] = v[0] * S; vel[k + 1] = v[1] * S; vel[k + 2] = v[2] * S;
      acc[k] = p[0] * g; acc[k + 1] = p[1] * g; acc[k + 2] = p[2] * g;
      t0[i] = t;
    }
  }

  /**
   * Draw every row at `base + vel*dt + acc*dt^2/2` (dt = sky seconds since its refresh) and upload the buffer once. A paused clock keeps
   * dt, so the dots stand still. Measured error against a fresh propagation: about 0.05 km at 30 sky-s (the 9-frame cycle at 200x).
   */
  _extrapolate(t) {
    const N = this._rows.length, pos = this._pos, base = this._base, vel = this._vel, acc = this._acc, t0 = this._t0;
    for (let i = 0; i < N; i++) {
      const dt = t - t0[i], h = 0.5 * dt * dt, k = 3 * i;
      pos[k] = base[k] + vel[k] * dt + acc[k] * h;
      pos[k + 1] = base[k + 1] + vel[k + 1] * dt + acc[k + 1] * h;
      pos[k + 2] = base[k + 2] + vel[k + 2] * dt + acc[k + 2] * h;
    }
    this._lastT = t;
    this._posAttr.clearUpdateRanges();
    this._posAttr.needsUpdate = true;
  }

  /** Every row now (first load, and tests). */
  refreshAll() {
    if (!this._prop) return;
    const t = this.skySeconds();
    this._propagateRange(0, this._rows.length, t);
    this._extrapolate(t);
  }

  /** Scene-unit position of row i as of the last propagation. @returns {{x:number,y:number,z:number}} */
  positionOf(i) { return { x: this._pos[3 * i], y: this._pos[3 * i + 1], z: this._pos[3 * i + 2] }; }

  /** Exact (not budgeted) position and orbit ring of the selected row. */
  _moveSelection(t) {
    const i = this._selected, S = Constants.SCENE_SCALE, o = this._tmp3;
    this._prop.positionInto(i, t, o, 0);
    const a = this._hiPoints.geometry.attributes.position;
    a.array[0] = o[0] * S; a.array[1] = o[1] * S; a.array[2] = o[2] * S;
    a.needsUpdate = true;
    const now = this._now();
    if (now - this._lastOrbitMs >= ORBIT_REFRESH_MS) { this._lastOrbitMs = now; this._fillOrbit(t); }
  }

  /** Ring width (3 px mouse, 4 px glass; the dark edge 2 px wider) and the line material's resolution = the CSS viewport; cheap, called each frame. */
  _ringSize() {
    if (!this._orbitLine) return;
    const v = this._getViewport(), w = Math.max(1, v.w || 1), h = Math.max(1, v.h || 1);
    const rs = this._orbitLine.material.resolution;   // LineMaterial copies what it is given: set each material's own Vector2
    if (rs.x !== w || rs.y !== h) { rs.set(w, h); this._orbitShadow.material.resolution.set(w, h); }
    const px = this._isGlass() ? RING_PX_GLASS : RING_PX;
    if (this._orbitLine.material.linewidth !== px) {
      this._orbitLine.material.linewidth = px;
      this._orbitShadow.material.linewidth = px + RING_EDGE_PX;
    }
    if (this._hoverOrbit) {                            // the hover orbit: same resolution and width as the group rings
      const hm = this._hoverOrbit.material, hpx = this._isGlass() ? GROUP_RING_PX_GLASS : GROUP_RING_PX;
      if (hm.resolution.x !== w || hm.resolution.y !== h) hm.resolution.set(w, h);
      if (hm.linewidth !== hpx) hm.linewidth = hpx;
    }
    if (this._grLines.length) {                        // the group rings: the same resolution, 1.5 px mouse / 2 px glass
      const gpx = this._isGlass() ? GROUP_RING_PX_GLASS : GROUP_RING_PX;
      const named = this._ringNamedIndex();
      for (let k = 0; k < this._grLines.length; k++) {
        const m = this._grLines[k].line.material, want = k === named ? gpx * RING_NAMED_WIDTH : gpx;
        if (m.resolution.x !== w || m.resolution.y !== h) m.resolution.set(w, h);
        if (m.linewidth !== want) m.linewidth = want;
      }
    }
  }

  _fillOrbit(t) {
    const i = this._selected, S = Constants.SCENE_SCALE;
    this._prop.orbitLineInto(i, t, ORBIT_SEGMENTS, this._tmp);
    // Fat-line geometry: one instance per segment, [start xyz, end xyz] interleaved; rewritten in place (no per-refresh allocation).
    const buf = this._orbitLine.geometry.attributes.instanceStart.data, arr = buf.array, tmp = this._tmp;
    for (let k = 0; k < ORBIT_SEGMENTS; k++) {
      for (let c = 0; c < 6; c++) arr[6 * k + c] = tmp[3 * k + c] * S;
    }
    buf.needsUpdate = true;
    // The ring wears the dot's own kind colour at full strength (plan sky-trio-1118 T1: the old 0.85 white ring was faint over Earth's bright land and cloud).
    this._orbitLine.material.color.set(CLASS_COLORS[this._cls[i]] || '#ffffff');
    this._orbitLine.material.opacity = 1;
  }

  /**
   * The Mac hover orbit (Sky 48 B3): shown for the hovered dot (not the selected one, which has its own ring) on floor 4, in its kind colour; filled when the
   * hover changes and again every ORBIT_REFRESH_MS while shown; hidden when the hover clears (a touch, another floor, the mouse leaving) or the "orbit on hover"
   * box is unticked (§125 row 2). Cheap when nothing changed.
   */
  _hoverOrbitShow() {
    const o = this._hoverOrbit;
    if (!o) return;
    const i = this._hover;
    const on = this._hoverOrbitOn && i >= 0 && i !== this._selected && !!this._prop && !!this._cls && this._floor === FLOOR_NAVCOM && this.isActive() && this._loadState === 'ready' && this._dive !== true;
    if (!on) { o.visible = false; this._hoverOrbitRow = -1; return; }
    const now = this._now();
    if (this._hoverOrbitRow !== i || now - this._hoverOrbitMs >= ORBIT_REFRESH_MS) {
      this._hoverOrbitRow = i; this._hoverOrbitMs = now;
      const S = Constants.SCENE_SCALE, tmp = this._tmp;
      this._prop.orbitLineInto(i, this.skySeconds(), ORBIT_SEGMENTS, tmp);
      const buf = o.geometry.attributes.instanceStart.data, arr = buf.array;
      for (let k = 0; k < ORBIT_SEGMENTS; k++) for (let c = 0; c < 6; c++) arr[6 * k + c] = tmp[3 * k + c] * S;
      buf.needsUpdate = true;
      o.material.color.set(CLASS_COLORS[this._cls[i]] || '#ffffff');
    }
    o.visible = true;
  }

  /* ---------------------------------------------------------------- floor 5 canvas */

  _build5() {
    if (this._canvas || !this._doc || !this._doc.body) return;
    const canvas = this._doc.createElement('canvas');
    canvas.id = 'ladder-real-sky';
    // z-index 34: just above the SdaChart canvas (33); the card (z 35+) sits over both.
    canvas.style.cssText = ['position:absolute', 'left:0', 'top:0', 'width:100%', 'height:100%', 'pointer-events:none',
      'z-index:34', `opacity:${this._floor === FLOOR_SDA && this.isActive() ? 1 : 0}`, 'transition:opacity 0.3s'].join(';');
    this._doc.body.appendChild(canvas);
    this._canvas = canvas;
    this._ctx = canvas.getContext ? canvas.getContext('2d') : null;
  }

  /** The projection of the camera as a flat matrix (row-major access via .elements, column-major storage) or null. */
  _viewProj() {
    const cam = this._getCamera();
    if (!cam) return null;
    cam.updateMatrixWorld();
    this._inv.copy(cam.matrixWorld).invert();
    this._vp.multiplyMatrices(cam.projectionMatrix, this._inv);
    return cam;
  }

  _paint5(t) {
    if (!this._canvas) this._build5();
    const g = this._ctx;
    if (!g) return;
    const vpSize = this._getViewport();
    const W = vpSize.w, H = vpSize.h;
    const key = `${W}x${H}|${this._selected}|${chartTextVersion()}`;   // the chart's text moved or repainted: clear its boxes again
    if (!this._viewProj()) return;
    // every drawn frame, from the carried-forward positions; but not while nothing moved (paused clock, still camera, same selection)
    const el = this._vp.elements, last = this._lastVP;
    let same = key === this._lastPaintKey && t === this._lastPaintT && this._lastPaintMs !== -Infinity;
    for (let k = 0; same && k < 16; k++) if (el[k] !== last[k]) same = false;
    if (same) return;
    for (let k = 0; k < 16; k++) last[k] = el[k];
    this._lastPaintKey = key;
    this._lastPaintT = t;
    this._lastPaintMs = this._now();

    const dpr = this._pixelRatio();
    const cw = Math.round(W * dpr), ch = Math.round(H * dpr);
    if (this._canvas.width !== cw || this._canvas.height !== ch) { this._canvas.width = cw; this._canvas.height = ch; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);

    // No per-row allocation: the projection is inlined, screen points go into the preallocated _sx / _sy, and each class is painted
    // by a pass over the preallocated class array (6 cheap passes, no arrays built, nothing grown by push).
    const m = this._vp.elements;
    const m0 = m[0], m1 = m[1], m3 = m[3], m4 = m[4], m5 = m[5], m7 = m[7], m8 = m[8], m9 = m[9], m11 = m[11], m12 = m[12], m13 = m[13], m15 = m[15];
    const map = meoRadialMap({ wPx: W, hPx: H });
    const cx = W / 2, cy = H / 2;
    const px = this._isGlass() ? DOT_PX_GLASS : DOT_PX;
    const half = px / 2;
    const pos = this._pos, N = this._rows.length, sx = this._sx, sy = this._sy, cls = this._cls, hide = this._hideCls, sel = this._selected;
    const hh = this._hlHide;
    const hlc = this._hl && this._hlMask && this._hlFaded && (this._hl.stage === 'chart' || this._hl.stage === 'both') ? this._hl : null;
    sx.fill(NaN); sy.fill(NaN);
    const w0 = m15;                                    // Earth's centre is the origin: clip w = m15
    if (!(w0 > 1e-9)) { this._painted5 = 0; return; }
    const c0x = (m12 / w0 * 0.5 + 0.5) * W, c0y = (-m13 / w0 * 0.5 + 0.5) * H;
    const rEarthU = Constants.EARTH_RADIUS, geoPx = map.geoPx;
    for (let i = 0; i < N; i++) {
      if (hide[cls[i]] === 1 && i !== sel) continue;   // a switched-off kind is neither painted nor pickable (only a search's pick keeps its ring)
      if (hh !== null && hh[i] === 1) continue;        // a highlight's own overlay draws this row (hideBase)
      const x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
      const w = m3 * x + m7 * y + m11 * z + m15;
      if (!(w > 1e-9)) continue;                       // behind the camera
      let dx = ((m0 * x + m4 * y + m8 * z + m12) / w * 0.5 + 0.5) * W - c0x;
      let dy = (-(m1 * x + m5 * y + m9 * z + m13) / w * 0.5 + 0.5) * H - c0y;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-6) { dx = 1; dy = 0; } else { dx /= len; dy /= len; }
      const altKm = Math.max(0, Math.sqrt(x * x + y * y + z * z) - rEarthU) * KM_PER_UNIT;
      const r = Math.min(radiusPxForAltKm(map, altKm), geoPx);   // above the GEO ring: on the ring (the chart's edge)
      sx[i] = cx + dx * r; sy[i] = cy + dy * r;
    }
    let n = 0;
    // Starlink first, so its dim dots lie under every other kind's (draw order = painting order here).
    if (hlc === null) {
      for (let o = 0; o < CLASS_COLORS.length; o++) {
        const c = (o + CLS_STARLINK) % CLASS_COLORS.length;
        if (hide[c] === 1) continue;
        g.fillStyle = CLASS_COLORS[c];
        for (let i = 0; i < N; i++) {
          if (cls[i] !== c || sx[i] !== sx[i]) continue;   // sx[i] !== sx[i]: NaN, not painted
          g.fillRect(sx[i] - half, sy[i] - half, px, px);
          n++;
        }
      }
    } else {
      // A highlight (E4): every row is still drawn once, Starlink first inside each pass; the faded rows go first in their faded colour, the
      // lit rows (and the selected one) last in the kind's own colour (a group's colour on the kinds the highlight's `groupKinds` allows, Starlink only by default), so a lit dot is never under a faded one.
      const mask = this._hlMask, gi = this._hlGroupIdx, gh = this._hlGroupHex, kopts = this._hlKindOpts;
      for (let pass = 0; pass < 2; pass++) {
        for (let o = 0; o < CLASS_COLORS.length; o++) {
          const c = (o + CLS_STARLINK) % CLASS_COLORS.length;
          if (hide[c] === 1) continue;
          const own = pass === 0 ? this._hlFaded[c] : CLASS_COLORS[c];
          g.fillStyle = own;
          let cur = own;
          for (let i = 0; i < N; i++) {
            if (cls[i] !== c || sx[i] !== sx[i]) continue;
            const lit = mask[i] === 1 || i === sel;
            if (lit !== (pass === 1)) continue;
            if (pass === 1 && gi !== null) {   // a group's colour on its lit rows of the kinds it may paint (each group's own `kinds`, Sky 48 B1)
              const want = gi[i] >= 0 && gh[gi[i]] && groupKindOn(kopts, c, gi[i]) ? gh[gi[i]] : own;
              if (want !== cur) { g.fillStyle = want; cur = want; }
            }
            g.fillRect(sx[i] - half, sy[i] - half, px, px);
            n++;
          }
        }
      }
    }
    this._painted5 = n;
    // The chart's own text (ring labels, tag, bottom lines, strip title) is on the canvas UNDER this one: wipe the dots out of each
    // string's box, 3 px of margin, so every label reads (lane fix F1, 2026-11-18; the dense LEO shells covered the top labels).
    for (const b of chartTextBoxes()) g.clearRect(b.x - 3, b.y - 3, b.w + 6, b.h + 6);
    const s = this._selected;
    if (s >= 0 && Number.isFinite(sx[s])) {
      g.strokeStyle = '#ffffff';
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(sx[s], sy[s], 7, 0, Math.PI * 2);
      g.stroke();
    }
  }

  /** Screen point (CSS px) a row was last painted at on floor 5, or null. */
  paintedPoint(i) { return this._sx && Number.isFinite(this._sx[i]) ? { x: this._sx[i], y: this._sy[i] } : null; }

  /** The radius (CSS px from the screen centre) floor 5 gives an object at this height, through the chart's own map. */
  radiusPxFor(altKm) {
    const v = this._getViewport();
    return radiusPxForAltKm(meoRadialMap({ wPx: v.w, hPx: v.h }), altKm);
  }

  /* ---------------------------------------------------------------- pick, select, search */

  /**
   * The nearest painted dot to a tap (CSS px) inside the tap radius, or -1. Floor 5: the dots as last painted. Floor 4: the dots as the
   * camera sees them now, those behind Earth excluded (they are not painted).
   * @param {number} x @param {number} y @param {{glass?: boolean}} [opts]
   * @returns {number} row index or -1
   */
  pick(x, y, opts = {}) {
    if (!this.isActive() || this._loadState !== 'ready') return -1;
    const glass = opts.glass !== undefined ? opts.glass : this._isGlass();
    const R = glass ? PICK_PX_GLASS : PICK_PX;
    return this._floor === FLOOR_SDA ? this._pick5(x, y, R) : this._pick4(x, y, R);
  }

  _pick5(x, y, R) {
    const sx = this._sx, sy = this._sy, hide = this._hideCls, cls = this._cls;
    let best = -1, bd = R * R;
    for (let i = 0; i < sx.length; i++) {
      const dx = sx[i] - x, dy = sy[i] - y;          // NaN (unpainted) compares false
      const d = dx * dx + dy * dy;
      if (d <= bd && hide[cls[i]] !== 1) { bd = d; best = i; }
    }
    return best;
  }

  _pick4(x, y, R) {
    const cam = this._viewProj();
    if (!cam) return -1;
    const v = this._getViewport(), W = v.w, H = v.h;
    const m = this._vp.elements;
    const cp = cam.position;
    const pos = this._pos, N = this._rows.length, RE = Constants.EARTH_RADIUS, hide = this._hideCls, cls = this._cls;
    let best = -1, bd = R * R;
    const hh = this._hlHide;
    // look: a dot bigger than today's is hit anywhere on its extra size (the pick radius grows by its radius beyond today's dot; inside that, the
    // nearer centre wins); a dot of today's size picks exactly as before (centre distance). null = no look
    const lp = this._lookData && this._lookData.id !== '0' ? this._lookData.px : null;
    const lb = this._lookGlass ? DOT_PX_GLASS : DOT_PX;
    const lm = lp !== null ? this._hlGlobeMask() : null, litPx = lm !== null && this._litLook() ? this._litPx() : 0;   // `litLook`: a lit dot is hit on its lit size
    for (let i = 0; i < N; i++) {
      if (hide[cls[i]] === 1 && !this._shownAt(i)) continue;   // a switched-off kind is not drawn, so it is not pickable (a lit row of a Starlink layer is: `showHidden`)
      if (hh !== null && hh[i] === 1) continue;        // nor is a row a highlight's overlay draws instead (hideBase)
      const px = pos[3 * i], py = pos[3 * i + 1], pz = pos[3 * i + 2];
      const w = m[3] * px + m[7] * py + m[11] * pz + m[15];
      if (!(w > 1e-9)) continue;
      const sx = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w * 0.5 + 0.5) * W;
      const sy = (-(m[1] * px + m[5] * py + m[9] * pz + m[13]) / w * 0.5 + 0.5) * H;
      const dx = sx - x, dy = sy - y;
      let d = dx * dx + dy * dy;
      if (lp !== null) {
        const sz = litPx > 0 && lm[i] === 1 ? Math.max(lp[i], litPx) : lp[i];
        if (sz > lb) { const e = Math.sqrt(d) - (sz - lb) * 0.5; d = e > 0 ? e * e : d * 1e-6; }
      }
      if (d > bd) continue;
      // behind Earth? the camera-to-dot segment enters the sphere before it reaches the dot
      const ex = px - cp.x, ey = py - cp.y, ez = pz - cp.z;
      const a = ex * ex + ey * ey + ez * ez;
      const b = cp.x * ex + cp.y * ey + cp.z * ez;
      const c = cp.x * cp.x + cp.y * cp.y + cp.z * cp.z - RE * RE;
      const disc = b * b - a * c;
      if (disc > 0) {
        const t1 = (-b - Math.sqrt(disc)) / a;
        if (t1 > 0 && t1 < 1) continue;
      }
      bd = d; best = i;
    }
    return best;
  }

  /** The card's content for row i (strings). */
  describe(i) {
    if (i < 0 || !this._prop) return null;
    const g = this._sky.gcatNames;
    const f = cardFields(this._rows[i], this._prop.heightsKm(i), this._sky.snapshotUtc, g ? g[this._rows[i][0]] : undefined);
    if (this._cls && this._cls[i] === CLS_STARLINK) f.cls = CLS_STARLINK;   // the card's dot wears the Starlink colour; its kind line still says "working satellite"
    const norad = this._rows[i][0];
    f.name = displayName(this._highlights, norad, f.name);   // data/highlights.json `names` (58016 "T2V" -> "THEOS-2"); the hover label uses it too
    const story = famousStory(this._highlights, norad, f.name);   // a Famous object's line, shown on its card whether or not a highlight is on
    if (story) f.story = story;
    const short = famousShort(this._highlights, norad);   // its short name ("ISS", "Hubble") becomes the card's title; f.name stays the catalogue name (the title's hover)
    if (short) f.short = short;
    const stAt = Array.isArray(this._sky.fields) ? this._sky.fields.indexOf('state') : -1;   // the owner's country (a GCAT State code); by name, never by position
    const st = stAt >= 0 && Array.isArray(this._sky.states) ? this._sky.states[this._rows[i][stAt]] : '';
    const flag = countryFlag(st);   // the eight big owners only (DECISIONS §114 row 5); -1, '' and every other code: none
    if (flag) f.flag = flag;
    return f;
  }

  /** Open the card on row i (or close with -1), highlight its dot, draw its orbit (floor 4). */
  select(i) {
    const was = this._selected;
    this._selected = i >= 0 && i < this._rows.length ? i : -1;
    if (this._hlCol && was !== this._selected) { this._hlRow(was); this._hlRow(this._selected); }   // the selected row is drawn in its own colour
    // the open object's dot is always drawn (Sky 33 review (b)): when the kind of the object just left or just opened is hidden in the key,
    // the index buffers are rebuilt (they change only here and on a key box / highlight change; every other dot of that kind stays hidden)
    if (was !== this._selected && this._cls) {
      const hid = (k) => k >= 0 && !this._shownAt(k);
      if (hid(was) || hid(this._selected)) { this._applyHiddenDraw(); this._lookReindex(); }
    }
    if (this._card) this._card.setObject(this._selected >= 0 ? this.describe(this._selected) : null);
    if (this._selected >= 0) {
      this._lastOrbitMs = -Infinity;
      const t = this.skySeconds();
      this._moveSelection(t);
    }
    this._lastPaintMs = -Infinity;
    this._apply();
    return this._selected;
  }

  /**
   * Tap resolver: pick, and open the card when a dot was hit. On floor 4 with a finger, a second tap on the same dot within
   * DOUBLE_TAP_MS and DOUBLE_TAP_PX also turns the globe to it (a mouse's double-click comes through `flyAt`).
   * @returns {boolean} true when a dot was hit (the tap is used)
   */
  tap(x, y, opts) {
    const i = this.pick(x, y, opts);
    if (i < 0) {
      this._lastTap = null;
      // not on a dot: a ring under the tap is named (a finger has no hover; a mouse click on a ring keeps its name too) and drawn thicker for RING_TAP_MS
      const glass = opts && opts.glass !== undefined ? opts.glass : this._isGlass();
      const k = this._ringAt(x, y, glass ? RING_HIT_PX_GLASS : RING_HIT_PX);
      if (k >= 0) {
        this._ringTap = { idx: k, x, y, ms: this._now() };
        this._ringShowText(k);
        this._cursorSync();
        this._placeHover();
        return true;
      }
      if (this._ringTap) this._ringNameClear();   // a tap elsewhere puts the name away
      return false;
    }
    this._ringNameClear();
    this.select(i);
    if (this._card && this._card.clearSearch) this._card.clearSearch();
    if (this._floor === FLOOR_NAVCOM && !(opts && opts.mouse)) {
      const now = this._now(), lt = this._lastTap;
      if (lt && lt.i === i && now - lt.t <= DOUBLE_TAP_MS && Math.hypot(x - lt.x, y - lt.y) <= DOUBLE_TAP_PX) {
        this._lastTap = null;
        this.flyTo(i);
      } else this._lastTap = { i, x, y, t: now };
    }
    return true;
  }

  /** A mouse double-click at (x, y): select the dot there (as a tap does) and, on floor 4, turn the globe to it. @returns {boolean} true when a dot was hit */
  flyAt(x, y, opts) {
    const i = this.pick(x, y, opts);
    if (i < 0) return false;
    this.select(i);
    if (this._card && this._card.clearSearch) this._card.clearSearch();
    this.flyTo(i);
    return true;
  }

  /** Floor 4 only: turn the globe so row i sits in the middle of the view (onFlyTo gets the scene direction from Earth's centre). @returns {boolean} true when a turn started */
  flyTo(i) {
    if (this._floor !== FLOOR_NAVCOM || !this._onFlyTo || !this._pos || !(i >= 0 && i < this._rows.length)) return false;
    return !!this._onFlyTo({ x: this._pos[3 * i], y: this._pos[3 * i + 1], z: this._pos[3 * i + 2] });
  }

  /** Turn the globe to the card's object (a double-click or double-tap on its name). */
  flySelected() { return this._selected >= 0 ? this.flyTo(this._selected) : false; }

  /* ---------------------------------------------------------------- mouse hover (lane sky-look-1119; owner 2026-11-19: "some mouse hover clue ... to show the dot is select, can click") */

  /**
   * The mouse moved over the game canvas (main.js calls this from the canvas's `pointermove`). Remembers the spot only; the pick runs in
   * `update()` (`_hoverTick`), at most once per frame. Anything but a plain mouse move (touch or pen, a button held = a drag) clears the hover.
   * @param {number} x CSS px @param {number} y @param {{mouse?: boolean, buttons?: number}} [opts]
   */
  hoverMove(x, y, opts) {
    if (!opts || opts.mouse !== true || opts.buttons) { this.hoverClear(); return; }
    this._hoverPtr = { x, y };
    this._hoverMoved = true;
  }

  /** The mouse left the canvas, a drag began, or the layer went off: no ring, no label, the normal cursor. */
  hoverClear() {
    this._hoverPtr = null;
    this._hoverMoved = false;
    this._setRingHover(-1);
    this._setHover(-1);
  }

  /** The row under the mouse now, or -1 (probes and tests). */
  hoverIndex() { return this._hover; }

  /** The name the hover label shows ('' = no label). */
  hoverLabelText() { return this._hoverLabel && this._hoverLabel.style.display !== 'none' ? this._hoverText : ''; }

  /** The hover ring and label elements, or null before the first hover (probes and tests). */
  hoverElements() { return { ring: this._hoverRing, label: this._hoverLabel }; }

  /** Once per frame from `update()`: pick under the pointer when it moved or HOVER_MIN_MS passed, then keep the ring on its (moving) dot. */
  _hoverTick() {
    const p = this._hoverPtr;
    if (!p) return;
    if (this._dive === true || (this._floor !== FLOOR_NAVCOM && this._floor !== FLOOR_SDA) || this._loadState !== 'ready') { this.hoverClear(); return; }
    const now = this._now();
    if (this._hoverMoved || now - this._hoverPickMs >= HOVER_MIN_MS) {
      this._hoverPickMs = now;
      this._hoverMoved = false;
      const i = this.pick(p.x, p.y, { glass: false });
      this._setHover(i);
      // not on a dot: a ring under the pointer is named (the dot wins: pick() runs first and its radius, 12 px, is wider than the ring's, 6)
      this._setRingHover(i >= 0 ? -1 : this._ringAt(p.x, p.y, RING_HIT_PX, this._ringHover));
    }
    if (this._hover >= 0) { this._placeHover(); this._hoverOrbitShow(); }
    else if (this._ringHover >= 0) this._placeHover();
  }

  /** Make (or clear, -1) the hover: cursor, name text, and show / hide the ring and label. */
  _setHover(i) {
    const was = this._hover;
    this._hover = i;
    const on = i >= 0;
    this._cursorSync();
    if (i === was) return;
    if (!on) {
      this._hoverText = '';
      if (this._hoverRing) this._hoverRing.style.display = 'none';
      if (this._hoverLabel) this._hoverLabel.style.display = 'none';
      this._hoverResetShown();
      this._hoverOrbitShow();
      return;
    }
    this._ringLabelMode(false);
    const d = this.describe(i);
    this._hoverText = d ? (d.flag ? `${d.name} ${d.flag.text}` : d.name) : '';   // the flag right after the name (Sky 48 B6, §122 row 5); the lit names on the globe carry none
    this._hoverBuild();
    if (this._hoverLabel) {
      this._hoverLabel.textContent = this._hoverText;
      this._hoverLabel.style.borderLeftColor = CLASS_COLORS[this._cls[i]] || '#ffffff';
    }
    this._hoverOrbitShow();
  }

  /** The pointer cursor is on while a dot or a ring is under the pointer (a click there does something). */
  _cursorSync() {
    const on = this._hover >= 0 || this._ringHover >= 0 || this._ringTap !== null;
    if (on !== this._cursorOn) {
      this._cursorOn = on;
      if (this._setCursor) this._setCursor(on ? 'pointer' : '');
    }
  }

  /** The label wears its ring style (two lines, up to 300 px) or its dot style (one line, 260 px). Written only on change. */
  _ringLabelMode(on) {
    if (on === this._labelRingMode || !this._hoverLabel) { this._labelRingMode = on && !!this._hoverLabel; return; }
    this._labelRingMode = on;
    const st = this._hoverLabel.style;
    st.whiteSpace = on ? 'pre-line' : 'nowrap';
    st.maxWidth = on ? '300px' : '260px';
    st.overflow = on ? 'visible' : 'hidden';
    st.textOverflow = on ? 'clip' : 'ellipsis';
  }

  /** The index of the ring that wears the name now (the mouse's, else a tap's), or -1. */
  _ringNamedIndex() { return this._ringHover >= 0 ? this._ringHover : (this._ringTap ? this._ringTap.idx : -1); }

  /**
   * The ring nearest to a point (CSS px) within `R` px, or -1: each ring's 129 points are projected with the camera; a point behind the camera or behind Earth
   * (the camera-to-point segment enters the sphere) breaks the line there; the distance is to the nearest drawn segment. Floor 4 only, rings shown only. `keep` =
   * the ring named now: it stays while it is within R and no other is nearer than it by more than RING_KEEP_PX (no flicker between two close rings).
   * @param {number} x @param {number} y @param {number} R @param {number} [keep]
   * @returns {number} index into _grLines or -1
   */
  _ringAt(x, y, R, keep = -1) {
    if (!this._grLines.length || !this._ringsOnFloor() || (this._grGroup && !this._grGroup.visible)) return -1;
    const cam = this._viewProj();
    if (!cam) return -1;
    const v = this._getViewport(), W = v.w, H = v.h, m = this._vp.elements, cp = cam.position;
    const RE = Constants.EARTH_RADIUS, cc = cp.x * cp.x + cp.y * cp.y + cp.z * cp.z - RE * RE;
    let best = -1, bd = R, keepD = Infinity;
    for (let k = 0; k < this._grLines.length; k++) {
      const arr = this._grLines[k].line.geometry.attributes.instanceStart.data.array;   // 128 segments x [start xyz, end xyz]: the points are the starts, then the last end
      const n = arr.length / 6;
      let px = 0, py = 0, ok = false, d = Infinity;
      for (let q = 0; q <= n; q++) {
        const o = q < n ? 6 * q : 6 * (n - 1) + 3;
        const X = arr[o], Y = arr[o + 1], Z = arr[o + 2];
        const w = m[3] * X + m[7] * Y + m[11] * Z + m[15];
        let vis = w > 1e-9;
        if (vis) {
          const ex = X - cp.x, ey = Y - cp.y, ez = Z - cp.z, a = ex * ex + ey * ey + ez * ez, b = cp.x * ex + cp.y * ey + cp.z * ez, disc = b * b - a * cc;
          if (disc > 0) { const t1 = (-b - Math.sqrt(disc)) / a; if (t1 > 0 && t1 < 1) vis = false; }   // behind Earth
        }
        if (!vis) { ok = false; continue; }
        const sx = ((m[0] * X + m[4] * Y + m[8] * Z + m[12]) / w * 0.5 + 0.5) * W, sy = (-(m[1] * X + m[5] * Y + m[9] * Z + m[13]) / w * 0.5 + 0.5) * H;
        if (ok) {
          const dx = sx - px, dy = sy - py, l2 = dx * dx + dy * dy;
          let t = l2 > 1e-9 ? ((x - px) * dx + (y - py) * dy) / l2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const e = Math.hypot(x - (px + t * dx), y - (py + t * dy));
          if (e < d) d = e;
        }
        px = sx; py = sy; ok = true;
      }
      if (k === keep) keepD = d;
      if (d < bd) { bd = d; best = k; }
    }
    if (keep >= 0 && keepD <= R && best !== keep && keepD - bd <= RING_KEEP_PX) return keep;
    return best;
  }

  /** The text of ring k (RingFacts: its numbers, then its band's sentence). @param {number} k @returns {string} */
  _ringTextOf(k) { return ringText(this._grLines[k]); }

  /**
   * The ring under a point, or null: `{ index, groupId, type, text }`. For probes and tests; the dot wins before this runs (see pick()).
   * @param {number} x @param {number} y @param {{glass?: boolean}} [opts] @returns {{index:number, groupId:string, type:string, text:string}|null}
   */
  ringAt(x, y, opts = {}) {
    const glass = opts.glass !== undefined ? opts.glass : this._isGlass();
    const k = this._ringAt(x, y, glass ? RING_HIT_PX_GLASS : RING_HIT_PX);
    return k < 0 ? null : { index: k, groupId: this._grLines[k].groupId, type: this._grLines[k].type, text: this._ringTextOf(k) };
  }

  /** The ring the mouse names now (index in the drawn rings) or -1; the ring a tap named, or -1 (probes and tests). */
  ringHoverIndex() { return this._ringHover; }
  ringTapIndex() { return this._ringTap ? this._ringTap.idx : -1; }
  /** The ring name shown now ('' = none). */
  ringNameText() { return this._ringText; }

  /** The mouse names ring k (-1 = none): label text, cursor, and the label's place. Hiding it leaves a dot's own label alone. */
  _setRingHover(k) {
    if (k === this._ringHover) { if (k >= 0) this._ringShowText(k); return; }
    this._ringHover = k;
    if (k >= 0) { this._ringShowText(k); this._cursorSync(); return; }
    this._cursorSync();
    if (this._ringTap && this._hover < 0) { this._ringShowText(this._ringTap.idx); return; }   // a tapped name stays until it times out
    this._ringText = '';
    if (this._hover < 0) {
      this._hoverText = '';
      if (this._hoverLabel) this._hoverLabel.style.display = 'none';
      this._hoverResetShown();
    }
  }

  /** Put ring k's name in the label (written only when it changed). */
  _ringShowText(k) {
    const t = this._ringTextOf(k);
    if (t === this._ringText && this._labelRingMode && this._hoverText === t) return;
    this._ringText = t;
    this._hoverBuild();
    this._ringLabelMode(true);
    this._hoverText = t;
    if (this._hoverLabel) {
      this._hoverLabel.textContent = t;
      this._hoverLabel.style.borderLeftColor = this._grLines[k].line.material.color.getStyle();
      this._hoverShown.lx = NaN; this._hoverShown.ly = NaN;
    }
  }

  /** Forget every ring name (rings dropped, floor left, timed out, another tap). */
  _ringNameClear() {
    const had = this._ringHover >= 0 || this._ringTap !== null;
    this._ringHover = -1; this._ringTap = null; this._ringText = '';
    if (had) {
      this._cursorSync();
      if (this._hover < 0) {
        this._hoverText = '';
        if (this._hoverLabel) this._hoverLabel.style.display = 'none';
        this._hoverResetShown();
      }
    }
  }

  _hoverBuild() {
    if (this._hoverRing || !this._doc || !this._doc.body || !this._doc.createElement) return;
    const ring = this._doc.createElement('div');
    ring.id = 'real-sky-hover-ring';
    ring.style.cssText = ['position:fixed', 'left:0', 'top:0', 'display:none', 'pointer-events:none', 'z-index:35', `width:${HOVER_RING_PX}px`, `height:${HOVER_RING_PX}px`,
      'box-sizing:border-box', 'border-radius:50%', 'border:2px solid #ffffff', 'box-shadow:0 0 0 1px rgba(0,0,0,0.75), inset 0 0 0 1px rgba(0,0,0,0.75)'].join(';');
    const label = this._doc.createElement('div');
    label.id = 'real-sky-hover-label';
    // z-index 36 (owner 12-05: "ring lables should have a higher z-layer... so they are readable above other lables"): over the dot and place
    // names (35), the cluster icons and height list (33); level with the panels (36).
    label.style.cssText = ['position:fixed', 'display:none', 'pointer-events:none', 'z-index:36', 'max-width:260px', 'box-sizing:border-box', 'padding:3px 7px',
      'border-radius:4px', 'border-left:3px solid #ffffff', 'background:rgba(8,12,22,0.88)', 'color:#e8eefc', 'font-family:var(--font-mono)', 'font-size:12px',
      'line-height:1.3', 'white-space:nowrap', 'overflow:hidden', 'text-overflow:ellipsis', 'user-select:none', '-webkit-user-select:none'].join(';');
    this._doc.body.appendChild(ring);
    this._doc.body.appendChild(label);
    this._hoverRing = ring;
    this._hoverLabel = label;
  }

  /** Forget what was last written to the ring and label (they were hidden or dropped), so the next placement writes everything. */
  _hoverResetShown() {
    const c = this._hoverShown;
    c.ring = false; c.label = false; c.rx = NaN; c.ry = NaN; c.lx = NaN; c.ly = NaN;
  }

  /** Screen point (CSS px) of row i now into the scratch `_hoverScr`: floor 5 = as last painted, floor 4 = projected through the camera; false when it has none. */
  _screenOf(i) {
    const out = this._hoverScr;
    if (this._floor === FLOOR_SDA) {
      if (!this._sx || !Number.isFinite(this._sx[i])) return false;
      out.x = this._sx[i]; out.y = this._sy[i];
      return true;
    }
    if (!this._viewProj()) return false;
    const v = this._getViewport(), m = this._vp.elements, pos = this._pos;
    const px = pos[3 * i], py = pos[3 * i + 1], pz = pos[3 * i + 2];
    const w = m[3] * px + m[7] * py + m[11] * pz + m[15];
    if (!(w > 1e-9)) return false;
    out.x = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w * 0.5 + 0.5) * v.w;
    out.y = (-(m[1] * px + m[5] * py + m[9] * pz + m[13]) / w * 0.5 + 0.5) * v.h;
    return true;
  }

  /** Device pixels per CSS pixel (at least 1): rings and boxes step by 1/this so they move in whole device pixels. */
  _snap() { const q = this._pixelRatio(); return q >= 1 ? q : 1; }

  /** Put the ring on the hovered dot and the label beside the pointer (kept inside the viewport). A style is written only when its value changed. */
  _placeHover() {
    if (!this._hoverRing) return;
    const c = this._hoverShown, ring = this._hoverRing, p = this._hoverPtr || (this._ringTap ? this._ringTap : null);
    const v = this._getViewport(), q = this._snap();
    if (this._hover >= 0 && this._screenOf(this._hover)) {
      const s = this._hoverScr;
      const rx = s.x - HOVER_RING_PX / 2, ry = s.y - HOVER_RING_PX / 2;   // unrounded: the ring is placed by transform, on the dot
      if (!c.ring) { ring.style.display = 'block'; c.ring = true; }
      if (rx !== c.rx || ry !== c.ry) { ring.style.transform = `translate3d(${rx}px, ${ry}px, 0)`; c.rx = rx; c.ry = ry; }
    } else if (c.ring) { ring.style.display = 'none'; c.ring = false; }
    if (p && this._hoverText) {
      const lab = this._hoverLabel;
      if (!c.label) { lab.style.display = 'block'; c.label = true; }
      const lines = this._hoverText.split('\n'), longest = Math.max(...lines.map((l) => l.length));
      const w = Math.min(this._labelRingMode ? 300 : 260, 14 + longest * 7.5), hgt = this._labelRingMode ? 12 + lines.length * 34 : 24;   // two lines of up to 80 characters wrap to about 3 rows in 300 px
      const lx = Math.round(Math.max(4, p.x + 16 + w > v.w - 4 ? p.x - 16 - w : p.x + 16) * q) / q;
      const ly = Math.round(Math.max(4, p.y + 22 + hgt > v.h ? p.y - 6 - hgt : p.y + 18) * q) / q;
      if (lx !== c.lx) { lab.style.left = `${lx}px`; c.lx = lx; }
      if (ly !== c.ly) { lab.style.top = `${ly}px`; c.ly = ly; }
    }
  }

  /* ---------------------------------------------------------------- show / hide by kind (legend boxes) */

  /** True when the legend box of this kind (a name from CLASS_NAMES) is switched off. */
  isKindHidden(name) {
    const k = CLASS_NAMES.indexOf(name);
    return k >= 0 && this._hideReal[k] === 1;
  }

  /** The kinds switched off now (CLASS_NAMES order): the saved ticks, also while the opening dive draws everything. */
  hiddenKinds() { return CLASS_NAMES.filter((n, k) => this._hideReal[k] === 1); }

  /**
   * The opening dive from the menu (owner 2026-11-25): while on, every kind is drawn as in the all-ticked look, whatever the saved ticks.
   * The ticks themselves are not touched (key, storage, `isKindHidden` still tell the truth) and apply again the moment this goes off.
   * @param {boolean} on @returns {boolean} the state now
   */
  setShowAllKinds(on) {
    const o = !!on;
    if (o === this._showAll) return o;
    this._showAll = o;
    this._hideCls = o ? new Uint8Array(CLASS_NAMES.length) : this._hideReal;
    this._applyHiddenDraw();
    this._lookReindex();
    this._lastPaintMs = -Infinity;
    return o;
  }

  /**
   * Switch a kind off or on: not drawn on floors 4 and 5 and not pickable while off; saved. Switching off the kind of the object
   * that is open leaves its card, its dot and its ring open (Sky 48 B5, DECISIONS §122 row 3: hiding a kind never closes the open card). A search still opens a hidden kind's card (an explicit ask).
   * @param {string} name a name from CLASS_NAMES @param {boolean} hide
   */
  setKindHidden(name, hide) {
    const k = CLASS_NAMES.indexOf(name);
    if (k < 0) return false;
    const h = hide ? 1 : 0;
    if (this._hideReal[k] === h) return h === 1;
    this._hideReal[k] = h;
    if (this._showAll) { this._saveHiddenKinds(); return h === 1; }   // mid-dive: saved now, drawn when the dive ends
    this._saveHiddenKinds();
    this._applyHiddenDraw();
    this._lookReindex();
    this._lastPaintMs = -Infinity;                     // floor 5 repaints at once
    if (this._card && this._card.refreshKinds) this._card.refreshKinds();
    return h === 1;
  }

  _loadHiddenKinds() {
    try {
      const raw = this._storage ? this._storage.getItem(StorageKeys.REAL_SKY_HIDDEN) : null;
      const list = raw ? JSON.parse(raw) : null;
      if (Array.isArray(list)) for (const n of list) { const k = CLASS_NAMES.indexOf(n); if (k >= 0) this._hideCls[k] = 1; }
    } catch (_) { /* a bad value = all shown */ }
  }

  _saveHiddenKinds() {
    try { if (this._storage) this._storage.setItem(StorageKeys.REAL_SKY_HIDDEN, JSON.stringify(this.hiddenKinds())); } catch (_) { /* private mode: not saved */ }
  }

  /* ---------------------------------------------------------------- the military ring (Sky 32, DECISIONS §104 row 3) */

  /** True when the "military" box is ticked: each military satellite whose kind is shown wears a thin ring on the globe. Page 1's 2D dots never do (page 1 has no key). */
  militaryOn() { return this._milOn; }

  /** True when the loaded data carries the military flag (a `mil` field); without it there is nothing to ring and the key hides the box. */
  hasMilitary() { return this._mil !== null; }

  /**
   * Tick or untick the "military" box (saved). On: ring Points are built once for the ring sizes and indexed with the rows that show; off: freed.
   * @param {boolean} on @returns {boolean} the state now
   */
  setMilitary(on) {
    const o = on === true;
    if (o === this._milOn) return o;
    this._milOn = o;
    try { if (this._storage) this._storage.setItem(StorageKeys.REAL_SKY_MIL, o ? '1' : '0'); } catch (_) { /* private mode: not saved */ }
    if (o) this._milBuild(); else this._milDrop();
    if (this._card && this._card.refreshKinds) this._card.refreshKinds();
    return o;
  }

  _loadMilitary() {
    try { this._milOn = !!this._storage && this._storage.getItem(StorageKeys.REAL_SKY_MIL) === '1'; } catch (_) { this._milOn = false; }
  }

  /** True when the "orbit on hover" box under You is ticked: on the Mac a mouse resting on a dot draws its orbit faintly (§122 row 4, §125 row 2). */
  hoverOrbitOn() { return this._hoverOrbitOn; }

  /**
   * Tick or untick the "orbit on hover" box (saved; on by default). Off hides a hover orbit at once (the next frame's `_hoverOrbitShow`).
   * @param {boolean} on @returns {boolean} the state now
   */
  setHoverOrbit(on) {
    const o = on === true;
    if (o === this._hoverOrbitOn) return o;
    this._hoverOrbitOn = o;
    try { if (this._storage) this._storage.setItem(StorageKeys.HOVER_ORBIT, o ? '1' : '0'); } catch (_) { /* private mode: not saved */ }
    this._hoverOrbitShow();
    return o;
  }

  /** The ring Points now, one per ring size (probes and tests). */
  militaryPoints() { return this._milGroups.map((g) => g.pts); }

  /** Rows that wear a ring right now: military, a satellite kind, the kind shown, not left out of a highlight's draw. Page 1 and the rest never ask. */
  militaryRingRows() {
    const out = [];
    if (!this._mil || !this._milOn || !this._cls) return out;
    const hh = this._hlHide, lm = this._milMask();
    for (let i = 0; i < this._mil.length; i++) if (this._milRings(i, hh, lm)) out.push(i);
    return out;
  }

  /** The lit mask the rings follow: none when the highlight lights no row (Starlink "Planned" draws rings only and fades nothing; Sky 39 review), so the rings stay. */
  _milMask() { return this._hlLit && this._hlLit.length > 0 ? this._hlGlobeMask() : null; }

  /** With a Highlight on the globe only its lit rows keep their rings (a dimmed dot gets none; Sky 32 review), else rows a highlight leaves out of the draw get none. */
  _milRings(i, hh, lm) {
    const c = this._cls[i];
    return this._mil[i] === 1 && MIL_RING_CLS.includes(c) && this._shownAt(i) && (lm ? lm[i] === 1 : (hh === null || hh[i] !== 1));
  }

  /** A row's ring diameter, CSS px: its dot's size (the look's, or today's plain dot) plus the margin. */
  _milRingPx(i) {
    const glass = this._isGlass();
    const d = this._lookData && this._lookData.id !== '0' ? this._lookData.px[i] : (glass ? DOT_PX_GLASS : DOT_PX);
    return d + (glass ? MIL_RING_EXTRA_GLASS : MIL_RING_EXTRA);
  }

  /** Build the ring Points (the box is ticked and the data has the flag); a rebuild frees the old ones. Shares the dots' position buffer: rings move with the dots, no per-frame work. */
  _milBuild() {
    this._milDrop();
    if (!this._milOn || !this._mil || !this._cls || this._loadState !== 'ready' || !this._posAttr) return;
    const N = this._rows.length;
    const sizes = new Map();   // ring size -> how many rows can ever wear it
    for (let i = 0; i < N; i++) if (this._mil[i] === 1 && MIL_RING_CLS.includes(this._cls[i])) { const s = this._milRingPx(i); sizes.set(s, (sizes.get(s) || 0) + 1); }
    if (sizes.size === 0) return;
    this._milTex = new THREE.DataTexture(ringTextureBytes(32), 32, 32, THREE.RGBAFormat);
    this._milTex.minFilter = THREE.LinearFilter; this._milTex.magFilter = THREE.LinearFilter; this._milTex.generateMipmaps = false;
    this._milTex.needsUpdate = true;
    [...sizes.keys()].sort((a, b) => a - b).forEach((size, k) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', this._posAttr);   // the one shared, carried-forward position buffer
      const idx = new THREE.BufferAttribute(new Uint32Array(sizes.get(size)), 1);
      geo.setIndex(idx);
      geo.setDrawRange(0, 0);
      const mat = new THREE.PointsMaterial({ size, sizeAttenuation: false, color: MIL_COLOR, map: this._milTex, transparent: true, alphaTest: 0.05, depthWrite: false });
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false;
      pts.renderOrder = Constants.RENDER_ORDER.SPACECRAFT_TRANSPARENT + 0.0006 + 0.00001 * k;   // under the dots, over the heavy rings
      pts.visible = this.isActive() && this._floor === FLOOR_NAVCOM;
      pts.name = `real-sky-military-${size}`;
      this._milGroups.push({ size, pts, geo, idx });
    });
    for (const g of this._milGroups) if (this._scene && this._scene.add) this._scene.add(g.pts);
    this._milReindex();
  }

  /** Which rows each ring Points draws; called with every change of the hidden kinds or a highlight's draw. */
  _milReindex() {
    if (this._milGroups.length === 0 || !this._mil || !this._cls) return;
    const N = this._rows.length, hh = this._hlHide, lm = this._milMask();
    const bySize = new Map(this._milGroups.map((g) => [g.size, g]));
    for (const g of this._milGroups) g.n = 0;
    for (let i = 0; i < N; i++) {
      if (!this._milRings(i, hh, lm)) continue;
      const g = bySize.get(this._milRingPx(i));
      if (g) g.idx.array[g.n++] = i;
    }
    for (const g of this._milGroups) { g.idx.needsUpdate = true; g.geo.setDrawRange(0, g.n); }
  }

  /** Remove the ring Points from the scene and free them (the shared position buffer is taken off first, as `_lookDrop`). */
  _milDrop() {
    for (const g of this._milGroups) {
      if (this._scene && this._scene.remove) this._scene.remove(g.pts);
      g.geo.deleteAttribute('position');
      g.geo.dispose(); g.pts.material.dispose();
    }
    if (this._milTex) { this._milTex.dispose(); this._milTex = null; }
    this._milGroups = [];
  }

  /**
   * Floor 4: which rows are drawn and in what order. The Starlink rows go first in the index, so every other kind's dots are drawn over
   * them (the Points draw in index order, depthWrite off); a hidden kind is left out. With no Starlink rows and nothing hidden it is the
   * plain non-indexed draw as before. One Uint32 attribute, rebuilt only here, when the set changes; no per-frame cost.
   */
  _applyHiddenDraw() {
    const geo = this._geo;
    if (!geo || !this._cls) return;
    const N = this._rows.length, cls = this._cls, hide = this._hideCls, hh = this._hlHide;
    const lm = this._hlGlobeMask();
    const sel = this._selected;                          // the open object keeps its dot even when its kind is hidden (select() rebuilds)
    const selStar = sel >= 0 && cls[sel] === CLS_STARLINK;
    let any = hh !== null || lm !== null;
    for (let k = 0; k < hide.length; k++) if (hide[k] === 1) any = true;
    if (!any && this._starlink === 0) { geo.setIndex(null); geo.setDrawRange(0, Infinity); return; }
    if (!this._idxAttr) this._idxAttr = new THREE.BufferAttribute(new Uint32Array(N), 1);
    const arr = this._idxAttr.array;
    let n = 0;
    // Starlink first; while a highlight fades the rest, inside each group the faded rows come before the lit ones (drawn later = on top)
    for (let pass = 0; pass < 4; pass++) {
      const sl = pass < 2, litPass = (pass & 1) === 1;
      if (lm === null && litPass) continue;
      if (sl && hide[CLS_STARLINK] === 1 && !selStar && !this._hlShowHidden()) continue;   // lit rows of a hidden kind are drawn (Starlink layers): the pass is not skipped for them
      for (let i = 0; i < N; i++) {
        if ((cls[i] === CLS_STARLINK) !== sl || (hide[cls[i]] === 1 && i !== sel && !this._shownAt(i)) || (hh !== null && hh[i] === 1)) continue;
        if (lm !== null && (lm[i] === 1) !== litPass) continue;
        arr[n++] = i;
      }
    }
    this._idxAttr.needsUpdate = true;
    geo.setIndex(this._idxAttr);
    geo.setDrawRange(0, n);
  }

  /* --- floor 4 look (lane sky-look-1121): how heavy objects stand out; 'b' by default, the other variants dev-only, see SkyLook.js --- */

  /** The variant now drawn ('0' = the old fixed-size dots, also before the data loads; 'b' the default once it has). */
  lookId() { return this._lookId; }

  /** The look's Points (one per dot size, then the lit Points `real-sky-lit-<size>`, then the ring Points, which stay last), for probes and tests. */
  lookPoints() { return this._lookGroups.map((g) => g.pts); }

  /**
   * Switch the floor 4 dots to a variant in place (same dots, no reload). `window.__skyLook` calls this on a dev host only.
   * @param {string} id one of LOOK_IDS @returns {boolean} false for an unknown id or before the data has loaded
   */
  setLook(id) {
    if (!LOOK_IDS.includes(id) || this._loadState !== 'ready' || !this._lookBaseCol) return false;
    this._lookId = id;
    this._lookBuild();
    this._apply();
    return true;
  }

  /** (Re)build the current variant's per-row sizes and its Points. */
  _lookBuild() {
    this._lookDrop();
    this._lookColAttr = this._baseColAttr;
    if (this._loadState !== 'ready' || !this._lookBaseCol) return;
    const glass = this._isGlass();
    const data = buildLook(this._lookId, this._rows, glass, this._lookBaseCol);
    this._lookData = data;
    this._lookGlass = glass;
    if (this._lookId === '0') { this._lookReindex(); this._hlAfterLook(); this._milBuild(); return; }
    const N = this._rows.length;
    const colAttr = data.col === this._lookBaseCol ? this._baseColAttr : new THREE.BufferAttribute(data.col, 3);
    this._lookColAttr = colAttr;
    const sizes = [...new Set(data.px)].sort((a, b) => a - b);
    sizes.forEach((size, k) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', this._posAttr);   // the one shared, carried-forward position buffer
      geo.setAttribute('color', colAttr);
      const idx = new THREE.BufferAttribute(new Uint32Array(N), 1);
      geo.setIndex(idx);
      geo.setDrawRange(0, 0);
      // a dot bigger than today's is drawn round (a plain Points is a square): a soft-edged disc map; today's size stays a plain square
      const opts = { size, sizeAttenuation: false, vertexColors: true, depthWrite: false, transparent: this._glareB };
      if (size > (glass ? DOT_PX_GLASS : DOT_PX)) {
        const tex = new THREE.DataTexture(dotTextureBytes(32, size), 32, 32, THREE.RGBAFormat);
        tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false;
        tex.needsUpdate = true;
        this._lookTexs.push(tex);
        opts.map = tex; opts.transparent = true; opts.alphaTest = 0.02;
      }
      const mat = new THREE.PointsMaterial(opts);
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false;
      pts.renderOrder = Constants.RENDER_ORDER.SPACECRAFT_TRANSPARENT + 0.001 * (k + 1);   // the bigger the dot, the later it is drawn
      pts.visible = false;
      pts.name = `real-sky-look-${size}`;
      this._lookGroups.push({ size, pts, geo, idx });
    });
    // the lit Points (Sky 44, a `litLook` highlight): one per distinct lit size, always built and empty without such a highlight. A lit size can equal a
    // look size, so these are marked `lit` and kept out of `_lookReindex`'s size map; drawn after every size Points, before the rings (the last group).
    const litPx = glass ? HL_LIT_PX_GLASS : HL_LIT_PX;
    const litSizes = [...new Set(sizes.map((s) => Math.max(s, litPx)))].sort((a, b) => a - b);
    litSizes.forEach((size, k) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', this._posAttr);
      geo.setAttribute('color', colAttr);
      const idx = new THREE.BufferAttribute(new Uint32Array(N), 1);
      geo.setIndex(idx);
      geo.setDrawRange(0, 0);
      const tex = new THREE.DataTexture(dotTextureBytes(32, size), 32, 32, THREE.RGBAFormat);
      tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false;
      tex.needsUpdate = true;
      this._lookTexs.push(tex);
      const mat = new THREE.PointsMaterial({ size, sizeAttenuation: false, vertexColors: true, depthWrite: false, transparent: true, map: tex, alphaTest: 0.02 });
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false;
      pts.renderOrder = Constants.RENDER_ORDER.SPACECRAFT_TRANSPARENT + 0.001 * (sizes.length + k + 1);   // after every size Points
      pts.visible = false;
      pts.name = `real-sky-lit-${size}`;
      this._lookGroups.push({ size, pts, geo, idx, lit: true });
    });
    if (data.ringCol) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', this._posAttr);
      geo.setAttribute('color', new THREE.BufferAttribute(data.ringCol, 3));
      const idx = new THREE.BufferAttribute(new Uint32Array(N), 1);
      geo.setIndex(idx);
      geo.setDrawRange(0, 0);
      this._lookTex = new THREE.DataTexture(ringTextureBytes(32), 32, 32, THREE.RGBAFormat);
      this._lookTex.minFilter = THREE.LinearFilter; this._lookTex.magFilter = THREE.LinearFilter; this._lookTex.generateMipmaps = false;
      this._lookTex.needsUpdate = true;
      const mat = new THREE.PointsMaterial({ size: data.ringPx, sizeAttenuation: false, vertexColors: true, map: this._lookTex, transparent: true, alphaTest: 0.05, depthWrite: false });
      const pts = new THREE.Points(geo, mat);
      pts.frustumCulled = false;
      pts.renderOrder = Constants.RENDER_ORDER.SPACECRAFT_TRANSPARENT + 0.0005;   // under the dots
      pts.visible = false;
      pts.name = 'real-sky-look-rings';
      this._lookRing = { pts, geo, idx };
      this._lookGroups.push({ size: -1, pts, geo, idx, ring: true });
    }
    for (const g of this._lookGroups) if (this._scene && this._scene.add) this._scene.add(g.pts);
    this._lookReindex();
    this._hlAfterLook();
    this._milBuild();                                    // the rings' sizes follow the dots' sizes (a rebuild after a look or a mouse / touch change)
  }

  /** Which rows each look Points draws, kept in step with the hidden kinds; Starlink first inside a size (drawn under the rest), as `_applyHiddenDraw`. */
  _lookReindex() {
    this._milReindex();                                  // the military rings follow the same hidden kinds and highlight draw
    const data = this._lookData;
    if (!data || !this._cls || this._lookGroups.length === 0) return;
    const N = this._rows.length, cls = this._cls, hide = this._hideCls, hh = this._hlHide, lm = this._hlGlobeMask(), sel = this._selected;
    const bySize = new Map(this._lookGroups.filter((g) => !g.ring && !g.lit).map((g) => [g.size, g]));
    const litBy = new Map(this._lookGroups.filter((g) => g.lit).map((g) => [g.size, g]));
    const litLook = lm !== null && this._litLook(), litPx = this._litPx();
    const counts = new Map();
    for (const g of this._lookGroups) counts.set(g, 0);
    const put = (g, i) => { const n = counts.get(g); g.idx.array[n] = i; counts.set(g, n + 1); };
    for (let pass = 0; pass < 4; pass++) {
      const sl = pass < 2, litPass = (pass & 1) === 1;
      if (lm === null && litPass) continue;              // with no highlight: Starlink pass, then the rest, as before
      for (let i = 0; i < N; i++) {
        if ((cls[i] === CLS_STARLINK) !== sl || (hide[cls[i]] === 1 && i !== sel && !this._shownAt(i)) || (hh !== null && hh[i] === 1)) continue;
        if (lm !== null && (lm[i] === 1) !== litPass) continue;   // a highlight: the faded rows first, the lit ones over them
        put(litLook && litPass ? litBy.get(Math.max(data.px[i], litPx)) : bySize.get(data.px[i]), i);   // `litLook`: a lit row in its own, bigger Points
        if (this._lookRing && data.ring[i]) put(this._lookGroups[this._lookGroups.length - 1], i);
      }
    }
    for (const g of this._lookGroups) { g.idx.needsUpdate = true; g.geo.setDrawRange(0, counts.get(g)); }
  }

  /** Remove the look's Points from the scene and free them. The position and colour buffers shared with today's Points are taken off the look's
   *  geometries first: `geometry.dispose()` frees every attribute it still holds, and a freed shared buffer would freeze today's dots. */
  _lookDrop() {
    const sharedCol = this._baseColAttr, sharedHl = this._hlAttr;
    for (const g of this._lookGroups) {
      if (this._scene && this._scene.remove) this._scene.remove(g.pts);
      g.geo.deleteAttribute('position');
      const ca = g.geo.getAttribute('color');
      if (ca && (ca === sharedCol || ca === sharedHl)) g.geo.deleteAttribute('color');
      g.geo.dispose(); g.pts.material.dispose();
    }
    if (this._lookTex) { this._lookTex.dispose(); this._lookTex = null; }
    for (const t of this._lookTexs) t.dispose();
    this._lookTexs = [];
    this._lookGroups = []; this._lookRing = null; this._lookData = null;
    this._milDrop();
  }

  /**
   * The clutter measure of the dots as the camera sees them now (floor 4 view; same projection and behind-Earth test as `_pick4`; hidden kinds
   * left out). `window.__skyLookStats` calls this on a dev host only.
   * @returns {{look:string, glass:boolean, dots:number, coverPct:number, overlapPct:number, heavy:number, heavyHiddenPct:number, heavyOverlappedPct:number}|null}
   */
  lookStats() {
    if (this._loadState !== 'ready' || !this._lookBaseCol) return null;
    const cam = this._viewProj();
    if (!cam) return null;
    if (!this._lookData || this._lookGlass !== this._isGlass()) {
      if (this._lookId === '0') { this._lookData = buildLook('0', this._rows, this._isGlass(), this._lookBaseCol); this._lookGlass = this._isGlass(); }
      else this._lookBuild();
    }
    const data = this._lookData;
    const v = this._getViewport(), W = v.w, H = v.h;
    const m = this._vp.elements, cp = cam.position;
    const pos = this._pos, N = this._rows.length, RE = Constants.EARTH_RADIUS, hide = this._hideCls, cls = this._cls;
    const pts = [];
    for (let i = 0; i < N; i++) {
      if (hide[cls[i]] === 1) continue;
      const px = pos[3 * i], py = pos[3 * i + 1], pz = pos[3 * i + 2];
      const w = m[3] * px + m[7] * py + m[11] * pz + m[15];
      if (!(w > 1e-9)) continue;
      const sx = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w * 0.5 + 0.5) * W;
      const sy = (-(m[1] * px + m[5] * py + m[9] * pz + m[13]) / w * 0.5 + 0.5) * H;
      if (sx < 0 || sx >= W || sy < 0 || sy >= H) continue;
      const ex = px - cp.x, ey = py - cp.y, ez = pz - cp.z;
      const a = ex * ex + ey * ey + ez * ez;
      const b = cp.x * ex + cp.y * ey + cp.z * ez;
      const c = cp.x * cp.x + cp.y * cp.y + cp.z * cp.z - RE * RE;
      const disc = b * b - a * c;
      if (disc > 0) { const t1 = (-b - Math.sqrt(disc)) / a; if (t1 > 0 && t1 < 1) continue; }
      pts.push({ x: sx, y: sy, r: data.px[i] * 0.5, heavy: data.heavy[i] === 1, ringR: data.ring[i] ? data.ringPx * 0.5 : 0, i });
    }
    // draw order, as the look's Points are drawn: the bigger size later, Starlink first inside a size, then by row (`_lookReindex`)
    const sl = (p) => (cls[p.i] === CLS_STARLINK ? 0 : 1);
    pts.sort((p, q) => (p.r - q.r) || (sl(p) - sl(q)) || (p.i - q.i));
    return { look: this._lookId, glass: this._isGlass(), ...measureClutter(pts, W, H) };
  }

  /* ---------------------------------------------------------------- the shared highlight (Sky 23 lane H2; DECISIONS §95)
   * One engine for the Highlight menu and the items that follow it (Starlink layers, crash replay, Close calls): they call `setHighlight`
   * and never touch the drawing code. A set of NORAD numbers is lit, every other dot fades toward Starlink's grey (ui/SkyHighlight.js).
   * The look's colour buffer is never written: the fade is drawn from the layer's own copy, and Off puts the look's attribute back. */

  /** The highlight now on (the layer's normalised copy of what `setHighlight` got: `norads` a Set that includes a `pair`'s a and b, `fade`, `stage`), or null. */
  highlight() { return this._hl; }

  /** The honesty word now (a function `honesty` gets the sky's seconds), '' with no highlight. */
  highlightHonesty() { const h = this._hl; return !h ? '' : (typeof h.honesty === 'function' ? h.honesty(this.skySeconds()) : (h.honesty == null ? '' : String(h.honesty))); }

  /** Call `fn(highlight|null)` whenever a highlight is set, swapped, or cleared (also by leaving the floors). @returns {function} unsubscribe */
  onHighlightChange(fn) {
    if (typeof fn !== 'function') return () => {};
    this._hlListeners.push(fn);
    return () => { const k = this._hlListeners.indexOf(fn); if (k >= 0) this._hlListeners.splice(k, 1); };
  }

  /** The side panel's box on screen {x0, y0, x1, y1} (CSS px; {x, y, w, h} also accepted) that name boxes keep clear of, or null. */
  setKeepOut(rect) {
    if (!rect) { this._keepOut = null; return; }
    if (rect.x0 !== undefined) this._keepOut = { x0: rect.x0, y0: rect.y0, x1: rect.x1, y1: rect.y1 };
    else this._keepOut = { x0: rect.x, y0: rect.y, x1: rect.x + rect.w, y1: rect.y + rect.h };
  }

  /**
   * The time buttons' box ({x0, y0, x1, y1}, CSS px) while they are shown, else null: Highlight names keep clear of it (owner
   * 2026-11-24, §102 row 6). Read from the page, never assumed to be in a corner (it moves); re-read at most every 250 ms of wall time.
   * @param {number} now wall ms
   */
  _clockKeepOut(now) {
    if (this._clockAtMs !== undefined && now - this._clockAtMs < 250 && now >= this._clockAtMs) return this._clockRect;
    this._clockAtMs = now; this._clockRect = null;
    const el = this._doc && this._doc.getElementById ? this._doc.getElementById('map-clock-slider') : null;
    if (el && el.style && el.style.display !== 'none' && el.getBoundingClientRect) {
      const b = el.getBoundingClientRect();
      if (b && b.width > 0 && b.height > 0) this._clockRect = { x0: b.left, y0: b.top, x1: b.right, y1: b.bottom };
    }
    return this._clockRect;
  }

  _hlEmit() { for (const fn of this._hlListeners.slice()) { try { fn(this._hl); } catch (err) { if (typeof console !== 'undefined') console.warn('[RealSkyLayer] highlight listener:', err && err.message); } } }

  /**
   * Light a set of objects and fade the rest. `h = { id, label, norads: Set, groups?, names?, line?, honesty, fade? = 0.7, stage? = 'both',
   * overlay?, hideBase?, clock?, pair?, story? }` (see docs/research/2026-11-floor4-hook.md). A second call with the same `id` swaps the sets
   * and leaves the overlay and the clock where they were; another `id` replaces the first. May be called before the data has loaded (it
   * draws when the data arrives). @returns {boolean} false when `h` has no id
   */
  setHighlight(h) {
    if (!h || h.id === undefined || h.id === null) return false;
    const prev = this._hl;
    const same = !!prev && prev.id === h.id;
    const norads = new Set(h.norads || []);
    if (h.pair) { if (Number.isFinite(h.pair.a)) norads.add(h.pair.a); if (Number.isFinite(h.pair.b)) norads.add(h.pair.b); }
    const next = { ...h, norads, fade: Number.isFinite(h.fade) ? Math.min(1, Math.max(0, h.fade)) : FADE_DEFAULT, stage: h.stage === 'globe' || h.stage === 'chart' ? h.stage : 'both' };
    if (same) {                                       // a swap of the sets: the overlay and the clock stay as they are
      if (!next.overlay) next.overlay = prev.overlay;
      next.clock = prev.clock;
    }
    const oldOv = prev ? prev.overlay || null : null, newOv = next.overlay || null;
    if (oldOv !== newOv) {
      if (oldOv && oldOv.dispose) oldOv.dispose();
      if (newOv && newOv.attach) newOv.attach(this._scene);
    }
    if (!same) {
      const c = next.clock;
      let skyMs = c && Number.isFinite(c.skyMs) ? c.skyMs : undefined;
      const hold = !!(c && c.hold);
      // hold freezes a sky value at set time (the live clock keeps running, so Off is "now"); an explicit skyMs held stays put too
      if (hold && skyMs === undefined) { const live = this._liveSkyMs(); if (Number.isFinite(live)) skyMs = live; }
      this._hlClock = skyMs !== undefined || hold ? { hold, skyMs } : null;
      this._hlClockSumS = 0;
    }
    this._hl = next;
    this._hlBuild();
    this._hlEmit();
    return true;
  }

  /** Off: the look's own buffer is back byte for byte, the clocks are restored, the overlay is disposed. @returns {boolean} false when nothing was on */
  clearHighlight() {
    const h = this._hl;
    if (!h) return false;
    this._hl = null;
    this._hlClearPending = false;
    if (h.overlay && h.overlay.dispose) h.overlay.dispose();
    this._hlClock = null;
    this._hlClockSumS = 0;
    this._hlMask = null; this._hlLit = null; this._hlHide = null; this._hlGroupIdx = null; this._hlGroupRgb = null; this._hlGroupHex = null; this._hlFaded = null;
    this._hlShowMask = null; this._hlKindOpts.groupKinds = null;
    this._ringsDrop();
    this._hlNameRows = new Int32Array(0); this._hlNameText = [];
    this._hlRestore();
    this._hlDomHide();
    this._applyHiddenDraw();
    this._lookReindex();
    this._lastPaintMs = -Infinity;
    this._hlEmit();
    return true;
  }

  /** The mask the globe's dot order and colours use (null when no highlight draws on the globe). */
  _hlGlobeMask() { return this._hl && this._hlMask && this._hl.stage !== 'chart' ? this._hlMask : null; }

  /** True when the highlight on carries `litLook` (Sky 44: lit dots bigger and lifted, the rest dimmer); absent = today's look exactly. */
  _litLook() { return !!this._hl && this._hl.litLook === true; }

  /** The smallest a lit dot is drawn, px: twice the base dot (4 mouse / 6 touch). */
  _litPx() { return (this._lookGlass !== null ? this._lookGlass : this._isGlass()) ? HL_LIT_PX_GLASS : HL_LIT_PX; }

  /**
   * Whether row i is drawn on the globe as far as the key's ticks go: its kind is shown, or the highlight on says `showHidden` (the Starlink layers, Sky 37) and
   * the row is lit. The one copy of that rule: every globe site that skips a hidden kind asks here. A faded row of a hidden kind stays hidden; the ticks are never touched.
   */
  _shownAt(i) {
    if (this._hideCls[this._cls[i]] !== 1) return true;
    const sm = this._hlShowMask;
    return this._hlGlobeMask() !== null && sm != null && sm[i] === 1;
  }

  /** The highlight on draws some lit rows even when the key hides their kind (`showHidden` on the highlight or on a group, on the globe). */
  _hlShowHidden() { return this._hlGlobeMask() !== null && this._hlShowMask != null; }

  /**
   * One byte per row, 1 = lit and drawn although its kind is hidden: every lit row when the highlight itself says `showHidden`, else the lit rows of the
   * groups that say it (a row in several groups counts when any of them does; Sky 48 B1). Null when none. Built in `_hlBuild`, never per frame.
   */
  _showMaskOf(h, mask, groups) {
    if (h.showHidden === true) return mask;
    let out = null;
    for (const g of groups) {
      if (!g || g.showHidden !== true) continue;
      if (!out) out = new Uint8Array(mask.length);
      const set = g.norads instanceof Set ? g.norads : new Set(g.norads || []);
      for (let i = 0; i < mask.length; i++) if (mask[i] === 1 && set.has(this._rows[i][0])) out[i] = 1;
    }
    return out;
  }

  /** The colours the current look draws (linear, 3 per row): the look's own array, else today's palette. */
  _hlSource() { return this._lookData && this._lookData.col ? this._lookData.col : this._lookBaseCol; }

  /** Everything the highlight derives from its sets: the mask, groups, names, hidden rows, the fade copy, page 1's faded colours. Runs on a set, never per frame. */
  _hlBuild() {
    const h = this._hl;
    if (!h || this._loadState !== 'ready' || !this._rows.length) { this._hlMask = null; this._ringsDrop(); return; }
    const rows = this._rows;
    const mask = maskOf(rows, h.norads);
    this._hlMask = mask;
    this._hlLit = litIndexes(mask);
    this._hlHide = h.hideBase ? mask : null;
    this._hlGroupIdx = groupIndexOf(rows, h.groups);
    this._hlGroupRgb = this._hlGroupIdx ? h.groups.map((g) => (g && g.color ? linearRgb(g.color) : null)) : null;
    this._hlGroupHex = this._hlGroupIdx ? h.groups.map((g) => (g && g.color ? g.color : null)) : null;
    this._hlKindOpts.kinds = kindMask(h.groupKinds, CLASS_NAMES);
    // per-group fields (Sky 48 B1, I-3): a group's own `kinds` for its colour (else the highlight's `groupKinds`), and its `showHidden` as one byte per row
    const grs = Array.isArray(h.groups) ? h.groups : [];
    this._hlKindOpts.groupKinds = grs.some((g) => g && Array.isArray(g.kinds)) ? grs.map((g) => (g ? kindMask(g.kinds, CLASS_NAMES) : null)) : null;
    this._hlShowMask = this._showMaskOf(h, mask, grs);
    // the names: the rows of `names` (its order is the priority) that are lit
    const rowsOf = [], text = [];
    if (h.names) for (const [norad, label] of h.names) { const r = this.rowOf(norad); if (r >= 0 && mask[r] === 1) { rowsOf.push(r); text.push(String(label)); } }
    this._hlNameRows = Int32Array.from(rowsOf);
    this._hlNameText = text;
    const nn = rowsOf.length;
    this._hlSx = new Float32Array(nn); this._hlSy = new Float32Array(nn); this._hlWid = new Float32Array(nn);
    this._hlBoxX = new Float32Array(nn); this._hlBoxY = new Float32Array(nn); this._hlBoxOk = new Uint8Array(nn);
    this._hlSide = new Int8Array(nn).fill(-1);
    this._hlHold = new Uint8Array(nn);
    this._hlSince = new Float64Array(nn).fill(-1);   // wall ms a name appeared (-1 = not shown last frame)
    this._hlSlideSide = new Int8Array(nn).fill(-1);  // the side the drawn offset is heading for
    this._hlSlideT0 = new Float64Array(nn); this._hlDrawDx = new Float32Array(nn); this._hlDrawDy = new Float32Array(nn);
    this._hlFromDx = new Float32Array(nn); this._hlFromDy = new Float32Array(nn);
    this._hlPrev = new Float32Array(3 * nn); this._hlPrevOk = new Uint8Array(nn); this._hlSpd = new Float32Array(nn).fill(-1);
    this._hlReadable = new Uint8Array(nn).fill(1); this._hlHidAt = new Float64Array(nn); this._hlPlSx = new Float32Array(nn); this._hlPlSy = new Float32Array(nn);
    this._hlSpdT = -1;
    this._hlLead = new Int32Array(nn).fill(-1); this._hlOrd = new Int32Array(nn); this._hlStN = new Int32Array(nn);
    this._hlStW = new Float32Array(nn); this._hlStH = new Float32Array(nn).fill(NAME_BOX_H); this._hlCx = new Float32Array(nn); this._hlCy = new Float32Array(nn);
    for (let k = 0; k < nn; k++) this._hlWid[k] = nameWidthPx(text[k]);
    this._hlLitBox.n = 0;
    if (this._hlLitBox.a.length < 4 * (RING_CAP + 2 * nn)) this._hlLitBox.a = new Float32Array(4 * (RING_CAP + 2 * nn));
    // (the slot arrays fill by index as slots first show, so they have holes: `for...of` yields undefined there; Sky 23 H3 found this on the second highlight)
    this._hlNameShown.forEach((s) => { s.row = -1; });
    this._hlRingShown.forEach((s) => { s.row = -1; });
    this._hlFaded = CLASS_COLORS.map((hex) => fadedHex(hex, h.fade));
    if (h.stage === 'chart') this._hlRestore(); else this._hlPaintCopy();
    this._ringsBuild();
    this._applyHiddenDraw();
    this._lookReindex();
    this._lastPaintMs = -Infinity;
  }

  /* ---- group orbit rings (Sky 48 B2): a lit group with `rings: true` draws the orbit planes it flies in, or its turn-back circles when it has no planes (ui/GroupRings.js) */

  /** The ring rule's answer for a set of NORAD numbers at sky time `t`, cached by the set (never per frame): `{ t, res }`, `res` = `ringRule`'s result. Rows the catalogue lacks are skipped. */
  _ringsOf(norads, t) {
    const list = Array.isArray(norads) ? norads : Array.from(norads || []);
    let s1 = 0, s2 = 0;
    for (const n of list) { s1 += n; s2 = (s2 + (n % 1000003) * (n % 999983)) % 1e12; }
    const key = `${list.length}:${s1}:${s2}`;
    const hit = this._grCache.get(key);
    if (hit && Math.abs(t - hit.t) <= GROUP_RING_RECLUSTER_S) return hit;
    const p = this._prop, members = [], R2D = 180 / Math.PI;
    for (const n of list) {
      const i = this.rowOf(n);
      if (i < 0) continue;
      let raan = ((p.raan0[i] + p.dRaan[i] * (t - p.epochS[i])) * R2D) % 360;   // the node at the sky time, not at the epoch (J2 drift)
      if (raan < 0) raan += 360;
      members.push({ incDeg: Math.atan2(p.sinI[i], p.cosI[i]) * R2D, raanDeg: raan, e: p.e[i], aKm: p.a[i], dRaanDegS: p.dRaan[i] * R2D });
    }
    const entry = { t, res: ringRule(members) };
    if (this._grCache.size >= 64) this._grCache.clear();
    this._grCache.set(key, entry);
    return entry;
  }

  /** How many orbit planes a set of objects flies in (0 when it is spread: it has turn-back circles instead, or nothing). @param {Iterable<number>} norads */
  ringCount(norads) {
    if (!this._prop || !this._rows.length) return 0;
    const res = this._ringsOf(norads, this.skySeconds()).res;
    return res.spread ? 0 : res.planes.length;
  }

  /** The rings now drawn, one entry per line: `{ groupId, type: 'plane'|'circle' }` (a spread group's band is two circle lines, north and south). */
  ringsDrawn() { return this._grLines.map((r) => ({ groupId: r.groupId, type: r.type })); }

  /** Whether the rings may show now: the globe, with the data in. */
  _ringsOnFloor() { return this.isActive() && this._loadState === 'ready' && this._floor === FLOOR_NAVCOM; }

  /** Take every group ring off the scene and free it (a clear, a swap, a rebuild). */
  _ringsDrop() {
    for (const r of this._grLines) {
      if (this._grGroup) this._grGroup.remove(r.line);
      r.line.geometry.dispose(); r.line.material.dispose();
    }
    this._grLines = [];
    this._ringNameClear();
  }

  /** Write one ring's points (scene units) into its fat line, in place. */
  _ringFill(r, t) {
    const S = Constants.SCENE_SCALE, tmp = this._tmp, n = ORBIT_SEGMENTS;
    if (r.type === 'plane') {
      const raan = r.raanDeg * Math.PI / 180 + r.driftDegS * (t - r.tBuilt) * Math.PI / 180;
      for (let k = 0; k <= n; k++) {
        const th = (k / n) * 2 * Math.PI;
        rotateInto(r.aKm * Math.cos(th), r.aKm * Math.sin(th), raan, 0, r.cosI, r.sinI, tmp, 3 * k);
      }
    } else {
      const lat = r.latDeg * Math.PI / 180, rad = r.radiusKm;
      for (let k = 0; k <= n; k++) {
        const th = (k / n) * 2 * Math.PI;
        tmp[3 * k] = rad * Math.cos(lat) * Math.cos(th); tmp[3 * k + 1] = rad * Math.sin(lat); tmp[3 * k + 2] = rad * Math.cos(lat) * Math.sin(th);
      }
    }
    const arr = r.line.geometry.attributes.instanceStart.data.array;
    for (let k = 0; k < n; k++) for (let c = 0; c < 6; c++) arr[6 * k + c] = tmp[3 * k + c] * S;
    r.line.geometry.attributes.instanceStart.data.needsUpdate = true;
  }

  /** Make one ring's fat line (group colour, 0.55 opacity, the Famous box's 0.3: `groupRingOpacity`; under the tapped ring) and fill it. */
  _ringAdd(spec, color, t, tBuilt = t) {
    const lg = new LineGeometry();
    lg.setPositions(new Float32Array(3 * (ORBIT_SEGMENTS + 1)));
    const line = new Line2(lg, new LineMaterial({ color: 0xffffff, linewidth: this._isGlass() ? GROUP_RING_PX_GLASS : GROUP_RING_PX, transparent: true, opacity: groupRingOpacity(spec.groupId), depthWrite: false }));
    line.material.color.set(color || '#ffffff');
    line.frustumCulled = false;
    line.renderOrder = Constants.RENDER_ORDER.SPACECRAFT_TRANSPARENT - 0.2;   // under the tapped ring (0) and its dark edge (-0.1)
    line.name = 'real-sky-group-ring';
    const v = this._getViewport();
    line.material.resolution.set(Math.max(1, v.w || 1), Math.max(1, v.h || 1));
    const r = { ...spec, line, tBuilt };   // tBuilt = the sky time the plane nodes belong to (a cached rule answer may be older than now)
    this._ringFill(r, t);
    if (!this._grGroup) {
      this._grGroup = new THREE.Group();
      this._grGroup.name = 'real-sky-group-rings';
      if (this._scene && this._scene.add) this._scene.add(this._grGroup);
    }
    this._grGroup.add(line);
    this._grLines.push(r);
  }

  /** Draw the rings of the groups that ask (`rings: true`), at most GROUP_RING_MAX, the biggest groups first. Runs on a set, never per frame. */
  _ringsBuild() {
    this._ringsDrop();
    const h = this._hl;
    if (!h || h.stage === 'chart' || !Array.isArray(h.groups) || !this._prop) return;
    const t = this.skySeconds();
    const ask = [];
    h.groups.forEach((g, k) => { if (g && g.rings === true && g.norads) ask.push({ g, k, size: g.norads.size !== undefined ? g.norads.size : g.norads.length }); });
    ask.sort((a, b) => b.size - a.size || a.k - b.k);
    for (const { g } of ask) {
      const entry = this._ringsOf(g.norads, t), res = entry.res;
      const id = g.id;
      if (!res.spread) {
        for (const pl of res.planes) {
          if (this._grLines.length >= GROUP_RING_MAX) break;
          const inc = pl.incDeg * Math.PI / 180;
          // the nodes are those of the cached answer's time (entry.t): drawn now, they move on by the drift since then (a swap 20 days on is not 20 days stale)
          this._ringAdd({ groupId: id, groupLabel: g.label || '', type: 'plane', raanDeg: pl.raanDeg, aKm: pl.aKm, incDeg: pl.incDeg, e: pl.e, cosI: Math.cos(inc), sinI: Math.sin(inc), driftDegS: pl.driftDegS }, g.color, t, entry.t);
        }
      } else {
        for (const c of res.circles) {
          for (const sign of [1, -1]) {
            if (this._grLines.length >= GROUP_RING_MAX) break;
            this._ringAdd({ groupId: id, groupLabel: g.label || '', type: 'circle', latDeg: sign * c.latDeg, radiusKm: c.heightKm + GP_HEIGHT_RADIUS_KM, incDeg: c.incDeg, e: c.e }, g.color, t);
          }
        }
      }
    }
    if (this._grGroup) this._grGroup.visible = this._ringsOnFloor();
    this._grLastMs = this._now();
  }

  /** Every ORBIT_REFRESH_MS: each plane's node moves on by its members' mean drift since it was drawn (the circles do not move); a clock far from where the rule ran runs it again. */
  _ringsTick(t) {
    const now = this._now();
    if (now - this._grLastMs < ORBIT_REFRESH_MS) return;
    this._grLastMs = now;
    for (const r of this._grLines) {
      if (Math.abs(t - r.tBuilt) > GROUP_RING_RECLUSTER_S) { this._ringsBuild(); return; }
    }
    for (const r of this._grLines) if (r.type === 'plane') this._ringFill(r, t);
  }

  /** Fill the layer's own colour copy from the look's colours and put it on every dot Points. */
  _hlPaintCopy() {
    if (!this._geo || !this._cls) return;
    const N = this._rows.length;
    if (!this._hlCol || this._hlCol.length !== 3 * N) {
      this._hlCol = new Float32Array(3 * N);
      this._hlAttr = new THREE.BufferAttribute(this._hlCol, 3);
      this._hlAttr.setUsage(THREE.DynamicDrawUsage);
    }
    const look = this._hl.litLook === true;
    this._hlOpts = { fade: this._hl.fade, grey: this._hlGrey, selected: this._selected, cls: this._cls, starlinkCls: CLS_STARLINK, groupIdx: this._hlGroupIdx, groupRgb: this._hlGroupRgb, kinds: this._hlKindOpts.kinds, groupKinds: this._hlKindOpts.groupKinds, lift: look ? HL_LIT_LIFT : 0, dim: look ? HL_DIM : 1 };
    fillHighlightColours(this._hlCol, this._hlSource(), this._hlMask, this._hlOpts);
    this._hlAttr.needsUpdate = true;
    this._hlColOn = true;
    this._geo.setAttribute('color', this._hlAttr);
    for (const g of this._lookGroups) if (!g.ring) g.geo.setAttribute('color', this._hlAttr);
  }

  /** Put the look's own colour attribute back on every dot Points (the fade copy stays allocated for the next set). */
  _hlRestore() {
    this._hlColOn = false;
    if (!this._geo || !this._baseColAttr) return;
    this._geo.setAttribute('color', this._baseColAttr);
    for (const g of this._lookGroups) if (!g.ring) g.geo.setAttribute('color', this._lookColAttr);
  }

  /** A look was (re)built while a highlight is on: the fade is drawn again over the new look's colours. */
  _hlAfterLook() {
    this._hlColOn = false;
    if (this._hl && this._hlMask && this._hl.stage !== 'chart') this._hlPaintCopy();
  }

  /** One row's colour in the fade copy after its lit state changed (the selected row is always drawn in its own colour). */
  _hlRow(i) {
    if (i < 0 || !this._hlColOn || !this._hlMask) return;
    this._hlOpts.selected = this._selected;
    rowColourInto(this._hlCol, this._hlSource(), i, this._hlMask[i] === 1 || i === this._selected, this._hlOpts);
    this._hlAttr.needsUpdate = true;
  }

  /**
   * Project row i into `_hlScr`: true when it is drawn on floor 4 now (its kind shown, not hidden by `hideBase`), in front of the camera, on
   * screen and not behind Earth. `m` = the view-projection elements, `cp` the camera position.
   */
  _hlProject(i, m, cp, W, H) {
    if (!this._shownAt(i)) return false;                                 // a hidden kind stays hidden, lit or not (unless the highlight says `showHidden`)
    if (this._hlHide !== null && this._hlHide[i] === 1) return false;
    const pos = this._pos, px = pos[3 * i], py = pos[3 * i + 1], pz = pos[3 * i + 2];
    const w = m[3] * px + m[7] * py + m[11] * pz + m[15];
    if (!(w > 1e-9)) return false;
    const x = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w * 0.5 + 0.5) * W;
    const y = (-(m[1] * px + m[5] * py + m[9] * pz + m[13]) / w * 0.5 + 0.5) * H;
    if (!(x >= 0 && x < W && y >= 0 && y < H)) return false;
    const RE = Constants.EARTH_RADIUS;
    const ex = px - cp.x, ey = py - cp.y, ez = pz - cp.z;
    const a = ex * ex + ey * ey + ez * ez, b = cp.x * ex + cp.y * ey + cp.z * ez, c = cp.x * cp.x + cp.y * cp.y + cp.z * cp.z - RE * RE;
    const disc = b * b - a * c;
    if (disc > 0) { const t1 = (-b - Math.sqrt(disc)) / a; if (t1 > 0 && t1 < 1) return false; }   // behind Earth
    this._hlScr.x = x; this._hlScr.y = y;
    return true;
  }

  /**
   * Names only while readable (§103 row 4): each name's pin speed on screen, from the object's OWN motion (this frame's position and last frame's,
   * both through THIS frame's camera, so a drag or a zoom ease adds nothing), CSS px per wall second, smoothed over about 0.3 s; then whether the
   * name may show (hidden above 80, back below 50 after 1 s). A frame with no usable sample leaves every state as it was. No allocation.
   * @param {ArrayLike<number>} m view-projection elements @param {number} W @param {number} H @param {number} now wall ms
   */
  _hlReadFrame(m, W, H, now) {
    const nn = this._hlNameRows.length, pos = this._pos, prev = this._hlPrev, ok = this._hlPrevOk, spd = this._hlSpd, rd = this._hlReadable;
    const dtS = this._hlSpdT >= 0 ? (now - this._hlSpdT) / 1000 : 0;
    this._hlSpdT = now;
    const sample = dtS > 0 && dtS <= 0.5;   // a longer gap (a sleeping tab) is no speed
    for (let k = 0; k < nn; k++) {
      const i = this._hlNameRows[k], o = 3 * k, px = pos[3 * i], py = pos[3 * i + 1], pz = pos[3 * i + 2];
      if (sample && ok[k] === 1) {
        const w1 = m[3] * px + m[7] * py + m[11] * pz + m[15], qx = prev[o], qy = prev[o + 1], qz = prev[o + 2];
        const w0 = m[3] * qx + m[7] * qy + m[11] * qz + m[15];
        if (w1 > 1e-9 && w0 > 1e-9) {
          const x1 = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w1 * 0.5 + 0.5) * W, y1 = (-(m[1] * px + m[5] * py + m[9] * pz + m[13]) / w1 * 0.5 + 0.5) * H;
          const x0 = ((m[0] * qx + m[4] * qy + m[8] * qz + m[12]) / w0 * 0.5 + 0.5) * W, y0 = (-(m[1] * qx + m[5] * qy + m[9] * qz + m[13]) / w0 * 0.5 + 0.5) * H;
          spd[k] = smoothSpeed(spd[k], Math.hypot(x1 - x0, y1 - y0) / dtS, dtS);
          const was = rd[k] === 1, nowOk = readableNext(was, spd[k], now - this._hlHidAt[k]);
          if (was && !nowOk) this._hlHidAt[k] = now;
          rd[k] = nowOk ? 1 : 0;
        }
      }
      prev[o] = px; prev[o + 1] = py; prev[o + 2] = pz; ok[k] = 1;
    }
  }

  /** Once per frame on floor 4: the overlay, then rings and names. */
  _hlFrame(t) {
    const h = this._hl;
    this._hlLitBox.n = 0;   // refilled below once the rings and names are placed
    if (h.overlay && h.overlay.update) h.overlay.update(t, this._getCamera());
    if (this._floor !== FLOOR_NAVCOM || h.stage === 'chart' || !this._hlMask) { this._hlDomHide(); return; }
    const cam = this._viewProj();
    if (!cam || !this._doc || !this._doc.body || !this._doc.createElement) { this._hlDomHide(); return; }
    const v = this._getViewport(), W = v.w, H = v.h, m = this._vp.elements, cp = cam.position;
    const glass = this._isGlass(), ringPx = glass ? HL_RING_PX_GLASS : HL_RING_PX;
    const now = this._now(), hold = this._hlHold, since = this._hlSince;
    this._hlReadFrame(m, W, H, now);
    // names first (the order of `names` is the priority); they are the rings too when the set is over RING_CAP
    const nn = this._hlNameRows.length, nsx = this._hlSx, nsy = this._hlSy, psx = this._hlPlSx, psy = this._hlPlSy, rd = this._hlReadable;
    for (let k = 0; k < nn; k++) {
      if (this._hlProject(this._hlNameRows[k], m, cp, W, H)) { nsx[k] = this._hlScr.x; nsy[k] = this._hlScr.y; } else { nsx[k] = NaN; nsy[k] = NaN; }
      // a name too fast to read is not placed (it neither takes a slot nor blocks another); its ring stays
      if (rd[k] === 1) { psx[k] = nsx[k]; psy[k] = nsy[k]; } else { psx[k] = NaN; psy[k] = NaN; }
    }
    this._hlGroupNames(ringPx);
    let po = this._hlPlace;
    if (!po) po = this._hlPlace = { max: 0, boxH: NAME_BOX_H, ringPx: 0, vw: 0, vh: 0, keepOut: null, snap: 1, side: null };
    po.max = glass ? NAMES_MAX_GLASS : NAMES_MAX; po.ringPx = ringPx; po.vw = W; po.vh = H; po.keepOut = this._keepOut;
    // more name stacks in view than the cap: place one fewer, the "+N more" box takes the last place (Sky 48 B4)
    let cands = 0;
    for (let k = 0; k < nn; k++) if (this._hlLead[k] === k) cands++;
    this._hlMoreOver = cands > po.max;
    if (this._hlMoreOver) po.max--;
    const snap = po.snap = this._snap(); po.side = this._hlSide; po.heights = this._hlStH;
    // a name shown less than HL_HOLD_MS ago keeps its place in the cap (wall time, not sky time); only a readable name is held
    po.keepOut2 = this._clockKeepOut(now);   // the time buttons' box, read from the page (they move: top right today)
    for (let k = 0; k < nn; k++) hold[k] = rd[k] === 1 && since[k] >= 0 && now - since[k] < HL_HOLD_MS ? 1 : 0;
    // a stack is held when any of its names is (a name shown alone keeps its place when another object arrives on its dot; Sky 42 review)
    for (let k = 0; k < nn; k++) { const L = this._hlLead[k]; if (L >= 0 && L !== k && hold[k] === 1) hold[L] = 1; }
    po.hold = hold;
    // each stack of names on one dot is ONE candidate (its lead's point, its widest name, its height); the other members are placed with it
    placeNames(nn, this._hlCx, this._hlCy, this._hlStW, po, this._hlBoxX, this._hlBoxY, this._hlBoxOk);
    this._hlMoreFrame(po, nn, ringPx);
    // rings
    const lit = this._hlLit, all = lit.length <= RING_CAP, lead = this._hlLead, ord = this._hlOrd;
    const rn = all ? lit.length : nn, rsx = all ? this._hlRingSx : nsx, rsy = all ? this._hlRingSy : nsy;
    if (all) {
      for (let k = 0; k < rn; k++) {
        if (this._hlProject(lit[k], m, cp, W, H)) { rsx[k] = this._hlScr.x; rsy[k] = this._hlScr.y; } else { rsx[k] = NaN; rsy[k] = NaN; }
      }
    }
    for (let k = 0; k < rn; k++) {
      const row = all ? lit[k] : this._hlNameRows[k];
      const on = rsx[k] === rsx[k] && (all || (lead[k] >= 0 && this._hlBoxOk[lead[k]] === 1) || rd[k] !== 1);   // over the cap a ring follows its name (its stack's); a too-fast name keeps its ring (the ring always shows)
      this._hlRingAt(k, on, row, rsx[k], rsy[k], ringPx);
      if (on) this._hlLitPush(rsx[k] - ringPx / 2, rsy[k] - ringPx / 2, ringPx, ringPx);
    }
    for (let k = rn; k < this._hlRingShown.length; k++) this._hlRingAt(k, false, -1, NaN, NaN, ringPx);
    for (let k = 0; k < nn; k++) {
      const L = lead[k];
      if (L < 0 || this._hlBoxOk[L] !== 1) { since[k] = -1; this._hlSlideSide[k] = -1; this._hlNameAt(k, false, 0, 0); continue; }
      if (since[k] < 0) since[k] = now;
      const stepY = ord[k] * (NAME_BOX_H + STACK_GAP);   // a member sits below the ones before it; its right edge is the lead's
      const x = this._hlBoxX[L] + this._hlStW[L] - this._hlWid[k], y = this._hlBoxY[L] + stepY;
      const s = this._hlSide[L], to = sideOffset(s, this._hlWid[k], this._hlStH[L], ringPx, NAME_GAP, this._hlOff);
      to.y += stepY;
      if (this._hlSlideSide[k] < 0) {                    // just appeared: at its target, no slide (it fades in)
        this._hlSlideSide[k] = s; this._hlSlideT0[k] = -Infinity; this._hlDrawDx[k] = to.x; this._hlDrawDy[k] = to.y;
      } else if (this._hlSlideSide[k] !== s) {           // a new side: ease from wherever the box is drawn now
        this._hlFromDx[k] = this._hlDrawDx[k]; this._hlFromDy[k] = this._hlDrawDy[k];
        this._hlSlideSide[k] = s; this._hlSlideT0[k] = now;
      }
      const u = (now - this._hlSlideT0[k]) / HL_SLIDE_MS;
      if (!(u >= 0 && u < 1)) { this._hlDrawDx[k] = to.x; this._hlDrawDy[k] = to.y; this._hlNameAt(k, true, x, y); this._hlLitPush(x, y, this._hlWid[k], NAME_BOX_H); continue; }
      const e = u * u * (3 - 2 * u), fx = this._hlFromDx[k], fy = this._hlFromDy[k];   // smoothstep
      const dx = fx + (to.x - fx) * e, dy = fy + (to.y - fy) * e;
      this._hlDrawDx[k] = dx; this._hlDrawDy[k] = dy;
      const sx = Math.round((nsx[L] + dx) * snap) / snap, sy = Math.round((nsy[L] + dy) * snap) / snap;
      this._hlNameAt(k, true, sx, sy);
      this._hlLitPush(sx, sy, this._hlWid[k], NAME_BOX_H);
    }
    for (let k = nn; k < this._hlNameEls.length; k++) this._hlNameAt(k, false, 0, 0);   // boxes left over from a longer list
  }

  /**
   * Group this frame's placeable names into stacks (Sky 42): names whose points lie within half a ring of an earlier stack's lead stack with it (the
   * first in priority order is the lead); a name already stacked stays until it is more than a ring away, so a pair at the edge does not flicker.
   * Fills `_hlLead` (the lead's index; -1 = not placeable), `_hlOrd` (place in the stack, 0 = top), and per lead `_hlStN` (members), `_hlStW`
   * (widest name), `_hlStH` (stack height) and `_hlCx/_hlCy` (the candidate's point; NaN for a non-lead). No allocation.
   */
  _hlGroupNames(ringPx) {
    const nn = this._hlNameRows.length, px = this._hlPlSx, py = this._hlPlSy, lead = this._hlLead, ord = this._hlOrd, stN = this._hlStN, stW = this._hlStW;
    const stH = this._hlStH, wid = this._hlWid, cx = this._hlCx, cy = this._hlCy, join = ringPx / 2;
    for (let k = 0; k < nn; k++) {
      const old = lead[k];
      lead[k] = -1; ord[k] = 0; stH[k] = NAME_BOX_H; stW[k] = wid[k]; cx[k] = NaN; cy[k] = NaN;
      if (!(px[k] === px[k]) || !(py[k] === py[k])) continue;
      let L = -1;
      if (old >= 0 && old < k && lead[old] === old && Math.hypot(px[k] - px[old], py[k] - py[old]) <= ringPx) L = old;
      else for (let j = 0; j < k; j++) if (lead[j] === j && Math.hypot(px[k] - px[j], py[k] - py[j]) < join) { L = j; break; }
      if (L < 0) { lead[k] = k; stN[k] = 1; cx[k] = px[k]; cy[k] = py[k]; }
      else { lead[k] = L; ord[k] = stN[L]++; if (wid[k] > stW[L]) stW[L] = wid[k]; }
    }
    for (let k = 0; k < nn; k++) if (lead[k] === k) stH[k] = stackHeight(stN[k]);
  }

  /** Adds one box (x, y, w, h; CSS px) to this frame's list of lit rings and name boxes (no allocation; silently full at capacity). */
  _hlLitPush(x, y, w, h) {
    const b = this._hlLitBox, i = b.n * 4;
    if (i + 4 > b.a.length) return;
    b.a[i] = x; b.a[i + 1] = y; b.a[i + 2] = w; b.a[i + 3] = h;
    b.n++;
  }

  /**
   * The lit objects' rings and name boxes drawn this frame, `{ n, a }`: `a` holds x, y, w, h (CSS px) for each of the first `n` boxes. One shared
   * object, refilled every frame (never copy it per frame); `n` is 0 with no highlight, off the globe, or while the names are hidden. The globe's
   * city names read it and give way to what it holds (Sky 30 F).
   * @returns {{n:number, a:Float32Array}}
   */
  litBoxes() { return this._hlLitBox; }

  /** The kind's colour for a lit row's ring (a group's own colour when it has one and the highlight's `groupKinds` allows the kind; Starlink only by default). */
  _hlRingColour(row) {
    const gi = this._hlGroupIdx;
    if (gi !== null && gi[row] >= 0 && groupKindOn(this._hlKindOpts, this._cls[row], gi[row]) && this._hlGroupHex[gi[row]]) return this._hlGroupHex[gi[row]];
    return CLASS_COLORS[this._cls[row]] || '#ffffff';
  }

  /**
   * Slot k's ring: shown with its centre at (x, y) with the row's colour, or hidden. Shows and hides fade (HL_FADE_MS). The ring sits at left:0 top:0 and
   * moves by `transform`, at the UNROUNDED position (the browser places it on the dot to a fraction of a device pixel; rounding the corner moved it
   * up to half a pixel off the dot). A style is written only when its value changed.
   */
  _hlRingAt(k, on, row, x, y, ringPx) {
    let el = this._hlRingEls[k];
    if (!el) {
      if (!on) return;
      el = this._doc.createElement('div');
      el.style.cssText = ['position:fixed', 'left:0', 'top:0', 'display:block', 'visibility:hidden', 'opacity:0', 'pointer-events:none', 'z-index:35', 'box-sizing:border-box', 'border-radius:50%',
        'box-shadow:0 0 0 1px rgba(0,0,0,0.75), inset 0 0 0 1px rgba(0,0,0,0.75)'].join(';');
      el.id = `real-sky-hl-ring-${k}`;
      this._doc.body.appendChild(el);
      this._hlRingEls[k] = el;
      this._hlRingShown[k] = { on: false, x: NaN, y: NaN, row: -1, px: 0 };
    }
    const s = this._hlRingShown[k] || (this._hlRingShown[k] = { on: false, x: NaN, y: NaN, row: -1, px: 0 });   // a hole: a fresh record
    if (!on) { if (s.on) { hlHide(el); s.on = false; this._hlDomOn = this._hlAnyOn(); } return; }
    if (s.px !== ringPx) { el.style.width = `${ringPx}px`; el.style.height = `${ringPx}px`; s.px = ringPx; }
    if (s.row !== row) { el.style.border = `2px solid ${this._hlRingColour(row)}`; s.row = row; }
    const rx = x - ringPx / 2, ry = y - ringPx / 2;
    if (rx !== s.x || ry !== s.y) { el.style.transform = `translate3d(${rx}px, ${ry}px, 0)`; s.x = rx; s.y = ry; }
    if (!s.on) { hlShow(el); s.on = true; this._hlDomOn = true; }
  }

  /** Slot k's name box: shown with its top-left at (x, y) (already on the device-pixel grid, so the text is crisp), or hidden. Moves by `transform` from left:0 top:0. Shows and hides fade (HL_FADE_MS). Tapping it selects the object and turns the globe to it. */
  _hlNameAt(k, on, x, y) {
    let el = this._hlNameEls[k];
    if (!el) {
      if (!on) return;
      el = this._doc.createElement('div');
      el.style.cssText = ['position:fixed', 'left:0', 'top:0', 'display:block', 'visibility:hidden', 'opacity:0', 'pointer-events:auto', 'cursor:pointer', 'z-index:35', 'max-width:260px', 'box-sizing:border-box', 'padding:3px 7px',
        'border-radius:4px', 'border-left:3px solid #ffffff', 'background:rgba(8,12,22,0.88)', 'color:#e8eefc', 'font-family:var(--font-mono)', 'font-size:12px',
        'line-height:1.3', 'white-space:nowrap', 'overflow:hidden', 'text-overflow:ellipsis', 'user-select:none', '-webkit-user-select:none'].join(';');
      el.id = `real-sky-hl-name-${k}`;
      if (el.addEventListener) {
        el.addEventListener('pointerdown', (e) => { if (e && e.stopPropagation) e.stopPropagation(); });
        el.addEventListener('click', (e) => {
          if (e && e.stopPropagation) e.stopPropagation();
          const r = k < this._hlNameRows.length ? this._hlNameRows[k] : -1;
          if (r >= 0) { this.select(r); this.flyTo(r); }
        });
      }
      this._doc.body.appendChild(el);
      this._hlNameEls[k] = el;
      this._hlNameShown[k] = { on: false, x: NaN, y: NaN, row: -1 };
    }
    const s = this._hlNameShown[k] || (this._hlNameShown[k] = { on: false, x: NaN, y: NaN, row: -1 });   // a hole: a fresh record
    if (!on) { if (s.on) { hlHide(el); s.on = false; this._hlDomOn = this._hlAnyOn(); } return; }
    const row = this._hlNameRows[k];
    if (s.row !== row) { el.textContent = this._hlNameText[k]; el.style.borderLeftColor = this._hlRingColour(row); s.row = row; }
    if (x !== s.x || y !== s.y) { el.style.transform = `translate3d(${x}px, ${y}px, 0)`; s.x = x; s.y = y; }
    if (!s.on) { hlShow(el); s.on = true; this._hlDomOn = true; }
  }

  _hlAnyOn() {
    for (const s of this._hlRingShown) if (s && s.on) return true;
    for (const s of this._hlNameShown) if (s && s.on) return true;
    return this._hlMoreShown.on;
  }

  /**
   * "+N more" (Sky 48 B4): with more name stacks in view than the cap, `_hlFrame` placed one fewer and this puts one more box in the name style reading
   * "+N more" (N = the names in view not placed) at the first unplaced name's dot (the next one when that spot is taken or off screen, at most
   * HL_MORE_TRIES). Otherwise it hides the box. The box is a label, not a button.
   */
  _hlMoreFrame(po, nn, ringPx) {
    this._hlMoreN = 0;
    let shown = false, text = '';
    const out = this._hlMoreXY;
    if (this._hlMoreOver) {
      const lead = this._hlLead, ok = this._hlBoxOk;
      let n = 0;
      for (let k = 0; k < nn; k++) if (lead[k] >= 0 && ok[lead[k]] !== 1) n++;
      if (n > 0) {
        text = `+${n} more`;
        const w = nameWidthPx(text);
        for (let k = 0, tries = 0; k < nn && tries < HL_MORE_TRIES; k++) {
          if (lead[k] !== k || ok[k] === 1) continue;
          tries++;
          if (placeMore(nn, this._hlCx, this._hlCy, this._hlStW, po, ok, this._hlCx[k], this._hlCy[k], w, NAME_BOX_H, out)) { shown = true; this._hlMoreN = n; break; }
        }
        if (shown) this._hlLitPush(out.x, out.y, w, NAME_BOX_H);
      }
    }
    this._hlMoreAt(shown, out.x, out.y, text);
  }

  /** The "+N more" box: shown with its top-left at (x, y) with this text, or hidden (fades like a name box). */
  _hlMoreAt(on, x, y, text) {
    const s = this._hlMoreShown;
    let el = this._hlMoreEl;
    if (!el) {
      if (!on || !this._doc || !this._doc.body || !this._doc.createElement) return;
      el = this._doc.createElement('div');
      el.style.cssText = ['position:fixed', 'left:0', 'top:0', 'display:block', 'visibility:hidden', 'opacity:0', 'pointer-events:none', 'z-index:35', 'max-width:260px', 'box-sizing:border-box', 'padding:3px 7px',
        'border-radius:4px', 'border-left:3px solid #8a96b0', 'background:rgba(8,12,22,0.88)', 'color:#c8d2ea', 'font-family:var(--font-mono)', 'font-size:12px',
        'line-height:1.3', 'white-space:nowrap', 'overflow:hidden', 'text-overflow:ellipsis', 'user-select:none', '-webkit-user-select:none'].join(';');
      el.id = 'real-sky-hl-more';
      this._doc.body.appendChild(el);
      this._hlMoreEl = el;
    }
    if (!on) { if (s.on) { hlHide(el); s.on = false; this._hlDomOn = this._hlAnyOn(); } return; }
    if (s.text !== text) { el.textContent = text; s.text = text; }
    if (x !== s.x || y !== s.y) { el.style.transform = `translate3d(${x}px, ${y}px, 0)`; s.x = x; s.y = y; }
    if (!s.on) { hlShow(el); s.on = true; this._hlDomOn = true; }
  }

  /** How many lit names in view the cap left out, as the "+N more" box reads now (0 when it is not shown). */
  hlNamesMore() { return this._hlMoreN; }

  /** Hide every ring and name box (another floor, page 1, Off). */
  _hlDomHide() {
    this._hlLitBox.n = 0;
    this._hlSpdT = -1;      // off the globe: the speed clock restarts (no sample across the gap)
    this._hlMoreN = 0;
    if (!this._hlDomOn) return;
    this._hlSince.fill(-1); this._hlSlideSide.fill(-1);   // hidden at once: a name that comes back is new (no hold, no slide)
    for (let k = 0; k < this._hlRingEls.length; k++) { const s = this._hlRingShown[k]; if (s && s.on) { hlHideNow(this._hlRingEls[k]); s.on = false; } }
    for (let k = 0; k < this._hlNameEls.length; k++) { const s = this._hlNameShown[k]; if (s && s.on) { hlHideNow(this._hlNameEls[k]); s.on = false; } }
    if (this._hlMoreEl && this._hlMoreShown.on) { hlHideNow(this._hlMoreEl); this._hlMoreShown.on = false; }
    this._hlDomOn = false;
  }

  /** The rings and name boxes now on screen: [{kind, row, x, y, w, h}] (probes and tests; allocates, not for the frame loop). */
  highlightMarks() {
    const out = [];
    this._hlRingEls.forEach((el, k) => { const s = this._hlRingShown[k]; if (s && s.on) out.push({ kind: 'ring', row: s.row, x: s.x, y: s.y, w: s.px, h: s.px, el }); });
    this._hlNameEls.forEach((el, k) => { const s = this._hlNameShown[k]; if (s && s.on) out.push({ kind: 'name', row: s.row, x: s.x, y: s.y, w: this._hlWid[k], h: NAME_BOX_H, text: this._hlNameText[k], el }); });
    return out;
  }

  /**
   * Where row i is on floor 4 right now, for the Highlight menu's list ("behind Earth, tap to turn"; Sky 23 H3): 'front' (drawn on screen),
   * 'behind' (Earth is in the way), 'off' (off screen or behind the camera), 'hidden' (its kind is switched off in the key), or '' when it
   * cannot be told (another floor, no data). Reads the camera; called a few times a second by the card, never per frame.
   * @param {number} i row index @returns {''|'front'|'behind'|'off'|'hidden'}
   */
  rowView(i) {
    if (this._floor !== FLOOR_NAVCOM || !this._pos || !this._cls || !(i >= 0 && i < this._rows.length)) return '';
    if (!this._shownAt(i)) return 'hidden';
    const cam = this._viewProj();
    if (!cam) return '';
    const v = this._getViewport(), W = v.w, H = v.h, m = this._vp.elements, cp = cam.position;
    const pos = this._pos, px = pos[3 * i], py = pos[3 * i + 1], pz = pos[3 * i + 2];
    const w = m[3] * px + m[7] * py + m[11] * pz + m[15];
    if (!(w > 1e-9)) return 'off';
    const x = ((m[0] * px + m[4] * py + m[8] * pz + m[12]) / w * 0.5 + 0.5) * W;
    const y = (-(m[1] * px + m[5] * py + m[9] * pz + m[13]) / w * 0.5 + 0.5) * H;
    const RE = Constants.EARTH_RADIUS;
    const ex = px - cp.x, ey = py - cp.y, ez = pz - cp.z;
    const a = ex * ex + ey * ey + ez * ez, b = cp.x * ex + cp.y * ey + cp.z * ez, c = cp.x * cp.x + cp.y * cp.y + cp.z * cp.z - RE * RE;
    const disc = b * b - a * c;
    if (disc > 0) { const t1 = (-b - Math.sqrt(disc)) / a; if (t1 > 0 && t1 < 1) return 'behind'; }
    return x >= 0 && x < W && y >= 0 && y < H ? 'front' : 'off';
  }

  /** Search by name or NORAD number: opens the best match's card, highlights its dot (also for a hidden kind: an explicit ask); on floor 4 the globe turns to it. @returns {number} row index or -1 */
  search(query) {
    if (this._loadState !== 'ready') return -1;
    const i = searchRows(this._rows, query);
    if (i >= 0) { this.select(i); this.flyTo(i); }
    else if (this._card && this._card.setNoMatch) this._card.setNoMatch(String(query == null ? '' : query).trim());
    return i;
  }

  dispose() {
    this.clearHighlight();
    for (const o of this._hlRingEls.concat(this._hlNameEls, [this._hlMoreEl])) if (o && o.parentNode) o.parentNode.removeChild(o);
    this._hlRingEls = []; this._hlRingShown = []; this._hlNameEls = []; this._hlNameShown = []; this._hlDomOn = false;
    this._hlMoreEl = null; this._hlMoreShown = { on: false, x: NaN, y: NaN, text: '' }; this._hlMoreN = 0;
    this._hlListeners = [];
    this._lookDrop();
    if (this._scene && this._scene.remove) {
      for (const o of [this._points, this._hiPoints, this._orbitLine, this._hoverOrbit, this._grGroup]) if (o) this._scene.remove(o);
    }
    for (const o of [this._points, this._hiPoints, this._orbitLine, this._hoverOrbit]) {
      if (o) { o.geometry.dispose(); o.material.dispose(); }
    }
    if (this._orbitShadow) this._orbitShadow.material.dispose();   // its geometry is the ring's, disposed above
    if (this._canvas && this._canvas.parentNode) this._canvas.parentNode.removeChild(this._canvas);
    this._canvas = null; this._ctx = null;
    this.hoverClear();
    for (const o of [this._hoverRing, this._hoverLabel]) if (o && o.parentNode) o.parentNode.removeChild(o);
    this._hoverRing = null; this._hoverLabel = null;
    this._hoverResetShown();
  }

  /* --- opening dive (lane sky-dive-1118) ---
   * The opening dive (test switch ?dive=1, ui/OpeningDive.js) flies the camera from the globe down to the ship through the real
   * dots. No floor holds the layer then (`_floor` is null), so these methods carry the dots: `diveBegin()` turns them on at
   * opacity 0, `diveSetAlpha(a)` fades them, `diveTick()` moves them (update() returns early without a floor), `diveEnd()`
   * puts everything back to today's floor 4-5 rules. The material is only made transparent in here and restored by diveEnd(). */

  /** Start the one fetch of data/sky.json now (the switch-on menu start calls it); never waits. @returns {Promise} */
  preload() {
    if (this._loadState === 'idle' || this._loadState === 'failed') this._loadPromise = this._load();
    return this._loadPromise || Promise.resolve();
  }

  /** True from diveBegin() to diveEnd(). */
  diveOn() { return this._dive === true; }

  /** The dots' current dive opacity (0..1). */
  diveAlpha() { return this._diveAlpha > 0 ? this._diveAlpha : 0; }

  diveBegin() {
    this._dive = true;
    this._diveAlpha = 0;
    this.preload();
    this._diveMaterial(0);
    this._apply();
  }

  /** Set the dots' opacity (0 hides them). Re-applies the gates when the dots turn on or off. */
  diveSetAlpha(a) {
    if (this._dive !== true) return;
    const v = a > 0 ? (a < 1 ? a : 1) : 0;
    const flip = (v > 0) !== (this._diveAlpha > 0);
    this._diveAlpha = v;
    this._diveMaterial(v);
    if (flip) this._apply();
  }

  /** One frame of the dive: propagate and draw the dots at the sky's current time. No-op until the data is ready. */
  diveTick() {
    if (this._dive !== true || this._loadState !== 'ready') return;
    this._propagateBatch(this.skySeconds());
  }

  diveEnd() {
    if (this._dive !== true) return;
    this._dive = false;
    this._diveAlpha = 0;
    if (this._points) {
      const m = this._points.material;
      if (m.transparent !== this._glareB || m.opacity !== 1) { m.transparent = this._glareB; m.opacity = 1; m.needsUpdate = true; }
    }
    this._apply();
  }

  /** @private the dots' material for opacity `v`: transparent only while the dive runs. */
  _diveMaterial(v) {
    if (!this._points) return;
    const m = this._points.material;
    if (m.transparent !== true) { m.transparent = true; m.needsUpdate = true; }
    m.opacity = v * DIVE_PEAK;
  }
}

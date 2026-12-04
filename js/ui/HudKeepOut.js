/**
 * HudKeepOut.js — where the HUD's panels are, so a label drawn on a canvas never sits on one (Sky 55, fix round 2, F1 and F2).
 *
 * Floor 3's route map draws its arc labels, route labels and badges on full-screen canvases UNDER the page's panels (radio, NEXT, the
 * route panel, the iPad buttons). At 5 u a label at the view's right edge lay on the radio's text. This module reads the rectangles of the
 * visible panels and offers the pure helpers a canvas needs: a first free place for a box, and a clip that leaves the panels out.
 *
 *   - `HudKeepOut.rects()`: the visible, painted, not-full-screen DOM elements (outermost only), padded, as `{l, t, r, b}` in CSS px.
 *     One shallow walk with an element cap, refreshed at most twice a second and on resize (never per frame); the same array comes
 *     back until the set changes, `rev()` moves with it.
 *   - `placeBox(...)`: the first candidate whose box is inside the view, clear of every panel and of every box already placed.
 *   - `clipOutRects(g, w, h, rects)`: clip the 2D context to the view minus the rectangles (lines go behind a panel, never across it).
 *
 * Headless-safe: with no document `rects()` is empty and `textWidth` falls back to a 6.2 px glyph.
 *
 * @module ui/HudKeepOut
 */

import { mono } from '../core/Typeface.js';

/** The set is read again after this many ms at the soonest (twice a second). */
export const KEEP_OUT_REFRESH_MS = 500;
/** A panel's rectangle is grown by this much on every side. */
export const KEEP_OUT_PAD_PX = 4;
/** An element smaller than this is not a panel (a dot, a hairline). */
const MIN_W_PX = 12;
const MIN_H_PX = 8;
/** A walk goes this deep and visits this many elements at most. */
const MAX_DEPTH = 7;
const MAX_VISITS = 1500;
/** An element at least this share of the view in both directions is a backdrop, not a panel. */
const FULL_SCREEN_SHARE = 0.9;
/** The canvases of the route map: never panels. */
const OWN_IDS = new Set(['ladder-prox-overlay', 'route-map-canvas', 'daughter-reach-bubble']);
/** The width a character is taken to have in a mono 10 px label when no canvas can measure it. */
const FALLBACK_GLYPH_PX = 6.2;

export function boxesOverlap(a, b) { return a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t; }

/** @returns {boolean} the box touches any rectangle of the list */
export function boxHitsAny(box, list) {
  if (!list) return false;
  for (const o of list) if (boxesOverlap(box, o)) return true;
  return false;
}

/** @returns {boolean} the box lies inside `{viewW, viewH}`, `margin` px from every edge */
export function boxInView(box, view, margin = 0) {
  return box.l >= margin && box.t >= margin && box.r <= view.viewW - margin && box.b <= view.viewH - margin;
}

/** A short string that changes when a rectangle list does (cache keys). */
export function rectsKey(rects) {
  if (!rects || !rects.length) return '';
  let s = '';
  for (const r of rects) s += `${Math.round(r.l)},${Math.round(r.t)},${Math.round(r.r)},${Math.round(r.b)};`;
  return s;
}

let _measureCtx; // undefined = not tried; null = none
const _widths = new Map();

/** The width of a text in the canvas mono face at `px`, measured once and kept; 6.2 px a character where no canvas exists (tests). */
export function textWidth(text, px = 10) {
  const key = `${px}|${text}`;
  const hit = _widths.get(key);
  if (hit !== undefined) return hit;
  if (_measureCtx === undefined) {
    _measureCtx = null;
    try {
      if (typeof document !== 'undefined' && document.createElement) {
        const c = document.createElement('canvas');
        _measureCtx = c.getContext ? c.getContext('2d') : null;
      }
    } catch (_e) { _measureCtx = null; }
  }
  let w = String(text).length * FALLBACK_GLYPH_PX;
  if (_measureCtx && _measureCtx.measureText) {
    try {
      _measureCtx.font = mono(px);
      const m = _measureCtx.measureText(String(text)).width;
      if (Number.isFinite(m) && m > 0) w = m;
    } catch (_e) { /* keep the fallback */ }
  }
  if (_widths.size > 400) _widths.clear();
  _widths.set(key, w);
  return w;
}

/**
 * The first candidate whose box fits: inside the view, clear of every panel and of every box already placed.
 * @template T
 * @param {{cands: T[], boxAt: (c: T) => {l,t,r,b}, view: {viewW:number, viewH:number}, keepOut?: Array, placed?: Array, margin?: number}} o
 * @returns {{cand: T, box: {l,t,r,b}}|null} null: nothing fits, the label is dropped
 */
export function placeBox({ cands, boxAt, view, keepOut = null, placed = null, margin = 0 }) {
  for (const cand of cands) {
    const box = boxAt(cand);
    if (!boxInView(box, view, margin)) continue;
    if (boxHitsAny(box, keepOut) || boxHitsAny(box, placed)) continue;
    return { cand, box };
  }
  return null;
}

/**
 * Clip a 2D context to the view minus the rectangles (call between `save()` and `restore()`): what is drawn afterwards passes behind
 * every rectangle. One even-odd clip per rectangle, so rectangles that overlap leave no hole.
 */
export function clipOutRects(g, w, h, rects) {
  if (!g || !rects || !rects.length || !g.clip) return;
  for (const r of rects) {
    g.beginPath();
    g.rect(0, 0, w, h);
    g.rect(r.l, r.t, Math.max(0, r.r - r.l), Math.max(0, r.b - r.t));
    g.clip('evenodd');
  }
}

const ALPHA_RE = /rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(?:,\s*([\d.]+)\s*)?\)/;
const colourAlpha = (c) => {
  if (!c || c === 'transparent') return 0;
  const m = ALPHA_RE.exec(c);
  if (!m) return 1;
  return m[1] === undefined ? 1 : parseFloat(m[1]);
};

export class HudKeepOut {
  /**
   * @param {object} [deps]
   * @param {Document|null} [deps.doc] default: the page's document
   * @param {Window|null} [deps.win] default: the page's window
   * @param {() => number} [deps.now] ms clock (default `performance.now`)
   */
  constructor(deps = {}) {
    this._doc = deps.doc !== undefined ? deps.doc : (typeof document !== 'undefined' ? document : null);
    this._win = deps.win !== undefined ? deps.win : (typeof window !== 'undefined' ? window : null);
    this._now = typeof deps.now === 'function' ? deps.now : () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    this._rects = [];
    this._key = '';
    this._rev = 0;
    this._at = -Infinity;
    this._dirty = true;
    this._scans = 0;
    this._onResize = () => { this._dirty = true; };
    if (this._win && this._win.addEventListener) this._win.addEventListener('resize', this._onResize);
  }

  /** How many times the page was walked (tests: never per frame). */
  scans() { return this._scans; }
  /** Moves when the set of rectangles changes. */
  rev() { return this._rev; }
  /** Read the page again at the next `rects()`. */
  invalidate() { this._dirty = true; }

  /** @returns {Array<{l:number,t:number,r:number,b:number}>} the same array until the set changes */
  rects() {
    if (!this._doc || !this._doc.body) return this._rects;
    const t = this._now();
    if (!this._dirty && t - this._at < KEEP_OUT_REFRESH_MS) return this._rects;
    this._dirty = false;
    this._at = t;
    let next = [];
    try { next = this._scan(); } catch (_e) { next = this._rects; }
    const key = rectsKey(next);
    if (key !== this._key) { this._key = key; this._rects = next; this._rev++; }
    return this._rects;
  }

  /** @private One shallow walk of the page. */
  _scan() {
    this._scans++;
    const win = this._win;
    const vw = (win && win.innerWidth) || 1629, vh = (win && win.innerHeight) || 998;
    const out = [];
    let visits = 0;
    const cs = (e) => (win && win.getComputedStyle ? win.getComputedStyle(e) : null);
    const visit = (el, depth) => {
      for (const c of Array.from(el.children || [])) {
        if (++visits > MAX_VISITS) return;
        if (OWN_IDS.has(c.id)) continue;
        const st = cs(c);
        if (!st || st.display === 'none' || !(parseFloat(st.opacity) > 0.02)) continue;
        const r = c.getBoundingClientRect();
        const w = r.width, h = r.height;
        const seen = st.visibility !== 'hidden' && w >= MIN_W_PX && h >= MIN_H_PX
          && r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh;
        const full = w >= vw * FULL_SCREEN_SHARE && h >= vh * FULL_SCREEN_SHARE;
        if (seen && !full) {
          const painted = colourAlpha(st.backgroundColor) > 0.02
            || (parseFloat(st.borderTopWidth) > 0 && st.borderTopStyle !== 'none' && colourAlpha(st.borderTopColor) > 0.02)
            || (parseFloat(st.borderLeftWidth) > 0 && st.borderLeftStyle !== 'none' && colourAlpha(st.borderLeftColor) > 0.02)
            || (st.backgroundImage && st.backgroundImage !== 'none')
            || /^(CANVAS|IMG|SVG|BUTTON|INPUT|SELECT|TEXTAREA|VIDEO)$/i.test(c.tagName)
            || Array.from(c.childNodes || []).some((n) => n.nodeType === 3 && /\S/.test(n.nodeValue || ''));
          if (painted) {
            out.push({ l: r.left - KEEP_OUT_PAD_PX, t: r.top - KEEP_OUT_PAD_PX, r: r.right + KEEP_OUT_PAD_PX, b: r.bottom + KEEP_OUT_PAD_PX });
            continue;   // outermost only
          }
        }
        if (depth < MAX_DEPTH) visit(c, depth + 1);
      }
    };
    visit(this._doc.body, 0);
    return out;
  }

  dispose() {
    if (this._win && this._win.removeEventListener) this._win.removeEventListener('resize', this._onResize);
    this._rects = []; this._key = '';
  }
}

let _shared = null;
/** The page's one reader (ProxOverlay and RouteMap both ask it; built at the first ask). */
export function sharedHudKeepOut() {
  if (!_shared) _shared = new HudKeepOut();
  return _shared;
}

// The boxes the arc labels hold on one canvas, for the route map's labels on another (a label never lies on one already placed).
let _arcBoxes = [];
/** ProxOverlay publishes the boxes its arc labels and legend line hold (empty when its map is not drawn). */
export function publishArcLabelBoxes(boxes) { _arcBoxes = Array.isArray(boxes) ? boxes : []; }
/** @returns {Array<{l,t,r,b}>} the arc labels' boxes of the last map frame */
export function arcLabelBoxes() { return _arcBoxes; }

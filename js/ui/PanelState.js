/**
 * PanelState.js — what is ticked on the floor 4 globe panel, and the rules that move it (Sky 48 lane C; DECISIONS §122 row 3; plan
 * tmp/plans/sky-1130-panel.md "How boxes behave" 1-5, 7, 10). Pure: no DOM, no layer. Every function takes the state and the boxes of
 * `PanelBoxes.buildBoxes` and returns a NEW state (the one passed in is never changed).
 *
 * State: `{ lit: [{id, c}], memory: {openerId: {kinds, lit, also}}, also: {dead, stages, debris}, slYear, slPlan, open: [openerId] }`
 *   lit     the lit colour boxes in the order they were ticked (first ticked wins a dot that two boxes light), each with its colour `c`, kept while on;
 *   memory  what a top box (or an opener) turned off, so turning it on brings back exactly that (kinds, lit boxes with their colours and their place `i` in
 *           the tick order, "with ..." boxes);
 *   also    the plain "with dead ones" and "with its stages and debris" boxes (the last is ONE tick that sets `stages` and `debris` together, Sky 57 B4);
 *   slYear  the Starlink "Launched by" year (null = all), slPlan the filing Planned draws (null = the first);
 *   open    the opened openers (the card draws them; here only saved).
 * The hidden kinds of the key (the layer's `setKindHidden`) and the military mark are the layer's: the functions that change them take the hidden
 * kinds in and give the new ones back.
 *
 * @module ui/PanelState
 */

import { GROUP_COLOURS, isStarlink, fmtInt, countryBoxFlag } from './HighlightItems.js';
import { classifyStarlink } from '../systems/StarlinkLayers.js';

/**
 * The colours a colour box takes when ticked (rule 2): today's five cool group colours and three more (a deep teal, a violet, a mid blue), cool only
 * (warm is for what she can remove, §78); each of the three is at least 50 apart (RGB distance) from every other colour here and from the key's kind colours.
 */
export const PANEL_COLOURS = Object.freeze([...GROUP_COLOURS, '#2fb3a0', '#c07aff', '#4f9bff']);

/** The five top boxes, top to bottom. */
export const PART_IDS = Object.freeze(['satellites', 'debris', 'country', 'famous', 'you']);

/** The key kinds each opener turns on and off (the plain kind boxes under it). Satellites: Starlink, other working, no status; Debris: stages, dead, pieces, unknown. */
export const OPENER_KINDS = Object.freeze({
  satellites: Object.freeze(['starlink', 'working', 'satellite']),
  starlink: Object.freeze(['starlink']),
  debris: Object.freeze(['rocket stage', 'dead', 'debris', 'unknown']),
});

/** The "with ..." boxes each opener holds. */
export const OPENER_ALSO = Object.freeze({
  satellites: Object.freeze(['dead']), 'by-mission': Object.freeze(['dead']), country: Object.freeze(['stages', 'debris']),
});

const HEX = /^#[0-9a-fA-F]{6}$/;
const lc = (s) => String(s).toLowerCase();

/** A state with nothing ticked and nothing open. */
export function emptyState() {
  return { lit: [], memory: {}, also: { dead: false, stages: false, debris: false }, slYear: null, slPlan: null, open: [] };
}

const copy = (state) => ({
  lit: state.lit.map((e) => ({ id: e.id, c: e.c })),
  memory: Object.fromEntries(Object.entries(state.memory).map(([k, m]) => [k, { kinds: [...m.kinds], lit: m.lit.map((e) => ({ id: e.id, c: e.c, i: e.i })), also: { ...m.also } }])),
  also: { ...state.also }, slYear: state.slYear, slPlan: state.slPlan, open: [...state.open],
});

const boxById = (boxes) => new Map(boxes.map((b) => [b.id, b]));
const isLit = (state, id) => state.lit.some((e) => e.id === id);

/* ---------------------------------------------------------------- colours (rule 2) */

/** The colours in use: every lit box's, every inner group's of a lit box (and of `extra`, the box being ticked). */
function takenColours(state, boxes, extra) {
  const by = boxById(boxes), taken = [];
  for (const e of state.lit) {
    taken.push(lc(e.c));
    const b = by.get(e.id);
    if (b && b.inner) for (const g of b.inner) taken.push(lc(g.color));
  }
  if (extra && extra.inner) for (const g of extra.inner) taken.push(lc(g.color));
  return taken;
}

/**
 * The colour a box would take if ticked now: its own fixed colour, else the first palette colour that no lit box wears (a lit fixed-colour box's colour
 * and a Famous inner group's colour are worn too); with all eight worn, the least worn one (first on a tie), so the colours repeat past eight.
 * @param {{lit: Array<{id:string, c:string}>}} state @param {{color?: string|null, inner?: Array}} box @param {Array<object>} boxes
 * @returns {string} a hex colour
 */
export function colourFor(state, box, boxes) {
  if (box.color) return box.color;
  const taken = takenColours(state, boxes, box);
  const free = PANEL_COLOURS.find((c) => !taken.includes(lc(c)));
  if (free) return free;
  let best = PANEL_COLOURS[0], bestN = Infinity;
  for (const c of PANEL_COLOURS) { const n = taken.filter((t) => t === lc(c)).length; if (n < bestN) { best = c; bestN = n; } }
  return best;
}

/**
 * Tick a colour box: it joins the lit boxes last (a dot two boxes light keeps the first one's colour) and takes its colour (kept while on). A box already
 * lit is left as it is.
 * @param {object} state @param {{id:string}} box @param {Array<object>} boxes @returns {object} the new state
 */
export function tick(state, box, boxes) {
  const next = copy(state);
  if (!box || isLit(state, box.id)) return next;
  next.lit.push({ id: box.id, c: colourFor(state, box, boxes) });
  return next;
}

/** Untick a box (no-op when it is not lit). @param {object} state @param {string} id @returns {object} */
export function untick(state, id) {
  const next = copy(state);
  next.lit = next.lit.filter((e) => e.id !== id);
  return next;
}

/** One of the "with ..." boxes on or off. @param {object} state @param {'dead'|'stages'|'debris'} key @param {boolean} on @returns {object} */
export function setAlso(state, key, on) {
  const next = copy(state);
  if (key in next.also) next.also[key] = on === true;
  return next;
}

/* ---------------------------------------------------------------- kinds (rule 3) */

/**
 * The hidden kinds a box needs shown to draw its lit rows (ticking it ticks these, in view).
 * @param {{kinds: string[]}} box @param {string[]} hiddenKinds @returns {string[]}
 */
export function kindsToShow(box, hiddenKinds) {
  const hid = new Set(hiddenKinds || []);
  return (box.kinds || []).filter((k) => hid.has(k));
}

/**
 * Every hidden kind the lit boxes need (after a "with ..." box or the year changed what a box lights). @returns {string[]}
 */
export function kindsNeeded(state, boxes, hiddenKinds) {
  const by = boxById(boxes), out = new Set();
  for (const e of state.lit) { const b = by.get(e.id); if (b) for (const k of kindsToShow(b, hiddenKinds)) out.add(k); }
  return [...out];
}

/**
 * A kind was hidden: every lit box with no lit row left to draw is turned off (its box unticks, visibly), the others stay on. A box with a kind still shown
 * stays; a lit id the boxes do not know (the catalogue is still loading) is left alone.
 * @param {object} state @param {Array<object>} boxes built for the new hidden kinds @param {string[]} hiddenKinds @returns {object} the new state
 */
export function afterKindHidden(state, boxes, hiddenKinds) {
  const hid = new Set(hiddenKinds || []), by = boxById(boxes), next = copy(state);
  next.lit = next.lit.filter((e) => {
    const b = by.get(e.id);
    if (!b) return true;
    if (b.kinds.length > 0) return b.kinds.some((k) => !hid.has(k));
    return b.norads.length > 0 || !!b.rims;     // a box with no kinds draws nothing when it has no rows and no rims either
  });
  return next;
}

/* ---------------------------------------------------------------- top boxes (rule 4, rule 10) */

/** The boxes under an opener: those whose path holds it. */
const scopeBoxes = (boxes, id) => boxes.filter((b) => b.path.includes(id));

/**
 * A top box's tick from what is ticked under it: 'on', 'off' or 'dash'. A part with kinds (Satellites, Debris, Starlink) reads its kinds; any other
 * (Country, Famous, Navigation ...) reads how many of its boxes are lit (all = on, none = off).
 * @param {string} id an opener id @param {object} state @param {Array<object>} boxes @param {string[]} hiddenKinds @returns {'on'|'off'|'dash'}
 */
export function partState(id, state, boxes, hiddenKinds) {
  const kinds = OPENER_KINDS[id];
  if (kinds) {
    const hid = new Set(hiddenKinds || []), shown = kinds.filter((k) => !hid.has(k)).length;
    return shown === 0 ? 'off' : shown === kinds.length ? 'on' : 'dash';
  }
  const own = scopeBoxes(boxes, id);
  if (own.length === 0) return 'off';
  const n = own.filter((b) => isLit(state, b.id)).length;
  return n === 0 ? 'off' : n === own.length ? 'on' : 'dash';
}

/**
 * Turn a top box (or an opener) off: its kinds are hidden, its lit boxes and its "with ..." boxes go off, and what was on is remembered. Already off:
 * nothing changes (an earlier memory is kept). The military mark is never touched; `you` is the card's (its switches), nothing here.
 * @param {object} state @param {string} id an opener id @param {{boxes: Array<object>, hidden: string[]}} ctx the boxes now and the hidden kinds now
 * @returns {{state: object, hidden: string[]}}
 */
export function partOff(state, id, ctx) {
  const hidden = [...(ctx.hidden || [])], next = copy(state);
  if (id === 'you' || partState(id, state, ctx.boxes, hidden) === 'off') return { state: next, hidden };
  const hid = new Set(hidden), scope = new Set(scopeBoxes(ctx.boxes, id).map((b) => b.id));
  const kinds = (OPENER_KINDS[id] || []).filter((k) => !hid.has(k));
  const lit = next.lit.map((e, i) => ({ id: e.id, c: e.c, i })).filter((e) => scope.has(e.id));
  const also = {};
  for (const key of OPENER_ALSO[id] || []) if (next.also[key]) { also[key] = true; next.also[key] = false; }
  next.memory[id] = { kinds, lit, also };
  next.lit = next.lit.filter((e) => !scope.has(e.id));
  for (const k of kinds) hid.add(k);
  return { state: next, hidden: [...hid] };
}

/**
 * Turn a top box (or an opener) on: what it remembered comes back exactly (kinds, lit boxes with their colours, "with ..." boxes); with nothing
 * remembered (rule 10): Satellites and Debris show all their kinds, Famous lights "famous", Country lights `languageFlag`'s country (else United
 * States), a Navigation/Weather/Internet opener lights all its rows, Starlink shows its kind. `you` is the card's.
 * @param {object} state @param {string} id @param {{boxes: Array<object>, hidden: string[], languageFlag?: string|null}} ctx
 * @returns {{state: object, hidden: string[]}}
 */
export function partOn(state, id, ctx) {
  let next = copy(state);
  const hid = new Set(ctx.hidden || []);
  if (id === 'you') return { state: next, hidden: [...hid] };
  const mem = next.memory[id];
  if (mem) {
    delete next.memory[id];
    for (const k of mem.kinds) hid.delete(k);
    for (const e of mem.lit) if (!isLit(next, e.id)) next.lit.splice(Math.min(Number.isInteger(e.i) ? e.i : next.lit.length, next.lit.length), 0, { id: e.id, c: e.c });   // back at its old place in the tick order
    for (const key of Object.keys(mem.also)) if (key in next.also) next.also[key] = true;
    return { state: next, hidden: [...hid] };
  }
  for (const k of OPENER_KINDS[id] || []) hid.delete(k);
  const by = boxById(ctx.boxes);
  const light = (box) => { if (box) next = tick(next, box, ctx.boxes); };
  if (id === 'famous') light(by.get('famous'));
  else if (id === 'country') {
    const lang = countryBoxFlag(ctx.languageFlag);   // a language whose country is under Other lights Other (Sky 57 B5)
    light(lang && lang !== 'USA' && by.get(`country/${lang}`) ? by.get(`country/${lang}`) : by.get('country/USA'));
  } else if (!OPENER_KINDS[id] && id !== 'by-mission') {
    for (const b of scopeBoxes(ctx.boxes, id)) light(b);
  }
  // a box lit by the default needs its kinds shown too (rule 3)
  for (const e of next.lit) { const b = by.get(e.id); if (b) for (const k of kindsToShow(b, [...hid])) hid.delete(k); }
  return { state: next, hidden: [...hid] };
}

/* ---------------------------------------------------------------- compose (I-3) */

/**
 * The one highlight the panel sends the layer (plan I-3): id 'panel' (the same id swaps the sets), `norads` the union, `groups` in tick order (a box's
 * inner groups right before the box's own, so first wins gives those dots their inner colour; the preview box last, `showHidden`), `names` merged in tick
 * order, `litLook` when any box has the lit look, `stage: 'globe'` only when every box is globe-only, `fade: 0` only when every box fades nothing, and
 * `rims` (a StarlinkRims spec, the lit Starlink boxes' merged; null when none: the card sets it on its one overlay object). A lit id the boxes do not
 * know is skipped. Nothing lit and no preview: null.
 * @param {Array<object>} boxes @param {object} state @param {{preview?: string|null}} [o] `preview` = the id of a box to show lit until the mouse leaves (nothing is saved;
 *   no caller since the owner removed the row preview 12-01, DECISIONS §126 row 1)
 * @returns {object|null}
 */
export function compose(boxes, state, o = {}) {
  const by = boxById(boxes), entries = [];
  for (const e of state.lit) { const b = by.get(e.id); if (b) entries.push({ box: b, c: e.c, preview: false }); }
  const pv = o.preview ? by.get(o.preview) : null;
  if (pv && !isLit(state, pv.id)) entries.push({ box: pv, c: colourFor(state, pv, boxes), preview: true });
  if (entries.length === 0) return null;
  const norads = new Set(), names = new Map(), groups = [], rings = [], bands = [];
  for (const { box, c, preview } of entries) {
    const innerNorads = new Set();
    for (const [k, g] of (box.inner || []).entries()) {
      for (const n of g.norads) innerNorads.add(n);
      groups.push({ id: `${box.id}/inner${k}`, label: box.label, color: g.color, norads: [...g.norads], kinds: [...box.colourKinds], rings: box.rings, showHidden: preview });
    }
    const own = innerNorads.size ? box.norads.filter((n) => !innerNorads.has(n)) : [...box.norads];
    if (own.length > 0) groups.push({ id: preview ? `${box.id}:preview` : box.id, label: box.label, color: c, norads: own, kinds: [...box.colourKinds], rings: box.rings, showHidden: preview });   // `label` names the group's rings on hover and tap (Sky 57 B6)
    for (const n of box.norads) norads.add(n);
    for (const [n, label] of box.names) if (!names.has(n)) names.set(n, label);
    if (box.rims) { for (const r of box.rims.rings || []) rings.push(r); for (const b of box.rims.bands || []) bands.push(b); }
  }
  const h = {
    id: 'panel', label: entries.map((e) => e.box.label).join(', '), norads, groups, names, honesty: '',
    rims: rings.length || bands.length ? { rings, bands } : null,
  };
  if (entries.some((e) => e.box.look === 'lit')) h.litLook = true;
  if (entries.every((e) => e.box.stage === 'globe')) h.stage = 'globe';
  if (entries.every((e) => e.box.fade === 0)) h.fade = 0;
  return h;
}

/* ---------------------------------------------------------------- first visit, save, load (rule 5) */

/**
 * A first visit (nothing saved): five closed boxes with "Famous" lit, or the menu language's country when it is not USA and is in the list. Nothing
 * lit when the boxes have neither (no data yet).
 * @param {object|null} hl `layer.highlights()` (unused here: the boxes already hold the country list) @param {string|null} languageFlag the menu language's flag code ('THA', 'USA' ...)
 * @param {Array<object>} boxes @returns {object} a state
 */
export function firstVisit(hl, languageFlag, boxes) {
  const by = boxById(boxes);
  const lang = countryBoxFlag(languageFlag);   // Spanish or Portuguese: Other (Sky 57 B5)
  const box = (lang && lang !== 'USA' && by.get(`country/${lang}`)) || by.get('famous');
  return box ? tick(emptyState(), box, boxes) : emptyState();
}

/** The saved text of a state (versioned JSON). @param {object} state @returns {string} */
export function serialise(state) {
  return JSON.stringify({ v: 1, lit: state.lit, memory: state.memory, also: state.also, slYear: state.slYear, slPlan: state.slPlan, open: state.open });
}

/** The valid entries of a saved lit list; with `at`, a memory entry also keeps `i`, the place it had in the tick order. */
const cleanLit = (list, at = false) => (Array.isArray(list) ? list.filter((e) => e && typeof e.id === 'string' && typeof e.c === 'string' && HEX.test(e.c)).map((e) => (at && Number.isInteger(e.i) && e.i >= 0 ? { id: e.id, c: e.c, i: e.i } : { id: e.id, c: e.c })) : []);
/** Saved ids of the two country rows that left (Sky 57 B5: Spain and Brazil are inside Other now) read as Other's. */
const MOVED_BOXES = { 'country/ESP': 'country/OTH', 'country/BRA': 'country/OTH' };
const moved = (list) => list.map((e) => (MOVED_BOXES[e.id] ? { ...e, id: MOVED_BOXES[e.id] } : e));
const dedupe = (list) => { const seen = new Set(); return list.filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true))); };

/**
 * A saved state back. Bad text, a wrong version, a wrong shape: null (the caller then starts a first visit); a single bad entry is dropped, never thrown.
 * With `boxes`, ids no box has are dropped too (without them, the compose skips an unknown id).
 * @param {string|null|undefined} text @param {Array<object>} [boxes] @returns {object|null}
 */
export function parse(text, boxes) {
  let j;
  try { j = JSON.parse(text); } catch (_) { return null; }
  if (!j || typeof j !== 'object' || j.v !== 1) return null;
  const s = emptyState();
  s.lit = dedupe(moved(cleanLit(j.lit)));
  if (j.memory && typeof j.memory === 'object') {
    for (const [k, m] of Object.entries(j.memory)) {
      if (!m || typeof m !== 'object') continue;
      const also = {};
      if (m.also && typeof m.also === 'object') for (const key of ['dead', 'stages', 'debris']) if (m.also[key] === true) also[key] = true;

      s.memory[k] = { kinds: Array.isArray(m.kinds) ? m.kinds.filter((x) => typeof x === 'string') : [], lit: dedupe(moved(cleanLit(m.lit, true))), also };
    }
  }
  if (j.also && typeof j.also === 'object') for (const key of ['dead', 'stages', 'debris']) s.also[key] = j.also[key] === true;
  if (s.also.stages || s.also.debris) { s.also.stages = true; s.also.debris = true; }   // one tick (Sky 57 B4): a saved state with either on reads as on, both
  s.slYear = Number.isFinite(j.slYear) ? j.slYear : null;
  s.slPlan = typeof j.slPlan === 'string' ? j.slPlan : null;
  s.open = Array.isArray(j.open) ? j.open.filter((x) => typeof x === 'string') : [];
  if (Array.isArray(boxes) && boxes.length) {
    const ids = new Set(boxes.map((b) => b.id));
    s.lit = s.lit.filter((e) => ids.has(e.id));
    for (const m of Object.values(s.memory)) m.lit = m.lit.filter((e) => ids.has(e.id));
  }
  return s;
}

/* ---------------------------------------------------------------- the lead line of a card (rule 7) */

const _index = new WeakMap();
/** Map norad -> the boxes that light it (kept per boxes array). */
function indexOf(boxes) {
  let m = _index.get(boxes);
  if (!m) { m = new Map(); for (const b of boxes) for (const n of b.norads) { const l = m.get(n); if (l) l.push(b); else m.set(n, [b]); } _index.set(boxes, m); }
  return m;
}

const _sl = new WeakMap();
/** The Starlink layer box id of a Starlink row, by the layers' own rule (the year filter does not change it), '' when the data has none. */
function starlinkBoxOf(cat, norad) {
  let m = _sl.get(cat.rows);
  if (!m) {
    m = new Map();
    try {
      const c = classifyStarlink(cat, isStarlink);
      for (const l of c.layers) for (const n of l.norads) m.set(n, l.id);
      for (const n of c.other) m.set(n, 'sl-other');
    } catch (_) { /* no Starlink layers in this data */ }
    _sl.set(cat.rows, m);
  }
  return m.get(norad) || '';
}

/**
 * The one tap a card leads on with (rule 7), in this order: a piece of a break-up cloud lights its cloud; a family row's satellite lights that row
 * ("all GPS, with their 6 rings"); a Starlink lights its layer; a Famous object lights Famous; else its country's box if the Country list holds it.
 * A box that already holds nothing of the object, and (with `o.lit`) one that is already lit, is passed over.
 * @param {object} cat @param {object|null} hl @param {Array<object>} boxes @param {Array} row the catalogue row of the open object (row[0] = its NORAD number)
 * @param {{ringCount?: number, lit?: Iterable<string>}} [o] `ringCount` = the layer's `ringCount` for the family row's dots (without it the text ends "with their rings")
 * @returns {{boxId: string, text: string}|null}
 */
export function leadFor(cat, hl, boxes, row, o = {}) {
  if (!cat || !Array.isArray(boxes) || !row) return null;
  const norad = row[0], holders = indexOf(boxes).get(norad) || [], lit = new Set(o.lit || []);
  const ok = (b) => !!b && !lit.has(b.id);
  const pick = (test) => holders.find((b) => test(b) && ok(b));
  const cloud = pick((b) => b.id.startsWith('bu-'));
  if (cloud) return { boxId: cloud.id, text: `light its cloud: ${cloud.label}, ${cloud.year !== undefined && cloud.year !== null ? `${cloud.year}, ` : ''}${fmtInt(cloud.count)} pieces still up` };
  const fam = pick((b) => b.id.startsWith('fam-') && b.id.includes('/'));
  if (fam) {
    const n = Number.isFinite(o.ringCount) ? o.ringCount : 0;
    const rings = n > 1 ? `with their ${fmtInt(n)} rings` : n === 1 ? 'with its ring' : 'with their rings';
    return { boxId: fam.id, text: `all ${fam.leadName || fam.label}, ${rings}` };
  }
  if (isStarlink(row)) {
    const id = starlinkBoxOf(cat, norad), b = boxes.find((x) => x.id === id);
    if (ok(b)) return { boxId: b.id, text: b.id === 'sl-other' ? 'all other Starlink' : `all Starlink ${b.label}` };
  }
  const famous = pick((b) => b.id === 'famous');
  if (famous) return { boxId: famous.id, text: 'all famous objects' };
  const country = pick((b) => b.id.startsWith('country/'));
  if (country) return { boxId: country.id, text: `all ${country.label} satellites` };
  return null;
}

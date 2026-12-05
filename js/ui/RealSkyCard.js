/**
 * RealSkyCard.js — the DOM panel of the real sky on floors 4-5 (plan sky-1116, lane L-sky): a search field (name or number), the card
 * of the tapped object (name, kind, mass, launch year, height; its number, tilt, size and "orbit as of <snapshot date>" are in the name's hover, Sky 34) and a
 * one-row colour key. By default only the field and the key show; the card opens on a
 * tapped dot or a search hit and never repeats the key (owner 2026-11-17, DECISIONS §74 row 3). The credit line is gone from the panel since Sky 34 (owner 2026-11-25;
 * the Tech library carries the sources). Styles are inline in this module. DOM-guarded: with no document it is inert (headless tests use
 * `cardFields`, which is pure).
 *
 * The panel itself takes pointer events (so the input and the close button work); everything around it stays click-through. Keys typed
 * in the field never reach the game (InputManager ignores keys typed into an INPUT, and the field also stops them here).
 *
 * @module ui/RealSkyCard
 */

import { buildStarlinkItems, starlinkOpenerHover, FAMILY_DEFS, ID_SL_PLANNED } from './HighlightItems.js';
import { buildBoxes } from './PanelBoxes.js';
import {
  emptyState, tick, untick, setAlso, kindsToShow, kindsNeeded, afterKindHidden, partState, partOff, partOn, compose, firstVisit, serialise, parse,
  leadFor, PART_IDS, OPENER_KINDS,
} from './PanelState.js';
import { YEAR_MIN, YEAR_MAX, STARLINK_PLANS } from '../systems/StarlinkLayers.js';
import { StorageKeys } from '../core/StorageKeys.js';
import { VisualLaw } from '../core/VisualLaw.js';

export const CLASS_NAMES = ['debris', 'rocket stage', 'dead', 'working', 'satellite', 'unknown', 'starlink'];
/** The seventh kind (lane sky-skylook-1119, owner 2026-11-19): a working satellite whose name starts with STARLINK. It is not a data class: RealSkyLayer assigns it at load. */
export const CLS_STARLINK = 6;
/** True for a row (data/sky.json: [norad, name, cls, ...]) that draws as the Starlink kind: class "working" and a name starting with STARLINK. A dead or unknown-status Starlink stays in its own class. */
export function isStarlinkRow(row) {
  return !!row && row[2] === CLS_WORKING && /^STARLINK/i.test(String(row[1]));
}
/**
 * One colour per kind (index = CLASS_NAMES index = skyPack.CLS, Starlink last). Warm = she can remove it, cool grey = live traffic (owner
 * pick 2026-11-19, DECISIONS §78, from "dots are bright green, very visible, a bit cartoony"): debris amber, rocket stage orange, dead
 * satellite dusty tan, working satellite cool slate-blue, "satellite" grey, unknown dim grey, Starlink a dim slate that sits under the rest.
 * Red stays free for threats near her path. Floor 4's dots go through the composer's OutputPass (ACES), so the on-screen colour is darker
 * and less saturated than the hex (sampled 2026-11-19: debris 175,139,71; working 93,117,133; stage 178,112,51).
 */
export const CLASS_COLORS = ['#d8a050', '#e07f3a', '#c89070', '#6f8fa8', '#8a96a0', '#6a7078', '#3f4a58'];
/**
 * The key's words (same order as CLASS_NAMES; the full sentence is each box's tooltip). Sky 32 (owner 2026-11-24, DECISIONS §104 row 1): the
 * "debris" kind reads "pieces" (it sits under the Debris group), "sat" reads "no report", the rocket stage is the group row "Rocket stages".
 */
export const LEGEND_LABELS = ['pieces', 'Rocket stages', 'dead', 'working', 'no status', 'unknown', 'Starlink'];
/**
 * What each box means, one plain sentence per kind (same order as CLASS_NAMES), true to how the catalogue sorts objects
 * (scripts/skyPack.mjs `classify`: Space-Track's object type, and CelesTrak's status letter for satellites). The hover text is this alone (Sky 34 F).
 */
export const LEGEND_HINTS = Object.freeze([
  'pieces: broken pieces and fragments left by launches, breakups and collisions',
  'Rocket stages: a used rocket stage left in orbit after a launch',
  'dead: satellites that have stopped working',
  'working: satellites still doing their job (Starlink has its own box)',
  'no status: nobody lists whether these satellites still work',
  // Source: Space-Track FAQ (space-track.org/documentation): "analyst" objects, tracked but not tied to a launch, "generally debris objects";
  // McDowell (planet4589.org/space/gcat/web/intro/analyst.html) agrees. All 525 on the globe are numbered 80000-89999 or 270000+ (measured 11-25).
  'unknown: pieces the Space Force tracks but has not tied to a launch; most are debris',
  'Starlink: the working Starlink internet satellites',
]);
/**
 * The plain kind boxes under the two top boxes that hold kinds (Sky 48, DECISIONS §122 row 2): `[kind, the word, its hover]`, top to bottom. Starlink is a kind box
 * that also opens its layers, so it is not listed here. A plain box shows or hides that kind's dots; the hover is the key sentence of the kind.
 */
export const KIND_BOXES = Object.freeze({
  satellites: Object.freeze([['working', 'other working', LEGEND_HINTS[3]], ['satellite', 'no status', LEGEND_HINTS[4]]]),
  debris: Object.freeze([['rocket stage', 'rocket stages', LEGEND_HINTS[1]], ['dead', 'dead satellites', LEGEND_HINTS[2]], ['debris', 'pieces', LEGEND_HINTS[0]], ['unknown', 'unknown', LEGEND_HINTS[5]]]),
});
/** The openers of the panel and the opener each sits under (null = a top box). Siblings = the openers with the same parent (on touch opening one closes the others). */
export const OPENER_PARENT = Object.freeze({
  satellites: null, starlink: 'satellites', 'by-mission': 'satellites', 'fam-nav': 'by-mission', 'fam-weather': 'by-mission', 'fam-net': 'by-mission',
  debris: null, 'break-ups': 'debris', country: null, famous: null, you: null,
});
/** The words and hovers of the top boxes and the openers under them (what the player reads; ids are code names). */
const OPENER_WORDS = Object.freeze({
  satellites: ['Satellites', 'Satellites: machines built to do a job in orbit, working or not'],
  starlink: ['Starlink', LEGEND_HINTS[6]],
  'by-mission': ['By mission', 'Satellites by the job they do'],
  debris: ['Debris', 'Debris: spent rocket stages, dead satellites, broken pieces and objects nobody has identified'],
  'break-ups': ['Break-ups', 'The clouds of pieces still up from a few well-known break-ups'],
  country: ['Country', 'The satellites each country owns'],
  famous: ['Famous', 'Famous objects, and the heaviest'],
  you: ['You', 'You: your range and your own orbit'],
});
/**
 * The "military" mark inside Satellites (DECISIONS §104 row 3): not a kind and not part of the Satellites tick; it puts a thin ring round each
 * military satellite whose kind is shown. A quiet lilac that reads on day and night Earth and is not red (red is for threats near her path).
 */
export const MIL_NAME = 'military';
export const MIL_COLOR = '#b9a8ff';
export const MIL_HINT = 'military: satellites run by armed forces or spy agencies (the US keeps some secret ones off the public list)';

/**
 * A group's tick from its kinds: 'on' (all ticked), 'off' (none) or 'dash' (some). Pure.
 * @param {string[]} kinds the kinds the key shows in the group @param {(name: string) => boolean} isHidden
 * @returns {'on'|'off'|'dash'}
 */
export function groupState(kinds, isHidden) {
  let on = 0;
  for (const k of kinds) if (!isHidden(k)) on++;
  return on === 0 ? 'off' : (on === kinds.length ? 'on' : 'dash');
}
/**
 * The last box of the key: the blue see-through band around Earth (ReachOrb). Its name in `legendDrawOrder()`, its word, its swatch (the band's
 * own cyan, ReachOrb `_paint` rgba(0,204,255)) and its hover text (owner 2026-11-24, DECISIONS §103 row 5).
 */
export const REACH_NAME = 'range';
export const REACH_COLOR = '#00ccff';
export const REACH_HINT = 'range: the band of heights your gas can take you to';

/**
 * The one small credit line: every source the full credit names, in a few words. Built from the full text (never typed
 * apart from it), so a source the data does not claim (CelesTrak without the status join) is not named, and an old
 * snapshot still says so.
 * @param {string} full the layer's credit line
 * @returns {string}
 */
export function shortCredit(full) {
  const t = String(full || '');
  if (!t) return '';
  const names = [];
  if (/Space-Track/i.test(t)) names.push('Space-Track');
  if (/GCAT/i.test(t)) names.push('GCAT');
  if (/CelesTrak/i.test(t)) names.push('CelesTrak');
  const old = t.match(/Snapshot (\d+) days old\./);
  return `Data: ${names.join(', ')}${old ? ` \u00b7 snapshot ${old[1]} days old` : ''}`;
}
/** Class number -> the kind line on the card. A satellite says which: working, dead, or "no report" (the key's word, Sky 32; Sky 34 F: shorter words). */
const KIND_TEXT = ['debris', 'rocket stage', 'dead sat', 'working sat', 'no status', 'unknown'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const RCS_TEXT = [null, 'small', 'medium', 'large'];
/** Class numbers of the two status classes (skyPack.CLS): the legend hides them when the status was not joined. */
const CLS_DEAD = 2;
const CLS_WORKING = 3;

const fmt1 = (v) => (Math.round(v * 10) / 10).toString();
/** A whole number as the panel prints it: no comma under 10,000 ("1527"; owner 2026-11-27, DECISIONS §113), a comma from 10,000 on ("420,000"). */
const fmtInt = (v) => { const n = Math.round(v); return Math.abs(n) < 10000 ? String(n) : n.toLocaleString('en-US'); };

/** "17 Nov 2026" (UTC) from an ISO string, or '' */
export function dateText(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * The card's strings for one data/sky.json row (all derived from the data; nothing is made up).
 * @param {Array} row [norad, name, cls, lenM, diaM, rcs, massKg, year, ...]
 * @param {{perKm:number, apoKm:number}} heights km above the equatorial radius
 * @param {string} snapshotUtc
 * @param {string} [gcatName] GCAT's own name for this NORAD when it is not the GP name (data/sky.json `gcatNames`): the size and mass
 *   are GCAT's figures for that object (e.g. the ISS row carries the Zarya module's), so the card says whose they are
 * @returns {{name:string, norad:string, kind:string, size:string, mass:string|null, launched:string|null, height:string, tilt:string, asOf:string, cls:number, sizeNote:string|null}}
 */
export function cardFields(row, heights, snapshotUtc, gcatName) {
  const [norad, name, cls, lenM, diaM, rcs, massKg, year] = row;
  let size;
  if (lenM != null && diaM != null) size = `${fmt1(lenM)} x ${fmt1(diaM)} m`;
  else if (lenM != null) size = `${fmt1(lenM)} m long`;
  else if (diaM != null) size = `${fmt1(diaM)} m across`;
  else if (rcs) size = `${RCS_TEXT[rcs]} (radar size)`;
  else size = 'not known';
  const fromGcat = lenM != null || diaM != null || massKg != null;
  return {
    name: String(name),
    norad: String(norad),
    kind: KIND_TEXT[cls] || KIND_TEXT[5],
    size,
    mass: massKg != null ? `${fmtInt(massKg)} kg` : null,
    sizeNote: gcatName && fromGcat ? `Size and mass (GCAT: ${gcatName})` : null,
    launched: year != null ? String(year) : null,
    // Sky 34 I (owner 2026-11-25: "stop giving vague numerical ranges to busy pilots"): one number, the orbit's average height
    height: `${fmtInt((heights.perKm + heights.apoKm) / 2)} km`,
    tilt: `${fmt1(row[11])}\u00b0`,
    asOf: `orbit as of ${dateText(snapshotUtc)}`,
    cls,
  };
}

/** Floor 4 = the NAVCOM globe (Earth big); floor 5 = the SDA chart (Earth a small disc, its bottom right holds the Kessler timeline). */
const FLOOR_GLOBE = 4;
const FLOOR_CHART = 5;
/** Two clicks or taps on the open object's name within this many ms = "fly to it" (floor 4). */
const NAME_DOUBLE_MS = 350;
/** The touch panel's tallest allowed height, px (Sky 23): see `panelPlacement`. */
export const PANEL_MAX_PX_GLASS = 342;
/** The iPad's bottom thumb rest, px (RailGeometry: "clear of the bottom ~100 pt iPad thumb rest"): the floor 4 panel stops this far above the screen's bottom. */
export const PANEL_THUMB_REST_PX = 100;
/** The key's row heights, px, mouse / touch (DECISIONS §122; the same 22 / 44 as the old key), and the indent of each level (§122 plan: 10 px per level). */
export const KEY_ROW_PX = 22, KEY_ROW_PX_GLASS = 44;
export const KEY_INDENT_PX = 10;
/** Play steps the "Launched by" year this often, ms (Sky 37 M task 6). */
const SL_PLAY_MS = 1200;
/** The "Launched by" row's hover on the Mac: it shows survivors only (the catalogue holds only satellites that still fly). */
const SL_YEAR_HOVER = 'Only satellites still flying today: the catalogue has none that came down.';

/**
 * The time buttons' box in the top-right corner (Sky 30 F, owner 2026-11-24 14:45Z: "comms pane is really top right. all the way top, all the way
 * right"): it sits where the radio box (`#hud-comms-panel`) sits on floor 2, flush at the top and right edges (measured 1728 x 1117 and 1366 x 1024:
 * top 0, right 0), SKY_CLOCK_H_PX tall (measured 70 px on both screens: 5 px top padding, the 12 px caption, 2 px gap, 44 px buttons, 6 px padding,
 * 1 px bottom border; `MapClockSlider` BUTTON_MIN_PX). The object panel stands directly under it, on the Mac and the iPad alike, sharing its
 * bottom border (SKY_CLOCK_OVERLAP_PX), flush right like it, and is SKY_PANEL_W_PX wide whatever the box's width (Sky 34, owner 2026-11-25: "why is it still
 * so wide"); the radio box and right column dodge under the panel, or under the buttons when no panel is up.
 */
export const SKY_CLOCK_EDGE_PX = 0;
export const SKY_CLOCK_H_PX = 70;
export const SKY_CLOCK_OVERLAP_PX = 1;
/**
 * The panel's width, px: the same on the Mac and the iPad, floors 4 and 5 (Sky 34; the old panel was 284 px, then the box + 16 = 238 px, then 150).
 * Sky 40 (owner 2026-11-27, DECISIONS §113: "a litle wider so "1527 working sats" and simlar fit on one line"): the longest country row,
 * "987 no-status sats", is 132.7 px in B612 Mono 11 px (measured tmp/sky40/font.mjs) + 34 px of border and padding = 166.7 px.
 */
export const SKY_PANEL_W_PX = 170;
/** The time buttons' element (MapClockSlider.MAP_CLOCK_SLIDER_ID; spelled here so the card does not import the control). */
const CLOCK_ID = 'map-clock-slider';

/**
 * Where the panel sits (plan sky-1116-lsky-card, owner 2026-11-17: "move it clear of Earth"). Measured (tmp/sky-card-probe.mjs):
 * with the ISS card open (272 x 342 px) at top:176px the iPad (1366 x 1024, touch) card sat 0 to 18 px over Earth's right edge on
 * floor 4 (Earth r 393-417 px, widest point at the screen's middle height, x 1076-1100 vs the card's left edge 1082) and 11 px over the
 * HUD's right-hand status strip (bottom y 187). That is why the iPad's card sat bottom right (Sky 17-30). Sky 30 F (owner 2026-11-24 14:45Z: "object info pane
 * should be directly below time button pane"): both screens put it directly under the time buttons in the top-right corner, flush right; the iPad keeps
 * its 342 px height limit (PANEL_MAX_PX_GLASS), so with a card open it covers a sliver of Earth's right edge again (his pick; the lane's test allows
 * up to 6 px at the measured arrival distance, and a closer view covers more).
 * Mac floors 4 and 5 (Sky 19-20: "move the right panel to top right"; "the object card in same position as Floor 4 top"; floor 5 = page 1 shows the card there only).
 * @param {boolean} glass touch device
 * @param {number|null} [floor] 4 or 5
 * @param {boolean} [clockUp=true] the time buttons are on screen (the `-` steps can hide them): the panel then stands under them, else at the very top
 * @returns {{top:string, bottom:string, right:string, maxHeight:string}} CSS values
 */
export function panelPlacement(glass, floor, clockUp = true) {
  if (floor === FLOOR_GLOBE || floor === FLOOR_CHART) {
    const inset = 'env(safe-area-inset-top, 0px)';
    const topPx = clockUp ? SKY_CLOCK_EDGE_PX + SKY_CLOCK_H_PX - SKY_CLOCK_OVERLAP_PX : 0;
    // Sky 54 E2 (owner 12-02, his iPad: the rail blocked the lower part): the rail is gone on the iPad's floor 4, so the panel there may grow down to the
    // bottom thumb rest (100 px, RailGeometry's) and its card scrolls only when taller than that. Floor 5 (page 1, the object card alone) keeps the 342 px.
    const toThumb = `calc(100vh - ${topPx}px - ${inset} - ${PANEL_THUMB_REST_PX}px - env(safe-area-inset-bottom, 0px))`;
    return {
      top: clockUp ? `calc(${inset} + ${topPx}px)` : inset,
      bottom: 'auto',
      right: 'env(safe-area-inset-right, 0px)',
      // Sky 23: the iPad panel is at most 342 px high (the ISS card's size) on page 1; anything taller scrolls inside the panel.
      maxHeight: glass ? (floor === FLOOR_GLOBE ? toThumb : `min(${PANEL_MAX_PX_GLASS}px, calc(100vh - 260px))`) : 'calc(100vh - 260px)',
    };
  }
  return { top: '176px', bottom: 'auto', right: '12px', maxHeight: 'calc(100vh - 260px)' };
}

/**
 * Mac floor 4: the panel sits at the top right, so the radio box (`#hud-comms-panel`) and the right column (Targets / Target info, and NEXT where it shows: it is gone on floor 4 by default since §78 row 11, `+` brings it back; `#hud-right-column`),
 * which live there, move DOWN to just under it (lane sky-skylook-1119). Measured (tmp/sky10-look/probe-rects.js, 1728 x 1117, dots not
 * hidden by Earth, NEXT then still on floor 4): moved to the LEFT of the panel the 600 px wide radio box covered 1,555 dots and NEXT 260-288; moved below, 519-882 and
 * 26-157 (panel closed / card open). Below wins on both, and it is the side that never reaches Earth. How: `<html data-sky-panel-top>`
 * and `--sky-panel-dy` (the panel's bottom + 12 px) feed the one rule below; the individual `translate` property sits outside the HUD's
 * own `scale` and `transform` (index.html), so neither is disturbed. Set only while the panel shows with a mouse on floor 4 or 5 (floor 5: the panel keeps top 176 px; the column's Targets / Target info panes dodge too).
 */
export const SKY_PANEL_TOP_ATTR = 'data-sky-panel-top';
export const SKY_PANEL_DY_VAR = '--sky-panel-dy';
export const SKY_PANEL_STYLE_ID = 'real-sky-panel-dodge-style';
export const SKY_PANEL_TOP_CSS = `html[${SKY_PANEL_TOP_ATTR}] #hud-comms-panel, html[${SKY_PANEL_TOP_ATTR}] #hud-right-column { translate: 0 var(${SKY_PANEL_DY_VAR}, 0px); }`;
/** Gap between the panel's bottom edge and the radio box / right column under it, px. */
export const SKY_PANEL_GAP_PX = 12;
/**
 * How far the dodge rule has moved the radio box and the right column down right now, px (0 when it is off). HUD reads it so the right
 * column's layout top (radio box bottom + 10) is measured without the radio box's own translate: both carry the same one, and counting it
 * twice left the Targets pane 166 px too low (and NEXT off the screen with a card open; measured 1728 x 1117, lane sky-skylook-1119 D7).
 * @param {Document|null} [doc]
 * @returns {number}
 */
export function skyPanelDodgePx(doc = typeof document !== 'undefined' ? document : null) {
  const el = doc && doc.documentElement;
  if (!el || !el.hasAttribute || !el.hasAttribute(SKY_PANEL_TOP_ATTR) || !el.style) return 0;
  const v = parseFloat(el.style.getPropertyValue(SKY_PANEL_DY_VAR));
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** The look of the "Launched by" row's buttons (the arrows, Play). */
const HL_BTN_CSS = 'border:1px solid rgba(160,180,220,0.35);border-radius:4px;cursor:pointer;color:#e8eefc;background:rgba(40,60,100,0.35);touch-action:manipulation;font-size:11px;user-select:none;-webkit-user-select:none';
/** The picked row's look (owner 2026-11-28, DECISIONS §114 row 3): a fuller background and a brighter border than HL_BTN_CSS, no tick before the name. Appended after HL_BTN_CSS, so it wins. */
const HL_LIT_CSS = 'border-color:rgba(190,210,255,0.9);background:rgba(90,130,210,0.55)';

/**
 * The key's tick box (12 px) and its mark (owner 2026-11-28, DECISIONS §114 row 3: "the check mark visual overlaps with check mark box"). The tick is a SHAPE inside
 * the box, never text: a check is a child span with a right and a bottom border turned 45 degrees, the dash of a half-ticked group a short bar, both centred in the
 * 10 px inside the border. The box carries `data-tick` = 'on' | 'off' | 'dash'. Ticked (or half-ticked) boxes are filled blue, unticked ones empty, and an unticked
 * row is dimmed, so on and off differ at a glance (owner 12-01, §126 row 2: "User need to clearly see the difference of tick on/tick off").
 */
const TICK_BOX_CSS = 'flex:none;position:relative;display:inline-block;width:12px;height:12px;box-sizing:border-box;border:1px solid #9fb0d0;border-radius:2px';
const TICK_FILL_CSS = ';background:#4673cf;border-color:#a9c2f0';
const TICK_MARK_CSS = 'position:absolute;left:50%;top:50%;display:none;box-sizing:border-box;pointer-events:none';
const TICK_COLOR = '#ffffff';
/** An unticked row's opacity (a top box's row and a plain kind's keep their own: 0.6 and 0.45). */
const ROW_OFF_OPACITY = '0.6';
/** Draw a tick box's mark and fill. @param {HTMLElement} box the tick box (its first child is the mark) @param {'on'|'off'|'dash'} st */
export function setTickShape(box, st) {
  if (!box) return;
  box.setAttribute('data-tick', st);
  if (box.style) box.style.cssText = st === 'on' || st === 'dash' ? TICK_BOX_CSS + TICK_FILL_CSS : TICK_BOX_CSS;
  const m = box.children && box.children[0];
  if (!m) return;
  if (st === 'on') m.style.cssText = `${TICK_MARK_CSS};display:block;width:4px;height:7px;margin:-4px 0 0 -2px;border:solid ${TICK_COLOR};border-width:0 2px 2px 0;transform:rotate(45deg)`;
  else if (st === 'dash') m.style.cssText = `${TICK_MARK_CSS};display:block;width:6px;height:2px;margin:-1px 0 0 -3px;background:${TICK_COLOR}`;
  else m.style.cssText = TICK_MARK_CSS;
}

const PANEL_CSS = [
  'position:fixed', 'right:0', 'overflow:auto', `width:${SKY_PANEL_W_PX}px`, 'z-index:36', 'display:none', 'pointer-events:auto',
  'box-sizing:border-box', 'padding:8px 10px', 'border-radius:6px', 'background:rgba(8,12,22,0.82)',
  'border:1px solid rgba(160,180,220,0.28)', 'color:#dbe4f5', 'font-family:var(--font-mono)', 'font-size:11px',
  'line-height:1.35', 'letter-spacing:0.02em', 'user-select:none', '-webkit-user-select:none',
].join(';');


/** A DOM element with a style and a text (module-level so the key's rows can be built outside `_build`). */
function mkEl(d, tag, css, text) { const e = d.createElement(tag); if (css) e.style.cssText = css; if (text != null) e.textContent = text; return e; }
/** The opener ids that sit under `id`, all the way down. */
function openerDescendants(id) {
  const out = [];
  for (const k of Object.keys(OPENER_PARENT)) { let p = OPENER_PARENT[k]; while (p) { if (p === id) { out.push(k); break; } p = OPENER_PARENT[p]; } }
  return out;
}

/**
 * A click (mouse or finger) must not leave keyboard focus on a row, or Space (floor 4's approach command) would go to it instead of the game. A row reached by Tab
 * acts with Enter only; Space is never handled here, so it always reaches InputManager.
 */
function wireNode(node, act) {
  node.addEventListener('click', (ev) => { if (ev && ev.stopPropagation) ev.stopPropagation(); act(); if (typeof node.blur === 'function') node.blur(); });
  node.addEventListener('keydown', (ev) => { if (ev && ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); act(); } });
}
/** A button: `wireNode` plus its role and tab stop. */
function pressNode(node, fn) {
  node.setAttribute('role', 'button');
  node.setAttribute('tabindex', '0');
  wireNode(node, fn);
}

export class RealSkyCard {
  /**
   * @param {object} [deps]
   * @param {Document} [deps.document]
   * @param {function} [deps.isGlass] () => touch device (bigger controls)
   * @param {function} [deps.getFlag] () => the menu language's flag code ('USA', 'THA' ...): a first visit lights that country when it is in the Country list (main.js passes the settings' language)
   * @param {function} [deps.now] () => monotonic ms
   * @param {function} [deps.starlinkRims] (opts) => the rings overlay of the lit Starlink layers (StarlinkRims `createStarlinkRims`; main.js binds the viewport); without it the layers light with no rings
   * @param {function} [deps.reducedMotion] () => the player asked for less motion: the "Launched by" Play row is left out (default: the browser's setting)
   * @param {{set: function, clear: function}} [deps.timers] Play's timer (default `setInterval` / `clearInterval`)
   * @param {Storage} [deps.storage] where the panel keeps what is ticked (default localStorage)
   */
  constructor(deps = {}) {
    this._doc = deps.document !== undefined ? deps.document : (typeof document !== 'undefined' ? document : null);
    this._isGlass = deps.isGlass || null;           // optional; the layer also calls setLayout() every frame
    this._getFlag = typeof deps.getFlag === 'function' ? deps.getFlag : null;
    this._now = typeof deps.now === 'function' ? deps.now : () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    this._layer = null;                             // the RealSkyLayer, through attachLayer
    this._starlinkRims = typeof deps.starlinkRims === 'function' ? deps.starlinkRims : null;
    this._reducedMotion = typeof deps.reducedMotion === 'function' ? deps.reducedMotion : () => { try { return typeof matchMedia === 'function' && !!matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; } };
    this._timers = deps.timers && typeof deps.timers.set === 'function' && typeof deps.timers.clear === 'function' ? deps.timers : { set: (fn, ms) => setInterval(fn, ms), clear: (id) => clearInterval(id) };
    this._storage = deps.storage !== undefined ? deps.storage : (() => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (_) { return null; } })();
    this._slYear = YEAR_MAX;                        // the Starlink layers' "Launched by" year (saved in the panel state)
    this._slPlan = STARLINK_PLANS[0].id;            // the filing Planned draws (saved in the panel state)
    this._slOverlay = null;                         // the ONE rings overlay the layer holds while a highlight with Starlink rims is on (null when the layer holds none)
    this._slTimer = null;                           // Play's timer id, null when not playing
    // What is ticked (PanelState; Sky 48 E2, DECISIONS §122 row 3): one state, saved whole under REAL_SKY_PANEL on every change. A saved state is read here (open openers
    // show at once); its lit ids are checked against the boxes when the catalogue is in (`_ensureInit`), and a first visit (nothing saved) lights the first box then.
    this._ps = emptyState();
    this._psText = null;
    try { const raw = this._storage ? this._storage.getItem(StorageKeys.REAL_SKY_PANEL) : null; if (typeof raw === 'string' && raw) this._psText = raw; } catch (_) { /* not saved */ }
    const saved = this._psText ? parse(this._psText) : null;
    if (saved) {
      this._ps = saved;
      if (Number.isFinite(saved.slYear)) this._slYear = Math.min(YEAR_MAX, Math.max(YEAR_MIN, saved.slYear));
      if (STARLINK_PLANS.some((p) => p.id === saved.slPlan)) this._slPlan = saved.slPlan;
    }
    this._clampOpenForTouch();                      // a touch screen: of several saved open siblings the first stays (the saved text is not rewritten)
    this._psReady = false;                          // the saved state (or the first visit's) is in and checked against the boxes
    this._psArmed = false;                          // the globe was entered: the state goes to the layer once the catalogue is in
    this._boxes = null;                             // the built boxes (cache) and what they were built from
    this._boxesKey = '';
    this._boxesCat = null;
    this._boxesHl = null;
    this._planRows = [];                            // Planned's filings (rows of the Starlink item), for the rows under its box
    this._own = 0;                                  // > 0 while the card itself calls the layer's setHighlight / clearHighlight (its emits are not Esc)
    this._inKinds = false;                          // > 0 while the card itself changes the layer's hidden kinds (refreshKinds then only redraws)
    this._lead = null;                              // the object card's lead button now: { boxId, text } or null (rule 7)
    this._cardNorad = null;                         // the object the card shows now (a new one scrolls the panel to it)
    this._youSeen = '';                             // the You switches as last drawn (the marker's click turns details off out of the key's sight)
    this._specRows = [];                            // the key's rows as drawn now (panelState)
    this._rowEls = {};                              // row id -> its element
    this._keySig = '';
    this._you = { range: null, details: null, hover: null };   // the You box's switches (setYouSwitches)
    this._offHl = null;
    this._glass = false;
    this._floor = null;
    this._onSearch = null;
    this._onClose = null;
    this._onToggleKind = null;
    this._isKindHidden = null;
    this._isMilitary = null;              // () => the "military" mark is on (the layer; Sky 32)
    this._onToggleMilitary = null;
    this._hasMilitary = null;              // () => the data carries the military flag (false: the row stays out)
    this._onFlyName = null;
    this._shown = false;
    this._panelHidden = false;            // the player hid the panel (globe `-` step): nothing drawn, no dodge, no keep-out box
    this._clockShown = true;              // the time buttons are on screen (main.js: `setClockShown`); the panel stands under them
    this._built = false;
    this._info = null;
    this._credit = '';
    this._creditOpen = false;
    this._statusJoined = false;
    this._loadFailed = false;
    this._els = {};
    this._dodgeOn = false;                // <html data-sky-panel-top> is set (the radio box and the right column are moved under the panel)
    this._dodgeDy = NaN;                  // the --sky-panel-dy written now, px
    this._ro = null;
  }

  /** The layer wires these: onSearch(query) => row index or -1; onClose() => void; onToggleKind(name) flips a legend box; isKindHidden(name) => bool (the boxes read it); onFlyName() turns floor 4's globe to the open object; isMilitary() / onToggleMilitary() are the "military" mark inside Satellites (the row shows only with both, and while hasMilitary() is not false: data with no `mil` field has nothing to ring). */
  setHandlers({ onSearch, onClose, onToggleKind, isKindHidden, onFlyName, isMilitary, onToggleMilitary, hasMilitary } = {}) {
    this._onSearch = onSearch || null;
    this._onClose = onClose || null;
    this._onToggleKind = onToggleKind || null;
    this._isKindHidden = isKindHidden || null;
    this._onFlyName = onFlyName || null;
    this._isMilitary = typeof isMilitary === 'function' && typeof onToggleMilitary === 'function' ? isMilitary : null;
    this._onToggleMilitary = this._isMilitary ? onToggleMilitary : null;
    this._hasMilitary = typeof hasMilitary === 'function' ? hasMilitary : null;
  }


  /* ---------------------------------------------------------------- the panel's state (Sky 48 E2; DECISIONS §122 rows 2-3) */

  /** True when the key lists this kind (the status-less data has no working, dead or Starlink: DECISIONS §75). Not about the opener being open. */
  _kindInKey(name) {
    const i = CLASS_NAMES.indexOf(name);
    if (i < 0) return false;
    return this._statusJoined || !(i === CLS_DEAD || i === CLS_WORKING || i === CLS_STARLINK);   // Starlink is a working satellite: no status, no Starlink
  }

  _hidden(name) { return !!(this._isKindHidden && this._isKindHidden(name)); }

  /** The kinds the key lists and the player has unticked (CLASS_NAMES order). */
  _hiddenKinds() { return CLASS_NAMES.filter((n) => this._kindInKey(n) && this._hidden(n)); }

  /** The layer's catalogue, or null while it loads. */
  _cat() { const L = this._layer; return L && typeof L.catalogue === 'function' ? L.catalogue() : null; }

  /** The hand lists (data/highlights.json), or null. */
  _hlData() { const L = this._layer; return L && typeof L.highlights === 'function' ? L.highlights() : null; }

  /** The kinds the key lists now (class names, CLASS_NAMES order), open opener or not, for tests and the browser probe. */
  legendNames() { return this._els.legend ? CLASS_NAMES.filter((n) => this._kindInKey(n)) : []; }

  /** Legend state for tests and the browser probe: kind name -> true when its box is ticked (shown). Kinds the key does not list are left out. */
  legendState() {
    const out = {};
    if (this._els.legend) CLASS_NAMES.forEach((n) => { if (this._kindInKey(n)) out[n] = !this._hidden(n); });
    return out;
  }

  /**
   * The boxes of the panel for the catalogue and the ticks now (PanelBoxes.buildBoxes; cached, rebuilt when the hidden kinds, the Starlink year or filing, the
   * "with ..." boxes or the data change).
   * @returns {Array<object>} [] while the catalogue loads
   */
  _boxesNow() {
    const cat = this._cat();
    if (!cat) return [];
    const hl = this._hlData(), hidden = this._hiddenKinds(), a = this._ps.also;
    const key = `${hidden.join(',')}|${this._slYear}|${this._slPlan}|${a.dead ? 1 : 0}${a.stages ? 1 : 0}${a.debris ? 1 : 0}|${this._statusJoined ? 1 : 0}`;
    if (!this._boxes || this._boxesKey !== key || this._boxesCat !== cat || this._boxesHl !== hl) {
      this._boxes = buildBoxes(cat, hl, { hidden, slYear: this._slYear, slPlan: this._slPlan, alsoDead: a.dead, alsoStages: a.stages, alsoDebris: a.debris, joined: this._statusJoined });
      const planned = buildStarlinkItems(cat, { slYear: this._slYear, slPlan: this._slPlan }).find((i) => i.id === ID_SL_PLANNED);
      this._planRows = planned ? planned.rows : [];
      this._boxesKey = key; this._boxesCat = cat; this._boxesHl = hl;
    }
    return this._boxes;
  }

  /**
   * The saved state (or a first visit's) is read once the catalogue is in (rule 5): a saved state keeps exactly what was ticked, also nothing (if she turned everything
   * off it stays off); with nothing saved (or a saved text that does not read) the first box is lit and every opener is closed. Saved at once.
   * @returns {boolean} the state is ready
   */
  _ensureInit() {
    if (this._psReady) return true;
    if (!this._cat()) return false;
    const boxes = this._boxesNow();                  // built with the saved "with ..." boxes and year (the constructor read them)
    const saved = this._psText ? parse(this._psText, boxes) : null;
    if (saved) this._ps = saved;
    else { const open = this._ps.open; this._ps = firstVisit(this._hlData(), this._getFlag ? this._getFlag() : null, boxes); this._ps.open = open; }
    this._psReady = true;
    if (!saved) this._save();
    this._clampOpenForTouch();
    return true;
  }

  /** What is ticked is kept whole (not before the state is ready: the saved text must not be written over by an empty state). */
  _save() {
    if (!this._psReady || !this._storage) return;
    try { this._storage.setItem(StorageKeys.REAL_SKY_PANEL, serialise({ ...this._ps, slYear: this._slYear, slPlan: this._slPlan })); } catch (_) { /* private mode: not saved */ }
  }

  /** A change was made: save it, send the lit boxes to the layer, redraw the key. */
  _commit() {
    this._save();
    this._applyHighlight();
    this._renderLegend();
  }

  /**
   * The ONE rings overlay of the layer's highlight (plan I-3): made when a lit box has rims and the layer holds none, re-specced on every call, never rebuilt per tick.
   * @param {{rings: Array, bands: Array}|null} rims @returns {object|null}
   */
  _overlayFor(rims) {
    if (!this._starlinkRims) return null;
    if (!this._slOverlay) {
      if (!rims) return null;
      this._slOverlay = this._starlinkRims({ isGlass: () => this._glass, isOn: () => this._floor === FLOOR_GLOBE }) || null;
    }
    if (this._slOverlay && typeof this._slOverlay.setSpec === 'function') this._slOverlay.setSpec(rims || { rings: [], bands: [] });
    return this._slOverlay;
  }

  /**
   * Send what is lit to the layer: one `setHighlight` with id 'panel' (the same id swaps the sets), or `clearHighlight` when nothing is lit. A clear disposes the
   * overlay for good, so the next set makes a fresh one. The layer emits on these calls; `_own` makes the card ignore its own emits.
   */
  _applyHighlight() {
    const L = this._layer;
    if (!L || typeof L.setHighlight !== 'function' || !this._psReady) return;
    const boxes = this._boxesNow();
    if (boxes.length === 0) return;
    const h = compose(boxes, this._ps);
    this._own++;
    try {
      if (!h) {
        if (typeof L.highlight === 'function' && L.highlight() && typeof L.clearHighlight === 'function') L.clearHighlight();
        this._slOverlay = null;
        return;
      }
      const { rims, ...send } = h;
      const ov = this._overlayFor(rims);
      if (ov) send.overlay = ov;
      L.setHighlight(send);
    } finally { this._own--; }
  }

  /** The highlight changed in the layer: set, swapped or cleared by the card itself (ignored), or cleared from outside. */
  _hlOnLayer(h) {
    if (this._own > 0 || h) return;
    this._slOverlay = null;                          // a clear disposes the overlay for good (RealSkyLayer.clearHighlight)
    const L = this._layer;
    // A clear while the layer is on a floor is the player's (Esc): every lit box unticks, visibly, and that is saved. The layer also clears itself when she leaves the
    // floors (isActive() is false then): the lit state stays, and the next arrival sends it again (`_panelStep`).
    if (!(L && typeof L.isActive === 'function' && L.isActive()) || this._ps.lit.length === 0) return;
    this._ps = { ...this._ps, lit: [] };
    this._save();
    this._renderLegend();
  }

  /**
   * The globe was entered (and on any later frame until the catalogue is in): the state goes to the layer, with a fresh overlay when the layer holds no highlight.
   * Runs once per arrival, and once when the state was never read (the chart was entered first).
   */
  _panelStep(f, arrived) {
    if (f === null) { this._psArmed = false; return; }
    if (f !== FLOOR_GLOBE && !this._psReady) return;   // the state is first read on the globe (page 1 entered first waits for it, as before)
    if (arrived || !this._psReady) this._psArmed = true;
    if (!this._psArmed) return;
    if (!this._ensureInit()) return;                 // the data is still loading
    this._psArmed = false;
    const L = this._layer;
    if (!(typeof L.highlight === 'function' && L.highlight())) this._slOverlay = null;
    this._applyHighlight();
    this._renderLegend();
  }

  /** Change the layer's hidden kinds to exactly `hidden` (the card's own change: the layer's refreshKinds calls only redraw, the caller runs the rule). */
  _setHiddenKinds(hidden) {
    const want = new Set(hidden);
    this._inKinds = true;
    try { for (const n of CLASS_NAMES) if (this._kindInKey(n) && this._hidden(n) !== want.has(n) && this._onToggleKind) this._onToggleKind(n); } finally { this._inKinds = false; }
  }

  /**
   * The layer changed a kind or the military mark (or the card did): a box with no lit row left to draw turns off (rule 3: its box unticks, visibly), the others stay;
   * what is lit is sent again (Heaviest follows the kinds shown) and the key is redrawn.
   */
  refreshKinds() {
    if (!this._inKinds && this._psReady && this._cat()) {
      const next = afterKindHidden(this._ps, this._boxesNow(), this._hiddenKinds());
      const changed = next.lit.length !== this._ps.lit.length;
      this._ps = next;
      if (changed) this._save();
      this._applyHighlight();
    }
    this._renderLegend();
  }

  /* No preview on a mouse resting on a colour row (§122 row 4's row half, removed by the owner 12-01, §126 row 1: "User need to clearly see the difference of
     tick on/tick off"): the globe lights only what is ticked. The dot hover (name and faint orbit, its own box under You, §125 row 2) stays. */

  /* ---------------------------------------------------------------- the card's lead button (rule 7) */

  /** The one tap the open card leads on with (PanelState.leadFor), or null: with no card, no data, or every box that fits already lit. */
  _leadNow() {
    const i = this._info, cat = this._cat(), L = this._layer;
    if (!i || !cat || !L || !this._psReady || typeof L.rowOf !== 'function') return null;
    const at = L.rowOf(Number(i.norad)), row = at >= 0 ? cat.rows[at] : null;
    if (!row) return null;
    const boxes = this._boxesNow(), hl = this._hlData(), lit = this._ps.lit.map((e) => e.id);
    let lead = leadFor(cat, hl, boxes, row, { lit });
    if (lead && lead.boxId.startsWith('fam-') && lead.boxId.includes('/') && typeof L.ringCount === 'function') {   // a family row: its text counts the planes the layer will draw
      const b = boxes.find((x) => x.id === lead.boxId);
      if (b) lead = leadFor(cat, hl, boxes, row, { lit, ringCount: L.ringCount(b.norads) });
    }
    return lead;
  }

  /** Draw the lead button under the card's values (a line button; hidden with no lead). */
  _renderLead() {
    const el = this._els.lead;
    if (!el) return;
    this._lead = this._info && !this._page1() ? this._leadNow() : null;   // page 1 has no key to tick in
    el.style.display = this._lead ? 'flex' : 'none';
    if (this._lead && el.textContent !== this._lead.text) el.textContent = this._lead.text;
    el.style.minHeight = `${this._glass ? KEY_ROW_PX_GLASS : KEY_ROW_PX}px`;
  }

  /**
   * The lead button was tapped: its box is ticked, the openers on its path open so the ticked row is in view, and the card stays open (rule 7).
   * @returns {boolean} a box was ticked
   */
  leadTap() {
    const lead = this._lead || this._leadNow();
    if (!lead) return false;
    const box = this._boxesNow().find((b) => b.id === lead.boxId);
    if (!box) return false;
    for (const id of box.path) this.setGroupOpen(id, true);
    this.tickBox(box.id, true);
    this._scrollRowIntoView(`box-${box.id}`);
    return true;
  }

  /** The lead text now on the card (tests and the browser probe), '' when none. */
  leadText() { return this._lead ? this._lead.text : ''; }

  /** Scroll the panel just enough that a row of the key is in view (the panel scrolls; its rows stay where the key puts them). @param {string} rid */
  _scrollRowIntoView(rid) {
    const re = this._rowEls[rid], root = this._els.root;
    if (!re || !root || typeof re.offsetTop !== 'number') return;
    const top = re.offsetTop, bottom = top + (re.offsetHeight || 0), h = root.clientHeight || 0;
    if (top < root.scrollTop) root.scrollTop = Math.max(0, top - 6);
    else if (h > 0 && bottom > root.scrollTop + h) root.scrollTop = bottom - h + 6;
  }

  /** Scroll the panel so a newly opened card is in view: at least its name and first values (never past the card's own top). */
  _scrollCardIntoView() {
    const card = this._els.card, root = this._els.root;
    if (!card || !root || typeof card.offsetTop !== 'number') return;
    const top = card.offsetTop, bottom = top + (card.offsetHeight || 0), h = root.clientHeight || 0;
    if (h > 0 && bottom > root.scrollTop + h) root.scrollTop = Math.min(top - 6, bottom - h + 6);
    if (top < root.scrollTop) root.scrollTop = Math.max(0, top - 6);
  }

  /** A plain kind box was tapped: the layer flips the kind and calls `refreshKinds` back (rule 3 runs there). @param {string} name a CLASS_NAMES entry */
  toggleKind(name) {
    if (!this._onToggleKind || !this._kindInKey(name)) return;
    this._onToggleKind(name);
    this._renderLegend();
  }

  /**
   * Tick or untick a colour box (id from PanelBoxes). Ticking ticks every hidden kind its lit rows need, in view (rule 3); a dot two lit boxes light keeps the colour
   * of the box ticked first (rule 1).
   * @param {string} id @param {boolean} [on] default: the other way round @returns {boolean} the box is lit now
   */
  tickBox(id, on) {
    if (!this._ensureInit()) return false;
    const boxes = this._boxesNow(), box = boxes.find((b) => b.id === id);
    if (!box) return false;
    const lit = this._ps.lit.some((e) => e.id === id), want = on === undefined ? !lit : on === true;
    if (want === lit) return lit;
    if (want) {
      const hidden = this._hiddenKinds(), need = kindsToShow(box, hidden);
      this._ps = tick(this._ps, box, boxes);
      if (need.length) this._setHiddenKinds(hidden.filter((k) => !need.includes(k)));
    } else this._ps = untick(this._ps, id);
    this._commit();
    return want;
  }

  /** Whether a colour box is lit. @param {string} id */
  boxLit(id) { return this._ps.lit.some((e) => e.id === id); }

  /** The lit boxes in tick order with their colours (tests and the browser probe). @returns {Array<{id: string, c: string}>} */
  litBoxes() { return this._ps.lit.map((e) => ({ id: e.id, c: e.c })); }

  /** The boxes as built now (tests and the browser probe). @returns {Array<object>} */
  boxes() { return this._boxesNow(); }

  /**
   * One of the plain "with ..." boxes: "with dead ones" (By mission), and under Country the ONE "with its stages and debris" box (`'with'`: it sets the `stages` and
   * `debris` flags together, Sky 57 B4, supersedes §114 row 4's two boxes). Turning one on shows every hidden kind the lit boxes then need (rule 3).
   * `'stages'` and `'debris'` alone still set their own flag (the saved state and the tests).
   * @param {'dead'|'stages'|'debris'|'with'} key @param {boolean} [on] default: the other way round
   */
  setAlsoOn(key, on) {
    const keys = key === 'with' ? ['stages', 'debris'] : [key];
    if (!this._ensureInit() || !keys.every((k) => k in this._ps.also)) return;
    const was = keys.some((k) => this._ps.also[k]);                 // the one tick reads on when either flag is
    const want = on === undefined ? !was : on === true;
    if (keys.every((k) => this._ps.also[k] === want)) return;
    for (const k of keys) this._ps = setAlso(this._ps, k, want);
    if (want) {
      const hidden = this._hiddenKinds(), need = kindsNeeded(this._ps, this._boxesNow(), hidden);
      if (need.length) this._setHiddenKinds(hidden.filter((k) => !need.includes(k)));
    }
    this._commit();
  }

  /** The "with ..." boxes as they are now (tests and the browser probe). @returns {{dead: boolean, stages: boolean, debris: boolean}} */
  alsoState() { return { ...this._ps.also }; }

  /* ---------------------------------------------------------------- the top boxes, openers, You */

  /**
   * The boxes `-` and `+` count on the globe, top to bottom (DECISIONS §122; rule 10): the four top boxes, then "range" (You) when it is wired. After the highlight
   * step (every lit box off) a top box with nothing under it ticked reads off and is skipped.
   */
  keyBoxes() {
    if (!this._els.legend) return [];
    const out = PART_IDS.filter((id) => id !== 'you');
    if (this._youList().length) out.push(REACH_NAME);
    return out;
  }

  /** The tick of a top box ('satellites', 'debris', 'country', 'famous', or any opener with a tick) or of You (REACH_NAME): 'on', 'off' or 'dash'. */
  groupState(id) {
    if (id === REACH_NAME || id === 'you') return this._youState();
    return this._partTick(id, this._boxesNow(), this._hiddenKinds());
  }

  /** A top box's tick (PanelState.partState), counting only the kinds the key lists: with no status in the data, Starlink and working are not there to tick. */
  _partTick(id, boxes, hidden) {
    const kinds = OPENER_KINDS[id];
    if (!kinds) return partState(id, this._ps, boxes, hidden);
    const listed = kinds.filter((k) => this._kindInKey(k)), hid = new Set(hidden), shown = listed.filter((k) => !hid.has(k)).length;
    return listed.length === 0 || shown === 0 ? 'off' : shown === listed.length ? 'on' : 'dash';
  }

  /**
   * Tick or untick a top box (or a family opener): off hides its kinds and unticks its lit boxes, remembering what was there; on brings back exactly that, or
   * (nothing remembered) the part's default (rule 4, rule 10). The military mark is never touched.
   * @param {string} id @param {boolean} on
   */
  setGroupTicked(id, on) {
    if (id === REACH_NAME || id === 'you') { this._youSet(on === true); return; }
    if (!(id in OPENER_PARENT) || (this._cat() && !this._ensureInit())) return;   // a bare card (no data, a test) still moves its kinds
    const boxes = this._boxesNow(), hidden = this._hiddenKinds();
    const st = this._partTick(id, boxes, hidden);
    if (on === true ? st === 'on' : st === 'off') return;
    const r = on === true
      ? partOn(this._ps, id, { boxes, hidden, languageFlag: this._getFlag ? this._getFlag() : null })
      : partOff(this._ps, id, { boxes, hidden });
    this._ps = r.state;
    if (id === 'country' && on === true && this._ps.also.stages !== this._ps.also.debris) { this._ps = setAlso(setAlso(this._ps, 'stages', true), 'debris', true); }   // a memory of the old two boxes with one on: the one tick reads on, so both light (Sky 57 B4)
    this._setHiddenKinds(r.hidden);
    this._ps = afterKindHidden(this._ps, this._boxesNow(), this._hiddenKinds());
    this._commit();
  }

  /**
   * The You box's switches shown now, in key order: [name, switch] for range, details and (Mac only: the iPad sends no hover) "orbit on hover" (§125 row 2),
   * each only when wired.
   * @returns {Array<[string, {isOn: () => boolean, setOn: (on: boolean) => void}]>}
   */
  _youList() {
    const out = [];
    for (const n of ['range', 'details', 'hover']) if (this._you[n] && !(n === 'hover' && this._glass)) out.push([n, this._you[n]]);
    return out;
  }

  /** The You box's tick from its switches shown now: 'on' (all on), 'off' (none), else 'dash'. */
  _youState() {
    const sw = this._youList().map(([, s]) => s);
    if (sw.length === 0) return 'off';
    const n = sw.filter((s) => s.isOn()).length;
    return n === 0 ? 'off' : n === sw.length ? 'on' : 'dash';
  }

  /**
   * Her ship is drawn on the globe (Sky 57): the You box has a tick on at least one row. With no You switches wired there is no box, and she stays drawn.
   * @returns {boolean}
   */
  youShown() { return this._youList().length === 0 || this._youState() !== 'off'; }

  /** The You switches as one short text (a change shows in the key at the next frame, whoever made it: the ship card's marker click turns "details" off). */
  _youSig() { const s = (x) => (x ? (x.isOn() ? '1' : '0') : '-'); return `${s(this._you.range)}${s(this._you.details)}${s(this._you.hover)}${this._glass ? 'g' : ''}`; }

  /**
   * Turn the You box off or on as one box (the globe's `-` and `+`, a tick on its row): off remembers which of its switches were on; on brings back exactly those
   * (rule 4), or with nothing remembered turns "range" on (rule 10; her ring and the open field card come only from her own tick on "details").
   */
  _youSet(on) {
    const sw = Object.fromEntries(this._youList());
    const memory = { ...this._ps.memory };
    if (on) {
      const mem = memory.you ? memory.you.kinds : null;
      delete memory.you;
      const anyOn = Object.values(sw).some((s) => s.isOn());   // a tick on a half-ticked box (dash) completes it
      const names = anyOn ? Object.keys(sw) : mem && mem.some((n) => sw[n]) ? mem.filter((n) => sw[n]) : (sw.range ? ['range'] : Object.keys(sw).slice(0, 1));
      for (const n of names) if (sw[n] && !sw[n].isOn()) sw[n].setOn(true);
    } else {
      const was = Object.keys(sw).filter((n) => sw[n].isOn());
      if (was.length) memory.you = { kinds: was, lit: [], also: {} };   // saved with the rest of the panel (the "top-box memories", rule 5)
      for (const n of was) sw[n].setOn(false);
    }
    this._ps = { ...this._ps, memory };
    this._save();
    this._renderLegend();
  }

  /**
   * Wire the You box's switches (main.js): `range` = the blue band (ReachOrb), `details` = her own orbit ring with the field card kept open, `hover` = "orbit on
   * hover" (RealSkyLayer.setHoverOrbit; Mac only); each `{isOn(), setOn(on)}`. A missing one leaves its row out; with none the You box is not shown.
   * @param {{range?: {isOn: () => boolean, setOn: (on: boolean) => void}|null, details?: {isOn: () => boolean, setOn: (on: boolean) => void}|null, hover?: {isOn: () => boolean, setOn: (on: boolean) => void}|null}|null} sw
   */
  setYouSwitches(sw) {
    const ok = (s) => (s && typeof s.isOn === 'function' && typeof s.setOn === 'function' ? s : null);
    this._you = { range: ok(sw && sw.range), details: ok(sw && sw.details), hover: ok(sw && sw.hover) };
    this._renderLegend();
  }

  /** The "range" box alone (the older wiring): `isOn()` = the blue band is shown, `setOn(on)` shows or hides it. @param {{isOn: () => boolean, setOn: (on: boolean) => void}|null} sw */
  setReachSwitch(sw) { this.setYouSwitches({ range: sw, details: this._you.details, hover: this._you.hover }); }

  /** Whether an opener is open (its rows show). */
  groupOpen(id) { return this._ps.open.includes(id); }

  /**
   * Open or close an opener (saved). With a touch screen opening one closes the openers beside it (its siblings and what is open under them): the iPad's rows are 44 px
   * tall, so two open at one level would not fit the 342 px panel.
   * @param {string} id an OPENER_PARENT id @param {boolean} open
   */
  setGroupOpen(id, open) {
    if (!(id in OPENER_PARENT)) return;
    const want = open === true;
    if (want === this._ps.open.includes(id)) return;
    let list = this._ps.open.filter((x) => x !== id);
    if (want) {
      if (this._glass) {
        const drop = new Set();
        for (const sib of Object.keys(OPENER_PARENT)) if (sib !== id && OPENER_PARENT[sib] === OPENER_PARENT[id]) { drop.add(sib); for (const k of openerDescendants(sib)) drop.add(k); }
        list = list.filter((x) => !drop.has(x));
      }
      list.push(id);
    }
    this._ps = { ...this._ps, open: list };
    this._save();
    this._renderLegend();
    // The iPad panel is 342 px high and scrolls: bring the opened row to the top of the view
    const re = this._rowEls[`part-${id}`], root = this._els.root;
    if (want && this._glass && re && root && typeof re.offsetTop === 'number') root.scrollTop = Math.max(0, re.offsetTop - 6);
  }

  /** On touch only one opener per level may be open (the iPad's rows are 44 px): of several open siblings the first one stays. Runs at load and when the card learns it is on touch. */
  _clampOpenForTouch() {
    const glass = this._glass || (typeof this._isGlass === 'function' && this._isGlass() === true);
    if (!glass) return;
    const seen = new Map(), drop = new Set();
    for (const id of this._ps.open) {
      if (!(id in OPENER_PARENT) || drop.has(id)) continue;
      const parent = OPENER_PARENT[id] || '';
      if (seen.has(parent)) { drop.add(id); for (const k of openerDescendants(id)) drop.add(k); } else seen.set(parent, id);
    }
    if (drop.size) this._ps = { ...this._ps, open: this._ps.open.filter((x) => !drop.has(x)) };
  }

  /* ---------------------------------------------------------------- the globe's `-` and `+` (rule 10: the lit boxes go first) */

  /** A box is lit (the globe's `-` turns every lit box off first; GlobeSteps `highlight.isOn`). */
  hlIsOn() { return this._ps.lit.length > 0; }

  /**
   * The globe's `-`: every lit box goes off and what was lit is handed back to put it back exactly (GlobeSteps `highlight.off`).
   * @returns {{lit: Array<{id: string, c: string}>}|null} null when nothing was lit
   */
  hlTurnOff() {
    if (!this._psReady || this._ps.lit.length === 0) return null;
    const snap = { lit: this._ps.lit.map((e) => ({ id: e.id, c: e.c })) };
    this._ps = { ...this._ps, lit: [] };
    this._commit();
    return snap;
  }

  /** The globe's `+` after that `-`: the same boxes lit again with the same colours (GlobeSteps `highlight.restore`). @param {{lit?: Array<{id: string, c: string}>}|null} snap @returns {boolean} */
  hlRestore(snap) {
    if (!snap || !Array.isArray(snap.lit) || !this._ensureInit()) return false;
    const ids = new Set(this._boxesNow().map((b) => b.id)), have = new Set(this._ps.lit.map((e) => e.id));
    const lit = [...this._ps.lit];
    for (const e of snap.lit) if (ids.has(e.id) && !have.has(e.id)) lit.push({ id: e.id, c: e.c });
    this._ps = { ...this._ps, lit };
    this._commit();
    return true;
  }

  isShown() { return this._shown; }
  info() { return this._info; }
  get root() { return this._els.root || null; }

  /** The "military" mark is on (the layer draws rings). False with no layer. */
  militaryOn() { return !!(this._isMilitary && this._isMilitary()); }

  /**
   * The player hides or shows the whole panel (the globe's `-` / `+` steps, DECISIONS §102 row 3). The panel still counts as shown for the layer
   * (`isShown`); it just draws nothing, reports no box, and the radio box / right column's dodge and the touch lift go with it. A tapped dot
   * (`setObject` with an object) shows it again.
   * @param {boolean} hidden
   */
  setPanelHidden(hidden) {
    const h = hidden === true;
    if (h === this._panelHidden) return;
    this._panelHidden = h;
    if (this._els.root) {
      if (h && this._doc && this._doc.activeElement && this._els.root.contains && this._els.root.contains(this._doc.activeElement) && typeof this._doc.activeElement.blur === 'function') this._doc.activeElement.blur();
      this._syncDisplay();
      this._syncDodge();
    }
  }

  /** True while the player has the panel hidden. */
  panelHidden() { return this._panelHidden === true; }

  /** True while the card shows its "could not be loaded" line. */
  loadFailedShown() { return !!(this._els.fail && this._els.fail.style.display === 'block'); }


  _build() {
    if (this._built || !this._doc || !this._doc.body) return;
    this._built = true;
    const d = this._doc;
    const el = (tag, css, text) => mkEl(d, tag, css, text);
    const root = el('div', PANEL_CSS);
    root.id = 'real-sky-panel';
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', 'Real satellites and debris');

    const input = d.createElement('input');
    input.type = 'search';
    input.id = 'real-sky-search';
    input.placeholder = 'Search';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', 'Search the real catalogue by name or number');
    input.style.cssText = ['width:100%', 'box-sizing:border-box', 'padding:5px 7px', 'border-radius:4px', 'border:1px solid rgba(160,180,220,0.35)',
      'background:rgba(0,0,0,0.45)', 'color:#e8eefc', 'font:inherit', 'font-size:12px', 'outline:none', 'user-select:text', '-webkit-user-select:text'].join(';');
    const stop = (e) => e.stopPropagation();       // typing never reaches the game's key handlers
    for (const type of ['keydown', 'keyup', 'keypress']) input.addEventListener(type, stop);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.search(input.value); }
      else if (e.key === 'Escape') { input.blur(); }
    });
    input.addEventListener('input', () => { this._els.msg.textContent = ''; });

    const msg = el('div', 'min-height:0;color:#ffb06b;margin-top:3px');
    const card = el('div', 'display:none;margin-top:7px;padding-top:6px;border-top:1px solid rgba(160,180,220,0.2)');
    const head = el('div', 'display:flex;align-items:flex-start;gap:6px');
    const title = el('div', 'flex:1;font-size:13px;font-weight:bold;word-break:break-word');
    const dot = el('span', 'display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px;vertical-align:baseline');
    const nameEl = el('span');
    const flagEl = el('span', 'margin-left:5px');   // the owner's flag right after the name, at the name's size (rule 9)
    title.append(dot, nameEl, flagEl);
    const close = el('button', 'flex:none;border:0;background:transparent;color:#9fb0d0;font:inherit;font-size:16px;line-height:1;cursor:pointer;padding:0 2px', '\u00d7');
    close.setAttribute('aria-label', 'Close the object card');
    close.addEventListener('click', () => { this.setObject(null); if (this._onClose) this._onClose(); });
    head.append(title, close);
    const body = el('div', 'margin-top:3px');
    // The lead button (rule 7): one tap that lights the group this object belongs to; a line button under the values.
    const lead = el('div', 'display:none;align-items:center;box-sizing:border-box;margin-top:5px;padding:0 6px;border-radius:4px;border:1px solid rgba(160,180,220,0.35);background:rgba(90,130,210,0.18);color:#dbe6ff;font-size:11px;line-height:1.25;cursor:pointer;touch-action:manipulation');
    lead.id = 'real-sky-lead';
    lead.setAttribute('role', 'button');
    lead.setAttribute('tabindex', '0');
    wireNode(lead, () => this.leadTap());
    card.append(head, body, lead);

    // The key is the show/hide switch and the highlight in one tree (Sky 48, owner 2026-11-30, DECISIONS §122 rows 2-3): five top boxes, closed on a first visit,
    // each opening to rows indented 10 px per level; `_renderLegend` draws the rows from the boxes (PanelBoxes) and the ticks (PanelState).
    // 44 px tall rows on glass, 22 px with a mouse. The search field stands above it, at the top of the panel (owner 2026-12-01, DECISIONS §122 row 8), the object's card under it.
    const legend = el('div', 'display:flex;flex-direction:column;gap:2px;margin-top:7px;font-size:10px;letter-spacing:0;color:#aebbd6');
    legend.id = 'real-sky-key';
    // One small credit line naming every source; a tap opens the full wording, a second tap closes it (owner 2026-11-17, DECISIONS §74 row 3).
    const credit = el('div', 'margin-top:2px;padding:4px 0 0;font-size:10px;line-height:1.3;color:#8392b3;cursor:pointer');
    credit.id = 'real-sky-credit';
    credit.setAttribute('role', 'button');
    credit.setAttribute('tabindex', '0');
    credit.setAttribute('aria-expanded', 'false');
    credit.title = 'Tap for the full credit';
    credit.addEventListener('click', () => this.toggleCredit());
    credit.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); this.toggleCredit(); } });
    // The credit line is not on the panel any more (Sky 34, owner 2026-11-25; the Tech library names the sources): the element stays detached so the credit calls keep working.
    const fail = el('div', 'display:none;margin-top:7px;color:#ffb06b', 'The sky data could not be loaded.');
    fail.id = 'real-sky-load-failed';
    const yr = this._buildYears(el);                // the Starlink "Launched by" row and Play: moved into the key under the open Starlink box

    root.append(input, msg, fail, legend, card);
    d.body.appendChild(root);
    // A size change the render calls do not see (a late font) moves the panel's bottom too.
    if (typeof ResizeObserver !== 'undefined') { try { this._ro = new ResizeObserver(() => this._syncDodge()); this._ro.observe(root); } catch (_) { this._ro = null; } }
    Object.assign(this._els, { root, input, msg, card, titleEl: title, nameEl, flagEl, dot, body, lead, credit, legend, fail, years: yr.years, yPrev: yr.yPrev, yText: yr.yText, yNext: yr.yNext, play: yr.play });
    // A double-click or double-tap on the object's name turns floor 4's globe to it (two clicks within 350 ms; a click fires for mouse and finger).
    let lastNameClick = -Infinity;
    title.style.cursor = 'pointer';
    title.addEventListener('click', () => {
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      if (now - lastNameClick <= NAME_DOUBLE_MS) { lastNameClick = -Infinity; if (this._onFlyName) this._onFlyName(); } else lastNameClick = now;
    });
    this._place();
    this._render();
  }

  /**
   * Touch (glass) or mouse, and the floor: the layer tells the card each frame; the placement changes only when the answer changes.
   * @param {boolean} glass
   * @param {number|null} floor
   */
  setLayout(glass, floor) {
    const g = glass === true, f = floor === FLOOR_GLOBE ? FLOOR_GLOBE : (floor === FLOOR_CHART ? FLOOR_CHART : null);
    // a floor with the layer entered from none: the globe, or page 1 (globe -> page 1 -> off the floors -> page 1 -> globe cleared the layer's highlight on the way;
    // page 1 sends the saved state again, so the globe after it finds it held; review of E-a)
    const arrived = f !== null && this._floor === null;
    if (g !== this._glass || f !== this._floor || !this._placed) {
      this._glass = g;
      this._clampOpenForTouch();
      this._floor = f;
      if (f !== FLOOR_GLOBE && this._slTimer !== null) this._slStop();   // leaving the globe (page 1 included): Play stops
      this._place();
      this._renderLegend();                         // the rows are taller on glass
    }
    this._panelStep(f, arrived);
    if (this._els.legend && this._youSig() !== this._youSeen) this._renderLegend();   // a You switch changed out of the key's sight (the ship card's marker click)
  }

  /** Applies panelPlacement(glass, floor, clock shown) to the panel (no-op before the panel is built). */
  _place() {
    const root = this._els.root;
    if (!root) return;
    const p = panelPlacement(this._glass, this._floor, this._clockShown);
    root.style.top = p.top;
    root.style.bottom = p.bottom;
    root.style.right = p.right;
    root.style.maxHeight = p.maxHeight;
    // On the globe and page 1 the panel is the second box of the corner column (Sky 30 F): flush with the screen's right edge like the radio box (no right border,
    // no round corners on the sides that touch the screen or the buttons), round only at the bottom left.
    const column = this._floor === FLOOR_GLOBE || this._floor === FLOOR_CHART;
    root.style.borderRightWidth = column ? '0' : '1px';
    root.style.borderRadius = column ? '0 0 0 6px' : '6px';
    // Page 1 (floor 5, Sky 20): the panel is the object card ONLY: no search box, tick boxes or credit row (the page has its own buttons and the
    // credit is in the Tech library), and nothing at all while no dot is picked (`_syncDisplay`).
    const page1 = this._floor === FLOOR_CHART;
    root.style.visibility = 'visible';
    const e = this._els;
    if (e.input) e.input.style.display = page1 ? 'none' : '';
    if (e.msg) e.msg.style.display = page1 ? 'none' : '';
    this._syncCardGap();
    if (page1 && e.input && this._doc && this._doc.activeElement === e.input) e.input.blur();
    this._placed = true;
    this._syncDisplay();
    this._renderLegend();
    this._syncDodge();
  }

  /**
   * Whether the time buttons are on screen (main.js tells the card each frame; the globe's `-` steps can hide them). The panel then stands under them,
   * else at the top, and the radio box and right column dodge to match.
   * @param {boolean} shown
   */
  setClockShown(shown) {
    const s = shown !== false;
    if (s === this._clockShown) return;
    this._clockShown = s;
    if (this._els.root && this._placed) { this._place(); this._measure(); }
  }

  /** The card's own top rule and gap separate it from what is above it (the key and the search field); page 1 shows the card alone. */
  _syncCardGap() {
    const e = this._els;
    if (!e.card) return;
    const alone = this._page1();
    e.card.style.marginTop = alone ? '0' : '7px';
    e.card.style.paddingTop = alone ? '0' : '6px';
    e.card.style.borderTop = alone ? 'none' : '1px solid rgba(160,180,220,0.2)';
  }

  /** @returns {boolean} the card shows the debris page's card-only form (floor 5) */
  _page1() { return this._floor === FLOOR_CHART; }

  /** The panel's own display: on the globe it shows whenever the card is on; on page 1 only while a dot is picked (the key and the search field are not there). */
  _syncDisplay() {
    const root = this._els.root;
    if (!root) return;
    const want = this._shown && this._panelHidden !== true && (!this._page1() || !!this._info);
    const v = want ? 'block' : 'none';
    if (root.style.display !== v) root.style.display = v;
  }

  /**
   * The panel's box on screen (CSS px) as measured at the last write moment (a show, a render, a size change), or null while it is not on
   * screen. Cached so the chart can keep its labels clear of an open card without a per-frame layout read (Sky 20).
   * @returns {{x0:number,y0:number,x1:number,y1:number}|null}
   */
  box() { return this._box || null; }

  /** @private Measure the panel's box now (write moments only). */
  _measure() {
    const root = this._els.root;
    let b = null;
    if (root && this._shown && root.style.display !== 'none' && typeof root.getBoundingClientRect === 'function') {
      const r = root.getBoundingClientRect();
      if (r && r.width > 0 && r.height > 0) b = { x0: Math.round(r.left), y0: Math.round(r.top), x1: Math.round(r.right), y1: Math.round(r.bottom) };
    }
    // The time buttons above the panel are part of the corner column: the highlight's names keep clear of them too (Sky 30 F), whether or not the panel is up.
    const clock = this._shown && this._clockShown && this._floor != null && this._doc && this._doc.getElementById ? this._doc.getElementById(CLOCK_ID) : null;
    if (clock && clock.style && clock.style.display !== 'none' && typeof clock.getBoundingClientRect === 'function') {
      const c = clock.getBoundingClientRect();
      if (c && c.width > 0 && c.height > 0) {
        const cb = { x0: Math.round(c.left), y0: Math.round(c.top), x1: Math.round(c.right), y1: Math.round(c.bottom) };
        b = b ? { x0: Math.min(b.x0, cb.x0), y0: Math.min(b.y0, cb.y0), x1: Math.max(b.x1, cb.x1), y1: Math.max(b.y1, cb.y1) } : cb;
      }
    }
    const o = this._box;
    if ((!o && !b) || (o && b && o.x0 === b.x0 && o.y0 === b.y0 && o.x1 === b.x1 && o.y1 === b.y1)) return;
    this._box = b;
    if (this._layer && typeof this._layer.setKeepOut === 'function') this._layer.setKeepOut(b);   // the highlight's name boxes keep clear of the panel
  }

  /**
   * Floor 4 or 5 + showing: put the radio box and the right column (Targets / Target info panes, NEXT when shown) under the panel (attribute + the panel's
   * bottom + SKY_PANEL_GAP_PX as a CSS variable on <html>), on the Mac and the iPad alike (Sky 30 F: the panel is directly under the time buttons on both);
   * with no panel up on the globe they go under the time buttons; in every other state take it all back. Floor 5 (D7, review of 2026-11-19):
   * the panes of the right column are there on page 1 after a `+` as on floor 4 (no floor test in the `+` walk: PaneDensity, HUD `_densityIsAvailable`; the `+` / `-` KEYS are locked on floor 5 since Sky 20, the slider is not), so the same dodge applies. Writes
   * only on change; reads the panel's rect only here (a show, a re-render, a size change), never per frame.
   */
  _syncDodge() {
    const d = this._doc, de = d && d.documentElement;
    if (!de || !de.style || typeof de.setAttribute !== 'function') return;
    const root = this._els.root;
    this._syncDisplay();
    this._measure();
    // Page 1 shows the panel only with a card open: with none there is nothing to dodge.
    const panelUp = !!root && this._shown && this._panelHidden !== true && (this._floor === FLOOR_GLOBE || (this._floor === FLOOR_CHART && !!this._info));
    // Sky 30 (§102 row 7): on the globe the time buttons stand at the top right on every screen, so with no panel under them (the player hid it with `-`)
    // the radio box and right column still start under the buttons; with the buttons hidden too (a second `-`) they go back to the top.
    const clockOnly = !panelUp && !!root && this._floor === FLOOR_GLOBE && this._clockShown;
    const on = panelUp || clockOnly;
    if (!on) {
      if (this._dodgeOn) { de.removeAttribute(SKY_PANEL_TOP_ATTR); de.style.removeProperty(SKY_PANEL_DY_VAR); this._dodgeOn = false; this._dodgeDy = NaN; }
      return;
    }
    if (!this._dodgeStyle && d.head && d.createElement) {
      const st = d.createElement('style');
      st.id = SKY_PANEL_STYLE_ID;
      st.textContent = SKY_PANEL_TOP_CSS;
      d.head.appendChild(st);
      this._dodgeStyle = st;
    }
    const r = panelUp && typeof root.getBoundingClientRect === 'function' ? root.getBoundingClientRect() : null;
    const dy = panelUp ? Math.round((r && r.bottom) || 0) + SKY_PANEL_GAP_PX : SKY_CLOCK_EDGE_PX + SKY_CLOCK_H_PX + SKY_PANEL_GAP_PX;
    if (!this._dodgeOn) { de.setAttribute(SKY_PANEL_TOP_ATTR, ''); this._dodgeOn = true; }
    if (dy !== this._dodgeDy) { de.style.setProperty(SKY_PANEL_DY_VAR, `${dy}px`); this._dodgeDy = dy; }
  }

  /** Whether the CelesTrak status was joined into the data: when not, no dot is working or dead, so those two legend entries are hidden. */
  setStatusJoined(joined) {
    this._statusJoined = joined === true;
    this._renderLegend();
  }

  /** The fetch of the sky data failed: the card says so instead of showing an empty legend. */
  setLoadFailed(failed) {
    this._loadFailed = failed === true;
    this._renderLegend();
  }


  /* ---------------------------------------------------------------- the key: rows from the boxes and the ticks */

  /**
   * The rows of the key, top to bottom (DECISIONS §122 row 2): the five top boxes, and under an open one its rows, a level deeper each (10 px). A row is
   * `{t, rid, depth, label, hover, ...}`: t 'part' (a top box or an opener; `tick` is null for an opener with no tick of its own), 'kind' (a plain kind box), 'box' (a colour
   * box), 'mil', 'also' (a "with ..." box), 'plan' (a filing under a lit Planned), 'years' (the Starlink "Launched by" row), 'range' / 'details' / 'hover' (You). Nothing here
   * decides anything: the lists are PanelBoxes', the ticks PanelState's, the hidden kinds the layer's. With no catalogue (the panel shows only once the data is in, so
   * this is a bare card in a test) the colour boxes are none and the top boxes and kind boxes still draw.
   * @returns {Array<object>}
   */
  _keyRows() {
    const cat = this._cat();
    const boxes = this._boxesNow(), hiddenArr = this._hiddenKinds(), hid = new Set(hiddenArr), ps = this._ps;
    const litAt = new Map(ps.lit.map((e) => [e.id, e.c]));
    const open = (id) => ps.open.includes(id);
    const rows = [];
    const part = (id, depth, tick) => {
      const [label, hover0] = OPENER_WORDS[id];
      const hover = id === 'starlink' ? [hover0, starlinkOpenerHover(cat)].filter(Boolean).join('\n') : hover0;
      rows.push({ t: 'part', rid: `part-${id}`, id, depth, label, hover, tick, open: open(id) });
      return open(id);
    };
    const ptick = (id) => this._partTick(id, boxes, hiddenArr);
    const box = (b, depth) => {
      rows.push({ t: 'box', rid: `box-${b.id}`, id: b.id, depth, label: b.label, hover: b.hover, box: b, lit: litAt.has(b.id), color: litAt.get(b.id) || null,
        count: b.noCount ? null : b.count, flag: b.flag, tick: litAt.has(b.id) ? 'on' : 'off' });
      if (b.id === 'sl-planned' && litAt.has(b.id)) {
        for (const r of this._planRows) rows.push({ t: 'plan', rid: `plan-${r.plan}`, id: r.plan, depth: depth + 1, label: r.short || r.label, hover: r.sub || '', lit: r.plan === this._slPlan });
      }
    };
    const kind = (k, label, hover, depth) => {
      const i = CLASS_NAMES.indexOf(k);
      rows.push({ t: 'kind', rid: `kind-${k.replace(/ /g, '-')}`, id: k, depth, label, hover, color: CLASS_COLORS[i], tick: hid.has(k) ? 'off' : 'on' });
    };
    const inPart = (p) => boxes.filter((b) => b.part === p);

    // ---- Satellites
    if (part('satellites', 0, ptick('satellites'))) {
      if (this._kindInKey('starlink')) {
        if (part('starlink', 1, ptick('starlink'))) {
          for (const b of boxes) if (b.path[1] === 'starlink') box(b, 2);
          rows.push({ t: 'years', rid: 'years', depth: 2 });
        }
      }
      for (const [k, label, hover] of KIND_BOXES.satellites) if (this._kindInKey(k)) kind(k, label, hover, 1);
      if (this._onToggleMilitary && (!this._hasMilitary || this._hasMilitary())) rows.push({ t: 'mil', rid: 'military', depth: 1, label: MIL_NAME, hover: MIL_HINT, tick: this.militaryOn() ? 'on' : 'off' });
      const mission = boxes.filter((b) => b.path[1] === 'by-mission');
      if (mission.length) {
        if (part('by-mission', 1, null)) {
          for (const def of FAMILY_DEFS) {
            const mine = mission.filter((b) => b.path[2] === def.id);
            if (!mine.length) continue;
            const id = def.id, label = def.title;
            rows.push({ t: 'part', rid: `part-${id}`, id, depth: 2, label, hover: def.tag, tick: ptick(id), open: open(id) });
            if (open(id)) for (const b of mine) box(b, 3);
          }
          for (const b of mission) if (b.path.length === 2) box(b, 2);   // People
          rows.push({ t: 'also', rid: 'also-dead', id: 'dead', depth: 2, label: 'with dead ones', hover: 'adds each lit row\u2019s dead and no-status satellites', tick: ps.also.dead ? 'on' : 'off' });
        }
      }
    }
    // ---- Debris
    if (part('debris', 0, ptick('debris'))) {
      for (const [k, label, hover] of KIND_BOXES.debris) if (this._kindInKey(k)) kind(k, label, hover, 1);
      const clouds = boxes.filter((b) => b.path[1] === 'break-ups');
      if (clouds.length && part('break-ups', 1, null)) for (const b of clouds) box(b, 2);
    }
    // ---- Country
    const countries = inPart('country');
    if (part('country', 0, ptick('country'))) {
      for (const b of countries) box(b, 1);
      rows.push({ t: 'also', rid: 'also-with', id: 'with', depth: 1, label: 'with its stages and debris', hover: 'adds the rocket stages and the debris of every lit country', tick: (ps.also.stages || ps.also.debris) ? 'on' : 'off' });
    }
    // ---- Famous
    if (part('famous', 0, ptick('famous'))) for (const b of inPart('famous')) box(b, 1);
    // ---- You
    const you = this._you;
    if (this._youList().length) {
      if (part('you', 0, this._youState())) {
        if (you.range) rows.push({ t: 'range', rid: 'range', depth: 1, label: 'range', hover: REACH_HINT, tick: you.range.isOn() ? 'on' : 'off', color: REACH_COLOR });
        if (you.details) rows.push({ t: 'details', rid: 'details', depth: 1, label: 'details', hover: 'details: your own orbit as a ring, and the card of your ship kept open', tick: you.details.isOn() ? 'on' : 'off', color: VisualLaw.COLORS.PLAYER });
        // Mac only (§125 row 2, "for now" under You): a plain box, no colour dot (it lights nothing of its own)
        if (you.hover && !this._glass) rows.push({ t: 'hover', rid: 'hover-orbit', depth: 1, label: 'orbit on hover', hover: 'orbit on hover: the dot under the pointer shows its orbit faintly', tick: you.hover.isOn() ? 'on' : 'off' });
      }
    }
    return rows;
  }

  /** The key as drawn now (tests and the browser probe): one entry per row, top to bottom. */
  panelState() {
    return {
      lit: this.litBoxes(), open: [...this._ps.open], also: { ...this._ps.also },
      rows: this._specRows.map((r) => ({ rid: r.rid, t: r.t, id: r.id, depth: r.depth, label: r.label, tick: r.tick === undefined ? null : r.tick, open: r.open === undefined ? null : r.open, lit: !!r.lit,
        color: r.color || null, flag: r.flag ? r.flag.text : '', count: r.count === undefined ? null : r.count, hover: r.hover || '' })),
    };
  }

  /** One row of the key as a DOM node. @param {object} r a row of `_keyRows` @param {boolean} glass */
  _makeRow(r, glass) {
    const d = this._doc, e = this._els;
    if (r.t === 'years') {
      e.years.style.marginLeft = `${r.depth * KEY_INDENT_PX}px`;
      return e.years;
    }
    const el = (tag, css, text) => mkEl(d, tag, css, text);
    const minH = glass ? KEY_ROW_PX_GLASS : KEY_ROW_PX;
    const ROW = `display:flex;align-items:center;gap:4px;white-space:nowrap;cursor:pointer;box-sizing:border-box;min-height:${minH}px;padding:0 3px;border-radius:4px;touch-action:manipulation;margin-left:${r.depth * KEY_INDENT_PX}px`;
    const LABEL = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis';
    const tickBox = (st) => { const b = el('span', TICK_BOX_CSS); b.append(el('span', TICK_MARK_CSS)); setTickShape(b, st); return b; };
    // a colour box's hover is its name (with the flag) over its note; the other rows' hovers begin with their own name already
    const title = (extra) => (r.t === 'box' ? [r.flag ? `${r.flag.text} ${r.label}` : r.label, extra].filter(Boolean).join('\n') : extra || r.label);
    const row = el('div', ROW);
    row.id = `real-sky-key-${r.rid}`;
    row.setAttribute('tabindex', '0');
    row.title = glass ? '' : title(r.hover);
    const aria = (st) => (st === 'dash' ? 'mixed' : st === 'on' ? 'true' : 'false');
    if (r.t === 'part') {
      row.setAttribute('role', 'button');
      row.setAttribute('aria-expanded', r.open ? 'true' : 'false');
      row.setAttribute('aria-label', r.label);
      // Sky 54 E3: the tick box sits where a plain row's does (row padding 3 px): the wrap's own padding (touch: 14 px each side) hangs to the left of it,
      // and a part with no tick keeps an empty space as wide as the wrap is past the tick, so its label starts where a ticked part's does.
      const wrapW = glass ? 40 : 20, wrapPad = (wrapW - 12) / 2;
      if (!r.tick) row.append(el('span', `flex:none;width:${wrapW - wrapPad}px`));
      if (r.tick) {
        const wrap = el('span', `flex:none;display:flex;align-items:center;justify-content:center;align-self:stretch;width:${wrapW}px;margin-left:-${wrapPad}px`);
        wrap.id = `${row.id}-box`;
        wrap.setAttribute('role', 'checkbox');
        wrap.setAttribute('tabindex', '0');
        wrap.setAttribute('aria-label', r.label);
        wrap.setAttribute('aria-checked', aria(r.tick));
        wrap.title = row.title;
        wrap.append(tickBox(r.tick));
        // Sky 54 E1: Country and Famous have no kinds: a dash there (some of their boxes lit) means "turn it off" on a tap (the old `!== 'on'` asked for on, which re-lit
        // what was already lit, so the tick never changed); the next tap brings back what was lit (rule 4). Parts with kinds, and the families, keep dash -> on.
        wireNode(wrap, () => { const st = this.groupState(r.id); this.setGroupTicked(r.id, r.id === 'country' || r.id === 'famous' ? st === 'off' : st !== 'on'); });
        row.append(wrap);
        if (r.tick === 'off') row.style.opacity = '0.6';
      }
      // the open arrow: 16 px on the Mac, 20 px on touch (Sky 52, owner 12-02, DECISIONS §127 row 3: "the arrows get bigger"; was 11 px, about 5 px wide)
      row.append(el('span', LABEL, r.label), el('span', `flex:none;margin-left:auto;padding:${glass ? '0 8px' : '0 2px'};color:#9fb0d0;font-size:${glass ? 20 : 16}px;line-height:1`, r.open ? '\u25be' : '\u25b8'));
      wireNode(row, () => this.setGroupOpen(r.id, !r.open));
      return row;
    }
    if (r.t === 'plan') {
      row.style.cssText = `display:flex;align-items:center;box-sizing:border-box;margin:2px 0 0 ${r.depth * KEY_INDENT_PX}px;padding:0 6px;min-height:${minH}px;border-radius:3px;cursor:pointer;touch-action:manipulation;font-size:10px;${r.lit ? 'background:rgba(90,130,210,0.55);' : ''}`;
      row.setAttribute('role', 'button');
      if (r.lit) row.setAttribute('aria-current', 'true');
      row.append(el('span', LABEL, r.label));
      wireNode(row, () => this.hlTapRow({ plan: r.id }));
      return row;
    }
    row.setAttribute('role', 'checkbox');
    row.setAttribute('aria-label', r.label);
    row.setAttribute('aria-checked', aria(r.tick));
    row.append(tickBox(r.tick));
    if (r.tick === 'off' && r.t !== 'kind') row.style.opacity = ROW_OFF_OPACITY;   // §126 row 2: an unticked row reads off at a glance
    if (r.t === 'kind') {
      if (r.tick === 'off') row.style.opacity = '0.45';
      row.append(el('span', `flex:none;display:inline-block;width:7px;height:7px;border-radius:50%;background:${r.color}`), el('span', LABEL, r.label));
      wireNode(row, () => this.toggleKind(r.id));
    } else if (r.t === 'box') {
      row.setAttribute('data-box', r.id);
      // the swatch is the box's colour while it is lit, an outline when it is not (an outline in the box's own colour when it has a fixed one)
      const sw = el('span', r.lit ? `flex:none;display:inline-block;width:7px;height:7px;border-radius:50%;background:${r.color}` : `flex:none;display:inline-block;box-sizing:border-box;width:7px;height:7px;border-radius:50%;border:1px solid ${r.box.color || '#9fb0d0'}`);
      sw.setAttribute('data-swatch', r.lit ? r.color : '');
      row.append(sw);
      if (r.flag && r.flag.text) { const f = el('span', 'flex:none', r.flag.text); f.title = r.flag.name; row.append(f); }
      row.append(el('span', LABEL, r.label));
      if (r.count !== null && r.count !== undefined) row.append(el('span', 'flex:none;margin-left:auto;padding-left:4px;color:#8392b3', fmtInt(r.count)));
      wireNode(row, () => this.tickBox(r.id));   // no preview on a mouse resting on the row: the globe shows only what is ticked (owner 12-01, §126 row 1)
    } else if (r.t === 'mil') {
      row.id = 'real-sky-key-military';
      row.append(el('span', `flex:none;display:inline-block;width:9px;height:9px;box-sizing:border-box;border:1px solid ${MIL_COLOR};border-radius:50%;margin:-1px`), el('span', LABEL, r.label));
      wireNode(row, () => { if (this._onToggleMilitary) this._onToggleMilitary(); this._renderLegend(); });
    } else if (r.t === 'also') {
      row.append(el('span', LABEL, r.label));
      wireNode(row, () => this.setAlsoOn(r.id));
    } else if (r.t === 'range' || r.t === 'details' || r.t === 'hover') {
      const sw = this._you[r.t];
      if (r.color) row.append(el('span', `flex:none;display:inline-block;width:7px;height:7px;border-radius:50%;background:${r.color}`));
      row.append(el('span', LABEL, r.label));
      wireNode(row, () => { if (sw) sw.setOn(!sw.isOn()); this.refreshKinds(); });
    }
    return row;
  }

  _renderLegend() {
    const e = this._els;
    if (!e.root) return;
    this._youSeen = this._youSig();
    const p1 = this._page1();                       // page 1 (Sky 20): the card only: no failure line, key or credit row
    e.fail.style.display = this._loadFailed && !p1 ? 'block' : 'none';
    const rows = p1 || this._loadFailed ? [] : this._keyRows();
    this._specRows = rows;
    e.legend.style.display = rows.length ? 'flex' : 'none';
    e.credit.style.display = this._loadFailed || p1 ? 'none' : 'block';
    const glass = this._glass;
    const sig = `${glass ? 1 : 0}~${rows.map((r) => [r.rid, r.tick, r.lit ? 1 : 0, r.color || '', r.count === undefined ? '' : r.count, r.open ? 1 : 0, r.label, r.flag ? r.flag.text : ''].join('|')).join(';')}`;
    if (sig !== this._keySig) {
      this._keySig = sig;
      this._rowEls = {};
      e.legend.textContent = '';
      for (const r of rows) { const node = this._makeRow(r, glass); if (node) { e.legend.append(node); this._rowEls[r.rid] = node; } }
    }
    if (rows.some((r) => r.t === 'years')) {
      e.years.style.display = 'block';
      e.years.style.opacity = this._slLit() ? '1' : '0.45';   // dimmed while no layer with a year is lit
      this._hlDrawYears(glass);
    }
    this._renderLead();                             // what is lit decides the card's lead (a lit box is passed over)
    this._syncDodge();                              // the panel's height may have changed (rows shown or hidden)
  }

  /**
   * The Starlink row of the key as drawn now (tests and the browser probe): `shown` the row is on screen, `open` its rows are, `rows` one per layer in order with `lit`,
   * `plans` Planned's filings (only while Planned is lit), `year` the "Launched by" row (`dim` while no layer with a year is lit), `play` the Play button's word ('' when it is left out).
   * @returns {{shown: boolean, open: boolean, rows: Array<{title: string, lit: boolean}>, plans: Array<{title: string, lit: boolean}>, year: {shown: boolean, dim: boolean, text: string}, play: string}}
   */
  slKeyState() {
    const e = this._els, rs = this._specRows;
    const shown = rs.some((r) => r.rid === 'part-starlink'), open = rs.some((r) => r.t === 'years');
    return {
      shown, open,
      rows: rs.filter((r) => r.t === 'box' && r.id.startsWith('sl-')).map((r) => ({ title: r.label, lit: !!r.lit })),
      plans: rs.filter((r) => r.t === 'plan').map((r) => ({ title: r.label, lit: !!r.lit })),
      year: { shown: open, dim: open && !this._slLit(), text: open && e.yText ? e.yText.textContent : '' },
      play: open && e.play && e.play.style.display !== 'none' ? e.play.textContent : '',
    };
  }

  show() {
    if (this._isGlass) this._glass = this._isGlass() === true;
    this._build();
    this._shown = true;
    this._place();
  }

  hide() {
    this._shown = false;
    this._syncDisplay();
    this._syncDodge();
    if (this._els.input && this._doc && this._doc.activeElement === this._els.input) this._els.input.blur();
  }

  /** The field's Enter: runs the search through the layer. */
  search(query) {
    if (!this._onSearch) return -1;
    return this._onSearch(query);
  }

  /** A tap picked an object: the search text no longer describes the card, so it goes. */
  clearSearch() { if (this._els.input) this._els.input.value = ''; }

  /** The object's card (fields from cardFields) or null to close it. */
  setObject(info) {
    this._info = info || null;
    if (info && this._panelHidden === true) this.setPanelHidden(false);   // a tapped dot shows the panel again (DECISIONS §102 row 3)
    if (this._els.msg) this._els.msg.textContent = '';
    this._render();
  }

  setNoMatch(query) {
    if (this._els.msg) this._els.msg.textContent = query ? `No match for "${query}"` : '';
  }

  setCredit(text) {
    this._credit = text || '';
    this._renderCredit();
  }

  /** Opens / closes the full credit wording (the default is the one short line). */
  toggleCredit() {
    this._creditOpen = !this._creditOpen;
    this._renderCredit();
  }

  /** True while the full credit wording shows. */
  creditOpen() { return this._creditOpen === true; }

  /** The credit line as drawn now (short by default, the full wording when opened). */
  creditText() { return this._els.credit ? this._els.credit.textContent : ''; }

  _renderCredit() {
    const c = this._els.credit;
    if (!c) return;
    c.textContent = this._creditOpen ? this._credit : shortCredit(this._credit);
    c.setAttribute('aria-expanded', this._creditOpen ? 'true' : 'false');
    c.title = this._creditOpen ? 'Tap to shorten' : 'Tap for the full credit';
  }


  /* ---------------------------------------------------------------- the layer, and the Starlink "Launched by" row */

  /** The layer gives the card its highlight calls (`setHighlight`, `clearHighlight`, `highlight`, `isActive`, `setKeepOut`, `flyTo`, `select`, `rowOf`, `catalogue`, `highlights`). main.js calls this right after building the layer. */
  attachLayer(layer) {
    if (this._offHl) { this._offHl(); this._offHl = null; }
    this._layer = layer || null;
    this._boxes = null; this._boxesKey = ''; this._boxesCat = null; this._boxesHl = null;
    this._slOverlay = null;
    if (layer && typeof layer.onHighlightChange === 'function') this._offHl = layer.onHighlightChange((h) => this._hlOnLayer(h));
    this._renderLegend();
  }

  /** The Starlink layers' "Launched by" control (Sky 37 M task 6): row 1 "◀ 2026 ▶", row 2 a full-width Play button; built here, placed under the open Starlink box of the key. */
  _buildYears(el) {
    const mk = (id, css) => { const e = el('div', css); e.id = id; return e; };
    const years = mk('real-sky-hl-years', 'display:none;margin-top:4px');
    const yrRow = mk('real-sky-hl-yrrow', 'display:flex;align-items:center;justify-content:space-between;gap:4px');
    const yBtn = (id, text, label, fn) => {
      const b = mk(id, `flex:none;display:flex;align-items:center;justify-content:center;box-sizing:border-box;${HL_BTN_CSS}`);
      b.textContent = text; b.setAttribute('aria-label', label); pressNode(b, fn);
      return b;
    };
    const yPrev = yBtn('real-sky-hl-yprev', '\u25c0', 'An earlier launch year', () => this._slStep(-1));
    const yText = mk('real-sky-hl-year', 'flex:1;min-width:0;text-align:center;color:#e8eefc;font-size:12px');
    const yNext = yBtn('real-sky-hl-ynext', '\u25b6', 'A later launch year', () => this._slStep(1));
    yrRow.append(yPrev, yText, yNext);
    const play = mk('real-sky-hl-play', `display:flex;align-items:center;justify-content:center;box-sizing:border-box;margin-top:3px;${HL_BTN_CSS}`);
    play.textContent = 'Play';
    pressNode(play, () => this._slPlay());
    years.append(yrRow, play);
    return { years, yPrev, yText, yNext, play };
  }

  /** Whether the "Launched by" Play row is left out (the player asked for less motion). */
  _slReduced() { try { return this._reducedMotion() === true; } catch (_) { return false; } }

  /** A Starlink layer with a year (not Planned) is lit. */
  _slLit() { return this._ps.lit.some((e) => e.id.startsWith('sl-') && e.id !== ID_SL_PLANNED); }

  /**
   * The year row and Play act on a layer that has a year: with none lit, the 53° layer (the biggest) is ticked first, so what the year changes is on the globe
   * (the old "All" layer is gone, §122 row 2, which the coordinator's call put in the plan; ticking 53° here is lane E's call, named to the owner at his look).
   * @returns {boolean} a layer with a year is lit now
   */
  _slEnsureLit() {
    if (this._slLit()) return true;
    this.tickBox('sl-53', true);
    return this._slLit();
  }

  /** The year or the filing changed: the boxes are built again for it, the overlay is re-specced and the same highlight id swaps the sets. */
  _slReissue() { this._commit(); }

  /** A hand step of the year (the arrows): Play stops. With no year layer lit, 53° is ticked first. @param {number} d -1 or 1 */
  _slStep(d) {
    if (!this._ensureInit() || !this._slEnsureLit()) return;
    this._slStop();
    const y = Math.min(YEAR_MAX, Math.max(YEAR_MIN, this._slYear + d));
    if (y === this._slYear) { this._renderLegend(); return; }
    this._slYear = y;
    this._slReissue();
  }

  /** Play: from 2019, a year every 1.2 s, stops at the last year; a tap while playing stops it. No timer under reduced motion. */
  _slPlay() {
    if (this._slReduced()) return;
    if (this._slTimer !== null) { this._slStop(); this._renderLegend(); return; }
    if (!this._ensureInit() || !this._slEnsureLit()) return;
    this._slYear = YEAR_MIN;
    this._slTimer = this._timers.set(() => this._slTick(), SL_PLAY_MS);
    this._slReissue();
  }

  _slTick() {
    if (this._slYear >= YEAR_MAX) { this._slStop(); this._renderLegend(); return; }
    this._slYear += 1;
    if (this._slYear >= YEAR_MAX) this._slStop();
    this._slReissue();
  }

  /** Stop Play (a no-op when it is not playing). */
  _slStop() {
    if (this._slTimer === null) return;
    const id = this._slTimer;
    this._slTimer = null;
    this._timers.clear(id);
  }

  /** The year and the filing now, and whether Play runs (tests and the browser probe). */
  slState() { return { year: this._slYear, plan: this._slPlan, playing: this._slTimer !== null, overlay: this._slOverlay }; }

  /** A filing row under a lit Planned: that filing is drawn (the rims spec swaps; nothing else moves). @param {{plan: string}} row @returns {boolean} */
  hlTapRow(row) {
    if (!row || !row.plan || !STARLINK_PLANS.some((p) => p.id === row.plan) || !this.boxLit('sl-planned')) return false;
    this._slPlan = row.plan;
    this._slReissue();
    return true;
  }

  /** The Starlink layers' "Launched by" control: the year between two arrows, and Play (left out under reduced motion), under the open Starlink box. Cheap: runs with every redraw of the key. */
  _hlDrawYears(glass) {
    const e = this._els;
    const px = glass ? KEY_ROW_PX_GLASS : KEY_ROW_PX - 2;
    const first = this._slYear <= YEAR_MIN, last = this._slYear >= YEAR_MAX;
    for (const [b, off] of [[e.yPrev, first], [e.yNext, last]]) {
      b.style.minHeight = `${px}px`; b.style.width = glass ? '44px' : '32px';
      b.style.opacity = off ? '0.35' : '1';
      b.setAttribute('aria-disabled', off ? 'true' : 'false');
    }
    if (e.yText.textContent !== String(this._slYear)) e.yText.textContent = String(this._slYear);
    e.years.title = glass ? '' : SL_YEAR_HOVER;
    const showPlay = !this._slReduced();
    e.play.style.display = showPlay ? 'flex' : 'none';
    e.play.style.minHeight = `${px}px`;
    const text = this._slTimer !== null ? 'Stop' : 'Play';
    if (e.play.textContent !== text) e.play.textContent = text;
  }

  _render() {
    const e = this._els;
    if (!e.root) return;
    this._renderLegend();
    this._renderCredit();
    const i = this._info;
    e.card.style.display = i ? 'block' : 'none';
    if (!i) { this._cardNorad = null; this._syncDodge(); return; }
    e.dot.style.background = CLASS_COLORS[i.cls] || CLASS_COLORS[5];
    e.nameEl.textContent = i.short || i.name;   // a Famous object with a short name ("ISS", "Hubble") shows it; the catalogue name is in the hover
    if (e.flagEl) { e.flagEl.textContent = i.flag && i.flag.text ? i.flag.text : ''; e.flagEl.title = i.flag && i.flag.name ? i.flag.name : ''; }   // right after the name (rule 9; the Soviet Union reads "USSR")
    // Sky 34 (owner 2026-11-25): the card prints the story, then the values only, one per line (kind, height, mass, "launched <year>"), no label column; the rest is the name's hover.
    if (e.titleEl) e.titleEl.title = [i.short ? i.name : null, `number ${i.norad}`, `tilt ${i.tilt}`, `size ${i.size}`, i.sizeNote, i.asOf].filter(Boolean).join('\n');
    const rows = [
      i.story ? [null, i.story, true] : null,          // a Famous object's line (HighlightItems.famousStory), full width, quiet
      i.kind,
      i.height, i.mass || null,
      i.launched ? `launched ${i.launched}` : null,
    ].filter(Boolean);
    e.body.textContent = '';
    for (const r of rows) {
      const line = this._doc.createElement('div');
      if (Array.isArray(r)) {                          // the story
        const [, v, quiet] = r;
        line.style.cssText = quiet ? 'margin-top:1px;margin-bottom:3px;color:#c9d6ef;font-size:10px;line-height:1.3' : 'margin-top:2px;color:#ffb06b;font-size:10px';
        line.textContent = v;
      } else if (typeof r === 'object') {
        line.style.cssText = 'overflow-wrap:anywhere';
        line.textContent = r.text;
        line.title = r.title;
      } else {
        line.style.cssText = 'overflow-wrap:anywhere';
        line.textContent = r;
      }
      e.body.append(line);
    }
    this._syncDodge();                              // a card opened or closed: the panel's bottom moved
    if (i.norad !== this._cardNorad) { this._cardNorad = i.norad; this._scrollCardIntoView(); }   // a newly opened card is in view (the panel scrolls)
  }
}

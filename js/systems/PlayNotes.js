/**
 * PlayNotes: the short play notes that go out quietly in the background (telemetry 6, DECISIONS §120 rows 1, 4, 5; the
 * "Share play notes" start-screen switch is §123 row 3). One note = a plain-numbers summary of one stretch of play, made from
 * the play log (PlayRecorder) and nothing else: no names, no e-mail, no text the player typed (a radio line the game itself
 * drew is kept, 120 characters).
 *
 *  - `summarizeNotes(entries, { fromW, toW, why })` is PURE: it reads only play-log entries (kinds in PlayRecorder.js) with
 *    `fromW <= w < toW` and returns the notes content (`type: 'notes'`) that Lane S's outbox stamps and sends and its daily
 *    summary reads (field names are a contract: plan telemetry-6 D-N2).
 *  - `wirePlayNotes({ win, doc, bus, recorder, submit, enabled })` decides WHEN: on MISSION_COMPLETE, GAME_OVER, WIN and MENU,
 *    and when the page hides. Node-safe: no window or document at module scope, everything injected.
 *
 * A "stuck spell" is 30 s or more of GAME time (`g`: it stops while the game is paused, so a pause is not being stuck) in play
 * with no progress event, not counting autopilot flights or the screens that are not play (menu, briefing, shop...).
 *
 * @module systems/PlayNotes
 */

import { Events } from '../core/Events.js';
import { eventBus as defaultBus } from '../core/EventBus.js';
import { missionName } from '../core/missionProgress.js';

/** A spell shorter than this (game seconds) is not "stuck". */
export const STUCK_MIN_S = 30;
/** A span shorter than this (wall seconds) with no event in it is not worth a note. */
export const SPAN_MIN_S = 20;
/** At most this many spells go in one note (the longest are kept). */
export const SPELLS_MAX = 20;
/** Bus events that count as the player getting somewhere (they end a stuck spell). */
export const PROGRESS_EVENTS = new Set([
  'CATCH_COUNTED', 'NET_CATCH_SUCCESS', 'NET_FIRED', 'ARM_DEPLOYED', 'LASSO_FIRED', 'TARGET_SELECTED',
  'SCAN_INITIATED', 'SCAN_COMPLETE', 'SCAN_WIDE', 'MISSION_BEAT_SATISFIED', 'HINT_SATISFIED', 'MISSION_START', 'MISSION_COMPLETE',
]);
/** The game states where the player flies (the rest are menu, briefing, shop, game over, win). */
const PLAY_STATES = new Set(['ORBITAL_VIEW', 'APPROACH', 'INTERACTION']);

const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
const cut = (s, n) => String(s == null ? '' : s).slice(0, n);
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const bump = (obj, key, cap) => {
  const k = cut(key == null ? 'unknown' : key, 60);
  if (!(k in obj) && Object.keys(obj).length >= cap) return;
  obj[k] = (obj[k] || 0) + 1;
};

function median(sorted) {
  const n = sorted.length;
  if (!n) return null;
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}

/**
 * Stuck spells in a window of the log (see the module header).
 * @param {object[]} win the window's entries, oldest first
 * @param {object[]} before every entry before the window (for the radio line shown before a spell)
 * @param {number} baseG game seconds at the start of the window
 * @returns {{ spells: object[], longestS: number }}
 */
function findStuck(win, before, baseG) {
  // The screen and the autopilot at the start of the window come from the last such event BEFORE it: `g` also runs on the
  // menu, game-over, shop and briefing screens, so a span that holds no screen change must not be taken for play. With no
  // event before the window the page is on the menu (not playing, autopilot off).
  let playing = false;
  let autopilot = false;
  let sawState = false;
  let sawAutopilot = false;
  for (let i = before.length - 1; i >= 0 && !(sawState && sawAutopilot); i--) {
    const e = before[i];
    if (e.k !== 'event') continue;
    if (!sawState && e.ev === 'GAME_STATE_CHANGE' && e.d && typeof e.d.to === 'string') { playing = PLAY_STATES.has(e.d.to); sawState = true; }
    else if (!sawAutopilot && (e.ev === 'AUTOPILOT_ENGAGE' || e.ev === 'AUTOPILOT_ARRIVED' || e.ev === 'AUTOPILOT_DISENGAGE')) {
      autopilot = e.ev === 'AUTOPILOT_ENGAGE';
      sawAutopilot = true;
    }
  }
  let idleS = 0;
  let lastG = baseG;
  let startG = baseG;          // game seconds at the last progress event (where the spell began)
  let lastSnap = null;
  let lastLine = null;
  let lineAtStart = null;
  const all = [];
  const lineOf = (e) => (e.k === 'coach' || e.k === 'hint' ? cut(e.text, 120) : null);
  // the radio line (or hint) drawn last before the window
  for (let i = before.length - 1; i >= 0 && lineAtStart === null; i--) lineAtStart = lineOf(before[i]);
  lastLine = lineAtStart;

  const close = (endSnap) => {
    if (idleS >= STUCK_MIN_S) {
      const s = endSnap || lastSnap || {};
      all.push({
        atS: Math.round(startG - baseG), lenS: Math.round(idleS), mission: num(s.mission), beat: s.beat == null ? null : cut(s.beat, 60),
        lastLine: lineAtStart,
      });
    }
  };

  for (const e of win) {
    const g = num(e.g) ?? lastG;
    if (g > lastG) { if (playing && !autopilot) idleS += g - lastG; lastG = g; }
    if (e.k === 'snap') lastSnap = e;
    const line = lineOf(e);
    if (line !== null) lastLine = line;
    if (e.k !== 'event') continue;
    if (e.ev === 'GAME_STATE_CHANGE' && e.d && typeof e.d.to === 'string') playing = PLAY_STATES.has(e.d.to);
    else if (e.ev === 'AUTOPILOT_ENGAGE') autopilot = true;
    else if (e.ev === 'AUTOPILOT_ARRIVED' || e.ev === 'AUTOPILOT_DISENGAGE') autopilot = false;
    if (PROGRESS_EVENTS.has(e.ev)) {
      close(lastSnap);
      idleS = 0; startG = lastG; lineAtStart = lastLine;
    }
  }
  close(lastSnap);
  const longestS = all.reduce((m, s) => Math.max(m, s.lenS), 0);
  const spells = all.length > SPELLS_MAX ? all.slice().sort((a, b) => b.lenS - a.lenS).slice(0, SPELLS_MAX).sort((a, b) => a.atS - b.atS) : all;
  return { spells, longestS };
}

/**
 * Summarise a stretch of play. Pure.
 * @param {object[]} entries the play log's entries (`PlayRecorder.snapshot().entries`), oldest first
 * @param {object} [opts]
 * @param {number} [opts.fromW=0] first wall ms (inclusive)
 * @param {number} [opts.toW=Infinity] last wall ms (exclusive)
 * @param {string} [opts.why='manual'] what ended the span ('complete', 'gameover', 'win', 'menu', 'hidden', ...)
 * @returns {object} the notes content (`type: 'notes'`), see the module header
 */
export function summarizeNotes(entries, { fromW = 0, toW = Infinity, why = 'manual' } = {}) {
  const all = Array.isArray(entries) ? entries : [];
  const win = [];
  let baseG = 0;
  const before = [];
  for (const e of all) {
    if (!e || typeof e.w !== 'number') continue;
    if (e.w < fromW) { before.push(e); baseG = num(e.g) ?? baseG; continue; }
    if (e.w >= toW) break;
    win.push(e);
  }
  const firstW = win.length ? win[0].w : fromW;
  const lastW = win.length ? win[win.length - 1].w : fromW;
  const endW = Number.isFinite(toW) ? toW : lastW;
  const startW = Math.max(0, Number.isFinite(fromW) ? fromW : firstW);
  const endG = win.length ? (num(win[win.length - 1].g) ?? baseG) : baseG;

  const ev = win.filter((e) => e.k === 'event');
  const count = (name) => ev.reduce((n, e) => n + (e.ev === name ? 1 : 0), 0);
  const snaps = win.filter((e) => e.k === 'snap');

  // mission and outcome: the first decisive event in the window decides
  let outcome = null;
  let reason = null;
  let missionNum = null;
  let gameOverReason = null;
  for (const e of ev) {
    if (e.ev === 'MISSION_COMPLETE' && outcome === null) { outcome = 'complete'; missionNum = num(e.d && e.d.mission); }
    if (e.ev === 'GAME_STATE_CHANGE' && e.d) {
      if (e.d.to === 'GAME_OVER') {
        const why1 = cut(e.d.payload == null ? 'unknown' : e.d.payload, 40);
        gameOverReason = gameOverReason || why1;
        if (outcome === null) { outcome = 'failed'; reason = why1; }
      } else if (e.d.to === 'WIN' && outcome === null) outcome = 'complete';
      else if (e.d.to === 'MENU' && outcome === null) outcome = 'left';
    }
  }
  if (outcome === null) outcome = why === 'hidden' ? 'left' : 'ongoing';
  if (missionNum === null) {
    for (let i = snaps.length - 1; i >= 0 && missionNum === null; i--) missionNum = num(snaps[i].mission);
  }
  if (missionNum === null) {
    const ms = ev.find((e) => e.ev === 'MISSION_START' && e.d && num(e.d.missionNumber) !== null);
    if (ms) missionNum = ms.d.missionNumber;
  }

  const nets = { fired: count('NET_FIRED'), caught: count('NET_CATCH_SUCCESS'), missed: count('NET_CATCH_MISS'), missReasons: {} };
  for (const e of ev) if (e.ev === 'NET_CATCH_MISS') bump(nets.missReasons, e.d && e.d.reason, 12);

  const stuck = findStuck(win, before, baseG);

  const upgrades = [];
  const skills = [];
  const libEntries = {};
  for (const e of ev) {
    if (e.ev === 'UPGRADE_PURCHASED' && e.d && (e.d.id != null || e.d.type != null) && upgrades.length < 40) {
      // spring / tether tier purchases (ShopScreen.js) carry no `id`, only `type`
      upgrades.push(cut(e.d.id != null ? e.d.id : e.d.type, 40));
    }
    else if (e.ev === 'SKILL_DISCOVERED' && e.d && e.d.skillId != null && skills.length < 40) skills.push(cut(e.d.skillId, 40));
    else if (e.ev === 'CODEX_VIEWED' && e.d && e.d.id != null) bump(libEntries, e.d.id, 40);
  }
  if (gameOverReason === null) {
    const cg = ev.find((e) => e.ev === 'COLLISION_GAME_OVER');
    if (cg) gameOverReason = cut(cg.d && cg.d.reason ? cg.d.reason : 'collision', 40);
  }

  // floors: seconds = 1 s snaps per floor value; changes = floor value changes (a null is "no ladder", not a floor)
  const floorSeconds = {};
  let floorChanges = 0;
  let lastFloor = null;
  for (const s of snaps) {
    const f = num(s.floor);
    if (f === null) continue;
    floorSeconds[String(f)] = (floorSeconds[String(f)] || 0) + 1;
    if (lastFloor !== null && f !== lastFloor) floorChanges++;
    lastFloor = f;
  }

  const fpsAll = snaps.map((s) => num(s.fps)).filter((x) => x !== null && x > 0).sort((a, b) => a - b);
  const fps = fpsAll.length
    ? { median: Math.round(median(fpsAll)), p10: Math.round(fpsAll[Math.floor(0.1 * (fpsAll.length - 1))]), slowShare: r2(fpsAll.filter((x) => x < 30).length / fpsAll.length) }
    : { median: null, p10: null, slowShare: null };

  const first = snaps[0] || null;
  const last = snaps[snaps.length - 1] || null;
  const kg = (s, key) => (s && num(s[key]) !== null ? r2(s[key]) : null);

  const errs = win.filter((e) => e.k === 'error');

  return {
    type: 'notes',
    why: cut(why, 20),
    span: { realS: r1(Math.max(0, endW - startW) / 1000), gameS: r1(Math.max(0, endG - baseG)) },
    mission: { num: missionNum, name: missionNum === null ? null : missionName(missionNum), outcome, reason },
    catches: count('CATCH_COUNTED'),
    nets,
    daughters: { sent: count('ARM_DEPLOYED'), caught: count('ARM_CAPTURED'), failed: count('ARM_CAPTURE_FAILED'), lost: count('ARM_LOST') },
    lasso: { fired: count('LASSO_FIRED'), caught: count('LASSO_CAPTURED'), missed: count('LASSO_MISSED') },
    stuck: { spells: stuck.spells, longestS: stuck.longestS, hintsShown: win.reduce((n, e) => n + (e.k === 'hint' ? 1 : 0), 0), forcedCards: count('TEACHING_MOMENT_FORCE') },
    losses: {
      netsTorn: count('NET_TORN'), daughtersLost: count('ARM_LOST'), fuelOut: count('FUEL_DEPLETED'), crashWarnings: count('COLLISION_WARNING'),
      gameOver: gameOverReason, retries: count('GAMEOVER_RETRY'),
    },
    rewards: { upgrades, contracts: count('CONTRACT_COMPLETE'), skills, missionsDone: count('MISSION_COMPLETE') },
    floors: { seconds: floorSeconds, changes: floorChanges },
    library: { opens: count('CODEX_OPENED'), entries: libEntries },
    pauses: count('PAUSE_RESUME') + count('PAUSE_MENU'),
    errors: { count: errs.length, first: errs.slice(0, 3).map((e) => cut(e.msg, 120)) },
    fps,
    gas: { startKg: kg(first, 'gasKg'), endKg: kg(last, 'gasKg') },
    argon: { startKg: kg(first, 'argonKg'), endKg: kg(last, 'argonKg') },
  };
}

/**
 * Decide when notes go and hand each to `submit`.
 * @param {object} d
 * @param {object} [d.win] window-like: `addEventListener` for `pagehide`
 * @param {object} [d.doc] document-like: `addEventListener` for `visibilitychange`, `visibilityState`
 * @param {{on: Function}} [d.bus] the event bus (default the game's)
 * @param {{snapshot: Function, elapsedMs: Function}} d.recorder the play recorder
 * @param {function(object): *} [d.submit] Lane S's outbox (default: nothing is sent); never has to be awaited
 * @param {function(): boolean} [d.enabled] false = nothing is made (default on)
 * @param {object} [d.EventsTable] the Events table (tests)
 * @returns {{ flush: function(string): (object|null), stop: function(): void, lastNote: function(): (object|null) } | null}
 */
export function wirePlayNotes({ win, doc, bus, recorder, submit, enabled, EventsTable } = {}) {
  if (!recorder || typeof recorder.snapshot !== 'function') return null;
  const B = bus || defaultBus;
  const E = EventsTable || Events;
  const send = typeof submit === 'function' ? submit : async () => 'off';
  const isOn = typeof enabled === 'function' ? enabled : () => true;
  const offs = [];
  let fromW = 0;
  let last = null;
  let warned = false;
  const warn = (e) => {
    if (warned) return;
    warned = true;
    try { console.warn('[PlayNotes] ' + (e && e.message ? e.message : e)); } catch (_e) { /* no console */ }
  };

  /** Make and send one note for the span since the last one. Never throws. */
  const flush = (why) => {
    try {
      const snap = recorder.snapshot();
      const entries = snap && Array.isArray(snap.entries) ? snap.entries : [];
      const lastEntryW = entries.length ? entries[entries.length - 1].w : 0;
      const nowW = Math.max(lastEntryW, typeof recorder.elapsedMs === 'function' ? recorder.elapsedMs() : 0);
      const toW = nowW + 1;
      const from = fromW;
      if (!isOn()) { fromW = toW; return null; }   // switched off: what happened meanwhile is never sent later
      const hasEvent = entries.some((e) => e && e.k === 'event' && e.w >= from && e.w < toW);
      if ((toW - from) / 1000 < SPAN_MIN_S && !hasEvent) return null;
      const note = summarizeNotes(entries, { fromW: from, toW, why });
      fromW = toW;
      last = note;
      let r;
      try { r = send(note); } catch (e) { warn(e); return note; }
      if (r && typeof r.then === 'function') r.then(null, warn);
      return note;
    } catch (e) { warn(e); return null; }
  };

  // The recorder subscribes to the same bus (possibly AFTER this call), so an event that just fired may not be in the log yet:
  // build on a microtask, after the whole emit has run. A page hide builds at once (a closing iPad tab gives no second chance).
  const later = (why) => {
    const run = () => { flush(why); };
    if (typeof queueMicrotask === 'function') queueMicrotask(run); else Promise.resolve().then(run);
  };
  if (B && typeof B.on === 'function') {
    if (E.MISSION_COMPLETE) offs.push(B.on(E.MISSION_COMPLETE, () => later('complete')));
    if (E.GAME_STATE_CHANGE) {
      offs.push(B.on(E.GAME_STATE_CHANGE, (d) => {
        const to = d && d.to;
        if (to === 'GAME_OVER') later('gameover');
        else if (to === 'WIN') later('win');
        else if (to === 'MENU') later('menu');
      }));
    }
  }
  const onVisibility = () => { if (doc && doc.visibilityState === 'hidden') flush('hidden'); };
  const onPageHide = () => { flush('hidden'); };
  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', onVisibility);
    offs.push(() => { if (typeof doc.removeEventListener === 'function') doc.removeEventListener('visibilitychange', onVisibility); });
  }
  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('pagehide', onPageHide);
    offs.push(() => { if (typeof win.removeEventListener === 'function') win.removeEventListener('pagehide', onPageHide); });
  }

  return {
    flush,
    lastNote: () => last,
    stop() { for (const off of offs.splice(0)) { try { off(); } catch (_e) { /* gone */ } } },
  };
}

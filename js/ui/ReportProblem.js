/**
 * @module ui/ReportProblem — the "Report a problem" flow (DECISIONS §120 rows 1-4, §123 rows 1-2): a tester presses P, taps
 * "Report a problem" on the pause card (or in the iPad's side drawer), taps the spot on the screen, adds a note if she wants,
 * presses Send and plays on. Everything after Send is the outbox's job (`submit`, Telemetry 6 lane S); this module only
 * builds the content and shows what happened.
 *
 * `open()`: (1) the picture is taken at once, before any card is drawn (`captureShot`, main.js); (2) a full-screen clear
 * layer with a banner "Tap where the problem is" and Skip; (3) the tap sets the ring, `spot` (0..1 of the viewport) and
 * `under` (ids of the elements at the spot, top first, this module's own layers and the pause card left out); a second tap
 * moves the ring; (4) a card on the half of the screen away from the ring: a note box (1,000 characters), Send, Cancel;
 * Esc = Cancel. Send calls `submit(content)` and says what came back; the card closes 1.5 s later and the game stays paused
 * under the pause card. Cancel sends nothing.
 *
 * While open: `isOpen()` is true (the pause card reads it and lets every tap and key through), the pause card's dark layer
 * is hidden (`visibility`, so the card's own show/hide is not touched), and one window-capture key handler stops every key
 * from reaching the game (no preventDefault: typing in the box still works), so a P pressed here cannot unpause the game.
 *
 * Node-safe: no `window`/`document` at module scope; the DOM is built with an injected `doc` (tests drive a fake).
 */

import { missionName } from '../core/missionProgress.js';

/** Smallest touch target (Apple HIG), CSS px each way. */
export const TARGET_MIN_PX = 44;
/** Above the pause card (9000), the mission headline (9000) and the rating button (9500), below the help page (9999). */
export const REPORT_Z = 9600;
export const TEXT_MAX = 1000;
export const LAYER_ID = 'report-problem-layer';
export const CARD_ID = 'report-problem-card';
export const RING_ID = 'report-problem-ring';
/** The pause card's layer (`FocusPauseCard._ensureEl`): hidden while the report is open. */
export const PAUSE_CARD_ID = 'focus-pause-card';
/** Wall seconds of the play log that travel with a report. */
export const RECENT_S = 120;
export const UNDER_MAX = 5;
export const CLOSE_MS = 1200;
/**
 * How long the card waits for `submit` before it says what it knows: 0 ms. `submit` checks the daily cap and the switch and saves the report at once
 * (ReportOutbox.submit); only the relay's answer takes time, and the outbox keeps sending by itself. A 0 ms timer runs after every answer given at once,
 * so the card confirms instantly (owner 12-01, Sky 50, §124 row 2: "2 seconds is too long. Instant with confirmation, would be better.").
 */
export const SUBMIT_WAIT_MS = 0;

const RING_PX = 44;
const POINTER_EVENTS = ['pointerdown', 'pointerup', 'pointermove', 'touchstart', 'touchmove', 'touchend', 'wheel', 'mousedown', 'mouseup', 'click'];
// Presses only: a release must still reach InputManager (`_handleKeyUp` only clears the held mark), or a key held when the
// report opened (an arrow the ladder's capture router marked) stays "held" after resume and the view keeps turning.
const KEY_EVENTS = ['keydown', 'keypress'];
/** Elements the `under` list never names. */
const OWN_IDS = new Set([LAYER_ID, CARD_ID, RING_ID, PAUSE_CARD_ID]);

const BTN_CSS = `min-width:84px;min-height:${TARGET_MIN_PX}px;padding:0 18px;cursor:pointer;font-family:inherit;font-size:13px;letter-spacing:1px;white-space:nowrap;`
  + 'color:var(--hud-label,#fff);background:rgb(var(--hud-caution-rgb,255 200 80) / 0.25);'
  + 'border:1px solid rgb(var(--hud-caution-rgb,255 200 80) / 0.7);border-radius:6px;touch-action:manipulation;';

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const r4 = (v) => Math.round(v * 10000) / 10000;

export class ReportProblem {
  /**
   * @param {object} d
   * @param {Document|object} d.doc
   * @param {object} [d.win]                         where the key handler listens (default `window`)
   * @param {{snapshot: Function, elapsedMs?: Function}} [d.recorder]  the play recorder (its entries of the last 120 s go in)
   * @param {() => ({w:number,h:number,mime:string,b64:string}|null)} [d.captureShot]  the picture of the 3D view, or null
   * @param {() => number} [d.getMission]
   * @param {() => (number|null)} [d.getFloor]
   * @param {(content: object) => Promise<string>} [d.submit]  Lane S's outbox; default does nothing and answers 'off'
   * @param {(fn: Function, ms: number) => any} [d.setTimer]
   */
  constructor({ doc, win, recorder, captureShot, getMission, getFloor, submit, setTimer } = {}) {
    this._doc = doc;
    this._win = win || (typeof window !== 'undefined' ? window : null);
    this._rec = recorder || null;
    this._captureShot = typeof captureShot === 'function' ? captureShot : () => null;
    this._getMission = typeof getMission === 'function' ? getMission : () => null;
    this._getFloor = typeof getFloor === 'function' ? getFloor : () => null;
    this._submit = typeof submit === 'function' ? submit : async () => 'off';
    this._setTimer = setTimer || ((fn, ms) => setTimeout(fn, ms));
    this._layer = null;
    this._card = null;
    this._ring = null;
    this._banner = null;
    this._skip = null;
    this._textEl = null;
    this._sendEl = null;
    this._cancelEl = null;
    this._statusEl = null;
    this._shot = null;
    this._spot = null;
    this._under = [];
    this._sending = false;
    this._mark = 0;
    this._pauseLayer = null;
    this._keyHandler = (e) => this._onKey(e);
    /** The last bug content built by Send (for checks). */
    this.lastContent = null;
  }

  /** @returns {boolean} the report is up */
  isOpen() { return this._layer !== null; }
  get layer() { return this._layer; }
  get card() { return this._card; }

  /** Start a report: picture first, then the layer. @returns {boolean} opened */
  open() {
    if (this._layer || !this._doc) return false;
    // 1. The picture, before any card is drawn (the canvas holds only the 3D view; a fresh render, read in the same task).
    let shot = null;
    try { shot = this._captureShot() || null; } catch (_e) { shot = null; }
    this._shot = shot;
    this._spot = null;
    this._under = [];
    this._sending = false;
    this._mark++;
    // 2. The clear layer with its banner.
    const layer = this._mk('div', LAYER_ID, `position:fixed;top:0;left:0;width:100%;height:100%;z-index:${REPORT_Z};background:transparent;`
      + 'pointer-events:auto;touch-action:none;user-select:none;cursor:crosshair;');
    this._stopPointers(layer);
    layer.addEventListener('pointerdown', (e) => this._onTap(e));
    const banner = this._mk('div', 'report-problem-banner', 'position:absolute;top:12px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:12px;'
      + 'box-sizing:border-box;max-width:calc(100vw - 32px);padding:6px 8px 6px 16px;font-family:var(--font-mono);font-size:14px;letter-spacing:1px;'
      + 'color:var(--hud-label,#fff);background:rgb(var(--hud-ink-rgb,0 0 0) / 0.85);border:1px solid rgb(var(--hud-caution-rgb,255 200 80) / 0.7);border-radius:6px;');
    const text = this._mk('div', 'report-problem-banner-text', '');
    text.textContent = 'Tap where the problem is';
    const skip = this._mkButton('report-problem-skip', 'Skip', BTN_CSS, () => this._skipSpot());
    banner.appendChild(text);
    banner.appendChild(skip);
    this._stopPointers(banner);
    layer.appendChild(banner);
    (this._doc.body || this._doc.documentElement).appendChild(layer);
    this._layer = layer;
    this._banner = banner;
    this._bannerText = text;
    this._skip = skip;
    // The pause card's dark layer steps aside (visibility only: its own show/hide stays untouched).
    this._pauseLayer = null;
    try {
      const pl = typeof this._doc.getElementById === 'function' ? this._doc.getElementById(PAUSE_CARD_ID) : null;
      if (pl && pl.style) { pl.style.visibility = 'hidden'; this._pauseLayer = pl; }
    } catch (_e) { this._pauseLayer = null; }
    if (this._win && this._win.addEventListener) {
      for (const ev of KEY_EVENTS) this._win.addEventListener(ev, this._keyHandler, true);
    }
    return true;
  }

  /** Close everything and give the pause card its dark layer back. Sends nothing. */
  close() {
    if (this._win && this._win.removeEventListener) {
      for (const ev of KEY_EVENTS) this._win.removeEventListener(ev, this._keyHandler, true);
    }
    this._mark++;   // a pending "close after Sent" timer no longer applies
    try { if (this._textEl && this._textEl.blur) this._textEl.blur(); } catch (_e) { /* no focus in a fake */ }
    for (const el of [this._card, this._layer]) if (el && el.parentNode && el.parentNode.removeChild) el.parentNode.removeChild(el);
    if (this._pauseLayer && this._pauseLayer.style) this._pauseLayer.style.visibility = '';
    this._layer = null; this._card = null; this._ring = null; this._banner = null; this._bannerText = null; this._skip = null;
    this._textEl = null; this._sendEl = null; this._cancelEl = null; this._statusEl = null; this._pauseLayer = null;
    this._sending = false;
  }

  _mk(tag, id, css) {
    const el = this._doc.createElement(tag);
    if (id) el.id = id;
    if (css) el.style.cssText = css;
    return el;
  }

  _mkButton(id, label, css, handler) {
    const b = this._mk('button', id, css);
    b.setAttribute('type', 'button');
    b.setAttribute('tabindex', '-1');
    b.textContent = label;
    // A click must not move keyboard focus onto the button (a later Space/Enter would press it again).
    b.addEventListener('mousedown', (e) => { if (e && e.preventDefault) e.preventDefault(); });
    b.addEventListener('click', (e) => { if (e && e.stopPropagation) e.stopPropagation(); handler(); });
    return b;
  }

  _stopPointers(el) {
    for (const ev of POINTER_EVENTS) {
      if (ev === 'click') continue;   // the buttons' own click handlers must run
      el.addEventListener(ev, (e) => { if (e && e.stopPropagation) e.stopPropagation(); });
    }
  }

  /** A tap on the clear layer: the spot (and a second tap moves it). */
  _onTap(e) {
    if (!this._layer || this._sending || !e) return;
    const w = this._win;
    const vw = (w && w.innerWidth) || 0;
    const vh = (w && w.innerHeight) || 0;
    const x = Number(e.clientX);
    const y = Number(e.clientY);
    if (!(vw > 0) || !(vh > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return;
    this._spot = { x: r4(clamp01(x / vw)), y: r4(clamp01(y / vh)) };
    this._under = this._idsAt(x, y);
    if (!this._ring) {
      this._ring = this._mk('div', RING_ID, `position:absolute;width:${RING_PX}px;height:${RING_PX}px;box-sizing:border-box;border-radius:50%;`
        + 'border:3px solid var(--hud-caution,#ffcc66);box-shadow:0 0 12px rgb(var(--hud-caution-rgb,255 200 80) / 0.7);pointer-events:none;');
      this._layer.appendChild(this._ring);
    }
    this._ring.style.left = `${Math.round(x - RING_PX / 2)}px`;
    this._ring.style.top = `${Math.round(y - RING_PX / 2)}px`;
    if (this._bannerText) this._bannerText.textContent = 'Tap again to move the spot';
    if (this._skip && this._skip.style) this._skip.style.display = 'none';
    this._showCard();
  }

  /** The ids of the elements at a point, top first, without this module's layers and the pause card; at most UNDER_MAX. */
  _idsAt(x, y) {
    const out = [];
    try {
      const d = this._doc;
      const els = typeof d.elementsFromPoint === 'function' ? d.elementsFromPoint(x, y) : [];
      for (const el of els || []) {
        const id = el && typeof el.id === 'string' ? el.id : '';
        if (!id || OWN_IDS.has(id) || out.includes(id)) continue;
        out.push(id);
        if (out.length >= UNDER_MAX) break;
      }
    } catch (_e) { /* a doc without the call: no ids */ }
    return out;
  }

  /** Skip: no spot; straight to the card. */
  _skipSpot() {
    if (!this._layer || this._sending) return;
    this._spot = null;
    this._under = [];
    if (this._banner && this._banner.style) this._banner.style.display = 'none';
    this._showCard();
  }

  /** Build the card once; place it on the half of the screen away from the ring each time. */
  _showCard() {
    const card = this._card || this._buildCard();
    const vh = (this._win && this._win.innerHeight) || 0;
    const ringInTop = this._spot ? this._spot.y * vh < vh / 2 : false;
    // Away from the ring: a ring in the top half puts the card low; otherwise the card sits high, under the banner.
    card.style.top = ringInTop ? 'auto' : '72px';
    card.style.bottom = ringInTop ? '24px' : 'auto';
  }

  _buildCard() {
    const card = this._mk('div', CARD_ID, `position:fixed;left:50%;transform:translateX(-50%);z-index:${REPORT_Z + 1};box-sizing:border-box;`
      + 'width:320px;max-width:calc(100vw - 32px);padding:14px 16px;pointer-events:auto;font-family:var(--font-mono);color:var(--hud-label,#fff);'
      + 'background:rgb(var(--hud-ink-rgb,0 0 0) / 0.92);border:1px solid rgb(var(--hud-caution-rgb,255 200 80) / 0.7);border-radius:8px;'
      + 'box-shadow:0 4px 18px rgb(var(--hud-ink-rgb,0 0 0) / 0.6);');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Report a problem');
    this._stopPointers(card);
    const title = this._mk('div', 'report-problem-title', 'font-size:13px;letter-spacing:1px;margin-bottom:8px;color:var(--hud-caution,#ffcc66);');
    title.textContent = 'Report a problem';
    card.appendChild(title);
    const ta = this._mk('textarea', 'report-problem-text', 'display:block;box-sizing:border-box;width:100%;min-height:72px;margin-bottom:8px;padding:6px 8px;resize:none;'
      + 'font-family:inherit;font-size:13px;color:var(--hud-label,#fff);background:rgb(var(--hud-ink-rgb,0 0 0) / 0.6);'
      + 'border:1px solid rgb(var(--hud-caution-rgb,255 200 80) / 0.4);border-radius:4px;');
    ta.setAttribute('rows', '3');
    ta.setAttribute('maxlength', String(TEXT_MAX));
    ta.setAttribute('placeholder', 'What went wrong? (optional)');
    card.appendChild(ta);
    const foot = this._mk('div', null, 'display:flex;align-items:center;gap:10px;');
    const send = this._mkButton('report-problem-send', 'Send', BTN_CSS, () => { this.send(); });
    const cancel = this._mkButton('report-problem-cancel', 'Cancel', BTN_CSS.replace('0.25', '0.08'), () => this.close());
    const status = this._mk('div', 'report-problem-status', 'font-size:12px;flex:1 1 auto;');
    status.setAttribute('aria-live', 'polite');
    foot.appendChild(send);
    foot.appendChild(cancel);
    foot.appendChild(status);
    card.appendChild(foot);
    (this._doc.body || this._doc.documentElement).appendChild(card);
    this._card = card;
    this._textEl = ta;
    this._sendEl = send;
    this._cancelEl = cancel;
    this._statusEl = status;
    return card;
  }

  _text() { return this._textEl ? String(this._textEl.value || '').trim().slice(0, TEXT_MAX) : ''; }

  _say(t) { if (this._statusEl) this._statusEl.textContent = t; }

  /** Every key press stays out of the game while the report is up (releases pass, see KEY_EVENTS); Esc cancels. Typing in the
   *  box still works (no preventDefault). The ladder's capture router, registered earlier, still sees presses first (Tab on
   *  floor 4 moves the cluster focus under the report): accepted, it changes nothing in play. */
  _onKey(e) {
    if (!this._layer || !e) return;
    if (e.stopImmediatePropagation) e.stopImmediatePropagation(); else if (e.stopPropagation) e.stopPropagation();
    if (e.type === 'keydown' && e.key === 'Escape') {
      if (e.preventDefault) e.preventDefault();
      if (!this._sending) this.close();
    }
  }

  /** The last 120 s of wall time of the play log: { meta, entries } (empty when there is no recorder). */
  _recent() {
    try {
      const snap = this._rec && typeof this._rec.snapshot === 'function' ? this._rec.snapshot() : null;
      if (!snap || !Array.isArray(snap.entries)) return { meta: snap && snap.meta ? snap.meta : null, entries: [] };
      let now = typeof this._rec.elapsedMs === 'function' ? Number(this._rec.elapsedMs()) : NaN;
      if (!Number.isFinite(now)) now = snap.entries.reduce((m, en) => Math.max(m, Number(en && en.w) || 0), 0);
      const from = now - RECENT_S * 1000;
      return { meta: snap.meta || null, entries: snap.entries.filter((en) => en && Number(en.w) >= from) };
    } catch (_e) { return { meta: null, entries: [] }; }
  }

  /** The bug content (see telemetry-6 Interfaces); lane S stamps the envelope. */
  buildContent() {
    let mission = null;
    try { const m = Number(this._getMission()); mission = Number.isFinite(m) && m > 0 ? m : null; } catch (_e) { mission = null; }
    let floor = null;
    try { const f = this._getFloor(); floor = Number.isFinite(Number(f)) && f !== null ? Number(f) : null; } catch (_e) { floor = null; }
    return {
      type: 'bug',
      note: this._text(),
      spot: this._spot ? { x: this._spot.x, y: this._spot.y } : null,
      under: this._under.slice(0, UNDER_MAX),
      mission,
      missionName: mission !== null ? missionName(mission) : null,
      floor,
      shot: this._shot || null,
      recent: this._recent(),
    };
  }

  /**
   * Send: build the content, hand it to `submit`, confirm at once on the Send button and the status line, close 1.2 s later. Never throws.
   * A report still on its way (saved, the relay not yet answered) reads "Sent, thanks" while the browser is online, "Saved, ..." when it is offline.
   * @returns {Promise<string>} 'sent' | 'local' | 'queued' | 'failed' | 'off'
   */
  async send() {
    if (!this._layer || this._sending) return 'failed';
    this._sending = true;
    if (this._sendEl) { this._sendEl.setAttribute('disabled', ''); this._sendEl.disabled = true; }
    if (this._cancelEl) { this._cancelEl.setAttribute('disabled', ''); this._cancelEl.disabled = true; }
    const mark = this._mark;
    let result = 'failed';
    try {
      const content = this.buildContent();
      this.lastContent = content;
      // `submit` saves the report before it starts sending, so the relay must not hold the card: after SUBMIT_WAIT_MS (0) the card
      // confirms and the outbox goes on sending by itself.
      let waitTimer = null;
      try {
        result = String(await Promise.race([
          Promise.resolve(this._submit(content)),
          new Promise((resolve) => { waitTimer = this._setTimer(() => resolve('queued'), SUBMIT_WAIT_MS); }),
        ]));
      } finally {
        if (waitTimer && typeof clearTimeout === 'function') clearTimeout(waitTimer);
      }
    } catch (_e) { result = 'failed'; }
    if (this._mark !== mark) return result;   // closed while the send was in flight
    const nav = this._win && this._win.navigator;
    const offline = !!nav && nav.onLine === false;
    const sent = result === 'sent' || result === 'local' || (result === 'queued' && !offline);
    this._say(sent ? 'Sent, thanks' : result === 'queued' ? "Saved, it will send when you're online" : "Couldn't send");
    if (this._sendEl && (sent || result === 'queued')) this._sendEl.textContent = sent ? '\u2713 Sent' : '\u2713 Saved';   // the confirmation where the tap was
    const m2 = ++this._mark;
    this._setTimer(() => { if (this._mark === m2) this.close(); }, CLOSE_MS);
    return result;
  }
}

/**
 * Build the report flow (main.js calls this once; built on every host, like the pause card).
 * @param {object} d the ReportProblem options
 * @returns {ReportProblem}
 */
export function wireReportProblem(d = {}) {
  return new ReportProblem(d);
}

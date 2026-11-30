/**
 * @module core/ReportOutbox — sends bug reports and play notes quietly, and keeps what could not go (Telemetry 6, DECISIONS §120).
 *
 * `submit(content)` stamps the envelope (id, time, version, host, an anonymous device id, device kind), saves the plain item to
 * localStorage in one synchronous write, then tries to send it sealed (js/core/reportSeal.js) to the main sites (one Nostr event to
 * three public servers) and the backup (ntfy.sh, in pieces). Delivered items leave the outbox; the rest wait and are retried
 * 10 s after start, when the browser comes back online, and on every `submit`. Nothing here throws into the game: every path is
 * wrapped and every question has an answer ('sent', 'queued', 'local', 'off', 'failed').
 *
 * Everything is injected, so this module imports in Node and the tests run with a fake WebSocket and a fake fetch.
 */
import { seal, b64u } from './reportSeal.js';
import { makeEvent } from './nostrEvent.js';
import { REPORT_PUB, NTFY_URL, NOSTR_TAG, NOSTR_KIND, RELAYS, NTFY_CHUNK, EVENT_MAX, SEND_TIMEOUT_MS } from './reportConfig.js';
import { StorageKeys } from './StorageKeys.js';
import { Constants } from './Constants.js';
import { isDevHost as defaultIsDevHost } from './DevHost.js';

/** Items older than this are dropped from the outbox (plan D-S3). */
export const MAX_AGE_MS = 7 * 24 * 3600 * 1000;
/** Most items kept in the outbox. */
export const OUTBOX_MAX_ITEMS = 30;
/**
 * Most characters (of the saved JSON) kept in the outbox. Kept low because a full-ish localStorage could crowd out the game save
 * (Safari allows about 5 MB per site; not measured); coordinator's call 11-30 (plan F5).
 */
export const OUTBOX_MAX_CHARS = 300000;
/** A bug report whose saved copy alone is over this many characters is kept without its picture (the first send still has it). */
export const OUTBOX_ONE_MAX_CHARS = 150000;
/** Most play notes / bug reports one device sends a day; over that they are dropped and counted. */
export const DAILY_MAX = Object.freeze({ notes: 40, bug: 20 });
/** Wait before the first retry after the page starts. */
export const START_RETRY_MS = 10000;

/**
 * @typedef {'sent'|'queued'|'local'|'off'|'failed'} SubmitResult
 * @typedef {{ item: object, sealed?: string }} OutboxEntry
 */

/** @param {number} n random bytes @returns {Uint8Array} */
function randomBytes(n) {
  const u = new Uint8Array(n);
  try {
    if (globalThis.crypto && globalThis.crypto.getRandomValues) { globalThis.crypto.getRandomValues(u); return u; }
  } catch (_) { /* fall through */ }
  for (let i = 0; i < n; i++) u[i] = Math.floor(Math.random() * 256);
  return u;
}

/** @param {number} n random bytes @returns {string} base64url, 4 characters per 3 bytes */
const randomId = (n) => b64u(randomBytes(n));

/**
 * The device block of the envelope: kind, browser, input, viewport (never the full browser string).
 * @param {any} win @param {string} input 'touch' | 'mouse'
 * @returns {{kind: string, browser: string, browserMajor: (number|null), input: string, viewport: string, dpr: number, lang: string}}
 */
export function deviceInfo(win, input) {
  const nav = (win && win.navigator) || {};
  const ua = String(nav.userAgent || '');
  const touchy = Number(nav.maxTouchPoints) > 1;
  let kind = 'other';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && touchy)) kind = 'ipad';
  else if (/Macintosh/.test(ua)) kind = 'mac';
  let browser = 'other';
  let m = null;
  if ((m = /(?:Firefox|FxiOS)\/(\d+)/.exec(ua))) browser = 'firefox';
  else if ((m = /(?:Edg|EdgiOS|OPR|CriOS|Chrome)\/(\d+)/.exec(ua))) browser = 'chrome';
  else if ((m = /Version\/(\d+)[^ ]* (?:Mobile\/\S+ )?Safari/.exec(ua))) browser = 'safari';
  const dpr = Number(win && win.devicePixelRatio);
  return {
    kind,
    browser,
    browserMajor: m ? Number(m[1]) : null,
    input: input === 'touch' ? 'touch' : 'mouse',
    viewport: `${Math.round(Number(win && win.innerWidth) || 0)}x${Math.round(Number(win && win.innerHeight) || 0)}`,
    dpr: Number.isFinite(dpr) ? Math.round(dpr * 100) / 100 : 1,
    lang: String(nav.language || '').slice(0, 16),
  };
}

/** @param {number} t epoch ms @returns {string} the UTC date, YYYY-MM-DD */
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);

/**
 * @param {object} [o]
 * @param {any} [o.win] the page window (default: the global one, if any)
 * @param {any} [o.storage] localStorage-like (getItem/setItem)
 * @param {Function} [o.fetchFn] fetch
 * @param {Function} [o.WebSocketCtor] WebSocket
 * @param {Function} [o.isDevHost] `() => boolean` (the page's dev-host check)
 * @param {() => string} [o.getInput] 'touch' | 'mouse'
 * @param {() => number} [o.now] epoch ms
 * @param {(boolean|(() => boolean))} [o.demo] demo mode: the player id is then the session id
 * @param {string} [o.pub] the collector's public key (default `REPORT_PUB`; tests pass their own)
 * @param {number} [o.timeoutMs] per-site wait, default `SEND_TIMEOUT_MS`
 * @param {number} [o.startRetryMs] first-retry delay, default `START_RETRY_MS`
 * @returns {{submit: (content: object) => Promise<SubmitResult>, retry: () => Promise<void>, pending: () => number, stats: () => object, stop: () => void}}
 */
export function createReportOutbox(o = {}) {
  const win = o.win !== undefined ? o.win : (typeof window !== 'undefined' ? window : undefined);
  const faked = !!(o.fetchFn || o.WebSocketCtor);
  const storage = o.storage !== undefined ? o.storage : (() => { try { return win && win.localStorage; } catch (_) { return null; } })();
  const fetchFn = o.fetchFn || (win && typeof win.fetch === 'function' ? (...a) => win.fetch(...a) : null);
  const WS = o.WebSocketCtor || (win && win.WebSocket) || null;
  const devHost = () => { try { return !!(o.isDevHost || defaultIsDevHost)(win && win.location); } catch (_) { return false; } };
  const now = o.now || (() => Date.now());
  const timeoutMs = o.timeoutMs || SEND_TIMEOUT_MS;
  const session = randomId(9);
  const isDemo = () => { try { return !!(typeof o.demo === 'function' ? o.demo() : o.demo); } catch (_) { return false; } };

  /** @type {{items: OutboxEntry[], counts: {day: string, notes: number, bug: number, dropped: number}}|null} last good copy, for a full or missing localStorage */
  let mem = null;
  /** @type {Map<string, {sealed: string, ev: any}>} sealed text and event per item, so a retry sends the same event */
  const sealedCache = new Map();
  /** @type {Map<string, object>} the full item (with its picture) of a big bug report whose saved copy had to drop the picture */
  const fullItems = new Map();
  /** @type {Map<string, SubmitResult>} the last outcome per item id */
  const results = new Map();
  /** @type {Map<string, {resolve: Function, saved: boolean}>} one waiter per item id: the `submit` that made it */
  const waiters = new Map();
  /** @type {string[]} ids submitted and not yet tried: the pass takes them before the backlog */
  const priority = [];
  let running = null;
  let again = false;
  let stopped = false;
  let startTimer = null;

  const emptyState = () => ({ items: [], counts: { day: dayOf(now()), notes: 0, bug: 0, dropped: 0 } });

  /** @returns {{items: OutboxEntry[], counts: any}} the saved state (storage first, else the last copy) */
  function read() {
    try {
      const raw = storage && storage.getItem(StorageKeys.REPORT_OUTBOX);
      if (raw) {
        const s = JSON.parse(raw);
        if (s && Array.isArray(s.items) && s.counts && typeof s.counts === 'object') {
          mem = s;
          return s;
        }
      }
    } catch (_) { /* unreadable: fall back */ }
    return mem || emptyState();
  }

  /** @param {{items: OutboxEntry[], counts: any}} s @returns {boolean} true when the write reached storage */
  function write(s) {
    mem = s;
    try {
      if (!storage) return false;
      storage.setItem(StorageKeys.REPORT_OUTBOX, JSON.stringify(s));
      return true;
    } catch (_) {
      return false;
    }
  }

  /** Drop what is too old, too many or too big (oldest first); never the only item left. @param {{items: OutboxEntry[]}} s */
  function prune(s) {
    const t = now();
    s.items = s.items.filter((e) => {
      const at = Date.parse(e && e.item && e.item.at);
      return Number.isFinite(at) && t - at <= MAX_AGE_MS;
    });
    const size = () => s.items.reduce((n, e) => n + JSON.stringify(e).length, 0);
    while (s.items.length > 1 && (s.items.length > OUTBOX_MAX_ITEMS || size() > OUTBOX_MAX_CHARS)) s.items.shift();
  }

  function playerId() {
    if (!storage) return session;   // nowhere to keep an id: one id per page load, not one per report
    try {
      let p = storage && storage.getItem(StorageKeys.REPORT_PLAYER);
      if (!p) { p = randomId(9); storage.setItem(StorageKeys.REPORT_PLAYER, p); }
      return p;
    } catch (_) {
      return session;
    }
  }

  /** @returns {boolean} true when scripted runs must not send (the `?sendtest=1` switch on a dev host lifts it) */
  function suppressed() {
    try {
      if (!win && !faked) return true;
      if (win && win.navigator && win.navigator.webdriver) {
        const test = /[?&]sendtest=1(?:&|$)/.test(String((win.location && win.location.search) || ''));
        return !(devHost() && test);
      }
    } catch (_) { return true; }
    return false;
  }

  /** @returns {boolean} true when this page can seal (a secure page with crypto.subtle) */
  function canSeal() {
    try {
      const subtle = (globalThis.crypto && globalThis.crypto.subtle) || (win && win.crypto && win.crypto.subtle);
      return !!subtle && (!win || !!win.isSecureContext);
    } catch (_) {
      return false;
    }
  }

  /** @param {string} url @param {object} ev @returns {Promise<boolean>} true when the server answered OK for this event */
  function sendRelay(url, ev) {
    return new Promise((resolve) => {
      let ws = null;
      let done = false;
      let timer = null;
      const fin = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { ws && ws.close(); } catch (_) { /* gone */ }
        resolve(ok);
      };
      timer = setTimeout(() => fin(false), timeoutMs);
      try {
        ws = new WS(url);
        ws.onopen = () => { try { ws.send(JSON.stringify(['EVENT', ev])); } catch (_) { fin(false); } };
        ws.onmessage = (m) => {
          let d;
          try { d = JSON.parse(m.data); } catch (_) { return; }
          if (Array.isArray(d) && d[0] === 'OK' && d[1] === ev.id) fin(d[2] === true);
        };
        ws.onerror = () => fin(false);
        ws.onclose = () => fin(false);
      } catch (_) {
        fin(false);
      }
    });
  }

  /** @param {string} id @param {string} sealed @returns {Promise<boolean>} true when every piece got a 2xx */
  async function sendNtfy(id, sealed) {
    const n = Math.ceil(sealed.length / NTFY_CHUNK);
    const one = async (i) => {
      const body = `${id}.${i + 1}.${n}.${sealed.slice(i * NTFY_CHUNK, (i + 1) * NTFY_CHUNK)}`;
      let ctl = null;
      let timer = null;
      try {
        const init = { method: 'POST', body };
        if (typeof AbortController !== 'undefined') { ctl = new AbortController(); init.signal = ctl.signal; timer = setTimeout(() => ctl.abort(), timeoutMs); }
        const r = await fetchFn(NTFY_URL, init);
        return !!r && r.status >= 200 && r.status < 300;
      } catch (_) {
        return false;
      } finally {
        clearTimeout(timer);
      }
    };
    const all = await Promise.all(Array.from({ length: n }, (_, i) => one(i)));
    return all.every(Boolean);
  }

  /**
   * Send one item to the sites; resolves as soon as it is delivered (a relay said OK, or every ntfy piece got a 2xx), or when
   * every site has failed. The slower sites finish on their own timers.
   * @param {object} item @returns {Promise<boolean>}
   */
  async function sendSealed(item) {
    let c = sealedCache.get(item.id);
    if (!c) {
      const { sealed } = await seal(item, o.pub || REPORT_PUB);
      const ev = sealed.length <= EVENT_MAX
        ? await makeEvent({ kind: NOSTR_KIND, tags: [['d', item.id], ['t', NOSTR_TAG]], content: sealed })
        : null;
      c = { sealed, ev };
      sealedCache.set(item.id, c);
    }
    return new Promise((resolve) => {
      let okRelays = 0;
      let ntfyOk = false;
      let left = 0;
      let settled = false;
      const check = () => {
        if (settled) return;
        if (okRelays >= 1 || ntfyOk) { settled = true; resolve(true); } else if (left === 0) { settled = true; resolve(false); }
      };
      const track = (p, onOk) => {
        left++;
        p.then((ok) => { if (ok) onOk(); }, () => {}).then(() => { left--; check(); });
      };
      if (c.ev && WS) for (const url of RELAYS) track(sendRelay(url, c.ev), () => { okRelays++; });
      if (fetchFn) track(sendNtfy(item.id, c.sealed), () => { ntfyOk = true; });
      if (left === 0) check();
    });
  }

  /** @param {object} item @returns {Promise<boolean>} true when the page's own server took the plain item (insecure dev page) */
  async function postLocal(item) {
    const r = await fetchFn('/__report', { method: 'POST', headers: { 'X-SC-Report': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(item) });
    return !!r && r.status === 201;
  }

  /** @param {OutboxEntry} e @returns {Promise<SubmitResult>} the outcome of one attempt; never throws */
  async function attempt(e) {
    try {
      const item = fullItems.get(e.item.id) || e.item;
      if (suppressed()) return 'off';
      if (win && win.navigator && win.navigator.onLine === false) return 'queued';
      if (!canSeal()) {
        if (!devHost() || !fetchFn) return 'queued';
        return (await postLocal(item)) ? 'local' : 'queued';
      }
      return (await sendSealed(item)) ? 'sent' : 'queued';
    } catch (_) {
      return 'queued';
    }
  }

  /**
   * Settle the one waiter of an item (the `submit` that made it) with its outcome.
   * @param {string} id @param {SubmitResult} [r] default: what the saved state says
   */
  function settle(id, r) {
    const w = waiters.get(id);
    if (!w) return;
    waiters.delete(id);
    try { w.resolve(r || results.get(id) || (w.saved ? 'queued' : 'failed')); } catch (_) { /* nothing to tell */ }
  }

  /**
   * One pass over the outbox: items just submitted first (in order), then the backlog newest first; every item once.
   * Delivered items leave the outbox. A `submit` waiting on an item is answered as soon as THAT item has been tried, not when the
   * whole backlog has (a backlog of 30 items against blocked sites would take minutes at 10 s each).
   */
  async function pass() {
    const s0 = read();
    prune(s0);
    write(s0);
    const tried = new Set();
    for (;;) {
      if (stopped) return;
      const s = read();
      let e = null;
      while (!e && priority.length) {
        const id = priority.shift();
        e = s.items.find((x) => x && x.item && x.item.id === id && !tried.has(id)) || null;
        if (!e) settle(id);   // pruned away or already tried: nothing more will happen to it
      }
      if (!e) e = s.items.slice().reverse().find((x) => x && x.item && !tried.has(x.item.id)) || null;
      if (!e) return;
      tried.add(e.item.id);
      const r = await attempt(e);
      results.set(e.item.id, r);
      if (r === 'sent' || r === 'local') {
        const s2 = read();
        s2.items = s2.items.filter((x) => x.item.id !== e.item.id);
        write(s2);
        sealedCache.delete(e.item.id);
        fullItems.delete(e.item.id);
      }
      settle(e.item.id, r);
    }
  }

  /**
   * Start a pass if none is running. A plain call (retry, online, start timer) asks for a full pass that begins after it; a call
   * with a `prio` id (a fresh `submit`) only queues that item to be tried next by the pass that is running or starts now.
   * @param {string} [prio] @returns {Promise<void>} resolves when the run has finished; one send at a time
   */
  function flush(prio) {
    if (prio) priority.push(prio); else again = true;
    if (!running) {
      running = (async () => {
        try {
          while ((again || priority.length) && !stopped) { again = false; await pass(); }
        } catch (_) { /* never into the game */ } finally {
          running = null;
          for (const id of [...waiters.keys()]) settle(id);   // nobody waits for ever
        }
      })();
    }
    return running;
  }

  /** @param {object} content @returns {Promise<SubmitResult>} */
  function submit(content) {
    try {
      if (!content || typeof content !== 'object' || (content.type !== 'bug' && content.type !== 'notes')) return Promise.resolve('off');
      if (suppressed()) return Promise.resolve('off');
      const t = now();
      const s = read();
      if (s.counts.day !== dayOf(t)) s.counts = { day: dayOf(t), notes: 0, bug: 0, dropped: s.counts.dropped || 0 };
      const key = content.type === 'bug' ? 'bug' : 'notes';
      if (s.counts[key] >= DAILY_MAX[key]) {
        s.counts.dropped = (s.counts.dropped || 0) + 1;
        write(s);
        return Promise.resolve('off');
      }
      s.counts[key]++;
      const demo = isDemo();
      let input = 'mouse';
      try { if (o.getInput) input = o.getInput(); } catch (_) { /* default */ }
      const item = {
        ...content,
        v: 1,
        id: (content.type === 'bug' ? 'b-' : 'n-') + randomId(9),
        at: new Date(t).toISOString(),
        version: Constants.VERSION_LABEL,
        host: devHost() ? 'dev' : 'public',
        player: demo ? session : playerId(),
        session,
        device: deviceInfo(win, input),
        demo,
      };
      let entry = { item };
      if (item.shot && JSON.stringify(entry).length > OUTBOX_ONE_MAX_CHARS) {
        fullItems.set(item.id, item);   // this page load still sends it with the picture; the saved copy does not carry it
        entry = { item: { ...item, shot: null } };
      }
      s.items.push(entry);
      prune(s);
      const saved = write(s);
      return new Promise((resolve) => {
        waiters.set(item.id, { resolve, saved });
        flush(item.id).catch(() => settle(item.id));
      });
    } catch (_) {
      return Promise.resolve('failed');
    }
  }

  const onOnline = () => { flush(); };
  try { if (win && win.addEventListener) win.addEventListener('online', onOnline); } catch (_) { /* no events */ }
  try {
    if (win || faked) {
      startTimer = setTimeout(() => { if (read().items.length) flush(); }, o.startRetryMs !== undefined ? o.startRetryMs : START_RETRY_MS);
      if (startTimer && typeof startTimer.unref === 'function') startTimer.unref();
    }
  } catch (_) { /* no timers */ }

  return {
    submit,
    retry: () => flush().catch(() => {}),
    pending: () => { try { return read().items.length; } catch (_) { return 0; } },
    stats: () => ({ ...read().counts }),
    stop: () => {
      stopped = true;
      clearTimeout(startTimer);
      try { if (win && win.removeEventListener) win.removeEventListener('online', onOnline); } catch (_) { /* gone */ }
    },
  };
}

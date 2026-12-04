/**
 * StarlinkCascadeBoss.js - CH9 Starlink break-up boss, step 1 (plan route-1130-starlink lane A; DECISIONS §121 rows 1-2 and 5).
 *
 * The story, in SHIP DAYS (C1; time inside a group adds none):
 *   1. WARN   - at the boundary into mission `STARLINK_BOSS.MISSION` (40th credited catch: `MISSION_START { missionNumber: 9 }`) the shared
 *               `_bossLifecycle.MissionOnset` fires on the first free gameplay frame; Houston says a dead Starlink satellite at 550 km in
 *               her orbit plane will break up in about `lead` ship days (at least `LEAD_DAYS`, longer when her own climb to 550 km
 *               from that field needs more, C2). The seed of the cloud is rolled here and saved (`?seed=N`: the `seed` dep).
 *   2. WAIT   - the break-up point is a row of the "Where next?" list (a trip to 550 km) and, once she is there, a wait row.
 *   3. BREAK-UP - on the first look at ship day >= breakup day: 35 pieces (js/systems/StarlinkCloud.js) spread along the orbit.
 *   4. SWEEP  - up to 3 rows of the list are legs to the soonest pieces (days and gas the trip bills); a leg ends with the piece she went
 *               for 60 m ahead of her and the pieces within 2 km and 0.5 m/s of it laid round her (`debrisField.layPieceRelative`).
 *               Counting is the existing `ThreatSet` (a piece id from DEBRIS_REMOVED / CATCH_PROCESSED / ARM_CAPTURED /
 *               LASSO_CAPTURED), mapped id -> cloud index. When every laid piece is caught or gone or farther than 2 km and
 *               opening (checked once a game second), the list opens by itself (`openWhereNext`).
 *   5. JUDGED - on the first look at ship day >= breakup day + the ring day T: caught >= WIN_COUNT "contained" (750 cr, 300 kg of
 *               elevator mass, codex `starlink_contained`); >= PART_COUNT "partial" (250 cr, no codex); else "cascade" (codex
 *               `starlink_cascade`). The boss does NOT force a KesslerSystem game-over (failure is never a hard punishment, §9).
 *
 * The other side (lane B: GameFlowManager / TransferTrip / DebrisField) is reached only through the contract of the plan:
 * `rowsSource()` -> `{rows, pick, arrived, departed, satellitesOpen}`, and the `debrisField` (`layPieceRelative`, `pieceRangeM`,
 * `removeDebris`) and `openWhereNext` deps. `isActive()` is true from the warning to the judgement, so main.js's `otherBossBusy` keeps
 * the ISS boss away the whole time (C12). Node-safe (no THREE / DOM).
 *
 * @module systems/StarlinkCascadeBoss
 */

import { Events } from '../core/Events.js';
import { Constants } from '../core/Constants.js';
import { GameStates } from '../core/GameState.js';
import { TimeAuthority } from './TimeAuthority.js';
import { ThreatSet, awardElevatorMass, MissionOnset, extractDebrisId } from './_bossLifecycle.js';
import { makeCloud, legsFrom, herState, serializeCloud, restoreCloud } from './StarlinkCloud.js';
import { flyToHeightLabel } from '../ui/WhereNextList.js';   // the iPad pick chip's words ("FLY TO 550 KM"): one source with the list's own rows

const DOT = '\u00b7';
const ROW_PREFIX = 'x:';
const ID_POINT = 'x:point';
const ID_WAIT = 'x:wait';
const ID_STAY = 'x:stay';
const ID_PIECE = 'x:p';
const MAX_CLOUD_ROWS = 3;
const SAVE_VERSION = 2;

const daysWord = (d) => {
  const v = d < 10 ? d.toFixed(1).replace(/\.0$/, '') : String(Math.round(d));
  return `${v} ${v === '1' ? 'day' : 'days'}`;
};
const gasWord = (kg) => (kg < 1 ? `${Math.max(1, Math.round(kg * 1000))} g` : `${kg.toFixed(1)} kg`);
const kmWord = (m) => {
  const km = Math.abs(m) / 1000;
  return km < 10 ? km.toFixed(1) : String(Math.round(km));
};

/** A deterministic 0..1 from a seed and a piece index (the spin of a piece must not change between two lays). */
function unit(seed, idx) {
  let s = (Math.imul(seed >>> 0, 2654435761) ^ Math.imul(idx + 1, 40503)) >>> 0;
  s = Math.imul(s ^ (s >>> 15), s | 1);
  s ^= s + Math.imul(s ^ (s >>> 7), s | 61);
  return ((s ^ (s >>> 14)) >>> 0) / 4294967296;
}

export class StarlinkCascadeBoss {
  /**
   * @param {object} deps eventBus, scoringSystem, shopScreen, persistenceManager
   * @param {object} [deps.debrisField] lane B's `layPieceRelative(spec) -> id|null`, `pieceRangeM(id) -> metres|null`, `removeDebris(id)`
   * @param {Function} [deps.openWhereNext] `() => boolean`; main.js passes `() => gameFlowManager.openWhereNextNow()`
   * @param {Function} [deps.depotStopPending] () => boolean: GameFlowManager.isDepotStopPending(), wired by main.js; the
   *   armed onset holds while it returns true. Default: never.
   * @param {number|Function} [deps.seed] the cloud's seed (a number or a function returning one; `?seed=N`). Default: random, rolled at the warning.
   * @param {Function} [deps.getShipDays] () => ship days now (`gameState.shipDays`). With it the break-up, the 3-day line and the
   *   judgement happen the frame the days pass; without it only when the list is built, a pick is made or a trip ends (the contract's `ctx.shipDays`).
   * @param {Function} [deps.climbDays] () => days of her trip to 550 km from where she is now, or null; read once, at the warning (C2).
   */
  constructor({ eventBus, scoringSystem = null, debrisField = null, shopScreen = null, persistenceManager = null, depotStopPending = null,
    openWhereNext = null, seed = null, getShipDays = null, climbDays = null } = {}) {
    this._eventBus = eventBus;
    this._scoring = scoringSystem;
    this._debrisField = debrisField;
    this._shop = shopScreen;
    this._pm = persistenceManager;
    this._depotStopPending = typeof depotStopPending === 'function' ? depotStopPending : () => false;
    this._openWhereNext = typeof openWhereNext === 'function' ? openWhereNext : () => false;
    this._seedDep = seed;
    this._getShipDays = typeof getShipDays === 'function' ? getShipDays : null;
    this._climbDaysDep = typeof climbDays === 'function' ? climbDays : null;

    this._completed = false;
    /** @type {MissionOnset} armed at the boundary, fired on the first free gameplay frame. */
    this._onset = new MissionOnset();
    this._resetRun();

    this._runUnsubs = [];
    this._unsubs = [];
    this._disposed = false;
  }

  /** The run's state back to "nothing has happened" (not `_completed`). @private */
  _resetRun() {
    /** @type {'idle'|'warned'|'sweep'|'done'} */
    this._phase = 'idle';
    this._cloud = null;
    this._warnDay = 0;
    this._leadDays = 0;
    this._breakupDay = 0;
    this._imminentFired = false;
    /** @type {Set<number>} cloud indices caught. */
    this._caught = new Set();
    /** @type {{ride: (number|null), yM: number}} where she is in the cloud (StarlinkCloud `her`). */
    this._her = { ride: null, yM: 0 };
    /** @type {null|{ids: ThreatSet, idxById: Map<number, number>, laid: object[], range: Map<number, number>, done: boolean}} */
    this._group = null;
    /** @type {null|object[]} saved group pieces waiting to be laid again after a reload (C10). */
    this._relay = null;
    this._relayTries = 0;
    this._pending = null;
    this._day = 0;
    this._pollAcc = 0;
    /** @type {number} game seconds the sweep has run (the group poll's clock; pinned by test-WorldSlowNear1121). */
    this._gameS = 0;
  }

  init() {
    if (this._disposed || !this._eventBus) return;
    const on = (evt, h) => { if (evt) this._unsubs.push(this._eventBus.on(evt, h)); };
    on(Events.MISSION_START, (d) => this._onMissionStart(d));
    on(Events.GAME_STATE_CHANGE, (d) => {
      if (d && (d.to === GameStates.GAME_OVER || d.to === GameStates.WIN)) this._onset.cancel();
    });
    on(Events.GAME_RESET, () => this.reset());
    on(Events.PERSISTENCE_GATHER, (save) => { if (save) save.starlinkBoss = this._serialize(); });
    on(Events.PERSISTENCE_LOADED, () => {
      const save = this._pm && typeof this._pm.peek === 'function' ? this._pm.peek() : null;
      if (save && save.starlinkBoss) this._restore(save.starlinkBoss);
    });
  }

  /** Per-frame tick (gameplay frames only): fires an armed onset, follows the ship days, then watches the group she is at. */
  update(dt) {
    if (this._disposed) return;
    if (this._onset.armed && this._onset.poll(this._depotStopPending()) != null) this._warn();
    if (!this.isActive()) return;
    if (this._getShipDays) this._sync(this._getShipDays());
    if (this._phase !== 'sweep') return;
    const gameDt = dt * (TimeAuthority.fixedClockScale() || 0);   // game seconds; slowed with the world near a piece (debris-1 C2)
    this._gameS += gameDt;
    this._pollAcc += gameDt;
    if (this._pollAcc < 1) return;
    this._pollAcc = 0;
    if (this._relay) this._tryRelay();
    else if (this._group && !this._group.done) this._checkGroup();
  }

  isActive() { return this._phase === 'warned' || this._phase === 'sweep'; }
  isArmed() { return this._onset.armed; }
  hasCompleted() { return this._completed; }
  getProgress() { return { cleared: this._caught.size, total: this._cloud ? this._cloud.count : Constants.STARLINK_BOSS.FRAG_COUNT }; }
  /** Ship day of the break-up, or null before the warning. */
  getBreakupDay() { return this._phase === 'idle' ? null : this._breakupDay; }
  /** Days the cloud takes to close into a ring (about), or null before the warning. */
  getRingDays() { return this._cloud ? this._cloud.ringDays : null; }

  reset() {
    this._endRun();
    this._onset.cancel();
    this._completed = false;
  }

  dispose() {
    this._disposed = true;
    this._endRun();
    this._onset.cancel();
    for (const u of this._unsubs) { if (typeof u === 'function') u(); }
    this._unsubs.length = 0;
  }

  // ---------------------------------------------------------------- warn, break-up, judge

  /** @private ARM at the boundary into the boss mission (`isActive || _completed`: once per game). */
  _onMissionStart(data) {
    if (this.isActive() || this._completed) return;
    const cfg = Constants.STARLINK_BOSS;
    if (!cfg) return;
    const mission = (data && typeof data.missionNumber === 'number')
      ? data.missionNumber
      : (this._scoring && typeof this._scoring.getMissionNumber === 'function'
        ? this._scoring.getMissionNumber() : 1);
    if (mission !== cfg.MISSION) return;
    this._onset.arm(mission);
  }

  /** The seed: the dep, or a fresh random one. @private */
  _rollSeed() {
    const dep = typeof this._seedDep === 'function' ? this._seedDep() : this._seedDep;
    if (Number.isFinite(dep)) return Math.floor(dep) >>> 0;
    return 1 + Math.floor(Math.random() * 0x7fffffff);
  }

  /** C2: Houston's warning; the cloud is rolled now. @private */
  _warn() {
    if (this.isActive() || this._completed) return;
    const cfg = Constants.STARLINK_BOSS;
    const day = this._nowDay();
    this._resetRun();
    this._day = Number.isFinite(day) ? day : 0;
    this._cloud = makeCloud(this._rollSeed(), { count: cfg.FRAG_COUNT });
    const climb = this._climbDaysDep ? this._climbDaysDep() : null;
    this._leadDays = Math.max(cfg.LEAD_DAYS, Number.isFinite(climb) ? climb + cfg.LEAD_EXTRA_DAYS : 0);
    // Without a `getShipDays` dep the ship day is not known yet: the first `ctx.shipDays` that reaches the boss starts the clock (`_sync`).
    this._warnDay = this._getShipDays ? this._day : NaN;
    this._breakupDay = this._warnDay + this._leadDays;
    this._phase = 'warned';
    this._beginRun();
    this._comms(`A dead Starlink satellite at ${cfg.ORBIT.altKm} km in your orbit plane has lost control and is venting. Tracking expects it to break apart in about ${Math.round(this._leadDays)} days. Its pieces will spread along the orbit for about ${Math.round(this._cloud.ringDays)} days, then close into a ring. Waiting near it catches the most.`, 'critical');
  }

  _beginRun() {
    for (const u of this._runUnsubs) { if (typeof u === 'function') u(); }
    this._runUnsubs.length = 0;
    const onTouch = (payload) => this._onThreatTouched(payload);
    for (const evt of [Events.DEBRIS_REMOVED, Events.CATCH_PROCESSED, Events.ARM_CAPTURED, Events.LASSO_CAPTURED]) {
      if (evt) this._runUnsubs.push(this._eventBus.on(evt, onTouch));
    }
  }

  _nowDay() { return this._getShipDays ? this._getShipDays() : this._day; }

  /** The clock: break-up, the 3-day line, the judgement, all by ship day `day` (idempotent). @private */
  _sync(day) {
    if (!Number.isFinite(day)) return;
    if (day > this._day) this._day = day;
    if (this._phase === 'warned' && !Number.isFinite(this._breakupDay)) {
      this._warnDay = day;
      this._breakupDay = day + this._leadDays;
    }
    if (this._phase === 'warned' && this._day >= this._breakupDay - 1e-9) this._breakUp();
    if (this._phase === 'sweep') {
      const left = this._breakupDay + this._cloud.ringDays - this._day;
      if (left <= 1e-9) { this._resolve(); return; }
      if (!this._imminentFired && left <= Constants.STARLINK_BOSS.IMMINENT_DAYS) {
        this._imminentFired = true;
        this._eventBus.emit(Events.STARLINK_BOSS_IMMINENT, { remainingDays: left, cleared: this._caught.size, total: this._cloud.count });
        const n = Math.round(left);
        const when = left < 0.5 ? 'Less than a day' : `About ${n} ${n === 1 ? 'day' : 'days'}`;
        this._comms(`${when} until the cloud closes into a ring. ${this._caught.size} of ${this._cloud.count} caught so far.`, 'warning');
      }
    }
  }

  _breakUp() {
    this._phase = 'sweep';
    this._her = { ride: null, yM: 0 };
    this._eventBus.emit(Events.STARLINK_BOSS_STARTED, {
      threatIds: [], pieces: this._cloud.count, breakupDay: this._breakupDay, ringDays: this._cloud.ringDays,
    });
    this._comms(`It broke apart: ${this._cloud.count} pieces, spreading along the orbit. They close into a ring in about ${Math.round(this._cloud.ringDays)} days. Every piece you catch counts.`, 'critical');
  }

  _onThreatTouched(payload) {
    if (this._phase !== 'sweep' || !this._group) return;
    const id = extractDebrisId(payload);
    if (!this._group.ids.touch(payload)) return;
    const idx = this._group.idxById.get(id);
    if (idx == null || this._caught.has(idx)) return;
    this._caught.add(idx);
    if (this._caught.size >= this._cloud.count) this._resolve();   // nothing left to fly to: Houston counts it now
  }

  /** C8, C9. @private */
  _resolve() {
    if (this._phase !== 'sweep') return;
    const cfg = Constants.STARLINK_BOSS;
    const cleared = this._caught.size;
    const total = this._cloud.count;
    const outcome = cleared >= cfg.WIN_COUNT ? 'contained' : (cleared >= cfg.PART_COUNT ? 'partial' : 'cascade');
    const all = cleared >= total;   // judged at once, before the ring closed
    const head = all
      ? `You caught all ${total} before the cloud closed into a ring.`
      : `The cloud has closed into a ring round the orbit. You caught ${cleared} of ${total}.`;
    if (outcome === 'contained') {
      this._eventBus.emit(Events.SCORING_AWARD, { points: cfg.CONTAIN_BONUS_CREDITS || 750, reason: 'Starlink cloud contained' });
      awardElevatorMass(this._eventBus, this._shop, this._scoring, cfg.CONTAIN_BONUS_KG || 300);
      this._comms(`${head} ${all ? 'Well flown, Cowboy.' : 'About half: well flown, Cowboy.'}`, 'info');
    } else if (outcome === 'partial') {
      this._eventBus.emit(Events.SCORING_AWARD, { points: cfg.PARTIAL_CREDITS || 250, reason: 'Starlink cloud thinned' });
      this._comms(`${head} The rest stay up there for months to years.`, 'warning');
    } else {
      this._comms(`${head} The rest stay up there for months to years, a danger to every satellite in that shell.`, 'warning');
    }
    this._eventBus.emit(Events.STARLINK_BOSS_RESOLVED, { outcome, cleared, total });
    this._completed = true;
    this._endRun(true);
  }

  _comms(text, priority = 'info') {
    this._eventBus.emit(Events.COMMS_MESSAGE, {
      source: 'HOUSTON',
      text,
      channel: 'MISSION',
      priority,
      _critical: true,
    });
  }

  _endRun(keepCompleted = false) {
    this._leaveGroup();
    for (const u of this._runUnsubs) { if (typeof u === 'function') u(); }
    this._runUnsubs.length = 0;
    this._resetRun();
    this._phase = keepCompleted ? 'done' : 'idle';
  }

  // ---------------------------------------------------------------- the group she is at (C4, C7)

  /** C7: the uncaught laid pieces go back into the cloud model: forgotten first (so the DEBRIS_REMOVED is not a catch), then removed. @private */
  _leaveGroup() {
    this._relay = null;
    this._relayTries = 0;
    const g = this._group;
    if (!g) return;
    const left = g.laid.filter((p) => !g.ids.cleared.has(p.id));
    for (const p of left) g.ids.threats.delete(p.id);   // forget first: the DEBRIS_REMOVED that removeDebris always emits is not a catch
    for (const p of left) {
      if (this._debrisField && typeof this._debrisField.removeDebris === 'function') this._debrisField.removeDebris(p.id);
    }
    this._group = null;
  }

  /** Lay `members` (StarlinkCloud `layout` offsets) round her and start counting them. Returns how many were laid. @private */
  _layGroup(offsets) {
    const df = this._debrisField;
    const cfg = Constants.STARLINK_BOSS;
    const group = { ids: new ThreatSet(), idxById: new Map(), laid: [], range: new Map(), done: false };
    if (df && typeof df.layPieceRelative === 'function') {
      for (const o of offsets) {
        const spin = cfg.PIECE.spinMinDegS + (cfg.PIECE.spinMaxDegS - cfg.PIECE.spinMinDegS) * unit(this._cloud.seed, o.idx);
        const id = df.layPieceRelative({
          massKg: cfg.PIECE.massKg, sizeM: cfg.PIECE.sizeM, spinDegS: spin, material: cfg.PIECE.material, tag: cfg.PIECE.tag,
          drM: o.drM, dyM: o.dyM, dzM: o.dzM, dvxMps: o.dvxMps, dvyMps: o.dvyMps, dvzMps: o.dvzMps,
        });
        if (id == null) continue;
        group.ids.threats.add(id);
        group.idxById.set(id, o.idx);
        group.laid.push({ id, idx: o.idx, off: { ...o } });
      }
    }
    if (group.laid.length > 0) this._group = group;
    return group.laid.length;
  }

  /** After a reload (C10): lay the saved uncaught pieces again at their arrival offsets; give up after 20 tries. @private */
  _tryRelay() {
    const offsets = this._relay;
    const todo = offsets.filter((o) => !this._caught.has(o.idx));
    if (todo.length === 0) { this._relay = null; return; }
    if (this._layGroup(todo) > 0) { this._relay = null; return; }
    if (++this._relayTries >= 20) this._relay = null;
  }

  /** Once a game second: every laid piece caught, gone, or farther than 2 km and opening -> the list opens (retried until it does). @private */
  _checkGroup() {
    const g = this._group;
    const df = this._debrisField;
    if (!g || !df || typeof df.pieceRangeM !== 'function') return;
    const R = Constants.STARLINK_BOSS.GROUP.RADIUS_M;
    let finished = true;
    for (const p of g.laid) {
      if (g.ids.cleared.has(p.id)) continue;
      const r = df.pieceRangeM(p.id);
      const prev = g.range.get(p.id);
      if (r != null) g.range.set(p.id, r);
      if (r == null) continue;                                   // gone
      if (r > R && prev != null && r >= prev) continue;          // farther than 2 km and opening
      finished = false;
    }
    if (finished && this._openWhereNext()) g.done = true;
  }

  /** True while an uncaught laid piece of her group is within 2 km. @private */
  _laidNear() {
    const g = this._group;
    const df = this._debrisField;
    if (!g || !df || typeof df.pieceRangeM !== 'function') return false;
    const R = Constants.STARLINK_BOSS.GROUP.RADIUS_M;
    return g.laid.some((p) => {
      if (g.ids.cleared.has(p.id)) return false;
      const r = df.pieceRangeM(p.id);
      return r != null && r <= R;
    });
  }

  // ---------------------------------------------------------------- the contract with the list and the trips (lane B)

  /** The source `GameFlowManager.setExtraRowsSource(...)` takes (plan route-1130-starlink, "The contract"). */
  rowsSource() {
    return {
      rows: (ctx) => this._buildRows(ctx).rows,
      pick: (id, ctx) => this._pick(id, ctx),
      arrived: (id, leg) => this._arrived(id, leg),
      departed: () => this._departed(),
      satellitesOpen: () => this._phase === 'sweep',
    };
  }

  /** The leg of ctx to 550 km: nothing when she is there. @private */
  _climb(ctx) {
    const alt = Constants.STARLINK_BOSS.ORBIT.altKm;
    if (Math.abs(ctx.herAltKm - alt) < 1) return { ok: true, days: 0, gasKg: 0, atPoint: true };
    const plan = typeof ctx.planTo === 'function' ? ctx.planTo(alt) : null;
    if (!plan || !plan.profile || plan.profile.ok === false) return { ok: false, days: 0, gasKg: 0, atPoint: false };
    return { ok: true, days: plan.profile.days, gasKg: plan.profile.gasKg, atPoint: false };
  }

  /** @private @returns {{rows: object[], acts: Map<string, object>}} every row and what its pick does */
  _buildRows(ctx) {
    const out = { rows: [], acts: new Map() };
    if (!ctx || (this._phase !== 'warned' && this._phase !== 'sweep')) return out;
    this._sync(ctx.shipDays);
    if (this._phase !== 'warned' && this._phase !== 'sweep') return out;
    const cfg = Constants.STARLINK_BOSS;
    const alt = cfg.ORBIT.altKm;
    const day = Number.isFinite(ctx.shipDays) ? ctx.shipDays : this._day;
    const climb = this._climb(ctx);
    const push = (row, act) => { out.rows.push(row); out.acts.set(row.id, act); };
    const planFor = (days, gasKg) => (typeof ctx.readyPlan === 'function' ? ctx.readyPlan({
      fromKm: ctx.herAltKm, toKm: alt, days, gasKg, massKg: ctx.massKg, ispS: ctx.ispS, gasAboardKg: ctx.gasAboardKg, areaM2: ctx.areaM2,
    }) : null);
    const gasPct = (kg) => (ctx.gasAboardKg > 0 ? Math.round(kg / ctx.gasAboardKg * 100) : 0);

    if (this._phase === 'warned') {
      const toBreak = Math.max(0, this._breakupDay - day);
      const breakWord = `break-up in ${daysWord(toBreak)}`;
      if (climb.atPoint) {
        push({
          id: ID_WAIT, kind: 'boss', chip: 'WAIT', altKm: alt, pieces: 0, state: 'ok', selectable: toBreak > 0, gasKg: 0, days: toBreak,
          text: `Wait ${daysWord(toBreak)} for the break-up`, shortText: `Wait ${daysWord(toBreak)} for the break-up`,
        }, { type: 'wait', days: toBreak, line: `Waiting at ${alt} km for the dead Starlink satellite to break up, about ${daysWord(toBreak)}.` });
      } else {
        const plan = climb.ok ? planFor(climb.days, climb.gasKg) : null;
        const ok = !!(plan && plan.enough);
        const head = `Dead Starlink satellite ${DOT} ${alt} km ${DOT} ${breakWord}`;
        const text = !climb.ok ? `${head} ${DOT} the thruster cannot take her there`
          : ok ? `${head} ${DOT} ${gasWord(climb.gasKg)} gas (${gasPct(climb.gasKg)} %) ${DOT} ${daysWord(climb.days)} to get there`
            : `${head} ${DOT} needs ${gasWord(climb.gasKg)} gas, ${gasWord(Math.max(0, climb.gasKg - ctx.gasAboardKg))} short`;
        push({
          id: ID_POINT, kind: 'boss', chip: flyToHeightLabel(alt), altKm: alt, pieces: 0, state: ok ? 'ok' : (climb.ok ? 'short' : 'cannot'), selectable: ok, gasKg: climb.gasKg, days: climb.days,
          noun: 'dead Starlink satellite', nounPlural: 'dead Starlink satellites',
          shortKg: Math.max(0, climb.gasKg - ctx.gasAboardKg),
          text, shortText: ok ? `Dead Starlink satellite ${DOT} ${breakWord} ${DOT} ${gasWord(climb.gasKg)} gas ${DOT} ${daysWord(climb.days)}` : text,
        }, ok ? { type: 'trip', plan, altKm: alt } : null);
      }
      return out;
    }

    // sweep: stay with the group she is at, then up to 3 legs, soonest first
    if (ctx.owed && this._laidNear()) {
      const n = this._group.laid.filter((p) => !this._group.ids.cleared.has(p.id)).length;
      push({
        id: ID_STAY, kind: 'boss', chip: 'STAY', altKm: alt, pieces: n, state: 'stay', selectable: true, gasKg: 0, days: 0,
        text: `Stay here ${DOT} ${n} ${n === 1 ? 'piece' : 'pieces'} within 2 km`, shortText: `Stay with the ${n === 1 ? 'piece' : 'pieces'} here`,
      }, { type: 'stay' });
    }
    const her = this._herFor(climb);
    const tc = day - this._breakupDay + climb.days;
    const legs = climb.ok
      ? legsFrom(this._cloud, her, { tDay: tc, massKg: ctx.massKg, thrustN: ctx.thrustN, ispS: ctx.ispS, caught: this._caught })
        .filter((l) => l.arriveDay < this._cloud.ringDays)
      : [];
    const chosen = [];
    const claimed = new Set();
    let firstShort = null;
    let shortN = 0;                     // every leg short of gas: the out-of-reach line counts them all, not just the one row drawn
    for (const leg of legs) {
      if (claimed.has(leg.targetIdx)) continue;
      const days = climb.days + leg.days;
      const gasKg = climb.gasKg + leg.gasKg;
      const plan = planFor(days, gasKg);
      const ok = !!(plan && plan.enough);
      if (!ok) { shortN++; if (!firstShort) firstShort = { leg, days, gasKg }; continue; }
      chosen.push({ leg, days, gasKg, plan });
      for (const i of leg.groupIdx) claimed.add(i);
      if (chosen.length >= MAX_CLOUD_ROWS) break;
    }
    const rowText = (leg, days, gasKg, tail) => {
      const where = Math.abs(leg.aheadM) < 50 ? 'right here' : `${kmWord(leg.aheadM)} km ${leg.aheadM >= 0 ? 'ahead' : 'behind'}`;
      const near = leg.groupIdx.length - 1;
      const base = `Starlink piece ${DOT} ${where} ${DOT} ${daysWord(days)} ${DOT} ${gasWord(gasKg)}`;
      return { text: `${base}${near > 0 ? ` ${DOT} +${near} near it` : ''}${tail}`, shortText: `${base}${tail}` };
    };
    for (const c of chosen) {
      const t = rowText(c.leg, c.days, c.gasKg, '');
      const ahead = Math.abs(c.leg.aheadM) < 50 ? 'right here' : `${kmWord(c.leg.aheadM)} km ${c.leg.aheadM >= 0 ? 'ahead' : 'behind'}`;
      // F2: the trip's own words (a leg along the orbit is no "climb to 550 km")
      const line = `${climb.atPoint ? 'Flying along the orbit to' : `${ctx.herAltKm > alt ? 'Descending' : 'Climbing'} to ${alt} km, then along the orbit to`} a Starlink piece, ${ahead}.`;
      push({
        id: `${ID_PIECE}${c.leg.targetIdx}`, kind: 'boss', chip: flyToHeightLabel(alt), altKm: alt, pieces: c.leg.groupIdx.length, state: 'ok', selectable: true,
        gasKg: c.gasKg, days: c.days, text: t.text, shortText: t.shortText, noun: 'Starlink piece', nounPlural: 'Starlink pieces',
      }, { type: 'trip', plan: c.plan, altKm: alt, leg: c.leg, days: c.days, line, arrivedLine: 'Arrived along the orbit.' });
    }
    if (chosen.length === 0 && firstShort) {
      const t = rowText(firstShort.leg, firstShort.days, firstShort.gasKg, ` ${DOT} needs ${gasWord(firstShort.gasKg)} gas, ${gasWord(Math.max(0, firstShort.gasKg - ctx.gasAboardKg))} short`);
      push({
        id: `${ID_PIECE}${firstShort.leg.targetIdx}`, kind: 'boss', chip: flyToHeightLabel(alt), altKm: alt, pieces: firstShort.leg.groupIdx.length, state: 'short', selectable: false,
        gasKg: firstShort.gasKg, days: firstShort.days, text: t.text, shortText: t.text, noun: 'Starlink piece', nounPlural: 'Starlink pieces',
        outCount: shortN, shortKg: Math.max(0, firstShort.gasKg - ctx.gasAboardKg),
      }, null);
    }
    // nothing to fly to and she is at the point: the only way to see the ring close is to wait (never a dead end)
    if (chosen.length === 0 && climb.atPoint) {
      const left = Math.max(0, this._breakupDay + this._cloud.ringDays - day);
      push({
        id: ID_WAIT, kind: 'boss', chip: 'WAIT', altKm: alt, pieces: 0, state: 'ok', selectable: left > 0, gasKg: 0, days: left,
        text: `Wait ${daysWord(left)} for the cloud to close`, shortText: `Wait ${daysWord(left)} for the cloud to close`,
      }, { type: 'wait', days: left, line: `Waiting at ${alt} km for the cloud to close into a ring, about ${daysWord(left)}.` });
    }
    return out;
  }

  /** Her place for pricing a leg: where she is in the cloud, or on the reference orbit when she is not at 550 km. @private */
  _herFor(climb) {
    if (this._her.ride != null && !climb.atPoint) return { ride: null, yM: herState(this._cloud, this._her, this._day - this._breakupDay).y };
    return this._her;
  }

  /** @private */
  _pick(id, ctx) {
    if (typeof id !== 'string' || !id.startsWith(ROW_PREFIX)) return null;
    const { acts } = this._buildRows(ctx);
    const act = acts.get(id);
    if (!act) return null;
    const day = Number.isFinite(ctx.shipDays) ? ctx.shipDays : this._day;
    if (act.type === 'stay') return { stay: true };
    // a trip or a wait leaves the group she is at: its uncaught pieces go back into the cloud (C7)
    const climb = this._climb(ctx);
    const her = this._herFor(climb);
    this._leaveGroup();
    this._her = her;
    if (act.type === 'wait') {
      this._pending = { id, startDay: day, days: act.days, leg: null };
      return { wait: { days: act.days, altKm: Constants.STARLINK_BOSS.ORBIT.altKm, line: act.line } };
    }
    this._pending = { id, startDay: day, days: act.plan.profile ? act.plan.profile.days : act.days, leg: act.leg || null };
    return { plan: act.plan, altKm: act.altKm, ...(act.line ? { line: act.line, arrivedLine: act.arrivedLine } : {}) };
  }

  /** The end of an `x:` trip or wait. @private */
  _arrived(id, leg) {
    const p = this._pending && this._pending.id === id ? this._pending : null;
    this._pending = null;
    const days = leg && Number.isFinite(leg.days) ? leg.days : (p ? p.days : 0);
    const day = (p ? p.startDay : this._day) + days;
    this._sync(day);
    if (this._phase !== 'sweep' || !p || !p.leg) return undefined;   // the point, a wait's end, or the ring closed on the way: the list reopens
    // a leg: she is with the piece she went for, the group round her
    const laid = this._layGroup(p.leg.offsets);
    this._her = { ride: p.leg.targetIdx, yM: 0 };
    // F6: the trip's arrival line says only "along the orbit"; whether a piece is there is said here, from what was really laid
    const target = this._group && this._group.laid.find((x) => x.idx === p.leg.targetIdx);
    if (laid > 0) {
      const n = this._group.laid.length;
      this._comms(target
        ? `Starlink piece in sight, ${Math.round(Math.hypot(target.off.drM, target.off.dyM, target.off.dzM))} m ahead.${n > 1 ? ` ${n - 1} more near it.` : ''}`
        : `${n} Starlink ${n === 1 ? 'piece' : 'pieces'} near you. The one you flew to is out of sight.`, 'info');
    } else {
      this._comms('No piece in sight: tracking has lost it. Pick another.', 'warning');
    }
    return laid > 0 ? { stayHere: true } : undefined;
  }

  /** She left the cloud for a field, a satellite or a push (C5, C7): the group goes back, she is on the reference orbit where she left. @private */
  _departed() {
    if (this._phase !== 'warned' && this._phase !== 'sweep') return;
    const yM = this._phase === 'sweep' && this._her.ride != null
      ? herState(this._cloud, this._her, this._day - this._breakupDay).y
      : this._her.yM;
    this._leaveGroup();
    this._her = { ride: null, yM };
  }

  // ---------------------------------------------------------------- save (C10)

  _serialize() {
    const base = { version: SAVE_VERSION, completed: this._completed };
    if (!this.isActive()) return base;
    const g = this._group;
    const laid = g ? g.laid.filter((p) => !g.ids.cleared.has(p.id)).map((p) => ({ ...p.off })) : (this._relay ? this._relay.map((o) => ({ ...o })) : []);
    return {
      ...base,
      phase: this._phase,
      cloud: serializeCloud(this._cloud),
      warnDay: this._warnDay,
      leadDays: this._leadDays,
      breakupDay: this._breakupDay,
      imminentFired: this._imminentFired,
      caught: [...this._caught],
      her: { ride: this._her.ride, yM: this._her.yM },
      group: laid,
    };
  }

  _restore(data) {
    if (!data) return;
    if (typeof data.completed === 'boolean') this._completed = data.completed;
    if (data.version !== SAVE_VERSION || (data.phase !== 'warned' && data.phase !== 'sweep') || this._completed) return;
    const cloud = restoreCloud(data.cloud);
    if (!cloud) return;
    this._endRun();
    this._cloud = cloud;
    this._phase = data.phase;
    this._warnDay = Number.isFinite(data.warnDay) ? data.warnDay : NaN;
    this._leadDays = Number.isFinite(data.leadDays) ? data.leadDays : Constants.STARLINK_BOSS.LEAD_DAYS;
    this._breakupDay = Number.isFinite(data.breakupDay) ? data.breakupDay : NaN;   // NaN: saved before the ship day was known (`_sync`)
    this._imminentFired = data.imminentFired === true;
    this._caught = new Set(Array.isArray(data.caught) ? data.caught.filter((i) => Number.isInteger(i) && i >= 0 && i < cloud.count) : []);
    const her = data.her || {};
    this._her = { ride: Number.isInteger(her.ride) && her.ride >= 0 && her.ride < cloud.count ? her.ride : null, yM: Number.isFinite(her.yM) ? her.yM : 0 };
    this._relay = Array.isArray(data.group) && data.group.length > 0 && data.phase === 'sweep'
      ? data.group.filter((o) => o && Number.isInteger(o.idx)).map((o) => ({ ...o })) : null;
    this._relayTries = 0;
    this._beginRun();
  }
}

export default StarlinkCascadeBoss;

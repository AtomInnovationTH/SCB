/**
 * ProxNetFloor.js — the Zoom Ladder PROX NET floor (id 3) content orchestrator (FloorContract.FLOORS[4]).
 *
 * PROX NET is the ship-anchored tactical floor (100 m – 120 km, debrisMode 'tactical'). This is the floor's "costume"
 * controller: it owns the tactical overlay (ProxOverlay) and the data behind it:
 *   - VALUE MARKERS: DebrisField.getEnhancedTargetList() entries (estimatedPoints/risk) merged with each target's LIVE
 *     canonical debris ref (getDebrisById → _scenePosition), so positions track orbits per frame while the LIST re-polls on
 *     a throttle;
 *   - DENSITY SHELLS: FieldRiskModel shell counts around the ship (getDebrisNear), drawn as translucent rings in the orbital plane;
 *   - INSERTION PLAN: with a target cluster aimed, InsertionPlanner's edge/mid/core arrival candidates with risk-colored
 *     trajectories. The cluster comes from the injected `getFocusedCluster` (the NAVCOM→PROX NET HANDOFF; production:
 *     () => navcomFloor.getFocusedCluster());
 *   - the Space verb 'approach' (00-spec.md §5): approach() commits the SELECTED arrival point and hands (cluster,
 *     arrivalPoint) to the injected `onApproach` sink (production: AutopilotSystem.engageCluster(cluster, { arrivalPoint })).
 *     The verb dispatch itself is LadderController's _dispatchVerb (`verb === 'approach'` → proxNet.approach());
 *   - the CORNER MINIMAP (no longer a costume entry; Sky 57 A2: `floor3ShowsBall` is false, so floor 3 shows no ball): with the OPTIONAL
 *     `navSphere` dep a ProxMiniSphere adapter shrinks the orb into the corner while `floor3ShowsBall(distU)` holds (checked per frame in
 *     update()), restores it otherwise and on deactivate, and feeds it the focused cluster
 *     bearing + selected insertion point. Rendering stays on the shipped main.js NavSphere ticker. Absent dep ⇒ no adapter;
 *   - the 'tactical-approach' CONTEXT PANEL: ProxContextPanel (TransferWindows house pattern: DOM-guarded, write-on-change)
 *     mounted with the floor and fed {cluster, candidates, selectedIndex, approach} per frame. Self-contained (no generic
 *     context-panel framework exists).
 *
 * DESIGN (archive/ladder/03-plan.md, the NavcomFloor pattern):
 *   - Every dependency is INJECTED and optional: headless-testable (no THREE, no DOM, no EventBus) and a dep-less
 *     construction is a no-op (no debris reads, no clock reads, no DOM). The projector is passed per frame by the ticker.
 *   - Emits NO events. LadderController drives activate/deactivate (arrival floor's fidelity.debrisMode === 'tactical');
 *     main.js is the single per-frame ticker (update({project, shipPos, shipAngleRad}) right after cameraSystem.update).
 *   - Debris scans (target list, shell counts, insertion risk) run on a REFRESH_MS throttle + on activate/selection, never
 *     per frame; per frame is projection + painting only.
 *   - SELECTION is cycled, not clicked (click/keyboard-free per the PROX NET brief): cycleInsertion(±1) steps edge→mid→core;
 *     the selected zone survives re-plans.
 *
 * @module systems/ProxNetFloor
 */

import { FloorContract } from '../core/FloorContract.js';
import { catchableCount } from '../core/missionProgress.js';
import { ProxOverlay } from '../ui/ProxOverlay.js';
import { ProxMiniSphere } from '../ui/ProxMiniSphere.js';
import { ProxContextPanel } from '../ui/ProxContextPanel.js';
import { shellCounts, SHELL_RADII_KM } from '../entities/FieldRiskModel.js';
import { plan as planInsertion } from '../entities/InsertionPlanner.js';

/** The PROX NET (id 3) contract row: by id, never by index. */
const FLOOR = FloorContract.byId(3);

/** Minimum real-time interval between debris re-polls (target list, shell counts, insertion re-plan) while the floor is
 *  active. Own-module tunable (house rule: not FloorContract/Constants). */
export const REFRESH_MS = 500;

/**
 * Marker search radius: 120 km in scene units. Until 2026-12-02 this was the camera range's outer edge (`camera.distU[1]`); the range
 * now goes out to the route map (DECISIONS §128 row 1) and the markers' search radius stays what it was: a named number, not the range.
 */
export const TACTICAL_RANGE_U = 1.2;

/**
 * The route map's fields and satellites (what ProxOverlay's arcs draw), from a FieldRegistry. Pure. `pieces` is the catchable count
 * (the number every count on screen shows, `catchableCount`); `hereId` is her own field, or the satellite she FLEW to. A satellite
 * CALLED to her (`berthedHere()`: her field stays hers, she is still at her own height) is not a place on the map: it is left out of
 * `sats` (it sits next to her ship, on her own field's arc), so no arc says "resupply satellite 500 km" while she is at 350 km.
 * @param {object|null} reg a FieldRegistry (or anything with `isOn`, `fields`, `satellites`, `remainingCount`, `currentId`,
 *   `berthedSatellite`, and optionally `berthedHere`)
 * @returns {{fields:Array<{id:string,altKm:number,kind:string,pieces:number}>, sats:Array<{id:string,altKm:number}>, hereId:(string|null)}|null}
 *   null when the field map is off
 */
export function buildFieldMap(reg) {
  if (!reg || typeof reg.isOn !== 'function' || !reg.isOn() || typeof reg.fields !== 'function') return null;
  const berth = typeof reg.berthedSatellite === 'function' ? reg.berthedSatellite() : null;
  const called = !!(berth && typeof reg.berthedHere === 'function' && reg.berthedHere());
  const sats = typeof reg.satellites === 'function' ? reg.satellites() : [];
  const cur = typeof reg.currentId === 'function' ? reg.currentId() : null;
  return {
    fields: reg.fields().map((f) => ({ id: f.id, altKm: f.altKm, kind: f.kind === 'high' ? 'high' : 'low', pieces: catchableCount(reg, f.id) })),
    sats: sats.filter((s) => !(called && s.id === berth.id)).map((s) => ({ id: s.id, altKm: s.altKm })),
    hereId: berth && !called ? berth.id : cur,
  };
}

const _nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Does floor 3 show the nav sphere (the small corner ball)? Sky 57 A2 (owner's pick 2026-12-05, "with the ball hidden on floor 3"): never.
 * The ONE switch: to show it only close in (its 200 m / 5 km rings mean something under about 2 u) return `distU < mapFromU()`.
 * @param {number|null} _distU camera distance from her ship (scene units), null when unknown
 * @returns {boolean}
 */
export function floor3ShowsBall(_distU) { return false; }

/**
 * Does floor 3 show the DEBRIS context box (ProxContextPanel: "DEBRIS · name", the field verdict, the three arrival rows, "Point at a debris
 * field on 4 LEO to plan a trip")? Sky 57 A5 (owner's pick 2026-12-05, "floor 3 shows only what helps pick the next trip"): never; it sent her to
 * another floor while the map was on screen. A point she picked still has its tag on the map. The ONE switch.
 * @returns {boolean}
 */
export function floor3ShowsPanel() { return false; }

/** @private Wrap a plain {x,y,z} for DebrisField.getDebrisNear, whose frame cache calls position.distanceToSquared()
 *  (a Vector3 method) on the arg. */
function vecLike(p) {
  return {
    x: p.x, y: p.y, z: p.z,
    distanceToSquared(v) {
      const dx = this.x - v.x, dy = this.y - v.y, dz = this.z - v.z;
      return dx * dx + dy * dy + dz * dz;
    },
  };
}

export class ProxNetFloor {
  /**
   * @param {object} [deps] ALL optional; absent ⇒ no-op
   * @param {object} [deps.debrisSource] DebrisField-shaped: getEnhancedTargetList, getDebrisNear, getDebrisById (each optional)
   * @param {object} [deps.player] getPosition/getVelocity + orbit / getOrbitalElements() (ΔV estimates, shell plane)
   * @param {function} [deps.getFocusedCluster] the NAVCOM→PROX NET handoff: the aimed cluster
   *                 (NavcomFloor.getFocusedCluster) or null
   * @param {function} [deps.onApproach] verb sink (cluster, arrivalPoint) => void
   * @param {object} [deps.proxOverlay] ProxOverlay instance (default: fresh)
   * @param {object} [deps.navSphere] the SHIPPED NavSphere instance for the corner minimap, wrapped in a ProxMiniSphere
   *                 adapter; absent (with no miniSphere) ⇒ no minimap
   * @param {object} [deps.miniSphere] ProxMiniSphere-shaped adapter override (tests); takes precedence over deps.navSphere
   * @param {object} [deps.contextPanel] ProxContextPanel instance (default: fresh, DOM-guarded, inert headless)
   * @param {function} [deps.getFieldMap] the route map's fields and satellites (`buildFieldMap(registry)`), read at the refresh throttle
   * @param {function} [deps.now] monotonic ms clock (tests)
   */
  constructor(deps = {}) {
    this._debrisSource = deps.debrisSource || null;
    this._getFieldMap = deps.getFieldMap || null;
    this._fieldMap = null;       // last read of the route map's fields (refresh throttle)
    this._player = deps.player || null;
    this._getFocusedCluster = deps.getFocusedCluster || null;
    this._onApproach = deps.onApproach || null;
    this._overlay = deps.proxOverlay || new ProxOverlay();
    // Corner minimap: only ever constructed AROUND an injected NavSphere (the shipped singleton), never fresh.
    this._mini = deps.miniSphere
      || (deps.navSphere ? new ProxMiniSphere({ navSphere: deps.navSphere }) : null);
    // Default fresh: DOM-guarded ⇒ headless-inert.
    this._panel = deps.contextPanel || new ProxContextPanel({ simple: deps.simple });   // the simple-level getter rides in
    this._now = deps.now || _nowMs;

    this._active = false;
    this._markers = [];          // [{entry, debris}] — live canonical refs
    this._shells = [];           // FieldRiskModel shell reads (ship-centered)
    this._plan = null;           // InsertionPlanner.plan() result
    this._selectedZone = null;   // selection survives re-plans by zone id
    this._picked = null;         // {clusterId, zone}: the arrival point she PICKED (cycled / tapped / approached to), not the default
    this._lastInsertionPoints = null; // last drawn candidate screen points (tap hit-test)
    this._cluster = null;        // last refreshed focused cluster (panel/minimap)
    this._approachCommit = null; // {clusterId, zone} after the approach verb
    this._lastRefreshMs = -Infinity;
    this._lastShipPos = null;    // last ticked ship position (refresh anchor)
  }

  isActive() { return this._active; }

  get overlay() { return this._overlay; }

  /** The corner-minimap adapter (null without the navSphere dep) — tests. */
  get miniSphere() { return this._mini; }

  /** The 'tactical-approach' context panel — tests. */
  get contextPanel() { return this._panel; }

  /** The current insertion plan (read-only probe for rail/context panels). */
  getPlan() { return this._plan; }

  activate() {
    if (this._active) return;
    this._active = true;
    this.refresh();
    if (this._overlay.show) this._overlay.show();
    // The corner ball: mounted per frame by update() when `floor3ShowsBall` says so (Sky 57 A2: never, today).
    // The DEBRIS context box: not shown (Sky 57 A5; `floor3ShowsPanel`, the one switch). It is still fed by update(), so showing it again is one line.
    if (floor3ShowsPanel() && this._panel && this._panel.show) this._panel.show();
  }

  /** Leave PROX NET: hide the costume (state kept so re-entry is cheap). */
  deactivate() {
    if (!this._active) return;
    this._active = false;
    this._picked = null;                // Sky 59 fix 2: leaving floor 3 clears her pick (the old pick must not come back on the next visit)
    this._lastInsertionPoints = null;   // no stale tap targets off the floor
    if (this._overlay.hide) this._overlay.hide();
    // Restore the shipped orb (its 8-key state resumes) + drop the panel.
    if (this._mini) this._mini.unmount();
    if (this._panel && this._panel.hide) this._panel.hide();
  }

  /**
   * Re-poll the debris source + the focused cluster and rebuild the marker / shell / insertion caches. Called on activate,
   * selection change, and the REFRESH_MS throttle from update(). A total no-op without deps.
   * @param {{x,y,z}} [shipPos] defaults to the player's live position
   */
  refresh(shipPos) {
    // Stamp the throttle window here so an activate()/approach() refresh also resets the poll. Dep-less instances read
    // NOTHING, not even the clock.
    if (this._debrisSource || this._getFocusedCluster || this._getFieldMap) this._lastRefreshMs = this._now();
    const pos = shipPos
      || this._lastShipPos
      || (this._player && this._player.getPosition && this._player.getPosition())
      || null;

    this._markers = [];
    this._fieldMap = this._getFieldMap ? (this._getFieldMap() || null) : null;
    if (this._debrisSource && this._debrisSource.getEnhancedTargetList && pos) {
      const orbit = this._playerOrbit();
      if (orbit) {
        const entries = this._debrisSource.getEnhancedTargetList(vecLike(pos), orbit) || [];
        for (const entry of entries) {
          const debris = this._debrisSource.getDebrisById
            ? this._debrisSource.getDebrisById(entry.id)
            : null;
          this._markers.push({ entry, debris });
        }
      }
    }

    this._shells = [];
    if (this._debrisSource && this._debrisSource.getDebrisNear && pos) {
      const near = (p, r) => this._debrisSource.getDebrisNear(vecLike(p), r);
      this._shells = shellCounts(near, pos, SHELL_RADII_KM).shells;
    }

    this._plan = null;
    const cluster = (typeof this._getFocusedCluster === 'function')
      ? (this._getFocusedCluster() || null)
      : null;
    this._cluster = cluster;
    // A re-aim (or losing the aim) invalidates a committed approach: the panel's EN ROUTE line must never survive it.
    if (this._approachCommit && (!cluster || this._approachCommit.clusterId !== cluster.id)) {
      this._approachCommit = null;
    }
    // Sky 59 fix 2: the same for her pick: leaving the field (another cluster, or none) ends it, so it cannot return when she aims here again.
    if (this._picked && (!cluster || this._picked.clusterId !== cluster.id)) this._picked = null;
    if (cluster && cluster.center) {
      const near = (this._debrisSource && this._debrisSource.getDebrisNear)
        ? (p, r) => this._debrisSource.getDebrisNear(vecLike(p), r)
        : undefined;
      this._plan = planInsertion({
        cluster,
        playerPos: pos,
        playerOrbit: this._playerOrbit() || undefined,
        getDebrisNear: near,
      });
    }
    // Selection survives re-plans while the zone still exists; default = edge (index 0, the safe outermost corridor).
    if (this._plan && this._plan.candidates.length) {
      if (this._selectedZone == null
          || !this._plan.candidates.some((c) => c.zone === this._selectedZone)) {
        this._selectedZone = this._plan.candidates[0].zone;
      }
    } else {
      this._selectedZone = null;
    }
  }

  /** @private Player orbital elements (scene units), or null. */
  _playerOrbit() {
    if (!this._player) return null;
    const o = this._player.orbit
      || (this._player.getOrbitalElements && this._player.getOrbitalElements());
    return (o && o.semiMajorAxis > 0) ? o : null;
  }

  getSelectedIndex() {
    if (!this._plan || this._selectedZone == null) return -1;
    return this._plan.candidates.findIndex((c) => c.zone === this._selectedZone);
  }

  getSelectedInsertion() {
    const i = this.getSelectedIndex();
    return i >= 0 ? this._plan.candidates[i] : null;
  }

  /** Mark the selected arrival point as one she picked (Sky 57 A1: only a picked point keeps its tag on the route map). */
  _markPicked() {
    const c = this.getSelectedInsertion();
    this._picked = (c && this._plan) ? { clusterId: this._plan.clusterId, zone: c.zone } : null;
  }

  /** Index of the arrival point she picked in the current plan, or -1 (none picked, or the plan is for another cluster / lost the zone). */
  getPickedIndex() {
    const p = this._picked;
    if (!p || !this._plan || this._plan.clusterId !== p.clusterId) return -1;
    return this._plan.candidates.findIndex((c) => c.zone === p.zone);
  }

  /**
   * Select the insertion candidate by ZONE id ('edge' | 'mid' | 'core') ("a tap on a candidate selects it"). Returns the
   * selected candidate, or null when there is no plan / no such zone (selection left as it was). Survives re-plans by zone,
   * like cycleInsertion's.
   * @param {string} zone
   */
  selectInsertion(zone) {
    if (!this._plan || !this._plan.candidates.length || typeof zone !== 'string') return null;
    const c = this._plan.candidates.find((x) => x.zone === zone);
    if (!c) return null;
    this._selectedZone = c.zone;
    this._markPicked();
    return c;
  }

  /**
   * The candidate screen points the overlay drew on the LAST update, `[{ zone, x, y, visible, selected, ... }]` in the
   * projector's space (the ticker's `project` → CSS px), or null while inactive / no plan / never drawn. Read-only; the
   * hub's tap path hit-tests them.
   * @returns {Array<{zone:string,x:number,y:number,visible:boolean}>|null}
   */
  lastInsertionPoints() {
    return this._active ? (this._lastInsertionPoints || null) : null;
  }

  /** Step the insertion selection through the plan's candidates (edge→mid→core, wrapping). No-op without a plan. */
  cycleInsertion(dir = 1) {
    if (!this._plan || !this._plan.candidates.length) return null;
    const n = this._plan.candidates.length;
    let i = this.getSelectedIndex();
    if (i < 0) i = 0;
    else i = ((i + (dir < 0 ? -1 : 1)) % n + n) % n;
    this._selectedZone = this._plan.candidates[i].zone;
    this._markPicked();
    return this._plan.candidates[i];
  }

  /**
   * Render one frame of the PROX NET costume; no-op while inactive. Debris scans are throttled (REFRESH_MS); per frame is
   * marker position reads + projection + painting.
   * @param {function} [ctx.project] world→screen (worldVec3)->{x,y,visible}
   * @param {{x,y,z}} [ctx.shipPos] ship world position
   * @param {{x,y,z}} [ctx.cameraPos] camera world position (with the ship's: the route map shows from `camera.mapFromU` out)
   * @param {number} [ctx.shipAngleRad] ship velocity heading on screen
   * @returns {{markers:Array, ship:object|null, shells:Array, insertion:object|null}|null} rendered descriptors (tests),
   *          or null while inactive
   */
  update(ctx = {}) {
    if (!this._active) return null;
    if (ctx.shipPos) this._lastShipPos = ctx.shipPos;

    // Throttled refresh, only when something can be read (dep-less instances never touch the clock). refresh() stamps
    // _lastRefreshMs itself, so an activate/approach refresh also resets this window.
    if (this._debrisSource || this._getFocusedCluster || this._getFieldMap) {
      const now = this._now();
      if (now - this._lastRefreshMs >= REFRESH_MS) {
        this.refresh(ctx.shipPos);
      }
    }

    // Live marker positions from the canonical refs; a despawned id drops off this frame's draw.
    const targets = [];
    const hereId = this._fieldMap ? this._fieldMap.hereId : null;
    let found = 0;     // her own field's pieces she has found: the targets the field laid (`fieldId` = the field she is at), not every scanned piece within 1,000 km
    for (const m of this._markers) {
      const d = m.debris;
      if (d && d.alive === false) continue;
      const posU = d && d._scenePosition ? d._scenePosition : null;
      if (!posU) continue;
      if (hereId != null && d.fieldId === hereId) found++;
      targets.push({
        id: m.entry.id,
        estimatedPoints: m.entry.estimatedPoints,
        risk: m.entry.risk,
        posU,
      });
    }

    const frame = this._overlay.render({
      targets,
      shipPos: ctx.shipPos || this._lastShipPos || undefined,
      shipAngleRad: ctx.shipAngleRad || 0,
      shipVel: (this._player && this._player.getVelocity && this._player.getVelocity()) || null,
      shells: this._shells,
      insertion: this._plan
        ? { candidates: this._plan.candidates, selectedIndex: this.getSelectedIndex(), pickedIndex: this.getPickedIndex() }
        : null,
      labelBudget: FLOOR.labelBudget,
      // The route map (from FloorContract floor 3 `camera.mapFromU` out): the camera's place gives the distance, the fields the arcs;
      // `found` is her own arc's "· N found" (the pieces of her own field she has scanned, today's markers).
      cameraPos: ctx.cameraPos || null,
      fieldMap: this._fieldMap,
      found,
    }, ctx.project);
    // Remember THIS frame's candidate screen points so the hub's tap path can hit-test them (the overlay canvas is
    // pointer-events:none). A reference to the overlay's returned descriptors, not a copy: no allocation.
    this._lastInsertionPoints = (frame && frame.insertion && Array.isArray(frame.insertion.points))
      ? frame.insertion.points : null;

    // Feed the corner minimap + context panel. Cheap per frame: the adapter mutates ONE reused descriptor (the NavSphere
    // ticker paints at its own 10 Hz), and the panel's write-on-change gate (html cache + ≤4 Hz cap) bounds DOM writes.
    if (this._mini) {
      const cp = ctx.cameraPos, sp = ctx.shipPos || this._lastShipPos;
      const distU = (cp && sp) ? Math.hypot(cp.x - sp.x, cp.y - sp.y, cp.z - sp.z) : null;
      if (floor3ShowsBall(distU)) this._mini.mount(); else this._mini.unmount();
      this._mini.update({ cluster: this._cluster, selected: this.getSelectedInsertion() });
    }
    if (this._panel && this._panel.refresh) {
      this._panel.refresh({
        cluster: this._cluster,
        candidates: this._plan ? this._plan.candidates : null,
        selectedIndex: this.getSelectedIndex(),
        approach: this._approachCommit,
      });
    }
    return frame;
  }

  /**
   * Dispatch the PROX NET Space verb (FloorContract.byId(3).spaceVerb 'approach'): commits the SELECTED arrival point
   * against the aimed cluster and hands (cluster, arrivalPoint) to the injected sink (production: AutopilotSystem.engageCluster).
   * The verb decision itself arrives via LadderController's _dispatchVerb.
   * @returns {{cluster:object, arrivalPoint:object|null}|null} null when nothing is aimed
   */
  approach() {
    if (!this._active) this.refresh();
    const cluster = (typeof this._getFocusedCluster === 'function')
      ? (this._getFocusedCluster() || null)
      : null;
    if (!cluster) return null;
    if (!this._plan || this._plan.clusterId !== cluster.id) this.refresh();
    const arrivalPoint = this.getSelectedInsertion();
    if (typeof this._onApproach === 'function') this._onApproach(cluster, arrivalPoint);
    // Remember the commitment for the context panel's autopilot state line (cleared by refresh() when the aim changes) and
    // surface it immediately: the readout doubles as the "approach committed" cue.
    if (arrivalPoint) {
      this._markPicked();
      this._approachCommit = { clusterId: cluster.id, zone: arrivalPoint.zone };
      if (this._panel && this._panel.refresh) {
        this._panel.refresh({
          cluster: this._cluster,
          candidates: this._plan ? this._plan.candidates : null,
          selectedIndex: this.getSelectedIndex(),
          approach: this._approachCommit,
        });
      }
    }
    return { cluster, arrivalPoint };
  }

  /** Tear down the owned view (the shared NavSphere is only unmounted). */
  dispose() {
    if (this._overlay.dispose) this._overlay.dispose();
    if (this._mini) this._mini.unmount();
    if (this._panel && this._panel.dispose) this._panel.dispose();
  }
}

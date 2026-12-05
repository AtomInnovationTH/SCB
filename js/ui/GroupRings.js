/**
 * GroupRings.js — which orbit rings a lit group of the floor 4 globe draws (Sky 48 lane B, task B2; DECISIONS §122 row 3 "with orbit rings").
 *
 * Pure: no THREE, no DOM. `ringRule` looks at a group's members (inclination, node, eccentricity, size at ONE time) and says either
 *   - "planes": the group sits in a few orbit planes (GPS 6, GLONASS 3, Galileo 3, BeiDou 5, Iridium 6 on the 2026-11-30 data): one ring per plane; or
 *   - "spread": there is no such plane (Starlink, spy satellites, the break-up clouds): one pair of turn-back circles (the latitudes the group
 *     never goes beyond, north and south, at the band's mean height) for each inclination band that holds at least a tenth of the group.
 * The numbers were found with the probe `tmp/sky47/rule.mjs` on the real catalogue (single-link clustering by inclination and node). The
 * nodes of all members must be taken at the SAME time (the sky's time now): the J2 drift moves Starlink 53° by about 4.7°/day against GPS's
 * 0.04°/day, so epoch nodes cluster wrongly. The layer runs this once per set (never per frame) and caches the answer.
 *
 * @module ui/GroupRings
 */

import { GP_HEIGHT_RADIUS_KM } from '../systems/SkyPropagator.js';

/**
 * The rule's numbers (the probe's BASE with the node tolerance 5°, coordinator 2026-11-30):
 * `incTol` / `raanTol` single-link gaps (deg) between members of one cluster; a plane holds at least max(`minAbs`, ceil(`minFrac` x rows)) members,
 * a node span of at most `spanMax` deg and a mean eccentricity of at most `eMax`; at most `cap` planes, largest first; the group is "spread" when
 * no cluster qualifies or clusters wider than `spanMax` hold over `spreadHalf` of the rows; a spread group draws a circle pair for each of at most
 * `bandCap` inclination bands holding at least `bandFrac` of the rows.
 */
export const RING_RULE = Object.freeze({ incTol: 1.5, raanTol: 5, minAbs: 3, minFrac: 0.04, spanMax: 30, eMax: 0.05, cap: 8, spreadHalf: 0.5, bandFrac: 0.10, bandCap: 3 });

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
/** A retrograde inclination's turn-back latitude: 98.7° turns back at 81.3°. */
const fold = (inc) => (inc > 90 ? 180 - inc : inc);

/** Split members into inclination bands (single link, `incTol`), then each band into node groups (single link `raanTol`, wrapping at 360). */
function cluster(list, incTol, raanTol) {
  const s = [...list].sort((a, b) => a.incDeg - b.incDeg);
  const bands = [];
  let cur = [];
  for (const o of s) {
    if (cur.length && o.incDeg - cur[cur.length - 1].incDeg > incTol) { bands.push(cur); cur = []; }
    cur.push(o);
  }
  if (cur.length) bands.push(cur);
  const out = [];
  for (const b of bands) {
    const r = [...b].sort((x, y) => x.raanDeg - y.raanDeg);
    const groups = [];
    let g = [];
    for (const o of r) {
      if (g.length && o.raanDeg - g[g.length - 1].raanDeg > raanTol) { groups.push(g); g = []; }
      g.push(o);
    }
    if (g.length) groups.push(g);
    if (groups.length > 1) {
      const last = groups[groups.length - 1], first = groups[0];
      if (first[0].raanDeg + 360 - last[last.length - 1].raanDeg <= raanTol) { groups[0] = last.concat(first); groups.pop(); }
    }
    out.push(...groups);
  }
  return out;
}

/** The node values sorted, and the largest circular gap (index of the value that starts the smallest arc holding them all). */
function arc(c) {
  const r = c.map((o) => o.raanDeg).sort((a, b) => a - b);
  let maxGap = r[0] + 360 - r[r.length - 1], at = 0;
  for (let i = 1; i < r.length; i++) if (r[i] - r[i - 1] > maxGap) { maxGap = r[i] - r[i - 1]; at = i; }
  return { r, maxGap, at };
}

/** Degrees of the smallest arc holding every node of the cluster (360 - the largest circular gap). */
function span(c) {
  if (c.length < 2) return 0;
  return 360 - arc(c).maxGap;
}

/** The middle of that arc, deg in [0, 360). */
function arcCentre(c) {
  const { r, maxGap, at } = arc(c);
  return (r[at] + (360 - maxGap) / 2) % 360;
}

/**
 * The ring rule.
 * @param {Array<{incDeg:number, raanDeg:number, e:number, aKm:number, dRaanDegS?:number}>} members one per row, the node at ONE time (`dRaanDegS`, the
 *   node's drift in deg per second, is only averaged into each plane's `driftDegS` so a caller can advance the plane later)
 * @param {typeof RING_RULE} [rule]
 * @returns {{spread:boolean, planes:Array<{incDeg:number, raanDeg:number, aKm:number, n:number, driftDegS:number, e:number}>, circles:Array<{latDeg:number, heightKm:number, n:number, incDeg:number, e:number}>}}
 *   `planes` largest first (empty when `spread`); `circles` one per inclination band (draw it at +lat and -lat), largest first (empty unless `spread`)
 */
export function ringRule(members, rule = RING_RULE) {
  const N = members.length;
  if (N === 0) return { spread: true, planes: [], circles: [] };
  const P = { ...RING_RULE, ...rule };
  const cl = cluster(members, P.incTol, P.raanTol);
  const minN = Math.max(P.minAbs, Math.ceil(P.minFrac * N));
  const info = cl.map((c) => ({ c, n: c.length, span: span(c), e: mean(c.map((o) => o.e)) }));
  const planes = info.filter((x) => x.n >= minN && x.span <= P.spanMax && x.e <= P.eMax).sort((a, b) => b.n - a.n);
  const wide = info.filter((x) => x.span > P.spanMax).reduce((a, x) => a + x.n, 0);
  const spread = planes.length === 0 || wide > P.spreadHalf * N;
  if (!spread) {
    return {
      spread: false,
      planes: planes.slice(0, P.cap).map((x) => ({
        incDeg: mean(x.c.map((o) => o.incDeg)), raanDeg: arcCentre(x.c), aKm: mean(x.c.map((o) => o.aKm)), n: x.n,
        driftDegS: mean(x.c.map((o) => o.dRaanDegS || 0)), e: x.e,
      })),
      circles: [],
    };
  }
  const s = [...members].sort((a, b) => a.incDeg - b.incDeg);
  const bands = [];
  let cur = [];
  for (const o of s) {
    if (cur.length && o.incDeg - cur[cur.length - 1].incDeg > P.incTol) { bands.push(cur); cur = []; }
    cur.push(o);
  }
  if (cur.length) bands.push(cur);
  const keep = bands.filter((b) => b.length >= P.bandFrac * N).sort((a, b) => b.length - a.length).slice(0, P.bandCap);
  return {
    spread: true,
    planes: [],
    circles: keep.map((b) => ({
      latDeg: fold(mean(b.map((o) => o.incDeg))), heightKm: mean(b.map((o) => o.aKm)) - GP_HEIGHT_RADIUS_KM, n: b.length,
      incDeg: mean(b.map((o) => o.incDeg)), e: mean(b.map((o) => o.e)),   // the true tilt and the mean eccentricity: RingFacts tells the band's class by them (Sky 57 B6)
    })),
  };
}

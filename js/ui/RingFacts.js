/**
 * RingFacts.js — the words for an orbit ring on floor 4 (Sky 57 B6, owner 12-04: "I don't know what the rings are"; plan C12).
 *
 * Pure: no THREE, no DOM. A ring the layer draws (GroupRings: a plane of a group, or a turn-back circle) is named by two lines:
 *   1. its OWN numbers, computed, nothing invented: the group's name, the height (the ring's semi-major axis a minus Earth's radius 6,378 km), the tilt
 *      and the time for one orbit by Kepler (T = 2 pi sqrt(a^3 / mu), mu = 398,600.4418 km^3/s^2);
 *   2. one fixed sentence for the ring's class (GEO, navigation, sun-synchronous, polar, Molniya-like, low orbit), or, for a turn-back circle, the
 *      sentence about what the circle is. Every sentence has a `source` key; the key names the line of docs/research/2026-12-ring-facts.md that carries
 *      the fact and its URL (test-RingFacts reads that file and finds every key in it). A fact the research could not open is marked "unchecked" there.
 * The classes are told apart by height, tilt and eccentricity, the same three numbers the ring carries; a ring that fits none gets line 1 only.
 *
 * @module ui/RingFacts
 */

import { GP_HEIGHT_RADIUS_KM } from '../systems/SkyPropagator.js';

/** Earth's gravitational parameter, km^3/s^2 (the standard value; the period is Kepler's, not a quoted figure). */
const MU_KM3_S2 = 398600.4418;
/** Under this tilt (deg) a ring at GEO height counts as geostationary; a larger tilt is a tilted 24-hour orbit. */
const GEO_TILT_MAX_DEG = 5;
/** The longest a line may be, characters (the label is a small box; `test-RingFacts` holds every line to it). */
export const RING_LINE_MAX = 80;
/** The longest a group's name is in line 1, characters (a long box name is cut with an ellipsis). */
const NAME_MAX = 26;

/**
 * The band classes: `test(h, inc, e)` (height km above the equatorial radius, tilt deg, eccentricity) in order, the first that fits wins; `sentence`
 * is the fixed line 2; `source` the key of docs/research/2026-12-ring-facts.md.
 * @type {ReadonlyArray<{key:string, test:function(number,number,number):boolean, sentence:string, source:string}>}
 */
export const RING_CLASSES = Object.freeze([
  // Molniya: 63.4 deg tilt, 12 h, a long loop that spends its time over high latitudes (NASA catalog of Earth satellite orbits).
  { key: 'molniya', test: (h, inc, e) => e >= 0.3 && inc >= 60 && inc <= 67, sentence: 'Molniya-like: 63.4\u00b0 tilt, 12 h loop that lingers over high latitudes.', source: 'molniya' },
  // GEO: 35,786 km above the equator, 0 deg tilt, one sidereal day (Wikipedia, Geostationary orbit). Only a small tilt hangs over one spot (review Sky 60:
  // BeiDou has a 35,800 km plane tilted 54.9 deg).
  { key: 'geo', test: (h, inc) => h >= 34500 && h <= 37500 && inc < GEO_TILT_MAX_DEG, sentence: 'Geostationary band: one lap a day over the equator, so it hangs over one spot.', source: 'geo' },
  // The same height with a real tilt: one lap a day, a figure-eight ground track (Wikipedia, Geosynchronous orbit).
  { key: 'geosync', test: (h) => h >= 34500 && h <= 37500, sentence: 'Tilted 24-hour orbit: one lap a day, tracing a figure-eight on the ground.', source: 'geosync' },
  // Navigation: GPS 20,200 km 55 deg, GLONASS 19,100 km 64.8 deg, Galileo 23,222 km 56 deg, BeiDou about 21,500 km 55 deg (ESA Navipedia, GLONASS-IAC).
  { key: 'navigation', test: (h, inc) => h >= 18000 && h <= 25000 && inc >= 50 && inc <= 66, sentence: 'Navigation band: GPS, GLONASS, Galileo and BeiDou fly 19,000-23,500 km up.', source: 'navigation' },
  // Sun-synchronous: about 600-800 km, about 98 deg, the plane turns about 1 deg a day: same local solar time (Wikipedia, Sun-synchronous orbit).
  { key: 'sunsync', test: (h, inc) => h >= 500 && h <= 1000 && inc >= 96 && inc <= 101, sentence: 'Sun-synchronous: the plane turns 1\u00b0 a day, so it passes at the same local time.', source: 'sunsync' },
  // Polar: a tilt near 90 deg passes above or nearly above both poles on each revolution (Wikipedia, Polar orbit; Iridium 86.4 deg, 780 km, eoPortal).
  { key: 'polar', test: (h, inc) => h < 2000 && inc >= 80 && inc <= 100, sentence: 'Near-polar low orbit: each lap passes near both poles.', source: 'polar' },
  // Low Earth orbit: up to 2,000 km; the ISS flies at 51.6 deg, 413-423 km, 92.9 min (Wikipedia, Low Earth orbit and ISS).
  { key: 'low', test: (h) => h < 2000, sentence: 'Low orbit, under 2,000 km. The ISS flies at 51.6\u00b0, one lap in 93 min.', source: 'low' },
]);

/** The line 2 of a turn-back circle (what the circle is: from how GroupRings.ringRule builds it; no outside fact). */
export const TURNBACK = Object.freeze({ key: 'turnback', sentence: 'Turn-back circle: the group never flies farther north or south than this.', source: 'turnback' });

/** @param {number} aKm semi-major axis @returns {number} seconds per orbit (Kepler) */
export function keplerPeriodS(aKm) {
  return 2 * Math.PI * Math.sqrt((aKm * aKm * aKm) / MU_KM3_S2);
}

/** "about 12 h" from 3 h up (whole hours), else "93 min". @param {number} s seconds */
export function fmtPeriod(s) {
  const min = s / 60;
  return min >= 180 ? `about ${Math.round(min / 60)} h` : `${Math.round(min)} min`;
}

const nf = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** "about 20,200 km": to 100 km from 2,000 km up, to 10 km below. @param {number} km */
export function fmtHeight(km) {
  const step = km >= 2000 ? 100 : 10;
  return `${nf(Math.round(km / step) * step)} km`;
}
/** A tilt in degrees, one decimal only when it is not whole: 55, 53.2. @param {number} deg */
export function fmtTilt(deg) {
  const r = Math.round(deg * 10) / 10;
  return `${Number.isInteger(r) ? r : r.toFixed(1)}\u00b0`;
}

/**
 * The class of a ring, or null.
 * @param {{aKm?:number, radiusKm?:number, incDeg?:number, latDeg?:number, e?:number}} ring
 * @returns {string|null} a RING_CLASSES key
 */
export function ringClass(ring) {
  const a = Number.isFinite(ring.aKm) ? ring.aKm : ring.radiusKm;
  if (!Number.isFinite(a)) return null;
  const h = a - GP_HEIGHT_RADIUS_KM;
  const inc = Number.isFinite(ring.incDeg) ? ring.incDeg : Math.abs(ring.latDeg || 0);
  const e = Number.isFinite(ring.e) ? ring.e : 0;
  const c = RING_CLASSES.find((k) => k.test(h, inc, e));
  return c ? c.key : null;
}

/**
 * Line 1 of a ring: its group's name and its own numbers. A plane: "GPS: 20,200 km up, 55° tilt, about 12 h a lap". A turn-back circle: "Starlink 53°:
 * turns back at 53°, about 550 km up, 96 min a lap".
 * @param {{type:'plane'|'circle', groupLabel?:string, aKm?:number, incDeg?:number, latDeg?:number, radiusKm?:number}} ring
 * @returns {string}
 */
export function ringLine(ring) {
  const a = Number.isFinite(ring.aKm) ? ring.aKm : ring.radiusKm;
  const name = String(ring.groupLabel || 'Orbit');
  const label = name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1).trimEnd()}\u2026` : name;
  const up = `${fmtHeight(a - GP_HEIGHT_RADIUS_KM)} up`;
  const lap = `${fmtPeriod(keplerPeriodS(a))} a lap`;
  if (ring.type === 'circle') return `${label}: turns back at ${fmtTilt(Math.abs(ring.latDeg || 0))}, ${up}, ${lap}`;
  return `${label}: ${up}, ${fmtTilt(ring.incDeg || 0)} tilt, ${lap}`;
}

/**
 * Line 2 of a ring: the sentence of its class (a turn-back circle: what the circle is), or '' when the ring fits no class.
 * @param {object} ring @returns {string}
 */
export function ringSentence(ring) {
  if (ring.type === 'circle') return TURNBACK.sentence;
  const key = ringClass(ring);
  const c = key ? RING_CLASSES.find((k) => k.key === key) : null;
  return c ? c.sentence : '';
}

/**
 * The text a ring's label shows: line 1, a new line, line 2 (just line 1 when the ring fits no class).
 * @param {object} ring @returns {string}
 */
export function ringText(ring) {
  const s = ringSentence(ring);
  return s ? `${ringLine(ring)}\n${s}` : ringLine(ring);
}

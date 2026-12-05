/**
 * HighlightItems.js — the three lists of the Highlight menu on the floor 4 globe (Sky 23, lane H3; DECISIONS §95;
 * docs/research/2026-11-floor4-highlight.md §3). Pure: no DOM, no scene. Built from `layer.catalogue()` (data/sky.json) and
 * `layer.highlights()` (data/highlights.json); RealSkyCard draws them and hands `toHighlight(item)` to `layer.setHighlight`.
 *
 *   Famous             the hand list of data/highlights.json, one object or group a row, its plain line beside the name; a group has its own colour, a station one name;
 *   Country            the country picked in the dropdown in its header (Sky 34 E; default the menu language's country, else United States;
 *                      flag -> GCAT State codes): its working, dead, "satellite" and unknown objects, Starlink left out, listed by kind with the
 *                      biggest named; the "Also light" buttons Stages and Debris add those kinds;
 *   Heaviest           every object over 1,000 kg of every kind the key shows now (working included, any height; a kind unticked in the key is
 *                      left out; Sky 34 E, not SkyLook's `isHeavyRow`): all of them lit, the heaviest 25 listed grouped by family.
 *   Families           Navigation, Weather, Internet fleets (the catalogue's `fam` column), People on board (data/highlights.json
 *                      `crew`): working ones lit first, the "Also light" button Dead adds the rest (Sky 33, DECISIONS §105 rows 1-3; Sky 42 §114 row 4).
 *                      Spy satellites are no family since 12-01 (owner, §126 row 3): every one is marked military, so the "military" box rings them.
 *
 * Sky 44 (DECISIONS §116): every item here sets `litLook` (the layer draws its dots bigger and brighter and the rest dimmer); a named group of a family or
 * of Famous has a cool colour of its own (GROUP_COLOURS) and no name on a satellite; a station is named once ("ISS", "Tiangong").
 *
 * Nothing here is made up: names, masses and owners are the catalogue's; a row with no mass says nothing about mass.
 *
 * @module ui/HighlightItems
 */

import { HEAVY_KG } from './SkyLook.js';
import { classifyStarlink, launchedBy, STARLINK_PLANS, PLAN_STATUS_WORDS, OTHER_COLOR, YEAR_MAX, turnBackLatDeg } from '../systems/StarlinkLayers.js';

export const ID_FAMOUS = 'menu-famous';
export const ID_COUNTRY = 'menu-country';
export const ID_HEAVY = 'menu-heavy';
/** The ids of the three items, in menu order (the five Families and the seven Starlink layers come after them: FAMILY_IDS, STARLINK_IDS). */
export const ITEM_IDS = [ID_FAMOUS, ID_COUNTRY, ID_HEAVY];
/** True for an id that is one of this menu's items, a family or a Starlink layer included (another item's highlight is not the menu's to list). */
export const isMenuId = (id) => ITEM_IDS.includes(id) || FAMILY_IDS.includes(id) || STARLINK_IDS.includes(id);

/** The key's kind names by sky.json class number (RealSkyCard CLASS_NAMES, with 'starlink' for a working row named STARLINK). */
export const KIND_NAMES = ['debris', 'rocket stage', 'dead', 'working', 'satellite', 'unknown'];
export const kindNameOf = (row, clsAt) => (isStarlink(row) ? 'starlink' : KIND_NAMES[row[clsAt]]);

/** How many heavy objects the list shows (grouped by family into a few rows; all of them are lit). */
export const HEAVY_LIST_TOP = 25;
/** At most this many names go to the layer for a country (it draws 8 on a mouse, 6 on touch). */
export const COUNTRY_NAMES_MAX = 12;

// sky.json class numbers (scripts/skyPack.mjs CLS) and the Starlink rule (RealSkyCard.isStarlinkRow: class working + a name starting with STARLINK;
// copied here because RealSkyCard imports this module; a test pins the two equal).
const CLS_DEBRIS = 0, CLS_STAGE = 1, CLS_DEAD = 2, CLS_WORKING = 3, CLS_SATELLITE = 4, CLS_UNKNOWN = 5;
export const isStarlink = (row) => !!row && row[2] === CLS_WORKING && /^STARLINK/i.test(String(row[1]));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** A whole number as the panel prints it: no comma under 10,000 ("1527 working sats"; owner 2026-11-27, DECISIONS §113), a comma from 10,000 on ("11,185"). */
export const fmtInt = (v) => { const n = Math.round(v); return Math.abs(n) < 10000 ? String(n) : n.toLocaleString('en-US'); };

/** "17 Nov 2026" (UTC) from an ISO string, or ''. */
export function snapshotDate(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Column numbers of the fields this module reads (by name from the catalogue's header, so a column that moves is still found). */
export function columns(cat) {
  const f = cat.fields || [];
  const at = (n, d) => { const i = f.indexOf(n); return i >= 0 ? i : d; };
  return { norad: at('norad', 0), name: at('name', 1), cls: at('cls', 2), lenM: at('lenM', 3), massKg: at('massKg', 6), state: f.indexOf('state') };
}

const _byNoradCache = new WeakMap();
/** Map norad -> row for a catalogue (kept per rows array). */
export function byNorad(cat) {
  let m = _byNoradCache.get(cat.rows);
  if (!m) { m = new Map(); for (const r of cat.rows) m.set(r[0], r); _byNoradCache.set(cat.rows, m); }
  return m;
}

/** The date line of every list (the header's hover; Sky 34 F): "as of 17 Nov 2026". */
export const creditLine = (cat) => { const d = snapshotDate(cat && cat.snapshotUtc); return d ? `as of ${d}` : ''; };

/**
 * The short name a globe label uses for a Famous row: the entry's own `short` (data/highlights.json) when it has one, else up to a comma or a
 * bracket ("Tiangong, China's station" -> "Tiangong"); the ISS has its usual short form either way.
 * @param {string} id @param {string} label @param {string} [short] the entry's `short` field
 */
export function shortName(id, label, short) {
  if (typeof short === 'string' && short.trim()) return short.trim();
  if (id === 'iss') return 'ISS';
  return String(label).split(/,| \(/)[0].trim();
}

/** The Famous entry that lists a NORAD number, or null. @param {{famous?:Array}|null} hl */
export function famousEntryOf(hl, norad) {
  if (!hl || !Array.isArray(hl.famous)) return null;
  return hl.famous.find((f) => Array.isArray(f.norads) && f.norads.includes(norad)) || null;
}

/**
 * The story line for the tap card: the Famous entry's `line` alone (Sky 34 F: the card's title is the entry's short name, so the line no longer
 * starts with it). '' when the object is not in the Famous list.
 * @param {{famous?:Array}|null} hl @param {number} norad @param {string} [catName] unused, kept for callers
 */
export function famousStory(hl, norad, catName) {
  const f = famousEntryOf(hl, norad);
  return f && f.line ? f.line : '';
}

/**
 * The card's title for a Famous object: the entry's own `short` field (data/highlights.json, e.g. "ISS", "Hubble"), or '' when the object is not
 * in the list or its entry has no `short` (the catalogue name then stays the title).
 * @param {{famous?:Array}|null} hl @param {number} norad
 */
export function famousShort(hl, norad) {
  const f = famousEntryOf(hl, norad);
  return f && typeof f.short === 'string' && f.short.trim() ? f.short.trim() : '';
}

/** The name the Highlight lists and the tap card give a catalogue row: data/highlights.json `names` (e.g. 58016 "T2V" -> "THEOS-2"), else the catalogue's own. */
export function displayName(hl, norad, name) {
  const n = hl && hl.names && hl.names[String(norad)];
  return n && typeof n.name === 'string' && n.name ? n.name : String(name);
}

/** The first of `norads` that the catalogue has, or null. */
function firstIn(cat, norads) {
  const m = byNorad(cat);
  for (const n of norads) if (m.has(n)) return n;
  return null;
}

/**
 * The colours of a Highlight item's named groups (Sky 44, owner 2026-11-28, DECISIONS §116 row 2): cool only (a warm dot means removable), in row
 * order; a sixth group reuses from the start. A group's colour is on its dots and rings and on the swatch beside its name in the panel list.
 */
export const GROUP_COLOURS = ['#5fd7c8', '#9aa6ff', '#d2b3ff', '#8fe39a', '#7fc8ff'];
export const groupColour = (i) => GROUP_COLOURS[((i % GROUP_COLOURS.length) + GROUP_COLOURS.length) % GROUP_COLOURS.length];

/** The key kinds a group colour may paint (the layer reads `groupKinds`): a family's working and no-status satellites (a dead one added with "Dead" keeps its warm colour). */
export const FAMILY_GROUP_KINDS = ['working', 'satellite'];
export const FAMOUS_GROUP_KINDS = ['working', 'satellite', 'starlink'];

/**
 * The space stations of the Famous list (data/highlights.json `crew.stations`: ISS, Tiangong) by NORAD number: Map norad -> the station's plain name
 * ("ISS", "Tiangong"; Sky 44, DECISIONS §116 row 3: one name per station, never "ISS (ZARYA)"). Empty without `hl`.
 * @param {{famous?:Array, crew?:{stations?:string[]}}|null} hl
 * @returns {Map<number, string>}
 */
export function stationNames(hl) {
  const m = new Map();
  if (!hl || !hl.crew || !Array.isArray(hl.crew.stations) || !Array.isArray(hl.famous)) return m;
  for (const id of hl.crew.stations) {
    const f = hl.famous.find((x) => x.id === id);
    if (!f) continue;
    const name = shortName(f.id, f.label, f.short);
    for (const n of f.norads || []) m.set(n, name);
  }
  return m;
}

/**
 * Famous: one row per entry of data/highlights.json `famous`, in the file's order. A single object and a station are named on the globe (one name per
 * station); an entry of several objects that is not a station (GPS, the oldest Starlinks) is a group: its own cool colour, no name (Sky 44).
 * @param {{rows:Array[], fields:string[], snapshotUtc:string}} cat @param {{famous:Array}} hl
 */
export function buildFamous(cat, hl) {
  if (!cat || !hl || !Array.isArray(hl.famous)) return null;
  const norads = new Set(), names = new Map(), rows = [], groups = [];
  const stations = stationNames(hl);
  for (const f of hl.famous) {
    const ns = (f.norads || []).filter((n) => byNorad(cat).has(n));
    if (ns.length === 0) continue;
    for (const n of ns) norads.add(n);
    const short = shortName(f.id, f.label, f.short);
    const row = { key: f.id, label: f.label, short, sub: f.line || '', norads: ns, first: ns[0], count: ns.length };
    if (ns.length > 1 && !stations.has(ns[0])) {
      row.color = groupColour(groups.length);
      groups.push({ color: row.color, norads: ns });
    } else names.set(ns[0], short);
    rows.push(row);
  }
  if (rows.length === 0) return null;
  return {
    id: ID_FAMOUS, title: 'Famous', count: rows.length, header: `Famous \u00b7 ${rows.length}`, credit: creditLine(cat),
    honesty: '', rows, norads, names, litCount: norads.size, litLook: true, groups, groupKinds: FAMOUS_GROUP_KINDS,
  };
}

/** Kind words for the country list's rows (the card's own words for each kind). */
const COUNTRY_KINDS = [
  { cls: CLS_WORKING, one: 'working sat', many: 'working sats' },   // Sky 34 E (owner 11-25): "sat", not "satellite"
  { cls: CLS_DEAD, one: 'dead sat', many: 'dead sats' },
  { cls: CLS_SATELLITE, one: 'no-status sat', many: 'no-status sats' },   // Sky 34 H (owner 11-25): the key's "no status" kind, short
  { cls: CLS_UNKNOWN, one: 'unknown', many: 'unknown' },
];

/** The biggest first: mass (a row with none last), then length, then the lowest NORAD number. */
function biggestFirst(c) {
  return (a, b) => ((b[c.massKg] != null ? b[c.massKg] : -1) - (a[c.massKg] != null ? a[c.massKg] : -1))
    || ((b[c.lenM] != null ? b[c.lenM] : -1) - (a[c.lenM] != null ? a[c.lenM] : -1)) || (a[c.norad] - b[c.norad]);
}

/**
 * Choices the dropdown has besides data/highlights.json `countries` (flag -> { code, name }); `codes` = the GCAT State codes (data/sky.json `states`) it joins.
 * Russia: RU and SU (the Soviet Union). Europe: the agencies ESA (I-ESA), EUMETSAT (I-EUM), the EU (I-EU) and Eutelsat (I-EUT), and the European
 * countries' codes: F France, D Germany, UK, I Italy, E Spain, NL, P, B, L, CH, AT, DK, FI, GR, IE, N, S, PL, CZ, CSFR and CSSR (Czechoslovakia), HU, RO,
 * BG, HR, SI, SK, EE, LT, MC, ME, UA and BY (a code the data lacks counts for nothing; ESIB and BGN are left out: not sure which country they are).
 */
const EXTRA_CHOICES = {
  RUS: { codes: ['RU', 'SU'], name: 'Russia' },
  CHN: { codes: ['CN'], name: 'China' },
  EUR: { name: 'Europe', flagCode: 'I-EU', codes: ['I-ESA', 'I-EUM', 'I-EU', 'I-EUT', 'F', 'D', 'UK', 'I', 'E', 'NL', 'P', 'B', 'L', 'CH', 'AT', 'DK', 'FI', 'GR', 'IE', 'N', 'S', 'PL',
    'CZ', 'CSFR', 'CSSR', 'HU', 'RO', 'BG', 'HR', 'SI', 'SK', 'EE', 'LT', 'MC', 'ME', 'UA', 'BY'] },
};
/** The country boxes' first seven, in order (owner 2026-11-25; the order of §108 row 7); "Other" follows (Sky 57 B5). */
const CHOICE_FIRST = ['USA', 'RUS', 'CHN', 'EUR', 'JPN', 'IND', 'THA'];
/** The last country box: every State code the seven do not take (Sky 57 B5, owner 12-04: eight country rows; Spain, Brazil, Canada and South Korea ride here). */
export const OTHER_FLAG = 'OTH';
/** Spain's code is also one of Europe's: Other takes it too, so a Spanish-language player lights a box with Spain in it (Spain's 59 satellites are in both boxes). */
const OTHER_ALSO_CODES = ['E'];

/** The menu languages whose country was a row of its own and is inside Other now (Spanish -> Spain, Portuguese -> Brazil). */
const MOVED_TO_OTHER = ['ESP', 'BRA'];

/**
 * The country box a menu language's flag ('USA', 'ESP', 'BRA' ...) lights: its own, except Spain's and Brazil's, which are inside Other now (Sky 57 B5). An unknown
 * flag comes back as it is (the callers find no box for it and fall back as before).
 * @param {string|null|undefined} flag @returns {string|null|undefined}
 */
export function countryBoxFlag(flag) {
  return MOVED_TO_OTHER.includes(flag) ? OTHER_FLAG : flag;
}

/**
 * The country for a flag code ('USA', 'RUS', 'EUR', 'OTH' ...), or null: `{ code, codes, name, flagCode?, other? }` (`code` = the first of `codes`; `flagCode` = the State
 * code its flag is drawn from: Europe's is the EU's; Other has none). "Other" takes the catalogue (`cat`) to know its codes: without one it names itself and has no codes.
 * @param {object|null} hl @param {string} flag @param {{states?:string[]}} [cat]
 */
export function countryOf(hl, flag, cat) {
  if (flag === OTHER_FLAG) {
    const taken = new Set(CHOICE_FIRST.flatMap((f) => { const c = countryOf(hl, f); return c ? c.codes : []; }));
    const codes = [...new Set([...((cat && cat.states) || []).filter((k) => k && !taken.has(k)), ...OTHER_ALSO_CODES])];
    return { code: codes[0] || null, codes, name: 'Other', flagCode: null, other: true };
  }
  const c = hl && hl.countries && hl.countries[flag];
  if (c && c.code) return { code: c.code, codes: [c.code], name: c.name };
  const x = EXTRA_CHOICES[flag];
  return x ? { code: x.codes[0], codes: x.codes, name: x.name, ...(x.flagCode ? { flagCode: x.flagCode } : {}) } : null;
}

/** The country boxes: `[{ flag, name }]`: USA, Russia, China, Europe, Japan, India, Thailand, then Other (Sky 57 B5; Spain and Brazil are inside Other, no longer rows). */
export function countryChoices(hl) {
  const out = [], seen = new Set();
  const add = (flag) => { const c = countryOf(hl, flag); if (c && !seen.has(flag)) { seen.add(flag); out.push({ flag, name: c.name }); } };
  for (const f of CHOICE_FIRST) add(f);
  add(OTHER_FLAG);
  return out;
}

/**
 * The rows of one country: `{ sats: [rows of kinds working/dead/satellite/unknown, Starlink left out], stages: [...], debris: [...] }`, each biggest first.
 * @param {{rows:Array[], fields:string[], states:string[]}} cat @param {string|string[]} code the GCAT State code, or several (Russia = RU + SU)
 * @returns {{sats:Array[], stages:Array[], debris:Array[]}|null} null when the data has no State column or does not know the code
 */
export function countryRows(cat, code) {
  const c = columns(cat);
  const sis = new Set((Array.isArray(code) ? code : [code]).map((k) => (cat.states || []).indexOf(k)).filter((i) => i >= 0));
  if (c.state < 0 || sis.size === 0) return null;
  const out = { sats: [], stages: [], debris: [] };
  for (const r of cat.rows) {
    if (!sis.has(r[c.state])) continue;
    const k = r[c.cls];
    if (k === CLS_STAGE) out.stages.push(r);
    else if (k === CLS_DEBRIS) out.debris.push(r);
    else if (k === CLS_WORKING && isStarlink(r)) continue;
    else out.sats.push(r);
  }
  const cmp = biggestFirst(c);
  out.sats.sort(cmp); out.stages.sort(cmp); out.debris.sort(cmp);
  return out;
}

/**
 * Country: the country picked in the header's dropdown. `extras` = { stages, debris } add those kinds to what is lit (the card's "Also light:" buttons, item field `also`; Sky 42, §114 row 4).
 * @param {object} cat @param {object} hl @param {string} flag the choice's flag code ('USA', 'THA', 'RUS', 'EUR' ...; see `countryChoices`)
 * @param {{stages?:boolean, debris?:boolean}} [extras]
 */
export function buildCountry(cat, hl, flag, extras = {}) {
  const country = countryOf(hl, flag, cat);
  if (!cat || !country) return null;
  const r = countryRows(cat, country.codes);
  if (!r) return null;
  const c = columns(cat);
  const rows = [], names = new Map(), norads = new Set();
  const groups = COUNTRY_KINDS.map((k) => ({ k, list: r.sats.filter((x) => x[c.cls] === k.cls) })).filter((g) => g.list.length > 0);
  for (const { list } of groups) for (const x of list) norads.add(x[c.norad]);
  // names: the biggest of each kind first, then the second of each, so a few names cover every kind (the layer shows 8 on a mouse, 6 on touch)
  // a station is named once (Sky 44, §116 row 3: "ISS", "Tiangong"); its other pieces get no name and do not use up a place
  const stations = stationNames(hl), stationDone = new Set();
  const nameOf = (x) => stations.get(x[c.norad]) || displayName(hl, x[c.norad], x[c.name]);
  for (let rank = 0; names.size < COUNTRY_NAMES_MAX && groups.some((g) => g.list.length > rank); rank++) {
    for (const g of groups) {
      if (rank >= g.list.length || names.size >= COUNTRY_NAMES_MAX) continue;
      const x = g.list[rank], st = stations.get(x[c.norad]);
      if (st) { if (stationDone.has(st)) continue; stationDone.add(st); }
      names.set(x[c.norad], nameOf(x));
    }
  }
  for (const g of groups) {
    const big = g.list[0];
    const kg = big[c.massKg] != null ? ` (${fmtInt(big[c.massKg])} kg)` : '';
    // the catalogue has only some modules of a station, each with its own mass: a station piece is "a piece of the ISS", never the station's weight
    const bigName = stations.has(big[c.norad]) ? `a piece of the ${stations.get(big[c.norad])}` : nameOf(big);
    rows.push({
      key: `kind-${g.k.cls}`, label: `${fmtInt(g.list.length)} ${g.list.length === 1 ? g.k.one : g.k.many}`, sub: `biggest: ${bigName}${kg}`,
      norads: g.list.map((x) => x[c.norad]), first: big[c.norad], count: g.list.length,
    });
  }
  // "Also light:" buttons (owner 2026-11-28, DECISIONS §114 row 4), not list rows: Stages and Debris, only those the country has; the count is the hover
  const also = [];
  for (const [key, list, one, many, word] of [['stages', r.stages, 'stage', 'stages', 'Stages'], ['debris', r.debris, 'debris', 'debris', 'Debris']]) {
    if (list.length === 0) continue;
    const on = extras[key] === true;
    if (on) for (const x of list) norads.add(x[c.norad]);
    also.push({ key, word, on, hover: `${fmtInt(list.length)} ${list.length === 1 ? one : many}` });
  }
  return {
    id: ID_COUNTRY, title: 'Country', flag, choices: countryChoices(hl), count: norads.size, header: `${country.name} \u00b7 ${fmtInt(norads.size)}`, country, credit: creditLine(cat),
    honesty: '', rows, also, norads, names, litCount: norads.size, extras: { stages: extras.stages === true, debris: extras.debris === true }, litLook: true,
  };
}

/**
 * Rows over 1,000 kg of every kind the key shows (working included, any height), heaviest first (ties by NORAD number).
 * @param {object} cat @param {string[]} [hidden] the kinds unticked in the key (RealSkyCard CLASS_NAMES: 'working', 'dead', 'starlink' ...): left out
 */
export function heavyRows(cat, hidden = []) {
  const c = columns(cat);
  const off = new Set(hidden);
  return cat.rows.filter((r) => r[c.massKg] != null && r[c.massKg] > HEAVY_KG && !(off.size && off.has(kindNameOf(r, c.cls))))
    .sort((a, b) => (b[c.massKg] - a[c.massKg]) || (a[c.norad] - b[c.norad]));
}

/**
 * Heaviest: all heavy objects of the shown kinds lit; the list is the heaviest 25 grouped by family (the name), each row with its kg. A station's
 * pieces are ONE row named "ISS" or "Tiangong" (Sky 44, DECISIONS §116 row 3; needs `hl`) holding all its lit pieces, its hover "station, N pieces, the
 * heaviest X kg" (the catalogue has only some modules, so no line is the station's weight). Rows go heaviest first: a station by the sum of its pieces'
 * masses, any other row by its heaviest piece. An empty item (every kind unticked) is still an item:
 * the card rebuilds it when a tick changes.
 * @param {object} cat @param {string[]} [hidden] the kinds unticked in the key @param {object|null} [hl] data/highlights.json (the station names)
 */
export function buildHeaviest(cat, hidden = [], hl = null) {
  if (!cat) return null;
  const c = columns(cat);
  const heavy = heavyRows(cat, hidden);
  const norads = new Set(heavy.map((r) => r[c.norad]));
  const stations = stationNames(hl);
  const groups = [];
  for (const r of heavy.slice(0, HEAVY_LIST_TOP)) {
    const st = stations.get(r[c.norad]);
    const name = st || r[c.name];
    let g = groups.find((x) => x.name === name && !!x.station === !!st);
    if (!g) {
      g = { name, cls: r[c.cls], list: [], station: !!st };
      // a station row holds every piece of that station in the lit set, not only those in the top 25 (the hover counts them)
      if (st) g.list = heavy.filter((x) => stations.get(x[c.norad]) === st);
      groups.push(g);
    }
    if (!st) g.list.push(r);
  }
  // heaviest first: a station by the sum of its pieces' masses, any other row by its heaviest piece (ties: lower first NORAD); `list` is already heaviest first
  for (const g of groups) g.weight = g.station ? g.list.reduce((s, x) => s + x[c.massKg], 0) : g.list[0][c.massKg];
  groups.sort((a, b) => (b.weight - a.weight) || (a.list[0][c.norad] - b.list[0][c.norad]));
  const rows = [], names = new Map();
  for (const g of groups) {
    const hi = g.list[0][c.massKg];
    const kg = `${fmtInt(hi)} kg`;   // Sky 34 I (owner 11-25, no number ranges): the group's heaviest
    const kind = g.cls === CLS_STAGE ? 'stage' : g.cls === CLS_DEAD ? 'dead sat' : g.cls === CLS_DEBRIS ? 'debris' : g.cls === CLS_SATELLITE ? 'no-status sat' : g.cls === CLS_WORKING ? 'working sat' : 'object';   // Sky 32: "no report" is the key's word for this kind; Sky 34 E: "sat"
    const n = g.list.length;
    const kindMany = `${kind}s`;
    const label = g.station ? String(g.name) : n > 1 ? `${g.name} \u00d7 ${n}` : String(g.name);
    // a station's hover never gives one module's mass or a sum as the station's weight: the catalogue has only some of its modules
    rows.push({
      key: `heavy-${g.list[0][c.norad]}`, label, sub: g.station ? `station, ${n} ${n === 1 ? 'piece' : 'pieces'}, the heaviest ${kg}` : `${kg} \u00b7 ${n > 1 && kind !== 'debris' ? kindMany : kind}`,
      norads: g.list.map((x) => x[c.norad]), first: g.list[0][c.norad], count: n,
    });
    names.set(g.list[0][c.norad], label);
  }
  return {
    id: ID_HEAVY, title: 'Heaviest', count: heavy.length, header: `Heaviest \u00b7 ${fmtInt(heavy.length)} over ${fmtInt(HEAVY_KG)} kg`, credit: creditLine(cat),
    honesty: '', rows, norads, names, litCount: norads.size, litLook: true,
  };
}

/**
 * The menu's items, in order, each null-free (an item the data cannot give is left out): Famous, Country, Heaviest, then the
 * Families (`group: 'families'`; the card draws them under a "By mission" row).
 * @param {object|null} cat `layer.catalogue()` @param {object|null} hl `layer.highlights()` @param {string|null} flag the selected country's flag code
 * @param {{stages?:boolean, debris?:boolean}} [extras] the Country extras now on
 * @param {{joined?:boolean, famDead?:string|null, hidden?:string[], slYear?:number, slPlan?:string}} [opts] `joined` = the catalogue's working / dead status is trusted (default: the data's own
 *   `statusJoined`); `famDead` = the id of the family whose Dead button is on (the card keeps that state); `hidden` = the kinds unticked in the key (Heaviest leaves them out);
 *   `slYear` = the "Launched by" year of the Starlink layers (default the last, all of them); `slPlan` = the filing "Planned" draws (default the first)
 * @returns {Array<object>}
 */
export function buildItems(cat, hl, flag, extras, opts = {}) {
  if (!cat || !Array.isArray(cat.rows)) return [];
  const joined = typeof opts.joined === 'boolean' ? opts.joined : cat.statusJoined !== false;
  return [buildFamous(cat, hl), flag ? buildCountry(cat, hl, flag, extras) : null, buildHeaviest(cat, opts.hidden || [], hl), ...buildFamilies(cat, hl, { joined, famDead: opts.famDead || null }),
    ...buildStarlinkItems(cat, { slYear: opts.slYear, slPlan: opts.slPlan })].filter(Boolean);
}

/* ---------------------------------------------------------------- Families (Sky 33, DECISIONS §105 rows 1-3)
 * Four rows under "Families": Navigation, Weather, Internet fleets, People on board. A family lights its working satellites
 * first; its "Also light" button Dead adds the ones that stopped working or have no report. The code of each satellite is the catalogue's
 * `fam` column (scripts/skyPack.mjs `FAM`); People on board is the dated hand list in data/highlights.json `crew`. The Spy family (code 40) is gone
 * (owner 12-01, DECISIONS §126 row 3: "remove spy category, fold into military"): all 631 code-40 rows carry `mil` (measured 12-01), so "military" holds them. */

export const ID_FAM_NAV = 'fam-nav', ID_FAM_WEATHER = 'fam-weather', ID_FAM_NET = 'fam-net', ID_FAM_CREW = 'fam-crew';
/** The ids of the four family items, in menu order. */
export const FAMILY_IDS = [ID_FAM_NAV, ID_FAM_WEATHER, ID_FAM_NET, ID_FAM_CREW];

// Sky 34 F (owner 2026-11-25, "less wordy"): the hover says what a family is, then "as of <date>"; the old honesty sentences are gone (`honesty` stays '' on every item).
const COUNTRY_TOP = 3;

/** Plain names for the GCAT State codes the country rows can show (anything else is shown by its code); the Soviet Union rows count as Russia. */
const STATE_NAMES = {
  US: 'United States', CN: 'China', RU: 'Russia', SU: 'Russia', F: 'France', J: 'Japan', IN: 'India', UK: 'United Kingdom', D: 'Germany', I: 'Italy',
  KR: 'South Korea', TW: 'Taiwan', E: 'Spain', CA: 'Canada', 'I-EUM': 'EUMETSAT (Europe)', 'I-ESA': 'ESA (Europe)', SG: 'Singapore', TR: 'Turkey',
  MA: 'Morocco', EG: 'Egypt', DZ: 'Algeria', NL: 'Netherlands', P: 'Portugal', AU: 'Australia', UAE: 'United Arab Emirates', KP: 'North Korea',
};
const stateName = (code) => STATE_NAMES[code] || code;

/**
 * The object card's flag (owner 2026-11-28, DECISIONS §114 row 5; widened to every country by §122 row 5, 2026-11-30): every GCAT State code that is
 * a country. The flag is two Unicode regional-indicator letters (the system draws them; no picture files, and Windows shows the two letters instead).
 * The table is GCAT's own State -> ISO list (GCAT orgs table, planet4589.org/space/gcat/data/tables/orgs.html, read 2026-11-30): a code that differs
 * from its ISO letters is spelled out, the rest are their own two letters. The Soviet Union has no flag: it reads "USSR". Organisations (I-*), the
 * former Czechoslovakia (CSFR, CSSR), ESIB, any other code (and '' or a non-string) give null. The name is the English region name.
 */
const FLAG_ISO = {
  B: 'BE', BGN: 'BG', CYM: 'KY', D: 'DE', E: 'ES', F: 'FR', HKUK: 'HK', I: 'IT', J: 'JP', L: 'LU', N: 'NO', P: 'PT', S: 'SE', T: 'TH', UAE: 'AE', UK: 'GB',
};
const FLAG_SAME = ('AO AR AT AU AZ BD BG BH BM BO BR BW BY CA CH CL CN CO CZ DJ DK DZ EC EE EG FI GR HK HR HU ID IE IL IN IR JO KP KR KW KZ LA LT MA MC ME MN MU '
  + 'MX MY NG NL NP NZ PE PG PH PK PL QA RO RU RW SA SB SG SI SK TN TR TW UA US UY VE VN ZA').split(' ');
let regionNames = null;
/** @param {string} iso two letters @returns {string} the English name of the region, or the letters when the runtime has no name for it */
function regionName(iso) {
  try {
    regionNames = regionNames || new Intl.DisplayNames(['en'], { type: 'region' });
    return regionNames.of(iso) || iso;
  } catch (_) { return iso; }
}
/** @param {string} code a GCAT State code @returns {{text: string, name: string}|null} */
export function countryFlag(code) {
  if (typeof code !== 'string') return null;
  if (code === 'SU') return { text: 'USSR', name: 'Soviet Union' };
  if (code === 'I-EU') return { text: String.fromCodePoint(0x1F1EA, 0x1F1FA), name: 'European Union' };   // Europe's box (Sky 57 B5): the EU's flag, regional letters E+U (loose: 792 of Europe's are UK; Windows draws the letters "EU")
  const has = Object.prototype.hasOwnProperty;
  const iso = has.call(FLAG_ISO, code) ? FLAG_ISO[code] : (FLAG_SAME.includes(code) ? code : null);
  if (!iso) return null;
  return { text: String.fromCodePoint(...[...iso].map((ch) => 0x1F1E6 + ch.charCodeAt(0) - 65)), name: regionName(iso) };
}
/** The state codes that read as the same country (a row's `state` for the Soviet Union and for Russia). */
const stateKey = (code) => (code === 'SU' ? 'RU' : code);

/** The groups of a code family: the list rows. `codes` = the `fam` values it takes; `rows` = [fam code, label, note]; or `by: 'state'` (the top countries). */
export const FAMILY_DEFS = [
  { id: ID_FAM_NAV, title: 'Navigation', honesty: '',
    tag: 'Satellites that tell phones, ships and planes where they are: GPS (USA), GLONASS (Russia), Galileo (Europe), BeiDou (China).',
    rows: [[11, 'GPS', 'the US system'], [12, 'GLONASS', 'the Russian system'], [13, 'Galileo', 'the European system'], [14, 'BeiDou', 'the Chinese system'],
      [19, 'Other navigation', 'India, Japan and older systems']] },
  { id: ID_FAM_WEATHER, title: 'Weather', honesty: '', by: 'state', codes: [20],
    tag: 'Satellites that watch clouds, storms and the air for weather forecasts.' },
  { id: ID_FAM_NET, title: 'Internet', honesty: '',
    tag: 'Big fleets that carry internet and phone links from space: OneWeb, Kuiper, Qianfan, Guowang, Iridium. Starlink has its own box.',
    rows: [[31, 'OneWeb', 'a British fleet'], [32, 'Kuiper', 'Amazon\u2019s fleet'], [33, 'Qianfan', 'a Chinese fleet'], [34, 'Guowang', 'a Chinese fleet'], [35, 'Iridium', 'phone links']] },
];
for (const d of FAMILY_DEFS) if (!d.codes) d.codes = d.rows.map((r) => r[0]);

const _famCache = new WeakMap();
/** The catalogue's rows per `fam` code (kept per rows array): Map code -> rows in catalogue order. null when the data has no `fam` column. */
export function familyRows(cat) {
  let m = _famCache.get(cat.rows);
  if (m === undefined) {
    const fi = (cat.fields || []).indexOf('fam');
    if (fi < 0) m = null;
    else { m = new Map(); for (const r of cat.rows) { const k = r[fi]; if (k) { if (!m.has(k)) m.set(k, []); m.get(k).push(r); } } }
    _famCache.set(cat.rows, m);
  }
  return m;
}


/** One code family as an item, or null when none of its satellites is in the data. */
export function buildCodeFamily(cat, def, byCode, joined, dead) {
  const c = columns(cat);
  const members = [];
  for (const code of def.codes) for (const r of byCode.get(code) || []) members.push(r);
  if (members.length === 0) return null;
  members.sort((a, b) => a[c.norad] - b[c.norad]);
  // statuses not trusted: every member is lit and nothing is said about working; else the working ones, and Dead adds the rest
  const working = joined ? members.filter((r) => r[c.cls] === CLS_WORKING) : members;
  const rest = joined ? members.filter((r) => r[c.cls] !== CLS_WORKING) : [];
  const on = joined && rest.length > 0 && dead === true;
  const lit = on ? [...working, ...rest] : working;
  const names = new Map(), rows = [], groups = [];
  const isRest = new Set(rest.map((r) => r[c.norad]));
  /**
   * A list row for a group of lit rows: the working ones first, then the rest. `colorAt` = the group's place in the family's own order (not among the rows
   * that happen to be lit, so Dead and a country keep the colours); undefined = "Other ...": no colour. No name on the globe (Sky 44, §116 row 2).
   */
  const pushRow = (key, label, note, list, colorAt) => {
    if (list.length === 0) return;
    const ordered = [...list.filter((r) => !isRest.has(r[c.norad])), ...list.filter((r) => isRest.has(r[c.norad]))];
    // Sky 34 (owner 11-25, the 150 px panel): the count is in the hover, not the name
    const row = { key, label, sub: note ? `${note} \u00b7 ${fmtInt(ordered.length)}` : fmtInt(ordered.length), norads: ordered.map((r) => r[c.norad]), first: ordered[0][c.norad], count: ordered.length };
    if (colorAt !== undefined) { row.color = groupColour(colorAt); groups.push({ color: row.color, norads: row.norads }); }
    rows.push(row);
  };
  if (def.by === 'state') {
    // the top countries by their members (all of them, so the rows do not change with Dead), then "Other countries"
    const tally = new Map();
    for (const r of members) { const k = c.state >= 0 && r[c.state] >= 0 ? stateKey(cat.states[r[c.state]]) : ''; tally.set(k, (tally.get(k) || 0) + 1); }
    const top = [...tally.entries()].filter(([k]) => k !== '').sort((a, b) => (b[1] - a[1]) || stateName(a[0]).localeCompare(stateName(b[0]))).slice(0, COUNTRY_TOP).map(([k]) => k);
    const keyOf = (r) => (c.state >= 0 && r[c.state] >= 0 ? stateKey(cat.states[r[c.state]]) : '');
    top.forEach((k, i) => pushRow(`state-${k}`, stateName(k), k === 'RU' ? 'Russia, with the old Soviet Union' : `run by ${stateName(k)}`, lit.filter((r) => keyOf(r) === k), i));
    pushRow('state-other', 'Other countries', 'every other country, and those the catalogue does not name', lit.filter((r) => !top.includes(keyOf(r))));
  } else {
    const fi = (cat.fields || []).indexOf('fam');
    def.rows.forEach(([code, label, note], i) => pushRow(`fam-${code}`, label, note, lit.filter((r) => r[fi] === code), /^Other/.test(label) ? undefined : i));
  }
  // "Also light:" Dead (owner 2026-11-28, DECISIONS §114 row 4): a button above the list, not a list row; off, the hover says what it adds (§108 row 10)
  const also = [];
  if (joined && rest.length > 0) also.push({ key: 'dead', word: 'Dead', on, hover: on ? 'lit too (tap to take away)' : `adds ${fmtInt(rest.length)} dead or no-status sats` });
  const norads = new Set(lit.map((r) => r[c.norad]));
  return {
    id: def.id, title: def.title, group: 'families', family: true, count: working.length, all: members.length, joined,
    header: `${def.title} \u00b7 ${fmtInt(norads.size)} of ${fmtInt(members.length)} shown`, tag: def.tag, credit: creditLine(cat), honesty: def.honesty,
    rows, also, norads, names, litCount: norads.size, working: working.map((r) => r[c.norad]), rest: rest.map((r) => r[c.norad]), famDead: on,
    litLook: true, ...(groups.length > 0 ? { groups, groupKinds: FAMILY_GROUP_KINDS } : {}),
  };
}

/** People on board: the two stations (the module lists of the Famous entries data/highlights.json `crew.stations` names) and the crewed ships docked to them on the list's date. */
export function buildCrew(cat, hl) {
  const crew = hl && hl.crew;
  if (!crew || !Array.isArray(hl.famous)) return null;
  const m = byNorad(cat);
  const rows = [], names = new Map(), norads = new Set();
  let stations = 0, ships = 0;
  // This family counts craft, not catalogue pieces (a station is 3-6 pieces): a child reads "12" as 12 people. So the rows carry no count; the lit set is every piece.
  const push = (key, label, note, list) => {
    const have = list.filter((n) => m.has(n));
    if (have.length === 0) return false;
    for (const n of have) norads.add(n);
    rows.push({ key, label, sub: note, norads: have, first: have[0], count: have.length });
    names.set(have[0], label);
    return true;
  };
  for (const id of crew.stations || []) {
    const f = hl.famous.find((x) => x.id === id);
    if (f && push(`crew-${id}`, shortName(f.id, f.label, f.short), 'a station with people living on it', f.norads || [])) stations++;
  }
  for (const s of crew.ships || []) {
    if (s && Number.isFinite(s.norad) && push(`crew-${s.norad}`, s.label, `a crew ship docked to ${s.at || 'the station'}`, [s.norad])) ships++;
  }
  if (rows.length === 0) return null;
  const date = crew.date ? snapshotDate(`${crew.date}T12:00:00Z`) : '17 Nov 2026';
  const parts = [];
  if (stations) parts.push(`${stations} ${stations === 1 ? 'station' : 'stations'}`);
  if (ships) parts.push(`${ships} crew ${ships === 1 ? 'ship' : 'ships'}`);
  return {
    id: ID_FAM_CREW, title: 'People', group: 'families', family: true, noCount: true, count: norads.size, all: norads.size, joined: false,
    header: `People \u00b7 ${parts.join(', ')}`, tag: `The two space stations with people living on them, and the crew ships docked to them on ${date}.`,
    credit: creditLine(cat), honesty: '', rows, norads, names, litCount: norads.size, working: [...norads], rest: [], famDead: false, litLook: true,
  };
}

/**
 * The family items, in menu order, those with nothing in the data left out (the whole list is empty when the data has no `fam` column).
 * @param {object} cat @param {object|null} hl @param {{joined: boolean, famDead: string|null}} o
 */
export function buildFamilies(cat, hl, o) {
  const byCode = cat && Array.isArray(cat.rows) ? familyRows(cat) : null;
  if (!byCode) return [];
  const out = FAMILY_DEFS.map((d) => buildCodeFamily(cat, d, byCode, o.joined, o.famDead === d.id));
  out.push(buildCrew(cat, hl));   // People on board comes last
  return out.filter(Boolean);
}

/* ---------------------------------------------------------------- Starlink layers (Sky 37 lane M, DECISIONS §93 row 3, §110)
 * Seven rows under the key's Starlink row (Sky 42, §114 row 2; before, "Starlink layers" in the menu): All, 53°, 43°, 97°, 70°, Other, Planned. A layer lights its satellites in its own colour, with a thin ring at its
 * height (`rims`, drawn by StarlinkRims through the card's overlay); "Launched by <year>" keeps the ones launched by then that still fly; Planned lights
 * nothing and fades nothing: it draws one filing at a time (rings for approved shells, a band where only a height range is public). The items still
 * pass `showHidden`, but the card never leaves a Starlink item lit with the Starlink box unticked (Sky 42, §114 row 2: picking ticks the box,
 * unticking turns the item off). Names are the key's words only; the counts are the hover (§108 rows 3, 6, 11). */

export const ID_SL_ALL = 'sl-all', ID_SL_OTHER = 'sl-other', ID_SL_PLANNED = 'sl-planned';
/** The ids of the seven Starlink items, in menu order. */
export const STARLINK_IDS = [ID_SL_ALL, 'sl-53', 'sl-43', 'sl-97', 'sl-70', ID_SL_OTHER, ID_SL_PLANNED];
/** The colour of a planned ring or band: a pale neutral that is no layer's own colour. */
export const PLAN_COLOR = '#c9d6ef';

/** True when the catalogue has any Starlink row (no rows: no Starlink items). */
const hasStarlink = (cat) => cat.rows.some((r) => isStarlink(r));

/** A filing's hover on its list row (what, how many, status, date; never a height range, §108 row 11). */
function planHover(p) {
  return `${p.title} \u00b7 ${fmtInt(p.count)} satellites \u00b7 ${PLAN_STATUS_WORDS[p.status]} ${snapshotDate(`${p.date}T12:00:00Z`)}`;
}

/** The rims spec of a filing: a dashed ring per shell at the turn-back latitude of its tilt (no label), one band per band labelled with the filing's short name. */
function planRims(p) {
  return {
    rings: (p.shells || []).map((s) => ({ latDeg: turnBackLatDeg(s.tiltDeg), heightKm: s.heightKm, color: PLAN_COLOR, dashed: true, label: '' })),
    bands: (p.bands || []).map((b) => ({ loKm: b.loKm, hiKm: b.hiKm, color: PLAN_COLOR, label: p.short })),
  };
}

/**
 * The hover of the key's Starlink row (second line, after the kind's sentence): how big Starlink is, one number each, no ranges.
 * @param {{rows:Array[], snapshotUtc?:string}} cat @returns {string} '' when the catalogue has no Starlink row
 */
export function starlinkOpenerHover(cat) {
  if (!cat || !Array.isArray(cat.rows)) return '';
  const n = cat.rows.filter((r) => isStarlink(r)).length;
  if (n === 0) return '';
  const date = snapshotDate(cat.snapshotUtc);
  return `Starlink is ${fmtInt(n)} of the ${fmtInt(cat.rows.length)} objects. Layers differ by tilt more than by height.${date ? ` As of ${date}.` : ''}`;
}

/**
 * The seven Starlink items (none when the data has no Starlink row).
 * @param {{rows:Array[], fields:string[], snapshotUtc?:string}} cat
 * @param {{slYear?: number, slPlan?: string}} [o] `slYear` = "Launched by" (default the last year: all of them); `slPlan` = the filing Planned draws (default the first)
 * @returns {Array<object>}
 */
export function buildStarlinkItems(cat, o = {}) {
  if (!cat || !Array.isArray(cat.rows) || !hasStarlink(cat)) return [];
  const { layers, other, yearOf } = classifyStarlink(cat, isStarlink);
  const year = Number.isFinite(o.slYear) ? o.slYear : YEAR_MAX;
  const plan = STARLINK_PLANS.find((p) => p.id === o.slPlan) || STARLINK_PLANS[0];
  const credit = creditLine(cat);
  const total = layers.reduce((a, l) => a + l.norads.length, 0) + other.length;
  const lit = (list) => launchedBy(list, yearOf, year);
  const mk = (id, title, headTitle, hover, count, groupsIn, rimLayers) => {
    const groups = groupsIn.map((g) => ({ color: g.color, norads: lit(g.norads) }));
    const norads = new Set(); for (const g of groups) for (const n of g.norads) norads.add(n);
    const byYear = year >= YEAR_MAX ? '' : `launched by ${year} \u00b7 `;
    return {
      id, title, headTitle, hover, group: 'starlink', yearControl: true, count, litCount: norads.size, header: `${headTitle} \u00b7 ${byYear}${fmtInt(norads.size)}`,
      rows: [], names: new Map(), credit, honesty: '', norads, groups, stage: 'globe', showHidden: true, slYear: year,
      rims: { rings: rimLayers.map((l) => ({ latDeg: l.latDeg, heightKm: l.heightKm, color: l.color, dashed: false, label: l.label })), bands: [] },
    };
  };
  const otherG = { color: OTHER_COLOR, norads: other };
  const items = [mk(ID_SL_ALL, 'All', 'Starlink all', fmtInt(total), total, [...layers, otherG], layers)];
  for (const l of layers) {
    const t = `${Math.round(l.tiltDeg)}\u00b0`;
    items.push(mk(l.id, t, `Starlink ${t}`, `${Math.round(l.heightKm)} km \u00b7 ${fmtInt(l.norads.length)}`, l.norads.length, [l], [l]));
  }
  items.push(mk(ID_SL_OTHER, 'Other', 'Starlink other', fmtInt(other.length), other.length, [otherG], []));
  items.push({
    id: ID_SL_PLANNED, title: 'Planned', headTitle: 'Starlink planned', hover: `${STARLINK_PLANS.length} filings`, group: 'starlink', yearControl: false, count: STARLINK_PLANS.length, litCount: 0,
    header: `Starlink planned \u00b7 ${plan.short}`, plan: plan.id, credit, honesty: '', names: new Map(), norads: new Set(), groups: [], fade: 0, stage: 'globe', showHidden: false, slYear: year,
    rows: STARLINK_PLANS.map((p) => ({ key: `plan-${p.id}`, plan: p.id, label: p.title, short: p.short, sub: planHover(p), norads: [], first: null, count: p.count })),
    rims: planRims(plan),
  });
  return items;
}

/** What `layer.setHighlight` takes for an item (the layer adds the fade, the rings and the names' boxes). Starlink items also pass their colour groups, fade, stage and `showHidden`; a Highlight menu item passes `litLook` (Sky 44: lit dots bigger and brighter, the rest dimmer) and, with groups, `groupKinds` (the key kinds a group colour paints). */
export function toHighlight(item) {
  const h = { id: item.id, label: item.header, norads: new Set(item.norads), names: new Map(item.names), honesty: item.honesty };
  if (item.groups) h.groups = item.groups;
  if (item.groupKinds) h.groupKinds = item.groupKinds;
  if (item.litLook) h.litLook = true;
  if (item.fade !== undefined) h.fade = item.fade;
  if (item.stage) h.stage = item.stage;
  if (item.showHidden) h.showHidden = true;
  return h;
}

/**
 * PanelBoxes.js — the colour boxes of the floor 4 globe panel (Sky 48 lane C; DECISIONS §122 rows 1-3). Pure: no DOM, no scene.
 *
 * `buildBoxes` turns the catalogue (`layer.catalogue()`, data/sky.json) and the hand lists (`layer.highlights()`, data/highlights.json) into one
 * list of boxes, in the panel's order, each a group of dots that can be lit in its own colour (plan I-2, tmp/plans/sky-1130-panel.md):
 *
 *   Starlink layers   sl-53 sl-43 sl-97 sl-70 sl-other sl-planned (fixed colours, their own rims, no orbit rings of their own);
 *   By mission        fam-nav/<row> fam-weather/<row> fam-net/<row> (one box per list row) and fam-crew (People); no Spy (in "military", §126 row 3);
 *   Break-ups         bu-<id>, one per `hl.breakups` entry (fixed warm colour);
 *   Country           country/<flag code> (USA, RUS, CHN, EUR, ...);
 *   Famous            famous, heavy.
 *
 * The plain boxes (a kind, military, "with dead ones", "with rocket stages", "with debris", range, details) are not boxes here: they are state
 * the caller passes in `opts` or keeps itself. Nothing is made up: names, masses and owners are the catalogue's, every list is the one the
 * Highlight menu used to build (HighlightItems).
 *
 * A box's fields (all arrays are plain arrays, ascending NORAD order only where the builder had one):
 *   id, part ('satellites'|'debris'|'country'|'famous'), path (opener ids from the top box down), label, hover, count, norads, kinds (the key kinds
 *   of its lit rows), colourKinds (the kinds its colour paints; a dead one in a family row keeps its warm colour, warm = removable, §78),
 *   names [[norad, label]], color (hex, null = takes a palette colour when ticked), flag ({text, name}|null), rims (StarlinkRims spec|null), rings
 *   (draw orbit rings), look ('lit'|'layer'), stage ('both'|'globe'), fade (0 only on Planned), inner (only Famous: [{color, norads}]), and the
 *   extras `noCount` (Planned: the number is filings, not dots), `year` (clouds), `leadName` (family rows: the words of the card's lead line).
 *
 * @module ui/PanelBoxes
 */

import {
  buildFamous, buildCountry, buildHeaviest, countryChoices, countryOf, countryFlag, buildStarlinkItems, PLAN_COLOR, columns, byNorad, kindNameOf, KIND_NAMES,
  FAMILY_DEFS, familyRows, buildCodeFamily, buildCrew, FAMILY_GROUP_KINDS, FAMOUS_GROUP_KINDS, fmtInt, snapshotDate, creditLine,
} from './HighlightItems.js';

/** The key's kinds in the card's own order (RealSkyCard CLASS_NAMES): a box lists its kinds in this order. */
export const KIND_ORDER = Object.freeze([...KIND_NAMES, 'starlink']);

/** The kinds a country, Famous, Heaviest or a family colour paints: the cool ones (a dead, stage or debris object keeps its own warm colour, §78). */
const COOL_KINDS = FAMILY_GROUP_KINDS;
const COOL_KINDS_STARLINK = FAMOUS_GROUP_KINDS;

/** The opener ids (plan I-2). */
export const OPENERS = Object.freeze(['satellites', 'starlink', 'by-mission', 'fam-nav', 'fam-weather', 'fam-net', 'debris', 'break-ups', 'country', 'famous', 'you']);

/** The kinds of lit rows of a norad list, in KIND_ORDER. */
function kindsOf(cat, norads) {
  const m = byNorad(cat), clsAt = columns(cat).cls, seen = new Set();
  for (const n of norads) { const r = m.get(n); if (r) seen.add(kindNameOf(r, clsAt)); }
  return KIND_ORDER.filter((k) => seen.has(k));
}

const namesOf = (map) => (map ? [...map.entries()] : []);

/** A box with every field set (callers give what differs from a plain "lit" box in the catalogue's part). */
function mk(cat, f) {
  const norads = f.norads;
  return {
    id: f.id, part: f.part, path: f.path, label: f.label, hover: f.hover || '', count: f.count !== undefined ? f.count : norads.length, norads,
    kinds: f.kinds || kindsOf(cat, norads), colourKinds: [...f.colourKinds], names: f.names || [], color: f.color || null, flag: f.flag || null,
    rims: f.rims || null, rings: f.rings !== false, look: f.look || 'lit', stage: f.stage || 'both',
    ...(f.fade !== undefined ? { fade: f.fade } : {}), ...(f.inner ? { inner: f.inner } : {}), ...(f.extra || {}),
  };
}

/**
 * The boxes of the whole panel for this catalogue.
 * @param {{rows:Array[], fields:string[], states?:string[], snapshotUtc?:string, statusJoined?:boolean}|null} cat `layer.catalogue()`
 * @param {object|null} hl `layer.highlights()` (data/highlights.json: famous, crew, countries, names, breakups)
 * @param {{hidden?:string[], slYear?:number, slPlan?:string, alsoDead?:boolean, alsoStages?:boolean, alsoDebris?:boolean}} [opts] `hidden` = the kinds unticked in the
 *   key (Heaviest lights the shown ones only, as before; all kinds when the shown ones hold none); `slYear`/`slPlan` = the Starlink "Launched by" year and the filing Planned draws; `alsoDead` = "with dead ones"
 *   (each family row also lights its dead and no-status satellites); `alsoStages`/`alsoDebris` = "with rocket stages"/"with debris" (each country also lights those)
 * @returns {Array<object>} [] without a catalogue
 */
export function buildBoxes(cat, hl, opts = {}) {
  if (!cat || !Array.isArray(cat.rows)) return [];
  const out = [];
  const joined = typeof opts.joined === 'boolean' ? opts.joined : cat.statusJoined !== false;
  const credit = creditLine(cat);

  // ---- Satellites > Starlink: the six layers (no "All": several layers can be lit at once now)
  for (const it of buildStarlinkItems(cat, { slYear: opts.slYear, slPlan: opts.slPlan })) {
    if (it.id === 'sl-all') continue;
    const planned = it.id === 'sl-planned';
    out.push(mk(cat, {
      id: it.id, part: 'satellites', path: ['satellites', 'starlink'], label: it.title, hover: it.hover, norads: [...it.norads],
      count: planned ? 0 : it.litCount, kinds: ['starlink'], colourKinds: ['starlink'],
      color: planned ? PLAN_COLOR : it.groups[0].color, rims: it.rims, rings: false, look: 'layer', stage: 'globe', ...(planned ? { fade: 0 } : {}),
      extra: planned ? { noCount: true } : {},
    }));
  }

  // ---- Satellites > By mission: one box per row of each family (working ones; "with dead ones" adds the rest)
  const byCode = familyRows(cat);
  if (byCode) {
    for (const def of FAMILY_DEFS) {
      const it = buildCodeFamily(cat, def, byCode, joined, opts.alsoDead === true);
      if (!it) continue;
      for (const row of it.rows) {
        const state = def.by === 'state';
        out.push(mk(cat, {
          id: `${def.id}/${row.key}`, part: 'satellites', path: ['satellites', 'by-mission', def.id], label: row.label, hover: row.sub, norads: [...row.norads],
          colourKinds: FAMILY_GROUP_KINDS,
          extra: { leadName: state ? `${row.label} ${def.title.toLowerCase()} satellites` : row.label },
        }));
      }
    }
    // People: one box, each craft named; the number is craft, not catalogue pieces (a child reads 12 pieces as 12 people)
    const crew = buildCrew(cat, hl);
    if (crew) {
      out.push(mk(cat, {
        id: 'fam-crew', part: 'satellites', path: ['satellites', 'by-mission'], label: crew.title, hover: crew.tag, norads: [...crew.norads], count: crew.rows.length,
        colourKinds: FAMILY_GROUP_KINDS, names: namesOf(crew.names),
      }));
    }
  }

  // ---- Debris > Break-ups: the clouds (data/highlights.json `breakups`, largest first; fixed warm colour)
  if (hl && Array.isArray(hl.breakups)) {
    const m = byNorad(cat);
    for (const b of hl.breakups) {
      if (!b || typeof b.id !== 'string') continue;
      const norads = (b.norads || []).filter((n) => m.has(n));
      if (norads.length === 0) continue;
      const when = b.date ? snapshotDate(`${b.date}T12:00:00Z`) : '';
      const line = String(b.line || '');
      const year = b.year !== undefined && b.year !== null ? b.year : (b.date ? Number(String(b.date).slice(0, 4)) : null);
      out.push(mk(cat, {
        id: `bu-${b.id}`, part: 'debris', path: ['debris', 'break-ups'], label: b.label, hover: when && !line.includes(when) ? `${line}${line ? ' \u00b7 ' : ''}${when}` : line,
        norads, kinds: ['debris'], colourKinds: ['debris'], color: b.color || null, extra: { year },
      }));
    }
  }

  // ---- Country: today's country lists as boxes, flag before the name (Europe has none, a group of countries)
  for (const ch of countryChoices(hl)) {
    const it = buildCountry(cat, hl, ch.flag, { stages: opts.alsoStages === true, debris: opts.alsoDebris === true });
    if (!it) continue;
    const country = countryOf(hl, ch.flag, cat);
    out.push(mk(cat, {
      id: `country/${ch.flag}`, part: 'country', path: ['country'], label: ch.name, norads: [...it.norads], names: namesOf(it.names),
      hover: `${ch.name}: ${it.rows.map((r) => r.label).join(', ')}`, colourKinds: COOL_KINDS, flag: countryFlag('flagCode' in country ? country.flagCode : country.code),
    }));
  }

  // ---- Famous (the hand list, its row named "All famous" under the "Famous" top box, owner 12-01 §125 row 1; its GPS and Oldest Starlinks keep their own
  //      colours inside) and Heaviest (every object over 1,000 kg of the shown kinds)
  const fam = buildFamous(cat, hl);
  if (fam) {
    out.push(mk(cat, {
      id: 'famous', part: 'famous', path: ['famous'], label: 'All famous', norads: [...fam.norads], names: namesOf(fam.names), colourKinds: COOL_KINDS_STARLINK,
      hover: `${fmtInt(fam.rows.length)} famous objects and groups${credit ? `, ${credit}` : ''}`,
      ...(fam.groups && fam.groups.length ? { inner: fam.groups.map((g) => ({ color: g.color, norads: [...g.norads] })) } : {}),
    }));
  }
  // Heaviest takes the shown kinds (§108 row 7); when they hold none (every kind hidden) it takes all kinds, so a tick shows its own kinds and lights
  // them (§122 row 3) instead of an empty "0" row (owner 12-01, Sky 50, §124 row 3: "Heaviest shows "0" zero, nothing").
  let heavy = buildHeaviest(cat, opts.hidden || [], hl);
  if (heavy && heavy.count === 0 && (opts.hidden || []).length > 0) heavy = buildHeaviest(cat, [], hl);
  if (heavy) {
    out.push(mk(cat, {
      id: 'heavy', part: 'famous', path: ['famous'], label: 'Heaviest', norads: [...heavy.norads], names: namesOf(heavy.names), colourKinds: COOL_KINDS_STARLINK,
      hover: heavy.header,
    }));
  }
  return out;
}

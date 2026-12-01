/**
 * @module core/StorageKeys — the single registry (SSOT) of every localStorage key the game uses; every reader/writer
 * imports its key from here (loose consts scattered across modules made
 * collisions and version drift easy to miss, e.g. OnboardingDirector's stale `_v1` fallback vs the live `_v3`).
 * IMPORTANT: changing a value orphans existing player data. Bump deliberately (and add a migration); don't rename
 * casually.
 */

import { Constants } from './Constants.js';

/** Live keys — each has a real reader/writer somewhere in the app. */
export const StorageKeys = {
  /** Full game save envelope (PersistenceManager). */
  SAVE:        'spacecowboy_save_v1',
  /** One-shot recovery copy taken before a New Game wipes the save (F1). */
  SAVE_BACKUP: 'spacecowboy_save_v1_backup',
  /** SettingsManager preferences blob. */
  SETTINGS:    'sc_settings_v1',
  /**
   * Zoom Ladder VIEW preferences (LadderViewStore): the FloorMask per-floor room memory + the F1 workbench pane
   * open-state. PLAYER-owned like SETTINGS, deliberately NOT in the run save
   * (New Game wipes that; a rearranged room belongs to the player). Written only while `Constants.LADDER.ENABLED`
   * (a ?ladder=0 boot never reads or writes it). Bumped v1→v2 when the 7→5 floor renumber changed what every floor KEY
   * means, and v2→v3 because existing players' rooms remembered cargo shown on F1
   * (the deleted WORKBENCH_STOP force-show), which made the F1 empty-room fix invisible to them. Old blobs are
   * abandoned in place, not migrated: rooms are cheap to re-arrange, wrong rooms silently applied are not.
   */
  LADDER_VIEW: 'sc_ladder_view_v3',
  /**
   * The first-run TOUCH MAP / KEY MAP checklist (TouchMapStore; "advance only on the witnessed real input"): which of
   * the six rows the player has witnessed, and whether the map was skipped. PLAYER-owned like LADDER_VIEW: once per
   * player, never in the run save. Written only while `Constants.LADDER.ENABLED` (constructed inside the hub's gate).
   */
  TOUCH_MAP:   'sc_touch_map_v1',
  /**
   * Daughter-arm automation (StrutAutoStore): whether this player has seen the once-only full-range show. PLAYER-owned
   * like TOUCH_MAP; never in the run save.
   */
  STRUT_AUTO:  'sc_strut_auto_v1',
  /**
   * The once-only "LEO means low Earth orbit" / "GEO means ..." lines (FloorWordsStore): which floors' lines this
   * player has seen. PLAYER-owned like STRUT_AUTO.
   */
  FLOOR_WORDS: 'sc_floor_words_v1',
  /** CityLabels visibility toggle ('0' | '1'). */
  CITY_LABELS: 'sc_city_labels_visible',
  /** RealSkyLayer: the legend kinds she switched off on floors 4-5 (JSON list of kind names; missing or bad = all shown). */
  REAL_SKY_HIDDEN: 'sc_real_sky_hidden_v1',
  /** RealSkyCard: everything the floor 4 globe panel keeps in one JSON text (PanelState.serialise: the lit colour boxes with their colours, the top boxes' memories, the "with ..."
   *  boxes, the open openers, the Starlink year and filing; missing or unreadable = a first visit: five closed boxes with Famous lit). Sky 48, DECISIONS §122 rows 3 and 7.
   *  Replaces REAL_SKY_GROUPS ('sc_real_sky_groups_v1', the open groups) and REAL_SKY_COUNTRY ('sc_real_sky_country_v1', the Country pick), which nothing reads now. PLAYER-owned. */
  REAL_SKY_PANEL: 'sc_real_sky_panel_v1',
  /** RealSkyLayer: the "military" box inside Satellites ('1' = on, rings drawn; missing or anything else = off; Sky 32, DECISIONS §104 row 3). PLAYER-owned. */
  REAL_SKY_MIL: 'sc_real_sky_mil_v1',
  /** ReachOrb: the "reach" tick box at the end of the globe's key (the blue band around Earth): '0' = switched off; missing or anything else = on
   *  (owner 2026-11-24, DECISIONS §103 row 5). PLAYER-owned: a New player reset removes it. */
  REACH_BAND: 'sc_reach_band_v1',
  /** ReachOrb / ClusterIcons: the "details" box under You on the globe's key (her own orbit drawn as a ring, the field card kept open): '1' = on;
   *  missing or anything else = off (Sky 48, DECISIONS §122 row 6). PLAYER-owned: a New player reset removes it. */
  YOU_DETAILS: 'sc_you_details_v1',
  /** RealSkyLayer: the "orbit on hover" box under You on the globe's key (Mac: a mouse resting on a dot draws its orbit faintly): '0' = off; missing or
   *  anything else = on (owner 2026-12-01, DECISIONS §125 row 2; on by default as built, §122 row 4). PLAYER-owned: a New player reset removes it. */
  HOVER_ORBIT: 'sc_hover_orbit_v1',
  /** BlackPatchHeal's ring of the last 20 "centre went black on F4/F5" records (detected, which repair step healed it).
   *  Device-owned diagnostics, never in the run save; read back from the owner's browser
   *  (BLACK_SCREEN_TRIAGE.md, Producer 4). */
  BLACK_HEAL:  'sc_black_heal_v1',
  /** Menu update notice (WhatsNewCard, owner 2026-10-26, DECISIONS §43): the version whose "Updated to" card was
   *  auto-shown, and the version whose notes were opened or dismissed with GOT IT (plain strings, e.g. '1.02').
   *  PLAYER-owned like SETTINGS: a wiped save does not bring the card back. */
  WHATS_NEW_SHOWN: 'sc_whats_new_shown',
  WHATS_NEW_SEEN:  'sc_whats_new_seen',
  /** Show mode (ShowMode.js, owner 2026-10-28, DECISIONS "shared iPad"): '1' while this device is a shared show iPad
   *  (the idle clock and the "Still playing?" card run), absent/'0' otherwise. DEVICE-owned: a New player reset keeps it. */
  SHOW_MODE: 'sc_show_mode_v1',
  /** The Comms pane's remembered size step (CommsPanel.js still names the literal). PLAYER-owned, like TOUCH_MAP. */
  COMMS_STEP: 'spacecowboy_comms_pane_step_v2',
  /** ReportOutbox: reports and play notes saved plain until a site confirms them, plus the per-day send counts (JSON). DEVICE-owned: a New player reset keeps it (Telemetry 6, DECISIONS §120). */
  REPORT_OUTBOX: 'sc_report_outbox_v1',
  /** ReportOutbox: this device's random report id (9 random bytes, base64url; no name, no account). DEVICE-owned. */
  REPORT_PLAYER: 'sc_report_player_v1',
  /** sessionStorage, not localStorage: set by a New player reset just before the page reloads, so the next boot wipes the
   *  per-player keys once more (a late writer can put one back before the reload) and removes it (IdleReset.js). */
  RESET_PENDING: 'sc_reset_pending',
  /** sessionStorage (UpdateWatch.js names the literal): the build an auto-apply was already tried for (the loop guard). */
  AUTO_UPDATE: 'sc_auto_update_v1',
  // Owned by Constants (beside related tuning) but mirrored here so the registry is complete and the collision/drift
  // test sees them.
  /** OnboardingDirector cleared-state blob. */
  ONBOARDING:  Constants.ONBOARDING?.STORAGE_KEY || 'spacecowboy_onboarding_v4',
  /** TeachingSystem seen-moments set. */
  TEACHING:    Constants.TEACHING?.PERSISTENCE_KEY || 'teachingSeen',
};

/** Reserved keys defined in Constants for systems that DO NOT yet persist
 *  (IssConjunctionBoss / StarlinkCascadeBoss / MissionCoach have a PERSISTENCE_KEY but no reader/writer). Listed so a
 *  future feature can't silently reuse one. */
export const RESERVED_STORAGE_KEYS = {
  ISS_BOSS:      Constants.ISS_BOSS?.PERSISTENCE_KEY || 'spacecowboy_iss_boss_v1',
  STARLINK_BOSS: Constants.STARLINK_BOSS?.PERSISTENCE_KEY || 'spacecowboy_starlink_boss_v1',
  MISSION_COACH: Constants.MISSION_COACH?.PERSISTENCE_KEY || 'spacecowboy_mission_coach_v1',
};

export default StorageKeys;

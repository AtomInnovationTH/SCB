/**
 * @module core/reportConfig — where the play reports go (DECISIONS §120 rows 1-2). All values are PUBLIC: the key seals,
 * it opens nothing; only the collector's private key (ignored `certs/` folder of the main checkout) opens a report.
 * Values from Telemetry 5 (2026-11-30): probes in `tmp/telemetry5/`, key made by the coordinator 11-30 07:34.
 */

/** The collector's P-256 public key, base64url (Telemetry 5; private half in `certs/report-collector-key.json`, never in the repo). */
export const REPORT_PUB = 'BAgs_JXwcK4c14QELlpy7SiRjz0hAZzm7Rub-dngqJTG6n3IJdUpeo-IU2waKGVwxNpuHuWPqq3m9DY-41zewWA'; // secret-scan:allow public key, opens nothing
/** The backup site's topic (ntfy.sh keeps a message 12 h; 250 messages a day per sender address; Telemetry 5 measured 4/4 delivered). */
export const NTFY_TOPIC = 'sc-r-jxKH7GX0NwnsKGxy'; // secret-scan:allow public topic name, only sealed text goes there
/** ntfy backup address (the backup site, DECISIONS §120 row 2). */
export const NTFY_URL = 'https://ntfy.sh/' + NTFY_TOPIC;
/** The `t` tag every Nostr report event carries, so the collector can ask for just ours (Telemetry 5). */
export const NOSTR_TAG = 'sc-r1-907jrkjz';
/** Nostr kind 30078 = NIP-78 app data: not shown in anyone's social feed (Telemetry 5 `send.mjs`). */
export const NOSTR_KIND = 30078;
/** The three public Nostr servers (main site). Measured 11-30: nos.lol 4/4, nostr.mom 4/4, relay.primal.net 2/4; relay.damus.io answered 503 and was dropped. */
export const RELAYS = ['wss://nos.lol', 'wss://nostr.mom', 'wss://relay.primal.net'];
/** Characters of sealed text per ntfy message (ntfy's message limit is 4,096 bytes; Telemetry 5 used 3,800 with the header). */
export const NTFY_CHUNK = 3800;
/** Most characters of sealed text sent as a Nostr event: nos.lol and nostr.mom cap a message at 128 KB (NIP-11); this stays under it. */
export const EVENT_MAX = 120000;
/** Seconds to wait for a relay's OK or a ntfy answer before giving up on that site (plan D-S3). */
export const SEND_TIMEOUT_MS = 10000;

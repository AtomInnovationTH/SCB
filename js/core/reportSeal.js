/**
 * @module core/reportSeal — play-report sealing, shared by the sender (the game, in the browser) and the collector (node).
 * Only the browser's / node's own crypto: nothing downloaded. Ported from the Telemetry 5 probe (`tmp/telemetry5/seal.mjs`).
 * Format v1: [1][ephemeral P-256 public key, 65 B raw][AES-GCM iv, 12 B][ciphertext of gzip(JSON)];
 * key = SHA-256(ECDH shared secret || ephemeral public key || "sc-report-v1").
 * The public key ships in the game, so anyone can seal a report to it: whatever `open` returns is untrusted input.
 */

export const TE = new TextEncoder();

/** @param {...Uint8Array} a @returns {Uint8Array} the parts joined */
export const cat = (...a) => {
  const n = a.reduce((s, x) => s + x.length, 0);
  const o = new Uint8Array(n);
  let p = 0;
  for (const x of a) { o.set(x, p); p += x.length; }
  return o;
};

/** @param {Uint8Array} u8 @returns {string} URL-safe base64 without padding */
export const b64u = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** @param {string} s URL-safe base64 @returns {Uint8Array} */
export const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** @param {Uint8Array} u8 @returns {string} lower-case hex */
export const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');

/** @param {Uint8Array} u8 @returns {Promise<Uint8Array>} */
export const sha256 = async (u8) => new Uint8Array(await crypto.subtle.digest('SHA-256', u8));

/** @param {Uint8Array} u8 @param {ReadableWritablePair} stream @returns {Promise<Uint8Array>} */
const pipe = async (u8, stream) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer());
/** @param {Uint8Array} u8 @returns {Promise<Uint8Array>} */
export const gzip = (u8) => pipe(u8, new CompressionStream('gzip'));
/**
 * Unzip, refusing to grow past `max` bytes (anyone can seal to the public key, so a gzip bomb must not fill the collector's memory).
 * @param {Uint8Array} u8 @param {number} [max] @returns {Promise<Uint8Array>}
 */
export async function gunzip(u8, max = Infinity) {
  const reader = new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const parts = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { try { await reader.cancel(); } catch (_) { /* stopped */ } throw new Error('report too large'); }
    parts.push(value);
  }
  return cat(...parts);
}

const EC = { name: 'ECDH', namedCurve: 'P-256' };
const INFO = TE.encode('sc-report-v1');

/** @param {Uint8Array} shared @param {Uint8Array} ephRaw @param {'encrypt'|'decrypt'} use @returns {Promise<CryptoKey>} */
async function aesKey(shared, ephRaw, use) {
  return crypto.subtle.importKey('raw', await sha256(cat(shared, ephRaw, INFO)), 'AES-GCM', false, [use]);
}

/** A new collector key pair (run once, by hand; the private half never goes in the repo).
 * @returns {Promise<{pub: string, priv: JsonWebKey}>} */
export async function newCollectorKey() {
  const kp = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  return {
    pub: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))),
    priv: await crypto.subtle.exportKey('jwk', kp.privateKey),
  };
}

/** @param {JsonWebKey} jwk @returns {Promise<CryptoKey>} the collector's private key, for `open` */
export const importPriv = (jwk) => crypto.subtle.importKey('jwk', jwk, EC, false, ['deriveBits']);

/**
 * Seal an object for the collector.
 * @param {object} obj any JSON-able report
 * @param {string} pubB64u the collector's raw P-256 public key, base64url
 * @returns {Promise<{sealed: string, plainBytes: number, zipBytes: number, sha: string}>}
 */
export async function seal(obj, pubB64u) {
  const plain = TE.encode(JSON.stringify(obj));
  const z = await gzip(plain);
  const collector = await crypto.subtle.importKey('raw', unb64u(pubB64u), EC, false, []);
  const eph = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const ephRaw = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: collector }, eph.privateKey, 256));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(shared, ephRaw, 'encrypt'), z));
  return { sealed: b64u(cat(new Uint8Array([1]), ephRaw, iv, ct)), plainBytes: plain.length, zipBytes: z.length, sha: hex(await sha256(plain)) };
}

/**
 * Open a sealed report. Throws on anything not sealed for this key (AES-GCM authentication): junk from strangers is
 * dropped here. What comes back is still untrusted (anyone can seal to the public key): check every field before use.
 * @param {string} sealedB64u @param {CryptoKey} privKey from `importPriv`
 * @param {number} [maxBytes] the most plain text taken (default 8 MB; a bug report with a picture is about 100 KB)
 * @returns {Promise<{obj: any, sha: string}>}
 */
export async function open(sealedB64u, privKey, maxBytes = 8 * 1024 * 1024) {
  const b = unb64u(sealedB64u);
  if (b[0] !== 1 || b.length < 1 + 65 + 12 + 16) throw new Error('not a v1 report');
  const ephRaw = b.subarray(1, 66), iv = b.subarray(66, 78), ct = b.subarray(78);
  const eph = await crypto.subtle.importKey('raw', ephRaw, EC, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: eph }, privKey, 256));
  const z = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await aesKey(shared, ephRaw, 'decrypt'), ct));
  const plain = await gunzip(z, maxBytes);
  return { obj: JSON.parse(new TextDecoder().decode(plain)), sha: hex(await sha256(plain)) };
}

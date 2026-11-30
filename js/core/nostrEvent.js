/**
 * @module core/nostrEvent — minimal Nostr event signing (BIP-340 Schnorr on secp256k1), plain BigInt: no downloaded library.
 * Ported from the Telemetry 5 probe (`tmp/telemetry5/nostr.mjs`). Slow (affine points; 16-30 ms a sign in a browser) but a
 * report is signed once. Checked against the official BIP-340 vectors in `selfTest()`.
 */
import { TE, cat, hex, sha256 } from './reportSeal.js';

const P = 2n ** 256n - 2n ** 32n - 977n;
const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const G = [0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n, 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n];

/** @param {bigint} a @param {bigint} [m] @returns {bigint} */
const mod = (a, m = P) => ((a % m) + m) % m;

/** @param {bigint} a @param {bigint} [m] @returns {bigint} modular inverse */
function inv(a, m = P) {
  let r0 = mod(a, m), r1 = m, s0 = 1n, s1 = 0n;
  while (r1) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [s0, s1] = [s1, s0 - q * s1]; }
  return mod(s0, m);
}

/** @param {bigint} b @param {bigint} e @param {bigint} [m] @returns {bigint} */
function pow(b, e, m = P) {
  let r = 1n;
  b = mod(b, m);
  while (e > 0n) { if (e & 1n) r = (r * b) % m; b = (b * b) % m; e >>= 1n; }
  return r;
}

/** @param {(bigint[])|null} A @param {(bigint[])|null} B @returns {(bigint[])|null} curve point sum (null = infinity) */
function add(A, B) {
  if (!A) return B;
  if (!B) return A;
  let l;
  if (A[0] === B[0]) {
    if (mod(A[1] + B[1]) === 0n) return null;
    l = mod(3n * A[0] * A[0] * inv(2n * A[1]));
  } else l = mod((B[1] - A[1]) * inv(B[0] - A[0]));
  const x = mod(l * l - A[0] - B[0]);
  return [x, mod(l * (A[0] - x) - A[1])];
}

/** @param {bigint} k @param {bigint[]} [Q] @returns {(bigint[])|null} k·Q (default the generator) */
function mul(k, Q = G) {
  let R = null;
  while (k > 0n) { if (k & 1n) R = add(R, Q); Q = add(Q, Q); k >>= 1n; }
  return R;
}

/** @param {bigint} x @returns {Uint8Array} 32 bytes big-endian */
const toB = (x) => Uint8Array.from(x.toString(16).padStart(64, '0').match(/../g), (b) => parseInt(b, 16));
/** @param {Uint8Array} u8 @returns {bigint} */
const toI = (u8) => BigInt('0x' + hex(u8));
/** @param {string} h @returns {Uint8Array} */
const fromHex = (h) => Uint8Array.from(h.match(/../g) || [], (b) => parseInt(b, 16));

/** @param {string} tag @param {...Uint8Array} parts @returns {Promise<Uint8Array>} BIP-340 tagged hash */
async function tagged(tag, ...parts) {
  const t = await sha256(TE.encode(tag));
  return sha256(cat(t, t, ...parts));
}

/** @param {bigint} x @returns {(bigint[])|null} the curve point with even y, or null */
function liftX(x) {
  if (x >= P) return null;
  const c = mod(x ** 3n + 7n);
  const y = pow(c, (P + 1n) / 4n);
  if (mod(y * y) !== c) return null;
  return [x, y % 2n === 0n ? y : P - y];
}

/** @returns {bigint} a random secret key */
export function genSecret() {
  for (;;) { const k = toI(crypto.getRandomValues(new Uint8Array(32))); if (k > 0n && k < N) return k; }
}

/** @param {bigint} d secret key @returns {Uint8Array} x-only public key */
export const pubOf = (d) => toB(mul(d)[0]);

/** @param {Uint8Array} msg 32 bytes @param {bigint} d0 @param {Uint8Array} [aux] @returns {Promise<Uint8Array>} 64-byte signature */
export async function sign(msg, d0, aux = crypto.getRandomValues(new Uint8Array(32))) {
  const Pp = mul(d0);
  const d = Pp[1] % 2n === 0n ? d0 : N - d0;
  const ah = await tagged('BIP0340/aux', aux);
  const t = toB(d).map((b, i) => b ^ ah[i]);
  const k0 = mod(toI(await tagged('BIP0340/nonce', t, toB(Pp[0]), msg)), N);
  if (k0 === 0n) throw new Error('k0');
  const R = mul(k0);
  const k = R[1] % 2n === 0n ? k0 : N - k0;
  const e = mod(toI(await tagged('BIP0340/challenge', toB(R[0]), toB(Pp[0]), msg)), N);
  return cat(toB(R[0]), toB(mod(k + e * d, N)));
}

/** @param {Uint8Array} sig @param {Uint8Array} msg @param {Uint8Array} px x-only public key @returns {Promise<boolean>} */
export async function verify(sig, msg, px) {
  const Pt = liftX(toI(px));
  if (!Pt) return false;
  const r = toI(sig.subarray(0, 32)), s = toI(sig.subarray(32));
  if (r >= P || s >= N) return false;
  const e = mod(toI(await tagged('BIP0340/challenge', sig.subarray(0, 32), px, msg)), N);
  const R = add(mul(s), mul(N - e, Pt));
  return !!R && R[1] % 2n === 0n && R[0] === r;
}

/**
 * A signed event under a fresh random key per report: reports can't be linked to each other or to a player.
 * @param {{kind: number, tags: string[][], content: string, created_at?: number}} e
 * @returns {Promise<{id: string, pubkey: string, created_at: number, kind: number, tags: string[][], content: string, sig: string}>}
 */
export async function makeEvent({ kind, tags, content, created_at = Math.floor(Date.now() / 1000) }) {
  const sk = genSecret();
  const pubkey = hex(pubOf(sk));
  const id = await sha256(TE.encode(JSON.stringify([0, pubkey, created_at, kind, tags, content])));
  return { id: hex(id), pubkey, created_at, kind, tags, content, sig: hex(await sign(id, sk)) };
}

/** True when the event's id matches its fields and its signature is valid. Never throws.
 * @param {any} ev @returns {Promise<boolean>} */
export async function checkEvent(ev) {
  try {
    const id = await sha256(TE.encode(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content])));
    return hex(id) === ev.id && await verify(fromHex(ev.sig), id, fromHex(ev.pubkey));
  } catch (_) {
    return false;
  }
}

/** Official BIP-340 test vectors 0 and 1 (key, signature, verify).
 * @returns {Promise<{pkOk: boolean, sigOk: boolean, verifyOk: boolean}[]>} */
export async function selfTest() {
  const V = [
    ['03', 'F9308A019258C31049344F85F89D5229B531C845836F99B08601F113BCE036F9', '00'.repeat(32), '00'.repeat(32), 'E907831F80848D1069A5371B402410364BDF1C5F8307B0084C55F1CE2DCA821525F66A4A85EA8B71E482A74F382D2CE5EBEEE8FDB2172F477DF4900D310536C0'],
    ['B7E151628AED2A6ABF7158809CF4F3C762E7160F38B4DA56A784D9045190CFEF', 'DFF1D77F2A671C5F36183726DB2341BE58FEAE1DA2DECED843240F7B502BA659', '00'.repeat(31) + '01', '243F6A8885A308D313198A2E03707344A4093822299F31D0082EFA98EC4E6C89', '6896BD60EEAE296DB48A229FF71DFE071BDE413E6D43F917DC8DCF8C78DE33418906D11AC976ABCCB20B091292BFF4EA897EFCB639EA871CFA95F6DE339E4B0A'],
  ];
  const out = [];
  for (const [sk, pk, aux, msg, sig] of V) {
    const d = BigInt('0x' + sk);
    const pkOk = hex(pubOf(d)).toUpperCase() === pk;
    const s = hex(await sign(fromHex(msg), d, fromHex(aux))).toUpperCase();
    out.push({ pkOk, sigOk: s === sig, verifyOk: await verify(fromHex(sig), fromHex(msg), fromHex(pk)) });
  }
  return out;
}

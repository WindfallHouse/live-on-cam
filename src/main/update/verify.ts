// Checks a downloaded update: the file's SHA-256 against the checksum list, and the checksum list's Ed25519
// signature against the update keys built into this app. Pure apart from node:crypto. Fails closed: with no key
// built in, nothing verifies.
import { createHash, createPublicKey, verify } from 'node:crypto';

/** Parses "<64 hex>  <name>" lines (shasum output). Returns name -> hex. Anything odd makes the whole list invalid (null). */
export function parseSums(text: string): Map<string, string> | null {
  const out = new Map<string, string>();
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const m = /^([0-9a-f]{64}) [ *]([^/\\\0]+)$/.exec(line);
    if (!m) return null;
    if (out.has(m[2]!)) return null;
    out.set(m[2]!, m[1]!);
  }
  return out.size > 0 ? out : null;
}

export function sha256Hex(data: Uint8Array): string { return createHash('sha256').update(data).digest('hex'); }

/** Update keys are 32-byte Ed25519 public keys written as 64 hex characters. */
export function keyFromHex(hex: string) {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error('bad update key');
  // DER prefix of an Ed25519 SubjectPublicKeyInfo.
  return createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(hex, 'hex')]), format: 'der', type: 'spki' });
}

/** True if any listed key made this signature (a 64-byte signature, hex or raw) over exactly these bytes. */
export function signedByAny(sums: Uint8Array, signature: Uint8Array, keysHex: readonly string[]): boolean {
  let sig = Buffer.from(signature);
  const asText = sig.toString('utf8').trim();
  if (/^[0-9a-f]{128}$/.test(asText)) sig = Buffer.from(asText, 'hex');
  if (sig.length !== 64) return false;
  for (const k of keysHex) {
    try { if (verify(null, sums, keyFromHex(k), sig)) return true; } catch { /* a bad key entry never verifies */ }
  }
  return false;
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export function verifyDownload(a: { dmgName: string; dmg: Uint8Array; sums: Uint8Array; sig: Uint8Array; keysHex: readonly string[] }): VerifyResult {
  if (a.keysHex.length === 0) return { ok: false, reason: 'This version has no update key built in, so it cannot install updates.' };
  if (!signedByAny(a.sums, a.sig, a.keysHex)) return { ok: false, reason: 'The checksum list is not signed by this app’s update key.' };
  const sums = parseSums(Buffer.from(a.sums).toString('utf8'));
  if (!sums) return { ok: false, reason: 'The checksum list could not be read.' };
  const want = sums.get(a.dmgName);
  if (!want) return { ok: false, reason: 'The checksum list does not name the download.' };
  if (sha256Hex(a.dmg) !== want) return { ok: false, reason: 'The download does not match its checksum.' };
  return { ok: true };
}

// Encryption for the database file and backups: AES-256-GCM over the gzipped database, with a key
// that lives in the macOS Keychain (see keystore.ts) and a recovery key the owner keeps.
// File layout: magic (8 bytes) | key id (8) | IV (12) | auth tag (16) | ciphertext. The header is
// authenticated too, so any change to the file is detected.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { APP_DISPLAY_NAME } from '../shared/appname.ts';

const MAGIC = Buffer.from('LCCDB\u0000\u0001\u0000', 'latin1');
const HEADER = 8 + 8 + 12 + 16;
export const KEY_BYTES = 32;

export class WrongKeyError extends Error {
  constructor() { super('This file was saved with a different key'); this.name = 'WrongKeyError'; }
}
export class DamagedFileError extends Error {
  constructor(why: string) { super(`The file is damaged or not a ${APP_DISPLAY_NAME} database (${why})`); this.name = 'DamagedFileError'; }
}

export function newKey(): Buffer {
  return randomBytes(KEY_BYTES);
}

/** A short fingerprint of a key, stored in each file so a wrong key is reported as such. */
export function keyId(key: Buffer): Buffer {
  return createHash('sha256').update('lcc key id').update(key).digest().subarray(0, 8);
}

export function encrypt(plain: Uint8Array, key: Buffer): Buffer {
  if (key.length !== KEY_BYTES) throw new Error('Bad key length');
  const iv = randomBytes(12);
  const head = Buffer.concat([MAGIC, keyId(key), iv]);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(head);
  const body = Buffer.concat([cipher.update(gzipSync(plain)), cipher.final()]);
  return Buffer.concat([head, cipher.getAuthTag(), body]);
}

/** True when the bytes look like one of our encrypted files (does not check the key). */
export function isVaultFile(bytes: Uint8Array): boolean {
  return bytes.length >= HEADER && Buffer.from(bytes.subarray(0, 8)).equals(MAGIC);
}

export function decrypt(file: Uint8Array, key: Buffer): Uint8Array {
  const buf = Buffer.from(file);
  if (!isVaultFile(buf)) throw new DamagedFileError('unknown format');
  if (!buf.subarray(8, 16).equals(keyId(key))) throw new WrongKeyError();
  const head = buf.subarray(0, 28);
  const iv = buf.subarray(16, 28);
  const tag = buf.subarray(28, 44);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(head);
    decipher.setAuthTag(tag);
    const zipped = Buffer.concat([decipher.update(buf.subarray(HEADER)), decipher.final()]);
    return new Uint8Array(gunzipSync(zipped));
  } catch {
    throw new DamagedFileError('check failed');
  }
}

/**
 * Writes a file so a crash or power cut never leaves a half-written one: write a temporary file,
 * flush it to disk, keep the previous version as `<file>.prev`, then swap the new one in.
 */
export function writeAtomic(path: string, data: Uint8Array): void {
  const tmp = `${path}.tmp`;
  const fd = openSync(tmp, 'w', 0o600);
  try {
    writeSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  if (existsSync(path)) renameSync(path, `${path}.prev`);
  renameSync(tmp, path);
}

/** Reads the saved file, falling back to the previous save if the latest is missing or damaged. */
export function readWithFallback(path: string, key: Buffer): { bytes: Uint8Array; usedPrevious: boolean } {
  let firstError: unknown = null;
  for (const [file, usedPrevious] of [[path, false], [`${path}.prev`, true]] as const) {
    if (!existsSync(file)) continue;
    try {
      return { bytes: decrypt(readFileSync(file), key), usedPrevious };
    } catch (err) {
      if (err instanceof WrongKeyError) throw err; // the previous save has the same key; no point
      firstError ??= err;
    }
  }
  throw firstError ?? new DamagedFileError('missing');
}

// ---- Recovery key: the database key written out for a person, in groups of four letters and digits,
// with a checksum so a typo is caught instead of being reported as a wrong key.

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function unbase32(text: string): Buffer | null {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of text) {
    const v = B32.indexOf(ch);
    if (v === -1) return null;
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function checksum(key: Buffer): Buffer {
  return createHash('sha256').update('lcc recovery').update(key).digest().subarray(0, 3);
}

/** 32 key bytes + 3 checksum bytes = 280 bits = 56 characters, shown as 14 groups of 4. */
export function recoveryKey(key: Buffer): string {
  const text = base32(Buffer.concat([key, checksum(key)]));
  return (text.match(/.{1,4}/g) ?? []).join('-');
}

/** Reads a typed or pasted recovery key. Forgiving about case, spaces, dashes and look-alike digits. */
export function parseRecoveryKey(text: string): Buffer | null {
  const clean = text.toUpperCase().replace(/[\s-]/g, '').replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B');
  if (clean.length !== 56) return null;
  const bytes = unbase32(clean);
  if (!bytes || bytes.length !== KEY_BYTES + 3) return null;
  const key = bytes.subarray(0, KEY_BYTES);
  return checksum(key).equals(bytes.subarray(KEY_BYTES)) ? Buffer.from(key) : null;
}

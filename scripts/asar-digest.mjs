// Writes Electron's asar integrity digest into the app's Electron Framework binary, just before the app is signed.
//   node scripts/asar-digest.mjs write "<path to Live & On Cam.app>"
//   node scripts/asar-digest.mjs check "<path to Live & On Cam.app>"
//
// Why (docs/audit-2026-12-16-security.md, finding 1): with the EnableEmbeddedAsarIntegrityValidation fuse on
// (scripts/fuses.mjs), Electron refuses to start if app.asar no longer matches the hash in Info.plist, and the digest
// written here ties that Info.plist entry to the signed framework binary, so changing both does not get past it either.
// Electron skips the check when the digest slot is empty, so the slot must be written.
//
// @electron/packager writes the digest only when it packages on a Mac (it needs codesign afterwards). The release is
// packaged on Linux, so the Mac job writes it here instead, before ci-sign.sh signs every part again. Same format as
// @electron/packager 20 (mac.js, writeIntegrityDigest): after the sentinel, 1 byte "used" = 1, 1 byte version = 1, then
// SHA-256 over the sorted (key, algorithm, hash) entries of ElectronAsarIntegrity.
//
// Node built-in modules only: the sign job runs no npm package.
import { createHash } from 'node:crypto';
import { readFileSync, openSync, writeSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SENTINEL = Buffer.from('AGbevlPCksUGKNL8TSn7wGmJEuJsXb2A');
export const PAYLOAD_LEN = 34; // used(1) + version(1) + SHA-256(32)
export const ASAR_KEY = 'Resources/app.asar';

/** The header text of an asar archive, as @electron/asar reads it (two Chromium pickles: the header size, then the header). */
export function asarHeaderString(bytes) {
  if (bytes.length < 16) throw new Error('app.asar is too short');
  if (bytes.readUInt32LE(0) !== 4) throw new Error('app.asar does not start with an asar size record');
  const size = bytes.readUInt32LE(4);
  if (size < 8 || size > bytes.length - 8) throw new Error('app.asar has a header size that does not fit the file');
  const header = bytes.subarray(8, 8 + size);
  const len = header.readUInt32LE(4);
  if (len > size - 8) throw new Error('app.asar has a header string that does not fit its header');
  const text = header.subarray(8, 8 + len).toString('utf8');
  JSON.parse(text); // must be the JSON file list, or this is not an asar archive
  return text;
}

/** The hash Info.plist must carry for app.asar: SHA-256 of the header text, as hex. */
export function asarHeaderHash(bytes) {
  return createHash('sha256').update(asarHeaderString(bytes)).digest('hex');
}

/**
 * Reads ElectronAsarIntegrity from an XML Info.plist. Returns { key, algorithm, hash } for its single entry, or throws:
 * only the one entry the packager writes (Resources/app.asar, SHA256, 64 hex) is accepted.
 */
export function plistIntegrity(xml) {
  const m = /<key>ElectronAsarIntegrity<\/key>\s*<dict>\s*<key>([^<]+)<\/key>\s*<dict>([\s\S]*?)<\/dict>\s*<\/dict>/.exec(xml);
  if (!m) throw new Error('Info.plist has no single ElectronAsarIntegrity entry');
  const key = m[1];
  const body = m[2];
  const field = (name) => {
    const all = [...body.matchAll(new RegExp(`<key>${name}</key>\\s*<string>([^<]*)</string>`, 'g'))];
    if (all.length !== 1) throw new Error(`ElectronAsarIntegrity has no single ${name}`);
    return all[0][1];
  };
  const algorithm = field('algorithm');
  const hash = field('hash');
  if (key !== ASAR_KEY) throw new Error(`ElectronAsarIntegrity names ${key}, not ${ASAR_KEY}`);
  if (algorithm !== 'SHA256') throw new Error(`ElectronAsarIntegrity uses ${algorithm}, not SHA256`);
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('ElectronAsarIntegrity hash is not 64 hex characters');
  if ((xml.match(/<key>ElectronAsarIntegrity<\/key>/g) ?? []).length !== 1) throw new Error('Info.plist names ElectronAsarIntegrity more than once');
  return { key, algorithm, hash };
}

/** The digest Electron compares: SHA-256 over key, algorithm and hash of each entry, in sorted key order (one entry here). */
export function integrityDigest({ key, algorithm, hash }) {
  return createHash('sha256').update(key).update(algorithm).update(hash).digest();
}

export function payloadFor(digest) {
  if (digest.length !== 32) throw new Error('digest must be 32 bytes');
  return Buffer.concat([Buffer.from([1, 1]), digest]);
}

/** Every offset of the sentinel in the binary. */
export function sentinelOffsets(binary) {
  const out = [];
  for (let i = binary.indexOf(SENTINEL); i !== -1; i = binary.indexOf(SENTINEL, i + 1)) out.push(i);
  return out;
}

/** True when the slot after the sentinel is all zero (as Electron ships it). */
export function slotIsEmpty(binary, offset) {
  const slot = binary.subarray(offset + SENTINEL.length, offset + SENTINEL.length + PAYLOAD_LEN);
  return slot.length === PAYLOAD_LEN && slot.every((b) => b === 0);
}

/** What the slot after the sentinel holds: 'empty' (all zero), 'same' (this payload) or 'other'. */
export function slotState(binary, offset, payload) {
  const slot = binary.subarray(offset + SENTINEL.length, offset + SENTINEL.length + PAYLOAD_LEN);
  if (slot.length !== PAYLOAD_LEN) return 'other';
  if (slot.equals(payload)) return 'same';
  return slot.every((b) => b === 0) ? 'empty' : 'other';
}

const paths = (app) => ({
  asar: join(app, 'Contents', 'Resources', 'app.asar'),
  plist: join(app, 'Contents', 'Info.plist'),
  framework: join(app, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Electron Framework'),
});

/**
 * Checks app.asar against Info.plist and works out the payload. Throws, changing nothing, if they disagree: then the
 * app was changed after packaging and must not be signed.
 */
export function planDigest(app) {
  const p = paths(app);
  const entry = plistIntegrity(readFileSync(p.plist, 'utf8'));
  const actual = asarHeaderHash(readFileSync(p.asar));
  if (actual !== entry.hash) throw new Error('app.asar does not match the hash in Info.plist: the app changed after packaging');
  const binary = readFileSync(p.framework);
  const offsets = sentinelOffsets(binary);
  // One slice: the app is Apple silicon only. Anything else means a binary this script does not know.
  if (offsets.length !== 1) throw new Error(`expected one digest slot in the Electron Framework binary, found ${offsets.length}`);
  const payload = payloadFor(integrityDigest(entry));
  return { framework: p.framework, offset: offsets[0], payload, state: slotState(binary, offsets[0], payload) };
}

/** Writes the digest. An empty slot is written; the same digest is left alone; any other content is refused. */
export function writeDigest(app) {
  const plan = planDigest(app);
  if (plan.state === 'other') throw new Error('the digest slot already holds something else; not changed');
  if (plan.state === 'same') return 'already written';
  const fd = openSync(plan.framework, 'r+');
  try {
    if (writeSync(fd, plan.payload, 0, PAYLOAD_LEN, plan.offset + SENTINEL.length) !== PAYLOAD_LEN) throw new Error('short write');
  } finally {
    closeSync(fd);
  }
  if (planDigest(app).state !== 'same') throw new Error('the digest did not read back after writing');
  return 'written';
}

/** True when the slot holds the digest for this app's Info.plist and app.asar. */
export function checkDigest(app) {
  return planDigest(app).state === 'same';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, app] = process.argv.slice(2);
  try {
    if (!app || (mode !== 'write' && mode !== 'check')) throw new Error('Usage: asar-digest.mjs write|check <app path>');
    if (mode === 'write') console.log(`asar integrity digest ${writeDigest(app)}.`);
    else if (checkDigest(app)) console.log('asar integrity digest matches app.asar and Info.plist.');
    else throw new Error('the asar integrity digest is not written for this app');
  } catch (e) {
    console.error(`asar-digest: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}

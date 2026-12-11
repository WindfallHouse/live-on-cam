// Opening and saving the encrypted database. The data lives in memory while the app runs and is
// saved as one encrypted file a few seconds after each change, and when the app quits.
import { timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DB_FILE, ENC_FILE } from './datafolder.ts';
import { RoomStore } from './db.ts';
import { DamagedFileError, WrongKeyError, decrypt, encrypt, newKey, parseRecoveryKey, readWithFallback, recoveryKey, writeAtomic } from './vault.ts';

/** Where the database key is kept (the macOS Keychain in the app; memory in tests). */
export interface KeyStore {
  /** The saved key, null if none is saved. Rejects if the store cannot be read (e.g. Keychain access refused). */
  load(): Promise<Buffer | null>;
  save(key: Buffer): Promise<void>;
}

export type LockReason = 'no_key' | 'wrong_key' | 'damaged';

export type OpenResult =
  | {
    kind: 'ready';
    store: RoomStore;
    /** Null when encryption is not available (the database is then a plain file, as before). */
    key: Buffer | null;
    /** The latest save was damaged and the one before it was used. */
    usedPrevious: boolean;
    /** A plain database was found and is now encrypted (the plain file was removed). */
    encryptedNow: boolean;
  }
  | { kind: 'locked'; reason: LockReason; detail: string };

/** Setting that records whether the owner confirmed saving the recovery key. */
export const RECOVERY_SEEN = 'recoveryKeySeen';

function removePlain(dir: string): void {
  for (const suffix of ['', '-wal', '-shm']) rmSync(join(dir, DB_FILE + suffix), { force: true });
}

export async function openStorage(dir: string, keys: KeyStore | null): Promise<OpenResult> {
  const encPath = join(dir, ENC_FILE);
  const plainPath = join(dir, DB_FILE);
  const haveEnc = existsSync(encPath) || existsSync(`${encPath}.prev`);

  if (haveEnc) {
    let key: Buffer | null;
    try {
      key = (await keys?.load()) ?? null;
    } catch (err) {
      return { kind: 'locked', reason: 'no_key', detail: `The Keychain did not give the key (${err instanceof Error ? err.message : 'refused'}).` };
    }
    if (!key) return { kind: 'locked', reason: 'no_key', detail: '' };
    try {
      const { bytes, usedPrevious } = readWithFallback(encPath, key);
      return { kind: 'ready', store: new RoomStore(bytes), key, usedPrevious, encryptedNow: false };
    } catch (err) {
      if (err instanceof WrongKeyError) return { kind: 'locked', reason: 'wrong_key', detail: 'The key in the Keychain does not match your data.' };
      return { kind: 'locked', reason: 'damaged', detail: err instanceof Error ? err.message : 'The data file could not be read.' };
    }
  }

  // No encrypted file yet: encrypt the plain database if there is one, else start empty.
  let key: Buffer | null = null;
  if (keys) {
    try {
      key = newKey();
      await keys.save(key);
      const check = await keys.load();
      if (!check || !check.equals(key)) throw new Error('the Keychain did not keep the key');
    } catch {
      key = null; // no usable Keychain: keep a plain file, as before encryption existed
    }
  }
  if (!key) return { kind: 'ready', store: new RoomStore(plainPath), key: null, usedPrevious: false, encryptedNow: false };

  let bytes: Uint8Array | null = null;
  if (existsSync(plainPath)) {
    const plain = new RoomStore(plainPath);
    plain.checkpoint();
    bytes = plain.serialize();
    plain.close();
  }
  const store = bytes ? new RoomStore(bytes) : new RoomStore(':memory:');
  const image = store.serialize();
  writeAtomic(encPath, encrypt(image, key));
  // Read it back before removing anything: the plain file only goes once the encrypted one is proven.
  const back = decrypt(readFileSync(encPath), key);
  new RoomStore(back).close();
  if (bytes) removePlain(dir);
  return { kind: 'ready', store, key, usedPrevious: false, encryptedNow: bytes !== null };
}

/** Opens locked data with a recovery key, and puts the key back in the Keychain. */
export async function unlockWithRecovery(dir: string, keys: KeyStore | null, text: string): Promise<OpenResult> {
  const key = parseRecoveryKey(text);
  if (!key) throw new Error('That is not a valid recovery key. Check for typos: it is 14 groups of 4 letters and digits.');
  let read: { bytes: Uint8Array; usedPrevious: boolean };
  try {
    read = readWithFallback(join(dir, ENC_FILE), key);
  } catch (err) {
    if (err instanceof WrongKeyError) throw new Error('This recovery key belongs to different data.');
    throw new Error(err instanceof DamagedFileError ? err.message : 'The data file could not be read.');
  }
  try {
    await keys?.save(key);
  } catch {
    // Opening still works this time; the Keychain problem shows again at the next launch.
  }
  const store = new RoomStore(read.bytes);
  store.setSetting(RECOVERY_SEEN, '1'); // they have it, they just typed it
  return { kind: 'ready', store, key, usedPrevious: read.usedPrevious, encryptedNow: false };
}

/** Whether typed text is the recovery key for this data key (the Touch ID screen's fallback). */
export function recoveryMatches(text: unknown, key: Buffer | null): boolean {
  if (typeof text !== 'string' || !key) return false;
  const typed = parseRecoveryKey(text.slice(0, 200));
  return !!typed && typed.length === key.length && timingSafeEqual(typed, key);
}

/** The setting that asks for Touch ID before the app shows anything. Stored inside the encrypted list. */
export const TOUCH_ID_SETTING = 'touchIdOpen';

/** Whether this opened list asks for Touch ID first. Never without a data key: the recovery key is the fallback. */
export function needsTouchId(opened: { store: RoomStore; key: Buffer | null }): boolean {
  return opened.key !== null && opened.store.getSetting(TOUCH_ID_SETTING) === '1';
}

/** Moves unreadable data aside (never deletes it) so the app can start with an empty list. */
export function setAside(dir: string, now: number): string {
  const stamp = new Date(now).toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const name = `unreadable ${stamp}.lcdb`;
  const enc = join(dir, ENC_FILE);
  if (existsSync(enc)) renameSync(enc, join(dir, name));
  if (existsSync(`${enc}.prev`)) renameSync(`${enc}.prev`, join(dir, `${name}.prev`));
  return name;
}

export { recoveryKey };

/** Saves the in-memory database, encrypted, whenever it has changed. */
export class Saver {
  private lastCount = -1;
  lastSaved: number | null = null;
  lastError: string | null = null;

  private store: RoomStore;
  private key: Buffer;
  private path: string;
  private onError: (message: string) => void;
  private now: () => number;

  constructor(store: RoomStore, key: Buffer, path: string, onError: (message: string) => void = () => undefined, now: () => number = Date.now) {
    this.store = store;
    this.key = key;
    this.path = path;
    this.onError = onError;
    this.now = now;
    this.lastCount = store.changeCount();
  }

  /** The current data, encrypted (for backups). */
  encrypted(): Buffer {
    return encrypt(this.store.serialize(), this.key);
  }

  /** Saves if anything changed since the last save. Returns true if it saved. */
  saveIfChanged(): boolean {
    const count = this.store.changeCount();
    if (count === this.lastCount) return false;
    return this.saveNow(count);
  }

  saveNow(count = this.store.changeCount()): boolean {
    try {
      writeAtomic(this.path, this.encrypted());
      this.lastCount = count;
      this.lastSaved = this.now();
      this.lastError = null;
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message !== this.lastError) this.onError(message);
      this.lastError = message;
      return false;
    }
  }
}

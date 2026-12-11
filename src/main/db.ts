import { APP_DISPLAY_NAME } from '../shared/appname.ts';
import { nextArchiveCheck } from '../shared/cascade.ts';
import { DatabaseSync } from 'node:sqlite';
import type { InactiveReason, ProviderId, Room, RoomStatus } from '../shared/types.ts';
import { PROVIDERS } from '../shared/types.ts';
import type { CheckResult } from './providers/types.ts';
import { isValidUsername, type ParsedRoom } from './urls.ts';

const DAY = 24 * 60 * 60 * 1000;
/** A room not seen online for longer than this moves to Inactive. */
export const LONG_INACTIVE_MS = 730 * DAY;
/** Archived rooms (Inactive) are rechecked across this window. */
export const ARCHIVE_WINDOW_MS = 7 * DAY;
/** A room password protected longer than this moves to Inactive. */
export const PASSWORD_LOCK_MS = 30 * DAY;

/** The data was saved by a newer version of the app than the one running. */
export class NewerDataError extends Error {
  constructor() {
    super(`This data was saved by a newer version of ${APP_DISPLAY_NAME}. Update the app first; nothing was changed.`);
    this.name = 'NewerDataError';
  }
}

/** Versioned migrations. Each runs once, in order; user_version records the last one applied. */
const MIGRATIONS: string[] = [
  `CREATE TABLE rooms (
     id INTEGER PRIMARY KEY,
     provider TEXT NOT NULL,
     username TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'not_checked',
     status_detail TEXT,
     inactive_reason TEXT,
     live_since INTEGER,
     live_since_exact INTEGER NOT NULL DEFAULT 0,
     last_online INTEGER,
     last_checked INTEGER,
     check_failed INTEGER NOT NULL DEFAULT 0,
     last_error TEXT,
     next_recheck_at INTEGER,
     note TEXT,
     added_at INTEGER NOT NULL,
     notify INTEGER NOT NULL DEFAULT 0,
     last_alert_at INTEGER,
     person_id INTEGER
   );
   CREATE UNIQUE INDEX rooms_provider_username ON rooms(provider, username COLLATE NOCASE);`,
  // 2: when each room entered its current status (for "password protected for 5 days").
  `ALTER TABLE rooms ADD COLUMN status_since INTEGER;
   UPDATE rooms SET status_since = last_checked WHERE status <> 'not_checked';`,
  // 3: app settings.
  `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  // 4: the site's own permanent room id, where it has one (MyFreeCams).
  `ALTER TABLE rooms ADD COLUMN provider_id TEXT;`,
  // 5: last online known only as a day (MyFreeCams profile pages).
  `ALTER TABLE rooms ADD COLUMN last_online_day INTEGER NOT NULL DEFAULT 0;`,
  // 6: "Blocked in Region" is gone: those rooms are Inactive with the reason "blocked".
  `UPDATE rooms SET status = 'inactive', inactive_reason = 'blocked' WHERE status = 'blocked';`,
  // 7: each performer's own picture, kept small, inside the database (so it is encrypted with the rest and goes with the room).
  `CREATE TABLE room_pictures (
     room_id INTEGER PRIMARY KEY REFERENCES rooms(id) ON DELETE CASCADE,
     type TEXT NOT NULL,
     bytes BLOB NOT NULL,
     source_key TEXT NOT NULL,
     version INTEGER NOT NULL,
     fetched_at INTEGER NOT NULL
   );`,
];

export interface SavedPicture { type: string; bytes: Uint8Array; sourceKey: string; version: number; fetchedAt: number }

interface RoomRow {
  id: number;
  provider: string;
  username: string;
  status: string;
  status_detail: string | null;
  inactive_reason: string | null;
  live_since: number | null;
  live_since_exact: number;
  last_online: number | null;
  last_online_day: number;
  status_since: number | null;
  last_checked: number | null;
  check_failed: number;
  last_error: string | null;
  next_recheck_at: number | null;
  provider_id: string | null;
  notify: number;
  last_alert_at: number | null;
}

export interface StoredRoom extends Room {
  nextRecheckAt: number | null;
  providerId: string | null;
  lastAlertAt: number | null;
}

function isProvider(value: string): value is ProviderId {
  return (PROVIDERS as readonly string[]).includes(value);
}

function toRoom(row: RoomRow): StoredRoom | null {
  if (!isProvider(row.provider)) return null;
  return {
    id: row.id,
    provider: row.provider,
    username: row.username,
    status: row.status as RoomStatus,
    statusDetail: row.status_detail,
    inactiveReason: row.inactive_reason as InactiveReason | null,
    liveSince: row.live_since,
    liveSinceExact: row.live_since_exact === 1,
    lastOnline: row.last_online,
    lastOnlineDayOnly: row.last_online_day === 1,
    statusSince: row.status_since,
    lastChecked: row.last_checked,
    checkFailed: row.check_failed === 1,
    lastError: row.last_error,
    notCheckedReason: null,
    nextRecheckAt: row.next_recheck_at,
    providerId: row.provider_id ?? null,
    notify: row.notify === 1,
    lastAlertAt: row.last_alert_at ?? null,
  };
}

export class RoomStore {
  private db: DatabaseSync;
  /** Archived rooms are checked again within this long (see nextArchiveCheck). The app sets it from the Settings. */
  archiveWindowMs = ARCHIVE_WINDOW_MS;

  /**
   * A path opens (or creates) a plain database file. Bytes open an in-memory database from a saved
   * image; the app keeps its data that way and saves it encrypted (see storage.ts).
   */
  constructor(source: string | Uint8Array) {
    if (typeof source === 'string') {
      this.db = new DatabaseSync(source);
      this.db.exec('PRAGMA journal_mode = WAL;');
    } else {
      this.db = new DatabaseSync(':memory:');
      const image = new Uint8Array(source);
      // An image taken from a file in WAL mode says so in its header; memory databases cannot use WAL.
      if (image.length > 19 && image[18] === 2 && image[19] === 2) { image[18] = 1; image[19] = 1; }
      (this.db as unknown as { deserialize(b: Uint8Array): void }).deserialize(image);
    }
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  /** The whole database as bytes (to save it encrypted). */
  serialize(): Uint8Array {
    return (this.db as unknown as { serialize(): Uint8Array }).serialize();
  }

  /** Grows with every change; lets the saver see whether there is anything to save. */
  changeCount(): number {
    const row = this.db.prepare('SELECT total_changes() AS n').get() as { n: number };
    return Number(row.n);
  }

  /** For moving a plain file: folds the WAL into the main file so the image is complete. */
  checkpoint(): void {
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;');
  }

  private migrate(): void {
    const row = this.db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
    const current = row?.user_version ?? 0;
    if (current > MIGRATIONS.length) {
      // Data saved by a newer build. Opening it here could drop what this build does not know about, and the next save would overwrite it.
      this.db.close();
      throw new NewerDataError();
    }
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(MIGRATIONS[v] ?? '');
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    }
  }

  close(): void {
    this.db.close();
  }

  list(): StoredRoom[] {
    const rows = this.db.prepare('SELECT * FROM rooms ORDER BY id').all() as unknown as RoomRow[];
    return rows.map(toRoom).filter((r): r is StoredRoom => r !== null);
  }

  get(id: number): StoredRoom | null {
    const row = this.db.prepare('SELECT * FROM rooms WHERE id = ?').get(id) as unknown as RoomRow | undefined;
    return row ? toRoom(row) : null;
  }

  /** Adds rooms, skipping ones already saved (same provider and name, any letter case). */
  add(rooms: ParsedRoom[], now: number): { added: number; alreadyThere: number; addedIds: number[] } {
    const insert = this.db.prepare('INSERT OR IGNORE INTO rooms (provider, username, added_at) VALUES (?, ?, ?)');
    const addedIds: number[] = [];
    this.db.exec('BEGIN');
    try {
      for (const r of rooms) {
        const res = insert.run(r.provider, r.username, now);
        if (Number(res.changes) > 0) addedIds.push(Number(res.lastInsertRowid));
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { added: addedIds.length, alreadyThere: rooms.length - addedIds.length, addedIds };
  }

  /** The saved picture of a room, with where it came from and when. */
  getPicture(roomId: number): SavedPicture | null {
    const row = this.db.prepare('SELECT type, bytes, source_key, version, fetched_at FROM room_pictures WHERE room_id = ?').get(roomId) as
      { type: string; bytes: Uint8Array; source_key: string; version: number; fetched_at: number } | undefined;
    return row ? { type: row.type, bytes: new Uint8Array(row.bytes), sourceKey: row.source_key, version: Number(row.version), fetchedAt: Number(row.fetched_at) } : null;
  }

  /** Where the saved picture came from and when, without the picture itself. */
  pictureInfo(roomId: number): { sourceKey: string; fetchedAt: number } | null {
    const row = this.db.prepare('SELECT source_key, fetched_at FROM room_pictures WHERE room_id = ?').get(roomId) as { source_key: string; fetched_at: number } | undefined;
    return row ? { sourceKey: row.source_key, fetchedAt: Number(row.fetched_at) } : null;
  }

  /** Keeps a picture for a room (replacing the old one). The version changes so the page knows to reload it. */
  setPicture(roomId: number, pic: { type: string; bytes: Uint8Array; sourceKey: string }, now: number): void {
    this.db.prepare(
      `INSERT INTO room_pictures (room_id, type, bytes, source_key, version, fetched_at) VALUES (?, ?, ?, ?, 1, ?)
       ON CONFLICT(room_id) DO UPDATE SET type = excluded.type, bytes = excluded.bytes, source_key = excluded.source_key,
         version = room_pictures.version + 1, fetched_at = excluded.fetched_at`,
    ).run(roomId, pic.type, pic.bytes, pic.sourceKey, now);
  }

  /** The version of every saved picture, keyed by room id. */
  pictureVersions(): Record<number, number> {
    const out: Record<number, number> = {};
    for (const r of this.db.prepare('SELECT room_id, version FROM room_pictures').all() as { room_id: number; version: number }[]) out[Number(r.room_id)] = Number(r.version);
    return out;
  }

  getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setSetting(key: string, value: string): void {
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  /** Turns a room's bell on or off. */
  setNotify(id: number, on: boolean): void {
    this.db.prepare('UPDATE rooms SET notify = ? WHERE id = ?').run(on ? 1 : 0, id);
  }

  /** Makes these saved rooms favorites (bell on), matching provider and name in any letter case. Returns how many were newly turned on. */
  markFavorites(rooms: ParsedRoom[]): number {
    const stmt = this.db.prepare('UPDATE rooms SET notify = 1 WHERE provider = ? AND username = ? COLLATE NOCASE AND notify = 0');
    let turnedOn = 0;
    this.db.exec('BEGIN');
    try {
      for (const r of rooms) turnedOn += Number(stmt.run(r.provider, r.username).changes);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return turnedOn;
  }

  /** Records that these rooms just alerted (for the repeat-alert guard). */
  markAlerted(ids: number[], now: number): void {
    const stmt = this.db.prepare('UPDATE rooms SET last_alert_at = ? WHERE id = ?');
    for (const id of ids) stmt.run(now, id);
  }

  /** Deletes a room for good. */
  delete(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM rooms WHERE id = ?').run(id).changes) > 0;
  }

  /** Records a failed check. The room keeps its last known state. */
  markFailed(id: number, error: string, now: number): void {
    this.db.prepare('UPDATE rooms SET check_failed = 1, last_error = ?, last_checked = ? WHERE id = ?').run(error, now, id);
  }

  /** Records a successful check and moves the room to its new section. */
  /**
   * After the archive window gets shorter: rooms whose next check is further away than the new window are brought
   * inside it, spread out the same way, so none waits longer than the new setting and none all come due at once.
   */
  capArchiveTimers(now: number, random: () => number = Math.random): number {
    let changed = 0;
    const update = this.db.prepare('UPDATE rooms SET next_recheck_at = ? WHERE id = ?');
    for (const r of this.list()) {
      if (r.status === 'inactive' && r.nextRecheckAt !== null && r.nextRecheckAt - now > this.archiveWindowMs) {
        update.run(nextArchiveCheck(now, this.archiveWindowMs, random()), r.id);
        changed++;
      }
    }
    return changed;
  }

  applyResult(id: number, result: CheckResult, now: number, random: () => number = Math.random): void {
    const prev = this.get(id);
    if (!prev) return;
    let status: RoomStatus = result.status;
    let detail: string | null = null;
    let reason: InactiveReason | null = null;
    let liveSince: number | null = null;
    let liveSinceExact = false;
    let lastOnline = prev.lastOnline;
    let lastOnlineDay = prev.lastOnlineDayOnly;
    let nextRecheckAt: number | null = null;

    switch (result.status) {
      case 'live':
        if (result.liveSince !== null) {
          liveSince = result.liveSince;
          liveSinceExact = result.liveSinceExact;
        } else if (prev.status === 'live' && prev.liveSince !== null) {
          liveSince = prev.liveSince; // keep "first seen live" across checks
          liveSinceExact = prev.liveSinceExact;
        } else {
          liveSince = now;
        }
        lastOnline = now;
        lastOnlineDay = false;
        break;
      case 'private':
        detail = result.detail;
        lastOnline = now;
        lastOnlineDay = false;
        break;
      case 'password': {
        detail = result.detail;
        // A long lock is treated like a hidden account. It stays archived while still locked.
        const lockedSince = prev.status === 'password' ? (prev.statusSince ?? now) : null;
        const stillArchived = prev.status === 'inactive' && prev.inactiveReason === 'password_locked';
        if (stillArchived || (lockedSince !== null && now - lockedSince > PASSWORD_LOCK_MS)) {
          status = 'inactive';
          reason = 'password_locked';
        }
        break;
      }
      case 'offline':
        if (result.lastOnline !== null) {
          // A day from a profile page never replaces an exact time the app saw itself on or after that day.
          const keepExact = result.lastOnlineDayOnly === true && prev.lastOnline !== null && !prev.lastOnlineDayOnly && prev.lastOnline >= result.lastOnline;
          if (!keepExact) {
            lastOnline = result.lastOnline;
            lastOnlineDay = result.lastOnlineDayOnly === true;
          }
        } else if (prev.status === 'live' || prev.status === 'private') {
          lastOnline = now;
          lastOnlineDay = false;
        }
        if (lastOnline !== null && now - lastOnline > LONG_INACTIVE_MS) {
          status = 'inactive';
          reason = 'offline_2y';
        }
        break;
      case 'inactive':
        reason = result.reason;
        detail = result.detail;
        break;
    }
    if (status === 'inactive') {
      // Spread rechecks across the window so archived rooms never all come due at once.
      nextRecheckAt = nextArchiveCheck(now, this.archiveWindowMs, random());
    }

    const sameState = prev.status === status && prev.inactiveReason === reason;
    const statusSince = sameState ? (prev.statusSince ?? now) : now;
    this.db.prepare(
      `UPDATE rooms SET status = ?, status_detail = ?, inactive_reason = ?, live_since = ?, live_since_exact = ?,
         last_online = ?, last_online_day = ?, status_since = ?, last_checked = ?, check_failed = 0, last_error = NULL, next_recheck_at = ? WHERE id = ?`,
    ).run(status, detail, reason, liveSince, liveSinceExact ? 1 : 0, lastOnline, lastOnlineDay ? 1 : 0, statusSince, now, nextRecheckAt, id);
    if (result.providerId && result.providerId !== prev.providerId) {
      this.db.prepare('UPDATE rooms SET provider_id = ? WHERE id = ?').run(result.providerId, id);
    }
    // Follow a rename (only sites with a permanent id report one), unless that name is already in the list.
    if (result.currentName && isValidUsername(result.currentName) && result.currentName.toLowerCase() !== prev.username.toLowerCase()) {
      this.db.prepare('UPDATE OR IGNORE rooms SET username = ? WHERE id = ?').run(result.currentName, id);
    }
  }
}

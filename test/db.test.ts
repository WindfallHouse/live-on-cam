import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { ARCHIVE_WINDOW_MS, LONG_INACTIVE_MS, NewerDataError, RoomStore } from '../src/main/db.ts';

function store() {
  const s = new RoomStore(':memory:');
  s.add([{ provider: 'chaturbate', username: 'room_a' }], 1000);
  const id = s.list()[0]?.id ?? 0;
  return { s, id };
}

test('adding skips duplicates in any letter case', () => {
  const { s } = store();
  const res = s.add([{ provider: 'chaturbate', username: 'ROOM_A' }, { provider: 'cam4', username: 'room_a' }], 2000);
  assert.equal(res.added, 1);
  assert.equal(res.alreadyThere, 1);
  assert.equal(s.list().length, 2);
  assert.equal(s.list()[1]?.status, 'not_checked');
});

test('live with an exact start keeps it; live without one keeps the first-seen time', () => {
  const { s, id } = store();
  s.applyResult(id, { status: 'live', liveSince: 500, liveSinceExact: true }, 10_000);
  assert.equal(s.get(id)?.liveSince, 500);
  assert.equal(s.get(id)?.liveSinceExact, true);
  const { s: s2, id: id2 } = store();
  s2.applyResult(id2, { status: 'live', liveSince: null, liveSinceExact: false }, 10_000);
  s2.applyResult(id2, { status: 'live', liveSince: null, liveSinceExact: false }, 20_000);
  assert.equal(s2.get(id2)?.liveSince, 10_000);
  assert.equal(s2.get(id2)?.lastOnline, 20_000);
});

test('going offline after live records the time it was last seen', () => {
  const { s, id } = store();
  s.applyResult(id, { status: 'live', liveSince: 1, liveSinceExact: true }, 10_000);
  s.applyResult(id, { status: 'offline', lastOnline: null }, 20_000);
  assert.equal(s.get(id)?.status, 'offline');
  assert.equal(s.get(id)?.lastOnline, 20_000);
  assert.equal(s.get(id)?.liveSince, null);
});

test('offline for more than two years moves to inactive', () => {
  const { s, id } = store();
  const now = LONG_INACTIVE_MS + 10_000;
  s.applyResult(id, { status: 'offline', lastOnline: 5_000 }, now);
  assert.equal(s.get(id)?.status, 'inactive');
  assert.equal(s.get(id)?.inactiveReason, 'offline_2y');
});

test('archived cams get a recheck time inside the window', () => {
  const { s, id } = store();
  s.applyResult(id, { status: 'inactive', reason: 'blocked', detail: 'region' }, 0, () => 0);
  assert.equal(s.get(id)?.nextRecheckAt, ARCHIVE_WINDOW_MS / 2);
  s.applyResult(id, { status: 'inactive', reason: 'banned', detail: 'Banned' }, 0, () => 1);
  assert.equal(s.get(id)?.nextRecheckAt, ARCHIVE_WINDOW_MS);
});

test('the archive window is a setting, and shortening it brings far-off timers inside it', () => {
  const day = 24 * 60 * 60 * 1000;
  const { s, id } = store();
  s.archiveWindowMs = 30 * day;
  s.applyResult(id, { status: 'inactive', reason: 'blocked', detail: 'region' }, 0, () => 1); // a full 30 days
  assert.equal(s.get(id)?.nextRecheckAt, 30 * day);
  s.archiveWindowMs = 7 * day;
  assert.equal(s.capArchiveTimers(0, () => 0), 1);
  assert.equal(s.get(id)?.nextRecheckAt, 3.5 * day);
  assert.equal(s.capArchiveTimers(0, () => 0), 0); // already inside: left alone
});

test('a failed check keeps the last state and sets the flag; success clears it', () => {
  const { s, id } = store();
  s.applyResult(id, { status: 'live', liveSince: 1, liveSinceExact: true }, 10);
  s.markFailed(id, 'Could not reach Chaturbate', 20);
  assert.equal(s.get(id)?.status, 'live');
  assert.equal(s.get(id)?.checkFailed, true);
  s.applyResult(id, { status: 'live', liveSince: 1, liveSinceExact: true }, 30);
  assert.equal(s.get(id)?.checkFailed, false);
  assert.equal(s.get(id)?.lastError, null);
});

test('password for more than 30 days moves to inactive and stays there while locked', async () => {
  const { PASSWORD_LOCK_MS } = await import('../src/main/db.ts');
  const { s, id } = store();
  const pw = { status: 'password' as const, detail: 'Password protected' };
  s.applyResult(id, pw, 0);
  assert.equal(s.get(id)?.statusSince, 0);
  s.applyResult(id, pw, PASSWORD_LOCK_MS); // exactly 30 days: not yet
  assert.equal(s.get(id)?.status, 'password');
  assert.equal(s.get(id)?.statusSince, 0);
  s.applyResult(id, pw, PASSWORD_LOCK_MS + 1);
  assert.equal(s.get(id)?.status, 'inactive');
  assert.equal(s.get(id)?.inactiveReason, 'password_locked');
  s.applyResult(id, pw, PASSWORD_LOCK_MS + 10);
  assert.equal(s.get(id)?.inactiveReason, 'password_locked');
  s.applyResult(id, { status: 'live', liveSince: 5, liveSinceExact: true }, PASSWORD_LOCK_MS + 20);
  assert.equal(s.get(id)?.status, 'live');
});

test('delete removes the cam', () => {
  const { s, id } = store();
  assert.equal(s.delete(id), true);
  assert.equal(s.get(id), null);
  assert.equal(s.delete(id), false);
});

test('a database from the first version upgrades and keeps its cams', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const path = join(mkdtempSync(join(tmpdir(), 'lcc-')), 'v1.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE rooms (id INTEGER PRIMARY KEY, provider TEXT NOT NULL, username TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'not_checked',
    status_detail TEXT, inactive_reason TEXT, live_since INTEGER, live_since_exact INTEGER NOT NULL DEFAULT 0, last_online INTEGER, last_checked INTEGER,
    check_failed INTEGER NOT NULL DEFAULT 0, last_error TEXT, next_recheck_at INTEGER, note TEXT, added_at INTEGER NOT NULL, notify INTEGER NOT NULL DEFAULT 0,
    last_alert_at INTEGER, person_id INTEGER);
    CREATE UNIQUE INDEX rooms_provider_username ON rooms(provider, username COLLATE NOCASE);
    INSERT INTO rooms (provider, username, status, last_checked, added_at) VALUES ('chaturbate', 'old_room', 'password', 500, 1);
    PRAGMA user_version = 1;`);
  old.close();
  const s = new RoomStore(path);
  const r = s.list()[0];
  assert.equal(r?.username, 'old_room');
  assert.equal(r?.status, 'password');
  assert.equal(r?.statusSince, 500);
  s.close();
});

test('add reports the ids it created', () => {
  const s = new RoomStore(':memory:');
  const res = s.add([{ provider: 'chaturbate', username: 'x1' }, { provider: 'chaturbate', username: 'X1' }, { provider: 'cam4', username: 'x2' }], 0);
  assert.equal(res.added, 2);
  assert.deepEqual(res.addedIds, s.list().map((r) => r.id));
});

test('settings are stored and overwritten', () => {
  const s = new RoomStore(':memory:');
  assert.equal(s.getSetting('quietAfterDays'), null);
  s.setSetting('quietAfterDays', '14');
  s.setSetting('quietAfterDays', '10');
  assert.equal(s.getSetting('quietAfterDays'), '10');
});

test('a last-online day never replaces an exact time seen on or after it, but a later day does', () => {
  const s = new RoomStore(':memory:');
  s.add([{ provider: 'myfreecams', username: 'Ann' }], 0);
  const id = s.list()[0]!.id;
  const day = Date.UTC(2026, 11, 4, 8);
  s.applyResult(id, { status: 'offline', lastOnline: day, lastOnlineDayOnly: true }, day + 1000);
  assert.equal(s.get(id)?.lastOnline, day);
  assert.equal(s.get(id)?.lastOnlineDayOnly, true);
  // Seen live, then offline: exact.
  s.applyResult(id, { status: 'live', liveSince: null, liveSinceExact: false }, day + 5 * 3600_000);
  s.applyResult(id, { status: 'offline', lastOnline: null }, day + 6 * 3600_000);
  assert.equal(s.get(id)?.lastOnline, day + 6 * 3600_000);
  assert.equal(s.get(id)?.lastOnlineDayOnly, false);
  // The same day from the profile keeps the exact time.
  s.applyResult(id, { status: 'offline', lastOnline: day, lastOnlineDayOnly: true }, day + 7 * 3600_000);
  assert.equal(s.get(id)?.lastOnline, day + 6 * 3600_000);
  assert.equal(s.get(id)?.lastOnlineDayOnly, false);
  // A later day (she broadcast while the app was closed) wins.
  const next = day + 2 * 86400_000;
  s.applyResult(id, { status: 'offline', lastOnline: next, lastOnlineDayOnly: true }, next + 3600_000);
  assert.equal(s.get(id)?.lastOnline, next);
  assert.equal(s.get(id)?.lastOnlineDayOnly, true);
});

test('cams saved as "blocked" by an older version become Inactive with the reason "blocked"', () => {
  const { s, id } = store();
  const raw = (s as unknown as { db: { exec(sql: string): void } }).db;
  raw.exec(`UPDATE rooms SET status = 'blocked', inactive_reason = NULL, status_detail = 'region'; DROP TABLE room_pictures; PRAGMA user_version = 5;`);
  const reopened = new RoomStore(s.serialize());
  const room = reopened.get(id);
  assert.equal(room?.status, 'inactive');
  assert.equal(room?.inactiveReason, 'blocked');
  assert.equal(room?.statusDetail, 'region');
});

test('data saved by a newer build is refused, not opened', () => {
  const { s } = store();
  const image = s.serialize();
  const raw = new DatabaseSync(':memory:');
  (raw as unknown as { deserialize(b: Uint8Array): void }).deserialize(new Uint8Array(image));
  raw.exec('PRAGMA user_version = 9999');
  const newer = (raw as unknown as { serialize(): Uint8Array }).serialize();
  assert.throws(() => new RoomStore(newer), NewerDataError);
  assert.doesNotThrow(() => new RoomStore(image));
});

test('markFavorites turns the bell on for saved cams, in any letter case, and counts only new ones', () => {
  const s = new RoomStore(':memory:');
  s.add([{ provider: 'chaturbate', username: 'Fav_One' }, { provider: 'cam4', username: 'fav_two' }, { provider: 'cam4', username: 'plain' }], 1000);
  const first = s.markFavorites([{ provider: 'chaturbate', username: 'fav_one' }, { provider: 'cam4', username: 'FAV_TWO' }, { provider: 'chaturbate', username: 'not_saved' }]);
  assert.equal(first, 2);
  const on = s.list().filter((r) => r.notify).map((r) => r.username).sort();
  assert.deepEqual(on, ['Fav_One', 'fav_two']);
  // Already on: nothing new, and nothing is ever turned off.
  assert.equal(s.markFavorites([{ provider: 'chaturbate', username: 'Fav_One' }]), 0);
  assert.equal(s.list().filter((r) => r.notify).length, 2);
  // The same provider name on another site is a different cam.
  assert.equal(s.markFavorites([{ provider: 'chaturbate', username: 'plain' }]), 0);
});

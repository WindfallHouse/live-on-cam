import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { backupDue, listBackups, makeBackup } from '../src/main/backups.ts';
import { DB_FILE, ENC_FILE } from '../src/main/datafolder.ts';
import { RoomStore } from '../src/main/db.ts';
import { type KeyStore, Saver, openStorage, setAside, unlockWithRecovery } from '../src/main/storage.ts';
import { DamagedFileError, WrongKeyError, decrypt, encrypt, newKey, parseRecoveryKey, recoveryKey } from '../src/main/vault.ts';

const dir = () => mkdtempSync(join(tmpdir(), 'lcc-'));
function memKeys(): KeyStore & { key: Buffer | null } {
  const k: KeyStore & { key: Buffer | null } = { key: null, load: async () => k.key, save: async (key) => { k.key = Buffer.from(key); } };
  return k;
}
const room = (username: string) => ({ provider: 'chaturbate' as const, username });

test('encrypt and decrypt; wrong key and tampering are caught', () => {
  const key = newKey();
  const data = new TextEncoder().encode('hello '.repeat(1000));
  const file = encrypt(data, key);
  assert.ok(!file.includes(Buffer.from('hello')));
  assert.deepEqual(decrypt(file, key), data);
  assert.throws(() => decrypt(file, newKey()), WrongKeyError);
  const bad = Buffer.from(file);
  bad[bad.length - 1] = (bad[bad.length - 1] ?? 0) ^ 1;
  assert.throws(() => decrypt(bad, key), DamagedFileError);
  const badHead = Buffer.from(file);
  badHead[20] = (badHead[20] ?? 0) ^ 1; // inside the IV, which is authenticated
  assert.throws(() => decrypt(badHead, key), DamagedFileError);
});

test('recovery key: round trip, forgiving input, typos caught', () => {
  const key = newKey();
  const text = recoveryKey(key);
  assert.match(text, /^([A-Z2-7]{4}-){13}[A-Z2-7]{4}$/);
  assert.ok(parseRecoveryKey(text)?.equals(key));
  assert.ok(parseRecoveryKey(` ${text.toLowerCase().replace(/-/g, ' ')} `)?.equals(key));
  const typo = text.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'));
  assert.equal(parseRecoveryKey(typo), null);
  assert.equal(parseRecoveryKey('ABCD'), null);
});

test('first run with an existing plain database encrypts it and removes the plain file', async () => {
  const d = dir();
  const plain = new RoomStore(join(d, DB_FILE));
  plain.add([room('ann'), room('bea')], 1);
  plain.close(); // leaves the WAL files behind, like a real quit
  const keys = memKeys();
  const r = await openStorage(d, keys);
  assert.equal(r.kind, 'ready');
  if (r.kind !== 'ready') return;
  assert.equal(r.encryptedNow, true);
  assert.ok(r.key && keys.key?.equals(r.key));
  assert.deepEqual(r.store.list().map((x) => x.username), ['ann', 'bea']);
  assert.ok(!existsSync(join(d, DB_FILE)) && !existsSync(join(d, `${DB_FILE}-wal`)));
  assert.ok(!readFileSync(join(d, ENC_FILE)).includes(Buffer.from('ann')));
  r.store.close();

  // Next launch reads the encrypted file with the Keychain key.
  const again = await openStorage(d, keys);
  assert.ok(again.kind === 'ready' && again.store.list().length === 2 && !again.encryptedNow);
});

test('changes are saved, and a damaged latest save falls back to the previous one', async () => {
  const d = dir();
  const keys = memKeys();
  const r = await openStorage(d, keys);
  assert.ok(r.kind === 'ready' && r.key);
  if (r.kind !== 'ready' || !r.key) return;
  const saver = new Saver(r.store, r.key, join(d, ENC_FILE));
  assert.equal(saver.saveIfChanged(), false);
  r.store.add([room('cleo')], 1);
  assert.equal(saver.saveIfChanged(), true);
  r.store.add([room('dora')], 1);
  assert.equal(saver.saveIfChanged(), true);
  assert.equal(saver.saveIfChanged(), false);

  writeFileSync(join(d, ENC_FILE), 'half written');
  const back = await openStorage(d, keys);
  assert.ok(back.kind === 'ready' && back.usedPrevious);
  if (back.kind === 'ready') assert.deepEqual(back.store.list().map((x) => x.username), ['cleo']);
});

test('no key in the Keychain locks the data; the recovery key opens it and restores the Keychain', async () => {
  const d = dir();
  const keys = memKeys();
  const r = await openStorage(d, keys);
  assert.ok(r.kind === 'ready' && r.key);
  if (r.kind !== 'ready' || !r.key) return;
  const recovery = recoveryKey(r.key);
  r.store.add([room('eve')], 1);
  new Saver(r.store, r.key, join(d, ENC_FILE)).saveNow();

  const newMac = memKeys();
  const locked = await openStorage(d, newMac);
  assert.ok(locked.kind === 'locked' && locked.reason === 'no_key');
  await assert.rejects(unlockWithRecovery(d, newMac, recoveryKey(newKey())), /different data/);
  await assert.rejects(unlockWithRecovery(d, newMac, 'nonsense'), /not a valid recovery key/);
  const open = await unlockWithRecovery(d, newMac, recovery);
  assert.ok(open.kind === 'ready' && open.store.list()[0]?.username === 'eve');
  assert.ok(newMac.key?.equals(r.key));

  newMac.key = newKey();
  const wrong = await openStorage(d, newMac);
  assert.ok(wrong.kind === 'locked' && wrong.reason === 'wrong_key');
  // Starting over keeps the unreadable data, moved aside.
  const name = setAside(d, 0);
  assert.ok(existsSync(join(d, name)));
  assert.equal((await openStorage(d, newMac)).kind, 'ready');
});

test('without a Keychain the database stays a plain file, as before', async () => {
  const d = dir();
  const r = await openStorage(d, null);
  assert.ok(r.kind === 'ready' && r.key === null);
  assert.ok(existsSync(join(d, DB_FILE)));
  const broken: KeyStore = { load: async () => null, save: async () => { throw new Error('denied'); } };
  const r2 = await openStorage(dir(), broken);
  assert.ok(r2.kind === 'ready' && r2.key === null);
});

test('backups: weekly, newest four kept', () => {
  const d = join(dir(), 'Backups');
  assert.equal(backupDue(d, Date.now()), true);
  const files = [];
  for (let i = 0; i < 6; i++) {
    const b = makeBackup(d, Buffer.from(`data ${i}`), Date.UTC(2026, 0, 1 + i * 7));
    utimesSync(b.path, new Date(Date.UTC(2026, 0, 1 + i * 7)), new Date(Date.UTC(2026, 0, 1 + i * 7)));
    files.push(b.file);
  }
  const kept = listBackups(d);
  assert.equal(kept.length, 4);
  assert.deepEqual(kept.map((b) => b.file), files.slice(2).reverse());
  assert.equal(backupDue(d, Date.UTC(2026, 0, 36) + 3600_000), false);
  assert.equal(backupDue(d, Date.UTC(2026, 0, 43)), true);
  assert.ok(existsSync(join(d, '.metadata_never_index')));
});

test('backups: safety copies are kept apart and never push out weekly ones', () => {
  const d = join(dir(), 'Backups');
  const weekly = [0, 1, 2, 3].map((i) => makeBackup(d, Buffer.from(`w${i}`), Date.UTC(2026, 0, 1 + i * 7)).file);
  for (let i = 0; i < 5; i++) makeBackup(d, Buffer.from(`s${i}`), Date.UTC(2026, 1, 1 + i), 'safety');
  const all = listBackups(d);
  assert.equal(all.filter((b) => b.kind === 'weekly').length, 4);
  assert.equal(all.filter((b) => b.kind === 'safety').length, 3);
  for (const f of weekly) assert.ok(existsSync(join(d, f)), f);
  assert.equal(readdirSync(d).some((f) => f.endsWith('.tmp')), false);
});

test('backups: a safety copy does not count as the weekly backup being done', () => {
  const d = join(dir(), 'Backups');
  makeBackup(d, Buffer.from('s'), Date.now(), 'safety');
  assert.equal(backupDue(d, Date.now()), true);
});

test('a Keychain that refuses to give the key locks the data, and says why', async () => {
  const d = dir();
  const keys = memKeys();
  const r = await openStorage(d, keys);
  assert.ok(r.kind === 'ready');
  const refusing: KeyStore = { load: async () => { throw new Error('User canceled'); }, save: async () => undefined };
  const locked = await openStorage(d, refusing);
  assert.ok(locked.kind === 'locked' && locked.reason === 'no_key');
  if (locked.kind === 'locked') assert.match(locked.detail, /User canceled/);
});

test('the recovery key fallback on the Touch ID screen accepts only this data\'s key', async () => {
  const { recoveryMatches } = await import('../src/main/storage.ts');
  const key = newKey();
  const text = recoveryKey(key);
  assert.equal(recoveryMatches(text, key), true);
  assert.equal(recoveryMatches(` ${text.toLowerCase().replace(/-/g, ' ')} `, key), true);
  assert.equal(recoveryMatches(recoveryKey(newKey()), key), false);
  assert.equal(recoveryMatches('nonsense', key), false);
  assert.equal(recoveryMatches(text, null), false);
  assert.equal(recoveryMatches(42, key), false);
});

test('Touch ID is asked for only when the setting is on and the data has a key', async () => {
  const { needsTouchId, TOUCH_ID_SETTING } = await import('../src/main/storage.ts');
  const store = new RoomStore(':memory:');
  const key = newKey();
  assert.equal(needsTouchId({ store, key }), false);
  store.setSetting(TOUCH_ID_SETTING, '1');
  assert.equal(needsTouchId({ store, key }), true);
  assert.equal(needsTouchId({ store, key: null }), false); // no recovery key to fall back on
  store.setSetting(TOUCH_ID_SETTING, '');
  assert.equal(needsTouchId({ store, key }), false);
});

test('a saved picture is never readable in the files on disk, and survives a reopen', async () => {
  const d = dir();
  const keys = memKeys();
  const r = await openStorage(d, keys);
  assert.ok(r.kind === 'ready' && r.key);
  if (r.kind !== 'ready' || !r.key) return;
  r.store.add([room('fay')], 1);
  const id = r.store.list()[0]?.id ?? 0;
  const marker = 'MADE_UP_PICTURE_MARKER_42';
  const fake = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(marker), Buffer.alloc(200, 7)]);
  r.store.setPicture(id, { type: 'image/jpeg', bytes: new Uint8Array(fake), sourceKey: 'k' }, 5);
  const saver = new Saver(r.store, r.key, join(d, ENC_FILE));
  saver.saveNow();
  saver.saveNow();
  const onDisk = readdirSync(d).map((f) => readFileSync(join(d, f)));
  for (const bytes of onDisk) {
    assert.equal(bytes.includes(Buffer.from(marker)), false);
  }
  // Backups are the same encrypted bytes.
  assert.equal(Buffer.from(saver.encrypted()).includes(Buffer.from(marker)), false);
  const back = await openStorage(d, keys);
  assert.ok(back.kind === 'ready');
  if (back.kind === 'ready') assert.equal(back.store.getPicture(id)?.bytes.length, fake.length);
});

test('backup folder: remembered in the app folder, default when removed, never inside or around the data folder', async () => {
  const { readBackupLocation, writeBackupLocation, backupFolderFor, backupFolderProblem, backupUnavailable, BACKUP_FOLDER } = await import('../src/main/datafolder.ts');
  const app = dir();
  assert.equal(readBackupLocation(app), null);
  writeBackupLocation(app, '/tmp/somewhere/LiveOnCam Backups');
  assert.equal(readBackupLocation(app), '/tmp/somewhere/LiveOnCam Backups');
  writeBackupLocation(app, null);
  assert.equal(readBackupLocation(app), null);
  assert.equal(backupFolderFor('/Volumes/Disk'), `/Volumes/Disk/${BACKUP_FOLDER}`);
  assert.equal(backupFolderFor(`/Volumes/Disk/${BACKUP_FOLDER}`), `/Volumes/Disk/${BACKUP_FOLDER}`);
  const data = join(dir(), 'data');
  mkdirSync(data);
  assert.match(backupFolderProblem(join(data, 'Backups'), data) ?? '', /apart/);
  assert.match(backupFolderProblem(data, data) ?? '', /apart/);
  assert.match(backupFolderProblem(dirname(data), data) ?? '', /apart/);
  const elsewhere = dir();
  assert.equal(backupFolderProblem(join(elsewhere, BACKUP_FOLDER), data), null);
  // A missing parent (an unplugged drive) is a problem; a missing folder in an existing parent is made when needed.
  assert.match(backupUnavailable(join(elsewhere, 'gone', 'Backups')) ?? '', /not found/);
});

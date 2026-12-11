import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENC_FILE, folderProblem, hasAppData, LOCATION_FILE, readLocation, targetFolder, writeLocation } from '../src/main/datafolder.ts';
import { RoomStore } from '../src/main/db.ts';
import { moveData } from '../src/main/relocate.ts';
import { encrypt, newKey } from '../src/main/vault.ts';

const tmp = (): string => mkdtempSync(join(tmpdir(), 'lcc-reloc-'));

function sampleData(): { key: Buffer; encrypted: Buffer } {
  const store = new RoomStore(':memory:');
  store.add([{ provider: 'chaturbate', username: 'made_up_room' }], 0);
  const key = newKey();
  return { key, encrypted: encrypt(store.serialize(), key) };
}

test('the pointer to the data folder is written, read and cleared', () => {
  const app = tmp();
  assert.equal(readLocation(app), null);
  writeLocation(app, '/Volumes/Made Up Drive/LiveOnCam');
  assert.equal(readLocation(app), '/Volumes/Made Up Drive/LiveOnCam');
  writeLocation(app, null);
  assert.equal(readLocation(app), null);
  assert.ok(!existsSync(join(app, LOCATION_FILE)));
});

test('a damaged or odd pointer file is ignored', () => {
  const app = tmp();
  writeFileSync(join(app, LOCATION_FILE), '{not json');
  assert.equal(readLocation(app), null);
  writeFileSync(join(app, LOCATION_FILE), JSON.stringify({ dataDir: 'relative/path' }));
  assert.equal(readLocation(app), null);
  writeFileSync(join(app, LOCATION_FILE), JSON.stringify({ dataDir: 5 }));
  assert.equal(readLocation(app), null);
});

test('folderProblem says what is wrong, or nothing', () => {
  const dir = tmp();
  assert.equal(folderProblem(dir), null);
  assert.match(folderProblem(join(dir, 'missing')) ?? '', /not found/);
  const file = join(dir, 'a-file');
  writeFileSync(file, 'x');
  assert.match(folderProblem(file) ?? '', /not a folder/);
  assert.deepEqual(readdirSync(dir), ['a-file']); // the write test leaves nothing behind
});

test('the data goes in a LiveOnCam folder inside the one that was picked', () => {
  const picked = tmp();
  assert.equal(targetFolder(picked), join(picked, 'LiveOnCam'));
  const named = join(picked, 'LiveOnCam');
  mkdirSync(named);
  assert.equal(targetFolder(named), named); // already the right folder
  writeFileSync(join(picked, ENC_FILE), 'x');
  assert.equal(targetFolder(picked), picked); // already holds data: use it as it is
});

test('moving writes a proven copy, points at it and leaves a note in the old folder', () => {
  const app = tmp(); const dest = join(tmp(), 'LiveOnCam');
  const { key, encrypted } = sampleData();
  const r = moveData({ appDir: app, from: app, dest, encrypted, key, replaceExisting: false, now: 1 });
  assert.equal(r.movedAside, null);
  assert.deepEqual(readFileSync(join(dest, ENC_FILE)), encrypted);
  assert.equal(readLocation(app), dest);
  assert.match(readFileSync(join(app, 'MOVED.txt'), 'utf8'), /Live & On Cam/);
});

test('moving back to the default folder clears the pointer and the stale note', () => {
  const app = tmp(); const away = join(tmp(), 'LiveOnCam');
  const { key, encrypted } = sampleData();
  moveData({ appDir: app, from: app, dest: away, encrypted, key, replaceExisting: false, now: 1 });
  const back = moveData({ appDir: app, from: away, dest: app, encrypted, key, replaceExisting: true, now: 2 });
  assert.match(back.movedAside ?? '', /^unreadable /); // the old copy in the default folder was put aside, not deleted
  assert.equal(readLocation(app), null);
  assert.ok(!existsSync(join(app, 'MOVED.txt')));
  assert.ok(hasAppData(app));
});

test('a failed move changes nothing: no pointer, folder untouched', () => {
  const app = tmp();
  const { key, encrypted } = sampleData();
  const wrongKey = newKey();
  assert.throws(() => moveData({ appDir: app, from: app, dest: join(tmp(), 'x'), encrypted, key: wrongKey, replaceExisting: false, now: 1 }));
  assert.equal(readLocation(app), null);
  void key;
});

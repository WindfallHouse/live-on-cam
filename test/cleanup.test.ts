import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearCleanup, CLEANUP_FILE, ownNames, readCleanup, trashCleanup, writeCleanup } from '../src/main/cleanup.ts';

const tmp = (): string => mkdtempSync(join(tmpdir(), 'lcc-clean-'));
/** A stand-in for the Trash: moves the item into a folder. */
function fakeTrash(): { dir: string; trash: (p: string) => Promise<void> } {
  const dir = tmp();
  return { dir, trash: async (p) => { renameSync(p, join(dir, `${Math.random()}`)); } };
}

test('only this app\'s own data files are ever offered', () => {
  assert.deepEqual(ownNames(['live-on-cam.lcdb', 'live-on-cam.lcdb.prev', 'unreadable 2026-12-06-10-00-00.lcdb', 'unreadable 2026-12-06-10-00-00.lcdb.prev', 'MOVED.txt']).length, 5);
  assert.deepEqual(ownNames(['key.bin', 'location.json', 'photo.jpg', 'notes.txt', 'live-on-cam.sqlite', '../live-on-cam.lcdb']), []);
});

test('the data in use is never listed, even if the pointer file says so', () => {
  const app = tmp(); const old = tmp();
  writeFileSync(join(old, 'live-on-cam.lcdb'), 'x'); writeFileSync(join(old, 'MOVED.txt'), 'x');
  writeCleanup(app, [{ dir: old, names: ['live-on-cam.lcdb', 'MOVED.txt'] }]);
  assert.deepEqual(readCleanup(app, tmp())[0]?.names.sort(), ['MOVED.txt', 'live-on-cam.lcdb']);
  assert.deepEqual(readCleanup(app, old)[0]?.names, ['MOVED.txt']); // the old folder became the live one again
});

test('trashing removes the files, and the folder only when nothing else is in it', async () => {
  const app = tmp(); const alone = tmp(); const shared = tmp();
  for (const d of [alone, shared]) { writeFileSync(join(d, 'live-on-cam.lcdb'), 'x'); writeFileSync(join(d, 'MOVED.txt'), 'x'); }
  writeFileSync(join(alone, '.metadata_never_index'), '');
  writeFileSync(join(shared, 'my-own-notes.txt'), 'keep me');
  const t = fakeTrash();
  const items = [{ dir: alone, names: ['live-on-cam.lcdb', 'MOVED.txt'] }, { dir: shared, names: ['live-on-cam.lcdb', 'MOVED.txt'] }];
  const n = await trashCleanup(items, app, t.trash);
  assert.equal(n, 4);
  assert.ok(!existsSync(alone)); // went to the Trash with its folder
  assert.deepEqual(readdirSync(shared), ['my-own-notes.txt']);
});

test('the app folder itself is never trashed', async () => {
  const app = tmp();
  writeFileSync(join(app, 'live-on-cam.lcdb'), 'x'); writeFileSync(join(app, 'key.bin'), 'k');
  await trashCleanup([{ dir: app, names: ['live-on-cam.lcdb'] }], app, fakeTrash().trash);
  assert.deepEqual(readdirSync(app), ['key.bin']);
});

test('a file that cannot be trashed is left, not fatal', async () => {
  const dir = tmp(); writeFileSync(join(dir, 'MOVED.txt'), 'x');
  const n = await trashCleanup([{ dir, names: ['MOVED.txt'] }], tmp(), async () => { throw new Error('no'); });
  assert.equal(n, 0);
  assert.ok(existsSync(join(dir, 'MOVED.txt')));
});

test('nothing to offer clears the pending file; a damaged one is ignored', () => {
  const app = tmp();
  writeCleanup(app, []);
  assert.ok(!existsSync(join(app, CLEANUP_FILE)));
  writeFileSync(join(app, CLEANUP_FILE), '{bad');
  assert.deepEqual(readCleanup(app, app), []);
  writeCleanup(app, [{ dir: app, names: ['MOVED.txt'] }]);
  clearCleanup(app);
  assert.ok(!existsSync(join(app, CLEANUP_FILE)));
  void mkdirSync;
});

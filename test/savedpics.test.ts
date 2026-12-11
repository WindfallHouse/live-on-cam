import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RoomStore } from '../src/main/db.ts';
import { MAX_KEPT_BYTES, MAX_SOURCE_BYTES, PICTURE_REFRESH_MS, PICTURE_RETRY_MS, PictureSaver, sourceKey } from '../src/main/savedpics.ts';
import { fakeHttp, type Route } from './helpers.ts';

const URL_A = 'https://img.example.com/p/a.jpg';
const jpeg = (extra: Partial<Route> = {}): Route => ({ status: 200, headers: { 'content-type': 'image/jpeg' }, bytes: 1000, ...extra });

function setup(routes: Record<string, Route>, shrink: ConstructorParameters<typeof PictureSaver>[0]['shrink'] = (b) => ({ type: 'image/jpeg', bytes: b.slice(0, 10) })) {
  const store = new RoomStore(':memory:');
  store.add([{ provider: 'chaturbate', username: 'room_a' }], 0);
  const id = store.list()[0]?.id ?? 0;
  let t = 1_000_000;
  const { http, calls } = fakeHttp(routes);
  let changes = 0;
  const saver = new PictureSaver({ store, http, shrink, now: () => t, onChange: () => { changes++; } });
  return { store, id, saver, calls, advance: (ms: number) => { t += ms; }, changes: () => changes };
}

test('a signed address is compared without its query', () => {
  assert.equal(sourceKey('https://a.example/x/y.jpg?Expires=1&Signature=z'), 'https://a.example/x/y.jpg');
  assert.equal(sourceKey('https://a.example/x/y.jpg'), 'https://a.example/x/y.jpg');
});

test('a new picture is fetched, shrunk and saved with its version', async () => {
  const { store, id, saver, changes } = setup({ [URL_A]: jpeg() });
  await saver.consider(id, URL_A);
  const pic = store.getPicture(id);
  assert.equal(pic?.bytes.length, 10);
  assert.equal(pic?.version, 1);
  assert.equal(changes(), 1);
  assert.deepEqual(store.pictureVersions(), { [id]: 1 });
});

test('the same picture is not fetched again until it is old, even when its signed address changes', async () => {
  const { id, saver, calls, advance } = setup({ [URL_A]: jpeg(), [`${URL_A}?Expires=2`]: jpeg() });
  await saver.consider(id, URL_A);
  await saver.consider(id, `${URL_A}?Expires=2`);
  assert.equal(calls.length, 1);
  advance(PICTURE_REFRESH_MS + 1);
  await saver.consider(id, `${URL_A}?Expires=2`);
  assert.equal(calls.length, 2);
});

test('a different picture replaces the old one and bumps the version', async () => {
  const URL_B = 'https://img.example.com/p/b.jpg';
  const { store, id, saver } = setup({ [URL_A]: jpeg(), [URL_B]: jpeg() });
  await saver.consider(id, URL_A);
  await saver.consider(id, URL_B);
  assert.equal(store.getPicture(id)?.version, 2);
  assert.equal(store.getPicture(id)?.sourceKey, URL_B);
});

test('bad answers keep what is saved and are not retried for a few hours', async () => {
  const { store, id, saver, calls, advance } = setup({ [URL_A]: { status: 404 } });
  await saver.consider(id, URL_A);
  await saver.consider(id, URL_A);
  assert.equal(calls.length, 1);
  assert.equal(store.getPicture(id), null);
  advance(PICTURE_RETRY_MS + 1);
  await saver.consider(id, URL_A);
  assert.equal(calls.length, 2);
});

test('not an image, too big, or unreadable and too large to keep: nothing is saved', async () => {
  for (const route of [jpeg({ headers: { 'content-type': 'text/html' } }), jpeg({ bytes: MAX_SOURCE_BYTES + 1 }), jpeg({ bytes: MAX_KEPT_BYTES + 1 })]) {
    const { store, id, saver } = setup({ [URL_A]: route }, () => null);
    await saver.consider(id, URL_A);
    assert.equal(store.getPicture(id), null);
  }
});

test('a picture that cannot be shrunk is kept as it is when it is small', async () => {
  const { store, id, saver } = setup({ [URL_A]: jpeg({ bytes: 500 }) }, () => null);
  await saver.consider(id, URL_A);
  assert.equal(store.getPicture(id)?.bytes.length, 500);
});

test('a picture goes with its cam', async () => {
  const { store, id, saver } = setup({ [URL_A]: jpeg() });
  await saver.consider(id, URL_A);
  store.delete(id);
  assert.equal(store.getPicture(id), null);
  assert.deepEqual(store.pictureVersions(), {});
});

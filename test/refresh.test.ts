import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RoomStore } from '../src/main/db.ts';
import type { Provider } from '../src/main/providers/types.ts';
import { Http } from '../src/main/providers/http.ts';
import { chaturbate } from '../src/main/providers/chaturbate.ts';
import { runRefresh } from '../src/main/refresh.ts';
import { fakeHttp } from './helpers.ts';

test('checks live cams first, saves results, and keeps state on failure', async () => {
  const store = new RoomStore(':memory:');
  store.add([{ provider: 'chaturbate', username: 'off_1' }, { provider: 'chaturbate', username: 'live_1' }, { provider: 'chaturbate', username: 'broken_1' }, { provider: 'stripchat', username: 'later_1' }], 0);
  const [off, live, broken] = store.list();
  store.applyResult(off!.id, { status: 'offline', lastOnline: 1 }, 1);
  store.applyResult(live!.id, { status: 'live', liveSince: 1, liveSinceExact: true }, 1);
  store.applyResult(broken!.id, { status: 'offline', lastOnline: 1 }, 1);

  const order: string[] = [];
  const fake: Provider = {
    id: 'chaturbate', host: 'chaturbate.com',
    async check(name) {
      order.push(name);
      if (name === 'broken_1') throw new TypeError('fetch failed');
      return { status: 'offline', lastOnline: null };
    },
  };
  const { http } = fakeHttp({});
  const phases: string[] = [];
  const res = await runRefresh({ store, http, providers: { chaturbate: fake }, onProgress: (p, d, t) => phases.push(`${p} ${d}/${t}`) });

  assert.deepEqual(order, ['live_1', 'off_1', 'broken_1']);
  assert.deepEqual({ ...res, timing: undefined }, { checked: 2, failed: 1, ids: [live!.id, off!.id, broken!.id], stopped: false, timing: undefined });
  assert.equal(res.timing.sites.chaturbate?.rooms, 3);
  assert.equal(res.timing.sites.chaturbate?.failed, 1);
  assert.deepEqual(res.timing.phases.map((p) => [p.phase, p.rooms]), [['live', 1], ['offline', 2]]);
  assert.equal(store.get(broken!.id)?.checkFailed, true);
  assert.equal(store.get(broken!.id)?.lastError, 'Could not reach Chaturbate');
  assert.equal(store.get(live!.id)?.status, 'offline');
  assert.equal(store.list().find((r) => r.provider === 'stripchat')?.status, 'not_checked'); // no provider yet: untouched
  assert.deepEqual(phases, ['live 0/1', 'live 1/1', 'offline 0/2', 'offline 1/2', 'offline 2/2']);
});

test('a targeted run checks only the given cams, archived ones included', async () => {
  const store = new RoomStore(':memory:');
  store.add([{ provider: 'chaturbate', username: 'new_1' }, { provider: 'chaturbate', username: 'other_1' }, { provider: 'chaturbate', username: 'arch_1' }], 0);
  const [n, , a] = store.list();
  store.applyResult(a!.id, { status: 'inactive', reason: 'blocked', detail: 'region' }, 0, () => 1); // not due for days
  const seen: string[] = [];
  const fake: Provider = { id: 'chaturbate', host: 'chaturbate.com', async check(name) { seen.push(name); return { status: 'offline', lastOnline: null }; } };
  const { http } = fakeHttp({});
  await runRefresh({ store, http, providers: { chaturbate: fake }, onlyIds: [n!.id, a!.id] });
  assert.deepEqual(seen.sort(), ['arch_1', 'new_1']);
});

test('quiet cams are skipped unless the run includes them; unknown last-online is never quiet', async () => {
  const DAY = 86_400_000;
  const now = 100 * DAY;
  const store = new RoomStore(':memory:');
  store.add([{ provider: 'chaturbate', username: 'recent' }, { provider: 'chaturbate', username: 'quiet' }, { provider: 'chaturbate', username: 'unknown' }], 0);
  const [recent, quiet, unknown] = store.list();
  store.applyResult(recent!.id, { status: 'offline', lastOnline: now - 5 * DAY }, now);
  store.applyResult(quiet!.id, { status: 'offline', lastOnline: now - 30 * DAY }, now);
  store.applyResult(unknown!.id, { status: 'offline', lastOnline: null }, now);
  const seen: string[] = [];
  const fake: Provider = { id: 'chaturbate', host: 'chaturbate.com', async check(name) { seen.push(name); return { status: 'offline', lastOnline: null }; } };
  const { http } = fakeHttp({});
  const base = { store, http, providers: { chaturbate: fake }, now: () => now, quietAfterMs: 21 * DAY };
  await runRefresh({ ...base, includeQuiet: false });
  assert.deepEqual(seen.sort(), ['recent', 'unknown']);
  seen.length = 0;
  const phases: string[] = [];
  await runRefresh({ ...base, includeQuiet: true, onProgress: (p, d) => { if (d === 0) phases.push(p); } });
  assert.deepEqual(seen.sort(), ['quiet', 'recent', 'unknown']);
  assert.deepEqual(phases, ['offline', 'quiet']); // quiet rooms come after the recent ones
});

function cascadeFixture() {
  const store = new RoomStore(':memory:');
  store.add([
    { provider: 'chaturbate', username: 'live_1' }, { provider: 'chaturbate', username: 'priv_1' },
    { provider: 'chaturbate', username: 'recent_1' }, { provider: 'chaturbate', username: 'arch_due' }, { provider: 'chaturbate', username: 'arch_later' },
  ], 0);
  const [live, priv, recent, due, later] = store.list();
  store.applyResult(live!.id, { status: 'live', liveSince: 1, liveSinceExact: true }, 1);
  store.applyResult(priv!.id, { status: 'private', detail: 'Private show' }, 1);
  store.applyResult(recent!.id, { status: 'offline', lastOnline: 1 }, 1);
  store.applyResult(due!.id, { status: 'inactive', reason: 'blocked', detail: 'region' }, 0, () => 0); // due at half a week
  store.applyResult(later!.id, { status: 'inactive', reason: 'blocked', detail: 'region' }, 1_000_000, () => 1); // a full week after 1_000_000
  const seen: string[] = [];
  const fake: Provider = { id: 'chaturbate', host: 'chaturbate.com', async check(name) { seen.push(name); return { status: 'offline', lastOnline: 1 }; } };
  return { store, fake, seen, now: () => 4 * 24 * 60 * 60 * 1000 };
}

test('a scheduled run can leave live and private cams to their own faster pass', async () => {
  const { store, fake, seen, now } = cascadeFixture();
  const { http } = fakeHttp({});
  await runRefresh({ store, http, providers: { chaturbate: fake }, now, includeActive: false });
  assert.deepEqual([...seen].sort(), ['arch_due', 'recent_1']); // not live_1, priv_1; arch_later is not due yet
});

test('a run with includeActive (the default) still starts with live and private cams', async () => {
  const { store, fake, seen, now } = cascadeFixture();
  const { http } = fakeHttp({});
  await runRefresh({ store, http, providers: { chaturbate: fake }, now });
  assert.deepEqual(seen.slice(0, 2).sort(), ['live_1', 'priv_1']);
  assert.ok(!seen.includes('arch_later'));
});

test('allArchived also checks archived cams whose own timer is not due', async () => {
  const { store, fake, seen, now } = cascadeFixture();
  const { http } = fakeHttp({});
  await runRefresh({ store, http, providers: { chaturbate: fake }, now, allArchived: true });
  assert.ok(seen.includes('arch_later') && seen.includes('arch_due'));
});

test('progress counts cams left for later because their site slowed us down, without asking the site again', async () => {
  const store = new RoomStore(':memory:');
  store.add(Array.from({ length: 6 }, (_, i) => ({ provider: 'chaturbate' as const, username: `room_${i}` })), 0);
  let requests = 0;
  const http = new Http({ fetch: async () => { requests++; return new Response('{}', { status: 429 }); }, sleep: async () => undefined });
  const seen: number[] = [];
  const res = await runRefresh({ store, http, providers: { chaturbate }, onProgress: (_p, _d, _t, skipped) => seen.push(skipped.chaturbate ?? 0) });
  assert.equal(requests, 1); // only the answer that said "slow down"
  assert.equal(res.failed, 6);
  assert.equal(seen.at(-1), 6);
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b)); // only goes up
});

test('a run stops at the next cam when asked (the app locked), leaving cams not reached as they were', async () => {
  const store = new RoomStore(':memory:');
  store.add([{ provider: 'chaturbate', username: 'a_1' }, { provider: 'chaturbate', username: 'b_1' }, { provider: 'chaturbate', username: 'c_1' }], 0);
  let locked = false;
  const checked: string[] = [];
  const fake: Provider = {
    id: 'chaturbate', host: 'chaturbate.test',
    async check(name) { checked.push(name); if (checked.length === 1) locked = true; return { status: 'offline', lastOnline: 1 }; },
  };
  const { http } = fakeHttp({});
  const res = await runRefresh({ store, http, providers: { chaturbate: fake }, shouldStop: () => locked });
  assert.deepEqual(checked, ['a_1']); // the check in flight finishes; nothing after it starts
  assert.equal(res.stopped, true);
  assert.equal(res.checked, 1);
  const rest = store.list().filter((r) => r.username !== 'a_1');
  assert.ok(rest.every((r) => r.status === 'not_checked' && !r.checkFailed));
});

test('a check that carries a picture address reports it, and a check without one does not', async () => {
  const store = new RoomStore(':memory:');
  store.add([{ provider: 'chaturbate', username: 'with_pic' }, { provider: 'chaturbate', username: 'no_pic' }], 0);
  const fake: Provider = {
    id: 'chaturbate', host: 'chaturbate.com',
    async check(name) { return name === 'with_pic' ? { status: 'offline', lastOnline: null, pictureUrl: 'https://img.example.com/a.jpg' } : { status: 'offline', lastOnline: null }; },
  };
  const { http } = fakeHttp({});
  const got: [number, string][] = [];
  await runRefresh({ store, http, providers: { chaturbate: fake }, onPicture: (id, url) => got.push([id, url]) });
  assert.deepEqual(got, [[store.list().find((r) => r.username === 'with_pic')!.id, 'https://img.example.com/a.jpg']]);
});

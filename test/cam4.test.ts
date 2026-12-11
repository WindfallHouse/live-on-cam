import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StoredRoom } from '../src/main/db.ts';
import { cam4 } from '../src/main/providers/cam4.ts';
import { fakeHttp } from './helpers.ts';

const URL = 'https://www.cam4.com/rest/v1.0/profile/demo_x/info';
const prev = (status: StoredRoom['status']): StoredRoom => ({
  id: 1, provider: 'cam4', username: 'demo_x', status, statusDetail: null, inactiveReason: null, liveSince: null,
  liveSinceExact: false, lastOnline: null, lastOnlineDayOnly: false, statusSince: null, lastChecked: null, checkFailed: false, lastError: null,
  notCheckedReason: null, notify: false, lastAlertAt: null, nextRecheckAt: null, providerId: null,
});
async function check(route: { status: number; body?: unknown }, status: StoredRoom['status'] = 'offline') {
  const { http } = fakeHttp({ [URL]: route });
  return cam4.check('demo_x', { http, previous: prev(status), now: 0 });
}

test('online is live with the exact went-online time', async () => {
  assert.deepEqual(await check({ status: 200, body: { online: true, lastBroadcast: 1796382177000 } }),
    { status: 'live', liveSince: 1796382177000, liveSinceExact: true });
});

test('offline uses the last start as a lower bound, unless we just saw it live', async () => {
  assert.deepEqual(await check({ status: 200, body: { online: false, lastBroadcast: 1796253596000 } }), { status: 'offline', lastOnline: 1796253596000 });
  assert.deepEqual(await check({ status: 200, body: { online: false, lastBroadcast: 1796253596000 } }, 'live'), { status: 'offline', lastOnline: null });
  assert.deepEqual(await check({ status: 200, body: { online: false, lastBroadcast: 0 } }), { status: 'offline', lastOnline: null });
});

test('404 is not found; odd answers throw', async () => {
  assert.deepEqual(await check({ status: 404 }), { status: 'inactive', reason: 'not_found', detail: 'Page not found' });
  await assert.rejects(check({ status: 200, body: { hello: 1 } }), /no online field/);
  await assert.rejects(check({ status: 503, body: {} }), /HTTP 503/);
});

test('the avatar is the performer\'s picture, but the stock "no picture" images are not kept', async () => {
  const avatar = 'https://media.example.com/abc//raw:true/xyz';
  assert.deepEqual(await check({ status: 200, body: { online: true, lastBroadcast: 5, avatarUrl: avatar } }),
    { status: 'live', liveSince: 5, liveSinceExact: true, pictureUrl: avatar });
  assert.deepEqual(await check({ status: 200, body: { online: false, lastBroadcast: 0, avatarUrl: avatar } }), { status: 'offline', lastOnline: null, pictureUrl: avatar });
  const stock = await check({ status: 200, body: { online: false, lastBroadcast: 0, avatarUrl: 'https://static.example.com/web/images/defaults/default_Female.png' } });
  assert.equal('pictureUrl' in stock, false);
});

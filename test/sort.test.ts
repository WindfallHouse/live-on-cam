import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { InactiveReason, ProviderId, Room } from '../src/shared/types.ts';
import { sortByName, sortInactive, sortNotEnabled, sortRecentlyOffline } from '../src/renderer/sort.ts';

let id = 0;
function room(username: string, extra: Partial<Room> = {}): Room {
  return { id: ++id, provider: 'chaturbate', username, status: 'offline', inactiveReason: null, lastOnline: null, ...extra } as Room;
}
const names = (rooms: Room[]): string[] => rooms.map((r) => r.username);

test('by name ignores case and treats numbers as numbers', () => {
  assert.deepEqual(names(sortByName([room('zed'), room('Bea'), room('amy'), room('room10'), room('room2')])), ['amy', 'Bea', 'room2', 'room10', 'zed']);
});

test('inactive cams group by reason, then name', () => {
  const r = (n: string, reason: InactiveReason | null) => room(n, { status: 'inactive', inactiveReason: reason });
  const sorted = sortInactive([r('y_blk', 'blocked'), r('b_old', 'offline_2y'), r('a_old', 'offline_2y'), r('z_ban', 'banned'), r('m_gone', 'not_found'), r('c_del', 'deleted'), r('x_unknown', null), r('k_lock', 'password_locked'), r('p_prof', 'profile_gone')]);
  assert.deepEqual(names(sorted), ['z_ban', 'c_del', 'y_blk', 'm_gone', 'p_prof', 'k_lock', 'a_old', 'b_old', 'x_unknown']);
});

test('provider not enabled sorts by site name, then cam name', () => {
  const r = (n: string, provider: ProviderId) => room(n, { provider, status: 'not_checked' });
  const sorted = sortNotEnabled([r('zoe', 'stripchat'), r('amy', 'livejasmin'), r('bob', 'camsoda'), r('abe', 'stripchat')]);
  assert.deepEqual(sorted.map((x) => `${x.provider}:${x.username}`), ['camsoda:bob', 'livejasmin:amy', 'stripchat:abe', 'stripchat:zoe']);
});

test('recently offline is newest first, with cams that have no time last by name', () => {
  const sorted = sortRecentlyOffline([room('b_new', { lastOnline: null }), room('old', { lastOnline: 1000 }), room('a_new', { lastOnline: null }), room('recent', { lastOnline: 5000 })]);
  assert.deepEqual(names(sorted), ['recent', 'old', 'a_new', 'b_new']);
});

test('sorting never changes the list it was given', () => {
  const list = [room('b'), room('a')];
  sortByName(list);
  assert.deepEqual(names(list), ['b', 'a']);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backOnlineNotice, returnKind } from '../src/main/backonline.ts';

test('archive returns count for every cam; private or password to public only with the bell on', () => {
  assert.equal(returnKind('inactive', 'live', false), 'archive');
  assert.equal(returnKind('private', 'live', true), 'public');
  assert.equal(returnKind('password', 'live', true), 'public');
  assert.equal(returnKind('private', 'live', false), null);
  assert.equal(returnKind('password', 'live', false), null);
  assert.equal(returnKind('offline', 'live', true), null);
  assert.equal(returnKind(undefined, 'live', true), null);
  assert.equal(returnKind('inactive', 'offline', true), null);
  assert.equal(returnKind('live', 'live', true), null);
});

test('one cam names where it came from; several are grouped by kind', () => {
  assert.equal(backOnlineNotice([]), null);
  assert.deepEqual(backOnlineNotice([{ name: 'ruby_lane22', from: 'Inactive', kind: 'archive' }]), { title: 'Back online: ruby_lane22', sub: 'Moved from Inactive to Live Now' });
  assert.deepEqual(backOnlineNotice([{ name: 'kate', from: 'Private & Password', kind: 'public' }]), { title: 'Now public: kate', sub: 'Moved from Private & Password to Live Now' });
  const a = { name: 'a', from: 'Inactive', kind: 'archive' as const };
  const p = { name: 'b', from: 'Private & Password', kind: 'public' as const };
  assert.deepEqual(backOnlineNotice([a, { ...a, name: 'c' }]), { title: '2 cams are back online', sub: 'a, c. Moved to Live Now' });
  assert.deepEqual(backOnlineNotice([p, { ...p, name: 'd' }]), { title: '2 cams are now public', sub: 'b, d. Moved to Live Now' });
  assert.deepEqual(backOnlineNotice([a, p]), { title: '2 cams are live again', sub: 'a, b. Moved to Live Now' });
  assert.deepEqual(backOnlineNotice([a, p, { ...a, name: 'x' }, { ...a, name: 'y' }]), { title: '4 cams are live again', sub: 'a, b and 2 more. Moved to Live Now' });
});

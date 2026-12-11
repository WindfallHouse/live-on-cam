import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StoredRoom } from '../src/main/db.ts';
import { chaturbate, forgetBioAsked, parseBioTime } from '../src/main/providers/chaturbate.ts';
import { fakeHttp } from './helpers.ts';

const prev = (over: Partial<StoredRoom> = {}): StoredRoom => ({
  id: 1, provider: 'chaturbate', username: 'room_a', status: 'offline', statusDetail: null, inactiveReason: null,
  liveSince: null, liveSinceExact: false, lastOnline: 1, lastOnlineDayOnly: false, statusSince: null, lastChecked: null, checkFailed: false, lastError: null,
  notCheckedReason: null, notify: false, lastAlertAt: null, nextRecheckAt: null, providerId: null, ...over,
});
const VC = 'https://chaturbate.com/api/chatvideocontext/room_a/';
const BIO = 'https://chaturbate.com/api/biocontext/room_a/';

async function check(route: { status: number; body: unknown }, p = prev(), extra = {}) {
  const { http, calls } = fakeHttp({ [VC]: route, ...extra });
  const result = await chaturbate.check('room_a', { http, previous: p, now: 0 });
  return { result, calls };
}

test('public cam is live with the exact start time', async () => {
  const { result } = await check({ status: 200, body: { room_status: 'public', start_timestamp: 1796381961 } });
  assert.deepEqual(result, { status: 'live', liveSince: 1796381961000, liveSinceExact: true });
});

test('private, group and away are private shows', async () => {
  for (const [rs, detail] of [['private', 'Private show'], ['group', 'Group show'], ['away', 'Away']]) {
    const { result } = await check({ status: 200, body: { room_status: rs } });
    assert.deepEqual(result, { status: 'private', detail });
  }
});

test('refusals map to password, region, banned and deleted', async () => {
  const cases: Array<[number, unknown, unknown]> = [
    [401, { code: 'unauthorized', detail: 'This room requires a password.' }, { status: 'password', detail: 'Password protected' }],
    [403, { code: 'access-denied', detail: 'This room is not available to your region or gender.' }, { status: 'inactive', reason: 'blocked', detail: 'This room is not available to your region or gender.' }],
    [403, { code: 'access-denied', detail: 'This room has been banned.' }, { status: 'inactive', reason: 'banned', detail: 'This room has been banned.' }],
    [403, { code: 'access-denied', detail: 'Room is deleted' }, { status: 'inactive', reason: 'deleted', detail: 'Room is deleted' }],
  ];
  for (const [status, body, expected] of cases) {
    const { result } = await check({ status, body });
    assert.deepEqual(result, expected);
  }
});

test('404 is not found', async () => {
  const { result } = await check({ status: 404, body: {} });
  assert.deepEqual(result, { status: 'inactive', reason: 'not_found', detail: 'Page not found' });
});

test('offline asks the bio only when last online is unknown or just changed', async () => {
  forgetBioAsked();
  const bio = { [BIO]: { status: 200, body: { last_broadcast: '2026-12-03T21:40:24.863' } } };
  const fresh = await check({ status: 200, body: { room_status: 'offline' } }, prev({ status: 'live' }), bio);
  assert.deepEqual(fresh.result, { status: 'offline', lastOnline: Date.UTC(2026, 11, 4, 4, 40, 24) });
  assert.equal(fresh.calls.length, 2);
  // (the room was already asked once in this run, by the check above)
  const stale = await check({ status: 200, body: { room_status: 'offline' } }, prev({ status: 'offline', lastOnline: 5 }), bio);
  assert.deepEqual(stale.result, { status: 'offline', lastOnline: null });
  assert.equal(stale.calls.length, 1);
});

test('an offline cam is asked for its last broadcast once after the app starts, and again when everything is refreshed', async () => {
  forgetBioAsked();
  const bio = { [BIO]: { status: 200, body: { last_broadcast: '2026-12-03T21:40:24.863' } } };
  const offline = { status: 200, body: { room_status: 'offline' } };
  const known = prev({ status: 'offline', lastOnline: 5 });
  const first = await check(offline, known, bio);
  assert.equal(first.calls.length, 2); // first look since the app started
  assert.deepEqual(first.result, { status: 'offline', lastOnline: Date.UTC(2026, 11, 4, 4, 40, 24) });
  const second = await check(offline, known, bio);
  assert.equal(second.calls.length, 1); // an ordinary later check does not ask again
  const { http, calls } = fakeHttp({ [VC]: offline, ...bio });
  await chaturbate.check('room_a', { http, previous: known, now: 0, forced: true });
  assert.equal(calls.length, 2); // Refresh All Rooms Now asks again
});

test('bio times are UTC-7: 21:40 local is 04:40 UTC the next day', () => {
  assert.equal(new Date(parseBioTime('2026-12-03T21:40:24.863') ?? 0).toISOString(), '2026-12-04T04:40:24.000Z');
  assert.equal(parseBioTime(null), null);
  assert.equal(parseBioTime('soon'), null);
});

test('unexpected answers throw instead of guessing', async () => {
  await assert.rejects(check({ status: 200, body: { room_status: 'mystery' } }), /room_status "mystery"/);
  await assert.rejects(check({ status: 500, body: 'oops' }), /Unexpected answer/);
  await assert.rejects(check({ status: 403, body: { detail: 'Something new' } }), /refused/);
});

test('the placeholder thumbnail is recognised by size', () => {
  assert.equal(chaturbate.isPlaceholderThumb?.(new Uint8Array(4280)), true);
  assert.equal(chaturbate.isPlaceholderThumb?.(new Uint8Array(8199)), false);
});

test('refused cams are never looked up on the profile page (it answers them with 401)', async () => {
  for (const [status, body] of [[401, { detail: 'This room requires a password.' }], [403, { detail: 'This room has been banned.' }], [403, { detail: 'Room is deleted' }], [404, {}]] as const) {
    const { calls } = await check({ status, body }, prev({ lastOnline: null }), { [BIO]: { status: 200, body: { last_broadcast: '2026-11-20T10:00:00' } } });
    assert.equal(calls.filter((u) => u === BIO).length, 0);
  }
});

test('the performer\'s own picture address comes with any answer that has one', async () => {
  const pic = 'https://img.example.com/uploads/photos/aa/bb.jpg?Expires=1&Signature=x';
  const live = await check({ status: 200, body: { room_status: 'public', start_timestamp: 1796381961, summary_card_image: pic } });
  assert.deepEqual(live.result, { status: 'live', liveSince: 1796381961000, liveSinceExact: true, pictureUrl: pic });
  const priv = await check({ status: 200, body: { room_status: 'private', summary_card_image: pic } });
  assert.deepEqual(priv.result, { status: 'private', detail: 'Private show', pictureUrl: pic });
  const off = await check({ status: 200, body: { room_status: 'offline', summary_card_image: pic } }, prev({ lastOnline: 5 }));
  assert.deepEqual(off.result, { status: 'offline', lastOnline: null, pictureUrl: pic });
  // An address that is not https, or no address, adds nothing.
  assert.equal('pictureUrl' in (await check({ status: 200, body: { room_status: 'public', summary_card_image: 'http://x/y.jpg' } })).result, false);
  assert.equal('pictureUrl' in (await check({ status: 200, body: { room_status: 'public' } })).result, false);
});

test('with the lookup put off, an offline cam asks nothing extra and is marked for the follow-up', async () => {
  forgetBioAsked();
  const bio = { [BIO]: { status: 200, body: { last_broadcast: '2026-12-03T21:40:24.863' } } };
  const offline = { status: 200, body: { room_status: 'offline' } };
  const { http, calls } = fakeHttp({ [VC]: offline, ...bio });
  const room = prev({ status: 'offline', lastOnline: 5 });
  const result = await chaturbate.check('room_a', { http, previous: room, now: 0, deferFollowUp: true });
  assert.deepEqual(result, { status: 'offline', lastOnline: null, followUp: true });
  assert.equal(calls.length, 1); // the status only
  // Not asked yet, so the next check still wants it.
  const again = await chaturbate.check('room_a', { http, previous: room, now: 0, deferFollowUp: true });
  assert.equal(again.status === 'offline' && again.followUp, true);
  // The follow-up makes the request, and only then counts the room as asked.
  const found = await chaturbate.followUp?.('room_a', { http, previous: room, now: 0 });
  assert.deepEqual(found, { status: 'offline', lastOnline: Date.UTC(2026, 11, 4, 4, 40, 24) });
  const later = await chaturbate.check('room_a', { http, previous: room, now: 0, deferFollowUp: true });
  assert.deepEqual(later, { status: 'offline', lastOnline: null }); // asked once this session: no follow-up
});

test('a cam that needs nothing extra is never marked for a follow-up, and live cams are unaffected', async () => {
  forgetBioAsked();
  const { http } = fakeHttp({ [VC]: { status: 200, body: { room_status: 'public', start_timestamp: 1796381961 } } });
  const live = await chaturbate.check('room_a', { http, previous: prev({ status: 'live' }), now: 0, deferFollowUp: true });
  assert.deepEqual(live, { status: 'live', liveSince: 1796381961000, liveSinceExact: true });
});

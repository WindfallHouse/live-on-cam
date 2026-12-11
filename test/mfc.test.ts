import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RoomStore } from '../src/main/db.ts';
import { diffMfcStats, emptyMfcStats, MfcClient, type SocketLike } from '../src/main/providers/mfc/client.ts';
import { createMfcProvider, readProfile } from '../src/main/providers/mfc/index.ts';
import { encode, PacketReader, readModel, resultFromVideoState } from '../src/main/providers/mfc/protocol.ts';
import { matchesFingerprint } from '../src/main/thumbs.ts';
import { createHash } from 'node:crypto';
import { parseRoomLine, roomUrl } from '../src/main/urls.ts';

/** Frames a server packet the way MFC does: 6-digit length, then the packet. */
function frame(type: number, to: number, a1: number, a2: number, body?: unknown): string {
  const payload = body === undefined ? '' : ' ' + encodeURIComponent(typeof body === 'string' ? body : JSON.stringify(body));
  const p = `${type} 0 ${to} ${a1} ${a2}${payload}`;
  return String(p.length).padStart(6, '0') + p;
}

class FakeSocket implements SocketLike {
  sent: string[] = [];
  listeners: Record<string, Array<(ev: { data: unknown }) => void>> = {};
  closed = false;
  send(d: string) { this.sent.push(d); }
  close() { this.closed = true; }
  addEventListener(type: string, fn: (ev: { data: unknown }) => void) { (this.listeners[type] ??= []).push(fn); }
  emit(type: string, data?: string) { for (const fn of this.listeners[type] ?? []) fn({ data }); }
}

function client(onModel?: (i: unknown) => void) {
  const socket = new FakeSocket();
  const c = new MfcClient({
    fetchText: async () => JSON.stringify({ websocket_servers: { wchat18: 'rfc6455' }, wzobs_servers: { 1693: 'video993' }, h5video_servers: { 1693: 'video1', 545: 'video45' } }),
    openSocket: (url) => { assert.equal(url, 'wss://wchat18.myfreecams.com/fcsl'); return socket; },
    ...(onModel ? { onModel } : {}),
    lookupTimeoutMs: 200, connectTimeoutMs: 200,
  });
  return { c, socket };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

const AVATAR_9 = 'https://img.mfcimg.com/photos2/9/9/avatar.300x300.jpg';

test('packets are split and parsed, including JSON payloads and split chunks', () => {
  const r = new PacketReader();
  const two = frame(1, 77, 0, 0, 'Guest123') + frame(10, 0, 21, 0, { uid: 5, nm: 'Ann', vs: 0 });
  assert.equal(r.push(two.slice(0, 10)).length, 0);
  const packets = r.push(two.slice(10));
  assert.equal(packets.length, 2);
  assert.deepEqual(packets[0], { type: 1, from: 0, to: 77, a1: 0, a2: 0, body: 'Guest123' });
  assert.deepEqual(packets[1]?.body, { uid: 5, nm: 'Ann', vs: 0 });
  assert.equal(encode(10, 0, 21, 0, 'Ann', 77), '10 77 0 21 0 Ann\n\0');
});

test('video states map to sections', () => {
  assert.equal(resultFromVideoState(0, 1).status, 'live');
  assert.deepEqual(resultFromVideoState(12, 1), { status: 'private', detail: 'Private show' });
  assert.deepEqual(resultFromVideoState(13, 1), { status: 'private', detail: 'Group show' });
  assert.deepEqual(resultFromVideoState(2, 1), { status: 'private', detail: 'Away' });
  assert.deepEqual(resultFromVideoState(90, 5), { status: 'offline', lastOnline: 5 });
  assert.deepEqual(resultFromVideoState(127, 5), { status: 'offline', lastOnline: null });
  assert.equal(readModel({ uid: 100_000_123, vs: 0 })?.uid, 123); // room ids are normalised
  assert.equal(readModel('nope'), null);
});

test('logs in as a guest, then answers lookups by name and by id', async () => {
  const { c, socket } = client();
  const ready = c.ensureReady();
  await tick();
  socket.emit('open');
  assert.equal(socket.sent[0], 'fcsws_20180422\n\0');
  assert.equal(socket.sent[1], '1 0 0 20080910 0 1/guest:guest\n\0');
  socket.emit('message', frame(1, 4242, 0, 0, 'Guest1'));
  await ready;
  const byName = c.lookup('Ann');
  await tick();
  assert.equal(socket.sent.at(-1), '10 4242 0 20 0 Ann\n\0');
  socket.emit('message', frame(10, 0, 20, 0, { uid: 5, nm: 'Ann', vs: 0, u: { camserv: 1908 } }));
  assert.deepEqual(await byName, { uid: 5, name: 'Ann', vs: 0, camserv: 1908, phase: null });
  assert.equal(c.camserv.get(5), 1908);
  const byId = c.lookup(5);
  await tick();
  assert.equal(socket.sent.at(-1), '10 4242 0 21 5\n\0');
  socket.emit('message', frame(10, 0, 21, 0, 'not found'));
  assert.equal(await byId, null);
  c.drop();
});

test('a lost connection fails the check instead of saying "not found"', async () => {
  const { c, socket } = client();
  const ready = c.ensureReady();
  await tick();
  socket.emit('open');
  socket.emit('message', frame(1, 1, 0, 0, 'Guest1'));
  await ready;
  const q = c.lookup('Ann');
  await tick();
  socket.emit('close');
  await assert.rejects(q, /lost/);
});

test('status changes on the site are reported', async () => {
  const seen: unknown[] = [];
  const { c, socket } = client((i) => seen.push(i));
  const ready = c.ensureReady();
  await tick();
  socket.emit('open');
  socket.emit('message', frame(1, 1, 0, 0, 'Guest1') + frame(20, 0, 0, 100_000_005, { vs: 12, lv: 4 }));
  await ready;
  assert.deepEqual(seen, [{ uid: 5, name: null, vs: 12, camserv: null, phase: null }]);
  c.drop();
});

test('the provider asks by id first, follows renames and maps not found', async () => {
  const { c, socket } = client();
  socket.send = (d: string) => {
    socket.sent.push(d);
    const m = /^10 \d+ 0 (\d+) (\d+)(?: (\S+))?/.exec(d);
    if (m) {
      const [, q, id, name] = m;
      const answer = id === '5' ? { uid: 5, nm: 'AnnNew', vs: 0 } : name === 'Ghost' ? 'missing' : { uid: 9, nm: name, vs: 127 };
      setTimeout(() => socket.emit('message', frame(10, 0, Number(q), 0, answer)), 0);
    }
  };
  const ready = c.ensureReady();
  await tick();
  socket.emit('open');
  socket.emit('message', frame(1, 1, 0, 0, 'Guest1'));
  await ready;
  const p = createMfcProvider(c);
  const base = { id: 1, provider: 'myfreecams' as const, username: 'Ann', status: 'live' as const, statusDetail: null, inactiveReason: null, liveSince: 1, liveSinceExact: false, lastOnline: 1, lastOnlineDayOnly: false, statusSince: 1, lastChecked: 1, checkFailed: false, lastError: null, notCheckedReason: null, notify: false, lastAlertAt: null, nextRecheckAt: null };
  const viaId = await p.check('Ann', { http: null as never, previous: { ...base, providerId: '5' }, now: 10 });
  assert.equal(viaId.status, 'live');
  assert.equal(viaId.currentName, 'AnnNew');
  const fresh = await p.check('Bea', { http: null as never, previous: { ...base, providerId: null }, now: 10 });
  assert.deepEqual(fresh, { status: 'offline', lastOnline: null, providerId: '9', currentName: 'Bea', pictureUrl: AVATAR_9 });
  const gone = await p.check('Ghost', { http: null as never, previous: { ...base, providerId: null }, now: 10 });
  assert.equal(gone.status, 'inactive');
  c.drop();
});

test('MyFreeCams links and renames in the store', () => {
  assert.deepEqual(parseRoomLine('https://www.myfreecams.com/#SomeName'), { provider: 'myfreecams', username: 'SomeName' });
  assert.deepEqual(parseRoomLine('https://profiles.myfreecams.com/Other_1'), { provider: 'myfreecams', username: 'Other_1' });
  assert.equal(parseRoomLine('https://www.myfreecams.com/'), null);
  assert.equal(roomUrl('myfreecams', 'SomeName'), 'https://www.myfreecams.com/#SomeName');
  const s = new RoomStore(':memory:');
  s.add([{ provider: 'myfreecams', username: 'Ann' }], 0);
  const id = s.list()[0]!.id;
  s.applyResult(id, { status: 'live', liveSince: null, liveSinceExact: false, providerId: '5', currentName: 'AnnNew' }, 10);
  assert.equal(s.get(id)?.username, 'AnnNew');
  assert.equal(s.get(id)?.providerId, '5');
  // A name that could not be a room name (spaces, slashes, too long) is not followed.
  for (const bad of ['Ann New', 'a/b', '<b>x</b>', 'x'.repeat(65)]) {
    s.applyResult(id, { status: 'live', liveSince: null, liveSinceExact: false, providerId: '5', currentName: bad }, 20);
    assert.equal(s.get(id)?.username, 'AnnNew', bad);
  }
});

test('MyFreeCams live pictures come from the picture server named in the server list, else the profile photo', async () => {
  const { c, socket } = client();
  const p = createMfcProvider(c);
  assert.equal(p.thumbnailUrl?.('Ann', null), null);
  // Before the server list is read, and with no video server known: the profile photo.
  assert.equal(p.thumbnailUrl?.('Ann', '42737402'), 'https://img.mfcimg.com/photos2/427/42737402/avatar.300x300.jpg');
  const ready = c.ensureReady();
  await tick();
  socket.emit('open');
  socket.emit('message', frame(1, 1, 0, 0, 'Guest1'));
  await ready;
  c.camserv.set(42737402, 1693);
  assert.equal(p.thumbnailUrl?.('Ann', '42737402'), 'https://snap.mfcimg.com/snapimg/993/320x240/mfc_42737402'); // wzobs wins
  c.camserv.set(5, 545);
  assert.equal(p.thumbnailUrl?.('Ann', '5'), 'https://snap.mfcimg.com/snapimg/45/320x240/mfc_5'); // other sections fill gaps
  c.camserv.set(6, 7777);
  assert.equal(p.thumbnailUrl?.('Ann', '6'), 'https://img.mfcimg.com/photos2/6/6/avatar.300x300.jpg'); // not listed
  assert.equal(p.isProfilePhotoUrl?.('https://img.mfcimg.com/photos2/6/6/avatar.300x300.jpg'), true);
  assert.equal(p.isProfilePhotoUrl?.('https://snap.mfcimg.com/snapimg/45/320x240/mfc_5'), false);
  assert.equal(p.isPlaceholderThumb?.(new Uint8Array(100_985)), false); // same size, other content
  c.drop();
});

test('a profile page gives the last broadcast day, or shows the account is gone', () => {
  const now = Date.UTC(2026, 11, 4, 23, 0);
  const page = (v: string) => `<title>Ann's Homepage on MyFreeCams.com</title><span class="value convert-time" id="unix_last_broadcast_value" data-mfc-unix-time="${v}" data-mfc-time-format="ddd, MMM D YYYY"></span>`;
  assert.deepEqual(readProfile(page('1796371200'), now), { kind: 'day', day: 1796371200_000 });
  assert.deepEqual(readProfile(page('0'), now), { kind: 'none' });
  assert.deepEqual(readProfile(page('99'), now), { kind: 'none' }); // 1970: broken
  assert.deepEqual(readProfile(page(String(now / 1000 + 3 * 86400)), now), { kind: 'none' }); // future
  assert.deepEqual(readProfile('<span id="other" data-mfc-unix-time="1796371200">', now), { kind: 'none' });
  assert.deepEqual(readProfile('<title>Profiles.MyFreeCams - Profiles for models and members at MyFreeCams</title><p>…</p>', now), { kind: 'gone' });
  assert.deepEqual(readProfile('<title>Maintenance</title>', now), { kind: 'none' }); // unknown page: not "gone"
});

test('an offline MFC cam gets its day from the profile page, at most once a day', async () => {
  const { c, socket } = client();
  socket.send = (d: string) => {
    socket.sent.push(d);
    const m = d.match(/^10 \d+ 0 (\d+) \d+ (\w+)/);
    if (m) setTimeout(() => socket.emit('message', frame(10, 0, Number(m[1]), 0, { uid: 9, nm: m[2], vs: 127 })), 0);
  };
  const ready = c.ensureReady();
  await tick();
  socket.emit('open');
  socket.emit('message', frame(1, 1, 0, 0, 'Guest1'));
  await ready;
  const asked: string[] = [];
  const http = { get: async (url: string) => { asked.push(url); return new Response('<span id="unix_last_broadcast_value" data-mfc-unix-time="1796371200"></span>'); }, readText: async (res: Response) => res.text() };
  const p = createMfcProvider(c);
  const base = { id: 1, provider: 'myfreecams' as const, username: 'Bea', status: 'offline' as const, statusDetail: null, inactiveReason: null, liveSince: null, liveSinceExact: false, lastOnline: null, lastOnlineDayOnly: false, statusSince: 1, lastChecked: 1, checkFailed: false, lastError: null, notCheckedReason: null, notify: false, lastAlertAt: null, nextRecheckAt: null, providerId: null };
  const now = Date.UTC(2026, 11, 4, 23, 0);
  const first = await p.check('Bea', { http: http as never, previous: base, now });
  assert.deepEqual(first, { status: 'offline', lastOnline: 1796371200_000, lastOnlineDayOnly: true, providerId: '9', currentName: 'Bea', pictureUrl: AVATAR_9 });
  assert.deepEqual(asked, ['https://profiles.myfreecams.com/Bea']);
  const again = await p.check('Bea', { http: http as never, previous: base, now: now + 60_000 });
  assert.equal(again.status === 'offline' && again.lastOnline, 1796371200_000); // same day: the page is not read again
  assert.equal(asked.length, 1);
  await p.check('Bea', { http: http as never, previous: base, now: now + 25 * 3600_000 });
  assert.equal(asked.length, 2);
  // Refresh All Rooms Now reads the page again even inside the day.
  await p.check('Bea', { http: http as never, previous: base, now: now + 25 * 3600_000 + 60_000, forced: true });
  assert.equal(asked.length, 3);
  c.drop();
});

test('fixed images are recognised by content, not size alone', () => {
  const placeholder = new TextEncoder().encode('no picture here');
  const sha1 = createHash('sha1').update(placeholder).digest('hex').slice(0, 10);
  const known = [{ bytes: placeholder.length, sha1 }];
  assert.equal(matchesFingerprint(placeholder, known), true);
  assert.equal(matchesFingerprint(new TextEncoder().encode('no picture HERE'), known), false); // same size
  assert.equal(matchesFingerprint(new TextEncoder().encode('short'), known), false);
});

test('lookups and status updates remember the phase, and updates without it keep the old one', async () => {
  const { c, socket } = client();
  const ready = c.ensureReady();
  await tick();
  socket.emit('open');
  socket.emit('message', frame(1, 77, 0, 0, 'Guest1'));
  await ready;
  socket.emit('message', frame(20, 0, 0, 5, { uid: 5, vs: 0, u: { camserv: 1847, phase: 'a' } }));
  assert.equal(c.phase.get(5), 'a');
  assert.equal(c.camserv.get(5), 1847);
  socket.emit('message', frame(20, 0, 0, 5, { uid: 5, vs: 12 }));
  assert.equal(c.phase.get(5), 'a');
  assert.equal(readModel({ uid: 6, u: { phase: '<b>' } })?.phase, null);
  c.drop();
});

test('an MFC cam whose profile is gone moves to Inactive', async () => {
  const { c, socket } = client();
  socket.send = (d: string) => {
    socket.sent.push(d);
    const m = d.match(/^10 \d+ 0 (\d+) \d+ (\w+)/);
    if (m) setTimeout(() => socket.emit('message', frame(10, 0, Number(m[1]), 0, { uid: 9, nm: m[2], vs: 127 })), 0);
  };
  const ready = c.ensureReady();
  await tick();
  socket.emit('open');
  socket.emit('message', frame(1, 1, 0, 0, 'Guest1'));
  await ready;
  const http = { get: async () => new Response('<title>Profiles.MyFreeCams - Profiles for models and members at MyFreeCams</title>'), readText: async (res: Response) => res.text() };
  const p = createMfcProvider(c);
  const base = { id: 1, provider: 'myfreecams' as const, username: 'Gone', status: 'offline' as const, statusDetail: null, inactiveReason: null, liveSince: null, liveSinceExact: false, lastOnline: null, lastOnlineDayOnly: false, statusSince: 1, lastChecked: 1, checkFailed: false, lastError: null, notCheckedReason: null, notify: false, lastAlertAt: null, nextRecheckAt: null, providerId: null };
  const r = await p.check('Gone', { http: http as never, previous: base, now: Date.UTC(2026, 11, 5) });
  assert.equal(r.status, 'inactive');
  assert.equal(r.status === 'inactive' && r.reason, 'profile_gone');
  c.drop();
});

test('the connection counts its connects, lookups and time-outs', async () => {
  let t = 1000;
  const socket = new FakeSocket();
  const c = new MfcClient({
    fetchText: async () => { t += 300; return JSON.stringify({ websocket_servers: { wchat18: 'rfc6455' } }); },
    openSocket: () => socket, now: () => t, lookupTimeoutMs: 50, connectTimeoutMs: 200,
  });
  assert.deepEqual(c.stats(), emptyMfcStats());
  const ready = c.ensureReady();
  await tick();
  t += 700; // the login takes a while
  socket.emit('open');
  socket.emit('message', frame(1, 4242, 0, 0, 'Guest1'));
  await ready;
  const q = c.lookup('Ann');
  await tick();
  t += 900;
  socket.emit('message', frame(10, 0, 20, 0, { uid: 5, nm: 'Ann', vs: 0 }));
  await q;
  const slow = c.lookup('Bea');
  await assert.rejects(slow, /in time/); // never answered
  const s = c.stats();
  assert.equal(s.connects, 1);
  assert.equal(s.connectFailures, 0);
  assert.equal(s.listMs, 300);
  assert.equal(s.connectMs, 300 + 700); // list, then the login
  assert.equal(s.lookups, 2);
  assert.equal(s.timeouts, 1);
  assert.equal(s.lookupMs, 900); // the time-out ran on a clock that did not move
  assert.equal(s.slowestLookupMs, 900);
  const before = { ...emptyMfcStats(), connects: 1, connectMs: 400, lookups: 1, lookupMs: 100 };
  assert.deepEqual(diffMfcStats(before, s), { ...s, connects: 0, connectMs: 600, lookups: 1, lookupMs: 800 });
  c.drop();
});

test('with the page read put off, an offline MFC cam is marked for the follow-up, which reads the page', async () => {
  const { c, socket } = client();
  socket.send = (d: string) => {
    socket.sent.push(d);
    const m = d.match(/^10 \d+ 0 (\d+) \d+ (\w+)/);
    if (m) setTimeout(() => socket.emit('message', frame(10, 0, Number(m[1]), 0, { uid: 9, nm: m[2], vs: 127 })), 0);
  };
  const ready = c.ensureReady();
  await tick();
  socket.emit('open');
  socket.emit('message', frame(1, 1, 0, 0, 'Guest1'));
  await ready;
  const asked: string[] = [];
  let page = '<span id="unix_last_broadcast_value" data-mfc-unix-time="1796371200"></span>';
  const http = { get: async (url: string) => { asked.push(url); return new Response(page); }, readText: async (res: Response) => res.text() };
  const p = createMfcProvider(c);
  const base = { id: 1, provider: 'myfreecams' as const, username: 'Bea', status: 'offline' as const, statusDetail: null, inactiveReason: null, liveSince: null, liveSinceExact: false, lastOnline: null, lastOnlineDayOnly: false, statusSince: null, lastChecked: null, checkFailed: false, lastError: null, notCheckedReason: null, notify: false, lastAlertAt: null, nextRecheckAt: null, providerId: null };
  const now = Date.UTC(2026, 11, 4, 23, 0);
  const first = await p.check('Bea', { http: http as never, previous: base, now, deferFollowUp: true });
  assert.deepEqual(first, { status: 'offline', lastOnline: null, providerId: '9', currentName: 'Bea', pictureUrl: AVATAR_9, followUp: true });
  assert.deepEqual(asked, []); // the status needed no page
  const found = await p.followUp?.('Bea', { http: http as never, previous: base, now });
  assert.deepEqual(found, { status: 'offline', lastOnline: 1796371200_000, lastOnlineDayOnly: true });
  assert.deepEqual(asked, ['https://profiles.myfreecams.com/Bea']);
  // Read earlier today: the next check uses it at once, with nothing put off.
  const again = await p.check('Bea', { http: http as never, previous: base, now: now + 60_000, deferFollowUp: true });
  assert.deepEqual(again, { status: 'offline', lastOnline: 1796371200_000, lastOnlineDayOnly: true, providerId: '9', currentName: 'Bea', pictureUrl: AVATAR_9 });
  assert.equal(asked.length, 1);
  // A gone account is reported by the follow-up, and a page with no day gives nothing to add.
  page = '<title>Profiles.MyFreeCams - Profiles for models and members at MyFreeCams</title>';
  const gone = await p.followUp?.('Bea', { http: http as never, previous: { ...base, id: 2 }, now });
  assert.deepEqual(gone, { status: 'inactive', reason: 'profile_gone', detail: 'Profile no longer available on MyFreeCams' });
  page = '<title>Maintenance</title>';
  assert.equal(await p.followUp?.('Bea', { http: http as never, previous: { ...base, id: 3 }, now }), null);
  c.drop();
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Alert, type AlertRoom, Alerter, alertText, isMuted, muteUntil } from '../src/main/alerts.ts';
import type { MutedUntil } from '../src/shared/types.ts';

function setup(over: { muted?: MutedUntil; group?: boolean; repeat?: number; held?: () => boolean } = {}) {
  let now = 1_000_000_000_000;
  const sent: Alert[] = [];
  const marked: number[][] = [];
  const timers: Array<() => void> = [];
  const opts = { muted: over.muted ?? null, group: over.group ?? true, repeat: over.repeat ?? 30 };
  const a = new Alerter({
    send: (x) => sent.push(x),
    markAlerted: (ids) => marked.push(ids),
    mutedUntil: () => opts.muted,
    repeatMinutes: () => opts.repeat,
    group: () => opts.group,
    ...(over.held ? { held: over.held } : {}),
    now: () => now,
    setTimer: (fn) => { timers.push(fn); return timers.length; },
    clearTimer: () => undefined,
  });
  return { a, sent, marked, opts, fire: () => timers.splice(0).forEach((f) => f()), tick: (ms: number) => { now += ms; }, now: () => now };
}

const room = (id: number, over: Partial<AlertRoom> = {}): AlertRoom =>
  ({ id, username: `room${id}`, provider: 'chaturbate', status: 'live', notify: true, lastAlertAt: null, ...over });

test('a bell-on cam going from offline to live alerts once', () => {
  const t = setup();
  t.a.seed([{ id: 1, status: 'offline' }]);
  t.a.observe(room(1));
  t.a.observe(room(1)); // still live: no second alert
  t.fire();
  assert.equal(t.sent.length, 1);
  assert.equal(t.sent[0]?.kind, 'one');
  assert.deepEqual(t.marked, [[1]]);
});

test('no alert without the bell, for cams already live, new cams, or while muted', () => {
  const t = setup();
  t.a.seed([{ id: 1, status: 'offline' }, { id: 2, status: 'live' }, { id: 3, status: 'not_checked' }]);
  t.a.observe(room(1, { notify: false }));
  t.a.observe(room(2));
  t.a.observe(room(3));
  t.a.observe(room(4)); // never seen before
  t.fire();
  assert.equal(t.sent.length, 0);

  const m = setup({ muted: 'forever' });
  m.a.seed([{ id: 1, status: 'offline' }]);
  m.a.observe(room(1));
  m.fire();
  assert.equal(m.sent.length, 0);
});

test('a cam that flickers does not alert again within the repeat guard', () => {
  const t = setup({ repeat: 30 });
  t.a.seed([{ id: 1, status: 'offline' }]);
  t.a.observe(room(1, { lastAlertAt: t.now() - 10 * 60_000 }));
  t.fire();
  assert.equal(t.sent.length, 0);
  t.a.observe(room(1, { status: 'offline' }));
  t.a.observe(room(1, { lastAlertAt: t.now() - 31 * 60_000 }));
  t.fire();
  assert.equal(t.sent.length, 1);
});

test('cams found live in one refresh send one grouped alert at the end of it', () => {
  const t = setup();
  t.a.seed([1, 2, 3].map((id) => ({ id, status: 'offline' as const })));
  t.a.beginRun();
  [1, 2, 3].forEach((id) => t.a.observe(room(id)));
  assert.equal(t.sent.length, 0); // held until the run ends
  t.a.endRun();
  assert.equal(t.sent.length, 1);
  const alert = t.sent[0];
  assert.ok(alert?.kind === 'group' && alert.rooms.length === 3 && alert.away === null);
  assert.deepEqual(alertText(alert, () => 'Chaturbate'), { title: '3 cams are live', body: 'room1, room2 and room3. Click to open the app.' });
});

test('grouping off sends separate alerts, at most four, the rest summed up', () => {
  const t = setup({ group: false });
  const ids = [1, 2, 3, 4, 5, 6];
  t.a.seed(ids.map((id) => ({ id, status: 'offline' as const })));
  t.a.beginRun();
  ids.forEach((id) => t.a.observe(room(id)));
  t.a.endRun();
  assert.deepEqual(t.sent.map((x) => x.kind), ['one', 'one', 'one', 'group']);
  const last = t.sent[3];
  assert.ok(last?.kind === 'group' && last.rooms.length === 3);
});

test('the first refresh after wake sums up what came online while asleep', () => {
  const t = setup();
  t.a.seed([{ id: 1, status: 'offline' }]);
  t.a.beginRun('asleep');
  t.a.observe(room(1));
  t.a.endRun();
  const alert = t.sent[0];
  assert.ok(alert?.kind === 'one' && alert.away === 'asleep');
  assert.deepEqual(alertText(alert, () => 'Site'), { title: 'room1 came online while the Mac slept', body: 'Site. Click to open in your browser.' });
  assert.deepEqual(alertText(alert, () => 'Site', true), { title: 'A cam came online while the Mac slept', body: 'Click to open the app.' });
});

test('one cam found after the app was closed uses the one-room layout', () => {
  const t = setup();
  t.a.seed([{ id: 1, status: 'offline' }]);
  t.a.beginRun('closed');
  t.a.observe(room(1));
  t.a.endRun();
  const alert = t.sent[0];
  assert.ok(alert?.kind === 'one' && alert.away === 'closed');
  assert.equal(alertText(alert, () => 'Site').title, 'room1 came online while the app was closed');
});

test('several cams found after wake are still summed up in one alert', () => {
  const t = setup();
  t.a.seed([{ id: 1, status: 'offline' }, { id: 2, status: 'offline' }]);
  t.a.beginRun('asleep');
  t.a.observe(room(1));
  t.a.observe(room(2));
  t.a.endRun();
  const alert = t.sent[0];
  assert.ok(alert?.kind === 'group' && alert.away === 'asleep' && t.sent.length === 1);
  assert.equal(alertText(alert, () => 'x').title, '2 cams came online while the Mac slept');
});

test('a cam that went offline again before the alert is dropped', () => {
  const t = setup();
  t.a.seed([{ id: 1, status: 'offline' }]);
  t.a.observe(room(1));
  t.a.observe(room(1, { status: 'offline' }));
  t.fire();
  assert.equal(t.sent.length, 0);
});

test('pause choices', () => {
  const now = new Date(2026, 11, 5, 22, 30).getTime();
  assert.equal(muteUntil('off', now), null);
  assert.equal(muteUntil('forever', now), 'forever');
  assert.equal(muteUntil('1h', now), now + 3_600_000);
  assert.equal(muteUntil('2h', now), now + 2 * 3_600_000);
  assert.equal(muteUntil('4h', now), now + 4 * 3_600_000);
  assert.equal(muteUntil('8h', now), now + 8 * 3_600_000);
  assert.equal(isMuted(now + 1, now), true);
  assert.equal(isMuted(now - 1, now), false);
  assert.equal(isMuted(null, now), false);
});

test('while held (locked), alerts wait unsent and unmarked, then go out for cams still live', () => {
  let held = true;
  const t = setup({ held: () => held });
  t.a.seed([{ id: 1, status: 'offline' }, { id: 2, status: 'offline' }]);
  t.a.observe(room(1));
  t.a.observe(room(2));
  t.fire();
  assert.equal(t.sent.length, 0);
  assert.deepEqual(t.marked, []);
  t.a.observe(room(2, { status: 'offline' })); // went offline while locked
  held = false;
  t.a.flush();
  assert.equal(t.sent.length, 1);
  assert.deepEqual(t.marked, [[1]]);
});

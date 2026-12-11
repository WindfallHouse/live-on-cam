import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Scheduler } from '../src/main/scheduler.ts';

function harness() {
  const log: string[] = [];
  const timers: Array<{ fn: () => void; ms: number; cancelled: boolean }> = [];
  let release: (() => void) | null = null;
  const s = new Scheduler({
    intervalMs: 900_000,
    runFull: async () => { log.push('full'); await new Promise<void>((r) => { release = r; }); },
    runRooms: async (ids) => { log.push(`cams ${ids.join(',')}`); await new Promise<void>((r) => { release = r; }); },
    setTimer: (fn, ms) => { const t = { fn, ms, cancelled: false }; timers.push(t); return t; },
    clearTimer: (h) => { (h as { cancelled: boolean }).cancelled = true; },
    onError: () => log.push('error'),
  });
  const finish = async () => { await new Promise((r) => setImmediate(r)); release?.(); release = null; await new Promise((r) => setImmediate(r)); };
  const live = () => timers.filter((t) => !t.cancelled);
  return { s, log, timers, live, finish };
}

test('a full refresh asked for during a quick check still runs, and the next one is scheduled', async () => {
  const h = harness();
  void h.s.requestRooms([7]);          // quick check starts
  void h.s.requestFull();              // timer fires meanwhile
  await h.finish();                    // quick check ends
  assert.deepEqual(h.log, ['cams 7', 'full']);
  await h.finish();                    // full ends
  assert.equal(h.live().length, 1);
  assert.equal(h.live()[0]?.ms, 900_000);
  assert.equal(h.s.busy, false);
});

test('cams added during a full run are checked after it; earlier ones are covered by it', async () => {
  const h = harness();
  void h.s.requestRooms([1]);
  void h.s.requestFull();
  await h.finish();                    // rooms 1 runs first (already started)
  void h.s.requestRooms([2]);          // added while the full run is going
  await h.finish();                    // full ends
  await h.finish();                    // rooms 2 ends
  assert.deepEqual(h.log, ['cams 1', 'full', 'cams 2']);
});

test('a failing run does not stop the schedule', async () => {
  const s = new Scheduler({
    intervalMs: 10, runFull: async () => { throw new Error('boom'); }, runRooms: async () => {},
    setTimer: () => 'timer', clearTimer: () => {}, onError: () => {},
  });
  await s.requestFull();
  assert.equal(s.busy, false);
});

test('pause stops the timer until the next full request', async () => {
  const h = harness();
  void h.s.requestFull();
  h.s.pause();
  await h.finish();
  assert.equal(h.live().length, 0);
  void h.s.requestFull();
  await h.finish();
  assert.equal(h.live().length, 1);
});

function clocked() {
  let t = 1_000_000;
  let minutes = 15;
  const timers: Array<{ fn: () => void; ms: number; cancelled: boolean }> = [];
  const s = new Scheduler({
    intervalMs: () => minutes * 60_000,
    now: () => t,
    runFull: async () => {},
    runRooms: async () => {},
    setTimer: (fn, ms) => { const x = { fn, ms, cancelled: false }; timers.push(x); return x; },
    clearTimer: (h) => { (h as { cancelled: boolean }).cancelled = true; },
    onError: () => {},
  });
  return { s, timers, live: () => timers.filter((x) => !x.cancelled), advance: (ms: number) => { t += ms; }, setMinutes: (m: number) => { minutes = m; } };
}

test('the interval is read when the next refresh is scheduled', async () => {
  const c = clocked();
  c.setMinutes(30);
  await c.s.requestFull();
  assert.equal(c.live()[0]?.ms, 30 * 60_000);
});

test('shortening the interval moves the waiting timer, counted from the last refresh', async () => {
  const c = clocked();
  await c.s.requestFull();                 // finished at t, next in 15 min
  c.advance(4 * 60_000);                   // 4 minutes later
  c.setMinutes(10);
  c.s.reschedule();
  assert.equal(c.live().length, 1);
  assert.equal(c.live()[0]?.ms, 6 * 60_000); // 10 - 4 minutes left
});

test('shortening it below the time already waited refreshes right away', async () => {
  const c = clocked();
  await c.s.requestFull();
  c.advance(12 * 60_000);
  c.setMinutes(5);
  c.s.reschedule();
  assert.equal(c.live()[0]?.ms, 0);
});

test('lengthening the interval waits longer', async () => {
  const c = clocked();
  await c.s.requestFull();
  c.advance(2 * 60_000);
  c.setMinutes(60);
  c.s.reschedule();
  assert.equal(c.live()[0]?.ms, 58 * 60_000);
});

test('reschedule does nothing while paused or before the first refresh', async () => {
  const c = clocked();
  c.s.reschedule();
  assert.equal(c.timers.length, 0);
  await c.s.requestFull();
  c.s.pause();
  c.s.reschedule();
  assert.equal(c.live().length, 0);
});

async function waitingScenario(fullCovers: number[] | void) {
  const quick: number[][] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const s = new Scheduler({
    intervalMs: 60_000,
    runFull: async () => fullCovers,
    runRooms: async (ids) => { quick.push(ids); if (ids[0] === 9) await gate; },
    setTimer: () => ({}), clearTimer: () => {}, onError: () => {},
  });
  const first = s.requestRooms([9]);       // running now, held at the gate
  void s.requestRooms([2, 3]);             // waiting behind it
  void s.requestFull();                    // a full refresh is wanted next
  release();
  await first;
  await new Promise((r) => setTimeout(r, 10));
  return quick;
}

test('cams waiting for a quick check still get it when the full run reports it did not cover them', async () => {
  assert.deepEqual(await waitingScenario([1, 2]), [[9], [3]]); // room 2 was covered; room 3 was not
});

test('a full run that reports nothing covers every waiting cam, as before', async () => {
  assert.deepEqual(await waitingScenario(undefined), [[9]]);
});

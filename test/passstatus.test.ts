import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHOW_AFTER_MS, ShortPassStatus } from '../src/main/passstatus.ts';
import type { RefreshState } from '../src/shared/types.ts';

const IDLE: RefreshState = { kind: 'idle', lastFinished: 1_000_000, nextAt: 1_000_000 + 15 * 60_000, failedCount: 0 };

function setup(start: RefreshState = IDLE) {
  const box = { state: start, time: 5_000_000, interval: 15 * 60_000 };
  const pass = new ShortPassStatus({
    get: () => box.state, set: (s) => { box.state = s; }, now: () => box.time, intervalMs: () => box.interval,
  });
  return { box, pass };
}

test('a quick pass never touches the status line', () => {
  const { box, pass } = setup();
  pass.begin();
  box.time += SHOW_AFTER_MS - 1;
  assert.equal(pass.progress('not_checked', 1, 3, {}), false);
  assert.equal(pass.end(), false);
  assert.deepEqual(box.state, IDLE);
});

test('a long pass shows the bar, then puts back the old Checked and next check times', () => {
  const { box, pass } = setup();
  pass.begin();
  box.time += SHOW_AFTER_MS;
  assert.equal(pass.progress('not_checked', 40, 40, {}), true);
  assert.equal(box.state.kind, 'running');
  box.time += 60_000;
  assert.equal(pass.progress('last_seen', 7, 40, {}), true);
  assert.deepEqual(box.state, { kind: 'running', phase: 'last_seen', done: 7, total: 40, skipped: {} });
  assert.equal(pass.end(), true);
  assert.deepEqual(box.state, IDLE);
});

test('a refresh interval changed during the pass shows in the next check time afterwards', () => {
  const { box, pass } = setup();
  pass.begin();
  box.time += SHOW_AFTER_MS;
  pass.progress('last_seen', 1, 5, {});
  box.interval = 30 * 60_000;
  pass.end();
  assert.deepEqual(box.state, { ...IDLE, nextAt: 1_000_000 + 30 * 60_000 });
});

test('a pause or a lost network during the pass is not overwritten', () => {
  const { box, pass } = setup();
  pass.begin();
  box.time += SHOW_AFTER_MS;
  pass.progress('last_seen', 1, 5, {});
  box.state = { kind: 'paused_sleep' };
  assert.equal(pass.progress('last_seen', 2, 5, {}), false);
  assert.equal(pass.end(), false);
  assert.deepEqual(box.state, { kind: 'paused_sleep' });
});

test('it stays out of the way when something else owns the status line', () => {
  const waiting = setup({ kind: 'waiting_network' });
  waiting.pass.begin();
  waiting.box.time += SHOW_AFTER_MS * 5;
  assert.equal(waiting.pass.progress('live', 1, 2, {}), false);
  assert.equal(waiting.pass.end(), false);
  assert.deepEqual(waiting.box.state, { kind: 'waiting_network' });
  const fresh = setup({ kind: 'idle', lastFinished: null, nextAt: null, failedCount: 0 });
  fresh.pass.begin();
  fresh.box.time += SHOW_AFTER_MS;
  fresh.pass.progress('last_seen', 1, 2, {});
  fresh.pass.end();
  assert.deepEqual(fresh.box.state, { kind: 'idle', lastFinished: null, nextAt: null, failedCount: 0 });
});

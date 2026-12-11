import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RECOVERY_CONFIRM_MS, autoLockOn, idleLockDue, recoveryNeedsTouchId, startOverAllowed, validLockIdle } from '../src/main/lockpolicy.ts';

const on = { touchIdOn: true, hasKey: true, lockIdleMinutes: 5, locked: false };

test('locks after the chosen idle time, not before', () => {
  assert.equal(idleLockDue(on, 299), false);
  assert.equal(idleLockDue(on, 300), true);
  assert.equal(idleLockDue({ ...on, lockIdleMinutes: 1 }, 60), true);
  assert.equal(idleLockDue({ ...on, lockIdleMinutes: 60 }, 3599), false);
});

test('never locks without Touch ID, without a key, when set to Never, or when already locked', () => {
  assert.equal(idleLockDue({ ...on, touchIdOn: false }, 10_000), false);
  assert.equal(idleLockDue({ ...on, hasKey: false }, 10_000), false);
  assert.equal(idleLockDue({ ...on, lockIdleMinutes: 0 }, 10_000), false);
  assert.equal(idleLockDue({ ...on, locked: true }, 10_000), false);
});

test('sleep and screen lock follow the same switch (on unless Never or Touch ID is off)', () => {
  assert.equal(autoLockOn(on), true);
  assert.equal(autoLockOn({ ...on, lockIdleMinutes: 0 }), false);
  assert.equal(autoLockOn({ ...on, touchIdOn: false }), false);
});

test('only the listed choices are accepted', () => {
  for (const v of [0, 1, 5, 15, 30, 60]) assert.equal(validLockIdle(v), true);
  for (const v of [2, 10, 45, 59, 61, -1]) assert.equal(validLockIdle(v), false);
});

test('start over is offered only for data that cannot be opened', () => {
  for (const r of ['no_key', 'wrong_key', 'damaged']) assert.equal(startOverAllowed(r), true, r);
  for (const r of ['touch_id', 'no_folder', null]) assert.equal(startOverAllowed(r), false, String(r));
});

test('the recovery key needs Touch ID when it is on, with a short grace after confirming', () => {
  assert.equal(recoveryNeedsTouchId(false, 0, 1_000_000), false);
  assert.equal(recoveryNeedsTouchId(true, 0, 1_000_000), true);
  assert.equal(recoveryNeedsTouchId(true, 1_000_000, 1_000_000 + RECOVERY_CONFIRM_MS - 1), false);
  assert.equal(recoveryNeedsTouchId(true, 1_000_000, 1_000_000 + RECOVERY_CONFIRM_MS), true);
});

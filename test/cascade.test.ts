import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCascade, nextArchiveCheck, normalizeCascade } from '../src/shared/cascade.ts';

const base = { liveRecheckMinutes: 3, refreshMinutes: 15, quietEveryMinutes: 60 };

test('lowering a row stops at the row above it', () => {
  assert.equal(applyCascade(base, 'refreshMinutes', 1).refreshMinutes, 3);
  assert.equal(applyCascade(base, 'quietEveryMinutes', 5).quietEveryMinutes, 15);
});

test('raising a row pushes the slower rows up with it', () => {
  const a = applyCascade(base, 'liveRecheckMinutes', 15);
  assert.deepEqual(a, { liveRecheckMinutes: 15, refreshMinutes: 15, quietEveryMinutes: 60 });
  const b = applyCascade(base, 'refreshMinutes', 90);
  assert.deepEqual(b, { liveRecheckMinutes: 3, refreshMinutes: 90, quietEveryMinutes: 90 });
  const c = applyCascade({ liveRecheckMinutes: 3, refreshMinutes: 5, quietEveryMinutes: 60 }, 'liveRecheckMinutes', 10);
  assert.equal(c.refreshMinutes, 10);
});

test('an ordinary change leaves the others alone', () => {
  assert.deepEqual(applyCascade(base, 'refreshMinutes', 30), { liveRecheckMinutes: 3, refreshMinutes: 30, quietEveryMinutes: 60 });
});

test('older saved values are brought into order', () => {
  assert.deepEqual(normalizeCascade({ liveRecheckMinutes: 10, refreshMinutes: 5, quietEveryMinutes: 4 }), { liveRecheckMinutes: 10, refreshMinutes: 10, quietEveryMinutes: 10 });
  assert.deepEqual(normalizeCascade(base), base);
});

test('archived rechecks land between half and the whole window', () => {
  const day = 24 * 60 * 60 * 1000;
  assert.equal(nextArchiveCheck(0, 7 * day, 0), 3.5 * day);
  assert.equal(nextArchiveCheck(0, 7 * day, 1), 7 * day);
  assert.equal(nextArchiveCheck(1000, 7 * day, 0.5), 1000 + Math.round(7 * day * 0.75)); // 5.25 days
});

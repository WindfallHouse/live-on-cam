import { test } from 'node:test';
import assert from 'node:assert/strict';
import { silenceKnownWarnings } from '../scripts/known-warnings.mjs';

test('only the harmless missing .icon line is hidden; every other warning still shows', () => {
  const shown: unknown[] = [];
  const fake = { warn: (...args: unknown[]) => { shown.push(args[0]); } };
  const restore = silenceKnownWarnings(fake);
  fake.warn('WARNING: Could not find icon "build/icon.icns" with extension ".icon", skipping this app icon format');
  fake.warn('WARNING: Could not find icon "build/icon.icns" with extension ".icns", skipping this app icon format');
  fake.warn('WARNING: something else');
  assert.deepEqual(shown, [
    'WARNING: Could not find icon "build/icon.icns" with extension ".icns", skipping this app icon format',
    'WARNING: something else',
  ]);
  restore();
  fake.warn('WARNING: Could not find icon "x" with extension ".icon", skipping this app icon format');
  assert.equal(shown.length, 3, 'after restoring, everything shows again');
});

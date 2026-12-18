import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateButton } from '../src/shared/updatebutton.ts';

test('Settings > Updates: the button checks until a version is known, then offers the update', () => {
  assert.deepEqual(updateButton({ available: null, canInstall: true, busy: false }), { label: 'Check now', action: 'checkUpdates', disabled: false });
  assert.deepEqual(updateButton({ available: { version: '1.1.0' }, canInstall: true, busy: false }), { label: 'Update to 1.1.0', action: 'installUpdate', disabled: false });
});

test('a copy that cannot replace itself keeps the Check now button', () => {
  assert.deepEqual(updateButton({ available: { version: '1.1.0' }, canInstall: false, busy: false }), { label: 'Check now', action: 'checkUpdates', disabled: false });
});

test('the button is disabled while checking or updating', () => {
  assert.equal(updateButton({ available: null, canInstall: true, busy: true }).disabled, true);
  assert.equal(updateButton({ available: { version: '1.1.0' }, canInstall: true, busy: true }).disabled, true);
});

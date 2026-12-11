import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_QUICK_HIDE, showAccelerator, validAccelerator } from '../src/shared/privacy.ts';
import { alertText } from '../src/main/alerts.ts';

test('accepts ordinary shortcuts and the default', () => {
  assert.ok(validAccelerator(DEFAULT_QUICK_HIDE));
  assert.ok(validAccelerator('Command+Shift+9'));
  assert.ok(validAccelerator('Control+F12'));
});

test('rejects bad shortcuts', () => {
  for (const bad of ['H', 'Shift+H', 'Alt+Control+H', 'Control+Control+H', 'Control+Alt+', 'Control+Hh', 'Super+H', '', 5, null, 'Control+F25']) {
    assert.equal(validAccelerator(bad), false, String(bad));
  }
});

test('shows a shortcut the Mac way', () => {
  assert.equal(showAccelerator('Control+Alt+H'), '⌃⌥H');
  assert.equal(showAccelerator('Command+Shift+F5'), '⌘⇧F5');
});

test('generic alert text names no cam', () => {
  const room = { id: 1, username: 'made_up_room', provider: 'chaturbate' as const, status: 'live' as const, notify: true, lastAlertAt: null };
  const one = alertText({ kind: 'one', room }, () => 'Site', true);
  assert.equal(one.title, 'A cam is live');
  assert.ok(!JSON.stringify(one).includes('made_up_room'));
  const named = alertText({ kind: 'one', room }, () => 'Site', false);
  assert.ok(named.title.includes('made_up_room'));
});

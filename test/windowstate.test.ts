import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isVisible, loadWindowState, saveWindowState } from '../src/main/windowstate.ts';

test('a saved window position is used only while it is on a screen', () => {
  const screens = [{ x: 0, y: 25, width: 1512, height: 920 }];
  assert.equal(isVisible({ x: 100, y: 100, width: 800, height: 600 }, screens), true);
  assert.equal(isVisible({ x: 2000, y: 100, width: 800, height: 600 }, screens), false); // second display unplugged
  assert.equal(isVisible({ x: 1450, y: 100, width: 800, height: 600 }, screens), false); // only a sliver showing
  const dir = mkdtempSync(join(tmpdir(), 'lcc-'));
  const file = join(dir, 'window-state.json');
  const min = { width: 720, height: 520 };
  assert.equal(loadWindowState(file, screens, min), null); // no file yet
  saveWindowState(file, { x: 100, y: 100, width: 500, height: 900, maximized: true });
  assert.deepEqual(loadWindowState(file, screens, min), { x: 100, y: 100, width: 720, height: 900, maximized: true });
  writeFileSync(file, '{"x":"a"}');
  assert.equal(loadWindowState(file, screens, min), null);
});

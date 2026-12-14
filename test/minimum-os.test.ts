import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BUNDLE_INFO } from '../scripts/bundle-info.mjs';

// Electron 45.7.0 declares LSMinimumSystemVersion 13.0 (read from its official Mac build). The app must not declare less,
// or macOS 12 would start an app that cannot run. Re-check this number whenever Electron is upgraded.
const ELECTRON_MINIMUM_MACOS = 13;

test('the app declares at least the macOS version Electron needs, and the README and page say the same', () => {
  const declared = Number.parseFloat(String(BUNDLE_INFO.LSMinimumSystemVersion));
  assert.ok(declared >= ELECTRON_MINIMUM_MACOS, `declares ${declared}, Electron needs ${ELECTRON_MINIMUM_MACOS}`);
  const major = Math.floor(declared);
  assert.match(readFileSync(existsSync('public/README.md') ? 'public/README.md' : 'README.md', 'utf8'), new RegExp(`macOS ${major} or later`));
  assert.match(readFileSync('site/index.html', 'utf8'), new RegExp(`macOS ${major} or later`));
});

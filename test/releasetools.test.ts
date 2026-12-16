import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { assetNames, checkTag, checkVersion, notesFor } from '../scripts/release-tools.mjs';
import { fuseProblems } from '../scripts/fuses.mjs';

const LOG = `# Changelog

## Unreleased
- Work in progress.

## 1.0.0-beta.2 (2027-01-05)
- Second beta.

## 1.0.0-beta.1
- First beta.
- Another line.

## 0.9.0
`;

test('only plain version numbers are accepted', () => {
  for (const ok of ['1.2.3', '0.42.0', '1.0.0-beta.1', '2.0.0-rc.10']) checkVersion(ok);
  for (const bad of ['', 'v1.2.3', '1.2', '1.2.3.4', '1.2.3-', '1.2.3 beta', '1.2.3\n', '../1.2.3', '1.2.3-beta;rm']) {
    assert.throws(() => checkVersion(bad), /plain version number/, bad);
  }
});

test('the tag must be v plus the package.json version', () => {
  checkTag('v1.2.3', '1.2.3');
  checkTag('v1.0.0-beta.1', '1.0.0-beta.1');
  assert.throws(() => checkTag('1.2.3', '1.2.3'), /must be v1\.2\.3/);
  assert.throws(() => checkTag('v1.2.4', '1.2.3'), /does not match/);
  assert.throws(() => checkTag('v1.2.3-beta.1', '1.2.3'), /does not match/);
});

test('release notes are the section for that version, up to the next heading', () => {
  assert.equal(notesFor(LOG, '1.0.0-beta.1'), '- First beta.\n- Another line.\n');
  assert.equal(notesFor(LOG, '1.0.0-beta.2'), '- Second beta.\n');
});

test('release notes fail when the section is missing or empty', () => {
  assert.throws(() => notesFor(LOG, '1.0.0'), /no "## 1\.0\.0" section/);
  assert.throws(() => notesFor(LOG, '0.9.0'), /empty/);
  assert.throws(() => notesFor(LOG, '1.0.0-beta'), /no "## 1\.0\.0-beta" section/);
});

test('a version heading is not matched by a longer version that starts with it', () => {
  assert.throws(() => notesFor('## 1.0.0-beta.10\n- Ten.\n', '1.0.0-beta.1'), /no "## 1\.0\.0-beta\.1" section/);
});

test('every release has a versioned download name and the fixed name the page links to', () => {
  assert.deepEqual(assetNames('1.2.3'), { versioned: 'LiveOnCam-1.2.3-arm64.dmg', fixed: 'LiveOnCam-arm64.dmg' });
});

test('fuse read-back: all five switches as wanted passes; any other state is named', () => {
  const good = { 0: 48, 2: 48, 3: 48, 4: 49, 5: 49 };
  assert.deepEqual(fuseProblems(good), []);
  assert.deepEqual(fuseProblems({ ...good, 0: 49 }), ['RunAsNode should be off but reads on']);
  assert.deepEqual(fuseProblems({ ...good, 5: 48 }), ['OnlyLoadAppFromAsar should be on but reads off']);
  assert.deepEqual(fuseProblems({ ...good, 4: 48 }), ['EnableEmbeddedAsarIntegrityValidation should be on but reads off']);
  assert.deepEqual(fuseProblems({ ...good, 3: 144 }), ['EnableNodeCliInspectArguments should be off but reads state 144']);
});

test('the disk image tool is pinned by version and file hash, and installed with hashes required and wheels only', () => {
  const req = readFileSync('scripts/dmg-requirements.txt', 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#'));
  const pins = req.filter((l) => /^[A-Za-z0-9_.-]+==\d+(\.\d+)*\s*\\?$/.test(l.trim()));
  assert.deepEqual(pins.map((l) => l.split('==')[0]).sort(), ['dmgbuild', 'ds_store', 'mac_alias']);
  const hashes = req.filter((l) => l.includes('--hash='));
  assert.equal(hashes.length, pins.length);
  for (const h of hashes) assert.match(h.trim(), /^--hash=sha256:[0-9a-f]{64}$/);
  const script = readFileSync('scripts/make-dmg.mjs', 'utf8');
  assert.match(script, /'--require-hashes'/);
  assert.match(script, /'--only-binary=:all:'/);
  assert.match(script, /dmg-requirements\.txt/);
});

test('the disk image window: picture sizes match the 660 x 400 window and the icons sit where the picture leaves room', () => {
  const size = (p: string) => { const b = readFileSync(p); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  assert.deepEqual(size('build/dmg-background.png'), [660, 400]);
  assert.deepEqual(size('build/dmg-background@2x.png'), [1320, 800]);
  const settings = readFileSync('scripts/dmg-settings.py', 'utf8');
  assert.match(settings, /window_rect = \(\(\d+, \d+\), \(660, 432\)\)/);
  assert.match(settings, /icon_size = 128/);
  assert.match(settings, /icon_locations = \{app_name: \(180, 194\), "Applications": \(480, 194\)\}/);
  assert.match(settings, /symlinks = \{"Applications": "\/Applications"\}/);
});

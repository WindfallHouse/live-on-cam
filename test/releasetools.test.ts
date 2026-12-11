import assert from 'node:assert/strict';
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

test('fuse read-back: all four switches as wanted passes; any other state is named', () => {
  const good = { 0: 48, 2: 48, 3: 48, 5: 49 };
  assert.deepEqual(fuseProblems(good), []);
  assert.deepEqual(fuseProblems({ ...good, 0: 49 }), ['RunAsNode should be off but reads on']);
  assert.deepEqual(fuseProblems({ ...good, 5: 48 }), ['OnlyLoadAppFromAsar should be on but reads off']);
  assert.deepEqual(fuseProblems({ ...good, 3: 144 }), ['EnableNodeCliInspectArguments should be off but reads state 144']);
});

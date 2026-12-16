import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FuseV1Options } from '@electron/fuses';
import { FUSES } from '../scripts/fuses.mjs';

test('the installed app cannot be started as plain Node, with NODE_OPTIONS or with --inspect', () => {
  assert.equal(FUSES[FuseV1Options.RunAsNode], false);
  assert.equal(FUSES[FuseV1Options.EnableNodeOptionsEnvironmentVariable], false);
  assert.equal(FUSES[FuseV1Options.EnableNodeCliInspectArguments], false);
  assert.equal(FUSES[FuseV1Options.OnlyLoadAppFromAsar], true);
});

test('the installed app refuses to start with a changed app.asar (audit 2026-12-16, finding 1)', () => {
  assert.equal(FUSES[FuseV1Options.EnableEmbeddedAsarIntegrityValidation], true);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { safeImageType } from '../src/main/thumbs.ts';
import { classifyNonRoom } from '../src/main/urls.ts';

test('only plain image types are accepted', () => {
  assert.equal(safeImageType('image/jpeg'), 'image/jpeg');
  assert.equal(safeImageType('IMAGE/PNG; charset=binary'), 'image/png');
  assert.equal(safeImageType('image/jpeg" onerror="x'), null);
  assert.equal(safeImageType('text/html'), null);
  assert.equal(safeImageType('image/svg+xml'), null);
  assert.equal(safeImageType(null), null);
});

test('pasted tokens that are not cams are told apart', () => {
  assert.equal(classifyNonRoom('https://example.com/someone'), 'not_supported');
  assert.equal(classifyNonRoom('example.org/someone'), 'not_supported');
  assert.equal(classifyNonRoom('sunny_day_22'), 'not_a_room');
  assert.equal(classifyNonRoom('https://chaturbate.com/tag/something/'), 'not_a_room');
});

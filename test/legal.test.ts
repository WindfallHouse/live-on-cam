import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEGAL_STATEMENTS, LEGAL_VERSION, LICENSE_STATEMENT, legalAccepted } from '../src/shared/legal.ts';

test('the confirmation counts only for the current wording', () => {
  assert.equal(legalAccepted(null), false);
  assert.equal(legalAccepted(''), false);
  assert.equal(legalAccepted(String(LEGAL_VERSION)), true);
  assert.equal(legalAccepted(String(LEGAL_VERSION - 1)), false); // an older wording: asked again
  assert.equal(legalAccepted(String(LEGAL_VERSION + 1)), false);
});

test('four statements are confirmed in all: three, plus the license', () => {
  assert.equal(LEGAL_STATEMENTS.length + 1, 4);
  assert.ok(LICENSE_STATEMENT.length > 0);
  assert.ok(Number.isInteger(LEGAL_VERSION) && LEGAL_VERSION >= 1);
});

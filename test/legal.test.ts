import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { TERMS_TEXT, LEGAL_STATEMENTS, LEGAL_VERSION, TERMS_STATEMENT, legalAccepted } from '../src/shared/legal.ts';

test('the confirmation counts only for the current wording', () => {
  assert.equal(legalAccepted(null), false);
  assert.equal(legalAccepted(''), false);
  assert.equal(legalAccepted(String(LEGAL_VERSION)), true);
  assert.equal(legalAccepted(String(LEGAL_VERSION - 1)), false); // an older wording: asked again
  assert.equal(legalAccepted(String(LEGAL_VERSION + 1)), false);
});

test('three checks are confirmed in all: age and legality in one, responsibility, and the terms of use', () => {
  assert.equal(LEGAL_STATEMENTS.length + 1, 3);
  assert.match(LEGAL_STATEMENTS[0] ?? '', /legal to view where I live, and I am of legal age/);
  assert.ok(TERMS_STATEMENT.length > 0);
  assert.ok(Number.isInteger(LEGAL_VERSION) && LEGAL_VERSION >= 2);
});

test('the terms, the README and the project page say the same things about data and sites', () => {
  const readme = readFileSync(existsSync('public/README.md') ? 'public/README.md' : 'README.md', 'utf8');
  const page = readFileSync('site/index.html', 'utf8');
  // The facts the terms state: each also appears in the README's Privacy section.
  for (const [inTerms, inReadme] of [[/internet address/, /internet address/], [/GitHub/, /GitHub/], [/no tracking/i, /no tracking/i], [/user accounts/, /No accounts/], [/encrypted/, /encrypted/], [/click Update/, /click Update/]] as const) {
    assert.match(TERMS_TEXT, inTerms);
    assert.match(readme, inReadme);
  }
  assert.match(TERMS_TEXT, /does not verify age/);
  assert.match(TERMS_TEXT, /To the extent permitted by law/);
  assert.match(TERMS_TEXT, /Sites can change or block access at any time/);
  assert.match(TERMS_TEXT, /illegal where you live/);
  assert.match(page, /not affiliated with or endorsed by any cam site/);
  assert.doesNotMatch(TERMS_TEXT, /personal tool|private purposes|\(draft\)/);
});

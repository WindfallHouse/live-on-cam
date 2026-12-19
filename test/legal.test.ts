import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { AFFILIATE_NOTE, TERMS_TEXT, LEGAL_STATEMENTS, LEGAL_VERSION, TERMS_STATEMENT, USES_AFFILIATE_LINKS, affiliateSentence, legalAccepted } from '../src/shared/legal.ts';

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
  assert.match(page, /not endorsed by any cam site/);
  assert.match(readme, /not endorsed by any cam site/);
  // The affiliate disclosure says the same thing everywhere it appears.
  assert.match(AFFILIATE_NOTE, /affiliate code, which can earn them a commission at no cost to you/);
  assert.match(TERMS_TEXT, /affiliate code, which can earn them a commission at no cost to you/);
  assert.match(readme, /affiliate code, which can earn them a commission at no cost to you/);
  assert.match(page, /affiliate code, which can earn them a commission at no cost to you/);
  assert.equal(USES_AFFILIATE_LINKS, true);
  assert.doesNotMatch(TERMS_TEXT, /not connected to the app or its authors/);
  assert.doesNotMatch(TERMS_TEXT, /personal tool|private purposes|\(draft\)/);
});

test('the Settings affiliate sentence names the sites this build has a key for', async () => {
  const { affiliateSites } = await import('../src/main/urls.ts');
  assert.equal(affiliateSentence([]), '');
  assert.equal(affiliateSentence(['CamSoda']), 'Links to CamSoda may include the authors’ affiliate code, which can earn them a commission at no cost to you.');
  assert.match(affiliateSentence(['A', 'B']), /^Links to A and B may/);
  assert.match(affiliateSentence(['A', 'B', 'C']), /^Links to A, B and C may/);
  // A build lists only the sites it has a key for.
  assert.deepEqual(affiliateSites({}), []);
  assert.deepEqual(affiliateSites({ camsoda: { id: 'demo' } }), ['camsoda']);
  assert.deepEqual(affiliateSites({ chaturbate: { id: 'demo' } }), []);
});

test('the page shows the affiliate row only when the build has sites, and the main process sends names only', () => {
  const app = readFileSync('src/renderer/app.ts', 'utf8');
  assert.match(app, /affiliateRow\.hidden = affiliateText === ''/);
  assert.match(app, /<div class="srow" id="affiliateRow" hidden>/);
  const main = readFileSync('src/main/main.ts', 'utf8');
  assert.match(main, /affiliateSites: affiliateSites\(BUNDLED_SITE_KEYS\)/);
});

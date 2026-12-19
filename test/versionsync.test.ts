import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

test('package-lock.json carries the same version as package.json (both are public)', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { version: string; packages: Record<string, { version?: string }> };
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages['']?.version, pkg.version);
});

test('the promo page shows the version in package.json, so a release cannot ship with the old number on the page', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
  const shown = /<span data-release>version ([^ ]+) &middot;/.exec(readFileSync('site/index.html', 'utf8'))?.[1];
  assert.equal(shown, pkg.version);
});

test('the public changelog has notes for the version in package.json', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
  // In the private repo the public notes are public/CHANGELOG.md; in the public repo they are CHANGELOG.md.
  const file = existsSync('public/CHANGELOG.md') ? 'public/CHANGELOG.md' : 'CHANGELOG.md';
  assert.match(readFileSync(file, 'utf8'), new RegExp(`^## ${pkg.version.replace(/\./g, '\\.')}( |$)`, 'm'));
});

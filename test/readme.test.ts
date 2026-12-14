import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

// In the private repo the public README is public/README.md; in the exported repo it is README.md.
const readme = readFileSync(existsSync('public/README.md') ? 'public/README.md' : 'README.md', 'utf8');

test('the README has an Install section (the page links to #install) with the six steps and the first-open pictures', () => {
  assert.match(readme, /^## Install$/m);
  for (const n of [1, 2, 3, 4, 5, 6]) assert.match(readme, new RegExp(`^${n}\\. `, 'm'));
  assert.match(readme, /Open Anyway/);
  assert.match(readme, /Always Allow/);
  for (const m of readme.matchAll(/\]\((site\/shots\/[^)]+)\)/g)) assert.ok(existsSync(m[1]!), `missing picture ${m[1]}`);
});

test('the README keeps to the wording rules and describes the update and uninstall as built', () => {
  for (const bad of [/18\s*\+/, /affiliate (link|program|account)/i, /work(ing)? around/i, /\bNew York\b/])
    assert.ok(!bad.test(readme), `not allowed: ${bad}`);
  assert.match(readme, /Nothing installs until you press \*\*Update\*\*/);
  assert.match(readme, /Uninstall Live & On Cam/);
});

test('the page links to the README steps', () => {
  assert.match(readFileSync('site/index.html', 'utf8'), /live-on-cam#install/);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { siteKeys } from '../scripts/sitekeys-check.mjs';

// Made-up key values only. The value 'demo_value_123' must never appear in any message.
const VALUE = 'demo_value_123';
const noFile = join(tmpdir(), 'lcc-no-such-site-keys.json');
const run = (keys: string | undefined, extra: Record<string, string> = {}, file = noFile) =>
  siteKeys({ ...(keys === undefined ? {} : { LCC_SITE_KEYS: keys }), ...extra }, file);
const stops = (fn: () => unknown, pattern: RegExp): void => {
  assert.throws(fn, (err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    assert.match(msg, pattern);
    assert.ok(!msg.includes(VALUE), `the message must not show the value: ${msg}`);
    return true;
  });
};

test('site keys: none set gives an empty set, and an empty variable counts as not set (a missing CI secret is empty)', () => {
  assert.deepEqual(run(undefined), { text: '{}', names: [] });
  assert.deepEqual(run(''), { text: '{}', names: [] });
  assert.deepEqual(run('  \n'), { text: '{}', names: [] });
});

test('site keys: a good key is kept and named by site and field only', () => {
  const r = run(JSON.stringify({ camsoda: { id: VALUE } }));
  assert.deepEqual(r.names, ['camsoda.id']);
  assert.deepEqual(JSON.parse(r.text), { camsoda: { id: VALUE } });
});

test('site keys: the variable wins over the file, and the file is used when the variable is empty', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lcc-keys-'));
  const file = join(dir, 'site-keys.json');
  writeFileSync(file, JSON.stringify({ camsoda: { id: 'from_file' } }));
  assert.equal(JSON.parse(run('', {}, file).text).camsoda.id, 'from_file');
  assert.equal(JSON.parse(run(JSON.stringify({ camsoda: { id: VALUE } }), {}, file).text).camsoda.id, VALUE);
});

test('site keys: anything the app would silently drop stops the build, without showing the value or a name from the keys', () => {
  stops(() => run(`{"camsoda":{"id":"${VALUE}"`), /not valid JSON/);
  stops(() => run('[]'), /must be a JSON object of sites/);
  stops(() => run(JSON.stringify(VALUE)), /must be a JSON object of sites/);
  stops(() => run(JSON.stringify({ camsoda: VALUE })), /camsoda: must be an object of fields/);
  stops(() => run(JSON.stringify({ camsoda: {} })), /camsoda: must be an object of fields/);
  stops(() => run(JSON.stringify({ camsoda: { ID: VALUE } })), /camsoda: 1 field\(s\) the app would not use/);
  stops(() => run(JSON.stringify({ camsoda: { id: 12345 } })), /camsoda: 1 field\(s\) the app would not use/);
  stops(() => run(JSON.stringify({ camsoda: { id: ' ' } })), /camsoda: 1 field\(s\) the app would not use/);
  stops(() => run(JSON.stringify({ [VALUE]: { id: 'x' } })), /1 site\(s\) the app does not know/);
});

test('site keys: a required key must be present, so a release cannot ship without it', () => {
  stops(() => run(undefined, { LCC_REQUIRE_SITE_KEYS: 'camsoda.id' }), /required for this build are missing: camsoda\.id/);
  stops(() => run(JSON.stringify({ camsoda: { other: VALUE } }), { LCC_REQUIRE_SITE_KEYS: 'camsoda.id' }), /missing: camsoda\.id/);
  assert.deepEqual(run(JSON.stringify({ camsoda: { id: VALUE } }), { LCC_REQUIRE_SITE_KEYS: ' camsoda.id , ' }).names, ['camsoda.id']);
});

// The workflows sit in public/.github here and in .github once exported.
const wf = (name: string): string => readFileSync(existsSync(`public/.github/workflows/${name}`) ? `public/.github/workflows/${name}` : `.github/workflows/${name}`, 'utf8');
const workflow = wf('release.yml');

test('release workflow: the site keys go to the build step of the Ubuntu build job only, and are required there', () => {
  const uses = workflow.split('\n').filter((l) => l.includes('secrets.LCC_SITE_KEYS'));
  assert.deepEqual(uses.map((l) => l.trim()), ['LCC_SITE_KEYS: ${{ secrets.LCC_SITE_KEYS }}']);
  const jobs = workflow.split(/\n  (?=[a-z-]+:\n)/);
  const withKeys = jobs.filter((j) => j.includes('secrets.LCC_SITE_KEYS'));
  assert.equal(withKeys.length, 1);
  const job = withKeys[0]!;
  assert.match(job, /^build:/);
  assert.match(job, /runs-on: ubuntu-latest/);
  assert.doesNotMatch(job, /environment:/, 'the build job never gets the certificate environment');
  assert.doesNotMatch(job, /secrets\.RELEASE_CERT/);
  assert.match(job, /LCC_SITE_KEYS: \$\{\{ secrets\.LCC_SITE_KEYS \}\}\n\s+LCC_REQUIRE_SITE_KEYS: [a-z0-9_.,]+\n\s+run: npm run build\n/);
});

test('release workflow: every site the app turns on from a bundled key is required, and no pull request can run it', () => {
  const required = /LCC_REQUIRE_SITE_KEYS: ([a-z0-9_.,]+)/.exec(workflow)?.[1]?.split(',') ?? [];
  const gated = [...readFileSync('src/main/providers/index.ts', 'utf8').matchAll(/BUNDLED_SITE_KEYS\.([a-z0-9_]+)\?\.([a-z0-9_]+)/g)].map((m) => `${m[1]}.${m[2]}`);
  assert.ok(gated.length > 0);
  for (const g of gated) assert.ok(required.includes(g), `${g} is not required by the release workflow`);
  const on = /\non:\n([\s\S]*?)\n[a-z]/.exec(workflow)?.[1] ?? '';
  assert.doesNotMatch(on, /pull_request/);
  for (const f of ['release.yml', 'ci.yml', 'pages.yml', 'release-retry.yml']) assert.doesNotMatch(wf(f), /pull_request_target|workflow_run/, f);
});

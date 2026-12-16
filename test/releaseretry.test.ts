import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide, madeRelease, readRetrySettings, retry, scheduledStall, type Run } from '../scripts/ci-release-retry.mjs';
import type { Job } from '../scripts/ci-watch-runner.mjs';

const T0 = Date.UTC(2026, 11, 15, 20, 0);
const HOUR = 3_600_000;
const run = (over: Partial<Run> = {}): Run => ({ id: 1, head_branch: 'v1.0.0', event: 'push', status: 'completed', conclusion: 'cancelled', created_at: new Date(T0).toISOString(), run_attempt: 1, ...over });
const stuckJobs: Job[] = [
  { name: 'test', status: 'completed', conclusion: 'success', runner_name: 'GitHub Actions 3' },
  { name: 'build', status: 'completed', conclusion: 'success', runner_name: 'GitHub Actions 4' },
  { name: 'sign', status: 'completed', conclusion: 'cancelled', runner_name: null },
];

test('starts a round when a pushed tag got no Mac, nothing succeeded or is going, and it is within 24 hours', () => {
  assert.deepEqual(decide([run(), run({ id: 2, event: 'workflow_dispatch', created_at: new Date(T0 + HOUR).toISOString() })], stuckJobs, T0 + 7 * HOUR, false), { start: true });
});

test('does nothing in every other case, and says why', () => {
  const why = (runs: Run[], jobs: Job[], now: number, released = false) => {
    const d = decide(runs, jobs, now, released);
    assert.equal(d.start, false);
    return 'why' in d ? d.why : '';
  };
  assert.match(why([], stuckJobs, T0), /no Release run/);
  assert.match(why([run(), run({ id: 2, conclusion: 'success' })], stuckJobs, T0, true), /already made the draft release/);
  assert.match(why([run(), run({ id: 2, status: 'in_progress', conclusion: null })], stuckJobs, T0), /still going/);
  assert.match(why([run({ event: 'workflow_dispatch' })], stuckJobs, T0), /test builds/);
  assert.match(why([run()], stuckJobs, T0 + 24 * HOUR), /24 hours/);
  assert.match(why([run()], [{ name: 'test', status: 'completed', conclusion: 'failure' }], T0), /did not pass its tests/);
  // A Mac job that did get a runner and then failed (a signing error, say) is not retried.
  assert.match(why([run()], [stuckJobs[0]!, stuckJobs[1]!, { name: 'sign', status: 'completed', conclusion: 'failure', runner_name: 'GitHub Actions 9' }], T0), /lack of a Mac/);
  // A plain hand run's Mac job (sign-adhoc) stuck counts the same as sign.
  assert.deepEqual(decide([run()], [stuckJobs[0]!, stuckJobs[1]!, { name: 'sign', status: 'completed', conclusion: 'skipped', runner_name: null }, { name: 'sign-adhoc', status: 'completed', conclusion: 'cancelled', runner_name: null }], T0, false), { start: true });
  // A tag made before the build moved to Ubuntu (1.0.0-beta.3 and older) ran build on a Mac: build stuck still counts.
  assert.deepEqual(decide([run()], [stuckJobs[0]!, { name: 'build', status: 'completed', conclusion: 'cancelled', runner_name: null }], T0, false), { start: true });
  // The Ubuntu build failing (it got a runner) is not a lack of a Mac.
  assert.match(why([run()], [stuckJobs[0]!, { name: 'build', status: 'completed', conclusion: 'failure', runner_name: 'GitHub Actions 4' }], T0), /lack of a Mac/);
});

test('settings: the tag comes from package.json and must be a plain version', () => {
  const env = { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'example/app' };
  assert.equal(readRetrySettings(env, '{"version":"1.0.0-beta.3"}').tag, 'v1.0.0-beta.3');
  assert.throws(() => readRetrySettings(env, '{"version":"1.0.0; rm"}'));
  assert.throws(() => readRetrySettings({ ...env, GITHUB_TOKEN: '' }, '{"version":"1.0.0"}'), /GITHUB_TOKEN/);
  assert.throws(() => readRetrySettings({ ...env, GITHUB_REPOSITORY: 'a/b/c' }, '{"version":"1.0.0"}'), /GITHUB_REPOSITORY/);
});

function fake(opts: { tagExists?: boolean; runs?: Run[]; jobs?: Job[]; jobsById?: Record<number, Job[]>; failRuns?: boolean }) {
  const calls: { method: string; url: string; body?: any }[] = [];
  const summary: string[] = [];
  const deps = {
    fetch: async (url: string, init: { method: string; body?: string }) => {
      calls.push({ method: init.method, url, body: init.body ? JSON.parse(init.body) : undefined });
      let body: unknown = null;
      if (url.includes('/git/matching-refs/tags/')) body = opts.tagExists === false ? [] : [{ ref: 'refs/tags/v1.0.0' }];
      else if (url.includes('/actions/workflows/release.yml/runs')) {
        if (opts.failRuns) return { ok: false, status: 502, json: async () => null };
        body = { workflow_runs: opts.runs ?? [] };
      } else if (url.includes('/jobs')) {
        const id = Number(/\/runs\/(\d+)\//.exec(url)?.[1]);
        body = { jobs: opts.jobsById?.[id] ?? opts.jobs ?? [] };
      }
      return { ok: true, status: init.method === 'POST' ? 204 : 200, json: async () => body };
    },
    now: () => T0 + 7 * HOUR,
    log: () => {},
    summary: (t: string) => { summary.push(t); },
    env: { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'example/app', GITHUB_API_URL: 'https://api.example.test' },
    packageJson: '{"version":"1.0.0"}',
  };
  return { deps, calls, summary };
}

test('a scheduled round starts a release run on the tag: macos-latest, round fixed, run 1, no pause', async () => {
  const f = fake({ runs: [run(), run({ id: 7, head_branch: 'v1.0.0', event: 'workflow_dispatch', created_at: new Date(T0 + HOUR).toISOString(), run_attempt: 2 })], jobs: stuckJobs });
  assert.equal(await retry(f.deps), 0);
  // The newest run's latest attempt is the one read.
  assert.ok(f.calls.some((c) => c.url.endsWith('/actions/runs/7/attempts/2/jobs?per_page=100')));
  const posts = f.calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 1);
  assert.equal(posts[0]!.url, 'https://api.example.test/repos/example/app/actions/workflows/release.yml/dispatches');
  assert.deepEqual(posts[0]!.body, { ref: 'v1.0.0', inputs: { runner: 'macos-latest', release: 'true', round: 'fixed', try: '1', pause: '0', stall: '3' } }); // the fake clock is 03:00, the first half of the hour
});

test('no tag, or runs for another branch only: nothing is started', async () => {
  const none = fake({ tagExists: false });
  assert.equal(await retry(none.deps), 0);
  assert.equal(none.calls.filter((c) => c.method === 'POST').length, 0);
  const other = fake({ runs: [run({ head_branch: 'main' })], jobs: stuckJobs });
  assert.equal(await retry(other.deps), 0);
  assert.equal(other.calls.filter((c) => c.method === 'POST').length, 0);
  assert.match(other.summary.join('\n'), /no Release run/);
});

test('a plain test build on the tag that got a Mac does not count as released; a run whose release job succeeded does', async () => {
  assert.equal(madeRelease([[{ name: 'build', status: 'completed', conclusion: 'success' }, { name: 'release', status: 'completed', conclusion: 'skipped' }]]), false);
  assert.equal(madeRelease([[{ name: 'release', status: 'completed', conclusion: 'success' }]]), true);
  const testBuild: Job[] = [stuckJobs[0]!, { name: 'build', status: 'completed', conclusion: 'success', runner_name: 'GitHub Actions 9' }, { name: 'sign', status: 'completed', conclusion: 'skipped' }, { name: 'release', status: 'completed', conclusion: 'skipped' }];
  const runs = [run({ id: 1 }), run({ id: 2, event: 'workflow_dispatch', conclusion: 'success', created_at: new Date(T0 + HOUR).toISOString() }), run({ id: 3, event: 'workflow_dispatch', created_at: new Date(T0 + 2 * HOUR).toISOString() })];
  const f = fake({ runs, jobsById: { 2: testBuild, 3: stuckJobs } });
  assert.equal(await retry(f.deps), 0);
  assert.equal(f.calls.filter((c) => c.method === 'POST').length, 1, 'the round is still started');
  const done = fake({ runs, jobsById: { 2: [...testBuild.slice(0, 3), { name: 'release', status: 'completed', conclusion: 'success' }], 3: stuckJobs } });
  assert.equal(await retry(done.deps), 0);
  assert.equal(done.calls.filter((c) => c.method === 'POST').length, 0);
  assert.match(done.summary.join('\n'), /already made the draft release/);
});

test('a failed request writes one summary line and exits 1, starting nothing', async () => {
  const f = fake({ failRuns: true });
  assert.equal(await retry(f.deps), 1);
  assert.equal(f.calls.filter((c) => c.method === 'POST').length, 0);
  assert.match(f.summary.join('\n'), /stopped, because a request to GitHub failed \(GET .* answered 502\)\. Nothing was started\./);
});

test('half-hourly scheduled rounds alternate the queue cutoff: 3 minutes at 13 past, 5 at 43 past; a late start keeps its half', () => {
  const at = (h: number, m: number) => scheduledStall(Date.UTC(2026, 11, 16, h, m));
  assert.deepEqual([at(0, 13), at(0, 43), at(1, 13), at(1, 43), at(22, 13), at(23, 43)], ['3', '5', '3', '5', '3', '5']);
  assert.equal(at(3, 29), '3'); // 13 past, delayed by up to 16 minutes
  assert.equal(at(3, 59), '5'); // 43 past, delayed by up to 16 minutes
});

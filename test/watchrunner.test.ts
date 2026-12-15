import assert from 'node:assert/strict';
import { test } from 'node:test';
import { afterRound, ALLOWED, CHAIN_MS, FIXED_UTC, judge, nextFixed, nextImage, permanent, POLL_MS, QUIET_FROM, QUIET_TO, readSettings, ROTATION, ROUND_SIZE, STALL_MS, utcClock, waitLines, watch, WATCH_MS, type Job } from '../scripts/ci-watch-runner.mjs';

const ENV = {
  GITHUB_TOKEN: 'test-token',
  GITHUB_REPOSITORY: 'example/app',
  GITHUB_RUN_ID: '100',
  GITHUB_RUN_ATTEMPT: '1',
  GITHUB_REF: 'refs/tags/v1.0.0',
  GITHUB_API_URL: 'https://api.example.test',
  RUNNER_IMAGE: 'macos-latest',
  TRY: '1',
  RELEASE: 'true',
};

/** A fake GitHub: each GET of the jobs returns the next list (the last one repeats); POSTs are recorded. */
function fakeGitHub(lists: Job[][], opts: { dispatchStatus?: number; cancelStatus?: number; getStatus?: number; start?: number; runs?: unknown[]; runsStatus?: number } = {}) {
  const calls: { method: string; url: string; body?: any }[] = [];
  let i = 0;
  let clock = opts.start ?? 0;
  const summary: string[] = [];
  const deps = {
    fetch: async (url: string, init: { method: string; body?: string }) => {
      calls.push({ method: init.method, url, body: init.body ? JSON.parse(init.body) : undefined });
      if (init.method === 'GET') {
        if (url.includes('/actions/workflows/release.yml/runs')) {
          if (opts.runsStatus) return { ok: false, status: opts.runsStatus, json: async () => null };
          const runs = opts.runs ?? [{ head_branch: 'v1.0.0', created_at: new Date(opts.start ?? 0).toISOString() }];
          return { ok: true, status: 200, json: async () => ({ workflow_runs: runs }) };
        }
        if (opts.getStatus) return { ok: false, status: opts.getStatus, json: async () => null };
        const jobs = lists[Math.min(i, lists.length - 1)];
        i += 1;
        return { ok: true, status: 200, json: async () => ({ jobs }) };
      }
      const status = url.endsWith('/dispatches') ? (opts.dispatchStatus ?? 204) : (opts.cancelStatus ?? 202);
      return { ok: status < 300, status, json: async () => null };
    },
    sleep: async (ms: number) => { clock += ms; },
    now: () => clock,
    log: () => {},
    summary: (t: string) => { summary.push(t); },
    env: { ...ENV } as Record<string, string | undefined>,
  };
  return { deps, calls, summary };
}

const queued = (name: string): Job => ({ name, status: 'queued', created_at: '2026-12-15T10:00:00Z', started_at: '2026-12-15T10:00:00Z', runner_name: null });
const ran = (name: string, conclusion = 'success'): Job => ({ name, status: 'completed', conclusion, created_at: '2026-12-15T10:00:00Z', started_at: '2026-12-15T10:00:04Z', runner_name: 'GitHub Actions 7' });
const skipped = (name: string): Job => ({ name, status: 'completed', conclusion: 'skipped', runner_name: null });

test('the rotation moves to a different pool each time and wraps around; macos-26 counts as macos-latest', () => {
  assert.equal(nextImage('macos-latest'), 'macos-15');
  assert.equal(nextImage('macos-26'), 'macos-15');
  assert.equal(nextImage('macos-15'), 'xcode-27');
  assert.equal(nextImage('xcode-27'), 'macos-latest');
  for (const r of ROTATION) assert.ok(ALLOWED.includes(r));
  assert.throws(() => nextImage('macos-15-intel'));
});

test('settings are checked before anything runs', () => {
  assert.equal(readSettings(ENV).tryNumber, 1);
  assert.equal(readSettings({ ...ENV, TRY: '' }).tryNumber, 1);
  assert.throws(() => readSettings({ ...ENV, RUNNER_IMAGE: 'self-hosted' }), /not an allowed image/);
  assert.throws(() => readSettings({ ...ENV, TRY: '4' }), /TRY/);
  assert.equal(readSettings(ENV).round, 'A');
  assert.equal(readSettings({ ...ENV, ROUND: 'fixed' }).round, 'fixed');
  assert.throws(() => readSettings({ ...ENV, ROUND: 'D' }), /ROUND/);
  assert.throws(() => readSettings({ ...ENV, TRY: '1; echo' }), /TRY/);
  assert.throws(() => readSettings({ ...ENV, GITHUB_REF: 'refs/heads/main' }), /not a v\* tag/);
  assert.equal(readSettings({ ...ENV, GITHUB_REF: 'refs/heads/main', RELEASE: 'false' }).release, false);
  assert.throws(() => readSettings({ ...ENV, GITHUB_TOKEN: '' }), /GITHUB_TOKEN/);
  assert.throws(() => readSettings({ ...ENV, GITHUB_REPOSITORY: 'a/b/../c' }), /GITHUB_REPOSITORY/);
});

test('a job counts as stalled only after STALL_MS in the queue; a job waiting for approval never does', () => {
  const since = new Map<string, number>();
  assert.equal(judge([queued('build')], since, 0).action, 'wait');
  assert.equal(judge([queued('build')], since, STALL_MS - 1).action, 'wait');
  assert.deepEqual(judge([queued('build')], since, STALL_MS), { action: 'restart', job: 'build' });
  const approval = new Map<string, number>();
  assert.equal(judge([ran('build'), { name: 'sign', status: 'waiting' }], approval, 0).action, 'approval');
  assert.equal(judge([ran('build'), { name: 'sign', status: 'waiting' }], approval, STALL_MS * 10).action, 'approval');
});

test('the clock for sign starts when sign is first seen in the queue, not when build started', () => {
  const since = new Map<string, number>();
  assert.equal(judge([{ name: 'build', status: 'in_progress' }], since, 0).action, 'wait');
  // build finished, sign not listed yet: keep waiting, not done
  assert.equal(judge([ran('build')], since, STALL_MS).action, 'wait');
  assert.equal(judge([ran('build'), queued('sign')], since, STALL_MS * 2).action, 'wait');
  assert.deepEqual(judge([ran('build'), queued('sign')], since, STALL_MS * 3), { action: 'restart', job: 'sign' });
});

test('done when build fails, or when build succeeds and sign has finished or was skipped', () => {
  assert.equal(judge([ran('build', 'failure')], new Map(), 0).action, 'done');
  assert.equal(judge([ran('build'), skipped('sign')], new Map(), 0).action, 'done');
  assert.equal(judge([ran('build'), ran('sign')], new Map(), 0).action, 'done');
  assert.equal(judge([ran('test')], new Map(), 0).action, 'wait');
});

test('the summary says how long each Mac job waited', () => {
  assert.deepEqual(waitLines([ran('test'), ran('build'), skipped('sign')]), ['- build: got runner GitHub Actions 7 after 4 s', '- sign: skipped']);
  assert.deepEqual(waitLines([queued('build')]), ['- build: no runner yet (queued)']);
});

test('a stalled build starts the next run on the next image, then cancels this run', async () => {
  const g = fakeGitHub([[ran('test'), queued('build')]]);
  assert.equal(await watch(g.deps), 0);
  const posts = g.calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 2);
  assert.equal(posts[0]!.url, 'https://api.example.test/repos/example/app/actions/workflows/release.yml/dispatches');
  assert.deepEqual(posts[0]!.body, { ref: 'v1.0.0', inputs: { runner: 'macos-15', round: 'A', try: '2', pause: '0', release: 'true' } });
  assert.equal(posts[1]!.url, 'https://api.example.test/repos/example/app/actions/runs/100/cancel');
  // It waited the full stall time first, polling every POLL_MS.
  const gets = g.calls.filter((c) => c.method === 'GET').length;
  assert.equal(gets, STALL_MS / POLL_MS + 1);
  assert.ok(g.calls[0]!.url.endsWith('/actions/runs/100/attempts/1/jobs?per_page=100'));
});

test('a test build restarts as a test build', async () => {
  const g = fakeGitHub([[queued('build')]]);
  g.deps.env = { ...ENV, GITHUB_REF: 'refs/heads/main', RELEASE: 'false', RUNNER_IMAGE: 'xcode-27', TRY: '2' };
  assert.equal(await watch(g.deps), 0);
  assert.deepEqual(g.calls.find((c) => c.url.endsWith('/dispatches'))!.body, { ref: 'main', inputs: { runner: 'macos-latest', round: 'A', try: '3', pause: '0', release: 'false' } });
});

test('the last run of round A starts round B on macos-latest after a 30-minute pause, then cancels itself', async () => {
  const g = fakeGitHub([[queued('build')]]);
  g.deps.env = { ...ENV, TRY: String(ROUND_SIZE), RUNNER_IMAGE: 'xcode-27' };
  assert.equal(await watch(g.deps), 0);
  assert.deepEqual(g.calls.find((c) => c.url.endsWith('/dispatches'))!.body, { ref: 'v1.0.0', inputs: { runner: 'macos-latest', round: 'B', try: '1', pause: '30', release: 'true' } });
  assert.equal(g.calls.filter((c) => c.url.endsWith('/cancel')).length, 1);
  assert.match(g.summary.join('\n'), /Started round B, run 1 on macos-latest, after a 30-minute pause, and cancelled this one/);
});

test('a test build gets one round only: its last run cancels itself and starts nothing', async () => {
  const g = fakeGitHub([[queued('build')]]);
  g.deps.env = { ...ENV, GITHUB_REF: 'refs/heads/main', RELEASE: 'false', TRY: String(ROUND_SIZE) };
  assert.equal(await watch(g.deps), 1);
  assert.equal(g.calls.filter((c) => c.url.endsWith('/dispatches')).length, 0);
  assert.equal(g.calls.filter((c) => c.url.endsWith('/cancel')).length, 1);
  assert.match(g.summary.join('\n'), /one round only/);
});

test('rounds C and fixed end with no new run and name the next scheduled round', async () => {
  for (const round of ['C', 'fixed']) {
    const g = fakeGitHub([[queued('build')]], { start: Date.UTC(2026, 11, 15, 20, 0) });
    g.deps.env = { ...ENV, TRY: String(ROUND_SIZE), ROUND: round };
    assert.equal(await watch(g.deps), 1, round);
    assert.equal(g.calls.filter((c) => c.url.endsWith('/dispatches')).length, 0, round);
    assert.match(g.summary.join('\n'), /next scheduled round is at 03:13 UTC/, round);
  }
});

test('if the tag runs cannot be read, the last run of a round starts no new round', async () => {
  const g = fakeGitHub([[queued('build')]], { runsStatus: 500 });
  g.deps.env = { ...ENV, TRY: String(ROUND_SIZE) };
  assert.equal(await watch(g.deps), 1);
  assert.equal(g.calls.filter((c) => c.url.endsWith('/dispatches')).length, 0);
  assert.match(g.summary.join('\n'), /Could not read this tag's runs/);
});

const at = (h: number, m = 0, day = 15) => Date.UTC(2026, 11, day, h, m);

test('after round B: round C two hours later, unless that lands in the scheduled hours or past 24 hours', () => {
  // Evening: C at 22:00, fine.
  assert.deepEqual(afterRound({ round: 'B', release: true, now: at(20), chainStart: at(19) }), { round: 'C', pause: 120 });
  // C would start at 02:00 exactly: the first quiet minute, skipped.
  const quiet = afterRound({ round: 'B', release: true, now: at(0), chainStart: at(23, 0, 14) });
  assert.ok('stop' in quiet && /02:00 UTC, in the hours of the scheduled rounds/.test(quiet.stop) && /03:13 UTC/.test(quiet.stop));
  // C would start at 01:59: still allowed.
  assert.deepEqual(afterRound({ round: 'B', release: true, now: at(23, 59, 14), chainStart: at(23, 0, 14) }), { round: 'C', pause: 120 });
  // C would start at 11:13, the end of the quiet hours: allowed.
  assert.deepEqual(afterRound({ round: 'B', release: true, now: at(9, 13), chainStart: at(8) }), { round: 'C', pause: 120 });
  // Past 24 hours from the first run: skipped.
  const late = afterRound({ round: 'B', release: true, now: at(18), chainStart: at(19, 0, 14) });
  assert.ok('stop' in late && /after the 24 hours/.test(late.stop));
  assert.equal(QUIET_FROM, 120);
  assert.equal(QUIET_TO, 673);
});

test('after round A: round B in 30 minutes; a test build never gets another round', () => {
  assert.deepEqual(afterRound({ round: 'A', release: true, now: at(16), chainStart: at(16) }), { round: 'B', pause: 30 });
  assert.ok('stop' in afterRound({ round: 'A', release: false, now: at(16), chainStart: at(16) }));
  assert.ok('stop' in afterRound({ round: 'A', release: true, now: at(15, 45), chainStart: at(16, 0, 14) }));
});

test('the next scheduled round is the first of 03:13, 05:13, 07:13, 09:13, 11:13 UTC after now, within 24 hours of the first run', () => {
  assert.deepEqual(FIXED_UTC, ['03:13', '05:13', '07:13', '09:13', '11:13']);
  assert.equal(utcClock(nextFixed(at(20), at(19))!), '03:13 UTC');
  assert.equal(nextFixed(at(20), at(19)), at(3, 13, 16));
  assert.equal(nextFixed(at(5, 13), at(4)), at(7, 13));
  assert.equal(nextFixed(at(11, 13), at(10)), at(3, 13, 16));
  // A tag pushed at 10:00: 09:13 the next day is inside the 24 hours, 11:13 is not.
  assert.equal(nextFixed(at(7, 20, 16), at(10)), at(9, 13, 16));
  assert.equal(nextFixed(at(9, 20, 16), at(10)), null);
  assert.equal(CHAIN_MS, 86_400_000);
});

test('if the new run cannot be started, this run is not cancelled', async () => {
  const g = fakeGitHub([[queued('build')]], { dispatchStatus: 403 });
  assert.equal(await watch(g.deps), 1);
  assert.equal(g.calls.filter((c) => c.url.endsWith('/cancel')).length, 0);
  assert.match(g.summary.join('\n'), /Could not start a new run \(POST .* answered 403\)/);
});

test('a run whose Mac jobs get runners changes nothing and only writes the wait times', async () => {
  const g = fakeGitHub([[queued('build')], [{ ...ran('build'), status: 'in_progress', conclusion: null }], [ran('build')], [ran('build'), ran('sign')]]);
  assert.equal(await watch(g.deps), 0);
  assert.equal(g.calls.filter((c) => c.method === 'POST').length, 0);
  assert.match(g.summary.join('\n'), /- sign: got runner GitHub Actions 7 after 4 s/);
});

test('the watch stops by itself after WATCH_MS without changing anything', async () => {
  const g = fakeGitHub([[{ name: 'build', status: 'in_progress' }]]);
  assert.equal(await watch(g.deps), 0);
  assert.equal(g.calls.filter((c) => c.method === 'POST').length, 0);
  assert.equal(g.calls.length, WATCH_MS / POLL_MS);
});

test('bad settings stop the watch before any request', async () => {
  const g = fakeGitHub([[queued('build')]]);
  g.deps.env = { ...ENV, RUNNER_IMAGE: 'ubuntu-latest' };
  assert.equal(await watch(g.deps), 1);
  assert.equal(g.calls.length, 0);
});

test('a sign job time is marked as possibly including the wait for approval', () => {
  assert.deepEqual(waitLines([ran('sign')]), ['- sign: got runner GitHub Actions 7 after 4 s (includes any wait for approval)']);
  assert.deepEqual(waitLines([ran('build')]), ['- build: got runner GitHub Actions 7 after 4 s']);
});

test('an answer that will not change (4xx except 429) stops the watch at once; 429 and 5xx are retried', async () => {
  assert.ok(permanent(401) && permanent(403) && permanent(404));
  assert.ok(!permanent(429) && !permanent(500) && !permanent(undefined));
  const g = fakeGitHub([[queued('build')]], { getStatus: 403 });
  assert.equal(await watch(g.deps), 1);
  assert.equal(g.calls.length, 1);
  assert.match(g.summary.join('\n'), /answered 403\); the watch stops/);
  const busy = fakeGitHub([[queued('build')]], { getStatus: 503 });
  assert.equal(await watch(busy.deps), 0);
  assert.equal(busy.calls.length, WATCH_MS / POLL_MS);
});

test('if this run cannot be cancelled after the new one started, the watch fails and says two runs are live', async () => {
  const g = fakeGitHub([[queued('build')]], { cancelStatus: 409 });
  assert.equal(await watch(g.deps), 1);
  assert.equal(g.calls.filter((c) => c.url.endsWith('/dispatches')).length, 1);
  assert.match(g.summary.join('\n'), /could not cancel this run \(POST .* answered 409\)\. Two runs are now live/);
  assert.doesNotMatch(g.summary.join('\n'), /and cancelled this one/);
});

test('without fetch (Node older than 18) the watch does not start', async () => {
  const g = fakeGitHub([[queued('build')]]);
  assert.equal(await watch({ ...g.deps, fetch: undefined as never }), 1);
  assert.equal(g.calls.length, 0);
});

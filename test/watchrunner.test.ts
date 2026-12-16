import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { afterRound, ALLOWED, APPROVAL_MS, otherStall, CHAIN_MS, FIXED_UTC, judge, nextFixed, nextImage, permanent, POLL_MS, readSettings, ROTATION, ROUND_SIZE, STALL_MS, utcClock, waitLines, watch, WATCH_MS, type Job } from '../scripts/ci-watch-runner.mjs';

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
function fakeGitHub(lists: Job[][], opts: { dispatchStatus?: number; cancelStatus?: number; getStatus?: number; start?: number; runs?: unknown[]; runsStatus?: number; artifacts?: unknown[]; deleteStatus?: number } = {}) {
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
        if (url.includes('/artifacts')) return { ok: true, status: 200, json: async () => ({ artifacts: opts.artifacts ?? [{ id: 7, name: 'unsigned-app' }] }) };
        if (opts.getStatus) return { ok: false, status: opts.getStatus, json: async () => null };
        const jobs = lists[Math.min(i, lists.length - 1)];
        i += 1;
        return { ok: true, status: 200, json: async () => ({ jobs }) };
      }
      if (init.method === 'DELETE') {
        const status = opts.deleteStatus ?? 204;
        return { ok: status < 300, status, json: async () => null };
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
  assert.equal(judge([ran('build'), queued('sign')], since, 0).action, 'wait');
  assert.equal(judge([ran('build'), queued('sign')], since, STALL_MS - 1).action, 'wait');
  assert.deepEqual(judge([ran('build'), queued('sign')], since, STALL_MS), { action: 'restart', job: 'sign' });
  const adhoc = new Map<string, number>();
  assert.equal(judge([ran('build'), skipped('sign'), queued('sign-adhoc')], adhoc, 0).action, 'wait');
  assert.deepEqual(judge([ran('build'), skipped('sign'), queued('sign-adhoc')], adhoc, STALL_MS), { action: 'restart', job: 'sign-adhoc' });
  const approval = new Map<string, number>();
  assert.equal(judge([ran('build'), { name: 'sign', status: 'waiting' }, skipped('sign-adhoc')], approval, 0).action, 'approval');
  assert.equal(judge([ran('build'), { name: 'sign', status: 'waiting' }, skipped('sign-adhoc')], approval, STALL_MS * 10).action, 'approval');
});

test('build runs on Ubuntu: a build in its queue is never a Mac stall, and the clock starts when the Mac job is first seen', () => {
  const since = new Map<string, number>();
  assert.equal(judge([queued('build')], since, STALL_MS * 5).action, 'wait');
  assert.equal(judge([{ name: 'build', status: 'in_progress' }], since, STALL_MS * 6).action, 'wait');
  // build finished, the Mac job not listed yet: keep waiting, not done
  assert.equal(judge([ran('build')], since, STALL_MS * 7).action, 'wait');
  assert.equal(judge([ran('build'), queued('sign')], since, STALL_MS * 8).action, 'wait');
  assert.deepEqual(judge([ran('build'), queued('sign')], since, STALL_MS * 9), { action: 'restart', job: 'sign' });
});

test('done when build fails, or when build succeeds and every Mac job listed has finished or was skipped', () => {
  assert.equal(judge([ran('build', 'failure')], new Map(), 0).action, 'done');
  assert.equal(judge([ran('build', 'cancelled')], new Map(), 0).action, 'done');
  assert.equal(judge([ran('build'), ran('sign'), skipped('sign-adhoc')], new Map(), 0).action, 'done');
  assert.equal(judge([ran('build'), skipped('sign'), ran('sign-adhoc')], new Map(), 0).action, 'done');
  assert.equal(judge([ran('build'), skipped('sign'), { name: 'sign-adhoc', status: 'in_progress' }], new Map(), 0).action, 'wait');
  // GitHub may list the skipped job a moment before the one that runs: that is not done yet.
  assert.equal(judge([ran('build'), skipped('sign-adhoc')], new Map(), 0).action, 'wait');
  assert.equal(judge([ran('build'), skipped('sign')], new Map(), 0).action, 'wait');
  assert.equal(judge([ran('test')], new Map(), 0).action, 'wait');
});

test('the summary says how long the Mac job waited, and not the Ubuntu build', () => {
  assert.deepEqual(waitLines([ran('test'), ran('build'), skipped('sign'), ran('sign-adhoc')]), ['- sign: skipped', '- sign-adhoc: got runner GitHub Actions 7 after 4 s']);
  assert.deepEqual(waitLines([ran('build'), queued('sign')]), ['- sign: no runner yet (queued)']);
});

test('a stalled Mac job starts the next run on the next image, then cancels this run', async () => {
  const g = fakeGitHub([[ran('test'), ran('build'), queued('sign')]]);
  assert.equal(await watch(g.deps), 0);
  const posts = g.calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 2);
  assert.equal(posts[0]!.url, 'https://api.example.test/repos/example/app/actions/workflows/release.yml/dispatches');
  assert.deepEqual(posts[0]!.body, { ref: 'v1.0.0', inputs: { runner: 'macos-15', round: 'A', try: '2', pause: '0', stall: '5', release: 'true' } });
  assert.equal(posts[1]!.url, 'https://api.example.test/repos/example/app/actions/runs/100/cancel');
  // It waited the full stall time first, polling every POLL_MS.
  const gets = g.calls.filter((c) => c.method === 'GET' && c.url.includes('/jobs')).length;
  assert.equal(gets, STALL_MS / POLL_MS + 1);
  assert.ok(g.calls[0]!.url.endsWith('/actions/runs/100/attempts/1/jobs?per_page=100'));
});

test('a test build restarts as a test build', async () => {
  const g = fakeGitHub([[ran('build'), queued('sign')]]);
  g.deps.env = { ...ENV, GITHUB_REF: 'refs/heads/main', RELEASE: 'false', RUNNER_IMAGE: 'xcode-27', TRY: '2' };
  assert.equal(await watch(g.deps), 0);
  assert.deepEqual(g.calls.find((c) => c.url.endsWith('/dispatches'))!.body, { ref: 'main', inputs: { runner: 'macos-latest', round: 'A', try: '3', pause: '0', stall: '5', release: 'false' } });
});

test('the last run of round A starts round B on macos-latest after a 30-minute pause, then cancels itself', async () => {
  const g = fakeGitHub([[ran('build'), queued('sign')]]);
  g.deps.env = { ...ENV, TRY: String(ROUND_SIZE), RUNNER_IMAGE: 'xcode-27' };
  assert.equal(await watch(g.deps), 0);
  assert.deepEqual(g.calls.find((c) => c.url.endsWith('/dispatches'))!.body, { ref: 'v1.0.0', inputs: { runner: 'macos-latest', round: 'B', try: '1', pause: '30', stall: '5', release: 'true' } });
  assert.equal(g.calls.filter((c) => c.url.endsWith('/cancel')).length, 1);
  assert.match(g.summary.join('\n'), /Started round B, run 1 on macos-latest, after a 30-minute pause, and cancelled this one/);
});

test('a test build gets one round only: its last run cancels itself and starts nothing', async () => {
  const g = fakeGitHub([[ran('build'), queued('sign')]]);
  g.deps.env = { ...ENV, GITHUB_REF: 'refs/heads/main', RELEASE: 'false', TRY: String(ROUND_SIZE) };
  assert.equal(await watch(g.deps), 1);
  assert.equal(g.calls.filter((c) => c.url.endsWith('/dispatches')).length, 0);
  assert.equal(g.calls.filter((c) => c.url.endsWith('/cancel')).length, 1);
  assert.match(g.summary.join('\n'), /one round only/);
});

test('round B and a scheduled round end with no new run and name the next scheduled round', async () => {
  for (const round of ['B', 'fixed']) {
    const g = fakeGitHub([[ran('build'), queued('sign')]], { start: Date.UTC(2026, 11, 15, 20, 0) });
    g.deps.env = { ...ENV, TRY: String(ROUND_SIZE), ROUND: round };
    assert.equal(await watch(g.deps), 1, round);
    assert.equal(g.calls.filter((c) => c.url.endsWith('/dispatches')).length, 0, round);
    assert.match(g.summary.join('\n'), /next scheduled round is at 20:13 UTC/, round);
  }
});

test('if the tag runs cannot be read, the last run of a round starts no new round', async () => {
  const g = fakeGitHub([[ran('build'), queued('sign')]], { runsStatus: 500 });
  g.deps.env = { ...ENV, TRY: String(ROUND_SIZE) };
  assert.equal(await watch(g.deps), 1);
  assert.equal(g.calls.filter((c) => c.url.endsWith('/dispatches')).length, 0);
  assert.match(g.summary.join('\n'), /Could not read this tag's runs/);
});

const at = (h: number, m = 0, day = 15) => Date.UTC(2026, 11, day, h, m);

test('after round B there is no round C: the half-hourly scheduled rounds take over', () => {
  const b = afterRound({ round: 'B', release: true, now: at(20, 50), chainStart: at(19) });
  assert.ok('stop' in b && /21:13 UTC/.test(b.stop));
  assert.equal(readSettingsThrows('C'), true);
});

test('after round A: round B in 30 minutes; a test build never gets another round', () => {
  assert.deepEqual(afterRound({ round: 'A', release: true, now: at(16), chainStart: at(16) }), { round: 'B', pause: 30 });
  assert.ok('stop' in afterRound({ round: 'A', release: false, now: at(16), chainStart: at(16) }));
  assert.ok('stop' in afterRound({ round: 'A', release: true, now: at(15, 45), chainStart: at(16, 0, 14) }));
});

test('the next scheduled round is the next 13 or 43 past, within 24 hours of the first run', () => {
  assert.equal(FIXED_UTC.length, 48);
  assert.deepEqual([FIXED_UTC[0], FIXED_UTC[1], FIXED_UTC[2], FIXED_UTC[47]], ['00:13', '00:43', '01:13', '23:43']);
  assert.equal(utcClock(nextFixed(at(20), at(19))!), '20:13 UTC');
  assert.equal(nextFixed(at(20, 13), at(19)), at(20, 43));
  assert.equal(nextFixed(at(20, 43), at(19)), at(21, 13));
  assert.equal(nextFixed(at(23, 50), at(19)), at(0, 13, 16));
  // A tag pushed at 10:00: 09:43 the next day is inside the 24 hours, 10:13 is not.
  assert.equal(nextFixed(at(8, 50, 16), at(10)), at(9, 13, 16));
  assert.equal(nextFixed(at(9, 20, 16), at(10)), at(9, 43, 16));
  assert.equal(nextFixed(at(9, 50, 16), at(10)), null);
  assert.equal(CHAIN_MS, 86_400_000);
});

test('if the new run cannot be started, this run is not cancelled', async () => {
  const g = fakeGitHub([[ran('build'), queued('sign')]], { dispatchStatus: 403 });
  assert.equal(await watch(g.deps), 1);
  assert.equal(g.calls.filter((c) => c.url.endsWith('/cancel')).length, 0);
  assert.match(g.summary.join('\n'), /Could not start a new run \(POST .* answered 403\)/);
});

test('a run whose Mac jobs get runners changes nothing and only writes the wait times', async () => {
  const g = fakeGitHub([[queued('build')], [{ ...ran('build'), status: 'in_progress', conclusion: null }], [ran('build')], [ran('build'), queued('sign')], [ran('build'), ran('sign'), skipped('sign-adhoc')]]);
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
  const g = fakeGitHub([[ran('build'), queued('sign')]]);
  g.deps.env = { ...ENV, RUNNER_IMAGE: 'ubuntu-latest' };
  assert.equal(await watch(g.deps), 1);
  assert.equal(g.calls.length, 0);
});

test('a sign job time is marked as possibly including the wait for approval', () => {
  assert.deepEqual(waitLines([ran('sign')]), ['- sign: got runner GitHub Actions 7 after 4 s (includes any wait for approval)']);
  assert.deepEqual(waitLines([ran('sign-adhoc')]), ['- sign-adhoc: got runner GitHub Actions 7 after 4 s']);
});

test('an answer that will not change (4xx except 429) stops the watch at once; 429 and 5xx are retried', async () => {
  assert.ok(permanent(401) && permanent(403) && permanent(404));
  assert.ok(!permanent(429) && !permanent(500) && !permanent(undefined));
  const g = fakeGitHub([[ran('build'), queued('sign')]], { getStatus: 403 });
  assert.equal(await watch(g.deps), 1);
  assert.equal(g.calls.length, 1);
  assert.match(g.summary.join('\n'), /answered 403\); the watch stops/);
  const busy = fakeGitHub([[ran('build'), queued('sign')]], { getStatus: 503 });
  assert.equal(await watch(busy.deps), 0);
  assert.equal(busy.calls.length, WATCH_MS / POLL_MS);
});

test('if this run cannot be cancelled after the new one started, the watch fails and says two runs are live', async () => {
  const g = fakeGitHub([[ran('build'), queued('sign')]], { cancelStatus: 409 });
  assert.equal(await watch(g.deps), 1);
  assert.equal(g.calls.filter((c) => c.url.endsWith('/dispatches')).length, 1);
  assert.match(g.summary.join('\n'), /could not cancel this run \(POST .* answered 409\)\. Two runs are now live/);
  assert.doesNotMatch(g.summary.join('\n'), /and cancelled this one/);
});

test('without fetch (Node older than 18) the watch does not start', async () => {
  const g = fakeGitHub([[ran('build'), queued('sign')]]);
  assert.equal(await watch({ ...g.deps, fetch: undefined as never }), 1);
  assert.equal(g.calls.length, 0);
});

test('a cancelled run has its files deleted first, so a chain does not fill the artifact storage; a failed delete changes nothing else', async () => {
  const g = fakeGitHub([[ran('build'), queued('sign')]], { artifacts: [{ id: 7 }, { id: 8 }, { id: 'x' }] });
  assert.equal(await watch(g.deps), 0);
  const order = g.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.url.replace('https://api.example.test/repos/example/app/actions/', '')}`);
  // The cancel is the last request: it also stops this watch.
  assert.deepEqual(order, ['POST workflows/release.yml/dispatches', 'DELETE artifacts/7', 'DELETE artifacts/8', 'POST runs/100/cancel']);
  const failing = fakeGitHub([[ran('build'), queued('sign')]], { deleteStatus: 403 });
  assert.equal(await watch(failing.deps), 0);
  assert.match(failing.summary.join('\n'), /and cancelled this one/);
});

test('files are kept when the next run cannot be started (this run goes on), and deleted before the last round cancels itself', async () => {
  const kept = fakeGitHub([[ran('build'), queued('sign')]], { dispatchStatus: 403 });
  await watch(kept.deps);
  assert.equal(kept.calls.filter((c) => c.method === 'DELETE').length, 0);
  const last = fakeGitHub([[ran('build'), queued('sign-adhoc')]]);
  last.deps.env = { ...ENV, RELEASE: 'false', GITHUB_REF: 'refs/heads/main', TRY: String(ROUND_SIZE) };
  assert.equal(await watch(last.deps), 1);
  assert.deepEqual(last.calls.filter((c) => c.method !== 'GET').map((c) => c.method), ['DELETE', 'POST']);
});

test('the queue cutoff alternates 3 and 5 minutes from run to run, and a 5-minute run waits the full 5 minutes', async () => {
  assert.equal(otherStall('3'), '5');
  assert.equal(otherStall('5'), '3');
  assert.equal(readSettings(ENV).stallMs, STALL_MS);
  assert.equal(readSettings({ ...ENV, STALL: '5' }).stallMs, 5 * 60 * 1000);
  assert.throws(() => readSettings({ ...ENV, STALL: '4' }), /STALL/);
  assert.throws(() => readSettings({ ...ENV, STALL: '5; echo' }), /STALL/);
  const since = new Map<string, number>();
  const five = 5 * 60 * 1000;
  assert.equal(judge([ran('build'), queued('sign')], since, 0, five).action, 'wait');
  assert.equal(judge([ran('build'), queued('sign')], since, STALL_MS, five).action, 'wait');
  assert.deepEqual(judge([ran('build'), queued('sign')], since, five, five), { action: 'restart', job: 'sign' });
  const g = fakeGitHub([[ran('build'), queued('sign')]]);
  g.deps.env = { ...ENV, STALL: '5' };
  assert.equal(await watch(g.deps), 0);
  assert.equal(g.calls.filter((c) => c.method === 'GET' && c.url.includes('/jobs')).length, five / POLL_MS + 1);
  assert.equal(g.calls.find((c) => c.url.endsWith('/dispatches'))!.body.inputs.stall, '3');
  assert.match(g.summary.join('\n'), /queue cutoff 5 min/);
  assert.match(g.summary.join('\n'), /got no runner on macos-latest in 5 min 0 s/);
  // The next round starts with the other cutoff too, so each image gets both over two rounds.
  const last = fakeGitHub([[ran('build'), queued('sign')]], { start: Date.UTC(2026, 11, 15, 16, 0), runs: [{ head_branch: 'v1.0.0', created_at: new Date(Date.UTC(2026, 11, 15, 16, 0)).toISOString() }] });
  last.deps.env = { ...ENV, TRY: '3', STALL: '3' };
  await watch(last.deps);
  assert.deepEqual(last.calls.find((c) => c.url.endsWith('/dispatches'))!.body.inputs, { runner: 'macos-latest', round: 'B', try: '1', pause: '30', stall: '5', release: 'true' });
});

function readSettingsThrows(round: string) {
  try { readSettings({ ...ENV, ROUND: round }); return false; } catch { return true; }
}

const waiting: Job[] = [ran('test'), ran('build'), { name: 'sign', status: 'waiting' } as Job, skipped('sign-adhoc')];

test('a Mac job waiting for approval is watched, and its queue cutoff starts only once it is approved', async () => {
  const hours = 3; // the owner takes three hours to click
  const polls = (hours * 60 * 60 * 1000) / POLL_MS;
  const g = fakeGitHub([...Array.from({ length: polls }, () => waiting), [ran('test'), ran('build'), queued('sign'), skipped('sign-adhoc')]]);
  assert.equal(await watch(g.deps), 0);
  const posts = g.calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 2); // a new run, then cancel this one
  assert.equal(posts[0]!.url, 'https://api.example.test/repos/example/app/actions/workflows/release.yml/dispatches');
  // The cutoff counted from the approval, not from the start: exactly polls waiting looks, then STALL_MS/POLL_MS + 1 queued looks.
  const gets = g.calls.filter((c) => c.method === 'GET' && c.url.includes('/jobs')).length;
  assert.equal(gets, polls + STALL_MS / POLL_MS + 1);
  const text = g.summary.join('\n');
  assert.match(text, /waiting for approval; the watch keeps watching/);
  assert.match(text, /Approved\. Watching the Mac queue\./);
  assert.match(text, /got no runner on macos-latest in 3 min/);
});

test('approval then a runner: nothing is restarted, and the summary says how long the Mac job waited', async () => {
  const g = fakeGitHub([waiting, waiting, [ran('test'), ran('build'), queued('sign'), skipped('sign-adhoc')], [ran('test'), ran('build'), ran('sign'), skipped('sign-adhoc')]]);
  assert.equal(await watch(g.deps), 0);
  assert.equal(g.calls.filter((c) => c.method === 'POST').length, 0);
  assert.match(g.summary.join('\n'), /- sign: got runner GitHub Actions 7 after 4 s/);
});

test('with no approval the watch gives up after APPROVAL_MS, without changing anything', async () => {
  const g = fakeGitHub([waiting]);
  assert.equal(await watch(g.deps), 0);
  assert.equal(g.calls.filter((c) => c.method === 'POST').length, 0);
  assert.equal(g.calls.length, APPROVAL_MS / POLL_MS);
  assert.match(g.summary.join('\n'), /Stopped watching after 300 min 0 s \(still waiting for approval\)/);
});

test('the watch job can run as long as the watch may: APPROVAL_MS + WATCH_MS fits inside its timeout-minutes', () => {
  const yml = readFileSync(existsSync('public/.github/workflows/release.yml') ? 'public/.github/workflows/release.yml' : '.github/workflows/release.yml', 'utf8');
  const job = /\n {2}watch:\n[\s\S]*?\n {2}sign:/.exec(yml)?.[0] ?? '';
  const minutes = Number(/timeout-minutes: (\d+)/.exec(job)?.[1]);
  assert.ok(Number.isInteger(minutes));
  assert.ok(minutes * 60 * 1000 > APPROVAL_MS + WATCH_MS, `${minutes} minutes is not enough`);
  assert.ok(minutes <= 360, 'GitHub-hosted jobs stop at 360 minutes');
});

test('an approval just before the limit still gets the full queue cutoff, and the watch never runs past APPROVAL_MS + WATCH_MS', async () => {
  const polls = APPROVAL_MS / POLL_MS - 1; // approved at the last look before the approval limit
  const g = fakeGitHub([...Array.from({ length: polls }, () => waiting), [ran('test'), ran('build'), queued('sign'), skipped('sign-adhoc')]]);
  assert.equal(await watch(g.deps), 0);
  assert.equal(g.calls.filter((c) => c.method === 'POST').length, 2); // it still restarted after the cutoff
  const slow = fakeGitHub([...Array.from({ length: polls }, () => waiting), [ran('test'), ran('build'), { name: 'sign', status: 'in_progress' } as Job, skipped('sign-adhoc')]]);
  assert.equal(await watch(slow.deps), 0);
  // The watch stops at APPROVAL_MS + WATCH_MS from its start, whatever happens.
  assert.ok(slow.calls.length * POLL_MS <= APPROVAL_MS + WATCH_MS);
  // Its last look falls one poll before the 340 min limit.
  assert.match(slow.summary.join('\n'), /Stopped watching after 339 min 45 s\./);
});

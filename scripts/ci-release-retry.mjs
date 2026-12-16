// Scheduled rounds for a release that got no Mac runner (.github/workflows/release-retry.yml, on Ubuntu, at FIXED_UTC).
//   node scripts/ci-release-retry.mjs
// Starts one new round of Release runs on the current version's tag, but only when all of these hold:
//   - the tag v<package.json version> exists (the checkout is the default branch, so this is the current version);
//   - a pushed tag started the chain (a test build on a tag never turns into a release here);
//   - no Release run for the tag made a draft release (its release job succeeded), and none is still going (a round B or C
//     pause counts as going); a plain test build on the tag that succeeded does not count as released;
//   - the newest run stopped because a Mac job never got a runner, not because a test or a check failed;
//   - the first run for the tag is less than 24 hours old.
// Reads GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL and GITHUB_STEP_SUMMARY from the environment and the version from
// package.json. Node built-ins and our own scripts only: this job holds a token that may start runs.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { checkVersion } from './release-tools.mjs';
import { BUILD_JOB, call, CHAIN_MS, MAC_JOBS, ROTATION } from './ci-watch-runner.mjs';

/**
 * The queue cutoff a scheduled round starts with: 3 minutes for the round at 13 past, 5 for the one at 43 past, so the
 * half-hourly rounds try both in turn (the watch then alternates within the round). By the half of the hour, so a start that
 * GitHub delays a little keeps its slot's value.
 */
export function scheduledStall(now) {
  return new Date(now).getUTCMinutes() >= 30 ? '5' : '3';
}

/** Reads the settings, or throws with a plain message. */
export function readRetrySettings(env, packageJson) {
  const token = env.GITHUB_TOKEN;
  if (typeof token !== 'string' || token === '') throw new Error('GITHUB_TOKEN is not set.');
  const repo = env.GITHUB_REPOSITORY ?? '';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`GITHUB_REPOSITORY looks wrong: ${repo}`);
  const version = JSON.parse(packageJson).version;
  checkVersion(version);
  return { token, repo, api: (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, ''), tag: `v${version}` };
}

/** True when one of these jobs lists is from a run whose release job made the draft. */
export function madeRelease(jobLists) {
  return jobLists.some((jobs) => jobs.some((j) => j.name === 'release' && j.conclusion === 'success'));
}

/**
 * Decides from the tag's Release runs (in any order), the newest run's jobs and whether a run already made the draft release
 * whether to start a round. Returns { start: true } or { start: false, why }.
 */
export function decide(runs, newestJobs, now, released) {
  if (runs.length === 0) return { start: false, why: 'no Release run for this tag yet' };
  if (released) return { start: false, why: 'a run for this tag has already made the draft release' };
  if (runs.some((r) => r.status !== 'completed')) return { start: false, why: 'a run for this tag is still going' };
  if (!runs.some((r) => r.event === 'push')) return { start: false, why: 'no pushed tag started these runs, so they are test builds' };
  const start = Math.min(...runs.map((r) => Date.parse(r.created_at)).filter(Number.isFinite));
  if (!(now < start + CHAIN_MS)) return { start: false, why: 'the 24 hours since the first run are up' };
  const test = newestJobs.find((j) => j.name === 'test');
  if (test?.conclusion !== 'success') return { start: false, why: 'the newest run did not pass its tests, so a new runner will not help' };
  // build counts too: a tag made before the build moved to Ubuntu (2026-12-16; 1.0.0-beta.3 and older) built on a Mac, and a
  // run uses the workflow as of its tag. On Ubuntu, build always gets a runner, so this changes nothing for newer tags.
  const stuck = newestJobs.some((j) => [...MAC_JOBS, BUILD_JOB].includes(j.name) && j.status === 'completed' && j.conclusion !== 'success' && j.conclusion !== 'skipped' && !j.runner_name);
  if (!stuck) return { start: false, why: 'the newest run did not stop for lack of a Mac' };
  return { start: true };
}

/** Runs the check. Returns the exit code. `deps` = { fetch, now, log, summary, env, packageJson }. */
export async function retry(deps) {
  let s;
  try {
    s = readRetrySettings(deps.env, deps.packageJson);
  } catch (e) {
    deps.log(`Not started: ${e.message}`);
    return 1;
  }
  try {
    const refs = await call(deps, s, 'GET', `/repos/${s.repo}/git/matching-refs/tags/${encodeURIComponent(s.tag)}`);
    if (!Array.isArray(refs) || !refs.some((r) => r.ref === `refs/tags/${s.tag}`)) {
      deps.summary(`Scheduled round: the tag ${s.tag} does not exist yet; nothing to do.`);
      return 0;
    }
    // One page of 100 runs is enough: a chain is at most 8 rounds x 3 runs, plus any runs started by hand.
    const runs = ((await call(deps, s, 'GET', `/repos/${s.repo}/actions/workflows/release.yml/runs?branch=${encodeURIComponent(s.tag)}&per_page=100`)).workflow_runs ?? [])
      .filter((r) => r.head_branch === s.tag);
    const jobsOf = async (r) => (await call(deps, s, 'GET', `/repos/${s.repo}/actions/runs/${r.id}/attempts/${r.run_attempt ?? 1}/jobs?per_page=100`)).jobs ?? [];
    // A successful run is a release only if its release job made the draft (a plain test build on the tag also succeeds).
    const released = madeRelease(await Promise.all(runs.filter((r) => r.conclusion === 'success').map(jobsOf)));
    const newest = [...runs].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    const jobs = newest ? await jobsOf(newest) : [];
    const verdict = decide(runs, jobs, deps.now(), released);
    if (!verdict.start) {
      deps.summary(`Scheduled round for ${s.tag}: nothing started (${verdict.why}).`);
      return 0;
    }
    const stall = scheduledStall(deps.now());
    await call(deps, s, 'POST', `/repos/${s.repo}/actions/workflows/release.yml/dispatches`, {
      ref: s.tag,
      inputs: { runner: ROTATION[0], release: 'true', round: 'fixed', try: '1', pause: '0', stall },
    });
    deps.summary(`Scheduled round for ${s.tag}: started a release run on ${ROTATION[0]} (round "fixed", run 1, queue cutoff ${stall} min).`);
    return 0;
  } catch (e) {
    deps.summary(`Scheduled round for ${s.tag}: stopped, because a request to GitHub failed (${e.message}). Nothing was started.`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  const log = (t) => console.log(t);
  if (typeof globalThis.fetch !== 'function') {
    log('Not started: this Node has no fetch (needs Node 18 or later).');
    process.exitCode = 1;
  } else {
    process.exitCode = await retry({
      fetch: globalThis.fetch,
      now: () => Date.now(),
      log,
      summary: (t) => {
        log(t);
        if (file) appendFileSync(file, `${t}\n`);
      },
      env: process.env,
      packageJson: readFileSync('package.json', 'utf8'),
    });
  }
}

// Watches the Mac job of a Release run, sign or sign-adhoc (the watch job in .github/workflows/release.yml, on Ubuntu).
//   node scripts/ci-watch-runner.mjs
// Writes how long the Mac job waited for a runner into the run summary. A job waiting for the owner's approval is not counted: the watch
// keeps watching (up to APPROVAL_MS) and starts counting when the job is released to the Mac queue. If it is still waiting for a runner after
// its queue cutoff (3 or 5 minutes, alternating from run to run), it starts a new run of the same workflow on the same ref with the next Mac image, then cancels this run.
// Runs come in rounds of ROUND_SIZE (one per image). For a release run, a round that gets no Mac is followed by round B
// 30 minutes later, then by the half-hourly scheduled rounds (scripts/ci-release-retry.mjs, owner 2026-12-16). Nothing starts more than 24 hours after the first run for the tag.
// GitHub cancels a Mac job that gets no runner after about 15 minutes; in our runs every job that got one got it within 5 seconds
// (docs/SPEC.md, 2026-12-15), so waiting longer than a few minutes only loses time.
// Reads only from the environment: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GITHUB_REF, GITHUB_API_URL,
// GITHUB_STEP_SUMMARY, RUNNER_IMAGE, TRY (run 1 to 3 in this round), ROUND (A, B, C or fixed), RELEASE ("true" for a tag run).
// Node built-ins only: this job holds a token that may cancel and start runs, so nothing from npm runs here.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Mac images in the order a stalled run moves through them. macos-26 is the same pool as macos-latest, so it is not a step. */
export const ROTATION = ['macos-latest', 'macos-15', 'xcode-27'];
/** Every image the workflow allows (scripts/ci-check-runner.sh has the same list). */
export const ALLOWED = ['macos-latest', 'macos-26', 'xcode-27', 'macos-15'];
/** Runs in one round: one per image. */
export const ROUND_SIZE = ROTATION.length;
export const ROUNDS = ['A', 'B', 'fixed'];
/** Minutes to wait before round B (owner, 2026-12-15). */
export const PAUSE_B = 30;
/**
 * Scheduled rounds, UTC: every half hour, at 13 and 43 past (release-retry.yml; not on the hour or half hour, because GitHub delays scheduled runs then).
 * Every half hour since 2026-12-16 (owner; hourly earlier that day, and the repo is public, so the Actions minutes are free); before, 03:13 to 11:13 every two hours, with a round C two hours after B.
 */
export const FIXED_UTC = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 === 0 ? '13' : '43'}`);
/** Nothing starts later than this after the first run for the tag. */
export const CHAIN_MS = 24 * 60 * 60 * 1000;
export const STALL_MS = 3 * 60 * 1000;
/**
 * The queue cutoff alternates between 3 and 5 minutes from one run to the next (owner, 2026-12-16), to learn whether a
 * runner ever turns up between 3 and 5 minutes. A run's cutoff is its STALL input; the next run it starts gets the other one.
 * With 3 images per round, the alternation runs on across rounds, so each image is tried with both.
 */
export const STALL_CHOICES = ['3', '5'];
/** The other cutoff, for the next run. */
export function otherStall(stall) {
  return stall === '3' ? '5' : '3';
}
export const POLL_MS = 15 * 1000;
/** The watch gives up watching (and changes nothing) after this long; the job's own timeout is a little longer. */
export const WATCH_MS = 40 * 60 * 1000;
/**
 * How long, from the watch's start, the watch waits for the owner's approval of the sign job (Required reviewers on the release
 * environment) before it gives up (and changes nothing). The queue cutoff only starts counting once the job is released to the Mac queue; before
 * 2026-12-16 the watch stopped at the approval, so a Mac job queued after the click was never watched. APPROVAL_MS + WATCH_MS must
 * stay under the watch job's timeout-minutes in release.yml (350): 300 + 40 = 340 minutes.
 */
export const APPROVAL_MS = 5 * 60 * 60 * 1000;
/** The Mac jobs: sign for a tag run, sign-adhoc for a plain hand run. A run has only one of them; the other is skipped. */
export const MAC_JOBS = ['sign', 'sign-adhoc'];
/** The job before them, on Ubuntu, that packages the app (release.yml). */
export const BUILD_JOB = 'build';

/** The image after `image` in ROTATION. */
export function nextImage(image) {
  const i = image === 'macos-26' ? 0 : ROTATION.indexOf(image);
  if (i < 0) throw new Error(`Unknown runner image: ${image}`);
  return ROTATION[(i + 1) % ROTATION.length];
}

/** Checks the environment and returns the settings, or throws with a plain message. */
export function readSettings(env) {
  const need = (k) => {
    const v = env[k];
    if (typeof v !== 'string' || v === '') throw new Error(`${k} is not set.`);
    return v;
  };
  const repo = need('GITHUB_REPOSITORY');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`GITHUB_REPOSITORY looks wrong: ${repo}`);
  const runId = need('GITHUB_RUN_ID');
  const attempt = need('GITHUB_RUN_ATTEMPT');
  if (!/^\d+$/.test(runId) || !/^\d+$/.test(attempt)) throw new Error('GITHUB_RUN_ID and GITHUB_RUN_ATTEMPT must be numbers.');
  const ref = need('GITHUB_REF');
  if (!/^refs\/(heads|tags)\/[\w./-]+$/.test(ref)) throw new Error(`GITHUB_REF looks wrong: ${ref}`);
  const image = need('RUNNER_IMAGE');
  if (!ALLOWED.includes(image)) throw new Error(`RUNNER_IMAGE is not an allowed image: ${image}`);
  const tryText = env.TRY || '1';
  if (!/^[1-3]$/.test(tryText)) throw new Error(`TRY must be 1, 2 or 3, not: ${tryText}`);
  const round = env.ROUND || 'A';
  if (!ROUNDS.includes(round)) throw new Error(`ROUND must be one of ${ROUNDS.join(', ')}, not: ${round}`);
  const stall = env.STALL || '3';
  if (!STALL_CHOICES.includes(stall)) throw new Error(`STALL must be 3 or 5 (minutes), not: ${stall}`);
  const release = env.RELEASE === 'true';
  if (release && !ref.startsWith('refs/tags/v')) throw new Error('RELEASE is true but the ref is not a v* tag.');
  return {
    token: need('GITHUB_TOKEN'),
    api: (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, ''),
    repo, runId, attempt, ref, image, release, round,
    tryNumber: Number(tryText),
    stall, stallMs: Number(stall) * 60 * 1000,
  };
}

/** "HH:MM UTC". */
export function utcClock(ms) {
  return `${new Date(ms).toISOString().slice(11, 16)} UTC`;
}

/** The first scheduled round after `now` that is still within 24 hours of `chainStart`, or null. */
export function nextFixed(now, chainStart) {
  for (let day = 0; day < 2; day += 1) {
    for (const hm of FIXED_UTC) {
      const [h, m] = hm.split(':').map(Number);
      const d = new Date(now);
      const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + day, h, m);
      if (t > now) return t < chainStart + CHAIN_MS ? t : null;
    }
  }
  return null;
}

/**
 * What follows a round that got no Mac. Only a release run gets more rounds; a test build stops after one.
 * Returns { round, pause } for the next round started by the watch, or { stop } with a sentence for the summary.
 */
export function afterRound({ round, release, now, chainStart }) {
  const fixed = nextFixed(now, chainStart);
  const later = fixed ? `The next scheduled round is at ${utcClock(fixed)}.` : 'No more rounds: the 24 hours since the first run are up.';
  if (!release) return { stop: 'A test build gets one round only.' };
  if (round === 'A') {
    const t = now + PAUSE_B * 60_000;
    if (t < chainStart + CHAIN_MS) return { round: 'B', pause: PAUSE_B };
    return { stop: later };
  }
  return { stop: later };
}

/** Seconds as "4 s" or "3 min 10 s". */
export function duration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/**
 * One look at the jobs. `queuedSince` remembers when each Mac job was first seen waiting for a runner (a job waiting for an
 * approval has status "waiting" and is not counted). Returns what to do next.
 */
export function judge(jobs, queuedSince, now, stallMs = STALL_MS) {
  const mac = jobs.filter((j) => MAC_JOBS.includes(j.name));
  for (const j of mac) {
    if (j.status === 'queued') {
      if (!queuedSince.has(j.name)) queuedSince.set(j.name, now);
      if (now - queuedSince.get(j.name) >= stallMs) return { action: 'restart', job: j.name };
    } else {
      queuedSince.delete(j.name);
    }
  }
  // GitHub lists the Mac jobs only once build (on Ubuntu) has finished. Done when build failed or was cancelled, or when build
  // succeeded and every Mac job listed has finished (the one that does not apply to this run is listed as skipped).
  const build = jobs.find((j) => j.name === BUILD_JOB);
  if (build?.status === 'completed') {
    if (build.conclusion !== 'success') return { action: 'done' };
    // The real Mac job must be among them: GitHub may list the skipped one a moment before the one that runs.
    if (mac.some((j) => j.conclusion !== 'skipped') && mac.every((j) => j.status === 'completed')) return { action: 'done' };
  }
  const open = mac.filter((j) => j.status !== 'completed');
  if (open.length > 0 && open.every((j) => j.status === 'waiting')) return { action: 'approval' };
  return { action: 'wait' };
}

/**
 * Deletes this run's artifacts (the unsigned app from the build job) just before the watch cancels the run, so the runs a chain leaves
 * behind do not fill the repository's artifact storage (500 MB on GitHub's free plan for a private repo). Never fails the
 * watch: what it cannot delete expires after a day (retention-days in release.yml). Returns how many it deleted.
 */
export async function dropArtifacts(deps, s) {
  let n = 0;
  try {
    const list = (await call(deps, s, 'GET', `/repos/${s.repo}/actions/runs/${s.runId}/artifacts?per_page=100`))?.artifacts ?? [];
    for (const a of list) {
      if (!Number.isSafeInteger(a?.id)) continue;
      await call(deps, s, 'DELETE', `/repos/${s.repo}/actions/artifacts/${a.id}`);
      n++;
    }
  } catch (e) {
    deps.log(`Could not delete this run's files (${e.message}); they expire after a day.`);
  }
  return n;
}

/** One line per Mac job for the summary: how long it waited for a runner. */
export function waitLines(jobs) {
  return jobs.filter((j) => MAC_JOBS.includes(j.name)).map((j) => {
    if (j.conclusion === 'skipped') return `- ${j.name}: skipped`;
    if (!j.runner_name) return `- ${j.name}: no runner yet (${j.status})`;
    const waited = Date.parse(j.started_at) - Date.parse(j.created_at);
    // The sign job is created before it waits for an approval (Required reviewers), so its time can include that wait.
    const note = j.name === 'sign' ? ' (includes any wait for approval)' : '';
    return `- ${j.name}: got runner ${j.runner_name} after ${Number.isFinite(waited) ? duration(waited) : 'an unknown time'}${note}`;
  });
}

/** An answer that will not get better by asking again (anything 4xx except 429 Too Many Requests). */
export function permanent(status) {
  return status >= 400 && status < 500 && status !== 429;
}

export async function call(deps, s, method, path, body) {
  const res = await deps.fetch(`${s.api}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${s.token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw Object.assign(new Error(`${method} ${path} answered ${res.status}`), { status: res.status });
  return res.status === 204 || res.status === 202 ? null : res.json();
}

/**
 * When the first Release run for this tag (or branch) was created: the start of the 24 hours. One page of 100 runs is enough:
 * a chain is at most 8 rounds x 3 runs, plus any runs started by hand.
 */
export async function chainStartOf(deps, s) {
  const name = s.ref.replace(/^refs\/(heads|tags)\//, '');
  const runs = (await call(deps, s, 'GET', `/repos/${s.repo}/actions/workflows/release.yml/runs?branch=${encodeURIComponent(name)}&per_page=100`)).workflow_runs ?? [];
  const times = runs.filter((r) => r.head_branch === name).map((r) => Date.parse(r.created_at)).filter(Number.isFinite);
  if (times.length === 0) throw new Error('no Release runs found for this ref');
  return Math.min(...times);
}

/** Runs the watch. Returns the exit code. `deps` = { fetch, sleep, now, log, summary, env }. */
export async function watch(deps) {
  let s;
  if (typeof deps.fetch !== 'function') {
    deps.log('Watch not started: this Node has no fetch (needs Node 18 or later).');
    return 1;
  }
  try {
    s = readSettings(deps.env);
  } catch (e) {
    deps.log(`Watch not started: ${e.message}`);
    return 1;
  }
  const jobsPath = `/repos/${s.repo}/actions/runs/${s.runId}/attempts/${s.attempt}/jobs?per_page=100`;
  const kind = s.release ? 'release run' : 'test build';
  deps.summary(`### Mac runner watch\nRound ${s.round}, run ${s.tryNumber} of ${ROUND_SIZE} (${kind}), image ${s.image}, queue cutoff ${s.stall} min.`);
  const queuedSince = new Map();
  const start = deps.now();
  let deadline = start + WATCH_MS;
  let approvalSince = null;
  let last = [];
  while (deps.now() < deadline) {
    let jobs;
    try {
      jobs = (await call(deps, s, 'GET', jobsPath)).jobs ?? [];
    } catch (e) {
      if (permanent(e.status)) {
        deps.summary(`Could not read this run's jobs (${e.message}); the watch stops and changes nothing.`);
        return 1;
      }
      deps.log(`Could not read the jobs (${e.message}); trying again.`);
      await deps.sleep(POLL_MS);
      continue;
    }
    last = jobs;
    const verdict = judge(jobs, queuedSince, deps.now(), s.stallMs);
    if (verdict.action === 'done') {
      deps.summary(waitLines(jobs).join('\n'));
      return 0;
    }
    if (verdict.action === 'approval') {
      // Waiting for the owner: keep watching, with a longer limit, so the queue cutoff can start the moment the job is released.
      if (approvalSince === null) {
        approvalSince = deps.now();
        deps.summary(`The sign job is waiting for approval; the watch keeps watching and starts its ${duration(s.stallMs)} queue cutoff once the job is approved.`);
      }
      // Counted from the watch's start, so the whole watch never runs past APPROVAL_MS + WATCH_MS (the job's timeout is above that).
      deadline = start + APPROVAL_MS;
      await deps.sleep(POLL_MS);
      continue;
    }
    if (approvalSince !== null) {
      // The approval came: the usual limit starts again from here.
      approvalSince = null;
      deadline = Math.min(deps.now() + WATCH_MS, start + APPROVAL_MS + WATCH_MS);
      deps.summary('Approved. Watching the Mac queue.');
    }
    if (verdict.action === 'restart') {
      const stalled = `${verdict.job} got no runner on ${s.image} in ${duration(s.stallMs)}.`;
      let inputs;
      if (s.tryNumber < ROUND_SIZE) {
        inputs = { runner: nextImage(s.image), round: s.round, try: String(s.tryNumber + 1), pause: '0', stall: otherStall(s.stall) };
      } else {
        let plan;
        try {
          plan = afterRound({ round: s.round, release: s.release, now: deps.now(), chainStart: s.release ? await chainStartOf(deps, s) : deps.now() });
        } catch (e) {
          plan = { stop: `Could not read this tag's runs (${e.message}), so no new round is started.` };
        }
        if ('stop' in plan) {
          deps.summary(`${stalled}\nRound ${s.round} got no Mac. ${plan.stop}`);
          // Files first: cancelling this run also stops this watch, so the cancel must be its last request.
          await dropArtifacts(deps, s);
          await call(deps, s, 'POST', `/repos/${s.repo}/actions/runs/${s.runId}/cancel`).catch((e) => deps.log(`Cancel failed: ${e.message}`));
          return 1;
        }
        inputs = { runner: ROTATION[0], round: plan.round, try: '1', pause: String(plan.pause), stall: otherStall(s.stall) };
      }
      const next = `round ${inputs.round}, run ${inputs.try} on ${inputs.runner}${inputs.pause !== '0' ? `, after a ${inputs.pause}-minute pause` : ''}`;
      try {
        // Start the new run first: if that fails, this run is left alone and GitHub's own 15-minute limit still applies.
        await call(deps, s, 'POST', `/repos/${s.repo}/actions/workflows/release.yml/dispatches`, {
          // The API takes a branch or tag name, not the full ref.
          ref: s.ref.replace(/^refs\/(heads|tags)\//, ''),
          inputs: { ...inputs, release: s.release ? 'true' : 'false' },
        });
      } catch (e) {
        deps.summary(`${stalled}\nCould not start a new run (${e.message}). Start one by hand from the Actions tab.`);
        return 1;
      }
      // This run is given up once the next one has started, so its files go first: cancelling this run also stops this watch
      // within seconds, so the cancel must be its last request. If the cancel then fails, the summary says to cancel by hand.
      await dropArtifacts(deps, s);
      try {
        await call(deps, s, 'POST', `/repos/${s.repo}/actions/runs/${s.runId}/cancel`);
      } catch (e) {
        deps.summary(`${stalled}\nStarted ${next}, but could not cancel this run (${e.message}). Two runs are now live: cancel this one by hand.`);
        return 1;
      }
      deps.summary(`${stalled}\nStarted ${next}, and cancelled this one.`);
      return 0;
    }
    await deps.sleep(POLL_MS);
  }
  deps.summary(`${waitLines(last).join('\n')}\nStopped watching after ${duration(deps.now() - start)}${approvalSince !== null ? ' (still waiting for approval)' : ''}.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  const code = await watch({
    fetch: globalThis.fetch,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
    log: (t) => console.log(t),
    summary: (t) => {
      console.log(t);
      if (file) appendFileSync(file, `${t}\n`);
    },
    env: process.env,
  });
  process.exitCode = code;
}

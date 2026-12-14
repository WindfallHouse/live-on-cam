import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RoomStore } from '../src/main/db.ts';
import { buildDiagnostics, fmtMs } from '../src/main/diagnostics.ts';
import { Http, diffStats } from '../src/main/providers/http.ts';
import type { Provider } from '../src/main/providers/types.ts';
import { runRefresh } from '../src/main/refresh.ts';
import { MAX_RUNS, RunLog, type RunRecord } from '../src/main/runlog.ts';

const SETTINGS = { refreshMinutes: 15, quietAfterDays: 21, liveRecheckMinutes: 3, alertRepeatMinutes: 30, groupAlerts: 1, alertSound: 1, blurThumbs: 0, blurWhenAway: 0, hideFromCapture: 0, genericAlerts: 0, incognito: 1, showThumbs: 1, checkUpdates: 1, quietEveryMinutes: 60, archiveDays: 7, lockIdleMinutes: 5 };

test('http counts requests, waits, answer times, 429s and skipped requests per host', async () => {
  let t = 0;
  let n = 0;
  const http = new Http({
    // 1st and 2nd answer after 300 ms and 900 ms; the 3rd is a 429.
    fetch: async () => { n++; t += n === 1 ? 300 : n === 2 ? 900 : 100; return n === 3 ? new Response('', { status: 429, headers: { 'retry-after': '30' } }) : new Response('{}'); },
    minGapMs: 1000, jitterMs: 0, now: () => t, sleep: async (ms) => { t += ms; },
  });
  await http.get('https://a.example/1');
  await http.get('https://a.example/2');
  await assert.rejects(http.get('https://a.example/3'));
  await assert.rejects(http.get('https://a.example/4')); // host paused: never sent
  const s = http.stats()['a.example']!;
  assert.equal(s.requests, 3);
  assert.equal(s.rateLimited, 1);
  assert.equal(s.skipped, 1);
  assert.equal(s.answerMs, 300 + 900 + 100);
  assert.equal(s.slowestMs, 900);
  // Gap after request 1: 1000 from its end, which is when the next one starts (t=300): waits 1000. After request 2 (ends 2200): waits 1000.
  assert.equal(s.waitMs, 2000);
});

test('diffStats keeps only what happened in between', () => {
  const base = { requests: 0, failures: 0, rateLimited: 0, challenges: 0, skipped: 0, waitMs: 0, answerMs: 0, slowestMs: 0, pageReads: 0, pageMs: 0 };
  const before = { 'a.example': { ...base, requests: 5, waitMs: 5000, answerMs: 1000, slowestMs: 400 }, 'idle.example': { ...base, requests: 2 } };
  const after = { 'a.example': { ...base, requests: 9, waitMs: 9000, answerMs: 2200, slowestMs: 700, rateLimited: 1 }, 'idle.example': { ...base, requests: 2 }, 'new.example': { ...base, requests: 1, waitMs: 0 } };
  assert.deepEqual(diffStats(before, after), {
    'a.example': { ...base, requests: 4, waitMs: 4000, answerMs: 1200, slowestMs: 700, rateLimited: 1 },
    'new.example': { ...base, requests: 1 },
  });
});

test('a run reports time per batch and per site', async () => {
  const store = new RoomStore(':memory:');
  store.add([{ provider: 'chaturbate', username: 'live_1' }, { provider: 'chaturbate', username: 'off_1' }], 0);
  const [live, off] = store.list();
  store.applyResult(live!.id, { status: 'live', liveSince: 1, liveSinceExact: true }, 1);
  store.applyResult(off!.id, { status: 'offline', lastOnline: 1 }, 1);
  let t = 1000;
  const fake: Provider = { id: 'chaturbate', host: 'chaturbate.com', async check(name) { t += name === 'live_1' ? 2000 : 3000; return { status: 'offline', lastOnline: null }; } };
  const res = await runRefresh({ store, http: new Http({ fetch: async () => new Response('{}') }), providers: { chaturbate: fake }, now: () => t });
  assert.deepEqual(res.timing.phases, [{ phase: 'live', rooms: 1, ms: 2000 }, { phase: 'offline', rooms: 1, ms: 3000 }]);
  assert.deepEqual(res.timing.sites, { chaturbate: { rooms: 2, failed: 0, ms: 5000 } });
});

test('the run log keeps the newest runs only', () => {
  const log = new RunLog();
  for (let i = 0; i < MAX_RUNS + 3; i++) log.add({ startedAt: i, kind: 'scheduled', durationMs: 1, stopped: false, checked: 0, failed: 0, includes: [], timing: { phases: [], sites: {} }, hosts: {} });
  assert.equal(log.list().length, MAX_RUNS);
  assert.equal(log.list()[0]?.startedAt, 3);
});

test('durations read plainly', () => {
  assert.equal(fmtMs(850), '850 ms');
  assert.equal(fmtMs(4200), '4.2 s');
  assert.equal(fmtMs(125_000), '2 m 5 s');
  assert.equal(fmtMs(-5), '0 ms');
});

test('diagnostics show the refresh timing with the right averages and no cam names', () => {
  const run: RunRecord = {
    startedAt: Date.UTC(2026, 11, 7, 14, 3, 11), kind: 'app start, wake or ⌘R', durationMs: 120_000, stopped: false, checked: 38, failed: 2,
    includes: ['quiet cams'],
    timing: { phases: [{ phase: 'live', rooms: 4, ms: 10_000 }, { phase: 'offline', rooms: 36, ms: 110_000 }], sites: { chaturbate: { rooms: 30, failed: 1, ms: 90_000 }, cam4: { rooms: 10, failed: 1, ms: 20_000 } } },
    hosts: { 'chaturbate.com': { requests: 50, failures: 0, rateLimited: 2, challenges: 0, skipped: 1, waitMs: 60_000, answerMs: 20_000, slowestMs: 1800, pageReads: 4, pageMs: 40_000 } },
  };
  const text = buildDiagnostics({
    generatedAt: 0, app: { version: '0.29.0', electron: '45', node: '24', os: 'macOS 15', arch: 'arm64', installed: true }, settings: SETTINGS,
    alerts: { muted: false, bellsOn: 0 }, rooms: [{ id: 1, username: 'secret_name', provider: 'chaturbate', status: 'offline', checkFailed: false, lastError: null }],
    health: [], checks: {}, gaps: {}, log: [], runs: [run],
  });
  assert.match(text, /== Refresh timing \(1 recent runs, newest first\)/);
  // 120 s over 40 cams = 3.0 s per cam; 90 s over 30 = 3.0 s; 20 s over 10 = 2.0 s; 20000 ms over 50 requests = 400 ms.
  assert.match(text, /2026-12-07 14:03:11Z app start, wake or ⌘R: 2 m 0 s, 40 cams \(2 failed\), 3\.0 s per cam, includes quiet cams/);
  assert.match(text, /live 4 in 10\.0 s; offline 36 in 1 m 50 s/);
  assert.match(text, /chaturbate: 30 cams \(1 failed\) in 1 m 30 s, 3\.0 s per cam/);
  assert.match(text, /cam4: 10 cams \(1 failed\) in 20\.0 s, 2\.0 s per cam/);
  assert.match(text, /chaturbate\.com: 50 requests, waited 1 m 0 s for the gap, 20\.0 s for answers, answer avg 400 ms, slowest 1\.8 s; 429: 2, web pages instead of data: 0, failed: 0, not sent \(paused\): 1; 4 pages downloaded in 40\.0 s \(average 10\.0 s\)/);
  assert.ok(!/secret_name/i.test(text));
});

test('diagnostics say so when no refresh has finished yet', () => {
  const text = buildDiagnostics({
    generatedAt: 0, app: { version: '0.29.0', electron: '45', node: '24', os: 'macOS 15', arch: 'arm64', installed: true }, settings: SETTINGS,
    alerts: { muted: false, bellsOn: 0 }, rooms: [], health: [], checks: {}, gaps: {}, log: [],
  });
  assert.match(text, /No refresh has finished yet in this session/);
});

test('diagnostics show the MyFreeCams connection line', () => {
  const run: RunRecord = {
    startedAt: 0, kind: 'scheduled', durationMs: 1000, stopped: false, checked: 1, failed: 0, includes: [], timing: { phases: [], sites: {} }, hosts: {},
    mfc: { connects: 1, connectFailures: 0, connectMs: 4000, listMs: 800, lookups: 10, lookupMs: 50_000, slowestLookupMs: 10_000, timeouts: 3 },
  };
  const text = buildDiagnostics({
    generatedAt: 0, app: { version: '0.31.0', electron: '45', node: '24', os: 'macOS 15', arch: 'arm64', installed: true }, settings: SETTINGS,
    alerts: { muted: false, bellsOn: 0 }, rooms: [], health: [], checks: {}, gaps: {}, log: [], runs: [run],
  });
  // 50 s over 10 lookups = 5.0 s average.
  assert.match(text, /myfreecams connection: 1 connects \(4\.0 s, server list 800 ms\), 0 failed; 10 lookups, 50\.0 s waiting for answers \(average 5\.0 s, slowest 10\.0 s\), 3 timed out/);
});

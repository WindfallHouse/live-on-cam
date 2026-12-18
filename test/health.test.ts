import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDiagnostics } from '../src/main/diagnostics.ts';
import { FAILING_AFTER, Health, SLOWED_FOR_MS, hasProblem, redact } from '../src/main/health.ts';
import { TRAY_ROWS, onlineFor, trayView } from '../src/main/traymenu.ts';
import { HEALTH_LABEL, noneLiveTitle, statusChecksRunning } from '../src/shared/messages.ts';

const ready = { chaturbate: {}, cam4: {} };

test('site health: waiting, working, failing, slowed, unsupported', () => {
  let now = 1_000_000;
  const h = new Health(() => now);
  let r = h.report({ chaturbate: 2, cam4: 1, stripchat: 1 }, ready, { stripchat: 'Needs a Stripchat key' });
  assert.deepEqual(r.map((x) => [x.provider, x.state]), [['chaturbate', 'waiting'], ['cam4', 'waiting'], ['stripchat', 'unsupported']]);
  // Every site the app can check is listed, even with no rooms; a site it cannot check is listed only when you have rooms there.
  const none = h.report({ chaturbate: 2 }, ready, {});
  assert.deepEqual(none.map((x) => [x.provider, x.state, x.rooms]), [['chaturbate', 'waiting', 2], ['cam4', 'waiting', 0]]);
  assert.equal(hasProblem(r), false);

  h.record('chaturbate', { ok: true });
  assert.equal(h.report({ chaturbate: 2 }, ready, {})[0]?.state, 'ok');
  for (let i = 0; i < FAILING_AFTER; i++) h.record('chaturbate', { ok: false, rateLimited: false, message: 'Chaturbate is not answering' });
  r = h.report({ chaturbate: 2 }, ready, {});
  assert.equal(r[0]?.state, 'failing');
  assert.equal(hasProblem(r), true);
  h.record('chaturbate', { ok: true });
  assert.equal(h.report({ chaturbate: 2 }, ready, {})[0]?.state, 'ok');

  h.record('cam4', { ok: false, rateLimited: true, message: 'CAM4 asked us to slow down' });
  assert.equal(h.report({ cam4: 1 }, ready, {}).find((x) => x.provider === 'cam4')?.state, 'slowed');
  now += SLOWED_FOR_MS + 1;
  assert.equal(h.report({ cam4: 1 }, ready, {}).find((x) => x.provider === 'cam4')?.state, 'waiting'); // one failure, never answered
  // A site without rooms never counts as a problem.
  h.record('cam4', { ok: false, rateLimited: true, message: 'x' });
  assert.equal(hasProblem(h.report({ cam4: 0 }, ready, {})), false);
});

test('redaction removes cam names, links and home folder paths', () => {
  const rooms = [{ id: 7, username: 'Anna' }, { id: 8, username: 'anna_b' }];
  const text = redact('anna_b and ANNA failed at https://chaturbate.com/anna/ in /Users/someone/Library/x. Annabel stays.', rooms);
  assert.equal(text, 'cam-8 and cam-7 failed at <link to chaturbate.com> in ~/Library/x. Annabel stays.');
});

test('diagnostics hold no cam names', () => {
  const rooms = [{ id: 1, username: 'secret_name', provider: 'chaturbate' as const, status: 'offline' as const, checkFailed: true, lastError: 'secret_name not found' }];
  const text = buildDiagnostics({
    generatedAt: 0,
    app: { version: '0.19.0', electron: '45', node: '24', os: 'macOS 15', arch: 'arm64', installed: true },
    settings: { refreshMinutes: 15, quietAfterDays: 21, liveRecheckMinutes: 3, alertRepeatMinutes: 30, groupAlerts: 1, alertSound: 1, blurThumbs: 0, blurWhenAway: 0, hideFromCapture: 0, genericAlerts: 0, incognito: 1, showThumbs: 1, checkUpdates: 1, quietEveryMinutes: 60, archiveDays: 7, lockIdleMinutes: 5 },
    alerts: { muted: false, bellsOn: 0 },
    rooms,
    health: [{ provider: 'chaturbate', state: 'ok', rooms: 1, detail: 'Working' }],
    checks: { chaturbate: { checks: 3, failures: 1 } },
    gaps: { 'chaturbate.com': 1000 },
    log: [{ at: 0, provider: 'chaturbate', level: 'error', message: 'Could not check secret_name at https://chaturbate.com/secret_name/', roomId: 1 }],
  });
  assert.ok(!/secret_name/i.test(text), text);
  assert.match(text, /cam-1/);
  assert.match(text, /chaturbate: offline 1/);
});

test('diagnostics replace the data, app and backup folders, and external drive names', () => {
  const text = buildDiagnostics({
    generatedAt: 0,
    paths: { '<data folder>': '/Volumes/My Drive/Private/LiveOnCam', '<app folder>': '/Users/someone/Library/Application Support/LiveOnCam', '<backup folder>': '/Users/someone/Library/Application Support/LiveOnCam Backups' },
    app: { version: '0.23.0', electron: '45', node: '24', os: 'macOS 15', arch: 'arm64', installed: true },
    settings: { refreshMinutes: 15, quietAfterDays: 21, liveRecheckMinutes: 3, alertRepeatMinutes: 30, groupAlerts: 1, alertSound: 1, blurThumbs: 0, blurWhenAway: 0, hideFromCapture: 0, genericAlerts: 0, incognito: 1, showThumbs: 1, checkUpdates: 1, quietEveryMinutes: 60, archiveDays: 7, lockIdleMinutes: 5 },
    alerts: { muted: false, bellsOn: 0 }, rooms: [], health: [], checks: {}, gaps: {},
    log: [
      { at: 0, provider: null, level: 'error', message: "Saving failed: EACCES, open '/Volumes/My Drive/Private/LiveOnCam/live-on-cam.lcdb.tmp'" },
      { at: 0, provider: null, level: 'error', message: "Backup failed: ENOSPC '/Users/someone/Library/Application Support/LiveOnCam Backups/x.lcdb'" },
      { at: 0, provider: null, level: 'error', message: "Other drive: '/Volumes/Holiday Photos/x'" },
    ],
  });
  assert.match(text, /'<data folder>\/live-on-cam\.lcdb\.tmp'/);
  assert.match(text, /'<backup folder>\/x\.lcdb'/);
  assert.ok(!/My Drive|Private|someone|Holiday|Photos/.test(text), text);
  assert.match(text, /<drive>/);
});

test('menu bar: glyph, count and list', () => {
  const now = 10_000_000;
  const live = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, username: `r${i + 1}`, provider: 'chaturbate' as const, liveSince: now - (i + 1) * 60_000, liveSinceExact: false, notify: i === 0 }));
  const v = trayView({ live, now, mutedUntil: null, problem: false, nextAt: null });
  assert.equal(v.glyph, 'live');
  assert.equal(v.title, '10');
  const rooms = v.items.filter((i) => i.type === 'room');
  assert.equal(rooms.length, TRAY_ROWS);
  assert.ok(rooms[0]?.type === 'room' && rooms[0].label.startsWith('r1') && rooms[0].label.includes('🔔'));
  assert.ok(v.items.some((i) => i.type === 'item' && i.label === 'Show all 10'));

  const empty = trayView({ live: [], now, mutedUntil: 'forever', problem: true, nextAt: null });
  assert.equal(empty.glyph, 'dim'); // a pause and a problem change the menu and tooltip, never the glyph
  assert.equal(empty.title, '');
  assert.ok(empty.items.some((i) => i.type === 'header' && i.label === 'Nobody is live right now'));
  assert.ok(empty.items.some((i) => i.type === 'item' && i.label.startsWith('Resume notifications')));
  assert.equal(trayView({ live: [], now, mutedUntil: null, problem: false, nextAt: null }).glyph, 'dim');

  assert.equal(onlineFor({ ...live[0]!, liveSince: now - 125 * 60_000 }, now), '2h 5m+');
  assert.equal(onlineFor({ ...live[0]!, liveSince: now - 9 * 60_000, liveSinceExact: true }, now), '9m');
});

test('the empty heading says cams are still being checked while a refresh runs', () => {
  assert.equal(noneLiveTitle(false, false), 'Nobody is live right now');
  assert.equal(noneLiveTitle(false, true), 'None of these are live right now');
  assert.equal(noneLiveTitle(true, false), 'Checking cams for live performers');
  assert.equal(noneLiveTitle(true, true), 'Checking cams for live performers');
});

test('the menu bar item does not say nobody is live, or when the next check is, while a refresh runs', () => {
  const now = Date.UTC(2026, 11, 8, 12, 0);
  const idle = trayView({ live: [], now, mutedUntil: null, problem: false, nextAt: now + 900_000 });
  assert.deepEqual(idle.items.slice(0, 2).map((i) => ('label' in i ? i.label : '')), ['Nobody is live right now', `Next check ${new Date(now + 900_000).getHours().toString().padStart(2, '0')}:${new Date(now + 900_000).getMinutes().toString().padStart(2, '0')}`]);
  const busy = trayView({ live: [], now, mutedUntil: null, problem: false, nextAt: now + 900_000, checking: true });
  assert.equal(busy.items[0] && 'label' in busy.items[0] ? busy.items[0].label : '', 'Checking cams for live performers');
  assert.ok(!busy.items.some((i) => 'label' in i && i.label.startsWith('Next check')));
  // Someone live: the heading is the live count whatever the refresh is doing.
  const live = trayView({ live: [{ id: 1, username: 'a_1', provider: 'chaturbate', liveSince: now - 60_000, liveSinceExact: true, notify: false }], now, mutedUntil: null, problem: false, nextAt: null, checking: true });
  assert.equal(live.items[0] && 'label' in live.items[0] ? live.items[0].label : '', 'Live now, 1 cam');
});

test('cams count as still being checked until the last online step, which cannot find anyone live', () => {
  const running = (phase: 'live' | 'offline' | 'last_seen') => ({ kind: 'running' as const, phase, done: 1, total: 2, skipped: {} });
  assert.equal(statusChecksRunning(running('live')), true);
  assert.equal(statusChecksRunning(running('offline')), true);
  assert.equal(statusChecksRunning(running('last_seen')), false);
  assert.equal(statusChecksRunning({ kind: 'idle', lastFinished: null, nextAt: null, failedCount: 0 }), false);
  assert.equal(statusChecksRunning({ kind: 'waiting_network' }), false);
});

test('site states are named Connected, Slowed down and Not connected, each with its reason', () => {
  assert.deepEqual([HEALTH_LABEL.ok, HEALTH_LABEL.slowed, HEALTH_LABEL.failing], ['Connected', 'Slowed down', 'Not connected']);
  let now = new Date(2026, 11, 10, 17, 56).getTime();
  const h = new Health(() => now);
  // Before the first check finishes there is nothing to say (Settings shows no pill).
  assert.equal(h.report({ chaturbate: 1 }, ready, {})[0]?.detail, '');
  h.record('chaturbate', { ok: true });
  assert.equal(h.report({ chaturbate: 1 }, ready, {})[0]?.detail, 'Last refresh 17:56');
  now += 60_000;
  h.record('cam4', { ok: false, rateLimited: true, message: 'x' });
  assert.equal(h.report({ cam4: 1 }, ready, {}).find((x) => x.provider === 'cam4')?.detail, 'Asked us to slow down at 17:57. Checking more slowly for 15 minutes.');
  for (let i = 0; i < FAILING_AFTER; i++) h.record('chaturbate', { ok: false, rateLimited: false, message: 'Not answering' });
  assert.equal(h.report({ chaturbate: 1 }, ready, {})[0]?.detail, 'Not answering (since 17:57)');
});

test('the menu bar has two glyphs; a pause and a problem show only in the tooltip', async () => {
  const { TRAY_GLYPHS } = await import('../src/main/trayicons.ts');
  assert.deepEqual(Object.keys(TRAY_GLYPHS).sort(), ['dim', 'live']);
  const now = 10_000_000;
  const live = [{ id: 1, username: 'r1', provider: 'chaturbate' as const, liveSince: now - 60_000, liveSinceExact: false, notify: false }];
  const v = trayView({ live, now, mutedUntil: 'forever', problem: true, nextAt: null });
  assert.equal(v.glyph, 'live');
  assert.match(v.tooltip, /notifications paused/);
  assert.match(v.tooltip, /needs attention/);
});

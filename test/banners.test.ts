import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BannerBoard, computeBanners, type BannerInput } from '../src/main/banners.ts';
import { Health, type SiteInfo } from '../src/main/health.ts';
import { failKind } from '../src/main/refresh.ts';
import { HostUnavailableError, RateLimitedError } from '../src/main/providers/http.ts';
import { ProviderError } from '../src/main/providers/types.ts';

const NOW = new Date(2026, 11, 5, 17, 44).getTime();
const at = (h: number, m: number): number => new Date(2026, 11, 5, h, m).getTime();

function site(over: Partial<SiteInfo> = {}): SiteInfo {
  return { provider: 'chaturbate', rooms: 6, lastOk: at(17, 41), lastFail: null, lastError: null, failStreak: 0, lastKind: null, rateLimitedAt: null, ...over };
}
function input(over: Partial<BannerInput> = {}): BannerInput {
  return { now: NOW, online: true, sites: [site()], lastFinished: at(17, 41), nextAt: at(17, 56), saveError: null, failedRooms: {}, ...over };
}

test('a healthy app shows no banners', () => {
  assert.deepEqual(computeBanners(input()), []);
});

test('no internet says when the last state is from, and hides site problems that follow from it', () => {
  const b = computeBanners(input({ online: false, sites: [site({ failStreak: 5, lastKind: 'network', lastError: 'Could not reach Chaturbate' })] }));
  assert.equal(b.length, 1);
  assert.equal(b[0]?.id, 'no-internet');
  assert.equal(b[0]?.text, 'No internet connection. Showing last known state from 17:41.');
  assert.equal(b[0]?.severity, 'warning');
});

test('a site that stops answering gets a banner after three failures in a row, not before', () => {
  assert.deepEqual(computeBanners(input({ sites: [site({ failStreak: 2, lastKind: 'network' })] })), []);
  const b = computeBanners(input({ sites: [site({ failStreak: 3, lastKind: 'network', lastError: 'Chaturbate took too long to answer' })], failedRooms: { chaturbate: 4 } }));
  assert.equal(b[0]?.id, 'down:chaturbate');
  assert.equal(b[0]?.text, 'Chaturbate is not responding. Retrying at 17:56.');
  assert.deepEqual(b[0]?.actions, ['retry', 'copy_diagnostics']);
  assert.ok(b[0]?.details.some((d) => d.label === 'Cams affected' && d.value === '4 of 6 cams'));
  assert.ok(b[0]?.details.some((d) => d.label === 'Last success' && d.value === '17:41'));
});

test('refusals of single cams never make a site banner', () => {
  assert.deepEqual(computeBanners(input({ sites: [site({ failStreak: 9, lastKind: 'room' })] })), []);
});

test('rate limiting shows while the slow-down is recent and takes the place of a failure banner', () => {
  const b = computeBanners(input({ sites: [site({ provider: 'cam4', rateLimitedAt: at(17, 40), failStreak: 4, lastKind: 'rate' })] }));
  assert.equal(b.length, 1);
  assert.equal(b[0]?.id, 'rate:cam4');
  assert.equal(b[0]?.text, 'CAM4 is rate limiting requests. Slowing down, next try at 17:56.');
  const old = computeBanners(input({ sites: [site({ rateLimitedAt: NOW - 16 * 60_000 })] }));
  assert.deepEqual(old, []);
});

test('unexpected data is an error banner with a copy-diagnostics action', () => {
  const b = computeBanners(input({ sites: [site({ failStreak: 3, lastKind: 'unexpected', lastError: 'Unexpected answer from Chaturbate (not JSON)' })] }));
  assert.equal(b[0]?.id, 'format:chaturbate');
  assert.equal(b[0]?.severity, 'error');
  assert.deepEqual(b[0]?.actions, ['copy_diagnostics']);
});

test('a failed save is an error banner and the path in its details is hidden', () => {
  const b = computeBanners(input({ saveError: "ENOENT: no such file or directory, open '/Users/someone/Library/x.lcdb'" }));
  assert.equal(b[0]?.id, 'data-folder');
  assert.equal(b[0]?.severity, 'error');
  const what = b[0]?.details.find((d) => d.label === 'What happened')?.value ?? '';
  assert.ok(!what.includes('someone'));
  assert.ok(what.includes('~'));
});

test('banners are ordered most severe first', () => {
  const b = computeBanners(input({
    online: false, saveError: 'EIO',
    sites: [site({ provider: 'cam4', rateLimitedAt: at(17, 40) })],
  }));
  assert.deepEqual(b.map((x) => x.id), ['data-folder', 'rate:cam4', 'no-internet']);
});

test('the next-try time says "soon" when it is not known or already past', () => {
  const b = computeBanners(input({ nextAt: null, sites: [site({ failStreak: 3, lastKind: 'unavailable' })] }));
  assert.equal(b[0]?.text, 'Chaturbate is not responding. Retrying soon.');
  const past = computeBanners(input({ nextAt: NOW - 1, sites: [site({ failStreak: 3, lastKind: 'unavailable' })] }));
  assert.equal(past[0]?.text, 'Chaturbate is not responding. Retrying soon.');
});

test('a hidden banner stays hidden until its condition clears and returns', () => {
  const board = new BannerBoard();
  const down = computeBanners(input({ sites: [site({ failStreak: 3, lastKind: 'network' })] }));
  assert.equal(board.apply(down).visible.length, 1);
  board.hide('down:chaturbate');
  assert.deepEqual(board.apply(down), { visible: [], hidden: 1 });
  assert.deepEqual(board.apply(down), { visible: [], hidden: 1 }); // still the same episode
  assert.deepEqual(board.apply([]), { visible: [], hidden: 0 }); // cleared
  assert.equal(board.apply(down).visible.length, 1);             // came back: shown again
});

test('showing hidden banners again brings them all back', () => {
  const board = new BannerBoard();
  const down = computeBanners(input({ sites: [site({ failStreak: 3, lastKind: 'network' })], saveError: 'EIO' }));
  for (const b of down) board.hide(b.id);
  assert.equal(board.apply(down).hidden, 2);
  board.showAll();
  assert.equal(board.apply(down).visible.length, 2);
});

test('failure kinds: rate, unavailable, unexpected answers, per-room refusals and everything else', () => {
  assert.equal(failKind(new RateLimitedError('x', 1000)), 'rate');
  assert.equal(failKind(new HostUnavailableError('x')), 'unavailable');
  assert.equal(failKind(new ProviderError('Unexpected answer from Chaturbate (HTTP 200, not JSON)')), 'unexpected');
  assert.equal(failKind(new ProviderError('Chaturbate refused the cam (HTTP 403)')), 'room');
  const timeout = new Error('t'); timeout.name = 'TimeoutError';
  assert.equal(failKind(timeout), 'network');
});

test('health keeps the last failure kind and clears it on success', () => {
  let t = NOW;
  const h = new Health(() => t);
  const ready = { chaturbate: {} };
  for (let i = 0; i < 3; i++) h.record('chaturbate', { ok: false, rateLimited: false, message: 'slow', kind: 'network' });
  assert.equal(h.siteInfos({ chaturbate: 6 }, ready)[0]?.lastKind, 'network');
  assert.equal(h.siteInfos({ chaturbate: 6 }, ready)[0]?.failStreak, 3);
  t += 1000;
  h.record('chaturbate', { ok: true });
  const s = h.siteInfos({ chaturbate: 6 }, ready)[0];
  assert.equal(s?.lastKind, null);
  assert.equal(s?.failStreak, 0);
  assert.equal(s?.lastOk, t);
  assert.deepEqual(h.siteInfos({ chaturbate: 0 }, ready), []);
});

test('a site key problem raises a banner only when the owner has cams on that site', () => {
  const base = { now: Date.now(), online: true, sites: [], lastFinished: null, nextAt: null, saveError: null, failedRooms: {} };
  const ids = (status: 'missing' | 'rejected' | 'ready' | 'skipped', rooms: number) =>
    computeBanners({ ...base, keys: [{ provider: 'livejasmin', status, rooms }] }).map((b) => b.id);
  assert.deepEqual(ids('missing', 2), ['key-missing:livejasmin']);
  assert.deepEqual(ids('rejected', 2), ['key-rejected:livejasmin']);
  assert.deepEqual(ids('missing', 0), []);
  assert.deepEqual(ids('ready', 2), []);
  assert.deepEqual(ids('skipped', 2), []); // "Do not remind me"
  const [missing] = computeBanners({ ...base, keys: [{ provider: 'livejasmin', status: 'missing', rooms: 1 }] });
  assert.deepEqual(missing?.actions, ['add_key', 'skip_key']);
  assert.match(missing?.details.map((d) => d.value).join(' ') ?? '', /1 cam waits in Provider Not Enabled/);
  const [several] = computeBanners({ ...base, keys: [{ provider: 'livejasmin', status: 'missing', rooms: 3 }] });
  assert.match(several?.details.map((d) => d.value).join(' ') ?? '', /3 cams wait in Provider Not Enabled/);
});

test('an update banner is informational, sorts after problems and names both versions', () => {
  const b = computeBanners(input({ update: { version: '1.1.0', current: '1.0.0', canInstall: true }, saveError: 'disk full' }));
  assert.equal(b.length, 2);
  assert.equal(b[1]?.id, 'update:1.1.0');
  assert.equal(b[1]?.severity, 'info');
  assert.equal(b[1]?.text, 'Version 1.1.0 is available. You have 1.0.0.');
  assert.deepEqual(b[1]?.actions, ['whats_new', 'update']);
  assert.equal(computeBanners(input({ update: null })).length, 0);
});

test('a build that cannot install offers only the release page', () => {
  const b = computeBanners(input({ update: { version: '1.1.0', current: '1.0.0', canInstall: false } }));
  assert.deepEqual(b[0]?.actions, ['whats_new']);
  assert.match(b[0]?.text ?? '', /release page/);
});

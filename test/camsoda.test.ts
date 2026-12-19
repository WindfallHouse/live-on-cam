import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { StoredRoom } from '../src/main/db.ts';
import { Http, ChallengePageError } from '../src/main/providers/http.ts';
import { createCamsoda, FEED_MIN_GAP_MS, FEED_TIMEOUT_MS, parseFeed, resultFor, THUMB_MAX_AGE_MS } from '../src/main/providers/camsoda.ts';
import { pictureAllowed } from '../src/main/picturehosts.ts';
import { bundledSecrets, parseSiteKeys } from '../src/main/sitekeys.ts';
import { PROVIDERS_READY } from '../src/main/providers/index.ts';
import { parseRoomLine } from '../src/main/urls.ts';

// Made-up names, ids and addresses only.
const ID = 'demo-affiliate';
const room = (over: Partial<StoredRoom> = {}): StoredRoom => ({
  id: 1, provider: 'camsoda', username: 'demo_a', status: 'offline', statusDetail: null, inactiveReason: null, liveSince: null,
  liveSinceExact: false, lastOnline: null, lastOnlineDayOnly: false, statusSince: null, lastChecked: null, checkFailed: false, lastError: null,
  notCheckedReason: null, notify: false, lastAlertAt: null, nextRecheckAt: null, providerId: null, ...over,
});
const entry = (username: string, status: string, user_id: number | string = 100) => ({
  user_id, username, name: username, status, subject: 'x', viewers: 3, gender: 'f',
  thumb: `https://media.livemediahost.com/thumb/${username}.jpg`, vthumb: 'https://public-media.livemediahost.com/v.mp4',
  link: `https://www.camsoda.com/${username}?id=${ID}&type=REV`, livestream_hls: 'https://streaming-edge-front.livemediahost.com/x.m3u8',
});
const feedText = (rows: unknown[]) => JSON.stringify({ results: rows, total: rows.length, status: true });

function fakeHttp(answers: Array<() => Response>) {
  const urls: string[] = [];
  const http = new Http({ fetch: async (url) => { urls.push(url); const next = answers.shift(); if (!next) throw new Error('no more answers'); return next(); }, minGapMs: 0, jitterMs: 0, sleep: async () => {} });
  return { http, urls };
}
const ok = (rows: unknown[]) => () => new Response(feedText(rows), { headers: { 'content-type': 'application/json' } });
const ctx = (http: Http, now: number, over: Partial<StoredRoom> = {}, keys: Record<string, string> | null = { id: ID }) => ({ http, previous: room(over), now, keys });

test('feed entries map to our states: online is live, private and limited are not open to everyone, absent is offline', () => {
  const [a, b, c] = parseFeed(feedText([entry('demo_a', 'online', 1), entry('demo_b', 'private', 2), entry('demo_c', 'limited', '3')]));
  assert.deepEqual(resultFor(a, 'demo_a'), { status: 'live', liveSince: null, liveSinceExact: false, providerId: '1' });
  assert.deepEqual(resultFor(b, 'demo_b'), { status: 'private', detail: 'Private show', providerId: '2' });
  assert.deepEqual(resultFor(c, 'demo_c'), { status: 'private', detail: 'Limited show', providerId: '3' });
  assert.deepEqual(resultFor(undefined, 'demo_x'), { status: 'offline', lastOnline: null });
  assert.throws(() => resultFor({ username: 'demo_d', userId: null, status: 'away', thumb: null, clip: null }, 'demo_d'), /status "away"/);
});

test('only the fields the app needs are kept: no links (they carry the affiliate id), no stream address', () => {
  const [e] = parseFeed(feedText([entry('demo_a', 'online')]));
  assert.deepEqual(e, { username: 'demo_a', userId: '100', status: 'online', thumb: 'https://media.livemediahost.com/thumb/demo_a.jpg', clip: 'https://public-media.livemediahost.com/v.mp4' });
  assert.throws(() => parseFeed('<html>'), /not JSON/);
  assert.throws(() => parseFeed('{"status":false}'), /no model list/);
});

test('one feed request serves every room within the minute; the next minute asks again', async () => {
  const { http, urls } = fakeHttp([ok([entry('demo_a', 'online', 1), entry('demo_b', 'private', 2)]), ok([entry('demo_a', 'private', 1)])]);
  const p = createCamsoda({ now: () => 0 });
  assert.equal((await p.check('demo_a', ctx(http, 0))).status, 'live');
  assert.equal((await p.check('DEMO_B', ctx(http, 1_000))).status, 'private', 'names match whatever the case');
  assert.equal((await p.check('demo_zz', ctx(http, 59_999))).status, 'offline');
  assert.equal(urls.length, 1);
  assert.equal((await p.check('demo_a', ctx(http, FEED_MIN_GAP_MS))).status, 'private');
  assert.equal(urls.length, 2);
  assert.equal(urls[0], `https://feed.camsoda.com/api/v1/browse/online_embed?id=${ID}`);
});

test('rooms checked at the same moment share one request', async () => {
  const { http, urls } = fakeHttp([ok([entry('demo_a', 'online')])]);
  const p = createCamsoda();
  const r = await Promise.all([p.check('demo_a', ctx(http, 0)), p.check('demo_b', ctx(http, 0))]);
  assert.deepEqual(r.map((x) => x.status), ['live', 'offline']);
  assert.equal(urls.length, 1);
});

test('a failed request is not repeated within the minute, and the error never names the address or the id', async () => {
  const { http, urls } = fakeHttp([() => new Response('', { status: 500 }), ok([entry('demo_a', 'online')])]);
  const p = createCamsoda();
  await assert.rejects(p.check('demo_a', ctx(http, 0)), (e: Error) => /HTTP 500/.test(e.message) && !e.message.includes(ID) && !e.message.includes('feed.camsoda'));
  await assert.rejects(p.check('demo_b', ctx(http, 30_000)), /HTTP 500/);
  assert.equal(urls.length, 1, 'no second request within the minute');
  assert.equal((await p.check('demo_a', ctx(http, 60_000))).status, 'live');
});

test('a web page in place of the feed pauses the host (no workaround)', async () => {
  const { http } = fakeHttp([() => new Response('<html>Just a moment</html>', { status: 403, headers: { 'content-type': 'text/html' } })]);
  await assert.rejects(createCamsoda().check('demo_a', ctx(http, 0)), ChallengePageError);
});

test('without the affiliate id there is no request at all', async () => {
  const { http, urls } = fakeHttp([]);
  await assert.rejects(createCamsoda().check('demo_a', ctx(http, 0, {}, null)), /no CamSoda key/);
  assert.equal(urls.length, 0);
  assert.equal(PROVIDERS_READY.camsoda, undefined, 'a build without the key leaves CamSoda not supported');
});

test('a renamed room is still found by its CamSoda id, and the new name is reported', async () => {
  const { http } = fakeHttp([ok([entry('demo_new', 'online', 77)])]);
  const r = await createCamsoda().check('demo_old', ctx(http, 0, { username: 'demo_old', providerId: '77' }));
  assert.deepEqual(r, { status: 'live', liveSince: null, liveSinceExact: false, providerId: '77', currentName: 'demo_new' });
});

test('a room with a CamSoda id is found by the id, never by an old name someone else now uses', async () => {
  const { http } = fakeHttp([ok([entry('demo_old', 'online', 99), entry('demo_new', 'private', 77)])]);
  const p = createCamsoda({ now: () => 0 });
  const r = await p.check('demo_old', ctx(http, 0, { username: 'demo_old', providerId: '77' }));
  assert.deepEqual(r, { status: 'private', detail: 'Private show', providerId: '77', currentName: 'demo_new' });
  assert.equal(p.thumbnailUrl?.('demo_old', '77'), 'https://media.livemediahost.com/thumb/demo_new.jpg');
  const gone = await p.check('demo_old', ctx(http, 0, { username: 'demo_old', providerId: '55' }));
  assert.deepEqual(gone, { status: 'offline', lastOnline: null }, 'its id is not in the list: offline, even though the name is');
});

test('the feed request gets a longer time limit than the usual 15 seconds', async () => {
  const asked: number[] = [];
  const real = AbortSignal.timeout;
  AbortSignal.timeout = (ms: number) => { asked.push(ms); return real.call(AbortSignal, ms); };
  try {
    const http = new Http({ fetch: async () => ok([])(), minGapMs: 0, jitterMs: 0, sleep: async () => {}, timeoutMs: 15_000 });
    await createCamsoda().check('demo_a', ctx(http, 0));
    await http.get('https://example.net/other');
  } finally { AbortSignal.timeout = real; }
  assert.deepEqual(asked, [FEED_TIMEOUT_MS, 15_000], 'the feed gets its own limit; other requests keep the usual one');
});

test('previews come from the latest copy of the feed, only from the CamSoda picture host, and not when the copy is old', async () => {
  let clock = 0;
  const bad = { ...entry('demo_b', 'online', 2), thumb: 'https://elsewhere.example.net/b.jpg' };
  const { http } = fakeHttp([ok([entry('demo_a', 'online', 1), bad])]);
  const p = createCamsoda({ now: () => clock });
  assert.equal(p.thumbnailUrl?.('demo_a', null), null, 'nothing before the first feed copy');
  await p.check('demo_a', ctx(http, 0));
  assert.equal(p.thumbnailUrl?.('demo_a', null), 'https://media.livemediahost.com/thumb/demo_a.jpg');
  assert.equal(p.thumbnailUrl?.('demo_renamed', '1'), 'https://media.livemediahost.com/thumb/demo_a.jpg', 'found by id');
  assert.equal(p.thumbnailUrl?.('demo_b', null), null, 'a host that is not CamSoda\'s is never fetched');
  assert.equal(p.clipUrl?.('demo_a', null), 'https://public-media.livemediahost.com/v.mp4');
  assert.equal(p.clipUrl?.('demo_b', null), 'https://public-media.livemediahost.com/v.mp4', 'a clip on the other CamSoda host is accepted');
  clock = THUMB_MAX_AGE_MS + 1;
  assert.equal(p.thumbnailUrl?.('demo_a', null), null);
  assert.equal(p.clipUrl?.('demo_a', null), null, 'and not from an old copy');
  assert.deepEqual(pictureAllowed('camsoda', 'https://other.livemediahost.com/x.jpg'), { ok: false, host: 'other.livemediahost.com' });
});

test('site keys from the build: only known sites and short text fields are kept; their values are blanked out of diagnostics', () => {
  const keys = parseSiteKeys(JSON.stringify({ camsoda: { id: ID, Bad: 'x', long: 'y'.repeat(501) }, nosuchsite: { id: 'z' }, cam4: 'flat' }));
  assert.deepEqual(keys, { camsoda: { id: ID } });
  assert.deepEqual(parseSiteKeys('not json'), {});
  assert.deepEqual(parseSiteKeys('[1]'), {});
  assert.deepEqual(bundledSecrets(keys), [ID]);
});

test('the build passes site keys to the main process only, never the page or the preload', () => {
  const build = readFileSync('scripts/build.mjs', 'utf8');
  const lines = build.split('\n').filter((l) => l.includes('entryPoints'));
  assert.equal(lines.length, 3);
  for (const l of lines) assert.equal(l.includes('__SITE_KEYS__'), l.includes("'src/main/main.ts'"), l);
  assert.match(readFileSync('.gitignore', 'utf8'), /^secrets\/$/m, 'the local key file is never committed');
});

test('CamSoda links: room pages, free-cams links, and site pages that are not rooms', () => {
  assert.deepEqual(parseRoomLine('https://www.camsoda.com/demo_a'), { provider: 'camsoda', username: 'demo_a' });
  assert.deepEqual(parseRoomLine('https://www.camsoda.com/demo_a?id=x&type=REV'), { provider: 'camsoda', username: 'demo_a' });
  assert.deepEqual(parseRoomLine('https://www.camsoda.com/free-cams/demo_b'), { provider: 'camsoda', username: 'demo_b' });
  for (const page of ['https://www.camsoda.com/girls', 'https://www.camsoda.com/men', 'https://www.camsoda.com/models?id=x', 'https://www.camsoda.com/enter.php?t=x', 'https://www.camsoda.com/free-cams/']) {
    assert.equal(parseRoomLine(page), null, page);
  }
});

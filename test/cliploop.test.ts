import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLIP_REFRESH_MS, Clips, MAX_CLIPS, MAX_CLIPS_TOTAL_BYTES, MAX_CLIP_BYTES, looksLikeMp4 } from '../src/main/cliploop.ts';
import { Http } from '../src/main/providers/http.ts';
import type { Provider } from '../src/main/providers/types.ts';
import { byteRange } from '../src/main/range.ts';
import type { ThumbRoom } from '../src/main/thumbloop.ts';
import { readFileSync } from 'node:fs';
import { finalUrlAllowed } from '../src/main/picturehosts.ts';

// Made-up rooms and addresses only.
const mp4 = (size = 100): Uint8Array => { const b = new Uint8Array(size); b.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]); return b; };
const room = (id: number, status = 'live'): ThumbRoom => ({ id, provider: 'camsoda', username: `demo_${id}`, status, providerId: null });
const provider = (url: (u: string) => string | null = (u) => `https://public-media.livemediahost.com/${u}.mp4`): Provider => ({ id: 'camsoda', host: 'feed.camsoda.com', async check() { throw new Error('unused'); }, clipUrl: (u) => url(u) });

function setup(answer: () => Response, p: Provider | undefined = provider()) {
  let now = 0;
  const calls: string[] = [];
  const http = new Http({ fetch: async (u) => { calls.push(u); return answer(); }, minGapMs: 0, jitterMs: 0, sleep: async () => {} });
  let changes = 0;
  const clips = new Clips({ http, providers: p ? { camsoda: p } : {}, now: () => now, onChange: () => { changes++; } });
  return { clips, calls, changes: () => changes, advance: (ms: number) => { now += ms; } };
}
const okClip = (bytes = mp4()) => () => new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'video/mp4' } });

test('a clip is fetched for a live room, kept in memory and offered with a version', async () => {
  const t = setup(okClip());
  await t.clips.fetch(room(1));
  assert.equal(t.calls.length, 1);
  assert.equal(t.clips.clip(1)?.type, 'video/mp4');
  assert.deepEqual(Object.keys(t.clips.versions()), ['1']);
  assert.equal(t.changes(), 1);
});

test('nothing is fetched for a room that is not live, or a site without clips', async () => {
  const t = setup(okClip());
  await t.clips.fetch(room(1, 'offline'));
  const { clipUrl: _unused, ...withoutClips } = provider();
  const none = setup(okClip(), withoutClips);
  await none.clips.fetch(room(1));
  const noUrl = setup(okClip(), provider(() => null));
  await noUrl.clips.fetch(room(1));
  assert.equal(t.calls.length + none.calls.length + noUrl.calls.length, 0);
});

test('a fresh clip is not fetched again on the next hover; an older one is', async () => {
  const t = setup(okClip());
  await t.clips.fetch(room(1));
  t.advance(CLIP_REFRESH_MS - 1);
  await t.clips.fetch(room(1));
  assert.equal(t.calls.length, 1);
  t.advance(2);
  await t.clips.fetch(room(1));
  assert.equal(t.calls.length, 2);
});

test('only a real MP4 is kept: wrong type, wrong content, too large or an error answer are ignored', async () => {
  for (const answer of [
    () => new Response(mp4() as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'text/html' } }),
    () => new Response(new Uint8Array(100) as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'video/mp4' } }),
    () => new Response(new Uint8Array(MAX_CLIP_BYTES + 1) as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'video/mp4' } }),
    () => new Response('', { status: 404, headers: { 'content-type': 'video/mp4' } }),
  ]) {
    const t = setup(answer);
    await t.clips.fetch(room(1));
    assert.equal(t.clips.clip(1), null);
    assert.equal(t.changes(), 0);
  }
  assert.equal(looksLikeMp4(mp4()), true);
  assert.equal(looksLikeMp4(new Uint8Array(3)), false);
});

test('a failed request is swallowed: the card just keeps its picture', async () => {
  const http = new Http({ fetch: async () => { throw new Error('offline'); }, minGapMs: 0, jitterMs: 0, sleep: async () => {} });
  const clips = new Clips({ http, providers: { camsoda: provider() }, onChange: () => {} });
  await clips.fetch(room(1));
  assert.equal(clips.clip(1), null);
});

test('the cache holds at most 20 clips and 8 MB, oldest first out, and a room that goes offline loses its clip', async () => {
  const t = setup(okClip());
  for (let i = 1; i <= MAX_CLIPS + 3; i++) await t.clips.fetch(room(i));
  assert.equal(Object.keys(t.clips.versions()).length, MAX_CLIPS);
  assert.equal(t.clips.clip(1), null);
  assert.ok(t.clips.clip(MAX_CLIPS + 3));
  const big = setup(okClip(mp4(MAX_CLIP_BYTES)));
  for (let i = 1; i <= 6; i++) await big.clips.fetch(room(i));
  assert.ok(big.clips.totalBytes() <= MAX_CLIPS_TOTAL_BYTES, `${big.clips.totalBytes()} bytes`);
  assert.equal(MAX_CLIPS_TOTAL_BYTES / MAX_CLIP_BYTES, 4);
  assert.equal(Object.keys(big.clips.versions()).length, 4);
  t.clips.forget(5);
  assert.equal(t.clips.clip(5), null);
  t.clips.clear();
  assert.deepEqual(t.clips.versions(), {});
});

test('byte ranges: whole, from, between, last n, past the end, and forms we do not serve', () => {
  assert.equal(byteRange(null, 100), null);
  assert.deepEqual(byteRange('bytes=0-', 100), { start: 0, end: 99 });
  assert.deepEqual(byteRange('bytes=10-19', 100), { start: 10, end: 19 });
  assert.deepEqual(byteRange('bytes=90-500', 100), { start: 90, end: 99 }, 'an end past the file is cut');
  assert.deepEqual(byteRange('bytes=-10', 100), { start: 90, end: 99 });
  assert.deepEqual(byteRange('bytes=-500', 100), { start: 0, end: 99 });
  assert.equal(byteRange('bytes=100-', 100), 'invalid');
  assert.equal(byteRange('bytes=20-10', 100), 'invalid');
  assert.equal(byteRange('bytes=-', 100), 'invalid');
  assert.equal(byteRange('bytes=0-0', 0), 'invalid');
  assert.equal(byteRange('bytes=0-9,20-29', 100), null, 'several ranges: send it all');
  assert.equal(byteRange('items=0-9', 100), null);
});

test('the page may play clips only from the app\'s own memory scheme, and the scheme is allowed to stream', () => {
  const html = readFileSync('src/renderer/index.html', 'utf8');
  assert.match(html, /media-src lcc-thumb:;/);
  assert.doesNotMatch(html, /media-src[^;]*(https?:|\*)/);
  assert.match(readFileSync('src/main/main.ts', 'utf8'), /scheme: 'lcc-thumb', privileges: \{ standard: true, secure: true, stream: true \}/);
});

test('a failed fetch is not tried again on every hover: it waits as long as a held clip', async () => {
  const t = setup(() => new Response('', { status: 403, headers: { 'content-type': 'text/plain' } }));
  await t.clips.fetch(room(1));
  await t.clips.fetch(room(1));
  assert.equal(t.calls.length, 1);
  t.advance(CLIP_REFRESH_MS);
  await t.clips.fetch(room(1));
  assert.equal(t.calls.length, 2);
  t.clips.forget(1);
  await t.clips.fetch(room(1));
  assert.equal(t.calls.length, 3, 'forgetting a room clears its wait');
});

const redirectedTo = (url: string) => () => {
  const res = new Response(mp4() as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'video/mp4' } });
  Object.defineProperty(res, 'url', { value: url });
  return res;
};

test('a redirect is followed only to the same host or one of the site\'s picture hosts', async () => {
  const away = setup(redirectedTo('https://elsewhere.example/v.mp4'));
  await away.clips.fetch(room(1));
  assert.equal(away.clips.clip(1), null);
  const own = setup(redirectedTo('https://media.livemediahost.com/v.mp4'));
  await own.clips.fetch(room(1));
  assert.ok(own.clips.clip(1));
  const plain = 'https://public-media.livemediahost.com/demo_1.mp4';
  assert.equal(finalUrlAllowed('camsoda', plain, ''), true, 'no final address reported');
  assert.equal(finalUrlAllowed('camsoda', plain, plain), true);
  assert.equal(finalUrlAllowed('camsoda', 'https://a.example/x.jpg', 'https://a.example/y.jpg'), true, 'same host');
  assert.equal(finalUrlAllowed('camsoda', plain, 'http://public-media.livemediahost.com/demo_1.mp4'), false, 'not HTTPS');
  assert.equal(finalUrlAllowed('camsoda', plain, 'https://127.0.0.1/x.mp4'), false);
});

test('clips are served with no-store, dropped on lock and when pictures go off, and the page loads only the pointed clip', () => {
  const main = readFileSync('src/main/main.ts', 'utf8');
  assert.match(main, /'accept-ranges': 'bytes', 'cache-control': 'no-store'/);
  assert.match(main, /function lockNow[\s\S]*?clips\.clear\(\);[\s\S]*?\n}/);
  assert.match(main, /key === 'showThumbs' && !thumbsOn\(\)\) clips\.clear\(\)/);
  const page = readFileSync('src/renderer/app.ts', 'utf8');
  assert.match(page, /<video class="clip" data-clip="lcc-thumb:\/\/clip\/[^"]*" muted loop playsinline preload="none"/);
  assert.doesNotMatch(page, /<video class="clip" src=/);
});

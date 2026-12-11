import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Http } from '../src/main/providers/http.ts';
import type { Provider } from '../src/main/providers/types.ts';
import { Thumbs, type ThumbRoom } from '../src/main/thumbloop.ts';

function setup(opts: { everyMs?: number; minMs?: number } = {}) {
  let t = 0;
  let next: { status: number; type?: string; bytes?: number; lm?: string } = { status: 200, type: 'image/jpeg', bytes: 9000, lm: 'Fri, 04 Dec 2026 13:42:44 GMT' };
  const sent: Array<Record<string, string>> = [];
  const http = new Http({
    fetch: async (_url, init) => {
      sent.push(init.headers);
      const h: Record<string, string> = {};
      if (next.type) h['content-type'] = next.type;
      if (next.lm) h['last-modified'] = next.lm;
      return new Response(next.status === 304 ? null : new Uint8Array(next.bytes ?? 0), { status: next.status, headers: h });
    },
    minGapMs: 0, jitterMs: 0, sleep: async () => {}, now: () => t,
  });
  let urlFor = (u: string) => `https://img.example/${u}.jpg`;
  const provider: Provider = {
    id: 'chaturbate', host: 'x', check: async () => ({ status: 'offline', lastOnline: null }),
    thumbnailUrl: (u) => urlFor(u), isProfilePhotoUrl: (url) => url.includes('/photo/'), thumbMinIntervalMs: opts.minMs ?? 15_000, thumbEveryMs: opts.everyMs ?? 30_000,
    isPlaceholderThumb: (b) => b.length === 4280,
  };
  const events: string[] = [];
  const thumbs = new Thumbs({
    http, providers: { chaturbate: provider }, now: () => t,
    onChange: () => events.push('change'), onPlaceholder: (id) => events.push(`placeholder ${id}`),
  });
  const room: ThumbRoom = { id: 1, provider: 'chaturbate', username: 'r1', status: 'live' };
  return { thumbs, room, events, sent, setNext: (n: typeof next) => { next = n; }, setUrl: (f: (u: string) => string) => { urlFor = f; }, advance: (ms: number) => { t += ms; } };
}

test('fetches only when due: the site\'s own rate, but never faster than its image server allows', async () => {
  const fast = setup({ everyMs: 15_000, minMs: 60_000 });
  assert.equal(fast.thumbs.intervalFor('chaturbate'), 60_000);
  const h = setup();
  await h.thumbs.tick([h.room]);
  assert.equal(h.sent.length, 1);
  h.advance(29_000);
  await h.thumbs.tick([h.room]);
  assert.equal(h.sent.length, 1);
  h.advance(1_000);
  await h.thumbs.tick([h.room]);
  assert.equal(h.sent.length, 2);
});

test('asks "changed since?" and a 304 changes nothing', async () => {
  const h = setup();
  await h.thumbs.fetch(h.room);
  const v = h.thumbs.versions()[1];
  h.setNext({ status: 304 });
  h.advance(30_000);
  await h.thumbs.fetch(h.room);
  assert.equal(h.sent[1]?.['If-Modified-Since'], 'Fri, 04 Dec 2026 13:42:44 GMT');
  assert.equal(h.thumbs.versions()[1], v);
  assert.deepEqual(h.events, ['change']);
});

test('a placeholder removes the picture and asks for a cam check once', async () => {
  const h = setup();
  await h.thumbs.fetch(h.room);
  h.setNext({ status: 200, type: 'image/jpeg', bytes: 4280 });
  h.advance(30_000);
  await h.thumbs.fetch(h.room);
  h.advance(30_000);
  await h.thumbs.fetch(h.room);
  assert.equal(h.thumbs.versions()[1], undefined);
  assert.deepEqual(h.events, ['change', 'change', 'placeholder 1']);
  h.thumbs.clearFlag(1); // after the room check, a later placeholder may ask again
  h.advance(30_000);
  await h.thumbs.fetch(h.room);
  assert.deepEqual(h.events.filter((e) => e.startsWith('placeholder')).length, 2);
});

test('cams that are not live and non-image answers are ignored', async () => {
  const h = setup();
  await h.thumbs.tick([{ ...h.room, status: 'offline' }]);
  assert.equal(h.sent.length, 0);
  h.setNext({ status: 200, type: 'text/html', bytes: 100 });
  await h.thumbs.fetch(h.room);
  assert.equal(h.thumbs.picture(1), null);
});

test('pointing at a card only waits for the image server minimum, not the site\'s timer', async () => {
  const h = setup({ everyMs: 60_000, minMs: 15_000 });
  await h.thumbs.fetch(h.room);
  h.advance(14_000);
  assert.equal(h.thumbs.isDue(h.room, undefined, true), false);
  h.advance(1_000);
  assert.equal(h.thumbs.isDue(h.room, undefined, true), true);
  assert.equal(h.thumbs.isDue(h.room), false); // the timer still waits for the site's rate
});

test('a profile photo is marked as one, and "changed since?" is never asked of a different address', async () => {
  const h = setup();
  h.setUrl((u) => `https://img.example/photo/${u}.jpg`);
  await h.thumbs.fetch(h.room);
  assert.deepEqual(h.thumbs.photos(), [1]);
  h.setUrl((u) => `https://img.example/live/${u}.jpg`);
  h.advance(30_000);
  await h.thumbs.fetch(h.room);
  assert.equal(h.sent[1]?.['If-Modified-Since'], undefined);
  assert.deepEqual(h.thumbs.photos(), []);
  assert.equal(h.thumbs.versions()[1], 2);
});

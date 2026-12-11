import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChallengePageError, Http, HostUnavailableError, RateLimitedError } from '../src/main/providers/http.ts';

test('waits between requests to the same host', async () => {
  let t = 0;
  const waits: number[] = [];
  const http = new Http({
    fetch: async () => new Response('{}'), minGapMs: 2000, jitterMs: 0,
    now: () => t, sleep: async (ms) => { waits.push(ms); t += ms; },
  });
  await http.get('https://a.example/1');
  await http.get('https://a.example/2');
  await http.get('https://b.example/1'); // other host, no wait
  assert.deepEqual(waits, [2000]);
});

test('429 blocks the host for Retry-After seconds', async () => {
  let t = 0;
  let calls = 0;
  const http = new Http({
    fetch: async () => { calls++; return new Response('', { status: 429, headers: { 'retry-after': '30' } }); },
    minGapMs: 0, jitterMs: 0, now: () => t, sleep: async () => {},
  });
  await assert.rejects(http.get('https://a.example/1'), RateLimitedError);
  await assert.rejects(http.get('https://a.example/2'), RateLimitedError);
  assert.equal(calls, 1); // the second request was never sent
  t = 31_000;
  assert.equal(http.isBlocked('a.example'), false);
});

test('three failures in a row open the circuit breaker', async () => {
  let calls = 0;
  const http = new Http({ fetch: async () => { calls++; throw new TypeError('fetch failed'); }, minGapMs: 0, jitterMs: 0, sleep: async () => {} });
  for (let i = 0; i < 3; i++) await assert.rejects(http.get('https://a.example/x'), TypeError);
  await assert.rejects(http.get('https://a.example/x'), HostUnavailableError);
  assert.equal(calls, 3);
});

test('after a 429 the host gap doubles, up to the cap', async () => {
  let t = 0;
  let status = 429;
  const http = new Http({
    fetch: async () => new Response('', { status, headers: { 'retry-after': '1' } }),
    minGapMs: 1000, jitterMs: 0, maxGapMs: 4000, now: () => t, sleep: async (ms) => { t += ms; },
  });
  await assert.rejects(http.get('https://a.example/1'), RateLimitedError);
  assert.equal(http.gapFor('a.example'), 2000);
  t += 2000;
  await assert.rejects(http.get('https://a.example/2'), RateLimitedError);
  t += 2000;
  await assert.rejects(http.get('https://a.example/3'), RateLimitedError);
  assert.equal(http.gapFor('a.example'), 4000);
  status = 200;
  t += 5000;
  await http.get('https://a.example/4');
  assert.equal(http.gapFor('a.example'), 4000); // stays slower for the session
});

test('a web page answering a data request (block or check page) pauses the host; real refusals do not', async () => {
  let t = 0;
  let calls = 0;
  let answer = (): Response => new Response('<html><title>Just a moment...</title></html>', { status: 403, headers: { 'content-type': 'text/html' } });
  const http = new Http({ fetch: async () => { calls++; return answer(); }, minGapMs: 0, jitterMs: 0, now: () => t, sleep: async () => {} });
  await assert.rejects(http.get('https://a.example/1'), ChallengePageError);
  await assert.rejects(http.get('https://a.example/2'), ChallengePageError);
  assert.equal(calls, 1); // nothing more is asked during the pause
  t = 6 * 60_000; // after the 5-minute cooldown it asks again
  answer = () => new Response('{"code":"access-denied","detail":"This room has been banned."}', { status: 403, headers: { 'content-type': 'application/json' } });
  const res = await http.get('https://a.example/3');
  assert.equal(res.status, 403); // a JSON refusal is the room's answer, handed back as before
  assert.equal(calls, 2);
  // HTML without the header is spotted too; pictures and pages (not JSON) are never treated this way.
  answer = () => new Response('  <!doctype html><p>blocked</p>', { status: 403 });
  await assert.rejects(http.get('https://b.example/1'), ChallengePageError);
  answer = () => new Response('<html></html>', { status: 403, headers: { 'content-type': 'text/html' } });
  assert.equal((await http.get('https://c.example/1', 'text/html')).status, 403);
});

test('reading a page counts the pages and the download time, apart from the answer time', async () => {
  let t = 0;
  const http = new Http({ fetch: async () => { t += 200; return new Response('<p>page</p>'); }, minGapMs: 0, jitterMs: 0, now: () => t, sleep: async () => {} });
  const url = 'https://a.example/page';
  const res = await http.get(url, 'text/html');
  const real = res.text.bind(res);
  res.text = async () => { t += 9000; return real(); }; // a slow download
  assert.equal(await http.readText(res, url), '<p>page</p>');
  const s = http.stats()['a.example']!;
  assert.equal(s.answerMs, 200);
  assert.equal(s.pageReads, 1);
  assert.equal(s.pageMs, 9000);
});

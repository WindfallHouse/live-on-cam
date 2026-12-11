import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RoomStore } from '../src/main/db.ts';
import { Http, RateLimitedError } from '../src/main/providers/http.ts';
import type { Provider } from '../src/main/providers/types.ts';
import { runRefresh } from '../src/main/refresh.ts';

const HOUR = 3_600_000;
/** An hour ago when the test starts; the lookups answer with this, and rooms start a day earlier. */
const FOUND = Date.now() - HOUR;
const BEFORE = FOUND - 24 * HOUR;
const http = new Http({ fetch: async () => new Response('{}'), minGapMs: 0, jitterMs: 0, sleep: async () => {} });

function setup(names: string[], status: 'offline' | 'live' = 'offline') {
  const store = new RoomStore(':memory:');
  store.add(names.map((username) => ({ provider: 'chaturbate' as const, username })), 0);
  for (const r of store.list()) store.applyResult(r.id, status === 'live' ? { status: 'live', liveSince: BEFORE, liveSinceExact: true } : { status: 'offline', lastOnline: BEFORE }, BEFORE);
  return store;
}

/** A provider whose offline answers ask for a follow-up, with a log of the order of calls. */
function provider(calls: string[], follow: (name: string) => Promise<number | null> = async () => FOUND): Provider {
  return {
    id: 'chaturbate', host: 'chaturbate.com',
    async check(name, ctx) {
      calls.push(`check ${name}${ctx.deferFollowUp ? ' (deferred)' : ''}`);
      return { status: 'offline', lastOnline: null, followUp: true };
    },
    async followUp(name) { calls.push(`follow ${name}`); const found = await follow(name); return found === null ? null : { status: 'offline', lastOnline: found }; },
  };
}

test('last online lookups run after every status is in, and fill in the time', async () => {
  const store = setup(['a_1', 'b_2', 'c_3']);
  const calls: string[] = [];
  const phases: string[] = [];
  const res = await runRefresh({ store, http, providers: { chaturbate: provider(calls) }, onProgress: (p, d, t) => phases.push(`${p} ${d}/${t}`) });
  assert.deepEqual(calls, ['check a_1 (deferred)', 'check b_2 (deferred)', 'check c_3 (deferred)', 'follow a_1', 'follow b_2', 'follow c_3']);
  assert.deepEqual(store.list().map((r) => r.lastOnline), [FOUND, FOUND, FOUND]);
  assert.deepEqual(phases.filter((p) => p.startsWith('last_seen')), ['last_seen 0/3', 'last_seen 1/3', 'last_seen 2/3', 'last_seen 3/3']);
  assert.equal(res.checked, 3);
  assert.equal(res.failed, 0);
  assert.deepEqual(res.timing.phases.map((p) => [p.phase, p.rooms]), [['offline', 3], ['last_seen', 3]]);
});

test('a failed lookup leaves the cam as it was and does not count as a failed check', async () => {
  const store = setup(['a_1']);
  const calls: string[] = [];
  const logs: string[] = [];
  const res = await runRefresh({ store, http, providers: { chaturbate: provider(calls, async () => { throw new TypeError('fetch failed'); }) }, onLog: (_p, text) => logs.push(text) });
  assert.equal(res.failed, 0);
  const room = store.list()[0]!;
  assert.equal(room.checkFailed, false);
  assert.equal(room.status, 'offline');
  assert.equal(room.lastOnline, BEFORE); // kept
  assert.deepEqual(logs, ['Could not read a last online time: Could not reach Chaturbate']);
});

test('a slow-down answer stops the remaining lookups for that site and is reported', async () => {
  const store = setup(['a_1', 'b_2', 'c_3']);
  const calls: string[] = [];
  const outcomes: string[] = [];
  const phases: string[] = [];
  await runRefresh({
    store, http, providers: { chaturbate: provider(calls, async (name) => { if (name === 'b_2') throw new RateLimitedError('chaturbate.com', 60_000); return FOUND; }) },
    onOutcome: (_p, o) => outcomes.push(o.ok ? 'ok' : `failed rate=${o.rateLimited}`),
    onProgress: (p, d, t) => phases.push(`${p} ${d}/${t}`),
  });
  assert.deepEqual(calls.filter((c) => c.startsWith('follow')), ['follow a_1', 'follow b_2']); // none for c_3
  assert.deepEqual(store.list().map((r) => r.lastOnline), [FOUND, BEFORE, BEFORE]);
  assert.ok(outcomes.includes('failed rate=true'));
  assert.equal(phases.at(-1), 'last_seen 3/3'); // the bar still finishes
});

test('a cam that is no longer offline, or a stopped run, gets no lookup', async () => {
  const store = setup(['a_1', 'b_2']);
  const calls: string[] = [];
  const [a] = store.list();
  const p = provider(calls);
  const original = p.check;
  p.check = async (name, ctx) => { const r = await original(name, ctx); if (name === 'b_2') store.applyResult(a!.id, { status: 'live', liveSince: FOUND, liveSinceExact: true }, FOUND); return r; };
  await runRefresh({ store, http, providers: { chaturbate: p } });
  assert.deepEqual(calls.filter((c) => c.startsWith('follow')), ['follow b_2']); // a_1 went live meanwhile
  const store2 = setup(['a_1']);
  const calls2: string[] = [];
  let n = 0;
  const res = await runRefresh({ store: store2, http, providers: { chaturbate: provider(calls2) }, shouldStop: () => ++n > 2 });
  assert.equal(res.stopped, true);
  assert.deepEqual(calls2.filter((c) => c.startsWith('follow')), []);
});

test('providers without a follow-up are checked as before', async () => {
  const store = setup(['a_1']);
  let seen: boolean | undefined;
  const plain: Provider = { id: 'chaturbate', host: 'chaturbate.com', async check(_n, ctx) { seen = ctx.deferFollowUp; return { status: 'offline', lastOnline: 7 }; } };
  const res = await runRefresh({ store, http, providers: { chaturbate: plain } });
  assert.equal(seen, false);
  assert.equal(store.list()[0]?.lastOnline, 7);
  assert.deepEqual(res.timing.phases.map((p) => p.phase), ['offline']);
});

test('a follow-up can report a day-only time or that the account is gone, and both are applied', async () => {
  const store = setup(['day_1', 'gone_2']);
  const p: Provider = {
    id: 'chaturbate', host: 'chaturbate.com',
    async check() { return { status: 'offline', lastOnline: null, followUp: true }; },
    async followUp(name) {
      return name === 'day_1' ? { status: 'offline', lastOnline: FOUND, lastOnlineDayOnly: true } : { status: 'inactive', reason: 'profile_gone', detail: 'Profile no longer available' };
    },
  };
  await runRefresh({ store, http, providers: { chaturbate: p } });
  const [day, gone] = store.list();
  assert.equal(day?.lastOnline, FOUND);
  assert.equal(day?.lastOnlineDayOnly, true);
  assert.equal(gone?.status, 'inactive');
  assert.equal(gone?.inactiveReason, 'profile_gone');
});

// Test helpers. All room names in tests are made up.
import { Http, type FetchFn } from '../src/main/providers/http.ts';

export type Route = { status: number; body?: unknown; headers?: Record<string, string>; bytes?: number };

/** A fake fetch that answers from a URL -> response table and records every call. */
export function fakeHttp(routes: Record<string, Route>, opts: { now?: () => number } = {}) {
  const calls: string[] = [];
  const fetch: FetchFn = async (url) => {
    calls.push(url);
    const r = routes[url];
    if (!r) throw new TypeError('fetch failed');
    const body = r.bytes !== undefined ? new Uint8Array(r.bytes) : typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {});
    return new Response(r.status === 204 ? null : body, { status: r.status, headers: r.headers ?? {} });
  };
  const http = new Http({ fetch, minGapMs: 0, jitterMs: 0, sleep: async () => {}, ...(opts.now ? { now: opts.now } : {}) });
  return { http, calls };
}

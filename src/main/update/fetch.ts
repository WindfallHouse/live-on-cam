// Network side of the update check and download, with the fetch function passed in so tests can fake it.
// Sends no cookies, no identifiers and nothing about the person: a plain GET with a generic agent name.
import { pickUpdate, trustedDownload, RELEASES_API, type UpdateInfo } from './release.ts';

export type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal | undefined; redirect?: 'follow' }) => Promise<{
  ok: boolean; status: number; url: string; headers: { get(name: string): string | null };
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } } | null;
}>;

export const LIMITS = { releaseList: 1_000_000, sums: 65_536, sig: 4_096, dmg: 400_000_000 } as const;

/** The request got no answer at all (no connection, DNS failure, timeout), as opposed to an answer that was an error. */
export class NoConnectionError extends Error {}

export async function fetchBytes(f: Fetch, url: string, max: number, onProgress?: (done: number, total: number | null) => void, signal?: AbortSignal): Promise<Buffer> {
  const res = await f(url, { headers: { 'User-Agent': 'LiveOnCam-update-check', Accept: '*/*' }, signal, redirect: 'follow' })
    .catch((e: unknown) => { throw new NoConnectionError(e instanceof Error ? e.message : String(e)); });
  if (!res.ok) throw new Error(`The server answered ${res.status}.`);
  if (!/^https:\/\/api\.github\.com\//.test(url) && !trustedDownload(res.url)) throw new Error('The download was sent to an address that is not trusted.');
  const declared = Number(res.headers.get('content-length'));
  const total = Number.isFinite(declared) && declared > 0 ? declared : null;
  if (total !== null && total > max) throw new Error('The download is larger than expected.');
  if (!res.body) throw new Error('The server sent nothing.');
  const reader = res.body.getReader();
  const parts: Buffer[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value!.length;
    if (got > max) { await reader.cancel(); throw new Error('The download is larger than expected.'); }
    parts.push(Buffer.from(value!));
    onProgress?.(got, total);
  }
  return Buffer.concat(parts);
}

export type CheckResult = { kind: 'none' } | { kind: 'available'; info: UpdateInfo } | { kind: 'error'; message: string; /** offline: no answer at all; server: an error answer or unusable data. */ reason: 'offline' | 'server' };

export async function checkLatest(f: Fetch, current: string, arch: string, signal?: AbortSignal): Promise<CheckResult> {
  try {
    const bytes = await fetchBytes(f, RELEASES_API, LIMITS.releaseList, undefined, signal);
    const info = pickUpdate(JSON.parse(bytes.toString('utf8')), current, arch);
    return info ? { kind: 'available', info } : { kind: 'none' };
  } catch (e) {
    return { kind: 'error', message: e instanceof Error ? e.message : String(e), reason: e instanceof NoConnectionError ? 'offline' : 'server' };
  }
}

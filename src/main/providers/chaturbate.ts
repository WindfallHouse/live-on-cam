// Chaturbate, using the public room endpoints confirmed in step 0a (docs/feasibility-0a.md).
import type { CheckContext, CheckResult, Provider } from './types.ts';
import { ProviderError } from './types.ts';

const BASE = 'https://chaturbate.com';
/** Size of the "no picture" image Chaturbate serves for rooms that are not live. */
const PLACEHOLDER_THUMB_BYTES = 4280;
/** biocontext times carry no zone; they are UTC-7 all year (matches the old proof of concept and step 0a). */
const BIO_UTC_OFFSET_HOURS = -7;

const PRIVATE_SHOWS: Record<string, string> = {
  private: 'Private show',
  group: 'Group show',
  hidden: 'Hidden show',
  away: 'Away',
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new ProviderError(`Unexpected answer from Chaturbate (HTTP ${res.status}, not JSON)`);
  }
  if (!isRecord(body)) throw new ProviderError(`Unexpected answer from Chaturbate (HTTP ${res.status})`);
  return body;
}

/** Parses "2026-12-03T21:40:24.863" (UTC-7, no zone) to epoch ms. */
export function parseBioTime(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number) as [number, number, number, number, number, number, number];
  return Date.UTC(y, mo - 1, d, h, mi, s) - BIO_UTC_OFFSET_HOURS * 3600 * 1000;
}

/** Maps a refusal (401 or 403 with a detail text) to a room state. */
export function classifyRefusal(status: number, body: Record<string, unknown>): CheckResult {
  const code = typeof body.code === 'string' ? body.code : '';
  const detail = typeof body.detail === 'string' ? body.detail.trim() : '';
  const low = detail.toLowerCase();
  if (code === 'password-required' || low.includes('password')) return { status: 'password', detail: 'Password protected' };
  if (low.includes('region') || low.includes('gender')) return { status: 'inactive', reason: 'blocked', detail: detail || 'Not available in your region or gender' };
  if (low.includes('banned')) return { status: 'inactive', reason: 'banned', detail: detail || 'Banned' };
  if (low.includes('deleted')) return { status: 'inactive', reason: 'deleted', detail: detail || 'Deleted' };
  throw new ProviderError(`Chaturbate refused the cam (HTTP ${status}${detail ? `: ${detail}` : ''})`);
}

async function lastBroadcast(username: string, ctx: CheckContext): Promise<number | null> {
  const res = await ctx.http.get(`${BASE}/api/biocontext/${encodeURIComponent(username)}/`);
  if (res.status !== 200) return null;
  const body = await readJson(res);
  return parseBioTime(body.last_broadcast);
}

/** Rooms whose "last broadcast" time was asked for since the app started (memory only). */
const bioAsked = new Set<number>();

/** For tests: forget which rooms were asked, as at the start of a new app run. */
export function forgetBioAsked(): void {
  bioAsked.clear();
}

export const chaturbate: Provider = {
  id: 'chaturbate',
  host: 'chaturbate.com',

  async check(username, ctx) {
    const res = await ctx.http.get(`${BASE}/api/chatvideocontext/${encodeURIComponent(username)}/`);
    if (res.status === 404) return { status: 'inactive', reason: 'not_found', detail: 'Page not found' };
    const body = await readJson(res);
    if (res.status === 401 || res.status === 403) return classifyRefusal(res.status, body);
    if (res.status !== 200) throw new ProviderError(`Unexpected answer from Chaturbate (HTTP ${res.status})`);

    // The performer's own picture (a signed address that expires, so it is fetched at once when it is new).
    const picture = typeof body.summary_card_image === 'string' && body.summary_card_image.startsWith('https://') ? body.summary_card_image : null;
    const withPicture = (r: CheckResult): CheckResult => (picture ? { ...r, pictureUrl: picture } : r);
    const roomStatus = body.room_status;
    if (typeof roomStatus !== 'string') throw new ProviderError('Unexpected answer from Chaturbate (no room_status)');
    if (roomStatus === 'public') {
      const start = typeof body.start_timestamp === 'number' && body.start_timestamp > 0 ? body.start_timestamp * 1000 : null;
      return withPicture({ status: 'live', liveSince: start, liveSinceExact: start !== null });
    }
    if (roomStatus === 'password protected') return withPicture({ status: 'password', detail: 'Password protected' });
    const show = PRIVATE_SHOWS[roomStatus];
    if (show) return withPicture({ status: 'private', detail: show });
    if (roomStatus === 'offline') {
      // The bio call is a second request, so only make it when "last online" is unknown or just changed, once for each room
      // after the app starts (a broadcast may have come and gone while it was closed), and when the owner asks for everything.
      const prev = ctx.previous;
      const needBio = prev.lastOnline === null || prev.status === 'live' || prev.status === 'private' || prev.status === 'not_checked'
        || !bioAsked.has(prev.id) || ctx.forced === true;
      // When the refresh asked for it, the lookup waits until every status is in (see followUp below).
      if (needBio && ctx.deferFollowUp === true) return withPicture({ status: 'offline', lastOnline: null, followUp: true });
      if (needBio) bioAsked.add(prev.id);
      return withPicture({ status: 'offline', lastOnline: needBio ? await lastBroadcast(username, ctx) : null });
    }
    throw new ProviderError(`Unexpected answer from Chaturbate (room_status "${roomStatus}")`);
  },

  async followUp(username, ctx) {
    const found = await lastBroadcast(username, ctx);
    bioAsked.add(ctx.previous.id); // only once the lookup worked: a failed one is tried again next run
    return found === null ? null : { status: 'offline', lastOnline: found };
  },

  thumbnailUrl(username) {
    return `https://thumb.live.mmcdn.com/ri/${encodeURIComponent(username)}.jpg`;
  },

  // Image server sends cache-control max-age=15 (probe run 1).
  thumbMinIntervalMs: 15_000,
  thumbEveryMs: 30_000,

  isPlaceholderThumb(bytes) {
    return bytes.length === PLACEHOLDER_THUMB_BYTES;
  },
};

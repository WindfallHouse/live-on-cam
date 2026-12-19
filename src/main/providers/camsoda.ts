// CamSoda, through its affiliate feed: one request returns every model online now, so one request per refresh covers
// every CamSoda room. The feed's own rule is that it changes once a minute, so it is never asked more often than that;
// every room checked within the minute reads the same copy, and a failed request is not repeated within the minute either.
// The request carries the affiliate id that ships with the app; it is never put in an error, a log line or the database.
import { pictureAllowed } from '../picturehosts.ts';
import type { CheckContext, CheckResult, Provider } from './types.ts';
import { ProviderError } from './types.ts';

const FEED = 'https://feed.camsoda.com/api/v1/browse/online_embed';
/** The feed changes once a minute, and asking more often is against the program's rule. */
export const FEED_MIN_GAP_MS = 60_000;
/** A preview address older than this is not offered (the feed renews its pictures within minutes). */
export const THUMB_MAX_AGE_MS = 10 * 60_000;
/** The answer is about 1.8 MB for 1,500 models; far more than that is not a feed answer. */
const MAX_FEED_BYTES = 40 * 1024 * 1024;
/** The time limit for the feed request, body included: 1.8 MB can take well over the usual 15 seconds on a slow line. */
export const FEED_TIMEOUT_MS = 90_000;

/** What the app keeps of a model entry: nothing else (the entries also carry links with the affiliate id). */
export interface FeedEntry { username: string; userId: string | null; status: string; thumb: string | null; clip: string | null }

interface Copy { at: number; byName: Map<string, FeedEntry>; byId: Map<string, FeedEntry> }

/** Reads the feed answer. Throws ProviderError for anything that is not the model list. */
export function parseFeed(text: string): FeedEntry[] {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new ProviderError('Unexpected answer from CamSoda (not JSON)'); }
  const results = data && typeof data === 'object' && !Array.isArray(data) ? (data as { results?: unknown }).results : undefined;
  if (!Array.isArray(results)) throw new ProviderError('Unexpected answer from CamSoda (no model list)');
  const out: FeedEntry[] = [];
  for (const r of results) {
    if (!r || typeof r !== 'object') continue;
    const e = r as Record<string, unknown>;
    if (typeof e.username !== 'string' || !e.username || typeof e.status !== 'string') continue;
    const id = typeof e.user_id === 'number' || (typeof e.user_id === 'string' && e.user_id) ? String(e.user_id) : null;
    const thumb = typeof e.thumb === 'string' && e.thumb ? (e.thumb.startsWith('//') ? `https:${e.thumb}` : e.thumb) : null;
    const clip = typeof e.vthumb === 'string' && e.vthumb ? (e.vthumb.startsWith('//') ? `https:${e.vthumb}` : e.vthumb) : null;
    out.push({ username: e.username, userId: id, status: e.status, thumb, clip });
  }
  return out;
}

/** One model entry, or none, to a room state. A room that is not in the list is offline (or not a CamSoda name). */
export function resultFor(entry: FeedEntry | undefined, username: string): CheckResult {
  if (!entry) return { status: 'offline', lastOnline: null };
  const extra = {
    ...(entry.userId ? { providerId: entry.userId } : {}),
    ...(entry.username.toLowerCase() !== username.toLowerCase() ? { currentName: entry.username } : {}),
  };
  switch (entry.status) {
    case 'online': return { status: 'live', liveSince: null, liveSinceExact: false, ...extra };
    case 'private': return { status: 'private', detail: 'Private show', ...extra };
    // Not described by CamSoda; a show that is not open to everyone is the closest of our states.
    case 'limited': return { status: 'private', detail: 'Limited show', ...extra };
    default: throw new ProviderError(`Unexpected answer from CamSoda (status "${entry.status.slice(0, 20)}")`);
  }
}

/**
 * The room's entry. A room that already has its CamSoda id is found by that id, so a name taken over by another model
 * after a rename is never mistaken for it; the name is used only for a room without an id yet. A room with an id that
 * is not in the list is offline, even if its old name is (that name now belongs to someone else).
 */
function lookup(c: Copy, username: string, providerId: string | null): FeedEntry | undefined {
  if (providerId) return c.byId.get(providerId);
  return c.byName.get(username.toLowerCase());
}

export interface CamsodaProvider extends Provider { /** For tests: forget the copy. */ reset(): void }

export function createCamsoda(o: { now?: () => number } = {}): CamsodaProvider {
  const clock = o.now ?? Date.now;
  let copy: Copy | null = null;
  let failure: { at: number; err: unknown } | null = null;
  let pending: Promise<Copy> | null = null;

  async function load(ctx: CheckContext): Promise<Copy> {
    const id = ctx.keys?.id;
    if (!id) throw new ProviderError('This build has no CamSoda key');
    const started = ctx.now;
    try {
      const url = `${FEED}?id=${encodeURIComponent(id)}`;
      const res = await ctx.http.get(url, 'application/json', {}, FEED_TIMEOUT_MS);
      if (res.status !== 200) { await res.body?.cancel(); throw new ProviderError(`Unexpected answer from CamSoda (HTTP ${res.status})`); }
      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > MAX_FEED_BYTES) { await res.body?.cancel(); throw new ProviderError('Unexpected answer from CamSoda (too large)'); }
      const text = await ctx.http.readText(res, url);
      if (text.length > MAX_FEED_BYTES) throw new ProviderError('Unexpected answer from CamSoda (too large)');
      const entries = parseFeed(text);
      const next: Copy = { at: started, byName: new Map(), byId: new Map() };
      for (const e of entries) {
        next.byName.set(e.username.toLowerCase(), e);
        if (e.userId) next.byId.set(e.userId, e);
      }
      copy = next;
      failure = null;
      return next;
    } catch (err) {
      failure = { at: started, err };
      throw err;
    }
  }

  async function feed(ctx: CheckContext): Promise<Copy> {
    if (copy && ctx.now - copy.at < FEED_MIN_GAP_MS) return copy;
    if (failure && ctx.now - failure.at < FEED_MIN_GAP_MS) throw failure.err;
    pending ??= load(ctx).finally(() => { pending = null; });
    return pending;
  }

  return {
    id: 'camsoda',
    host: 'feed.camsoda.com',
    // The feed's picture is renewed within minutes; the address comes from the latest copy of the feed.
    thumbEveryMs: 60_000,
    thumbMinIntervalMs: 30_000,

    async check(username, ctx) {
      const c = await feed(ctx);
      return resultFor(lookup(c, username, ctx.previous.providerId), username);
    },

    thumbnailUrl(username, providerId) {
      if (!copy || clock() - copy.at > THUMB_MAX_AGE_MS) return null;
      const entry = lookup(copy, username, providerId);
      // The address comes from outside data: only a plain https address on CamSoda's picture host is used.
      return entry?.thumb && pictureAllowed('camsoda', entry.thumb).ok ? entry.thumb : null;
    },

    // The 10-second looping clip from the same copy of the feed, from the same kind of host check as the thumbnail.
    clipUrl(username, providerId) {
      if (!copy || clock() - copy.at > THUMB_MAX_AGE_MS) return null;
      const entry = lookup(copy, username, providerId);
      return entry?.clip && pictureAllowed('camsoda', entry.clip).ok ? entry.clip : null;
    },

    isProfilePhotoUrl: () => false,

    reset() { copy = null; failure = null; pending = null; },
  };
}

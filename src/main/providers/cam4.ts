// CAM4, using the public profile endpoint confirmed in step 0a (docs/feasibility-0a.md).
// It answers live, offline or not found. It has no private, password or region states.
import type { Provider } from './types.ts';
import { ProviderError } from './types.ts';

const BASE = 'https://www.cam4.com';

export const cam4: Provider = {
  id: 'cam4',
  host: 'www.cam4.com',

  async check(username, ctx) {
    const res = await ctx.http.get(`${BASE}/rest/v1.0/profile/${encodeURIComponent(username)}/info`);
    if (res.status === 404) return { status: 'inactive', reason: 'not_found', detail: 'Page not found' };
    if (res.status !== 200) throw new ProviderError(`Unexpected answer from CAM4 (HTTP ${res.status})`);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new ProviderError('Unexpected answer from CAM4 (not JSON)');
    }
    if (typeof body !== 'object' || body === null || typeof (body as { online?: unknown }).online !== 'boolean') {
      throw new ProviderError('Unexpected answer from CAM4 (no online field)');
    }
    const { online, lastBroadcast, avatarUrl } = body as { online: boolean; lastBroadcast?: unknown; avatarUrl?: unknown };
    // The performer's own avatar; CAM4's stock "no picture" images live under /defaults/ and are not saved.
    const picture = typeof avatarUrl === 'string' && avatarUrl.startsWith('https://') && !avatarUrl.includes('/defaults/') ? { pictureUrl: avatarUrl } : {};
    // lastBroadcast is when the room last went online (epoch ms).
    const wentOnline = typeof lastBroadcast === 'number' && lastBroadcast > 0 ? lastBroadcast : null;
    if (online) return { status: 'live', liveSince: wentOnline, liveSinceExact: wentOnline !== null, ...picture };
    // Offline: if we saw it online last time, "last online" is about now (the store fills that in).
    // Otherwise the last start time is the best lower bound CAM4 gives.
    const prev = ctx.previous.status;
    return { status: 'offline', lastOnline: prev === 'live' || prev === 'private' ? null : wentOnline, ...picture };
  },

  // Confirmed in probe run 4: live rooms return a JPEG (about 18 KB, refreshed every 60 s).
  // Image server sends cache-control max-age=60 (probe run 4).
  thumbMinIntervalMs: 60_000,
  thumbEveryMs: 60_000,

  thumbnailUrl(username) {
    return `https://snapshots.xcdnpro.com/thumbnails/${encodeURIComponent(username)}`;
  },
};

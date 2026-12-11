// MyFreeCams provider: looks rooms up over one shared guest connection (see client.ts).
import type { CheckContext, CheckResult, Provider } from '../types.ts';
import { ProviderError } from '../types.ts';
import { MfcClient, MfcUnavailableError } from './client.ts';
import { resultFromVideoState } from './protocol.ts';
import { type Fingerprint, matchesFingerprint } from '../../thumbs.ts';

/**
 * MFC's fixed "no picture" images (MFC checks 2026-12-04): each came back byte-identical for different performers,
 * so none is a real picture. The first is the generic one, the second "My webcam is not currently broadcasting".
 */
export const MFC_PLACEHOLDERS: readonly Fingerprint[] = [
  { bytes: 100_985, sha1: '0d5926ff7d' },
  { bytes: 15_846, sha1: '20d1142c44' },
  { bytes: 18_250, sha1: '5016d4fe6f' },
  { bytes: 24_434, sha1: '24cea3acdb' },
  { bytes: 23_026, sha1: 'b5f57b8c56' },
  { bytes: 20_426, sha1: '400e7cc080' },
];

const DAY = 24 * 60 * 60 * 1000;
/** Profile pages are read at most this often per room (and once per app start); the finding is reused in between. */
export const PROFILE_EVERY_MS = DAY;

/** What a public profile page says. */
export type ProfileFinding =
  | { kind: 'day'; day: number }
  /** MFC shows its generic profiles page instead of hers: the account is closed or hidden (her room link goes to the home page). */
  | { kind: 'gone' }
  /** Nothing usable (an error, or a page we do not recognise). */
  | { kind: 'none' };

/**
 * Reads a profile page. A normal page is titled "<Name>'s Homepage on MyFreeCams.com" and holds the last broadcast
 * as a Unix time in a data attribute (start of the day, US Pacific), shown with a script. A closed account gets the
 * site's generic "Profiles.MyFreeCams - Profiles for models and members" page with no date (MFC check 2026-12-05).
 */
export function readProfile(html: string, now: number): ProfileFinding {
  const title = html.match(/<title[^>]*>([^<]*)</i)?.[1]?.trim() ?? '';
  if (!html.includes('unix_last_broadcast_value') && /^Profiles\.MyFreeCams\b/i.test(title)) return { kind: 'gone' };
  const tag = html.match(/<[^>]*id="unix_last_broadcast_value"[^>]*>/i)?.[0];
  const secs = Number(tag?.match(/data-mfc-unix-time="(\d+)"/i)?.[1]);
  if (!Number.isFinite(secs) || secs <= 0) return { kind: 'none' };
  const ms = secs * 1000;
  // Before MFC existed, or more than a day ahead, means a broken page, not a date.
  if (ms < Date.UTC(2004, 0, 1) || ms > now + DAY) return { kind: 'none' };
  return { kind: 'day', day: ms };
}

/** The performer's profile photo, used on a live card when her live picture cannot be fetched. MFC serves it openly. */
export function avatarUrl(uid: number): string {
  return `https://img.mfcimg.com/photos2/${String(uid).slice(0, 3)}/${uid}/avatar.300x300.jpg`;
}

/**
 * Live picture (MFC checks 2026-12-04): snap.mfcimg.com/snapimg/<picture server>/320x240/mfc_<id>, where the picture
 * server is named for her video server in MFC's server list (1693 -> "video993"). Answers are not cached by MFC.
 */
export function snapUrl(server: number, uid: number): string {
  return `https://snap.mfcimg.com/snapimg/${server}/320x240/mfc_${uid}`;
}

/** What a profile page finding says about an offline room: her last broadcast day, or that the account is gone. */
function fromProfile(found: ProfileFinding): CheckResult | null {
  if (found.kind === 'day') return { status: 'offline', lastOnline: found.day, lastOnlineDayOnly: true };
  if (found.kind === 'gone') return { status: 'inactive', reason: 'profile_gone', detail: 'Profile no longer available on MyFreeCams' };
  return null;
}

export function createMfcProvider(client: MfcClient): Provider {
  /** Room id to its last profile finding this session; a page is read at most once a day per room. */
  const profiles = new Map<number, { at: number; finding: ProfileFinding }>();

  /** What the profile page said earlier today, when it need not be read again. */
  function cachedProfile(ctx: CheckContext): ProfileFinding | null {
    const cached = profiles.get(ctx.previous.id);
    // Once a day per room, but not on Refresh All Rooms Now; the cache is in memory, so a restart asks again too.
    return cached && ctx.forced !== true && ctx.now - cached.at < PROFILE_EVERY_MS ? cached.finding : null;
  }

  async function profile(username: string, ctx: CheckContext): Promise<ProfileFinding> {
    const cached = cachedProfile(ctx);
    if (cached) return cached;
    let finding: ProfileFinding = { kind: 'none' };
    try {
      const url = `https://profiles.myfreecams.com/${encodeURIComponent(username)}`;
      const res = await ctx.http.get(url, 'text/html');
      if (res.status === 200) finding = readProfile(await ctx.http.readText(res, url), ctx.now);
      else await res.body?.cancel();
    } catch {
      // the page is an extra; its failure never fails the check
    }
    profiles.set(ctx.previous.id, { at: ctx.now, finding });
    return finding;
  }

  return {
    id: 'myfreecams',
    host: 'myfreecams.com',

    // MFC marks live pictures as not cacheable; one every 15 s at most, like Chaturbate's.
    thumbMinIntervalMs: 15_000,
    thumbEveryMs: 30_000,

    thumbnailUrl(_username, providerId) {
      const uid = Number(providerId);
      if (!(uid > 0)) return null;
      const camserv = client.camserv.get(uid);
      const server = camserv ? client.snapServer(camserv) : null;
      return server ? snapUrl(server, uid) : avatarUrl(uid);
    },

    isProfilePhotoUrl(url) {
      return url.startsWith('https://img.mfcimg.com/photos2/');
    },

    isPlaceholderThumb(bytes) {
      return matchesFingerprint(bytes, MFC_PLACEHOLDERS);
    },

    async check(username, ctx): Promise<CheckResult> {
      const known = ctx.previous.providerId ? Number(ctx.previous.providerId) : 0;
      let info;
      try {
        // The numeric id survives renames, so it is asked first when known.
        info = known > 0 ? await client.lookup(known) : null;
        info ??= await client.lookup(username);
      } catch (err) {
        throw err instanceof MfcUnavailableError ? new ProviderError(err.message) : err;
      }
      if (!info) return { status: 'inactive', reason: 'not_found', detail: 'Not found on MyFreeCams' };
      if (info.vs === null) throw new ProviderError('Unexpected answer from MyFreeCams (no status)');
      let result = resultFromVideoState(info.vs, ctx.now);
      // Offline with no time: the profile page knows the day she last broadcast, or shows the account is gone.
      let followUp = false;
      if (result.status === 'offline' && result.lastOnline === null) {
        // The page is a slow download, so a refresh asks for it after every status is in (followUp below); a page read
        // earlier today is used at once.
        const cached = cachedProfile(ctx);
        if (!cached && ctx.deferFollowUp === true) followUp = true;
        else {
          const found = cached ?? await profile(info.name ?? username, ctx);
          result = fromProfile(found) ?? result;
        }
      }
      return { ...result, providerId: String(info.uid), ...(info.name ? { currentName: info.name } : {}), pictureUrl: avatarUrl(info.uid), ...(followUp ? { followUp: true } : {}) };
    },

    async followUp(username, ctx) {
      return fromProfile(await profile(username, ctx));
    },
  };
}

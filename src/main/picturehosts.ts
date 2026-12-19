// Which addresses a site may name for a performer's own picture. A check answer from a site is data from outside: it
// could name any address, and fetching it shows this Mac's IP address and the time to whoever runs that host.
// So a picture address is fetched only when it is https, plain (no
// login part, no port, not an IP number) and on a host that belongs to the site it came from.
import type { ProviderId } from '../shared/types.ts';

/**
 * Host name endings each site's pictures may come from. A host matches when it is one of these or a sub-domain of one.
 * Only sites that name a picture address in a check answer are listed; a site not listed gets no saved pictures until it
 * is. If a real picture host is missing here, the app notes the refused host in its event log (see the log, "Picture
 * not saved"), and it is added after checking whose host it is.
 */
export const PICTURE_HOSTS: Partial<Record<ProviderId, readonly string[]>> = {
  chaturbate: ['chaturbate.com', 'mmcdn.com', 'highwebmedia.com'],
  cam4: ['cam4.com', 'xcdnpro.com'],
  myfreecams: ['myfreecams.com', 'mfcimg.com'],
  // The hosts named by CamSoda's own affiliate feed for every model: `thumb` (a still) and `vthumb` (a short looping clip).
  // Listed as those two hosts, not the whole domain.
  camsoda: ['media.livemediahost.com', 'public-media.livemediahost.com'],
};

export type PictureCheck = { ok: true } | { ok: false; host: string | null };

/** The lowercase host of a plain https picture address, or null for anything else. */
export function plainHttpsHost(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || u.username !== '' || u.password !== '' || u.port !== '') return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  // A name with at least one dot and no colon or all-number ending: not an IP number, not "localhost", not a bare name.
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) return null;
  if (/^\d+(\.\d+)*$/.test(host) || /\.\d+$/.test(host)) return null;
  return host;
}

export function pictureAllowed(provider: ProviderId, url: string): PictureCheck {
  const host = plainHttpsHost(url);
  if (host === null) return { ok: false, host: null };
  const ok = (PICTURE_HOSTS[provider] ?? []).some((s) => host === s || host.endsWith(`.${s}`));
  return ok ? { ok: true } : { ok: false, host };
}

/**
 * Whether the address a picture or clip was finally read from is acceptable, after any redirects. Not redirected (or the
 * fetch reports no final address): yes. Redirected: the final address must be plain HTTPS and either on the host first
 * asked, or on one of the site's own picture hosts. A redirect must not carry a fetch somewhere the first check refused.
 */
export function finalUrlAllowed(provider: ProviderId, requested: string, finalUrl: string): boolean {
  if (!finalUrl || finalUrl === requested) return true;
  const host = plainHttpsHost(finalUrl);
  if (host === null) return false;
  return host === plainHttpsHost(requested) || pictureAllowed(provider, finalUrl).ok;
}

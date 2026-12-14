// Reads the GitHub "latest releases" answer and decides whether there is a newer version to offer.
// Pure. Only a published, non-draft release of this app with the three expected files counts.
// A stable app (1.2.3) is offered stable releases only. A beta app (1.2.3-beta.1) is also offered newer betas, which
// GitHub marks as pre-releases (the release workflow sets that flag for any tag with a dash), and the stable release
// that follows them; once on a stable version it stays on stable releases.
import { isNewer, parseVersion } from '../../shared/version.ts';

export const RELEASES_API = 'https://api.github.com/repos/WindfallHouse/live-on-cam/releases?per_page=10';
export const SUMS_NAME = 'SHA256SUMS';
export const SIG_NAME = 'SHA256SUMS.sig';
const ALLOWED_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'];

export interface UpdateInfo {
  version: string;
  notesUrl: string;
  dmgName: string;
  dmgUrl: string;
  sumsUrl: string;
  sigUrl: string;
}

interface RawAsset { name?: unknown; browser_download_url?: unknown }
interface RawRelease { tag_name?: unknown; draft?: unknown; prerelease?: unknown; html_url?: unknown; assets?: unknown }

/** Downloads only come from GitHub over https, and only from this app's own repository path. */
export function trustedDownload(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && ALLOWED_HOSTS.includes(u.hostname) && (u.hostname !== 'github.com' || u.pathname.startsWith('/WindfallHouse/live-on-cam/releases/download/'));
  } catch { return false; }
}

export function dmgNameFor(version: string, arch: string): string { return `LiveOnCam-${version}-${arch}.dmg`; }

export function pickUpdate(raw: unknown, current: string, arch: string): UpdateInfo | null {
  if (!Array.isArray(raw)) return null;
  const cur = parseVersion(current);
  if (!cur) return null;
  let best: UpdateInfo | null = null;
  for (const r of raw as RawRelease[]) {
    if (typeof r !== 'object' || r === null || r.draft === true || typeof r.tag_name !== 'string') continue;
    if (r.prerelease === true && cur.pre.length === 0) continue; // GitHub's pre-release flag: offered to a beta app only
    if (!/^v\d/.test(r.tag_name)) continue;
    const v = parseVersion(r.tag_name);
    if (!v) continue;
    if (v.pre.length > 0 && cur.pre.length === 0) continue; // a stable app is offered stable releases only
    const version = r.tag_name.slice(1);
    if (!isNewer(version, current)) continue;
    if (best !== null && !isNewer(version, best.version)) continue;
    const assets = Array.isArray(r.assets) ? (r.assets as RawAsset[]) : [];
    const find = (name: string): string | null => {
      const a = assets.find((x) => x.name === name);
      return a && typeof a.browser_download_url === 'string' && trustedDownload(a.browser_download_url) ? a.browser_download_url : null;
    };
    const dmgName = dmgNameFor(version, arch);
    const dmgUrl = find(dmgName), sumsUrl = find(SUMS_NAME), sigUrl = find(SIG_NAME);
    if (!dmgUrl || !sumsUrl || !sigUrl) continue;
    const notes = typeof r.html_url === 'string' && r.html_url.startsWith('https://github.com/WindfallHouse/live-on-cam/') ? r.html_url : 'https://github.com/WindfallHouse/live-on-cam/releases';
    best = { version, notesUrl: notes, dmgName, dmgUrl, sumsUrl, sigUrl };
  }
  return best;
}

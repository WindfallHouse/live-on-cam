import type { ProviderId } from '../shared/types.ts';

export interface ParsedRoom {
  provider: ProviderId;
  username: string;
}

const HOSTS: Array<[RegExp, ProviderId]> = [
  [/(^|\.)chaturbate\.com$/, 'chaturbate'],
  [/(^|\.)cam4\.com$/, 'cam4'],
  [/(^|\.)stripchat\.com$/, 'stripchat'],
  [/(^|\.)camsoda\.com$/, 'camsoda'],
  [/(^|\.)bongacams\.com$/, 'bongacams'],
  [/(^|\.)livejasmin\.com$/, 'livejasmin'],
  [/(^|\.)myfreecams\.com$/, 'myfreecams'],
];

// Usernames on all supported sites are letters, digits, underscore, dash and dot.
const USERNAME = /^[A-Za-z0-9_.-]{1,64}$/;

/** True for a name that could be a room name: letters, digits, underscore, dot, hyphen, up to 64. */
export function isValidUsername(name: string): boolean {
  return USERNAME.test(name);
}

/** First path segments that are site pages, not rooms. */
const NOT_ROOMS = new Set(['', 'api', 'tag', 'tags', 'login', 'signup', 'affiliates', 'p', 'in', 'b', 'accounts', 'girls', 'boys', 'couples', 'trans', 'search']);

/** CamSoda site pages that are not rooms (first path segment). */
const CAMSODA_PAGES = new Set(['men', 'models', 'categories', 'voyeur-cams', 'enter.php', 'promos', 'free-cams']);

/**
 * Turns one line of a room list into a room, or null if the line is not a room link.
 * Accepts lines like "https://chaturbate.com/name/  # note" or "https://www.cam4.com/name | 2 days ago".
 */
export function parseRoomLine(line: string): ParsedRoom | null {
  const text = line.trim();
  if (!text || text.startsWith('#')) return null;
  const first = text.split(/\s+/)[0] ?? '';
  let url: URL;
  try {
    url = new URL(first.includes('://') ? first : `https://${first}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  const match = HOSTS.find(([re]) => re.test(host));
  if (!match) return null;
  const provider = match[1];
  const parts = url.pathname.split('/').filter(Boolean);
  // MyFreeCams profiles look like profiles.myfreecams.com/<name>; LiveJasmin like /en/chat/<name>.
  let candidate = parts[0] ?? '';
  if (provider === 'livejasmin') candidate = parts[parts.length - 1] ?? '';
  // CAM4 profile links look like www.cam4.com/u/<name>; the first segment "u" is not the room (owner's clean-Mac test, 2026-12-16).
  if (provider === 'cam4' && candidate.toLowerCase() === 'u') candidate = parts[1] ?? '';
  // MyFreeCams rooms are www.myfreecams.com/#Name; profiles.myfreecams.com/Name also works.
  if (provider === 'myfreecams' && url.hash.length > 1) candidate = decodeURIComponent(url.hash.slice(1)).split(/[/?&]/)[0] ?? '';
  // CamSoda also links rooms as www.camsoda.com/free-cams/<name>, and has site pages that are not rooms.
  if (provider === 'camsoda' && candidate.toLowerCase() === 'free-cams') candidate = parts[1] ?? '';
  if (provider === 'camsoda' && CAMSODA_PAGES.has(candidate.toLowerCase())) return null;
  if (NOT_ROOMS.has(candidate.toLowerCase()) || !USERNAME.test(candidate)) return null;
  return { provider, username: candidate };
}

/** A cam read from a cam list file: the room, and whether the line marks it a favorite. */
export interface ParsedCam extends ParsedRoom {
  favorite: boolean;
}

/** The word after a link that marks a favorite in a cam list file. */
export const FAVORITE_WORD = 'favorite';

/**
 * Reads one line of a cam list file: the link first, then optional words. The word "favorite" (any letter case)
 * marks a favorite; other words are ignored so later markers can be added without breaking this one.
 */
export function parseCamLine(line: string): ParsedCam | null {
  const room = parseRoomLine(line);
  if (!room) return null;
  const words = line.trim().split(/\s+/).slice(1);
  return { ...room, favorite: words.some((w) => w.toLowerCase() === FAVORITE_WORD) };
}

/** The text of a cam list file: two comment lines, then one link per line, favorites marked, sorted by site then name. */
export function formatCamList(cams: Array<ParsedRoom & { favorite: boolean }>, date: string, appName: string): string {
  const sorted = [...cams].sort((a, b) => a.provider.localeCompare(b.provider) || a.username.localeCompare(b.username, undefined, { sensitivity: 'base' }));
  const favorites = sorted.filter((c) => c.favorite).length;
  return [
    `# ${appName} cam list: ${sorted.length} cam${sorted.length === 1 ? '' : 's'}, ${favorites} favorite${favorites === 1 ? '' : 's'}. Exported ${date}.`,
    `# The word "${FAVORITE_WORD}" after a link marks a favorite. Import keeps it.`,
    ...sorted.map((c) => roomUrl(c.provider, c.username) + (c.favorite ? ` ${FAVORITE_WORD}` : '')),
  ].join('\n') + '\n';
}

/** Why a pasted token is not a room: a link to a site we do not support, or not a room link at all. */
export function classifyNonRoom(token: string): 'not_supported' | 'not_a_room' {
  return /^(https?:\/\/)?[\w-]+(\.[\w-]+)+\/[^\s]+/i.test(token) && !parseRoomLine(token) && !isSupportedHost(token) ? 'not_supported' : 'not_a_room';
}

function isSupportedHost(token: string): boolean {
  try {
    const host = new URL(token.includes('://') ? token : `https://${token}`).hostname.toLowerCase();
    return HOSTS.some(([re]) => re.test(host));
  } catch {
    return false;
  }
}

/** The public room page for a provider and username. Built here, never taken from the UI. */
export function roomUrl(provider: ProviderId, username: string): string {
  const u = encodeURIComponent(username);
  switch (provider) {
    case 'chaturbate': return `https://chaturbate.com/${u}/`;
    case 'cam4': return `https://www.cam4.com/${u}`;
    case 'stripchat': return `https://stripchat.com/${u}`;
    case 'camsoda': return `https://www.camsoda.com/${u}`;
    case 'bongacams': return `https://bongacams.com/${u}`;
    case 'livejasmin': return `https://www.livejasmin.com/en/chat/${u}`;
    case 'myfreecams': return `https://www.myfreecams.com/#${u}`;
  }
}

/** Campaign label sent with affiliate links when the build's keys do not name one. Only for the authors' own stats. */
export const DEFAULT_CAMPAIGN = 'liveoncam';

/** The site keys a link may use: the same shape the build bundles (site, then field, then text). */
export type LinkKeys = Partial<Record<ProviderId, Record<string, string>>>;

/**
 * The address to open when a card is clicked: the room page, with the authors' affiliate code where the build has one for
 * the site (CamSoda so far). Built here in the main process only, so the code never reaches the page. Never used for the
 * exported cam list or anything shown to the person, which stay the plain room page (`roomUrl`).
 */
export function openUrl(provider: ProviderId, username: string, keys: LinkKeys = {}): string {
  const base = roomUrl(provider, username);
  if (provider !== 'camsoda') return base;
  const id = keys.camsoda?.id;
  if (!id) return base;
  const campaign = keys.camsoda?.cmp;
  const u = new URL(base);
  u.searchParams.set('id', id);
  u.searchParams.set('type', 'REV');
  u.searchParams.set('cmp', campaign && /^[A-Za-z0-9_-]{1,40}$/.test(campaign) ? campaign : DEFAULT_CAMPAIGN);
  return u.toString();
}

/** Sites whose links can carry an affiliate code (the builder in `openUrl`). */
export const AFFILIATE_LINK_SITES: readonly ProviderId[] = ['camsoda'];

/** The sites this build really adds the code to: those with a program above and a key bundled. Names only; never the code. */
export function affiliateSites(keys: LinkKeys = {}): ProviderId[] {
  return AFFILIATE_LINK_SITES.filter((p) => !!keys[p]?.id);
}

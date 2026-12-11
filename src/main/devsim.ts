// Developer tools: pretend a condition exists, so its banner can be seen and tested.
// Pure and in memory only: nothing here touches the real list, the saved file or any site.
import type { Banner, SimKind } from '../shared/types.ts';
import type { BannerInput } from './banners.ts';
import type { SiteInfo } from './health.ts';

export const SIM_LABELS: Record<SimKind, string> = {
  no_internet: 'no internet',
  rate_limited: 'a site rate limiting',
  site_down: 'a site not responding',
  unexpected_data: 'a site sending unexpected data',
  data_folder: 'the data folder unavailable',
  key_missing: 'a site key missing',
  key_rejected: 'a site refusing its key',
};

export function parseSim(v: unknown): SimKind | null {
  return typeof v === 'string' && Object.hasOwn(SIM_LABELS, v) ? (v as SimKind) : null;
}

/** The site used for the pretend site problems. */
const SIM_SITE = 'chaturbate' as const;
/** The site used for the pretend key problems. No supported site needs a key yet. */
export const SIM_KEY_SITE = 'livejasmin' as const;

/** The input with the pretend condition added. The original is not changed. */
export function applySimulation(kind: SimKind | null, input: BannerInput): BannerInput {
  if (kind === null) return input;
  if (kind === 'no_internet') return { ...input, online: false };
  if (kind === 'key_missing' || kind === 'key_rejected') {
    return { ...input, keys: [...(input.keys ?? []).filter((k) => k.provider !== SIM_KEY_SITE), { provider: SIM_KEY_SITE, status: kind === 'key_missing' ? 'missing' : 'rejected', rooms: 3 }] };
  }
  if (kind === 'data_folder') return { ...input, saveError: 'Simulated: the data folder is not available.' };
  const base: SiteInfo = input.sites.find((s) => s.provider === SIM_SITE)
    ?? { provider: SIM_SITE, rooms: 0, lastOk: null, lastFail: null, lastError: null, failStreak: 0, lastKind: null, rateLimitedAt: null };
  const sim: SiteInfo = kind === 'rate_limited'
    ? { ...base, rateLimitedAt: input.now - 60_000 }
    : { ...base, failStreak: 3, lastFail: input.now, lastKind: kind === 'site_down' ? 'network' : 'unexpected', lastError: 'Simulated' };
  return { ...input, sites: [...input.sites.filter((s) => s.provider !== SIM_SITE), sim] };
}

/** The id of the real banner that a pretend condition raises. */
const SIM_IDS: Record<SimKind, string> = {
  no_internet: 'no-internet', rate_limited: `rate:${SIM_SITE}`, site_down: `down:${SIM_SITE}`,
  unexpected_data: `format:${SIM_SITE}`, data_folder: 'data-folder',
  key_missing: `key-missing:${SIM_KEY_SITE}`, key_rejected: `key-rejected:${SIM_KEY_SITE}`,
};
export function simulatedId(kind: SimKind): string { return SIM_IDS[kind]; }

/** The pretend condition's banner is the real one, with "Simulation:" in front, so it cannot be mistaken for a real problem. */
export function labelSimulated(banners: Banner[], kind: SimKind | null): Banner[] {
  if (kind === null) return banners;
  const id = SIM_IDS[kind];
  return banners.map((b) => (b.id === id ? { ...b, text: `Simulation: ${b.text}` } : b));
}

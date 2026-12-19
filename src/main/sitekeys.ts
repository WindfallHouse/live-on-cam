// Site keys that ship inside the app (an affiliate id, for example), so people never have to enter one.
// The build passes them in for the main process only; they are never in the repository, never in the page or preload,
// and they are blanked out of diagnostics. Anyone can read a key out of a shipped app, so only keys whose program
// allows that, and that can be revoked, are bundled.
import { PROVIDERS, type ProviderId } from '../shared/types.ts';
import { cleanKeyValue } from '../shared/keys.ts';

export type SiteKeys = Partial<Record<ProviderId, Record<string, string>>>;

/** Reads the keys the build passed in. Anything that is not a plain map of sites to short text fields is dropped. */
export function parseSiteKeys(text: string): SiteKeys {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return {}; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: SiteKeys = {};
  for (const [site, fields] of Object.entries(raw as Record<string, unknown>)) {
    if (!(PROVIDERS as readonly string[]).includes(site) || !fields || typeof fields !== 'object' || Array.isArray(fields)) continue;
    const kept: Record<string, string> = {};
    for (const [name, value] of Object.entries(fields as Record<string, unknown>)) {
      const v = cleanKeyValue(value);
      if (/^[a-z][a-z0-9_]{0,31}$/.test(name) && v) kept[name] = v;
    }
    if (Object.keys(kept).length) out[site as ProviderId] = kept;
  }
  return out;
}

/** The keys in this build. Tests and other tools that run the code without the build see none. */
export const BUNDLED_SITE_KEYS: SiteKeys = parseSiteKeys(typeof __SITE_KEYS__ === 'string' ? __SITE_KEYS__ : '{}');

/** Every bundled key value, for blanking out of diagnostics and logs. */
export function bundledSecrets(keys: SiteKeys = BUNDLED_SITE_KEYS): string[] {
  return Object.values(keys).flatMap((f) => Object.values(f ?? {}));
}

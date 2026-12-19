// Site keys for the build: read, checked against the app's own rules, and required where the release asks for them.
// Used by build.mjs. Never prints or returns a key value except as the text that build.mjs bundles into the main process.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

// Site keys (an affiliate id, for example) go into the main process only, never the page or the preload. They come from the
// environment (LCC_SITE_KEYS, JSON; empty counts as not set, which is what a CI secret that does not exist gives) or the
// git-ignored file secrets/site-keys.json; without them the site is "Not supported yet".
// Every key is checked with the app's own rules (parseSiteKeys), so a key the app would silently drop stops the build instead.
// LCC_REQUIRE_SITE_KEYS (a comma list such as "camsoda.id") names keys that must be present: the release workflow sets it, so a
// release can never ship without them. A value is never printed. Neither is a name taken from the keys, except a site name
// that is one of the app's sites: a mistyped secret could put the value where a name belongs.
export function siteKeys(env = process.env, file = 'secrets/site-keys.json') {
  const fromEnv = (env.LCC_SITE_KEYS ?? '').trim();
  const text = fromEnv || (existsSync(file) ? readFileSync(file, 'utf8') : '{}');
  const source = fromEnv ? 'LCC_SITE_KEYS' : file;
  let parsed;
  // The JSON error itself is not passed on: its message can quote the start of the text, which is the key.
  try { parsed = JSON.parse(text); } catch { throw new Error(`Site keys in ${source} are not valid JSON`); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`Site keys in ${source} must be a JSON object of sites`);
  const { kept, sites } = keptKeyNames(JSON.stringify(parsed));
  const problems = [];
  let unknownSites = 0;
  for (const [site, fields] of Object.entries(parsed)) {
    if (!sites.includes(site)) { unknownSites++; continue; }
    if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).length === 0) {
      problems.push(`${site}: must be an object of fields, such as {"id": "..."}`);
      continue;
    }
    const given = Object.keys(fields).length;
    const used = kept.filter((n) => n.startsWith(`${site}.`)).length;
    if (given !== used) problems.push(`${site}: ${given - used} field(s) the app would not use (bad field name or value)`);
  }
  if (unknownSites) problems.push(`${unknownSites} site(s) the app does not know`);
  if (problems.length) throw new Error(`Site keys in ${source} do not fit the app:\n  ${problems.join('\n  ')}`);
  const required = (env.LCC_REQUIRE_SITE_KEYS ?? '').split(',').map((n) => n.trim()).filter(Boolean);
  const missing = required.filter((n) => !kept.includes(n));
  if (missing.length) throw new Error(`Site keys required for this build are missing: ${missing.join(', ')} (set LCC_SITE_KEYS)`);
  return { text: JSON.stringify(parsed), names: kept };
}

// Runs the app's parseSiteKeys in a separate Node process (its source is TypeScript) and gets back only the names of the
// keys it keeps and the app's list of sites, never a value. The keys go in through the environment, not the command line, so no process list shows them.
export function keptKeyNames(text) {
  const code = `const { parseSiteKeys } = await import(${JSON.stringify(new URL('../src/main/sitekeys.ts', import.meta.url).href)});
const { PROVIDERS } = await import(${JSON.stringify(new URL('../src/shared/types.ts', import.meta.url).href)});
const k = parseSiteKeys(process.env.LCC_SITE_KEYS_CHECK ?? '{}');
process.stdout.write(JSON.stringify({ kept: Object.entries(k).flatMap(([s, f]) => Object.keys(f ?? {}).map((n) => s + '.' + n)), sites: [...PROVIDERS] }));`;
  const out = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', code],
    { env: { ...process.env, LCC_SITE_KEYS: '', LCC_SITE_KEYS_CHECK: text }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const r = JSON.parse(out);
  const strings = (a) => Array.isArray(a) && a.every((n) => typeof n === 'string');
  if (!r || !strings(r.kept) || !strings(r.sites)) throw new Error('Site key check gave an unexpected answer');
  return { kept: r.kept, sites: r.sites };
}

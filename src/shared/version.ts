// Version numbers: "1.2.3" or "1.2.3-beta.1". Pure, shared by the update check and the tests.
export interface Version { major: number; minor: number; patch: number; pre: string[] }

const RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

export function parseVersion(text: string): Version | null {
  const m = RE.exec(text.trim());
  if (!m) return null;
  const n = [m[1], m[2], m[3]].map((x) => Number(x));
  if (n.some((x) => !Number.isSafeInteger(x))) return null;
  return { major: n[0]!, minor: n[1]!, patch: n[2]!, pre: m[4] ? m[4].split('.') : [] };
}

/** Negative if a < b, 0 if equal, positive if a > b. A version with a pre-release part is lower than the same without. */
export function compareVersions(a: Version, b: Version): number {
  for (const k of ['major', 'minor', 'patch'] as const) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
  if (a.pre.length === 0 && b.pre.length === 0) return 0;
  if (a.pre.length === 0) return 1;
  if (b.pre.length === 0) return -1;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i], y = b.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xn = /^\d+$/.test(x), yn = /^\d+$/.test(y);
    if (xn && yn) return Number(x) < Number(y) ? -1 : 1;
    if (xn) return -1;
    if (yn) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate), b = parseVersion(current);
  return a !== null && b !== null && compareVersions(a, b) > 0;
}

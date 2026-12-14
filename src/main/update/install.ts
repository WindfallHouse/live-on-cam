// Download, check and stage an update. The commands that touch macOS (mounting the disk image, codesign) are passed
// in as `run`, so the order of steps and the refusals can be tested without a Mac. NOT yet tried on a real Mac.
import { mkdir, writeFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { UpdateInfo } from './release.ts';
import { fetchBytes, LIMITS, type Fetch } from './fetch.ts';
import { verifyDownload } from './verify.ts';

export type Run = (cmd: string, args: string[]) => Promise<{ stdout: string }>;
export type Step = 'download' | 'check' | 'replace' | 'restart';

export interface Downloaded { dmgPath: string }

/** Download the three files and refuse anything that does not verify. Nothing is mounted or opened before this passes. */
export async function downloadVerified(f: Fetch, info: UpdateInfo, keysHex: readonly string[], dir: string, progress?: (done: number, total: number | null) => void, checking?: () => void): Promise<Downloaded> {
  await mkdir(dir, { recursive: true });
  const sums = await fetchBytes(f, info.sumsUrl, LIMITS.sums);
  const sig = await fetchBytes(f, info.sigUrl, LIMITS.sig);
  const dmg = await fetchBytes(f, info.dmgUrl, LIMITS.dmg, progress);
  checking?.();
  const v = verifyDownload({ dmgName: info.dmgName, dmg, sums, sig, keysHex });
  if (!v.ok) throw new Error(v.reason);
  const dmgPath = join(dir, info.dmgName);
  await writeFile(dmgPath, dmg, { mode: 0o600 });
  return { dmgPath };
}

/** "designated => <requirement>" from `codesign -d -r-`, as the bare requirement text. */
export function parseRequirement(out: string): string | null {
  const m = /designated => (.+)/.exec(out);
  return m ? m[1]!.trim() : null;
}

export interface Stage { runningApp: string; expectedId: string; version: string; dest: string; mount: string }

/**
 * Mounts the verified disk image read-only, finds the app, checks that it is signed by the same certificate and
 * identity as the running app and carries the expected version, copies it to `dest` (next to the installed app),
 * and always unmounts. Refuses and throws on any doubt.
 */
export async function stageApp(run: Run, dmgPath: string, s: Stage): Promise<void> {
  await mkdir(s.mount, { recursive: true });
  let mounted = false;
  try {
    await run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', s.mount, dmgPath]);
    mounted = true;
    const apps = (await readdir(s.mount)).filter((n) => n.endsWith('.app'));
    if (apps.length !== 1) throw new Error('The disk image does not hold exactly one app.');
    const found = join(s.mount, apps[0]!);
    const req = parseRequirement((await run('/usr/bin/codesign', ['-d', '-r-', s.runningApp]).catch((e: { stderr?: string; stdout?: string }) => ({ stdout: `${e.stdout ?? ''}${e.stderr ?? ''}` }))).stdout);
    if (!req) throw new Error('This app is not signed in a way that lets it check an update.');
    try { await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', `-R=${req}`, found]); }
    catch { throw new Error('The new app is not signed by the same certificate as this one. (An app you built yourself cannot update this way.)'); }
    const plist = join(found, 'Contents', 'Info.plist');
    const read = async (key: string): Promise<string> => (await run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist])).stdout.trim();
    if ((await read('CFBundleIdentifier')) !== s.expectedId) throw new Error('The new app is not this app.');
    if ((await read('CFBundleShortVersionString')) !== s.version) throw new Error('The new app is not the version that was announced.');
    await rm(s.dest, { recursive: true, force: true });
    await run('/usr/bin/ditto', [found, s.dest]);
    // The copy is checked again, so a damaged copy never gets swapped in.
    try { await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', `-R=${req}`, s.dest]); }
    catch { throw new Error('The copy of the new app is damaged. Nothing was changed.'); }
  } finally {
    if (mounted) await run('/usr/bin/hdiutil', ['detach', '-force', s.mount]).catch(() => undefined);
  }
}

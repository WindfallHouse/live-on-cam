// After the data moves to another folder, the old copy (and any data that was set aside) is offered for the Trash.
// Only this app's own data files are ever listed, and the files in use are never touched.
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DB_FILE, ENC_FILE } from './datafolder.ts';
import { writeAtomic } from './vault.ts';

export const CLEANUP_FILE = 'cleanup.json';
export interface CleanupItem { dir: string; names: string[] }

const OWN_NAME = new RegExp(`^(?:${ENC_FILE.replace(/\./g, '\\.')}(?:\\.prev)?|unreadable [0-9-]+\\.lcdb(?:\\.prev)?|MOVED\\.txt)$`);
/** Files that do not stop an otherwise empty folder from being removed. */
const IGNORABLE = new Set(['.metadata_never_index', '.DS_Store']);

/** Which of these names are ones this app wrote and may offer to trash. */
export function ownNames(names: string[]): string[] {
  return names.filter((n) => OWN_NAME.test(n) && n !== DB_FILE);
}

export function writeCleanup(appDir: string, items: CleanupItem[]): void {
  const clean = items.map((i) => ({ dir: i.dir, names: ownNames(i.names) })).filter((i) => i.names.length > 0);
  if (clean.length === 0) rmSync(join(appDir, CLEANUP_FILE), { force: true });
  else writeAtomic(join(appDir, CLEANUP_FILE), Buffer.from(JSON.stringify(clean)));
}

export function clearCleanup(appDir: string): void {
  rmSync(join(appDir, CLEANUP_FILE), { force: true });
}

/** What is still waiting to be offered. Files that are gone, and the data in use, are left out. */
export function readCleanup(appDir: string, activeDataDir: string): CleanupItem[] {
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(join(appDir, CLEANUP_FILE), 'utf8')); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  const out: CleanupItem[] = [];
  for (const raw of parsed as unknown[]) {
    const item = raw as { dir?: unknown; names?: unknown };
    if (typeof item.dir !== 'string' || !Array.isArray(item.names)) continue;
    const dir = item.dir;
    const names = ownNames((item.names as unknown[]).filter((n): n is string => typeof n === 'string'))
      .filter((n) => !(dir === activeDataDir && (n === ENC_FILE || n === `${ENC_FILE}.prev`))) // never the data in use
      .filter((n) => existsSync(join(dir, n)));
    if (names.length > 0) out.push({ dir, names });
  }
  return out;
}

/** Sends the listed files to the Trash, then the folder too if nothing else is left in it. Returns how many files went. */
export async function trashCleanup(items: CleanupItem[], appDir: string, trash: (path: string) => Promise<void>): Promise<number> {
  let count = 0;
  for (const { dir, names } of items) {
    for (const n of names) {
      try { await trash(join(dir, n)); count++; } catch { /* leave it: the owner can remove it by hand */ }
    }
    if (dir === appDir) continue; // the app folder holds the key and settings
    try {
      if (existsSync(dir) && readdirSync(dir).every((n) => IGNORABLE.has(n))) await trash(dir);
    } catch { /* not important */ }
  }
  return count;
}

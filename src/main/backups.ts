// Weekly encrypted backups, kept in a folder separate from the data folder. Last 4 kept.
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_NAME } from './datafolder.ts';
import { writeAtomic } from './vault.ts';

export const KEEP = 4;
/** Safety copies (made just before a restore or a move) are kept apart, so they never push out the weekly ones. */
export const KEEP_SAFETY = 3;
export type BackupKind = 'weekly' | 'safety';
export const EVERY_MS = 7 * 24 * 60 * 60 * 1000;
const PATTERN = new RegExp(`^${APP_NAME} (safety )?backup (\\d{4}-\\d{2}-\\d{2} \\d{4})( \\d+)?\\.lcdb$`);

export interface BackupInfo { file: string; path: string; at: number; kind: BackupKind }

function stamp(now: number): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`;
}

/** Backups in the folder, newest first. */
export function listBackups(dir: string): BackupInfo[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => PATTERN.test(f))
    .map((file): BackupInfo => {
      const path = join(dir, file);
      return { file, path, at: statSync(path).mtimeMs, kind: file.startsWith(`${APP_NAME} safety`) ? 'safety' : 'weekly' };
    })
    .sort((a, b) => b.at - a.at || b.file.localeCompare(a.file));
}

/** Writes a backup (already encrypted bytes) and keeps only the newest few of its own kind. */
export function makeBackup(dir: string, encrypted: Uint8Array, now: number, kind: BackupKind = 'weekly', keep = kind === 'safety' ? KEEP_SAFETY : KEEP): BackupInfo {
  mkdirSync(dir, { recursive: true });
  // Spotlight should not index it (it could not read it, but the file names would show up).
  const marker = join(dir, '.metadata_never_index');
  if (!existsSync(marker)) writeFileSync(marker, '');
  const base = kind === 'safety' ? `${APP_NAME} safety backup` : `${APP_NAME} backup`;
  let file = `${base} ${stamp(now)}.lcdb`;
  for (let i = 2; existsSync(join(dir, file)); i++) file = `${base} ${stamp(now)} ${i}.lcdb`;
  const path = join(dir, file);
  // Written to a temporary name and renamed, so a crash never leaves a half-written file that looks like a backup.
  writeAtomic(path, encrypted);
  chmodSync(path, 0o600);
  for (const old of listBackups(dir).filter((b) => b.kind === kind).slice(keep)) rmSync(old.path, { force: true });
  return { file, path, at: statSync(path).mtimeMs, kind };
}

/** True when the newest backup is a week old or there is none. */
export function backupDue(dir: string, now: number): boolean {
  const newest = listBackups(dir).find((b) => b.kind === 'weekly');
  return !newest || now - newest.at >= EVERY_MS;
}

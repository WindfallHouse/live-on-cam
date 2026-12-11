// Where the app keeps its data, and where backups go.
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { writeAtomic } from './vault.ts';

/** The technical name: the data folder, the Keychain item ("<name> Safe Storage"), backups and the app file. People see APP_DISPLAY_NAME. */
export const APP_NAME = 'LiveOnCam';
export const DB_FILE = 'live-on-cam.sqlite';
/** The encrypted database (see storage.ts). Replaces DB_FILE once encryption is on. */
export const ENC_FILE = 'live-on-cam.lcdb';
/** Backups live beside the data folder, not inside it. */
export const BACKUP_FOLDER = `${APP_NAME} Backups`;

/** Where the app remembers a data folder other than the default. It always lives in the fixed app folder. */
export const LOCATION_FILE = 'location.json';

/** The data folder the owner chose, or null for the default. */
export function readLocation(appDir: string): string | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(appDir, LOCATION_FILE), 'utf8'));
    const dir = typeof parsed === 'object' && parsed !== null ? (parsed as { dataDir?: unknown }).dataDir : null;
    return typeof dir === 'string' && isAbsolute(dir) ? dir : null;
  } catch {
    return null;
  }
}

/** Remembers the chosen data folder, or goes back to the default when `dir` is null. */
export function writeLocation(appDir: string, dir: string | null): void {
  if (dir === null) rmSync(join(appDir, LOCATION_FILE), { force: true });
  else writeAtomic(join(appDir, LOCATION_FILE), Buffer.from(JSON.stringify({ dataDir: dir })));
}

/** Why this folder cannot hold the data right now (missing, not a folder, not writable), or null when it can. */
export function folderProblem(dir: string): string | null {
  try {
    if (!statSync(dir).isDirectory()) return 'It is not a folder.';
  } catch {
    return 'The folder was not found.';
  }
  const probe = join(dir, `.lcc-write-test-${process.pid}`);
  try {
    writeFileSync(probe, '');
    rmSync(probe, { force: true });
    return null;
  } catch {
    return 'The app is not allowed to write to the folder.';
  }
}

/** Whether the folder already holds app data. */
export function hasAppData(dir: string): boolean {
  return existsSync(join(dir, ENC_FILE)) || existsSync(join(dir, `${ENC_FILE}.prev`)) || existsSync(join(dir, DB_FILE));
}

/** The folder the data goes in when the owner picks `chosen`: a "LiveOnCam" folder inside it, unless it is one already. */
export function targetFolder(chosen: string): string {
  return basename(chosen) === APP_NAME || hasAppData(chosen) ? chosen : join(chosen, APP_NAME);
}

/** Where the app remembers a backup folder other than the default. Also in the fixed app folder. */
export const BACKUP_LOCATION_FILE = 'backup-location.json';

/** The backup folder the owner chose, or null for the default. */
export function readBackupLocation(appDir: string): string | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(appDir, BACKUP_LOCATION_FILE), 'utf8'));
    const dir = typeof parsed === 'object' && parsed !== null ? (parsed as { backupDir?: unknown }).backupDir : null;
    return typeof dir === 'string' && isAbsolute(dir) ? dir : null;
  } catch {
    return null;
  }
}

/** Remembers the chosen backup folder, or goes back to the default when `dir` is null. */
export function writeBackupLocation(appDir: string, dir: string | null): void {
  if (dir === null) rmSync(join(appDir, BACKUP_LOCATION_FILE), { force: true });
  else writeAtomic(join(appDir, BACKUP_LOCATION_FILE), Buffer.from(JSON.stringify({ backupDir: dir })));
}

/** The backups go in a "LiveOnCam Backups" folder inside the one picked (unless the picked one is already that). */
export function backupFolderFor(picked: string): string {
  return basename(picked) === BACKUP_FOLDER ? picked : join(picked, BACKUP_FOLDER);
}

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.startsWith(`..${sep}`));
}

/** Why a backup folder cannot be used (it would sit in or around the data folder, or cannot be written), or null. */
export function backupFolderProblem(backupDir: string, dataDir: string): string | null {
  if (inside(dataDir, backupDir) || inside(backupDir, dataDir)) return 'Backups have to be kept apart from the data folder, or one problem takes both. Pick another folder.';
  return backupUnavailable(backupDir);
}

/** Why backups cannot be written there right now (the folder or the one it sits in is missing, or not writable), or null. */
export function backupUnavailable(backupDir: string): string | null {
  // The backup folder itself is made when needed, but never its parents: that would quietly create a path on an unplugged drive.
  if (existsSync(backupDir)) return folderProblem(backupDir);
  return folderProblem(dirname(backupDir));
}

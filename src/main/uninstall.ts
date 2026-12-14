// Native uninstall (slice 6; mockup: Lifecycle board, section 3). Plans exactly what to remove, then removes it.
// Ported from dev/uninstall-mac.zsh, which stays as the owner's developer tool. Safety rules, all tested:
//  - only exact, known paths; never a wildcard over a folder the app does not own;
//  - in a data folder the person moved, and in a backup folder the person chose, only the app's own files by name;
//  - a moved or chosen folder must be an ordinary deep folder (never the home folder or anything above it);
//  - cam lists the person exported are never touched.
import { lstatSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import { APP_NAME, DB_FILE, ENC_FILE } from './datafolder.ts';
import type { ConfirmRequest } from '../shared/confirm.ts';

/** The bundle identifier of the packaged app (scripts/bundle-info.mjs); names its preferences file. */
export const BUNDLE_ID = 'app.liveoncam';

export type UninstallMode = 'app' | 'all';

export interface UninstallContext {
  /** The fixed app folder (default data folder): window state, the key file, location pointers. */
  appDir: string;
  /** Where the list lives: the app folder, or a folder the person moved it to. */
  dataDir: string;
  /** Where backups go now, and whether the person chose that folder (otherwise it is the default one beside the data). */
  backupDir: string;
  backupDirChosen: boolean;
  /** The default backup folder (removed when empty after its own files go), whatever is in use now. */
  defaultBackupDir: string;
  home: string;
  /** The .app being run, or null when it is not an installed app (a developer build is never trashed). */
  bundle: string | null;
  bundleId: string;
}

export interface UninstallPlan {
  /** The app to move to the Trash, or null. */
  trashApp: string | null;
  /** Exact files to delete. */
  files: string[];
  /** Exact folders to delete with everything in them (only the app's own folder). */
  folders: string[];
  /** Folders to remove only if they are empty once the files above are gone. */
  emptyDirs: string[];
  /** The Keychain item that holds the key to the data ("<name> Safe Storage"), removed so no trace of the key stays. */
  keychainLabel: string | null;
  /** Things that stay, for the report. */
  keeps: string[];
}

/** What the app itself keeps in a data folder the person moved. */
export function ownDataNames(): string[] {
  return [ENC_FILE, `${ENC_FILE}.prev`, DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`, 'key.bin', 'MOVED.txt'];
}
const UNREADABLE = /^unreadable.*\.lcdb(\.prev)?$/;
const BACKUP = new RegExp(`^${APP_NAME} (safety )?backup \\d{4}-\\d{2}-\\d{2} \\d{4}( \\d+)?\\.lcdb$`);

/** An ordinary folder to clear files out of: absolute, not the home folder or anything above it, at least three levels deep. */
export function isSafeFolder(dir: string, home: string): boolean {
  if (!isAbsolute(dir) || dir.split(sep).includes('..')) return false;
  const d = resolve(dir);
  if (!isAbsolute(d) || d === home || home.startsWith(`${d}${sep}`)) return false;
  return d.split(sep).filter(Boolean).length >= 3;
}

export interface Fs {
  list(dir: string): string[];
  isFile(path: string): boolean;
  isDir(path: string): boolean;
}
export const realFs: Fs = {
  list: (d) => { try { return readdirSync(d); } catch { return []; } },
  isFile: (p) => { try { return lstatSync(p).isFile(); } catch { return false; } },
  isDir: (p) => { try { return lstatSync(p).isDirectory(); } catch { return false; } },
};

/** Works out what to remove. Nothing is changed here. */
export function planUninstall(mode: UninstallMode, ctx: UninstallContext, fs: Fs = realFs): UninstallPlan {
  const plan: UninstallPlan = { trashApp: ctx.bundle, files: [], folders: [], emptyDirs: [], keychainLabel: null, keeps: [] };
  if (mode === 'app') return plan;

  plan.keychainLabel = `${APP_NAME} Safe Storage`;
  plan.files.push(join(ctx.home, 'Library', 'Preferences', `${ctx.bundleId}.plist`));

  // The app folder: the whole folder, but only the real one. If the app was started with a data folder of someone's own choosing
  // (LCC_DATA_DIR), that folder is not ours to delete wholesale; only the app's own files in it go.
  const standard = join(ctx.home, 'Library', 'Application Support', APP_NAME);
  if (fs.isDir(ctx.appDir)) {
    if (ctx.appDir === standard) plan.folders.push(ctx.appDir);
    else if (!isSafeFolder(ctx.appDir, ctx.home)) plan.keeps.push(`${ctx.appDir} (not a normal folder for this app, so it was not touched)`);
    else {
      plan.files.push(...fs.list(ctx.appDir).filter((f) => ownDataNames().includes(f) || UNREADABLE.test(f) || ['location.json', 'backup-location.json', 'window-state.json'].includes(f)).map((f) => join(ctx.appDir, f)).filter((p) => fs.isFile(p)));
      plan.emptyDirs.push(ctx.appDir);
    }
  }

  // A data folder the person moved: only the app's own files, then the folder if that leaves it empty.
  if (ctx.dataDir !== ctx.appDir) {
    if (!isSafeFolder(ctx.dataDir, ctx.home)) plan.keeps.push(`${ctx.dataDir} (not a normal folder for this app, so it was not touched)`);
    else {
      const own = fs.list(ctx.dataDir).filter((f) => ownDataNames().includes(f) || UNREADABLE.test(f)).filter((f) => fs.isFile(join(ctx.dataDir, f)));
      plan.files.push(...own.map((f) => join(ctx.dataDir, f)));
      plan.emptyDirs.push(ctx.dataDir);
    }
  }

  // Backups: the app's own files by name. The default folder is removed if that leaves it empty; one the person chose is left.
  const dirs = new Set([ctx.defaultBackupDir, ctx.backupDir]);
  for (const dir of dirs) {
    const chosen = ctx.backupDirChosen && dir === ctx.backupDir && dir !== ctx.defaultBackupDir;
    if (!fs.isDir(dir)) continue;
    if (!isSafeFolder(dir, ctx.home)) { plan.keeps.push(`${dir} (not a normal folder for this app, so it was not touched)`); continue; }
    plan.files.push(...fs.list(dir).filter((f) => BACKUP.test(f)).map((f) => join(dir, f)).filter((p) => fs.isFile(p)));
    if (chosen) plan.keeps.push(`${dir} (the backup folder you chose; only the app's own backup files in it were removed)`);
    else plan.emptyDirs.push(dir);
  }
  plan.keeps.push('Cam lists you exported');
  plan.keeps.push('An older copy of your data that you chose to keep after moving the data folder, if any');
  return plan;
}

export interface Runner {
  rm(path: string): void;
  rmFolder(path: string): void;
  rmdirIfEmpty(path: string): void;
  trash(path: string): Promise<void>;
  deleteKeychainItem(label: string): Promise<void>;
}
export const realRunner: Runner = {
  rm: (p) => rmSync(p, { force: true }),
  rmFolder: (p) => rmSync(p, { recursive: true, force: true }),
  rmdirIfEmpty: (p) => { try { rmdirSync(p); } catch { /* not empty or already gone: left as it is */ } },
  trash: async () => { throw new Error('no trash given'); },
  deleteKeychainItem: async () => { throw new Error('no keychain given'); },
};

export interface UninstallResult { removed: string[]; problems: string[] }

/**
 * Carries the plan out. Data first, then the key, and the app last, so a failure partway leaves an app that can still open and
 * be tried again. Every step is attempted; what failed is reported in plain words.
 */
export async function runUninstall(plan: UninstallPlan, run: Runner): Promise<UninstallResult> {
  const out: UninstallResult = { removed: [], problems: [] };
  const step = async (what: string, fn: () => void | Promise<void>): Promise<void> => {
    try { await fn(); out.removed.push(what); } catch (e) { out.problems.push(`${what}: ${e instanceof Error ? e.message : String(e)}`); }
  };
  for (const f of plan.files) await step(f, () => run.rm(f));
  for (const d of plan.folders) await step(d, () => run.rmFolder(d));
  for (const d of plan.emptyDirs) { try { run.rmdirIfEmpty(d); } catch { /* left */ } }
  if (plan.keychainLabel) {
    const label = plan.keychainLabel;
    await step(`Keychain item “${label}”`, () => run.deleteKeychainItem(label));
  }
  if (plan.trashApp) {
    const app = plan.trashApp;
    await step(basename(app), () => run.trash(app));
  }
  return out;
}

/** The question (comp: three stacked buttons, Cancel is main and default so a slip does nothing). Index 0 = app and data, 1 = app only. */
export function uninstallQuestion(appName: string): ConfirmRequest {
  return {
    title: `Uninstall ${appName}?`,
    text: '**Remove app only** keeps your cams and settings on this Mac, in case you install it again.\n\n**Remove app and data** also deletes your cams, favorites, settings, backups and the encryption key. It cannot be undone. Cam lists you exported are kept.',
    buttons: [{ label: 'Remove app and data', kind: 'danger' }, { label: 'Remove app only' }, { label: 'Cancel', kind: 'primary' }],
    defaultIndex: 2, cancelIndex: 2, stacked: true,
  };
}

/** Asked once more after "Remove app and data" (owner, 2026-12-13): nothing is deleted unless this is answered Delete everything. */
export function uninstallDataQuestion(): ConfirmRequest {
  return {
    title: 'Delete all your data?',
    text: 'This deletes your cams, favorites, settings, backups and the encryption key from this Mac, then removes the app. It cannot be undone. Cam lists you exported are kept.',
    buttons: [{ label: 'Delete everything', kind: 'danger' }, { label: 'Cancel', kind: 'primary' }],
    defaultIndex: 1, cancelIndex: 1,
  };
}

/** What is said when some steps did not finish (nothing is said when all did: the app just quits). */
export function uninstallProblemText(result: UninstallResult, appName: string): ConfirmRequest {
  return {
    title: 'Some steps did not finish',
    text: `${appName} is closing now. These could not be removed; you can delete them yourself:\n\n${result.problems.join('\n\n')}`,
    buttons: [{ label: 'Close', kind: 'primary' }], defaultIndex: 0, cancelIndex: 0, badge: 'problem',
  };
}

/**
 * Removes the Keychain item that holds the key to the data. `security` may need the Mac password (the system asks). There can be
 * more than one item with the label, so it repeats until none is left (at most five times). "Not found" is success.
 */
export async function deleteKeychainItemMac(label: string, exec: (args: string[]) => Promise<{ code: number; text: string }>): Promise<void> {
  for (let i = 0; i < 5; i++) {
    const r = await exec(['delete-generic-password', '-l', label]);
    if (r.code === 0) continue;
    if (r.code === 44 || /could not be found/i.test(r.text)) return;
    throw new Error(r.text.trim() || `the Keychain said ${r.code}`);
  }
}

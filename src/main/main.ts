import { accessSync, constants as fsConstants, existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { homedir, release } from 'node:os';
import { BrowserWindow, Menu, globalShortcut, Notification, clipboard, Tray, app, dialog, ipcMain, nativeImage, net, powerMonitor, protocol, screen, shell } from 'electron';
import type { KeyRow, SimKind, AddLineResult, BackupFolderResult, Banner, BannerAction, ImportResult, LockState, MuteChoice, RestoreResult, SecurityState, MutedUntil, NotifCheck, ProviderId, RefreshState, Room, Settings, Snapshot } from '../shared/types.ts';
import { PROVIDER_NAMES, SETTING_LIMITS, isMuteChoice } from '../shared/types.ts';
import { LEGAL_VERSION, legalAccepted } from '../shared/legal.ts';
import { applyCascade, isCascadeKey, normalizeCascade } from '../shared/cascade.ts';
import { BROWSER_SYSTEM, validBrowser } from '../shared/browsers.ts';
import { DEFAULT_QUICK_HIDE, validAccelerator } from '../shared/privacy.ts';
import { applySimulation, labelSimulated, parseSim, simulatedId } from './devsim.ts';
import { type Alert, Alerter, alertText, isMuted, muteUntil } from './alerts.ts';
import { buildDiagnostics } from './diagnostics.ts';
import { BannerBoard, computeBanners } from './banners.ts';
import { SECTION_NAME, backOnlineNotice, returnKind, type BackOnline } from './backonline.ts';
import { Health, hasProblem } from './health.ts';
import { TRAY_GLYPHS, type TrayGlyph } from './trayicons.ts';
import { type TrayAction, type TrayItem, trayView } from './traymenu.ts';
import { APP_DISPLAY_NAME } from '../shared/appname.ts';
import { APP_NAME, BACKUP_FOLDER, ENC_FILE, backupFolderFor, backupFolderProblem, backupUnavailable, folderProblem, hasAppData, readBackupLocation, readLocation, targetFolder, writeBackupLocation, writeLocation } from './datafolder.ts';
import { moveData } from './relocate.ts';
import { clearCleanup, readCleanup, trashCleanup, writeCleanup, type CleanupItem } from './cleanup.ts';
import { type BackupKind, backupDue, listBackups, makeBackup } from './backups.ts';
import { keychainStore, keyCipher } from './keystore.ts';
import { promptTouchId, touchIdAvailable } from './touchid.ts';
import { ShortPassStatus } from './passstatus.ts';
import { type LockInputs, autoLockOn, idleLockDue, recoveryNeedsTouchId, startOverAllowed, validLockIdle } from './lockpolicy.ts';
import { ProviderKeys } from './keyvault.ts';
import { BUNDLED_SITE_KEYS, bundledSecrets } from './sitekeys.ts';
import { PROVIDER_KEYS } from '../shared/keys.ts';
import { SIM_KEY_SITE } from './devsim.ts';
import { type KeyStore, type LockReason, RECOVERY_SEEN, TOUCH_ID_SETTING, needsTouchId, recoveryMatches, Saver, openStorage, recoveryKey, setAside, unlockWithRecovery } from './storage.ts';
import { WrongKeyError, decrypt, encrypt, parseRecoveryKey, writeAtomic } from './vault.ts';
import { RoomStore, type StoredRoom } from './db.ts';
import { PictureSaver, SAVED_PICTURE_SIDE } from './savedpics.ts';
import { pictureAllowed } from './picturehosts.ts';
import { avatarUrl } from './providers/mfc/index.ts';
import { installedBrowsers, openInBrowser, setDockMenu, setLiveBadge, systemDefaultBrowser } from './platform/index.ts';
import { Http } from './providers/http.ts';
import { NOT_READY_REASON, PROVIDERS_READY } from './providers/index.ts';
import { PROVIDER_ICONS } from '../renderer/icons.ts';
import { diffMfcStats, MfcClient, type MfcStats, type SocketLike } from './providers/mfc/client.ts';
import { createMfcProvider } from './providers/mfc/index.ts';
import { type ModelInfo, resultFromVideoState } from './providers/mfc/protocol.ts';
import { runRefresh } from './refresh.ts';
import { RunLog } from './runlog.ts';
import { statusChecksRunning } from '../shared/messages.ts';
import { Scheduler } from './scheduler.ts';
import { Thumbs } from './thumbloop.ts';
import { Clips } from './cliploop.ts';
import { byteRange } from './range.ts';
import { ConfirmBroker, confirmAction, type ConfirmRequest } from '../shared/confirm.ts';
import { bundlePath, describePlace, moveQuestion, replaceOnConflict } from './applocation.ts';
import { BUNDLE_ID, deleteKeychainItemMac, planUninstall, realFs, realRunner, runUninstall, uninstallDataQuestion, uninstallProblemText, uninstallQuestion } from './uninstall.ts';
import { checkLatest, type Fetch } from './update/fetch.ts';
import { downloadVerified, stageApp, type Run } from './update/install.ts';
import { UPDATE_PUBLIC_KEYS } from './update/keys.ts';
import { parseResult, swapScript } from './update/swap.ts';
import { type MenuCheck, UPDATE_ERROR_TEXT, UPDATE_KEYCHAIN_NOTE, UPDATE_STEPS, menuCheckWindow, resultMessage, updateFailed, updateQuestion } from './update/text.ts';
import { progressProblem, type ProgressView } from '../shared/progress.ts';
import type { UpdateInfo } from './update/release.ts';
import type { UpdateView } from '../shared/types.ts';
import { importCamText } from './camimport.ts';
import { simpleMenuTemplate } from './menutemplate.ts';
import { affiliateSites, classifyNonRoom, formatCamList, openUrl, parseRoomLine } from './urls.ts';
import { type WindowState, loadWindowState, saveWindowState } from './windowstate.ts';

const refreshEveryMs = (): number => settings().refreshMinutes * 60_000;
let browsersFound: string[] = [];
let defaultBrowserName: string | null = null;
function browserChoice(): string {
  const saved = store.getSetting('browser');
  return validBrowser(saved) ? saved : BROWSER_SYSTEM;
}
const thumbsOn = (): boolean => settings().showThumbs === 1;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A quiet-room pass may start this much early, so it lands on the refresh tick closest to the setting. */
const QUIET_EARLY_MS = 5 * 60 * 1000;
/** A run in progress stops at the next room once the app locks, the Mac goes to sleep or the app quits. */
const stopChecks = (): boolean => lock !== null || sleeping || quitting;

let win: BrowserWindow | null = null;
let store: RoomStore;
/** Set once the app is quitting and the database is closed: timers that fire after that must do nothing. */
let quitting = false;
const every = (fn: () => void, ms: number): void => { setInterval(() => { if (!quitting) fn(); }, ms); };
const later = (fn: () => void, ms: number): void => { setTimeout(() => { if (!quitting) fn(); }, ms); };
let refreshState: RefreshState = { kind: 'idle', lastFinished: null, nextAt: null, failedCount: 0 };

const http = new Http({ fetch: (url, init) => net.fetch(url, init) });
// Thumbnails come from a separate image host; keep them light and quick.
const thumbHttp = new Http({ fetch: (url, init) => net.fetch(url, init), minGapMs: 300, jitterMs: 200 });

function toRoom(r: StoredRoom): Room {
  const { nextRecheckAt: _ignored, providerId: _id, lastAlertAt: _alerted, ...room } = r;
  if (room.status === 'not_checked' && !PROVIDERS_READY[room.provider]) room.notCheckedReason = NOT_READY_REASON[room.provider];
  return room;
}

function cleanupOffer(): Snapshot['cleanup'] {
  const first = pendingCleanup[0];
  if (!first) return null;
  return { from: shortPath(first.dir), to: shortPath(dataDir), files: pendingCleanup.reduce((n, i) => n + i.names.length, 0) };
}

/** The sites that need keys, plus a pretend one while the developer tools simulate a key problem. */
function keyRows(): KeyRow[] {
  const real = keys?.rows() ?? [];
  if (!__DEV_TOOLS__ || (simKind !== 'key_missing' && simKind !== 'key_rejected')) return real;
  const pretend: KeyRow = { provider: SIM_KEY_SITE, status: simKind === 'key_missing' ? 'missing' : 'rejected', fields: [{ id: 'key', label: 'Key', saved: simKind === 'key_rejected' }] };
  return [...real.filter((r) => r.provider !== SIM_KEY_SITE), pretend];
}

/** While one window update runs, every part reads the same room list instead of reading the database again. */
let roomCache: StoredRoom[] | null = null;
function roomsNow(): StoredRoom[] { return roomCache ?? store.list(); }
function withRoomCache(fn: () => void): void {
  roomCache = store.list();
  try { fn(); } finally { roomCache = null; }
}

function snapshot(): Snapshot {
  return {
    cleanup: cleanupOffer(),
    rooms: roomsNow().map(toRoom), keys: keyRows(), refresh: refreshState, thumbs: thumbsOn() ? thumbs.versions() : {}, clips: thumbsOn() ? clips.versions() : {}, affiliateSites: affiliateSites(BUNDLED_SITE_KEYS), thumbPhotos: thumbsOn() ? thumbs.photos() : [], pictures: store.pictureVersions(), settings: settings(),
    system: { version: app.getVersion(), dataFolder: shortPath(dataDir) },
    alerts: { mutedUntil: mutedUntil(), bellsOn: roomsNow().filter((r) => r.notify).length },
    health: healthReport(),
    update: updateView(),
    security: securityState(),
    ...bannerState(),
    legalAcceptedAt: legalAcceptedAt(),
    quickHideKey: quickHideKey(),
    quickHideWorks,
    notifCheck: notifCheckState(),
    touchId: { on: store.getSetting(TOUCH_ID_SETTING) === '1', available: touchIdAvailable() },
    browser: browserChoice(),
    browsers: browsersFound,
    defaultBrowser: defaultBrowserName,
  };
}

// ---- First-run confirmation. Until it is accepted the app makes no requests to any site.
function legalOk(): boolean { return !!store && legalAccepted(store.getSetting('legalVersion')); }
function legalAcceptedAt(): number | null {
  if (!legalOk()) return null;
  const n = Number(store.getSetting('legalAcceptedAt'));
  return Number.isFinite(n) && n > 0 ? n : 0; // 0: accepted, date not recorded
}
function acceptLegal(): void {
  store.setSetting('legalVersion', String(LEGAL_VERSION));
  store.setSetting('legalAcceptedAt', String(Date.now()));
  saver?.saveNow();
  pushSnapshot();
  void refresh();
}

// ---- Encrypted storage, recovery key and backups.
let dbKey: Buffer | null = null;
let saver: Saver | null = null;
/** Old data waiting for the owner's answer about the Trash. Loaded at start, so the offer follows the restart. */
let pendingCleanup: CleanupItem[] = [];
let keys: ProviderKeys | null = null;
/** Set while a restore replaces the data, so nothing saves over it on the way out. */
let restoring = false;
let lock: { reason: LockReason | 'no_folder' | 'touch_id'; detail: string } | null = null;
/** The opened list, held back until Touch ID (or the recovery key) confirms it is the owner. Nothing runs meanwhile. */
let awaitingTouchId: OpenedList | null = null;
/** Locked while running (idle, sleep, screen lock): the list stays open in memory and everything else pauses. */
let lockedWhileRunning = false;
type OpenedList = { store: RoomStore; key: Buffer | null; usedPrevious: boolean; encryptedNow: boolean };
let lastBackupError: string | null = null;
const SAVE_EVERY_MS = 3000;
const BACKUP_CHECK_MS = 6 * 60 * 60 * 1000;

function backupDir(): string {
  const chosen = readBackupLocation(appDir);
  if (chosen) return chosen;
  return process.env.LCC_DATA_DIR ? `${dataDir} Backups` : join(app.getPath('appData'), BACKUP_FOLDER);
}

function dateTime(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} at ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** A path for showing: the home folder as "~". */
function shortPath(p: string): string {
  const home = app.getPath('home');
  return p.startsWith(home) ? `~${p.slice(home.length)}` : p;
}

function securityState(): SecurityState {
  const backups = dbKey ? listBackups(backupDir()) : [];
  return {
    encrypted: dbKey !== null,
    lastSaved: saver?.lastSaved ?? null,
    saveError: saver?.lastError ?? null,
    recoveryPending: dbKey !== null && store.getSetting(RECOVERY_SEEN) !== '1',
    backups: { folder: shortPath(backupDir()), last: backups[0]?.at ?? null, count: backups.length, error: lastBackupError, custom: readBackupLocation(appDir) !== null },
  };
}

function backUpNow(kind: BackupKind = 'weekly'): boolean {
  if (!saver) return false;
  try {
    saver.saveIfChanged();
    const problem = readBackupLocation(appDir) ? backupUnavailable(backupDir()) : null;
    if (problem) throw new Error(`The backup folder is not available. ${problem}`);
    makeBackup(backupDir(), saver.encrypted(), Date.now(), kind);
    lastBackupError = null;
    health.note(null, 'info', 'Backup made');
    return true;
  } catch (err) {
    lastBackupError = err instanceof Error ? err.message : String(err);
    health.note(null, 'error', `Backup failed: ${lastBackupError}`);
    return false;
  } finally {
    pushSnapshot();
  }
}

/** Restore: chosen file, waiting for the owner's recovery key if it was saved with a different key. */
let pendingRestore: string | null = null;

async function restoreBackup(recoveryText: unknown): Promise<RestoreResult> {
  if (!win || !dbKey || !saver) return { kind: 'cancelled' };
  let path = pendingRestore;
  if (typeof recoveryText !== 'string' || !path) {
    const pick = await dialog.showOpenDialog(win, {
      title: 'Restore from a backup', defaultPath: backupDir(), properties: ['openFile'],
      filters: [{ name: `${APP_DISPLAY_NAME} backup`, extensions: ['lcdb'] }],
    });
    path = pick.filePaths[0] ?? null;
    if (pick.canceled || !path) return { kind: 'cancelled' };
  }
  let key = dbKey;
  if (typeof recoveryText === 'string' && pendingRestore) {
    const typed = parseRecoveryKey(recoveryText);
    if (!typed) return { kind: 'need_key', error: 'That is not a valid recovery key. Check for typos.' };
    key = typed;
  }
  let bytes: Uint8Array;
  try {
    bytes = decrypt(readFileSync(path), key);
    new RoomStore(bytes).close(); // make sure it opens before anything is replaced
  } catch (err) {
    if (err instanceof WrongKeyError) {
      pendingRestore = path;
      return { kind: 'need_key', error: key === dbKey ? null : 'This recovery key belongs to different data.' };
    }
    pendingRestore = null;
    return { kind: 'failed', error: err instanceof Error ? err.message : 'The backup could not be read.' };
  }
  pendingRestore = null;
  // Show what is inside, so the owner can tell it is the right backup before replacing anything.
  const peek = new RoomStore(bytes);
  const inBackup = peek.list().length;
  peek.close();
  const nowCount = store.list().length;
  const when = dateTime(statSync(path).mtimeMs);
  const answer = await askConfirm(confirmAction('Replace your current list with this backup?',
    `This backup was made ${when} and holds ${inBackup} cam${inBackup === 1 ? '' : 's'}. Your current list has ${nowCount}.\n\nYour current list is backed up first, so you can go back. The app restarts to finish.`,
    'Restore', true));
  if (answer !== 0) return { kind: 'cancelled' };
  if (!backUpNow('safety')) return { kind: 'failed', error: 'Could not back up the current list first, so nothing was changed.' };
  restoring = true;
  writeAtomic(join(dataDir, ENC_FILE), encrypt(bytes, dbKey)); // saved with this Mac's key from now on
  app.relaunch();
  app.exit(0);
  return { kind: 'restored' };
}

/** Starts the app with its data open. */
async function startWithStore(opened: { store: RoomStore; key: Buffer | null; usedPrevious: boolean; encryptedNow: boolean }): Promise<void> {
  store = opened.store;
  store.archiveWindowMs = settings().archiveDays * DAY_MS;
  dbKey = opened.key;
  // Site keys open first (the Keychain calls are async), so nothing below runs with them half loaded.
  const siteKeys = new ProviderKeys({ get: (k) => store.getSetting(k), set: (k, v) => store.setSetting(k, v) }, await keyCipher(), PROVIDER_KEYS);
  await siteKeys.load();
  keys = siteKeys;
  if (opened.usedPrevious) health.note(null, 'warn', 'The latest save could not be read; the one before it was used');
  if (opened.encryptedNow) health.note(null, 'info', 'Your data was encrypted');
  if (dbKey) {
    saver = new Saver(store, dbKey, join(dataDir, ENC_FILE), (m) => { health.note(null, 'error', `Saving failed: ${m}`); pushSnapshot(); });
    every(() => { if (!restoring && saver?.saveIfChanged()) pushSnapshot(); }, SAVE_EVERY_MS);
    const weekly = () => { if (!restoring && backupDue(backupDir(), Date.now())) backUpNow(); };
    later(weekly, 20_000);
    every(weekly, BACKUP_CHECK_MS);
  }
  pendingCleanup = readCleanup(appDir, dataDir);
  lastStatus.clear();
  void refreshBrowsers();
  applyCaptureProtection();
  if (!applyQuickHide()) health.note(null, 'warn', 'The quick-hide shortcut could not be registered: another app uses it');
  for (const r of store.list()) lastStatus.set(r.id, r.status);
  for (const r of store.list()) if (r.provider === 'myfreecams' && r.providerId) mfcTracked.set(r.providerId, r.id);
  alerter.seed(store.list());
  buildMenu();
  createTray();
  void refresh(); // does nothing until the first-run confirmation is accepted
}

/** Where new backups go from now on. Old backups stay where they are. Makes one at once, which also proves the folder works. */
async function chooseBackupFolder(): Promise<BackupFolderResult> {
  if (!win || !store || !dbKey || !saver) return { kind: 'failed', error: 'The data is not open.' };
  const picked = await dialog.showOpenDialog(win, {
    title: 'Choose a backup folder', buttonLabel: 'Choose', properties: ['openDirectory', 'createDirectory'], defaultPath: dirname(backupDir()),
  });
  const chosen = picked.filePaths[0];
  if (picked.canceled || !chosen) return { kind: 'cancelled' };
  const dest = backupFolderFor(chosen);
  const problem = backupFolderProblem(dest, dataDir);
  if (problem) return { kind: 'failed', error: problem };
  const before = readBackupLocation(appDir);
  const errorBefore = lastBackupError;
  writeBackupLocation(appDir, dest);
  if (!backUpNow()) {
    // Not usable after all: go back, so the next weekly backup does not fail quietly.
    writeBackupLocation(appDir, before);
    const error = lastBackupError ?? 'Could not write a backup there.';
    lastBackupError = errorBefore;
    return { kind: 'failed', error };
  }
  health.note(null, 'info', 'Backup folder changed');
  pushSnapshot();
  return { kind: 'done' };
}

/** Back to the default backup folder. */
function useDefaultBackupFolder(): BackupFolderResult {
  if (!saver) return { kind: 'failed', error: 'The data is not open.' };
  const before = readBackupLocation(appDir);
  const errorBefore = lastBackupError;
  writeBackupLocation(appDir, null);
  if (!backUpNow()) {
    writeBackupLocation(appDir, before);
    const error = lastBackupError ?? 'Could not write a backup there.';
    lastBackupError = errorBefore;
    return { kind: 'failed', error };
  }
  pushSnapshot();
  return { kind: 'done' };
}

/** Moves the data to a folder the owner picks, proves the copy, remembers it and restarts. */
async function chooseDataFolder(): Promise<{ kind: 'cancelled' } | { kind: 'failed'; error: string }> {
  if (!win || !store || !dbKey || !saver) return { kind: 'failed', error: 'The data is not open.' };
  const picked = await dialog.showOpenDialog(win, {
    title: 'Choose a data folder', buttonLabel: 'Choose', properties: ['openDirectory', 'createDirectory'], defaultPath: dirname(dataDir),
  });
  if (picked.canceled || !picked.filePaths[0]) return { kind: 'cancelled' };
  const dest = targetFolder(picked.filePaths[0]);
  if (dest === dataDir) return { kind: 'failed', error: 'That is the folder the data is already in.' };
  const existing = existsSync(dest) && hasAppData(dest);
  const answer = await askConfirm(confirmAction(existing ? `That folder already holds ${APP_DISPLAY_NAME} data` : 'Move your data to this folder?',
    existing
      ? `${shortPath(dest)}\n\nUsing it replaces that folder's list with your current one. The data already there is set aside, not deleted. Your current list is backed up first, and stays in its old folder.`
      : `${shortPath(dest)}\n\nYour list moves there and the app restarts. The old copy stays where it is, with a note.\n\nIf the folder is on a drive that gets unplugged, the app tells you and waits instead of starting an empty list.`,
    existing ? 'Replace and Restart' : 'Move and Restart', existing));
  if (answer !== 0) return { kind: 'cancelled' };
  try {
    if (!backUpNow('safety')) throw new Error('Could not back up the current list first, so nothing was changed.');
    const bytes = encrypt(store.serialize(), dbKey);
    const r = moveData({ appDir, from: dataDir, dest, encrypted: bytes, key: dbKey, replaceExisting: existing, now: Date.now() });
    if (r.movedAside) health.note(null, 'info', `Data already in the new folder was set aside as ${r.movedAside}`);
    // Offered for the Trash once the app has restarted on the new copy.
    writeCleanup(appDir, [
      { dir: dataDir, names: [ENC_FILE, `${ENC_FILE}.prev`, 'MOVED.txt'] },
      ...(r.movedAside ? [{ dir: dest, names: [r.movedAside, `${r.movedAside}.prev`] }] : []),
    ]);
  } catch (err) {
    return { kind: 'failed', error: err instanceof Error ? err.message : 'The data could not be moved.' };
  }
  restoring = true; // nothing saves to the old folder on the way out
  app.relaunch();
  app.exit(0);
  return { kind: 'cancelled' };
}

function lockState(): LockState {
  return lock ? { locked: true, reason: lock.reason, detail: lock.detail } : { locked: false };
}

/** The data key store, with its notes going to the event log. */
const dataKeyStore = (): Promise<KeyStore | null> => keychainStore(appDir, (t) => health.note(null, 'info', t));

let unlocking = false;
async function unlock(text: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!lock || typeof text !== 'string') return { ok: false, error: 'Nothing to unlock.' };
  if (unlocking) return { ok: false, error: 'Already opening.' };
  unlocking = true;
  try {
    if (lock.reason === 'touch_id') {
      const key = awaitingTouchId?.key ?? (lockedWhileRunning ? dbKey : null);
      if (!recoveryMatches(text, key)) {
        return { ok: false, error: 'That is not the recovery key for this data. Check for typos: it is 14 groups of 4 letters and digits.' };
      }
      if (awaitingTouchId) await openHeldList(); else resumeFromLock();
      return { ok: true };
    }
    const opened = await unlockWithRecovery(dataDir, await dataKeyStore(), text.slice(0, 200));
    if (opened.kind !== 'ready') return { ok: false, error: 'Could not open the data.' };
    lock = null; updateReady();
    await startWithStore(opened);
    win?.webContents.reload();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not open the data.' };
  } finally {
    unlocking = false;
  }
}

/** Opens the list held back by the Touch ID screen. */
async function openHeldList(): Promise<void> {
  const held = awaitingTouchId;
  if (!held) return;
  awaitingTouchId = null;
  lock = null; updateReady();
  await startWithStore(held);
  win?.webContents.reload();
}

/**
 * The window came to the front while locked (Dock icon, app switcher, click): tell the lock card, which decides whether
 * to ask (it never asks again right after a cancel). This does not rely on the page seeing a focus event itself.
 */
function askTouchIdIfLocked(): void {
  if (lock?.reason !== 'touch_id' || (awaitingTouchId === null && !lockedWhileRunning)) return;
  if (win && !win.isDestroyed()) win.webContents.send('ask-touch-id');
}

async function unlockWithTouchId(auto: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  // An automatic ask only happens with the window in front, so the system prompt never appears over other windows by itself.
  if (auto && (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized() || !win.isFocused())) {
    health.note(null, 'info', 'Touch ID was not asked automatically: the window was not in front yet');
    return { ok: false, error: '' };
  }
  const waiting = (): boolean => lock?.reason === 'touch_id' && (awaitingTouchId !== null || lockedWhileRunning);
  if (!waiting()) return { ok: false, error: 'Nothing to unlock.' };
  if (unlocking) return { ok: false, error: 'Already opening.' };
  const r = await promptTouchId('unlock the application');
  if (!r.ok) return r;
  if (unlocking || !waiting()) return { ok: true };
  unlocking = true;
  try {
    if (awaitingTouchId) await openHeldList(); else resumeFromLock();
    return { ok: true };
  } finally {
    unlocking = false;
  }
}

function lockInputs(): LockInputs {
  return { touchIdOn: store.getSetting(TOUCH_ID_SETTING) === '1', hasKey: dbKey !== null, lockIdleMinutes: settings().lockIdleMinutes, locked: lock !== null };
}

/** The app menu while the list is locked or not open (template in menutemplate.ts). */
const SIMPLE_MENU = (): Menu => Menu.buildFromTemplate(simpleMenuTemplate(APP_DISPLAY_NAME, app.isPackaged ? () => void uninstallApp() : undefined));

/**
 * Locks the running app (idle, sleep, screen lock). Checks, alerts and pictures pause, and no room name is left on
 * screen: the window goes back to the lock screen, the menu bar item and Dock menu show nothing, shown alerts close.
 */
function lockNow(why: string): void {
  if (!store || !autoLockOn(lockInputs())) return;
  saver?.saveIfChanged();
  lock = { reason: 'touch_id', detail: '' };
  lockedWhileRunning = true;
  scheduler.pause();
  mfcClient.drop();
  for (const n of [...liveNotes]) n.close();
  liveNotes.clear();
  clearTimeout(backOnlineTimer);
  backOnline = [];
  recoveryConfirmedAt = 0;
  // Hover clips are memory only; none is kept while locked.
  clearTimeout(clipHoverTimer);
  clips.clear();
  Menu.setApplicationMenu(SIMPLE_MENU());
  dockKey = '\u0000locked';
  setLiveBadge(0);
  setDockMenu(Menu.buildFromTemplate([]));
  updateTray(true);
  health.note(null, 'info', `Locked (${why})`);
  if (win && !win.isDestroyed()) win.webContents.reload();
}

/** Unlocked after a lock while running: everything picks up again, with a refresh like after a wake. */
function resumeFromLock(): void {
  lock = null; updateReady();
  lockedWhileRunning = false;
  buildMenu();
  dockKey = '';
  updateDock();
  updateTray(true);
  if (win && !win.isDestroyed()) win.webContents.reload();
  awayNext = 'asleep';
  alerter.flush(); // alerts held back while locked, for rooms still live
  void refresh();
}

/** Settings: turning it on needs a successful Touch ID first, so nobody locks themselves out by accident. */
async function setTouchId(on: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!store) return { ok: false, error: 'The data is not open.' };
  if (on !== true) {
    store.setSetting(TOUCH_ID_SETTING, '');
    saver?.saveIfChanged(); // a security setting is saved at once, not a few seconds later
    pushSnapshot();
    return { ok: true };
  }
  if (!dbKey) return { ok: false, error: 'Touch ID needs encrypted data, so the recovery key can open it if Touch ID cannot be used.' };
  if (!touchIdAvailable()) return { ok: false, error: 'This Mac cannot use Touch ID right now.' };
  const r = await promptTouchId('activate Touch ID for opening the application');
  if (!r.ok) return r;
  store.setSetting(TOUCH_ID_SETTING, '1');
  saver?.saveIfChanged();
  health.note(null, 'info', 'Touch ID to open was turned on');
  pushSnapshot();
  return { ok: true };
}

/** How long a copied recovery key stays on the clipboard. */
const CLIPBOARD_CLEAR_MS = 60_000;
let recoveryConfirmedAt = 0;

/** With Touch ID to open turned on, the recovery key (which opens the data on any Mac) needs Touch ID too. */
async function recoveryAllowed(): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!recoveryNeedsTouchId(store.getSetting(TOUCH_ID_SETTING) === '1', recoveryConfirmedAt, Date.now())) return { ok: true };
  const r = await promptTouchId('show the recovery key');
  if (r.ok) recoveryConfirmedAt = Date.now();
  return r;
}

async function startOver(): Promise<void> {
  // Only for data that cannot be opened. Never from the Touch ID lock, where the list is fine and may even be open.
  if (!win || !startOverAllowed(lock?.reason ?? null)) return;
  const answer = await askConfirm(confirmAction('Start over with an empty list?',
    'Your locked data is not deleted: it is moved aside in the data folder, and can be opened later with its recovery key (ask for help with that). You will get a new recovery key.',
    'Start Over', true));
  if (answer !== 0) return;
  const name = setAside(dataDir, Date.now());
  health.note(null, 'warn', `Locked data moved aside as ${name}`);
  const opened = await openStorage(dataDir, await dataKeyStore());
  if (opened.kind !== 'ready') return;
  lock = null; updateReady();
  await startWithStore(opened);
  win.webContents.reload();
}

// ---- Site health and the event log (memory only).
const health = new Health();
const bannerBoard = new BannerBoard();
/** When the last full refresh finished; refreshState forgets it while a run is going. */
let lastFullAt: number | null = null;
/** Developer tools: the condition being pretended, if any. In memory only. */
let simKind: SimKind | null = null;
function bannerState(): { banners: Banner[]; hiddenBanners: number } {
  const counts: Partial<Record<ProviderId, number>> = {};
  const failed: Partial<Record<ProviderId, number>> = {};
  for (const r of roomsNow()) {
    counts[r.provider] = (counts[r.provider] ?? 0) + 1;
    if (r.checkFailed) failed[r.provider] = (failed[r.provider] ?? 0) + 1;
  }
  const input = {
    now: Date.now(), online: net.isOnline(), sites: health.siteInfos(counts, PROVIDERS_READY),
    lastFinished: lastFullAt, nextAt: refreshState.kind === 'idle' ? refreshState.nextAt : null,
    saveError: saver?.lastError ?? null, failedRooms: failed,
    update: updateOffer ? { version: updateOffer.version, current: app.getVersion(), canInstall: updateCanInstall() } : null,
    keys: (keys?.rows() ?? []).map((k) => ({ provider: k.provider, status: k.status, rooms: counts[k.provider] ?? 0 })),
  };
  const all = computeBanners(__DEV_TOOLS__ ? applySimulation(simKind, input) : input);
  const { visible, hidden } = bannerBoard.apply(all);
  return { banners: __DEV_TOOLS__ ? labelSimulated(visible, simKind) : visible, hiddenBanners: hidden };
}
function healthReport(): ReturnType<Health['report']> {
  const counts: Partial<Record<ProviderId, number>> = {};
  for (const r of roomsNow()) counts[r.provider] = (counts[r.provider] ?? 0) + 1;
  return health.report(counts, PROVIDERS_READY, NOT_READY_REASON);
}

// ---- Alerts: a bell-on room going live shows a macOS notification.
function mutedUntil(): MutedUntil {
  const v = store.getSetting('alertsMutedUntil');
  if (v === 'forever') return 'forever';
  const n = Number(v);
  return v && Number.isFinite(n) && n > Date.now() ? n : null;
}

function muteAlerts(choice: MuteChoice): void {
  const until = muteUntil(choice, Date.now());
  store.setSetting('alertsMutedUntil', until === null ? '' : String(until));
  pushSnapshot();
  updateTray(true);
}

/** Notifications are kept referenced until clicked or closed, or macOS may drop their click handlers. */
const liveNotes = new Set<Notification>();
function notify(title: string, body: string, onClick: () => void): void {
  if (!Notification.isSupported() || lock) return; // a run that was going when the app locked does not alert
  const n = new Notification({ title, body, silent: settings().alertSound === 0 });
  liveNotes.add(n);
  n.on('click', () => { liveNotes.delete(n); onClick(); });
  n.on('close', () => liveNotes.delete(n));
  n.show();
}

function sendAlert(alert: Alert): void {
  const generic = settings().genericAlerts === 1;
  const { title, body } = alertText(alert, (p) => PROVIDER_NAMES[p], generic);
  health.note(null, 'info', alert.kind === 'one' ? `Notification sent for cam-${alert.room.id}` : `Grouped notification sent for ${alert.rooms.length} cams`);
  // Generic alerts never open a room in the browser, so nothing with a name appears unasked.
  if (alert.kind === 'one' && !generic) notify(title, body, () => void openRoom(alert.room.id));
  else notify(title, body, () => showWindow());
}

const alerter = new Alerter({
  send: sendAlert,
  markAlerted: (ids, now) => store.markAlerted(ids, now),
  mutedUntil,
  repeatMinutes: () => settings().alertRepeatMinutes,
  group: () => settings().groupAlerts === 1,
  held: () => lock !== null,
});
/** The first full refresh after launch or wake sums up what came online meanwhile. */
let awayNext: 'asleep' | 'closed' | null = 'closed';

let pushQueued = false;
function pushSnapshot(): void {
  if (pushQueued) return;
  pushQueued = true;
  later(() => {
    pushQueued = false;
    if (lock) { updateTray(); return; } // nothing about rooms goes anywhere while locked
    withRoomCache(() => {
      if (win && !win.isDestroyed()) win.webContents.send('snapshot', snapshot());
      updateDock();
      updateTray();
    });
  }, 80);
}

// ---- Dock: live count on the icon, live rooms in its right-click menu. Rebuilt only when the live set changes.
let dockKey = '';
function updateDock(): void {
  const live = roomsNow().filter((r) => r.status === 'live').sort((a, b) => a.username.localeCompare(b.username, undefined, { sensitivity: 'base' }));
  const key = live.map((r) => r.id).join(',');
  if (key === dockKey) return;
  dockKey = key;
  setLiveBadge(live.length);
  const shown = live.slice(0, 15);
  const items: Electron.MenuItemConstructorOptions[] = shown.map((r) => ({ label: r.username, click: () => void openRoom(r.id) }));
  if (live.length > shown.length) items.push({ label: `${live.length - shown.length} more live…`, enabled: false });
  if (items.length) items.push({ type: 'separator' });
  items.push(
    { label: 'Refresh All Cams Now', click: () => void refresh(true) },
  );
  setDockMenu(Menu.buildFromTemplate(items));
}

/** Live pictures, in memory only (never written to disk). */
/** Shrinks a picture to a small square, cropped to the middle. Null when the app cannot read the picture. */
function shrinkPicture(bytes: Uint8Array): { type: string; bytes: Uint8Array } | null {
  try {
    const img = nativeImage.createFromBuffer(Buffer.from(bytes));
    if (img.isEmpty()) return null;
    const { width, height } = img.getSize();
    const side = Math.min(width, height);
    if (side < 1) return null;
    let out = img.crop({ x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 2), width: side, height: side });
    if (side > SAVED_PICTURE_SIDE) out = out.resize({ width: SAVED_PICTURE_SIDE, height: SAVED_PICTURE_SIDE, quality: 'best' });
    const jpeg = out.toJPEG(82);
    return jpeg.length > 0 ? { type: 'image/jpeg', bytes: new Uint8Array(jpeg) } : null;
  } catch {
    return null;
  }
}
const pictures = new PictureSaver({
  store: { pictureInfo: (id) => store.pictureInfo(id), setPicture: (id, pic, now) => store.setPicture(id, pic, now) },
  http: thumbHttp, shrink: shrinkPicture, now: () => Date.now(), onChange: () => pushSnapshot(),
});
/** What every refresh run needs, so the full run and the targeted run cannot drift apart. */
function refreshDeps(): Omit<Parameters<typeof runRefresh>[0], 'onProgress' | 'onlyIds' | 'quietAfterMs' | 'includeQuiet' | 'includeActive' | 'allArchived'> {
  return { store, http, providers: PROVIDERS_READY, onRoomUpdated, onOutcome, keysFor: (p) => BUNDLED_SITE_KEYS[p] ?? keys?.get(p) ?? null, onKeyRejected, onLog, onPicture, shouldStop: stopChecks };
}

/** A check found the performer's own picture: keep it if it is new (whether or not previews are on, while the app is unlocked). */
function onPicture(roomId: number, url: string): void {
  // Only when the data is encrypted: without the Keychain the list is a plain file, and pictures must never go in one.
  if (lock || dbKey === null) return;
  // Only from a host that belongs to the site the answer came from; the refused host, never the address, goes in the log once.
  const room = store.get(roomId);
  if (!room) return;
  const allowed = pictureAllowed(room.provider, url);
  if (!allowed.ok) {
    const label = allowed.host ?? 'an address that is not plain https';
    const seen = `${room.provider}|${label}`;
    if (!refusedPictureHosts.has(seen)) {
      refusedPictureHosts.add(seen);
      health.note(room.provider, 'warn', `Picture not saved: ${PROVIDER_NAMES[room.provider]} named ${label}, which is not one of its known picture hosts`);
    }
    return;
  }
  void pictures.consider(roomId, url);
}
/** Picture hosts already noted as refused this session, so the log says each once. */
const refusedPictureHosts = new Set<string>();

/** How long the pointer must rest on a card before its clip is fetched. */
const CLIP_HOVER_DELAY_MS = 400;
let clipHoverTimer: ReturnType<typeof setTimeout> | undefined;
const clips = new Clips({ http: thumbHttp, providers: PROVIDERS_READY, onChange: () => pushSnapshot() });
const thumbs = new Thumbs({
  http: thumbHttp,
  providers: PROVIDERS_READY,
  onChange: () => pushSnapshot(),
  // The site now shows its "no picture" image: the room has probably gone offline. Check it now.
  onPlaceholder: (id) => checkSoon([id]),
});
/** Live cards the page reports as on screen. Empty while the window is hidden. */
let visibleThumbs = new Set<number>();
let sleeping = false;

function windowShowing(): boolean {
  return !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && !sleeping;
}

// The no-internet banner follows the connection: look every few seconds and redraw when it changes.
let wasOnline = true;
every(() => {
  if (!store) return;
  const online = net.isOnline();
  if (online !== wasOnline) { wasOnline = online; pushSnapshot(); }
}, 5000);

const PICTURE_TICK_MS = 5000;
every(() => {
  if (!store || lock || !legalOk() || !thumbsOn() || !windowShowing() || visibleThumbs.size === 0) return;
  void thumbs.tick(store.list().filter((r) => r.status === 'live' && visibleThumbs.has(r.id)));
}, PICTURE_TICK_MS);

async function waitForNetwork(): Promise<void> {
  while (!net.isOnline()) {
    refreshState = { kind: 'waiting_network' };
    pushSnapshot();
    await new Promise((r) => setTimeout(r, 5000));
  }
}

/** Each room's last known status, to notice a room that returns from Inactive. */
const lastStatus = new Map<number, string>();
let backOnline: BackOnline[] = [];
let backOnlineTimer: ReturnType<typeof setTimeout> | undefined;
function noteBackOnline(room: StoredRoom): void {
  const before = lastStatus.get(room.id);
  lastStatus.set(room.id, room.status);
  const kind = returnKind(before, room.status, room.notify);
  if (!kind || lock) return; // no room names on screen while locked

  backOnline.push({ name: room.username, from: SECTION_NAME[before ?? ''] ?? 'an archive', kind });
  // Rooms that return in the same run are announced together.
  clearTimeout(backOnlineTimer);
  backOnlineTimer = setTimeout(() => {
    const list = backOnline; backOnline = [];
    if (quitting || lock) return;
    const notice = backOnlineNotice(list);
    if (notice && win && !win.isDestroyed()) win.webContents.send('notice', notice);
  }, 1500);
}

const onRoomUpdated = (room: StoredRoom): void => {
  noteBackOnline(room);
  alerter.observe(room);
  if (room.provider === 'myfreecams' && room.providerId) mfcTracked.set(room.providerId, room.id);
  pushSnapshot();
  thumbs.clearFlag(room.id);
  if (room.status !== 'live') { thumbs.forget(room.id); clips.forget(room.id); }
  // A room check gets a first picture for new live rooms, and a fresh one only for cards on screen.
  else if (thumbsOn() && (!thumbs.has(room.id) || (visibleThumbs.has(room.id) && windowShowing() && thumbs.isDue(room)))) void thumbs.fetch(room);
};

function settings(): Settings {
  const read = (key: keyof Settings): number => {
    const lim = SETTING_LIMITS[key];
    const raw = store.getSetting(key);
    const n = raw === null || raw === '' ? NaN : Number(raw); // Number(null) is 0, which is a valid value for some settings
    return Number.isInteger(n) && n >= lim.min && n <= lim.max ? n : lim.default;
  };
  const cascade = normalizeCascade({ liveRecheckMinutes: read('liveRecheckMinutes'), refreshMinutes: read('refreshMinutes'), quietEveryMinutes: read('quietEveryMinutes') });
  return {
    ...cascade, quietAfterDays: read('quietAfterDays'), archiveDays: read('archiveDays'), lockIdleMinutes: read('lockIdleMinutes'),
    alertRepeatMinutes: read('alertRepeatMinutes'), groupAlerts: read('groupAlerts'), alertSound: read('alertSound'),
    blurThumbs: read('blurThumbs'), blurWhenAway: read('blurWhenAway'), hideFromCapture: read('hideFromCapture'), genericAlerts: read('genericAlerts'),
    incognito: read('incognito'), showThumbs: read('showThumbs'), checkUpdates: read('checkUpdates'),
  };
}

function setSetting(key: unknown, value: unknown): Settings {
  if (typeof key !== 'string' || !Object.hasOwn(SETTING_LIMITS, key)) throw new Error('Unknown setting');
  const lim = SETTING_LIMITS[key as keyof Settings];
  if (typeof value !== 'number' || !Number.isInteger(value) || value < lim.min || value > lim.max) throw new Error('Invalid value');
  if (key === 'lockIdleMinutes' && !validLockIdle(value)) throw new Error('Invalid value');
  let reschedule = key === 'refreshMinutes';
  if (isCascadeKey(key)) {
    // A later row is never faster than an earlier one, so one change can move the slower rows too.
    const s = settings();
    const next = applyCascade(s, key, value);
    for (const k of ['liveRecheckMinutes', 'refreshMinutes', 'quietEveryMinutes'] as const) store.setSetting(k, String(next[k]));
    reschedule = next.refreshMinutes !== s.refreshMinutes;
  } else {
    store.setSetting(key, String(value));
  }
  if (key === 'archiveDays') {
    store.archiveWindowMs = value * DAY_MS;
    store.capArchiveTimers(Date.now());
  }
  if (reschedule) {
    scheduler.reschedule();
    // The status line's "next check" follows the new interval.
    if (refreshState.kind === 'idle' && refreshState.lastFinished !== null) {
      refreshState = { ...refreshState, nextAt: refreshState.lastFinished + refreshEveryMs() };
    }
  }
  if (key === 'hideFromCapture') applyCaptureProtection();
  // Pictures off: drop the hover clips held in memory, not just hide them.
  if (key === 'showThumbs' && !thumbsOn()) clips.clear();
  if (key === 'blurThumbs' || key === 'blurWhenAway' || key === 'hideFromCapture') buildMenu();
  pushSnapshot();
  return settings();
}

// ---- Test alert result. macOS gives no way to read the permission, so the person says whether the alert appeared.
let notifAsking = false;
function notifCheckState(): NotifCheck {
  const raw = store.getSetting('notifResult');
  const at = Number(store.getSetting('notifResultAt'));
  return {
    asking: notifAsking,
    result: raw === 'ok' || raw === 'blocked' ? raw : null,
    at: Number.isFinite(at) && at > 0 ? at : null,
  };
}

/** Looks for the supported browsers on this Mac, and redraws when the list changed. */
async function refreshBrowsers(): Promise<void> {
  const found = await installedBrowsers();
  const dflt = systemDefaultBrowser();
  if (found.join('|') !== browsersFound.join('|') || dflt !== defaultBrowserName) { browsersFound = found; defaultBrowserName = dflt; if (store) pushSnapshot(); }
}

// ---- Privacy: hide the window from screen capture, and the quick-hide shortcut.
function applyCaptureProtection(): void {
  if (win && !win.isDestroyed()) win.setContentProtection(!!store && settings().hideFromCapture === 1);
}

function quickHideKey(): string {
  const saved = store.getSetting('quickHideKey');
  return validAccelerator(saved) ? saved : DEFAULT_QUICK_HIDE;
}

/** The shortcut hides the window at once, and shows it again when pressed again. The app keeps running. */
function toggleWindowHidden(): void {
  if (!win || win.isDestroyed()) return;
  if (win.isVisible() && !win.isMinimized()) win.hide(); else showWindow();
}

let quickHideWorks = true;

/** Registers the shortcut. Returns false when another app already has the key combination. */
function applyQuickHide(): boolean {
  globalShortcut.unregisterAll();
  if (!store) return true;
  try { quickHideWorks = globalShortcut.register(quickHideKey(), toggleWindowHidden); } catch { quickHideWorks = false; }
  return quickHideWorks;
}

function setQuickHideKey(value: unknown): { ok: true } | { ok: false; error: string } {
  if (!validAccelerator(value)) return { ok: false, error: 'That key combination is not accepted. Use Command, Control or Option with a letter, number or function key.' };
  const before = quickHideKey();
  store.setSetting('quickHideKey', value);
  if (!applyQuickHide()) {
    store.setSetting('quickHideKey', before);
    applyQuickHide();
    return { ok: false, error: 'Another app already uses that key combination. Try a different one.' };
  }
  pushSnapshot();
  return { ok: true };
}

function setVisible(ids: unknown): void {
  if (!Array.isArray(ids) || ids.length > 500 || !ids.every((n) => Number.isInteger(n) && n > 0)) return;
  visibleThumbs = new Set(ids as number[]);
}

/** When quiet rooms were last included. Launch, wake and ⌘R include them; otherwise about hourly. */
let lastQuietRun = 0;
let includeQuietNext = true;
/** Set by Refresh All Rooms Now: also check archived rooms whose own timer is not due yet. */
let allArchivedNext = false;

const runLog = new RunLog();
const hostStats = () => http.stats();
/** MyFreeCams' connection work during a run, or nothing when it was not used. */
const mfcDuring = (before: MfcStats): { mfc: MfcStats } | Record<string, never> => {
  const d = diffMfcStats(before, mfcClient.stats());
  return d.lookups + d.connects + d.connectFailures > 0 ? { mfc: d } : {};
};

async function runFull(): Promise<number[]> {
  await waitForNetwork();
  const now = Date.now();
  const s = settings();
  const forced = includeQuietNext; // launch, wake and Refresh All Rooms Now check everything that is due or quiet
  const includeQuiet = forced || now - lastQuietRun >= s.quietEveryMinutes * 60_000 - QUIET_EARLY_MS;
  // Live and private rooms have their own faster pass; a scheduled run only adds them when that pass is overdue.
  const includeActive = forced || now - lastActivePass >= s.liveRecheckMinutes * 60_000;
  const allArchived = allArchivedNext;
  includeQuietNext = false;
  allArchivedNext = false;
  if (includeQuiet) lastQuietRun = now;
  let failed = 0;
  let checkedIds: number[] = [];
  alerter.beginRun(awayNext);
  awayNext = null;
  const hostsDuring = runLog.begin(hostStats);
  const mfcBefore = mfcClient.stats();
  try {
    const result = await runRefresh({
      ...refreshDeps(),
      quietAfterMs: s.quietAfterDays * DAY_MS, includeQuiet, includeActive, allArchived,
      onProgress: (phase, done, total, skipped) => {
        refreshState = { kind: 'running', phase, done, total, skipped };
        pushSnapshot();
      },
    });
    failed = result.failed;
    checkedIds = result.ids;
    runLog.add({
      startedAt: now, kind: allArchived ? 'Refresh All Cams Now' : forced ? 'app start, wake or ⌘R' : 'scheduled', durationMs: Date.now() - now,
      stopped: result.stopped, checked: result.checked, failed: result.failed,
      includes: [...(includeQuiet ? ['quiet cams'] : []), ...(allArchived ? ['all archived cams'] : []), ...(includeActive ? [] : ['live and private left out'])],
      timing: result.timing, hosts: hostsDuring(), ...mfcDuring(mfcBefore),
    });
    if (result.stopped) health.note(null, 'info', `Refresh stopped after ${result.checked + result.failed} checks: the app locked or the Mac went to sleep`);
    else health.note(null, 'info', `Refresh done in ${Math.round((Date.now() - now) / 1000)} s: ${result.checked} checked, ${result.failed} failed${includeActive ? '' : ', live and private cams left to their own pass'}${includeQuiet ? ', quiet cams included' : ''}${allArchived ? ', all archived cams included' : ''}`);
  } finally {
    alerter.endRun();
    const finished = Date.now();
    if (includeActive) lastActivePass = finished; // a full run that covered live and private rooms counts as their pass
    lastFullAt = finished;
    refreshState = { kind: 'idle', lastFinished: finished, nextAt: finished + refreshEveryMs(), failedCount: failed };
    pushSnapshot();
  }
  return checkedIds;
}

const passStatus = new ShortPassStatus({ get: () => refreshState, set: (s) => { refreshState = s; }, now: Date.now, intervalMs: () => refreshEveryMs() });

async function runRooms(ids: number[]): Promise<void> {
  const startedAt = Date.now();
  const hostsDuring = runLog.begin(hostStats);
  const mfcBefore = mfcClient.stats();
  passStatus.begin();
  let result: Awaited<ReturnType<typeof runRefresh>>;
  try {
    result = await runRefresh({
      ...refreshDeps(), onlyIds: ids,
      onProgress: (phase, done, total, skipped) => { if (passStatus.progress(phase, done, total, skipped)) pushSnapshot(); },
    });
  } finally {
    if (passStatus.end()) pushSnapshot();
  }
  if (result.checked + result.failed > 0) {
    runLog.add({
      startedAt, kind: 'short pass (live and private cams, or chosen cams)', durationMs: Date.now() - startedAt, stopped: result.stopped,
      checked: result.checked, failed: result.failed, includes: [], timing: result.timing, hosts: hostsDuring(), ...mfcDuring(mfcBefore),
    });
  }
  pushSnapshot();
}

function onLog(provider: ProviderId, text: string, roomId: number): void {
  health.note(provider, 'info', text, roomId);
}

function onKeyRejected(provider: ProviderId): void {
  keys?.markRejected(provider);
  health.note(provider, 'error', 'The site did not accept the saved key');
  pushSnapshot();
}

function onOutcome(provider: ProviderId, outcome: Parameters<Health['record']>[1], roomId: number): void {
  const before = hasProblem(healthReport());
  health.record(provider, outcome, roomId);
  if (hasProblem(healthReport()) !== before) { pushSnapshot(); updateTray(true); }
}

const scheduler = new Scheduler({
  runFull, runRooms, intervalMs: refreshEveryMs,
  // The installed app has no console to read: a failed run goes into the event log (and so into diagnostics).
  onError: (err) => health.note(null, 'error', `A refresh failed: ${err instanceof Error ? err.message : String(err)}`),
});
process.on('unhandledRejection', (err) => {
  health.note(null, 'error', `Unexpected error: ${err instanceof Error ? err.message : String(err)}`);
});
/**
 * A refresh you ask for (launch, wake) checks every group that is due, quiet rooms included. Refresh All Rooms Now
 * (⌘R, the toolbar button) goes further and also checks archived rooms whose own timer has not come due.
 */
const refresh = (everything = false): Promise<void> => {
  if (!legalOk() || lock) return Promise.resolve(); // nothing is checked while locked
  includeQuietNext = true;
  if (everything) allArchivedNext = true;
  return scheduler.requestFull();
};
const checkSoon = (ids: number[]): void => { if (ids.length && legalOk() && !lock) void scheduler.requestRooms(ids); };

// Live, private and password rooms change most often, so they get a short re-check between full refreshes.
// It goes through the same queue, so it never overlaps a full run. It keeps going while the window is
// minimized (status matters for alerts) and pauses while the Mac sleeps.
let lastActivePass = 0;
const ACTIVE_TICK_MS = 15_000;
every(() => {
  if (!store || sleeping || lock || scheduler.busy) return;
  if (Date.now() - lastActivePass < settings().liveRecheckMinutes * 60_000) return;
  lastActivePass = Date.now();
  const ids = store.list()
    .filter((r) => (r.status === 'live' || r.status === 'private' || r.status === 'password') && PROVIDERS_READY[r.provider])
    .map((r) => r.id);
  checkSoon(ids);
}, ACTIVE_TICK_MS);

async function importRoomList(): Promise<ImportResult | null> {
  if (!win) return null;
  const pick = await dialog.showOpenDialog(win, {
    title: 'Import cam list',
    properties: ['openFile'],
    filters: [{ name: 'Text', extensions: ['txt', 'text', 'csv', 'md'] }],
  });
  const path = pick.filePaths[0];
  if (pick.canceled || !path) return null;
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    tellFailure('Could not import the cam list', err);
    return null;
  }
  const { added, alreadyThere, favorites, unrecognised, addedIds } = importCamText(store, text, Date.now());
  pushSnapshot();
  if (favorites) updateTray(true);
  checkSoon(addedIds);
  return { added, alreadyThere, favorites, unrecognised };
}

/** Adds rooms from pasted text: links separated by spaces or line breaks. */
function addRooms(text: unknown): AddLineResult[] {
  if (typeof text !== 'string') throw new Error('Invalid text');
  const results: AddLineResult[] = [];
  const newIds: number[] = [];
  for (const token of text.slice(0, 100_000).split(/\s+/).filter(Boolean)) {
    const room = parseRoomLine(token);
    if (!room) {
      results.push({ input: token, outcome: classifyNonRoom(token) });
      continue;
    }
    const { addedIds } = store.add([room], Date.now());
    newIds.push(...addedIds);
    results.push({ input: token, outcome: addedIds.length ? 'added' : 'already', name: room.username });
  }
  pushSnapshot();
  checkSoon(newIds);
  return results;
}

async function deleteRoom(id: number): Promise<boolean> {
  const room = store.get(id);
  if (!room || !win) return false;
  const answer = await askConfirm(confirmAction(`Delete ${room.username}?`, "This can't be undone.", 'Delete', true));
  if (answer !== 0) return false;
  store.delete(id);
  thumbs.forget(id);
  clips.forget(id);
  alerter.forget(id);
  pushSnapshot();
  return true;
}

async function openRoom(id: number): Promise<void> {
  const room = store.get(id);
  if (!room) return;
  await openInBrowser([openUrl(room.provider, room.username, BUNDLED_SITE_KEYS)], browserChoice(), settings().incognito === 1);
  // You clicked it, so make sure the card is right: a quick re-check in the background.
  checkSoon([room.id]);
}

/** Saves every room's link to a text file, one per line: the plain-text safety net, and what Import reads. */
async function exportRoomList(): Promise<boolean> {
  if (!win) return false;
  const date = new Date().toISOString().slice(0, 10);
  const pick = await dialog.showSaveDialog(win, {
    title: 'Export cam list',
    defaultPath: join(app.getPath('documents'), `${APP_NAME} cams ${date}.txt`),
    filters: [{ name: 'Text', extensions: ['txt'] }],
  });
  if (pick.canceled || !pick.filePath) return false;
  const text = formatCamList(store.list().map((r) => ({ provider: r.provider, username: r.username, favorite: r.notify })), date, APP_DISPLAY_NAME);
  try {
    await writeFile(pick.filePath, text, 'utf8');
  } catch (err) {
    tellFailure('Could not export the cam list', err);
    return false;
  }
  return true;
}

/** Shows a short notice in the window and notes the error, for actions started from a menu (nothing else would say). */
function tellFailure(title: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  health.note(null, 'error', `${title}: ${message}`);
  if (win && !win.isDestroyed()) win.webContents.send('notice', { title, sub: 'The file could not be read or written. Try another folder.' });
}

/** Saves a diagnostics file: settings, site health and recent events, with room names, links and paths removed. */
function diagnosticsText(): string {
  const rooms = store.list();
  const checks: Partial<Record<ProviderId, { checks: number; failures: number }>> = {};
  for (const p of Object.keys(PROVIDERS_READY) as ProviderId[]) checks[p] = health.counts(p);
  const text = buildDiagnostics({
    generatedAt: Date.now(), secrets: [...(keys?.secrets() ?? []), ...bundledSecrets()],
    paths: { '<data folder>': dataDir, '<app folder>': appDir, '<backup folder>': backupDir() },
    app: {
      version: app.getVersion(), electron: process.versions.electron ?? '', node: process.versions.node,
      os: process.platform === 'darwin' ? `macOS ${process.getSystemVersion()}` : `${process.platform} ${release()}`,
      arch: process.arch, installed: app.isPackaged,
    },
    settings: settings(),
    alerts: { muted: isMuted(mutedUntil(), Date.now()), bellsOn: rooms.filter((r) => r.notify).length },
    rooms, health: healthReport(), checks,
    gaps: { ...http.gaps(), ...Object.fromEntries(Object.entries(thumbHttp.gaps()).map(([h, g]) => [`${h} (pictures)`, g])) },
    log: health.entries(),
    runs: runLog.list(),
  });
  return text;
}

async function exportDiagnostics(): Promise<boolean> {
  if (!win) return false;
  const date = new Date().toISOString().slice(0, 10);
  const pick = await dialog.showSaveDialog(win, {
    title: 'Export diagnostics',
    defaultPath: join(app.getPath('documents'), `${APP_NAME} diagnostics ${date}.txt`),
    filters: [{ name: 'Text', extensions: ['txt'] }],
  });
  if (pick.canceled || !pick.filePath) return false;
  try {
    await writeFile(pick.filePath, diagnosticsText(), 'utf8');
  } catch (err) {
    tellFailure('Could not save the diagnostics', err);
    return false;
  }
  return true;
}

// ---- Menu bar item: glyph, live count, and a short list. Rebuilt when something it shows changes.
let tray: Tray | null = null;
let trayKey = '';
const glyphCache = new Map<TrayGlyph, Electron.NativeImage>();
function glyph(name: TrayGlyph): Electron.NativeImage {
  let img = glyphCache.get(name);
  if (!img) {
    img = nativeImage.createEmpty();
    img.addRepresentation({ scaleFactor: 1, dataURL: TRAY_GLYPHS[name].x1 });
    img.addRepresentation({ scaleFactor: 2, dataURL: TRAY_GLYPHS[name].x2 });
    // Black glyphs are templates, so macOS draws them white on a dark menu bar.
    img.setTemplateImage(true);
    glyphCache.set(name, img);
  }
  return img;
}
const faviconCache = new Map<ProviderId, Electron.NativeImage>();
function menuFavicon(p: ProviderId): Electron.NativeImage | undefined {
  const src = PROVIDER_ICONS[PROVIDER_NAMES[p]];
  if (!src) return undefined;
  let img = faviconCache.get(p);
  if (!img) {
    img = nativeImage.createFromDataURL(src).resize({ width: 16, height: 16, quality: 'best' });
    faviconCache.set(p, img);
  }
  return img;
}

function runTrayAction(a: TrayAction): void {
  switch (a.kind) {
    case 'open': void openRoom(a.id); break;
    case 'show': showWindow(); break;
    case 'settings': showWindow(); win?.webContents.send('open-settings'); break;
    case 'quit': app.quit(); break;
    case 'mute': muteAlerts(a.choice); break;
    case 'unmute': muteAlerts('off'); break;
  }
}

function toMenuItem(item: TrayItem): Electron.MenuItemConstructorOptions {
  switch (item.type) {
    case 'separator': return { type: 'separator' };
    case 'header': return { label: item.label, enabled: false };
    case 'room': {
      const icon = menuFavicon(item.provider);
      return { label: item.label, sublabel: item.sublabel, ...(icon ? { icon } : {}), click: () => runTrayAction(item.action) };
    }
    case 'item': return {
      label: item.label, enabled: item.enabled ?? true, click: () => runTrayAction(item.action),
      ...(item.accelerator ? { accelerator: item.accelerator, registerAccelerator: false } : {}),
    };
    case 'submenu': return { label: item.label, submenu: item.items.map((s) => ({ label: s.label, click: () => runTrayAction(s.action) })) };
  }
}

/** Rebuilds the menu bar item if what it shows has changed (times are rounded to the minute). */
function updateTray(force = false): void {
  if (!tray || !store) return;
  if (lock) {
    if (!force && trayKey === 'locked') return;
    trayKey = 'locked';
    tray.setImage(glyph('dim'));
    tray.setTitle('');
    tray.setToolTip(`${APP_DISPLAY_NAME} is locked`);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: `${APP_DISPLAY_NAME} is locked`, enabled: false },
      { type: 'separator' },
      { label: 'Unlock…', click: () => showWindow() },
      { label: `Quit ${APP_DISPLAY_NAME}`, click: () => app.quit() },
    ]));
    return;
  }
  const now = Date.now();
  const live = store.list().filter((r) => r.status === 'live');
  const view = trayView({
    live, now, mutedUntil: mutedUntil(), problem: hasProblem(healthReport()),
    nextAt: refreshState.kind === 'idle' ? refreshState.nextAt : null,
    checking: statusChecksRunning(refreshState),
  });
  const key = JSON.stringify(view);
  if (!force && key === trayKey) return;
  trayKey = key;
  tray.setImage(glyph(view.glyph));
  tray.setTitle(view.title, { fontType: 'monospacedDigit' });
  tray.setToolTip(view.tooltip);
  tray.setContextMenu(Menu.buildFromTemplate(view.items.map(toMenuItem)));
}

function createTray(): void {
  if (process.platform !== 'darwin') return;
  tray = new Tray(glyph('dim'));
  updateTray(true);
  // Times in the list ("22m+") and an ending mute are kept current.
  every(() => updateTray(), 30_000);
}

function roomIdArg(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) throw new Error('Invalid cam id');
  return value;
}

/** True when a request comes from the app's own page, not anything else. */
function fromOwnPage(e: Electron.IpcMainInvokeEvent): boolean {
  const url = e.senderFrame?.url ?? '';
  return !!win && e.sender === win.webContents && url.startsWith('file://') && url.endsWith('/renderer/index.html');
}

/** Registers a handler that refuses requests from anywhere but the app's own page. */
/** The app's own confirmation window: the page draws it and answers with the button's index (src/shared/confirm.ts). */
const confirmBroker = new ConfirmBroker((offer) => {
  if (!win || win.isDestroyed()) return false;
  if (!win.isVisible()) showWindow();
  win.webContents.send('confirm:ask', offer);
  return true;
});
/** Asks a question in the app's own window and waits. Resolves with the button's index, or the cancel button's if the window goes away. */
export function askConfirm(request: ConfirmRequest): Promise<number> { return confirmBroker.ask(request); }

/**
 * Started from the disk image, Downloads or anywhere else outside Applications: offer to move (or copy, from the disk image) the
 * app there, because a copy anywhere else cannot update itself. "Not now" asks again on every open (owner, 2026-12-11).
 * Electron does the move and relaunches the new copy; an older copy in Applications is replaced, one that is open is left alone.
 * LCC_FAKE_APP_LOCATION=downloads|image shows the question from a developer build, and then moves nothing.
 */
/** The move question is asked once per start, after the data is open. */
let moveOffered = false;
async function offerMoveToApplications(): Promise<void> {
  const fake = !app.isPackaged ? process.env.LCC_FAKE_APP_LOCATION : undefined;
  if (process.platform !== 'darwin' || (!app.isPackaged && fake === undefined)) return;
  if (app.isPackaged && app.isInApplicationsFolder()) return;
  const bundle = fake ? (fake === 'image' ? `/Volumes/${APP_DISPLAY_NAME} 1.0.0/${APP_DISPLAY_NAME}.app` : join(homedir(), 'Downloads', `${APP_DISPLAY_NAME}.app`)) : bundlePath(process.execPath);
  if (!bundle) return;
  const answer = await askConfirm(moveQuestion(describePlace(bundle, homedir()), APP_DISPLAY_NAME));
  if (answer !== 1) return;
  const note = (title: string, sub: string): void => { if (win && !win.isDestroyed()) win.webContents.send('notice', { title, sub }); };
  if (fake) { note('Sample only', 'In a developer build nothing is moved.'); return; }
  try {
    // On success the app quits and the copy in Applications opens.
    const moved = app.moveToApplicationsFolder({ conflictHandler: replaceOnConflict });
    if (!moved) note('The app was not moved', `Drag ${APP_DISPLAY_NAME} onto Applications yourself. If a copy in Applications is open, quit it first.`);
  } catch (e) {
    health.note(null, 'warn', `Move to Applications failed: ${e instanceof Error ? e.message : String(e)}`);
    note('The app was not moved', `Drag ${APP_DISPLAY_NAME} onto Applications yourself.`);
  }
}

/**
 * "Uninstall Live & On Cam…" in the app menu: one question, then the app (and, if asked, the data, backups, preferences
 * and the Keychain key) is removed and the app quits. Only an installed app does this: a developer build never trashes itself.
 */
let uninstalling = false;
async function uninstallApp(): Promise<void> {
  if (!app.isPackaged || process.platform !== 'darwin' || uninstalling) return;
  const answer = await askConfirm(uninstallQuestion(APP_DISPLAY_NAME));
  if (answer !== 0 && answer !== 1) return;
  // Deleting the data cannot be undone, so it is asked a second time; Cancel there ends the whole uninstall.
  if (answer === 0 && (await askConfirm(uninstallDataQuestion())) !== 0) return;
  uninstalling = true;
  restoring = true; // nothing saves or backs up on the way out, so nothing reappears in a folder that was just removed
  scheduler.pause();
  mfcClient.drop();
  const plan = planUninstall(answer === 0 ? 'all' : 'app', {
    appDir, dataDir, backupDir: backupDir(), backupDirChosen: readBackupLocation(appDir) !== null,
    defaultBackupDir: join(app.getPath('appData'), BACKUP_FOLDER), home: homedir(),
    bundle: bundlePath(process.execPath), bundleId: BUNDLE_ID,
  }, realFs);
  const result = await runUninstall(plan, {
    ...realRunner,
    trash: (p) => shell.trashItem(p),
    deleteKeychainItem: (label) => deleteKeychainItemMac(label, (args) => new Promise((resolve) => {
      execFile('security', args, (err, _out, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, text: String(stderr || err?.message || '') }));
    })),
  });
  if (result.problems.length > 0) await askConfirm(uninstallProblemText(result, APP_DISPLAY_NAME));
  app.exit(0);
}

// ---- Updates. The check asks GitHub once a day and sends nothing about the person. Nothing installs until
// the person presses Update; every download is checked against the pinned update key before anything is opened.
const UPDATE_EVERY_MS = 24 * 60 * 60 * 1000;
let updateOffer: UpdateInfo | null = null;
let updateChecking = false;
let updateBusy = false;
let updateError: 'offline' | 'server' | null = null;
const updateRunner: Run = (cmd, args) => new Promise((resolve, reject) => {
  execFile(cmd, args, { maxBuffer: 4_000_000, timeout: 180_000 }, (err, stdout, stderr) => {
    if (err) reject(Object.assign(err, { stdout: String(stdout), stderr: String(stderr) }));
    else resolve({ stdout: String(stdout) });
  });
});
function updateCanInstall(): boolean {
  if (!(app.isPackaged && process.platform === 'darwin' && UPDATE_PUBLIC_KEYS.length > 0 && process.arch === 'arm64' && !process.env.LCC_DATA_DIR)) return false;
  // The swap replaces the app in its folder, so that folder must be writable by this account: not for a standard (non-admin)
  // account in /Applications, nor for a copy macOS runs from a read-only place because it was opened without being moved.
  const installed = bundlePath(process.execPath);
  if (!installed || !installed.endsWith('.app')) return false;
  try { accessSync(dirname(installed), fsConstants.W_OK); return true; } catch { return false; }
}
function updateLastChecked(): number | null {
  const n = Number(store?.getSetting('updateLastCheck'));
  return Number.isFinite(n) && n > 0 ? n : null;
}
function updateView(): UpdateView {
  const offer = updateOffer;
  const status = updateBusy ? 'Updating…' : updateChecking ? 'Checking…' : offer ? `Version ${offer.version} is available${updateCanInstall() ? '' : '. Download it from the release page'}` : updateError ? UPDATE_ERROR_TEXT[updateError] : updateLastChecked() ? 'Up to date' : 'Not checked yet';
  return { available: offer ? { version: offer.version } : null, lastCheckedAt: updateLastChecked(), status, busy: updateChecking || updateBusy, canInstall: updateCanInstall() };
}
async function checkForUpdates(manual: boolean): Promise<void> {
  if (updateChecking || updateBusy || !store || !legalOk()) return;
  if (!manual && settings().checkUpdates !== 1) return;
  updateChecking = true;
  pushSnapshot();
  const r = await checkLatest(fetch as unknown as Fetch, app.getVersion(), process.arch, AbortSignal.timeout(20_000));
  updateChecking = false;
  if (r.kind === 'error') updateError = r.reason; else { updateError = null; updateOffer = r.kind === 'available' ? r.info : null; }
  if (r.kind !== 'error') { store.setSetting('updateLastCheck', String(Date.now())); saver?.saveIfChanged(); }
  pushSnapshot();
}
/** "Check for Updates…" in the app menu: the same check as Settings > Updates, with a short notice for the answer. */
async function checkForUpdatesFromMenu(): Promise<void> {
  showWindow();
  if (!store || !legalOk()) return; // the lock screen or the terms are showing
  // Always answered in the app's own window, which stays until closed (a notice at the bottom of the page was missed in the clean-Mac test, 2026-12-16).
  const tell = (r: MenuCheck): void => { const w = menuCheckWindow(r, app.getVersion()); if (w) void askConfirm(w); };
  if (updateBusy) return tell({ kind: 'busy', what: 'installing' });
  if (updateChecking) return tell({ kind: 'busy', what: 'checking' });
  await checkForUpdates(true);
  if (updateError) tell({ kind: 'error', reason: updateError });
  else if (updateOffer) { if (updateCanInstall()) void installUpdate(); else tell({ kind: 'available', version: updateOffer.version, canInstall: false }); }
  else tell({ kind: 'none' });
}
let updateTimers = false;
function startUpdateChecks(): void {
  if (updateTimers) return;
  updateTimers = true;
  const tick = (): void => {
    try {
      const last = updateLastChecked();
      if (settings().checkUpdates === 1 && (last === null || Date.now() - last >= UPDATE_EVERY_MS)) void checkForUpdates(false);
    } catch { /* locked or not open yet: the next tick tries again */ }
  };
  setTimeout(tick, 30_000).unref();
  setInterval(tick, 60 * 60 * 1000).unref();
}
const startedFile = (): string => join(appDir, 'update-started.txt');
const resultFile = (): string => join(appDir, 'update-result.txt');
/**
 * Tells a pending update helper that this version is running ("starting", written before the data opens, so a Keychain
 * password prompt does not look like a failed start) and later that its window has loaded ("ready").
 */
function markUpdateStep(state: 'starting' | 'ready'): void {
  try {
    // Written to a temporary file and renamed, so the helper never reads a half-written marker.
    const tmp = `${startedFile()}.tmp`;
    writeFileSync(tmp, `${state} ${app.getVersion()} ${process.pid}`);
    renameSync(tmp, startedFile());
  } catch { /* if no marker can be written the helper stops this app by its process and rolls back, data included */ }
}
let pageLoaded = false;
/** Tells a pending update helper the new version is up. Only when the data is open (or waiting for Touch ID): a recovery or lock screen is not "ready". */
function updateReady(): void {
  if (pageLoaded && (lock === null || lock.reason === 'touch_id')) markUpdateStep('ready');
}
/** A few seconds after the window loads (the helper may still be writing its result): shows how the last update ended and clears leftovers. */
function showUpdateResult(): void {
  let text: string;
  try { text = readFileSync(resultFile(), 'utf8'); } catch { return; }
  const r = parseResult(text);
  if (!r) { try { rmSync(resultFile(), { force: true }); } catch { /* ignore */ } return; }
  try { rmSync(resultFile(), { force: true }); } catch { /* shown once at most */ }
  // Only when the update ended cleanly are the hidden copies and the data copy not needed any more. After a failure one of
  // them may be the only working app (the message says where), so they stay.
  if (r.kind !== 'failed') try {
    for (const n of ['update-before.lcdb', 'update-before.lcdb.prev', 'update-before.lcdb.tmp']) rmSync(join(appDir, n), { force: true });
    const parent = app.isPackaged ? dirname(bundlePath(process.execPath) ?? '') : '';
    if (parent && parent !== '.') for (const n of readdirSync(parent)) if (/^\.LiveOnCam-(new|old)-.+\.app(\.bad)?$/.test(n)) rmSync(join(parent, n), { recursive: true, force: true });
    for (const n of readdirSync(app.getPath('temp'))) if (/^LiveOnCam-update-/.test(n)) rmSync(join(app.getPath('temp'), n), { recursive: true, force: true });
  } catch { /* leftovers are harmless; the next update clears them */ }
  const m = resultMessage(r, app.getVersion());
  if ('notice' in m) { if (win && !win.isDestroyed()) win.webContents.send('notice', m.notice); }
  else void askConfirm(m.window);
}
/** The progress window: drawn by the page, kept here so a reload of the page draws it again. Null closes it. */
let progressView: ProgressView | null = null;
function setProgress(view: ProgressView | null): void {
  if (view && progressProblem(view)) return;
  progressView = view;
  if (win && !win.isDestroyed()) win.webContents.send('progress:show', view);
}
async function installUpdate(): Promise<void> {
  const info = updateOffer;
  if (!info || updateBusy || !updateCanInstall()) return;
  const answer = await askConfirm(updateQuestion(APP_DISPLAY_NAME, app.getVersion(), info.version));
  if (answer !== 1) return;
  updateBusy = true;
  pushSnapshot();
  const steps = [UPDATE_STEPS.download, UPDATE_STEPS.check, UPDATE_STEPS.replace, UPDATE_STEPS.restart];
  const show = (current: number, fraction: number | null, text = `Version ${info.version}. Please leave the app open.`): void =>
    setProgress({ title: `Updating ${APP_DISPLAY_NAME}`, text, steps, current, fraction, note: UPDATE_KEYCHAIN_NOTE });
  let lastDraw = 0;
  const installed = bundlePath(process.execPath);
  let work = '';
  let staged = '';
  try {
    work = await mkdtemp(join(app.getPath('temp'), 'LiveOnCam-update-'));
    if (!installed || !installed.endsWith('.app')) throw new Error('This copy of the app is not installed in a folder, so it cannot replace itself.');
    const parent = dirname(installed);
    try { accessSync(parent, fsConstants.W_OK); } catch { throw new Error(`The folder “${parent}” cannot be written to by this account.`); }
    show(0, 0);
    const { dmgPath } = await downloadVerified(fetch as unknown as Fetch, info, UPDATE_PUBLIC_KEYS, work, (done, total) => {
      const now = Date.now();
      if (now - lastDraw < 250) return; // at most four redraws a second
      lastDraw = now;
      show(0, total ? done / total : null);
    }, () => show(1, null));
    staged = join(parent, `.LiveOnCam-new-${info.version}.app`);
    await stageApp(updateRunner, dmgPath, { runningApp: installed, expectedId: BUNDLE_ID, version: info.version, dest: staged, mount: join(work, 'mount') });
    // A copy of the data as it is now, put back if the update is rolled back (a new version may have changed the data's format).
    const before = join(appDir, 'update-before.lcdb');
    saver?.saveIfChanged();
    const encryptedNow = saver && existsSync(join(dataDir, ENC_FILE)) ? saver.encrypted() : null;
    if (encryptedNow) {
      writeAtomic(before, encryptedNow);
      backUpNow('safety');
    }
    show(2, null);
    const script = join(work, 'swap.sh');
    writeFileSync(script, swapScript({
      pid: process.pid, appPath: installed, newPath: staged, oldPath: join(parent, `.LiveOnCam-old-${app.getVersion()}.app`),
      startedFile: startedFile(), resultFile: resultFile(), version: info.version,
      ...(encryptedNow ? { restoreFrom: before, restoreTo: join(dataDir, ENC_FILE) } : {}), startWaitSeconds: 60, readyWaitSeconds: 600, quitWaitSeconds: 30,
    }), { mode: 0o700 });
    show(3, null, `${APP_DISPLAY_NAME} reopens as version ${info.version}.`);
    spawn('/bin/sh', [script], { detached: true, stdio: 'ignore' }).unref();
    app.quit();
  } catch (e) {
    updateBusy = false;
    setProgress(null);
    if (work) await rm(work, { recursive: true, force: true }).catch(() => undefined);
    if (staged) await rm(staged, { recursive: true, force: true }).catch(() => undefined);
    const why = e instanceof Error ? e.message : String(e);
    pushSnapshot();
    if (await askConfirm(updateFailed(app.getVersion(), why)) === 0) clipboard.writeText(`${APP_DISPLAY_NAME} ${app.getVersion()}: update to ${info.version} failed: ${why}`);
  }
}

function handle(channel: string, fn: (...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, (e, ...args: unknown[]) => {
    if (!fromOwnPage(e)) throw new Error('Request refused');
    // While locked only the lock screens' own requests are answered.
    if (lock && !channel.startsWith('startup:') && !channel.startsWith('folder:') && channel !== 'app:quit' && !channel.startsWith('confirm:')) throw new Error('Locked');
    return fn(...args);
  });
}

function registerIpc(): void {
  handle('startup:state', () => lockState());
  handle('startup:unlock', (text: unknown) => unlock(text));
  handle('startup:touchId', (auto: unknown) => unlockWithTouchId(auto === true));
  handle('security:touchId', (on: unknown) => setTouchId(on));
  handle('startup:startOver', () => startOver());
  handle('app:quit', () => app.quit());
  handle('legal:accept', () => acceptLegal());
  handle('browser:set', (value: unknown) => {
    if (!validBrowser(value)) throw new Error('Unknown browser');
    store.setSetting('browser', value);
    pushSnapshot();
  });
  handle('confirm:answer', (id: unknown, index: unknown) => { confirmBroker.answer(id, index); });
  handle('privacy:quickHideKey', (accelerator: unknown) => setQuickHideKey(accelerator));
  if (__DEV_TOOLS__) {
    handle('dev:simulate', (kind: unknown) => { simKind = parseSim(kind); pushSnapshot(); });
    handle('dev:sampleConfirm', async (which: unknown) => {
      const samples: Record<string, ConfirmRequest> = {
        move: { title: 'Move to Applications?', text: `${APP_DISPLAY_NAME} is running from your Downloads folder. In Applications it can update itself.`,
          buttons: [{ label: 'Not now' }, { label: 'Move to Applications', kind: 'primary' }], defaultIndex: 1, cancelIndex: 0 },
        update: { title: 'Update available', text: 'Version 1.1.0 is ready. You have 1.0.0.\n\n**What changes:** nothing about your cams or settings.',
          buttons: [{ label: 'Later' }, { label: 'Update', kind: 'primary' }], defaultIndex: 1, cancelIndex: 0 },
        failed: { title: 'The update was not installed', text: 'The download did not carry the expected signature, so it was deleted. Nothing changed: you still have 1.0.0.',
          buttons: [{ label: 'Copy details' }, { label: 'Close', kind: 'primary' }], defaultIndex: 1, cancelIndex: 1, badge: 'problem' },
        uninstall: { title: `Uninstall ${APP_DISPLAY_NAME}?`, text: '**Remove app only** keeps your cams and settings on this Mac, in case you install it again.\n\n**Remove app and data** also deletes your cams, favorites, settings, backups and the encryption key. It cannot be undone. Cam lists you exported are kept.',
          buttons: [{ label: 'Remove app and data', kind: 'danger' }, { label: 'Remove app only' }, { label: 'Cancel', kind: 'primary' }], defaultIndex: 2, cancelIndex: 2, stacked: true },
      };
      if (which === 'progress') {
        // Made-up progress: every step in turn, then it closes. Nothing is downloaded or changed.
        const steps = [UPDATE_STEPS.download, UPDATE_STEPS.check, UPDATE_STEPS.replace, UPDATE_STEPS.restart];
        const view = (current: number, fraction: number | null): ProgressView => ({ title: `Updating ${APP_DISPLAY_NAME}`, text: 'Version 1.1.0. Please leave the app open.', steps, current, fraction, note: UPDATE_KEYCHAIN_NOTE });
        for (let i = 0; i <= 10; i++) { setProgress(view(0, i / 10)); await new Promise((r) => setTimeout(r, 250)); }
        for (const s of [1, 2, 3]) { setProgress(view(s, null)); await new Promise((r) => setTimeout(r, 1000)); }
        setProgress(null);
        return;
      }
      const sample = samples[String(which)];
      if (!sample) return;
      const i = await askConfirm(sample);
      if (win && !win.isDestroyed()) win.webContents.send('notice', { title: 'Sample confirmation', sub: i < 0 ? 'Dismissed.' : `You chose: ${sample.buttons[i]?.label ?? '?'}.` });
    });
    handle('dev:resetLegal', () => {
      store.setSetting('legalVersion', '');
      store.setSetting('legalAcceptedAt', '');
      saver?.saveNow();
      pushSnapshot();
    });
    handle('dev:sampleNotice', (kind: unknown) => {
      const notice = backOnlineNotice([{ name: 'sample_room', from: kind === 'now_public' ? 'Private & Password' : 'Inactive', kind: kind === 'now_public' ? 'public' : 'archive' }]);
      if (notice && win && !win.isDestroyed()) win.webContents.send('notice', notice);
      // As if the room had its bell on: the same macOS alert a real bell room gets (the sound setting applies; mute is not applied, so a test always shows).
      const { title, body } = alertText({ kind: 'one', room: { id: 0, username: 'sample_room', provider: 'chaturbate', status: 'live', notify: true, lastAlertAt: null } }, (pid) => PROVIDER_NAMES[pid], settings().genericAlerts === 1);
      notify(title, body, () => showWindow());
    });
  }
  handle('security:recoveryKey', async () => {
    if (!dbKey) return { ok: false, error: 'There is no recovery key: the data is not encrypted.' };
    const r = await recoveryAllowed();
    return r.ok ? { ok: true, key: recoveryKey(dbKey) } : r;
  });
  handle('security:copyRecoveryKey', async () => {
    if (!dbKey) return { ok: false, error: 'There is no recovery key.' };
    const r = await recoveryAllowed();
    if (!r.ok) return r;
    const key = recoveryKey(dbKey);
    clipboard.writeText(key);
    // Taken off the clipboard after a minute, unless something else was copied since.
    later(() => { void Promise.resolve(clipboard.readText()).then((now) => { if (now === key) void clipboard.writeText(''); }); }, CLIPBOARD_CLEAR_MS);
    return { ok: true };
  });
  handle('security:recoverySeen', () => { store.setSetting(RECOVERY_SEEN, '1'); pushSnapshot(); });
  handle('data:show', () => void shell.openPath(dataDir));
  handle('data:choose', () => chooseDataFolder());
  handle('backups:choose', () => chooseBackupFolder());
  handle('backups:default', () => useDefaultBackupFolder());
  handle('cleanup:answer', async (trash: unknown) => {
    const items = readCleanup(appDir, dataDir);
    pendingCleanup = [];
    clearCleanup(appDir);
    if (trash === true) {
      const n = await trashCleanup(items, appDir, (p) => shell.trashItem(p));
      health.note(null, 'info', `Old data copy moved to the Trash (${n} file${n === 1 ? '' : 's'})`);
    }
    pushSnapshot();
  });
  const keyedProvider = (p: unknown): ProviderId => {
    if (typeof p !== 'string' || !keys?.providers().includes(p as ProviderId)) throw new Error('That site does not use a key.');
    return p as ProviderId;
  };
  handle('keys:set', async (p: unknown, field: unknown, value: unknown) => {
    if (typeof field !== 'string') throw new Error('Unknown key field.');
    await keys?.set(keyedProvider(p), field, value);
    keys?.skip(keyedProvider(p), false);
    void scheduler.requestFull();
    pushSnapshot();
  });
  handle('keys:remove', (p: unknown) => { keys?.clear(keyedProvider(p)); pushSnapshot(); });
  handle('keys:skip', (p: unknown, skip: unknown) => { keys?.skip(keyedProvider(p), skip === true); pushSnapshot(); });
  handle('folder:retry', () => {
    if (lock?.reason !== 'no_folder') return { ok: false, error: 'Nothing to retry.' };
    const problem = folderProblem(dataDir);
    if (problem) return { ok: false, error: problem };
    app.relaunch(); app.exit(0);
    return { ok: true };
  });
  handle('folder:useDefault', async () => {
    if (lock?.reason !== 'no_folder' || !win) return;
    const answer = await askConfirm(confirmAction('Use the default folder?',
      `Your list in ${shortPath(dataDir)} is not touched. The app opens the data in its default folder, or an empty list if there is none.`,
      'Use Default Folder', false));
    if (answer !== 0) return;
    writeLocation(appDir, null);
    app.relaunch(); app.exit(0);
  });
  handle('backups:now', () => backUpNow());
  handle('backups:show', () => {
    const newest = listBackups(backupDir())[0];
    if (newest) shell.showItemInFolder(newest.path);
    else if (existsSync(backupDir())) void shell.openPath(backupDir());
  });
  handle('backups:restore', (text: unknown) => restoreBackup(text));
  handle('snapshot:get', () => snapshot());
  handle('refresh:now', () => refresh(true));
  handle('room:open', (id: unknown) => openRoom(roomIdArg(id)));
  handle('rooms:export', () => exportRoomList());
  handle('rooms:import', () => importRoomList());
  handle('room:notify', (id: unknown, on: unknown) => {
    const roomId = roomIdArg(id);
    if (typeof on !== 'boolean') throw new Error('Invalid value');
    store.setNotify(roomId, on);
    pushSnapshot();
    updateTray(true);
  });
  handle('alerts:mute', (choice: unknown) => {
    if (!isMuteChoice(choice)) throw new Error('Invalid choice');
    muteAlerts(choice);
  });
  handle('alerts:test', () => {
    notify('Test notification', `Notifications from ${APP_DISPLAY_NAME} are working.`, () => showWindow());
    notifAsking = true;
    pushSnapshot();
  });
  handle('alerts:testAnswer', (appeared: unknown) => {
    if (typeof appeared !== 'boolean') throw new Error('Invalid answer');
    store.setSetting('notifResult', appeared ? 'ok' : 'blocked');
    store.setSetting('notifResultAt', String(Date.now()));
    notifAsking = false;
    pushSnapshot();
  });
  handle('alerts:systemSettings', () => shell.openExternal('x-apple.systempreferences:com.apple.Notifications-Settings.extension'));
  handle('diagnostics:export', () => exportDiagnostics());
  handle('diagnostics:copy', () => { clipboard.writeText(diagnosticsText()); return true; });
  handle('banner:dismiss', (id) => {
    if (typeof id === 'string') {
      bannerBoard.hide(id);
      if (__DEV_TOOLS__ && simKind && id === simulatedId(simKind)) simKind = null; // closing a pretend banner ends the pretending
    }
    pushSnapshot();
  });
  // Settings > Updates > Check now: like the app menu's check, an update found by this check goes straight to the install question
  // (not after a failed check, even if an earlier one found a version).
  handle('update:check', async () => { await checkForUpdates(true); if (updateError === null && updateOffer && updateCanInstall()) await installUpdate(); });
  handle('banner:showHidden', () => { bannerBoard.showAll(); pushSnapshot(); });
  handle('banner:action', (idArg, actionArg) => {
    const id = String(idArg);
    const action = actionArg as BannerAction;
    if (action === 'retry') {
      if (id === 'data-folder') saver?.saveNow(); else if (legalOk()) void scheduler.requestFull();
    } else if (action === 'copy_diagnostics') clipboard.writeText(diagnosticsText());
    else if (action === 'show_folder') void shell.openPath(dataDir);
    else if (action === 'choose_folder') void chooseDataFolder();
    else if (action === 'update') void installUpdate();
    else if (action === 'whats_new') { if (updateOffer) void shell.openExternal(updateOffer.notesUrl); }
    else if (action === 'skip_key') {
      const provider = id.replace(/^key-missing:/, '');
      if (keys?.providers().includes(provider as ProviderId)) keys.skip(provider as ProviderId, true);
    }
    pushSnapshot();
  });
  handle('rooms:add', (text: unknown) => addRooms(text));
  handle('room:delete', (id: unknown) => deleteRoom(roomIdArg(id)));
  handle('settings:set', (key: unknown, value: unknown) => setSetting(key, value));
  handle('thumbs:visible', (ids: unknown) => setVisible(ids));
  handle('thumbs:hover', (id: unknown) => {
    const room = store.get(roomIdArg(id));
    if (room && legalOk() && thumbsOn() && windowShowing() && thumbs.isDue(room, Date.now(), true)) void thumbs.fetch(room);
    // Resting on a live card also fetches its short clip, where the site has one (memory only). Only a card the pointer
    // stays on: sweeping across the grid must not start a download for every card passed.
    clearTimeout(clipHoverTimer);
    if (room && room.status === 'live') {
      const roomId = room.id;
      clipHoverTimer = setTimeout(() => {
        const latest = store?.get(roomId);
        if (latest && !lock && legalOk() && thumbsOn() && windowShowing() && latest.status === 'live') void clips.fetch(latest);
      }, CLIP_HOVER_DELAY_MS);
    }
  });
}

/** The three privacy switches, also in the View menu with a check mark when on. */
function privacyMenuItems(): Electron.MenuItemConstructorOptions[] {
  const items: [string, 'blurThumbs' | 'blurWhenAway' | 'hideFromCapture'][] = [
    ['Blur Images', 'blurThumbs'], ['Blur the App', 'blurWhenAway'], ['Hide from Screen Sharing and Recordings', 'hideFromCapture'],
  ];
  return items.map(([label, key]) => ({
    label, type: 'checkbox' as const, enabled: !!store && !lock, checked: !!store && settings()[key] === 1,
    click: () => { if (store && !lock) setSetting(key, settings()[key] === 1 ? 0 : 1); },
  }));
}

function buildMenu(): void {
  const send = (channel: string) => () => { showWindow(); win?.webContents.send(channel); };
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: APP_DISPLAY_NAME,
      submenu: [
        { role: 'about', label: `About ${APP_DISPLAY_NAME}` },
        { label: 'Check for Updates…', click: () => void checkForUpdatesFromMenu() },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: send('open-settings') },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide', label: `Hide ${APP_DISPLAY_NAME}` }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        ...(app.isPackaged ? [{ label: `Uninstall ${APP_DISPLAY_NAME}…`, click: () => void uninstallApp() }, { type: 'separator' as const }] : []),
        { role: 'quit', label: `Quit ${APP_DISPLAY_NAME}` },
      ],
    },
    {
      label: 'File',
      submenu: [
        { label: 'Add Cams…', accelerator: 'CmdOrCtrl+N', click: send('open-add') },
        { label: 'Import Cam List…', accelerator: 'CmdOrCtrl+Shift+I', click: () => void importRoomList().then((r) => r && win?.webContents.send('imported', r)) },
        { label: 'Export Cam List…', accelerator: 'CmdOrCtrl+Shift+E', click: () => void exportRoomList() },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Refresh All Cams Now', accelerator: 'CmdOrCtrl+R', click: () => void refresh(true) },
        { type: 'separator' },
        ...privacyMenuItems(),
        { type: 'separator' },
        { role: 'togglefullscreen' },
        // Chromium's own inspector, only when run from the project folder (not the in-app Developer tools group, which is a build flag).
        ...(app.isPackaged ? [] : [{ type: 'separator' as const }, { role: 'toggleDevTools' as const }]),
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Export Diagnostics…', click: () => void exportDiagnostics() },
        { label: 'Show Data Folder', click: () => void shell.openPath(dataDir) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** Brings the window to the front, restoring it if minimised. */
function showWindow(): void {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

const MIN_SIZE = { width: 720, height: 520 };
const windowStateFile = () => join(app.getPath('userData'), 'window-state.json');

function createWindow(): void {
  const saved = loadWindowState(windowStateFile(), screen.getAllDisplays().map((d) => d.workArea), MIN_SIZE);
  win = new BrowserWindow({
    ...(saved ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : { width: 1280, height: 860 }),
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    backgroundColor: '#1c1c1e',
    title: APP_DISPLAY_NAME,
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  applyCaptureProtection();
  void win.loadFile(join(__dirname, 'renderer', 'index.html'));
  // Shown once the page has drawn, so it never flashes empty; shown anyway after 3 s if drawing is slow.
  let shown = false;
  const reveal = () => {
    if (shown || !win) return;
    shown = true;
    if (saved?.maximized) win.maximize();
    win.show();
  };
  win.once('ready-to-show', reveal);
  setTimeout(reveal, 3000);
  // Remember size and position when the window closes (and so when the app quits).
  win.on('close', () => {
    if (!win) return;
    const b = win.getNormalBounds();
    const state: WindowState = { x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() };
    saveWindowState(windowStateFile(), state);
  });
  win.on('focus', () => { void refreshBrowsers(); askTouchIdIfLocked(); });
  win.on('show', () => askTouchIdIfLocked());
  win.on('closed', () => { win = null; confirmBroker.cancelAll(); });
  win.webContents.on('did-finish-load', () => { if (progressView) setProgress(progressView); });
  win.webContents.once('did-finish-load', () => { startUpdateChecks(); pageLoaded = true; updateReady(); setTimeout(showUpdateResult, 4000).unref(); });
  // The move question comes only once the list is open: a lock screen is no place for it, and unlocking reloads the page,
  // which would cancel the question and count as "Not now".
  win.webContents.on('did-finish-load', () => {
    if (lock !== null || moveOffered) return;
    moveOffered = true;
    void offerMoveToApplications();
  });
  // A reload (or a crash) of the page takes an open question with it: count it as cancelled.
  win.webContents.on('did-start-navigation', (_e, _url, _inPlace, isMainFrame) => { if (isMainFrame) confirmBroker.cancelAll(); });
  win.webContents.on('render-process-gone', () => confirmBroker.cancelAll());
}

// ---- MyFreeCams: one guest connection; status changes for our rooms arrive as they happen.
const mfcTracked = new Map<string, number>(); // MFC model id -> room id

function openMfcSocket(url: string): SocketLike {
  try {
    // Node's WebSocket accepts headers; MFC's own web client sends this origin.
    return new WebSocket(url, { headers: { Origin: 'https://m.myfreecams.com' } } as unknown as string[]) as unknown as SocketLike;
  } catch {
    return new WebSocket(url) as unknown as SocketLike;
  }
}

function onMfcModel(info: ModelInfo): void {
  const id = mfcTracked.get(String(info.uid));
  if (id === undefined || info.vs === null) return;
  const room = store.get(id);
  if (!room) return;
  const result = resultFromVideoState(info.vs, Date.now());
  const sameStatus = room.status === result.status && (result.status !== 'private' || room.statusDetail === result.detail);
  if (sameStatus) return;
  store.applyResult(id, { ...result, providerId: String(info.uid) }, Date.now());
  const updated = store.get(id);
  if (updated) onRoomUpdated(updated);
}

const mfcClient = new MfcClient({
  fetchText: async (url) => {
    // A time limit, so a request that never answers cannot hold up every check.
    const res = await net.fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  },
  openSocket: openMfcSocket,
  onModel: onMfcModel,
});
PROVIDERS_READY.myfreecams = createMfcProvider(mfcClient);

// Thumbnails are served to the page from memory at lcc-thumb://room/<id>, so the page keeps a stable
// address per picture and only reloads it when its version changes.
// `stream` lets the page play a clip from this scheme.
protocol.registerSchemesAsPrivileged([{ scheme: 'lcc-thumb', privileges: { standard: true, secure: true, stream: true } }]);

function serveThumb(request: Request): Response {
  const url = new URL(request.url);
  const id = Number(url.pathname.slice(1));
  // "room" is a live picture, kept in memory; "saved" is the performer's own picture, kept in the database. None while locked.
  let t: { type: string; bytes: Uint8Array } | null = null;
  if (!lock && Number.isInteger(id)) {
    if (url.hostname === 'room') t = thumbs.picture(id);
    else if (url.hostname === 'saved') t = store.getPicture(id);
    // "clip" is a short looping video of a live room, in memory only, and only while pictures are on.
    else if (url.hostname === 'clip' && thumbsOn()) t = clips.clip(id);
  }
  if (!t) return new Response(null, { status: 404 });
  if (url.hostname === 'clip') {
    // A video element asks for pieces and seeks to loop, so a clip is served with byte ranges.
    const size = t.bytes.length;
    const range = byteRange(request.headers.get('range'), size);
    // no-store: a clip is memory only, so the page's cache must not keep a copy either.
    const base = { 'content-type': t.type, 'accept-ranges': 'bytes', 'cache-control': 'no-store' };
    if (range === 'invalid') return new Response(null, { status: 416, headers: { ...base, 'content-range': `bytes */${size}` } });
    if (range) return new Response(new Blob([t.bytes.slice(range.start, range.end + 1) as Uint8Array<ArrayBuffer>]), { status: 206, headers: { ...base, 'content-range': `bytes ${range.start}-${range.end}/${size}` } });
    return new Response(new Blob([t.bytes as Uint8Array<ArrayBuffer>]), { headers: base });
  }
  return new Response(new Blob([t.bytes as Uint8Array<ArrayBuffer>]), { headers: { 'content-type': t.type, 'cache-control': 'private, max-age=86400' } });
}

// The same name and data folder whether run from the project folder or installed in Applications.
// LCC_DATA_DIR lets tests and development use a separate data folder.
app.setName(APP_NAME);
// The app folder is fixed: window position, the key and the pointer to a chosen data folder live there, so an
// unplugged drive never takes the key with it. The data folder is the default one unless the owner chose another.
const appDir = process.env.LCC_DATA_DIR ?? join(app.getPath('appData'), APP_NAME);
const dataDir = readLocation(appDir) ?? appDir;
app.setPath('userData', appDir);
app.setAboutPanelOptions({
  applicationName: APP_DISPLAY_NAME,
  applicationVersion: app.getVersion(),
  credits: 'Keep track of your favorite streamers and see who is live. Your list and settings are stored only on this Mac, encrypted.',
});

// The installed app never runs with a debugging port open: that would let another program drive the window, and so
// reach the list without Touch ID. Development runs (from the project folder) still allow it, for testing.
// Node's own --inspect is switched off in the installed app by a fuse (scripts/fuses.mjs).
const DEBUG_SWITCHES = ['remote-debugging-port', 'remote-debugging-pipe', 'inspect', 'inspect-brk', 'inspect-port'];
const debugRequested = app.isPackaged && DEBUG_SWITCHES.some((s) => app.commandLine.hasSwitch(s));
if (debugRequested) app.exit(1);

// One copy at a time: opening it again brings the existing window forward.
if (debugRequested || !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  app.on('activate', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); } askTouchIdIfLocked(); });
  startApp();
}

function startApp(): void {
  app.whenReady().then(async () => {
    markUpdateStep('starting');
    protocol.handle('lcc-thumb', serveThumb);
    registerIpc();
    const missing = dataDir === appDir ? null : folderProblem(dataDir);
    // Never create a chosen folder that has gone missing (an unplugged drive): that would quietly start an empty list.
    const opened = missing === null ? await openStorage(dataDir, await dataKeyStore()) : null;
    if (opened === null) {
      lock = { reason: 'no_folder', detail: `${shortPath(dataDir)}: ${missing}` };
      Menu.setApplicationMenu(SIMPLE_MENU());
    } else if (opened.kind === 'ready') {
      // Spotlight is kept out of the data folder (it could not read the data, but should not index it either).
      try { writeFileSync(join(dataDir, '.metadata_never_index'), ''); } catch { /* not critical */ }
      if (needsTouchId(opened)) {
        // Hold the list back: no refresh, alerts, menu bar list or room names until Touch ID confirms it is the owner.
        awaitingTouchId = opened;
        lock = { reason: 'touch_id', detail: '' };
        Menu.setApplicationMenu(SIMPLE_MENU());
      } else {
        await startWithStore(opened);
      }
    } else {
      // The window opens on the recovery screen; the rest starts once the data is unlocked.
      lock = { reason: opened.reason, detail: opened.detail };
      Menu.setApplicationMenu(SIMPLE_MENU());
    }
    createWindow();

    // Pause while the Mac sleeps; refresh on wake once the network is back.
    powerMonitor.on('suspend', () => {
      if (!store) return;
      lockNow('the Mac went to sleep');
      saver?.saveIfChanged();
      scheduler.pause();
      sleeping = true;
      refreshState = { kind: 'paused_sleep' };
      pushSnapshot();
    });
    powerMonitor.on('resume', () => { if (!store) return; sleeping = false; awayNext = 'asleep'; void refresh(); });
    powerMonitor.on('lock-screen', () => lockNow('the screen locked'));
    // Lock after being idle: the Mac's own idle time (no keyboard or mouse anywhere), looked at every 15 seconds.
    every(() => {
      if (store && idleLockDue(lockInputs(), powerMonitor.getSystemIdleTime())) lockNow('idle');
    }, 15_000);
  }).catch((err: unknown) => {
    // app.exit skips the save on quit, so the saved data stays as it was on disk.
    dialog.showErrorBox(`${APP_DISPLAY_NAME} could not start`, err instanceof Error ? err.message : String(err));
    app.exit(1);
  });
}

// Closing the window quits the app (no background running).
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  quitting = true;
  globalShortcut.unregisterAll();
  scheduler.pause();
  mfcClient.drop();
  if (!restoring) saver?.saveIfChanged();
  store?.close();
});

// The only bridge between the UI and the main process. Exposes a small, fixed API as window.lcc.
import { contextBridge, ipcRenderer } from 'electron';
import type { ConfirmOffer } from '../shared/confirm.ts';
import type { ProgressView } from '../shared/progress.ts';
import type { AddLineResult, BackupFolderResult, ImportResult, LccApi, LockState, RestoreResult, Settings, SimKind, Snapshot } from '../shared/types.ts';

const api: LccApi = {
  getSnapshot: () => ipcRenderer.invoke('snapshot:get') as Promise<Snapshot>,
  refreshNow: () => ipcRenderer.invoke('refresh:now') as Promise<void>,
  openRoom: (roomId) => ipcRenderer.invoke('room:open', roomId) as Promise<void>,
  importRoomList: () => ipcRenderer.invoke('rooms:import') as Promise<ImportResult | null>,
  addRooms: (text) => ipcRenderer.invoke('rooms:add', text) as Promise<AddLineResult[]>,
  deleteRoom: (roomId) => ipcRenderer.invoke('room:delete', roomId) as Promise<boolean>,
  setSetting: (key, value) => ipcRenderer.invoke('settings:set', key, value) as Promise<Settings>,
  exportRoomList: () => ipcRenderer.invoke('rooms:export') as Promise<boolean>,
  setNotify: (roomId, on) => ipcRenderer.invoke('room:notify', roomId, on) as Promise<void>,
  muteAlerts: (choice) => ipcRenderer.invoke('alerts:mute', choice) as Promise<void>,
  testAlert: () => ipcRenderer.invoke('alerts:test') as Promise<void>,
  answerTestAlert: (appeared) => ipcRenderer.invoke('alerts:testAnswer', appeared) as Promise<void>,
  openNotificationSettings: () => ipcRenderer.invoke('alerts:systemSettings') as Promise<void>,
  exportDiagnostics: () => ipcRenderer.invoke('diagnostics:export') as Promise<boolean>,
  copyDiagnostics: () => ipcRenderer.invoke('diagnostics:copy') as Promise<boolean>,
  dismissBanner: (id) => ipcRenderer.invoke('banner:dismiss', id) as Promise<void>,
  showHiddenBanners: () => ipcRenderer.invoke('banner:showHidden') as Promise<void>,
  checkForUpdates: () => ipcRenderer.invoke('update:check') as Promise<void>,
  bannerAction: (id, action) => ipcRenderer.invoke('banner:action', id, action) as Promise<void>,
  getLockState: () => ipcRenderer.invoke('startup:state') as Promise<LockState>,
  unlock: (text) => ipcRenderer.invoke('startup:unlock', text) as Promise<{ ok: true } | { ok: false; error: string }>,
  startOver: () => ipcRenderer.invoke('startup:startOver') as Promise<void>,
  quit: () => ipcRenderer.invoke('app:quit') as Promise<void>,
  unlockWithTouchId: (auto) => ipcRenderer.invoke('startup:touchId', auto === true) as Promise<{ ok: true } | { ok: false; error: string }>,
  setTouchId: (on) => ipcRenderer.invoke('security:touchId', on) as Promise<{ ok: true } | { ok: false; error: string }>,
  answerCleanup: (trash) => ipcRenderer.invoke('cleanup:answer', trash) as Promise<void>,
  setProviderKey: (provider, field, value) => ipcRenderer.invoke('keys:set', provider, field, value) as Promise<void>,
  removeProviderKey: (provider) => ipcRenderer.invoke('keys:remove', provider) as Promise<void>,
  skipProviderKey: (provider, skip) => ipcRenderer.invoke('keys:skip', provider, skip) as Promise<void>,
  chooseDataFolder: () => ipcRenderer.invoke('data:choose') as Promise<{ kind: 'cancelled' } | { kind: 'failed'; error: string }>,
  folderRetry: () => ipcRenderer.invoke('folder:retry') as Promise<{ ok: true } | { ok: false; error: string }>,
  folderUseDefault: () => ipcRenderer.invoke('folder:useDefault') as Promise<void>,
  acceptLegal: () => ipcRenderer.invoke('legal:accept') as Promise<void>,
  setBrowser: (browser) => ipcRenderer.invoke('browser:set', browser) as Promise<void>,
  setQuickHideKey: (accelerator) => ipcRenderer.invoke('privacy:quickHideKey', accelerator) as Promise<{ ok: true } | { ok: false; error: string }>,
  // Developer tools: only in builds made with LCC_DEV_TOOLS=1.
  ...(__DEV_TOOLS__ ? {
    devSimulate: (kind: SimKind | null) => ipcRenderer.invoke('dev:simulate', kind) as Promise<void>,
    devResetLegal: () => ipcRenderer.invoke('dev:resetLegal') as Promise<void>,
    devSampleConfirm: (which: 'move' | 'update' | 'failed' | 'uninstall' | 'progress') => ipcRenderer.invoke('dev:sampleConfirm', which) as Promise<void>,
    devSampleNotice: (kind: 'back_online' | 'now_public') => ipcRenderer.invoke('dev:sampleNotice', kind) as Promise<void>,
  } : {}),
  getRecoveryKey: () => ipcRenderer.invoke('security:recoveryKey') as ReturnType<LccApi['getRecoveryKey']>,
  copyRecoveryKey: () => ipcRenderer.invoke('security:copyRecoveryKey') as ReturnType<LccApi['copyRecoveryKey']>,
  recoveryKeySeen: () => ipcRenderer.invoke('security:recoverySeen') as Promise<void>,
  showDataFolder: () => ipcRenderer.invoke('data:show') as Promise<void>,
  backUpNow: () => ipcRenderer.invoke('backups:now') as Promise<boolean>,
  chooseBackupFolder: () => ipcRenderer.invoke('backups:choose') as Promise<BackupFolderResult>,
  useDefaultBackupFolder: () => ipcRenderer.invoke('backups:default') as Promise<BackupFolderResult>,
  showBackups: () => ipcRenderer.invoke('backups:show') as Promise<void>,
  restoreBackup: (text) => ipcRenderer.invoke('backups:restore', text) as Promise<RestoreResult>,
  setVisibleThumbs: (ids) => { void ipcRenderer.invoke('thumbs:visible', ids); },
  hoverThumb: (id) => { void ipcRenderer.invoke('thumbs:hover', id); },
  onSnapshot: (cb) => {
    const listener = (_e: unknown, s: Snapshot) => cb(s);
    ipcRenderer.on('snapshot', listener);
    return () => ipcRenderer.removeListener('snapshot', listener);
  },
  onNotice: (cb) => {
    const listener = (_e: unknown, n: { title: string; sub: string }): void => cb(n);
    ipcRenderer.on('notice', listener);
    return () => ipcRenderer.removeListener('notice', listener);
  },
  onOpenSettings: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('open-settings', listener);
    return () => ipcRenderer.removeListener('open-settings', listener);
  },
  answerConfirm: (id, index) => ipcRenderer.invoke('confirm:answer', id, index) as Promise<void>,
  onConfirm: (cb) => {
    const listener = (_e: unknown, offer: ConfirmOffer): void => cb(offer);
    ipcRenderer.on('confirm:ask', listener);
    return () => ipcRenderer.removeListener('confirm:ask', listener);
  },
  onProgress: (cb) => {
    const listener = (_e: unknown, view: ProgressView | null): void => cb(view);
    ipcRenderer.on('progress:show', listener);
    return () => ipcRenderer.removeListener('progress:show', listener);
  },
  onAskTouchId: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('ask-touch-id', listener);
    return () => ipcRenderer.removeListener('ask-touch-id', listener);
  },
  onOpenAdd: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('open-add', listener);
    return () => ipcRenderer.removeListener('open-add', listener);
  },
  onImported: (cb) => {
    const listener = (_e: unknown, r: ImportResult) => cb(r);
    ipcRenderer.on('imported', listener);
    return () => ipcRenderer.removeListener('imported', listener);
  },
};

contextBridge.exposeInMainWorld('lcc', api);

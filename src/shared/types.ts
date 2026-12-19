// Types shared by the main process and the UI. Kept free of runtime code
// except small constants, so both sides can import it.

import type { ConfirmOffer } from './confirm.ts';
import type { ProgressView } from './progress.ts';

export const PROVIDERS = ['chaturbate', 'cam4', 'stripchat', 'camsoda', 'bongacams', 'livejasmin', 'myfreecams'] as const;
export type ProviderId = (typeof PROVIDERS)[number];

/** The address people paste from, shown in the Add panel's "Works with" line. */
export const SITE_DOMAINS: Record<ProviderId, string> = {
  chaturbate: 'chaturbate.com',
  cam4: 'cam4.com',
  stripchat: 'stripchat.com',
  camsoda: 'camsoda.com',
  bongacams: 'bongacams.com',
  livejasmin: 'livejasmin.com',
  myfreecams: 'myfreecams.com',
};

export const PROVIDER_NAMES: Record<ProviderId, string> = {
  chaturbate: 'Chaturbate',
  cam4: 'CAM4',
  stripchat: 'Stripchat',
  camsoda: 'CamSoda',
  bongacams: 'BongaCams',
  livejasmin: 'LiveJasmin',
  myfreecams: 'MyFreeCams',
};

export type RoomStatus = 'live' | 'private' | 'password' | 'offline' | 'inactive' | 'not_checked';
export type InactiveReason = 'offline_2y' | 'not_found' | 'banned' | 'deleted' | 'password_locked' | 'profile_gone' | 'blocked';

/** A room as the UI sees it. Times are epoch milliseconds. */
export interface Room {
  id: number;
  provider: ProviderId;
  username: string;
  status: RoomStatus;
  /** Short extra info, e.g. "Private show", "Away", the provider's refusal text. */
  statusDetail: string | null;
  inactiveReason: InactiveReason | null;
  liveSince: number | null;
  /** True when liveSince is the provider's exact start time, false when it is when we first saw it live. */
  liveSinceExact: boolean;
  lastOnline: number | null;
  /** True when lastOnline is only a day (from a profile page), not an exact time. */
  lastOnlineDayOnly: boolean;
  /** When the room entered its current status (first seen in it). */
  statusSince: number | null;
  lastChecked: number | null;
  checkFailed: boolean;
  lastError: string | null;
  /** Why this room is not checked yet, when status is not_checked. */
  notCheckedReason: string | null;
  /** The room's bell: alert when it goes live. Off by default. */
  notify: boolean;
}

export type RefreshPhase = 'live' | 'private' | 'offline' | 'not_checked' | 'quiet' | 'archived' | 'last_seen';

export type RefreshState =
  | { kind: 'idle'; lastFinished: number | null; nextAt: number | null; failedCount: number }
  /** skipped: rooms not checked in this run because their site had slowed us down, per site. */
  | { kind: 'running'; phase: RefreshPhase; done: number; total: number; skipped: Partial<Record<ProviderId, number>> }
  | { kind: 'waiting_network' }
  | { kind: 'paused_sleep' };

export interface Settings {
  /** Every room is checked this often (timed from the end of the previous full refresh). */
  refreshMinutes: number;
  /** Rooms offline longer than this many days are checked about once an hour instead of every refresh. */
  quietAfterDays: number;
  /** Live, private and password rooms are re-checked this often, between full refreshes. */
  liveRecheckMinutes: number;
  /** Minutes between checks of quiet rooms (offline longer than quietAfterDays). */
  quietEveryMinutes: number;
  /** Archived (inactive) rooms are checked at least this often, in days. */
  archiveDays: number;
  /** Lock after the Mac has been idle this many minutes (0: never). Needs Touch ID to open; also locks on sleep and screen lock. */
  lockIdleMinutes: number;
  /** The same room does not alert again within this many minutes (for rooms that flicker on and off). */
  alertRepeatMinutes: number;
  /** 1: rooms that come online together send one alert. 0: one alert per room. */
  groupAlerts: number;
  /** 1: alerts play the macOS notification sound. 0: alerts are silent. */
  alertSound: number;
  /** 1: live pictures stay blurred until the pointer is over the card. */
  blurThumbs: number;
  /** 1: the whole window is blurred while the app is not the front app. */
  blurWhenAway: number;
  /** 1: the window shows as black in screen shares, recordings and screenshots. */
  hideFromCapture: number;
  /** 1: alerts say "A room is live" with no names. */
  genericAlerts: number;
  /** 1: rooms open in a private window when the chosen browser can do that. */
  incognito: number;
  /** 0: no picture requests at all. */
  showThumbs: number;
  /** 1: once a day the app asks GitHub which version is newest (sends nothing about the person). */
  checkUpdates: number;
}

export const SETTING_LIMITS: Record<keyof Settings, { min: number; max: number; default: number }> = {
  refreshMinutes: { min: 5, max: 120, default: 15 },
  quietAfterDays: { min: 1, max: 90, default: 21 },
  liveRecheckMinutes: { min: 1, max: 15, default: 3 },
  quietEveryMinutes: { min: 15, max: 1440, default: 60 },
  archiveDays: { min: 1, max: 90, default: 7 },
  lockIdleMinutes: { min: 0, max: 60, default: 5 },
  alertRepeatMinutes: { min: 5, max: 240, default: 30 },
  groupAlerts: { min: 0, max: 1, default: 1 },
  alertSound: { min: 0, max: 1, default: 1 },
  blurThumbs: { min: 0, max: 1, default: 0 },
  blurWhenAway: { min: 0, max: 1, default: 0 },
  hideFromCapture: { min: 0, max: 1, default: 0 },
  genericAlerts: { min: 0, max: 1, default: 0 },
  incognito: { min: 0, max: 1, default: 1 },
  showThumbs: { min: 0, max: 1, default: 1 },
  checkUpdates: { min: 0, max: 1, default: 1 },
};

/**
 * The values each timing setting offers in Settings (dropdowns). Every list sits inside SETTING_LIMITS and holds the
 * default. A saved value that is not in its list (from an older version) is still shown, as an extra choice.
 */
export const SETTING_CHOICES = {
  liveRecheckMinutes: [1, 2, 3, 5, 10, 15],
  refreshMinutes: [5, 10, 15, 20, 30, 45, 60, 90, 120],
  quietAfterDays: [3, 7, 14, 21, 30, 45, 60, 90],
  quietEveryMinutes: [15, 30, 60, 120, 240, 480, 1440],
  archiveDays: [3, 7, 14, 30],
  alertRepeatMinutes: [5, 10, 15, 30, 45, 60, 90, 120, 180, 240],
} as const satisfies Partial<Record<keyof Settings, readonly number[]>>;

/** Alerts are muted until this time, for good ('forever'), or not at all (null). */
export type MutedUntil = number | 'forever' | null;
export type MuteChoice = 'off' | 'forever' | '1h' | '2h' | '4h' | '8h';
/** Hours for each timed pause. */
export const PAUSE_HOURS = { '1h': 1, '2h': 2, '4h': 4, '8h': 8 } as const;
/** The pause list, in the order Settings, the tray menu and the bell menu show it (after "Not paused"). */
export const PAUSE_OPTIONS: ReadonlyArray<{ id: Exclude<MuteChoice, 'off'>; label: string }> = [
  { id: 'forever', label: 'Until I turn it back on' },
  { id: '1h', label: '1 hour' },
  { id: '2h', label: '2 hours' },
  { id: '4h', label: '4 hours' },
  { id: '8h', label: '8 hours' },
];
export function isMuteChoice(v: unknown): v is MuteChoice {
  return v === 'off' || v === 'forever' || (typeof v === 'string' && Object.hasOwn(PAUSE_HOURS, v));
}

export type HealthState = 'ok' | 'slowed' | 'failing' | 'waiting' | 'unsupported';

/** How one site is doing, for Settings and the menu bar's problem dot. */
export interface ProviderHealth {
  provider: ProviderId;
  state: HealthState;
  /** Rooms in your list on this site. */
  rooms: number;
  /** One plain line, e.g. "Last refresh 17:44" or "Not answering since 17:31". */
  detail: string;
}

/** A condition that stays on screen until it is fixed, shown under the toolbar. */
export type BannerAction = 'retry' | 'copy_diagnostics' | 'show_folder' | 'choose_folder' | 'add_key' | 'skip_key' | 'update' | 'whats_new';
/** Developer tools: a condition to pretend (banners only; in memory). */
export type SimKind = 'no_internet' | 'rate_limited' | 'site_down' | 'unexpected_data' | 'data_folder' | 'key_missing' | 'key_rejected';

/** Whether a site that needs keys can be checked: ready, no key yet, the owner chose to skip it, or the site refused the key. */
export type KeyStatus = 'ready' | 'missing' | 'skipped' | 'rejected';

/** What the screen knows about a site's keys. The key values themselves never leave the main process. */
export interface KeyRow {
  provider: ProviderId;
  status: KeyStatus;
  fields: Array<{ id: string; label: string; saved: boolean }>;
}
export interface UpdateView {
  available: { version: string } | null;
  lastCheckedAt: number | null;
  /** One line for the Settings row: "Up to date", "Checking…", "No internet connection.", "Could not reach the update server. Try again later.", "Version 1.1.0 is available". */
  status: string;
  busy: boolean;
  /** False for a developer build or a copy that cannot replace itself (not installed, no update key built in). */
  canInstall: boolean;
}
export interface Banner {
  /** Stable per condition (for example "rate:chaturbate"); dismissing hides it until the condition clears and comes back. */
  id: string;
  severity: 'info' | 'warning' | 'error';
  text: string;
  actions: BannerAction[];
  /** Shown when the banner is opened with Details. */
  details: Array<{ label: string; value: string }>;
}

export interface Snapshot {
  /** Require Touch ID to open: whether it is on, and whether this Mac can use Touch ID now. */
  touchId: { on: boolean; available: boolean };
  rooms: Room[];
  settings: Settings;
  refresh: RefreshState;
  /** Version of each live room's thumbnail, keyed by room id. The picture itself is served from memory at lcc-thumb://room/<id>. */
  thumbs: Record<number, number>;
  /** Version of each room's hover clip (a short looping video, memory only), keyed by room id. Served at lcc-thumb://clip/<id>. */
  clips: Record<number, number>;
  /** Sites whose links this build opens with the authors' affiliate code (names only, never the code). */
  affiliateSites: ProviderId[];
  /** Rooms whose picture is a profile photo, shown smaller and centered. */
  thumbPhotos: number[];
  /** Version of each room's saved picture (the performer's own), keyed by room id. Served at lcc-thumb://saved/<id>. */
  pictures: Record<number, number>;
  /** System settings, kept by macOS rather than the app. */
  system: { version: string; dataFolder: string };
  alerts: { mutedUntil: MutedUntil; bellsOn: number };
  /** Sites in use or known, in a fixed order. */
  health: ProviderHealth[];
  /** Old data left by a move, offered for the Trash. Null when there is nothing to offer. */
  cleanup: { from: string; to: string; files: number } | null;
  /** Sites that need keys, with whether each is set. Empty while no supported site needs one. */
  keys: KeyRow[];
  security: SecurityState;
  /** The update check: the newest version offered (null if none or not checked), when the last check ran, and what the Settings row says. */
  update: UpdateView;
  /** Conditions to show, most severe first, without the ones hidden by the owner. */
  banners: Banner[];
  /** How many current conditions the owner has hidden (the status line offers to show them). */
  hiddenBanners: number;
  /** When the first-run confirmation was accepted (null: not yet, so nothing runs and the confirmation screen shows). */
  legalAcceptedAt: number | null;
  /** The quick-hide shortcut as an Electron accelerator, for example "Control+Alt+H". */
  quickHideKey: string;
  /** False when another app already holds the quick-hide key combination. */
  quickHideWorks: boolean;
  notifCheck: NotifCheck;
  /** The saved browser choice: "auto", "system" or a browser name. */
  browser: string;
  /** Supported browsers found on this Mac. */
  browsers: string[];
  /** The name macOS gives its default browser (any browser, supported or not), or null when unknown. */
  defaultBrowser: string | null;
}

/** What the last test alert showed. Electron cannot read macOS's notification permission, so the person tells us. */
export interface NotifCheck {
  /** A test alert was sent and the answer to "did it appear?" is still waiting. */
  asking: boolean;
  result: 'ok' | 'blocked' | null;
  /** When the result was given. */
  at: number | null;
}

export interface SecurityState {
  /** False when no Keychain is available: the data is then a plain file, as before encryption. */
  encrypted: boolean;
  lastSaved: number | null;
  saveError: string | null;
  /** The owner has not yet confirmed saving the recovery key. */
  recoveryPending: boolean;
  backups: { folder: string; last: number | null; count: number; error: string | null; /** A folder the owner chose, not the default. */ custom: boolean };
}

export type LockState = { locked: false } | { locked: true; reason: 'no_key' | 'wrong_key' | 'damaged' | 'no_folder' | 'touch_id'; detail: string };

export type RestoreResult =
  | { kind: 'restored' } | { kind: 'cancelled' } | { kind: 'failed'; error: string }
  /** The backup was saved with another key: ask for its recovery key and call restoreBackup again with it. */
  | { kind: 'need_key'; error: string | null };

export type BackupFolderResult = { kind: 'done' } | { kind: 'cancelled' } | { kind: 'failed'; error: string };

export type AddLineResult = { input: string; outcome: 'added' | 'already' | 'not_supported' | 'not_a_room'; name?: string };

export interface ImportResult {
  added: number;
  alreadyThere: number;
  /** Cams newly made favorites by the file, whether just added or already in the list. */
  favorites: number;
  unrecognised: string[];
}

/** The API the preload script exposes to the UI as window.lcc. */
export interface LccApi {
  getSnapshot(): Promise<Snapshot>;
  refreshNow(): Promise<void>;
  openRoom(roomId: number): Promise<void>;
  importRoomList(): Promise<ImportResult | null>;
  /** Adds rooms from pasted text (links separated by spaces or line breaks). */
  addRooms(text: string): Promise<AddLineResult[]>;
  /** Asks for confirmation, then deletes. Resolves true if deleted. */
  deleteRoom(roomId: number): Promise<boolean>;
  setSetting(key: keyof Settings, value: number): Promise<Settings>;
  /** Saves the room list to a text file the owner picks. Resolves true if saved. */
  exportRoomList(): Promise<boolean>;
  /** Tells the app which live cards are on screen, so only their pictures are refreshed. Empty when the window is hidden. */
  setVisibleThumbs(roomIds: number[]): void;
  /** The pointer is over a live card: get a fresher picture if the image server has one. */
  hoverThumb(roomId: number): void;
  /** Turns a room's bell on or off. */
  setNotify(roomId: number, on: boolean): Promise<void>;
  muteAlerts(choice: MuteChoice): Promise<void>;
  /** Turns every room's bell off. */
  /** Sends a sample alert, so you can see whether macOS shows them. */
  testAlert(): Promise<void>;
  /** The answer to "did the test alert appear?". */
  answerTestAlert(appeared: boolean): Promise<void>;
  /** Opens macOS System Settings at Notifications. */
  openNotificationSettings(): Promise<void>;
  /** Saves a diagnostics file (no room names) where the owner picks. Resolves true if saved. */
  exportDiagnostics(): Promise<boolean>;
  /** Puts the same diagnostics text on the clipboard. */
  copyDiagnostics(): Promise<boolean>;
  /** Settings > Updates: check now, whatever the daily timer says. */
  checkForUpdates(): Promise<void>;
  dismissBanner(id: string): Promise<void>;
  showHiddenBanners(): Promise<void>;
  bannerAction(id: string, action: BannerAction): Promise<void>;
  /** Whether the data is locked (no usable key), checked before anything else. */
  getLockState(): Promise<LockState>;
  unlock(recoveryKey: string): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Moves locked data aside (after a confirmation) and starts with an empty list. */
  startOver(): Promise<void>;
  quit(): Promise<void>;
  /**
   * The Touch ID start screen: ask for Touch ID and open the app if it confirms. With `auto`, it is only asked when the
   * window is in front (a prompt never pops over other windows by itself); otherwise it answers with an empty error.
   */
  unlockWithTouchId(auto?: boolean): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Settings: turn "Require Touch ID to open" on (asks for Touch ID first) or off. */
  setTouchId(on: boolean): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Answers the offer to move the old data copy to the Trash (true) or keep it (false). */
  answerCleanup(trash: boolean): Promise<void>;
  /** Saves one key field, encrypted. Throws with a plain message if it cannot be saved. The value is never returned. */
  setProviderKey(provider: ProviderId, field: string, value: string): Promise<void>;
  removeProviderKey(provider: ProviderId): Promise<void>;
  /** "Do not remind me": stop the missing-key banner for a site, or turn it back on. */
  skipProviderKey(provider: ProviderId, skip: boolean): Promise<void>;
  /** Asks for a folder, moves the data there (after checks) and restarts. Cancelled when the owner backs out. */
  chooseDataFolder(): Promise<{ kind: 'cancelled' } | { kind: 'failed'; error: string }>;
  /** The data folder start screen: look for the folder again. */
  folderRetry(): Promise<{ ok: true } | { ok: false; error: string }>;
  /** The data folder start screen: go back to the default folder. */
  folderUseDefault(): Promise<void>;
  /** The first-run confirmation: records the time and lets the app start checking rooms. */
  acceptLegal(): Promise<void>;
  /** Changes the quick-hide shortcut. Fails when the key combination is not accepted or another app has it. */
  setBrowser(browser: string): Promise<void>;
  setQuickHideKey(accelerator: string): Promise<{ ok: true } | { ok: false; error: string }>;
  /** Developer tools. Pretend a condition (null stops it). Nothing real changes. */
  devSimulate?(kind: SimKind | null): Promise<void>;
  /** Developer tools: shows each sample confirmation window in turn. */
  devSampleConfirm?(which: 'move' | 'update' | 'failed' | 'uninstall' | 'progress'): Promise<void>;
  /** Forgets the first-run confirmation so the screen shows again. */
  /** Finds where each site keeps a performer's own picture; returns a text report of shapes only. */
  devResetLegal?(): Promise<void>;
  /** Shows a sample back-online or now-public notice. */
  devSampleNotice?(kind: 'back_online' | 'now_public'): Promise<void>;
  /** Asks for Touch ID first when Touch ID to open is on. */
  getRecoveryKey(): Promise<{ ok: true; key: string } | { ok: false; error: string }>;
  copyRecoveryKey(): Promise<{ ok: true } | { ok: false; error: string }>;
  /** The owner confirmed the recovery key is saved somewhere safe. */
  recoveryKeySeen(): Promise<void>;
  showDataFolder(): Promise<void>;
  backUpNow(): Promise<boolean>;
  showBackups(): Promise<void>;
  /** Pick the folder new backups go to; makes one there at once. Old backups stay where they were. */
  chooseBackupFolder(): Promise<BackupFolderResult>;
  useDefaultBackupFolder(): Promise<BackupFolderResult>;
  /** Picks a backup and restores it (the app restarts). Pass a recovery key when asked for one. */
  restoreBackup(recoveryKey?: string): Promise<RestoreResult>;
  /** Fired by the app menu's Settings item. */
  onNotice(callback: (notice: { title: string; sub: string }) => void): () => void;
  onOpenSettings(callback: () => void): () => void;
  /** Fired by the main side when the window is brought to the front while locked: the lock card may ask for Touch ID. */
  onAskTouchId(callback: () => void): () => void;
  /** The main process has a question for the person (the app's own confirmation window); answer it with answerConfirm. */
  onConfirm(callback: (offer: ConfirmOffer) => void): () => void;
  /** The index of the button clicked, for the question with this id. */
  answerConfirm(id: number, index: number): Promise<void>;
  /** The progress window (an update in progress): a view to draw, or null when it closes. */
  onProgress(callback: (view: ProgressView | null) => void): () => void;
  /** Fired by File > Add Rooms (⌘N). */
  onOpenAdd(callback: () => void): () => void;
  onSnapshot(callback: (snapshot: Snapshot) => void): () => void;
  /** Fired when File > Import Room List finishes. */
  onImported(callback: (result: ImportResult) => void): () => void;
}

/** The choices for "Lock after being idle", in minutes. 0 is Never. */
export const LOCK_IDLE_STEPS = [0, 1, 5, 15, 30, 60] as const;

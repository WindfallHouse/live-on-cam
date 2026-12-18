// The words of the update windows and notices (pure, so the tests can check them).
import type { ConfirmRequest } from '../../shared/confirm.ts';
import type { UpdateResult } from './swap.ts';

export function updateQuestion(app: string, current: string, version: string): ConfirmRequest {
  return {
    title: `Update ${app}?`,
    text: `Version ${version} is ready. You have ${current}.\n\nThe app downloads it, checks it, replaces itself and restarts. Your cams, favorites and settings stay as they are.`,
    buttons: [{ label: 'Not now' }, { label: 'Update', kind: 'primary' }], defaultIndex: 1, cancelIndex: 0,
  };
}

export function updateFailed(current: string, why: string): ConfirmRequest {
  return {
    title: 'The update was not installed',
    text: `${why}\n\nNothing changed: you still have ${current}.`,
    buttons: [{ label: 'Copy details' }, { label: 'Close', kind: 'primary' }], defaultIndex: 1, cancelIndex: 1, badge: 'problem',
  };
}

/** What "Check for Updates…" in the app menu found, for the window that answers it (a small notice at the bottom of the page was easy to miss). */
export type MenuCheck =
  | { kind: 'none' }
  | { kind: 'available'; version: string; canInstall: boolean }
  | { kind: 'error'; reason: 'offline' | 'server' }
  | { kind: 'busy'; what: 'checking' | 'installing' };

export const UPDATE_ERROR_TEXT = { offline: 'No internet connection.', server: 'Could not reach the update server. Try again later.' } as const;

/** The answer window for the menu check, or null when the update question itself should open (a newer version this copy can install). */
export function menuCheckWindow(r: MenuCheck, current: string): ConfirmRequest | null {
  const close = [{ label: 'Close', kind: 'primary' as const }];
  switch (r.kind) {
    case 'none': return { title: 'You’re up to date', text: `You have version ${current}, the latest one.`, buttons: close, defaultIndex: 0, cancelIndex: 0 };
    case 'available':
      return r.canInstall ? null : { title: `Version ${r.version} is available`, text: `You have ${current}. This copy cannot replace itself (a developer build, or a folder this Mac account cannot change). Download the new version from the project’s releases page.`, buttons: close, defaultIndex: 0, cancelIndex: 0 };
    case 'error': return { title: 'Could not check for updates', text: UPDATE_ERROR_TEXT[r.reason], buttons: close, defaultIndex: 0, cancelIndex: 0, badge: 'problem' };
    case 'busy': return { title: r.what === 'installing' ? 'An update is being installed' : 'Already checking for updates', text: r.what === 'installing' ? 'Please leave the app open.' : 'The answer shows in Settings > Updates.', buttons: close, defaultIndex: 0, cancelIndex: 0 };
  }
}

/** What the next start says about an update that was started by the last run. Null: nothing to say. */
export function resultMessage(r: UpdateResult, current: string): { notice: { title: string; sub: string } } | { window: ConfirmRequest } {
  if (r.kind === 'ok') return { notice: { title: `Updated to ${r.version}`, sub: 'Your cams and settings are as you left them.' } };
  if (r.kind === 'rolled-back') {
    return { window: { title: 'The update did not start', text: `Version ${r.version} did not start, so ${current} was put back. Nothing was lost.`,
      buttons: [{ label: 'Close', kind: 'primary' }], defaultIndex: 0, cancelIndex: 0, badge: 'problem' } };
  }
  return { window: updateFailed(current, `The update could not be finished (${r.why}).`) };
}

/** Shown in the update's progress window (owner, 2026-12-17): every update between release builds asks once for the Keychain
 * (the self-signed release has no Apple Team ID, so macOS ties the Keychain item to each build). */
export const UPDATE_KEYCHAIN_NOTE = 'After the restart, macOS may ask for your login password so the app can open its encryption key in your Keychain. Type it and choose Always Allow. It asks once after each update.';

export const UPDATE_STEPS: Record<'download' | 'check' | 'replace' | 'restart', string> = {
  download: 'Downloading', check: 'Checking the signature', replace: 'Replacing the app', restart: 'Restarting',
};

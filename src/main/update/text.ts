// The words of the update windows and notices (pure, so the tests can check them against the mockup).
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

/** What the next start says about an update that was started by the last run. Null: nothing to say. */
export function resultMessage(r: UpdateResult, current: string): { notice: { title: string; sub: string } } | { window: ConfirmRequest } {
  if (r.kind === 'ok') return { notice: { title: `Updated to ${r.version}`, sub: 'Your cams and settings are as you left them.' } };
  if (r.kind === 'rolled-back') {
    return { window: { title: 'The update did not start', text: `Version ${r.version} did not start, so ${current} was put back. Nothing was lost.`,
      buttons: [{ label: 'Close', kind: 'primary' }], defaultIndex: 0, cancelIndex: 0, badge: 'problem' } };
  }
  return { window: updateFailed(current, `The update could not be finished (${r.why}).`) };
}

export const UPDATE_STEPS: Record<'download' | 'check' | 'replace' | 'restart', string> = {
  download: 'Downloading', check: 'Checking the signature', replace: 'Replacing the app', restart: 'Restarting',
};

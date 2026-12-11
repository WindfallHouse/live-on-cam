// When a running app locks itself. Pure, so it is tested without Electron.
import { LOCK_IDLE_STEPS } from '../shared/types.ts';

export interface LockInputs {
  /** "Require Touch ID to open" is on (there is then something to unlock with). */
  touchIdOn: boolean;
  /** The data has a key, so the recovery key can open it if Touch ID and the password cannot be used. */
  hasKey: boolean;
  /** "Lock after being idle", in minutes. 0 is Never. */
  lockIdleMinutes: number;
  /** Already locked, or not open yet. */
  locked: boolean;
}

/** Idle locking (and locking on sleep or screen lock) is on at all. */
export function autoLockOn(i: LockInputs): boolean {
  return i.touchIdOn && i.hasKey && i.lockIdleMinutes > 0 && !i.locked;
}

/** Whether the Mac has been idle long enough to lock now. */
export function idleLockDue(i: LockInputs, idleSeconds: number): boolean {
  return autoLockOn(i) && idleSeconds >= i.lockIdleMinutes * 60;
}

/** Only the listed choices can be saved. */
export function validLockIdle(value: number): boolean {
  return (LOCK_IDLE_STEPS as readonly number[]).includes(value);
}

/** "Start over with an empty list" is only for data that cannot be opened, never for the Touch ID lock or a missing folder. */
export function startOverAllowed(reason: string | null): boolean {
  return reason === 'no_key' || reason === 'wrong_key' || reason === 'damaged';
}

/** After Touch ID confirms, the recovery key can be shown and copied without asking again for this long. */
export const RECOVERY_CONFIRM_MS = 2 * 60_000;

/** Whether showing or copying the recovery key needs Touch ID first. */
export function recoveryNeedsTouchId(touchIdOn: boolean, confirmedAt: number, now: number): boolean {
  return touchIdOn && now - confirmedAt >= RECOVERY_CONFIRM_MS;
}

// The status line while a short pass runs (cams just added or imported, or a quick recheck of live ones).
// A short pass does its own status checks and then the slow "last online" lookups, so on a big import it can run for
// minutes. It used to leave the status line on the previous full refresh ("Checked 22:39 · next check 22:54") while rows
// kept filling in. Now a pass that has run for a couple of seconds shows the same "Checking … x of y" bar as a full
// refresh, and when it ends the previous Checked and next-check times are put back (a short pass is not a full refresh).
import type { RefreshState } from '../shared/types.ts';

/** A pass shorter than this shows nothing, so quick rechecks do not flash the bar. */
export const SHOW_AFTER_MS = 2000;

export interface PassStatusDeps {
  get(): RefreshState;
  set(state: RefreshState): void;
  now(): number;
  /** The refresh interval as it is now, so "next check" follows a setting changed during the pass. */
  intervalMs(): number;
}

export class ShortPassStatus {
  private before: RefreshState | null = null;
  private startedAt = 0;
  private shown = false;

  private d: PassStatusDeps;

  constructor(deps: PassStatusDeps) {
    this.d = deps;
  }

  begin(): void {
    this.before = this.d.get();
    this.startedAt = this.d.now();
    this.shown = false;
  }

  /** Progress from the run. Returns true when the status changed, so the caller sends it to the page. */
  progress(phase: Extract<RefreshState, { kind: 'running' }>['phase'], done: number, total: number, skipped: Record<string, number>): boolean {
    const current = this.d.get();
    if (this.shown) {
      if (current.kind !== 'running') return false; // the Mac went to sleep, or the network dropped: that status wins
    } else {
      if (this.d.now() - this.startedAt < SHOW_AFTER_MS) return false;
      if (current.kind !== 'idle') return false; // a full refresh or a pause owns the status line
    }
    this.shown = true;
    this.d.set({ kind: 'running', phase, done, total, skipped });
    return true;
  }

  /** The pass ended. Puts the previous status back if this pass changed it. Returns true when it did. */
  end(): boolean {
    const before = this.before;
    const wasShown = this.shown;
    this.before = null;
    this.shown = false;
    if (!wasShown || !before || this.d.get().kind !== 'running') return false;
    this.d.set(before.kind === 'idle' && before.lastFinished !== null ? { ...before, nextAt: before.lastFinished + this.d.intervalMs() } : before);
    return true;
  }
}

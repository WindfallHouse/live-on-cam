// One queue for every check run, so runs never overlap and the next scheduled refresh is always set.
// A full refresh wins over a quick check of new rooms; rooms added during a full run are checked after it.

export interface SchedulerDeps {
  /** Runs a full refresh. May return the ids of the rooms it checked; waiting quick checks for any other room then still run afterwards. */
  runFull(): Promise<void | number[]>;
  runRooms(ids: number[]): Promise<void>;
  /** Minutes between full refreshes, as milliseconds. A function so a changed setting applies to the next one. */
  intervalMs: number | (() => number);
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** Errors are logged and never stop the queue. */
  onError?: (err: unknown) => void;
}

export class Scheduler {
  private fullWanted = false;
  private ids = new Set<number>();
  private loop: Promise<void> | null = null;
  private timer: unknown = null;
  private paused = false;
  private lastFinished: number | null = null;
  private d: Required<SchedulerDeps>;

  constructor(deps: SchedulerDeps) {
    this.d = {
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      onError: (err) => console.error(err),
      now: () => Date.now(),
      ...deps,
    };
  }

  /** Full refresh as soon as possible (now, or right after the current run). */
  requestFull(): Promise<void> {
    this.paused = false;
    this.fullWanted = true;
    return this.kick();
  }

  /** Quick check of just these rooms (for example rooms just added). */
  requestRooms(ids: number[]): Promise<void> {
    ids.forEach((id) => this.ids.add(id));
    return this.kick();
  }

  /** Stops the timer, for example while the Mac sleeps. requestFull resumes. */
  pause(): void {
    this.paused = true;
    this.cancelTimer();
  }

  /**
   * The refresh interval changed: move the waiting timer to match, counted from the end of the last refresh
   * (so shortening it can start a refresh right away). Does nothing while a run is going, since that run
   * sets its own timer when it ends, or while paused.
   */
  reschedule(): void {
    if (this.paused || this.loop || this.timer === null || this.lastFinished === null) return;
    this.cancelTimer();
    const wait = Math.max(0, this.lastFinished + this.interval() - this.d.now());
    this.timer = this.d.setTimer(() => void this.requestFull(), wait);
  }

  private interval(): number {
    return typeof this.d.intervalMs === 'function' ? this.d.intervalMs() : this.d.intervalMs;
  }

  get busy(): boolean {
    return this.loop !== null;
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.d.clearTimer(this.timer);
    this.timer = null;
  }

  private kick(): Promise<void> {
    if (!this.loop) this.loop = this.drain().finally(() => { this.loop = null; });
    return this.loop;
  }

  private async drain(): Promise<void> {
    while (this.fullWanted || this.ids.size > 0) {
      if (this.fullWanted) {
        this.fullWanted = false;
        const waiting = [...this.ids];
        this.ids.clear(); // rooms waiting now are covered by the full run, unless it reports it left them out
        this.cancelTimer();
        try {
          const covered = await this.d.runFull();
          if (Array.isArray(covered)) {
            const done = new Set(covered);
            for (const id of waiting) if (!done.has(id)) this.ids.add(id);
          }
        } catch (err) {
          this.d.onError(err);
        } finally {
          // The next refresh is timed from the end of this one.
          this.lastFinished = this.d.now();
          if (!this.paused) this.timer = this.d.setTimer(() => void this.requestFull(), this.interval());
        }
      } else {
        const list = [...this.ids];
        this.ids.clear();
        try {
          await this.d.runRooms(list);
        } catch (err) {
          this.d.onError(err);
        }
      }
    }
  }
}

// When the Touch ID lock card may ask for Touch ID by itself. Pure, so it is tested without a window.
//
// Rule: one automatic ask as soon as the window is in front (at once if the page opens in front, otherwise the first
// time the person brings it forward or clicks it), and after a prompt only when they bring it forward again (it lost
// focus while nothing was being asked, then got it back). Cancelling never starts another prompt: the focus that comes
// back when the system sheet closes is ignored.

/** Focus and blur events this soon after a prompt closes belong to the system sheet closing, not to the person. */
export const SETTLE_MS = 1500;

export class PromptGate {
  private busy = false;
  private armed = true;
  private blurred = false;
  private endedAt = Number.NEGATIVE_INFINITY;

  /** The prompt is up: the window losing focus now is the system sheet taking it. */
  start(): void {
    this.busy = true;
    this.armed = false;
    this.blurred = false;
  }

  /** The prompt closed, confirmed or cancelled. */
  end(now: number): void {
    this.busy = false;
    this.endedAt = now;
  }

  /** The window lost focus. */
  blur(now: number): void {
    if (!this.busy && now - this.endedAt >= SETTLE_MS) this.blurred = true;
  }

  /** The window got focus. True when that should start an automatic prompt. */
  focus(now: number): boolean {
    if (this.busy) return false;
    if (this.blurred && now - this.endedAt >= SETTLE_MS) { this.blurred = false; this.armed = true; }
    return this.armed;
  }

  /** The window could not be asked after all (it was not in front when the main side looked): ask again at the next chance. */
  rearm(): void {
    this.armed = true;
  }

  /** The page just opened: ask now only if the window is in front; otherwise wait for it to be brought forward. */
  askAtStart(inFront: boolean): boolean {
    return inFront && !this.busy && this.armed;
  }
}

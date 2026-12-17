// The app's own progress window (owner, 2026-12-12; mockup docs/mockups/Lifecycle.dc.html "Updating"): the app icon, a title,
// one line of text, a bar and a short list of steps. It has no buttons: it cannot be dismissed, and it closes when the work
// ends (a failure then opens the usual confirmation window). Pure, so the rules are tested without a window.

export interface ProgressView {
  title: string;
  text: string;
  /** The steps, in order, for example Downloading, Checking the signature, Replacing the app, Restarting. */
  steps: string[];
  /** Index of the step being worked on. Steps before it show as done, after it as waiting. */
  current: number;
  /** 0 to 1 for the bar of the current step, or null when the length is not known. */
  fraction: number | null;
  /** An optional small note under the steps, for example what macOS asks after the restart. */
  note?: string;
}

export type StepState = 'done' | 'active' | 'todo';

export function stepStates(v: ProgressView): StepState[] {
  return v.steps.map((_s, i) => (i < v.current ? 'done' : i === v.current ? 'active' : 'todo'));
}

/** The bar's width as a whole percent: finished steps count in full, the current one by its fraction. 0 to 100. */
export function overallPercent(v: ProgressView): number {
  const n = v.steps.length;
  if (n === 0) return 0;
  const cur = v.fraction === null ? 0 : Math.min(1, Math.max(0, v.fraction));
  return Math.round(Math.min(100, Math.max(0, ((Math.max(0, v.current) + cur) / n) * 100)));
}

export function progressProblem(v: ProgressView): string | null {
  if (typeof v.title !== 'string' || v.title.trim() === '') return 'a progress window needs a title';
  if (!Array.isArray(v.steps) || v.steps.length < 1 || v.steps.length > 6) return 'a progress window has one to six steps';
  if (v.steps.some((s) => typeof s !== 'string' || s.trim() === '')) return 'every step needs a name';
  if (!Number.isInteger(v.current) || v.current < 0 || v.current >= v.steps.length) return 'current is not a step';
  if (v.fraction !== null && !(v.fraction >= 0 && v.fraction <= 1)) return 'fraction is 0 to 1 or null';
  if (v.note !== undefined && (typeof v.note !== 'string' || v.note.trim() === '')) return 'a note is text';
  return null;
}

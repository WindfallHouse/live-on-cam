// The app's own confirmation window (owner, 2026-12-12): icon, title, text, buttons. Used by every install, update and uninstall
// question, and by Delete, Restore and Start over as they move over from macOS's standard alert. Mockup: docs/mockups/Lifecycle.dc.html.
// The main process asks (ConfirmBroker.ask) and waits; the page draws the window and answers with the index of the button clicked.
// This file is pure, so the rules are tested without a window.

export interface ConfirmButton {
  label: string;
  /** 'primary' is the purple main button, 'danger' has red text, 'plain' is the default look. */
  kind?: 'plain' | 'primary' | 'danger';
}

export interface ConfirmRequest {
  title: string;
  /** Plain text. A blank line starts a new paragraph; **double stars** make bold lead-ins. Nothing else is interpreted. */
  text: string;
  /** Two or three. Drawn left to right, or top to bottom when `stacked`. */
  buttons: ConfirmButton[];
  /** The button Return presses: the safe one for a destructive question. */
  defaultIndex: number;
  /** The button Esc presses, or null when the window has no cancel (Esc then does nothing). */
  cancelIndex: number | null;
  stacked?: boolean;
  /** A red exclamation badge on the app icon, for a problem. */
  badge?: 'problem';
}

export interface ConfirmOffer extends ConfirmRequest { id: number }

/**
 * The usual question: do this, or Cancel. The action is the first button (red when `destructive`) and Cancel the main, default
 * one on the right, as in the Delete comp, so Return and Esc both leave things as they are. Answer 0 means "do it".
 */
export function confirmAction(title: string, text: string, action: string, destructive: boolean): ConfirmRequest {
  return {
    title, text,
    buttons: [{ label: action, kind: destructive ? 'danger' : 'plain' }, { label: 'Cancel', kind: 'primary' }],
    defaultIndex: 1, cancelIndex: 1,
  };
}

/** What a dismissed window (closed, reloaded, no window) answers when there is no cancel button. */
export const CONFIRM_DISMISSED = -1;

/** Why a request is not allowed, or null. Programming errors, caught in tests rather than by the person. */
export function confirmProblem(r: ConfirmRequest): string | null {
  if (typeof r.title !== 'string' || r.title.trim() === '') return 'a confirmation needs a title';
  if (typeof r.text !== 'string') return 'a confirmation needs text';
  if (!Array.isArray(r.buttons) || r.buttons.length < 1 || r.buttons.length > 3) return 'a confirmation has one to three buttons';
  if (r.buttons.some((b) => typeof b.label !== 'string' || b.label.trim() === '')) return 'every button needs a label';
  if (!Number.isInteger(r.defaultIndex) || r.defaultIndex < 0 || r.defaultIndex >= r.buttons.length) return 'defaultIndex is not a button';
  if (r.cancelIndex !== null && (!Number.isInteger(r.cancelIndex) || r.cancelIndex < 0 || r.cancelIndex >= r.buttons.length)) return 'cancelIndex is not a button';
  return null;
}

export interface TextPiece { text: string; bold: boolean }

/** The text as paragraphs of pieces: split at blank lines, and at **bold** markers. An unmatched marker stays as typed. */
export function confirmParagraphs(text: string): TextPiece[][] {
  return text.split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p !== '').map((p) => {
    const pieces: TextPiece[] = [];
    const re = /\*\*([^*]+)\*\*/g;
    let last = 0;
    for (let m = re.exec(p); m; m = re.exec(p)) {
      if (m.index > last) pieces.push({ text: p.slice(last, m.index), bold: false });
      pieces.push({ text: m[1] ?? '', bold: true });
      last = m.index + m[0].length;
    }
    if (last < p.length) pieces.push({ text: p.slice(last), bold: false });
    return pieces;
  });
}

/**
 * Keeps the questions the main process has asked and not yet had answered. `send` puts an offer in front of the person and says
 * whether it could (false when there is no window). One answer per question; anything else is ignored.
 */
export class ConfirmBroker {
  private nextId = 1;
  private readonly pending = new Map<number, { cancel: number; resolve: (i: number) => void; buttons: number }>();

  private readonly send: (offer: ConfirmOffer) => boolean;

  constructor(send: (offer: ConfirmOffer) => boolean) { this.send = send; }

  /** Asks and waits. Resolves with the index of the button chosen, the cancel button if the window went away, or CONFIRM_DISMISSED. */
  ask(request: ConfirmRequest): Promise<number> {
    const problem = confirmProblem(request);
    if (problem) throw new Error(`Bad confirmation: ${problem}`);
    const id = this.nextId++;
    const cancel = request.cancelIndex ?? CONFIRM_DISMISSED;
    return new Promise<number>((resolve) => {
      this.pending.set(id, { cancel, resolve, buttons: request.buttons.length });
      let sent = false;
      try { sent = this.send({ ...request, id }); } catch { sent = false; }
      if (!sent) { this.pending.delete(id); resolve(cancel); }
    });
  }

  /** The page answered. Unknown or repeated ids, and indexes that are not a button, are ignored. */
  answer(id: unknown, index: unknown): boolean {
    if (typeof id !== 'number' || typeof index !== 'number' || !Number.isInteger(index)) return false;
    const p = this.pending.get(id);
    if (!p || index < 0 || index >= p.buttons) return false;
    this.pending.delete(id);
    p.resolve(index);
    return true;
  }

  /** The window closed or the page reloaded: every open question counts as cancelled. */
  cancelAll(): void {
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const p of all) p.resolve(p.cancel);
  }

  get openCount(): number { return this.pending.size; }
}

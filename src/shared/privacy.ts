// Privacy settings helpers shared by the window and the main process.

export const DEFAULT_QUICK_HIDE = 'Control+Alt+H';

const MODIFIERS = ['Command', 'Control', 'Alt', 'Shift'] as const;
const KEY = /^([A-Z0-9]|F([1-9]|1[0-9]|2[0-4]))$/;

/**
 * Whether this is a shortcut the app accepts: one to four modifiers in the usual order (Command, Control, Alt, Shift)
 * and one letter, digit or function key, with at least one of Command, Control or Alt so it cannot clash with typing.
 */
export function validAccelerator(text: unknown): text is string {
  if (typeof text !== 'string' || text.length > 40) return false;
  const parts = text.split('+');
  const key = parts.pop() ?? '';
  if (!KEY.test(key) || parts.length === 0) return false;
  let last = -1;
  for (const p of parts) {
    const at = MODIFIERS.indexOf(p as (typeof MODIFIERS)[number]);
    if (at <= last) return false; // unknown, repeated or out of order
    last = at;
  }
  return parts.some((p) => p !== 'Shift');
}

const SYMBOL: Record<string, string> = { Command: '⌘', Control: '⌃', Alt: '⌥', Shift: '⇧' };

/** "Control+Alt+H" as Mac people read it: ⌃⌥H. */
export function showAccelerator(accelerator: string): string {
  return accelerator.split('+').map((p) => SYMBOL[p] ?? p).join('');
}

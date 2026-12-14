// Where the running app lives, and the "Move to Applications?" question (slice 5; mockup: Lifecycle board, section 1).
// Pure, so the wording and the rules are tested without a Mac. main.ts asks Electron whether the app is in an Applications
// folder (app.isInApplicationsFolder) and uses this only to word the question and to pick Move or Copy.
import { basename, dirname, join, sep } from 'node:path';
import type { ConfirmRequest } from '../shared/confirm.ts';

export interface AppPlace {
  /** The disk image (or any mounted volume) is read-only, so the app is copied; anywhere else it is moved. */
  kind: 'image' | 'other';
  /** Finishes the sentence "... is running from ___": "your Downloads folder", "the disk image", "the folder “Desktop”". */
  where: string;
}

/** The .app folder that holds the running program, from the path of the program (process.execPath), or null if there is none. */
export function bundlePath(execPath: string): string | null {
  const m = /^(.*?\.app)(\/|$)/.exec(execPath);
  return m ? (m[1] ?? null) : null;
}

/** Describes where an app that is not in Applications sits. `home` is the person's home folder. */
export function describePlace(bundle: string, home: string): AppPlace {
  if (bundle.startsWith('/Volumes/')) return { kind: 'image', where: 'the disk image' };
  if (bundle.startsWith(join(home, 'Downloads') + sep)) return { kind: 'other', where: 'your Downloads folder' };
  if (bundle.includes('/AppTranslocation/')) return { kind: 'other', where: 'a temporary location macOS uses for apps opened from Downloads' };
  const folder = basename(dirname(bundle));
  return { kind: 'other', where: folder ? `the folder “${folder}”` : 'outside the Applications folder' };
}

/** The question: Not now (asks again next time) or Move / Copy to Applications. Not now is Esc; the action is Return. */
export function moveQuestion(place: AppPlace, appName: string): ConfirmRequest {
  const copy = place.kind === 'image';
  return {
    title: copy ? 'Copy to Applications?' : 'Move to Applications?',
    text: `${appName} is running from ${place.where}. In Applications it can update itself.`,
    buttons: [{ label: 'Not now' }, { label: copy ? 'Copy to Applications' : 'Move to Applications', kind: 'primary' }],
    defaultIndex: 1, cancelIndex: 0,
  };
}

/** Electron asks what to do when Applications already holds a copy; the answer is true to carry on and replace it. */
export function replaceOnConflict(type: 'exists' | 'existsAndRunning'): boolean {
  // An older copy is replaced (that is what moving here means). A copy that is open right now is left alone.
  return type === 'exists';
}

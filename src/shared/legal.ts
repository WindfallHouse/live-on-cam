import { APP_DISPLAY_NAME } from './appname.ts';

/**
 * First-run confirmation. PLACEHOLDER WORDING: drafted from the mockup (docs/mockups/FirstRun.dc.html)
 * and needs a lawyer's review before any public release.
 *
 * Raise LEGAL_VERSION whenever the wording changes in a way that needs a new confirmation:
 * everyone is then asked once more.
 */
export const LEGAL_VERSION = 1;

/** Affiliate links are not used by this build, so the affiliate panel is not shown. Builds that use them set this to true. */
export const USES_AFFILIATE_LINKS = false;

export const LEGAL_INTRO =
  `${APP_DISPLAY_NAME} keeps a list of links to adult websites that you choose. It does not host, store or show any of that content itself.`;

/** Each statement has to be checked before Continue is enabled. */
export const LEGAL_STATEMENTS: readonly string[] = [
  'I am of legal age where I live.',
  'Viewing adult content is legal where I live.',
  'I am responsible for what I add and view, and for following each website’s terms. The authors accept no liability.',
];

export const LICENSE_STATEMENT = 'I have read and accept the license.';

export const AFFILIATE_NOTE =
  'Links that open websites may include the authors’ affiliate code, which can earn them a commission at no cost to you.';

export const LICENSE_TEXT = `${APP_DISPLAY_NAME} license (draft)

This is a personal tool. You may use it for your own, private purposes.

The software is provided "as is", without warranty of any kind. The authors are not liable for any claim, damage or other liability arising from its use.

You are responsible for the links you add, for the content you choose to view, and for following the terms of every website you use. The software does not host, store or show adult content; it only keeps your list and opens the websites you chose in your browser.

Your list and settings stay on this Mac. The app does not send them to the authors.

This text is a placeholder and must be reviewed by a lawyer before the app is shared with anyone.`;

/** The confirmation counts only if it was given for the current wording. */
export function legalAccepted(storedVersion: string | null): boolean {
  return storedVersion === String(LEGAL_VERSION);
}

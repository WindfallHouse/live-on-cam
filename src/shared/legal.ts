import { APP_DISPLAY_NAME } from './appname.ts';

/**
 * First-run confirmation, drafted from the mockup (docs/mockups/FirstRun.dc.html). The wording is the project owner’s own
 * (no lawyer review is planned); see docs/SPEC.md.
 *
 * Raise LEGAL_VERSION whenever the wording changes in a way that needs a new confirmation:
 * everyone is then asked once more.
 */
export const LEGAL_VERSION = 2;

/** Affiliate links are not used by this build, so the affiliate panel is not shown. Builds that use them set this to true. */
export const USES_AFFILIATE_LINKS = false;

export const LEGAL_INTRO =
  `${APP_DISPLAY_NAME} keeps a list of links to adult websites that you choose. It does not host, store or show any of that content itself.`;

/** Each statement has to be checked before Continue is enabled. */
export const LEGAL_STATEMENTS: readonly string[] = [
  'Adult content is legal to view where I live, and I am of legal age.',
  'I am responsible for the links I add, what I view, and following each website’s terms.',
];

export const TERMS_STATEMENT = 'I have read and accept the terms of use.';

export const AFFILIATE_NOTE =
  'Links that open websites may include the authors’ affiliate code, which can earn them a commission at no cost to you.';

/**
 * The terms of use, in plain words. Everything here has to stay true of the build: encrypted storage, no accounts or
 * tracking, the daily update check, the saved profile pictures. The README (Privacy) and the project page say the same.
 */
export const TERMS_TEXT = `${APP_DISPLAY_NAME}: terms of use

${APP_DISPLAY_NAME}. A free, open-source Mac application that shows which of your favorite adult cam performers are live.

Adult content. This app is for adults. You confirm that viewing adult content is legal where you live and you are of legal age. This is your own statement; the app does not verify age. ${APP_DISPLAY_NAME} does not host or stream any adult content. For each cam in your list it keeps a small profile picture, saved encrypted on this Mac, and it shows the site’s live preview image while the app is open (previews are not saved). To watch, it opens the cam provider’s website in your browser. You are responsible for the links you add, for what you choose to view, and for following the laws where you live and the terms of every website you use. Do not add links to content that is illegal where you live.

Your data. Privacy is important. ${APP_DISPLAY_NAME} does not create user accounts or store any user information in the cloud. There is no tracking and there are no analytics. Your list and settings are encrypted and stored on this Mac. They are not tracked or automatically shared in any way. The app asks the cam provider websites only for public information about the cams in your list, and slows down or stops when a website asks it to. These websites see your internet address when the app asks them, as they would if you visited them. Once a day the app asks GitHub whether a newer version exists (GitHub sees the request the same way); you can turn this off in Settings. Updates install only when you click Update. Removing the app with “Remove app and data” deletes your data.

Websites are not affiliated. The cam provider websites the app checks are not connected to the app or its authors and have not endorsed the app. Their brands and content belong to their respective owners.

Availability. Sites can change or block access at any time, and the app may stop working for a site. Some places require sites to verify your age; the app does not replace that, and a site that blocks access shows as blocked.

No warranty. To the extent permitted by law, the software is provided “as is”, without warranty of any kind, and the authors are not liable for any claim, damage or other liability arising from its use.

Open source. The code is released under the MIT License. The full license text is in the project’s repository and inside the app.

Changes and questions. If these terms change in a way that needs your agreement again, the app will ask once again. Questions or problems: open an issue in the project’s repository.`;

/** The confirmation counts only if it was given for the current wording. */
export function legalAccepted(storedVersion: string | null): boolean {
  return storedVersion === String(LEGAL_VERSION);
}

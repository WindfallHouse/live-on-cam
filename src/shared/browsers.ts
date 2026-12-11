// Browsers the app can open rooms in, and how each is told to use a private window.

export type BrowserKind = 'chromium' | 'firefox' | 'safari';

export interface BrowserInfo {
  /** The name macOS knows the app by (what `open -a` takes). */
  name: string;
  kind: BrowserKind;
  /** The flag that opens a private window, or null when the browser cannot be told to from outside. */
  privateFlag: string | null;
}

export const BROWSERS: readonly BrowserInfo[] = [
  { name: 'Brave Browser', kind: 'chromium', privateFlag: '--incognito' },
  { name: 'Google Chrome', kind: 'chromium', privateFlag: '--incognito' },
  { name: 'Microsoft Edge', kind: 'chromium', privateFlag: '--inprivate' },
  { name: 'Vivaldi', kind: 'chromium', privateFlag: '--incognito' },
  { name: 'Opera', kind: 'chromium', privateFlag: '--private' },
  { name: 'Firefox', kind: 'firefox', privateFlag: '-private-window' },
  { name: 'Safari', kind: 'safari', privateFlag: null },
];

/** The saved value meaning "whatever macOS has as the default browser". It is the default; an older saved "auto" counts as unknown, so it also means this. */
export const BROWSER_SYSTEM = 'system';

export function browserByName(name: string): BrowserInfo | undefined {
  return BROWSERS.find((b) => b.name === name);
}

/** Whether a saved value is one the app knows: system, or a browser in the list. */
export function validBrowser(value: unknown): value is string {
  return typeof value === 'string' && (value === BROWSER_SYSTEM || !!browserByName(value));
}

/**
 * Matches the name macOS gives for the default browser (for example "Google Chrome" or "Google Chrome.app")
 * to a supported browser, or null when it is not one the app knows (Arc, for example).
 */
export function supportedBrowser(raw: string | null | undefined): string | null {
  const n = (raw ?? '').trim().replace(/\.app$/i, '').toLowerCase();
  return BROWSERS.find((b) => b.name.toLowerCase() === n)?.name ?? null;
}

/** The browser a choice really means: the choice itself, or for the system default the supported browser macOS has as default (if installed). */
export function effectiveBrowser(choice: string, installed: readonly string[], systemDefault: string | null): string | null {
  if (choice === BROWSER_SYSTEM) {
    const d = supportedBrowser(systemDefault);
    return d && installed.includes(d) ? d : null;
  }
  return browserByName(choice) ? choice : null;
}

/** Whether "Open in a private window" can work for this choice. Safari and unknown browsers cannot be told to; the system default counts as the browser macOS has as default. */
export function canGoPrivate(choice: string, installed: readonly string[], systemDefault: string | null = null): boolean {
  const name = effectiveBrowser(choice, installed, systemDefault);
  return !!(name && browserByName(name)?.privateFlag);
}

export interface LaunchPlan {
  /** A browser by name, to open with `open`, or null for the system default. */
  browser: string | null;
  /** Arguments after the app, and whether `open -n` (a new instance) is used. */
  args: string[];
  privateWindow: boolean;
}

/**
 * Works out how to open the links. `installed` is the list of browsers found on this Mac.
 * A private window is only asked for when the browser can do it; otherwise the links open normally.
 * With the system default and a private window wanted, the browser macOS has as default is used when it is a supported one.
 */
export function planLaunch(choice: string, wantPrivate: boolean, installed: readonly string[], urls: string[], systemDefault: string | null = null): LaunchPlan {
  let name: string | null = null;
  if (choice !== BROWSER_SYSTEM && installed.includes(choice)) name = choice;
  else if (choice === BROWSER_SYSTEM && wantPrivate && canGoPrivate(choice, installed, systemDefault)) name = effectiveBrowser(choice, installed, systemDefault);
  if (!name) return { browser: null, args: urls, privateWindow: false };
  const info = browserByName(name);
  const flag = wantPrivate ? info?.privateFlag ?? null : null;
  return { browser: name, args: flag ? [flag, ...urls] : urls, privateWindow: !!flag };
}

// Everything that depends on the operating system lives here, so other systems can be added later.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { app, type Menu, shell } from 'electron';
import { BROWSERS, browserByName, planLaunch } from '../../shared/browsers.ts';

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, (err) => (err ? reject(err) : resolve()));
  });
}

/** Firefox's program, in the system or the user's Applications folder (it can be installed in either). */
function firefoxProgram(): string {
  const inside = 'Firefox.app/Contents/MacOS/firefox';
  const candidates = ['/Applications', join(app.getPath('home'), 'Applications')].map((d) => join(d, inside));
  return candidates.find((c) => existsSync(c)) ?? candidates[0] ?? '';
}

/** The supported browsers that are installed on this Mac (none elsewhere: the system default is used). */
let browsersAt = 0;
let browsersCache: string[] = [];
const BROWSERS_TTL_MS = 60_000;

export async function installedBrowsers(): Promise<string[]> {
  if (process.platform !== 'darwin') return [];
  // Asking the system for each browser is slow; installs rarely change, so a minute-old answer is fine.
  if (Date.now() - browsersAt < BROWSERS_TTL_MS) return browsersCache;
  const found: string[] = [];
  for (const b of BROWSERS) {
    try { await run('open', ['-Ra', b.name]); found.push(b.name); } catch { /* not installed */ }
  }
  browsersCache = found;
  browsersAt = Date.now();
  return found;
}

/** The name macOS gives its default web browser, or null when it cannot be read. Cheap, so asked fresh each time. */
export function systemDefaultBrowser(): string | null {
  if (process.platform !== 'darwin') return null;
  try {
    const name = app.getApplicationNameForProtocol('https://example.com').trim();
    return name || null;
  } catch { return null; }
}

/**
 * Opens links in the chosen browser, in one private window when asked and possible.
 * Chromium browsers get a new instance with the flag; Firefox is called directly so a running Firefox takes the links;
 * Safari and the system default open the links normally.
 */
export async function openInBrowser(urls: string[], choice: string, wantPrivate: boolean): Promise<void> {
  if (urls.length === 0) return;
  if (process.platform === 'darwin') {
    try {
      const plan = planLaunch(choice, wantPrivate, await installedBrowsers(), urls, systemDefaultBrowser());
      if (plan.browser) {
        const kind = browserByName(plan.browser)?.kind;
        if (kind === 'chromium') await run('open', ['-na', plan.browser, '--args', ...plan.args]);
        else if (kind === 'firefox') await run(firefoxProgram(), plan.args);
        else await run('open', ['-a', plan.browser, ...plan.args]);
        return;
      }
    } catch {
      // fall through to the default browser
    }
  }
  for (const url of urls) await shell.openExternal(url);
}

// ---- Dock (macOS). Elsewhere these do nothing for now.

/** Shows the number of live rooms on the Dock icon; nothing when none are live. */
export function setLiveBadge(count: number): void {
  if (process.platform === 'darwin') app.dock?.setBadge(count > 0 ? String(count) : '');
}

/** The menu shown when the Dock icon is right-clicked. */
export function setDockMenu(menu: Menu): void {
  if (process.platform === 'darwin') app.dock?.setMenu(menu);
}

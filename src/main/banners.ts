// Banners: conditions that last until they are fixed. This file decides which ones exist right now
// (pure, so it can be tested) and remembers which ones the owner hid.
import type { Banner, ProviderId } from '../shared/types.ts';
import { PROVIDER_NAMES, type KeyStatus } from '../shared/types.ts';
import { FAILING_AFTER, SLOWED_FOR_MS, redact, type SiteInfo } from './health.ts';

export interface BannerInput {
  now: number;
  online: boolean;
  sites: SiteInfo[];
  /** When the last full refresh finished, and when the next one is due (null if not known). */
  lastFinished: number | null;
  nextAt: number | null;
  /** The last error from saving the data file, if the latest save failed. */
  saveError: string | null;
  /** Failed checks per site, for "rooms affected". */
  failedRooms: Partial<Record<ProviderId, number>>;
  /** Sites that need a key, with how many of the owner's rooms are on each. */
  keys?: Array<{ provider: ProviderId; status: KeyStatus; rooms: number }>;
  /** A newer version found by the update check, if any. */
  update?: { version: string; current: string; canInstall: boolean } | null;
}

function clock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const RANK = { error: 0, warning: 1, info: 2 } as const;
const ORDER = ['data', 'key', 'unexpected', 'down', 'rate', 'internet', 'update'];

export function computeBanners(i: BannerInput): Banner[] {
  const out: Array<Banner & { order: number }> = [];
  const next = i.nextAt !== null && i.nextAt > i.now ? `at ${clock(i.nextAt)}` : 'soon';
  const lastCheck = i.lastFinished !== null ? clock(i.lastFinished) : 'never';
  const add = (kind: string, b: Banner): void => { out.push({ ...b, order: ORDER.indexOf(kind) }); };

  if (i.saveError !== null) {
    add('data', {
      id: 'data-folder', severity: 'error',
      text: 'Your changes could not be saved. Is the data folder available, for example an external drive?',
      actions: ['retry', 'show_folder', 'choose_folder'],
      details: [
        { label: 'What happened', value: redact(i.saveError, []) },
        { label: 'What it means', value: 'The app keeps working from memory. Changes since the last save are lost if the app quits before a save works.' },
        { label: 'Next try', value: 'Within a few seconds, or press Retry' },
      ],
    });
  }

  if (i.update) {
    add('update', {
      id: `update:${i.update.version}`, severity: 'info',
      text: `Version ${i.update.version} is available. You have ${i.update.current}.${i.update.canInstall ? '' : ' Get it from the release page.'}`,
      actions: i.update.canInstall ? ['whats_new', 'update'] : ['whats_new'],
      details: [
        { label: 'What happens', value: i.update.canInstall ? 'Nothing installs until you press Update. The app then downloads the new version, checks it, replaces itself and restarts. Your cams and settings stay.' : 'This copy of the app cannot replace itself (a developer build, or a folder this Mac account cannot change), so What\u2019s new opens the release page, where the new version can be downloaded.' },
        { label: 'Not now', value: 'Close this message. It comes back for the next version.' },
      ],
    });
  }

  for (const k of i.keys ?? []) {
    if (k.rooms === 0) continue;
    const name = PROVIDER_NAMES[k.provider];
    const rooms = `${k.rooms} cam${k.rooms === 1 ? '' : 's'}`;
    if (k.status === 'missing') {
      add('key', {
        id: `key-missing:${k.provider}`, severity: 'warning',
        text: `${name} key missing. Add it in Settings.`,
        actions: ['add_key', 'skip_key'],
        details: [
          { label: 'What happened', value: `${name} needs your own key before its cams can be checked, and none is saved.` },
          { label: 'What it means', value: `${rooms} ${k.rooms === 1 ? 'waits' : 'wait'} in Provider Not Enabled. Other sites are not affected.` },
          { label: 'Next step', value: 'Add the key in Settings, or choose "Do not remind me" to stop this message for the site.' },
        ],
      });
    } else if (k.status === 'rejected') {
      add('key', {
        id: `key-rejected:${k.provider}`, severity: 'error',
        text: `${name} did not accept your key. Replace it in Settings.`,
        actions: ['add_key'],
        details: [
          { label: 'What happened', value: `${name} refused the saved key. It may have expired, been changed or been copied wrongly.` },
          { label: 'What it means', value: `${rooms} cannot be checked until the key is replaced. Other sites are not affected.` },
          { label: 'Next step', value: 'Replace the key in Settings.' },
        ],
      });
    }
  }

  if (!i.online) {
    add('internet', {
      id: 'no-internet', severity: 'warning',
      text: i.lastFinished !== null ? `No internet connection. Showing last known state from ${lastCheck}.` : 'No internet connection.',
      actions: ['retry'],
      details: [
        { label: 'What happened', value: 'This Mac is not connected to the internet. Checking is paused.' },
        { label: 'Last success', value: lastCheck },
        { label: 'Next try', value: 'As soon as the connection returns' },
      ],
    });
  }

  for (const s of i.sites) {
    const name = PROVIDER_NAMES[s.provider];
    const affected = `${i.failedRooms[s.provider] ?? 0} of ${s.rooms} cams`;
    const lastOk = s.lastOk !== null ? clock(s.lastOk) : 'none yet';
    if (s.rateLimitedAt !== null && i.now - s.rateLimitedAt < SLOWED_FOR_MS) {
      add('rate', {
        id: `rate:${s.provider}`, severity: 'warning',
        text: `${name} is rate limiting requests. Slowing down, next try ${next}.`,
        actions: ['retry'],
        details: [
          { label: 'What happened', value: `${name} asked us to slow down at ${clock(s.rateLimitedAt)}. Checks to it are spaced further apart for now, so a full check takes longer.` },
          { label: 'Last success', value: lastOk }, { label: 'Next try', value: next.replace(/^at /, '') }, { label: 'Cams affected', value: affected },
        ],
      });
      continue;
    }
    if (s.failStreak < FAILING_AFTER) continue;
    if (s.lastKind === 'unexpected') {
      add('unexpected', {
        id: `format:${s.provider}`, severity: 'error',
        text: `${name} sent data the app does not understand. Other sites are not affected.`,
        actions: ['copy_diagnostics'],
        details: [
          { label: 'What happened', value: `${name} gave an answer in a form the app does not know, ${s.failStreak} checks in a row. The site may have changed. ${redact(s.lastError ?? '', [])}`.trim() },
          { label: 'Last success', value: lastOk }, { label: 'Next try', value: `${next.replace(/^at /, '')} (it clears when a check works)` }, { label: 'Cams affected', value: affected },
        ],
      });
    } else if ((s.lastKind === 'network' || s.lastKind === 'unavailable') && i.online) {
      add('down', {
        id: `down:${s.provider}`, severity: 'warning',
        text: `${name} is not responding. Retrying ${next}.`,
        actions: ['retry', 'copy_diagnostics'],
        details: [
          { label: 'What happened', value: `${name} did not answer ${s.failStreak} checks in a row (${redact(s.lastError ?? 'no answer', [])}).` },
          { label: 'Last success', value: lastOk }, { label: 'Next try', value: next.replace(/^at /, '') }, { label: 'Cams affected', value: affected },
        ],
      });
    }
  }

  return out
    .sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.order - b.order)
    .map(({ order: _o, ...b }) => b);
}

/** Remembers which conditions the owner hid. A hidden one comes back only after it has cleared and returned. */
export class BannerBoard {
  private hidden = new Set<string>();

  /** Splits the current conditions into what to show and how many are hidden. Hidden ones that cleared are forgotten. */
  apply(all: Banner[]): { visible: Banner[]; hidden: number } {
    const ids = new Set(all.map((b) => b.id));
    for (const id of [...this.hidden]) if (!ids.has(id)) this.hidden.delete(id);
    return { visible: all.filter((b) => !this.hidden.has(b.id)), hidden: all.filter((b) => this.hidden.has(b.id)).length };
  }

  hide(id: string): void { this.hidden.add(id); }
  showAll(): void { this.hidden.clear(); }
}

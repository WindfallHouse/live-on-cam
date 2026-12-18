// What the menu bar item shows: the glyph, the count and the list. Pure, so it can be tested;
// main.ts turns it into a real Tray and Menu.
import { APP_DISPLAY_NAME } from '../shared/appname.ts';
import type { MuteChoice, MutedUntil, ProviderId } from '../shared/types.ts';
import { noneLiveTitle } from '../shared/messages.ts';
import { PAUSE_OPTIONS, PROVIDER_NAMES } from '../shared/types.ts';
import { isMuted } from './alerts.ts';
import type { TrayGlyph } from './trayicons.ts';

export const TRAY_ROWS = 8;

export interface TrayRoom {
  id: number;
  username: string;
  provider: ProviderId;
  liveSince: number | null;
  liveSinceExact: boolean;
  notify: boolean;
}

export interface TrayInput {
  live: TrayRoom[];
  now: number;
  mutedUntil: MutedUntil;
  problem: boolean;
  /** Next scheduled check, if known. */
  nextAt: number | null;
  /** A full refresh is running, so rooms are still being checked. */
  checking?: boolean;
}

export type TrayAction =
  | { kind: 'open'; id: number }
  | { kind: 'show' } | { kind: 'settings' } | { kind: 'quit' }
  | { kind: 'mute'; choice: Exclude<MuteChoice, 'off'> } | { kind: 'unmute' };

export type TrayItem =
  | { type: 'header'; label: string }
  | { type: 'room'; label: string; sublabel: string; provider: ProviderId; action: TrayAction }
  | { type: 'item'; label: string; accelerator?: string; enabled?: boolean; action: TrayAction }
  | { type: 'submenu'; label: string; items: Array<{ label: string; action: TrayAction }> }
  | { type: 'separator' };

export interface TrayView {
  glyph: TrayGlyph;
  /** Shown next to the glyph; empty when nobody is live. */
  title: string;
  tooltip: string;
  items: TrayItem[];
}

function clock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "9m+", "2h 29m+" ("+" when we only know when we first saw it live), "3h 12m" when exact. */
export function onlineFor(r: TrayRoom, now: number): string {
  if (r.liveSince === null) return '';
  const m = Math.max(0, Math.floor((now - r.liveSince) / 60_000));
  const text = m < 60 ? `${m}m` : m < 24 * 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
  return r.liveSinceExact ? text : `${text}+`;
}

export function trayView(input: TrayInput): TrayView {
  const { live, now } = input;
  const muted = isMuted(input.mutedUntil, now);
  const n = live.length;
  // Two glyphs only: the ampersand with the tally dot while cams are live, dimmed without it when nobody is.
  // A pause and a site problem show in the tooltip and the menu, not in the glyph.
  const glyph: TrayGlyph = n > 0 ? 'live' : 'dim';
  const items: TrayItem[] = [];
  if (n > 0) {
    items.push({ type: 'header', label: `Live now, ${n} cam${n === 1 ? '' : 's'}` });
    // Longest online last.
    const sorted = [...live].sort((a, b) => (b.liveSince ?? 0) - (a.liveSince ?? 0));
    for (const r of sorted.slice(0, TRAY_ROWS)) {
      items.push({
        type: 'room',
        label: r.notify ? `${r.username}  🔔` : r.username,
        sublabel: [PROVIDER_NAMES[r.provider], onlineFor(r, now)].filter(Boolean).join(' · '),
        provider: r.provider,
        action: { kind: 'open', id: r.id },
      });
    }
    if (n > TRAY_ROWS) items.push({ type: 'item', label: `Show all ${n}`, action: { kind: 'show' } });
  } else {
    items.push({ type: 'header', label: noneLiveTitle(input.checking === true, false) });
    if (input.nextAt !== null && input.checking !== true) items.push({ type: 'header', label: `Next check ${clock(input.nextAt)}` });
  }
  items.push({ type: 'separator' });
  items.push({ type: 'item', label: `Show ${APP_DISPLAY_NAME}`, accelerator: 'CmdOrCtrl+1', action: { kind: 'show' } });
  if (muted) {
    const until = input.mutedUntil === 'forever' ? '' : ` (paused until ${clock(input.mutedUntil as number)})`;
    items.push({ type: 'item', label: `Resume notifications${until}`, action: { kind: 'unmute' } });
  } else {
    items.push({
      type: 'submenu', label: 'Pause notifications', items: PAUSE_OPTIONS.map((o) => ({ label: o.label, action: { kind: 'mute' as const, choice: o.id } })),
    });
  }
  items.push({ type: 'separator' });
  items.push({ type: 'item', label: 'Settings…', accelerator: 'CmdOrCtrl+,', action: { kind: 'settings' } });
  items.push({ type: 'item', label: `Quit ${APP_DISPLAY_NAME}`, accelerator: 'CmdOrCtrl+Q', action: { kind: 'quit' } });

  const tip = [n > 0 ? `${n} live` : 'Nobody live'];
  if (muted) tip.push('notifications paused');
  if (input.problem) tip.push('a site needs attention (see Settings)');
  return { glyph, title: n > 0 ? String(n) : '', tooltip: `${APP_DISPLAY_NAME}: ${tip.join(', ')}`, items };
}

// Pure formatting helpers for the UI. 24-hour times, local time zone.
import type { InactiveReason, Room } from '../shared/types.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function clock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "9m", "2h 44m", "3d 4h". Rounds down to whole minutes. */
export function duration(ms: number): string {
  const m = Math.max(0, Math.floor(ms / MIN));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** Card line for a live room. Exact start times get no "+"; first-seen times are a lower bound. */
export function sinceText(room: Pick<Room, 'liveSince' | 'liveSinceExact'>, now: number): string {
  if (room.liveSince === null) return 'Online';
  const d = duration(now - room.liveSince);
  return room.liveSinceExact
    ? `Online ${d} · since ${clock(room.liveSince)}`
    : `Online ${d}+ · seen since ${clock(room.liveSince)}`;
}

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

export function ago(ts: number, now: number): string {
  const ms = now - ts;
  if (ms < MIN) return 'just now';
  if (ms < HOUR) return plural(Math.floor(ms / MIN), 'minute');
  if (ms < DAY) return plural(Math.floor(ms / HOUR), 'hour');
  if (ms < 365 * DAY) return plural(Math.floor(ms / DAY), 'day');
  return plural(Math.floor(ms / (365 * DAY)), 'year');
}

/** For a last-online day (its start): "today", "1 day ago", "5 days ago". */
export function dayAgo(dayStart: number, now: number): string {
  const days = Math.max(0, Math.floor((now - dayStart) / DAY));
  if (days === 0) return 'today';
  if (days === 1) return '1 day ago';
  if (days < 365) return `${days} days ago`;
  return plural(Math.floor(days / 365), 'year');
}

/** Row text for an offline room. */
export function lastOnlineText(room: Pick<Room, 'lastOnline' | 'lastOnlineDayOnly'>, now: number): string {
  if (room.lastOnline === null) return 'Last online unknown';
  if (!room.lastOnlineDayOnly) return ago(room.lastOnline, now);
  const d = dayAgo(room.lastOnline, now);
  return d === 'today' ? 'Last online today' : d;
}

export const INACTIVE_TEXT: Record<InactiveReason, string> = {
  offline_2y: 'Offline 2+ years',
  not_found: 'Page not found',
  banned: 'Banned',
  deleted: 'Deleted',
  password_locked: 'Password locked 30+ days',
  profile_gone: 'Profile no longer available',
  blocked: 'Access blocked',
};

/** Escapes text for HTML. Every room name goes through this. */
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/**
 * Search: every word typed must appear in the room name, the site's name or the room's status note,
 * ignoring case and a leading "@". An empty search matches everything.
 */
export function matchesQuery(room: Pick<Room, 'username' | 'statusDetail'>, providerName: string, query: string): boolean {
  const words = query.toLowerCase().replace(/@/g, ' ').split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = `${room.username} ${providerName} ${room.statusDetail ?? ''}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** The empty list screen (no cams saved yet), with a way back for someone moving to a new Mac. */
export function emptyListHtml(): string {
  return '<div class="empty"><h2>Add your first cams</h2><p>Paste cam links, or import a text file with one link per line. Everything stays on this Mac. No account needed.</p>'
    + '<button class="primary" data-action="add">Add cams</button>'
    + '<div class="empty-restore">Coming back to this Mac? <button class="link" data-action="restore">Restore a backup</button></div></div>';
}

/** A bell menu line for a pause choice: "Pause: 1 hour", "Pause: until I turn it back on". Only the first letter is lowered, so the "I" stays. */
export function pauseMenuLabel(label: string): string {
  return `Pause: ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
}

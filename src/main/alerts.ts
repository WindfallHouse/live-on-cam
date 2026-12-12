// Alerts: when a room with its bell on goes from not live to live, macOS shows a notification.
// Pure logic here (what to send and when); main.ts turns an Alert into a real notification.
import { PAUSE_HOURS, type MuteChoice, type MutedUntil, type ProviderId, type RoomStatus } from '../shared/types.ts';

export interface AlertRoom {
  id: number;
  username: string;
  provider: ProviderId;
  status: RoomStatus;
  notify: boolean;
  lastAlertAt: number | null;
}

export type Alert =
  /** One room. `away` when it came online while the Mac slept or the app was closed. */
  | { kind: 'one'; room: AlertRoom; away?: 'asleep' | 'closed' | null }
  /** Several rooms at once. `away` when they came online while the Mac slept or the app was closed. */
  | { kind: 'group'; rooms: AlertRoom[]; away: 'asleep' | 'closed' | null };

export interface AlerterDeps {
  send(alert: Alert): void;
  /** Records the alert time on these rooms (repeat guard). */
  markAlerted(ids: number[], now: number): void;
  mutedUntil(): MutedUntil;
  repeatMinutes(): number;
  group(): boolean;
  /** True while alerts must wait (the app is locked). Waiting alerts are kept and go out at the next flush. */
  held?: () => boolean;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/** Rooms that go live within this long of each other send one alert (outside a full refresh). */
export const GATHER_MS = 2500;
/** With grouping off, at most this many separate alerts at once; the rest are summed up in one. */
export const MAX_SEPARATE = 4;

export function isMuted(muted: MutedUntil, now: number): boolean {
  return muted === 'forever' || (typeof muted === 'number' && muted > now);
}

export function muteUntil(choice: MuteChoice, now: number): MutedUntil {
  switch (choice) {
    case 'off': return null;
    case 'forever': return 'forever';
    default: return now + PAUSE_HOURS[choice] * 3_600_000;
  }
}

export class Alerter {
  private last = new Map<number, RoomStatus>();
  private pending = new Map<number, AlertRoom>();
  private holding = false;
  private away: 'asleep' | 'closed' | null = null;
  private timer: unknown = null;
  private d: Required<AlerterDeps>;

  constructor(deps: AlerterDeps) {
    this.d = {
      now: Date.now,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      held: () => false,
      ...deps,
    };
  }

  /** The last known statuses (from the saved list at launch). Never alerts by itself. */
  seed(rooms: Array<Pick<AlertRoom, 'id' | 'status'>>): void {
    for (const r of rooms) this.last.set(r.id, r.status);
  }

  forget(id: number): void {
    this.last.delete(id);
    this.pending.delete(id);
  }

  /** Called with every room after a check. Queues an alert when a bell-on room has just gone live. */
  observe(room: AlertRoom): void {
    const before = this.last.get(room.id);
    this.last.set(room.id, room.status);
    // Unknown before (new room, or never checked) is not a "went live": nothing to compare with.
    if (room.status !== 'live' || before === undefined || before === 'live' || before === 'not_checked') return;
    if (!room.notify) return;
    const now = this.d.now();
    if (isMuted(this.d.mutedUntil(), now)) return;
    if (room.lastAlertAt !== null && now - room.lastAlertAt < this.d.repeatMinutes() * 60_000) return;
    this.pending.set(room.id, room);
    if (!this.holding) this.schedule();
  }

  /**
   * A full refresh is starting: alerts are held until it ends, so rooms found live in one refresh send one alert.
   * `away` marks the first refresh after launch or wake: what it finds is summed up as "came online while ...".
   */
  beginRun(away: 'asleep' | 'closed' | null = null): void {
    this.holding = true;
    if (away) this.away = away;
  }

  endRun(): void {
    this.holding = false;
    this.flush();
  }

  private schedule(): void {
    if (this.timer !== null) this.d.clearTimer(this.timer);
    this.timer = this.d.setTimer(() => { this.timer = null; this.flush(); }, GATHER_MS);
  }

  flush(): void {
    if (this.timer !== null) { this.d.clearTimer(this.timer); this.timer = null; }
    if (this.d.held()) return; // kept, not marked as sent: they go out once unlocked, if the rooms are still live
    const away = this.away;
    this.away = null;
    const now = this.d.now();
    // Still live, still belled, and not muted in the meantime.
    const rooms = [...this.pending.values()].filter((r) => this.last.get(r.id) === 'live');
    this.pending.clear();
    if (rooms.length === 0 || isMuted(this.d.mutedUntil(), now)) return;
    this.d.markAlerted(rooms.map((r) => r.id), now);
    if (rooms.length === 1) {
      this.d.send({ kind: 'one', room: rooms[0] as AlertRoom, away });
    } else if (this.d.group() || away) {
      this.d.send({ kind: 'group', rooms, away });
    } else {
      const separate = rooms.length <= MAX_SEPARATE ? rooms : rooms.slice(0, MAX_SEPARATE - 1);
      for (const room of separate) this.d.send({ kind: 'one', room });
      const rest = rooms.slice(separate.length);
      if (rest.length) this.d.send({ kind: 'group', rooms: rest, away: null });
    }
  }
}

/** Title and body for a notification. Generic text says that a room is live and names no one. */
export function alertText(alert: Alert, siteName: (p: ProviderId) => string, generic = false): { title: string; body: string } {
  if (alert.kind === 'one' && alert.away) {
    const when = alert.away === 'asleep' ? 'while the Mac slept' : 'while the app was closed';
    return generic
      ? { title: `A cam came online ${when}`, body: 'Click to open the app.' }
      : { title: `${alert.room.username} came online ${when}`, body: `${siteName(alert.room.provider)}. Click to open in your browser.` };
  }
  if (alert.kind === 'one') {
    return generic
      ? { title: 'A cam is live', body: 'Click to open the app.' }
      : { title: `${alert.room.username} is live`, body: `${siteName(alert.room.provider)}. Click to open in your browser.` };
  }
  const names = alert.rooms.map((r) => r.username);
  const n = names.length;
  const list = n <= 3 ? joinNames(names) : `${names.slice(0, 2).join(', ')} and ${n - 2} more`;
  const title = alert.away === 'asleep' ? `${n} cam${n === 1 ? '' : 's'} came online while the Mac slept`
    : alert.away === 'closed' ? `${n} cam${n === 1 ? '' : 's'} came online while the app was closed`
      : `${n} cams are live`;
  return { title, body: generic ? 'Click to open the app.' : `${list}. Click to open the app.` };
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

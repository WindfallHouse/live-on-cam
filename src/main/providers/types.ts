import type { InactiveReason, ProviderId } from '../../shared/types.ts';
import type { StoredRoom } from '../db.ts';
import type { Http } from './http.ts';

/** What one successful check found. A failed check throws instead. */
export type CheckResult = (
  | { status: 'live'; liveSince: number | null; liveSinceExact: boolean }
  | { status: 'private' | 'password'; detail: string }
  | { status: 'offline'; lastOnline: number | null; /** lastOnline is the start of a day, not an exact time. */ lastOnlineDayOnly?: boolean }
  | { status: 'inactive'; reason: InactiveReason; detail: string }
) & {
  /** The site's own permanent id for the room, where it has one (MyFreeCams). */
  providerId?: string;
  /** The room's current name on the site, when it may have changed. */
  currentName?: string;
  /** The performer's own picture, when the answer carries one. Saved small by the app; it can be a short-lived signed address. */
  pictureUrl?: string;
  /** The room's "last online" time still has to be looked up (an extra request: Chaturbate's bio, a MyFreeCams profile page); the refresh does it after every status is in. */
  followUp?: boolean;
};

export interface CheckContext {
  http: Http;
  previous: StoredRoom;
  now: number;
  /** The owner asked for everything (Refresh All Rooms Now): sites may make the extra requests they otherwise save. */
  forced?: boolean;
  /** The owner's saved key fields for this site, when it uses keys and they are set. */
  keys?: Record<string, string> | null;
  /** The refresh will make the extra "last online" requests itself after all statuses are in, so skip them now and set `followUp`. */
  deferFollowUp?: boolean;
  /** Adds a line to the event log (no room names: the log is shared in diagnostics). */
  log?: (text: string) => void;
}

export interface Provider {
  id: ProviderId;
  /** Host name used for pacing and the circuit breaker. */
  host: string;
  check(username: string, ctx: CheckContext): Promise<CheckResult>;
  /** The extra request a check deferred (see `followUp`). Returns the result to apply to the room (for example its last online time), or null when the site has nothing to add. */
  followUp?(username: string, ctx: CheckContext): Promise<CheckResult | null>;
  /** Picture address for a live room, or null when it is not known yet. */
  thumbnailUrl?(username: string, providerId: string | null): string | null;
  /** The image server marks pictures fresh for this long; asking more often gains nothing. */
  thumbMinIntervalMs?: number;
  /** How often this site's previews are refreshed while visible (decided per site, not a setting). Never below the minimum. */
  thumbEveryMs?: number;
  /** Address of a short looping clip of a live room, or null when there is none. Fetched only when the owner points at a card. */
  clipUrl?(username: string, providerId: string | null): string | null;
  /** True when this picture address is a profile photo, not a live picture (shown smaller on the card). */
  isProfilePhotoUrl?(url: string): boolean;
  /** True when the provider sent its "no picture" image instead of a real thumbnail. */
  isPlaceholderThumb?(bytes: Uint8Array): boolean;
}

/** A check failed in a way the provider explained (bad data, unexpected answer). */
export class ProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** The site refused the owner's key (expired, changed, wrong). Not about any one room. */
export class KeyRejectedError extends ProviderError {
  constructor(message = 'The site did not accept the saved key') {
    super(message);
    this.name = 'KeyRejectedError';
  }
}

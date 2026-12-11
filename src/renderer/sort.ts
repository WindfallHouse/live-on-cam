// The order of rooms inside each panel. Pure, so it is tested without a window.
import type { InactiveReason, Room } from '../shared/types.ts';
import { PROVIDER_NAMES } from '../shared/types.ts';

const byName = (a: Room, b: Room): number => a.username.localeCompare(b.username, undefined, { sensitivity: 'base', numeric: true });

/** Inactive rooms group by why they are there, most final first. */
export const INACTIVE_ORDER: InactiveReason[] = ['banned', 'deleted', 'blocked', 'not_found', 'profile_gone', 'password_locked', 'offline_2y'];
const reasonRank = (r: Room): number => {
  const i = r.inactiveReason ? INACTIVE_ORDER.indexOf(r.inactiveReason) : -1;
  return i === -1 ? INACTIVE_ORDER.length : i;
};

/** Private & Password: by name. */
export function sortByName(rooms: Room[]): Room[] {
  return [...rooms].sort(byName);
}

/** Inactive: by reason, then name. */
export function sortInactive(rooms: Room[]): Room[] {
  return [...rooms].sort((a, b) => reasonRank(a) - reasonRank(b) || byName(a, b));
}

/** Provider Not Enabled: by site, then name. */
export function sortNotEnabled(rooms: Room[]): Room[] {
  return [...rooms].sort((a, b) => PROVIDER_NAMES[a.provider].localeCompare(PROVIDER_NAMES[b.provider]) || byName(a, b));
}

/** Recently Offline: most recently online first. Rooms with no time yet (waiting for a first check) go last, by name. */
export function sortRecentlyOffline(rooms: Room[]): Room[] {
  return [...rooms].sort((a, b) => (b.lastOnline ?? 0) - (a.lastOnline ?? 0) || byName(a, b));
}

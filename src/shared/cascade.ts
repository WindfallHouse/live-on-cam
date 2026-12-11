// The refresh rows run from fastest to slowest: live and private rooms, recent rooms, quiet rooms.
// A later row is never faster than an earlier one. Raising a row pushes the slower rows up with it;
// lowering a row stops at the row above it.

export interface Cascade {
  /** Live and private rooms, minutes. */
  liveRecheckMinutes: number;
  /** Recent rooms, minutes. */
  refreshMinutes: number;
  /** Quiet rooms, minutes. */
  quietEveryMinutes: number;
}

export type CascadeKey = keyof Cascade;

export function isCascadeKey(key: string): key is CascadeKey {
  return key === 'liveRecheckMinutes' || key === 'refreshMinutes' || key === 'quietEveryMinutes';
}

/** Every value that must change when `key` is set to `value`, including `key` itself. */
export function applyCascade(current: Cascade, key: CascadeKey, value: number): Cascade {
  const next = { ...current };
  if (key === 'liveRecheckMinutes') {
    next.liveRecheckMinutes = value;
  } else if (key === 'refreshMinutes') {
    next.refreshMinutes = Math.max(value, current.liveRecheckMinutes);
  } else {
    next.quietEveryMinutes = Math.max(value, current.refreshMinutes);
  }
  next.refreshMinutes = Math.max(next.refreshMinutes, next.liveRecheckMinutes);
  next.quietEveryMinutes = Math.max(next.quietEveryMinutes, next.refreshMinutes);
  return next;
}

/** Brings values saved by an older version into line, so the order always holds. */
export function normalizeCascade(c: Cascade): Cascade {
  const refreshMinutes = Math.max(c.refreshMinutes, c.liveRecheckMinutes);
  return { liveRecheckMinutes: c.liveRecheckMinutes, refreshMinutes, quietEveryMinutes: Math.max(c.quietEveryMinutes, refreshMinutes) };
}

/**
 * When an archived (inactive) room is checked next: somewhere between half the window and the whole
 * window after its last check, so rooms never all come due at once. `random` is a number from 0 up to 1.
 */
export function nextArchiveCheck(now: number, windowMs: number, random: number): number {
  return now + Math.round(windowMs * (0.5 + 0.5 * random));
}

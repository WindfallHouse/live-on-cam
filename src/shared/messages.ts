// Wording shared by the window and the menu bar item.
import type { HealthState, RefreshState } from './types.ts';

/** How a site's state is named in Settings and in the diagnostics report. "waiting" (no check finished yet) shows no pill in Settings. */
export const HEALTH_LABEL: Record<HealthState, string> = {
  ok: 'Connected',
  slowed: 'Slowed down',
  failing: 'Not connected',
  waiting: 'Not checked yet',
  unsupported: 'Not supported yet',
};

/**
 * True while room statuses are still being found. The last step of a run, looking up last online times, only adds
 * times to rooms already found offline, so from then on nobody new can turn up live.
 */
export function statusChecksRunning(state: RefreshState): boolean {
  return state.kind === 'running' && state.phase !== 'last_seen';
}

/** The heading when no room is live. While a refresh is running more rooms are still to be checked, so it does not say nobody is live yet. */
export function noneLiveTitle(refreshRunning: boolean, searching: boolean): string {
  if (refreshRunning) return 'Checking cams for live performers';
  return searching ? 'None of these are live right now' : 'Nobody is live right now';
}

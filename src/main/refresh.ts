// One refresh run: checks rooms in batches (live, then private, offline, new, then archived rooms
// that are due), providers in parallel, rooms within a provider one at a time. Results are saved
// as they arrive, and a failed check never moves a room.
import type { RefreshPhase } from '../shared/types.ts';
import type { RoomStore, StoredRoom } from './db.ts';
import type { FailKind, Outcome } from './health.ts';
import type { Http } from './providers/http.ts';
import { ChallengePageError, HostUnavailableError, RateLimitedError } from './providers/http.ts';
import type { Provider } from './providers/types.ts';
import { KeyRejectedError, ProviderError } from './providers/types.ts';
import { PROVIDER_NAMES } from '../shared/types.ts';

export interface RefreshDeps {
  store: RoomStore;
  http: Http;
  providers: Partial<Record<string, Provider>>;
  now?: () => number;
  /** skipped: rooms not checked in this run because their site had slowed us down, per site. */
  /** A check came back with the performer's own picture address. */
  onPicture?: (roomId: number, url: string) => void;
  onProgress?: (phase: RefreshPhase, done: number, total: number, skipped: Record<string, number>) => void;
  /** Called after each saved result, so the UI can update room by room. */
  onRoomUpdated?: (room: StoredRoom) => void;
  /** Check only these rooms (for example rooms just added), whatever their section. */
  onlyIds?: number[];
  /** Offline rooms last online longer ago than this are "quiet". Omit to treat none as quiet. */
  quietAfterMs?: number;
  /** Whether this run also checks quiet rooms. Default true. */
  includeQuiet?: boolean;
  /** Whether this run also checks live and private rooms. Default true. A scheduled run skips them when the faster pass just did. */
  includeActive?: boolean;
  /** Check every archived room, not only those whose own timer is due. */
  allArchived?: boolean;
  /** The saved key fields for a site that uses keys. */
  keysFor?: (provider: Provider['id']) => Record<string, string> | null;
  /** Event log lines from a provider check. */
  onLog?: (provider: Provider['id'], text: string, roomId: number) => void;
  /** Called when a site refuses the saved key. */
  onKeyRejected?: (provider: Provider['id']) => void;
  /** Asked before each room: true stops the run there (the app locked, or the Mac is going to sleep). Rooms not reached are left as they were. */
  shouldStop?: () => boolean;
  /** Called after each check, for the per-site health report. */
  onOutcome?: (provider: Provider['id'], outcome: Outcome, roomId: number) => void;
}

export function phaseOf(room: StoredRoom, now: number, quietAfterMs = Infinity, allArchived = false): RefreshPhase | null {
  switch (room.status) {
    case 'live': return 'live';
    case 'private':
    case 'password': return 'private';
    // Unknown last-online counts as recent, so it is never skipped.
    case 'offline': return room.lastOnline !== null && now - room.lastOnline > quietAfterMs ? 'quiet' : 'offline';
    case 'not_checked': return 'not_checked';
    case 'inactive': return allArchived || room.nextRecheckAt === null || room.nextRecheckAt <= now ? 'archived' : null;
  }
}

export const PHASE_ORDER: RefreshPhase[] = ['live', 'private', 'offline', 'not_checked', 'quiet', 'archived'];

/** A short, plain message for a failed check. */
export function describeError(err: unknown, providerName: string): string {
  if (err instanceof RateLimitedError) return `${providerName} asked us to slow down`;
  if (err instanceof ChallengePageError) return `${providerName} sent a web page instead of data (a block or check page); paused for a few minutes`;
  if (err instanceof HostUnavailableError) return `${providerName} is not answering`;
  if (err instanceof ProviderError) return err.message;
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) return `${providerName} took too long to answer`;
  return `Could not reach ${providerName}`;
}

/** What kind of failure this is, for the banners. A ProviderError that is not "unexpected" is about one room only. */
export function failKind(err: unknown): FailKind {
  if (err instanceof RateLimitedError) return 'rate';
  if (err instanceof ChallengePageError) return 'unexpected';
  if (err instanceof HostUnavailableError) return 'unavailable';
  if (err instanceof ProviderError) return err.message.startsWith('Unexpected answer') ? 'unexpected' : 'room';
  return 'network';
}

export interface RunTiming {
  /** How long each batch took, in the order run. */
  phases: Array<{ phase: RefreshPhase; rooms: number; ms: number }>;
  /** Rooms checked and failed per site, and the time from a site's first check to its last in this run. */
  sites: Record<string, { rooms: number; failed: number; ms: number }>;
}

export async function runRefresh(deps: RefreshDeps): Promise<{ checked: number; failed: number; ids: number[]; stopped: boolean; timing: RunTiming }> {
  const now = deps.now ?? Date.now;
  const start = now();
  const only = deps.onlyIds ? new Set(deps.onlyIds) : null;
  const rooms = deps.store.list().filter((r) => deps.providers[r.provider] && (!only || only.has(r.id)));
  // A targeted run also checks archived rooms that are not due yet.
  const phaseFor = (r: StoredRoom): RefreshPhase | null =>
    only && r.status === 'inactive' ? 'archived' : phaseOf(r, start, only ? Infinity : deps.quietAfterMs, deps.allArchived === true);
  let checked = 0;
  let failed = 0;
  const ids: number[] = [];
  let stopped = false;
  const stop = (): boolean => (stopped ||= deps.shouldStop?.() === true);

  const wanted = (phase: RefreshPhase): boolean =>
    !(phase === 'quiet' && deps.includeQuiet === false) && !((phase === 'live' || phase === 'private') && deps.includeActive === false && !only);
  // Rooms not checked because their site had asked us to slow down: no request is made for them, they keep their
  // last state and are checked in a later run.
  const skipped: Record<string, number> = {};
  const timing: RunTiming = { phases: [], sites: {} };
  // Rooms whose "last online" lookup was put off until every status is in (see Provider.followUp), per site.
  const followUps = new Map<string, number[]>();

  for (const phase of PHASE_ORDER) {
    if (stop()) break;
    if (!wanted(phase)) continue;
    const batch = rooms.filter((r) => phaseFor(r) === phase);
    if (batch.length === 0) continue;
    let done = 0;
    const phaseStart = now();
    deps.onProgress?.(phase, 0, batch.length, { ...skipped });
    const byProvider = new Map<string, StoredRoom[]>();
    for (const r of batch) byProvider.set(r.provider, [...(byProvider.get(r.provider) ?? []), r]);

    await Promise.all([...byProvider.entries()].map(async ([pid, list]) => {
      const provider = deps.providers[pid];
      if (!provider) return;
      const siteStart = now();
      const site = (timing.sites[pid] ??= { rooms: 0, failed: 0, ms: 0 });
      try {
        for (const room of list) {
          if (stop()) return;
          const previous = deps.store.get(room.id);
          if (!previous) continue; // deleted meanwhile
          ids.push(room.id);
          try {
            const result = await provider.check(room.username, { http: deps.http, previous, now: now(), forced: deps.allArchived === true, deferFollowUp: provider.followUp !== undefined, keys: deps.keysFor?.(provider.id) ?? null, log: (text) => deps.onLog?.(provider.id, text, room.id) });
            deps.store.applyResult(room.id, result, now());
            if (result.pictureUrl) deps.onPicture?.(room.id, result.pictureUrl);
            if (result.followUp) followUps.set(pid, [...(followUps.get(pid) ?? []), room.id]);
            checked++;
            site.rooms++;
            deps.onOutcome?.(provider.id, { ok: true }, room.id);
          } catch (err) {
            if (err instanceof KeyRejectedError) deps.onKeyRejected?.(provider.id);
            const message = describeError(err, PROVIDER_NAMES[provider.id]);
            deps.store.markFailed(room.id, message, now());
            failed++;
            site.rooms++;
            site.failed++;
            if (err instanceof RateLimitedError) skipped[room.provider] = (skipped[room.provider] ?? 0) + 1;
            deps.onOutcome?.(provider.id, { ok: false, rateLimited: err instanceof RateLimitedError, message, kind: failKind(err) }, room.id);
          }
          done++;
          const updated = deps.store.get(room.id);
          if (updated) deps.onRoomUpdated?.(updated);
          deps.onProgress?.(phase, done, batch.length, { ...skipped });
        }
      } finally {
        site.ms += now() - siteStart;
      }
    }));
    timing.phases.push({ phase, rooms: batch.length, ms: now() - phaseStart });
  }

  // Second pass: the extra "last online" requests, now that every status is in, so the live list settles first.
  const lookups = [...followUps.values()].reduce((n, list) => n + list.length, 0);
  if (lookups > 0 && !stop()) {
    const passStart = now();
    let done = 0;
    deps.onProgress?.('last_seen', 0, lookups, { ...skipped });
    await Promise.all([...followUps.entries()].map(async ([pid, list]) => {
      const provider = deps.providers[pid];
      if (!provider?.followUp) return;
      const siteStart = now();
      try {
        for (const id of list) {
          if (stop()) return;
          const room = deps.store.get(id);
          // A room that was deleted, or is no longer offline, is left alone.
          if (room && room.status === 'offline') {
            try {
              const found = await provider.followUp(room.username, { http: deps.http, previous: room, now: now(), forced: deps.allArchived === true, keys: deps.keysFor?.(provider.id) ?? null, log: (text) => deps.onLog?.(provider.id, text, room.id) });
              if (found) {
                deps.store.applyResult(id, found, now());
                const updated = deps.store.get(id);
                if (updated) deps.onRoomUpdated?.(updated);
              }
            } catch (err) {
              const message = describeError(err, PROVIDER_NAMES[provider.id]);
              deps.onLog?.(provider.id, `Could not read a last online time: ${message}`, id);
              if (err instanceof RateLimitedError || err instanceof ChallengePageError || err instanceof HostUnavailableError) {
                // The site wants us to stop: no more requests to it in this run. The rooms keep what they had.
                deps.onOutcome?.(provider.id, { ok: false, rateLimited: err instanceof RateLimitedError, message, kind: failKind(err) }, id);
                done += list.length - list.indexOf(id);
                deps.onProgress?.('last_seen', done, lookups, { ...skipped });
                return;
              }
            }
          }
          done++;
          deps.onProgress?.('last_seen', done, lookups, { ...skipped });
        }
      } finally {
        const site = (timing.sites[pid] ??= { rooms: 0, failed: 0, ms: 0 });
        site.ms += now() - siteStart;
      }
    }));
    timing.phases.push({ phase: 'last_seen', rooms: lookups, ms: now() - passStart });
  }
  return { checked, failed, ids, stopped, timing };
}

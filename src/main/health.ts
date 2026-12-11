// How each site is doing, from the outcome of every check, plus a short in-memory event log for diagnostics.
// Nothing here is written to disk; the diagnostics export redacts room names before saving.
import type { HealthState, ProviderHealth, ProviderId } from '../shared/types.ts';
import { PROVIDERS, PROVIDER_NAMES } from '../shared/types.ts';

/** A rate-limit answer counts as "slowed" for this long. */
export const SLOWED_FOR_MS = 15 * 60 * 1000;
/** Failed checks in a row before a site counts as failing. */
export const FAILING_AFTER = 3;
const LOG_SIZE = 300;

/** Why a check failed: the site slowed us, could not be reached, sent something unexpected, or only refused one room. */
export type FailKind = 'rate' | 'network' | 'unavailable' | 'unexpected' | 'room';
export type Outcome = { ok: true } | { ok: false; rateLimited: boolean; message: string; kind?: FailKind };

/** What the banners need to know about one site. */
export interface SiteInfo {
  provider: ProviderId;
  rooms: number;
  lastOk: number | null;
  lastFail: number | null;
  lastError: string | null;
  failStreak: number;
  lastKind: FailKind | null;
  rateLimitedAt: number | null;
}

interface SiteState {
  lastOk: number | null;
  lastFail: number | null;
  lastError: string | null;
  failStreak: number;
  lastKind: FailKind | null;
  rateLimitedAt: number | null;
  checks: number;
  failures: number;
}

export interface LogEntry {
  at: number;
  provider: ProviderId | null;
  level: 'info' | 'warn' | 'error';
  message: string;
  roomId?: number;
}

function clock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export class Health {
  private sites = new Map<ProviderId, SiteState>();
  private log: LogEntry[] = [];
  private now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  private site(p: ProviderId): SiteState {
    let s = this.sites.get(p);
    if (!s) {
      s = { lastOk: null, lastFail: null, lastError: null, failStreak: 0, lastKind: null, rateLimitedAt: null, checks: 0, failures: 0 };
      this.sites.set(p, s);
    }
    return s;
  }

  record(provider: ProviderId, outcome: Outcome, roomId?: number): void {
    const s = this.site(provider);
    const now = this.now();
    s.checks++;
    if (outcome.ok) {
      if (s.failStreak >= FAILING_AFTER) this.note(provider, 'info', `${PROVIDER_NAMES[provider]} is answering again`);
      s.lastOk = now;
      s.failStreak = 0;
      s.lastKind = null;
      return;
    }
    s.failures++;
    s.failStreak++;
    s.lastFail = now;
    s.lastError = outcome.message;
    s.lastKind = outcome.kind ?? (outcome.rateLimited ? 'rate' : 'network');
    if (outcome.rateLimited) s.rateLimitedAt = now;
    this.note(provider, outcome.rateLimited ? 'warn' : 'error', outcome.message, roomId);
  }

  note(provider: ProviderId | null, level: LogEntry['level'], message: string, roomId?: number): void {
    this.log.push({ at: this.now(), provider, level, message: message.slice(0, 300), ...(roomId !== undefined ? { roomId } : {}) });
    if (this.log.length > LOG_SIZE) this.log.splice(0, this.log.length - LOG_SIZE);
  }

  entries(): LogEntry[] {
    return [...this.log];
  }

  counts(provider: ProviderId): { checks: number; failures: number } {
    const s = this.site(provider);
    return { checks: s.checks, failures: s.failures };
  }

  /** Per site with rooms: the facts the banners are built from. */
  siteInfos(roomsPerSite: Partial<Record<ProviderId, number>>, ready: Partial<Record<ProviderId, unknown>>): SiteInfo[] {
    const out: SiteInfo[] = [];
    for (const provider of PROVIDERS) {
      const rooms = roomsPerSite[provider] ?? 0;
      if (!ready[provider] || rooms === 0) continue;
      const s = this.site(provider);
      out.push({ provider, rooms, lastOk: s.lastOk, lastFail: s.lastFail, lastError: s.lastError, failStreak: s.failStreak, lastKind: s.lastKind, rateLimitedAt: s.rateLimitedAt });
    }
    return out;
  }

  /** One line per site that has rooms or is supported. `ready` says which sites the app can check. */
  report(roomsPerSite: Partial<Record<ProviderId, number>>, ready: Partial<Record<ProviderId, unknown>>, notReady: Partial<Record<ProviderId, string>>): ProviderHealth[] {
    const now = this.now();
    const out: ProviderHealth[] = [];
    for (const provider of PROVIDERS) {
      const rooms = roomsPerSite[provider] ?? 0;
      if (!ready[provider]) {
        if (rooms > 0) out.push({ provider, state: 'unsupported', rooms, detail: notReady[provider] ?? 'Not supported yet' });
        continue;
      }
      if (rooms === 0) continue; // only sites in your list
      const s = this.site(provider);
      let state: HealthState;
      let detail: string;
      if (s.rateLimitedAt !== null && now - s.rateLimitedAt < SLOWED_FOR_MS) {
        state = 'slowed';
        detail = `Asked us to slow down at ${clock(s.rateLimitedAt)}. Checking more slowly for 15 minutes.`;
      } else if (s.failStreak >= FAILING_AFTER) {
        state = 'failing';
        detail = `${s.lastError ?? 'Not answering'} (since ${clock(s.lastFail ?? now)})`;
      } else if (s.lastOk !== null) {
        state = 'ok';
        detail = `Last refresh ${clock(s.lastOk)}`;
      } else {
        state = 'waiting';
        detail = '';
      }
      out.push({ provider, state, rooms, detail });
    }
    return out;
  }
}

/** True when a site the owner uses needs attention (the menu bar's problem dot). */
export function hasProblem(report: ProviderHealth[]): boolean {
  return report.some((h) => h.rooms > 0 && (h.state === 'failing' || h.state === 'slowed'));
}

/**
 * Removes room names and anything that could identify the owner from a piece of text:
 * each known room name becomes "cam-<id>", links are cut to their host, and home folder paths are hidden.
 */
export function redact(text: string, rooms: Array<{ id: number; username: string }>, secrets: string[] = []): string {
  let out = text;
  // Saved keys go first, longest first, so nothing of one is left behind.
  for (const s of [...secrets].sort((a, b) => b.length - a.length)) if (s) out = out.split(s).join('<key>');
  out = out.replace(/https?:\/\/([^/\s"'<>]+)[^\s"'<>]*/gi, '<link to $1>');
  out = out.replace(/\/(?:Users|home)\/[^/\s"']+/g, '~');
  // External drives: the drive's name can be personal too, and often has spaces (up to the next / or quote).
  out = out.replace(/\/Volumes\/[^/"'\n]+/g, '<drive>');
  // Longest names first, so "anna_b" is replaced before "anna".
  for (const r of [...rooms].sort((a, b) => b.username.length - a.username.length)) {
    if (!r.username) continue;
    const escaped = r.username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'gi'), `cam-${r.id}`);
  }
  return out;
}

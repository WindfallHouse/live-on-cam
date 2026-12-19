// Polite HTTP for providers: one request at a time per host, a pause between requests,
// Retry-After honoured on HTTP 429, and a circuit breaker after repeated failures.

export type FetchFn = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>;

export class RateLimitedError extends Error {
  readonly host: string;
  readonly retryAfterMs: number;
  constructor(host: string, retryAfterMs: number) {
    super(`${host} asked us to slow down`);
    this.host = host;
    this.retryAfterMs = retryAfterMs;
    this.name = 'RateLimitedError';
  }
}

export class HostUnavailableError extends Error {
  readonly host: string;
  constructor(host: string) {
    super(`${host} is not answering, will retry later`);
    this.host = host;
    this.name = 'HostUnavailableError';
  }
}

/**
 * The site answered a data request with a web page (HTTP 403 or 503 with HTML), the usual sign of a block or a
 * "checking your browser" page. The app never tries to get past it: it stops asking that site for the cooldown.
 */
export class ChallengePageError extends Error {
  readonly host: string;
  constructor(host: string) {
    super(`${host} sent a web page instead of data`);
    this.host = host;
    this.name = 'ChallengePageError';
  }
}

export interface HttpOptions {
  fetch: FetchFn;
  /** Minimum gap between requests to one host. */
  minGapMs?: number;
  /** Extra random gap, 0 to this many ms. */
  jitterMs?: number;
  /** After a 429 the host's gap doubles for the rest of the session, up to this. */
  maxGapMs?: number;
  timeoutMs?: number;
  /** Failures in a row before a host is skipped. */
  breakerThreshold?: number;
  breakerCooldownMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}

/** Running totals for one host, for the refresh timing report. Counts only; no addresses or names. */
export interface HostStats {
  /** Requests actually sent. */
  requests: number;
  /** Sent, but no answer (network error, timeout) or a server error. */
  failures: number;
  rateLimited: number;
  /** Answers that were a web page instead of data. */
  challenges: number;
  /** Requests not sent because the host was paused (after a 429, a challenge or repeated failures). */
  skipped: number;
  /** Time spent waiting for the gap between requests. */
  waitMs: number;
  /** Time spent waiting for the site to answer. */
  answerMs: number;
  slowestMs: number;
  /** Pages read through `readText`, and the time that took after the site had started answering (the download). */
  pageReads: number;
  pageMs: number;
}

const emptyStats = (): HostStats => ({ requests: 0, failures: 0, rateLimited: 0, challenges: 0, skipped: 0, waitMs: 0, answerMs: 0, slowestMs: 0, pageReads: 0, pageMs: 0 });

/** What happened between two readings of the totals (slowestMs is the later reading's, since a maximum has no difference). */
export function diffStats(before: Record<string, HostStats>, after: Record<string, HostStats>): Record<string, HostStats> {
  const out: Record<string, HostStats> = {};
  for (const [host, a] of Object.entries(after)) {
    const b = before[host] ?? emptyStats();
    const d: HostStats = {
      requests: a.requests - b.requests, failures: a.failures - b.failures, rateLimited: a.rateLimited - b.rateLimited,
      challenges: a.challenges - b.challenges, skipped: a.skipped - b.skipped, waitMs: a.waitMs - b.waitMs,
      answerMs: a.answerMs - b.answerMs, slowestMs: a.slowestMs, pageReads: a.pageReads - b.pageReads, pageMs: a.pageMs - b.pageMs,
    };
    if (d.requests || d.skipped || d.waitMs || d.pageReads) out[host] = d;
  }
  return out;
}

interface HostState {
  stats: HostStats;
  nextAllowedAt: number;
  /** Current gap for this host; starts at minGapMs and doubles after each 429. */
  gapMs: number;
  failures: number;
  openUntil: number;
  /** The pause was caused by a challenge page (reported as such to requests that arrive during it). */
  challenged: boolean;
  queue: Promise<unknown>;
}

/** True when an answer is an HTML page rather than data. Reads a copy, so the caller can still read the original. */
async function isWebPage(res: Response): Promise<boolean> {
  if ((res.headers.get('content-type') ?? '').toLowerCase().includes('text/html')) return true;
  try {
    return (await res.clone().text()).trimStart().startsWith('<');
  } catch {
    return false;
  }
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class Http {
  private hosts = new Map<string, HostState>();
  private o: Required<HttpOptions>;

  constructor(options: HttpOptions) {
    this.o = {
      // Rate check 2026-12-04: clean at one request per ~1.35 s, Cloudflare 429 at a 0.5 s gap.
      minGapMs: 1000,
      jitterMs: 500,
      maxGapMs: 4000,
      timeoutMs: 15000,
      breakerThreshold: 3,
      breakerCooldownMs: 5 * 60 * 1000,
      sleep: realSleep,
      now: Date.now,
      random: Math.random,
      ...options,
    };
  }

  private state(host: string): HostState {
    let s = this.hosts.get(host);
    if (!s) {
      s = { stats: emptyStats(), nextAllowedAt: 0, gapMs: this.o.minGapMs, failures: 0, openUntil: 0, challenged: false, queue: Promise.resolve() };
      this.hosts.set(host, s);
    }
    return s;
  }

  /** The current gap for a host (grows after a 429). */
  gapFor(host: string): number {
    return this.state(host).gapMs;
  }

  /** The current gap per host, for diagnostics. */
  gaps(): Record<string, number> {
    return Object.fromEntries([...this.hosts.entries()].map(([h, s]) => [h, s.gapMs]));
  }

  /** Reads a whole page, counting how long the download takes (the answer time above stops when the site starts answering). */
  async readText(res: Response, url: string): Promise<string> {
    const s = this.state(new URL(url).hostname);
    const started = this.o.now();
    try {
      return await res.text();
    } finally {
      s.stats.pageReads++;
      s.stats.pageMs += Math.max(0, this.o.now() - started);
    }
  }

  /** Running totals per host since the app started. */
  stats(): Record<string, HostStats> {
    return Object.fromEntries([...this.hosts.entries()].map(([h, s]) => [h, { ...s.stats }]));
  }

  /** True while a host is rate limited or its circuit breaker is open. */
  isBlocked(host: string): boolean {
    return this.state(host).openUntil > this.o.now();
  }

  /** Fetches a URL, queued behind other requests to the same host. */
  /** `timeoutMs` overrides the usual time limit for one large answer (the limit also covers reading the body). */
  get(url: string, accept = 'application/json', extraHeaders: Record<string, string> = {}, timeoutMs?: number): Promise<Response> {
    const host = new URL(url).hostname;
    const s = this.state(host);
    const run = async (): Promise<Response> => {
      if (s.openUntil > this.o.now()) {
        s.stats.skipped++;
        if (s.challenged) throw new ChallengePageError(host);
        throw s.failures >= this.o.breakerThreshold ? new HostUnavailableError(host) : new RateLimitedError(host, s.openUntil - this.o.now());
      }
      const wait = s.nextAllowedAt - this.o.now();
      if (wait > 0) {
        await this.o.sleep(wait);
        s.stats.waitMs += wait;
      }
      let res: Response;
      const sentAt = this.o.now();
      s.stats.requests++;
      try {
        res = await this.o.fetch(url, { headers: { ...extraHeaders, Accept: accept }, signal: AbortSignal.timeout(timeoutMs ?? this.o.timeoutMs) });
      } catch (err) {
        s.stats.failures++;
        this.fail(s);
        throw err;
      } finally {
        const took = Math.max(0, this.o.now() - sentAt);
        s.stats.answerMs += took;
        s.stats.slowestMs = Math.max(s.stats.slowestMs, took);
        s.nextAllowedAt = this.o.now() + s.gapMs + Math.round(this.o.random() * this.o.jitterMs);
      }
      if (res.status === 429) {
        s.stats.rateLimited++;
        const ra = Number(res.headers.get('retry-after'));
        const ms = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 600) * 1000 : 60_000;
        s.openUntil = this.o.now() + ms;
        s.gapMs = Math.min(Math.max(s.gapMs, 1) * 2, this.o.maxGapMs);
        throw new RateLimitedError(host, ms);
      }
      if ((res.status === 403 || res.status === 503) && accept.includes('json') && await isWebPage(res)) {
        s.challenged = true;
        s.stats.challenges++;
        s.openUntil = this.o.now() + this.o.breakerCooldownMs;
        throw new ChallengePageError(host);
      }
      s.challenged = false;
      if (res.status >= 500) {
        s.stats.failures++;
        this.fail(s);
      } else {
        s.failures = 0;
      }
      return res;
    };
    const next = s.queue.then(run, run);
    s.queue = next.catch(() => undefined);
    return next;
  }

  private fail(s: HostState): void {
    s.failures++;
    if (s.failures >= this.o.breakerThreshold) s.openUntil = this.o.now() + this.o.breakerCooldownMs;
  }
}

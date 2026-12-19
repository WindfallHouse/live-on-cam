// Hover clips: a short looping video of a live room, fetched only when the owner points at its card and kept in memory
// only (never saved), a few at a time. The oldest go first when the cache is full.
import type { Http } from './providers/http.ts';
import type { Provider } from './providers/types.ts';
import type { ThumbRoom } from './thumbloop.ts';
import { finalUrlAllowed } from './picturehosts.ts';

/** Largest clip accepted. A real one is about 250 KB. */
export const MAX_CLIP_BYTES = 2 * 1024 * 1024;
/** Most clips kept, and most bytes kept in all. */
export const MAX_CLIPS = 20;
export const MAX_CLIPS_TOTAL_BYTES = 8 * 1024 * 1024;
/** A clip is fetched again on hover only when it is older than this (the site renews its clips every few minutes). */
export const CLIP_REFRESH_MS = 60_000;

interface Entry { bytes: Uint8Array; version: number; fetchedAt: number }

export interface ClipsDeps {
  http: Http;
  providers: Partial<Record<string, Provider>>;
  now?: () => number;
  /** A clip appeared, changed or went away. */
  onChange: () => void;
}

/** An MP4 file starts with a box whose type, at bytes 4 to 7, is "ftyp". */
export function looksLikeMp4(bytes: Uint8Array): boolean {
  return bytes.length > 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
}

export class Clips {
  /** Insertion order is age: the first key is the oldest. */
  private map = new Map<number, Entry>();
  private busy = new Set<number>();
  /** When a room's last clip fetch failed, so a card that keeps failing is not asked again on every hover. */
  private failedAt = new Map<number, number>();
  private version = 0;
  private now: () => number;
  private readonly d: ClipsDeps;

  constructor(deps: ClipsDeps) {
    this.d = deps;
    this.now = deps.now ?? Date.now;
  }

  clip(id: number): { type: string; bytes: Uint8Array } | null {
    const e = this.map.get(id);
    return e ? { type: 'video/mp4', bytes: e.bytes } : null;
  }

  /** Room id to clip version, for the page. */
  versions(): Record<number, number> {
    const out: Record<number, number> = {};
    for (const [id, e] of this.map) out[id] = e.version;
    return out;
  }

  totalBytes(): number {
    let n = 0;
    for (const e of this.map.values()) n += e.bytes.length;
    return n;
  }

  forget(id: number): void {
    this.failedAt.delete(id);
    if (this.map.delete(id)) this.d.onChange();
  }

  clear(): void {
    this.failedAt.clear();
    if (this.map.size === 0) return;
    this.map.clear();
    this.d.onChange();
  }

  /** Fetches one live room's clip unless a fresh one is held. Never throws: a card without a clip just shows its picture. */
  async fetch(room: ThumbRoom): Promise<void> {
    if (room.status !== 'live' || this.busy.has(room.id)) return;
    const provider = this.d.providers[room.provider];
    if (!provider?.clipUrl) return;
    const have = this.map.get(room.id);
    if (have && this.now() - have.fetchedAt < CLIP_REFRESH_MS) return;
    // A failed fetch (refused, wrong kind of file, too large, no answer) waits as long as a held clip before another try.
    const failed = this.failedAt.get(room.id);
    if (failed !== undefined && this.now() - failed < CLIP_REFRESH_MS) return;
    this.busy.add(room.id);
    let ok = false;
    try {
      const url = provider.clipUrl(room.username, room.providerId ?? null);
      if (!url) return;
      const res = await this.d.http.get(url, 'video/mp4');
      if (res.status !== 200 || !(res.headers.get('content-type') ?? '').toLowerCase().startsWith('video/mp4') || !finalUrlAllowed(room.provider, url, res.url)) { await res.body?.cancel(); return; }
      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > MAX_CLIP_BYTES) { await res.body?.cancel(); return; }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > MAX_CLIP_BYTES || !looksLikeMp4(bytes)) return;
      ok = true;
      this.failedAt.delete(room.id);
      this.map.delete(room.id);
      this.map.set(room.id, { bytes, version: ++this.version, fetchedAt: this.now() });
      while (this.map.size > MAX_CLIPS || this.totalBytes() > MAX_CLIPS_TOTAL_BYTES) {
        const oldest = this.map.keys().next().value;
        if (oldest === undefined || oldest === room.id) break;
        this.map.delete(oldest);
      }
      this.d.onChange();
    } catch {
      // ignored on purpose
    } finally {
      if (!ok) this.failedAt.set(room.id, this.now());
      this.busy.delete(room.id);
    }
  }
}

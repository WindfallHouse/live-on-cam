// Live pictures: kept in memory only, refreshed on their own timer for rooms the owner can see,
// separately from room checks. Asks "changed since?" so unchanged pictures cost almost nothing.
import type { ProviderId } from '../shared/types.ts';
import type { Http } from './providers/http.ts';
import type { Provider } from './providers/types.ts';
import { safeImageType } from './thumbs.ts';
import { finalUrlAllowed } from './picturehosts.ts';

/** How often a site's previews are refreshed when the site does not say (each site sets its own). */
export const DEFAULT_EVERY_MS = 30_000;

/** Largest picture kept in memory. */
export const MAX_PICTURE_BYTES = 2 * 1024 * 1024;

export interface ThumbRoom {
  id: number;
  provider: ProviderId;
  username: string;
  status: string;
  providerId?: string | null;
}

interface Entry {
  /** Null when the site sent its "no picture" placeholder. */
  pic: { type: string; bytes: Uint8Array; version: number; photo: boolean } | null;
  /** The address this entry came from; "changed since" is only asked of the same address. */
  url: string;
  lastModified: string | null;
  fetchedAt: number;
}

export interface ThumbsDeps {
  http: Http;
  providers: Partial<Record<string, Provider>>;
  now?: () => number;
  /** A picture appeared, changed or went away. */
  onChange: () => void;
  /** A live room started showing the placeholder: it has probably gone offline. Fired once until clearFlag. */
  onPlaceholder: (roomId: number) => void;
}

export class Thumbs {
  private map = new Map<number, Entry>();
  private version = 0;
  private flagged = new Set<number>();
  private busy = false;
  private now: () => number;
  private readonly d: ThumbsDeps;

  constructor(deps: ThumbsDeps) {
    this.d = deps;
    this.now = deps.now ?? Date.now;
  }

  picture(id: number): { type: string; bytes: Uint8Array } | null {
    return this.map.get(id)?.pic ?? null;
  }

  has(id: number): boolean {
    return this.map.has(id);
  }

  /** Room id to picture version, for the page. */
  versions(): Record<number, number> {
    const out: Record<number, number> = {};
    for (const [id, e] of this.map) if (e.pic) out[id] = e.pic.version;
    return out;
  }

  /** Rooms whose picture is a profile photo rather than a live picture. */
  photos(): number[] {
    const out: number[] = [];
    for (const [id, e] of this.map) if (e.pic?.photo) out.push(id);
    return out;
  }

  forget(id: number): void {
    if (this.map.get(id)?.pic) this.d.onChange();
    this.map.delete(id);
    this.flagged.delete(id);
  }

  /** Called after each room check, so a placeholder can trigger a new quick check later. */
  clearFlag(id: number): void {
    this.flagged.delete(id);
  }

  /** How often this room's picture may be asked for. */
  intervalFor(provider: ProviderId): number {
    const p = this.d.providers[provider];
    return Math.max(p?.thumbEveryMs ?? DEFAULT_EVERY_MS, p?.thumbMinIntervalMs ?? 0);
  }

  /** True when a new picture may be asked for. `soon` (hover) only waits for the image server's own minimum. */
  isDue(room: ThumbRoom, now = this.now(), soon = false): boolean {
    if (room.status !== 'live' || !this.d.providers[room.provider]?.thumbnailUrl) return false;
    const e = this.map.get(room.id);
    const wait = soon ? (this.d.providers[room.provider]?.thumbMinIntervalMs ?? 0) : this.intervalFor(room.provider);
    return !e || now - e.fetchedAt >= wait;
  }

  /** Fetches one room's picture. Errors are ignored: a card without a fresh picture is not worth an alert. */
  async fetch(room: ThumbRoom): Promise<void> {
    const provider = this.d.providers[room.provider];
    if (!provider?.thumbnailUrl || room.status !== 'live') return;
    const prev = this.map.get(room.id);
    try {
      const url = provider.thumbnailUrl(room.username, room.providerId ?? null);
      if (!url) return;
      const headers: Record<string, string> = prev?.lastModified && prev.url === url ? { 'If-Modified-Since': prev.lastModified } : {};
      const res = await this.d.http.get(url, 'image/*', headers);
      const now = this.now();
      if (res.status === 304 && prev && prev.url === url) {
        prev.fetchedAt = now;
        await res.body?.cancel();
        return;
      }
      const type = safeImageType(res.headers.get('content-type'));
      if (res.status !== 200 || !type || !finalUrlAllowed(room.provider, url, res.url)) { await res.body?.cancel(); return; }
      // A picture is a few hundred KB at most; a huge or endless body must not fill memory.
      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > MAX_PICTURE_BYTES) { await res.body?.cancel(); return; }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > MAX_PICTURE_BYTES) return;
      const lastModified = res.headers.get('last-modified');
      if (provider.isPlaceholderThumb?.(bytes)) {
        this.map.set(room.id, { pic: null, url, lastModified, fetchedAt: now });
        if (prev?.pic) this.d.onChange();
        if (!this.flagged.has(room.id)) {
          this.flagged.add(room.id);
          this.d.onPlaceholder(room.id);
        }
        return;
      }
      const photo = provider.isProfilePhotoUrl?.(url) ?? false;
      this.map.set(room.id, { pic: { type, bytes, version: ++this.version, photo }, url, lastModified, fetchedAt: now });
      this.d.onChange();
    } catch {
      // ignored on purpose
    }
  }

  /** One pass of the picture loop over the rooms the owner can see. Never overlaps itself. */
  async tick(visibleRooms: ThumbRoom[]): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const now = this.now();
      const due = visibleRooms.filter((r) => this.isDue(r, now));
      // Each image server has its own queue in Http, so providers run side by side.
      await Promise.all(due.map((r) => this.fetch(r)));
    } finally {
      this.busy = false;
    }
  }
}

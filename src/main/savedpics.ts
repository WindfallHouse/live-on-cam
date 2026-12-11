// Saved profile pictures: each performer's own picture, kept small inside the database.
// Fetched when a check shows one that is new or old, never more than one try per room every few hours.
import type { Http } from './providers/http.ts';
import { safeImageType } from './thumbs.ts';

/** A saved picture is looked at again after this long, in case the performer changed it. */
export const PICTURE_REFRESH_MS = 14 * 24 * 60 * 60 * 1000;
/** After a failed try, a room is left alone for this long. */
export const PICTURE_RETRY_MS = 6 * 60 * 60 * 1000;
/** Largest picture accepted from a site. */
export const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
/** Side of the saved square picture, in pixels. Big enough to enlarge on click, small enough to keep the data light. */
export const SAVED_PICTURE_SIDE = 256;
/** Largest picture kept when it cannot be shrunk. */
export const MAX_KEPT_BYTES = 300 * 1024;

/** The address without its query: signed addresses change every time, but the picture behind them does not. */
export function sourceKey(url: string): string {
  const q = url.indexOf('?');
  return q >= 0 ? url.slice(0, q) : url;
}

export interface PictureStore {
  pictureInfo(roomId: number): { sourceKey: string; fetchedAt: number } | null;
  setPicture(roomId: number, pic: { type: string; bytes: Uint8Array; sourceKey: string }, now: number): void;
}

export interface PictureDeps {
  store: PictureStore;
  http: Http;
  /** Shrinks to a small square (cropped to the middle). Null when the picture cannot be read. */
  shrink: (bytes: Uint8Array, type: string) => { type: string; bytes: Uint8Array } | null;
  now: () => number;
  /** A picture was saved or replaced. */
  onChange: () => void;
}

export class PictureSaver {
  private d: PictureDeps;
  private busy = new Set<number>();
  private failedAt = new Map<number, number>();

  constructor(deps: PictureDeps) {
    this.d = deps;
  }

  /** Saves the picture at `url` for the room if it has none, or a different one, or an old one. Never throws. */
  async consider(roomId: number, url: string): Promise<void> {
    const now = this.d.now();
    const key = sourceKey(url);
    const have = this.d.store.pictureInfo(roomId);
    if (have && have.sourceKey === key && now - have.fetchedAt < PICTURE_REFRESH_MS) return;
    if (this.busy.has(roomId)) return;
    const failed = this.failedAt.get(roomId);
    if (failed !== undefined && now - failed < PICTURE_RETRY_MS) return;
    this.busy.add(roomId);
    try {
      const saved = await this.fetchAndSave(roomId, url, key);
      if (saved) this.failedAt.delete(roomId);
      else this.failedAt.set(roomId, now);
    } catch {
      this.failedAt.set(roomId, now);
    } finally {
      this.busy.delete(roomId);
    }
  }

  private async fetchAndSave(roomId: number, url: string, key: string): Promise<boolean> {
    const res = await this.d.http.get(url, 'image/*');
    const type = safeImageType(res.headers.get('content-type'));
    if (res.status !== 200 || !type) { await res.body?.cancel(); return false; }
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_SOURCE_BYTES) { await res.body?.cancel(); return false; }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_SOURCE_BYTES) return false;
    const small = this.d.shrink(bytes, type) ?? (bytes.length <= MAX_KEPT_BYTES ? { type, bytes } : null);
    if (!small) return false;
    const now = this.d.now();
    this.d.store.setPicture(roomId, { type: small.type, bytes: small.bytes, sourceKey: key }, now);
    this.d.onChange();
    return true;
  }
}

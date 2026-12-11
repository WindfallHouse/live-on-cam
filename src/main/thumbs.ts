// Small checks for thumbnail images coming from provider image servers.
import { createHash } from 'node:crypto';

const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

/** The image type from a Content-Type header, or null if it is not a plain allowed image type. */
export function safeImageType(header: string | null): string | null {
  const type = (header ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return ALLOWED.has(type) ? type : null;
}

/** A known image by its size and the start of its SHA-1, for spotting a site's fixed "no picture" images. */
export interface Fingerprint {
  bytes: number;
  sha1: string;
}

/** True when the image is one of the given fixed images. The size is compared first, so most pictures are never hashed. */
export function matchesFingerprint(image: Uint8Array, known: readonly Fingerprint[]): boolean {
  const sameSize = known.filter((k) => k.bytes === image.length);
  if (!sameSize.length) return false;
  const hash = createHash('sha1').update(image).digest('hex');
  return sameSize.some((k) => hash.startsWith(k.sha1));
}

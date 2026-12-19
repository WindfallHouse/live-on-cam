// HTTP byte ranges, for serving a clip held in memory to a video element (which asks for pieces and seeks to loop).

export type ByteRange = { start: number; end: number };

/**
 * Reads a Range header for a body of `size` bytes. Null means "send it all" (no header, or a form we do not serve, such as
 * several ranges); "invalid" means the range cannot be met (the answer is 416).
 */
export function byteRange(header: string | null, size: number): ByteRange | 'invalid' | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, a = '', b = ''] = m;
  if (a === '' && b === '') return 'invalid';
  if (a === '') {
    // The last n bytes.
    const n = Number(b);
    if (!Number.isSafeInteger(n) || n <= 0 || size === 0) return 'invalid';
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(a);
  const end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) return 'invalid';
  return { start, end };
}

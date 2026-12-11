// Sites that need the owner's own key (an affiliate or API key) before they can be checked.
import type { ProviderId } from './types.ts';

export interface KeyField {
  id: string;
  /** Shown beside the box where the owner pastes it. */
  label: string;
}

/**
 * Which sites need keys, and which fields each one needs.
 * Empty on purpose: every site the app checks today works without one. A site is added here, with the fields its
 * provider documents, when its access is granted.
 */
export const PROVIDER_KEYS: Partial<Record<ProviderId, KeyField[]>> = {};

/** A key value is short text without line breaks. Returns the tidied value, or null when it cannot be one. */
export function cleanKeyValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  return v.length >= 1 && v.length <= 500 && !/[\u0000-\u001f\u007f]/.test(v) ? v : null;
}

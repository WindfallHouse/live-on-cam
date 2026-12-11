// The owner's provider keys. Each value is encrypted before it is stored (in the encrypted list, under the settings),
// and only the main process ever reads it back. The screen learns only whether a field is saved.
// The Keychain calls are async, so the saved values are opened once (load) and kept in memory in the main process,
// next to the open list itself.
import { type KeyField, cleanKeyValue } from '../shared/keys.ts';
import type { KeyRow, KeyStatus, ProviderId } from '../shared/types.ts';

export interface KeyCipher {
  encrypt(plain: string): Promise<string>;
  /** `reEncrypt`: it opened, but the Keychain wants it stored again with its current key. */
  decrypt(stored: string): Promise<{ text: string; reEncrypt: boolean }>;
}
export interface KeyStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

const fieldKey = (p: ProviderId, f: string): string => `providerKey.${p}.${f}`;
const skipKey = (p: ProviderId): string => `providerKeySkipped.${p}`;

export class ProviderKeys {
  /** Sites whose key the site refused this session. In memory: the next check finds out again. */
  private rejected = new Set<ProviderId>();
  /** Opened values by storage name. Missing means not saved, or not openable on this Mac. */
  private open = new Map<string, string>();

  private readonly storage: KeyStorage;
  private readonly cipher: KeyCipher | null;
  private readonly registry: Partial<Record<ProviderId, KeyField[]>>;

  constructor(storage: KeyStorage, cipher: KeyCipher | null, registry: Partial<Record<ProviderId, KeyField[]>>) {
    this.storage = storage;
    this.cipher = cipher;
    this.registry = registry;
  }

  /** Sites that need keys. */
  providers(): ProviderId[] {
    return Object.keys(this.registry) as ProviderId[];
  }

  private fields(p: ProviderId): KeyField[] {
    return this.registry[p] ?? [];
  }

  /** Opens every saved value once. A value this Mac cannot open counts as missing. Call before using the keys. */
  async load(): Promise<void> {
    this.open.clear();
    if (!this.cipher) return;
    for (const p of this.providers()) {
      for (const f of this.fields(p)) {
        const name = fieldKey(p, f.id);
        const stored = this.storage.get(name);
        if (!stored) continue;
        try {
          const { text, reEncrypt } = await this.cipher.decrypt(stored);
          if (!text) continue;
          this.open.set(name, text);
          if (reEncrypt) {
            try { this.storage.set(name, await this.cipher.encrypt(text)); } catch { /* the old copy still opens */ }
          }
        } catch {
          // a value this Mac cannot open counts as missing
        }
      }
    }
  }

  private read(p: ProviderId, f: string): string | null {
    return this.open.get(fieldKey(p, f)) ?? null;
  }

  /** Saves one field. Rejects with a plain message when it cannot be saved. */
  async set(p: ProviderId, field: string, raw: unknown): Promise<void> {
    if (!this.fields(p).some((f) => f.id === field)) throw new Error('That site does not use this key.');
    const value = cleanKeyValue(raw);
    if (value === null) throw new Error('That does not look like a key. Paste it again.');
    if (!this.cipher) throw new Error('Keys can only be saved where the macOS Keychain is available.');
    const sealed = await this.cipher.encrypt(value);
    this.storage.set(fieldKey(p, field), sealed);
    this.open.set(fieldKey(p, field), value);
    this.rejected.delete(p);
  }

  /** Removes every saved field for the site. */
  clear(p: ProviderId): void {
    for (const f of this.fields(p)) {
      this.storage.set(fieldKey(p, f.id), '');
      this.open.delete(fieldKey(p, f.id));
    }
    this.rejected.delete(p);
  }

  has(p: ProviderId): boolean {
    const fields = this.fields(p);
    return fields.length > 0 && fields.every((f) => this.read(p, f.id) !== null);
  }

  /** The values for a provider's checks, or null when any is missing. For the main process only. */
  get(p: ProviderId): Record<string, string> | null {
    const out: Record<string, string> = {};
    for (const f of this.fields(p)) {
      const v = this.read(p, f.id);
      if (v === null) return null;
      out[f.id] = v;
    }
    return Object.keys(out).length > 0 ? out : null;
  }

  skip(p: ProviderId, on: boolean): void {
    this.storage.set(skipKey(p), on ? '1' : '');
  }

  markRejected(p: ProviderId): void {
    if (this.has(p)) this.rejected.add(p);
  }

  status(p: ProviderId): KeyStatus {
    if (!this.has(p)) return this.storage.get(skipKey(p)) ? 'skipped' : 'missing';
    return this.rejected.has(p) ? 'rejected' : 'ready';
  }

  rows(): KeyRow[] {
    return this.providers().map((provider) => ({
      provider,
      status: this.status(provider),
      fields: this.fields(provider).map((f) => ({ id: f.id, label: f.label, saved: this.read(provider, f.id) !== null })),
    }));
  }

  /** Every saved value, so diagnostics and logs can blank them out. */
  secrets(): string[] {
    const out: string[] = [];
    for (const p of this.providers()) for (const f of this.fields(p)) { const v = this.read(p, f.id); if (v) out.push(v); }
    return out;
  }
}

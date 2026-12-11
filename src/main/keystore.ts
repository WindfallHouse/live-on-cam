// The database key, kept in the macOS Keychain through Electron's safeStorage: the file key.bin holds
// the key encrypted by a Keychain-held secret, so the key cannot be read without this Mac's Keychain.
// Uses the async safeStorage calls (the sync ones are deprecated in Electron 45 and will be removed).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, safeStorage } from 'electron';
import { type AsyncEncryptor, keyCipherFrom, keyFileStore } from './keyfile.ts';
import type { KeyCipher } from './keyvault.ts';
import type { KeyStore } from './storage.ts';
import { writeAtomic } from './vault.ts';

export const KEY_FILE = 'key.bin';

/** Development only (never the installed app): plain files, for testing on machines without a Keychain. */
const insecureTestKey = (): boolean => process.env.LCC_INSECURE_TEST_KEY === '1' && !app.isPackaged;

const keychain: AsyncEncryptor = {
  encrypt: (plain) => safeStorage.encryptStringAsync(plain),
  decrypt: (encrypted) => safeStorage.decryptStringAsync(encrypted),
};

/** Whether the Keychain can be used. Only on a Mac, and never throws. Call after the app is ready. */
async function keychainAvailable(): Promise<boolean> {
  if (process.platform !== 'darwin') return false;
  try {
    return await safeStorage.isAsyncEncryptionAvailable();
  } catch {
    return false;
  }
}

/** Null when there is no real Keychain-backed store (other systems). */
export async function keychainStore(dir: string, onNote?: (text: string) => void): Promise<KeyStore | null> {
  const file = join(dir, KEY_FILE);
  if (insecureTestKey()) {
    return {
      load: async () => (existsSync(file) ? Buffer.from(readFileSync(file, 'utf8'), 'base64') : null),
      save: async (key) => writeAtomic(file, Buffer.from(key.toString('base64'))),
    };
  }
  if (!(await keychainAvailable())) return null;
  return keyFileStore(file, keychain, onNote);
}

/** Encrypts provider keys with the same Keychain-held secret as the data key, or null where that is not available. */
export async function keyCipher(): Promise<KeyCipher | null> {
  if (insecureTestKey()) {
    return {
      encrypt: async (s) => Buffer.from(s).toString('base64'),
      decrypt: async (s) => ({ text: Buffer.from(s, 'base64').toString(), reEncrypt: false }),
    };
  }
  if (!(await keychainAvailable())) return null;
  return keyCipherFrom(keychain);
}

// The data key file and the site-key cipher, written against an async encryptor so they can be tested without
// Electron. In the app the encryptor is Electron's safeStorage (the macOS Keychain); see keystore.ts.
import { existsSync, readFileSync } from 'node:fs';
import type { KeyCipher } from './keyvault.ts';
import type { KeyStore } from './storage.ts';
import { writeAtomic } from './vault.ts';

/** The shape of Electron's async safeStorage calls. */
export interface AsyncEncryptor {
  encrypt(plain: string): Promise<Buffer>;
  /** `shouldReEncrypt`: the text still opened, but the Keychain wants it written again with its current key. */
  decrypt(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

/** Encrypts `plain` and proves the result opens to the same text before handing it back. */
async function sealProven(crypto: AsyncEncryptor, plain: string): Promise<Buffer> {
  const sealed = await crypto.encrypt(plain);
  const back = await crypto.decrypt(sealed);
  if (back.result !== plain) throw new Error('the Keychain did not give the same key back');
  return sealed;
}

/**
 * The data key, kept in `file` encrypted by the Keychain. Files written by the older (sync) calls still open:
 * Electron documents that the async decrypt reads them. When the Keychain asks for it, the file is written again,
 * only after the new copy is proven to open, and atomically, so a failure leaves the old file as it was.
 */
export function keyFileStore(file: string, crypto: AsyncEncryptor, onNote: (text: string) => void = () => undefined): KeyStore {
  return {
    load: async () => {
      if (!existsSync(file)) return null;
      const { result, shouldReEncrypt } = await crypto.decrypt(readFileSync(file));
      if (shouldReEncrypt) {
        try {
          writeAtomic(file, await sealProven(crypto, result));
          onNote('The data key was saved again with the Keychain\'s current key');
        } catch {
          onNote('The Keychain asked for the data key to be saved again, and that failed; the old copy still works');
        }
      }
      return Buffer.from(result, 'base64');
    },
    save: async (key) => {
      writeAtomic(file, await sealProven(crypto, key.toString('base64')));
    },
  };
}

/** The site-key cipher on top of the Keychain encryptor. Stored values are base64 text. */
export function keyCipherFrom(crypto: AsyncEncryptor): KeyCipher {
  return {
    encrypt: async (plain) => (await crypto.encrypt(plain)).toString('base64'),
    decrypt: async (stored) => {
      const { result, shouldReEncrypt } = await crypto.decrypt(Buffer.from(stored, 'base64'));
      return { text: result, reEncrypt: shouldReEncrypt };
    },
  };
}

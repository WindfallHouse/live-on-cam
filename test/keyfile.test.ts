import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AsyncEncryptor, keyCipherFrom, keyFileStore } from '../src/main/keyfile.ts';
import { newKey } from '../src/main/vault.ts';

const file = (): string => join(mkdtempSync(join(tmpdir(), 'lcc-keyfile-')), 'key.bin');

/**
 * A stand-in Keychain. Text is sealed as "<version>|<base64>". `current` is the version new seals get; anything
 * older opens with shouldReEncrypt, like a rotated Keychain key. "v0" stands for a file the old sync calls wrote.
 */
function fakeKeychain(current = 'v1'): AsyncEncryptor & { current: string; encrypts: number; breakNextSeal: boolean; refuse: boolean } {
  const k = {
    current, encrypts: 0, breakNextSeal: false, refuse: false,
    encrypt: async (plain: string) => {
      k.encrypts++;
      const body = k.breakNextSeal ? 'garbage' : Buffer.from(plain).toString('base64');
      k.breakNextSeal = false;
      return Buffer.from(`${k.current}|${body}`);
    },
    decrypt: async (sealed: Buffer) => {
      if (k.refuse) throw new Error('User canceled');
      const [version, body] = sealed.toString().split('|');
      if (!version || body === undefined) throw new Error('not a sealed value');
      return { result: Buffer.from(body, 'base64').toString(), shouldReEncrypt: version !== k.current };
    },
  };
  return k;
}

test('a key saved by the old sync calls still opens, and is left alone when no rotation is asked for', async () => {
  const f = file();
  const key = newKey();
  const kc = fakeKeychain('v0'); // the async calls read what the sync ones wrote, as Electron documents
  writeFileSync(f, `v0|${Buffer.from(key.toString('base64')).toString('base64')}`);
  const before = readFileSync(f);
  const loaded = await keyFileStore(f, kc).load();
  assert.ok(loaded?.equals(key));
  assert.deepEqual(readFileSync(f), before);
  assert.equal(kc.encrypts, 0);
});

test('save then load gives the same key; no file means no key', async () => {
  const f = file();
  const store = keyFileStore(f, fakeKeychain());
  assert.equal(await store.load(), null);
  const key = newKey();
  await store.save(key);
  assert.ok((await store.load())?.equals(key));
  assert.ok(!readFileSync(f).includes(Buffer.from(key.toString('base64'))));
});

test('when the Keychain asks, the key file is written again and still opens to the same key', async () => {
  const f = file();
  const key = newKey();
  const kc = fakeKeychain('v1');
  writeFileSync(f, `v0|${Buffer.from(key.toString('base64')).toString('base64')}`);
  const notes: string[] = [];
  const loaded = await keyFileStore(f, kc, (t) => notes.push(t)).load();
  assert.ok(loaded?.equals(key));
  assert.match(readFileSync(f, 'utf8'), /^v1\|/);
  assert.ok((await keyFileStore(f, kc).load())?.equals(key));
  assert.match(notes[0] ?? '', /saved again/);
});

test('a rewrite that does not prove itself is not written: the old file stays and the key still opens', async () => {
  const f = file();
  const key = newKey();
  const kc = fakeKeychain('v1');
  const old = `v0|${Buffer.from(key.toString('base64')).toString('base64')}`;
  writeFileSync(f, old);
  kc.breakNextSeal = true;
  const notes: string[] = [];
  const loaded = await keyFileStore(f, kc, (t) => notes.push(t)).load();
  assert.ok(loaded?.equals(key));
  assert.equal(readFileSync(f, 'utf8'), old);
  assert.match(notes[0] ?? '', /failed; the old copy still works/);
});

test('saving a new key refuses to write a copy that does not open, leaving no file', async () => {
  const f = file();
  const kc = fakeKeychain();
  kc.breakNextSeal = true;
  await assert.rejects(keyFileStore(f, kc).save(newKey()), /did not give the same key back/);
  assert.ok(!existsSync(f));
});

test('a Keychain that refuses rejects the load (the app then shows the recovery screen)', async () => {
  const f = file();
  const kc = fakeKeychain();
  await keyFileStore(f, kc).save(newKey());
  kc.refuse = true;
  await assert.rejects(keyFileStore(f, kc).load(), /User canceled/);
});

test('the site-key cipher round-trips and passes on a rotation request', async () => {
  const kc = fakeKeychain('v1');
  const cipher = keyCipherFrom(kc);
  const stored = await cipher.encrypt('made-up-secret-123');
  assert.deepEqual(await cipher.decrypt(stored), { text: 'made-up-secret-123', reEncrypt: false });
  kc.current = 'v2';
  assert.deepEqual(await cipher.decrypt(stored), { text: 'made-up-secret-123', reEncrypt: true });
});

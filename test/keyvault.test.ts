import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProviderKeys, type KeyCipher, type KeyStorage } from '../src/main/keyvault.ts';
import { cleanKeyValue } from '../src/shared/keys.ts';
import { redact } from '../src/main/health.ts';

const registry = { livejasmin: [{ id: 'psid', label: 'Account name' }, { id: 'key', label: 'Access key' }] };
const cipher: KeyCipher = {
  encrypt: async (s) => `enc:${Buffer.from(s).toString('base64')}`,
  decrypt: async (s) => ({ text: Buffer.from(s.slice(4), 'base64').toString(), reEncrypt: false }),
};
function memory(): KeyStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, get: (k) => data.get(k) ?? null, set: (k, v) => void data.set(k, v) };
}
const make = (c: KeyCipher | null = cipher) => { const st = memory(); return { st, keys: new ProviderKeys(st, c, registry) }; };

test('a site with no key is missing, then skipped, then ready once every field is saved', async () => {
  const { keys } = make();
  assert.equal(keys.status('livejasmin'), 'missing');
  keys.skip('livejasmin', true);
  assert.equal(keys.status('livejasmin'), 'skipped');
  await keys.set('livejasmin', 'psid', 'made_up_name');
  assert.equal(keys.status('livejasmin'), 'skipped'); // one of two fields is not enough
  await keys.set('livejasmin', 'key', 'made-up-secret-123');
  assert.equal(keys.status('livejasmin'), 'ready');
  assert.deepEqual(keys.get('livejasmin'), { psid: 'made_up_name', key: 'made-up-secret-123' });
});

test('values are stored encrypted, never as typed', async () => {
  const { st, keys } = make();
  await keys.set('livejasmin', 'key', '  made-up-secret-123  ');
  const stored = [...st.data.values()].join('|');
  assert.ok(!stored.includes('made-up-secret-123'));
  await keys.set('livejasmin', 'psid', 'x');
  assert.equal(keys.get('livejasmin')?.key, 'made-up-secret-123'); // trimmed
});

test('the screen rows say whether a field is saved and never carry a value', async () => {
  const { keys } = make();
  await keys.set('livejasmin', 'psid', 'made_up_name');
  const rows = keys.rows();
  assert.deepEqual(rows[0]?.fields.map((f) => [f.id, f.saved]), [['psid', true], ['key', false]]);
  assert.ok(!JSON.stringify(rows).includes('made_up_name'));
});

test('a refused key shows as rejected until it is replaced or removed', async () => {
  const { keys } = make();
  await keys.set('livejasmin', 'psid', 'a'); await keys.set('livejasmin', 'key', 'b');
  keys.markRejected('livejasmin');
  assert.equal(keys.status('livejasmin'), 'rejected');
  await keys.set('livejasmin', 'key', 'c');
  assert.equal(keys.status('livejasmin'), 'ready');
  keys.markRejected('livejasmin');
  keys.clear('livejasmin');
  assert.equal(keys.status('livejasmin'), 'missing');
  assert.equal(keys.get('livejasmin'), null);
});

test('marking a site that has no key as rejected does nothing', async () => {
  const { keys } = make();
  keys.markRejected('livejasmin');
  assert.equal(keys.status('livejasmin'), 'missing');
});

test('bad input and unknown fields are refused with a plain message', async () => {
  const { keys } = make();
  await assert.rejects(keys.set('livejasmin', 'nope', 'x'), /does not use/);
  await assert.rejects(keys.set('livejasmin', 'key', '   '), /does not look like a key/);
  await assert.rejects(keys.set('livejasmin', 'key', 'line\nbreak'), /does not look like a key/);
  await assert.rejects(keys.set('livejasmin', 'key', 'x'.repeat(501)), /does not look like a key/);
  await assert.rejects(keys.set('livejasmin', 'key', 42), /does not look like a key/);
  await assert.rejects(keys.set('stripchat', 'key', 'x'), /does not use/);
});

test('without a Keychain nothing is saved', async () => {
  const { st, keys } = make(null);
  await assert.rejects(keys.set('livejasmin', 'key', 'made-up-secret-123'), /Keychain/);
  assert.equal(st.data.size, 0);
});

test('a value this Mac cannot open counts as missing, not a crash', async () => {
  const { st, keys } = make();
  await keys.set('livejasmin', 'psid', 'a'); await keys.set('livejasmin', 'key', 'b');
  const broken = new ProviderKeys(st, { encrypt: cipher.encrypt, decrypt: async () => { throw new Error('bad'); } }, registry);
  await broken.load();
  assert.equal(broken.status('livejasmin'), 'missing');
});

test('saved values can be blanked out of diagnostics text', async () => {
  const { keys } = make();
  await keys.set('livejasmin', 'key', 'made-up-secret-123');
  const text = redact('Request failed for key=made-up-secret-123 at /Users/someone/x', [], keys.secrets());
  assert.ok(!text.includes('made-up-secret-123'));
  assert.match(text, /<key>/);
});

test('cleanKeyValue trims and rejects odd input', async () => {
  assert.equal(cleanKeyValue(' abc '), 'abc');
  assert.equal(cleanKeyValue(''), null);
  assert.equal(cleanKeyValue(null), null);
});

test('saved keys open again in a fresh session (load), and nothing is readable before load', async () => {
  const { st, keys } = make();
  await keys.set('livejasmin', 'psid', 'made_up_name'); await keys.set('livejasmin', 'key', 'made-up-secret-123');
  const next = new ProviderKeys(st, cipher, registry);
  assert.equal(next.status('livejasmin'), 'missing');
  await next.load();
  assert.equal(next.status('livejasmin'), 'ready');
  assert.deepEqual(next.get('livejasmin'), { psid: 'made_up_name', key: 'made-up-secret-123' });
});

test('a value the Keychain wants stored again is re-encrypted on load', async () => {
  const st = memory();
  let rounds = 0;
  const rotating: KeyCipher = {
    encrypt: async (s) => `v${++rounds}:${Buffer.from(s).toString('base64')}`,
    decrypt: async (s) => ({ text: Buffer.from(s.split(':')[1] ?? '', 'base64').toString(), reEncrypt: s.startsWith('v1:') }),
  };
  const first = new ProviderKeys(st, rotating, registry);
  await first.set('livejasmin', 'key', 'made-up-secret-123');
  assert.ok(st.data.get('providerKey.livejasmin.key')?.startsWith('v1:'));
  const later = new ProviderKeys(st, rotating, registry);
  await later.load();
  assert.ok(st.data.get('providerKey.livejasmin.key')?.startsWith('v2:'));
  assert.equal(later.get('livejasmin'), null); // psid still missing
  assert.deepEqual(later.rows()[0]?.fields.map((f) => f.saved), [false, true]);
});

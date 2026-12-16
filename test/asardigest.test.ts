import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createPackage, getRawHeader } from '@electron/asar';
import {
  SENTINEL, asarHeaderHash, checkDigest, integrityDigest, payloadFor, planDigest, plistIntegrity, writeDigest,
} from '../scripts/asar-digest.mjs';
import { fakeAsar, integrityPlist } from './helpers/asar.ts';

const plist = (inner: string): string => `<?xml version="1.0"?>\n<plist version="1.0">\n  <dict>\n${inner}\n  </dict>\n</plist>\n`;
const frameworkBytes = (slots = 1, slot = Buffer.alloc(34)): Buffer =>
  Buffer.concat([Buffer.alloc(100, 7), ...Array.from({ length: slots }, () => Buffer.concat([SENTINEL, slot, Buffer.alloc(50, 9)]))]);

/** A made-up app with just the three files the digest needs. */
function fakeApp(asar = fakeAsar({ files: { 'a.js': { size: 1, offset: '0' } } }), framework = frameworkBytes()) {
  const root = mkdtempSync(join(tmpdir(), 'lcc-digest-'));
  const app = join(root, 'Live & On Cam.app');
  const fw = join(app, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Versions', 'A');
  mkdirSync(fw, { recursive: true });
  mkdirSync(join(app, 'Contents', 'Resources'), { recursive: true });
  writeFileSync(join(app, 'Contents', 'Resources', 'app.asar'), asar);
  writeFileSync(join(app, 'Contents', 'Info.plist'), plist(integrityPlist(asarHeaderHash(asar))));
  writeFileSync(join(fw, 'Electron Framework'), framework);
  return { app, fwFile: join(fw, 'Electron Framework'), done: () => rmSync(root, { recursive: true, force: true }) };
}

test('the header hash is the one @electron/asar and the packager compute', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lcc-asar-'));
  try {
    mkdirSync(join(root, 'src', 'dist'), { recursive: true });
    writeFileSync(join(root, 'src', 'package.json'), '{"name":"made-up"}');
    writeFileSync(join(root, 'src', 'dist', 'main.js'), 'console.log(1)');
    await createPackage(join(root, 'src'), join(root, 'app.asar'));
    const { createHash } = await import('node:crypto');
    const want = createHash('sha256').update(getRawHeader(join(root, 'app.asar')).headerString).digest('hex');
    assert.equal(asarHeaderHash(readFileSync(join(root, 'app.asar'))), want);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the digest matches the packager\'s formula (checked against a real Electron 45.7.0 app)', () => {
  // Info.plist hash of an app packaged from this repo on 2026-12-16, and the digest @electron/packager's formula gives for it.
  const entry = { key: 'Resources/app.asar', algorithm: 'SHA256', hash: '388631e0b91077f34d35a15cdb2024eed4d2745602d224b391372b3d3ebfbdf0' };
  assert.equal(integrityDigest(entry).toString('hex'), '08691ca77a35c1cf55e5c3f68d8e22c2f716df7c954da6bceccd1c84a0a44b08');
  assert.equal(payloadFor(integrityDigest(entry)).subarray(0, 2).toString('hex'), '0101');
});

test('writes the digest once, reads it back, and leaves the rest of the binary alone', () => {
  const f = fakeApp();
  try {
    const before = readFileSync(f.fwFile);
    assert.equal(checkDigest(f.app), false);
    assert.equal(writeDigest(f.app), 'written');
    assert.equal(writeDigest(f.app), 'already written');
    assert.equal(checkDigest(f.app), true);
    const after = readFileSync(f.fwFile);
    assert.equal(after.length, before.length);
    const at = before.indexOf(SENTINEL) + SENTINEL.length;
    for (let i = 0; i < before.length; i++) if (i < at || i >= at + 34) assert.equal(after[i], before[i], `byte ${i} changed`);
    assert.equal(after[at], 1);
    assert.equal(after[at + 1], 1);
  } finally {
    f.done();
  }
});

test('refuses, changing nothing, when app.asar changed after packaging', () => {
  const f = fakeApp();
  try {
    writeFileSync(join(f.app, 'Contents', 'Resources', 'app.asar'), fakeAsar({ files: { 'other.js': { size: 1, offset: '0' } } }));
    const before = readFileSync(f.fwFile);
    assert.throws(() => writeDigest(f.app), /app\.asar does not match the hash in Info\.plist/);
    assert.deepEqual(readFileSync(f.fwFile), before);
  } finally {
    f.done();
  }
});

test('refuses a slot that holds something else, and a binary with no slot or two', () => {
  const used = fakeApp(undefined, frameworkBytes(1, Buffer.concat([Buffer.from([1, 1]), Buffer.alloc(32, 5)])));
  try {
    assert.throws(() => writeDigest(used.app), /already holds something else/);
    assert.equal(checkDigest(used.app), false);
  } finally {
    used.done();
  }
  for (const n of [0, 2]) {
    const f = fakeApp(undefined, frameworkBytes(n));
    try {
      assert.throws(() => planDigest(f.app), new RegExp(`found ${n}`));
    } finally {
      f.done();
    }
  }
});

test('reads only the one ElectronAsarIntegrity entry the packager writes', () => {
  const h = 'a'.repeat(64);
  assert.deepEqual(plistIntegrity(plist(integrityPlist(h))), { key: 'Resources/app.asar', algorithm: 'SHA256', hash: h });
  assert.throws(() => plistIntegrity(plist('')), /no single ElectronAsarIntegrity/);
  assert.throws(() => plistIntegrity(plist(integrityPlist(h, 'Resources/other.asar'))), /names Resources\/other\.asar/);
  assert.throws(() => plistIntegrity(plist(integrityPlist(h, undefined, 'SHA1'))), /uses SHA1/);
  assert.throws(() => plistIntegrity(plist(integrityPlist('xyz'))), /not 64 hex/);
  assert.throws(() => plistIntegrity(plist(integrityPlist(h) + '\n' + integrityPlist(h))), /more than once/);
});

test('a file that is not an asar archive is refused', () => {
  assert.throws(() => asarHeaderHash(Buffer.from('asar')), /too short/);
  assert.throws(() => asarHeaderHash(Buffer.alloc(32, 1)), /does not start with an asar size record/);
});

import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { isArm64MachO, packageProblems, plistString } from '../scripts/check-mac-package.mjs';
import { SENTINEL, asarHeaderHash } from '../scripts/asar-digest.mjs';
import { fakeAsar, integrityPlist } from './helpers/asar.ts';

const VERSION = '9.9.9-beta.1';
const FRAMEWORKS = ['Electron Framework', 'Mantle', 'ReactiveObjC', 'Squirrel'];
const HELPERS = ['', ' (GPU)', ' (Plugin)', ' (Renderer)'].map((s) => `Live & On Cam Helper${s}`);

const ASAR = fakeAsar({ files: { 'package.json': { size: 2, offset: '0' } } });

/** A 64-bit Mach-O header for arm64 (or x86_64), as the first bytes of a program; optionally with an empty digest slot. */
function machO(arm = true, slot = false): Buffer {
  const b = Buffer.alloc(32);
  b.writeUInt32LE(0xfeedfacf, 0);
  b.writeUInt32LE(arm ? 0x0100000c : 0x01000007, 4);
  return slot ? Buffer.concat([b, Buffer.alloc(64), SENTINEL, Buffer.alloc(34), Buffer.alloc(16)]) : b;
}

const PLIST = (over: Record<string, string> = {}) => {
  const keys: Record<string, string> = {
    CFBundleExecutable: 'LiveOnCam',
    CFBundleIdentifier: 'app.liveoncam',
    CFBundleName: 'Live &amp; On Cam',
    CFBundleShortVersionString: VERSION,
    LSMinimumSystemVersion: '13.0',
    CFBundleIconFile: 'electron.icns',
    ...over,
  };
  const body = Object.entries(keys).map(([k, v]) => `    <key>${k}</key>\n    <string>${v}</string>`).join('\n');
  return `<?xml version="1.0"?>\n<plist version="1.0">\n  <dict>\n${body}\n${integrityPlist(asarHeaderHash(ASAR))}\n  </dict>\n</plist>\n`;
};

/** Builds a small fake app that has the shape the packager makes. Returns its path and a clean-up function. */
function fakeApp() {
  const root = mkdtempSync(join(tmpdir(), 'lcc-macpkg-'));
  const app = join(root, 'Live & On Cam.app');
  const c = join(app, 'Contents');
  const file = (p: string, data: string | Buffer, mode = 0o644) => {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, data);
    chmodSync(p, mode);
  };
  file(join(c, 'Info.plist'), PLIST());
  file(join(c, 'MacOS', 'LiveOnCam'), machO(), 0o755);
  for (const f of FRAMEWORKS) {
    const fw = join(c, 'Frameworks', `${f}.framework`);
    file(join(fw, 'Versions', 'A', f), machO(true, f === 'Electron Framework'), 0o755);
    symlinkSync('A', join(fw, 'Versions', 'Current'));
    symlinkSync(`Versions/Current/${f}`, join(fw, f));
  }
  for (const h of HELPERS) file(join(c, 'Frameworks', `${h}.app`, 'Contents', 'MacOS', h), machO(), 0o755);
  file(join(c, 'Resources', 'app.asar'), ASAR);
  file(join(c, 'Resources', 'LICENSE'), 'MIT');
  file(join(c, 'Resources', 'electron.icns'), 'icon');
  file(join(root, 'icon.icns'), 'icon');
  return { app, c, icon: join(root, 'icon.icns'), done: () => rmSync(root, { recursive: true, force: true }) };
}

test('a packaged app with the right shape passes', () => {
  const f = fakeApp();
  try {
    assert.deepEqual(packageProblems(f.app, VERSION, f.icon), []);
  } finally {
    f.done();
  }
});

test('a lost link, a lost permission, the wrong architecture, name, version or icon is caught', () => {
  const f = fakeApp();
  try {
    const fw = join(f.c, 'Frameworks', 'Electron Framework.framework');
    unlinkSync(join(fw, 'Versions', 'Current'));
    writeFileSync(join(fw, 'Versions', 'Current'), 'not a link');
    chmodSync(join(f.c, 'MacOS', 'LiveOnCam'), 0o644);
    writeFileSync(join(f.c, 'Frameworks', 'Mantle.framework', 'Versions', 'A', 'Mantle'), machO(false));
    writeFileSync(join(f.c, 'Info.plist'), PLIST({ CFBundleShortVersionString: '0.0.1', CFBundleIdentifier: 'com.github.Electron' }));
    writeFileSync(join(f.c, 'Resources', 'electron.icns'), 'the Electron icon');
    const p = packageProblems(f.app, VERSION, f.icon).join('\n');
    assert.match(p, /Electron Framework\.framework\/Versions\/Current is not a link/);
    assert.match(p, /MacOS\/LiveOnCam is not executable/);
    assert.match(p, /Mantle is not an arm64 Mac program/);
    assert.match(p, /CFBundleShortVersionString is "0\.0\.1", expected "9\.9\.9-beta\.1"/);
    assert.match(p, /CFBundleIdentifier is "com\.github\.Electron"/);
    assert.match(p, /electron\.icns is not/);
  } finally {
    f.done();
  }
});

test('an app.asar that does not match Info.plist, or a digest slot that is missing or already used, is caught', () => {
  const f = fakeApp();
  try {
    writeFileSync(join(f.c, 'Resources', 'app.asar'), fakeAsar({ files: { 'evil.js': { size: 1, offset: '0' } } }));
    const fwBin = join(f.c, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Electron Framework');
    const used = machO(true, true);
    used[used.indexOf(SENTINEL) + SENTINEL.length] = 1;
    writeFileSync(fwBin, used);
    let p = packageProblems(f.app, VERSION, f.icon).join('\n');
    assert.match(p, /app\.asar does not match the hash in Info\.plist/);
    assert.match(p, /asar digest slot is not empty/);
    writeFileSync(fwBin, machO());
    p = packageProblems(f.app, VERSION, f.icon).join('\n');
    assert.match(p, /Electron Framework has 0 asar digest slots, expected 1/);
  } finally {
    f.done();
  }
});

test('a link that points outside the app, or is absolute, is caught', () => {
  const f = fakeApp();
  try {
    symlinkSync('../../../../outside', join(f.c, 'Resources', 'escape'));
    symlinkSync('/etc/hosts', join(f.c, 'Resources', 'absolute'));
    const p = packageProblems(f.app, VERSION, f.icon).join('\n');
    assert.match(p, /Resources\/escape links outside the app/);
    assert.match(p, /Resources\/absolute links to an absolute path/);
  } finally {
    f.done();
  }
});

test('a missing Info.plist stops the check with one line', () => {
  const f = fakeApp();
  try {
    unlinkSync(join(f.c, 'Info.plist'));
    assert.deepEqual(packageProblems(f.app, VERSION).length, 1);
  } finally {
    f.done();
  }
});

test('Mach-O and property-list reading', () => {
  assert.equal(isArm64MachO(machO()), true);
  assert.equal(isArm64MachO(machO(false)), false);
  assert.equal(isArm64MachO(Buffer.from('#!/bin/sh\n')), false);
  const fat = Buffer.alloc(48);
  fat.writeUInt32BE(0xcafebabe, 0);
  fat.writeUInt32BE(2, 4);
  fat.writeUInt32BE(0x01000007, 8);
  fat.writeUInt32BE(0x0100000c, 28);
  assert.equal(isArm64MachO(fat), true);
  assert.equal(plistString(PLIST(), 'CFBundleName'), 'Live & On Cam');
  assert.equal(plistString(PLIST(), 'Missing'), undefined);
});

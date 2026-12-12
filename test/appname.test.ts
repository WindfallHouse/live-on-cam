import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { APP_DISPLAY_NAME } from '../src/shared/appname.ts';
import { APP_NAME, BACKUP_FOLDER, DB_FILE, ENC_FILE } from '../src/main/datafolder.ts';

const read = (p: string): string => readFileSync(p, 'utf8');

test('the visible name has the ampersand; the technical name is plain letters', () => {
  assert.equal(APP_DISPLAY_NAME, 'Live & On Cam');
  assert.match(APP_NAME, /^[A-Za-z0-9]+$/);
  assert.equal(APP_NAME, 'LiveOnCam');
  assert.equal(BACKUP_FOLDER, 'LiveOnCam Backups');
  assert.equal(DB_FILE, 'live-on-cam.sqlite');
  assert.equal(ENC_FILE, 'live-on-cam.lcdb');
});

test('the technical name is the same in package.json and the packager', () => {
  const pkg = JSON.parse(read('package.json')) as { name: string; productName: string };
  assert.equal(pkg.name, 'live-on-cam');
  assert.equal(pkg.productName, APP_NAME);
  const packager = read('scripts/package-mac.mjs');
  assert.match(packager, /name: BUNDLE_APP_NAME/);
  assert.match(packager, /executableName: 'LiveOnCam'/);
  assert.match(packager, /appBundleId: 'app\.liveoncam'/);
  assert.match(packager, /extendInfo: BUNDLE_INFO/);
});

test('the old name is gone from the code and build scripts', () => {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk('src');
  walk('scripts');
  files.push('package.json');
  // Also catches the shell-escaped form.
  const old = /live[\\ _-]*cam[\\ _-]*check/i;
  const hits = files.filter((f) => /\.(ts|html|css|zsh|mjs|command|applescript|json|svg)$/.test(f) && old.test(read(f)));
  assert.deepEqual(hits, []);
});

test('the window title, About box and HTML page say the visible name', () => {
  assert.ok(read('src/renderer/index.html').includes('<title>Live &amp; On Cam</title>'));
  const main = read('src/main/main.ts');
  assert.ok(main.includes('title: APP_DISPLAY_NAME'));
  assert.ok(main.includes('applicationName: APP_DISPLAY_NAME'));
  // Text built into the page with innerHTML must escape the ampersand.
  assert.ok(read('src/renderer/app.ts').includes('${esc(APP_DISPLAY_NAME)}'));
});

test('the About window copyright line names the holder, says free and as is, and the MIT License', () => {
  const info = read('scripts/bundle-info.mjs');
  assert.match(info, /NSHumanReadableCopyright: '© 2026 WindfallHouse\. Free and made for fun\. Provided as is\. MIT License\.'/);
  assert.doesNotMatch(info, /Personal use/);
  assert.match(read('LICENSE'), /Copyright \(c\) 2026 WindfallHouse/);
});

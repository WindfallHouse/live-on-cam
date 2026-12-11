import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APP_DISPLAY_NAME } from '../src/shared/appname.ts';
import { importCamText } from '../src/main/camimport.ts';
import { RoomStore } from '../src/main/db.ts';
import { formatCamList } from '../src/main/urls.ts';
import { simpleMenuTemplate } from '../src/main/menutemplate.ts';
import { BUNDLE_APP_NAME, BUNDLE_NAMES, setBundleNames } from '../scripts/bundle-info.mjs';

const LIST = [
  '# Live & On Cam cam list: 3 cams, 1 favorites. Exported 2026-01-01.',
  '# one link per line',
  'https://chaturbate.com/test_room_1/ favorite',
  'https://www.cam4.com/demo_user',
  'https://es.stripchat.com/Sample_Name',
  'https://example.com/not-a-cam-site',
  '',
].join('\n');

test('import adds the cams, turns favorites on, and reports what it skipped', () => {
  const s = new RoomStore(':memory:');
  const r = importCamText(s, LIST, 1000);
  assert.equal(r.added, 3);
  assert.equal(r.alreadyThere, 0);
  assert.equal(r.favorites, 1);
  assert.equal(r.addedIds.length, 3);
  assert.deepEqual(r.unrecognised, ['https://example.com/not-a-cam-site']);
  const rooms = s.list();
  assert.deepEqual(rooms.filter((x) => x.notify).map((x) => x.username), ['test_room_1']);
});

test('importing the same list again changes nothing, and never turns a favorite off', () => {
  const s = new RoomStore(':memory:');
  importCamText(s, LIST, 1000);
  const again = importCamText(s, LIST.replace(' favorite', ''), 2000);
  assert.equal(again.added, 0);
  assert.equal(again.alreadyThere, 3);
  assert.equal(again.favorites, 0);
  assert.equal(s.list().filter((x) => x.notify).length, 1);
});

test('an exported list imports back to the same cams and favorites', () => {
  const s = new RoomStore(':memory:');
  importCamText(s, LIST, 1000);
  const cams = s.list().map((x) => ({ provider: x.provider, username: x.username, favorite: x.notify }));
  const text = formatCamList(cams, '2026-01-02', APP_DISPLAY_NAME);
  const t = new RoomStore(':memory:');
  const r = importCamText(t, text, 3000);
  assert.equal(r.added, 3);
  assert.equal(r.favorites, 1);
  assert.deepEqual(r.unrecognised, []);
});

test('the simple menu names the app with the visible name, never the technical one', () => {
  const text = JSON.stringify(simpleMenuTemplate(APP_DISPLAY_NAME));
  assert.match(text, /"label":"Live & On Cam"/);
  assert.match(text, /About Live & On Cam/);
  assert.match(text, /Hide Live & On Cam/);
  assert.match(text, /Quit Live & On Cam/);
  assert.doesNotMatch(text, /LiveOnCam/);
});

test('the packaged app gets the visible name in its Info.plist, with the file and process name left alone', () => {
  assert.equal(BUNDLE_APP_NAME, APP_DISPLAY_NAME, 'the packager app name is CFBundleName and names the helper apps');
  assert.deepEqual(Object.keys(BUNDLE_NAMES), ['CFBundleDisplayName'], 'CFBundleName is left to the packager so it matches the helper apps');
  assert.equal(BUNDLE_NAMES.CFBundleDisplayName, APP_DISPLAY_NAME);
  const packager = [
    '<plist version="1.0"><dict>',
    '<key>CFBundleDisplayName</key>\n\t<string>LiveOnCam</string>',
    '<key>CFBundleExecutable</key>\n\t<string>LiveOnCam</string>',
    '<key>CFBundleName</key>\n\t<string>LiveOnCam</string>',
    '</dict></plist>',
  ].join('\n');
  const out = setBundleNames(packager);
  assert.match(out, /<key>CFBundleName<\/key>\s*<string>LiveOnCam<\/string>/);
  assert.match(out, /<key>CFBundleDisplayName<\/key>\s*<string>Live &amp; On Cam<\/string>/);
  assert.match(out, /<key>CFBundleExecutable<\/key>\s*<string>LiveOnCam<\/string>/);
  assert.throws(() => setBundleNames('<plist><dict></dict></plist>'), /no CFBundleDisplayName/);
});

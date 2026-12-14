import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BUNDLE_ID, deleteKeychainItemMac, isSafeFolder, planUninstall, realFs, realRunner, runUninstall, uninstallDataQuestion, uninstallProblemText, uninstallQuestion, type UninstallContext } from '../src/main/uninstall.ts';
import { confirmProblem } from '../src/shared/confirm.ts';
import { simpleMenuTemplate } from '../src/main/menutemplate.ts';

/** A made-up home with the app's folders in it, all in a temp folder. */
function world() {
  const home = mkdtempSync(join(tmpdir(), 'lcc-un-'));
  const appDir = join(home, 'Library', 'Application Support', 'LiveOnCam');
  const defaultBackupDir = join(home, 'Library', 'Application Support', 'LiveOnCam Backups');
  mkdirSync(appDir, { recursive: true });
  mkdirSync(defaultBackupDir, { recursive: true });
  mkdirSync(join(home, 'Library', 'Preferences'), { recursive: true });
  writeFileSync(join(appDir, 'live-on-cam.lcdb'), 'x');
  writeFileSync(join(appDir, 'key.bin'), 'x');
  writeFileSync(join(defaultBackupDir, 'LiveOnCam backup 2026-01-02 0304.lcdb'), 'x');
  writeFileSync(join(defaultBackupDir, 'LiveOnCam safety backup 2026-01-02 0305 2.lcdb'), 'x');
  writeFileSync(join(home, 'Library', 'Preferences', `${BUNDLE_ID}.plist`), 'x');
  mkdirSync(join(home, 'Documents'), { recursive: true });
  writeFileSync(join(home, 'Documents', 'LiveOnCam cams 2026-01-01.txt'), 'exported');
  const ctx: UninstallContext = { appDir, dataDir: appDir, backupDir: defaultBackupDir, backupDirChosen: false, defaultBackupDir, home,
    bundle: join(home, 'Applications', 'Made Up.app'), bundleId: BUNDLE_ID };
  return { home, appDir, defaultBackupDir, ctx, done: () => rmSync(home, { recursive: true, force: true }) };
}

function recorder() {
  const calls: string[] = [];
  return { calls, run: { ...realRunner, trash: async (p: string) => { calls.push(`trash ${p}`); }, deleteKeychainItem: async (l: string) => { calls.push(`keychain ${l}`); } } };
}

test('the bundle id matches the packaged app', () => {
  assert.match(readFileSync('scripts/package-mac.mjs', 'utf8'), new RegExp(`appBundleId: '${BUNDLE_ID}'`));
});

test('app only: just the app goes to the Trash; data, backups and the key stay', async () => {
  const w = world();
  const plan = planUninstall('app', w.ctx);
  assert.equal(plan.trashApp, w.ctx.bundle);
  assert.deepEqual([plan.files, plan.folders, plan.emptyDirs, plan.keychainLabel], [[], [], [], null]);
  const r = recorder();
  const out = await runUninstall(plan, r.run);
  assert.deepEqual(r.calls, [`trash ${w.ctx.bundle}`]);
  assert.deepEqual(out.problems, []);
  assert.ok(existsSync(join(w.appDir, 'live-on-cam.lcdb')));
  w.done();
});

test('app and data: the data folder, backups, preferences and the Keychain item go, then the app; exports stay', async () => {
  const w = world();
  const plan = planUninstall('all', w.ctx);
  assert.equal(plan.keychainLabel, 'LiveOnCam Safe Storage');
  const r = recorder();
  const out = await runUninstall(plan, r.run);
  assert.deepEqual(out.problems, []);
  assert.equal(existsSync(w.appDir), false);
  assert.equal(existsSync(w.defaultBackupDir), false, 'the default backup folder is gone once its own files are');
  assert.equal(existsSync(join(w.home, 'Library', 'Preferences', `${BUNDLE_ID}.plist`)), false);
  assert.equal(readFileSync(join(w.home, 'Documents', 'LiveOnCam cams 2026-01-01.txt'), 'utf8'), 'exported');
  assert.deepEqual(r.calls, ['keychain LiveOnCam Safe Storage', `trash ${w.ctx.bundle}`], 'the key goes before the app');
  w.done();
});

test('a data folder the person moved: only the app\'s own files go, and the folder only if that leaves it empty', async () => {
  const w = world();
  const moved = join(w.home, 'Dropbox-like', 'Data', 'LiveOnCam');
  mkdirSync(moved, { recursive: true });
  for (const f of ['live-on-cam.lcdb', 'live-on-cam.lcdb.prev', 'key.bin', 'MOVED.txt', 'unreadable-2026.lcdb']) writeFileSync(join(moved, f), 'x');
  writeFileSync(join(moved, 'holiday-photo.jpg'), 'not ours');
  const plan = planUninstall('all', { ...w.ctx, dataDir: moved });
  await runUninstall(plan, recorder().run);
  assert.equal(existsSync(join(moved, 'live-on-cam.lcdb')), false);
  assert.equal(existsSync(join(moved, 'unreadable-2026.lcdb')), false);
  assert.equal(readFileSync(join(moved, 'holiday-photo.jpg'), 'utf8'), 'not ours');
  assert.ok(existsSync(moved), 'the folder stays: it still holds a file that is not the app\'s');
  rmSync(join(moved, 'holiday-photo.jpg'));
  await runUninstall(planUninstall('all', { ...w.ctx, dataDir: moved }), recorder().run);
  assert.equal(existsSync(moved), false, 'an empty folder is removed');
  w.done();
});

test('a backup folder the person chose: only the app\'s own backup files go, the folder and everything else stay', async () => {
  const w = world();
  const chosen = join(w.home, 'Documents', 'My Backups', 'cams');
  mkdirSync(chosen, { recursive: true });
  writeFileSync(join(chosen, 'LiveOnCam backup 2026-03-04 0506.lcdb'), 'x');
  writeFileSync(join(chosen, 'LiveOnCam backup notes.txt'), 'mine');
  writeFileSync(join(chosen, 'LiveOnCam backup 2026-03-04 0506.lcdb.bak'), 'mine too');
  const plan = planUninstall('all', { ...w.ctx, backupDir: chosen, backupDirChosen: true });
  await runUninstall(plan, recorder().run);
  assert.equal(existsSync(join(chosen, 'LiveOnCam backup 2026-03-04 0506.lcdb')), false);
  assert.equal(readFileSync(join(chosen, 'LiveOnCam backup notes.txt'), 'utf8'), 'mine');
  assert.ok(existsSync(join(chosen, 'LiveOnCam backup 2026-03-04 0506.lcdb.bak')));
  assert.ok(existsSync(chosen));
  assert.ok(plan.keeps.some((k) => k.includes(chosen)));
  assert.equal(existsSync(w.defaultBackupDir), false, 'the default backup folder is still cleared');
  w.done();
});

test('folders that are not ordinary deep folders are never touched', () => {
  const home = '/Users/someone';
  assert.equal(isSafeFolder('/Users/someone', home), false);
  assert.equal(isSafeFolder('/Users', home), false);
  assert.equal(isSafeFolder('/', home), false);
  assert.equal(isSafeFolder('relative/path/here', home), false);
  assert.equal(isSafeFolder('/Users/someone/Data', home), true);
  assert.equal(isSafeFolder('/Volumes/Drive/Data', home), true);
  assert.equal(isSafeFolder('/Volumes/Drive', home), false, 'two levels is too shallow');
  const w = world();
  const plan = planUninstall('all', { ...w.ctx, dataDir: w.home });
  assert.ok(plan.keeps.some((k) => k.startsWith(w.home)));
  assert.equal(plan.files.some((f) => f.startsWith(join(w.home, 'live-on-cam'))), false);
  w.done();
});

test('every step is tried; what fails is reported and the app is still the last step', async () => {
  const w = world();
  const plan = planUninstall('all', w.ctx);
  const calls: string[] = [];
  const out = await runUninstall(plan, {
    ...realRunner,
    deleteKeychainItem: async () => { throw new Error('the Mac password was not entered'); },
    trash: async (p) => { calls.push(p); },
  });
  assert.equal(out.problems.length, 1);
  assert.match(out.problems[0]!, /Keychain.*password was not entered/);
  assert.deepEqual(calls, [w.ctx.bundle]);
  assert.equal(existsSync(w.appDir), false, 'the data was still removed');
  const q = uninstallProblemText(out, 'Made Up');
  assert.equal(confirmProblem(q), null);
  assert.match(q.text, /Keychain/);
  w.done();
});

test('the Keychain item is removed until none is left; "not found" is fine; other errors are reported', async () => {
  const seen: string[][] = [];
  let left = 2;
  await deleteKeychainItemMac('LiveOnCam Safe Storage', async (args) => { seen.push(args); return left-- > 0 ? { code: 0, text: '' } : { code: 44, text: 'The specified item could not be found in the keychain.' }; });
  assert.equal(seen.length, 3);
  assert.deepEqual(seen[0], ['delete-generic-password', '-l', 'LiveOnCam Safe Storage']);
  await deleteKeychainItemMac('x', async () => ({ code: 44, text: '' }));
  await assert.rejects(deleteKeychainItemMac('x', async () => ({ code: 51, text: 'User interaction is not allowed.' })), /User interaction/);
  let n = 0;
  await deleteKeychainItemMac('x', async () => { n++; return { code: 0, text: '' }; });
  assert.equal(n, 5, 'gives up after five');
});

test('the question matches the comp, and a slip (Return or Esc) cancels', () => {
  const q = uninstallQuestion('Made Up');
  assert.equal(confirmProblem(q), null);
  assert.deepEqual(q.buttons.map((b) => b.label), ['Remove app and data', 'Remove app only', 'Cancel']);
  assert.equal(q.defaultIndex, 2);
  assert.equal(q.cancelIndex, 2);
  assert.equal(q.stacked, true);
  assert.match(q.text, /Cam lists you exported are kept/);
});

test('removing the data asks a second question whose slip answer cancels, and only Delete everything goes on', () => {
  const q = uninstallDataQuestion();
  assert.equal(confirmProblem(q), null);
  assert.deepEqual(q.buttons.map((b) => b.label), ['Delete everything', 'Cancel']);
  assert.equal(q.defaultIndex, 1);
  assert.equal(q.cancelIndex, 1);
  assert.match(q.text, /cannot be undone/);
  const main = readFileSync('src/main/main.ts', 'utf8');
  assert.match(main, /answer === 0 && \(await askConfirm\(uninstallDataQuestion\(\)\)\) !== 0\) return;\n\s*uninstalling = true;/);
});

test('the menu item is in the app menu and the locked menu, only in an installed app, and a developer build never trashes itself', () => {
  const labels = (t: ReturnType<typeof simpleMenuTemplate>) => JSON.stringify(t);
  assert.doesNotMatch(labels(simpleMenuTemplate('Made Up')), /Uninstall/);
  assert.match(labels(simpleMenuTemplate('Made Up', () => {})), /Uninstall Made Up…/);
  const main = readFileSync('src/main/main.ts', 'utf8');
  assert.match(main, /if \(!app\.isPackaged \|\| process\.platform !== 'darwin' \|\| uninstalling\) return;/);
  assert.match(main, /\.\.\.\(app\.isPackaged \? \[\{ label: `Uninstall \$\{APP_DISPLAY_NAME\}…`/);
  assert.match(main, /restoring = true; \/\/ nothing saves/);
  assert.match(main, /app\.exit\(0\);\n\}/);
});

test('an app folder that is not the standard one (started with a data folder of the person\'s own) is never deleted wholesale', async () => {
  const w = world();
  const own = join(w.home, 'Projects', 'my-data');
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, 'live-on-cam.lcdb'), 'x');
  writeFileSync(join(own, 'thesis.docx'), 'mine');
  const plan = planUninstall('all', { ...w.ctx, appDir: own, dataDir: own });
  assert.deepEqual(plan.folders, []);
  await runUninstall(plan, recorder().run);
  assert.equal(existsSync(join(own, 'live-on-cam.lcdb')), false);
  assert.equal(readFileSync(join(own, 'thesis.docx'), 'utf8'), 'mine');
  const shallow = planUninstall('all', { ...w.ctx, appDir: w.home, dataDir: w.home });
  assert.deepEqual(shallow.folders, []);
  assert.deepEqual(shallow.files.filter((f) => !f.includes('Preferences')), []);
  w.done();
});

test('a folder written with .. is never treated as a safe place', () => {
  assert.equal(isSafeFolder('/Users/someone/../../etc/x', '/Users/someone'), false);
  assert.equal(isSafeFolder('/Users/someone/Documents/Cams', '/Users/someone'), true);
});

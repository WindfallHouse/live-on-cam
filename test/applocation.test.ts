import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { bundlePath, describePlace, moveQuestion, replaceOnConflict } from '../src/main/applocation.ts';
import { confirmProblem } from '../src/shared/confirm.ts';

const HOME = '/Users/someone';

test('the app folder is found from the path of the program', () => {
  assert.equal(bundlePath('/Applications/Live & On Cam.app/Contents/MacOS/Live & On Cam'), '/Applications/Live & On Cam.app');
  assert.equal(bundlePath('/Users/someone/Downloads/Made Up.app/Contents/MacOS/Made Up'), '/Users/someone/Downloads/Made Up.app');
  assert.equal(bundlePath('/Volumes/Made Up 1.0.0/Made Up.app'), '/Volumes/Made Up 1.0.0/Made Up.app');
  assert.equal(bundlePath('/usr/local/bin/electron'), null);
});

test('Downloads, the disk image and other folders are told apart', () => {
  assert.deepEqual(describePlace('/Users/someone/Downloads/Made Up.app', HOME), { kind: 'other', where: 'your Downloads folder' });
  assert.deepEqual(describePlace('/Volumes/Made Up 1.0.0/Made Up.app', HOME), { kind: 'image', where: 'the disk image' });
  assert.deepEqual(describePlace('/Users/someone/Desktop/Made Up.app', HOME), { kind: 'other', where: 'the folder “Desktop”' });
  // A folder that only starts with the name Downloads is not the Downloads folder.
  assert.equal(describePlace('/Users/someone/Downloads-old/Made Up.app', HOME).where, 'the folder “Downloads-old”');
});

test('from Downloads the question says Move; from the disk image it says Copy; both match the comp', () => {
  const move = moveQuestion(describePlace('/Users/someone/Downloads/Made Up.app', HOME), 'Made Up');
  assert.equal(move.title, 'Move to Applications?');
  assert.equal(move.text, 'Made Up is running from your Downloads folder. In Applications it can update itself.');
  assert.deepEqual(move.buttons, [{ label: 'Not now' }, { label: 'Move to Applications', kind: 'primary' }]);
  const copy = moveQuestion(describePlace('/Volumes/Made Up 1.0.0/Made Up.app', HOME), 'Made Up');
  assert.equal(copy.title, 'Copy to Applications?');
  assert.equal(copy.text, 'Made Up is running from the disk image. In Applications it can update itself.');
  assert.equal(copy.buttons[1]!.label, 'Copy to Applications');
  for (const q of [move, copy]) {
    assert.equal(confirmProblem(q), null);
    assert.equal(q.defaultIndex, 1, 'Return does it');
    assert.equal(q.cancelIndex, 0, 'Esc is Not now');
    assert.doesNotMatch(q.text, /login/i, 'Open at login was removed in 0.40.0');
  }
});

test('an older copy in Applications is replaced; one that is open is left alone', () => {
  assert.equal(replaceOnConflict('exists'), true);
  assert.equal(replaceOnConflict('existsAndRunning'), false);
});

test('the question is asked once the page has loaded, only from a Mac build outside Applications, and a developer build moves nothing', () => {
  const main = readFileSync('src/main/main.ts', 'utf8');
  // Not while a lock screen is up (unlocking reloads the page and would cancel the question): only once the data is open, and once per start.
  assert.match(main, /webContents\.on\('did-finish-load', \(\) => \{\n\s*if \(lock !== null \|\| moveOffered\) return;\n\s*moveOffered = true;\n\s*void offerMoveToApplications\(\);/);
  assert.match(main, /process\.platform !== 'darwin' \|\| \(!app\.isPackaged && fake === undefined\)\) return;/);
  assert.match(main, /if \(app\.isPackaged && app\.isInApplicationsFolder\(\)\) return;/);
  assert.match(main, /if \(fake\) \{ note\('Sample only'[^\n]*return; \}\n\s*try \{/);
  assert.match(main, /app\.moveToApplicationsFolder\(\{ conflictHandler: replaceOnConflict \}\)/);
  assert.match(main, /const fake = !app\.isPackaged \? process\.env\.LCC_FAKE_APP_LOCATION : undefined;/);
});

test('the question can be answered over the first-run screen', () => {
  assert.match(readFileSync('src/renderer/app.ts', 'utf8'), /back\.className = 'sheet-back cf-back'/);
  const css = readFileSync('src/renderer/styles.css', 'utf8');
  const z = (sel: string): number => Number(new RegExp(`${sel.replace('.', '\\.')} \\{[^}]*z-index: (\\d+)`).exec(css)?.[1]);
  assert.ok(z('.sheet-back.cf-back') > z('.legal'), 'above the first-run screen');
});

test('an app macOS runs from a temporary translocated place is described plainly', () => {
  assert.match(describePlace('/private/var/folders/xx/T/AppTranslocation/ABC/d/Live & On Cam.app', '/Users/someone').where, /temporary location/);
});

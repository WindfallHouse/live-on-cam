import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIRM_DISMISSED, ConfirmBroker, confirmAction, confirmParagraphs, confirmProblem, type ConfirmOffer, type ConfirmRequest } from '../src/shared/confirm.ts';

const move: ConfirmRequest = {
  title: 'Move to Applications?', text: 'Made-up App is running from your Downloads folder.',
  buttons: [{ label: 'Not now' }, { label: 'Move to Applications', kind: 'primary' }], defaultIndex: 1, cancelIndex: 0,
};

test('a good request has no problem', () => {
  assert.equal(confirmProblem(move), null);
  assert.equal(confirmProblem({ ...move, cancelIndex: null }), null);
});

test('bad requests are named', () => {
  assert.match(confirmProblem({ ...move, title: ' ' })!, /title/);
  assert.match(confirmProblem({ ...move, buttons: [] })!, /one to three/);
  assert.match(confirmProblem({ ...move, buttons: [{ label: 'a' }, { label: 'b' }, { label: 'c' }, { label: 'd' }] })!, /one to three/);
  assert.match(confirmProblem({ ...move, buttons: [{ label: 'a' }, { label: '' }] })!, /label/);
  assert.match(confirmProblem({ ...move, defaultIndex: 2 })!, /defaultIndex/);
  assert.match(confirmProblem({ ...move, defaultIndex: -1 })!, /defaultIndex/);
  assert.match(confirmProblem({ ...move, cancelIndex: 5 })!, /cancelIndex/);
  assert.match(confirmProblem({ ...move, cancelIndex: 0.5 })!, /cancelIndex/);
});

test('text splits at blank lines and **bold** markers, and nothing else is interpreted', () => {
  assert.deepEqual(confirmParagraphs('One line.'), [[{ text: 'One line.', bold: false }]]);
  assert.deepEqual(confirmParagraphs('**Remove app only** keeps your cams.\n\nSecond <b>paragraph</b>.'), [
    [{ text: 'Remove app only', bold: true }, { text: ' keeps your cams.', bold: false }],
    [{ text: 'Second <b>paragraph</b>.', bold: false }],
  ]);
  assert.deepEqual(confirmParagraphs('a ** b'), [[{ text: 'a ** b', bold: false }]]);
  assert.deepEqual(confirmParagraphs('\n\n  \n'), []);
});

test('the answer is the index of the button, once', async () => {
  const sent: ConfirmOffer[] = [];
  const broker = new ConfirmBroker((o) => { sent.push(o); return true; });
  const p = broker.ask(move);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.title, 'Move to Applications?');
  assert.equal(broker.openCount, 1);
  assert.equal(broker.answer(sent[0]!.id, 1), true);
  assert.equal(await p, 1);
  assert.equal(broker.openCount, 0);
  assert.equal(broker.answer(sent[0]!.id, 0), false, 'a second answer is ignored');
});

test('answers that are not a button, or not for an open question, are ignored', async () => {
  const sent: ConfirmOffer[] = [];
  const broker = new ConfirmBroker((o) => { sent.push(o); return true; });
  const p = broker.ask(move);
  const id = sent[0]!.id;
  for (const bad of [2, -1, 0.5, NaN, '1', null, undefined]) assert.equal(broker.answer(id, bad), false, String(bad));
  assert.equal(broker.answer(999, 0), false);
  assert.equal(broker.answer('1', 0), false);
  assert.equal(broker.openCount, 1);
  broker.answer(id, 0);
  assert.equal(await p, 0);
});

test('two questions at once are kept apart', async () => {
  const sent: ConfirmOffer[] = [];
  const broker = new ConfirmBroker((o) => { sent.push(o); return true; });
  const a = broker.ask(move);
  const b = broker.ask({ ...move, title: 'Second' });
  assert.notEqual(sent[0]!.id, sent[1]!.id);
  broker.answer(sent[1]!.id, 0);
  broker.answer(sent[0]!.id, 1);
  assert.equal(await b, 0);
  assert.equal(await a, 1);
});

test('with no window, the question answers cancel without waiting', async () => {
  const broker = new ConfirmBroker(() => false);
  assert.equal(await broker.ask(move), 0);
  assert.equal(await broker.ask({ ...move, cancelIndex: null }), CONFIRM_DISMISSED);
  assert.equal(broker.openCount, 0);
  const throwing = new ConfirmBroker(() => { throw new Error('window destroyed'); });
  assert.equal(await throwing.ask(move), 0);
});

test('closing the window cancels every open question', async () => {
  const broker = new ConfirmBroker(() => true);
  const a = broker.ask(move);
  const b = broker.ask({ ...move, cancelIndex: null });
  broker.cancelAll();
  assert.equal(await a, 0);
  assert.equal(await b, CONFIRM_DISMISSED);
  assert.equal(broker.openCount, 0);
});

test('a bad request is refused before anything is shown', () => {
  let shown = 0;
  const broker = new ConfirmBroker(() => { shown++; return true; });
  assert.throws(() => broker.ask({ ...move, buttons: [] }), /Bad confirmation/);
  assert.equal(shown, 0);
});

// The wiring is plain text in three files; these keep the pieces from drifting apart.
import { readFileSync } from 'node:fs';
const main = readFileSync('src/main/main.ts', 'utf8');
const preload = readFileSync('src/main/preload.ts', 'utf8');
const page = readFileSync('src/renderer/app.ts', 'utf8');

test('the question travels main -> page on confirm:ask and back on confirm:answer, and the lock screen cannot block the answer', () => {
  assert.match(main, /webContents\.send\('confirm:ask', offer\)/);
  assert.match(main, /handle\('confirm:answer'/);
  assert.match(preload, /ipcRenderer\.on\('confirm:ask'/);
  assert.match(preload, /ipcRenderer\.invoke\('confirm:answer', id, index\)/);
  // Start over asks while the data is locked, so its answer must get through.
  assert.match(main, /!channel\.startsWith\('confirm:'\)\) throw new Error\('Locked'\)/);
});

test('an open question counts as cancelled when the window closes or the page reloads', () => {
  assert.match(main, /win\.on\('closed', \(\) => \{ win = null; confirmBroker\.cancelAll\(\); \}\)/);
  assert.match(main, /did-start-navigation[^\n]*confirmBroker\.cancelAll\(\)/);
  assert.match(main, /render-process-gone[^\n]*confirmBroker\.cancelAll\(\)/);
});

test('the window text is escaped, buttons answer by index, Return and Esc and Tab are handled, and it is announced as an alert', () => {
  assert.match(page, /role="alertdialog" aria-modal="true" aria-labelledby="cfTitle" aria-describedby="cfText"/);
  assert.match(page, /esc\(offer\.title\)/);
  assert.match(page, /esc\(x\.text\)/);
  assert.match(page, /esc\(b\.label\)/);
  assert.match(page, /e\.key === 'Escape'/);
  assert.match(page, /e\.key === 'Enter'/);
  assert.match(page, /e\.key === 'Tab'/);
  assert.match(page, /window\.lcc\.answerConfirm\(offer\.id, i\)/);
  // No click on the dimmed background dismisses it: an alert is answered with a button.
  assert.doesNotMatch(page.slice(page.indexOf('function nextConfirm')), /back\.addEventListener\('click', \(e\) => \{\s*if \(e\.target === back\)/);
});

test('the sample windows are developer tools only', () => {
  const at = main.indexOf("handle('dev:sampleConfirm'");
  assert.ok(at > main.indexOf('if (__DEV_TOOLS__) {'), 'inside the developer-tools block');
  assert.match(preload, /\.\.\.\(__DEV_TOOLS__ \? \{[\s\S]*devSampleConfirm/);
});

test('the usual question: the action first, Cancel main and default, so Return and Esc change nothing', () => {
  const r = confirmAction('Delete made_up_room?', "This can't be undone.", 'Delete', true);
  assert.equal(confirmProblem(r), null);
  assert.deepEqual(r.buttons, [{ label: 'Delete', kind: 'danger' }, { label: 'Cancel', kind: 'primary' }]);
  assert.equal(r.defaultIndex, 1);
  assert.equal(r.cancelIndex, 1);
  assert.equal(confirmAction('Use the default folder?', 'x', 'Use Default Folder', false).buttons[0]!.kind, 'plain');
});

test('every question the app asks goes through the app\'s own window, none through the macOS alert', () => {
  assert.doesNotMatch(main, /showMessageBox/);
  for (const q of ['Replace your current list with this backup?', 'Move your data to this folder?', 'Start over with an empty list?', 'Use the default folder?']) {
    assert.ok(main.includes(`'${q}'`), q);
  }
  assert.match(main, /confirmAction\(`Delete \$\{room\.username\}\?`/);
  assert.equal((main.match(/askConfirm\(confirmAction\(/g) ?? []).length, 5, 'five questions use it');
  assert.equal((main.match(/if \(answer !== 0\)/g) ?? []).length, 5, 'each acts only on the action button');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { overallPercent, progressProblem, stepStates, type ProgressView } from '../src/shared/progress.ts';

const v = (over: Partial<ProgressView> = {}): ProgressView => ({ title: 'Updating Live & On Cam', text: 'Version 1.1.0.', steps: ['Downloading', 'Checking the signature', 'Replacing the app', 'Restarting'], current: 0, fraction: 0, ...over });

test('steps before the current one are done, after it waiting', () => {
  assert.deepEqual(stepStates(v({ current: 2 })), ['done', 'done', 'active', 'todo']);
  assert.deepEqual(stepStates(v({ current: 0 })), ['active', 'todo', 'todo', 'todo']);
});

test('the bar counts finished steps in full and the current one by its fraction (4 steps: 1.5 of 4 is 38 percent)', () => {
  assert.equal(overallPercent(v({ current: 0, fraction: 0 })), 0);
  assert.equal(overallPercent(v({ current: 0, fraction: 0.5 })), 13);
  assert.equal(overallPercent(v({ current: 1, fraction: 0.5 })), 38);
  assert.equal(overallPercent(v({ current: 2, fraction: null })), 50);
  assert.equal(overallPercent(v({ current: 3, fraction: 1 })), 100);
  assert.equal(overallPercent(v({ current: 0, fraction: 7 })), 25, 'a fraction above 1 counts as 1');
});

test('a bad progress view is refused', () => {
  assert.equal(progressProblem(v()), null);
  assert.ok(progressProblem(v({ title: ' ' })));
  assert.ok(progressProblem(v({ steps: [] })));
  assert.ok(progressProblem(v({ current: 4 })));
  assert.ok(progressProblem(v({ fraction: 2 })));
});

test('wiring: the update shows every step, closes the window on failure, and the page cannot dismiss it', () => {
  const main = readFileSync('src/main/main.ts', 'utf8');
  for (const n of [0, 1, 2, 3]) assert.match(main, new RegExp(`show\\(${n}, `));
  assert.match(main, /updateBusy = false;\n\s*setProgress\(null\);/);
  assert.match(main, /if \(progressView\) setProgress\(progressView\)/);
  const app = readFileSync('src/renderer/app.ts', 'utf8');
  assert.match(app, /function blockKeys/);
  assert.ok(!/progressBack[^;]*addEventListener\('click'/.test(app), 'no click handler on the progress window');
  const css = readFileSync('src/renderer/styles.css', 'utf8');
  for (let n = 0; n <= 100; n += 5) assert.match(css, new RegExp(`\\.pg-w${n}\\{width:${n}%\\}`));
});

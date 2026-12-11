import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PromptGate, SETTLE_MS } from '../src/shared/promptgate.ts';

test('opened in front: asks once at the start', () => {
  const g = new PromptGate();
  assert.equal(g.askAtStart(true), true);
});

test('opened in the background (locked while away): waits, then asks when brought forward', () => {
  const g = new PromptGate();
  assert.equal(g.askAtStart(false), false);
  assert.equal(g.focus(5000), true, 'the first time it is brought forward, with no blur ever seen');
});

test('cancel does not ask again: the focus that comes back with the closing sheet is ignored', () => {
  const g = new PromptGate();
  g.start();
  g.blur(10);
  assert.equal(g.focus(20), false, 'no ask while the prompt is up');
  g.end(1000);
  assert.equal(g.focus(1100), false, 'sheet closing gives focus back');
  g.blur(1200);
  assert.equal(g.focus(1300), false, 'a blur right after it closes is the sheet too');
  assert.equal(g.askAtStart(true), false);
});

test('after a cancel, bringing the window forward again asks again', () => {
  const g = new PromptGate();
  g.start();
  g.end(1000);
  g.blur(1000 + SETTLE_MS + 500);
  assert.equal(g.focus(1000 + SETTLE_MS + 9000), true);
  g.start();
  assert.equal(g.focus(1000 + SETTLE_MS + 9500), false);
});

test('clicking inside the window while it is already in front does not ask again', () => {
  const g = new PromptGate();
  g.start();
  g.end(500);
  assert.equal(g.focus(60_000), false);
});

test('an ask the main side declined (window not in front yet) is tried again at the next focus', () => {
  const g = new PromptGate();
  assert.equal(g.askAtStart(true), true);
  g.start();
  g.end(100);
  g.rearm();
  assert.equal(g.focus(200), true);
});

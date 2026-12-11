import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BROWSER_SYSTEM, canGoPrivate, planLaunch, supportedBrowser, validBrowser } from '../src/shared/browsers.ts';

const urls = ['https://example.test/a', 'https://example.test/b'];

test('the system default opens normally, whatever is installed (no browser is preferred)', () => {
  const p = planLaunch(BROWSER_SYSTEM, true, ['Google Chrome', 'Brave Browser'], urls);
  assert.equal(p.browser, null);
  assert.deepEqual(p.args, urls);
  assert.equal(p.privateWindow, false);
});

test('a named browser is used, private by default when it can be', () => {
  const p = planLaunch('Brave Browser', true, ['Google Chrome', 'Brave Browser'], urls);
  assert.equal(p.browser, 'Brave Browser');
  assert.deepEqual(p.args, ['--incognito', ...urls]);
  assert.equal(p.privateWindow, true);
});

test('Opera is a supported browser with its own private flag', () => {
  const p = planLaunch('Opera', true, ['Opera'], urls);
  assert.equal(p.browser, 'Opera');
  assert.deepEqual(p.args, ['--private', ...urls]);
});

test('each browser gets its own private flag', () => {
  const all = ['Microsoft Edge', 'Firefox', 'Safari', 'Google Chrome'];
  assert.deepEqual(planLaunch('Microsoft Edge', true, all, urls).args[0], '--inprivate');
  assert.deepEqual(planLaunch('Firefox', true, all, urls).args[0], '-private-window');
  assert.deepEqual(planLaunch('Google Chrome', true, all, urls).args[0], '--incognito');
});

test('private off, Safari and the system choice open normally', () => {
  const all = ['Safari', 'Brave Browser'];
  assert.deepEqual(planLaunch('Brave Browser', false, all, urls).args, urls);
  const s = planLaunch('Safari', true, all, urls);
  assert.deepEqual(s.args, urls);
  assert.equal(s.privateWindow, false);
  assert.equal(planLaunch(BROWSER_SYSTEM, true, all, urls).browser, null);
});

test('the system default is used for a private window when macOS has a supported browser as default', () => {
  const all = ['Safari', 'Google Chrome'];
  const p = planLaunch(BROWSER_SYSTEM, true, all, urls, 'Google Chrome');
  assert.equal(p.browser, 'Google Chrome');
  assert.deepEqual(p.args, ['--incognito', ...urls]);
  assert.equal(p.privateWindow, true);
  // not private: links go to the system default the usual way
  assert.equal(planLaunch(BROWSER_SYSTEM, false, all, urls, 'Google Chrome').browser, null);
  // Safari as default, an unknown browser, an uninstalled one, or no answer: opens normally
  assert.equal(planLaunch(BROWSER_SYSTEM, true, all, urls, 'Safari').browser, null);
  assert.equal(planLaunch(BROWSER_SYSTEM, true, all, urls, 'Arc').browser, null);
  assert.equal(planLaunch(BROWSER_SYSTEM, true, ['Safari'], urls, 'Google Chrome').browser, null);
  assert.equal(planLaunch(BROWSER_SYSTEM, true, all, urls, null).browser, null);
});

test('supportedBrowser matches the name macOS gives, with or without .app', () => {
  assert.equal(supportedBrowser('Google Chrome'), 'Google Chrome');
  assert.equal(supportedBrowser('google chrome.app'), 'Google Chrome');
  assert.equal(supportedBrowser('Arc'), null);
  assert.equal(supportedBrowser(null), null);
});

test('canGoPrivate follows the system default', () => {
  assert.equal(canGoPrivate(BROWSER_SYSTEM, ['Firefox'], 'Firefox'), true);
  assert.equal(canGoPrivate(BROWSER_SYSTEM, ['Safari'], 'Safari'), false);
  assert.equal(canGoPrivate(BROWSER_SYSTEM, ['Firefox'], 'Arc'), false);
});

test('a chosen browser that is gone falls back to the system default', () => {
  assert.equal(planLaunch('Vivaldi', true, ['Brave Browser'], urls).browser, null);
});

test('canGoPrivate and validBrowser', () => {
  assert.equal(canGoPrivate('Safari', ['Safari']), false);
  assert.equal(canGoPrivate(BROWSER_SYSTEM, []), false);
  assert.equal(canGoPrivate('Opera', ['Opera']), true);
  // "auto" (the old Brave-first choice) is no longer a choice: it counts as unknown, so the system default is used.
  assert.ok(validBrowser('Firefox') && validBrowser('Opera') && validBrowser(BROWSER_SYSTEM) && !validBrowser('auto') && !validBrowser('Netscape') && !validBrowser(3));
});

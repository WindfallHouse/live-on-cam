import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const html = readFileSync('site/index.html', 'utf8');
const css = readFileSync('site/style.css', 'utf8');

test('the promo page loads nothing from outside: its own files and plain links to the public repo only', () => {
  assert.match(html, /http-equiv="Content-Security-Policy"[^>]*default-src 'none'/);
  assert.ok(!/<script(?![^>]*\ssrc=)/.test(html), 'no inline script');
  assert.ok(!/\sstyle=|<style/.test(html), 'no inline style');
  assert.ok(!/\son\w+=/.test(html), 'no inline event handlers');
  for (const m of html.matchAll(/(?:src|href)="([^"#][^"]*)"/g)) {
    const u = m[1]!;
    if (/^https?:/.test(u)) assert.ok(u.startsWith('https://github.com/WindfallHouse/live-on-cam'), `external link: ${u}`);
    else assert.ok(existsSync(`site/${u}`), `missing file: ${u}`);
  }
  assert.ok(!/url\(['"]?(https?:)?\/\//.test(css), 'no remote css');
  for (const m of css.matchAll(/url\('([^']+)'\)/g)) assert.ok(existsSync(`site/${m[1]}`), `missing: ${m[1]}`);
});

test('the promo page keeps to the wording rules', () => {
  const text = html.replace(/<[^>]+>/g, ' ');
  for (const bad of [/18\s*\+/, /work(ing)? around/i, /never any income/i, /developer id/i, /\bNew York\b/, /\bSan Francisco\b/])
    assert.ok(!bad.test(text), `not allowed on the page: ${bad}`);
  assert.match(text, /not endorsed by any cam site/);
  assert.match(text, /affiliate code, which can earn them a commission at no cost to you/);
  assert.match(text, /made for fun/i);
  assert.match(text, /without warranty/);
});

test('the install window is a dialog the red link opens, with a no-script fallback', () => {
  assert.match(html, /<dialog id="install"/);
  assert.match(html, /id="how" href="https:\/\/github\.com\/WindfallHouse\/live-on-cam#install"/); // without script: the README steps
  const js = readFileSync('site/page.js', 'utf8');
  assert.match(js, /showModal\(\)/);
  assert.match(js, /link\.focus\(\)/);
  assert.match(css, /\.mono a\.here\{color:var\(--red\)/);
});

test('links to other sites open in a new tab (except the download), and the brand name is plain text', () => {
  for (const m of html.matchAll(/<a\b[^>]*>/g)) {
    const tag = m[0];
    const href = /href="([^"]*)"/.exec(tag)?.[1] ?? '';
    if (!/^https?:/.test(href) && !tag.includes('data-zoom')) continue;
    if (href.endsWith('.dmg')) { assert.ok(!tag.includes('target='), 'the download stays in the same tab'); continue; }
    assert.match(tag, /target="_blank"/, tag);
    assert.match(tag, /rel="noopener noreferrer"/, tag);
  }
  assert.match(html, /<span class="brand">Live &amp; On Cam<\/span>/);
});

test('screenshots open larger in a window, with a plain link as fallback', () => {
  assert.match(html, /<dialog id="zoom"/);
  assert.equal([...html.matchAll(/<a href="shots\/[a-z]+\.png" data-zoom/g)].length, 3);
  const js = readFileSync('site/page.js', 'utf8');
  assert.match(js, /a\[data-zoom\]/);
  assert.match(js, /opener\.focus\(\)/);
  assert.match(js, /max-width: 900px/); // phones open the picture in a new tab instead
});

test('the Download link in the top bar downloads the disk image instead of jumping down the page', () => {
  assert.match(html, /<a href="https:\/\/github\.com\/WindfallHouse\/live-on-cam\/releases\/latest\/download\/LiveOnCam-arm64\.dmg">Download<\/a>/);
  assert.ok(!html.includes('href="#download"'));
});

test('touch screens get no focus box after a tap, mouse and keyboard devices keep it', () => {
  assert.match(css, /@media \(pointer:fine\)\{a:focus-visible/);
  assert.match(css, /@media \(pointer:coarse\)\{a:focus,button:focus\{outline:0\}\}/);
});

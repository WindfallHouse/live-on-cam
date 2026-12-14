import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ago, duration, emptyListHtml, esc, pauseMenuLabel, lastOnlineText, matchesQuery, sinceText } from '../src/renderer/format.ts';

const M = 60_000;
const H = 60 * M;

test('durations round down to whole minutes', () => {
  assert.equal(duration(59_999), '0m');
  assert.equal(duration(9 * M), '9m');
  assert.equal(duration(2 * H + 44 * M + 59_000), '2h 44m');
  assert.equal(duration(27 * H + 5 * M), '1d 3h');
  assert.equal(duration(-5), '0m');
});

test('exact start times have no plus; first-seen times do', () => {
  const now = Date.UTC(2026, 11, 4, 13, 43);
  const since = now - (2 * H + 44 * M);
  assert.match(sinceText({ liveSince: since, liveSinceExact: true }, now), /^Online 2h 44m · since \d\d:\d\d$/);
  assert.match(sinceText({ liveSince: since, liveSinceExact: false }, now), /^Online 2h 44m\+ · seen since \d\d:\d\d$/);
});

test('relative times', () => {
  assert.equal(ago(0, 30_000), 'just now');
  assert.equal(ago(0, 24 * M), '24 minutes ago');
  assert.equal(ago(0, H), '1 hour ago');
  assert.equal(ago(0, 5 * 24 * H), '5 days ago');
  assert.equal(ago(0, 3 * 365 * 24 * H), '3 years ago');
});

test('escapes HTML in names', () => {
  assert.equal(esc('<b>"x" & \'y\'</b>'), '&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;');
});

test('last online reads as a day when only the day is known', () => {
  const day = Date.UTC(2026, 11, 4, 8); // start of Dec 4, US Pacific
  const h = 3600_000;
  assert.equal(lastOnlineText({ lastOnline: day, lastOnlineDayOnly: true }, day + 15 * h), 'Last online today');
  assert.equal(lastOnlineText({ lastOnline: day, lastOnlineDayOnly: true }, day + 30 * h), '1 day ago');
  assert.equal(lastOnlineText({ lastOnline: day, lastOnlineDayOnly: true }, day + 5 * 24 * h + h), '5 days ago');
  assert.equal(lastOnlineText({ lastOnline: day, lastOnlineDayOnly: true }, day + 800 * 24 * h), '2 years ago');
  assert.equal(lastOnlineText({ lastOnline: day, lastOnlineDayOnly: false }, day + 15 * h), '15 hours ago');
  assert.equal(lastOnlineText({ lastOnline: null, lastOnlineDayOnly: false }, day), 'Last online unknown');
});

test('search matches every word against name, site and status note, ignoring case and @', () => {
  const room = { username: 'Mary_Jane', statusDetail: 'Private show' };
  assert.equal(matchesQuery(room, 'Chaturbate', ''), true);
  assert.equal(matchesQuery(room, 'Chaturbate', '   '), true);
  assert.equal(matchesQuery(room, 'Chaturbate', 'mary'), true);
  assert.equal(matchesQuery(room, 'Chaturbate', '@MARY_j'), true);
  assert.equal(matchesQuery(room, 'Chaturbate', 'mary jane'), true);
  assert.equal(matchesQuery(room, 'Chaturbate', 'chat mary'), true);
  assert.equal(matchesQuery(room, 'Chaturbate', 'private'), true);
  assert.equal(matchesQuery(room, 'Chaturbate', 'mary cam4'), false);
  assert.equal(matchesQuery(room, 'Chaturbate', 'zzz'), false);
  assert.equal(matchesQuery({ username: 'x', statusDetail: null }, 'CAM4', 'null'), false);
});

test('the empty list offers Add cams and a Restore a backup link', () => {
  const html = emptyListHtml();
  assert.match(html, /data-action="add"/);
  assert.match(html, /Coming back to this Mac\? <button class="link" data-action="restore">Restore a backup<\/button>/);
});

test('pause menu lines keep the capital I', () => {
  assert.equal(pauseMenuLabel('Until I turn it back on'), 'Pause: until I turn it back on');
  assert.equal(pauseMenuLabel('1 hour'), 'Pause: 1 hour');
});

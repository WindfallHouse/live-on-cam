import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCamList, parseCamLine, parseRoomLine, roomUrl } from '../src/main/urls.ts';

test('parses cam links from the old list format', () => {
  assert.deepEqual(parseRoomLine('https://chaturbate.com/test_room_1/  # password protected'), { provider: 'chaturbate', username: 'test_room_1' });
  assert.deepEqual(parseRoomLine('https://www.cam4.com/demo_user  | 44 minutes ago'), { provider: 'cam4', username: 'demo_user' });
  assert.deepEqual(parseRoomLine('https://es.stripchat.com/Sample_Name'), { provider: 'stripchat', username: 'Sample_Name' });
  assert.deepEqual(parseRoomLine('chaturbate.com/no_scheme/'), { provider: 'chaturbate', username: 'no_scheme' });
});

test('ignores comments, blanks, site pages and other sites', () => {
  assert.equal(parseRoomLine('# === LIVE (2) ==='), null);
  assert.equal(parseRoomLine('   '), null);
  assert.equal(parseRoomLine('https://chaturbate.com/'), null);
  assert.equal(parseRoomLine('https://chaturbate.com/tag/something/'), null);
  assert.equal(parseRoomLine('https://example.com/someone'), null);
  assert.equal(parseRoomLine('javascript:alert(1)'), null);
});

test('builds cam links itself', () => {
  assert.equal(roomUrl('chaturbate', 'a_b'), 'https://chaturbate.com/a_b/');
  assert.equal(roomUrl('cam4', 'x'), 'https://www.cam4.com/x');
});

test('a cam list line marks a favorite with the word after the link', () => {
  assert.deepEqual(parseCamLine('https://chaturbate.com/example_one/ favorite'), { provider: 'chaturbate', username: 'example_one', favorite: true });
  assert.deepEqual(parseCamLine('https://www.cam4.com/example_two'), { provider: 'cam4', username: 'example_two', favorite: false });
  assert.equal(parseCamLine('https://chaturbate.com/example_one/ FAVORITE')?.favorite, true);
  // Words the app does not know are ignored; the word can sit among them.
  assert.equal(parseCamLine('https://www.cam4.com/example_two later favorite link:2')?.favorite, true);
  assert.equal(parseCamLine('https://www.cam4.com/example_two link:2')?.favorite, false);
  // A word that only contains "favorite" does not count.
  assert.equal(parseCamLine('https://www.cam4.com/example_two favorites')?.favorite, false);
  assert.equal(parseCamLine('# a comment favorite'), null);
  assert.equal(parseCamLine('not a link favorite'), null);
});

test('the cam list file counts cams and favorites, sorts, and reads back the same', () => {
  const cams = [
    { provider: 'cam4' as const, username: 'zed_cam', favorite: false },
    { provider: 'chaturbate' as const, username: 'Beta_Room', favorite: true },
    { provider: 'chaturbate' as const, username: 'alpha_room', favorite: false },
    { provider: 'myfreecams' as const, username: 'MfcOne', favorite: true },
  ];
  const text = formatCamList(cams, '2026-12-10', 'Test App');
  const lines = text.split('\n');
  assert.equal(lines[0], '# Test App cam list: 4 cams, 2 favorites. Exported 2026-12-10.');
  assert.ok(lines[1]?.startsWith('# The word "favorite"'));
  assert.deepEqual(lines.slice(2, 6), [
    'https://www.cam4.com/zed_cam',
    'https://chaturbate.com/alpha_room/',
    'https://chaturbate.com/Beta_Room/ favorite',
    'https://www.myfreecams.com/#MfcOne favorite',
  ]);
  assert.equal(text.endsWith('\n'), true);
  const back = text.split(/\r?\n/).map(parseCamLine).filter((c) => c !== null);
  assert.equal(back.length, 4);
  assert.deepEqual(back.filter((c) => c.favorite).map((c) => c.username).sort(), ['Beta_Room', 'MfcOne']);
});

test('one cam and one favorite are worded in the singular', () => {
  const text = formatCamList([{ provider: 'cam4', username: 'solo', favorite: true }], '2026-12-10', 'Test App');
  assert.equal(text.split('\n')[0], '# Test App cam list: 1 cam, 1 favorite. Exported 2026-12-10.');
});

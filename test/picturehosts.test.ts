import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PICTURE_HOSTS, pictureAllowed, plainHttpsHost } from '../src/main/picturehosts.ts';
import { PROVIDER_NAMES } from '../src/shared/types.ts';

test('a picture on one of the site\'s own hosts, or a sub-domain of one, is allowed', () => {
  assert.deepEqual(pictureAllowed('chaturbate', 'https://thumb.live.mmcdn.com/ri/made_up.jpg'), { ok: true });
  assert.deepEqual(pictureAllowed('chaturbate', 'https://MMCDN.com/a.jpg'), { ok: true });
  assert.deepEqual(pictureAllowed('cam4', 'https://snapshots.xcdnpro.com/thumbnails/made_up'), { ok: true });
  assert.deepEqual(pictureAllowed('myfreecams', 'https://img.mfcimg.com/photos2/123/1234567/avatar.300x300.jpg'), { ok: true });
});

test('another host is refused and named, including look-alikes of an allowed name', () => {
  assert.deepEqual(pictureAllowed('chaturbate', 'https://pics.example.net/a.jpg'), { ok: false, host: 'pics.example.net' });
  assert.deepEqual(pictureAllowed('chaturbate', 'https://notmmcdn.com/a.jpg'), { ok: false, host: 'notmmcdn.com' });
  assert.deepEqual(pictureAllowed('chaturbate', 'https://mmcdn.com.example.net/a.jpg'), { ok: false, host: 'mmcdn.com.example.net' });
  assert.deepEqual(pictureAllowed('cam4', 'https://mmcdn.com/a.jpg'), { ok: false, host: 'mmcdn.com' }, 'another site\'s host is not this site\'s');
});

test('not plain https is refused with no host named: http, login part, port, IP numbers, bare names, junk', () => {
  for (const url of [
    'http://thumb.live.mmcdn.com/a.jpg', `https://user:pass${'@'}mmcdn.com/a.jpg` /* built, so the export scan does not read it as an email address */, 'https://mmcdn.com:8443/a.jpg',
    'https://127.0.0.1/a.jpg', 'https://[::1]/a.jpg', 'https://10.0.0.5/a.jpg', 'https://2130706433/a.jpg', 'https://localhost/a.jpg',
    'https://intranet/a.jpg', 'file:///etc/hosts', 'javascript:alert(1)', 'not a url', '',
  ]) assert.deepEqual(pictureAllowed('chaturbate', url), { ok: false, host: null }, url);
});

test('a trailing dot is the same host; case does not matter', () => {
  assert.equal(plainHttpsHost('https://Thumb.Live.MMCDN.com./a.jpg'), 'thumb.live.mmcdn.com');
  assert.deepEqual(pictureAllowed('chaturbate', 'https://thumb.live.mmcdn.com./a.jpg'), { ok: true });
});

test('a site with no list saves no pictures, and every listed site is a real provider', () => {
  assert.deepEqual(pictureAllowed('stripchat', 'https://stripchat.com/a.jpg'), { ok: false, host: 'stripchat.com' });
  for (const p of Object.keys(PICTURE_HOSTS)) assert.ok(p in PROVIDER_NAMES, p);
});

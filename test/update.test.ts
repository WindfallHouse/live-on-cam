import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareVersions, isNewer, parseVersion } from '../src/shared/version.ts';
import { pickUpdate, trustedDownload } from '../src/main/update/release.ts';
import { parseSums, sha256Hex, signedByAny, verifyDownload } from '../src/main/update/verify.ts';
import { parseResult, shq, swapScript } from '../src/main/update/swap.ts';

const ok = (t: string, c: string): boolean => isNewer(t, c);

test('versions compare numerically and pre-releases come first', () => {
  assert.ok(ok('1.10.0', '1.9.9'));
  assert.ok(!ok('1.0.0', '1.0.0'));
  assert.ok(ok('1.0.0', '1.0.0-beta.2'));
  assert.ok(ok('1.0.0-beta.10', '1.0.0-beta.2'));
  assert.ok(ok('1.0.0-beta.2', '1.0.0-alpha'));
  assert.ok(!ok('1.0.0-beta', '1.0.0'));
  assert.ok(ok('v2.0.0', '1.99.99'));
  assert.equal(parseVersion('1.2'), null);
  assert.equal(parseVersion('1.2.3.4'), null);
  assert.equal(parseVersion('x'), null);
  assert.equal(compareVersions(parseVersion('0.44.0')!, parseVersion('0.44.0')!), 0);
});

const GOOD = 'https://github.com/WindfallHouse/live-on-cam/releases/download';
function release(tag: string, extra: Record<string, unknown> = {}, names?: string[]) {
  const v = tag.slice(1);
  const files = names ?? [`LiveOnCam-${v}-arm64.dmg`, 'SHA256SUMS', 'SHA256SUMS.sig'];
  return { tag_name: tag, draft: false, prerelease: false, html_url: `https://github.com/WindfallHouse/live-on-cam/releases/tag/${tag}`,
    assets: files.map((name) => ({ name, browser_download_url: `${GOOD}/${tag}/${name}` })), ...extra };
}

test('pickUpdate offers the newest complete published release', () => {
  const raw = [release('v1.2.0'), release('v1.1.0'), release('v1.3.0', { draft: true }), release('v1.4.0-beta.1')];
  const u = pickUpdate(raw, '1.0.0', 'arm64');
  assert.equal(u?.version, '1.2.0');
  assert.equal(u?.dmgName, 'LiveOnCam-1.2.0-arm64.dmg');
  assert.equal(pickUpdate(raw, '1.2.0', 'arm64'), null);
  assert.equal(pickUpdate(raw, '1.2.0-beta.1', 'arm64')?.version, '1.4.0-beta.1');
});

test('a beta app is offered newer betas (GitHub pre-releases); a stable app never is', () => {
  // As the release workflow publishes them: any tag with a dash carries GitHub's pre-release flag.
  const beta = (tag: string) => release(tag, { prerelease: true });
  // beta.1 sees beta.2, and beta.10 sorts above beta.2.
  assert.equal(pickUpdate([beta('v1.0.0-beta.2'), beta('v1.0.0-beta.1')], '1.0.0-beta.1', 'arm64')?.version, '1.0.0-beta.2');
  assert.equal(pickUpdate([beta('v1.0.0-beta.10'), beta('v1.0.0-beta.2')], '1.0.0-beta.2', 'arm64')?.version, '1.0.0-beta.10');
  // The stable release that follows the betas is offered to a beta app, and wins over the betas before it.
  assert.equal(pickUpdate([release('v1.0.0'), beta('v1.0.0-beta.2')], '1.0.0-beta.1', 'arm64')?.version, '1.0.0');
  // Nothing older or equal is offered.
  assert.equal(pickUpdate([beta('v1.0.0-beta.1')], '1.0.0-beta.1', 'arm64'), null);
  assert.equal(pickUpdate([beta('v1.0.0-beta.1')], '1.0.0-beta.2', 'arm64'), null);
  // A stable app ignores pre-releases, whether the flag or the tag says so.
  assert.equal(pickUpdate([beta('v1.1.0-beta.1')], '1.0.0', 'arm64'), null);
  assert.equal(pickUpdate([release('v1.1.0', { prerelease: true })], '1.0.0', 'arm64'), null, 'flagged pre-release with a plain tag');
  assert.equal(pickUpdate([release('v1.1.0-beta.1')], '1.0.0', 'arm64'), null, 'beta tag without the flag');
  assert.equal(pickUpdate([beta('v1.1.0-beta.1'), release('v1.0.1')], '1.0.0', 'arm64')?.version, '1.0.1');
  // A beta app still refuses drafts and incomplete betas.
  assert.equal(pickUpdate([beta('v1.0.0-beta.3'), release('v1.0.0-beta.4', { prerelease: true, draft: true })], '1.0.0-beta.2', 'arm64')?.version, '1.0.0-beta.3');
  assert.equal(pickUpdate([release('v1.0.0-beta.3', { prerelease: true }, ['SHA256SUMS', 'SHA256SUMS.sig'])], '1.0.0-beta.2', 'arm64'), null);
});

test('pickUpdate ignores releases missing a file, with other hosts, or other shapes', () => {
  assert.equal(pickUpdate([release('v2.0.0', {}, ['SHA256SUMS'])], '1.0.0', 'arm64'), null);
  assert.equal(pickUpdate([release('v2.0.0', {}, ['LiveOnCam-2.0.0-arm64.dmg', 'SHA256SUMS'])], '1.0.0', 'arm64'), null, 'no signature file');
  const evil = release('v2.0.0');
  (evil.assets as Array<{ browser_download_url: string }>)[0]!.browser_download_url = 'https://evil.example/LiveOnCam-2.0.0-arm64.dmg';
  assert.equal(pickUpdate([evil], '1.0.0', 'arm64'), null);
  assert.equal(pickUpdate('nope', '1.0.0', 'arm64'), null);
  assert.equal(pickUpdate([null, 3, {}], '1.0.0', 'arm64'), null);
  assert.equal(pickUpdate([release('v2.0.0')], 'garbage', 'arm64'), null);
  assert.equal(pickUpdate([release('v2.0.0')], '1.0.0', 'x64'), null);
  assert.ok(!trustedDownload('http://github.com/WindfallHouse/live-on-cam/releases/download/v1/x'));
  assert.ok(!trustedDownload('https://github.com/Other/live-on-cam/releases/download/v1/x'));
  assert.ok(!trustedDownload('https://github.com.evil.example/WindfallHouse/live-on-cam/releases/download/v1/x'));
  assert.ok(trustedDownload('https://objects.githubusercontent.com/abc'));
});

function keys() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const der = publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  return { privateKey, hex: der.subarray(der.length - 32).toString('hex') };
}

test('verifyDownload needs a valid signature, a listed name and a matching hash', () => {
  const k = keys(), other = keys();
  const dmg = Buffer.from('pretend disk image');
  const name = 'LiveOnCam-2.0.0-arm64.dmg';
  const sums = Buffer.from(`${sha256Hex(dmg)}  ${name}\n${'0'.repeat(64)}  LiveOnCam-arm64.dmg\n`);
  const sig = sign(null, sums, k.privateKey);
  const base = { dmgName: name, dmg, sums, sig, keysHex: [k.hex] };
  assert.deepEqual(verifyDownload(base), { ok: true });
  assert.deepEqual(verifyDownload({ ...base, sig: Buffer.from(sig.toString('hex')) }), { ok: true }, 'hex signature file');
  assert.equal(verifyDownload({ ...base, keysHex: [] }).ok, false, 'no key built in');
  assert.equal(verifyDownload({ ...base, keysHex: [other.hex] }).ok, false, 'wrong key');
  assert.equal(verifyDownload({ ...base, keysHex: [other.hex, k.hex] }).ok, true, 'any pinned key');
  assert.equal(verifyDownload({ ...base, keysHex: ['zz', k.hex] }).ok, true, 'a bad entry is skipped');
  assert.equal(verifyDownload({ ...base, dmg: Buffer.from('tampered') }).ok, false, 'wrong hash');
  assert.equal(verifyDownload({ ...base, dmgName: 'Other.dmg' }).ok, false, 'name not listed');
  const edited = Buffer.from(sums.toString().replace(sha256Hex(dmg), 'a'.repeat(64)));
  assert.equal(verifyDownload({ ...base, sums: edited }).ok, false, 'sums changed after signing');
  assert.equal(verifyDownload({ ...base, sig: Buffer.alloc(63) }).ok, false);
  assert.equal(signedByAny(sums, sig, [k.hex]), true);
});

test('parseSums is strict', () => {
  const h = 'a'.repeat(64);
  assert.equal(parseSums(`${h}  a.dmg\n${h}  b.dmg\n`)?.size, 2);
  assert.equal(parseSums(`${h} *a.dmg\n`)?.get('a.dmg'), h);
  assert.equal(parseSums(''), null);
  assert.equal(parseSums(`${h}  a.dmg\n${h}  a.dmg\n`), null, 'duplicate name');
  assert.equal(parseSums(`${h}  ../a.dmg\n`), null, 'path in name');
  assert.equal(parseSums('not a line\n'), null);
  assert.equal(parseSums(`${'A'.repeat(64)}  a.dmg\n`), null, 'upper case');
});

test('shq quotes awkward names', () => {
  assert.equal(shq("Live & On Cam's.app"), `'Live & On Cam'\\''s.app'`);
});

test('parseResult reads the three outcomes only', () => {
  assert.deepEqual(parseResult('ok 1.2.0\n'), { kind: 'ok', version: '1.2.0' });
  assert.deepEqual(parseResult('rolled-back 1.2.0'), { kind: 'rolled-back', version: '1.2.0' });
  assert.deepEqual(parseResult('failed: the app did not quit'), { kind: 'failed', why: 'the app did not quit' });
  assert.equal(parseResult('rm -rf /'), null);
});

// The swap script is run for real here on a temp folder, with stand-in commands for open and the process lookup.
type Mode = 'ready' | 'never' | 'late' | 'dies' | 'crash-after-start';
function trial(mode: Mode) {
  const root = mkdtempSync(join(tmpdir(), 'swap-'));
  const app = join(root, "Live & On Cam's (1).app"), nw = join(root, '.new.app'), old = join(root, '.old.app');
  for (const [d, label] of [[app, 'old'], [nw, 'new']] as const) { mkdirSync(d); writeFileSync(join(d, 'which'), label); }
  const started = join(root, 'started'), result = join(root, 'result');
  const fakeOpen = join(root, 'fake-open.sh');
  const w = (text: string): string => `printf '%s' "${text}" > ${shq(started)}`;
  const body: Record<Mode, string> = {
    ready: w('ready 1.2.0 99999999'),
    never: ':',
    late: `${w('starting 1.2.0 $LIVE')}; ( sleep 2; ${w('ready 1.2.0 $LIVE')} ) >/dev/null 2>&1 &`,
    dies: w('starting 1.2.0 99999999'),
    'crash-after-start': w('starting 1.2.0 99999999'),
  };
  // "Opening" the app starts the new one only if the app in place is the new one.
  writeFileSync(fakeOpen, `#!/bin/sh\nLIVE=$(cat ${shq(join(root, 'live.pid'))} 2>/dev/null)\nif [ "$(cat "$1/which")" = new ]; then ${body[mode]}\nfi\necho "$1" >> ${shq(join(root, 'opened'))}\n`);
  chmodSync(fakeOpen, 0o755);
  const live = spawn('sleep', ['30']);
  writeFileSync(join(root, 'live.pid'), String(live.pid));
  const finished = spawn('/bin/sh', ['-c', 'exit 0']);
  return { root, app, old, nw, result, started, fakeOpen, live, pid: finished.pid!, done: new Promise<void>((r) => finished.on('close', () => r())) };
}
const run = (t: ReturnType<typeof trial>, wait: number, pid = t.pid, quit = 2, extra: object = {}): number => {
  const script = swapScript({ ...extra, pid, appPath: t.app, newPath: t.nw, oldPath: t.old, startedFile: t.started, resultFile: t.result,
    version: '1.2.0', startWaitSeconds: wait, readyWaitSeconds: 8, quitWaitSeconds: quit, openCmd: t.fakeOpen, pidsCmd: 'true' });
  try { execFileSync('/bin/sh', ['-c', script], { stdio: 'ignore' }); return 0; } catch (e) { return (e as { status: number }).status; }
};
const which = (t: ReturnType<typeof trial>): string => readFileSync(join(t.app, 'which'), 'utf8');

test('swap script replaces the app when the new one is ready (app path with spaces, quote and brackets)', async () => {
  const t = trial('ready'); await t.done;
  assert.equal(run(t, 3), 0);
  assert.equal(which(t), 'new');
  assert.equal(readFileSync(t.result, 'utf8').trim(), 'ok 1.2.0');
  assert.ok(!existsSync(t.old), 'old copy removed once the new one runs');
  t.live.kill();
});

test('a new app that starts but is slow to get ready (a Keychain prompt) is not rolled back', async () => {
  const t = trial('late'); await t.done;
  assert.equal(run(t, 1), 0);
  assert.equal(which(t), 'new');
  assert.equal(readFileSync(t.result, 'utf8').trim(), 'ok 1.2.0');
  t.live.kill();
});

test('swap script puts the old app back when the new one never starts', async () => {
  const t = trial('never'); await t.done;
  assert.equal(run(t, 1), 1);
  assert.equal(which(t), 'old');
  assert.equal(readFileSync(t.result, 'utf8').trim(), 'rolled-back 1.2.0');
  assert.ok(!existsSync(t.nw) && !existsSync(`${t.nw}.bad`) && !existsSync(t.old));
  t.live.kill();
});

test('a rollback also puts back the data as it was before the update', async () => {
  const t = trial('never'); await t.done;
  const before = join(t.root, 'before.lcdb'), data = join(t.root, 'data.lcdb');
  writeFileSync(before, 'old format'); writeFileSync(data, 'migrated by the new version');
  assert.equal(run(t, 1, t.pid, 2, { restoreFrom: before, restoreTo: data }), 1);
  assert.equal(readFileSync(data, 'utf8'), 'old format');
  assert.equal(which(t), 'old');
  // A successful update leaves the data alone.
  const u = trial('ready'); await u.done;
  const d2 = join(u.root, 'data.lcdb'); writeFileSync(d2, 'new'); writeFileSync(join(u.root, 'b.lcdb'), 'old');
  assert.equal(run(u, 3, u.pid, 2, { restoreFrom: join(u.root, 'b.lcdb'), restoreTo: d2 }), 0);
  assert.equal(readFileSync(d2, 'utf8'), 'new');
  t.live.kill(); u.live.kill();
});

test('swap script puts the old app back at once when the new one dies before it is ready', async () => {
  const t = trial('dies'); await t.done;
  const began = Date.now();
  assert.equal(run(t, 5), 1);
  assert.ok(Date.now() - began < 6000);
  assert.equal(which(t), 'old');
  assert.equal(readFileSync(t.result, 'utf8').trim(), 'rolled-back 1.2.0');
  t.live.kill();
});

test('swap script leaves the old app alone when it never quits', () => {
  const t = trial('ready');
  const status = run(t, 1, t.live.pid!, 1);
  t.live.kill();
  assert.equal(status, 1);
  assert.equal(which(t), 'old');
  assert.match(readFileSync(t.result, 'utf8'), /^failed: the app did not quit/);
  assert.ok(!existsSync(t.nw));
});

test('swap script refuses to nest folders when a leftover cannot be cleared', async () => {
  const t = trial('ready'); await t.done;
  // A leftover that rm -rf cannot remove is hard to fake; check the guard exists in the text instead.
  const text = swapScript({ pid: 1, appPath: '/a/b.app', newPath: '/a/n.app', oldPath: '/a/o.app', startedFile: '/s', resultFile: '/r', version: '1', startWaitSeconds: 1, quitWaitSeconds: 1 });
  assert.match(text, /if \[ -e "\$OLD" \]; then fail/);
  assert.match(text, /if \[ -e "\$APP" \]; then fail "the new app could not be removed; the old app is kept at \$OLD"/);
  t.live.kill();
});

// ---- network side and staging, with stand-ins
import { checkLatest, fetchBytes, type Fetch } from '../src/main/update/fetch.ts';
import { downloadVerified, parseRequirement, stageApp, type Run } from '../src/main/update/install.ts';

function fakeFetch(map: Record<string, Buffer | number>, finalUrl?: (u: string) => string): Fetch {
  return async (url) => {
    const v = map[url];
    if (typeof v === 'number') return { ok: false, status: v, url, headers: { get: () => null }, body: null };
    if (!v) return { ok: false, status: 404, url, headers: { get: () => null }, body: null };
    let sent = false;
    return { ok: true, status: 200, url: finalUrl ? finalUrl(url) : url, headers: { get: (n) => (n === 'content-length' ? String(v.length) : null) },
      body: { getReader: () => ({ read: async () => (sent ? { done: true } : ((sent = true), { done: false, value: new Uint8Array(v) })), cancel: async () => undefined }) } };
  };
}

test('checkLatest reports available, none and errors without throwing', async () => {
  const api = 'https://api.github.com/repos/WindfallHouse/live-on-cam/releases?per_page=10';
  const body = Buffer.from(JSON.stringify([release('v1.2.0')]));
  const a = await checkLatest(fakeFetch({ [api]: body }), '1.0.0', 'arm64');
  assert.equal(a.kind === 'available' && a.info.version, '1.2.0');
  assert.equal((await checkLatest(fakeFetch({ [api]: body }), '1.2.0', 'arm64')).kind, 'none');
  assert.equal((await checkLatest(fakeFetch({ [api]: 403 }), '1.0.0', 'arm64')).kind, 'error');
  assert.equal((await checkLatest(fakeFetch({ [api]: Buffer.from('<html>') }), '1.0.0', 'arm64')).kind, 'error');
  assert.equal((await checkLatest(fakeFetch({}), '1.0.0', 'arm64')).kind, 'error');
});

test('checkLatest tells no connection from a server error', async () => {
  const api = 'https://api.github.com/repos/WindfallHouse/live-on-cam/releases?per_page=10';
  const offline = await checkLatest(async () => { throw new TypeError('fetch failed'); }, '1.0.0', 'arm64');
  assert.equal(offline.kind === 'error' && offline.reason, 'offline');
  const refused = await checkLatest(fakeFetch({ [api]: 403 }), '1.0.0', 'arm64');
  assert.equal(refused.kind === 'error' && refused.reason, 'server');
  const garbage = await checkLatest(fakeFetch({ [api]: Buffer.from('<html>') }), '1.0.0', 'arm64');
  assert.equal(garbage.kind === 'error' && garbage.reason, 'server');
});

test('fetchBytes refuses oversize bodies and untrusted redirects', async () => {
  const u = `${GOOD}/v1/x`;
  await assert.rejects(fetchBytes(fakeFetch({ [u]: Buffer.alloc(100) }), u, 50));
  await assert.rejects(fetchBytes(fakeFetch({ [u]: Buffer.alloc(10) }, () => 'https://evil.example/x'), u, 50));
  assert.equal((await fetchBytes(fakeFetch({ [u]: Buffer.alloc(10) }), u, 50)).length, 10);
});

test('downloadVerified writes the disk image only after verification', async () => {
  const k = keys();
  const dmg = Buffer.from('image bytes');
  const name = 'LiveOnCam-2.0.0-arm64.dmg';
  const sums = Buffer.from(`${sha256Hex(dmg)}  ${name}\n`);
  const info = { version: '2.0.0', notesUrl: '', dmgName: name, dmgUrl: `${GOOD}/v2.0.0/${name}`, sumsUrl: `${GOOD}/v2.0.0/SHA256SUMS`, sigUrl: `${GOOD}/v2.0.0/SHA256SUMS.sig` };
  const dir = mkdtempSync(join(tmpdir(), 'dl-'));
  const f = fakeFetch({ [info.dmgUrl]: dmg, [info.sumsUrl]: sums, [info.sigUrl]: sign(null, sums, k.privateKey) });
  const r = await downloadVerified(f, info, [k.hex], join(dir, 'a'));
  assert.equal(readFileSync(r.dmgPath).toString(), 'image bytes');
  const bad = fakeFetch({ [info.dmgUrl]: Buffer.from('other'), [info.sumsUrl]: sums, [info.sigUrl]: sign(null, sums, k.privateKey) });
  await assert.rejects(downloadVerified(bad, info, [k.hex], join(dir, 'b')), /checksum/);
  assert.ok(!existsSync(join(dir, 'b', name)), 'nothing written for a failed check');
  await assert.rejects(downloadVerified(f, info, [], join(dir, 'c')), /no update key/);
});

test('parseRequirement reads codesign output', () => {
  assert.equal(parseRequirement('Executable=/x\ndesignated => identifier "app.liveoncam" and certificate leaf = H"abc"\n'), 'identifier "app.liveoncam" and certificate leaf = H"abc"');
  assert.equal(parseRequirement('nothing'), null);
});

function stageTrial(over: { codesignFails?: boolean; id?: string; ver?: string; noReq?: boolean; apps?: string[] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'stage-'));
  const mount = join(root, 'mnt'), dest = join(root, '.new.app');
  const calls: string[] = [];
  const run: Run = async (cmd, args) => {
    calls.push(`${cmd.split('/').pop()} ${args[0]}`);
    if (cmd.endsWith('hdiutil') && args[0] === 'attach') { for (const a of over.apps ?? ['Live & On Cam.app']) mkdirSync(join(mount, a), { recursive: true }); return { stdout: '' }; }
    if (cmd.endsWith('codesign') && args[0] === '-d') return { stdout: over.noReq ? '' : 'designated => identifier "app.liveoncam" and certificate leaf = H"abc"' };
    if (cmd.endsWith('codesign')) { if (over.codesignFails) throw new Error('bad'); assert.ok(args.includes('-R=identifier "app.liveoncam" and certificate leaf = H"abc"')); return { stdout: '' }; }
    if (cmd.endsWith('plutil')) return { stdout: args[1] === 'CFBundleIdentifier' ? (over.id ?? 'app.liveoncam') : (over.ver ?? '2.0.0') };
    if (cmd.endsWith('ditto')) { mkdirSync(args[1]!, { recursive: true }); return { stdout: '' }; }
    return { stdout: '' };
  };
  return { run, calls, dest, mount, stage: { runningApp: '/Applications/Live & On Cam.app', expectedId: 'app.liveoncam', version: '2.0.0', dest, mount } };
}

test('stageApp copies the app only when signature, id and version match, and always unmounts', async () => {
  const good = stageTrial();
  await stageApp(good.run, '/x.dmg', good.stage);
  assert.ok(existsSync(good.dest));
  assert.equal(good.calls.at(-1), 'hdiutil detach');
  for (const bad of [{ codesignFails: true }, { id: 'other.app' }, { ver: '1.9.0' }, { noReq: true }, { apps: ['A.app', 'B.app'] }]) {
    const t = stageTrial(bad);
    await assert.rejects(stageApp(t.run, '/x.dmg', t.stage));
    assert.ok(!existsSync(t.dest), `not copied: ${JSON.stringify(bad)}`);
    assert.equal(t.calls.at(-1), 'hdiutil detach', 'unmounted after a refusal');
  }
});

import { menuCheckWindow, resultMessage, updateFailed, updateQuestion } from '../src/main/update/text.ts';
import { UPDATE_PUBLIC_KEYS } from '../src/main/update/keys.ts';
import { confirmProblem } from '../src/shared/confirm.ts';

test('update windows are valid confirmations with the mockup wording', () => {
  const q = updateQuestion('Live & On Cam', '1.0.0', '1.1.0');
  assert.equal(confirmProblem(q), null);
  assert.match(q.text, /Version 1\.1\.0 is ready\. You have 1\.0\.0\./);
  assert.equal(q.buttons[q.defaultIndex]?.label, 'Update');
  const f = updateFailed('1.0.0', 'The download does not match its checksum.');
  assert.equal(confirmProblem(f), null);
  assert.equal(f.badge, 'problem');
  const rb = resultMessage({ kind: 'rolled-back', version: '1.1.0' }, '1.0.0');
  assert.ok('window' in rb && rb.window.text === 'Version 1.1.0 did not start, so 1.0.0 was put back. Nothing was lost.');
  const ok = resultMessage({ kind: 'ok', version: '1.1.0' }, '1.1.0');
  assert.ok('notice' in ok && ok.notice.title === 'Updated to 1.1.0');
  const fl = resultMessage({ kind: 'failed', why: 'the app did not quit' }, '1.0.0');
  assert.ok('window' in fl && confirmProblem(fl.window) === null);
});

test('every pinned update key is a valid Ed25519 public key', async () => {
  const { keyFromHex } = await import('../src/main/update/verify.ts');
  for (const k of UPDATE_PUBLIC_KEYS) assert.doesNotThrow(() => keyFromHex(k));
});

test('wiring: updates need an installed Mac app and a pinned key; the setting defaults on; the helper starts only after Update is pressed', () => {
  const main = readFileSync(new URL('../src/main/main.ts', import.meta.url), 'utf8');
  assert.match(main, /app\.isPackaged && process\.platform === 'darwin' && UPDATE_PUBLIC_KEYS\.length > 0/);
  assert.match(main, /askConfirm\(updateQuestion[\s\S]{0,200}if \(answer !== 1\) return;/);
  assert.equal(main.match(/spawn\('\/bin\/sh'/g)?.length, 1);
  const types = readFileSync(new URL('../src/shared/types.ts', import.meta.url), 'utf8');
  assert.match(types, /checkUpdates: \{ min: 0, max: 1, default: 1 \}/);
});

test('wiring: the helper is told the app is running before the data opens, and again when the window has loaded', () => {
  const main = readFileSync(new URL('../src/main/main.ts', import.meta.url), 'utf8');
  assert.match(main, /app\.whenReady\(\)\.then\(async \(\) => \{\n\s*markUpdateStep\('starting'\);/);
  assert.match(main, /markUpdateStep\('ready'\)/);
  assert.match(main, /actions: i\.update\.canInstall|canInstall: updateCanInstall\(\)/);
});

test('the fallback process lookup finds an app whose path has special characters', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lcc-pids-'));
  const app = join(dir, 'Live & On [Cam].app');
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true });
  const bin = join(app, 'Contents', 'MacOS', 'sl');
  // The real sleep, named as the app's binary: copying it does not work where sleep is one program with many names (the CI machine).
  const child = spawn('/bin/sleep', ['30'], { argv0: bin, stdio: 'ignore' });
  try {
    // spawn() returns before the new process has finished starting; wait until ps shows it under its own path (a slow CI machine needs this).
    for (let i = 0; i < 100; i++) {
      const cmd = spawnSync('/bin/ps', ['-o', 'command=', '-p', String(child.pid)], { encoding: 'utf8' }).stdout;
      if (cmd.startsWith(bin)) break;
      spawnSync('/bin/sleep', ['0.05']);
    }
    const text = swapScript({ pid: 1, appPath: app, newPath: '/a/n.app', oldPath: '/a/o.app', startedFile: '/s', resultFile: '/r', version: '1', startWaitSeconds: 1, quitWaitSeconds: 1 });
    const line = /for q in \$\((.*)\); do killpid/.exec(text)![1]!;
    const out = execFileSync('/bin/sh', ['-c', `APP=${shq(app)}; ${line}`], { encoding: 'utf8' });
    assert.deepEqual(out.trim().split('\n'), [String(child.pid)]);
  } finally { child.kill('SIGKILL'); rmSync(dir, { recursive: true, force: true }); }
});

test('an update that failed keeps its leftovers and says where the old app is', () => {
  const text = swapScript({ pid: 1, appPath: '/a/b.app', newPath: '/a/n.app', oldPath: '/a/o.app', startedFile: '/s', resultFile: '/r', version: '1', startWaitSeconds: 1, quitWaitSeconds: 1 });
  assert.match(text, /the old app is kept at \$OLD/);
  assert.match(text, /killpid\(\) \{\n  case "\$1" in ''\|\*\[!0-9\]\*\|0\|1\) return 0;; esac/);
});

test('the app menu has Check for Updates… right after About, and it runs the same check as Settings', () => {
  const main = readFileSync('src/main/main.ts', 'utf8');
  assert.match(main, /role: 'about', label: `About \$\{APP_DISPLAY_NAME\}` \},\n\s+\{ label: 'Check for Updates…', click: \(\) => void checkForUpdatesFromMenu\(\) \}/);
  // Every outcome is told in the app's own window (a notice at the bottom of the page was missed), through the pure text in update/text.ts.
  const fn = /async function checkForUpdatesFromMenu\(\)[\s\S]*?\n\}\n/.exec(main)?.[0] ?? '';
  assert.match(fn, /await checkForUpdates\(true\);/);
  assert.match(fn, /askConfirm\(w\)/);
  assert.match(fn, /kind: 'none'/);
  assert.match(fn, /kind: 'error'/);
  assert.match(fn, /kind: 'busy', what: 'checking'/);
  assert.doesNotMatch(fn, /webContents\.send\('notice'/);
});

test('a release build pins at least one update key, each listed once', () => {
  assert.ok(UPDATE_PUBLIC_KEYS.length >= 1, 'a build with no pinned key can never install an update');
  assert.equal(new Set(UPDATE_PUBLIC_KEYS).size, UPDATE_PUBLIC_KEYS.length, 'no key listed twice');
  for (const k of UPDATE_PUBLIC_KEYS) assert.match(k, /^[0-9a-f]{64}$/, 'a key is 64 lowercase hex characters');
});

test('the menu check always answers in a window the person has to close, except when the update question itself should open', () => {
  const none = menuCheckWindow({ kind: 'none' }, '1.0.0-beta.4')!;
  assert.equal(none.title, 'You’re up to date');
  assert.match(none.text, /You have version 1\.0\.0-beta\.4/);
  assert.deepEqual(none.buttons, [{ label: 'Close', kind: 'primary' }]);
  assert.equal(none.cancelIndex, 0);
  // A newer version this copy can install goes straight to the update question.
  assert.equal(menuCheckWindow({ kind: 'available', version: '1.0.0', canInstall: true }, '1.0.0-beta.4'), null);
  // One it cannot install says so, instead of saying nothing.
  const cant = menuCheckWindow({ kind: 'available', version: '1.0.0', canInstall: false }, '1.0.0-beta.4')!;
  assert.equal(cant.title, 'Version 1.0.0 is available');
  assert.match(cant.text, /cannot install updates itself/);
  const off = menuCheckWindow({ kind: 'error', reason: 'offline' }, '1.0.0')!;
  assert.equal(off.text, 'No internet connection.');
  assert.equal(off.badge, 'problem');
  assert.equal(menuCheckWindow({ kind: 'error', reason: 'server' }, '1.0.0')!.text, 'Could not reach the update server. Try again later.');
  assert.equal(menuCheckWindow({ kind: 'busy', what: 'checking' }, '1.0.0')!.title, 'Already checking for updates');
  assert.equal(menuCheckWindow({ kind: 'busy', what: 'installing' }, '1.0.0')!.title, 'An update is being installed');
});

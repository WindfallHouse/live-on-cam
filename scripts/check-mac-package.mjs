// Checks a packaged "Live & On Cam.app" before it goes to the Mac job (release.yml, build job, on Ubuntu).
//   node scripts/check-mac-package.mjs "<path to Live & On Cam.app>"
// The app is packaged on Linux and signed later on a Mac. A Mac runner is scarce, so a mistake that the packaging could show
// (a lost link or permission, the wrong architecture, a wrong name or version) is caught here instead of in the Mac job.
// Node built-ins only, so it can also run where nothing from npm may run.
import { lstatSync, readFileSync, readdirSync, readlinkSync, openSync, readSync, closeSync, existsSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { asarHeaderHash, plistIntegrity, sentinelOffsets, slotIsEmpty } from './asar-digest.mjs';

const EXECUTABLE = 'LiveOnCam';
const BUNDLE_ID = 'app.liveoncam';
const FRAMEWORKS = ['Electron Framework', 'Mantle', 'ReactiveObjC', 'Squirrel'];
const HELPERS = ['', ' (GPU)', ' (Plugin)', ' (Renderer)'].map((s) => `Live & On Cam Helper${s}`);

/** The string value of a key in an XML property list, or undefined. */
export function plistString(xml, key) {
  const m = xml.match(new RegExp(`<key>${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</key>\\s*<string>([^<]*)</string>`));
  return m ? m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') : undefined;
}

/** True when the first bytes are a 64-bit Mach-O for arm64, or a universal binary that holds an arm64 slice. */
export function isArm64MachO(head) {
  if (head.length < 8) return false;
  const magicLE = head.readUInt32LE(0);
  const ARM64 = 0x0100000c;
  if (magicLE === 0xfeedfacf) return head.readUInt32LE(4) === ARM64;
  const magicBE = head.readUInt32BE(0);
  if (magicBE === 0xcafebabe) {
    const n = head.readUInt32BE(4);
    for (let i = 0; i < n && 8 + i * 20 + 4 <= head.length; i++) if (head.readUInt32BE(8 + i * 20) === ARM64) return true;
  }
  return false;
}

function head(path, n = 4096) {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(n);
    return buf.subarray(0, readSync(fd, buf, 0, n, 0));
  } finally {
    closeSync(fd);
  }
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    yield p;
    if (lstatSync(p).isDirectory()) yield* walk(p);
  }
}

/**
 * Returns one plain line per problem with the app at `app`; an empty list means it looks right. `version` = package.json's;
 * `iconPath`, when given, is the icon the app must carry (build/icon.icns).
 */
export function packageProblems(app, version, iconPath) {
  const problems = [];
  const add = (t) => problems.push(t);
  const c = join(app, 'Contents');
  if (!existsSync(join(c, 'Info.plist'))) return [`${app} has no Contents/Info.plist`];
  const plist = readFileSync(join(c, 'Info.plist'), 'utf8');
  const want = {
    CFBundleExecutable: EXECUTABLE,
    CFBundleIdentifier: BUNDLE_ID,
    CFBundleName: 'Live & On Cam',
    CFBundleShortVersionString: version,
    LSMinimumSystemVersion: '13.0',
  };
  for (const [k, v] of Object.entries(want)) {
    const got = plistString(plist, k);
    if (got !== v) add(`Info.plist ${k} is ${got === undefined ? 'missing' : `"${got}"`}, expected "${v}"`);
  }
  // app.asar must match the hash in Info.plist (the asar integrity fuse checks it at start), and the framework must have
  // exactly one empty digest slot, which the Mac job fills just before signing (scripts/asar-digest.mjs).
  try {
    const entry = plistIntegrity(plist);
    const asar = join(c, 'Resources', 'app.asar');
    if (existsSync(asar) && asarHeaderHash(readFileSync(asar)) !== entry.hash) add('app.asar does not match the hash in Info.plist');
  } catch (e) { add(`Info.plist ElectronAsarIntegrity: ${e instanceof Error ? e.message : String(e)}`); }
  const framework = join(c, 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Electron Framework');
  if (existsSync(framework)) {
    const bin = readFileSync(framework);
    const at = sentinelOffsets(bin);
    if (at.length !== 1) add(`Electron Framework has ${at.length} asar digest slots, expected 1`);
    else if (!slotIsEmpty(bin, at[0])) add('Electron Framework asar digest slot is not empty before signing');
  }

  const binaries = [
    join(c, 'MacOS', EXECUTABLE),
    ...FRAMEWORKS.map((f) => join(c, 'Frameworks', `${f}.framework`, 'Versions', 'A', f)),
    ...HELPERS.map((h) => join(c, 'Frameworks', `${h}.app`, 'Contents', 'MacOS', h)),
  ];
  for (const b of binaries) {
    const where = relative(app, b);
    if (!existsSync(b)) { add(`${where} is missing`); continue; }
    const st = lstatSync(b);
    if (!st.isFile()) { add(`${where} is not a plain file`); continue; }
    if ((st.mode & 0o111) !== 0o111) add(`${where} is not executable (mode ${(st.mode & 0o777).toString(8)})`);
    if (!isArm64MachO(head(b))) add(`${where} is not an arm64 Mac program`);
  }
  // Each framework's top-level names and Versions/Current are relative links, as Apple's bundle layout needs.
  for (const f of FRAMEWORKS) {
    const fw = join(c, 'Frameworks', `${f}.framework`);
    const current = join(fw, 'Versions', 'Current');
    if (!existsSync(current) || !lstatSync(current).isSymbolicLink()) add(`${relative(app, current)} is not a link`);
    const top = join(fw, f);
    if (!existsSync(top) || !lstatSync(top).isSymbolicLink()) add(`${relative(app, top)} is not a link`);
  }
  // No link may point outside the app, or be absolute.
  const root = resolve(app);
  let links = 0;
  for (const p of walk(app)) {
    if (!lstatSync(p).isSymbolicLink()) continue;
    links++;
    const target = readlinkSync(p);
    const to = resolve(join(p, '..'), target);
    if (isAbsolute(target)) add(`${relative(app, p)} links to an absolute path`);
    else if (to !== root && !to.startsWith(root + sep)) add(`${relative(app, p)} links outside the app`);
    else if (!existsSync(to)) add(`${relative(app, p)} links to something missing`);
  }
  if (links === 0) add('the app has no links at all; they were lost when it was copied');
  for (const r of ['app.asar', 'LICENSE']) if (!existsSync(join(c, 'Resources', r))) add(`Contents/Resources/${r} is missing`);
  // The packager keeps Electron's file name for the icon (CFBundleIconFile) and puts our picture in it.
  const iconFile = plistString(plist, 'CFBundleIconFile');
  if (!iconFile || !existsSync(join(c, 'Resources', iconFile))) add(`the icon named by CFBundleIconFile (${iconFile ?? 'missing'}) is not in Contents/Resources`);
  else if (iconPath && !readFileSync(join(c, 'Resources', iconFile)).equals(readFileSync(iconPath))) add(`Contents/Resources/${iconFile} is not ${iconPath}`);
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = process.argv[2];
  if (!app) { console.error('Usage: node scripts/check-mac-package.mjs "<app path>"'); process.exit(1); }
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
  const problems = packageProblems(app, version, 'build/icon.icns');
  if (problems.length) {
    console.error(`The packaged app is not right:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`The packaged app looks right (arm64, version ${version}, links and permissions intact).`);
}

// Packs the finished app into a disk image: the app next to a shortcut to Applications, so the person drags one onto the other.
//   node scripts/make-dmg.mjs "<path to Live & On Cam.app>" <output.dmg>
// macOS only (uses ditto and hdiutil, which are part of macOS). The styled window (background picture, icon positions) is slice 5.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const [app, out] = process.argv.slice(2);
if (!app || !out) { console.error('Usage: node scripts/make-dmg.mjs "<app path>" <output.dmg>'); process.exit(1); }

const stage = mkdtempSync(join(tmpdir(), 'lcc-dmg-'));
try {
  // ditto keeps the signature, permissions and extended attributes of the app exactly as signed.
  execFileSync('ditto', [app, join(stage, basename(app))], { stdio: 'inherit' });
  symlinkSync('/Applications', join(stage, 'Applications'));
  execFileSync('hdiutil', ['create', '-volname', 'Live & On Cam', '-srcfolder', stage, '-fs', 'HFS+', '-format', 'UDZO', '-ov', out], { stdio: 'inherit' });
} finally {
  rmSync(stage, { recursive: true, force: true });
}
console.log(out);

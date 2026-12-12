// Packs the finished app into a disk image: a styled Finder window with the app, a shortcut to Applications, a background
// picture (headline, arrow, first-open line) and fixed icon positions, so the person drags one onto the other.
//   node scripts/make-dmg.mjs "<path to Live & On Cam.app>" <output.dmg>
// macOS only (dmgbuild calls hdiutil, ditto and tiffutil, which are part of macOS). The window picture is build/dmg-background.png
// with build/dmg-background@2x.png beside it; the layout is scripts/dmg-settings.py (mockup docs/mockups/DmgWindow.dc.html).
// dmgbuild and its two helpers are installed into a throwaway Python environment from scripts/dmg-requirements.txt, pinned by
// version and file hash, wheels only, so nothing outside those three files is fetched and no install script runs.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [app, out] = process.argv.slice(2);
if (!app || !out) { console.error('Usage: node scripts/make-dmg.mjs "<app path>" <output.dmg>'); process.exit(1); }

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const work = mkdtempSync(join(tmpdir(), 'lcc-dmg-'));
const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });
try {
  const venv = join(work, 'venv');
  // dmgbuild needs Python 3.11 or newer; stop with a plain message otherwise.
  run('python3', ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else "dmgbuild needs Python 3.11 or newer, found " + sys.version.split()[0])']);
  run('python3', ['-m', 'venv', venv]);
  run(join(venv, 'bin', 'pip'), ['install', '--quiet', '--disable-pip-version-check', '--require-hashes', '--only-binary=:all:', '-r', join(here, 'dmg-requirements.txt')]);
  run(join(venv, 'bin', 'dmgbuild'), [
    '-s', join(here, 'dmg-settings.py'),
    '-D', `app=${resolve(app)}`,
    '-D', `background=${join(root, 'build', 'dmg-background.png')}`,
    'Live & On Cam', resolve(out),
  ]);
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(out);

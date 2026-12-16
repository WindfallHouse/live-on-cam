// Packages the built app (dist/) into "Live & On Cam.app" in .package/, for the install script.
// Uses the Electron copy npm already downloaded (cached), so nothing extra is fetched in the usual case.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { packager } from '@electron/packager';
import { BUNDLE_INFO, BUNDLE_APP_NAME, setBundleNames } from './bundle-info.mjs';
import { applyFuses } from './fuses.mjs';
import { silenceKnownWarnings } from './known-warnings.mjs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const electronVersion = JSON.parse(readFileSync('node_modules/electron/package.json', 'utf8')).version;

silenceKnownWarnings();
const [appPath] = await packager({
  dir: '.',
  out: process.env.LCC_PACKAGE_DIR ?? '.package',
  overwrite: true,
  // The MIT license travels with the app (Contents/Resources/LICENSE), as the license asks of every copy.
  extraResource: ['LICENSE'],
  platform: 'darwin',
  arch: process.env.LCC_ARCH ?? process.arch,
  electronVersion,
  // The name in the menu bar and Dock is CFBundleName, and Electron finds its helper apps by it, so the packager is
  // given the visible name (it names the helpers after it). The file and process stay LiveOnCam (see below).
  name: BUNDLE_APP_NAME,
  executableName: 'LiveOnCam',
  appBundleId: 'app.liveoncam',
  appVersion: pkg.version,
  appCategoryType: 'public.app-category.utilities',
  icon: 'build/icon.icns',
  asar: true,
  // The packager writes no asar integrity digest: it can only on a Mac (it needs codesign afterwards), and the release is
  // packaged on Linux (release.yml, build job). Every signing path writes it instead, just before signing:
  // scripts/asar-digest.mjs, called by scripts/ci-sign.sh and dev/install-mac.zsh. The digest serves the
  // EnableEmbeddedAsarIntegrityValidation fuse (scripts/fuses.mjs). Info.plist carries ElectronAsarIntegrity.
  asarIntegrityDigest: false,
  prune: false,
  // The app is fully bundled by esbuild: only package.json and dist/ go in. No source, tests, probes or data.
  ignore: (path) => path !== '' && path !== '/package.json' && path !== '/dist' && !path.startsWith('/dist/'),
  // The file and process are LiveOnCam; the name in the menu bar, Dock and notifications is the one people see.
  extendInfo: BUNDLE_INFO,
});
// The app file is named after the visible name, like the helper apps inside it.
const appFile = join(appPath, `${BUNDLE_APP_NAME}.app`);
const plistPath = join(appFile, 'Contents', 'Info.plist');
writeFileSync(plistPath, setBundleNames(readFileSync(plistPath, 'utf8')));
// Switches that stop the installed app being started as plain Node or with a debugger (see scripts/fuses.mjs).
await applyFuses(appFile);
console.log(appPath);

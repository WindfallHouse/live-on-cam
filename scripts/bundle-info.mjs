// What the packaged app's Info.plist says about its name. The packager gets the visible name as its app name: that
// becomes CFBundleName (the menu bar and Dock name) and names the helper apps ("Live & On Cam Helper.app"), which is how
// Electron finds them. CFBundleName and the helper names must match or the app will not start ("Unable to find helper
// app"); never set CFBundleName on its own. The app file is "Live & On Cam.app"; the process, data folder and Keychain item stay LiveOnCam (src/main/datafolder.ts).
export const BUNDLE_APP_NAME = 'Live & On Cam';

// The packager sets the display name to the executable name, after it applies extendInfo, so it cannot be set there.
// This sets it in the finished Info.plist text instead (a value with "&" is written as "&amp;").
export const BUNDLE_NAMES = { CFBundleDisplayName: BUNDLE_APP_NAME };

export function setBundleNames(xml) {
  let out = xml;
  for (const [key, value] of Object.entries(BUNDLE_NAMES)) {
    const re = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`);
    if (!re.test(out)) throw new Error(`Info.plist has no ${key}`);
    out = out.replace(re, (_m, a, b) => `${a}${value.replace(/&/g, '&amp;')}${b}`);
  }
  return out;
}

// The lowest macOS the app declares. Never lower than Electron's own (45.7.0 declares 13.0 for the app and its framework); check again whenever Electron is upgraded. The README and the page say the same.
export const BUNDLE_INFO = { CFBundleDevelopmentRegion: 'en', LSMinimumSystemVersion: '13.0', NSHumanReadableCopyright: '© 2026 WindfallHouse. Free and made for fun. Provided as is. MIT License.' };


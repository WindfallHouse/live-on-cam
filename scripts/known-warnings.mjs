// @electron/packager 20 looks for the app icon in two formats: build/icon.icns, and also build/icon.icon (the newer
// Icon Composer format for macOS 26). We only ship the .icns, which is found and used, so its "Could not find icon ...
// with extension .icon" line only worried the install output. This hides exactly that line and nothing else: if the
// .icns itself goes missing, the packager's warning for ".icns" still shows.
const KNOWN = [/Could not find icon .* with extension "\.icon", skipping this app icon format/];

/** Drops the known harmless warnings from `target.warn`. Returns a function that puts the original back. */
export function silenceKnownWarnings(target = console) {
  const original = target.warn;
  target.warn = (...args) => {
    if (KNOWN.some((re) => re.test(String(args[0])))) return;
    original.apply(target, args);
  };
  return () => { target.warn = original; };
}

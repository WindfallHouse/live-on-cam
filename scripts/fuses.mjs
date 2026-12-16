// Electron "fuses": switches baked into the app's own Electron binary at packaging time. These close the ways another
// program could start the installed app as plain Node or with a debugger attached, and so act as the app (and use its
// Keychain access) without going through Touch ID. Audit finding 2 (docs/audit-2026-12-07.md).
// Pure JavaScript (@electron/fuses); applied before signing, so the signature covers the changed binary.
import { FuseV1Options, FuseVersion, flipFuses, getCurrentFuseWire } from '@electron/fuses';

export const FUSES = {
  version: FuseVersion.V1,
  // Not starting as plain Node (ELECTRON_RUN_AS_NODE=1).
  [FuseV1Options.RunAsNode]: false,
  // Ignore NODE_OPTIONS (it could load code or turn on the debugger).
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  // Ignore --inspect and --inspect-brk (a debugger on the main process, which holds the data key).
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  // Only run the code packed in app.asar, never a loose folder put next to it.
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  // Refuse to start if app.asar no longer matches the hash in Info.plist, with that entry tied to the signed framework by
  // the digest that scripts/asar-digest.mjs writes just before signing (docs/audit-2026-12-16-security.md, finding 1).
  // Electron skips the check while the digest slot is empty, so every signing path must write it.
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
};

/** Flips the fuses in an Electron binary or .app. */
export async function applyFuses(appOrBinaryPath) {
  await flipFuses(appOrBinaryPath, FUSES);
}

// What getCurrentFuseWire reports for a switch: 48 is off, 49 is on (FuseState in @electron/fuses).
const OFF = 48;
const ON = 49;

/** Compares the switches read back from a packaged app with FUSES; returns one plain line per switch that is not as wanted. */
export function fuseProblems(current) {
  const problems = [];
  for (const [key, want] of Object.entries(FUSES)) {
    if (key === 'version') continue;
    const got = current[key];
    if (got !== (want ? ON : OFF)) problems.push(`${FuseV1Options[key]} should be ${want ? 'on' : 'off'} but reads ${got === ON ? 'on' : got === OFF ? 'off' : `state ${got}`}`);
  }
  return problems;
}

/** Reads the switches back out of the packaged app and throws if any is not as FUSES says. */
export async function verifyFuses(appOrBinaryPath) {
  const problems = fuseProblems(await getCurrentFuseWire(appOrBinaryPath));
  if (problems.length) throw new Error(`Electron fuses are not as set:\n  ${problems.join('\n  ')}`);
}

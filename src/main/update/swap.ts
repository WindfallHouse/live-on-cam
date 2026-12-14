// The helper that replaces the app after it quits, and puts the old one back if the new one does not start.
// This file only builds the shell text and the paths (pure, so tests can run the script on a temp folder with
// stand-in commands). The Mac-only parts that call it are in install.ts.

/** Single-quotes a value for /bin/sh. */
export function shq(s: string): string { return `'${s.replace(/'/g, `'\\''`)}'`; }

export interface SwapPlan {
  /** The running app's process id; the script waits until it is gone. */
  pid: number;
  /** The installed app, for example /Applications/Live & On Cam.app. */
  appPath: string;
  /** The verified new app, already copied next to the installed one (same folder, so the swap is a rename). */
  newPath: string;
  /** Where the old app waits until the new one has started. */
  oldPath: string;
  /** The new app writes "starting <version> <pid>" here as soon as it runs, then "ready <version> <pid>" once its window has loaded. */
  startedFile: string;
  /** The script writes "ok <version>", "rolled-back <version>" or "failed: <why>" here for the next start to read. */
  resultFile: string;
  version: string;
  /** Seconds to wait for the new app to say it is running (the first marker). */
  startWaitSeconds: number;
  /** Seconds, once it is running, to wait for it to be ready (window loaded) while its process stays alive. Default 600. */
  readyWaitSeconds?: number;
  /** Seconds to wait for the old app to quit. */
  quitWaitSeconds: number;
  /** Optional: a copy of the data file made just before the swap, and where it goes back if the update is rolled back (the new version may have changed the data's format). */
  restoreFrom?: string;
  restoreTo?: string;
  /** Commands, replaceable in tests. */
  openCmd?: string;
  pidsCmd?: string; // prints the process ids of the app running from "$APP" (one per line); used only when the marker has no pid
}

export function swapScript(p: SwapPlan): string {
  const open = p.openCmd ?? '/usr/bin/open';
  const pids = p.pidsCmd ?? `/bin/ps -axo pid=,command= | /usr/bin/awk -v p="$APP/Contents/MacOS" '{ c = $0; sub(/^ *[0-9]+ +/, "", c); if (index(c, p) == 1) print $1 }'`;
  const readyWait = Math.max(1, p.readyWaitSeconds ?? 600) | 0;
  return `#!/bin/sh
PID=${Number(p.pid) | 0}
APP=${shq(p.appPath)}
NEW=${shq(p.newPath)}
OLD=${shq(p.oldPath)}
STARTED=${shq(p.startedFile)}
RESULT=${shq(p.resultFile)}
VER=${shq(p.version)}
BAD="$NEW.bad"

fail() { echo "failed: $1" > "$RESULT"; }
# Stops one process for good (a plain quit would let it save over the restored data) and waits until it is gone.
killpid() {
  case "$1" in ''|*[!0-9]*|0|1) return 0;; esac
  kill -9 "$1" 2>/dev/null
  k=0
  while kill -0 "$1" 2>/dev/null && [ "$k" -lt 20 ]; do k=$((k + 1)); sleep 0.5; done
}
# Puts the old app back. Never moves a folder onto an existing one (that would nest it inside).
# Whatever goes wrong, the old app is left where the message says, and the hidden copy is not deleted.
rollback() {
  set -- $(cat "$STARTED" 2>/dev/null)
  if [ "\${2:-}" = "$VER" ] && [ -n "\${3:-}" ]; then
    killpid "$3"
  else
    for q in $(${pids}); do killpid "$q"; done
  fi
  sleep 1
  NODATA=0
  ${p.restoreFrom && p.restoreTo ? `if [ -f ${shq(p.restoreFrom)} ]; then { cp ${shq(p.restoreFrom)} ${shq(p.restoreTo + '.restoring')} && mv ${shq(p.restoreTo + '.restoring')} ${shq(p.restoreTo)}; } || NODATA=1; fi` : ':'}
  rm -rf "$BAD"
  if [ -e "$APP" ]; then
    if ! mv "$APP" "$BAD"; then fail "the new app could not be removed; the old app is kept at $OLD"; return 1; fi
    rm -rf "$BAD"
  fi
  if [ -e "$APP" ]; then fail "the new app could not be removed; the old app is kept at $OLD"; return 1; fi
  if mv "$OLD" "$APP"; then
    if [ "$NODATA" = 1 ]; then fail "the old app was put back, but your data could not be restored; a copy is in the app's data folder (update-before.lcdb)"; else echo "rolled-back $VER" > "$RESULT"; fi
    ${open} "$APP"
  else
    fail "the old app could not be put back; it is kept at $OLD"
  fi
  return 1
}

i=0
while kill -0 "$PID" 2>/dev/null; do
  i=$((i + 1))
  if [ "$i" -gt ${Math.max(1, p.quitWaitSeconds * 2) | 0} ]; then
    fail "the app did not quit"; rm -rf "$NEW"; ${open} "$APP"; exit 1
  fi
  sleep 0.5
done

rm -rf "$OLD"
if [ -e "$OLD" ]; then fail "an earlier leftover could not be removed"; rm -rf "$NEW"; ${open} "$APP"; exit 1; fi
if ! mv "$APP" "$OLD"; then
  fail "the old app could not be moved"; rm -rf "$NEW"; ${open} "$APP"; exit 1
fi
if [ -e "$APP" ] || ! mv "$NEW" "$APP"; then
  if [ ! -e "$APP/Contents" ] && [ -e "$OLD/Contents" ]; then rm -rf "$APP"; mv "$OLD" "$APP"; fi
  if [ -e "$APP/Contents" ]; then fail "the new app could not be put in place"; ${open} "$APP"; else fail "the new app could not be put in place; the old app is kept at $OLD"; fi
  exit 1
fi

rm -f "$STARTED"
${open} "$APP"

# The new app writes "starting <version> <pid>" as soon as it runs and "ready <version> <pid>" once its window has loaded.
# Waiting for "starting" is short. After that the helper waits as long as the new app is alive (a Keychain password
# prompt can take a person a while) and rolls back only if it exits or never gets ready.
i=0
while [ "$i" -lt ${Math.max(1, p.startWaitSeconds) | 0} ]; do
  set -- $(cat "$STARTED" 2>/dev/null)
  [ "\${2:-}" = "$VER" ] && break
  i=$((i + 1))
  sleep 1
done
j=0
while [ "$j" -lt ${readyWait} ]; do
  set -- $(cat "$STARTED" 2>/dev/null)
  if [ "$#" -eq 0 ] && [ -e "$STARTED" ]; then j=$((j + 1)); sleep 1; continue; fi # empty: being written, read it again
  if [ "\${2:-}" = "$VER" ]; then
    if [ "\${1:-}" = ready ]; then echo "ok $VER" > "$RESULT"; rm -rf "$OLD"; exit 0; fi
    if [ -n "\${3:-}" ] && ! kill -0 "$3" 2>/dev/null; then break; fi
  elif [ "$j" -ge ${Math.max(1, p.startWaitSeconds) | 0} ]; then break; fi
  j=$((j + 1))
  sleep 1
done
rollback
exit 1
`;
}

export type UpdateResult = { kind: 'ok'; version: string } | { kind: 'rolled-back'; version: string } | { kind: 'failed'; why: string };

export function parseResult(text: string): UpdateResult | null {
  const t = text.trim();
  let m = /^ok (\S+)$/.exec(t);
  if (m) return { kind: 'ok', version: m[1]! };
  m = /^rolled-back (\S+)$/.exec(t);
  if (m) return { kind: 'rolled-back', version: m[1]! };
  m = /^failed: (.{1,400})$/.exec(t);
  if (m) return { kind: 'failed', why: m[1]! };
  return null;
}

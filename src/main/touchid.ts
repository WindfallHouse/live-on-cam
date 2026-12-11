// Touch ID to open the app. This is a gate in front of the window: the data key itself still comes from the Keychain
// (binding the key to Touch ID needs a native module, which the project rules out). It keeps someone at your unlocked
// Mac from opening the app; it is not protection against someone who can already read your files and Keychain.
import { app, systemPreferences } from 'electron';

/** Development only (never the installed app): LCC_FAKE_TOUCH_ID=ok | fail | none stands in for the sensor. */
function fake(): string | undefined {
  return app.isPackaged ? undefined : process.env.LCC_FAKE_TOUCH_ID;
}

let cached: { at: number; value: boolean } | null = null;

/** Whether Touch ID can be asked for right now (a sensor exists, a finger is enrolled, the lid is open). */
export function touchIdAvailable(now = Date.now()): boolean {
  const f = fake();
  if (f) return f !== 'none';
  if (process.platform !== 'darwin') return false;
  if (cached && now - cached.at < 30_000) return cached.value;
  let value = false;
  try { value = systemPreferences.canPromptTouchID(); } catch { value = false; }
  cached = { at: now, value };
  return value;
}

let inFlight: Promise<{ ok: true } | { ok: false; error: string }> | null = null;

/** Shows the system Touch ID prompt. One at a time: a second call while one is showing gets the same answer. */
export function promptTouchId(reason: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const f = fake();
    if (f === 'ok') return { ok: true as const };
    if (f === 'fail') return { ok: false as const, error: 'Touch ID did not confirm it is you.' };
    cached = null;
    if (!touchIdAvailable()) {
      return { ok: false as const, error: 'Touch ID is not available right now. If the lid is closed, open it, or use your recovery key.' };
    }
    try {
      await systemPreferences.promptTouchID(reason);
      return { ok: true as const };
    } catch {
      return { ok: false as const, error: 'Touch ID did not confirm it is you.' };
    }
  })().finally(() => { inFlight = null; });
  return inFlight;
}

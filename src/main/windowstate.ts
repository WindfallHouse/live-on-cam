// Remembers the window's size and position between launches, in a small file in the data folder.
import { readFileSync, writeFileSync } from 'node:fs';

export interface WindowState {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
}

export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** True when enough of the window would be on one of the screens to grab it (a display may have been unplugged). */
export function isVisible(state: Area, screens: Area[]): boolean {
  return screens.some((s) => {
    const w = Math.min(state.x + state.width, s.x + s.width) - Math.max(state.x, s.x);
    const h = Math.min(state.y + state.height, s.y + s.height) - Math.max(state.y, s.y);
    return w >= 120 && h >= 60;
  });
}

export function loadWindowState(file: string, screens: Area[], min: { width: number; height: number }): WindowState | null {
  try {
    const s = JSON.parse(readFileSync(file, 'utf8')) as Partial<WindowState>;
    const nums = [s.x, s.y, s.width, s.height];
    if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
    const state: WindowState = {
      x: Math.round(s.x!), y: Math.round(s.y!),
      width: Math.max(min.width, Math.round(s.width!)), height: Math.max(min.height, Math.round(s.height!)),
      maximized: s.maximized === true,
    };
    return isVisible(state, screens) ? state : null;
  } catch {
    return null;
  }
}

export function saveWindowState(file: string, state: WindowState): void {
  try {
    writeFileSync(file, JSON.stringify(state));
  } catch {
    // losing the window position is not worth an error
  }
}

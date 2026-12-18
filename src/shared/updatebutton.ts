import type { UpdateView } from './types.ts';

/** What the Settings > Updates button says and does: offer the install when a newer version is known and this copy can replace itself, otherwise check. */
export function updateButton(u: Pick<UpdateView, 'available' | 'canInstall' | 'busy'>): { label: string; action: 'checkUpdates' | 'installUpdate'; disabled: boolean } {
  if (u.available && u.canInstall) return { label: `Update to ${u.available.version}`, action: 'installUpdate', disabled: u.busy };
  return { label: 'Check now', action: 'checkUpdates', disabled: u.busy };
}

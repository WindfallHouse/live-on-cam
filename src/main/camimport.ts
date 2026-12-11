import type { RoomStore } from './db.ts';
import { parseCamLine, type ParsedCam } from './urls.ts';

export interface CamImportOutcome {
  added: number;
  alreadyThere: number;
  favorites: number;
  unrecognised: string[];
  addedIds: number[];
}

/** Reads a cam list's text and puts it in the list: new cams are added, favorites are turned on (never off). */
export function importCamText(store: Pick<RoomStore, 'add' | 'markFavorites'>, text: string, now: number): CamImportOutcome {
  const parsed: ParsedCam[] = [];
  const unrecognised: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const room = parseCamLine(line);
    if (room) parsed.push(room);
    else if (/https?:\/\/|\.com\//i.test(line) && !line.trim().startsWith('#')) unrecognised.push(line.trim().slice(0, 120));
  }
  const { added, alreadyThere, addedIds } = store.add(parsed, now);
  const favorites = store.markFavorites(parsed.filter((c) => c.favorite));
  return { added, alreadyThere, favorites, unrecognised, addedIds };
}

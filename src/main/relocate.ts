// Moving the data to another folder: the saved file is written there first, read back and proven, and only then
// does the app start pointing at it. The old copy is left where it was.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_DISPLAY_NAME } from '../shared/appname.ts';
import { ENC_FILE, folderProblem, writeLocation } from './datafolder.ts';
import { RoomStore } from './db.ts';
import { setAside } from './storage.ts';
import { decrypt, writeAtomic } from './vault.ts';

export interface MoveOptions {
  /** The fixed app folder, where the pointer to the data folder is kept. */
  appDir: string;
  /** The folder the data is in now. */
  from: string;
  /** The folder to move it to. */
  dest: string;
  /** The current data, encrypted (what the app saves). */
  encrypted: Buffer;
  key: Buffer;
  /** Put data already in `dest` aside (never deleted) before writing. */
  replaceExisting: boolean;
  now: number;
}

export interface MoveResult {
  /** The name the existing data in `dest` was put aside under, or null. */
  movedAside: string | null;
}

/** Throws, with nothing pointing at `dest` yet, if anything fails. */
export function moveData(o: MoveOptions): MoveResult {
  mkdirSync(o.dest, { recursive: true });
  const problem = folderProblem(o.dest);
  if (problem) throw new Error(`Cannot use that folder. ${problem}`);
  const movedAside = o.replaceExisting ? setAside(o.dest, o.now) : null;
  const file = join(o.dest, ENC_FILE);
  writeAtomic(file, o.encrypted);
  // Read it back and open it before anything is changed: a bad copy must never become the data folder.
  const back = decrypt(readFileSync(file), o.key);
  new RoomStore(back).close();
  try { writeFileSync(join(o.dest, '.metadata_never_index'), ''); } catch { /* not critical */ }
  writeLocation(o.appDir, o.dest === o.appDir ? null : o.dest);
  if (o.from !== o.dest) {
    rmSync(join(o.dest, 'MOVED.txt'), { force: true });
    try {
      writeFileSync(join(o.from, 'MOVED.txt'), `${APP_DISPLAY_NAME} now keeps its data in:\n${o.dest}\n\nThis folder holds an old copy. The app offers to move it to the Trash after it restarts. If you kept it, you can delete the .lcdb files here once the app shows your cams.\n`);
    } catch { /* the note is a courtesy only */ }
  }
  return { movedAside };
}

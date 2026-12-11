// The notice shown when a room comes back to Live Now: from Inactive (any room),
// or from Private & Password to public (only rooms with the bell on, so it stays quiet for the rest).
export type ReturnKind = 'archive' | 'public';
export interface BackOnline { name: string; from: string; kind: ReturnKind }

export const SECTION_NAME: Record<string, string> = {
  inactive: 'Inactive', private: 'Private & Password', password: 'Private & Password',
};

/** What kind of return a status change is, or null when it is not one. */
export function returnKind(before: string | undefined, now: string, bell: boolean): ReturnKind | null {
  if (now !== 'live') return null;
  if (before === 'inactive') return 'archive';
  if (bell && (before === 'private' || before === 'password')) return 'public';
  return null;
}

export function backOnlineNotice(list: BackOnline[]): { title: string; sub: string } | null {
  const first = list[0];
  if (!first) return null;
  if (list.length === 1) {
    return {
      title: first.kind === 'public' ? `Now public: ${first.name}` : `Back online: ${first.name}`,
      sub: `Moved from ${first.from} to Live Now`,
    };
  }
  const names = list.slice(0, 2).map((r) => r.name).join(', ');
  const more = list.length > 2 ? ` and ${list.length - 2} more` : '';
  const same = list.every((r) => r.kind === first.kind);
  const what = !same ? 'live again' : first.kind === 'public' ? 'now public' : 'back online';
  return { title: `${list.length} cams are ${what}`, sub: `${names}${more}. Moved to Live Now` };
}

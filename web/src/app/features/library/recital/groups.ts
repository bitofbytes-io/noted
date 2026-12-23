import { PieceSummary, LibrarySort } from '../../../core/models';
import { fold } from '../../../core/search';
import { composerSurname } from '../library.utils';
import { calendarDay } from './readiness';

export interface Group {
  key: string;
  heading: string;
  letter: string;
  pieces: PieceSummary[];
}

function period(played: string | null, today: number) {
  if (!played) return 'Never played';
  const age = today - calendarDay(new Date(played));
  if (age <= 7) return 'This week';
  if (age <= 31) return 'This month';
  if (age <= 92) return 'Last three months';
  return age <= 366 ? 'This year' : 'Over a year ago';
}

// Insertion order preserves each composer's first (best-ranked) match.
export function groupPieces(pieces: PieceSummary[], sort: LibrarySort, today: number): Group[] {
  const groups = new Map<string, Group>();
  for (const piece of pieces) {
    const composer = sort === 'composer';
    const initial =
      fold(composer ? composerSurname(piece.composer) : piece.title)
        .charAt(0)
        .toUpperCase() || '#';
    const key = composer
      ? piece.composer
      : sort === 'title'
        ? initial
        : period(piece.lastPlayedAt, today);
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        heading: key || 'Composer unknown',
        letter: sort === 'recent' ? '' : initial,
        pieces: [],
      };
      groups.set(key, group);
    }
    group.pieces.push(piece);
  }
  return [...groups.values()];
}

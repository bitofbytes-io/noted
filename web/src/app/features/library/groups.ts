import { PieceSummary } from '../../core/models';
import { fold } from '../../core/search';
import { composerSurname, matchParts } from './library.utils';

export interface Group {
  key: string;
  heading: string;
  letter: string;
  pieces: PieceSummary[];
}

// Ambiguity depends on the entire library, even when only one spelling is visible.
export function composerNames(pieces: PieceSummary[]): Map<string, string> {
  const names = new Map<string, string>();
  const first = new Map<string, string>();
  for (const { composer } of pieces) {
    if (names.has(composer)) continue;
    const surname = composerSurname(composer);
    if (!surname) {
      names.set(composer, composer || 'Composer unknown');
      continue;
    }
    const key = fold(surname);
    const other = first.get(key);
    if (other !== undefined) {
      names.set(other, other);
      names.set(composer, composer);
    } else {
      first.set(key, composer);
      names.set(composer, surname);
    }
  }
  return names;
}

function heading(composer: string, shortName: string, query: string) {
  if (!query || !composer || composer === shortName) return shortName;
  const at = composer.lastIndexOf(shortName);
  const rest = composer.slice(0, at) + ' ' + composer.slice(at + shortName.length);
  return matchParts(rest, query).some((part) => part.mark) ? composer : shortName;
}

// Insertion order preserves each composer's first (best-ranked) match.
export function groupPieces(
  pieces: PieceSummary[],
  names: Map<string, string>,
  query: string,
): Group[] {
  const groups = new Map<string, Group>();
  for (const piece of pieces) {
    const key = piece.composer;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        heading: heading(key, names.get(key)!, query),
        letter: fold(composerSurname(key)).charAt(0).toUpperCase() || '#',
        pieces: [],
      };
      groups.set(key, group);
    }
    group.pieces.push(piece);
  }
  return [...groups.values()];
}

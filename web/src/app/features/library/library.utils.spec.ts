import { testPiece } from './piece-testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import vectors from '../../../../../testdata/composer-surname-vectors.json';
import { Piece, PieceSummary } from '../../core/models';
import { convertToParamMap } from '@angular/router';
import {
  LibraryView,
  composerSurname,
  filterAndSort,
  matchParts,
  formatDay,
  lastUsedText,
  listeningUrlError,
  paramsOfView,
  viewFromParams,
} from './library.utils';

// The API's composerSurname reads the same vectors (internal/app/composer_sort_test.go).
describe('composerSurname', () => {
  it('has vectors', () => {
    expect(vectors.length).toBeGreaterThan(0);
  });

  for (const { composer, surname } of vectors) {
    it(`files ${JSON.stringify(composer)} under ${JSON.stringify(surname)}`, () => {
      expect(composerSurname(composer)).toBe(surname);
    });
  }
});

function summary(fields: Partial<Piece> & Pick<Piece, 'title'>): PieceSummary {
  return testPiece({
    id: fields.title,
    pdf: { pageCount: 1, contentUrl: '' } as Piece['pdf'],
    ...fields,
  });
}

const titles = (pieces: PieceSummary[]) => pieces.map((piece) => piece.title);
const view = (fields: Partial<LibraryView>): LibraryView => ({
  query: '',
  filter: 'all',
  ...fields,
});

describe('filterAndSort', () => {
  it('orders by composer surname like the API, keeping title order within a composer', () => {
    const pieces = [
      summary({ title: 'Arabesque No. 1', composer: 'Claude Debussy' }),
      summary({ title: 'Clair de lune', composer: 'Claude Debussy' }),
      summary({ title: 'Exercise' }),
      summary({ title: 'Goldberg Variations', composer: 'Johann Sebastian Bach' }),
      summary({ title: 'Humoresque', composer: 'antonín dvořák' }),
      summary({ title: 'Maple Leaf Rag', composer: 'Scott Joplin' }),
      summary({ title: 'Nocturne Op. 9 No. 2', composer: 'Frédéric Chopin' }),
      summary({ title: 'Prelude in C major', composer: 'Bach, Johann Sebastian' }),
      summary({ title: 'Solfeggietto', composer: 'C. P. E. Bach' }),
      summary({ title: 'Ännchen', composer: 'Émile Waldteufel' }),
    ].reverse();
    // The same order as TestSortByComposer in internal/app/composer_sort_test.go.
    expect(titles(filterAndSort(pieces, view({})))).toEqual([
      'Prelude in C major',
      'Solfeggietto',
      'Goldberg Variations',
      'Nocturne Op. 9 No. 2',
      'Arabesque No. 1',
      'Clair de lune',
      'Humoresque',
      'Maple Leaf Rag',
      'Ännchen',
      'Exercise',
    ]);
  });

  it('includes every status, including when filtering favorites', () => {
    const pieces = [
      summary({ title: 'Ballade', status: 'shelved', favorite: true }),
      summary({ title: 'Adagio', status: 'learning' }),
    ];
    expect(titles(filterAndSort(pieces, view({})))).toEqual(['Adagio', 'Ballade']);
    expect(titles(filterAndSort(pieces, view({ filter: 'favorites' })))).toEqual(['Ballade']);
  });

  it('requires every folded word, and ranks a title prefix, then word starts, then the rest', () => {
    const pieces = [
      summary({ title: 'Humoresque', composer: 'Antonín Dvořák', aliases: 'Op. 101' }),
      summary({ title: 'Pavane', composer: 'Gabriel Fauré', notes: 'Slow and singing' }),
      summary({ title: 'Ballade No. 1', composer: 'Frédéric Chopin' }),
      summary({ title: 'Ballade No. 4', composer: 'Frédéric Chopin' }),
      summary({ title: 'Valse', composer: 'Frédéric Chopin', aliases: 'Minute Waltz' }),
      summary({ title: 'Allegro', composer: 'Carl Ballard' }),
      summary({ title: 'Fireball', composer: 'Someone' }),
    ];
    const found = (query: string) => titles(filterAndSort(pieces, view({ query })));
    expect(found('DVOŘÁK')).toEqual(['Humoresque']);
    expect(found('op 101')).toEqual(['Humoresque']);
    expect(found('faure singing')).toEqual(['Pavane']);
    expect(found('chopin ballade 4')).toEqual(['Ballade No. 4']);
    expect(found('waltz chopin')).toEqual(['Valse']);
    expect(found('chopin sonata')).toEqual([]);
    // Title prefix, then a word start (Ballard), then inside a word (Fireball).
    expect(found('ball')).toEqual(['Ballade No. 1', 'Ballade No. 4', 'Allegro', 'Fireball']);
  });

  it('ranks a whole term above a title prefix', () => {
    const pieces = ['Nocturne', 'Prelude Op. 28 No. 4', 'Gymnopédie No. 1'].map((title) =>
      summary({ title }),
    );
    expect(titles(filterAndSort(pieces, view({ query: 'no' })))).toEqual([
      'Gymnopédie No. 1',
      'Prelude Op. 28 No. 4',
      'Nocturne',
    ]);
  });

  it('matches catalogue numbers and keys however either side wrote them', () => {
    const pieces = [
      summary({ title: 'Prelude Op.28/4', composer: 'Frédéric Chopin' }),
      summary({ title: 'Prelude and Fugue in C, BWV 846', composer: 'J. S. Bach' }),
      summary({ title: 'Sonata facile KV545', composer: 'Mozart' }),
      summary({ title: 'Fantaisie-Impromptu', composer: 'Chopin', aliases: 'cis-Moll' }),
      summary({ title: 'Nocturne in C♯ minor', composer: 'Frédéric Chopin' }),
    ];
    const found = (query: string) => titles(filterAndSort(pieces, view({ query })));
    expect(found('op 28 no 4')).toEqual(['Prelude Op.28/4']);
    expect(found('op28/4')).toEqual(['Prelude Op.28/4']);
    expect(found('bwv846')).toEqual(['Prelude and Fugue in C, BWV 846']);
    expect(found('K. 545')).toEqual(['Sonata facile KV545']);
    expect(found('c# minor')).toEqual(['Fantaisie-Impromptu', 'Nocturne in C♯ minor']);
    expect(found('cis-moll')).toEqual(['Fantaisie-Impromptu', 'Nocturne in C♯ minor']);
    // Typing the number a digit at a time keeps the piece in view.
    expect(found('bwv 84')).toEqual(['Prelude and Fugue in C, BWV 846']);
  });

  it('keeps a year after an opus in view while it is typed', () => {
    const pieces = [summary({ title: 'Études, Op. 10 (1833)', composer: 'Frédéric Chopin' })];
    for (const query of ['op 10 1', 'op 10 18', 'op 10 183', 'op 10 1833']) {
      expect(titles(filterAndSort(pieces, view({ query })))).toEqual(['Études, Op. 10 (1833)']);
    }
  });

  it('ranks a title that starts with the search as typed first', () => {
    const pieces = [
      summary({ title: 'Allegro', aliases: 'Opus 28' }),
      summary({ title: 'Opus 28' }),
      summary({ title: 'Ballade', aliases: 'cis-Moll' }),
      summary({ title: 'cis-Moll Prelude' }),
    ];
    const found = (query: string) => titles(filterAndSort(pieces, view({ query })));
    expect(found('opus')).toEqual(['Opus 28', 'Allegro']);
    expect(found('cis')).toEqual(['cis-Moll Prelude', 'Ballade']);
    // The search terms still rank a title start: "op28" begins "Opus 28".
    expect(found('op28')).toEqual(['Opus 28', 'Allegro']);
  });

  it('ranks a title that starts with the same opus part however it is written', () => {
    const pieces = [
      summary({ title: 'Allegro', aliases: 'Op. 28 No. 4' }),
      summary({ title: 'Op.28/4 Prelude' }),
      summary({ title: 'Op. 28 No. 4 in E minor' }),
    ];
    const found = (query: string) => titles(filterAndSort(pieces, view({ query })));
    expect(found('op 28 no 4')).toEqual(['Op. 28 No. 4 in E minor', 'Op.28/4 Prelude', 'Allegro']);
    expect(found('op28/4')).toEqual(['Op. 28 No. 4 in E minor', 'Op.28/4 Prelude', 'Allegro']);
  });

  it('folds a saved piece into the same search text as the server', () => {
    expect(
      summary({
        title: 'Nocturne in C♯ minor',
        composer: 'Frédéric Chopin',
        aliases: 'Lento con gran espressione',
        notes: 'Op. posth.',
      }).searchText,
    ).toBe(
      'nocturne in c sharp minor frederic chopin lento con gran espressione op posth csharpminor',
    );
  });
});

describe('whole catalogue ranking', () => {
  it('puts op10 before op101/106 while preserving composer order in ties', () => {
    const pieces = [
      summary({ title: 'Op. 101', composer: 'Bach' }),
      summary({ title: 'Op. 106', composer: 'Chopin' }),
      summary({ title: 'Z study', composer: 'Bach', opus: 'Op. 10', favorite: true }),
      summary({ title: 'A study', composer: 'Chopin', opus: 'Op. 10', favorite: true }),
    ];
    expect(titles(filterAndSort(pieces, view({ query: 'op10' })))).toEqual([
      'Z study',
      'A study',
      'Op. 101',
      'Op. 106',
    ]);
    expect(titles(filterAndSort(pieces, view({ query: 'op10 ba' })))).toEqual([
      'Z study',
      'Op. 101',
    ]);
    expect(titles(filterAndSort(pieces, view({ query: 'op10', filter: 'favorites' })))).toEqual([
      'Z study',
      'A study',
    ]);
  });
  it('uses separate fields after a save and excludes the wrong key', () => {
    const pieces = [
      summary({ title: 'F♯ minor', composer: 'Chopin' }),
      summary({ title: 'Etude', musicKey: 'C♯ minor' }),
      summary({ title: 'Op.', notes: '10' }),
    ];
    expect(titles(filterAndSort(pieces, view({ query: 'c# minor' })))).toEqual(['Etude']);
    expect(titles(filterAndSort(pieces, view({ query: 'op10' })))).toEqual([]);
  });
});

describe('matchParts', () => {
  /** The text with each marked run in brackets. */
  const marked = (text: string, query: string) =>
    matchParts(text, query)
      .map((part) => (part.mark ? `[${part.text}]` : part.text))
      .join('');

  it('marks nothing without a search, or where nothing matches', () => {
    expect(matchParts('Humoresque', '')).toEqual([{ text: 'Humoresque', mark: false }]);
    expect(marked('Humoresque', '  …  ')).toBe('Humoresque');
    expect(marked('Humoresque', 'chopin')).toBe('Humoresque');
  });

  it('marks the text as written where its fold matches', () => {
    expect(marked('Antonín Dvořák', 'dvor')).toBe('Antonín [Dvoř]ák');
    expect(marked('Antonín Dvořák', 'ANTONIN dvorak')).toBe('[Antonín] [Dvořák]');
    // Letters that fold to two, and combining marks, keep their place.
    expect(marked('Straße', 'strass')).toBe('[Straß]e');
    expect(marked('Café Music', 'cafe')).toBe('[Café] Music');
    expect(marked('Nocturne in C♯ minor', 'c# minor')).toBe('Nocturne in [C♯ minor]');
    expect(marked('Nocturne in C♯ minor', 'c#')).toBe('Nocturne in [C♯] minor');
  });

  it('marks a word where it starts a word, else where it first appears', () => {
    expect(marked('Nocturne No. 2', 'no')).toBe('[No]cturne [No]. 2');
    expect(marked('Humoresque', 'res')).toBe('Humo[res]que');
    // A letter alone is marked only as a word of its own.
    expect(marked('Prelude in C major', 'c')).toBe('Prelude in [C] major');
    expect(marked('Chopin', 'c')).toBe('Chopin');
  });

  it('marks catalogue numbers and keys in the same terms the search uses', () => {
    expect(marked('Sonata in C major, K. 545', 'k545')).toBe('Sonata in C major, [K. 545]');
    expect(marked('Sonata KV 545', 'k545')).toBe('Sonata [KV 545]');
    expect(marked('Prelude and Fugue BWV 846', 'bwv846')).toBe('Prelude and Fugue [BWV 846]');
    expect(marked('Prelude Op. 28 No. 4', 'op28 no4')).toBe('Prelude [Op. 28] [No. 4]');
    expect(marked('Prelude Op. 28/4', 'no4')).toBe('Prelude Op. 28/[4]');
    expect(marked('n° 4', 'no4')).toBe('[n° 4]');
    expect(marked('cis-Moll', 'cis-moll')).toBe('[cis-Moll]');
    expect(marked('Nocturne in C♯ minor', 'cis-moll')).toBe('Nocturne in [C♯ minor]');
    expect(marked('Ballade in C# minor', 'cis-moll')).toBe('Ballade in [C# minor]');
  });
});

describe('the library address', () => {
  it('round trips the query and favorites and ignores obsolete options', () => {
    const params = { q: 'c#', show: 'favorites' };
    expect(paramsOfView(viewFromParams(convertToParamMap({ ...params, sort: 'recent' })))).toEqual(
      params,
    );
    expect(paramsOfView(viewFromParams(convertToParamMap({ show: 'learning' })))).toEqual({});
  });
});

describe('lastUsedText', () => {
  afterEach(() => vi.useRealTimers());

  it('names the day of last use', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 3, 0, 30));
    expect(lastUsedText(null)).toBe('never');
    expect(lastUsedText(new Date(2026, 9, 3, 0, 5).toISOString())).toBe('today');
    expect(lastUsedText(new Date(2026, 9, 2, 23, 59).toISOString())).toBe('yesterday');
    const older = new Date(2026, 8, 28, 12).toISOString();
    expect(lastUsedText(older)).toBe('28 Sep 2026');
    expect(formatDay(older)).toBe('28 Sep 2026');
  });
});

describe('listeningUrlError', () => {
  it('accepts empty and absolute HTTP(S) listening URLs', () => {
    expect(listeningUrlError('')).toBe('');
    expect(listeningUrlError('  https://www.youtube.com/watch?v=example  ')).toBe('');
  });

  it('rejects malformed and non-HTTP(S) listening URLs with a clear message', () => {
    expect(listeningUrlError('youtube.com/watch?v=example')).toBe(
      'listening URL must be an http or https URL',
    );
    expect(listeningUrlError('file:///tmp/recording.mp3')).toBe(
      'listening URL must be an http or https URL',
    );
  });
});

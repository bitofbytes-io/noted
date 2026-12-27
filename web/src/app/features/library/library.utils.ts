import {
  catalogueTerms,
  exactTermRank,
  fold,
  foldWithOffsets,
  matchesSearchTerm,
  searchIndex,
  searchTermSpans,
  searchTerms,
} from '../../core/search';
import { LibraryFilter, Piece, PieceSummary } from '../../core/models';

export interface LibraryView {
  query: string;
  filter: LibraryFilter;
}

/**
 * The pieces the library shows, in order. Every search term of the search must
 * appear in a piece's search text, as on the server. While searching, a title
 * that starts with the search comes first, then pieces where every word starts
 * a word, then the rest, each group in composer order.
 */
export function filterAndSort(pieces: readonly PieceSummary[], view: LibraryView): PieceSummary[] {
  const words = searchTerms(view.query);
  const query = words.join(' ');
  const shown = pieces.filter(
    (piece) =>
      (view.filter === 'all' || piece.favorite) &&
      words.every((word) => matchesSearchTerm(piece.searchText, word)),
  );
  const order = (a: PieceSummary, b: PieceSummary) =>
    composerOrder(a.composer, b.composer) || titleOrder(a, b);
  if (!words.length) return shown.sort(order);
  const prefix: TitlePrefix = {
    folded: fold(view.query),
    terms: query,
    parts: catalogueTerms(view.query, true).join(' '),
  };
  return shown
    .map((piece) => ({
      piece,
      exact: exactTermRank(piece.searchText, words),
      match: matchRank(piece, prefix, words),
    }))
    .sort((a, b) => a.exact - b.exact || a.match - b.match || order(a.piece, b.piece))
    .map(({ piece }) => piece);
}

export type LibraryParams = { q?: string; show?: 'favorites' };

export function viewFromParams(params: { get(name: string): string | null }): LibraryView {
  return {
    query: params.get('q') ?? '',
    filter: params.get('show') === 'favorites' ? 'favorites' : 'all',
  };
}

export function paramsOfView(view: LibraryView): LibraryParams {
  const params: LibraryParams = {};
  if (view.query) params.q = view.query;
  if (view.filter === 'favorites') params.show = view.filter;
  return params;
}

/** A run of a row's text, marked where it matches the search. */
export interface MatchPart {
  text: string;
  mark: boolean;
}

/**
 * A row's text split where it matches the search, using the same terms as the
 * catalogue and key search. "dvor" marks the "Dvoř" of "Dvořák", "k545" the
 * "K. 545", and "cis-moll" the "C♯ minor". Each term is marked wherever it
 * starts a word of the fold, or else where it first appears; a term the fold
 * does not contain, such as a joined catalogue number, is marked on the span
 * that produces it. Nothing is marked without a search.
 */
export function matchParts(text: string, query: string): MatchPart[] {
  const words = searchTerms(query);
  if (!words.length || !text) return [{ text, mark: false }];
  const { folded, starts, ends } = foldWithOffsets(text);
  const ranges: [number, number][] = [];
  const unmatched: string[] = [];
  const isSpace = (at: number) => at < 0 || at >= folded.length || folded[at] === ' ';
  for (const word of words) {
    // A letter alone, such as the "c" of "C major", is marked only as a word of its own.
    const letter = word.length === 1;
    const found: number[] = [];
    for (let at = folded.indexOf(word); at >= 0; at = folded.indexOf(word, at + 1)) {
      if (isSpace(at - 1) && (!letter || isSpace(at + 1))) found.push(at);
    }
    if (!found.length && !letter && folded.includes(word)) found.push(folded.indexOf(word));
    if (!found.length) {
      unmatched.push(word);
      continue;
    }
    for (const at of found) ranges.push([starts[at], ends[at + word.length - 1]]);
  }
  if (unmatched.length) {
    for (const span of searchTermSpans(text)) {
      if (unmatched.includes(span.term)) ranges.push([span.start, span.end]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const parts: MatchPart[] = [];
  let shown = 0;
  for (const [start, end] of ranges) {
    if (end <= shown) continue;
    const from = Math.max(start, shown);
    if (from > shown) parts.push({ text: text.slice(shown, from), mark: false });
    const last = parts[parts.length - 1];
    if (last?.mark && from === shown) last.text += text.slice(from, end);
    else parts.push({ text: text.slice(from, end), mark: true });
    shown = end;
  }
  if (shown < text.length) parts.push({ text: text.slice(shown), mark: false });
  return parts;
}

/** The search in each form a title may start with it. */
interface TitlePrefix {
  /** As typed: "opus" before "Opus 28", "cis" before "cis-Moll". */
  folded: string;
  /** Its search terms: "op28" before "Op. 28". */
  terms: string;
  /** Its catalogue terms with opus parts: "op28/4" before "Op. 28 No. 4". */
  parts: string;
}

function matchRank(piece: PieceSummary, prefix: TitlePrefix, words: string[]): number {
  if (
    fold(piece.title).startsWith(prefix.folded) ||
    searchTerms(piece.title).join(' ').startsWith(prefix.terms) ||
    catalogueTerms(piece.title, true).join(' ').startsWith(prefix.parts)
  ) {
    return 0;
  }
  const text = ` ${piece.searchText}`;
  return words.every((word) => text.includes(` ${word}`)) ? 1 : 2;
}

/** The server's loose collation: case, accents and width are ignored. */
const collator = new Intl.Collator('und', { sensitivity: 'base', numeric: true });

function titleOrder(a: PieceSummary, b: PieceSummary): number {
  return (
    collator.compare(a.title, b.title) ||
    collator.compare(a.composer, b.composer) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/**
 * By composer surname, then the composer's full name, so C. P. E. Bach and
 * J. S. Bach stay apart; pieces without a composer go last. It is the API's
 * sortByComposer (internal/app/composer_sort.go).
 */
export function composerOrder(a: string, b: string): number {
  const aSurname = composerSurname(a);
  const bSurname = composerSurname(b);
  if (!aSurname !== !bSurname) return aSurname ? -1 : 1;
  return collator.compare(aSurname, bSurname) || collator.compare(a.trim(), b.trim());
}

/** "(arr. Liszt)" or "[attrib.]" says nothing about whose piece it is. */
const COMPOSER_ASIDES = /\([^)]*\)|\[[^\]]*\]/g;
/** Of "Rodgers & Hammerstein" or "Lennon/McCartney", the first name files the piece. */
const COMPOSER_JOINS = /\s+(?:&|and)\s+|\s*[/;+]\s*/i;
/** Name suffixes that come after a surname, compared without their dot. */
const COMPOSER_SUFFIXES = ['jr', 'sr', 'ii', 'iii', 'iv'];

/**
 * The surname a piece is filed under: the last word of the first composer
 * named, or what comes before a comma ("Bach, J. S."), skipping suffixes such
 * as "Jr." and asides in brackets; empty without a composer. It is the API's
 * composerSurname; both are tested against testdata/composer-surname-vectors.json.
 */
export function composerSurname(composer: string): string {
  let name = composer.replace(COMPOSER_ASIDES, ' ').trim().split(COMPOSER_JOINS)[0];
  const comma = name.indexOf(',');
  if (comma >= 0) {
    if (!isComposerSuffix(name.slice(comma + 1))) {
      // "Bach, Johann Sebastian": the surname comes first.
      const head = words(name.slice(0, comma));
      if (head.length) return head.join(' ');
    } else {
      // "Harry Connick, Jr."
      name = name.slice(0, comma);
    }
  }
  const named = words(name);
  while (named.length > 1 && isComposerSuffix(named[named.length - 1])) named.pop();
  return named.length ? named[named.length - 1].replace(/^[.,]+|[.,]+$/g, '') : '';
}

function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

function isComposerSuffix(word: string): boolean {
  return COMPOSER_SUFFIXES.includes(word.replace(/^[ .,]+|[ .,]+$/g, '').toLowerCase());
}

/** A saved piece as a library row; its search text is the server's index of the same fields. */
export function summaryOf(piece: Piece): PieceSummary {
  return {
    id: piece.id,
    title: piece.title,
    composer: piece.composer,
    aliases: piece.aliases,
    opus: piece.opus,
    musicKey: piece.musicKey,
    favorite: piece.favorite,
    status: piece.status,
    listeningUrl: piece.listeningUrl,
    pdf: piece.pdf && { pageCount: piece.pdf.pageCount, contentUrl: piece.pdf.contentUrl },
    lastPlayedAt: piece.lastPlayedAt,
    createdAt: piece.createdAt,
    searchText: searchIndex(
      piece.title,
      piece.composer,
      piece.aliases,
      piece.notes,
      piece.opus ?? '',
      piece.musicKey ?? '',
    ),
  };
}

export function listeningUrlError(value: string): string {
  const candidate = value.trim();
  if (!candidate) return '';
  if (candidate.length > 2000) return 'listening URL must be at most 2000 characters';
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname) return '';
  } catch {
    // The shared validation message below is more useful than the browser's parser error.
  }
  return 'listening URL must be an http or https URL';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "1 Oct 2026" in the viewer's time zone: the account dialog's date style. */
export function formatDay(iso: string): string {
  const date = new Date(iso);
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** When a shortcut token was last used, by calendar day in the viewer's time zone. */
export function lastUsedText(iso: string | null, now = new Date()): string {
  if (!iso) return 'never';
  const used = new Date(iso);
  const day = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((day(now) - day(used)) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return formatDay(iso);
}

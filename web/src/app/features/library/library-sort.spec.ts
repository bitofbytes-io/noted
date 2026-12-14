import { Observable, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibrarySort, Piece } from '../../core/models';
import { libraryFixture, TestPiece, testPiece } from './library-testing';

describe('LibraryComponent sort and Continue', () => {
  afterEach(() => {
    vi.useRealTimers();
    // Focusing the sort menu leaves a document selection later specs rely on being empty.
    (document.activeElement as HTMLElement | null)?.blur();
    document.getSelection()?.removeAllRanges();
  });

  const NOW = new Date(2026, 9, 18, 20);
  const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
  const row = (id: string, lastPlayedAt: string | null, pdf = true) =>
    testPiece({
      id,
      title: `Piece ${id}`,
      composer: 'Claude Debussy',
      pdf: pdf ? ({ pageCount: 2, contentUrl: `/api/pieces/${id}/pdf` } as Piece['pdf']) : null,
      lastPlayedAt,
    });

  async function setup(
    librarySort: LibrarySort,
    rows: TestPiece[],
    offered: Observable<Piece | null> = of(null),
  ) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const library = await libraryFixture({
      rows,
      preferences: { librarySort },
      api: { continuePiece: vi.fn(() => offered) },
    });
    const { root } = library;
    const sortButton = () => root.querySelector('.sort-menu .menu-button') as HTMLButtonElement;
    const options = () =>
      [...root.querySelectorAll('.sort-menu .menu-options button')] as HTMLElement[];
    const listed = () =>
      [...root.querySelectorAll('.piece-list:not([aria-label]) .piece-row')].map((article) => ({
        title: article.querySelector('h2')?.textContent,
        note: article.querySelector('.piece-note')?.textContent ?? '',
      }));
    const continued = () => root.querySelector('.continue-row h2')?.textContent ?? null;
    return { ...library, sortButton, options, listed, continued };
  }

  it('opens on the remembered sort and remembers a new one from the menu', async () => {
    const { api, render, sortButton, options, listed } = await setup('composer', [
      row('a', null),
      testPiece({ ...row('b', daysAgo(2)), composer: 'Johann Sebastian Bach' }),
    ]);
    expect(listed().map((piece) => piece.title)).toEqual(['Piece b', 'Piece a']);
    expect(sortButton().textContent).toContain('Sort: Composer');

    sortButton().click();
    await render();
    const words = (option: HTMLElement) =>
      [...option.querySelectorAll('.menu-option > *')].map((part) => part.textContent?.trim());
    expect(options().map(words)).toEqual([
      ['Title'],
      ['Composer'],
      ['Recently played'],
      ['Recently added'],
      ['Fresh', 'least recently played first'],
    ]);
    const checked = options().filter((option) => option.getAttribute('aria-checked') === 'true');
    expect(checked.map((option) => option.textContent?.trim())).toEqual(['Composer']);

    options()[4].click();
    await render();
    expect(sortButton().textContent).toContain('Sort: Fresh');
    expect(api.savePreferences).toHaveBeenCalledWith({ librarySort: 'fresh' });
    // Never played first, sorted here without asking the server again.
    expect(listed().map((piece) => piece.title)).toEqual(['Piece a', 'Piece b']);
    expect(api.pieceSummaries).toHaveBeenCalledTimes(1);
  });

  it('shows Played lines only under Recently played and Fresh', async () => {
    const rows = [
      row('a', daysAgo(0)),
      row('b', daysAgo(3)),
      row('c', null),
      row('d', null, false),
    ];
    const { choose, listed } = await setup('title', rows);
    expect(listed().map((piece) => piece.note)).toEqual(['', '', '', 'No PDF yet']);

    await choose('sort', 'Fresh');
    expect(listed().map((piece) => piece.note)).toEqual([
      'Not played yet',
      'Played 15 Oct 2026',
      'Played today',
      'No PDF yet',
    ]);
    await choose('sort', 'Recently played');
    expect(listed().map((piece) => piece.note)).toEqual([
      'Played today',
      'Played 15 Oct 2026',
      'Not played yet',
      'No PDF yet',
    ]);
  });

  it('keeps the chosen order after playing Waltz and only offers Continue under Recently played', async () => {
    const piece = (
      title: string,
      composer: string,
      days: number | null,
      status: Piece['status'] = 'playing',
    ) =>
      testPiece({ ...row(title, days === null ? null : daysAgo(days)), title, composer, status });
    const waltz = piece('Waltz', 'Frédéric Chopin', 0);
    const { root, choose, sortButton, listed, continued } = await setup(
      'title',
      [
        piece('Sonata', 'Ludwig van Beethoven', 2, 'learning'),
        piece('Allegro', 'Johann Nepomuk Hummel', null),
        waltz,
        piece('Prelude', 'Frédéric Chopin', 3),
      ],
      of(waltz),
    );
    expect(root.querySelector('.filter-menu .menu-button')?.textContent).toContain(
      'Learning & Playing',
    );
    for (const [sort, order, resume] of [
      ['Title', ['Allegro', 'Prelude', 'Sonata', 'Waltz'], null],
      ['Composer', ['Sonata', 'Prelude', 'Waltz', 'Allegro'], null],
      ['Fresh', ['Allegro', 'Prelude', 'Sonata', 'Waltz'], null],
      ['Recently played', ['Sonata', 'Prelude', 'Allegro'], 'Waltz'],
    ] as const) {
      if (sort !== 'Title') await choose('sort', sort);
      expect(sortButton().textContent).toContain('Sort: ' + sort);
      expect(continued()).toBe(resume);
      expect(listed().map((piece) => piece.title)).toEqual(order);
    }
  });

  it('offers Continue with the usual row actions, and lists the piece only once', async () => {
    const b = testPiece({ ...row('b', daysAgo(1)), listeningUrl: 'https://example.test/b' });
    const rows = [row('a', daysAgo(3)), b, row('c', null)];
    const { choose, type, api, root, listed, continued } = await setup('title', rows, of(b));
    // Title keeps the piece where it sorts. Continue belongs to Recently played.
    expect(continued()).toBeNull();
    expect(listed().map((piece) => piece.title)).toEqual(['Piece a', 'Piece b', 'Piece c']);
    await choose('sort', 'Recently played');
    expect(continued()).toBe('Piece b');
    expect(root.querySelector('.continue-row .piece-note')?.textContent?.trim()).toBe(
      'Continue, played yesterday',
    );
    // Listen, status, favorite and edit, as on any row, and no extra button.
    const actions = [...root.querySelectorAll('.continue-row .row-actions > *')];
    expect(actions.map((action) => action.getAttribute('aria-label') ?? action.className)).toEqual([
      'Listen to Piece b in a new tab',
      'row-status',
      'Add to favorites',
      'Edit details',
    ]);
    expect(root.querySelector('.continue-row .btn-secondary')).toBeNull();
    // The list below leaves it out, so Recently played shows it once.
    expect(listed().map((piece) => piece.title)).toEqual(['Piece a', 'Piece c']);
    expect(root.querySelector('.results-count p')?.textContent).toContain('3 pieces');
    expect(
      root.querySelector('section[aria-label="Continue playing"] .continue-row'),
    ).not.toBeNull();

    // While searching there is no Continue, so the piece shows in the results.
    await type('piece');
    expect(continued()).toBeNull();
    expect(listed().map((piece) => piece.title)).toEqual(['Piece b', 'Piece a', 'Piece c']);
    // Clearing the search brings Continue back without asking the server again.
    await type('');
    expect(continued()).toBe('Piece b');
    expect(api.continuePiece).toHaveBeenCalledTimes(1);
  });

  it('continues a piece from outside the filter, and keeps it there when its status changes', async () => {
    // Learning & Playing lists only "a"; the shelved "s" was played yesterday.
    const shelved = testPiece({ ...row('s', daysAgo(1)), status: 'shelved' });
    const { choose, api, root, render, sortButton, listed, continued } = await setup(
      'title',
      [row('a', daysAgo(3)), shelved],
      of(shelved),
    );
    // Title and Learning & Playing leave the shelved piece out of the list.
    expect(continued()).toBeNull();
    expect(listed().map((piece) => piece.title)).toEqual(['Piece a']);
    expect(root.querySelector('.results-count p')?.textContent).toContain('1 piece');
    await choose('sort', 'Recently played');
    expect(sortButton().textContent).toContain('Sort: Recently played');
    expect(continued()).toBe('Piece s');
    expect(listed().map((piece) => piece.title)).toEqual(['Piece a']);

    const status = () =>
      root.querySelector('.continue-row .row-status select') as HTMLSelectElement;
    expect(status().value).toBe('shelved');
    status().value = 'learning';
    status().dispatchEvent(new Event('change'));
    await render();
    expect(api.updatePiece).toHaveBeenLastCalledWith('s', { status: 'learning' });
    expect(continued()).toBe('Piece s');
    expect(status().value).toBe('learning');

    // Back to Shelved: it no longer fits the filter, but Continue spans the library.
    status().value = 'shelved';
    status().dispatchEvent(new Event('change'));
    await render();
    expect(continued()).toBe('Piece s');
    expect(status().value).toBe('shelved');

    (root.querySelector('.continue-row [aria-label="Add to favorites"]') as HTMLElement).click();
    await render();
    expect(api.updatePiece).toHaveBeenLastCalledWith('s', { favorite: true });
    expect(root.querySelector('.continue-row .filled-heart')).not.toBeNull();
  });

  it.each([
    ['is unavailable', throwError(() => new Error('offline'))],
    ['offers no piece', of(null)],
  ] as const)('lists the library as usual when Continue %s', async (_, offered) => {
    const { listed, continued } = await setup('recent', [row('a', daysAgo(15))], offered);
    expect(continued()).toBeNull();
    expect(listed().map((piece) => piece.title)).toEqual(['Piece a']);
  });
});

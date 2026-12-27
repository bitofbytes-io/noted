import { of } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { ReaderSaveEvents } from '../../core/reader-save-events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Piece, PieceSummary, Session } from '../../core/models';
import { listPosition, restorePosition } from './library-dom';
import { libraryFixture, testPiece } from './library-testing';

describe('LibraryComponent address and keys', () => {
  afterEach(() => {
    sessionStorage.clear();
    (document.activeElement as HTMLElement | null)?.blur();
    document.getSelection()?.removeAllRanges();
  });

  const pieces = [
    testPiece({
      id: 'humoresque',
      title: 'Humoresque',
      composer: 'Antonín Dvořák',
      pdf: { pageCount: 3, contentUrl: '/api/pieces/humoresque/pdf' } as Piece['pdf'],
    }),
    testPiece({ id: 'nocturne', title: 'Nocturne in C♯ minor', composer: 'Frédéric Chopin' }),
    testPiece({ id: 'prelude', title: 'Prelude Op. 28 No. 4', composer: 'Frédéric Chopin' }),
  ];

  async function setup(
    params: Record<string, string> = {},
    { session, suggestions = [] }: { session?: Session; suggestions?: PieceSummary[] } = {},
  ) {
    const library = await libraryFixture({
      rows: pieces,
      params,
      session,
      api: {
        suggestPieces: vi.fn(() => of(suggestions)),
        logout: vi.fn(() => of(undefined)),
      },
    });
    const rows = () => [...library.root.querySelectorAll<HTMLElement>('.open-piece')];
    const press = async (target: Element, key: string) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      await library.render();
      return event;
    };
    return { ...library, rows, press };
  }

  /** The navigations that rewrote the library's own address. */
  const addressWrites = (navigate: { mock: { calls: unknown[][] } }) =>
    navigate.mock.calls.filter(([commands]) => (commands as unknown[]).length === 0);

  it.each<Record<string, string>>([
    { show: 'learning' },
    { show: 'shelved' },
    { sort: 'recent' },
    { sort: 'title', show: 'other' },
  ])('drops obsolete choices %o', async (params) => {
    const { titles, navigate } = await setup(params);
    expect(titles()).toHaveLength(3);
    expect(addressWrites(navigate)).toEqual([[[], { queryParams: {}, replaceUrl: true }]]);
  });
  it('keeps the search and favorites in the address and reader fallback, with no server preferences', async () => {
    const { input, navigate, root, toggleFavorites, type } = await setup({
      q: 'chopin',
      show: 'favorites',
      sort: 'title',
    });
    expect(document.activeElement).not.toBe(input);
    expect(input.value).toBe('chopin');
    expect(root.querySelector('.favorites')?.getAttribute('aria-pressed')).toBe('true');
    expect(navigate).toHaveBeenLastCalledWith([], {
      queryParams: { q: 'chopin', show: 'favorites' },
      replaceUrl: true,
    });
    expect(JSON.parse(sessionStorage.getItem('noted.libraryQuery')!)).toEqual({
      q: 'chopin',
      show: 'favorites',
    });
    await toggleFavorites();
    expect(navigate).toHaveBeenLastCalledWith([], {
      queryParams: { q: 'chopin' },
      replaceUrl: true,
    });
    await type('');
    expect(navigate).toHaveBeenLastCalledWith([], { queryParams: {}, replaceUrl: true });
  });

  it('drops details=new from the address but keeps the search', async () => {
    const { navigate, root } = await setup({ details: 'new', q: 'bach' });
    expect((root.querySelector('dialog.editor') as HTMLDialogElement).showModal).toHaveBeenCalled();
    expect(addressWrites(navigate)).toEqual([
      [[], { queryParams: { q: 'bach' }, replaceUrl: true }],
    ]);
  });

  it('marks what matches the search in the title and composer, as search folds it', async () => {
    const { root, type } = await setup();
    const marks = () => [...root.querySelectorAll('.group mark')].map((m) => m.textContent);
    expect(marks()).toEqual([]);
    await type('dvor');
    expect(marks()).toEqual(['Dvoř']);
    expect(root.querySelector('.group h2')?.textContent?.trim()).toBe('Dvořák');
    await type('anton dvor');
    expect(root.querySelector('.group h2')?.textContent?.trim()).toBe('Antonín Dvořák');
    await type('c# noc');
    expect(marks()).toEqual(['Noc', 'C♯']);
    expect(root.querySelector('.piece-row strong')?.textContent?.trim()).toBe(
      'Nocturne in C♯ minor',
    );
  });

  it('goes to the search with /, opens the first result with Enter, and clears with Escape', async () => {
    const { navigate, root, input, render, type, press } = await setup();
    const event = await press(document.body, '/');
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
    // A "/" typed into a field is just a slash.
    expect((await press(input, '/')).defaultPrevented).toBe(false);

    // Without a search, Enter opens nothing.
    await press(input, 'Enter');
    expect(navigate).not.toHaveBeenCalledWith(['/reader', 'humoresque']);
    await type('humor');
    await press(input, 'Enter');
    expect(navigate).toHaveBeenLastCalledWith(['/reader', 'humoresque']);

    // The field empties at once, before the view updates, so a letter typed next starts afresh.
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(input.value).toBe('');
    await render();
    expect(root.querySelectorAll('.piece-row').length).toBe(3);
  });

  it('moves between rows with the arrow keys, and back to the search', async () => {
    const { input, type, rows, press } = await setup();
    input.focus();
    await press(input, 'ArrowDown');
    expect(document.activeElement).toBe(rows()[0]);
    await press(rows()[0], 'ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    await press(rows()[1], 'ArrowDown');
    await press(rows()[2], 'ArrowDown');
    expect(document.activeElement).toBe(rows()[2]);
    await press(rows()[2], 'ArrowUp');
    expect(document.activeElement).toBe(rows()[1]);
    await press(rows()[1], 'ArrowUp');
    await press(rows()[0], 'ArrowUp');
    expect(document.activeElement).toBe(input);

    await type('chopin');
    await press(input, 'ArrowDown');
    await press(rows()[0], 'Escape');
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
  });

  it('opens the first similar match with Enter or Down when nothing matches exactly', async () => {
    const similar = testPiece({
      id: 'similar',
      title: 'Italian Concerto',
      composer: 'J. S. Bach',
      pdf: { pageCount: 8, contentUrl: '/api/pieces/similar/pdf' } as Piece['pdf'],
    });
    const { api, navigate, root, input, type, press } = await setup(
      {},
      {
        session: {
          authenticated: true,
          authMode: 'development',
          development: true,
          user: { id: 'u1', email: 'daniel@example.test', displayName: 'Daniel' },
        },
        suggestions: [similar],
      },
    );
    await type('bachh');
    expect(root.querySelectorAll('.piece-row').length).toBe(0);
    await vi.waitFor(() => expect(root.querySelector('.suggestion')).not.toBeNull());
    expect(api.suggestPieces).toHaveBeenCalled();

    const suggestion = root.querySelector('.suggestion') as HTMLButtonElement;
    await press(input, 'ArrowDown');
    expect(document.activeElement).toBe(suggestion);
    input.focus();
    await press(input, 'Enter');
    expect(navigate).toHaveBeenLastCalledWith(['/reader', 'similar']);
  });

  it('keeps the same row in place when a late reader save adds Recent without drafts', async () => {
    const { root, render } = await setup();
    const list = root.querySelector<HTMLElement>('.library')!;
    const rows = [...list.querySelectorAll<HTMLElement>('.piece-row')];
    rows.forEach((row, index) => {
      Object.defineProperty(row, 'offsetTop', {
        get: () => (list.querySelector('.recent') ? 72 : 0) + index * 56,
      });
    });
    list.scrollTop = 42;
    list.dispatchEvent(new Event('scroll'));
    expect(list.querySelector('.recent')).toBeNull();
    TestBed.inject(ReaderSaveEvents).readerSaved.next({
      pieceId: 'humoresque',
      lastPage: 2,
      updatedAt: '2026-12-26T10:00:00Z',
    });
    await render();
    expect(list.querySelector('.recent')).not.toBeNull();
    expect(rows[1].offsetTop - list.scrollTop).toBe(14);
  });

  it('forgets the library address when signing out', async () => {
    const { fixture, api } = await setup({ q: 'bach' });
    sessionStorage.setItem('noted.libraryQuery', JSON.stringify({ q: 'bach' }));
    const replace = vi.fn();
    const location = vi.spyOn(window, 'location', 'get').mockReturnValue({
      ...window.location,
      replace,
    } as Location);
    await fixture.componentInstance.logout();
    expect(api.logout).toHaveBeenCalled();
    expect(sessionStorage.getItem('noted.libraryQuery')).toBeNull();
    expect(replace).toHaveBeenCalledWith('/');
    location.mockRestore();
  });
});

it('anchors the list to the same piece when rows wrap or Recent changes on return', () => {
  const list = document.createElement('main');
  const rows = ['one', 'two', 'three'].map((id, i) => {
    const row = document.createElement('article');
    row.className = 'piece-row';
    row.dataset['row'] = id;
    Object.defineProperty(row, 'offsetTop', { configurable: true, value: 80 + i * 56 });
    list.append(row);
    return row;
  });
  list.scrollTop = 120;
  const saved = listPosition(list);
  expect(saved).toEqual({ id: 'two', offset: 16, top: 120 });
  Object.defineProperty(rows[1], 'offsetTop', { value: 230 });
  restorePosition(list, saved);
  expect(list.scrollTop).toBe(214);
  rows[1].remove();
  restorePosition(list, saved);
  expect(list.scrollTop).toBe(120);
});

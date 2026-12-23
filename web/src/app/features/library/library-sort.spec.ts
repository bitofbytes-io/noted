import { LibraryStore } from './library.store';
import { describe, expect, it } from 'vitest';
import { Piece } from '../../core/models';
import { libraryFixture, testPiece } from './library-testing';

describe('Recital grouping', () => {
  const rows = ['13', '4', '7', '2'].map((id, index) =>
    testPiece({
      id,
      title: 'Invention No. ' + id,
      composer: ['J. S. Bach', 'J. S. Bach', 'Bach', ''][index],
      pdf: index === 3 ? null : ({ pageCount: 2 } as Piece['pdf']),
      lastPlayedAt: index === 2 ? null : new Date(2026, 1, index + 1).toISOString(),
    }),
  );
  it('keeps exact composer spellings and orders numbered titles numerically', async () => {
    const { titles, root, choose, api } = await libraryFixture({
      rows,
      params: { show: 'playing', sort: 'fresh' },
    });
    const headings = () =>
      [...root.querySelectorAll('.group h2')].map((h) => h.textContent?.trim());
    expect(headings()).toEqual(['Bach', 'J. S. Bach', 'Composer unknown']);
    expect(titles()).toEqual(['7', '4', '13', '2'].map((n) => 'Invention No. ' + n));
    await choose('sort', 'Titles');
    expect(headings()).toEqual(['I']);
    expect(api.savePreferences).toHaveBeenCalledWith({ librarySort: 'title' });
    expect(titles()[0]).toBe('Invention No. 2');
  });
  it('only offers previously opened scores in recents outside search, filters and Last played', async () => {
    const { root, type, choose, titles } = await libraryFixture({ rows });
    const tiles = () =>
      [...root.querySelectorAll<HTMLElement>('.tile')].map((t) => t.dataset['tile']);
    expect(tiles()).toEqual(['4', '13']);
    await type('Bach');
    expect(tiles()).toEqual([]);
    await type('');
    await choose('filter', 'Learning');
    expect(tiles()).toEqual([]);
    await choose('filter', 'All');
    await choose('sort', 'Last played');
    expect(tiles()).toEqual([]);
    expect(titles().at(-1)).toBe('Invention No. 7');
  });

  it('groups search by strongest match and keeps keyboard navigation in display order', async () => {
    const { root, type, input, render, navigate } = await libraryFixture({
      rows: [
        testPiece({ id: 'a', composer: 'A', title: 'Prelude', pdf: rows[0].pdf }),
        testPiece({ id: 'b', composer: 'B', title: 'Prelude', pdf: rows[0].pdf }),
        testPiece({ id: 'c', composer: 'A', title: 'Waltz', notes: 'Prelude', pdf: rows[0].pdf }),
      ],
    });
    await type('prelude');
    const ids = [...root.querySelectorAll<HTMLElement>('[data-row]')].map(
      (row) => row.dataset['row'],
    );
    expect(ids).toEqual(['a', 'c', 'b']);
    expect(root.querySelectorAll('.group h2')).toHaveLength(2);
    const press = (target: Element, key: string) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    press(input, 'Enter');
    await render();
    expect(navigate).toHaveBeenCalledWith(['/reader', 'a']);
    press(input, 'ArrowDown');
    press(document.activeElement!, 'ArrowDown');
    expect(document.activeElement?.closest('article')?.dataset['row']).toBe('c');
  });
});

it('leaves a future local date off the weekly poster', async () => {
  const { root, fixture, render } = await libraryFixture();
  const store = fixture.debugElement.injector.get(LibraryStore);
  const tomorrow = new Date((store.today() + 1) * 86400000).toISOString().slice(0, 10);
  store.allPieces.set([
    { ...testPiece({ id: 'x', title: 'Travel' }), practiceDays: [tomorrow], practiceCount: 1 },
  ]);
  await render();
  expect(root.querySelector('aside .week')?.textContent).toContain('Practice today');
});

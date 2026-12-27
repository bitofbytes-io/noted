import { describe, expect, it } from 'vitest';
import { Piece } from '../../core/models';
import { libraryFixture, testPiece } from './library-testing';

describe('Composer grouping', () => {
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
    const { titles, root, type } = await libraryFixture({
      rows,
      params: { show: 'playing', sort: 'fresh' },
    });
    const headings = () =>
      [...root.querySelectorAll('.group h2')].map((h) => h.textContent?.trim());
    expect(headings()).toEqual(['Bach', 'J. S. Bach', 'Composer unknown']);
    expect(titles()).toEqual(['7', '4', '13', '2'].map((n) => 'Invention No. ' + n));
    await type('13');
    expect(headings()).toEqual(['J. S. Bach']);
  });
  it('keeps an unknown composer heading alongside a saved name without a surname', async () => {
    const { root } = await libraryFixture({
      rows: [rows[3], testPiece({ id: 'aside', title: 'Air', composer: '(unknown)' })],
    });
    const headings = [...root.querySelectorAll('.group h2')].map((h) => h.textContent?.trim());
    expect(headings).toEqual(['Composer unknown', '(unknown)']);
  });

  it('only shows previously opened PDFs in Recent while browsing all pieces', async () => {
    const { root, type, toggleFavorites } = await libraryFixture({ rows });
    const tiles = () =>
      [...root.querySelectorAll<HTMLElement>('.tile')].map((t) => t.dataset['tile']);
    expect(tiles()).toEqual(['4', '13']);
    await type('Bach');
    expect(tiles()).toEqual([]);
    await type('');
    await toggleFavorites();
    expect(tiles()).toEqual([]);
    await toggleFavorites();
    expect(tiles()).toEqual(['4', '13']);
  });

  it('limits Recent to three PDFs in reader save order', async () => {
    const { root } = await libraryFixture({
      rows: [1, 3, 4, 2].map((i) =>
        testPiece({
          id: String(i),
          title: 'Piece ' + i,
          pdf: rows[0].pdf,
          lastPlayedAt: new Date(2026, 1, i).toISOString(),
        }),
      ),
    });
    expect([...root.querySelectorAll<HTMLElement>('.tile')].map((t) => t.dataset['tile'])).toEqual([
      '4',
      '3',
      '2',
    ]);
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

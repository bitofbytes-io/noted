import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { MAX_PREPARED_PAGES, Piece } from '../../core/models';
import { libraryFixture, TestPiece, testPiece } from './library-testing';

describe('LibraryComponent', () => {
  it('shows the matching count and empty state as the search changes', async () => {
    const { root, type } = await libraryFixture({
      rows: [
        testPiece({ id: 'prelude', title: 'Prelude', notes: 'Keep the left hand quiet' }),
        testPiece({ id: 'nocturne', title: 'Nocturne' }),
      ],
    });
    expect(await type('')).toEqual(['Nocturne', 'Prelude']);
    expect(await type('left hand')).toEqual(['Prelude']);
    expect(root.querySelector('.results-count p')?.textContent?.replace(/\s+/g, ' ')).toContain(
      '1 piece matching “left hand”',
    );
    expect(await type('waltz')).toEqual([]);
    expect(root.querySelector('.empty-state h2')?.textContent).toBe('No matching pieces');
  });

  it('adds or replaces a PDF only through Prepare, and explains the page limit', async () => {
    const createImport = vi.fn().mockReturnValue(of({ id: 'draft-1' }));
    const { fixture, api, navigate, root, render } = await libraryFixture({
      api: { createImport },
    });
    const component = fixture.componentInstance;
    const piece = (pageCount: number | null) =>
      testPiece({
        id: `piece-${pageCount ?? 'none'}`,
        title: 'Score',
        pdf:
          pageCount === null
            ? null
            : ({ pageCount, contentUrl: '/api/pieces/x/pdf' } as Piece['pdf']),
      });
    // The details form reads the whole piece first.
    const openEdit = async (whole: TestPiece) => {
      api.piece.mockReturnValueOnce(of(whole));
      await component.openEdit(whole);
      expect(api.piece).toHaveBeenLastCalledWith(whole.id);
      await render();
    };
    const actions = () =>
      [...root.querySelectorAll('.pdf-actions button, .pdf-actions a')].map((action) =>
        action.textContent?.trim(),
      );
    const prepareButton = () => root.querySelector('.pdf-actions button') as HTMLButtonElement;

    expect(root.querySelector('input[type="file"]')).toBeNull();

    await openEdit(piece(null));
    expect(actions()).toEqual(['Add PDF']);
    prepareButton().click();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(createImport).toHaveBeenLastCalledWith('piece-none');
    expect(navigate).toHaveBeenLastCalledWith(['/prepare', 'draft-1'], {
      queryParams: { source: 'all' },
    });

    await openEdit(piece(MAX_PREPARED_PAGES));
    expect(actions()).toEqual(['Edit or replace PDF', 'Download current PDF']);
    expect(root.querySelector('#edit-pages-limit')).toBeNull();
    prepareButton().click();
    await vi.waitFor(() =>
      expect(createImport).toHaveBeenLastCalledWith(`piece-${MAX_PREPARED_PAGES}`),
    );

    createImport.mockClear();
    await openEdit(piece(MAX_PREPARED_PAGES + 1));
    expect(actions()).toEqual(['Download current PDF']);
    expect(root.querySelector('#edit-pages-limit')?.textContent).toContain(
      `up to ${MAX_PREPARED_PAGES} pages, so this score’s PDF`,
    );
    await component.editPages();
    expect(createImport).not.toHaveBeenCalled();
    expect(api.updatePiece).not.toHaveBeenCalled();
  });

  it('edits the other names a piece is searched by', async () => {
    const saved = testPiece({
      id: 'sonata',
      title: 'Piano Sonata No. 14',
      composer: 'Ludwig van Beethoven',
      notes: 'Pedal through each bar',
      sourceUrl: 'https://example.test/sonata',
    });
    const { fixture, api, root } = await libraryFixture({ rows: [saved] });
    api.piece.mockReturnValueOnce(
      of(testPiece({ ...saved, aliases: 'Moonlight', opus: 'Op. 27 No. 2', musicKey: 'C♯ minor' })),
    );
    const component = fixture.componentInstance;
    const aliasesInput = () => root.querySelector('input[name="aliases"]') as HTMLInputElement;

    // A library row has no notes or source; the form reads them from the whole piece.
    await component.openEdit(saved);
    expect(api.piece).toHaveBeenCalledWith('sonata');
    // The form fills itself once the whole piece arrives, with no change detection forced here.
    await fixture.whenStable();
    expect(aliasesInput().value).toBe('Moonlight');
    const opusInput = root.querySelector('input[name="opus"]') as HTMLInputElement;
    const keyInput = root.querySelector('input[name="musicKey"]') as HTMLInputElement;
    expect(opusInput.value).toBe('Op. 27 No. 2');
    expect(keyInput.value).toBe('C♯ minor');
    opusInput.value = '';
    opusInput.dispatchEvent(new Event('input'));
    keyInput.value = 'D minor';
    keyInput.dispatchEvent(new Event('input'));
    expect((root.querySelector('textarea[name="notes"]') as HTMLTextAreaElement).value).toBe(
      'Pedal through each bar',
    );
    expect(root.querySelector('.editor-head h2')?.textContent).toBe('Piano Sonata No. 14');
    expect(root.querySelector<HTMLInputElement>('input[name="sourceUrl"]')?.value).toBe(
      saved.sourceUrl,
    );
    aliasesInput().value = 'Moonlight Sonata';
    aliasesInput().dispatchEvent(new Event('input'));
    await component.save();
    expect(api.updatePiece).toHaveBeenCalledWith('sonata', {
      aliases: 'Moonlight Sonata',
      opus: '',
      musicKey: 'D minor',
    });
    // Saving reloads the library from the server.
    expect(api.pieceSummaries).toHaveBeenCalledTimes(2);

    component.openCreate();
    fixture.componentRef.changeDetectorRef.markForCheck();
    await fixture.whenStable();
    expect(aliasesInput().value).toBe('');
  });

  it('keeps the shelved-only empty state when the search is just punctuation', async () => {
    const { root, type } = await libraryFixture({
      rows: [testPiece({ id: 'shelved', title: 'Shelved', status: 'shelved' })],
    });
    const heading = () => root.querySelector('.empty-state h2')?.textContent;
    expect(heading()).toBe('Nothing in Learning or Playing');
    expect(await type(' % ')).toEqual([]);
    expect(root.querySelector('.results-count p')?.textContent).not.toContain('matching');
    expect(heading()).toBe('Nothing in Learning or Playing');

    await type('Dvořák');
    expect(heading()).toBe('No matching pieces');
  });
});

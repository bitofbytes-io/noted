import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { libraryFixture, testPiece } from './library-testing';
import { draft } from '../prepare/prepare-testing';

describe('Library favorites and details', () => {
  const rows = [
    testPiece({
      id: 'a',
      title: 'Etude',
      favorite: true,
      status: 'shelved',
      listeningUrl: 'https://example.test/listen',
      aliases: 'Study',
      opus: 'Op. 4',
    }),
    testPiece({ id: 'b', title: 'Sonata', favorite: true }),
    testPiece({ id: 'c', title: 'Study No. 2' }),
  ];
  it('combines favorites and search and removes an unfavorited row', async () => {
    const { root, type, titles, api, toggleFavorites, render } = await libraryFixture({ rows });
    await toggleFavorites();
    expect(titles()).toEqual(['Etude', 'Sonata']);
    expect(await type('study')).toEqual(['Etude']);
    expect(root.querySelector('.open-piece small')?.textContent?.trim()).toBe('Study');
    root.querySelector<HTMLButtonElement>('.favorite')!.click();
    await render();
    expect(api.updatePiece).toHaveBeenCalledWith('a', { favorite: false });
    expect(titles()).toEqual([]);
    await toggleFavorites();
    expect(titles()).toEqual(['Study No. 2', 'Etude']);
  });
  it('keeps the favorite on a failed save', async () => {
    const { root, render } = await libraryFixture({
      rows,
      api: { updatePiece: vi.fn().mockReturnValue(throwError(() => new Error('offline'))) },
    });
    const heart = root.querySelector<HTMLButtonElement>('.favorite')!;
    heart.click();
    await render();
    expect(heart.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[role=alert]')?.textContent).toContain('Offline');
  });
  it('opens details directly without a PDF and sends only the changed title for a shelved piece', async () => {
    const { root, render, api, fixture } = await libraryFixture({ rows });
    const open = root.querySelector<HTMLButtonElement>('.open-piece')!;
    expect(open.textContent).toContain('No PDF yet');
    open.click();
    await render();
    expect(root.querySelector('[name=status]')).toBeNull();
    const link = root.querySelector<HTMLAnchorElement>('.listening-label a')!;
    expect(link.href).toBe(rows[0].listeningUrl);
    expect(link.rel).toContain('noopener');
    const title = root.querySelector<HTMLInputElement>('[name=title]')!;
    title.value = 'New title';
    title.dispatchEvent(new Event('input'));
    await fixture.componentInstance.save();
    expect(api.updatePiece).toHaveBeenCalledWith('a', { title: 'New title' });
  });
  it('resumes drafts before the list and hides them during favorites and search', async () => {
    const { root, type, toggleFavorites, navigate } = await libraryFixture({
      rows,
      api: { imports: vi.fn().mockReturnValue(of([draft])) },
    });
    const button = root.querySelector<HTMLButtonElement>('.draft')!;
    expect(button.textContent).toContain('Finish it');
    button.click();
    expect(navigate).toHaveBeenCalledWith(['/prepare', draft.id]);
    await toggleFavorites();
    expect(root.querySelector('.draft')).toBeNull();
    await toggleFavorites();
    await type('study');
    expect(root.querySelector('.draft')).toBeNull();
  });
  it('recovers hidden slots at the draft limit only with confirmation and never cancels a saved search', async () => {
    const empty = { ...draft, id: 'empty', metadata: { ...draft.metadata, title: '' } };
    const search = { ...empty, id: 'search', imslpQuery: 'Prelude' };
    const full = [
      ...Array.from({ length: 18 }, (_, i) => ({ ...draft, id: String(i) })),
      search,
      empty,
    ];
    const imports = vi
      .fn()
      .mockReturnValueOnce(of(full))
      .mockReturnValue(of(full.slice(0, -1)));
    const cancelImport = vi.fn().mockReturnValue(of(undefined));
    const { root, render } = await libraryFixture({ rows, api: { imports, cancelImport } });
    expect(root.querySelectorAll('.draft')).toHaveLength(19);
    const confirm = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    const cancel = root.querySelector<HTMLButtonElement>('.notice button')!;
    cancel.click();
    expect(cancelImport).not.toHaveBeenCalled();
    cancel.click();
    await render();
    expect(cancelImport).toHaveBeenCalledExactlyOnceWith(empty);
    expect(root.querySelector('.notice')).toBeNull();
    confirm.mockRestore();
  });
  it('offers an IMSLP draft after both matching and empty results', async () => {
    const { root, type, navigate, render } = await libraryFixture({
      rows,
      api: { createImport: vi.fn().mockReturnValue(of(draft)) },
    });
    await type('study');
    expect(root.querySelector('.imslp')).not.toBeNull();
    await type('  chorale  ');
    root.querySelector<HTMLButtonElement>('.imslp')!.click();
    await render();
    expect(navigate).toHaveBeenCalledWith(['/prepare', draft.id], {
      queryParams: { source: 'imslp', q: 'chorale' },
    });
  });
});

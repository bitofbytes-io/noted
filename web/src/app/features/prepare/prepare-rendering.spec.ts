import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { ImportDraft, PageEdit } from '../../core/models';
import { ProcessingStoppedError } from './prepare-processing';
import { PageRenderer, PrepareStep } from './prepare-rendering';
import { draft, photo, pdfSource } from './prepare-testing';

describe('PageRenderer', () => {
  /** A renderer over its own Prepare view, so each test sets the draft, step and selection. */
  const setup = () => {
    const view = {
      draft: signal<ImportDraft | null>(structuredClone(draft)),
      step: signal<PrepareStep>('source'),
      selected: signal(0),
      error: signal(''),
    };
    return { view, renderer: new PageRenderer(view) };
  };

  function mockThumbnail(renderer: PageRenderer) {
    return vi.spyOn(
      renderer as unknown as { thumbnailCanvas(page: PageEdit): Promise<HTMLCanvasElement> },
      'thumbnailCanvas',
    );
  }

  function rail(pages: PageEdit[], visibleIndex: number) {
    const container = document.createElement('div');
    container.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
    for (const [index, page] of pages.entries()) {
      const item = document.createElement('div');
      item.dataset['thumbnailId'] = page.id;
      item.getBoundingClientRect = () =>
        new DOMRect(0, index === visibleIndex ? 0 : -500, 100, 100);
      container.append(item);
    }
    return container;
  }

  it('keeps the first three review thumbnails when a later page is selected', async () => {
    const { view, renderer } = setup();
    const pages = Array.from({ length: 10 }, (_, index) => ({
      id: `page-${index}`,
      sourceId: photo.id,
      page: 0,
    }));
    view.draft.set({
      ...structuredClone(draft),
      sources: [photo],
      manifest: { version: 1, pages },
    });
    view.selected.set(8);
    view.step.set('details');
    mockThumbnail(renderer).mockResolvedValue(document.createElement('canvas'));
    vi.spyOn(
      renderer as unknown as { canvasBlob: (...args: unknown[]) => Promise<Blob> },
      'canvasBlob',
    ).mockResolvedValue(new Blob());
    let nextURL = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:thumb-${++nextURL}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    renderer.thumbs.set({ stale: 'blob:stale' });

    await renderer.renderThumbnails(undefined);

    expect(Object.keys(renderer.thumbs()).sort()).toEqual(['page-0', 'page-1', 'page-2', 'page-8']);
    expect(revoke).toHaveBeenCalledWith('blob:stale');
  });

  it('selects actual rail thumbnails near the viewport without eagerly selecting all pages', () => {
    const { view, renderer } = setup();
    const pages = Array.from({ length: 10 }, (_, index) => ({
      id: `page-${index}`,
      sourceId: 'photo',
      page: 0,
    }));
    const current = { ...structuredClone(draft), manifest: { version: 1 as const, pages } };
    view.draft.set(current);
    view.step.set('pages');
    view.selected.set(8);
    const container = rail(pages, 4);
    const ids = Reflect.get(renderer, 'thumbnailIDs').call(
      renderer,
      current,
      container,
    ) as Set<string>;

    expect([...ids].sort()).toEqual(['page-4', 'page-8']);
  });

  it('serializes rapid thumbnail requests and advances to only the latest visible set', async () => {
    const { view, renderer } = setup();
    const pages = Array.from({ length: 4 }, (_, index) => ({
      id: `page-${index}`,
      sourceId: photo.id,
      page: 0,
    }));
    view.draft.set({
      ...structuredClone(draft),
      sources: [photo],
      manifest: { version: 1, pages },
    });
    view.step.set('pages');
    let releaseFirst!: () => void;
    const firstDecode = new Promise<void>((resolve) => (releaseFirst = resolve));
    let active = 0;
    let maximumActive = 0;
    let calls = 0;
    const decode = mockThumbnail(renderer).mockImplementation(async () => {
      const call = ++calls;
      active++;
      maximumActive = Math.max(maximumActive, active);
      try {
        if (call === 1) await firstDecode;
        return document.createElement('canvas');
      } finally {
        active--;
      }
    });
    vi.spyOn(
      renderer as unknown as { canvasBlob: (...args: unknown[]) => Promise<Blob> },
      'canvasBlob',
    ).mockResolvedValue(new Blob());
    const createURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:latest');
    createURL.mockClear();

    view.selected.set(0);
    const first = renderer.renderThumbnails(rail(pages, 0));
    const duplicate = renderer.renderThumbnails(rail(pages, 0));
    view.selected.set(3);
    const latest = renderer.renderThumbnails(rail(pages, 3));
    await Promise.resolve();

    expect(decode).toHaveBeenCalledOnce();
    expect(maximumActive).toBe(1);

    releaseFirst();
    await Promise.all([first, duplicate, latest]);

    expect(decode).toHaveBeenCalledTimes(2);
    expect(decode.mock.calls.map(([page]) => page.id)).toEqual(['page-0', 'page-3']);
    expect(maximumActive).toBe(1);
    expect(createURL).toHaveBeenCalledOnce();
    expect(renderer.thumbs()).toEqual({ 'page-3': 'blob:latest' });
  });

  it.each([
    new ProcessingStoppedError('superseded'),
    new DOMException('The operation was aborted.', 'AbortError'),
  ])('does not report expected thumbnail cancellation errors', async (error) => {
    const { view, renderer } = setup();
    view.draft.set({
      ...structuredClone(draft),
      sources: [photo],
      manifest: { version: 1, pages: [{ id: 'page', sourceId: photo.id, page: 0 }] },
    });
    view.step.set('pages');
    mockThumbnail(renderer).mockRejectedValue(error);

    await renderer.renderThumbnails(undefined);

    expect(view.error()).toBe('');
  });
  it('redraws a replacement after Undo restores the source under the same page ID', async () => {
    const { renderer, view } = setup();
    view.step.set('pages');
    const restore = (sourceId: string) =>
      view.draft.set({
        ...draft,
        sources: [pdfSource, photo],
        manifest: { version: 1, pages: [{ id: 'stable', sourceId, page: 0 }] },
      });
    const draw = mockThumbnail(renderer).mockImplementation(async () => {
      const canvas = document.createElement('canvas');
      canvas.toBlob = (done) => done(new Blob());
      return canvas;
    });
    vi.spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:new')
      .mockReturnValueOnce('blob:old');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    restore(photo.id);
    await renderer.renderThumbnails();
    restore(pdfSource.id);
    await renderer.renderThumbnails();
    expect(draw.mock.calls.map(([page]) => page.sourceId)).toEqual([photo.id, pdfSource.id]);
    expect(revoke).toHaveBeenCalledWith('blob:new');
    expect(renderer.thumbs()['stable']).toBe('blob:old');
    renderer.destroy();
  });
});

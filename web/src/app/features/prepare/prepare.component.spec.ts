import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportAsset, ImportDraft, MAX_PREPARED_PAGES, PageEdit } from '../../core/models';
import { PrepareComponent } from './prepare.component';
import { PrepareStore } from './prepare.store';
import { PrepareApiMock, createPrepareFixture, draft, pdfSource, prelude } from './prepare-testing';
import { routes } from '../../app.routes';
import { canLeave } from '../../core/leave.guard';

describe('PrepareComponent', () => {
  let fixture: ComponentFixture<PrepareComponent>;
  let store: PrepareStore;
  let api: PrepareApiMock;
  let openWindow: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    ({ fixture, store, api, openWindow } = await createPrepareFixture());
  });

  afterEach(() => {
    openWindow.mockRestore();
  });

  it('offers details without a PDF only for a new piece, not when adding a PDF to one', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const detailsButton = () =>
      [...fixture.nativeElement.querySelectorAll('.source-foot button')].find((button) =>
        button.textContent.includes('Add details without a PDF'),
      );
    store.draft.set(structuredClone(draft));
    store.step.set('source');
    fixture.detectChanges();
    expect(detailsButton()).toBeTruthy();

    store.draft.set({ ...structuredClone(draft), pieceId: 'piece-one' });
    fixture.detectChanges();
    expect(detailsButton()).toBeUndefined();
    await store.detailsWithoutPDF();
    expect(api.deleteImport).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('cancels an empty draft only after the server confirms deletion', async () => {
    const navigate = vi.spyOn(store.router, 'navigate').mockResolvedValue(true);
    store.draft.update((d) => ({ ...d!, metadata: { ...d!.metadata, title: '' } }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.masthead button').textContent.trim()).toBe(
      'Cancel',
    );
    api.cancelImport.mockReturnValueOnce(throwError(() => new Error('stale')));
    await store.close();
    expect(navigate).not.toHaveBeenCalled();
    expect(api.deleteImport).not.toHaveBeenCalled();
    await store.close();
    expect(api.cancelImport).toHaveBeenCalledWith(store.draft());
    expect(navigate).toHaveBeenCalledWith(['/'], { replaceUrl: true });
  });

  it('finishes later with search text alone and resumes without a request to IMSLP', async () => {
    const navigate = vi.spyOn(store.router, 'navigate').mockResolvedValue(true);
    store.draft.update((d) => ({ ...d!, metadata: { ...d!.metadata, title: '' } }));
    store.chooseSource('imslp');
    fixture.detectChanges();
    const search = fixture.nativeElement.querySelector('input[type=search]');
    search.value = 'Debussy';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.masthead button').textContent.trim()).toBe(
      'Finish later',
    );
    await store.close();
    expect(api.updateImport).toHaveBeenCalledWith(
      expect.objectContaining({ imslpQuery: 'Debussy' }),
    );
    expect(api.cancelImport).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/']);
    api.importDraft.mockReturnValue(of(structuredClone(store.draft())));
    store.draft.set(null);
    store.imslp.cancel();
    store.imslp.query = '';
    await store.load();
    expect(store.sourceMode()).toBe('imslp');
    expect(store.imslp.query).toBe('Debussy');
    expect(api.searchIMSLP).not.toHaveBeenCalled();
  });

  it('marks meaningful page edits and clears the marker after reset', () => {
    store.draft.set({
      ...structuredClone(draft),
      manifest: {
        version: 1,
        pages: [
          { id: 'page-1', sourceId: 'photo', page: 0, paperCleanupStrength: 0.4 },
          { id: 'page-2', sourceId: 'photo', page: 0 },
        ],
      },
    });
    store.step.set('pages');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.adjusted-marker')).toHaveLength(1);
    expect(
      fixture.nativeElement.querySelectorAll('.thumbnail button')[0].getAttribute('aria-label'),
    ).toBe('Preview page 1, adjusted');
    store.selected.set(0);
    store.edits.resetPage();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.adjusted-marker')).toHaveLength(0);
    store.edits.undo();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.adjusted-marker')).toHaveLength(1);
  });

  it('limits a chosen source range to the preparation page limit', () => {
    const source = {
      id: 'book',
      mime: 'application/pdf',
      pageCount: MAX_PREPARED_PAGES + 2,
    } as ImportAsset;
    store.draft.set({ ...structuredClone(draft), sources: [source] });
    store.rangeSourceId = source.id;
    store.rangeText = `1-${MAX_PREPARED_PAGES + 1}`;
    store.edits.useRange();
    expect(store.error()).toContain(`at most ${MAX_PREPARED_PAGES} pages`);
    expect(store.draft()!.manifest.pages).toHaveLength(0);

    store.error.set('');
    store.rangeText = `3-${MAX_PREPARED_PAGES + 2}`;
    store.edits.useRange();
    expect(store.error()).toBe('');
    expect(store.draft()!.manifest.pages.map((page) => page.page)).toEqual(
      Array.from({ length: MAX_PREPARED_PAGES }, (_, index) => index + 2),
    );
  });

  describe('page selection and the source range', () => {
    const book = { id: 'book', mime: 'application/pdf', pageCount: 10 } as ImportAsset;
    const pages = (...ids: string[]): PageEdit[] =>
      ids.map((id, page) => ({ id, sourceId: book.id, page }));
    const showPages = (...ids: string[]) =>
      store.draft.set({
        ...structuredClone(draft),
        sources: [book],
        manifest: { version: 1, pages: pages(...ids) },
      });

    it('drops a removed page from the checked pages and keeps the others checked', () => {
      showPages('a', 'b', 'c');
      store.selectedIDs.set(new Set(['a', 'b']));
      store.selected.set(1);

      store.edits.remove();

      expect(store.draft()!.manifest.pages.map((page) => page.id)).toEqual(['a', 'c']);
      expect([...store.selectedIDs()]).toEqual(['a']);
    });

    it('leaves the checked pages alone when an unchecked page is removed', () => {
      showPages('a', 'b');
      store.selectedIDs.set(new Set(['a']));
      store.selected.set(1);

      store.edits.remove();

      expect([...store.selectedIDs()]).toEqual(['a']);
    });

    it('clears the checked pages when a range replaces them with new pages', () => {
      showPages('a', 'b');
      store.selectedIDs.set(new Set(['a', 'b']));
      store.rangeSourceId = book.id;
      store.rangeText = '2-3';

      store.edits.useRange();

      expect(store.draft()!.manifest.pages.map((page) => page.page)).toEqual([1, 2]);
      expect(store.selectedIDs().size).toBe(0);
    });

    it('keeps the checked pages when the range is invalid', () => {
      showPages('a', 'b');
      store.selectedIDs.set(new Set(['a']));
      store.rangeSourceId = book.id;
      store.rangeText = '9-11';

      store.edits.useRange();

      expect(store.error()).toContain('valid source range');
      expect([...store.selectedIDs()]).toEqual(['a']);
    });

    it.each([
      ['another operation is running', () => store.busy.set(true)],
      ['the edge editor is open', () => store.edges.handles.set('crop')],
    ])('does not replace the pages while %s', (_, lock) => {
      showPages('a', 'b');
      store.selectedIDs.set(new Set(['a']));
      store.rangeSourceId = book.id;
      store.rangeText = '3-4';
      lock();

      store.edits.useRange();

      expect(store.draft()!.manifest.pages.map((page) => page.id)).toEqual(['a', 'b']);
      expect([...store.selectedIDs()]).toEqual(['a']);
      expect(store.error()).toBe('');
    });

    it('resets page selection and undo history on draft reload', async () => {
      showPages('a', 'b');
      store.selected.set(1);
      store.edits.toggle('b');
      store.edits.changeAngle(2);
      api.importDraft.mockReturnValueOnce(
        of({ ...store.draft()!, manifest: { version: 1, pages: pages('c') } }),
      );

      await store.load();

      expect(store.page?.id).toBe('c');
      expect(store.selectedIDs().size).toBe(0);
      store.edits.changeAngle(3);
      store.edits.undo();
      expect(store.page?.angle).toBeUndefined();
      store.edits.undo();
      expect(store.draft()!.manifest.pages).toEqual(pages('c'));
    });

    it('prunes checked pages the undone manifest no longer holds', () => {
      showPages('a', 'b');
      store.edits.remember();
      store.draft.update((d) => ({
        ...d!,
        manifest: { version: 1, pages: pages('a', 'b', 'c') },
      }));
      store.selectedIDs.set(new Set(['a', 'c']));
      store.selected.set(2);

      store.edits.undo();

      expect(store.draft()!.manifest.pages.map((page) => page.id)).toEqual(['a', 'b']);
      expect([...store.selectedIDs()]).toEqual(['a']);
      expect(store.selected()).toBe(1);
    });

    it('keeps every checked page when the undone manifest still holds them', () => {
      showPages('a', 'b');
      store.selectedIDs.set(new Set(['a', 'b']));
      store.edits.rotate();

      store.edits.undo();

      expect([...store.selectedIDs()]).toEqual(['a', 'b']);
    });

    it.each([
      ['another operation is running', () => store.busy.set(true)],
      ['the edge editor is open', () => store.edges.handles.set('crop')],
    ])('does not undo while %s', (_, lock) => {
      showPages('a', 'b');
      store.selectedIDs.set(new Set(['a']));
      store.edits.remember();
      store.draft.update((d) => ({ ...d!, manifest: { version: 1, pages: pages('a') } }));
      lock();

      store.edits.undo();

      expect(store.draft()!.manifest.pages.map((page) => page.id)).toEqual(['a']);
      expect([...store.selectedIDs()]).toEqual(['a']);
    });
  });

  it('flushes a debounced edit before the route is left', async () => {
    vi.useFakeTimers();
    try {
      const component = fixture.componentInstance;
      store.updateMetadata('composer', 'Changed before Back');
      expect(api.updateImport).not.toHaveBeenCalled();

      await expect(canLeave(component, null!, null!, null!)).resolves.toBe(true);
      expect(api.updateImport).toHaveBeenCalledTimes(1);
      expect(api.updateImport.mock.calls[0][0].metadata.composer).toBe('Changed before Back');

      store.ngOnDestroy();
      await vi.runAllTimersAsync();
      expect(api.updateImport).toHaveBeenCalledTimes(1);
      await expect(component.canLeave()).resolves.toBe(true);
      expect(routes.find((route) => route.path === 'prepare/:draftId')?.canDeactivate).toEqual([
        canLeave,
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks before leaving when the departure save fails', async () => {
    const component = fixture.componentInstance;
    const confirm = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    api.updateImport.mockReturnValue(throwError(() => new Error('offline')));
    store.updateMetadata('notes', 'Unsaved');

    await expect(component.canLeave()).resolves.toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(store.error()).toBe('Offline.');
    await expect(component.canLeave()).resolves.toBe(true);
    expect(api.updateImport).toHaveBeenCalledTimes(2);
    confirm.mockRestore();
  });

  it('flushes and warns before unloading only with unsaved changes', () => {
    const clean = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);

    store.updateMetadata('notes', 'Unsaved');
    const dirty = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
    expect(api.updateImport).toHaveBeenCalledTimes(1);
  });

  it('makes each uploaded file its own Undo step', async () => {
    vi.spyOn(store.preview, 'render').mockResolvedValue();
    const pdf = (id: string): ImportAsset => ({
      id,
      filename: `${id}.pdf`,
      mime: 'application/pdf',
      size: 1,
      checksum: id,
      pageCount: 1,
      width: 0,
      height: 0,
    });
    const pageA: PageEdit = { id: 'page-a', sourceId: 'a', page: 0 };
    store.draft.set({
      ...structuredClone(draft),
      sources: [pdf('a')],
      manifest: { version: 1, pages: [structuredClone(pageA)] },
    });
    store.step.set('pages');
    const uploaded = (source: ImportAsset, extra: PageEdit) => (current: ImportDraft) =>
      of({
        ...structuredClone(current),
        revision: current.revision + 1,
        sources: [...current.sources, source],
        manifest: { version: 1 as const, pages: [...current.manifest.pages, extra] },
      });
    const pageB: PageEdit = { id: 'page-b', sourceId: 'b', page: 0 };
    const uploadImport = vi.fn(uploaded(pdf('b'), pageB));
    Reflect.set(api, 'uploadImport', uploadImport);
    const choose = (replace = false) => {
      const input = document.createElement('input');
      Object.defineProperty(input, 'files', { value: [new File(['%PDF-'], 'b.pdf')] });
      return store.transfer.upload({ target: input } as unknown as Event, replace);
    };
    const pages = () => store.draft()!.manifest.pages;

    store.edits.rotate();
    await choose();
    expect(pages().map((page) => page.id)).toEqual(['page-a', 'page-b']);
    expect(store.selected()).toBe(1);

    uploadImport.mockImplementation(uploaded(pdf('c'), { id: 'page-c', sourceId: 'c', page: 0 }));
    store.selected.set(0);
    await choose(true);
    expect(pages()).toEqual([{ id: 'page-a', sourceId: 'c', page: 0 }, pageB]);
    expect(store.selected()).toBe(0);

    store.edits.undo();
    expect(pages()).toEqual([{ ...pageA, rotation: 90 }, pageB]);
    store.edits.undo();
    expect(pages()).toEqual([{ ...pageA, rotation: 90 }]);
    store.edits.undo();
    expect(pages()).toEqual([pageA]);
  });

  it('discards a draft even when an in-flight autosave fails', async () => {
    const router = TestBed.inject(Router);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const save = new Subject<ImportDraft>();
    api.updateImport.mockReturnValueOnce(save);
    store.updateMetadata('title', 'Changed');
    const pending = store.persist();
    const discard = store.discard();
    save.error(new Error('autosave failed'));
    await expect(pending).rejects.toThrow('autosave failed');
    await discard;

    expect(api.deleteImport).toHaveBeenCalledWith(draft.id);
    expect(router.navigate).toHaveBeenCalledWith(['/'], { replaceUrl: true });
    expect(store.error()).toBe('');
    expect(store.busy()).toBe(false);
  });
  it('retries unsent edits after delete fails and user elects to save', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    api.deleteImport.mockReturnValue(throwError(() => new Error('offline')));
    store.updateMetadata('title', 'Updated');
    await store.discard();
    expect(store.error()).toContain('Offline');
    await store.persist();
    expect(api.updateImport).toHaveBeenCalledTimes(1);
  });

  it('keeps the reload revision after delayed PATCH response', async () => {
    const save = new Subject<ImportDraft>();
    api.updateImport.mockReturnValueOnce(save);
    store.error.set('Preview failed.');
    store.updateMetadata('title', 'intermediate');
    const writing = store.persist();
    api.importDraft.mockReturnValueOnce(of({ ...draft, revision: 3 }));
    const loading = store.load();
    await Promise.resolve();
    save.next({ ...draft, revision: 2 });
    save.complete();
    await Promise.all([writing, loading]);
    expect(store.draft()?.revision).toBe(3);
    expect(store.error()).toBe('');
    expect(store.saved()).toBe('');
  });

  it('moves forward one step for a double tap while saving', async () => {
    const save = new Subject<ImportDraft>();
    api.updateImport.mockReturnValueOnce(save);
    const current = {
      ...structuredClone(draft),
      sources: [pdfSource],
      manifest: { ...draft.manifest, pages: [{ id: 'a', page: 0, sourceId: pdfSource.id }] },
    };
    vi.spyOn(store, 'renderThumbnails').mockResolvedValue();
    store.draft.set(current);
    store.mark();
    const first = store.continue();
    const second = store.continue();
    save.next({ ...current, revision: 2 });
    save.complete();
    await Promise.all([first, second]);
    expect(store.step()).toBe('details');
  });
});

it('prefills the IMSLP panel from a library search without contacting IMSLP until Enter', async () => {
  const { fixture, store, api, openWindow } = await createPrepareFixture({
    source: 'imslp',
    q: 'Clair de lune',
  });
  try {
    await store.ready;
    expect(store.sourceMode()).toBe('imslp');
    fixture.detectChanges();
    await fixture.whenStable();
    const input = fixture.nativeElement.querySelector('[name="imslpQuery"]') as HTMLInputElement;
    expect(input.value).toBe('Clair de lune');
    expect(api.searchIMSLP).not.toHaveBeenCalled();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(api.searchIMSLP).toHaveBeenCalledWith('Clair de lune');
  } finally {
    openWindow.mockRestore();
  }
});

it('keeps the edited IMSLP query with its results when reloading a draft', async () => {
  const { store, api, openWindow } = await createPrepareFixture({
    source: 'imslp',
    q: 'Clair de lune',
  });
  try {
    await store.ready;
    api.searchIMSLP.mockReturnValue(of({ status: 'ready', results: [prelude] }));
    store.imslp.query = 'Prelude';
    store.imslp.find(true);
    await store.load();
    expect(store.imslp.query).toBe('Prelude');
    expect(store.imslp.results()).toEqual([prelude]);
    expect(api.searchIMSLP).toHaveBeenCalledOnce();
  } finally {
    openWindow.mockRestore();
  }
});

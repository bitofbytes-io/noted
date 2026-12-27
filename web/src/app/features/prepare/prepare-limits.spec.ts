import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportDraft } from '../../core/models';
import { createPrepareFixture, draft, photo, pdfSource } from './prepare-testing';
import { initialLimitNotice } from './prepare-transfer';
import { adjustmentLimit, reworkedPages } from './prepare-page-edits';

function book(count: number): ImportDraft {
  const source = { ...pdfSource, pageCount: count };
  return {
    ...structuredClone(draft),
    sources: [source],
    manifest: {
      version: 1,
      pages: Array.from({ length: Math.min(200, count) }, (_, i) => ({
        id: String(i),
        sourceId: source.id,
        page: i,
      })),
    },
  };
}

describe('preparation limits', () => {
  let setup: Awaited<ReturnType<typeof createPrepareFixture>>;
  beforeEach(async () => {
    setup = await createPrepareFixture();
    const { store } = setup;
    await store.ready;
    vi.spyOn(store.preview, 'render').mockResolvedValue();
    vi.spyOn(store.preview, 'schedule').mockImplementation(() => {});
    vi.spyOn(store, 'renderThumbnails').mockResolvedValue();
  });
  afterEach(() => setup.openWindow.mockRestore());

  it.each([10, 11, 200, 201, 240])(
    'reports exactly which pages were kept from %i PDF pages',
    async (count) => {
      const { store, api } = setup;
      const next = book(count);
      Reflect.set(
        api,
        'uploadImport',
        vi.fn(() => of(next)),
      );
      await store.transfer.uploadFiles([new File(['pdf'], 'test.pdf')]);
      expect(store.draft()?.manifest.pages.length).toBe(Math.min(count, 200));
      const message =
        count > 200
          ? `This PDF has ${count} pages. Noted took the first 200. Use Choose source pages to pick others.`
          : '';
      expect(store.error()).toBe(message);
      expect(initialLimitNotice(next)).toBe(message);
    },
  );

  it('rejects an eleventh adjusted page before mutation, history and autosave', async () => {
    const { store, api } = setup;
    const d = book(200);
    for (const page of d.manifest.pages.slice(0, 10)) page.angle = 1;
    store.draft.set(d);
    store.selected.set(10);
    const original = structuredClone(d);
    const input = document.createElement('input');
    input.value = '2';
    store.edits.changeAngle(2, input);
    expect(input.value).toBe('0');
    expect(store.error()).toBe(adjustmentLimit);
    store.edits.changeMargin(0, 3, input);
    expect(input.value).toBe('0');
    await store.edges.begin();
    expect(store.editingEdges).toBe(false);
    expect(store.edits.hasHistory).toBe(false);
    expect(store.draft()).toEqual(original);
    await store.persist();
    expect(api.updateImport).not.toHaveBeenCalled();
    store.edits.rotate();
    store.edits.move(1);
    expect(store.page?.rotation).toBe(90);
    store.selected.set(0);
    store.edits.changeAngle(2);
    expect(store.page?.angle).toBe(2);
    store.edits.resetPage();
    store.selected.set(11);
    store.edits.changeMargin(0, 3);
    expect(store.page?.margins?.[0]).toBeGreaterThan(0);
    await store.persist();
    expect(reworkedPages(api.updateImport.mock.calls[0][0])).toBe(10);
  });

  it('limits repeated photos, handles omitted uploads and allows replacing one of ten', async () => {
    const { store, api } = setup;
    const d = book(1);
    d.sources.push(photo);
    store.draft.set(d);
    store.rangeSourceId = photo.id;
    store.rangeText = Array(10).fill('1').join(',');
    store.edits.useRange();
    expect(reworkedPages(store.draft()!)).toBe(10);
    store.rangeText += ',1';
    store.edits.useRange();
    expect(store.error()).toBe(adjustmentLimit);
    expect(store.draft()!.manifest.pages.length).toBe(10);
    let serial = 0;
    Reflect.set(
      api,
      'uploadImport',
      vi.fn((current: ImportDraft) =>
        of({
          ...structuredClone(current),
          sources: [...current.sources, { ...photo, id: 'new' + ++serial }],
        }),
      ),
    );
    await store.transfer.uploadFiles([new File(['photo'], 'photo.jpg', { type: 'image/jpeg' })]);
    expect(serial).toBe(0);
    expect(store.error()).toContain('A score can hold 10 photos');
    // Some pickers do not provide a MIME type. Use the server's detection then.
    const files = [new File(['photo'], 'photo.jpg')];
    await store.transfer.uploadFiles(files);
    expect(store.error()).toContain('A score can hold 10 photos');
    store.selected.set(0);
    await store.transfer.uploadFiles(files, true);
    expect(store.page?.sourceId).toBe('new2');
    expect(store.error()).toBe('');
    store.draft()!.manifest.pages.push({ id: 'plain', page: 0, sourceId: pdfSource.id });
    store.selected.set(10);
    await store.transfer.uploadFiles(files, true);
    expect(store.page?.sourceId).toBe(pdfSource.id);
    expect(store.error()).toContain(adjustmentLimit);
    expect(reworkedPages(store.draft()!)).toBe(10);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { of, throwError } from 'rxjs';
import { ImportDraft, MAX_PREPARED_PAGES } from '../../core/models';
import { draftDescription, hasDraftContent } from '../../core/import-drafts';
import { draft, pdfSource, photo, createPrepareChild } from './prepare-testing';
import { PrepareSourceComponent } from './prepare-source.component';
import { nextStep } from './prepare.store';
import { initialLimitNotice } from './prepare-transfer';

function pdf(count: number): ImportDraft {
  return {
    ...structuredClone(draft),
    sources: [{ ...pdfSource, pageCount: count }],
    manifest: {
      version: 1,
      pages: Array.from({ length: Math.min(count, MAX_PREPARED_PAGES) }, (_, page) => ({
        page,
        id: String(page),
        sourceId: pdfSource.id,
      })),
    },
  };
}
const photos = {
  ...pdf(1),
  sources: [photo],
  manifest: { version: 1 as const, pages: [{ page: 0, id: 'first', sourceId: photo.id }] },
};
describe('Choosing the next screen', () => {
  it.each([
    ['empty', draft, 'source'],
    ['existing empty', { ...draft, pieceId: 'existing' }, 'source'],
    ['existing PDF', { ...pdf(1), pieceId: 'existing' }, 'pages'],
    ['photo', photos, 'pages'],
    [
      'mixed',
      {
        ...pdf(1),
        sources: [pdfSource, photo],
        manifest: {
          version: 1 as const,
          pages: [...pdf(1).manifest.pages, ...photos.manifest.pages],
        },
      },
      'pages',
    ],
    ['short PDF', pdf(1), 'details'],
    ['full PDF', pdf(200), 'details'],
    ['oversize PDF', pdf(201), 'pages'],
  ] satisfies [string, ImportDraft, string][])('%s', (_, d, expected) =>
    expect(nextStep(d)).toBe(expected),
  );
  it('recognizes a combined selection truncated across two PDFs on resume', () => {
    const d = pdf(200);
    d.sources.push({ ...pdfSource, id: 'second' });
    expect(initialLimitNotice(d)).toContain('some were not added');
    expect(nextStep(d)).toBe('pages');
  });
  it('keeps the Pages workspace open when replacing an existing PDF or adding files there', async () => {
    const { store, api } = await createPrepareChild(PrepareSourceComponent);
    vi.spyOn(store.preview, 'render').mockResolvedValue();
    vi.spyOn(store, 'renderThumbnails').mockResolvedValue();
    const d = { ...pdf(1), pieceId: 'piece' };
    store.draft.set(d);
    store.step.set('pages');
    const replacement = { ...pdfSource, id: 'replacement', pageCount: 3 };
    Reflect.set(
      api,
      'uploadImport',
      vi.fn(() => of({ ...d, sources: [pdfSource, replacement] })),
    );
    await store.transfer.uploadFiles([new File(['x'], 'replacement.pdf')], true);
    expect(store.step()).toBe('pages');
    expect(store.draft()?.pieceId).toBe('piece');
    expect(store.page?.sourceId).toBe('replacement');
    expect(store.renderThumbnails).toHaveBeenCalled();
    expect(store.error()).toContain('only page 1 of 3');
  });
  it('accepts photos dropped alongside rejected files and explains what was skipped', async () => {
    const { store, api } = await createPrepareChild(PrepareSourceComponent);
    vi.spyOn(store.preview, 'render').mockResolvedValue();
    vi.spyOn(store, 'renderThumbnails').mockResolvedValue();
    const upload = vi.fn(() => of(photos));
    Reflect.set(api, 'uploadImport', upload);
    const jpeg = new File(['x'], 'photo.jpeg', { type: 'image/jpeg' });
    await store.transfer.drop({
      preventDefault: vi.fn(),
      dataTransfer: { files: [jpeg, new File(['x'], 'notes.txt')] },
    } as unknown as DragEvent);
    expect(upload).toHaveBeenCalledOnce();
    expect(store.step()).toBe('pages');
    expect(store.error()).toContain('Only PDF, JPEG and PNG');
  });
  it('reviews an incomplete PDF drop before naming it', async () => {
    const { store, api } = await createPrepareChild(PrepareSourceComponent);
    vi.spyOn(store.preview, 'render').mockResolvedValue();
    vi.spyOn(store, 'renderThumbnails').mockResolvedValue();
    Reflect.set(
      api,
      'uploadImport',
      vi.fn(() => of(pdf(2))),
    );
    const files = [
      new File(['x'], 'a.pdf', { type: 'application/pdf' }),
      new File(['x'], 'notes.txt'),
    ];
    await store.transfer.drop({
      preventDefault: vi.fn(),
      dataTransfer: { files },
    } as unknown as DragEvent);
    expect(store.step()).toBe('pages');
    expect(store.error()).toContain('Other files were skipped');
    await store.backFromPages();
    await store.continue();
    expect(store.step()).toBe('pages');
  });
  it('keeps partially uploaded files visible for review with a warning', async () => {
    const { store, api } = await createPrepareChild(PrepareSourceComponent);
    vi.spyOn(store.preview, 'render').mockResolvedValue();
    vi.spyOn(store, 'renderThumbnails').mockResolvedValue();
    Reflect.set(
      api,
      'uploadImport',
      vi
        .fn()
        .mockReturnValueOnce(of(pdf(1)))
        .mockReturnValueOnce(throwError(() => new Error('network'))),
    );
    await store.transfer.uploadFiles([new File(['x'], 'a.pdf'), new File(['y'], 'b.pdf')]);
    expect(store.step()).toBe('pages');
    expect(store.error()).toContain('Pages already added remain');
    expect(store.draft()?.manifest.pages).toHaveLength(1);
  });
  it('hides empty drafts and describes pages, photos and searches', () => {
    const blank = { ...draft, metadata: { ...draft.metadata, title: '' } };
    expect(hasDraftContent(blank)).toBe(false);
    expect(hasDraftContent({ ...blank, imslpQuery: 'prelude' })).toBe(true);
    expect(draftDescription({ ...photos, sourceKinds: { photo: photo.mime } })).toBe('1 photo');
    expect(draftDescription(pdf(4))).toBe('4 pages');
    expect(draftDescription(draft)).toBe('No pages yet');
  });
});

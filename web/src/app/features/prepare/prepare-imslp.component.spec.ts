import { ComponentFixture } from '@angular/core/testing';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IMSLPWork, ImportAsset, ImportDraft, PieceInput } from '../../core/models';
import { PrepareComponent } from './prepare.component';
import { PrepareStore } from './prepare.store';
import {
  PrepareApiMock,
  cleanUpImslpFixture,
  createImslpFixture,
  draft,
  imslpPanel,
  imslpResultButton,
  nocturne,
  prelude,
} from './prepare-testing';

describe('PrepareImslpComponent', () => {
  let fixture: ComponentFixture<PrepareComponent>;
  let store: PrepareStore;
  let api: PrepareApiMock;
  let openWindow: ReturnType<typeof vi.spyOn>;

  const panel = () => imslpPanel(fixture);
  /** A draft with no title or composer, so only IMSLP can fill them. */
  const showBlankDraft = () =>
    store.draft.set({
      ...structuredClone(draft),
      metadata: { ...structuredClone(draft.metadata), title: '', composer: '' },
    });
  /** Answers every search with `works` and runs one for them. */
  const search = (...works: IMSLPWork[]) => {
    api.searchIMSLP.mockReturnValue(of({ status: 'ready', results: works }));
    store.imslp.query = 'music';
    store.imslp.find();
  };

  beforeEach(async () => {
    ({ fixture, store, api, openWindow } = await createImslpFixture());
  });

  afterEach(() => cleanUpImslpFixture(openWindow));

  it('keeps work search fallback and prefills selected IMSLP metadata in the same draft', () => {
    search(prelude);
    fixture.detectChanges();
    expect(api.searchIMSLP).toHaveBeenCalledWith('music');
    expect(fixture.nativeElement.textContent).toContain('Add downloaded PDF');
    void panel().selectWork(prelude);
    expect(store.draft()?.metadata).toMatchObject({
      title: 'Draft score',
      composer: 'Example, Ada',
      sourceUrl: prelude.url,
    });
    expect(store.imslp.link).toBe(prelude.url);
  });

  it('does not select a work while uploading or finalizing', () => {
    search(prelude);
    for (const state of ['busy', 'finalizing'] as const) {
      store[state].set(true);
      fixture.detectChanges();
      expect(imslpResultButton(fixture, prelude).disabled).toBe(true);
      void panel().selectWork(prelude);
      expect(store.draft()?.metadata).toEqual(draft.metadata);
      expect(store.imslp.link).toBe('');
      expect(openWindow).not.toHaveBeenCalled();
      store[state].set(false);
    }
    fixture.detectChanges();
    expect(imslpResultButton(fixture, prelude).disabled).toBe(false);
  });

  it('updates only auto-owned fields when switching IMSLP works', () => {
    showBlankDraft();
    search(prelude, nocturne);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain("Showing IMSLP's top matches");

    void panel().selectWork(prelude);
    expect(store.draft()?.metadata).toMatchObject({
      title: prelude.title,
      composer: prelude.composer,
      sourceUrl: prelude.url,
    });
    void panel().selectWork(nocturne);
    expect(store.draft()?.metadata).toMatchObject({
      title: nocturne.title,
      composer: nocturne.composer,
      sourceUrl: nocturne.url,
    });

    store.updateMetadata('title', 'My printed edition');
    void panel().selectWork(prelude);
    expect(store.draft()?.metadata).toMatchObject({
      title: 'My printed edition',
      composer: prelude.composer,
      sourceUrl: prelude.url,
    });
    store.updateMetadata('composer', 'Teacher attribution');
    void panel().selectWork(nocturne);
    expect(store.draft()?.metadata).toMatchObject({
      title: 'My printed edition',
      composer: 'Teacher attribution',
      sourceUrl: nocturne.url,
    });
  });

  it.each<{
    name: string;
    edits: ['title' | 'composer', string][];
    metadata: Partial<PieceInput>;
    autoFill: NonNullable<ImportDraft['imslpAutoFill']>;
  }>([
    {
      name: 'keeps IMSLP-filled fields IMSLP-owned',
      edits: [],
      metadata: { title: nocturne.title, composer: nocturne.composer },
      autoFill: { title: nocturne.title, composer: nocturne.composer },
    },
    {
      name: 'preserves manually edited fields',
      edits: [
        ['title', 'My printed edition'],
        ['composer', ''],
      ],
      metadata: { title: 'My printed edition', composer: '' },
      autoFill: { titleEdited: true, composerEdited: true },
    },
  ])('$name across saving and resuming the draft', async ({ edits, metadata, autoFill }) => {
    showBlankDraft();
    search(prelude, nocturne);
    void panel().selectWork(prelude);
    for (const [field, value] of edits) store.updateMetadata(field, value);
    await store.persist();
    api.importDraft.mockReturnValue(of(structuredClone(store.draft()!)));
    await store.load();
    void panel().selectWork(nocturne);
    expect(store.draft()?.metadata).toMatchObject({ ...metadata, sourceUrl: nocturne.url });
    expect(store.draft()?.imslpAutoFill).toMatchObject(autoFill);
  });

  it('opens a draft that arrived with its PDF, as from Send to Noted, on the Pages step', async () => {
    vi.spyOn(store.preview, 'render').mockResolvedValue();
    const source = {
      id: 'shared-pdf',
      filename: 'IMSLP01240-Debussy_-_Clair_de_lune.pdf',
      mime: 'application/pdf',
      pageCount: 2,
    } as ImportAsset;
    const shared: ImportDraft = {
      ...structuredClone(draft),
      metadata: {
        ...structuredClone(draft.metadata),
        title: 'Clair de lune',
        composer: 'Debussy, Claude',
        sourceUrl: 'https://imslp.org/wiki/Clair_de_lune_(Debussy,_Claude)',
      },
      imslpAutoFill: { title: 'Clair de lune', composer: 'Debussy, Claude' },
      sources: [source],
      manifest: {
        version: 1,
        pages: [
          { id: 'p1', sourceId: source.id, page: 0 },
          { id: 'p2', sourceId: source.id, page: 1 },
        ],
      },
    };
    api.importDraft.mockReturnValue(of(structuredClone(shared)));
    await store.load();
    fixture.detectChanges();
    expect(store.step()).toBe('pages');
    expect(store.imslp.link).toBe(shared.metadata.sourceUrl);
    expect(store.imslp.added()).toEqual([]);
    const next = [...fixture.nativeElement.querySelectorAll('footer .btn-primary')].find(
      (button: HTMLButtonElement) => button.textContent?.includes('Continue'),
    ) as HTMLButtonElement;
    expect(next.disabled).toBe(false);
  });

  it('updates pasted IMSLP work metadata when the work link changes after resume', async () => {
    showBlankDraft();
    store.imslp.link = prelude.url;
    store.applyIMSLP();
    expect(store.draft()?.metadata).toMatchObject({
      title: 'Prelude',
      composer: 'Example, Ada',
    });
    await store.persist();
    api.importDraft.mockReturnValue(of(structuredClone(store.draft()!)));
    await store.load();
    store.imslp.link = nocturne.url;
    store.applyIMSLP();
    expect(store.draft()?.metadata).toMatchObject({
      title: 'Nocturne',
      composer: 'Sample, Bea',
      sourceUrl: store.imslp.link,
    });
  });

  it('replaces an auto-owned filename fallback with a selected work title', () => {
    showBlankDraft();
    store.imslp.link = 'https://imslp.org/wiki/(Composer,_Name)';
    store.applyIMSLP();
    expect(store.draft()?.imslpAutoFill?.title).toBe('');
    // This is the draft returned by UploadImportSource after its filename fallback.
    store.draft.update((d) =>
      d
        ? {
            ...d,
            metadata: { ...d.metadata, title: 'from-book' },
            imslpAutoFill: { ...d.imslpAutoFill, title: 'from-book' },
          }
        : null,
    );
    search(nocturne);
    void panel().selectWork(nocturne);
    expect(store.draft()?.metadata).toMatchObject({
      title: nocturne.title,
      sourceUrl: nocturne.url,
    });
  });
});

import { ComponentFixture } from '@angular/core/testing';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportAsset, ImportDraft } from '../../core/models';
import { PrepareComponent } from './prepare.component';
import { PrepareStore } from './prepare.store';
import {
  PrepareApiMock,
  cleanUpImslpFixture,
  createImslpFixture,
  draft,
  imslpPanel,
  imslpResultButton,
  prelude,
  typeImslpQuery,
} from './prepare-testing';

describe('PrepareImslpComponent chosen work and drop', () => {
  let fixture: ComponentFixture<PrepareComponent>;
  let store: PrepareStore;
  let api: PrepareApiMock;
  let openWindow: ReturnType<typeof vi.spyOn>;

  const text = () => fixture.nativeElement.textContent as string;
  const panel = () => imslpPanel(fixture);

  beforeEach(async () => {
    ({ fixture, store, api, openWindow } = await createImslpFixture());
  });

  afterEach(() => cleanUpImslpFixture(openWindow));

  it('opens the chosen work on IMSLP, prefills, persists and offers Change', async () => {
    store.draft.set({
      ...structuredClone(draft),
      metadata: { ...structuredClone(draft.metadata), title: '', composer: '' },
    });
    api.searchIMSLP.mockReturnValue(of({ status: 'ready', results: [prelude] }));
    typeImslpQuery(store, 'Prelude');
    vi.advanceTimersByTime(350);
    fixture.detectChanges();
    imslpResultButton(fixture, prelude).click();
    expect(openWindow).toHaveBeenCalledWith(prelude.url, '_blank', 'noopener,noreferrer');
    expect(store.draft()?.metadata).toMatchObject({
      title: 'Prelude',
      composer: 'Example, Ada',
      sourceUrl: prelude.url,
    });
    expect(store.imslp.link).toBe(prelude.url);
    await vi.runOnlyPendingTimersAsync();
    expect(api.updateImport).toHaveBeenCalledTimes(1);
    expect(api.updateImport.mock.calls[0][0].metadata.sourceUrl).toBe(prelude.url);

    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.chosen-title').textContent).toContain('Prelude');
    expect(text()).toContain('Title and composer filled from IMSLP');
    expect(text()).toContain('IMSLP opened in a new tab');
    // Send to Noted always starts a new draft, so this panel does not offer it.
    expect(text()).toContain('Waiting for your PDF. Drop it here, or use Add downloaded PDF.');
    expect(text()).not.toContain('Send to Noted');
    expect(fixture.nativeElement.querySelector('input[type="search"]')).toBeNull();

    const change = fixture.nativeElement.querySelector('.chosen-work button') as HTMLButtonElement;
    change.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const search = fixture.nativeElement.querySelector('input[type="search"]');
    expect(document.activeElement).toBe(search);
    expect(store.imslp.query).toBe('Prelude');
    expect(store.imslp.results()).toEqual([prelude]);
    expect(store.draft()?.metadata.sourceUrl).toBe(prelude.url);

    store.updateMetadata('title', 'My edition');
    store.imslp.changing.set(false);
    fixture.detectChanges();
    expect(text()).toContain('Composer filled from IMSLP');
    expect(text()).not.toContain('Title and composer filled from IMSLP');
  });

  it('adds a dropped IMSLP PDF through the upload path and stays on Source', async () => {
    vi.spyOn(store.preview, 'render').mockResolvedValue();
    store.draft.update((d) =>
      d ? { ...d, metadata: { ...d.metadata, sourceUrl: prelude.url } } : null,
    );
    store.imslp.link = prelude.url;
    const source: ImportAsset = {
      id: 'imslp-file',
      filename: 'IMSLP01240-Example_-_Prelude.pdf',
      mime: 'application/pdf',
      size: 1,
      checksum: 'imslp-file',
      pageCount: 1,
      width: 0,
      height: 0,
    };
    const uploadImport = vi.fn((current: ImportDraft) => {
      const id = `imslp-${current.revision}`;
      return of({
        ...structuredClone(current),
        revision: current.revision + 1,
        sources: [...current.sources, { ...source, id }],
        manifest: {
          version: 1 as const,
          pages: [...current.manifest.pages, { id: `page-${id}`, sourceId: id, page: 0 }],
        },
      });
    });
    Reflect.set(api, 'uploadImport', uploadImport);
    fixture.detectChanges();
    const article = fixture.nativeElement.querySelector('article.imslp') as HTMLElement;
    const drag = (types: string[], files: File[] = []) =>
      ({
        preventDefault: vi.fn(),
        currentTarget: article,
        relatedTarget: null,
        dataTransfer: { types, files, dropEffect: 'none' },
      }) as unknown as DragEvent;

    const over = drag(['Files']);
    panel().dragOver(over);
    fixture.detectChanges();
    expect(over.preventDefault).toHaveBeenCalled();
    expect(article.querySelector('.imslp-drop.hot')?.textContent).toContain('Release to add');
    panel().dragLeave(drag(['Files']));
    expect(store.imslp.dropHot()).toBe(false);

    await panel().drop(drag(['Files'], [new File(['x'], 'notes.txt')]));
    expect(store.error()).toBe('Only PDF files can be dropped here.');
    expect(uploadImport).not.toHaveBeenCalled();
    store.error.set('');

    const file = new File(['%PDF-'], 'IMSLP01240-Example_-_Prelude.pdf', {
      type: 'application/pdf',
    });
    await panel().drop(drag(['Files'], [file]));
    expect(uploadImport).toHaveBeenCalledWith(expect.anything(), file);
    expect(store.step()).toBe('source');
    expect(store.error()).toBe('');
    fixture.detectChanges();
    expect(text()).toContain('IMSLP01240-Example_-_Prelude.pdf');
    expect(text()).toContain("IMSLP file 01240, by the chosen work's composer.");
    const continueButton = Array.from(
      fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).find((button) => button.textContent?.trim() === 'Continue')!;
    expect(continueButton.disabled).toBe(false);

    // A mixed drop uploads the PDF and still reports the skipped file.
    const second = new File(['%PDF-'], 'second.pdf', { type: 'application/pdf' });
    await panel().drop(
      drag(['Files'], [second, new File(['png'], 'cover.png', { type: 'image/png' })]),
    );
    expect(uploadImport).toHaveBeenLastCalledWith(expect.anything(), second);
    expect(uploadImport).toHaveBeenCalledTimes(2);
    expect(store.error()).toBe('Only PDF files can be dropped here.');
  });
});

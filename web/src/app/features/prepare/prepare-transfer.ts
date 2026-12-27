import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../../core/api.service';
import { ImportDraft, MAX_PREPARED_PAGES, MAX_REWORKED_PAGES } from '../../core/models';
import { measureAsync } from '../../core/performance';
import { isProcessingStopped, preparedPhotoKey } from './prepare-processing';
import { adjustmentLimit, reworkedPages } from './prepare-page-edits';
import type { PrepareStore } from './prepare.store';

function pdfLimit(total: number): string {
  return `This PDF has ${total} pages. Noted took the first ${MAX_PREPARED_PAGES}. Use Choose source pages to pick others.`;
}

// Send to Noted creates the draft before Prepare opens. Only describe the
// first pages when they are still the actual selection.
export function initialLimitNotice(d: ImportDraft): string {
  const [source] = d.sources;
  const pages = d.manifest.pages;
  if (pages.length !== MAX_PREPARED_PAGES) return '';
  let index = 0;
  for (const asset of d.sources) {
    for (let page = 0; page < asset.pageCount; page++) {
      if (index === pages.length)
        return d.sources.length === 1 ? pdfLimit(source.pageCount) : pageLimit;
      const selected = pages[index++];
      if (selected.sourceId !== asset.id || selected.page !== page) return '';
    }
  }
  return '';
}

const pageLimit = `A score can hold ${MAX_PREPARED_PAGES} pages, so some were not added. Use Choose source pages to pick others.`;
function photoLimitNotice(d: ImportDraft, replaceID?: string): string {
  if (reworkedPages(d, replaceID) < MAX_REWORKED_PAGES) return '';
  if (replaceID) return `The page was not replaced. ${adjustmentLimit}`;
  const photos = new Set(d.sources.filter((a) => a.mime.startsWith('image/')).map((a) => a.id));
  const count = d.manifest.pages.filter((p) => photos.has(p.sourceId)).length;
  return count >= MAX_REWORKED_PAGES
    ? `A score can hold ${MAX_REWORKED_PAGES} photos, so some were not added.`
    : `Some photos were not added. ${adjustmentLimit}`;
}

/**
 * The two operations that move the draft's bytes: adding or replacing pages from
 * uploaded files, and the final assembly that saves the prepared PDF to the library.
 */
export class PrepareTransfer {
  /** True while files are being added; a cancel then stops the remaining ones. */
  uploading = false;
  private skipRemainingUploads = false;
  private uploadGeneration = 0;
  private replaceID?: string;

  constructor(private readonly store: PrepareStore) {}

  async upload(event: Event, replace = false) {
    if (this.store.busy()) return;
    const input = event.target as HTMLInputElement,
      files = Array.from(input.files ?? []);
    input.value = '';
    await this.uploadFiles(files, replace);
  }

  async drop(event: DragEvent) {
    event.preventDefault();
    this.store.imslp.dropHot.set(false);
    if (this.store.busy() || !this.store.draft()) return;
    const files = Array.from(event.dataTransfer?.files ?? []);
    const accepted = files.filter(
      (f) =>
        ['application/pdf', 'image/jpeg', 'image/png'].includes(f.type) ||
        (!f.type && /[.](pdf|jpe?g|png)$/i.test(f.name)),
    );
    const skipped =
      accepted.length < files.length
        ? 'Only PDF, JPEG and PNG files can be added. Other files were skipped.'
        : '';
    if (!accepted.length && skipped) this.store.error.set(skipped);
    else await this.uploadFiles(accepted, false, skipped);
  }

  async uploadFiles(files: File[], replace = false, skipped = '') {
    const store = this.store;
    if (store.busy() || !files.length) return;
    const fromSource = store.step() === 'source';
    const initialSources = store.draft()!.sources.length;
    store.busy.set(true);
    store.error.set('');
    this.uploading = true;
    this.skipRemainingUploads = false;
    this.syncCancellable();
    const uploadGeneration = ++this.uploadGeneration;
    const notices = new Set<string>();
    if (skipped) notices.add(skipped);
    try {
      store.applyIMSLP();
      await store.persist();
      this.replaceID = replace ? store.page?.id : undefined;
      for (const [i, file] of files.entries()) {
        if (uploadGeneration !== this.uploadGeneration) break;
        const d = store.draft()!;
        // Skip known excess photos before uploading. The server checks the
        // actual bytes, so also check its result for missing or inaccurate MIME types.
        if (file.type === 'image/jpeg' || file.type === 'image/png') {
          const notice = photoLimitNotice(d, this.replaceID);
          if (notice) {
            notices.add(notice);
            continue;
          }
        }
        if (file.size > d.maxFileBytes)
          throw Error(
            `${file.name} exceeds the ${Math.round(d.maxFileBytes / 1048576)} MiB file limit.`,
          );
        store.progress.set(`Adding ${i + 1} of ${files.length}: ${file.name}`);
        const oldCount = d.manifest.pages.length;
        const next = await firstValueFrom(store.api.uploadImport(d, file));
        const incoming = next.sources.find(
          (source) => !d.sources.some((old) => old.id === source.id),
        );
        if (!incoming) throw Error('Uploaded source was not received.');
        const addedCount = next.manifest.pages.length - oldCount;
        const photo = incoming.mime.startsWith('image/');
        const notice = photo ? photoLimitNotice(d, this.replaceID) : '';
        // Only changes to the manifest should create an Undo step.
        if (addedCount || (this.replaceID && !notice)) store.edits.remember();
        store.draft.set(next);
        store.rangeSourceId ||= next.sources[0]?.id || '';
        if (notice) {
          notices.add(notice);
          continue;
        }
        if (!this.replaceID && addedCount < incoming.pageCount) {
          notices.add(!oldCount && !photo ? pdfLimit(incoming.pageCount) : pageLimit);
          if (!photo) store.rangeSourceId = incoming.id;
          if (!addedCount) continue;
        }
        if (this.replaceID) {
          if (incoming.pageCount > 1) {
            notices.add(
              `Replace page used only page 1 of ${incoming.pageCount}. Use Choose source pages to pick others.`,
            );
            store.rangeSourceId = incoming.id;
          }
          const target = next.manifest.pages.findIndex((p) => p.id === this.replaceID);
          if (target < 0) throw Error('Replacement source was not received.');
          next.manifest.pages = next.manifest.pages.filter((page) => page.sourceId !== incoming.id);
          next.manifest.pages[target] = { id: this.replaceID, sourceId: incoming.id, page: 0 };
          store.mark();
          await store.persist();
          store.preview.renderer.releaseDisplayRaster();
          store.preview.reconcileKeys();
          this.replaceID = undefined;
        } else {
          store.selected.set(Math.min(oldCount, next.manifest.pages.length - 1));
        }
      }
      if (this.skipRemainingUploads)
        notices.add('Remaining uploads cancelled. Check the pages before continuing.');
      await this.reviewUploads(fromSource, !!notices.size);
      if (notices.size) store.error.update((error) => [...notices, error].join(' ').trim());
    } catch (e) {
      notices.add(errorMessage(e) + ' Pages already added remain in this draft.');
      if (store.draft()!.sources.length > initialSources)
        await this.reviewUploads(fromSource, true);
      store.error.set([...notices].join(' '));
    } finally {
      this.uploading = false;
      this.skipRemainingUploads = false;
      this.syncCancellable();
      store.busy.set(false);
      store.progress.set('');
    }
  }

  private async reviewUploads(fromSource: boolean, omitted: boolean) {
    const store = this.store;
    if (store.destroyed) return;
    if (fromSource) store.advanceFromSource(omitted);
    // Refresh the rail now and after layout even if we were already on Pages.
    // Replacement keeps the page ID but changes its source.
    else store.setStep('pages');
    store.preview.reconcileKeys();
    await store.preview.render();
  }

  /** Builds the final PDF in the worker, saves it as a piece, and follows the requested save action. */
  async save(play = true) {
    const store = this.store,
      d = store.draft();
    if (!d || d.finalized || store.busy() || store.finalizing()) return;
    try {
      store.applyIMSLP();
    } catch (e) {
      store.error.set(errorMessage(e));
      return;
    }
    store.finalizing.set(true);
    store.preview.invalidate();
    store.busy.set(true);
    store.error.set('');
    store.progress.set('Preparing score');
    try {
      await store.persist();
      const current = structuredClone(store.draft()!);
      const prepared: { key: string; bytes: ArrayBuffer }[] = [];
      const preparedKeys = current.manifest.pages.map((page) => {
        const source = current.sources.find((item) => item.id === page.sourceId);
        return source?.mime.startsWith('image/') ? preparedPhotoKey(source, page) : '';
      });
      for (const key of new Set(preparedKeys.filter(Boolean))) {
        const bytes = store.preview.takePrepared(key);
        if (bytes) prepared.push({ key, bytes });
      }
      const transfer = prepared.map((item) => item.bytes);
      const response = await measureAsync('noted.intake.final-assembly', () =>
        store.preview.runWorker(
          {
            kind: 'build',
            draftId: current.id,
            sources: current.sources,
            manifest: current.manifest,
            prepared,
            preparedKeys,
          },
          true,
          transfer,
        ),
      );
      const bytes = response.bytes;
      if (!bytes) throw Error('Prepared PDF was not returned.');
      if (bytes.byteLength > current.maxFileBytes)
        throw Error(
          'Prepared PDF exceeds the file limit. Remove pages or use smaller images; your draft is retained.',
        );
      const piece = await measureAsync('noted.intake.finalize', () =>
        firstValueFrom(
          store.api.finalizeImport(current, new Blob([bytes], { type: 'application/pdf' })),
        ),
      );
      store.dirty = false;
      store.draft.update((d) => (d ? { ...d, finalized: true, pieceId: piece.id } : null));
      store.completed.set(piece);
      if (piece.duplicateOf) {
        setTimeout(() => store.views.completionHeading?.nativeElement.focus());
      } else if (play) {
        await store.router.navigate(['/reader', piece.id]);
      } else {
        await store.router.navigate(['/'], { info: { justSaved: piece.id } });
      }
    } catch (e) {
      store.error.set(
        isProcessingStopped(e) && e.reason === 'cancelled'
          ? 'Processing cancelled. Your draft and originals are retained.'
          : errorMessage(e),
      );
    } finally {
      store.finalizing.set(false);
      store.busy.set(false);
      store.progress.set('');
    }
  }

  cancel() {
    const store = this.store;
    if (!store.cancellable()) return;
    if (this.uploading) {
      this.uploadGeneration++;
      this.skipRemainingUploads = true;
      this.syncCancellable();
      store.progress.set('Finishing the current upload; remaining files cancelled.');
      return;
    }
    store.preview.cancelWorker();
    this.uploadGeneration++;
    this.syncCancellable();
    if (store.finalizing()) return;
    store.busy.set(false);
    store.progress.set('');
    store.error.set('Processing cancelled. Your draft and originals are retained.');
  }

  syncCancellable(): void {
    this.store.cancellable.set(
      (this.uploading && !this.skipRemainingUploads) ||
        (this.store.busy() && this.store.preview.foreground),
    );
  }
}

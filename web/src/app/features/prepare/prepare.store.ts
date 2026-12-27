import { ElementRef, Injectable, OnDestroy, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiService, errorMessage } from '../../core/api.service';
import { FinalizeResult, ImportDraft, PageEdit, PieceInput } from '../../core/models';
import { hasDraftContent } from '../../core/import-drafts';
import { EdgeEditor } from './prepare-edge-editor';
import type { PrepareEdgesComponent } from './prepare-edges.component';
import { ImslpSearch, isIMSLPWorkLink, linkIMSLPWork } from './prepare-imslp';
import { PageEdits } from './prepare-page-edits';
import { PreparePreview } from './prepare-preview';
import { PrepareStep } from './prepare-rendering';
import { initialLimitNotice, PrepareTransfer } from './prepare-transfer';

/** The DOM the store scrolls, focuses or reads; each child registers its element here. */
export interface PrepareViews {
  surface?: ElementRef<HTMLElement>;
  thumbRail?: ElementRef<HTMLElement>;
  completionHeading?: ElementRef<HTMLElement>;
  edgeEditor?: PrepareEdgesComponent;
  fileInputs?: { open(kind: PrepareFileKind): void };
}

export type PrepareFileKind = 'pdf' | 'photos' | 'add' | 'replace';

/**
 * The state of one Prepare visit and the draft's save lifecycle. The page component
 * provides it, so every child component shares one instance. Page edits, the preview,
 * the edge editor and uploads live in collaborators that read and change this state.
 */
@Injectable()
export class PrepareStore implements OnDestroy {
  readonly api = inject(ApiService);
  readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly views: PrepareViews = {};
  readonly draft = signal<ImportDraft | null>(null);
  readonly completed = signal<FinalizeResult | null>(null);
  readonly step = signal<PrepareStep>('source');
  private omitted = false;
  readonly error = signal('');
  readonly busy = signal(false);
  readonly finalizing = signal(false);
  readonly progress = signal('');
  /** True only while cancel can stop remaining uploads or the processing worker. */
  readonly cancellable = signal(false);
  readonly saved = signal('');
  readonly selected = signal(0);
  readonly selectedIDs = signal<Set<string>>(new Set());
  readonly zoom = signal(1);
  readonly sourceMode = signal('all');
  rangeSourceId = '';
  rangeText = '';
  dirty = false;
  destroyed = false;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private pendingSave?: Promise<void>;
  private discarding = false;
  /** The IMSLP panel's search and link state, kept while the panel is closed. */
  readonly imslp = new ImslpSearch(
    this.api,
    () => this.sourceMode() === 'imslp' && this.step() === 'source',
  );
  readonly edges = new EdgeEditor(this);
  readonly edits = new PageEdits(this);
  readonly transfer = new PrepareTransfer(this);
  readonly preview = new PreparePreview(this);
  readonly thumbs = this.preview.thumbs;

  /** Settles when the draft requested at construction has loaded. */
  readonly ready: Promise<void>;

  constructor() {
    this.ready = this.load();
  }

  get page(): PageEdit | undefined {
    return this.draft()?.manifest.pages[this.selected()];
  }

  get source() {
    return this.draft()?.sources.find((a) => a.id === this.page?.sourceId);
  }

  get isPhoto() {
    return this.source?.mime.startsWith('image/') ?? false;
  }

  get editingEdges() {
    return this.edges.handles() !== null;
  }

  /** Controls that change the draft stay disabled while it is busy or its edges are edited. */
  get locked() {
    return this.busy() || this.editingEdges;
  }

  async load() {
    if (this.locked || this.destroyed) return;
    this.busy.set(true);
    let replaced = false;
    clearTimeout(this.saveTimer);
    try {
      // A reload supersedes local changes, including a failed save. Wait for
      // the in-flight write so its reply cannot rewind the reloaded revision.
      while (this.pendingSave) await this.pendingSave.catch(() => {});
      if (this.destroyed) return;
      const id = this.route.snapshot.paramMap.get('draftId')!;
      const d = await firstValueFrom(this.api.importDraft(id));
      if (this.destroyed) return;
      replaced = true;
      this.dirty = false;
      this.saved.set('');
      this.error.set(initialLimitNotice(d));
      this.omitted = !!this.error();
      if (d.finalized && d.pieceId) {
        await this.router.navigate(['/reader', d.pieceId]);
        return;
      }
      const firstLoad = !this.draft();
      this.draft.set(d);
      this.edits.resetForDraft();
      this.sourceMode.set(
        d.imslpQuery || isIMSLPWorkLink(d.metadata.sourceUrl)
          ? 'imslp'
          : this.route.snapshot.queryParamMap.get('source') || 'all',
      );
      if (firstLoad && this.sourceMode() === 'imslp') {
        // Reloading a draft retains the current query alongside its results.
        this.imslp.query = d.imslpQuery ?? this.route.snapshot.queryParamMap.get('q') ?? '';
      }
      this.rangeSourceId = d.sources[0]?.id || '';
      this.imslp.link = isIMSLPWorkLink(d.metadata.sourceUrl) ? d.metadata.sourceUrl : '';
      this.preview.reconcileKeys();
      this.advanceFromSource();
    } catch (e) {
      this.error.set(errorMessage(e));
      return;
    } finally {
      this.busy.set(false);
      if (!replaced) this.resumeEdits();
    }
    await this.preview.render();
  }

  /** Restore only work interrupted by the lock, never retry a rejected PATCH here. */
  private resumeEdits() {
    if (this.destroyed) return;
    if (this.dirty && this.saveTimer !== undefined) this.mark();
    this.preview.resumeDeferred();
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.imslp.destroy();
    this.preview.destroy();
    clearTimeout(this.saveTimer);
  }

  /** Route departure flushes pending draft edits; a failed save asks before discarding them. */
  async canLeave(): Promise<boolean> {
    if (!this.hasUnsavedChanges()) return true;
    try {
      await this.persist();
      return true;
    } catch (e) {
      this.error.set(errorMessage(e));
      return window.confirm(
        'Your latest draft changes could not be saved. Leave anyway and lose them?',
      );
    }
  }

  /** Closing or reloading the tab cannot await a save: start one and ask the browser to warn. */
  warnBeforeUnload(event: BeforeUnloadEvent) {
    if (!this.hasUnsavedChanges()) return;
    void this.persist().catch((e) => this.error.set(errorMessage(e)));
    event.preventDefault();
    event.returnValue = '';
  }

  private hasUnsavedChanges(): boolean {
    return !this.discarding && (this.dirty || this.pendingSave !== undefined);
  }

  get finishLater() {
    const d = this.draft();
    return !!d && (hasDraftContent(d) || !!this.imslp.query.trim() || !!this.imslp.link.trim());
  }

  setQuery(value: string) {
    this.imslp.query = value;
    this.draft.update((d) => (d ? { ...d, imslpQuery: value } : null));
    this.mark();
  }

  async detailsWithoutPDF() {
    const d = this.draft();
    if (!d || d.sources.length || d.pieceId) return;
    await this.leave(undefined, true);
  }

  async backFromPages() {
    if (this.locked) return;
    if (this.draft()?.pieceId) await this.close();
    else this.setStep('source');
  }

  close() {
    return this.leave();
  }

  async leave(nextDraft?: string, details = false) {
    if (this.locked) return;
    this.busy.set(true);
    try {
      const d = this.draft();
      const cancelEmpty = d && !d.finalized && !this.finishLater;
      if (d && !d.finalized) {
        if (this.imslp.query.trim() && this.imslp.query !== d.imslpQuery)
          this.setQuery(this.imslp.query);
        this.applyIMSLP();
        await this.persist();
        if (cancelEmpty) await firstValueFrom(this.api.cancelImport(this.draft()!));
      }
      if (nextDraft) await this.router.navigate(['/prepare', nextDraft], { replaceUrl: true });
      else if (details)
        await this.router.navigate(['/'], { queryParams: { details: 'new' }, replaceUrl: true });
      else if (cancelEmpty) await this.router.navigate(['/'], { replaceUrl: true });
      else await this.router.navigate(['/']);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
      this.resumeEdits();
    }
  }

  async discard() {
    const d = this.draft();
    if (!d || d.finalized || this.locked) return;
    if (!window.confirm('Discard this draft? Your saved score will remain unchanged.')) return;
    this.busy.set(true);
    this.error.set('');
    this.discarding = true;
    clearTimeout(this.saveTimer);
    try {
      // A failed autosave must not trap the user in a draft they chose to discard.
      await this.pendingSave?.catch(() => {});
      await firstValueFrom(this.api.deleteImport(d.id));
      this.dirty = false;
      await this.router.navigate(['/'], { replaceUrl: true });
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.discarding = false;
      this.busy.set(false);
      // A failed discard retains local edits for an explicit save or retry.
      this.preview.resumeDeferred();
    }
  }

  mark() {
    if (this.discarding || this.finalizing() || this.draft()?.finalized) return;
    this.dirty = true;
    this.saved.set('Unsaved changes');
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(
      () => void this.persist().catch((e) => this.error.set(errorMessage(e))),
      500,
    );
  }

  updateMetadata<K extends keyof PieceInput>(key: K, value: PieceInput[K]): void {
    if (this.finalizing() || this.draft()?.finalized) return;
    if (key === 'sourceUrl') this.imslp.link = isIMSLPWorkLink(String(value)) ? String(value) : '';
    this.draft.update((current) =>
      current
        ? {
            ...current,
            metadata: { ...current.metadata, [key]: value },
            imslpAutoFill:
              key === 'title' || key === 'composer'
                ? {
                    ...current.imslpAutoFill,
                    [key]: undefined,
                    [key === 'title' ? 'titleEdited' : 'composerEdited']: true,
                  }
                : current.imslpAutoFill,
          }
        : null,
    );
    this.mark();
  }

  async persist(): Promise<void> {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    if (this.pendingSave) {
      await this.pendingSave;
      if (this.dirty) return this.persist();
      return;
    }
    const d = this.draft();
    if (!d || d.finalized || !this.dirty || this.discarding) return;
    const snapshot = structuredClone(d);
    this.dirty = false;
    this.pendingSave = (async () => {
      try {
        const updated = await firstValueFrom(this.api.updateImport(snapshot));
        this.draft.update((current) =>
          current ? { ...current, revision: updated.revision, updatedAt: updated.updatedAt } : null,
        );
        this.saved.set(this.dirty ? 'Unsaved changes' : 'Draft saved');
      } catch (e) {
        this.dirty = true;
        throw e;
      } finally {
        this.pendingSave = undefined;
      }
    })();
    await this.pendingSave;
  }

  /** The page rail draws only thumbnails near the viewport. */
  async renderThumbnails(container = this.views.thumbRail?.nativeElement) {
    await this.preview.renderer.renderThumbnails(container);
  }

  advanceFromSource(omitted = false) {
    this.omitted ||= omitted;
    this.setStep(nextStep(this.draft()!, this.omitted));
  }

  setStep(step: PrepareStep): void {
    if (step !== 'source') this.imslp.cancel();
    this.step.set(step);
    if (step === 'details') {
      this.preview.url.set('');
      this.selected.set(0);
      this.preview.compare.set(false);
    }
    if (step !== 'pages') return;
    void this.renderThumbnails();
    setTimeout(() => void this.renderThumbnails());
  }

  chooseSource(mode: string) {
    if (mode !== 'imslp') this.imslp.cancel();
    this.sourceMode.set(mode);
  }

  /** A pasted work link is stored on the draft whenever the Source step moves on. */
  applyIMSLP(): string | undefined {
    if (this.step() !== 'source' || !this.imslp.link.trim()) return;
    const href = linkIMSLPWork(this.draft()!, this.imslp.link);
    this.mark();
    return href;
  }

  async continue() {
    if (this.locked) return;
    this.busy.set(true);
    try {
      this.applyIMSLP();
      await this.persist();
      if (!this.destroyed) {
        if (this.step() === 'source') this.advanceFromSource();
        else this.setStep('details');
        if (this.step() === 'details') await this.preview.render();
      }
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
      this.resumeEdits();
    }
  }
}

export function nextStep(d: ImportDraft, omitted = false): PrepareStep {
  if (!d.manifest.pages.length) return 'source';
  if (
    d.pieceId ||
    omitted ||
    initialLimitNotice(d) ||
    d.sources.some((s) => s.mime.startsWith('image/'))
  )
    return 'pages';
  return 'details';
}

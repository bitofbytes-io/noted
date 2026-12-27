import { draftDescription, hasDraftContent } from '../../core/import-drafts';
import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  computed,
  Injectable,
  inject,
  signal,
  Signal,
  viewChild,
  ChangeDetectionStrategy,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, ROUTER_OUTLET_DATA } from '@angular/router';

import { ListPosition, listPosition, restorePosition } from './library-dom';
import { MatchPartsPipe } from './match-parts.pipe';
import { LucideDownload, LucideFileText, LucideTrash2, LucideX } from '@lucide/angular';
import { firstValueFrom } from 'rxjs';
import { ApiService, errorMessage } from '../../core/api.service';
import { clearLibraryParams } from '../../core/library-address';
import {
  ImportDraft,
  MAX_PREPARED_PAGES,
  Piece,
  PieceInput,
  PieceSummary,
  Session,
} from '../../core/models';
import { fold } from '../../core/search';
import { ComposerFieldComponent } from '../composers/composer-field.component';
import { SuggestionsComponent } from '../suggestions/suggestions.component';

import { LibraryAccountComponent } from './library-account.component';
import { LibraryListItemComponent } from './library-list-item.component';
import { LibraryToolbarComponent } from './library-toolbar.component';
import { LibraryIconComponent } from './library-icon.component';
import { LibraryStore } from './library.store';
import { listeningUrlError } from './library.utils';

type PieceForm = Required<PieceInput>;

@Injectable({ providedIn: 'root' })
class LibraryPosition {
  saved?: ListPosition;
}

@Component({
  selector: 'app-library',
  imports: [
    LibraryIconComponent,
    MatchPartsPipe,
    SuggestionsComponent,
    ComposerFieldComponent,
    LibraryToolbarComponent,
    LibraryListItemComponent,
    LibraryAccountComponent,
    FormsModule,
    LucideDownload,
    LucideFileText,
    LucideTrash2,
    LucideX,
  ],
  providers: [LibraryStore],
  templateUrl: './library.component.html',
  styleUrl: './library.component.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
  // The toolbar and rows look up this host for the search, the rows and open
  // dialogs. The class is the handle: the test renderer does not use the selector.
  host: { class: 'library-page' },
})
export class LibraryComponent {
  protected readonly store = inject(LibraryStore);
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly changes = inject(ChangeDetectorRef);
  private readonly accountPanel = viewChild(LibraryAccountComponent);
  private readonly editor = viewChild<ElementRef<HTMLDialogElement>>('editor');
  protected readonly draftDescription = draftDescription;
  protected readonly drafts = signal<ImportDraft[]>([]);
  protected readonly emptyAtLimit = signal<ImportDraft[]>([]);
  protected readonly clearingEmpty = signal(false);
  protected readonly saving = signal(false);
  protected readonly maxPreparedPages = MAX_PREPARED_PAGES;

  private readonly position = inject(LibraryPosition);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private anchor: ListPosition = { top: 0 };
  private listWidth = 0;
  private readonly indexHeight = signal(0);
  protected readonly currentLetter = signal('');
  protected readonly letters = computed(() => {
    if (!this.store.browsing() || this.visible().length <= 24) return [];
    const letters = [...new Set(this.store.groups().map((group) => group.letter))];
    return letters.length * 22 <= this.indexHeight() ? letters : [];
  });

  protected jump(letter: string, event?: MouseEvent) {
    const list = this.scroller()?.nativeElement;
    if (!list) return;
    const target = Array.from(list.querySelectorAll<HTMLElement>('[data-letter]')).find(
      (el) => el.dataset['letter'] === letter,
    );
    if (!target) return;
    list.scrollTop = target.offsetTop;
    if (event?.detail === 0)
      target.querySelector<HTMLElement>('.open-piece')?.focus({ preventScroll: true });
  }

  protected drag(event: PointerEvent) {
    const strip = event.currentTarget as HTMLElement;
    if (event.type === 'pointerdown') strip.setPointerCapture(event.pointerId);
    if (!strip.hasPointerCapture(event.pointerId)) return;
    const letter = document.elementFromPoint(event.clientX, event.clientY)?.closest('button');
    if (letter && strip.contains(letter)) this.jump(letter.textContent.trim());
  }

  protected onScroll() {
    const list = this.scroller()?.nativeElement;
    if (!list || this.listWidth !== list.clientWidth) return;
    this.anchor = listPosition(list);
    this.trackLetter();
  }

  private trackLetter() {
    const list = this.scroller()?.nativeElement;
    if (!list || !this.letters().length) return;
    let current = this.letters()[0];
    for (const group of list.querySelectorAll<HTMLElement>('[data-letter]')) {
      if (group.offsetTop > list.scrollTop + 8) break;
      current = group.dataset['letter']!;
    }
    this.currentLetter.set(current);
  }

  protected readonly query = this.store.query;
  protected readonly filter = this.store.filter;
  protected readonly searching = this.store.searching;
  protected readonly visible = this.store.visible;
  protected readonly loading = this.store.loading;
  protected readonly error = this.store.error;
  protected readonly session = inject(ROUTER_OUTLET_DATA) as Signal<Session | null>;
  protected readonly signingOut = signal(false);
  /** The whole piece in the details form, with its notes and source. */
  protected editing: Piece | null = null;
  protected form: PieceForm = pieceForm();
  /** Ignores a details read that finishes after another row's details were asked for. */
  private editRequest = 0;

  constructor() {
    afterNextRender(() => {
      const list = this.scroller()!.nativeElement;
      if (typeof ResizeObserver === 'undefined') return;
      this.observer = new ResizeObserver(() => {
        const bottom = parseFloat(getComputedStyle(list).paddingBottom);
        // List padding includes 32px and the device's bottom safe area.
        this.indexHeight.set(list.clientHeight - bottom + 32 - 16);
        this.listWidth = list.clientWidth;
        restorePosition(list, this.anchor);
        this.trackLetter();
      });
      this.observer.observe(list);
      this.observer.observe(list.querySelector('.results')!);
    });
    const info = this.router.currentNavigation()?.extras.info as { justSaved?: string } | undefined;
    let previous = '';
    afterRenderEffect(() => {
      const scroller = this.scroller()?.nativeElement;
      if (!scroller || this.loading()) return;
      const key = JSON.stringify([this.query(), this.filter()]);
      if (key !== previous) {
        this.anchor = (!previous && this.position.saved) || { top: 0 };
        this.position.saved = undefined;
        restorePosition(scroller, this.anchor);
        if (!previous && info?.justSaved) {
          const row = scroller.querySelector<HTMLElement>(
            `.piece-row[data-row="${CSS.escape(info.justSaved)}"]`,
          );
          if (row) {
            scroller.scrollTop +=
              row.getBoundingClientRect().top -
              scroller.getBoundingClientRect().top -
              (scroller.clientHeight - row.offsetHeight) / 2;
            row.classList.add('just-saved');
            row.querySelector<HTMLElement>('.open-piece')?.focus({ preventScroll: true });
            this.anchor = listPosition(scroller);
          }
        }
        previous = key;
      }
      // Both sections can change height after the pieces load. Track each
      // independently so a late reader save also preserves the visible row.
      if (this.store.browsing()) {
        const drafts = this.drafts();
        const recent = this.store.recents();
        if ((drafts.length || recent.length) && this.anchor.id)
          restorePosition(scroller, this.anchor);
      }
      this.trackLetter();
    });

    afterNextRender(() => {
      // The address is written again by the store, without details=new.
      if (this.route.snapshot.queryParamMap.get('details') === 'new') this.openCreate();
    });
    void this.loadDrafts();
  }

  private observer?: ResizeObserver;
  ngOnDestroy() {
    this.observer?.disconnect();
  }
  /** Loads the whole library from the server: on opening, and after a save or delete. */
  load(): Promise<void> {
    return this.store.load();
  }

  protected openAccount(): void {
    this.accountPanel()?.open();
  }

  async logout(): Promise<void> {
    if (this.signingOut()) return;
    this.signingOut.set(true);
    try {
      await firstValueFrom(this.api.logout());
      clearLibraryParams();
      // Drop the search from the address too, so the next account is not returned to it.
      window.location.replace('/');
    } catch (error) {
      this.error.set(errorMessage(error));
      this.signingOut.set(false);
    }
  }

  async loadDrafts(): Promise<void> {
    try {
      const drafts = await firstValueFrom(this.api.imports());
      this.drafts.set(drafts.filter(hasDraftContent));
      // Back and closed tabs can leave empty drafts behind. Keep those out of
      // the list, but allow recovery at the server's 20-open-draft limit.
      this.emptyAtLimit.set(drafts.length >= 20 ? drafts.filter((d) => !hasDraftContent(d)) : []);
    } catch {
      /* Library remains usable if drafts are temporarily unavailable. */
    }
  }

  protected async clearEmptyDrafts() {
    const empty = this.emptyAtLimit();
    if (!empty.length || this.clearingEmpty()) return;
    if (
      !window.confirm(
        'Cancel all empty drafts, including those open on other devices? Drafts with files or saved details will stay.',
      )
    )
      return;
    this.clearingEmpty.set(true);
    this.error.set('');
    try {
      for (const draft of empty) await firstValueFrom(this.api.cancelImport(draft));
    } catch (error) {
      // Cancel checks both revision and content under lock, so an edit in
      // another tab wins. Refresh the list before offering another attempt.
      this.error.set(errorMessage(error));
    } finally {
      this.emptyAtLimit.set([]);
      await this.loadDrafts();
      this.clearingEmpty.set(false);
    }
  }

  /** A saved score longer than the preparation limit cannot be opened in Prepare. */
  protected tooLongToPrepare(piece: Piece | null): boolean {
    return (piece?.pdf?.pageCount ?? 0) > MAX_PREPARED_PAGES;
  }

  /** Opens Prepare for the piece, which is how a PDF is added, edited or replaced. */
  async editPages(): Promise<void> {
    if (!this.editing || this.saving() || this.tooLongToPrepare(this.editing)) return;
    const saved = await this.persistEditor();
    if (!saved) return;
    this.editor()?.nativeElement.close();
    await this.beginImport(saved);
  }

  async beginImport(piece?: Piece, query = ''): Promise<void> {
    try {
      const draft = await firstValueFrom(this.api.createImport(piece?.id));
      await this.router.navigate(['/prepare', draft.id], {
        queryParams: query ? { source: 'imslp', q: query } : { source: 'all' },
      });
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 413) await this.loadDrafts();
      this.error.set(errorMessage(error));
      const list = this.scroller()?.nativeElement;
      if (list) list.scrollTop = 0;
    }
  }

  resumeImport(id: string): void {
    void this.router.navigate(['/prepare', id]);
  }

  openCreate(): void {
    this.editRequest++;
    this.error.set('');
    this.editing = null;
    this.form = pieceForm();

    this.editor()?.nativeElement.showModal();
  }

  /** Reads the whole piece, which a library row leaves out, then opens its details. */
  async openEdit(row: PieceSummary): Promise<void> {
    const request = ++this.editRequest;
    this.error.set('');
    let piece: Piece;
    try {
      piece = await firstValueFrom(this.api.piece(row.id));
    } catch (error) {
      if (request === this.editRequest) this.error.set(errorMessage(error));
      return;
    }
    if (request !== this.editRequest) return;
    this.editing = piece;
    this.form = pieceForm(piece);
    // The form fields are not signals, and nothing else marks the view after the read.
    this.changes.markForCheck();
    this.editor()?.nativeElement.showModal();
  }

  closeEditor(): void {
    if (this.saving()) return;
    this.editor()?.nativeElement.close();
  }

  async save(): Promise<void> {
    const piece = await this.persistEditor();
    if (!piece) return;
    this.editor()?.nativeElement.close();
    await this.load();
  }

  openPiece(piece: PieceSummary): void {
    if (piece.pdf) {
      const list = this.scroller()?.nativeElement;
      if (list) this.position.saved = listPosition(list);
      void this.router.navigate(['/reader', piece.id]);
    } else {
      void this.openEdit(piece);
    }
  }

  // Form fields are plain properties: evaluate after each input event, rather
  // than caching a computed signal that would not track title edits.
  protected duplicateTitle(): PieceSummary | undefined {
    const title = fold(this.form.title.trim());
    if (!title) return undefined;
    return this.store
      .allPieces()
      .find((piece) => piece.id !== this.editing?.id && fold(piece.title.trim()) === title);
  }

  protected savedListeningUrl(): string {
    const url = this.editing?.listeningUrl.trim() ?? '';
    return listeningUrlError(url) ? '' : url;
  }

  protected listeningUrlValidationError(): string {
    return listeningUrlError(this.form.listeningUrl);
  }

  async deletePiece(piece: Piece): Promise<void> {
    if (!window.confirm(`Delete “${piece.title}” and its PDF? This cannot be undone.`)) return;
    this.saving.set(true);
    try {
      await firstValueFrom(this.api.deletePiece(piece.id));
      this.editor()?.nativeElement.close();
      await this.load();
    } catch (error) {
      this.error.set(errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  private async persistEditor(): Promise<Piece | null> {
    if (this.saving()) return null;
    this.form.listeningUrl = this.form.listeningUrl.trim();
    // Omit untouched fields so an older dialog cannot overwrite another edit.
    const original = pieceForm(this.editing);
    const patch = Object.fromEntries(
      (Object.keys(this.form) as (keyof PieceForm)[])
        .filter((key) => this.form[key] !== original[key])
        .map((key) => [key, this.form[key]]),
    );
    if (this.editing && !Object.keys(patch).length) return this.editing;
    if (!this.form.title.trim() || this.listeningUrlValidationError()) {
      this.error.set(this.listeningUrlValidationError() || 'Add a title first.');
      return null;
    }
    this.saving.set(true);
    this.error.set('');
    try {
      return await firstValueFrom(
        this.editing
          ? this.api.updatePiece(this.editing.id, patch)
          : this.api.createPiece(this.form),
      );
    } catch (error) {
      this.error.set(errorMessage(error));
      return null;
    } finally {
      this.saving.set(false);
    }
  }
}

function pieceForm(piece?: Piece | null): PieceForm {
  return {
    title: piece?.title ?? '',
    composer: piece?.composer ?? '',
    favorite: piece?.favorite ?? false,
    sourceUrl: piece?.sourceUrl ?? '',
    listeningUrl: piece?.listeningUrl ?? '',
    notes: piece?.notes ?? '',
    aliases: piece?.aliases ?? '',
    opus: piece?.opus ?? '',
    musicKey: piece?.musicKey ?? '',
  };
}

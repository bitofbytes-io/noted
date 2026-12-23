import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  afterNextRender,
  inject,
  signal,
  viewChild,
  ChangeDetectionStrategy,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { StudioStore } from './moonrise/studio.store';
import { StandComponent } from './moonrise/stand.component';
import { CoverComponent } from './moonrise/cover.component';
import { edition, generate, original, sameEdition } from './moonrise/edition';
import { Appearance } from '../../core/appearance';
import {
  LucideLayoutGrid,
  LucideList,
  LucideDownload,
  LucideFileText,
  LucidePlus,
  LucideTrash2,
  LucideX,
} from '@lucide/angular';
import { firstValueFrom } from 'rxjs';
import { ApiService, errorMessage } from '../../core/api.service';
import { clearLibraryParams } from '../../core/library-address';
import {
  LIBRARY_SORTS,
  LibrarySort,
  ImportDraft,
  MAX_PREPARED_PAGES,
  PIECE_STATUSES,
  Piece,
  PieceInput,
  PieceSummary,
  Session,
} from '../../core/models';
import { fold } from '../../core/search';
import { ComposerFieldComponent } from '../composers/composer-field.component';
import { SuggestionsComponent } from '../suggestions/suggestions.component';
import { ChoiceMenuComponent } from './choice-menu.component';
import { LibraryAccountComponent } from './library-account.component';
import { LibraryListItemComponent } from './library-list-item.component';
import { LibraryToolbarComponent } from './library-toolbar.component';
import { LibraryStore } from './library.store';
import { listeningUrlError, summaryOf } from './library.utils';

/** The details form always carries a status and aliases, unlike an import draft's metadata. */
type PieceForm = Required<PieceInput>;

@Component({
  selector: 'app-library',
  imports: [
    StandComponent,
    CoverComponent,
    LucideLayoutGrid,
    LucideList,
    RouterLink,
    SuggestionsComponent,
    ComposerFieldComponent,
    ChoiceMenuComponent,
    LibraryToolbarComponent,
    LibraryListItemComponent,
    LibraryAccountComponent,
    FormsModule,
    LucideDownload,
    LucideFileText,
    LucidePlus,
    LucideTrash2,
    LucideX,
  ],
  providers: [LibraryStore, StudioStore],
  templateUrl: './library.component.html',
  styleUrl: './library.component.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
  // The toolbar and rows look up this host for the search, the rows and open
  // dialogs. The class is the handle: the test renderer does not use the selector.
  host: { class: 'library-page' },
})
export class LibraryComponent {
  protected readonly studio = inject(StudioStore);
  private readonly store = inject(LibraryStore);
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly changes = inject(ChangeDetectorRef);
  private readonly accountPanel = viewChild(LibraryAccountComponent);
  private readonly editor = viewChild<ElementRef<HTMLDialogElement>>('editor');
  protected readonly drafts = signal<ImportDraft[]>([]);
  protected readonly saving = signal(false);
  protected readonly maxPreparedPages = MAX_PREPARED_PAGES;
  protected readonly librarySorts = LIBRARY_SORTS;
  protected readonly pieceStatuses = PIECE_STATUSES;
  protected readonly query = this.store.query;
  protected readonly filter = this.store.filter;
  protected readonly sort = this.store.sort;
  protected readonly searching = this.store.searching;
  protected readonly visible = this.store.visible;
  protected readonly continued = this.store.continued;
  protected readonly listed = this.store.listed;
  protected readonly onlyShelved = this.store.onlyShelved;
  protected readonly loading = this.store.loading;
  protected readonly error = this.store.error;
  protected readonly session = signal<Session | null>(null);
  protected readonly signingOut = signal(false);
  /** The whole piece in the details form, with its notes and source. */
  protected editing: Piece | null = null;
  protected form: PieceForm = pieceForm();
  private coverBefore: Appearance | null = null;
  private coverDraft: Appearance | null = null;
  /** Ignores a details read that finishes after another row's details were asked for. */
  private editRequest = 0;

  constructor() {
    afterNextRender(() => {
      // The address is written again by the store, without details=new.
      if (this.route.snapshot.queryParamMap.get('details') === 'new') this.openCreate();
    });
    void this.loadSession();
    void this.loadDrafts();
  }

  /** Loads the whole library from the server: on opening, and after a save or delete. */
  load(): Promise<void> {
    return this.store.load();
  }

  chooseSort(sort: LibrarySort): Promise<void> {
    return this.store.chooseSort(sort);
  }

  protected openAccount(): void {
    this.accountPanel()?.open();
  }

  async loadSession(): Promise<void> {
    try {
      this.session.set(await firstValueFrom(this.api.session()));
    } catch {
      this.session.set(null);
    }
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
      this.drafts.set(await firstValueFrom(this.api.imports()));
    } catch {
      /* Library remains usable if drafts are temporarily unavailable. */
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

  async beginImport(piece?: Piece): Promise<void> {
    try {
      const draft = await firstValueFrom(this.api.createImport(piece?.id));
      await this.router.navigate(['/prepare', draft.id], { queryParams: { source: 'all' } });
    } catch (error) {
      this.error.set(errorMessage(error));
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
    this.coverBefore = this.coverDraft = null;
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
    this.coverBefore = this.coverDraft =
      (this.store.allPieces().find((p) => p.id === row.id) ?? row).appearance ?? null;
    // The form fields are not signals, and nothing else marks the view after the read.
    this.changes.markForCheck();
    this.editor()?.nativeElement.showModal();
  }

  protected coverPreview(): PieceSummary | null {
    return this.editing
      ? { ...summaryOf(this.editing), ...this.form, appearance: this.coverDraft }
      : null;
  }

  protected generateCover(): void {
    const piece = this.coverPreview();
    if (!piece || this.saving()) return;
    this.coverDraft = generate(edition(piece));
  }

  protected restoreCover(): void {
    const piece = this.coverPreview();
    if (!piece || this.saving()) return;
    const defaults = original(piece);
    const reset = { ...defaults, scene: this.coverBefore?.scene ?? defaults.scene };
    this.coverDraft = sameEdition(reset, defaults) ? null : reset;
  }

  private coverChanged(): boolean {
    return (
      this.coverBefore !== this.coverDraft &&
      !(this.coverBefore && this.coverDraft && sameEdition(this.coverBefore, this.coverDraft))
    );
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
    if (this.editing && !Object.keys(patch).length && !this.coverChanged()) return this.editing;
    if (!this.form.title.trim() || this.listeningUrlValidationError()) {
      this.error.set(this.listeningUrlValidationError() || 'Add a title first.');
      return null;
    }
    this.saving.set(true);
    this.error.set('');
    let metadataSaved = false;
    try {
      const piece = this.editing
        ? Object.keys(patch).length
          ? await firstValueFrom(this.api.updatePiece(this.editing.id, patch))
          : this.editing
        : await firstValueFrom(this.api.createPiece(this.form));
      // Metadata and artwork use separate endpoints. Keep the saved metadata as
      // the new baseline if the artwork save fails, so retry cannot overwrite it.
      metadataSaved = !this.editing || Object.keys(patch).length > 0;
      this.editing = piece;
      if (metadataSaved) this.form = pieceForm(piece);
      if (this.coverChanged()) {
        await firstValueFrom(
          this.api.saveAppearances([
            { pieceId: piece.id, before: this.coverBefore, after: this.coverDraft },
          ]),
        );
        this.coverBefore = this.coverDraft;
      }
      return piece;
    } catch (error) {
      if (metadataSaved) {
        await this.load();
        this.error.set(
          'Details were saved, but cover artwork was not saved. ' + errorMessage(error),
        );
      } else {
        this.error.set(errorMessage(error));
      }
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
    status: piece?.status ?? 'playing',
    sourceUrl: piece?.sourceUrl ?? '',
    listeningUrl: piece?.listeningUrl ?? '',
    notes: piece?.notes ?? '',
    aliases: piece?.aliases ?? '',
    opus: piece?.opus ?? '',
    musicKey: piece?.musicKey ?? '',
  };
}

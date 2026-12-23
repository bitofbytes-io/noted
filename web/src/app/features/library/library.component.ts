import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  computed,
  HostListener,
  Injectable,
  inject,
  signal,
  viewChild,
  ChangeDetectionStrategy,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { DetailsComponent } from './recital/details.component';
import { PosterComponent } from './recital/poster.component';
import { RewardComponent } from './recital/reward.component';
import { PaintingCanvas } from './recital/painting-canvas';
import { RingsComponent } from './recital/rings.component';
import { calendarDay } from './recital/readiness';
import { MatchPartsPipe } from './match-parts.pipe';
import {
  LucideUser,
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

import { LibraryAccountComponent } from './library-account.component';
import { LibraryListItemComponent } from './library-list-item.component';
import { LibraryToolbarComponent } from './library-toolbar.component';
import { LibraryStore } from './library.store';
import { listeningUrlError, composerSurname } from './library.utils';

/** The details form always carries a status and aliases, unlike an import draft's metadata. */
type PieceForm = Required<PieceInput>;

@Injectable({ providedIn: 'root' })
class LibraryPosition {
  top = 0;
}

@Component({
  selector: 'app-library',
  imports: [
    DetailsComponent,
    PosterComponent,
    RewardComponent,
    PaintingCanvas,
    RingsComponent,
    MatchPartsPipe,
    LucideUser,

    SuggestionsComponent,
    ComposerFieldComponent,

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
  protected readonly drafts = signal<ImportDraft[]>([]);
  protected readonly saving = signal(false);
  protected readonly maxPreparedPages = MAX_PREPARED_PAGES;

  protected readonly sorts = [
    { value: 'composer', label: 'Composers' },
    { value: 'title', label: 'Titles' },
    { value: 'recent', label: 'Last played' },
  ] as const;
  protected readonly tabs = [
    { value: 'all', label: 'All' },
    { value: 'learning', label: 'Learning' },
    { value: 'favorites', label: 'Favorites' },
    { value: 'shelved', label: 'Shelved' },
  ] as const;
  protected recentCaption(piece: PieceSummary) {
    const name = composerSurname(piece.composer) || 'Composer unknown';
    return piece.lastPage && piece.pdf && piece.pdf.pageCount > 1
      ? name + ', page ' + piece.lastPage + ' of ' + piece.pdf.pageCount
      : name;
  }
  private readonly position = inject(LibraryPosition);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly width = signal(window.innerWidth);
  private readonly height = signal(window.innerHeight);
  private readonly headerHeight = signal(128);
  protected readonly available = computed(() => {
    const width = this.width();
    const poster = width > 900 ? Math.max(330, Math.min(430, width * 0.31)) : 0;
    return width - poster - (width <= 700 ? 56 : 90);
  });
  protected readonly columns = computed(() =>
    this.available() > 840 ? 3 : this.available() > 560 ? 2 : 1,
  );
  protected readonly recentLimit = computed(() =>
    this.width() <= 700 ? 6 : Math.max(3, Math.min(5, Math.floor((this.available() + 18) / 150))),
  );
  protected readonly recents = computed(() => this.store.recents().slice(0, this.recentLimit()));
  protected readonly byComposer = computed(() => this.searching() || this.sort() === 'composer');
  protected readonly letters = computed(() => {
    if (this.searching() || this.sort() === 'recent' || this.visible().length <= 24) return [];
    const letters = [...new Set(this.store.groups().map((group) => group.letter))];
    return letters.length * 22 <= this.height() - this.headerHeight() - 16 ? letters : [];
  });
  protected jump(letter: string) {
    const target = Array.from(
      this.host.nativeElement.querySelectorAll<HTMLElement>('[data-letter]'),
    ).find((el) => el.dataset['letter'] === letter);
    target?.scrollIntoView({ block: 'start' });
  }
  protected drag(event: PointerEvent) {
    if (event.type === 'pointerdown')
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    if (!event.buttons) return;
    const strip = event.currentTarget as HTMLElement;
    const rect = strip.getBoundingClientRect();
    const index = Math.floor(((event.clientY - rect.top) / rect.height) * this.letters().length);
    const letter = this.letters()[index];
    if (letter) this.jump(letter);
  }
  @HostListener('document:visibilitychange')
  @HostListener('window:focus')
  refreshDay() {
    this.store.today.set(calendarDay(new Date()));
  }
  protected span(count: number) {
    return this.byComposer() && !this.searching()
      ? Math.min(count, this.columns())
      : this.columns();
  }

  protected readonly pieceStatuses = PIECE_STATUSES;
  protected readonly query = this.store.query;
  protected readonly filter = this.store.filter;
  protected readonly sort = this.store.sort;
  protected readonly searching = this.store.searching;
  protected readonly visible = this.store.visible;
  protected readonly loading = this.store.loading;
  protected readonly error = this.store.error;
  protected readonly session = signal<Session | null>(null);
  protected readonly signingOut = signal(false);
  /** The whole piece in the details form, with its notes and source. */
  protected editing: Piece | null = null;
  protected form: PieceForm = pieceForm();
  /** Ignores a details read that finishes after another row's details were asked for. */
  private editRequest = 0;

  constructor() {
    afterNextRender(() => {
      const host = this.host.nativeElement;
      if (typeof ResizeObserver === 'undefined') return;
      const header = host.querySelector('header')!;
      const resize = () => {
        this.width.set(host.clientWidth);
        this.height.set(host.clientHeight);
        this.headerHeight.set(header.clientHeight);
      };
      this.observer = new ResizeObserver(resize);
      this.observer.observe(host);
      this.observer.observe(header);
      resize();
    });
    let previous = '';
    afterRenderEffect(() => {
      const scroller = this.scroller()?.nativeElement;
      if (!scroller || this.loading()) return;
      const key = JSON.stringify([this.query(), this.filter(), this.sort()]);
      if (key === previous) return;
      scroller.scrollTop = !previous ? this.position.top : 0;
      this.position.top = 0;
      previous = key;
    });

    afterNextRender(() => {
      // The address is written again by the store, without details=new.
      if (this.route.snapshot.queryParamMap.get('details') === 'new') this.openCreate();
    });
    void this.loadSession();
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
      this.position.top = this.scroller()?.nativeElement.scrollTop ?? 0;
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
    status: piece?.status ?? 'playing',
    sourceUrl: piece?.sourceUrl ?? '',
    listeningUrl: piece?.listeningUrl ?? '',
    notes: piece?.notes ?? '',
    aliases: piece?.aliases ?? '',
    opus: piece?.opus ?? '',
    musicKey: piece?.musicKey ?? '',
  };
}

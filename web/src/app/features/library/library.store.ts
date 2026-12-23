import { Injectable, OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NewPractice, PracticeService, localDate } from '../../core/practice.service';
import { calendarDay, daysSince, readiness, readinessText } from './recital/readiness';
import { groupPieces } from './recital/groups';
import { ActivatedRoute, Router } from '@angular/router';
import {
  Subject,
  Subscription,
  catchError,
  defer,
  finalize,
  firstValueFrom,
  map,
  of,
  switchMap,
} from 'rxjs';
import { ApiService, errorMessage } from '../../core/api.service';
import { rememberLibraryParams } from '../../core/library-address';
import {
  LIBRARY_FILTERS,
  LIBRARY_SORTS,
  LibraryFilter,
  LibrarySort,
  PieceStatus,
  PieceSummary,
  Preferences,
} from '../../core/models';
import { fold } from '../../core/search';
import {
  LibraryParams,
  LibraryView,
  filterAndSort,
  paramsOfView,
  recitalFilter,
  recitalSort,
  viewFromParams,
} from './library.utils';

type PieceLoadResult = { pieces: PieceSummary[] } | { error: unknown };
/** One row's status saves: the latest choice, the last saved status, and the save queue. */
interface StatusSave {
  latest: PieceStatus;
  saved: PieceStatus;
  queue: Promise<void>;
}

/**
 * The library's search, filter, sort and the piece list they operate on.
 * Provided on the library page, so a visit starts from a clean copy.
 */
@Injectable()
export class LibraryStore implements OnDestroy {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  /** The search, filter and sort in the address, which win over the remembered ones. */
  private readonly addressed = viewFromParams(this.route.snapshot.queryParamMap);
  /** The whole library, loaded once and again after a save or delete. */
  readonly allPieces = signal<PieceSummary[]>([]);
  readonly query = signal(this.addressed.query ?? '');
  /** Opens on the address's filter, or else the one this user last chose, on any device. */
  readonly filter = signal<LibraryFilter>(this.addressed.filter ?? 'all');
  /** Opens on the address's sort, or else the one this user last chose; new users get Composers. */
  readonly sort = signal<LibrarySort>(this.addressed.sort ?? 'composer');
  /** The filter and sort the library opens on without them in the address. */
  private readonly rememberedFilter = signal<LibraryFilter>('all');
  private readonly rememberedSort = signal<LibrarySort>('composer');
  /** Punctuation alone folds to no search, as on the server. */
  readonly searching = computed(() => !!fold(this.query()));
  /** The pieces matching the search and filter, in order: filtered here on every keystroke. */
  readonly visible = computed(() =>
    filterAndSort(this.allPieces(), {
      query: this.query(),
      filter: this.filter(),
      sort: this.sort(),
    }),
  );
  readonly listed = this.visible;
  readonly today = signal(calendarDay(new Date()));
  readonly stats = computed(
    () =>
      new Map(
        this.allPieces().map((piece) => {
          const state = readiness(
            (piece.practiceDays ?? []).map((day) => daysSince(day, this.today())),
          );
          return [
            piece.id,
            {
              ...state,
              text: readinessText(
                state,
                this.today(),
                !!piece.lastPlayedAt,
                piece.practiceCount ?? 0,
              ),
            },
          ];
        }),
      ),
  );
  readonly recents = computed(() => {
    if (this.searching() || this.filter() !== 'all' || this.sort() === 'recent') return [];
    return this.allPieces()
      .filter((p) => p.pdf && p.lastPlayedAt)
      .sort((a, b) => Date.parse(b.lastPlayedAt!) - Date.parse(a.lastPlayedAt!))
      .slice(0, 6);
  });
  readonly ready = computed(() =>
    this.allPieces()
      .filter((p) => p.pdf && this.stats().get(p.id)?.ready)
      .sort((a, b) => this.stats().get(b.id)!.score - this.stats().get(a.id)!.score),
  );
  readonly groups = computed(() =>
    groupPieces(this.visible(), this.searching() ? 'composer' : this.sort(), this.today()),
  );
  readonly counts = computed(() => {
    const pieces = this.allPieces();
    return {
      all: pieces.length,
      learning: pieces.filter((p) => p.status === 'learning').length,
      favorites: pieces.filter((p) => p.favorite).length,
      shelved: pieces.filter((p) => p.status === 'shelved').length,
    };
  });
  readonly newPractice = signal<NewPractice | null>(null);
  private readonly practice = inject(PracticeService);
  private destroyed = false;
  private async initialLoad() {
    const pending = this.practice.take();
    if (!pending) return this.load();
    // Never hold up browsing for more than two seconds. If the write finishes
    // later, fetch the authoritative summary before delivering its reward.
    const fallback = setTimeout(() => {
      if (!this.destroyed) void this.load();
    }, 2000);
    const earned = await pending;
    clearTimeout(fallback);
    if (this.destroyed) return;
    await this.load();
    if (!this.destroyed) this.newPractice.set(earned);
  }

  /** Until the library and the remembered filter and sort have both arrived. */
  private readonly listedOnce = signal(false);
  private readonly preferencesSettled = signal(false);
  readonly loading = computed(() => !this.listedOnce() || !this.preferencesSettled());
  readonly error = signal('');
  /** A filter or sort chosen before the remembered ones arrive wins over that one alone. */
  private filterChosen = false;
  private sortChosen = false;
  /** Set once that choice has been stored, so a slower preferences read cannot replace it. */
  private filterSaved = false;
  private sortSaved = false;
  /** The address named these on open, so they stay even though this tab did not choose them. */
  private readonly filterFromAddress = this.addressed.filter !== undefined;
  private readonly sortFromAddress = this.addressed.sort !== undefined;
  /**
   * The address last written, so only a change is written. Add a piece opened
   * from Prepare leaves details=new to drop, so that address counts as unwritten.
   */
  private writtenAddress: string | null =
    this.route.snapshot.queryParamMap.get('details') === 'new'
      ? null
      : addressKey(paramsFromSnapshot(this.route.snapshot.queryParamMap));
  /** Saves run one at a time, so an older choice can never land after a newer one. */
  private preferenceSave: Promise<void> = Promise.resolve();
  /** Status saves still running, by piece. */
  private readonly statusSaves = new Map<string, StatusSave>();
  private readonly pieceLoadRequests = new Subject<() => void>();
  private readonly pieceLoadSubscription: Subscription;

  private midnight?: ReturnType<typeof setTimeout>;
  refreshDay() {
    const now = new Date();
    this.today.set(calendarDay(now));
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    clearTimeout(this.midnight);
    this.midnight = setTimeout(() => this.refreshDay(), tomorrow.getTime() - now.getTime());
  }

  constructor() {
    this.refreshDay();
    // The final page save and the list fetch run in parallel. Merge saves
    // received during the fetch as well as those arriving after the list.
    const saved = new Map<string, { lastPlayedAt: string; lastPage: number }>();
    const applySave = (row: PieceSummary) => {
      const change = saved.get(row.id);
      return change &&
        (!row.lastPlayedAt || Date.parse(row.lastPlayedAt) < Date.parse(change.lastPlayedAt))
        ? { ...row, ...change }
        : row;
    };
    this.practice.readerSaved
      .pipe(takeUntilDestroyed())
      .subscribe(({ pieceId, lastPage, updatedAt }) => {
        if (!updatedAt) return;
        const previous = saved.get(pieceId);
        if (previous && Date.parse(previous.lastPlayedAt) >= Date.parse(updatedAt)) return;
        saved.set(pieceId, { lastPlayedAt: updatedAt, lastPage });
        this.allPieces.update((rows) => rows.map(applySave));
      });
    this.pieceLoadSubscription = this.pieceLoadRequests
      .pipe(
        // A newer load replaces an older one still running.
        switchMap((complete) =>
          defer(() => {
            saved.clear();
            return this.api.pieceSummaries();
          }).pipe(
            map((pieces): PieceLoadResult => ({ pieces })),
            catchError((error: unknown) => of<PieceLoadResult>({ error })),
            finalize(complete),
          ),
        ),
      )
      .subscribe((result) => {
        if ('pieces' in result) {
          this.allPieces.set(result.pieces.map(applySave));
        } else {
          this.error.set(errorMessage(result.error));
        }
        this.listedOnce.set(true);
      });
    // The address follows the view, so a reload keeps it and the reader can return to it.
    effect(() => {
      // Until then, the filter and sort shown may not be the ones the library opens on.
      if (!this.preferencesSettled()) return;
      const params = paramsOfView(this.view(), this.remembered(), {
        filter: this.filterFromAddress || this.filterChosen,
        sort: this.sortFromAddress || this.sortChosen,
      });
      untracked(() => this.writeAddress(params));
    });
    this.loadPreferences();
    void this.initialLoad();
  }

  ngOnDestroy(): void {
    clearTimeout(this.midnight);
    this.destroyed = true;
    this.pieceLoadSubscription.unsubscribe();
    this.pieceLoadRequests.complete();
  }

  /** Loads the whole library from the server: on opening, and after a save or delete. */
  load(): Promise<void> {
    return new Promise((complete) => this.pieceLoadRequests.next(complete));
  }

  /** Shows the new filter at once and remembers it for this user's next visit. */
  async chooseFilter(filter: LibraryFilter): Promise<void> {
    // Choosing the filter already shown, once the server's copy is known, changes nothing.
    if (
      this.preferencesSettled() &&
      filter === this.filter() &&
      filter === this.rememberedFilter()
    ) {
      return;
    }
    this.filterChosen = true;
    this.filter.set(filter);
    await this.remember({ libraryFilter: filter });
  }

  /** Shows the new order at once and remembers it for this user's next visit. */
  async chooseSort(sort: LibrarySort): Promise<void> {
    if (this.preferencesSettled() && sort === this.sort() && sort === this.rememberedSort()) {
      return;
    }
    this.sortChosen = true;
    this.sort.set(sort);
    await this.remember({ librarySort: sort });
  }

  async togglePractice(piece: PieceSummary): Promise<boolean> {
    // A suspended browser can deliver a tap before the midnight timer runs.
    // Never interpret yesterday's undo as a request to add a new practice.
    const now = new Date();
    if (this.today() !== calendarDay(now)) {
      this.refreshDay();
      return false;
    }
    const date = localDate(now);
    const undo = piece.practiceDays?.includes(date);
    this.error.set('');
    try {
      const created = undo
        ? await firstValueFrom(this.api.undoPractice(piece.id, date))
        : await firstValueFrom(this.api.recordPractice(piece.id, date));
      this.today.set(calendarDay(new Date()));
      if (!undo && !created) {
        await this.load();
        return false;
      }
      const previous = piece.practiceDays ?? [];
      this.updateRow(piece.id, {
        practiceCount: Math.max(0, (piece.practiceCount ?? 0) + (undo ? -1 : 1)),
        practiceDays: undo
          ? previous.filter((d) => d !== date)
          : [date, ...previous].sort().reverse(),
      });
      if (created) this.newPractice.set({ id: piece.id, date });
      return !!created;
    } catch (error) {
      this.error.set(errorMessage(error));
      // A lost response can follow a successful undo. Reconcile before retry.
      if (undo && !this.destroyed) await this.load();
      return false;
    }
  }

  async toggleFavorite(piece: PieceSummary): Promise<void> {
    try {
      const updated = await firstValueFrom(
        this.api.updatePiece(piece.id, { favorite: !piece.favorite }),
      );
      this.updateRow(piece.id, { favorite: updated.favorite });
    } catch (error) {
      this.error.set(errorMessage(error));
    }
  }

  /**
   * Shows the choice at once and saves it. A row's saves run one at a time, and
   * only the latest choice is saved or shown, so a slow older request can never
   * overwrite a newer status. A failed save restores only the saved status. A row
   * that no longer fits the filter leaves the list at once; Continue spans the
   * whole library, so its row stays.
   */
  async changeStatus(piece: PieceSummary, status: PieceStatus): Promise<void> {
    if (status === piece.status) return;
    const pending = this.statusSaves.get(piece.id) ?? {
      latest: status,
      saved: piece.status,
      queue: Promise.resolve(),
    };
    pending.latest = status;

    this.statusSaves.set(piece.id, pending);
    this.updateRow(piece.id, { status });
    const done = pending.queue.then(() => this.saveStatus(piece.id, status, pending));
    pending.queue = done;
    await done;
    if (pending.queue === done) this.statusSaves.delete(piece.id);
  }

  private view(): LibraryView {
    return { query: this.query(), filter: this.filter(), sort: this.sort() };
  }

  private remembered(): Pick<LibraryView, 'filter' | 'sort'> {
    return { filter: this.rememberedFilter(), sort: this.rememberedSort() };
  }

  private writeAddress(params: LibraryParams): void {
    rememberLibraryParams(params);
    const key = addressKey(params);
    if (key === this.writtenAddress) return;
    this.writtenAddress = key;
    // Replaced, not pushed: Back leaves the library rather than undoing a keystroke.
    void this.router.navigate([], { queryParams: params, replaceUrl: true });
  }

  /** Loads the remembered filter and sort; a first-time user gets the defaults. */
  private loadPreferences(): void {
    this.api.preferences().subscribe({
      next: (saved) => {
        const preferences = {
          libraryFilter: recitalFilter(saved.libraryFilter),
          librarySort: recitalSort(saved.librarySort),
        };
        if (LIBRARY_FILTERS.some((option) => option.value === preferences.libraryFilter)) {
          // A choice that has already been saved wins over a slower read of the old one.
          if (!this.filterChosen) {
            this.rememberedFilter.set(preferences.libraryFilter);
            if (!this.addressed.filter) this.filter.set(preferences.libraryFilter);
          } else if (!this.filterSaved) {
            this.rememberedFilter.set(preferences.libraryFilter);
          }
        }
        if (LIBRARY_SORTS.some((option) => option.value === preferences.librarySort)) {
          if (!this.sortChosen) {
            this.rememberedSort.set(preferences.librarySort);
            if (!this.addressed.sort) this.sort.set(preferences.librarySort);
          } else if (!this.sortSaved) {
            this.rememberedSort.set(preferences.librarySort);
          }
        }
        this.preferencesSettled.set(true);
      },
      // The library lists with the filter and sort shown.
      error: () => this.preferencesSettled.set(true),
    });
  }

  private remember(change: Partial<Preferences>): Promise<void> {
    const saved = this.preferenceSave.then(() => this.savePreference(change));
    this.preferenceSave = saved;
    return saved;
  }

  private async savePreference(change: Partial<Preferences>): Promise<void> {
    // A newer choice is queued behind this one and saves itself.
    if (change.libraryFilter && change.libraryFilter !== this.filter()) return;
    if (change.librarySort && change.librarySort !== this.sort()) return;
    try {
      await firstValueFrom(this.api.savePreferences(change));
      // Only a saved choice becomes what a bare address opens on. Until then the
      // address keeps the choice, so a failed save cannot fall back to the old one.
      if (change.libraryFilter && change.libraryFilter === this.filter()) {
        this.filterSaved = true;
        this.rememberedFilter.set(change.libraryFilter);
      }
      if (change.librarySort && change.librarySort === this.sort()) {
        this.sortSaved = true;
        this.rememberedSort.set(change.librarySort);
      }
    } catch (error) {
      this.error.set(errorMessage(error));
    }
  }

  private async saveStatus(id: string, status: PieceStatus, pending: StatusSave): Promise<void> {
    if (pending.latest !== status) return;
    try {
      const updated = await firstValueFrom(this.api.updatePiece(id, { status }));
      pending.saved = updated.status;
      if (pending.latest === status) this.updateRow(id, { status: updated.status });
    } catch (error) {
      if (pending.latest !== status) return;
      this.error.set(errorMessage(error));
      this.updateRow(id, { status: pending.saved });
    }
  }

  /** Shows a changed row; the list refilters and re-sorts itself. */
  private updateRow(id: string, change: Partial<PieceSummary>): void {
    const update = (row: PieceSummary) => (row.id === id ? { ...row, ...change } : row);
    this.allPieces.update((pieces) => pieces.map(update));
  }
}

/** The search, filter and sort an address names as written, known or not. */
function paramsFromSnapshot(params: { get(name: string): string | null }): LibraryParams {
  return {
    q: params.get('q') ?? undefined,
    show: params.get('show') ?? undefined,
    sort: params.get('sort') ?? undefined,
  };
}

/** One address, however its parameters were put together. */
function addressKey(params: LibraryParams): string {
  return JSON.stringify([params.q ?? '', params.show ?? '', params.sort ?? '']);
}

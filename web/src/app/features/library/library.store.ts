import { Injectable, OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ReaderSaveEvents } from '../../core/reader-save-events';
import { composerNames, groupPieces } from './groups';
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
import { LibraryFilter, PieceSummary } from '../../core/models';
import { fold } from '../../core/search';
import { filterAndSort, paramsOfView, viewFromParams } from './library.utils';

type PieceLoadResult = { pieces: PieceSummary[] } | { error: unknown };

@Injectable()
export class LibraryStore implements OnDestroy {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly params = this.route.snapshot.queryParamMap;
  private readonly addressed = viewFromParams(this.params);
  readonly allPieces = signal<PieceSummary[]>([]);
  readonly query = signal(this.addressed.query);
  readonly filter = signal<LibraryFilter>(this.addressed.filter);
  readonly searching = computed(() => !!fold(this.query()));
  readonly browsing = computed(() => !this.searching() && this.filter() === 'all');
  private readonly view = computed(() => ({ query: this.query(), filter: this.filter() }));
  readonly visible = computed(() => filterAndSort(this.allPieces(), this.view()));
  readonly names = computed(() => composerNames(this.allPieces()));
  readonly groups = computed(() => groupPieces(this.visible(), this.names(), this.query()));
  readonly recents = computed(() => {
    if (!this.browsing()) return [];
    return this.allPieces()
      .filter((p) => p.pdf && p.lastPlayedAt)
      .sort((a, b) => Date.parse(b.lastPlayedAt!) - Date.parse(a.lastPlayedAt!))
      .slice(0, 3);
  });
  readonly loading = signal(true);
  readonly error = signal('');
  private readonly pieceLoadRequests = new Subject<() => void>();
  private readonly pieceLoadSubscription: Subscription;

  constructor() {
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
    inject(ReaderSaveEvents)
      .readerSaved.pipe(takeUntilDestroyed())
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
        this.loading.set(false);
      });
    // Canonicalize old links once and replace the current entry as the user types.
    let written =
      this.params.has('sort') ||
      this.params.has('details') ||
      this.params.getAll('show').some((value) => value !== 'favorites') ||
      this.params.getAll('show').length > 1
        ? null
        : JSON.stringify(paramsOfView(this.addressed));
    effect(() => {
      const params = paramsOfView(this.view());
      const key = JSON.stringify(params);
      untracked(() => {
        rememberLibraryParams(params);
        if (key !== written)
          void this.router.navigate([], { queryParams: params, replaceUrl: true });
        written = key;
      });
    });
    void this.load();
  }

  ngOnDestroy(): void {
    this.pieceLoadSubscription.unsubscribe();
    this.pieceLoadRequests.complete();
  }

  load(): Promise<void> {
    return new Promise((complete) => this.pieceLoadRequests.next(complete));
  }

  toggleFavorites(): void {
    this.filter.update((value) => (value === 'favorites' ? 'all' : 'favorites'));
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

  /** Shows a changed row; the list refilters and re-sorts itself. */
  private updateRow(id: string, change: Partial<PieceSummary>): void {
    const update = (row: PieceSummary) => (row.id === id ? { ...row, ...change } : row);
    this.allPieces.update((pieces) => pieces.map(update));
  }
}

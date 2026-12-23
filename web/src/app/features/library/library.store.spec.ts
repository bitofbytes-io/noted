import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { Observable, Subject, of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PracticeService } from '../../core/practice.service';
import { ApiService } from '../../core/api.service';
import { PieceSummary } from '../../core/models';
import { testPiece } from './library-testing';
import { LibraryStore } from './library.store';

describe('LibraryStore', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setup(
    preferences: Observable<unknown>,
    pieces: Observable<PieceSummary[]> = of([
      testPiece({ id: 'humoresque', title: 'Humoresque', composer: 'Antonín Dvořák' }),
      testPiece({
        id: 'shelved',
        title: 'Gymnopédie No. 1',
        composer: 'Erik Satie',
        status: 'shelved',
      }),
    ]),
  ) {
    const api = {
      preferences: vi.fn(() => preferences),
      savePreferences: vi.fn((value: unknown) => of(value)),
      pieceSummaries: vi.fn(() => pieces),
      continuePiece: vi.fn(() => of(null)),
    };
    TestBed.configureTestingModule({
      providers: [
        LibraryStore,
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap({}) } },
        },
        { provide: ApiService, useValue: api },
      ],
    });
    return { api, store: TestBed.inject(LibraryStore) };
  }

  it('keeps the saved page when returning to the library during a save', () => {
    const pieces = new Subject<PieceSummary[]>();
    const { api, store } = setup(of({}), pieces);
    const saves = TestBed.inject(PracticeService).readerSaved;
    const piece = testPiece({ id: 'piece', title: 'Prelude' });
    const saved = { pieceId: piece.id, lastPage: 2, updatedAt: '2026-10-02T09:00:00Z' };
    saves.next(saved);
    pieces.next([piece]);
    pieces.complete();
    expect(store.visible()[0]).toMatchObject({ lastPlayedAt: saved.updatedAt, lastPage: 2 });
    saves.next({ ...saved, lastPage: 3, updatedAt: '2026-10-02T09:01:00Z' });
    saves.next(saved);
    expect(store.visible()[0].lastPage).toBe(3);
    expect(api.pieceSummaries).toHaveBeenCalledOnce();
  });

  it('cancels a superseded load and keeps the newer rows', async () => {
    const stale = new Subject<PieceSummary[]>();
    const { api, store } = setup(of({}), stale);
    await vi.waitFor(() => expect(stale.observed).toBe(true));

    const latest = new Subject<PieceSummary[]>();
    api.pieceSummaries.mockReturnValueOnce(latest);
    const loading = store.load();
    expect(stale.observed).toBe(false);

    const piece = testPiece({ id: 'latest', title: 'Latest result' });
    latest.next([piece]);
    latest.complete();
    await loading;
    stale.next([testPiece({ id: 'stale', title: 'Stale result' })]);
    stale.complete();
    expect(store.visible()).toEqual([piece]);
  });

  it('filters the loaded library as the query changes, without asking the server again', async () => {
    const { api, store } = setup(of({ libraryFilter: 'current', librarySort: 'title' }));
    await vi.waitFor(() => expect(store.loading()).toBe(false));
    expect(store.visible().map((piece) => piece.id)).toEqual(['shelved', 'humoresque']);

    store.query.set('satie');
    expect(store.searching()).toBe(true);
    expect(store.visible().map((piece) => piece.id)).toEqual(['shelved']);
    // Punctuation alone is not a search, so all pieces return.
    store.query.set(' % ');
    expect(store.searching()).toBe(false);
    expect(store.visible().map((piece) => piece.id)).toEqual(['shelved', 'humoresque']);
    expect(api.pieceSummaries).toHaveBeenCalledTimes(1);
  });

  it('keeps a filter or sort chosen before the remembered ones arrive', async () => {
    const remembered = new Subject<unknown>();
    const { api, store } = setup(remembered);
    await store.chooseSort('title');
    await store.chooseFilter('shelved');
    remembered.next({ libraryFilter: 'favorites', librarySort: 'composer' });
    remembered.complete();
    await vi.waitFor(() => expect(store.loading()).toBe(false));
    expect(store.filter()).toBe('shelved');
    expect(store.sort()).toBe('title');
    expect(api.savePreferences.mock.calls).toEqual([
      [{ librarySort: 'title' }],
      [{ libraryFilter: 'shelved' }],
    ]);
  });

  it('lists the loaded pieces if preferences fail after choosing the defaults', async () => {
    const remembered = new Subject<unknown>();
    const { api, store } = setup(remembered);
    await store.chooseFilter('current');
    await store.chooseSort('title');
    expect(api.pieceSummaries).toHaveBeenCalledTimes(1);
    expect(store.loading()).toBe(true);

    remembered.error(new Error('offline'));
    expect(store.loading()).toBe(false);
    expect(store.visible().map((piece) => piece.id)).toEqual(['humoresque']);
  });

  it('applies the remembered sort when only the filter was chosen early', async () => {
    const remembered = new Subject<unknown>();
    const { api, store } = setup(remembered);
    await store.chooseFilter('all');
    remembered.next({ libraryFilter: 'favorites', librarySort: 'composer' });
    remembered.complete();
    expect(store.filter()).toBe('all');
    expect(store.sort()).toBe('composer');
    expect(api.savePreferences.mock.calls).toEqual([[{ libraryFilter: 'all' }]]);
  });

  it('saves rapid filter choices one at a time, ending on the latest', async () => {
    const { api, store } = setup(of({ libraryFilter: 'current', librarySort: 'title' }));
    await vi.waitFor(() => expect(store.loading()).toBe(false));
    const inFlight = new Subject<unknown>();
    api.savePreferences.mockImplementationOnce(() => inFlight);

    const first = store.chooseFilter('shelved');
    await vi.waitFor(() => expect(api.savePreferences).toHaveBeenCalledTimes(1));
    const second = store.chooseFilter('all');
    const third = store.chooseFilter('favorites');
    await Promise.resolve();
    expect(api.savePreferences).toHaveBeenCalledTimes(1);

    inFlight.next({ libraryFilter: 'shelved' });
    inFlight.complete();
    await Promise.all([first, second, third]);
    expect(api.savePreferences.mock.calls).toEqual([
      [{ libraryFilter: 'shelved' }],
      [{ libraryFilter: 'favorites' }],
    ]);
    expect(store.filter()).toBe('favorites');
  });

  it('advances at local midnight and refuses an action on a stale date after sleep', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
      const { store } = setup(of({}));
      const start = store.today();
      vi.advanceTimersByTime(1000);
      expect(store.today()).toBe(start + 1);
      vi.setSystemTime(new Date(2027, 0, 2, 9));
      expect(await store.togglePractice(testPiece({ id: 'a', title: 'Waltz' }))).toBe(false);
      expect(store.today()).toBe(start + 2);
      expect(store.error()).toBe('');
    } finally {
      TestBed.resetTestingModule();
      vi.useRealTimers();
    }
  });

  it('lists after two seconds and refreshes after a slow practice write', async () => {
    vi.useFakeTimers();
    let complete!: (value: null) => void;
    const write = new Promise<null>((resolve) => {
      complete = resolve;
    });
    const take = vi.spyOn(PracticeService.prototype, 'take').mockReturnValue(write);
    try {
      const { api } = setup(of({}));
      expect(api.pieceSummaries).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2000);
      expect(api.pieceSummaries).toHaveBeenCalledOnce();
      complete(null);
      await vi.advanceTimersByTimeAsync(0);
      expect(api.pieceSummaries).toHaveBeenCalledTimes(2);
    } finally {
      take.mockRestore();
      TestBed.resetTestingModule();
      vi.useRealTimers();
    }
  });
});

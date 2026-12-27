import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { Observable, Subject, of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReaderSaveEvents } from '../../core/reader-save-events';
import { ApiService } from '../../core/api.service';
import { Piece, PieceSummary } from '../../core/models';
import { testPiece } from './library-testing';
import { LibraryStore } from './library.store';

describe('LibraryStore', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setup(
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
    const { api, store } = setup(pieces);
    const saves = TestBed.inject(ReaderSaveEvents).readerSaved;
    const piece = testPiece({
      id: 'piece',
      title: 'Prelude',
      pdf: { pageCount: 4, contentUrl: '/example' } as Piece['pdf'],
    });
    const saved = { pieceId: piece.id, lastPage: 2, updatedAt: '2026-10-02T09:00:00Z' };
    saves.next(saved);
    pieces.next([piece]);
    pieces.complete();
    expect(store.visible()[0]).toMatchObject({ lastPlayedAt: saved.updatedAt, lastPage: 2 });
    saves.next({ ...saved, lastPage: 3, updatedAt: '2026-10-02T09:01:00Z' });
    saves.next(saved);
    expect(store.visible()[0].lastPage).toBe(3);
    expect(store.recents()[0]).toMatchObject({ id: piece.id, lastPage: 3 });
    expect(api.pieceSummaries).toHaveBeenCalledOnce();
  });

  it('cancels a superseded load and keeps the newer rows', async () => {
    const stale = new Subject<PieceSummary[]>();
    const { api, store } = setup(stale);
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
    const { api, store } = setup();
    await vi.waitFor(() => expect(store.loading()).toBe(false));
    expect(store.visible().map((piece) => piece.id)).toEqual(['humoresque', 'shelved']);

    store.query.set('satie');
    expect(store.searching()).toBe(true);
    expect(store.visible().map((piece) => piece.id)).toEqual(['shelved']);
    // Punctuation alone is not a search, so all pieces return.
    store.query.set(' % ');
    expect(store.searching()).toBe(false);
    expect(store.visible().map((piece) => piece.id)).toEqual(['humoresque', 'shelved']);
    expect(api.pieceSummaries).toHaveBeenCalledTimes(1);
  });
});

import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Subject, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiService } from '../../core/api.service';
import { ReaderState } from '../../core/models';
import { ReaderStateSaver } from './reader-state-saver';
import {
  configureReaderTestBed,
  destroyConstructedReaders,
  initialReaderState,
  loadedReader,
  readerApi,
} from './reader-testing';

describe('ReaderComponent reader state', () => {
  afterEach(() => {
    destroyConstructedReaders();
    vi.useRealTimers();
  });

  it('checkpoints reader state during uninterrupted auto-scroll activity', async () => {
    vi.useFakeTimers();
    const { component, saveReaderState } = loadedReader({ mode: 'scroll', scrollTop: 240 });

    for (let elapsed = 0; elapsed < 10_000; elapsed += 500) {
      component.onStageScroll();
      await vi.advanceTimersByTimeAsync(500);
    }

    expect(saveReaderState).toHaveBeenCalledOnce();
    expect(saveReaderState.mock.calls[0][1]).toMatchObject({
      pieceId: 'piece',
      pdfChecksumSha256: 'a'.repeat(64),
      mode: 'scroll',
      scrollPosition: 240,
      scrollSpeed: 5,
    });
  });

  it('asks for a reload and stops saving after a PDF checksum conflict', () => {
    const { component, saveReaderState } = loadedReader({ mode: 'scroll', paused: false });
    saveReaderState.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409 })));

    component.togglePause();
    expect(Reflect.get(component, 'error')()).toContain('Reload');

    component.togglePause();
    expect(saveReaderState).toHaveBeenCalledOnce();
  });

  it('saves immediately when auto-scroll pauses or the reader mode changes', async () => {
    vi.useFakeTimers();
    const { component, saveReaderState } = loadedReader({
      mode: 'scroll',
      scrollTop: 240,
      paused: false,
    });

    component.togglePause();
    expect(saveReaderState).toHaveBeenCalledOnce();
    expect(saveReaderState.mock.calls[0][1]).toMatchObject({
      scrollPosition: 240,
      scrollPaused: true,
    });

    component.setMode('page');
    await vi.advanceTimersByTimeAsync(0);
    expect(saveReaderState).toHaveBeenCalledTimes(2);
    expect(saveReaderState.mock.calls[1][1]).toMatchObject({ mode: 'page', scrollPosition: 0 });
  });
});

describe('ReaderStateSaver', () => {
  function setup() {
    const firstSave = new Subject<ReaderState>();
    let state: ReaderState = {
      ...initialReaderState,
      mode: 'scroll',
      scrollPosition: 100,
      scrollPaused: false,
    };
    const { saveReaderState } = readerApi(state);
    saveReaderState.mockReturnValueOnce(firstSave);
    configureReaderTestBed({ saveReaderState });
    const saver = new ReaderStateSaver(TestBed.inject(ApiService), {
      capture: () => state,
      onConflict: () => true,
    });
    function save(changes: Partial<ReaderState> = {}) {
      state = { ...state, ...changes };
      saver.saveNow();
      return state;
    }
    return { save, firstSave, saveReaderState };
  }

  it('serializes saves and coalesces queued changes to the latest snapshot', () => {
    const { save, firstSave, saveReaderState } = setup();
    const first = save();
    save({ scrollPosition: 240, scrollPaused: true });
    const latest = save({ mode: 'page', lastPage: 3, scrollPosition: 0 });

    expect(saveReaderState.mock.calls).toEqual([['piece', first]]);
    firstSave.complete();
    expect(saveReaderState.mock.calls).toEqual([
      ['piece', first],
      ['piece', latest],
    ]);
  });

  it('stops queued and subsequent saves after a conflict with the open score', () => {
    const { save, firstSave, saveReaderState } = setup();
    save();
    save({ scrollPosition: 240 });
    firstSave.error(new HttpErrorResponse({ status: 409 }));
    save({ scrollPosition: 360 });

    expect(saveReaderState).toHaveBeenCalledOnce();
  });
});

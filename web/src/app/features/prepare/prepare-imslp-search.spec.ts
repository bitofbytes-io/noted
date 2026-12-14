import { ComponentFixture } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IMSLPSearch } from '../../core/models';
import { PrepareComponent } from './prepare.component';
import { PrepareStore } from './prepare.store';
import {
  PrepareApiMock,
  cleanUpImslpFixture,
  createImslpFixture,
  imslpPanel,
  imslpResultButton,
  nocturne,
  prelude,
  typeImslpQuery,
} from './prepare-testing';

describe('IMSLP live search', () => {
  let fixture: ComponentFixture<PrepareComponent>;
  let store: PrepareStore;
  let api: PrepareApiMock;
  let openWindow: ReturnType<typeof vi.spyOn>;

  const type = (query: string) => typeImslpQuery(store, query);
  const text = () => fixture.nativeElement.textContent as string;
  const staleResults = () => fixture.nativeElement.querySelector('.imslp-results.stale');
  const linkField = () =>
    fixture.nativeElement.querySelector('.imslp-link input[type="url"]') as HTMLInputElement;
  const addPDF = () =>
    Array.from(
      fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).find((button) => button.textContent?.trim() === 'Add downloaded PDF')!;

  beforeEach(async () => {
    ({ fixture, store, api, openWindow } = await createImslpFixture());
  });

  afterEach(() => cleanUpImslpFixture(openWindow));

  it('sends nothing below two characters and shows the idle hint', () => {
    type('P');
    vi.advanceTimersByTime(1000);
    type(' P ');
    vi.advanceTimersByTime(1000);
    fixture.detectChanges();
    expect(api.searchIMSLP).not.toHaveBeenCalled();
    expect(store.imslp.status()).toBe('idle');
    expect(text()).toContain('Type at least two characters.');
  });

  it('debounces typing into one request for the last query', () => {
    type('Pre');
    vi.advanceTimersByTime(100);
    type('Prel');
    vi.advanceTimersByTime(100);
    type('Prelu');
    vi.advanceTimersByTime(349);
    expect(api.searchIMSLP).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(1);
    expect(api.searchIMSLP).toHaveBeenCalledWith('Prelu');
  });

  it('searches at once on Enter and cancels the pending debounce', () => {
    type('Prelude');
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    store.imslp.enter(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(api.searchIMSLP).toHaveBeenCalledWith('Prelude');
    vi.advanceTimersByTime(1000);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(1);
  });

  it('skips a repeated query, keeping its results selectable, and caches earlier queries', () => {
    api.searchIMSLP.mockImplementation((query: string) =>
      of({ status: 'ready', results: query === 'Prelude' ? [prelude] : [] }),
    );
    type('Prelude');
    vi.advanceTimersByTime(350);
    type('  prelude ');
    fixture.detectChanges();
    expect(staleResults()).toBeNull();
    vi.advanceTimersByTime(350);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(1);

    type('Prelud');
    vi.advanceTimersByTime(350);
    type('Prelude');
    vi.advanceTimersByTime(350);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(2);
    expect(store.imslp.results()).toEqual([prelude]);
    fixture.detectChanges();
    expect(text()).toContain("Showing IMSLP's top matches");
  });

  it('cancels the in-flight request and ignores its late responses', () => {
    const older = new Subject<IMSLPSearch>();
    const newer = new Subject<IMSLPSearch>();
    api.searchIMSLP.mockReturnValueOnce(older).mockReturnValueOnce(newer);
    type('Prelude');
    vi.advanceTimersByTime(350);
    expect(older.observed).toBe(true);
    fixture.detectChanges();
    expect(text()).toContain('Searching IMSLP…');
    type('Nocturne');
    vi.advanceTimersByTime(350);
    expect(older.observed).toBe(false);
    older.next({ status: 'ready', results: [prelude] });
    expect(store.imslp.results()).toEqual([]);
    expect(store.imslp.status()).toBe('searching');

    newer.next({ status: 'ready', results: [] });
    older.next({ status: 'unavailable', results: [] });
    older.error(new Error('late failure'));
    fixture.detectChanges();
    expect(store.imslp.status()).toBe('ready');
    expect(text()).toContain(
      'No works match. Check the spelling, try the composer alone, or paste a work link.',
    );
    expect(text()).not.toContain('IMSLP is slow right now');
  });

  it('fades and disables earlier results from the first changed keystroke until the newer answer', () => {
    const older = new Subject<IMSLPSearch>();
    const newer = new Subject<IMSLPSearch>();
    api.searchIMSLP
      .mockReturnValueOnce(of({ status: 'ready', results: [prelude] }))
      .mockReturnValueOnce(older)
      .mockReturnValueOnce(newer);
    type('Prelude');
    vi.advanceTimersByTime(350);
    fixture.detectChanges();
    expect(imslpResultButton(fixture, prelude).disabled).toBe(false);

    type('Prelud');
    fixture.detectChanges();
    expect(staleResults()).not.toBeNull();
    expect(imslpResultButton(fixture, prelude).disabled).toBe(true);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(350);
    expect(older.observed).toBe(true);

    // The changed query cancels the in-flight search before its own debounce ends.
    type('Nocturne');
    fixture.detectChanges();
    expect(older.observed).toBe(false);
    expect(store.imslp.status()).not.toBe('ready');
    expect(staleResults()).not.toBeNull();
    expect(imslpResultButton(fixture, prelude).disabled).toBe(true);
    older.next({ status: 'ready', results: [prelude] });
    void imslpPanel(fixture).selectWork(prelude);
    expect(openWindow).not.toHaveBeenCalled();
    expect(store.draft()?.metadata.sourceUrl).toBe('');
    expect(api.searchIMSLP).toHaveBeenCalledTimes(2);

    // They stay disabled while the newer search is in flight.
    vi.advanceTimersByTime(350);
    fixture.detectChanges();
    expect(api.searchIMSLP).toHaveBeenLastCalledWith('Nocturne');
    expect(store.imslp.status()).toBe('searching');
    expect(imslpResultButton(fixture, prelude).disabled).toBe(true);

    newer.next({ status: 'ready', results: [nocturne] });
    fixture.detectChanges();
    expect(store.imslp.results()).toEqual([nocturne]);
    expect(staleResults()).toBeNull();
    expect(imslpResultButton(fixture, nocturne).disabled).toBe(false);
  });

  it('keeps earlier results faded while throttled and retries once the limit refills', () => {
    api.searchIMSLP.mockReturnValueOnce(of({ status: 'ready', results: [prelude] }));
    type('Prelude');
    vi.advanceTimersByTime(350);
    api.searchIMSLP.mockReturnValueOnce(of({ status: 'throttled', results: [] }));
    type('Prelude in C');
    vi.advanceTimersByTime(350);
    fixture.detectChanges();
    expect(text()).toContain("You're searching quickly. Results will catch up in a moment.");
    expect(store.imslp.results()).toEqual([prelude]);
    expect(staleResults()).not.toBeNull();
    expect(linkField().disabled).toBe(false);
    expect(addPDF().disabled).toBe(false);

    api.searchIMSLP.mockReturnValueOnce(of({ status: 'ready', results: [] }));
    vi.advanceTimersByTime(1000);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(3);
    expect(api.searchIMSLP).toHaveBeenLastCalledWith('Prelude in C');
    expect(store.imslp.status()).toBe('ready');
  });

  it('clears results when IMSLP is unavailable and keeps the fallbacks open', () => {
    api.searchIMSLP.mockReturnValueOnce(of({ status: 'ready', results: [prelude] }));
    type('Prelude');
    vi.advanceTimersByTime(350);
    api.searchIMSLP.mockReturnValueOnce(of({ status: 'unavailable', results: [] }));
    type('Chopin Nocturne');
    vi.advanceTimersByTime(350);
    fixture.detectChanges();
    expect(text()).toContain(
      'IMSLP is slow right now. Paste a work link or add a downloaded PDF, or press Enter to try again.',
    );
    expect(store.imslp.results()).toEqual([]);
    expect(fixture.nativeElement.querySelector('.imslp-link').open).toBe(true);
    expect(linkField().disabled).toBe(false);
    expect(addPDF().disabled).toBe(false);

    // An API error reads the same, and the same query can be tried again.
    api.searchIMSLP.mockReturnValueOnce(throwError(() => new Error('offline')));
    type('Chopin Nocturne ');
    vi.advanceTimersByTime(350);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(3);
    expect(store.imslp.status()).toBe('unavailable');
  });

  it('retries an unavailable search once after 30 seconds', () => {
    api.searchIMSLP.mockReturnValue(of({ status: 'unavailable', results: [] }));
    type('Chopin Nocturne');
    vi.advanceTimersByTime(350);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(29_999);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(2);
    expect(api.searchIMSLP).toHaveBeenLastCalledWith('Chopin Nocturne');
    expect(store.imslp.status()).toBe('unavailable');
    vi.advanceTimersByTime(120_000);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(2);

    // A recovered retry shows its results.
    api.searchIMSLP.mockReturnValueOnce(of({ status: 'unavailable', results: [] }));
    api.searchIMSLP.mockReturnValueOnce(of({ status: 'ready', results: [prelude] }));
    type('Prelude');
    vi.advanceTimersByTime(350 + 30_000);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(4);
    expect(store.imslp.status()).toBe('ready');
    expect(store.imslp.results()).toEqual([prelude]);
  });

  it('skips the unavailable retry once the query or panel changed', () => {
    api.searchIMSLP.mockReturnValue(of({ status: 'unavailable', results: [] }));
    type('Chopin Nocturne');
    vi.advanceTimersByTime(350);
    store.imslp.query = 'Chopin Nocturne Op.9';
    vi.advanceTimersByTime(30_000);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(1);

    type('Chopin');
    vi.advanceTimersByTime(350);
    store.chooseSource('all');
    vi.advanceTimersByTime(30_000);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(2);
  });

  it('stops a pending throttled retry when the draft leaves the IMSLP panel', () => {
    api.searchIMSLP.mockReturnValue(of({ status: 'throttled', results: [] }));
    type('Prelude');
    vi.advanceTimersByTime(350);
    expect(store.imslp.status()).toBe('throttled');
    store.setStep('pages');
    vi.advanceTimersByTime(5000);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(1);
    expect(store.imslp.status()).toBe('idle');

    store.setStep('source');
    type('Nocturne');
    vi.advanceTimersByTime(350);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(2);
    store.chooseSource('all');
    vi.advanceTimersByTime(5000);
    expect(api.searchIMSLP).toHaveBeenCalledTimes(2);
  });
});

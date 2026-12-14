import { ElementRef, signal } from '@angular/core';
import { DefaultUrlSerializer, Navigation } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReaderComponent } from './reader.component';
import { createReaderComponent, destroyConstructedReaders, loadedReader } from './reader-testing';
import { loadSpreadPreference } from './reader.utils';

afterEach(destroyConstructedReaders);

describe('ReaderComponent back', () => {
  afterEach(() => sessionStorage.clear());

  /** A router whose last navigation, to the reader, came from `previous`. */
  function routerFrom(previous: string | null) {
    const parse = new DefaultUrlSerializer();
    const previousNavigation = previous
      ? ({ finalUrl: parse.parse(previous) } as Navigation)
      : null;
    return {
      navigate: vi.fn(),
      lastSuccessfulNavigation: signal({ previousNavigation } as Navigation),
    };
  }

  it('goes back to the library it was opened from, with its search', () => {
    const router = routerFrom('/?q=bach&show=all');
    const location = { back: vi.fn() };
    createReaderComponent({}, router, location).back();
    expect(location.back).toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('opens the library with its last search when opened from elsewhere', () => {
    sessionStorage.setItem('noted.libraryQuery', JSON.stringify({ q: 'bach', sort: 7 }));
    for (const previous of [null, '/prepare/draft-1']) {
      const router = routerFrom(previous);
      const location = { back: vi.fn() };
      createReaderComponent({}, router, location).back();
      expect(location.back).not.toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalledWith(['/'], { queryParams: { q: 'bach' } });
    }
  });

  it('opens the plain library without a search saved in this tab', () => {
    const router = routerFrom(null);
    createReaderComponent({}, router).back();
    expect(router.navigate).toHaveBeenCalledWith(['/'], { queryParams: {} });
  });
});

describe('ReaderComponent metronome overlay', () => {
  function tapAt(component: ReaderComponent, target: HTMLElement, clientX: number) {
    component.onScoreTap({ target, clientX } as unknown as MouseEvent);
  }

  it('does not turn the page when the overlay is tapped', () => {
    const { component, layout } = loadedReader({ page: 2, preference: 'single' });
    const overlay = document.createElement('app-metronome');
    overlay.className = 'reader-metronome';
    const button = overlay.appendChild(document.createElement('button'));

    tapAt(component, button, 1200);
    expect(layout.visiblePages()).toEqual([2]);
    tapAt(component, button, 100);
    expect(layout.visiblePages()).toEqual([2]);
  });

  it('still turns pages from the score while the metronome is open', () => {
    const { component, layout } = loadedReader({ page: 2, preference: 'single' });
    component.toggleMetronome();
    const score = document.createElement('canvas');

    tapAt(component, score, 1200);
    expect(layout.visiblePages()).toEqual([3]);
    tapAt(component, score, 100);
    expect(layout.visiblePages()).toEqual([2]);
  });

  it('releases focus from the toggle after a pointer press but not a keyboard press', () => {
    const { component } = loadedReader();
    const toggle = document.createElement('button');
    document.body.appendChild(toggle);

    toggle.focus();
    component.toggleMetronome({ detail: 1, currentTarget: toggle } as unknown as MouseEvent);
    expect(document.activeElement).not.toBe(toggle);

    toggle.focus();
    component.toggleMetronome({ detail: 0, currentTarget: toggle } as unknown as MouseEvent);
    expect(document.activeElement).toBe(toggle);
    toggle.remove();
  });

  it('keeps the chrome visible while a metronome control has keyboard focus', () => {
    vi.useFakeTimers();
    try {
      const { component } = loadedReader();
      const chrome = Reflect.get(component, 'chrome');
      const panel = document.createElement('div');
      const button = panel.appendChild(document.createElement('button'));
      document.body.appendChild(panel);
      Reflect.set(component, 'metronome', new ElementRef(panel));

      button.focus();
      chrome.activity();
      vi.advanceTimersByTime(3100);
      expect(chrome.controlsVisible()).toBe(true);

      button.blur();
      vi.advanceTimersByTime(3100);
      expect(chrome.controlsVisible()).toBe(false);
      panel.remove();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens and closes without touching the page', () => {
    const { component, layout } = loadedReader();
    component.toggleMetronome();
    expect(Reflect.get(component, 'metronomeOpen')()).toBe(true);
    component.toggleMetronome();
    expect(Reflect.get(component, 'metronomeOpen')()).toBe(false);
    expect(layout.visiblePages()).toEqual([1, 2]);
  });
});

describe('ReaderComponent two-page spread', () => {
  afterEach(() => localStorage.clear());

  it.each([
    [1366, 1024, [1, 2]],
    [1024, 1366, [1]],
    [844, 390, [1]],
  ])('shows the automatic layout at %i × %i', (width, height, expected) => {
    expect(loadedReader({ width, height }).layout.visiblePages()).toEqual(expected);
  });

  it('turns a spread by two pages with the arrow, page and pedal keys', () => {
    const { component, layout } = loadedReader();
    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', { key, cancelable: true });
      component.onKeydown(event);
      expect(event.defaultPrevented).toBe(true);
    };

    press('ArrowRight');
    expect(layout.visiblePages()).toEqual([3, 4]);
    press('PageDown');
    expect(layout.visiblePages()).toEqual([5, 6]);
    press('ArrowLeft');
    expect(layout.visiblePages()).toEqual([3, 4]);
    press('PageUp');
    expect(layout.visiblePages()).toEqual([1, 2]);
  });

  it.each([
    [4, [3, 4], '3–4', [1, 2]],
    [5, [5], '5', [3, 4]],
  ])('stops at both ends of a %i-page score', (pages, last, label, previous) => {
    const { component, layout } = loadedReader({ pages });
    component.turnPage(-1);
    expect(layout.visiblePages()).toEqual([1, 2]);
    component.turnPage(1);
    expect(layout.visiblePages()).toEqual([3, 4]);
    component.turnPage(1);
    expect(layout.visiblePages()).toEqual(last);
    expect(layout.pageLabel()).toBe(label);
    component.turnPage(1);
    expect(layout.visiblePages()).toEqual(last);
    component.turnPage(-1);
    expect(layout.visiblePages()).toEqual(previous);
  });

  it('labels one page in scroll mode even on a wide landscape viewport', () => {
    const { layout } = loadedReader({ page: 4, mode: 'scroll' });
    expect(layout.visiblePages()).toEqual([4]);
    expect(layout.pageLabel()).toBe('4');
  });

  it('pairs from the odd page and saves it so a narrower screen resumes there', () => {
    const { component, layout, saveReaderState } = loadedReader({ page: 4 });
    expect(layout.visiblePages()).toEqual([3, 4]);
    expect(layout.pageLabel()).toBe('3–4');
    component.ngOnDestroy();
    expect(saveReaderState.mock.calls[0][1]).toMatchObject({ mode: 'page', lastPage: 3 });
  });

  it('turns one page at a time when the spread is switched off', () => {
    const { component, layout } = loadedReader({ preference: 'single' });
    component.turnPage(1);
    expect(layout.visiblePages()).toEqual([2]);
  });

  it('forces a spread in portrait and a single page in landscape', () => {
    const { layout } = loadedReader({ width: 1024, height: 1366 });
    layout.spreadPreference.set('spread');
    expect(layout.visiblePages()).toEqual([1, 2]);
    layout.viewport.set({ width: 1366, height: 1024 });
    layout.spreadPreference.set('single');
    expect(layout.visiblePages()).toEqual([1]);
  });

  it('never spreads a one-page score', () => {
    expect(loadedReader({ pages: 1 }).layout.visiblePages()).toEqual([1]);
  });

  it('remembers the layout choice on this device', () => {
    const { component, layout } = loadedReader();
    component.cycleSpread();
    expect(layout.spreadPreference()).toBe('single');
    expect(loadSpreadPreference()).toBe('single');
    component.cycleSpread();
    component.cycleSpread();
    component.cycleSpread();
    expect(loadSpreadPreference()).toBe('auto');
  });
});

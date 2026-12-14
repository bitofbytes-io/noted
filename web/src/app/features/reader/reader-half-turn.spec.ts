import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  destroyConstructedReaders,
  layoutOf,
  loadedReader,
  mountReader,
  pageMetrics,
  readerApi,
  shownCanvases,
} from './reader-testing';
import { loadSpreadPreference } from './reader.utils';

afterEach(destroyConstructedReaders);

/** True when a computed style is at its CSS initial, however jsdom serializes it. */
function resetCss(initial: string) {
  return {
    asymmetricMatch: (actual: unknown) => actual === '' || actual === initial,
    toString: () => `reset ('' or '${initial}')`,
  };
}

/** A page shown whole: half-turn clip and shared grid placement are cleared. */
function wholePage(page: string) {
  return { page, clipPath: resetCss('none'), gridArea: resetCss('auto') };
}

function cssLength(value: string): string {
  return value === '0' ? '0px' : value;
}

/** Expand a CSS inset() to [top, right, bottom, left], independent of shorthand. */
function insetBox(clipPath: string): string[] | null {
  const match = /^inset\((.+)\)$/.exec(clipPath.trim());
  if (!match) return null;
  const parts = match[1].trim().split(/\s+/).map(cssLength);
  switch (parts.length) {
    case 1:
      return [parts[0], parts[0], parts[0], parts[0]];
    case 2:
      return [parts[0], parts[1], parts[0], parts[1]];
    case 3:
      return [parts[0], parts[1], parts[2], parts[1]];
    case 4:
      return parts;
    default:
      return null;
  }
}

function sameGridCell(gridArea: string): boolean {
  return gridArea.replace(/\s+/g, '') === '1/1';
}

/** Earlier page bottom half and later page top half, stacked in one grid cell. */
function expectHalfTurnStack(
  shown: ReturnType<typeof shownCanvases>,
  earlier: string,
  later: string,
): void {
  expect(shown.map((canvas) => canvas.page)).toEqual([earlier, later]);
  expect(insetBox(shown[0]?.clipPath ?? '')).toEqual(['50%', '0px', '0px', '0px']);
  expect(insetBox(shown[1]?.clipPath ?? '')).toEqual(['0px', '0px', '50%', '0px']);
  expect(shown.map((canvas) => sameGridCell(canvas.gridArea))).toEqual([true, true]);
}

describe('ReaderComponent half-page turns', () => {
  afterEach(() => localStorage.clear());

  it('never spreads, even on a wide landscape viewport', () => {
    const { layout } = loadedReader({ preference: 'half' });
    expect(layout.visiblePages()).toEqual([1]);
    expect(layout.halfShown()).toBe(false);
  });

  it('turns forward half a page at a time and stops on the last page', () => {
    const { component, layout } = loadedReader({ preference: 'half', pages: 3 });
    expect(layout.visiblePages()).toEqual([1]);
    for (const expected of [[1, 2], [2], [2, 3], [3], [3]]) {
      component.turnPage(1);
      expect(layout.visiblePages()).toEqual(expected);
    }
  });

  it('shows the top of the next page over the bottom of this one between turns', () => {
    const { component, layout } = loadedReader({ preference: 'half', page: 2 });
    component.turnPage(1);
    // The earlier page comes first: its bottom half stays, the later page's top half replaces its top.
    expect(layout.visiblePages()).toEqual([2, 3]);
    expect(layout.pageLabel()).toBe('2–3');
    component.turnPage(1);
    expect(layout.visiblePages()).toEqual([3]);
  });

  it('clips the earlier page to its bottom half and the later to its top half, in one place', () => {
    const fixture = mountReader();
    fixture.detectChanges();
    const component = fixture.componentInstance;
    Reflect.get(component, 'metrics').set(pageMetrics(3));
    layoutOf(component).spreadPreference.set('half');
    Reflect.get(component, 'loading').set(false);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    // Between turns the page shows whole.
    expect(shownCanvases(root)).toEqual([wholePage('1')]);

    component.turnPage(1);
    fixture.detectChanges();
    expect(root.querySelector('.page-stage')?.classList.contains('half-turn')).toBe(true);
    // The earlier page keeps its bottom half; the later page's top half takes the rest.
    expectHalfTurnStack(shownCanvases(root), '1', '2');

    component.turnPage(1);
    fixture.detectChanges();
    expect(root.querySelector('.page-stage')?.classList.contains('half-turn')).toBe(false);
    expect(shownCanvases(root)).toEqual([wholePage('2')]);
  });

  it('retraces the same half steps backward', () => {
    const { component, layout } = loadedReader({ preference: 'half', page: 2 });
    component.turnPage(-1);
    expect(layout.visiblePages()).toEqual([1, 2]);
    component.turnPage(-1);
    expect(layout.visiblePages()).toEqual([1]);
    component.turnPage(-1);
    expect(layout.visiblePages()).toEqual([1]);
  });

  it('turns with the arrow, page and pedal keys', () => {
    const { component, layout } = loadedReader({ preference: 'half', pages: 3 });
    component.onKeydown(new KeyboardEvent('keydown', { key: 'PageDown', cancelable: true }));
    component.onKeydown(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));
    expect(layout.visiblePages()).toEqual([2]);
    component.onKeydown(new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true }));
    expect(layout.visiblePages()).toEqual([1, 2]);
  });

  it('enables the page buttons by half-turn position', () => {
    const { component, layout } = loadedReader({ preference: 'half', pages: 2 });
    const canBack = () => layout.canTurnBack();
    const canForward = () => layout.canTurnForward();
    expect([canBack(), canForward()]).toEqual([false, true]);
    component.turnPage(1);
    expect([canBack(), canForward()]).toEqual([true, true]);
    component.turnPage(1);
    expect([canBack(), canForward()]).toEqual([true, false]);
  });

  it('saves the earlier page so a reload resumes on a whole page', async () => {
    const { component, layout, saveReaderState } = loadedReader({ preference: 'half', pages: 3 });
    for (let i = 0; i < 3; i++) component.turnPage(1);
    expect(layout.visiblePages()).toEqual([2, 3]);
    component.ngOnDestroy();
    const saved = saveReaderState.mock.calls[0][1];
    expect(saved).toMatchObject({ mode: 'page', lastPage: 2 });

    const fixture = mountReader(readerApi(saved));
    const reopened = fixture.componentInstance;
    layoutOf(reopened).spreadPreference.set('half');
    vi.spyOn(Reflect.get(reopened, 'pdf'), 'load').mockResolvedValue(pageMetrics(3));
    fixture.detectChanges();
    await vi.waitFor(() => expect(Reflect.get(reopened, 'loading')()).toBe(false));
    fixture.detectChanges();
    expect(shownCanvases(fixture.nativeElement)).toEqual([wholePage('2')]);
  });

  it('leaves the half step when the layout changes', () => {
    const { component, layout } = loadedReader({ preference: 'half', pages: 3 });
    component.turnPage(1);
    component.cycleSpread();
    expect(layout.spreadPreference()).toBe('auto');
    expect(layout.halfShown()).toBe(false);
    expect(layout.halfTurned()).toBe(false);
  });

  it('leaves the half step when the mode changes, in both directions', async () => {
    vi.useFakeTimers();
    try {
      const { component, layout } = loadedReader({ preference: 'half', pages: 3 });
      component.turnPage(1);
      expect(layout.halfTurned()).toBe(true);
      component.setMode('scroll');
      await vi.advanceTimersByTimeAsync(0);
      expect(layout.halfTurned()).toBe(false);
      component.setMode('page');
      await vi.advanceTimersByTimeAsync(0);
      expect(layout.halfTurned()).toBe(false);
      expect(layout.visiblePages()).toEqual([1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['single', 4, [2]],
    ['spread', 4, [3, 4]],
    ['half', 1, [1]],
  ] as const)('turns normally in %s with %i pages', (preference, pages, expected) => {
    const { component, layout } = loadedReader({ preference, pages });
    component.turnPage(1);
    expect(layout.visiblePages()).toEqual(expected);
  });

  it('remembers the half-turn choice on this device', () => {
    const { component, layout } = loadedReader({ preference: 'spread' });
    component.cycleSpread();
    expect(layout.spreadPreference()).toBe('half');
    expect(loadSpreadPreference()).toBe('half');
  });
});

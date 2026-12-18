import { Subject } from 'rxjs';
import { ElementRef, QueryList } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PdfDocument } from './pdf-document.service';
import {
  destroyConstructedReaders,
  loadedReader,
  mountReader,
  initialReaderState,
  readerApi,
  pageMetrics,
  ReaderOptions,
} from './reader-testing';

beforeEach(() => {
  // Drive renders explicitly, without scheduled frames racing the assertions.
  vi.useFakeTimers();
});

afterEach(() => {
  destroyConstructedReaders();
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

function queryList<T>(elements: T[]) {
  const list = new QueryList<ElementRef<T>>();
  list.reset(elements.map((element) => new ElementRef(element)));
  return list;
}

function renderReader(options: ReaderOptions = { preference: 'single' }, count = 1) {
  const { component, layout } = loadedReader(options);
  const pdf: PdfDocument = Reflect.get(component, 'pdf');
  const renderVisible = (): Promise<void> => Reflect.get(component, 'renderer').renderVisible();

  function attachCanvases() {
    const canvases = Array.from({ length: count }, () => document.createElement('canvas'));
    const published = canvases.map((canvas) => {
      const pages: number[] = [];
      const drawImage = (source: HTMLCanvasElement) => pages.push(Number(source.dataset['page']));
      vi.spyOn(canvas, 'getContext').mockReturnValue({
        drawImage,
      } as unknown as CanvasRenderingContext2D);
      return pages;
    });
    Reflect.set(component, 'canvases', queryList(canvases));
    return { canvases, published };
  }

  function draw(canvas: HTMLCanvasElement, page: number, width: number) {
    canvas.width = width;
    canvas.height = 200;
    canvas.dataset['page'] = String(page);
  }
  const renderPage = vi
    .spyOn(pdf, 'renderPage')
    .mockImplementation(async (canvas, page, width) => draw(canvas, page, width));

  function delayNextRender() {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => (finish = resolve));
    renderPage.mockImplementationOnce((canvas, page, width) => {
      draw(canvas, page, width);
      return pending;
    });
    return finish;
  }

  return {
    component,
    layout,
    pdf,
    renderPage,
    renderVisible,
    delayNextRender,
    attachCanvases,
    ...attachCanvases(),
  };
}

describe('ReaderComponent page rendering', () => {
  it('discards a page that changed while its render was in flight', async () => {
    const { component, renderPage, renderVisible, delayNextRender, published } = renderReader();
    const finish = delayNextRender();
    const first = renderVisible();
    component.turnPage(1);
    finish();
    await first;
    expect(published[0]).toEqual([]);

    await renderVisible();
    expect(renderPage.mock.calls.map((call) => call[1])).toEqual([1, 2]);
    expect(published[0]).toEqual([2]);
  });

  it('reuses an unchanged page but redraws it after another page used its canvas', async () => {
    const { component, renderPage, renderVisible, published } = renderReader();
    await renderVisible();
    await renderVisible();
    component.turnPage(1);
    await renderVisible();
    component.turnPage(-1);
    await renderVisible();

    expect(renderPage.mock.calls.map((call) => call[1])).toEqual([1, 2, 1]);
    expect(published[0]).toEqual([1, 2, 1]);
  });

  it('keeps the canvas blank when a turn is reversed before rendering finishes', async () => {
    const {
      component,
      canvases: [canvas],
      renderVisible,
      delayNextRender,
      published,
    } = renderReader();
    await renderVisible();
    expect(canvas.width).toBeGreaterThan(0);
    expect(published[0]).toEqual([1]);

    component.turnPage(1);
    expect(canvas.width).toBe(0);
    const finish = delayNextRender();
    const stale = renderVisible();
    component.turnPage(-1);
    finish();
    await stale;
    expect(canvas.width).toBe(0);
    expect(published[0]).toEqual([1]);

    await renderVisible();
    expect(canvas.width).toBeGreaterThan(0);
    expect(published[0]).toEqual([1, 1]);
  });

  it('renders each spread left to right into separate canvases', async () => {
    const { component, renderPage, renderVisible, published } = renderReader(
      { preference: 'spread' },
      2,
    );
    await renderVisible();
    // Each page gets half the stage, less the padding and the gap between them.
    expect(renderPage.mock.calls.map((call) => call[2])).toEqual([667, 667]);
    expect(published).toEqual([[1], [2]]);

    component.turnPage(1);
    await renderVisible();
    expect(published).toEqual([
      [1, 3],
      [2, 4],
    ]);
  });

  it('waits for the canvases to match the pages before rendering', async () => {
    const { renderVisible, renderPage } = renderReader({ preference: 'spread' }, 1);
    await renderVisible();
    expect(renderPage).not.toHaveBeenCalled();
  });

  it('redraws the same pages at spread width after a full-width half turn', async () => {
    // The short stage limits the height of both layouts equally.
    const { component, renderPage, renderVisible, published } = renderReader(
      { preference: 'half', height: 600 },
      2,
    );
    component.turnPage(1);
    await renderVisible();
    expect(renderPage.mock.calls.map((call) => call[2])).toEqual([1342, 1342]);
    expect(published).toEqual([[1], [2]]);

    component.cycleSpread();
    await renderVisible();
    expect(renderPage.mock.calls.slice(2).map((call) => call[2])).toEqual([667, 667]);
    expect(published).toEqual([
      [1, 1],
      [2, 2],
    ]);
  });

  it.each([
    [1000, 600, -100],
    [600, 1000, 100],
    [800, 800, 0],
  ])(
    'centers halves of %i and %i px and clears the shift on completion',
    async (earlier, later, shift) => {
      const { component, layout, renderPage, renderVisible } = renderReader(
        { preference: 'half' },
        2,
      );
      renderPage.mockImplementation(async (canvas, page) => {
        canvas.style.height = `${page === 1 ? earlier : later}px`;
      });
      component.turnPage(1);
      await renderVisible();
      expect(layout.halfShift()).toBe(shift);
      component.turnPage(1);
      expect(layout.halfShift()).toBe(0);
    },
  );
});

describe('ReaderComponent scroll rendering', () => {
  function scrollReader(count = 1) {
    const reader = renderReader({ mode: 'scroll', pages: count, width: 200, height: 100 }, count);
    const pages = Array.from({ length: count }, (_, index) => ({
      top: index * 100,
      clientWidth: 200,
      getBoundingClientRect() {
        return { top: this.top, bottom: this.top + 100 };
      },
    }));
    Reflect.set(reader.component, 'scrollPages', queryList(pages));
    return { ...reader, pages };
  }

  it('renders the replacement canvas even if the old document finishes after reload', async () => {
    const { component, pdf, renderPage, renderVisible, delayNextRender, attachCanvases, canvases } =
      scrollReader();
    vi.spyOn(pdf, 'load').mockResolvedValue(pageMetrics(1));
    const finish = delayNextRender();
    const old = renderVisible();
    component.reload();
    await vi.advanceTimersByTimeAsync(0);
    expect(pdf.load).toHaveBeenCalledOnce();
    const replacement = attachCanvases().canvases[0];
    finish();
    await old;

    expect(canvases[0].width).toBe(0);
    await renderVisible();
    await renderVisible();
    expect(renderPage).toHaveBeenCalledTimes(2);
    expect(renderPage.mock.calls[1][0]).toBe(replacement);
    expect(replacement.width).toBe(200);
  });

  it('lets a slow scroll render finish while scrolling refreshes the visible pages', async () => {
    const { renderPage, renderVisible, delayNextRender } = scrollReader();
    const finish = delayNextRender();
    const slow = renderVisible();
    for (let refresh = 0; refresh < 5; refresh++) await renderVisible();
    expect(renderPage).toHaveBeenCalledOnce();
    finish();
    await slow;
    await renderVisible();
    expect(renderPage).toHaveBeenCalledOnce();
  });

  it('keeps the resized canvas when the previous render finishes during resize', async () => {
    const { renderPage, renderVisible, delayNextRender, pages, canvases } = scrollReader();
    const finish = delayNextRender();
    const old = renderVisible();
    pages[0].clientWidth = 180;
    const finishResized = delayNextRender();
    const resized = renderVisible();
    finish();
    finishResized();
    await Promise.all([old, resized]);
    await renderVisible();

    expect(renderPage.mock.calls.map((call) => call[2])).toEqual([200, 180]);
    expect(canvases[0].width).toBe(180);
  });

  it('evicts distant scroll canvases and renders them again when they return', async () => {
    const { renderPage, renderVisible, pages, canvases } = scrollReader(2);
    await renderVisible();
    expect(canvases[1].width).toBe(200);

    pages[1].top = 400;
    await renderVisible();
    expect(canvases[1].width).toBe(0);
    expect(canvases[1].height).toBe(0);

    pages[1].top = 100;
    await renderVisible();
    expect(renderPage.mock.calls.map((call) => call[1])).toEqual([1, 2, 2]);
    expect(canvases[1].width).toBe(200);
  });
});

it('does not load a PDF after leaving the reader', async () => {
  const piece = new Subject<{ pdf: { checksumSha256: string; contentUrl: string } }>();
  const load = vi.spyOn(PdfDocument.prototype, 'load').mockResolvedValue([]);
  const fixture = mountReader({ ...readerApi(initialReaderState), piece: () => piece });
  fixture.detectChanges();
  expect(piece.observed).toBe(true);
  fixture.destroy();
  expect(piece.observed).toBe(false);
  piece.next({ pdf: { checksumSha256: initialReaderState.pdfChecksumSha256, contentUrl: '/pdf' } });
  piece.complete();
  await vi.advanceTimersByTimeAsync(1);
  expect(load).not.toHaveBeenCalled();
});

it('reports an active page render failure and releases the wake lock', async () => {
  const { component, renderPage } = renderReader();
  const stop = vi.spyOn(Reflect.get(component, 'wakeLock'), 'stop');
  renderPage.mockRejectedValueOnce(new Error('canvas unavailable'));
  component.turnPage(1);
  await vi.advanceTimersByTimeAsync(32);
  expect(Reflect.get(component, 'error')()).toBe('Canvas unavailable.');
  expect(stop).toHaveBeenCalled();
});

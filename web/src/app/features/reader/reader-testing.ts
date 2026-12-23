// Shared TestBed setup for the Reader specs. Not part of the application bundle.
import { Location } from '@angular/common';
import { ElementRef, QueryList } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { NEVER, of } from 'rxjs';
import { vi } from 'vitest';
import { ApiService } from '../../core/api.service';
import { ReaderMode, ReaderState } from '../../core/models';
import { ReaderLayout } from './reader-layout';
import { ReaderComponent } from './reader.component';
import { SpreadPreference } from './reader.utils';

export function configureReaderTestBed(
  api: object,
  router: object = { navigate: vi.fn() },
  location: object = { back: vi.fn() },
): void {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ApiService, useValue: api },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: convertToParamMap({ pieceId: 'piece' }) } },
      },
      { provide: Router, useValue: router },
      { provide: Location, useValue: location },
    ],
  });
}

// Readers built outside the TestBed's component lifecycle. Each spec destroys them after every test
// so no render frame or save timer outlives it.
const constructedReaders: ReaderComponent[] = [];

export function destroyConstructedReaders(): void {
  for (const reader of constructedReaders.splice(0)) {
    if (Reflect.get(reader, 'destroyed')) continue;
    // Teardown must not save reader state, which would call the test's API stub again.
    Reflect.get(reader, 'loading').set(true);
    reader.ngOnDestroy();
  }
  vi.unstubAllGlobals();
}

export function createReaderComponent(
  api: object = {},
  router: object = { navigate: vi.fn() },
  location: object = { back: vi.fn() },
): ReaderComponent {
  configureReaderTestBed(api, router, location);
  const reader = TestBed.runInInjectionContext(() => new ReaderComponent());
  constructedReaders.push(reader);
  return reader;
}

/**
 * Mounts the reader through the TestBed, so its real template and styles are in the document and
 * the TestBed destroys it. Page rendering is stubbed out; the canvases stay empty.
 */
export function mountReader(api: object = { piece: () => NEVER, readerState: () => NEVER }) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  configureReaderTestBed(api);
  const fixture = TestBed.createComponent(ReaderComponent);
  Reflect.set(fixture.componentInstance, 'scheduleRender', () => undefined);
  return fixture;
}

/** The canvases the reader shows, with the CSS the browser would clip and place them by. */
export function shownCanvases(root: HTMLElement) {
  return Array.from(root.querySelectorAll('canvas')).map((canvas) => {
    const style = getComputedStyle(canvas);
    return { page: canvas.dataset['page'], clipPath: style.clipPath, gridArea: style.gridArea };
  });
}

export function layoutOf(component: ReaderComponent): ReaderLayout {
  return Reflect.get(component, 'layout');
}

export function pageMetrics(pages: number) {
  return Array.from({ length: pages }, (_, i) => ({ page: i + 1, ratio: 0.75 }));
}

export const initialReaderState: ReaderState = {
  pieceId: 'piece',
  pdfChecksumSha256: 'a'.repeat(64),
  mode: 'page',
  lastPage: 1,
  scrollPosition: 0,
  zoom: 1,
  scrollSpeed: 5,
  scrollPaused: true,
};

export function readerApi(state: ReaderState) {
  return {
    piece: () => of({ pdf: { checksumSha256: state.pdfChecksumSha256, contentUrl: '/pdf' } }),
    readerState: () => of(state),
    recordPractice: vi.fn(() => of(true)),
    saveReaderState: vi.fn((_id: string, saved: ReaderState) => of(saved)),
  };
}

export interface ReaderOptions {
  pages?: number;
  page?: number;
  width?: number;
  height?: number;
  preference?: SpreadPreference;
  mode?: ReaderMode;
  scrollTop?: number;
  paused?: boolean;
}

/** A loaded score without a mounted template. Rendering specs attach their own canvases. */
export function loadedReader({
  pages = 6,
  page = 1,
  width = 1366,
  height = 1024,
  preference = 'auto',
  mode = 'page',
  scrollTop = 0,
  paused = true,
}: ReaderOptions = {}) {
  const state: ReaderState = {
    ...initialReaderState,
    mode,
    lastPage: page,
    scrollPosition: scrollTop,
    scrollPaused: paused,
  };
  const api = readerApi(state);
  const component = createReaderComponent(api);
  const layout = layoutOf(component);
  layout.viewport.set({ width, height });
  layout.spreadPreference.set(preference);
  Reflect.set(
    component,
    'stage',
    new ElementRef({
      clientWidth: width,
      clientHeight: height,
      scrollTop,
      getBoundingClientRect: () => ({ left: 0, top: 0, bottom: height, height, width }),
    }),
  );
  Reflect.set(component, 'scrollPages', new QueryList<ElementRef<HTMLElement>>());
  Reflect.set(component, 'pieceId', state.pieceId);
  Reflect.set(component, 'loadedPDFChecksum', state.pdfChecksumSha256);
  Reflect.get(component, 'metrics').set(pageMetrics(pages));
  Reflect.get(component, 'currentPage').set(page);
  Reflect.get(component, 'mode').set(mode);
  Reflect.get(component, 'paused').set(paused);
  Reflect.get(component, 'loading').set(false);
  return { component, layout, saveReaderState: api.saveReaderState };
}

import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  Router,
  ROUTER_OUTLET_DATA,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { of } from 'rxjs';
import { Mocked, vi } from 'vitest';
import { ApiService } from '../../core/api.service';
import { Piece, Preferences, Session } from '../../core/models';
import { LibraryComponent } from './library.component';
import { summaryOf } from './library.utils';
import type { TestPiece } from './piece-testing';

export { type TestPiece, testPiece } from './piece-testing';

export async function libraryFixture({
  rows = [],
  preferences = {},
  params = {},
  session = { authenticated: true, authMode: 'development', development: true },
  api: overrides,
}: {
  rows?: TestPiece[];
  preferences?: Partial<Preferences>;
  params?: Record<string, string>;
  session?: Session;
  api?: Partial<Mocked<ApiService>>;
} = {}) {
  const find = (id: string) => rows.find((piece) => piece.id === id)!;
  const api = {
    imports: vi.fn(() => of([])),
    preferences: vi.fn(() => of({ libraryFilter: 'all', librarySort: 'composer', ...preferences })),
    savePreferences: vi.fn((change: Partial<Preferences>) => of(change)),
    pieceSummaries: vi.fn(() => of(rows.map(summaryOf))),
    continuePiece: vi.fn(() => of(null)),
    piece: vi.fn((id: string) => of(find(id))),
    updatePiece: vi.fn((id: string, change: Partial<Piece>) => of({ ...find(id), ...change })),
    ...overrides,
  };
  TestBed.configureTestingModule({
    imports: [LibraryComponent],
    providers: [
      provideRouter([]),
      { provide: ROUTER_OUTLET_DATA, useValue: signal(session) },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { queryParamMap: convertToParamMap(params) } },
      },
      { provide: ApiService, useValue: api },
    ],
  });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(LibraryComponent);
  const root = fixture.nativeElement as HTMLElement;
  for (const dialog of root.querySelectorAll('dialog')) {
    dialog.showModal = vi.fn();
    dialog.close = vi.fn(() => dialog.dispatchEvent(new Event('close')));
  }
  const render = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  fixture.detectChanges();
  await render();

  const input = root.querySelector<HTMLInputElement>('.search input')!;
  const titles = () =>
    [...root.querySelectorAll('.piece-row strong')].map((h) => h.textContent?.trim());
  const type = async (text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await render();
    return titles();
  };
  const choose = async (menu: 'filter' | 'sort', label: string) => {
    const options = [...root.querySelectorAll<HTMLButtonElement>('.' + menu + 's button')];
    options.find((button) => button.firstChild?.textContent?.trim() === label)!.click();
    await render();
  };
  const action = async (label: string) => {
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('.actions button')];
    buttons.find((button) => button.textContent?.trim().startsWith(label))!.click();
    await render();
  };
  const details = async () => {
    root.querySelector<HTMLButtonElement>('.more')!.click();
    await render();
  };
  return { fixture, api, navigate, root, render, input, type, titles, choose, action, details };
}

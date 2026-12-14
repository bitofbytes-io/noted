import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Mocked, vi } from 'vitest';
import { ApiService } from '../../core/api.service';
import { Piece, PieceSummary, Preferences } from '../../core/models';
import { LibraryComponent } from './library.component';
import { summaryOf } from './library.utils';

/** A test piece that is both a whole piece and its library row. */
export type TestPiece = Piece & PieceSummary;

export function testPiece(fields: Partial<Piece> & Pick<Piece, 'id' | 'title'>): TestPiece {
  const piece = {
    composer: '',
    favorite: false,
    status: 'playing',
    sourceUrl: '',
    listeningUrl: '',
    notes: '',
    aliases: '',
    opus: '',
    musicKey: '',
    createdAt: '2026-10-01T09:00:00Z',
    updatedAt: '2026-10-01T09:00:00Z',
    pdf: null,
    lastPlayedAt: null,
    ...fields,
  } as Piece;
  return { ...piece, searchText: summaryOf(piece).searchText };
}

export async function libraryFixture({
  rows = [],
  preferences = {},
  params = {},
  api: overrides,
}: {
  rows?: TestPiece[];
  preferences?: Partial<Preferences>;
  params?: Record<string, string>;
  api?: Partial<Mocked<ApiService>>;
} = {}) {
  const find = (id: string) => rows.find((piece) => piece.id === id)!;
  const api = {
    session: vi.fn(() => of({ authenticated: true, authMode: 'development', development: true })),
    imports: vi.fn(() => of([])),
    preferences: vi.fn(() =>
      of({ libraryFilter: 'current', librarySort: 'title', ...preferences }),
    ),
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
  const titles = () => [...root.querySelectorAll('.piece-row h2')].map((h) => h.textContent);
  const type = async (text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await render();
    return titles();
  };
  const choose = async (menu: 'filter' | 'sort', label: string) => {
    const group = root.querySelector(`.${menu}-menu`)!;
    group.querySelector<HTMLButtonElement>('.menu-button')!.click();
    await render();
    const options = [...group.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    options
      .find((option) => option.querySelector('.menu-option span')?.textContent === label)!
      .click();
    await render();
  };
  return { fixture, api, navigate, root, render, input, type, titles, choose };
}

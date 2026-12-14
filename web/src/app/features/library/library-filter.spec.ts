import { Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { Piece } from '../../core/models';
import { libraryFixture, TestPiece, testPiece } from './library-testing';

describe('LibraryComponent status and filter', () => {
  const row = (id: string, status: Piece['status'], favorite = false) =>
    testPiece({ id, title: `Piece ${id}`, status, favorite });

  it('opens on the remembered filter and remembers a new choice from the menu', async () => {
    const { api, root, render, titles, choose } = await libraryFixture({
      preferences: { libraryFilter: 'favorites' },
      rows: [row('a', 'shelved', true), row('b', 'playing'), row('c', 'shelved')],
    });
    const button = () => root.querySelector('.filter-menu .menu-button') as HTMLButtonElement;
    const options = () =>
      [...root.querySelectorAll('.filter-menu .menu-options button')] as HTMLElement[];
    expect(titles()).toEqual(['Piece a']);
    // The button shows only the choice; assistive technology hears "Show: Favorites".
    expect(button().textContent?.trim()).toBe('Show: Favorites');
    expect(button().querySelector('.sr-only')?.textContent).toBe('Show: ');
    expect(root.querySelector('.search-row select')).toBeNull();

    button().click();
    await render();
    expect(root.querySelector('.filter-menu [role="menu"]')?.getAttribute('aria-label')).toBe(
      'Show',
    );
    expect(options().map((option) => option.textContent?.trim())).toEqual([
      'Learning & Playing',
      'All',
      'Favorites',
      'Learning',
      'Playing',
      'Shelved',
    ]);
    const checked = options().filter((option) => option.getAttribute('aria-checked') === 'true');
    expect(checked.map((option) => option.textContent?.trim())).toEqual(['Favorites']);

    options()[5].click();
    await render();
    expect(button().textContent?.trim()).toBe('Show: Shelved');
    expect(api.savePreferences).toHaveBeenCalledWith({ libraryFilter: 'shelved' });
    // The library filters what it loaded; it does not ask the server again.
    expect(titles()).toEqual(['Piece a', 'Piece c']);
    expect(api.pieceSummaries).toHaveBeenCalledTimes(1);

    // Choosing the current filter again does not save.
    await choose('filter', 'Shelved');
    expect(api.savePreferences).toHaveBeenCalledTimes(1);
  });

  it('opens one menu at a time', async () => {
    const { root, render } = await libraryFixture({ rows: [row('a', 'playing')] });
    const menus = () => [...root.querySelectorAll('[role="menu"]')].map((menu) => menu.id);
    (root.querySelector('.filter-menu .menu-button') as HTMLButtonElement).click();
    await render();
    expect(menus().length).toBe(1);
    const filterMenu = menus()[0];
    (root.querySelector('.sort-menu .menu-button') as HTMLButtonElement).click();
    await render();
    expect(menus().length).toBe(1);
    expect(menus()[0]).not.toBe(filterMenu);
  });

  it('changes a status from the row and drops it when it leaves the filter', async () => {
    const { api, root, render, titles } = await libraryFixture({
      rows: [row('a', 'playing'), row('b', 'learning')],
    });
    expect(titles()).toEqual(['Piece a', 'Piece b']);
    const select = root.querySelector('.row-status select') as HTMLSelectElement;
    expect(select.value).toBe('playing');

    select.value = 'learning';
    select.dispatchEvent(new Event('change'));
    await render();
    expect(api.updatePiece).toHaveBeenLastCalledWith('a', { status: 'learning' });
    expect(titles()).toEqual(['Piece a', 'Piece b']);

    (root.querySelector('.row-status select') as HTMLSelectElement).value = 'shelved';
    root.querySelector('.row-status select')!.dispatchEvent(new Event('change'));
    await render();
    expect(api.updatePiece).toHaveBeenLastCalledWith('a', { status: 'shelved' });
    expect(titles()).toEqual(['Piece b']);
  });

  it('saves rapid status changes on a row in order and never shows a stale reply', async () => {
    const { api, root, render } = await libraryFixture({
      preferences: { libraryFilter: 'all' },
      rows: [row('a', 'playing')],
    });
    const inFlight = new Subject<TestPiece>();
    api.updatePiece.mockImplementationOnce(() => inFlight);
    const select = () => root.querySelector('.row-status select') as HTMLSelectElement;
    const choose = async (status: string) => {
      select().value = status;
      select().dispatchEvent(new Event('change'));
      await render();
    };

    await choose('learning');
    await choose('shelved');
    expect(api.updatePiece).toHaveBeenCalledTimes(1);
    expect(select().value).toBe('shelved');

    // The older reply arrives after the newer choice: it must not win.
    inFlight.next(row('a', 'learning'));
    inFlight.complete();
    await vi.waitFor(() => expect(api.updatePiece).toHaveBeenCalledTimes(2));
    await render();
    expect(api.updatePiece.mock.calls).toEqual([
      ['a', { status: 'learning' }],
      ['a', { status: 'shelved' }],
    ]);
    expect(select().value).toBe('shelved');
  });

  it('puts a row back to its saved status when a status change fails', async () => {
    const { api, root, render } = await libraryFixture({
      preferences: { libraryFilter: 'all' },
      rows: [row('a', 'playing')],
    });
    api.updatePiece.mockImplementationOnce(() => throwError(() => new Error('offline')));
    const select = root.querySelector('.row-status select') as HTMLSelectElement;
    select.value = 'shelved';
    select.dispatchEvent(new Event('change'));
    await vi.waitFor(async () => {
      await render();
      expect(root.querySelector('.notice')?.textContent).toContain('Offline.');
    });
    expect((root.querySelector('.row-status select') as HTMLSelectElement).value).toBe('playing');
  });

  it('keeps a favorite saved while a status change fails', async () => {
    const { api, root, render } = await libraryFixture({
      preferences: { libraryFilter: 'all' },
      rows: [row('a', 'playing')],
    });
    const status = new Subject<TestPiece>();
    api.updatePiece.mockReturnValueOnce(status);
    const select = root.querySelector('.row-status select') as HTMLSelectElement;
    select.value = 'learning';
    select.dispatchEvent(new Event('change'));
    await render();

    (root.querySelector('[aria-label="Add to favorites"]') as HTMLButtonElement).click();
    await render();
    status.error(new Error('offline'));
    await render();
    expect(root.querySelector('.notice')?.textContent).toContain('Offline.');
    expect(root.querySelector('[aria-label="Remove from favorites"]')).not.toBeNull();
  });
});

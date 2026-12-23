import { of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { Piece } from '../../core/models';
import { libraryFixture, TestPiece, testPiece } from './library-testing';

describe('LibraryComponent status and filter', () => {
  const row = (id: string, status: Piece['status'], favorite = false) =>
    testPiece({ id, title: `Piece ${id}`, status, favorite });

  it('opens on the remembered filter and remembers a new choice from the tabs', async () => {
    const { api, root, titles, choose } = await libraryFixture({
      preferences: { libraryFilter: 'favorites' },
      rows: [row('a', 'shelved', true), row('b', 'playing'), row('c', 'shelved')],
    });
    expect(titles()).toEqual(['Piece a']);
    expect(root.querySelector('.filters [aria-pressed="true"]')?.textContent).toContain(
      'Favorites',
    );
    await choose('filter', 'Shelved');
    expect(titles()).toEqual(['Piece a', 'Piece c']);
    await choose('filter', 'Shelved');
    expect(api.savePreferences.mock.calls).toEqual([[{ libraryFilter: 'shelved' }]]);
    expect(api.pieceSummaries).toHaveBeenCalledOnce();
  });

  it('keeps the sheet open as the piece leaves the filter', async () => {
    const { api, details, action, titles, root } = await libraryFixture({
      rows: [row('a', 'learning')],
      preferences: { libraryFilter: 'learning' },
    });
    await details();
    await action('Playing');
    expect(api.updatePiece).toHaveBeenCalledWith('a', { status: 'playing' });
    expect(titles()).toEqual([]);
    expect(root.querySelector('.statuses [aria-pressed="true"]')?.textContent).toContain('Playing');
  });
  it('saves rapid status changes in order without reverting to a stale reply', async () => {
    const { api, details, action, root, render } = await libraryFixture({
      rows: [row('a', 'playing')],
    });
    const first = new Subject<TestPiece>();
    api.updatePiece.mockReturnValueOnce(first);
    await details();
    await action('Learning');
    await action('Shelved');
    expect(api.updatePiece).toHaveBeenCalledOnce();
    const current = () => root.querySelector('.statuses [aria-pressed="true"]')?.textContent;
    expect(current()).toContain('Shelved');
    first.next(row('a', 'learning'));
    first.complete();
    await vi.waitFor(() => expect(api.updatePiece).toHaveBeenCalledTimes(2));
    await render();
    expect(api.updatePiece.mock.calls).toEqual([
      ['a', { status: 'learning' }],
      ['a', { status: 'shelved' }],
    ]);
    expect(current()).toContain('Shelved');
  });
  it.each(['status', 'favorite', 'offline'])(
    'preserves concurrent changes after a delayed %s response',
    async (outcome) => {
      const { api, details, action, root, render } = await libraryFixture({
        rows: [row('a', 'playing')],
      });
      const first = new Subject<TestPiece>();
      api.updatePiece.mockReturnValueOnce(first);
      await details();
      const favorite = outcome === 'favorite';
      await action(favorite ? 'Add to favorites' : 'Learning');
      await action(favorite ? 'Learning' : 'Add to favorites');
      if (outcome === 'offline') first.error(new Error('offline'));
      else first.next(row('a', favorite ? 'playing' : 'learning', favorite));
      await render();
      expect(root.querySelector('.statuses [aria-pressed="true"]')?.textContent).toContain(
        outcome === 'offline' ? 'Playing' : 'Learning',
      );
      expect(root.querySelector('.actions')?.textContent).toContain('Remove from favorites');
      if (outcome === 'offline')
        expect(root.querySelector('.notice')?.textContent).toContain('Offline.');
    },
  );
  it('adds and undoes today without opening the reader', async () => {
    const recordPractice = vi.fn().mockReturnValue(of(true)),
      undoPractice = vi.fn().mockReturnValue(of(undefined));
    const { details, action, root } = await libraryFixture({
      rows: [row('a', 'playing')],
      api: { recordPractice, undoPractice },
    });
    await details();
    await action('I practiced');
    await details();
    expect(root.querySelector('.art')?.textContent).toContain('Stroke 1');
    await action('Practiced today');
    expect(undoPractice.mock.calls).toEqual(recordPractice.mock.calls);
    expect(root.querySelector('.art')?.textContent).toContain('Stroke 0');
  });
});

it('keeps a failed mark available for retry and displays the error on the sheet', async () => {
  const recordPractice = vi.fn().mockReturnValue(throwError(() => new Error('offline')));
  const { details, action, root } = await libraryFixture({
    rows: [testPiece({ id: 'test', title: 'Etude' })],
    api: { recordPractice },
  });
  await details();
  await action('I practiced');
  expect(root.querySelector('.actions [role="alert"]')?.textContent).toContain('Offline.');
  expect(root.querySelector('.art')?.textContent).toContain('Stroke 0');
  expect(root.querySelector('.actions')?.textContent).toContain('I practiced');
});

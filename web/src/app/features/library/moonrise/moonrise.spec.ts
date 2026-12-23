import { of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppearanceChange } from '../../../core/appearance';
import { libraryFixture, testPiece } from '../library-testing';
import { edition, generate, original } from './edition';

const moon = testPiece({ id: 'a', title: 'Clair de lune', composer: 'Claude Debussy' });
const evening = testPiece({ id: 'b', title: 'Gymnopédie No. 1', composer: 'Erik Satie' });
const shelved = testPiece({ id: 'c', title: 'Waltz', status: 'shelved' });

describe('Moonrise', () => {
  afterEach(() => vi.restoreAllMocks());

  it('binds pieces without overrides, including unknown composers, and preserves their scenes on shuffle', () => {
    for (let n = 0; n < 100; n++) {
      const piece = testPiece({ id: String(n), title: 'Untitled' });
      const auto = edition(piece);
      expect(edition({ ...piece, favorite: true, status: 'shelved' })).toEqual(auto);
      const shuffled = generate(auto);
      expect(shuffled.scene).toBe(auto.scene);
      expect(shuffled.motif).not.toEqual(auto.motif);
      expect(shuffled.cloth).not.toEqual(auto.cloth);
    }
    expect(original(shelved).motif).toBe('waltz');
    expect(original({ ...shelved, aliases: 'Moonlight Sonata' }).scene).toBe('storm');
  });

  async function setup() {
    const saveAppearances = vi.fn((_changes: AppearanceChange[]) => of<void>(undefined));
    const library = await libraryFixture({
      rows: [moon, evening, shelved],
      api: { saveAppearances },
    });
    const { root, render } = library;
    const click = async (selector: string) => {
      const button = root.querySelector<HTMLButtonElement>(selector)!;
      expect(button.disabled).toBe(false);
      button.click();
      await render();
    };
    const action = (label: string) => click('button[aria-label="' + label + '"]');
    const scene = () => root.querySelector('.stand')?.getAttribute('data-scene');
    return { ...library, action, scene, saveAppearances, click };
  }

  it('shows existing covers in both views and previews without navigating or writing', async () => {
    const { root, action, scene, navigate, saveAppearances, choose } = await setup();
    expect(root.querySelectorAll('.piece-row app-cover')).toHaveLength(2);
    expect(scene()).toBe('moon');
    await action('Preview cover of Gymnopédie No. 1');
    expect(scene()).toBe('satie');
    await action('Next piece');
    expect(scene()).toBe('moon');
    await action('Show list');
    expect(root.querySelectorAll('.piece-row app-cover')).toHaveLength(2);
    await action('Show shelf');
    expect(navigate).not.toHaveBeenCalled();
    await choose('filter', 'All');
    expect(root.querySelectorAll('.piece-row app-cover')).toHaveLength(3);
    expect(saveAppearances).not.toHaveBeenCalled();
  });

  it('saves scene and cover edits to the selected piece and can undo and redo them', async () => {
    const { action, scene, click, root, saveAppearances } = await setup();
    await click('.actions button:last-child');
    await action('Amethyst');
    expect(saveAppearances).toHaveBeenCalledWith([
      { pieceId: moon.id, before: null, after: { ...original(moon), cloth: 'amethyst' } },
    ]);
    await click('.actions button:last-child');
    await click('.scenes button:nth-child(2)');
    expect(scene()).toBe('paris');
    await click('.scenes button:last-child');
    expect(root.querySelector('.proof img')?.getAttribute('src')).toContain('scene-paris.webp');
    await action('Undo last change');
    expect(root.querySelector('.proof img')?.getAttribute('src')).toContain('lake.svg');
    await action('Undo last change');
    expect(scene()).toBe('moon');
    await action('Redo last change');
    expect(scene()).toBe('paris');
    await action('Next piece');
    expect(scene()).toBe('satie');
  });

  it('includes hidden shelved pieces in a single confirmed operation and restores them on undo', async () => {
    const { action, click, saveAppearances } = await setup();
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await click('.actions button:last-child');
    await click('.bulk button');
    expect(saveAppearances).not.toHaveBeenCalled();
    await click('.bulk button');
    const batch = saveAppearances.mock.calls[0][0];
    expect(batch.map((c) => c.pieceId)).toEqual(['a', 'b', 'c']);
    await action('Undo last change');
    expect(saveAppearances.mock.calls[1][0]).toEqual(
      batch.map((c) => ({ ...c, before: c.after, after: null })),
    );
  });

  it('rolls back the proof and leaves history untouched if a save fails', async () => {
    const { click, action, root, saveAppearances } = await setup();
    saveAppearances.mockReturnValueOnce(throwError(() => new Error('Library changed')));
    await click('.actions button:last-child');
    await action('Amethyst');
    expect(root.querySelector('[role=alert]')?.textContent).toContain('Library changed');
    expect(root.querySelector('[aria-label="Peacock"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector<HTMLButtonElement>('[aria-label="Undo last change"]')?.disabled).toBe(
      true,
    );
  });
});

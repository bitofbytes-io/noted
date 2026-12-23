import { of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppearanceChange } from '../../../core/appearance';
import { libraryFixture, testPiece } from '../library-testing';
import { edition, generate, illustration, original } from './edition';

const moon = testPiece({ id: 'a', title: 'Clair de lune', composer: 'Claude Debussy' });
const evening = testPiece({ id: 'b', title: 'Gymnopédie No. 1', composer: 'Erik Satie' });
const prelude = testPiece({
  id: 'prelude-10',
  title: 'Prelude',
  composer: 'Frédéric Chopin',
  opus: 'Op. 28, No. 4',
});
const moonlight = testPiece({
  id: 'sonata',
  title: 'Sonata Quasi Una Fantasia',
  composer: 'Ludwig van Beethoven',
  aliases: 'Moonlight Sonata',
});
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
    const artwork = () => root.querySelector('.stand .backdrop img')?.getAttribute('src');
    return { ...library, action, artwork, saveAppearances, click };
  }

  it('shows existing covers in both views and previews without navigating or writing', async () => {
    const { root, action, artwork, navigate, saveAppearances, choose } = await setup();
    expect(root.querySelectorAll('.piece-row app-cover')).toHaveLength(2);
    expect(artwork()).toBe(illustration(original(moon)));
    await action('Preview cover of Gymnopédie No. 1');
    expect(artwork()).toBe(illustration(original(evening)));
    await action('Next piece');
    expect(artwork()).toBe(illustration(original(moon)));
    await action('Show list');
    expect(root.querySelectorAll('.piece-row app-cover')).toHaveLength(2);
    await action('Show shelf');
    expect(navigate).not.toHaveBeenCalled();
    await choose('filter', 'All');
    expect(root.querySelectorAll('.piece-row app-cover')).toHaveLength(3);
    expect(saveAppearances).not.toHaveBeenCalled();
  });

  it('generates, restores, undoes and redoes only the selected cover', async () => {
    const { action, artwork, click, root, saveAppearances } = await setup();
    await click('.actions button:last-child');
    expect(root.querySelector('nav[aria-label="Library views"]')).toBeNull();
    expect(root.querySelector('.scenes, .bulk, .colors, .prints')).toBeNull();
    expect(root.querySelector('app-studio h1')?.textContent).toContain('Edit cover');
    await click('app-studio .btn-primary');
    const generated = saveAppearances.mock.calls[0][0];
    expect(generated).toEqual([{ pieceId: moon.id, before: null, after: generated[0].after }]);
    expect(artwork()).toBe(illustration(generated[0].after!));
    expect(root.querySelector('.proof img')?.getAttribute('src')).toBe(artwork());
    await action('Undo last change');
    expect(artwork()).toBe(illustration(original(moon)));
    await action('Redo last change');
    expect(artwork()).toBe(illustration(generated[0].after!));
    await click('app-studio .actions button:nth-child(2)');
    expect(saveAppearances.mock.calls.at(-1)?.[0]).toEqual([
      { pieceId: moon.id, before: generated[0].after, after: null },
    ]);
    expect(artwork()).toBe(illustration(original(moon)));
  });

  it('selects the exact stored or automatic artwork when previewing a score', async () => {
    expect(original(prelude).motif).toBe('hills');
    const custom = { ...original(evening), motif: 'panorama' as const, scene: 'paris' as const };
    const saved = { ...evening, appearance: custom };
    const saveAppearances = vi.fn();
    const { root, render, navigate } = await libraryFixture({
      rows: [moonlight, prelude, saved],
      api: { saveAppearances, pieceSummaries: vi.fn(() => of([moonlight, prelude, saved])) },
    });
    const artwork = () => root.querySelector('.stand .backdrop img')?.getAttribute('src');
    async function select(title: string, source: string) {
      const button = root.querySelector<HTMLButtonElement>(
        '[aria-label="Preview cover of ' + title + '"]',
      )!;
      button.click();
      await render();
      expect(root.querySelector('.stand h2')?.textContent).toContain(title);
      expect(artwork()).toBe(source);
      expect(button.querySelector('app-cover img')?.getAttribute('src')).toBe(source);
    }
    await select(moonlight.title, '/moonrise/crescent.svg');
    await select(prelude.title, '/moonrise/hills.svg');
    await select(saved.title, '/moonrise/scene-paris.webp');
    expect(navigate).not.toHaveBeenCalled();
    expect(saveAppearances).not.toHaveBeenCalled();
  });

  it('rolls back the proof and leaves history untouched if a save fails', async () => {
    const { click, artwork, root, saveAppearances } = await setup();
    saveAppearances.mockReturnValueOnce(throwError(() => new Error('Library changed')));
    await click('.actions button:last-child');
    await click('app-studio .btn-primary');
    expect(root.querySelector('[role=alert]')?.textContent).toContain('Library changed');
    expect(artwork()).toBe(illustration(original(moon)));
    expect(root.querySelector('.proof img')?.getAttribute('src')).toBe(artwork());
    expect(root.querySelector<HTMLButtonElement>('[aria-label="Undo last change"]')?.disabled).toBe(
      true,
    );
  });
});

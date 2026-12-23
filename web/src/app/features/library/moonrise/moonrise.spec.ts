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

  it('keeps the library visible and drafts the selected cover only inside Edit details', async () => {
    const { root, click, artwork, saveAppearances, api } = await setup();
    expect(
      root.querySelector(
        'main nav[aria-label="Library views"], main app-studio, main .cover-editor',
      ),
    ).toBeNull();
    expect(root.querySelector('.library-head')).not.toBeNull();
    expect(root.querySelector('.stand .actions')?.textContent).not.toContain('Edit cover');
    await click('.piece-row [aria-label="Edit details"]');
    expect(root.querySelector('dialog .cover-editor img')?.getAttribute('src')).toBe(artwork());
    await click('dialog .cover-actions .btn-secondary');
    const generated = root.querySelector('dialog .cover-editor img')?.getAttribute('src');
    expect(generated).not.toBe(artwork());
    expect(saveAppearances).not.toHaveBeenCalled();
    await click('dialog .editor-actions .btn-secondary');
    expect(saveAppearances).not.toHaveBeenCalled();
    await click('.piece-row [aria-label="Edit details"]');
    expect(root.querySelector('dialog .cover-editor img')?.getAttribute('src')).toBe(artwork());
    await click('dialog .cover-actions .btn-secondary');
    await click('dialog button[type="submit"]');
    expect(api.updatePiece).not.toHaveBeenCalled();
    const change = saveAppearances.mock.calls[0][0][0];
    expect(change.pieceId).toBe(moon.id);
    expect(change.before).toBeNull();
    expect(change.after?.scene).toBe(original(moon).scene);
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

  it('restores the original cover while preserving a saved scene field', async () => {
    const custom = { ...original(moon), cloth: 'amethyst' as const, scene: 'paris' as const };
    const saved = { ...moon, appearance: custom };
    const saveAppearances = vi.fn((_changes: AppearanceChange[]) => of<void>(undefined));
    const { root, render, api } = await libraryFixture({
      rows: [saved],
      api: { saveAppearances, pieceSummaries: vi.fn(() => of([saved])) },
    });
    const click = async (selector: string) => {
      root.querySelector<HTMLButtonElement>(selector)!.click();
      await render();
    };
    await click('.piece-row [aria-label="Edit details"]');
    await click('dialog .cover-actions .btn-quiet');
    expect(saveAppearances).not.toHaveBeenCalled();
    await click('dialog button[type="submit"]');
    expect(api.updatePiece).not.toHaveBeenCalled();
    expect(saveAppearances).toHaveBeenCalledWith([
      { pieceId: moon.id, before: custom, after: { ...original(moon), scene: 'paris' } },
    ]);
  });

  it('does not change the library preview on a failed cover save and keeps the draft retryable', async () => {
    const { click, artwork, root, saveAppearances } = await setup();
    saveAppearances.mockReturnValueOnce(throwError(() => new Error('Library changed')));
    await click('.piece-row [aria-label="Edit details"]');
    await click('dialog .cover-actions .btn-secondary');
    const draft = root.querySelector('dialog .cover-editor img')?.getAttribute('src');
    await click('dialog button[type="submit"]');
    expect(root.querySelector('dialog [role=alert]')?.textContent).toContain('Library changed');
    expect(artwork()).toBe(illustration(original(moon)));
    expect(root.querySelector('dialog .cover-editor img')?.getAttribute('src')).toBe(draft);
    await click('dialog button[type="submit"]');
    expect(saveAppearances).toHaveBeenCalledTimes(2);
    expect(saveAppearances.mock.calls[1]).toEqual(saveAppearances.mock.calls[0]);
  });

  it('does not repeat an already-saved details update when retrying a failed cover save', async () => {
    const { click, root, api, render, saveAppearances } = await setup();
    saveAppearances.mockReturnValueOnce(throwError(() => new Error('Cover request failed')));
    await click('.piece-row [aria-label="Edit details"]');
    const input = root.querySelector<HTMLInputElement>('dialog input[name="title"]')!;
    input.value = 'Clair de lune revised';
    input.dispatchEvent(new Event('input'));
    await render();
    await click('dialog .cover-actions .btn-secondary');
    await click('dialog button[type="submit"]');
    expect(root.querySelector('dialog [role=alert]')?.textContent).toContain(
      'Details were saved, but cover artwork was not saved',
    );
    expect(api.updatePiece).toHaveBeenCalledExactlyOnceWith(moon.id, {
      title: 'Clair de lune revised',
    });
    await click('dialog button[type="submit"]');
    expect(api.updatePiece).toHaveBeenCalledTimes(1);
    expect(saveAppearances).toHaveBeenCalledTimes(2);
  });
});

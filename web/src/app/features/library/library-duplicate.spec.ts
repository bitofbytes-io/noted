import { describe, expect, it } from 'vitest';
import { libraryFixture, testPiece } from './library-testing';

describe('Library duplicate title warning', () => {
  it('updates on actual typing, excludes self and remains advisory across filters', async () => {
    const { api, root, render } = await libraryFixture({
      rows: [
        testPiece({ id: 'edited', title: 'Nocturne' }),
        testPiece({ id: 'existing', title: 'Prélude', status: 'shelved' }),
      ],
    });
    root.querySelector<HTMLButtonElement>('[aria-label="Edit details"]')!.click();
    await render();
    const dialog = root.querySelector('dialog.editor')!;
    const input = dialog.querySelector('input[name="title"]') as HTMLInputElement;
    const warning = () => dialog.querySelector('#duplicate-title-warning');
    const type = async (title: string) => {
      input.value = title;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await render();
    };
    expect(warning()).toBeNull();
    await type('  PRELUDE  ');
    expect(warning()?.textContent).toContain('Already in your library as Prélude');
    expect(input.getAttribute('aria-describedby')).toBe('duplicate-title-warning');
    expect((dialog.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(
      false,
    );
    await type('Different piece');
    expect(warning()).toBeNull();
    await type('');
    expect(warning()).toBeNull();
    await type('  NOCTURNE ');
    expect(warning()).toBeNull();
    await type('Prélude');
    expect(warning()).not.toBeNull();
    expect(api.pieceSummaries).toHaveBeenCalledOnce();
    (dialog.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    await render();
    expect(api.updatePiece).toHaveBeenCalledWith(
      'edited',
      expect.objectContaining({ title: 'Prélude' }),
    );
  });
});

import { describe, expect, it, vi } from 'vitest';
import { PrepareSourceComponent } from './prepare-source.component';
import { createPrepareChild } from './prepare-testing';

describe('PrepareSourceComponent', () => {
  const button = (root: HTMLElement, label: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(label));

  it('shows choices without preemptive limit messages', async () => {
    const { fixture } = await createPrepareChild(PrepareSourceComponent);
    const root = fixture.nativeElement as HTMLElement;
    expect([...root.querySelectorAll('.choice b')].map((el) => el.textContent)).toEqual([
      'Photograph your book',
      'Choose a PDF',
      'Find it on IMSLP',
    ]);
    expect(root.querySelector('.limits')).toBeNull();
  });

  it('asks the file inputs to open the chosen kind', async () => {
    const { fixture, store } = await createPrepareChild(PrepareSourceComponent);
    const open = vi.fn();
    store.views.fileInputs = { open };
    const root = fixture.nativeElement as HTMLElement;
    for (const [label, kind] of [
      ['Choose a PDF', 'pdf'],
      ['Photograph your book', 'photos'],
    ] as const) {
      button(root, label)!.click();
      expect(open).toHaveBeenLastCalledWith(kind);
    }
  });

  it('focuses one source and returns to the full list', async () => {
    const { fixture, store } = await createPrepareChild(PrepareSourceComponent);
    const root = fixture.nativeElement as HTMLElement;
    button(root, 'Find it on IMSLP')!.click();
    fixture.detectChanges();
    expect(store.sourceMode()).toBe('imslp');
    expect(root.querySelector('.choices')).toBeNull();
    expect(root.querySelector('article.imslp')).not.toBeNull();
    expect(root.querySelector('.imslp-entry')).toBeNull();

    button(root, 'Choose a different source')!.click();
    fixture.detectChanges();
    expect(store.sourceMode()).toBe('all');
    expect(root.querySelector('article.imslp')).toBeNull();
  });

  it('asks before discarding a chosen IMSLP work without files', async () => {
    const { fixture, store, api } = await createPrepareChild(PrepareSourceComponent, (s) => {
      s.draft.update((d) => ({
        ...d!,
        metadata: { ...d!.metadata, sourceUrl: 'https://imslp.org/wiki/Prelude' },
      }));
      s.chooseSource('imslp');
    });
    const root = fixture.nativeElement as HTMLElement;
    const confirm = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    vi.spyOn(store.router, 'navigate').mockResolvedValue(true);
    button(root, 'Discard')!.click();
    expect(confirm).toHaveBeenCalledOnce();
    expect(api.deleteImport).not.toHaveBeenCalled();
    button(root, 'Discard')!.click();
    await fixture.whenStable();
    expect(api.deleteImport).toHaveBeenCalledWith(store.draft()!.id);
    confirm.mockRestore();
  });

  it('locks its buttons while busy', async () => {
    const { fixture, store } = await createPrepareChild(PrepareSourceComponent);
    store.busy.set(true);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(button(root, 'Choose a PDF')!.disabled).toBe(true);
    expect(button(root, 'Add details without a PDF')!.disabled).toBe(true);
  });
});

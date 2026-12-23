import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { expect, it, vi } from 'vitest';
import { localDate, PracticeService } from '../../core/practice.service';
import { initialReaderState, mountReader, pageMetrics, readerApi } from './reader-testing';

it.each(['page', 'scroll'] as const)(
  'counts a successful %s open immediately and retries a failed request once on exit',
  async (mode) => {
    const api = readerApi({ ...initialReaderState, mode });
    api.recordPractice
      .mockReturnValueOnce(throwError(() => Error('offline')))
      .mockReturnValueOnce(of(true));
    const fixture = mountReader(api);
    const reader = fixture.componentInstance;
    const practice = TestBed.inject(PracticeService);
    vi.spyOn(Reflect.get(reader, 'pdf'), 'load').mockResolvedValue(pageMetrics(3));
    fixture.detectChanges();
    await vi.waitFor(() => expect(Reflect.get(reader, 'loading')()).toBe(false));
    fixture.detectChanges();
    expect(api.recordPractice).not.toHaveBeenCalled();
    vi.spyOn(Reflect.get(reader, 'pdf'), 'renderPage').mockResolvedValue(undefined);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 500, 600),
    );
    await Reflect.get(reader, 'renderer').renderVisible();
    vi.restoreAllMocks();
    await vi.waitFor(() => expect(api.recordPractice).toHaveBeenCalledWith('piece', localDate()));
    expect(Reflect.get(reader, 'error')()).toBe('');
    reader.turnPage(1);
    expect(api.recordPractice).toHaveBeenCalledOnce();
    fixture.destroy();
    expect(await practice.take()).toEqual({ id: 'piece', date: localDate() });
    expect(await practice.take()).toBeNull();
    expect(api.recordPractice).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  },
);
it('does not count an unreadable score', async () => {
  const api = readerApi(initialReaderState);
  const fixture = mountReader(api);
  vi.spyOn(Reflect.get(fixture.componentInstance, 'pdf'), 'load').mockRejectedValue(
    Error('bad pdf'),
  );
  fixture.detectChanges();
  await vi.waitFor(() => expect(Reflect.get(fixture.componentInstance, 'error')()).toBeTruthy());
  fixture.destroy();
  expect(api.recordPractice).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
it('does not count a failed first render after the PDF metadata loaded', async () => {
  const api = readerApi(initialReaderState);
  const fixture = mountReader(api);
  const reader = fixture.componentInstance;
  vi.spyOn(Reflect.get(reader, 'pdf'), 'load').mockResolvedValue(pageMetrics(1));
  vi.spyOn(Reflect.get(reader, 'pdf'), 'renderPage').mockRejectedValue(Error('render failed'));
  fixture.detectChanges();
  await vi.waitFor(() => expect(Reflect.get(reader, 'loading')()).toBe(false));
  fixture.detectChanges();
  await expect(Reflect.get(reader, 'renderer').renderVisible()).rejects.toThrow('render failed');
  fixture.destroy();
  expect(api.recordPractice).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it('does not replay the painting for a repeat or a failed save', async () => {
  const api = readerApi(initialReaderState);
  const fixture = mountReader(api);
  const service = TestBed.inject(PracticeService);
  api.recordPractice.mockReturnValueOnce(of(false));
  service.opened('repeat')();
  expect(await service.take()).toBeNull();
  api.recordPractice.mockReturnValue(throwError(() => new Error('offline')));
  service.opened('failed')();
  expect(await service.take()).toBeNull();
  fixture.destroy();
});

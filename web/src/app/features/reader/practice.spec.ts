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
    await vi.waitFor(() => expect(api.recordPractice).toHaveBeenCalledWith('piece', localDate()));
    expect(Reflect.get(reader, 'error')()).toBe('');
    reader.turnPage(1);
    expect(api.recordPractice).toHaveBeenCalledOnce();
    fixture.destroy();
    expect(await practice.take()).toBe('piece');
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

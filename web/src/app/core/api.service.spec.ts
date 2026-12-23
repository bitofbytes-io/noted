import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiService } from './api.service';

describe('ApiService IMSLP search', () => {
  let api: ApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(ApiService);
    http = TestBed.inject(HttpTestingController);
  });

  it('reads the per-user limit as the throttled status', async () => {
    const result = firstValueFrom(api.searchIMSLP(' Prelude '));
    const request = http.expectOne((r) => r.url === '/api/imslp/works');
    expect(request.request.params.get('q')).toBe('Prelude');
    request.flush(
      { status: 'throttled', results: [] },
      { status: 429, statusText: 'Too Many Requests', headers: { 'Retry-After': '1' } },
    );
    await expect(result).resolves.toEqual({ status: 'throttled', results: [] });
    http.verify();
  });

  it('still reports other failures as errors', async () => {
    const result = firstValueFrom(api.searchIMSLP('Prelude'));
    http
      .expectOne((r) => r.url === '/api/imslp/works')
      .flush({ error: 'internal server error' }, { status: 500, statusText: 'Server Error' });
    await expect(result).rejects.toMatchObject({ status: 500 });
    http.verify();
  });
});

describe('ApiService library filter', () => {
  it('loads every piece as summaries, and saves the filter and sort', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const api = TestBed.inject(ApiService);
    const http = TestBed.inject(HttpTestingController);
    const listed = firstValueFrom(api.pieceSummaries());
    const request = http.expectOne((r) => r.url === '/api/pieces/');
    expect(request.request.method).toBe('GET');
    expect(request.request.params.toString()).toBe('fields=summary&status=all');
    request.flush([]);
    await expect(listed).resolves.toEqual([]);

    const filter = firstValueFrom(api.savePreferences({ libraryFilter: 'favorites' }));
    const putFilter = http.expectOne('/api/account/preferences');
    expect(putFilter.request.method).toBe('PUT');
    expect(putFilter.request.body).toEqual({ libraryFilter: 'favorites' });
    putFilter.flush({ libraryFilter: 'favorites', librarySort: 'title' });
    await expect(filter).resolves.toEqual({ libraryFilter: 'favorites', librarySort: 'title' });

    const saved = firstValueFrom(api.savePreferences({ librarySort: 'composer' }));
    const put = http.expectOne('/api/account/preferences');
    expect(put.request.body).toEqual({ librarySort: 'composer' });
    put.flush({ libraryFilter: 'current', librarySort: 'composer' });
    await saved;
    http.verify();
  });

  it('reads the piece to continue, or none', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const api = TestBed.inject(ApiService);
    const http = TestBed.inject(HttpTestingController);

    const none = firstValueFrom(api.continuePiece());
    http.expectOne('/api/pieces/continue').flush({ piece: null });
    await expect(none).resolves.toBeNull();

    const piece = { id: 'p', title: 'Nocturne' };
    const continued = firstValueFrom(api.continuePiece());
    const request = http.expectOne('/api/pieces/continue');
    expect(request.request.method).toBe('GET');
    request.flush({ piece });
    await expect(continued).resolves.toEqual(piece);
    http.verify();
  });
});

describe('ApiService shortcut token', () => {
  it('reads, creates and turns off the account token', async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const api = TestBed.inject(ApiService);
    const http = TestBed.inject(HttpTestingController);

    const status = firstValueFrom(api.shortcutToken());
    const get = http.expectOne('/api/account/shortcut-token');
    expect(get.request.method).toBe('GET');
    get.flush({ active: false, createdAt: null, lastUsedAt: null });
    await expect(status).resolves.toEqual({ active: false, createdAt: null, lastUsedAt: null });

    const created = firstValueFrom(api.createShortcutToken());
    const post = http.expectOne('/api/account/shortcut-token');
    expect(post.request.method).toBe('POST');
    post.flush({ token: 't', createdAt: '2026-10-01T09:00:00Z' });
    await expect(created).resolves.toMatchObject({ token: 't' });

    const removed = firstValueFrom(api.deleteShortcutToken(), { defaultValue: undefined });
    const remove = http.expectOne('/api/account/shortcut-token');
    expect(remove.request.method).toBe('DELETE');
    remove.flush(null, { status: 204, statusText: 'No Content' });
    await removed;
    http.verify();
  });
});

it('sends a keepalive practice write and distinguishes a repeat', async () => {
  TestBed.configureTestingModule({ providers: [provideHttpClient()] });
  const api = TestBed.inject(ApiService);
  const request = vi.spyOn(globalThis, 'fetch');
  try {
    for (const status of [201, 200, 403]) {
      request.mockResolvedValueOnce(new Response(null, { status }));
      const result = firstValueFrom(api.recordPractice('score', '2026-12-23'));
      if (status === 403) await expect(result).rejects.toMatchObject({ status });
      else await expect(result).resolves.toBe(status === 201);
    }
    expect(request).toHaveBeenCalledWith(
      '/api/pieces/score/practices/2026-12-23',
      expect.objectContaining({ keepalive: true, method: 'PUT', mode: 'same-origin' }),
    );
  } finally {
    request.mockRestore();
  }
});

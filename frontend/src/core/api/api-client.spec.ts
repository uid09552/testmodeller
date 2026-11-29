import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { API_BASE, ApiClient } from './api-client';
import { ApiError } from './api-error';

describe('ApiClient (ADR 0035)', () => {
  let api: ApiClient;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(ApiClient);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('prefixes the base URL and resolves with the JSON body', async () => {
    const result = api.get<{ id: string }>('/projects/p1');
    const req = http.expectOne(`${API_BASE}/projects/p1`);
    expect(req.request.method).toBe('GET');
    req.flush({ id: 'p1' });
    expect(await result).toEqual({ id: 'p1' });
  });

  it('sends the body as JSON for post, put and patch', async () => {
    const calls = [api.post('/a', { x: 1 }), api.put('/b', { y: 2 }), api.patch('/c', { z: 3 })];
    const post = http.expectOne(`${API_BASE}/a`);
    const put = http.expectOne(`${API_BASE}/b`);
    const patch = http.expectOne(`${API_BASE}/c`);
    expect([post.request.method, put.request.method, patch.request.method]).toEqual(['POST', 'PUT', 'PATCH']);
    expect(post.request.body).toEqual({ x: 1 });
    expect(put.request.body).toEqual({ y: 2 });
    expect(patch.request.body).toEqual({ z: 3 });
    [post, put, patch].forEach(r => r.flush({}));
    await Promise.all(calls);
  });

  it('sends If-Match for a version, extra headers, and drops undefined params', async () => {
    const result = api.put('/models/m1', {}, {
      version: 7, headers: { 'X-Test': 'yes' }, params: { keep: 'a', skip: undefined, n: 3, flag: true },
    });
    const req = http.expectOne(r => r.url === `${API_BASE}/models/m1`);
    expect(req.request.headers.get('If-Match')).toBe('7');
    expect(req.request.headers.get('X-Test')).toBe('yes');
    expect(req.request.params.get('keep')).toBe('a');
    expect(req.request.params.has('skip')).toBe(false);
    expect(req.request.params.get('n')).toBe('3');
    expect(req.request.params.get('flag')).toBe('true');
    req.flush({});
    await result;
  });

  it('sends a file body untouched with caller headers', async () => {
    const file = new File(['<x/>'], 'r.xml');
    const result = api.post('/up', file, { headers: { 'Content-Type': 'application/xml' } });
    const req = http.expectOne(`${API_BASE}/up`);
    expect(req.request.body).toBe(file);
    expect(req.request.headers.get('Content-Type')).toBe('application/xml');
    req.flush({});
    await result;
  });

  it('reads a text body', async () => {
    const result = api.getText('/handbook');
    const req = http.expectOne(`${API_BASE}/handbook`);
    expect(req.request.responseType).toBe('text');
    req.flush('# Plan');
    expect(await result).toBe('# Plan');
  });

  it('maps a problem response to an ApiError with status and problem', async () => {
    const result = api.delete('/projects/p1');
    http.expectOne(`${API_BASE}/projects/p1`).flush(
      { title: 'Conflict', detail: 'Version is stale.', errors: [{ field: 'name', message: 'taken' }] },
      { status: 412, statusText: 'Precondition Failed' });
    const err = await result.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const e = err as ApiError;
    expect(e.status).toBe(412);
    expect(e.message).toBe('Version is stale. — name: taken');
    expect(e.problem?.title).toBe('Conflict');
  });

  it('reports an unreachable server as status 0', async () => {
    const result = api.get('/health');
    http.expectOne(`${API_BASE}/health`).error(new ProgressEvent('error'), { status: 0 });
    const e = (await result.catch((x: unknown) => x)) as ApiError;
    expect(e).toBeInstanceOf(ApiError);
    expect(e.status).toBe(0);
    expect(e.message).toContain('Cannot reach');
  });

  it('follows nextCursor and joins the pages', async () => {
    const result = api.allPages<{ id: number }>('/projects', { params: { status: 'x' }, limit: 2 });
    const first = http.expectOne(r => r.url === `${API_BASE}/projects`);
    expect(first.request.params.get('limit')).toBe('2');
    expect(first.request.params.get('status')).toBe('x');
    expect(first.request.params.has('cursor')).toBe(false);
    first.flush({ items: [{ id: 1 }, { id: 2 }], nextCursor: 'c1' });
    await new Promise(r => setTimeout(r));
    const second = http.expectOne(r => r.url === `${API_BASE}/projects` && r.params.get('cursor') === 'c1');
    second.flush({ items: [{ id: 3 }], nextCursor: null });
    expect(await result).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
  });
});

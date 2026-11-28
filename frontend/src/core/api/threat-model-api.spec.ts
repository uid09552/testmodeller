import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ThreatModelApi } from './threat-model-api';

describe('ThreatModelApi paging (ADR 0027)', () => {
  let api: ThreatModelApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(ThreatModelApi);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('follows nextCursor until the last page and joins the items', async () => {
    const result = api.list('tm1', 'threats');
    const first = http.expectOne(r => r.url.endsWith('/threat-models/tm1/threats'));
    expect(first.request.params.get('limit')).toBe('500');
    expect(first.request.params.has('cursor')).toBe(false);
    first.flush({ items: [{ id: 'a' }, { id: 'b' }], nextCursor: 'c1' });
    await new Promise(r => setTimeout(r));
    const second = http.expectOne(r => r.url.endsWith('/threat-models/tm1/threats') && r.params.get('cursor') === 'c1');
    second.flush({ items: [{ id: 'c' }], nextCursor: null });
    expect((await result).map(t => t.id)).toEqual(['a', 'b', 'c']);
  });

  it('keeps the other collections as plain arrays and passes the proposal status', async () => {
    const zones = api.list('tm1', 'zones');
    http.expectOne(r => r.url.endsWith('/threat-models/tm1/zones')).flush([{ id: 'z' }]);
    expect((await zones).map(z => z.id)).toEqual(['z']);

    const proposals = api.tmProposals('tm1', 'pending');
    const req = http.expectOne(r => r.url.endsWith('/threat-models/tm1/ai/proposals'));
    expect(req.request.params.get('status')).toBe('pending');
    req.flush({ items: [{ id: 'p' }] });
    expect((await proposals).map(p => p.id)).toEqual(['p']);
  });
});

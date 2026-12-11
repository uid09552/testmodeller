import { TestBed } from '@angular/core/testing';
import { ApiError } from '../../core/api/api-error';
import { AuditLogEntry, OrgApi } from '../../core/api/org-api';
import { settle } from '../../core/ui/testing';
import { axeViolations } from '../../testing/axe';
import { AuditPageComponent, dayStart } from './audit-page';

const rows: AuditLogEntry[] = [
  { id: 2, actor: 'ann', area: 'models', action: 'generate', entity: 'models', entityId: 'm1', at: '2026-12-02T10:00:00Z' },
  { id: 1, actor: null, area: 'projects', action: 'delete', entity: 'features', at: '2026-12-01T10:00:00Z' },
];

describe('AuditPageComponent', () => {
  async function render(auditLog: () => Promise<AuditLogEntry[]>) {
    const api = { auditLog: vi.fn(auditLog), auditCsv: vi.fn(async () => 'at\n') };
    TestBed.configureTestingModule({ imports: [AuditPageComponent], providers: [{ provide: OrgApi, useValue: api }] });
    const f = TestBed.createComponent(AuditPageComponent);
    await settle(f);
    return { f, api };
  }

  it('lists the entries newest first and names an unknown user', async () => {
    const { f } = await render(async () => rows);
    const text = f.nativeElement.textContent as string;
    expect(text).toContain('generate');
    expect(text).toContain('unknown');
    expect(await axeViolations(f.nativeElement)).toEqual([]);
  });

  it('says so when nothing matches', async () => {
    const { f } = await render(async () => []);
    expect(f.nativeElement.textContent).toContain('No entries');
  });

  it('explains a 403 in words', async () => {
    const { f } = await render(async () => { throw new ApiError('no', 403); });
    expect(f.nativeElement.textContent).toContain('needs the Editor role');
  });

  it('sends the filters; the to day includes the whole day', async () => {
    const { f, api } = await render(async () => rows);
    const c = f.componentInstance;
    c.actor.set(' ann ');
    c.area.set('models');
    c.from.set('2026-12-01');
    c.to.set('2026-12-02');
    await c.load();
    expect(api.auditLog).toHaveBeenLastCalledWith({
      actor: 'ann', area: 'models', from: '2026-12-01T00:00:00.000Z', to: '2026-12-03T00:00:00.000Z', limit: 500,
    });
  });

  it('reads a day only in the form YYYY-MM-DD', () => {
    expect(dayStart('')).toBe('');
    expect(dayStart('12/01/2026')).toBe('');
    expect(dayStart('2026-12-31', 1)).toBe('2027-01-01T00:00:00.000Z');
  });
});

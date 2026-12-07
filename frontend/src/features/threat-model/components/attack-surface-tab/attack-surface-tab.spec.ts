import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ThreatModelApi } from '../../../../core/api/threat-model-api';
import { ThreatModelStore } from '../../state/threat-model.store';
import { AttackSurfaceTabComponent } from './attack-surface-tab';

async function mount(entries: unknown[]) {
  const api = {
    attackSurface: vi.fn(async () => ({
      entries, byExposure: { internet: 1, partner: 0, management: 0, internal: 0 }, flagged: entries.length ? 1 : 0,
    })),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: ThreatModelApi, useValue: api },
      { provide: ThreatModelStore, useValue: {
        model: signal({ id: 'tm1' }), services: signal([]), components: signal([]),
        protocols: signal([{ key: 'https', name: 'HTTPS' }]),
      } },
    ],
  });
  const fixture = TestBed.createComponent(AttackSurfaceTabComponent);
  await fixture.whenStable();
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('AttackSurfaceTabComponent', () => {
  it('says what to do when there are no services', async () => {
    expect((await mount([])).textContent).toContain('No services yet');
  });

  it('lists services and flags an exposed admin service in words', async () => {
    const root = await mount([{
      serviceId: 's1', name: 'console', componentId: 'c1', component: 'API', protocol: 'https', port: 8443,
      exposure: 'internet', purpose: 'admin', authentication: 'none', unauthenticated: true, flag: 'admin-or-debug-service-exposed',
    }]);
    const text = (root.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).toContain('console');
    expect(text).toContain('HTTPS');
    expect(text).toContain('Admin or debug service exposed');
    expect(text).toContain('1 admin or debug service is reachable');
  });
});

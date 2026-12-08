import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ThreatModelApi } from '../../../../core/api/threat-model-api';
import { ThreatModelStore } from '../../state/threat-model.store';
import { ManagementTabComponent } from './management-tab';

async function mount(pass: boolean) {
  const by = { low: 0, moderate: 1, high: 2, critical: 1, 'not-assessed': 0 };
  const api = {
    management: vi.fn(async () => ({
      openByLevel: by,
      topRisks: [{ id: 't1', displayId: 'THR-1', title: 'Leak', level: 'critical' }],
      trend: [{ label: 'v1', at: 'x', openByLevel: by }, { label: 'Now', at: 'y', openByLevel: by }],
      debt: { active: 1, expiring: 1, expired: 0 },
    })),
    securityDebt: vi.fn(async () => [{ id: 't2', displayId: 'THR-2', title: 'Old', acceptanceExpires: '2027-01-01', state: 'expiring', acceptedBy: 'CISO' }]),
    releaseSummary: vi.fn(async () => ({
      release: { id: 'b1', name: 'R1', releaseLabel: '2.3.0' },
      comparison: { added: [{ id: 'a' }], removed: [], changed: [], controlsChanged: [] },
    })),
    changes: vi.fn(async () => ({ items: [{ kind: 'threat', id: 't9', displayId: 'THR-9', name: 'Fresh', change: 'added', at: '2026-12-01T00:00:00Z' }], truncated: false })),
    gate: vi.fn(async () => ({ pass, threshold: 'high', unassessed: 0, blocking: pass ? [] : [{ id: 't1', displayId: 'THR-1', title: 'Leak', level: 'critical' }] })),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: ThreatModelApi, useValue: api },
      { provide: ThreatModelStore, useValue: { model: signal({ id: 'tm1' }), threats: signal([]),
        flows: signal([
          { id: 'f1', protocol: 'HTTP', encrypted: 'unknown', crossing: { crosses: true } },
          { id: 'f2', protocol: 'SSH', encrypted: 'yes', crossing: { crosses: true } },
          { id: 'f3', protocol: 'HTTPS', encrypted: 'yes', crossing: { crosses: false } },
        ]) } },
    ],
  });
  const fixture = TestBed.createComponent(ManagementTabComponent);
  await fixture.whenStable();
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { root: fixture.nativeElement as HTMLElement, api };
}

describe('ManagementTabComponent', () => {
  it('shows counts, risks, trend and security debt, with the state in words', async () => {
    const { root } = await mount(false);
    const text = (root.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).toContain('Open threats by level');
    expect(text).toContain('THR-1');
    expect(text).toContain('Now');
    expect(text).toContain('Expiring');
    expect(text).toContain('R1 (2.3.0): 1 threats added, 0 removed');
    expect(text).toContain('THR-9 Fresh');
    expect(text).toContain('1 active, 1 expiring within 30 days, 0 expired');
  });

  it('counts cleartext and administrative crossings from the flows', async () => {
    const { root } = await mount(true);
    const text = (root.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).toContain('Protocols across trust boundaries');
    expect(text).toMatch(/Cleartext crossings\s*(?:warning|error)?\s*1/);
    expect(text).toMatch(/Administrative crossings\s*(?:warning|error)?\s*1/);
  });

  it('says whether the gate passes or what blocks it', async () => {
    expect((await mount(false)).root.textContent).toContain('Blocked by 1 threat');
    TestBed.resetTestingModule();
    expect((await mount(true)).root.textContent).toContain('Passes');
  });
});

import { TestBed } from '@angular/core/testing';
import { OrgApi } from '../../../../core/api/org-api';
import { axeViolations } from '../../../../testing/axe';
import { EMPTY_FILTERS } from '../../state/test-case-view';
import { TestCaseGridComponent } from './test-case-grid';

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 10));
}

const item = (n: number) => ({
  projectId: 'p1', projectName: 'Shop', componentId: 'c1', componentName: 'Checkout', featureName: 'Pay',
  number: n, modelId: null, modelName: null, stateId: null, stateName: null,
  testCase: {
    id: `t${n}`, version: 1, featureId: 'f1', name: `Pay ${n}`, status: 'draft', origin: 'manual',
    tags: [], steps: [], assignments: [],
  },
});

describe('TestCaseGridComponent', () => {
  it('has no axe violations with rows shown', async () => {
    const api = { testCaseRows: vi.fn(async () => ({ items: [item(1), item(2)], total: 2 })) };
    TestBed.configureTestingModule({ providers: [{ provide: OrgApi, useValue: api }] });
    const f = TestBed.createComponent(TestCaseGridComponent);
    f.componentRef.setInput('filters', EMPTY_FILTERS);
    f.componentRef.setInput('sort', { key: 'ref', dir: 'asc' });
    f.componentRef.setInput('staleText', () => '');
    f.componentRef.setInput('summaryOf', () => '');
    const totals: number[] = [];
    f.componentInstance.totalChange.subscribe(n => totals.push(n));
    f.detectChanges();
    await until(() => totals.length > 0);
    await until(() => f.nativeElement.querySelectorAll('[role="row"]').length > 1);
    expect(totals.at(-1)).toBe(2);
    expect(f.nativeElement.querySelectorAll('[role="row"]').length).toBeGreaterThan(1);
    expect(await axeViolations(f.nativeElement)).toEqual([]);
  });
});

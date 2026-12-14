import { TestBed } from '@angular/core/testing';
import { OrgApi } from '../../../../core/api/org-api';
import { axeViolations } from '../../../../testing/axe';
import { EMPTY_FILTERS } from '../../state/test-case-view';
import { TestCaseGridComponent } from './test-case-grid';

/** AG Grid is imported on first use and axe walks the whole grid; both take longer than the default 5 s on a cold run. */
const AXE_TIMEOUT = 20_000;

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
  }, AXE_TIMEOUT);

  it('names the ticked rows, and stays free of axe violations with rows ticked', async () => {
    const api = { testCaseRows: vi.fn(async () => ({ items: [item(1), item(2)], total: 2 })) };
    TestBed.configureTestingModule({ providers: [{ provide: OrgApi, useValue: api }] });
    const f = TestBed.createComponent(TestCaseGridComponent);
    f.componentRef.setInput('filters', EMPTY_FILTERS);
    f.componentRef.setInput('sort', { key: 'ref', dir: 'asc' });
    f.componentRef.setInput('staleText', () => '');
    f.componentRef.setInput('summaryOf', () => '');
    const ticked: string[][] = [];
    f.componentInstance.selectionChange.subscribe(rows => ticked.push(rows.map(r => r.test.id)));
    f.detectChanges();
    const boxes = () => f.nativeElement.querySelectorAll('.ag-selection-checkbox input[type="checkbox"]') as NodeListOf<HTMLInputElement>;
    await until(() => boxes().length >= 2);
    boxes()[0].click();
    boxes()[1].click();
    await until(() => (ticked.at(-1)?.length ?? 0) === 2);
    expect(ticked.at(-1)!.sort()).toEqual(['t1', 't2']);
    expect(f.nativeElement.querySelectorAll('[role="row"][aria-selected="true"]').length).toBe(2);
    expect(await axeViolations(f.nativeElement)).toEqual([]);
  }, AXE_TIMEOUT);

  it('has no axe violations with the rows grouped', async () => {
    const api = {
      testCaseRows: vi.fn(async () => ({ items: [item(1), item(2)], total: 2 })),
      testCaseGroups: vi.fn(async () => ({ total: 2, groups: [{ key: 'draft', label: 'Draft', count: 2 }] })),
    };
    TestBed.configureTestingModule({ providers: [{ provide: OrgApi, useValue: api }] });
    const f = TestBed.createComponent(TestCaseGridComponent);
    f.componentRef.setInput('filters', EMPTY_FILTERS);
    f.componentRef.setInput('sort', { key: 'ref', dir: 'asc' });
    f.componentRef.setInput('groupBy', 'status');
    f.componentRef.setInput('staleText', () => '');
    f.componentRef.setInput('summaryOf', () => '');
    f.detectChanges();
    await until(() => f.nativeElement.querySelector('.tcg-group__toggle') !== null);
    await until(() => f.nativeElement.querySelectorAll('[role="row"]').length > 2);
    expect(await axeViolations(f.nativeElement)).toEqual([]);
  }, AXE_TIMEOUT);
});

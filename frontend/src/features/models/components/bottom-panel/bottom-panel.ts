import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatRadioChange, MatRadioModule } from '@angular/material/radio';
import { MatTabsModule } from '@angular/material/tabs';
import { fv } from '../../../../core/ui/form-events';
import { EmptyStateComponent } from '../../../../shared/components/empty-state/empty-state';
import { StatusPillComponent } from '../../../../shared/components/status-pill/status-pill';
import {
  BottomTab, ModelEditorStore, StateTest, TestCategory, gherkinClause, safeExternalUrl,
} from '../../state/model-editor.store';
import { TestCaseDialogComponent } from '../test-case-dialog/test-case-dialog';
import { SimulationPanelComponent } from '../simulation-panel/simulation-panel';

type CategoryFilter = 'all' | TestCategory;

@Component({
  selector: 'tm-bottom-panel',
  imports: [
    MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatRadioModule, MatTabsModule,
    EmptyStateComponent, StatusPillComponent, TestCaseDialogComponent, SimulationPanelComponent,
  ],
  templateUrl: './bottom-panel.html',
  styleUrl: './bottom-panel.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BottomPanelComponent {
  readonly store = inject(ModelEditorStore);
  readonly activeTab = this.store.bottomTab;

  /** The open model and its feature, for the Simulate tab; null while loading. */
  readonly modelId = input<string | null>(null);
  readonly featureId = input<string | null>(null);

  readonly fv = fv;

  setTab(key: BottomTab): void { this.activeTab.set(key); }

  readonly tabs = computed<{
    key: BottomTab; label: string; icon: string; aria?: string;
    badge?: { count: number; variant: 'danger' | 'warning'; icon: string };
  }[]>(() => [
    { key: 'scenario', label: 'Scenario description', icon: 'description' },
    { key: 'testcases', label: 'Test cases', icon: 'assignment' },
    { key: 'validation', label: 'Validation', icon: 'rule', aria: this.validationLabel(), badge: this.validationBadge() },
    { key: 'simulate', label: this.store.simulation() ? 'Simulate (running)' : 'Simulate', icon: 'play_arrow' },
  ]);

  /** The tab says how many issues there are; the counter alone would not say which kind. */
  readonly validationLabel = computed(() => {
    const errors = this.store.errorCount();
    const warnings = this.store.warningCount();
    if (errors > 0) return `Validation (${errors} error${errors === 1 ? '' : 's'})`;
    if (warnings > 0) return `Validation (${warnings} warning${warnings === 1 ? '' : 's'})`;
    return 'Validation';
  });

  /** A compact badge on the Validation tab: the errors if there are any, else the warnings; icon and number, never colour alone. */
  readonly validationBadge = computed(() => {
    const errors = this.store.errorCount();
    const warnings = this.store.warningCount();
    if (errors > 0) return { count: errors, variant: 'danger' as const, icon: 'error' };
    if (warnings > 0) return { count: warnings, variant: 'warning' as const, icon: 'warning' };
    return undefined;
  });

  // ── Test case list ─────────────────────────────────────────────────────────
  readonly categoryFilters: CategoryFilter[] = ['all', 'unit', 'integration', 'feature'];
  readonly categoryFilter = signal<CategoryFilter>('all');

  setCategoryFilter(e: MatRadioChange): void {
    const v = String(e.value);
    if (this.categoryFilters.includes(v as CategoryFilter)) this.categoryFilter.set(v as CategoryFilter);
  }

  categoryLabel(c: CategoryFilter): string { return c.charAt(0).toUpperCase() + c.slice(1); }

  readonly visibleTests = computed(() => {
    const f = this.categoryFilter();
    const rows = this.store.allTests();
    return f === 'all' ? rows : rows.filter(r => r.test.category === f);
  });

  readonly statesWithTests = computed(() =>
    this.store.nodes().filter(n => n.tests.length > 0).length);

  implHref(t: StateTest):    string | null { return safeExternalUrl(t.implementationUrl); }
  backlogHref(t: StateTest): string | null { return safeExternalUrl(t.backlogUrl); }

  /** One-line Given/When/Then digest for the table. */
  gherkinSummary(test: StateTest): string {
    const part = (kw: string, body: string) => {
      const first = body.split('\n').map(l => l.trim()).find(Boolean);
      return first ? `${kw} ${first}` : '';
    };
    return [
      part('Given', test.given),
      part('When',  test.when),
      part('Then',  test.then),
    ].filter(Boolean).join('  ·  ') || 'No steps yet';
  }

  focusState(nodeId: string): void { this.store.select(nodeId, 'node'); }

  // ── Overlay editor ─────────────────────────────────────────────────────────
  readonly editingIds = signal<{ nodeId: string; testId: string } | null>(null);

  readonly editing = computed(() => {
    const ids = this.editingIds();
    if (!ids) return null;
    const node = this.store.nodeById(ids.nodeId);
    const test = node?.tests.find(t => t.id === ids.testId);
    if (!node || !test) return null;
    return { test, nodeId: node.id, nodeLabel: node.label };
  });

  editTest(nodeId: string, testId: string): void {
    this.editingIds.set({ nodeId, testId });
  }

  closeEditor(): void { this.editingIds.set(null); }

  saveTest(changes: Partial<Omit<StateTest, 'id'>>): void {
    const ids = this.editingIds();
    if (ids) this.store.updateTest(ids.nodeId, ids.testId, changes);
    this.closeEditor();
  }

  // ── Export ─────────────────────────────────────────────────────────────────
  exportGherkin(): void {
    const rows = this.visibleTests();
    if (!rows.length) return;
    const body = rows
      .map(({ test, ref, nodeLabel }) => {
        const tags = `  @${test.category} @${test.polarity} @id:${ref}`;
        const steps = [
          ...gherkinClause('Given', test.given),
          ...gherkinClause('When',  test.when),
          ...gherkinClause('Then',  test.then),
        ];
        return [tags, `  # state: ${nodeLabel}`, `  Scenario: ${test.name}`, ...steps].join('\n');
      })
      .join('\n\n');

    const text = `Feature: ${this.store.name()}\n\n${body}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${this.store.name().replace(/\s+/g, '-').toLowerCase()}.feature`;
    a.click();
    URL.revokeObjectURL(url);
  }
}

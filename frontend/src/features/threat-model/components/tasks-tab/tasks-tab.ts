import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { ArchComponentInput, ArchitectureTask, ComponentTypeInfo, DriftReport, ThreatModelApi } from '../../../../core/api/threat-model-api';
import { ConfirmService } from '../../../../core/ui/confirm';
import { fv } from '../../../../core/ui/form-events';
import { EmptyStateComponent } from '../../../../shared/components/empty-state/empty-state';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';
import { WorkspaceNav } from '../../state/workspace-nav';

type Filter = 'open' | 'done' | 'dismissed' | 'all';

/**
 * Architecture tasks (ADR 0055): best-practice items that follow from the component types and flows, ticked off by
 * the architecture itself, plus the component type palette to add what is missing.
 */
@Component({
  selector: 'tm-tasks-tab',
  imports: [MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, EmptyStateComponent, MessageBarComponent],
  templateUrl: './tasks-tab.html',
  styleUrls: ['../tm-shared.scss', './tasks-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TasksTabComponent {
  readonly v = fv;
  readonly store = inject(ThreatModelStore);
  private readonly api = inject(ThreatModelApi);
  private readonly confirmer = inject(ConfirmService);
  private readonly nav = inject(WorkspaceNav);

  readonly data = this.store.tasks;
  readonly filter = signal<Filter>('open');
  readonly query = signal('');
  readonly drift = signal<DriftReport | null>(null);
  readonly types = signal<ComponentTypeInfo[]>([]);
  readonly error = signal<string | null>(null);

  readonly groups = computed(() => {
    const f = this.filter();
    const all = (this.data()?.tasks ?? []).filter(t => f === 'all' || t.status === f);
    const by = new Map<string, ArchitectureTask[]>();
    for (const t of all) by.set(t.componentId, [...(by.get(t.componentId) ?? []), t]);
    return [...by.entries()].map(([id, tasks]) => ({ id, name: this.componentName(id), tasks }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  readonly summary = computed(() => {
    const d = this.data();
    return d ? `${d.open} open, ${d.done} done, ${d.dismissed} dismissed` : '';
  });

  /** The last drift comparison, read again when the model reloads (a comparison is made in the import dialog). */
  private readonly loadDrift = effect(() => {
    const id = this.store.model()?.id;
    this.store.components();
    if (id) untracked(() => void this.api.driftLast(id).then(d => this.drift.set(d), () => this.drift.set(null)));
  });
  private readonly loadTypes = effect(() => {
    this.query();
    untracked(() => void this.searchTypes());
  });

  componentName(id: string): string {
    return this.store.components().find(c => c.id === id)?.name ?? 'Unknown component';
  }

  private async searchTypes(): Promise<void> {
    try { this.types.set(await this.api.componentTypes(this.query().trim())); } catch (e) { this.error.set(errorMessage(e)); }
  }

  open(componentId: string): void { this.nav.go('components', { select: componentId }); }

  async dismiss(t: ArchitectureTask): Promise<void> {
    const reason = await this.confirmer.reason('Dismiss task', `Why does "${t.title}" not apply to ${this.componentName(t.componentId)}?`, 'Dismiss');
    if (!reason) return;
    await this.run(() => this.store.dismissTask(t.ruleId, t.componentId, reason));
  }

  async reopen(t: ArchitectureTask): Promise<void> {
    await this.run(() => this.store.dismissTask(t.ruleId, t.componentId, null));
  }

  /** Adds a component of the type with a name that is not taken. */
  async add(t: ComponentTypeInfo): Promise<void> {
    const taken = new Set(this.store.components().map(c => c.name));
    let name = t.label, n = 2;
    while (taken.has(name)) name = `${t.label} ${n++}`;
    const input = { name, type: t.type } as ArchComponentInput;
    await this.run(async () => { await this.store.save('components', input); });
  }

  private async run(op: () => Promise<unknown>): Promise<void> {
    this.error.set(null);
    try { await op(); } catch (e) { this.error.set(errorMessage(e)); }
  }
}

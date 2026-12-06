import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatListModule } from '@angular/material/list';
import { MatSelectModule } from '@angular/material/select';
import { ConfirmService } from '../../../../core/ui/confirm';
import { fv } from '../../../../core/ui/form-events';
import { EmptyStateComponent } from '../../../../shared/components/empty-state/empty-state';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { UseCase, UseCaseDraft, UseCaseMisuse, UseCaseStep } from '../../../../core/api/use-cases-api';
import { ThreatModelStore } from '../../state/threat-model.store';
import { UseCasesStore } from '../../state/use-cases.store';
import { WorkspaceNav } from '../../state/workspace-nav';

interface Draft { id: string | null; name: string; actor: string; steps: UseCaseStep[]; assetIds: string[] }

const empty = (): Draft => ({ id: null, name: '', actor: '', steps: [{ text: '' }], assetIds: [] });

/**
 * Use cases (ADR 0053): an actor's steps on components and data flows, and the misuse view that shows which threats
 * already sit on each step. Deriving from features only fills a draft; the person saves it.
 */
@Component({
  selector: 'tm-use-cases-tab',
  imports: [
    MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatListModule, MatSelectModule,
    EmptyStateComponent, MessageBarComponent,
  ],
  templateUrl: './use-cases-tab.html',
  styleUrls: ['../tm-shared.scss', './use-cases-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UseCasesTabComponent {
  readonly v = fv;
  readonly store = inject(ThreatModelStore);
  readonly uc = inject(UseCasesStore);
  private readonly nav = inject(WorkspaceNav);
  private readonly confirmer = inject(ConfirmService);

  readonly draft = signal<Draft | null>(null);
  readonly misuse = signal<UseCaseMisuse | null>(null);
  readonly drafts = signal<UseCaseDraft[]>([]);
  readonly busy = signal(false);

  readonly canSave = computed(() => {
    const d = this.draft();
    return !!d && d.name.trim() !== '' && d.steps.length > 0 && d.steps.every(s => s.text.trim() !== '');
  });
  readonly flowOptions = computed(() => this.store.flows().map(f => ({
    id: f.id, label: `${this.componentName(f.sourceId)} → ${this.componentName(f.targetId)}`,
  })));
  readonly threatNames = computed(() => new Map(this.store.threats().map(t => [t.id, `${t.displayId} ${t.title}`])));

  private readonly loadWhenRead = effect(() => {
    const id = this.store.model()?.id;
    if (id) untracked(() => void this.uc.load(id));
  });

  componentName(id: string): string {
    return this.store.components().find(c => c.id === id)?.name ?? 'Unknown component';
  }

  threatName(id: string): string { return this.threatNames().get(id) ?? id; }

  stepThreats(i: number): string[] { return this.misuse()?.steps[i]?.threatIds ?? []; }
  unreviewed(i: number): boolean { return this.misuse()?.unreviewed.includes(i) ?? false; }

  startNew(): void { this.misuse.set(null); this.draft.set(empty()); }

  async open(u: UseCase): Promise<void> {
    this.draft.set({ id: u.id, name: u.name, actor: u.actor ?? '', steps: u.steps.map(s => ({ ...s })), assetIds: [...u.assetIds] });
    this.misuse.set(await this.uc.misuse(u.id));
  }

  async deriveDrafts(): Promise<void> {
    this.busy.set(true);
    this.drafts.set(await this.uc.derive());
    this.busy.set(false);
  }

  useDraft(d: UseCaseDraft): void {
    this.misuse.set(null);
    this.draft.set({ id: null, name: d.name, actor: '', steps: d.steps.map(s => ({ ...s })), assetIds: [] });
    this.drafts.update(all => all.filter(x => x !== d));
  }

  patch(p: Partial<Draft>): void { this.draft.update(d => (d ? { ...d, ...p } : d)); }

  setStep(i: number, p: Partial<UseCaseStep>): void {
    this.draft.update(d => d && ({ ...d, steps: d.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) }));
  }

  /** The select writes `none` for "no element"; the contract leaves the field out. */
  setElement(i: number, key: 'componentId' | 'flowId', value: string): void {
    this.setStep(i, { [key]: value === fv.none ? undefined : value });
  }

  addStep(): void { this.draft.update(d => d && ({ ...d, steps: [...d.steps, { text: '' }] })); }

  removeStep(i: number): void {
    this.draft.update(d => d && ({ ...d, steps: d.steps.filter((_, j) => j !== i) }));
  }

  async save(): Promise<void> {
    const d = this.draft();
    if (!d || !this.canSave()) return;
    const saved = await this.uc.save({
      name: d.name.trim(), actor: d.actor.trim() || undefined,
      steps: d.steps.map(s => ({ ...s, text: s.text.trim() })), assetIds: d.assetIds,
    }, d.id ?? undefined);
    if (saved) await this.open(saved);
  }

  async remove(): Promise<void> {
    const d = this.draft();
    if (!d?.id) return;
    if (!(await this.confirmer.danger(`Delete ${d.name}?`, 'The use case is removed. Threats are not touched.'))) return;
    await this.uc.remove(d.id);
    this.draft.set(null);
    this.misuse.set(null);
  }

  addThreat(step: UseCaseStep): void {
    const target = step.flowId ?? step.componentId;
    if (target) this.nav.go('threats', { target, add: 'spoofing' });
  }
}

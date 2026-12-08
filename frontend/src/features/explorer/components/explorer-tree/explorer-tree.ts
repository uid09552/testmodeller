import {
  afterEveryRender, ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, signal, untracked, viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { filter, firstValueFrom, map } from 'rxjs';
import type { NewItemDialogData } from '../new-item-dialog/new-item-dialog';
import { AutofocusDirective } from '../../../../shared/components/autofocus';
import { ConfirmService } from '../../../../core/ui/confirm';
import { ThreatModelIndex } from '../../../threat-model/state/threat-model-index';
import { errorMessage } from '../../../threat-model/state/threat-model.store';
import {
  ExplorerStore, ExplorerProject, ExplorerComponent, ExplorerFeature, ExplorerModel,
  NewItemKind,
} from '../../state/explorer.store';
import { filterTree } from '../../state/tree-filter';
import { DrIndex } from '../../../disaster-recovery/state/dr-index';

type CtxTarget =
  | { kind: 'project';   project: ExplorerProject }
  | { kind: 'threat-model'; project: ExplorerProject }
  | { kind: 'dr'; project: ExplorerProject }
  | { kind: 'component'; project: ExplorerProject; component: ExplorerComponent }
  | { kind: 'feature';   project: ExplorerProject; component: ExplorerComponent; feature: ExplorerFeature }
  | { kind: 'model';     project: ExplorerProject; component: ExplorerComponent; feature: ExplorerFeature; model: ExplorerModel };

interface ContextMenu { x: number; y: number; target: CtxTarget }

/**
 * The Project > Component > Feature > Model tree.
 *
 * Rendered inside the nav bar (ADR 0004), so it is mounted once for the whole
 * app: selection lives in `ExplorerStore` and the Explorer page reads it back.
 */
@Component({
  selector: 'tm-explorer-tree',
  imports: [AutofocusDirective, MatButtonModule, MatDividerModule, MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule,
    MatTooltipModule, RouterLink],
  templateUrl: './explorer-tree.html',
  styleUrl: './explorer-tree.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'onTreeKey($event)', '(focusin)': 'onFocusIn($event)' },
})
export class ExplorerTreeComponent {
  readonly store = inject(ExplorerStore);
  private readonly router = inject(Router);
  readonly threatModels = inject(ThreatModelIndex);
  private readonly confirmer = inject(ConfirmService);
  private readonly dialogs = inject(MatDialog);
  readonly dr = inject(DrIndex);

  /** The status of a project's DR row: done at 100, started above 0, else open (word and number in the label). */
  drStatus(projectId: string): { status: 'approved' | 'review' | 'draft'; score: number } | null {
    const score = this.dr.plans().get(projectId)?.score;
    if (score === undefined) return null;
    return { status: score >= 100 ? 'approved' : score > 0 ? 'review' : 'draft', score };
  }

  /** The current URL, to show which project's threat model is open. */
  private readonly url = toSignal(
    this.router.events.pipe(filter(e => e instanceof NavigationEnd), map(() => this.router.url)),
    { initialValue: this.router.url },
  );

  // ── Disaster recovery of a project (ADR 0033) ─────────────────────────────
  /** One row per project: it opens the disaster recovery view, whose header menu holds the pages. */
  isDrOpen(projectId: string): boolean {
    return this.url().startsWith(`/disaster-recovery/${projectId}`);
  }

  openDr(project: ExplorerProject): void {
    this.store.select(null);
    void this.router.navigate(['/disaster-recovery', project.id, 'guide']);
  }

  // ── Search ─────────────────────────────────────────────────────────────────
  /** The search text; while it is set the tree shows only matches, all open (the stored open state is kept). */
  readonly query = signal('');
  readonly shown = computed(() => filterTree(
    this.store.projects(), this.query(),
    p => [this.dr.has(p.id) ? 'Disaster recovery' : '', this.threatModels.of(p.id)?.name ?? ''],
  ));


  // ── Keyboard: WAI-ARIA tree pattern ───────────────────────────────────────
  private rows(): HTMLElement[] {
    return [...this.host.nativeElement.querySelectorAll<HTMLElement>('.tree-scroll [role="treeitem"]')];
  }

  private level(row: HTMLElement): number {
    return Number(row.getAttribute('aria-level')) || 1;
  }

  /** One tab stop (roving tabindex) and the level, size and position of every row, as the rows are a flat list. */
  private syncTree(): void {
    const rows = this.rows();
    if (rows.length === 0) return;
    const stops = rows.filter(r => r.getAttribute('tabindex') === '0');
    if (stops.length !== 1) {
      const keep = stops[0] ?? rows.find(r => r.getAttribute('aria-selected') === 'true') ?? rows[0];
      rows.forEach(r => r.setAttribute('tabindex', r === keep ? '0' : '-1'));
    }
    const parents: number[] = [];
    const groups = new Map<number, HTMLElement[]>();
    rows.forEach((r, i) => {
      const lvl = this.level(r);
      while (parents.length && this.level(rows[parents[parents.length - 1]]) >= lvl) parents.pop();
      const key = parents.length ? parents[parents.length - 1] : -1;
      groups.set(key, [...(groups.get(key) ?? []), r]);
      parents.push(i);
    });
    for (const siblings of groups.values()) {
      siblings.forEach((r, i) => {
        r.setAttribute('aria-setsize', String(siblings.length));
        r.setAttribute('aria-posinset', String(i + 1));
      });
    }
  }

  onFocusIn(e: FocusEvent): void {
    const row = e.target as HTMLElement;
    if (row.getAttribute?.('role') !== 'treeitem') return;
    this.rows().forEach(r => r.setAttribute('tabindex', r === row ? '0' : '-1'));
  }

  /** Up, Down, Home, End move; Right opens or enters; Left closes or goes to the parent. */
  onTreeKey(e: KeyboardEvent): void {
    const row = e.target as HTMLElement;
    if (row.getAttribute('role') !== 'treeitem' || e.altKey || e.ctrlKey || e.metaKey) return;
    const rows = this.rows();
    const i = rows.indexOf(row);
    const focus = (j: number) => { e.preventDefault(); rows[Math.max(0, Math.min(rows.length - 1, j))].focus(); };
    const expanded = row.getAttribute('aria-expanded');
    switch (e.key) {
      case 'ArrowDown': focus(i + 1); break;
      case 'ArrowUp': focus(i - 1); break;
      case 'Home': focus(0); break;
      case 'End': focus(rows.length - 1); break;
      case 'ArrowRight':
        if (expanded === 'false') { e.preventDefault(); row.click(); }
        else if (expanded === 'true' && rows[i + 1] && this.level(rows[i + 1]) > this.level(row)) focus(i + 1);
        break;
      case 'ArrowLeft':
        if (expanded === 'true') { e.preventDefault(); row.click(); break; }
        for (let j = i - 1; j >= 0; j--) {
          if (this.level(rows[j]) < this.level(row)) { focus(j); break; }
        }
        break;
    }
  }

  /** F2 renames and Delete deletes (after a confirmation) the focused row; the Menu key opens its menu. */
  rowKey(e: KeyboardEvent, target: CtxTarget): void {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'F2' && target.kind !== 'threat-model' && target.kind !== 'dr') {
      e.preventDefault();
      this.ctxMenu.set({ x: 0, y: 0, target });
      this.runCtxAction('rename');
    } else if (e.key === 'Delete') {
      e.preventDefault();
      this.ctxMenu.set({ x: 0, y: 0, target });
      this.runCtxAction('delete');
    }
  }

  private async confirmDelete(t: CtxTarget): Promise<void> {
    if (t.kind === 'threat-model' || t.kind === 'dr') return;
    const name = this.ctxTitle(t);
    const what = t.kind === 'project' ? 'with all its components, features and models'
      : t.kind === 'component' ? 'with all its features and models'
      : t.kind === 'feature' ? 'with all its models' : 'with its states and test cases';
    if (!(await this.confirmer.danger(`Delete ${t.kind}?`, `"${name}" is deleted ${what}. This cannot be undone.`))) return;
    if (t.kind === 'project')   await this.store.deleteProject(t.project.id);
    if (t.kind === 'component') await this.store.deleteComponent(t.project.id, t.component.id);
    if (t.kind === 'feature')   await this.store.deleteFeature(t.project.id, t.component.id, t.feature.id);
    if (t.kind === 'model')     await this.store.deleteModel(t.project.id, t.component.id, t.feature.id, t.model.id);
    this.store.select(null);
  }

  // ── Inline rename ──────────────────────────────────────────────────────────
  readonly editId    = signal<string | null>(null);
  readonly editValue = signal('');

  readonly ctxMenu = signal<ContextMenu | null>(null);

  // ── New item dialog ────────────────────────────────────────────────────────
  // The request comes from the store, so the Explorer page's buttons open the
  // same dialog (a Material dialog) that this component hosts.
  readonly newPrompt = this.store.newItemPrompt;
  private dialogOpen = false;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    afterEveryRender(() => this.syncTree());
    effect(() => {
      const prompt = this.newPrompt();
      if (prompt && !this.dialogOpen) untracked(() => void this.openNewDialog(prompt.kind));
    });
  }

  private async openNewDialog(kind: NewItemKind): Promise<void> {
    this.dialogOpen = true;
    try {
      const { NewItemDialogComponent } = await import('../new-item-dialog/new-item-dialog');
      const ref = this.dialogs.open<unknown, NewItemDialogData, string>(NewItemDialogComponent, {
        data: { kind }, width: '26rem',
      });
      const name = await firstValueFrom(ref.afterClosed());
      this.dialogOpen = false;
      if (name) void this.create(name); else this.store.closePrompt();
    } catch {
      this.dialogOpen = false;
      this.store.closePrompt();
    }
  }

  // ── Tree selection ─────────────────────────────────────────────────────────
  // Selecting a container also toggles it, and shows its detail on the
  // Explorer page — the tree itself is always visible in the nav.
  selectProject(project: ExplorerProject): void {
    this.store.select({ kind: 'project', projectId: project.id });
    this.store.toggleProject(project.id);
    void this.router.navigate(['/explorer']);
  }

  /** Whether the threat model of the project is the open page. */
  isThreatModelOpen(projectId: string): boolean {
    return this.url().startsWith(`/threat-modeling/${projectId}`);
  }

  /** Opens the project's threat model workspace. */
  openThreatModel(project: ExplorerProject): void {
    this.store.select(null);
    void this.router.navigate(['/threat-modeling', project.id, 'overview']);
  }

  /** Creates the project's threat model, named after the project, and opens it. */
  async createThreatModel(project: ExplorerProject): Promise<void> {
    try {
      await this.threatModels.create(project.id, `${project.name} threat model`);
      this.store.error.set(null);
      this.openThreatModel(project);
    } catch (e) {
      this.store.error.set(errorMessage(e));
    }
  }

  /** Creates the disaster recovery plan of the project and opens it (ADR 0044). */
  async createDr(project: ExplorerProject): Promise<void> {
    try {
      await this.dr.create(project.id);
      this.store.error.set(null);
      this.openDr(project);
    } catch (e) {
      this.store.error.set(errorMessage(e));
    }
  }

  private async deleteDr(project: ExplorerProject): Promise<void> {
    if (!(await this.confirmer.danger('Delete disaster recovery plan?',
      `The plan of "${project.name}" is deleted with its elements, dependencies, runbooks, recovery runs, tests and plan versions. This cannot be undone.`))) return;
    try {
      await this.dr.remove(project.id);
      if (this.isDrOpen(project.id)) void this.router.navigate(['/explorer']);
    } catch (e) {
      this.store.error.set(errorMessage(e));
    }
  }

  private async deleteThreatModel(project: ExplorerProject): Promise<void> {
    const name = this.threatModels.of(project.id)?.name ?? 'threat model';
    if (!(await this.confirmer.danger('Delete threat model?', `"${name}" is deleted with its components, threats, risks, controls and security tests.`))) return;
    try {
      await this.threatModels.remove(project.id);
      if (this.isThreatModelOpen(project.id)) void this.router.navigate(['/explorer']);
    } catch (e) {
      this.store.error.set(errorMessage(e));
    }
  }

  /** Title and kind of a context menu target. */
  ctxTitle(t: CtxTarget): string {
    switch (t.kind) {
      case 'project': return t.project.name;
      case 'dr': return 'Disaster recovery';
      case 'threat-model': return this.threatModels.of(t.project.id)?.name ?? 'Threat model';
      case 'component': return t.component.name;
      case 'feature': return t.feature.name;
      case 'model': return t.model.name;
    }
  }

  ctxKind(t: CtxTarget): string {
    return t.kind === 'threat-model' ? 'threat model' : t.kind === 'dr' ? 'disaster recovery plan' : t.kind;
  }

  selectComponent(project: ExplorerProject, component: ExplorerComponent): void {
    this.store.select({
      kind: 'component', projectId: project.id, componentId: component.id,
    });
    this.store.toggleComponent(project.id, component.id);
    void this.router.navigate(['/explorer']);
  }

  selectFeature(
    project: ExplorerProject, component: ExplorerComponent, feature: ExplorerFeature,
  ): void {
    this.store.select({
      kind: 'feature', projectId: project.id, componentId: component.id,
      featureId: feature.id,
    });
    this.store.toggleFeature(project.id, component.id, feature.id);
    void this.router.navigate(['/explorer']);
  }

  /** A single click on a model opens the editor — there is no overview step. */
  selectModel(
    project: ExplorerProject, component: ExplorerComponent,
    feature: ExplorerFeature, model: ExplorerModel,
  ): void {
    this.store.select({
      kind: 'model', projectId: project.id, componentId: component.id,
      featureId: feature.id, modelId: model.id,
    });
    this.openModel(model, feature);
  }

  /** Open a model in the editor. The feature id travels with it: the AI
   *  endpoints are scoped to a feature and the editor cannot look it up. */
  openModel(model: ExplorerModel, _feature: ExplorerFeature): void {
    void this.router.navigate(['/models', model.id]);
  }

  /** Create a brand-new (empty) model for a feature. */
  createModel(
    project: ExplorerProject, component: ExplorerComponent, feature: ExplorerFeature,
  ): void {
    // featureName is captured here: clicking "+" does not change the selection,
    // so it cannot be read back off the store later.
    this.store.promptNew({
      kind: 'model', projectId: project.id, componentId: component.id,
      featureId: feature.id, featureName: feature.name,
    });
  }

  // ── Context menu ──────────────────────────────────────────────────────────
  private readonly ctxTrigger = viewChild.required('ctxAnchor', { read: MatMenuTrigger });
  private readonly ctxAnchor = viewChild.required<ElementRef<HTMLElement>>('ctxAnchor');

  /** Opens the Material menu at the pointer: it is anchored to an invisible element placed there. */
  openCtx(e: MouseEvent, target: CtxTarget): void {
    e.preventDefault();
    e.stopPropagation();
    const trigger = this.ctxTrigger();
    trigger.closeMenu();
    // From the keyboard (Enter on "More actions", the Menu key) there is no pointer: open under the element.
    let x = e.clientX, y = e.clientY;
    if (x === 0 && y === 0 && e.currentTarget instanceof HTMLElement) {
      const r = e.currentTarget.getBoundingClientRect();
      x = r.left;
      y = r.bottom;
    }
    this.ctxMenu.set({ x, y, target });
    const anchor = this.ctxAnchor().nativeElement;
    anchor.style.left = `${x}px`;
    anchor.style.top = `${y}px`;
    trigger.openMenu();
  }

  runCtxAction(action: string): void {
    // The menu closes itself; its content stays until the next one opens, so it does not flicker.
    const m = this.ctxMenu();
    if (!m) return;
    const t = m.target;

    switch (action) {
      case 'rename':
        if (t.kind === 'threat-model' || t.kind === 'dr') return;
        if (t.kind === 'project')   this.startEdit(t.project.id,   t.project.name);
        if (t.kind === 'component') this.startEdit(t.component.id, t.component.name);
        if (t.kind === 'feature')   this.startEdit(t.feature.id,   t.feature.name);
        if (t.kind === 'model')     this.startEdit(t.model.id,     t.model.name);
        break;
      case 'add-component':
        if (t.kind === 'project') this.openNewPrompt('component', t.project.id);
        break;
      case 'new-threat-model':
        if (t.kind === 'project') void this.createThreatModel(t.project);
        break;
      case 'open-threat-model':
        if (t.kind === 'project' || t.kind === 'threat-model') this.openThreatModel(t.project);
        break;
      case 'delete-threat-model':
        if (t.kind === 'threat-model') void this.deleteThreatModel(t.project);
        return;
      case 'new-dr':
        if (t.kind === 'project') void this.createDr(t.project);
        break;
      case 'open-dr':
        if (t.kind === 'project' || t.kind === 'dr') this.openDr(t.project);
        break;
      case 'delete-dr':
        if (t.kind === 'dr') void this.deleteDr(t.project);
        return;
      case 'add-feature':
        if (t.kind === 'component') this.openNewPrompt('feature', t.project.id, t.component.id);
        break;
      case 'add-model':
        if (t.kind === 'feature') this.createModel(t.project, t.component, t.feature);
        break;
      case 'open-model':
        if (t.kind === 'model') this.openModel(t.model, t.feature);
        break;
      case 'delete':
        void this.confirmDelete(t);
        break;
    }
  }

  // ── Inline rename ─────────────────────────────────────────────────────────
  startEdit(id: string, current: string): void {
    this.editId.set(id);
    this.editValue.set(current);
  }

  finishEdit(
    p?: ExplorerProject, c?: ExplorerComponent, f?: ExplorerFeature, m?: ExplorerModel,
  ): void {
    const id  = this.editId();
    const val = this.editValue().trim();
    if (!id || !val) { this.editId.set(null); return; }

    if (m && f && c && p)      this.store.renameModel(p.id, c.id, f.id, m.id, val);
    else if (f && c && p)      this.store.renameFeature(p.id, c.id, f.id, val);
    else if (c && p)           this.store.renameComponent(p.id, c.id, val);
    else if (p)                this.store.renameProject(p.id, val);
    this.editId.set(null);
  }

  onEditKey(
    e: KeyboardEvent,
    p?: ExplorerProject, c?: ExplorerComponent, f?: ExplorerFeature, m?: ExplorerModel,
  ): void {
    if (e.key === 'Enter')  { e.preventDefault(); this.finishEdit(p, c, f, m); }
    if (e.key === 'Escape') { e.preventDefault(); this.editId.set(null); }
  }

  openNewPrompt(
    kind: NewItemKind, projectId?: string, componentId?: string, featureId?: string,
  ): void {
    this.store.promptNew({ kind, projectId, componentId, featureId });
  }

  private async create(name: string): Promise<void> {
    const p = this.newPrompt();
    const trimmed = (name ?? '').trim();
    if (!p || !trimmed) { this.store.closePrompt(); return; }
    this.store.closePrompt();

    if (p.kind === 'project') await this.store.addProject(trimmed);
    if (p.kind === 'component' && p.projectId)
      await this.store.addComponent(p.projectId, trimmed);
    if (p.kind === 'feature' && p.projectId && p.componentId)
      await this.store.addFeature(p.projectId, p.componentId, trimmed);
    if (p.kind === 'model' && p.projectId && p.componentId && p.featureId) {
      const model = await this.store.addModel(p.projectId, p.componentId, p.featureId, trimmed);
      if (!model) return;
      this.store.select({
        kind: 'model', projectId: p.projectId, componentId: p.componentId,
        featureId: p.featureId, modelId: model.id,
      });
      void this.router.navigate(['/models', model.id]);
    }
  }

  isEditing(id: string): boolean { return this.editId() === id; }
}

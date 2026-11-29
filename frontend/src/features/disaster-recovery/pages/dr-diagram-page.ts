import {
  ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { firstValueFrom } from 'rxjs';
import { ToastService } from '../../../core/ui/toast';
import { EmptyStateComponent, MessageBarComponent, StatusPillComponent } from '../../../shared/components';
import { DependencyAnalysis, DrApi, DrItem } from '../../../core/api/dr-api';
import { ConfirmService } from '../../../core/ui/confirm';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { DrFormData, DrFormDialogComponent } from '../components/dr-form-dialog';
import {
  buildDiagram, DiagramEdge, DiagramNode, edgeMid, edgePath, extent, externalKey, GRID, NODE_H,
  NODE_W, nodeAt, Point, snap,
} from '../state/dr-diagram';
import { Field, itemName, KINDS, Option, toFormValues } from '../state/dr-config';
import { DrContext } from '../state/dr-context';

type Selection = { type: 'node'; key: string } | { type: 'edge'; id: string } | null;

const short = (s: string, n = 24): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const NEW_DEPENDENCY: Field[] = [
  { key: 'kind', label: 'Kind', type: 'select', required: true, options: [
    ['external_service', 'External service'], ['infrastructure', 'Infrastructure'],
    ['platform', 'Platform'], ['supplier', 'Supplier'], ['personnel', 'Personnel'],
  ].map(([value, label]) => ({ value, label })) },
  { key: 'targetName', label: 'Name', type: 'text', required: true, max: 200 },
  { key: 'criticality', label: 'Criticality', type: 'select', options: [
    ['critical', 'Critical'], ['degradable', 'Degradable'], ['optional', 'Optional'],
  ].map(([value, label]) => ({ value, label })) },
];

/**
 * The deployment diagram of an IT service: elements and what they depend on, drawn on an SVG
 * canvas. Drag a node to move it, drag the handle on its right edge to another node (or onto
 * empty space for an outside dependency) to connect, drag *Element* from the palette to add one.
 * Everything also works from the keyboard and the side panel. Restore order, single points of
 * failure and RTO conflicts come from the analysis and are marked by text, not only by colour.
 */
@Component({
  selector: 'tm-dr-diagram-page',
  imports: [EmptyStateComponent, MatButtonModule, MatIconModule, MessageBarComponent, StatusPillComponent],
  template: `
    <section class="dg" aria-labelledby="dr-title">
      <header class="dg__head">
        <div>
          <h1 id="dr-title" class="tm-h2">Deployment diagram</h1>
          <p class="tm-body-sm dg__sub">
            What the IT service runs on. An arrow points from an element to what it depends on.
          </p>
        </div>
        <button matButton="filled" type="button" [disabled]="!ctx.selectedId()" (click)="addElement(null)">
          <mat-icon>add</mat-icon>Add element
        </button>
      </header>

      @if (error(); as err) {
        <tm-message-bar type="danger">{{ err }}</tm-message-bar>
      }

      @if (ctx.selectedId() && loaded()) {
        <div class="dg__body">
          <aside class="dg__palette" aria-label="Palette">
            <p class="tm-body-sm">Drag onto the canvas</p>
            <div class="dg__tile" draggable="true" (dragstart)="dragStart($event)"
                 role="note" aria-label="Element tile: drag it onto the canvas, or use Add element">
              <span class="tm-body-sbold">Element</span>
              <span class="tm-body-sm">A part of the service</span>
            </div>
            <p class="tm-body-sm">
              To connect, drag the round handle at the bottom of an element onto another node. Drop it on empty
              space to add an outside dependency.
            </p>
            <h2 class="tm-h6">Legend</h2>
            <ul class="dg__legend tm-body-sm">
              <li><svg width="40" height="8" aria-hidden="true"><line x1="0" y1="4" x2="40" y2="4" class="dg__edge"/></svg> Critical</li>
              <li><svg width="40" height="8" aria-hidden="true"><line x1="0" y1="4" x2="40" y2="4" class="dg__edge dg__edge--degradable"/></svg> Degradable</li>
              <li><svg width="40" height="8" aria-hidden="true"><line x1="0" y1="4" x2="40" y2="4" class="dg__edge dg__edge--optional"/></svg> Optional</li>
              <li>Number: restore order</li>
            </ul>
          </aside>

          <div class="dg__scroll" (dragover)="$event.preventDefault()" (drop)="dropNew($event)">
            @if (diagram().nodes.length === 0) {
              <tm-empty-state header="No elements yet" icon="hub"
                              description="Add the parts of this IT service: drag Element onto the canvas." />
            }
            <svg #svg class="dg__svg" role="group" aria-label="Deployment diagram"
                 [attr.width]="size().width" [attr.height]="size().height"
                 (pointermove)="onMove($event)" (pointerup)="onUp($event)" (pointercancel)="cancel()"
                 (click)="select(null)" (keydown.escape)="select(null)">
              <defs>
                <marker id="dg-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10"
                        markerUnits="userSpaceOnUse" orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" class="dg__arrow" />
                </marker>
              </defs>

              @for (e of diagram().edges; track e.id) {
                <g class="dg__edge-group" role="button" tabindex="0"
                   [attr.aria-label]="edgeLabel(e)" [attr.aria-pressed]="isEdge(e.id)"
                   (click)="selectEdge($event, e.id)" (keydown)="edgeKey($event, e)">
                  <path class="dg__hit" [attr.d]="path(e)" />
                  <path class="dg__edge" [class.dg__edge--degradable]="e.criticality === 'degradable'"
                        [class.dg__edge--optional]="e.criticality === 'optional'"
                        [class.dg__edge--conflict]="conflicts().has(e.id)"
                        [class.dg__edge--selected]="isEdge(e.id)"
                        [attr.d]="path(e)" marker-end="url(#dg-arrow)" />
                  @if (conflicts().has(e.id)) {
                    <text class="dg__flag" text-anchor="middle" [attr.x]="mid(e).x" [attr.y]="mid(e).y - 6">RTO conflict</text>
                  }
                </g>
              }

              @if (connecting(); as c) {
                <line class="dg__edge dg__edge--ghost" [attr.x1]="c.x0" [attr.y1]="c.y0" [attr.x2]="c.x" [attr.y2]="c.y" />
              }

              @for (n of diagram().nodes; track n.key) {
                <g class="dg__node" role="button" tabindex="0"
                   [class.dg__node--external]="n.type === 'external'"
                   [class.dg__node--selected]="isNode(n.key)" [class.dg__node--spof]="spof().has(n.key)"
                   [attr.transform]="'translate(' + n.x + ',' + n.y + ')'"
                   [attr.aria-label]="nodeLabel(n)" [attr.aria-pressed]="isNode(n.key)"
                   (pointerdown)="startDrag($event, n)" (click)="selectNode($event, n.key)"
                   (keydown)="nodeKey($event, n)">
                  <title>{{ n.label }}</title>
                  <rect class="dg__rect" width="184" height="60" rx="4" />
                  <text class="dg__title" x="12" y="24">{{ short(n.label) }}</text>
                  <text class="dg__sub" x="12" y="44">{{ short(n.sub, 30) }}</text>
                  @if (order().get(n.key); as o) {
                    <circle class="dg__badge" cx="0" cy="0" r="11" />
                    <text class="dg__badge-text" x="0" y="4" text-anchor="middle">{{ o }}</text>
                  }
                  @if (spof().has(n.key)) {
                    <text class="dg__flag" x="12" y="84">Single point of failure</text>
                  }
                  @if (n.type === 'element') {
                    <circle class="dg__handle" cx="92" cy="60" r="8" (pointerdown)="startConnect($event, n)" />
                  }
                </g>
              }
            </svg>
          </div>

          <aside class="dg__panel" aria-label="Details" aria-live="polite">
            @if (selectedNode(); as n) {
              <h2 class="tm-h5">{{ n.label }}</h2>
              <p class="tm-body-sm">
                {{ n.type === 'element' ? 'Element' : 'Outside dependency' }}, {{ n.sub }}
              </p>
              @if (spof().has(n.key)) {
                <p class="tm-body"><tm-pill variant="danger">Single point of failure</tm-pill></p>
              }
              @if (dependents(n.key).length) {
                <p class="tm-body-sm">Needed by: {{ dependents(n.key).join(', ') }}</p>
              }
              @if (n.type === 'element') {
                <div class="dg__actions">
                  <button matButton="outlined" type="button" (click)="editElement(n.key)">Edit</button>
                  <button matButton="outlined" type="button" (click)="addDependency(n.key)">Add dependency</button>
                  <button matButton="outlined" type="button" (click)="removeElement(n.key)">
                    <mat-icon>delete</mat-icon>Delete
                  </button>
                </div>
              }
            } @else if (selectedEdge(); as e) {
              <h2 class="tm-h5">Dependency</h2>
              <p class="tm-body">{{ edgeLabel(e) }}</p>
              @if (conflicts().has(e.id)) {
                <p class="tm-body"><tm-pill variant="warning">RTO conflict</tm-pill></p>
              }
              <div class="dg__actions">
                <button matButton="outlined" type="button" (click)="editEdge(e.id)">Edit</button>
                <button matButton="outlined" type="button" (click)="removeEdge(e.id)">
                  <mat-icon>delete</mat-icon>Remove
                </button>
              </div>
            } @else {
              <p class="tm-body-sm">Select a node or an arrow to see its details.</p>
              <p class="tm-body-sm">
                Keyboard: Tab to a node, arrow keys move it (Shift for bigger steps), Delete removes it.
              </p>
            }
          </aside>
        </div>
      }
    </section>
  `,
  styleUrl: './dr-diagram-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrDiagramPageComponent {
  readonly ctx = inject(DrContext);
  private readonly api = inject(DrApi);
  private readonly dialog = inject(MatDialog);
  private readonly toasts = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  readonly short = short;
  readonly elements = signal<DrItem[]>([]);
  readonly dependencies = signal<DrItem[]>([]);
  readonly analysis = signal<DependencyAnalysis | null>(null);
  readonly positions = signal<Record<string, Point>>({});
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly selection = signal<Selection>(null);
  readonly connecting = signal<{ from: DiagramNode; x0: number; y0: number; x: number; y: number } | null>(null);

  private layoutId: string | null = null;
  private drag: { key: string; dx: number; dy: number; moved: boolean } | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> = Promise.resolve();
  private svg: SVGSVGElement | null = null;

  readonly diagram = computed(() => buildDiagram(this.elements(), this.dependencies(), this.positions()));
  readonly size = computed(() => extent(this.diagram().nodes));
  private readonly byKey = computed(() => new Map(this.diagram().nodes.map(n => [n.key, n])));

  readonly order = computed(() => {
    const m = new Map<string, number>();
    this.analysis()?.restoreOrder.forEach((k, i) => m.set(k, i + 1));
    return m;
  });
  readonly spof = computed(() => {
    const keys = new Set<string>();
    for (const s of this.analysis()?.singlePointsOfFailure ?? []) {
      keys.add(s.targetElementId ?? externalKey(s.target));
    }
    return keys;
  });
  readonly conflicts = computed(() => new Set((this.analysis()?.rtoConflicts ?? []).map(c => c.dependencyId)));
  readonly selectedNode = computed(() => {
    const s = this.selection();
    return s?.type === 'node' ? (this.byKey().get(s.key) ?? null) : null;
  });
  readonly selectedEdge = computed(() => {
    const s = this.selection();
    return s?.type === 'edge' ? (this.diagram().edges.find(e => e.id === s.id) ?? null) : null;
  });

  constructor() {
    effect(() => {
      const id = this.ctx.selectedId();
      untracked(() => void this.reload(id));
    });
  }

  // ---- loading -------------------------------------------------------------------------------

  private async reload(service: string | null): Promise<void> {
    this.loaded.set(false);
    this.error.set(null);
    this.selection.set(null);
    this.layoutId = null;
    if (!service) return;
    try {
      const [elements, deps, layout, analysis] = await Promise.all([
        this.api.listItems(service, 'elements'), this.api.listItems(service, 'dependencies'),
        this.api.listItems(service, 'diagram'), this.api.dependencyAnalysis(service),
      ]);
      if (this.ctx.selectedId() !== service) return;
      this.elements.set(elements);
      this.dependencies.set(deps);
      this.analysis.set(analysis);
      this.layoutId = layout[0]?.id ?? null;
      this.positions.set((layout[0]?.data['positions'] as Record<string, Point> | undefined) ?? {});
      this.loaded.set(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  /** Reloads the data after a change but keeps the positions the user has set. */
  private async refresh(): Promise<void> {
    const service = this.ctx.selectedId();
    if (!service) return;
    try {
      const [elements, deps, analysis] = await Promise.all([
        this.api.listItems(service, 'elements'), this.api.listItems(service, 'dependencies'),
        this.api.dependencyAnalysis(service),
      ]);
      this.elements.set(elements);
      this.dependencies.set(deps);
      this.analysis.set(analysis);
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  // ---- drawing helpers -------------------------------------------------------------------------

  path(e: DiagramEdge): string {
    const [a, b] = [this.byKey().get(e.from), this.byKey().get(e.to)];
    return a && b ? edgePath(a, b) : '';
  }

  mid(e: DiagramEdge): Point {
    const [a, b] = [this.byKey().get(e.from), this.byKey().get(e.to)];
    return a && b ? edgeMid(a, b) : { x: 0, y: 0 };
  }

  edgeLabel(e: DiagramEdge): string {
    const [a, b] = [this.byKey().get(e.from), this.byKey().get(e.to)];
    return `${a?.label ?? '?'} depends on ${b?.label ?? '?'}, ${e.criticality}${this.conflicts().has(e.id) ? ', RTO conflict' : ''}`;
  }

  nodeLabel(n: DiagramNode): string {
    const o = this.order().get(n.key);
    return `${n.type === 'element' ? 'Element' : 'Outside dependency'} ${n.label}, ${n.sub}${o ? `, restore step ${o}` : ''}${this.spof().has(n.key) ? ', single point of failure' : ''}`;
  }

  dependents(key: string): string[] {
    return this.diagram().edges.filter(e => e.to === key)
      .map(e => this.byKey().get(e.from)?.label ?? '?');
  }

  isNode(key: string): boolean {
    const s = this.selection();
    return s?.type === 'node' && s.key === key;
  }

  isEdge(id: string): boolean {
    const s = this.selection();
    return s?.type === 'edge' && s.id === id;
  }

  select(s: Selection): void {
    this.selection.set(s);
  }

  selectNode(e: Event, key: string): void {
    e.stopPropagation();
    this.selection.set({ type: 'node', key });
  }

  selectEdge(e: Event, id: string): void {
    e.stopPropagation();
    this.selection.set({ type: 'edge', id });
  }

  // ---- pointer interaction -----------------------------------------------------------------------

  private canvas(e: Event): SVGSVGElement | null {
    const t = e.target as Element | null;
    this.svg = (t?.closest('svg') as SVGSVGElement | null) ?? this.svg;
    return this.svg;
  }

  private point(e: PointerEvent | DragEvent): Point {
    const r = this.svg?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  }

  startDrag(e: PointerEvent, n: DiagramNode): void {
    if (e.button !== 0) return;
    if (!this.canvas(e)) return;
    const p = this.point(e);
    this.drag = { key: n.key, dx: p.x - n.x, dy: p.y - n.y, moved: false };
    // Captured by the node itself, so a click still lands on the node and selects it.
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  }

  startConnect(e: PointerEvent, n: DiagramNode): void {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (!this.canvas(e)) return;
    const p = this.point(e);
    this.connecting.set({ from: n, x0: n.x + NODE_W / 2, y0: n.y + NODE_H, x: p.x, y: p.y });
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  }

  onMove(e: PointerEvent): void {
    const p = this.point(e);
    const c = this.connecting();
    if (c) {
      this.connecting.set({ ...c, x: p.x, y: p.y });
      return;
    }
    if (!this.drag) return;
    this.drag.moved = true;
    const key = this.drag.key;
    const pos = { x: snap(p.x - this.drag.dx), y: snap(p.y - this.drag.dy) };
    this.positions.update(all => ({ ...all, [key]: pos }));
  }

  async onUp(e: PointerEvent): Promise<void> {
    const c = this.connecting();
    if (c) {
      const p = this.point(e);
      this.connecting.set(null);
      await this.connectTo(c.from, p);
      return;
    }
    if (this.drag?.moved) this.scheduleSave();
    this.drag = null;
  }

  cancel(): void {
    this.drag = null;
    this.connecting.set(null);
  }

  /** Keyboard: arrows move a node, Delete removes an element, Enter selects. */
  nodeKey(e: KeyboardEvent, n: DiagramNode): void {
    const step = (e.shiftKey ? 5 : 1) * GRID;
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (move) {
      e.preventDefault();
      const pos = { x: snap(n.x + move[0]), y: snap(n.y + move[1]) };
      this.positions.update(all => ({ ...all, [n.key]: pos }));
      this.scheduleSave();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      this.selection.set({ type: 'node', key: n.key });
    } else if (e.key === 'Delete' && n.type === 'element') {
      e.preventDefault();
      void this.removeElement(n.key);
    }
  }

  edgeKey(e: KeyboardEvent, edge: DiagramEdge): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      this.selection.set({ type: 'edge', id: edge.id });
    } else if (e.key === 'Delete') {
      e.preventDefault();
      void this.removeEdge(edge.id);
    }
  }

  // ---- layout persistence --------------------------------------------------------------------------

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saving = this.saving.then(() => this.saveLayout());
    }, 500);
  }

  private async saveLayout(): Promise<void> {
    const service = this.ctx.selectedId();
    if (!service) return;
    const live = new Set(this.diagram().nodes.map(n => n.key));
    const positions: Record<string, Point> = {};
    for (const [k, v] of Object.entries(this.positions())) if (live.has(k)) positions[k] = v;
    try {
      if (this.layoutId) {
        await this.api.replaceItem(service, 'diagram', this.layoutId, { positions });
      } else {
        this.layoutId = (await this.api.createItem(service, 'diagram', { positions })).id;
      }
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  // ---- adding ----------------------------------------------------------------------------------------------

  dragStart(e: DragEvent): void {
    e.dataTransfer?.setData('text/plain', 'dr-element');
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
  }

  dropNew(e: DragEvent): void {
    e.preventDefault();
    if (e.dataTransfer?.getData('text/plain') !== 'dr-element') return;
    const r = (e.currentTarget as HTMLElement).querySelector('svg')?.getBoundingClientRect();
    void this.addElement({ x: snap(e.clientX - (r?.left ?? 0) - NODE_W / 2), y: snap(e.clientY - (r?.top ?? 0) - NODE_H / 2) });
  }

  private async open(heading: string, action: string, fields: Field[], values: Record<string, unknown>,
    refs: Record<string, Option[]>, save: (body: Record<string, unknown>) => Promise<unknown>): Promise<boolean> {
    const data: DrFormData = { heading, action, fields, values, refs, save };
    const ref = this.dialog.open<DrFormDialogComponent, DrFormData, boolean>(DrFormDialogComponent, {
      data, width: '30rem', maxWidth: '95vw',
    });
    return !!(await firstValueFrom(ref.afterClosed()));
  }

  private elementOptions(except?: string): Option[] {
    return this.elements().filter(e => e.id !== except).map(e => ({ value: e.id, label: itemName(e.data) }));
  }

  async addElement(at: Point | null): Promise<void> {
    const service = this.ctx.selectedId();
    if (!service) return;
    let created: DrItem | null = null;
    const ok = await this.open('New element', 'Create', KINDS['elements'].fields, {}, {}, async body => {
      created = await this.api.createItem(service, 'elements', body);
    });
    if (!ok || !created) return;
    const id = (created as DrItem).id;
    await this.refresh();
    if (at) {
      this.positions.update(all => ({ ...all, [id]: at }));
      this.scheduleSave();
    }
    this.selection.set({ type: 'node', key: id });
  }

  async editElement(key: string): Promise<void> {
    const service = this.ctx.selectedId();
    const item = this.elements().find(e => e.id === key);
    if (!service || !item) return;
    const ok = await this.open(`Edit ${itemName(item.data)}`, 'Save', KINDS['elements'].fields,
      toFormValues(KINDS['elements'].fields, item.data), {},
      body => this.api.replaceItem(service, 'elements', key, body));
    if (ok) await this.refresh();
  }

  async removeElement(key: string): Promise<void> {
    const service = this.ctx.selectedId();
    const n = this.byKey().get(key);
    if (!service || !n) return;
    const yes = await this.confirm.danger(`Delete ${n.label}?`,
      'The element and every dependency that starts at or points to it are deleted.');
    if (!yes) return;
    try {
      const related = this.dependencies().filter(d => d.data['elementId'] === key || d.data['targetElementId'] === key);
      for (const d of related) await this.api.deleteItem(service, 'dependencies', d.id);
      await this.api.deleteItem(service, 'elements', key);
      this.selection.set(null);
      await this.refresh();
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  /** From the panel: a dependency of this element, on another element or an outside party. */
  async addDependency(key: string): Promise<void> {
    const service = this.ctx.selectedId();
    if (!service) return;
    const fields = KINDS['dependencies'].fields.filter(f => f.key !== 'elementId');
    const ok = await this.open('New dependency', 'Create', fields, { kind: 'element', criticality: 'critical' },
      { targetElementId: this.elementOptions(key) },
      body => this.api.createItem(service, 'dependencies', { ...body, elementId: key }));
    if (ok) await this.refresh();
  }

  async editEdge(id: string): Promise<void> {
    const service = this.ctx.selectedId();
    const item = this.dependencies().find(d => d.id === id);
    if (!service || !item) return;
    const fields = KINDS['dependencies'].fields;
    const ok = await this.open('Edit dependency', 'Save', fields, toFormValues(fields, item.data),
      { elementId: this.elementOptions(), targetElementId: this.elementOptions() },
      body => this.api.replaceItem(service, 'dependencies', id, body));
    if (ok) await this.refresh();
  }

  async removeEdge(id: string): Promise<void> {
    const service = this.ctx.selectedId();
    const e = this.diagram().edges.find(x => x.id === id);
    if (!service || !e) return;
    const yes = await this.confirm.danger('Remove this dependency?', this.edgeLabel(e), 'Remove');
    if (!yes) return;
    try {
      await this.api.deleteItem(service, 'dependencies', id);
      this.selection.set(null);
      await this.refresh();
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  /** A handle was dropped: onto a node it makes a dependency, onto empty space it asks for one. */
  private async connectTo(from: DiagramNode, p: Point): Promise<void> {
    const service = this.ctx.selectedId();
    if (!service) return;
    const target = nodeAt(this.diagram().nodes, p);
    try {
      if (target) {
        if (target.key === from.key) return;
        if (this.diagram().edges.some(e => e.from === from.key && e.to === target.key)) {
          this.toasts.show({ message: 'That dependency exists already', type: 'warning' });
          return;
        }
        const body = target.type === 'element'
          ? { elementId: from.key, kind: 'element', targetElementId: target.key }
          : { elementId: from.key, kind: 'external_service', targetName: target.label };
        await this.api.createItem(service, 'dependencies', { ...body, criticality: 'critical' });
        await this.refresh();
        return;
      }
      const at = { x: snap(p.x - NODE_W / 2), y: snap(p.y - NODE_H / 2) };
      let name = '';
      const ok = await this.open('New outside dependency', 'Create', NEW_DEPENDENCY,
        { kind: 'external_service', criticality: 'critical' }, {}, async body => {
          name = String(body['targetName'] ?? '');
          await this.api.createItem(service, 'dependencies', { ...body, elementId: from.key });
        });
      if (!ok) return;
      await this.refresh();
      this.positions.update(all => ({ ...all, [externalKey(name)]: at }));
      this.scheduleSave();
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }
}

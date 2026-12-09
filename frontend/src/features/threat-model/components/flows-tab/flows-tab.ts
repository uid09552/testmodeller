import {
  ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, TemplateRef, untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { CommentsComponent } from '../comments/comments';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { ToastService } from '../../../../core/ui/toast';
import { fv } from '../../../../core/ui/form-events';
import { Classification, Flow, FlowInput, FlowRelationship, TriState } from '../../../../core/api/threat-model-api';
import { EditorState, orNull } from '../../state/editor-state';
import { ThreatModelStore } from '../../state/threat-model.store';
import { label, targetName, aiMark } from '../../state/threat-model-view';
import { protocolName, protocolPort, transportOf, TRANSPORT_TEXT } from '../../state/protocols';
import { AiBadgeComponent } from '../ai-badge/ai-badge';
import { EditorDrawerComponent } from '../editor-drawer/editor-drawer';
import { Column, EntityTableComponent } from '../entity-table/entity-table';
import { MultiPickComponent } from '../multi-pick/multi-pick';
import { flowInput } from '../../state/inputs';
import { QuickEdits } from '../../state/quick-edits';
import { MenuAction } from '../../../../shared/components/context-menu/context-menu';

export const RELATIONSHIPS: FlowRelationship[] = [
  'calls', 'sends-data', 'reads-writes', 'authenticates-through', 'trusts', 'depends-on',
  'runs-on', 'publishes-subscribes', 'replicates-backs-up', 'deploys',
];

/** How a crossing reads in a list: "⇢ crosses (0 → 3)". */
export function crossingText(f: Flow): string {
  if (!f.crossing.crosses) return 'No';
  const t = (n: number | null) => (n == null ? 'no zone' : `${n}`);
  return `⇢ Crosses (${t(f.crossing.fromTrust)} → ${t(f.crossing.toTrust)})`;
}

type AuthMode = 'unknown' | 'none' | 'method';
type FlowDraft = FlowInput & { authMode: AuthMode; method: string };

/** Data flows between components; crossings are computed by the server (FR-064, FR-065). */
@Component({
  selector: 'tm-flows-tab',
  imports: [CommentsComponent, 
    AiBadgeComponent, EntityTableComponent, EditorDrawerComponent, MultiPickComponent,
    MatAutocompleteModule, MatButtonModule, MatCheckboxModule, MatIconModule, MatFormFieldModule, MatInputModule, MatSelectModule,
  ],
  templateUrl: './flows-tab.html',
  styleUrl: '../tm-shared.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FlowsTabComponent {
  readonly v = fv;
  readonly store = inject(ThreatModelStore);
  private readonly quick = new QuickEdits();
  /** Quick edits of the ticked rows (#172). */
  readonly selectionActions = (ids: string[]): MenuAction[] => [
    this.quick.removeMany('flows', ids, 'data flows'),
  ];

  /** Quick edits of a row (right click): the transport answer, direction, delete. */
  readonly actions = (f: Flow): MenuAction[] => [
    this.quick.choice('Encrypted in transit', 'lock', ['yes', 'no', 'unknown'] as const, f.encrypted,
      v => this.store.save('flows', { ...flowInput(f), encrypted: v }, f)),
    {
      label: 'Reverse direction', icon: 'swap_horiz',
      run: () => this.quick.run('Flow reversed.', () =>
        this.store.save('flows', { ...flowInput(f), sourceId: f.targetId, targetId: f.sourceId, targetServiceId: null }, f)),
    },
    this.quick.duplicateAs('flows', flowInput(f), 'a copy of the data flow'),
    this.quick.remove('flows', f.id, 'the data flow', 'Delete this data flow?'),
  ];

  readonly selectId = input<string | null>(null);
  /** Only the editor, for the diagram: the table is not shown. */
  readonly embedded = input(false);
  /** The diagram's style controls, shown as the drawer's Properties tab. */
  readonly propertiesTpl = input<TemplateRef<unknown> | null>(null);
  readonly drawerTab = signal<'details' | 'properties'>('details');
  readonly relationships = RELATIONSHIPS;
  readonly tri: TriState[] = ['unknown', 'yes', 'no'];
  readonly classifications: Classification[] = ['public', 'internal', 'confidential', 'restricted'];
  readonly label = label;
  private readonly toasts = inject(ToastService);
  readonly proposing = signal(false);
  readonly crossingOnly = signal(false);
  /** What is typed in the protocol field, to filter the catalogue. */
  readonly protocolQuery = signal('');
  readonly protocolMatches = computed(() => {
    const q = this.protocolQuery().trim().toLowerCase();
    return this.store.protocols().filter(p => !q || p.name.toLowerCase().includes(q) || p.key.includes(q));
  });
  /** Display of an option's key in the field. */
  readonly nameOf = (key: string): string => this.store.protocols().find(p => p.key === key)?.name ?? key;

  /** Show only flows that carry cleartext across a trust boundary (issue #119). */
  readonly cleartextOnly = signal(false);
  /** Filter by protocol name; '' shows all. */
  readonly protocolFilter = signal('');
  readonly protocolOptions = computed(() =>
    [...new Set(this.store.flows().map(f => protocolName(f)).filter(Boolean))].sort());

  readonly rows = computed(() => this.store.flows()
    .filter(f => !this.crossingOnly() || f.crossing.crosses)
    .filter(f => !this.cleartextOnly() || (f.crossing.crosses && transportOf(f) === 'cleartext'))
    .filter(f => !this.protocolFilter() || protocolName(f) === this.protocolFilter()));
  readonly assetOptions = computed(() => this.store.assets().map(a => ({ id: a.id, label: a.name })));

  private name(f: Flow): string {
    return targetName({ kind: 'flow', id: f.id }, this.store.components(), this.store.flows());
  }

  readonly columns = computed<Column<Flow>[]>(() => [
    { key: 'flow', label: 'Flow', text: f => this.name(f) + (f.label ? ` — ${f.label}` : '') + aiMark(f) },
    { key: 'rel', label: 'Relationship', text: f => label(f.relationship) },
    { key: 'protocol', label: 'Protocol', text: f => (f.protocol === 'custom' ? f.protocolText : f.protocol ? this.nameOf(f.protocol) : null) ?? '—' },
    { key: 'port', label: 'Port', text: f => protocolPort(f)?.toString() ?? '—', sort: f => protocolPort(f) ?? 0 },
    { key: 'auth', label: 'Authentication', text: f => f.authentication },
    { key: 'enc', label: 'Encrypted', text: f => label(f.encrypted) },
    { key: 'transport', label: 'Transport', text: f => (transportOf(f) === 'cleartext' ? '⚠ ' : '') + TRANSPORT_TEXT[transportOf(f)].text },
    { key: 'entry', label: 'Entry point', text: f => (f.entryPoint ? '⇥ Yes' : 'No'), sort: f => (f.entryPoint ? 0 : 1) },
    { key: 'crossing', label: 'Trust boundary', text: f => crossingText(f), sort: f => (f.crossing.crosses ? 0 : 1) },
    { key: 'warnings', label: 'Warnings', text: f => f.warnings.map(w => `⚠ ${w.message}`).join('; ') },
  ]);

  readonly editor = new EditorState<Flow, FlowDraft>(
    (d, item) => {
      const { authMode, method, ...input } = d;
      const authentication = authMode === 'method' ? method.trim() || 'unknown' : authMode;
      return this.store.save('flows', {
        ...input, authentication, label: orNull(input.label), protocol: orNull(input.protocol), protocolText: orNull(input.protocolText ?? ''),
        protocolVersion: orNull(input.protocolVersion ?? ''), port: input.port || null, targetServiceId: input.targetServiceId || null,
        authorizationModel: orNull(input.authorizationModel ?? ''),
      }, item ?? undefined);
    },
    f => this.store.remove('flows', f.id),
  );

  /** The text the protocol field shows: the catalogue name, or the text of a custom protocol. */
  protocolShown(d: FlowInput): string {
    if (d.protocol === 'custom') return d.protocolText ?? '';
    return d.protocol ? this.nameOf(d.protocol) : '';
  }

  /** Typed text is sent as it is; the server matches it to the catalogue or keeps it as custom. */
  typeProtocol(d: FlowInput, text: string): void {
    this.protocolQuery.set(text);
    d.protocol = text;
    d.protocolText = null;
  }

  /** A catalogue entry picked: its key, and its default port when none is set. */
  pickProtocol(d: FlowInput, key: string): void {
    d.protocol = key;
    d.protocolText = null;
    const info = this.store.protocols().find(p => p.key === key);
    if (info?.defaultPort && !d.port) d.port = info.defaultPort;
  }

  /** Services of the flow's target component. */
  targetServices(d: FlowInput) {
    return this.store.services().filter(s => s.componentId === d.targetId);
  }

  /** A service picked: its protocol and port become the flow's, when they are not set (ADR 0066). */
  pickService(d: FlowInput, id: string | null): void {
    d.targetServiceId = id;
    const sv = this.store.services().find(s => s.id === id);
    if (!sv) return;
    if (!d.protocol && sv.protocol) { d.protocol = sv.protocol; d.protocolText = sv.protocolText ?? null; }
    if (!d.port && sv.port) d.port = sv.port;
  }

  /** A suggestion for "encrypted in transit", offered when the answer is not documented. Never set automatically. */
  encryptionSuggestion(d: FlowInput): { text: string; value: TriState } | null {
    const info = this.store.protocols().find(p => p.key === d.protocol);
    if (!info || d.encrypted !== 'unknown') return null;
    return info.encrypts
      ? { text: `${info.name} encrypts by itself.`, value: 'yes' }
      : { text: `${info.name} does not encrypt by itself.`, value: 'no' };
  }

  /** "Propose threats for this protocol": the assistant's proposals wait in the AI panel until accepted. */
  async proposeForProtocol(f: Flow): Promise<void> {
    this.proposing.set(true);
    try {
      const found = await this.store.proposeThreatsForProtocol(f.id, this.nameOf(f.protocol ?? '') || 'of this flow');
      this.toasts.show({
        message: found.length ? 'The assistant made a proposal. Review it in the AI panel.' : 'The assistant had nothing to propose for this protocol.',
        type: found.length ? 'success' : 'info',
      });
    } catch (e) {
      this.toasts.show({ message: String(e instanceof Error ? e.message : e), type: 'error' });
    } finally {
      this.proposing.set(false);
    }
  }

  constructor() {
    effect(() => {
      const f = this.store.flows().find(x => x.id === this.selectId());
      if (f) untracked(() => this.edit(f));
    });
  }

  /** A new flow; `sourceId` presets where it starts (the diagram's "Add Data Flow"). */
  add(sourceId?: string): void {
    const cs = this.store.components();
    const source = sourceId ?? cs[0]?.id ?? '';
    const target = cs.find(c => c.id !== source)?.id ?? source;
    this.editor.open(null, {
      sourceId: source, targetId: target, relationship: 'calls',
      label: '', protocol: '', protocolText: null, port: null, protocolVersion: '', targetServiceId: null, bidirectional: false, authentication: 'unknown', encrypted: 'unknown',
      assetIds: [], authMode: 'unknown', method: '', dataClassification: null,
      authorizationModel: '', entryPoint: false,
    });
  }

  edit(f: Flow): void {
    const a = f.authentication.toLowerCase();
    const authMode: AuthMode = a === 'none' ? 'none' : a === 'unknown' ? 'unknown' : 'method';
    this.editor.open(f, {
      sourceId: f.sourceId, targetId: f.targetId, relationship: f.relationship, label: f.label ?? '',
      protocol: f.protocol ?? '', protocolText: f.protocolText ?? null, port: f.port ?? null,
      protocolVersion: f.protocolVersion ?? '', targetServiceId: f.targetServiceId ?? null, bidirectional: f.bidirectional, authentication: f.authentication,
      encrypted: f.encrypted, assetIds: [...f.assetIds], authMode,
      method: authMode === 'method' ? f.authentication : '',
      dataClassification: f.dataClassification ?? null, authorizationModel: f.authorizationModel ?? '',
      entryPoint: f.entryPoint ?? false,
    });
  }

  heading(f: Flow | null): string {
    return f ? `Flow ${this.name(f)}` : 'New data flow';
  }
}

import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { fv } from '../../../../core/ui/form-events';
import {
  Asset, AssetCategory, AssetInput, CiaLevel, Classification, TriState,
} from '../../../../core/api/threat-model-api';
import { EditorState, orNull } from '../../state/editor-state';
import { componentInput, flowInput } from '../../state/inputs';
import { ThreatModelStore } from '../../state/threat-model.store';
import { label, targetName, aiMark } from '../../state/threat-model-view';
import { InvalidFieldDirective } from '../../../../shared/components/invalid-field';
import { AiBadgeComponent } from '../ai-badge/ai-badge';
import { EditorDrawerComponent } from '../editor-drawer/editor-drawer';
import { Column, EntityTableComponent } from '../entity-table/entity-table';
import { MultiPickComponent } from '../multi-pick/multi-pick';
import { assetInput } from '../../state/inputs';
import { QuickEdits } from '../../state/quick-edits';
import { MenuAction } from '../../../../shared/components/context-menu/context-menu';

type AssetDraft = AssetInput & { componentIds: string[]; flowIds: string[] };

export const ASSET_CATEGORIES: AssetCategory[] = [
  'business-data', 'identity-secrets', 'software-code', 'infrastructure', 'security-asset',
  'operational-asset', 'business-capability',
];

/** Assets: independent, linked to any number of components and flows (FR-063). */
@Component({
  selector: 'tm-assets-tab',
  imports: [InvalidFieldDirective, 
    AiBadgeComponent, EntityTableComponent, EditorDrawerComponent, MultiPickComponent,
    MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatInputModule, MatSelectModule,
  ],
  templateUrl: './assets-tab.html',
  styleUrl: '../tm-shared.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AssetsTabComponent {
  readonly v = fv;
  readonly store = inject(ThreatModelStore);
  private readonly quick = new QuickEdits();
  /** Quick edits of the ticked rows (#172). */
  readonly selectionActions = (ids: string[]): MenuAction[] => [
    this.quick.removeMany('assets', ids, 'assets'),
  ];

  /** Quick edits of a row (right click). */
  readonly actions = (a: Asset): MenuAction[] => [
    this.quick.duplicate('assets', assetInput(a)),
    this.quick.remove('assets', a.id, a.name, `Delete asset "${a.name}" and its links?`),
  ];

  readonly selectId = input<string | null>(null);
  readonly categories = ASSET_CATEGORIES;
  readonly cia: CiaLevel[] = ['low', 'medium', 'high'];
  readonly label = label;
  readonly classifications: Classification[] = ['public', 'internal', 'confidential', 'restricted'];
  readonly tri: TriState[] = ['unknown', 'yes', 'no'];

  readonly componentOptions = computed(() => this.store.components().map(c => ({ id: c.id, label: c.name })));
  readonly flowOptions = computed(() => this.store.flows().map(f => ({
    id: f.id,
    label: targetName({ kind: 'flow', id: f.id }, this.store.components(), this.store.flows())
      + (f.label ? ` (${f.label})` : ''),
  })));

  readonly columns = computed<Column<Asset>[]>(() => [
    { key: 'name', label: 'Name', text: a => a.name + aiMark(a) },
    { key: 'category', label: 'Category', text: a => label(a.category) },
    { key: 'cia', label: 'C / I / A', text: a => [a.confidentiality, a.integrity, a.availability].map(x => label(x) || '—').join(' / ') },
    { key: 'class', label: 'Classification', text: a => label(a.classification) || '—' },
    { key: 'rest', label: 'Encrypted at rest', text: a => (a.encryptionAtRest === 'unknown' ? 'Not documented' : label(a.encryptionAtRest)) },
    { key: 'pd', label: 'Personal data', text: a => (a.personalData ? 'Yes' : 'No') },
    { key: 'components', label: 'Components', text: a => `${a.componentIds.length}`, sort: a => a.componentIds.length },
    { key: 'flows', label: 'Flows', text: a => `${a.flowIds.length}`, sort: a => a.flowIds.length },
    { key: 'warnings', label: 'Warnings', text: a => a.warnings.map(w => `⚠ ${w.message}`).join('; ') },
  ]);

  readonly editor = new EditorState<Asset, AssetDraft>(
    (d, item) => this.persist(d, item),
    a => this.store.remove('assets', a.id),
  );

  constructor() {
    effect(() => {
      const a = this.store.assets().find(x => x.id === this.selectId());
      if (a) untracked(() => this.edit(a));
    });
  }

  add(): void {
    this.editor.open(null, {
      name: '', description: '', category: 'business-data', owner: '', confidentiality: null,
      integrity: null, availability: null, personalData: false, classification: null,
      dataLocation: '', retention: '', encryptionAtRest: 'unknown', componentIds: [], flowIds: [],
    });
  }

  edit(a: Asset): void {
    this.editor.open(a, {
      name: a.name, description: a.description ?? '', category: a.category, owner: a.owner ?? '',
      confidentiality: a.confidentiality ?? null, integrity: a.integrity ?? null,
      availability: a.availability ?? null, personalData: a.personalData,
      classification: a.classification ?? null, dataLocation: a.dataLocation ?? '',
      retention: a.retention ?? '', encryptionAtRest: a.encryptionAtRest ?? 'unknown',
      componentIds: [...a.componentIds], flowIds: [...a.flowIds],
    });
  }

  /** Saves the asset, then the components and flows whose link to it changed. */
  private async persist(d: AssetDraft, item: Asset | null): Promise<void> {
    const { componentIds, flowIds, ...fields } = d;
    const saved = await this.store.save('assets', {
      ...fields, description: orNull(fields.description), owner: orNull(fields.owner),
      dataLocation: orNull(fields.dataLocation ?? ''), retention: orNull(fields.retention ?? ''),
    }, item ?? undefined);
    const id = saved.id;
    for (const c of this.store.components()) {
      const has = c.assetIds.includes(id), want = componentIds.includes(c.id);
      if (has === want) continue;
      const input = componentInput(c);
      input.assetIds = want ? [...input.assetIds, id] : input.assetIds.filter(x => x !== id);
      await this.store.save('components', input, c);
    }
    for (const f of this.store.flows()) {
      const has = f.assetIds.includes(id), want = flowIds.includes(f.id);
      if (has === want) continue;
      const input = flowInput(f);
      input.assetIds = want ? [...input.assetIds, id] : input.assetIds.filter(x => x !== id);
      await this.store.save('flows', input, f);
    }
  }
}

import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { fv } from '../../../../core/ui/form-events';
import { EmptyStateComponent } from '../../../../shared/components/empty-state/empty-state';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { RequirementMapping, RequirementStatus } from '../../../../core/api/requirements-api';
import { RequirementsStore } from '../../state/requirements.store';
import { ThreatModelStore } from '../../state/threat-model.store';
import { csv, download, humanize } from '../../state/threat-model-view';
import { CatalogDialogComponent } from '../catalog-dialog/catalog-dialog';

const STATUSES: RequirementStatus[] = ['compliant', 'non-compliant', 'open', 'recommended', 'unable-to-test'];
const ALL_TYPES = 'All component types';

/**
 * Requirements and benchmarks (ADR 0052): what the threat model says about each item of a catalogue, which controls
 * show it, and where a verified control is still missing. A benchmark can be read per component type.
 */
@Component({
  selector: 'tm-requirements-tab',
  imports: [
    MatButtonModule, MatButtonToggleModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressBarModule,
    MatSelectModule, MatSlideToggleModule, EmptyStateComponent, MessageBarComponent,
  ],
  templateUrl: './requirements-tab.html',
  styleUrls: ['../tm-shared.scss', './requirements-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RequirementsTabComponent {
  readonly v = fv;
  readonly store = inject(ThreatModelStore);
  readonly req = inject(RequirementsStore);
  private readonly dialog = inject(MatDialog);

  readonly statuses = STATUSES;
  readonly humanize = humanize;
  readonly catalog = signal<string>(fv.none);
  readonly status = signal<string>(fv.none);
  readonly gapsOnly = signal(false);
  readonly byType = signal(false);

  readonly selected = computed(() => this.req.catalogs().find(c => c.id === this.catalog()) ?? null);
  readonly benchmark = computed(() => this.selected()?.kind === 'benchmark');

  readonly shown = computed(() => this.req.rows().filter(r =>
    (this.catalog() === fv.none || r.catalogId === this.catalog())
    && (this.status() === fv.none || r.status === this.status())
    && (!this.gapsOnly() || !r.covered)));

  /** One group, or one per component type for a benchmark read that way. */
  readonly groups = computed<{ title: string | null; rows: RequirementMapping[] }[]>(() => {
    const rows = this.shown();
    if (!this.byType() || !this.benchmark()) return [{ title: null, rows }];
    const by = new Map<string, RequirementMapping[]>();
    for (const r of rows) {
      for (const t of r.componentTypes.length ? r.componentTypes : [ALL_TYPES]) {
        by.set(t, [...(by.get(t) ?? []), r]);
      }
    }
    return [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([t, rs]) => ({
      title: t === ALL_TYPES ? t : humanize(t), rows: rs,
    }));
  });

  readonly controlOptions = computed(() => this.store.controls().map(c => ({ id: c.id, label: `${c.displayId} ${c.name}` })));
  readonly summary = computed(() => {
    const rows = this.shown();
    return `${rows.filter(r => r.covered).length} of ${rows.length} covered by a verified control`;
  });
  readonly percent = computed(() => {
    const rows = this.shown();
    return rows.length ? Math.round((rows.filter(r => r.covered).length / rows.length) * 100) : 0;
  });

  private readonly loadWhenRead = effect(() => {
    const id = this.store.model()?.id;
    if (id) untracked(() => void this.req.load(id));
  });

  manage(): void {
    this.dialog.open(CatalogDialogComponent, { width: '44rem', autoFocus: 'first-tabbable' });
  }

  /** The STRIDE categories of an item as words, e.g. "Spoofing, tampering". */
  strideLabel(row: RequirementMapping): string {
    const words = row.strideCategories.map(c => humanize(c).toLowerCase());
    return words.join(', ').replace(/^./, c => c.toUpperCase());
  }

  setStatus(row: RequirementMapping, status: RequirementStatus): void {
    void this.req.set(row, { status });
  }

  setControls(row: RequirementMapping, controlIds: string[]): void {
    void this.req.set(row, { controlIds });
  }

  setNote(row: RequirementMapping, event: Event): void {
    const note = fv.str(event);
    if (note.trim() !== (row.note ?? '')) void this.req.set(row, { note });
  }

  exportCsv(): void {
    download('requirements.csv', csv([
      ['catalogue', 'ref', 'requirement', 'level', 'status', 'covered', 'controls', 'note'],
      ...this.shown().map(r => [
        r.catalogName, r.ref, r.text, r.level ?? '', r.status, r.covered ? 'yes' : 'no',
        r.controlIds.map(id => this.store.controls().find(c => c.id === id)?.displayId ?? id).join(' '), r.note ?? '',
      ]),
    ]), 'text/csv');
  }
}

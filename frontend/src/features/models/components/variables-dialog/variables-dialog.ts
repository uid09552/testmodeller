import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { fv } from '../../../../core/ui/form-events';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { Variable } from '../../../../core/api/api.types';
import {
  draftProblems, emptyPartition, emptyVariable, fromDrafts, PartitionDraft, toDrafts, VARIABLE_TYPES,
  VariableDraft,
} from './variables-draft';

/** What the dialog is opened with. */
export interface VariablesDialogData { variables: Variable[] }

/**
 * The model's variables and their partitions (ADR 0026): the test parameters that boundary and
 * pairwise generation draw data from. Saving replaces the variables of the editor; they are sent
 * with the next save of the model.
 */
@Component({
  selector: 'tm-variables-dialog',
  imports: [
    MatButtonModule, MatCheckboxModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatSelectModule, MessageBarComponent,
  ],
  templateUrl: './variables-dialog.html',
  styleUrl: './variables-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VariablesDialogComponent {
  private readonly ref = inject<MatDialogRef<VariablesDialogComponent, Variable[] | null>>(MatDialogRef);
  private readonly data = inject<VariablesDialogData>(MAT_DIALOG_DATA, { optional: true });

  readonly types = VARIABLE_TYPES;
  readonly drafts = signal<VariableDraft[]>(toDrafts(this.data?.variables ?? []));
  readonly problems = computed(() => draftProblems(this.drafts()));

  private edit(mutate: (d: VariableDraft[]) => void): void {
    const next = this.drafts().map(d => ({ ...d, partitions: d.partitions.map(p => ({ ...p })) }));
    mutate(next);
    this.drafts.set(next);
  }

  private text(e: unknown): string { return fv.str(e); }
  private num(e: unknown): number | null {
    const v = fv.numNul(e);
    return v === null || Number.isNaN(v) ? null : v;
  }

  add(): void { this.edit(d => d.push(emptyVariable())); }
  remove(i: number): void { this.edit(d => d.splice(i, 1)); }
  setName(i: number, e: unknown): void { this.edit(d => { d[i].name = this.text(e); }); }
  setInitial(i: number, e: unknown): void { this.edit(d => { d[i].initial = this.text(e); }); }
  setType(i: number, e: unknown): void {
    const type = fv.str(e) as VariableDraft['type'];
    if (this.types.includes(type)) this.edit(d => { d[i].type = type; d[i].initial = ''; d[i].partitions = []; });
  }
  addPartition(i: number): void { this.edit(d => d[i].partitions.push(emptyPartition())); }
  removePartition(i: number, j: number): void { this.edit(d => d[i].partitions.splice(j, 1)); }
  setPartition<K extends keyof PartitionDraft>(i: number, j: number, key: K, value: PartitionDraft[K]): void {
    this.edit(d => { d[i].partitions[j][key] = value; });
  }
  setPartitionText(i: number, j: number, key: 'name' | 'values', e: unknown): void {
    this.setPartition(i, j, key, this.text(e));
  }
  setPartitionNumber(i: number, j: number, key: 'min' | 'max', e: unknown): void {
    this.setPartition(i, j, key, this.num(e));
  }
  setPartitionValid(i: number, j: number, e: unknown): void {
    this.setPartition(i, j, 'valid', fv.bool(e));
  }

  save(): void {
    if (this.problems().length) return;
    this.ref.close(fromDrafts(this.drafts()));
  }

  cancel(): void { this.ref.close(); }
}

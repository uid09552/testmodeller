import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { IxActiveModal, IxModule } from '@siemens/ix-angular';
import { iconTrashcan } from '@siemens/ix-icons/icons';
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
  imports: [IxModule],
  templateUrl: './variables-dialog.html',
  styleUrl: './variables-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VariablesDialogComponent {
  private readonly modal = inject<IxActiveModal<VariablesDialogData, Variable[] | null>>(IxActiveModal);

  readonly types = VARIABLE_TYPES;
  readonly icons = { trash: iconTrashcan };
  readonly drafts = signal<VariableDraft[]>(toDrafts(this.modal.data?.variables ?? []));
  readonly problems = computed(() => draftProblems(this.drafts()));

  private edit(mutate: (d: VariableDraft[]) => void): void {
    const next = this.drafts().map(d => ({ ...d, partitions: d.partitions.map(p => ({ ...p })) }));
    mutate(next);
    this.drafts.set(next);
  }

  private text(e: Event): string { return String((e as CustomEvent<string>).detail ?? ''); }
  private num(e: Event): number | null {
    const v = (e as CustomEvent<number | string | null>).detail;
    return v === null || v === '' || v === undefined || Number.isNaN(Number(v)) ? null : Number(v);
  }

  add(): void { this.edit(d => d.push(emptyVariable())); }
  remove(i: number): void { this.edit(d => d.splice(i, 1)); }
  setName(i: number, e: Event): void { this.edit(d => { d[i].name = this.text(e); }); }
  setInitial(i: number, e: Event): void { this.edit(d => { d[i].initial = this.text(e); }); }
  setType(i: number, e: Event): void {
    const v = (e as CustomEvent<string | string[]>).detail;
    const type = (Array.isArray(v) ? v[0] : v) as VariableDraft['type'];
    if (this.types.includes(type)) this.edit(d => { d[i].type = type; d[i].initial = ''; d[i].partitions = []; });
  }
  addPartition(i: number): void { this.edit(d => d[i].partitions.push(emptyPartition())); }
  removePartition(i: number, j: number): void { this.edit(d => d[i].partitions.splice(j, 1)); }
  setPartition<K extends keyof PartitionDraft>(i: number, j: number, key: K, value: PartitionDraft[K]): void {
    this.edit(d => { d[i].partitions[j][key] = value; });
  }
  setPartitionText(i: number, j: number, key: 'name' | 'values', e: Event): void {
    this.setPartition(i, j, key, this.text(e));
  }
  setPartitionNumber(i: number, j: number, key: 'min' | 'max', e: Event): void {
    this.setPartition(i, j, key, this.num(e));
  }
  setPartitionValid(i: number, j: number, e: Event): void {
    this.setPartition(i, j, 'valid', Boolean((e as CustomEvent<boolean>).detail));
  }

  save(): void {
    if (this.problems().length) return;
    this.modal.close(fromDrafts(this.drafts()));
  }

  cancel(): void { this.modal.dismiss(null); }
}

import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, signal, viewChildren } from '@angular/core';
import { merge } from 'rxjs';
import { filter } from 'rxjs/operators';
import { MatButtonModule } from '@angular/material/button';
import { ErrorStateMatcher } from '@angular/material/core';
import { MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInput, MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelect, MatSelectModule } from '@angular/material/select';
import { ConfirmService } from '../../../core/ui/confirm';
import { fv } from '../../../core/ui/form-events';
import { MessageBarComponent } from '../../../shared/components/message-bar/message-bar';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { Field, invalidValues, missingRequired, Option, PHASES, toBody } from '../state/dr-config';

/** What the dialog is opened with. `save` stores the body and rejects with the reason. */
export interface DrFormData {
  heading: string;
  action: string;
  fields: Field[];
  /** Current values of an edit; empty for a create. */
  values: Record<string, unknown>;
  /** Options of `ref` fields, by field key. */
  refs: Record<string, Option[]>;
  save: (body: Record<string, unknown>) => Promise<unknown>;
}

interface StepDraft {
  id?: string;
  title: string;
  phase: string;
  instructions: string;
  ownerRole: string;
}

/**
 * One modal for every disaster recovery form (create and edit). The fields come from
 * `state/dr-config.ts`; the server validates again, and its message is shown here.
 */
@Component({
  selector: 'tm-dr-form-dialog',
  imports: [MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatProgressSpinnerModule, MatSelectModule, MessageBarComponent],
  template: `
    <h2 mat-dialog-title>{{ data.heading }}</h2>
    <mat-dialog-content>
      <form class="drf" (submit)="$event.preventDefault(); submit()" (keydown.enter)="enter($event)">
        @for (f of data.fields; track f.key) {
          @switch (f.type) {
            @case ('text') {
              <mat-form-field>
                <mat-label>{{ f.label }}</mat-label>
                <input matInput [required]="!!f.required" [attr.maxlength]="f.max ?? 200" [attr.data-field]="f.key"
                       [errorStateMatcher]="matcher(f.key, f)" [value]="str(f.key)"
                       (input)="set(f.key, fv.str($event))" (blur)="touch(f.key)">
                <mat-error>Enter {{ f.label.toLowerCase() }}.</mat-error>
              </mat-form-field>
            }
            @case ('textarea') {
              <mat-form-field>
                <mat-label>{{ f.label }}</mat-label>
                <textarea matInput rows="3" [attr.maxlength]="f.max ?? 4000" [value]="str(f.key)"
                          (input)="set(f.key, fv.str($event))"></textarea>
              </mat-form-field>
            }
            @case ('number') {
              <mat-form-field>
                <mat-label>{{ f.label }}</mat-label>
                <input matInput type="number" min="0" [attr.data-field]="f.key"
                       [errorStateMatcher]="matcher(f.key, f)" [value]="str(f.key)"
                       (input)="set(f.key, fv.str($event))" (blur)="touch(f.key)">
                <mat-error>{{ problems()[f.key] }}</mat-error>
              </mat-form-field>
            }
            @case ('date') {
              <mat-form-field>
                <mat-label>{{ f.label }}</mat-label>
                <input matInput type="date" [value]="str(f.key)" (input)="set(f.key, fv.str($event))">
              </mat-form-field>
            }
            @case ('select') {
              <mat-form-field>
                <mat-label>{{ f.label }}</mat-label>
                <mat-select [required]="!!f.required" [attr.data-field]="f.key"
                            [errorStateMatcher]="matcher(f.key, f)" [value]="str(f.key)"
                            (selectionChange)="set(f.key, fv.str($event)); touch(f.key)">
                  @for (o of f.options ?? []; track o.value) {
                    <mat-option [value]="o.value">{{ o.label }}</mat-option>
                  }
                </mat-select>
                <mat-error>Choose {{ f.label.toLowerCase() }}.</mat-error>
              </mat-form-field>
            }
            @case ('ref') {
              <mat-form-field>
                <mat-label>{{ f.label }}</mat-label>
                <mat-select [value]="str(f.key)" (selectionChange)="set(f.key, fv.str($event))">
                  <mat-option value="">None</mat-option>
                  @for (o of data.refs[f.key]; track o.value) {
                    <mat-option [value]="o.value">{{ o.label }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
            }
            @case ('refs') {
              <mat-form-field>
                <mat-label>{{ f.label }}</mat-label>
                <mat-select multiple [value]="list(f.key)" (selectionChange)="setList(f.key, $event.value)">
                  @for (o of data.refs[f.key]; track o.value) {
                    <mat-option [value]="o.value">{{ o.label }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
            }
            @case ('bool') {
              <mat-form-field>
                <mat-label>{{ f.label }}</mat-label>
                <mat-select [value]="str(f.key)" (selectionChange)="set(f.key, fv.str($event))">
                  <mat-option value="true">Yes</mat-option>
                  <mat-option value="false">No</mat-option>
                </mat-select>
              </mat-form-field>
            }
            @case ('steps') {
              <fieldset class="drf__steps">
                <legend class="tm-h6">{{ f.label }}</legend>
                @for (s of steps(); track $index; let i = $index) {
                  <div class="drf__step" role="group" [attr.aria-label]="'Step ' + (i + 1)">
                    <mat-form-field>
                      <mat-label>Step {{ i + 1 }} title (required)</mat-label>
                      <input matInput [attr.maxlength]="200" [attr.data-field]="'step-' + i"
                             [errorStateMatcher]="stepMatcher(i)" [value]="s.title"
                             (input)="patch(i, 'title', fv.str($event))" (blur)="touch('step-' + i)">
                      <mat-error>Enter a title for step {{ i + 1 }}.</mat-error>
                    </mat-form-field>
                    <mat-form-field>
                      <mat-label>Phase</mat-label>
                      <mat-select [value]="s.phase" (selectionChange)="patch(i, 'phase', fv.str($event))">
                        @for (p of phases; track p.value) {
                          <mat-option [value]="p.value">{{ p.label }}</mat-option>
                        }
                      </mat-select>
                    </mat-form-field>
                    <mat-form-field>
                      <mat-label>Role</mat-label>
                      <input matInput [attr.maxlength]="200" [value]="s.ownerRole"
                             (input)="patch(i, 'ownerRole', fv.str($event))">
                    </mat-form-field>
                    <mat-form-field>
                      <mat-label>Instructions</mat-label>
                      <textarea matInput rows="2" [attr.maxlength]="4000" [value]="s.instructions"
                                (input)="patch(i, 'instructions', fv.str($event))"></textarea>
                    </mat-form-field>
                    <div class="drf__step-actions">
                      <button matIconButton type="button" [disabled]="i === 0"
                              [attr.aria-label]="'Move step ' + (i + 1) + ' up'" (click)="move(i, -1)">
                        <mat-icon>arrow_upward</mat-icon>
                      </button>
                      <button matIconButton type="button" [disabled]="i === steps().length - 1"
                              [attr.aria-label]="'Move step ' + (i + 1) + ' down'" (click)="move(i, 1)">
                        <mat-icon>arrow_downward</mat-icon>
                      </button>
                      <button matIconButton type="button" [attr.aria-label]="'Remove step ' + (i + 1)"
                              (click)="remove(i)">
                        <mat-icon>delete</mat-icon>
                      </button>
                    </div>
                  </div>
                }
                <div>
                  <button matButton="outlined" type="button" [disabled]="steps().length >= 200" (click)="add()">
                    <mat-icon>add</mat-icon>Add step
                  </button>
                </div>
              </fieldset>
            }
          }
        }
        @if (error(); as err) {
          <tm-message-bar type="danger" role="alert">{{ err }}</tm-message-bar>
        }
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton="outlined" type="button" (click)="cancel()">Cancel</button>
      <button matButton="filled" type="button" [disabled]="busy()" [attr.aria-busy]="busy()" (click)="submit()">
        @if (busy()) { <mat-spinner diameter="16" aria-label="Saving" /> }
        {{ data.action }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .drf { display: flex; flex-direction: column; gap: var(--tm-space-40); }
    .drf__steps { display: flex; flex-direction: column; gap: var(--tm-space-40);
      border: var(--tm-border-default) solid var(--mat-sys-outline-variant);
      padding: var(--tm-space-40) var(--tm-space-40); }
    .drf__step { display: flex; flex-direction: column; gap: var(--tm-space-20);
      padding-bottom: var(--tm-space-40);
      border-bottom: var(--tm-border-default) solid var(--mat-sys-outline-variant); }
    .drf__step-actions { display: flex; gap: var(--tm-space-20); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrFormDialogComponent {
  private readonly ref = inject<MatDialogRef<DrFormDialogComponent, boolean>>(MatDialogRef);
  readonly data = inject<DrFormData>(MAT_DIALOG_DATA);
  readonly phases = PHASES;
  readonly fv = fv;

  constructor() {
    // The dialog does not close by itself, so a runbook with 200 typed steps survives a slip of the mouse.
    this.ref.disableClose = true;
    merge(this.ref.backdropClick?.() ?? [], this.ref.keydownEvents?.().pipe(filter(e => e.key === 'Escape')) ?? [])
      .subscribe(() => void this.cancel());
  }

  private readonly values = signal<Record<string, unknown>>({ ...this.data.values });
  readonly steps = signal<StepDraft[]>(this.initialSteps());
  private readonly confirmer = inject(ConfirmService);
  /** The form as it was opened, to tell whether anything was typed. */
  private readonly opened = JSON.stringify({ v: this.values(), s: this.steps() });
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);
  /** Fields the user has left; they show their error. After a failed submit all of them do. */
  readonly touched = signal<ReadonlySet<string>>(new Set());
  readonly submitted = signal(false);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly inputs = viewChildren(MatInput);
  private readonly selects = viewChildren(MatSelect);

  private initialSteps(): StepDraft[] {
    const raw = this.data.values['steps'];
    if (!Array.isArray(raw)) return [];
    return raw.map((s: Partial<StepDraft>) => ({
      id: s.id, title: s.title ?? '', phase: s.phase ?? 'recovery',
      instructions: s.instructions ?? '', ownerRole: s.ownerRole ?? '',
    }));
  }

  str(key: string): string {
    const v = this.values()[key];
    return v === undefined || v === null ? '' : String(v);
  }

  list(key: string): string[] {
    const v = this.values()[key];
    return Array.isArray(v) ? (v as string[]) : [];
  }

  setList(key: string, v: unknown): void {
    this.values.update(all => ({ ...all, [key]: Array.isArray(v) ? v : v ? [v] : [] }));
  }

  /**
   * Fields without a form control never re-check their error state on their own (Material does it
   * for controls only), so ask each one to evaluate its matcher again after a change.
   */
  private refreshErrors(): void {
    for (const c of this.inputs()) c.updateErrorState();
    for (const c of this.selects()) c.updateErrorState();
  }

  set(key: string, value: string): void {
    this.values.update(v => ({ ...v, [key]: value }));
    this.refreshErrors();
  }

  patch(i: number, key: keyof StepDraft, value: string): void {
    this.steps.update(all => all.map((s, n) => (n === i ? { ...s, [key]: value } : s)));
    this.refreshErrors();
  }

  add(): void {
    this.steps.update(all => [...all, { title: '', phase: 'recovery', instructions: '', ownerRole: '' }]);
    this.focusField(`step-${this.steps().length - 1}`);
  }

  remove(i: number): void {
    this.steps.update(all => all.filter((_, n) => n !== i));
    // Focus stays in the list: the step that took its place, or the one before it.
    const next = Math.min(i, this.steps().length - 1);
    if (next >= 0) this.focusField(`step-${next}`);
  }

  private focusField(key: string): void {
    setTimeout(() => {
      (this.host.nativeElement as HTMLElement).querySelector<HTMLElement>(`[data-field="${key}"]`)?.focus();
    });
  }

  move(i: number, by: number): void {
    this.steps.update(all => {
      const next = [...all];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });
  }

  touch(key: string): void {
    this.touched.update(t => new Set(t).add(key));
    this.refreshErrors();
  }

  /** Wrong values of number fields, by key; shown once the field was left or after a submit. */
  readonly problems = computed(() => invalidValues(this.data.fields, this.values()));

  /** A required field shows its error once it was left, or after a failed submit. */
  isInvalid(f: Field): boolean {
    const empty = (!!f.required && String(this.values()[f.key] ?? '').trim() === '') || !!this.problems()[f.key];
    return empty && (this.submitted() || this.touched().has(f.key));
  }

  private readonly matchers = new Map<string, ErrorStateMatcher>();

  /** Shows the error of a field (no form control) once it was left or after a failed submit. */
  matcher(key: string, f: Field): ErrorStateMatcher {
    let m = this.matchers.get(key);
    if (!m) {
      m = { isErrorState: () => this.isInvalid(f) };
      this.matchers.set(key, m);
    }
    return m;
  }

  stepMatcher(i: number): ErrorStateMatcher {
    const key = `step-${i}`;
    let m = this.matchers.get(key);
    if (!m) {
      m = { isErrorState: () => (this.submitted() || this.touched().has(key)) && !this.steps()[i]?.title.trim() };
      this.matchers.set(key, m);
    }
    return m;
  }

  /** Enter in a single-line field submits; in a textarea it is a new line. */
  enter(e: Event): void {
    const t = e.target as HTMLElement | null;
    if (t?.tagName === 'TEXTAREA' || t?.tagName === 'BUTTON') return;
    e.preventDefault();
    void this.submit();
  }

  private focusFirstInvalid(): void {
    setTimeout(() => {
      (this.host.nativeElement as HTMLElement).querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    });
  }

  async submit(): Promise<void> {
    if (this.busy()) return;
    const values = { ...this.values(), steps: this.steps() };
    const missing = missingRequired(this.data.fields, values);
    this.submitted.set(true);
    this.refreshErrors();
    if (missing.length) {
      this.error.set(`Fill in the required ${missing.length === 1 ? 'field' : 'fields'}: ${missing.join(', ')}.`);
      this.focusFirstInvalid();
      return;
    }
    const bad = Object.values(this.problems());
    if (bad.length) {
      this.error.set(bad[0]);
      this.focusFirstInvalid();
      return;
    }
    const empty = this.steps().findIndex(s => s.title.trim() === '');
    if (empty >= 0) {
      this.error.set(`Step ${empty + 1} needs a title.`);
      this.focusFirstInvalid();
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const body = toBody(this.data.fields, values);
      if (!this.data.fields.some(f => f.type === 'steps')) delete body['steps'];
      await this.data.save(body);
      this.ref.close(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  /** Cancel, Escape and a click outside: a changed form asks before it is thrown away. */
  async cancel(): Promise<void> {
    const dirty = JSON.stringify({ v: this.values(), s: this.steps() }) !== this.opened;
    if (dirty && !(await this.confirmer.ask('Discard changes?', 'What you typed has not been saved.', 'Discard'))) return;
    this.ref.close();
  }
}

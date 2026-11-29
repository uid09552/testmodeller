import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, signal } from '@angular/core';
import { IxActiveModal, IxModule } from '@siemens/ix-angular';
import { iconArrowDown, iconArrowUp, iconPlus, iconTrashcan } from '@siemens/ix-icons/icons';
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

const text = (e: Event): string => String((e as CustomEvent<string>).detail ?? '');
const choice = (e: Event): string => {
  const v = (e as CustomEvent<string | string[]>).detail;
  return String(Array.isArray(v) ? (v[0] ?? '') : (v ?? ''));
};

/**
 * One modal for every disaster recovery form (create and edit). The fields come from
 * `state/dr-config.ts`; the server validates again, and its message is shown here.
 */
@Component({
  selector: 'tm-dr-form-dialog',
  imports: [IxModule],
  template: `
    <ix-modal-header>{{ data.heading }}</ix-modal-header>
    <ix-modal-content>
      <form class="drf" (submit)="$event.preventDefault(); submit()" (keydown.enter)="enter($event)">
        @for (f of data.fields; track f.key) {
          @switch (f.type) {
            @case ('text') {
              <ix-input [label]="f.label" [required]="!!f.required" [maxLength]="f.max ?? 200"
                        [invalidText]="'Enter ' + f.label.toLowerCase() + '.'"
                        [attr.data-field]="f.key" [attr.invalid]="isInvalid(f) ? '' : null"
                        [value]="str(f.key)" (valueChange)="set(f.key, text($event))"
                        (focusout)="touch(f.key)" />
            }
            @case ('textarea') {
              <ix-textarea [label]="f.label" [maxLength]="f.max ?? 4000" textareaRows="3" textareaWidth="100%"
                           [value]="str(f.key)" (valueChange)="set(f.key, text($event))" />
            }
            @case ('number') {
              <ix-number-input [label]="f.label" [min]="0" [value]="str(f.key)"
                               [attr.data-field]="f.key" [invalidText]="problems()[f.key]"
                               [attr.invalid]="isInvalid(f) ? '' : null"
                               (valueChange)="set(f.key, text($event))" (focusout)="touch(f.key)" />
            }
            @case ('date') {
              <ix-date-input [label]="f.label" format="yyyy-LL-dd" [value]="str(f.key)"
                             (valueChange)="set(f.key, text($event))" />
            }
            @case ('select') {
              <ix-select [label]="f.label" [required]="!!f.required" [value]="str(f.key)"
                         [invalidText]="'Choose ' + f.label.toLowerCase() + '.'"
                         [attr.data-field]="f.key" [attr.invalid]="isInvalid(f) ? '' : null"
                         (valueChange)="set(f.key, choice($event)); touch(f.key)">
                @for (o of f.options ?? []; track o.value) {
                  <ix-select-item [value]="o.value" [label]="o.label" />
                }
              </ix-select>
            }
            @case ('ref') {
              <ix-select [label]="f.label" [value]="str(f.key)"
                         (valueChange)="set(f.key, choice($event))">
                <ix-select-item value="" label="None" />
                @for (o of data.refs[f.key]; track o.value) {
                  <ix-select-item [value]="o.value" [label]="o.label" />
                }
              </ix-select>
            }
            @case ('refs') {
              <ix-select mode="multiple" [label]="f.label" [value]="list(f.key)"
                         (valueChange)="setList(f.key, $event)">
                @for (o of data.refs[f.key]; track o.value) {
                  <ix-select-item [value]="o.value" [label]="o.label" />
                }
              </ix-select>
            }
            @case ('bool') {
              <ix-select [label]="f.label" [value]="str(f.key)"
                         (valueChange)="set(f.key, choice($event))">
                <ix-select-item value="true" label="Yes" />
                <ix-select-item value="false" label="No" />
              </ix-select>
            }
            @case ('steps') {
              <fieldset class="drf__steps">
                <legend class="typography-h6">{{ f.label }}</legend>
                @for (s of steps(); track $index; let i = $index) {
                  <div class="drf__step" role="group" [attr.aria-label]="'Step ' + (i + 1)">
                    <ix-input [label]="'Step ' + (i + 1) + ' title (required)'" [maxLength]="200"
                              [attr.data-field]="'step-' + i" [invalidText]="'Enter a title for step ' + (i + 1) + '.'"
                              [attr.invalid]="(submitted() || touched().has('step-' + i)) && !s.title.trim() ? '' : null"
                              [value]="s.title" (valueChange)="patch(i, 'title', text($event))"
                              (focusout)="touch('step-' + i)" />
                    <ix-select label="Phase" [value]="s.phase"
                               (valueChange)="patch(i, 'phase', choice($event))">
                      @for (p of phases; track p.value) {
                        <ix-select-item [value]="p.value" [label]="p.label" />
                      }
                    </ix-select>
                    <ix-input label="Role" [maxLength]="200" [value]="s.ownerRole"
                              (valueChange)="patch(i, 'ownerRole', text($event))" />
                    <ix-textarea label="Instructions" [maxLength]="4000" textareaRows="2" textareaWidth="100%"
                                 [value]="s.instructions"
                                 (valueChange)="patch(i, 'instructions', text($event))" />
                    <div class="drf__step-actions">
                      <ix-icon-button [icon]="up" variant="tertiary" size="16"
                                      [disabled]="i === 0" [attr.aria-label]="'Move step ' + (i + 1) + ' up'"
                                      (click)="move(i, -1)" />
                      <ix-icon-button [icon]="down" variant="tertiary" size="16"
                                      [disabled]="i === steps().length - 1"
                                      [attr.aria-label]="'Move step ' + (i + 1) + ' down'"
                                      (click)="move(i, 1)" />
                      <ix-icon-button [icon]="trash" variant="danger-tertiary" size="16"
                                      [attr.aria-label]="'Remove step ' + (i + 1)"
                                      (click)="remove(i)" />
                    </div>
                  </div>
                }
                <ix-button variant="secondary" [icon]="plus" [disabled]="steps().length >= 200"
                           (click)="add()">Add step</ix-button>
              </fieldset>
            }
          }
        }
        @if (error(); as err) {
          <ix-message-bar type="danger" [persistent]="true" role="alert">{{ err }}</ix-message-bar>
        }
      </form>
    </ix-modal-content>
    <ix-modal-footer>
      <ix-button variant="secondary" (click)="cancel()">Cancel</ix-button>
      <ix-button variant="primary" [loading]="busy()" (click)="submit()">{{ data.action }}</ix-button>
    </ix-modal-footer>
  `,
  styles: `
    .drf { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-40); }
    .drf__steps { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-40);
      border: var(--si-sys-sizing-border-width-default) solid var(--si-sys-color-border-4);
      padding: var(--si-sys-sizing-spacing-y-40) var(--si-sys-sizing-spacing-x-40); }
    .drf__step { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-20);
      padding-bottom: var(--si-sys-sizing-spacing-y-40);
      border-bottom: var(--si-sys-sizing-border-width-default) solid var(--si-sys-color-border-4); }
    .drf ix-textarea { width: 100%; }
    .drf__step-actions { display: flex; gap: var(--si-sys-sizing-spacing-x-20); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrFormDialogComponent {
  private readonly modal = inject<IxActiveModal<DrFormData, boolean>>(IxActiveModal);
  readonly data = this.modal.data!;
  readonly phases = PHASES;
  readonly up = iconArrowUp;
  readonly down = iconArrowDown;
  readonly trash = iconTrashcan;
  readonly plus = iconPlus;
  readonly text = text;
  readonly choice = choice;

  private readonly values = signal<Record<string, unknown>>({ ...this.data.values });
  readonly steps = signal<StepDraft[]>(this.initialSteps());
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);
  /** Fields the user has left; they show their error. After a failed submit all of them do. */
  readonly touched = signal<ReadonlySet<string>>(new Set());
  readonly submitted = signal(false);
  private readonly host = inject(ElementRef<HTMLElement>);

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

  setList(key: string, e: Event): void {
    const v = (e as CustomEvent<string | string[]>).detail;
    this.values.update(all => ({ ...all, [key]: Array.isArray(v) ? v : v ? [v] : [] }));
  }

  set(key: string, value: string): void {
    this.values.update(v => ({ ...v, [key]: value }));
  }

  patch(i: number, key: keyof StepDraft, value: string): void {
    this.steps.update(all => all.map((s, n) => (n === i ? { ...s, [key]: value } : s)));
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
      const el = (this.host.nativeElement as HTMLElement).querySelector(`[data-field="${key}"]`) as
        (HTMLElement & { getNativeInputElement?: () => Promise<HTMLElement> }) | null;
      if (el?.getNativeInputElement) void el.getNativeInputElement().then(i => i.focus());
      else el?.focus();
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
  }

  /** Wrong values of number fields, by key; shown once the field was left or after a submit. */
  readonly problems = computed(() => invalidValues(this.data.fields, this.values()));

  /** A required field shows its error once it was left, or after a failed submit. */
  isInvalid(f: Field): boolean {
    const empty = (!!f.required && String(this.values()[f.key] ?? '').trim() === '') || !!this.problems()[f.key];
    return empty && (this.submitted() || this.touched().has(f.key));
  }

  /** Enter in a single-line field submits; in a textarea it is a new line. */
  enter(e: Event): void {
    const t = e.target as HTMLElement | null;
    if (t?.tagName === 'IX-TEXTAREA' || t?.tagName === 'TEXTAREA' || t?.tagName === 'IX-BUTTON') return;
    e.preventDefault();
    void this.submit();
  }

  private focusFirstInvalid(): void {
    setTimeout(() => {
      const el = (this.host.nativeElement as HTMLElement).querySelector('[invalid]') as
        (HTMLElement & { getNativeInputElement?: () => Promise<HTMLElement> }) | null;
      if (!el) return;
      if (el.getNativeInputElement) void el.getNativeInputElement().then(i => i.focus());
      else el.focus();
    });
  }

  async submit(): Promise<void> {
    if (this.busy()) return;
    const values = { ...this.values(), steps: this.steps() };
    const missing = missingRequired(this.data.fields, values);
    this.submitted.set(true);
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
      this.modal.close(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  cancel(): void {
    this.modal.dismiss(false);
  }
}

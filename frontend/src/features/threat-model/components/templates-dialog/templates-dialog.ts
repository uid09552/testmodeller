import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { LinkedSummary, ThreatModelApi, ThreatModelTemplate } from '../../../../core/api/threat-model-api';
import { ConfirmService } from '../../../../core/ui/confirm';
import { fv } from '../../../../core/ui/form-events';
import { ToastService } from '../../../../core/ui/toast';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';

/**
 * Templates and linked threat models (ADR 0058): save this model's architecture and controls as a template, add a
 * template to this model, and see the open threats of the models its components link.
 */
@Component({
  selector: 'tm-templates-dialog',
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MessageBarComponent],
  template: `
    <h2 mat-dialog-title>Templates and linked models</h2>
    <mat-dialog-content>
      @if (error(); as err) { <tm-message-bar type="danger" role="alert">{{ err }}</tm-message-bar> }
      <p class="tm-body-sm muted">
        A template keeps zones, components, flows and controls, never threats or ratings. Using one adds them to this model; controls start as planned.
      </p>
      <h3 class="tm-h6">Templates</h3>
      @if (templates().length === 0) {
        <p class="tm-body muted">No templates yet.</p>
      }
      <ul class="list tm-body">
        @for (t of templates(); track t.id) {
          <li>
            <span>{{ t.name }} <span class="tm-body-sm muted">{{ t.components }} components, {{ t.flows }} flows, {{ t.controls }} controls</span></span>
            <span class="actions">
              <button type="button" matButton [disabled]="busy()" (click)="use(t)">Use in this model</button>
              <button type="button" matIconButton [attr.aria-label]="'Delete template ' + t.name" (click)="remove(t)"><mat-icon>delete</mat-icon></button>
            </span>
          </li>
        }
      </ul>
      <div class="row-fields">
        <mat-form-field>
          <mat-label>Template name</mat-label>
          <input matInput [value]="name()" (input)="name.set(fv.str($event))">
        </mat-form-field>
        <button type="button" matButton="filled" [disabled]="!name().trim() || busy()" [attr.aria-busy]="busy()" (click)="save()">Save this model as template</button>
      </div>

      <h3 class="tm-h6">Linked threat models</h3>
      @if (linked().length === 0) {
        <p class="tm-body muted">No component links another threat model. Add a component of type "Linked threat model".</p>
      }
      <ul class="list tm-body">
        @for (l of linked(); track l.componentId) {
          <li>
            <span>{{ l.name }}
              <span class="tm-body-sm muted">{{ openCount(l) }} open threats{{ levels(l) }}</span>
            </span>
            @if (l.changedSinceLinked) {
              <span class="tm-body-sm warn"><mat-icon aria-hidden="true">warning</mat-icon>Changed since you last saved the link</span>
            }
          </li>
        }
      </ul>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button type="button" matButton mat-dialog-close>Close</button>
    </mat-dialog-actions>
  `,
  styles: `
    .row-fields { display: flex; flex-wrap: wrap; gap: var(--tm-space-40); align-items: center; }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .list { list-style: none; margin: 0; padding: 0; max-height: var(--tm-size-200); overflow-y: auto; }
    .list li { display: flex; align-items: center; justify-content: space-between; gap: var(--tm-space-40); }
    .actions { display: flex; align-items: center; gap: var(--tm-space-20); }
    .warn { display: flex; align-items: center; gap: var(--tm-space-20); color: var(--tm-warning); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TemplatesDialogComponent implements OnInit {
  readonly fv = fv;
  private readonly api = inject(ThreatModelApi);
  private readonly store = inject(ThreatModelStore);
  private readonly confirmer = inject(ConfirmService);
  private readonly toasts = inject(ToastService);

  readonly templates = signal<ThreatModelTemplate[]>([]);
  readonly linked = signal<LinkedSummary[]>([]);
  readonly name = signal('');
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);

  async ngOnInit(): Promise<void> {
    await this.run(async () => {
      this.templates.set(await this.api.templates());
      const id = this.store.id();
      if (id) this.linked.set(await this.api.linkedSummaries(id));
    });
  }

  openCount(l: LinkedSummary): number {
    return Object.values(l.openByLevel).reduce((a, b) => a + b, 0);
  }

  levels(l: LinkedSummary): string {
    const parts = Object.entries(l.openByLevel).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`);
    return parts.length ? ` (${parts.join(', ')})` : '';
  }

  async save(): Promise<void> {
    const id = this.store.id();
    if (!id) return;
    await this.run(async () => {
      await this.api.saveTemplate({ name: this.name().trim(), threatModelId: id });
      this.name.set('');
      this.templates.set(await this.api.templates());
      this.toasts.show({ message: 'Template saved.', type: 'success' });
    });
  }

  async use(t: ThreatModelTemplate): Promise<void> {
    await this.run(async () => {
      const r = await this.store.useTemplate(t.id);
      this.toasts.show({ message: `Added ${r.zones} zones, ${r.components} components, ${r.flows} flows and ${r.controls} controls.`, type: 'success' });
    });
  }

  async remove(t: ThreatModelTemplate): Promise<void> {
    if (!await this.confirmer.danger('Delete template', `Delete "${t.name}"? Threat models made from it stay as they are.`)) return;
    await this.run(async () => {
      await this.api.deleteTemplate(t.id);
      this.templates.set(await this.api.templates());
    });
  }

  private async run(op: () => Promise<unknown>): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    try { await op(); } catch (e) { this.error.set(errorMessage(e)); } finally { this.busy.set(false); }
  }
}

import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { ArchitectureImport, DriftReport, ThreatModelApi } from '../../../../core/api/threat-model-api';
import { fv } from '../../../../core/ui/form-events';
import { ToastService } from '../../../../core/ui/toast';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';

type Format = 'tm7' | 'json' | 'csv' | 'terraform' | 'cloudformation' | 'bicep';

/**
 * Import an architecture (ADR 0056): read a `.tm7` file, a JSON list or a CSV list into a proposal, review it, drop what
 * you do not want, and only then create it.
 */
@Component({
  selector: 'tm-import-dialog',
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, MessageBarComponent],
  template: `
    <h2 mat-dialog-title>Import architecture</h2>
    <mat-dialog-content>
      @if (error(); as err) { <tm-message-bar type="danger" role="alert">{{ err }}</tm-message-bar> }
      <p class="tm-body-sm muted">
        Read a Microsoft Threat Modeling Tool file (.tm7), a JSON or CSV list, or infrastructure code (Terraform, CloudFormation, Bicep). You see what would be created first; nothing is saved until you create it.
      </p>
      <div class="row-fields">
        <mat-form-field>
          <mat-label>Format</mat-label>
          <mat-select [value]="format()" (selectionChange)="format.set($event.value); proposal.set(null)">
            <mat-option value="tm7">Microsoft TMT (.tm7)</mat-option>
            <mat-option value="json">JSON list</mat-option>
            <mat-option value="csv">CSV list</mat-option>
            <mat-option value="terraform">Terraform (.tf)</mat-option>
            <mat-option value="cloudformation">CloudFormation (JSON or YAML)</mat-option>
            <mat-option value="bicep">Bicep (.bicep)</mat-option>
          </mat-select>
        </mat-form-field>
        <input #file type="file" hidden [accept]="accept()" (change)="read($event)">
        <button type="button" matButton (click)="file.click()"><mat-icon>upload_file</mat-icon>Choose a file</button>
      </div>
      <mat-form-field class="wide">
        <mat-label>Content</mat-label>
        <textarea matInput rows="5" [value]="content()" (input)="content.set(fv.str($event)); proposal.set(null)"></textarea>
      </mat-form-field>
      <div class="row-fields">
        <button type="button" matButton="outlined" [disabled]="!content().trim() || busy()" [attr.aria-busy]="busy()" (click)="preview()">Preview</button>
        <button type="button" matButton [disabled]="!content().trim() || busy()" (click)="compare()">Compare with the model</button>
      </div>
      @if (drift(); as d) {
        <h3 class="tm-h6">Drift</h3>
        <p class="tm-body" role="status">{{ d.added }} added, {{ d.removed }} removed, {{ d.changed }} changed compared with the model. Nothing was changed.</p>
        <ul class="list tm-body">
          @for (f of d.findings; track f.kind + f.name + f.change) {
            <li><span><strong>{{ f.change }}</strong> {{ f.kind }} {{ f.name }} <span class="tm-body-sm muted">{{ f.detail }}</span></span></li>
          }
        </ul>
      }

      @if (proposal(); as p) {
        <h3 class="tm-h6">Proposal</h3>
        <p class="tm-body" role="status">{{ p.zones?.length ?? 0 }} zones, {{ p.components?.length ?? 0 }} components, {{ p.flows?.length ?? 0 }} flows</p>
        @for (w of warnings(); track w) {
          <p class="tm-body-sm warn"><mat-icon aria-hidden="true">warning</mat-icon>{{ w }}</p>
        }
        <ul class="list tm-body">
          @for (c of p.components ?? []; track c.name) {
            <li>
              <span>{{ c.name }} <span class="tm-body-sm muted">{{ c.type }}{{ c.zone ? ' in ' + c.zone : '' }}</span></span>
              <button type="button" matIconButton [attr.aria-label]="'Leave out ' + c.name" (click)="drop(c.name)"><mat-icon>close</mat-icon></button>
            </li>
          }
        </ul>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button type="button" matButton mat-dialog-close>Cancel</button>
      <button type="button" matButton="filled" [disabled]="!canCreate() || busy()" (click)="create()">Create from proposal</button>
    </mat-dialog-actions>
  `,
  styles: `
    .row-fields { display: flex; flex-wrap: wrap; gap: var(--tm-space-40); align-items: center; }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .wide { width: 100%; }
    .list { list-style: none; margin: 0; padding: 0; max-height: var(--tm-size-200); overflow-y: auto; }
    .list li { display: flex; align-items: center; justify-content: space-between; gap: var(--tm-space-40); }
    .warn { display: flex; align-items: center; gap: var(--tm-space-20); color: var(--tm-warning); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportDialogComponent {
  readonly fv = fv;
  private readonly api = inject(ThreatModelApi);
  private readonly store = inject(ThreatModelStore);
  private readonly toasts = inject(ToastService);
  private readonly ref = inject(MatDialogRef<ImportDialogComponent>);

  readonly format = signal<Format>('csv');
  private static readonly ACCEPT: Record<Format, string> = {
    tm7: '.tm7,.xml', csv: '.csv,text/csv', json: '.json,application/json', terraform: '.tf',
    cloudformation: '.json,.yaml,.yml,.template', bicep: '.bicep',
  };
  readonly accept = computed(() => ImportDialogComponent.ACCEPT[this.format()]);
  readonly content = signal('');
  readonly proposal = signal<ArchitectureImport | null>(null);
  readonly warnings = signal<string[]>([]);
  readonly drift = signal<DriftReport | null>(null);
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);
  readonly canCreate = computed(() => {
    const p = this.proposal();
    return !!p && ((p.components?.length ?? 0) + (p.zones?.length ?? 0)) > 0;
  });

  async read(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    this.content.set(await file.text());
    this.proposal.set(null);
  }

  async preview(): Promise<void> {
    const id = this.store.model()?.id;
    if (!id) return;
    await this.run(async () => {
      const r = await this.api.importPreview(id, { format: this.format(), content: this.content() });
      this.proposal.set(r.proposal);
      this.warnings.set(r.warnings);
    });
  }

  async compare(): Promise<void> {
    const id = this.store.model()?.id;
    if (!id) return;
    await this.run(async () => this.drift.set(await this.api.driftCompare(id, { format: this.format(), content: this.content() })));
  }

  /** Leaves a component out, with the flows that touch it. */
  drop(name: string): void {
    this.proposal.update(p => p && ({
      ...p,
      components: (p.components ?? []).filter(c => c.name !== name),
      flows: (p.flows ?? []).filter(f => f.source !== name && f.target !== name),
    }));
  }

  async create(): Promise<void> {
    const p = this.proposal();
    if (!p) return;
    await this.run(async () => {
      const r = await this.store.importArchitecture(p);
      this.toasts.show({ message: `Created ${r.zones} zones, ${r.components} components and ${r.flows} flows.`, type: 'success' });
      this.ref.close(true);
    });
  }

  private async run(op: () => Promise<unknown>): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    try { await op(); } catch (e) { this.error.set(errorMessage(e)); } finally { this.busy.set(false); }
  }
}

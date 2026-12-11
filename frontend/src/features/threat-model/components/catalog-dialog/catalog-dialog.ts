import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { ConfirmService } from '../../../../core/ui/confirm';
import { fv } from '../../../../core/ui/form-events';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { errorMessage } from '../../state/threat-model.store';
import { RequirementsStore } from '../../state/requirements.store';

/** Catalogues of the tenant (ADR 0052): add a starter set, import CSV into a new or an existing catalogue, delete. */
@Component({
  selector: 'tm-catalog-dialog',
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, MessageBarComponent],
  template: `
    <h2 mat-dialog-title>Requirement catalogues</h2>
    <mat-dialog-content>
      @if (error(); as err) { <tm-message-bar type="danger" role="alert">{{ err }}</tm-message-bar> }

      <h3 class="tm-h6">Your catalogues</h3>
      @if (req.catalogs().length === 0) {
        <p class="tm-body-sm">None yet.</p>
      } @else {
        <ul class="list tm-body">
          @for (c of req.catalogs(); track c.id) {
            <li>
              <span>{{ c.name }} <span class="tm-body-sm muted">({{ c.kind === 'benchmark' ? 'benchmark' : 'requirements' }}, {{ c.itemCount }} items)</span></span>
              <button type="button" matIconButton [attr.aria-label]="'Delete ' + c.name" (click)="remove(c.id, c.name)">
                <mat-icon>delete</mat-icon>
              </button>
            </li>
          }
        </ul>
      }

      <h3 class="tm-h6">Add a starter set</h3>
      <p class="tm-body-sm muted">Short summaries for planning. Check the official publication before you claim compliance.</p>
      <div class="row-fields">
        <mat-form-field>
          <mat-label>Starter set</mat-label>
          <mat-select [value]="starter()" (selectionChange)="starter.set($event.value)">
            <mat-option value="owasp-asvs">OWASP ASVS (chapters)</mat-option>
            <mat-option value="pci-dss">PCI DSS (principal requirements)</mat-option>
            <mat-option value="iso-27001">ISO/IEC 27001 Annex A (control groups)</mat-option>
            <mat-option value="iec-62443">IEC 62443 (foundational requirements)</mat-option>
            <mat-option value="owasp-top10">OWASP Top 10 (categories)</mat-option>
          </mat-select>
        </mat-form-field>
        <button type="button" matButton="outlined" [disabled]="starter() === fv.none" (click)="addStarter()">Add starter set</button>
      </div>

      <h3 class="tm-h6">Import CSV</h3>
      <p class="tm-body-sm muted">
        Columns: <span class="tm-code-sm">ref,text,level,componentTypes</span>. Level is 1 or 2; component types are separated by
        semicolons. Items with a known ref are updated.
      </p>
      <div class="row-fields">
        <mat-form-field>
          <mat-label>Into</mat-label>
          <mat-select [value]="target()" (selectionChange)="target.set($event.value)">
            <mat-option [value]="fv.none">A new catalogue</mat-option>
            @for (c of req.catalogs(); track c.id) { <mat-option [value]="c.id">{{ c.name }}</mat-option> }
          </mat-select>
        </mat-form-field>
        @if (target() === fv.none) {
          <mat-form-field>
            <mat-label>Name</mat-label>
            <input matInput [value]="name()" (input)="name.set(fv.str($event))">
          </mat-form-field>
          <mat-form-field>
            <mat-label>Kind</mat-label>
            <mat-select [value]="kind()" (selectionChange)="kind.set($event.value)">
              <mat-option value="requirements">Requirements</mat-option>
              <mat-option value="benchmark">Benchmark (for example CIS)</mat-option>
            </mat-select>
          </mat-form-field>
        }
      </div>
      <input #file type="file" accept=".csv,text/csv" hidden (change)="read($event)">
      <button type="button" matButton (click)="file.click()"><mat-icon>upload_file</mat-icon>Choose a CSV file</button>
      <mat-form-field class="wide">
        <mat-label>CSV text</mat-label>
        <textarea matInput rows="5" [value]="text()" (input)="text.set(fv.str($event))"></textarea>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button type="button" matButton="outlined" [disabled]="!text().trim()" (click)="importCsv()">Import</button>
      <button type="button" matButton="filled" mat-dialog-close>Done</button>
    </mat-dialog-actions>
  `,
  styles: `
    .list { list-style: none; margin: 0 0 var(--tm-space-40); padding: 0; }
    .list li { display: flex; align-items: center; justify-content: space-between; gap: var(--tm-space-40); }
    .row-fields { display: flex; flex-wrap: wrap; gap: var(--tm-space-40); align-items: center; }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .wide { width: 100%; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CatalogDialogComponent {
  readonly fv = fv;
  readonly req = inject(RequirementsStore);
  private readonly confirmer = inject(ConfirmService);

  readonly error = signal<string | null>(null);
  readonly starter = signal<string>(fv.none);
  readonly target = signal<string>(fv.none);
  readonly name = signal('');
  readonly kind = signal<'requirements' | 'benchmark'>('requirements');
  readonly text = signal('');

  async addStarter(): Promise<void> {
    await this.run(async () => {
      await this.req.createCatalog({ starter: this.starter() as 'owasp-asvs' | 'pci-dss' | 'iso-27001' | 'iec-62443' | 'owasp-top10' });
      this.starter.set(fv.none);
    });
  }

  async importCsv(): Promise<void> {
    await this.run(async () => {
      if (this.target() === fv.none) {
        await this.req.createCatalog({ name: this.name(), kind: this.kind(), csv: this.text() });
        this.name.set('');
      } else {
        await this.req.importItems(this.target(), this.text());
      }
      this.text.set('');
    });
  }

  async read(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) this.text.set(await file.text());
  }

  async remove(id: string, name: string): Promise<void> {
    if (!(await this.confirmer.danger(`Delete ${name}?`, 'The catalogue, its items and what you recorded for them are removed.'))) return;
    await this.run(() => this.req.removeCatalog(id));
  }

  private async run(op: () => Promise<unknown>): Promise<void> {
    this.error.set(null);
    try { await op(); } catch (e) { this.error.set(errorMessage(e)); }
  }
}

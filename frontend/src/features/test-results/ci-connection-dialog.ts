import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { ApiError } from '../../core/api/api-error';
import { CiApi, CiConnection, CiConnectionInput, CiProvider } from '../../core/api/ci-api';
import { ConfirmService } from '../../core/ui/confirm';
import { fv } from '../../core/ui/form-events';
import { ToastService } from '../../core/ui/toast';
import { MessageBarComponent } from '../../shared/components/message-bar/message-bar';

/** What the dialog is opened with. */
export interface CiConnectionDialogData {
  projects: { id: string; name: string }[];
  /** Preselected project; the first one otherwise. */
  projectId: string | null;
  /** Results were recorded; the caller reloads. */
  imported: () => void;
}

const PROVIDERS: { id: CiProvider; name: string; repository: string; address: string; hint: string }[] = [
  {
    id: 'github-actions', name: 'GitHub Actions', repository: 'owner/repository', address: 'https://api.github.com',
    hint: 'A token with read access to Actions (fine-grained: Actions, read).',
  },
  {
    id: 'azure-pipelines', name: 'Azure Pipelines', repository: 'organization/project',
    address: 'https://dev.azure.com', hint: 'A personal access token with the scope Build: Read.',
  },
];

/**
 * The CI connection of a project (FR-158, ADR 0079): TestModeller reads the newest result artefact of a
 * pipeline every ten minutes and imports it like an uploaded file. The token is written, never read back.
 * See docs/specification/06-ui.md#test-results.
 */
@Component({
  selector: 'tm-ci-connection-dialog',
  imports: [
    DatePipe, MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatProgressSpinnerModule, MatSelectModule, MatSlideToggleModule, MessageBarComponent,
  ],
  template: `
    <h2 mat-dialog-title>CI connection</h2>
    <form (submit)="$event.preventDefault(); save()">
      <mat-dialog-content>
        <p class="tm-body-sm hint">
          Read the test results of your pipeline by themselves. The pipeline publishes its JUnit or Cucumber
          files as one artefact; the newest one is read every ten minutes and when you press Read now.
        </p>
        <div class="grid">
          <mat-form-field>
            <mat-label>Project</mat-label>
            <mat-select [value]="project()" (selectionChange)="setProject(fv.str($event))">
              @for (p of data.projects; track p.id) { <mat-option [value]="p.id">{{ p.name }}</mat-option> }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>CI system</mat-label>
            <mat-select [value]="provider()" (selectionChange)="provider.set(fv.str($event))">
              @for (p of providers; track p.id) { <mat-option [value]="p.id">{{ p.name }}</mat-option> }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>{{ provider() === 'azure-pipelines' ? 'Organization and project' : 'Repository' }}</mat-label>
            <input matInput required autocomplete="off" [placeholder]="info().repository"
                   [value]="repository()" (input)="repository.set(fv.str($event))">
          </mat-form-field>
          <mat-form-field>
            <mat-label>Artefact name</mat-label>
            <input matInput required autocomplete="off" placeholder="test-results"
                   [value]="artifactName()" (input)="artifactName.set(fv.str($event))">
          </mat-form-field>
          <mat-form-field>
            <mat-label>Result format</mat-label>
            <mat-select [value]="format()" (selectionChange)="format.set(fv.str($event))">
              <mat-option value="junit">JUnit XML</mat-option>
              <mat-option value="cucumber">Cucumber JSON</mat-option>
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Own server address</mat-label>
            <input matInput type="url" autocomplete="off" [placeholder]="info().address"
                   [value]="baseUrl()" (input)="baseUrl.set(fv.str($event))">
            <mat-hint>Optional. https, a public address</mat-hint>
          </mat-form-field>
          <mat-form-field class="wide">
            <mat-label>Access token</mat-label>
            <input matInput type="password" autocomplete="new-password" [required]="!hasSecret()"
                   [value]="secret()" (input)="secret.set(fv.str($event))">
            <mat-hint>{{ hasSecret() ? 'Stored. Leave empty to keep it.' : info().hint }}</mat-hint>
          </mat-form-field>
        </div>
        <mat-slide-toggle [checked]="enabled()" (change)="enabled.set(fv.bool($event))">Read automatically</mat-slide-toggle>

        @if (last(); as c) {
          @if (c.lastStatus === 'failed') {
            <tm-message-bar type="danger">Last read failed: {{ c.lastError }}</tm-message-bar>
          } @else if (c.lastStatus) {
            <tm-message-bar type="success">
              {{ c.lastStatus === 'imported' ? 'Results imported' : 'Nothing new' }}
              @if (c.lastSyncedAt) { on {{ c.lastSyncedAt | date: 'medium' }} }
            </tm-message-bar>
          }
        }
        @if (error(); as e) { <tm-message-bar type="danger">{{ e }}</tm-message-bar> }
      </mat-dialog-content>
      <mat-dialog-actions>
        @if (exists()) {
          <button matButton type="button" [disabled]="busy()" (click)="remove()">Remove</button>
        }
        <span class="spacer"></span>
        <button matButton="outlined" type="button" [disabled]="busy() || !exists()" (click)="syncNow()">
          <mat-icon>sync</mat-icon>Read now
        </button>
        <button matButton type="button" mat-dialog-close>Close</button>
        <button matButton="filled" type="submit" [disabled]="busy() || !valid()" [attr.aria-busy]="busy()">
          @if (busy()) { <mat-spinner diameter="16" aria-label="Working" /> }
          Save
        </button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .hint { margin: 0 0 var(--tm-space-50); color: var(--mat-sys-on-surface-variant); }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 var(--tm-space-40); }
    .wide { grid-column: 1 / -1; }
    mat-dialog-actions { display: flex; gap: var(--tm-space-30); flex-wrap: wrap; }
    .spacer { flex: 1; }
    tm-message-bar { display: block; margin-top: var(--tm-space-40); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CiConnectionDialogComponent implements OnInit {
  readonly fv = fv;
  readonly providers = PROVIDERS;
  readonly data = inject<CiConnectionDialogData>(MAT_DIALOG_DATA);
  private readonly api = inject(CiApi);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  readonly project = signal<string | null>(this.data.projectId ?? this.data.projects[0]?.id ?? null);
  readonly provider = signal<CiProvider>('github-actions');
  readonly repository = signal('');
  readonly artifactName = signal('');
  readonly format = signal<'junit' | 'cucumber'>('junit');
  readonly baseUrl = signal('');
  readonly secret = signal('');
  readonly enabled = signal(true);

  readonly exists = signal(false);
  readonly hasSecret = signal(false);
  readonly last = signal<CiConnection | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  readonly info = computed(() => PROVIDERS.find(p => p.id === this.provider()) ?? PROVIDERS[0]);
  readonly valid = computed(() =>
    !!this.project() && !!this.repository().trim() && !!this.artifactName().trim()
    && (this.hasSecret() || !!this.secret().trim()));

  ngOnInit(): void {
    void this.load();
  }

  setProject(id: string): void {
    this.project.set(id);
    void this.load();
  }

  private reset(): void {
    this.exists.set(false);
    this.hasSecret.set(false);
    this.last.set(null);
    this.secret.set('');
    this.error.set(null);
    this.provider.set('github-actions');
    this.repository.set('');
    this.artifactName.set('');
    this.format.set('junit');
    this.baseUrl.set('');
    this.enabled.set(true);
  }

  private apply(c: CiConnection): void {
    this.exists.set(true);
    this.hasSecret.set(c.hasSecret);
    this.last.set(c);
    this.provider.set(c.provider);
    this.repository.set(c.repository);
    this.artifactName.set(c.artifactName);
    this.format.set(c.format);
    this.baseUrl.set(c.baseUrl ?? '');
    this.enabled.set(c.enabled);
  }

  private async load(): Promise<void> {
    const project = this.project();
    this.reset();
    if (!project) return;
    try {
      this.apply(await this.api.get(project));
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) this.error.set(this.message(e));
    }
  }

  private input(): CiConnectionInput {
    return {
      provider: this.provider(),
      repository: this.repository().trim(),
      artifactName: this.artifactName().trim(),
      format: this.format(),
      baseUrl: this.baseUrl().trim() || undefined,
      secret: this.secret().trim() || undefined,
      enabled: this.enabled(),
    };
  }

  async save(): Promise<void> {
    const project = this.project();
    if (!project || !this.valid() || this.busy()) return;
    await this.run(async () => {
      this.apply(await this.api.save(project, this.input()));
      this.secret.set('');
      this.toast.show({ message: 'CI connection saved.', type: 'success' });
    });
  }

  async syncNow(): Promise<void> {
    const project = this.project();
    if (!project) return;
    await this.run(async () => {
      try {
        const r = await this.api.sync(project);
        if (r.status === 'imported') {
          this.data.imported();
          this.toast.show({ message: `${r.recorded} results recorded from ${r.files} files.`, type: 'success' });
        } else {
          this.toast.show({ message: 'Nothing new since the last read.', type: 'info' });
        }
      } finally {
        // A failure is also kept on the connection: show it.
        try { this.apply(await this.api.get(project)); } catch { /* shown by the caller */ }
      }
    });
  }

  async remove(): Promise<void> {
    const project = this.project();
    if (!project) return;
    const ok = await this.confirm.danger(
      'Remove the CI connection?',
      'Results already imported stay; no new ones are read.',
      'Remove',
    );
    if (!ok) return;
    await this.run(async () => {
      await this.api.remove(project);
      this.reset();
    });
  }

  private message(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
  }

  private async run(work: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await work();
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.busy.set(false);
    }
  }
}

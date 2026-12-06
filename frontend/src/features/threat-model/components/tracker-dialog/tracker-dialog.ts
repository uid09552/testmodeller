import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { ConfirmService } from '../../../../core/ui/confirm';
import { fv } from '../../../../core/ui/form-events';
import { ToastService } from '../../../../core/ui/toast';
import {
  TrackerApi, TrackerInput, TrackerProvider, TrackerTest, TrackerWithHook,
} from '../../../../core/api/tracker-api';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { ThreatModelStore } from '../../state/threat-model.store';
import { TrackerStore } from '../../state/tracker.store';

interface ProviderInfo {
  id: TrackerProvider;
  name: string;
  url: string;
  key: string;
  secret: string;
  hint: string;
}

const PROVIDERS: ProviderInfo[] = [
  {
    id: 'jira-cloud', name: 'Jira Cloud', url: 'https://example.atlassian.net', key: 'Project key',
    secret: 'API token', hint: 'Create the token in your Atlassian account under Security, API tokens.',
  },
  {
    id: 'jira-server', name: 'Jira Data Center', url: 'https://jira.example.com', key: 'Project key',
    secret: 'Personal access token', hint: 'Create it in your Jira profile under Personal access tokens.',
  },
  {
    id: 'azure-devops', name: 'Azure DevOps', url: 'https://dev.azure.com/your-organization', key: 'Project name',
    secret: 'Personal access token (PAT)',
    hint: 'Create the PAT under User settings, Personal access tokens, with the scope Work Items: Read & write.',
  },
];

/**
 * The issue tracker connection of the project (ADR 0048): Jira or Azure DevOps (PAT). The token is
 * written, never read back; leave it empty to keep the stored one.
 */
@Component({
  selector: 'tm-tracker-dialog',
  imports: [
    MatDialogModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatProgressSpinnerModule, MatSelectModule, MatSlideToggleModule, MessageBarComponent,
  ],
  template: `
    <h2 mat-dialog-title>Issue tracker</h2>
    <form (submit)="$event.preventDefault(); save()">
      <mat-dialog-content>
        <p class="tm-body-sm hint">
          Create tickets for threats and controls, and keep their status in step. A done ticket marks a planned
          control as implemented; verifying it still needs evidence.
        </p>
        <div class="grid">
          <mat-form-field>
            <mat-label>Tracker</mat-label>
            <mat-select [value]="provider()" (selectionChange)="provider.set(fv.str($event))">
              @for (p of providers; track p.id) { <mat-option [value]="p.id">{{ p.name }}</mat-option> }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Address</mat-label>
            <input matInput type="url" required autocomplete="off" [placeholder]="info().url"
                   [value]="baseUrl()" (input)="baseUrl.set(fv.str($event))">
            <mat-hint>https, a public address</mat-hint>
          </mat-form-field>
          <mat-form-field>
            <mat-label>{{ info().key }}</mat-label>
            <input matInput required autocomplete="off" [value]="projectKey()" (input)="projectKey.set(fv.str($event))">
          </mat-form-field>
          <mat-form-field>
            <mat-label>{{ provider() === 'azure-devops' ? 'Work item type' : 'Issue type' }}</mat-label>
            <input matInput autocomplete="off" placeholder="Task" [value]="issueType()"
                   (input)="issueType.set(fv.str($event))">
          </mat-form-field>
          @if (provider() === 'jira-cloud') {
            <mat-form-field>
              <mat-label>Account e-mail</mat-label>
              <input matInput type="email" required autocomplete="off" [value]="username()"
                     (input)="username.set(fv.str($event))">
            </mat-form-field>
          }
          <mat-form-field>
            <mat-label>{{ info().secret }}</mat-label>
            <input matInput type="password" autocomplete="new-password" [required]="!hasSecret()"
                   [value]="secret()" (input)="secret.set(fv.str($event))">
            <mat-hint>{{ hasSecret() ? 'Stored. Leave empty to keep it.' : info().hint }}</mat-hint>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Done states</mat-label>
            <input matInput autocomplete="off" [placeholder]="provider() === 'azure-devops' ? 'Done, Closed' : 'Optional'"
                   [value]="doneStates()" (input)="doneStates.set(fv.str($event))">
            <mat-hint>Comma separated. {{ provider() === 'azure-devops'
              ? 'Empty means Done, Closed, Resolved and Removed.' : 'Empty means the status category Done.' }}</mat-hint>
          </mat-form-field>
        </div>
        <mat-slide-toggle [checked]="enabled()" (change)="enabled.set(fv.bool($event))">Connection on</mat-slide-toggle>

        @if (result(); as r) {
          <tm-message-bar [type]="r.ok ? 'success' : 'danger'">{{ r.message }}</tm-message-bar>
        }
        @if (error(); as e) { <tm-message-bar type="danger">{{ e }}</tm-message-bar> }

        @if (hook(); as h) {
          <section class="hook" aria-label="Inbound webhook">
            <h3 class="tm-h6">Inbound webhook (optional)</h3>
            <p class="tm-body-sm">
              Add this address as a webhook in {{ info().name }} so a status change arrives at once. It is shown
              only now; without it, statuses are read every ten minutes and when you press Sync.
            </p>
            <div class="hook__row">
              <code class="tm-code-sm hook__url">{{ hookUrl() }}</code>
              <button matIconButton type="button" aria-label="Copy the webhook address" (click)="copy()">
                <mat-icon>content_copy</mat-icon>
              </button>
            </div>
          </section>
        }
      </mat-dialog-content>
      <mat-dialog-actions>
        @if (exists()) {
          <button matButton type="button" [disabled]="busy()" (click)="remove()">Remove</button>
          <button matButton type="button" [disabled]="busy()" (click)="rotate()">New webhook address</button>
        }
        <span class="spacer"></span>
        <button matButton="outlined" type="button" [disabled]="busy() || !exists()" (click)="test()">Test connection</button>
        <button matButton="outlined" type="button" [disabled]="busy() || !exists()" (click)="sync()">
          <mat-icon>sync</mat-icon>Read status now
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
    .hook { margin-top: var(--tm-space-50); display: flex; flex-direction: column; gap: var(--tm-space-20); }
    .hook h3, .hook p { margin: 0; }
    .hook__row { display: flex; align-items: center; gap: var(--tm-space-20); }
    .hook__url { overflow-wrap: anywhere; }
    mat-dialog-actions { display: flex; gap: var(--tm-space-30); flex-wrap: wrap; }
    .spacer { flex: 1; }
    tm-message-bar { display: block; margin-top: var(--tm-space-40); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrackerDialogComponent implements OnInit {
  readonly fv = fv;
  readonly providers = PROVIDERS;
  private readonly api = inject(TrackerApi);
  private readonly store = inject(TrackerStore);
  private readonly model = inject(ThreatModelStore);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);
  private readonly ref = inject(MatDialogRef<TrackerDialogComponent>);

  readonly provider = signal<TrackerProvider>('jira-cloud');
  readonly baseUrl = signal('');
  readonly projectKey = signal('');
  readonly issueType = signal('');
  readonly username = signal('');
  readonly secret = signal('');
  readonly doneStates = signal('');
  readonly enabled = signal(true);

  readonly exists = signal(false);
  readonly hasSecret = signal(false);
  readonly busy = signal(false);
  readonly result = signal<TrackerTest | null>(null);
  readonly error = signal<string | null>(null);
  /** The inbound webhook path, only right after it was created or rotated. */
  readonly hook = signal<string | null>(null);

  readonly info = computed(() => PROVIDERS.find(p => p.id === this.provider()) ?? PROVIDERS[0]);
  readonly hookUrl = computed(() => `${location.origin}/api/v1${this.hook() ?? ''}`);
  readonly valid = computed(() =>
    !!this.baseUrl().trim() && !!this.projectKey().trim()
    && (this.provider() !== 'jira-cloud' || !!this.username().trim())
    && (this.hasSecret() || !!this.secret().trim()));

  ngOnInit(): void {
    const t = this.store.tracker();
    if (!t) return;
    this.exists.set(true);
    this.hasSecret.set(t.hasSecret);
    this.provider.set(t.provider);
    this.baseUrl.set(t.baseUrl);
    this.projectKey.set(t.projectKey);
    this.issueType.set(t.issueType);
    this.username.set(t.username ?? '');
    this.doneStates.set(t.doneStates.join(', '));
    this.enabled.set(t.enabled);
  }

  private input(): TrackerInput {
    const secret = this.secret().trim();
    return {
      provider: this.provider(),
      baseUrl: this.baseUrl().trim(),
      projectKey: this.projectKey().trim(),
      issueType: this.issueType().trim() || undefined,
      username: this.provider() === 'jira-cloud' ? this.username().trim() : undefined,
      secret: secret || undefined,
      doneStates: this.doneStates().split(',').map(s => s.trim()).filter(Boolean),
      enabled: this.enabled(),
    };
  }

  async save(): Promise<void> {
    const project = this.store.projectId();
    if (!project || !this.valid() || this.busy()) return;
    await this.run(async () => {
      const saved = await this.api.save(project, this.input());
      this.exists.set(true);
      this.hasSecret.set(true);
      this.secret.set('');
      this.hook.set((saved as TrackerWithHook).hookPath ?? null);
      await this.store.reload();
      this.toast.show({ message: 'Issue tracker saved.', type: 'success' });
    });
  }

  async test(): Promise<void> {
    const project = this.store.projectId();
    if (!project) return;
    await this.run(async () => this.result.set(await this.api.test(project)));
  }

  async sync(): Promise<void> {
    const project = this.store.projectId();
    if (!project) return;
    await this.run(async () => {
      const r = await this.api.sync(project);
      await this.store.loadTickets();
      // A control may have become implemented.
      if (r.controlsImplemented) await this.model.refresh();
      this.toast.show({
        message: `${r.checked} tickets read, ${r.changed} changed`
          + (r.controlsImplemented ? `, ${r.controlsImplemented} controls implemented` : '')
          + (r.failed ? `, ${r.failed} failed (see the ticket)` : '') + '.',
        type: r.failed ? 'warning' : 'success',
      });
    });
  }

  async rotate(): Promise<void> {
    const project = this.store.projectId();
    if (!project) return;
    await this.run(async () => {
      this.hook.set((await this.api.rotateHook(project)).hookPath);
    });
  }

  async remove(): Promise<void> {
    const project = this.store.projectId();
    if (!project) return;
    const ok = await this.confirm.danger(
      'Remove the issue tracker?',
      'Existing ticket links stay, but statuses are no longer read and no new tickets can be created.',
      'Remove',
    );
    if (!ok) return;
    await this.run(async () => {
      await this.api.remove(project);
      await this.store.reload();
      this.ref.close();
    });
  }

  async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.hookUrl());
      this.toast.show({ message: 'Webhook address copied.', type: 'success' });
    } catch {
      this.toast.show({ message: 'Copy failed. Select the address and copy it by hand.', type: 'warning' });
    }
  }

  private async run(work: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await work();
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.busy.set(false);
    }
  }
}

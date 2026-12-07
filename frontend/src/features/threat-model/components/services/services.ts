import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ToastService } from '../../../../core/ui/toast';
import { Service, ServiceExposure, ServiceInput, ServicePurpose } from '../../../../core/api/threat-model-api';
import { ConfirmService } from '../../../../core/ui/confirm';
import { fv } from '../../../../core/ui/form-events';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';
import { label } from '../../state/threat-model-view';

export const EXPOSURES: ServiceExposure[] = ['internet', 'partner', 'management', 'internal'];
export const PURPOSES: ServicePurpose[] = ['business', 'admin', 'health', 'debug'];

/**
 * The services a component exposes (ADR 0066): protocol, port, who can reach it, how it authenticates and what it is
 * for. They make up the attack surface. A component with services gets its "internet-facing" answer from them.
 */
@Component({
  selector: 'tm-services',
  imports: [MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule, MatTooltipModule, MessageBarComponent],
  template: `
    <section class="tms" aria-labelledby="tms-title">
      <h3 id="tms-title" class="tm-h6">Services</h3>
      @if (error(); as e) { <tm-message-bar type="danger" role="alert">{{ e }}</tm-message-bar> }
      <ul class="tms__list tm-body">
        @for (s of services(); track s.id) {
          <li class="tms__item">
            <span class="tms__name">
              <strong>{{ s.name }}</strong>
              <span class="tm-body-sm tm-hint">{{ protocolText(s) }}{{ s.port ? ':' + s.port : '' }} · {{ label(s.exposure) }} · {{ label(s.purpose) }} · auth: {{ s.authentication }}</span>
            </span>
            @if (store.aiEnabled() && s.protocol) {
              <button type="button" matIconButton [attr.aria-label]="'Propose threats for the protocol of service ' + s.name" matTooltip="Propose threats for this protocol" [disabled]="proposing()" (click)="propose(s)"><mat-icon>auto_awesome</mat-icon></button>
            }
            <button type="button" matIconButton [attr.aria-label]="'Edit service ' + s.name" (click)="edit(s)"><mat-icon>edit</mat-icon></button>
            <button type="button" matIconButton [attr.aria-label]="'Delete service ' + s.name" (click)="remove(s)"><mat-icon>delete</mat-icon></button>
          </li>
        } @empty {
          <li class="tm-hint tm-body">No services yet. Add the interfaces this component offers, such as HTTPS on 443.</li>
        }
      </ul>
      @if (draft(); as d) {
        <mat-form-field>
          <mat-label>Service name</mat-label>
          <input matInput maxlength="200" [value]="d.name" (input)="patch({ name: v.str($event) })">
        </mat-form-field>
        <mat-form-field>
          <mat-label>Protocol</mat-label>
          <mat-select [value]="v.sel(d.protocol)" (selectionChange)="pick(v.nul($event))">
            <mat-option [value]="v.none">Not set</mat-option>
            @for (p of store.protocols(); track p.key) { <mat-option [value]="p.key">{{ p.name }}</mat-option> }
            <mat-option value="custom">Custom…</mat-option>
          </mat-select>
        </mat-form-field>
        @if (d.protocol === 'custom') {
          <mat-form-field>
            <mat-label>Custom protocol</mat-label>
            <input matInput maxlength="100" [value]="d.protocolText ?? ''" (input)="patch({ protocolText: v.str($event) })">
          </mat-form-field>
        }
        <mat-form-field>
          <mat-label>Port</mat-label>
          <input matInput type="number" min="1" max="65535" [value]="d.port ?? ''" (input)="patch({ port: v.numNul($event) })">
        </mat-form-field>
        <mat-form-field>
          <mat-label>Reachable from</mat-label>
          <mat-select [value]="d.exposure" (selectionChange)="patch({ exposure: v.str($event) })">
            @for (x of exposures; track x) { <mat-option [value]="x">{{ label(x) }}</mat-option> }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Purpose</mat-label>
          <mat-select [value]="d.purpose" (selectionChange)="patch({ purpose: v.str($event) })">
            @for (x of purposes; track x) { <mat-option [value]="x">{{ label(x) }}</mat-option> }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Authentication</mat-label>
          <input matInput maxlength="200" [value]="d.authentication === 'unknown' ? '' : d.authentication" (input)="patch({ authentication: v.str($event) || 'unknown' })">
          <mat-hint>"none" or a method such as OIDC or mTLS</mat-hint>
        </mat-form-field>
        <div class="tms__actions">
          <button type="button" matButton="outlined" [disabled]="!d.name.trim() || busy()" [attr.aria-busy]="busy()" (click)="save()">{{ editing() ? 'Save service' : 'Add service' }}</button>
          <button type="button" matButton (click)="draft.set(null)">Cancel</button>
        </div>
      } @else {
        <div><button type="button" matButton="outlined" (click)="add()">New service</button></div>
      }
    </section>
  `,
  styles: `
    .tms { display: flex; flex-direction: column; gap: var(--tm-space-30); }
    .tms__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--tm-space-20); }
    .tms__item { display: flex; align-items: center; gap: var(--tm-space-30); }
    .tms__name { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .tms__actions { display: flex; gap: var(--tm-space-30); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ServicesComponent {
  readonly v = fv;
  readonly store = inject(ThreatModelStore);
  private readonly confirm = inject(ConfirmService);
  readonly componentId = input.required<string>();
  readonly label = label;
  readonly exposures = EXPOSURES;
  readonly purposes = PURPOSES;

  readonly services = computed(() => this.store.services().filter(s => s.componentId === this.componentId()));
  readonly draft = signal<ServiceInput | null>(null);
  readonly editing = signal<Service | null>(null);
  readonly busy = signal(false);
  readonly proposing = signal(false);
  private readonly toasts = inject(ToastService);
  readonly error = signal<string | null>(null);

  protocolText(s: Service): string {
    if (s.protocol === 'custom') return s.protocolText ?? 'custom';
    return this.store.protocols().find(p => p.key === s.protocol)?.name ?? '—';
  }

  add(): void {
    this.editing.set(null);
    this.draft.set({ componentId: this.componentId(), name: '', protocol: null, protocolText: null, port: null, exposure: 'internal', authentication: 'unknown', purpose: 'business' });
  }

  edit(s: Service): void {
    this.editing.set(s);
    this.draft.set({ componentId: s.componentId, name: s.name, protocol: s.protocol ?? null, protocolText: s.protocolText ?? null, port: s.port ?? null, exposure: s.exposure, authentication: s.authentication, purpose: s.purpose });
  }

  patch(p: Partial<ServiceInput>): void {
    this.draft.update(d => (d ? { ...d, ...p } : d));
  }

  /** A protocol picked: its default port is offered when no port is set. */
  pick(key: string | null): void {
    const info = this.store.protocols().find(p => p.key === key);
    this.patch({ protocol: key, protocolText: null, ...(info?.defaultPort && !this.draft()?.port ? { port: info.defaultPort } : {}) });
  }

  async save(): Promise<void> {
    const d = this.draft();
    if (!d) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.store.save('services', { ...d, name: d.name.trim(), port: d.port || null }, this.editing() ?? undefined);
      this.draft.set(null);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  /** The assistant proposes threats typical of the service's protocol; they wait in the AI panel. */
  async propose(s: Service): Promise<void> {
    this.proposing.set(true);
    try {
      const found = await this.store.proposeThreatsForProtocol(s.id, this.protocolText(s));
      this.toasts.show({
        message: found.length ? 'The assistant made a proposal. Review it in the AI panel.' : 'The assistant had nothing to propose for this protocol.',
        type: found.length ? 'success' : 'info',
      });
    } catch (e) {
      this.toasts.show({ message: String(e instanceof Error ? e.message : e), type: 'error' });
    } finally {
      this.proposing.set(false);
    }
  }

  async remove(s: Service): Promise<void> {
    if (!(await this.confirm.danger('Delete this service?', `Flows that use ${s.name} keep their protocol and lose the service.`, 'Delete service'))) return;
    try {
      await this.store.remove('services', s.id);
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }
}

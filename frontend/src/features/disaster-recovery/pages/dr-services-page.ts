import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { IxModule, ModalService, ToastService } from '@siemens/ix-angular';
import { iconPen, iconPlus, iconTrashcan } from '@siemens/ix-icons/icons';
import { AuditEntry, CockpitRow, DrApi, DrService, Readiness } from '../../../core/api/dr-api';
import { ConfirmService } from '../../../core/ui/confirm';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { DrFormData, DrFormDialogComponent } from '../components/dr-form-dialog';
import { humanize, scoreVariant, SERVICE_FIELDS } from '../state/dr-config';
import { DrContext } from '../state/dr-context';


/** IT services of the tenant: create, change, delete, readiness gaps and audit trail. */
@Component({
  selector: 'tm-dr-services-page',
  imports: [IxModule],
  template: `
    <section class="dr" aria-labelledby="dr-title">
      <header class="dr__head">
        <div>
          <h1 id="dr-title" class="typography-h2">IT services</h1>
          <p class="typography-body-sm dr__sub">What is recovered, with its recovery objectives</p>
        </div>
        <ix-button variant="primary" [icon]="plus" (click)="edit(null)">New IT service</ix-button>
      </header>

      @if (ctx.error() ?? error(); as err) {
        <ix-message-bar type="danger" [persistent]="true">{{ err }}</ix-message-bar>
      }
      @if (ctx.loaded() && ctx.services().length === 0) {
        <ix-empty-state header="No IT services yet"
                        description="Create an IT service, then add its disruptions, runbooks and tests." />
      } @else {
        <table class="ix-table ix-table-striped" aria-label="IT services">
          <thead>
            <tr><th scope="col">Name</th><th scope="col">Owner</th><th scope="col">Criticality</th>
              <th scope="col">Readiness</th><th scope="col">RTO</th><th scope="col">RPO</th><th scope="col">MTPD</th>
              <th scope="col"><span class="dr__sr">Actions</span></th></tr>
          </thead>
          <tbody>
            @for (s of ctx.services(); track s.id) {
              <tr [class.dr__selected]="s.id === ctx.selectedId()">
                <td><ix-link-button (click)="show(s)">{{ s.name }}</ix-link-button></td>
                <td>{{ s.owner }}</td>
                <td>{{ humanize(s.criticality ?? 'tier3') }}</td>
                <td>
                  @if (score(s.id); as sc) { <ix-pill [variant]="variant(sc.score)">{{ sc.score }} %</ix-pill> }
                </td>
                <td>{{ min(s.rtoMinutes) }}</td><td>{{ min(s.rpoMinutes) }}</td><td>{{ min(s.mtpdMinutes) }}</td>
                <td class="dr__actions">
                  <ix-button variant="secondary" (click)="guide(s)" [attr.aria-label]="'Open the guide for ' + s.name">Guide</ix-button>
                  <ix-icon-button [icon]="pen" variant="tertiary" size="16"
                                  [attr.aria-label]="'Edit ' + s.name" (click)="edit(s)" />
                  <ix-icon-button [icon]="trash" variant="danger-tertiary" size="16"
                                  [attr.aria-label]="'Delete ' + s.name" (click)="remove(s)" />
                </td>
              </tr>
            }
          </tbody>
        </table>
      }

      @if (ctx.selected(); as s) {
        <section class="dr__detail" [attr.aria-label]="'Readiness of ' + s.name">
          <h2 class="typography-h4">{{ s.name }}</h2>
          @if (readiness(); as r) {
            <p class="typography-body">
              Readiness <ix-pill [variant]="variant(r.score)">{{ r.score }} %</ix-pill>
            </p>
            @if (r.gaps.length) {
              <ul class="typography-body">
                @for (g of r.gaps; track g.code) { <li>{{ g.message }}</li> }
              </ul>
            } @else {
              <p class="typography-body">No open gaps.</p>
            }
          }
          <h3 class="typography-h5">Audit trail</h3>
          <ul class="typography-body-sm dr__audit">
            @for (a of audit(); track a.id) {
              <li>{{ a.at }}: {{ a.action }} {{ a.entity }}{{ a.actor ? ' by ' + a.actor : '' }}</li>
            } @empty { <li>No entries.</li> }
          </ul>
        </section>
      }
    </section>
  `,
  styles: `
    .dr { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-60);
      padding: var(--si-sys-sizing-spacing-y-60) var(--si-sys-sizing-spacing-x-60); }
    .dr__head { display: flex; align-items: flex-start; justify-content: space-between;
      gap: var(--si-sys-sizing-spacing-x-60); flex-wrap: wrap; }
    .dr__sub { color: var(--si-sys-color-text-secondary); }
    .dr__actions { white-space: nowrap; }
    .dr__selected td:first-child { box-shadow: inset var(--si-sys-sizing-border-width-selected) 0 0 var(--si-sys-color-border-accent); }
    .dr__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .dr__detail { display: flex; flex-direction: column; gap: var(--si-sys-sizing-spacing-y-40); }
    .dr__audit { max-height: var(--si-sys-sizing-size-200); overflow: auto; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DrServicesPageComponent {
  readonly ctx = inject(DrContext);
  private readonly api = inject(DrApi);
  private readonly modals = inject(ModalService);
  private readonly toasts = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  readonly plus = iconPlus;
  readonly pen = iconPen;
  readonly trash = iconTrashcan;
  readonly humanize = humanize;
  readonly variant = scoreVariant;
  readonly error = signal<string | null>(null);
  readonly readiness = signal<Readiness | null>(null);
  readonly audit = signal<AuditEntry[]>([]);
  private readonly rows = signal<CockpitRow[]>([]);
  private readonly router = inject(Router);

  constructor() {
    void this.ctx.load();
    void this.loadScores();
    effect(() => {
      const id = this.ctx.selectedId();
      untracked(() => void this.loadDetail(id));
    });
  }

  score(id: string): CockpitRow | undefined {
    return this.rows().find(r => r.serviceId === id);
  }

  private async loadScores(): Promise<void> {
    try {
      this.rows.set((await this.api.cockpit()).services);
    } catch {
      // the table works without scores
    }
  }

  guide(s: DrService): void {
    this.ctx.select(s.id);
    void this.router.navigate(['/disaster-recovery/guide']);
  }

  min(v: number | null | undefined): string {
    return v === null || v === undefined ? '–' : `${v} min`;
  }

  show(s: DrService): void {
    this.ctx.select(s.id);
  }

  private async loadDetail(id: string | null): Promise<void> {
    this.readiness.set(null);
    this.audit.set([]);
    if (!id) return;
    try {
      const [r, a] = await Promise.all([this.api.readiness(id), this.api.audit(id)]);
      if (this.ctx.selectedId() === id) {
        this.readiness.set(r);
        this.audit.set(a);
      }
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  async edit(s: DrService | null): Promise<void> {
    let created = false;
    const data: DrFormData = {
      heading: s ? `Edit ${s.name}` : 'New IT service',
      action: s ? 'Save' : 'Create',
      fields: SERVICE_FIELDS,
      values: s ? { ...s } : { criticality: 'tier3' },
      refs: {},
      save: async body => {
        const saved = s ? await this.api.updateService(s.id, s.version, body as never)
          : await this.api.createService(body as never);
        this.ctx.select(saved.id);
        created = !s;
      },
    };
    const modal = await this.modals.open<DrFormData, boolean>({
      content: DrFormDialogComponent, data, size: '480',
    });
    modal.onClose.once(async saved => {
      if (!saved) return;
      await this.ctx.load();
      await this.loadDetail(this.ctx.selectedId());
      this.toasts.show({ message: s ? 'IT service saved' : 'IT service created', type: 'success' });
      void this.loadScores();
      // A new service goes straight into the guide: the rest of the plan starts there.
      if (created) void this.router.navigate(['/disaster-recovery/guide']);
    });
  }

  async remove(s: DrService): Promise<void> {
    const yes = await this.confirm.danger(
      `Delete ${s.name}?`,
      'This deletes the IT service with its elements, disruptions, runbooks, tests, action items and recoveries. The audit trail is kept.');
    if (!yes) return;
    try {
      await this.api.deleteService(s.id);
      await this.ctx.load();
      this.toasts.show({ message: 'IT service deleted', type: 'success' });
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }
}

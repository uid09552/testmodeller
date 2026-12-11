import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { ApiError } from '../../core/api/api-error';
import { AuditFilter, AuditLogEntry, OrgApi } from '../../core/api/org-api';
import { EmptyStateComponent } from '../../shared/components/empty-state/empty-state';
import { MessageBarComponent } from '../../shared/components/message-bar/message-bar';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header';

/** The areas the server groups changes into (`area` of `GET /audit`). */
export const AUDIT_AREAS = [
  'projects', 'models', 'test-cases', 'threat-model', 'disaster-recovery', 'settings', 'ai', 'other',
] as const;

/** A day, as the start of that day in UTC, for the `from`/`to` of a request; `''` when not a date. */
export function dayStart(day: string, addDays = 0): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return '';
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + addDays);
  return d.toISOString();
}

/**
 * The audit log of the tenant (ADR 0077): who changed what and when, filtered by user, area and date, with a CSV
 * download. It holds no content. Editors only; anyone else sees the server's message.
 */
@Component({
  selector: 'tm-audit-page',
  imports: [
    DatePipe, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressSpinnerModule,
    MatSelectModule, EmptyStateComponent, MessageBarComponent, PageHeaderComponent,
  ],
  templateUrl: './audit-page.html',
  styleUrl: './audit-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AuditPageComponent implements OnInit {
  private readonly api = inject(OrgApi);

  readonly areas = AUDIT_AREAS;
  readonly actor = signal('');
  readonly area = signal('');
  readonly from = signal('');
  readonly to = signal('');
  readonly entries = signal<AuditLogEntry[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');

  ngOnInit(): void { void this.load(); }

  /** The filter of the form; a day in `to` includes that whole day. */
  filter(): AuditFilter {
    return {
      actor: this.actor().trim(),
      area: this.area(),
      from: dayStart(this.from()),
      to: dayStart(this.to(), 1),
      limit: 500,
    };
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      this.entries.set(await this.api.auditLog(this.filter()));
    } catch (e) {
      this.entries.set([]);
      this.error.set(e instanceof ApiError && e.status === 403
        ? 'The audit log needs the Editor role. Ask an editor of your organisation.'
        : 'The audit log could not be loaded. Try again.');
    } finally {
      this.loading.set(false);
    }
  }

  setActor(e: Event): void { this.actor.set((e.target as HTMLInputElement).value); }
  setFrom(e: Event): void { this.from.set((e.target as HTMLInputElement).value); void this.load(); }
  setTo(e: Event): void { this.to.set((e.target as HTMLInputElement).value); void this.load(); }
  setArea(e: { value: string }): void { this.area.set(e.value); void this.load(); }

  async download(): Promise<void> {
    try {
      const csv = await this.api.auditCsv(this.filter());
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'audit-log.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      this.error.set('The CSV could not be downloaded. Try again.');
    }
  }
}

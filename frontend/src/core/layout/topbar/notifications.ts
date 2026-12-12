import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { MatBadgeModule } from '@angular/material/badge';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { Router } from '@angular/router';
import { Notification, NotificationsApi } from '../../api/notifications-api';

/** Items shown in the menu; the centre holds up to 100, the badge counts all unread. */
const SHOWN = 10;
/** How often the counts are read again, and when the window gets focus. */
const POLL_MS = 60_000;

const ICONS: Record<Notification['kind'], string> = {
  acceptance_expiring: 'event_busy',
  dr_action_overdue: 'assignment_late',
  proposals_waiting: 'pending_actions',
};

/** The route an item opens. */
export function linkOf(n: Notification): string[] {
  switch (n.kind) {
    case 'acceptance_expiring': return ['/threat-modeling', n.projectId, 'threats'];
    case 'dr_action_overdue': return ['/disaster-recovery', n.projectId, 'action-items'];
    default: return ['/explorer'];
  }
}

/**
 * The bell of the top bar (FR-160, ADR 0081): what needs the user's attention, each item a link, with the unread
 * count in a badge and in the button's name, so colour is never the only carrier. Read state is kept per user.
 * See docs/specification/06-ui.md#notifications-centre.
 */
@Component({
  selector: 'tm-notifications',
  imports: [MatBadgeModule, MatButtonModule, MatDividerModule, MatIconModule, MatMenuModule],
  template: `
    <button matIconButton type="button" [matMenuTriggerFor]="menu" (menuOpened)="refresh()"
            [attr.aria-label]="label()" [title]="label()"
            [matBadge]="unread() || null" matBadgeSize="small" [matBadgeHidden]="!unread()"
            matBadgeDescription="unread notifications">
      <mat-icon>{{ unread() ? 'notifications_active' : 'notifications' }}</mat-icon>
    </button>
    <mat-menu #menu="matMenu">
      <div class="head">
        <span class="tm-body-sbold">Notifications</span>
        <span class="tm-body-sm">{{ unread() }} unread of {{ total() }}</span>
      </div>
      <mat-divider />
      @if (error()) {
        <div class="empty tm-body-sm" role="alert">Could not read the notifications. Try again later.</div>
      } @else if (shown().length === 0) {
        <div class="empty tm-body-sm">Nothing needs your attention.</div>
      }
      @for (n of shown(); track n.key) {
        <button mat-menu-item type="button" (click)="open(n)">
          <mat-icon>{{ icon(n) }}</mat-icon>
          <span class="item">
            <span [class]="n.read ? 'tm-body' : 'tm-body-sbold'">{{ n.title }}</span>
            <span class="tm-body-sm">{{ detail(n) }}</span>
          </span>
          @if (!n.read) { <span class="tm-body-sm" iconPositionEnd>Unread</span> }
        </button>
      }
      @if (hidden() > 0) {
        <div class="empty tm-body-sm">{{ hidden() }} more not shown.</div>
      }
      @if (unread() > 0) {
        <mat-divider />
        <button mat-menu-item type="button" (click)="markAll()">
          <mat-icon>done_all</mat-icon><span>Mark all as read</span>
        </button>
      }
    </mat-menu>
  `,
  styles: `
    .head { display: flex; justify-content: space-between; gap: var(--tm-space-40);
      padding: var(--tm-space-30) var(--tm-space-50); min-width: var(--tm-size-150); }
    .empty { padding: var(--tm-space-40) var(--tm-space-50); color: var(--mat-sys-on-surface-variant); }
    .item { display: flex; flex-direction: column; min-width: 0; }
    .item > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `,
  host: { '(window:focus)': 'refresh()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NotificationsComponent implements OnInit {
  private readonly api = inject(NotificationsApi);
  private readonly router = inject(Router);

  private readonly items = signal<Notification[]>([]);
  readonly unread = signal(0);
  readonly total = signal(0);
  readonly error = signal(false);
  readonly shown = computed(() => this.items().slice(0, SHOWN));
  readonly hidden = computed(() => Math.max(0, this.total() - this.shown().length));
  readonly label = computed(() =>
    this.unread() ? `Notifications, ${this.unread()} unread` : 'Notifications, none unread');

  constructor() {
    const timer = setInterval(() => void this.refresh(), POLL_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  ngOnInit(): void {
    void this.refresh();
  }

  icon(n: Notification): string {
    return ICONS[n.kind];
  }

  /** Project and date, in words. */
  detail(n: Notification): string {
    if (n.kind === 'acceptance_expiring') return `${n.projectName}: acceptance ends ${n.date}`;
    if (n.kind === 'dr_action_overdue') return `${n.projectName}: due ${n.date}`;
    return n.projectName;
  }

  async refresh(): Promise<void> {
    try {
      this.apply(await this.api.list());
      this.error.set(false);
    } catch {
      this.error.set(true);
    }
  }

  private apply(v: { unread: number; total: number; items: Notification[] }): void {
    this.items.set(v.items);
    this.unread.set(v.unread);
    this.total.set(v.total);
  }

  async open(n: Notification): Promise<void> {
    void this.router.navigate(linkOf(n), {
      queryParams: n.kind === 'acceptance_expiring' ? { select: n.refId } : undefined,
    });
    try {
      this.apply(await this.api.markRead({ keys: [n.key] }));
    } catch {
      /* the next refresh shows the truth */
    }
  }

  async markAll(): Promise<void> {
    try {
      this.apply(await this.api.markRead({ all: true }));
    } catch {
      this.error.set(true);
    }
  }
}

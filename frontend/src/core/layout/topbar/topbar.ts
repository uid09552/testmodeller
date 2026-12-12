import { ChangeDetectionStrategy, Component, HostListener, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatToolbarModule } from '@angular/material/toolbar';
import { Router, RouterLink } from '@angular/router';
import { SessionService } from '../../auth/session';
import { SearchService } from '../../search/search';
import { ThemeService, ColorScheme } from '../../ui/theme';
import { NavState } from '../nav-state';
import { BreadcrumbComponent } from './breadcrumb';
import { NotificationsComponent } from './notifications';

/** The top app bar: navigation toggle, product name, breadcrumb, global actions, user menu. */
@Component({
  selector: 'tm-topbar',
  imports: [BreadcrumbComponent, NotificationsComponent, RouterLink, MatToolbarModule, MatButtonModule, MatIconModule, MatMenuModule, MatDividerModule],
  templateUrl: './topbar.html',
  styleUrl: './topbar.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TopbarComponent {
  private readonly router = inject(Router);
  private readonly session = inject(SessionService);
  readonly nav = inject(NavState);
  readonly search = inject(SearchService);
  readonly theme = inject(ThemeService);
  readonly schemes: { value: ColorScheme; label: string; icon: string }[] = [
    { value: 'system', label: 'System', icon: 'brightness_auto' },
    { value: 'light', label: 'Light', icon: 'light_mode' },
    { value: 'dark', label: 'Dark', icon: 'dark_mode' },
  ];

  /** Ctrl+K or ⌘K opens the search from anywhere. */
  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      this.search.open();
    }
  }

  open(route: string): void {
    void this.router.navigateByUrl(route);
  }

  /** Ends the gateway session (FR-046). */
  signOut(): void {
    this.session.signOut();
  }
}

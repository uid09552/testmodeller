import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatToolbarModule } from '@angular/material/toolbar';
import { Router, RouterLink } from '@angular/router';
import { SessionService } from '../../auth/session';
import { ThemeService, ColorScheme } from '../../ui/theme';
import { NavState } from '../nav-state';
import { BreadcrumbComponent } from './breadcrumb';

/** The top app bar: navigation toggle, product name, breadcrumb, global actions, user menu. */
@Component({
  selector: 'tm-topbar',
  imports: [BreadcrumbComponent, RouterLink, MatToolbarModule, MatButtonModule, MatIconModule, MatMenuModule, MatDividerModule],
  templateUrl: './topbar.html',
  styleUrl: './topbar.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TopbarComponent {
  private readonly router = inject(Router);
  private readonly session = inject(SessionService);
  readonly nav = inject(NavState);
  readonly theme = inject(ThemeService);
  readonly schemes: { value: ColorScheme; label: string; icon: string }[] = [
    { value: 'system', label: 'System', icon: 'brightness_auto' },
    { value: 'light', label: 'Light', icon: 'light_mode' },
    { value: 'dark', label: 'Dark', icon: 'dark_mode' },
  ];

  open(route: string): void {
    void this.router.navigateByUrl(route);
  }

  /** Ends the gateway session (FR-046). */
  signOut(): void {
    this.session.signOut();
  }
}

import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatSidenavModule } from '@angular/material/sidenav';
import { RouterOutlet } from '@angular/router';
import { NavState } from './nav-state';
import { SidenavComponent } from './sidenav/sidenav';
import { TopbarComponent } from './topbar/topbar';

/** Root shell: top app bar, the navigation drawer with the project tree, and the routed page. */
@Component({
  selector: 'tm-shell',
  imports: [RouterOutlet, SidenavComponent, TopbarComponent, MatSidenavModule],
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShellComponent {
  readonly nav = inject(NavState);
}

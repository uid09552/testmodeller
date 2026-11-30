import { BreakpointObserver } from '@angular/cdk/layout';
import { toSignal } from '@angular/core/rxjs-interop';
import { ChangeDetectionStrategy, Component, effect, inject, untracked } from '@angular/core';
import { map } from 'rxjs';
import { MatSidenavModule } from '@angular/material/sidenav';
import { RouterOutlet } from '@angular/router';
import { ExplorerStore } from '../../features/explorer/state/explorer.store';
import { NavState } from './nav-state';
import { ProjectScope } from './project-scope';
import { SidenavComponent } from './sidenav/sidenav';
import { TopbarComponent } from './topbar/topbar';

/** Root shell: top app bar, the navigation drawer with the project tree, and the routed page. */
@Component({
  selector: 'tm-shell',
  imports: [RouterOutlet, SidenavComponent, TopbarComponent, MatSidenavModule],
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
  // Floating windows that sit right of the drawer follow it: no offset while it is closed or floats over the page.
  host: { '[style.--nav-offset]': 'nav.open() && !narrow() ? "var(--nav-width)" : "0px"' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShellComponent {
  readonly nav = inject(NavState);
  private readonly explorer = inject(ExplorerStore);
  private readonly scope = inject(ProjectScope);
  private readonly breakpoints = inject(BreakpointObserver);

  /** Below 56 rem the drawer would take more than a third of the window: it floats over the page and starts closed. */
  readonly narrow = toSignal(
    this.breakpoints.observe('(max-width: 56rem)').pipe(map(s => s.matches)),
    { initialValue: this.breakpoints.isMatched('(max-width: 56rem)') },
  );

  constructor() {
    // Going narrow closes the drawer, going wide opens it again; in between the menu button decides.
    effect(() => { const n = this.narrow(); untracked(() => this.nav.open.set(!n)); });
    // The cross-project pages look at the project selected in the tree.
    effect(() => {
      const id = this.explorer.selectedProject()?.id;
      if (id) untracked(() => this.scope.projectId.set(id));
    });
  }
}

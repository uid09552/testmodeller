import { ChangeDetectionStrategy, Component, effect, inject, untracked } from '@angular/core';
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
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShellComponent {
  readonly nav = inject(NavState);
  private readonly explorer = inject(ExplorerStore);
  private readonly scope = inject(ProjectScope);

  constructor() {
    // The cross-project pages look at the project selected in the tree.
    effect(() => {
      const id = this.explorer.selectedProject()?.id;
      if (id) untracked(() => this.scope.projectId.set(id));
    });
  }
}

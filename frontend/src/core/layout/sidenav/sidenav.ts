import { ChangeDetectionStrategy, Component } from '@angular/core';
import { ExplorerTreeComponent } from '../../../features/explorer/components/explorer-tree/explorer-tree';

/** The left drawer: the Explorer. It is the same on every page and has the project tree. */
@Component({
  selector: 'tm-sidenav',
  imports: [ExplorerTreeComponent],
  templateUrl: './sidenav.html',
  styleUrl: './sidenav.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SidenavComponent {}

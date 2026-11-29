import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { IxModule } from '@siemens/ix-angular';
import {
  iconAi,
  iconCogwheel,
  iconHealth,
  iconDocumentSuccess,
} from '@siemens/ix-icons/icons';
import { ExplorerTreeComponent } from '../../../features/explorer/components/explorer-tree/explorer-tree';

export interface NavItem {
  label: string;
  /** An iX icon (from `@siemens/ix-icons/icons`). */
  icon: string;
  route: string;
  exact?: boolean;
}

export interface NavGroup {
  label: string;
  icon: string;
  items: Pick<NavItem, 'label' | 'route'>[];
}

// The nav bar has three parts, top to bottom: the project tree (every project is an IT service,
// with its models, threat model and disaster recovery plan below it, ADR 0004 and 0033), the views
// that cut across projects, grouped by what they are for, and Settings at the bottom.
const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Testing', icon: iconDocumentSuccess,
    items: [
      { label: 'Test Cases', route: '/test-cases' },
      { label: 'Coverage', route: '/coverage' },
      { label: 'Traceability', route: '/traceability' },
    ],
  },
  {
    label: 'Resilience', icon: iconHealth,
    items: [{ label: 'DR Cockpit', route: '/disaster-recovery/cockpit' }],
  },
  {
    label: 'AI', icon: iconAi,
    items: [{ label: 'AI Proposals', route: '/proposals' }],
  },
];

const BOTTOM_ITEMS: NavItem[] = [{ label: 'Settings', icon: iconCogwheel, route: '/settings' }];

/** The left navigation: an `ix-menu` whose main content is the project tree. */
@Component({
  selector: 'tm-sidenav',
  imports: [RouterLink, RouterLinkActive, ExplorerTreeComponent, IxModule],
  templateUrl: './sidenav.html',
  styleUrl: './sidenav.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `ix-application` places this host in its menu area.
  host: { slot: 'menu' },
})
export class SidenavComponent {
  readonly groups = NAV_GROUPS;
  readonly bottomItems = BOTTOM_ITEMS;

  /** Mirrors the menu's own expanded state. */
  readonly expanded = signal(true);

  /**
   * The tree is the nav's main content, so it is always shown — there is no
   * separate toggle. Collapsing the menu to icons is what hides it, because at
   * that width there is no room for a tree.
   */
  showTree(): boolean {
    return this.expanded();
  }

  onExpandChange(event: Event): void {
    this.expanded.set(!!(event as CustomEvent<boolean>).detail);
  }
}

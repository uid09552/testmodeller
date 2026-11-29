import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { ExplorerTreeComponent } from '../../../features/explorer/components/explorer-tree/explorer-tree';

export interface NavItem {
  label: string;
  /** A Material Symbols icon name. */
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
    label: 'Testing', icon: 'fact_check',
    items: [
      { label: 'Test Cases', route: '/test-cases' },
      { label: 'Coverage', route: '/coverage' },
      { label: 'Traceability', route: '/traceability' },
    ],
  },
  {
    label: 'Resilience', icon: 'health_and_safety',
    items: [{ label: 'DR Cockpit', route: '/disaster-recovery/cockpit' }],
  },
  {
    label: 'AI', icon: 'auto_awesome',
    items: [{ label: 'AI Proposals', route: '/proposals' }],
  },
];

const BOTTOM_ITEMS: NavItem[] = [{ label: 'Settings', icon: 'settings', route: '/settings' }];

/** The left navigation drawer: the project tree first, then the cross-cutting views. */
@Component({
  selector: 'tm-sidenav',
  imports: [RouterLink, RouterLinkActive, ExplorerTreeComponent, MatListModule, MatIconModule],
  templateUrl: './sidenav.html',
  styleUrl: './sidenav.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SidenavComponent {
  readonly groups = NAV_GROUPS;
  readonly bottomItems = BOTTOM_ITEMS;
}

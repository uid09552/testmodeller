import { Routes } from '@angular/router';

/** `/disaster-recovery/…` (ADR 0032); each entry of the menu category is one route. */
export const drRoutes: Routes = [
  { path: '', redirectTo: 'cockpit', pathMatch: 'full' },
  {
    path: 'cockpit',
    data: { breadcrumb: 'Cockpit' },
    loadComponent: () => import('./pages/dr-cockpit-page').then(m => m.DrCockpitPageComponent),
  },
  {
    path: 'services',
    data: { breadcrumb: 'IT services' },
    loadComponent: () => import('./pages/dr-services-page').then(m => m.DrServicesPageComponent),
  },
  ...(['elements', 'disruptions', 'runbooks', 'tests', 'action-items'] as const).map(kind => ({
    path: kind,
    data: { kind, breadcrumb: { elements: 'Elements', disruptions: 'Disruptions', runbooks: 'Runbooks',
      tests: 'DR tests', 'action-items': 'Action items' }[kind] },
    loadComponent: () => import('./pages/dr-items-page').then(m => m.DrItemsPageComponent),
  })),
  {
    path: 'runs',
    data: { breadcrumb: 'Recovery runs' },
    loadComponent: () => import('./pages/dr-runs-page').then(m => m.DrRunsPageComponent),
  },
];

import { Routes } from '@angular/router';
import { KINDS } from './state/dr-config';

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
  {
    path: 'guide',
    data: { breadcrumb: 'Guide' },
    loadComponent: () => import('./pages/dr-guide-page').then(m => m.DrGuidePageComponent),
  },
  {
    path: 'business-impacts',
    data: { breadcrumb: 'Business impact' },
    loadComponent: () => import('./pages/dr-bia-page').then(m => m.DrBiaPageComponent),
  },
  ...(['elements', 'dependencies', 'disruptions', 'strategies', 'runbooks',
    'roles', 'communication-rules', 'tests', 'action-items'] as const).map(kind => ({
    path: kind,
    data: { kind, breadcrumb: KINDS[kind].title },
    loadComponent: () => import('./pages/dr-items-page').then(m => m.DrItemsPageComponent),
  })),
  {
    path: 'diagram',
    data: { breadcrumb: 'Diagram' },
    loadComponent: () => import('./pages/dr-diagram-page').then(m => m.DrDiagramPageComponent),
  },
  {
    path: 'analysis',
    data: { breadcrumb: 'Analysis' },
    loadComponent: () => import('./pages/dr-analysis-page').then(m => m.DrAnalysisPageComponent),
  },
  {
    path: 'plan',
    data: { breadcrumb: 'Plan' },
    loadComponent: () => import('./pages/dr-plan-page').then(m => m.DrPlanPageComponent),
  },
  {
    path: 'runs',
    data: { breadcrumb: 'Recovery runs' },
    loadComponent: () => import('./pages/dr-runs-page').then(m => m.DrRunsPageComponent),
  },
];

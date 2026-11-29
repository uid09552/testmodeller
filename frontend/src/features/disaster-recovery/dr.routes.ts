import { Routes } from '@angular/router';
import { KINDS } from './state/dr-config';

const guide = () => import('./pages/dr-guide-page').then(m => m.DrGuidePageComponent);

/**
 * `/disaster-recovery/…` (ADR 0032, 0033). Everything is
 * below `:projectId`, the IT service, and each guide stage is a route of its own.
 */
export const drRoutes: Routes = [
  // The list of IT services is the Explorer: a project is an IT service.
  { path: '', redirectTo: '/explorer', pathMatch: 'full' },
  { path: 'cockpit', redirectTo: '/explorer', pathMatch: 'full' },
  {
    path: ':projectId',
    data: { breadcrumb: 'IT service' },
    loadComponent: () => import('./pages/dr-shell').then(m => m.DrShellComponent),
    children: [
      { path: '', redirectTo: 'guide', pathMatch: 'full' },
      { path: 'guide', data: { breadcrumb: 'Guide' }, loadComponent: guide },
      { path: 'guide/:stage', data: { breadcrumb: 'Guide' }, loadComponent: guide },
      {
        path: 'business-impacts',
        data: { breadcrumb: 'Business impact' },
        loadComponent: () => import('./pages/dr-bia-page').then(m => m.DrBiaPageComponent),
      },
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
      ...(['elements', 'dependencies', 'disruptions', 'strategies', 'runbooks', 'roles',
        'communication-rules', 'tests', 'action-items'] as const).map(kind => ({
        path: kind,
        data: { kind, breadcrumb: KINDS[kind].title },
        loadComponent: () => import('./pages/dr-items-page').then(m => m.DrItemsPageComponent),
      })),
    ],
  },
];

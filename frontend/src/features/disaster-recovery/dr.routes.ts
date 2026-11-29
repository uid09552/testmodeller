import { Routes } from '@angular/router';
import { KINDS } from './state/dr-config';

const guide = () => import('./pages/dr-guide-page').then(m => m.DrGuidePageComponent);

/**
 * `/disaster-recovery/…` (ADR 0032, 0033). The cockpit lists the projects; everything else is
 * below `:projectId`, the IT service, and each guide stage is a route of its own.
 */
export const drRoutes: Routes = [
  { path: '', redirectTo: 'cockpit', pathMatch: 'full' },
  {
    path: 'cockpit',
    data: { breadcrumb: 'Cockpit' },
    loadComponent: () => import('./pages/dr-cockpit-page').then(m => m.DrCockpitPageComponent),
  },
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

/** The pages of an IT service, in the order the project tree lists them. */
export const DR_PAGES: { key: string; label: string }[] = [
  { key: 'guide', label: 'Guide' },
  { key: 'business-impacts', label: 'Business impact' },
  { key: 'elements', label: 'Elements' },
  { key: 'dependencies', label: 'Dependencies' },
  { key: 'diagram', label: 'Diagram' },
  { key: 'disruptions', label: 'Disruptions' },
  { key: 'strategies', label: 'Strategies' },
  { key: 'runbooks', label: 'Runbooks' },
  { key: 'roles', label: 'Roles' },
  { key: 'communication-rules', label: 'Communication rules' },
  { key: 'tests', label: 'DR tests' },
  { key: 'action-items', label: 'Action items' },
  { key: 'analysis', label: 'Analysis' },
  { key: 'plan', label: 'Plan' },
  { key: 'runs', label: 'Recovery runs' },
];

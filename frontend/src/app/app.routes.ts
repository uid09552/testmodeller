import { Routes } from '@angular/router';
import { ShellComponent } from '../core/layout/shell';

export const routes: Routes = [
  {
    path: '',
    component: ShellComponent,
    children: [
      {
        path: '',
        redirectTo: 'explorer',
        pathMatch: 'full',
      },
      {
        path: 'explorer',
        data: { breadcrumb: 'Explorer' },
        loadChildren: () =>
          import('../features/explorer/explorer.routes').then((m) => m.explorerRoutes),
      },
      {
        path: 'models',
        data: { breadcrumb: 'Models' },
        loadChildren: () =>
          import('../features/models/models.routes').then((m) => m.modelRoutes),
      },
      {
        path: 'test-cases',
        data: { breadcrumb: 'Test Cases' },
        loadChildren: () =>
          import('../features/test-cases/test-cases.routes').then((m) => m.testCaseRoutes),
      },
      {
        path: 'coverage',
        data: { breadcrumb: 'Coverage' },
        loadComponent: () =>
          import('../features/coverage/coverage-dashboard').then((m) => m.CoverageDashboardComponent),
      },
      {
        path: 'audit',
        data: { breadcrumb: 'Audit log' },
        loadComponent: () =>
          import('../features/audit/audit-page').then((m) => m.AuditPageComponent),
      },
      {
        path: 'trends',
        data: { breadcrumb: 'Trends' },
        loadComponent: () =>
          import('../features/trends/trends-page').then((m) => m.TrendsPageComponent),
      },
      {
        path: 'traceability',
        data: { breadcrumb: 'Traceability' },
        loadComponent: () =>
          import('../features/traceability/pages/traceability-page').then((m) => m.TraceabilityPageComponent),
      },
      {
        path: 'threat-modeling',
        data: { breadcrumb: 'Threat Modeling' },
        loadChildren: () =>
          import('../features/threat-model/threat-model.routes').then((m) => m.threatModelRoutes),
      },
      {
        path: 'disaster-recovery',
        data: { breadcrumb: 'Disaster recovery' },
        loadChildren: () =>
          import('../features/disaster-recovery/dr.routes').then((m) => m.drRoutes),
      },
      // The AI proposals page is gone (ADR 0039): proposals are decided in the AI chats.
      { path: 'proposals', redirectTo: 'explorer', pathMatch: 'full' },
      {
        path: 'settings',
        data: { breadcrumb: 'Settings' },
        loadComponent: () =>
          import('../features/settings/pages/settings-page').then((m) => m.SettingsPageComponent),
      },
      {
        path: 'profile',
        data: { breadcrumb: 'Profile' },
        loadComponent: () =>
          import('../features/settings/pages/profile-page').then((m) => m.ProfilePageComponent),
      },
    ],
  },
];

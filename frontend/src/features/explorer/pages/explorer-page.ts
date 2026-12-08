import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { DrIndex } from '../../disaster-recovery/state/dr-index';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { scoreVariant } from '../../disaster-recovery/state/dr-config';
import { EmptyStateComponent } from '../../../shared/components/empty-state/empty-state';
import { MessageBarComponent } from '../../../shared/components/message-bar/message-bar';
import { PageHeaderComponent } from '../../../shared/components/page-header/page-header';
import { StatusPillComponent } from '../../../shared/components/status-pill/status-pill';
import {
  ExplorerStore, ExplorerComponent, ExplorerFeature, ExplorerModel,
} from '../state/explorer.store';

/**
 * Detail view for whatever the nav-bar tree has selected.
 *
 * The tree itself lives in the nav bar (ADR 0004), and models open straight in
 * the editor, so this page covers projects, components and features only.
 */
@Component({
  selector: 'tm-explorer-page',
  imports: [
    MatButtonModule, MatCardModule, MatIconModule, MatMenuModule, RouterLink,
    EmptyStateComponent, MessageBarComponent, PageHeaderComponent, StatusPillComponent,
  ],
  templateUrl: './explorer-page.html',
  styleUrl:    './explorer-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExplorerPageComponent {
  readonly store  = inject(ExplorerStore);
  private readonly router = inject(Router);
  readonly dr = inject(DrIndex);

  /** Disaster recovery readiness per project that has a plan (ADR 0044); a project without a plan is absent. */
  readonly readiness = this.dr.plans;
  readonly variant = scoreVariant;

  /** Creates the disaster recovery plan of a project and opens it. */
  async createDr(project: { id: string }): Promise<void> {
    try {
      await this.dr.create(project.id);
      this.store.error.set(null);
      void this.router.navigate(['/disaster-recovery', project.id, 'guide']);
    } catch (e) {
      this.store.error.set(errorMessage(e));
    }
  }

  readonly selProject   = this.store.selectedProject;
  readonly selComponent = this.store.selectedComponent;
  readonly selFeature   = this.store.selectedFeature;

  /** Open a model in the editor, carrying the feature context with it. */
  openModel(model: ExplorerModel, _feature: ExplorerFeature): void {
    void this.router.navigate(['/models', model.id]);
  }

  selectProject(project: { id: string }): void {
    this.store.select({ kind: 'project', projectId: project.id });
  }

  selectComponent(component: ExplorerComponent): void {
    const p = this.selProject();
    if (p) this.store.select({ kind: 'component', projectId: p.id, componentId: component.id });
  }

  selectFeature(component: ExplorerComponent, feature: ExplorerFeature): void {
    const p = this.selProject();
    if (p) {
      this.store.select({
        kind: 'feature', projectId: p.id, componentId: component.id, featureId: feature.id,
      });
    }
  }
}

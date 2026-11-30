import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { CockpitRow, DrApi } from '../../../core/api/dr-api';
import { ExplorerStore } from '../../explorer/state/explorer.store';

/**
 * Which projects have a disaster recovery plan, and how ready each is (the cockpit), for the project tree, the Explorer
 * page and the search. A project has a plan only when it was created (ADR 0044). Kept current by `create` and
 * `remove`, and re-read when the projects change.
 */
@Injectable({ providedIn: 'root' })
export class DrIndex {
  private readonly api = inject(DrApi);
  private readonly explorer = inject(ExplorerStore);

  /** Project id → its row in the cockpit; a project without a plan is absent. Empty while unknown or unreadable. */
  readonly plans = signal<ReadonlyMap<string, CockpitRow>>(new Map());

  constructor() {
    effect(() => {
      this.explorer.projects();
      untracked(() => void this.refresh());
    });
  }

  has(projectId: string): boolean {
    return this.plans().has(projectId);
  }

  async refresh(): Promise<void> {
    try {
      const c = await this.api.cockpit();
      this.plans.set(new Map(c.services.map(s => [s.serviceId, s as CockpitRow])));
    } catch {
      this.plans.set(new Map());
    }
  }

  /** Creates the plan of a project. */
  async create(projectId: string): Promise<void> {
    await this.api.createPlan(projectId);
    await this.refresh();
  }

  /** Deletes the plan of a project with everything in it. */
  async remove(projectId: string): Promise<void> {
    await this.api.deletePlan(projectId);
    await this.refresh();
  }
}

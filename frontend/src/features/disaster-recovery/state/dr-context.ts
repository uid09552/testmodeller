import { inject, Injectable, signal } from '@angular/core';
import { ApiError } from '../../../core/api/api-error';
import { DrApi, DrService, Readiness } from '../../../core/api/dr-api';
import { errorMessage } from '../../threat-model/state/threat-model.store';
import { Facts, factsOf } from './dr-guide';

/** A reading of the plan younger than this is reused when the user only moves between pages. */
const FACTS_FRESH_MS = 4000;

/**
 * The IT service the disaster recovery pages work on: the project in the route
 * (`/disaster-recovery/:projectId/…`, ADR 0033). `DrShell` sets it from the URL. It also holds what the plan
 * contains (counts and readiness), which the guide judges its stages by and the tabs show as status circles.
 */
@Injectable({ providedIn: 'root' })
export class DrContext {
  private readonly api = inject(DrApi);

  /** The project id from the route. */
  readonly selectedId = signal<string | null>(null);
  /** The project as an IT service: name, owner, criticality, objectives. */
  readonly selected = signal<DrService | null>(null);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);
  /** The project exists but has no disaster recovery plan yet (404, ADR 0044): the view offers to create one. */
  readonly noPlan = signal(false);

  /** What the plan holds, counted from its items; null until read. */
  readonly facts = signal<Facts | null>(null);
  readonly readiness = signal<Readiness | null>(null);
  readonly factsError = signal<string | null>(null);
  private factsAt = 0;

  /** Switches to another project; the pages reload through their `selectedId` effects. */
  setProject(id: string | null): void {
    if (id === this.selectedId()) return;
    this.selected.set(null);
    this.noPlan.set(false);
    this.facts.set(null);
    this.readiness.set(null);
    this.factsAt = 0;
    this.loaded.set(false);
    this.selectedId.set(id);
    void this.load();
  }

  async load(): Promise<void> {
    const id = this.selectedId();
    if (!id) return;
    try {
      const s = await this.api.getService(id);
      if (this.selectedId() === id) {
        this.selected.set(s);
        this.noPlan.set(false);
        this.error.set(null);
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        // The project has no plan (or is gone): the view says so and offers to create the plan.
        if (this.selectedId() === id) { this.selected.set(null); this.noPlan.set(true); this.error.set(null); }
      } else {
        this.error.set(errorMessage(e));
      }
    } finally {
      this.loaded.set(true);
    }
  }

  /** Counts what the stages and tabs need; `force` after a change, otherwise a recent reading is kept. */
  async reloadFacts(force = true): Promise<void> {
    const service = this.selected();
    if (!service) return;
    if (!force && this.facts() && Date.now() - this.factsAt < FACTS_FRESH_MS) return;
    try {
      const list = (k: Parameters<DrApi['listItems']>[1]) => this.api.listItems(service.id, k);
      const [impacts, elements, deps, disr, strat, runbooks, roles, rules, tests, versions, readiness] =
        await Promise.all([
          list('business-impacts'), list('elements'), list('dependencies'), list('disruptions'),
          list('strategies'), list('runbooks'), list('roles'), list('communication-rules'), list('tests'),
          this.api.planVersions(service.id), this.api.readiness(service.id),
        ]);
      if (this.selectedId() !== service.id) return;
      this.readiness.set(readiness);
      this.facts.set(factsOf(service, { impacts, elements, deps, disr, strat, runbooks, roles, rules, tests, versions }));
      this.factsAt = Date.now();
      this.factsError.set(null);
    } catch (e) {
      this.factsError.set(errorMessage(e));
    }
  }
}

import { inject, Injectable, signal } from '@angular/core';
import { DrApi, DrService } from '../../../core/api/dr-api';
import { errorMessage } from '../../threat-model/state/threat-model.store';

/**
 * The IT service the disaster recovery pages work on: the project in the route
 * (`/disaster-recovery/:projectId/…`, ADR 0033). `DrShell` sets it from the URL.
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

  /** Switches to another project; the pages reload through their `selectedId` effects. */
  setProject(id: string | null): void {
    if (id === this.selectedId()) return;
    this.selected.set(null);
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
        this.error.set(null);
      }
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loaded.set(true);
    }
  }
}

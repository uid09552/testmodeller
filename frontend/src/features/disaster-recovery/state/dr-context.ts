import { inject, Injectable, computed, signal } from '@angular/core';
import { DrApi, DrService } from '../../../core/api/dr-api';
import { errorMessage } from '../../threat-model/state/threat-model.store';

/** The tenant's IT services and the one the item pages work on. */
@Injectable({ providedIn: 'root' })
export class DrContext {
  private readonly api = inject(DrApi);

  readonly services = signal<DrService[]>([]);
  readonly selectedId = signal<string | null>(null);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly selected = computed(() => this.services().find(s => s.id === this.selectedId()) ?? null);

  async load(): Promise<void> {
    try {
      const all = await this.api.listServices();
      this.services.set(all);
      if (!all.some(s => s.id === this.selectedId())) this.selectedId.set(all[0]?.id ?? null);
      this.error.set(null);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loaded.set(true);
    }
  }

  select(id: string | null): void {
    this.selectedId.set(id);
  }
}

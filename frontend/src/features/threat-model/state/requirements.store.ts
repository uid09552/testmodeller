import { computed, inject, Injectable, signal } from '@angular/core';
import {
  RequirementCatalog, RequirementCatalogInput, RequirementMapping, RequirementMappingInput, RequirementsApi,
} from '../../../core/api/requirements-api';
import { errorMessage } from './threat-model.store';

/**
 * Requirement catalogues of the tenant and the mapping of the open threat model (ADR 0052). The catalogues are
 * the tenant's, so they are read on their own; the mapping is read per threat model.
 */
@Injectable({ providedIn: 'root' })
export class RequirementsStore {
  private readonly api = inject(RequirementsApi);
  private tm: string | null = null;

  readonly catalogs = signal<RequirementCatalog[]>([]);
  readonly rows = signal<RequirementMapping[]>([]);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);

  /** Items with a verified control linked, and all items. */
  readonly covered = computed(() => this.rows().filter(r => r.covered).length);

  async load(tm: string): Promise<void> {
    this.tm = tm;
    this.error.set(null);
    try {
      const [catalogs, rows] = await Promise.all([this.api.catalogs(), this.api.mapping(tm)]);
      if (this.tm !== tm) return;
      this.catalogs.set(catalogs);
      this.rows.set(rows);
      this.loaded.set(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  private async reload(): Promise<void> {
    if (this.tm) await this.load(this.tm);
  }

  async set(row: RequirementMapping, patch: Partial<RequirementMappingInput>): Promise<void> {
    if (!this.tm) return;
    const input: RequirementMappingInput = {
      status: row.status, note: row.note ?? '', threatIds: row.threatIds, controlIds: row.controlIds, ...patch,
    };
    this.error.set(null);
    try {
      const saved = await this.api.setMapping(this.tm, row.itemId, input);
      this.rows.update(all => all.map(r => (r.itemId === saved.itemId ? saved : r)));
    } catch (e) {
      this.error.set(errorMessage(e));
      await this.reload();
    }
  }

  async createCatalog(input: RequirementCatalogInput): Promise<void> {
    await this.api.createCatalog(input);
    await this.reload();
  }

  async importItems(id: string, csv: string): Promise<void> {
    await this.api.importItems(id, csv);
    await this.reload();
  }

  async removeCatalog(id: string): Promise<void> {
    await this.api.removeCatalog(id);
    await this.reload();
  }
}

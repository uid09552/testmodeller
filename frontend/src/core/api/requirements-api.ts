import { inject, Injectable } from '@angular/core';
import { ApiClient } from './api-client';
import type { components } from './generated/openapi';

type Schemas = components['schemas'];

/** Requirement catalogues and the mapping of a threat model (tag `Requirements`, ADR 0052). */
export type RequirementCatalog = Schemas['RequirementCatalog'];
export type RequirementCatalogInput = Schemas['RequirementCatalogInput'];
export type RequirementCatalogDetail = Schemas['RequirementCatalogDetail'];
export type RequirementMapping = Schemas['RequirementMapping'];
export type RequirementMappingInput = Schemas['RequirementMappingInput'];
export type RequirementStatus = Schemas['RequirementStatus'];
export type RequirementReport = Schemas['RequirementReport'];

@Injectable({ providedIn: 'root' })
export class RequirementsApi {
  private readonly api = inject(ApiClient);

  catalogs(): Promise<RequirementCatalog[]> {
    return this.api.get<RequirementCatalog[]>('/requirement-catalogs');
  }

  createCatalog(input: RequirementCatalogInput): Promise<RequirementCatalog> {
    return this.api.post<RequirementCatalog>('/requirement-catalogs', input);
  }

  importItems(id: string, csv: string): Promise<RequirementCatalog> {
    return this.api.post<RequirementCatalog>(`/requirement-catalogs/${id}/import`, { csv });
  }

  removeCatalog(id: string): Promise<void> {
    return this.api.delete<void>(`/requirement-catalogs/${id}`);
  }

  mapping(tm: string): Promise<RequirementMapping[]> {
    return this.api.get<RequirementMapping[]>(`/threat-models/${tm}/requirements`);
  }

  setMapping(tm: string, itemId: string, input: RequirementMappingInput): Promise<RequirementMapping> {
    return this.api.put<RequirementMapping>(`/threat-models/${tm}/requirements/${itemId}`, input);
  }

  report(tm: string): Promise<RequirementReport> {
    return this.api.get<RequirementReport>(`/threat-models/${tm}/requirements/report`);
  }
}

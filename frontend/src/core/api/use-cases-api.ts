import { inject, Injectable } from '@angular/core';
import { ApiClient } from './api-client';
import type { components } from './generated/openapi';

type Schemas = components['schemas'];

/** Use cases of a threat model and their misuse view (tag `UseCases`, ADR 0053). */
export type UseCase = Schemas['UseCase'];
export type UseCaseInput = Schemas['UseCaseInput'];
export type UseCaseStep = Schemas['UseCaseStep'];
export type UseCaseDraft = Schemas['UseCaseDraft'];
export type UseCaseMisuse = Schemas['UseCaseMisuse'];

@Injectable({ providedIn: 'root' })
export class UseCasesApi {
  private readonly api = inject(ApiClient);

  list(tm: string): Promise<UseCase[]> {
    return this.api.get<UseCase[]>(`/threat-models/${tm}/use-cases`);
  }

  create(tm: string, input: UseCaseInput): Promise<UseCase> {
    return this.api.post<UseCase>(`/threat-models/${tm}/use-cases`, input);
  }

  update(tm: string, id: string, input: UseCaseInput): Promise<UseCase> {
    return this.api.put<UseCase>(`/threat-models/${tm}/use-cases/${id}`, input);
  }

  remove(tm: string, id: string): Promise<void> {
    return this.api.delete<void>(`/threat-models/${tm}/use-cases/${id}`);
  }

  misuse(tm: string, id: string): Promise<UseCaseMisuse> {
    return this.api.get<UseCaseMisuse>(`/threat-models/${tm}/use-cases/${id}/misuse`);
  }

  derive(tm: string): Promise<UseCaseDraft[]> {
    return this.api.post<UseCaseDraft[]>(`/threat-models/${tm}/use-cases/derive`, {});
  }
}

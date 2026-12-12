import { inject, Injectable } from '@angular/core';
import { ApiClient } from './api-client';
import type { components } from './generated/openapi';

type Schemas = components['schemas'];

/** CI results pull of a project (tag `CiConnection` in openapi.yaml, ADR 0079). */
export type CiProvider = Schemas['CiConnection']['provider'];
export type CiConnection = Schemas['CiConnection'];
export type CiConnectionInput = Schemas['CiConnectionInput'];
export type CiSyncResult = Schemas['CiSyncResult'];

@Injectable({ providedIn: 'root' })
export class CiApi {
  private readonly api = inject(ApiClient);

  /** The connection, or a 404 `ApiError` when the project has none. */
  get(projectId: string): Promise<CiConnection> {
    return this.api.get<CiConnection>(`/projects/${projectId}/ci`);
  }

  save(projectId: string, input: CiConnectionInput): Promise<CiConnection> {
    return this.api.put<CiConnection>(`/projects/${projectId}/ci`, input);
  }

  remove(projectId: string): Promise<void> {
    return this.api.delete(`/projects/${projectId}/ci`);
  }

  /** Reads the newest artefact now; a failure is an `ApiError` (502) and is also on the connection. */
  sync(projectId: string): Promise<CiSyncResult> {
    return this.api.post<CiSyncResult>(`/projects/${projectId}/ci/sync`);
  }
}

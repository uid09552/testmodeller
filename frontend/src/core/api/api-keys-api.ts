import { inject, Injectable } from '@angular/core';
import { ApiClient } from './api-client';
import { ApiKey, ApiKeyCreated, ApiKeyInput } from './api.types';

/**
 * The caller's own API keys for the MCP endpoint (tag `ApiKeys` in
 * openapi.yaml; 08-usermanagement.md → API keys).
 */
@Injectable({ providedIn: 'root' })
export class ApiKeysApi {
  private readonly api = inject(ApiClient);

  /** `GET /me/api-keys` */
  list(): Promise<ApiKey[]> {
    return this.api.get<ApiKey[]>('/me/api-keys');
  }

  /** `POST /me/api-keys` — the response is the only time the key is returned. */
  create(input: ApiKeyInput): Promise<ApiKeyCreated> {
    return this.api.post<ApiKeyCreated>('/me/api-keys', input);
  }

  /** `DELETE /me/api-keys/{id}` */
  revoke(id: string): Promise<void> {
    return this.api.delete(`/me/api-keys/${encodeURIComponent(id)}`);
  }
}

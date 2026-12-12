import { inject, Injectable } from '@angular/core';
import { ApiClient } from './api-client';
import type { components } from './generated/openapi';

type Schemas = components['schemas'];

/** The notifications centre of the signed-in user (tag `Notifications` in openapi.yaml, ADR 0081). */
export type Notification = Schemas['Notification'];
export type Notifications = Schemas['Notifications'];

@Injectable({ providedIn: 'root' })
export class NotificationsApi {
  private readonly api = inject(ApiClient);

  list(mine = false): Promise<Notifications> {
    return this.api.get<Notifications>('/me/notifications', { params: { mine: mine || undefined } });
  }

  /** Marks the given keys, or everything, as read; answers the list. */
  markRead(input: { keys?: string[]; all?: boolean }): Promise<Notifications> {
    return this.api.post<Notifications>('/me/notifications/read', input);
  }
}

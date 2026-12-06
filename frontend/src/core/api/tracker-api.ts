import { inject, Injectable } from '@angular/core';
import { ApiClient } from './api-client';
import type { components } from './generated/openapi';

type Schemas = components['schemas'];

/** Issue tracker of a project (tag `Tracker` in openapi.yaml, ADR 0048). */
export type TrackerProvider = Schemas['Tracker']['provider'];
export type Tracker = Schemas['Tracker'];
export type TrackerInput = Schemas['TrackerInput'];
export type TrackerWithHook = Schemas['TrackerWithHook'];
export type TrackerTest = Schemas['TrackerTest'];
export type TrackerTicket = Schemas['TrackerTicket'];
export type TrackerSync = Schemas['TrackerSync'];
export type TicketKind = Schemas['TrackerTicketInput']['kind'];

@Injectable({ providedIn: 'root' })
export class TrackerApi {
  private readonly api = inject(ApiClient);

  /** The connection, or a 404 `ApiError` when the project has none. */
  get(projectId: string): Promise<Tracker> {
    return this.api.get<Tracker>(`/projects/${projectId}/tracker`);
  }

  /** Creates (answer carries `hookPath`, once) or replaces the connection. */
  save(projectId: string, input: TrackerInput): Promise<Tracker | TrackerWithHook> {
    return this.api.put<Tracker | TrackerWithHook>(`/projects/${projectId}/tracker`, input);
  }

  remove(projectId: string): Promise<void> {
    return this.api.delete(`/projects/${projectId}/tracker`);
  }

  test(projectId: string): Promise<TrackerTest> {
    return this.api.post<TrackerTest>(`/projects/${projectId}/tracker/test`);
  }

  rotateHook(projectId: string): Promise<TrackerWithHook> {
    return this.api.post<TrackerWithHook>(`/projects/${projectId}/tracker/rotate-hook`);
  }

  tickets(projectId: string): Promise<TrackerTicket[]> {
    return this.api.get<TrackerTicket[]>(`/projects/${projectId}/tracker/tickets`);
  }

  createTicket(projectId: string, kind: TicketKind, targetId: string): Promise<TrackerTicket> {
    return this.api.post<TrackerTicket>(`/projects/${projectId}/tracker/tickets`, { kind, targetId });
  }

  removeTicket(projectId: string, ticketId: string): Promise<void> {
    return this.api.delete(`/projects/${projectId}/tracker/tickets/${ticketId}`);
  }

  sync(projectId: string): Promise<TrackerSync> {
    return this.api.post<TrackerSync>(`/projects/${projectId}/tracker/sync`);
  }
}

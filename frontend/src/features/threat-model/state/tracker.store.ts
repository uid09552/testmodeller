import { inject, Injectable, signal } from '@angular/core';
import { ApiError } from '../../../core/api/api-error';
import {
  TicketKind, Tracker, TrackerApi, TrackerTicket,
} from '../../../core/api/tracker-api';

/**
 * The issue tracker connection and the tickets of one project (ADR 0048), provided by the
 * workspace page next to the threat model store. A project without a connection is a normal
 * state (`tracker` is null), not an error.
 */
@Injectable({ providedIn: 'root' })
export class TrackerStore {
  private readonly api = inject(TrackerApi);

  readonly projectId = signal<string | null>(null);
  readonly tracker = signal<Tracker | null>(null);
  readonly tickets = signal<TrackerTicket[]>([]);
  readonly error = signal<string | null>(null);

  async load(projectId: string): Promise<void> {
    this.projectId.set(projectId);
    this.tracker.set(null);
    this.tickets.set([]);
    this.error.set(null);
    try {
      this.tracker.set(await this.api.get(projectId));
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) this.error.set(message(e));
      return;
    }
    await this.loadTickets();
  }

  async loadTickets(): Promise<void> {
    const id = this.projectId();
    if (!id) return;
    try {
      this.tickets.set(await this.api.tickets(id));
    } catch (e) {
      this.error.set(message(e));
    }
  }

  /** The connection changed in the dialog (saved, removed). */
  async reload(): Promise<void> {
    const id = this.projectId();
    if (id) await this.load(id);
  }

  ticketOf(kind: TicketKind, id: string | undefined): TrackerTicket | undefined {
    if (!id) return undefined;
    return this.tickets().find(t => (kind === 'threat' ? t.threatId : t.controlId) === id);
  }

  async create(kind: TicketKind, targetId: string): Promise<TrackerTicket> {
    const id = this.projectId();
    if (!id) throw new Error('No project');
    const ticket = await this.api.createTicket(id, kind, targetId);
    this.tickets.update(all => [...all, ticket]);
    return ticket;
  }

  async unlink(ticket: TrackerTicket): Promise<void> {
    const id = this.projectId();
    if (!id) return;
    await this.api.removeTicket(id, ticket.id);
    this.tickets.update(all => all.filter(t => t.id !== ticket.id));
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

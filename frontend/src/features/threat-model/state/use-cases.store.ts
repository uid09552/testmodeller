import { inject, Injectable, signal } from '@angular/core';
import { UseCase, UseCaseDraft, UseCaseInput, UseCaseMisuse, UseCasesApi } from '../../../core/api/use-cases-api';
import { errorMessage } from './threat-model.store';

/** Use cases of the open threat model (ADR 0053). */
@Injectable({ providedIn: 'root' })
export class UseCasesStore {
  private readonly api = inject(UseCasesApi);
  private tm: string | null = null;

  readonly items = signal<UseCase[]>([]);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);

  async load(tm: string): Promise<void> {
    this.tm = tm;
    this.error.set(null);
    try {
      const items = await this.api.list(tm);
      if (this.tm === tm) { this.items.set(items); this.loaded.set(true); }
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  /** Creates (no id) or replaces a use case and returns it. */
  async save(input: UseCaseInput, id?: string): Promise<UseCase | null> {
    if (!this.tm) return null;
    this.error.set(null);
    try {
      const saved = id ? await this.api.update(this.tm, id, input) : await this.api.create(this.tm, input);
      this.items.update(all => id ? all.map(u => (u.id === id ? saved : u)) : [...all, saved]);
      return saved;
    } catch (e) {
      this.error.set(errorMessage(e));
      return null;
    }
  }

  async remove(id: string): Promise<void> {
    if (!this.tm) return;
    this.error.set(null);
    try {
      await this.api.remove(this.tm, id);
      this.items.update(all => all.filter(u => u.id !== id));
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  async misuse(id: string): Promise<UseCaseMisuse | null> {
    if (!this.tm) return null;
    try {
      return await this.api.misuse(this.tm, id);
    } catch (e) {
      this.error.set(errorMessage(e));
      return null;
    }
  }

  /** Drafts from the feature scenarios; nothing is saved. */
  async derive(): Promise<UseCaseDraft[]> {
    if (!this.tm) return [];
    try {
      return await this.api.derive(this.tm);
    } catch (e) {
      this.error.set(errorMessage(e));
      return [];
    }
  }
}

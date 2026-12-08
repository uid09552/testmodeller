import { inject, signal } from '@angular/core';
import { ConfirmService } from '../../../core/ui/confirm';
import { errorMessage } from './threat-model.store';

/**
 * The editor of one entity in a tab: which item is open (none for a new one),
 * its draft, and the save/delete round trip. The draft is a plain object the
 * form binds to.
 */
export class EditorState<T extends { id: string; version: number }, D> {
  readonly editing = signal<{ item: T | null; draft: D } | null>(null);
  /** True once the user tried to save, so required fields show what is missing. */
  readonly attempted = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  private readonly confirmer = inject(ConfirmService);
  /** The draft as it was opened, to tell whether anything was typed. */
  private opened = '';

  constructor(
    private readonly persist: (draft: D, item: T | null) => Promise<unknown>,
    private readonly destroy: (item: T) => Promise<unknown>,
  ) {}

  open(item: T | null, draft: D): void {
    this.attempted.set(false);
    this.error.set(null);
    this.opened = JSON.stringify(draft);
    this.editing.set({ item, draft });
  }

  /** Whether the draft differs from what was opened. */
  get dirty(): boolean {
    const e = this.editing();
    return !!e && JSON.stringify(e.draft) !== this.opened;
  }

  /**
   * Closes on Cancel, Escape or the close button: an untouched draft closes at once, a changed one asks first
   * (Escape and the backdrop must not throw typed input away).
   */
  async requestClose(): Promise<void> {
    if (this.dirty && !(await this.confirmer.ask('Discard changes?', 'What you typed has not been saved.', 'Discard'))) return;
    this.close();
  }

  close(): void {
    this.editing.set(null);
    this.error.set(null);
  }

  async save(): Promise<boolean> {
    this.attempted.set(true);
    const e = this.editing();
    if (!e) return false;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.persist(e.draft, e.item);
      this.close();
      return true;
    } catch (err) {
      this.error.set(errorMessage(err));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  /** Deletes the open item after `confirmText` is confirmed. */
  async remove(confirmText: string): Promise<void> {
    const item = this.editing()?.item;
    if (!item || !(await this.confirmer.danger('Delete?', confirmText))) return;
    this.busy.set(true);
    try {
      await this.destroy(item);
      this.close();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}

/** Blank text to null, for optional fields. */
export function orNull(s: string | null | undefined): string | null {
  return s && s.trim() ? s.trim() : null;
}

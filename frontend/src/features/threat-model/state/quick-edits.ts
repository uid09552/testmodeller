import { inject } from '@angular/core';
import { CollectionName, Collections } from '../../../core/api/threat-model-api';
import { ConfirmService } from '../../../core/ui/confirm';
import { ToastService } from '../../../core/ui/toast';
import { MenuAction } from '../../../shared/components/context-menu/context-menu';
import { label } from './threat-model-view';
import { errorMessage, ThreatModelStore } from './threat-model.store';

/**
 * The quick edits of a row's context menu (right click), shared by the threat model's tables so the same action looks
 * and behaves the same everywhere: a choice submenu (status, priority, treatment), *Duplicate*, *Copy ID* and *Delete*
 * (confirmed). Each write goes through the store, so the same rules, versions and tenant checks apply as in the editor;
 * the outcome is a toast. Create it in a field initialiser (it injects).
 */
export class QuickEdits {
  private readonly store = inject(ThreatModelStore);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  /** Runs a write; says what happened, or what went wrong. */
  async run(done: string, write: () => Promise<unknown>): Promise<void> {
    try {
      await write();
      this.toast.show({ message: done, type: 'success' });
    } catch (e) {
      this.toast.show({ message: errorMessage(e), type: 'error' });
    }
  }

  /** A submenu of values with the current one checked; choosing another applies it. */
  choice<V extends string | null>(
    title: string, icon: string, values: readonly V[], current: V,
    apply: (v: V) => Promise<unknown>, text: (v: V) => string = v => (v === null ? 'None' : label(v)),
  ): MenuAction {
    return {
      label: title, icon,
      children: values.map(v => ({
        label: text(v), checked: v === current,
        run: v === current ? undefined : () => this.run(`${title}: ${text(v)}.`, () => apply(v)),
      })),
    };
  }

  /** Saves a copy of an item, named "<name> (copy)". */
  duplicate<C extends CollectionName>(c: C, input: Collections[C]['input'] & { name: string }): MenuAction {
    const name = `${input.name} (copy)`;
    return {
      label: 'Duplicate', icon: 'content_copy',
      run: () => this.run(`Created ${name}.`, () => this.store.save(c, { ...input, name })),
    };
  }

  /** Saves a copy of an item that has no name of its own (a title or nothing): `input` is the copy as it is to be saved. */
  duplicateAs<C extends CollectionName>(c: C, input: Collections[C]['input'], what: string): MenuAction {
    return {
      label: 'Duplicate', icon: 'content_copy',
      run: () => this.run(`Created ${what}.`, () => this.store.save(c, input)),
    };
  }

  /** Copies a display id (for a ticket or a chat). */
  copyId(id: string): MenuAction {
    return {
      label: `Copy ID ${id}`, icon: 'tag',
      run: async () => {
        try {
          await navigator.clipboard.writeText(id);
          this.toast.show({ message: `Copied ${id}.`, type: 'success' });
        } catch {
          this.toast.show({ message: `Could not copy. The ID is ${id}.`, type: 'warning' });
        }
      },
    };
  }

  /** Deletes the ticked rows after one confirmation; says how many went and names the ones that could not. */
  removeMany(c: CollectionName, ids: string[], plural: string): MenuAction {
    return {
      label: `Delete ${ids.length}`, icon: 'delete', danger: true, divider: true,
      run: async () => {
        if (!(await this.confirm.danger(`Delete ${ids.length} ${plural}?`, `${ids.length} ${plural} are deleted for good.`))) return;
        let failed = 0;
        for (const id of ids) {
          try { await this.store.remove(c, id); } catch { failed++; }
        }
        const done = ids.length - failed;
        this.toast.show(failed
          ? { message: `${done} of ${ids.length} ${plural} deleted, ${failed} could not be. Reload and try again.`, type: 'warning' }
          : { message: `${done} ${plural} deleted.`, type: 'success' });
      },
    };
  }

  /** Deletes after the same confirmation the editor asks for. */
  remove(c: CollectionName, id: string, what: string, confirmText: string): MenuAction {
    return {
      label: 'Delete', icon: 'delete', danger: true, divider: true,
      run: async () => {
        if (!(await this.confirm.danger('Delete?', confirmText))) return;
        await this.run(`Deleted ${what}.`, () => this.store.remove(c, id));
      },
    };
  }
}

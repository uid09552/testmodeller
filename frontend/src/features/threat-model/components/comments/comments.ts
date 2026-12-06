import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { CommentTargetKind, ThreatModelApi, TmComment } from '../../../../core/api/threat-model-api';
import { ConfirmService } from '../../../../core/ui/confirm';
import { fv } from '../../../../core/ui/form-events';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';

/**
 * Comments on one item of the threat model (ADR 0063): add, assign ("please review"), resolve and reopen. Only the
 * author edits or deletes (the server decides; a refusal is shown). Comments never change the item.
 */
@Component({
  selector: 'tm-comments',
  imports: [MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MessageBarComponent],
  template: `
    <section class="tmc" aria-labelledby="tmc-title">
      <h3 id="tmc-title" class="tm-h6">Comments @if (openCount() > 0) { <span class="tm-body-sm tm-hint">({{ openCount() }} open)</span> }</h3>
      @if (error(); as e) { <tm-message-bar type="danger" role="alert">{{ e }}</tm-message-bar> }
      <ul class="tmc__list tm-body">
        @for (c of comments(); track c.id) {
          <li class="tmc__item">
            <p class="tm-body-sm tm-hint tmc__meta">
              {{ c.author || 'Someone' }}, {{ c.createdAt.slice(0, 10) }}@if (c.assignee) { , assigned to {{ c.assignee }} }
              @if (c.resolved) { <span class="tmc__state"><mat-icon aria-hidden="true">check_circle</mat-icon>Resolved</span> }
            </p>
            <p class="tm-body-paragraph tmc__body">{{ c.body }}</p>
            <div class="tmc__actions">
              @if (c.resolved) {
                <button type="button" matButton [attr.aria-label]="'Reopen the comment by ' + (c.author || 'someone')" (click)="resolve(c, false)">Reopen</button>
              } @else {
                <button type="button" matButton [attr.aria-label]="'Resolve the comment by ' + (c.author || 'someone')" (click)="resolve(c, true)">Resolve</button>
              }
              <button type="button" matIconButton [attr.aria-label]="'Delete the comment by ' + (c.author || 'someone')" (click)="remove(c)"><mat-icon>delete</mat-icon></button>
            </div>
          </li>
        } @empty {
          <li class="tm-hint tm-body">No comments yet.</li>
        }
      </ul>
      <mat-form-field>
        <mat-label>Comment</mat-label>
        <textarea matInput rows="2" maxlength="4000" [value]="text()" (input)="text.set(v.str($event))"></textarea>
      </mat-form-field>
      <mat-form-field>
        <mat-label>Assign to</mat-label>
        <input matInput maxlength="200" [value]="assignee()" (input)="assignee.set(v.str($event))">
        <mat-hint>Optional: who should look at it</mat-hint>
      </mat-form-field>
      <div>
        <button type="button" matButton="outlined" [disabled]="!text().trim() || busy()" [attr.aria-busy]="busy()" (click)="add()">Add comment</button>
      </div>
    </section>
  `,
  styles: `
    .tmc { display: flex; flex-direction: column; gap: var(--tm-space-30); }
    .tmc__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--tm-space-30); }
    .tmc__item { padding: var(--tm-space-30); border: var(--tm-border-default) solid var(--mat-sys-outline-variant); border-radius: var(--mat-sys-corner-small); }
    .tmc__meta, .tmc__body { margin: 0; }
    .tmc__state { display: inline-flex; align-items: center; gap: var(--tm-space-20); margin-inline-start: var(--tm-space-30); }
    .tmc__body { white-space: pre-wrap; overflow-wrap: anywhere; }
    .tmc__actions { display: flex; align-items: center; gap: var(--tm-space-20); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommentsComponent {
  readonly v = fv;
  private readonly store = inject(ThreatModelStore);
  private readonly api = inject(ThreatModelApi);
  private readonly confirmer = inject(ConfirmService);

  readonly kind = input.required<CommentTargetKind>();
  readonly targetId = input.required<string>();

  readonly comments = signal<TmComment[]>([]);
  readonly text = signal('');
  readonly assignee = signal('');
  readonly error = signal<string | null>(null);
  readonly busy = signal(false);
  readonly openCount = computed(() => this.comments().filter(c => !c.resolved).length);

  private readonly load = effect(() => {
    const id = this.store.id();
    const kind = this.kind();
    const target = this.targetId();
    if (!id) return;
    untracked(() => void this.api.comments(id, kind, target).then(c => this.comments.set(c), e => this.error.set(errorMessage(e))));
  });

  async add(): Promise<void> {
    const id = this.store.id();
    if (!id || !this.text().trim()) return;
    await this.run(async () => {
      const c = await this.api.addComment(id, {
        targetKind: this.kind(), targetId: this.targetId(), body: this.text().trim(), assignee: this.assignee().trim() || null,
      });
      this.comments.update(l => [...l, c]);
      this.text.set('');
      this.assignee.set('');
    });
  }

  async resolve(c: TmComment, resolved: boolean): Promise<void> {
    const id = this.store.id();
    if (!id) return;
    await this.run(async () => {
      const next = await this.api.patchComment(id, c.id, { resolved });
      this.comments.update(l => l.map(x => x.id === c.id ? next : x));
    });
  }

  async remove(c: TmComment): Promise<void> {
    const id = this.store.id();
    if (!id || !await this.confirmer.danger('Delete comment', 'Delete this comment? Only its author can.')) return;
    await this.run(async () => {
      await this.api.deleteComment(id, c.id);
      this.comments.update(l => l.filter(x => x.id !== c.id));
    });
  }

  private async run(op: () => Promise<unknown>): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    try { await op(); } catch (e) { this.error.set(errorMessage(e)); } finally { this.busy.set(false); }
  }
}

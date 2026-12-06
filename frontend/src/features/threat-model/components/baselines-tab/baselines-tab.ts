import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { fv } from '../../../../core/ui/form-events';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { InvalidFieldDirective } from '../../../../shared/components/invalid-field';
import { Baseline, BaselineComparison } from '../../../../core/api/threat-model-api';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';
import { label, levelText } from '../../state/threat-model-view';
import { WorkspaceNav } from '../../state/workspace-nav';
import { ConfirmService } from '../../../../core/ui/confirm';

/** Immutable snapshots of the threat model and their comparison with it (FR-081). */
@Component({
  selector: 'tm-baselines-tab',
  imports: [InvalidFieldDirective, MatButtonModule, MatCardModule, MatFormFieldModule, MatIconModule, MatInputModule, MessageBarComponent],
  templateUrl: './baselines-tab.html',
  styleUrls: ['../tm-shared.scss', './baselines-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BaselinesTabComponent {
  readonly v = fv;
  readonly store = inject(ThreatModelStore);
  private readonly confirmer = inject(ConfirmService);
  readonly nav = inject(WorkspaceNav);
  readonly label = label;
  readonly levelText = levelText;
  readonly fieldText: Record<string, string | undefined> = {
    status: 'status', inherentLevel: 'inherent level', currentLevel: 'current level',
    residualLevel: 'residual level', treatment: 'treatment',
  };

  readonly attempted = signal(false);
  readonly name = signal('');
  readonly note = signal('');
  readonly releaseLabel = signal('');
  readonly message = signal<string | null>(null);
  readonly comparing = signal<{ baseline: Baseline; result: BaselineComparison } | null>(null);
  readonly levels = ['low', 'moderate', 'high', 'critical', 'not-assessed'];

  async create(): Promise<void> {
    this.attempted.set(true);
    if (!this.name().trim()) return;
    this.message.set(null);
    try {
      await this.store.createBaseline({
        name: this.name().trim(), note: this.note().trim() || null,
        ...(this.releaseLabel().trim() ? { releaseLabel: this.releaseLabel().trim() } : {}),
      });
      this.name.set('');
      this.releaseLabel.set('');
      this.note.set('');
      this.attempted.set(false);
    } catch (e) {
      this.message.set(errorMessage(e));
    }
  }

  open(b: Baseline): void {
    this.nav.go('report', { baseline: b.id });
  }

  async compare(b: Baseline): Promise<void> {
    this.message.set(null);
    try {
      this.comparing.set({ baseline: b, result: await this.store.compareBaseline(b.id) });
    } catch (e) {
      this.message.set(errorMessage(e));
    }
  }

  async remove(b: Baseline): Promise<void> {
    if (!(await this.confirmer.danger('Delete baseline?', `"${b.name}" is deleted. This cannot be undone.`))) return;
    this.message.set(null);
    try {
      await this.store.deleteBaseline(b.id);
      if (this.comparing()?.baseline.id === b.id) this.comparing.set(null);
    } catch (e) {
      this.message.set(errorMessage(e));
    }
  }
}

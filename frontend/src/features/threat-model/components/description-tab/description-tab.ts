import { TextFieldModule } from '@angular/cdk/text-field';
import { ChangeDetectionStrategy, Component, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ThreatModelInput, ThreatModelMethod } from '../../../../core/api/threat-model-api';
import { fv } from '../../../../core/ui/form-events';
import { InvalidFieldDirective } from '../../../../shared/components/invalid-field';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';

/** A text section of the description: the field of the threat model, what goes in it, and how much room it gets. */
interface Section { key: 'scope' | 'objectives' | 'assumptions' | 'exclusions'; title: string; hint: string }

/**
 * The description of the threat model: its name and the sections a reviewer reads first (scope, objectives, assumptions,
 * exclusions). It has its own menu point and roomy, growing fields so more can be written (FR-076, issue "Scope as a
 * separate item"). More sections are one entry in `sections`.
 */
@Component({
  selector: 'tm-description-tab',
  imports: [
    MatButtonModule, MatCardModule, MatFormFieldModule, MatInputModule, MatProgressSpinnerModule, MatSelectModule, TextFieldModule,
    InvalidFieldDirective, MessageBarComponent,
  ],
  templateUrl: './description-tab.html',
  styleUrls: ['../tm-shared.scss', './description-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DescriptionTabComponent {
  readonly v = fv;
  readonly store = inject(ThreatModelStore);

  readonly sections: Section[] = [
    { key: 'scope', title: 'Scope', hint: 'What is analysed: the system, its boundaries, the versions and environments in view.' },
    { key: 'objectives', title: 'Objectives', hint: 'What the analysis must achieve: what is protected, which questions it answers, who reads it.' },
    { key: 'assumptions', title: 'Assumptions', hint: 'What is taken as given: the platform, the network, the people, what other teams provide.' },
    { key: 'exclusions', title: 'Exclusions', hint: 'What is deliberately left out, and why.' },
  ];

  readonly draft = signal<ThreatModelInput>({ name: '' });
  readonly attempted = signal(false);
  readonly saving = signal(false);
  readonly saved = signal(false);
  readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const m = this.store.model();
      if (!m) return;
      untracked(() => this.draft.set({
        name: m.name, method: m.method, scope: m.scope ?? '', objectives: m.objectives ?? '',
        assumptions: m.assumptions ?? '', exclusions: m.exclusions ?? '',
      }));
    });
  }

  setMethod(method: ThreatModelMethod): void {
    this.draft.update(d => ({ ...d, method }));
    this.saved.set(false);
  }

  value(key: Section['key']): string { return this.draft()[key] ?? ''; }

  set(key: Section['key'], event: Event): void {
    this.draft()[key] = fv.str(event);
    this.saved.set(false);
  }

  async save(): Promise<void> {
    const m = this.store.model();
    if (!m) return;
    this.attempted.set(true);
    if (!this.draft().name.trim()) return;
    this.saving.set(true);
    this.error.set(null);
    this.saved.set(false);
    try {
      await this.store.saveModel({ ...this.draft(), method: this.draft().method ?? m.method, thresholds: m.thresholds });
      this.saved.set(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.saving.set(false);
    }
  }
}

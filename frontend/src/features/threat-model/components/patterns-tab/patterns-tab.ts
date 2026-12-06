import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { PatternSuggestion, ThreatModelApi } from '../../../../core/api/threat-model-api';
import { EmptyStateComponent } from '../../../../shared/components/empty-state/empty-state';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { StatusPillComponent } from '../../../../shared/components/status-pill/status-pill';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';

interface Row { componentId: string; componentName: string; suggestion: PatternSuggestion }

/**
 * Control patterns (ADR 0054): where a reusable control such as an API gateway could cover open threats. The
 * threats are only *suggested as covered*; each one is linked by a person, and no rating changes.
 */
@Component({
  selector: 'tm-patterns-tab',
  imports: [MatButtonModule, MatIconModule, EmptyStateComponent, MessageBarComponent, StatusPillComponent],
  templateUrl: './patterns-tab.html',
  styleUrls: ['../tm-shared.scss', './patterns-tab.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PatternsTabComponent {
  readonly store = inject(ThreatModelStore);
  private readonly api = inject(ThreatModelApi);

  readonly rows = signal<Row[]>([]);
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);
  readonly busy = signal<string | null>(null);

  readonly total = computed(() => this.rows().reduce((n, r) => n + r.suggestion.threatIds.length, 0));
  private readonly titles = computed(() => new Map(this.store.threats().map(t => [t.id, `${t.displayId} ${t.title}`])));
  private readonly controlNames = computed(() => new Map(this.store.controls().map(c => [c.id, `${c.displayId} ${c.name}`])));

  /** Reads the suggestions again whenever the threat model is reloaded (a link was made, a threat changed). */
  private readonly loadWhenRead = effect(() => {
    const id = this.store.model()?.id;
    const comps = this.store.components();
    this.store.threats();
    this.store.controls();
    if (id) untracked(() => void this.load(id, comps.map(c => ({ id: c.id, name: c.name }))));
  });

  threat(id: string): string { return this.titles().get(id) ?? id; }
  control(id: string | undefined): string | null { return id ? (this.controlNames().get(id) ?? null) : null; }

  private async load(tm: string, comps: { id: string; name: string }[]): Promise<void> {
    try {
      const all = await Promise.all(comps.map(async c => ({ c, s: await this.api.patternSuggestions(tm, c.id) })));
      this.rows.set(all.flatMap(({ c, s }) => s.map(suggestion => ({ componentId: c.id, componentName: c.name, suggestion }))));
      this.loaded.set(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  async accept(row: Row, threatId: string): Promise<void> {
    this.busy.set(threatId + row.suggestion.patternKey);
    this.error.set(null);
    try {
      await this.store.acceptPattern(row.componentId, row.suggestion.patternKey, threatId);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(null);
    }
  }

  async acceptAll(row: Row): Promise<void> {
    for (const t of row.suggestion.threatIds) await this.accept(row, t);
  }
}

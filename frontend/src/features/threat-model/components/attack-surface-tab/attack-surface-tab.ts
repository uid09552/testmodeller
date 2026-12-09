import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { AttackSurface, ThreatModelApi } from '../../../../core/api/threat-model-api';
import { EmptyStateComponent } from '../../../../shared/components/empty-state/empty-state';
import { KpiComponent } from '../../../../shared/components/kpi/kpi';
import { MessageBarComponent } from '../../../../shared/components/message-bar/message-bar';
import { errorMessage, ThreatModelStore } from '../../state/threat-model.store';
import { attackPaths, AttackPath, MAX_HOPS } from '../../state/attack-paths';
import { label, levelText } from '../../state/threat-model-view';

const EXPOSURES = ['internet', 'partner', 'management', 'internal'];

/**
 * The attack surface (ADR 0066): every service the components expose, the most exposed first. An admin or debug service
 * that the internet or a partner can reach is flagged in words and with an icon. Read only: it never changes a rating.
 */
@Component({
  selector: 'tm-attack-surface-tab',
  imports: [MatIconModule, EmptyStateComponent, KpiComponent, MessageBarComponent],
  templateUrl: './attack-surface-tab.html',
  styleUrls: ['../tm-shared.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AttackSurfaceTabComponent {
  readonly store = inject(ThreatModelStore);
  private readonly api = inject(ThreatModelApi);
  readonly label = label;
  readonly exposures = EXPOSURES;
  readonly levelText = levelText;
  readonly maxHops = MAX_HOPS;
  readonly shown = 50;

  /** Routes from the internet to an asset across the data flows, worst first (#157). Computed here, never stored. */
  readonly paths = computed<AttackPath[]>(() =>
    attackPaths(this.store.components(), this.store.flows(), this.store.threats(), this.store.services()));

  /** "From → to" of the weakest hop. */
  hopText(p: AttackPath): string {
    const i = p.hops.indexOf(p.weakest);
    return `${(i === 0 ? p.entry : p.hops[i - 1].to).name} → ${p.weakest.to.name}`;
  }

  route(p: AttackPath): string {
    return [p.entry.name, ...p.hops.map(h => h.to.name)].join(' → ');
  }

  readonly data = signal<AttackSurface | null>(null);
  readonly error = signal<string | null>(null);

  private readonly load = effect(() => {
    const id = this.store.model()?.id;
    this.store.services();
    this.store.components();
    if (!id) return;
    untracked(() => void this.api.attackSurface(id)
      .then(d => { this.data.set(d); this.error.set(null); })
      .catch(e => this.error.set(errorMessage(e))));
  });

  protocol(e: { protocol?: string | null; protocolText?: string | null }): string {
    if (e.protocol === 'custom') return e.protocolText ?? 'custom';
    return this.store.protocols().find(p => p.key === e.protocol)?.name ?? '—';
  }

  count(by: Record<string, number> | undefined, k: string): number {
    return by?.[k] ?? 0;
  }
}

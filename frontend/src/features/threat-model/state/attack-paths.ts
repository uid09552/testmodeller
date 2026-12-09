import { ArchComponent, Flow, RiskLevel, Service, Threat } from '../../../core/api/threat-model-api';
import { highestLevel } from './threat-model-view';

/** One step of a path: a data flow and the component it reaches. */
export interface PathHop {
  flow: Flow;
  to: ArchComponent;
  /** Why this hop is weak, in words; empty when nothing is missing. */
  weakness: string[];
}

/** An attacker's route from an internet-facing component to a component that holds an asset. */
export interface AttackPath {
  entry: ArchComponent;
  target: ArchComponent;
  hops: PathHop[];
  /** The hop with the most missing (the first when equal). */
  weakest: PathHop;
  /** Open threats on the components and flows of the path. */
  threats: Threat[];
  /** Open threats on the path that have no control. */
  uncontrolled: number;
  level: RiskLevel | null;
}

/** Longest path in hops and most paths listed; a bigger model is cut, never slowed down. */
export const MAX_HOPS = 6;
export const MAX_PATHS = 200;

const OPEN = new Set(['candidate', 'open']);

/** What is missing on a flow: cleartext, no authentication, or either not documented. */
export function flowWeakness(f: Flow): string[] {
  const out: string[] = [];
  if (f.encrypted === 'no') out.push('not encrypted');
  else if (f.encrypted === 'unknown') out.push('encryption not documented');
  if (f.authentication === 'none') out.push('no authentication');
  else if (f.authentication === 'unknown') out.push('authentication not documented');
  if (f.crossing?.direction === 'into-more-trusted' && out.length) out.push('crosses into a more trusted zone');
  return out;
}

/** The weight of a flow's weakness: a missing control counts twice a missing document. */
function weight(f: Flow): number {
  return (f.encrypted === 'no' ? 2 : f.encrypted === 'unknown' ? 1 : 0)
    + (f.authentication === 'none' ? 2 : f.authentication === 'unknown' ? 1 : 0)
    + (f.crossing?.direction === 'into-more-trusted' ? 1 : 0);
}

/**
 * Paths an attacker can take from an internet-facing component across the data flows to a component that holds an
 * asset (directly, or on a flow into it). Simple paths only, at most {@link MAX_HOPS} hops. Computed from the model on
 * every read, never stored. The worst come first: most open threats without a control, then the weakest hop,
 * then the shortest route.
 */
export function attackPaths(
  components: ArchComponent[], flows: Flow[], threats: Threat[], services: Service[] = [],
): AttackPath[] {
  const byId = new Map(components.map(c => [c.id, c]));
  const exposed = (c: ArchComponent) => c.internetFacing || services.some(s => s.componentId === c.id && s.exposure === 'internet');
  const holdsAsset = (c: ArchComponent) => c.assetIds.length > 0;
  const out = new Map<string, Flow[]>();
  for (const f of flows) {
    if (!byId.has(f.sourceId) || !byId.has(f.targetId)) continue;
    (out.get(f.sourceId) ?? out.set(f.sourceId, []).get(f.sourceId)!).push(f);
    if (f.bidirectional) (out.get(f.targetId) ?? out.set(f.targetId, []).get(f.targetId)!).push({ ...f, sourceId: f.targetId, targetId: f.sourceId });
  }
  const open = threats.filter(t => OPEN.has(t.status));
  const found: AttackPath[] = [];

  const walk = (entry: ArchComponent, at: string, trail: Flow[], seen: Set<string>) => {
    if (found.length >= MAX_PATHS) return;
    for (const f of out.get(at) ?? []) {
      if (seen.has(f.targetId) || trail.length >= MAX_HOPS) continue;
      const to = byId.get(f.targetId)!;
      const next = [...trail, f];
      if (holdsAsset(to)) found.push(describe(entry, to, next));
      walk(entry, f.targetId, next, new Set(seen).add(f.targetId));
    }
  };

  const describe = (entry: ArchComponent, target: ArchComponent, trail: Flow[]): AttackPath => {
    const hops: PathHop[] = trail.map(f => ({ flow: f, to: byId.get(f.targetId)!, weakness: flowWeakness(f) }));
    const weakest = hops.reduce((a, b) => (weight(b.flow) > weight(a.flow) ? b : a));
    const ids = new Set([entry.id, ...hops.flatMap(h => [h.to.id, h.flow.id])]);
    const onPath = open.filter(t => t.targets.some(x => ids.has(x.id)));
    return {
      entry, target, hops, weakest, threats: onPath,
      uncontrolled: onPath.filter(t => t.controlIds.length === 0).length,
      level: highestLevel(onPath.map(t => t.currentLevel ?? t.inherentLevel)),
    };
  };

  for (const c of components) if (exposed(c)) walk(c, c.id, [], new Set([c.id]));
  return found.sort((a, b) =>
    b.uncontrolled - a.uncontrolled || weight(b.weakest.flow) - weight(a.weakest.flow) || a.hops.length - b.hops.length);
}

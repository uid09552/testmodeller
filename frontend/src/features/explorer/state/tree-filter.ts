import type { ExplorerComponent, ExplorerFeature, ExplorerModel, ExplorerProject } from './explorer.store';

/** A project of the filtered tree: only what matches stays, and `showMeta` says whether its TRA and DR rows stay. */
export interface FilteredProject extends ExplorerProject { showMeta: boolean }

const has = (name: string, q: string) => name.toLowerCase().includes(q);

/**
 * The tree reduced to what matches the search text: a node stays when its name matches or something below it does,
 * and a node that matches itself keeps everything below it. While searching, every kept node is open, whatever its
 * stored state (that state is untouched, so clearing the search brings the old tree back). `extras` are the texts of
 * the project's rows that are not in the data (threat model name, "Disaster recovery"); a match there keeps them.
 * An empty search returns the whole tree as it is.
 */
export function filterTree(
  projects: readonly ExplorerProject[], query: string, extras: (p: ExplorerProject) => string[] = () => [],
): FilteredProject[] {
  const q = query.trim().toLowerCase();
  if (!q) return projects.map(p => ({ ...p, showMeta: true }));
  const out: FilteredProject[] = [];
  for (const p of projects) {
    const self = has(p.name, q);
    const meta = self || extras(p).some(t => has(t, q));
    const components = self ? p.components.map(c => open(c, true)) : p.components.flatMap(c => keepComponent(c, q));
    if (self || meta || components.length) out.push({ ...p, components, expanded: true, showMeta: meta });
  }
  return out;
}

function open(c: ExplorerComponent, all: boolean): ExplorerComponent {
  return { ...c, expanded: true, features: c.features.map(f => ({ ...f, expanded: all || f.expanded })) };
}

function keepComponent(c: ExplorerComponent, q: string): ExplorerComponent[] {
  if (has(c.name, q)) return [open(c, true)];
  const features = c.features.flatMap(f => keepFeature(f, q));
  return features.length ? [{ ...c, expanded: true, features }] : [];
}

function keepFeature(f: ExplorerFeature, q: string): ExplorerFeature[] {
  if (has(f.name, q)) return [{ ...f, expanded: true }];
  const models: ExplorerModel[] = f.models.filter(m => has(m.name, q));
  return models.length ? [{ ...f, expanded: true, models }] : [];
}

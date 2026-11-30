import type { ExplorerProject } from './explorer.store';
import { filterTree } from './tree-filter';

const model = (id: string, name: string) => ({ id, name, status: 'draft' as const, states: 0, transitions: 0 });
const tree: ExplorerProject[] = [
  { id: 'p1', name: 'Shop', expanded: false, components: [
    { id: 'c1', name: 'Payments', expanded: false, features: [
      { id: 'f1', name: 'Checkout', description: '', expanded: false, models: [model('m1', 'happy path'), model('m2', 'refund')] },
    ] },
    { id: 'c2', name: 'Catalog', expanded: false, features: [] },
  ] },
  { id: 'p2', name: 'Blog', expanded: false, components: [] },
];

describe('filterTree', () => {
  it('returns the whole tree, as stored, for an empty search', () => {
    const r = filterTree(tree, '  ');
    expect(r.map(p => p.id)).toEqual(['p1', 'p2']);
    expect(r[0].expanded).toBe(false);
    expect(r.every(p => p.showMeta)).toBe(true);
  });

  it('keeps the path to a match and opens it, leaving siblings out', () => {
    const r = filterTree(tree, 'refund');
    expect(r.map(p => p.id)).toEqual(['p1']);
    expect(r[0].expanded).toBe(true);
    expect(r[0].components.map(c => c.id)).toEqual(['c1']);
    expect(r[0].components[0].features[0].models.map(m => m.id)).toEqual(['m2']);
    expect(r[0].showMeta).toBe(false);
  });

  it('keeps everything below a node that matches itself', () => {
    const r = filterTree(tree, 'shop');
    expect(r[0].components).toHaveLength(2);
    expect(r[0].components[0].features[0].models).toHaveLength(2);
    expect(r[0].showMeta).toBe(true);
  });

  it('matches case-insensitively and finds nothing for an unknown name', () => {
    expect(filterTree(tree, 'CHECK')[0].components[0].features[0].models).toHaveLength(2);
    expect(filterTree(tree, 'zzz')).toEqual([]);
  });

  it('keeps the threat model and disaster recovery rows when their text matches', () => {
    const r = filterTree(tree, 'disaster', () => ['Disaster recovery']);
    expect(r.map(p => p.id)).toEqual(['p1', 'p2']);
    expect(r.every(p => p.showMeta && p.components.length === 0)).toBe(true);
  });

  it('does not change the stored tree', () => {
    filterTree(tree, 'refund');
    expect(tree[0].expanded).toBe(false);
    expect(tree[0].components).toHaveLength(2);
  });
});

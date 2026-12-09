import { ArchComponent, Flow, Threat } from '../../../core/api/threat-model-api';
import { attackPaths, flowWeakness, MAX_HOPS } from './attack-paths';

const comp = (id: string, o: Partial<ArchComponent> = {}) =>
  ({ id, name: id, internetFacing: false, assetIds: [], ...o }) as ArchComponent;
const flow = (id: string, s: string, t: string, o: Partial<Flow> = {}) =>
  ({ id, sourceId: s, targetId: t, bidirectional: false, encrypted: 'yes', authentication: 'mTLS', crossing: { crosses: false, direction: null }, ...o }) as Flow;
const threat = (id: string, target: string, o: Partial<Threat> = {}) =>
  ({ id, status: 'open', targets: [{ kind: 'component', id: target }], controlIds: [], currentLevel: 'high', inherentLevel: 'high', ...o }) as Threat;

describe('attackPaths', () => {
  const web = comp('web', { internetFacing: true });
  const api = comp('api');
  const db = comp('db', { assetIds: ['a1'] });

  it('finds the route from the internet to the asset and names the weakest hop', () => {
    const paths = attackPaths([web, api, db], [
      flow('f1', 'web', 'api'), flow('f2', 'api', 'db', { encrypted: 'no', authentication: 'none' }),
    ], []);
    expect(paths.length).toBe(1);
    expect(paths[0].hops.map(h => h.to.id)).toEqual(['api', 'db']);
    expect(paths[0].weakest.flow.id).toBe('f2');
    expect(paths[0].weakest.weakness).toEqual(['not encrypted', 'no authentication']);
  });

  it('follows a flow against its direction only when it is bidirectional', () => {
    const one = attackPaths([web, db], [flow('f', 'db', 'web')], []);
    const both = attackPaths([web, db], [flow('f', 'db', 'web', { bidirectional: true })], []);
    expect(one).toEqual([]);
    expect(both.length).toBe(1);
  });

  it('counts a service open to the internet as an entry', () => {
    const inner = comp('inner');
    const paths = attackPaths([inner, db], [flow('f', 'inner', 'db')], [],
      [{ componentId: 'inner', exposure: 'internet' } as never]);
    expect(paths.length).toBe(1);
  });

  it('ranks the path with open threats without a control first, ignoring dismissed ones', () => {
    const db2 = comp('db2', { assetIds: ['a2'] });
    const paths = attackPaths([web, db, db2], [flow('f1', 'web', 'db'), flow('f2', 'web', 'db2')], [
      threat('t1', 'db2'), threat('t2', 'db', { status: 'dismissed' }), threat('t3', 'db', { controlIds: ['c'] }),
    ]);
    expect(paths.map(p => p.target.id)).toEqual(['db2', 'db']);
    expect(paths[0].uncontrolled).toBe(1);
    expect(paths[1].uncontrolled).toBe(0);
    expect(paths[0].level).toBe('high');
  });

  it('never loops and stops at the hop limit', () => {
    const chain = Array.from({ length: MAX_HOPS + 3 }, (_, i) => comp(`n${i}`, i === 0 ? { internetFacing: true } : {}));
    chain[chain.length - 1].assetIds = ['a'];
    const flows = chain.slice(1).map((c, i) => flow(`f${i}`, chain[i].id, c.id));
    flows.push(flow('back', chain[2].id, chain[0].id));
    expect(attackPaths(chain, flows, [])).toEqual([]);
  });

  it('says what is missing on a flow, in words', () => {
    expect(flowWeakness(flow('f', 'a', 'b'))).toEqual([]);
    expect(flowWeakness(flow('f', 'a', 'b', { encrypted: 'unknown', authentication: 'unknown' })))
      .toEqual(['encryption not documented', 'authentication not documented']);
  });
});

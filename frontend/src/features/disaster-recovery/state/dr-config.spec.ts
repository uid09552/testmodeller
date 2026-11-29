import { AI_KINDS, KINDS, missingRequired, riskScore, scoreVariant, summarize, toBody, humanize } from './dr-config';

describe('dr-config', () => {
  it('humanizes enum values', () => {
    expect(humanize('cyber_attack')).toBe('Cyber attack');
    expect(humanize('action-items')).toBe('Action items');
  });

  it('leaves blanks out and turns numbers and ratings into numbers', () => {
    const body = toBody(KINDS['disruptions'].fields, {
      name: ' Ransomware ', description: '', category: 'cyber_attack', likelihood: '3', impact: '4',
    });
    expect(body).toEqual({ name: 'Ransomware', category: 'cyber_attack', likelihood: 3, impact: 4 });
    expect(toBody(KINDS['elements'].fields, { name: 'db', rtoMinutes: '45.7', rpoMinutes: 'x' }))
      .toEqual({ name: 'db', rtoMinutes: 45 });
  });

  it('converts booleans, ratings and id lists of the new kinds', () => {
    expect(toBody(KINDS['dependencies'].fields, {
      elementId: 'e', kind: 'supplier', targetName: ' Mail ', hasOwnDrPlan: 'true',
    })).toEqual({ elementId: 'e', kind: 'supplier', targetName: 'Mail', hasOwnDrPlan: true });
    expect(toBody(KINDS['business-impacts'].fields, {
      processName: 'P', category: 'legal', timeWindow: '4h', rating: '3',
    })['rating']).toBe(3);
    expect(toBody(KINDS['strategies'].fields, { name: 's', strategyType: 'replication', disruptionIds: ['a'] }))
      .toEqual({ name: 's', strategyType: 'replication', disruptionIds: ['a'] });
    expect(toBody(KINDS['strategies'].fields, { name: 's', disruptionIds: [] })['disruptionIds']).toBeUndefined();
  });

  it('names the missing required fields', () => {
    expect(missingRequired(KINDS['tests'].fields, { name: 'T' })).toEqual(['Type']);
  });

  it('scores risk and states', () => {
    expect(riskScore({ likelihood: 3, impact: 4 })).toBe(12);
    expect(scoreVariant(90)).toBe('success');
    expect(scoreVariant(60)).toBe('warning');
    expect(scoreVariant(10)).toBe('danger');
  });

  it('summarises a proposal for a card', () => {
    const s = summarize('disruptions', { name: 'Ransomware', category: 'cyber_attack', likelihood: 3, impact: 4, decision: 'undecided' });
    expect(s.title).toBe('Ransomware');
    expect(s.lines).toContain('Category: Cyber attack');
    expect(s.lines).toContain('Likelihood (1 rare – 4 frequent): 3');
    const rb = summarize('runbooks', { name: 'R', steps: [{ title: 'Isolate' }, { title: 'Restore' }] });
    expect(rb.lines).toEqual(['1. Isolate', '2. Restore']);
    expect(AI_KINDS['people']).toEqual(['roles', 'communication-rules']);
    expect(AI_KINDS['service']).toEqual(['profile']);
    const p = summarize('profile', { criticality: 'tier1', mtpdMinutes: 240, rtoMinutes: 120, rpoMinutes: 15, owner: '' });
    expect(p.title).toBe('Objectives of the IT service');
    expect(p.lines).toEqual(['Criticality: Tier1', 'MTPD: 240 min', 'RTO: 120 min', 'RPO: 15 min']);
  });
});

describe('invalidValues', () => {
  it('rejects negative and fractional numbers and RTO above MTPD', async () => {
    const { invalidValues, SERVICE_FIELDS } = await import('./dr-config');
    expect(invalidValues(SERVICE_FIELDS, { rpoMinutes: '-1' })['rpoMinutes']).toContain('whole number');
    expect(invalidValues(SERVICE_FIELDS, { mtpdMinutes: '60', rtoMinutes: '120' })['rtoMinutes']).toContain('exceed');
    expect(invalidValues(SERVICE_FIELDS, { mtpdMinutes: '120', rtoMinutes: '60' })).toEqual({});
  });
});

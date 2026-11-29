import { KINDS, missingRequired, riskScore, scoreVariant, toBody, humanize } from './dr-config';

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
});

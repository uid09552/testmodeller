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

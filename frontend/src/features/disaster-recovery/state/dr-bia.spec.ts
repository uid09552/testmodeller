import { DrItem } from '../../../core/api/dr-api';
import { biaMatrix, formatMinutes, serviceMtpd, suggestedMtpd } from './dr-bia';

const impact = (process: string, timeWindow: string, rating: number, category = 'financial'): DrItem => ({
  id: process + timeWindow + category, kind: 'business_impact', version: 1, createdAt: '', updatedAt: '',
  data: { processName: process, timeWindow, rating, category },
});

describe('dr-bia', () => {
  const items = [
    impact('Checkout', '1h', 2), impact('Checkout', '4h', 3), impact('Checkout', '4h', 4, 'customer'),
    impact('checkout ', '24h', 4), impact('Reporting', '24h', 2), impact('Reporting', '1w', 3),
  ];

  it('takes the worst category per process and window, and merges names', () => {
    const rows = biaMatrix(items);
    expect(rows.map(r => r.process)).toEqual(['Checkout', 'Reporting']);
    expect(rows[0].ratings).toEqual({ '1h': 2, '4h': 4, '24h': 4, '3d': 0, '1w': 0 });
    expect(rows[0].entries).toBe(4);
  });

  it('suggests the first window that reaches the tolerance', () => {
    const rows = biaMatrix(items);
    expect(suggestedMtpd(rows[0])).toBe(240);
    expect(suggestedMtpd(rows[1])).toBe(10080);
    expect(suggestedMtpd(rows[1], 4)).toBeNull();
    expect(serviceMtpd(rows)).toBe(240);
    expect(serviceMtpd([])).toBeNull();
  });

  it('formats minutes', () => {
    expect(formatMinutes(240)).toBe('4 hours');
    expect(formatMinutes(60)).toBe('1 hour');
    expect(formatMinutes(1440)).toBe('1 day');
    expect(formatMinutes(90)).toBe('90 min');
  });
});

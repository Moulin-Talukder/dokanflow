import { describe, expect, it } from 'vitest';
import { dhakaToday, monthStart } from './dhaka-date';

describe('Dhaka dates', () => {
  it('uses the Asia/Dhaka calendar day (UTC+6)', () => {
    expect(dhakaToday(new Date('2026-11-30T17:59:00Z'))).toBe('2026-11-30');
    expect(dhakaToday(new Date('2026-11-30T18:00:00Z'))).toBe('2026-12-01');
  });

  it('finds the start of the month', () => {
    expect(monthStart('2026-12-17')).toBe('2026-12-01');
  });
});

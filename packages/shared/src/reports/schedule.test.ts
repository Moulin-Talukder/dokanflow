import { describe, expect, it } from 'vitest';
import { demoResetSlotStart, latestDueReportDate } from './schedule.js';

describe('latestDueReportDate', () => {
  const due = (now: string, reportTimeMinutes = 480, timeZone = 'Asia/Dhaka') =>
    latestDueReportDate({ now: new Date(now), timeZone, reportTimeMinutes });

  it('makes yesterday due exactly at the report time in the shop’s zone', () => {
    expect(due('2026-12-11T01:59:59Z')).toBe('2026-12-09'); // 07:59:59 in Dhaka
    expect(due('2026-12-11T02:00:00Z')).toBe('2026-12-10'); // 08:00:00
    expect(due('2026-12-11T17:59:59Z')).toBe('2026-12-10'); // 23:59:59
  });

  it('never makes an unfinished day due, even at midnight', () => {
    // Report time 00:00: the day that just ended is due the moment it ends.
    expect(due('2026-12-10T17:59:59Z', 0)).toBe('2026-12-09');
    expect(due('2026-12-10T18:00:00Z', 0)).toBe('2026-12-10');
    expect(due('2026-12-11T17:59:00Z', 1439)).toBe('2026-12-10');
  });

  it('uses each shop’s own zone for the same instant', () => {
    const now = '2026-12-11T13:30:00Z'; // 19:30 in Dhaka, 08:30 in New York
    expect(due(now, 1200)).toBe('2026-12-09');
    expect(due(now, 480, 'America/New_York')).toBe('2026-12-10');
  });
});

describe('demoResetSlotStart', () => {
  it('gives every moment in a slot the same start', () => {
    const start = demoResetSlotStart(new Date('2026-12-11T07:15:00Z'), 6);
    expect(start.toISOString()).toBe('2026-12-11T06:00:00.000Z');
    expect(demoResetSlotStart(new Date('2026-12-11T11:59:59.999Z'), 6)).toEqual(start);
    expect(demoResetSlotStart(new Date('2026-12-11T12:00:00Z'), 6)).not.toEqual(start);
  });
});

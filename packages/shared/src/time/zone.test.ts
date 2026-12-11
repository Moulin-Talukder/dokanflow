import { describe, expect, it } from 'vitest';
import {
  addDays,
  dayRange,
  daysBetween,
  localDateTime,
  minutesToTime,
  timeToMinutes,
  zonedTimeToUtc,
} from './zone.js';

const DHAKA = 'Asia/Dhaka';
const NEW_YORK = 'America/New_York';

describe('localDateTime', () => {
  it('changes the date at midnight in the zone, not in UTC', () => {
    expect(localDateTime(new Date('2026-12-10T17:59:59.999Z'), DHAKA)).toEqual({
      date: '2026-12-10',
      minutes: 1439,
    });
    expect(localDateTime(new Date('2026-12-10T18:00:00.000Z'), DHAKA)).toEqual({
      date: '2026-12-11',
      minutes: 0,
    });
  });
});

describe('dayRange', () => {
  it('is UTC+6 midnight to midnight in Dhaka, end excluded', () => {
    const { start, end } = dayRange('2026-12-10', DHAKA);
    expect(start.toISOString()).toBe('2026-12-09T18:00:00.000Z');
    expect(end.toISOString()).toBe('2026-12-10T18:00:00.000Z');
  });

  it('joins up with the next day: no gap and no overlap', () => {
    expect(dayRange('2026-12-31', DHAKA).end).toEqual(dayRange('2027-01-01', DHAKA).start);
  });

  it('follows daylight saving: 23 and 25 hour days', () => {
    const hours = (date: string) => {
      const { start, end } = dayRange(date, NEW_YORK);
      return (end.getTime() - start.getTime()) / 3_600_000;
    };
    expect(hours('2026-03-08')).toBe(23);
    expect(hours('2026-11-01')).toBe(25);
    expect(hours('2026-07-01')).toBe(24);
    expect(dayRange('2026-03-08', NEW_YORK).start.toISOString()).toBe('2026-03-08T05:00:00.000Z');
  });
});

describe('calendar helpers', () => {
  it('adds and counts days across months and leap years', () => {
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-11-28', '2026-12-11')).toBe(13);
    expect(() => addDays('2026-13-01', 1)).toThrow(RangeError);
  });

  it('converts times of day', () => {
    expect(minutesToTime(0)).toBe('00:00');
    expect(minutesToTime(1439)).toBe('23:59');
    expect(timeToMinutes('08:05')).toBe(485);
    expect(() => timeToMinutes('24:00')).toThrow(RangeError);
    expect(zonedTimeToUtc('2026-12-11', 480, DHAKA).toISOString()).toBe('2026-12-11T02:00:00.000Z');
  });
});

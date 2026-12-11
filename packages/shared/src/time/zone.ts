/**
 * Calendar days and wall-clock times in a shop's own time zone, using only Intl. A
 * "date" is always a YYYY-MM-DD string and a time of day is minutes after midnight, so
 * neither can be mistaken for an instant.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** The wall clock at `instant`, expressed as if it were UTC, in milliseconds. */
function wallClockMs(instant: Date, timeZone: string): number {
  const parts = new Map(
    formatterFor(timeZone)
      .formatToParts(instant)
      .map((p) => [p.type, Number(p.value)]),
  );
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.get(type) ?? 0;
  return Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
}

function dateMs(date: string): number {
  const ms = Date.parse(`${date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(ms)) {
    throw new RangeError(`Not a calendar date: ${date}`);
  }
  return ms;
}

export interface LocalDateTime {
  /** YYYY-MM-DD */
  date: string;
  /** Minutes after local midnight, 0 to 1439. */
  minutes: number;
}

export function localDateTime(instant: Date, timeZone: string): LocalDateTime {
  const wall = new Date(wallClockMs(instant, timeZone));
  return {
    date: wall.toISOString().slice(0, 10),
    minutes: wall.getUTCHours() * 60 + wall.getUTCMinutes(),
  };
}

/** Calendar arithmetic: "2026-03-01" minus one day is "2026-02-28". */
export function addDays(date: string, days: number): string {
  return new Date(dateMs(date) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((dateMs(to) - dateMs(from)) / 86_400_000);
}

/** The instant at which the shop's clock shows `date` at `minutes` after midnight. */
export function zonedTimeToUtc(date: string, minutes: number, timeZone: string): Date {
  const wall = dateMs(date) + minutes * 60_000;
  const offsetAt = (ms: number) => {
    const whole = Math.floor(ms / 1000) * 1000;
    return wallClockMs(new Date(whole), timeZone) - whole;
  };
  // The offset depends on the instant, so guess once and correct once (daylight saving).
  const guess = wall - offsetAt(wall);
  return new Date(wall - offsetAt(guess));
}

/**
 * The half-open range [start, end) of instants that make up a calendar day in the zone.
 * Midnight belongs to the day it starts. A day can be 23 or 25 hours long.
 */
export function dayRange(date: string, timeZone: string): { start: Date; end: Date } {
  return {
    start: zonedTimeToUtc(date, 0, timeZone),
    end: zonedTimeToUtc(addDays(date, 1), 0, timeZone),
  };
}

/** 480 → "08:00" */
export function minutesToTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** "08:00" → 480 */
export function timeToMinutes(time: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) throw new RangeError(`Not a time of day: ${time}`);
  return Number(match[1]) * 60 + Number(match[2]);
}

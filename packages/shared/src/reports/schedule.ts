import { addDays, localDateTime } from '../time/zone.js';

/** 08:00, when a shop has not chosen a time. */
export const DEFAULT_REPORT_TIME_MINUTES = 480;

/**
 * The latest day whose scheduled report is due. A report covers one complete calendar
 * day in the shop's time zone, so at the report time today, yesterday's report is due;
 * before it, the day before yesterday's (normally already done). Asking "what should
 * exist by now?" rather than "is it time now?" means a late or missed run catches up.
 */
export function latestDueReportDate(input: {
  now: Date;
  timeZone: string;
  reportTimeMinutes: number;
}): string {
  const local = localDateTime(input.now, input.timeZone);
  return addDays(local.date, local.minutes >= input.reportTimeMinutes ? -1 : -2);
}

/**
 * Resets happen on a fixed grid (every `hours` hours from the Unix epoch), so every
 * process agrees on when the current slot began, however often it runs.
 */
export function demoResetSlotStart(now: Date, hours: number): Date {
  const size = hours * 3_600_000;
  return new Date(Math.floor(now.getTime() / size) * size);
}

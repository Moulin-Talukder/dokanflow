const dhakaDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dhaka',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Today's calendar day in Asia/Dhaka, as YYYY-MM-DD. */
export function dhakaToday(now: Date = new Date()): string {
  return dhakaDay.format(now);
}

/** The first day of the month that `day` (YYYY-MM-DD) is in. */
export function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

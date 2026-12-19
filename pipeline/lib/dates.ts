const DAY_MS = 24 * 60 * 60 * 1000;

/** Formats a date as YYYY-MM-DD in UTC. */
export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The UTC calendar date `days` days before `now`, as YYYY-MM-DD. */
export function isoDateDaysAgo(days: number, now: Date = new Date()): string {
  return toIsoDate(new Date(now.getTime() - days * DAY_MS));
}

/** Shifts a YYYY-MM-DD date by a number of days, which may be negative. */
export function shiftIsoDate(isoDate: string, days: number): string {
  return toIsoDate(new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * DAY_MS));
}

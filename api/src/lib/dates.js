// All booking and calendar dates are stored as midnight UTC of the day, so two
// values for the same day are always exactly equal.

const DAY_MS = 24 * 3600 * 1000;

export function startOfUtcDay(value = new Date()) {
  const d = new Date(value);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export const addDays = (date, n) => new Date(date.getTime() + n * DAY_MS);

export const toDayString = (date) => new Date(date).toISOString().slice(0, 10);

// Whole days from today (UTC) until the given day; negative if it has passed.
export const daysUntil = (day, now = new Date()) => Math.round((startOfUtcDay(day) - startOfUtcDay(now)) / DAY_MS);

// Dates are "YYYY-MM-DD" text. They are read as UTC midnight, so the local time zone
// (and summer time changes) can never shift a date by one day.
function toUtcDate(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

/** Number of Monday-to-Friday days from startDate to endDate, both included. */
export function workingDays(startDate: string, endDate: string): number {
  const day = toUtcDate(startDate);
  const end = toUtcDate(endDate);
  let count = 0;
  while (day <= end) {
    const weekday = day.getUTCDay(); // 0 = Sunday, 6 = Saturday
    if (weekday !== 0 && weekday !== 6) {
      count++;
    }
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return count;
}

/** Hours a member can work in a sprint: a fifth of their weekly hours for each working day. */
export function availableHours(weeklyHours: number, startDate: string, endDate: string): number {
  // Rounded to hundredths of an hour, the same precision the optimizer uses.
  return Math.round((weeklyHours * workingDays(startDate, endDate) * 100) / 5) / 100;
}
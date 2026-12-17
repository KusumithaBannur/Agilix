// Dates are "YYYY-MM-DD" text. They are read as UTC midnight, so the local time zone
// (and summer time changes) can never shift a date by one day.
function toUtcDate(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

/** A member's leave, from startDate to endDate, both included. */
export type Leave = {
  startDate: string;
  endDate: string;
};

/** Every Monday-to-Friday date from startDate to endDate, both included, as "YYYY-MM-DD". */
function workingDates(startDate: string, endDate: string): string[] {
  const day = toUtcDate(startDate);
  const end = toUtcDate(endDate);
  const dates: string[] = [];
  while (day <= end) {
    const weekday = day.getUTCDay(); // 0 = Sunday, 6 = Saturday
    if (weekday !== 0 && weekday !== 6) {
      dates.push(day.toISOString().slice(0, 10));
    }
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return dates;
}

/** Number of Monday-to-Friday days from startDate to endDate, both included. */
export function workingDays(startDate: string, endDate: string): number {
  return workingDates(startDate, endDate).length;
}

/**
 * Working days of the sprint on which the member is on leave. Weekends are not counted,
 * and a day covered by two leaves counts once.
 */
export function leaveDays(startDate: string, endDate: string, leaves: Leave[]): number {
  // "YYYY-MM-DD" text sorts like the dates themselves, so comparing strings is enough.
  return workingDates(startDate, endDate).filter((date) =>
    leaves.some((leave) => leave.startDate <= date && date <= leave.endDate),
  ).length;
}

/**
 * Hours a member can work in a sprint: a fifth of their weekly hours for each working day
 * they are not on leave.
 */
export function availableHours(
  weeklyHours: number,
  startDate: string,
  endDate: string,
  leaves: Leave[] = [],
): number {
  const days = workingDays(startDate, endDate) - leaveDays(startDate, endDate, leaves);
  // Rounded to hundredths of an hour, the same precision the optimizer uses.
  return Math.round((weeklyHours * days * 100) / 5) / 100;
}

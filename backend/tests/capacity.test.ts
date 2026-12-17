import { describe, expect, it } from "vitest";
import { availableHours, leaveDays, workingDays } from "../src/capacity.js";

describe("workingDays", () => {
  it("counts Monday to Friday", () => {
    expect(workingDays("2026-12-07", "2026-12-11")).toBe(5);
  });

  it("skips weekends", () => {
    // Two full weeks, Monday 7 December to Sunday 20 December
    expect(workingDays("2026-12-07", "2026-12-20")).toBe(10);
  });

  it("gives 0 for a weekend", () => {
    expect(workingDays("2026-12-12", "2026-12-13")).toBe(0);
  });

  it("counts a one-day sprint on a working day as 1", () => {
    expect(workingDays("2026-12-09", "2026-12-09")).toBe(1);
  });

  it("works across the end of a month and a year", () => {
    expect(workingDays("2026-12-28", "2027-01-08")).toBe(10);
  });
});

describe("availableHours", () => {
  it("gives a fifth of the weekly hours for each working day", () => {
    expect(availableHours(40, "2026-12-07", "2026-12-18")).toBe(80);
    expect(availableHours(20, "2026-12-07", "2026-12-09")).toBe(12);
  });

  it("keeps fractions exact to the hundredth of an hour", () => {
    // 37 hours a week is 7.4 a day; plain floating point would give 22.200000000000003
    expect(availableHours(37, "2026-12-07", "2026-12-09")).toBe(22.2);
  });
});

describe("leaveDays", () => {
  // The sprint in these tests: Monday 7 to Friday 18 December 2026 (10 working days).
  const START = "2026-12-07";
  const END = "2026-12-18";

  it("counts the working days of a leave inside the sprint", () => {
    expect(leaveDays(START, END, [{ startDate: "2026-12-09", endDate: "2026-12-10" }])).toBe(2);
  });

  it("does not count weekend days of a leave", () => {
    // Friday 11 to Monday 14 December: 2 working days, not 4
    expect(leaveDays(START, END, [{ startDate: "2026-12-11", endDate: "2026-12-14" }])).toBe(2);
  });

  it("counts only the part of a leave that falls in the sprint", () => {
    // Starts the week before the sprint and ends on Tuesday 8 December
    expect(leaveDays(START, END, [{ startDate: "2026-12-01", endDate: "2026-12-08" }])).toBe(2);
    // Starts on Thursday 17 December and ends after the sprint
    expect(leaveDays(START, END, [{ startDate: "2026-12-17", endDate: "2026-12-31" }])).toBe(2);
  });

  it("ignores leave outside the sprint", () => {
    expect(leaveDays(START, END, [{ startDate: "2026-12-21", endDate: "2026-12-24" }])).toBe(0);
  });

  it("counts a day covered by two leaves once", () => {
    const leaves = [
      { startDate: "2026-12-07", endDate: "2026-12-09" },
      { startDate: "2026-12-09", endDate: "2026-12-10" },
    ];
    expect(leaveDays(START, END, leaves)).toBe(4);
  });
});

describe("availableHours with leave", () => {
  it("takes a fifth of the weekly hours off for each working day of leave", () => {
    // 10 working days, 3 of them on leave: 7 days of 8 hours
    const leaves = [{ startDate: "2026-12-14", endDate: "2026-12-16" }];
    expect(availableHours(40, "2026-12-07", "2026-12-18", leaves)).toBe(56);
  });

  it("gives 0 hours to a member on leave for the whole sprint", () => {
    const leaves = [{ startDate: "2026-12-01", endDate: "2026-12-31" }];
    expect(availableHours(40, "2026-12-07", "2026-12-18", leaves)).toBe(0);
  });
});

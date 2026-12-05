import { describe, expect, it } from "vitest";
import { availableHours, workingDays } from "../src/capacity.js";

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
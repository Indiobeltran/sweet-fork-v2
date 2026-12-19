import assert from "node:assert/strict";
import { describe, it } from "node:test";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { formatFriendlyDate, formatWeekdayDate } from "./friendly-date.ts";

describe("friendly dates", () => {
  it("adds weekday and a capitalized relative label", () => {
    assert.equal(formatFriendlyDate("2026-12-19", "2026-12-18"), "Sat, Dec 19 · Tomorrow");
    assert.equal(formatFriendlyDate("2026-12-19", "2026-12-19"), "Sat, Dec 19 · Today");
    assert.equal(formatFriendlyDate("2026-12-26", "2026-12-19"), "Sat, Dec 26 · In 7 days");
  });

  it("does not call finished orders overdue", () => {
    assert.equal(formatFriendlyDate("2026-11-01", "2026-12-19", "completed"), "Sun, Nov 1 · Completed");
  });

  it("reads timestamps in Mountain time, not UTC", () => {
    // 9pm Mountain on Dec 18 is already Dec 19 in UTC.
    assert.equal(formatWeekdayDate("2026-12-19T04:00:00Z"), "Fri, Dec 18");
  });
});

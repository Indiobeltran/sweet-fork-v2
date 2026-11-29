import assert from "node:assert/strict";
import { describe, it } from "node:test";

// @ts-expect-error Node's strip-types test runner needs the .ts extension.
import { buildDashboardFinanceSummary, buildReportsSummary, getDashboardFinanceVisibility } from "./finance.ts";

describe("dashboard finance summary", () => {
  it("sums confirmed/in-production upcoming orders and reports estimate range + quoted value", () => {
    const summary = buildDashboardFinanceSummary({
      inquiries: [
        { estimatedMax: 500, estimatedMin: 300, status: "new" },
        { estimatedMax: null, estimatedMin: 250, status: "reviewing" },
        { estimatedMax: 900, estimatedMin: 700, status: "archived" },
      ],
      orders: [
        { eventDate: "2026-07-08", status: "confirmed", totalAmount: 1200 },
        { eventDate: "2026-07-09", status: "in-production", totalAmount: 800 },
        { eventDate: "2026-07-10", status: "quoted", totalAmount: 300 },
        { eventDate: "2026-06-30", status: "confirmed", totalAmount: 500 },
      ],
      today: "2026-07-03",
    });

    assert.equal(summary.bookedAheadLabel, "$2,000 · 2 orders");
    assert.equal(summary.bookedAheadValue, 2000);
    assert.equal(summary.pendingMinValue, 550);
    assert.equal(summary.pendingMaxValue, 750);
    assert.equal(summary.pendingRangeLabel, "$550 – $750");
    assert.equal(summary.quotedOrderCount, 1);
    assert.equal(summary.quotedValue, 300);
    assert.equal(summary.quotedValueLabel, "$300");
    // When quoted orders exist, pendingValueLabel reports quoted value only
    assert.equal(summary.pendingValueLabel, "$300");
  });

  it("uses the estimate range (never sum of maxes) when no quoted orders exist", () => {
    const summary = buildDashboardFinanceSummary({
      inquiries: [
        { estimatedMax: 500, estimatedMin: 300, status: "new" },
        { estimatedMax: 400, estimatedMin: 200, status: "reviewing" },
      ],
      orders: [],
      today: "2026-07-03",
    });

    assert.equal(summary.quotedOrderCount, 0);
    assert.equal(summary.pendingRangeLabel, "$500 – $900");
    assert.equal(summary.pendingValueLabel, "$500 – $900");
  });

  it("keeps zero-value labels visible", () => {
    const summary = buildDashboardFinanceSummary({
      inquiries: [],
      orders: [],
      today: "2026-07-03",
    });

    assert.equal(summary.bookedAheadLabel, "$0 · 0 orders");
    assert.equal(summary.pendingRangeLabel, "$0");
    assert.equal(summary.pendingValueLabel, "$0");
  });
});

describe("dashboard finance visibility", () => {
  it("defaults on unless the stored setting is explicitly false", () => {
    assert.equal(getDashboardFinanceVisibility(null), true);
    assert.equal(getDashboardFinanceVisibility({ showFinance: true }), true);
    assert.equal(getDashboardFinanceVisibility({ showFinance: false }), false);
  });
});

describe("reports summary", () => {
  it("computes revenue from actual net collected payments minus refunds with tips separate", () => {
    const reports = buildReportsSummary({
      now: "2026-07-03T12:00:00.000Z",
      orders: [
        { eventDate: "2026-07-02", status: "confirmed", totalAmount: 9999 },
        { eventDate: "2026-07-10", status: "completed", totalAmount: 9999 },
        { eventDate: "2025-07-20", status: "fulfilled", totalAmount: 9999 },
        { eventDate: "2026-06-15", status: "confirmed", totalAmount: 9999 },
        { eventDate: "2026-07-11", status: "cancelled", totalAmount: 9999 },
      ],
      payments: [
        // July 2026: $400 + $600 - $100 refund = $900 net; $50 tip separate
        { amount: 400, paidAt: "2026-07-02T15:00:00.000Z", paymentType: "deposit", status: "paid" },
        { amount: 600, paidAt: "2026-07-10T18:00:00.000Z", paymentType: "full", status: "paid" },
        { amount: -100, paidAt: "2026-07-12T10:00:00.000Z", paymentType: "refund", status: "paid" },
        { amount: 50, paidAt: "2026-07-10T18:05:00.000Z", paymentType: "tip", status: "paid" },
        // Pending payment ignored
        { amount: 500, paidAt: "2026-07-05T10:00:00.000Z", paymentType: "balance", status: "pending" },
        // June 2026: $300 net + $25 tip
        { amount: 300, paidAt: "2026-06-15T12:00:00.000Z", paymentType: "full", status: "paid" },
        { amount: 25, paidAt: "2026-06-15T12:05:00.000Z", paymentType: "tip", status: "paid" },
        // July 2025 (same month last year): $250 net
        { amount: 250, paidAt: "2025-07-20T12:00:00.000Z", paymentType: "full", status: "paid" },
      ],
    });

    assert.equal(reports.currentMonthRevenue, 900);
    assert.equal(reports.currentMonthTips, 50);
    assert.equal(reports.sameMonthLastYearRevenue, 250);
    assert.equal(reports.trailingTwelveMonthRevenue, 1200);
    assert.equal(reports.trailingTwelveMonthTips, 75);
    assert.equal(reports.totalRevenue, 1450);
    assert.equal(reports.totalTips, 75);
    assert.equal(reports.averageOrderValue, 363);
    assert.equal(reports.totalOrderCount, 4);
    assert.deepEqual(
      reports.monthlyOrderCounts
        .filter((month) => month.orderCount > 0)
        .map((month) => [month.monthKey, month.orderCount, month.revenue, month.tips]),
      [
        ["2026-06", 1, 300, 25],
        ["2026-07", 2, 900, 50],
      ],
    );
  });
});

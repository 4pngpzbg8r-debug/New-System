import { describe, expect, it } from "vitest";

import {
  computeDateRangePreset,
  countRangeDays,
  detectDateRangePreset,
  isValidIsoDate,
  MAX_REPORT_RANGE_DAYS,
  validateDateRange,
} from "../client/reporting.js";
import { buildBusinessInsights, buildExpandedInsights } from "../server/domain/businessInsights.js";

describe("record-based business insights", () => {
  it("compares recorded Kids and Café payments per currency without combining currencies", () => {
    expect(
      buildBusinessInsights(
        [
          {
            business_type: "kids_ticket",
            kind: "payment",
            currency: "EGP",
            totalMinor: 1200,
            count: 2,
          },
          {
            business_type: "cafe_order",
            kind: "payment",
            currency: "EGP",
            totalMinor: 800,
            count: 1,
          },
          {
            business_type: "cafe_order",
            kind: "refund",
            currency: "EGP",
            totalMinor: 300,
            count: 1,
          },
          {
            business_type: "cafe_order",
            kind: "payment",
            currency: "USD",
            totalMinor: 500,
            count: 1,
          },
        ],
        { lowStock: 0, outOfStock: 0 },
      ),
    ).toEqual([
      {
        key: "divisionRevenue",
        kind: "observation",
        epistemicType: "verified_record",
        values: { currency: "EGP", kidsMinor: 1200, cafeMinor: 500, totalMinor: 1700 },
      },
      {
        key: "divisionRevenue",
        kind: "observation",
        epistemicType: "verified_record",
        values: { currency: "USD", kidsMinor: 0, cafeMinor: 500, totalMinor: 500 },
      },
    ]);
  });

  it("prioritizes out-of-stock recommendations over general low-stock warnings", () => {
    expect(buildBusinessInsights([], { lowStock: 4, outOfStock: 2 })).toEqual([
      {
        key: "outOfStock",
        kind: "recommendation",
        epistemicType: "recommendation",
        values: { count: 2 },
      },
    ]);
  });

  it("does not invent an insight when the records contain no signal", () => {
    expect(buildBusinessInsights([], { lowStock: 0, outOfStock: 0 })).toEqual([
      {
        key: "noRecordedSignals",
        kind: "observation",
        epistemicType: "verified_record",
        values: {},
      },
    ]);
  });

  it("builds expanded insights with epistemic labels for kids occupancy, top seller, waste, and expiring memberships", () => {
    const expanded = buildExpandedInsights({
      payments: [
        {
          business_type: "kids_ticket",
          kind: "payment",
          currency: "EGP",
          totalMinor: 15000,
          count: 3,
        },
      ],
      previousPayments: [
        {
          business_type: "kids_ticket",
          kind: "payment",
          currency: "EGP",
          totalMinor: 10000,
          count: 2,
        },
      ],
      inventory: { lowStock: 1, outOfStock: 0 },
      kidsMetrics: {
        insideChildren: 6,
        activeTickets: 4,
        approachingCount: 1,
        expiredCount: 1,
        avgDurationMinutes: 75,
        expectedRevenueMinor: 18000,
        collectedActiveMinor: 15000,
        outstandingActiveMinor: 3000,
      },
      cafeMetrics: {
        openOrders: 2,
        openRevenueMinor: 9000,
        topItems: [{ name: "Latte", quantity: 14, revenueMinor: 84000 }],
      },
      wasteSignals: [{ itemName: "Milk", unit: "L", wasteQty: 2.5 }],
      membershipMetrics: { activeCount: 12, expiringSoonCount: 2 },
      staffActivity: { activeStaffCount: 3, openShiftsCount: 2 },
      currency: "EGP",
    });

    expect(expanded.map((x) => x.key)).toEqual([
      "divisionRevenue",
      "lowStock",
      "revenueUp",
      "kidsOccupancy",
      "kidsAvgDuration",
      "topCafeItem",
      "wasteAlert",
      "membershipsExpiringSoon",
    ]);
    expect(expanded.every((x) => Boolean(x.epistemicType))).toBe(true);
  });
});

describe("report date range helpers", () => {
  it("validates strict ISO calendar dates", () => {
    expect(isValidIsoDate("2026-03-15")).toBe(true);
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("2026-02-29")).toBe(false);
    expect(isValidIsoDate("2026-13-01")).toBe(false);
    expect(isValidIsoDate("15-03-2026")).toBe(false);
  });

  it("counts inclusive days and returns 0 for invalid or inverted ranges", () => {
    expect(countRangeDays("2026-03-01", "2026-03-01")).toBe(1);
    expect(countRangeDays("2026-03-01", "2026-03-07")).toBe(7);
    expect(countRangeDays("2026-03-07", "2026-03-01")).toBe(0);
    expect(countRangeDays("bad-date", "2026-03-01")).toBe(0);
  });

  it("computes presets relative to the anchor date including lastMonth and year", () => {
    const anchor = "2026-03-15";
    expect(computeDateRangePreset("today", anchor)).toEqual({ from: anchor, to: anchor });
    expect(computeDateRangePreset("yesterday", anchor)).toEqual({
      from: "2026-03-14",
      to: "2026-03-14",
    });
    expect(computeDateRangePreset("7d", anchor)).toEqual({
      from: "2026-03-09",
      to: "2026-03-15",
    });
    expect(computeDateRangePreset("30d", anchor)).toEqual({
      from: "2026-02-14",
      to: "2026-03-15",
    });
    expect(computeDateRangePreset("month", anchor)).toEqual({
      from: "2026-03-01",
      to: "2026-03-15",
    });
    expect(computeDateRangePreset("lastMonth", anchor)).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
    expect(computeDateRangePreset("lastMonth", "2026-01-10")).toEqual({
      from: "2025-12-01",
      to: "2025-12-31",
    });
    expect(computeDateRangePreset("year", anchor)).toEqual({
      from: "2026-01-01",
      to: "2026-03-15",
    });
  });

  it("detects matching presets or falls back to custom", () => {
    const anchor = "2026-03-15";
    expect(detectDateRangePreset("2026-03-15", "2026-03-15", anchor)).toBe("today");
    expect(detectDateRangePreset("2026-02-01", "2026-02-28", anchor)).toBe("lastMonth");
    expect(detectDateRangePreset("2026-01-01", "2026-03-15", anchor)).toBe("year");
    expect(detectDateRangePreset("2026-03-02", "2026-03-10", anchor)).toBe("custom");
  });

  it("validates ranges for valid spans, invalid formats, inverted order, and max day limits", () => {
    expect(validateDateRange("2026-03-01", "2026-03-07")).toEqual({
      valid: true,
      days: 7,
      error: null,
    });
    expect(validateDateRange("2026-02-30", "2026-03-07")).toEqual({
      valid: false,
      days: 0,
      error: "invalid",
    });
    expect(validateDateRange("2026-03-10", "2026-03-05")).toEqual({
      valid: false,
      days: 0,
      error: "order",
    });
    expect(validateDateRange("2025-01-01", "2026-01-02")).toEqual({
      valid: false,
      days: 367,
      error: "too_large",
    });
    expect(validateDateRange("2025-01-01", "2026-01-01").days).toBe(MAX_REPORT_RANGE_DAYS);
    expect(validateDateRange("2025-01-01", "2026-01-01").valid).toBe(true);
  });
});


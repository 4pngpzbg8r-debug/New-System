import { describe, expect, it } from "vitest";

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

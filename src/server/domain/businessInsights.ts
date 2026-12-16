export interface BusinessPayment {
  business_type: string;
  kind: string;
  currency: string;
  totalMinor: number;
  count: number;
  method?: string;
}

export interface BusinessInsight {
  key: string;
  kind: "observation" | "recommendation";
  values: Record<string, string | number>;
  epistemicType?: "verified_record" | "calculated_metric" | "recommendation";
}

export interface ExpandedInsightsInput {
  payments: readonly BusinessPayment[];
  previousPayments?: readonly BusinessPayment[];
  inventory: { lowStock: number; outOfStock: number; unacknowledgedLowStock?: number };
  kidsMetrics: {
    insideChildren: number;
    activeTickets: number;
    approachingCount: number;
    expiredCount: number;
    avgDurationMinutes: number;
    expectedRevenueMinor: number;
    collectedActiveMinor: number;
    outstandingActiveMinor: number;
  };
  cafeMetrics: {
    openOrders: number;
    openRevenueMinor: number;
    topItems: Array<{ name: string; quantity: number; revenueMinor: number }>;
  };
  wasteSignals: Array<{ itemName: string; unit: string; wasteQty: number }>;
  membershipMetrics: { activeCount: number; expiringSoonCount: number };
  staffActivity: { activeStaffCount: number; openShiftsCount: number };
  currency: string;
}

export function buildBusinessInsights(
  payments: readonly BusinessPayment[],
  inventory: { lowStock: number; outOfStock: number },
): BusinessInsight[] {
  const insights: BusinessInsight[] = [];
  const byDivision = new Map<string, Map<string, number>>();
  const byCurrency = new Map<string, number>();

  for (const payment of payments) {
    const sign = payment.kind === "refund" ? -1 : payment.kind === "payment" ? 1 : 0;
    if (sign === 0) continue;
    const net = payment.totalMinor * sign;
    byCurrency.set(payment.currency, (byCurrency.get(payment.currency) ?? 0) + net);
    const currencies = byDivision.get(payment.business_type) ?? new Map<string, number>();
    currencies.set(payment.currency, (currencies.get(payment.currency) ?? 0) + net);
    byDivision.set(payment.business_type, currencies);
  }

  for (const [currency, totalMinor] of byCurrency) {
    const kids = byDivision.get("kids_ticket")?.get(currency) ?? 0;
    const cafe = byDivision.get("cafe_order")?.get(currency) ?? 0;
    if (kids + cafe > 0) {
      insights.push({
        key: "divisionRevenue",
        kind: "observation",
        epistemicType: "verified_record",
        values: { currency, kidsMinor: kids, cafeMinor: cafe, totalMinor },
      });
    }
  }

  if (inventory.outOfStock > 0) {
    insights.push({
      key: "outOfStock",
      kind: "recommendation",
      epistemicType: "recommendation",
      values: { count: inventory.outOfStock },
    });
  } else if (inventory.lowStock > 0) {
    insights.push({
      key: "lowStock",
      kind: "recommendation",
      epistemicType: "recommendation",
      values: { count: inventory.lowStock },
    });
  }

  if (!insights.length) {
    insights.push({
      key: "noRecordedSignals",
      kind: "observation",
      epistemicType: "verified_record",
      values: {},
    });
  }
  return insights;
}

export function buildExpandedInsights(input: ExpandedInsightsInput): BusinessInsight[] {
  const base = buildBusinessInsights(input.payments, input.inventory);
  const items: BusinessInsight[] = base.filter((x) => x.key !== "noRecordedSignals");

  const currentTotal = input.payments.reduce((sum, row) => {
    const sign = row.kind === "refund" ? -1 : row.kind === "payment" ? 1 : 0;
    return sum + Number(row.totalMinor || 0) * sign;
  }, 0);
  const prevTotal = (input.previousPayments || []).reduce((sum, row) => {
    const sign = row.kind === "refund" ? -1 : row.kind === "payment" ? 1 : 0;
    return sum + Number(row.totalMinor || 0) * sign;
  }, 0);

  if (prevTotal > 0 && currentTotal >= 0) {
    const deltaPct = Math.round(((currentTotal - prevTotal) / prevTotal) * 100);
    if (Math.abs(deltaPct) >= 10) {
      items.push({
        key: deltaPct > 0 ? "revenueUp" : "revenueDown",
        kind: deltaPct > 0 ? "observation" : "recommendation",
        epistemicType: "calculated_metric",
        values: {
          deltaPercent: deltaPct,
          currentMinor: currentTotal,
          previousMinor: prevTotal,
          currency: input.currency,
        },
      });
    }
  }

  if (input.kidsMetrics.insideChildren > 0 || input.kidsMetrics.activeTickets > 0) {
    items.push({
      key: "kidsOccupancy",
      kind: input.kidsMetrics.expiredCount > 0 ? "recommendation" : "observation",
      epistemicType: "calculated_metric",
      values: {
        insideChildren: input.kidsMetrics.insideChildren,
        activeTickets: input.kidsMetrics.activeTickets,
        approachingCount: input.kidsMetrics.approachingCount,
        expiredCount: input.kidsMetrics.expiredCount,
        outstandingMinor: input.kidsMetrics.outstandingActiveMinor,
        currency: input.currency,
      },
    });
  }

  if (input.kidsMetrics.avgDurationMinutes > 0) {
    items.push({
      key: "kidsAvgDuration",
      kind: "observation",
      epistemicType: "calculated_metric",
      values: { avgMinutes: Math.round(input.kidsMetrics.avgDurationMinutes) },
    });
  }

  if (input.cafeMetrics.topItems.length > 0) {
    const top = input.cafeMetrics.topItems[0]!;
    items.push({
      key: "topCafeItem",
      kind: "observation",
      epistemicType: "verified_record",
      values: {
        name: top.name,
        quantity: top.quantity,
        revenueMinor: top.revenueMinor,
        currency: input.currency,
      },
    });
  }

  if (input.wasteSignals.length > 0) {
    const worst = input.wasteSignals[0]!;
    items.push({
      key: "wasteAlert",
      kind: "recommendation",
      epistemicType: "recommendation",
      values: {
        itemName: worst.itemName,
        unit: worst.unit,
        wasteQty: Number(worst.wasteQty.toFixed(2)),
      },
    });
  }

  if (input.membershipMetrics.expiringSoonCount > 0) {
    items.push({
      key: "membershipsExpiringSoon",
      kind: "recommendation",
      epistemicType: "recommendation",
      values: {
        count: input.membershipMetrics.expiringSoonCount,
        activeCount: input.membershipMetrics.activeCount,
      },
    });
  }

  if (!items.length) {
    items.push({
      key: "noRecordedSignals",
      kind: "observation",
      epistemicType: "verified_record",
      values: {},
    });
  }
  return items;
}

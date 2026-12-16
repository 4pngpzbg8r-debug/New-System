import { describe, expect, it } from "vitest";
import {
  computeTicketOvertimeSummary,
  findTicketForEnterSearch,
  splitActiveAndOvertimeTickets,
} from "../client/posHelpers.js";
import { CAFE_FLOOR_16_SLOTS, buildCafeFloorHotspots } from "../client/CafeFloor3D.js";
import { handleMockApiRequest } from "../server/api/mock.server.js";

async function ensureAuthTokens() {
  const meRes = await handleMockApiRequest(
    "GET",
    "/api/me",
    new Request("http://localhost:3000/api/me"),
  );
  const meJson = await meRes.json();
  if (meJson.setupRequired) {
    await handleMockApiRequest(
      "POST",
      "/api/auth/setup-owner",
      new Request("http://localhost:3000/api/auth/setup-owner", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "waelyoussef",
          displayName: "Wael Youssef",
          password: "TestPassword123",
        }),
      }),
    );
  }

  const ownerLogin = await handleMockApiRequest(
    "POST",
    "/api/auth/login",
    new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ login: "waelyoussef", password: "TestPassword123" }),
    }),
  );
  const { access_token: ownerToken } = await ownerLogin.json();

  // Ensure a kids_cashier account exists for RBAC refund verification
  const cashierUser = "kids_rbac_tester";
  await handleMockApiRequest(
    "POST",
    "/api/team/local-users",
    new Request("http://localhost:3000/api/team/local-users", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ownerToken}`,
        "Idempotency-Key": "create-kids-rbac-tester",
      },
      body: JSON.stringify({
        username: cashierUser,
        name: "Kids Cashier Tester",
        role: "kids_cashier",
        password: "CashierPassword123",
      }),
    }),
  );

  const cashierLogin = await handleMockApiRequest(
    "POST",
    "/api/auth/login",
    new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ login: cashierUser, password: "CashierPassword123" }),
    }),
  );
  const { access_token: cashierToken } = await cashierLogin.json();
  expect(cashierToken).toBeTruthy();

  return { ownerToken, cashierToken };
}

describe("Final Design Integration: Kids Active/Overtime Split, ENTER Search & Overtime Summary", () => {
  it("separates Running Active sessions from Overtime/Expired sessions and sorts both accurately", () => {
    const nowMs = Date.UTC(2026, 11, 15, 14, 0, 0);
    const tickets = [
      {
        id: "t-active-long",
        status: "active",
        expectedEndAt: new Date(nowMs + 75 * 60_000).toISOString(),
      },
      {
        id: "t-active-soon",
        status: "active",
        expectedEndAt: new Date(nowMs + 10 * 60_000).toISOString(),
      },
      {
        id: "t-overtime-mild",
        status: "active",
        expectedEndAt: new Date(nowMs - 8 * 60_000).toISOString(),
      },
      {
        id: "t-overtime-severe",
        status: "overtime",
        expectedEndAt: new Date(nowMs - 42 * 60_000).toISOString(),
      },
      {
        id: "t-checked-out",
        status: "checked_out",
        expectedEndAt: new Date(nowMs - 90 * 60_000).toISOString(),
      },
    ];

    const { running, overtime } = splitActiveAndOvertimeTickets(tickets, nowMs);
    expect(running.map((t) => t.id)).toEqual(["t-active-soon", "t-active-long"]);
    expect(overtime.map((t) => t.id)).toEqual(["t-overtime-severe", "t-overtime-mild"]);
  });

  it("resolves ENTER search for exact ticket numbers (#1, 1, Arabic digits) and single phone matches without misopening multi-match phones", () => {
    const tickets = [
      {
        id: "t1",
        dailyNumber: 1,
        ticketNumber: 1,
        childName: "Adam",
        parentName: "Tarek",
        parentPhone: "01001234567",
      },
      {
        id: "t2",
        dailyNumber: 2,
        ticketNumber: 2,
        childName: "Lina",
        parentName: "Tarek",
        parentPhone: "01001234567",
      },
      {
        id: "t12",
        dailyNumber: 12,
        ticketNumber: 12,
        childName: "Omar",
        parentName: "Salma",
        parentPhone: "01119998888",
      },
    ];

    expect(findTicketForEnterSearch(tickets, "#1")?.id).toBe("t1");
    expect(findTicketForEnterSearch(tickets, "1")?.id).toBe("t1");
    expect(findTicketForEnterSearch(tickets, "٢")?.id).toBe("t2");
    expect(findTicketForEnterSearch(tickets, "12")?.id).toBe("t12");

    // Single unique phone match opens directly
    expect(findTicketForEnterSearch(tickets, "01119998888")?.id).toBe("t12");

    // Shared phone across 2 tickets returns null so the filtered list remains visible
    expect(findTicketForEnterSearch(tickets, "01001234567")).toBeNull();
    expect(findTicketForEnterSearch(tickets, "")).toBeNull();
  });

  it("calculates overtime minutes, pending overtime charge, and remaining balance due", () => {
    const nowMs = Date.UTC(2026, 11, 15, 15, 0, 0);
    const summary = computeTicketOvertimeSummary(
      {
        status: "overtime",
        expectedEndAt: new Date(nowMs - 40 * 60_000).toISOString(),
        overtimeMinor: 0,
        totalMinor: 20_000,
        paidMinor: 20_000,
      },
      nowMs,
      {
        overtimeGraceMinutes: 10,
        overtimeHalfHourMinor: 8_000,
      },
    );

    expect(summary.info.isExpired).toBe(true);
    expect(summary.overdueMinutes).toBe(40);
    expect(summary.overtimeMinutes).toBe(30);
    expect(summary.pendingOvertimeMinor).toBe(8_000);
    expect(summary.totalOvertimeFeeMinor).toBe(8_000);
    expect(summary.remainingBalanceMinor).toBe(8_000);
  });
});

describe("Final Design Integration: Kids Ticket Duration ±30m Adjustment & Manager Refund Flow", () => {
  it("supports read-only preview, enforces confirmation & manager RBAC on refunds, updates ledger & audit log, and extends cleanly", async () => {
    const { ownerToken, cashierToken } = await ensureAuthTokens();

    // Ensure an open Kids shift
    await handleMockApiRequest(
      "POST",
      "/api/shifts/open",
      new Request("http://localhost:3000/api/shifts/open", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
          "Idempotency-Key": `kids-shift-open-${Date.now()}`,
        },
        body: JSON.stringify({ area: "kids", openingCashMinor: 50_000 }),
      }),
    );

    // Create a fully paid 120-minute Kids ticket
    const createRes = await handleMockApiRequest(
      "POST",
      "/api/kids/tickets",
      new Request("http://localhost:3000/api/kids/tickets", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
          "Idempotency-Key": `kids-ticket-create-${Date.now()}`,
        },
        body: JSON.stringify({
          childName: "Youssef",
          parentName: "Hossam",
          parentPhone: "01005554444",
          durationMinutes: 120,
          paymentMethod: "cash",
          paidMinor: 28_000,
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const { ticket } = await createRes.json();
    expect(ticket.durationMinutes).toBe(120);
    expect(ticket.paidMinor).toBe(ticket.totalMinor);
    const originalTotal = ticket.totalMinor;

    // 1. Preview -30 minutes (read-only)
    const previewRes = await handleMockApiRequest(
      "POST",
      `/api/kids/tickets/${ticket.id}/adjust-duration`,
      new Request(`http://localhost:3000/api/kids/tickets/${ticket.id}/adjust-duration`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ deltaMinutes: -30, preview: true }),
      }),
    );
    expect(previewRes.status).toBe(200);
    const previewJson = await previewRes.json();
    expect(previewJson.preview).toBe(true);
    expect(previewJson.revisedDurationMinutes).toBe(90);
    expect(previewJson.originalTotalMinor).toBe(originalTotal);
    expect(previewJson.revisedTotalMinor).toBeLessThan(originalTotal);
    expect(previewJson.refundDueMinor).toBe(originalTotal - previewJson.revisedTotalMinor);
    expect(previewJson.remainingDueMinor).toBe(0);

    // 2. Apply -30 minutes WITHOUT confirmRefund -> 409 refund_confirmation_required
    const unconfirmedRes = await handleMockApiRequest(
      "POST",
      `/api/kids/tickets/${ticket.id}/adjust-duration`,
      new Request(`http://localhost:3000/api/kids/tickets/${ticket.id}/adjust-duration`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
          "Idempotency-Key": `kids-reduce-unconfirmed-${Date.now()}`,
        },
        body: JSON.stringify({ deltaMinutes: -30, confirmRefund: false }),
      }),
    );
    expect(unconfirmedRes.status).toBe(409);
    const unconfirmedJson = await unconfirmedRes.json();
    expect(unconfirmedJson.error).toBe("refund_confirmation_required");

    // 3. Apply -30 minutes WITH confirmRefund as kids_cashier -> 403 manager_authorization_required
    const cashierRefundRes = await handleMockApiRequest(
      "POST",
      `/api/kids/tickets/${ticket.id}/adjust-duration`,
      new Request(`http://localhost:3000/api/kids/tickets/${ticket.id}/adjust-duration`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cashierToken}`,
          "Idempotency-Key": `kids-reduce-cashier-${Date.now()}`,
        },
        body: JSON.stringify({ deltaMinutes: -30, confirmRefund: true, refundMethod: "cash" }),
      }),
    );
    expect(cashierRefundRes.status).toBe(403);
    const cashierRefundJson = await cashierRefundRes.json();
    expect(cashierRefundJson.error).toBe("manager_authorization_required");

    // 4. Apply -30 minutes WITH confirmRefund as management -> 200 + refund payment + audit entry
    const managerRefundRes = await handleMockApiRequest(
      "POST",
      `/api/kids/tickets/${ticket.id}/adjust-duration`,
      new Request(`http://localhost:3000/api/kids/tickets/${ticket.id}/adjust-duration`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
          "Idempotency-Key": `kids-reduce-manager-${Date.now()}`,
        },
        body: JSON.stringify({
          deltaMinutes: -30,
          confirmRefund: true,
          refundMethod: "cash",
          reason: "Parent requested shorter play session",
        }),
      }),
    );
    expect(managerRefundRes.status).toBe(200);
    const managerRefundJson = await managerRefundRes.json();
    expect(managerRefundJson.ticket.durationMinutes).toBe(90);
    expect(managerRefundJson.ticket.totalMinor).toBe(previewJson.revisedTotalMinor);
    expect(managerRefundJson.ticket.paidMinor).toBe(previewJson.revisedTotalMinor);
    expect(managerRefundJson.refundedMinor).toBe(previewJson.refundDueMinor);

    // Verify refund ledger row in daily report and audit trail in /api/audit
    const reportRes = await handleMockApiRequest(
      "GET",
      "/api/reports/daily",
      new Request("http://localhost:3000/api/reports/daily", {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
    );
    expect(reportRes.status).toBe(200);
    const reportJson = await reportRes.json();
    const refundRow = reportJson.payments.find(
      (p: any) => p.business_type === "kids_ticket" && p.kind === "refund" && p.method === "cash",
    );
    expect(refundRow).toBeTruthy();
    expect(refundRow.totalMinor).toBeGreaterThanOrEqual(previewJson.refundDueMinor);

    const auditRes = await handleMockApiRequest(
      "GET",
      "/api/audit",
      new Request("http://localhost:3000/api/audit", {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
    );
    expect(auditRes.status).toBe(200);
    const auditJson = await auditRes.json();
    const auditEntry = auditJson.entries.find(
      (a: any) =>
        (a.entityId === ticket.id || a.entity_id === ticket.id) &&
        a.action === "ticket.duration_adjusted",
    );
    expect(auditEntry).toBeTruthy();

    // 5. Extend +30 minutes cleanly
    const extendRes = await handleMockApiRequest(
      "POST",
      `/api/kids/tickets/${ticket.id}/adjust-duration`,
      new Request(`http://localhost:3000/api/kids/tickets/${ticket.id}/adjust-duration`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
          "Idempotency-Key": `kids-extend-${Date.now()}`,
        },
        body: JSON.stringify({ deltaMinutes: 30 }),
      }),
    );
    expect(extendRes.status).toBe(200);
    const extendJson = await extendRes.json();
    expect(extendJson.ticket.durationMinutes).toBe(120);
    expect(extendJson.ticket.totalMinor).toBe(originalTotal);
    expect(extendJson.remainingDueMinor).toBe(previewJson.refundDueMinor);
  });
});

describe("Final Design Integration: Café 16-Table 3D Spatial Layout Mapping", () => {
  it("builds 16 uniquely numbered tables with accurate live status states and filter dimming", () => {
    expect(CAFE_FLOOR_16_SLOTS).toHaveLength(16);
    const tables = Array.from({ length: 16 }, (_, idx) => ({
      id: idx + 1,
      label: String(idx + 1),
      active: true,
    }));
    const orderMap = new Map<number, any>([
      [
        5,
        {
          id: "ord-5",
          tableId: 5,
          status: "open",
          totalMinor: 24_500,
          currency: "EGP",
          items: [{ quantity: 2 }, { quantity: 1 }],
        },
      ],
    ]);
    const reservedSet = new Set<number>([3]);

    const hotspots = buildCafeFloorHotspots({
      tables,
      orderMap,
      reservedSet,
      selectedTableId: "5",
      statusFilter: "occupied",
      currency: "EGP",
    });
    expect(hotspots).toHaveLength(16);
    expect(new Set(hotspots.map((h) => h.tableId)).size).toBe(16);

    const t3 = hotspots.find((h) => h.tableId === 3)!;
    const t5 = hotspots.find((h) => h.tableId === 5)!;
    const t1 = hotspots.find((h) => h.tableId === 1)!;

    expect(t3.state).toBe("reserved");
    expect(t3.dimmed).toBe(true);

    expect(t5.state).toBe("occupied");
    expect(t5.selected).toBe(true);
    expect(t5.itemCount).toBe(3);
    expect(t5.orderTotal).toBe(24_500);
    expect(t5.dimmed).toBe(false);

    expect(t1.state).toBe("free");
    expect(t1.dimmed).toBe(true);
  });
});

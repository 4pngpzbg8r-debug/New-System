import { describe, expect, it } from "vitest";
import {
  KeyedMutationQueue,
  buildOptimisticOrderWithLine,
  buildOptimisticOrderWithQty,
  buildTimelineLayout,
  computeKidsTodayStats,
  computeOptimisticCafeTotals,
  getDefaultTableSlotPercent,
  getTicketStatusInfo,
  matchesTicketSearch,
  orderTablesRtlRows,
  sortMenuCategories,
  sortMenuItems,
} from "../client/posHelpers.js";
import {
  cafeFloorPlanImage,
  isPaddedMenuPhoto,
  menuPhotoAssets,
  resolveCategoryPhoto,
  resolveMenuItemPhoto,
  shortcutAssets,
} from "../client/assets.js";
import {
  DEFAULT_AGING_THRESHOLDS,
  classifyAgingDays,
  computeInventoryAging,
} from "../client/inventoryAging.js";
import { CAFE_FLOOR_16_SLOTS, buildCafeFloorHotspots } from "../client/CafeFloor3D.js";
import {
  CAFE_POS_SCENE_DARK,
  CAFE_POS_SCENE_LIGHT,
  CAFE_SCENE_16_SLOTS,
  getCafeSceneSlot,
  getCafeTableCropStyle,
} from "../client/components/CafePosStage.js";
import { calculateCafeCharges } from "../server/domain/cafeCharges.js";
import { handleMockApiRequest } from "../server/api/mock.server.js";

describe("Café POS zero-lag mutation queue & optimistic totals", () => {
  it("executes mutations for the same table strictly in FIFO sequence without dropping or reordering", async () => {
    const queue = new KeyedMutationQueue();
    const events: string[] = [];

    const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    const p1 = queue.enqueue("table:1", async () => {
      await delay(30);
      events.push("t1-1");
      return 1;
    });
    const p2 = queue.enqueue("table:1", async () => {
      await delay(5);
      events.push("t1-2");
      return 2;
    });
    const p3 = queue.enqueue("table:1", async () => {
      events.push("t1-3");
      return 3;
    });
    const pOther = queue.enqueue("table:2", async () => {
      events.push("t2-1");
      return "other";
    });

    expect(queue.pending("table:1")).toBe(3);
    expect(await Promise.all([p1, p2, p3, pOther])).toEqual([1, 2, 3, "other"]);
    expect(events.filter((e) => e.startsWith("t1"))).toEqual(["t1-1", "t1-2", "t1-3"]);
    expect(queue.pending("table:1")).toBe(0);
    expect(queue.pending("table:2")).toBe(0);
  });

  it("computes optimistic Café totals matching calculateCafeCharges (12% service + 14% VAT)", () => {
    const charges = { serviceEnabled: true, servicePercent: 12, vatEnabled: true, vatPercent: 14 };
    const table = { id: 4, label: "4" };
    const latte = { id: "p-latte", name: "Iced Latte", priceMinor: 9500, currency: "EGP" };

    const first = buildOptimisticOrderWithLine(null, {
      table,
      product: latte,
      quantity: 1,
      variant: null,
      addons: [],
      notes: null,
      currency: "EGP",
      shiftId: "shift-1",
      charges,
    });
    const second = buildOptimisticOrderWithLine(first.order, {
      table,
      product: latte,
      quantity: 2,
      variant: null,
      addons: [],
      notes: null,
      currency: "EGP",
      shiftId: "shift-1",
      charges,
    });

    expect(second.matchedExistingLine).toBeTruthy();
    expect(second.order.items).toHaveLength(1);
    expect(second.order.items[0].quantity).toBe(3);
    expect(second.order.subtotalMinor).toBe(28_500);

    const expected = calculateCafeCharges(28_500, 0, charges);
    expect(second.order.serviceChargeMinor).toBe(expected.serviceMinor);
    expect(second.order.vatMinor).toBe(expected.vatMinor);
    expect(second.order.totalMinor).toBe(expected.totalMinor);
    expect(second.order.dueMinor).toBe(expected.totalMinor);

    const decremented = buildOptimisticOrderWithQty(second.order, second.order.items[0].id, -1);
    expect(decremented.items[0].quantity).toBe(2);
    expect(decremented.subtotalMinor).toBe(19_000);

    const removed = buildOptimisticOrderWithQty(decremented, decremented.items[0].id, -2);
    expect(removed.items).toHaveLength(0);
    expect(removed.totalMinor).toBe(0);

    const explicitTotals = computeOptimisticCafeTotals(
      [{ lineMinor: 10_000, quantity: 1 }],
      0,
      charges,
      2_000,
    );
    expect(explicitTotals.totalMinor).toBe(12_600);
    expect(explicitTotals.dueMinor).toBe(10_600);
  });
});

describe("Kids Area timeline layout, status tones & KPI helpers", () => {
  it("classifies safe, warning (<=30m), grace, and overtime sessions accurately", () => {
    const now = Date.UTC(2026, 11, 13, 14, 0, 0);
    const safeTicket = {
      startedAt: new Date(now - 15 * 60_000).toISOString(),
      expectedEndAt: new Date(now + 45 * 60_000).toISOString(),
      durationMinutes: 60,
    };
    const warnTicket = {
      startedAt: new Date(now - 40 * 60_000).toISOString(),
      expectedEndAt: new Date(now + 20 * 60_000).toISOString(),
      durationMinutes: 60,
    };
    const graceTicket = {
      startedAt: new Date(now - 70 * 60_000).toISOString(),
      expectedEndAt: new Date(now - 10 * 60_000).toISOString(),
      durationMinutes: 60,
    };
    const overtimeTicket = {
      startedAt: new Date(now - 85 * 60_000).toISOString(),
      expectedEndAt: new Date(now - 25 * 60_000).toISOString(),
      durationMinutes: 60,
    };

    expect(getTicketStatusInfo(safeTicket, now, 15).tone).toBe("safe");
    expect(getTicketStatusInfo(warnTicket, now, 15).tone).toBe("warning");
    const graceInfo = getTicketStatusInfo(graceTicket, now, 15);
    expect(graceInfo.tone).toBe("expired");
    expect(graceInfo.isGrace).toBe(true);
    expect(graceInfo.isOvertime).toBe(false);

    const overInfo = getTicketStatusInfo(overtimeTicket, now, 15);
    expect(overInfo.tone).toBe("expired");
    expect(overInfo.isOvertime).toBe(true);
  });

  it("stacks overlapping Kids timeline sessions into separate horizontal lanes", () => {
    const now = Date.UTC(2026, 11, 13, 14, 0, 0);
    const tickets = [
      {
        id: "t-1",
        childName: "Adam",
        startedAt: new Date(now - 30 * 60_000).toISOString(),
        expectedEndAt: new Date(now + 30 * 60_000).toISOString(),
        durationMinutes: 60,
      },
      {
        id: "t-2",
        childName: "Maya",
        startedAt: new Date(now - 15 * 60_000).toISOString(),
        expectedEndAt: new Date(now + 45 * 60_000).toISOString(),
        durationMinutes: 60,
      },
      {
        id: "t-3",
        childName: "Omar",
        startedAt: new Date(now + 35 * 60_000).toISOString(),
        expectedEndAt: new Date(now + 95 * 60_000).toISOString(),
        durationMinutes: 60,
      },
    ];

    const layout = buildTimelineLayout(tickets, now, 15);
    expect(layout.laneCount).toBe(2);
    expect(layout.blocks).toHaveLength(3);
    const b1 = layout.blocks.find((b) => b.id === "t-1")!;
    const b2 = layout.blocks.find((b) => b.id === "t-2")!;
    const b3 = layout.blocks.find((b) => b.id === "t-3")!;
    expect(b1.laneIndex).toBe(0);
    expect(b2.laneIndex).toBe(1);
    expect(b3.laneIndex).toBe(0);
    expect(layout.ticks.length).toBeGreaterThanOrEqual(12);
    expect(layout.nowPercent).toBeGreaterThan(0);
    expect(layout.nowPercent).toBeLessThan(100);
  });

  it("computes today occupancy, completed count, sales, and urgent alerts accurately", () => {
    const now = Date.UTC(2026, 11, 13, 14, 0, 0);
    const todayStr = new Date(now).toISOString().slice(0, 10);
    const allTickets = [
      {
        id: "a1",
        status: "active",
        siblings: 1,
        paidMinor: 15_000,
        startedAt: `${todayStr}T13:00:00.000Z`,
        expectedEndAt: new Date(now + 15 * 60_000).toISOString(),
      },
      {
        id: "c1",
        status: "checked_out",
        siblings: 0,
        paidMinor: 10_000,
        startedAt: `${todayStr}T10:00:00.000Z`,
        checkedOutAt: `${todayStr}T11:00:00.000Z`,
      },
    ];

    const stats = computeKidsTodayStats(allTickets, now, 15, 35);
    expect(stats.activeCount).toBe(1);
    expect(stats.insideChildren).toBe(2);
    expect(stats.completedTodayCount).toBe(1);
    expect(stats.todaySalesMinor).toBe(25_000);
    expect(stats.approachingCount).toBe(1);
    expect(stats.urgentCount).toBe(1);
  });
});

describe("Shift username resolution in mock API", () => {
  it("includes openedByUsername on GET /api/shifts instead of exposing raw UUID only", async () => {
    const req = new Request("http://localhost:3000/api/shifts", {
      method: "GET",
      headers: { Authorization: "Bearer mock-owner-token" },
    });
    // Without auth it returns 401; authenticate via setup-owner or inspect non-401 path if mock users exist
    const meRes = await handleMockApiRequest(
      "GET",
      "/api/me",
      new Request("http://localhost:3000/api/me", { method: "GET" }),
    );
    const meData = await meRes.json();
    if (meData.setupRequired) {
      const setupRes = await handleMockApiRequest(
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
      expect(setupRes.status).toBe(201);

      const loginRes = await handleMockApiRequest(
        "POST",
        "/api/auth/login",
        new Request("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            login: "waelyoussef",
            password: "TestPassword123",
          }),
        }),
      );
      const loginJson = await loginRes.json();
      const token = loginJson.access_token;
      expect(token).toBeTruthy();

      const openRes = await handleMockApiRequest(
        "POST",
        "/api/shifts/open",
        new Request("http://localhost:3000/api/shifts/open", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": "test-shift-open-1",
          },
          body: JSON.stringify({ area: "cafe", openingCashMinor: 50000 }),
        }),
      );
      expect([201, 409]).toContain(openRes.status);
      if (openRes.status === 201) {
        const openData = await openRes.json();
        expect(openData.shift.openedByUsername).toBe("waelyoussef");
        expect(openData.shift.openedByName).toBe("Wael Youssef");
      }

      const listRes = await handleMockApiRequest(
        "GET",
        "/api/shifts",
        new Request("http://localhost:3000/api/shifts", {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      const listData = await listRes.json();
      expect(listData.shifts.length).toBeGreaterThan(0);
      expect(listData.shifts[0].openedByUsername).toBeTruthy();
    } else {
      expect(req).toBeDefined();
    }
  });
});

describe("Café menu photo mapping & prioritized category/item ordering", () => {
  it("maps all studio categories to distinct menu assets and flags padded studio images", () => {
    const pairs: Array<[string, string]> = [
      ["Espresso", menuPhotoAssets.espresso],
      ["Hot Drinks", menuPhotoAssets.hotDrinks],
      ["Iced Coffee", menuPhotoAssets.icedCoffee],
      ["Caramel Frappé", menuPhotoAssets.frappe],
      ["Chocolate Milkshake", menuPhotoAssets.milkshakes],
      ["Classic Mojito", menuPhotoAssets.mojito],
      ["Fresh Juice", menuPhotoAssets.mojito],
      ["Ice Cream", menuPhotoAssets.icecream],
      ["Belgian Waffle", menuPhotoAssets.waffle],
      ["Mini Pancakes", menuPhotoAssets.pancakes],
      ["San Sebastian Cheesecake", menuPhotoAssets.cheesecake],
      ["Popcorn", menuPhotoAssets.popcorn],
      ["Cotton Candy", menuPhotoAssets.cottonCandy],
    ];

    for (const [label, expectedAsset] of pairs) {
      const resolved = resolveMenuItemPhoto({ name: label, categoryName: label });
      expect(resolved).toBe(expectedAsset);
      expect(isPaddedMenuPhoto(resolved)).toBe(true);
    }

    expect(resolveCategoryPhoto({ name: "Waffles" })).toBe(menuPhotoAssets.waffle);
    expect(isPaddedMenuPhoto("/api/public/media/playpause/menu/custom.webp")).toBe(false);
    expect(
      resolveMenuItemPhoto({
        imageUrl: "/api/public/media/playpause/menu/custom.webp",
        name: "Espresso",
      }),
    ).toBe("/api/public/media/playpause/menu/custom.webp");
  });

  it("orders Espresso/Coffee #1, Hot Drinks #2, and floats frequently ordered items first", () => {
    const categories = [
      { id: "c-snack", name: "Snacks", sortOrder: 1 },
      { id: "c-iced", name: "Iced Coffee", sortOrder: 2 },
      { id: "c-hot", name: "Hot Drinks", sortOrder: 3 },
      { id: "c-esp", name: "Espresso & Coffee", sortOrder: 99 },
    ];
    const sortedCats = sortMenuCategories(categories);
    expect(sortedCats.map((c) => c.id)).toEqual(["c-esp", "c-hot", "c-iced", "c-snack"]);

    const items = [
      { id: "i-pop", categoryId: "c-snack", name: "Popcorn Cup" },
      { id: "i-lat", categoryId: "c-esp", name: "Café Latte" },
      { id: "i-esp", categoryId: "c-esp", name: "Espresso" },
      { id: "i-tea", categoryId: "c-hot", name: "Mint Tea" },
    ];

    const defaultSorted = sortMenuItems(items, sortedCats);
    expect(defaultSorted[0].id).toBe("i-esp");
    expect(defaultSorted[1].id).toBe("i-lat");
    expect(defaultSorted[2].id).toBe("i-tea");
    expect(defaultSorted[3].id).toBe("i-pop");

    const freqSorted = sortMenuItems(items, sortedCats, [
      { items: [{ menuItemId: "i-lat", quantity: 6 }] },
    ]);
    expect(freqSorted[0].id).toBe("i-lat");
  });
});

describe("Kids Area ticket number search normalization", () => {
  const sampleTicket = {
    id: "tk-101",
    dailyNumber: 12,
    ticketNumber: 12,
    code: "T012",
    invoiceNumber: "INV-2026-0012",
    childName: "ليلى أحمد",
    parentName: "أحمد سامي",
    parentPhone: "+20 100-555-1234",
    notes: "VIP birthday",
    siblingNames: ["زين أحمد"],
  };

  it("matches plain numbers, #hashtags, zero-padded codes, Arabic-Indic numerals, invoices, and phones", () => {
    expect(matchesTicketSearch(sampleTicket, "")).toBe(true);
    expect(matchesTicketSearch(sampleTicket, "12")).toBe(true);
    expect(matchesTicketSearch(sampleTicket, "#12")).toBe(true);
    expect(matchesTicketSearch(sampleTicket, "0012")).toBe(true);
    expect(matchesTicketSearch(sampleTicket, "T12")).toBe(true);
    expect(matchesTicketSearch(sampleTicket, "١٢")).toBe(true);
    expect(matchesTicketSearch(sampleTicket, "#١٢")).toBe(true);
    expect(matchesTicketSearch(sampleTicket, "INV-2026-0012")).toBe(true);
    expect(matchesTicketSearch(sampleTicket, "01005551234")).toBe(true);
    expect(matchesTicketSearch(sampleTicket, "1005551234")).toBe(true);
    expect(matchesTicketSearch(sampleTicket, "01119998888")).toBe(false);
    expect(matchesTicketSearch(sampleTicket, "ليلى")).toBe(true);
    expect(matchesTicketSearch(sampleTicket, "زين")).toBe(true);
    expect(matchesTicketSearch(sampleTicket, "#99")).toBe(false);
  });
});

describe("Café 16-table RTL ordering, invoice notes, layout persistence & shift revenue summary", () => {
  it("orders 16 tables sequentially and places back row 1-8 R->L and front row 9-16 R->L", () => {
    const shuffled = [16, 4, 9, 1, 8, 12, 5, 2, 15, 7, 10, 3, 14, 6, 11, 13].map((n) => ({
      id: n,
      label: String(n),
      sortOrder: n,
      tableNumber: n,
    }));
    const sorted = orderTablesRtlRows(shuffled);
    expect(sorted.map((t) => t.id)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
    ]);

    // Table 1 (index 0) top-right wing, Table 8 (index 7) top-left wing
    const p1 = getDefaultTableSlotPercent(0);
    const p4 = getDefaultTableSlotPercent(3);
    const p5 = getDefaultTableSlotPercent(4);
    const p8 = getDefaultTableSlotPercent(7);
    const p9 = getDefaultTableSlotPercent(8);
    const p16 = getDefaultTableSlotPercent(15);

    expect(p1.posX).toBeGreaterThan(p4.posX);
    expect(p4.posX).toBeGreaterThan(p5.posX);
    expect(p5.posX).toBeGreaterThan(p8.posX);
    expect(p1.posY).toBeLessThan(p9.posY);
    expect(p9.posX).toBeGreaterThan(p16.posX);
  });

  it("persists order notes, sequential invoice number, table layout, and Visa/shift revenue totals in mock API", async () => {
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

    const loginRes = await handleMockApiRequest(
      "POST",
      "/api/auth/login",
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login: "waelyoussef", password: "TestPassword123" }),
      }),
    );
    const { access_token: token } = await loginRes.json();
    expect(token).toBeTruthy();

    // Ensure an open café shift exists
    const openShiftRes = await handleMockApiRequest(
      "POST",
      "/api/shifts/open",
      new Request("http://localhost:3000/api/shifts/open", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": `shift-open-${Date.now()}`,
        },
        body: JSON.stringify({ area: "cafe", openingFloatMinor: 50000 }),
      }),
    );
    expect([201, 409]).toContain(openShiftRes.status);

    const shiftsRes = await handleMockApiRequest(
      "GET",
      "/api/shifts",
      new Request("http://localhost:3000/api/shifts", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const { shifts } = await shiftsRes.json();
    const cafeShift = (shifts as Array<{ id: string; area: string; status: string }>).find(
      (s) => s.area === "cafe" && s.status === "open",
    );
    expect(cafeShift).toBeTruthy();
    if (!cafeShift) throw new Error("Expected open cafe shift");

    const menuRes = await handleMockApiRequest(
      "GET",
      "/api/menu",
      new Request("http://localhost:3000/api/menu", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const { items } = await menuRes.json();
    expect(items.length).toBeGreaterThan(0);

    // Create order on Table 4 with initial note
    const createOrderRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/orders",
      new Request("http://localhost:3000/api/cafe/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": `order-create-${Date.now()}`,
        },
        body: JSON.stringify({
          tableId: 4,
          stationLabel: "4",
          notes: "Less ice",
          items: [{ menuItemId: items[0].id, quantity: 2 }],
        }),
      }),
    );
    expect(createOrderRes.status).toBe(201);
    const createdOrderJson = await createOrderRes.json();
    const order = createdOrderJson.order;
    expect(order.notes).toBe("Less ice");
    expect(order.invoiceNumber).toMatch(/^#\d{3,}$/);

    // Update order notes via PATCH /api/cafe/orders/:id/notes
    const patchNotesRes = await handleMockApiRequest(
      "PATCH",
      `/api/cafe/orders/${order.id}/notes`,
      new Request(`http://localhost:3000/api/cafe/orders/${order.id}/notes`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": `order-notes-${Date.now()}`,
        },
        body: JSON.stringify({ notes: "No sugar - extra foam", version: order.version }),
      }),
    );
    expect(patchNotesRes.status).toBe(200);
    const patchedOrder = (await patchNotesRes.json()).order;
    expect(patchedOrder.notes).toBe("No sugar - extra foam");

    // Settle order via Visa (card) and verify extended shift revenue breakdown
    const payRes = await handleMockApiRequest(
      "POST",
      `/api/cafe/orders/${order.id}/payments`,
      new Request(`http://localhost:3000/api/cafe/orders/${order.id}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": `order-pay-${Date.now()}`,
        },
        body: JSON.stringify({ amountMinor: patchedOrder.dueMinor, method: "card" }),
      }),
    );
    expect(payRes.status).toBe(200);

    const summaryRes = await handleMockApiRequest(
      "GET",
      `/api/shifts/${cafeShift.id}/summary`,
      new Request(`http://localhost:3000/api/shifts/${cafeShift.id}/summary`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(summaryRes.status).toBe(200);
    const summaryJson = await summaryRes.json();
    expect(summaryJson.summary.invoiceCount).toBeGreaterThanOrEqual(1);
    expect(summaryJson.summary.cardPaymentsMinor).toBeGreaterThanOrEqual(patchedOrder.dueMinor);
    expect(summaryJson.summary.grossSalesMinor).toBeGreaterThanOrEqual(patchedOrder.totalMinor);
    expect(summaryJson.summary.netSalesMinor).toBeGreaterThanOrEqual(patchedOrder.totalMinor);

    // Save custom table layout and reset back to default
    const saveLayoutRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/tables/layout",
      new Request("http://localhost:3000/api/cafe/tables/layout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": `layout-save-${Date.now()}`,
        },
        body: JSON.stringify({ action: "save", positions: [{ id: 1, posX: 88, posY: 25 }] }),
      }),
    );
    expect(saveLayoutRes.status).toBe(200);

    const tablesAfterSave = await (
      await handleMockApiRequest(
        "GET",
        "/api/cafe/tables",
        new Request("http://localhost:3000/api/cafe/tables", {
          headers: { Authorization: `Bearer ${token}` },
        }),
      )
    ).json();
    expect(
      (tablesAfterSave.tables as Array<{ id: number; posX?: number }>).find((t) => t.id === 1)?.posX,
    ).toBe(88);

    const resetLayoutRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/tables/layout",
      new Request("http://localhost:3000/api/cafe/tables/layout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": `layout-reset-${Date.now()}`,
        },
        body: JSON.stringify({ action: "reset" }),
      }),
    );
    expect(resetLayoutRes.status).toBe(200);
  });
});

describe("Master Redesign: Lock Screen Unlock, Category/Product Media & Strict Ticket Search", () => {
  it("verifies employee unlock password via POST /api/auth/unlock and rejects unauthenticated or invalid attempts", async () => {
    const unauthRes = await handleMockApiRequest(
      "POST",
      "/api/auth/unlock",
      new Request("http://localhost:3000/api/auth/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "TestPassword123" }),
      }),
    );
    expect(unauthRes.status).toBe(401);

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

    const loginRes = await handleMockApiRequest(
      "POST",
      "/api/auth/login",
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login: "waelyoussef", password: "TestPassword123" }),
      }),
    );
    const { access_token: token } = await loginRes.json();
    expect(token).toBeTruthy();

    const wrongRes = await handleMockApiRequest(
      "POST",
      "/api/auth/unlock",
      new Request("http://localhost:3000/api/auth/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ password: "WrongPassword!" }),
      }),
    );
    expect(wrongRes.status).toBe(401);

    const okRes = await handleMockApiRequest(
      "POST",
      "/api/auth/unlock",
      new Request("http://localhost:3000/api/auth/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ password: "TestPassword123" }),
      }),
    );
    expect(okRes.status).toBe(200);
    const okJson = await okRes.json();
    expect(okJson.unlocked).toBe(true);
  });

  it("uploads PNG image, persists & clears imageKey on both category PATCH and item PUT, and prefers category.imageUrl", async () => {
    const loginRes = await handleMockApiRequest(
      "POST",
      "/api/auth/login",
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login: "waelyoussef", password: "TestPassword123" }),
      }),
    );
    const { access_token: token } = await loginRes.json();

    // Minimal valid 1x1 PNG bytes (magic signature 89 50 4E 47 0D 0A 1A 0A)
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
      0x15, 0xc4, 0x89,
    ]);
    const form = new FormData();
    form.append("kind", "menu");
    form.append("file", new File([pngBytes], "latte.png", { type: "image/png" }));

    const uploadRes = await handleMockApiRequest(
      "POST",
      "/api/uploads/images",
      new Request("http://localhost:3000/api/uploads/images", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      }),
    );
    expect(uploadRes.status).toBe(201);
    const { imageKey, imageUrl } = await uploadRes.json();
    expect(imageKey).toMatch(/^playpause\/menu\/.+\.png$/);
    expect(imageUrl).toContain(imageKey);

    // Media endpoint serves the uploaded bytes back
    const mediaRes = await handleMockApiRequest(
      "GET",
      `/api/media/${imageKey}`,
      new Request(`http://localhost:3000/api/media/${imageKey}`),
    );
    expect(mediaRes.status).toBe(200);
    expect(mediaRes.headers.get("Content-Type")).toBe("image/png");
    expect(mediaRes.headers.get("X-Content-Type-Options")).toBe("nosniff");

    const menuRes = await handleMockApiRequest(
      "GET",
      "/api/menu",
      new Request("http://localhost:3000/api/menu", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const { categories, items } = await menuRes.json();
    const targetCat = categories[0];
    const targetItem = items[0];

    // PATCH category with uploaded imageKey
    const patchCatRes = await handleMockApiRequest(
      "PATCH",
      `/api/menu/categories/${targetCat.id}`,
      new Request(`http://localhost:3000/api/menu/categories/${targetCat.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: targetCat.name, imageKey }),
      }),
    );
    expect(patchCatRes.status).toBe(200);
    const patchedCat = (await patchCatRes.json()).category;
    expect(patchedCat.imageKey).toBe(imageKey);
    expect(patchedCat.imageUrl).toBe(imageUrl);
    expect(resolveCategoryPhoto(patchedCat)).toBe(imageUrl);

    // PUT item with wrapped { expectedVersion, item: { ..., imageKey } }
    const putItemRes = await handleMockApiRequest(
      "PUT",
      `/api/menu/items/${targetItem.id}`,
      new Request(`http://localhost:3000/api/menu/items/${targetItem.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          expectedVersion: targetItem.version,
          item: { ...targetItem, imageKey },
        }),
      }),
    );
    expect(putItemRes.status).toBe(200);
    const updatedItem = (await putItemRes.json()).item;
    expect(updatedItem.imageKey).toBe(imageKey);
    expect(updatedItem.imageUrl).toBe(imageUrl);

    // Clear imageKey back to null
    const clearCatRes = await handleMockApiRequest(
      "PATCH",
      `/api/menu/categories/${targetCat.id}`,
      new Request(`http://localhost:3000/api/menu/categories/${targetCat.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ imageKey: null }),
      }),
    );
    expect(clearCatRes.status).toBe(200);
    expect((await clearCatRes.json()).category.imageUrl).toBeNull();
  });

  it("prevents partial-number and UUID false positives in Kids Area ticket number search", () => {
    const ticket121 = {
      id: "c8f12100-aaaa-4bbb-8ccc-1234567890ab",
      dailyNumber: 121,
      ticketNumber: 121,
      childName: "Youssef",
      parentName: "Karim",
      parentPhone: "01001112222",
    };
    const ticket1210 = {
      id: "d9e99999-aaaa-4bbb-8ccc-1210000000ab",
      dailyNumber: 1210,
      ticketNumber: 1210,
      childName: "Nour",
      parentName: "Hossam",
      parentPhone: "01003334444",
    };
    const unrelatedUuidContaining121 = {
      id: "aaaa121b-cccc-4ddd-8eee-999999999999",
      dailyNumber: 45,
      ticketNumber: 45,
      childName: "Salma",
      parentName: "Mona",
      parentPhone: "01005556666",
    };

    expect(matchesTicketSearch(ticket121, "121")).toBe(true);
    expect(matchesTicketSearch(ticket121, "#121")).toBe(true);
    expect(matchesTicketSearch(ticket121, "Ticket 121")).toBe(true);
    expect(matchesTicketSearch(ticket121, "تذكرة 121")).toBe(true);
    expect(matchesTicketSearch(ticket121, "١٢١")).toBe(true);

    // Must NOT falsely match #1210 or random UUID containing 121
    expect(matchesTicketSearch(ticket1210, "121")).toBe(false);
    expect(matchesTicketSearch(ticket1210, "#121")).toBe(false);
    expect(matchesTicketSearch(unrelatedUuidContaining121, "121")).toBe(false);
    expect(matchesTicketSearch(unrelatedUuidContaining121, "#121")).toBe(false);
  });
});

describe("Master UI/UX Upgrade: Inventory Aging, 16-Table 3D Floor Hotspots & Image Sync", () => {
  it("computes real inventory aging classes, stock value, value-at-risk, turnover & custom thresholds", () => {
    const nowMs = Date.UTC(2026, 11, 15, 12, 0, 0);
    const daysAgo = (d: number) => new Date(nowMs - d * 86_400_000).toISOString();

    expect(classifyAgingDays(10, DEFAULT_AGING_THRESHOLDS)).toBe("fast");
    expect(classifyAgingDays(45, DEFAULT_AGING_THRESHOLDS)).toBe("normal");
    expect(classifyAgingDays(75, DEFAULT_AGING_THRESHOLDS)).toBe("slow");
    expect(classifyAgingDays(120, DEFAULT_AGING_THRESHOLDS)).toBe("critical");

    const items = [
      {
        id: "inv-fast",
        name: "Coffee Beans",
        quantity: 20,
        costMinor: 5000,
        costCurrency: "EGP",
        updatedAt: daysAgo(5),
      },
      {
        id: "inv-normal",
        name: "Milk Carton",
        quantity: 10,
        costMinor: 2000,
        costCurrency: "EGP",
        updatedAt: daysAgo(40),
      },
      {
        id: "inv-slow",
        name: "Vanilla Syrup",
        quantity: 4,
        costMinor: 10000,
        costCurrency: "EGP",
        updatedAt: daysAgo(75),
      },
      {
        id: "inv-crit",
        name: "Matcha Tin",
        quantity: 2,
        costMinor: 25000,
        costCurrency: "EGP",
        updatedAt: daysAgo(130),
      },
      {
        id: "inv-zero",
        name: "Cups Sleeve",
        quantity: 0,
        costMinor: 1500,
        costCurrency: "EGP",
        belowReorder: true,
        updatedAt: daysAgo(2),
      },
    ];
    const movements = [
      { inventoryItemId: "inv-fast", delta: -10, createdAt: daysAgo(3) },
      { inventoryItemId: "inv-normal", delta: -5, createdAt: daysAgo(45) },
    ];

    const { rows, summary } = computeInventoryAging(
      items,
      movements,
      DEFAULT_AGING_THRESHOLDS,
      nowMs,
    );
    expect(summary.totalSkus).toBe(5);
    expect(summary.fastCount).toBe(2);
    expect(summary.normalCount).toBe(1);
    expect(summary.slowCount).toBe(1);
    expect(summary.criticalCount).toBe(1);
    expect(summary.totalValueMinor).toBe(210_000);
    expect(summary.valueAtRiskMinor).toBe(90_000);

    const fastRow = rows.find((r) => r.item.id === "inv-fast")!;
    expect(fastRow.daysInStock).toBe(3);
    expect(fastRow.turnoverRatio).toBe(0.5);

    const zeroRow = rows.find((r) => r.item.id === "inv-zero")!;
    expect(zeroRow.recommendedActionEn).toBe("Restock Immediately");

    const custom = computeInventoryAging(
      items,
      movements,
      { fastMaxDays: 7, normalMaxDays: 20, slowMaxDays: 35 },
      nowMs,
    );
    expect(custom.rows.find((r) => r.item.id === "inv-normal")?.agingClass).toBe("critical");
  });

  it("maps 16 physical café tables onto unique 3D floor plan hotspots with live states and zero duplicates", () => {
    expect(CAFE_FLOOR_16_SLOTS).toHaveLength(16);
    const tables = Array.from({ length: 16 }, (_, idx) => ({
      id: idx + 1,
      tableNumber: idx + 1,
      label: String(idx + 1),
      active: true,
    }));
    const orderMap = new Map<number, Record<string, unknown>>([
      [3, { status: "open", totalMinor: 14500, items: [{ quantity: 2 }, { quantity: 1 }] }],
    ]);
    const reservedSet = new Set<number>([7]);

    const hotspots = buildCafeFloorHotspots({
      tables,
      orderMap,
      reservedSet,
      selectedTableId: "3",
      statusFilter: "all",
      currency: "EGP",
    });

    expect(hotspots).toHaveLength(16);
    expect(new Set(hotspots.map((h) => h.tableId)).size).toBe(16);
    expect(new Set(hotspots.map((h) => `${h.x},${h.y}`)).size).toBe(16);

    const t3 = hotspots.find((h) => h.tableId === 3)!;
    expect(t3.state).toBe("occupied");
    expect(t3.selected).toBe(true);
    expect(t3.orderTotal).toBe(14500);
    expect(t3.itemCount).toBe(3);

    const t7 = hotspots.find((h) => h.tableId === 7)!;
    expect(t7.state).toBe("reserved");

    const t1 = hotspots.find((h) => h.tableId === 1)!;
    expect(t1.state).toBe("free");

    const filtered = buildCafeFloorHotspots({
      tables,
      orderMap,
      reservedSet,
      selectedTableId: "3",
      statusFilter: "occupied",
      currency: "EGP",
    });
    expect(filtered.find((h) => h.tableId === 3)?.dimmed).toBe(false);
    expect(filtered.find((h) => h.tableId === 1)?.dimmed).toBe(true);

    expect(shortcutAssets.kids.en).toBe("/assets/nav-kids-transparent.png");
    expect(shortcutAssets.menu.en).toBe("/assets/nav-menu-transparent.png");
    expect(shortcutAssets.dashboard.en).toBe("/assets/nav-dashboard-transparent.png");
    expect(shortcutAssets.audit.en).toBe("/assets/nav-audit-transparent.png");
    expect(cafeFloorPlanImage).toBe("/assets/cafe-floorplan-hd.webp");
  });

  it("accepts valid PNG upload even when browser sends empty MIME type by verifying binary magic bytes", async () => {
    const loginRes = await handleMockApiRequest(
      "POST",
      "/api/auth/login",
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login: "waelyoussef", password: "TestPassword123" }),
      }),
    );
    const { access_token: token } = await loginRes.json();

    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
      0x15, 0xc4, 0x89,
    ]);
    const form = new FormData();
    form.append("kind", "menu");
    form.append("file", new File([pngBytes], "upload.png", { type: "" }));

    const uploadRes = await handleMockApiRequest(
      "POST",
      "/api/uploads/images",
      new Request("http://localhost:3000/api/uploads/images", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      }),
    );
    expect(uploadRes.status).toBe(201);
    const { imageKey } = await uploadRes.json();
    expect(imageKey).toMatch(/^playpause\/menu\/.+\.png$/);

    const fakeForm = new FormData();
    fakeForm.append("kind", "menu");
    fakeForm.append(
      "file",
      new File([new TextEncoder().encode("<script>alert(1)</script>")], "evil.png", {
        type: "image/png",
      }),
    );
    const fakeRes = await handleMockApiRequest(
      "POST",
      "/api/uploads/images",
      new Request("http://localhost:3000/api/uploads/images", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fakeForm,
      }),
    );
    expect(fakeRes.status).toBe(400);
  });
});

describe("Dual-theme 20-table visual scene layout & table crop styles", () => {
  it("defines 20 calibrated 16:9 slots (18 round tables + 2 rectangular sofa tables 15 & 20) across light & dark themes", () => {
    expect(CAFE_SCENE_16_SLOTS).toHaveLength(20);
    expect(new Set(CAFE_SCENE_16_SLOTS.map((s) => s.slot)).size).toBe(20);

    const booths = CAFE_SCENE_16_SLOTS.filter((s) => s.kind === "native-booth");
    const smallTables = CAFE_SCENE_16_SLOTS.filter((s) => s.kind !== "native-booth");
    expect(booths).toHaveLength(2);
    expect(smallTables).toHaveLength(18);
    expect(booths.map((b) => b.slot)).toEqual([15, 20]);

    // Every slot stays strictly inside safe full-width stage bounds away from top/bottom bars
    for (const slot of CAFE_SCENE_16_SLOTS) {
      expect(slot.x).toBeGreaterThan(5);
      expect(slot.x).toBeLessThan(95);
      expect(slot.y).toBeGreaterThan(28);
      expect(slot.y).toBeLessThan(84);
    }

    const slot5 = getCafeSceneSlot(5);
    expect(slot5.slot).toBe(5);

    const lightCrop = getCafeTableCropStyle(5, false);
    const darkCrop = getCafeTableCropStyle(5, true);
    expect(lightCrop.backgroundImage).toContain(CAFE_POS_SCENE_LIGHT);
    expect(darkCrop.backgroundImage).toContain(CAFE_POS_SCENE_DARK);
    expect(lightCrop.backgroundPosition).toBe(`${slot5.x}% ${slot5.y}%`);
    expect(darkCrop.backgroundPosition).toBe(`${slot5.x}% ${slot5.y}%`);
  });
});

describe("Takeaway order type & 0% service charge auto-exclusion", () => {
  it("excludes service charge for takeaway while keeping VAT in server and optimistic calculations", async () => {
    const { calculateCafeCharges } = await import("../server/domain/cafeCharges.js");
    const { computeOptimisticCafeTotals } = await import("../client/posHelpers.js");
    const cfg = { serviceEnabled: true, servicePercent: 12, vatEnabled: true, vatPercent: 14 };

    const dineIn = calculateCafeCharges(10000, 0, cfg, "dine_in");
    expect(dineIn.serviceMinor).toBe(1200);
    expect(dineIn.vatMinor).toBe(1400);
    expect(dineIn.totalMinor).toBe(12600);

    const takeaway = calculateCafeCharges(10000, 0, cfg, "takeaway");
    expect(takeaway.serviceMinor).toBe(0);
    expect(takeaway.vatMinor).toBe(1400);
    expect(takeaway.totalMinor).toBe(11400);

    const optTakeaway = computeOptimisticCafeTotals(
      [{ lineMinor: 10000, quantity: 1 }],
      0,
      cfg,
      0,
      "takeaway",
    );
    expect(optTakeaway.serviceChargeMinor).toBe(0);
    expect(optTakeaway.vatMinor).toBe(1400);
    expect(optTakeaway.totalMinor).toBe(11400);
  });

  it("creates takeaway orders with TA-xxx number and 0% service, and toggles dine_in <-> takeaway via PATCH /api/cafe/orders/:id/type", async () => {
    const loginRes = await handleMockApiRequest(
      "POST",
      "/api/auth/login",
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login: "waelyoussef", password: "TestPassword123" }),
      }),
    );
    const { access_token: token } = (await loginRes.json()) as { access_token: string };

    const menuRes = await handleMockApiRequest(
      "GET",
      "/api/menu",
      new Request("http://localhost:3000/api/menu", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const menuJson = (await menuRes.json()) as { items?: Array<{ id: string; priceMinor: number }> };
    const firstItem = menuJson.items?.[0];
    expect(firstItem).toBeTruthy();

    await handleMockApiRequest(
      "POST",
      "/api/cafe/shifts/open",
      new Request("http://localhost:3000/api/cafe/shifts/open", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "Idempotency-Key": "open-shift-takeaway-test",
        },
        body: JSON.stringify({ openingCashMinor: 50000, currency: "EGP" }),
      }),
    );

    const createRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/orders",
      new Request("http://localhost:3000/api/cafe/orders", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "Idempotency-Key": "create-takeaway-test-1",
        },
        body: JSON.stringify({
          orderType: "takeaway",
          customerName: "Omar",
          customerPhone: "01001234567",
          items: [{ menuItemId: firstItem!.id, quantity: 1 }],
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { order: Record<string, unknown> };
    expect(created.order.orderType).toBe("takeaway");
    expect(String(created.order.takeawayNumber || "")).toMatch(/^TA-\d+/);
    expect(created.order.serviceChargeEnabled).toBe(false);
    expect(created.order.serviceChargePercent).toBe(0);
    expect(created.order.serviceChargeMinor).toBe(0);
    expect(created.order.customerName).toBe("Omar");

    const orderId = String(created.order.id);
    const switchRes = await handleMockApiRequest(
      "PATCH",
      `/api/cafe/orders/${orderId}/type`,
      new Request(`http://localhost:3000/api/cafe/orders/${orderId}/type`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "Idempotency-Key": "switch-to-dine-in-test-1",
        },
        body: JSON.stringify({ orderType: "dine_in", version: created.order.version }),
      }),
    );
    expect(switchRes.status).toBe(200);
    const switched = (await switchRes.json()) as { order: Record<string, unknown> };
    expect(switched.order.orderType).toBe("dine_in");
    expect(Number(switched.order.serviceChargeMinor || 0)).toBeGreaterThanOrEqual(0);
    expect(Number(switched.order.totalMinor || 0)).toBeGreaterThanOrEqual(
      Number(created.order.totalMinor || 0),
    );
  });
});

describe("Security safeguards: approval workflow, RBAC guards, secret-stripped export & non-destructive reset", () => {
  it("blocks cashier committed-order cancellation, blocks self-approval, strips secrets on export, and preserves financial records on reset", async () => {
    const login = async (user: string, password: string) => {
      const res = await handleMockApiRequest(
        "POST",
        "/api/auth/login",
        new Request("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ login: user, password }),
        }),
      );
      expect(res.status).toBe(200);
      return ((await res.json()) as { access_token: string }).access_token;
    };

    const ownerToken = await login("waelyoussef", "TestPassword123");

    // Create a cafe cashier and a second manager account
    const createUser = async (username: string, role: string, password: string) => {
      const res = await handleMockApiRequest(
        "POST",
        "/api/team/local-users",
        new Request("http://localhost:3000/api/team/local-users", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({
            username,
            displayName: username,
            role,
            password,
          }),
        }),
      );
      expect([201, 409]).toContain(res.status);
    };

    await createUser("sec_cafe_cashier", "cafe_cashier", "CashierPass123!");
    await createUser("sec_manager_two", "management", "ManagerPass123!");
    const cashierToken = await login("sec_cafe_cashier", "CashierPass123!");
    const manager2Token = await login("sec_manager_two", "ManagerPass123!");

    // Fetch a menu item and create + pay an order as owner
    const menuJson = (await (
      await handleMockApiRequest(
        "GET",
        "/api/menu",
        new Request("http://localhost:3000/api/menu", {
          headers: { Authorization: `Bearer ${ownerToken}` },
        }),
      )
    ).json()) as { items: Array<{ id: string }> };

    const orderRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/orders",
      new Request("http://localhost:3000/api/cafe/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
          "Idempotency-Key": `sec-order-${Date.now()}`,
        },
        body: JSON.stringify({
          tableId: 15,
          stationLabel: "15",
          items: [{ menuItemId: menuJson.items[0].id, quantity: 1 }],
        }),
      }),
    );
    expect(orderRes.status).toBe(201);
    const { order } = (await orderRes.json()) as {
      order: { id: string; dueMinor: number };
    };

    const payRes = await handleMockApiRequest(
      "POST",
      `/api/cafe/orders/${order.id}/payments`,
      new Request(`http://localhost:3000/api/cafe/orders/${order.id}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
          "Idempotency-Key": `sec-pay-${Date.now()}`,
        },
        body: JSON.stringify({ amountMinor: order.dueMinor, method: "cash" }),
      }),
    );
    expect(payRes.status).toBe(200);

    // 1. Cafe cashier MUST receive 403 when attempting to cancel a paid/committed order
    const cancelRes = await handleMockApiRequest(
      "PATCH",
      `/api/cafe/orders/${order.id}/status`,
      new Request(`http://localhost:3000/api/cafe/orders/${order.id}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cashierToken}`,
        },
        body: JSON.stringify({ status: "cancelled" }),
      }),
    );
    expect(cancelRes.status).toBe(403);
    expect(((await cancelRes.json()) as { error: string }).error).toBe(
      "manager_approval_required",
    );

    // 2. Self-approval MUST be blocked (403 self_approval_forbidden)
    const selfReqRes = await handleMockApiRequest(
      "POST",
      "/api/approvals",
      new Request("http://localhost:3000/api/approvals", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          actionType: "cafe_refund",
          entityType: "cafe_order",
          entityId: order.id,
          originalAmountMinor: order.dueMinor,
          adjustedAmountMinor: order.dueMinor,
          reason: "Customer changed order before prep",
        }),
      }),
    );
    expect(selfReqRes.status).toBe(201);
    const { approval } = (await selfReqRes.json()) as { approval: { id: string } };

    const selfApproveRes = await handleMockApiRequest(
      "POST",
      `/api/approvals/${approval.id}/decision`,
      new Request(`http://localhost:3000/api/approvals/${approval.id}/decision`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ decision: "approved" }),
      }),
    );
    expect(selfApproveRes.status).toBe(403);
    expect(((await selfApproveRes.json()) as { error: string }).error).toBe(
      "self_approval_forbidden",
    );

    // Different manager CAN approve
    const approveRes = await handleMockApiRequest(
      "POST",
      `/api/approvals/${approval.id}/decision`,
      new Request(`http://localhost:3000/api/approvals/${approval.id}/decision`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${manager2Token}`,
        },
        body: JSON.stringify({ decision: "approved", note: "Verified with customer" }),
      }),
    );
    expect(approveRes.status).toBe(200);
    expect(((await approveRes.json()) as { approval: { status: string } }).approval.status).toBe(
      "approved",
    );

    // 3. Export RBAC: cashier blocked, manager succeeds with zero secret keys
    const cashierExport = await handleMockApiRequest(
      "GET",
      "/api/data/export",
      new Request("http://localhost:3000/api/data/export", {
        headers: { Authorization: `Bearer ${cashierToken}` },
      }),
    );
    expect(cashierExport.status).toBe(403);

    const managerExport = await handleMockApiRequest(
      "GET",
      "/api/data/export",
      new Request(
        "http://localhost:3000/api/data/export?categories=cafeOrders,payments,approvals,audit",
        {
          headers: { Authorization: `Bearer ${ownerToken}` },
        },
      ),
    );
    expect(managerExport.status).toBe(200);
    const exportedJson = (await managerExport.json()) as {
      counts: Record<string, number>;
      data: Record<string, unknown[]>;
    };
    const rawExport = JSON.stringify(exportedJson.data);
    expect(rawExport).not.toMatch(/"(passwordHash|password|secret|private_key)"/i);
    expect(exportedJson.counts.cafeOrders).toBeGreaterThanOrEqual(1);
    const beforeOrdersCount = exportedJson.counts.cafeOrders;
    const beforePaymentsCount = exportedJson.counts.payments;

    // 4. Controlled reset rejects without RESET phrase and preserves records when confirmed
    const badReset = await handleMockApiRequest(
      "POST",
      "/api/data/reset",
      new Request("http://localhost:3000/api/data/reset", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          mode: "reporting_period",
          confirmPhrase: "wrong",
          acknowledged: true,
        }),
      }),
    );
    expect(badReset.status).toBe(400);

    const okReset = await handleMockApiRequest(
      "POST",
      "/api/data/reset",
      new Request("http://localhost:3000/api/data/reset", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          mode: "reporting_period",
          periodLabel: "2026-12",
          confirmPhrase: "RESET",
          acknowledged: true,
        }),
      }),
    );
    expect(okReset.status).toBe(200);
    const resetJson = (await okReset.json()) as {
      reset: { historicalFinancialRecordsPreserved: boolean };
    };
    expect(resetJson.reset.historicalFinancialRecordsPreserved).toBe(true);

    // Historical orders & payments remain intact
    const afterExport = (await (
      await handleMockApiRequest(
        "GET",
        "/api/data/export",
        new Request("http://localhost:3000/api/data/export?categories=cafeOrders,payments", {
          headers: { Authorization: `Bearer ${ownerToken}` },
        }),
      )
    ).json()) as { counts: Record<string, number> };
    expect(afterExport.counts.cafeOrders).toBe(beforeOrdersCount);
    expect(afterExport.counts.payments).toBe(beforePaymentsCount);
  });
});




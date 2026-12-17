import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_ROLE_PERMISSIONS,
  canAccessPage,
  hasPermission,
  resolveUserPermissions,
  sanitizeCustomPermissions,
} from "../shared/permissions.js";
import { DEFAULT_KIDS_CAPACITY, computeKidsTodayStats } from "../client/posHelpers.js";
import {
  __resetKidsAlarmForTests,
  clearOvertimeAlarmForTicket,
  isKidsAlarmMuted,
  setKidsAlarmMuted,
  triggerOvertimeAlarmOnce,
} from "../client/kidsAlarm.js";
import { computeInventoryAnalytics } from "../client/inventoryInsights.js";
import { CAFE_FLOOR_16_SLOTS, buildCafeFloorHotspots } from "../client/CafeFloor3D.js";
import {
  DEFAULT_3D_TABLE_SLOTS,
  mapPosTablesTo3DFloor,
} from "../client/components/Cafe3DFloorPlan.js";
import { handleMockApiRequest } from "../server/api/mock.server.js";

async function setupUsersForRbacTest() {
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

  const login = async (username: string, password: string) => {
    const res = await handleMockApiRequest(
      "POST",
      "/api/auth/login",
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login: username, password }),
      }),
    );
    return (await res.json()).access_token as string;
  };

  const ownerToken = await login("waelyoussef", "TestPassword123");
  expect(ownerToken).toBeTruthy();

  const createStaff = async (
    username: string,
    name: string,
    role: string,
    permissions?: Record<string, boolean>,
  ) => {
    await handleMockApiRequest(
      "POST",
      "/api/team/local-users",
      new Request("http://localhost:3000/api/team/local-users", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ownerToken}`,
          "Idempotency-Key": `rbac-create-${username}`,
        },
        body: JSON.stringify({ username, name, role, password: "StaffPassword123", permissions }),
      }),
    );
  };

  await createStaff("rbac_cafe_staff", "Cafe RBAC Staff", "cafe_cashier");
  await createStaff("rbac_mgr_one", "Manager One", "management");
  await createStaff("rbac_mgr_two", "Manager Two", "management");

  const usersRes = await handleMockApiRequest(
    "GET",
    "/api/team/users",
    new Request("http://localhost:3000/api/team/users", {
      headers: { Authorization: `Bearer ${ownerToken}` },
    }),
  );
  const { users } = await usersRes.json();
  const owner = users.find((u: any) => u.isOwner);
  const cafeStaff = users.find((u: any) => u.username === "rbac_cafe_staff");
  const mgrOne = users.find((u: any) => u.username === "rbac_mgr_one");
  const mgrTwo = users.find((u: any) => u.username === "rbac_mgr_two");

  return {
    owner,
    cafeStaff,
    mgrOne,
    mgrTwo,
    ownerToken,
    cafeToken: await login("rbac_cafe_staff", "StaffPassword123"),
    mgrOneToken: await login("rbac_mgr_one", "StaffPassword123"),
  };
}

describe("Master Upgrade — Granular RBAC Permissions & Backend Enforcement", () => {
  it("resolves role defaults and custom overrides accurately while rejecting unknown permission keys", () => {
    expect(() =>
      sanitizeCustomPermissions({
        view_financial_reports: true,
        unknown_fake_perm: true,
      }),
    ).toThrow(/Unknown permission key/i);

    const clean = sanitizeCustomPermissions({
      view_financial_reports: true,
      manage_cafe_tables: false,
    });
    expect(clean).toEqual({ view_financial_reports: true, manage_cafe_tables: false });

    const baseCafe = resolveUserPermissions("cafe_cashier", false, null);
    expect(new Set(baseCafe)).toEqual(new Set(DEFAULT_ROLE_PERMISSIONS.cafe_cashier));
    expect(baseCafe).not.toContain("view_financial_reports");

    const upgradedCafe = resolveUserPermissions("cafe_cashier", false, clean);
    expect(upgradedCafe).toContain("view_financial_reports");
    expect(upgradedCafe).not.toContain("manage_cafe_tables");

    const userObj = {
      role: "cafe_cashier" as const,
      isOwner: false,
      customPermissions: clean,
      permissions: upgradedCafe,
    };
    expect(hasPermission(userObj, "view_financial_reports")).toBe(true);
    expect(canAccessPage(userObj, "reports")).toBe(true);
    expect(canAccessPage(userObj, "inventory")).toBe(false);
  });

  it("enforces granular permissions server-side, blocks self-escalation, and protects Owner controls", async () => {
    const { owner, cafeStaff, mgrOne, mgrTwo, ownerToken, cafeToken, mgrOneToken } =
      await setupUsersForRbacTest();

    // 1. By default, cafe_cashier cannot access daily financial reports (403)
    const deniedReports = await handleMockApiRequest(
      "GET",
      "/api/reports/daily",
      new Request("http://localhost:3000/api/reports/daily", {
        headers: { Authorization: `Bearer ${cafeToken}` },
      }),
    );
    expect(deniedReports.status).toBe(403);

    // 2. Owner grants view_financial_reports to cafe_cashier
    const grantRes = await handleMockApiRequest(
      "PATCH",
      `/api/team/users/${cafeStaff.id}`,
      new Request(`http://localhost:3000/api/team/users/${cafeStaff.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ permissions: { view_financial_reports: true } }),
      }),
    );
    expect(grantRes.status).toBe(200);
    const grantBody = await grantRes.json();
    expect(grantBody.user.permissions).toContain("view_financial_reports");

    // 3. Now cafe_cashier CAN access daily financial reports (200)
    const allowedReports = await handleMockApiRequest(
      "GET",
      "/api/reports/daily",
      new Request("http://localhost:3000/api/reports/daily", {
        headers: { Authorization: `Bearer ${cafeToken}` },
      }),
    );
    expect(allowedReports.status).toBe(200);

    // 4. Manager cannot edit own permissions (self-escalation blocked -> 403)
    const selfEdit = await handleMockApiRequest(
      "PATCH",
      `/api/team/users/${mgrOne.id}`,
      new Request(`http://localhost:3000/api/team/users/${mgrOne.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${mgrOneToken}` },
        body: JSON.stringify({ permissions: { manage_employees: true } }),
      }),
    );
    expect(selfEdit.status).toBe(403);

    // 5. Non-owner manager cannot grant owner-only manage_employees or edit another manager
    const escalateOther = await handleMockApiRequest(
      "PATCH",
      `/api/team/users/${cafeStaff.id}`,
      new Request(`http://localhost:3000/api/team/users/${cafeStaff.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${mgrOneToken}` },
        body: JSON.stringify({ permissions: { manage_employees: true } }),
      }),
    );
    expect(escalateOther.status).toBe(403);

    const editPeerMgr = await handleMockApiRequest(
      "PATCH",
      `/api/team/users/${mgrTwo.id}`,
      new Request(`http://localhost:3000/api/team/users/${mgrTwo.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${mgrOneToken}` },
        body: JSON.stringify({ permissions: { view_inventory: false } }),
      }),
    );
    expect(editPeerMgr.status).toBe(403);

    // 6. Owner account cannot be deactivated/restricted (409)
    const protectOwner = await handleMockApiRequest(
      "PATCH",
      `/api/team/users/${owner.id}`,
      new Request(`http://localhost:3000/api/team/users/${owner.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ active: false }),
      }),
    );
    expect(protectOwner.status).toBe(409);
  });
});

describe("Master Upgrade — Kids Area 75-Child Capacity & Gentle Overtime Alarm", () => {
  it("uses 75 as the default Kids Area capacity and calculates occupancy percentages accurately", () => {
    expect(DEFAULT_KIDS_CAPACITY).toBe(75);
    const nowMs = Date.UTC(2026, 11, 15, 14, 0, 0);
    const makeTickets = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: `tk-${i}`,
        status: "active",
        createdAt: new Date(nowMs - 10 * 60_000).toISOString(),
        expectedEndAt: new Date(nowMs + 50 * 60_000).toISOString(),
        totalMinor: 10000,
        paidMinor: 10000,
      }));

    expect(computeKidsTodayStats(makeTickets(15), nowMs).occupancyPct).toBe(20);
    expect(computeKidsTodayStats(makeTickets(30), nowMs).occupancyPct).toBe(40);
    expect(computeKidsTodayStats(makeTickets(45), nowMs).occupancyPct).toBe(60);
    expect(computeKidsTodayStats(makeTickets(60), nowMs).occupancyPct).toBe(80);
    expect(computeKidsTodayStats(makeTickets(75), nowMs).occupancyPct).toBe(100);
  });

  it("triggers overtime sound strictly once per ticket expiration, respects mute toggle, and resets on extension", () => {
    __resetKidsAlarmForTests();
    const soundSpy = vi.fn(() => true);

    expect(isKidsAlarmMuted()).toBe(false);
    expect(triggerOvertimeAlarmOnce("ticket-A", { soundFn: soundSpy })).toEqual({
      triggered: true,
      playedSound: true,
    });
    expect(soundSpy).toHaveBeenCalledTimes(1);

    // Repeating for same ticket must not re-fire
    expect(triggerOvertimeAlarmOnce("ticket-A", { soundFn: soundSpy })).toEqual({
      triggered: false,
      playedSound: false,
    });
    expect(soundSpy).toHaveBeenCalledTimes(1);

    // Muting prevents firing sound for new expired tickets
    setKidsAlarmMuted(true);
    expect(isKidsAlarmMuted()).toBe(true);
    expect(triggerOvertimeAlarmOnce("ticket-B", { soundFn: soundSpy }).playedSound).toBe(false);
    expect(soundSpy).toHaveBeenCalledTimes(1);

    // Unmuting and extending ticket-A allows a single chime if it expires again later
    setKidsAlarmMuted(false);
    clearOvertimeAlarmForTicket("ticket-A");
    expect(triggerOvertimeAlarmOnce("ticket-A", { soundFn: soundSpy })).toEqual({
      triggered: true,
      playedSound: true,
    });
    expect(soundSpy).toHaveBeenCalledTimes(2);
  });
});

describe("Master Upgrade — Real-Data Inventory AI Insights & Café 3D Floor Hotspots", () => {
  it("generates real data-driven replenishment, consumption spike, and waste insights with zero fabricated metrics", () => {
    const nowMs = Date.UTC(2026, 11, 15, 16, 0, 0);
    const items = [
      { id: "milk", name: "Fresh Milk", unit: "L", quantity: 2, reorderLevel: 10, active: true },
      {
        id: "beans",
        name: "Espresso Beans",
        unit: "kg",
        quantity: 25,
        reorderLevel: 5,
        active: true,
      },
    ];
    const movements = [
      {
        inventoryItemId: "milk",
        itemName: "Fresh Milk",
        unit: "L",
        type: "consumption",
        delta: -4,
        createdAt: new Date(nowMs - 86_400_000).toISOString(),
      },
      {
        inventoryItemId: "milk",
        itemName: "Fresh Milk",
        unit: "L",
        type: "consumption",
        delta: -4,
        createdAt: new Date(nowMs - 2 * 86_400_000).toISOString(),
      },
      {
        inventoryItemId: "milk",
        itemName: "Fresh Milk",
        unit: "L",
        type: "waste",
        delta: -1.5,
        createdAt: new Date(nowMs - 86_400_000).toISOString(),
      },
      {
        inventoryItemId: "beans",
        itemName: "Espresso Beans",
        unit: "kg",
        type: "purchase",
        delta: 10,
        createdAt: new Date(nowMs - 2 * 86_400_000).toISOString(),
      },
    ];

    const bundle = computeInventoryAnalytics(items, movements, nowMs);
    expect(bundle.topConsumed[0]?.itemId).toBe("milk");
    expect(bundle.topConsumed[0]?.consumedQty).toBe(8);
    expect(bundle.movementBreakdown.consumption).toBe(8);
    expect(bundle.movementBreakdown.purchase).toBe(10);
    expect(bundle.movementBreakdown.waste).toBe(1.5);
    expect(
      bundle.insights.some(
        (i) => i.kind === "restock_urgent" && i.itemId === "milk" && (i.suggestedQty ?? 0) > 0,
      ),
    ).toBe(true);
    expect(bundle.insights.some((i) => i.kind === "waste_alert" && i.itemId === "milk")).toBe(true);

    // Empty dataset produces empty arrays — never fabricated values
    const emptyBundle = computeInventoryAnalytics([], [], nowMs);
    expect(emptyBundle.topConsumed).toEqual([]);
    expect(emptyBundle.stockVsReorder).toEqual([]);
    expect(emptyBundle.insights).toEqual([]);
  });

  it("builds 16 interactive 3D Café floor hotspots with accurate state, shape, and persisted layout coordinates", () => {
    expect(CAFE_FLOOR_16_SLOTS).toHaveLength(16);
    const tables = [
      { id: 1, tableNumber: "1", label: "T1", seats: 4, posX: 12, posY: 32, active: true },
      { id: 4, tableNumber: "4", label: "T4", seats: 4, posX: 44, posY: 30, active: true },
    ];
    const orderMap = new Map<number, any>([
      [
        4,
        {
          id: "ord-1",
          tableId: 4,
          status: "open",
          totalMinor: 78090,
          currency: "EGP",
          items: [{ quantity: 3 }],
        },
      ],
    ]);
    const reservedSet = new Set<number>([1]);
    const spots = buildCafeFloorHotspots({
      tables,
      orderMap,
      reservedSet,
      selectedTableId: "4",
      statusFilter: "all",
      currency: "EGP",
    });
    expect(spots).toHaveLength(2);
    const t1 = spots.find((s) => s.labelNum === "1")!;
    const t4 = spots.find((s) => s.labelNum === "4")!;
    expect(t1.state).toBe("reserved");
    expect(t4.state).toBe("occupied");
    expect(t4.selected).toBe(true);
    expect(t4.orderTotal).toBe(78090);
  });

  it("ships clean /public/cafe-3d-floorplan.jpg and maps live POS tables onto 16 3D floor slots", () => {
    const imgPath = path.resolve(process.cwd(), "public/cafe-3d-floorplan.jpg");
    expect(fs.existsSync(imgPath)).toBe(true);
    expect(fs.statSync(imgPath).size).toBeGreaterThan(20_000);

    const previewPath = path.resolve(process.cwd(), "public/intro-preview.html");
    expect(fs.existsSync(previewPath)).toBe(true);
    const previewHtml = fs.readFileSync(previewPath, "utf8");
    expect(previewHtml).toContain("WHERE KIDS PLAY AND PARENTS PAUSE.");
    expect(previewHtml).toContain("pp-intro-sheen");

    expect(DEFAULT_3D_TABLE_SLOTS).toHaveLength(16);
    expect(DEFAULT_3D_TABLE_SLOTS.filter((s) => s.type === "round")).toHaveLength(14);
    expect(DEFAULT_3D_TABLE_SLOTS.filter((s) => s.type === "booth")).toHaveLength(2);

    const mapped = mapPosTablesTo3DFloor({
      tables: [
        { id: 1, tableNumber: 1, label: "T1", capacity: 4, active: true },
        { id: 2, tableNumber: 2, label: "T2", capacity: 6, active: true, reserved: true },
        { id: 4, tableNumber: 4, label: "T4", capacity: 4, active: true },
      ],
      orderMap: new Map([
        [4, { id: "o-4", status: "open", totalMinor: 78090, items: [{ quantity: 4 }] }],
      ]),
      reservedSet: new Set<number>(),
      statusFilter: "occupied",
      currency: "EGP",
      editLayoutMode: true,
      draftPositions: { 4: { posX: 46.2, posY: 47.0 } },
    });

    expect(mapped).toHaveLength(3);
    expect(mapped[0]!.status).toBe("available");
    expect(mapped[0]!.dimmed).toBe(true);
    expect(mapped[1]!.status).toBe("reserved");
    expect(mapped[1]!.seats).toBe(6);
    expect(mapped[2]!.status).toBe("occupied");
    expect(mapped[2]!.dimmed).toBe(false);
    expect(mapped[2]!.xPercent).toBe(46.2);
    expect(mapped[2]!.yPercent).toBe(47.0);
    expect(mapped[2]!.orderTotal).toBe(78090);
    expect(mapped[2]!.itemCount).toBe(4);
  });
});

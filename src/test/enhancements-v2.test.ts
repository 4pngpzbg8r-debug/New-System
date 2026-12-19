import { describe, expect, it } from "vitest";
import { parseMenuText } from "../server/domain/menuParser.server.js";
import { handleMockApiRequest } from "../server/api/mock.server.js";
import { isAllowedRequestOrigin } from "../server/oauth.server.js";

const VALID_PNG_BYTES = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0,
  0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 8, 215, 99, 248, 207, 192, 0, 0, 3, 1, 1, 0,
  24, 221, 141, 176, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

async function loginStandalone(): Promise<string> {
  const req = new Request("http://localhost:3000/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({
      login: "WaelYoussef",
      password: process.env["PLAYPAUSE_OWNER_PASSWORD"] || "TestPassword123",
    }),
  });
  const res = await handleMockApiRequest("POST", "/api/auth/login", req);
  expect(res.status).toBe(200);
  const body = (await res.json()) as any;
  const token = body.session?.access_token || body.access_token;
  expect(typeof token).toBe("string");
  return token as string;
}

describe("PLAYPAUSE enhancements v2 — menu parser, charges, media, shifts, origin guard", () => {
  it("parses menu PDF text without explicit currency suffix, with Arabic-Indic digits and multi-line pairs", () => {
    const sample = [
      "HOT DRINKS",
      "Iced Latte .... 85",
      "Espresso 45 / 60",
      "وافل نوتيلا ١١٥",
      "95   شوكولاتة ساخنة",
      "Spanish Latte",
      "110",
    ].join("\n");

    const parsed = parseMenuText(sample, "EGP");
    expect(parsed.length).toBeGreaterThanOrEqual(5);

    const latte = parsed.find((x) => /Iced Latte/i.test(x.name));
    expect(latte?.priceMinor).toBe(8500);

    const espresso = parsed.find((x) => /Espresso/i.test(x.name));
    expect(espresso?.priceMinor).toBe(4500);
    expect(espresso?.variants?.length).toBe(2);

    const waffle = parsed.find((x) => /وافل نوتيلا/.test(x.name));
    expect(waffle?.priceMinor).toBe(11500);

    const spanish = parsed.find((x) => /Spanish Latte/i.test(x.name));
    expect(spanish?.priceMinor).toBe(11000);
  });

  it("allows same-origin HTTPS requests behind a TLS-terminating reverse proxy", () => {
    const proxiedReq = new Request("http://127.0.0.1:3000/api/public/kids/tickets/preview", {
      method: "POST",
      headers: {
        Host: "playpause.example.com",
        Origin: "https://playpause.example.com",
        "Sec-Fetch-Site": "same-origin",
      },
    });
    expect(isAllowedRequestOrigin(proxiedReq)).toBe(true);

    const crossOriginReq = new Request("http://127.0.0.1:3000/api/public/kids/tickets/preview", {
      method: "POST",
      headers: {
        Host: "playpause.example.com",
        Origin: "https://evil.example.net",
        "Sec-Fetch-Site": "cross-site",
      },
    });
    expect(isAllowedRequestOrigin(crossOriginReq)).toBe(false);
  });

  it("persists global financial & tax settings and applies Kids VAT to live ticket previews", async () => {
    const token = await loginStandalone();
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const getBefore = await handleMockApiRequest(
      "GET",
      "/api/settings/charges",
      new Request("http://localhost:3000/api/settings/charges", {
        method: "GET",
        headers: authHeaders,
      }),
    );
    expect(getBefore.status).toBe(200);
    const beforeJson = (await getBefore.json()) as any;
    const version = Number(beforeJson.charges.version);

    const patchRes = await handleMockApiRequest(
      "PATCH",
      "/api/settings/charges",
      new Request("http://localhost:3000/api/settings/charges", {
        method: "PATCH",
        headers: authHeaders,
        body: JSON.stringify({
          expectedVersion: version,
          serviceEnabled: true,
          servicePercent: 12,
          vatEnabled: true,
          vatPercent: 14,
          kidsVatEnabled: true,
          kidsVatPercent: 14,
        }),
      }),
    );
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as any;
    expect(patchJson.charges.kidsVatEnabled).toBe(true);
    expect(patchJson.charges.kidsVatPercent).toBe(14);
    expect(patchJson.charges.serviceEnabled).toBe(true);

    const previewRes = await handleMockApiRequest(
      "POST",
      "/api/kids/tickets/preview",
      new Request("http://localhost:3000/api/kids/tickets/preview", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ durationMinutes: 60, siblings: 0, companionCount: 1 }),
      }),
    );
    expect(previewRes.status).toBe(200);
    const previewJson = (await previewRes.json()) as any;
    expect(previewJson.quote.vatEnabled).toBe(true);
    expect(previewJson.quote.vatMinor).toBeGreaterThan(0);
    expect(previewJson.quote.totalMinor).toBe(
      previewJson.quote.baseMinor - previewJson.quote.discountMinor + previewJson.quote.vatMinor,
    );
  });

  it("uploads menu images, attaches them to categories and items, and serves them back", async () => {
    const token = await loginStandalone();
    const form = new FormData();
    form.append("kind", "menu");
    form.append("file", new File([VALID_PNG_BYTES], "test.png", { type: "image/png" }));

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
    const uploaded = (await uploadRes.json()) as any;
    expect(uploaded.imageKey).toMatch(/^playpause\/menu\/.+\.png$/);

    const mediaRes = await handleMockApiRequest(
      "GET",
      `/api/media/${uploaded.imageKey}`,
      new Request(`http://localhost:3000/api/media/${uploaded.imageKey}`, { method: "GET" }),
    );
    expect(mediaRes.status).toBe(200);
    expect(mediaRes.headers.get("Content-Type")).toBe("image/png");

    const menuRes = await handleMockApiRequest(
      "GET",
      "/api/menu",
      new Request("http://localhost:3000/api/menu?includeInactive=true", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const menuData = (await menuRes.json()) as any;
    const firstCategory = menuData.categories[0];
    const firstItem = menuData.items[0];

    const patchCat = await handleMockApiRequest(
      "PATCH",
      `/api/menu/categories/${firstCategory.id}`,
      new Request(`http://localhost:3000/api/menu/categories/${firstCategory.id}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ imageKey: uploaded.imageKey }),
      }),
    );
    expect(patchCat.status).toBe(200);
    const catJson = (await patchCat.json()) as any;
    expect(catJson.category.imageUrl).toBe(`/api/public/media/${uploaded.imageKey}`);

    const putItem = await handleMockApiRequest(
      "PUT",
      `/api/menu/items/${firstItem.id}`,
      new Request(`http://localhost:3000/api/menu/items/${firstItem.id}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedVersion: firstItem.version,
          item: {
            categoryId: firstItem.categoryId,
            name: firstItem.name,
            priceMinor: firstItem.priceMinor,
            currency: firstItem.currency,
            imageKey: uploaded.imageKey,
          },
        }),
      }),
    );
    expect(putItem.status).toBe(200);
    const itemJson = (await putItem.json()) as any;
    expect(itemJson.item.imageUrl).toBe(`/api/public/media/${uploaded.imageKey}`);
  });

  it("imports a CSV menu file and confirms it directly into the live menu", async () => {
    const token = await loginStandalone();
    const csv = [
      "Category,Name,Arabic Name,Price",
      "Specials,Pistachio Cortado,كورتادو فستق,95",
      "Specials,Lotus Cheesecake,تشيز كيك لوتس,130",
    ].join("\n");
    const form = new FormData();
    form.append("file", new File([csv], "specials.csv", { type: "text/csv" }));
    form.append("currency", "EGP");

    const createImport = await handleMockApiRequest(
      "POST",
      "/api/menu/imports",
      new Request("http://localhost:3000/api/menu/imports", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      }),
    );
    expect(createImport.status).toBe(201);
    const created = (await createImport.json()) as any;
    expect(created.import.items.length).toBe(2);

    const confirmRes = await handleMockApiRequest(
      "POST",
      `/api/menu/imports/${created.import.id}/confirm`,
      new Request(`http://localhost:3000/api/menu/imports/${created.import.id}/confirm`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedVersion: created.import.version,
          autoApproveValid: true,
          ignoreIncomplete: true,
        }),
      }),
    );
    expect(confirmRes.status).toBe(200);
    const confirmed = (await confirmRes.json()) as any;
    expect(confirmed.summary.added).toBe(2);
  });

  it("exposes openedByUsername on shifts and shift summaries", async () => {
    const token = await loginStandalone();
    const shiftsRes = await handleMockApiRequest(
      "GET",
      "/api/shifts",
      new Request("http://localhost:3000/api/shifts", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(shiftsRes.status).toBe(200);
    const { shifts } = (await shiftsRes.json()) as any;
    expect(shifts.length).toBeGreaterThan(0);
    expect(shifts[0].openedByUsername).toBeTruthy();

    const summaryRes = await handleMockApiRequest(
      "GET",
      `/api/shifts/${shifts[0].id}/summary`,
      new Request(`http://localhost:3000/api/shifts/${shifts[0].id}/summary`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(summaryRes.status).toBe(200);
    const summaryData = (await summaryRes.json()) as any;
    expect(summaryData.summary.openedByUsername).toBeTruthy();
  });

  it("verifies calibrated IMG_0176 3D cafe floor plan assets and fallbacks exist", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const {
      FALLBACK_FLOOR_IMAGES,
      DEFAULT_FLOOR_IMAGE_SRC,
      DEFAULT_3D_TABLE_SLOTS,
      validateTablePlacement,
      findNearestValidPosition,
    } = await import("../client/components/Cafe3DFloorPlan.js");

    expect(DEFAULT_FLOOR_IMAGE_SRC).toBe("/assets/cafe-floorplan-hd.webp");
    expect(FALLBACK_FLOOR_IMAGES).toContain("/assets/cafe-floorplan-hd.webp");
    expect(FALLBACK_FLOOR_IMAGES).toContain("/cafe-3d-floorplan.jpg");

    for (const rel of ["public/assets/cafe-floorplan-hd.webp", "public/cafe-3d-floorplan.jpg"]) {
      const fullPath = path.resolve(process.cwd(), rel);
      expect(fs.existsSync(fullPath)).toBe(true);
      expect(fs.statSync(fullPath).size).toBeGreaterThan(50_000);
    }

    // Exact 16 calibrated tables numbered 1..16 (table 6 covers printed 17; table 11 covers duplicate 16)
    expect(DEFAULT_3D_TABLE_SLOTS).toHaveLength(16);
    const nums = DEFAULT_3D_TABLE_SLOTS.map((s) => s.num).sort((a, b) => a - b);
    expect(nums).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);

    const t6 = DEFAULT_3D_TABLE_SLOTS.find((s) => s.num === 6)!;
    const t11 = DEFAULT_3D_TABLE_SLOTS.find((s) => s.num === 11)!;
    const t16 = DEFAULT_3D_TABLE_SLOTS.find((s) => s.num === 16)!;
    expect(t6.yPercent).toBeGreaterThan(70);
    expect(t11.type).toBe("booth");
    expect(t16.type).toBe("booth");
    expect(t11.yPercent).toBeGreaterThan(t16.yPercent);

    // Collision & wall/counter boundary rules
    const existing = DEFAULT_3D_TABLE_SLOTS.map((s) => ({
      id: `table-${s.num}`,
      label: String(s.num),
      xPercent: s.xPercent,
      yPercent: s.yPercent,
    }));
    expect(validateTablePlacement(5, 5, existing).reason).toBe("wall");
    expect(validateTablePlacement(70, 38, existing).reason).toBe("obstacle");
    expect(
      validateTablePlacement(t6.xPercent + 1, t6.yPercent + 1, existing, "table-1").reason,
    ).toBe("table_overlap");
    const safeSpot = findNearestValidPosition(t6.xPercent, t6.yPercent, existing, "table-new");
    expect(
      validateTablePlacement(safeSpot.xPercent, safeSpot.yPercent, existing, "table-new").valid,
    ).toBe(true);
  });

  it("supports realistic 3D floor plan layout versioning, lock, 6-state status, transfer, merge, split, history, reopen, and RBAC", async () => {
    const ownerToken = await loginStandalone();
    const authHeaders = (token = ownerToken) => ({
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    });

    // 1. Fetch tables + layoutMeta
    const tablesRes = await handleMockApiRequest(
      "GET",
      "/api/cafe/tables",
      new Request("http://localhost:3000/api/cafe/tables", {
        method: "GET",
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
    );
    expect(tablesRes.status).toBe(200);
    const tablesData = (await tablesRes.json()) as any;
    expect(tablesData.layoutMeta).toBeTruthy();
    expect(typeof tablesData.layoutMeta.version).toBe("number");
    expect(tablesData.tables.length).toBeGreaterThanOrEqual(16);

    const initialVersion = tablesData.layoutMeta.version;

    // 2. Layout save with rotation/tableType/locked + conflict check
    const conflictRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/tables/layout",
      new Request("http://localhost:3000/api/cafe/tables/layout", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action: "save",
          expectedLayoutVersion: initialVersion + 99,
          positions: [
            { id: 1, posX: 15, posY: 75, rotation: 15, tableType: "round", locked: true },
          ],
        }),
      }),
    );
    expect(conflictRes.status).toBe(409);

    const saveRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/tables/layout",
      new Request("http://localhost:3000/api/cafe/tables/layout", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action: "save",
          expectedLayoutVersion: initialVersion,
          positions: [
            { id: 1, posX: 15.5, posY: 74.5, rotation: 15, tableType: "round", locked: true },
          ],
        }),
      }),
    );
    expect(saveRes.status).toBe(200);
    const savedData = (await saveRes.json()) as any;
    expect(savedData.layoutMeta.version).toBe(initialVersion + 1);
    const afterSaveRes = await handleMockApiRequest(
      "GET",
      "/api/cafe/tables",
      new Request("http://localhost:3000/api/cafe/tables", {
        method: "GET",
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
    );
    const afterSaveTables = ((await afterSaveRes.json()) as any).tables;
    const t1After = afterSaveTables.find((t: any) => t.id === 1);
    expect(t1After.rotation).toBe(15);
    expect(t1After.locked).toBe(true);

    // 3. Layout lock blocks edits until unlocked
    const lockRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/tables/layout",
      new Request("http://localhost:3000/api/cafe/tables/layout", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ action: "lock", locked: true }),
      }),
    );
    expect(lockRes.status).toBe(200);

    const blockedSaveRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/tables/layout",
      new Request("http://localhost:3000/api/cafe/tables/layout", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action: "save",
          positions: [{ id: 1, posX: 16, posY: 75 }],
        }),
      }),
    );
    expect(blockedSaveRes.status).toBe(409);

    // Unlock & reset layout
    await handleMockApiRequest(
      "POST",
      "/api/cafe/tables/layout",
      new Request("http://localhost:3000/api/cafe/tables/layout", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ action: "lock", locked: false }),
      }),
    );

    // 4. 6-state status transitions (reserved with guest details, cleaning, unavailable)
    const reserveRes = await handleMockApiRequest(
      "PATCH",
      "/api/cafe/tables/2/status",
      new Request("http://localhost:3000/api/cafe/tables/2/status", {
        method: "PATCH",
        headers: authHeaders(),
        body: JSON.stringify({
          statusOverride: "reserved",
          reserved: true,
          reservation: {
            customerName: "Ahmed Ali",
            phone: "01001234567",
            time: "20:00",
            guests: 4,
            notes: "Window seat",
          },
        }),
      }),
    );
    expect(reserveRes.status).toBe(200);
    const reservedBody = (await reserveRes.json()) as any;
    expect(reservedBody.table.statusOverride).toBe("reserved");
    expect(reservedBody.table.reservation?.customerName).toBe("Ahmed Ali");

    const cleaningRes = await handleMockApiRequest(
      "PATCH",
      "/api/cafe/tables/2/status",
      new Request("http://localhost:3000/api/cafe/tables/2/status", {
        method: "PATCH",
        headers: authHeaders(),
        body: JSON.stringify({ statusOverride: "cleaning" }),
      }),
    );
    expect(cleaningRes.status).toBe(200);
    expect(((await cleaningRes.json()) as any).table.statusOverride).toBe("cleaning");

    // Reset table 2 back to available
    await handleMockApiRequest(
      "PATCH",
      "/api/cafe/tables/2/status",
      new Request("http://localhost:3000/api/cafe/tables/2/status", {
        method: "PATCH",
        headers: authHeaders(),
        body: JSON.stringify({ statusOverride: null, reserved: false }),
      }),
    );

    // 5. Create orders on tables 3 & 4 to test Transfer, Merge, Split, Delete-Block, History & Reopen
    const menuRes = await handleMockApiRequest(
      "GET",
      "/api/menu",
      new Request("http://localhost:3000/api/menu", {
        method: "GET",
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
    );
    const menuJson = (await menuRes.json()) as any;
    const itemA = menuJson.items[0];
    const itemB = menuJson.items[1] || menuJson.items[0];

    const order3Res = await handleMockApiRequest(
      "POST",
      "/api/cafe/orders",
      new Request("http://localhost:3000/api/cafe/orders", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          tableId: 3,
          items: [
            { menuItemId: itemA.id, quantity: 1 },
            { menuItemId: itemB.id, quantity: 1 },
          ],
        }),
      }),
    );
    expect(order3Res.status).toBe(201);
    const order3 = ((await order3Res.json()) as any).order;

    // Deleting table 3 while occupied must be blocked with 409
    const delOccupiedRes = await handleMockApiRequest(
      "DELETE",
      "/api/cafe/tables/3",
      new Request("http://localhost:3000/api/cafe/tables/3", {
        method: "DELETE",
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
    );
    expect(delOccupiedRes.status).toBe(409);

    // Transfer order from table 3 -> table 5
    const transferRes = await handleMockApiRequest(
      "POST",
      `/api/cafe/orders/${order3.id}/transfer`,
      new Request(`http://localhost:3000/api/cafe/orders/${order3.id}/transfer`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ targetTableId: 5 }),
      }),
    );
    expect(transferRes.status).toBe(200);
    const transferred = ((await transferRes.json()) as any).order;
    expect(transferred.tableId).toBe(5);

    // Split one item from table 5's order onto table 6
    const firstItemId = transferred.items[0].id;
    const splitRes = await handleMockApiRequest(
      "POST",
      `/api/cafe/orders/${transferred.id}/split`,
      new Request(`http://localhost:3000/api/cafe/orders/${transferred.id}/split`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ itemIds: [firstItemId], targetTableId: 6 }),
      }),
    );
    expect(splitRes.status).toBe(201);
    const splitBody = (await splitRes.json()) as any;
    expect(splitBody.splitOrder.tableId).toBe(6);
    expect(splitBody.originalOrder.items.length).toBe(1);
    expect(splitBody.splitOrder.items.length).toBe(1);

    // Merge table 6 back into table 5
    const mergeRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/tables/merge",
      new Request("http://localhost:3000/api/cafe/tables/merge", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ sourceTableId: 6, targetTableId: 5 }),
      }),
    );
    expect(mergeRes.status).toBe(200);
    const mergedOrder = ((await mergeRes.json()) as any).order;
    expect(mergedOrder.tableId).toBe(5);
    expect(mergedOrder.items.length).toBe(2);

    // Pay & close table 5 order, then check table 5 history & analytics, then reopen (manager)
    const payRes = await handleMockApiRequest(
      "POST",
      `/api/cafe/orders/${mergedOrder.id}/payments`,
      new Request(`http://localhost:3000/api/cafe/orders/${mergedOrder.id}/payments`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          method: "cash",
          amountMinor: mergedOrder.totalMinor,
        }),
      }),
    );
    expect([200, 201]).toContain(payRes.status);

    const historyRes = await handleMockApiRequest(
      "GET",
      "/api/cafe/tables/5/history",
      new Request("http://localhost:3000/api/cafe/tables/5/history", {
        method: "GET",
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
    );
    expect(historyRes.status).toBe(200);
    const historyBody = (await historyRes.json()) as any;
    expect(historyBody.stats.invoiceCount).toBeGreaterThanOrEqual(1);
    expect(historyBody.stats.totalSalesMinor).toBeGreaterThanOrEqual(mergedOrder.totalMinor);
    expect(historyBody.invoices.some((o: any) => o.id === mergedOrder.id)).toBe(true);

    // Reopen paid invoice as owner/manager
    const reopenRes = await handleMockApiRequest(
      "POST",
      `/api/cafe/orders/${mergedOrder.id}/reopen`,
      new Request(`http://localhost:3000/api/cafe/orders/${mergedOrder.id}/reopen`, {
        method: "POST",
        headers: authHeaders(),
      }),
    );
    expect(reopenRes.status).toBe(200);
    expect(((await reopenRes.json()) as any).order.status).toBe("open");

    // 6. RBAC: create a cafe_cashier account and confirm 403 on manager-only endpoints
    const createCashierRes = await handleMockApiRequest(
      "POST",
      "/api/team/local-users",
      new Request("http://localhost:3000/api/team/local-users", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          name: "Cafe Cashier Test",
          username: "cafecashier_floor_test",
          password: "CashierPass123!",
          role: "cafe_cashier",
        }),
      }),
    );
    expect([200, 201]).toContain(createCashierRes.status);

    const cashierLogin = await handleMockApiRequest(
      "POST",
      "/api/auth/login",
      new Request("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          login: "cafecashier_floor_test",
          password: "CashierPass123!",
        }),
      }),
    );
    expect(cashierLogin.status).toBe(200);
    const cashierToken = ((await cashierLogin.json()) as any).access_token;

    const cashierLayoutRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/tables/layout",
      new Request("http://localhost:3000/api/cafe/tables/layout", {
        method: "POST",
        headers: authHeaders(cashierToken),
        body: JSON.stringify({ action: "lock", locked: true }),
      }),
    );
    expect(cashierLayoutRes.status).toBe(403);

    const cashierReopenRes = await handleMockApiRequest(
      "POST",
      `/api/cafe/orders/${mergedOrder.id}/reopen`,
      new Request(`http://localhost:3000/api/cafe/orders/${mergedOrder.id}/reopen`, {
        method: "POST",
        headers: authHeaders(cashierToken),
      }),
    );
    expect(cashierReopenRes.status).toBe(403);
  });

  it("returns dailyTrends with kids check-ins and cafe revenue trends in /api/reports/daily", async () => {
    const token = await loginStandalone();
    const today = new Date().toISOString().slice(0, 10);
    const res = await handleMockApiRequest(
      "GET",
      "/api/reports/daily",
      new Request(`http://localhost:3000/api/reports/daily?from=${today}&to=${today}&businessType=all`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(Array.isArray(body.dailyTrends)).toBe(true);
    // Single-day query expands visual trend chart to 7-day rolling window
    expect(body.dailyTrends).toHaveLength(7);
    expect(body.trendRange?.expandedFromSingleDay).toBe(true);
    const todayPoint = body.dailyTrends[body.dailyTrends.length - 1];
    expect(todayPoint.day).toBe(today);
    expect(typeof todayPoint.kidsCheckins).toBe("number");
    expect(typeof todayPoint.cafeRevenueMinor).toBe("number");
    // Grouped ticket/order counts match Postgres schema ({ status, count }[])
    for (const row of body.tickets || []) {
      expect(typeof row.status).toBe("string");
      expect(typeof row.count).toBe("number");
    }
    for (const row of body.orders || []) {
      expect(typeof row.status).toBe("string");
      expect(typeof row.count).toBe("number");
    }
  });

  it("merges repeat 1-click cafe item clicks (including items with default variant) onto one invoice line", async () => {
    const { buildOptimisticOrderWithLine } = await import("../client/posHelpers.js");
    const product = {
      id: "espresso-1",
      name: "Espresso",
      nameAr: "إسبريسو",
      priceMinor: 4500,
      currency: "EGP",
      variants: [
        { name: "Single", priceMinor: 0 },
        { name: "Double", priceMinor: 1500 },
      ],
      addons: [],
    };
    const table = { id: 1, label: "1" };
    const charges = { serviceEnabled: false, servicePercent: 0, vatEnabled: false, vatPercent: 0 };

    const first = buildOptimisticOrderWithLine(null, {
      table,
      product,
      quantity: 1,
      variant: "Single",
      addons: [],
      notes: null,
      currency: "EGP",
      shiftId: "shift-1",
      charges,
    });
    expect(first.order.items).toHaveLength(1);
    expect(first.order.items[0].quantity).toBe(1);

    const second = buildOptimisticOrderWithLine(first.order, {
      table,
      product,
      quantity: 1,
      variant: "Single",
      addons: [],
      notes: null,
      currency: "EGP",
      shiftId: "shift-1",
      charges,
    });
    expect(second.order.items).toHaveLength(1);
    expect(second.order.items[0].quantity).toBe(2);
    expect(second.matchedExistingLine).toBeTruthy();
  });

  it("handles full cafe ordering and table lifecycle: create, 409 activeOrderId, add item, edit qty, served edits, delete last item frees table, pay, refund", async () => {
    const token = await loginStandalone();
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const menuRes = await handleMockApiRequest(
      "GET",
      "/api/menu",
      new Request("http://localhost:3000/api/menu", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(menuRes.status).toBe(200);
    const menuData = (await menuRes.json()) as any;
    const itemA = menuData.items[0];
    const itemB = menuData.items[1] || menuData.items[0];
    expect(itemA?.id).toBeTruthy();

    // 1. Create order on table 7 -> table 7 becomes occupied
    const createRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/orders",
      new Request("http://localhost:3000/api/cafe/orders", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          tableId: 7,
          items: [{ menuItemId: itemA.id, quantity: 1 }],
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const createdOrder = ((await createRes.json()) as any).order;
    expect(createdOrder.tableId).toBe(7);
    expect(createdOrder.items).toHaveLength(1);
    expect(createdOrder.items[0].quantity).toBe(1);

    // 2. Duplicate POST /api/cafe/orders on occupied table 7 returns 409 with activeOrderId
    const dupRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/orders",
      new Request("http://localhost:3000/api/cafe/orders", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          tableId: 7,
          items: [{ menuItemId: itemB.id, quantity: 1 }],
        }),
      }),
    );
    expect(dupRes.status).toBe(409);
    const dupBody = (await dupRes.json()) as any;
    expect(dupBody.error).toBe("cafe_table_occupied");
    expect(dupBody.activeOrderId).toBe(createdOrder.id);

    // 3. Add a 2nd item via POST /api/cafe/orders/:id/items
    const addRes = await handleMockApiRequest(
      "POST",
      `/api/cafe/orders/${createdOrder.id}/items`,
      new Request(`http://localhost:3000/api/cafe/orders/${createdOrder.id}/items`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          expectedVersion: createdOrder.version,
          items: [{ menuItemId: itemB.id, quantity: 2 }],
        }),
      }),
    );
    expect(addRes.status).toBe(200);
    const afterAdd = ((await addRes.json()) as any).order;
    expect(afterAdd.items).toHaveLength(2);
    expect(afterAdd.version).toBe(createdOrder.version + 1);
    expect(afterAdd.subtotalMinor).toBeGreaterThan(createdOrder.subtotalMinor);

    // 4. Increment first item quantity via PATCH /api/cafe/orders/:id/items/:itemId
    const firstLine = afterAdd.items[0];
    const patchItemRes = await handleMockApiRequest(
      "PATCH",
      `/api/cafe/orders/${afterAdd.id}/items/${firstLine.id}`,
      new Request(`http://localhost:3000/api/cafe/orders/${afterAdd.id}/items/${firstLine.id}`, {
        method: "PATCH",
        headers: authHeaders,
        body: JSON.stringify({
          expectedVersion: afterAdd.version,
          quantity: 3,
        }),
      }),
    );
    expect(patchItemRes.status).toBe(200);
    const afterPatch = ((await patchItemRes.json()) as any).order;
    expect(afterPatch.items.find((x: any) => x.id === firstLine.id).quantity).toBe(3);

    // 5. Advance order to "served" and confirm adding/editing items is still allowed
    const serveRes = await handleMockApiRequest(
      "PATCH",
      `/api/cafe/orders/${afterPatch.id}/status`,
      new Request(`http://localhost:3000/api/cafe/orders/${afterPatch.id}/status`, {
        method: "PATCH",
        headers: authHeaders,
        body: JSON.stringify({
          expectedVersion: afterPatch.version,
          status: "served",
        }),
      }),
    );
    expect(serveRes.status).toBe(200);
    const servedOrder = ((await serveRes.json()) as any).order;
    expect(servedOrder.status).toBe("served");

    const addWhileServedRes = await handleMockApiRequest(
      "POST",
      `/api/cafe/orders/${servedOrder.id}/items`,
      new Request(`http://localhost:3000/api/cafe/orders/${servedOrder.id}/items`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          expectedVersion: servedOrder.version,
          items: [{ menuItemId: itemA.id, quantity: 1 }],
        }),
      }),
    );
    expect(addWhileServedRes.status).toBe(200);
    const afterServedAdd = ((await addWhileServedRes.json()) as any).order;
    expect(afterServedAdd.items).toHaveLength(3);

    // 6. Remove one line via DELETE /api/cafe/orders/:id/items/:itemId
    const lineToRemove = afterServedAdd.items[2];
    const delLineRes = await handleMockApiRequest(
      "DELETE",
      `/api/cafe/orders/${afterServedAdd.id}/items/${lineToRemove.id}`,
      new Request(
        `http://localhost:3000/api/cafe/orders/${afterServedAdd.id}/items/${lineToRemove.id}`,
        {
          method: "DELETE",
          headers: authHeaders,
          body: JSON.stringify({ expectedVersion: afterServedAdd.version }),
        },
      ),
    );
    expect(delLineRes.status).toBe(200);
    const afterDelLineBody = (await delLineRes.json()) as any;
    expect(afterDelLineBody.cleared).toBe(false);
    expect(afterDelLineBody.order.items).toHaveLength(2);

    // 7. Pay in full -> receiptSnapshot populated and table 7 freed
    const payOrder = afterDelLineBody.order;
    const payRes = await handleMockApiRequest(
      "POST",
      `/api/cafe/orders/${payOrder.id}/payments`,
      new Request(`http://localhost:3000/api/cafe/orders/${payOrder.id}/payments`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          method: "cash",
          amountMinor: payOrder.dueMinor ?? payOrder.totalMinor,
        }),
      }),
    );
    expect([200, 201]).toContain(payRes.status);
    const paidOrder = ((await payRes.json()) as any).order;
    expect(paidOrder.status).toBe("paid");
    expect(paidOrder.receiptSnapshot).toBeTruthy();
    expect(paidOrder.receiptSnapshot.totalMinor).toBe(paidOrder.totalMinor);

    const tablesAfterPayRes = await handleMockApiRequest(
      "GET",
      "/api/cafe/tables",
      new Request("http://localhost:3000/api/cafe/tables", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const table7AfterPay = ((await tablesAfterPayRes.json()) as any).tables.find(
      (t: any) => Number(t.id) === 7,
    );
    expect(table7AfterPay.status).toBe("free");
    expect(table7AfterPay.activeOrderId).toBeNull();

    // 8. Refund paid order via POST /api/cafe/orders/:id/refunds
    const refundRes = await handleMockApiRequest(
      "POST",
      `/api/cafe/orders/${paidOrder.id}/refunds`,
      new Request(`http://localhost:3000/api/cafe/orders/${paidOrder.id}/refunds`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          amountMinor: paidOrder.totalMinor,
          method: "cash",
          reason: "Customer changed mind",
        }),
      }),
    );
    expect([200, 201]).toContain(refundRes.status);
    const refundedOrder = ((await refundRes.json()) as any).order;
    expect(refundedOrder.status).toBe("refunded");

    // 9. Deleting the LAST unpaid item on a fresh order clears the order and frees the table
    const freshRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/orders",
      new Request("http://localhost:3000/api/cafe/orders", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          tableId: 8,
          items: [{ menuItemId: itemA.id, quantity: 1 }],
        }),
      }),
    );
    expect(freshRes.status).toBe(201);
    const freshOrder = ((await freshRes.json()) as any).order;

    const clearLastRes = await handleMockApiRequest(
      "DELETE",
      `/api/cafe/orders/${freshOrder.id}/items/${freshOrder.items[0].id}`,
      new Request(
        `http://localhost:3000/api/cafe/orders/${freshOrder.id}/items/${freshOrder.items[0].id}`,
        {
          method: "DELETE",
          headers: authHeaders,
          body: JSON.stringify({ expectedVersion: freshOrder.version }),
        },
      ),
    );
    expect(clearLastRes.status).toBe(200);
    const clearedBody = (await clearLastRes.json()) as any;
    expect(clearedBody.cleared).toBe(true);
    expect(clearedBody.order.status).toBe("cancelled");
    expect(clearedBody.order.items).toHaveLength(0);

    const tablesAfterClearRes = await handleMockApiRequest(
      "GET",
      "/api/cafe/tables",
      new Request("http://localhost:3000/api/cafe/tables", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const table8AfterClear = ((await tablesAfterClearRes.json()) as any).tables.find(
      (t: any) => Number(t.id) === 8,
    );
    expect(table8AfterClear.status).toBe("free");
    expect(table8AfterClear.activeOrderId).toBeNull();
  });

  it("formats sequential T1-T16 table codes and persists layout positions, rotation, and chair capacity", async () => {
    const { formatTableCode } = await import("../client/components/Cafe3DTableObject.js");
    expect(formatTableCode("1")).toBe("T1");
    expect(formatTableCode("13")).toBe("T13");
    expect(formatTableCode("T16")).toBe("T16");
    expect(formatTableCode("VIP-1")).toBe("VIP-1");

    const token = await loginStandalone();
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    const beforeRes = await handleMockApiRequest(
      "GET",
      "/api/cafe/tables",
      new Request("http://localhost:3000/api/cafe/tables", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const beforeData = (await beforeRes.json()) as any;
    const version = Number(beforeData.layoutMeta?.version ?? 1);

    const saveRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/tables/layout",
      new Request("http://localhost:3000/api/cafe/tables/layout", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          action: "save",
          expectedLayoutVersion: version,
          positions: [
            { id: 13, posX: 44.2, posY: 44.0, rotation: 30, tableType: "round", capacity: 6 },
          ],
        }),
      }),
    );
    expect(saveRes.status).toBe(200);

    const afterRes = await handleMockApiRequest(
      "GET",
      "/api/cafe/tables",
      new Request("http://localhost:3000/api/cafe/tables", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const t13 = ((await afterRes.json()) as any).tables.find((t: any) => Number(t.id) === 13);
    expect(t13.rotation).toBe(30);
    expect(t13.capacity).toBe(6);
  });
});




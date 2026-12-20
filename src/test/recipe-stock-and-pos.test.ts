import { describe, expect, it } from "vitest";
import {
  calculateInventoryWasteSummary,
  calculateMenuStockAvailability,
} from "../shared/recipeStock.js";
import { handleMockApiRequest } from "../server/api/mock.server.js";

async function loginManagerToken(): Promise<string> {
  const meRes = await handleMockApiRequest(
    "GET",
    "/api/me",
    new Request("http://localhost:3000/api/me"),
  );
  const meData = await meRes.json();
  if (meData?.setupRequired) {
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
  return token as string;
}

describe("Recipe-connected stock availability & waste loss calculations", () => {
  it("converts kg/L units, applies waste%, subtracts open order reservations, and detects bottlenecks", () => {
    const result = calculateMenuStockAvailability({
      menuItems: [
        { id: "m-latte", name: "Café Latte", nameAr: "كافيه لاتيه" },
        { id: "m-espresso", name: "Espresso", nameAr: "إسبريسو" },
        { id: "m-water", name: "Mineral Water", nameAr: "مياه معدنية" },
      ],
      inventoryItems: [
        {
          id: "inv-beans",
          name: "Espresso Beans",
          nameAr: "بن إسبريسو",
          unit: "kg",
          onHand: 1.0, // 1000g
          lowStockThreshold: 0.2,
          costPerUnitMinor: 80000,
        },
        {
          id: "inv-milk",
          name: "Whole Milk",
          nameAr: "حليب كامل الدسم",
          unit: "L",
          onHand: 1.1, // 1100ml
          lowStockThreshold: 0.5,
          costPerUnitMinor: 4500,
        },
      ],
      recipes: [
        {
          id: "r-latte",
          menuItemId: "m-latte",
          yieldQuantity: 1,
          wastePercent: 10, // +10% waste overhead: 200ml * 1.1 = 220ml milk/serving
          lines: [
            { inventoryItemId: "inv-beans", quantityPerServing: 20, unit: "g" },
            { inventoryItemId: "inv-milk", quantityPerServing: 200, unit: "ml" },
          ],
        },
        {
          id: "r-esp",
          menuItemId: "m-espresso",
          yieldQuantity: 1,
          wastePercent: 0,
          lines: [{ inventoryItemId: "inv-beans", quantityPerServing: 20, unit: "g" }],
        },
      ],
      reservedOrderLines: [
        // Unsettled order reserves 2 lattes -> consumes 2 * 0.22L = 0.44L milk & 2 * 0.022kg beans
        { menuItemId: "m-latte", quantity: 2, recipeDeductedAt: null },
        // Already deducted line must NOT be double-counted
        { menuItemId: "m-latte", quantity: 5, recipeDeductedAt: "2026-12-20T00:00:00.000Z" },
      ],
    });

    // Available milk: 1.1 - 0.44 = 0.66 L; 0.66 / 0.22 = 3 servings left
    const latte = result.itemsByMenuItemId["m-latte"];
    expect(latte.tracked).toBe(true);
    expect(latte.producibleCount).toBe(3);
    expect(latte.reservedCount).toBe(2);
    expect(latte.status).toBe("low_stock");
    expect(latte.bottleneckIngredient?.inventoryItemId).toBe("inv-milk");

    // Available beans: 1.0 - 0.044 = 0.956 kg; 0.956 / 0.02 = 47 servings
    const esp = result.itemsByMenuItemId["m-espresso"];
    expect(esp.tracked).toBe(true);
    expect(esp.producibleCount).toBe(47);
    expect(esp.status).toBe("in_stock");

    // Untracked item stays untracked with null capacity
    const water = result.itemsByMenuItemId["m-water"];
    expect(water.tracked).toBe(false);
    expect(water.status).toBe("untracked");
    expect(water.producibleCount).toBeNull();

    expect(result.summary.trackedItems).toBe(2);
    expect(result.summary.lowStockItems).toBe(1);
    expect(result.summary.inStockItems).toBe(1);
    expect(result.summary.untrackedItems).toBe(1);
  });

  it("marks items out_of_stock when reservations exhaust stock and calculates waste & damage financial losses", () => {
    const stock = calculateMenuStockAvailability({
      menuItems: [{ id: "m-cake", name: "Cheesecake" }],
      inventoryItems: [
        {
          id: "inv-cake",
          name: "Cheesecake Slice",
          unit: "piece",
          onHand: 2,
          lowStockThreshold: 2,
          costPerUnitMinor: 6000,
        },
      ],
      recipes: [
        {
          menuItemId: "m-cake",
          lines: [{ inventoryItemId: "inv-cake", quantityPerServing: 1, unit: "piece" }],
        },
      ],
      reservedOrderLines: [{ menuItemId: "m-cake", quantity: 3, recipeDeductedAt: null }],
    });
    expect(stock.itemsByMenuItemId["m-cake"].producibleCount).toBe(0);
    expect(stock.itemsByMenuItemId["m-cake"].status).toBe("out_of_stock");

    const waste = calculateInventoryWasteSummary({
      inventoryItems: [
        {
          id: "inv-milk",
          name: "Whole Milk",
          unit: "L",
          onHand: 5,
          lowStockThreshold: 1,
          costPerUnitMinor: 4000,
        },
        {
          id: "inv-cake",
          name: "Cheesecake Slice",
          unit: "piece",
          onHand: 2,
          lowStockThreshold: 2,
          costPerUnitMinor: 6000,
        },
      ],
      movements: [
        { inventoryItemId: "inv-milk", movementType: "waste", quantityDelta: -1.5 }, // 6000
        { inventoryItemId: "inv-cake", movementType: "damage", quantityDelta: -2 }, // 12000
        { inventoryItemId: "inv-milk", movementType: "sale", quantityDelta: -4 }, // ignored for waste/damage
      ],
      recipes: [
        {
          menuItemId: "m-latte",
          wastePercent: 5,
          lines: [{ inventoryItemId: "inv-milk", quantityPerServing: 200, unit: "ml" }],
        },
      ],
      soldLines: [{ menuItemId: "m-latte", quantity: 10 }],
    });

    expect(waste.wasteQty).toBe(1.5);
    expect(waste.damageQty).toBe(2);
    expect(waste.wasteLossMinor).toBe(6000);
    expect(waste.damageLossMinor).toBe(12000);
    expect(waste.totalLossMinor).toBe(18000);
    expect(waste.wasteMovementsCount).toBe(1);
    expect(waste.damageMovementsCount).toBe(1);
    // 10 * 0.2L * 5% = 0.1L * 4000 = 400
    expect(waste.expectedRecipeWasteMinor).toBe(400);
    expect(waste.byIngredient[0].inventoryItemId).toBe("inv-cake");
  });
});

describe("Mock API integration for Café stock, recipe deductions, table customization, and AI insights", () => {
  it("returns seeded recipe stock status, deducts stock on settlement, and rejects insufficient inventory", async () => {
    const token = await loginManagerToken();

    await handleMockApiRequest(
      "POST",
      "/api/shifts/open",
      new Request("http://localhost:3000/api/shifts/open", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": `recipe-shift-${Date.now()}`,
        },
        body: JSON.stringify({ area: "cafe", openingFloatMinor: 50000 }),
      }),
    );

    const stockRes = await handleMockApiRequest(
      "GET",
      "/api/cafe/stock-status",
      new Request("http://localhost:3000/api/cafe/stock-status", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(stockRes.status).toBe(200);
    const stockPayload = await stockRes.json();
    expect(stockPayload.summary.trackedItems).toBeGreaterThan(0);

    const menuRes = await handleMockApiRequest(
      "GET",
      "/api/menu",
      new Request("http://localhost:3000/api/menu", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const { items: menuItems } = await menuRes.json();
    const cheesecake = menuItems.find(
      (m: { name: string }) => m.name === "San Sebastian Cheesecake",
    );
    expect(cheesecake).toBeTruthy();

    const invRes = await handleMockApiRequest(
      "GET",
      "/api/inventory",
      new Request("http://localhost:3000/api/inventory", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const { items: invItems } = await invRes.json();
    const cakePortion = invItems.find(
      (i: { name: string }) => i.name === "Cheesecake Portion",
    );
    expect(cakePortion).toBeTruthy();
    const initialCakeStock = Number(cakePortion.quantity);

    // Update recipe cleanly to 1 piece per serving (0% extra waste) to make quantity assertions exact
    const recipesRes = await handleMockApiRequest(
      "GET",
      "/api/inventory/recipes",
      new Request("http://localhost:3000/api/inventory/recipes", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const { recipes } = await recipesRes.json();
    const existingRecipe = recipes.find(
      (r: { menuItemId: string }) => r.menuItemId === cheesecake.id,
    );

    const putRecipeRes = await handleMockApiRequest(
      "PUT",
      `/api/inventory/recipes/${cheesecake.id}`,
      new Request(`http://localhost:3000/api/inventory/recipes/${cheesecake.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": `put-recipe-${Date.now()}`,
        },
        body: JSON.stringify({
          expectedVersion: existingRecipe?.version ?? 0,
          wastePercent: 0,
          lines: [
            {
              inventoryItemId: cakePortion.id,
              amount: "1",
              unit: "piece",
              wastePercent: 0,
            },
          ],
        }),
      }),
    );
    expect(putRecipeRes.status).toBe(200);

    // Pick a currently free table
    const tablesRes = await handleMockApiRequest(
      "GET",
      "/api/cafe/tables",
      new Request("http://localhost:3000/api/cafe/tables", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const { tables } = await tablesRes.json();
    const freeTable = tables.find(
      (t: { status: string; active: boolean }) => t.active && t.status === "free",
    );
    expect(freeTable).toBeTruthy();

    // Creating an open order reserves stock in stock-status
    const createOrderRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/orders",
      new Request("http://localhost:3000/api/cafe/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": `order-stock-${Date.now()}`,
        },
        body: JSON.stringify({
          tableId: freeTable.id,
          items: [{ menuItemId: cheesecake.id, quantity: 2 }],
        }),
      }),
    );
    expect(createOrderRes.status).toBe(201);
    const { order } = await createOrderRes.json();

    const reservedStockRes = await handleMockApiRequest(
      "GET",
      "/api/cafe/stock-status",
      new Request("http://localhost:3000/api/cafe/stock-status", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const reservedStock = await reservedStockRes.json();
    const cakeStockInfo = reservedStock.itemsByMenuItemId[cheesecake.id];
    expect(cakeStockInfo.reservedCount).toBeGreaterThanOrEqual(2);

    // Full payment deducts inventory stock and creates a "sale" movement
    const payRes = await handleMockApiRequest(
      "POST",
      `/api/cafe/orders/${order.id}/payments`,
      new Request(`http://localhost:3000/api/cafe/orders/${order.id}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": `pay-stock-${Date.now()}`,
        },
        body: JSON.stringify({ amountMinor: order.dueMinor, method: "cash" }),
      }),
    );
    expect(payRes.status).toBe(200);

    const invAfterRes = await handleMockApiRequest(
      "GET",
      "/api/inventory",
      new Request("http://localhost:3000/api/inventory", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const { items: invAfter } = await invAfterRes.json();
    const cakeAfter = invAfter.find((i: { id: string }) => i.id === cakePortion.id);
    expect(Number(cakeAfter.quantity)).toBeCloseTo(initialCakeStock - 2, 2);

    const movRes = await handleMockApiRequest(
      "GET",
      "/api/inventory/movements",
      new Request("http://localhost:3000/api/inventory/movements", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const { movements } = await movRes.json();
    const saleMove = movements.find(
      (mv: { itemId: string; movementType: string; orderId?: string }) =>
        mv.itemId === cakePortion.id && mv.movementType === "sale" && mv.orderId === order.id,
    );
    expect(saleMove).toBeTruthy();

    // Order exceeding available stock fails settlement with 409 insufficient_inventory_stock
    const secondFreeTable = tables.find(
      (t: { id: number; status: string; active: boolean }) =>
        t.active && t.status === "free" && t.id !== freeTable.id,
    );
    expect(secondFreeTable).toBeTruthy();
    const hugeOrderRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/orders",
      new Request("http://localhost:3000/api/cafe/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": `order-over-${Date.now()}`,
        },
        body: JSON.stringify({
          tableId: secondFreeTable.id,
          items: [{ menuItemId: cheesecake.id, quantity: 500 }],
        }),
      }),
    );
    expect(hugeOrderRes.status).toBe(201);
    const { order: hugeOrder } = await hugeOrderRes.json();

    const failPayRes = await handleMockApiRequest(
      "POST",
      `/api/cafe/orders/${hugeOrder.id}/payments`,
      new Request(`http://localhost:3000/api/cafe/orders/${hugeOrder.id}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "Idempotency-Key": `pay-fail-${Date.now()}`,
        },
        body: JSON.stringify({ amountMinor: hugeOrder.dueMinor, method: "cash" }),
      }),
    );
    expect(failPayRes.status).toBe(409);
    const failBody = await failPayRes.json();
    expect(failBody.error).toBe("insufficient_inventory_stock");

    // Clean up unsettled line so stock count stays clean
    await handleMockApiRequest(
      "PATCH",
      `/api/cafe/orders/${hugeOrder.id}/items/${hugeOrder.items[0].id}`,
      new Request(
        `http://localhost:3000/api/cafe/orders/${hugeOrder.id}/items/${hugeOrder.items[0].id}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ quantity: 0, version: hugeOrder.version }),
        },
      ),
    );
  });

  it("customizes table number/label/position and rejects duplicate table numbers with 409", async () => {
    const token = await loginManagerToken();
    const tablesRes = await handleMockApiRequest(
      "GET",
      "/api/cafe/tables",
      new Request("http://localhost:3000/api/cafe/tables", {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    const { tables } = await tablesRes.json();
    const target = tables.find((t: { tableNumber: number }) => t.tableNumber === 16) || tables[0];
    const original = {
      tableNumber: target.tableNumber,
      label: target.label,
      posX: target.posX,
      posY: target.posY,
    };

    const dupRes = await handleMockApiRequest(
      "PATCH",
      `/api/cafe/tables/${target.id}`,
      new Request(`http://localhost:3000/api/cafe/tables/${target.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ tableNumber: 1 }),
      }),
    );
    expect(dupRes.status).toBe(409);
    expect((await dupRes.json()).error).toBe("duplicate_table_number");

    const patchRes = await handleMockApiRequest(
      "PATCH",
      `/api/cafe/tables/${target.id}`,
      new Request(`http://localhost:3000/api/cafe/tables/${target.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          tableNumber: 88,
          label: "VIP 88",
          posX: 84.5,
          posY: 49.2,
        }),
      }),
    );
    expect(patchRes.status).toBe(200);
    const updated = (await patchRes.json()).table;
    expect(updated.tableNumber).toBe(88);
    expect(updated.label).toBe("VIP 88");
    expect(updated.posX).toBe(84.5);
    expect(updated.posY).toBe(49.2);

    // Restore table back to original settings
    await handleMockApiRequest(
      "PATCH",
      `/api/cafe/tables/${target.id}`,
      new Request(`http://localhost:3000/api/cafe/tables/${target.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(original),
      }),
    );
  });

  it("enforces authentication and returns explicit 503 when GEMINI_API_KEY is not configured for AI insights", async () => {
    const unauthRes = await handleMockApiRequest(
      "POST",
      "/api/cafe/ai-insights",
      new Request("http://localhost:3000/api/cafe/ai-insights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lang: "en" }),
      }),
    );
    expect(unauthRes.status).toBe(401);

    const token = await loginManagerToken();
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const noKeyRes = await handleMockApiRequest(
        "POST",
        "/api/cafe/ai-insights",
        new Request("http://localhost:3000/api/cafe/ai-insights", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ lang: "ar" }),
        }),
      );
      expect(noKeyRes.status).toBe(503);
      const errBody = await noKeyRes.json();
      expect(errBody.error).toBe("gemini_not_configured");
    } finally {
      if (prevKey !== undefined) {
        process.env.GEMINI_API_KEY = prevKey;
      }
    }
  });
});

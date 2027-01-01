import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  cafeKitchenReceiptMarkup,
  cafeReceiptMarkup,
  kidsReceiptMarkup,
} from "../client/receiptTemplates";
import { computeKitchenDeltaItems, sanitizeAuditPayload } from "../server/api/system.server";
import { extractSpreadsheetMenu } from "../server/domain/menuParser.server";
import { LOGIN_SCENES, clampSceneValue } from "../client/components/PlayPauseLoginScenes";
import { enqueueSafeOperation, flushOfflineQueue } from "../client/offlineQueue";

describe("Master OS Upgrade — Receipt Templates", () => {
  it("renders Kids Area Admission Ticket with blue header, totals, terms, safety pill, tear line, and pickup stub", () => {
    const html = kidsReceiptMarkup(
      {
        ticketNumber: 42,
        businessDate: "2026-12-29",
        startedAt: "2026-12-29T16:27:00Z",
        expectedEndAt: "2026-12-29T17:27:00Z",
        durationMinutes: 60,
        childName: "Solly",
        parentName: "Wael Youssef",
        parentPhone: "0109391245",
        totalMinor: 18000,
        paidMinor: 10000,
        currency: "EGP",
      },
      "ar",
      "roll",
    );
    expect(html).toContain("#42");
    expect(html).toContain("tk-hero-wordmark");
    expect(html).toContain("tk-hero-play");
    expect(html).toContain("YPAUSE");
    expect(html).toContain('dir="ltr"');
    expect(html).toContain("Solly");
    expect(html).toContain("Wael Youssef");
    expect(html).toContain("tk-tear-line");
    expect(html).toContain("tk-stub-card");
    expect(html).toContain("tk-safety-pill");
    expect(html).toContain('data-paper="roll"');

    const fallbackHtml = kidsReceiptMarkup(
      {
        code: 0,
        dailyNumber: null,
        ticketNumber: 0,
        invoiceNumber: "K-20261229-0007",
        childName: "Lina",
        parentName: "Omar",
        parentPhone: "0100000000",
        totalMinor: 10000,
        paidMinor: 10000,
        currency: "EGP",
      },
      "ar",
      "roll58",
    );
    expect(fallbackHtml).toContain("<span>7</span>");
    expect(fallbackHtml).toContain("TICKET #7");
    expect(fallbackHtml).toContain('data-paper="roll58"');
  });

  it("renders Café Kitchen/Bar slip with delta badges and Special Notes box", () => {
    const html = cafeKitchenReceiptMarkup(
      {
        tableLabel: "Table 14",
        orderNumber: "042",
        printKind: "update",
        notes: "Extra ice, no onions",
        items: [
          { name: "Espresso", quantity: 1, deltaKind: "added" },
          { name: "Cappuccino", quantity: 2, previousQuantity: 1, deltaKind: "modified" },
          { name: "Club Sandwich", quantity: 0, previousQuantity: 1, deltaKind: "cancelled" },
        ],
      },
      "en",
      "roll",
    );
    expect(html).toContain("Table");
    expect(html).toContain("14");
    expect(html).toContain("#042");
    expect(html).toContain("NEW");
    expect(html).toContain("CANCEL");
    expect(html).toContain("Special Notes:");
    expect(html).toContain("Extra ice, no onions");
  });

  it("renders Café Final Invoice with barista SVG, table pill, service/VAT, and TOTAL pill", () => {
    const html = cafeReceiptMarkup(
      {
        tableLabel: "Table 14",
        invoiceNumber: "042",
        cashierName: "Ahmed",
        currency: "EGP",
        subtotalMinor: 40000,
        serviceEnabled: true,
        serviceRatePercent: 12,
        serviceMinor: 4800,
        vatEnabled: true,
        vatRatePercent: 14,
        taxMinor: 5600,
        totalMinor: 50400,
        paidMinor: 50400,
        dueMinor: 0,
        items: [{ name: "Espresso", quantity: 1, lineTotalMinor: 4500 }],
      },
      "en",
      "roll",
    );
    expect(html).toContain("cafe-inv-barista");
    expect(html).toContain("Table 14");
    expect(html).toContain("#042");
    expect(html).toContain("Service Charge (12%)");
    expect(html).toContain("VAT (14%)");
    expect(html).toContain("ci-total-pill");
    expect(html).toContain("THANK YOU FOR VISITING!");
  });
});

describe("Kitchen Delta Engine", () => {
  it("reprints only newly added, modified, or cancelled items on updates", () => {
    const { printKind, deltaItems } = computeKitchenDeltaItems(
      [
        { menuItemId: "1", name: "Espresso", quantity: 1 }, // unchanged
        { menuItemId: "2", name: "Latte", quantity: 3 }, // modified from 1 -> 3
        { menuItemId: "3", name: "Water", quantity: 2 }, // newly added
      ],
      [
        { menuItemId: "1", name: "Espresso", quantity: 1 },
        { menuItemId: "2", name: "Latte", quantity: 1 },
        { menuItemId: "4", name: "Muffin", quantity: 1 }, // cancelled
      ],
    );
    expect(printKind).toBe("update");
    expect(deltaItems.find((i) => i.name === "Espresso")).toBeUndefined();
    expect(deltaItems.find((i) => i.name === "Latte")?.deltaKind).toBe("modified");
    expect(deltaItems.find((i) => i.name === "Water")?.deltaKind).toBe("added");
    expect(deltaItems.find((i) => i.name === "Muffin")?.deltaKind).toBe("cancelled");
  });
});

describe("Audit Secret Stripping", () => {
  it("redacts sensitive credentials from audit details", () => {
    const out = sanitizeAuditPayload({
      username: "admin",
      password: "secret-password",
      nested: { apiKey: "AIzaSy...", access_token: "jwt-token", safeField: "ok" },
    }) as Record<string, any>;
    expect(out.username).toBe("admin");
    expect(out.password).toBe("[REDACTED]");
    expect(out.nested.apiKey).toBe("[REDACTED]");
    expect(out.nested.access_token).toBe("[REDACTED]");
    expect(out.nested.safeField).toBe("ok");
  });
});

describe("Menu Excel Parser & No Fake 5000 Price Fallback", () => {
  it("detects offset Arabic header rows, converts Arabic-Indic digits, handles size columns, and leaves missing prices null", () => {
    const csvWithBannersAndArabicDigits = [
      "PLAYPAUSE CAFE MENU,,,,",
      "Updated 2027,,,,",
      ",,,,",
      "القسم,الصنف,الاسم بالانجليزي,وسط,كبير",
      "مشروبات ساخنة,لاتيه,Latte,٦٥,٨٠",
      "مشروبات باردة,عصير مانجو,Fresh Mango,غير محدد,",
      "الإجمالي,,,,١٤٥",
    ].join("\n");

    const parsed = extractSpreadsheetMenu(
      new TextEncoder().encode(csvWithBannersAndArabicDigits),
      "EGP",
    );
    expect(parsed.candidates).toHaveLength(2);

    const latte = parsed.candidates[0];
    expect(latte?.name).toBe("Latte");
    expect(latte?.nameAr).toBe("لاتيه");
    expect(latte?.priceMinor).toBe(6500);
    expect(latte?.variants).toEqual([
      { name: "Medium", priceMinor: 0 },
      { name: "Large", priceMinor: 1500 },
    ]);

    const mango = parsed.candidates[1];
    expect(mango?.name).toBe("Fresh Mango");
    expect(mango?.nameAr).toBe("عصير مانجو");
    expect(mango?.priceMinor).toBeNull();
  });
});

describe("Offline Queue Conflict Tracking & Login Scenes", () => {
  it("tracks dropped 409 conflict labels so the UI can warn the operator", async () => {
    localStorage.removeItem("PLAYPAUSE_OFFLINE_QUEUE_V1");
    enqueueSafeOperation({
      kind: "cafe_table_status",
      endpoint: "/api/public/cafe/tables/t-4/status",
      method: "PATCH",
      body: { status: "occupied" },
      label: "طاولة 4",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "conflict" }), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      }),
    );
    try {
      const out = await flushOfflineQueue();
      expect(out.droppedConflicts).toBe(1);
      expect(out.droppedLabels).toEqual(["طاولة 4"]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("exposes 4 login scenes and clamps numeric scene indices safely", () => {
    expect(LOGIN_SCENES).toHaveLength(4);
    expect(clampSceneValue(2, 0, 3)).toBe(2);
    expect(clampSceneValue(99, 0, 3)).toBe(3);
    expect(clampSceneValue(-5, 0, 3)).toBe(0);
  });
});

describe("Café Table 2 Baked Blue Glow Regression Guard", () => {
  it("has no hardcoded table2Selected mask in CafePosStage.tsx", () => {
    const src = fs.readFileSync(
      path.resolve("src/client/components/CafePosStage.tsx"),
      "utf8",
    );
    expect(src).not.toContain("table2Selected");
    expect(src).not.toContain("pp-cafe-stage-selected-mask");
  });
});

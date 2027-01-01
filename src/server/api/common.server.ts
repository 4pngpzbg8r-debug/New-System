import { rows, fromJson } from "@/server/db.server";
import { json, requirePermission, requireUser, type Role } from "@/server/http.server";
import { publicImageUrl } from "@/server/api/storage.server";
import { buildBusinessInsights, buildExpandedInsights } from "@/server/domain/businessInsights";
import type { ApiRoute } from "@/server/api/router.server";

function jsonValue(value: unknown, fallback: any = []) {
  return fromJson(value, fallback);
}
function businessDayWindow(timezone: string, at = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const get = (k: string) => parts.find((x) => x.type === k)?.value || "";
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  return businessDateWindow(date, timezone);
}

function businessDateWindow(date: string, timezone: string) {
  const [y, m, d] = date.split("-").map(Number);
  const toUtc = (year: number, month: number, day: number) => {
    const target = Date.UTC(year, month - 1, day, 0, 0, 0);
    let guess = target;
    for (let i = 0; i < 4; i++) {
      const p = new Intl.DateTimeFormat("en-CA", {
        timeZone: timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      }).formatToParts(new Date(guess));
      const g = (k: string) => Number(p.find((x) => x.type === k)?.value || 0);
      const represented = Date.UTC(
        g("year"),
        g("month") - 1,
        g("day"),
        g("hour"),
        g("minute"),
        g("second"),
      );
      guess += target - represented;
    }
    return new Date(guess);
  };
  const start = toUtc(y, m, d);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  const end = toUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
  return { date, start, end };
}

function isIsoBusinessDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day
  );
}

const formatQty = (milli: number) => (milli / 1000).toFixed(3);

function computeReservedByItem(openLines: any[]) {
  const reserved = new Map<string, number>();
  for (const line of openLines) {
    const snap = jsonValue(line.recipe_snapshot_json, null);
    const qty = Number(line.quantity || 0);
    if (!snap || !Array.isArray(snap.ingredients) || qty <= 0) continue;
    for (const ing of snap.ingredients) {
      const perServing = Number(ing.amountMilli || 0);
      const waste = Number(ing.wastePercent || 0);
      if (!ing.inventoryItemId || perServing <= 0) continue;
      const milli = Math.round((perServing * qty * (100 + waste)) / 100);
      reserved.set(
        String(ing.inventoryItemId),
        (reserved.get(String(ing.inventoryItemId)) || 0) + milli,
      );
    }
  }
  return reserved;
}

function computeKidsLiveMetrics(activeTickets: any[], completedTodayTickets: any[] = []) {
  const now = Date.now();
  let insideChildren = 0;
  let approachingCount = 0;
  let expiredCount = 0;
  let expectedRevenueMinor = 0;
  let collectedActiveMinor = 0;
  let outstandingActiveMinor = 0;

  for (const t of activeTickets) {
    const kidsCount = 1 + Number(t.siblings || 0);
    insideChildren += kidsCount;
    const endMs = Date.parse(String(t.expected_end_at || ""));
    if (Number.isFinite(endMs)) {
      const remMin = (endMs - now) / 60_000;
      if (remMin <= 0) expiredCount += 1;
      else if (remMin <= 30) approachingCount += 1;
    }
    const total = Number(t.total_minor || 0);
    const paid = Number(t.paid_minor || 0);
    expectedRevenueMinor += total;
    collectedActiveMinor += paid;
    outstandingActiveMinor += Math.max(0, total - paid);
  }

  const allForAvg = [...activeTickets, ...completedTodayTickets];
  const avgDurationMinutes = allForAvg.length
    ? allForAvg.reduce((sum, x) => sum + Number(x.duration_minutes || 0), 0) / allForAvg.length
    : 0;

  return {
    insideChildren,
    activeTickets: activeTickets.length,
    approachingCount,
    expiredCount,
    avgDurationMinutes: Math.round(avgDurationMinutes),
    expectedRevenueMinor,
    collectedActiveMinor,
    outstandingActiveMinor,
  };
}

async function bootstrap(request: Request): Promise<Response> {
  const actor = await requireUser(request);
  const user = actor;
  const role = user.role as Role;
  const [[state], [pr], shiftRows] = await Promise.all([
    rows("SELECT memberships_enabled, pricing_version FROM app_state WHERE id = 1"),
    rows(
      "SELECT currency, timezone, interval_minutes, interval_rates, promotions, custom_packages, free_time_promotions, membership_enabled, membership_discount_percent, sibling_discount_percent, companion_free_count, companion_fee_minor, overtime_grace_minutes, overtime_half_hour_minor, cafe_service_enabled, cafe_service_percent, cafe_vat_enabled, cafe_vat_percent, cafe_charges_version, kids_vat_enabled, kids_vat_percent, version FROM pricing_config WHERE id = 1",
    ),
    rows(
      `SELECT s.*, uo.username AS opened_by_username, uo.display_name AS opened_by_name,
              uc.username AS closed_by_username, uc.display_name AS closed_by_name
       FROM shifts s
       LEFT JOIN app_users uo ON uo.id = s.opened_by
       LEFT JOIN app_users uc ON uc.id = s.closed_by
       ${role === "management" ? "" : "WHERE s.area = ?"}
       ORDER BY s.opened_at DESC LIMIT ${role === "management" ? 30 : 20}`,
      role === "management" ? [] : [role === "kids_cashier" ? "kids" : "cafe"],
    ),
  ]);
  const shifts = (shiftRows as any[]).map((s) => ({
    id: s.id,
    area: s.area,
    status: s.status,
    currency: s.currency,
    openedBy: s.opened_by,
    openedByUsername: s.opened_by_username || s.opened_by_name || null,
    openedByName: s.opened_by_name || null,
    closedBy: s.closed_by,
    closedByUsername: s.closed_by_username || s.closed_by_name || null,
    closedByName: s.closed_by_name || null,
    openingFloatMinor: Number(s.opening_float_minor),
    expectedMinor: Number(s.expected_minor),
    actualMinor: s.actual_minor === null ? null : Number(s.actual_minor),
    varianceMinor: s.variance_minor === null ? null : Number(s.variance_minor),
    expectedInstapayMinor: Number(s.expected_instapay_minor || 0),
    actualInstapayMinor: s.actual_instapay_minor == null ? null : Number(s.actual_instapay_minor),
    instapayVarianceMinor:
      s.instapay_variance_minor == null ? null : Number(s.instapay_variance_minor),
    openedAt: s.opened_at,
    closedAt: s.closed_at,
  }));

  const cafeCharges = {
    serviceEnabled: Boolean(pr?.cafe_service_enabled ?? false),
    servicePercent: Number(pr?.cafe_service_percent ?? 12),
    vatEnabled: Boolean(pr?.cafe_vat_enabled ?? false),
    vatPercent: Number(pr?.cafe_vat_percent ?? 14),
    kidsVatEnabled: Boolean(pr?.kids_vat_enabled ?? false),
    kidsVatPercent: Number(pr?.kids_vat_percent ?? 14),
    version: Number(pr?.cafe_charges_version ?? 1),
  };

  const result: Record<string, any> = {
    user: {
      id: user.id,
      email: user.email,
      username: user.username,
      name: user.display_name,
      role,
      isOwner: user.is_owner,
      permissions: user.permissions,
      customPermissions: user.custom_permissions,
    },
    membershipEnabled: Boolean(state?.memberships_enabled),
    cafeCharges,
    pricing: pr
      ? {
          currency: pr.currency,
          timezone: pr.timezone,
          intervalMinutes: Number(pr.interval_minutes),
          intervalRates: jsonValue(pr.interval_rates),
          promotions: jsonValue(pr.promotions),
          customPackages: jsonValue(pr.custom_packages, []),
          freeTimePromotions: jsonValue(pr.free_time_promotions, []),
          membershipEnabled: Boolean(pr.membership_enabled),
          membershipDiscountPercent: Number(pr.membership_discount_percent),
          siblingDiscountPercent: Number(pr.sibling_discount_percent ?? 10),
          companionFreeCount: Number(pr.companion_free_count ?? 1),
          companionFeeMinor: Number(pr.companion_fee_minor ?? 5000),
          overtimeGraceMinutes: Number(pr.overtime_grace_minutes ?? 15),
          overtimeHalfHourMinor:
            pr.overtime_half_hour_minor == null ? null : Number(pr.overtime_half_hour_minor),
          kidsVatEnabled: Boolean(pr.kids_vat_enabled ?? false),
          kidsVatPercent: Number(pr.kids_vat_percent ?? 14),
          version: Number(pr.version),
        }
      : null,
    shifts,
  };

  const includeKids = role === "management" || role === "kids_cashier";
  const includeCafe = role === "management" || role === "cafe_cashier";
  const includeMgmt = role === "management";
  const membershipsEnabled = Boolean(state?.memberships_enabled);

  const timezone = String(pr?.timezone || "Africa/Cairo");
  const currency = String(pr?.currency || "EGP");
  const todayWin = businessDayWindow(timezone);
  const sevenDaysAgoIso = new Date(todayWin.start.getTime() - 6 * 86_400_000).toISOString();
  const sevenDaysStart = businessDayWindow(
    timezone,
    new Date(todayWin.start.getTime() - 6 * 86_400_000),
  ).start;
  const yesterdayStart = businessDayWindow(
    timezone,
    new Date(todayWin.start.getTime() - 86_400_000),
  ).start;

  const fetchCategories = async (): Promise<any[]> => {
    try {
      return await rows(
        "SELECT id, name, name_ar, sort_order, image_key, active FROM menu_categories WHERE active=TRUE ORDER BY sort_order, name",
      );
    } catch {
      return await rows(
        "SELECT id, name, name_ar, sort_order, active FROM menu_categories WHERE active=TRUE ORDER BY sort_order, name",
      );
    }
  };

  const fetchOpenOrdersWithLines = async (): Promise<{
    openOrdersRaw: any[];
    itemsByOrder: Map<string, any[]>;
  }> => {
    const ordersRaw = await rows(
      "SELECT o.*, (SELECT COUNT(*) FROM cafe_order_items i WHERE i.order_id=o.id) AS item_count FROM cafe_orders o WHERE o.status NOT IN ('paid','cancelled','refunded') ORDER BY o.created_at DESC LIMIT 200",
    );
    const openOrderIds = ordersRaw.map((o: any) => String(o.id));
    const itemsByOrder = new Map<string, any[]>();
    if (openOrderIds.length) {
      const orderLines = await rows(
        `SELECT * FROM cafe_order_items WHERE order_id IN (${openOrderIds.map(() => "?").join(",")}) ORDER BY created_at, id`,
        openOrderIds,
      );
      for (const line of orderLines as any[]) {
        const oid = String(line.order_id);
        const list = itemsByOrder.get(oid) || [];
        list.push({
          id: line.id,
          menuItemId: line.menu_item_id,
          name: line.name_snapshot,
          category: line.category_snapshot,
          quantity: Number(line.quantity),
          unitMinor: Number(line.unit_minor),
          lineMinor: Number(line.line_minor),
          modifiers: jsonValue(line.modifiers_snapshot, []),
          notes: line.notes ?? null,
        });
        itemsByOrder.set(oid, list);
      }
    }
    return { openOrdersRaw: ordersRaw, itemsByOrder };
  };

  const nonMgmtChannel = role === "kids_cashier" ? "kids" : "cafe";

  const [
    activeTicketsRaw,
    customersRaw,
    plansRaw,
    activeMembershipsRaw,
    categoriesRaw,
    menuItemsRaw,
    openOrdersBundle,
    tableRows,
    usersRaw,
    inventoryRows,
    openRecipeLines,
    mgmtMessagesRaw,
    todayPaymentsRaw,
    prevDayPaymentsRaw,
    recentDailyRaw,
    completedKidsToday,
    topCafeRaw,
    waste7dRaw,
    staffMessagesRaw,
  ] = await Promise.all([
    includeKids
      ? rows(
          "SELECT id, code, business_date, daily_number, invoice_number, receipt_snapshot_json, child_name, child_age, parent_name, parent_phone, customer_id, siblings, sibling_names_json, supervisors, companion_count, duration_minutes, started_at, expected_end_at, checked_out_at, expiration_notified_at, overtime_billed_intervals, status, base_minor, discount_minor, vat_enabled, vat_percent, vat_minor, total_minor, paid_minor, currency, membership_id, shift_id, notes FROM kids_tickets WHERE status = 'active' ORDER BY started_at DESC LIMIT 250",
        )
      : Promise.resolve([] as any[]),
    includeKids
      ? rows("SELECT id, name, phone, email FROM customers ORDER BY updated_at DESC LIMIT 200")
      : Promise.resolve([] as any[]),
    includeKids && membershipsEnabled
      ? rows(
          "SELECT id, name, description, price_minor, currency, validity_days, discount_percent, usage_limit, active FROM membership_plans ORDER BY active DESC, name LIMIT 100",
        )
      : Promise.resolve([] as any[]),
    includeKids && membershipsEnabled
      ? rows(
          "SELECT m.id, m.customer_id, c.name AS customer_name, c.phone AS customer_phone, m.plan_id, p.name AS plan_name, m.starts_at, m.expires_at, m.status, m.uses_count, p.usage_limit, m.plan_snapshot, m.child_name, m.child_age, m.member_code, m.photo_key FROM memberships m JOIN customers c ON c.id=m.customer_id JOIN membership_plans p ON p.id=m.plan_id ORDER BY m.created_at DESC LIMIT 200",
        )
      : Promise.resolve([] as any[]),
    includeCafe ? fetchCategories() : Promise.resolve([] as any[]),
    includeCafe
      ? rows(
          "SELECT id, category_id, name, name_ar, description, price_minor, currency, variants_json, addons_json, image_key, active FROM menu_items WHERE active=TRUE ORDER BY name",
        )
      : Promise.resolve([] as any[]),
    includeCafe
      ? fetchOpenOrdersWithLines()
      : Promise.resolve({ openOrdersRaw: [] as any[], itemsByOrder: new Map<string, any[]>() }),
    includeCafe
      ? rows(
          `SELECT id, label, sort_order, active, version, created_at, updated_at FROM cafe_tables ${includeMgmt ? "" : "WHERE active=TRUE"} ORDER BY sort_order, id LIMIT 500`,
        )
      : Promise.resolve([] as any[]),
    includeMgmt
      ? rows(
          "SELECT id, email, username, display_name, role, active, is_owner, created_at, updated_at FROM app_users ORDER BY active DESC, role, display_name",
        )
      : Promise.resolve([] as any[]),
    includeMgmt
      ? rows(
          "SELECT id, name, unit, quantity, reorder_level, active, version, category, sku, supplier, low_stock_acknowledged_at, low_stock_acknowledged_by, low_stock_acknowledged_version, updated_at FROM inventory_items ORDER BY active DESC, name LIMIT 300",
        )
      : Promise.resolve([] as any[]),
    includeMgmt
      ? rows(
          `SELECT oi.quantity, oi.recipe_snapshot_json
           FROM cafe_order_items oi
           JOIN cafe_orders o ON o.id=oi.order_id
           WHERE o.status IN ('open','sent','preparing','ready','served')
             AND oi.recipe_deducted_at IS NULL
             AND oi.recipe_snapshot_json IS NOT NULL`,
        )
      : Promise.resolve([] as any[]),
    includeMgmt
      ? rows(
          "SELECT m.id, m.channel, m.body, m.audience_json, m.sender_id, m.recipient_id, u.display_name AS sender_name, m.created_at FROM team_messages m JOIN app_users u ON u.id=m.sender_id ORDER BY m.created_at DESC LIMIT 100",
        )
      : Promise.resolve([] as any[]),
    includeMgmt
      ? rows(
          "SELECT business_type, kind, method, currency, SUM(amount_minor) AS total_minor, COUNT(*) AS count FROM payments WHERE created_at >= ? AND created_at < ? GROUP BY business_type, kind, method, currency",
          [todayWin.start, todayWin.end],
        )
      : Promise.resolve([] as any[]),
    includeMgmt
      ? rows(
          "SELECT business_type, kind, currency, SUM(amount_minor) AS total_minor, COUNT(*) AS count FROM payments WHERE created_at >= ? AND created_at < ? GROUP BY business_type, kind, currency",
          [yesterdayStart, todayWin.start],
        )
      : Promise.resolve([] as any[]),
    includeMgmt
      ? rows(
          `SELECT to_char(created_at AT TIME ZONE ?, 'YYYY-MM-DD') AS day, business_type, kind, currency, SUM(amount_minor) AS total_minor, COUNT(*) AS count
           FROM payments WHERE created_at >= ? AND created_at < ?
           GROUP BY day, business_type, kind, currency ORDER BY day, business_type`,
          [timezone, sevenDaysStart, todayWin.end],
        )
      : Promise.resolve([] as any[]),
    includeMgmt
      ? rows(
          "SELECT duration_minutes FROM kids_tickets WHERE started_at >= ? AND started_at < ? AND status <> 'active'",
          [todayWin.start, todayWin.end],
        )
      : Promise.resolve([] as any[]),
    includeMgmt
      ? rows(
          `SELECT oi.name_snapshot AS name, SUM(oi.quantity)::int AS qty, SUM(oi.line_minor)::bigint AS revenue_minor
           FROM cafe_order_items oi JOIN cafe_orders o ON o.id=oi.order_id
           WHERE o.created_at >= ? AND o.created_at < ? AND o.status IN ('paid','open','sent','preparing','ready','served')
           GROUP BY oi.name_snapshot ORDER BY qty DESC, revenue_minor DESC LIMIT 5`,
          [todayWin.start, todayWin.end],
        )
      : Promise.resolve([] as any[]),
    includeMgmt
      ? rows(
          `SELECT i.name AS item_name, i.unit, ABS(SUM(m.delta_milli)) AS waste_milli
           FROM inventory_movements m JOIN inventory_items i ON i.id=m.item_id
           WHERE m.created_at >= ? AND m.movement_type IN ('waste','damage') AND m.delta_milli < 0
           GROUP BY i.id, i.name, i.unit ORDER BY waste_milli DESC LIMIT 5`,
          [sevenDaysAgoIso],
        )
      : Promise.resolve([] as any[]),
    !includeMgmt
      ? rows(
          "SELECT m.id, m.channel, m.body, m.audience_json, m.sender_id, m.recipient_id, u.display_name AS sender_name, m.created_at FROM team_messages m JOIN app_users u ON u.id=m.sender_id WHERE (m.channel IN ('team', ?) OR m.recipient_id = ? OR m.sender_id = ?) ORDER BY m.created_at DESC LIMIT 100",
          [nonMgmtChannel, user.id, user.id],
        )
      : Promise.resolve([] as any[]),
  ]);

  if (includeKids) {
    result.tickets = activeTicketsRaw.map((x: any) => ({
      id: x.id,
      code: Number(x.code),
      businessDate: x.business_date,
      dailyNumber: x.daily_number == null ? null : Number(x.daily_number),
      ticketNumber: x.daily_number == null ? Number(x.code) : Number(x.daily_number),
      invoiceNumber: x.invoice_number || null,
      receiptSnapshot: jsonValue(x.receipt_snapshot_json, null),
      childName: x.child_name,
      childAge: x.child_age == null ? null : Number(x.child_age),
      parentName: x.parent_name,
      parentPhone: x.parent_phone,
      customerId: x.customer_id,
      siblings: Number(x.siblings),
      siblingNames: jsonValue(x.sibling_names_json, []),
      supervisors: Number(x.supervisors),
      companionCount: x.companion_count == null ? Number(x.supervisors) : Number(x.companion_count),
      durationMinutes: Number(x.duration_minutes),
      startedAt: x.started_at,
      expectedEndAt: x.expected_end_at,
      expirationNotifiedAt: x.expiration_notified_at,
      overtimeBilledIntervals: Number(x.overtime_billed_intervals || 0),
      status: x.status,
      baseMinor: Number(x.base_minor),
      discountMinor: Number(x.discount_minor),
      vatEnabled: Boolean(x.vat_enabled),
      vatPercent: Number(x.vat_percent ?? 0),
      vatMinor: Number(x.vat_minor ?? 0),
      totalMinor: Number(x.total_minor),
      paidMinor: Number(x.paid_minor),
      currency: x.currency,
      membershipId: x.membership_id,
      shiftId: x.shift_id,
      notes: x.notes ?? null,
    }));
    result.customers = customersRaw;
    if (membershipsEnabled) {
      result.membershipPlans = plansRaw.map((x: any) => ({
        ...x,
        priceMinor: Number(x.price_minor),
        validityDays: Number(x.validity_days),
        discountPercent: Number(x.discount_percent),
        usageLimit: x.usage_limit === null ? null : Number(x.usage_limit),
      }));
      result.memberships = activeMembershipsRaw.map((x: any) => ({
        id: x.id,
        customerId: x.customer_id,
        customerName: x.customer_name,
        customerPhone: x.customer_phone ?? null,
        planId: x.plan_id,
        planName: x.plan_name,
        startsAt: x.starts_at,
        expiresAt: x.expires_at,
        status: x.status,
        usesCount: Number(x.uses_count),
        usageLimit: x.usage_limit === null ? null : Number(x.usage_limit),
        planSnapshot: jsonValue(x.plan_snapshot, {}),
        childName: x.child_name ?? null,
        childAge: x.child_age == null ? null : Number(x.child_age),
        memberCode: x.member_code ?? null,
        photoKey: x.photo_key ?? null,
        photoUrl: x.photo_key ? publicImageUrl(String(x.photo_key)) : null,
      }));
    }
  }

  const openOrdersRaw = openOrdersBundle.openOrdersRaw;
  if (includeCafe) {
    const categories = categoriesRaw.map((c: any) => ({
      id: c.id,
      name: c.name,
      nameAr: c.name_ar ?? null,
      sortOrder: Number(c.sort_order ?? 0),
      active: Boolean(c.active ?? true),
      imageKey: c.image_key || null,
      imageUrl: c.image_key ? publicImageUrl(String(c.image_key)) : null,
    }));
    result.menu = {
      categories,
      items: menuItemsRaw.map((x: any) => ({
        id: x.id,
        categoryId: x.category_id,
        name: x.name,
        nameAr: x.name_ar,
        description: x.description,
        priceMinor: Number(x.price_minor),
        currency: x.currency,
        variants: jsonValue(x.variants_json),
        addons: jsonValue(x.addons_json),
        imageKey: x.image_key || null,
        imageUrl: x.image_key ? publicImageUrl(x.image_key) : null,
        active: Boolean(x.active),
      })),
    };
    result.orders = openOrdersRaw.map((x: any) => ({
      id: x.id,
      tableId: x.table_id == null ? null : Number(x.table_id),
      stationLabel: x.station_label,
      status: x.status,
      subtotalMinor: Number(x.subtotal_minor),
      discountMinor: Number(x.discount_minor),
      serviceChargeEnabled: Boolean(x.service_charge_enabled),
      serviceChargePercent: Number(x.service_charge_percent ?? 0),
      serviceChargeMinor: Number(x.service_charge_minor ?? 0),
      vatEnabled: Boolean(x.vat_enabled),
      vatPercent: Number(x.vat_percent ?? 0),
      vatMinor: Number(x.vat_minor ?? 0),
      totalMinor: Number(x.total_minor),
      paidMinor: Number(x.paid_minor),
      dueMinor: Math.max(0, Number(x.total_minor) - Number(x.paid_minor)),
      currency: x.currency,
      paymentMethod: x.payment_method,
      shiftId: x.shift_id,
      version: Number(x.version),
      invoiceNumber: x.invoice_number ?? null,
      notes: x.notes ?? null,
      itemCount: Number(x.item_count),
      items: openOrdersBundle.itemsByOrder.get(String(x.id)) || [],
      createdAt: x.created_at,
    }));
    const activeByTable = new Map<number, any>();
    for (const o of result.orders) {
      if (o.tableId != null && !activeByTable.has(o.tableId)) activeByTable.set(o.tableId, o);
    }
    result.cafeTables = (tableRows as any[]).map((t) => {
      const activeOrder = activeByTable.get(Number(t.id)) || null;
      return {
        id: Number(t.id),
        label: String(t.label),
        sortOrder: Number(t.sort_order),
        active: Boolean(t.active),
        version: Number(t.version),
        occupied: Boolean(activeOrder),
        activeOrderId: activeOrder?.id || null,
        activeOrderTotalMinor: activeOrder?.totalMinor ?? null,
        activeOrderItemCount: activeOrder?.itemCount ?? 0,
        activeOrderCreatedAt: activeOrder?.createdAt ?? null,
        activeOrderStatus: activeOrder?.status ?? null,
      };
    });
  }

  if (includeMgmt) {
    const reservedByItem = computeReservedByItem(openRecipeLines as any[]);
    const enrichedInventory = (inventoryRows as any[]).map((row) => {
      const qty = Number(row.quantity || 0);
      const reorder = row.reorder_level == null ? null : Number(row.reorder_level);
      const reservedMilli = reservedByItem.get(String(row.id)) || 0;
      const availableMilli = Math.max(0, Math.round(qty * 1000) - reservedMilli);
      const belowReorder = Boolean(row.active && reorder !== null && qty <= reorder);
      const lowStockAckAt = row.low_stock_acknowledged_at || null;
      return {
        id: String(row.id),
        name: String(row.name),
        unit: String(row.unit),
        quantity: qty.toFixed(3),
        reserved: formatQty(reservedMilli),
        available: formatQty(availableMilli),
        reorderLevel: reorder == null ? null : reorder.toFixed(3),
        reorder_level: row.reorder_level,
        active: Boolean(row.active),
        version: Number(row.version),
        category: row.category ?? null,
        sku: row.sku ?? null,
        supplier: row.supplier ?? null,
        belowReorder,
        lowStockAckAt,
        lowStockAckBy: row.low_stock_acknowledged_by ?? null,
        alertUnacknowledged: Boolean(belowReorder && !lowStockAckAt),
        updated_at: row.updated_at,
        updatedAt: row.updated_at,
      };
    });

    result.users = usersRaw;
    result.inventory = enrichedInventory;
    result.lowStockItems = enrichedInventory.filter((item) => item.belowReorder);
    result.messages = mgmtMessagesRaw.map((x: any) => ({ ...x, audience: jsonValue(x.audience_json) }));

    const todayPayments = (todayPaymentsRaw as any[]).map((x) => ({
      business_type: x.business_type,
      kind: x.kind,
      method: x.method,
      currency: x.currency,
      totalMinor: Number(x.total_minor),
      count: Number(x.count),
    }));
    const prevDayPayments = (prevDayPaymentsRaw as any[]).map((x) => ({
      business_type: x.business_type,
      kind: x.kind,
      currency: x.currency,
      totalMinor: Number(x.total_minor),
      count: Number(x.count),
    }));
    const kidsOverview = computeKidsLiveMetrics(activeTicketsRaw, completedKidsToday as any[]);
    const topMenuItems = (topCafeRaw as any[]).map((x) => ({
      name: String(x.name),
      quantity: Number(x.qty || 0),
      revenueMinor: Number(x.revenue_minor || 0),
    }));
    const wasteSignals = (waste7dRaw as any[]).map((x) => ({
      itemName: String(x.item_name),
      unit: String(x.unit),
      wasteQty: Number(x.waste_milli || 0) / 1000,
    }));
    const lowStockCount = enrichedInventory.filter(
      (x) => x.belowReorder && Number(x.quantity) > 0,
    ).length;
    const outOfStockCount = enrichedInventory.filter(
      (x) => x.active && Number(x.quantity) <= 0,
    ).length;
    const unackLowStockCount = enrichedInventory.filter((x) => x.alertUnacknowledged).length;

    const nowMs = Date.now();
    const soonThresholdMs = nowMs + 7 * 86_400_000;
    const activeMembersCount = activeMembershipsRaw.filter((m) => m.status === "active").length;
    const expiringSoonCount = activeMembershipsRaw.filter((m) => {
      if (m.status !== "active" || !m.expires_at) return false;
      const exp = Date.parse(String(m.expires_at));
      return Number.isFinite(exp) && exp > nowMs && exp <= soonThresholdMs;
    }).length;
    const openShiftsCount = (shifts as any[]).filter((s) => s.status === "open").length;
    const activeStaffCount = (usersRaw as any[]).filter((u) => u.active).length;

    const cafeOverview = {
      openOrders: openOrdersRaw.length,
      openRevenueMinor: openOrdersRaw.reduce((sum, o) => sum + Number(o.total_minor || 0), 0),
      occupiedTables: (result.cafeTables || []).filter((t: any) => t.occupied).length,
      totalTables: (result.cafeTables || []).filter((t: any) => t.active).length,
    };

    const expandedInsights = buildExpandedInsights({
      payments: todayPayments,
      previousPayments: prevDayPayments,
      inventory: {
        lowStock: lowStockCount,
        outOfStock: outOfStockCount,
        unacknowledgedLowStock: unackLowStockCount,
      },
      kidsMetrics: kidsOverview,
      cafeMetrics: {
        openOrders: cafeOverview.openOrders,
        openRevenueMinor: cafeOverview.openRevenueMinor,
        topItems: topMenuItems,
      },
      wasteSignals,
      membershipMetrics: { activeCount: activeMembersCount, expiringSoonCount },
      staffActivity: { activeStaffCount, openShiftsCount },
      currency,
    });

    result.dashboardSummary = {
      businessDate: todayWin.date,
      timezone,
      currency,
      todayPayments,
      recentDailyPayments: (recentDailyRaw as any[]).map((x) => ({
        day: x.day,
        businessType: x.business_type,
        kind: x.kind,
        currency: x.currency,
        totalMinor: Number(x.total_minor),
        count: Number(x.count),
      })),
      kidsOverview,
      cafeOverview,
      topMenuItems,
      wasteSignals,
      lowStock: {
        totalLow: lowStockCount,
        outOfStock: outOfStockCount,
        unacknowledged: unackLowStockCount,
      },
      membershipStats: { activeCount: activeMembersCount, expiringSoonCount },
      staffActivity: { activeStaffCount, openShiftsCount },
      expandedInsights,
    };
  } else {
    result.messages = staffMessagesRaw
      .filter(
        (x: any) =>
          x.sender_id === user.id ||
          x.recipient_id === user.id ||
          jsonValue(x.audience_json, []).includes(role),
      )
      .map((x: any) => ({ ...x, audience: jsonValue(x.audience_json) }));
  }

  return json(result);
}

async function audit(request: Request): Promise<Response> {
  const actor = await requirePermission(request, ["view_employees", "view_financial_reports"]);
  const search = new URL(request.url).searchParams;
  const values = search.getAll("limit");
  const limit = values.length === 1 ? Number(values[0]) : 100;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 250)
    return json({ error: "invalid_audit_limit" }, 400);

  const clauses: string[] = [];
  const params: unknown[] = [];
  const isManagement = actor.role === "management" || actor.is_owner;
  if (!isManagement) {
    clauses.push("COALESCE(a.department,'') = ?");
    params.push(actor.role === "kids_cashier" ? "kids" : "cafe");
  }

  const department = (search.get("department") || "").trim();
  if (department && department !== "all" && isManagement) {
    clauses.push("a.department = ?");
    params.push(department);
  }
  const action = (search.get("action") || "").trim();
  if (action) {
    clauses.push("a.action ILIKE ?");
    params.push(`%${action}%`);
  }
  const entity = (search.get("entity") || "").trim();
  if (entity) {
    clauses.push("a.entity = ?");
    params.push(entity);
  }
  const entityId = (search.get("entityId") || "").trim();
  if (entityId) {
    clauses.push("a.entity_id = ?");
    params.push(entityId);
  }
  const username = (search.get("username") || "").trim();
  if (username) {
    clauses.push("(COALESCE(a.actor_username,'') ILIKE ? OR COALESCE(u.username,'') ILIKE ? OR COALESCE(u.display_name,'') ILIKE ?)");
    const uLike = `%${username}%`;
    params.push(uLike, uLike, uLike);
  }
  const device = (search.get("device") || "").trim();
  if (device) {
    clauses.push("(COALESCE(a.device_name,'') ILIKE ? OR COALESCE(a.device_id,'') ILIKE ?)");
    const dLike = `%${device}%`;
    params.push(dLike, dLike);
  }
  const resultFilter = (search.get("result") || "").trim();
  if (["success", "failure", "cancelled"].includes(resultFilter)) {
    clauses.push("a.result = ?");
    params.push(resultFilter);
  }
  const from = (search.get("from") || "").trim();
  if (isIsoBusinessDate(from)) {
    clauses.push("a.created_at >= ?");
    params.push(`${from}T00:00:00Z`);
  }
  const to = (search.get("to") || "").trim();
  if (isIsoBusinessDate(to)) {
    clauses.push("a.created_at <= ?");
    params.push(`${to}T23:59:59.999Z`);
  }
  const q = (search.get("q") || "").trim();
  if (q) {
    clauses.push("(a.action ILIKE ? OR a.entity ILIKE ? OR a.entity_id ILIKE ? OR COALESCE(u.display_name,'') ILIKE ? OR COALESCE(a.actor_username,'') ILIKE ?)");
    const qLike = `%${q}%`;
    params.push(qLike, qLike, qLike, qLike, qLike);
  }

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  params.push(limit);

  const entries = await rows(
    `SELECT a.id,a.actor_id,a.action,a.entity,a.entity_id,a.before_json,a.after_json,a.created_at,
            a.department,a.category,a.device_id,a.device_name,a.actor_username,a.actor_role,a.result,a.failure_reason,a.correlation_id,
            u.display_name AS actor_name,u.email AS actor_email
       FROM audit_log a
       LEFT JOIN app_users u ON u.id=a.actor_id
       ${where}
      ORDER BY a.created_at DESC,a.id DESC LIMIT ?`,
    params,
  );
  return json({
    entries: entries.map((row: any) => ({
      id: row.id,
      actorId: row.actor_id,
      actorName: row.actor_name,
      actorUsername: row.actor_username || row.actor_name || null,
      actorRole: row.actor_role || null,
      actorEmail: isManagement ? row.actor_email : null,
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      department: row.department || null,
      category: row.category || "business",
      deviceId: row.device_id || null,
      deviceName: row.device_name || null,
      result: row.result || "success",
      failureReason: row.failure_reason || null,
      correlationId: row.correlation_id || null,
      before: jsonValue(row.before_json, null),
      after: jsonValue(row.after_json, null),
      createdAt: row.created_at,
    })),
  });
}

async function dailyReport(request: Request): Promise<Response> {
  const actor = await requirePermission(request, ["view_financial_reports"]);
  const [config] = await rows("SELECT timezone, currency FROM pricing_config WHERE id=1");
  const timezone = String(config?.timezone || "Africa/Cairo");
  const currency = String(config?.currency || "EGP");
  const search = new URL(request.url).searchParams;
  const today = businessDayWindow(timezone).date;
  const from = search.get("from") || today;
  const to = search.get("to") || from;
  let businessType = search.get("businessType") || "all";
  // Enforce strict department isolation: non-management roles may only view their own division.
  if (actor.role === "kids_cashier") {
    if (businessType === "cafe_order") return json({ error: "department_access_denied" }, 403);
    businessType = "kids_ticket";
  } else if (actor.role === "cafe_cashier") {
    if (businessType === "kids_ticket") return json({ error: "department_access_denied" }, 403);
    businessType = "cafe_order";
  }
  if (!isIsoBusinessDate(from) || !isIsoBusinessDate(to) || from > to) {
    return json(
      {
        error: "invalid_report_dates",
        message:
          "Use valid from/to business dates in YYYY-MM-DD format, with from no later than to.",
      },
      400,
    );
  }
  const requestedDays =
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
  if (requestedDays > 366) {
    return json(
      { error: "report_range_too_large", message: "Report date ranges cannot exceed 366 days." },
      400,
    );
  }
  if (!["all", "kids_ticket", "cafe_order"].includes(businessType)) {
    return json({ error: "invalid_report_division" }, 400);
  }

  const window = businessDateWindow(from, timezone);
  const endWindow = businessDateWindow(to, timezone);
  const start = window.start;
  const end = endWindow.end;
  const divisionFilter = businessType === "all" ? "" : " AND business_type=?";
  const paymentParams = businessType === "all" ? [start, end] : [start, end, businessType];

  const dayCount =
    Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  // When viewing a single day, expand the visual trend chart window to a 7-day rolling series ending on `to`
  const trendExpanded = from === to;
  const trendFrom = trendExpanded
    ? new Date(Date.parse(`${to}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10)
    : from;
  const trendTo = to;
  const trendStart = businessDateWindow(trendFrom, timezone).start;
  const trendEnd = endWindow.end;

  const priorToDate = new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);
  const priorFromDate = new Date(Date.parse(`${from}T00:00:00Z`) - dayCount * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const priorStart = businessDateWindow(priorFromDate, timezone).start;
  const priorEnd = businessDateWindow(priorToDate, timezone).end;

  const [
    payments,
    dailyPayments,
    tickets,
    orders,
    cashMovements,
    inventoryMovements,
    stockRows,
    trendDailyPayments,
    trendDailyKids,
    trendDailyCafeOrders,
    previousPayments,
    activeTickets,
    rangeTickets,
    openOrdersSummary,
    topCafeRaw,
    wasteRaw,
    membershipRows,
    staffRows,
  ] = await Promise.all([
    rows(
      `SELECT business_type, kind, method, currency, SUM(amount_minor) AS total_minor, COUNT(*) AS count
       FROM payments WHERE created_at >= ? AND created_at < ?${divisionFilter}
       GROUP BY business_type, kind, method, currency ORDER BY business_type, kind, method, currency`,
      paymentParams,
    ),
    rows(
      `SELECT to_char(created_at AT TIME ZONE ?, 'YYYY-MM-DD') AS day,business_type,kind,currency,
              SUM(amount_minor) AS total_minor,COUNT(*) AS count
       FROM payments WHERE created_at >= ? AND created_at < ?${divisionFilter}
       GROUP BY day,business_type,kind,currency ORDER BY day,business_type,kind,currency`,
      [timezone, ...paymentParams],
    ),
    businessType === "cafe_order"
      ? Promise.resolve([] as any[])
      : rows(
          "SELECT status, COUNT(*) AS count FROM kids_tickets WHERE started_at >= ? AND started_at < ? GROUP BY status",
          [start, end],
        ),
    businessType === "kids_ticket"
      ? Promise.resolve([] as any[])
      : rows(
          "SELECT status, COUNT(*) AS count FROM cafe_orders WHERE created_at >= ? AND created_at < ? GROUP BY status",
          [start, end],
        ),
    rows(
      `SELECT s.area,m.direction,m.currency,SUM(m.amount_minor) AS total_minor,COUNT(*) AS count
       FROM cash_movements m JOIN shifts s ON s.id=m.shift_id
       WHERE m.created_at >= ? AND m.created_at < ?${businessType === "all" ? "" : " AND s.area=?"}
       GROUP BY s.area,m.direction,m.currency ORDER BY s.area,m.direction,m.currency`,
      businessType === "all"
        ? [start, end]
        : [start, end, businessType === "kids_ticket" ? "kids" : "cafe"],
    ),
    rows(
      `SELECT i.name AS item_name,i.unit,m.movement_type,SUM(m.delta_milli) AS delta_milli,COUNT(*) AS count
       FROM inventory_movements m JOIN inventory_items i ON i.id=m.item_id
       WHERE m.created_at >= ? AND m.created_at < ?
       GROUP BY i.name,i.unit,m.movement_type ORDER BY i.name,m.movement_type`,
      [start, end],
    ),
    rows(
      "SELECT COUNT(*) FILTER (WHERE quantity <= 0) AS out_of_stock, COUNT(*) FILTER (WHERE quantity > 0) AS low_stock, COUNT(*) FILTER (WHERE low_stock_acknowledged_at IS NULL) AS unack_low_stock FROM inventory_items WHERE active=TRUE AND reorder_level IS NOT NULL AND quantity <= reorder_level",
    ),
    rows(
      `SELECT to_char(created_at AT TIME ZONE ?, 'YYYY-MM-DD') AS day,
              business_type,
              SUM(CASE WHEN kind='refund' THEN -amount_minor WHEN kind='payment' THEN amount_minor ELSE 0 END)::bigint AS net_minor
       FROM payments
       WHERE created_at >= ? AND created_at < ? AND kind IN ('payment', 'refund')
       GROUP BY day, business_type
       ORDER BY day`,
      [timezone, trendStart, trendEnd],
    ),
    rows(
      `SELECT to_char(started_at AT TIME ZONE ?, 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS checkins,
              COALESCE(SUM(1 + GREATEST(0, COALESCE(siblings, 0))), 0)::int AS children
       FROM kids_tickets
       WHERE started_at >= ? AND started_at < ? AND status <> 'cancelled'
       GROUP BY day
       ORDER BY day`,
      [timezone, trendStart, trendEnd],
    ),
    rows(
      `SELECT to_char(created_at AT TIME ZONE ?, 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS orders_count
       FROM cafe_orders
       WHERE created_at >= ? AND created_at < ? AND status <> 'cancelled'
       GROUP BY day
       ORDER BY day`,
      [timezone, trendStart, trendEnd],
    ),
    rows(
      `SELECT business_type,kind,currency,SUM(amount_minor) AS total_minor,COUNT(*) AS count
       FROM payments WHERE created_at >= ? AND created_at < ?${divisionFilter}
       GROUP BY business_type,kind,currency ORDER BY kind,currency`,
      businessType === "all" ? [priorStart, priorEnd] : [priorStart, priorEnd, businessType],
    ),
    rows(
      "SELECT siblings, expected_end_at, duration_minutes, total_minor, paid_minor FROM kids_tickets WHERE status='active'",
    ),
    rows(
      "SELECT duration_minutes FROM kids_tickets WHERE started_at >= ? AND started_at < ?",
      [start, end],
    ),
    rows(
      "SELECT COUNT(*) AS count, COALESCE(SUM(total_minor), 0) AS open_revenue_minor FROM cafe_orders WHERE status IN ('open','sent','preparing','ready','served')",
    ),
    rows(
      `SELECT oi.name_snapshot AS name, SUM(oi.quantity)::int AS qty, SUM(oi.line_minor)::bigint AS revenue_minor
       FROM cafe_order_items oi JOIN cafe_orders o ON o.id=oi.order_id
       WHERE o.created_at >= ? AND o.created_at < ? AND o.status IN ('paid','open','sent','preparing','ready','served')
       GROUP BY oi.name_snapshot ORDER BY qty DESC, revenue_minor DESC LIMIT 8`,
      [start, end],
    ),
    rows(
      `SELECT i.name AS item_name, i.unit, ABS(SUM(m.delta_milli)) AS waste_milli
       FROM inventory_movements m JOIN inventory_items i ON i.id=m.item_id
       WHERE m.created_at >= ? AND m.created_at < ? AND m.movement_type IN ('waste','damage') AND m.delta_milli < 0
       GROUP BY i.id, i.name, i.unit ORDER BY waste_milli DESC LIMIT 8`,
      [start, end],
    ),
    rows(
      `SELECT COUNT(*) FILTER (WHERE status='active') AS active_count,
          COUNT(*) FILTER (WHERE status='active' AND expires_at > NOW() AND expires_at <= NOW() + INTERVAL '7 days') AS expiring_soon_count
       FROM memberships`,
    ),
    rows(
      `SELECT (SELECT COUNT(*) FROM app_users WHERE active=TRUE) AS active_staff,
          (SELECT COUNT(*) FROM shifts WHERE status='open') AS open_shifts`,
    ),
  ]);

  const stock = stockRows[0] || {};
  const trendByDay = new Map<
    string,
    {
      day: string;
      kidsCheckins: number;
      kidsChildren: number;
      cafeRevenueMinor: number;
      kidsRevenueMinor: number;
      cafeOrders: number;
    }
  >();
  {
    const startMs = Date.parse(`${trendFrom}T00:00:00Z`);
    const endMs = Date.parse(`${trendTo}T00:00:00Z`);
    for (let ms = startMs; ms <= endMs; ms += 86_400_000) {
      const dayIso = new Date(ms).toISOString().slice(0, 10);
      trendByDay.set(dayIso, {
        day: dayIso,
        kidsCheckins: 0,
        kidsChildren: 0,
        cafeRevenueMinor: 0,
        kidsRevenueMinor: 0,
        cafeOrders: 0,
      });
    }
    for (const row of trendDailyPayments as any[]) {
      const entry = trendByDay.get(String(row.day));
      if (!entry) continue;
      const net = Number(row.net_minor || 0);
      if (row.business_type === "cafe_order") entry.cafeRevenueMinor += net;
      if (row.business_type === "kids_ticket") entry.kidsRevenueMinor += net;
    }
    for (const row of trendDailyKids as any[]) {
      const entry = trendByDay.get(String(row.day));
      if (!entry) continue;
      entry.kidsCheckins = Number(row.checkins || 0);
      entry.kidsChildren = Number(row.children || 0);
    }
    for (const row of trendDailyCafeOrders as any[]) {
      const entry = trendByDay.get(String(row.day));
      if (!entry) continue;
      entry.cafeOrders = Number(row.orders_count || 0);
    }
  }
  const dailyTrends = Array.from(trendByDay.values());
  const kidsOverview = computeKidsLiveMetrics(activeTickets as any[], rangeTickets as any[]);
  const membershipRow = membershipRows[0] || {};
  const staffRow = staffRows[0] || {};

  const paymentResult = payments.map((x: any) => ({
    ...x,
    totalMinor: Number(x.total_minor),
    count: Number(x.count),
  }));
  const previousPaymentResult = previousPayments.map((x: any) => ({
    business_type: x.business_type,
    kind: x.kind,
    currency: x.currency,
    totalMinor: Number(x.total_minor),
    count: Number(x.count),
  }));
  const lowStock = Number(stock.low_stock || 0);
  const outOfStock = Number(stock.out_of_stock || 0);
  const unacknowledgedLowStock = Number(stock.unack_low_stock || 0);
  const topMenuItems = (topCafeRaw as any[]).map((x) => ({
    name: String(x.name),
    quantity: Number(x.qty || 0),
    revenueMinor: Number(x.revenue_minor || 0),
  }));
  const wasteSignals = (wasteRaw as any[]).map((x) => ({
    itemName: String(x.item_name),
    unit: String(x.unit),
    wasteQty: Number(x.waste_milli || 0) / 1000,
  }));
  const cafeOverview = {
    openOrders: Number(openOrdersSummary[0]?.count || 0),
    openRevenueMinor: Number(openOrdersSummary[0]?.open_revenue_minor || 0),
    topItems: topMenuItems,
  };
  const membershipStats = {
    activeCount: Number(membershipRow.active_count || 0),
    expiringSoonCount: Number(membershipRow.expiring_soon_count || 0),
  };
  const staffActivity = {
    activeStaffCount: Number(staffRow.active_staff || 0),
    openShiftsCount: Number(staffRow.open_shifts || 0),
  };

  const netSales = new Map<string, number>();
  for (const payment of paymentResult) {
    const sign = payment.kind === "refund" ? -1 : payment.kind === "payment" ? 1 : 0;
    netSales.set(
      payment.currency,
      (netSales.get(payment.currency) || 0) + sign * payment.totalMinor,
    );
  }

  return json({
    date: from === to ? from : null,
    from,
    to,
    timezone,
    currency,
    businessType,
    payments: paymentResult,
    dailyPayments: dailyPayments.map((x: any) => ({
      day: x.day,
      businessType: x.business_type,
      kind: x.kind,
      currency: x.currency,
      totalMinor: Number(x.total_minor),
      count: Number(x.count),
    })),
    dailyTrends,
    trendRange: { from: trendFrom, to: trendTo, expandedFromSingleDay: trendExpanded },
    previousPayments: previousPaymentResult,
    previousFrom: priorFromDate,
    previousTo: priorToDate,
    tickets: tickets.map((x: any) => ({ status: x.status, count: Number(x.count) })),
    orders: orders.map((x: any) => ({ status: x.status, count: Number(x.count) })),
    cashMovements: cashMovements.map((x: any) => ({
      area: x.area,
      direction: x.direction,
      currency: x.currency,
      totalMinor: Number(x.total_minor),
      count: Number(x.count),
    })),
    inventoryMovements: inventoryMovements.map((x: any) => ({
      itemName: x.item_name,
      unit: x.unit,
      type: x.movement_type,
      delta: Number(x.delta_milli) / 1000,
      count: Number(x.count),
    })),
    inventory: { lowStock, outOfStock, unacknowledgedLowStock },
    netSales: [...netSales].map(([c, totalMinor]) => ({ currency: c, totalMinor })),
    profit: {
      available: false,
      reason:
        "Recorded expenses and a complete cost basis for every sale are not available; net profit is not calculated.",
    },
    kidsOverview,
    cafeOverview,
    topMenuItems,
    wasteSignals,
    membershipStats,
    staffActivity,
    insights: buildBusinessInsights(paymentResult, { lowStock, outOfStock }),
    expandedInsights: buildExpandedInsights({
      payments: paymentResult,
      previousPayments: previousPaymentResult,
      inventory: { lowStock, outOfStock, unacknowledgedLowStock },
      kidsMetrics: kidsOverview,
      cafeMetrics: cafeOverview,
      wasteSignals,
      membershipMetrics: membershipStats,
      staffActivity,
      currency,
    }),
  });
}

async function syncVersion(request: Request): Promise<Response> {
  const actor = await requireUser(request);
  const role = actor.role as Role;
  const isMgmt = role === "management";
  const isCafe = isMgmt || role === "cafe_cashier";
  const isKids = isMgmt || role === "kids_cashier";

  const [snap] = await rows<{
    event_ts: string | null;
    event_id: string | null;
    pricing_ver: number | null;
    charges_ver: number | null;
    msg_ts: string | null;
    approval_ts: string | null;
    table_ver_sum: number | null;
    layout_ver: number | null;
    shift_ts: string | null;
    kids_ver: string | null;
    cafe_ver: string | null;
  }>(
    `SELECT
      (SELECT created_at::text FROM public.event_log ORDER BY created_at DESC LIMIT 1) AS event_ts,
      (SELECT id::text FROM public.event_log ORDER BY created_at DESC LIMIT 1) AS event_id,
      (SELECT version FROM public.pricing_config WHERE id = 1) AS pricing_ver,
      (SELECT cafe_charges_version FROM public.pricing_config WHERE id = 1) AS charges_ver,
      (SELECT MAX(created_at)::text FROM public.team_messages
        WHERE sender_id = ?
           OR recipient_id = ?
           OR (recipient_id IS NULL AND (channel = 'team' OR channel = ? OR ?))) AS msg_ts,
      (SELECT MAX(COALESCE(decided_at, requested_at))::text FROM public.pp_approval_requests
        WHERE ? OR requested_by = ?) AS approval_ts,
      ${isCafe ? "(SELECT COALESCE(SUM(version), 0)::bigint FROM public.cafe_tables)" : "0"} AS table_ver_sum,
      ${isCafe ? "(SELECT layout_version FROM public.cafe_floor_layout_meta WHERE id = 1)" : "0"} AS layout_ver,
      (SELECT MAX(COALESCE(closed_at, opened_at))::text FROM public.shifts
        ${isMgmt ? "" : "WHERE area = ?"}) AS shift_ts,
      ${isKids ? "(SELECT COALESCE(COUNT(*),0)::text || ':' || COALESCE(MAX(updated_at)::text,'') FROM public.kids_tickets)" : "'0'"} AS kids_ver,
      ${isCafe ? "(SELECT COALESCE(COUNT(*),0)::text || ':' || COALESCE(SUM(version),0)::text FROM public.cafe_orders)" : "'0'"} AS cafe_ver`,
    isMgmt
      ? [actor.id, actor.id, "kids", true, true, actor.id]
      : [actor.id, actor.id, role === "kids_cashier" ? "kids" : "cafe", false, false, actor.id, role === "kids_cashier" ? "kids" : "cafe"],
  );

  const cursor = [
    snap?.event_ts ?? "",
    snap?.event_id ?? "",
    snap?.pricing_ver ?? 0,
    snap?.charges_ver ?? 0,
    snap?.msg_ts ?? "",
    snap?.approval_ts ?? "",
    snap?.table_ver_sum ?? 0,
    snap?.layout_ver ?? 0,
    snap?.shift_ts ?? "",
    snap?.kids_ver ?? "0",
    snap?.cafe_ver ?? "0",
  ].join("|");

  return json({
    cursor,
    serverTime: new Date().toISOString(),
    layoutVersion: Number(snap?.layout_ver ?? 1),
    pricingVersion: Number(snap?.pricing_ver ?? 1),
    chargesVersion: Number(snap?.charges_ver ?? 1),
  });
}

export const routes: ApiRoute[] = [
  { method: "GET", pattern: "/api/bootstrap", handler: ({ request }) => bootstrap(request) },
  { method: "GET", pattern: "/api/sync/version", handler: ({ request }) => syncVersion(request) },
  { method: "GET", pattern: "/api/audit", handler: ({ request }) => audit(request) },
  { method: "GET", pattern: "/api/reports/daily", handler: ({ request }) => dailyReport(request) },
];

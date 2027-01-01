import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Baby,
  Banknote,
  Boxes,
  CheckCircle2,
  Clock3,
  Coffee,
  CreditCard,
  FileBarChart2,
  PenLine,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  TrendingUp,
  Users,
  WalletCards,
} from "lucide-react";
import { api, formatMoney, idempotencyKey } from "./api.js";
import { consumePendingAiActions, type AiClientActionPayload } from "./backendAdapter.js";
import { shortcutAssets } from "./assets.js";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  SectionTitle,
  formatDate,
} from "./components.js";
import { ReportsView } from "./OperationalViews.js";
import { computeDateRangePreset, validateDateRange } from "./reporting.js";
import type { ViewProps } from "./types.js";
import { canAccessPage } from "../shared/permissions.js";

type Target =
  | "kids"
  | "cafe"
  | "menu"
  | "pricing"
  | "memberships"
  | "shifts"
  | "inventory"
  | "audit"
  | "team"
  | "messages"
  | "settings";

const quickShortcuts: Array<{
  key: string;
  page: Target;
  icon: any;
  images?: Record<"ar" | "en", string>;
}> = [
  { key: "kids", page: "kids", icon: Baby, images: shortcutAssets.kids },
  { key: "cafe", page: "cafe", icon: Coffee, images: shortcutAssets.cafe },
  { key: "menu", page: "menu", icon: FileBarChart2, images: shortcutAssets.menu },
  { key: "pricing", page: "pricing", icon: WalletCards, images: shortcutAssets.pricing },
  { key: "memberships", page: "memberships", icon: Users, images: shortcutAssets.memberships },
  { key: "shifts", page: "shifts", icon: WalletCards, images: shortcutAssets.shifts },
  { key: "inventory", page: "inventory", icon: Boxes, images: shortcutAssets.inventory },
  { key: "auditLog", page: "audit", icon: PenLine, images: shortcutAssets.audit },
  { key: "team", page: "team", icon: ShieldCheck, images: shortcutAssets.team },
  { key: "settings", page: "settings", icon: RefreshCw, images: shortcutAssets.settings },
];

function useAnimatedNumber(target: number, durationMs = 520): number {
  const [value, setValue] = useState(target);
  const prevRef = useRef(target);
  useEffect(() => {
    const start = prevRef.current;
    const end = target;
    prevRef.current = target;
    if (start === end) return;
    if (
      typeof window === "undefined" ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      setValue(end);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      setValue(Math.round(start + (end - start) * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs]);
  return value;
}

function formatInsightCopy(insight: any, lang: "ar" | "en"): string {
  const v = insight?.values || {};
  const ccy = String(v.currency || "EGP");
  switch (insight?.key) {
    case "divisionRevenue":
      return lang === "ar"
        ? `إجمالي المقبوضات المؤكدة: ${formatMoney(Number(v.totalMinor || 0), ccy, lang)} (منطقة الأطفال ${formatMoney(Number(v.kidsMinor || 0), ccy, lang)} · المقهى ${formatMoney(Number(v.cafeMinor || 0), ccy, lang)}).`
        : `Verified revenue today: ${formatMoney(Number(v.totalMinor || 0), ccy, lang)} (Kids ${formatMoney(Number(v.kidsMinor || 0), ccy, lang)} · Café ${formatMoney(Number(v.cafeMinor || 0), ccy, lang)}).`;
    case "outOfStock":
      return lang === "ar"
        ? `يوجد ${v.count} صنف نفد بالكامل من المخزون ويحتاج توريداً فورياً.`
        : `${v.count} inventory items are completely out of stock and require immediate restocking.`;
    case "lowStock":
      return lang === "ar"
        ? `يوجد ${v.count} صنف دون حد إعادة الطلب ويوصى بمراجعة طلبات الشراء.`
        : `${v.count} inventory items are at or below reorder level; schedule replenishment.`;
    case "revenueUp":
      return lang === "ar"
        ? `ارتفعت الإيرادات بنسبة +${v.deltaPercent}% مقارنة بالفترة السابقة (${formatMoney(Number(v.currentMinor || 0), ccy, lang)} مقابل ${formatMoney(Number(v.previousMinor || 0), ccy, lang)}).`
        : `Revenue increased by +${v.deltaPercent}% vs prior period (${formatMoney(Number(v.currentMinor || 0), ccy, lang)} vs ${formatMoney(Number(v.previousMinor || 0), ccy, lang)}).`;
    case "revenueDown":
      return lang === "ar"
        ? `انخفضت الإيرادات بنسبة ${v.deltaPercent}% مقارنة بالفترة السابقة؛ راجع الإشغال والعروض النشطة.`
        : `Revenue changed by ${v.deltaPercent}% vs prior period; review occupancy and active offers.`;
    case "kidsOccupancy":
      return lang === "ar"
        ? `يتواجد الآن ${v.insideChildren} طفل عبر ${v.activeTickets} تذكرة نشطة (${v.approachingCount} قريبة من الانتهاء، ${v.expiredCount} منتهية، متبقي تحصيل ${formatMoney(Number(v.outstandingMinor || 0), ccy, lang)}).`
        : `${v.insideChildren} children inside across ${v.activeTickets} active tickets (${v.approachingCount} ending soon, ${v.expiredCount} expired, ${formatMoney(Number(v.outstandingMinor || 0), ccy, lang)} outstanding).`;
    case "kidsAvgDuration":
      return lang === "ar"
        ? `متوسط مدة جلسات الأطفال اليوم: ${v.avgMinutes} دقيقة.`
        : `Average Kids session duration today: ${v.avgMinutes} minutes.`;
    case "topCafeItem":
      return lang === "ar"
        ? `الأكثر مبيعاً في المقهى اليوم: ${v.name} (${v.quantity} وحدة بقيمة ${formatMoney(Number(v.revenueMinor || 0), ccy, lang)}).`
        : `Top Café seller today: ${v.name} (${v.quantity} sold for ${formatMoney(Number(v.revenueMinor || 0), ccy, lang)}).`;
    case "wasteAlert":
      return lang === "ar"
        ? `تنبيه هدر مخزني: ${v.itemName} سجل هالكاً/تلفاً بمقدار ${v.wasteQty} ${v.unit} خلال 7 أيام.`
        : `Waste monitor: ${v.itemName} recorded ${v.wasteQty} ${v.unit} in waste/damage over the last 7 days.`;
    case "membershipsExpiringSoon":
      return lang === "ar"
        ? `تنتهي صلاحية ${v.count} عضوية خلال 7 أيام (من أصل ${v.activeCount} عضوية نشطة) — فرصة للتجديد.`
        : `${v.count} memberships expire within 7 days (out of ${v.activeCount} active) — outreach opportunity.`;
    default:
      return lang === "ar"
        ? "لا توجد إشارات تشغيلية إضافية مسجلة حتى الآن."
        : "No additional recorded signals yet for this period.";
  }
}

export function DashboardView(props: ViewProps & { onNavigate: (page: Target) => void }) {
  const { user, data, lang, text, refresh, network, notify, onlineStaff = [], onNavigate } = props;
  const [ackBusyId, setAckBusyId] = useState<string | null>(null);
  const todayIso = data.bootstrap?.businessDate || new Date().toISOString().slice(0, 10);
  const initial7d = useMemo(() => computeDateRangePreset("7d", todayIso), [todayIso]);
  const [period, setPeriod] = useState<"day" | "7d" | "30d" | "custom">("7d");
  const [customFrom, setCustomFrom] = useState<string>(initial7d.from);
  const [customTo, setCustomTo] = useState<string>(initial7d.to);
  const [periodReport, setPeriodReport] = useState<any>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverBarKey, setHoverBarKey] = useState<string | null>(null);

  useEffect(() => {
    const applyRange = (action: AiClientActionPayload) => {
      if (action.type !== "navigate") return;
      if (action.reportFrom || action.reportTo) {
        setPeriod("custom");
        if (action.reportFrom) setCustomFrom(action.reportFrom);
        if (action.reportTo) setCustomTo(action.reportTo);
      }
    };
    const queued = consumePendingAiActions(
      (a) => a.type === "navigate" && Boolean(a.reportFrom || a.reportTo),
    );
    for (const q of queued) applyRange(q);

    const onAiAction = (event: Event) => {
      const detail = (event as CustomEvent<AiClientActionPayload>).detail;
      if (!detail || detail.type !== "navigate") return;
      if (!detail.reportFrom && !detail.reportTo) return;
      applyRange(detail);
    };
    window.addEventListener("pp:ai-action", onAiAction);
    return () => window.removeEventListener("pp:ai-action", onAiAction);
  }, []);

  const visibleShortcuts = useMemo(
    () => quickShortcuts.filter((item) => canAccessPage(user, item.page)),
    [user],
  );

  const summary = data.bootstrap?.dashboardSummary;
  const currency =
    summary?.currency || data.report?.currency || data.bootstrap?.pricing?.currency || "EGP";

  const activeRange = useMemo(() => {
    if (period === "custom") return { from: customFrom, to: customTo };
    if (period === "day") return computeDateRangePreset("today", todayIso);
    return computeDateRangePreset(period, todayIso);
  }, [period, customFrom, customTo, todayIso]);

  useEffect(() => {
    const check = validateDateRange(activeRange.from, activeRange.to);
    if (!check.valid) return;
    let cancelled = false;
    api<any>(
      `/api/public/reports/daily?${new URLSearchParams({ from: activeRange.from, to: activeRange.to })}`,
    )
      .then((res) => {
        if (!cancelled) setPeriodReport(res);
      })
      .catch(() => {
        /* fallback to initial report */
      });
    return () => {
      cancelled = true;
    };
  }, [activeRange.from, activeRange.to, data.report]);

  const activePayments =
    periodReport?.payments || summary?.todayPayments || data.report?.payments || [];
  const todayPayments = summary?.todayPayments || data.report?.payments || [];

  // Strictly separated Cash vs InstaPay vs Visa/Card + Division × Method financial totals
  const financials = useMemo(() => {
    let cashNet = 0;
    let instapayNet = 0;
    let cardNet = 0;
    let otherNet = 0;
    let totalCollected = 0;
    let totalRefunds = 0;
    let kidsNet = 0;
    let cafeNet = 0;
    let kidsCash = 0;
    let kidsInstapay = 0;
    let kidsCardOther = 0;
    let cafeCash = 0;
    let cafeInstapay = 0;
    let cafeVisa = 0;
    let cafeOther = 0;
    let paymentCount = 0;
    for (const row of activePayments) {
      const amt = Number(row.totalMinor || 0);
      const sign = row.kind === "refund" ? -1 : 1;
      const net = sign * amt;
      if (row.kind === "refund") {
        totalRefunds += amt;
      } else {
        totalCollected += amt;
        paymentCount += Number(row.count || 0);
      }
      if (row.method === "cash") cashNet += net;
      else if (row.method === "instapay") instapayNet += net;
      else if (row.method === "card") cardNet += net;
      else otherNet += net;

      const bt = row.business_type || row.businessType;
      if (bt === "kids_ticket") {
        kidsNet += net;
        if (row.method === "cash") kidsCash += net;
        else if (row.method === "instapay") kidsInstapay += net;
        else kidsCardOther += net;
      } else if (bt === "cafe_order") {
        cafeNet += net;
        if (row.method === "cash") cafeCash += net;
        else if (row.method === "instapay") cafeInstapay += net;
        else if (row.method === "card") cafeVisa += net;
        else cafeOther += net;
      }
    }
    return {
      cashNet,
      instapayNet,
      cardNet,
      otherNet,
      totalCollected,
      totalRefunds,
      kidsNet,
      cafeNet,
      kidsCash,
      kidsInstapay,
      kidsCardOther,
      cafeCash,
      cafeInstapay,
      cafeVisa,
      cafeOther,
      paymentCount,
    };
  }, [activePayments]);

  const openShifts = useMemo(
    () => data.shifts.filter((x: any) => x.status === "open"),
    [data.shifts],
  );
  const shiftFinancialTotal = useMemo(() => {
    const cash = openShifts.reduce(
      (s: number, sh: any) => s + Number(sh.expectedMinor ?? sh.expected_minor ?? 0),
      0,
    );
    const instapay = openShifts.reduce(
      (s: number, sh: any) =>
        s + Number(sh.expectedInstapayMinor ?? sh.expected_instapay_minor ?? 0),
      0,
    );
    return { cash, instapay, combined: cash + instapay };
  }, [openShifts]);

  const animCash = useAnimatedNumber(financials.cashNet);
  const animInsta = useAnimatedNumber(financials.instapayNet);
  const animTotal = useAnimatedNumber(financials.totalCollected);
  const animShift = useAnimatedNumber(shiftFinancialTotal.combined);

  const activeTickets = useMemo(
    () => data.tickets.filter((x: any) => x.status === "active"),
    [data.tickets],
  );
  const kidsOverview = summary?.kidsOverview || {
    insideChildren: activeTickets.reduce((s: number, t: any) => s + 1 + Number(t.siblings || 0), 0),
    activeTickets: activeTickets.length,
    approachingCount: 0,
    expiredCount: 0,
    avgDurationMinutes: 0,
    expectedRevenueMinor: activeTickets.reduce(
      (s: number, t: any) => s + Number(t.totalMinor || 0),
      0,
    ),
    collectedActiveMinor: activeTickets.reduce(
      (s: number, t: any) => s + Number(t.paidMinor || 0),
      0,
    ),
    outstandingActiveMinor: activeTickets.reduce(
      (s: number, t: any) => s + Math.max(0, Number(t.totalMinor || 0) - Number(t.paidMinor || 0)),
      0,
    ),
  };

  const openOrders = useMemo(
    () =>
      data.orders.filter((x: any) =>
        ["open", "sent", "preparing", "ready", "served"].includes(x.status),
      ),
    [data.orders],
  );
  const lowStockItems = useMemo(() => {
    const source = data.bootstrap?.lowStockItems || data.inventory;
    return (source || []).filter(
      (item: any) =>
        item.belowReorder ||
        (item.active &&
          item.reorderLevel != null &&
          Number(item.quantity) <= Number(item.reorderLevel)),
    );
  }, [data.bootstrap?.lowStockItems, data.inventory]);

  const dailySeries = useMemo(() => {
    const raw =
      periodReport?.dailyPayments ||
      summary?.recentDailyPayments ||
      data.report?.dailyPayments ||
      [];
    const byDay = new Map<string, { day: string; kids: number; cafe: number; total: number }>();
    for (const row of raw) {
      const day = String(row.day || "");
      if (!day) continue;
      const sign = row.kind === "refund" ? -1 : row.kind === "payment" ? 1 : 0;
      const val = Math.max(0, sign * Number(row.totalMinor || 0));
      const cur = byDay.get(day) || { day, kids: 0, cafe: 0, total: 0 };
      const bt = row.businessType || row.business_type;
      if (bt === "kids_ticket") cur.kids += val;
      else if (bt === "cafe_order") cur.cafe += val;
      cur.total = cur.kids + cur.cafe;
      byDay.set(day, cur);
    }
    const list = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-14);
    const maxVal = Math.max(100, ...list.map((d) => d.total));
    return { list, maxVal };
  }, [periodReport?.dailyPayments, summary?.recentDailyPayments, data.report?.dailyPayments]);

  const topMenuItems = summary?.topMenuItems || data.report?.topMenuItems || [];
  const expandedInsights =
    summary?.expandedInsights || data.report?.expandedInsights || data.report?.insights || [];
  const shortcutBadges = useMemo<
    Partial<Record<Target, { count: number; tone: "info" | "warning" | "danger" | "success" }>>
  >(() => {
    const out: Partial<
      Record<Target, { count: number; tone: "info" | "warning" | "danger" | "success" }>
    > = {};
    if (kidsOverview.insideChildren > 0) {
      out.kids = {
        count: kidsOverview.insideChildren,
        tone: kidsOverview.expiredCount > 0 ? "danger" : "info",
      };
    }
    if (openOrders.length > 0) out.cafe = { count: openOrders.length, tone: "warning" };
    if (openShifts.length > 0) out.shifts = { count: openShifts.length, tone: "success" };
    if (lowStockItems.length > 0) {
      const hasZero = lowStockItems.some((item: any) => Number(item.quantity) <= 0);
      out.inventory = { count: lowStockItems.length, tone: hasZero ? "danger" : "warning" };
    }
    return out;
  }, [
    kidsOverview.insideChildren,
    kidsOverview.expiredCount,
    openOrders.length,
    openShifts.length,
    lowStockItems,
  ]);

  // Donut segments for Cash vs InstaPay vs Card/Other (Ref 7 vibrant ring palette)
  const donutSegments = useMemo(() => {
    const items = [
      {
        key: "cash",
        label: text("cash"),
        value: Math.max(0, financials.cashNet),
        color: "#1C5CFF",
        bg: "rgba(28, 92, 255, 0.14)",
        icon: Banknote,
      },
      {
        key: "instapay",
        label: text("instapay"),
        value: Math.max(0, financials.instapayNet),
        color: "#0EA5E9",
        bg: "rgba(14, 165, 233, 0.14)",
        icon: Smartphone,
      },
      {
        key: "card",
        label: text("card"),
        value: Math.max(0, financials.cardNet + financials.otherNet),
        color: "#10B981",
        bg: "rgba(16, 185, 129, 0.14)",
        icon: CreditCard,
      },
    ];
    const total = items.reduce((s, x) => s + x.value, 0);
    let acc = 0;
    const circumference = 2 * Math.PI * 66;
    const segments = items.map((item) => {
      const ratio = total > 0 ? item.value / total : 0;
      const dash = ratio * circumference;
      const offset = -acc * circumference;
      acc += ratio;
      return { ...item, ratio, pct: Math.round(ratio * 100), dash, offset, circumference };
    });
    const leading = [...segments].sort((a, b) => b.value - a.value)[0] || segments[0];
    return { total, segments, leading };
  }, [financials, text]);

  const acknowledgeAlert = async (itemId: string) => {
    setAckBusyId(itemId);
    try {
      await api(`/api/public/inventory/${itemId}/acknowledge-alert`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({}),
      });
      notify(
        lang === "ar" ? "تم تسجيل مراجعة تنبيه المخزون." : "Low-stock alert acknowledged.",
        "success",
      );
      await refresh();
    } catch (error: any) {
      notify(error?.message || text("error"), "error");
    } finally {
      setAckBusyId(null);
    }
  };

  // Interactive SVG dual-series + combined area chart geometry
  const svgW = 540;
  const svgH = 205;
  const padX = 24;
  const padY = 22;
  const chartPoints = useMemo(() => {
    if (!dailySeries.list.length) return [];
    const spanX = svgW - padX * 2;
    const spanY = svgH - padY * 2;
    return dailySeries.list.map((d, i) => {
      const x =
        dailySeries.list.length === 1
          ? svgW / 2
          : padX + (i / (dailySeries.list.length - 1)) * spanX;
      const y = padY + spanY - (d.total / dailySeries.maxVal) * spanY;
      const yKids = padY + spanY - (d.kids / dailySeries.maxVal) * spanY;
      const yCafe = padY + spanY - (d.cafe / dailySeries.maxVal) * spanY;
      return { ...d, x, y, yKids, yCafe };
    });
  }, [dailySeries]);

  const areaPath = useMemo(() => {
    if (!chartPoints.length) return "";
    const line = chartPoints
      .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(" ");
    const last = chartPoints[chartPoints.length - 1]!;
    const first = chartPoints[0]!;
    return `${line} L ${last.x.toFixed(1)} ${(svgH - padY).toFixed(1)} L ${first.x.toFixed(1)} ${(svgH - padY).toFixed(1)} Z`;
  }, [chartPoints]);

  const linePath = useMemo(
    () =>
      chartPoints
        .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
        .join(" "),
    [chartPoints],
  );

  const kidsLinePath = useMemo(
    () =>
      chartPoints
        .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.yKids.toFixed(1)}`)
        .join(" "),
    [chartPoints],
  );

  const cafeLinePath = useMemo(
    () =>
      chartPoints
        .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.yCafe.toFixed(1)}`)
        .join(" "),
    [chartPoints],
  );

  const positiveDivisionTotal = Math.max(0, financials.kidsNet) + Math.max(0, financials.cafeNet);
  const kidsSharePct =
    positiveDivisionTotal > 0
      ? Math.round((Math.max(0, financials.kidsNet) / positiveDivisionTotal) * 100)
      : 0;
  const cafeSharePct = positiveDivisionTotal > 0 ? 100 - kidsSharePct : 0;

  // Grouped column dataset for Revenue Distribution (Café Cash/InstaPay, Kids Cash/InstaPay, Totals)
  const revenueColumns = useMemo(() => {
    const items = [
      {
        key: "cafe_cash",
        label: lang === "ar" ? "مقهى نقدي" : "Café Cash",
        value: Math.max(0, financials.cafeCash),
        color: "#10B981",
      },
      {
        key: "cafe_instapay",
        label: lang === "ar" ? "مقهى إنستاباي" : "Café InstaPay",
        value: Math.max(0, financials.cafeInstapay),
        color: "#6366F1",
      },
      {
        key: "kids_cash",
        label: lang === "ar" ? "أطفال نقدي" : "Kids Cash",
        value: Math.max(0, financials.kidsCash),
        color: "#1456E8",
      },
      {
        key: "kids_instapay",
        label: lang === "ar" ? "أطفال إنستاباي" : "Kids InstaPay",
        value: Math.max(0, financials.kidsInstapay),
        color: "#0EA5E9",
      },
      {
        key: "total_cafe",
        label: lang === "ar" ? "إجمالي المقهى" : "Total Café",
        value: Math.max(0, financials.cafeNet),
        color: "#059669",
      },
      {
        key: "total_kids",
        label: lang === "ar" ? "إجمالي الأطفال" : "Total Kids",
        value: Math.max(0, financials.kidsNet),
        color: "#1D4ED8",
      },
      {
        key: "combined",
        label: lang === "ar" ? "الإجمالي الكلي" : "Combined",
        value: Math.max(0, financials.totalCollected),
        color: "#F59E0B",
      },
    ];
    const maxVal = Math.max(100, ...items.map((x) => x.value));
    const denom = Math.max(1, financials.totalCollected);
    return items.map((x) => ({
      ...x,
      heightPct: x.value > 0 ? Math.max(8, Math.round((x.value / maxVal) * 100)) : 4,
      sharePct: Math.min(100, Math.round((x.value / denom) * 100)),
    }));
  }, [financials, lang]);

  const cashVsInstapayTotal = Math.max(0, financials.cashNet) + Math.max(0, financials.instapayNet);
  const cashVsInstapayCashPct =
    cashVsInstapayTotal > 0
      ? Math.round((Math.max(0, financials.cashNet) / cashVsInstapayTotal) * 100)
      : 0;
  const cashVsInstapayInstaPct = cashVsInstapayTotal > 0 ? 100 - cashVsInstapayCashPct : 0;

  const paymentStreams = useMemo(() => {
    const base = [
      {
        key: "kids_cash",
        label: lang === "ar" ? "منطقة الأطفال — نقدي (Cash)" : "Kids Area — Cash",
        value: Math.max(0, financials.kidsCash),
        color: "#1456e8",
        icon: Baby,
      },
      {
        key: "kids_instapay",
        label: lang === "ar" ? "منطقة الأطفال — إنستا باي (InstaPay)" : "Kids Area — InstaPay",
        value: Math.max(0, financials.kidsInstapay),
        color: "#0EA5E9",
        icon: Smartphone,
      },
      {
        key: "cafe_cash",
        label: lang === "ar" ? "المقهى — نقدي (Cash)" : "Café — Cash",
        value: Math.max(0, financials.cafeCash),
        color: "#10B981",
        icon: Coffee,
      },
      {
        key: "cafe_instapay",
        label: lang === "ar" ? "المقهى — إنستا باي (InstaPay)" : "Café — InstaPay",
        value: Math.max(0, financials.cafeInstapay),
        color: "#6366F1",
        icon: Smartphone,
      },
      {
        key: "cafe_visa",
        label: lang === "ar" ? "المقهى — فيزا / بطاقة (Visa)" : "Café — Visa (Card)",
        value: Math.max(0, financials.cafeVisa),
        color: "#F59E0B",
        icon: CreditCard,
      },
    ];
    if (financials.kidsCardOther > 0) {
      base.push({
        key: "kids_other",
        label: lang === "ar" ? "منطقة الأطفال — بطاقة / أخرى" : "Kids Area — Card / Other",
        value: financials.kidsCardOther,
        color: "#64748B",
        icon: CreditCard,
      });
    }
    if (financials.cafeOther > 0) {
      base.push({
        key: "cafe_other",
        label: lang === "ar" ? "المقهى — أخرى" : "Café — Other",
        value: financials.cafeOther,
        color: "#94A3B8",
        icon: CreditCard,
      });
    }
    const streamTotal = base.reduce((s, item) => s + item.value, 0);
    return base.map((item) => ({
      ...item,
      pct: streamTotal > 0 ? Math.round((item.value / streamTotal) * 100) : 0,
    }));
  }, [financials, lang]);

  return (
    <div className="view-stack">
      <PageHeader
        title={lang === "ar" ? "مركز قيادة PLAYPAUSE" : "PLAYPAUSE Control Center"}
        subtitle={
          lang === "ar"
            ? `بيانات تشغيلية مباشرة ليوم ${summary?.businessDate || data.report?.date || text("today")} · ${summary?.timezone || data.report?.timezone || "Africa/Cairo"}`
            : `Live operations overview for ${summary?.businessDate || data.report?.date || text("today")} · ${summary?.timezone || data.report?.timezone || "Africa/Cairo"}`
        }
        action={
          <div className="inline-actions dash-period-controls">
            <div
              className="dash-period-tabs"
              role="tablist"
              aria-label={lang === "ar" ? "الفترة الزمنية" : "Time range"}
            >
              <button
                type="button"
                className={`dash-period-btn${period === "day" ? " active" : ""}`}
                onClick={() => setPeriod("day")}
              >
                {lang === "ar" ? "اليوم" : "Today"}
              </button>
              <button
                type="button"
                className={`dash-period-btn${period === "7d" ? " active" : ""}`}
                onClick={() => setPeriod("7d")}
              >
                {lang === "ar" ? "7 أيام" : "7 Days"}
              </button>
              <button
                type="button"
                className={`dash-period-btn${period === "30d" ? " active" : ""}`}
                onClick={() => setPeriod("30d")}
              >
                {lang === "ar" ? "30 يوماً" : "30 Days"}
              </button>
              <button
                type="button"
                className={`dash-period-btn${period === "custom" ? " active" : ""}`}
                onClick={() => {
                  if (period !== "custom") {
                    setCustomFrom(activeRange.from);
                    setCustomTo(activeRange.to);
                    setPeriod("custom");
                  }
                }}
              >
                {lang === "ar" ? "مخصص" : "Custom"}
              </button>
            </div>
            {period === "custom" && (
              <div
                className="dash-custom-range"
                aria-label={lang === "ar" ? "نطاق تاريخ مخصص" : "Custom date range"}
              >
                <input
                  type="date"
                  value={customFrom}
                  max={customTo || undefined}
                  aria-label={lang === "ar" ? "من تاريخ" : "From date"}
                  onChange={(e) => {
                    const nextFrom = e.target.value;
                    setCustomFrom(nextFrom);
                    if (nextFrom && customTo && nextFrom > customTo) setCustomTo(nextFrom);
                  }}
                />
                <span aria-hidden="true">—</span>
                <input
                  type="date"
                  value={customTo}
                  min={customFrom || undefined}
                  aria-label={lang === "ar" ? "إلى تاريخ" : "To date"}
                  onChange={(e) => {
                    const nextTo = e.target.value;
                    setCustomTo(nextTo);
                    if (nextTo && customFrom && nextTo < customFrom) setCustomFrom(nextTo);
                  }}
                />
              </div>
            )}
            <Button kind="quiet" onClick={() => void refresh()}>
              <RefreshCw size={15} />
              {text("refresh")}
            </Button>
          </div>
        }
      />

      {/* Quick Workspace Shortcuts — Top of Dashboard for Immediate Operational Access */}
      <section
        className="dashboard-shortcuts-section pp-fade-up"
        aria-label={lang === "ar" ? "اختصارات العمليات" : "Operational shortcuts"}
      >
        <div className="dashboard-shortcuts-header">
          <h2>{lang === "ar" ? "الوصول السريع للأقسام" : "Quick Workspace Shortcuts"}</h2>
          <small className="subtle-note">
            {lang === "ar"
              ? "انقر مباشرة لفتح مساحة العمل"
              : "Click any icon to jump directly to a workspace"}
          </small>
        </div>
        <div className="quick-shortcuts-direct">
          {visibleShortcuts.map(({ key, page, icon: IconComp, images }) => {
            const badge = shortcutBadges[page];
            return (
              <button
                key={page}
                type="button"
                className="quick-shortcut-tile"
                onClick={() => onNavigate(page)}
              >
                <span className="quick-shortcut-media">
                  {images ? (
                    <img
                      className="quick-shortcut-icon"
                      src={images[lang]}
                      alt={text(key)}
                      width={88}
                      height={88}
                      decoding="async"
                    />
                  ) : (
                    <span
                      className="pp-launcher-tile-icon"
                      style={{ width: 76, height: 76, borderRadius: 22 }}
                    >
                      <IconComp size={30} />
                    </span>
                  )}
                  {badge && (
                    <span className={`quick-shortcut-badge tone-${badge.tone}`} aria-hidden="true">
                      {badge.count > 99 ? "99+" : badge.count}
                    </span>
                  )}
                </span>
                <strong>{text(key)}</strong>
              </button>
            );
          })}
        </div>
      </section>

      {!data.bootstrap?.pricing?.intervalRates?.some(
        (x: any) => x.interval === 1 && x.enabled !== false,
      ) && (
        <Card className="setup-callout">
          <div>
            <b>{lang === "ar" ? "الإعداد الأول مطلوب" : "First-run setup required"}</b>
            <p>
              {lang === "ar"
                ? "أكمل إعداد التسعير وسياسة العملة قبل بيع تذاكر منطقة الأطفال."
                : "Configure Kids Area pricing intervals and currency before selling tickets."}
            </p>
          </div>
          <Button onClick={() => onNavigate("pricing")}>{text("pricing")}</Button>
        </Card>
      )}

      {/* Reference 7 Inspired 3-Column Financial Overview Hero Card */}
      <section
        className="pp-fin-hero-card"
        aria-label={lang === "ar" ? "الملخص المالي المباشر" : "Live Financial Summary"}
      >
        {/* Left: Primary Balance + Cash/InstaPay Paired Sub-Metrics + Quick Action 3D Buttons */}
        <div className="pp-fin-hero-left">
          <div>
            <span className="pp-fin-eyebrow">{text("totalCollectedRevenue")}</span>
            <div className="pp-fin-balance">{formatMoney(animTotal, currency, lang)}</div>
            <div className="pp-fin-sub">
              {financials.paymentCount} {text("payments")} · {currency}
              {financials.totalRefunds > 0
                ? ` · ${lang === "ar" ? "المسترد" : "Refunds"}: ${formatMoney(financials.totalRefunds, currency, lang)}`
                : ""}
            </div>
          </div>

          <div className="pp-fin-mini-pair">
            <div className="pp-fin-mini-item">
              <span className="pp-fin-mini-icon is-in">
                <ArrowDownLeft size={17} />
              </span>
              <div>
                <strong>{formatMoney(animCash, currency, lang)}</strong>
                <small>{text("cashRevenue")}</small>
              </div>
            </div>
            <div className="pp-fin-mini-item">
              <span className="pp-fin-mini-icon is-out">
                <ArrowUpRight size={17} />
              </span>
              <div>
                <strong>{formatMoney(animInsta, currency, lang)}</strong>
                <small>{text("instapayRevenue")}</small>
              </div>
            </div>
          </div>

          <div className="pp-fin-actions">
            <Button kind="primary" onClick={() => onNavigate("kids")}>
              <Baby size={16} />
              {text("kids")}
            </Button>
            <Button kind="secondary" onClick={() => onNavigate("cafe")}>
              <Coffee size={16} />
              {text("cafe")}
            </Button>
          </div>
        </div>

        {/* Center: Clean Multi-Segment Circular Donut Ring with Prominent Leading Share */}
        <div className="pp-fin-donut-center">
          <div className="pp-fin-donut-wrap">
            <svg
              width="176"
              height="176"
              viewBox="0 0 164 164"
              role="img"
              aria-label={text("paymentSplit")}
            >
              <circle
                cx="82"
                cy="82"
                r="66"
                fill="none"
                stroke="var(--pp-bg-well)"
                strokeWidth="14"
              />
              {donutSegments.segments.map((seg) =>
                seg.value > 0 ? (
                  <circle
                    key={seg.key}
                    cx="82"
                    cy="82"
                    r="66"
                    fill="none"
                    stroke={seg.color}
                    strokeWidth="14"
                    strokeLinecap="round"
                    strokeDasharray={`${Math.max(4, seg.dash - 4)} ${seg.circumference - Math.max(4, seg.dash - 4)}`}
                    strokeDashoffset={seg.offset}
                    transform="rotate(-90 82 82)"
                  />
                ) : null,
              )}
            </svg>
            <div className="pp-fin-donut-label">
              <strong>
                {donutSegments.total > 0 ? `${donutSegments.leading?.pct ?? 0}%` : "0%"}
              </strong>
              <span>
                {donutSegments.total > 0 ? donutSegments.leading?.label : text("paymentSplit")}
              </span>
            </div>
          </div>
        </div>

        {/* Right: Structured Breakdown Rows (Cash, InstaPay, Card/Other, Current Shift) */}
        <div className="pp-fin-breakdown-list">
          {donutSegments.segments.map((seg) => {
            const SegIcon = seg.icon;
            return (
              <div key={seg.key} className="pp-fin-breakdown-row">
                <div className="pp-fin-breakdown-left">
                  <span
                    className="pp-fin-dot-badge"
                    style={{ background: seg.bg, color: seg.color }}
                  >
                    <SegIcon size={16} />
                  </span>
                  <div>
                    <strong>{seg.label}</strong>
                    <small>{lang === "ar" ? "نسبة من الإجمالي" : "Share of total"}</small>
                  </div>
                </div>
                <div className="pp-fin-breakdown-right">
                  <strong>{formatMoney(seg.value, currency, lang)}</strong>
                  <small style={{ color: seg.color }}>{seg.pct}%</small>
                </div>
              </div>
            );
          })}
          <div className="pp-fin-breakdown-row">
            <div className="pp-fin-breakdown-left">
              <span
                className="pp-fin-dot-badge"
                style={{ background: "rgba(245, 158, 11, 0.15)", color: "#D97706" }}
              >
                <WalletCards size={16} />
              </span>
              <div>
                <strong>{text("currentShiftSummary")}</strong>
                <small>
                  {openShifts.length} {lang === "ar" ? "وردية مفتوحة" : "open shifts"}
                </small>
              </div>
            </div>
            <div className="pp-fin-breakdown-right">
              <strong>{formatMoney(animShift, currency, lang)}</strong>
              <small style={{ color: "var(--muted)" }}>
                {lang === "ar" ? "المتوقع بالدرج" : "Expected"}
              </small>
            </div>
          </div>
        </div>
      </section>

      {/* Vibrant 3D Vertical Summary Cards Grid (Reference 7 Cards → Live PLAYPAUSE Operations) */}
      <section
        className="pp-fin-cards-grid"
        aria-label={lang === "ar" ? "مؤشرات التشغيل السريعة" : "Live Operational Metrics"}
      >
        <button
          type="button"
          className="pp-fin-v-card tone-royal"
          style={{ animationDelay: "0ms" }}
          onClick={() => onNavigate("kids")}
        >
          <span className="pp-fin-v-icon">
            <Baby size={19} />
          </span>
          <div className="pp-fin-v-meta">
            <small>{lang === "ar" ? "جلسات الأطفال النشطة" : "Active Kids Sessions"}</small>
            <strong>{kidsOverview.insideChildren}</strong>
            <span>
              {kidsOverview.activeTickets} {lang === "ar" ? "تذكرة نشطة الآن" : "active tickets"}
            </span>
          </div>
        </button>

        <button
          type="button"
          className={`pp-fin-v-card ${kidsOverview.expiredCount > 0 ? "tone-crimson" : "tone-amber"}`}
          style={{ animationDelay: "45ms" }}
          onClick={() => onNavigate("kids")}
        >
          <span className="pp-fin-v-icon">
            <Clock3 size={19} />
          </span>
          <div className="pp-fin-v-meta">
            <small>{lang === "ar" ? "تذاكر منتهية / متأخرة" : "Expired / Overtime"}</small>
            <strong>{kidsOverview.expiredCount}</strong>
            <span>
              {kidsOverview.approachingCount}{" "}
              {lang === "ar" ? "قريبة الانتهاء (<30 د)" : "ending soon (<30m)"}
            </span>
          </div>
        </button>

        <button
          type="button"
          className="pp-fin-v-card tone-sky"
          style={{ animationDelay: "90ms" }}
          onClick={() => onNavigate("kids")}
        >
          <span className="pp-fin-v-icon">
            <TrendingUp size={19} />
          </span>
          <div className="pp-fin-v-meta">
            <small>{lang === "ar" ? "إيرادات منطقة الأطفال" : "Kids Area Revenue"}</small>
            <strong>{formatMoney(financials.kidsNet, currency, lang)}</strong>
            <span>
              {kidsSharePct}% {lang === "ar" ? "من الإجمالي" : "of total revenue"}
            </span>
          </div>
        </button>

        <button
          type="button"
          className="pp-fin-v-card tone-emerald"
          style={{ animationDelay: "135ms" }}
          onClick={() => onNavigate("cafe")}
        >
          <span className="pp-fin-v-icon">
            <Coffee size={19} />
          </span>
          <div className="pp-fin-v-meta">
            <small>{lang === "ar" ? "إيرادات المقهى" : "Café POS Revenue"}</small>
            <strong>{formatMoney(financials.cafeNet, currency, lang)}</strong>
            <span>
              {openOrders.length} {lang === "ar" ? "فاتورة مفتوحة" : "open invoices"}
            </span>
          </div>
        </button>

        <button
          type="button"
          className="pp-fin-v-card tone-amber"
          style={{ animationDelay: "180ms" }}
          onClick={() => onNavigate("shifts")}
        >
          <span className="pp-fin-v-icon">
            <ReceiptText size={19} />
          </span>
          <div className="pp-fin-v-meta">
            <small>{lang === "ar" ? "إجمالي معاملات الفترة" : "Period Transactions"}</small>
            <strong>{financials.paymentCount}</strong>
            <span>
              {todayPayments.reduce((s: number, x: any) => s + Number(x.count || 0), 0)}{" "}
              {lang === "ar" ? "عملية اليوم" : "recorded today"}
            </span>
          </div>
        </button>

        <button
          type="button"
          className="pp-fin-v-card tone-indigo"
          style={{ animationDelay: "225ms" }}
          onClick={() => onNavigate("shifts")}
        >
          <span className="pp-fin-v-icon">
            <WalletCards size={19} />
          </span>
          <div className="pp-fin-v-meta">
            <small>{lang === "ar" ? "أداء الوردية الحالية" : "Current Shift"}</small>
            <strong>{formatMoney(animShift, currency, lang)}</strong>
            <span>
              {openShifts.length} {lang === "ar" ? "وردية نشطة" : "active shifts"}
            </span>
          </div>
        </button>
      </section>

      {/* Interactive Revenue Distribution Column Chart (All Division × Method Streams) */}
      <section
        className="dash-chart-card pp-fade-up"
        aria-label={
          lang === "ar"
            ? "توزيع الإيرادات حسب القسم وطريقة الدفع"
            : "Revenue Distribution by Division and Payment Method"
        }
      >
        <SectionTitle
          extra={
            <div className="inline-actions">
              <Badge kind="info">{formatMoney(financials.totalCollected, currency, lang)}</Badge>
              <Badge kind="success">
                {cashVsInstapayCashPct}% {text("cash")} · {cashVsInstapayInstaPct}%{" "}
                {text("instapay")}
              </Badge>
            </div>
          }
        >
          <TrendingUp size={17} />
          {lang === "ar"
            ? "توزيع الإيرادات والتحليل المالي المباشر"
            : "Revenue Distribution & Live Financial Breakdown"}
        </SectionTitle>
        <div className="dash-columns-stage" role="list">
          {revenueColumns.map((col, idx) => {
            const hovered = hoverBarKey === col.key;
            return (
              <div
                key={col.key}
                role="listitem"
                className={`dash-column-item${hovered ? " is-hovered" : ""}`}
                onMouseEnter={() => setHoverBarKey(col.key)}
                onMouseLeave={() => setHoverBarKey(null)}
                style={{ animationDelay: `${idx * 45}ms` }}
              >
                <span className="dash-column-value">{formatMoney(col.value, currency, lang)}</span>
                <div className="dash-column-track">
                  <div
                    className="dash-column-fill"
                    style={{
                      height: `${col.heightPct}%`,
                      background: `linear-gradient(180deg, ${col.color}, ${col.color}cc)`,
                    }}
                  />
                </div>
                <strong className="dash-column-label">{col.label}</strong>
                <small className="dash-column-pct">{col.sharePct}%</small>
              </div>
            );
          })}
        </div>
      </section>

      {/* Interactive Dual-Series Revenue Trend + Payment Split Analytics */}
      <div className="dash-chart-grid pp-fade-up">
        <div className="dash-chart-card">
          <SectionTitle
            extra={
              <div className="inline-actions">
                <span className="dash-series-key">
                  <i style={{ background: "#165DFF" }} />
                  {text("total")}
                </span>
                <span className="dash-series-key">
                  <i style={{ background: "#0EA5E9" }} />
                  {text("kids")}
                </span>
                <span className="dash-series-key">
                  <i style={{ background: "#10B981" }} />
                  {text("cafe")}
                </span>
                <Badge kind="info">
                  {period === "day"
                    ? lang === "ar"
                      ? "اليوم"
                      : "Today"
                    : period === "7d"
                      ? lang === "ar"
                        ? "7 أيام"
                        : "7D"
                      : period === "30d"
                        ? lang === "ar"
                          ? "30 يوماً"
                          : "30D"
                        : `${activeRange.from} — ${activeRange.to}`}
                </Badge>
              </div>
            }
          >
            <TrendingUp size={17} />
            {text("revenueOverTime")}
          </SectionTitle>
          {chartPoints.length === 0 ? (
            <EmptyState
              title={
                lang === "ar"
                  ? "لا توجد مقبوضات مسجلة في هذه الفترة"
                  : "No revenue recorded in this period"
              }
              detail={
                lang === "ar"
                  ? "يظهر منحنى الإيرادات تلقائياً فور تسجيل المدفوعات في منطقة الأطفال أو المقهى."
                  : "Revenue curve populates automatically from persisted Kids Area and Café payments."
              }
            />
          ) : (
            <div className="dash-svg-wrap">
              <svg
                className="dash-svg-chart"
                viewBox={`0 0 ${svgW} ${svgH}`}
                role="img"
                aria-label={text("revenueOverTime")}
              >
                <defs>
                  <linearGradient id="dash-blue-area" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#165DFF" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#5B9BFF" stopOpacity="0.02" />
                  </linearGradient>
                </defs>
                {[0.25, 0.5, 0.75, 1].map((frac) => {
                  const y = padY + (svgH - padY * 2) * (1 - frac);
                  return (
                    <line
                      key={frac}
                      x1={padX}
                      x2={svgW - padX}
                      y1={y}
                      y2={y}
                      stroke="var(--border)"
                      strokeDasharray="4 4"
                      strokeWidth="1"
                    />
                  );
                })}
                {areaPath && (
                  <path className="dash-svg-area-anim" d={areaPath} fill="url(#dash-blue-area)" />
                )}
                {kidsLinePath && (
                  <path
                    className="dash-svg-line-anim"
                    d={kidsLinePath}
                    fill="none"
                    stroke="#0EA5E9"
                    strokeWidth="2.2"
                    strokeDasharray="5 3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {cafeLinePath && (
                  <path
                    className="dash-svg-line-anim"
                    d={cafeLinePath}
                    fill="none"
                    stroke="#10B981"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {linePath && (
                  <path
                    className="dash-svg-line-anim"
                    d={linePath}
                    fill="none"
                    stroke="#165DFF"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
                {chartPoints.map((pt, idx) => (
                  <g
                    key={pt.day}
                    onMouseEnter={() => setHoverIdx(idx)}
                    onMouseLeave={() => setHoverIdx(null)}
                    style={{ cursor: "pointer" }}
                  >
                    {hoverIdx === idx && (
                      <line
                        x1={pt.x}
                        x2={pt.x}
                        y1={padY}
                        y2={svgH - padY}
                        stroke="#165DFF"
                        strokeOpacity="0.28"
                        strokeWidth="1.5"
                      />
                    )}
                    <circle
                      cx={pt.x}
                      cy={pt.yKids}
                      r={hoverIdx === idx ? 4.8 : 3}
                      fill="#FFFFFF"
                      stroke="#0EA5E9"
                      strokeWidth="2"
                    />
                    <circle
                      cx={pt.x}
                      cy={pt.yCafe}
                      r={hoverIdx === idx ? 4.8 : 3}
                      fill="#FFFFFF"
                      stroke="#10B981"
                      strokeWidth="2"
                    />
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={hoverIdx === idx ? 6.5 : 4.2}
                      fill="#FFFFFF"
                      stroke="#165DFF"
                      strokeWidth="2.8"
                    />
                    <text
                      x={pt.x}
                      y={svgH - 4}
                      textAnchor="middle"
                      fill="var(--muted)"
                      fontSize="10"
                      fontWeight="700"
                    >
                      {pt.day.slice(5)}
                    </text>
                  </g>
                ))}
              </svg>
              {hoverIdx !== null && chartPoints[hoverIdx] ? (
                <div className="dash-chart-tooltip-bar">
                  <strong>{chartPoints[hoverIdx]!.day}</strong>
                  <span>
                    {text("total")}:{" "}
                    <b>{formatMoney(chartPoints[hoverIdx]!.total, currency, lang)}</b>
                  </span>
                  <span style={{ color: "#0EA5E9" }}>
                    {text("kids")}:{" "}
                    <b>{formatMoney(chartPoints[hoverIdx]!.kids, currency, lang)}</b>
                  </span>
                  <span style={{ color: "#10B981" }}>
                    {text("cafe")}:{" "}
                    <b>{formatMoney(chartPoints[hoverIdx]!.cafe, currency, lang)}</b>
                  </span>
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div className="dash-chart-card">
          <SectionTitle extra={<Badge kind="info">{currency}</Badge>}>
            <CreditCard size={17} />
            {text("paymentSplit")}
          </SectionTitle>
          {donutSegments.total === 0 ? (
            <EmptyState
              title={lang === "ar" ? "لا توجد مدفوعات بعد" : "No payments yet"}
              detail={
                lang === "ar"
                  ? "يظهر توزيع النقدي وإنستا باي والبطاقة فور أول عملية دفع."
                  : "Cash, InstaPay and card breakdown appears as soon as payments are recorded."
              }
            />
          ) : (
            <div className="dash-donut-row">
              <svg
                width="146"
                height="146"
                viewBox="0 0 140 140"
                role="img"
                aria-label={text("paymentSplit")}
              >
                <circle
                  cx="70"
                  cy="70"
                  r="52"
                  fill="none"
                  stroke="var(--pp-bg-well)"
                  strokeWidth="18"
                />
                {donutSegments.segments.map((seg) =>
                  seg.value > 0 ? (
                    <circle
                      key={seg.key}
                      cx="70"
                      cy="70"
                      r="52"
                      fill="none"
                      stroke={seg.color}
                      strokeWidth="18"
                      strokeDasharray={`${seg.dash} ${seg.circumference - seg.dash}`}
                      strokeDashoffset={seg.offset}
                      transform="rotate(-90 70 70)"
                    />
                  ) : null,
                )}
                <text
                  x="70"
                  y="66"
                  textAnchor="middle"
                  fill="var(--foreground)"
                  fontSize="13"
                  fontWeight="900"
                >
                  {formatMoney(donutSegments.total, currency, lang)}
                </text>
                <text
                  x="70"
                  y="83"
                  textAnchor="middle"
                  fill="var(--muted)"
                  fontSize="10"
                  fontWeight="700"
                >
                  {text("total")}
                </text>
              </svg>
              <div className="dash-legend-list">
                {donutSegments.segments.map((seg) => (
                  <div key={seg.key} className="dash-legend-item">
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                      <i className="dash-legend-dot" style={{ background: seg.color }} />
                      {seg.label} ({seg.pct}%)
                    </span>
                    <strong>{formatMoney(seg.value, currency, lang)}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Detailed 5-Stream Payment Breakdown (Kids Cash/InstaPay · Café Cash/InstaPay/Visa) */}
          <div
            className="dash-payment-streams"
            aria-label={
              lang === "ar"
                ? "تفصيل المدفوعات حسب القسم وطريقة الدفع"
                : "Payment breakdown by division and method"
            }
          >
            {paymentStreams.map((stream) => {
              const StreamIcon = stream.icon;
              return (
                <div key={stream.key} className="dash-stream-row">
                  <span className="dash-stream-label">
                    <span className="dash-stream-dot" style={{ background: stream.color }} />
                    <StreamIcon size={13} style={{ color: stream.color, flexShrink: 0 }} />
                    <span>{stream.label}</span>
                  </span>
                  <div className="dash-stream-bar-track">
                    <span
                      className="dash-stream-bar-fill"
                      style={{ width: `${stream.pct}%`, background: stream.color }}
                    />
                  </div>
                  <span className="dash-stream-val">
                    <strong>{formatMoney(stream.value, currency, lang)}</strong>
                    <small>{stream.pct}%</small>
                  </span>
                </div>
              );
            })}
          </div>

          {/* Cash vs InstaPay & Kids vs Café Side-by-Side Comparison */}
          <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
            <div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: "0.77rem",
                  fontWeight: 800,
                  marginBottom: 5,
                }}
              >
                <span>
                  {text("cash")}: {formatMoney(Math.max(0, financials.cashNet), currency, lang)} (
                  {cashVsInstapayCashPct}%)
                </span>
                <span>
                  {text("instapay")}:{" "}
                  {formatMoney(Math.max(0, financials.instapayNet), currency, lang)} (
                  {cashVsInstapayInstaPct}%)
                </span>
              </div>
              <div className="dash-stream-bar-track" style={{ height: 9, display: "flex" }}>
                <span
                  style={{
                    width: `${cashVsInstapayCashPct}%`,
                    background: "#1456e8",
                    transition: "width 0.35s ease",
                  }}
                />
                <span
                  style={{
                    width: `${cashVsInstapayInstaPct}%`,
                    background: "#0EA5E9",
                    transition: "width 0.35s ease",
                  }}
                />
              </div>
            </div>

            <div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: "0.77rem",
                  fontWeight: 800,
                  marginBottom: 5,
                }}
              >
                <span>
                  {text("kids")}: {formatMoney(Math.max(0, financials.kidsNet), currency, lang)} (
                  {kidsSharePct}%)
                </span>
                <span>
                  {text("cafe")}: {formatMoney(Math.max(0, financials.cafeNet), currency, lang)} (
                  {cafeSharePct}%)
                </span>
              </div>
              <div className="dash-stream-bar-track" style={{ height: 9, display: "flex" }}>
                <span
                  style={{
                    width: `${kidsSharePct}%`,
                    background: "#10B981",
                    transition: "width 0.35s ease",
                  }}
                />
                <span
                  style={{
                    width: `${cafeSharePct}%`,
                    background: "#6366F1",
                    transition: "width 0.35s ease",
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live Kids Session Overview & Café Live / Top Items */}
      <div className="dashboard-grid">
        <Card>
          <SectionTitle
            extra={
              <Button kind="secondary" onClick={() => onNavigate("kids")}>
                {text("kids")}
              </Button>
            }
          >
            {lang === "ar" ? "نظرة مباشرة على منطقة الأطفال" : "Live Kids Area Session Overview"}
          </SectionTitle>
          <div
            className="session-insights"
            style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}
          >
            <div className="session-insight">
              <small>{lang === "ar" ? "أطفال داخل المنطقة الآن" : "Children Inside Now"}</small>
              <strong>
                {kidsOverview.insideChildren} ({kidsOverview.activeTickets})
              </strong>
            </div>
            <div className="session-insight">
              <small>{lang === "ar" ? "المحصل / المتبقي" : "Collected / Outstanding"}</small>
              <strong>
                {formatMoney(kidsOverview.collectedActiveMinor, currency, lang)}
                <span> / {formatMoney(kidsOverview.outstandingActiveMinor, currency, lang)}</span>
              </strong>
            </div>
            <div className="session-insight">
              <small>{lang === "ar" ? "قريبة من الانتهاء (<30 د)" : "Ending Soon (<30m)"}</small>
              <strong style={{ color: "var(--warning)" }}>{kidsOverview.approachingCount}</strong>
            </div>
            <div className="session-insight session-insight-overdue">
              <small>{lang === "ar" ? "تذاكر منتهية / متأخرة" : "Expired / Overtime"}</small>
              <strong>{kidsOverview.expiredCount}</strong>
            </div>
          </div>
        </Card>

        <Card>
          <SectionTitle
            extra={
              <Button kind="secondary" onClick={() => onNavigate("cafe")}>
                {text("cafe")}
              </Button>
            }
          >
            {lang === "ar"
              ? "نشاط المقهى والأصناف الأكثر مبيعاً"
              : "Café Live Activity & Top Sellers"}
          </SectionTitle>
          <p className="subtle-note" style={{ marginTop: 0, marginBottom: 10 }}>
            {lang === "ar"
              ? `فواتير مفتوحة الآن: ${openOrders.length} · مقبوضات اليوم: ${todayPayments.reduce((s: number, x: any) => s + Number(x.count || 0), 0)} عملية`
              : `Open invoices now: ${openOrders.length} · Payments today: ${todayPayments.reduce((s: number, x: any) => s + Number(x.count || 0), 0)}`}
          </p>
          {topMenuItems.length === 0 ? (
            <EmptyState
              title={
                lang === "ar" ? "لا توجد مبيعات مقهى مسجلة اليوم" : "No Café items sold yet today"
              }
              detail={
                lang === "ar"
                  ? "أضف فواتير من شاشة المقهى لتظهر الأصناف الأعلى طلباً هنا."
                  : "Top-selling beverages and food items appear here automatically."
              }
            />
          ) : (
            <div className="payment-breakdown">
              {topMenuItems.map((item: any) => (
                <div key={item.name} className="payment-row">
                  <span className="payment-kind">
                    <Coffee size={15} />
                  </span>
                  <span>
                    <b>{item.name}</b>
                    <small>
                      {item.quantity} {lang === "ar" ? "قطعة" : "sold"}
                    </small>
                  </span>
                  <strong>{formatMoney(Number(item.revenueMinor || 0), currency, lang)}</strong>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Employee Activity, Online Staff, Open Shifts & Low-Stock Alerts */}
      <div className="dashboard-grid">
        <Card>
          <SectionTitle
            extra={
              <Badge
                kind={
                  network === "online" ? "success" : network === "offline" ? "danger" : "warning"
                }
              >
                {text(network)}
              </Badge>
            }
          >
            <Activity size={17} />
            {text("employeeActivity")} · {text("shifts")}
          </SectionTitle>
          <div className="online-staff-list" style={{ marginBottom: 14 }}>
            {(onlineStaff.length ? onlineStaff : []).map((member) => (
              <span key={member.userId} className="online-staff-pill">
                <span className="presence-dot-live" />
                <b>{member.name}</b>
                <small>{text(member.role)}</small>
              </span>
            ))}
            {onlineStaff.length === 0 && (
              <small className="subtle-note">
                {lang === "ar" ? "جاري مزامنة حضور الموظفين…" : "Syncing staff presence…"}
              </small>
            )}
          </div>
          {openShifts.length === 0 ? (
            <EmptyState
              title={lang === "ar" ? "لا توجد وردية مفتوحة" : "No open shifts"}
              detail={
                lang === "ar"
                  ? "افتح وردية الأطفال أو المقهى قبل تسجيل المقبوضات."
                  : "Open a Kids or Café shift before recording payments."
              }
            />
          ) : (
            <div className="shift-summary">
              {openShifts.map((shift: any) => (
                <button
                  key={shift.id}
                  type="button"
                  className="shift-summary-row"
                  onClick={() => onNavigate("shifts")}
                >
                  <span className="shift-area-icon">
                    {shift.area === "kids" ? <Baby size={17} /> : <Coffee size={17} />}
                  </span>
                  <span>
                    <b>{shift.area === "kids" ? text("kids") : text("cafe")}</b>
                    <small>
                      {shift.openedByUsername || shift.openedByName
                        ? `${lang === "ar" ? "فُتحت بواسطة" : "Opened by"}: ${shift.openedByUsername || shift.openedByName} · `
                        : ""}
                      {formatDate(shift.openedAt || shift.opened_at, lang)} · {shift.currency}
                    </small>
                  </span>
                  <strong>
                    {formatMoney(
                      Number(shift.expectedMinor ?? shift.expected_minor ?? 0),
                      shift.currency,
                      lang,
                    )}
                  </strong>
                  <Badge kind="success">{text("open")}</Badge>
                </button>
              ))}
            </div>
          )}
          {(data.audit || []).length > 0 && (
            <div style={{ marginTop: 12, display: "grid", gap: 6 }}>
              <small className="subtle-note" style={{ fontWeight: 800 }}>
                {lang === "ar" ? "آخر نشاطات الفريق المسجلة" : "Recent recorded staff actions"}
              </small>
              {(data.audit || []).slice(0, 4).map((entry: any) => (
                <div
                  key={entry.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 8,
                    fontSize: "0.78rem",
                  }}
                >
                  <span>
                    <b>{entry.actorName || entry.actorEmail}</b> · {entry.action}
                  </span>
                  <small className="subtle-note">{formatDate(entry.createdAt, lang)}</small>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <SectionTitle
            extra={
              <Button kind="quiet" onClick={() => onNavigate("inventory")}>
                {text("inventory")}
              </Button>
            }
          >
            {lang === "ar" ? "تنبيهات انخفاض المخزون والمراقبة" : "Persistent Low-Stock Alerts"}
          </SectionTitle>
          {lowStockItems.length === 0 ? (
            <EmptyState
              title={lang === "ar" ? "كل مستويات المخزون آمنة" : "All stock levels are healthy"}
              detail={
                lang === "ar"
                  ? "لا توجد أصناف تحت حد إعادة الطلب حالياً."
                  : "No active inventory items are currently at or below reorder threshold."
              }
            />
          ) : (
            <div className="payment-breakdown">
              {lowStockItems.slice(0, 6).map((item: any) => {
                const isZero = Number(item.quantity) <= 0;
                return (
                  <div key={item.id} className={`low-stock-alert-row ${isZero ? "critical" : ""}`}>
                    <div style={{ display: "grid", gap: 2 }}>
                      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <AlertTriangle size={15} />
                        <b>{item.name}</b>
                        {item.alertUnacknowledged && (
                          <Badge kind={isZero ? "danger" : "warning"}>
                            {lang === "ar" ? "جديد" : "New"}
                          </Badge>
                        )}
                      </span>
                      <small className="subtle-note">
                        {lang === "ar"
                          ? `الرصيد: ${item.quantity} ${item.unit} (المتاح ${item.available ?? item.quantity}) · الحد: ${item.reorderLevel}`
                          : `On hand: ${item.quantity} ${item.unit} (Avail ${item.available ?? item.quantity}) · Reorder: ${item.reorderLevel}`}
                      </small>
                    </div>
                    <div className="inline-actions">
                      {item.alertUnacknowledged ? (
                        <Button
                          kind="secondary"
                          loading={ackBusyId === item.id}
                          onClick={() => void acknowledgeAlert(item.id)}
                        >
                          <CheckCircle2 size={14} />
                          {text("acknowledgeAlert")}
                        </Button>
                      ) : (
                        <Badge kind="neutral">{lang === "ar" ? "تمت المراجعة" : "Acked"}</Badge>
                      )}
                      <Button kind="quiet" onClick={() => onNavigate("inventory")}>
                        {text("inventory")}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* Expanded AI Business Insights */}
      <Card>
        <SectionTitle
          extra={
            <Badge kind="info">
              <Sparkles size={13} />{" "}
              {lang === "ar" ? "تحليلات ذكية مبنية على بيانات حقيقية" : "Evidence-Based Insights"}
            </Badge>
          }
        >
          {lang === "ar"
            ? "رؤى الأعمال والتوصيات التشغيلية"
            : "AI Business Insights & Recommendations"}
        </SectionTitle>
        <div className="dashboard-grid">
          {(expandedInsights as any[]).map((insight, idx) => {
            const ep =
              insight.epistemicType ||
              (insight.kind === "recommendation" ? "recommendation" : "verified_record");
            const badgeKind =
              ep === "recommendation" ? "warning" : ep === "calculated_metric" ? "info" : "success";
            const badgeLabel =
              ep === "recommendation"
                ? text("recommendation")
                : ep === "calculated_metric"
                  ? text("calculatedMetric")
                  : text("verifiedRecord");
            return (
              <div key={`${insight.key}-${idx}`} className="insight-card">
                <div className="insight-card-head">
                  <Badge kind={badgeKind}>{badgeLabel}</Badge>
                </div>
                <p>{formatInsightCopy(insight, lang)}</p>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Integrated Comprehensive Reports (Merged from removed standalone Reports nav tab) */}
      <Card>
        <ReportsView {...props} embedded />
      </Card>
    </div>
  );
}

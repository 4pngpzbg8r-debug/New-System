import { useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowDownLeft, ArrowUpRight, Baby, Boxes, CheckCircle2,
  Coffee, FileBarChart2, RefreshCw, ShieldCheck, Sparkles, TrendingUp, Users, WalletCards,
} from 'lucide-react';
import { api, formatMoney, idempotencyKey } from './api.js';
import { shortcutAssets } from './assets.js';
import { Badge, Button, Card, EmptyState, PageHeader, SectionTitle, formatDate } from './components.js';
import { aggregatePaymentsByCurrency, businessTypeTranslationKey } from './reporting.js';
import type { ViewProps } from './types.js';

type Target =
  | 'kids'
  | 'cafe'
  | 'menu'
  | 'pricing'
  | 'memberships'
  | 'shifts'
  | 'inventory'
  | 'reports'
  | 'audit'
  | 'team'
  | 'messages'
  | 'settings';

const quickShortcuts: Array<{ key: string; page: Target; icon: any; images: Record<'ar' | 'en', string> }> = [
  { key: 'kids', page: 'kids', icon: Baby, images: shortcutAssets.kids },
  { key: 'cafe', page: 'cafe', icon: Coffee, images: shortcutAssets.cafe },
  { key: 'menu', page: 'menu', icon: FileBarChart2, images: shortcutAssets.menu },
  { key: 'pricing', page: 'pricing', icon: WalletCards, images: shortcutAssets.pricing },
  { key: 'memberships', page: 'memberships', icon: Users, images: shortcutAssets.memberships },
  { key: 'shifts', page: 'shifts', icon: WalletCards, images: shortcutAssets.shifts },
  { key: 'inventory', page: 'inventory', icon: Boxes, images: shortcutAssets.inventory },
  { key: 'reports', page: 'reports', icon: FileBarChart2, images: shortcutAssets.reports },
  { key: 'team', page: 'team', icon: ShieldCheck, images: shortcutAssets.team },
  { key: 'messages', page: 'messages', icon: Sparkles, images: shortcutAssets.messages },
  { key: 'settings', page: 'settings', icon: RefreshCw, images: shortcutAssets.settings },
];

function formatInsightCopy(insight: any, lang: 'ar' | 'en'): string {
  const v = insight?.values || {};
  const ccy = String(v.currency || 'EGP');
  switch (insight?.key) {
    case 'divisionRevenue':
      return lang === 'ar'
        ? `إجمالي المقبوضات المؤكدة: ${formatMoney(Number(v.totalMinor || 0), ccy, lang)} (منطقة الأطفال ${formatMoney(Number(v.kidsMinor || 0), ccy, lang)} · المقهى ${formatMoney(Number(v.cafeMinor || 0), ccy, lang)}).`
        : `Verified revenue today: ${formatMoney(Number(v.totalMinor || 0), ccy, lang)} (Kids ${formatMoney(Number(v.kidsMinor || 0), ccy, lang)} · Café ${formatMoney(Number(v.cafeMinor || 0), ccy, lang)}).`;
    case 'outOfStock':
      return lang === 'ar'
        ? `يوجد ${v.count} صنف نفد بالكامل من المخزون ويحتاج توريداً فورياً.`
        : `${v.count} inventory items are completely out of stock and require immediate restocking.`;
    case 'lowStock':
      return lang === 'ar'
        ? `يوجد ${v.count} صنف دون حد إعادة الطلب ويوصى بمراجعة طلبات الشراء.`
        : `${v.count} inventory items are at or below reorder level; schedule replenishment.`;
    case 'revenueUp':
      return lang === 'ar'
        ? `ارتفعت الإيرادات بنسبة +${v.deltaPercent}% مقارنة بالفترة السابقة (${formatMoney(Number(v.currentMinor || 0), ccy, lang)} مقابل ${formatMoney(Number(v.previousMinor || 0), ccy, lang)}).`
        : `Revenue increased by +${v.deltaPercent}% vs prior period (${formatMoney(Number(v.currentMinor || 0), ccy, lang)} vs ${formatMoney(Number(v.previousMinor || 0), ccy, lang)}).`;
    case 'revenueDown':
      return lang === 'ar'
        ? `انخفضت الإيرادات بنسبة ${v.deltaPercent}% مقارنة بالفترة السابقة؛ راجع الإشغال والعروض النشطة.`
        : `Revenue changed by ${v.deltaPercent}% vs prior period; review occupancy and active offers.`;
    case 'kidsOccupancy':
      return lang === 'ar'
        ? `يتواجد الآن ${v.insideChildren} طفل عبر ${v.activeTickets} تذكرة نشطة (${v.approachingCount} قريبة من الانتهاء، ${v.expiredCount} منتهية، متبقي تحصيل ${formatMoney(Number(v.outstandingMinor || 0), ccy, lang)}).`
        : `${v.insideChildren} children inside across ${v.activeTickets} active tickets (${v.approachingCount} ending soon, ${v.expiredCount} expired, ${formatMoney(Number(v.outstandingMinor || 0), ccy, lang)} outstanding).`;
    case 'kidsAvgDuration':
      return lang === 'ar'
        ? `متوسط مدة جلسات الأطفال اليوم: ${v.avgMinutes} دقيقة.`
        : `Average Kids session duration today: ${v.avgMinutes} minutes.`;
    case 'topCafeItem':
      return lang === 'ar'
        ? `الأكثر مبيعاً في المقهى اليوم: ${v.name} (${v.quantity} وحدة بقيمة ${formatMoney(Number(v.revenueMinor || 0), ccy, lang)}).`
        : `Top Café seller today: ${v.name} (${v.quantity} sold for ${formatMoney(Number(v.revenueMinor || 0), ccy, lang)}).`;
    case 'wasteAlert':
      return lang === 'ar'
        ? `تنبيه هدر مخزني: ${v.itemName} سجل هالكاً/تلفاً بمقدار ${v.wasteQty} ${v.unit} خلال 7 أيام.`
        : `Waste monitor: ${v.itemName} recorded ${v.wasteQty} ${v.unit} in waste/damage over the last 7 days.`;
    case 'membershipsExpiringSoon':
      return lang === 'ar'
        ? `تنتهي صلاحية ${v.count} عضوية خلال 7 أيام (من أصل ${v.activeCount} عضوية نشطة) — فرصة للتجديد.`
        : `${v.count} memberships expire within 7 days (out of ${v.activeCount} active) — outreach opportunity.`;
    default:
      return lang === 'ar'
        ? 'لا توجد إشارات تشغيلية إضافية مسجلة حتى الآن.'
        : 'No additional recorded signals yet for this period.';
  }
}

export function DashboardView({
  user, data, lang, text, refresh, network, notify, onlineStaff = [], onNavigate,
}: ViewProps & { onNavigate: (page: Target) => void }) {
  const [ackBusyId, setAckBusyId] = useState<string | null>(null);
  const summary = data.bootstrap?.dashboardSummary;
  const currency = summary?.currency || data.report?.currency || data.bootstrap?.pricing?.currency || 'EGP';
  const payments = summary?.todayPayments || data.report?.payments || [];

  const groupedTotal = (kind: string) => {
    const totals = aggregatePaymentsByCurrency(payments, kind);
    return totals.length ? totals.map((x) => formatMoney(x.totalMinor, x.currency, lang)).join(' · ') : formatMoney(0, currency, lang);
  };

  const kidsTodayMinor = useMemo(
    () => payments.filter((x: any) => x.business_type === 'kids_ticket').reduce((s: number, x: any) => s + (x.kind === 'refund' ? -1 : 1) * Number(x.totalMinor || 0), 0),
    [payments],
  );
  const cafeTodayMinor = useMemo(
    () => payments.filter((x: any) => x.business_type === 'cafe_order').reduce((s: number, x: any) => s + (x.kind === 'refund' ? -1 : 1) * Number(x.totalMinor || 0), 0),
    [payments],
  );
  const combinedTodayMinor = kidsTodayMinor + cafeTodayMinor;

  const activeTickets = useMemo(() => data.tickets.filter((x: any) => x.status === 'active'), [data.tickets]);
  const kidsOverview = summary?.kidsOverview || {
    insideChildren: activeTickets.reduce((s: number, t: any) => s + 1 + Number(t.siblings || 0), 0),
    activeTickets: activeTickets.length,
    approachingCount: 0,
    expiredCount: 0,
    avgDurationMinutes: 0,
    expectedRevenueMinor: activeTickets.reduce((s: number, t: any) => s + Number(t.totalMinor || 0), 0),
    collectedActiveMinor: activeTickets.reduce((s: number, t: any) => s + Number(t.paidMinor || 0), 0),
    outstandingActiveMinor: activeTickets.reduce((s: number, t: any) => s + Math.max(0, Number(t.totalMinor || 0) - Number(t.paidMinor || 0)), 0),
  };

  const openOrders = useMemo(
    () => data.orders.filter((x: any) => ['open', 'sent', 'preparing', 'ready', 'served'].includes(x.status)),
    [data.orders],
  );
  const openShifts = useMemo(() => data.shifts.filter((x: any) => x.status === 'open'), [data.shifts]);

  const lowStockItems = useMemo(() => {
    const source = data.bootstrap?.lowStockItems || data.inventory;
    return (source || []).filter((item: any) => item.belowReorder || (item.active && item.reorderLevel != null && Number(item.quantity) <= Number(item.reorderLevel)));
  }, [data.bootstrap?.lowStockItems, data.inventory]);

  const dailySeries = useMemo(() => {
    const raw = summary?.recentDailyPayments || data.report?.dailyPayments || [];
    const byDay = new Map<string, { day: string; kids: number; cafe: number }>();
    for (const row of raw) {
      const day = String(row.day || '');
      if (!day) continue;
      const sign = row.kind === 'refund' ? -1 : row.kind === 'payment' ? 1 : 0;
      const val = Math.max(0, sign * Number(row.totalMinor || 0));
      const cur = byDay.get(day) || { day, kids: 0, cafe: 0 };
      if (row.businessType === 'kids_ticket') cur.kids += val;
      else if (row.businessType === 'cafe_order') cur.cafe += val;
      byDay.set(day, cur);
    }
    const list = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(-7);
    const maxVal = Math.max(1, ...list.map((d) => d.kids + d.cafe));
    return { list, maxVal };
  }, [summary?.recentDailyPayments, data.report?.dailyPayments]);

  const paymentMethods = useMemo(() => {
    const map = new Map<string, { method: string; netMinor: number; count: number }>();
    for (const p of payments) {
      const method = String(p.method || 'other');
      const sign = p.kind === 'refund' ? -1 : p.kind === 'payment' ? 1 : 0;
      const cur = map.get(method) || { method, netMinor: 0, count: 0 };
      cur.netMinor += sign * Number(p.totalMinor || 0);
      cur.count += Number(p.count || 0);
      map.set(method, cur);
    }
    return [...map.values()].sort((a, b) => b.netMinor - a.netMinor);
  }, [payments]);

  const topMenuItems = summary?.topMenuItems || data.report?.topMenuItems || [];
  const expandedInsights = summary?.expandedInsights || data.report?.expandedInsights || data.report?.insights || [];
  const unreadMessagesCount = useMemo(
    () => (data.messages || []).filter((m: any) => m.unread && m.senderId !== user.id).length,
    [data.messages, user.id],
  );
  const shortcutBadges = useMemo<Partial<Record<Target, { count: number; tone: 'info' | 'warning' | 'danger' | 'success' }>>>(() => {
    const out: Partial<Record<Target, { count: number; tone: 'info' | 'warning' | 'danger' | 'success' }>> = {};
    if (kidsOverview.insideChildren > 0) {
      out.kids = { count: kidsOverview.insideChildren, tone: kidsOverview.expiredCount > 0 ? 'danger' : 'info' };
    }
    if (openOrders.length > 0) out.cafe = { count: openOrders.length, tone: 'warning' };
    if (openShifts.length > 0) out.shifts = { count: openShifts.length, tone: 'success' };
    if (lowStockItems.length > 0) {
      const hasZero = lowStockItems.some((item: any) => Number(item.quantity) <= 0);
      out.inventory = { count: lowStockItems.length, tone: hasZero ? 'danger' : 'warning' };
    }
    if (unreadMessagesCount > 0) out.messages = { count: unreadMessagesCount, tone: 'danger' };
    return out;
  }, [kidsOverview.insideChildren, kidsOverview.expiredCount, openOrders.length, openShifts.length, lowStockItems, unreadMessagesCount]);
  const positiveDivisionTotal = Math.max(0, kidsTodayMinor) + Math.max(0, cafeTodayMinor);
  const kidsSharePct = positiveDivisionTotal > 0 ? Math.round((Math.max(0, kidsTodayMinor) / positiveDivisionTotal) * 100) : 0;
  const cafeSharePct = positiveDivisionTotal > 0 ? 100 - kidsSharePct : 0;
  const maxMethodMinor = Math.max(1, ...paymentMethods.map((m) => Math.abs(m.netMinor)));

  const acknowledgeAlert = async (itemId: string) => {
    setAckBusyId(itemId);
    try {
      await api(`/api/public/inventory/${itemId}/acknowledge-alert`, {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey() },
        body: JSON.stringify({}),
      });
      notify(lang === 'ar' ? 'تم تسجيل مراجعة تنبيه المخزون.' : 'Low-stock alert acknowledged.', 'success');
      await refresh();
    } catch (error: any) {
      notify(error?.message || text('error'), 'error');
    } finally {
      setAckBusyId(null);
    }
  };

  return (
    <div className="view-stack">
      <PageHeader
        title={lang === 'ar' ? 'مركز قيادة PLAYPAUSE' : 'PLAYPAUSE Control Center'}
        subtitle={
          lang === 'ar'
            ? `بيانات تشغيلية مباشرة ليوم ${summary?.businessDate || data.report?.date || text('today')} · ${summary?.timezone || data.report?.timezone || 'Africa/Cairo'}`
            : `Live operations overview for ${summary?.businessDate || data.report?.date || text('today')} · ${summary?.timezone || data.report?.timezone || 'Africa/Cairo'}`
        }
        action={<Button kind="quiet" onClick={() => void refresh()}><RefreshCw size={15} />{text('refresh')}</Button>}
      />

      {!data.bootstrap?.pricing?.intervalRates?.some((x: any) => x.interval === 1 && x.enabled !== false) && (
        <Card className="setup-callout">
          <div>
            <b>{lang === 'ar' ? 'الإعداد الأول مطلوب' : 'First-run setup required'}</b>
            <p>{lang === 'ar' ? 'أكمل إعداد التسعير وسياسة العملة قبل بيع تذاكر منطقة الأطفال.' : 'Configure Kids Area pricing intervals and currency before selling tickets.'}</p>
          </div>
          <Button onClick={() => onNavigate('pricing')}>{text('pricing')}</Button>
        </Card>
      )}

      {/* Unboxed Direct Illustrated Shortcuts (no individual card containers around icons) */}
      <section className="dashboard-shortcuts-section" aria-label={lang === 'ar' ? 'اختصارات العمليات' : 'Operational shortcuts'}>
        <div className="dashboard-shortcuts-header">
          <h2>{lang === 'ar' ? 'الوصول السريع للأقسام' : 'Quick Workspace Shortcuts'}</h2>
          <small className="subtle-note">{lang === 'ar' ? 'انقر مباشرة لفتح مساحة العمل' : 'Click any icon to jump directly to a workspace'}</small>
        </div>
        <div className="quick-shortcuts-direct">
          {quickShortcuts.map(({ key, page, images }) => {
            const badge = shortcutBadges[page];
            return (
              <button key={page} type="button" className="quick-shortcut-tile" onClick={() => onNavigate(page)}>
                <span className="quick-shortcut-media">
                  <img
                    className="quick-shortcut-icon"
                    src={images[lang]}
                    alt={text(key)}
                    width={88}
                    height={88}
                    decoding="async"
                  />
                  {badge && (
                    <span className={`quick-shortcut-badge tone-${badge.tone}`} aria-hidden="true">
                      {badge.count > 99 ? '99+' : badge.count}
                    </span>
                  )}
                </span>
                <strong>{text(key)}</strong>
              </button>
            );
          })}
        </div>
      </section>

      {/* Primary KPI Row */}
      <div className="dashboard-kpis">
        <Stat icon={<TrendingUp size={18} />} label={lang === 'ar' ? 'صافي اليوم المجمع' : 'Combined Net Today'} value={formatMoney(combinedTodayMinor, currency, lang)} sub={`${payments.reduce((s: number, x: any) => s + Number(x.count || 0), 0)} ${text('payments')}`} kind="violet" />
        <Stat icon={<Baby size={18} />} label={lang === 'ar' ? 'أطفال داخل المنطقة' : 'Children Inside Now'} value={`${kidsOverview.insideChildren} (${kidsOverview.activeTickets})`} sub={lang === 'ar' ? `${kidsOverview.approachingCount} قريبة · ${kidsOverview.expiredCount} منتهية` : `${kidsOverview.approachingCount} ending · ${kidsOverview.expiredCount} expired`} kind="blue" />
        <Stat icon={<Coffee size={18} />} label={lang === 'ar' ? 'فواتير المقهى المفتوحة' : 'Open Café Invoices'} value={String(openOrders.length)} sub={formatMoney(summary?.cafeOverview?.openRevenueMinor ?? openOrders.reduce((s: number, o: any) => s + Number(o.totalMinor || 0), 0), currency, lang)} kind="orange" />
        <Stat icon={<ArrowDownLeft size={18} />} label={lang === 'ar' ? 'المستردات اليوم' : 'Refunds Today'} value={groupedTotal('refund')} sub={lang === 'ar' ? `تنبيهات مخزون: ${lowStockItems.length}` : `Low stock alerts: ${lowStockItems.length}`} kind="coral" />
      </div>

      {/* Financial Overview + 7-Day Revenue Chart */}
      <div className="dashboard-grid">
        <Card>
          <SectionTitle extra={<Badge kind="info">{currency}</Badge>}>
            {lang === 'ar' ? 'التحليل المالي اليومي وطرق الدفع' : 'Financial Overview & Payment Methods'}
          </SectionTitle>
          <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', marginBottom: 10 }}>
            <div className="session-insight">
              <small>{text('kids')}{positiveDivisionTotal > 0 ? ` · ${kidsSharePct}%` : ''}</small>
              <strong>{formatMoney(kidsTodayMinor, currency, lang)}</strong>
            </div>
            <div className="session-insight">
              <small>{text('cafe')}{positiveDivisionTotal > 0 ? ` · ${cafeSharePct}%` : ''}</small>
              <strong>{formatMoney(cafeTodayMinor, currency, lang)}</strong>
            </div>
          </div>
          {positiveDivisionTotal > 0 && (
            <div className="division-split-bar" role="img" aria-label={`${text('kids')} ${kidsSharePct}% / ${text('cafe')} ${cafeSharePct}%`}>
              {kidsSharePct > 0 && <span className="division-split-kids" style={{ width: `${kidsSharePct}%` }} />}
              {cafeSharePct > 0 && <span className="division-split-cafe" style={{ width: `${cafeSharePct}%` }} />}
            </div>
          )}
          {paymentMethods.length === 0 ? (
            <EmptyState title={lang === 'ar' ? 'لا توجد مقبوضات مسجلة اليوم' : 'No payments recorded today'} detail={lang === 'ar' ? 'تظهر تفاصيل النقدي وإنستا باي والبطاقة فور أول عملية دفع.' : 'Cash, InstaPay and card totals appear here once payments are recorded.'} />
          ) : (
            <div className="payment-breakdown">
              {paymentMethods.map((m) => {
                const widthPct = Math.max(4, Math.round((Math.abs(m.netMinor) / maxMethodMinor) * 100));
                return (
                  <div key={m.method} className="payment-row payment-row-meter">
                    <span className="payment-kind"><ArrowUpRight size={15} /></span>
                    <span className="payment-row-body">
                      <b>{text(m.method)}</b>
                      <small>{m.count} {text('payments')}</small>
                      <span className="payment-meter-track" aria-hidden="true">
                        <span style={{ width: `${widthPct}%` }} />
                      </span>
                    </span>
                    <strong>{formatMoney(m.netMinor, currency, lang)}</strong>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card>
          <SectionTitle extra={<Button kind="quiet" onClick={() => onNavigate('reports')}>{text('reports')}</Button>}>
            {lang === 'ar' ? 'أداء الإيرادات (آخر 7 أيام)' : '7-Day Revenue Breakdown'}
          </SectionTitle>
          {dailySeries.list.length === 0 ? (
            <EmptyState title={lang === 'ar' ? 'لا توجد بيانات رسم بياني بعد' : 'No chart data yet'} detail={lang === 'ar' ? 'تُعرض الأعمدة اليومية للأطفال والمقهى بمجرد تسجيل مدفوعات.' : 'Daily Kids vs Café stacked bars populate automatically from recorded payments.'} />
          ) : (
            <>
              <div className="chart-bars" role="img" aria-label={lang === 'ar' ? 'رسم بياني لإيرادات آخر 7 أيام' : '7-day revenue bar chart'}>
                {dailySeries.list.map((d) => {
                  const totalDay = d.kids + d.cafe;
                  const kidsH = Math.round((d.kids / dailySeries.maxVal) * 100);
                  const cafeH = Math.round((d.cafe / dailySeries.maxVal) * 100);
                  const compactTotal = totalDay >= 100000
                    ? `${(totalDay / 100000).toFixed(1)}k`
                    : `${Math.round(totalDay / 100)}`;
                  return (
                    <div key={d.day} className="chart-day-col" title={`${d.day}: ${formatMoney(totalDay, currency, lang)} (${text('kids')}: ${formatMoney(d.kids, currency, lang)} · ${text('cafe')}: ${formatMoney(d.cafe, currency, lang)})`}>
                      <span className="chart-day-val">{compactTotal}</span>
                      <div className="chart-day-stack">
                        {d.kids > 0 && <div className="chart-bar-kids" style={{ height: `${Math.max(6, kidsH)}%` }} />}
                        {d.cafe > 0 && <div className="chart-bar-cafe" style={{ height: `${Math.max(6, cafeH)}%` }} />}
                      </div>
                      <small>{d.day.slice(5)}</small>
                    </div>
                  );
                })}
              </div>
              <div className="chart-legend">
                <span><i className="legend-swatch" style={{ background: '#145BFF' }} />{text('kids')}</span>
                <span><i className="legend-swatch" style={{ background: '#FF8A32' }} />{text('cafe')}</span>
              </div>
            </>
          )}
        </Card>
      </div>

      {/* Live Kids Session Overview & Café Live / Top Items */}
      <div className="dashboard-grid">
        <Card>
          <SectionTitle extra={<Button kind="secondary" onClick={() => onNavigate('kids')}>{text('kids')}</Button>}>
            {lang === 'ar' ? 'نظرة مباشرة على منطقة الأطفال' : 'Live Kids Area Session Overview'}
          </SectionTitle>
          <div className="session-insights" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            <div className="session-insight">
              <small>{lang === 'ar' ? 'الإيراد المتوقع للتذاكر النشطة' : 'Expected Active Revenue'}</small>
              <strong>{formatMoney(kidsOverview.expectedRevenueMinor, currency, lang)}</strong>
            </div>
            <div className="session-insight">
              <small>{lang === 'ar' ? 'المحصل / المتبقي' : 'Collected / Outstanding'}</small>
              <strong>
                {formatMoney(kidsOverview.collectedActiveMinor, currency, lang)}
                <span> / {formatMoney(kidsOverview.outstandingActiveMinor, currency, lang)}</span>
              </strong>
            </div>
            <div className="session-insight">
              <small>{lang === 'ar' ? 'قريبة من الانتهاء (<30 د)' : 'Ending Soon (<30m)'}</small>
              <strong style={{ color: '#FF8A32' }}>{kidsOverview.approachingCount}</strong>
            </div>
            <div className="session-insight session-insight-overdue">
              <small>{lang === 'ar' ? 'تذاكر منتهية / متأخرة' : 'Expired / Overtime'}</small>
              <strong>{kidsOverview.expiredCount}</strong>
            </div>
          </div>
          {kidsOverview.avgDurationMinutes > 0 && (
            <p className="subtle-note" style={{ marginTop: 10 }}>
              {lang === 'ar'
                ? `متوسط مدة الجلسة اليوم: ${kidsOverview.avgDurationMinutes} دقيقة`
                : `Today's average session duration: ${kidsOverview.avgDurationMinutes} minutes`}
            </p>
          )}
        </Card>

        <Card>
          <SectionTitle extra={<Button kind="secondary" onClick={() => onNavigate('cafe')}>{text('cafe')}</Button>}>
            {lang === 'ar' ? 'نشاط المقهى والأصناف الأكثر مبيعاً' : 'Café Live Activity & Top Sellers'}
          </SectionTitle>
          {summary?.cafeOverview && (
            <p className="subtle-note" style={{ marginTop: 0, marginBottom: 10 }}>
              {lang === 'ar'
                ? `الطاولات المشغولة الآن: ${summary.cafeOverview.occupiedTables} / ${summary.cafeOverview.totalTables}`
                : `Occupied tables now: ${summary.cafeOverview.occupiedTables} / ${summary.cafeOverview.totalTables}`}
            </p>
          )}
          {topMenuItems.length === 0 ? (
            <EmptyState title={lang === 'ar' ? 'لا توجد مبيعات مقهى مسجلة اليوم' : 'No Café items sold yet today'} detail={lang === 'ar' ? 'أضف فواتير من شاشة المقهى لتظهر الأصناف الأعلى طلباً هنا.' : 'Top-selling beverages and food items appear here automatically.'} />
          ) : (
            <div className="payment-breakdown">
              {topMenuItems.map((item: any) => (
                <div key={item.name} className="payment-row">
                  <span className="payment-kind"><Coffee size={15} /></span>
                  <span>
                    <b>{item.name}</b>
                    <small>{item.quantity} {lang === 'ar' ? 'قطعة' : 'sold'}</small>
                  </span>
                  <strong>{formatMoney(Number(item.revenueMinor || 0), currency, lang)}</strong>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Real-Time Online Staff & Open Shifts + Low-Stock Alerts */}
      <div className="dashboard-grid">
        <Card>
          <SectionTitle extra={<Badge kind={network === 'online' ? 'success' : network === 'offline' ? 'danger' : 'warning'}>{text(network)}</Badge>}>
            {text('onlineStaff')} & {text('shifts')}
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
              <small className="subtle-note">{lang === 'ar' ? 'جاري مزامنة حضور الموظفين…' : 'Syncing staff presence…'}</small>
            )}
          </div>
          {openShifts.length === 0 ? (
            <EmptyState title={lang === 'ar' ? 'لا توجد وردية مفتوحة' : 'No open shifts'} detail={lang === 'ar' ? 'افتح وردية الأطفال أو المقهى قبل تسجيل المقبوضات.' : 'Open a Kids or Café shift before recording payments.'} />
          ) : (
            <div className="shift-summary">
              {openShifts.map((shift: any) => (
                <button key={shift.id} type="button" className="shift-summary-row" onClick={() => onNavigate('shifts')}>
                  <span className="shift-area-icon">{shift.area === 'kids' ? <Baby size={17} /> : <Coffee size={17} />}</span>
                  <span>
                    <b>{shift.area === 'kids' ? text('kids') : text('cafe')}</b>
                    <small>{shift.openedByUsername || shift.openedByName ? `${shift.openedByUsername || shift.openedByName} · ` : ''}{formatDate(shift.openedAt || shift.opened_at, lang)} · {shift.currency}</small>
                  </span>
                  <strong>{formatMoney(Number(shift.expectedMinor ?? shift.expected_minor ?? 0), shift.currency, lang)}</strong>
                  <Badge kind="success">{text('open')}</Badge>
                </button>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <SectionTitle extra={<Button kind="quiet" onClick={() => onNavigate('inventory')}>{text('inventory')}</Button>}>
            {lang === 'ar' ? 'تنبيهات انخفاض المخزون والمراقبة' : 'Persistent Low-Stock Alerts'}
          </SectionTitle>
          {lowStockItems.length === 0 ? (
            <EmptyState title={lang === 'ar' ? 'كل مستويات المخزون آمنة' : 'All stock levels are healthy'} detail={lang === 'ar' ? 'لا توجد أصناف تحت حد إعادة الطلب حالياً.' : 'No active inventory items are currently at or below reorder threshold.'} />
          ) : (
            <div className="payment-breakdown">
              {lowStockItems.slice(0, 6).map((item: any) => {
                const isZero = Number(item.quantity) <= 0;
                return (
                  <div key={item.id} className={`low-stock-alert-row ${isZero ? 'critical' : ''}`}>
                    <div style={{ display: 'grid', gap: 2 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <AlertTriangle size={15} />
                        <b>{item.name}</b>
                        {item.alertUnacknowledged && <Badge kind={isZero ? 'danger' : 'warning'}>{lang === 'ar' ? 'جديد' : 'New'}</Badge>}
                      </span>
                      <small className="subtle-note">
                        {lang === 'ar'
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
                          <CheckCircle2 size={14} />{text('acknowledgeAlert')}
                        </Button>
                      ) : (
                        <Badge kind="neutral">{lang === 'ar' ? 'تمت المراجعة' : 'Acked'}</Badge>
                      )}
                      <Button kind="quiet" onClick={() => onNavigate('inventory')}>{text('inventory')}</Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* Expanded AI Business Insights with Epistemic Labels */}
      <Card>
        <SectionTitle extra={<Badge kind="info"><Sparkles size={13} /> {lang === 'ar' ? 'تحليلات ذكية مبنية على بيانات حقيقية' : 'Evidence-Based Insights'}</Badge>}>
          {lang === 'ar' ? 'رؤى الأعمال والتوصيات التشغيلية' : 'AI Business Insights & Recommendations'}
        </SectionTitle>
        <div className="dashboard-grid">
          {(expandedInsights as any[]).map((insight, idx) => {
            const ep = insight.epistemicType || (insight.kind === 'recommendation' ? 'recommendation' : 'verified_record');
            const badgeKind = ep === 'recommendation' ? 'warning' : ep === 'calculated_metric' ? 'info' : 'success';
            const badgeLabel = ep === 'recommendation' ? text('recommendation') : ep === 'calculated_metric' ? text('calculatedMetric') : text('verifiedRecord');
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
    </div>
  );
}

function Stat({ icon, label, value, sub, kind }: { icon: any; label: string; value: string; sub: string; kind: string }) {
  return (
    <Card className={`stat-card stat-${kind}`}>
      <div className="stat-icon">{icon}</div>
      <div className="stat-copy">
        <small>{label}</small>
        <strong>{value}</strong>
        <span>{sub}</span>
      </div>
    </Card>
  );
}

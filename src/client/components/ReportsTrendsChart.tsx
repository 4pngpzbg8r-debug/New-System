import { memo, useMemo, useState } from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Baby, Coffee, TrendingUp } from "lucide-react";
import { formatMoney } from "../api.js";

export interface DailyTrendPoint {
  day: string;
  kidsCheckins: number;
  kidsChildren?: number;
  cafeRevenueMinor: number;
  kidsRevenueMinor?: number;
  cafeOrders?: number;
}

export interface ReportsTrendsChartProps {
  data: DailyTrendPoint[];
  currency: string;
  lang: string;
  trendRange?: { from: string; to: string; expandedFromSingleDay?: boolean } | null;
}

interface ChartDatum {
  day: string;
  shortLabel: string;
  kidsCheckins: number;
  kidsChildren: number;
  cafeRevenueMajor: number;
  cafeRevenueMinor: number;
  kidsRevenueMinor: number;
  cafeOrders: number;
}

type SeriesMode = "both" | "cafe" | "kids";

function formatShortDay(iso: string, lang: string): string {
  const parsed = Date.parse(`${iso}T12:00:00Z`);
  if (!Number.isFinite(parsed)) return iso;
  try {
    return new Intl.DateTimeFormat(lang === "ar" ? "ar-EG" : "en-US", {
      month: "short",
      day: "numeric",
    }).format(new Date(parsed));
  } catch {
    return iso.slice(5);
  }
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: ChartDatum }>;
  currency: string;
  lang: string;
}

function TrendsTooltip({ active, payload, currency, lang }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  return (
    <div className="pp-chart-tooltip" dir={lang === "ar" ? "rtl" : "ltr"}>
      <div className="pp-chart-tooltip-date">{row.day}</div>
      <div className="pp-chart-tooltip-row">
        <span className="pp-chart-dot is-cafe" />
        <span className="pp-chart-tooltip-label">
          {lang === "ar" ? "إيراد المقهى" : "Café revenue"}
        </span>
        <strong className="pp-chart-tooltip-val">
          {formatMoney(row.cafeRevenueMinor, currency, lang)}
        </strong>
      </div>
      <div className="pp-chart-tooltip-row">
        <span className="pp-chart-dot is-kids" />
        <span className="pp-chart-tooltip-label">
          {lang === "ar" ? "دخول منطقة الأطفال" : "Kids check-ins"}
        </span>
        <strong className="pp-chart-tooltip-val">
          {row.kidsCheckins}
          {row.kidsChildren > row.kidsCheckins
            ? ` (${row.kidsChildren} ${lang === "ar" ? "طفل" : "kids"})`
            : ""}
        </strong>
      </div>
      {(row.cafeOrders > 0 || row.kidsRevenueMinor > 0) && (
        <div className="pp-chart-tooltip-foot">
          {row.cafeOrders > 0 && (
            <span>
              {lang === "ar" ? "طلبات المقهى:" : "Café orders:"} <b>{row.cafeOrders}</b>
            </span>
          )}
          {row.kidsRevenueMinor > 0 && (
            <span>
              {lang === "ar" ? "إيراد الأطفال:" : "Kids rev:"}{" "}
              <b>{formatMoney(row.kidsRevenueMinor, currency, lang)}</b>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

const ReportsTrendsChart = memo(function ReportsTrendsChart({
  data,
  currency,
  lang,
  trendRange,
}: ReportsTrendsChartProps) {
  const [mode, setMode] = useState<SeriesMode>("both");
  const isAr = lang === "ar";

  const chartData = useMemo<ChartDatum[]>(
    () =>
      (data || []).map((row) => ({
        day: row.day,
        shortLabel: formatShortDay(row.day, lang),
        kidsCheckins: Number(row.kidsCheckins || 0),
        kidsChildren: Number(row.kidsChildren ?? row.kidsCheckins ?? 0),
        cafeRevenueMinor: Number(row.cafeRevenueMinor || 0),
        cafeRevenueMajor: Number(row.cafeRevenueMinor || 0) / 100,
        kidsRevenueMinor: Number(row.kidsRevenueMinor || 0),
        cafeOrders: Number(row.cafeOrders || 0),
      })),
    [data, lang],
  );

  const summary = useMemo(() => {
    let totalKidsCheckins = 0;
    let totalCafeMinor = 0;
    let peakKids = 0;
    let peakCafeMinor = 0;
    let peakCafeDay = "";
    for (const row of chartData) {
      totalKidsCheckins += row.kidsCheckins;
      totalCafeMinor += row.cafeRevenueMinor;
      if (row.kidsCheckins > peakKids) peakKids = row.kidsCheckins;
      if (row.cafeRevenueMinor > peakCafeMinor) {
        peakCafeMinor = row.cafeRevenueMinor;
        peakCafeDay = row.shortLabel;
      }
    }
    const daysCount = Math.max(1, chartData.length);
    return {
      totalKidsCheckins,
      totalCafeMinor,
      avgCafeMinor: Math.round(totalCafeMinor / daysCount),
      peakKids,
      peakCafeMinor,
      peakCafeDay,
    };
  }, [chartData]);

  const showCafe = mode === "both" || mode === "cafe";
  const showKids = mode === "both" || mode === "kids";

  if (chartData.length === 0) {
    return null;
  }

  return (
    <div className="pp-trends-chart-wrap">
      <div className="pp-trends-chart-head">
        <div className="pp-trends-chart-title">
          <span className="pp-icon-badge pp-icon-badge-royal" aria-hidden="true">
            <TrendingUp size={16} />
          </span>
          <div>
            <h3>
              {isAr
                ? "مخطط دخول الأطفال اليومي واتجاه إيرادات المقهى"
                : "Daily Kids Check-ins & Café Revenue Trend"}
            </h3>
            <small>
              {trendRange
                ? `${trendRange.from} — ${trendRange.to}${
                    trendRange.expandedFromSingleDay
                      ? isAr
                        ? " (عرض سياق 7 أيام)"
                        : " (7-day rolling context)"
                      : ""
                  }`
                : isAr
                  ? "بيانات حقيقية من السجلات المحفوظة"
                  : "Verified persisted records"}
            </small>
          </div>
        </div>

        <div className="pp-trends-mode-tabs" role="tablist" aria-label="Chart series filter">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "both"}
            className={`pp-trends-tab${mode === "both" ? " is-active" : ""}`}
            onClick={() => setMode("both")}
          >
            {isAr ? "الكل" : "Combined"}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "cafe"}
            className={`pp-trends-tab${mode === "cafe" ? " is-active" : ""}`}
            onClick={() => setMode("cafe")}
          >
            <Coffee size={13} />
            {isAr ? "إيراد المقهى" : "Café Revenue"}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "kids"}
            className={`pp-trends-tab${mode === "kids" ? " is-active" : ""}`}
            onClick={() => setMode("kids")}
          >
            <Baby size={13} />
            {isAr ? "دخول الأطفال" : "Kids Check-ins"}
          </button>
        </div>
      </div>

      <div className="pp-trends-kpis">
        <div className="pp-trends-kpi-chip">
          <span className="pp-icon-badge pp-icon-badge-cafe" aria-hidden="true">
            <Coffee size={14} />
          </span>
          <div>
            <small>{isAr ? "إجمالي إيراد المقهى" : "Total Café Revenue"}</small>
            <strong>{formatMoney(summary.totalCafeMinor, currency, lang)}</strong>
          </div>
        </div>
        <div className="pp-trends-kpi-chip">
          <span className="pp-icon-badge pp-icon-badge-kids" aria-hidden="true">
            <Baby size={14} />
          </span>
          <div>
            <small>{isAr ? "إجمالي دخول الأطفال" : "Total Kids Check-ins"}</small>
            <strong>
              {summary.totalKidsCheckins} {isAr ? "تذكرة" : "check-ins"}
            </strong>
          </div>
        </div>
        <div className="pp-trends-kpi-chip">
          <span className="pp-icon-badge pp-icon-badge-mint" aria-hidden="true">
            <TrendingUp size={14} />
          </span>
          <div>
            <small>{isAr ? "متوسط يومي (المقهى)" : "Daily Avg (Café)"}</small>
            <strong>{formatMoney(summary.avgCafeMinor, currency, lang)}</strong>
          </div>
        </div>
      </div>

      <div className="pp-trends-canvas" dir="ltr">
        <ResponsiveContainer width="100%" height={300}>
          <ComposedChart data={chartData} margin={{ top: 12, right: 16, left: 4, bottom: 4 }}>
            <defs>
              <linearGradient id="ppCafeRevenueGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#1e5eff" stopOpacity={0.34} />
                <stop offset="95%" stopColor="#1e5eff" stopOpacity={0.02} />
              </linearGradient>
              <linearGradient id="ppKidsCheckinGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10b981" stopOpacity={0.92} />
                <stop offset="100%" stopColor="#059669" stopOpacity={0.58} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.22)" vertical={false} />
            <XAxis
              dataKey="shortLabel"
              tick={{ fontSize: 11, fill: "var(--muted)" }}
              axisLine={{ stroke: "rgba(148, 163, 184, 0.28)" }}
              tickLine={false}
              minTickGap={16}
            />
            {showCafe && (
              <YAxis
                yAxisId="cafe"
                orientation="left"
                tick={{ fontSize: 11, fill: "var(--muted)" }}
                axisLine={false}
                tickLine={false}
                width={64}
                tickFormatter={(val: number) =>
                  val >= 1000 ? `${(val / 1000).toFixed(1)}k` : String(Math.round(val))
                }
              />
            )}
            {showKids && (
              <YAxis
                yAxisId="kids"
                orientation={showCafe ? "right" : "left"}
                allowDecimals={false}
                tick={{ fontSize: 11, fill: "var(--muted)" }}
                axisLine={false}
                tickLine={false}
                width={38}
              />
            )}
            <Tooltip
              content={<TrendsTooltip currency={currency} lang={lang} />}
              cursor={{ fill: "rgba(30, 94, 255, 0.06)" }}
            />
            {showKids && (
              <Bar
                yAxisId="kids"
                dataKey="kidsCheckins"
                name={isAr ? "دخول الأطفال" : "Kids Check-ins"}
                fill="url(#ppKidsCheckinGrad)"
                radius={[8, 8, 2, 2]}
                maxBarSize={32}
                animationDuration={550}
              />
            )}
            {showCafe && (
              <Area
                yAxisId="cafe"
                type="monotone"
                dataKey="cafeRevenueMajor"
                name={isAr ? "إيراد المقهى" : "Café Revenue"}
                stroke="#1e5eff"
                strokeWidth={2.5}
                fill="url(#ppCafeRevenueGrad)"
                activeDot={{ r: 5, stroke: "#ffffff", strokeWidth: 2, fill: "#1e5eff" }}
                dot={{ r: 3, fill: "#1e5eff", strokeWidth: 0 }}
                animationDuration={650}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <div className="pp-trends-legend">
        {showCafe && (
          <span className="pp-trends-legend-item">
            <i className="pp-chart-dot is-cafe" />
            {isAr ? `اتجاه إيراد المقهى (${currency})` : `Café Revenue Trend (${currency})`}
          </span>
        )}
        {showKids && (
          <span className="pp-trends-legend-item">
            <i className="pp-chart-dot is-kids" />
            {isAr ? "دخول منطقة الأطفال اليومي" : "Daily Kids Check-ins"}
          </span>
        )}
      </div>
    </div>
  );
});

export default ReportsTrendsChart;

export interface PaymentRow {
  kind: string;
  currency: string;
  totalMinor: number | string;
}

export interface CurrencyTotal {
  currency: string;
  totalMinor: number;
}

export function aggregatePaymentsByCurrency(
  rows: readonly PaymentRow[],
  kind: string,
): CurrencyTotal[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    if (row.kind !== kind) continue;
    const currency = String(row.currency || "").toUpperCase();
    const amount = Number(row.totalMinor);
    if (!/^[A-Z]{3}$/.test(currency) || !Number.isFinite(amount)) continue;
    totals.set(currency, (totals.get(currency) || 0) + amount);
  }
  return [...totals.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([currency, totalMinor]) => ({ currency, totalMinor }));
}

export function businessTypeTranslationKey(value: unknown): string {
  switch (value) {
    case "kids_ticket":
    case "kids":
      return "kids";
    case "cafe_order":
    case "cafe":
      return "cafe";
    case "membership":
      return "membership";
    default:
      return "payments";
  }
}

export type ReportDatePreset =
  | "today"
  | "yesterday"
  | "7d"
  | "30d"
  | "month"
  | "lastMonth"
  | "year"
  | "custom";

export const MAX_REPORT_RANGE_DAYS = 366;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

export function countRangeDays(from: string, to: string): number {
  if (!isValidIsoDate(from) || !isValidIsoDate(to)) return 0;
  const startMs = Date.parse(`${from}T00:00:00Z`);
  const endMs = Date.parse(`${to}T00:00:00Z`);
  if (endMs < startMs) return 0;
  return Math.floor((endMs - startMs) / 86_400_000) + 1;
}

export function computeDateRangePreset(
  preset: Exclude<ReportDatePreset, "custom">,
  anchorIso: string,
): { from: string; to: string } {
  const safeAnchor = isValidIsoDate(anchorIso)
    ? anchorIso
    : new Date().toISOString().slice(0, 10);
  const end = new Date(`${safeAnchor}T00:00:00Z`);
  const start = new Date(end);

  switch (preset) {
    case "today":
      return { from: safeAnchor, to: safeAnchor };
    case "yesterday": {
      start.setUTCDate(start.getUTCDate() - 1);
      const iso = start.toISOString().slice(0, 10);
      return { from: iso, to: iso };
    }
    case "7d":
      start.setUTCDate(start.getUTCDate() - 6);
      return { from: start.toISOString().slice(0, 10), to: safeAnchor };
    case "30d":
      start.setUTCDate(start.getUTCDate() - 29);
      return { from: start.toISOString().slice(0, 10), to: safeAnchor };
    case "month":
      start.setUTCDate(1);
      return { from: start.toISOString().slice(0, 10), to: safeAnchor };
    case "lastMonth": {
      const lastDayPrevMonth = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 0));
      const firstDayPrevMonth = new Date(
        Date.UTC(lastDayPrevMonth.getUTCFullYear(), lastDayPrevMonth.getUTCMonth(), 1),
      );
      return {
        from: firstDayPrevMonth.toISOString().slice(0, 10),
        to: lastDayPrevMonth.toISOString().slice(0, 10),
      };
    }
    case "year":
      start.setUTCMonth(0, 1);
      return { from: start.toISOString().slice(0, 10), to: safeAnchor };
  }
}

export function detectDateRangePreset(
  from: string,
  to: string,
  anchorIso: string,
): ReportDatePreset {
  const candidates: Array<Exclude<ReportDatePreset, "custom">> = [
    "today",
    "yesterday",
    "7d",
    "30d",
    "month",
    "lastMonth",
    "year",
  ];
  for (const preset of candidates) {
    const range = computeDateRangePreset(preset, anchorIso);
    if (range.from === from && range.to === to) return preset;
  }
  return "custom";
}

export function validateDateRange(
  from: string,
  to: string,
  maxDays = MAX_REPORT_RANGE_DAYS,
): { valid: boolean; days: number; error: "invalid" | "order" | "too_large" | null } {
  if (!isValidIsoDate(from) || !isValidIsoDate(to)) {
    return { valid: false, days: 0, error: "invalid" };
  }
  const startMs = Date.parse(`${from}T00:00:00Z`);
  const endMs = Date.parse(`${to}T00:00:00Z`);
  if (endMs < startMs) {
    return { valid: false, days: 0, error: "order" };
  }
  const days = Math.floor((endMs - startMs) / 86_400_000) + 1;
  if (days > maxDays) {
    return { valid: false, days, error: "too_large" };
  }
  return { valid: true, days, error: null };
}

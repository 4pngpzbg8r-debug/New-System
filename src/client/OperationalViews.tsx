import { Suspense, lazy, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  BarChart3,
  Download,
  FileSpreadsheet,
  MessageCircle,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Wallet,
  X,
} from "lucide-react";
import { api, formatMoney, idempotencyKey, moneyMajorString, moneyMinor } from "./api.js";
import { consumePendingAiActions, type AiClientActionPayload } from "./backendAdapter.js";
import { ApprovalsPanel } from "./components/ApprovalsPanel.js";
import { DataManagementPanel } from "./components/DataManagementPanel.js";
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  SectionTitle,
  TableWrap,
  formatDate,
} from "./components.js";
import {
  aggregatePaymentsByCurrency,
  businessTypeTranslationKey,
  computeDateRangePreset,
  detectDateRangePreset,
  MAX_REPORT_RANGE_DAYS,
  validateDateRange,
  type ReportDatePreset,
} from "./reporting.js";
import { createXlsx } from "./exportWorkbook.js";
import { openReceiptPrint } from "./receiptTemplates.js";
import type { ViewProps } from "./types.js";
import type { Language } from "./i18n.js";
import { LocalAccountPanel } from "./LocalAccountPanel.js";
import {
  DEFAULT_ROLE_PERMISSIONS,
  OWNER_ONLY_PERMISSIONS,
  PERMISSION_CATALOG,
  PERMISSION_GROUPS,
  resolveUserPermissions,
  type CustomPermissionsMap,
  type PermissionKey,
  type StaffRole,
} from "../shared/permissions.js";
import type { DailyTrendPoint } from "./components/ReportsTrendsChart.js";

import ReportsTrendsChart from "./components/ReportsTrendsChart";

type Theme = "claymorphism" | "newtheme";
const areas = ["kids", "cafe"] as const;
type Area = (typeof areas)[number];

export function ShiftsView({ user, data, lang, text, refresh, notify }: ViewProps) {
  const [openFloat, setOpenFloat] = useState<Record<Area, string>>({ kids: "0", cafe: "0" });
  const [movement, setMovement] = useState<
    Record<string, { direction: "in" | "out"; amount: string; reason: string }>
  >({});
  const [cashCount, setCashCount] = useState<Record<string, string>>({});
  const [instapayCount, setInstapayCount] = useState<Record<string, string>>({});
  const [closeTarget, setCloseTarget] = useState<any>(null);
  const [showMove, setShowMove] = useState<Record<string, boolean>>({});
  const [summaries, setSummaries] = useState<Record<string, any>>({});
  const [busy, setBusy] = useState(false);

  const allowed = areas.filter(
    (area) =>
      user.role === "management" ||
      (area === "kids" && user.role === "kids_cashier") ||
      (area === "cafe" && user.role === "cafe_cashier"),
  );
  const openShift = (area: Area) =>
    data.shifts.find((x: any) => x.area === area && x.status === "open");
  const areaCurrency = (area: Area) =>
    openShift(area)?.currency ||
    (area === "cafe" ? data.menu.items[0]?.currency : null) ||
    data.bootstrap?.pricing?.currency ||
    "EGP";

  useEffect(() => {
    const ids = data.shifts.filter((x: any) => x.status === "open").map((x: any) => x.id);
    let cancelled = false;
    Promise.all(
      ids.map((id: string) =>
        api<any>(`/api/public/shifts/${id}/summary`)
          .then((x) => [id, x.summary])
          .catch(() => null),
      ),
    ).then((rows) => {
      if (!cancelled) {
        const next: Record<string, any> = {};
        for (const row of rows) if (row) next[row[0]] = row[1];
        setSummaries(next);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [data.shifts]);

  const run = async (fn: () => Promise<any>, success: string) => {
    setBusy(true);
    try {
      const result = await fn();
      notify(success, "success");
      await refresh();
      return result;
    } catch (error: any) {
      notify(error.message || "The server did not confirm this operation.", "error");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const start = async (area: Area, event: FormEvent) => {
    event.preventDefault();
    let openingFloatMinor: number;
    try {
      openingFloatMinor = moneyMinor(openFloat[area] || "0", areaCurrency(area));
    } catch (error: any) {
      return notify(error.message, "error");
    }
    const result = await run(
      () =>
        api("/api/public/shifts/open", {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ area, openingFloatMinor }),
        }),
      lang === "ar" ? "تم فتح الوردية." : "Shift opened.",
    );
    if (result) setOpenFloat((p) => ({ ...p, [area]: "0" }));
  };

  const close = async (shift: any) => {
    const summary = summaries[shift.id];
    if (!summary)
      return notify(
        lang === "ar"
          ? "تعذر تحميل ملخص الوردية من الخادم. أعد المحاولة."
          : "The server shift summary is unavailable. Refresh and retry.",
        "error",
      );
    try {
      if (!cashCount[shift.id]?.trim() || !instapayCount[shift.id]?.trim()) {
        throw new Error(
          lang === "ar"
            ? "أدخل النقد الفعلي ومبلغ InstaPay الفعلي، بما في ذلك الصفر."
            : "Enter counted cash and actual InstaPay, including zero when applicable.",
        );
      }
      moneyMinor(cashCount[shift.id], shift.currency);
      moneyMinor(instapayCount[shift.id], shift.currency);
    } catch (error: any) {
      return notify(error.message, "error");
    }
    setCloseTarget(shift);
  };

  const finalizeClose = async () => {
    if (!closeTarget) return;
    const shift = closeTarget;
    let actualMinor: number;
    let actualInstapayMinor: number;
    try {
      actualMinor = moneyMinor(cashCount[shift.id], shift.currency);
      actualInstapayMinor = moneyMinor(instapayCount[shift.id], shift.currency);
    } catch (error: any) {
      return notify(error.message, "error");
    }
    const result = await run(
      () =>
        api(`/api/public/shifts/${shift.id}/close`, {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ actualMinor, actualInstapayMinor }),
        }),
      lang === "ar"
        ? "تم إغلاق الوردية وحفظ تسوية النقد وInstaPay."
        : "Shift closed with cash and InstaPay reconciliation saved.",
    );
    if (result) setCloseTarget(null);
  };

  const postMovement = async (shift: any) => {
    const draft = movement[shift.id] || { direction: "in" as const, amount: "", reason: "" };
    let amountMinor: number;
    try {
      amountMinor = moneyMinor(draft.amount, shift.currency);
    } catch (error: any) {
      return notify(error.message, "error");
    }
    if (amountMinor <= 0 || draft.reason.trim().length < 2) {
      return notify(
        lang === "ar"
          ? "أدخل مبلغاً موجباً وسبباً واضحاً."
          : "Enter a positive amount and a clear reason.",
        "error",
      );
    }
    const result = await run(
      () =>
        api(`/api/public/shifts/${shift.id}/cash-movements`, {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ direction: draft.direction, amountMinor, reason: draft.reason }),
        }),
      lang === "ar" ? "تم حفظ حركة النقدية." : "Cash movement saved.",
    );
    if (result) {
      setMovement((p) => ({ ...p, [shift.id]: { direction: "in", amount: "", reason: "" } }));
      setSummaries({});
    }
  };

  const moveState = (shift: any) =>
    movement[shift.id] || { direction: "in" as const, amount: "", reason: "" };

  return (
    <div className="view-stack">
      <PageHeader
        title={text("shifts")}
        subtitle={
          lang === "ar"
            ? "كل حركة نقدية مرتبطة بالوردية والعملة؛ التسوية النهائية يحسبها الخادم."
            : "Cash movements are linked to an area and currency; final reconciliation is calculated on the server."
        }
        action={
          <Button kind="quiet" onClick={() => void refresh()}>
            <RefreshCw size={15} />
            {text("refresh")}
          </Button>
        }
      />
      <div className="shift-grid">
        {allowed.map((area) => {
          const shift = openShift(area);
          const currency = areaCurrency(area);
          const summary = shift ? summaries[shift.id] : null;
          return (
            <Card key={area} className="shift-card">
              <div className="shift-card-header">
                <div>
                  <span className={`shift-area-icon shift-${area}`}>
                    {area === "kids" ? "K" : "C"}
                  </span>
                  <div>
                    <b>{text(area)}</b>
                    <small>
                      {area === "kids"
                        ? lang === "ar"
                          ? "وردية منطقة الأطفال"
                          : "Kids Area shift"
                        : lang === "ar"
                          ? "وردية المقهى"
                          : "Café shift"}
                    </small>
                  </div>
                </div>
                <Badge kind={shift ? "success" : "neutral"}>
                  {shift ? text("open") : lang === "ar" ? "مغلق" : "Closed"}
                </Badge>
              </div>
              {!shift ? (
                <form className="inline-form" onSubmit={(e) => void start(area, e)}>
                  <Field label={`${text("openingFloat")} (${currency})`}>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={openFloat[area]}
                      onChange={(e) => setOpenFloat((p) => ({ ...p, [area]: e.target.value }))}
                    />
                  </Field>
                  <Button type="submit" loading={busy}>
                    <Plus size={15} />
                    {text("openShift")}
                  </Button>
                </form>
              ) : (
                <>
                  <div className="shift-live-summary">
                    <div>
                      <small>{lang === "ar" ? "فُتحت بواسطة" : "Opened by"}</small>
                      <strong>
                        {shift.openedByUsername || shift.openedByName || shift.openedBy || "—"}
                      </strong>
                    </div>
                    <div>
                      <small>{text("expectedCash")}</small>
                      <strong>
                        {summary ? formatMoney(summary.expectedMinor, shift.currency, lang) : "…"}
                      </strong>
                    </div>
                    <div>
                      <small>{lang === "ar" ? "المتوقع عبر InstaPay" : "Expected InstaPay"}</small>
                      <strong>
                        {summary
                          ? formatMoney(summary.expectedInstapayMinor || 0, shift.currency, lang)
                          : "…"}
                      </strong>
                    </div>
                    <div>
                      <small>{text("currency")}</small>
                      <strong>{shift.currency}</strong>
                    </div>
                    <div>
                      <small>{text("openedAt")}</small>
                      <span>{formatDate(shift.openedAt, lang)}</span>
                    </div>
                  </div>
                  <div className="cash-controls">
                    <Button
                      kind="secondary"
                      onClick={() => setShowMove((p) => ({ ...p, [shift.id]: !p[shift.id] }))}
                    >
                      <Wallet size={15} />
                      {text("cashIn")} / {text("cashOut")}
                    </Button>
                    <Field label={`${text("actualCash")} (${shift.currency})`}>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={cashCount[shift.id] ?? ""}
                        placeholder={
                          summary
                            ? moneyMajorString(Number(summary.expectedMinor), shift.currency)
                            : ""
                        }
                        onChange={(e) =>
                          setCashCount((p) => ({ ...p, [shift.id]: e.target.value }))
                        }
                        disabled={!summary}
                        required
                      />
                    </Field>
                    <Field
                      label={`${lang === "ar" ? "InstaPay الفعلي" : "Actual InstaPay"} (${shift.currency})`}
                    >
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        value={instapayCount[shift.id] ?? ""}
                        placeholder={
                          summary
                            ? moneyMajorString(
                                Number(summary.expectedInstapayMinor || 0),
                                shift.currency,
                              )
                            : ""
                        }
                        onChange={(e) =>
                          setInstapayCount((p) => ({ ...p, [shift.id]: e.target.value }))
                        }
                        disabled={!summary}
                        required
                      />
                    </Field>
                    <Button
                      kind="danger"
                      disabled={busy || !summary}
                      onClick={() => void close(shift)}
                    >
                      {text("closeShift")}
                    </Button>
                  </div>
                  {showMove[shift.id] && (
                    <div className="movement-form">
                      <Field label={text("direction")}>
                        <Select
                          value={moveState(shift).direction}
                          onChange={(e) =>
                            setMovement((p) => ({
                              ...p,
                              [shift.id]: {
                                ...moveState(shift),
                                direction: e.target.value as "in" | "out",
                              },
                            }))
                          }
                        >
                          <option value="in">{text("cashIn")}</option>
                          <option value="out">{text("cashOut")}</option>
                        </Select>
                      </Field>
                      <Field label={`${text("amount")} (${shift.currency})`}>
                        <Input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={moveState(shift).amount}
                          onChange={(e) =>
                            setMovement((p) => ({
                              ...p,
                              [shift.id]: { ...moveState(shift), amount: e.target.value },
                            }))
                          }
                        />
                      </Field>
                      <Field label={text("reason")}>
                        <Input
                          value={moveState(shift).reason}
                          maxLength={500}
                          onChange={(e) =>
                            setMovement((p) => ({
                              ...p,
                              [shift.id]: { ...moveState(shift), reason: e.target.value },
                            }))
                          }
                        />
                      </Field>
                      <Button
                        kind="primary"
                        disabled={busy}
                        onClick={() => void postMovement(shift)}
                      >
                        {text("save")}
                      </Button>
                    </div>
                  )}
                  {summary && (
                    <div className="shift-cash-breakdown">
                      <small>
                        {lang === "ar" ? "المقبوض النقدي" : "Cash payments"}:{" "}
                        {formatMoney(summary.cashPaymentsMinor, shift.currency, lang)}
                      </small>
                      <small>
                        {lang === "ar" ? "الاستردادات النقدية" : "Cash refunds"}:{" "}
                        {formatMoney(summary.cashRefundsMinor, shift.currency, lang)}
                      </small>
                      <small>
                        {lang === "ar" ? "InstaPay المقبوض" : "InstaPay payments"}:{" "}
                        {formatMoney(summary.instapayPaymentsMinor || 0, shift.currency, lang)}
                      </small>
                      <small>
                        {lang === "ar" ? "استردادات InstaPay" : "InstaPay refunds"}:{" "}
                        {formatMoney(summary.instapayRefundsMinor || 0, shift.currency, lang)}
                      </small>
                      <small>
                        {lang === "ar" ? "الإيداعات" : "Cash in"}:{" "}
                        {formatMoney(summary.cashInMinor, shift.currency, lang)}
                      </small>
                      <small>
                        {lang === "ar" ? "السحوبات" : "Cash out"}:{" "}
                        {formatMoney(summary.cashOutMinor, shift.currency, lang)}
                      </small>
                    </div>
                  )}
                </>
              )}
            </Card>
          );
        })}
      </div>

      {closeTarget &&
        (() => {
          const summary = summaries[closeTarget.id];
          if (!summary) return null;
          const actualCash = moneyMinor(cashCount[closeTarget.id], closeTarget.currency);
          const actualInstapay = moneyMinor(instapayCount[closeTarget.id], closeTarget.currency);
          const cashVariance = actualCash - Number(summary.expectedMinor);
          const instapayVariance = actualInstapay - Number(summary.expectedInstapayMinor || 0);
          const state = (variance: number) =>
            variance === 0
              ? {
                  kind: "success" as const,
                  label: lang === "ar" ? "متوازن · لا فرق" : "Balanced · no difference",
                }
              : variance < 0
                ? { kind: "danger" as const, label: lang === "ar" ? "عجز" : "Shortage" }
                : { kind: "info" as const, label: lang === "ar" ? "زيادة" : "Overage" };
          return (
            <div className="modal-backdrop">
              <section
                className="modal-card shift-close-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="shift-close-title"
              >
                <div className="modal-heading">
                  <h2 id="shift-close-title">
                    {lang === "ar" ? "مراجعة تسوية الوردية" : "Review shift reconciliation"} ·{" "}
                    {text(closeTarget.area)}
                  </h2>
                  <Button
                    kind="quiet"
                    aria-label={text("cancel")}
                    onClick={() => setCloseTarget(null)}
                  >
                    ×
                  </Button>
                </div>
                <div className="subtle-note" style={{ fontWeight: 700, marginBottom: 4 }}>
                  {lang === "ar" ? "فُتحت بواسطة" : "Opened by"}:{" "}
                  <strong>
                    {closeTarget.openedByUsername ||
                      closeTarget.openedByName ||
                      closeTarget.openedBy ||
                      "—"}
                  </strong>
                </div>
                <VarianceRow
                  label={text("expectedCash")}
                  expected={summary.expectedMinor}
                  actual={actualCash}
                  variance={cashVariance}
                  state={state(cashVariance)}
                  currency={closeTarget.currency}
                  lang={lang}
                />
                <VarianceRow
                  label={lang === "ar" ? "InstaPay المتوقع" : "Expected InstaPay"}
                  expected={summary.expectedInstapayMinor || 0}
                  actual={actualInstapay}
                  variance={instapayVariance}
                  state={state(instapayVariance)}
                  currency={closeTarget.currency}
                  lang={lang}
                />
                <Alert kind="warning">
                  {lang === "ar"
                    ? "سيتم حفظ العد الفعلي والفرق مع الموظف والوقت في سجل الوردية والتدقيق."
                    : "Actual counts, variances, employee and time will be permanently recorded in the shift and audit history."}
                </Alert>
                <div className="form-actions">
                  <Button kind="danger" loading={busy} onClick={() => void finalizeClose()}>
                    {lang === "ar" ? "تأكيد إغلاق الوردية" : "Confirm shift close"}
                  </Button>
                  <Button kind="quiet" disabled={busy} onClick={() => setCloseTarget(null)}>
                    {text("cancel")}
                  </Button>
                </div>
              </section>
            </div>
          );
        })()}

      <Card className="compact-table">
        <SectionTitle>{lang === "ar" ? "سجل الورديات" : "Shift history"}</SectionTitle>
        {data.shifts.length === 0 ? (
          <EmptyState title={text("noData")} />
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <th>{text("area")}</th>
                <th>{text("status")}</th>
                <th>{lang === "ar" ? "فُتحت بواسطة" : "Opened by"}</th>
                <th>{text("openedAt")}</th>
                <th>{text("currency")}</th>
                <th>{text("expectedCash")}</th>
                <th>{text("actualCash")}</th>
                <th>{lang === "ar" ? "فرق النقد" : "Cash variance"}</th>
                <th>{lang === "ar" ? "المتوقع InstaPay" : "Expected InstaPay"}</th>
                <th>{lang === "ar" ? "الفعلي InstaPay" : "Actual InstaPay"}</th>
                <th>{lang === "ar" ? "فرق InstaPay" : "InstaPay variance"}</th>
                <th>{lang === "ar" ? "إغلاق" : "Closed"}</th>
              </tr>
            </thead>
            <tbody>
              {data.shifts.map((s: any) => (
                <tr key={s.id}>
                  <td>{text(s.area)}</td>
                  <td>
                    <Badge kind={s.status === "open" ? "success" : "neutral"}>
                      {text(s.status)}
                    </Badge>
                  </td>
                  <td>{s.openedByUsername || s.openedByName || s.openedBy || "—"}</td>
                  <td>{formatDate(s.openedAt, lang)}</td>
                  <td>{s.currency}</td>
                  <td>{formatMoney(s.expectedMinor, s.currency, lang)}</td>
                  <td>
                    {s.actualMinor == null ? "—" : formatMoney(s.actualMinor, s.currency, lang)}
                  </td>
                  <td>
                    {s.varianceMinor == null ? (
                      "—"
                    ) : (
                      <Badge
                        kind={
                          s.varianceMinor === 0
                            ? "success"
                            : s.varianceMinor < 0
                              ? "danger"
                              : "info"
                        }
                      >
                        {formatMoney(s.varianceMinor, s.currency, lang)}
                      </Badge>
                    )}
                  </td>
                  <td>{formatMoney(s.expectedInstapayMinor || 0, s.currency, lang)}</td>
                  <td>
                    {s.actualInstapayMinor == null
                      ? "—"
                      : formatMoney(s.actualInstapayMinor, s.currency, lang)}
                  </td>
                  <td>
                    {s.instapayVarianceMinor == null ? (
                      "—"
                    ) : (
                      <Badge
                        kind={
                          s.instapayVarianceMinor === 0
                            ? "success"
                            : s.instapayVarianceMinor < 0
                              ? "danger"
                              : "info"
                        }
                      >
                        {formatMoney(s.instapayVarianceMinor, s.currency, lang)}
                      </Badge>
                    )}
                  </td>
                  <td>{formatDate(s.closedAt, lang)}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>
    </div>
  );
}

function VarianceRow({
  label,
  expected,
  actual,
  variance,
  state,
  currency,
  lang,
}: {
  label: string;
  expected: number;
  actual: number;
  variance: number;
  state: { kind: "success" | "danger" | "info"; label: string };
  currency: string;
  lang: string;
}) {
  return (
    <div className={`shift-variance shift-variance-${state.kind}`}>
      <div>
        <strong>{label}</strong>
        <Badge kind={state.kind}>{state.label}</Badge>
      </div>
      <dl>
        <div>
          <dt>{lang === "ar" ? "المتوقع" : "Expected"}</dt>
          <dd>{formatMoney(expected, currency, lang)}</dd>
        </div>
        <div>
          <dt>{lang === "ar" ? "الفعلي" : "Actual"}</dt>
          <dd>{formatMoney(actual, currency, lang)}</dd>
        </div>
        <div>
          <dt>{lang === "ar" ? "الفرق" : "Variance"}</dt>
          <dd>{formatMoney(variance, currency, lang)}</dd>
        </div>
      </dl>
    </div>
  );
}

export function ReportsView({
  data,
  lang,
  text,
  refresh,
  notify,
  embedded = false,
}: ViewProps & { embedded?: boolean }) {
  const todayIso = data.bootstrap?.businessDate || new Date().toISOString().slice(0, 10);
  const [report, setReport] = useState<any>(data.report || null);
  const [from, setFrom] = useState<string>(data.report?.from || data.report?.date || todayIso);
  const [to, setTo] = useState<string>(data.report?.to || data.report?.date || todayIso);
  const [division, setDivision] = useState("all");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  const rangeCheck = useMemo(() => validateDateRange(from, to), [from, to]);
  const activePreset = useMemo<ReportDatePreset>(
    () => detectDateRangePreset(from, to, todayIso),
    [from, to, todayIso],
  );

  useEffect(() => {
    if (data.report && !report) setReport(data.report);
  }, [data.report, report]);

  useEffect(() => {
    const applyFilter = (action: AiClientActionPayload) => {
      if (action.type !== "navigate") return;
      if (action.reportFrom) setFrom(action.reportFrom);
      if (action.reportTo) setTo(action.reportTo);
      if (action.reportDivision) setDivision(action.reportDivision);
    };
    const queued = consumePendingAiActions(
      (a) => a.type === "navigate" && Boolean(a.reportFrom || a.reportTo || a.reportDivision),
    );
    for (const q of queued) applyFilter(q);

    const onAiAction = (event: Event) => {
      const detail = (event as CustomEvent<AiClientActionPayload>).detail;
      if (!detail || detail.type !== "navigate") return;
      if (!detail.reportFrom && !detail.reportTo && !detail.reportDivision) return;
      consumePendingAiActions(
        (a) => a.type === "navigate" && Boolean(a.reportFrom || a.reportTo || a.reportDivision),
      );
      applyFilter(detail);
    };
    window.addEventListener("pp:ai-action", onAiAction);
    return () => window.removeEventListener("pp:ai-action", onAiAction);
  }, []);

  useEffect(() => {
    if (!from || !to) return;
    if (!rangeCheck.valid) {
      setLoadError(
        rangeCheck.error === "order"
          ? lang === "ar"
            ? "تاريخ البداية يجب أن يكون قبل أو يساوي تاريخ النهاية."
            : "Start date must be on or before end date."
          : rangeCheck.error === "too_large"
            ? lang === "ar"
              ? `لا يمكن أن يتجاوز نطاق التقرير ${MAX_REPORT_RANGE_DAYS} يوماً.`
              : `Report date range cannot exceed ${MAX_REPORT_RANGE_DAYS} days.`
            : lang === "ar"
              ? "يرجى اختيار تاريخ صحيح."
              : "Please select valid dates.",
      );
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api<any>(
      `/api/public/reports/daily?${new URLSearchParams({ from, to, businessType: division })}`,
    )
      .then((result) => {
        if (!cancelled) {
          setReport(result);
          setLoadError("");
        }
      })
      .catch((error: any) => {
        if (!cancelled) {
          setLoadError(error.message || text("error"));
          notify(error.message || text("error"), "error");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [division, from, to, rangeCheck, reloadTick, lang, notify, text]);

  const payments = report?.payments || [];
  const currency = report?.currency || data.bootstrap?.pricing?.currency || "EGP";
  const groupedTotal = (kind: string) => {
    const totals = aggregatePaymentsByCurrency(payments, kind);
    return totals.length
      ? totals.map((x) => formatMoney(x.totalMinor, x.currency, lang)).join(" · ")
      : formatMoney(0, currency, lang);
  };
  const ticketCounts = report?.tickets || [];
  const orderCounts = report?.orders || [];
  const paymentRows: (string | number | null)[][] = [
    [
      lang === "ar" ? "التاريخ" : "Date",
      lang === "ar" ? "القطاع" : "Division",
      lang === "ar" ? "النوع" : "Kind",
      text("paymentMethod"),
      text("currency"),
      text("total"),
      text("count"),
    ],
    ...payments.map((row: any) => [
      `${from} — ${to}`,
      businessTypeTranslationKey(row.business_type),
      row.kind,
      row.method,
      row.currency,
      Number(row.totalMinor),
      Number(row.count),
    ]),
  ];
  const trendRows = (report?.dailyPayments || []).filter((row: any) => row.kind === "payment");
  const maxTrend = Math.max(1, ...trendRows.map((row: any) => Number(row.totalMinor)));
  const dailyTrends: DailyTrendPoint[] = useMemo(() => {
    if (Array.isArray(report?.dailyTrends) && report.dailyTrends.length > 0) {
      return report.dailyTrends;
    }
    const byDay = new Map<string, DailyTrendPoint>();
    for (const row of report?.dailyPayments || []) {
      const day = String(row.day || "");
      if (!day) continue;
      const entry = byDay.get(day) || {
        day,
        kidsCheckins: 0,
        cafeRevenueMinor: 0,
        kidsRevenueMinor: 0,
        cafeOrders: 0,
      };
      const sign = row.kind === "refund" ? -1 : row.kind === "payment" ? 1 : 0;
      const biz = row.businessType || row.business_type;
      if (biz === "cafe_order") entry.cafeRevenueMinor += sign * Number(row.totalMinor || 0);
      if (biz === "kids_ticket") entry.kidsRevenueMinor = (entry.kidsRevenueMinor || 0) + sign * Number(row.totalMinor || 0);
      byDay.set(day, entry);
    }
    return Array.from(byDay.values()).sort((a, b) => a.day.localeCompare(b.day));
  }, [report?.dailyTrends, report?.dailyPayments]);
  const comparison = aggregatePaymentsByCurrency(
    (report?.previousPayments || []).map((row: any) => ({
      ...row,
      kind: row.kind === "refund" ? "refund" : "payment",
    })),
    "payment",
  );
  const download = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const exportCsv = () =>
    download(
      new Blob(
        [
          "\ufeff",
          paymentRows
            .map((row) =>
              row.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(","),
            )
            .join("\r\n"),
        ],
        { type: "text/csv;charset=utf-8" },
      ),
      `playpause-report-${from}-${to}.csv`,
    );
  const exportXlsx = () =>
    download(
      createXlsx([
        [text("reports"), `${from} — ${to}`, `${report?.timezone || "Africa/Cairo"}`],
        [],
        ...paymentRows,
        [],
        [
          lang === "ar" ? "اتجاه الإيراد" : "Revenue trend",
          lang === "ar" ? "القطاع" : "Division",
          text("currency"),
          text("total"),
          text("count"),
        ],
        ...trendRows.map((row: any) => [
          row.day,
          businessTypeTranslationKey(row.businessType),
          row.currency,
          Number(row.totalMinor),
          Number(row.count),
        ]),
        [],
        [lang === "ar" ? "الأصناف الأكثر مبيعاً" : "Top Menu Items", text("count"), text("total")],
        ...(report?.topMenuItems || []).map((x: any) => [
          x.name,
          Number(x.unitsSold),
          Number(x.revenueMinor),
        ]),
        [],
        [
          lang === "ar" ? "حركات المخزون" : "Inventory movements",
          text("itemName"),
          text("unit"),
          lang === "ar" ? "صافي الحركة" : "Net movement",
          text("count"),
        ],
        ...(report?.inventoryMovements || []).map((row: any) => [
          row.type,
          row.itemName,
          row.unit,
          Number(row.delta),
          Number(row.count),
        ]),
      ]),
      `playpause-report-${from}-${to}.xlsx`,
    );

  const exportPdf = () => {
    const escape = (value: unknown) =>
      String(value ?? "").replace(
        /[&<>"']/g,
        (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
      );
    const body = payments
      .map(
        (row: any) =>
          `<tr><td>${escape(businessTypeTranslationKey(row.business_type))}</td><td>${escape(row.kind)}</td><td>${escape(row.method)}</td><td>${escape(row.currency)}</td><td>${escape(row.totalMinor)}</td><td>${escape(row.count)}</td></tr>`,
      )
      .join("");
    const markup = `<div dir="${lang === "ar" ? "rtl" : "ltr"}" style="font:14px Arial,sans-serif;margin:20px;color:#172033"><style>table{width:100%;border-collapse:collapse;margin-top:20px}th,td{padding:9px;border:1px solid #ccd2dc;text-align:start}th{background:#edf1f7}@media print{body{margin:0}}</style><h1>PLAYPAUSE · ${escape(text("reports"))}</h1><small style="color:#667085">${escape(from)} — ${escape(to)} · ${escape(report?.timezone || "Africa/Cairo")}</small><table><thead><tr><th>${escape(lang === "ar" ? "القطاع" : "Division")}</th><th>${escape(lang === "ar" ? "النوع" : "Kind")}</th><th>${escape(text("paymentMethod"))}</th><th>${escape(text("currency"))}</th><th>${escape(text("total"))}</th><th>${escape(text("count"))}</th></tr></thead><tbody>${body}</tbody></table></div>`;
    const ok = openReceiptPrint(markup, `PLAYPAUSE · ${text("reports")}`);
    notify(
      ok
        ? lang === "ar"
          ? "تم تجهيز التقرير للطباعة."
          : "Report prepared for print."
        : lang === "ar"
          ? "تعذر فتح نافذة الطباعة."
          : "Could not open print dialog.",
      ok ? "info" : "warning",
    );
  };

  const setPreset = (preset: Exclude<ReportDatePreset, "custom">) => {
    const next = computeDateRangePreset(preset, todayIso);
    setFrom(next.from);
    setTo(next.to);
    setLoadError("");
  };

  const handleRefreshReport = () => {
    setReloadTick((t) => t + 1);
    void refresh();
  };

  const presetItems: Array<{ key: Exclude<ReportDatePreset, "custom">; ar: string; en: string }> = [
    { key: "today", ar: "اليوم", en: "Today" },
    { key: "yesterday", ar: "أمس", en: "Yesterday" },
    { key: "7d", ar: "7 أيام", en: "7 Days" },
    { key: "30d", ar: "30 يوماً", en: "30 Days" },
    { key: "month", ar: "هذا الشهر", en: "This Month" },
    { key: "lastMonth", ar: "الشهر الماضي", en: "Last Month" },
    { key: "year", ar: "هذا العام", en: "This Year" },
  ];

  return (
    <div className="view-stack" id={embedded ? "dashboard-reports" : undefined}>
      {embedded ? (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: "1.18rem", fontWeight: 900 }}>
              {text("integratedReports")}
            </h2>
            <small className="subtle-note">
              {from} — {to} ·{" "}
              {report?.timezone || data.bootstrap?.pricing?.timezone || "Africa/Cairo"}
            </small>
          </div>
          <div className="inline-actions">
            <Button kind="quiet" disabled={loading} onClick={handleRefreshReport}>
              <RefreshCw size={15} />
              {text("refresh")}
            </Button>
            <Button kind="secondary" disabled={!report || loading} onClick={exportCsv}>
              <Download size={15} />
              CSV
            </Button>
            <Button kind="secondary" disabled={!report || loading} onClick={exportXlsx}>
              <FileSpreadsheet size={15} />
              Excel
            </Button>
            <Button kind="secondary" disabled={!report || loading} onClick={exportPdf}>
              <Printer size={15} />
              PDF
            </Button>
          </div>
        </div>
      ) : (
        <PageHeader
          title={text("reports")}
          subtitle={`${text("report")} · ${from} — ${to} · ${report?.timezone || data.bootstrap?.pricing?.timezone || "Africa/Cairo"}`}
          action={
            <div className="inline-actions">
              <Button kind="quiet" disabled={loading} onClick={handleRefreshReport}>
                <RefreshCw size={15} />
                {text("refresh")}
              </Button>
              <Button kind="secondary" disabled={!report || loading} onClick={exportCsv}>
                <Download size={15} />
                CSV
              </Button>
              <Button kind="secondary" disabled={!report || loading} onClick={exportXlsx}>
                <FileSpreadsheet size={15} />
                Excel
              </Button>
              <Button kind="secondary" disabled={!report || loading} onClick={exportPdf}>
                <Printer size={15} />
                PDF
              </Button>
            </div>
          }
        />
      )}
      <Card>
        <SectionTitle
          extra={
            rangeCheck.valid ? (
              <Badge kind="info">
                {rangeCheck.days}{" "}
                {lang === "ar" ? (rangeCheck.days === 1 ? "يوم" : "أيام") : rangeCheck.days === 1 ? "day" : "days"}
              </Badge>
            ) : null
          }
        >
          {lang === "ar" ? "نطاق التقرير" : "Report date range & filters"}
        </SectionTitle>
        <div className="report-filters">
          <Field label={lang === "ar" ? "من تاريخ" : "From date"}>
            <Input
              type="date"
              value={from}
              max={to || undefined}
              onChange={(event) => {
                const nextFrom = event.target.value;
                setFrom(nextFrom);
                if (nextFrom && to && nextFrom > to) setTo(nextFrom);
              }}
            />
          </Field>
          <Field label={lang === "ar" ? "إلى تاريخ" : "To date"}>
            <Input
              type="date"
              value={to}
              min={from || undefined}
              onChange={(event) => {
                const nextTo = event.target.value;
                setTo(nextTo);
                if (nextTo && from && nextTo < from) setFrom(nextTo);
              }}
            />
          </Field>
          <Field label={lang === "ar" ? "القطاع" : "Division"}>
            <Select value={division} onChange={(event) => setDivision(event.target.value)}>
              <option value="all">{lang === "ar" ? "كل القطاعات" : "All divisions"}</option>
              <option value="kids_ticket">{text("kids")}</option>
              <option value="cafe_order">{text("cafe")}</option>
            </Select>
          </Field>
        </div>
        <div
          className="report-presets"
          role="group"
          aria-label={lang === "ar" ? "نطاقات زمنية سريعة" : "Quick date ranges"}
        >
          {presetItems.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`dash-period-btn${activePreset === item.key ? " active" : ""}`}
              aria-pressed={activePreset === item.key}
              onClick={() => setPreset(item.key)}
            >
              {lang === "ar" ? item.ar : item.en}
            </button>
          ))}
          {activePreset === "custom" && (
            <span className="report-custom-pill">
              {lang === "ar" ? "نطاق مخصص" : "Custom range"}
            </span>
          )}
        </div>
        {loadError && <Alert kind="error">{loadError}</Alert>}
        {loading && (
          <small role="status">
            {lang === "ar"
              ? "جارٍ تحديث التقرير من السجلات المحفوظة…"
              : "Refreshing report from persisted records…"}
          </small>
        )}
      </Card>

      {!report && !loadError ? (
        <EmptyState title={lang === "ar" ? "جارٍ تحميل التقرير" : "Loading report"} />
      ) : (
        report && (
          <>
            <div className="stats-grid report-stats">
              <Kpi
                label={lang === "ar" ? "المدفوعات المسجلة" : "Recorded payments"}
                value={groupedTotal("payment")}
                detail={`${payments.filter((x: any) => x.kind === "payment").reduce((s: number, x: any) => s + Number(x.count), 0)} ${lang === "ar" ? "حركة" : "transactions"}`}
              />
              <Kpi
                label={text("refund")}
                value={groupedTotal("refund")}
                detail={`${payments.filter((x: any) => x.kind === "refund").reduce((s: number, x: any) => s + Number(x.count), 0)} ${lang === "ar" ? "حركة" : "transactions"}`}
              />
              <Kpi
                label={text("tickets")}
                value={String(ticketCounts.reduce((s: number, x: any) => s + Number(x.count), 0))}
                detail={
                  ticketCounts.map((x: any) => `${text(x.status)} ${x.count}`).join(" · ") || "—"
                }
              />
              <Kpi
                label={text("orders")}
                value={String(orderCounts.reduce((s: number, x: any) => s + Number(x.count), 0))}
                detail={
                  orderCounts.map((x: any) => `${text(x.status)} ${x.count}`).join(" · ") || "—"
                }
              />
            </div>

            <Card className="pp-trends-card">
              <Suspense
                fallback={
                  <div className="pp-trends-skeleton" role="status">
                    {lang === "ar" ? "جارٍ تحميل المخطط التفاعلي…" : "Loading interactive chart…"}
                  </div>
                }
              >
                <ReportsTrendsChart
                  data={dailyTrends}
                  currency={currency}
                  lang={lang}
                  trendRange={report?.trendRange || null}
                />
              </Suspense>
            </Card>

            <Card>
              <SectionTitle>
                <BarChart3 size={17} />
                {lang === "ar" ? "اتجاه الإيرادات المسجلة" : "Recorded revenue trend"}
              </SectionTitle>
              {trendRows.length === 0 ? (
                <EmptyState
                  title={
                    lang === "ar"
                      ? "لا توجد إيرادات مسجلة في النطاق"
                      : "No recorded revenue in this range"
                  }
                />
              ) : (
                <div className="report-trend">
                  {trendRows.map((row: any, index: number) => (
                    <div
                      className="report-trend-row"
                      key={`${row.day}-${row.businessType}-${row.currency}-${index}`}
                    >
                      <span>
                        {row.day} · {text(businessTypeTranslationKey(row.businessType))} ·{" "}
                        {row.currency}
                      </span>
                      <div className="report-trend-track">
                        <i
                          style={{
                            width: `${Math.max(3, (Number(row.totalMinor) / maxTrend) * 100)}%`,
                          }}
                        />
                      </div>
                      <b>{formatMoney(Number(row.totalMinor), row.currency, lang)}</b>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <div className="dashboard-grid">
              <Card>
                <SectionTitle>
                  {lang === "ar" ? "مقارنة الفترة السابقة" : "Previous-period comparison"}
                </SectionTitle>
                <small>
                  {report.previousFrom} — {report.previousTo}
                </small>
                {aggregatePaymentsByCurrency(payments, "payment").map((current) => {
                  const prior =
                    comparison.find((entry) => entry.currency === current.currency)?.totalMinor ||
                    0;
                  const change = prior ? ((current.totalMinor - prior) / prior) * 100 : null;
                  return (
                    <div className="payment-row" key={current.currency}>
                      <span>{current.currency}</span>
                      <strong>
                        {change === null
                          ? lang === "ar"
                            ? "لا توجد فترة أساس للمقارنة"
                            : "No previous-period baseline"
                          : `${change > 0 ? "+" : ""}${change.toFixed(1)}%`}
                      </strong>
                      <small>
                        {formatMoney(current.totalMinor, current.currency, lang)} /{" "}
                        {formatMoney(prior, current.currency, lang)}
                      </small>
                    </div>
                  );
                })}
              </Card>

              <Card>
                <SectionTitle>
                  {lang === "ar" ? "تحليلات ذكية وموثقة من البيانات" : "Verified Business Insights"}
                </SectionTitle>
                {(report.expandedInsights || []).length > 0 ? (
                  <div className="stack" style={{ gap: "8px" }}>
                    {(report.expandedInsights || []).map((ins: any, idx: number) => (
                      <div
                        key={`${ins.key}-${idx}`}
                        className="payment-row"
                        style={{ alignItems: "flex-start", flexDirection: "column", gap: "4px" }}
                      >
                        <div
                          className="inline-actions"
                          style={{ justifyContent: "space-between", width: "100%" }}
                        >
                          <strong>{lang === "ar" ? ins.titleAr : ins.titleEn}</strong>
                          <Badge
                            kind={
                              ins.epistemic === "verified_record"
                                ? "success"
                                : ins.epistemic === "calculated_metric"
                                  ? "info"
                                  : "warning"
                            }
                          >
                            {ins.epistemic}
                          </Badge>
                        </div>
                        <small>{lang === "ar" ? ins.detailAr : ins.detailEn}</small>
                      </div>
                    ))}
                  </div>
                ) : (
                  (report.insights || []).map((insight: any, index: number) => (
                    <div className="payment-row" key={`${insight.key}-${index}`}>
                      <span>
                        {insight.key === "divisionRevenue"
                          ? `${text("kids")} / ${text("cafe")} · ${insight.values.currency}`
                          : insight.key}
                      </span>
                      <strong>{insight.values?.count || ""}</strong>
                    </div>
                  ))
                )}
              </Card>
            </div>

            <div className="dashboard-grid">
              <Card>
                <SectionTitle>
                  {lang === "ar" ? "الأصناف الأكثر مبيعاً في المقهى" : "Top Café Sellers"}
                </SectionTitle>
                {(report.topMenuItems || []).length === 0 ? (
                  <EmptyState title={text("noData")} />
                ) : (
                  <div className="stack" style={{ gap: "6px" }}>
                    {(report.topMenuItems || []).slice(0, 8).map((item: any, idx: number) => (
                      <div className="payment-row" key={`${item.name}-${idx}`}>
                        <span>
                          {item.name} ({item.unitsSold})
                        </span>
                        <strong>
                          {formatMoney(Number(item.revenueMinor || 0), currency, lang)}
                        </strong>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
              <Card>
                <SectionTitle>
                  {lang === "ar" ? "حركات المخزون والفقد" : "Inventory & Waste Signals"}
                </SectionTitle>
                {(report.inventoryMovements || []).slice(0, 8).map((row: any, index: number) => (
                  <div className="payment-row" key={`${row.itemName}-${row.type}-${index}`}>
                    <span>
                      {row.itemName} · {row.type}
                    </span>
                    <strong>
                      {row.delta} {row.unit}
                    </strong>
                  </div>
                ))}
                {!(report.inventoryMovements || []).length && <EmptyState title={text("noData")} />}
              </Card>
            </div>

            <Card>
              <SectionTitle>
                {lang === "ar" ? "تفاصيل حركات الدفع المحفوظة" : "Persisted financial movements"}
              </SectionTitle>
              {payments.length === 0 ? (
                <EmptyState
                  title={lang === "ar" ? "لا توجد حركات في النطاق" : "No payments in this range"}
                />
              ) : (
                <TableWrap>
                  <thead>
                    <tr>
                      <th>{lang === "ar" ? "القطاع" : "Division"}</th>
                      <th>{text("action")}</th>
                      <th>{text("paymentMethod")}</th>
                      <th>{text("currency")}</th>
                      <th>{text("count")}</th>
                      <th>{text("total")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((x: any, index: number) => (
                      <tr key={`${x.business_type}-${x.kind}-${x.method}-${x.currency}-${index}`}>
                        <td>{text(businessTypeTranslationKey(x.business_type))}</td>
                        <td>
                          <Badge kind={x.kind === "refund" ? "warning" : "success"}>{x.kind}</Badge>
                        </td>
                        <td>{text(x.method)}</td>
                        <td>{x.currency}</td>
                        <td>{x.count}</td>
                        <td>{formatMoney(Number(x.totalMinor), x.currency, lang)}</td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
              )}
            </Card>
          </>
        )
      )}
    </div>
  );
}

function Kpi({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <Card className="stat-card">
      <div className="stat-copy">
        <small>{label}</small>
        <strong>{value}</strong>
        <span>{detail}</span>
      </div>
    </Card>
  );
}

export function TeamView({ user, data, lang, text, refresh, notify }: ViewProps) {
  const [confirmTarget, setConfirmTarget] = useState<{
    id: string;
    role: string;
    active: boolean;
  } | null>(null);
  const [permTarget, setPermTarget] = useState<any | null>(null);
  const [permDraft, setPermDraft] = useState<Record<PermissionKey, boolean>>(
    {} as Record<PermissionKey, boolean>,
  );
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<any>, success: string) => {
    setBusy(true);
    try {
      const result = await fn();
      notify(success, "success");
      await refresh();
      return result;
    } catch (error: any) {
      notify(error.message || "The server did not confirm this operation.", "error");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const openPermEditor = (target: any) => {
    const resolved = resolveUserPermissions(
      target.role as StaffRole,
      Boolean(target.is_owner ?? target.isOwner),
      target.customPermissions ?? target.permissions_json,
    );
    const map = {} as Record<PermissionKey, boolean>;
    for (const def of PERMISSION_CATALOG) {
      map[def.key] = resolved.includes(def.key);
    }
    setPermDraft(map);
    setPermTarget(target);
  };

  const savePermissions = async (resetToDefault = false) => {
    if (!permTarget) return;
    let payloadPermissions: CustomPermissionsMap | null = null;
    if (!resetToDefault) {
      const roleDefaults = new Set(DEFAULT_ROLE_PERMISSIONS[permTarget.role as StaffRole] || []);
      const overrides: CustomPermissionsMap = {};
      for (const def of PERMISSION_CATALOG) {
        const wanted = Boolean(permDraft[def.key]);
        const isDefault = roleDefaults.has(def.key);
        if (wanted !== isDefault) {
          overrides[def.key] = wanted;
        }
      }
      payloadPermissions = Object.keys(overrides).length ? overrides : null;
    }
    const res = await run(
      () =>
        api(`/api/public/team/users/${permTarget.id}`, {
          method: "PATCH",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            role: permTarget.role,
            active: Boolean(permTarget.active),
            expectedSessionVersion: Number(
              permTarget.sessionVersion ?? permTarget.session_version ?? 1,
            ),
            permissions: payloadPermissions,
          }),
        }),
      resetToDefault
        ? lang === "ar"
          ? "تمت استعادة الصلاحيات الافتراضية للدور."
          : "Permissions reset to role defaults."
        : lang === "ar"
          ? "تم حفظ الصلاحيات المخصصة وتفعيلها على الخادم."
          : "Custom permissions saved and enforced on server.",
    );
    if (res) setPermTarget(null);
  };

  const updateUser = async (
    target: any,
    nextRole: string,
    active: boolean,
    skipConfirm = false,
  ) => {
    if (target.id === user.id && !active) {
      return notify(
        lang === "ar"
          ? "لا يمكن تعطيل جلستك الحالية من هذه الشاشة."
          : "You cannot deactivate your current session from this screen.",
        "error",
      );
    }
    if (
      !skipConfirm &&
      (confirmTarget?.id !== target.id ||
        confirmTarget?.role !== nextRole ||
        confirmTarget?.active !== active)
    ) {
      setConfirmTarget({ id: target.id, role: nextRole, active });
      return;
    }
    setConfirmTarget(null);
    await run(
      () =>
        api(`/api/public/team/users/${target.id}`, {
          method: "PATCH",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({
            role: nextRole,
            active,
            expectedSessionVersion: Number(target.sessionVersion ?? target.session_version ?? 1),
          }),
        }),
      lang === "ar" ? "تم تحديث صلاحيات المستخدم." : "User access updated.",
    );
  };

  return (
    <div className="view-stack">
      <PageHeader
        title={text("team")}
        subtitle={
          lang === "ar"
            ? "تُربط الصلاحية بالهوية الموثقة وتُنفذ على الخادم مع تحكم دقيق لكل موظف."
            : "Granular permissions bound to authenticated identity and enforced server-side."
        }
        action={
          <Badge kind="info">
            <Shield size={15} />
            {data.users.filter((x: any) => x.active).length}{" "}
            {lang === "ar" ? "حساب نشط" : "active accounts"}
          </Badge>
        }
      />
      <LocalAccountPanel
        mode="management"
        user={user}
        data={data}
        lang={lang}
        text={text}
        refresh={refresh}
        notify={notify}
      />
      <Card>
        <SectionTitle>
          {lang === "ar" ? "الحسابات والصلاحيات" : "Accounts and permissions"}
        </SectionTitle>
        {confirmTarget && (
          <Alert kind="warning">
            <div
              className="inline-actions"
              style={{ justifyContent: "space-between", width: "100%" }}
            >
              <span>
                {lang === "ar"
                  ? "تأكيد تعديل صلاحية أو حالة هذا الموظف؟"
                  : "Confirm updating access for this staff account?"}
              </span>
              <div className="inline-actions">
                <Button
                  kind="danger"
                  loading={busy}
                  onClick={() => {
                    const target = data.users.find((u: any) => u.id === confirmTarget.id);
                    if (target)
                      void updateUser(target, confirmTarget.role, confirmTarget.active, true);
                  }}
                >
                  {lang === "ar" ? "تأكيد" : "Confirm"}
                </Button>
                <Button kind="quiet" onClick={() => setConfirmTarget(null)}>
                  {text("cancel")}
                </Button>
              </div>
            </div>
          </Alert>
        )}
        {data.users.length === 0 ? (
          <EmptyState title={text("noData")} />
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <th>{text("name")}</th>
                <th>{lang === "ar" ? "اسم المستخدم" : "Username"}</th>
                <th>{text("role")}</th>
                <th>{lang === "ar" ? "الصلاحيات" : "Permissions"}</th>
                <th>{text("status")}</th>
                <th>{lang === "ar" ? "آخر تحديث" : "Updated"}</th>
                <th>{text("action")}</th>
              </tr>
            </thead>
            <tbody>
              {data.users.map((target: any) => {
                const isTargetOwner = Boolean(target.is_owner ?? target.isOwner);
                const resolvedPerms = resolveUserPermissions(
                  target.role as StaffRole,
                  isTargetOwner,
                  target.customPermissions ?? target.permissions_json,
                );
                const hasCustom = Boolean(
                  target.customPermissions ||
                  (target.permissions_json && Object.keys(target.permissions_json || {}).length),
                );
                const canEditPerms =
                  !isTargetOwner &&
                  target.id !== user.id &&
                  (Boolean(user.isOwner) || target.role !== "management");
                return (
                  <tr key={target.id}>
                    <td>
                      {target.display_name || target.email}
                      {target.id === user.id && <small> · {lang === "ar" ? "أنت" : "You"}</small>}
                      {isTargetOwner && (
                        <span style={{ marginInlineStart: 6 }}>
                          <Badge kind="info">{lang === "ar" ? "المالك" : "Owner"}</Badge>
                        </span>
                      )}
                    </td>
                    <td>{target.username || target.email}</td>
                    <td>
                      <Select
                        aria-label={`${text("role")} ${target.email}`}
                        value={target.role}
                        onChange={(e) =>
                          void updateUser(target, e.target.value, Boolean(target.active), true)
                        }
                        disabled={
                          !target.active ||
                          target.id === user.id ||
                          isTargetOwner ||
                          (!user.isOwner && target.role === "management")
                        }
                      >
                        {user.isOwner && <option value="management">{text("manager")}</option>}
                        <option value="kids_cashier">{text("kids_cashier")}</option>
                        <option value="cafe_cashier">{text("cafe_cashier")}</option>
                      </Select>
                    </td>
                    <td>
                      <div className="inline-actions" style={{ gap: 6 }}>
                        <Badge kind={isTargetOwner ? "success" : hasCustom ? "warning" : "neutral"}>
                          {isTargetOwner
                            ? lang === "ar"
                              ? "كامل الصلاحيات"
                              : "Full Owner"
                            : `${resolvedPerms.length}/${PERMISSION_CATALOG.length}${hasCustom ? (lang === "ar" ? " · مخصص" : " · Custom") : ""}`}
                        </Badge>
                        {canEditPerms && (
                          <Button
                            kind="quiet"
                            disabled={busy}
                            onClick={() => openPermEditor(target)}
                            style={{ minHeight: 32, padding: "4px 10px", fontSize: "0.75rem" }}
                          >
                            <SlidersHorizontal size={13} />
                            {lang === "ar" ? "تخصيص" : "Customize"}
                          </Button>
                        )}
                      </div>
                    </td>
                    <td>
                      <Badge kind={target.active ? "success" : "neutral"}>
                        {target.active ? text("active") : text("inactive")}
                      </Badge>
                    </td>
                    <td>{formatDate(target.updated_at, lang)}</td>
                    <td>
                      <Button
                        kind={target.active ? "danger" : "secondary"}
                        disabled={busy || target.id === user.id || isTargetOwner}
                        onClick={() => void updateUser(target, target.role, !target.active)}
                      >
                        {text(target.active ? "deactivate" : "activate")}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </TableWrap>
        )}
      </Card>

      {permTarget && (
        <div
          className="kids-centered-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={lang === "ar" ? "تخصيص صلاحيات الموظف" : "Customize Employee Permissions"}
          onClick={(e) => {
            if (e.target === e.currentTarget) setPermTarget(null);
          }}
        >
          <div className="rbac-modal-card">
            <div className="rbac-modal-head">
              <div>
                <h3>
                  <Shield size={18} />
                  {lang === "ar" ? "تخصيص صلاحيات الموظف" : "Customize Employee Permissions"}
                </h3>
                <small className="subtle-note">
                  {permTarget.display_name || permTarget.username} · {text(permTarget.role)}
                </small>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label={text("close")}
                onClick={() => setPermTarget(null)}
              >
                <X size={16} />
              </button>
            </div>

            <div className="rbac-groups-scroll">
              {PERMISSION_GROUPS.map((group) => {
                const defs = PERMISSION_CATALOG.filter((d) => d.group === group.key);
                return (
                  <div key={group.key} className="rbac-group-box">
                    <h4>{lang === "ar" ? group.labelAr : group.labelEn}</h4>
                    <div className="rbac-perm-list">
                      {defs.map((def) => {
                        const checked = Boolean(permDraft[def.key]);
                        const lockedForActor = Boolean(
                          !user.isOwner && OWNER_ONLY_PERMISSIONS.has(def.key),
                        );
                        return (
                          <label
                            key={def.key}
                            className={`rbac-perm-row${checked ? " is-on" : ""}${lockedForActor ? " is-locked" : ""}`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={lockedForActor}
                              onChange={(e) =>
                                setPermDraft((prev) => ({ ...prev, [def.key]: e.target.checked }))
                              }
                            />
                            <div>
                              <strong>
                                {lang === "ar" ? def.labelAr : def.labelEn}
                                {def.ownerOnly && (
                                  <span className="rbac-owner-tag">
                                    {lang === "ar" ? "للمالك" : "Owner"}
                                  </span>
                                )}
                              </strong>
                              <small>{lang === "ar" ? def.descriptionAr : def.descriptionEn}</small>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="rbac-modal-foot">
              <Button kind="quiet" disabled={busy} onClick={() => void savePermissions(true)}>
                <RotateCcw size={14} />
                {lang === "ar" ? "استعادة افتراضي الدور" : "Reset to Role Defaults"}
              </Button>
              <div className="inline-actions">
                <Button kind="quiet" disabled={busy} onClick={() => setPermTarget(null)}>
                  {text("cancel")}
                </Button>
                <Button kind="primary" loading={busy} onClick={() => void savePermissions(false)}>
                  {lang === "ar" ? "حفظ الصلاحيات" : "Save Permissions"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function MessagesView({
  user,
  data,
  lang,
  text,
  refresh,
  notify,
  onlineStaff = [],
}: ViewProps) {
  const [channel, setChannel] = useState<"team" | "kids" | "cafe">(
    user.role === "cafe_cashier" ? "cafe" : user.role === "kids_cashier" ? "kids" : "team",
  );
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const channels =
    user.role === "management"
      ? (["team", "kids", "cafe"] as const)
      : (["team", user.role === "kids_cashier" ? "kids" : "cafe"] as const);
  const filtered = data.messages.filter((x: any) => x.channel === channel);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const message = body.trim();
    if (!message) return;
    setBusy(true);
    try {
      await api("/api/public/messages", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({ channel, body: message }),
      });
      setBody("");
      notify(
        lang === "ar"
          ? "تم حفظ الرسالة وإرسال إشعار للفريق."
          : "Message saved and delivered to the authorized team.",
        "success",
      );
      await refresh();
    } catch (error: any) {
      notify(error.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="view-stack">
      <PageHeader
        title={text("messages")}
        subtitle={
          lang === "ar"
            ? "رسائل دائمة حسب الدور والقناة؛ تصل التنبيهات مباشرة."
            : "Durable role-scoped channel messages and live staff Presence."
        }
        action={
          <Badge kind="info">
            {onlineStaff.length} {lang === "ar" ? "متصل الآن" : "online"} · {filtered.length}{" "}
            {lang === "ar" ? "رسالة" : "messages"}
          </Badge>
        }
      />
      <Card>
        <div className="message-toolbar">
          <SectionTitle>
            <MessageCircle size={17} />
            {text("messages")}
          </SectionTitle>
          <Field label={text("channel")}>
            <Select value={channel} onChange={(e) => setChannel(e.target.value as any)}>
              {channels.map((x) => (
                <option value={x} key={x}>
                  {text(`${x}Channel`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <form className="message-compose" onSubmit={send}>
          <Field label={text("message")}>
            <textarea
              className="control message-textarea"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={2000}
              rows={3}
              required
            />
          </Field>
          <Button type="submit" loading={busy} disabled={!body.trim()}>
            {text("sendMessage")}
          </Button>
        </form>
        {filtered.length === 0 ? (
          <EmptyState title={text("noData")} />
        ) : (
          <div className="message-list">
            {filtered.map((m: any) => (
              <article className="message-card" key={m.id}>
                <div className="message-avatar">
                  {String(m.senderName || m.sender_name || "?")
                    .slice(0, 1)
                    .toUpperCase()}
                </div>
                <div>
                  <div className="message-head">
                    <b>{m.senderName || m.sender_name || text("team")}</b>
                    <small>{formatDate(m.createdAt || m.created_at, lang)}</small>
                    <Badge kind="neutral">{text(`${m.channel}Channel`)}</Badge>
                  </div>
                  <p>{m.body}</p>
                </div>
              </article>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

export function SettingsView({
  user,
  data,
  lang,
  text,
  refresh,
  notify,
  theme,
  dark,
  setTheme,
  setDark,
  setLang,
}: ViewProps & {
  theme: Theme;
  dark: boolean;
  setTheme: (value: Theme) => void;
  setDark: (value: boolean) => void;
  setLang: (value: Language) => void;
}) {
  const bootstrapCharges = data.bootstrap?.cafeCharges;
  const [charges, setCharges] = useState<{
    serviceEnabled: boolean;
    servicePercent: number | string;
    vatEnabled: boolean;
    vatPercent: number | string;
    kidsVatEnabled: boolean;
    kidsVatPercent: number | string;
    version: number;
  } | null>(() =>
    bootstrapCharges
      ? {
          serviceEnabled: Boolean(bootstrapCharges.serviceEnabled),
          servicePercent: bootstrapCharges.servicePercent ?? 12,
          vatEnabled: Boolean(bootstrapCharges.vatEnabled),
          vatPercent: bootstrapCharges.vatPercent ?? 14,
          kidsVatEnabled: Boolean(bootstrapCharges.kidsVatEnabled),
          kidsVatPercent: bootstrapCharges.kidsVatPercent ?? 14,
          version: Number(bootstrapCharges.version || 1),
        }
      : null,
  );
  const [chargesBusy, setChargesBusy] = useState(false);
  const [chargesLoadError, setChargesLoadError] = useState("");

  const loadGlobalCharges = async () => {
    if (user.role !== "management") return;
    try {
      const result = await api<any>("/api/public/settings/charges");
      setCharges({
        serviceEnabled: Boolean(result.charges?.serviceEnabled),
        servicePercent: result.charges?.servicePercent ?? 12,
        vatEnabled: Boolean(result.charges?.vatEnabled),
        vatPercent: result.charges?.vatPercent ?? 14,
        kidsVatEnabled: Boolean(result.charges?.kidsVatEnabled),
        kidsVatPercent: result.charges?.kidsVatPercent ?? 14,
        version: Number(result.charges?.version || 1),
      });
      setChargesLoadError("");
    } catch (error: any) {
      const message = error.message || text("error");
      setChargesLoadError(message);
    }
  };

  useEffect(() => {
    if (user.role !== "management") return;
    let cancelled = false;
    api<any>("/api/public/settings/charges")
      .then((result) => {
        if (!cancelled) {
          setCharges({
            serviceEnabled: Boolean(result.charges?.serviceEnabled),
            servicePercent: result.charges?.servicePercent ?? 12,
            vatEnabled: Boolean(result.charges?.vatEnabled),
            vatPercent: result.charges?.vatPercent ?? 14,
            kidsVatEnabled: Boolean(result.charges?.kidsVatEnabled),
            kidsVatPercent: result.charges?.kidsVatPercent ?? 14,
            version: Number(result.charges?.version || 1),
          });
          setChargesLoadError("");
        }
      })
      .catch((error: any) => {
        if (!cancelled) {
          const message = error.message || text("error");
          setChargesLoadError(message);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user.role, text]);

  const saveGlobalCharges = async (event: FormEvent) => {
    event.preventDefault();
    if (!charges) return;
    const servicePercent = Number(charges.servicePercent);
    const vatPercent = Number(charges.vatPercent);
    const kidsVatPercent = Number(charges.kidsVatPercent);
    if (
      !Number.isFinite(servicePercent) ||
      servicePercent < 0 ||
      servicePercent > 100 ||
      !Number.isFinite(vatPercent) ||
      vatPercent < 0 ||
      vatPercent > 100 ||
      !Number.isFinite(kidsVatPercent) ||
      kidsVatPercent < 0 ||
      kidsVatPercent > 100
    ) {
      notify(
        lang === "ar"
          ? "يرجى إدخال نسب ضرائب وخدمة صحيحة بين 0 و 100."
          : "Please enter valid tax & service percentages between 0 and 100.",
        "error",
      );
      return;
    }
    setChargesBusy(true);
    try {
      const result = await api<any>("/api/public/settings/charges", {
        method: "PATCH",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({
          expectedVersion: charges.version,
          serviceEnabled: charges.serviceEnabled,
          servicePercent,
          vatEnabled: charges.vatEnabled,
          vatPercent,
          kidsVatEnabled: charges.kidsVatEnabled,
          kidsVatPercent,
        }),
      });
      setCharges({
        serviceEnabled: Boolean(result.charges?.serviceEnabled),
        servicePercent: result.charges?.servicePercent ?? servicePercent,
        vatEnabled: Boolean(result.charges?.vatEnabled),
        vatPercent: result.charges?.vatPercent ?? vatPercent,
        kidsVatEnabled: Boolean(result.charges?.kidsVatEnabled),
        kidsVatPercent: result.charges?.kidsVatPercent ?? kidsVatPercent,
        version: Number(result.charges?.version || charges.version + 1),
      });
      setChargesLoadError("");
      notify(
        lang === "ar"
          ? "تم حفظ إعدادات الضرائب ورسوم الخدمة العامة."
          : "Global financial & tax settings saved.",
        "success",
      );
      await refresh();
    } catch (error: any) {
      notify(error.message || text("error"), "error");
    } finally {
      setChargesBusy(false);
    }
  };

  return (
    <div className="view-stack">
      <PageHeader
        title={text("settings")}
        subtitle={
          lang === "ar"
            ? "تفضيلات اللغة والمظهر محلية لهذا الجهاز، بينما إعدادات الضرائب ورسوم الخدمة مشتركة على مستوى النظام."
            : "Appearance and language preferences apply to this device; tax and service charge settings apply globally."
        }
      />

      <Card>
        <SectionTitle>{text("theme")}</SectionTitle>
        <div className="settings-row">
          <div>
            <b>
              {lang === "ar"
                ? "المظهر الموحد (البيج النهاري / الأسود الداكن)"
                : "Appearance (Beige Light / Black Dark)"}
            </b>
            <small>
              {lang === "ar"
                ? "خلفية بيج كاملة في الوضع النهاري (#F3EAD5) وخلفية سوداء كاملة في الوضع الداكن (#000000)."
                : "Complete warm beige canvas in Light mode (#F3EAD5) and pure black canvas in Dark mode (#000000)."}
            </small>
          </div>
          <label className="toggle-control">
            <input type="checkbox" checked={dark} onChange={(e) => setDark(e.target.checked)} />
            <span>
              {dark
                ? lang === "ar"
                  ? "الوضع الأسود الداكن"
                  : "Black Dark"
                : lang === "ar"
                  ? "الوضع البيج النهاري"
                  : "Beige Light"}
            </span>
          </label>
        </div>

        <div className="settings-row">
          <div>
            <b>{text("language")}</b>
            <small>
              {lang === "ar"
                ? "العربية (RTL) هي اللغة الافتراضية، مع التبديل الفوري إلى الإنجليزية."
                : "Arabic (RTL) is default, with instant switch to English (LTR)."}
            </small>
          </div>
          <Button kind="secondary" onClick={() => setLang(lang === "ar" ? "en" : "ar")}>
            {lang === "ar" ? "Switch to English" : "التحويل إلى العربية"}
          </Button>
        </div>
      </Card>

      {user.role === "management" && (
        <Card>
          <SectionTitle>
            {lang === "ar"
              ? "الإعدادات المالية والضرائب (المقهى ومنطقة الأطفال)"
              : "Global Financial & Tax Controls (Café & Kids Area)"}
          </SectionTitle>
          <Alert kind="info">
            {lang === "ar"
              ? "ملاحظة: تغيير هذه المفاتيح يؤثر على الفواتير والتذاكر الجديدة والمفتوحة فقط، ولا يغير أو يعيد حساب أي فواتير أو إيصالات سابقة تم دفعها."
              : "Notice: Toggling these charges affects new and open unsettled transactions only; past settled receipts are never altered."}
          </Alert>
          {charges ? (
            <form className="stack" onSubmit={(event) => void saveGlobalCharges(event)}>
              <div className="settings-row">
                <div>
                  <b>{lang === "ar" ? "رسوم خدمة المقهى (12٪)" : "Café Service Charge (12%)"}</b>
                  <small>
                    {lang === "ar"
                      ? "تُطبق على فواتير المقهى الجديدة والمفتوحة عند التفعيل."
                      : "Applied to new and open Café invoices when ON."}
                  </small>
                </div>
                <label className="toggle-control">
                  <input
                    type="checkbox"
                    checked={charges.serviceEnabled}
                    onChange={(e) =>
                      setCharges((c) => (c ? { ...c, serviceEnabled: e.target.checked } : c))
                    }
                  />
                  <span>
                    {charges.serviceEnabled
                      ? lang === "ar"
                        ? "مفعل"
                        : "On"
                      : lang === "ar"
                        ? "متوقف"
                        : "Off"}
                  </span>
                </label>
              </div>
              <Field label={lang === "ar" ? "نسبة رسوم خدمة المقهى %" : "Café Service Charge %"}>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={charges.servicePercent}
                  onChange={(e) =>
                    setCharges((c) => (c ? { ...c, servicePercent: e.target.value } : c))
                  }
                />
              </Field>

              <div className="settings-row">
                <div>
                  <b>{lang === "ar" ? "ضريبة القيمة المضافة للمقهى (14٪)" : "Café VAT (14%)"}</b>
                  <small>
                    {lang === "ar"
                      ? "تُطبق على المقهى فقط عند التفعيل."
                      : "Applied to Café invoices when ON."}
                  </small>
                </div>
                <label className="toggle-control">
                  <input
                    type="checkbox"
                    checked={charges.vatEnabled}
                    onChange={(e) =>
                      setCharges((c) => (c ? { ...c, vatEnabled: e.target.checked } : c))
                    }
                  />
                  <span>
                    {charges.vatEnabled
                      ? lang === "ar"
                        ? "مفعل"
                        : "On"
                      : lang === "ar"
                        ? "متوقف"
                        : "Off"}
                  </span>
                </label>
              </div>
              <Field label={lang === "ar" ? "نسبة ضريبة القيمة المضافة للمقهى %" : "Café VAT %"}>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={charges.vatPercent}
                  onChange={(e) =>
                    setCharges((c) => (c ? { ...c, vatPercent: e.target.value } : c))
                  }
                />
              </Field>

              <div className="settings-row">
                <div>
                  <b>
                    {lang === "ar"
                      ? "ضريبة القيمة المضافة لمنطقة الأطفال (14٪)"
                      : "Kids Area VAT (14%)"}
                  </b>
                  <small>
                    {lang === "ar"
                      ? "تُطبق على تذاكر الأطفال والتمديد والوقت الإضافي الجديدة عند التفعيل."
                      : "Applied to new Kids Area tickets, extensions & overtime when ON."}
                  </small>
                </div>
                <label className="toggle-control">
                  <input
                    type="checkbox"
                    checked={charges.kidsVatEnabled}
                    onChange={(e) =>
                      setCharges((c) => (c ? { ...c, kidsVatEnabled: e.target.checked } : c))
                    }
                  />
                  <span>
                    {charges.kidsVatEnabled
                      ? lang === "ar"
                        ? "مفعل"
                        : "On"
                      : lang === "ar"
                        ? "متوقف"
                        : "Off"}
                  </span>
                </label>
              </div>
              <Field
                label={
                  lang === "ar" ? "نسبة ضريبة القيمة المضافة لمنطقة الأطفال %" : "Kids Area VAT %"
                }
              >
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={charges.kidsVatPercent}
                  onChange={(e) =>
                    setCharges((c) => (c ? { ...c, kidsVatPercent: e.target.value } : c))
                  }
                />
              </Field>

              <div className="menu-form-submit-row">
                <Button
                  type="submit"
                  loading={chargesBusy}
                  disabled={chargesBusy}
                  className="menu-primary-add-btn"
                >
                  {lang === "ar"
                    ? "حفظ الإعدادات المالية والضرائب"
                    : "Save Financial & Tax Settings"}
                </Button>
              </div>
            </form>
          ) : chargesLoadError ? (
            <div className="stack" style={{ gap: 10 }}>
              <Alert kind="error">{chargesLoadError}</Alert>
              <div>
                <Button type="button" kind="secondary" onClick={() => void loadGlobalCharges()}>
                  {lang === "ar" ? "إعادة المحاولة" : "Retry loading settings"}
                </Button>
              </div>
            </div>
          ) : (
            <div role="status">
              {lang === "ar" ? "جارٍ تحميل الإعدادات…" : "Loading charge settings…"}
            </div>
          )}
        </Card>
      )}

      <Card>
        <SectionTitle>{lang === "ar" ? "الحساب والجلسة" : "Account and session"}</SectionTitle>
        <div className="settings-account">
          <span className="avatar">
            {(user.name || user.username || "?").slice(0, 1).toUpperCase()}
          </span>
          <div>
            <b>{user.name}</b>
            <span>{user.email || user.username || "—"}</span>
            <Badge kind="info">{text(user.role)}</Badge>
          </div>
        </div>
        <Alert kind="info">
          {lang === "ar"
            ? "الخادم يفرض صلاحيات المستخدم ويستقبل البيانات من قاعدة البيانات المركزية."
            : "The server enforces your role and serves business records from the central database."}
        </Alert>
      </Card>
      <LocalAccountPanel
        mode="self"
        user={user}
        data={data}
        lang={lang}
        text={text}
        refresh={refresh}
        notify={notify}
      />
      <ApprovalsPanel
        lang={lang}
        isManager={user.role === "management"}
        currency={data.bootstrap?.pricing?.currency || "EGP"}
        notify={notify}
      />
      {user.role === "management" && <DataManagementPanel lang={lang} notify={notify} />}
    </div>
  );
}

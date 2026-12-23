import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock3, ShieldAlert, XCircle } from "lucide-react";
import { api, formatMoney } from "../api.js";
import { Badge, Button, Card, EmptyState, Input, SectionTitle } from "../components.js";
import type { Language } from "../i18n.js";

export interface ApprovalRecord {
  id: string;
  actionType:
    | "kids_refund"
    | "kids_time_reduction"
    | "kids_cancel"
    | "cafe_refund"
    | "cafe_cancel";
  entityType: "kids_ticket" | "cafe_order";
  entityId: string;
  referenceLabel?: string | null;
  originalAmountMinor: number;
  adjustedAmountMinor: number;
  deltaMinutes?: number | null;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requestedBy: string;
  requestedByName?: string | null;
  requestedAt: string;
  decidedBy?: string | null;
  decidedByName?: string | null;
  decidedAt?: string | null;
  decisionNote?: string | null;
}

const ACTION_LABELS: Record<ApprovalRecord["actionType"], { ar: string; en: string }> = {
  kids_refund: { ar: "استرداد تذكرة كيدز إيريا", en: "Kids Area Refund" },
  kids_time_reduction: { ar: "تقليص وقت جلسة مدفوعة", en: "Kids Paid Time Reduction" },
  kids_cancel: { ar: "إلغاء تذكرة كيدز إيريا", en: "Kids Ticket Cancellation" },
  cafe_refund: { ar: "استرداد فاتورة كافيه", en: "Café Invoice Refund" },
  cafe_cancel: { ar: "إلغاء طلب كافيه معتمد", en: "Café Order Cancellation" },
};

export function ApprovalsPanel({
  lang,
  isManager,
  currency = "EGP",
  notify,
}: {
  lang: Language;
  isManager: boolean;
  currency?: string;
  notify: (message: string, kind?: "success" | "error" | "info") => void;
}) {
  const isAr = lang === "ar";
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ approvals: ApprovalRecord[] }>("/api/public/approvals");
      setApprovals(Array.isArray(res.approvals) ? res.approvals : []);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Failed to load approvals", "error");
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (id: string, decision: "approved" | "rejected") => {
    setBusyId(id);
    try {
      await api(`/api/public/approvals/${encodeURIComponent(id)}/decision`, {
        method: "POST",
        body: JSON.stringify({
          decision,
          note: (notes[id] || "").trim() || undefined,
        }),
      });
      notify(
        decision === "approved"
          ? isAr
            ? "تم اعتماد الطلب وتوثيقه في سجل التدقيق."
            : "Request approved and logged in the audit trail."
          : isAr
            ? "تم رفض الطلب وتوثيق القرار."
            : "Request rejected and logged.",
        "success",
      );
      await load();
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Decision failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const pending = approvals.filter((a) => a.status === "pending");

  return (
    <Card className="stack">
      <SectionTitle
        extra={
          <Button kind="quiet" onClick={() => void load()} disabled={loading}>
            {isAr ? "تحديث" : "Refresh"}
          </Button>
        }
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <ShieldAlert size={18} />
          {isAr
            ? `طلبات موافقة الإدارة (${pending.length} معلّق)`
            : `Manager Approval Requests (${pending.length} pending)`}
        </span>
      </SectionTitle>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        {isAr
          ? "الاستردادات، الإلغاءات، وتقليص الوقت المدفوع تتطلب موافقة مدير مع سجل تدقيق غير قابل للحذف."
          : "Refunds, cancellations, and paid time reductions require manager approval with immutable audit logs."}
      </p>

      {!loading && approvals.length === 0 ? (
        <EmptyState
          title={isAr ? "لا توجد طلبات موافقة حالياً" : "No approval requests"}
          detail={
            isAr
              ? "ستظهر هنا أي طلبات استرداد أو إلغاء أو تعديل حساس مرسلة من الكاشير."
              : "Cashier requests for refunds, cancellations, or paid time reductions appear here."
          }
        />
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          {approvals.map((item) => {
            const label = ACTION_LABELS[item.actionType] || {
              ar: item.actionType,
              en: item.actionType,
            };
            const badgeKind =
              item.status === "approved"
                ? "success"
                : item.status === "rejected"
                  ? "danger"
                  : "warning";
            return (
              <div
                key={item.id}
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 14,
                  padding: 12,
                  display: "grid",
                  gap: 8,
                  background: "var(--surface)",
                }}
              >
                <div className="between wrap" style={{ gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <strong>{isAr ? label.ar : label.en}</strong>
                    <Badge kind={badgeKind}>
                      {item.status === "pending"
                        ? isAr
                          ? "قيد المراجعة"
                          : "Pending"
                        : item.status === "approved"
                          ? isAr
                            ? "موافق عليه"
                            : "Approved"
                          : isAr
                            ? "مرفوض"
                            : "Rejected"}
                    </Badge>
                    {item.referenceLabel && <small className="pp-tabular">{item.referenceLabel}</small>}
                  </div>
                  <small className="muted">
                    <Clock3 size={12} style={{ display: "inline", marginInlineEnd: 4 }} />
                    {new Date(item.requestedAt).toLocaleString(isAr ? "ar-EG" : "en-US")}
                  </small>
                </div>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: 13 }}>
                  <span>
                    {isAr ? "مقدّم الطلب:" : "Requested by:"}{" "}
                    <b>{item.requestedByName || item.requestedBy}</b>
                  </span>
                  <span className="pp-tabular">
                    {isAr ? "المبلغ الأصلي:" : "Original:"}{" "}
                    <b>{formatMoney(item.originalAmountMinor, currency, lang)}</b>
                  </span>
                  {item.adjustedAmountMinor > 0 && (
                    <span className="pp-tabular">
                      {isAr ? "المبلغ المعدّل:" : "Adjusted:"}{" "}
                      <b>{formatMoney(item.adjustedAmountMinor, currency, lang)}</b>
                    </span>
                  )}
                  {item.deltaMinutes != null && item.deltaMinutes < 0 && (
                    <span>
                      {isAr ? "تقليص الوقت:" : "Time delta:"} <b>{item.deltaMinutes} min</b>
                    </span>
                  )}
                </div>

                <p style={{ margin: 0, fontSize: 13 }}>
                  <b>{isAr ? "السبب:" : "Reason:"}</b> {item.reason}
                </p>

                {item.status === "pending" && isManager ? (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <Input
                      value={notes[item.id] || ""}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      placeholder={
                        isAr ? "ملاحظة المدير الداخلية (اختياري)..." : "Internal manager note (optional)..."
                      }
                      style={{ flex: "1 1 200px" }}
                    />
                    <Button
                      kind="primary"
                      disabled={busyId === item.id}
                      onClick={() => void decide(item.id, "approved")}
                    >
                      <CheckCircle2 size={14} /> {isAr ? "اعتماد" : "Approve"}
                    </Button>
                    <Button
                      kind="danger"
                      disabled={busyId === item.id}
                      onClick={() => void decide(item.id, "rejected")}
                    >
                      <XCircle size={14} /> {isAr ? "رفض" : "Reject"}
                    </Button>
                  </div>
                ) : item.decidedByName ? (
                  <small className="muted">
                    {isAr ? "قرار الإدارة:" : "Decided by:"} {item.decidedByName}
                    {item.decisionNote ? ` — ${item.decisionNote}` : ""}
                  </small>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

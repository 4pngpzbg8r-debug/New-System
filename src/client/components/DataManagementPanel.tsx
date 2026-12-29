import { useState } from "react";
import { Archive, DatabaseBackup, Download, FileSpreadsheet, RotateCcw, ShieldCheck } from "lucide-react";
import { api } from "../api.js";
import { Alert, Button, Card, Field, Input, SectionTitle, Select } from "../components.js";
import type { Language } from "../i18n.js";

const CATEGORIES = [
  { key: "customers", ar: "العملاء والأطفال", en: "Customers & Children" },
  { key: "kidsTickets", ar: "تذاكر وجلسات الكيدز إيريا", en: "Kids Area Tickets & Sessions" },
  { key: "cafeOrders", ar: "طلبات وفواتير الكافيه", en: "Café Orders & Invoices" },
  { key: "payments", ar: "المدفوعات والاستردادات", en: "Payments & Refunds" },
  { key: "shifts", ar: "الورديات", en: "Shifts" },
  { key: "menuItems", ar: "أصناف المنيو", en: "Menu Items" },
  { key: "inventory", ar: "المخزون", en: "Inventory" },
  { key: "pricing", ar: "التسعير والعروض", en: "Pricing & Promotions" },
  { key: "approvals", ar: "طلبات موافقات الإدارة", en: "Approval Requests" },
  { key: "audit", ar: "سجل التدقيق", en: "Audit Log" },
];

function downloadBlob(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const headers = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
  const esc = (v: unknown) => {
    const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return `"${s.replace(/"/g, '""')}"`;
  };
  return [headers.join(","), ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))].join("\n");
}

export function DataManagementPanel({
  lang,
  notify,
}: {
  lang: Language;
  notify: (message: string, kind?: "success" | "error" | "info") => void;
}) {
  const isAr = lang === "ar";
  const [selected, setSelected] = useState<string[]>(CATEGORIES.map((c) => c.key));
  const [busy, setBusy] = useState(false);

  // Controlled Reset state
  const [resetMode, setResetMode] = useState<
    "reporting_period" | "operational_counters" | "archive_snapshot"
  >("reporting_period");
  const [periodLabel, setPeriodLabel] = useState(() => new Date().toISOString().slice(0, 7));
  const [resetNote, setResetNote] = useState("");
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);

  const toggleCat = (key: string) => {
    setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const runExport = async (format: "json" | "csv" | "xlsx") => {
    if (!selected.length) {
      notify(isAr ? "اختر فئة بيانات واحدة على الأقل." : "Select at least one data category.", "error");
      return;
    }
    setBusy(true);
    try {
      const res = await api<{
        exportedAt: string;
        exportedBy: string;
        data: Record<string, Record<string, unknown>[]>;
      }>(`/api/public/data/export?categories=${encodeURIComponent(selected.join(","))}`);
      const stamp = new Date().toISOString().slice(0, 10);

      if (format === "json") {
        downloadBlob(
          JSON.stringify(res, null, 2),
          `playpause-backup-${stamp}.json`,
          "application/json",
        );
      } else if (format === "csv") {
        const combined: string[] = [];
        for (const [cat, list] of Object.entries(res.data || {})) {
          if (!Array.isArray(list) || !list.length) continue;
          combined.push(`# ${cat}`);
          combined.push(toCsv(list));
          combined.push("");
        }
        downloadBlob(
          combined.join("\n") || "No data rows in selected categories",
          `playpause-export-${stamp}.csv`,
          "text/csv;charset=utf-8",
        );
      } else {
        const XLSX = await import("xlsx");
        const wb = XLSX.utils.book_new();
        for (const [cat, list] of Object.entries(res.data || {})) {
          const safeRows = (Array.isArray(list) ? list : []).map((r) => {
            const flat: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(r || {})) {
              flat[k] = v && typeof v === "object" ? JSON.stringify(v) : v;
            }
            return flat;
          });
          const ws = XLSX.utils.json_to_sheet(safeRows.length ? safeRows : [{ empty: true }]);
          XLSX.utils.book_append_sheet(wb, ws, cat.slice(0, 31));
        }
        XLSX.writeFile(wb, `playpause-export-${stamp}.xlsx`);
      }

      notify(
        isAr
          ? "تم تصدير البيانات بأمان بدون تضمين كلمات المرور أو المفاتيح السرية."
          : "Export completed securely with all secrets excluded.",
        "success",
      );
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Export failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const runControlledReset = async () => {
    if (!acknowledged || confirmPhrase.trim() !== "RESET") {
      notify(
        isAr
          ? "اكتب RESET وقم بتأكيد التحذير أولاً."
          : "Type RESET and acknowledge the safeguard first.",
        "error",
      );
      return;
    }
    setResetBusy(true);
    try {
      // Automatically download a safety backup snapshot before initializing the new period
      await runExport("json");
      await api("/api/public/data/reset", {
        method: "POST",
        body: JSON.stringify({
          mode: resetMode,
          periodLabel: periodLabel.trim() || undefined,
          note: resetNote.trim() || undefined,
          confirmPhrase: confirmPhrase.trim(),
          acknowledged: true,
        }),
      });
      setConfirmPhrase("");
      setAcknowledged(false);
      setResetNote("");
      notify(
        isAr
          ? "تم تسجيل الفترة التشغيلية الجديدة مع الاحتفاظ الكامل بكافة السجلات المالية والتاريخية."
          : "New operational period recorded. All historical financial records remain intact.",
        "success",
      );
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "Reset failed", "error");
    } finally {
      setResetBusy(false);
    }
  };

  const [dbHealth, setDbHealth] = useState<{
    ok: boolean;
    mode: string;
    latencyMs: number;
    sizeMB: number | null;
    limitMB: number;
    usagePercent: number | null;
    warningLevel: string;
    tableCounts?: Record<string, number>;
    error?: string;
  } | null>(null);
  const [healthBusy, setHealthBusy] = useState(false);

  const checkHealth = async () => {
    setHealthBusy(true);
    try {
      const res = await api<typeof dbHealth>("/api/public/system/health");
      setDbHealth(res);
    } catch (err) {
      setDbHealth({
        ok: false,
        mode: "unavailable",
        latencyMs: 0,
        sizeMB: null,
        limitMB: 500,
        usagePercent: null,
        warningLevel: "unavailable",
        error: err instanceof Error ? err.message : "Database unreachable",
      });
    } finally {
      setHealthBusy(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      <Card className="stack">
        <SectionTitle
          extra={
            <Button kind="secondary" disabled={healthBusy} onClick={() => void checkHealth()}>
              <RotateCcw size={14} />
              <span>{healthBusy ? (isAr ? "جاري الفحص..." : "Checking...") : (isAr ? "فحص حالة قاعدة البيانات" : "Check DB Health")}</span>
            </Button>
          }
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <ShieldCheck size={18} />
            {isAr ? "مراقبة التخزين الدائم وصحة النظام" : "Persistent Storage & Database Health"}
          </span>
        </SectionTitle>
        {dbHealth ? (
          <div className="stack" style={{ gap: 10 }}>
            <Alert kind={dbHealth.ok ? (dbHealth.warningLevel === "ok" ? "success" : "warning") : "error"}>
              {dbHealth.ok
                ? isAr
                  ? `قاعدة البيانات متصلة وتعمل بشكل دائم (${dbHealth.mode.toUpperCase()} · ${dbHealth.latencyMs}ms). الحجم الحالي: ${dbHealth.sizeMB ?? 0} MB من ${dbHealth.limitMB} MB (${dbHealth.usagePercent ?? 0}%).`
                  : `Database connected & persistent (${dbHealth.mode.toUpperCase()} · ${dbHealth.latencyMs}ms). Current size: ${dbHealth.sizeMB ?? 0} MB of ${dbHealth.limitMB} MB (${dbHealth.usagePercent ?? 0}%).`
                : dbHealth.error || (isAr ? "تحذير: قاعدة البيانات غير متصلة حالياً!" : "Warning: Database is unreachable.")}
            </Alert>
            {dbHealth.usagePercent !== null && (
              <div style={{ height: 10, borderRadius: 999, background: "var(--surface-2, #e2e8f0)", overflow: "hidden" }}>
                <div
                  style={{
                    height: "100%",
                    width: `${Math.min(100, Math.max(2, dbHealth.usagePercent))}%`,
                    background:
                      dbHealth.warningLevel === "critical"
                        ? "#dc2626"
                        : dbHealth.warningLevel === "warning"
                          ? "#d97706"
                          : "#16a34a",
                    transition: "width 0.3s ease",
                  }}
                />
              </div>
            )}
            {dbHealth.tableCounts && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: 8, fontSize: 12 }}>
                {Object.entries(dbHealth.tableCounts).map(([tbl, count]) => (
                  <div key={tbl} style={{ padding: "6px 10px", borderRadius: 10, border: "1px solid var(--border)", display: "flex", justifyContent: "space-between" }}>
                    <span className="muted">{tbl}</span>
                    <strong>{count}</strong>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            {isAr
              ? "يتم الاحتفاظ بجميع السجلات التاريخية والمالية بشكل دائم بدون حذف تلقائي. اضغط فحص لعرض المساحة المستخدمة وعدد السجلات الحية."
              : "All historical and financial records are preserved permanently with no automatic deletion. Click Check DB Health to view live capacity and row counts."}
          </p>
        )}
      </Card>

      <Card className="stack">
        <SectionTitle>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <DatabaseBackup size={18} />
            {isAr ? "إدارة البيانات والتصدير" : "Data Management & Export"}
          </span>
        </SectionTitle>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          {isAr
            ? "تصدير شامل بصيغ Excel و CSV و JSON مع استبعاد كامل لكلمات المرور والمفاتيح السرية."
            : "Export operational and financial data to Excel, CSV, or JSON with secrets automatically stripped."}
        </p>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(195px, 1fr))",
            gap: 8,
          }}
        >
          {CATEGORIES.map((cat) => (
            <label
              key={cat.key}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "8px 10px",
                borderRadius: 10,
                border: "1px solid var(--border)",
                cursor: "pointer",
                fontSize: 13,
              }}
            >
              <input
                type="checkbox"
                checked={selected.includes(cat.key)}
                onChange={() => toggleCat(cat.key)}
              />
              <span>{isAr ? cat.ar : cat.en}</span>
            </label>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Button kind="primary" disabled={busy} onClick={() => void runExport("xlsx")}>
            <FileSpreadsheet size={15} /> {isAr ? "تصدير Excel (.xlsx)" : "Export Excel (.xlsx)"}
          </Button>
          <Button kind="secondary" disabled={busy} onClick={() => void runExport("csv")}>
            <Download size={15} /> {isAr ? "تصدير CSV" : "Export CSV"}
          </Button>
          <Button kind="secondary" disabled={busy} onClick={() => void runExport("json")}>
            <Archive size={15} /> {isAr ? "نسخة احتياطية JSON" : "JSON Backup"}
          </Button>
        </div>
      </Card>

      <Card className="stack">
        <SectionTitle>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <RotateCcw size={18} />
            {isAr
              ? "تهيئة فترة تشغيلية جديدة / إعادة ضبط محكومة"
              : "Controlled System Reset & Period Initialization"}
          </span>
        </SectionTitle>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          {isAr
            ? "عملية آمنة ومحميّة: لا يتم حذف أي فواتير مكتملة أو مدفوعات أو تذاكر أو سجلات تدقيق."
            : "Safe operation: completed invoices, payments, refunds, tickets, and audit logs are never deleted."}
        </p>
        <Alert kind="info">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <ShieldCheck size={15} />
            {isAr
              ? "قبل تنفيذ التهيئة، يتم تنزيل نسخة احتياطية JSON تلقائياً وتوثيق العملية في سجل التدقيق الدائم."
              : "A JSON backup is automatically downloaded and the action is permanently recorded in the audit log."}
          </span>
        </Alert>
        <div className="form-grid">
          <Field label={isAr ? "نوع العملية" : "Operation Mode"}>
            <Select
              value={resetMode}
              onChange={(e) =>
                setResetMode(
                  e.target.value as
                    | "reporting_period"
                    | "operational_counters"
                    | "archive_snapshot",
                )
              }
            >
              <option value="reporting_period">
                {isAr ? "بدء فترة تقارير جديدة" : "Start New Reporting Period"}
              </option>
              <option value="operational_counters">
                {isAr ? "تصفير عدادات تشغيلية محددة" : "Reset Operational Counters"}
              </option>
              <option value="archive_snapshot">
                {isAr ? "أرشفة البيانات الحالية" : "Archive Current Period Snapshot"}
              </option>
            </Select>
          </Field>
          <Field label={isAr ? "اسم / تاريخ الفترة" : "Period Label"}>
            <Input
              value={periodLabel}
              onChange={(e) => setPeriodLabel(e.target.value)}
              placeholder="2026-12"
            />
          </Field>
          <Field label={isAr ? "ملاحظة (اختياري)" : "Note (optional)"}>
            <Input
              value={resetNote}
              onChange={(e) => setResetNote(e.target.value)}
              placeholder={isAr ? "سبب التهيئة..." : "Reason for initialization..."}
            />
          </Field>
          <Field label={isAr ? "اكتب RESET للتأكيد" : "Type RESET to confirm"}>
            <Input
              value={confirmPhrase}
              onChange={(e) => setConfirmPhrase(e.target.value)}
              placeholder="RESET"
              dir="ltr"
            />
          </Field>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
          />
          <span>
            {isAr
              ? "أقر بأنني راجعت نطاق العملية وأؤكد أن السجلات المالية التاريخية ستظل محفوظة."
              : "I understand this records a new period and preserves all historical financial records."}
          </span>
        </label>
        <div>
          <Button
            kind="danger"
            disabled={resetBusy || !acknowledged || confirmPhrase.trim() !== "RESET"}
            onClick={() => void runControlledReset()}
          >
            <RotateCcw size={15} />{" "}
            {isAr ? "إنشاء نسخة احتياطية وتنفيذ التهيئة" : "Backup & Execute Period Initialization"}
          </Button>
        </div>
      </Card>
    </div>
  );
}

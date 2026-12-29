import React, { useState } from "react";
import { ChefHat, Printer, ReceiptText, X } from "lucide-react";
import {
  cafeKitchenReceiptMarkup,
  cafeReceiptMarkup,
  openReceiptPrint,
  receiptPaperOptions,
  type KitchenSlipItem,
  type ReceiptPaper,
} from "../receiptTemplates.js";
import { api } from "../api.js";

export interface CafeThermalReceiptModalProps {
  open: boolean;
  snapshot: Record<string, unknown> | null;
  lang: "ar" | "en";
  paper: ReceiptPaper;
  onChangePaper: (paper: ReceiptPaper) => void;
  onClose: () => void;
  onNotify?: (msg: string, tone?: "success" | "warning" | "error") => void;
}

export const CafeThermalReceiptModal: React.FC<CafeThermalReceiptModalProps> = ({
  open,
  snapshot,
  lang,
  paper,
  onChangePaper,
  onClose,
  onNotify,
}) => {
  const [mode, setMode] = useState<"invoice" | "kitchen">("invoice");
  const [kitchenBusy, setKitchenBusy] = useState(false);
  const [kitchenDelta, setKitchenDelta] = useState<{
    printKind: "initial" | "update" | "reprint";
    items: KitchenSlipItem[];
    noChanges?: boolean;
  } | null>(null);

  if (!open || !snapshot) return null;
  const isAr = lang === "ar";
  const receiptStatus = String(snapshot.status || "").toLowerCase();
  const isSettled = receiptStatus === "paid";
  const orderId = typeof snapshot.orderId === "string" ? snapshot.orderId : typeof snapshot.id === "string" ? snapshot.id : null;

  const rawItems = Array.isArray(snapshot.items) ? (snapshot.items as Array<Record<string, unknown>>) : [];
  const defaultKitchenItems: KitchenSlipItem[] = rawItems.map((it) => ({
    menuItemId: typeof it.menuItemId === "string" ? it.menuItemId : null,
    name: String(it.name || it.nameAr || "Item"),
    nameAr: typeof it.nameAr === "string" ? it.nameAr : null,
    quantity: Number(it.quantity || 0),
    notes: typeof it.notes === "string" ? it.notes : null,
    deltaKind: "initial",
  }));

  const currentSlipMarkup = cafeKitchenReceiptMarkup(
    {
      orderId,
      orderNumber: String(snapshot.invoiceNumber || snapshot.orderNumber || snapshot.dailyNumber || "—"),
      tableLabel: String(snapshot.tableLabel || snapshot.stationLabel || (isAr ? "تيك أواي" : "Takeaway")),
      printKind: kitchenDelta?.printKind || "initial",
      printedAt: String(snapshot.settledAt || snapshot.issuedAt || snapshot.createdAt || new Date().toISOString()),
      notes: typeof snapshot.notes === "string" ? snapshot.notes : null,
      items: kitchenDelta ? kitchenDelta.items : defaultKitchenItems,
    },
    isAr ? "ar" : "en",
    paper,
  );

  const invoiceMarkup = cafeReceiptMarkup(snapshot, isAr ? "ar" : "en", paper);

  const handlePrintInvoice = () => {
    const title = isAr ? "فاتورة كافيه PLAYPAUSE" : "PLAYPAUSE Café Invoice";
    const ok = openReceiptPrint(invoiceMarkup, title, undefined, paper);
    if (!ok && onNotify) {
      onNotify(
        isAr
          ? "تعذر فتح نافذة الطباعة. تحقق من إعدادات المتصفح."
          : "Could not open print dialog. Check browser settings.",
        "warning",
      );
    }
  };

  const handlePrintKitchen = async (forceFullReprint = false) => {
    setKitchenBusy(true);
    try {
      let itemsToPrint = defaultKitchenItems;
      let kind: "initial" | "update" | "reprint" = forceFullReprint ? "reprint" : "initial";

      if (orderId) {
        const res = await api<{
          printKind: "initial" | "update" | "reprint";
          deltaItems: KitchenSlipItem[];
          noChanges: boolean;
        }>(`/api/public/cafe/orders/${orderId}/kitchen-receipt`, {
          method: "POST",
          body: JSON.stringify({
            notes: typeof snapshot.notes === "string" ? snapshot.notes : null,
            forceFullReprint,
            tableLabel: String(snapshot.tableLabel || snapshot.stationLabel || ""),
            orderNumber: String(snapshot.invoiceNumber || snapshot.orderNumber || ""),
            items: defaultKitchenItems.map((i) => ({
              menuItemId: i.menuItemId,
              name: i.name,
              quantity: i.quantity,
              notes: i.notes,
            })),
          }),
        });
        setKitchenDelta({
          printKind: res.printKind,
          items: res.deltaItems,
          noChanges: res.noChanges,
        });
        if (res.noChanges && !forceFullReprint) {
          onNotify?.(
            isAr
              ? "لا توجد تعديلات جديدة منذ آخر طباعة للمطبخ. استخدم (إعادة طباعة كاملة) إذا لزم الأمر."
              : "No new changes since the last kitchen slip. Use Full Reprint if needed.",
            "warning",
          );
          return;
        }
        itemsToPrint = res.deltaItems;
        kind = res.printKind;
      }

      const markup = cafeKitchenReceiptMarkup(
        {
          orderId,
          orderNumber: String(snapshot.invoiceNumber || snapshot.orderNumber || snapshot.dailyNumber || "—"),
          tableLabel: String(snapshot.tableLabel || snapshot.stationLabel || (isAr ? "تيك أواي" : "Takeaway")),
          printKind: kind,
          printedAt: new Date().toISOString(),
          notes: typeof snapshot.notes === "string" ? snapshot.notes : null,
          items: itemsToPrint,
        },
        isAr ? "ar" : "en",
        paper,
      );
      const ok = openReceiptPrint(
        markup,
        isAr ? "أمر تحضير المطبخ / البار" : "Kitchen / Bar Order Slip",
        undefined,
        paper,
      );
      if (!ok) {
        onNotify?.(
          isAr ? "تعذر فتح نافذة الطباعة." : "Could not open print dialog.",
          "warning",
        );
      } else {
        onNotify?.(
          kind === "update"
            ? isAr
              ? "تمت طباعة الأصناف المعدلة فقط للمطبخ."
              : "Printed only updated items for kitchen."
            : isAr
              ? "تمت طباعة إيصال المطبخ / البار."
              : "Kitchen / Bar slip printed.",
          "success",
        );
      }
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : isAr ? "تعذر تسجيل طباعة المطبخ." : "Failed to print kitchen slip.",
        "error",
      );
    } finally {
      setKitchenBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop pp-cafe-top-modal"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="modal-card pp-thermal-modal"
        role="dialog"
        aria-modal="true"
        dir={isAr ? "rtl" : "ltr"}
        aria-labelledby="pp-thermal-receipt-title"
      >
        <header className="pp-thermal-head">
          <div className="pp-thermal-title-group">
            <span className="pp-thermal-icon">
              {mode === "kitchen" ? <ChefHat size={19} /> : <ReceiptText size={19} />}
            </span>
            <div>
              <h2 id="pp-thermal-receipt-title">
                {mode === "kitchen"
                  ? isAr
                    ? "إيصال تحضير المطبخ / البار"
                    : "Kitchen / Bar Order Slip"
                  : isAr
                    ? "معاينة الفاتورة الحرارية"
                    : "Thermal Receipt Print Preview"}
              </h2>
              <small>
                <span className={`pp-order-status-tag ${isSettled ? "is-paid" : "is-amber"}`}>
                  {mode === "kitchen"
                    ? isAr
                      ? "طباعة الفروقات فقط"
                      : "DELTA-AWARE SLIP"
                    : isSettled
                      ? isAr
                        ? "فاتورة مسددة"
                        : "PAID RECEIPT"
                      : isAr
                        ? "معاينة قبل التحصيل"
                        : "PREVIEW"}
                </span>
                {snapshot.invoiceNumber ? ` · ${String(snapshot.invoiceNumber)}` : ""}
              </small>
            </div>
          </div>

          <button
            type="button"
            className="pp-invoice-close-btn"
            aria-label={isAr ? "إغلاق" : "Close"}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>

        <div className="pp-thermal-paper-bar" style={{ gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "inline-flex", gap: 6 }}>
            <button
              type="button"
              className={mode === "invoice" ? "pp-popup-btn-primary" : "pp-popup-btn-ghost"}
              onClick={() => setMode("invoice")}
            >
              <ReceiptText size={14} />
              <span>{isAr ? "فاتورة العميل" : "Customer Invoice"}</span>
            </button>
            <button
              type="button"
              className={mode === "kitchen" ? "pp-popup-btn-primary" : "pp-popup-btn-ghost"}
              onClick={() => setMode("kitchen")}
            >
              <ChefHat size={14} />
              <span>{isAr ? "إيصال المطبخ / البار" : "Kitchen / Bar Slip"}</span>
            </button>
          </div>

          <select
            id="pp-thermal-paper-select"
            className="pp-popup-select"
            aria-label={isAr ? "مقاس ورق الطباعة" : "Receipt Paper Size"}
            value={paper}
            onChange={(e) => onChangePaper(e.target.value as ReceiptPaper)}
          >
            {receiptPaperOptions(isAr ? "ar" : "en").map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="pp-thermal-paper-stage" data-paper={paper}>
          <div
            className="pp-thermal-paper-sheet"
            dangerouslySetInnerHTML={{
              __html: mode === "kitchen" ? currentSlipMarkup : invoiceMarkup,
            }}
          />
        </div>

        <footer className="pp-thermal-actions">
          <button type="button" className="pp-popup-btn-ghost" onClick={onClose}>
            {isAr ? "إغلاق" : "Close"}
          </button>
          {mode === "kitchen" ? (
            <>
              <button
                type="button"
                className="pp-popup-btn-ghost"
                disabled={kitchenBusy}
                onClick={() => void handlePrintKitchen(true)}
              >
                {isAr ? "إعادة طباعة كاملة" : "Full Reprint"}
              </button>
              <button
                type="button"
                className="pp-popup-btn-primary"
                disabled={kitchenBusy}
                onClick={() => void handlePrintKitchen(false)}
              >
                <Printer size={15} />
                <span>
                  {kitchenBusy
                    ? isAr
                      ? "جاري الطباعة..."
                      : "Printing..."
                    : isAr
                      ? "طباعة للمطبخ (التعديلات فقط)"
                      : "Print Kitchen Slip (Changes)"}
                </span>
              </button>
            </>
          ) : (
            <button type="button" className="pp-popup-btn-primary" onClick={handlePrintInvoice}>
              <Printer size={15} />
              <span>{isAr ? "طباعة الفاتورة / حفظ PDF" : "Print Invoice / Save PDF"}</span>
            </button>
          )}
        </footer>
      </section>
    </div>
  );
};

export default CafeThermalReceiptModal;

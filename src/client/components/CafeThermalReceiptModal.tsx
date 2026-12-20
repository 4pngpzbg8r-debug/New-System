import React from "react";
import { Printer, ReceiptText, X } from "lucide-react";
import {
  cafeReceiptMarkup,
  openReceiptPrint,
  receiptPaperOptions,
  type ReceiptPaper,
} from "../receiptTemplates.js";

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
  if (!open || !snapshot) return null;
  const isAr = lang === "ar";
  const receiptStatus = String(snapshot.status || "").toLowerCase();
  const isSettled = receiptStatus === "paid";

  const handlePrint = () => {
    const title = isAr ? "فاتورة كافيه PLAYPAUSE" : "PLAYPAUSE Café Receipt";
    const ok = openReceiptPrint(
      cafeReceiptMarkup(snapshot, isAr ? "ar" : "en", paper),
      title,
      undefined,
      paper,
    );
    if (!ok && onNotify) {
      onNotify(
        isAr
          ? "تعذر فتح نافذة الطباعة. تحقق من إعدادات المتصفح."
          : "Could not open print dialog. Check browser settings.",
        "warning",
      );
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
              <ReceiptText size={19} />
            </span>
            <div>
              <h2 id="pp-thermal-receipt-title">
                {isAr ? "معاينة الإيصال الحراري" : "Thermal Receipt Print Preview"}
              </h2>
              <small>
                <span className={`pp-order-status-tag ${isSettled ? "is-paid" : "is-amber"}`}>
                  {isSettled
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

        <div className="pp-thermal-paper-bar">
          <label htmlFor="pp-thermal-paper-select">
            {isAr ? "مقاس ورق الطباعة" : "Receipt Paper Size"}
          </label>
          <select
            id="pp-thermal-paper-select"
            className="pp-popup-select"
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
              __html: cafeReceiptMarkup(snapshot, isAr ? "ar" : "en", paper),
            }}
          />
        </div>

        <footer className="pp-thermal-actions">
          <button type="button" className="pp-popup-btn-ghost" onClick={onClose}>
            {isAr ? "إغلاق" : "Close"}
          </button>
          <button type="button" className="pp-popup-btn-primary" onClick={handlePrint}>
            <Printer size={15} />
            <span>{isAr ? "طباعة فورية / حفظ PDF" : "Direct Print / Save PDF"}</span>
          </button>
        </footer>
      </section>
    </div>
  );
};

export default CafeThermalReceiptModal;

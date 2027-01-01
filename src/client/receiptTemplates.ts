import { formatMoney } from "./api.js";

export type ReceiptLanguage = "ar" | "en";
export type ReceiptPaper = "roll" | "roll58" | "a4";

export interface KitchenSlipItem {
  menuItemId?: string | null;
  name: string;
  nameAr?: string | null;
  quantity: number;
  previousQuantity?: number | null;
  deltaQty?: number | null;
  notes?: string | null;
  deltaKind?: "initial" | "added" | "modified" | "cancelled" | "reprint";
}

export interface KitchenSlipPayload {
  orderId?: string | null;
  orderNumber?: string | null;
  tableLabel?: string | null;
  printKind?: "initial" | "update" | "reprint";
  printedAt?: string | Date | null;
  printedByName?: string | null;
  notes?: string | null;
  items: KitchenSlipItem[];
}

const escapeHtml = (value: unknown) =>
  String(value ?? "—").replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char]!,
  );

function dateOnlyText(value: unknown, lang: ReceiptLanguage) {
  const date = value instanceof Date ? value : new Date(String(value || ""));
  if (!Number.isFinite(date.getTime())) return String(value || "—");
  const locale = lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB-u-nu-latn";
  return new Intl.DateTimeFormat(locale, {
    timeZone: "Africa/Cairo",
    numberingSystem: "latn",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function timeOnlyText(value: unknown, lang: ReceiptLanguage) {
  const date = value instanceof Date ? value : new Date(String(value || ""));
  if (!Number.isFinite(date.getTime())) return "—";
  const locale = lang === "ar" ? "ar-EG-u-nu-latn" : "en-US-u-nu-latn";
  return new Intl.DateTimeFormat(locale, {
    timeZone: "Africa/Cairo",
    numberingSystem: "latn",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

function durationText(value: unknown, lang: ReceiptLanguage) {
  const minutes = Number(value);
  if (!Number.isSafeInteger(minutes) || minutes < 0) return "—";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (lang === "ar")
    return [hours ? `${hours} ساعة` : "", rest ? `${rest} دقيقة` : ""].filter(Boolean).join(" ") || "0 دقيقة";
  return (
    [hours ? `${hours} ${hours === 1 ? "Hour" : "Hours"}` : "", rest ? `${rest} min` : ""].filter(Boolean).join(" ") || "0 min"
  );
}

function playpauseWordmarkSvg(className = "pp-rec-wordmark-svg") {
  return `<span class="${className} tk-hero-wordmark" dir="ltr" role="img" aria-label="PLAYPAUSE"><span>PL</span><svg class="tk-hero-play" viewBox="0 0 24 26" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M4 3.5 L20.5 13 L4 22.5 Z" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round"/></svg><span>YPAUSE</span></span>`;
}

function resolveKidsTicketNumber(snapshot: any, ticket: any): string {
  const candidates = [
    snapshot?.ticketNumber,
    snapshot?.dailyNumber,
    ticket?.dailyNumber,
    ticket?.ticketNumber,
    snapshot?.code,
    ticket?.code,
  ];
  for (const val of candidates) {
    if (val === null || val === undefined) continue;
    const str = String(val).trim().replace(/^#/, "");
    if (!str || str === "NaN" || str === "null" || str === "undefined") continue;
    if (str === "0") continue;
    return str;
  }
  const invoice = String(snapshot?.invoiceNumber || ticket?.invoiceNumber || "").trim();
  const tail = /(\d+)$/.exec(invoice);
  if (tail?.[1]) return String(Number(tail[1]));
  return "—";
}

const ICONS = {
  calendar: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,
  clock: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>`,
  timer: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M9 2h6"/></svg>`,
  kid: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M6 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/></svg>`,
  kids: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="9" cy="10" r="1" fill="currentColor"/><circle cx="15" cy="10" r="1" fill="currentColor"/><path d="M8.5 14.5a4 4 0 0 0 7 0"/></svg>`,
  phone: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.9.34 1.78.65 2.61a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.47-1.22a2 2 0 0 1 2.11-.45c.83.31 1.71.53 2.61.65A2 2 0 0 1 22 16.92z"/></svg>`,
  shield: `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2L4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3zm-1 14.5l-3.5-3.5 1.4-1.4 2.1 2.1 4.6-4.6 1.4 1.4-6 6z"/></svg>`,
  bag: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 7h12l1 13H5L6 7z"/><path d="M9 7a3 3 0 0 1 6 0"/><text x="12" y="17" text-anchor="middle" font-size="8" font-weight="800" fill="currentColor" stroke="none">$</text></svg>`,
  coins: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.66 3.13 3 7 3s7-1.34 7-3V6"/><path d="M5 12v6c0 1.66 3.13 3 7 3s7-1.34 7-3v-6"/></svg>`,
  checkCircle: `<svg width="15" height="15" viewBox="0 0 24 24" fill="#1b8e2d"><circle cx="12" cy="12" r="10"/><path d="M8 12.2l2.7 2.8L16.5 9" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  chefHat: `<svg width="36" height="36" viewBox="0 0 48 48" fill="none" stroke="#0c3c94" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 31v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-7"/><path d="M14 31c-4.5 0-8-3.4-8-7.7 0-3.7 2.7-6.8 6.3-7.5A9 9 0 0 1 21 9c3.7 0 6.9 2.2 8.2 5.4A7.5 7.5 0 0 1 34 31H14z"/><line x1="14" y1="35" x2="34" y2="35"/><path d="M21 20l6 6M27 20l-6 6"/></svg>`,
  scissors: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>`,
  barista: `<svg class="cafe-inv-barista" viewBox="0 0 110 110" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <g fill="none" stroke="#0c3c94" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M36 22c3-8 16-12 29-9 7 2 11 7 11 11l-36 3z" fill="#fff"/>
      <path d="M36 24h26l-3 5" />
      <circle cx="53" cy="36" r="14" fill="#fff"/>
      <circle cx="49" cy="35" r="1.4" fill="#0c3c94"/>
      <circle cx="58" cy="35" r="1.4" fill="#0c3c94"/>
      <path d="M51 41c2 2 5 2 6 0"/>
      <path d="M32 76V60c0-8 7-13 15-13h14c9 0 15 5 16 14l2 15H32z" fill="#0c3c94"/>
      <path d="M44 47l9 11 9-11" fill="#fff"/>
      <path d="M77 56c10-2 17 4 17 12s-7 11-16 10" fill="#fff"/>
      <path d="M62 69l12-4 5 11-12 4z" fill="#fff"/>
      <path d="M63 75c-4 6-6 12-5 19" stroke-width="2.2"/>
      <path d="M38 82c0-2 2-3 4-3h22c2 0 4 1 4 3v5c0 9-7 15-15 15s-15-6-15-15v-5z" fill="#fff"/>
      <path d="M68 85c5 0 8 3 8 6s-3 6-8 6"/>
      <path d="M31 103h44"/>
    </g>
  </svg>`,
};

function dottedRow(label: string, value: unknown, icon?: string, ltrValue = false) {
  return `<div class="tk-row"><span class="tk-label">${icon ? `<span class="tk-ico">${icon}</span>` : ""}${escapeHtml(label)}</span><span class="tk-dots" aria-hidden="true"></span><strong class="tk-val"${ltrValue ? ' dir="ltr"' : ""}>${escapeHtml(value)}</strong></div>`;
}

export function receiptPaperOptions(
  lang: ReceiptLanguage,
): Array<{ value: ReceiptPaper; label: string }> {
  return [
    {
      value: "roll",
      label:
        lang === "ar"
          ? "طابعة حرارية U.POS · 80 مم (رول 72 مم)"
          : "U.POS Thermal Printer · 80 mm (72 mm roll)",
    },
    {
      value: "roll58",
      label:
        lang === "ar"
          ? "طابعة حرارية U.POS · 58 مم (رول 48 مم)"
          : "U.POS Thermal Printer · 58 mm (48 mm roll)",
    },
    {
      value: "a4",
      label: lang === "ar" ? "ورق A4 عادي" : "A4 sheet",
    },
  ];
}

// Template 1: Kids Area Admission Ticket + Detachable Pickup Stub (reference: IMG_1316)
export function kidsReceiptMarkup(
  ticket: any,
  lang: ReceiptLanguage,
  paper: ReceiptPaper = "roll",
) {
  const snapshot = ticket?.receiptSnapshot || ticket || {};
  const isAr = lang === "ar";
  const ticketNumber = resolveKidsTicketNumber(snapshot, ticket);
  const siblingNames = Array.isArray(snapshot.siblingNames)
    ? snapshot.siblingNames
    : Array.isArray(ticket?.siblingNames)
      ? ticket.siblingNames
      : [];
  const childNames = [snapshot.childName ?? ticket?.childName, ...siblingNames]
    .filter(Boolean)
    .join(isAr ? "، " : ", ");
  const childrenCount =
    1 + (siblingNames.length || Number(snapshot.siblings ?? ticket?.siblings ?? 0));
  const currency = String(snapshot.currency || ticket?.currency || "EGP");
  const vatMinor = Number(snapshot.vatMinor ?? ticket?.vatMinor ?? 0);
  const vatEnabled = Boolean(snapshot.vatEnabled ?? ticket?.vatEnabled ?? vatMinor > 0);
  const vatPercent = Number(snapshot.vatPercent ?? ticket?.vatPercent ?? 14);
  const totalMinor = Number(snapshot.totalMinor ?? ticket?.totalMinor ?? 0);
  const paidMinor = Number(snapshot.paidMinor ?? ticket?.paidMinor ?? 0);
  const dueMinor = Math.max(0, totalMinor - paidMinor);
  const subtotalMinor = Math.max(0, totalMinor - vatMinor);
  const notes = snapshot.notes ?? ticket?.notes;
  const parentName = snapshot.parentName || ticket?.parentName || "—";
  const parentPhone = snapshot.parentPhone || ticket?.parentPhone || "—";
  const startedAt = snapshot.startedAt || ticket?.startedAt;
  const expectedEndAt = snapshot.expectedEndAt || ticket?.expectedEndAt;
  const dur = durationText(snapshot.durationMinutes ?? ticket?.durationMinutes, lang);

  const configuredGrace = Number(
    snapshot.overtimeGraceMinutes ??
      ticket?.pricingSnapshot?.pricingConfig?.overtimeGraceMinutes ??
      ticket?.pricingSnapshot?.overtimeGraceMinutes ??
      snapshot?.pricingSnapshot?.pricingConfig?.overtimeGraceMinutes ??
      snapshot?.pricingConfig?.overtimeGraceMinutes ??
      15,
  );
  const graceMinutes =
    Number.isFinite(configuredGrace) && configuredGrace >= 0 ? configuredGrace : 15;

  const terms = isAr
    ? [
        `عند انتهاء التذكرة، تمنح ${graceMinutes} دقيقة سماح لمغادرة الطفل، وبعدها تضاف تلقائياً تكلفة نصف ساعة إضافية.`,
        "لا يُسمح بخروج أي طفل أو عودته إلا بحضور واستلام ولي الأمر شخصياً، لذا يرجى الاحتفاظ بالسوار والإيصال حتى الخروج النهائي.",
      ]
    : [
        `A ${graceMinutes}-minute grace period follows the scheduled exit time; afterward an extra half-hour charge is added automatically.`,
        "Children may only exit or re-enter accompanied by their guardian. Please keep the wristband and receipt until final exit.",
      ];

  const slogan = isAr
    ? "هدفنا إن الأولاد يلعبوا بأمان والأهالي يرتاحوا شوية .. وعشان كده سميناه PLAYPAUSE"
    : "Where Kids Play Safely and Parents Pause — PLAYPAUSE";

  const entryStr = timeOnlyText(startedAt, lang);
  const exitStr = timeOnlyText(expectedEndAt, lang);

  return `<article class="receipt-sheet kids-receipt kids-v2" data-paper="${paper}" dir="${isAr ? "rtl" : "ltr"}">
    <header class="tk-hero">
      <div class="tk-hero-brand" dir="ltr">
        ${playpauseWordmarkSvg("tk-hero-logo")}
        <div class="tk-hero-slogan">Where Kids Play and Parents Pause</div>
      </div>
      <div class="tk-hero-sep" aria-hidden="true"></div>
      <div class="tk-hero-num" dir="ltr"><span class="tk-hero-hash">#</span><span>${escapeHtml(ticketNumber)}</span></div>
    </header>

    <section class="tk-section">
      ${dottedRow(isAr ? "التاريخ:" : "Date:", dateOnlyText(snapshot.businessDate || startedAt, lang), ICONS.calendar, true)}
      ${dottedRow(isAr ? "وقت الدخول:" : "Entry Time:", entryStr, ICONS.clock, true)}
      ${dottedRow(isAr ? "وقت الخروج:" : "Exit Time:", exitStr, ICONS.timer, true)}
      ${dottedRow(isAr ? "المدة:" : "Duration:", dur, ICONS.clock)}
    </section>

    <section class="tk-totals-card">
      ${vatEnabled ? `<div class="tk-tot-row"><span class="tk-tot-ico">${ICONS.bag}</span><span class="tk-tot-lbl">${isAr ? "قبل الضريبة:" : "Subtotal:"}</span><strong class="tk-tot-val" dir="ltr">${escapeHtml(formatMoney(subtotalMinor, currency, lang))}</strong></div><div class="tk-tot-row"><span class="tk-tot-ico"></span><span class="tk-tot-lbl">${isAr ? `ضريبة (${vatPercent}%):` : `VAT (${vatPercent}%):`}</span><strong class="tk-tot-val" dir="ltr">${escapeHtml(formatMoney(vatMinor, currency, lang))}</strong></div>` : ""}
      <div class="tk-tot-row">
        <span class="tk-tot-ico">${ICONS.bag}</span>
        <span class="tk-tot-lbl">${isAr ? "الإجمالي:" : "Total:"}</span>
        <strong class="tk-tot-val" dir="ltr">${escapeHtml(formatMoney(totalMinor, currency, lang))}</strong>
      </div>
      <div class="tk-tot-row">
        <span class="tk-tot-ico">${ICONS.coins}</span>
        <span class="tk-tot-lbl">${isAr ? "المدفوع:" : "Paid:"}</span>
        <strong class="tk-tot-val" dir="ltr">${escapeHtml(formatMoney(paidMinor, currency, lang))}</strong>
      </div>
      <div class="tk-tot-row tk-tot-due">
        <span class="tk-tot-ico">${ICONS.checkCircle}</span>
        <span class="tk-tot-lbl">${dueMinor > 0 ? (isAr ? "المتبقي:" : "Remaining:") : (isAr ? "الحالة:" : "Status:")}</span>
        <strong class="tk-tot-val" dir="ltr">${escapeHtml(dueMinor > 0 ? formatMoney(dueMinor, currency, lang) : isAr ? "مدفوعة بالكامل" : "PAID")}</strong>
      </div>
    </section>

    <section class="tk-section">
      ${dottedRow(isAr ? "عدد الأطفال:" : "Children:", childrenCount, ICONS.kids, true)}
      ${dottedRow(isAr ? "اسم الطفل:" : "Child Name:", childNames || "—", ICONS.kid)}
      ${dottedRow(isAr ? "ولي الأمر:" : "Parent:", parentName, ICONS.kid)}
      ${dottedRow(isAr ? "الهاتف:" : "Phone:", parentPhone, ICONS.phone, true)}
      ${notes ? dottedRow(isAr ? "ملاحظات:" : "Notes:", notes) : ""}
    </section>

    <section class="tk-terms-card">
      <h2>${isAr ? "الشروط والأحكام:" : "Terms & Conditions:"}</h2>
      <ul>${terms.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>
    </section>

    <div class="tk-safety-pill">
      <span>${isAr ? "منظومة سلامة متكاملة لضمان حماية طفلك" : "Integrated safety system for your child's protection"}</span>
      ${ICONS.shield}
    </div>

    <div class="tk-tear-line" aria-hidden="true">
      <span class="tk-scissors">${ICONS.scissors}</span>
      <span class="tk-tear-label">${isAr ? "قطع هنا (إيصال استلام وسوار الطفل)" : "TEAR HERE (PICKUP STUB)"}</span>
    </div>

    <section class="tk-stub-card" aria-label="${isAr ? "إيصال الاستلام" : "Pickup stub"}">
      <div class="tk-stub-head">
        <strong>${isAr ? `تذكرة <span dir="ltr">#${escapeHtml(ticketNumber)}</span>` : `Ticket #${escapeHtml(ticketNumber)}`}</strong>
        <strong dir="ltr">TICKET #${escapeHtml(ticketNumber)}</strong>
      </div>
      <div class="tk-stub-rows">
        <div><span>${isAr ? "اسم الطفل:" : "Child:"}</span><strong>${escapeHtml(childNames || "—")}</strong></div>
        <div><span>${isAr ? "ولي الأمر:" : "Parent:"}</span><strong>${escapeHtml(parentName)}</strong></div>
        <div><span>${isAr ? "الهاتف:" : "Phone:"}</span><strong dir="ltr">${escapeHtml(parentPhone)}</strong></div>
        <div><span>${isAr ? "المدة:" : "Duration:"}</span><strong dir="ltr">${escapeHtml(dur)} (${escapeHtml(entryStr)} - ${escapeHtml(exitStr)})</strong></div>
      </div>
      <p class="tk-stub-slogan">${escapeHtml(slogan)}</p>
    </section>
  </article>`;
}

// Template 2: Café Kitchen / Bar Preparation Order Slip (reference: IMG_1222)
export function cafeKitchenReceiptMarkup(
  slip: KitchenSlipPayload,
  lang: ReceiptLanguage,
  paper: ReceiptPaper = "roll",
) {
  const isAr = lang === "ar";
  const tableLabel = slip.tableLabel || (isAr ? "تيك أواي" : "Takeaway");
  const tableNumMatch = /\d+/.exec(tableLabel);
  const tableBig = tableNumMatch ? tableNumMatch[0] : tableLabel;
  const orderNo = String(slip.orderNumber || "—").replace(/^#/, "");
  const timeText = timeOnlyText(slip.printedAt || new Date(), lang);
  const printKind = slip.printKind || "initial";
  const items = Array.isArray(slip.items) ? slip.items : [];

  const kindBadge =
    printKind === "update"
      ? `<div class="kt-banner">${isAr ? "تحديث طلب — الأصناف الجديدة / المعدلة فقط" : "ORDER UPDATE — CHANGES ONLY"}</div>`
      : printKind === "reprint"
        ? `<div class="kt-banner kt-banner-reprint">${isAr ? "إعادة طباعة — الطلب بالكامل" : "FULL REPRINT"}</div>`
        : "";

  const itemRows = items
    .map((item) => {
      const name = (isAr ? item.nameAr : item.name) || item.name || item.nameAr || "—";
      const dk = item.deltaKind || "initial";
      const isCancel = dk === "cancelled" || item.quantity === 0;
      const badgeText =
        dk === "added"
          ? isAr ? "جديد" : "NEW"
          : dk === "modified"
            ? isAr ? `تعديل (${item.previousQuantity ?? "?"}→${item.quantity})` : `MOD (${item.previousQuantity ?? "?"}→${item.quantity})`
            : isCancel
              ? isAr ? "ملغي" : "CANCEL"
              : "";
      const qtyDisplay = isCancel ? `${item.previousQuantity ?? 0}` : `${item.quantity}`;
      return `<div class="kt-item${isCancel ? " is-cancelled" : ""}">
        <span class="kt-qty" dir="ltr">${escapeHtml(qtyDisplay)}</span>
        <div class="kt-name-col">
          <strong class="kt-name">${escapeHtml(name)}</strong>
          ${badgeText ? `<span class="kt-tag kt-tag-${escapeHtml(dk)}">${escapeHtml(badgeText)}</span>` : ""}
          ${item.notes ? `<small class="kt-item-note">— ${escapeHtml(item.notes)}</small>` : ""}
        </div>
      </div>`;
    })
    .join("");

  const noteLines = [
    slip.notes ? slip.notes.trim() : "",
  ].filter(Boolean);

  return `<article class="receipt-sheet kitchen-receipt" data-paper="${paper}" dir="ltr">
    <header class="kt-head">
      <div class="kt-brand-stack">
        <span>PLAY</span>
        <span>PAUSE</span>
        <span>CAFÉ</span>
        <svg class="kt-swoop" viewBox="0 0 120 12" xmlns="http://www.w3.org/2000/svg"><path d="M2 10 Q58 1 118 4" fill="none" stroke="#1860c8" stroke-width="4" stroke-linecap="round"/></svg>
      </div>
      <div class="kt-meta-col">
        <div class="kt-table-title">Table<br><strong>${escapeHtml(tableBig)}</strong></div>
        <div class="kt-order-no">Order <strong>#${escapeHtml(orderNo)}</strong></div>
        <div class="kt-time">${ICONS.clock} <span>${escapeHtml(timeText)}</span></div>
      </div>
    </header>

    ${kindBadge}
    <hr class="kt-dashed" />

    <section class="kt-items">
      ${itemRows || `<div class="kt-empty">${isAr ? "لا توجد تعديلات جديدة للطباعة" : "No new items to print"}</div>`}
    </section>

    <hr class="kt-dashed" />

    ${
      noteLines.length
        ? `<section class="kt-notes-box">
            <div class="kt-notes-icon">${ICONS.chefHat}</div>
            <div class="kt-notes-body">
              <strong>Special Notes:</strong>
              <p>${escapeHtml(noteLines.join("\n")).replace(/\n/g, "<br>")}</p>
            </div>
          </section>`
        : ""
    }

    <footer class="kt-footer">
      <span class="kt-foot-line"></span>
      <span class="kt-foot-brand">PLAYPAUSE</span>
      <span class="kt-foot-line"></span>
    </footer>
  </article>`;
}

function cafeItemRow(item: any, lang: ReceiptLanguage, currency: string) {
  const name = (lang === "ar" ? item.nameAr : item.name) || item.name || item.nameAr || "—";
  const quantity = Number(item.quantity || 0);
  const priceMinor = Number(
    item.lineTotalMinor ??
      item.lineMinor ??
      Number(item.unitPriceMinor ?? item.unitMinor ?? 0) * quantity,
  );
  const modifiers = Array.isArray(item.modifiers)
    ? item.modifiers.map((m: any) => m.name || m).join(" · ")
    : "";
  const extraParts = [
    modifiers,
    item.variant || "",
    Array.isArray(item.addons) ? item.addons.join(", ") : "",
    item.notes || "",
  ].filter(Boolean);
  return `<tr class="ci-row">
    <td class="ci-qty" dir="ltr">${escapeHtml(quantity)}</td>
    <td class="ci-name">${escapeHtml(name)}${extraParts.length ? `<small>${escapeHtml(extraParts.join(" · "))}</small>` : ""}</td>
    <td class="ci-amt" dir="ltr">${escapeHtml(formatMoney(priceMinor, currency, lang))}</td>
  </tr>`;
}

// Template 3: Café Final Customer Invoice (reference: IMG_1169)
export function cafeReceiptMarkup(
  snapshot: any,
  lang: ReceiptLanguage,
  paper: ReceiptPaper = "roll",
) {
  const receipt = snapshot?.receiptSnapshot || snapshot || {};
  const isAr = lang === "ar";
  const currency = String(receipt.currency || "EGP");
  const items = Array.isArray(receipt.items) ? receipt.items : [];
  const payments = Array.isArray(receipt.payments) ? receipt.payments : [];
  const serviceMinor = Number(receipt.serviceMinor || 0);
  const taxMinor = Number(receipt.taxMinor || 0);
  const discountMinor = Number(receipt.discountMinor || 0);
  const subtotalMinor = Number(receipt.subtotalMinor || 0);
  const totalMinor = Number(receipt.totalMinor || 0);
  const paidMinor = Number(receipt.paidMinor || 0);
  const dueMinor = Number(receipt.dueMinor || Math.max(0, totalMinor - paidMinor));
  const issuedAt = receipt.settledAt || receipt.issuedAt || receipt.createdAt || new Date();
  const tableLabel = String(receipt.tableLabel || receipt.stationLabel || (isAr ? "تيك أواي" : "Takeaway"));
  const orderNumber = String(receipt.invoiceNumber || receipt.orderNumber || receipt.dailyNumber || "—").replace(/^#/, "");
  const cashierName = String(receipt.cashierName || "—");

  const paymentText = payments.length
    ? payments
        .map(
          (p: any) =>
            `${p.method || "—"} · ${formatMoney(Number(p.amountMinor || 0), String(p.currency || currency), lang)}`,
        )
        .join(" / ")
    : receipt.paymentMethod || "";

  const previewBanner =
    receipt.status === "preview"
      ? `<p class="receipt-preview-banner">${isAr ? "معاينة فقط — لم تتم تسوية الفاتورة" : "PREVIEW ONLY — INVOICE NOT SETTLED"}</p>`
      : "";

  return `<article class="receipt-sheet cafe-receipt cafe-inv-v2" data-paper="${paper}" dir="${isAr ? "rtl" : "ltr"}">
    ${previewBanner}
    <header class="ci-head" dir="ltr">
      <div class="ci-brand-col">
        <div class="ci-wordmark">PLAYPAUSE<br><span>CAFÉ</span></div>
        <svg class="ci-swoop" viewBox="0 0 130 12" xmlns="http://www.w3.org/2000/svg"><path d="M2 10 Q64 1 128 4" fill="none" stroke="#0c3c94" stroke-width="3.6" stroke-linecap="round"/></svg>
      </div>
      ${ICONS.barista}
    </header>

    <hr class="ci-blue-rule" />

    <section class="ci-order-strip" dir="ltr">
      <div class="ci-table-pill">${escapeHtml(tableLabel)}</div>
      <span class="ci-vsep" aria-hidden="true"></span>
      <div class="ci-order-num">
        <small>Order Number</small>
        <strong>#${escapeHtml(orderNumber)}</strong>
      </div>
    </section>

    <div class="ci-meta-line">
      <span>${isAr ? "التاريخ:" : "Date:"} <b dir="ltr">${escapeHtml(dateOnlyText(issuedAt, lang))}</b></span>
      <span>|</span>
      <span>${isAr ? "الوقت:" : "Time:"} <b dir="ltr">${escapeHtml(timeOnlyText(issuedAt, lang))}</b></span>
      <span>|</span>
      <span>${isAr ? "الكاشير:" : "Cashier:"} <b>${escapeHtml(cashierName)}</b></span>
    </div>

    <hr class="ci-blue-rule" />

    <table class="ci-table">
      <thead>
        <tr>
          <th class="ci-qty">${isAr ? "الكمية" : "Qty"}</th>
          <th class="ci-name">${isAr ? "الصنف" : "Item"}</th>
          <th class="ci-amt">${isAr ? "المبلغ" : "Amount"}</th>
        </tr>
      </thead>
      <tbody>
        ${items.map((item: any) => cafeItemRow(item, lang, currency)).join("")}
      </tbody>
    </table>

    <hr class="ci-blue-rule" />

    <section class="ci-totals">
      <div class="ci-trow"><span>${isAr ? "المجموع الفرعي" : "Subtotal"}</span><strong dir="ltr">${escapeHtml(formatMoney(subtotalMinor, currency, lang))}</strong></div>
      ${discountMinor > 0 ? `<div class="ci-trow"><span>${isAr ? "الخصم" : "Discount"}</span><strong dir="ltr">−${escapeHtml(formatMoney(discountMinor, currency, lang))}</strong></div>` : ""}
      ${receipt.serviceEnabled || serviceMinor > 0 ? `<div class="ci-trow"><span>${isAr ? `رسوم الخدمة (${receipt.serviceRatePercent ?? 12}%)` : `Service Charge (${receipt.serviceRatePercent ?? 12}%)`}</span><strong dir="ltr">${escapeHtml(formatMoney(serviceMinor, currency, lang))}</strong></div>` : ""}
      ${receipt.vatEnabled || taxMinor > 0 ? `<div class="ci-trow"><span>${isAr ? `ضريبة القيمة المضافة (${receipt.vatRatePercent ?? 14}%)` : `VAT (${receipt.vatRatePercent ?? 14}%)`}</span><strong dir="ltr">${escapeHtml(formatMoney(taxMinor, currency, lang))}</strong></div>` : ""}
    </section>

    <div class="ci-total-pill">
      <span>${isAr ? "الإجمالي" : "TOTAL"}</span>
      <strong dir="ltr">${escapeHtml(formatMoney(totalMinor, currency, lang))}</strong>
    </div>

    ${
      paymentText || paidMinor > 0 || dueMinor > 0
        ? `<div class="ci-pay-info">
            ${paymentText ? `<div><span>${isAr ? "طريقة الدفع:" : "Payment:"}</span><strong>${escapeHtml(paymentText)}</strong></div>` : ""}
            <div><span>${isAr ? "المدفوع:" : "Paid:"} <b dir="ltr">${escapeHtml(formatMoney(paidMinor, currency, lang))}</b></span><span>${isAr ? "المتبقي:" : "Due:"} <b dir="ltr">${escapeHtml(formatMoney(dueMinor, currency, lang))}</b></span></div>
          </div>`
        : ""
    }

    <hr class="ci-blue-rule" />

    <footer class="ci-footer">
      <div class="ci-thanks">${isAr ? "شكراً لزيارتكم!" : "THANK YOU FOR VISITING!"}</div>
      <div class="ci-foot-brand">PLAYPAUSE</div>
      <svg class="ci-swoop-sm" viewBox="0 0 110 10" xmlns="http://www.w3.org/2000/svg"><path d="M2 8 Q55 1 108 4" fill="none" stroke="#0c3c94" stroke-width="3" stroke-linecap="round"/></svg>
    </footer>
  </article>`;
}

function detectPaper(markup: string, explicit?: ReceiptPaper): ReceiptPaper | null {
  if (explicit) return explicit;
  const match = /data-paper="(roll58|roll|a4)"/.exec(markup);
  return match ? (match[1] as ReceiptPaper) : null;
}

function dynamicPageRule(paper: ReceiptPaper | null): string {
  if (paper === "roll") {
    return "@page { size: 80mm auto; margin: 0mm; } html, body { width: 80mm; max-width: 80mm; margin: 0; padding: 0; background: #fff; }";
  }
  if (paper === "roll58") {
    return "@page { size: 58mm auto; margin: 0mm; } html, body { width: 58mm; max-width: 58mm; margin: 0; padding: 0; background: #fff; }";
  }
  if (paper === "a4") {
    return "@page { size: A4 portrait; margin: 8mm; } html, body { margin: 0; padding: 0; background: #fff; }";
  }
  return "@page { margin: 6mm; } html, body { margin: 0; padding: 0; background: #fff; }";
}

const CORE_PRINT_CSS_FALLBACK = `
  *, *::before, *::after { box-sizing: border-box; }
  html, body { background: #fff !important; color: #111 !important; font-family: "Cairo", "Noto Sans Arabic", Arial, sans-serif; margin: 0; padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .receipt-sheet { margin: 0 auto; background: #fff; color: #111; line-height: 1.38; box-shadow: none !important; }
  .kids-v2[data-paper="roll"], .kitchen-receipt[data-paper="roll"], .cafe-inv-v2[data-paper="roll"], .shift-summary-receipt[data-paper="roll"] { width: 72mm; padding: 2.5mm 2mm 4mm; font-size: 11px; }
  .kids-v2[data-paper="roll58"], .kitchen-receipt[data-paper="roll58"], .cafe-inv-v2[data-paper="roll58"], .shift-summary-receipt[data-paper="roll58"] { width: 48mm; padding: 1.5mm 1mm 3mm; font-size: 9.5px; }
  .kids-v2[data-paper="a4"], .kitchen-receipt[data-paper="a4"], .cafe-inv-v2[data-paper="a4"], .shift-summary-receipt[data-paper="a4"] { width: 100%; max-width: 190mm; padding: 6mm; font-size: 13px; }
  .shift-summary-receipt table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  .shift-summary-receipt th, .shift-summary-receipt td { padding: 4px 2px; border-bottom: 1px dotted #94a3b8; font-size: 0.92em; }
  .shift-summary-receipt td:last-child, .shift-summary-receipt th:last-child { text-align: end; font-weight: 800; font-variant-numeric: tabular-nums; }
  @media print { html, body { background: #fff !important; } .receipt-sheet { box-shadow: none !important; margin: 0 auto !important; } }
`;

let cachedReceiptCssText: string | null = null;
let receiptCssFetchPromise: Promise<string> | null = null;

function warmReceiptPrintCss(): Promise<string> {
  if (cachedReceiptCssText !== null) return Promise.resolve(cachedReceiptCssText);
  if (typeof window === "undefined" || typeof fetch !== "function") {
    return Promise.resolve(CORE_PRINT_CSS_FALLBACK);
  }
  if (!receiptCssFetchPromise) {
    receiptCssFetchPromise = fetch("/assets/receipt-print.css", { cache: "force-cache" })
      .then((res) => (res.ok ? res.text() : ""))
      .then((txt) => {
        cachedReceiptCssText = txt ? `${CORE_PRINT_CSS_FALLBACK}\n${txt}` : CORE_PRINT_CSS_FALLBACK;
        return cachedReceiptCssText;
      })
      .catch(() => {
        cachedReceiptCssText = CORE_PRINT_CSS_FALLBACK;
        return cachedReceiptCssText;
      });
  }
  return receiptCssFetchPromise;
}

function shouldPreferInDocumentPrint(): boolean {
  if (typeof window === "undefined") return false;
  const ua = (window.navigator?.userAgent || "").toLowerCase();
  const isIOS = /iphone|ipad|ipod/.test(ua) || (ua.includes("macintosh") && "ontouchend" in document);
  const isAndroid = /android/.test(ua);
  const isStandalone =
    Boolean(window.matchMedia?.("(display-mode: standalone)").matches) ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  // iOS Safari, Android WebViews/Chrome, and standalone mobile PWAs reliably print the active document
  // but frequently ignore or blank out hidden iframe.contentWindow.print() jobs.
  return isIOS || (isAndroid && isStandalone);
}

function printViaInDocumentRoot(markup: string, paper: ReceiptPaper | null, cssText: string): boolean {
  try {
    const existingRoot = document.getElementById("pp-direct-print-root");
    if (existingRoot) existingRoot.remove();
    const existingStyle = document.getElementById("pp-direct-print-style");
    if (existingStyle) existingStyle.remove();

    const styleEl = document.createElement("style");
    styleEl.id = "pp-direct-print-style";
    styleEl.textContent = `
      #pp-direct-print-root { display: none; }
      @media print {
        ${dynamicPageRule(paper)}
        ${cssText}
        html.pp-direct-printing body > *:not(#pp-direct-print-root) { display: none !important; }
        html.pp-direct-printing #pp-direct-print-root {
          display: block !important;
          width: 100% !important;
          margin: 0 auto !important;
          padding: 0 !important;
          background: #fff !important;
          color: #111 !important;
        }
      }
    `;

    const printRoot = document.createElement("div");
    printRoot.id = "pp-direct-print-root";
    printRoot.setAttribute("data-paper", paper || "auto");
    printRoot.innerHTML = markup;

    document.head.appendChild(styleEl);
    document.body.appendChild(printRoot);
    document.documentElement.classList.add("pp-direct-printing");

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.documentElement.classList.remove("pp-direct-printing");
      if (printRoot.isConnected) printRoot.remove();
      if (styleEl.isConnected) styleEl.remove();
    };

    window.addEventListener(
      "afterprint",
      () => {
        window.setTimeout(cleanup, 1500);
      },
      { once: true },
    );
    window.setTimeout(cleanup, 60_000);

    window.setTimeout(() => {
      try {
        window.focus();
        window.print();
      } catch {
        cleanup();
      }
    }, 60);

    return true;
  } catch {
    document.documentElement.classList.remove("pp-direct-printing");
    return false;
  }
}

export function shiftSummaryReceiptMarkup(
  data: {
    title: string;
    shiftId: string;
    cashier: string;
    openedAt: string;
    duration: string;
    currency: string;
    rows: Array<{ label: string; value: string }>;
  },
  lang: "ar" | "en" = "ar",
  paper: ReceiptPaper = "roll",
): string {
  const dir = lang === "ar" ? "rtl" : "ltr";
  const rowsHtml = data.rows
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.label)}</td><td dir="ltr">${escapeHtml(r.value)}</td></tr>`,
    )
    .join("");
  return `
    <article class="receipt-sheet shift-summary-receipt" data-paper="${escapeHtml(paper)}" dir="${dir}">
      <div style="text-align:center;border-bottom:2px solid #0c3c94;padding-bottom:6px;margin-bottom:6px">
        <div style="font-size:1.35em;font-weight:900;color:#0c3c94">PLAYPAUSE</div>
        <div style="font-size:0.95em;font-weight:800">${escapeHtml(data.title)}</div>
        <div style="font-size:0.78em;color:#475569">${escapeHtml(data.cashier)} · ${escapeHtml(data.duration)}</div>
        <div style="font-size:0.72em;color:#64748b" dir="ltr">${escapeHtml(data.openedAt)} · #${escapeHtml(data.shiftId.slice(0, 8))}</div>
      </div>
      <table>
        <tbody>${rowsHtml}</tbody>
      </table>
      <div style="text-align:center;margin-top:10px;padding-top:6px;border-top:1px dashed #64748b;font-size:0.76em;font-weight:700">
        ${escapeHtml(lang === "ar" ? "تمت الطباعة من نظام PLAYPAUSE" : "Printed from PLAYPAUSE OS")}
      </div>
    </article>
  `;
}

export function openReceiptPrint(
  markup: string,
  title: string,
  existingWindow?: Window | null,
  paper?: ReceiptPaper,
) {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  const cssUrl = new URL("/assets/receipt-print.css", window.location.href).href;
  const resolvedPaper = detectPaper(markup, paper);
  const pageStyle = dynamicPageRule(resolvedPaper);
  const docLang = markup.includes('dir="ltr"') && !markup.includes('dir="rtl"') ? "en" : "ar";
  const inlineCss = cachedReceiptCssText || CORE_PRINT_CSS_FALLBACK;
  const shouldLinkExternalCss = !cachedReceiptCssText;
  const htmlDoc = `<!doctype html><html lang="${docLang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${inlineCss}\n${pageStyle}</style>${shouldLinkExternalCss ? `<link rel="stylesheet" href="${escapeHtml(cssUrl)}" id="pp-receipt-css">` : ""}</head><body class="receipt-print-page" data-paper="${escapeHtml(resolvedPaper || "auto")}">${markup}</body></html>`;

  // Pre-warm CSS cache in background for instant offline/next-print reliability.
  if (!cachedReceiptCssText) {
    void warmReceiptPrintCss();
  }

  const triggerWhenReady = (win: Window, onDone?: () => void, onFailure?: () => void) => {
    let fired = false;
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (onDone) onDone();
    };
    const scheduleCleanup = () => {
      // Keep the iframe alive long enough for OS thermal spoolers to finish reading the job.
      window.setTimeout(cleanup, 15_000);
    };
    const fire = () => {
      if (fired) return;
      fired = true;
      try {
        if (onDone) {
          win.addEventListener("afterprint", scheduleCleanup, { once: true });
          window.setTimeout(cleanup, 60_000);
        }
        win.focus();
        win.print();
      } catch {
        cleanup();
        if (onFailure) onFailure();
      }
    };

    const cssLink = win.document.getElementById("pp-receipt-css");
    let cssReady = !cssLink;
    let imgsReady = false;
    let fontsReady = false;

    const maybeFire = () => {
      if (cssReady && imgsReady && fontsReady) {
        window.setTimeout(fire, 60);
      }
    };

    const checkImages = () => {
      const imgs = Array.from(win.document.images || []);
      const pending = imgs.filter((img) => !img.complete);
      if (pending.length === 0) {
        imgsReady = true;
        maybeFire();
        return;
      }
      let settled = 0;
      const bump = () => {
        settled += 1;
        if (settled >= pending.length) {
          imgsReady = true;
          maybeFire();
        }
      };
      pending.forEach((img) => {
        img.addEventListener("load", bump, { once: true });
        img.addEventListener("error", bump, { once: true });
      });
    };

    if (cssLink) {
      const markCss = () => {
        cssReady = true;
        checkImages();
      };
      cssLink.addEventListener("load", markCss, { once: true });
      cssLink.addEventListener("error", markCss, { once: true });
    } else {
      checkImages();
    }

    const fonts = (win.document as Document & { fonts?: FontFaceSet }).fonts;
    if (fonts && typeof fonts.ready?.then === "function") {
      let fontDone = false;
      const markFonts = () => {
        if (fontDone) return;
        fontDone = true;
        fontsReady = true;
        maybeFire();
      };
      fonts.ready.then(markFonts).catch(markFonts);
      window.setTimeout(markFonts, 500);
    } else {
      fontsReady = true;
    }

    // Hard cap so print dialog always opens promptly even if an external asset stalls.
    window.setTimeout(fire, 1200);
  };

  if (existingWindow && !existingWindow.closed) {
    existingWindow.document.open();
    existingWindow.document.write(htmlDoc);
    existingWindow.document.close();
    try {
      existingWindow.opener = null;
    } catch {
      /* ignore */
    }
    triggerWhenReady(existingWindow);
    return true;
  }

  // On iOS Safari / Android installed PWAs, prefer active-document @media print.
  if (shouldPreferInDocumentPrint()) {
    return printViaInDocumentRoot(markup, resolvedPaper, inlineCss);
  }

  try {
    const existingFrame = document.getElementById("pp-thermal-print-frame");
    if (existingFrame) existingFrame.remove();

    const frameWidth =
      resolvedPaper === "roll58" ? "58mm" : resolvedPaper === "a4" ? "210mm" : "80mm";
    const iframe = document.createElement("iframe");
    iframe.id = "pp-thermal-print-frame";
    iframe.title = title;
    iframe.setAttribute("aria-hidden", "true");
    // Size the print frame to the actual paper dimensions off-screen (never 1px / opacity:0),
    // which prevents blank/cancelled jobs in Chrome, Edge, and Windows thermal spoolers.
    iframe.style.position = "fixed";
    iframe.style.left = "-10000px";
    iframe.style.top = "0";
    iframe.style.width = frameWidth;
    iframe.style.minHeight = "220mm";
    iframe.style.height = "240mm";
    iframe.style.border = "0";
    iframe.style.margin = "0";
    iframe.style.padding = "0";
    iframe.style.background = "#ffffff";
    iframe.style.opacity = "1";
    iframe.style.visibility = "visible";
    iframe.style.pointerEvents = "none";
    document.body.appendChild(iframe);

    const frameWin = iframe.contentWindow;
    const doc = frameWin?.document;
    if (!frameWin || !doc) {
      iframe.remove();
      return printViaInDocumentRoot(markup, resolvedPaper, inlineCss);
    }
    doc.open();
    doc.write(htmlDoc);
    doc.close();
    triggerWhenReady(
      frameWin,
      () => {
        if (iframe.isConnected) iframe.remove();
      },
      () => {
        printViaInDocumentRoot(markup, resolvedPaper, inlineCss);
      },
    );
    return true;
  } catch {
    return printViaInDocumentRoot(markup, resolvedPaper, inlineCss);
  }
}

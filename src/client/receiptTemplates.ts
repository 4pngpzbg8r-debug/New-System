import { formatMoney } from "./api.js";

export type ReceiptLanguage = "ar" | "en";
export type ReceiptPaper = "roll" | "roll58" | "a4";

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

function dateText(value: unknown, lang: ReceiptLanguage, time = false) {
  const date = value instanceof Date ? value : new Date(String(value || ""));
  if (!Number.isFinite(date.getTime())) return "—";
  const locale = lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB-u-nu-latn";
  return new Intl.DateTimeFormat(locale, {
    timeZone: "Africa/Cairo",
    numberingSystem: "latn",
    ...(time
      ? {
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23" as const,
        }
      : { year: "numeric", month: "2-digit", day: "2-digit" }),
  }).format(date);
}

function durationText(value: unknown, lang: ReceiptLanguage) {
  const minutes = Number(value);
  if (!Number.isSafeInteger(minutes) || minutes < 0) return "—";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (lang === "ar")
    return [hours ? `${hours} س` : "", rest ? `${rest} د` : ""].filter(Boolean).join(" ") || "0 د";
  return (
    [hours ? `${hours} hr` : "", rest ? `${rest} min` : ""].filter(Boolean).join(" ") || "0 min"
  );
}

function detail(label: string, value: unknown) {
  return `<div class="receipt-row"><span class="receipt-label">${escapeHtml(label)}</span><strong class="receipt-value">${escapeHtml(value)}</strong></div>`;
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

function kidsTicketStub(
  snapshot: any,
  ticket: any,
  lang: ReceiptLanguage,
  ticketNumber: string,
  title: string,
  branded: boolean,
) {
  const siblingNames = Array.isArray(snapshot.siblingNames)
    ? snapshot.siblingNames
    : Array.isArray(ticket?.siblingNames)
      ? ticket.siblingNames
      : [];
  const childNames = [snapshot.childName ?? ticket?.childName, ...siblingNames]
    .filter(Boolean)
    .join(lang === "ar" ? "، " : ", ");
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
  const copyTag = branded
    ? lang === "ar"
      ? "نسخة العميل"
      : "CUSTOMER RECEIPT"
    : lang === "ar"
      ? "نسخة البوابة / الكاشير"
      : "GATE / COUNTER COPY";
  const rows = [
    detail(
      lang === "ar" ? "التاريخ:" : "Date:",
      dateText(snapshot.businessDate || snapshot.startedAt || ticket?.startedAt, lang),
    ),
    detail(
      lang === "ar" ? "وقت الدخول:" : "Entry:",
      dateText(snapshot.startedAt || ticket?.startedAt, lang, true),
    ),
    detail(
      lang === "ar" ? "وقت الخروج:" : "Exit:",
      dateText(snapshot.expectedEndAt || ticket?.expectedEndAt, lang, true),
    ),
    detail(
      lang === "ar" ? "المدة:" : "Duration:",
      durationText(snapshot.durationMinutes ?? ticket?.durationMinutes, lang),
    ),
    ...(vatEnabled
      ? [
          detail(
            lang === "ar" ? "قبل الضريبة:" : "Subtotal:",
            formatMoney(subtotalMinor, currency, lang),
          ),
          detail(
            lang === "ar" ? `ضريبة (${vatPercent}٪):` : `VAT (${vatPercent}%):`,
            formatMoney(vatMinor, currency, lang),
          ),
        ]
      : []),
    detail(lang === "ar" ? "الإجمالي:" : "Total:", formatMoney(totalMinor, currency, lang)),
    detail(lang === "ar" ? "المدفوع:" : "Paid:", formatMoney(paidMinor, currency, lang)),
    ...(dueMinor > 0
      ? [detail(lang === "ar" ? "المتبقي:" : "Due:", formatMoney(dueMinor, currency, lang))]
      : []),
    detail(lang === "ar" ? "عدد الأطفال:" : "Children:", childrenCount),
    detail(lang === "ar" ? "اسم الطفل:" : "Child:", childNames || "—"),
    detail(
      lang === "ar" ? "ولي الأمر:" : "Guardian:",
      snapshot.parentName || ticket?.parentName || "—",
    ),
    detail(
      lang === "ar" ? "الهاتف:" : "Phone:",
      snapshot.parentPhone || ticket?.parentPhone || "—",
    ),
    ...(notes ? [detail(lang === "ar" ? "ملاحظات:" : "Notes:", notes)] : []),
  ].join("");
  const brand = branded
    ? `<div class="ticket-wordmark">PLAYPAUSE</div><div class="ticket-submark">KIDS AREA TICKET</div><div class="ticket-copy-tag">${escapeHtml(copyTag)}</div>`
    : `<div class="ticket-wordmark-sm">PLAYPAUSE</div><div class="ticket-copy-tag">${escapeHtml(copyTag)}</div>`;
  return `<section class="ticket-stub ${branded ? "ticket-stub-branded" : "ticket-stub-plain"}" aria-label="${escapeHtml(title)}"><header class="ticket-brand">${brand}</header><div class="ticket-fields">${rows}</div><aside class="ticket-number"><strong>#${escapeHtml(ticketNumber)}</strong><span>${lang === "ar" ? "رقم التذكرة" : "TICKET NO."}</span></aside></section>`;
}

export function kidsReceiptMarkup(
  ticket: any,
  lang: ReceiptLanguage,
  paper: ReceiptPaper = "roll",
) {
  const snapshot = ticket?.receiptSnapshot || ticket || {};
  const ticketNumber = String(
    snapshot.ticketNumber ??
      snapshot.dailyNumber ??
      ticket?.ticketNumber ??
      ticket?.dailyNumber ??
      ticket?.code ??
      "—",
  );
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
  const terms =
    lang === "ar"
      ? [
          `بعد انتهاء التذكرة، تُمنح ${graceMinutes} دقيقة سماح لمغادرة الطفل، وبعدها تُضاف تلقائياً تكلفة نصف ساعة إضافية.`,
          "لا يُسمح بخروج أي طفل أو عودته إلا بحضور واستلام ولي الأمر شخصياً.",
          "يرجى الاحتفاظ بالسوار والإيصال حتى الخروج النهائي.",
        ]
      : [
          `A ${graceMinutes}-minute grace period follows the scheduled exit time; afterward an extra half-hour charge is added automatically.`,
          "Children may only exit or re-enter accompanied by their guardian.",
          "Please keep the wristband and receipt until final exit.",
        ];
  const footer =
    lang === "ar"
      ? "هدفنا أن الأولاد يلعبوا بأمان والأهالي يرتاحوا شوية — PLAYPAUSE"
      : "Where kids play safely and parents pause — PLAYPAUSE";
  const stubTitle = lang === "ar" ? "تذكرة منطقة الأطفال" : "Kids Area ticket";
  return `<article class="receipt-sheet kids-receipt" data-paper="${paper}" dir="${lang === "ar" ? "rtl" : "ltr"}">${kidsTicketStub(snapshot, ticket, lang, ticketNumber, stubTitle, true)}${kidsTicketStub(snapshot, ticket, lang, ticketNumber, stubTitle, false)}<section class="ticket-terms"><h2>${lang === "ar" ? "الشروط والأحكام:" : "Terms & Conditions"}</h2><ul>${terms.map((term) => `<li>${escapeHtml(term)}</li>`).join("")}</ul><p>${escapeHtml(footer)}</p></section></article>`;
}

function cafeItemLine(item: any, lang: ReceiptLanguage, currency: string) {
  const name = (lang === "ar" ? item.nameAr : item.name) || item.name || item.nameAr || "—";
  const quantity = Number(item.quantity || 0);
  const priceMinor = Number(
    item.lineTotalMinor ??
      item.lineMinor ??
      Number(item.unitPriceMinor ?? item.unitMinor ?? 0) * quantity,
  );
  const modifiers = Array.isArray(item.modifiers)
    ? item.modifiers.map((modifier: any) => modifier.name || modifier).join(" · ")
    : "";
  return `<div class="cafe-receipt-line"><span>${escapeHtml(name)} × ${escapeHtml(quantity)}</span><strong>${escapeHtml(formatMoney(priceMinor, currency, lang))}</strong>${modifiers ? `<small>${escapeHtml(modifiers)}</small>` : ""}${item.variant ? `<small>${escapeHtml(item.variant)}</small>` : ""}${Array.isArray(item.addons) && item.addons.length ? `<small>${escapeHtml(item.addons.join(", "))}</small>` : ""}${item.notes ? `<small>${escapeHtml(item.notes)}</small>` : ""}</div>`;
}

export function cafeReceiptMarkup(
  snapshot: any,
  lang: ReceiptLanguage,
  paper: ReceiptPaper = "roll",
) {
  const receipt = snapshot?.receiptSnapshot || snapshot || {};
  const currency = String(receipt.currency || "EGP");
  const items = Array.isArray(receipt.items) ? receipt.items : [];
  const payments = Array.isArray(receipt.payments) ? receipt.payments : [];
  const serviceMinor = Number(receipt.serviceMinor || 0);
  const taxMinor = Number(receipt.taxMinor || 0);
  const discountMinor = Number(receipt.discountMinor || 0);
  const title = lang === "ar" ? "فاتورة كافيه PLAYPAUSE" : "PLAYPAUSE Café receipt";
  const paymentText = payments.length
    ? payments
        .map(
          (payment: any) =>
            `${payment.method || "—"} · ${formatMoney(Number(payment.amountMinor || 0), String(payment.currency || currency), lang)}`,
        )
        .join(" / ")
    : receipt.paymentMethod || "—";
  const metaRows = [
    detail(
      lang === "ar" ? "التاريخ:" : "Date:",
      dateText(receipt.settledAt || receipt.issuedAt || receipt.createdAt, lang, true),
    ),
    detail(lang === "ar" ? "رقم الفاتورة:" : "Invoice:", receipt.invoiceNumber || "—"),
    detail(lang === "ar" ? "الموظف:" : "Cashier:", receipt.cashierName || "—"),
    detail(
      lang === "ar" ? "الطاولة:" : "Table:",
      receipt.tableLabel || receipt.stationLabel || "—",
    ),
    ...(receipt.shiftId ? [detail(lang === "ar" ? "الوردية:" : "Shift:", receipt.shiftId)] : []),
  ].join("");
  const subtotal = formatMoney(Number(receipt.subtotalMinor || 0), currency, lang);
  const discount = formatMoney(discountMinor, currency, lang);
  const total = formatMoney(Number(receipt.totalMinor || 0), currency, lang);
  const paid = formatMoney(Number(receipt.paidMinor || 0), currency, lang);
  const due = formatMoney(Number(receipt.dueMinor || 0), currency, lang);
  const previewBanner =
    receipt.status === "preview"
      ? `<p class="receipt-preview-banner">${lang === "ar" ? "معاينة فقط — لم تتم تسوية الفاتورة" : "PREVIEW ONLY — INVOICE NOT SETTLED"}</p>`
      : "";
  return `<article class="receipt-sheet cafe-receipt" data-paper="${paper}" dir="${lang === "ar" ? "rtl" : "ltr"}">${previewBanner}<header class="cafe-receipt-brand"><img src="/assets/playpause-mark.png" alt="PLAYPAUSE"><h1>${title}</h1></header><section class="cafe-receipt-meta">${metaRows}</section><div class="cafe-receipt-items">${items.map((item: any) => cafeItemLine(item, lang, currency)).join("")}</div><section class="cafe-receipt-totals">${detail(lang === "ar" ? "الإجمالي قبل الخصم:" : "Subtotal:", subtotal)}${discountMinor ? detail(lang === "ar" ? "الخصم:" : "Discount:", `−${discount}`) : ""}${receipt.serviceEnabled || serviceMinor ? detail(lang === "ar" ? `رسوم الخدمة (${receipt.serviceRatePercent ?? 0}٪):` : `Service charge (${receipt.serviceRatePercent ?? 0}%):`, formatMoney(serviceMinor, currency, lang)) : ""}${receipt.vatEnabled || taxMinor ? detail(lang === "ar" ? `ضريبة القيمة المضافة (${receipt.vatRatePercent ?? 0}٪):` : `VAT (${receipt.vatRatePercent ?? 0}%):`, formatMoney(taxMinor, currency, lang)) : ""}<div class="cafe-grand-total"><span>${lang === "ar" ? "الإجمالي النهائي:" : "Grand total:"}</span><strong>${total}</strong></div>${detail(lang === "ar" ? "المدفوع:" : "Paid:", paid)}${detail(lang === "ar" ? "المتبقي:" : "Due:", due)}${detail(lang === "ar" ? "طريقة الدفع:" : "Payment method:", paymentText)}</section><footer class="cafe-receipt-footer">${lang === "ar" ? "شكراً لزيارتكم PLAYPAUSE" : "Thank you for visiting PLAYPAUSE"}</footer></article>`;
}

function detectPaper(markup: string, explicit?: ReceiptPaper): ReceiptPaper | null {
  if (explicit) return explicit;
  const match = /data-paper="(roll58|roll|a4)"/.exec(markup);
  return match ? (match[1] as ReceiptPaper) : null;
}

function dynamicPageRule(paper: ReceiptPaper | null): string {
  if (paper === "roll") {
    return "@page { size: 80mm auto; margin: 0mm; } html, body { width: 80mm; margin: 0; padding: 0; background: #fff; }";
  }
  if (paper === "roll58") {
    return "@page { size: 58mm auto; margin: 0mm; } html, body { width: 58mm; margin: 0; padding: 0; background: #fff; }";
  }
  if (paper === "a4") {
    return "@page { size: A4 portrait; margin: 8mm; } html, body { margin: 0; padding: 0; background: #fff; }";
  }
  return "";
}

export function openReceiptPrint(
  markup: string,
  title: string,
  existingWindow?: Window | null,
  paper?: ReceiptPaper,
) {
  const cssUrl = new URL("/assets/receipt-print.css", window.location.href).href;
  const resolvedPaper = detectPaper(markup, paper);
  const pageStyle = dynamicPageRule(resolvedPaper);
  const htmlDoc = `<!doctype html><html lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cairo:wght@500;700;800;900&display=swap"><link rel="stylesheet" href="${escapeHtml(cssUrl)}" id="pp-receipt-css"><style>${pageStyle}</style></head><body class="receipt-print-page" data-paper="${escapeHtml(resolvedPaper || "auto")}">${markup}</body></html>`;

  const triggerWhenReady = (win: Window, onDone?: () => void) => {
    let fired = false;
    const cleanup = () => {
      if (onDone) onDone();
    };
    const fire = () => {
      if (fired) return;
      fired = true;
      try {
        if (onDone) {
          win.addEventListener("afterprint", cleanup, { once: true });
          window.setTimeout(cleanup, 60_000);
        }
        win.focus();
        win.print();
      } catch {
        cleanup();
      }
    };
    const cssLink = win.document.getElementById("pp-receipt-css");
    const waitAndFire = () => {
      const imgs = Array.from(win.document.images || []);
      const pending = imgs.filter((img) => !img.complete);
      if (pending.length === 0) {
        window.setTimeout(fire, 100);
        return;
      }
      let settled = 0;
      const bump = () => {
        settled += 1;
        if (settled >= pending.length) window.setTimeout(fire, 80);
      };
      pending.forEach((img) => {
        img.addEventListener("load", bump, { once: true });
        img.addEventListener("error", bump, { once: true });
      });
    };
    if (cssLink) {
      cssLink.addEventListener("load", waitAndFire, { once: true });
      cssLink.addEventListener("error", waitAndFire, { once: true });
    }
    window.setTimeout(fire, 900);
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

  try {
    const existingFrame = document.getElementById("pp-thermal-print-frame");
    if (existingFrame) existingFrame.remove();

    const iframe = document.createElement("iframe");
    iframe.id = "pp-thermal-print-frame";
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.position = "fixed";
    iframe.style.width = "1px";
    iframe.style.height = "1px";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.border = "0";
    iframe.style.opacity = "0";
    iframe.style.pointerEvents = "none";
    document.body.appendChild(iframe);
    const frameWin = iframe.contentWindow;
    const doc = frameWin?.document;
    if (!frameWin || !doc) {
      iframe.remove();
      return false;
    }
    doc.open();
    doc.write(htmlDoc);
    doc.close();
    triggerWhenReady(frameWin, () => {
      if (iframe.isConnected) iframe.remove();
    });
    return true;
  } catch {
    return false;
  }
}

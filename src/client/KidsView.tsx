import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Baby,
  CalendarClock,
  CheckCircle2,
  Clock3,
  CreditCard,
  Hourglass,
  Maximize2,
  MessageCircle,
  Minus,
  MoreHorizontal,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  StickyNote,
  Ticket,
  TrendingUp,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { api, formatMoney, idempotencyKey, moneyMajorString, moneyMinor } from "./api.js";
import { brandAssets } from "./assets.js";
import { consumePendingAiActions, type AiClientActionPayload } from "./backendAdapter.js";
import { enqueueSafeOperation, isOfflineTransportError } from "./offlineQueue.js";

function WhatsAppIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Zm5.82 14.2c-.24.68-1.42 1.3-1.95 1.38-.5.07-1.13.1-1.82-.12-.42-.13-.96-.31-1.65-.61-2.91-1.26-4.81-4.19-4.96-4.38-.15-.2-1.19-1.58-1.19-3.02 0-1.43.75-2.14 1.02-2.43.27-.29.58-.36.78-.36.19 0 .39 0 .56.01.18.01.42-.07.66.5.24.58.82 2 .89 2.15.07.15.12.32.02.51-.1.2-.15.32-.29.49-.15.17-.31.38-.44.51-.15.15-.3.31-.13.6.17.29.75 1.24 1.61 2 1.11.99 2.04 1.29 2.33 1.44.29.15.46.12.63-.07.17-.2.73-.85.92-1.14.19-.29.39-.24.66-.15.27.1 1.7.8 1.99.95.29.15.49.22.56.34.07.12.07.7-.17 1.38Z" />
    </svg>
  );
}
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Select,
  SectionTitle,
  TableWrap,
  formatDate,
} from "./components.js";
import {
  DEFAULT_KIDS_CAPACITY,
  buildTimelineLayout,
  computeKidsTodayStats,
  computeTicketOvertimeSummary,
  findTicketForEnterSearch,
  getTicketStatusInfo,
  matchesTicketSearch,
  splitActiveAndOvertimeTickets,
} from "./posHelpers.js";
import {
  clearOvertimeAlarmForTicket,
  isKidsAlarmMuted,
  markOvertimeAlarmFired,
  playGentleOvertimeChime,
  setKidsAlarmMuted,
  triggerOvertimeAlarmOnce,
  unlockKidsAlarmAudio,
} from "./kidsAlarm.js";
import {
  kidsReceiptMarkup,
  openReceiptPrint,
  receiptPaperOptions,
  type ReceiptPaper,
} from "./receiptTemplates.js";
import type { ViewProps } from "./types.js";

const methods = ["cash", "instapay", "card", "other"] as const;
const MIN_DURATION_MINUTES = 30;
const MAX_DURATION_MINUTES = 480;
const KIDS_CAPACITY = DEFAULT_KIDS_CAPACITY;

function durationLabel(minutes: number, lang: "ar" | "en") {
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  if (lang === "ar") {
    if (minutes === 30) return "½ ساعة (30 دقيقة)";
    if (hours === 1 && rem === 30) return "1½ ساعة (90 دقيقة)";
    if (rem === 30) return `${hours}½ ساعة (${minutes} د)`;
    return `${hours} ${hours === 1 ? "ساعة" : hours === 2 ? "ساعتين" : "ساعات"} (${minutes} د)`;
  }
  if (minutes === 30) return "½ hr (30 min)";
  if (rem === 30) return `${hours}½ hr (${minutes} min)`;
  return `${hours} ${hours === 1 ? "hr" : "hrs"} (${minutes} min)`;
}

function countdownText(ms: number) {
  const totalSeconds = Math.floor(Math.abs(ms) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours ? `${hours}h ` : ""}${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

function ringClockText(ms: number) {
  const totalSeconds = Math.floor(Math.abs(ms) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}`;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function waNumber(value: string) {
  const raw = value.trim();
  let digits = raw.replace(/\D/g, "");
  if (raw.startsWith("+")) return digits;
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) return `20${digits.slice(1)}`;
  return digits.length <= 11 ? `20${digits}` : digits;
}

export function KidsView({ user, data, lang, text, network, refresh, notify }: ViewProps) {
  const currency = data.bootstrap?.pricing?.currency || "EGP";
  const pricing = data.bootstrap?.pricing || {};
  const graceMinutes = Number(pricing.overtimeGraceMinutes ?? 15);
  const [childName, setChildName] = useState("");
  const [childAge, setChildAge] = useState("");
  const [parentName, setParentName] = useState("");
  const [phone, setPhone] = useState("");
  const [duration, setDuration] = useState("60");
  const [siblings, setSiblings] = useState("0");
  const [siblingNames, setSiblingNames] = useState<string[]>([]);
  const [companions, setCompanions] = useState("1");
  const [notes, setNotes] = useState("");
  const [advance, setAdvance] = useState("0");
  const [method, setMethod] = useState("cash");
  const [customerId, setCustomerId] = useState("");
  const [membershipId, setMembershipId] = useState("");
  const [quote, setQuote] = useState<any>(null);
  const [quoteError, setQuoteError] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [search, setSearch] = useState("");
  const [sessionSearch, setSessionSearch] = useState("");
  const [onlyUrgent, setOnlyUrgent] = useState(false);
  const [selectedTicket, setSelectedTicket] = useState<any>(null);
  const [modalNotes, setModalNotes] = useState("");
  const [checkoutTarget, setCheckoutTarget] = useState<any>(null);
  const [refundTarget, setRefundTarget] = useState<any>(null);
  const [receiptTarget, setReceiptTarget] = useState<any>(null);
  const [lastReservedTicket, setLastReservedTicket] = useState<any>(null);
  const [receiptPaper, setReceiptPaper] = useState<ReceiptPaper>("roll");
  const [autoPrint, setAutoPrint] = useState(true);
  const [printPrefsReady, setPrintPrefsReady] = useState(false);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [adjustPreview, setAdjustPreview] = useState<any>(null);
  const [adjustBusy, setAdjustBusy] = useState(false);
  const [adjustRefundMethod, setAdjustRefundMethod] = useState<
    "cash" | "instapay" | "card" | "other"
  >("cash");
  const [adjustReason, setAdjustReason] = useState("");
  const [customMessage, setCustomMessage] = useState<Record<string, string>>({});
  const [expandedView, setExpandedView] = useState<"sessions" | "timeline" | null>(null);
  const [postIssueTicket, setPostIssueTicket] = useState<any | null>(null);
  const [showIssuedPreview, setShowIssuedPreview] = useState(false);
  const [alarmMuted, setAlarmMuted] = useState(false);
  const initialExpiredSeededRef = useRef(false);
  const timelineViewportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setAlarmMuted(isKidsAlarmMuted());
    const unlock = () => {
      unlockKidsAlarmAudio();
    };
    window.addEventListener("pointerdown", unlock, { once: true, passive: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  useEffect(() => {
    if (!postIssueTicket || !showIssuedPreview) return;
    const timer = window.setTimeout(() => setShowIssuedPreview(false), 5500);
    return () => window.clearTimeout(timer);
  }, [postIssueTicket, showIssuedPreview]);

  useEffect(() => {
    if (!expandedView && !receiptTarget && !postIssueTicket) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (receiptTarget) setReceiptTarget(null);
      else if (postIssueTicket) {
        setPostIssueTicket(null);
        setShowIssuedPreview(false);
      } else if (expandedView) setExpandedView(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expandedView, receiptTarget, postIssueTicket]);

  useEffect(() => {
    const openTicketPrint = async (ticketId: string) => {
      const existing = (data.tickets || []).find((t: any) => String(t.id) === String(ticketId));
      if (existing) {
        setReceiptTarget(existing);
        return;
      }
      try {
        const res = await api<any>(`/api/public/kids/tickets/${encodeURIComponent(ticketId)}`);
        const found = res?.ticket || res;
        if (found?.id) {
          setReceiptTarget(found);
          return;
        }
      } catch {
        // fallback below
      }
      await refresh();
    };

    const queued = consumePendingAiActions((a) => a.type === "print_ticket");
    const lastQueued = queued[queued.length - 1];
    if (lastQueued && lastQueued.type === "print_ticket") {
      void openTicketPrint(lastQueued.ticketId);
    }

    const onAiAction = (event: Event) => {
      const detail = (event as CustomEvent<AiClientActionPayload>).detail;
      if (!detail || detail.type !== "print_ticket") return;
      consumePendingAiActions((a) => a.type === "print_ticket");
      void openTicketPrint(detail.ticketId);
    };
    window.addEventListener("pp:ai-action", onAiAction);
    return () => window.removeEventListener("pp:ai-action", onAiAction);
  }, [data.tickets, refresh]);

  const customers = data.customers || [];
  const members = data.memberships?.memberships || [];
  const active = useMemo(
    () => (data.tickets || []).filter((ticket: any) => ticket.status === "active"),
    [data.tickets],
  );

  const drawerTicket = useMemo(() => {
    if (!selectedTicket) return null;
    return (data.tickets || []).find((t: any) => t.id === selectedTicket.id) || selectedTicket;
  }, [data.tickets, selectedTicket]);

  const fmt = (minor: number) => formatMoney(minor, currency, lang);
  const priceReady = Boolean(data.bootstrap?.pricing);

  const openCafeOrdersCount = useMemo(() => {
    const activeOrderStates = new Set(["open", "sent", "preparing", "ready", "served"]);
    const list = (data.orders || []).filter((o: any) => activeOrderStates.has(o.status));
    if (list.length > 0) return list.length;
    return Number(data.bootstrap?.dashboardSummary?.cafeOverview?.openOrders || 0);
  }, [data.bootstrap?.dashboardSummary?.cafeOverview?.openOrders, data.orders]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Gentle once-per-ticket overtime audio alarm when a live ticket crosses expiration
  useEffect(() => {
    if (!active.length) return;
    if (!initialExpiredSeededRef.current) {
      initialExpiredSeededRef.current = true;
      for (const ticket of active) {
        const info = getTicketStatusInfo(ticket, now, graceMinutes);
        if (info.isExpired) markOvertimeAlarmFired(String(ticket.id));
      }
      return;
    }
    for (const ticket of active) {
      const id = String(ticket.id);
      const info = getTicketStatusInfo(ticket, now, graceMinutes);
      if (info.isExpired) {
        const res = triggerOvertimeAlarmOnce(id);
        if (res.triggered) {
          notify(
            lang === "ar"
              ? `انتهى وقت تذكرة #${ticketNumber(ticket)} (${ticket.childName}) — بدأت مهلة السماح.`
              : `Ticket #${ticketNumber(ticket)} (${ticket.childName}) time expired — grace period started.`,
            "warning",
          );
        }
      } else {
        // Ticket has positive remaining time (e.g. extended) — allow future expiration chime once
        clearOvertimeAlarmForTicket(id);
      }
    }
  }, [active, graceMinutes, lang, notify, now]);

  const toggleAlarmMute = () => {
    unlockKidsAlarmAudio();
    const next = !alarmMuted;
    setAlarmMuted(next);
    setKidsAlarmMuted(next);
    if (!next) {
      playGentleOvertimeChime();
      notify(
        lang === "ar" ? "تم تفعيل تنبيه صوت انتهاء الوقت." : "Overtime audio alert enabled.",
        "info",
      );
    } else {
      notify(
        lang === "ar" ? "تم كتم تنبيه صوت انتهاء الوقت." : "Overtime audio alert muted.",
        "info",
      );
    }
  };

  useEffect(() => {
    if (drawerTicket) {
      setModalNotes(String(drawerTicket.notes || ""));
      setAdjustPreview(null);
      setAdjustReason("");
    }
  }, [drawerTicket?.id, drawerTicket?.notes]);

  const computeLocalQuote = (
    durationMinutes: number,
    siblingCount: number,
    companionCount: number,
    selectedMembershipId: string,
  ) => {
    const pricing = data.bootstrap?.pricing;
    if (!pricing) return null;
    const intervalMinutes = Math.max(15, Number(pricing.intervalMinutes || 60));
    const intervals = Math.max(1, Math.ceil(durationMinutes / intervalMinutes));
    const rawRates: any[] = Array.isArray(pricing.intervalRates)
      ? pricing.intervalRates
      : Array.isArray(pricing.durationRates)
        ? pricing.durationRates
        : [];
    const enabledRates = rawRates
      .filter((r: any) => r && r.enabled !== false)
      .sort((a: any, b: any) => Number(a.interval || 0) - Number(b.interval || 0));
    const exact = enabledRates.find((r: any) => Number(r.interval) === intervals);
    const fallbackUnit = Number(enabledRates[0]?.priceMinor ?? pricing.baseHourMinor ?? 9000);
    const childBase = exact ? Number(exact.priceMinor || 0) : fallbackUnit * intervals;
    const siblingPct = Math.max(0, Math.min(100, Number(pricing.siblingDiscountPercent ?? 0)));
    const siblingUnit = Math.max(0, childBase - Math.round((childBase * siblingPct) / 100));
    const siblingsTotal = siblingCount * siblingUnit;
    const freeCompanions = Math.max(0, Number(pricing.companionFreeCount ?? 1));
    const companionFeeMinor = Math.max(0, Number(pricing.companionFeeMinor ?? 0));
    const companionTotal = Math.max(0, companionCount - freeCompanions) * companionFeeMinor;
    const baseMinor = childBase + siblingsTotal + companionTotal;
    let discountMinor = 0;
    const appliedOffers: any[] = [];
    if (selectedMembershipId && pricing.membershipEnabled !== false) {
      const m = members.find(
        (item: any) => item.id === selectedMembershipId && item.status === "active",
      );
      if (m) {
        const pct = Number(
          m.planSnapshot?.discountPercent ?? pricing.membershipDiscountPercent ?? 0,
        );
        discountMinor = Math.round((baseMinor * pct) / 100);
        if (discountMinor > 0) {
          appliedOffers.push({
            id: m.id,
            name: m.planName || "Membership",
            kind: "membership",
            discountMinor,
          });
        }
      }
    }
    const subtotalAfterDiscount = Math.max(0, baseMinor - discountMinor);
    const cafeCharges = data.bootstrap?.cafeCharges;
    const vatEnabled = Boolean(cafeCharges?.kidsVatEnabled ?? pricing.kidsVatEnabled ?? false);
    const vatPercent = Number(cafeCharges?.kidsVatPercent ?? pricing.kidsVatPercent ?? 14);
    const vatMinor = vatEnabled ? Math.round((subtotalAfterDiscount * vatPercent) / 100) : 0;
    return {
      currency,
      durationMinutes,
      baseMinor,
      discountMinor,
      vatEnabled,
      vatPercent,
      vatMinor,
      totalMinor: subtotalAfterDiscount + vatMinor,
      appliedOffers,
      localEstimate: true,
    };
  };

  useEffect(() => {
    const durationMinutes = Number(duration);
    const siblingCount = Number(siblings);
    const companionCount = Number(companions);
    if (
      !priceReady ||
      !Number.isInteger(durationMinutes) ||
      durationMinutes < 30 ||
      durationMinutes > 1440 ||
      durationMinutes % 30 !== 0 ||
      !Number.isInteger(siblingCount) ||
      siblingCount < 0 ||
      siblingCount > 20 ||
      !Number.isInteger(companionCount) ||
      companionCount < 0 ||
      companionCount > 20
    ) {
      setQuote(null);
      setQuoteError("");
      return;
    }

    const immediateQuote = computeLocalQuote(
      durationMinutes,
      siblingCount,
      companionCount,
      membershipId,
    );
    if (immediateQuote) {
      setQuote(immediateQuote);
    }

    let current = true;
    setQuoteError("");
    const timer = window.setTimeout(() => {
      void api<any>("/api/public/kids/tickets/preview", {
        method: "POST",
        body: JSON.stringify({
          durationMinutes,
          siblings: siblingCount,
          companionCount,
          ...(customerId ? { customerId } : {}),
          ...(membershipId ? { membershipId } : {}),
        }),
      })
        .then((result) => {
          if (current && result?.quote) {
            setQuote(result.quote);
            setQuoteError("");
          }
        })
        .catch((error: any) => {
          if (!current) return;
          if (!immediateQuote) {
            setQuoteError(
              error.message ||
                (lang === "ar" ? "تعذر تحديث معاينة السعر." : "Could not update price preview."),
            );
          }
        });
    }, 180);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [
    companions,
    customerId,
    data.bootstrap?.cafeCharges,
    data.bootstrap?.pricing,
    duration,
    lang,
    membershipId,
    priceReady,
    siblings,
  ]);

  useEffect(() => {
    try {
      const savedPaper = window.localStorage.getItem("PLAYPAUSE_KIDS_RECEIPT_PAPER");
      if (savedPaper === "roll" || savedPaper === "roll58" || savedPaper === "a4")
        setReceiptPaper(savedPaper);
      const savedAuto = window.localStorage.getItem("PLAYPAUSE_KIDS_AUTO_PRINT");
      if (savedAuto === "false") setAutoPrint(false);
    } catch {
      /* storage unavailable */
    }
    setPrintPrefsReady(true);
  }, []);

  useEffect(() => {
    if (!printPrefsReady) return;
    try {
      window.localStorage.setItem("PLAYPAUSE_KIDS_RECEIPT_PAPER", receiptPaper);
      window.localStorage.setItem("PLAYPAUSE_KIDS_AUTO_PRINT", String(autoPrint));
    } catch {
      /* storage unavailable */
    }
  }, [printPrefsReady, receiptPaper, autoPrint]);

  const guardFinancialOnline = () => {
    if (network === "offline") {
      notify(text("offline"), "warning");
      return false;
    }
    return true;
  };

  const apiAction = async (fn: () => Promise<any>, success: string) => {
    setBusy(true);
    try {
      const result = await fn();
      notify(success, "success");
      setQuote(null);
      await refresh();
      return result;
    } catch (error: any) {
      notify(error.message || "The server did not confirm this operation.", "error");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const ticketNumber = (ticket: any) => ticket.dailyNumber ?? ticket.ticketNumber ?? ticket.code;

  const createTicket = async (event: FormEvent) => {
    event.preventDefault();
    if (!guardFinancialOnline()) return;
    const siblingCount = Number(siblings);
    const names = siblingNames.slice(0, siblingCount).map((name) => name.trim());
    if (siblingCount && (names.length !== siblingCount || names.some((name) => !name))) {
      return notify(
        lang === "ar"
          ? "أدخل اسم كل شقيق أو أزل العدد غير المطلوب."
          : "Enter each sibling’s name or reduce sibling count.",
        "error",
      );
    }
    setBusy(true);
    try {
      const advanceMinor = moneyMinor(advance || "0", currency);
      const saved = await api<any>("/api/public/kids/tickets", {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({
          childName,
          childAge: childAge === "" ? null : Number(childAge),
          parentName: parentName || null,
          parentPhone: phone || null,
          durationMinutes: Number(duration),
          siblings: siblingCount,
          siblingNames: names,
          supervisors: Number(companions),
          companionCount: Number(companions),
          notes: notes.trim() || null,
          advanceMinor,
          paymentMethod: method,
          customerId: customerId || null,
          membershipId: membershipId || null,
        }),
      });
      if (saved?.ticket) {
        const reservedTicket = saved.ticket;
        const paperToUse = receiptPaper;
        const receiptTitle = `${lang === "ar" ? "تذكرة PLAYPAUSE" : "PLAYPAUSE Ticket"} #${ticketNumber(reservedTicket)}`;
        setLastReservedTicket(reservedTicket);

        // Print immediately upon server confirmation — before background refresh — for instant U.POS receipt output.
        if (autoPrint) {
          const started = openReceiptPrint(
            kidsReceiptMarkup(reservedTicket, lang, paperToUse),
            receiptTitle,
            undefined,
            paperToUse,
          );
          if (started) {
            notify(
              lang === "ar"
                ? `تم حجز التذكرة #${ticketNumber(reservedTicket)} وإرسالها مباشرة للطباعة الحرارية.`
                : `Ticket #${ticketNumber(reservedTicket)} reserved and sent straight to the thermal printer.`,
              "success",
            );
          } else {
            setReceiptTarget(reservedTicket);
            notify(
              lang === "ar"
                ? `تم حجز التذكرة #${ticketNumber(reservedTicket)}. اضغط طباعة لإصدار الإيصال.`
                : `Ticket #${ticketNumber(reservedTicket)} reserved. Click Print to issue the receipt.`,
              "info",
            );
          }
        } else {
          notify(
            lang === "ar"
              ? `تم حفظ التذكرة #${ticketNumber(reservedTicket)} على الخادم.`
              : `Ticket #${ticketNumber(reservedTicket)} saved by the server.`,
            "success",
          );
        }

        setChildName("");
        setChildAge("");
        setParentName("");
        setPhone("");
        setSiblings("0");
        setSiblingNames([]);
        setNotes("");
        setAdvance("0");
        setQuote(null);
        // Open enlarged Current Sessions view + temporary confirmation preview card beside it
        setPostIssueTicket(reservedTicket);
        setShowIssuedPreview(true);
        void refresh();
      }
    } catch (error: any) {
      notify(
        error.message ||
          (lang === "ar"
            ? "لم يؤكد الخادم حفظ التذكرة."
            : "The server did not confirm this operation."),
        "error",
      );
    } finally {
      setBusy(false);
    }
  };

  const saveTicketNotes = async (ticket: any) => {
    setBusy(true);
    const body = { notes: modalNotes.trim() || null };
    try {
      const res = await api<any>(`/api/public/kids/tickets/${ticket.id}/notes`, {
        method: "PATCH",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify(body),
      });
      setSelectedTicket(res.ticket);
      notify(lang === "ar" ? "تم حفظ ملاحظات التذكرة." : "Ticket notes saved.", "success");
      await refresh();
    } catch (error: any) {
      if (isOfflineTransportError(error)) {
        enqueueSafeOperation({
          kind: "ticket_notes",
          endpoint: `/api/public/kids/tickets/${ticket.id}/notes`,
          method: "PATCH",
          body,
          label: `Notes: ${ticket.childName}`,
        });
        setSelectedTicket({ ...ticket, notes: body.notes });
        notify(text("offlineQueueNotice"), "warning");
      } else {
        notify(error.message || text("error"), "error");
      }
    } finally {
      setBusy(false);
    }
  };

  const checkout = async () => {
    if (!checkoutTarget || !guardFinancialOnline()) return;
    const ticket = checkoutTarget;
    const saved = await apiAction(
      () =>
        api(`/api/public/kids/tickets/${ticket.id}/checkout`, {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ paymentMethod: method }),
        }),
      lang === "ar" ? "تم إنهاء التذكرة وتسجيل الدفع." : "Ticket checked out and payment recorded.",
    );
    if (saved) {
      setCheckoutTarget(null);
      setSelectedTicket(null);
    }
  };

  const previewDurationAdjust = async (ticket: any, deltaMinutes: number) => {
    if (!guardFinancialOnline()) return;
    const nextDuration = Number(ticket.durationMinutes) + deltaMinutes;
    if (nextDuration < 30 || nextDuration > 1440) {
      return notify(
        lang === "ar"
          ? "يجب أن تبقى مدة الجلسة بين 30 دقيقة و 24 ساعة."
          : "Session duration must stay between 30 minutes and 24 hours.",
        "warning",
      );
    }
    setAdjustBusy(true);
    try {
      const res = await api<any>(`/api/public/kids/tickets/${ticket.id}/adjust-duration`, {
        method: "POST",
        body: JSON.stringify({ deltaMinutes, preview: true }),
      });
      setAdjustPreview(res);
    } catch (error: any) {
      notify(
        error.message ||
          (lang === "ar" ? "تعذر احتساب تعديل المدة." : "Could not calculate duration adjustment."),
        "error",
      );
    } finally {
      setAdjustBusy(false);
    }
  };

  const applyDurationAdjust = async (ticket: any, deltaMinutes: number, confirmRefund = false) => {
    if (!guardFinancialOnline()) return;
    setAdjustBusy(true);
    try {
      const res = await api<any>(`/api/public/kids/tickets/${ticket.id}/adjust-duration`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey() },
        body: JSON.stringify({
          deltaMinutes,
          preview: false,
          confirmRefund,
          refundMethod: adjustRefundMethod,
          ...(adjustReason.trim() ? { reason: adjustReason.trim() } : {}),
        }),
      });
      if (res?.ticket) {
        setSelectedTicket(res.ticket);
        setAdjustPreview(null);
        setAdjustReason("");
        const msg =
          res.refundedMinor > 0
            ? lang === "ar"
              ? `تم تقليص المدة وتسجيل استرداد بقيمة ${fmt(res.refundedMinor)}.`
              : `Duration reduced and refund of ${fmt(res.refundedMinor)} recorded.`
            : deltaMinutes > 0
              ? lang === "ar"
                ? "تم تمديد وقت التذكرة بنجاح."
                : "Ticket duration extended."
              : lang === "ar"
                ? "تم تقليص وقت التذكرة بنجاح."
                : "Ticket duration reduced.";
        notify(msg, "success");
        await refresh();
      }
    } catch (error: any) {
      notify(
        error.message ||
          (lang === "ar" ? "لم يؤكد الخادم تعديل المدة." : "Could not apply duration adjustment."),
        "error",
      );
    } finally {
      setAdjustBusy(false);
    }
  };

  const openRefund = (ticket: any) => {
    setRefundTarget(ticket);
    setRefundAmount(moneyMajorString(ticket.paidMinor, ticket.currency));
    setRefundReason("");
  };

  const refund = async (event: FormEvent) => {
    event.preventDefault();
    if (!refundTarget || !guardFinancialOnline()) return;
    if (refundReason.trim().length < 2) {
      return notify(
        lang === "ar" ? "يجب إدخال سبب واضح للاسترداد." : "A clear refund reason is required.",
        "error",
      );
    }
    let amountMinor: number;
    try {
      amountMinor = moneyMinor(refundAmount, refundTarget.currency);
    } catch (error: any) {
      return notify(error.message, "error");
    }
    const ticket = refundTarget;
    const saved = await apiAction(
      () =>
        api(`/api/public/kids/tickets/${ticket.id}/refund`, {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey() },
          body: JSON.stringify({ amountMinor, method, reason: refundReason }),
        }),
      lang === "ar" ? "تم حفظ الاسترداد وسجل المراجعة." : "Refund and audit record saved.",
    );
    if (saved) {
      setRefundTarget(null);
      setSelectedTicket(null);
    }
  };

  const setSiblingCount = (value: string) => {
    const count = Math.max(0, Math.min(20, Number(value) || 0));
    setSiblings(value);
    setSiblingNames((previous) =>
      Array.from({ length: count }, (_, index) => previous[index] || ""),
    );
  };

  const stepDuration = (deltaMinutes: number) => {
    const current = Number(duration) || 60;
    const next = Math.max(
      MIN_DURATION_MINUTES,
      Math.min(MAX_DURATION_MINUTES, current + deltaMinutes),
    );
    if (next !== current) {
      setDuration(String(next));
    }
  };

  const handleSessionSearchEnter = () => {
    const q = sessionSearch.trim();
    if (!q) return;
    const exactInActive = findTicketForEnterSearch(active, q);
    if (exactInActive) {
      setSelectedTicket(exactInActive);
      return;
    }
    const exactInAll = findTicketForEnterSearch(data.tickets || [], q);
    if (exactInAll && exactInAll.status === "active") {
      setSelectedTicket(exactInAll);
    }
  };

  const kidsStats = useMemo(
    () => computeKidsTodayStats(data.tickets || [], now, graceMinutes, KIDS_CAPACITY),
    [data.tickets, graceMinutes, now],
  );

  // Filter active sessions by search + urgent toggle, then split cleanly into Running Active vs Overtime/Expired
  const matchingActive = useMemo(() => {
    return [...active].filter((ticket: any) => {
      if (onlyUrgent) {
        const info = getTicketStatusInfo(ticket, now, graceMinutes);
        if (info.tone === "safe") return false;
      }
      return matchesTicketSearch(ticket, sessionSearch);
    });
  }, [active, graceMinutes, now, onlyUrgent, sessionSearch]);

  const { running: runningSessions, overtime: overtimeSessions } = useMemo(
    () => splitActiveAndOvertimeTickets(matchingActive, now, graceMinutes),
    [matchingActive, now, graceMinutes],
  );

  // Quick timeline strip: urgent / soonest-to-exit first
  const timelineSummaryTickets = useMemo(
    () =>
      [...active].sort(
        (a: any, b: any) =>
          new Date(a.expectedEndAt).getTime() - new Date(b.expectedEndAt).getTime(),
      ),
    [active],
  );

  // Chronological horizontal timeline layout (computed cleanly via helper)
  const timelineLayout = useMemo(
    () => buildTimelineLayout(active, now, graceMinutes),
    [active, graceMinutes, now],
  );

  const jumpTimelineToNow = () => {
    const el = timelineViewportRef.current;
    if (!el) return;
    const target = Math.max(
      0,
      (timelineLayout.nowPercent / 100) * el.scrollWidth - el.clientWidth / 2,
    );
    el.scrollTo({ left: target, behavior: "smooth" });
  };

  useEffect(() => {
    const el = timelineViewportRef.current;
    if (!el) return;
    const target = Math.max(
      0,
      (timelineLayout.nowPercent / 100) * el.scrollWidth - el.clientWidth / 2,
    );
    el.scrollLeft = target;
  }, [active.length]);

  const clockTime = (value: string | Date | number | null | undefined) => {
    if (value == null) return "—";
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime())
      ? "—"
      : date.toLocaleTimeString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB-u-nu-latn", {
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        });
  };

  const liveDigitalClock = useMemo(() => {
    const d = new Date(now);
    return d.toLocaleTimeString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB-u-nu-latn", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  }, [lang, now]);

  const statusTextFor = (ticket: any) => {
    const info = getTicketStatusInfo(ticket, now, graceMinutes);
    if (info.isExpired) {
      return info.isGrace
        ? `${lang === "ar" ? "مهلة سماح" : "Grace"} · ${countdownText(info.graceLeftMs)}`
        : `${lang === "ar" ? "وقت إضافي" : "Overtime"} · +${countdownText(info.overtimeMs)}`;
    }
    return countdownText(info.remainingMs);
  };

  const statusBadgeText = (info: ReturnType<typeof getTicketStatusInfo>) => {
    if (info.tone === "expired") {
      return info.isOvertime
        ? lang === "ar"
          ? "وقت إضافي"
          : "Overtime"
        : lang === "ar"
          ? "منتهية"
          : "Expired";
    }
    if (info.tone === "warning") return text("nearExpiry");
    return text("active");
  };

  const messageLink = (ticket: any, body: string) =>
    `https://wa.me/${waNumber(ticket.parentPhone || "")}?text=${encodeURIComponent(body)}`;
  const guardianName = (ticket: any) =>
    ticket.parentName || (lang === "ar" ? "ولي الأمر" : "Guardian");
  const paperOptions = useMemo(() => receiptPaperOptions(lang), [lang]);

  const printTicket = (ticket: any, paperOverride?: ReceiptPaper) => {
    const paperToUse = paperOverride ?? receiptPaper;
    const markup = kidsReceiptMarkup(ticket, lang, paperToUse);
    const title = `${lang === "ar" ? "تذكرة PLAYPAUSE" : "PLAYPAUSE Ticket"} #${ticketNumber(ticket)}`;
    if (!openReceiptPrint(markup, title, undefined, paperToUse)) {
      notify(lang === "ar" ? "تعذر بدء الطباعة." : "Could not start ticket printing.", "warning");
    }
  };

  const recent = useMemo(
    () =>
      (data.tickets || [])
        .filter((ticket: any) => ticket.status !== "active")
        .sort(
          (a: any, b: any) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime(),
        ),
    [data.tickets],
  );

  const matchingRecent = useMemo(() => {
    return recent.filter((ticket: any) => matchesTicketSearch(ticket, search)).slice(0, 100);
  }, [recent, search]);

  const previewExitIso = useMemo(() => {
    const mins = Number(duration || 60);
    return new Date(now + mins * 60_000).toISOString();
  }, [duration, now]);

  useEffect(() => {
    if (!drawerTicket || checkoutTarget || refundTarget || receiptTarget) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedTicket(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [checkoutTarget, drawerTicket, receiptTarget, refundTarget]);

  const drawerOvertime = drawerTicket
    ? computeTicketOvertimeSummary(drawerTicket, now, pricing)
    : null;
  const drawerInfo = drawerOvertime?.info ?? null;
  const drawerDueMinor = drawerTicket
    ? Math.max(0, Number(drawerTicket.totalMinor || 0) - Number(drawerTicket.paidMinor || 0))
    : 0;
  const ringRadius = 31;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = drawerInfo
    ? ringCircumference * (1 - drawerInfo.remainingPercent / 100)
    : ringCircumference;
  const ringColor =
    drawerInfo?.tone === "expired"
      ? "#dc4a3d"
      : drawerInfo?.tone === "warning"
        ? "#f59e0b"
        : "#159a69";

  return (
    <div className="kids-pos-shell">
      {/* Top POS Command Bar */}
      <header className="pos-top-command-bar">
        <div className="pos-brand-lockup">
          <img src={brandAssets.logoSymbol} alt="PLAYPAUSE" />
          <div>
            <h1>PLAYPAUSE · {text("kids")}</h1>
            <small>
              {kidsStats.activeCount} {text("active")} · {kidsStats.insideChildren}/
              {kidsStats.capacity} ({kidsStats.occupancyPct}%) · {text("activeOrdersCount")}:{" "}
              {openCafeOrdersCount}
            </small>
          </div>
        </div>

        <div className="pos-status-pills">
          <span className="pos-counter-pill navy">
            <Users size={14} />
            {kidsStats.capacity} {lang === "ar" ? "السعة" : "Capacity"}
          </span>
          <span className="pos-counter-pill red">
            <Baby size={14} />
            {kidsStats.activeCount} {text("active")}
          </span>
          <span className="pos-counter-pill green">
            <CheckCircle2 size={14} />
            {Math.max(0, kidsStats.capacity - kidsStats.insideChildren)} {text("available")}
          </span>
          {kidsStats.urgentCount > 0 && (
            <button
              type="button"
              className="pos-counter-pill amber"
              style={{ cursor: "pointer" }}
              onClick={() => setOnlyUrgent((prev) => !prev)}
            >
              <AlertTriangle size={14} />
              {kidsStats.urgentCount} {text("urgentAlerts")}
            </button>
          )}
        </div>

        <div className="pos-top-right">
          <label className="pos-search-pill">
            <Search size={16} />
            <input
              value={sessionSearch}
              onChange={(event) => setSessionSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleSessionSearchEnter();
                }
              }}
              placeholder={
                lang === "ar"
                  ? "ابحث #رقم أو طفل أو هاتف ثم Enter…"
                  : "Search #ticket, child, or phone (Enter)…"
              }
              maxLength={191}
            />
            {sessionSearch && (
              <button
                type="button"
                className="icon-button"
                aria-label={text("close")}
                onClick={() => setSessionSearch("")}
              >
                <X size={13} />
              </button>
            )}
          </label>
          <button
            type="button"
            className={`kids-alarm-toggle-btn${alarmMuted ? " is-muted" : " is-active"}`}
            onClick={toggleAlarmMute}
            aria-pressed={!alarmMuted}
            title={
              alarmMuted
                ? lang === "ar"
                  ? "تنبيه الصوت مكتوم — اضغط للتفعيل"
                  : "Overtime chime muted — click to enable"
                : lang === "ar"
                  ? "تنبيه الصوت مفعل — اضغط للكتم"
                  : "Overtime chime active — click to mute"
            }
          >
            {alarmMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            <span>
              {alarmMuted
                ? lang === "ar"
                  ? "صامت"
                  : "Muted"
                : lang === "ar"
                  ? "جرس الانتهاء"
                  : "Alarm On"}
            </span>
          </button>
          <span className="pos-cashier-tag">
            <span>{text("staff")}:</span>
            <b>{user.username || user.name}</b>
          </span>
          <span className="pos-live-clock" aria-label="Clock">
            {liveDigitalClock}
          </span>
          <Button kind="quiet" onClick={() => void refresh()} aria-label={text("refresh")}>
            <RefreshCw size={15} />
          </Button>
        </div>
      </header>

      {/* Compact Animated Occupancy Strip (Default Capacity = 75) */}
      <section
        className="kids-occupancy-strip pp-fade-up"
        aria-label={lang === "ar" ? "مؤشر إشغال منطقة الأطفال" : "Kids Area Occupancy Tracker"}
      >
        <div className="kids-occ-metrics">
          <div className="kids-occ-pill">
            <small>{lang === "ar" ? "الأطفال بالداخل" : "Active Children"}</small>
            <strong>{kidsStats.insideChildren}</strong>
          </div>
          <div className="kids-occ-pill">
            <small>{lang === "ar" ? "السعة المتاحة" : "Available"}</small>
            <strong style={{ color: "#10B981" }}>
              {Math.max(0, kidsStats.capacity - kidsStats.insideChildren)} / {kidsStats.capacity}
            </strong>
          </div>
          <div className="kids-occ-pill">
            <small>{lang === "ar" ? "نسبة الإشغال" : "Occupancy"}</small>
            <strong
              style={{
                color:
                  kidsStats.occupancyPct >= 85
                    ? "#DC2626"
                    : kidsStats.occupancyPct >= 60
                      ? "#D97706"
                      : "#1456E8",
              }}
            >
              {kidsStats.occupancyPct}%
            </strong>
          </div>
          <div className="kids-occ-pill">
            <small>{lang === "ar" ? "قريبة الانتهاء" : "Near Expiry"}</small>
            <strong style={{ color: "#D97706" }}>{kidsStats.approachingCount}</strong>
          </div>
          <div className="kids-occ-pill">
            <small>{lang === "ar" ? "منتهية / إضافي" : "Overtime"}</small>
            <strong style={{ color: kidsStats.expiredCount > 0 ? "#DC2626" : "var(--muted)" }}>
              {kidsStats.expiredCount}
            </strong>
          </div>
        </div>
        <div className="kids-occ-bar-wrap" aria-hidden="true">
          <div
            className={`kids-occ-bar-fill${kidsStats.occupancyPct >= 85 ? " is-high" : kidsStats.occupancyPct >= 60 ? " is-mid" : ""}`}
            style={{ width: `${Math.max(2, kidsStats.occupancyPct)}%` }}
          />
        </div>
      </section>

      {!data.bootstrap?.pricing && (
        <Alert kind="warning">
          {lang === "ar"
            ? "يجب على المدير إعداد السعر الأول قبل استقبال التذاكر."
            : "A manager must configure pricing intervals before selling tickets."}
        </Alert>
      )}

      {/* Split Workspace: 3D Thermal Ticket Printer Machine | Current Sessions + Timeline */}
      <div className="kids-pos-split">
        {/* Realistic 3D Thermal Ticket Printer Machine (Reference IMG_0054) */}
        <section className="kids-machine-shell">
          <div className="kids-machine-top-bar">
            <span className="kids-machine-ticket-badge">#{active.length + 1}</span>
            <h2 className="kids-machine-title">
              <Ticket size={16} />
              {text("newTicket")}
            </h2>
          </div>

          {/* 3D Dark Metallic Printer Housing */}
          <div className="kids-machine-head" aria-hidden="true">
            <div className="kids-machine-bezel">
              <span className="kids-machine-feed-btn">
                <i />
                <i />
                <i />
              </span>
              <div className="kids-machine-plate" dir="ltr">
                <span>PLAYPAUSE</span>
              </div>
              <span className="kids-machine-led" />
            </div>
            <div className="kids-machine-slot" />
          </div>

          {/* Emerging Crisp Thermal Receipt Form */}
          <div className="kids-machine-paper-wrap">
            <div className="kids-machine-paper">
              {/* Single Compact Live Price & Entry/Exit Preview Strip */}
              <div className="kids-machine-receipt-summary">
                <div className="kids-machine-summary-row">
                  <strong className="kids-machine-guest-name">
                    {childName.trim() || (lang === "ar" ? "زائر جديد" : "New Guest")}
                    {childAge ? ` · ${childAge}${lang === "ar" ? "س" : "y"}` : ""}
                  </strong>
                  <span className="kids-machine-meta-pill">
                    {durationLabel(Number(duration || 60), lang)} · {text(method)}
                  </span>
                </div>
                <div className="kids-machine-summary-row">
                  <span className="kids-machine-price-live">
                    {quote ? fmt(quote.totalMinor) : "—"}
                  </span>
                  <small className="kids-machine-time-window">
                    {lang === "ar" ? "الدخول ← الخروج" : "In → Out"}: {clockTime(now)} —{" "}
                    {clockTime(previewExitIso)}
                    {Number(siblings) > 0 ? ` · +${siblings}` : ""}
                  </small>
                </div>
                {quoteError && <Alert kind="error">{quoteError}</Alert>}
              </div>

              <form
                id="kids-ticket-machine-form"
                className="form-grid kids-machine-form-grid"
                onSubmit={createTicket}
              >
                <Field label={text("child")}>
                  <Input
                    value={childName}
                    onChange={(event) => setChildName(event.target.value)}
                    required
                    maxLength={191}
                    autoComplete="off"
                  />
                </Field>
                <Field label={text("parent")}>
                  <Input
                    value={parentName}
                    onChange={(event) => setParentName(event.target.value)}
                    maxLength={191}
                    autoComplete="name"
                  />
                </Field>
                <Field label={text("phone")}>
                  <Input
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    type="tel"
                    maxLength={40}
                    autoComplete="tel"
                  />
                </Field>
                <Field label={lang === "ar" ? "العمر (اختياري)" : "Age (optional)"}>
                  <Input
                    type="number"
                    min="0"
                    max="120"
                    step="1"
                    inputMode="numeric"
                    placeholder="—"
                    value={childAge}
                    onChange={(event) => setChildAge(event.target.value)}
                  />
                </Field>
                <Field label={text("customer")}>
                  <Select
                    value={customerId}
                    onChange={(event) => {
                      setCustomerId(event.target.value);
                      setMembershipId("");
                    }}
                  >
                    <option value="">
                      {lang === "ar" ? "بدون ربط بملف عميل" : "No customer linked"}
                    </option>
                    {customers.map((customer: any) => (
                      <option key={customer.id} value={customer.id}>
                        {customer.name}
                        {customer.phone ? ` · ${customer.phone}` : ""}
                      </option>
                    ))}
                  </Select>
                </Field>
                {data.memberships?.enabled && (
                  <Field label={text("membership")}>
                    <Select
                      value={membershipId}
                      onChange={(event) => setMembershipId(event.target.value)}
                    >
                      <option value="">{lang === "ar" ? "بدون عضوية" : "No membership"}</option>
                      {members
                        .filter(
                          (member: any) =>
                            member.status === "active" &&
                            (!customerId || member.customerId === customerId),
                        )
                        .map((member: any) => (
                          <option key={member.id} value={member.id}>
                            {member.childName || member.customerName} · {member.planName}
                            {member.memberCode ? ` (${member.memberCode})` : ""}
                          </option>
                        ))}
                    </Select>
                  </Field>
                )}
                <div style={{ gridColumn: "1 / -1" }}>
                  <Field label={text("duration")}>
                    <div
                      className="kids-duration-stepper"
                      role="group"
                      aria-label={text("duration")}
                    >
                      <button
                        type="button"
                        className="kids-duration-step-btn is-minus"
                        aria-label={lang === "ar" ? "تقليل 30 دقيقة" : "Decrease by 30 minutes"}
                        disabled={Number(duration) <= MIN_DURATION_MINUTES}
                        onClick={() => stepDuration(-30)}
                      >
                        <Minus size={18} strokeWidth={2.8} />
                      </button>
                      <div className="kids-duration-display">
                        <strong>{durationLabel(Number(duration || 60), lang)}</strong>
                        <small>
                          {lang === "ar" ? "تعديل سريع ±30 دقيقة" : "Quick step ±30 min"}
                        </small>
                      </div>
                      <button
                        type="button"
                        className="kids-duration-step-btn is-plus"
                        aria-label={lang === "ar" ? "زيادة 30 دقيقة" : "Increase by 30 minutes"}
                        disabled={Number(duration) >= MAX_DURATION_MINUTES}
                        onClick={() => stepDuration(30)}
                      >
                        <Plus size={18} strokeWidth={2.8} />
                      </button>
                    </div>
                  </Field>
                </div>
                <Field label={text("siblings")}>
                  <Input
                    type="number"
                    min="0"
                    max="20"
                    step="1"
                    value={siblings}
                    onChange={(event) => setSiblingCount(event.target.value)}
                  />
                </Field>
                <Field label={lang === "ar" ? "عدد المرافقين" : "Companion count"}>
                  <Input
                    type="number"
                    min="0"
                    max="20"
                    step="1"
                    value={companions}
                    onChange={(event) => {
                      setCompanions(event.target.value);
                      setQuote(null);
                    }}
                  />
                </Field>
                {siblingNames.map((name, index) => (
                  <Field
                    key={index}
                    label={`${lang === "ar" ? "اسم الشقيق" : "Sibling"} ${index + 1}`}
                  >
                    <Input
                      value={name}
                      onChange={(event) =>
                        setSiblingNames((previous) =>
                          previous.map((old, item) => (item === index ? event.target.value : old)),
                        )
                      }
                      maxLength={191}
                      required
                    />
                  </Field>
                ))}
                <Field label={text("advance")}>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={advance}
                    onChange={(event) => setAdvance(event.target.value)}
                  />
                </Field>
                <Field label={text("paymentMethod")}>
                  <Select value={method} onChange={(event) => setMethod(event.target.value)}>
                    {methods.map((value) => (
                      <option key={value} value={value}>
                        {text(value)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div style={{ gridColumn: "1 / -1" }}>
                  <Field label={text("notes")} className="field">
                    <Input
                      value={notes}
                      onChange={(event) => setNotes(event.target.value)}
                      maxLength={1000}
                      placeholder={
                        lang === "ar"
                          ? "ملاحظات خاصة بالطفل أو السوار…"
                          : "Notes about child or wristband…"
                      }
                    />
                  </Field>
                </div>

                <div className="thermal-print-bar" style={{ gridColumn: "1 / -1" }}>
                  <label className="thermal-toggle">
                    <input
                      type="checkbox"
                      checked={autoPrint}
                      onChange={(e) => setAutoPrint(e.target.checked)}
                    />
                    <Printer size={15} />
                    <span>
                      {lang === "ar"
                        ? "طباعة الإيصال تلقائياً فور الحجز"
                        : "Auto-print receipt on reserve"}
                    </span>
                  </label>
                  <Select
                    aria-label={lang === "ar" ? "مقاس الطابعة" : "Printer paper size"}
                    value={receiptPaper}
                    onChange={(event) => setReceiptPaper(event.target.value as ReceiptPaper)}
                  >
                    {paperOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                </div>
              </form>
            </div>
            <div className="kids-machine-paper-serrated" aria-hidden="true" />
          </div>

          {/* Full-Width Blue Primary Action Button Below Thermal Paper (matching IMG_0054) */}
          <Button
            kind="primary"
            type="submit"
            form="kids-ticket-machine-form"
            className="kids-submit-cta kids-machine-submit"
            loading={busy}
            disabled={!data.bootstrap?.pricing || network === "offline"}
          >
            {autoPrint ? <Printer size={16} /> : <Ticket size={16} />}
            {autoPrint
              ? lang === "ar"
                ? "تسجيل وطباعة التذكرة الآن"
                : "Reserve & Print Ticket"
              : text("newTicket")}
          </Button>

          {lastReservedTicket && (
            <div className="last-ticket-print-strip" role="status">
              <span>
                <strong>#{ticketNumber(lastReservedTicket)}</strong> ·{" "}
                {lastReservedTicket.childName}
              </span>
              <div className="inline-actions">
                <Button
                  kind="secondary"
                  type="button"
                  onClick={() => printTicket(lastReservedTicket)}
                >
                  <Printer size={14} />
                  {lang === "ar" ? "إعادة طباعة" : "Reprint"}
                </Button>
                <Button
                  kind="quiet"
                  type="button"
                  onClick={() => setReceiptTarget(lastReservedTicket)}
                >
                  {lang === "ar" ? "معاينة" : "Preview"}
                </Button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={text("close")}
                  onClick={() => setLastReservedTicket(null)}
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Right/End: Current Sessions Live List + Interactive Chronological Timeline */}
        <div className="kids-monitor-stack">
          <section className="kids-sessions-card">
            <SectionTitle
              extra={
                <div className="inline-actions">
                  {onlyUrgent && (
                    <Button kind="secondary" onClick={() => setOnlyUrgent(false)}>
                      <X size={13} />
                      {text("urgentAlerts")}
                    </Button>
                  )}
                  <Badge kind="success">{matchingActive.length} · Live</Badge>
                  <Button
                    kind="quiet"
                    type="button"
                    aria-label={text("expandView")}
                    title={text("expandView")}
                    onClick={() => setExpandedView("sessions")}
                  >
                    <Maximize2 size={14} />
                  </Button>
                </div>
              }
            >
              <Users size={17} />
              {text("currentSessions")}
            </SectionTitle>

            {matchingActive.length === 0 ? (
              <EmptyState
                title={
                  active.length
                    ? lang === "ar"
                      ? "لا توجد جلسات مطابقة"
                      : "No matching sessions"
                    : lang === "ar"
                      ? "لا توجد جلسات حالية"
                      : "No current sessions"
                }
              />
            ) : (
              <div className="kids-sessions-split-stack">
                {/* Section A — Running Active Sessions (sorted by remaining time ascending) */}
                <div className="kids-active-section">
                  <div className="kids-section-subhead">
                    <span>
                      <CheckCircle2 size={14} style={{ color: "var(--success)" }} />
                      {lang === "ar" ? "الجلسات النشطة الجارية" : "Active Running Sessions"}
                    </span>
                    <Badge kind="success">{runningSessions.length}</Badge>
                  </div>
                  {runningSessions.length === 0 ? (
                    <div className="subtle-note" style={{ padding: "6px 4px", fontSize: "0.8rem" }}>
                      {lang === "ar"
                        ? "لا توجد جلسات جارية ضمن الوقت المحجوز."
                        : "No sessions currently within booked time."}
                    </div>
                  ) : (
                    <div className="kids-session-cards">
                      {runningSessions.map((ticket: any) => {
                        const info = getTicketStatusInfo(ticket, now, graceMinutes);
                        const phoneNumber = String(ticket.parentPhone || "");
                        const number = ticketNumber(ticket);
                        const collectionMessage =
                          lang === "ar"
                            ? `مرحباً ${guardianName(ticket)}، نرجو الحضور لاستلام ${ticket.childName} من PLAYPAUSE.`
                            : `Hello ${guardianName(ticket)}, please come to collect ${ticket.childName} from PLAYPAUSE.`;
                        const statusToneBadge = info.tone === "safe" ? "success" : "warning";
                        const initial = String(ticket.childName || "?")
                          .trim()
                          .slice(0, 1)
                          .toUpperCase();

                        return (
                          <div
                            key={ticket.id}
                            role="button"
                            tabIndex={0}
                            className={`kids-session-row is-clickable tone-${info.tone}`}
                            onClick={() => setSelectedTicket(ticket)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setSelectedTicket(ticket);
                              }
                            }}
                          >
                            <div className="kids-child-cell">
                              <span className="kids-child-avatar">{initial}</span>
                              <span className="kids-child-meta">
                                <b>{ticket.childName}</b>
                                <small>
                                  #{number}
                                  {Number(ticket.siblings || 0) > 0 ? ` · +${ticket.siblings}` : ""}
                                  {ticket.childAge != null
                                    ? ` · ${ticket.childAge}${lang === "ar" ? "س" : "y"}`
                                    : ""}
                                </small>
                              </span>
                            </div>

                            <span className="kids-row-phone">{phoneNumber || "—"}</span>
                            <span className="kids-row-guardian">{guardianName(ticket)}</span>
                            <span className="kids-row-countdown">{statusTextFor(ticket)}</span>

                            <Badge kind={statusToneBadge}>{statusBadgeText(info)}</Badge>

                            <div className="kids-row-actions">
                              {phoneNumber && (
                                <a
                                  className="pp-contact-3d-btn pp-contact-3d-icon is-phone"
                                  href={`tel:${phoneNumber}`}
                                  title={lang === "ar" ? "اتصال هاتفي" : "Phone Call"}
                                  aria-label={`Call ${ticket.childName}`}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <Phone size={14} />
                                </a>
                              )}
                              {phoneNumber && (
                                <a
                                  className="pp-contact-3d-btn pp-contact-3d-icon is-whatsapp"
                                  href={messageLink(ticket, collectionMessage)}
                                  target="_blank"
                                  rel="noreferrer"
                                  title={lang === "ar" ? "إرسال واتساب" : "Send WhatsApp"}
                                  aria-label={`WhatsApp ${ticket.childName}`}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <WhatsAppIcon size={15} />
                                </a>
                              )}
                              <button
                                type="button"
                                className="kids-icon-action"
                                title={text("ticketDetails")}
                                aria-label={`Details ${ticket.childName}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedTicket(ticket);
                                }}
                              >
                                <MoreHorizontal size={15} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Section B — Overtime / Expired Sessions (Distinct Red Identity) */}
                {overtimeSessions.length > 0 && (
                  <div
                    className="kids-overtime-section"
                    role="region"
                    aria-label={
                      lang === "ar"
                        ? "الجلسات المنتهية والوقت الإضافي"
                        : "Overtime & Expired Sessions"
                    }
                  >
                    <div className="kids-overtime-header">
                      <h3>
                        <AlertTriangle size={16} />
                        {lang === "ar"
                          ? "الجلسات المنتهية / الوقت الإضافي"
                          : "Overtime / Expired Sessions"}
                      </h3>
                      <Badge kind="danger">{overtimeSessions.length}</Badge>
                    </div>
                    <div className="kids-session-cards">
                      {overtimeSessions.map((ticket: any) => {
                        const ot = computeTicketOvertimeSummary(ticket, now, pricing);
                        const phoneNumber = String(ticket.parentPhone || "");
                        const number = ticketNumber(ticket);
                        const collectionMessage =
                          lang === "ar"
                            ? `مرحباً ${guardianName(ticket)}، انتهى وقت ${ticket.childName} في PLAYPAUSE ونرجو الحضور للاستلام.`
                            : `Hello ${guardianName(ticket)}, ${ticket.childName}'s session at PLAYPAUSE has ended. Please come for pickup.`;
                        const initial = String(ticket.childName || "?")
                          .trim()
                          .slice(0, 1)
                          .toUpperCase();

                        return (
                          <div
                            key={ticket.id}
                            role="button"
                            tabIndex={0}
                            className="kids-session-row kids-overtime-row is-clickable tone-expired"
                            onClick={() => setSelectedTicket(ticket)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setSelectedTicket(ticket);
                              }
                            }}
                          >
                            <div className="kids-child-cell">
                              <span className="kids-child-avatar">{initial}</span>
                              <span className="kids-child-meta">
                                <b>{ticket.childName}</b>
                                <small>
                                  #{number} · +{ot.overdueMinutes}
                                  {lang === "ar" ? " د" : "m"}
                                  {ot.overtimeMinutes > 0
                                    ? ` (${lang === "ar" ? "إضافي" : "OT"} +${ot.overtimeMinutes}${lang === "ar" ? " د" : "m"})`
                                    : ""}
                                </small>
                              </span>
                            </div>

                            <span className="kids-row-phone">{phoneNumber || "—"}</span>
                            <span className="kids-row-guardian">{guardianName(ticket)}</span>
                            <span className="kids-row-countdown">
                              {statusTextFor(ticket)}
                              {ot.totalOvertimeFeeMinor > 0
                                ? ` · +${fmt(ot.totalOvertimeFeeMinor)}`
                                : ""}
                            </span>

                            <span className="kids-overtime-due-pill">
                              {ot.remainingBalanceMinor > 0
                                ? fmt(ot.remainingBalanceMinor)
                                : statusBadgeText(ot.info)}
                            </span>

                            <div className="kids-row-actions">
                              {phoneNumber && (
                                <a
                                  className="pp-contact-3d-btn pp-contact-3d-icon is-phone"
                                  href={`tel:${phoneNumber}`}
                                  title={lang === "ar" ? "اتصال هاتفي" : "Phone Call"}
                                  aria-label={`Call ${ticket.childName}`}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <Phone size={14} />
                                </a>
                              )}
                              {phoneNumber && (
                                <a
                                  className="pp-contact-3d-btn pp-contact-3d-icon is-whatsapp"
                                  href={messageLink(ticket, collectionMessage)}
                                  target="_blank"
                                  rel="noreferrer"
                                  title={lang === "ar" ? "إرسال واتساب" : "Send WhatsApp"}
                                  aria-label={`WhatsApp ${ticket.childName}`}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <WhatsAppIcon size={15} />
                                </a>
                              )}
                              <button
                                type="button"
                                className="kids-icon-action"
                                title={text("ticketDetails")}
                                aria-label={`Details ${ticket.childName}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedTicket(ticket);
                                }}
                              >
                                <MoreHorizontal size={15} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Kids Area Interactive Timeline */}
          <section className="kids-timeline-card">
            <SectionTitle
              extra={
                <div className="inline-actions">
                  <span className="subtle-note" style={{ fontVariantNumeric: "tabular-nums" }}>
                    {clockTime(timelineLayout.windowStartMs)} —{" "}
                    {clockTime(timelineLayout.windowEndMs)}
                  </span>
                  <Button kind="quiet" onClick={jumpTimelineToNow}>
                    <Clock3 size={14} />
                    {text("jumpToNow")}
                  </Button>
                  <Button
                    kind="quiet"
                    type="button"
                    aria-label={text("expandView")}
                    title={text("expandView")}
                    onClick={() => setExpandedView("timeline")}
                  >
                    <Maximize2 size={14} />
                  </Button>
                </div>
              }
            >
              <CalendarClock size={17} />
              {text("kidsTimeline")}
            </SectionTitle>

            {/* Avatar Summary Strip */}
            {timelineSummaryTickets.length > 0 && (
              <div className="kids-timeline-strip">
                {timelineSummaryTickets.map((ticket: any) => {
                  const info = getTicketStatusInfo(ticket, now, graceMinutes);
                  const initial = String(ticket.childName || "?")
                    .trim()
                    .slice(0, 1)
                    .toUpperCase();
                  const statusToneBadge =
                    info.tone === "safe"
                      ? "success"
                      : info.tone === "warning"
                        ? "warning"
                        : "danger";
                  return (
                    <button
                      type="button"
                      key={ticket.id}
                      className={`kids-timeline-mini-card tone-${info.tone}`}
                      onClick={() => setSelectedTicket(ticket)}
                    >
                      <span className="kids-child-avatar" style={{ width: 42, height: 42 }}>
                        {initial}
                      </span>
                      <b>{ticket.childName}</b>
                      <small>
                        {info.isExpired
                          ? `+${Math.ceil(Math.abs(info.remainingMs) / 60_000)}m`
                          : `${Math.ceil(info.remainingMs / 60_000)}m`}
                      </small>
                      <Badge kind={statusToneBadge}>{statusBadgeText(info)}</Badge>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Chronological Horizontal Gantt Axis */}
            <div className="kids-timeline-viewport" ref={timelineViewportRef} dir="ltr">
              <div className="kids-timeline-canvas">
                <div className="kids-timeline-axis">
                  {timelineLayout.ticks.map((tick) => (
                    <span
                      key={tick.timeMs}
                      className={`kids-timeline-tick${tick.major ? " major" : ""}`}
                      style={{ left: `${tick.percent}%` }}
                    >
                      {clockTime(tick.timeMs)}
                    </span>
                  ))}
                </div>

                <div
                  className="kids-timeline-now-line"
                  style={{ left: `${timelineLayout.nowPercent}%` }}
                >
                  <span className="kids-timeline-now-dot" />
                </div>

                <div className="kids-timeline-lanes">
                  {Array.from({ length: timelineLayout.laneCount }, (_, laneIdx) => {
                    const laneBlocks = timelineLayout.blocks.filter((b) => b.laneIndex === laneIdx);
                    return (
                      <div key={laneIdx} className="kids-timeline-lane">
                        {laneBlocks.map((block) => (
                          <button
                            type="button"
                            key={block.id}
                            className={`kids-timeline-block tone-${block.tone}`}
                            style={{
                              left: `${block.leftPercent}%`,
                              width: `${block.widthPercent}%`,
                            }}
                            onClick={() => setSelectedTicket(block.ticket)}
                            title={`${block.ticket.childName} #${ticketNumber(block.ticket)} (${clockTime(block.startMs)} → ${clockTime(block.endMs)})`}
                          >
                            <span className="block-name">
                              #{ticketNumber(block.ticket)} {block.ticket.childName}
                            </span>
                            <span className="block-time">
                              {clockTime(block.startMs)}→{clockTime(block.endMs)}
                            </span>
                          </button>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Bottom 4-KPI Bar */}
      <section className="kids-bottom-kpi-strip" aria-label="Kids Area KPIs">
        <div className="kids-bottom-kpi">
          <span className="kids-bottom-kpi-icon">
            <Baby size={18} />
          </span>
          <div>
            <small>{lang === "ar" ? "الإشغال المباشر" : "Live Occupancy"}</small>
            <strong>
              {kidsStats.insideChildren}/{kidsStats.capacity} ({kidsStats.occupancyPct}%)
            </strong>
          </div>
        </div>
        <div className="kids-bottom-kpi">
          <span className="kids-bottom-kpi-icon" style={{ color: "#159a69" }}>
            <CheckCircle2 size={18} />
          </span>
          <div>
            <small>{text("completedToday")}</small>
            <strong>
              {kidsStats.completedTodayCount} {lang === "ar" ? "جلسات" : "sessions"}
            </strong>
          </div>
        </div>
        <div className="kids-bottom-kpi">
          <span className="kids-bottom-kpi-icon" style={{ color: "#0d9466" }}>
            <TrendingUp size={18} />
          </span>
          <div>
            <small>{lang === "ar" ? "مبيعات الأطفال اليوم" : "Today's Kids Sales"}</small>
            <strong>{fmt(kidsStats.todaySalesMinor)}</strong>
          </div>
        </div>
        <button
          type="button"
          className="kids-bottom-kpi clickable"
          style={{ textAlign: "start" }}
          onClick={() => setOnlyUrgent((prev) => !prev)}
        >
          <span
            className="kids-bottom-kpi-icon"
            style={{ color: kidsStats.urgentCount ? "#dc4a3d" : "#ea7a1a" }}
          >
            <AlertTriangle size={18} />
          </span>
          <div>
            <small>{text("urgentAlerts")}</small>
            <strong>
              {kidsStats.urgentCount} ({kidsStats.expiredCount} {text("expired")} ·{" "}
              {kidsStats.approachingCount} {text("nearExpiry")})
            </strong>
          </div>
        </button>
      </section>

      {/* Historical Tickets */}
      <Card className="compact-table">
        <SectionTitle>{lang === "ar" ? "السجلات السابقة" : "Historical Tickets"}</SectionTitle>
        <Field
          label={
            lang === "ar"
              ? "بحث في السجلات السابقة بالاسم أو الهاتف أو رقم التذكرة"
              : "Search history by child, guardian, phone or ticket number"
          }
        >
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            maxLength={191}
          />
        </Field>
        {matchingRecent.length === 0 ? (
          <EmptyState title={text("noData")} />
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <th>{text("ticketCode")}</th>
                <th>{text("child")}</th>
                <th>{text("status")}</th>
                <th>{text("total")}</th>
                <th>{lang === "ar" ? "ولي الأمر / الهاتف" : "Guardian / Phone"}</th>
                <th>{lang === "ar" ? "تاريخ البداية" : "Started"}</th>
                <th>{lang === "ar" ? "الإيصال" : "Receipt"}</th>
              </tr>
            </thead>
            <tbody>
              {matchingRecent.map((ticket: any) => (
                <tr key={ticket.id}>
                  <td>#{ticketNumber(ticket)}</td>
                  <td>
                    {ticket.childName}
                    {ticket.siblingNames?.length ? ` (+${ticket.siblingNames.length})` : ""}
                  </td>
                  <td>
                    <Badge kind={ticket.status === "checked_out" ? "success" : "neutral"}>
                      {ticket.status}
                    </Badge>
                  </td>
                  <td>{formatMoney(ticket.totalMinor, ticket.currency, lang)}</td>
                  <td>
                    {ticket.parentName || "—"} {ticket.parentPhone ? `· ${ticket.parentPhone}` : ""}
                  </td>
                  <td>{formatDate(ticket.startedAt, lang)}</td>
                  <td>
                    <Button kind="quiet" onClick={() => setReceiptTarget(ticket)}>
                      <Printer size={15} />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>

      {/* Expandable Glassmorphism Modal for Current Sessions & Kids Timeline */}
      {expandedView && (
        <div
          className="pp-launcher-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setExpandedView(null);
          }}
        >
          <section
            className="kids-expand-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="kids-expand-title"
          >
            <div className="pp-launcher-head">
              <div className="pp-launcher-title" id="kids-expand-title">
                {expandedView === "sessions" ? (
                  <Users size={19} style={{ color: "var(--primary)" }} />
                ) : (
                  <CalendarClock size={19} style={{ color: "var(--primary)" }} />
                )}
                <span>
                  {expandedView === "sessions" ? text("currentSessions") : text("kidsTimeline")}
                </span>
                <Badge kind="success">{matchingActive.length} · Live</Badge>
              </div>
              <div className="inline-actions">
                <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 220 }}>
                  <Search size={14} style={{ color: "var(--muted)" }} />
                  <Input
                    value={sessionSearch}
                    onChange={(e) => setSessionSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        const found = findTicketForEnterSearch(active, sessionSearch);
                        if (found) {
                          setExpandedView(null);
                          setSelectedTicket(found);
                        }
                      }
                    }}
                    placeholder={
                      lang === "ar"
                        ? "بحث بالرقم أو الاسم أو الهاتف…"
                        : "Search ticket #, name, phone…"
                    }
                  />
                </div>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={text("close")}
                  onClick={() => setExpandedView(null)}
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="kids-expand-body">
              {expandedView === "sessions" ? (
                matchingActive.length === 0 ? (
                  <EmptyState
                    title={lang === "ar" ? "لا توجد جلسات مطابقة" : "No matching sessions"}
                  />
                ) : (
                  <div className="kids-session-cards">
                    {matchingActive.map((ticket: any) => {
                      const info = getTicketStatusInfo(ticket, now, graceMinutes);
                      const phoneNumber = String(ticket.parentPhone || "");
                      const number = ticketNumber(ticket);
                      const statusToneBadge =
                        info.tone === "safe"
                          ? "success"
                          : info.tone === "warning"
                            ? "warning"
                            : "danger";
                      const initial = String(ticket.childName || "?")
                        .trim()
                        .slice(0, 1)
                        .toUpperCase();
                      return (
                        <div
                          key={ticket.id}
                          role="button"
                          tabIndex={0}
                          className={`kids-session-row is-clickable tone-${info.tone}`}
                          onClick={() => {
                            setExpandedView(null);
                            setSelectedTicket(ticket);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setExpandedView(null);
                              setSelectedTicket(ticket);
                            }
                          }}
                        >
                          <div className="kids-child-cell">
                            <span className="kids-child-avatar">{initial}</span>
                            <span className="kids-child-meta">
                              <b>{ticket.childName}</b>
                              <small>
                                #{number} · {formatDate(ticket.startedAt, lang)} →{" "}
                                {formatDate(ticket.expectedEndAt, lang)}
                              </small>
                            </span>
                          </div>
                          <span className="kids-row-phone">{phoneNumber || "—"}</span>
                          <span className="kids-row-guardian">{guardianName(ticket)}</span>
                          <span className="kids-row-countdown">{statusTextFor(ticket)}</span>
                          <Badge kind={statusToneBadge}>{statusBadgeText(info)}</Badge>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : (
                <div className="kids-timeline-viewport" dir="ltr" style={{ maxHeight: "68vh" }}>
                  <div className="kids-timeline-canvas" style={{ minWidth: 960 }}>
                    <div className="kids-timeline-axis">
                      {timelineLayout.ticks.map((tick) => (
                        <span
                          key={tick.timeMs}
                          className={`kids-timeline-tick${tick.major ? " major" : ""}`}
                          style={{ left: `${tick.percent}%` }}
                        >
                          {clockTime(tick.timeMs)}
                        </span>
                      ))}
                    </div>
                    <div
                      className="kids-timeline-now-line"
                      style={{ left: `${timelineLayout.nowPercent}%` }}
                    >
                      <span className="kids-timeline-now-dot" />
                    </div>
                    <div className="kids-timeline-lanes">
                      {Array.from({ length: timelineLayout.laneCount }, (_, laneIdx) => {
                        const laneBlocks = timelineLayout.blocks.filter(
                          (b) => b.laneIndex === laneIdx,
                        );
                        return (
                          <div key={laneIdx} className="kids-timeline-lane">
                            {laneBlocks.map((block) => (
                              <button
                                type="button"
                                key={block.id}
                                className={`kids-timeline-block tone-${block.tone}`}
                                style={{
                                  left: `${block.leftPercent}%`,
                                  width: `${block.widthPercent}%`,
                                }}
                                onClick={() => {
                                  setExpandedView(null);
                                  setSelectedTicket(block.ticket);
                                }}
                              >
                                <span className="block-name">
                                  #{ticketNumber(block.ticket)} {block.ticket.childName}
                                </span>
                                <span className="block-time">
                                  {clockTime(block.startMs)}→{clockTime(block.endMs)}
                                </span>
                              </button>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Centered Wide Horizontal Ticket Details Modal */}
      {drawerTicket && drawerInfo && drawerOvertime && (
        <div
          className="kids-ticket-modal-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setSelectedTicket(null);
          }}
        >
          <section
            className="kids-ticket-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ticket-drawer-title"
          >
            <header className="ticket-drawer-header">
              <h2 id="ticket-drawer-title">
                <Ticket size={18} />
                {text("ticketDetails")} · #{ticketNumber(drawerTicket)}
                <Badge
                  kind={
                    drawerInfo.tone === "safe"
                      ? "success"
                      : drawerInfo.tone === "warning"
                        ? "warning"
                        : "danger"
                  }
                >
                  {statusBadgeText(drawerInfo)}
                </Badge>
              </h2>
              <button
                type="button"
                className="icon-button"
                aria-label={text("close")}
                onClick={() => setSelectedTicket(null)}
              >
                <X size={18} />
              </button>
            </header>

            <div className="kids-modal-grid">
              {/* Column 1: Hero + Ring + Prominent Additional Time & Additional Amount Due KPIs + Timing Grid */}
              <div className="kids-modal-col">
                <div className="ticket-drawer-hero">
                  <div className="ticket-drawer-child">
                    <span className="ticket-drawer-child-avatar">
                      {String(drawerTicket.childName || "?")
                        .trim()
                        .slice(0, 1)
                        .toUpperCase()}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <strong>{drawerTicket.childName}</strong>
                      <small>{drawerTicket.parentPhone || guardianName(drawerTicket)}</small>
                      {drawerTicket.siblingNames?.length > 0 && (
                        <span
                          className="subtle-note"
                          style={{ display: "block", fontSize: ".74rem" }}
                        >
                          {text("siblings")}: {drawerTicket.siblingNames.join("، ")}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="drawer-countdown-box">
                    <div className="drawer-ring-wrap">
                      <svg viewBox="0 0 76 76" aria-hidden="true">
                        <circle
                          cx="38"
                          cy="38"
                          r={ringRadius}
                          fill="none"
                          stroke="rgba(148,163,184,0.22)"
                          strokeWidth="6"
                        />
                        <circle
                          cx="38"
                          cy="38"
                          r={ringRadius}
                          fill="none"
                          stroke={ringColor}
                          strokeWidth="6"
                          strokeLinecap="round"
                          strokeDasharray={ringCircumference}
                          strokeDashoffset={ringOffset}
                        />
                      </svg>
                      <span className="drawer-ring-label">
                        <b>{ringClockText(drawerInfo.remainingMs)}</b>
                        <small>{text("timeLeft")}</small>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Two Prominent Overtime & Balance KPIs */}
                <div className="kids-overtime-kpi-pair">
                  <div
                    className={`kids-overtime-kpi-card${drawerOvertime.overdueMinutes > 0 ? " is-alert" : ""}`}
                  >
                    <small>
                      <Clock3 size={13} />
                      {lang === "ar" ? "الوقت الإضافي المستهلك" : "Additional Time"}
                    </small>
                    <strong>
                      {drawerOvertime.overtimeMinutes > 0
                        ? `+${drawerOvertime.overtimeMinutes} ${lang === "ar" ? "دقيقة" : "min"}`
                        : drawerInfo.isGrace
                          ? `${lang === "ar" ? "سماح" : "Grace"} (${drawerOvertime.overdueMinutes} ${lang === "ar" ? "د" : "m"})`
                          : `0 ${lang === "ar" ? "دقيقة" : "min"}`}
                    </strong>
                    <span className="subtle-note" style={{ fontSize: "0.72rem" }}>
                      {drawerOvertime.dueIntervals > 0
                        ? lang === "ar"
                          ? `${drawerOvertime.dueIntervals} شريحة وقت إضافي (×30 د)`
                          : `${drawerOvertime.dueIntervals} × 30m overtime blocks`
                        : lang === "ar"
                          ? "ضمن الوقت المحجوز / السماح"
                          : "Within booked / grace time"}
                    </span>
                  </div>
                  <div
                    className={`kids-overtime-kpi-card${drawerOvertime.remainingBalanceMinor > 0 ? " is-alert" : ""}`}
                  >
                    <small>
                      <CreditCard size={13} />
                      {lang === "ar" ? "المبلغ الإضافي المستحق" : "Additional Amount Due"}
                    </small>
                    <strong>{fmt(drawerOvertime.remainingBalanceMinor)}</strong>
                    <span className="subtle-note" style={{ fontSize: "0.72rem" }}>
                      {drawerOvertime.totalOvertimeFeeMinor > 0
                        ? lang === "ar"
                          ? `شامل رسوم إضافية ${fmt(drawerOvertime.totalOvertimeFeeMinor)}`
                          : `Incl. overtime fee ${fmt(drawerOvertime.totalOvertimeFeeMinor)}`
                        : lang === "ar"
                          ? `المدفوع: ${fmt(drawerTicket.paidMinor)} من ${fmt(drawerTicket.totalMinor)}`
                          : `Paid ${fmt(drawerTicket.paidMinor)} of ${fmt(drawerTicket.totalMinor)}`}
                    </span>
                  </div>
                </div>

                {/* Clean Priority Timing Grid */}
                <div className="ticket-timing-grid">
                  <div className="ticket-timing-cell">
                    <span>
                      <Clock3 size={13} style={{ verticalAlign: "middle" }} /> {text("checkIn")}
                    </span>
                    <strong>{formatDate(drawerTicket.startedAt, lang)}</strong>
                  </div>
                  <div className="ticket-timing-cell">
                    <span>
                      <CalendarClock size={13} style={{ verticalAlign: "middle" }} />{" "}
                      {text("expectedCheckOut")}
                    </span>
                    <strong>{formatDate(drawerTicket.expectedEndAt, lang)}</strong>
                  </div>
                  <div className="ticket-timing-cell">
                    <span>
                      <Hourglass size={13} style={{ verticalAlign: "middle" }} />{" "}
                      {text("timeRemaining")}
                    </span>
                    <strong>{statusTextFor(drawerTicket)}</strong>
                  </div>
                  <div className="ticket-timing-cell">
                    <span>
                      <CalendarClock size={13} style={{ verticalAlign: "middle" }} />{" "}
                      {text("bookedFor")}
                    </span>
                    <strong>{durationLabel(Number(drawerTicket.durationMinutes), lang)}</strong>
                  </div>
                  <div className="ticket-timing-cell">
                    <span>
                      <CreditCard size={13} style={{ verticalAlign: "middle" }} /> {text("total")}
                    </span>
                    <strong>{fmt(drawerTicket.totalMinor)}</strong>
                  </div>
                  <div className="ticket-timing-cell">
                    <span>
                      <CreditCard size={13} style={{ verticalAlign: "middle" }} />{" "}
                      {text("balanceLabel")}
                    </span>
                    <strong>
                      {fmt(drawerDueMinor)} ({text("paid")}: {fmt(drawerTicket.paidMinor)})
                    </strong>
                  </div>
                </div>
              </div>

              {/* Column 2: ±30 min Duration Adjust + Refund Preview, Notes, Print & WhatsApp */}
              <div className="kids-modal-col">
                {/* Extend OR Reduce Session Duration (±30m) */}
                <div className="kids-duration-adjust-box">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                    }}
                  >
                    <strong style={{ fontSize: "0.84rem" }}>
                      {lang === "ar"
                        ? "تعديل مدة الجلسة (±30 دقيقة)"
                        : "Adjust Session Duration (±30 min)"}
                    </strong>
                    <Badge kind="info">
                      {durationLabel(Number(drawerTicket.durationMinutes), lang)}
                    </Badge>
                  </div>

                  <div className="kids-duration-adjust-row">
                    <Button
                      kind="secondary"
                      type="button"
                      disabled={adjustBusy || busy || Number(drawerTicket.durationMinutes) <= 30}
                      onClick={() => void previewDurationAdjust(drawerTicket, -30)}
                    >
                      <Minus size={14} />
                      {lang === "ar" ? "تقليص −30 د" : "Reduce −30m"}
                    </Button>
                    <strong
                      style={{
                        fontSize: "0.84rem",
                        textAlign: "center",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {Number(drawerTicket.durationMinutes)}m
                    </strong>
                    <Button
                      kind="primary"
                      type="button"
                      disabled={adjustBusy || busy || Number(drawerTicket.durationMinutes) >= 1440}
                      onClick={() => void applyDurationAdjust(drawerTicket, 30, false)}
                    >
                      <Plus size={14} />
                      {lang === "ar" ? "تمديد +30 د" : "Extend +30m"}
                    </Button>
                  </div>

                  {adjustPreview && (
                    <div
                      className="kids-refund-preview-box"
                      role="region"
                      aria-label={
                        lang === "ar"
                          ? "معاينة تعديل المدة والاسترداد"
                          : "Duration reduction & refund preview"
                      }
                    >
                      <div className="kids-refund-preview-grid">
                        <div>
                          <span>{lang === "ar" ? "المدة:" : "Duration:"}</span>
                          <strong>
                            {adjustPreview.originalDurationMinutes}m →{" "}
                            {adjustPreview.revisedDurationMinutes}m
                          </strong>
                        </div>
                        <div>
                          <span>{lang === "ar" ? "المدفوع:" : "Paid:"}</span>
                          <strong>{fmt(adjustPreview.paidMinor)}</strong>
                        </div>
                        <div>
                          <span>{lang === "ar" ? "القيمة الأصلية:" : "Original:"}</span>
                          <strong>{fmt(adjustPreview.originalTotalMinor)}</strong>
                        </div>
                        <div>
                          <span>{lang === "ar" ? "القيمة المعدلة:" : "Revised:"}</span>
                          <strong>{fmt(adjustPreview.revisedTotalMinor)}</strong>
                        </div>
                        {adjustPreview.refundDueMinor > 0 && (
                          <div style={{ color: "var(--danger)", fontWeight: 850 }}>
                            <span>{lang === "ar" ? "المستحق استرداده:" : "Refund Due:"}</span>
                            <strong>{fmt(adjustPreview.refundDueMinor)}</strong>
                          </div>
                        )}
                        <div>
                          <span>{lang === "ar" ? "الرصيد المتبقي:" : "Remaining:"}</span>
                          <strong>{fmt(adjustPreview.remainingDueMinor)}</strong>
                        </div>
                      </div>

                      {adjustPreview.refundDueMinor > 0 && (
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "1fr 1.3fr",
                            gap: 8,
                            marginTop: 4,
                          }}
                        >
                          <Select
                            aria-label={text("paymentMethod")}
                            value={adjustRefundMethod}
                            onChange={(e) => setAdjustRefundMethod(e.target.value as any)}
                          >
                            {methods.map((m) => (
                              <option key={m} value={m}>
                                {text(m)}
                              </option>
                            ))}
                          </Select>
                          <Input
                            value={adjustReason}
                            onChange={(e) => setAdjustReason(e.target.value)}
                            maxLength={200}
                            placeholder={
                              lang === "ar"
                                ? "سبب التقليص / الاسترداد…"
                                : "Reason for reduction / refund…"
                            }
                          />
                        </div>
                      )}

                      {adjustPreview.refundDueMinor > 0 && user.role !== "management" ? (
                        <Alert kind="warning">
                          {lang === "ar"
                            ? "يتطلب استرداد فرق المبلغ المدفوع صلاحية المدير (Management) للتأكيد."
                            : "Issuing a monetary refund for reduced paid duration requires Management authorization."}
                        </Alert>
                      ) : null}

                      <div
                        className="inline-actions"
                        style={{ justifyContent: "flex-end", marginTop: 4 }}
                      >
                        <Button kind="quiet" type="button" onClick={() => setAdjustPreview(null)}>
                          {text("cancel")}
                        </Button>
                        <Button
                          kind={adjustPreview.refundDueMinor > 0 ? "danger" : "primary"}
                          type="button"
                          loading={adjustBusy}
                          disabled={adjustPreview.refundDueMinor > 0 && user.role !== "management"}
                          onClick={() =>
                            void applyDurationAdjust(
                              drawerTicket,
                              adjustPreview.deltaMinutes,
                              adjustPreview.refundDueMinor > 0,
                            )
                          }
                        >
                          {adjustPreview.refundDueMinor > 0
                            ? lang === "ar"
                              ? `تأكيد التقليص واسترداد ${fmt(adjustPreview.refundDueMinor)}`
                              : `Confirm Reduce & Refund ${fmt(adjustPreview.refundDueMinor)}`
                            : lang === "ar"
                              ? "تأكيد تقليص المدة"
                              : "Confirm Duration Reduction"}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Special Note */}
                <div className="ticket-note-banner">
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: "0.78rem",
                      fontWeight: 850,
                      color: "var(--primary)",
                    }}
                  >
                    <StickyNote size={14} />
                    <span>{text("specialNote")}</span>
                  </div>
                  {drawerTicket.notes ? (
                    <p
                      style={{
                        margin: 0,
                        fontSize: "0.84rem",
                        fontWeight: 650,
                        color: "var(--foreground)",
                      }}
                    >
                      {drawerTicket.notes}
                    </p>
                  ) : null}
                  <div style={{ display: "flex", gap: 8 }}>
                    <Input
                      value={modalNotes}
                      onChange={(e) => setModalNotes(e.target.value)}
                      maxLength={1000}
                      placeholder={
                        lang === "ar" ? "أضف أو عدّل ملاحظة للطفل…" : "Add or update note…"
                      }
                    />
                    <Button
                      kind="secondary"
                      loading={busy}
                      onClick={() => void saveTicketNotes(drawerTicket)}
                    >
                      <Save size={14} />
                      {text("save")}
                    </Button>
                  </div>
                </div>

                {/* Print / Preview + WhatsApp */}
                <div className="ticket-status-actions-row">
                  <div className="inline-actions">
                    <Button
                      kind="secondary"
                      disabled={busy}
                      onClick={() => setReceiptTarget(drawerTicket)}
                    >
                      <Ticket size={14} />
                      {text("printTicket")}
                    </Button>
                    <Button
                      kind="primary"
                      disabled={busy}
                      onClick={() => printTicket(drawerTicket)}
                    >
                      <Printer size={14} />
                      {lang === "ar" ? "طباعة" : "Print"}
                    </Button>
                  </div>
                </div>

                {drawerTicket.parentPhone && (
                  <div style={{ display: "grid", gap: 6 }}>
                    <div style={{ display: "flex", gap: 6 }}>
                      <Input
                        value={customMessage[drawerTicket.id] || ""}
                        onChange={(event) =>
                          setCustomMessage((previous) => ({
                            ...previous,
                            [drawerTicket.id]: event.target.value,
                          }))
                        }
                        maxLength={500}
                        placeholder={
                          lang === "ar"
                            ? "رسالة واتساب مخصصة لولي الأمر…"
                            : "Custom WhatsApp message…"
                        }
                      />
                      <a
                        className="pp-contact-3d-btn is-whatsapp"
                        href={messageLink(drawerTicket, customMessage[drawerTicket.id] || "")}
                        target="_blank"
                        rel="noreferrer"
                        aria-disabled={!(customMessage[drawerTicket.id] || "").trim()}
                        title={lang === "ar" ? "إرسال رسالة واتساب مخصصة" : "Send custom WhatsApp message"}
                        onClick={(event) => {
                          if (!(customMessage[drawerTicket.id] || "").trim())
                            event.preventDefault();
                        }}
                      >
                        <WhatsAppIcon size={15} />
                        {lang === "ar" ? "رسالة مخصصة" : "Custom WA"}
                      </a>
                    </div>
                    <div className="kids-contact-row">
                      <a
                        className="pp-contact-3d-btn is-phone"
                        href={`tel:${drawerTicket.parentPhone}`}
                        title={lang === "ar" ? "اتصال هاتفي بولي الأمر" : "Call parent by phone"}
                      >
                        <Phone size={15} />
                        {lang === "ar" ? "اتصال هاتفي" : "Call Parent"}
                      </a>
                      <a
                        className="pp-contact-3d-btn is-whatsapp"
                        href={messageLink(
                          drawerTicket,
                          lang === "ar"
                            ? `مرحباً ${guardianName(drawerTicket)}، نرجو الحضور لاستلام ${drawerTicket.childName} من PLAYPAUSE.`
                            : `Hello ${guardianName(drawerTicket)}, please come to collect ${drawerTicket.childName} from PLAYPAUSE.`,
                        )}
                        target="_blank"
                        rel="noreferrer"
                        title={lang === "ar" ? "إشعار الاستلام عبر واتساب" : "Send pickup notification via WhatsApp"}
                      >
                        <WhatsAppIcon size={15} />
                        {lang === "ar" ? "إشعار الاستلام" : "Pickup WA"}
                      </a>
                      <a
                        className="pp-contact-3d-btn is-whatsapp"
                        style={{ gridColumn: "1 / -1" }}
                        href={messageLink(
                          drawerTicket,
                          lang === "ar"
                            ? `مرحباً ${guardianName(drawerTicket)}، يتبقى لـ ${drawerTicket.childName} ${statusTextFor(drawerTicket)} في PLAYPAUSE.`
                            : `Hello ${guardianName(drawerTicket)}, ${drawerTicket.childName} has ${statusTextFor(drawerTicket)} remaining at PLAYPAUSE.`,
                        )}
                        target="_blank"
                        rel="noreferrer"
                        title={lang === "ar" ? "إشعار الوقت المتبقي عبر واتساب" : "Send remaining-time notification via WhatsApp"}
                      >
                        <WhatsAppIcon size={15} />
                        {lang === "ar" ? "إشعار الوقت المتبقي (واتساب)" : "Remaining Time (WhatsApp)"}
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Primary Footer Actions: Refund | Check Out */}
            <footer className="ticket-drawer-footer-ctas">
              {user.role === "management" && drawerTicket.paidMinor > 0 ? (
                <Button kind="danger" disabled={busy} onClick={() => openRefund(drawerTicket)}>
                  {text("refund")}
                </Button>
              ) : (
                <span />
              )}
              <div className="inline-actions">
                <Button kind="secondary" type="button" onClick={() => setSelectedTicket(null)}>
                  {text("close")}
                </Button>
                <Button
                  kind="success"
                  disabled={busy}
                  onClick={() => setCheckoutTarget(drawerTicket)}
                >
                  <CheckCircle2 size={15} />
                  {text("checkout")}
                </Button>
              </div>
            </footer>
          </section>
        </div>
      )}

      {/* Checkout Modal */}
      {checkoutTarget && (
        <div className="modal-backdrop" role="presentation">
          <section
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="kids-checkout-title"
          >
            <SectionTitle>
              {lang === "ar" ? "تأكيد إنهاء التذكرة" : "Confirm Ticket Checkout"}
            </SectionTitle>
            <h2 id="kids-checkout-title">
              {checkoutTarget.childName} · #{ticketNumber(checkoutTarget)}
            </h2>
            <p>
              {text("due")}:{" "}
              <strong>
                {fmt(Math.max(0, checkoutTarget.totalMinor - checkoutTarget.paidMinor))}
              </strong>
            </p>
            <Field label={text("paymentMethod")}>
              <Select value={method} onChange={(event) => setMethod(event.target.value)}>
                {methods.map((value) => (
                  <option key={value} value={value}>
                    {text(value)}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="form-actions">
              <Button kind="secondary" type="button" onClick={() => setCheckoutTarget(null)}>
                {text("cancel")}
              </Button>
              <Button kind="success" loading={busy} onClick={() => void checkout()}>
                {text("checkout")}
              </Button>
            </div>
          </section>
        </div>
      )}

      {/* Refund Modal */}
      {refundTarget && (
        <div className="modal-backdrop" role="presentation">
          <section
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="kids-refund-title"
          >
            <SectionTitle>{text("refund")}</SectionTitle>
            <h2 id="kids-refund-title">
              {refundTarget.childName} · #{ticketNumber(refundTarget)}
            </h2>
            <form className="stack" onSubmit={(event) => void refund(event)}>
              <Field label={lang === "ar" ? "قيمة الاسترداد" : "Refund amount"}>
                <Input
                  type="number"
                  min="0.01"
                  max={moneyMajorString(refundTarget.paidMinor, refundTarget.currency)}
                  step="0.01"
                  value={refundAmount}
                  onChange={(event) => setRefundAmount(event.target.value)}
                  required
                />
              </Field>
              <Field label={text("reason")}>
                <Input
                  value={refundReason}
                  onChange={(event) => setRefundReason(event.target.value)}
                  maxLength={500}
                  required
                />
              </Field>
              <Field label={text("paymentMethod")}>
                <Select value={method} onChange={(event) => setMethod(event.target.value)}>
                  {methods.map((value) => (
                    <option key={value} value={value}>
                      {text(value)}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="form-actions">
                <Button type="button" kind="secondary" onClick={() => setRefundTarget(null)}>
                  {text("cancel")}
                </Button>
                <Button type="submit" kind="danger" loading={busy}>
                  {text("refund")}
                </Button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* Receipt Preview Modal (ESC + backdrop click closeable) */}
      {receiptTarget && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setReceiptTarget(null);
          }}
        >
          <section
            className="modal-card receipt-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="kids-receipt-title"
          >
            <SectionTitle>
              {lang === "ar" ? "معاينة تذكرة منطقة الأطفال" : "Kids Area Ticket Preview"}
            </SectionTitle>
            <h2 id="kids-receipt-title">
              #{ticketNumber(receiptTarget)} · {receiptTarget.childName}
            </h2>
            <Field
              label={
                lang === "ar"
                  ? "مقاس الورق (الأولوية للحراري U.POS)"
                  : "Paper size (U.POS thermal first)"
              }
            >
              <Select
                value={receiptPaper}
                onChange={(event) => setReceiptPaper(event.target.value as ReceiptPaper)}
              >
                {paperOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </Field>
            <div
              className="receipt-preview-stage"
              dangerouslySetInnerHTML={{
                __html: kidsReceiptMarkup(receiptTarget, lang, receiptPaper),
              }}
            />
            <div className="form-actions">
              <Button kind="secondary" onClick={() => setReceiptTarget(null)}>
                {text("close")}
              </Button>
              <Button onClick={() => printTicket(receiptTarget)}>
                <Printer size={15} />
                {lang === "ar" ? "طباعة / حفظ PDF" : "Print / Save PDF"}
              </Button>
            </div>
          </section>
        </div>
      )}
      {/* Post-Ticket Issuance Enlarged Current Sessions Overlay + Temporary Issued Ticket Preview Card */}
      {postIssueTicket && (
        <div
          className="kids-post-issue-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={
            lang === "ar"
              ? "الجلسات النشطة بعد إصدار التذكرة"
              : "Current Sessions After Ticket Issuance"
          }
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setPostIssueTicket(null);
              setShowIssuedPreview(false);
            }
          }}
        >
          <div className={`kids-post-issue-layout${showIssuedPreview ? " has-preview" : ""}`}>
            <section className="kids-post-issue-sessions">
              <header className="kids-post-issue-head">
                <div>
                  <h2>
                    <Users size={18} />
                    {text("currentSessions")}
                    <Badge kind="success">{active.length} · Live</Badge>
                  </h2>
                  <small className="subtle-note">
                    {kidsStats.insideChildren}/{kidsStats.capacity} ({kidsStats.occupancyPct}%)
                  </small>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={text("close")}
                  onClick={() => {
                    setPostIssueTicket(null);
                    setShowIssuedPreview(false);
                  }}
                >
                  <X size={18} />
                </button>
              </header>

              <div className="kids-post-issue-list">
                {(active.some((t: any) => t.id === postIssueTicket.id)
                  ? active
                  : [postIssueTicket, ...active]
                ).map((ticket: any) => {
                  const info = getTicketStatusInfo(ticket, now, graceMinutes);
                  const isNewlyIssued = ticket.id === postIssueTicket.id;
                  const statusToneBadge =
                    info.tone === "safe"
                      ? "success"
                      : info.tone === "warning"
                        ? "warning"
                        : "danger";
                  const initial = String(ticket.childName || "?")
                    .trim()
                    .slice(0, 1)
                    .toUpperCase();
                  return (
                    <div
                      key={ticket.id}
                      role="button"
                      tabIndex={0}
                      className={`kids-session-row is-clickable tone-${info.tone}${isNewlyIssued ? " is-newly-issued" : ""}`}
                      onClick={() => {
                        setPostIssueTicket(null);
                        setShowIssuedPreview(false);
                        setSelectedTicket(ticket);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setPostIssueTicket(null);
                          setShowIssuedPreview(false);
                          setSelectedTicket(ticket);
                        }
                      }}
                    >
                      <div className="kids-child-cell">
                        <span className="kids-child-avatar">{initial}</span>
                        <span className="kids-child-meta">
                          <b>
                            {ticket.childName}
                            {isNewlyIssued && (
                              <span className="kids-new-pill">
                                {lang === "ar" ? "جديد" : "NEW"}
                              </span>
                            )}
                          </b>
                          <small>
                            #{ticketNumber(ticket)} · {clockTime(ticket.startedAt)} →{" "}
                            {clockTime(ticket.expectedEndAt)}
                          </small>
                        </span>
                      </div>
                      <span className="kids-row-phone">{ticket.parentPhone || "—"}</span>
                      <span className="kids-row-guardian">{guardianName(ticket)}</span>
                      <span className="kids-row-countdown">{statusTextFor(ticket)}</span>
                      <Badge kind={statusToneBadge}>{statusBadgeText(info)}</Badge>
                    </div>
                  );
                })}
              </div>
            </section>

            {showIssuedPreview && (
              <aside className="kids-issued-preview-card" role="status" aria-live="polite">
                <div className="kids-issued-preview-head">
                  <span className="kids-issued-check">
                    <CheckCircle2 size={18} />
                  </span>
                  <div>
                    <strong>{lang === "ar" ? "تم إصدار التذكرة بنجاح" : "Ticket Issued"}</strong>
                    <small>#{ticketNumber(postIssueTicket)}</small>
                  </div>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={text("close")}
                    onClick={() => setShowIssuedPreview(false)}
                  >
                    <X size={14} />
                  </button>
                </div>
                <div className="kids-issued-preview-body">
                  <div>
                    <span>{text("child")}</span>
                    <strong>{postIssueTicket.childName}</strong>
                  </div>
                  <div>
                    <span>{text("duration")}</span>
                    <strong>
                      {durationLabel(Number(postIssueTicket.durationMinutes || 60), lang)}
                    </strong>
                  </div>
                  <div>
                    <span>{lang === "ar" ? "الوقت" : "Window"}</span>
                    <strong>
                      {clockTime(postIssueTicket.startedAt)} →{" "}
                      {clockTime(postIssueTicket.expectedEndAt)}
                    </strong>
                  </div>
                  <div>
                    <span>{text("total")}</span>
                    <strong>{fmt(Number(postIssueTicket.totalMinor || 0))}</strong>
                  </div>
                </div>
                <div className="kids-issued-preview-actions">
                  <Button
                    kind="secondary"
                    type="button"
                    onClick={() => printTicket(postIssueTicket)}
                  >
                    <Printer size={14} />
                    {lang === "ar" ? "طباعة" : "Print"}
                  </Button>
                  <Button kind="quiet" type="button" onClick={() => setShowIssuedPreview(false)}>
                    {text("close")}
                  </Button>
                </div>
                <div className="kids-issued-progress-bar" aria-hidden="true" />
              </aside>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle, Baby, CalendarClock, CheckCircle2, Clock3, CreditCard,
  Hourglass, MessageCircle, MoreHorizontal, Phone, Plus, Printer, RefreshCw,
  Save, Search, Sparkles, StickyNote, Ticket, TrendingUp, Users, X,
} from 'lucide-react';
import { api, formatMoney, idempotencyKey, moneyMajorString, moneyMinor } from './api.js';
import { brandAssets } from './assets.js';
import { enqueueSafeOperation, isOfflineTransportError } from './offlineQueue.js';
import {
  Alert, Badge, Button, Card, EmptyState, Field, Input, Select, SectionTitle, TableWrap, formatDate,
} from './components.js';
import {
  buildTimelineLayout, computeKidsTodayStats, getTicketStatusInfo, matchesTicketSearch,
} from './posHelpers.js';
import { kidsReceiptMarkup, openReceiptPrint, receiptPaperOptions, type ReceiptPaper } from './receiptTemplates.js';
import type { ViewProps } from './types.js';

const methods = ['cash', 'instapay', 'card', 'other'] as const;
const durationOptions = Array.from({ length: 48 }, (_, index) => (index + 1) * 30);
const extensionUnits = [30, 60, 90, 120, 150, 180, 240];
const KIDS_CAPACITY = 35;

function durationLabel(minutes: number, lang: 'ar' | 'en') {
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  if (lang === 'ar') {
    if (minutes === 30) return '½ ساعة (30 دقيقة)';
    if (hours === 1 && rem === 30) return '1½ ساعة (90 دقيقة)';
    if (rem === 30) return `${hours}½ ساعة (${minutes} د)`;
    return `${hours} ${hours === 1 ? 'ساعة' : hours === 2 ? 'ساعتين' : 'ساعات'} (${minutes} د)`;
  }
  if (minutes === 30) return '½ hr (30 min)';
  if (rem === 30) return `${hours}½ hr (${minutes} min)`;
  return `${hours} ${hours === 1 ? 'hr' : 'hrs'} (${minutes} min)`;
}

function countdownText(ms: number) {
  const totalSeconds = Math.floor(Math.abs(ms) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours ? `${hours}h ` : ''}${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

function ringClockText(ms: number) {
  const totalSeconds = Math.floor(Math.abs(ms) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}`;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function waNumber(value: string) {
  const raw = value.trim();
  let digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+')) return digits;
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) return `20${digits.slice(1)}`;
  return digits.length <= 11 ? `20${digits}` : digits;
}

export function KidsView({ user, data, lang, text, network, refresh, notify }: ViewProps) {
  const currency = data.bootstrap?.pricing?.currency || 'EGP';
  const pricing = data.bootstrap?.pricing || {};
  const graceMinutes = Number(pricing.overtimeGraceMinutes ?? 15);
  const [childName, setChildName] = useState('');
  const [childAge, setChildAge] = useState('');
  const [parentName, setParentName] = useState('');
  const [phone, setPhone] = useState('');
  const [duration, setDuration] = useState('60');
  const [siblings, setSiblings] = useState('0');
  const [siblingNames, setSiblingNames] = useState<string[]>([]);
  const [companions, setCompanions] = useState('1');
  const [notes, setNotes] = useState('');
  const [advance, setAdvance] = useState('0');
  const [method, setMethod] = useState('cash');
  const [customerId, setCustomerId] = useState('');
  const [membershipId, setMembershipId] = useState('');
  const [quote, setQuote] = useState<any>(null);
  const [quoteError, setQuoteError] = useState('');
  const [busy, setBusy] = useState(false);
  const [extendBy, setExtendBy] = useState<Record<string, string>>({});
  const [now, setNow] = useState(Date.now());
  const [search, setSearch] = useState('');
  const [sessionSearch, setSessionSearch] = useState('');
  const [onlyUrgent, setOnlyUrgent] = useState(false);
  const [selectedTicket, setSelectedTicket] = useState<any>(null);
  const [modalNotes, setModalNotes] = useState('');
  const [checkoutTarget, setCheckoutTarget] = useState<any>(null);
  const [refundTarget, setRefundTarget] = useState<any>(null);
  const [receiptTarget, setReceiptTarget] = useState<any>(null);
  const [lastReservedTicket, setLastReservedTicket] = useState<any>(null);
  const [receiptPaper, setReceiptPaper] = useState<ReceiptPaper>('roll');
  const [autoPrint, setAutoPrint] = useState(true);
  const [printPrefsReady, setPrintPrefsReady] = useState(false);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [customMessage, setCustomMessage] = useState<Record<string, string>>({});
  const timelineViewportRef = useRef<HTMLDivElement | null>(null);

  const customers = data.customers || [];
  const members = data.memberships?.memberships || [];
  const active = useMemo(() => (data.tickets || []).filter((ticket: any) => ticket.status === 'active'), [data.tickets]);

  const drawerTicket = useMemo(() => {
    if (!selectedTicket) return null;
    return (data.tickets || []).find((t: any) => t.id === selectedTicket.id) || selectedTicket;
  }, [data.tickets, selectedTicket]);

  const fmt = (minor: number) => formatMoney(minor, currency, lang);
  const priceReady = Boolean(data.bootstrap?.pricing);

  const openCafeOrdersCount = useMemo(() => {
    const activeOrderStates = new Set(['open', 'sent', 'preparing', 'ready', 'served']);
    const list = (data.orders || []).filter((o: any) => activeOrderStates.has(o.status));
    if (list.length > 0) return list.length;
    return Number(data.bootstrap?.dashboardSummary?.cafeOverview?.openOrders || 0);
  }, [data.bootstrap?.dashboardSummary?.cafeOverview?.openOrders, data.orders]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (drawerTicket) setModalNotes(String(drawerTicket.notes || ''));
  }, [drawerTicket?.id, drawerTicket?.notes]);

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
      setQuoteError('');
      return;
    }

    let current = true;
    setQuoteError('');
    const timer = window.setTimeout(() => {
      void api<any>('/api/public/kids/tickets/preview', {
        method: 'POST',
        body: JSON.stringify({
          durationMinutes,
          siblings: siblingCount,
          companionCount,
          ...(customerId ? { customerId } : {}),
          ...(membershipId ? { membershipId } : {}),
        }),
      })
        .then((result) => {
          if (current) setQuote(result.quote);
        })
        .catch((error: any) => {
          if (current) setQuoteError(error.message || (lang === 'ar' ? 'تعذر تحديث معاينة السعر.' : 'Could not update price preview.'));
        });
    }, 260);
    return () => { current = false; window.clearTimeout(timer); };
  }, [companions, customerId, duration, lang, membershipId, priceReady, siblings]);

  useEffect(() => {
    try {
      const savedPaper = window.localStorage.getItem('PLAYPAUSE_KIDS_RECEIPT_PAPER');
      if (savedPaper === 'roll' || savedPaper === 'roll58' || savedPaper === 'a4') setReceiptPaper(savedPaper);
      const savedAuto = window.localStorage.getItem('PLAYPAUSE_KIDS_AUTO_PRINT');
      if (savedAuto === 'false') setAutoPrint(false);
    } catch { /* storage unavailable */ }
    setPrintPrefsReady(true);
  }, []);

  useEffect(() => {
    if (!printPrefsReady) return;
    try {
      window.localStorage.setItem('PLAYPAUSE_KIDS_RECEIPT_PAPER', receiptPaper);
      window.localStorage.setItem('PLAYPAUSE_KIDS_AUTO_PRINT', String(autoPrint));
    } catch { /* storage unavailable */ }
  }, [printPrefsReady, receiptPaper, autoPrint]);

  const guardFinancialOnline = () => {
    if (network === 'offline') {
      notify(text('offline'), 'warning');
      return false;
    }
    return true;
  };

  const apiAction = async (fn: () => Promise<any>, success: string) => {
    setBusy(true);
    try {
      const result = await fn();
      notify(success, 'success');
      setQuote(null);
      await refresh();
      return result;
    } catch (error: any) {
      notify(error.message || 'The server did not confirm this operation.', 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const preview = async () => {
    setBusy(true);
    setQuoteError('');
    try {
      const result = await api<any>('/api/public/kids/tickets/preview', {
        method: 'POST',
        body: JSON.stringify({
          durationMinutes: Number(duration),
          siblings: Number(siblings),
          companionCount: Number(companions),
          ...(customerId ? { customerId } : {}),
          ...(membershipId ? { membershipId } : {}),
        }),
      });
      setQuote(result.quote);
    } catch (error: any) {
      setQuote(null);
      setQuoteError(error.message);
      notify(error.message, 'error');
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
      return notify(lang === 'ar' ? 'أدخل اسم كل شقيق أو أزل العدد غير المطلوب.' : 'Enter each sibling’s name or reduce sibling count.', 'error');
    }
    setBusy(true);
    try {
      const advanceMinor = moneyMinor(advance || '0', currency);
      const saved = await api<any>('/api/public/kids/tickets', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey() },
        body: JSON.stringify({
          childName,
          childAge: childAge === '' ? null : Number(childAge),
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
        const receiptTitle = `${lang === 'ar' ? 'تذكرة PLAYPAUSE' : 'PLAYPAUSE Ticket'} #${ticketNumber(reservedTicket)}`;
        setLastReservedTicket(reservedTicket);

        // Print immediately upon server confirmation — before background refresh — for instant U.POS receipt output.
        if (autoPrint) {
          const started = openReceiptPrint(kidsReceiptMarkup(reservedTicket, lang, paperToUse), receiptTitle, undefined, paperToUse);
          if (started) {
            notify(
              lang === 'ar'
                ? `تم حجز التذكرة #${ticketNumber(reservedTicket)} وإرسالها مباشرة للطباعة الحرارية.`
                : `Ticket #${ticketNumber(reservedTicket)} reserved and sent straight to the thermal printer.`,
              'success',
            );
          } else {
            setReceiptTarget(reservedTicket);
            notify(
              lang === 'ar'
                ? `تم حجز التذكرة #${ticketNumber(reservedTicket)}. اضغط طباعة لإصدار الإيصال.`
                : `Ticket #${ticketNumber(reservedTicket)} reserved. Click Print to issue the receipt.`,
              'info',
            );
          }
        } else {
          notify(
            lang === 'ar' ? `تم حفظ التذكرة #${ticketNumber(reservedTicket)} على الخادم.` : `Ticket #${ticketNumber(reservedTicket)} saved by the server.`,
            'success',
          );
        }

        setChildName('');
        setChildAge('');
        setParentName('');
        setPhone('');
        setSiblings('0');
        setSiblingNames([]);
        setNotes('');
        setAdvance('0');
        setQuote(null);
        void refresh();
      }
    } catch (error: any) {
      notify(error.message || (lang === 'ar' ? 'لم يؤكد الخادم حفظ التذكرة.' : 'The server did not confirm this operation.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveTicketNotes = async (ticket: any) => {
    setBusy(true);
    const body = { notes: modalNotes.trim() || null };
    try {
      const res = await api<any>(`/api/public/kids/tickets/${ticket.id}/notes`, {
        method: 'PATCH',
        headers: { 'Idempotency-Key': idempotencyKey() },
        body: JSON.stringify(body),
      });
      setSelectedTicket(res.ticket);
      notify(lang === 'ar' ? 'تم حفظ ملاحظات التذكرة.' : 'Ticket notes saved.', 'success');
      await refresh();
    } catch (error: any) {
      if (isOfflineTransportError(error)) {
        enqueueSafeOperation({
          kind: 'ticket_notes',
          endpoint: `/api/public/kids/tickets/${ticket.id}/notes`,
          method: 'PATCH',
          body,
          label: `Notes: ${ticket.childName}`,
        });
        setSelectedTicket({ ...ticket, notes: body.notes });
        notify(text('offlineQueueNotice'), 'warning');
      } else {
        notify(error.message || text('error'), 'error');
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
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey() },
          body: JSON.stringify({ paymentMethod: method }),
        }),
      lang === 'ar' ? 'تم إنهاء التذكرة وتسجيل الدفع.' : 'Ticket checked out and payment recorded.',
    );
    if (saved) {
      setCheckoutTarget(null);
      setSelectedTicket(null);
    }
  };

  const extend = async (ticket: any) => {
    if (!guardFinancialOnline()) return;
    const extraMinutes = Number(extendBy[ticket.id] || 30);
    if (!Number.isInteger(extraMinutes) || extraMinutes < 30 || extraMinutes > 1440 || extraMinutes % 30 !== 0) {
      return notify(lang === 'ar' ? 'اختر مدة تمديد بوحدات نصف ساعة.' : 'Choose a valid 30-minute extension increment.', 'error');
    }
    const res = await apiAction(
      () =>
        api(`/api/public/kids/tickets/${ticket.id}/extend`, {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey() },
          body: JSON.stringify({ extraMinutes }),
        }),
      lang === 'ar' ? 'تم تمديد وقت التذكرة.' : 'Ticket time extended.',
    );
    if (res?.ticket && selectedTicket?.id === ticket.id) setSelectedTicket(res.ticket);
  };

  const openRefund = (ticket: any) => {
    setRefundTarget(ticket);
    setRefundAmount(moneyMajorString(ticket.paidMinor, ticket.currency));
    setRefundReason('');
  };

  const refund = async (event: FormEvent) => {
    event.preventDefault();
    if (!refundTarget || !guardFinancialOnline()) return;
    if (refundReason.trim().length < 2) {
      return notify(lang === 'ar' ? 'يجب إدخال سبب واضح للاسترداد.' : 'A clear refund reason is required.', 'error');
    }
    let amountMinor: number;
    try { amountMinor = moneyMinor(refundAmount, refundTarget.currency); } catch (error: any) { return notify(error.message, 'error'); }
    const ticket = refundTarget;
    const saved = await apiAction(
      () =>
        api(`/api/public/kids/tickets/${ticket.id}/refund`, {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey() },
          body: JSON.stringify({ amountMinor, method, reason: refundReason }),
        }),
      lang === 'ar' ? 'تم حفظ الاسترداد وسجل المراجعة.' : 'Refund and audit record saved.',
    );
    if (saved) {
      setRefundTarget(null);
      setSelectedTicket(null);
    }
  };

  const setSiblingCount = (value: string) => {
    const count = Math.max(0, Math.min(20, Number(value) || 0));
    setSiblings(value);
    setSiblingNames((previous) => Array.from({ length: count }, (_, index) => previous[index] || ''));
    setQuote(null);
  };

  const adjustAge = (delta: number) => {
    const current = childAge === '' ? 0 : Math.max(0, Number(childAge) || 0);
    const next = Math.max(1, Math.min(18, current + delta));
    setChildAge(String(next));
  };

  const kidsStats = useMemo(
    () => computeKidsTodayStats(data.tickets || [], now, graceMinutes, KIDS_CAPACITY),
    [data.tickets, graceMinutes, now],
  );

  // Sort active sessions NEWEST FIRST; support ticket #, child, parent, phone & urgent-alerts toggle
  const matchingActive = useMemo(() => {
    return [...active]
      .filter((ticket: any) => {
        if (onlyUrgent) {
          const info = getTicketStatusInfo(ticket, now, graceMinutes);
          if (info.tone === 'safe') return false;
        }
        return matchesTicketSearch(ticket, sessionSearch);
      })
      .sort((a: any, b: any) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
  }, [active, graceMinutes, now, onlyUrgent, sessionSearch]);

  // Quick timeline strip: urgent / soonest-to-exit first
  const timelineSummaryTickets = useMemo(
    () => [...active].sort((a: any, b: any) => new Date(a.expectedEndAt).getTime() - new Date(b.expectedEndAt).getTime()),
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
    const target = Math.max(0, (timelineLayout.nowPercent / 100) * el.scrollWidth - el.clientWidth / 2);
    el.scrollTo({ left: target, behavior: 'smooth' });
  };

  useEffect(() => {
    const el = timelineViewportRef.current;
    if (!el) return;
    const target = Math.max(0, (timelineLayout.nowPercent / 100) * el.scrollWidth - el.clientWidth / 2);
    el.scrollLeft = target;
  }, [active.length]);

  const clockTime = (value: string | Date | number | null | undefined) => {
    if (value == null) return '—';
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime())
      ? '—'
      : date.toLocaleTimeString(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB-u-nu-latn', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  };

  const liveDigitalClock = useMemo(() => {
    const d = new Date(now);
    return d.toLocaleTimeString(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB-u-nu-latn', {
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
  }, [lang, now]);

  const statusTextFor = (ticket: any) => {
    const info = getTicketStatusInfo(ticket, now, graceMinutes);
    if (info.isExpired) {
      return info.isGrace
        ? `${lang === 'ar' ? 'مهلة سماح' : 'Grace'} · ${countdownText(info.graceLeftMs)}`
        : `${lang === 'ar' ? 'وقت إضافي' : 'Overtime'} · +${countdownText(info.overtimeMs)}`;
    }
    return countdownText(info.remainingMs);
  };

  const statusBadgeText = (info: ReturnType<typeof getTicketStatusInfo>) => {
    if (info.tone === 'expired') {
      return info.isOvertime
        ? (lang === 'ar' ? 'وقت إضافي' : 'Overtime')
        : (lang === 'ar' ? 'منتهية' : 'Expired');
    }
    if (info.tone === 'warning') return text('nearExpiry');
    return text('active');
  };

  const messageLink = (ticket: any, body: string) => `https://wa.me/${waNumber(ticket.parentPhone || '')}?text=${encodeURIComponent(body)}`;
  const guardianName = (ticket: any) => ticket.parentName || (lang === 'ar' ? 'ولي الأمر' : 'Guardian');
  const paperOptions = useMemo(() => receiptPaperOptions(lang), [lang]);

  const printTicket = (ticket: any, paperOverride?: ReceiptPaper) => {
    const paperToUse = paperOverride ?? receiptPaper;
    const markup = kidsReceiptMarkup(ticket, lang, paperToUse);
    const title = `${lang === 'ar' ? 'تذكرة PLAYPAUSE' : 'PLAYPAUSE Ticket'} #${ticketNumber(ticket)}`;
    if (!openReceiptPrint(markup, title, undefined, paperToUse)) {
      notify(lang === 'ar' ? 'تعذر بدء الطباعة.' : 'Could not start ticket printing.', 'warning');
    }
  };

  const recent = useMemo(
    () => (data.tickets || [])
      .filter((ticket: any) => ticket.status !== 'active')
      .sort((a: any, b: any) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()),
    [data.tickets],
  );

  const matchingRecent = useMemo(() => {
    return recent
      .filter((ticket: any) => matchesTicketSearch(ticket, search))
      .slice(0, 100);
  }, [recent, search]);

  const previewExitIso = useMemo(() => {
    const mins = Number(duration || 60);
    return new Date(now + mins * 60_000).toISOString();
  }, [duration, now]);

  useEffect(() => {
    if (!drawerTicket || checkoutTarget || refundTarget || receiptTarget) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setSelectedTicket(null); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [checkoutTarget, drawerTicket, receiptTarget, refundTarget]);

  const drawerInfo = drawerTicket ? getTicketStatusInfo(drawerTicket, now, graceMinutes) : null;
  const drawerDueMinor = drawerTicket ? Math.max(0, Number(drawerTicket.totalMinor || 0) - Number(drawerTicket.paidMinor || 0)) : 0;
  const ringRadius = 31;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = drawerInfo ? ringCircumference * (1 - drawerInfo.remainingPercent / 100) : ringCircumference;
  const ringColor = drawerInfo?.tone === 'expired' ? '#dc4a3d' : drawerInfo?.tone === 'warning' ? '#f59e0b' : '#159a69';

  return (
    <div className="kids-pos-shell">
      {/* Top POS Command Bar */}
      <header className="pos-top-command-bar">
        <div className="pos-brand-lockup">
          <img src={brandAssets.logoSymbol} alt="PLAYPAUSE" />
          <div>
            <h1>PLAYPAUSE · {text('kids')}</h1>
            <small>
              {kidsStats.activeCount} {text('active')} · {kidsStats.insideChildren}/{kidsStats.capacity} ({kidsStats.occupancyPct}%) · {text('activeOrdersCount')}: {openCafeOrdersCount}
            </small>
          </div>
        </div>

        <div className="pos-status-pills">
          <span className="pos-counter-pill navy">
            <Users size={14} />{kidsStats.capacity} {lang === 'ar' ? 'السعة' : 'Capacity'}
          </span>
          <span className="pos-counter-pill red">
            <Baby size={14} />{kidsStats.activeCount} {text('active')}
          </span>
          <span className="pos-counter-pill green">
            <CheckCircle2 size={14} />{Math.max(0, kidsStats.capacity - kidsStats.insideChildren)} {text('available')}
          </span>
          {kidsStats.urgentCount > 0 && (
            <button
              type="button"
              className="pos-counter-pill amber"
              style={{ cursor: 'pointer' }}
              onClick={() => setOnlyUrgent((prev) => !prev)}
            >
              <AlertTriangle size={14} />{kidsStats.urgentCount} {text('urgentAlerts')}
            </button>
          )}
        </div>

        <div className="pos-top-right">
          <label className="pos-search-pill">
            <Search size={16} />
            <input
              value={sessionSearch}
              onChange={(event) => setSessionSearch(event.target.value)}
              placeholder={lang === 'ar' ? 'ابحث عن طفل، تذكرة، أو هاتف…' : 'Search child, ticket #, or phone…'}
              maxLength={191}
            />
            {sessionSearch && (
              <button type="button" className="icon-button" aria-label={text('close')} onClick={() => setSessionSearch('')}>
                <X size={13} />
              </button>
            )}
          </label>
          <span className="pos-cashier-tag">
            <span>{text('staff')}:</span>
            <b>{user.username || user.name}</b>
          </span>
          <span className="pos-live-clock" aria-label="Clock">{liveDigitalClock}</span>
          <Button kind="quiet" onClick={() => void refresh()} aria-label={text('refresh')}>
            <RefreshCw size={15} />
          </Button>
        </div>
      </header>

      {!data.bootstrap?.pricing && (
        <Alert kind="warning">
          {lang === 'ar' ? 'يجب على المدير إعداد السعر الأول قبل استقبال التذاكر.' : 'A manager must configure pricing intervals before selling tickets.'}
        </Alert>
      )}

      {/* Split Workspace: Registration Card | Current Sessions + Timeline */}
      <div className="kids-pos-split">
        {/* Left/Start: Ticket Registration Card */}
        <section className="kids-reg-card">
          <SectionTitle extra={<Badge kind="info">#{active.length + 1}</Badge>}>
            <Ticket size={17} />{text('newTicket')}
          </SectionTitle>

          {/* Live Booking Summary Banner */}
          <div className="kids-reg-summary">
            <div className="kids-reg-summary-head">
              <Badge kind="info">{durationLabel(Number(duration || 60), lang)} · {text(method)}</Badge>
              <strong style={{ fontSize: '.9rem' }}>
                {childName.trim() || (lang === 'ar' ? 'زائر جديد' : 'New Guest')}
                {childAge ? ` · ${childAge} ${lang === 'ar' ? 'سنة' : 'yrs'}` : ''}
              </strong>
            </div>
            <div className="kids-reg-summary-rows">
              <span>
                {lang === 'ar' ? 'الدخول ← الخروج' : 'Entry → Exit'}: {clockTime(now)} → {clockTime(previewExitIso)}
                {Number(siblings) > 0 ? ` · +${siblings} ${text('siblings')}` : ''}
              </span>
              <strong>{quote ? fmt(quote.totalMinor) : '—'}</strong>
            </div>
          </div>

          <form className="form-grid" onSubmit={createTicket}>
            <Field label={text('child')}>
              <Input value={childName} onChange={(event) => setChildName(event.target.value)} required maxLength={191} autoComplete="off" />
            </Field>
            <Field label={lang === 'ar' ? 'العمر (اختياري)' : 'Age (optional)'}>
              <div className="kids-age-stepper">
                <button type="button" aria-label="Decrease age" onClick={() => adjustAge(-1)}>−</button>
                <input
                  type="number"
                  min="0"
                  max="120"
                  step="1"
                  inputMode="numeric"
                  placeholder="—"
                  value={childAge}
                  onChange={(event) => setChildAge(event.target.value)}
                />
                <button type="button" aria-label="Increase age" onClick={() => adjustAge(1)}>+</button>
              </div>
            </Field>
            <Field label={text('parent')}>
              <Input value={parentName} onChange={(event) => setParentName(event.target.value)} maxLength={191} autoComplete="name" />
            </Field>
            <Field label={text('phone')}>
              <Input value={phone} onChange={(event) => setPhone(event.target.value)} type="tel" maxLength={40} autoComplete="tel" />
            </Field>
            <Field label={text('customer')}>
              <Select value={customerId} onChange={(event) => { setCustomerId(event.target.value); setMembershipId(''); }}>
                <option value="">{lang === 'ar' ? 'بدون ربط بملف عميل' : 'No customer linked'}</option>
                {customers.map((customer: any) => (
                  <option key={customer.id} value={customer.id}>{customer.name}{customer.phone ? ` · ${customer.phone}` : ''}</option>
                ))}
              </Select>
            </Field>
            {data.memberships?.enabled && (
              <Field label={text('membership')}>
                <Select value={membershipId} onChange={(event) => setMembershipId(event.target.value)}>
                  <option value="">{lang === 'ar' ? 'بدون عضوية' : 'No membership'}</option>
                  {members
                    .filter((member: any) => member.status === 'active' && (!customerId || member.customerId === customerId))
                    .map((member: any) => (
                      <option key={member.id} value={member.id}>
                        {member.childName || member.customerName} · {member.planName}{member.memberCode ? ` (${member.memberCode})` : ''}
                      </option>
                    ))}
                </Select>
              </Field>
            )}
            <Field label={text('duration')}>
              <Select value={duration} onChange={(event) => { setDuration(event.target.value); setQuote(null); }} required>
                {durationOptions.map((minutes) => (
                  <option key={minutes} value={minutes}>{durationLabel(minutes, lang)}</option>
                ))}
              </Select>
            </Field>
            <Field label={text('siblings')}>
              <Input type="number" min="0" max="20" step="1" value={siblings} onChange={(event) => setSiblingCount(event.target.value)} />
            </Field>
            <Field label={lang === 'ar' ? 'عدد المرافقين' : 'Companion count'}>
              <Input type="number" min="0" max="20" step="1" value={companions} onChange={(event) => { setCompanions(event.target.value); setQuote(null); }} />
            </Field>
            {siblingNames.map((name, index) => (
              <Field key={index} label={`${lang === 'ar' ? 'اسم الشقيق' : 'Sibling'} ${index + 1}`}>
                <Input
                  value={name}
                  onChange={(event) => setSiblingNames((previous) => previous.map((old, item) => (item === index ? event.target.value : old)))}
                  maxLength={191}
                  required
                />
              </Field>
            ))}
            <Field label={text('advance')}>
              <Input type="number" min="0" step="0.01" inputMode="decimal" value={advance} onChange={(event) => setAdvance(event.target.value)} />
            </Field>
            <Field label={text('paymentMethod')}>
              <Select value={method} onChange={(event) => setMethod(event.target.value)}>
                {methods.map((value) => <option key={value} value={value}>{text(value)}</option>)}
              </Select>
            </Field>
            <div style={{ gridColumn: '1 / -1' }}>
              <Field label={text('notes')} className="field">
                <Input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={1000} placeholder={lang === 'ar' ? 'ملاحظات خاصة بالطفل أو السوار…' : 'Notes about child or wristband…'} />
              </Field>
            </div>

            <div className="thermal-print-bar" style={{ gridColumn: '1 / -1' }}>
              <label className="thermal-toggle">
                <input type="checkbox" checked={autoPrint} onChange={(e) => setAutoPrint(e.target.checked)} />
                <Printer size={15} />
                <span>{lang === 'ar' ? 'طباعة الإيصال تلقائياً فور الحجز' : 'Auto-print receipt on reserve'}</span>
              </label>
              <Select
                aria-label={lang === 'ar' ? 'مقاس الطابعة' : 'Printer paper size'}
                value={receiptPaper}
                onChange={(event) => setReceiptPaper(event.target.value as ReceiptPaper)}
              >
                {paperOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </Select>
            </div>

            <div style={{ gridColumn: '1 / -1', display: 'grid', gap: 8 }}>
              <Button kind="primary" type="submit" className="kids-submit-cta" loading={busy} disabled={!data.bootstrap?.pricing || network === 'offline'}>
                {autoPrint ? <Printer size={16} /> : <Ticket size={16} />}
                {autoPrint ? (lang === 'ar' ? 'تسجيل وطباعة التذكرة الآن' : 'Reserve & Print Ticket') : text('newTicket')}
              </Button>
              <Button kind="quiet" type="button" onClick={() => void preview()} loading={busy}>
                <Sparkles size={14} />{text('previewPrice')}
              </Button>
            </div>
          </form>

          {lastReservedTicket && (
            <div className="last-ticket-print-strip" role="status">
              <span><strong>#{ticketNumber(lastReservedTicket)}</strong> · {lastReservedTicket.childName}</span>
              <div className="inline-actions">
                <Button kind="secondary" type="button" onClick={() => printTicket(lastReservedTicket)}>
                  <Printer size={14} />{lang === 'ar' ? 'إعادة طباعة' : 'Reprint'}
                </Button>
                <Button kind="quiet" type="button" onClick={() => setReceiptTarget(lastReservedTicket)}>
                  {lang === 'ar' ? 'معاينة' : 'Preview'}
                </Button>
                <button type="button" className="icon-button" aria-label={text('close')} onClick={() => setLastReservedTicket(null)}>
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          {quoteError && <Alert kind="error">{quoteError}</Alert>}
          {quote && (
            <div className="quote-panel">
              <div><span>{text('quote')}</span><strong>{fmt(quote.totalMinor)}</strong></div>
              <p>
                {lang === 'ar'
                  ? `الأساسي ${fmt(quote.baseMinor)} · الخصم ${fmt(quote.discountMinor)}${quote.vatEnabled ? ` · الضريبة (${quote.vatPercent}%) ${fmt(quote.vatMinor || 0)}` : ''} · الأطفال ${quote.headCount}`
                  : `Base ${fmt(quote.baseMinor)} · Discount ${fmt(quote.discountMinor)}${quote.vatEnabled ? ` · VAT (${quote.vatPercent}%) ${fmt(quote.vatMinor || 0)}` : ''} · ${quote.headCount} child(ren)`}
              </p>
            </div>
          )}

          <details className="ticket-preview-stub">
            <summary style={{ cursor: 'pointer', fontWeight: 750, fontSize: '.82rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>{lang === 'ar' ? 'معاينة التذكرة الرسمية' : 'Official ticket preview'}</span>
              <span className="ticket-stub-num">#{active.length + 1}</span>
            </summary>
            <div className="ticket-stub-rows" style={{ marginTop: 10 }}>
              <div><span>{lang === 'ar' ? 'اسم الطفل:' : 'Child:'}</span><strong>{childName || '—'}</strong></div>
              <div><span>{lang === 'ar' ? 'عدد الأطفال:' : 'Count:'}</span><strong>{1 + (Number(siblings) || 0)}</strong></div>
              <div><span>{lang === 'ar' ? 'ولي الأمر:' : 'Guardian:'}</span><strong>{parentName || '—'}</strong></div>
              <div><span>{lang === 'ar' ? 'الهاتف:' : 'Phone:'}</span><strong>{phone || '—'}</strong></div>
              <div><span>{lang === 'ar' ? 'الدخول:' : 'Entry:'}</span><strong>{clockTime(now)}</strong></div>
              <div><span>{lang === 'ar' ? 'الخروج:' : 'Exit:'}</span><strong>{clockTime(previewExitIso)}</strong></div>
            </div>
            {notes.trim() && (
              <div className="subtle-note" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                <StickyNote size={13} />{notes}
              </div>
            )}
          </details>
        </section>

        {/* Right/End: Current Sessions Live List + Interactive Chronological Timeline */}
        <div className="kids-monitor-stack">
          <section className="kids-sessions-card">
            <SectionTitle
              extra={
                <div className="inline-actions">
                  {onlyUrgent && (
                    <Button kind="secondary" onClick={() => setOnlyUrgent(false)}>
                      <X size={13} />{text('urgentAlerts')}
                    </Button>
                  )}
                  <Badge kind="success">{matchingActive.length} · Live</Badge>
                </div>
              }
            >
              <Users size={17} />{text('currentSessions')}
            </SectionTitle>

            {matchingActive.length === 0 ? (
              <EmptyState
                title={active.length ? (lang === 'ar' ? 'لا توجد جلسات مطابقة' : 'No matching sessions') : (lang === 'ar' ? 'لا توجد جلسات حالية' : 'No current sessions')}
              />
            ) : (
              <div className="kids-session-cards">
                {matchingActive.map((ticket: any) => {
                  const info = getTicketStatusInfo(ticket, now, graceMinutes);
                  const phoneNumber = String(ticket.parentPhone || '');
                  const number = ticketNumber(ticket);
                  const collectionMessage = lang === 'ar'
                    ? `مرحباً ${guardianName(ticket)}، نرجو الحضور لاستلام ${ticket.childName} من PLAYPAUSE.`
                    : `Hello ${guardianName(ticket)}, please come to collect ${ticket.childName} from PLAYPAUSE.`;
                  const statusToneBadge = info.tone === 'safe' ? 'success' : info.tone === 'warning' ? 'warning' : 'danger';
                  const initial = String(ticket.childName || '?').trim().slice(0, 1).toUpperCase();

                  return (
                    <div key={ticket.id} className={`kids-session-row tone-${info.tone}`}>
                      <button type="button" className="kids-child-cell" onClick={() => setSelectedTicket(ticket)}>
                        <span className="kids-child-avatar">{initial}</span>
                        <span className="kids-child-meta">
                          <b>{ticket.childName}</b>
                          <small>
                            #{number}
                            {Number(ticket.siblings || 0) > 0 ? ` · +${ticket.siblings}` : ''}
                            {ticket.childAge != null ? ` · ${ticket.childAge}${lang === 'ar' ? 'س' : 'y'}` : ''}
                          </small>
                        </span>
                      </button>

                      <span className="kids-row-phone">{phoneNumber || '—'}</span>
                      <span className="kids-row-guardian">{guardianName(ticket)}</span>
                      <span className="kids-row-countdown">{statusTextFor(ticket)}</span>

                      <Badge kind={statusToneBadge}>{statusBadgeText(info)}</Badge>

                      <div className="kids-row-actions">
                        {phoneNumber && (
                          <a className="kids-icon-action" href={`tel:${phoneNumber}`} title={lang === 'ar' ? 'اتصال' : 'Call'} aria-label={`Call ${ticket.childName}`}>
                            <Phone size={14} />
                          </a>
                        )}
                        {phoneNumber && (
                          <a
                            className="kids-icon-action wa"
                            href={messageLink(ticket, collectionMessage)}
                            target="_blank"
                            rel="noreferrer"
                            title="WhatsApp"
                            aria-label={`WhatsApp ${ticket.childName}`}
                          >
                            <MessageCircle size={14} />
                          </a>
                        )}
                        <button
                          type="button"
                          className="kids-icon-action"
                          title={text('ticketDetails')}
                          aria-label={`Details ${ticket.childName}`}
                          onClick={() => setSelectedTicket(ticket)}
                        >
                          <MoreHorizontal size={15} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Kids Area Interactive Timeline */}
          <section className="kids-timeline-card">
            <SectionTitle
              extra={
                <div className="inline-actions">
                  <span className="subtle-note" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {clockTime(timelineLayout.windowStartMs)} — {clockTime(timelineLayout.windowEndMs)}
                  </span>
                  <Button kind="quiet" onClick={jumpTimelineToNow}>
                    <Clock3 size={14} />{text('jumpToNow')}
                  </Button>
                </div>
              }
            >
              <CalendarClock size={17} />{text('kidsTimeline')}
            </SectionTitle>

            {/* Avatar Summary Strip */}
            {timelineSummaryTickets.length > 0 && (
              <div className="kids-timeline-strip">
                {timelineSummaryTickets.map((ticket: any) => {
                  const info = getTicketStatusInfo(ticket, now, graceMinutes);
                  const initial = String(ticket.childName || '?').trim().slice(0, 1).toUpperCase();
                  const statusToneBadge = info.tone === 'safe' ? 'success' : info.tone === 'warning' ? 'warning' : 'danger';
                  return (
                    <button
                      type="button"
                      key={ticket.id}
                      className={`kids-timeline-mini-card tone-${info.tone}`}
                      onClick={() => setSelectedTicket(ticket)}
                    >
                      <span className="kids-child-avatar" style={{ width: 42, height: 42 }}>{initial}</span>
                      <b>{ticket.childName}</b>
                      <small>{info.isExpired ? `+${Math.ceil(Math.abs(info.remainingMs) / 60_000)}m` : `${Math.ceil(info.remainingMs / 60_000)}m`}</small>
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
                      className={`kids-timeline-tick${tick.major ? ' major' : ''}`}
                      style={{ left: `${tick.percent}%` }}
                    >
                      {clockTime(tick.timeMs)}
                    </span>
                  ))}
                </div>

                <div className="kids-timeline-now-line" style={{ left: `${timelineLayout.nowPercent}%` }}>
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
                            style={{ left: `${block.leftPercent}%`, width: `${block.widthPercent}%` }}
                            onClick={() => setSelectedTicket(block.ticket)}
                            title={`${block.ticket.childName} #${ticketNumber(block.ticket)} (${clockTime(block.startMs)} → ${clockTime(block.endMs)})`}
                          >
                            <span className="block-name">#{ticketNumber(block.ticket)} {block.ticket.childName}</span>
                            <span className="block-time">{clockTime(block.startMs)}→{clockTime(block.endMs)}</span>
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
          <span className="kids-bottom-kpi-icon"><Baby size={18} /></span>
          <div>
            <small>{lang === 'ar' ? 'الإشغال المباشر' : 'Live Occupancy'}</small>
            <strong>{kidsStats.insideChildren}/{kidsStats.capacity} ({kidsStats.occupancyPct}%)</strong>
          </div>
        </div>
        <div className="kids-bottom-kpi">
          <span className="kids-bottom-kpi-icon" style={{ color: '#159a69' }}><CheckCircle2 size={18} /></span>
          <div>
            <small>{text('completedToday')}</small>
            <strong>{kidsStats.completedTodayCount} {lang === 'ar' ? 'جلسات' : 'sessions'}</strong>
          </div>
        </div>
        <div className="kids-bottom-kpi">
          <span className="kids-bottom-kpi-icon" style={{ color: '#0d9466' }}><TrendingUp size={18} /></span>
          <div>
            <small>{lang === 'ar' ? 'مبيعات الأطفال اليوم' : "Today's Kids Sales"}</small>
            <strong>{fmt(kidsStats.todaySalesMinor)}</strong>
          </div>
        </div>
        <button
          type="button"
          className="kids-bottom-kpi clickable"
          style={{ textAlign: 'start' }}
          onClick={() => setOnlyUrgent((prev) => !prev)}
        >
          <span className="kids-bottom-kpi-icon" style={{ color: kidsStats.urgentCount ? '#dc4a3d' : '#ea7a1a' }}>
            <AlertTriangle size={18} />
          </span>
          <div>
            <small>{text('urgentAlerts')}</small>
            <strong>
              {kidsStats.urgentCount} ({kidsStats.expiredCount} {text('expired')} · {kidsStats.approachingCount} {text('nearExpiry')})
            </strong>
          </div>
        </button>
      </section>

      {/* Historical Tickets */}
      <Card className="compact-table">
        <SectionTitle>{lang === 'ar' ? 'السجلات السابقة' : 'Historical Tickets'}</SectionTitle>
        <Field label={lang === 'ar' ? 'بحث في السجلات السابقة بالاسم أو الهاتف أو رقم التذكرة' : 'Search history by child, guardian, phone or ticket number'}>
          <Input value={search} onChange={(event) => setSearch(event.target.value)} maxLength={191} />
        </Field>
        {matchingRecent.length === 0 ? (
          <EmptyState title={text('noData')} />
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <th>{text('ticketCode')}</th>
                <th>{text('child')}</th>
                <th>{text('status')}</th>
                <th>{text('total')}</th>
                <th>{lang === 'ar' ? 'ولي الأمر / الهاتف' : 'Guardian / Phone'}</th>
                <th>{lang === 'ar' ? 'تاريخ البداية' : 'Started'}</th>
                <th>{lang === 'ar' ? 'الإيصال' : 'Receipt'}</th>
              </tr>
            </thead>
            <tbody>
              {matchingRecent.map((ticket: any) => (
                <tr key={ticket.id}>
                  <td>#{ticketNumber(ticket)}</td>
                  <td>{ticket.childName}{ticket.siblingNames?.length ? ` (+${ticket.siblingNames.length})` : ''}</td>
                  <td><Badge kind={ticket.status === 'checked_out' ? 'success' : 'neutral'}>{ticket.status}</Badge></td>
                  <td>{formatMoney(ticket.totalMinor, ticket.currency, lang)}</td>
                  <td>{ticket.parentName || '—'} {ticket.parentPhone ? `· ${ticket.parentPhone}` : ''}</td>
                  <td>{formatDate(ticket.startedAt, lang)}</td>
                  <td><Button kind="quiet" onClick={() => setReceiptTarget(ticket)}><Printer size={15} /></Button></td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>

      {/* Ticket Details Slide-Over Drawer */}
      {drawerTicket && drawerInfo && (
        <div
          className="ticket-drawer-backdrop"
          role="presentation"
          onClick={(event) => { if (event.target === event.currentTarget) setSelectedTicket(null); }}
        >
          <aside className="ticket-drawer" role="dialog" aria-modal="true" aria-labelledby="ticket-drawer-title">
            <header className="ticket-drawer-header">
              <h2 id="ticket-drawer-title">
                <Ticket size={18} />
                {text('ticketDetails')} · #{ticketNumber(drawerTicket)}
              </h2>
              <button type="button" className="icon-button" aria-label={text('close')} onClick={() => setSelectedTicket(null)}>
                <X size={18} />
              </button>
            </header>

            {/* Hero + Circular Progress Ring */}
            <div className="ticket-drawer-hero">
              <div className="ticket-drawer-child">
                <span className="ticket-drawer-child-avatar">
                  {String(drawerTicket.childName || '?').trim().slice(0, 1).toUpperCase()}
                </span>
                <div style={{ minWidth: 0 }}>
                  <strong>{drawerTicket.childName}</strong>
                  <small>{drawerTicket.parentPhone || guardianName(drawerTicket)}</small>
                  {drawerTicket.siblingNames?.length > 0 && (
                    <span className="subtle-note" style={{ display: 'block', fontSize: '.74rem' }}>
                      {text('siblings')}: {drawerTicket.siblingNames.join('، ')}
                    </span>
                  )}
                </div>
              </div>

              <div className="drawer-countdown-box">
                <div className="drawer-ring-wrap">
                  <svg viewBox="0 0 76 76" aria-hidden="true">
                    <circle cx="38" cy="38" r={ringRadius} fill="none" stroke="rgba(148,163,184,0.22)" strokeWidth="6" />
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
                    <small>{text('timeLeft')}</small>
                  </span>
                </div>
                <Badge kind={drawerInfo.tone === 'safe' ? 'success' : drawerInfo.tone === 'warning' ? 'warning' : 'danger'}>
                  {statusBadgeText(drawerInfo)}
                </Badge>
              </div>
            </div>

            {/* Structured Detail Rows */}
            <div className="ticket-drawer-specs">
              <div className="ticket-drawer-spec-row">
                <span><Clock3 size={15} />{text('checkIn')}</span>
                <strong>{formatDate(drawerTicket.startedAt, lang)}</strong>
              </div>
              <div className="ticket-drawer-spec-row">
                <span><CalendarClock size={15} />{text('bookedFor')}</span>
                <strong>{durationLabel(Number(drawerTicket.durationMinutes), lang)}</strong>
              </div>
              <div className="ticket-drawer-spec-row">
                <span><Hourglass size={15} />{text('timeRemaining')}</span>
                <strong>{statusTextFor(drawerTicket)}</strong>
              </div>
              <div className="ticket-drawer-spec-row">
                <span><AlertTriangle size={15} />{text('overtimeLabel')}</span>
                <strong>
                  {drawerInfo.overtimeMs > 0
                    ? `+${countdownText(drawerInfo.overtimeMs)}`
                    : drawerInfo.isGrace
                      ? `${lang === 'ar' ? 'سماح' : 'Grace'} (${countdownText(drawerInfo.graceLeftMs)})`
                      : '+0 min'}
                </strong>
              </div>
              <div className="ticket-drawer-spec-row">
                <span><CreditCard size={15} />{text('balanceLabel')}</span>
                <strong>{fmt(drawerDueMinor)} ({text('paid')}: {fmt(drawerTicket.paidMinor)})</strong>
              </div>
            </div>

            {/* Editable Notes */}
            <div style={{ display: 'grid', gap: 6 }}>
              <Field label={lang === 'ar' ? 'ملاحظات التذكرة (سوار / تنبيه خاص)' : 'Ticket notes (wristband / special care)'}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Input
                    value={modalNotes}
                    onChange={(e) => setModalNotes(e.target.value)}
                    maxLength={1000}
                    placeholder={lang === 'ar' ? 'أضف ملاحظة للطفل أو ولي الأمر…' : 'Add a note…'}
                  />
                  <Button kind="secondary" loading={busy} onClick={() => void saveTicketNotes(drawerTicket)}>
                    <Save size={14} />{text('save')}
                  </Button>
                </div>
              </Field>
            </div>

            {/* Extend Time Control */}
            <div className="extend-control" style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8 }}>
              <Select
                aria-label={text('extend')}
                value={extendBy[drawerTicket.id] || '30'}
                onChange={(event) => setExtendBy((previous) => ({ ...previous, [drawerTicket.id]: event.target.value }))}
              >
                {extensionUnits.map((mins) => (
                  <option key={mins} value={String(mins)}>{durationLabel(mins, lang)}</option>
                ))}
              </Select>
              <Button kind="secondary" disabled={busy} onClick={() => void extend(drawerTicket)}>
                <Plus size={14} />{text('extend')}
              </Button>
            </div>

            {/* Communication & Preview Actions */}
            <div className="ticket-drawer-action-grid">
              {drawerTicket.parentPhone && (
                <a className="ticket-contact-action" href={`tel:${drawerTicket.parentPhone}`}>
                  <Phone size={15} />{lang === 'ar' ? 'اتصال' : 'Call'}
                </a>
              )}
              {drawerTicket.parentPhone && (
                <a
                  className="ticket-contact-action whatsapp-action"
                  href={messageLink(
                    drawerTicket,
                    lang === 'ar'
                      ? `مرحباً ${guardianName(drawerTicket)}، نرجو الحضور لاستلام ${drawerTicket.childName} من PLAYPAUSE.`
                      : `Hello ${guardianName(drawerTicket)}, please come to collect ${drawerTicket.childName} from PLAYPAUSE.`,
                  )}
                  target="_blank"
                  rel="noreferrer"
                >
                  <MessageCircle size={15} />{lang === 'ar' ? 'طلب الاستلام' : 'Pickup WA'}
                </a>
              )}
              {drawerTicket.parentPhone && (
                <a
                  className="ticket-contact-action whatsapp-action"
                  href={messageLink(
                    drawerTicket,
                    lang === 'ar'
                      ? `مرحباً ${guardianName(drawerTicket)}، يتبقى لـ ${drawerTicket.childName} ${statusTextFor(drawerTicket)} في PLAYPAUSE.`
                      : `Hello ${guardianName(drawerTicket)}, ${drawerTicket.childName} has ${statusTextFor(drawerTicket)} remaining at PLAYPAUSE.`,
                  )}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Clock3 size={15} />{lang === 'ar' ? 'الوقت المتبقي' : 'Remaining WA'}
                </a>
              )}
              <Button kind="quiet" disabled={busy} onClick={() => setReceiptTarget(drawerTicket)}>
                <Ticket size={15} />{lang === 'ar' ? 'معاينة التذكرة' : 'Preview Ticket'}
              </Button>
            </div>

            {drawerTicket.parentPhone && (
              <details className="ticket-custom-message">
                <summary>{lang === 'ar' ? 'رسالة مخصصة (واتساب)' : 'Custom WhatsApp Message'}</summary>
                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  <Input
                    value={customMessage[drawerTicket.id] || ''}
                    onChange={(event) => setCustomMessage((previous) => ({ ...previous, [drawerTicket.id]: event.target.value }))}
                    maxLength={500}
                    placeholder={lang === 'ar' ? 'اكتب رسالتك لولي الأمر…' : 'Type a custom message…'}
                  />
                  <a
                    className="ticket-contact-action whatsapp-action"
                    href={messageLink(drawerTicket, customMessage[drawerTicket.id] || '')}
                    target="_blank"
                    rel="noreferrer"
                    aria-disabled={!(customMessage[drawerTicket.id] || '').trim()}
                    onClick={(event) => { if (!(customMessage[drawerTicket.id] || '').trim()) event.preventDefault(); }}
                  >
                    {lang === 'ar' ? 'إرسال' : 'Send'}
                  </a>
                </div>
              </details>
            )}

            {/* Primary Footer Actions: Instant Print | Refund | Check Out */}
            <footer className="ticket-drawer-footer-ctas">
              <Button kind="primary" disabled={busy} onClick={() => printTicket(drawerTicket)}>
                <Printer size={15} />{lang === 'ar' ? 'طباعة' : 'Print'}
              </Button>
              {user.role === 'management' && drawerTicket.paidMinor > 0 ? (
                <Button kind="danger" disabled={busy} onClick={() => openRefund(drawerTicket)}>
                  {text('refund')}
                </Button>
              ) : (
                <span />
              )}
              <Button kind="success" disabled={busy} onClick={() => setCheckoutTarget(drawerTicket)}>
                <CheckCircle2 size={15} />{text('checkout')}
              </Button>
            </footer>
          </aside>
        </div>
      )}

      {/* Checkout Modal */}
      {checkoutTarget && (
        <div className="modal-backdrop" role="presentation">
          <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="kids-checkout-title">
            <SectionTitle>{lang === 'ar' ? 'تأكيد إنهاء التذكرة' : 'Confirm Ticket Checkout'}</SectionTitle>
            <h2 id="kids-checkout-title">{checkoutTarget.childName} · #{ticketNumber(checkoutTarget)}</h2>
            <p>{text('due')}: <strong>{fmt(Math.max(0, checkoutTarget.totalMinor - checkoutTarget.paidMinor))}</strong></p>
            <Field label={text('paymentMethod')}>
              <Select value={method} onChange={(event) => setMethod(event.target.value)}>
                {methods.map((value) => <option key={value} value={value}>{text(value)}</option>)}
              </Select>
            </Field>
            <div className="form-actions">
              <Button kind="secondary" type="button" onClick={() => setCheckoutTarget(null)}>{text('cancel')}</Button>
              <Button kind="success" loading={busy} onClick={() => void checkout()}>{text('checkout')}</Button>
            </div>
          </section>
        </div>
      )}

      {/* Refund Modal */}
      {refundTarget && (
        <div className="modal-backdrop" role="presentation">
          <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="kids-refund-title">
            <SectionTitle>{text('refund')}</SectionTitle>
            <h2 id="kids-refund-title">{refundTarget.childName} · #{ticketNumber(refundTarget)}</h2>
            <form className="stack" onSubmit={(event) => void refund(event)}>
              <Field label={lang === 'ar' ? 'قيمة الاسترداد' : 'Refund amount'}>
                <Input type="number" min="0.01" max={moneyMajorString(refundTarget.paidMinor, refundTarget.currency)} step="0.01" value={refundAmount} onChange={(event) => setRefundAmount(event.target.value)} required />
              </Field>
              <Field label={text('reason')}><Input value={refundReason} onChange={(event) => setRefundReason(event.target.value)} maxLength={500} required /></Field>
              <Field label={text('paymentMethod')}>
                <Select value={method} onChange={(event) => setMethod(event.target.value)}>
                  {methods.map((value) => <option key={value} value={value}>{text(value)}</option>)}
                </Select>
              </Field>
              <div className="form-actions">
                <Button type="button" kind="secondary" onClick={() => setRefundTarget(null)}>{text('cancel')}</Button>
                <Button type="submit" kind="danger" loading={busy}>{text('refund')}</Button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* Receipt Preview Modal */}
      {receiptTarget && (
        <div className="modal-backdrop" role="presentation">
          <section className="modal-card receipt-modal" role="dialog" aria-modal="true" aria-labelledby="kids-receipt-title">
            <SectionTitle>{lang === 'ar' ? 'معاينة تذكرة منطقة الأطفال' : 'Kids Area Ticket Preview'}</SectionTitle>
            <h2 id="kids-receipt-title">#{ticketNumber(receiptTarget)} · {receiptTarget.childName}</h2>
            <Field label={lang === 'ar' ? 'مقاس الورق (الأولوية للحراري U.POS)' : 'Paper size (U.POS thermal first)'}>
              <Select value={receiptPaper} onChange={(event) => setReceiptPaper(event.target.value as ReceiptPaper)}>
                {paperOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </Select>
            </Field>
            <div className="receipt-preview-stage" dangerouslySetInnerHTML={{ __html: kidsReceiptMarkup(receiptTarget, lang, receiptPaper) }} />
            <div className="form-actions">
              <Button kind="secondary" onClick={() => setReceiptTarget(null)}>{text('close')}</Button>
              <Button onClick={() => printTicket(receiptTarget)}><Printer size={15} />{lang === 'ar' ? 'طباعة / حفظ PDF' : 'Print / Save PDF'}</Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

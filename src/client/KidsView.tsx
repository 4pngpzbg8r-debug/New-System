import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Baby, Clock3, MessageCircle, Phone, Printer, Save, Search, StickyNote, X } from 'lucide-react';
import { api, formatMoney, idempotencyKey, moneyMajorString, moneyMinor } from './api.js';
import { enqueueSafeOperation, isOfflineTransportError } from './offlineQueue.js';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, SectionTitle, TableWrap, formatDate } from './components.js';
import { kidsReceiptMarkup, openReceiptPrint, receiptPaperOptions, type ReceiptPaper } from './receiptTemplates.js';
import type { ViewProps } from './types.js';

const methods = ['cash', 'instapay', 'card', 'other'] as const;
const durationOptions = Array.from({ length: 48 }, (_, index) => (index + 1) * 30);
const extensionUnits = [30, 60, 90, 120, 150, 180, 240];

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

  const customers = data.customers || [];
  const members = data.memberships?.memberships || [];
  const active = useMemo(() => (data.tickets || []).filter((ticket: any) => ticket.status === 'active'), [data.tickets]);
  const overdue = useMemo(
    () => active.filter((ticket: any) => new Date(ticket.expectedEndAt).getTime() <= now)
      .sort((a: any, b: any) => new Date(a.expectedEndAt).getTime() - new Date(b.expectedEndAt).getTime()),
    [active, now],
  );

  const fmt = (minor: number) => formatMoney(minor, currency, lang);
  const priceReady = Boolean(data.bootstrap?.pricing);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (selectedTicket) setModalNotes(String(selectedTicket.notes || ''));
  }, [selectedTicket]);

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
    if (saved) setRefundTarget(null);
  };

  const setSiblingCount = (value: string) => {
    const count = Math.max(0, Math.min(20, Number(value) || 0));
    setSiblings(value);
    setSiblingNames((previous) => Array.from({ length: count }, (_, index) => previous[index] || ''));
    setQuote(null);
  };

  const ticketNumber = (ticket: any) => ticket.dailyNumber ?? ticket.ticketNumber ?? ticket.code;

  // Sort active sessions NEWEST FIRST so latest check-in is at the TOP
  const matchingActive = useMemo(() => {
    const q = sessionSearch.trim().toLocaleLowerCase();
    const phoneQuery = q.replace(/\D/g, '');
    return [...active]
      .filter(
        (ticket: any) =>
          !q ||
          [ticket.childName, ticket.parentName, ticket.parentPhone, ticket.dailyNumber, ticket.ticketNumber, ticket.code, ticket.notes]
            .some((value: any) => String(value ?? '').toLocaleLowerCase().includes(q)) ||
          (phoneQuery.length > 0 && String(ticket.parentPhone ?? '').replace(/\D/g, '').includes(phoneQuery)),
      )
      .sort((a: any, b: any) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
  }, [active, sessionSearch]);

  const remainingMs = (ticket: any) => new Date(ticket.expectedEndAt).getTime() - now;
  const clockTime = (value: string | Date | null | undefined) => {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? '—'
      : date.toLocaleTimeString(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB-u-nu-latn', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  };
  const progressPercent = (ticket: any) => {
    const durationMs = Number(ticket.durationMinutes) * 60_000;
    const elapsedMs = now - new Date(ticket.startedAt).getTime();
    return durationMs > 0 && Number.isFinite(elapsedMs) ? Math.min(100, Math.max(0, (elapsedMs / durationMs) * 100)) : 0;
  };
  const statusTextFor = (ticket: any) => {
    const remaining = remainingMs(ticket);
    if (remaining <= 0) {
      const graceLeft = Math.max(0, graceMinutes * 60_000 - Math.abs(remaining));
      return graceLeft > 0
        ? `${lang === 'ar' ? 'مهلة سماح' : 'Grace'} · ${countdownText(graceLeft)}`
        : `${lang === 'ar' ? 'وقت إضافي' : 'Overtime'} · ${countdownText(Math.abs(remaining) - graceMinutes * 60_000)}`;
    }
    return countdownText(remaining);
  };
  // Bright Green (>30m left) | Bright Amber-Orange (<=30m left) | Red (Expired/Overtime)
  const ticketTone = (ticket: any) => {
    const remaining = remainingMs(ticket);
    if (remaining <= 0) return 'expired';
    if (remaining <= 30 * 60_000) return 'warning';
    return 'safe';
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

  const renderTicket = (ticket: any, interactiveSummary = true) => {
    const remaining = remainingMs(ticket);
    const phoneNumber = String(ticket.parentPhone || '');
    const number = ticketNumber(ticket);
    const collectionMessage = lang === 'ar'
      ? `مرحباً ${guardianName(ticket)}، نرجو الحضور لاستلام ${ticket.childName} من PLAYPAUSE.`
      : `Hello ${guardianName(ticket)}, please come to collect ${ticket.childName} from PLAYPAUSE.`;
    const timeMessage = lang === 'ar'
      ? `مرحباً ${guardianName(ticket)}، يتبقى لـ ${ticket.childName} ${statusTextFor(ticket)} في PLAYPAUSE.`
      : `Hello ${guardianName(ticket)}, ${ticket.childName} has ${statusTextFor(ticket)} remaining at PLAYPAUSE.`;
    const freeGraceLeft = Math.max(0, graceMinutes * 60_000 - Math.max(0, -remaining));
    const tone = ticketTone(ticket);

    return (
      <article key={ticket.id} className={`ticket-item ticket-${tone}`}>
        <div
          className={`ticket-summary${interactiveSummary ? ' ticket-summary-open' : ''}`}
          role={interactiveSummary ? 'button' : undefined}
          tabIndex={interactiveSummary ? 0 : undefined}
          onClick={interactiveSummary ? () => setReceiptTarget(ticket) : undefined}
        >
          <div className="ticket-avatar"><Baby size={20} /></div>
          <div className="ticket-main">
            <div className="ticket-title">
              <strong>{ticket.childName}</strong>
              <Badge kind="info">#{number}</Badge>
              {ticket.siblingNames?.length > 0 && <Badge kind="neutral">+{ticket.siblingNames.length}</Badge>}
              {ticket.vatEnabled && <Badge kind="neutral">VAT {ticket.vatPercent}%</Badge>}
            </div>
            <span>{guardianName(ticket)} {phoneNumber ? `· ${phoneNumber}` : ''}</span>
            {ticket.siblingNames?.length > 0 && <small>{lang === 'ar' ? 'الأشقاء' : 'Siblings'}: {ticket.siblingNames.join('، ')}</small>}
            {ticket.childAge != null && <small>{lang === 'ar' ? 'العمر' : 'Age'}: {ticket.childAge}</small>}
            <small>{lang === 'ar' ? 'الدخول' : 'Entry'}: {clockTime(ticket.startedAt)} · {lang === 'ar' ? 'الخروج المتوقع' : 'Expected Exit'}: {clockTime(ticket.expectedEndAt)}</small>
          </div>
          <div className="ticket-status-clock">
            <Clock3 size={16} />
            <strong>{statusTextFor(ticket)}</strong>
            <small>
              {ticket.overtimeBilledIntervals
                ? `${lang === 'ar' ? 'فترات إضافية' : 'Overtime units'}: ${ticket.overtimeBilledIntervals}`
                : tone === 'expired'
                  ? `${lang === 'ar' ? 'المهلة المجانية' : 'Free grace'}: ${countdownText(freeGraceLeft)}`
                  : (lang === 'ar' ? 'الوقت المتبقي' : 'Remaining time')}
            </small>
          </div>
          <div className="ticket-money">
            <strong>{fmt(ticket.totalMinor)}</strong>
            {Number(ticket.vatMinor || 0) > 0 && (
              <small>{lang === 'ar' ? `شامل الضريبة ${fmt(ticket.vatMinor)}` : `incl. VAT ${fmt(ticket.vatMinor)}`}</small>
            )}
            <small>{text('paid')}: {fmt(ticket.paidMinor)} · {text('due')}: {fmt(Math.max(0, ticket.totalMinor - ticket.paidMinor))}</small>
          </div>
        </div>

        {/* Editable Ticket Notes inside modal */}
        {!interactiveSummary && (
          <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)', display: 'grid', gap: 8 }}>
            <Field label={lang === 'ar' ? 'ملاحظات التذكرة (سوار / تنبيه خاص)' : 'Ticket notes (wristband / special care)'}>
              <div style={{ display: 'flex', gap: 8 }}>
                <Input value={modalNotes} onChange={(e) => setModalNotes(e.target.value)} maxLength={1000} placeholder={lang === 'ar' ? 'أضف ملاحظة للطفل أو ولي الأمر…' : 'Add a note for child or guardian…'} />
                <Button kind="secondary" loading={busy} onClick={() => void saveTicketNotes(ticket)}>
                  <Save size={14} />{text('save')}
                </Button>
              </div>
            </Field>
          </div>
        )}

        <div className="ticket-controls">
          <Button kind="secondary" disabled={busy} onClick={() => printTicket(ticket)}><Printer size={15} />{lang === 'ar' ? 'طباعة فورية' : 'Instant print'}</Button>
          <Button kind="quiet" disabled={busy} onClick={() => setReceiptTarget(ticket)}>{lang === 'ar' ? 'معاينة التذكرة' : 'Preview'}</Button>
          <div className="extend-control">
            <Select
              aria-label={text('extend')}
              value={extendBy[ticket.id] || '30'}
              onChange={(event) => setExtendBy((previous) => ({ ...previous, [ticket.id]: event.target.value }))}
            >
              {extensionUnits.map((mins) => (
                <option key={mins} value={String(mins)}>{durationLabel(mins, lang)}</option>
              ))}
            </Select>
            <Button kind="secondary" disabled={busy} onClick={() => void extend(ticket)}>{text('extend')}</Button>
          </div>
          <Button kind="success" disabled={busy} onClick={() => setCheckoutTarget(ticket)}>{text('checkout')}</Button>
          {user.role === 'management' && ticket.paidMinor > 0 && <Button kind="danger" disabled={busy} onClick={() => openRefund(ticket)}>{text('refund')}</Button>}
          {phoneNumber && <a className="ticket-contact-action" href={`tel:${phoneNumber}`}><Phone size={15} />{lang === 'ar' ? 'اتصال' : 'Call'}</a>}
          {phoneNumber && <a className="ticket-contact-action whatsapp-action" href={messageLink(ticket, collectionMessage)} target="_blank" rel="noreferrer"><MessageCircle size={15} />{lang === 'ar' ? 'طلب الاستلام' : 'Pickup'}</a>}
          {phoneNumber && <a className="ticket-contact-action whatsapp-action" href={messageLink(ticket, timeMessage)} target="_blank" rel="noreferrer"><MessageCircle size={15} />{lang === 'ar' ? 'الوقت المتبقي' : 'Remaining'}</a>}
          {phoneNumber && (
            <details className="ticket-custom-message">
              <summary>{lang === 'ar' ? 'رسالة مخصصة' : 'Custom SMS/WA'}</summary>
              <Input value={customMessage[ticket.id] || ''} onChange={(event) => setCustomMessage((previous) => ({ ...previous, [ticket.id]: event.target.value }))} maxLength={500} />
              <a
                className="ticket-contact-action whatsapp-action"
                href={messageLink(ticket, customMessage[ticket.id] || '')}
                target="_blank"
                rel="noreferrer"
                aria-disabled={!(customMessage[ticket.id] || '').trim()}
                onClick={(event) => { if (!(customMessage[ticket.id] || '').trim()) event.preventDefault(); }}
              >
                {lang === 'ar' ? 'إرسال واتساب' : 'Send'}
              </a>
            </details>
          )}
        </div>
      </article>
    );
  };

  const recent = useMemo(
    () => (data.tickets || [])
      .filter((ticket: any) => ticket.status !== 'active')
      .sort((a: any, b: any) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()),
    [data.tickets],
  );

  const matchingRecent = useMemo(() => {
    const q = search.trim().toLowerCase();
    return recent
      .filter((ticket: any) =>
        !q ||
        [ticket.childName, ticket.parentName, ticket.parentPhone, ticket.dailyNumber, ticket.ticketNumber, ticket.code, ticket.invoiceNumber, ...(ticket.siblingNames || [])]
          .some((value: any) => String(value || '').toLowerCase().includes(q)),
      )
      .slice(0, 100);
  }, [recent, search]);

  const activePaid = useMemo(() => active.reduce((sum: number, ticket: any) => sum + Number(ticket.paidMinor || 0), 0), [active]);
  const activeDue = useMemo(() => active.reduce((sum: number, ticket: any) => sum + Math.max(0, Number(ticket.totalMinor || 0) - Number(ticket.paidMinor || 0)), 0), [active]);
  const approachingCount = active.filter((t: any) => { const r = remainingMs(t); return r > 0 && r <= 30 * 60_000; }).length;
  const insideKidsCount = useMemo(() => active.reduce((sum: number, t: any) => sum + 1 + Number(t.siblings || 0), 0), [active]);

  const previewExitIso = useMemo(() => {
    const mins = Number(duration || 60);
    return new Date(now + mins * 60_000).toISOString();
  }, [duration, now]);

  useEffect(() => {
    if (!selectedTicket || checkoutTarget || refundTarget || receiptTarget) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setSelectedTicket(null); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [checkoutTarget, receiptTarget, refundTarget, selectedTicket]);

  return (
    <div className="view-stack">
      <PageHeader
        title={text('kids')}
        subtitle={lang === 'ar' ? 'تسجيل سريع للتذاكر مع معاينة فورية للتذكرة المطبوعة ومراقبة لحظية للجلسات.' : 'Fast check-in with live official ticket preview and real-time session countdowns.'}
        action={<Badge kind={active.length ? 'success' : 'neutral'}>{active.length} {lang === 'ar' ? 'تذكرة نشطة' : 'active tickets'} · {insideKidsCount} {lang === 'ar' ? 'طفل' : 'kids'}</Badge>}
      />

      {!data.bootstrap?.pricing && (
        <Alert kind="warning">
          {lang === 'ar' ? 'يجب على المدير إعداد السعر الأول قبل استقبال التذاكر.' : 'A manager must configure pricing intervals before selling tickets.'}
        </Alert>
      )}

      {/* 50/50 Top Split: Booking + Live Ticket Preview | Session Insights */}
      <div className="kids-top-split">
        <Card className="form-card kids-booking-with-preview">
          <SectionTitle>{text('newTicket')}</SectionTitle>
          <form className="form-grid" onSubmit={createTicket}>
            <Field label={text('child')}><Input value={childName} onChange={(event) => setChildName(event.target.value)} required maxLength={191} autoComplete="off" /></Field>
            <Field label={lang === 'ar' ? 'العمر (اختياري)' : 'Age (optional)'}><Input type="number" min="0" max="120" step="1" inputMode="numeric" value={childAge} onChange={(event) => setChildAge(event.target.value)} /></Field>
            <Field label={text('parent')}><Input value={parentName} onChange={(event) => setParentName(event.target.value)} maxLength={191} autoComplete="name" /></Field>
            <Field label={text('phone')}><Input value={phone} onChange={(event) => setPhone(event.target.value)} type="tel" maxLength={40} autoComplete="tel" /></Field>
            <Field label={text('customer')}>
              <Select value={customerId} onChange={(event) => { setCustomerId(event.target.value); setMembershipId(''); }}>
                <option value="">{lang === 'ar' ? 'بدون ربط بملف عميل' : 'No customer linked'}</option>
                {customers.map((customer: any) => <option key={customer.id} value={customer.id}>{customer.name}{customer.phone ? ` · ${customer.phone}` : ''}</option>)}
              </Select>
            </Field>
            {data.memberships?.enabled && (
              <Field label={text('membership')}>
                <Select value={membershipId} onChange={(event) => setMembershipId(event.target.value)}>
                  <option value="">{lang === 'ar' ? 'بدون عضوية' : 'No membership'}</option>
                  {members
                    .filter((member: any) => member.status === 'active' && (!customerId || member.customerId === customerId))
                    .map((member: any) => <option key={member.id} value={member.id}>{member.childName || member.customerName} · {member.planName}{member.memberCode ? ` (${member.memberCode})` : ''}</option>)}
                </Select>
              </Field>
            )}
            <Field label={text('duration')}>
              <Select value={duration} onChange={(event) => { setDuration(event.target.value); setQuote(null); }} required>
                {durationOptions.map((minutes) => <option key={minutes} value={minutes}>{durationLabel(minutes, lang)}</option>)}
              </Select>
            </Field>
            <Field label={text('siblings')}><Input type="number" min="0" max="20" step="1" value={siblings} onChange={(event) => setSiblingCount(event.target.value)} /></Field>
            <Field label={lang === 'ar' ? 'عدد المرافقين' : 'Companion count'}><Input type="number" min="0" max="20" step="1" value={companions} onChange={(event) => { setCompanions(event.target.value); setQuote(null); }} /></Field>
            {siblingNames.map((name, index) => (
              <Field key={index} label={`${lang === 'ar' ? 'اسم الشقيق' : 'Sibling'} ${index + 1}`}>
                <Input value={name} onChange={(event) => setSiblingNames((previous) => previous.map((old, item) => (item === index ? event.target.value : old)))} maxLength={191} required />
              </Field>
            ))}
            <Field label={text('advance')}><Input type="number" min="0" step="0.01" inputMode="decimal" value={advance} onChange={(event) => setAdvance(event.target.value)} /></Field>
            <Field label={text('paymentMethod')}>
              <Select value={method} onChange={(event) => setMethod(event.target.value)}>
                {methods.map((value) => <option key={value} value={value}>{text(value)}</option>)}
              </Select>
            </Field>
            <Field label={text('notes')} className="field" >
              <Input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={1000} placeholder={lang === 'ar' ? 'ملاحظات خاصة بالطفل أو السوار…' : 'Notes about child or wristband…'} />
            </Field>
            <div className="thermal-print-bar" style={{ gridColumn: '1 / -1' }}>
              <label className="thermal-toggle">
                <input type="checkbox" checked={autoPrint} onChange={(e) => setAutoPrint(e.target.checked)} />
                <Printer size={15} />
                <span>{lang === 'ar' ? 'طباعة الإيصال تلقائياً فور الحجز' : 'Auto-print customer receipt on reserve'}</span>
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
            <div className="form-actions" style={{ gridColumn: '1 / -1' }}>
              <Button kind="secondary" type="button" onClick={() => void preview()} loading={busy}>{text('previewPrice')}</Button>
              <Button type="submit" loading={busy} disabled={!data.bootstrap?.pricing || network === 'offline'}>
                {autoPrint && <Printer size={15} />}
                {autoPrint ? (lang === 'ar' ? 'حجز وطباعة التذكرة' : 'Reserve & Print Ticket') : text('newTicket')}
              </Button>
            </div>
          </form>

          {lastReservedTicket && (
            <div className="last-ticket-print-strip" role="status">
              <span>
                <strong>#{ticketNumber(lastReservedTicket)}</strong> · {lastReservedTicket.childName}
              </span>
              <div className="inline-actions">
                <Button kind="secondary" type="button" onClick={() => printTicket(lastReservedTicket)}>
                  <Printer size={14} />{lang === 'ar' ? 'إعادة طباعة حراري' : 'Reprint thermal'}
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

          {/* Live Official Ticket Stub Preview (matches Ticket format.PNG structure) */}
          <div className="ticket-preview-stub" aria-label={lang === 'ar' ? 'معاينة التذكرة الرسمية' : 'Official ticket preview'}>
            <div className="ticket-stub-top">
              <div>
                <b style={{ fontSize: '0.88rem' }}>PLAYPAUSE TICKET</b>
                <div className="subtle-note">{lang === 'ar' ? 'معاينة شكل التذكرة الرسمية قبل الطباعة' : 'Live official ticket preview'}</div>
              </div>
              <div className="ticket-stub-num">#{active.length + 1}</div>
            </div>
            <div className="ticket-stub-rows">
              <div><span>{lang === 'ar' ? 'اسم الطفل:' : 'Child:'}</span><strong>{childName || '—'}</strong></div>
              <div><span>{lang === 'ar' ? 'عدد الأطفال:' : 'Count:'}</span><strong>{1 + (Number(siblings) || 0)}</strong></div>
              <div><span>{lang === 'ar' ? 'ولي الأمر:' : 'Guardian:'}</span><strong>{parentName || '—'}</strong></div>
              <div><span>{lang === 'ar' ? 'الهاتف:' : 'Phone:'}</span><strong>{phone || '—'}</strong></div>
              <div><span>{lang === 'ar' ? 'الدخول:' : 'Entry:'}</span><strong>{clockTime(new Date(now))}</strong></div>
              <div><span>{lang === 'ar' ? 'الخروج:' : 'Exit:'}</span><strong>{clockTime(previewExitIso)}</strong></div>
              <div><span>{lang === 'ar' ? 'المدة:' : 'Duration:'}</span><strong>{durationLabel(Number(duration || 60), lang)}</strong></div>
              <div><span>{lang === 'ar' ? 'السعر:' : 'Total:'}</span><strong>{quote ? fmt(quote.totalMinor) : '—'}</strong></div>
            </div>
            {notes.trim() && (
              <div className="subtle-note" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <StickyNote size={13} />{notes}
              </div>
            )}
          </div>
        </Card>

        {/* Right 50%: Current Session Insights */}
        <Card className="current-sessions-card">
          <SectionTitle extra={<Button kind="quiet" onClick={() => void refresh()}>{text('refresh')}</Button>}>
            {lang === 'ar' ? 'إحصائيات الجلسات الحالية' : 'Current Session Insights'}
          </SectionTitle>
          <div className="session-insights" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            <div className="session-insight">
              <small>{lang === 'ar' ? 'التذاكر / السعة' : 'Tickets / capacity'}</small>
              <strong>{active.length} <span>/ 75 ({insideKidsCount} {lang === 'ar' ? 'طفل' : 'kids'})</span></strong>
              <div className="capacity-track"><span style={{ width: `${Math.min(100, (active.length / 75) * 100)}%` }} /></div>
            </div>
            <div className="session-insight">
              <small>{lang === 'ar' ? 'المقبوض في الجلسات' : 'Collected in sessions'}</small>
              <strong>{fmt(activePaid)}</strong>
            </div>
            <div className="session-insight">
              <small>{lang === 'ar' ? 'المتبقي للتحصيل' : 'Outstanding balance'}</small>
              <strong>{fmt(activeDue)}</strong>
            </div>
            <div className="session-insight">
              <small>{lang === 'ar' ? 'تنتهي خلال 30 دقيقة' : 'Ending within 30m'}</small>
              <strong style={{ color: '#ff8a2e' }}>{approachingCount}</strong>
            </div>
            <div className="session-insight session-insight-overdue" style={{ gridColumn: '1 / -1' }}>
              <small>{lang === 'ar' ? 'تجاوزت الوقت المحدد (حمراء)' : 'Expired / Overtime Tickets'}</small>
              <strong>{overdue.length}</strong>
            </div>
          </div>

          <Alert kind="info">
            {lang === 'ar'
              ? `مؤشرات الألوان: أخضر (> 30 دقيقة) · برتقالي متوهج (أقل من 30 دقيقة) · أحمر متوهج (انتهى الوقت / مهلة السماح ${graceMinutes} د).`
              : `Status indicators: Green (>30m left) · Glowing Amber-Orange (<=30m left) · Glowing Red (expired / ${graceMinutes}m grace or overtime).`}
          </Alert>
        </Card>
      </div>

      {/* Main Current Sessions Table below */}
      <Card className="ticket-list-card current-sessions-card">
        <SectionTitle extra={<Badge kind="info">{matchingActive.length} {lang === 'ar' ? 'نشط الآن (الأحدث أولاً)' : 'active (newest first)'}</Badge>}>
          {lang === 'ar' ? 'الجلسات الحالية' : 'Current Sessions'}
        </SectionTitle>
        <label className="session-search">
          <Search size={17} />
          <Input value={sessionSearch} onChange={(event) => setSessionSearch(event.target.value)} placeholder={lang === 'ar' ? 'ابحث برقم التذكرة أو الطفل أو ولي الأمر أو الهاتف أو الملاحظات' : 'Search ticket #, child, parent, phone, or notes'} maxLength={191} />
        </label>
        {matchingActive.length === 0 ? (
          <EmptyState title={active.length ? (lang === 'ar' ? 'لا توجد جلسات مطابقة' : 'No matching sessions') : (lang === 'ar' ? 'لا توجد جلسات حالية' : 'No current sessions')} />
        ) : (
          <div className="session-table">
            <div className="session-table-header centered" aria-hidden="true">
              <span>{lang === 'ar' ? 'الطفل / التذكرة' : 'Child / Ticket'}</span>
              <span>{lang === 'ar' ? 'ولي الأمر' : 'Guardian'}</span>
              <span>{lang === 'ar' ? 'الهاتف' : 'Mobile'}</span>
              <span>{lang === 'ar' ? 'الوقت المتبقي' : 'Remaining / Progress'}</span>
              <span>{lang === 'ar' ? 'المدفوع / المتبقي' : 'Paid / Due'}</span>
              <span>{lang === 'ar' ? 'الدخول / الخروج' : 'Check-in / Exit'}</span>
            </div>
            {matchingActive.map((ticket: any) => {
              const tone = ticketTone(ticket);
              const progress = progressPercent(ticket);
              const statusBadgeClass = tone === 'safe' ? 'status-badge-glow-safe' : tone === 'warning' ? 'status-badge-glow-warning' : 'status-badge-glow-danger';
              return (
                <button
                  type="button"
                  key={ticket.id}
                  className={`session-row centered session-row-${tone}`}
                  onClick={() => setSelectedTicket(ticket)}
                >
                  <span className="session-person">
                    <span className="ticket-title">
                      <strong>{ticket.childName}</strong>
                      <Badge kind="info">#{ticketNumber(ticket)}</Badge>
                    </span>
                    {ticket.notes && <small>{ticket.notes}</small>}
                  </span>
                  <span>{guardianName(ticket)}</span>
                  <span className="session-phone">{ticket.parentPhone || '—'}</span>
                  <span className={`session-time session-progress-${tone}`}>
                    <span className={`badge ${statusBadgeClass}`}>{statusTextFor(ticket)}</span>
                    <span className="session-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}>
                      <span style={{ width: `${progress}%` }} />
                    </span>
                  </span>
                  <span className="session-money">
                    <strong>{fmt(ticket.paidMinor)}</strong>
                    <small>{lang === 'ar' ? 'متبقي' : 'Due'}: {fmt(Math.max(0, ticket.totalMinor - ticket.paidMinor))}</small>
                  </span>
                  <span className="session-entry">
                    <strong>{clockTime(ticket.startedAt)}</strong>
                    <small>{lang === 'ar' ? 'خروج' : 'out'}: {clockTime(ticket.expectedEndAt)}</small>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </Card>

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
                  <td>{ticket.childName}</td>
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

      {selectedTicket && (
        <div className="modal-backdrop session-detail-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setSelectedTicket(null); }}>
          <section className="modal-card session-detail-modal" role="dialog" aria-modal="true" aria-labelledby="kids-session-title">
            <header className="session-detail-header">
              <div>
                <SectionTitle>{lang === 'ar' ? 'تفاصيل الحجز' : 'Reservation Details'}</SectionTitle>
                <h2 id="kids-session-title">{selectedTicket.childName} · #{ticketNumber(selectedTicket)}</h2>
              </div>
              <button type="button" className="session-modal-close" aria-label={text('close')} onClick={() => setSelectedTicket(null)}><X size={18} /></button>
            </header>
            {renderTicket(selectedTicket, false)}
          </section>
        </div>
      )}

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

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Coffee, Minus, PauseCircle, Plus, Printer, ReceiptText,
  RefreshCw, Settings2, Table2, Trash2, WalletCards, X,
} from 'lucide-react';
import { api, formatMoney, idempotencyKey, moneyMajorString, moneyMinor } from './api.js';
import { resolveMenuItemPhoto } from './assets.js';
import { enqueueSafeOperation, isOfflineTransportError } from './offlineQueue.js';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, SectionTitle, Textarea, formatDate } from './components.js';
import type { ViewProps } from './types.js';
import { cafeReceiptMarkup, openReceiptPrint, receiptPaperOptions, type ReceiptPaper } from './receiptTemplates.js';

const activeStates = ['open', 'sent', 'preparing', 'ready', 'served'];
const methods = ['cash', 'instapay', 'card', 'other'];
const txt = (lang: string, en: string, ar: string) => (lang === 'ar' ? ar : en);

function printInvoice(snapshot: any, lang: string, paper: ReceiptPaper = 'a4') {
  const receiptLang = lang === 'ar' ? 'ar' : 'en';
  return openReceiptPrint(
    cafeReceiptMarkup(snapshot, receiptLang, paper),
    receiptLang === 'ar' ? 'فاتورة كافيه PLAYPAUSE' : 'PLAYPAUSE Café receipt',
  );
}

function receiptPreview(order: any, cashierName: string) {
  if (order?.receiptSnapshot) return order.receiptSnapshot;
  if (order?.schemaVersion && order?.orderId) return order;
  return {
    ...order,
    status: 'preview',
    invoiceNumber: order.invoiceNumber || `PREVIEW-${String(order.id || '').slice(0, 8).toUpperCase()}`,
    orderId: order.id,
    cashierName,
    tableLabel: order.stationLabel,
    serviceEnabled: order.serviceChargeEnabled,
    serviceRatePercent: order.serviceChargePercent,
    serviceMinor: order.serviceChargeMinor,
    vatEnabled: order.vatEnabled,
    vatRatePercent: order.vatPercent,
    taxMinor: order.vatMinor,
    items: order.items || [],
    payments: order.payments || [],
  };
}

export function CafeView({ user, data, lang, text, network, refresh, notify }: ViewProps) {
  const available = useMemo(() => (data.menu?.items || []).filter((item: any) => item.active), [data.menu?.items]);
  const categories = data.menu?.categories || [];
  const [tables, setTables] = useState<any[]>(data.tables || data.bootstrap?.cafeTables || []);
  const [orders, setOrders] = useState<any[]>(data.orders || []);
  const [selectedTableId, setSelectedTableId] = useState<string>('');
  const [selectedTableOrder, setSelectedTableOrder] = useState<any>(null);

  // Variant/Add-on option popup for products with modifiers or custom note
  const [optionItem, setOptionItem] = useState<any>(null);
  const [variant, setVariant] = useState('');
  const [addons, setAddons] = useState<string[]>([]);
  const [itemQty, setItemQty] = useState('1');
  const [itemNotes, setItemNotes] = useState('');

  // Settlement, Receipt, Refund, Cancel, Table Settings modals
  const [showTableSettings, setShowTableSettings] = useState(false);
  const [payOrder, setPayOrder] = useState<any>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('cash');
  const [receiptPreviewOrder, setReceiptPreviewOrder] = useState<any>(null);
  const [receiptPaper, setReceiptPaper] = useState<ReceiptPaper>('roll');
  const [refundOrder, setRefundOrder] = useState<any>(null);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundMethod, setRefundMethod] = useState('cash');
  const [cancelOrder, setCancelOrder] = useState<any>(null);

  const [newTableLabel, setNewTableLabel] = useState('');
  const [tableNames, setTableNames] = useState<Record<number, string>>({});
  const [menuSearch, setMenuSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [orderSearch, setOrderSearch] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');

  const selectedShift = data.shifts.find((shift: any) => shift.area === 'cafe' && shift.status === 'open');
  const currency = selectedShift?.currency || available[0]?.currency || 'EGP';
  const fmt = (amount: number, code = currency) => formatMoney(Number(amount), code, lang);
  const canEditTables = user.role === 'management';

  const categoryMap = useMemo(() => {
    const m = new Map<string, any>();
    for (const c of categories) m.set(String(c.id), c);
    return m;
  }, [categories]);

  const filteredMenu = useMemo(
    () =>
      available.filter(
        (item: any) =>
          (category === 'all' || item.categoryId === category) &&
          `${item.name} ${item.nameAr || ''} ${item.description || ''}`.toLocaleLowerCase().includes(menuSearch.toLocaleLowerCase()),
      ),
    [available, category, menuSearch],
  );

  const activeOrderList = useMemo(() => orders.filter((order: any) => activeStates.includes(order.status)), [orders]);
  const historyOrderList = useMemo(() => orders.filter((order: any) => !activeStates.includes(order.status)), [orders]);
  const orderList = showHistory ? historyOrderList : activeOrderList;
  const filteredOrders = orderList.filter((order: any) =>
    `${order.id} ${order.stationLabel || ''} ${order.invoiceNumber || ''} ${order.status}`.toLocaleLowerCase().includes(orderSearch.toLocaleLowerCase()),
  );

  const selectedTable = tables.find((table) => String(table.id) === selectedTableId) || null;
  const selectedExistingOrder =
    selectedTableOrder && selectedTableId && selectedTableOrder.tableId === Number(selectedTableId) && activeStates.includes(selectedTableOrder.status)
      ? selectedTableOrder
      : null;

  const load = async () => {
    try {
      const [orderResult, tableResult] = await Promise.all([
        api<any>('/api/public/cafe/orders'),
        api<any>('/api/public/cafe/tables'),
      ]);
      setOrders(orderResult.orders || []);
      setTables(tableResult.tables || []);
      setLoadError('');
    } catch (error: any) {
      setLoadError(error.message || txt(lang, 'Could not refresh Café data.', 'تعذر تحديث بيانات المقهى.'));
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (data.orders?.length) setOrders(data.orders);
  }, [data.orders]);

  useEffect(() => {
    if (data.tables?.length) setTables(data.tables);
  }, [data.tables]);

  useEffect(() => {
    if (!selectedTableId) {
      setSelectedTableOrder(null);
      return;
    }
    const table = tables.find((entry) => String(entry.id) === selectedTableId);
    const activeId = table?.activeOrderId;
    if (!activeId) {
      setSelectedTableOrder(null);
      return;
    }
    const found = orders.find((order: any) => order.id === activeId);
    if (found && Array.isArray(found.items)) {
      setSelectedTableOrder(found);
      return;
    }
    let cancelled = false;
    api<any>(`/api/public/cafe/orders/${activeId}`)
      .then((result) => {
        if (!cancelled) setSelectedTableOrder(result.order);
      })
      .catch((error: any) => {
        if (!cancelled) notify(error.message || txt(lang, 'Could not open table invoice.', 'تعذر فتح فاتورة الطاولة.'), 'error');
      });
    return () => { cancelled = true; };
  }, [selectedTableId, tables, orders]);

  const guardFinancialOnline = () => {
    if (network === 'offline') {
      notify(text('offline'), 'warning');
      return false;
    }
    return true;
  };

  const run = async (fn: () => Promise<any>, success: string) => {
    setBusy(true);
    try {
      const result = await fn();
      if (success) notify(success, 'success');
      await refresh();
      await load();
      return result;
    } catch (error: any) {
      notify(error.message || txt(lang, 'The server did not confirm this operation.', 'لم يؤكد الخادم حفظ العملية.'), 'error');
      return null;
    } finally {
      setBusy(false);
    }
  };

  // Direct POS add: creates the table's open invoice on first item, or appends directly to existing open invoice.
  const addLineDirect = async (product: any, line: { quantity: number; variant: string | null; addons: string[]; notes: string | null }) => {
    if (!guardFinancialOnline()) return;
    if (!selectedShift) {
      return notify(txt(lang, 'Open the Café shift before adding items.', 'افتح وردية المقهى قبل إضافة الأصناف.'), 'error');
    }
    if (!selectedTable || !selectedTable.active) {
      return notify(txt(lang, 'Select an active table first.', 'اختر طاولة نشطة أولاً.'), 'error');
    }

    const payloadItem = {
      menuItemId: product.id,
      quantity: line.quantity,
      variant: line.variant,
      addons: line.addons,
      notes: line.notes,
    };

    if (selectedExistingOrder) {
      const saved = await run(
        () =>
          api<any>(`/api/public/cafe/orders/${selectedExistingOrder.id}/items`, {
            method: 'POST',
            headers: { 'Idempotency-Key': idempotencyKey() },
            body: JSON.stringify({ items: [payloadItem], version: selectedExistingOrder.version }),
          }),
        '',
      );
      if (saved?.order) setSelectedTableOrder(saved.order);
      return saved;
    }

    const saved = await run(
      () =>
        api<any>('/api/public/cafe/orders', {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey() },
          body: JSON.stringify({
            items: [payloadItem],
            tableId: selectedTable.id,
            stationLabel: selectedTable.label,
          }),
        }),
      txt(lang, 'Invoice opened for table.', 'تم فتح فاتورة للطاولة.'),
    );
    if (saved?.order) setSelectedTableOrder(saved.order);
    return saved;
  };

  const handleProductClick = (product: any) => {
    if (!selectedTable) {
      notify(txt(lang, 'Select a table from the table grid first.', 'اختر طاولة من شبكة الطاولات أولاً.'), 'warning');
      return;
    }
    const hasVariants = Array.isArray(product.variants) && product.variants.length > 0;
    const hasAddons = Array.isArray(product.addons) && product.addons.length > 0;
    if (!hasVariants && !hasAddons) {
      void addLineDirect(product, { quantity: 1, variant: null, addons: [], notes: null });
      return;
    }
    setOptionItem(product);
    setVariant(hasVariants ? product.variants[0]!.name : '');
    setAddons([]);
    setItemQty('1');
    setItemNotes('');
  };

  const submitProductOption = async (event: FormEvent) => {
    event.preventDefault();
    if (!optionItem) return;
    const qty = Number(itemQty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 30) {
      return notify(txt(lang, 'Quantity must be between 1 and 30.', 'يجب أن تكون الكمية بين 1 و 30.'), 'error');
    }
    const res = await addLineDirect(optionItem, {
      quantity: qty,
      variant: variant || null,
      addons,
      notes: itemNotes.trim() || null,
    });
    if (res) setOptionItem(null);
  };

  const updateLineQty = async (order: any, line: any, delta: number) => {
    if (!guardFinancialOnline()) return;
    const nextQty = Number(line.quantity) + delta;
    if (nextQty <= 0) {
      const saved = await run(
        () =>
          api<any>(`/api/public/cafe/orders/${order.id}/items/${line.id}?version=${order.version}`, {
            method: 'DELETE',
            headers: { 'Idempotency-Key': idempotencyKey() },
          }),
        '',
      );
      if (saved?.order) setSelectedTableOrder(saved.order);
      return;
    }
    const saved = await run(
      () =>
        api<any>(`/api/public/cafe/orders/${order.id}/items/${line.id}`, {
          method: 'PATCH',
          headers: { 'Idempotency-Key': idempotencyKey() },
          body: JSON.stringify({ quantity: nextQty, version: order.version }),
        }),
      '',
    );
    if (saved?.order) setSelectedTableOrder(saved.order);
  };

  const removeLine = async (order: any, line: any) => {
    if (!guardFinancialOnline()) return;
    const saved = await run(
      () =>
        api<any>(`/api/public/cafe/orders/${order.id}/items/${line.id}?version=${order.version}`, {
          method: 'DELETE',
          headers: { 'Idempotency-Key': idempotencyKey() },
        }),
      '',
    );
    if (saved?.order) setSelectedTableOrder(saved.order);
  };

  const openPayment = (order: any) => {
    if (!guardFinancialOnline()) return;
    setPayOrder(order);
    setPayAmount(moneyMajorString(order.dueMinor, order.currency));
    setPayMethod('cash');
  };

  const pay = async (choice: 'print' | 'complete' | 'partial') => {
    if (!payOrder || !guardFinancialOnline()) return;
    let amountMinor: number;
    try { amountMinor = moneyMinor(payAmount || '0', payOrder.currency); } catch (error: any) { return notify(error.message, 'error'); }
    if (amountMinor <= 0 || amountMinor > payOrder.dueMinor) {
      return notify(txt(lang, 'Payment must be positive and cannot exceed the balance due.', 'يجب أن يكون الدفع موجباً ولا يتجاوز المتبقي.'), 'error');
    }
    const isFull = amountMinor === payOrder.dueMinor;
    if (choice === 'partial' && isFull) {
      return notify(txt(lang, 'Use full invoice completion for full payment.', 'استخدم إتمام الفاتورة للدفع الكامل.'), 'error');
    }
    if (choice !== 'partial' && !isFull) {
      return notify(txt(lang, 'Amount must cover the full due balance to close invoice.', 'يجب تغطية كامل الرصيد المتبقي لإغلاق الفاتورة.'), 'error');
    }

    const orderId = payOrder.id;
    const result = await run(
      () =>
        api<any>(`/api/public/cafe/orders/${orderId}/payments`, {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey() },
          body: JSON.stringify({ amountMinor, method: payMethod }),
        }),
      txt(lang, 'Invoice settled and saved.', 'تم تحصيل الفاتورة وحفظها على الخادم.'),
    );
    if (!result) return;
    setPayOrder(null);
    if (result.order?.status === 'paid') {
      setSelectedTableOrder(null);
      setSelectedTableId('');
    } else if (result.order) {
      setSelectedTableOrder(result.order);
    }
    if (choice === 'print' && result.order?.receiptSnapshot) {
      const printed = printInvoice(result.order.receiptSnapshot, lang, receiptPaper);
      if (!printed) setReceiptPreviewOrder(result.order.receiptSnapshot);
    }
  };

  const openRefund = (order: any) => {
    setRefundOrder(order);
    setRefundAmount(moneyMajorString(order.paidMinor, order.currency));
    setRefundReason('');
    setRefundMethod('cash');
  };

  const refund = async (event: FormEvent) => {
    event.preventDefault();
    if (!refundOrder || !guardFinancialOnline()) return;
    let amountMinor: number;
    try { amountMinor = moneyMinor(refundAmount, refundOrder.currency); } catch (error: any) { return notify(error.message, 'error'); }
    if (amountMinor <= 0 || amountMinor > refundOrder.paidMinor || refundReason.trim().length < 2) {
      return notify(txt(lang, 'Enter a valid refund amount and clear reason.', 'أدخل مبلغ استرداد صحيحاً وسبباً واضحاً.'), 'error');
    }
    const result = await run(
      () =>
        api(`/api/public/cafe/orders/${refundOrder.id}/refunds`, {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey() },
          body: JSON.stringify({ amountMinor, method: refundMethod, reason: refundReason.trim() }),
        }),
      txt(lang, 'Refund recorded.', 'تم تسجيل الاسترداد.'),
    );
    if (result) setRefundOrder(null);
  };

  const confirmCancel = async () => {
    if (!cancelOrder || !guardFinancialOnline()) return;
    const result = await run(
      () =>
        api(`/api/public/cafe/orders/${cancelOrder.id}/status`, {
          method: 'PATCH',
          headers: { 'Idempotency-Key': idempotencyKey() },
          body: JSON.stringify({ status: 'cancelled', version: cancelOrder.version }),
        }),
      txt(lang, 'Invoice cancelled.', 'تم إلغاء الفاتورة.'),
    );
    if (result) {
      setCancelOrder(null);
      if (selectedExistingOrder?.id === cancelOrder.id) setSelectedTableOrder(null);
    }
  };

  const addTable = async (event: FormEvent) => {
    event.preventDefault();
    const label = newTableLabel.trim();
    if (!label) return;
    const result = await run(
      () =>
        api('/api/public/cafe/tables', {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey() },
          body: JSON.stringify({ label }),
        }),
      txt(lang, 'Café table added.', 'تمت إضافة طاولة للمقهى.'),
    );
    if (result) setNewTableLabel('');
  };

  const updateTable = async (table: any, active: boolean = table.active) => {
    const label = (tableNames[table.id] ?? table.label).trim();
    if (!label) return notify(txt(lang, 'Table label is required.', 'اسم الطاولة مطلوب.'), 'error');
    setBusy(true);
    const body = { label, active, expectedVersion: table.version };
    try {
      await api(`/api/public/cafe/tables/${table.id}`, {
        method: 'PATCH',
        headers: { 'Idempotency-Key': idempotencyKey() },
        body: JSON.stringify(body),
      });
      notify(txt(lang, 'Table configuration saved.', 'تم حفظ إعدادات الطاولة.'), 'success');
      await refresh();
      await load();
    } catch (error: any) {
      if (isOfflineTransportError(error)) {
        enqueueSafeOperation({
          kind: 'cafe_tables',
          endpoint: `/api/public/cafe/tables/${table.id}`,
          method: 'PATCH',
          body,
          label: `Table ${label}`,
        });
        notify(text('offlineQueueNotice'), 'warning');
      } else {
        notify(error.message || text('error'), 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  const statusLabel = (status: string) =>
    ({
      open: text('open'),
      paid: text('paidStatus'),
      cancelled: text('cancelled'),
      refunded: text('refund'),
    } as Record<string, string>)[status] || status;

  return (
    <div className="view-stack cafe-workspace">
      <PageHeader
        title={text('cafe')}
        subtitle={txt(lang, 'Direct table-based Café POS: tap any table to open or resume its invoice, add items with one click, hold or settle directly.', 'نقطة بيع مباشرة للطاولات: انقر أي طاولة لفتح أو استئناف فاتورتها، أضف الأصناف بضغطة واحدة، علّق أو حصّل مباشرة.')}
        action={
          <div className="inline-actions">
            {selectedShift ? (
              <Badge kind="success">{txt(lang, 'Shift open', 'الوردية مفتوحة')} · {selectedShift.currency}</Badge>
            ) : (
              <Badge kind="warning">{txt(lang, 'Shift closed', 'الوردية مغلقة')}</Badge>
            )}
            {canEditTables && (
              <Button kind="secondary" onClick={() => setShowTableSettings(true)}>
                <Settings2 size={15} />{text('tableSettings')}
              </Button>
            )}
          </div>
        }
      />

      {!selectedShift && (
        <Alert kind="warning">
          {txt(lang, 'An open Café shift is required to open or settle table invoices.', 'يلزم فتح وردية المقهى لفتح أو تحصيل الفواتير.')}
        </Alert>
      )}
      {loadError && <Alert kind="warning">{loadError}</Alert>}

      {/* 16 Tables Grid View */}
      <Card className="table-selector-card">
        <SectionTitle
          extra={
            <div className="table-counters">
              <Badge kind="info">{tables.filter((t) => t.active).length} {txt(lang, 'tables', 'طاولة')}</Badge>
              <Badge kind="warning">{tables.filter((t) => t.active && t.status === 'occupied').length} {txt(lang, 'occupied', 'مشغولة')}</Badge>
              <Badge kind="success">{tables.filter((t) => t.active && t.status === 'free').length} {txt(lang, 'free', 'متاحة')}</Badge>
            </div>
          }
        >
          <Table2 size={17} />{txt(lang, 'Café Tables', 'طاولات المقهى')}
        </SectionTitle>

        <div className="cafe-tables-4x4">
          {tables.map((table: any) => {
            const occupied = table.status === 'occupied' || table.occupied;
            const isSelected = selectedTableId === String(table.id);
            const title = /^\d+$/.test(String(table.label)) ? `${lang === 'ar' ? 'طاولة' : 'T'}${table.label}` : table.label;
            return (
              <button
                type="button"
                key={table.id}
                disabled={!table.active}
                onClick={() => setSelectedTableId(String(table.id))}
                aria-pressed={isSelected}
                className={`cafe-table-tile-3d ${occupied ? 'occupied' : 'free'} ${isSelected ? 'selected' : ''} ${!table.active ? 'inactive' : ''}`}
              >
                <b>{title}</b>
                <Badge kind={occupied ? 'warning' : table.active ? 'success' : 'neutral'}>
                  {occupied ? txt(lang, 'Occupied', 'مشغولة') : table.active ? txt(lang, 'Free', 'متاحة') : txt(lang, 'Inactive', 'معطلة')}
                </Badge>
                {occupied && (
                  <small style={{ fontWeight: 800 }}>
                    {fmt(table.orderTotalMinor ?? table.activeOrderTotalMinor ?? table.orderDueMinor ?? 0, table.currency || currency)}
                  </small>
                )}
              </button>
            );
          })}
        </div>
      </Card>

      {/* Direct POS Split: Menu Product Grid + Active Table Invoice */}
      {selectedTable && (
        <div className="cafe-pos-layout">
          <Card className="menu-quick-card">
            <SectionTitle extra={<Badge kind="info">{filteredMenu.length} {txt(lang, 'items', 'صنف')}</Badge>}>
              {text('menu')}
            </SectionTitle>
            <div className="menu-tools">
              <Field label={txt(lang, 'Search menu', 'بحث في القائمة')}>
                <Input value={menuSearch} onChange={(event) => setMenuSearch(event.target.value)} placeholder={txt(lang, 'Search drinks, desserts, snacks…', 'ابحث عن مشروب أو حلوى أو سناكس…')} />
              </Field>
              <div className="menu-category-tabs">
                <button type="button" className={category === 'all' ? 'active' : ''} onClick={() => setCategory('all')}>
                  {txt(lang, 'All', 'الكل')}
                </button>
                {categories.map((cat: any) => (
                  <button type="button" key={cat.id} className={category === cat.id ? 'active' : ''} onClick={() => setCategory(cat.id)}>
                    {lang === 'ar' ? (cat.nameAr || cat.name) : (cat.name || cat.nameAr)}
                  </button>
                ))}
              </div>
            </div>

            {filteredMenu.length === 0 ? (
              <EmptyState title={txt(lang, 'No matching menu items', 'لا توجد أصناف مطابقة')} detail={txt(lang, 'Managers can add products or bulk-import the PDF/Excel menu.', 'يمكن للمدير إضافة الأصناف أو استيرادها من القائمة.')} />
            ) : (
              <div className="cafe-menu-grid">
                {filteredMenu.map((product: any) => {
                  const catObj = categoryMap.get(String(product.categoryId));
                  const photoUrl = resolveMenuItemPhoto({
                    imageUrl: product.imageUrl,
                    name: product.name,
                    categoryName: catObj?.name || catObj?.nameAr || '',
                  });
                  return (
                    <button
                      type="button"
                      key={product.id}
                      disabled={busy || !selectedShift}
                      className="cafe-menu-product-3d"
                      onClick={() => handleProductClick(product)}
                    >
                      <span className="menu-product-image">
                        {photoUrl ? (
                          <img src={photoUrl} alt={product.nameAr || product.name} loading="lazy" />
                        ) : (
                          <span className="menu-product-placeholder"><Coffee size={20} /></span>
                        )}
                      </span>
                      <span className="menu-product-copy">
                        <b>{lang === 'ar' ? (product.nameAr || product.name) : product.name}</b>
                        {product.nameAr && product.name !== product.nameAr && <small>{lang === 'ar' ? product.name : product.nameAr}</small>}
                        <strong>{fmt(product.priceMinor, product.currency)}</strong>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          <Card className="form-card cafe-cart-panel">
            <SectionTitle
              extra={
                <div className="inline-actions">
                  <Badge kind={selectedExistingOrder ? 'warning' : 'success'}>
                    {/^\d+$/.test(String(selectedTable.label)) ? `${lang === 'ar' ? 'طاولة' : 'Table'} ${selectedTable.label}` : selectedTable.label}
                  </Badge>
                  <Button kind="quiet" onClick={() => setSelectedTableId('')} aria-label={text('holdInvoice')}>
                    <PauseCircle size={15} />{text('holdInvoice')}
                  </Button>
                </div>
              }
            >
              {selectedExistingOrder ? txt(lang, 'Active Table Invoice', 'فاتورة الطاولة المفتوحة') : txt(lang, 'New Table Invoice', 'فاتورة طاولة جديدة')}
            </SectionTitle>

            {!selectedExistingOrder ? (
              <EmptyState
                title={txt(lang, 'Tap any product to start this invoice', 'اضغط على أي صنف لبدء الفاتورة')}
                detail={txt(lang, 'Selecting your first item automatically opens a persistent invoice on this table.', 'اختيار أول صنف يفتح تلقائياً فاتورة محفوظة لهذه الطاولة دون تكرار.')}
              />
            ) : (
              <div className="stack">
                <div className="order-lines">
                  {(selectedExistingOrder.items || []).map((line: any) => (
                    <div key={line.id} className="invoice-line-row">
                      <div style={{ minWidth: 0 }}>
                        <b>{line.name}</b>
                        {line.modifiers?.length > 0 && (
                          <small className="subtle-note" style={{ display: 'block' }}>
                            {line.modifiers.map((m: any) => m.name).join(' · ')}
                          </small>
                        )}
                        {line.notes && <small className="subtle-note" style={{ display: 'block' }}>{line.notes}</small>}
                        <strong>{fmt(line.lineMinor, selectedExistingOrder.currency)}</strong>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <div className="qty-pill-controls">
                          <button type="button" disabled={busy} aria-label="Decrease" onClick={() => void updateLineQty(selectedExistingOrder, line, -1)}>
                            <Minus size={13} />
                          </button>
                          <b>{line.quantity}</b>
                          <button type="button" disabled={busy} aria-label="Increase" onClick={() => void updateLineQty(selectedExistingOrder, line, 1)}>
                            <Plus size={13} />
                          </button>
                        </div>
                        <button
                          type="button"
                          className="text-button danger-text"
                          disabled={busy}
                          aria-label={text('remove')}
                          onClick={() => void removeLine(selectedExistingOrder, line)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="cart-preview">
                  <div className="cart-total"><span>{txt(lang, 'Subtotal', 'المجموع الفرعي')}</span><b>{fmt(selectedExistingOrder.subtotalMinor, selectedExistingOrder.currency)}</b></div>
                  {selectedExistingOrder.serviceChargeEnabled && (
                    <div className="cart-total">
                      <span>{txt(lang, `Service (${selectedExistingOrder.serviceChargePercent}%)`, `الخدمة (${selectedExistingOrder.serviceChargePercent}%)`)}</span>
                      <b>{fmt(selectedExistingOrder.serviceChargeMinor, selectedExistingOrder.currency)}</b>
                    </div>
                  )}
                  {selectedExistingOrder.vatEnabled && (
                    <div className="cart-total">
                      <span>{txt(lang, `VAT (${selectedExistingOrder.vatPercent}%)`, `ضريبة القيمة المضافة (${selectedExistingOrder.vatPercent}%)`)}</span>
                      <b>{fmt(selectedExistingOrder.vatMinor, selectedExistingOrder.currency)}</b>
                    </div>
                  )}
                  <div className="cart-total" style={{ fontSize: '1.05rem', borderTop: '1px solid var(--border)' }}>
                    <strong>{text('total')}</strong>
                    <strong>{fmt(selectedExistingOrder.totalMinor, selectedExistingOrder.currency)}</strong>
                  </div>
                  {selectedExistingOrder.paidMinor > 0 && (
                    <div className="cart-total">
                      <span>{text('due')}</span>
                      <b>{fmt(selectedExistingOrder.dueMinor, selectedExistingOrder.currency)}</b>
                    </div>
                  )}
                </div>

                <div className="form-actions">
                  <Button kind="success" disabled={busy || selectedExistingOrder.dueMinor <= 0 || network === 'offline'} onClick={() => openPayment(selectedExistingOrder)}>
                    <WalletCards size={15} />{text('settleInvoice')}
                  </Button>
                  <Button kind="secondary" disabled={busy} onClick={() => setReceiptPreviewOrder(selectedExistingOrder)}>
                    <ReceiptText size={15} />{txt(lang, 'Preview', 'معاينة')}
                  </Button>
                  {selectedExistingOrder.paidMinor === 0 && (
                    <Button kind="danger" disabled={busy} onClick={() => setCancelOrder(selectedExistingOrder)}>
                      {text('cancel')}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Open & Historical Invoices */}
      <Card className="orders-panel">
        <SectionTitle
          extra={
            <div className="inline-actions">
              <Button kind={!showHistory ? 'secondary' : 'quiet'} onClick={() => setShowHistory(false)}>{txt(lang, 'Open invoices', 'الفواتير المفتوحة')}</Button>
              <Button kind={showHistory ? 'secondary' : 'quiet'} onClick={() => setShowHistory(true)}>{txt(lang, 'Settled history', 'سجل الفواتير')}</Button>
              <Button kind="quiet" onClick={() => void load()}><RefreshCw size={15} />{text('refresh')}</Button>
            </div>
          }
        >
          {showHistory ? txt(lang, 'Settled & closed invoices', 'الفواتير المسواة والمغلقة') : txt(lang, 'All open table invoices', 'جميع الفواتير المفتوحة')}
        </SectionTitle>
        <Field label={txt(lang, 'Search table, invoice # or status', 'بحث بالطاولة أو رقم الفاتورة أو الحالة')}>
          <Input value={orderSearch} onChange={(event) => setOrderSearch(event.target.value)} placeholder={txt(lang, 'Search…', 'ابحث…')} />
        </Field>
        {filteredOrders.length === 0 ? (
          <EmptyState title={text('noData')} detail={showHistory ? txt(lang, 'Settled invoices appear here for reprint.', 'تظهر الفواتير المسواة هنا لإعادة الطباعة.') : txt(lang, 'Tap any table above to open its invoice.', 'اضغط على أي طاولة أعلاه لفتح فاتورتها.')} />
        ) : (
          <div className="order-list">
            {filteredOrders.map((order: any) => (
              <OrderCard
                key={order.id}
                order={order}
                fmt={fmt}
                lang={lang}
                text={text}
                statusLabel={statusLabel}
                busy={busy}
                onSelectTable={() => {
                  if (order.tableId) setSelectedTableId(String(order.tableId));
                }}
                onPay={openPayment}
                onRefund={openRefund}
                onPrint={(snapshot) => setReceiptPreviewOrder(snapshot)}
                canRefund={user.role === 'management'}
                onCancel={(o) => setCancelOrder(o)}
              />
            ))}
          </div>
        )}
      </Card>

      {/* Table Settings Modal (Popup cleanly separates config from daily POS table grid) */}
      {showTableSettings && canEditTables && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setShowTableSettings(false); }}>
          <section className="modal-card session-detail-modal" role="dialog" aria-modal="true" aria-labelledby="table-settings-title">
            <div className="modal-heading">
              <h2 id="table-settings-title">{text('tableSettings')}</h2>
              <Button kind="quiet" onClick={() => setShowTableSettings(false)}><X size={17} /></Button>
            </div>
            <div className="table-config-list" style={{ marginBottom: 14 }}>
              {tables.map((table: any) => (
                <div className="table-config-row" key={table.id}>
                  <Field label={`${txt(lang, 'Table', 'طاولة')} #${table.id}`}>
                    <Input value={tableNames[table.id] ?? table.label} onChange={(event) => setTableNames((current) => ({ ...current, [table.id]: event.target.value }))} maxLength={48} />
                  </Field>
                  <div className="table-config-actions">
                    <Button kind="secondary" disabled={busy || (tableNames[table.id] ?? table.label).trim() === table.label} onClick={() => void updateTable(table, table.active)}>
                      {text('save')}
                    </Button>
                    <Button kind={table.active ? 'quiet' : 'secondary'} disabled={busy || (table.active && (table.status === 'occupied' || table.occupied))} onClick={() => void updateTable(table, !table.active)}>
                      {table.active ? text('deactivate') : text('activate')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            <form className="add-table-form" onSubmit={(event) => void addTable(event)}>
              <Field label={txt(lang, 'Add new table (17+)', 'إضافة طاولة جديدة')}>
                <Input value={newTableLabel} onChange={(event) => setNewTableLabel(event.target.value)} maxLength={48} placeholder={`${tables.length + 1}`} required />
              </Field>
              <Button type="submit" disabled={busy}><Plus size={15} />{text('add')}</Button>
            </form>
          </section>
        </div>
      )}

      {/* Variants & Add-ons Modal */}
      {optionItem && (
        <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setOptionItem(null); }}>
          <form className="modal-card stack" role="dialog" aria-modal="true" onSubmit={(e) => void submitProductOption(e)}>
            <div className="modal-heading">
              <h2>{lang === 'ar' ? (optionItem.nameAr || optionItem.name) : optionItem.name}</h2>
              <Button kind="quiet" type="button" onClick={() => setOptionItem(null)}><X size={17} /></Button>
            </div>
            {optionItem.variants?.length > 0 && (
              <Field label={text('variant')}>
                <Select value={variant} onChange={(event) => setVariant(event.target.value)} required>
                  {optionItem.variants.map((choice: any) => (
                    <option key={choice.name} value={choice.name}>{choice.name} + {fmt(choice.priceMinor, optionItem.currency)}</option>
                  ))}
                </Select>
              </Field>
            )}
            {optionItem.addons?.length > 0 && (
              <Field label={text('addons')}>
                <div className="check-list">
                  {optionItem.addons.map((choice: any) => (
                    <label key={choice.name} className="check-option">
                      <input
                        type="checkbox"
                        checked={addons.includes(choice.name)}
                        onChange={(event) => setAddons((current) => (event.target.checked ? [...current, choice.name] : current.filter((n) => n !== choice.name)))}
                      />
                      <span>{choice.name} + {fmt(choice.priceMinor, optionItem.currency)}</span>
                    </label>
                  ))}
                </div>
              </Field>
            )}
            <div className="form-grid">
              <Field label={text('quantity')}><Input type="number" min="1" max="30" step="1" value={itemQty} onChange={(e) => setItemQty(e.target.value)} /></Field>
              <Field label={text('notes')}><Input value={itemNotes} onChange={(e) => setItemNotes(e.target.value)} maxLength={500} /></Field>
            </div>
            <div className="form-actions">
              <Button kind="secondary" type="button" onClick={() => setOptionItem(null)}>{text('cancel')}</Button>
              <Button type="submit" loading={busy}><Plus size={15} />{text('addToOrder')}</Button>
            </div>
          </form>
        </div>
      )}

      {/* Settlement Modal */}
      {payOrder && (
        <div className="modal-backdrop">
          <section className="modal-card settlement-modal" role="dialog" aria-modal="true" aria-labelledby="settlement-title">
            <div className="modal-heading">
              <h2 id="settlement-title">{txt(lang, 'Invoice preview and settlement', 'معاينة الفاتورة والتحصيل')}</h2>
              <Button kind="quiet" onClick={() => setPayOrder(null)}><X size={17} /></Button>
            </div>
            <div className="invoice-preview">
              <div className="receipt-brand">PLAYPAUSE</div>
              <small>{txt(lang, 'Café · Invoice preview', 'المقهى · معاينة الفاتورة')}</small>
              <div className="receipt-preview-meta">
                <span>{txt(lang, 'Table', 'الطاولة')}: {payOrder.stationLabel || '—'}</span>
                <span>#{String(payOrder.id).slice(0, 10)}</span>
              </div>
              {(payOrder.items || []).map((line: any) => (
                <div className="receipt-preview-line" key={line.id}>
                  <span>{line.quantity}× {line.name}{line.modifiers?.length ? <small>{line.modifiers.map((m: any) => m.name).join(' · ')}</small> : null}</span>
                  <b>{fmt(line.lineMinor, payOrder.currency)}</b>
                </div>
              ))}
              <div className="receipt-preview-line"><span>{txt(lang, 'Subtotal', 'المجموع الفرعي')}</span><b>{fmt(payOrder.subtotalMinor, payOrder.currency)}</b></div>
              {payOrder.discountMinor > 0 && <div className="receipt-preview-line"><span>{txt(lang, 'Discount', 'الخصم')}</span><b>−{fmt(payOrder.discountMinor, payOrder.currency)}</b></div>}
              {payOrder.serviceChargeEnabled && <div className="receipt-preview-line"><span>{txt(lang, `Service charge (${payOrder.serviceChargePercent}%)`, `رسوم الخدمة (${payOrder.serviceChargePercent}٪)`)}</span><b>{fmt(payOrder.serviceChargeMinor, payOrder.currency)}</b></div>}
              {payOrder.vatEnabled && <div className="receipt-preview-line"><span>{txt(lang, `VAT (${payOrder.vatPercent}%)`, `ضريبة القيمة المضافة (${payOrder.vatPercent}٪)`)}</span><b>{fmt(payOrder.vatMinor, payOrder.currency)}</b></div>}
              <div className="receipt-preview-line"><span>{text('total')}</span><b>{fmt(payOrder.totalMinor, payOrder.currency)}</b></div>
              <div className="receipt-preview-line"><span>{text('paid')}</span><b>{fmt(payOrder.paidMinor, payOrder.currency)}</b></div>
              <div className="receipt-preview-line receipt-preview-due"><span>{text('due')}</span><b>{fmt(payOrder.dueMinor, payOrder.currency)}</b></div>
            </div>
            <div className="settlement-fields">
              <Field label={`${txt(lang, 'Payment amount', 'مبلغ الدفع')} (${payOrder.currency})`}><Input type="number" min="0.01" step="0.01" inputMode="decimal" value={payAmount} onChange={(event) => setPayAmount(event.target.value)} /></Field>
              <Field label={text('paymentMethod')}><Select value={payMethod} onChange={(event) => setPayMethod(event.target.value)}>{methods.map((method) => <option key={method} value={method}>{text(method)}</option>)}</Select></Field>
            </div>
            {(() => {
              let amount = -1;
              try { amount = moneyMinor(payAmount || '0', payOrder.currency); } catch { /* invalid */ }
              const full = amount === payOrder.dueMinor;
              const partial = amount > 0 && amount < payOrder.dueMinor;
              return (
                <div className="settlement-actions">
                  {full ? (
                    <>
                      <Button kind="success" disabled={busy} onClick={() => void pay('print')}><Printer size={15} />{txt(lang, 'Print & Complete', 'طباعة وإتمام')}</Button>
                      <Button kind="secondary" disabled={busy} onClick={() => void pay('complete')}>{txt(lang, 'Complete Without Printing', 'إتمام دون طباعة')}</Button>
                    </>
                  ) : partial ? (
                    <Button kind="secondary" disabled={busy} onClick={() => void pay('partial')}>{txt(lang, 'Record partial payment', 'تسجيل دفع جزئي')}</Button>
                  ) : (
                    <Alert kind="warning">{txt(lang, 'Enter a valid amount no greater than the due balance.', 'أدخل مبلغاً صحيحاً لا يتجاوز المتبقي.')}</Alert>
                  )}
                  <Button kind="quiet" disabled={busy} onClick={() => setPayOrder(null)}>{text('cancel')}</Button>
                </div>
              );
            })()}
          </section>
        </div>
      )}

      {receiptPreviewOrder && (
        <div className="modal-backdrop">
          <section className="modal-card receipt-modal" role="dialog" aria-modal="true" aria-labelledby="cafe-receipt-preview-title">
            <div className="modal-heading">
              <h2 id="cafe-receipt-preview-title">{txt(lang, 'Receipt Preview', 'معاينة الإيصال')}</h2>
              <Button kind="quiet" onClick={() => setReceiptPreviewOrder(null)}><X size={17} /></Button>
            </div>
            <Field label={txt(lang, 'Paper format', 'حجم الورق')}>
              <Select value={receiptPaper} onChange={(event) => setReceiptPaper(event.target.value as ReceiptPaper)}>
                {receiptPaperOptions(lang === 'ar' ? 'ar' : 'en').map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </Select>
            </Field>
            <div className="receipt-preview-stage" dangerouslySetInnerHTML={{ __html: cafeReceiptMarkup(receiptPreview(receiptPreviewOrder, user.name || ''), lang === 'ar' ? 'ar' : 'en', receiptPaper) }} />
            <div className="form-actions">
              <Button onClick={() => printInvoice(receiptPreview(receiptPreviewOrder, user.name || ''), lang, receiptPaper)}>
                <Printer size={15} />{txt(lang, 'Print / Save PDF', 'طباعة / حفظ PDF')}
              </Button>
              <Button kind="quiet" onClick={() => setReceiptPreviewOrder(null)}>{text('close')}</Button>
            </div>
          </section>
        </div>
      )}

      {refundOrder && (
        <div className="modal-backdrop">
          <form className="modal-card" role="dialog" aria-modal="true" onSubmit={(event) => void refund(event)}>
            <div className="modal-heading">
              <h2>{txt(lang, 'Record refund', 'تسجيل استرداد')}</h2>
              <Button kind="quiet" type="button" onClick={() => setRefundOrder(null)}><X size={17} /></Button>
            </div>
            <Alert kind="warning">{refundOrder.invoiceNumber || refundOrder.id} · {text('paid')}: {fmt(refundOrder.paidMinor, refundOrder.currency)}.</Alert>
            <Field label={`${text('amount')} (${refundOrder.currency})`}><Input type="number" min="0.01" max={moneyMajorString(refundOrder.paidMinor, refundOrder.currency)} step="0.01" value={refundAmount} onChange={(event) => setRefundAmount(event.target.value)} required /></Field>
            <Field label={text('paymentMethod')}><Select value={refundMethod} onChange={(event) => setRefundMethod(event.target.value)}>{methods.map((method) => <option key={method} value={method}>{text(method)}</option>)}</Select></Field>
            <Field label={text('reason')}><Textarea value={refundReason} onChange={(event) => setRefundReason(event.target.value)} maxLength={500} required /></Field>
            <div className="form-actions">
              <Button kind="danger" type="submit" loading={busy}>{txt(lang, 'Save refund', 'حفظ الاسترداد')}</Button>
              <Button kind="quiet" type="button" onClick={() => setRefundOrder(null)}>{text('cancel')}</Button>
            </div>
          </form>
        </div>
      )}

      {cancelOrder && (
        <div className="modal-backdrop">
          <section className="modal-card" role="dialog" aria-modal="true">
            <h2>{txt(lang, 'Cancel this invoice?', 'إلغاء هذه الفاتورة؟')}</h2>
            <Alert kind="warning">{txt(lang, 'The cancelled record remains in history.', 'ستبقى الفاتورة الملغاة في السجل.')}</Alert>
            <div className="form-actions">
              <Button kind="danger" disabled={busy} onClick={() => void confirmCancel()}>{text('confirm')}</Button>
              <Button kind="quiet" disabled={busy} onClick={() => setCancelOrder(null)}>{text('cancel')}</Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function OrderCard({
  order, fmt, lang, text, statusLabel, busy, onSelectTable, onPay, onRefund, onPrint, canRefund, onCancel,
}: {
  order: any; fmt: (amount: number, currency?: string) => string; lang: string; text: (key: string) => string;
  statusLabel: (status: string) => string; busy: boolean; onSelectTable: () => void; onPay: (order: any) => void;
  onRefund: (order: any) => void; onPrint: (snapshot: any) => void; canRefund: boolean; onCancel: (order: any) => void;
}) {
  const receipt = order.receiptSnapshot;
  const statusKind = order.status === 'paid' ? 'success' : order.status === 'cancelled' || order.status === 'refunded' ? 'danger' : 'warning';
  return (
    <article className={`order-card order-${order.status}`}>
      <div className="order-head">
        <div>
          <strong>{order.stationLabel || (lang === 'ar' ? 'فاتورة' : 'Invoice')} <span className="id-short">#{String(order.id).slice(0, 8)}</span></strong>
          <small>{formatDate(order.createdAt, lang)}{order.invoiceNumber ? ` · ${order.invoiceNumber}` : ''}</small>
        </div>
        <Badge kind={statusKind}>{statusLabel(order.status)}</Badge>
      </div>
      <div className="order-lines">
        {(order.items || []).map((line: any) => (
          <div key={line.id} className="order-line">
            <span><b>{line.quantity}×</b> {line.name}</span>
            <b>{fmt(line.lineMinor, order.currency)}</b>
          </div>
        ))}
      </div>
      <div className="order-total"><span>{text('total')}</span><strong>{fmt(order.totalMinor, order.currency)}</strong></div>
      {(order.serviceChargeEnabled || order.vatEnabled) && (
        <small className="subtle-note">
          {order.serviceChargeEnabled ? `${txt(lang, 'Service', 'خدمة')} ${order.serviceChargePercent}%` : ''}
          {order.serviceChargeEnabled && order.vatEnabled ? ' · ' : ''}
          {order.vatEnabled ? `VAT ${order.vatPercent}%` : ''}
        </small>
      )}
      <div className="order-actions">
        {activeStates.includes(order.status) && order.tableId && (
          <Button kind="secondary" disabled={busy} onClick={onSelectTable}>
            {txt(lang, 'Open Table POS', 'فتح على الطاولة')}
          </Button>
        )}
        {activeStates.includes(order.status) && order.dueMinor > 0 && (
          <Button kind="success" disabled={busy} onClick={() => onPay(order)}>
            <WalletCards size={15} />{text('settleInvoice')}
          </Button>
        )}
        {activeStates.includes(order.status) && order.paidMinor === 0 && (
          <Button kind="danger" disabled={busy} onClick={() => onCancel(order)}>{text('cancel')}</Button>
        )}
        {receipt && (
          <Button kind="secondary" disabled={busy} onClick={() => onPrint(receipt)}>
            <Printer size={15} />{txt(lang, 'Reprint', 'إعادة طباعة')}
          </Button>
        )}
        {canRefund && order.paidMinor > 0 && (
          <Button kind="danger" disabled={busy} onClick={() => onRefund(order)}>{text('refund')}</Button>
        )}
      </div>
    </article>
  );
}

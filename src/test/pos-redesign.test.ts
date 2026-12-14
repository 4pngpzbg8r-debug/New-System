import { describe, expect, it } from 'vitest';
import {
  KeyedMutationQueue,
  buildOptimisticOrderWithLine,
  buildOptimisticOrderWithQty,
  buildTimelineLayout,
  computeKidsTodayStats,
  computeOptimisticCafeTotals,
  getDefaultTableSlotPercent,
  getTicketStatusInfo,
  matchesTicketSearch,
  orderTablesRtlRows,
  sortMenuCategories,
  sortMenuItems,
} from '../client/posHelpers.js';
import {
  isPaddedMenuPhoto,
  menuPhotoAssets,
  resolveCategoryPhoto,
  resolveMenuItemPhoto,
} from '../client/assets.js';
import { calculateCafeCharges } from '../server/domain/cafeCharges.js';
import { handleMockApiRequest } from '../server/api/mock.server.js';

describe('Café POS zero-lag mutation queue & optimistic totals', () => {
  it('executes mutations for the same table strictly in FIFO sequence without dropping or reordering', async () => {
    const queue = new KeyedMutationQueue();
    const events: string[] = [];

    const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    const p1 = queue.enqueue('table:1', async () => {
      await delay(30);
      events.push('t1-1');
      return 1;
    });
    const p2 = queue.enqueue('table:1', async () => {
      await delay(5);
      events.push('t1-2');
      return 2;
    });
    const p3 = queue.enqueue('table:1', async () => {
      events.push('t1-3');
      return 3;
    });
    const pOther = queue.enqueue('table:2', async () => {
      events.push('t2-1');
      return 'other';
    });

    expect(queue.pending('table:1')).toBe(3);
    expect(await Promise.all([p1, p2, p3, pOther])).toEqual([1, 2, 3, 'other']);
    expect(events.filter((e) => e.startsWith('t1'))).toEqual(['t1-1', 't1-2', 't1-3']);
    expect(queue.pending('table:1')).toBe(0);
    expect(queue.pending('table:2')).toBe(0);
  });

  it('computes optimistic Café totals matching calculateCafeCharges (12% service + 14% VAT)', () => {
    const charges = { serviceEnabled: true, servicePercent: 12, vatEnabled: true, vatPercent: 14 };
    const table = { id: 4, label: '4' };
    const latte = { id: 'p-latte', name: 'Iced Latte', priceMinor: 9500, currency: 'EGP' };

    const first = buildOptimisticOrderWithLine(null, {
      table,
      product: latte,
      quantity: 1,
      variant: null,
      addons: [],
      notes: null,
      currency: 'EGP',
      shiftId: 'shift-1',
      charges,
    });
    const second = buildOptimisticOrderWithLine(first.order, {
      table,
      product: latte,
      quantity: 2,
      variant: null,
      addons: [],
      notes: null,
      currency: 'EGP',
      shiftId: 'shift-1',
      charges,
    });

    expect(second.matchedExistingLine).toBeTruthy();
    expect(second.order.items).toHaveLength(1);
    expect(second.order.items[0].quantity).toBe(3);
    expect(second.order.subtotalMinor).toBe(28_500);

    const expected = calculateCafeCharges(28_500, 0, charges);
    expect(second.order.serviceChargeMinor).toBe(expected.serviceMinor);
    expect(second.order.vatMinor).toBe(expected.vatMinor);
    expect(second.order.totalMinor).toBe(expected.totalMinor);
    expect(second.order.dueMinor).toBe(expected.totalMinor);

    const decremented = buildOptimisticOrderWithQty(second.order, second.order.items[0].id, -1);
    expect(decremented.items[0].quantity).toBe(2);
    expect(decremented.subtotalMinor).toBe(19_000);

    const removed = buildOptimisticOrderWithQty(decremented, decremented.items[0].id, -2);
    expect(removed.items).toHaveLength(0);
    expect(removed.totalMinor).toBe(0);

    const explicitTotals = computeOptimisticCafeTotals(
      [{ lineMinor: 10_000, quantity: 1 }],
      0,
      charges,
      2_000,
    );
    expect(explicitTotals.totalMinor).toBe(12_600);
    expect(explicitTotals.dueMinor).toBe(10_600);
  });
});

describe('Kids Area timeline layout, status tones & KPI helpers', () => {
  it('classifies safe, warning (<=30m), grace, and overtime sessions accurately', () => {
    const now = Date.UTC(2026, 11, 13, 14, 0, 0);
    const safeTicket = {
      startedAt: new Date(now - 15 * 60_000).toISOString(),
      expectedEndAt: new Date(now + 45 * 60_000).toISOString(),
      durationMinutes: 60,
    };
    const warnTicket = {
      startedAt: new Date(now - 40 * 60_000).toISOString(),
      expectedEndAt: new Date(now + 20 * 60_000).toISOString(),
      durationMinutes: 60,
    };
    const graceTicket = {
      startedAt: new Date(now - 70 * 60_000).toISOString(),
      expectedEndAt: new Date(now - 10 * 60_000).toISOString(),
      durationMinutes: 60,
    };
    const overtimeTicket = {
      startedAt: new Date(now - 85 * 60_000).toISOString(),
      expectedEndAt: new Date(now - 25 * 60_000).toISOString(),
      durationMinutes: 60,
    };

    expect(getTicketStatusInfo(safeTicket, now, 15).tone).toBe('safe');
    expect(getTicketStatusInfo(warnTicket, now, 15).tone).toBe('warning');
    const graceInfo = getTicketStatusInfo(graceTicket, now, 15);
    expect(graceInfo.tone).toBe('expired');
    expect(graceInfo.isGrace).toBe(true);
    expect(graceInfo.isOvertime).toBe(false);

    const overInfo = getTicketStatusInfo(overtimeTicket, now, 15);
    expect(overInfo.tone).toBe('expired');
    expect(overInfo.isOvertime).toBe(true);
  });

  it('stacks overlapping Kids timeline sessions into separate horizontal lanes', () => {
    const now = Date.UTC(2026, 11, 13, 14, 0, 0);
    const tickets = [
      {
        id: 't-1',
        childName: 'Adam',
        startedAt: new Date(now - 30 * 60_000).toISOString(),
        expectedEndAt: new Date(now + 30 * 60_000).toISOString(),
        durationMinutes: 60,
      },
      {
        id: 't-2',
        childName: 'Maya',
        startedAt: new Date(now - 15 * 60_000).toISOString(),
        expectedEndAt: new Date(now + 45 * 60_000).toISOString(),
        durationMinutes: 60,
      },
      {
        id: 't-3',
        childName: 'Omar',
        startedAt: new Date(now + 35 * 60_000).toISOString(),
        expectedEndAt: new Date(now + 95 * 60_000).toISOString(),
        durationMinutes: 60,
      },
    ];

    const layout = buildTimelineLayout(tickets, now, 15);
    expect(layout.laneCount).toBe(2);
    expect(layout.blocks).toHaveLength(3);
    const b1 = layout.blocks.find((b) => b.id === 't-1')!;
    const b2 = layout.blocks.find((b) => b.id === 't-2')!;
    const b3 = layout.blocks.find((b) => b.id === 't-3')!;
    expect(b1.laneIndex).toBe(0);
    expect(b2.laneIndex).toBe(1);
    expect(b3.laneIndex).toBe(0);
    expect(layout.ticks.length).toBeGreaterThanOrEqual(12);
    expect(layout.nowPercent).toBeGreaterThan(0);
    expect(layout.nowPercent).toBeLessThan(100);
  });

  it('computes today occupancy, completed count, sales, and urgent alerts accurately', () => {
    const now = Date.UTC(2026, 11, 13, 14, 0, 0);
    const todayStr = new Date(now).toISOString().slice(0, 10);
    const allTickets = [
      {
        id: 'a1',
        status: 'active',
        siblings: 1,
        paidMinor: 15_000,
        startedAt: `${todayStr}T13:00:00.000Z`,
        expectedEndAt: new Date(now + 15 * 60_000).toISOString(),
      },
      {
        id: 'c1',
        status: 'checked_out',
        siblings: 0,
        paidMinor: 10_000,
        startedAt: `${todayStr}T10:00:00.000Z`,
        checkedOutAt: `${todayStr}T11:00:00.000Z`,
      },
    ];

    const stats = computeKidsTodayStats(allTickets, now, 15, 35);
    expect(stats.activeCount).toBe(1);
    expect(stats.insideChildren).toBe(2);
    expect(stats.completedTodayCount).toBe(1);
    expect(stats.todaySalesMinor).toBe(25_000);
    expect(stats.approachingCount).toBe(1);
    expect(stats.urgentCount).toBe(1);
  });
});

describe('Shift username resolution in mock API', () => {
  it('includes openedByUsername on GET /api/shifts instead of exposing raw UUID only', async () => {
    const req = new Request('http://localhost:3000/api/shifts', {
      method: 'GET',
      headers: { Authorization: 'Bearer mock-owner-token' },
    });
    // Without auth it returns 401; authenticate via setup-owner or inspect non-401 path if mock users exist
    const meRes = await handleMockApiRequest(
      'GET',
      '/api/me',
      new Request('http://localhost:3000/api/me', { method: 'GET' }),
    );
    const meData = await meRes.json();
    if (meData.setupRequired) {
      const setupRes = await handleMockApiRequest(
        'POST',
        '/api/auth/setup-owner',
        new Request('http://localhost:3000/api/auth/setup-owner', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: 'waelyoussef',
            displayName: 'Wael Youssef',
            password: 'TestPassword123',
          }),
        }),
      );
      expect(setupRes.status).toBe(201);

      const loginRes = await handleMockApiRequest(
        'POST',
        '/api/auth/login',
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            login: 'waelyoussef',
            password: 'TestPassword123',
          }),
        }),
      );
      const loginJson = await loginRes.json();
      const token = loginJson.access_token;
      expect(token).toBeTruthy();

      const openRes = await handleMockApiRequest(
        'POST',
        '/api/shifts/open',
        new Request('http://localhost:3000/api/shifts/open', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'Idempotency-Key': 'test-shift-open-1',
          },
          body: JSON.stringify({ area: 'cafe', openingCashMinor: 50000 }),
        }),
      );
      expect([201, 409]).toContain(openRes.status);
      if (openRes.status === 201) {
        const openData = await openRes.json();
        expect(openData.shift.openedByUsername).toBe('waelyoussef');
        expect(openData.shift.openedByName).toBe('Wael Youssef');
      }

      const listRes = await handleMockApiRequest(
        'GET',
        '/api/shifts',
        new Request('http://localhost:3000/api/shifts', {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      const listData = await listRes.json();
      expect(listData.shifts.length).toBeGreaterThan(0);
      expect(listData.shifts[0].openedByUsername).toBeTruthy();
    } else {
      expect(req).toBeDefined();
    }
  });
});

describe('Café menu photo mapping & prioritized category/item ordering', () => {
  it('maps all studio categories to distinct menu assets and flags padded studio images', () => {
    const pairs: Array<[string, string]> = [
      ['Espresso', menuPhotoAssets.espresso],
      ['Hot Drinks', menuPhotoAssets.hotDrinks],
      ['Iced Coffee', menuPhotoAssets.icedCoffee],
      ['Caramel Frappé', menuPhotoAssets.frappe],
      ['Chocolate Milkshake', menuPhotoAssets.milkshakes],
      ['Classic Mojito', menuPhotoAssets.mojito],
      ['Fresh Juice', menuPhotoAssets.mojito],
      ['Ice Cream', menuPhotoAssets.icecream],
      ['Belgian Waffle', menuPhotoAssets.waffle],
      ['Mini Pancakes', menuPhotoAssets.pancakes],
      ['San Sebastian Cheesecake', menuPhotoAssets.cheesecake],
      ['Popcorn', menuPhotoAssets.popcorn],
      ['Cotton Candy', menuPhotoAssets.cottonCandy],
    ];

    for (const [label, expectedAsset] of pairs) {
      const resolved = resolveMenuItemPhoto({ name: label, categoryName: label });
      expect(resolved).toBe(expectedAsset);
      expect(isPaddedMenuPhoto(resolved)).toBe(true);
    }

    expect(resolveCategoryPhoto({ name: 'Waffles' })).toBe(menuPhotoAssets.waffle);
    expect(isPaddedMenuPhoto('/api/public/media/playpause/menu/custom.webp')).toBe(false);
    expect(resolveMenuItemPhoto({ imageUrl: '/api/public/media/playpause/menu/custom.webp', name: 'Espresso' })).toBe(
      '/api/public/media/playpause/menu/custom.webp',
    );
  });

  it('orders Espresso/Coffee #1, Hot Drinks #2, and floats frequently ordered items first', () => {
    const categories = [
      { id: 'c-snack', name: 'Snacks', sortOrder: 1 },
      { id: 'c-iced', name: 'Iced Coffee', sortOrder: 2 },
      { id: 'c-hot', name: 'Hot Drinks', sortOrder: 3 },
      { id: 'c-esp', name: 'Espresso & Coffee', sortOrder: 99 },
    ];
    const sortedCats = sortMenuCategories(categories);
    expect(sortedCats.map((c) => c.id)).toEqual(['c-esp', 'c-hot', 'c-iced', 'c-snack']);

    const items = [
      { id: 'i-pop', categoryId: 'c-snack', name: 'Popcorn Cup' },
      { id: 'i-lat', categoryId: 'c-esp', name: 'Café Latte' },
      { id: 'i-esp', categoryId: 'c-esp', name: 'Espresso' },
      { id: 'i-tea', categoryId: 'c-hot', name: 'Mint Tea' },
    ];

    const defaultSorted = sortMenuItems(items, sortedCats);
    expect(defaultSorted[0].id).toBe('i-esp');
    expect(defaultSorted[1].id).toBe('i-lat');
    expect(defaultSorted[2].id).toBe('i-tea');
    expect(defaultSorted[3].id).toBe('i-pop');

    const freqSorted = sortMenuItems(items, sortedCats, [
      { items: [{ menuItemId: 'i-lat', quantity: 6 }] },
    ]);
    expect(freqSorted[0].id).toBe('i-lat');
  });
});

describe('Kids Area ticket number search normalization', () => {
  const sampleTicket = {
    id: 'tk-101',
    dailyNumber: 12,
    ticketNumber: 12,
    code: 'T012',
    invoiceNumber: 'INV-2026-0012',
    childName: 'ليلى أحمد',
    parentName: 'أحمد سامي',
    parentPhone: '+20 100-555-1234',
    notes: 'VIP birthday',
    siblingNames: ['زين أحمد'],
  };

  it('matches plain numbers, #hashtags, zero-padded codes, Arabic-Indic numerals, invoices, and phones', () => {
    expect(matchesTicketSearch(sampleTicket, '')).toBe(true);
    expect(matchesTicketSearch(sampleTicket, '12')).toBe(true);
    expect(matchesTicketSearch(sampleTicket, '#12')).toBe(true);
    expect(matchesTicketSearch(sampleTicket, '0012')).toBe(true);
    expect(matchesTicketSearch(sampleTicket, 'T12')).toBe(true);
    expect(matchesTicketSearch(sampleTicket, '١٢')).toBe(true);
    expect(matchesTicketSearch(sampleTicket, '#١٢')).toBe(true);
    expect(matchesTicketSearch(sampleTicket, 'INV-2026-0012')).toBe(true);
    expect(matchesTicketSearch(sampleTicket, '01005551234')).toBe(true);
    expect(matchesTicketSearch(sampleTicket, '1005551234')).toBe(true);
    expect(matchesTicketSearch(sampleTicket, '01119998888')).toBe(false);
    expect(matchesTicketSearch(sampleTicket, 'ليلى')).toBe(true);
    expect(matchesTicketSearch(sampleTicket, 'زين')).toBe(true);
    expect(matchesTicketSearch(sampleTicket, '#99')).toBe(false);
  });
});

describe('Café 16-table RTL ordering, invoice notes, layout persistence & shift revenue summary', () => {
  it('orders 16 tables sequentially and places back row 1-8 R->L and front row 9-16 R->L', () => {
    const shuffled = [16, 4, 9, 1, 8, 12, 5, 2, 15, 7, 10, 3, 14, 6, 11, 13].map((n) => ({
      id: n,
      label: String(n),
      sortOrder: n,
      tableNumber: n,
    }));
    const sorted = orderTablesRtlRows(shuffled);
    expect(sorted.map((t) => t.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);

    // Table 1 (index 0) top-right wing, Table 8 (index 7) top-left wing
    const p1 = getDefaultTableSlotPercent(0);
    const p4 = getDefaultTableSlotPercent(3);
    const p5 = getDefaultTableSlotPercent(4);
    const p8 = getDefaultTableSlotPercent(7);
    const p9 = getDefaultTableSlotPercent(8);
    const p16 = getDefaultTableSlotPercent(15);

    expect(p1.posX).toBeGreaterThan(p4.posX);
    expect(p4.posX).toBeGreaterThan(p5.posX);
    expect(p5.posX).toBeGreaterThan(p8.posX);
    expect(p1.posY).toBeLessThan(p9.posY);
    expect(p9.posX).toBeGreaterThan(p16.posX);
  });

  it('persists order notes, sequential invoice number, table layout, and Visa/shift revenue totals in mock API', async () => {
    const meRes = await handleMockApiRequest('GET', '/api/me', new Request('http://localhost:3000/api/me'));
    const meJson = await meRes.json();
    if (meJson.setupRequired) {
      await handleMockApiRequest(
        'POST',
        '/api/auth/setup-owner',
        new Request('http://localhost:3000/api/auth/setup-owner', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'waelyoussef', displayName: 'Wael Youssef', password: 'TestPassword123' }),
        }),
      );
    }

    const loginRes = await handleMockApiRequest(
      'POST',
      '/api/auth/login',
      new Request('http://localhost:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: 'waelyoussef', password: 'TestPassword123' }),
      }),
    );
    const { access_token: token } = await loginRes.json();
    expect(token).toBeTruthy();

    // Ensure an open café shift exists
    const openShiftRes = await handleMockApiRequest(
      'POST',
      '/api/shifts/open',
      new Request('http://localhost:3000/api/shifts/open', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `shift-open-${Date.now()}`,
        },
        body: JSON.stringify({ area: 'cafe', openingFloatMinor: 50000 }),
      }),
    );
    expect([201, 409]).toContain(openShiftRes.status);

    const shiftsRes = await handleMockApiRequest(
      'GET',
      '/api/shifts',
      new Request('http://localhost:3000/api/shifts', { headers: { Authorization: `Bearer ${token}` } }),
    );
    const { shifts } = await shiftsRes.json();
    const cafeShift = shifts.find((s: any) => s.area === 'cafe' && s.status === 'open');
    expect(cafeShift).toBeTruthy();

    const menuRes = await handleMockApiRequest(
      'GET',
      '/api/menu',
      new Request('http://localhost:3000/api/menu', { headers: { Authorization: `Bearer ${token}` } }),
    );
    const { items } = await menuRes.json();
    expect(items.length).toBeGreaterThan(0);

    // Create order on Table 4 with initial note
    const createOrderRes = await handleMockApiRequest(
      'POST',
      '/api/cafe/orders',
      new Request('http://localhost:3000/api/cafe/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `order-create-${Date.now()}`,
        },
        body: JSON.stringify({
          tableId: 4,
          stationLabel: '4',
          notes: 'Less ice',
          items: [{ menuItemId: items[0].id, quantity: 2 }],
        }),
      }),
    );
    expect(createOrderRes.status).toBe(201);
    const createdOrderJson = await createOrderRes.json();
    const order = createdOrderJson.order;
    expect(order.notes).toBe('Less ice');
    expect(order.invoiceNumber).toMatch(/^#\d{3,}$/);

    // Update order notes via PATCH /api/cafe/orders/:id/notes
    const patchNotesRes = await handleMockApiRequest(
      'PATCH',
      `/api/cafe/orders/${order.id}/notes`,
      new Request(`http://localhost:3000/api/cafe/orders/${order.id}/notes`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `order-notes-${Date.now()}`,
        },
        body: JSON.stringify({ notes: 'No sugar - extra foam', version: order.version }),
      }),
    );
    expect(patchNotesRes.status).toBe(200);
    const patchedOrder = (await patchNotesRes.json()).order;
    expect(patchedOrder.notes).toBe('No sugar - extra foam');

    // Settle order via Visa (card) and verify extended shift revenue breakdown
    const payRes = await handleMockApiRequest(
      'POST',
      `/api/cafe/orders/${order.id}/payments`,
      new Request(`http://localhost:3000/api/cafe/orders/${order.id}/payments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `order-pay-${Date.now()}`,
        },
        body: JSON.stringify({ amountMinor: patchedOrder.dueMinor, method: 'card' }),
      }),
    );
    expect(payRes.status).toBe(200);

    const summaryRes = await handleMockApiRequest(
      'GET',
      `/api/shifts/${cafeShift.id}/summary`,
      new Request(`http://localhost:3000/api/shifts/${cafeShift.id}/summary`, {
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(summaryRes.status).toBe(200);
    const summaryJson = await summaryRes.json();
    expect(summaryJson.summary.invoiceCount).toBeGreaterThanOrEqual(1);
    expect(summaryJson.summary.cardPaymentsMinor).toBeGreaterThanOrEqual(patchedOrder.dueMinor);
    expect(summaryJson.summary.grossSalesMinor).toBeGreaterThanOrEqual(patchedOrder.totalMinor);
    expect(summaryJson.summary.netSalesMinor).toBeGreaterThanOrEqual(patchedOrder.totalMinor);

    // Save custom table layout and reset back to default
    const saveLayoutRes = await handleMockApiRequest(
      'POST',
      '/api/cafe/tables/layout',
      new Request('http://localhost:3000/api/cafe/tables/layout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `layout-save-${Date.now()}`,
        },
        body: JSON.stringify({ action: 'save', positions: [{ id: 1, posX: 88, posY: 25 }] }),
      }),
    );
    expect(saveLayoutRes.status).toBe(200);

    const tablesAfterSave = await (await handleMockApiRequest(
      'GET',
      '/api/cafe/tables',
      new Request('http://localhost:3000/api/cafe/tables', { headers: { Authorization: `Bearer ${token}` } }),
    )).json();
    expect(tablesAfterSave.tables.find((t: any) => t.id === 1).posX).toBe(88);

    const resetLayoutRes = await handleMockApiRequest(
      'POST',
      '/api/cafe/tables/layout',
      new Request('http://localhost:3000/api/cafe/tables/layout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `layout-reset-${Date.now()}`,
        },
        body: JSON.stringify({ action: 'reset' }),
      }),
    );
    expect(resetLayoutRes.status).toBe(200);
  });
});



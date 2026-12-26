import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: {} }));

import {
  booksOf, change, customersOf, orderTimes, paymentsOf, restockOf, stagnantOf, statusesOf, summarize, trendOf, turnoverOf, upTo, type Account, type StockRow,
} from './metrics';
import { STORE_PURCHASE_LABEL, unitCost, type ReportOrder, type ReportOrderItem } from '@/lib/reports/data';
import { resolveRange, defaultInputs } from './period';

// Everybody and everything here is made up.
let serial = 0;
const line = (over: Partial<ReportOrderItem> = {}): ReportOrderItem => ({
  product_id: 'p1', variant_id: 'v1', quantity: 1, price_per_item: 100, discount_per_item: 0, is_digital: false,
  products: { id: 'p1', title: 'كتاب أول', author: 'مؤلف', cost_price: 0 }, product_variants: { variant_name: 'ورقي', cost_price: 40 }, order_item_components: [], ...over,
});
const order = (over: Partial<ReportOrder> = {}): ReportOrder => ({
  id: `o${++serial}`, user_id: null, country_id: 'eg', status: 'تم التوصيل', payment_status: 'مدفوع', total_price: 100, shipping_cost: 0, discount_amount: 0, cod_fee: 0, coupon_id: null,
  shipping_company_id: null, tracking_number: null, shipping_address: null, created_at: '2026-12-10T10:00:00Z', profiles: null, countries: null, coupons: null, payment_methods: { method_name: 'كاش' },
  shipping_companies: null, order_items: [line()], ...over,
});
const guest = (name: string, phone: string, total: number, over: Partial<ReportOrder> = {}) =>
  order({ total_price: total, shipping_address: { name, phone, governorate: 'المنوفية', city: 'تلا', ...(over.shipping_address ?? {}) } as ReportOrder['shipping_address'], ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'shipping_address')) });

describe('what a copy costs', () => {
  it('is the cost of the edition sold, not of the cheapest one of the book', () => {
    expect(unitCost(line({ products: { id: 'p', title: 't', author: null, cost_price: 0 }, product_variants: { variant_name: 'مجلد', cost_price: 75 } }))).toBe(75);
    expect(unitCost(line({ products: { id: 'p', title: 't', author: null, cost_price: 10 }, product_variants: { variant_name: 'مجلد', cost_price: 75 } }))).toBe(75);
  });
  it('a digital copy is free, a paper one with no cost is unknown', () => {
    expect(unitCost(line({ is_digital: true, products: { id: 'p', title: 't', author: null, cost_price: 50 }, product_variants: { variant_name: 'PDF', cost_price: 0 } }))).toBe(0);
    expect(unitCost(line({ product_variants: { variant_name: 'ورقي', cost_price: 0 } }))).toBeNull();
    expect(unitCost(line({ product_variants: null, products: null }))).toBeNull();
  });
  it('an old line with no edition uses the cost of the book', () => {
    expect(unitCost(line({ variant_id: null, product_variants: null, products: { id: 'p', title: 't', author: null, cost_price: 30 } }))).toBe(30);
  });
});

describe('the totals', () => {
  const orders = [
    // 3 copies at 100 less a 20 coupon, 60 shipping, 3.4 collection fee
    order({ total_price: 343.4, shipping_cost: 60, cod_fee: 3.4, discount_amount: 20, order_items: [line({ quantity: 3 })] }),
    order({ total_price: 150, payment_status: 'معلق', status: 'جاري الشحن', order_items: [line({ price_per_item: 150, product_variants: { variant_name: 'ورقي', cost_price: null } })] }),
    order({ total_price: 999, status: 'ملغي' }), order({ total_price: 1, status: 'مرتجع' }),
  ];
  const s = summarize(orders);
  it('the shipping and the fee are money in, not profit', () => {
    expect(s.revenue).toBeCloseTo(493.4);
    expect(s.sales).toBeCloseTo(430); // 280 + 150
    expect(s.cost).toBe(120);
    expect(s.profit).toBeCloseTo(310);
    expect(s.margin).toBeCloseTo((310 / 430) * 100);
  });
  it('what was paid and what is still owed make the revenue', () => {
    expect(s.collected).toBeCloseTo(343.4);
    expect(s.outstanding).toBeCloseTo(150);
  });
  it('cancelled and returned orders are counted apart', () => {
    expect([s.orders, s.voidOrders, s.voidValue, s.voidRate, s.units]).toEqual([2, 2, 1000, 50, 4]);
  });
  it('says which copies have no cost', () => {
    expect([s.unknownCostUnits, s.unknownCostSales, s.unknownCostTitles]).toEqual([1, 150, ['كتاب أول']]);
  });
  it('no orders: zeros, not NaN', () => {
    expect(Object.values(summarize([])).every((v) => v === 0 || (Array.isArray(v) && v.length === 0))).toBe(true);
  });
  it('numbers that arrive as text are still numbers', () => {
    expect(summarize([order({ total_price: '100.50' as never, shipping_cost: '10' as never, cod_fee: null })]).sales).toBeCloseTo(90.5);
  });
});

describe('against the period before', () => {
  it('a percentage only when there was something', () => {
    expect(change(150, 100)).toBe(50);
    expect(change(0, 100)).toBe(-100);
    expect(change(5, 0)).toBeNull();
    expect(change(5, -20)).toBeNull();
    expect(change(5, null)).toBeNull();
  });
  it('stops counting at the same minute', () => {
    const list = [order({ created_at: '2026-11-26T13:19:00Z' }), order({ created_at: '2026-11-26T13:21:00Z' })];
    expect(upTo(list, new Date('2026-11-26T13:20:00Z'))).toHaveLength(1);
  });
});

describe('the best customers', () => {
  const accounts: Account[] = [
    { id: 'acc-1', full_name: 'صاحب حساب', email: 'reader@example.com', phone: '01000000001', avatar_url: null },
    { id: 'acc-2', full_name: null, email: 'second@example.com', phone: null, avatar_url: null },
  ];
  it('someone who bought without an account is ranked with everyone else', () => {
    const list = customersOf([guest('زائر كبير', '01111111111', 5000), order({ user_id: 'acc-1', total_price: 300 })], accounts);
    expect(list.map((c) => [c.name, c.isGuest, c.spent])).toEqual([['زائر كبير', true, 5000], ['صاحب حساب', false, 300]]);
    expect(list[0]).toMatchObject({ place: 'المنوفية - تلا', phone: '01111111111', orders: 1 });
  });
  it('the same guest is one person, whatever way the phone was written', () => {
    const list = customersOf([guest('س', '01111111111', 100), guest('س', '+20 111 111 1111', 50), guest('ص', '01222222222', 70)], accounts);
    expect(list.map((c) => [c.spent, c.orders])).toEqual([[150, 2], [70, 1]]);
  });
  it('an order made signed out, with the e-mail of an account, joins the account', () => {
    const list = customersOf([order({ user_id: 'acc-1', total_price: 100 }), guest('أي اسم', '01999999999', 400, { shipping_address: { email: ' Reader@Example.com ' } as never })], accounts);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ key: 'acc-1', name: 'صاحب حساب', isGuest: false, spent: 500, orders: 2 });
  });
  it('two people with the same name are two customers', () => {
    expect(customersOf([guest('محمد', '01111111111', 1), guest('محمد', '01222222222', 2)], accounts)).toHaveLength(2);
  });
  it('an order that says nothing about its buyer still counts, each on its own', () => {
    const list = customersOf([order({ total_price: 10 }), order({ total_price: 20 })], accounts);
    expect(list.map((c) => [c.name, c.isGuest, c.spent])).toEqual([['زائر', true, 20], ['زائر', true, 10]]);
  });
  it('cancelled orders are not spending, and what everyone spent is the revenue', () => {
    const orders = [guest('أ', '01111111111', 900, { status: 'ملغي' }), guest('أ', '01111111111', 30), order({ user_id: 'acc-2', total_price: 12.5 }), order({ total_price: 7 })];
    const list = customersOf(orders, accounts);
    expect(list.reduce((s, c) => s + c.spent, 0)).toBeCloseTo(summarize(orders).revenue);
    expect(list.reduce((s, c) => s + c.orders, 0)).toBe(summarize(orders).orders);
  });
  it('shows the place and the name of the latest order that has them', () => {
    const [c] = customersOf([
      guest('قديم', '01111111111', 1, { created_at: '2026-12-01T10:00:00Z' }),
      guest('جديد', '01111111111', 1, { created_at: '2026-12-09T10:00:00Z', shipping_address: { governorate: 'القاهره', city: 'المعادي' } as never }),
    ].reverse(), accounts);
    expect(c).toMatchObject({ name: 'جديد', place: 'القاهرة - المعادي', lastAt: '2026-12-09T10:00:00Z' });
  });
});

describe('over time', () => {
  const now = new Date(2026, 11, 26, 15, 0);
  it('every point adds up to the totals, and an order lands on its own local day', () => {
    const orders = [order({ created_at: '2026-12-09T22:30:00Z' }), order({ created_at: '2026-12-01T00:00:00Z', total_price: 55 }), order({ created_at: '2026-12-26T12:00:00Z', status: 'ملغي' })];
    const { grain, points } = trendOf(orders, resolveRange('هذا الشهر', defaultInputs(now), now), now);
    expect(grain).toBe('day');
    expect(points.find((p) => p.key === '2026-12-10')!.orders).toBe(1); // 00:30 in Cairo
    expect(points.find((p) => p.key === '2026-12-09')!.orders).toBe(0);
    const total = summarize(orders);
    for (const k of ['orders', 'units', 'revenue', 'sales', 'cost', 'profit'] as const) expect(points.reduce((s, p) => s + p[k], 0), k).toBeCloseTo(total[k]);
  });
  it('one day is by the hour', () => {
    const { grain, points } = trendOf([order({ created_at: '2026-12-10T10:59:00Z' })], resolveRange('يوم محدد', { ...defaultInputs(now), day: '2026-12-10' }, now), now);
    expect(grain).toBe('hour');
    expect(points.find((p) => p.orders)!.label).toBe('12:00');
  });
  it('«كل الفترات» starts at the first order', () => {
    const { points } = trendOf([order({ created_at: '2026-06-15T10:00:00Z' }), order({ created_at: '2026-12-15T10:00:00Z' })], { from: null, to: null }, now);
    expect(points).toHaveLength(7);
    expect(points.map((p) => p.orders)).toEqual([1, 0, 0, 0, 0, 0, 1]);
    expect(trendOf([], { from: null, to: null }, now).points).toEqual([]);
  });
  it('by weekday and hour, local time', () => {
    const { days, hours } = orderTimes([order({ created_at: '2026-12-25T22:30:00Z' }), order({ status: 'مرتجع' })]);
    expect(days.find((d) => d.orders)!.label).toBe('السبت'); // Friday 22:30 UTC is Saturday 00:30 in Cairo
    expect(hours[0].orders).toBe(1);
    expect(days.reduce((s, d) => s + d.orders, 0)).toBe(1);
  });
});

describe('books, statuses, payments', () => {
  const second = line({ product_id: 'p2', variant_id: 'v2', quantity: 1, price_per_item: 900, products: { id: 'p2', title: 'كتاب تاني', author: null, cost_price: 0 }, product_variants: { variant_name: 'ورقي', cost_price: 500 } });
  it('the order changes with what they are ranked by, and the share is of everything sold', () => {
    const orders = [order({ order_items: [line({ quantity: 3 }), second] }), order({ status: 'ملغي', order_items: [line({ quantity: 50 })] })];
    const byUnits = booksOf(orders, 'units');
    expect(byUnits.map((b) => [b.title, b.units, b.unitShare])).toEqual([['كتاب أول', 3, 75], ['كتاب تاني', 1, 25]]);
    expect(booksOf(orders, 'revenue').map((b) => [b.title, b.revenueShare])).toEqual([['كتاب تاني', 75], ['كتاب أول', 25]]);
    expect(byUnits.map((b) => b.cost)).toEqual([120, 500]);
  });
  it('statuses are of all the orders, payments of the real ones', () => {
    const orders = [order(), order(), order({ status: 'ملغي', payment_methods: { method_name: 'بطاقة' } })];
    expect(statusesOf(orders).map((s) => [s.name, s.count, Math.round(s.percentage)])).toEqual([['تم التوصيل', 2, 67], ['ملغي', 1, 33]]);
    expect(paymentsOf(orders)).toEqual([{ name: 'كاش', count: 2, value: 200, percentage: 100 }]);
  });
  it('a purchase inside the app is named, and anything else without a method is not called one', () => {
    const digital = line({ is_digital: true });
    expect(paymentsOf([order({ payment_methods: null, country_id: null, order_items: [digital] })])[0].name).toBe(STORE_PURCHASE_LABEL);
    expect(paymentsOf([order({ payment_methods: null, country_id: null, order_items: [digital, line()] })])[0].name).toBe('غير محدد');
    expect(paymentsOf([order({ payment_methods: null, country_id: 'eg', order_items: [digital] })])[0].name).toBe('غير محدد');
    expect(paymentsOf([order({ payment_methods: null, country_id: null, order_items: [] })])[0].name).toBe('غير محدد');
  });
});

describe('the stock', () => {
  const now = new Date(2026, 11, 26, 12);
  const row = (over: Partial<StockRow>): StockRow => ({ variant_id: 'v1', product_id: 'p1', title: 'كتاب أول', copy: 'ورقي', stock: 10, available: 10, min: 5, level: 'جيد', digital: false, cost: 40, createdAt: '2026-01-01T00:00:00Z', ...over });
  const rows = [row({}), row({ variant_id: 'v2', product_id: 'p2', title: 'كتاب تاني', available: 2, level: 'حرج' }), row({ variant_id: 'v3', product_id: 'p3', title: 'رقمي', digital: true, available: 0, level: 'رقمي' })];
  it('a bundle moves the books inside it, and e-books move nothing', () => {
    const bundle = line({ product_id: 'b', variant_id: 'bv', quantity: 1, products: { id: 'b', title: 'مجموعة', author: null, cost_price: 0 }, order_item_components: [{ product_id: 'p2', variant_id: 'v2', quantity: 4, title: 'كتاب تاني', variant_name: 'ورقي' }] });
    const moved = turnoverOf([order({ order_items: [bundle, line({ quantity: 2 }), line({ variant_id: 'v3', is_digital: true, quantity: 9 })] })], rows);
    expect(moved.map((m) => [m.title, m.moved, m.available])).toEqual([['كتاب تاني', 4, 2], ['كتاب أول', 2, 10]]);
  });
  it('a book that is no longer in the shelves list keeps its name', () => {
    expect(turnoverOf([order()], [])).toEqual([{ key: 'v1', title: 'كتاب أول', copy: 'ورقي', moved: 1, available: null }]);
  });
  it('to restock: low and critical paper copies only, the emptiest first', () => {
    expect(restockOf([...rows, row({ variant_id: 'v4', available: 0, level: 'حرج' })]).map((r) => r.variant_id)).toEqual(['v4', 'v2']);
  });
  it('stagnant: there for 90 days, on the shelf, and none sold in 90 days', () => {
    const recent = [order({ created_at: '2026-12-01T10:00:00Z' })];
    const all = [
      row({}),                                                        // sold this month
      row({ variant_id: 's1', product_id: 'x1', available: 3, cost: 100 }), // stagnant, 300 tied up
      row({ variant_id: 's2', product_id: 'x2', available: 50, cost: 1 }),  // stagnant, 50 tied up
      row({ variant_id: 'n1', product_id: 'x3', createdAt: '2026-12-01T00:00:00Z' }), // new
      row({ variant_id: 'e1', product_id: 'x4', available: 0 }),       // none left
      row({ variant_id: 'd1', product_id: 'x5', digital: true }),
    ];
    expect(stagnantOf(all, recent, now).map((r) => [r.variant_id, r.tied])).toEqual([['s1', 300], ['s2', 50]]);
    expect(stagnantOf([row({})], [order({ created_at: '2026-08-01T10:00:00Z' })], now)).toHaveLength(1); // sold, but long ago
    expect(stagnantOf([row({})], [order({ status: 'ملغي' })], now)).toHaveLength(1); // a cancelled order is not a sale
  });
});

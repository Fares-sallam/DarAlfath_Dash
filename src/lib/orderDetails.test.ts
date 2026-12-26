import { describe, expect, it } from 'vitest';
import {
  ALL_ORDER_STATUSES, STATUS_FLOW, customerKeyOf, customerLink, findLinkedCustomer, moneySummary,
  needsConfirm, nextStep, relativeAgo, stepIndex, weightSummary,
} from './orderDetails';

describe('the road of an order', () => {
  it('has the five steps in order, and seven statuses in all', () => {
    expect([...STATUS_FLOW]).toEqual(['جديد', 'قيد المراجعة', 'تم التأكيد', 'جاري الشحن', 'تم التوصيل']);
    expect([...ALL_ORDER_STATUSES]).toEqual([...STATUS_FLOW, 'ملغي', 'مرتجع']);
  });

  it('the big button: confirm a new or reviewed order, then ship, then deliver, and nothing after that', () => {
    expect(nextStep('جديد')).toEqual({ to: 'تم التأكيد', label: 'تأكيد الطلب' });
    expect(nextStep('قيد المراجعة')).toEqual({ to: 'تم التأكيد', label: 'تأكيد الطلب' });
    expect(nextStep('تم التأكيد')).toEqual({ to: 'جاري الشحن', label: 'ابدأ الشحن' });
    expect(nextStep('جاري الشحن')).toEqual({ to: 'تم التوصيل', label: 'تم التوصيل' });
    for (const none of ['تم التوصيل', 'ملغي', 'مرتجع', '', 'حالة غريبة']) expect(nextStep(none)).toBeNull();
  });

  it('every next step is a real status further along the road', () => {
    for (const s of STATUS_FLOW) {
      const n = nextStep(s);
      if (n) {
        expect((ALL_ORDER_STATUSES as readonly string[]).includes(n.to)).toBe(true);
        expect(stepIndex(n.to)).toBeGreaterThan(stepIndex(s));
      }
    }
  });

  it('only a cancel or a return is asked about before saving', () => {
    expect(needsConfirm('ملغي')).toBe(true);
    expect(needsConfirm('مرتجع')).toBe(true);
    for (const s of STATUS_FLOW) expect(needsConfirm(s)).toBe(false);
  });

  it('stepIndex: the road is 0..4, the exits and unknowns are -1', () => {
    expect(STATUS_FLOW.map((s) => stepIndex(s))).toEqual([0, 1, 2, 3, 4]);
    expect(stepIndex('ملغي')).toBe(-1);
    expect(stepIndex('مرتجع')).toBe(-1);
    expect(stepIndex('؟')).toBe(-1);
  });
});

describe('weightSummary', () => {
  const item = (id: string, over: Record<string, unknown> = {}) => ({
    id, quantity: 1, is_digital: false, products: { title: `كتاب ${id}` }, product_variants: { variant_name: 'غلاف', weight_kg: 0.3 }, ...over,
  });

  it('adds weight × copies per line, and rounds the float noise away', () => {
    const w = weightSummary([item('a', { quantity: 3 }), item('b', { quantity: 2, product_variants: { weight_kg: 0.1 } })]);
    expect(w.lines.map((l) => l.totalKg)).toEqual([0.9, 0.2]);
    expect(w.knownKg).toBe(1.1);          // 0.3*3 + 0.1*2 would be 1.1000000000000001 unrounded
    expect(w.copies).toBe(5);
    expect(w.unknownCount).toBe(0);
  });

  it('a line with no weight (null, 0, negative, text, NaN) is counted as unknown, not as zero', () => {
    for (const weight_kg of [null, undefined, 0, -1, Number.NaN, '0.3' as unknown as number]) {
      const w = weightSummary([item('a', { product_variants: { weight_kg } })]);
      expect(w.unknownCount).toBe(1);
      expect(w.lines[0].unitKg).toBeNull();
      expect(w.lines[0].totalKg).toBeNull();
      expect(w.knownKg).toBe(0);
    }
    expect(weightSummary([item('a', { product_variants: null })]).unknownCount).toBe(1);   // a bundle line has no variant
  });

  it('e-books weigh nothing: counted aside, never in the lines or the total', () => {
    const w = weightSummary([item('p', { quantity: 2 }), item('e', { is_digital: true, quantity: 5 })]);
    expect(w.lines).toHaveLength(1);
    expect(w.digitalCount).toBe(1);
    expect(w.copies).toBe(2);
    expect(w.knownKg).toBe(0.6);
  });

  it('a known and an unknown line together: the total is the known part and the unknown is flagged', () => {
    const w = weightSummary([item('a', { quantity: 2 }), item('b', { product_variants: null })]);
    expect(w.knownKg).toBe(0.6);
    expect(w.unknownCount).toBe(1);
    expect(w.copies).toBe(3);
  });

  it('no items, null and undefined are an empty summary, and a bad quantity counts as none', () => {
    const empty = { lines: [], knownKg: 0, unknownCount: 0, digitalCount: 0, copies: 0 };
    expect(weightSummary([])).toEqual(empty);
    expect(weightSummary(null)).toEqual(empty);
    expect(weightSummary(undefined)).toEqual(empty);
    const w = weightSummary([item('a', { quantity: Number.NaN }), item('b', { quantity: -4 })]);
    expect(w.copies).toBe(0);
    expect(w.knownKg).toBe(0);
  });

  it('a deleted book and a blank title read «منتج محذوف»; the variant is trimmed or absent', () => {
    const w = weightSummary([item('a', { products: null }), item('b', { products: { title: '   ' }, product_variants: { variant_name: '  ', weight_kg: 0.2 } })]);
    expect(w.lines.map((l) => l.title)).toEqual(['منتج محذوف', 'منتج محذوف']);
    expect(w.lines[1].variant).toBeNull();
  });
});

describe('moneySummary', () => {
  const base = { total_price: 431, shipping_cost: 125, discount_amount: 34, status: 'تم التأكيد', payment_status: 'مدفوع' };
  const items = [
    { quantity: 2, price_per_item: 140, discount_per_item: 0 },
    { quantity: 1, price_per_item: 60, discount_per_item: 10 },
  ];

  it('subtotal after each line discount, copies, shipping, discount and total', () => {
    const m = moneySummary({ ...base, order_items: items });
    expect(m).toMatchObject({ subtotal: 330, units: 3, shipping: 125, discount: 34, total: 431 });
  });

  it('paid means the whole total, anything else means nothing paid and all remaining', () => {
    expect(moneySummary({ ...base, order_items: items })).toMatchObject({ paid: 431, remaining: 0 });
    for (const payment_status of ['معلق', 'فاشل', 'مرتجع']) {
      expect(moneySummary({ ...base, payment_status, order_items: items })).toMatchObject({ paid: 0, remaining: 431 });
    }
  });

  it('a cancelled order owes nothing', () => {
    expect(moneySummary({ ...base, status: 'ملغي', payment_status: 'معلق' })).toMatchObject({ paid: 0, remaining: 0 });
  });

  it('missing or broken numbers do not make NaN', () => {
    const m = moneySummary({ total_price: Number.NaN, shipping_cost: undefined as unknown as number, discount_amount: null as unknown as number, order_items: null });
    expect(m).toEqual({ subtotal: 0, units: 0, shipping: 0, discount: 0, codFee: 0, total: 0, beforeShipping: 0, paid: 0, remaining: 0 });
  });

  it('the total without shipping is the charged total minus shipping, to the piastre, never below zero', () => {
    expect(moneySummary({ ...base, order_items: items }).beforeShipping).toBe(306);                       // 431 - 125
    expect(moneySummary({ total_price: 504, shipping_cost: 130, discount_amount: 0 }).beforeShipping).toBe(374);
    expect(moneySummary({ total_price: 1.1, shipping_cost: 1, discount_amount: 0 }).beforeShipping).toBe(0.1);           // 0.10000000000000009 in floats
    expect(moneySummary({ total_price: 0.3, shipping_cost: 0.1, discount_amount: 0 }).beforeShipping).toBe(0.2);         // 0.19999999999999998 in floats
    expect(moneySummary({ total_price: 374, shipping_cost: 0, discount_amount: 0 }).beforeShipping).toBe(374);          // free shipping
    expect(moneySummary({ total_price: 0, shipping_cost: 130, discount_amount: 0 }).beforeShipping).toBe(0);            // a free order never shows a negative
    expect(moneySummary({ total_price: 50, shipping_cost: 130, discount_amount: 0 }).beforeShipping).toBe(0);
    expect(moneySummary({ total_price: 504, shipping_cost: Number.NaN, discount_amount: 0 }).beforeShipping).toBe(504);
    expect(moneySummary({ total_price: Number.POSITIVE_INFINITY, shipping_cost: 10, discount_amount: 0 }).beforeShipping).toBe(0);
  });

  it('it never depends on the discount, the paid state or a cancelled order', () => {
    const a = moneySummary({ total_price: 504, shipping_cost: 130, discount_amount: 0, payment_status: 'معلق' });
    const b = moneySummary({ total_price: 504, shipping_cost: 130, discount_amount: 66, payment_status: 'مدفوع', status: 'ملغي' });
    expect(a.beforeShipping).toBe(374);
    expect(b.beforeShipping).toBe(374);
  });

  it('decimal prices are rounded to the piastre', () => {
    const m = moneySummary({ ...base, order_items: [{ quantity: 3, price_per_item: 19.99, discount_per_item: 0 }] });
    expect(m.subtotal).toBe(59.97);
  });
});

describe('the customer link', () => {
  it('an account is its id', () => {
    expect(customerKeyOf({ id: 'O1', user_id: 'u-1', shipping_address: { email: 'a@b.c' } })).toBe('u-1');
  });

  it('a guest is «guest:» plus the lower-cased email, else «guest:tel:» plus the mobile as 01xxxxxxxxx, else nobody', () => {
    expect(customerKeyOf({ id: 'O1', user_id: null, shipping_address: { email: '  Test@Example.COM ' } })).toBe('guest:test@example.com');
    expect(customerKeyOf({ id: 'O1', shipping_address: { email: '', phone: '+20 100-000-0000' } })).toBe('guest:tel:01000000000');
    expect(customerKeyOf({ id: 'O1', shipping_address: { phone: ' ' } })).toBeNull();
    expect(customerKeyOf({ id: 'O1', shipping_address: null })).toBeNull();
    expect(customerKeyOf({ id: 'O1' })).toBeNull();
  });

  it('the link carries the key and the order id, encoded; with no key only the order id', () => {
    expect(customerLink({ id: 'ORD-1', user_id: 'u-1' })).toBe('/customers?customer=u-1&order=ORD-1');
    const l = customerLink({ id: 'ORD 2&x', shipping_address: { email: 'a+b@x.com' } });
    const q = new URLSearchParams(l.split('?')[1]);
    expect(q.get('customer')).toBe('guest:a+b@x.com');
    expect(q.get('order')).toBe('ORD 2&x');
    expect(customerLink({ id: 'ORD-3' })).toBe('/customers?order=ORD-3');
  });

  it('finds the customer by key, else by the order they own, else nobody', () => {
    const list = [{ id: 'u-1', orderIds: ['A'] }, { id: 'guest:x@y.z', orderIds: ['B', 'C'] }, { id: 'u-9' }];
    expect(findLinkedCustomer(list, 'u-1', 'zzz')?.id).toBe('u-1');
    expect(findLinkedCustomer(list, 'guest:other@y.z', 'C')?.id).toBe('guest:x@y.z');   // the guest turned into an account or the email changed: the order still leads to them
    expect(findLinkedCustomer(list, null, 'A')?.id).toBe('u-1');
    expect(findLinkedCustomer(list, 'nope', 'nope')).toBeNull();
    expect(findLinkedCustomer(list, null, null)).toBeNull();
    expect(findLinkedCustomer([], 'u-1', 'A')).toBeNull();
  });
});

describe('relativeAgo', () => {
  const now = new Date('2026-12-11T12:00:00Z');
  it('says how long ago in Arabic, in the largest fitting unit', () => {
    expect(relativeAgo('2026-12-11T11:59:30Z', now)).toMatch(/\S/);
    expect(relativeAgo('2026-12-11T09:00:00Z', now)).toMatch(/[3٣]/);
    expect(relativeAgo('2026-12-09T12:00:00Z', now)).toBe('أول أمس');
    expect(relativeAgo('2026-12-06T12:00:00Z', now)).toMatch(/[5٥]/);
    expect(relativeAgo('2026-10-11T12:00:00Z', now)).toMatch(/شهر|شهرين|٢/);
    expect(relativeAgo('2025-12-11T12:00:00Z', now)).toMatch(/سنة|عام/);
  });
  it('a broken date is an empty string, not "Invalid Date"', () => {
    expect(relativeAgo('not a date', now)).toBe('');
    expect(relativeAgo('', now)).toBe('');
  });
});

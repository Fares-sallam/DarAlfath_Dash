import { describe, expect, it } from 'vitest';
import {
  candidateOffers, explainOrderDiscounts, hasUsableSnapshot, readSnapshot,
  type BreakdownInput, type DiscountItem, type OfferForOrder, type VariantPrices,
} from './orderDiscounts';

// Synthetic data only. The order-time snapshot: what an order item stores when it is made (list price before offers + the offers
// that lowered it) and how the order page uses it. A snapshot is trusted only when it reads cleanly AND adds up; otherwise the
// line falls back to the older inference. Money is checked in whole piasters.

const T = '2026-12-09T11:31:14Z';
const START = '2026-12-04T22:00:00Z';
const OID_A = '11111111-1111-4111-8111-111111111111';
const OID_B = '22222222-2222-4222-8222-222222222222';

const pct = (over: Record<string, unknown> = {}) => ({ offer_id: OID_A, name: 'خصم الخريف', kind: 'percent', value: 15, saved_per_item: 6, ...over });
const free = (over: Record<string, unknown> = {}) => ({ offer_id: OID_B, name: 'اشتري ٢ والتالتة مجانًا', kind: 'buy_get', get_discount: 100, buy_qty: 2, get_qty: 1, saved_per_item: 34, ...over });

const snapLine = (id: string, over: Partial<DiscountItem> = {}): DiscountItem => ({
  id, variant_id: 'v1', quantity: 11, price_per_item: 34, discount_per_item: 0, list_price_per_item: 40, offers_applied: [pct()], ...over,
});
const oldLine = (id: string, over: Partial<DiscountItem> = {}): DiscountItem => ({
  id, variant_id: 'v1', quantity: 11, price_per_item: 34, discount_per_item: 0, ...over,
});
const live = (over: Partial<OfferForOrder> = {}): OfferForOrder => ({
  id: OID_A, name: 'خصم الخريف', kind: 'percent', value: 15, get_discount: null, starts_at: START, ends_at: null, include_digital: false,
  coverage: new Set(['v1']), ...over,
});
const P40: VariantPrices = { base: 40, current: 40 };
const input = (over: Partial<BreakdownInput> = {}): BreakdownInput => ({
  items: [snapLine('i1')], createdAt: T, prices: new Map(), offers: [], coupon: null, discountAmount: 0, currency: 'ج.م', ...over,
});

function freeze<V>(v: V): V {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    if (v instanceof Map) { v.forEach((x, k) => { freeze(x); freeze(k); }); }
    else if (v instanceof Set) { v.forEach((x) => freeze(x)); }
    else Object.values(v as Record<string, unknown>).forEach(freeze);
  }
  return v;
}

/* ───────────────────────── readSnapshot ───────────────────────── */

describe('readSnapshot: what is trusted', () => {
  it('reads a clean snapshot, in piasters', () => {
    expect(readSnapshot(snapLine('x'))).toEqual({
      listCents: 4000,
      offers: [{ key: OID_A, name: 'خصم الخريف', kind: 'percent', value: 15, get_discount: null, savedCents: 600 }],
    });
  });
  it('"no offer" is a real answer: an empty list with list = charged', () => {
    expect(readSnapshot(snapLine('x', { price_per_item: 40, offers_applied: [] }))).toEqual({ listCents: 4000, offers: [] });
    expect(hasUsableSnapshot(snapLine('x', { price_per_item: 40, offers_applied: [] }))).toBe(true);
  });
  it('numbers may arrive as text (numeric columns come back as strings from some clients)', () => {
    const r = readSnapshot(snapLine('x', { list_price_per_item: '40.00', price_per_item: 34, offers_applied: [pct({ saved_per_item: '6.00', value: '15' })] }));
    expect(r?.listCents).toBe(4000);
    expect(r?.offers[0].savedCents).toBe(600);
    expect(r?.offers[0].value).toBe(15);
  });
  it('two offers on one copy (a price offer, then a free copy) must add up to the whole price', () => {
    const r = readSnapshot(snapLine('x', { list_price_per_item: 40, price_per_item: 0, offers_applied: [pct(), free()] }));
    expect(r?.offers.map((o) => o.savedCents)).toEqual([600, 3400]);
  });
  it('one piaster of rounding between the sum and the price is allowed, two are not', () => {
    expect(hasUsableSnapshot(snapLine('x', { list_price_per_item: 10, price_per_item: 6.67, offers_applied: [pct({ saved_per_item: 3.32 })] }))).toBe(true);
    expect(hasUsableSnapshot(snapLine('x', { list_price_per_item: 10, price_per_item: 6.67, offers_applied: [pct({ saved_per_item: 3.31 })] }))).toBe(false);
  });
  it('a missing id is keyed by its name; a missing name is «عرض»', () => {
    const r = readSnapshot(snapLine('x', { offers_applied: [{ kind: 'percent', saved_per_item: 6, name: 'عرض بلا رقم' }, ] , list_price_per_item: 40, price_per_item: 34 }));
    expect(r?.offers[0].key).toBe('name:عرض بلا رقم');
    const r2 = readSnapshot(snapLine('x', { offers_applied: [{ kind: 'amount', saved_per_item: 6 }] }));
    expect(r2?.offers[0]).toMatchObject({ name: 'عرض', key: 'name:عرض', kind: 'amount' });
  });
  it('names are cut at 200 characters and trimmed', () => {
    const r = readSnapshot(snapLine('x', { offers_applied: [pct({ name: `  ${'ع'.repeat(500)}  ` })] }));
    expect(r?.offers[0].name).toHaveLength(200);
  });
});

describe('readSnapshot: what is refused (the line is then explained the old way, never half-trusted)', () => {
  const bad: [string, Partial<DiscountItem>][] = [
    ['no list price', { list_price_per_item: null }],
    ['list price absent', { list_price_per_item: undefined }],
    ['list price text', { list_price_per_item: 'abc' }],
    ['list price empty text', { list_price_per_item: '' }],
    ['list price NaN', { list_price_per_item: NaN }],
    ['list price infinite', { list_price_per_item: Infinity }],
    ['list price negative', { list_price_per_item: -40, price_per_item: 0, offers_applied: [] }],
    ['list price below the charge', { list_price_per_item: 30 }],
    ['offers missing', { offers_applied: undefined }],
    ['offers null', { offers_applied: null }],
    ['offers a string', { offers_applied: '[]' }],
    ['offers an object', { offers_applied: { 0: pct() } }],
    ['offers a number', { offers_applied: 5 }],
    ['an entry that is null', { offers_applied: [null] }],
    ['an entry that is a string', { offers_applied: ['x'] }],
    ['an entry that is an array', { offers_applied: [[1]] }],
    ['an unknown kind', { offers_applied: [pct({ kind: 'coupon' })] }],
    ['a kind that is not text', { offers_applied: [pct({ kind: 7 })] }],
    ['a missing saving', { offers_applied: [pct({ saved_per_item: undefined })] }],
    ['a text saving that is not a number', { offers_applied: [pct({ saved_per_item: 'six' })] }],
    ['a negative saving', { offers_applied: [pct({ saved_per_item: -6 })], list_price_per_item: 28 }],
    ['an absurd saving', { offers_applied: [pct({ saved_per_item: 1e12 })] }],
    ['savings that do not add up', { offers_applied: [pct({ saved_per_item: 5 })] }],
    ['savings that overshoot', { offers_applied: [pct({ saved_per_item: 9 })] }],
    ['an offer list with no saving where there is a gap', { offers_applied: [] }],
    ['six offers', { list_price_per_item: 34, offers_applied: Array.from({ length: 6 }, () => pct({ saved_per_item: 0 })) }],
    ['a charge that is not a number', { price_per_item: NaN as unknown as number }],
  ];
  it.each(bad)('refuses: %s', (_n, over) => {
    expect(readSnapshot(snapLine('x', over))).toBeNull();
    expect(hasUsableSnapshot(snapLine('x', over))).toBe(false);
  });
  it('a negative saving hidden inside a sum that still adds up is refused (8 − 2 = 6)', () => {
    expect(hasUsableSnapshot(snapLine('x', { offers_applied: [pct({ saved_per_item: 8 }), free({ saved_per_item: -2 })] }))).toBe(false);
  });
  it('a list price even one piaster under the charge is refused', () => {
    expect(hasUsableSnapshot(snapLine('x', { list_price_per_item: 33.99, price_per_item: 34, offers_applied: [] }))).toBe(false);
    expect(hasUsableSnapshot(snapLine('x', { list_price_per_item: 34, price_per_item: 34, offers_applied: [] }))).toBe(true);
  });
  it('does not throw on anything, and does not change what it is given', () => {
    const junk = [undefined, null, 0, '', 'x', [], {}, () => 1, Symbol('s'), 1n, new Date(), NaN];
    for (const a of junk) for (const b of junk) {
      expect(() => readSnapshot({ price_per_item: 1, list_price_per_item: a as never, offers_applied: b })).not.toThrow();
      expect(() => readSnapshot({ price_per_item: a as never, list_price_per_item: 1, offers_applied: b })).not.toThrow();
    }
    const frozen = freeze(snapLine('x'));
    expect(() => readSnapshot(frozen)).not.toThrow();
  });
});

/* ───────────────────────── explainOrderDiscounts, exact ───────────────────────── */

describe('explainOrderDiscounts from a stored snapshot', () => {
  it('names the stored offer with no context at all (no prices, no offers): exact, not inferred', () => {
    const r = explainOrderDiscounts(freeze(input()));
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]).toMatchObject({ kind: 'offer', key: OID_A, title: 'خصم الخريف', detail: 'خصم 15٪', amount: 66, copies: 11, inferred: false });
    expect(r.inferred).toBe(false);
    expect(r.offerSavings).toBe(66);
    expect(r.subtotal).toBe(440);
    expect(r.terms).toEqual([{ quantity: 11, unit: 40 }]);
    expect(r.lines.get('i1')).toEqual({
      itemId: 'i1', listUnit: 40, paidUnit: 34, quantity: 11, saved: 66, offerIds: [OID_A],
      offerDetails: [{ title: 'خصم الخريف', detail: 'خصم 15٪' }], exact: true,
    });
  });
  it('the stored name wins over today\'s name of the same offer, and an ended offer is still named', () => {
    const renamed = explainOrderDiscounts(input({ offers: [live({ name: 'اسم جديد تمامًا' })], prices: new Map([['v1', P40]]) }));
    expect(renamed.groups[0].title).toBe('خصم الخريف');
    const ended = explainOrderDiscounts(input({ offers: [live({ ends_at: '2026-12-05T00:00:00Z' })] }));
    expect(ended.groups[0]).toMatchObject({ title: 'خصم الخريف', inferred: false });
    const deleted = explainOrderDiscounts(input({ offers: [] }));
    expect(deleted.groups[0]).toMatchObject({ title: 'خصم الخريف', inferred: false });
  });
  it('the book\'s price changing later changes nothing (the old guess would have missed it)', () => {
    const r = explainOrderDiscounts(input({ prices: new Map([['v1', { base: 90, current: 90 }]]), offers: [live()] }));
    expect(r.groups[0]).toMatchObject({ amount: 66, inferred: false });
    expect(r.subtotal).toBe(440);
  });
  it('"no offer" stored: nothing is credited, even when a live offer would fit the price exactly', () => {
    const r = explainOrderDiscounts(input({
      items: [snapLine('i1', { list_price_per_item: 34, offers_applied: [] })],
      prices: new Map([['v1', P40]]), offers: [live()],
    }));
    expect(r.groups).toHaveLength(0);
    expect(r.offerSavings).toBe(0);
    expect(r.subtotal).toBe(374);
    expect(r.inferred).toBe(false);
    expect(r.lines.size).toBe(0);
  });
  it('an offer that took nothing off this copy is not shown as a discount', () => {
    const r = explainOrderDiscounts(input({ items: [snapLine('i1', { offers_applied: [pct(), free({ saved_per_item: 0 })] })] }));
    expect(r.groups.map((g) => g.key)).toEqual([OID_A]);
    expect(r.lines.get('i1')?.offerDetails).toHaveLength(1);
    expect(r.lines.get('i1')?.offerIds).toEqual([OID_A]);
    const none = explainOrderDiscounts(input({ items: [snapLine('i1', { list_price_per_item: 34, offers_applied: [pct({ saved_per_item: 0 }), free({ saved_per_item: 0 })] })] }));
    expect(none.groups).toHaveLength(0);
    expect(none.lines.size).toBe(0);
    expect(none.subtotal).toBe(374);
  });
  it('a price offer plus a free copy: two rows that add up to the whole price of the copy', () => {
    const r = explainOrderDiscounts(input({ items: [
      snapLine('paid', { quantity: 2, price_per_item: 34, list_price_per_item: 40, offers_applied: [pct()] }),
      snapLine('gift', { quantity: 1, price_per_item: 0, list_price_per_item: 40, offers_applied: [pct(), free()] }),
    ] }));
    const byKey = Object.fromEntries(r.groups.map((g) => [g.key, g]));
    expect(byKey[OID_A]).toMatchObject({ amount: 18, copies: 3, inferred: false });      // 3 copies × 6
    expect(byKey[OID_B]).toMatchObject({ amount: 34, copies: 1, title: 'اشتري ٢ والتالتة مجانًا', detail: 'نسخة مجانية', inferred: false });
    expect(r.offerSavings).toBe(52);                                                    // (40−34)×2 + 40
    expect(r.groups.reduce((s, g) => s + g.amount, 0)).toBe(r.offerSavings);
    expect(r.subtotal).toBe(120);                                                       // 3 copies × 40
    expect(r.terms).toEqual([{ quantity: 3, unit: 40 }]);
    expect(r.lines.get('gift')?.offerDetails.map((d) => d.detail)).toEqual(['خصم 15٪', 'نسخة مجانية']);
    expect(r.lines.get('gift')?.saved).toBe(40);
  });
  it('the rows always add up to the line, even when each offer\'s rounding is a piaster off', () => {
    const r = explainOrderDiscounts(input({ items: [snapLine('i1', {
      quantity: 3, list_price_per_item: 10, price_per_item: 6.67,
      offers_applied: [pct({ saved_per_item: 1.66, offer_id: OID_A }), free({ saved_per_item: 1.66, offer_id: OID_B })],
    })] }));
    expect(r.offerSavings).toBe(9.99);                                                  // 333 piasters × 3
    expect(Math.round(r.groups.reduce((s, g) => s + g.amount * 100, 0))).toBe(999);
    expect(r.subtotal).toBe(30);
  });
  it('money does not drift in floating point (33.33 − 26.66, three copies)', () => {
    const r = explainOrderDiscounts(input({ items: [snapLine('i1', { quantity: 3, list_price_per_item: 33.33, price_per_item: 26.66, offers_applied: [pct({ saved_per_item: 6.67 })] })] }));
    expect(r.offerSavings).toBe(20.01);
    expect(r.groups[0].amount).toBe(20.01);
    expect(r.subtotal).toBe(99.99);
  });
  it('a recorded discount_per_item still comes off the price, not out of the offer', () => {
    const r = explainOrderDiscounts(input({ items: [snapLine('i1', { quantity: 2, discount_per_item: 4 })] }));
    expect(r.offerSavings).toBe(12);
    expect(r.subtotal).toBe(2 * (34 - 4) + 12);        // paid + the offer's saving
    expect(r.terms).toEqual([{ quantity: 2, unit: 36 }]);
    expect(r.lines.get('i1')?.paidUnit).toBe(34);
  });
  it('the coupon is still exact and still added on top', () => {
    const r = explainOrderDiscounts(input({ coupon: { code: 'SAVE5', type: 'مبلغ ثابت', value: 5 }, discountAmount: 5 }));
    expect(r.groups.map((g) => g.kind)).toEqual(['offer', 'coupon']);
    expect(r.offerSavings).toBe(66);
    expect(r.couponAmount).toBe(5);
    expect(r.totalDiscount).toBe(71);
    expect(r.inferred).toBe(false);
  });
  it('a free-shipping coupon is unaffected', () => {
    const r = explainOrderDiscounts(input({ coupon: { code: 'SHIP', type: 'شحن مجاني', value: null }, discountAmount: 0 }));
    expect(r.freeShippingCoupon).toBe(true);
    expect(r.groups).toHaveLength(1);
  });
  it('offers of equal amount sort by title, bigger first', () => {
    const r = explainOrderDiscounts(input({ items: [
      snapLine('a', { quantity: 1, offers_applied: [pct({ offer_id: 'z', name: 'ب', saved_per_item: 6 })] }),
      snapLine('b', { quantity: 5, price_per_item: 30, list_price_per_item: 40, offers_applied: [pct({ offer_id: 'y', name: 'أ', saved_per_item: 10 })] }),
    ] }));
    expect(r.groups.map((g) => g.title)).toEqual(['أ', 'ب']);
  });
  it('a line with no quantity or a zero quantity is skipped', () => {
    const r = explainOrderDiscounts(input({ items: [snapLine('a', { quantity: 0 }), snapLine('b', { quantity: -3 }), snapLine('c', { quantity: 1 })] }));
    expect(r.units).toBe(1);
    expect(r.offerSavings).toBe(6);
  });
  it('the input is never changed', () => {
    expect(() => explainOrderDiscounts(freeze(input({ items: [snapLine('a'), oldLine('b')], offers: [live()], prices: new Map([['v1', P40]]) })))).not.toThrow();
  });
});

/* ───────────────────────── old and new lines together ───────────────────────── */

describe('explainOrderDiscounts: stored lines next to older lines', () => {
  const ctx = { prices: new Map([['v1', P40]]), offers: [live()] };
  it('the same offer on a stored line and an inferred line is one row, marked as partly inferred', () => {
    const r = explainOrderDiscounts(input({ items: [snapLine('new', { quantity: 2 }), oldLine('old', { quantity: 3 })], ...ctx }));
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]).toMatchObject({ key: OID_A, amount: 30, copies: 5, inferred: true });
    expect(r.lines.get('new')?.exact).toBe(true);
    expect(r.lines.get('old')?.exact).toBe(false);
    expect(r.inferred).toBe(true);
  });
  it('the order of the lines does not matter', () => {
    const a = explainOrderDiscounts(input({ items: [snapLine('new', { quantity: 2 }), oldLine('old', { quantity: 3 })], ...ctx }));
    const b = explainOrderDiscounts(input({ items: [oldLine('old', { quantity: 3 }), snapLine('new', { quantity: 2 })], ...ctx }));
    expect(b.groups[0]).toMatchObject({ amount: a.groups[0].amount, copies: a.groups[0].copies, inferred: true });
    expect(b.offerSavings).toBe(a.offerSavings);
  });
  it('different offers: the stored one stays exact, only the inferred one is marked', () => {
    const r = explainOrderDiscounts(input({
      items: [snapLine('new', { quantity: 1, offers_applied: [pct({ offer_id: 'other', name: 'عرض آخر' })] }), oldLine('old', { quantity: 2 })], ...ctx,
    }));
    const byKey = Object.fromEntries(r.groups.map((g) => [g.key, g]));
    expect(byKey.other.inferred).toBe(false);
    expect(byKey[OID_A].inferred).toBe(true);
    expect(r.inferred).toBe(true);
  });
  it('a stored line with nothing wrong does not turn an all-stored order into a guess', () => {
    const r = explainOrderDiscounts(input({ items: [snapLine('a'), snapLine('b', { quantity: 1, list_price_per_item: 34, offers_applied: [] })] }));
    expect(r.inferred).toBe(false);
  });
  it('a snapshot that does not add up falls back to inference (and says so)', () => {
    const r = explainOrderDiscounts(input({ items: [snapLine('i1', { offers_applied: [pct({ saved_per_item: 1 })] })], ...ctx }));
    expect(r.groups[0]).toMatchObject({ amount: 66, inferred: true });
    expect(r.lines.get('i1')?.exact).toBe(false);
  });
  it('a snapshot that does not add up and no matching offer: no discount is invented', () => {
    const r = explainOrderDiscounts(input({ items: [snapLine('i1', { offers_applied: [pct({ saved_per_item: 1 })] })] }));
    expect(r.groups).toHaveLength(0);
    expect(r.offerSavings).toBe(0);
    expect(r.subtotal).toBe(374);
  });
});

describe('candidateOffers skips what the snapshot already explains', () => {
  const ctx = { createdAt: T, prices: new Map([['v1', P40]]), offers: [live()] };
  it('asks about nothing when every line was stored', () => {
    expect(candidateOffers({ items: [snapLine('a'), snapLine('b')], ...ctx })).toEqual([]);
  });
  it('still asks about an older line', () => {
    expect(candidateOffers({ items: [snapLine('a'), oldLine('b')], ...ctx }).map((o) => o.id)).toEqual([OID_A]);
  });
});

/* ───────────────────────── 3 000 random orders ───────────────────────── */

describe('invariants over random stored orders', () => {
  // small seeded generator: the same orders every run
  let seed = 20261211;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const pick = <V,>(a: readonly V[]): V => a[Math.floor(rnd() * a.length)];

  it('groups add up to the savings, the subtotal is the copies at list price, nothing is NaN', () => {
    for (let n = 0; n < 3000; n++) {
      const items: DiscountItem[] = [];
      let expectSaved = 0;
      let expectPaid = 0;
      const lineCount = 1 + Math.floor(rnd() * 5);
      for (let i = 0; i < lineCount; i++) {
        const qty = 1 + Math.floor(rnd() * 7);
        const listC = 100 + Math.floor(rnd() * 20000);                  // piasters
        const k = Math.floor(rnd() * 4);                                 // 0..3 offers on the copy
        let remaining = listC;
        const offers: Record<string, unknown>[] = [];
        for (let j = 0; j < k; j++) {
          const cut = j === k - 1 && rnd() < 0.5 ? remaining : Math.floor(rnd() * remaining * 0.6);
          remaining -= cut;
          offers.push({ offer_id: pick([OID_A, OID_B, `o${j}`]), name: pick(['أ', 'ب', 'ج']), kind: pick(['percent', 'amount', 'buy_get']), saved_per_item: cut / 100 });
        }
        const price = remaining / 100;
        items.push({ id: `i${i}`, variant_id: 'v1', quantity: qty, price_per_item: price, discount_per_item: 0, list_price_per_item: listC / 100, offers_applied: offers });
        const saved = (listC - remaining) * qty;
        expectSaved += k > 0 ? saved : 0;
        expectPaid += remaining * qty;
      }
      const r = explainOrderDiscounts(freeze({ items, createdAt: T, prices: new Map(), offers: [], coupon: null, discountAmount: 0, currency: 'ج.م' }));
      const groupsCents = Math.round(r.groups.reduce((s, g) => s + g.amount * 100, 0));
      expect(Math.round(r.offerSavings * 100)).toBe(expectSaved);
      expect(groupsCents).toBe(expectSaved);
      expect(Math.round(r.subtotal * 100)).toBe(expectPaid + expectSaved);
      expect(r.inferred).toBe(false);
      for (const v of [r.offerSavings, r.subtotal, r.totalDiscount, ...r.groups.map((g) => g.amount)]) expect(Number.isFinite(v)).toBe(true);
      expect(Math.round(r.totalDiscount * 100)).toBe(expectSaved);
    }
  });
});

import { describe, expect, it } from 'vitest';
import {
  candidateOffers, cents, couponDetail, explainOrderDiscounts, offerLabel, offerRunningAt, offerUnitCents, offersMatchingPrice,
  percentOffCents, subtotalExplanation,
  type BreakdownInput, type DiscountItem, type OfferForOrder, type VariantPrices,
} from './orderDiscounts';

// Synthetic data only: invented books, ids and prices. The rules under test are the database's own (offer_price_from / apply_offers),
// so the arithmetic is also checked against an independent reference written with exact whole-number (BigInt) maths.

const T = '2026-12-09T11:31:14Z';
const START = '2026-12-04T22:00:00Z';
const END = '2026-12-25T21:59:00Z';

const offer = (over: Partial<OfferForOrder> = {}): OfferForOrder => ({
  id: 'o-15', name: 'عرض تجريبي ١٥', kind: 'percent', value: 15, get_discount: null, starts_at: START, ends_at: END, include_digital: false,
  coverage: new Set(['v1']), ...over,
});
const line = (id: string, over: Partial<DiscountItem> = {}): DiscountItem => ({
  id, variant_id: 'v1', quantity: 11, price_per_item: 34, discount_per_item: 0, ...over,
});
const P40: VariantPrices = { base: 40, current: 40 };
const input = (over: Partial<BreakdownInput> = {}): BreakdownInput => ({
  items: [line('i1')], createdAt: T, prices: new Map([['v1', P40]]), offers: [offer()], coupon: null, discountAmount: 0, currency: 'ج.م', ...over,
});

/** Deep-freezes what goes in, so a function that changes its input throws. */
function freeze<V>(v: V): V {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    if (v instanceof Map) { v.forEach((x, k) => { freeze(x); freeze(k); }); }
    else if (v instanceof Set) { v.forEach((x) => freeze(x)); }
    else Object.values(v as Record<string, unknown>).forEach(freeze);
  }
  return v;
}

/* ───────────────────────── the money in whole piasters ───────────────────────── */

describe('cents / percentOffCents', () => {
  it('prints-equal prices are equal piasters (no float drift)', () => {
    expect(cents(19.99)).toBe(1999);
    expect(cents(0.1 + 0.2)).toBe(30);
    expect(cents('34.00')).toBe(3400);
  });
  it.each([NaN, Infinity, -Infinity, null, undefined, 'abc', {}, []])('garbage %p is 0, never NaN', (v) => {
    expect(cents(v)).toBe(0);
  });
  it('halves go UP, like numeric round(): 0.10 less 5% is 0.10 (0.095), not 0.09', () => {
    expect(percentOffCents(10, 5)).toBe(10);
    expect(percentOffCents(30, 5)).toBe(29);          // 28.5 → 29
    expect(percentOffCents(1999, 15)).toBe(1699);     // 1699.15
    expect(percentOffCents(4000, 15)).toBe(3400);
    expect(percentOffCents(1000, 33.33)).toBe(667);
    expect(percentOffCents(1000, 100)).toBe(0);
  });
});

/* ───────────────────────── when an offer was running ───────────────────────── */

describe('offerRunningAt', () => {
  const o = { starts_at: START, ends_at: END };
  it('starts inclusive, ends exclusive', () => {
    expect(offerRunningAt(o, START)).toBe(true);
    expect(offerRunningAt(o, '2026-12-04T21:59:59Z')).toBe(false);
    expect(offerRunningAt(o, '2026-12-25T21:58:59Z')).toBe(true);
    expect(offerRunningAt(o, END)).toBe(false);
  });
  it('no end date = still running; an unreadable date never counts as running', () => {
    expect(offerRunningAt({ starts_at: START, ends_at: null }, '2030-01-01T00:00:00Z')).toBe(true);
    expect(offerRunningAt({ starts_at: 'garbage', ends_at: null }, T)).toBe(false);
    expect(offerRunningAt({ starts_at: START, ends_at: 'garbage' }, T)).toBe(false);
    expect(offerRunningAt(o, 'garbage')).toBe(false);
    expect(offerRunningAt(o, null)).toBe(false);
    expect(offerRunningAt(o, undefined)).toBe(false);
    expect(offerRunningAt({ starts_at: '', ends_at: null }, T)).toBe(false);
  });
  it('compares instants, not text: +02:00 offsets and a Z time are the same moment', () => {
    expect(offerRunningAt({ starts_at: '2026-12-05T00:00:00+02:00', ends_at: null }, '2026-12-04T22:00:00Z')).toBe(true);
    expect(offerRunningAt({ starts_at: '2026-12-05T00:00:00+02:00', ends_at: null }, '2026-12-04T21:59:59Z')).toBe(false);
  });
});

/* ───────────────────────── what an offer charges ───────────────────────── */

describe('offerUnitCents', () => {
  it('percent: 15% of 40 is 34', () => expect(offerUnitCents({ kind: 'percent', value: 15, get_discount: null }, 40, 40)).toBe(3400));
  it('amount: 46 off 100 is 54', () => expect(offerUnitCents({ kind: 'amount', value: 46, get_discount: null }, 100, 100)).toBe(5400));
  it('never below one pound, whatever the offer takes off', () => {
    expect(offerUnitCents({ kind: 'percent', value: 99, get_discount: null }, 5, 5)).toBe(100);
    expect(offerUnitCents({ kind: 'percent', value: 100, get_discount: null }, 40, 40)).toBe(100);
    expect(offerUnitCents({ kind: 'amount', value: 500, get_discount: null }, 40, 40)).toBe(100);
  });
  it('never above the price it started from: a sale already lower than the offer wins', () => {
    expect(offerUnitCents({ kind: 'percent', value: 15, get_discount: null }, 40, 30)).toBe(3000);
    expect(offerUnitCents({ kind: 'amount', value: 2, get_discount: null }, 40, 30)).toBe(3000);
  });
  it('a copy with no usable list price is not discounted at all (the database gives the price back)', () => {
    expect(offerUnitCents({ kind: 'percent', value: 15, get_discount: null }, 0, 40)).toBe(4000);
    expect(offerUnitCents({ kind: 'amount', value: 5, get_discount: null }, -3, 40)).toBe(4000);
  });
  it('the list price falls back to the starting price when it is missing', () => {
    expect(offerUnitCents({ kind: 'percent', value: 15, get_discount: null }, null, 40)).toBe(3400);
    expect(offerUnitCents({ kind: 'percent', value: 15, get_discount: null }, 40, null)).toBe(3400);
  });
  it('buy_get: a free copy costs 0, a half-price copy half', () => {
    expect(offerUnitCents({ kind: 'buy_get', value: null, get_discount: 100 }, 40, 40)).toBe(0);
    expect(offerUnitCents({ kind: 'buy_get', value: null, get_discount: 150 }, 40, 40)).toBe(0);
    expect(offerUnitCents({ kind: 'buy_get', value: null, get_discount: 50 }, 40, 40)).toBe(2000);
    expect(offerUnitCents({ kind: 'buy_get', value: null, get_discount: 50 }, 33, 33)).toBe(1650);
  });
  it.each([
    [{ kind: 'percent', value: 0, get_discount: null }],
    [{ kind: 'percent', value: -5, get_discount: null }],
    [{ kind: 'percent', value: 101, get_discount: null }],
    [{ kind: 'percent', value: null, get_discount: null }],
    [{ kind: 'percent', value: NaN, get_discount: null }],
    [{ kind: 'amount', value: 0, get_discount: null }],
    [{ kind: 'amount', value: Infinity, get_discount: null }],
    [{ kind: 'buy_get', value: null, get_discount: 0 }],
    [{ kind: 'buy_get', value: null, get_discount: null }],
    [{ kind: 'bogus', value: 10, get_discount: 10 }],
    [{ kind: '', value: 10, get_discount: 10 }],
  ])('an offer that cannot be worked out (%j) matches nothing', (o) => {
    expect(offerUnitCents(o as never, 40, 40)).toBeNull();
  });
  it('a copy without any price cannot be worked out', () => {
    expect(offerUnitCents({ kind: 'percent', value: 15, get_discount: null }, null, null)).toBeNull();
    expect(offerUnitCents({ kind: 'percent', value: 15, get_discount: null }, 0, 0)).toBeNull();
    expect(offerUnitCents({ kind: 'percent', value: 15, get_discount: null }, NaN, NaN)).toBeNull();
  });
  it('strings are never trusted as numbers (the caller turns them into numbers first)', () => {
    expect(offerUnitCents({ kind: 'percent', value: '15' as never, get_discount: null }, 40, 40)).toBeNull();
    expect(offerUnitCents({ kind: 'percent', value: 15, get_discount: null }, '40' as never, '40' as never)).toBeNull();
  });
});

/** A reference written differently on purpose: BigInt rationals, no floats, the rules straight from apply_offers' SQL. */
function referencePercent(baseCents: number, curCents: number, pctBp: number): number {
  const b = BigInt(baseCents), c = BigInt(curCents), bp = BigInt(pctBp);
  const exact = b * (10_000n - bp);                 // price × 10000, in piasters
  const rounded = (exact + 5_000n) / 10_000n;        // half up (all values are positive)
  const floored = rounded < 100n ? 100n : rounded;   // GREATEST(…, 1)
  return Number(floored < c ? floored : c);          // LEAST(current, …)
}
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('offerUnitCents against an independent reference (20 000 random prices and offers)', () => {
  it('percent matches the exact rational maths to the piaster, including every rounding tie', () => {
    const rnd = mulberry32(20261209);
    let ties = 0;
    for (let n = 0; n < 20_000; n++) {
      const baseC = 100 + Math.floor(rnd() * 99_900);                      // 1.00 .. 999.99
      const saleC = rnd() < 0.3 ? Math.max(100, baseC - Math.floor(rnd() * 3_000)) : baseC;   // sometimes a sale price below the list price
      const pctBp = (1 + Math.floor(rnd() * 99)) * (rnd() < 0.5 ? 100 : 1) + (rnd() < 0.5 ? 0 : Math.floor(rnd() * 100) * (rnd() < 0.5 ? 1 : 0));
      const bp = Math.min(Math.max(pctBp, 1), 10_000);
      if ((baseC * (10_000 - bp)) % 10_000 === 5_000) ties++;
      const got = offerUnitCents({ kind: 'percent', value: bp / 100, get_discount: null }, baseC / 100, saleC / 100);
      expect(got, `base ${baseC} sale ${saleC} bp ${bp}`).toBe(referencePercent(baseC, saleC, bp));
    }
    expect(ties).toBeGreaterThan(50);     // the sample really contains halves, the case floats get wrong
  });
  it('amount matches: never below 1.00, never above the price it started from', () => {
    const rnd = mulberry32(7);
    for (let n = 0; n < 5_000; n++) {
      const baseC = 100 + Math.floor(rnd() * 50_000);
      const amtC = 1 + Math.floor(rnd() * 60_000);
      const got = offerUnitCents({ kind: 'amount', value: amtC / 100, get_discount: null }, baseC / 100, baseC / 100);
      expect(got).toBe(Math.min(baseC, Math.max(baseC - amtC, 100)));
    }
  });
  it('the result is always a whole number of piasters inside [0, price]', () => {
    const rnd = mulberry32(99);
    for (let n = 0; n < 5_000; n++) {
      const priceC = 100 + Math.floor(rnd() * 80_000);
      for (const o of [
        { kind: 'percent', value: 1 + rnd() * 99, get_discount: null },
        { kind: 'amount', value: 1 + rnd() * 500, get_discount: null },
        { kind: 'buy_get', value: null, get_discount: 1 + rnd() * 120 },
      ]) {
        const got = offerUnitCents(o, priceC / 100, priceC / 100) as number;
        expect(Number.isInteger(got)).toBe(true);
        expect(got).toBeGreaterThanOrEqual(0);
        expect(got).toBeLessThanOrEqual(priceC);
      }
    }
  });
});

/* ───────────────────────── the order: which offer, how much ───────────────────────── */

describe('explainOrderDiscounts: the real-shaped case (11 copies at 40, charged 34, 15% offer)', () => {
  const r = explainOrderDiscounts(freeze(input()));
  it('names the offer, its amount and the copies', () => {
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]).toMatchObject({ kind: 'offer', title: 'عرض تجريبي ١٥', detail: 'خصم 15٪', amount: 66, copies: 11, inferred: true });
    expect(r.inferred).toBe(true);
  });
  it('the subtotal is the price BEFORE the offer, the discount is the difference, the total is unchanged', () => {
    expect(r.subtotal).toBe(440);
    expect(r.offerSavings).toBe(66);
    expect(r.totalDiscount).toBe(66);
    expect(r.subtotal - r.totalDiscount + 130).toBe(504);           // + shipping = what was charged
  });
  it('the line knows its list and paid price', () => {
    expect(r.lines.get('i1')).toEqual({
      itemId: 'i1', listUnit: 40, paidUnit: 34, quantity: 11, saved: 66, offerIds: ['o-15'],
      offerDetails: [{ title: 'عرض تجريبي ١٥', detail: 'خصم 15٪' }], exact: false,
    });
  });
  it('the subtotal is explained as copies × the single price', () => {
    expect(r.terms).toEqual([{ quantity: 11, unit: 40 }]);
    expect(subtotalExplanation(r, 'ج.م')).toBe('11 نسخة × 40 ج.م');
  });
});

describe('explainOrderDiscounts: no discount without STRONG evidence', () => {
  const none = (over: Partial<BreakdownInput>) => {
    const r = explainOrderDiscounts(freeze(input(over)));
    expect(r.groups).toEqual([]);
    expect(r.offerSavings).toBe(0);
    expect(r.subtotal).toBe(374);                       // what was charged, untouched
    expect(r.lines.size).toBe(0);
    expect(r.inferred).toBe(false);
    expect(r.terms).toEqual([{ quantity: 11, unit: 34 }]);
    return r;
  };
  it('the offer does not cover this copy', () => { none({ offers: [offer({ coverage: new Set(['other']) })] }); });
  it('coverage was never asked (null / missing) counts as covering nothing', () => {
    none({ offers: [offer({ coverage: null })] });
    none({ offers: [offer({ coverage: undefined })] });
  });
  it('the offer had not started / had ended / ended at that very second', () => {
    none({ createdAt: '2026-12-04T21:59:59Z' });
    none({ createdAt: '2026-12-26T00:00:00Z' });
    none({ createdAt: END });
  });
  it('the offer gives a different price (one piaster off is enough), but a percentage that rounds to the same piaster is the same price', () => {
    none({ offers: [offer({ value: 15.5 })] });         // 33.80
    none({ offers: [offer({ value: 14 })] });           // 34.40
    const r = explainOrderDiscounts(freeze(input({ items: [line('i1', { price_per_item: 34.01 })] })));
    expect(r.groups).toEqual([]);
    // 15.01% of 40.00 is 33.996, which is 34.00: the database cannot tell it from 15% either, so it is attributed
    expect(explainOrderDiscounts(freeze(input({ offers: [offer({ value: 15.01 })] }))).groups).toHaveLength(1);
  });
  it('the price list changed since (list price now 45): 15% of 45 is not 34', () => {
    none({ prices: new Map([['v1', { base: 45, current: 45 }]]) });
  });
  it('the price list is unknown / the copy is gone', () => {
    none({ prices: new Map() });
    none({ items: [line('i1', { variant_id: null })] });
    none({ items: [line('i1', { variant_id: '' })] });
  });
  it('the line was charged the full price (or more): nothing was marked down', () => {
    const r = explainOrderDiscounts(freeze(input({ items: [line('i1', { price_per_item: 40 })] })));
    expect(r.groups).toEqual([]);
    expect(r.subtotal).toBe(440);
    const up = explainOrderDiscounts(freeze(input({ items: [line('i1', { price_per_item: 50 })] })));
    expect(up.groups).toEqual([]);
  });
  it('an offer of an unknown kind, or with a broken value, never matches', () => {
    none({ offers: [offer({ kind: 'mystery' })] });
    none({ offers: [offer({ value: null })] });
    none({ offers: [offer({ value: NaN })] });
  });
  it('no offers at all', () => { none({ offers: [] }); });
});

describe('explainOrderDiscounts: prices the order function may have started from', () => {
  it('on the channel a sale is not for, the copy started from its list price (alsoCurrent)', () => {
    // list 40, sale 30 (website only): the app buyer started from 40 → 34 under 15%. From 30 the offer would give 30, not 34.
    const prices = new Map([['v1', { base: 40, current: 30, alsoCurrent: [40] }]]);
    const r = explainOrderDiscounts(freeze(input({ prices })));
    expect(r.lines.get('i1')).toMatchObject({ listUnit: 40, paidUnit: 34, saved: 66 });
  });
  it('when two starting prices both explain the charge, the LOWER is taken: the smaller discount is claimed, never a bigger one', () => {
    // list 40, sale 36: from 36 the offer gives 34 (saves 2), from 40 it gives 34 too (saves 6). Which buyer it was is unknown.
    const prices = new Map([['v1', { base: 40, current: 36, alsoCurrent: [40] }]]);
    const r = explainOrderDiscounts(freeze(input({ prices })));
    expect(r.lines.get('i1')).toMatchObject({ listUnit: 36, paidUnit: 34, saved: 22 });
    const swapped = explainOrderDiscounts(freeze(input({ prices: new Map([['v1', { base: 40, current: 40, alsoCurrent: [36] }]]) })));
    expect(swapped.lines.get('i1')).toMatchObject({ listUnit: 36, saved: 22 });
  });
  it('a sale price below the offer price means the offer gave nothing: no attribution', () => {
    const r = explainOrderDiscounts(freeze(input({
      items: [line('i1', { price_per_item: 30 })],
      prices: new Map([['v1', { base: 40, current: 30 }]]),
    })));
    expect(r.groups).toEqual([]);
  });
  it('the offer is worked out from the LIST price but starts from the sale price', () => {
    // list 50, sale 45, offer 20% of list = 40 → charged 40, saved 5 per copy (not 10)
    const r = explainOrderDiscounts(freeze(input({
      items: [line('i1', { quantity: 2, price_per_item: 40 })],
      prices: new Map([['v1', { base: 50, current: 45 }]]),
      offers: [offer({ value: 20 })],
    })));
    expect(r.lines.get('i1')).toMatchObject({ listUnit: 45, paidUnit: 40, saved: 10 });
    expect(r.subtotal).toBe(90);
  });
});

describe('explainOrderDiscounts: «buy N get M free» (the free copy is its own line)', () => {
  const buyGet = offer({ id: 'bg', name: 'اشترِ ٢ والتالتة مجانًا', kind: 'buy_get', value: null, get_discount: 100 });
  const items = [line('paid', { quantity: 4, price_per_item: 40 }), line('free', { quantity: 2, price_per_item: 0 })];
  const r = explainOrderDiscounts(freeze(input({ items, offers: [buyGet] })));
  it('only the free copies are the offer; the paid lines are not touched', () => {
    expect([...r.lines.keys()]).toEqual(['free']);
    expect(r.groups[0]).toMatchObject({ title: 'اشترِ ٢ والتالتة مجانًا', detail: 'نسخة مجانية', amount: 80, copies: 2 });
    expect(r.offerSavings).toBe(80);
  });
  it('six copies at 40 are the subtotal, in ONE term', () => {
    expect(r.subtotal).toBe(240);
    expect(r.units).toBe(6);
    expect(r.terms).toEqual([{ quantity: 6, unit: 40 }]);
    expect(subtotalExplanation(r, 'ج.م')).toBe('6 نسخة × 40 ج.م');
  });
  it('a half-price copy is attributed too', () => {
    const half = explainOrderDiscounts(freeze(input({
      items: [line('half', { quantity: 1, price_per_item: 20 })],
      offers: [offer({ kind: 'buy_get', value: null, get_discount: 50 })],
    })));
    expect(half.groups[0]).toMatchObject({ detail: 'نسخة بخصم 50٪', amount: 20 });
  });
  it('a free line is NOT an offer when no running offer covers it (e.g. a gift added by hand)', () => {
    const gift = explainOrderDiscounts(freeze(input({ items, offers: [] })));
    expect(gift.groups).toEqual([]);
    expect(gift.subtotal).toBe(160);
  });
});

describe('explainOrderDiscounts: several offers, several lines', () => {
  const prices = new Map<string, VariantPrices>([['v1', { base: 40, current: 40 }], ['v2', { base: 100, current: 100 }], ['v3', { base: 55, current: 55 }]]);
  const offers = [
    offer({ id: 'pct', name: 'ب', coverage: new Set(['v1']) }),
    offer({ id: 'amt', name: 'أ', kind: 'amount', value: 46, coverage: new Set(['v2']) }),
  ];
  const items = [
    line('a', { variant_id: 'v1', quantity: 3, price_per_item: 34 }),
    line('b', { variant_id: 'v2', quantity: 2, price_per_item: 54 }),
    line('c', { variant_id: 'v3', quantity: 1, price_per_item: 55 }),
  ];
  const r = explainOrderDiscounts(freeze(input({ items, prices, offers })));
  it('one row per offer, the biggest first, each with its own amount and copies', () => {
    expect(r.groups.map((g) => [g.title, g.amount, g.copies])).toEqual([['أ', 92, 2], ['ب', 18, 3]]);
    expect(r.offerSavings).toBe(110);
  });
  it('the subtotal adds every line at its price before the offer', () => {
    expect(r.subtotal).toBe(3 * 40 + 2 * 100 + 55);
    expect(r.terms).toEqual([{ quantity: 3, unit: 40 }, { quantity: 2, unit: 100 }, { quantity: 1, unit: 55 }]);
    expect(subtotalExplanation(r, 'ج.م')).toBe('3 × 40 + 2 × 100 + 1 × 55 ج.م');
  });
  it('more than three different prices is not spelled out', () => {
    const many = explainOrderDiscounts(freeze(input({
      items: [1, 2, 3, 4].map((n) => line(`x${n}`, { variant_id: `w${n}`, quantity: n, price_per_item: 10 * n })),
      prices: new Map([1, 2, 3, 4].map((n) => [`w${n}`, { base: 10 * n, current: 10 * n }] as const)),
      offers: [],
    })));
    expect(many.terms).toBeNull();
    expect(subtotalExplanation(many, 'ج.م')).toBe('10 نسخة');
    expect(many.units).toBe(10);
  });
  it('two lines at the same price share one term', () => {
    const same = explainOrderDiscounts(freeze(input({
      items: [line('a', { variant_id: 'v1', quantity: 2, price_per_item: 40 }), line('b', { variant_id: 'v3', quantity: 3, price_per_item: 40 })],
      prices: new Map([['v1', { base: 40, current: 40 }], ['v3', { base: 40, current: 40 }]]), offers: [],
    })));
    expect(same.terms).toEqual([{ quantity: 5, unit: 40 }]);
  });
  it('the order of the offers in the list never changes the answer', () => {
    const swapped = explainOrderDiscounts(freeze(input({ items, prices, offers: [...offers].reverse() })));
    expect(JSON.stringify([...swapped.lines], null, 0)).toBe(JSON.stringify([...r.lines], null, 0));
    expect(swapped.groups).toEqual(r.groups);
  });
});

describe('explainOrderDiscounts: two offers that both explain the price', () => {
  const a = offer({ id: 'a', name: 'عرض ب' });
  const b = offer({ id: 'b', name: 'عرض أ', value: 15 });
  it('are named together, in a fixed order, as one row (not counted twice)', () => {
    const r1 = explainOrderDiscounts(freeze(input({ offers: [a, b] })));
    const r2 = explainOrderDiscounts(freeze(input({ offers: [b, a] })));
    expect(r1.groups).toHaveLength(1);
    expect(r1.groups[0].title).toBe('عرض أ / عرض ب');
    expect(r1.groups[0].amount).toBe(66);          // NOT 132
    expect(r1.offerSavings).toBe(66);
    expect(r2.groups).toEqual(r1.groups);
  });
});

describe('explainOrderDiscounts: a discount the line carries itself (discount_per_item)', () => {
  it('stays a plain reduction of the subtotal and is never mistaken for an offer', () => {
    const r = explainOrderDiscounts(freeze(input({ items: [line('i1', { quantity: 2, price_per_item: 60, discount_per_item: 10 })], offers: [] })));
    expect(r.subtotal).toBe(100);
    expect(r.groups).toEqual([]);
    expect(r.terms).toEqual([{ quantity: 2, unit: 50 }]);
  });
  it('with an offer on top, the list price is still reduced by it', () => {
    const r = explainOrderDiscounts(freeze(input({ items: [line('i1', { quantity: 2, price_per_item: 34, discount_per_item: 4 })] })));
    expect(r.lines.get('i1')).toMatchObject({ listUnit: 40, paidUnit: 34, saved: 12 });
    expect(r.subtotal).toBe(2 * 36);               // list 40 less the recorded 4, per copy
    expect(r.subtotal - r.offerSavings).toBe(60);  // … less the offer's 12 is what was paid: (34 − 4) × 2
    expect(r.terms).toEqual([{ quantity: 2, unit: 36 }]);
  });
});

describe('explainOrderDiscounts: the coupon (exact, from what the order stored)', () => {
  const base = { items: [line('i1', { price_per_item: 100, quantity: 2 })], offers: [], prices: new Map<string, VariantPrices>() };
  it('a percentage coupon', () => {
    const r = explainOrderDiscounts(freeze(input({ ...base, coupon: { code: 'FATH10', type: 'نسبة', value: 10 }, discountAmount: 20 })));
    expect(r.groups).toEqual([{ key: 'coupon', kind: 'coupon', title: 'كوبون «FATH10»', detail: 'خصم 10٪ من المجموع', amount: 20, inferred: false, copies: 0 }]);
    expect(r.couponAmount).toBe(20);
    expect(r.totalDiscount).toBe(20);
    expect(r.inferred).toBe(false);
  });
  it('a fixed coupon, a one-book coupon', () => {
    expect(couponDetail({ type: 'مبلغ ثابت', value: 25 }, 'ج.م')).toBe('خصم 25 ج.م');
    expect(couponDetail({ type: 'خصم منتج', value: 25 }, 'ج.م')).toBe('خصم على كتاب محدد');
    expect(couponDetail({ type: 'شحن مجاني' }, 'ج.م')).toBe('شحن مجاني');
    expect(couponDetail({ type: 'نسبة', value: null }, 'ج.م')).toBe('خصم نسبة');
    expect(couponDetail({ type: 'شىء غريب' }, 'ج.م')).toBe('خصم');
    expect(couponDetail(null, 'ج.م')).toBe('كوبون');
  });
  it('a free-shipping coupon takes nothing off the subtotal: it only flags the shipping', () => {
    const r = explainOrderDiscounts(freeze(input({ ...base, coupon: { code: 'SHIPFREE', type: 'شحن مجاني', value: 0 }, discountAmount: 0 })));
    expect(r.groups).toEqual([]);
    expect(r.freeShippingCoupon).toBe(true);
    expect(r.totalDiscount).toBe(0);
  });
  it('an amount with no coupon row (the coupon was deleted) is still shown, without a code', () => {
    const r = explainOrderDiscounts(freeze(input({ ...base, coupon: null, discountAmount: 15 })));
    expect(r.groups[0]).toMatchObject({ title: 'خصم على الطلب', amount: 15, kind: 'coupon' });
  });
  it.each([0, -5, NaN, Infinity, null, undefined, 'x'])('a coupon amount of %p is no discount (never negative, never NaN)', (amt) => {
    const r = explainOrderDiscounts(freeze(input({ ...base, coupon: { code: 'X', type: 'نسبة', value: 10 }, discountAmount: amt as never })));
    expect(r.groups).toEqual([]);
    expect(r.couponAmount).toBe(0);
    expect(Number.isFinite(r.totalDiscount)).toBe(true);
  });
  it('an offer AND a coupon are two rows that add up', () => {
    const r = explainOrderDiscounts(freeze(input({ coupon: { code: 'CP', type: 'مبلغ ثابت', value: 20 }, discountAmount: 20 })));
    expect(r.groups.map((g) => g.kind)).toEqual(['offer', 'coupon']);
    expect(r.totalDiscount).toBe(86);
    expect(r.subtotal - r.totalDiscount + 130).toBe(484);
  });
  it('a hostile coupon code stays plain text (the page renders it as text, never as markup)', () => {
    const code = '<img src=x onerror=alert(1)>"\'`${7*7}';
    const r = explainOrderDiscounts(freeze(input({ ...base, coupon: { code, type: 'نسبة', value: 10 }, discountAmount: 20 })));
    expect(r.groups[0].title).toBe(`كوبون «${code}»`);
  });
});

describe('explainOrderDiscounts: garbage in, never a crash or a NaN out', () => {
  it('empty order', () => {
    const r = explainOrderDiscounts(freeze(input({ items: [] })));
    expect(r).toMatchObject({ subtotal: 0, units: 0, totalDiscount: 0, terms: [], inferred: false });
    expect(subtotalExplanation(r, 'ج.م')).toBe('0 نسخة');
  });
  it.each([0, -3, NaN, 0.4, null, undefined, 'x'])('a line with quantity %p is ignored', (q) => {
    const r = explainOrderDiscounts(freeze(input({ items: [line('i1', { quantity: q as never })] })));
    expect(r.units).toBe(0);
    expect(r.subtotal).toBe(0);
  });
  it('a fractional quantity is floored, never rounded up', () => {
    expect(explainOrderDiscounts(freeze(input({ items: [line('i1', { quantity: 2.9 })] }))).units).toBe(2);
  });
  it('NaN / negative / missing prices never poison the totals', () => {
    const r = explainOrderDiscounts(freeze(input({ items: [line('i1', { price_per_item: NaN }), line('i2', { price_per_item: 10, discount_per_item: NaN })], offers: [] })));
    expect(Number.isFinite(r.subtotal)).toBe(true);
    expect(r.subtotal).toBe(110);
  });
  it('a price list with garbage (strings, NaN, zero) matches nothing', () => {
    for (const p of [{ base: NaN, current: NaN }, { base: 0, current: 0 }, { base: null, current: null }, { base: '40' as never, current: '40' as never }]) {
      const r = explainOrderDiscounts(freeze(input({ prices: new Map([['v1', p]]) })));
      expect(r.groups).toEqual([]);
      expect(r.subtotal).toBe(374);
    }
  });
  it('an unreadable order date finds no offer (an offer is never guessed)', () => {
    for (const createdAt of [null, undefined, '', 'yesterday']) {
      expect(explainOrderDiscounts(freeze(input({ createdAt }))).groups).toEqual([]);
    }
  });
  it('does not change what it is given and gives the same answer twice', () => {
    const i = freeze(input());
    expect(JSON.stringify([...explainOrderDiscounts(i).lines])).toBe(JSON.stringify([...explainOrderDiscounts(i).lines]));
  });
});

/* ───────────────────────── asking the database only what is needed ───────────────────────── */

describe('candidateOffers / offersMatchingPrice', () => {
  const offers = [offer({ id: 'hit' }), offer({ id: 'wrong-price', value: 20 }), offer({ id: 'ended', ends_at: '2026-12-05T00:00:00Z' }), offer({ id: 'junk', kind: 'x' })];
  it('keeps only the offers that explain a price by date and arithmetic', () => {
    const c = candidateOffers({ items: [line('i1')], createdAt: T, prices: new Map([['v1', P40]]), offers });
    expect(c.map((o) => o.id)).toEqual(['hit']);
  });
  it('asks nothing for lines with no variant, zero copies, or an unknown price list', () => {
    expect(candidateOffers({ items: [line('i1', { variant_id: null }), line('i2', { quantity: 0 }), line('i3', { variant_id: 'zzz' })], createdAt: T, prices: new Map([['v1', P40]]), offers })).toEqual([]);
  });
  it('a line charged the full price never asks about offers', () => {
    expect(candidateOffers({ items: [line('i1', { price_per_item: 40 })], createdAt: T, prices: new Map([['v1', P40]]), offers })).toEqual([]);
  });
  it('offersMatchingPrice reports where the line started from', () => {
    const m = offersMatchingPrice([offer()], P40, 3400, T);
    expect(m).toHaveLength(1);
    expect(m[0].start).toBe(40);
  });
});

describe('labels', () => {
  it('say what the offer does, in numbers a person can check', () => {
    expect(offerLabel({ kind: 'percent', value: 15, get_discount: null }, 'ج.م')).toBe('خصم 15٪');
    expect(offerLabel({ kind: 'percent', value: 12.5, get_discount: null }, 'ج.م')).toBe('خصم 12.5٪');
    expect(offerLabel({ kind: 'amount', value: 46, get_discount: null }, 'ج.م')).toBe('خصم 46 ج.م');
    expect(offerLabel({ kind: 'buy_get', value: null, get_discount: 100 }, 'ج.م')).toBe('نسخة مجانية');
    expect(offerLabel({ kind: 'buy_get', value: null, get_discount: 50 }, 'ج.م')).toBe('نسخة بخصم 50٪');
    expect(offerLabel({ kind: 'weird', value: null, get_discount: null }, 'ج.م')).toBe('خصم');
  });
});

/* ───────────────────────── invariants over thousands of random orders ───────────────────────── */

describe('invariants (3 000 random orders, random offers, random coupons)', () => {
  it('the rows add up, nothing is negative or NaN, subtotal − discounts + shipping is what the order charged', () => {
    const rnd = mulberry32(424242);
    for (let n = 0; n < 3_000; n++) {
      const kinds = ['percent', 'amount', 'buy_get'] as const;
      const variants = Array.from({ length: 1 + Math.floor(rnd() * 4) }, (_, k) => ({ id: `v${k}`, list: 10 + Math.floor(rnd() * 90) }));
      const prices = new Map(variants.map((v) => [v.id, { base: v.list, current: v.list }] as const));
      const offers: OfferForOrder[] = Array.from({ length: Math.floor(rnd() * 4) }, (_, k) => {
        const kind = kinds[Math.floor(rnd() * 3)];
        return offer({
          id: `o${k}`, name: `عرض ${k}`, kind,
          value: kind === 'percent' ? 5 * (1 + Math.floor(rnd() * 12)) : kind === 'amount' ? 1 + Math.floor(rnd() * 30) : null,
          get_discount: kind === 'buy_get' ? (rnd() < 0.5 ? 100 : 50) : null,
          coverage: new Set(variants.filter(() => rnd() < 0.8).map((v) => v.id)),
        });
      });
      // the order is built the way the order function builds it: each copy is charged what ONE offer gives, or the full price
      const items: DiscountItem[] = variants.map((v, k) => {
        const o = offers.length ? offers[Math.floor(rnd() * offers.length)] : null;
        const charged = o && o.coverage?.has(v.id) && rnd() < 0.7 ? (offerUnitCents(o, v.list, v.list) as number) / 100 : v.list;
        return line(`i${k}`, { variant_id: v.id, quantity: 1 + Math.floor(rnd() * 12), price_per_item: charged, discount_per_item: rnd() < 0.1 ? 1 : 0 });
      });
      const coupon = rnd() < 0.4 ? { code: 'C', type: 'مبلغ ثابت', value: 5 } : null;
      const couponAmt = coupon ? Math.floor(rnd() * 20) : 0;
      const r = explainOrderDiscounts(freeze(input({ items, prices, offers, coupon, discountAmount: couponAmt })));

      const paid = items.reduce((s, i) => s + Math.round((i.price_per_item - (i.discount_per_item ?? 0)) * 100) * i.quantity, 0);
      expect(Math.round(r.subtotal * 100), 'subtotal = paid + offer savings').toBe(paid + Math.round(r.offerSavings * 100));
      expect(Math.round(r.totalDiscount * 100)).toBe(Math.round(r.offerSavings * 100) + Math.round(r.couponAmount * 100));
      expect(Math.round(r.groups.reduce((s, g) => s + Math.round(g.amount * 100), 0))).toBe(Math.round(r.totalDiscount * 100));
      expect(Math.round([...r.lines.values()].reduce((s, l) => s + Math.round(l.saved * 100), 0))).toBe(Math.round(r.offerSavings * 100));
      expect(r.units).toBe(items.reduce((s, i) => s + i.quantity, 0));
      if (r.terms) expect(r.terms.reduce((s, t) => s + t.quantity, 0)).toBe(r.units);
      for (const l of r.lines.values()) {
        expect(l.listUnit).toBeGreaterThan(l.paidUnit);
        expect(l.saved).toBeGreaterThan(0);
        expect(Math.round(l.saved * 100)).toBe(Math.round((l.listUnit - l.paidUnit) * 100) * l.quantity);
      }
      for (const g of r.groups) {
        expect(g.amount).toBeGreaterThan(0);
        expect(Number.isFinite(g.amount)).toBe(true);
      }
      expect(r.offerSavings).toBeGreaterThanOrEqual(0);
    }
  });
});

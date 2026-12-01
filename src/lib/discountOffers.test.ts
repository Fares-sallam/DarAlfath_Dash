import { describe, expect, it } from 'vitest';
import {
  buyGetExample, duplicateForm, emptyOfferForm, fmtNum, formFromOffer, hasProblems, isMissingOffersSetup, localInputToIso,
  offerError, offerHeadline, offerPayload, offerProblems, offerStatus, percentOff, previewBooks, targetsSummary,
  type DiscountOffer, type OfferForm, type PreviewRow,
} from './discountOffers';

const NOW = new Date('2026-12-01T12:00:00Z');

const offer = (over: Partial<DiscountOffer> = {}): DiscountOffer => ({
  id: 'o1', name: 'الجمعة البيضاء', kind: 'percent', value: 20, buy_qty: null, get_qty: null, get_discount: null, same_product_only: true,
  include_digital: false, allow_coupon: true, channel: 'all', country_id: null, starts_at: '2026-11-30T00:00:00Z', ends_at: '2026-12-10T00:00:00Z',
  is_active: true, created_at: '2026-11-29T00:00:00Z', targets: [{ product_id: 'p1', node_id: null }, { product_id: null, node_id: 'n1' }], ...over,
});

const goodForm = (over: Partial<OfferForm> = {}): OfferForm => ({
  ...emptyOfferForm(NOW), name: 'عرض', value: '20', productIds: ['p1'], ...over,
});

describe('offerStatus', () => {
  it('is running inside the period, upcoming before it, ended after it, off when switched off', () => {
    expect(offerStatus(offer(), NOW)).toBe('running');
    expect(offerStatus(offer({ starts_at: '2026-12-02T00:00:00Z' }), NOW)).toBe('upcoming');
    expect(offerStatus(offer({ ends_at: '2026-12-01T12:00:00Z' }), NOW)).toBe('ended');
    expect(offerStatus(offer({ ends_at: '2026-11-30T00:00:00Z' }), NOW)).toBe('ended');
    expect(offerStatus(offer({ is_active: false }), NOW)).toBe('off');
  });
  it('an offer with no end date keeps running', () => {
    expect(offerStatus(offer({ ends_at: null }), NOW)).toBe('running');
  });
  it('off wins over every date', () => {
    expect(offerStatus(offer({ is_active: false, ends_at: null }), NOW)).toBe('off');
  });
});

describe('offerHeadline', () => {
  it('says each kind in plain words', () => {
    expect(offerHeadline(offer())).toBe('خصم 20٪');
    expect(offerHeadline(offer({ kind: 'percent', value: 12.5 }))).toBe('خصم 12.5٪');
    expect(offerHeadline(offer({ kind: 'amount', value: 10 }))).toBe('خصم 10 ج.م على كل نسخة');
    expect(offerHeadline(offer({ kind: 'buy_get', value: null, buy_qty: 2, get_qty: 1, get_discount: 100 }))).toBe('اشتري 2 وخذ 1 مجانًا');
    expect(offerHeadline(offer({ kind: 'buy_get', value: null, buy_qty: 2, get_qty: 1, get_discount: 20 }))).toBe('اشتري 2 وخذ 1 بخصم 20٪');
    expect(offerHeadline(offer({ kind: 'buy_get', value: null, buy_qty: 5, get_qty: 2, get_discount: 12.5 }))).toBe('اشتري 5 وخذ 2 بخصم 12.5٪');
  });
});

describe('targetsSummary', () => {
  it('counts books and catalog items', () => {
    expect(targetsSummary([])).toBe('لا يشمل شيئًا');
    expect(targetsSummary([{ product_id: 'a', node_id: null }])).toBe('كتاب واحد');
    expect(targetsSummary([{ product_id: 'a', node_id: null }, { product_id: 'b', node_id: null }])).toBe('كتابان');
    expect(targetsSummary(offer().targets)).toBe('كتاب واحد + عنصر واحد من الكتالوج');
    expect(targetsSummary(Array.from({ length: 12 }, (_, i) => ({ product_id: `p${i}`, node_id: null })))).toBe('12 كتابًا');
  });
});

describe('offerProblems', () => {
  it('accepts a good percentage, amount and buy-get', () => {
    expect(hasProblems(offerProblems(goodForm()))).toBe(false);
    expect(hasProblems(offerProblems(goodForm({ kind: 'amount', value: '15.5' })))).toBe(false);
    expect(hasProblems(offerProblems(goodForm({ kind: 'buy_get', value: '', buyQty: '2', getQty: '1' })))).toBe(false);
  });
  it('needs a name, a sensible value, a period that makes sense and something to cover', () => {
    expect(offerProblems(goodForm({ name: '  ' })).name).toBeTruthy();
    expect(offerProblems(goodForm({ value: '' })).value).toBeTruthy();
    expect(offerProblems(goodForm({ value: '0' })).value).toBeTruthy();
    expect(offerProblems(goodForm({ value: '96' })).value).toBeTruthy();
    expect(offerProblems(goodForm({ value: '95' })).value).toBeUndefined();
    expect(offerProblems(goodForm({ kind: 'amount', value: '-3' })).value).toBeTruthy();
    expect(offerProblems(goodForm({ kind: 'buy_get', buyQty: '0' })).buyGet).toBeTruthy();
    expect(offerProblems(goodForm({ kind: 'buy_get', getQty: '2.5' })).buyGet).toBeTruthy();
    expect(offerProblems(goodForm({ kind: 'buy_get', buyQty: '51' })).buyGet).toBeTruthy();
    expect(offerProblems(goodForm({ kind: 'buy_get', buyQty: '50' })).buyGet).toBeUndefined(); // «buy 5 or more»
    expect(offerProblems(goodForm({ kind: 'buy_get', getQty: '21' })).buyGet).toBeTruthy();
    expect(offerProblems(goodForm({ kind: 'buy_get', getDiscount: '' })).getDiscount).toBeTruthy();
    expect(offerProblems(goodForm({ kind: 'buy_get', getDiscount: '0' })).getDiscount).toBeTruthy();
    expect(offerProblems(goodForm({ kind: 'buy_get', getDiscount: '101' })).getDiscount).toBeTruthy();
    expect(offerProblems(goodForm({ kind: 'buy_get', getDiscount: '100' })).getDiscount).toBeUndefined();
    expect(offerProblems(goodForm({ kind: 'buy_get', getDiscount: '20' })).getDiscount).toBeUndefined();
    expect(offerProblems(goodForm({ startsAt: '' })).dates).toBeTruthy();
    expect(offerProblems(goodForm({ startsAt: '2026-12-05T10:00', endsAt: '2026-12-05T10:00' })).dates).toBeTruthy();
    expect(offerProblems(goodForm({ startsAt: '2026-12-05T10:00', endsAt: '2026-12-04T10:00' })).dates).toBeTruthy();
    expect(offerProblems(goodForm({ startsAt: '2026-12-05T10:00', endsAt: '2026-12-06T10:00' })).dates).toBeUndefined();
    expect(offerProblems(goodForm({ productIds: [], nodeIds: [] })).targets).toBeTruthy();
    expect(offerProblems(goodForm({ productIds: [], nodeIds: ['n1'] })).targets).toBeUndefined();
  });
  it('a buy-get offer does not need a value, and a percentage does not need buy/get numbers', () => {
    expect(offerProblems(goodForm({ kind: 'buy_get', value: '' })).value).toBeUndefined();
    expect(offerProblems(goodForm({ kind: 'percent', buyQty: 'x', getQty: 'y', getDiscount: 'z' })).buyGet).toBeUndefined();
    expect(offerProblems(goodForm({ kind: 'percent', getDiscount: 'z' })).getDiscount).toBeUndefined();
  });
});

describe('offerPayload', () => {
  it('sends a percentage with its value and no buy/get numbers', () => {
    const p = offerPayload(goodForm({ name: '  عرض  ', value: '25', channel: 'web', countryId: 'c1', productIds: ['a', 'a', 'b'], nodeIds: ['n'] }));
    expect(p.p_id).toBeNull();
    expect(p.p_data).toMatchObject({ name: 'عرض', kind: 'percent', value: 25, buy_qty: null, get_qty: null, channel: 'web', country_id: 'c1', is_active: true, ends_at: null });
    expect(p.p_product_ids).toEqual(['a', 'b']);
    expect(p.p_node_ids).toEqual(['n']);
  });
  it('sends buy-get with its numbers, no value, and "same book" only for buy-get', () => {
    const p = offerPayload(goodForm({ kind: 'buy_get', buyQty: '3', getQty: '1', getDiscount: '50', sameProductOnly: true }));
    expect(p.p_data).toMatchObject({ kind: 'buy_get', value: null, buy_qty: 3, get_qty: 1, get_discount: 50, same_product_only: true });
    // mixing different books is only for a buy-and-get that asks for it; the others carry the default
    expect(offerPayload(goodForm({ kind: 'buy_get', sameProductOnly: false })).p_data.same_product_only).toBe(false);
    expect(offerPayload(goodForm({ sameProductOnly: false })).p_data).toMatchObject({ same_product_only: true, get_discount: null });
  });
  it('the coupon choice goes with every kind, allowed unless the owner turns it off', () => {
    expect(emptyOfferForm(NOW).allowCoupon).toBe(true);
    expect(offerPayload(goodForm()).p_data.allow_coupon).toBe(true);
    expect(offerPayload(goodForm({ allowCoupon: false })).p_data.allow_coupon).toBe(false);
    expect(offerPayload(goodForm({ kind: 'buy_get', allowCoupon: false })).p_data.allow_coupon).toBe(false);
    expect(formFromOffer(offer({ allow_coupon: false })).allowCoupon).toBe(false);
    expect(formFromOffer(offer({ allow_coupon: true })).allowCoupon).toBe(true);
  });
  it('the period goes out as instants (the end of the offer is optional)', () => {
    const p = offerPayload(goodForm({ startsAt: '2026-12-05T10:00', endsAt: '2026-12-06T23:59' }));
    expect(p.p_data.starts_at).toBe(new Date('2026-12-05T10:00').toISOString());
    expect(p.p_data.ends_at).toBe(new Date('2026-12-06T23:59').toISOString());
    expect(localInputToIso('')).toBeNull();
    expect(localInputToIso('nonsense')).toBeNull();
  });
  it('an edit keeps its id', () => {
    expect(offerPayload(formFromOffer(offer())).p_id).toBe('o1');
  });
});

describe('formFromOffer / duplicateForm', () => {
  it('round-trips an offer through the form', () => {
    const f = formFromOffer(offer({ kind: 'buy_get', value: null, buy_qty: 3, get_qty: 2, get_discount: 35, same_product_only: true, ends_at: null }));
    expect(f).toMatchObject({ id: 'o1', kind: 'buy_get', buyQty: '3', getQty: '2', getDiscount: '35', sameProductOnly: true, endsAt: '', productIds: ['p1'], nodeIds: ['n1'] });
    expect(hasProblems(offerProblems(f))).toBe(false);
  });
  it('a copy is a new, paused offer', () => {
    const d = duplicateForm(formFromOffer(offer()));
    expect(d.id).toBeUndefined();
    expect(d.isActive).toBe(false);
    expect(d.name).toBe('الجمعة البيضاء (نسخة)');
    expect(d.productIds).toEqual(['p1']);
  });
});

describe('the preview', () => {
  const row = (over: Partial<PreviewRow>): PreviewRow => ({
    product_id: 'p1', title: 'كتاب', cover_url: null, variant_id: 'v1', variant_name: 'ورقي', is_digital: false,
    list_price: 100, current_price: 100, new_price: 80, ...over,
  });
  it('shows each book once, by its cheapest edition, with the percentage the card would show', () => {
    const books = previewBooks([
      row({}),
      row({ variant_id: 'v2', variant_name: 'غلاف', list_price: 150, current_price: 150, new_price: 120 }),
      row({ product_id: 'p2', title: 'أ كتاب', variant_id: 'v3', list_price: 60, current_price: 60, new_price: 60 }),
    ]);
    expect(books.map((b) => b.title)).toEqual(['أ كتاب', 'كتاب']);
    const first = books.find((b) => b.product_id === 'p1')!;
    expect(first).toMatchObject({ before: 100, after: 80, list: 100, percentOff: 20, editions: 2, changed: true });
    expect(books.find((b) => b.product_id === 'p2')).toMatchObject({ changed: false, percentOff: 0 });
  });
  it('numbers that arrive as text are read as numbers', () => {
    const [b] = previewBooks([row({ list_price: '100.00' as unknown as number, current_price: '100.00' as unknown as number, new_price: '75.50' as unknown as number })]);
    expect(b.after).toBe(75.5);
    expect(b.percentOff).toBe(25);
  });
  it('percentOff is 0 when nothing is taken off, and rounds like the card', () => {
    expect(percentOff(100, 100)).toBe(0);
    expect(percentOff(100, 120)).toBe(0);
    expect(percentOff(0, 0)).toBe(0);
    expect(percentOff(30, 25)).toBe(17);
  });
  it('gives a worked example for buy-and-get', () => {
    expect(buyGetExample(2, 1, 100, 25)?.text).toBe('لو العميل أخد 3 نسخ من نفس الكتاب (سعر النسخة 25 ج.م) يدفع 50 ج.م بدل 75 ج.م.');
    // the third at 20% off: 25 + 25 + 20 = 70
    expect(buyGetExample(2, 1, 20, 25)).toMatchObject({ copies: 3, pays: 70, instead: 75 });
    // buy 5, the next one at half price
    expect(buyGetExample(5, 1, 50, 30)).toMatchObject({ copies: 6, pays: 165, instead: 180 });
    expect(buyGetExample(2, 1, 100, 0)).toBeNull();
    expect(buyGetExample(0, 1, 100, 25)).toBeNull();
    expect(buyGetExample(2, 1, 0, 25)).toBeNull();
    expect(buyGetExample(2, 1, 101, 25)).toBeNull();
  });
});

describe('fmtNum / errors', () => {
  it('formats prices without noise', () => {
    expect(fmtNum(100)).toBe('100');
    expect(fmtNum(72.25)).toBe('72.25');
    expect(fmtNum(72.5)).toBe('72.5');
    expect(fmtNum(1234.5)).toBe('1,234.5');
  });
  it('explains a missing setup in plain words', () => {
    expect(isMissingOffersSetup('Could not find the table public.discount_offers in the schema cache')).toBe(true);
    expect(isMissingOffersSetup('relation "discount_offers" does not exist')).toBe(true);
    expect(isMissingOffersSetup('network down')).toBe(false);
    expect(offerError('PGRST205 schema cache')).toContain('لسه ما اتفعّلتش');
    expect(offerError('violates check constraint "discount_offers_dates"')).toContain('النهاية');
    expect(offerError('غير مسموح.')).toContain('صلاحية');
    expect(offerError('anything else')).toBe('anything else');
  });
});

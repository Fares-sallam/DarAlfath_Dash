/**
 * What an order's discounts really were, for the order page («تفاصيل الطلب»). Pure functions, no React, no network, so
 * they can be tested hard.
 *
 * Since 2026-12-11 an order item can carry a SNAPSHOT written when the order was made: `list_price_per_item` (one copy's price
 * before any offer) and `offers_applied` (the offers that lowered it, each with what it took off one copy). A line with a valid
 * snapshot is explained exactly from it: nothing is guessed, and the database is not asked anything. A snapshot that does not
 * read cleanly or does not add up (list price − offers ≠ charged price) is ignored, never half-trusted.
 *
 * Older orders keep only what was CHARGED: each line's price after the offers, and the coupon (its id and the amount it took
 * off). They do not keep the price before the offers nor which offer was applied. So for a line WITHOUT a snapshot:
 *   - a coupon is exact (the coupon row and orders.discount_amount are stored with the order);
 *   - an offer is INFERRED, and only on strong evidence. A line is attributed to an offer when ALL of these hold:
 *       1. the offer was running when the order was made (starts_at ≤ order time < ends_at),
 *       2. the offer covers that copy (the caller asks the database, see useOrderDiscounts),
 *       3. the price the offer gives for the copy's price before offers is, to the piaster, exactly what the line was charged.
 *     Anything weaker is NOT shown as a discount: a price that merely differs from today's price might be a later price
 *     change, and a wrong discount on an order is worse than none.
 * The arithmetic of 3 is the database's own (offer_price_from / apply_offers), restated here.
 */

/* ───────────────────────── small helpers ───────────────────────── */

const num = (v: unknown): number => {
  const n = typeof v === 'string' ? Number(v) : (v as number);
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
};
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Money in whole piasters, so two prices are equal when they print equal (no 34.000000000000004 surprises). */
export const cents = (v: unknown): number => Math.round(num(v) * 100);
const fromCents = (c: number): number => Math.round(c) / 100;
const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * `price` (in piasters) after taking `pct` percent off, rounded to the piaster with halves going up, like the database's
 * numeric round(). Whole-number arithmetic on purpose: in floating point 10 × 0.95 can land just under or over a half and round
 * the wrong way, and one piaster off means a real offer is not recognised.
 */
export function percentOffCents(priceCents: number, pct: number): number {
  const basisPoints = Math.round(pct * 100);             // 15 → 1500, 33.33 → 3333
  return Math.floor((priceCents * (10_000 - basisPoints) + 5_000) / 10_000);
}

/* ───────────────────────── offers ───────────────────────── */

export interface OfferForOrder {
  id: string;
  name: string;
  /** 'percent' | 'amount' | 'buy_get' (anything else is never matched) */
  kind: string;
  value: number | null;
  /** for 'buy_get': the percent off the free copy (100 = free) */
  get_discount: number | null;
  starts_at: string;
  ends_at: string | null;
  include_digital?: boolean | null;
  /** Variant ids the offer covers. Unknown (not asked yet) counts as covering nothing. */
  coverage?: ReadonlySet<string> | null;
}

/**
 * A copy's prices before offers: the list price percentages are taken from, and what the shop charges for it (the sale
 * price). `alsoCurrent` holds the other prices the order function may have started from: on the channel a sale is NOT for,
 * the edition sells at its list price (see channelPrice in the order function), so the website and the app can differ.
 */
export interface VariantPrices {
  base: number | null;
  current: number | null;
  alsoCurrent?: readonly number[];
}

/** Every price a line may have started from, without repeats, best guess first. */
function startPrices(prices: VariantPrices): number[] {
  const out: number[] = [];
  for (const v of [prices.current ?? prices.base, ...(prices.alsoCurrent ?? [])]) {
    if (isNum(v) && v > 0 && !out.some((x) => cents(x) === cents(v))) out.push(v);
  }
  return out;
}

/**
 * Was the offer running at that moment? Starts inclusive, ends exclusive (the database's own rule). A missing or
 * unreadable date never counts as running: an offer with no start is not a live offer.
 */
export function offerRunningAt(offer: Pick<OfferForOrder, 'starts_at' | 'ends_at'>, atIso: string | null | undefined): boolean {
  const at = Date.parse(String(atIso ?? ''));
  const start = Date.parse(String(offer.starts_at ?? ''));
  if (!Number.isFinite(at) || !Number.isFinite(start)) return false;
  if (start > at) return false;
  if (offer.ends_at == null) return true;
  const end = Date.parse(String(offer.ends_at));
  return Number.isFinite(end) && at < end;
}

/**
 * The price one copy costs under this offer, in piasters, or null when the offer cannot be worked out (unknown kind, no
 * value). Mirrors offer_price_from(): never below one pound, never above the price it started from. A free copy of
 * 'buy_get' costs get_discount percent less than the copy's price (0 at 100 and over).
 */
export function offerUnitCents(
  offer: Pick<OfferForOrder, 'kind' | 'value' | 'get_discount'>,
  list: number | null | undefined,
  current: number | null | undefined,
): number | null {
  const start = isNum(current) ? current : isNum(list) ? list : null;
  if (start == null || start <= 0) return null;
  // the database's rule: a copy with no usable list price is not discounted at all (offer_price_from gives the price back)
  const base = isNum(list) ? list : start;
  if ((offer.kind === 'percent' || offer.kind === 'amount') && base <= 0) return cents(start);

  if (offer.kind === 'percent') {
    const pct = offer.value;
    if (!isNum(pct) || pct <= 0 || pct > 100) return null;
    return Math.min(cents(start), Math.max(percentOffCents(cents(base), pct), 100));
  }
  if (offer.kind === 'amount') {
    const amt = offer.value;
    if (!isNum(amt) || amt <= 0) return null;
    return Math.min(cents(start), Math.max(cents(base) - cents(amt), 100));
  }
  if (offer.kind === 'buy_get') {
    const pct = offer.get_discount;
    if (!isNum(pct) || pct <= 0) return null;
    return pct >= 100 ? 0 : percentOffCents(cents(start), pct);
  }
  return null;
}

/** What the customer is told an offer does («خصم ١٥٪», «خصم ٤٦ ج.م», «نسخة مجانية»). */
export function offerLabel(offer: Pick<OfferForOrder, 'kind' | 'value' | 'get_discount'>, currency: string): string {
  const n = (v: number) => String(round2(v));
  if (offer.kind === 'percent' && isNum(offer.value)) return `خصم ${n(offer.value)}٪`;
  if (offer.kind === 'amount' && isNum(offer.value)) return `خصم ${n(offer.value)} ${currency}`;
  if (offer.kind === 'buy_get') {
    return isNum(offer.get_discount) && offer.get_discount < 100 ? `نسخة بخصم ${n(offer.get_discount)}٪` : 'نسخة مجانية';
  }
  return 'خصم';
}

/* ───────────────────────── the order ───────────────────────── */

export interface DiscountItem {
  id: string;
  variant_id?: string | null;
  quantity: number;
  price_per_item: number;
  discount_per_item?: number | null;
  /** order_items.list_price_per_item: one copy's price before any offer (null / absent on orders made before the snapshot existed) */
  list_price_per_item?: number | string | null;
  /** order_items.offers_applied: the stored offers (jsonb; read defensively, anything unexpected means "no snapshot") */
  offers_applied?: unknown;
}

export interface CouponInfo {
  code?: string | null;
  /** 'نسبة' | 'مبلغ ثابت' | 'شحن مجاني' | 'خصم منتج' */
  type?: string | null;
  value?: number | null;
}

export interface LineDiscount {
  itemId: string;
  /** The price of one copy before the offer. */
  listUnit: number;
  /** What one copy was charged. */
  paidUnit: number;
  quantity: number;
  /** (listUnit − paidUnit) × quantity */
  saved: number;
  offerIds: string[];
  /** Each offer that lowered this line, for the chips next to the book (one for a plain offer, two for a price offer + a free copy). */
  offerDetails: { title: string; detail: string }[];
  /** true when the line was explained from the stored snapshot, false when its offer was worked out. */
  exact: boolean;
}

export interface DiscountGroup {
  /** offer ids joined, or 'coupon' */
  key: string;
  kind: 'offer' | 'coupon';
  /** «اسم العرض» or the coupon line */
  title: string;
  /** «خصم ١٥٪» / «شحن مجاني» … */
  detail: string;
  amount: number;
  /** true when the offer was worked out rather than stored (orders made before the snapshot; false for a stored offer and for a coupon) */
  inferred: boolean;
  /** how many copies it touched (offers only) */
  copies: number;
}

export interface PriceTerm { quantity: number; unit: number }

export interface DiscountBreakdown {
  lines: Map<string, LineDiscount>;
  groups: DiscountGroup[];
  offerSavings: number;
  couponAmount: number;
  /** offerSavings + couponAmount */
  totalDiscount: number;
  /** The copies' price before offers, i.e. what the subtotal shows: Σ (paid + offer saving) − recorded per-line discounts. */
  subtotal: number;
  units: number;
  /** «3 × 40 + 2 × 55»: copies by their price before offers, at most three kinds of price; null when there are more. */
  terms: PriceTerm[] | null;
  /** The coupon waived the shipping (type «شحن مجاني») */
  freeShippingCoupon: boolean;
  inferred: boolean;
}

export interface BreakdownInput {
  items: DiscountItem[];
  createdAt: string | null | undefined;
  /** price lists by variant id */
  prices: ReadonlyMap<string, VariantPrices>;
  offers: readonly OfferForOrder[];
  coupon?: CouponInfo | null;
  /** orders.discount_amount */
  discountAmount?: number | null;
  currency?: string;
}

const MAX_TERMS = 3;

/* ───────────────────────── the stored snapshot ───────────────────────── */

export interface SnapshotOffer {
  /** the offer's id when it was stored, else its name (offers are grouped by this) */
  key: string;
  name: string;
  kind: 'percent' | 'amount' | 'buy_get';
  value: number | null;
  get_discount: number | null;
  /** what it took off ONE copy, in piasters */
  savedCents: number;
}

export interface LineSnapshot {
  /** one copy's price before any offer, in piasters */
  listCents: number;
  offers: SnapshotOffer[];
}

const KINDS = new Set(['percent', 'amount', 'buy_get']);
const finite = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e9 ? n : null;
};

/**
 * The snapshot an item carries, or null when it has none or it cannot be trusted. Trusted means ALL of: the list price is a
 * number ≥ the charged price; the offers are a short list of objects with a known kind and a saving ≥ 0; and the list price
 * minus the savings equals the charged price (to a piaster). Anything else, including an empty or malformed list, is no
 * snapshot and the line falls back to the old inference.
 */
export function readSnapshot(item: Pick<DiscountItem, 'price_per_item' | 'list_price_per_item' | 'offers_applied'>): LineSnapshot | null {
  const list = finite(item.list_price_per_item);
  const price = finite(item.price_per_item);
  if (list === null || price === null || list < 0 || price < 0) return null;
  const raw = item.offers_applied;
  if (!Array.isArray(raw) || raw.length > 5) return null;
  const offers: SnapshotOffer[] = [];
  let savedTotal = 0;
  for (const e of raw) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
    const o = e as Record<string, unknown>;
    if (typeof o.kind !== 'string' || !KINDS.has(o.kind)) return null;
    const saved = finite(o.saved_per_item);
    if (saved === null || saved < 0) return null;
    const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 200) : 'عرض';
    const id = typeof o.offer_id === 'string' && o.offer_id ? o.offer_id.slice(0, 64) : null;
    const savedCents = cents(saved);
    savedTotal += savedCents;
    offers.push({
      key: id ?? `name:${name}`,
      name,
      kind: o.kind as SnapshotOffer['kind'],
      value: finite(o.value),
      get_discount: finite(o.get_discount),
      savedCents,
    });
  }
  const listCents = cents(list);
  const priceCents = cents(price);
  if (listCents < priceCents) return null;
  if (Math.abs(listCents - priceCents - savedTotal) > 1) return null;
  return { listCents, offers };
}

/** Does this item carry a snapshot we can use? (Those lines never need the database to be asked which offer applied.) */
export const hasUsableSnapshot = (item: Pick<DiscountItem, 'price_per_item' | 'list_price_per_item' | 'offers_applied'>): boolean => readSnapshot(item) !== null;

export interface OfferMatch { offer: OfferForOrder; /** the price the line started from, before this offer */ start: number }

/**
 * Which offers could explain a charge of `paidCents` for a copy with this price list? An offer qualifies when it was running
 * at `createdAt` and gives exactly that price from a price the line may have started from (that price must be higher than
 * what was paid: nothing was marked down otherwise). Whether it covers the copy is not asked here.
 */
export function offersMatchingPrice(
  offers: readonly OfferForOrder[],
  prices: VariantPrices,
  paidCents: number,
  createdAt: string | null | undefined,
): OfferMatch[] {
  const out: OfferMatch[] = [];
  for (const start of startPrices(prices)) {
    if (cents(start) <= paidCents) continue;
    for (const offer of offers) {
      if (offerRunningAt(offer, createdAt) && offerUnitCents(offer, prices.base, start) === paidCents) out.push({ offer, start });
    }
  }
  return out;
}

/** The offers worth asking the database about: the ones that explain at least one line by date and arithmetic alone. */
export function candidateOffers(input: Pick<BreakdownInput, 'items' | 'createdAt' | 'prices' | 'offers'>): OfferForOrder[] {
  const keep = new Map<string, OfferForOrder>();
  for (const it of input.items) {
    if (!it.variant_id || num(it.quantity) <= 0) continue;
    if (hasUsableSnapshot(it)) continue;   // explained from what was stored: nothing to ask about
    const prices = input.prices.get(it.variant_id);
    if (!prices) continue;
    for (const m of offersMatchingPrice(input.offers, prices, cents(it.price_per_item), input.createdAt)) keep.set(m.offer.id, m.offer);
  }
  return [...keep.values()];
}

/**
 * Everything the order page shows about discounts: which lines were marked down by which offer, the offers and the coupon as
 * rows with their amounts, and the subtotal and the «copies × price» line the subtotal is explained by.
 */
export function explainOrderDiscounts(input: BreakdownInput): DiscountBreakdown {
  const currency = input.currency ?? 'ج.م';
  const lines = new Map<string, LineDiscount>();
  const offerGroups = new Map<string, DiscountGroup>();

  let units = 0;
  let paidCents = 0;         // Σ (price − recorded discount) × qty
  let offerCents = 0;
  const termCents = new Map<number, number>();   // unit price before offers (piasters) → copies, in first-seen order

  for (const it of input.items) {
    const qty = Math.floor(num(it.quantity));
    if (qty <= 0) continue;
    const paidUnit = cents(num(it.price_per_item) - num(it.discount_per_item));
    paidCents += paidUnit * qty;
    units += qty;

    let listUnitCents = paidUnit;

    // A line made with a snapshot is explained exactly from it: its offers are named, each with what it took off, and no
    // inference is run for it (an offer that happens to fit the price is not credited to a line that stored the truth).
    const snap = readSnapshot(it);
    if (snap) {
      const chargedUnit = cents(it.price_per_item);
      const entries = snap.offers.filter((o) => o.savedCents > 0);
      // no offer took anything off (a list price a piaster over the charge is rounding, not a discount)
      const savedPerUnit = entries.length > 0 ? snap.listCents - chargedUnit : 0;
      listUnitCents = (entries.length > 0 ? snap.listCents : chargedUnit) + (paidUnit - chargedUnit);   // a recorded discount_per_item still comes off the list price
      if (savedPerUnit > 0) {
        const lineSaved = savedPerUnit * qty;
        offerCents += lineSaved;
        let assigned = 0;
        const details: { title: string; detail: string }[] = [];
        entries.forEach((o, idx) => {
          // every offer gets its own row; the last one takes the odd piaster of rounding so the rows always add up to the line
          const amount = idx === entries.length - 1 ? lineSaved - assigned : o.savedCents * qty;
          assigned += amount;
          const detail = offerLabel({ kind: o.kind, value: o.value, get_discount: o.get_discount }, currency);
          const group = offerGroups.get(o.key) ?? { key: o.key, kind: 'offer' as const, title: o.name, detail, amount: 0, inferred: false, copies: 0 };
          group.amount = fromCents(Math.round(group.amount * 100) + amount);
          group.copies += qty;
          offerGroups.set(o.key, group);
          details.push({ title: o.name, detail });
        });
        lines.set(it.id, {
          itemId: it.id,
          listUnit: fromCents(snap.listCents),
          paidUnit: fromCents(chargedUnit),
          quantity: qty,
          saved: fromCents(lineSaved),
          offerIds: entries.map((o) => o.key),
          offerDetails: details,
          exact: true,
        });
      }
      termCents.set(listUnitCents, (termCents.get(listUnitCents) ?? 0) + qty);
      continue;
    }

    const prices = it.variant_id ? input.prices.get(it.variant_id) : undefined;
    if (it.variant_id && prices) {
      // the discount_per_item a line may carry is a different, recorded discount: only the price itself is matched to an offer
      const covering = offersMatchingPrice(input.offers, prices, cents(it.price_per_item), input.createdAt)
        .filter((m) => m.offer.coverage?.has(it.variant_id as string) === true);
      // when two starting prices (website and app) both explain the charge, the LOWER one is taken: the smaller discount is claimed, never a bigger one
      const lowest = covering.length ? Math.min(...covering.map((m) => cents(m.start))) : 0;
      const matched = covering
        .filter((m) => cents(m.start) === lowest)
        .sort((a, b) => a.offer.name.localeCompare(b.offer.name, 'ar') || a.offer.id.localeCompare(b.offer.id));
      if (matched.length > 0) {
        const listUnit = cents(matched[0].start);
        const chargedUnit = cents(it.price_per_item);
        const saved = (listUnit - chargedUnit) * qty;
        listUnitCents = listUnit + (paidUnit - chargedUnit);   // a recorded discount_per_item still comes off the list price
        offerCents += saved;
        const offers = matched.map((m) => m.offer).filter((o, i, a) => a.findIndex((x) => x.id === o.id) === i);
        const key = offers.map((o) => o.id).join('+');
        const group = offerGroups.get(key) ?? {
          key,
          kind: 'offer' as const,
          title: offers.map((o) => o.name).join(' / '),
          detail: offers.map((o) => offerLabel(o, currency)).filter((d, i, a) => a.indexOf(d) === i).join(' / '),
          amount: 0,
          inferred: true,
          copies: 0,
        };
        group.amount = fromCents(Math.round(group.amount * 100) + saved);
        group.copies += qty;
        group.inferred = true;   // even when another line of the same offer was stored exactly: part of this row is a guess
        offerGroups.set(key, group);
        lines.set(it.id, {
          itemId: it.id,
          listUnit: fromCents(listUnit),
          paidUnit: fromCents(chargedUnit),
          quantity: qty,
          saved: fromCents(saved),
          offerIds: offers.map((o) => o.id),
          offerDetails: [{ title: group.title, detail: group.detail }],
          exact: false,
        });
      }
    }
    termCents.set(listUnitCents, (termCents.get(listUnitCents) ?? 0) + qty);
  }

  // the coupon: exact, from what the order stored
  const couponAmountCents = Math.max(0, cents(input.discountAmount));
  const coupon = input.coupon ?? null;
  const freeShippingCoupon = coupon?.type === 'شحن مجاني';
  const groups: DiscountGroup[] = [...offerGroups.values()].sort((a, b) => b.amount - a.amount || a.title.localeCompare(b.title, 'ar'));
  if (couponAmountCents > 0) {
    groups.push({
      key: 'coupon',
      kind: 'coupon',
      title: coupon?.code ? `كوبون «${coupon.code}»` : 'خصم على الطلب',
      detail: couponDetail(coupon, currency),
      amount: fromCents(couponAmountCents),
      inferred: false,
      copies: 0,
    });
  }

  const terms = [...termCents.entries()].map(([c, quantity]) => ({ quantity, unit: fromCents(c) }));
  return {
    lines,
    groups,
    offerSavings: fromCents(offerCents),
    couponAmount: fromCents(couponAmountCents),
    totalDiscount: fromCents(offerCents + couponAmountCents),
    subtotal: fromCents(paidCents + offerCents),
    units,
    terms: terms.length <= MAX_TERMS ? terms : null,
    freeShippingCoupon,
    inferred: [...offerGroups.values()].some((g) => g.inferred),
  };
}

/** «خصم ١٠٪» for a percentage coupon … what the coupon does, in words. */
export function couponDetail(coupon: CouponInfo | null | undefined, currency: string): string {
  if (!coupon) return 'كوبون';
  const v = coupon.value;
  switch (coupon.type) {
    case 'نسبة': return isNum(v) ? `خصم ${round2(v)}٪ من المجموع` : 'خصم نسبة';
    case 'مبلغ ثابت': return isNum(v) ? `خصم ${round2(v)} ${currency}` : 'خصم مبلغ ثابت';
    case 'خصم منتج': return 'خصم على كتاب محدد';
    case 'شحن مجاني': return 'شحن مجاني';
    default: return 'خصم';
  }
}

/**
 * «11 نسخة × 40 ج.م» for one price, «3 × 40 + 2 × 55 ج.م» for a few, «11 نسخة» when there are too many different prices to
 * write out (the lines above already show each).
 */
export function subtotalExplanation(b: Pick<DiscountBreakdown, 'terms' | 'units'>, currency: string, fmt: (n: number) => string = (n) => String(n)): string {
  const t = b.terms;
  if (!t || t.length === 0) return `${fmt(b.units)} نسخة`;
  if (t.length === 1) return `${fmt(t[0].quantity)} نسخة × ${fmt(t[0].unit)} ${currency}`;
  return `${t.map((x) => `${fmt(x.quantity)} × ${fmt(x.unit)}`).join(' + ')} ${currency}`;
}

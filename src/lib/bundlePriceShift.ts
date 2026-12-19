/**
 * When the selling price of a book changes, the bundles (مجموعات) that hold it can follow by the same amount.
 *
 * The database already keeps a bundle's «سعر البناء» (its base price: the books bought one by one) true on its own, but the
 * price the customer pays for the bundle is the admin's own number and never moves with the books. So after a book's price is
 * changed the admin is asked, once per bundle copy, whether that selling price should move too. Everything in this file is the
 * arithmetic behind that question; it is pure, so the dialog shows exactly what the database will do (shift_bundle_sale_prices).
 */

/** A book copy whose selling price is being changed, in the selected country. */
export interface BookPriceChange {
  variantId: string;
  bookTitle: string;
  /** The copy's name (ورق عادي، A4...). */
  variantName: string;
  /** What it sells for now (as saved). */
  from: number;
  /** What it will sell for once the form is saved. */
  to: number;
}

/** One row of bundle_items that holds a changed copy, with what its bundle copy sells for now. */
export interface BundleHolding {
  bundleProductId: string;
  bundleTitle: string;
  bundleActive: boolean;
  bundleVariantId: string;
  bundleVariantName: string;
  /** How many copies the bundle has (the copy's name is only worth showing when there are several). */
  bundleCopies: number;
  componentVariantId: string;
  /** How many of this book one copy of the bundle holds. */
  quantity: number;
  /** What the bundle copy sells for in the country now; null = it has no price there, so there is nothing to move. */
  currentPrice: number | null;
}

/** Why a bundle copy's price would move: one changed book inside it. */
export interface BundleShiftCause {
  bookTitle: string;
  variantName: string;
  /** The book's own change. */
  change: number;
  /** How many of the book the bundle copy holds. */
  quantity: number;
}

/** What the admin is asked about: one bundle copy and the price it would move to. */
export interface BundleShiftRow {
  bundleProductId: string;
  bundleTitle: string;
  bundleActive: boolean;
  bundleVariantId: string;
  /** The bundle copy's name, only when the bundle has more than one copy. */
  copyName: string | null;
  from: number;
  to: number;
  /** to − from: positive when the bundle gets dearer. Never 0 (a row that wouldn't move is not asked about). */
  delta: number;
  causes: BundleShiftCause[];
  /** The price would reach zero or less, so it can't be applied; the admin sets that bundle's price by hand. */
  blocked: boolean;
}

/** Money is whole piastres: keeps 0.1 + 0.2 style noise out of what the admin reads and what the database stores. */
export const roundMoney = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** A change that means something: both prices are real and they differ. A book with no price yet is being priced, not repriced. */
function isRealChange(c: BookPriceChange) {
  return Number.isFinite(c.from) && Number.isFinite(c.to) && c.from > 0 && c.to > 0 && roundMoney(c.to - c.from) !== 0;
}

/** The changes worth asking about (see isRealChange). */
export function realPriceChanges(changes: BookPriceChange[]): BookPriceChange[] {
  return changes.filter(isRealChange);
}

/**
 * The bundle copies that hold a changed book, each with the price it would move to: the current price plus, for every changed
 * book inside it, the book's change × how many of it the copy holds (a bundle that holds two of the book is two prices dearer).
 * A copy that has no price in this country, or whose changes cancel out, isn't listed.
 */
export function planBundlePriceShifts(changes: BookPriceChange[], holdings: BundleHolding[]): BundleShiftRow[] {
  const byVariant = new Map(realPriceChanges(changes).map((c) => [c.variantId, c]));
  if (byVariant.size === 0) return [];

  const rows = new Map<string, BundleShiftRow>();
  // (bundle copy, book copy) is the primary key of bundle_items, so a pair can't repeat; never count one twice anyway.
  const seen = new Set<string>();
  for (const h of holdings) {
    const change = byVariant.get(h.componentVariantId);
    // A bundle copy with no price in this country (null, or 0 = never priced) has nothing to move.
    if (!change || h.currentPrice == null || !(h.currentPrice > 0)) continue;
    const pair = `${h.bundleVariantId}|${h.componentVariantId}`;
    if (seen.has(pair)) continue;
    seen.add(pair);
    const quantity = Math.max(1, Math.floor(h.quantity || 1));
    let row = rows.get(h.bundleVariantId);
    if (!row) {
      row = {
        bundleProductId: h.bundleProductId,
        bundleTitle: h.bundleTitle,
        bundleActive: h.bundleActive,
        bundleVariantId: h.bundleVariantId,
        copyName: h.bundleCopies > 1 ? h.bundleVariantName : null,
        from: roundMoney(h.currentPrice),
        to: roundMoney(h.currentPrice),
        delta: 0,
        causes: [],
        blocked: false,
      };
      rows.set(h.bundleVariantId, row);
    }
    const delta = roundMoney(change.to - change.from);
    row.causes.push({ bookTitle: change.bookTitle, variantName: change.variantName, change: delta, quantity });
    row.delta = roundMoney(row.delta + delta * quantity);
  }

  return [...rows.values()]
    .map((row) => {
      const to = roundMoney(row.from + row.delta);
      return { ...row, to, blocked: to <= 0 };
    })
    .filter((row) => row.delta !== 0)
    .sort((a, b) => a.bundleTitle.localeCompare(b.bundleTitle, 'ar') || (a.copyName ?? '').localeCompare(b.copyName ?? '', 'ar'));
}

/** «٥٠» for 50, «٢٫٥» for 2.5: how an amount reads in the dialog. */
export const formatAmount = (n: number) => roundMoney(n).toLocaleString('ar-EG', { maximumFractionDigits: 2 });

/** «زيادة ٥٠» / «نقص ٥٠»: the change as a noun, for the dialog's lines. */
export function changeNoun(delta: number) {
  return delta > 0 ? `زيادة ${formatAmount(delta)}` : `نقص ${formatAmount(-delta)}`;
}

/** «هيزيد ٥٠» / «هيقل ٥٠». */
export function changeVerb(delta: number) {
  return delta > 0 ? `هيزيد ${formatAmount(delta)}` : `هيقل ${formatAmount(-delta)}`;
}

/** What the database is asked to do for the rows the admin kept ticked. */
export function shiftsToApply(rows: BundleShiftRow[]): { bundle_variant_id: string; delta: number }[] {
  return rows.filter((r) => !r.blocked).map((r) => ({ bundle_variant_id: r.bundleVariantId, delta: r.delta }));
}

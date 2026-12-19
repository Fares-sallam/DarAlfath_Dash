import { describe, expect, it } from 'vitest';
import {
  changeNoun,
  changeVerb,
  formatAmount,
  planBundlePriceShifts,
  realPriceChanges,
  roundMoney,
  shiftsToApply,
  type BookPriceChange,
  type BundleHolding,
} from './bundlePriceShift';

const change = (variantId: string, from: number, to: number, extra: Partial<BookPriceChange> = {}): BookPriceChange => ({
  variantId,
  bookTitle: `كتاب ${variantId}`,
  variantName: 'ورق عادي',
  from,
  to,
  ...extra,
});

const holding = (bundle: string, component: string, price: number | null, extra: Partial<BundleHolding> = {}): BundleHolding => ({
  bundleProductId: `p-${bundle}`,
  bundleTitle: `مجموعة ${bundle}`,
  bundleActive: true,
  bundleVariantId: `bv-${bundle}`,
  bundleVariantName: 'مقاس 24*17',
  bundleCopies: 1,
  componentVariantId: component,
  quantity: 1,
  currentPrice: price,
  ...extra,
});

describe('planBundlePriceShifts: the amount moves by the same change as the book', () => {
  it('a book that gets 50 dearer makes its bundle 50 dearer', () => {
    const rows = planBundlePriceShifts([change('a', 100, 150)], [holding('x', 'a', 200)]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ bundleVariantId: 'bv-x', bundleTitle: 'مجموعة x', from: 200, to: 250, delta: 50, blocked: false, copyName: null });
    expect(rows[0].causes).toEqual([{ bookTitle: 'كتاب a', variantName: 'ورق عادي', change: 50, quantity: 1 }]);
  });

  it('a cheaper book makes its bundle cheaper by the same amount', () => {
    const [row] = planBundlePriceShifts([change('a', 100, 70)], [holding('x', 'a', 200)]);
    expect(row).toMatchObject({ from: 200, to: 170, delta: -30, blocked: false });
  });

  it('the bundle moves from ITS OWN price, not from the sum of its books (a bundle sold at 335 over a 320 build price)', () => {
    const [row] = planBundlePriceShifts([change('a', 20, 70)], [holding('x', 'a', 335)]);
    expect(row).toMatchObject({ from: 335, to: 385, delta: 50 });
  });

  it('nothing changed, or the same price typed again: nothing to ask', () => {
    expect(planBundlePriceShifts([change('a', 100, 100)], [holding('x', 'a', 200)])).toEqual([]);
    expect(planBundlePriceShifts([], [holding('x', 'a', 200)])).toEqual([]);
    expect(planBundlePriceShifts([change('a', 100, 150)], [])).toEqual([]);
  });

  it('a book being priced for the first time (no price before) is not a price change', () => {
    expect(planBundlePriceShifts([change('a', 0, 100)], [holding('x', 'a', 200)])).toEqual([]);
    expect(planBundlePriceShifts([change('a', 100, 0)], [holding('x', 'a', 200)])).toEqual([]);
    expect(realPriceChanges([change('a', 0, 100), change('b', 10, 20), change('c', Number.NaN, 5)]).map((c) => c.variantId)).toEqual(['b']);
  });

  it('holdings of books whose price did not change are ignored', () => {
    const rows = planBundlePriceShifts([change('a', 100, 150)], [holding('x', 'a', 200), holding('x', 'other', 200), holding('y', 'other', 90)]);
    expect(rows.map((r) => r.bundleVariantId)).toEqual(['bv-x']);
    expect(rows[0].delta).toBe(50);
  });
});

describe('planBundlePriceShifts: several books, several bundles, several copies', () => {
  it('two changed books in one bundle add up; changes that cancel out leave the bundle alone', () => {
    const both = planBundlePriceShifts([change('a', 100, 150), change('b', 60, 80)], [holding('x', 'a', 500), holding('x', 'b', 500)]);
    expect(both).toHaveLength(1);
    expect(both[0]).toMatchObject({ from: 500, to: 570, delta: 70 });
    expect(both[0].causes.map((c) => c.change)).toEqual([50, 20]);

    const cancel = planBundlePriceShifts([change('a', 100, 150), change('b', 80, 30)], [holding('x', 'a', 500), holding('x', 'b', 500)]);
    expect(cancel).toEqual([]);
  });

  it('a bundle holding two of the book moves by twice the change', () => {
    const [row] = planBundlePriceShifts([change('a', 100, 150)], [holding('x', 'a', 500, { quantity: 2 })]);
    expect(row).toMatchObject({ delta: 100, to: 600 });
    expect(row.causes[0]).toMatchObject({ change: 50, quantity: 2 });
    // a quantity that is not a whole number >= 1 never shrinks or flips the change
    const [odd] = planBundlePriceShifts([change('a', 100, 150)], [holding('x', 'a', 500, { quantity: 0 })]);
    expect(odd.delta).toBe(50);
    const [frac] = planBundlePriceShifts([change('a', 100, 150)], [holding('x', 'a', 500, { quantity: 2.9 })]);
    expect(frac.delta).toBe(100);
  });

  it('a book in several bundles gives one row each, sorted by title, hidden ones included and flagged', () => {
    const rows = planBundlePriceShifts(
      [change('a', 100, 130)],
      [holding('ب', 'a', 300), holding('أ', 'a', 200), holding('ج', 'a', 400, { bundleActive: false })]
    );
    expect(rows.map((r) => r.bundleTitle)).toEqual(['مجموعة أ', 'مجموعة ب', 'مجموعة ج']);
    expect(rows.map((r) => r.to)).toEqual([230, 330, 430]);
    expect(rows.map((r) => r.bundleActive)).toEqual([true, true, false]);
  });

  it('each copy of a bundle is its own row, and only copies of a bundle that has several are named', () => {
    const rows = planBundlePriceShifts(
      [change('a4', 100, 150), change('small', 40, 55)],
      [
        holding('x', 'a4', 335, { bundleVariantId: 'bv-x-a4', bundleVariantName: 'A4', bundleCopies: 2 }),
        holding('x', 'small', 135, { bundleVariantId: 'bv-x-small', bundleVariantName: 'مقاس 24*17', bundleCopies: 2 }),
        holding('y', 'a4', 600, { bundleCopies: 1 }),
      ]
    );
    expect(rows).toHaveLength(3);
    const x = rows.filter((r) => r.bundleProductId === 'p-x');
    expect(x.map((r) => [r.copyName, r.from, r.to]).sort()).toEqual([['A4', 335, 385], ['مقاس 24*17', 135, 150]].sort());
    expect(rows.find((r) => r.bundleProductId === 'p-y')?.copyName).toBeNull();
  });

  it('a bundle copy with no price in this country (null or 0) has nothing to move and is not asked about', () => {
    expect(planBundlePriceShifts([change('a', 100, 150)], [holding('x', 'a', null)])).toEqual([]);
    expect(planBundlePriceShifts([change('a', 100, 150)], [holding('x', 'a', 0)])).toEqual([]);
    const rows = planBundlePriceShifts([change('a', 100, 150)], [holding('x', 'a', null), holding('y', 'a', 90)]);
    expect(rows.map((r) => r.bundleVariantId)).toEqual(['bv-y']);
  });

  it('the same (bundle copy, book copy) pair twice counts once', () => {
    const [row] = planBundlePriceShifts([change('a', 100, 150)], [holding('x', 'a', 200), holding('x', 'a', 200)]);
    expect(row.delta).toBe(50);
    expect(row.causes).toHaveLength(1);
  });

  it('two different books with the very same title and copy name are both counted', () => {
    const rows = planBundlePriceShifts(
      [change('a', 10, 20, { bookTitle: 'نفس العنوان' }), change('b', 10, 30, { bookTitle: 'نفس العنوان' })],
      [holding('x', 'a', 100), holding('x', 'b', 100)]
    );
    expect(rows[0]).toMatchObject({ delta: 30, to: 130 });
    expect(rows[0].causes).toHaveLength(2);
  });
});

describe('planBundlePriceShifts: edges', () => {
  it('a drop that would take the bundle to zero or below is blocked, not applied', () => {
    const [row] = planBundlePriceShifts([change('a', 100, 10)], [holding('x', 'a', 90)]);
    expect(row).toMatchObject({ from: 90, to: 0, delta: -90, blocked: true });
    const [below] = planBundlePriceShifts([change('a', 100, 10)], [holding('x', 'a', 50)]);
    expect(below).toMatchObject({ to: -40, blocked: true });
    const [fine] = planBundlePriceShifts([change('a', 100, 10)], [holding('x', 'a', 91)]);
    expect(fine).toMatchObject({ to: 1, blocked: false });
  });

  it('piastre arithmetic has no float noise', () => {
    const [row] = planBundlePriceShifts([change('a', 10.1, 10.3)], [holding('x', 'a', 100.1)]);
    expect(row.delta).toBe(0.2);
    expect(row.to).toBe(100.3);
    const [again] = planBundlePriceShifts([change('a', 0.1, 0.3), change('b', 0.2, 0.7)], [holding('x', 'a', 1), holding('x', 'b', 1)]);
    expect(again.delta).toBe(0.7);
    expect(again.to).toBe(1.7);
    expect(roundMoney(1.005 * 100)).toBe(100.5);
  });

  it('adding changes together never leaves 0.30000000000000004 behind (the database gets the exact piastres)', () => {
    // 0.1 × 3 books in the bundle, and 0.1 + 0.2 from two books: both are inexact in floating point
    const [three] = planBundlePriceShifts([change('a', 1, 1.1)], [holding('x', 'a', 10, { quantity: 3 })]);
    expect(three.delta).toBe(0.3);
    expect(three.to).toBe(10.3);
    const [sum] = planBundlePriceShifts([change('a', 1, 1.1), change('b', 1, 1.2)], [holding('x', 'a', 10), holding('x', 'b', 10)]);
    expect(sum.delta).toBe(0.3);
    expect(shiftsToApply([sum])).toEqual([{ bundle_variant_id: 'bv-x', delta: 0.3 }]);
  });

  it('the rows are fresh objects: planning twice gives the same answer and never mutates the inputs', () => {
    const changes = [change('a', 100, 150)];
    const holdings = [holding('x', 'a', 200)];
    const before = JSON.stringify([changes, holdings]);
    const one = planBundlePriceShifts(changes, holdings);
    const two = planBundlePriceShifts(changes, holdings);
    expect(two).toEqual(one);
    expect(JSON.stringify([changes, holdings])).toBe(before);
  });
});

describe('shiftsToApply', () => {
  it('sends the relative change of every ticked, applicable row and nothing else', () => {
    const rows = planBundlePriceShifts(
      [change('a', 100, 10)],
      [holding('big', 'a', 500), holding('tiny', 'a', 50)]
    );
    expect(rows.find((r) => r.bundleVariantId === 'bv-tiny')?.blocked).toBe(true);
    expect(shiftsToApply(rows)).toEqual([{ bundle_variant_id: 'bv-big', delta: -90 }]);
    expect(shiftsToApply([])).toEqual([]);
  });
});

describe('wording', () => {
  it('reads the amounts in Arabic digits and says which way the price goes', () => {
    expect(formatAmount(50)).toBe('٥٠');
    expect(formatAmount(2.5)).toBe('٢٫٥');
    expect(formatAmount(1234.5)).toMatch(/١[٬,]?٢٣٤٫٥/);
    expect(changeNoun(50)).toBe('زيادة ٥٠');
    expect(changeNoun(-30)).toBe('نقص ٣٠');
    expect(changeVerb(50)).toBe('هيزيد ٥٠');
    expect(changeVerb(-30)).toBe('هيقل ٣٠');
  });
});

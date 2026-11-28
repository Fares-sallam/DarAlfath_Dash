import { describe, expect, it } from 'vitest';
import { buildTiers, coverageIssues, fromLabel, priceForWeight, rangeLabel, tiersPayload, MAX_TIERS, type RateLike } from './shippingTiers';

const d = (to: string, price: string) => ({ to, price });

describe('buildTiers', () => {
  it('chains the tiers: each starts a thousandth above where the one before ends', () => {
    const b = buildTiers(0, [d('10', '135'), d('20', '200'), d('30', '260'), d('', '400')]);
    expect(b.ok).toBe(true);
    expect(b.rows).toEqual([
      { from: 0, to: 10, price: 135 },
      { from: 10.001, to: 20, price: 200 },
      { from: 20.001, to: 30, price: 260 },
      { from: 30.001, to: null, price: 400 },
    ]);
  });

  it('a lone unlimited tier is a flat price for every weight', () => {
    expect(buildTiers(0, [d('', '97')]).rows).toEqual([{ from: 0, to: null, price: 97 }]);
  });

  it('keeps decimals and rounds to a thousandth', () => {
    const b = buildTiers(0, [d('0.5', '60'), d('2.25', '70'), d('', '80')]);
    expect(b.rows.map((r) => [r.from, r.to])).toEqual([[0, 0.5], [0.501, 2.25], [2.251, null]]);
  });

  it('refuses a tier that ends at or below where it starts', () => {
    expect(buildTiers(0, [d('0', '10')]).ok).toBe(false);
    expect(buildTiers(0, [d('10', '10'), d('5', '20')]).errors[1]).toMatch(/أكبر من نهاية/);
    expect(buildTiers(0, [d('10', '10'), d('10', '20')]).errors[1]).toMatch(/أكبر من نهاية/);
  });

  it('a tier may end a thousandth above the previous one and no less', () => {
    expect(buildTiers(0, [d('10', '1'), d('10.001', '2')]).ok).toBe(true);
  });

  it('only the last tier may have no upper limit, and nothing follows it', () => {
    expect(buildTiers(0, [d('', '10'), d('20', '20')]).ok).toBe(false);
    expect(buildTiers(0, [d('', '10'), d('20', '20')]).errors[0]).toMatch(/بدون حد/);
    expect(buildTiers(0, [d('', '10'), d('', '20')]).ok).toBe(false);
  });

  it('needs a price on every tier', () => {
    expect(buildTiers(0, [d('10', ''), d('', '20')]).errors).toEqual(['اكتب السعر (رقم من صفر فأكثر)', null]);
    expect(buildTiers(0, [d('10', '-1')]).ok).toBe(false);
    expect(buildTiers(0, [d('10', 'abc')]).ok).toBe(false);
  });

  it('judges a later tier against the end of the earlier one even when the earlier one has a price missing', () => {
    const b = buildTiers(0, [d('10', ''), d('5', '20')]);
    expect(b.errors[1]).toMatch(/أكبر من نهاية/);
    expect(b.ok).toBe(false);
  });

  it('cannot start below zero, cannot be empty, and has a ceiling', () => {
    expect(buildTiers(-1, [d('10', '1')]).ok).toBe(false);
    expect(buildTiers(0, []).ok).toBe(false);
    const many = Array.from({ length: MAX_TIERS + 1 }, (_, i) => d(String(i + 1), '1'));
    expect(buildTiers(0, many).ok).toBe(false);
  });
});

describe('labels', () => {
  it('reads a chained start as «more than»', () => {
    expect(fromLabel(0)).toBe('0');
    expect(fromLabel(10.001)).toBe('أكثر من 10');
    expect(fromLabel(20.001)).toBe('أكثر من 20');
    expect(fromLabel(0.5)).toBe('0.5');
    expect(rangeLabel(0, 10)).toBe('من 0 إلى 10 كجم');
    expect(rangeLabel(10.001, 20)).toBe('أكثر من 10 إلى 20 كجم');
    expect(rangeLabel(20.001, null)).toBe('أكثر من 20 كجم فما فوق');
  });
});

const rate = (governorate: string, weight_from_kg: number, weight_to_kg: number | null, is_active = true): RateLike => ({ governorate, weight_from_kg, weight_to_kg, is_active });
const GOVS = ['القاهرة', 'أسوان'];

describe('coverageIssues', () => {
  it('a full ladder from 0 to no limit has no issue', () => {
    const rates = [rate('القاهرة', 0, 20), rate('القاهرة', 20.001, null), rate('أسوان', 0, null)];
    expect(coverageIssues(rates, GOVS).size).toBe(0);
  });

  it('finds the live Aswan case: 0 to 10, then 20.001 and up leaves 10 to 20 uncovered', () => {
    const rates = [rate('القاهرة', 0, 20), rate('القاهرة', 20.001, null), rate('أسوان', 0, 10), rate('أسوان', 20.001, null)];
    const issues = coverageIssues(rates, GOVS);
    expect([...issues.keys()]).toEqual(['أسوان']);
    expect(issues.get('أسوان')![0]).toMatch(/ثغرة بين 10 و20/);
  });

  it('flags a missing governorate, a late start, an open top end, and a touching pair', () => {
    expect(coverageIssues([], ['القاهرة']).get('القاهرة')![0]).toMatch(/مفيش أسعار/);
    expect(coverageIssues([rate('القاهرة', 1, null)], ['القاهرة']).get('القاهرة')![0]).toMatch(/الأقل/);
    expect(coverageIssues([rate('القاهرة', 0, 20)], ['القاهرة']).get('القاهرة')![0]).toMatch(/فوق 20/);
    expect(coverageIssues([rate('القاهرة', 0, 10), rate('القاهرة', 10, null)], ['القاهرة']).get('القاهرة')![0]).toMatch(/تداخل/);
  });

  it('ignores inactive tiers', () => {
    const rates = [rate('القاهرة', 0, null), rate('القاهرة', 5, 9, false)];
    expect(coverageIssues(rates, ['القاهرة']).size).toBe(0);
    expect(coverageIssues([rate('القاهرة', 0, null, false)], ['القاهرة']).size).toBe(1);
  });
});

describe('tiersPayload', () => {
  it('sends from, to and price only', () => {
    expect(tiersPayload([{ from: 0, to: 10, price: 135 }])).toEqual([{ from: 0, to: 10, price: 135 }]);
  });
});

describe('priceForWeight', () => {
  const ladder = buildTiers(0, [d('10', '135'), d('20', '200'), d('30', '260'), d('50', '330'), d('', '500')]).rows;

  it('a weight exactly on a boundary stays in the tier that ends there; just above it moves up', () => {
    const at = (kg: number) => priceForWeight(ladder, kg);
    expect([0, 5, 10].map(at)).toEqual([135, 135, 135]);
    expect([10.001, 15, 20].map(at)).toEqual([200, 200, 200]);
    expect([20.001, 30].map(at)).toEqual([260, 260]);
    expect([30.001, 50].map(at)).toEqual([330, 330]);
    expect([50.001, 80, 100].map(at)).toEqual([500, 500, 500]);
  });

  it('is null where the ladder stops', () => {
    expect(priceForWeight(buildTiers(0, [d('10', '135')]).rows, 11)).toBeNull();
  });
});

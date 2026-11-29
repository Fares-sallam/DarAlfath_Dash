import { describe, expect, it } from 'vitest';
import { groupRatesByGovernorate, priceRangeLabel, type RateLike } from './shippingGroups';

const r = (id: string, governorate: string, from: number, to: number | null, price: number, is_active = true): RateLike => ({
  id, governorate, weight_from_kg: from, weight_to_kg: to, price, is_active,
});

describe('groupRatesByGovernorate', () => {
  it('one group per governorate, in first-seen order, tiers lightest first', () => {
    const groups = groupRatesByGovernorate([
      r('a3', 'أسوان', 20.001, 30, 300),
      r('b1', 'أسيوط', 0, 10, 175),
      r('a1', 'أسوان', 0, 10, 175),
      r('a2', 'أسوان', 10.001, 20, 200),
    ]);
    expect(groups.map((g) => g.governorate)).toEqual(['أسوان', 'أسيوط']);
    expect(groups[0].tiers.map((t) => t.id)).toEqual(['a1', 'a2', 'a3']);
    expect([groups[0].min, groups[0].max]).toEqual([175, 300]);
    expect([groups[1].min, groups[1].max]).toEqual([175, 175]);
  });

  it('reads text prices as numbers (9 is not bigger than 10)', () => {
    const g = groupRatesByGovernorate([r('x', 'الأقصر', 0, 10, '9' as unknown as number), r('y', 'الأقصر', 10.001, 20, '10' as unknown as number)])[0];
    expect([g.min, g.max]).toEqual([9, 10]);
  });

  it('the range counts active tiers; with none active it falls back to all', () => {
    const mixed = groupRatesByGovernorate([r('a', 'سوهاج', 0, 10, 100), r('b', 'سوهاج', 10.001, 20, 500, false)])[0];
    expect([mixed.min, mixed.max, mixed.activeCount]).toEqual([100, 100, 1]);
    const none = groupRatesByGovernorate([r('a', 'قنا', 0, 10, 120, false), r('b', 'قنا', 10.001, null, 220, false)])[0];
    expect([none.min, none.max, none.activeCount]).toEqual([120, 220, 0]);
  });

  it('no rates, no groups', () => {
    expect(groupRatesByGovernorate([])).toEqual([]);
  });
});

describe('priceRangeLabel', () => {
  it('a single price or lowest-to-highest', () => {
    expect(priceRangeLabel(175, 175)).toBe('175 ج.م');
    expect(priceRangeLabel(175, 300)).toBe('175 إلى 300 ج.م');
  });
});

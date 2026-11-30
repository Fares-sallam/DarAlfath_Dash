import { describe, expect, it } from 'vitest';
import { countryScopeFilter, isEbookOrder, summarizeEbookOrders } from './ebookOrders';

const digital = [{ is_digital: true }];
const paper = [{ is_digital: false }];
const order = (over: Partial<{ status: string; total_price: number | string | null; created_at: string; order_items: { is_digital?: boolean | null }[] | null }> = {}) => ({
  status: 'تم التوصيل', total_price: 100, created_at: '2026-11-15T10:00:00Z', order_items: digital, ...over,
});

describe('isEbookOrder', () => {
  it('is true when any line is a digital edition', () => {
    expect(isEbookOrder({ order_items: digital })).toBe(true);
    expect(isEbookOrder({ order_items: [{ is_digital: false }, { is_digital: true }] })).toBe(true);
  });

  it('is false for paper-only, empty or missing lines (a missing flag is not digital)', () => {
    expect(isEbookOrder({ order_items: paper })).toBe(false);
    expect(isEbookOrder({ order_items: [{}, { is_digital: null }] })).toBe(false);
    expect(isEbookOrder({ order_items: [] })).toBe(false);
    expect(isEbookOrder({ order_items: null })).toBe(false);
    expect(isEbookOrder({})).toBe(false);
  });
});

describe('countryScopeFilter', () => {
  it('keeps the country\'s own orders and the ones with no country', () => {
    expect(countryScopeFilter('abc-1')).toBe('country_id.eq.abc-1,country_id.is.null');
  });
});

describe('summarizeEbookOrders', () => {
  const now = new Date(2026, 10, 30, 12, 0, 0); // 30 November 2026, local time

  it('counts e-book orders: all time, this month, and their money', () => {
    const stats = summarizeEbookOrders([
      order({ total_price: 149.99, created_at: new Date(2026, 10, 30, 9).toISOString() }),
      order({ total_price: '50', created_at: new Date(2026, 10, 1, 0, 30).toISOString() }),
      order({ total_price: 80, created_at: new Date(2026, 7, 20).toISOString() }),
    ], now);
    expect(stats.total).toBe(3);
    expect(stats.thisMonth).toBe(2);
    expect(stats.revenueThisMonth).toBeCloseTo(199.99, 2);
    expect(stats.revenueTotal).toBeCloseTo(279.99, 2);
  });

  it('ignores paper orders and cancelled or returned e-book orders', () => {
    const stats = summarizeEbookOrders([
      order({ order_items: paper }),
      order({ status: 'ملغي' }),
      order({ status: 'مرتجع' }),
      order({ status: 'جديد', total_price: 10 }),
    ], now);
    expect(stats.total).toBe(1);
    expect(stats.revenueTotal).toBe(10);
  });

  it('treats a missing or broken price as 0 and an empty list as all zeros', () => {
    expect(summarizeEbookOrders([order({ total_price: null }), order({ total_price: 'x' })], now).revenueTotal).toBe(0);
    expect(summarizeEbookOrders([], now)).toEqual({ total: 0, thisMonth: 0, revenueThisMonth: 0, revenueTotal: 0 });
  });

  it('starts the month on the 1st at midnight, local time', () => {
    const stats = summarizeEbookOrders([
      order({ created_at: new Date(2026, 9, 31, 23, 59).toISOString() }),
      order({ created_at: new Date(2026, 10, 1, 0, 0).toISOString() }),
    ], now);
    expect(stats.total).toBe(2);
    expect(stats.thisMonth).toBe(1);
  });
});

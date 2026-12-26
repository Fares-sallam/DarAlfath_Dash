import { describe, expect, it, vi } from 'vitest';
import type { ReportOrder } from '../data';
import { resolvePeriod } from '../period';

vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('../data', async (importOriginal) => ({ ...(await importOriginal<typeof import('../data')>()), fetchReportOrders: vi.fn() }));
vi.mock('@/lib/analytics/accounts', () => ({ fetchAccounts: vi.fn(async () => [{ id: 'acc', full_name: 'صاحب حساب', email: 'reader@example.com', phone: null, avatar_url: null }]) }));

import { fetchReportOrders } from '../data';
import { fetchAccounts } from '@/lib/analytics/accounts';
import { buildAnalyticsReport } from './analytics';

const order = (id: string, over: Record<string, unknown>): ReportOrder => ({
  id, user_id: null, country_id: 'eg', status: 'تم التوصيل', payment_status: 'مدفوع', total_price: 160, shipping_cost: 60, discount_amount: 0, cod_fee: 0, coupon_id: null, shipping_company_id: null,
  tracking_number: null, shipping_address: { name: 'زائر', phone: '01111111111', governorate: 'القليوبية', city: 'بنها' }, created_at: '2026-12-05T10:00:00Z', profiles: null, countries: null, coupons: null,
  payment_methods: { method_name: 'كاش' }, shipping_companies: null,
  order_items: [{ product_id: 'p', variant_id: 'v', quantity: 1, price_per_item: 100, discount_per_item: 0, is_digital: false, products: { id: 'p', title: 'كتاب', author: null, cost_price: 0 }, product_variants: { variant_name: 'ورقي', cost_price: 30 }, order_item_components: [] }],
  ...over,
}) as unknown as ReportOrder;

const now = new Date(2026, 11, 26, 12);
const scope = { period: resolvePeriod({ preset: 'thisMonth' }, now), generatedAt: now, country: null, currencySymbol: 'ج.م' };
const orders = [
  order('1', {}),
  order('2', { user_id: 'acc', shipping_address: { governorate: 'القليوبيه', city: 'بنها' } }),
  order('3', { shipping_address: { email: 'reader@example.com', governorate: 'القاهرة', city: 'المعادي' } }),
  order('4', { status: 'ملغي' }),
];

describe('the analytics report', () => {
  it('has the governorates and the cities on their own sheets, and the guests among the customers', async () => {
    vi.mocked(fetchReportOrders).mockResolvedValueOnce(orders);
    const doc = await buildAnalyticsReport(scope);
    const sheet = (title: string) => doc.sections.find((s) => s.title === title)!;
    expect(sheet('المحافظات').rows.map((r) => r.cells.slice(0, 2))).toEqual([['القليوبية', 2], ['القاهرة', 1]]);
    expect(sheet('المدن').rows.map((r) => r.cells.slice(0, 3))).toEqual([['بنها', 'القليوبية', 2], ['المعادي', 'القاهرة', 1]]);
    expect(sheet('العملاء الأعلى إنفاقًا').rows.map((r) => [r.cells[0], r.cells[1], r.cells[5]])).toEqual([['صاحب حساب', 'له حساب', 320], ['زائر', 'بدون حساب', 160]]);
    const card = (label: string) => doc.summary.find((s) => s.label === label)!.value;
    expect([card('إجمالي الإيرادات'), card('مبيعات الكتب (بدون الشحن)'), card('صافي الربح'), card('هامش الربح'), card('العملاء'), card('منهم بدون حساب')]).toEqual([480, 300, 210, 70, 2, 1]);
  });
  it('still comes out when the accounts cannot be read', async () => {
    vi.mocked(fetchReportOrders).mockResolvedValueOnce(orders);
    vi.mocked(fetchAccounts).mockRejectedValueOnce(new Error('offline'));
    expect((await buildAnalyticsReport(scope)).summary.find((s) => s.label === 'الطلبات الفعلية')!.value).toBe(3);
  });
});

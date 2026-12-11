import { describe, expect, it } from 'vitest';
import { countsAsNewOrder, isOnlinePayment, ordersBadge, UNCONFIRMED_STATUSES } from './ordersAttention';

describe('ordersAttention', () => {
  it('only the statuses before «تم التأكيد» are unconfirmed', () => {
    expect([...UNCONFIRMED_STATUSES]).toEqual(['جديد', 'قيد المراجعة']);
    for (const later of ['تم التأكيد', 'جاري الشحن', 'تم التوصيل', 'ملغي', 'مرتجع']) {
      expect((UNCONFIRMED_STATUSES as readonly string[]).includes(later)).toBe(false);
    }
  });

  it('cash on delivery and in-app purchases count as soon as they arrive', () => {
    expect(countsAsNewOrder({ payment_status: 'معلق', payment_methods: { provider: 'Cash on Delivery' } })).toBe(true);
    expect(countsAsNewOrder({ payment_status: 'معلق', payment_methods: [{ provider: 'Cash on Delivery' }] })).toBe(true);
    expect(countsAsNewOrder({ payment_status: 'مدفوع', payment_methods: { provider: 'apple_iap' } })).toBe(true);
    expect(countsAsNewOrder({ payment_status: 'معلق', payment_methods: null })).toBe(true);
    expect(countsAsNewOrder({})).toBe(true);
  });

  it('an online order counts once it is paid, not while the payment is still open or has failed', () => {
    for (const provider of ['paymob_card', 'paymob_apple_pay', 'paymob_wallet', 'paymob_fawry', 'PAYMOB_CARD']) {
      expect(isOnlinePayment({ payment_methods: { provider } })).toBe(true);
      expect(countsAsNewOrder({ payment_status: 'معلق', payment_methods: { provider } })).toBe(false);
      expect(countsAsNewOrder({ payment_status: 'فاشل', payment_methods: [{ provider }] })).toBe(false);
      expect(countsAsNewOrder({ payment_status: 'مدفوع', payment_methods: { provider } })).toBe(true);
    }
  });

  it('a provider that is missing or not a text does not break the count', () => {
    expect(isOnlinePayment({ payment_methods: { provider: null } })).toBe(false);
    expect(isOnlinePayment({ payment_methods: [] })).toBe(false);
    expect(isOnlinePayment({ payment_methods: { provider: 5 as unknown as string } })).toBe(false);
  });

  it('the badge adds new orders and edit requests, and says which is which', () => {
    expect(ordersBadge(0, 0)).toEqual({ total: 0, title: '' });
    expect(ordersBadge(3, 0)).toEqual({ total: 3, title: '3 طلب جديد بانتظار التأكيد' });
    expect(ordersBadge(0, 2)).toEqual({ total: 2, title: '2 طلب تعديل بانتظار ردّك' });
    expect(ordersBadge(3, 2)).toEqual({ total: 5, title: '3 طلب جديد بانتظار التأكيد · 2 طلب تعديل بانتظار ردّك' });
  });
});

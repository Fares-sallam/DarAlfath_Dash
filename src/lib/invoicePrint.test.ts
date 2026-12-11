import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Order } from '@/hooks/useOrders';

const state = vi.hoisted(() => ({
  printed: [] as Array<{ html: string; title: string }>,
  phone: '' as string,
  phoneCalls: 0,
  phoneFails: false,
}));

vi.mock('@/lib/reports/pdf', () => ({
  printHtml: async (html: string, title: string) => { state.printed.push({ html, title }); },
}));
vi.mock('@/lib/invoiceShop', async () => {
  const actual = await vi.importActual<typeof import('./invoiceShop')>('./invoiceShop');
  return {
    ...actual,
    fetchShopPhone: async () => { state.phoneCalls++; if (state.phoneFails) throw new Error('boom'); return state.phone; },
  };
});

import { printInvoice } from './invoice';

const order = { id: 'ORD-SYN-1', status: 'جديد', total_price: 100, shipping_cost: 0, discount_amount: 0, payment_status: 'معلق', created_at: '2026-12-01T10:00:00+00:00', updated_at: '2026-12-01T10:00:00+00:00', shipping_address: { name: 'عميل تجريبي', phone: '01000000000' }, order_items: [] } as unknown as Order;

beforeEach(() => { state.printed = []; state.phone = ''; state.phoneCalls = 0; state.phoneFails = false; });

describe('printInvoice and the shop phone', () => {
  it('reads the shop phone at print time and prints it in the contact box', async () => {
    state.phone = '0100 000 0000';
    await printInvoice(order);
    expect(state.phoneCalls).toBe(1);
    expect(state.printed).toHaveLength(1);
    expect(state.printed[0].title).toBe('فاتورة-ORD-SYN-1');
    expect(state.printed[0].html).toContain('data-testid="invoice-contact-phone">0100 000 0000<');
  });
  it('a phone passed in is used as it is, with no lookup', async () => {
    state.phone = '0111 111 1111';
    await printInvoice(order, { shopPhone: '0122 222 2222' });
    expect(state.phoneCalls).toBe(0);
    expect(state.printed[0].html).toContain('0122 222 2222');
    expect(state.printed[0].html).not.toContain('0111 111 1111');
  });
  it('with no phone set the invoice still prints, with the store link and without a phone row', async () => {
    await printInvoice(order);
    expect(state.printed).toHaveLength(1);
    expect(state.printed[0].html).not.toContain('invoice-contact-phone');
    expect(state.printed[0].html).toContain('invoice-contact-site');
  });
});

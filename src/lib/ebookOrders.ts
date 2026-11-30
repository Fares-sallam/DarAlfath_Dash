// E-book orders: what makes an order an e-book order, the counters the dashboard shows for them, and the country rule that lets an
// App Store / Google Play purchase (an order with no country: there is no shipping address behind it) be seen at all. Pure: no
// React, no Supabase.

export interface DigitalLine {
  is_digital?: boolean | null;
}

interface OrderLike {
  status: string;
  total_price: number | string | null;
  created_at: string;
  order_items?: readonly DigitalLine[] | null;
}

/** Cancelled and returned orders never became revenue (the same rule as everywhere else in the dashboard). */
const VOID = new Set(['ملغي', 'مرتجع']);

/** An order is an e-book order when at least one of its lines is a digital edition. */
export function isEbookOrder(order: { order_items?: readonly DigitalLine[] | null }): boolean {
  return (order.order_items ?? []).some((line) => line.is_digital === true);
}

/**
 * The PostgREST `or` filter for «the selected country»: that country's orders AND the ones with no country. A store purchase
 * made in the app has no country (no address, no shipping), so a plain `country_id = X` filter hid every one of them as soon as a
 * country was selected (the Analytics and Home figures already counted them).
 */
export function countryScopeFilter(countryId: string): string {
  return `country_id.eq.${countryId},country_id.is.null`;
}

export interface EbookOrderStats {
  /** e-book orders that count as sales (not cancelled, not returned), all time */
  total: number;
  /** the same, created from the first day of the month of `now` */
  thisMonth: number;
  revenueThisMonth: number;
  revenueTotal: number;
}

const money = (value: number | string | null | undefined) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** The e-book counters: from any list of orders (the ones that are not e-book orders are ignored). */
export function summarizeEbookOrders(orders: readonly OrderLike[], now: Date = new Date()): EbookOrderStats {
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const stats: EbookOrderStats = { total: 0, thisMonth: 0, revenueThisMonth: 0, revenueTotal: 0 };
  for (const order of orders) {
    if (!isEbookOrder(order) || VOID.has(order.status)) continue;
    const price = money(order.total_price);
    stats.total += 1;
    stats.revenueTotal += price;
    if (new Date(order.created_at).getTime() >= monthStart) {
      stats.thisMonth += 1;
      stats.revenueThisMonth += price;
    }
  }
  return stats;
}

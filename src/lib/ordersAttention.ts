/**
 * The number beside «إدارة الطلبات» in the menu: what is waiting for the staff.
 *
 *  - orders nobody has confirmed yet: «جديد» and «قيد المراجعة». It goes away by itself when the order moves to
 *    «تم التأكيد» or anything after it (shipping, delivered, cancelled, returned), because it is counted from the
 *    order's status as it is right now, not remembered.
 *  - customers' edit requests nobody answered yet (counted elsewhere: a request leaves the number when it is approved
 *    or refused).
 *
 * An order paid online is created as «جديد» before the customer has paid (the card page is still open, or was closed);
 * it is not a new order for the staff until the payment goes through, so it is left out until then.
 */

/** The statuses that mean "not confirmed yet". */
export const UNCONFIRMED_STATUSES = ['جديد', 'قيد المراجعة'] as const;

export interface AttentionOrderRow {
  payment_status?: string | null;
  /** Embedded payment method: one row, or a list of one, depending on how the API shaped it. */
  payment_methods?: { provider?: string | null } | { provider?: string | null }[] | null;
}

const providerOf = (row: AttentionOrderRow): string => {
  const pm = Array.isArray(row.payment_methods) ? row.payment_methods[0] : row.payment_methods;
  return typeof pm?.provider === 'string' ? pm.provider.toLowerCase() : '';
};

/** Paid through the online payment company (card, Apple Pay, wallet, Fawry). */
export const isOnlinePayment = (row: AttentionOrderRow): boolean => providerOf(row).startsWith('paymob');

/** An unconfirmed order the staff should look at: any order, except one waiting for an online payment that has not come. */
export function countsAsNewOrder(row: AttentionOrderRow): boolean {
  return !(isOnlinePayment(row) && row.payment_status !== 'مدفوع');
}

/** What the menu shows and says: the two numbers, their sum and the sentence for the tooltip. */
export function ordersBadge(newOrders: number, pendingChanges: number): { total: number; title: string } {
  const parts: string[] = [];
  if (newOrders > 0) parts.push(`${newOrders} طلب جديد بانتظار التأكيد`);
  if (pendingChanges > 0) parts.push(`${pendingChanges} طلب تعديل بانتظار ردّك`);
  return { total: newOrders + pendingChanges, title: parts.join(' · ') };
}

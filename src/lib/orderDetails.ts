/**
 * The rules behind the order page («تفاصيل الطلب»): which step comes next, the weight table, what is paid and what is
 * left, and where the customer's name leads. Pure functions, no React, so they can be tested hard.
 */

/** The normal road of an order, in order. «ملغي» and «مرتجع» are exits, not steps. */
export const STATUS_FLOW = ['جديد', 'قيد المراجعة', 'تم التأكيد', 'جاري الشحن', 'تم التوصيل'] as const;
export const ALL_ORDER_STATUSES = [...STATUS_FLOW, 'ملغي', 'مرتجع'] as const;

/** Statuses that are asked about before they are saved (the customer is told, and stock moves). */
export const CONFIRM_STATUSES: readonly string[] = ['ملغي', 'مرتجع'];
export const needsConfirm = (status: string): boolean => CONFIRM_STATUSES.includes(status);

export interface NextStep { to: string; label: string }

/**
 * The one big button of the page: what usually happens next. A new order (or one under review) is confirmed; the
 * rest follow the road. Nothing after delivery, and nothing for a cancelled or returned order.
 */
export function nextStep(status: string): NextStep | null {
  switch (status) {
    case 'جديد':
    case 'قيد المراجعة':
      return { to: 'تم التأكيد', label: 'تأكيد الطلب' };
    case 'تم التأكيد':
      return { to: 'جاري الشحن', label: 'ابدأ الشحن' };
    case 'جاري الشحن':
      return { to: 'تم التوصيل', label: 'تم التوصيل' };
    default:
      return null;
  }
}

/** Where the status sits on the road: -1 for «ملغي» / «مرتجع» / anything unknown. */
export const stepIndex = (status: string): number => (STATUS_FLOW as readonly string[]).indexOf(status);

/* ───────────────────────── weight ───────────────────────── */

export interface WeightItemInput {
  id: string;
  quantity: number;
  is_digital?: boolean;
  products?: { title?: string | null } | null;
  product_variants?: { variant_name?: string | null; weight_kg?: number | null } | null;
}

export interface WeightLine {
  id: string;
  title: string;
  variant: string | null;
  quantity: number;
  /** kg of one copy, or null when the order has no weight for it (a bundle line, an old book). */
  unitKg: number | null;
  /** unitKg × quantity, or null when unitKg is unknown. */
  totalKg: number | null;
}

export interface WeightSummary {
  /** Paper items only, in the order they were bought. */
  lines: WeightLine[];
  /** The weight of the lines whose weight is known. */
  knownKg: number;
  /** Paper lines with no weight: the total is short by their weight. */
  unknownCount: number;
  /** E-books: they weigh nothing and never ship. */
  digitalCount: number;
  /** Copies of paper items (the count to pack). */
  copies: number;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function weightSummary(items: readonly WeightItemInput[] | null | undefined): WeightSummary {
  const lines: WeightLine[] = [];
  let knownKg = 0;
  let unknownCount = 0;
  let digitalCount = 0;
  let copies = 0;
  for (const it of items ?? []) {
    if (it.is_digital) { digitalCount += 1; continue; }
    const qty = Number.isFinite(it.quantity) && it.quantity > 0 ? it.quantity : 0;
    const raw = it.product_variants?.weight_kg;
    const unit = typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
    const total = unit === null ? null : round3(unit * qty);
    if (total === null) unknownCount += 1; else knownKg += total;
    copies += qty;
    lines.push({
      id: it.id,
      title: it.products?.title?.trim() || 'منتج محذوف',
      variant: it.product_variants?.variant_name?.trim() || null,
      quantity: qty,
      unitKg: unit,
      totalKg: total,
    });
  }
  return { lines, knownKg: round3(knownKg), unknownCount, digitalCount, copies };
}

/* ───────────────────────── money ───────────────────────── */

export interface MoneyInput {
  total_price: number;
  shipping_cost: number;
  discount_amount: number;
  cod_fee?: number;
  status?: string;
  payment_status?: string;
  order_items?: { quantity: number; price_per_item: number; discount_per_item: number }[] | null;
}

export interface MoneySummary {
  /** The books after their own discounts. */
  subtotal: number;
  /** Number of copies across all lines (what «عناصر» counts). */
  units: number;
  shipping: number;
  /** The coupon / order discount. */
  discount: number;
  /** «رسوم تحصيل» (cash on delivery), already inside the total. */
  codFee: number;
  total: number;
  /** What the books cost after every discount: the charged total minus shipping and the collection fee (never below zero). */
  beforeShipping: number;
  paid: number;
  remaining: number;
}

const num = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0);

/**
 * Paid and remaining come from the payment status alone: the store records «مدفوع» or not, never a part payment.
 * A cancelled order owes nothing.
 */
export function moneySummary(o: MoneyInput): MoneySummary {
  let subtotal = 0;
  let units = 0;
  for (const it of o.order_items ?? []) {
    subtotal += (num(it.price_per_item) - num(it.discount_per_item)) * num(it.quantity);
    units += num(it.quantity);
  }
  const total = num(o.total_price);
  const paid = o.payment_status === 'مدفوع' ? total : 0;
  const remaining = o.status === 'ملغي' ? 0 : Math.max(0, total - paid);
  return {
    subtotal: Math.round(subtotal * 100) / 100,
    units,
    shipping: num(o.shipping_cost),
    discount: num(o.discount_amount),
    codFee: num(o.cod_fee),
    total,
    beforeShipping: Math.max(0, Math.round((total - num(o.shipping_cost) - num(o.cod_fee)) * 100) / 100),
    paid,
    remaining,
  };
}

/* ───────────────────────── the customer link ───────────────────────── */

export interface CustomerLinkInput {
  id: string;
  user_id?: string | null;
  shipping_address?: { email?: string | null; phone?: string | null } | null;
}

/**
 * The customers list's own key for the buyer of this order: the account id, or for someone who bought without an
 * account «guest:» plus the email, or plus «tel:» and the number when no email was left (the same rule as the list).
 */
export function customerKeyOf(o: CustomerLinkInput): string | null {
  if (o.user_id) return o.user_id;
  const email = (o.shipping_address?.email ?? '').trim().toLowerCase();
  if (email) return `guest:${email}`;
  const phone = (o.shipping_address?.phone ?? '').replace(/\D/g, '');
  return phone ? `guest:tel:${phone}` : null;
}

/** «إدارة العملاء» opened on this buyer's file. The order id is a second way to find them when the key is not enough. */
export function customerLink(o: CustomerLinkInput): string {
  const params = new URLSearchParams();
  const key = customerKeyOf(o);
  if (key) params.set('customer', key);
  params.set('order', o.id);
  return `/customers?${params.toString()}`;
}

/** The customer the link points at: by key first, else the one who owns the order. */
export function findLinkedCustomer<T extends { id: string; orderIds?: string[] }>(
  customers: readonly T[],
  key: string | null | undefined,
  orderId: string | null | undefined,
): T | null {
  if (key) {
    const byKey = customers.find((c) => c.id === key);
    if (byKey) return byKey;
  }
  if (orderId) {
    const byOrder = customers.find((c) => (c.orderIds ?? []).includes(orderId));
    if (byOrder) return byOrder;
  }
  return null;
}

/* ───────────────────────── dates ───────────────────────── */

/** «قبل شهر» / «اليوم» for the line under the order number. `now` is passed in so it can be tested. */
export function relativeAgo(iso: string, now: Date = new Date()): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '';
  const diffSec = Math.round((then - now.getTime()) / 1000);
  const rtf = new Intl.RelativeTimeFormat('ar-EG', { numeric: 'auto' });
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31_536_000], ['month', 2_592_000], ['week', 604_800], ['day', 86_400], ['hour', 3_600], ['minute', 60],
  ];
  for (const [unit, secs] of steps) {
    if (Math.abs(diffSec) >= secs) return rtf.format(Math.round(diffSec / secs), unit);
  }
  return rtf.format(0, 'minute');
}

// The numbers of the analytics page. The page, the home charts and the downloadable report all read them from here, so they cannot disagree.
// Pure: no React, no Supabase.
import { accountsByEmail, customerKey, isGuestKey } from '@/lib/customerIdentity';
import {
  customerPhone, isRealOrder, lineCost, orderCost, orderSales, orderUnits, paymentLabel, stockMovementByVariant, unitCost, type ReportOrder,
} from '@/lib/reports/data';
import { governorateOf } from './regions';
import { DAY_NAMES, grainFor, slotKey, slots, type AnalyticsRange, type Grain } from './period';

const num = (v: unknown) => Number(v) || 0;
const share = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);

/* ── Totals ── */

export interface Summary {
  /** Real orders: everything but the cancelled and the returned */
  orders: number;
  voidOrders: number;
  voidValue: number;
  /** Of all the orders placed, 0..100 */
  voidRate: number;
  /** What the customers pay, shipping and collection fee included */
  revenue: number;
  shipping: number;
  /** What the books themselves sold for */
  sales: number;
  cost: number;
  /** sales − cost: the shipping is the courier's money, not a profit */
  profit: number;
  /** profit ÷ sales, 0..100 */
  margin: number;
  averageOrder: number;
  units: number;
  collected: number;
  outstanding: number;
  /** Paper copies sold whose cost was never filled in: the profit counts them as if they were free */
  unknownCostUnits: number;
  unknownCostSales: number;
  unknownCostTitles: string[];
}

export function summarize(orders: readonly ReportOrder[]): Summary {
  const real = orders.filter(isRealOrder);
  const gone = orders.filter((o) => !isRealOrder(o));
  const sum = (list: readonly ReportOrder[], f: (o: ReportOrder) => number) => list.reduce((s, o) => s + f(o), 0);
  const revenue = sum(real, (o) => num(o.total_price));
  const sales = sum(real, orderSales);
  const cost = sum(real, orderCost);
  const collected = sum(real.filter((o) => o.payment_status === 'مدفوع'), (o) => num(o.total_price));
  const unknown = real.flatMap((o) => o.order_items ?? []).filter((i) => unitCost(i) === null);
  return {
    orders: real.length,
    voidOrders: gone.length,
    voidValue: sum(gone, (o) => num(o.total_price)),
    voidRate: share(gone.length, orders.length),
    revenue,
    shipping: sum(real, (o) => num(o.shipping_cost)),
    sales,
    cost,
    profit: sales - cost,
    margin: share(sales - cost, sales),
    averageOrder: real.length ? revenue / real.length : 0,
    units: sum(real, orderUnits),
    collected,
    outstanding: revenue - collected,
    unknownCostUnits: unknown.reduce((s, i) => s + num(i.quantity), 0),
    unknownCostSales: unknown.reduce((s, i) => s + num(i.price_per_item) * num(i.quantity), 0),
    unknownCostTitles: [...new Set(unknown.map((i) => i.products?.title.trim()).filter((t): t is string => !!t))],
  };
}

/** Change against the earlier stretch in percent. null when there was nothing to compare with (from zero there is no percentage). */
export function change(current: number, previous: number | null | undefined): number | null {
  if (previous === null || previous === undefined || previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}

export const upTo = (orders: readonly ReportOrder[], cutoff: Date) => orders.filter((o) => new Date(o.created_at).getTime() <= cutoff.getTime());

/* ── Over time ── */

export interface TrendPoint { key: string; label: string; title: string; orders: number; units: number; revenue: number; sales: number; cost: number; profit: number }

export function trendOf(orders: readonly ReportOrder[], range: Pick<AnalyticsRange, 'from' | 'to'>, now: Date): { grain: Grain; points: TrendPoint[] } {
  const real = orders.filter(isRealOrder);
  const first = orders.reduce<Date | null>((m, o) => { const d = new Date(o.created_at); return !m || d < m ? d : m; }, null);
  const from = range.from ?? first;
  if (!from) return { grain: 'day', points: [] };
  const to = range.to ?? now;
  const grain = grainFor(from, to);
  const points = slots(from, to, now, grain).map((s): TrendPoint => ({ ...s, orders: 0, units: 0, revenue: 0, sales: 0, cost: 0, profit: 0 }));
  const byKey = new Map(points.map((p) => [p.key, p]));
  for (const o of real) {
    const p = byKey.get(slotKey(new Date(o.created_at), grain));
    if (!p) continue;
    p.orders += 1;
    p.units += orderUnits(o);
    p.revenue += num(o.total_price);
    p.sales += orderSales(o);
    p.cost += orderCost(o);
    p.profit = p.sales - p.cost;
  }
  return { grain, points };
}

/** When people order: by day of the week (from Sunday, like «هذا الأسبوع») and by hour of the day. */
export function orderTimes(orders: readonly ReportOrder[]) {
  const days = DAY_NAMES.map((label, day) => ({ day, label, orders: 0 }));
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, label: `${String(h).padStart(2, '0')}:00`, orders: 0 }));
  for (const o of orders.filter(isRealOrder)) {
    const d = new Date(o.created_at);
    days[d.getDay()].orders += 1;
    hours[d.getHours()].orders += 1;
  }
  return { days, hours };
}

/* ── Books ── */

export interface BookStat {
  productId: string; title: string; author: string; cover: string | null;
  units: number; revenue: number; cost: number;
  /** Of all the copies sold / of all the books' sales, 0..100 */
  unitShare: number; revenueShare: number;
}

export function booksOf(orders: readonly ReportOrder[], by: 'units' | 'revenue' = 'units'): BookStat[] {
  const map = new Map<string, BookStat>();
  for (const item of orders.filter(isRealOrder).flatMap((o) => o.order_items ?? [])) {
    const p = item.products;
    if (!p) continue;
    const b = map.get(p.id) ?? { productId: p.id, title: p.title.trim(), author: p.author ?? '', cover: p.cover_url ?? null, units: 0, revenue: 0, cost: 0, unitShare: 0, revenueShare: 0 };
    b.units += num(item.quantity);
    b.revenue += num(item.price_per_item) * num(item.quantity);
    b.cost += lineCost(item);
    map.set(p.id, b);
  }
  const books = [...map.values()];
  const units = books.reduce((s, b) => s + b.units, 0);
  const revenue = books.reduce((s, b) => s + b.revenue, 0);
  for (const b of books) { b.unitShare = share(b.units, units); b.revenueShare = share(b.revenue, revenue); }
  const other = by === 'units' ? 'revenue' : 'units';
  return books.sort((a, b) => b[by] - a[by] || b[other] - a[other] || a.title.localeCompare(b.title, 'ar'));
}

/* ── Splits ── */

export interface Slice { name: string; count: number; value: number; percentage: number }

function split(orders: readonly ReportOrder[], nameOf: (o: ReportOrder) => string): Slice[] {
  const map = new Map<string, Slice>();
  for (const o of orders) {
    const name = nameOf(o);
    const s = map.get(name) ?? { name, count: 0, value: 0, percentage: 0 };
    s.count += 1;
    s.value += num(o.total_price);
    map.set(name, s);
  }
  return [...map.values()].map((s) => ({ ...s, percentage: share(s.count, orders.length) })).sort((a, b) => b.count - a.count || b.value - a.value);
}

/** Every order, the cancelled and the returned included. */
export const statusesOf = (orders: readonly ReportOrder[]) => split(orders, (o) => o.status || 'غير محدد');
export const paymentsOf = (orders: readonly ReportOrder[]) => split(orders.filter(isRealOrder), paymentLabel);

/* ── Customers ── */

export interface Account { id: string; full_name: string | null; email: string | null; phone: string | null; avatar_url: string | null }

export interface CustomerStat {
  key: string;
  name: string;
  /** Bought without an account */
  isGuest: boolean;
  phone: string;
  avatar: string | null;
  /** «المنوفية - تلا», of the latest order that has an address */
  place: string;
  orders: number;
  spent: number;
  lastAt: string;
  lastOrderId: string;
}

/** Everyone who bought, with an account or without one, the biggest spender first. */
export function customersOf(orders: readonly ReportOrder[], accounts: readonly Account[]): CustomerStat[] {
  const idByEmail = accountsByEmail(accounts);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const map = new Map<string, CustomerStat>();
  const oldestFirst = orders.filter(isRealOrder).sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const o of oldestFirst) {
    // an order that says nothing about its buyer is still a purchase: it stands on its own
    const key = customerKey(o, idByEmail) ?? `order:${o.id}`;
    const account = byId.get(key);
    const c = map.get(key) ?? {
      key, name: '', isGuest: isGuestKey(key) || key.startsWith('order:'), phone: '', avatar: account?.avatar_url ?? null, place: '', orders: 0, spent: 0, lastAt: '', lastOrderId: '',
    };
    // the account's own name, else the one written on the latest order
    const written = o.shipping_address?.name?.trim() || o.shipping_address?.full_name?.trim() || '';
    c.name = account?.full_name?.trim() || o.profiles?.full_name?.trim() || written || c.name;
    c.avatar = c.avatar ?? o.profiles?.avatar_url ?? null;
    c.phone = customerPhone(o) || account?.phone || c.phone;
    c.place = [governorateOf(o), o.shipping_address?.city?.trim()].filter((v, i, all) => v && all.indexOf(v) === i).join(' - ') || c.place;
    c.orders += 1;
    c.spent += num(o.total_price);
    c.lastAt = o.created_at;
    c.lastOrderId = o.id;
    map.set(key, c);
  }
  return [...map.values()]
    .map((c) => ({ ...c, name: c.name || c.phone || 'زائر' }))
    .sort((a, b) => b.spent - a.spent || b.orders - a.orders || a.name.localeCompare(b.name, 'ar'));
}

/* ── Stock ── */

export interface StockRow {
  variant_id: string | null;
  product_id: string;
  title: string;
  copy: string;
  stock: number;
  available: number;
  min: number;
  level: string;
  digital: boolean;
  cost: number;
  createdAt: string | null;
}

export interface MovedStock { key: string; title: string; copy: string; moved: number; available: number | null }

/** The paper copies that left the shelves most; a bundle counts as the books inside it. */
export function turnoverOf(orders: readonly ReportOrder[], rows: readonly StockRow[]): MovedStock[] {
  const rowOf = new Map(rows.filter((r) => r.variant_id).map((r) => [r.variant_id as string, r]));
  const names = new Map<string, { title: string; copy: string }>();
  for (const item of orders.filter(isRealOrder).flatMap((o) => o.order_items ?? [])) {
    for (const c of item.order_item_components ?? []) if (c.title) names.set(c.variant_id, { title: c.title, copy: c.variant_name ?? '' });
    if (item.products) names.set(item.variant_id ?? `p:${item.product_id}`, { title: item.products.title, copy: item.product_variants?.variant_name ?? '' });
  }
  return [...stockMovementByVariant([...orders]).entries()]
    .map(([key, moved]) => {
      const row = rowOf.get(key);
      const named = row ? { title: row.title, copy: row.copy } : names.get(key) ?? { title: 'كتاب', copy: '' };
      return { key, title: named.title.trim(), copy: named.copy, moved, available: row ? row.available : null };
    })
    .sort((a, b) => b.moved - a.moved || a.title.localeCompare(b.title, 'ar'));
}

/** Paper copies at or under their alert number (the same levels as «إدارة المخزون»), the emptiest first. */
export const restockOf = (rows: readonly StockRow[]) =>
  rows.filter((r) => !r.digital && (r.level === 'حرج' || r.level === 'منخفض')).sort((a, b) => a.available - b.available || b.min - a.min || a.title.localeCompare(b.title, 'ar'));

export const STAGNANT_DAYS = 90;

/** Paper copies on the shelf that none was sold of in the last 90 days, and that have been there that long; most money tied up first. */
export function stagnantOf(rows: readonly StockRow[], lastOrders: readonly ReportOrder[], now: Date, days = STAGNANT_DAYS) {
  const since = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  const moved = stockMovementByVariant(lastOrders.filter((o) => new Date(o.created_at) >= since));
  return rows
    .filter((r) => !r.digital && r.variant_id && r.available > 0 && !moved.has(r.variant_id) && !moved.has(`p:${r.product_id}`) && (!r.createdAt || new Date(r.createdAt) < since))
    .map((r) => ({ ...r, tied: r.cost * r.available }))
    .sort((a, b) => b.tied - a.tied || b.available - a.available);
}


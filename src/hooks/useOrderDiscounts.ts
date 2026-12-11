import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { candidateOffers, hasUsableSnapshot, type DiscountItem, type OfferForOrder, type VariantPrices } from '@/lib/orderDiscounts';

/**
 * What the order page needs, besides the order itself, to say which offers its prices came from (see lib/orderDiscounts):
 * the copies' price lists, and the offers that were running when the order was made, each with the copies it covers.
 *
 * READ ONLY. Nothing here writes, and every read is limited to ids that belong to this one order (`in (…)` on its copies,
 * `eq` on its country, `in (…)` on offers that were already narrowed by date and by price). The tables are admin-only by
 * row-level security, so this answers only for a signed-in staff member. A failure never reaches the page as an error:
 * the discounts just stay unexplained (the order still shows what it was charged), and nothing about the order, a customer
 * or a key is written to the console.
 */

export interface OrderDiscountContext {
  prices: Map<string, VariantPrices>;
  offers: OfferForOrder[];
}

export const EMPTY_DISCOUNT_CONTEXT: OrderDiscountContext = { prices: new Map(), offers: [] };

/** At most this many offers are asked about (each is one database call); more than this is not a real order. */
export const MAX_OFFERS_ASKED = 8;
/** An order never has more distinct copies than this; past it the lookup is skipped instead of building a huge query. */
export const MAX_VARIANTS = 100;

const asNum = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const first = (...vals: unknown[]): number | null => {
  for (const v of vals) {
    const n = asNum(v);
    if (n != null) return n;
  }
  return null;
};
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64;
/** A row of an answer: anything else in the list (null, a number, text) is skipped, never read from. */
const rowsOf = <R>(data: unknown): R[] => (Array.isArray(data) ? data.filter((r) => r !== null && typeof r === 'object' && !Array.isArray(r)) : []) as R[];

interface VariantRow { id: string; price?: unknown; base_price?: unknown; sale_price?: unknown; sale_channel?: unknown }
interface CountryPriceRow { variant_id: string; price?: unknown; base_price?: unknown; sale_price?: unknown }

/**
 * Mirrors the order function: the price a copy started from is the sale price (or the price) of the edition, and on the
 * channel a sale is not for it is its list price (the higher of list and sale); the list price offers are taken from is the
 * country's when there is one (apply_offers' own COALESCE).
 */
export function pricesFromRows(variantRows: unknown, countryPriceRows: unknown): Map<string, VariantPrices> {
  const variants = rowsOf<VariantRow>(variantRows);
  const byVariant = new Map(rowsOf<CountryPriceRow>(countryPriceRows).map((c) => [c.variant_id, c]));
  const out = new Map<string, VariantPrices>();
  for (const v of variants) {
    if (!isId(v.id)) continue;
    const c = byVariant.get(v.id);
    const sale = first(v.sale_price, v.price);
    const listVariant = first(v.base_price, v.price);
    const base = first(c?.base_price, v.base_price, c?.price, v.price);
    const alt = sale != null && listVariant != null ? Math.max(listVariant, sale) : null;
    out.set(v.id, {
      base,
      current: sale,
      alsoCurrent: [alt, first(c?.sale_price, c?.price)].filter((x): x is number => x != null),
    });
  }
  return out;
}

export interface OrderForDiscounts {
  id: string;
  country_id?: string | null;
  created_at?: string | null;
  order_items?: {
    id: string; variant_id?: string | null; quantity: number; price_per_item: number; discount_per_item?: number | null;
    list_price_per_item?: number | string | null; offers_applied?: unknown;
  }[] | null;
}

export async function loadOrderDiscountContext(order: OrderForDiscounts): Promise<OrderDiscountContext> {
  const items: DiscountItem[] = (order.order_items ?? []).map((i) => ({
    id: i.id, variant_id: i.variant_id ?? null, quantity: i.quantity, price_per_item: i.price_per_item, discount_per_item: i.discount_per_item ?? 0,
    list_price_per_item: i.list_price_per_item ?? null, offers_applied: i.offers_applied ?? null,
  }));
  // a line that stored its offers at order time is explained from them: nothing to look up for it (a whole order of such lines asks nothing)
  const variantIds = [...new Set(items.filter((i) => !hasUsableSnapshot(i)).map((i) => i.variant_id).filter(isId))];
  const createdAt = order.created_at ?? '';
  if (variantIds.length === 0 || variantIds.length > MAX_VARIANTS || !Number.isFinite(Date.parse(createdAt))) return EMPTY_DISCOUNT_CONTEXT;

  // 1) the copies' price lists
  const [variantsRes, countryRes] = await Promise.all([
    supabase.from('product_variants').select('id, price, base_price, sale_price, sale_channel').in('id', variantIds),
    order.country_id && isId(order.country_id)
      ? supabase.from('product_variant_country_prices').select('variant_id, price, base_price, sale_price').in('variant_id', variantIds).eq('country_id', order.country_id)
      : Promise.resolve({ data: [] as CountryPriceRow[], error: null }),
  ]);
  if (variantsRes.error || !variantsRes.data) return EMPTY_DISCOUNT_CONTEXT;
  const prices = pricesFromRows(variantsRes.data, countryRes.error ? [] : countryRes.data);

  // 2) the offers that had started by then (the end date is checked in code: no filter string is built from data)
  const offersRes = await supabase
    .from('discount_offers')
    .select('id, name, kind, value, get_discount, starts_at, ends_at, include_digital')
    .lte('starts_at', new Date(createdAt).toISOString());
  if (offersRes.error || !offersRes.data) return { prices, offers: [] };
  const offers: OfferForOrder[] = rowsOf<Record<string, unknown>>(offersRes.data)
    .filter((o) => isId(o.id) && typeof o.name === 'string' && typeof o.kind === 'string' && typeof o.starts_at === 'string')
    .map((o) => ({
      id: o.id as string,
      name: (o.name as string).slice(0, 200),
      kind: o.kind as string,
      value: asNum(o.value),
      get_discount: asNum(o.get_discount),
      starts_at: o.starts_at as string,
      ends_at: typeof o.ends_at === 'string' ? o.ends_at : null,
      include_digital: o.include_digital === true,
      coverage: null,
    }));

  // 3) only the offers that explain a price by date and arithmetic are asked what they cover
  const asked = candidateOffers({ items, createdAt, prices, offers }).slice(0, MAX_OFFERS_ASKED);
  if (asked.length === 0) return { prices, offers: [] };

  const targetsRes = await supabase.from('discount_offer_targets').select('offer_id, product_id, node_id').in('offer_id', asked.map((o) => o.id));
  const targets = targetsRes.error ? [] : rowsOf<{ offer_id: string; product_id: string | null; node_id: string | null }>(targetsRes.data);

  const withCoverage = await Promise.all(asked.map(async (offer): Promise<OfferForOrder> => {
    const mine = targets.filter((t) => t.offer_id === offer.id);
    const productIds = mine.map((t) => t.product_id).filter(isId);
    const nodeIds = mine.map((t) => t.node_id).filter(isId);
    if (productIds.length === 0 && nodeIds.length === 0) return { ...offer, coverage: new Set<string>() };
    // «covers»: the same database function the offers page uses for its preview (percent 0 changes no price, it only lists the copies)
    const { data, error } = await supabase.rpc('offer_preview', {
      p_kind: 'percent', p_value: 0, p_product_ids: productIds, p_node_ids: nodeIds, p_include_digital: offer.include_digital === true,
    });
    if (error) return { ...offer, coverage: new Set<string>() };
    return { ...offer, coverage: new Set(rowsOf<{ variant_id?: unknown }>(data).map((r) => r.variant_id).filter(isId)) };
  }));

  return { prices, offers: withCoverage };
}

/** Stable for the same order and the same lines; changes when a line, its quantity or its price changes (the customer edited it). */
const signature = (o: OrderForDiscounts) =>
  (o.order_items ?? []).map((i) => `${i.id}:${i.variant_id ?? ''}:${i.quantity}:${i.price_per_item}:${i.discount_per_item ?? 0}:${i.list_price_per_item ?? ''}:${i.offers_applied == null ? '' : JSON.stringify(i.offers_applied).length}`).join('|');

export function useOrderDiscounts(order: OrderForDiscounts | null | undefined) {
  return useQuery({
    queryKey: ['order-discounts', order?.id ?? null, order?.country_id ?? null, order?.created_at ?? null, order ? signature(order) : ''],
    enabled: !!order && (order.order_items?.length ?? 0) > 0,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      try {
        return await loadOrderDiscountContext(order as OrderForDiscounts);
      } catch {
        return EMPTY_DISCOUNT_CONTEXT;   // the page still shows what was charged; nothing is logged (no order or customer data in a console)
      }
    },
  });
}

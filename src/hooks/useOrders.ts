import { useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import { useCountry } from '@/contexts/CountryContext';
import { notifyOrderStatusChange, getCurrentOrderStatus } from '@/lib/orderStatusEmail';
import { countryScopeFilter } from '@/lib/ebookOrders';
import { UNCONFIRMED_STATUSES, countsAsNewOrder, type AttentionOrderRow } from '@/lib/ordersAttention';

/* ── Types ── */
export interface OrderItem {
  id: string;
  product_id: string;
  variant_id?: string | null;
  quantity: number;
  price_per_item: number;
  discount_per_item: number;
  /** One copy's price before any offer, written when the order was made (null on orders made before 2026-12-11). */
  list_price_per_item?: number | null;
  /** The offers that lowered it, written when the order was made: [{offer_id, name, kind, value, get_discount, buy_qty, get_qty, saved_per_item}]. */
  offers_applied?: unknown;
  is_digital: boolean;
  products: {
    id: string;
    title: string;
    author: string;
    cover_url?: string | null;
    type: string;
  } | null;
  product_variants?: {
    id: string;
    variant_name: string;
    weight_kg?: number | null;
  } | null;
  /** Only on a bundle line: which books to pack, captured (title included)
   *  when the order was placed, so editing or deleting the bundle or a
   *  book later never rewrites this order. quantity is already the total
   *  for this line (the book's count in the bundle × bundles ordered). */
  order_item_components?: {
    quantity: number;
    title: string;
    variant_name?: string | null;
  }[];
}

export interface ShippingAddress {
  name?: string;
  phone?: string;
  email?: string;
  governorate?: string;
  city?: string;
  country?: string;
  street?: string;
  building?: string;
  floor?: string;
  apartment?: string;
  notes?: string;
}

export interface Order {
  id: string;
  user_id?: string | null;
  country_id?: string | null;
  status: string;
  total_price: number;
  shipping_cost: number;
  discount_amount: number;
  cod_fee?: number;
  cod_fee_percent?: number;
  coupon_id?: string | null;
  payment_method_id?: string | null;
  payment_status: string;
  shipping_company_id?: string | null;
  tracking_number?: string | null;
  /** Typed by an admin; empty = the invoice uses the order number. */
  invoice_number?: string | null;
  shipping_address?: ShippingAddress | null;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  /** When the customer last changed this order himself (its books or its delivery details, «تعديل الطلب»); null = never. */
  customer_edited_at?: string | null;
  // Joined
  profiles?: {
    id: string;
    full_name?: string | null;
    phone?: string | null;
    avatar_url?: string | null;
  } | null;
  countries?: { name: string; currency_symbol: string } | null;
  coupons?: { code: string; type?: string | null; value?: number | null } | null;
  payment_methods?: { method_name: string; provider?: string | null } | null;
  shipping_companies?: { company_name: string; logo_url?: string | null } | null;
  order_items?: OrderItem[];
}

/** ما تُرجعه قائمة الطلبات فقط: عنوان الكتاب والكمية، بلا أسعار السطر.
 *  نوع منفصل عن OrderItem عمدًا — القائمة لا تجلب price_per_item ولا
 *  discount_per_item، وادّعاء أنها كاملة عبر cast يخفي أنها undefined. */
export interface OrderItemSummary {
  id: string;
  quantity: number;
  /** true for an e-book line: what marks an e-book order in the list */
  is_digital?: boolean | null;
  products: { title: string } | null;
}

export type OrderListRow = Omit<Order, 'order_items'> & {
  order_items?: OrderItemSummary[];
};

/* ── Filters ── */
export interface OrderFilters {
  status?: string;
  paymentStatus?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
}

/* ── Shared helper: date range ── */
function buildDateToIso(date?: string) {
  if (!date) return undefined;
  const to = new Date(date);
  to.setHours(23, 59, 59, 999);
  return to.toISOString();
}

/**
 * Orders nobody has confirmed yet («جديد» / «قيد المراجعة»), all countries: the number beside «إدارة الطلبات».
 * Counted from each order's status as it is now, so it drops by itself when an order is confirmed, shipped, cancelled...
 * The key starts with 'orders', so changing a status on the orders page refreshes it at once; otherwise it re-reads every minute.
 * A failed read shows nothing rather than a wrong number.
 */
export function useUnconfirmedOrdersCount() {
  const qc = useQueryClient();
  // A new order (or one that moved on) changes the number at once, from any page, not only when the orders page is open.
  // The channel name is unique per mount: removing a channel is asynchronous, so a menu that mounts again right away would
  // otherwise get the old, already-subscribed channel back and fail to add its listener (a blank page).
  useEffect(() => {
    const channel = supabase
      .channel(`sidebar-orders-attention-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        void qc.invalidateQueries({ queryKey: ['orders', 'unconfirmed-count'] });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [qc]);

  return useQuery({
    queryKey: ['orders', 'unconfirmed-count'],
    queryFn: async (): Promise<number> => {
      const { data, error } = await supabase
        .from('orders')
        .select('id, payment_status, payment_methods(provider)')
        .in('status', [...UNCONFIRMED_STATUSES])
        .limit(1000);
      if (error || !Array.isArray(data)) return 0;
      return (data as unknown as AttentionOrderRow[]).filter(countsAsNewOrder).length;
    },
    refetchInterval: 60_000,
  });
}

/* ── Fetch orders (country-aware) ── */
export function useOrders(filters: OrderFilters = {}) {
  const { selectedCountry } = useCountry();
  const qc = useQueryClient();

  useEffect(() => {
    const channel = supabase
      .channel('dashboard-orders-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        void qc.invalidateQueries({ queryKey: ['orders'] });
        void qc.invalidateQueries({ queryKey: ['dashboard'] });
        void qc.invalidateQueries({ queryKey: ['analytics'] });
        void qc.invalidateQueries({ queryKey: ['shipping-orders'] });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, () => {
        void qc.invalidateQueries({ queryKey: ['orders'] });
        void qc.invalidateQueries({ queryKey: ['dashboard'] });
        void qc.invalidateQueries({ queryKey: ['analytics'] });
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [qc]);

  return useQuery({
    queryKey: ['orders', selectedCountry?.id ?? 'all', filters],
    queryFn: async (): Promise<OrderListRow[]> => {
      let query = supabase
        .from('orders')
        .select(`
          id,
          user_id,
          country_id,
          status,
          total_price,
          shipping_cost,
          discount_amount,
          cod_fee,
          cod_fee_percent,
          coupon_id,
          payment_method_id,
          payment_status,
          shipping_company_id,
          tracking_number,
          shipping_address,
          notes,
          created_at,
          updated_at,
          customer_edited_at,
          profiles(id, full_name, phone, avatar_url),
          countries(name, currency_symbol),
          coupons(code),
          payment_methods(method_name, provider),
          shipping_companies(company_name, logo_url),
          order_items(id, quantity, is_digital, products(title))
        `)
        .order('created_at', { ascending: false });

      // The country's orders AND the ones with no country (an in-app store purchase has none), see countryScopeFilter.
      if (selectedCountry?.id) {
        query = query.or(countryScopeFilter(selectedCountry.id));
      }

      if (filters.status && filters.status !== 'الكل') {
        query = query.eq('status', filters.status);
      }

      if (filters.paymentStatus && filters.paymentStatus !== 'الكل') {
        query = query.eq('payment_status', filters.paymentStatus);
      }

      if (filters.dateFrom) {
        query = query.gte('created_at', new Date(filters.dateFrom).toISOString());
      }

      const dateToIso = buildDateToIso(filters.dateTo);
      if (dateToIso) {
        query = query.lte('created_at', dateToIso);
      }

      const { data, error } = await query;
      if (error) throw error;

      return (data ?? []) as unknown as OrderListRow[];
    },
  });
}

/** One order with everything an invoice or the order window shows: customer, address, payment, shipping, and each line with its book and edition. */
export const ORDER_DETAIL_SELECT = `
          id,
          user_id,
          country_id,
          status,
          total_price,
          shipping_cost,
          discount_amount,
          cod_fee,
          cod_fee_percent,
          coupon_id,
          payment_method_id,
          payment_status,
          shipping_company_id,
          tracking_number,
          invoice_number,
          shipping_address,
          notes,
          created_at,
          updated_at,
          customer_edited_at,
          profiles(id, full_name, phone, avatar_url),
          countries(name, currency_symbol),
          coupons(code, type, value),
          payment_methods(method_name, provider),
          shipping_companies(company_name, logo_url),
          order_items(
            id,
            product_id,
            variant_id,
            quantity,
            price_per_item,
            discount_per_item,
            list_price_per_item,
            offers_applied,
            is_digital,
            products(id, title, author, cover_url, type),
            product_variants(id, variant_name, weight_kg),
            order_item_components(quantity, title, variant_name)
          )
`;

/** The same order, read once (not tied to the selected country): what printing an invoice needs. */
export async function fetchOrderForInvoice(orderId: string): Promise<Order | null> {
  const { data, error } = await supabase.from('orders').select(ORDER_DETAIL_SELECT).eq('id', orderId).maybeSingle();
  if (error) throw error;
  return (data ?? null) as unknown as Order | null;
}

/* ── Fetch single order with items (country-aware) ── */
export function useOrderDetail(orderId: string | null) {
  const { selectedCountry } = useCountry();
  const qc = useQueryClient();

  useEffect(() => {
    if (!orderId) return undefined;

    const channel = supabase
      .channel(`dashboard-order-detail-${orderId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders', filter: `id=eq.${orderId}` },
        () => {
          void qc.invalidateQueries({ queryKey: ['order-detail', orderId] });
          void qc.invalidateQueries({ queryKey: ['orders'] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'order_items', filter: `order_id=eq.${orderId}` },
        () => {
          void qc.invalidateQueries({ queryKey: ['order-detail', orderId] });
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [orderId, qc]);

  return useQuery({
    queryKey: ['order-detail', orderId, selectedCountry?.id ?? 'all'],
    enabled: !!orderId,
    queryFn: async (): Promise<Order | null> => {
      let query = supabase
        .from('orders')
        .select(ORDER_DETAIL_SELECT)
        .eq('id', orderId!);

      if (selectedCountry?.id) {
        query = query.or(countryScopeFilter(selectedCountry.id));
      }

      const { data, error } = await query.maybeSingle();
      if (error) throw error;
      return (data ?? null) as unknown as Order | null;
    },
  });
}

/** A readable message for a failed order update: the invoice number is unique, so a repeat gets its own words. */
export function updateOrderErrorMessage(e: { message?: string; code?: string }): string {
  if (e.code === '23505' || /orders_invoice_number_uniq/.test(e.message ?? '')) return 'رقم الفاتورة ده مستخدم في فاتورة تانية، اكتب رقم مختلف';
  if (/orders_invoice_number_len/.test(e.message ?? '')) return 'رقم الفاتورة لازم يكون من 1 إلى 40 حرف';
  return e.message ?? 'تعذّر تحديث الطلب';
}

/* ── Update order status ── */
export interface UpdateOrderInput {
  id: string;
  status?: string;
  payment_status?: string;
  /** null clears it. */
  tracking_number?: string | null;
  /** null clears it (the invoice then shows the order number). */
  invoice_number?: string | null;
  shipping_company_id?: string | null;
  /** null clears it. */
  notes?: string | null;
}

export function useUpdateOrder() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (input: UpdateOrderInput) => {
      const { id, ...patch } = input;

      // Read the current status before writing, so a status email only fires
      // on an actual change (not e.g. re-saving tracking_number with the same
      // status, or the admin hitting save without changing anything).
      const previousStatus = patch.status !== undefined ? await getCurrentOrderStatus(id) : null;

      const { error } = await supabase
        .from('orders')
        .update(patch)
        .eq('id', id);

      if (error) throw error;

      if (patch.status !== undefined && patch.status !== previousStatus) {
        void notifyOrderStatusChange(id, patch.status);
      }
    },
    onSuccess: (_, input) => {
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['order-detail', input.id] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['analytics'] });
      toast.success('تم تحديث الطلب بنجاح');
    },
    onError: (e: Error) => toast.error(updateOrderErrorMessage(e)),
  });
}

/* ── Shipping companies dropdown (country-aware with fallback) ── */
export function useShippingCompanies() {
  const { selectedCountry } = useCountry();

  return useQuery({
    queryKey: ['shipping-companies-list', selectedCountry?.id ?? 'all'],
    queryFn: async () => {
      if (selectedCountry?.id) {
        const withCountry = await supabase
          .from('shipping_companies')
          .select('id, company_name, logo_url')
          .eq('is_active', true)
          .eq('country_id', selectedCountry.id)
          .order('company_name');

        if (!withCountry.error) {
          return (withCountry.data ?? []) as {
            id: string;
            company_name: string;
            logo_url?: string | null;
          }[];
        }
      }

      const fallback = await supabase
        .from('shipping_companies')
        .select('id, company_name, logo_url')
        .eq('is_active', true)
        .order('company_name');

      if (fallback.error) throw fallback.error;

      return (fallback.data ?? []) as {
        id: string;
        company_name: string;
        logo_url?: string | null;
      }[];
    },
  });
}

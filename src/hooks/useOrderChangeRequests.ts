import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import type { ChangeRequestStatus } from '@/lib/orderChange';

export interface ChangeRequestItem {
  quantity: number;
  price_per_item: number;
  discount_per_item: number | null;
  products: { title: string } | null;
}

export interface ChangeRequestRow {
  id: string;
  order_id: string;
  status: ChangeRequestStatus;
  message: string;
  order_status: string;
  requested_at: string;
  decided_at: string | null;
  decision_note: string | null;
  expires_at: string | null;
  used_at: string | null;
  /** what the customer changed once approved: { before, after, shipping? } */
  changes: {
    before?: Record<string, string>;
    after?: Record<string, string>;
    shipping?: { before: number; after: number; total_after: number };
    /** the books of the order before and after (one entry per edition), only when the customer changed them (stage 2) */
    items?: { before?: unknown; after?: unknown };
    totals?: { before: number; after: number };
  } | null;
  orders: {
    id: string;
    status: string;
    total_price: number;
    shipping_cost: number;
    payment_status: string;
    shipping_address: { name?: string; phone?: string; governorate?: string; city?: string; street?: string } | null;
    countries: { currency_symbol: string | null } | null;
    order_items: ChangeRequestItem[];
  } | null;
}

export const CHANGE_REQUESTS_KEY = ['order-change-requests'] as const;
export const CHANGE_REQUESTS_PENDING_KEY = ['order-change-requests-pending'] as const;

const SELECT = `
  id, order_id, status, message, order_status, requested_at, decided_at, decision_note, expires_at, used_at, changes,
  orders(id, status, total_price, shipping_cost, payment_status, shipping_address, countries(currency_symbol),
         order_items(quantity, price_per_item, discount_per_item, products(title)))
`;

/** Every change request, newest first, with its order. A new one or an answer shows at once (the table is on the realtime feed). */
export function useOrderChangeRequests() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const channel = supabase
      .channel('order-change-requests-admin')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_change_requests' }, () => {
        void queryClient.invalidateQueries({ queryKey: CHANGE_REQUESTS_KEY });
        void queryClient.invalidateQueries({ queryKey: CHANGE_REQUESTS_PENDING_KEY });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [queryClient]);

  return useQuery({
    queryKey: CHANGE_REQUESTS_KEY,
    queryFn: async (): Promise<ChangeRequestRow[]> => {
      const { data, error } = await supabase
        .from('order_change_requests')
        .select(SELECT)
        .order('requested_at', { ascending: false })
        .limit(500);
      if (error) throw new Error(error.message);
      return (data ?? []) as unknown as ChangeRequestRow[];
    },
  });
}

/** How many requests wait for an answer (the number on the sidebar). */
export function usePendingChangeRequestsCount() {
  const queryClient = useQueryClient();
  // A new request, or an answer to one, changes the number at once from any page (the menu is always on screen).
  // Unique channel name per mount, see useUnconfirmedOrdersCount.
  useEffect(() => {
    const channel = supabase
      .channel(`sidebar-change-requests-attention-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_change_requests' }, () => {
        void queryClient.invalidateQueries({ queryKey: CHANGE_REQUESTS_PENDING_KEY });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [queryClient]);

  return useQuery({
    queryKey: CHANGE_REQUESTS_PENDING_KEY,
    queryFn: async (): Promise<number> => {
      const { count, error } = await supabase
        .from('order_change_requests')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending');
      if (error) return 0;
      return count ?? 0;
    },
    refetchInterval: 60_000,
  });
}

/** What to tell the staff about a refused answer. */
export function friendlyChangeError(message: string): string {
  if (/REQUEST_ALREADY_DECIDED/.test(message)) return 'اترد على الطلب ده قبل كده.';
  if (/ORDER_MOVED_ON/.test(message)) return 'حالة الطلب اتغيّرت (خرج للشحن أو اتلغى)، فمبقاش ينفع نوافق.';
  if (/not allowed|42501/i.test(message)) return 'مش مسموح لحسابك يرد على طلبات التعديل.';
  if (/REQUEST_NOT_FOUND/.test(message)) return 'مش لاقيين طلب التعديل ده.';
  if (/does not exist|could not find the function|schema cache/i.test(message)) return 'قاعدة البيانات لسه محتاجة تحديث «موافقات التغييرات». كلّم الدعم الفني.';
  return 'ما قدرناش نسجّل الرد. جرّب تاني.';
}

/** Approves (24 hours for one edit of the same order) or refuses a request, with an optional note the customer sees. */
export function useResolveOrderChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, approve, note }: { id: string; approve: boolean; note: string }) => {
      const { error } = await supabase.rpc('resolve_order_change', { p_request_id: id, p_approve: approve, p_note: note.trim() || null });
      if (error) throw new Error(error.message);
      return approve;
    },
    onSuccess: (approved) => {
      toast.success(approved ? 'تمت الموافقة، والعميل يقدر يعدّل طلبه خلال ٢٤ ساعة' : 'تم رفض الطلب وأُبلغ العميل');
    },
    onError: (e: Error) => toast.error(friendlyChangeError(e.message)),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: CHANGE_REQUESTS_KEY });
      void queryClient.invalidateQueries({ queryKey: CHANGE_REQUESTS_PENDING_KEY });
    },
  });
}

export type ChangeTab = 'pending' | 'answered' | 'closed';

/** Which of the three tabs a request belongs to (an approval whose 24 hours ran out is closed, not answered). */
export function tabOf(row: Pick<ChangeRequestRow, 'status' | 'expires_at'>, now: number = Date.now()): ChangeTab {
  if (row.status === 'pending') return 'pending';
  if (row.status === 'used') return 'answered';
  if (row.status === 'approved') return row.expires_at && new Date(row.expires_at).getTime() > now ? 'answered' : 'closed';
  return 'closed';
}

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useCountry } from '@/contexts/CountryContext';
import { useInventory } from '@/hooks/useInventory';
import { fetchReportOrders, type ReportOrder } from '@/lib/reports/data';
import { fetchAllPages } from '@/lib/reports/download';
import { fetchAccounts } from '@/lib/analytics/accounts';
import { STAGNANT_DAYS, type StockRow } from '@/lib/analytics/metrics';

// The analytics page reads its period's orders ONCE and works every card out of them (lib/analytics), so no two cards can be looking at
// different orders. The orders come from the reports' own reader: all pages of them, with the country rule the reports use.

const NONE: ReportOrder[] = [];

/** Every order between two moments (null = open) of the selected country, and the in-app purchases, which have no country. */
export function useAnalyticsOrders(from: Date | null, to: Date | null, enabled = true) {
  const { selectedCountry: country, loading } = useCountry();
  const query = useQuery({
    queryKey: ['analytics', 'orders', from?.toISOString() ?? 'start', to?.toISOString() ?? 'now', country?.id ?? 'all'],
    enabled: enabled && !loading,
    queryFn: () =>
      fetchReportOrders(
        { preset: 'custom', from, to, label: '', rangeLabel: '', slug: '' },
        country ? { id: country.id, name: country.name, code: country.code } : null,
        'analytics',
      ),
  });
  return { ...query, orders: query.data ?? NONE };
}

export const useAccounts = () => useQuery({ queryKey: ['analytics', 'accounts'], queryFn: fetchAccounts });

/** The shelves as «إدارة المخزون» sees them (same rows, same alert levels), and the last 90 days' orders to tell what stopped selling. */
export function useStock(now: Date) {
  const inventory = useInventory();
  const since = useMemo(() => new Date(now.getFullYear(), now.getMonth(), now.getDate() - STAGNANT_DAYS), [now]);
  const recent = useAnalyticsOrders(since, null);
  const born = useQuery({
    queryKey: ['analytics', 'copies-born'],
    queryFn: () =>
      fetchAllPages<{ id: string; created_at: string | null }>((from, to) =>
        supabase.from('product_variants').select('id, created_at').order('id', { ascending: true }).range(from, to) as unknown as PromiseLike<{ data: { id: string; created_at: string | null }[] | null; error: { message: string } | null }>,
      ),
  });

  const rows = useMemo<StockRow[]>(() => {
    const bornAt = new Map((born.data ?? []).map((v) => [v.id, v.created_at]));
    return (inventory.data ?? [])
      .filter((r) => r.products?.is_active !== false)
      .map((r) => ({
        variant_id: r.variant_id ?? null,
        product_id: r.product_id,
        title: (r.products?.title ?? '').trim(),
        copy: r.product_variants?.variant_name ?? '',
        stock: r.stock,
        available: r.isDigital ? 0 : r.availableStock,
        min: r.min_stock,
        level: r.alertLevel,
        digital: r.isDigital === true,
        cost: Number(r.product_variants?.cost_price) || 0,
        createdAt: (r.variant_id && bornAt.get(r.variant_id)) || null,
      }));
  }, [inventory.data, born.data]);

  return {
    rows,
    recentOrders: recent.orders,
    isLoading: inventory.isLoading || recent.isLoading || born.isLoading,
    isError: inventory.isError || recent.isError || born.isError,
  };
}

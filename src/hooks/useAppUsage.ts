import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { parseAppUsage, type AppUsage } from '@/lib/appUsage';

/**
 * How many customers use the mobile app (database function app_usage_stats(), admins only, totals only).
 * Not tied to the selected country: an app session carries no country. Under the ['dashboard'] key so the home's «تحديث» refreshes it.
 */
export function useAppUsage() {
  return useQuery({
    queryKey: ['dashboard', 'app-usage'],
    staleTime: 2 * 60_000,
    retry: false,
    queryFn: async (): Promise<AppUsage> => {
      const { data, error } = await supabase.rpc('app_usage_stats');
      if (error) throw error;
      const usage = parseAppUsage(data);
      if (!usage) throw new Error('Unexpected answer from app_usage_stats');
      return usage;
    },
  });
}

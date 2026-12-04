import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { parseAuditHealth, type AuditHealth } from '@/lib/auditHealth';

/**
 * Is the activity log complete? (database function audit_health(), admins only.) Null while the function is not there yet or answers
 * something unexpected: the page then shows nothing rather than a wrong all-clear.
 */
export function useAuditHealth() {
  return useQuery({
    queryKey: ['audit-health'],
    staleTime: 60_000,
    retry: false,
    queryFn: async (): Promise<AuditHealth | null> => {
      const { data, error } = await supabase.rpc('audit_health');
      if (error) return null;
      return parseAuditHealth(data);
    },
  });
}

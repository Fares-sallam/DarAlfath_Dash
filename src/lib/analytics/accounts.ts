import { supabase } from '@/lib/supabase';
import { fetchAllPages } from '@/lib/reports/download';
import type { Account } from './metrics';

/** The accounts, to know whose order it is when it was made without signing in (same rule as the customers page). */
export const fetchAccounts = () =>
  fetchAllPages<Account>((from, to) =>
    supabase.from('profiles').select('id, full_name, email, phone, avatar_url').order('id', { ascending: true }).range(from, to) as unknown as PromiseLike<{ data: Account[] | null; error: { message: string } | null }>,
  );

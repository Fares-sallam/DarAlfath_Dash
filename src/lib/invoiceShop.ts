import { supabase } from '@/lib/supabase';

/** A phone as one tidy line: spaces collapsed, nothing but what a number may hold, never longer than 30 characters; '' when nothing is left. */
export function cleanShopPhone(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[^\d+()\- ٠-٩]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30);
}

/** The shop's public phone (store_settings.store_phone, the one the website shows). '' when it is not set or cannot be read: printing goes on without it. */
export async function fetchShopPhone(): Promise<string> {
  try {
    const { data, error } = await supabase
      .from('store_settings')
      .select('store_phone')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return '';
    return cleanShopPhone((data as { store_phone?: unknown }).store_phone);
  } catch {
    return '';
  }
}

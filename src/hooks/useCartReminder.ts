import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { parseStats, reminderError, settingsFromRow, settingsPayload, type CartReminderSettings, type ReminderStats } from '@/lib/cartReminder';

const KEY = ['cart-reminder'];

/** The reminder's settings (one row). The table only exists once the cart-reminder migration is applied. */
export function useReminderSettings() {
  return useQuery({
    queryKey: [...KEY, 'settings'],
    retry: false,
    queryFn: async (): Promise<CartReminderSettings> => {
      const { data, error } = await supabase.from('cart_reminder_settings').select('*').eq('id', 1).maybeSingle();
      if (error) throw new Error(error.message);
      return settingsFromRow(data as Record<string, unknown> | null);
    },
  });
}

/** The numbers beside the switch (carts saved, due now, sent this week, errors, opt-outs). */
export function useReminderStats() {
  return useQuery({
    queryKey: [...KEY, 'stats'],
    retry: false,
    refetchInterval: 60_000,
    queryFn: async (): Promise<ReminderStats> => {
      const { data, error } = await supabase.rpc('cart_reminder_stats');
      if (error) throw new Error(error.message);
      return parseStats(data);
    },
  });
}

export function useSaveReminderSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (s: CartReminderSettings) => {
      const { error } = await supabase.from('cart_reminder_settings').update(settingsPayload(s)).eq('id', 1);
      if (error) throw new Error(error.message);
    },
    onSuccess: (_d, s) => {
      qc.invalidateQueries({ queryKey: KEY });
      toast.success(s.enabled ? 'تم الحفظ. تذكير السلة بالإيميل شغّال' : 'تم الحفظ. تذكير السلة بالإيميل مقفول');
    },
    onError: (e: Error) => toast.error(reminderError(e.message)),
  });
}

export interface ReminderTexts { subject: string; headline: string; intro: string; button_label: string }

/** The email as the function builds it (made-up cart, the texts being edited), for the live preview. Nothing is sent or read. */
export function useReminderPreview(texts: ReminderTexts) {
  return useQuery({
    queryKey: [...KEY, 'preview', texts],
    placeholderData: keepPreviousData,
    retry: false,
    queryFn: async (): Promise<{ subject: string; html: string }> => {
      const { data, error } = await supabase.functions.invoke('send-cart-reminders', { body: { action: 'preview', texts } });
      if (error) throw new Error(error.message);
      const d = data as { subject?: string; html?: string; error?: string } | null;
      if (!d?.html) throw new Error(d?.error ?? 'تعذّر تحميل المعاينة');
      return { subject: d.subject ?? '', html: d.html };
    },
  });
}

/** Mails the made-up cart to ONE address the owner typed (a test; no customer is touched). */
export function useSendReminderTest() {
  return useMutation({
    mutationFn: async (v: { to: string; texts: ReminderTexts }) => {
      const { data, error } = await supabase.functions.invoke('send-cart-reminders', { body: { action: 'test', to: v.to, texts: v.texts } });
      if (error) throw new Error(error.message);
      const d = data as { sent?: boolean; error?: string } | null;
      if (d?.sent !== true) throw new Error(d?.error ?? 'ما اتبعتش');
    },
    onSuccess: () => toast.success('اتبعت إيميل التجربة. شوفه في صندوق الوارد (وممكن يوصل في الـ Spam)'),
    onError: (e: Error) => toast.error(reminderError(e.message)),
  });
}

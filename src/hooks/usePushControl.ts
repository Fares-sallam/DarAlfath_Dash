import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import {
  campaignPayload, pushSettingsPayload, resolveCampaigns, resolvePushSettings, type CampaignDraft, type CampaignRow, type PushSettings,
} from '@/lib/pushControl';

/* «التحكم في التطبيق ← الإشعارات»: the times of the automatic notifications (push_settings), and the notification written by hand
   (push_campaign_send / list / cancel). All of it goes through database functions that only staff with «التحكم في التطبيق» may call. */

const SETTINGS_KEY = ['push-settings'];
const CAMPAIGNS_KEY = ['push-campaigns'];

type DbError = { code?: string; message?: string };

/** The functions are not on the database yet (the SQL file has not been applied). */
export const functionMissing = (e: unknown): boolean => {
  const err = e as DbError | null;
  return !!err && (err.code === 'PGRST202' || err.code === '42883' || /could not find the function/i.test(err.message ?? ''));
};

const notAllowed = (e: unknown): boolean => (e as DbError | null)?.code === '42501';

export function usePushSettings() {
  return useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: async (): Promise<PushSettings> => {
      const { data, error } = await supabase.rpc('push_settings_get');
      if (error) throw error;
      return resolvePushSettings(data);
    },
    staleTime: 0,
    retry: false,
  });
}

export function useSavePushSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (settings: PushSettings) => {
      const { error } = await supabase.rpc('push_settings_save', { p_payload: pushSettingsPayload(settings) });
      if (error) throw error;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: SETTINGS_KEY });
      toast.success('اتحفظت إعدادات الإشعارات. السيرفر بيشتغل بيها من دلوقتي، وتذكير السلة بيوصل للتطبيق لما يتفتح.');
    },
    onError: (e: DbError) => toast.error(notAllowed(e) ? 'مفيش عندك صلاحية «التحكم في التطبيق».' : `تعذّر الحفظ: ${e.message ?? 'خطأ'}`),
  });
}

export function usePushCampaigns() {
  return useQuery({
    queryKey: CAMPAIGNS_KEY,
    queryFn: async (): Promise<CampaignRow[]> => {
      const { data, error } = await supabase.rpc('push_campaign_list');
      if (error) throw error;
      return resolveCampaigns(data);
    },
    staleTime: 0,
    refetchInterval: 30_000,
    retry: false,
  });
}

export function useSendCampaign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (draft: CampaignDraft) => {
      const { data, error } = await supabase.rpc('push_campaign_send', campaignPayload(draft));
      if (error) throw error;
      const answer = data as { queued?: number } | null;
      return { queued: typeof answer?.queued === 'number' ? answer.queued : 0, later: draft.when === 'later' };
    },
    onSuccess: async ({ queued, later }) => {
      await qc.invalidateQueries({ queryKey: CAMPAIGNS_KEY });
      toast.success(queued === 0
        ? 'اتسجّل، بس مفيش عملاء موافقين على الإشعارات الترويجية دلوقتي.'
        : later ? `اتجدول لـ ${queued} عميل.` : `اتبعت لـ ${queued} عميل (بيوصل خلال دقيقة).`);
    },
    onError: (e: DbError) => toast.error(notAllowed(e) ? 'مفيش عندك صلاحية «التحكم في التطبيق».' : `تعذّر الإرسال: ${e.message ?? 'خطأ'}`),
  });
}

export function useCancelCampaign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.rpc('push_campaign_cancel', { p_id: id });
      if (error) throw error;
      return typeof data === 'number' ? data : 0;
    },
    onSuccess: async (n) => {
      await qc.invalidateQueries({ queryKey: CAMPAIGNS_KEY });
      toast.success(n > 0 ? `اتلغى الإرسال لـ ${n} عميل.` : 'مفيش حاجة مستنية عشان تتلغي.');
    },
    onError: (e: DbError) => toast.error(`تعذّر الإلغاء: ${e.message ?? 'خطأ'}`),
  });
}

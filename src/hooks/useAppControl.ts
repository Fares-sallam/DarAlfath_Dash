import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import { appControlToRow, type AppControl } from '@/lib/appControl';
import { readAppControlAdmin, type AppControlAdminData } from '@/lib/appControlAdminRead';
import { maintenanceOff } from '@/lib/appControlDraft';

/* What «التحكم في التطبيق» edits: app_control, one row (the maintenance screen, the forced / recommended update, the pop-up).
   The app reads the same row and acts on it. */

const KEY = ['app-control-admin'];

export function useAppControlAdmin() {
  return useQuery({
    queryKey: KEY,
    queryFn: () => readAppControlAdmin(columns => supabase.from('app_control').select(columns).eq('id', 1).maybeSingle()),
    staleTime: 0,
  });
}

export function useSaveAppControl() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ control, revision }: { control: AppControl; revision: string | null }) => {
      const payload = appControlToRow(control);
      if (qc.getQueryData<AppControlAdminData>(KEY)?.mirrorSupported === false) delete payload.mirror_web;
      const { error } = await supabase.rpc('control_save', {
        p_scope: 'app_control', p_expected: revision, p_payload: payload,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: KEY });
      toast.success('اتحفظ. التطبيق بياخد التغيير لما يتفتح أو يرجع للمقدمة (خلال دقيقتين)');
    },
    onError: (e: Error & { code?: string }) => toast.error(e.code === '40001'
      ? 'الإعدادات اتغيرت من مكان تاني. حدّث الصفحة وراجع التغييرات قبل الحفظ.'
      : `تعذّر الحفظ: ${e.message}`),
  });
}

export function useDisableAppMaintenance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.from('app_control').select('maintenance').eq('id', 1).single();
      if (error) throw error;
      const maintenance = maintenanceOff(data.maintenance);
      if (!maintenance) return;
      const { error: updateError } = await supabase.from('app_control')
        .update({ maintenance })
        .eq('id', 1)
        .select('maintenance')
        .single();
      if (updateError) throw updateError;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: KEY });
      toast.success('اتوقفت الصيانة. قد يستغرق وصول التغيير للتطبيق دقيقتين في النسخ الحالية.');
    },
    onError: (e: Error) => toast.error(`تعذّر إيقاف الصيانة: ${e.message}`),
  });
}

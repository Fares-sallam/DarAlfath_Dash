import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabase';
import {
  RESPONSE_COLUMNS, SURVEY_QUESTION_COLUMNS, SURVEY_SETTINGS_COLUMNS, questionToRow, resolveQuestion, resolveResponse,
  resolveSurveySettings, settingsToRow, sortQuestions,
  type SurveyQuestion, type SurveyResponse, type SurveySettings,
} from '@/lib/experienceSurvey';

/* What «تقييمات العملاء ← تقييم التجربة» edits and reads: the owner-written survey the links page opens in a
   window (experience_survey: one row; experience_survey_questions: one row per question) and the answers
   customers sent (experience_survey_responses). */

export interface ExperienceSurveyAdminData {
  settings: SurveySettings;
  /** Every question, on or off, in the order the window asks them. */
  questions: SurveyQuestion[];
}

const SURVEY_KEY = ['experience-survey-admin'];
const RESPONSES_KEY = ['experience-survey-responses'];
const UNREAD_KEY = ['experience-survey-unread-count'];

const NEEDS_MIGRATION = 'لازم تطبيق ترحيل «تقييم التجربة» على قاعدة البيانات قبل نشر هذا الإصدار من اللوحة.';
// 42P01: the table is not there yet; PGRST205: the API does not know it yet
const isMissingTable = (code?: string) => code === '42P01' || code === 'PGRST205';

export function useExperienceSurveyAdmin() {
  return useQuery({
    queryKey: SURVEY_KEY,
    queryFn: async (): Promise<ExperienceSurveyAdminData> => {
      const [settings, questions] = await Promise.all([
        supabase.from('experience_survey').select(SURVEY_SETTINGS_COLUMNS).eq('id', 1).maybeSingle(),
        supabase.from('experience_survey_questions').select(SURVEY_QUESTION_COLUMNS).order('sort_order', { ascending: true }).order('created_at', { ascending: true }),
      ]);
      if (isMissingTable(settings.error?.code) || isMissingTable(questions.error?.code)) throw new Error(NEEDS_MIGRATION);
      if (settings.error) throw settings.error;
      if (questions.error) throw questions.error;
      return {
        settings: resolveSurveySettings(settings.data),
        questions: sortQuestions((questions.data ?? []).map(resolveQuestion).filter((q): q is SurveyQuestion => q !== null)),
      };
    },
    // Nothing else changes these rows behind the editor's back; a fresh read on every visit is enough.
    staleTime: 0,
  });
}

export interface SaveSurveyInput {
  settings: SurveySettings;
  /** Written in list order: the position in this array is the question's place in the window. */
  questions: SurveyQuestion[];
  settingsChanged: boolean;
  /** Questions that were in the saved survey and are no longer in the list. */
  removedIds: string[];
}

export function useSaveExperienceSurvey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ settings, questions, settingsChanged, removedIds }: SaveSurveyInput) => {
      const { error } = await supabase.rpc('experience_survey_save', {
        p_settings: settingsChanged ? settingsToRow(settings) : null,
        p_questions: questions.map(questionToRow),
        p_removed_ids: removedIds,
      });
      if (error?.code === 'PGRST202') throw new Error(NEEDS_MIGRATION);
      if (error) throw error;
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: SURVEY_KEY });
      toast.success('اتحفظ الاستبيان');
    },
    onError: (e: Error) => toast.error(`تعذّر الحفظ: ${e.message}`),
  });
}

/* ── Responses ────────────────────────────────────────────────────────── */

/** The newest responses, most recent first (the page shows them in pages of its own). */
export const RESPONSES_LIMIT = 1000;
/** Ids per request when many responses are marked read at once (a long id list would not fit in the request address). */
export const READ_CHUNK = 100;

export function useExperienceResponses() {
  return useQuery({
    queryKey: RESPONSES_KEY,
    queryFn: async (): Promise<SurveyResponse[]> => {
      const { data, error } = await supabase
        .from('experience_survey_responses')
        .select(RESPONSE_COLUMNS)
        .order('created_at', { ascending: false })
        .limit(RESPONSES_LIMIT);
      if (isMissingTable(error?.code)) return [];
      if (error) throw error;
      return (data ?? []).map(resolveResponse).filter((r): r is SurveyResponse => r !== null);
    },
  });
}

/** How many responses the owner has not opened yet (a number beside the tab, and in the menu). */
export function useUnreadExperienceCount() {
  return useQuery({
    queryKey: UNREAD_KEY,
    queryFn: async (): Promise<number> => {
      const { count, error } = await supabase
        .from('experience_survey_responses')
        .select('id', { count: 'exact', head: true })
        .eq('is_read', false);
      if (error) return 0;
      return count ?? 0;
    },
    refetchInterval: 60_000,
  });
}

const refreshResponses = (qc: ReturnType<typeof useQueryClient>) => {
  qc.invalidateQueries({ queryKey: RESPONSES_KEY });
  qc.invalidateQueries({ queryKey: UNREAD_KEY });
};

export function useSetExperienceRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ ids, read }: { ids: string[]; read: boolean }) => {
      for (let i = 0; i < ids.length; i += READ_CHUNK) {
        const { error } = await supabase.from('experience_survey_responses').update({ is_read: read }).in('id', ids.slice(i, i + READ_CHUNK));
        if (error) throw error;
      }
    },
    onSuccess: () => refreshResponses(qc),
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Permanent: for spam, not routine tidying. */
export function useDeleteExperienceResponse() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('experience_survey_responses').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      refreshResponses(qc);
      toast.success('اتحذف الرد');
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

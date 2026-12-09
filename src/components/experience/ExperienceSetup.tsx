import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowDown, Loader2, Plus, Save, Undo2, UserRound } from 'lucide-react';
import { Switch } from '@/components/ads/CategoryBarSection';
import { Field, field } from '@/components/links/admin/ui';
import { useExperienceSurveyAdmin, useSaveExperienceSurvey } from '@/hooks/useExperienceSurvey';
import {
  DEFAULT_SURVEY_SETTINGS, LIMITS, QUESTION_KINDS, QUESTION_KIND_HINT, QUESTION_KIND_LABEL, makeQuestion, questionToRow, settingsToRow,
  validateQuestion, validateSettings, type QuestionKind, type SurveyQuestion, type SurveySettings,
} from '@/lib/experienceSurvey';
import QuestionCard, { KIND_ICON } from './QuestionCard';
import SurveyPreview from './SurveyPreview';

/** What the saved survey and the survey on screen are compared by (a question is compared as it would be saved). */
const signature = (settings: SurveySettings, questions: SurveyQuestion[]) =>
  JSON.stringify([settingsToRow(settings), questions.map((q, i) => questionToRow(q, i))]);

/**
 * «إعداد الاستبيان»: the window's texts and the owner's questions, saved together; the preview beside it is the
 * very window customers get, drawn from what is on screen, saved or not.
 */
export default function ExperienceSetup() {
  const { data, isLoading, isError, error } = useExperienceSurveyAdmin();
  const save = useSaveExperienceSurvey();

  const [settings, setSettings] = useState<SurveySettings>(DEFAULT_SURVEY_SETTINGS);
  const [questions, setQuestions] = useState<SurveyQuestion[]>([]);
  const [ready, setReady] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const savedSig = useMemo(() => (data ? signature(data.settings, data.questions) : ''), [data]);
  const dirty = ready && signature(settings, questions) !== savedSig;

  // The saved survey fills the editor when it first arrives, and again after a save; never over unsaved edits.
  const dirtyNow = useRef(false);
  dirtyNow.current = dirty;
  useEffect(() => {
    if (!data) return;
    if (!ready || !dirtyNow.current) {
      setSettings(data.settings);
      setQuestions(data.questions);
      setReady(true);
    }
  }, [data, ready]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const settingsProblems = useMemo(() => validateSettings(settings), [settings]);
  const invalid = useMemo(() => questions.filter((q) => validateQuestion(q).length > 0), [questions]);
  const blocked = settingsProblems.length > 0 || invalid.length > 0 || questions.length > LIMITS.questions;
  // At the limit the add buttons are off (and say why), instead of doing nothing when pressed.
  const full = questions.length >= LIMITS.questions;

  const reveal = (id: string) => {
    setOpenId(id);
    window.setTimeout(() => document.getElementById(`survey-question-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
  };
  const add = (kind: QuestionKind, patch: Partial<SurveyQuestion> = {}) => {
    if (questions.length >= LIMITS.questions) return;
    const q = makeQuestion(kind, patch);
    setQuestions((list) => [...list, q]);
    reveal(q.id);
  };
  const update = (id: string, patch: Partial<SurveyQuestion>) =>
    setQuestions((list) => list.map((q) => (q.id === id ? { ...q, ...patch } : q)));
  const move = (index: number, dir: -1 | 1) =>
    setQuestions((list) => {
      const to = index + dir;
      if (to < 0 || to >= list.length) return list;
      const next = [...list];
      [next[index], next[to]] = [next[to], next[index]];
      return next;
    });
  const duplicate = (index: number) => {
    const { id: _id, ...rest } = questions[index];
    const copy = makeQuestion(rest.kind, { ...rest, is_name: false, options: [...rest.options], label: rest.label ? `${rest.label} (نسخة)` : '' });
    setQuestions((list) => [...list.slice(0, index + 1), copy, ...list.slice(index + 1)]);
    reveal(copy.id);
  };
  const remove = (q: SurveyQuestion) => {
    if (!confirm(`حذف السؤال «${q.label.trim() || 'من غير نص'}»؟ (بيتشال لما تحفظ، والردود القديمة بتفضل زي ما هي)`)) return;
    setQuestions((list) => list.filter((x) => x.id !== q.id));
    if (openId === q.id) setOpenId(null);
  };
  // only one question holds the name: giving it to one takes it off the other
  const updateWithName = (id: string, patch: Partial<SurveyQuestion>) => {
    if (patch.is_name) setQuestions((list) => list.map((q) => (q.id === id ? { ...q, ...patch } : { ...q, is_name: false })));
    else update(id, patch);
  };

  const onSave = () => {
    if (!data || blocked) return;
    save.mutate({
      settings,
      questions,
      // an edit to the questions alone leaves the window's texts as they are
      settingsChanged: JSON.stringify(settingsToRow(settings)) !== JSON.stringify(settingsToRow(data.settings)),
      removedIds: data.questions.filter((q) => !questions.some((x) => x.id === q.id)).map((q) => q.id),
    });
  };

  const discard = () => {
    if (!data) return;
    setSettings(data.settings);
    setQuestions(data.questions);
    setOpenId(null);
  };

  const showFirstProblem = () => {
    const first = invalid[0];
    if (!first) return;
    reveal(first.id);
  };

  const patchSettings = (patch: Partial<SurveySettings>) => setSettings((s) => ({ ...s, ...patch }));
  const hasName = questions.some((q) => q.is_name);
  const config = useMemo(
    () => ({ settings, questions: questions.map((q, i) => ({ ...q, sort_order: i })) }),
    [settings, questions],
  );

  if (isLoading) return <div className="py-24 flex justify-center text-gray-400"><Loader2 className="animate-spin" /></div>;
  if (isError) {
    return (
      <div className="bg-white rounded-2xl border border-red-100 p-6 space-y-2" role="alert">
        <p className="text-sm font-bold text-red-600">تعذّر تحميل الاستبيان</p>
        <p className="text-sm text-gray-600">{error instanceof Error ? error.message : 'خطأ غير معروف'}</p>
      </div>
    );
  }
  if (!ready) return null;

  return (
    <div className="pb-28" data-testid="survey-setup">
      <div className="xl:flex xl:items-start xl:gap-6">
        <section className="min-w-0 flex-1 space-y-4 xl:ml-[424px]">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <p className="text-sm text-gray-500 max-w-2xl">
              اكتب أسئلتك واختياراتها بنفسك. الزرار في «إدارة الصفحة والروابط» (عنصر «استبيان») بيفتح النافذة دي فوق الصفحة من غير ما ينقل العميل لصفحة تانية.
            </p>
            <button
              type="button"
              onClick={() => document.getElementById('survey-preview')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="xl:hidden flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50"
            >
              <ArrowDown size={14} /> المعاينة
            </button>
          </div>

          {/* ── النافذة ── */}
          <div className="bg-white rounded-2xl border border-gray-100 p-4 space-y-4" data-testid="survey-settings">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-gray-700">نص النافذة ورسالة الشكر</h2>
              <label className="flex items-center gap-2 text-xs font-semibold text-gray-600">
                الاستبيان شغّال
                <Switch checked={settings.is_enabled} label="الاستبيان شغّال" onChange={(is_enabled) => patchSettings({ is_enabled })} />
              </label>
            </div>
            {!settings.is_enabled && (
              <p className="rounded-xl bg-amber-50 border border-amber-100 px-3 py-2 text-xs text-amber-800">
                الاستبيان مقفول: الزرار مش بيظهر للعملاء ولا بيتقبل ردود. أسئلتك محفوظة.
              </p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field label="عنوان النافذة" hint="بيظهر فوق الأسئلة.">
                <input value={settings.title} onChange={(e) => patchSettings({ title: e.target.value })} maxLength={LIMITS.title} className={field} data-testid="survey-title" />
              </Field>
              <Field label="نص زرار الإرسال">
                <input value={settings.submit_label} onChange={(e) => patchSettings({ submit_label: e.target.value })} maxLength={LIMITS.submitLabel} className={field} />
              </Field>
            </div>
            <Field label="جملة تحت العنوان (اختياري)" hint="مثال: دقيقة واحدة بس، وبتساعدنا نخدمك أحسن.">
              <input value={settings.intro} onChange={(e) => patchSettings({ intro: e.target.value })} maxLength={LIMITS.intro} className={field} />
            </Field>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <Field label="عنوان رسالة الشكر" hint="بتظهر بعد ما العميل يبعت إجاباته.">
                <input value={settings.thanks_title} onChange={(e) => patchSettings({ thanks_title: e.target.value })} maxLength={LIMITS.thanksTitle} className={field} data-testid="survey-thanks-title" />
              </Field>
              <Field label="نص رسالة الشكر">
                <textarea value={settings.thanks_body} onChange={(e) => patchSettings({ thanks_body: e.target.value })} rows={2} maxLength={LIMITS.thanksBody} className={`${field} resize-y`} data-testid="survey-thanks-body" />
              </Field>
            </div>
            {settingsProblems.length > 0 && (
              <ul className="space-y-1 rounded-xl bg-red-50 border border-red-100 px-3 py-2.5" role="alert">
                {settingsProblems.map((p) => (
                  <li key={p} className="text-xs text-red-700 font-medium">{p}</li>
                ))}
              </ul>
            )}
          </div>

          {/* ── الأسئلة ── */}
          <div className="bg-white rounded-2xl border border-gray-100 p-4 space-y-3">
            <h2 className="text-sm font-bold text-gray-700 flex items-center gap-2"><Plus size={15} className="text-indigo-500" /> إضافة سؤال</h2>
            {full && (
              <p className="rounded-xl bg-amber-50 border border-amber-100 px-3 py-2 text-xs text-amber-800" data-testid="survey-full-note" role="note">
                وصلت للحد الأقصى ({LIMITS.questions} سؤال). احذف سؤال عشان تضيف غيره (السؤال الموقوف بيتحسب ضمن الحد).
              </p>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {QUESTION_KINDS.map((kind) => {
                const Icon = KIND_ICON[kind];
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => add(kind)}
                    disabled={full}
                    data-testid={`add-question-${kind}`}
                    title={QUESTION_KIND_HINT[kind]}
                    className="flex flex-col items-center gap-1 rounded-xl border border-gray-200 bg-white px-2 py-3 text-center hover:border-indigo-300 hover:bg-indigo-50/50 transition-colors disabled:opacity-50 disabled:pointer-events-none"
                  >
                    <Icon size={18} className="text-indigo-600" />
                    <span className="text-sm font-bold text-gray-700">{QUESTION_KIND_LABEL[kind]}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => add('short_text', { label: 'اسمك', is_name: true, is_required: false })}
              disabled={hasName || full}
              data-testid="add-question-name"
              className="flex items-center gap-1.5 pl-3 pr-2.5 py-1.5 rounded-full border border-gray-200 bg-white text-xs font-semibold text-gray-600 hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-40 disabled:hover:border-gray-200 disabled:hover:text-gray-600"
              title={hasName ? 'فيه سؤال اسم بالفعل' : undefined}
            >
              <UserRound size={14} /> سؤال اسم العميل (اختياري)
            </button>
          </div>

          {questions.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-gray-200 py-12 flex flex-col items-center gap-2 text-gray-400" data-testid="survey-empty">
              <p className="text-sm">لسه مفيش أسئلة. ضيف أول سؤال من فوق.</p>
            </div>
          ) : (
            <ul className="space-y-2.5" data-testid="survey-questions">
              {questions.map((q, i) => (
                <QuestionCard
                  key={q.id}
                  question={q}
                  index={i}
                  count={questions.length}
                  open={openId === q.id}
                  onToggleOpen={() => setOpenId(openId === q.id ? null : q.id)}
                  onChange={(patch) => updateWithName(q.id, patch)}
                  onMove={(dir) => move(i, dir)}
                  onDuplicate={() => duplicate(i)}
                  onDelete={() => remove(q)}
                />
              ))}
            </ul>
          )}
        </section>

        {/* On a wide screen the preview stays on the left, in view while a question far down the list is edited. */}
        <aside className="mt-8 xl:mt-0 xl:fixed xl:left-6 xl:top-24 xl:w-[400px] xl:z-20">
          <SurveyPreview config={config} />
        </aside>
      </div>

      {dirty && (
        <div className="fixed bottom-4 inset-x-0 z-40 flex justify-center pointer-events-none px-4 lg:pr-72">
          <div className="pointer-events-auto flex items-center gap-3 flex-wrap justify-center rounded-2xl bg-gray-900 text-white shadow-2xl px-4 py-3" role="status" data-testid="survey-save-bar">
            {invalid.length > 0 ? (
              <button type="button" onClick={showFirstProblem} className="flex items-center gap-1.5 text-sm text-amber-300 hover:text-amber-200">
                <AlertTriangle size={15} /> {invalid.length} سؤال محتاج تكملة قبل الحفظ، اضغط تشوفه
              </button>
            ) : settingsProblems.length > 0 ? (
              <span className="flex items-center gap-1.5 text-sm text-amber-300"><AlertTriangle size={15} /> كمّل نص النافذة قبل الحفظ</span>
            ) : (
              <span className="text-sm">فيه تغييرات لسه ما اتحفظتش</span>
            )}
            <button type="button" onClick={discard} disabled={save.isPending} className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-gray-300 hover:bg-white/10 disabled:opacity-40">
              <Undo2 size={14} /> تراجع
            </button>
            <button
              type="button"
              onClick={onSave}
              disabled={blocked || save.isPending}
              data-testid="survey-save"
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-indigo-500 text-sm font-semibold hover:bg-indigo-400 disabled:opacity-40 disabled:hover:bg-indigo-500"
            >
              {save.isPending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              حفظ
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

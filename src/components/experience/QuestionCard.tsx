import { useRef } from 'react';
import {
  AlignLeft, AlertCircle, ArrowDown, ArrowUp, ChevronDown, CircleDot, Copy, Eye, EyeOff, ListChecks, Plus, Star, TextCursorInput,
  Trash2, X, type LucideIcon,
} from 'lucide-react';
import { Switch } from '@/components/ads/CategoryBarSection';
import { Field, Segmented, field } from '@/components/links/admin/ui';
import {
  LIMITS, QUESTION_KINDS, QUESTION_KIND_HINT, QUESTION_KIND_LABEL, isChoice, validateQuestion,
  type QuestionKind, type SurveyQuestion,
} from '@/lib/experienceSurvey';

export const KIND_ICON: Record<QuestionKind, LucideIcon> = {
  single: CircleDot, multi: ListChecks, rating: Star, short_text: TextCursorInput, long_text: AlignLeft,
};

const iconBtn = 'p-2 rounded-lg text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 disabled:opacity-25 disabled:hover:bg-transparent disabled:hover:text-gray-400';

interface Props {
  question: SurveyQuestion;
  index: number;
  count: number;
  open: boolean;
  onToggleOpen: () => void;
  onChange: (patch: Partial<SurveyQuestion>) => void;
  onMove: (dir: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

/** The choices of a single / multi question: written one under the other, moved, removed. */
function OptionsEditor({ options, onChange }: { options: string[]; onChange: (next: string[]) => void }) {
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const set = (i: number, value: string) => onChange(options.map((o, at) => (at === i ? value : o)));
  const add = (focusAt?: number) => {
    if (options.length >= LIMITS.optionsMax) return;
    const at = focusAt ?? options.length;
    onChange([...options.slice(0, at), '', ...options.slice(at)]);
    window.setTimeout(() => inputs.current[at]?.focus(), 30);
  };
  const move = (i: number, dir: -1 | 1) => {
    const to = i + dir;
    if (to < 0 || to >= options.length) return;
    const next = [...options];
    [next[i], next[to]] = [next[to], next[i]];
    onChange(next);
  };

  return (
    <div className="space-y-2" data-testid="question-options">
      {options.map((option, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <span className="w-5 text-center text-[11px] font-bold text-gray-300">{i + 1}</span>
          <input
            ref={(el) => { inputs.current[i] = el; }}
            value={option}
            maxLength={LIMITS.option}
            placeholder={`الاختيار ${i + 1}`}
            aria-label={`الاختيار ${i + 1}`}
            onChange={(e) => set(i, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add(i + 1);
              }
            }}
            className={field}
          />
          <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className={iconBtn} aria-label={`نقل الاختيار ${i + 1} لأعلى`}><ArrowUp size={14} /></button>
          <button type="button" onClick={() => move(i, 1)} disabled={i === options.length - 1} className={iconBtn} aria-label={`نقل الاختيار ${i + 1} لأسفل`}><ArrowDown size={14} /></button>
          <button
            type="button"
            onClick={() => onChange(options.filter((_, at) => at !== i))}
            disabled={options.length <= LIMITS.optionsMin}
            className="p-2 rounded-lg text-gray-300 hover:text-red-600 hover:bg-red-50 disabled:opacity-25 disabled:hover:bg-transparent disabled:hover:text-gray-300"
            aria-label={`حذف الاختيار ${i + 1}`}
          >
            <X size={14} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => add()}
        disabled={options.length >= LIMITS.optionsMax}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-dashed border-gray-300 text-xs font-semibold text-gray-600 hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-40"
      >
        <Plus size={13} /> إضافة اختيار
      </button>
    </div>
  );
}

/** One question in the list: its summary and quick actions, and its editor when opened. */
export default function QuestionCard({ question: q, index, count, open, onToggleOpen, onChange, onMove, onDuplicate, onDelete }: Props) {
  const Icon = KIND_ICON[q.kind];
  const problems = validateQuestion(q);
  const title = q.label.trim() || 'سؤال من غير نص';

  const changeKind = (kind: QuestionKind) => {
    if (kind === q.kind) return;
    onChange({
      kind,
      options: isChoice(kind) ? (q.options.length >= LIMITS.optionsMin ? q.options : [...q.options, ...Array(LIMITS.optionsMin - q.options.length).fill('')]) : [],
      is_name: kind === 'short_text' ? q.is_name : false,
    });
  };

  return (
    <li
      id={`survey-question-${q.id}`}
      data-testid="survey-question"
      data-kind={q.kind}
      className={`rounded-2xl border bg-white transition-shadow ${open ? 'border-indigo-200 shadow-sm' : 'border-gray-100'} ${q.is_active ? '' : 'bg-gray-50/70'}`}
    >
      <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-1.5 pl-2 pr-1.5 py-2">
        <button type="button" onClick={onToggleOpen} aria-expanded={open} className="flex-1 basis-[12rem] min-w-0 flex items-center gap-3 text-right py-1">
          <span className="w-6 text-center text-xs font-bold text-gray-300 flex-shrink-0">{index + 1}</span>
          <span className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 ${q.is_active ? 'bg-indigo-50 text-indigo-600' : 'bg-gray-100 text-gray-400'}`}>
            <Icon size={17} />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-bold text-gray-800 truncate">{title}</span>
            <span className="block text-[11px] text-gray-400 truncate">
              {QUESTION_KIND_LABEL[q.kind]}
              {isChoice(q.kind) && ` · ${q.options.filter((o) => o.trim()).length} اختيار`}
              {q.is_name && ' · اسم العميل'}
            </span>
          </span>
        </button>

        {problems.length > 0 && (
          <span className="hidden sm:flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-red-50 text-red-600" title={problems.join('، ')}>
            <AlertCircle size={12} /> ناقص
          </span>
        )}
        <span className={`hidden sm:inline text-[11px] font-bold px-2 py-0.5 rounded-full ${q.is_required ? 'bg-teal-50 text-teal-700' : 'bg-gray-100 text-gray-500'}`}>
          {q.is_required ? 'مطلوب' : 'اختياري'}
        </span>
        {!q.is_active && <span className="hidden sm:inline text-[11px] font-bold px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">مخفي</span>}

        <div className="flex items-center mr-auto sm:mr-0">
          <button type="button" onClick={() => onMove(-1)} disabled={index === 0} className={iconBtn} aria-label={`نقل السؤال ${index + 1} لأعلى`} title="لأعلى"><ArrowUp size={15} /></button>
          <button type="button" onClick={() => onMove(1)} disabled={index === count - 1} className={iconBtn} aria-label={`نقل السؤال ${index + 1} لأسفل`} title="لأسفل"><ArrowDown size={15} /></button>
          <button
            type="button"
            onClick={() => onChange({ is_active: !q.is_active })}
            className={`p-2 rounded-lg ${q.is_active ? 'text-green-600 hover:bg-green-50' : 'text-gray-300 hover:bg-gray-100'}`}
            aria-label={q.is_active ? `إخفاء السؤال ${index + 1}` : `إظهار السؤال ${index + 1}`}
            title={q.is_active ? 'ظاهر: اضغط للإخفاء' : 'مخفي: اضغط للإظهار'}
          >
            {q.is_active ? <Eye size={16} /> : <EyeOff size={16} />}
          </button>
          <button type="button" onClick={onDuplicate} className={`${iconBtn} hidden sm:block`} aria-label={`نسخ السؤال ${index + 1}`} title="نسخ السؤال"><Copy size={15} /></button>
          <button type="button" onClick={onDelete} className="p-2 rounded-lg text-gray-300 hover:text-red-600 hover:bg-red-50" aria-label={`حذف السؤال ${index + 1}`} title="حذف"><Trash2 size={15} /></button>
          <button type="button" onClick={onToggleOpen} className={iconBtn} aria-label={open ? 'إغلاق التعديل' : 'فتح التعديل'}>
            <ChevronDown size={16} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-gray-100 px-4 py-4 space-y-4">
          {problems.length > 0 && (
            <ul className="space-y-1 rounded-xl bg-red-50 border border-red-100 px-3 py-2.5" role="alert">
              {problems.map((p) => (
                <li key={p} className="text-xs text-red-700 font-medium flex items-start gap-1.5"><AlertCircle size={13} className="mt-0.5 flex-shrink-0" />{p}</li>
              ))}
            </ul>
          )}

          <Field label="نص السؤال" hint="مثال: أي فرع زرت لنا؟ · كم تقييمك للاستقبال الخاص بنا في الفروع؟ · ما هي المشكلة التي تواجهها معنا؟">
            <input value={q.label} onChange={(e) => onChange({ label: e.target.value })} maxLength={LIMITS.label} className={field} data-testid="question-label" />
          </Field>

          <Field label="نوع الإجابة" hint={QUESTION_KIND_HINT[q.kind]}>
            <Segmented<QuestionKind>
              label="نوع الإجابة"
              value={q.kind}
              options={QUESTION_KINDS.map((k) => ({ key: k, label: QUESTION_KIND_LABEL[k] }))}
              onChange={changeKind}
            />
          </Field>

          {isChoice(q.kind) && (
            <Field label="الاختيارات" hint="اكتب كل اختيار في سطر. ممكن تضيف «أخرى» كاختيار، ولو عايز العميل يكتب تفاصيل ضيف بعده سؤال «إجابة طويلة» اختياري.">
              <OptionsEditor options={q.options} onChange={(options) => onChange({ options })} />
            </Field>
          )}

          <Field label="شرح تحت السؤال (اختياري)">
            <input value={q.help} onChange={(e) => onChange({ help: e.target.value })} maxLength={LIMITS.help} className={field} />
          </Field>

          <div className="flex items-center justify-between gap-3 rounded-xl bg-gray-50 border border-gray-100 px-3 py-2.5">
            <span className="text-xs font-semibold text-gray-600">
              سؤال مطلوب
              <span className="block text-[11px] font-normal text-gray-400">لو اتقفل، العميل يقدر يسيبه من غير إجابة.</span>
            </span>
            <Switch checked={q.is_required} label="سؤال مطلوب" onChange={(is_required) => onChange({ is_required })} />
          </div>

          {q.kind === 'short_text' && (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-gray-50 border border-gray-100 px-3 py-2.5">
              <span className="text-xs font-semibold text-gray-600">
                ده سؤال اسم العميل
                <span className="block text-[11px] font-normal text-gray-400">الاسم بيظهر عنوان لرد العميل في صفحة الردود. ممكن يبقى مطلوب أو اختياري.</span>
              </span>
              <Switch checked={q.is_name} label="ده سؤال اسم العميل" onChange={(is_name) => onChange({ is_name })} />
            </div>
          )}

          <div className="flex items-center justify-between gap-3 rounded-xl bg-gray-50 border border-gray-100 px-3 py-2.5">
            <span className="text-xs font-semibold text-gray-600">إظهار السؤال في النافذة</span>
            <Switch checked={q.is_active} label="إظهار السؤال في النافذة" onChange={(is_active) => onChange({ is_active })} />
          </div>
        </div>
      )}
    </li>
  );
}

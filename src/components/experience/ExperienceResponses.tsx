import { useMemo, useState } from 'react';
import { CheckCheck, Inbox, Loader2, MailOpen, Search, Star, Trash2 } from 'lucide-react';
import { Segmented } from '@/components/links/admin/ui';
import {
  RESPONSES_LIMIT, useDeleteExperienceResponse, useExperienceResponses, useExperienceSurveyAdmin, useSetExperienceRead,
} from '@/hooks/useExperienceSurvey';
import {
  LIMITS, answerText, responseName, summarizeResponses,
  type QuestionSummary, type StoredAnswer, type SurveyResponse,
} from '@/lib/experienceSurvey';

type Filter = 'all' | 'unread';

const PAGE = 30;

const when = (iso: string) => new Date(iso).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' });

function StarsRow({ value, size = 14 }: { value: number; size?: number }) {
  return (
    <span className="inline-flex text-amber-400" aria-label={`${value} من ${LIMITS.stars}`}>
      {Array.from({ length: LIMITS.stars }, (_, i) => (
        <Star key={i} size={size} fill={i < value ? 'currentColor' : 'none'} className={i >= value ? 'text-gray-200' : ''} />
      ))}
    </span>
  );
}

/** One question's numbers: the stars' mean and spread, or how many picked each choice. */
function SummaryCard({ s, total }: { s: QuestionSummary; total: number }) {
  const bar = (count: number, of: number) => `${of > 0 ? Math.round((count / of) * 100) : 0}%`;
  return (
    <li className="rounded-2xl border border-gray-100 bg-white p-4" data-testid="survey-summary" data-q={s.q}>
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-sm font-bold text-gray-800 leading-relaxed">{s.label}</h3>
        <span className="text-[11px] text-gray-400 whitespace-nowrap">{s.answered} من {total} جاوبوا</span>
      </div>
      {s.rating && (
        <div className="mt-3 flex items-start gap-5">
          <div className="text-center flex-shrink-0">
            <p className="text-3xl font-bold text-gray-800" data-testid="survey-mean">{s.rating.mean}</p>
            <StarsRow value={Math.round(s.rating.mean)} />
          </div>
          <ul className="flex-1 space-y-1" aria-label="توزيع التقييمات">
            {[5, 4, 3, 2, 1].map((n) => (
              <li key={n} className="flex items-center gap-2 text-[11px] text-gray-500">
                <span className="w-3 text-center">{n}</span>
                <span className="flex-1 h-2 rounded-full bg-gray-100 overflow-hidden"><span className="block h-full rounded-full bg-amber-400" style={{ width: bar(s.rating!.counts[n - 1], s.answered) }} /></span>
                <span className="w-6 text-left" dir="ltr">{s.rating!.counts[n - 1]}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {s.choices && (
        <ul className="mt-3 space-y-1.5">
          {s.choices.map((c) => (
            <li key={c.label} className="text-xs text-gray-600">
              <div className="flex items-center justify-between gap-2 mb-0.5">
                <span className="truncate">{c.label}</span>
                <span className="text-gray-400 whitespace-nowrap">{c.count} · {bar(c.count, s.answered)}</span>
              </div>
              <span className="block h-2 rounded-full bg-gray-100 overflow-hidden"><span className="block h-full rounded-full bg-indigo-400" style={{ width: bar(c.count, s.answered) }} /></span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function AnswerLine({ a }: { a: StoredAnswer }) {
  return (
    <div className="py-1.5">
      <dt className="text-[11px] text-gray-400 leading-relaxed">{a.label}</dt>
      <dd className="text-sm text-gray-800 leading-relaxed whitespace-pre-line break-words">
        {a.kind === 'rating' && typeof a.value === 'number' ? (
          <span className="inline-flex items-center gap-2"><StarsRow value={a.value} size={15} /><span className="text-xs text-gray-500">{answerText(a)}</span></span>
        ) : (
          answerText(a)
        )}
      </dd>
    </div>
  );
}

function ResponseCard({ r, onRead, onDelete }: { r: SurveyResponse; onRead: () => void; onDelete: () => void }) {
  const name = responseName(r);
  return (
    <li className={`rounded-2xl border bg-white px-4 py-3 ${r.is_read ? 'border-gray-100' : 'border-teal-200 bg-teal-50/30'}`} data-testid="survey-response" data-read={r.is_read ? 'true' : 'false'}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-bold text-gray-800 truncate">{name ?? 'من غير اسم'}</span>
          {!r.is_read && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-teal-100 text-teal-800">جديد</span>}
          <span className="text-xs text-gray-300">•</span>
          <span className="text-xs text-gray-400">{when(r.created_at)}</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onRead}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 text-gray-600 text-xs font-semibold hover:bg-gray-50"
            aria-label={r.is_read ? 'تعليم الرد كغير مقروء' : 'تعليم الرد كمقروء'}
          >
            {r.is_read ? <MailOpen size={13} /> : <CheckCheck size={13} />}
            {r.is_read ? 'غير مقروء' : 'تمت القراءة'}
          </button>
          <button type="button" onClick={onDelete} className="p-2 rounded-lg text-gray-300 hover:text-red-600 hover:bg-red-50" title="حذف نهائي" aria-label="حذف الرد">
            <Trash2 size={15} />
          </button>
        </div>
      </div>
      <dl className="mt-1 divide-y divide-gray-50">
        {/* keyed by position too: two stored answers can carry the same question id (an old or hand-edited row) */}
        {r.answers.filter((a) => !a.is_name).map((a, i) => <AnswerLine key={`${a.q}-${i}`} a={a} />)}
      </dl>
    </li>
  );
}

/** «الردود»: what customers answered. Numbers per question first, then every response with its answers. */
export default function ExperienceResponses() {
  const { data: responses = [], isLoading, isError, error } = useExperienceResponses();
  const { data: survey } = useExperienceSurveyAdmin();
  const setRead = useSetExperienceRead();
  const remove = useDeleteExperienceResponse();
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState(PAGE);

  const unread = useMemo(() => responses.filter((r) => !r.is_read), [responses]);
  // The page loads the newest RESPONSES_LIMIT answers; when it got that many there may be older ones it did not load.
  const capped = responses.length >= RESPONSES_LIMIT;
  const summaries = useMemo(() => summarizeResponses(responses, survey?.questions.map((q) => q.id) ?? []), [responses, survey]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return responses.filter((r) => {
      if (filter === 'unread' && r.is_read) return false;
      if (!needle) return true;
      return r.answers.some((a) => `${a.label} ${answerText(a)}`.toLowerCase().includes(needle));
    });
  }, [responses, filter, search]);

  if (isLoading) return <div className="py-24 flex justify-center text-gray-400"><Loader2 className="animate-spin" /></div>;
  if (isError) {
    return (
      <div className="bg-white rounded-2xl border border-red-100 p-6" role="alert">
        <p className="text-sm font-bold text-red-600">تعذّر تحميل الردود</p>
        <p className="text-sm text-gray-600 mt-1">{error instanceof Error ? error.message : 'خطأ غير معروف'}</p>
      </div>
    );
  }

  if (responses.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-dashed border-gray-200 py-16 flex flex-col items-center gap-2 text-gray-400" data-testid="survey-no-responses">
        <Inbox size={28} />
        <p className="text-sm">لسه مفيش ردود. أول ما عميل يبعت إجاباته هتلاقيها هنا.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="survey-responses">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="bg-white rounded-2xl border border-teal-100 p-4">
          <p className="text-xs text-teal-700">ردود جديدة</p>
          <p className="text-2xl font-bold text-gray-800 mt-1" data-testid="survey-unread-count">{unread.length}</p>
        </div>
        <div className="bg-white rounded-2xl border border-gray-100 p-4">
          <p className="text-xs text-gray-400">كل الردود</p>
          <p className="text-2xl font-bold text-gray-800 mt-1" data-testid="survey-total-count">{responses.length}{capped ? '+' : ''}</p>
        </div>
        <div className="bg-white rounded-2xl border border-gray-100 p-4 col-span-2 sm:col-span-1">
          <p className="text-xs text-gray-400">آخر رد</p>
          <p className="text-sm font-bold text-gray-800 mt-2">{when(responses[0].created_at)}</p>
        </div>
      </div>

      {capped && (
        <p className="rounded-xl bg-amber-50 border border-amber-100 px-3 py-2 text-xs text-amber-800 leading-relaxed" data-testid="survey-capped-note" role="note">
          بنعرض أحدث {RESPONSES_LIMIT} رد بس. الأرقام والملخص تحت محسوبة على الردود دي، وفيه ردود أقدم مش ظاهرة هنا.
        </p>
      )}

      {summaries.length > 0 && (
        <section aria-label="ملخص الإجابات" className="space-y-3">
          <h2 className="text-sm font-bold text-gray-700">ملخص الإجابات</h2>
          <ul className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {summaries.map((s) => <SummaryCard key={`${s.q}|${s.kind}`} s={s} total={responses.length} />)}
          </ul>
        </section>
      )}

      <section aria-label="الردود" className="space-y-3">
        <div className="flex items-center gap-3 flex-wrap">
          <h2 className="text-sm font-bold text-gray-700">كل رد على حدة</h2>
          <Segmented<Filter>
            label="الردود"
            value={filter}
            options={[{ key: 'all', label: 'الكل' }, { key: 'unread', label: `الجديدة (${unread.length})` }]}
            onChange={(f) => { setFilter(f); setShown(PAGE); }}
          />
          <div className="relative flex-1 min-w-[200px]">
            <Search size={15} className="absolute top-1/2 -translate-y-1/2 right-3 text-gray-300" />
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }}
              placeholder="ابحث في الإجابات..."
              aria-label="ابحث في الإجابات"
              className="w-full pr-9 pl-3.5 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-100 focus:border-indigo-300"
            />
          </div>
          {unread.length > 0 && (
            <button
              type="button"
              onClick={() => setRead.mutate({ ids: unread.map((r) => r.id), read: true })}
              disabled={setRead.isPending}
              data-testid="survey-mark-all-read"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              <CheckCheck size={14} /> تعليم الكل كمقروء
            </button>
          )}
        </div>

        {filtered.length === 0 ? (
          <p className="text-center text-sm text-gray-400 py-10">مفيش ردود بالشكل ده.</p>
        ) : (
          <ul className="space-y-2.5">
            {filtered.slice(0, shown).map((r) => (
              <ResponseCard
                key={r.id}
                r={r}
                onRead={() => setRead.mutate({ ids: [r.id], read: !r.is_read })}
                onDelete={() => {
                  if (confirm('حذف الرد ده نهائيًا؟ مش هينفع ترجّعه.')) remove.mutate(r.id);
                }}
              />
            ))}
          </ul>
        )}
        {filtered.length > shown && (
          <div className="flex justify-center">
            <button type="button" onClick={() => setShown((n) => n + PAGE)} className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-700 hover:bg-gray-50">
              عرض المزيد ({filtered.length - shown})
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

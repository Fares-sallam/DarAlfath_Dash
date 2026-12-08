import { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import SurveyDialog from '@/components/links/SurveyDialog';
import LinksPageView, { type LinksTheme } from '@/components/links/LinksPageView';
import { Segmented } from '@/components/links/admin/ui';
import { useLinksPageAdmin } from '@/hooks/useLinksPageAdmin';
import { DEFAULT_LINKS_SETTINGS, makeBlock, type LinksBlock } from '@/lib/linksPage';
import type { SurveyConfig } from '@/lib/experienceSurvey';
import '@/components/links/linksPageFonts.css';

/** The page this window opens over when the company has not got a links page yet: just the survey button. */
const FALLBACK_BLOCKS: LinksBlock[] = [
  makeBlock('survey', { id: 'sample-survey', title: 'قيّم تجربتك', body: 'رأيك يهمنا', icon: 'star', look: { style: 'primary' } }),
];

/**
 * The survey window as a customer's phone draws it, from what is on screen now (saved or not), over the
 * company links page it opens from. The window can be answered and sent: nothing is saved, so a trial
 * never reaches the responses.
 */
export default function SurveyPreview({ config }: { config: SurveyConfig }) {
  const [theme, setTheme] = useState<LinksTheme>('light');
  const [open, setOpen] = useState(true);
  const [round, setRound] = useState(0);
  const { data: page } = useLinksPageAdmin();
  const behind = useRef<HTMLDivElement>(null);

  // The page behind the window is only a backdrop: nothing on it can be focused or pressed.
  useEffect(() => {
    const el = behind.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (el) el.inert = true;
  }, [page]);

  const blocks = useMemo(() => {
    const saved = page?.blocks ?? [];
    const list = saved.length > 0 ? saved : FALLBACK_BLOCKS;
    return list.map((b, i) => ({ ...b, sort_order: i, is_active: true, starts_at: null, ends_at: null }));
  }, [page]);

  const reset = () => {
    setRound((r) => r + 1);
    setOpen(true);
  };

  return (
    <div id="survey-preview" data-testid="survey-preview">
      <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
        <h2 className="text-sm font-bold text-gray-700">معاينة النافذة</h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={reset}
            data-testid="survey-preview-reset"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 bg-white text-xs font-semibold text-gray-600 hover:bg-gray-50"
          >
            <RotateCcw size={13} /> من الأول
          </button>
          <Segmented<LinksTheme>
            label="مظهر المعاينة"
            value={theme}
            options={[{ key: 'light', label: 'فاتح' }, { key: 'dark', label: 'ليلي' }]}
            onChange={setTheme}
          />
        </div>
      </div>

      <div className="mx-auto w-full max-w-[392px] rounded-[40px] bg-gray-900 p-2.5 shadow-xl">
        <div className="relative h-[min(740px,calc(100vh-15rem))] min-h-[460px] overflow-hidden rounded-[30px] bg-white" data-testid="survey-preview-screen">
          <div ref={behind} aria-hidden="true" className="h-full overflow-hidden pointer-events-none select-none">
            <LinksPageView settings={page?.settings ?? DEFAULT_LINKS_SETTINGS} blocks={blocks} theme={theme} preview />
          </div>
          {open ? (
            <SurveyDialog
              key={round}
              inline
              config={config}
              theme={theme}
              shape={`lp-shape-${(page?.settings ?? DEFAULT_LINKS_SETTINGS).button_shape}`}
              onClose={() => setOpen(false)}
              onSubmit={() => new Promise((resolve) => window.setTimeout(resolve, 450))}
            />
          ) : (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/30">
              <button type="button" onClick={reset} className="px-4 py-2.5 rounded-xl bg-white text-sm font-bold text-gray-800 shadow-lg hover:bg-gray-50">
                افتح النافذة تاني
              </button>
            </div>
          )}
        </div>
      </div>

      <p className="mt-3 text-center text-[11px] text-gray-400 leading-relaxed">
        بتتحدّث فورًا قبل ما تحفظ. تقدر تجاوب وتبعت من هنا عشان تشوف رسالة الشكر، ومفيش حاجة بتتحفظ.
      </p>
    </div>
  );
}

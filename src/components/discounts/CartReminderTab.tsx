import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Loader2, Mail, Send, ShoppingCart } from 'lucide-react';
import { Switch } from '@/components/ads/CategoryBarSection';
import { useReminderPreview, useReminderSettings, useReminderStats, useSaveReminderSettings, useSendReminderTest } from '@/hooks/useCartReminder';
import {
  DEFAULT_REMINDER_SETTINGS, DEFAULT_REMINDER_TEXTS, delayLabel, MAX_BUTTON, MAX_DELAY_HOURS, MAX_HEADLINE, MAX_INTRO, MAX_SUBJECT, MIN_DELAY_HOURS,
  reminderError, reminderProblem, testAddressProblem, type CartReminderSettings,
} from '@/lib/cartReminder';

/**
 * «تذكير السلة»: when a signed-in customer leaves books in the cart, the shop can remind them once by email after a wait you choose
 * (and show a «سلتك مستنياك» strip when they come back). Everything is off until switched on here; the email is previewed live as
 * you write it (the same builder the real one uses), and can be sent as a test to an address you type.
 */
export default function CartReminderTab() {
  const { data: saved, isLoading, error } = useReminderSettings();
  const { data: stats } = useReminderStats();
  const save = useSaveReminderSettings();
  const [form, setForm] = useState<CartReminderSettings>(DEFAULT_REMINDER_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState('');
  const [testTo, setTestTo] = useState('');
  const [testProblem, setTestProblem] = useState('');
  const sendTest = useSendReminderTest();

  useEffect(() => {
    if (saved && !loaded) { setForm(saved); setLoaded(true); }
  }, [saved, loaded]);
  const set = (patch: Partial<CartReminderSettings>) => { setForm((f) => ({ ...f, ...patch })); setProblem(''); };

  // the preview follows the words being typed (a short pause after each key)
  const texts = useMemo(() => ({ subject: form.subject, headline: form.headline, intro: form.intro, button_label: form.buttonLabel }), [form.subject, form.headline, form.intro, form.buttonLabel]);
  const [debounced, setDebounced] = useState(texts);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(texts), 400);
    return () => clearTimeout(t);
  }, [texts]);
  const preview = useReminderPreview(debounced);

  const turningOn = form.enabled && !(saved?.enabled ?? false);
  const onSave = () => {
    const p = reminderProblem(form);
    if (p) { setProblem(p); return; }
    if (turningOn && !confirming) { setConfirming(true); return; }
    setConfirming(false);
    save.mutate(form);
  };
  const dirty = !saved || JSON.stringify(saved) !== JSON.stringify(form);

  const onTest = () => {
    const p = testAddressProblem(testTo);
    setTestProblem(p ?? '');
    if (!p) sendTest.mutate({ to: testTo.trim(), texts });
  };

  if (isLoading) return <div className="flex items-center gap-2 text-gray-500 py-10"><Loader2 className="animate-spin" size={18} /> جاري التحميل…</div>;
  if (error) {
    return (
      <p className="flex items-start gap-2 text-sm text-amber-700 bg-amber-50 rounded-xl p-4" data-testid="reminder-error">
        <AlertCircle size={16} className="mt-0.5 flex-shrink-0" /> {reminderError((error as Error).message)}
      </p>
    );
  }

  const cards: { key: string; label: string; value: number; hint: string }[] = [
    { key: 'carts', label: 'سلال محفوظة', value: stats?.carts ?? 0, hint: 'سلال عملاء مسجّلين فيها كتب دلوقتي' },
    { key: 'waiting', label: 'مستنية التذكير', value: stats?.waiting ?? 0, hint: 'عدّت المدة ولسه ما اتبعتلها (بتتبعت لما تشغّله)' },
    { key: 'sent', label: 'اتبعت آخر ٧ أيام', value: stats?.sent7d ?? 0, hint: 'إيميلات تذكير وصلت للإرسال' },
    { key: 'errors', label: 'فشلت آخر ٧ أيام', value: stats?.errors7d ?? 0, hint: 'إيميلات رفضها مزوّد الإرسال' },
    { key: 'optouts', label: 'أوقفوا التذكير', value: stats?.optouts ?? 0, hint: 'ضغطوا «إيقاف التذكيرات» في الإيميل' },
  ];

  return (
    <div className="space-y-6" data-testid="cart-reminder-tab">
      <div className="rounded-2xl border border-gray-100 bg-white p-5">
        <div className="flex items-start gap-3">
          <ShoppingCart size={22} className="text-indigo-600 mt-0.5 flex-shrink-0" />
          <div>
            <h2 className="text-base font-bold text-gray-800">تذكير السلة المتروكة</h2>
            <p className="text-sm text-gray-500 mt-1 leading-7">
              لما عميل مسجّل يسيب كتب في سلته ومايكمّلش الطلب، بنبعتله إيميل واحد يفكّره بعد المدة اللي تحددها، ومعاه زرار يرجّعه لسلته وزرار يوقف التذكيرات.
              مش بنبعت لعميل عمل طلب بعد ما سيب السلة، ولا لحد وقّف التذكيرات، ولا أكتر من إيميل كل ٧ أيام للعميل، وبس بين ٩ الصبح و١٠ بالليل بتوقيت القاهرة.
            </p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 md:grid-cols-5 gap-3" data-testid="reminder-stats">
          {cards.map((c) => (
            <div key={c.key} title={c.hint} className="rounded-xl bg-gray-50 px-3 py-3 text-center">
              <div className="text-2xl font-bold text-gray-800" data-testid={`reminder-stat-${c.key}`}>{c.value}</div>
              <div className="text-xs text-gray-500 mt-0.5">{c.label}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        <div className="space-y-4">
          <div className="rounded-2xl border border-gray-100 bg-white p-5 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-sm font-bold text-gray-800 flex items-center gap-2"><Mail size={16} className="text-indigo-600" /> إيميل التذكير</h3>
                <p className="text-xs text-gray-400 mt-1">
                  {form.enabled ? 'شغّال: العملاء اللي سابوا كتب بيوصلهم إيميل.' : 'مقفول: مفيش إيميل بيتبعت لأي عميل.'}
                </p>
              </div>
              <span data-testid="reminder-enabled"><Switch checked={form.enabled} onChange={(enabled) => { set({ enabled }); setConfirming(false); }} label="تشغيل إيميل التذكير" /></span>
            </div>
            <div className="flex items-start justify-between gap-4 border-t border-gray-100 pt-4">
              <div>
                <h3 className="text-sm font-bold text-gray-800">شريط «سلتك مستنياك» في الموقع</h3>
                <p className="text-xs text-gray-400 mt-1">أول الصفحة الرئيسية للزائر اللي في سلته كتب: عددها وقيمتها وزرار يفتح السلة (بيتقفل لباقي الزيارة).</p>
              </div>
              <span data-testid="reminder-on-site"><Switch checked={form.onSiteEnabled} onChange={(onSiteEnabled) => set({ onSiteEnabled })} label="تشغيل شريط التذكير في الموقع" /></span>
            </div>
            <label className="block border-t border-gray-100 pt-4">
              <span className="block text-sm font-semibold text-gray-700 mb-1.5">يتبعت بعد قد إيه من آخر تعديل في السلة؟</span>
              <div className="flex items-center gap-2">
                <input
                  type="number" min={MIN_DELAY_HOURS} max={MAX_DELAY_HOURS} step={1} value={Number.isNaN(form.delayHours) ? '' : form.delayHours}
                  onChange={(e) => set({ delayHours: e.target.value === '' ? NaN : Number(e.target.value) })}
                  className="input-field w-28" data-testid="reminder-delay"
                />
                <span className="text-sm text-gray-500">ساعة{Number.isInteger(form.delayHours) && form.delayHours >= MIN_DELAY_HOURS ? ` (${delayLabel(form.delayHours)})` : ''}</span>
              </div>
              <span className="block text-xs text-gray-400 mt-1">الاقتراح ٢٤ ساعة. أقل من كده ممكن يضايق العميل، وأكتر من ٧ أيام بيتجاهل السلة.</span>
            </label>
          </div>

          <div className="rounded-2xl border border-gray-100 bg-white p-5 space-y-3">
            <h3 className="text-sm font-bold text-gray-800">كلام الإيميل <span className="text-xs font-normal text-gray-400">(سيبه فاضي لو عايز الكلام الجاهز)</span></h3>
            <label className="block">
              <span className="block text-xs font-semibold text-gray-600 mb-1">عنوان الإيميل (اللي يظهر في صندوق الوارد)</span>
              <input value={form.subject} onChange={(e) => set({ subject: e.target.value })} maxLength={MAX_SUBJECT} placeholder={DEFAULT_REMINDER_TEXTS.subject} className="input-field" data-testid="reminder-subject" />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-gray-600 mb-1">العنوان الكبير جوه الإيميل</span>
              <input value={form.headline} onChange={(e) => set({ headline: e.target.value })} maxLength={MAX_HEADLINE} placeholder={DEFAULT_REMINDER_TEXTS.headline} className="input-field" data-testid="reminder-headline" />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-gray-600 mb-1">النص</span>
              <textarea value={form.intro} onChange={(e) => set({ intro: e.target.value })} maxLength={MAX_INTRO} rows={3} placeholder={DEFAULT_REMINDER_TEXTS.intro} className="input-field" data-testid="reminder-intro" />
            </label>
            <label className="block md:w-1/2">
              <span className="block text-xs font-semibold text-gray-600 mb-1">كلمة الزر</span>
              <input value={form.buttonLabel} onChange={(e) => set({ buttonLabel: e.target.value })} maxLength={MAX_BUTTON} placeholder={DEFAULT_REMINDER_TEXTS.buttonLabel} className="input-field" data-testid="reminder-button" />
            </label>
          </div>

          {confirming && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 space-y-3" data-testid="reminder-confirm-on">
              <p className="leading-7">
                لما تحفظ والتشغيل مفعّل، هيبدأ إيميل حقيقي يتبعت للعملاء اللي سابوا كتب ({stats?.waiting ?? 0} سلة مستنية دلوقتي).
                لو عايز تجرّب الأول، ابعت إيميل تجريبي لنفسك من تحت وبعدين شغّله.
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={onSave} disabled={save.isPending} className="btn-primary" data-testid="reminder-confirm-save">أيوه، شغّله واحفظ</button>
                <button type="button" onClick={() => setConfirming(false)} className="btn-secondary">لأ، استنى</button>
              </div>
            </div>
          )}
          {problem && <p className="text-sm text-red-600" data-testid="reminder-problem">{problem}</p>}
          {!confirming && (
            <button type="button" onClick={onSave} disabled={save.isPending || !dirty} className="btn-primary flex items-center gap-1.5 disabled:opacity-50" data-testid="reminder-save">
              {save.isPending && <Loader2 size={14} className="animate-spin" />} حفظ
            </button>
          )}
        </div>

        <aside className="rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4 space-y-3" aria-label="معاينة الإيميل" data-testid="reminder-preview">
          <div className="flex items-center gap-2">
            <Mail size={16} className="text-indigo-600" />
            <h3 className="text-sm font-bold text-gray-800">معاينة الإيميل</h3>
            {preview.isFetching && <Loader2 size={14} className="animate-spin text-indigo-400" />}
          </div>
          {preview.error ? (
            <p className="text-sm text-amber-700 bg-amber-50 rounded-xl p-3" data-testid="reminder-preview-error">
              مش قادر أحمّل المعاينة دلوقتي ({reminderError((preview.error as Error).message)}).
            </p>
          ) : preview.data ? (
            <>
              <p className="text-xs text-gray-500">العنوان: <b className="text-gray-800" data-testid="reminder-preview-subject">{preview.data.subject}</b></p>
              <iframe title="معاينة إيميل التذكير" srcDoc={preview.data.html} sandbox="" className="w-full h-[560px] rounded-xl border border-gray-200 bg-white" data-testid="reminder-preview-frame" />
              <p className="text-xs text-gray-400">دي سلة تجريبية، والإيميل الحقيقي فيه كتب العميل نفسه.</p>
            </>
          ) : <p className="text-sm text-gray-500">بحمّل المعاينة…</p>}

          <div className="border-t border-indigo-100 pt-3" data-testid="reminder-test">
            <label className="block">
              <span className="block text-xs font-semibold text-gray-600 mb-1">ابعت إيميل تجريبي لعنوان تكتبه (مش بيوصل لأي عميل)</span>
              <div className="flex gap-2">
                <input value={testTo} onChange={(e) => { setTestTo(e.target.value); setTestProblem(''); }} inputMode="email" dir="ltr" placeholder="name@example.com" className="input-field" data-testid="reminder-test-email" />
                <button type="button" onClick={onTest} disabled={sendTest.isPending} className="btn-secondary flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50" data-testid="reminder-test-send">
                  {sendTest.isPending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} ابعت تجربة
                </button>
              </div>
            </label>
            {testProblem && <p className="text-xs text-red-600 mt-1" data-testid="reminder-test-problem">{testProblem}</p>}
          </div>
        </aside>
      </div>
    </div>
  );
}

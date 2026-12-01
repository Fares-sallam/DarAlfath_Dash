import { useState } from 'react';
import { Loader2, Percent, Gift, Banknote, X, Globe2, Monitor, Smartphone } from 'lucide-react';
import { Switch } from '@/components/ads/CategoryBarSection';
import OfferTargetsPicker from '@/components/discounts/OfferTargetsPicker';
import OfferPreview from '@/components/discounts/OfferPreview';
import {
  BUY_MAX, GET_MAX, hasProblems, OFFER_CHANNEL_HINTS, OFFER_CHANNEL_LABELS, OFFER_CHANNELS, OFFER_KIND_HINTS, OFFER_KIND_LABELS, OFFER_KINDS,
  offerProblems, PERCENT_MAX, type OfferChannel, type OfferForm, type OfferKind,
} from '@/lib/discountOffers';

const kindIcon: Record<OfferKind, React.ReactNode> = {
  percent: <Percent size={16} />,
  amount: <Banknote size={16} />,
  buy_get: <Gift size={16} />,
};

const channelIcon: Record<OfferChannel, React.ReactNode> = {
  all: <Globe2 size={13} />,
  web: <Monitor size={13} />,
  app: <Smartphone size={13} />,
};

const labelCls = 'block text-sm font-semibold text-gray-700 mb-1.5';

/** Add or change an offer: what it does, what it covers, when it runs, where it works, with the shop's cards as a live preview. */
export default function OfferEditor({
  initial,
  currency,
  saving,
  onSave,
  onClose,
}: {
  initial: OfferForm;
  currency: string;
  saving: boolean;
  onSave: (form: OfferForm) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<OfferForm>(initial);
  const [tried, setTried] = useState(false);
  const problems = offerProblems(form);
  const set = <K extends keyof OfferForm>(key: K, value: OfferForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  const submit = () => {
    setTried(true);
    if (hasProblems(problems)) return;
    onSave(form);
  };
  const err = (text?: string) => (tried && text ? <p className="text-xs text-red-500 mt-1" data-testid="offer-problem">{text}</p> : null);

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-start justify-center p-4 overflow-y-auto" dir="rtl" data-testid="offer-editor">
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-5xl my-6">
        <div className="flex items-center justify-between px-6 py-5 border-b border-gray-100">
          <div>
            <h2 className="font-bold text-gray-800">{form.id ? 'تعديل الخصم / العرض' : 'خصم / عرض جديد'}</h2>
            <p className="text-xs text-gray-400">الأسعار ما بتتغيّرش في الكتب نفسها: الخصم بيتحسب وقت العرض والشراء، وبيقف لوحده في آخر مدته.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="إغلاق" className="p-2 rounded-xl hover:bg-gray-100 text-gray-400 hover:text-gray-600">
            <X size={20} />
          </button>
        </div>

        <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] gap-6 p-6">
          <div className="space-y-5 min-w-0">
            <div>
              <label className={labelCls} htmlFor="offer-name">اسم العرض <span className="text-red-500">*</span></label>
              <input
                id="offer-name"
                data-testid="offer-field-name"
                value={form.name}
                maxLength={120}
                onChange={(e) => set('name', e.target.value)}
                className="input-field"
                placeholder="مثال: خصم الجمعة البيضاء"
              />
              <p className="text-xs text-gray-400 mt-1">الاسم ده بيظهر للعملاء في الموقع.</p>
              {err(problems.name)}
            </div>

            <div>
              <p id="offer-kind-label" className={labelCls}>نوع الخصم</p>
              <div role="radiogroup" aria-labelledby="offer-kind-label" className="grid grid-cols-3 gap-2">
                {OFFER_KINDS.map((k) => {
                  const on = form.kind === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      data-testid={`offer-kind-${k}`}
                      onClick={() => set('kind', k)}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 text-xs font-semibold transition-colors ${on ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                    >
                      {kindIcon[k]}
                      {OFFER_KIND_LABELS[k]}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-gray-400 mt-1.5">{OFFER_KIND_HINTS[form.kind]}</p>
            </div>

            {form.kind !== 'buy_get' ? (
              <div>
                <label className={labelCls} htmlFor="offer-value">
                  {form.kind === 'percent' ? `نسبة الخصم ٪ (حتى ${PERCENT_MAX})` : `المبلغ المخصوم من كل نسخة (${currency})`} <span className="text-red-500">*</span>
                </label>
                <input
                  id="offer-value"
                  data-testid="offer-field-value"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="any"
                  value={form.value}
                  onChange={(e) => set('value', e.target.value)}
                  className="input-field md:w-48"
                  placeholder={form.kind === 'percent' ? '20' : '10'}
                />
                <p className="text-xs text-gray-400 mt-1">
                  لو الكتاب عليه خصم أكبر أصلًا (أو عرض تاني) بيطبّق الأقل سعرًا، من غير ما يتجمّعوا.
                </p>
                {err(problems.value)}
              </div>
            ) : (
              <div>
                <p className={labelCls}>العرض</p>
                <div className="flex items-center gap-2 flex-wrap text-sm text-gray-700">
                  <span>اشتري</span>
                  <input aria-label="عدد النسخ المشتراة" data-testid="offer-field-buy" type="number" min={1} max={BUY_MAX} value={form.buyQty} onChange={(e) => set('buyQty', e.target.value)} className="input-field w-20 text-center" />
                  <span>وخذ</span>
                  <input aria-label="عدد النسخ التالية" data-testid="offer-field-get" type="number" min={1} max={GET_MAX} value={form.getQty} onChange={(e) => set('getQty', e.target.value)} className="input-field w-20 text-center" />
                  <span>بخصم</span>
                  <input aria-label="نسبة الخصم على النسخ التالية" data-testid="offer-field-discount" type="number" min={1} max={100} value={form.getDiscount} onChange={(e) => set('getDiscount', e.target.value)} className="input-field w-24 text-center" />
                  <span>٪</span>
                </div>
                <div className="mt-2 flex items-center gap-1.5 flex-wrap" role="group" aria-label="نسب جاهزة">
                  {[{ v: '100', label: 'مجانًا' }, { v: '50', label: '50٪' }, { v: '30', label: '30٪' }, { v: '20', label: '20٪' }, { v: '10', label: '10٪' }].map((c) => (
                    <button
                      key={c.v}
                      type="button"
                      data-testid={`offer-discount-preset-${c.v}`}
                      aria-pressed={form.getDiscount === c.v}
                      onClick={() => set('getDiscount', c.v)}
                      className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${form.getDiscount === c.v ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-gray-400 mt-1.5">
                  من كل {Number(form.buyQty) + Number(form.getQty) || '…'} نسخ من {form.sameProductOnly ? 'نفس الكتاب' : 'الكتب المشمولة'}، الأرخص {Number(form.getQty) > 1 ? `${form.getQty} نسخ` : 'نسخة'}{' '}
                  {Number(form.getDiscount) >= 100 ? 'مجانًا' : `بخصم ${form.getDiscount || '…'}٪`}. بيتكرر مع كل مجموعة جديدة.
                </p>
                <div className="mt-3 flex items-start gap-3">
                  <Switch checked={form.sameProductOnly} onChange={(v) => set('sameProductOnly', v)} label="على نفس الكتاب فقط" />
                  <span>
                    <span className="block text-sm font-semibold text-gray-700">على نفس الكتاب فقط</span>
                    <span className="block text-xs text-gray-400">
                      {form.sameProductOnly ? 'لازم العميل ياخد نفس الكتاب أكتر من نسخة.' : 'ممكن العميل يخلط كتبًا مختلفة من المشمولين، والأرخص هو اللي ياخد الخصم.'}
                    </span>
                  </span>
                </div>
                {err(problems.buyGet)}
                {err(problems.getDiscount)}
              </div>
            )}

            <div>
              <p className={labelCls}>المدة</p>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-gray-500 mb-1" htmlFor="offer-starts">من</label>
                  <input id="offer-starts" data-testid="offer-starts" type="datetime-local" value={form.startsAt} onChange={(e) => set('startsAt', e.target.value)} className="input-field" />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 mb-1" htmlFor="offer-ends">إلى (فاضي = بدون نهاية)</label>
                  <input id="offer-ends" data-testid="offer-ends" type="datetime-local" value={form.endsAt} onChange={(e) => set('endsAt', e.target.value)} className="input-field" />
                </div>
              </div>
              {err(problems.dates)}
            </div>

            <div>
              <p id="offer-channel-label" className={labelCls}>يعمل في</p>
              <div role="radiogroup" aria-labelledby="offer-channel-label" className="grid grid-cols-3 gap-2">
                {OFFER_CHANNELS.map((ch) => {
                  const on = form.channel === ch;
                  return (
                    <button
                      key={ch}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      data-testid={`offer-channel-${ch}`}
                      onClick={() => set('channel', ch)}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 text-xs font-semibold transition-colors ${on ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}
                    >
                      {channelIcon[ch]}
                      {OFFER_CHANNEL_LABELS[ch]}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-gray-400 mt-1.5">{OFFER_CHANNEL_HINTS[form.channel]}</p>
              {form.channel !== 'all' && (
                <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2 mt-2" data-testid="offer-channel-warning">
                  التطبيق الحالي عند العملاء ما يعرفش يفرّق بين الموقع والتطبيق في الأسعار المعروضة، فاستخدم «الموقع والتطبيق» لحد ما النسخة الجديدة من التطبيق تنزل.
                </p>
              )}
            </div>

            <div className="flex items-start gap-3" data-testid="offer-coupon-choice">
              <Switch checked={form.allowCoupon} onChange={(v) => set('allowCoupon', v)} label="يسمح باستخدام كوبون مع العرض" />
              <span>
                <span className="block text-sm font-semibold text-gray-700">يسمح باستخدام كوبون مع العرض</span>
                <span className="block text-xs text-gray-400" data-testid="offer-coupon-hint">
                  {form.allowCoupon
                    ? 'العميل يقدر يكتب كود كوبون ويتخصم فوق العرض.'
                    : 'لو العرض مطبّق على سلة العميل: كوبون الطلب كله (نسبة أو مبلغ أو شحن مجاني) مش هيتقبل طول ما كتب العرض في السلة، ولما يشيلها يقدر يستخدمه. وكوبون كتاب بعينه مش هيتقبل على كتب العرض بس. وبتظهر له رسالة باسم العرض.'}
                </span>
              </span>
            </div>

            <div className="flex items-start gap-3">
              <Switch checked={form.includeDigital} onChange={(v) => set('includeDigital', v)} label="يشمل النسخ الإلكترونية" />
              <span>
                <span className="block text-sm font-semibold text-gray-700">يشمل النسخ الإلكترونية</span>
                <span className="block text-xs text-gray-400">على الموقع فقط. التطبيق بيبيع الكتب الإلكترونية بسعر المتجر (آبل وجوجل)، فالخصم عليها هناك مش ممكن.</span>
              </span>
            </div>

            <div>
              <p className={labelCls}>اللي بيشمله العرض <span className="text-red-500">*</span></p>
              <OfferTargetsPicker
                productIds={form.productIds}
                nodeIds={form.nodeIds}
                onChange={(next) => setForm((f) => ({ ...f, ...next }))}
              />
              {err(problems.targets)}
            </div>

            <div className="flex items-center gap-3">
              <Switch checked={form.isActive} onChange={(v) => set('isActive', v)} label="العرض شغّال" />
              <span className="text-sm font-semibold text-gray-700">العرض شغّال (بيشتغل في المدة المحددة)</span>
            </div>
          </div>

          <div className="lg:sticky lg:top-4 self-start min-w-0">
            <OfferPreview form={form} currency={currency} />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-gray-100">
          {tried && hasProblems(problems) ? (
            <p className="text-xs text-red-500" data-testid="offer-problems">راجع الحقول المعلّمة قبل الحفظ.</p>
          ) : <span />}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="btn-secondary">إلغاء</button>
            <button type="button" data-testid="offer-save" disabled={saving} onClick={submit} className="btn-primary flex items-center gap-2">
              {saving && <Loader2 size={15} className="animate-spin" />}
              حفظ العرض
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

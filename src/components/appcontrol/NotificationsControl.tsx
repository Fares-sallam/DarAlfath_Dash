import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Bell, Dices, Loader2, Plus, Save, Send, Trash2, Undo2, X } from 'lucide-react';
import { Switch } from '@/components/ads/CategoryBarSection';
import { Field, Segmented, field } from '@/components/links/admin/ui';
import { useDiscountOffers } from '@/hooks/useDiscountOffers';
import {
  useCancelCampaign, usePushCampaigns, usePushSettings, useSavePushSettings, useSendCampaign, functionMissing,
} from '@/hooks/usePushControl';
import { OFFER_STATUS_LABELS, offerHeadline, offerStatus, toLocalInput } from '@/lib/discountOffers';
import {
  BODY_MAX, CART_STAGES_MAX, DEFAULT_PUSH_SETTINGS, TITLE_MAX, campaignProblems, emptyCampaign, hourText, minutesText, offerScheduleText, pickRandom,
  pushSettingsProblems, sameSettings, suggestedCampaign, type CampaignDraft, type CampaignRow, type PushSettings,
} from '@/lib/pushControl';

const Card = ({ title, hint, testId, children }: { title: string; hint?: string; testId: string; children: React.ReactNode }) => (
  <section className="min-w-0 bg-white rounded-2xl border border-gray-100 p-5 space-y-4" data-testid={testId}>
    <div>
      <h2 className="text-sm font-bold text-gray-700">{title}</h2>
      {hint && <p className="text-xs text-gray-500 mt-1 leading-relaxed max-w-xl">{hint}</p>}
    </div>
    {children}
  </section>
);

const Row = ({ title, hint, checked, onChange, children, testId }: {
  title: string; hint: string; checked: boolean; onChange: (next: boolean) => void; children?: React.ReactNode; testId: string;
}) => (
  <div className="rounded-xl border border-gray-100 p-3 space-y-3" data-testid={testId}>
    <div className="flex items-center justify-between gap-3">
      <div>
        <div className="text-sm font-semibold text-gray-800">{title}</div>
        <div className="text-[11px] text-gray-400 leading-relaxed">{hint}</div>
      </div>
      <Switch checked={checked} onChange={onChange} label={title} />
    </div>
    {checked && children}
  </div>
);

const NumberBox = ({ label, value, onChange, min, max, unit, testId }: {
  label: string; value: number; onChange: (n: number) => void; min: number; max: number; unit: string; testId: string;
}) => (
  <Field label={label}>
    <div className="flex items-center gap-2">
      <input
        type="number" inputMode="numeric" min={min} max={max} value={Number.isFinite(value) ? value : ''} aria-label={label} data-testid={testId}
        onChange={(e) => onChange(e.target.value === '' ? NaN : Math.trunc(Number(e.target.value)))}
        className={`${field} max-w-[110px]`}
      />
      <span className="text-xs text-gray-500">{unit}</span>
    </div>
  </Field>
);

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ar-EG', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
};

/** «الإشعارات»: the times of the automatic notifications, and a notification written by hand (about an offer, or any words). */
export default function NotificationsControl() {
  const settings = usePushSettings();
  const save = useSavePushSettings();
  const [draft, setDraft] = useState<PushSettings>(DEFAULT_PUSH_SETTINGS);
  const saved = settings.data ?? null;
  useEffect(() => { if (settings.data) setDraft(settings.data); }, [settings.data]);

  const missing = settings.isError && functionMissing(settings.error);
  const denied = settings.isError && (settings.error as { code?: string }).code === '42501';
  const problems = useMemo(() => pushSettingsProblems(draft), [draft]);
  const dirty = saved !== null && !sameSettings(draft, saved);
  const patch = (p: Partial<PushSettings>) => setDraft((d) => ({ ...d, ...p }));
  const setStage = (i: number, minutes: number) => patch({ cart_minutes: draft.cart_minutes.map((m, j) => (j === i ? minutes : m)) });

  // ── the notification written by hand ──
  const offers = useDiscountOffers();
  const campaigns = usePushCampaigns();
  const send = useSendCampaign();
  const cancel = useCancelCampaign();
  const [msg, setMsg] = useState<CampaignDraft>(emptyCampaign());
  const [confirming, setConfirming] = useState(false);
  const appOffers = useMemo(() => (offers.data ?? []).filter((o) => o.channel !== 'web'), [offers.data]);
  const running = useMemo(() => appOffers.filter((o) => offerStatus(o) === 'running'), [appOffers]);
  const sortedOffers = useMemo(() => {
    const rank = { running: 0, upcoming: 1, off: 2, ended: 3 } as const;
    return [...appOffers].sort((a, b) => rank[offerStatus(a)] - rank[offerStatus(b)]);
  }, [appOffers]);
  const msgProblems = useMemo(() => campaignProblems(msg), [msg]);
  const chosenOffer = appOffers.find((o) => o.id === msg.offerId) ?? null;
  const setMessage = (p: Partial<CampaignDraft>) => { setMsg((m) => ({ ...m, ...p })); setConfirming(false); };

  const chooseOffer = (id: string, fill: boolean) => {
    const offer = appOffers.find((o) => o.id === id);
    if (!offer) { setMessage({ target: 'offer', offerId: '' }); return; }
    // a new offer suggests its wording only while the words are still empty (what was typed is never overwritten)
    const words = fill && !msg.title.trim() && !msg.body.trim() ? suggestedCampaign(offer.name, offerHeadline(offer)) : null;
    setMessage({ target: 'offer', offerId: id, ...(words ?? {}) });
  };
  const randomOffer = () => {
    const one = pickRandom(running);
    if (!one) { setMessage({ target: 'offer', offerId: '' }); return; }
    // the dice also writes the words (replacing suggested ones, never a message the owner typed himself)
    const typed = msg.title.trim() !== '' && msg.body.trim() !== '' && !(chosenOffer && msg.title === suggestedCampaign(chosenOffer.name, offerHeadline(chosenOffer)).title && msg.body === suggestedCampaign(chosenOffer.name, offerHeadline(chosenOffer)).body);
    setMessage({ target: 'offer', offerId: one.id, ...(typed ? null : suggestedCampaign(one.name, offerHeadline(one))) });
  };
  const doSend = () => {
    send.mutate(msg, { onSuccess: () => { setMsg(emptyCampaign()); setConfirming(false); } });
  };

  return (
    <div className="space-y-5" data-testid="notifications-control">
      <div className="flex items-center gap-2">
        <Bell size={18} className="text-indigo-600" />
        <h2 className="text-base font-bold text-gray-800">الإشعارات</h2>
      </div>

      {(missing || denied) && (
        <div className="bg-amber-50 rounded-2xl border border-amber-200 p-4 flex gap-3" role="alert" data-testid="notifications-missing">
          <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
          <p className="text-sm text-amber-800 leading-relaxed">
            {denied ? 'مفيش عندك صلاحية «التحكم في التطبيق»، فمش هتقدر تعدّل الإشعارات.'
              : 'قاعدة البيانات لسه ما اتحدّثتش للإشعارات (ملف push-control). اطلب من المسؤول يطبّقه، وبعدها الصفحة دي بتشتغل.'}
          </p>
        </div>
      )}

      {!missing && !denied && (
        <>
          <Card title="الإشعارات التلقائية" hint="بتتبعت لوحدها للعملاء اللي وافقوا على الإشعارات في التطبيق. غيّر التوقيت واضغط حفظ، والسيرفر بيشتغل بيه من أول ما تحفظ." testId="notifications-auto">
            {settings.isLoading ? <Loader2 className="animate-spin text-gray-400" size={18} /> : (
              <div className="space-y-3">
                <Row title="إشعارات العروض" hint="لما عرض يتشغّل: «فيه عرض مهم…»، وبعدها تكرار لحد ما العرض يخلص أو المدة تعدّي" checked={draft.offers_enabled} onChange={(offers_enabled) => patch({ offers_enabled })} testId="auto-offers">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <NumberBox label="أول إشعار بعد" value={draft.offers_first_minutes} onChange={(offers_first_minutes) => patch({ offers_first_minutes })} min={1} max={1440} unit="دقيقة من تشغيل العرض" testId="offers-first" />
                    <NumberBox label="وبعده كل" value={draft.offers_repeat_hours} onChange={(offers_repeat_hours) => patch({ offers_repeat_hours })} min={1} max={72} unit="ساعة" testId="offers-repeat" />
                    <NumberBox label="لمدة" value={draft.offers_days} onChange={(offers_days) => patch({ offers_days })} min={1} max={14} unit="يوم" testId="offers-days" />
                  </div>
                </Row>
                <p className="text-[11px] text-indigo-700 bg-indigo-50 rounded-lg px-3 py-2 leading-relaxed" data-testid="offers-summary">{offerScheduleText(draft)}</p>

                <Row title="الجديد كل يوم" hint="«وصل حديثًا»: إشعار واحد في اليوم بالكتب الجديدة، في الساعة اللي تختارها (بتوقيت القاهرة)" checked={draft.daily_enabled} onChange={(daily_enabled) => patch({ daily_enabled })} testId="auto-daily">
                  <Field label="الساعة" hint={`هيوصل الساعة ${hourText(draft.daily_hour)} بتوقيت القاهرة`}>
                    <select value={draft.daily_hour} onChange={(e) => patch({ daily_hour: Number(e.target.value) })} aria-label="ساعة الإشعار اليومي" data-testid="daily-hour" className={`${field} max-w-[180px]`}>
                      {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourText(h)}</option>)}
                    </select>
                  </Field>
                </Row>

                <Row title="تذكير السلة على الهاتف" hint="لما العميل يسيب كتب في السلة: إشعار في كل مرحلة، من آخر مرة عدّل فيها السلة (التطبيق بياخد التوقيت لما يتفتح)" checked={draft.cart_enabled} onChange={(cart_enabled) => patch({ cart_enabled })} testId="auto-cart">
                  <div className="space-y-2">
                    {draft.cart_minutes.map((m, i) => (
                      <div key={i} className="flex items-center gap-2" data-testid="cart-stage">
                        <span className="text-xs font-semibold text-gray-500 w-14">المرحلة {i + 1}</span>
                        <input
                          type="number" inputMode="numeric" min={1} max={10080} value={Number.isFinite(m) ? m : ''} aria-label={`المرحلة ${i + 1} بالدقايق`} data-testid={`cart-stage-${i}`}
                          onChange={(e) => setStage(i, e.target.value === '' ? NaN : Math.trunc(Number(e.target.value)))}
                          className={`${field} max-w-[110px]`}
                        />
                        <span className="text-xs text-gray-500">دقيقة{Number.isFinite(m) && m > 0 ? ` = ${minutesText(m)}` : ''}</span>
                        {draft.cart_minutes.length > 1 && (
                          <button type="button" onClick={() => patch({ cart_minutes: draft.cart_minutes.filter((_, j) => j !== i) })} aria-label={`شيل المرحلة ${i + 1}`} className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50"><X size={14} /></button>
                        )}
                      </div>
                    ))}
                    {draft.cart_minutes.length < CART_STAGES_MAX && (
                      <button
                        type="button"
                        onClick={() => patch({ cart_minutes: [...draft.cart_minutes, Math.min(10080, (draft.cart_minutes[draft.cart_minutes.length - 1] ?? 0) * 2 || 60)] })}
                        data-testid="cart-stage-add"
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50"
                      >
                        <Plus size={13} /> مرحلة جديدة
                      </button>
                    )}
                    <p className="text-[11px] text-gray-400 leading-relaxed">كل مرحلة لازم تيجي بعد اللي قبلها. تذكير السلة بالإيميل ليه إعداداته في «إدارة الكوبونات والخصم ← تذكير السلة».</p>
                  </div>
                </Row>

                {problems.length > 0 && (
                  <ul className="list-disc pr-5 text-xs text-amber-700 space-y-0.5" role="alert" data-testid="notifications-problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button" onClick={() => save.mutate(draft)} disabled={!dirty || problems.length > 0 || save.isPending} data-testid="notifications-save"
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-500 disabled:opacity-40"
                  >
                    {save.isPending ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} حفظ التوقيتات
                  </button>
                  <button type="button" onClick={() => saved && setDraft(saved)} disabled={!dirty || save.isPending} className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-40">
                    <Undo2 size={14} /> تراجع
                  </button>
                </div>
              </div>
            )}
          </Card>

          <Card title="إرسال إشعار" hint="اكتب إشعار بنفسك واختار هو عن أنهي عرض (أو من غير وجهة)، وابعته دلوقتي أو في وقت تحدده. بيروح لكل العملاء اللي وافقوا على الإشعارات الترويجية." testId="notifications-send">
            <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
              <div className="space-y-4">
                <Field label="العنوان" hint={`لحد ${TITLE_MAX} حرف`}>
                  <input value={msg.title} maxLength={TITLE_MAX} placeholder="مثلًا: عرض مهم 🎁" data-testid="campaign-title" onChange={(e) => setMessage({ title: e.target.value })} className={field} />
                </Field>
                <Field label="النص" hint={`لحد ${BODY_MAX} حرف (${msg.body.length}/${BODY_MAX})`}>
                  <textarea rows={3} value={msg.body} maxLength={BODY_MAX} data-testid="campaign-body" onChange={(e) => setMessage({ body: e.target.value })} className={`${field} resize-y`} />
                </Field>
                <Field label="الإشعار عن إيه">
                  <Segmented<'none' | 'offer'> label="وجهة الإشعار" value={msg.target} options={[{ key: 'none', label: 'من غير وجهة (يفتح التطبيق)' }, { key: 'offer', label: 'عن عرض' }]} onChange={(target) => setMessage({ target, ...(target === 'none' ? { offerId: '' } : null) })} />
                </Field>
                {msg.target === 'offer' && (
                  <div className="space-y-2" data-testid="campaign-offer-box">
                    <div className="flex flex-wrap items-end gap-2">
                      <Field label="العرض" className="flex-1 min-w-[220px]" hint="لما العميل يدوس على الإشعار بيشوف كتب العرض ده في التطبيق">
                        <select value={msg.offerId} onChange={(e) => chooseOffer(e.target.value, true)} aria-label="العرض" data-testid="campaign-offer" className={field}>
                          <option value="">— اختار العرض —</option>
                          {sortedOffers.map((o) => <option key={o.id} value={o.id}>{o.name} — {OFFER_STATUS_LABELS[offerStatus(o)]}</option>)}
                        </select>
                      </Field>
                      <button
                        type="button" onClick={randomOffer} disabled={running.length === 0} data-testid="campaign-random"
                        className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-40 shrink-0"
                        title={running.length === 0 ? 'مفيش عروض جارية دلوقتي' : 'يختار عرض جاري عشوائي ويكتب كلامه'}
                      >
                        <Dices size={15} /> اختيار عشوائي
                      </button>
                    </div>
                    {offers.isSuccess && running.length === 0 && <p className="text-[11px] text-amber-700">مفيش عرض جاري للتطبيق دلوقتي (الموقف أو القادم أو المنتهي بيظهر في القايمة بس).</p>}
                    {chosenOffer && offerStatus(chosenOffer) !== 'running' && <p className="text-[11px] text-amber-700" data-testid="campaign-offer-not-running">العرض ده مش جاري دلوقتي ({OFFER_STATUS_LABELS[offerStatus(chosenOffer)]}). الإشعار هيفتح له كتب من غير خصم شغّال.</p>}
                  </div>
                )}
                <Field label="وقت الإرسال">
                  <div className="flex flex-wrap items-center gap-2">
                    <Segmented<'now' | 'later'> label="وقت الإرسال" value={msg.when} options={[{ key: 'now', label: 'دلوقتي' }, { key: 'later', label: 'في وقت محدد' }]} onChange={(w) => setMessage({ when: w, ...(w === 'later' && !msg.at ? { at: toLocalInput(new Date(Date.now() + 3_600_000)) } : null) })} />
                    {msg.when === 'later' && (
                      <input type="datetime-local" value={msg.at} aria-label="وقت الإرسال" data-testid="campaign-at" onChange={(e) => setMessage({ at: e.target.value })} className={`${field} max-w-[220px]`} />
                    )}
                  </div>
                </Field>
                {msgProblems.length > 0 && (msg.title || msg.body || msg.target === 'offer') && (
                  <ul className="list-disc pr-5 text-xs text-amber-700 space-y-0.5" role="alert" data-testid="campaign-problems">{msgProblems.map((p) => <li key={p}>{p}</li>)}</ul>
                )}
                <div className="flex items-center gap-2">
                  {!confirming ? (
                    <button type="button" onClick={() => setConfirming(true)} disabled={msgProblems.length > 0 || send.isPending} data-testid="campaign-send"
                      className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-500 disabled:opacity-40">
                      <Send size={14} /> إرسال
                    </button>
                  ) : (
                    <>
                      <button type="button" onClick={doSend} disabled={send.isPending} data-testid="campaign-confirm"
                        className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-500 disabled:opacity-40">
                        {send.isPending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                        تأكيد: {msg.when === 'now' ? 'ابعت لكل العملاء دلوقتي' : 'جدولة لكل العملاء'}
                      </button>
                      <button type="button" onClick={() => setConfirming(false)} className="px-3 py-2 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50">رجوع</button>
                    </>
                  )}
                </div>
              </div>

              {/* the notification as it will look on the phone */}
              <div className="rounded-2xl bg-gray-900 p-4 self-start" aria-label="شكل الإشعار" data-testid="campaign-preview">
                <div className="rounded-2xl bg-white/95 p-3 shadow-lg">
                  <div className="flex items-center gap-2 text-[10px] text-gray-500 mb-1"><Bell size={11} /> دار الفتح · دلوقتي</div>
                  <div className="text-sm font-bold text-gray-900 break-words">{msg.title || 'عنوان الإشعار'}</div>
                  <div className="text-xs text-gray-600 mt-0.5 break-words leading-relaxed">{msg.body || 'نص الإشعار بيظهر هنا'}</div>
                </div>
              </div>
            </div>
          </Card>

          <Card title="آخر الإشعارات اللي بعتّها" hint="كل واحد وكام عميل وصله، وكام مستني. اللي لسه مستني (المجدول) تقدر تلغيه." testId="notifications-history">
            {campaigns.isLoading ? <Loader2 className="animate-spin text-gray-400" size={18} /> : (campaigns.data ?? []).length === 0 ? (
              <p className="text-xs text-gray-400" data-testid="campaign-none">لسه مبعتّش إشعار من هنا.</p>
            ) : (
              <ul className="divide-y divide-gray-100" data-testid="campaign-list">
                {(campaigns.data ?? []).map((c: CampaignRow) => (
                  <li key={c.id} className="py-3 flex items-start justify-between gap-3" data-testid="campaign-row">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-gray-800 truncate">{c.title}</div>
                      <div className="text-xs text-gray-500 line-clamp-2">{c.body}</div>
                      <div className="text-[11px] text-gray-400 mt-1">
                        {c.offer_name ? `عن «${c.offer_name}» · ` : c.book_title ? `عن «${c.book_title}» · ` : ''}{c.waiting > 0 ? `هيتبعت ${when(c.send_at)}` : when(c.send_at)}
                      </div>
                    </div>
                    <div className="shrink-0 text-left space-y-1">
                      <div className="flex gap-1.5 flex-wrap justify-end text-[10px] font-bold">
                        <span className="px-2 py-0.5 rounded-full bg-green-100 text-green-700">وصل {c.sent}</span>
                        {c.waiting > 0 && <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">مستني {c.waiting}</span>}
                        {c.failed > 0 && <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700">فشل {c.failed}</span>}
                        {c.skipped > 0 && <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">اتلغى {c.skipped}</span>}
                      </div>
                      {c.waiting > 0 && (
                        <button type="button" onClick={() => cancel.mutate(c.id)} disabled={cancel.isPending} data-testid="campaign-cancel"
                          className="flex items-center gap-1 text-[11px] font-semibold text-red-600 hover:underline disabled:opacity-40 mr-auto">
                          <Trash2 size={12} /> إلغاء اللي مستني
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

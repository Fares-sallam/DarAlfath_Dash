import { useMemo, useState } from 'react';
import { AlertCircle, Copy, Edit, Gift, Loader2, Percent, Banknote, Plus, Trash2, Globe2, Monitor, Smartphone, CalendarClock } from 'lucide-react';
import { Switch } from '@/components/ads/CategoryBarSection';
import OfferEditor from '@/components/discounts/OfferEditor';
import { useCountry } from '@/contexts/CountryContext';
import { useDeleteOffer, useDiscountOffers, useSaveOffer, useToggleOffer } from '@/hooks/useDiscountOffers';
import {
  duplicateForm, emptyOfferForm, formFromOffer, isMissingOffersSetup, OFFER_CHANNEL_LABELS, OFFER_STATUS_LABELS, OFFER_STATUSES,
  offerHeadline, offerStatus, targetsSummary, type DiscountOffer, type OfferChannel, type OfferForm, type OfferKind, type OfferStatus,
} from '@/lib/discountOffers';

const statusCls: Record<OfferStatus, { badge: string; card: string; num: string }> = {
  running: { badge: 'bg-green-100 text-green-700', card: 'bg-green-50', num: 'text-green-600' },
  upcoming: { badge: 'bg-amber-100 text-amber-700', card: 'bg-amber-50', num: 'text-amber-600' },
  ended: { badge: 'bg-red-100 text-red-500', card: 'bg-red-50', num: 'text-red-500' },
  off: { badge: 'bg-gray-100 text-gray-500', card: 'bg-gray-50', num: 'text-gray-500' },
};

const kindIcon: Record<OfferKind, React.ReactNode> = {
  percent: <Percent size={16} className="text-blue-600" />,
  amount: <Banknote size={16} className="text-amber-600" />,
  buy_get: <Gift size={16} className="text-purple-600" />,
};

const channelIcon: Record<OfferChannel, React.ReactNode> = {
  all: <Globe2 size={12} />,
  web: <Monitor size={12} />,
  app: <Smartphone size={12} />,
};

const channelBadge: Record<OfferChannel, string> = {
  all: 'bg-gray-100 text-gray-600',
  web: 'bg-blue-50 text-blue-700',
  app: 'bg-purple-50 text-purple-700',
};

const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString('ar-EG', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** «الخصومات والعروض»: discounts on books, series, categories or whole sections, for a period; and «buy N get M free». */
export default function DiscountOffersTab() {
  const { selectedCountry, currencySymbol } = useCountry();
  const { data: offers = [], isLoading, error } = useDiscountOffers();
  const save = useSaveOffer();
  const toggle = useToggleOffer();
  const remove = useDeleteOffer();

  const [editing, setEditing] = useState<OfferForm | null>(null);
  const [status, setStatus] = useState<OfferStatus | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const withStatus = useMemo(() => offers.map((o) => ({ o, st: offerStatus(o, new Date()) })), [offers]);
  const counts = useMemo(() => {
    const c: Record<OfferStatus, number> = { running: 0, upcoming: 0, ended: 0, off: 0 };
    for (const { st } of withStatus) c[st] += 1;
    return c;
  }, [withStatus]);
  const shown = withStatus.filter(({ st }) => !status || st === status);

  const openAdd = () => setEditing(emptyOfferForm(new Date(), selectedCountry?.id ?? ''));
  const missing = !!error && isMissingOffersSetup(error.message);

  const saveForm = async (form: OfferForm) => {
    try {
      await save.mutateAsync(form);
      setEditing(null);
    } catch {
      /* the hook already told the owner why; the editor stays open with everything typed */
    }
  };

  return (
    <div data-testid="offers-tab">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-5">
        <div>
          <h2 className="section-title">الخصومات والعروض</h2>
          <p className="section-subtitle">
            خصم بنسبة أو بمبلغ على كتب بعينها أو سلسلة أو تصنيف أو قسم كامل لمدة محددة، وعروض «اشتري واحصل مجانًا». الخصم بيظهر على كارت الكتاب في الموقع.
          </p>
        </div>
        <button type="button" onClick={openAdd} data-testid="offers-add" disabled={missing} className="btn-primary flex items-center gap-2 self-start">
          <Plus size={16} />
          إضافة خصم / عرض
        </button>
      </div>

      {missing && (
        <div className="flex items-start gap-3 rounded-2xl bg-amber-50 text-amber-800 p-4 mb-5" data-testid="offers-setup-missing">
          <AlertCircle size={18} className="mt-0.5 flex-shrink-0" />
          <div className="text-sm">
            <p className="font-bold">جداول الخصومات لسه ما اتفعّلتش على قاعدة البيانات</p>
            <p className="mt-1">التحديث الخاص بيها (ملف 20261224_discount_offers.sql) بيتطبّق مرة واحدة، وبعدها الصفحة دي بتشتغل.</p>
          </div>
        </div>
      )}
      {error && !missing && (
        <div className="flex items-center gap-2 rounded-2xl bg-red-50 text-red-600 p-4 mb-5 text-sm" data-testid="offers-error">
          <AlertCircle size={16} /> تعذّر تحميل الخصومات: {error.message}
        </div>
      )}

      {!error && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-5">
          {OFFER_STATUSES.map((st) => {
            const on = status === st;
            return (
              <button
                key={st}
                type="button"
                aria-pressed={on}
                data-testid={`offers-card-${st}`}
                onClick={() => setStatus(status === st ? null : st)}
                className={`${statusCls[st].card} rounded-2xl p-4 text-center transition-all hover:shadow-md ${on ? 'ring-2 ring-blue-400' : ''}`}
              >
                {isLoading ? (
                  <div className="h-8 bg-white/60 rounded-lg animate-pulse mx-auto w-12 mb-1" />
                ) : (
                  <p className={`text-2xl font-bold ${statusCls[st].num}`}>{counts[st].toLocaleString()}</p>
                )}
                <p className="text-xs text-gray-500 mt-1">{OFFER_STATUS_LABELS[st]}</p>
              </button>
            );
          })}
        </div>
      )}

      {isLoading && (
        <div className="flex items-center justify-center py-16 gap-3 text-gray-400">
          <Loader2 size={24} className="animate-spin" />
          <span>جارٍ تحميل الخصومات...</span>
        </div>
      )}

      {!isLoading && !error && offers.length === 0 && (
        <div className="bg-white rounded-2xl p-10 text-center text-gray-500" data-testid="offers-empty">
          <Gift size={30} className="mx-auto mb-3 text-gray-300" />
          <p className="font-semibold text-gray-700">مفيش خصومات أو عروض لسه</p>
          <p className="text-sm mt-1">اضغط «إضافة خصم / عرض» واختار الكتب أو القسم والنسبة والمدة، وشوف شكله على كروت الكتب قبل ما تحفظه.</p>
        </div>
      )}

      <div className="grid gap-3 xl:grid-cols-2">
        {shown.map(({ o, st }) => (
          <OfferCard
            key={o.id}
            offer={o}
            status={st}
            currency={currencySymbol}
            busy={toggle.isPending && toggle.variables?.id === o.id}
            confirming={confirmDelete === o.id}
            onToggle={(next) => toggle.mutate({ id: o.id, is_active: next })}
            onEdit={() => setEditing(formFromOffer(o))}
            onCopy={() => setEditing(duplicateForm(formFromOffer(o)))}
            onAskDelete={() => setConfirmDelete(o.id)}
            onCancelDelete={() => setConfirmDelete(null)}
            onDelete={() => remove.mutate(o.id, { onSettled: () => setConfirmDelete(null) })}
          />
        ))}
      </div>
      {!isLoading && offers.length > 0 && shown.length === 0 && (
        <p className="text-center text-sm text-gray-400 py-8">لا توجد عروض بهذه الحالة.</p>
      )}

      {editing && (
        <OfferEditor
          initial={editing}
          currency={currencySymbol}
          saving={save.isPending}
          onSave={saveForm}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function OfferCard({
  offer, status, currency, busy, confirming, onToggle, onEdit, onCopy, onAskDelete, onCancelDelete, onDelete,
}: {
  offer: DiscountOffer;
  status: OfferStatus;
  currency: string;
  busy: boolean;
  confirming: boolean;
  onToggle: (next: boolean) => void;
  onEdit: () => void;
  onCopy: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100" data-testid="offer-card" data-status={status}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gray-50 flex items-center justify-center flex-shrink-0">{kindIcon[offer.kind]}</div>
          <div className="min-w-0">
            <h3 className="font-bold text-gray-800 truncate" data-testid="offer-name">{offer.name}</h3>
            <p className="text-sm font-semibold text-indigo-700" data-testid="offer-headline">
              {offerHeadline(offer, currency)}
              {offer.kind === 'buy_get' && offer.same_product_only && <span className="text-xs font-normal text-gray-400"> (على نفس الكتاب)</span>}
            </p>
          </div>
        </div>
        <span data-testid="offer-status" className={`text-xs font-semibold px-2.5 py-1 rounded-full flex-shrink-0 ${statusCls[status].badge}`}>
          {OFFER_STATUS_LABELS[status]}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-gray-500">
        <span data-testid="offer-targets-summary" className="rounded-lg bg-gray-50 px-2 py-1">{targetsSummary(offer.targets)}</span>
        <span data-testid="offer-channel" className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 ${channelBadge[offer.channel]}`}>
          {channelIcon[offer.channel]}
          {OFFER_CHANNEL_LABELS[offer.channel]}
        </span>
        {offer.include_digital && <span className="rounded-lg bg-gray-50 px-2 py-1">يشمل الإلكتروني</span>}
        <span
          data-testid={offer.allow_coupon ? 'offer-coupon-allowed' : 'offer-no-coupon'}
          className={`rounded-lg px-2 py-1 ${offer.allow_coupon ? 'bg-gray-50' : 'bg-red-50 text-red-600 font-semibold'}`}
        >
          {offer.allow_coupon ? 'يسمح بالكوبون' : 'بدون كوبون'}
        </span>
      </div>

      <p className="mt-2 flex items-center gap-1.5 text-xs text-gray-500" data-testid="offer-period">
        <CalendarClock size={13} />
        من {fmtDateTime(offer.starts_at)} {offer.ends_at ? `إلى ${fmtDateTime(offer.ends_at)}` : '— بدون نهاية'}
      </p>

      <div className="mt-3 pt-3 border-t border-gray-50 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Switch checked={offer.is_active} disabled={busy} onChange={onToggle} label={offer.is_active ? 'إيقاف العرض' : 'تشغيل العرض'} />
          <span className="text-xs text-gray-500">{offer.is_active ? 'شغّال' : 'موقوف'}</span>
        </div>
        {confirming ? (
          <div className="flex items-center gap-2" data-testid="offer-delete-confirm">
            <span className="text-xs text-red-500">حذف العرض نهائيًا؟</span>
            <button type="button" onClick={onDelete} data-testid="offer-delete-yes" className="text-xs font-semibold text-white bg-red-500 hover:bg-red-600 rounded-lg px-3 py-1.5">حذف</button>
            <button type="button" onClick={onCancelDelete} className="text-xs font-semibold text-gray-500 hover:bg-gray-100 rounded-lg px-3 py-1.5">إلغاء</button>
          </div>
        ) : (
          <div className="flex items-center gap-1">
            <button type="button" onClick={onEdit} data-testid="offer-edit" title="تعديل" className="p-2 rounded-lg text-gray-500 hover:bg-gray-100"><Edit size={15} /></button>
            <button type="button" onClick={onCopy} data-testid="offer-copy" title="نسخة جديدة منه" className="p-2 rounded-lg text-gray-500 hover:bg-gray-100"><Copy size={15} /></button>
            <button type="button" onClick={onAskDelete} data-testid="offer-delete" title="حذف" className="p-2 rounded-lg text-red-400 hover:bg-red-50"><Trash2 size={15} /></button>
          </div>
        )}
      </div>
    </div>
  );
}

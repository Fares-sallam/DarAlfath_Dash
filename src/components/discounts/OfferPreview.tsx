import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Eye, Loader2 } from 'lucide-react';
import { useOfferPreview, type PreviewArgs } from '@/hooks/useDiscountOffers';
import {
  buyGetExample, fmtNum, isMissingOffersSetup, offerHeadline, previewBooks, type OfferForm,
} from '@/lib/discountOffers';

const MAX_TILES = 12;

/** The draft's arguments for the database, or null while the form cannot be priced yet. */
function previewArgs(f: OfferForm): PreviewArgs | null {
  if (f.productIds.length + f.nodeIds.length === 0) return null;
  const base = { productIds: f.productIds, nodeIds: f.nodeIds, includeDigital: f.includeDigital };
  if (f.kind === 'buy_get') return { ...base, kind: 'buy_get', value: null };
  const v = Number(f.value);
  if (!f.value.trim() || !Number.isFinite(v) || v <= 0) return null;
  if (f.kind === 'percent' && v > 95) return null;
  return { ...base, kind: f.kind, value: v };
}

/**
 * How the unsaved draft would look on the shop: the books it covers, as the cards show them (price now, price with the offer,
 * the percentage badge). The prices come from the database itself (the same arithmetic the shop uses), so what is shown here
 * is what customers get once it is saved. Nothing is written.
 */
export default function OfferPreview({ form, currency }: { form: OfferForm; currency: string }) {
  // a short pause after each keystroke, so typing a number does not ask the database for every digit
  const [debounced, setDebounced] = useState(form);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(form), 250);
    return () => clearTimeout(t);
  }, [form]);

  const args = useMemo(() => previewArgs(debounced), [debounced]);
  const { data: rows, isFetching, error } = useOfferPreview(args);
  const books = useMemo(() => previewBooks(rows ?? []), [rows]);
  const editions = rows?.length ?? 0;
  const changed = books.filter((b) => b.changed).length;
  const cheapest = books.length ? Math.min(...books.map((b) => b.before)) : 0;
  const example = form.kind === 'buy_get' ? buyGetExample(Number(form.buyQty), Number(form.getQty), Number(form.getDiscount), cheapest, currency) : null;
  const headline = offerHeadline(
    { kind: form.kind, value: form.value ? Number(form.value) : 0, buy_qty: Number(form.buyQty), get_qty: Number(form.getQty), get_discount: Number(form.getDiscount) },
    currency,
  );

  return (
    <aside className="rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4" data-testid="offer-preview" aria-label="معاينة العرض">
      <div className="flex items-center gap-2 mb-3">
        <Eye size={16} className="text-indigo-600" />
        <h3 className="text-sm font-bold text-gray-800">معاينة قبل الحفظ</h3>
        {isFetching && <Loader2 size={14} className="animate-spin text-indigo-400" />}
      </div>

      {error ? (
        <p className="flex items-start gap-2 text-sm text-amber-700 bg-amber-50 rounded-xl p-3" data-testid="offer-preview-error">
          <AlertCircle size={16} className="mt-0.5 flex-shrink-0" />
          {isMissingOffersSetup(error.message) ? 'المعاينة هتشتغل بعد تفعيل جداول الخصومات على قاعدة البيانات.' : error.message}
        </p>
      ) : !args ? (
        <p className="text-sm text-gray-500" data-testid="offer-preview-empty">
          اختر الكتب أو الأقسام واكتب قيمة العرض، وهتشوف هنا شكله على كروت الكتب بالأسعار الحقيقية.
        </p>
      ) : (
        <>
          <p className="text-sm text-gray-700 mb-3" data-testid="offer-preview-count">
            <b>{headline}</b> على <b>{books.length}</b> {books.length === 1 ? 'كتاب' : 'كتب'}
            {editions > books.length ? ` (${editions} نسخة)` : ''}
            {form.kind !== 'buy_get' && books.length > 0 && changed < books.length && (
              <span className="text-amber-700"> — {books.length - changed} منهم سعرهم الحالي أقل أو يساوي سعر العرض فلن يتغيّر.</span>
            )}
          </p>

          {example && (
            <p className="text-sm text-indigo-800 bg-white rounded-xl border border-indigo-100 px-3 py-2 mb-3" data-testid="offer-preview-example">
              {example.text}
            </p>
          )}

          {books.length === 0 && !isFetching ? (
            <p className="text-sm text-gray-500">الاختيار ده مفيهوش كتب ظاهرة للبيع حاليًا.</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {books.slice(0, MAX_TILES).map((b) => (
                <div key={b.product_id} data-testid="offer-preview-tile" className="rounded-xl bg-white border border-gray-100 overflow-hidden shadow-sm">
                  <div className="relative aspect-[3/4] bg-gray-100">
                    {b.cover_url && <img src={b.cover_url} alt="" className="w-full h-full object-cover" loading="lazy" />}
                    {form.kind !== 'buy_get' && b.changed && b.percentOff > 0 && (
                      <span data-testid="offer-preview-badge" className="absolute top-2 right-2 rounded-lg bg-red-500 text-white text-xs font-bold px-2 py-0.5">
                        -{b.percentOff}٪
                      </span>
                    )}
                    {form.kind === 'buy_get' && (
                      <span className="absolute bottom-2 inset-x-2 rounded-lg bg-indigo-600/95 text-white text-[11px] font-bold px-2 py-1 text-center">
                        {headline}
                      </span>
                    )}
                  </div>
                  <div className="p-2">
                    <p className="text-xs font-semibold text-gray-800 line-clamp-2 min-h-[2rem]">{b.title}</p>
                    <p className="mt-1 flex items-baseline gap-1.5 flex-wrap">
                      <span className="text-sm font-bold text-gray-900" data-testid="offer-preview-after">{fmtNum(b.after)} {currency}</span>
                      {b.changed && form.kind !== 'buy_get' && (
                        <span className="text-xs text-gray-400 line-through" data-testid="offer-preview-before">{fmtNum(b.before)}</span>
                      )}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
          {books.length > MAX_TILES && <p className="text-xs text-gray-400 mt-2">و{books.length - MAX_TILES} كتاب كمان بنفس العرض.</p>}
        </>
      )}
    </aside>
  );
}

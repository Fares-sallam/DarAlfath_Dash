import { useMemo, useState } from 'react';
import { AlertCircle, Check, Loader2, X } from 'lucide-react';
import { useReplaceShippingTiers, type ShippingRate } from '@/hooks/useShipping';
import { TIER_STEP, buildTiers, coverageIssues, fromLabel, rangeLabel, roundKg, type TierDraft } from '@/lib/shippingTiers';

interface Props {
  governorate: string;
  companyId: string;
  companyName: string;
  /** every tier of the governorate, lightest first */
  tiers: ShippingRate[];
  /** the store-wide flat price that is charged where no tier covers a weight */
  flatRate: number;
  onClose: () => void;
}

const inputCls = 'w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-sm outline-none focus:border-blue-400';

const asDraft = (t: ShippingRate): TierDraft => ({
  to: t.weight_to_kg == null ? '' : String(roundKg(Number(t.weight_to_kg))),
  price: String(Number(t.price)),
});

/**
 * Edits ALL the weight tiers of one governorate in one go, from the button on the governorate's row: where each tier ends and
 * its price. Where a tier starts follows from the one before it (as in «إضافة أسعار»), so the tiers can never overlap or leave
 * a gap. Saved in one transaction: the governorate's tiers are swapped for the edited ladder (see replace_shipping_rate_tiers).
 */
export default function GovernorateTiersEditor({ governorate, companyId, companyName, tiers, flatRate, onClose }: Props) {
  const save = useReplaceShippingTiers();
  const firstFrom = roundKg(Number(tiers[0]?.weight_from_kg ?? 0));
  const original = useMemo(() => tiers.map(asDraft), [tiers]);
  const [rows, setRows] = useState<TierDraft[]>(original);
  const [attempted, setAttempted] = useState(false);

  const build = useMemo(
    () => buildTiers(firstFrom, rows),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [firstFrom, JSON.stringify(rows)],
  );

  const changed =
    build.ok &&
    (build.rows.length !== tiers.length ||
      build.rows.some((r, i) => {
        const t = tiers[i];
        return roundKg(r.from) !== roundKg(Number(t.weight_from_kg)) ||
          (r.to === null ? t.weight_to_kg !== null : t.weight_to_kg === null || roundKg(r.to) !== roundKg(Number(t.weight_to_kg))) ||
          r.price !== Number(t.price);
      }));
  // stored starts that are not «the end of the tier before + a thousandth» get straightened when saved
  const startsStraightened = build.ok && build.rows.some((r, i) => roundKg(r.from) !== roundKg(Number(tiers[i]?.weight_from_kg)) && rows[i - 1]?.to === original[i - 1]?.to);

  const startLabel = (i: number): string => {
    if (i === 0) return fromLabel(firstFrom);
    const prevTo = rows[i - 1].to.trim() === '' ? NaN : Number(rows[i - 1].to);
    return Number.isFinite(prevTo) ? fromLabel(roundKg(prevTo + TIER_STEP)) : '—';
  };

  const issues = useMemo(() => {
    if (!build.ok) return [];
    const list = coverageIssues(
      build.rows.map((r) => ({ governorate, weight_from_kg: r.from, weight_to_kg: r.to, is_active: true })),
      [governorate],
    );
    return list.get(governorate) ?? [];
  }, [build, governorate]);

  const update = (i: number, patch: Partial<TierDraft>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const submit = async () => {
    setAttempted(true);
    if (!build.ok || !changed) return;
    await save.mutateAsync({
      shipping_company_id: companyId,
      governorates: [governorate],
      tiers: build.rows,
      mode: 'replace',
      successMessage: `تم تعديل أسعار ${governorate}`,
    });
    onClose();
  };

  return (
    <div className="bg-blue-50/40 border-y border-blue-100 p-5" dir="rtl" data-testid="gov-editor">
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-bold text-gray-800">تعديل كل شرائح {governorate} — {companyName}</h3>
        <button type="button" onClick={onClose} className="p-1.5 rounded-xl hover:bg-white text-gray-400" aria-label="إغلاق التعديل">
          <X size={18} />
        </button>
      </div>

      <div className="space-y-3">
        {rows.map((r, i) => {
          const err = attempted ? build.errors[i] : null;
          const isLast = i === rows.length - 1;
          return (
            <div key={i} data-testid="gov-edit-tier">
              <div className="grid grid-cols-[1fr_1fr_1fr] gap-2 items-end">
                <div>
                  <span className="block text-[10px] text-gray-500 mb-1">من (كجم)</span>
                  <div className="px-3 py-2 rounded-xl bg-gray-50 border border-gray-100 text-sm text-gray-500" data-testid="gov-edit-from">{startLabel(i)}</div>
                </div>
                <div>
                  <span className="block text-[10px] text-gray-500 mb-1">إلى (كجم)</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={r.to}
                    onChange={(e) => update(i, { to: e.target.value })}
                    placeholder={isLast ? 'بدون حد' : ''}
                    className={inputCls}
                    aria-label={`الشريحة ${i + 1}: إلى (كجم)`}
                  />
                </div>
                <div>
                  <span className="block text-[10px] text-gray-500 mb-1">السعر (ج.م)</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={r.price}
                    onChange={(e) => update(i, { price: e.target.value })}
                    className={inputCls}
                    aria-label={`الشريحة ${i + 1}: السعر (ج.م)`}
                  />
                </div>
              </div>
              {err && <p className="text-[11px] text-red-600 mt-1">{err}</p>}
            </div>
          );
        })}
      </div>
      <p className="text-[10px] text-gray-400 mt-2">
        كل شريحة بتبدأ من حيث انتهت اللي قبلها. اترك «إلى» فاضي في آخر شريحة لتغطية كل الأوزان الأثقل.
      </p>

      {build.ok && (
        <div className="bg-white border border-gray-100 rounded-xl p-3 mt-3" data-testid="gov-edit-preview">
          <p className="text-xs font-semibold text-gray-600 mb-2">بعد الحفظ</p>
          <ul className="space-y-1">
            {build.rows.map((r, i) => (
              <li key={i} className="flex items-center justify-between text-sm">
                <span className="text-gray-600">{rangeLabel(r.from, r.to)}</span>
                <span className="font-bold text-gray-800">{r.price} ج.م</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {issues.length > 0 && (
        <div className="flex items-start gap-2 mt-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900" data-testid="gov-edit-issues">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span>{issues.join('، ')}. الأوزان دي هتتحسب بالسعر الثابت العام ({flatRate} ج.م).</span>
        </div>
      )}
      {startsStraightened && (
        <p className="text-[11px] text-gray-500 mt-2">بعض بدايات الشرائح المحفوظة مش متصلة بنهاية اللي قبلها، فهتتظبط عند الحفظ.</p>
      )}

      <div className="flex items-center gap-3 mt-4">
        <button
          type="button"
          onClick={submit}
          disabled={save.isPending || (build.ok && !changed)}
          className="btn-primary text-sm flex items-center gap-1.5 disabled:opacity-50"
          data-testid="gov-edit-save"
        >
          {save.isPending ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
          حفظ التعديل
        </button>
        <button type="button" onClick={onClose} className="btn-secondary text-sm">إلغاء</button>
        {build.ok && !changed && <span className="text-[11px] text-gray-400">مفيش تغيير</span>}
      </div>
    </div>
  );
}

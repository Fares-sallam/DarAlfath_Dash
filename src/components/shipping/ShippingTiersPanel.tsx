import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, Loader2, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { EGYPT_GOVERNORATES, useReplaceShippingTiers, type ShippingRate } from '@/hooks/useShipping';
import { MAX_TIERS, buildTiers, priceForWeight, rangeLabel, roundKg, type TierDraft } from '@/lib/shippingTiers';

interface Props {
  companyId: string;
  companyName: string;
  /** every current row of this company, to say what a replace would remove */
  existingRates: ShippingRate[];
  /** the store-wide flat price that is charged where no tier covers a weight */
  flatRate: number;
  onClose: () => void;
}

type Row = TierDraft & { id: number };

let nextId = 1;
const newRow = (to = '', price = ''): Row => ({ id: nextId++, to, price });

const inputCls = 'w-full px-3 py-2 rounded-xl border border-gray-200 bg-white text-sm outline-none focus:border-blue-400';

/**
 * Adds a whole weight ladder («0 to 10 kg = 135, 10 to 20 kg = 200, ...») for one or many governorates in one go.
 * Only where each tier ends and its price are typed; where a tier starts follows from the one before it, so tiers cannot
 * overlap or leave a gap (see lib/shippingTiers.ts).
 */
export default function ShippingTiersPanel({ companyId, companyName, existingRates, flatRate, onClose }: Props) {
  const save = useReplaceShippingTiers();

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [firstFrom, setFirstFrom] = useState('0');
  const [rows, setRows] = useState<Row[]>(() => [newRow()]);
  const [mode, setMode] = useState<'replace' | 'append'>('replace');
  const [attempted, setAttempted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [tryKg, setTryKg] = useState('');

  const drafts: TierDraft[] = rows.map(({ to, price }) => ({ to, price }));
  const firstFromNum = firstFrom.trim() === '' ? NaN : Number(firstFrom);
  const build = useMemo(
    () => buildTiers(firstFromNum, drafts),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [firstFrom, JSON.stringify(drafts)],
  );

  // any change after the "are you sure" box appeared asks again
  useEffect(() => setConfirming(false), [selected, firstFrom, rows, mode]);

  const selectedList = EGYPT_GOVERNORATES.filter((g) => selected.has(g));
  const affected = existingRates.filter((r) => selected.has(r.governorate));
  const affectedGovs = new Set(affected.map((r) => r.governorate)).size;
  const hasGovsWithRates = (g: string) => existingRates.some((r) => r.governorate === g);

  const toggle = (g: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(g)) n.delete(g);
      else n.add(g);
      return n;
    });

  const lastRow = rows[rows.length - 1];
  const lastTo = lastRow.to.trim() === '' ? null : Number(lastRow.to);
  const canAddRow = rows.length < MAX_TIERS && lastTo !== null && Number.isFinite(lastTo) && build.errors[rows.length - 1] === null;

  const updateRow = (id: number, patch: Partial<TierDraft>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  // where a row starts, as shown (the chained start without its thousandth)
  const startLabel = (i: number): string => {
    if (i === 0) return '';
    const prev = build.rows[i - 1];
    return prev && prev.to !== null ? String(roundKg(prev.to)) : '…';
  };

  const submit = async () => {
    setAttempted(true);
    if (selected.size === 0) {
      toast.error('اختر محافظة واحدة على الأقل');
      return;
    }
    if (!build.ok) {
      toast.error('راجع الشرائح: فيه خانة ناقصة أو غلط');
      return;
    }
    if (mode === 'replace' && affected.length > 0 && !confirming) {
      setConfirming(true);
      return;
    }
    await save.mutateAsync({ shipping_company_id: companyId, governorates: selectedList, tiers: build.rows, mode });
    onClose();
  };

  const topEnd = build.ok ? build.rows[build.rows.length - 1].to : null;
  const tryNum = tryKg.trim() === '' ? null : Number(tryKg);
  const tryPrice = build.ok && tryNum !== null && Number.isFinite(tryNum) ? priceForWeight(build.rows, tryNum) : undefined;

  return (
    <div className="bg-blue-50/40 border border-blue-100 rounded-2xl p-5 mb-4" dir="rtl" data-testid="tiers-panel">
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-bold text-gray-800">إضافة شرائح وزن — {companyName}</h3>
        <button onClick={onClose} className="p-1.5 rounded-xl hover:bg-white text-gray-400" title="إغلاق">
          <X size={18} />
        </button>
      </div>

      {/* 1 — which governorates */}
      <div className="mb-5">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-2">
          <label className="text-xs font-semibold text-gray-600">
            المحافظات اللي هتاخد الأسعار دي <span className="text-gray-400 font-normal">({selected.size} من {EGYPT_GOVERNORATES.length})</span>
          </label>
          <div className="flex gap-2">
            <button type="button" onClick={() => setSelected(new Set(EGYPT_GOVERNORATES))} className="text-xs font-semibold text-blue-600 hover:underline">
              تحديد الكل
            </button>
            <button type="button" onClick={() => setSelected(new Set())} className="text-xs font-semibold text-gray-500 hover:underline">
              مسح
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5" data-testid="tiers-governorates">
          {EGYPT_GOVERNORATES.map((g) => {
            const on = selected.has(g);
            return (
              <button
                key={g}
                type="button"
                onClick={() => toggle(g)}
                aria-pressed={on}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                  on ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-blue-300'
                }`}
              >
                {g}
                {hasGovsWithRates(g) && <span className={`mr-1 ${on ? 'text-blue-200' : 'text-green-500'}`} title="ليها أسعار حاليًا">●</span>}
              </button>
            );
          })}
        </div>
        <p className="text-[10px] text-gray-400 mt-1.5">النقطة الخضراء = المحافظة ليها أسعار حاليًا. لو كل محافظة بسعر مختلف، كرّر العملية لكل مجموعة.</p>
      </div>

      {/* 2 — the ladder */}
      <div className="mb-4">
        <label className="block text-xs font-semibold text-gray-600 mb-2">شرائح الوزن والسعر</label>

        <div className="space-y-2" data-testid="tiers-rows">
          {rows.map((r, i) => {
            const err = attempted ? build.errors[i] : null;
            const isLast = i === rows.length - 1;
            return (
              <div key={r.id} data-testid="tier-row">
                <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 items-end">
                  <div>
                    {i === 0 ? (
                      <>
                        <span className="block text-[10px] text-gray-500 mb-1">من (كجم)</span>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={firstFrom}
                          onChange={(e) => setFirstFrom(e.target.value)}
                          className={inputCls}
                          aria-label="الشريحة 1: من (كجم)"
                        />
                      </>
                    ) : (
                      <>
                        <span className="block text-[10px] text-gray-500 mb-1">من (كجم)</span>
                        <div className="px-3 py-2 rounded-xl bg-gray-50 border border-gray-100 text-sm text-gray-500" data-testid="tier-from">
                          {startLabel(i)}
                        </div>
                      </>
                    )}
                  </div>
                  <div>
                    <span className="block text-[10px] text-gray-500 mb-1">إلى (كجم)</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={r.to}
                      onChange={(e) => updateRow(r.id, { to: e.target.value })}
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
                      onChange={(e) => updateRow(r.id, { price: e.target.value })}
                      placeholder="135"
                      className={inputCls}
                      aria-label={`الشريحة ${i + 1}: السعر (ج.م)`}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}
                    disabled={rows.length === 1}
                    className="p-2.5 rounded-xl hover:bg-red-50 text-red-500 disabled:opacity-30 disabled:hover:bg-transparent"
                    title="حذف الشريحة"
                    aria-label={`حذف الشريحة ${i + 1}`}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                {err && <p className="text-[11px] text-red-600 mt-1">{err}</p>}
              </div>
            );
          })}
        </div>

        <div className="flex items-center gap-3 flex-wrap mt-3">
          <button
            type="button"
            onClick={() => setRows((rs) => [...rs, newRow()])}
            disabled={!canAddRow}
            className="btn-secondary text-sm flex items-center gap-1.5 disabled:opacity-50"
            data-testid="tier-add"
          >
            <Plus size={14} />
            إضافة شريحة
          </button>
          {!canAddRow && rows.length < MAX_TIERS && (
            <span className="text-[11px] text-gray-400">اكتب نهاية الشريحة الأخيرة وسعرها الأول عشان تضيف اللي بعدها</span>
          )}
        </div>
        <p className="text-[10px] text-gray-400 mt-2">
          كل شريحة بتبدأ من حيث انتهت اللي قبلها. السلة اللي وزنها بالظبط على الحد (مثلًا 10 كجم) بتتحسب بسعر الشريحة اللي بتنتهي عنده. اترك «إلى» فاضي في آخر شريحة لتغطية كل الأوزان الأثقل.
        </p>
      </div>

      {/* 3 — what will be saved */}
      {build.ok && (
        <div className="bg-white border border-gray-100 rounded-xl p-3 mb-4" data-testid="tiers-preview">
          <p className="text-xs font-semibold text-gray-600 mb-2">المعاينة</p>
          <ul className="space-y-1">
            {build.rows.map((r, i) => (
              <li key={i} className="flex items-center justify-between text-sm">
                <span className="text-gray-600">{rangeLabel(r.from, r.to)}</span>
                <span className="font-bold text-gray-800">{r.price} ج.م</span>
              </li>
            ))}
          </ul>
          <div className="flex items-center gap-2 mt-3 pt-3 border-t border-gray-100 text-xs text-gray-500">
            <span>جرّب وزن سلة:</span>
            <input
              type="number"
              min="0"
              step="any"
              value={tryKg}
              onChange={(e) => setTryKg(e.target.value)}
              className="w-24 px-2 py-1 rounded-lg border border-gray-200 text-sm outline-none focus:border-blue-400"
              placeholder="10"
              aria-label="جرّب وزن سلة"
            />
            <span>كجم</span>
            {tryPrice !== undefined && (
              <span className="font-bold text-gray-800" data-testid="tiers-try">
                {tryPrice === null ? `مفيش شريحة (هيتحسب السعر الثابت ${flatRate} ج.م)` : `= ${tryPrice} ج.م`}
              </span>
            )}
          </div>
        </div>
      )}

      {build.ok && topEnd !== null && (
        <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl p-3 mb-4 text-xs" data-testid="tiers-open-end-warning">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span>
            آخر شريحة بتنتهي عند {topEnd} كجم، فأي سلة أثقل هتتحسب بالسعر الثابت العام ({flatRate} ج.م). سيب «إلى» فاضي في آخر شريحة لو عايز تغطي كل الأوزان.
          </span>
        </div>
      )}

      {/* 4 — replace or add next to */}
      <div className="mb-4 space-y-1.5">
        <label className="flex items-start gap-2 text-sm text-gray-700">
          <input type="radio" name="tiers-mode" checked={mode === 'replace'} onChange={() => setMode('replace')} className="mt-1" />
          <span>
            استبدال كل أسعار المحافظات المختارة بالشرائح دي <span className="text-gray-400 text-xs">(الأنسب لما تضبط السلّم كله)</span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm text-gray-700">
          <input type="radio" name="tiers-mode" checked={mode === 'append'} onChange={() => setMode('append')} className="mt-1" />
          <span>
            إضافتها جنب الأسعار الموجودة <span className="text-gray-400 text-xs">(بيترفض لو فيه تداخل في الأوزان)</span>
          </span>
        </label>
      </div>

      {confirming && (
        <div className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-800 rounded-xl p-3 mb-4 text-sm" data-testid="tiers-confirm">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span>
            هيتشال {affected.length} سعر حالي لـ {affectedGovs} محافظة، ويتحط مكانهم {selectedList.length * build.rows.length} سعر جديد. العملاء هيشوفوا الأسعار الجديدة فورًا. اضغط «تأكيد الاستبدال» للمتابعة.
          </span>
        </div>
      )}

      <div className="flex gap-3 pt-1">
        <button type="button" onClick={onClose} className="flex-1 btn-secondary">
          إلغاء
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={save.isPending}
          className="flex-1 btn-primary flex items-center justify-center gap-2 disabled:opacity-60"
          data-testid="tiers-save"
        >
          {save.isPending ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
          {confirming ? 'تأكيد الاستبدال' : `حفظ${selected.size > 0 && build.ok ? ` (${selected.size * build.rows.length} سعر)` : ''}`}
        </button>
      </div>
    </div>
  );
}

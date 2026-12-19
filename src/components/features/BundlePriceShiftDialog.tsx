import { useEffect, useState } from 'react';
import { Layers } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { changeNoun, changeVerb, formatAmount, type BundleShiftRow } from '@/lib/bundlePriceShift';

interface BundlePriceShiftDialogProps {
  bookTitle: string;
  /** The bundle copies that would follow the book's new price. The dialog is open while there are any. */
  rows: BundleShiftRow[];
  currencySymbol: string;
  /** The admin ticked the bundles to move and confirmed. */
  onApply: (chosen: BundleShiftRow[]) => void;
  /** Save the book and leave every bundle's price as it is. */
  onKeep: () => void;
  /** Don't save anything. */
  onCancel: () => void;
}

/**
 * Asked when the selling price of a book that sits inside bundles (مجموعات) is saved. The bundle's «سعر البناء» follows its books
 * by itself, but the price the customer pays is the admin's own number, so he decides per bundle: move it by the same amount as
 * the book (more or less) or leave it as it is.
 */
export default function BundlePriceShiftDialog({ bookTitle, rows, currencySymbol, onApply, onKeep, onCancel }: BundlePriceShiftDialogProps) {
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // Every bundle that can move starts ticked; a new question starts fresh.
  useEffect(() => {
    setPicked(new Set(rows.filter((r) => !r.blocked).map((r) => r.bundleVariantId)));
  }, [rows]);

  const many = rows.length > 1;
  const label = many ? 'المجموعات' : 'المجموعة';
  const chosen = rows.filter((r) => picked.has(r.bundleVariantId) && !r.blocked);
  const anyBlocked = rows.some((r) => r.blocked);

  const toggle = (id: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <AlertDialog open={rows.length > 0} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent dir="rtl" className="max-w-lg text-right" data-testid="bundle-price-shift-dialog">
        <AlertDialogHeader className="text-right sm:text-right">
          <AlertDialogTitle>سعر «{bookTitle}» اتغيّر، والكتاب ده ضمن {many ? 'مجموعات' : 'مجموعة'}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>
                {many
                  ? 'تحب أسعار المجموعات دي تتغيّر بنفس قيمة تغيير الكتاب؟'
                  : 'تحب سعر المجموعة دي يتغيّر بنفس قيمة تغيير الكتاب؟'}
              </p>
              <ul className="space-y-2">
                {rows.map((r) => {
                  const on = picked.has(r.bundleVariantId);
                  const id = `shift-${r.bundleVariantId}`;
                  return (
                    <li
                      key={r.bundleVariantId}
                      data-testid="bundle-shift-row"
                      className={`flex items-start gap-2.5 rounded-lg border p-2.5 ${on ? 'border-amber-300 bg-amber-50/60' : 'border-gray-200'}`}
                    >
                      <Checkbox
                        id={id}
                        checked={on}
                        disabled={r.blocked}
                        onCheckedChange={(v) => toggle(r.bundleVariantId, v === true)}
                        className="mt-1"
                        aria-label={`غيّر سعر ${r.bundleTitle}`}
                      />
                      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <Layers size={14} className="flex-shrink-0 text-amber-600" />
                          <span className="font-semibold text-gray-800" data-testid="bundle-shift-title">{r.bundleTitle}</span>
                          {r.copyName && <span className="text-xs text-gray-500">({r.copyName})</span>}
                          {!r.bundleActive && (
                            <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-500">مخفية</span>
                          )}
                        </span>
                        {r.blocked ? (
                          <span className="mt-0.5 block text-xs text-red-600">
                            مش هينفع: السعر هيبقى {formatAmount(r.to)} {currencySymbol}. غيّر سعرها بإيدك من المجموعة نفسها.
                          </span>
                        ) : (
                          <span className="mt-0.5 block text-xs text-gray-600" data-testid="bundle-shift-change">
                            سعرها {changeVerb(r.delta)} {currencySymbol} (من {formatAmount(r.from)} لـ {formatAmount(r.to)})
                          </span>
                        )}
                        {(r.causes.length > 1 || r.causes.some((c) => c.quantity > 1)) && (
                          <span className="mt-0.5 block text-[11px] text-gray-400">
                            {r.causes
                              .map(
                                (c) =>
                                  `«${c.bookTitle}»${c.variantName ? ` (${c.variantName})` : ''}: ${changeNoun(c.change)}${c.quantity > 1 ? ` × ${formatAmount(c.quantity)}` : ''}`,
                              )
                              .join(' + ')}
                          </span>
                        )}
                      </label>
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs text-gray-500">
                لو سبت سعر {label} زي ما هو، نسبة الخصم الظاهرة عليها هتتغيّر، لأن سعر بنائها (الكتب كل واحد لوحده) بيتحرك مع سعر الكتاب.
                {anyBlocked ? ' والمجموعة اللي مش هتتغيّر هتفضل بسعرها الحالي.' : ''}
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="space-y-2">
          <AlertDialogAction
            data-testid="bundle-shift-apply"
            disabled={chosen.length === 0}
            onClick={() => onApply(chosen)}
            className="h-auto w-full bg-amber-600 px-4 py-3 text-white hover:bg-amber-700"
          >
            {chosen.length === 0
              ? `اختار ${label} اللي هتتغيّر`
              : many
                ? `غيّر ${chosen.length === rows.length ? 'أسعار المجموعات' : `سعر ${chosen.length === 1 ? 'مجموعة' : 'المجموعات المختارة'}`} كمان`
                : 'غيّر سعر المجموعة كمان'}
          </AlertDialogAction>
          <AlertDialogAction
            data-testid="bundle-shift-keep"
            onClick={onKeep}
            className="h-auto w-full border border-gray-200 bg-white px-4 py-3 text-gray-800 hover:bg-gray-50"
          >
            {many ? 'سيب أسعار المجموعات زي ما هي' : 'سيب سعر المجموعة زي ما هو'}
          </AlertDialogAction>
        </div>

        <AlertDialogFooter className="sm:justify-start">
          <AlertDialogCancel data-testid="bundle-shift-cancel" className="mt-0 w-full" onClick={onCancel}>
            رجوع من غير حفظ
          </AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

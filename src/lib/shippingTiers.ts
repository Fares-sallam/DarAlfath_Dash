// Weight tiers for shipping prices, entered as a ladder: «0 to 10 kg = 135, 10 to 20 kg = 200, ...».
//
// How a price is picked (the same query runs in create-storefront-order, initiate-paymob-payment, the website's checkout
// and the app's cart): the active rows of the customer's governorate with  from <= cart weight  and  (to is empty or
// to >= cart weight), the row with the HIGHEST `from` wins. Both ends are inclusive, so two tiers that touch (to = 10 and
// from = 10) would both match a 10 kg cart and the upper one would win.
//
// To keep «exactly 10 kg» in the tier that ENDS at 10 (the way the first rows were seeded: 0 to 20, then 20.001 and up),
// a tier that follows another starts a thousandth of a kilo above where the previous one ends. The admin only types where
// each tier ends and its price; where each one starts is worked out, so tiers can never overlap or leave a gap.

export const TIER_STEP = 0.001;
export const MAX_TIERS = 30;

export const roundKg = (n: number): number => Math.round(n * 1000) / 1000;

export interface TierDraft {
  /** where the tier ends, in kg; empty on the last tier = no upper limit */
  to: string;
  price: string;
}

export interface TierRow {
  from: number;
  to: number | null;
  price: number;
}

export interface TierBuild {
  rows: TierRow[];
  /** one entry per draft: a message for the field that is wrong, or null */
  errors: (string | null)[];
  ok: boolean;
}

/** Turns what was typed into the rows that get stored. `firstFrom` is where the first tier starts (normally 0). */
export function buildTiers(firstFrom: number, drafts: TierDraft[]): TierBuild {
  const rows: TierRow[] = [];
  const errors: (string | null)[] = [];
  let from = roundKg(firstFrom);
  let ended = false; // a tier with no upper limit was already seen: nothing can follow it

  if (!Number.isFinite(from) || from < 0) {
    return { rows: [], errors: drafts.map(() => 'بداية الوزن غير صالحة'), ok: false };
  }
  if (drafts.length === 0) return { rows: [], errors: [], ok: false };
  if (drafts.length > MAX_TIERS) {
    return { rows: [], errors: drafts.map(() => `الحد الأقصى ${MAX_TIERS} شريحة`), ok: false };
  }

  drafts.forEach((d, i) => {
    const isLast = i === drafts.length - 1;
    const priceText = d.price.trim();
    const toText = d.to.trim();
    const price = priceText === '' ? NaN : Number(priceText);
    const to: number | null = toText === '' ? null : roundKg(Number(toText));
    // the first tier must end above where it starts; a later one only has to reach its own start (previous end + a thousandth)
    const tooLow = to !== null && (!Number.isFinite(to) || (i === 0 ? to <= from : to < from));
    let error: string | null = null;

    if (ended) {
      error = 'مفيش شريحة بعد شريحة «بدون حد»';
    } else if (!Number.isFinite(price) || price < 0) {
      error = 'اكتب السعر (رقم من صفر فأكثر)';
    } else if (to === null && !isLast) {
      error = 'اكتب الوزن (إلى)، أو خلّي «بدون حد» لآخر شريحة بس';
    } else if (tooLow) {
      error = i === 0 ? 'الوزن (إلى) لازم يكون أكبر من البداية' : 'الوزن (إلى) لازم يكون أكبر من نهاية الشريحة اللي قبلها';
    }

    errors.push(error);
    if (error === null) {
      rows.push({ from, to, price });
      if (to === null) ended = true;
      else from = roundKg(to + TIER_STEP);
    } else if (to !== null && Number.isFinite(to) && !tooLow) {
      // keep walking so a later row is judged against this one's end, though nothing is stored for the bad row
      from = roundKg(to + TIER_STEP);
    }
  });

  return { rows, errors, ok: errors.every((e) => e === null) && rows.length === drafts.length };
}

/** What a tier's lower end reads as: a start of 20.001 is «أكثر من 20». */
export function fromLabel(from: number): string {
  const thousandths = Math.round(from * 1000);
  if (thousandths > 0 && thousandths % 10 === 1 && Math.abs(from * 1000 - thousandths) < 1e-6) {
    return `أكثر من ${roundKg(from - TIER_STEP)}`;
  }
  return String(roundKg(from));
}

export function rangeLabel(from: number, to: number | null): string {
  const lower = fromLabel(from);
  const start = lower.startsWith('أكثر') ? lower : `من ${lower}`;
  return to === null ? `${start} كجم فما فوق` : `${start} إلى ${roundKg(to)} كجم`;
}

export interface RateLike {
  governorate: string;
  weight_from_kg: number;
  weight_to_kg: number | null;
  is_active: boolean;
}

/**
 * Per governorate, where the active tiers do not cover every possible cart weight. A weight nothing covers is charged the
 * flat store-wide price instead, so this is what to warn about. Governorates with no problem are not in the result.
 */
export function coverageIssues(rates: RateLike[], governorates: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const by = new Map<string, RateLike[]>();
  for (const r of rates) {
    if (!r.is_active) continue;
    const list = by.get(r.governorate) ?? [];
    list.push(r);
    by.set(r.governorate, list);
  }

  for (const gov of governorates) {
    const tiers = (by.get(gov) ?? []).slice().sort((a, b) => a.weight_from_kg - b.weight_from_kg);
    const issues: string[] = [];
    if (tiers.length === 0) {
      issues.push('مفيش أسعار نشطة للمحافظة دي');
    } else {
      if (tiers[0].weight_from_kg > 0) issues.push(`أول شريحة بتبدأ من ${fromLabel(tiers[0].weight_from_kg)} كجم، فالأوزان الأقل مالهاش سعر`);
      for (let i = 1; i < tiers.length; i++) {
        const prev = tiers[i - 1];
        const cur = tiers[i];
        if (prev.weight_to_kg === null) {
          issues.push('فيه شريحة بعد شريحة «بدون حد»');
        } else if (cur.weight_from_kg > roundKg(prev.weight_to_kg + TIER_STEP) + 1e-9) {
          issues.push(`ثغرة بين ${roundKg(prev.weight_to_kg)} و${fromLabel(cur.weight_from_kg).replace('أكثر من ', '')} كجم`);
        } else if (cur.weight_from_kg <= prev.weight_to_kg) {
          issues.push(`تداخل بين شريحتين عند ${roundKg(prev.weight_to_kg)} كجم`);
        }
      }
      const last = tiers[tiers.length - 1];
      if (last.weight_to_kg !== null) issues.push(`مفيش سعر للأوزان فوق ${roundKg(last.weight_to_kg)} كجم`);
    }
    if (issues.length > 0) out.set(gov, issues);
  }
  return out;
}

/** The price a cart of `kg` pays on this ladder: the same rule the checkout query applies (highest start among the tiers that contain it). */
export function priceForWeight(rows: TierRow[], kg: number): number | null {
  let best: TierRow | null = null;
  for (const r of rows) {
    if (r.from <= kg && (r.to === null || r.to >= kg) && (best === null || r.from > best.from)) best = r;
  }
  return best ? best.price : null;
}

/** The payload of the replace_shipping_rate_tiers function. */
export function tiersPayload(rows: TierRow[]): { from: number; to: number | null; price: number }[] {
  return rows.map((r) => ({ from: r.from, to: r.to, price: r.price }));
}

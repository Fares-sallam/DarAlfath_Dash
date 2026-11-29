// The shipping price list, one entry per governorate: its weight tiers (lightest first) and the cheapest / dearest price,
// so the dashboard can show «أسوان: 175 إلى 300 ج.م» and open the tiers underneath on demand.

export interface RateLike {
  id: string;
  governorate: string;
  weight_from_kg: number;
  weight_to_kg: number | null;
  price: number;
  is_active: boolean;
}

export interface GovernorateGroup<T extends RateLike> {
  governorate: string;
  /** every tier of the governorate, lightest first */
  tiers: T[];
  /** cheapest and dearest price among the tiers that count (active ones; all of them when none is active) */
  min: number;
  max: number;
  activeCount: number;
}

/**
 * Groups rate rows by governorate. Governorates keep the order they first appear in; inside one, tiers go by weight
 * (so prices climb with the weight). Prices are read as numbers (the database can return them as text).
 */
export function groupRatesByGovernorate<T extends RateLike>(rates: T[]): GovernorateGroup<T>[] {
  const byGov = new Map<string, T[]>();
  for (const rate of rates) {
    const list = byGov.get(rate.governorate);
    if (list) list.push(rate);
    else byGov.set(rate.governorate, [rate]);
  }
  return [...byGov.entries()].map(([governorate, list]) => {
    const tiers = [...list].sort(
      (a, b) => Number(a.weight_from_kg) - Number(b.weight_from_kg) || Number(a.price) - Number(b.price),
    );
    const active = tiers.filter((t) => t.is_active);
    const counted = active.length > 0 ? active : tiers;
    const prices = counted.map((t) => Number(t.price));
    return {
      governorate,
      tiers,
      min: Math.min(...prices),
      max: Math.max(...prices),
      activeCount: active.length,
    };
  });
}

/** «175 ج.م» for one price, «175 إلى 300 ج.م» for a range (lowest first). */
export function priceRangeLabel(min: number, max: number, currency = 'ج.م'): string {
  return min === max ? `${min} ${currency}` : `${min} إلى ${max} ${currency}`;
}

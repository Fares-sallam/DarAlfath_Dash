import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { refreshCatalogDependents } from '@/lib/catalogRefresh';
import {
  planBundlePriceShifts,
  realPriceChanges,
  roundMoney,
  shiftsToApply,
  type BookPriceChange,
  type BundleHolding,
  type BundleShiftRow,
} from '@/lib/bundlePriceShift';

/** A book copy about to be saved with this selling price (in the selected country). */
export interface BookPriceInput {
  variantId: string;
  bookTitle: string;
  variantName: string;
  to: number;
}

interface CountryPriceRow {
  variant_id: string;
  sale_price: number | null;
  price: number | null;
}

/** What a copy sells for in the country, as saved: the discounted price, else the plain one. */
const savedPrice = (row: Pick<CountryPriceRow, 'sale_price' | 'price'> | undefined) => {
  if (!row) return null;
  const n = Number(row.sale_price ?? row.price);
  return Number.isFinite(n) ? n : null;
};

/** The selling price each of these copies has saved right now in the country, from the database (never from the screen's cache). */
async function readSavedPrices(variantIds: string[], countryId: string): Promise<Map<string, number>> {
  const { data, error } = await supabase
    .from('product_variant_country_prices')
    .select('variant_id, sale_price, price')
    .eq('country_id', countryId)
    .in('variant_id', variantIds);
  if (error) throw error;
  const prices = new Map<string, number>();
  for (const row of (data ?? []) as CountryPriceRow[]) {
    const price = savedPrice(row);
    if (price != null) prices.set(row.variant_id, price);
  }
  return prices;
}

interface HoldingRow {
  bundle_variant_id: string;
  component_variant_id: string;
  quantity: number;
  bundle: { id: string; title: string; is_active: boolean; product_variants: { id: string }[] | null } | null;
  bundle_variant: {
    id: string;
    variant_name: string;
    product_variant_country_prices: { country_id: string; sale_price: number | null; price: number | null }[] | null;
  } | null;
}

/**
 * The bundles (مجموعات) that would be asked to follow a book price change, and what each would move to. Empty when nothing
 * is worth asking: no real price change, or none of the books is inside a bundle. Everything is read from the database now,
 * so it is right even when the list on screen is old. A failed lookup throws: the caller must not save "blind".
 */
export async function loadBundlePricePlan(inputs: BookPriceInput[], countryId: string | null): Promise<BundleShiftRow[]> {
  if (!countryId || inputs.length === 0) return [];

  const saved = await readSavedPrices(inputs.map((i) => i.variantId), countryId);
  const changes: BookPriceChange[] = [];
  for (const i of inputs) {
    const from = saved.get(i.variantId);
    // No saved price in this country yet: the book is being priced for the first time, not repriced.
    if (from == null) continue;
    changes.push({ variantId: i.variantId, bookTitle: i.bookTitle, variantName: i.variantName, from, to: i.to });
  }
  const real = realPriceChanges(changes);
  if (real.length === 0) return [];

  const { data, error } = await supabase
    .from('bundle_items')
    .select(
      'bundle_variant_id, component_variant_id, quantity, ' +
        'bundle:products!bundle_items_bundle_product_id_fkey(id, title, is_active, product_variants(id)), ' +
        'bundle_variant:product_variants!bundle_items_bundle_variant_id_fkey(id, variant_name, product_variant_country_prices(country_id, sale_price, price))',
    )
    .in('component_variant_id', real.map((c) => c.variantId));
  if (error) throw error;

  const holdings: BundleHolding[] = [];
  for (const r of (data ?? []) as unknown as HoldingRow[]) {
    if (!r.bundle || !r.bundle_variant) continue;
    const here = (r.bundle_variant.product_variant_country_prices ?? []).find((p) => p.country_id === countryId);
    holdings.push({
      bundleProductId: r.bundle.id,
      bundleTitle: r.bundle.title,
      bundleActive: r.bundle.is_active,
      bundleVariantId: r.bundle_variant_id,
      bundleVariantName: r.bundle_variant.variant_name,
      bundleCopies: r.bundle.product_variants?.length ?? 1,
      componentVariantId: r.component_variant_id,
      quantity: r.quantity,
      currentPrice: savedPrice(here ? { sale_price: here.sale_price, price: here.price } : undefined),
    });
  }
  return planBundlePriceShifts(real, holdings);
}

/**
 * After the book was saved: did its selling price really land? The save writes the country price without failing when that one
 * write is refused, and moving a bundle on top of a book price that did not move would split them. True only when every
 * changed copy now sells for exactly what the admin saw in the dialog.
 */
export async function bookPricesLanded(inputs: BookPriceInput[], countryId: string): Promise<boolean> {
  const wanted = inputs.filter((i) => Number.isFinite(i.to));
  if (wanted.length === 0) return true;
  const saved = await readSavedPrices(wanted.map((i) => i.variantId), countryId);
  return wanted.every((i) => {
    const now = saved.get(i.variantId);
    return now != null && roundMoney(now) === roundMoney(i.to);
  });
}

export interface AppliedShift {
  bundle_variant_id: string;
  from: number;
  to: number;
}

/** Moves the chosen bundle copies by the amounts the admin saw (one all-or-nothing database call). */
export function useApplyBundlePriceShifts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ countryId, rows }: { countryId: string; rows: BundleShiftRow[] }): Promise<AppliedShift[]> => {
      const shifts = shiftsToApply(rows);
      if (shifts.length === 0) return [];
      const { data, error } = await supabase.rpc('shift_bundle_sale_prices', { p_country_id: countryId, p_shifts: shifts });
      if (error) throw error;
      return (data ?? []) as AppliedShift[];
    },
    onSuccess: () => {
      refreshCatalogDependents(qc);
      void qc.invalidateQueries({ queryKey: ['inventory'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      void qc.invalidateQueries({ queryKey: ['analytics'] });
    },
  });
}

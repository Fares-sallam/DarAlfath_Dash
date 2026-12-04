// What the dashboard writes to `product_inventory`. Pure: no React, no Supabase.
//
// The `reserved_stock` column (the copies held for orders and card payments that are not finished) is NOT the dashboard's to write: the
// database's `guard_inventory_hold` trigger refuses any write from a dashboard account that changes it («الحجز يُحدّث عن طريق الطلب أو
// عملية الدفع فقط», 42501), because the order and payment functions own it and change it on their own, also while a form is open. A
// save that sends the number it loaded is therefore refused as soon as a hold changed after the form opened (or when the form did not
// load stock at all and sent 0), and it stops the whole save, so nothing after it is written. So the dashboard never sends it: an
// existing row keeps its real holds, a new row starts at the column's default of 0.

export interface InventoryWriteInput {
  productId: string;
  variantId: string;
  countryId: string;
  stock: unknown;
  /** left out = 5 */
  minStock?: unknown;
}

export interface InventoryWriteRow {
  product_id: string;
  variant_id: string;
  country_id: string;
  stock: number;
  min_stock: number;
}

const whole = (v: unknown, fallback: number): number => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : fallback;
};

/** The row to upsert for one physical copy: whole numbers from 0 up, and never `reserved_stock`. */
export function inventoryWriteRow(input: InventoryWriteInput): InventoryWriteRow {
  return {
    product_id: input.productId,
    variant_id: input.variantId,
    country_id: input.countryId,
    stock: whole(input.stock, 0),
    min_stock: whole(input.minStock, 5),
  };
}

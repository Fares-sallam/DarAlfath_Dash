/**
 * What a customer changed in the BOOKS of his order («تعديل الطلب», stage 2), for the staff: the server keeps the order's books before and
 * after (one entry per edition, copies added up) on the approval it used up, and this turns the two lists into the few lines worth
 * reading: a book added, a book taken off, a quantity changed. Pure; the dashboard only shows what the server recorded.
 */

/** One edition on the order, as the server recorded it. */
export interface RecordedItem {
  variant_id: string | null;
  product_id?: string | null;
  title: string;
  variant_name?: string | null;
  quantity: number;
  /** what the order charged for these copies in all (free copies included) */
  total?: number | null;
}

export type ItemChange =
  | { kind: 'added'; title: string; variant_name: string | null; to: number }
  | { kind: 'removed'; title: string; variant_name: string | null; from: number }
  | { kind: 'quantity'; title: string; variant_name: string | null; from: number; to: number };

const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Math.floor(Number(v)) : 0);

/** The recorded lists as a safe array (a missing or odd value is an empty list, never a crash). */
export function readRecordedItems(raw: unknown): RecordedItem[] {
  if (!Array.isArray(raw)) return [];
  const out: RecordedItem[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue;
    const quantity = num(r.quantity);
    if (quantity <= 0) continue;
    out.push({
      variant_id: typeof r.variant_id === 'string' ? r.variant_id : null,
      product_id: typeof r.product_id === 'string' ? r.product_id : null,
      title: typeof r.title === 'string' && r.title.trim() ? r.title : 'كتاب',
      variant_name: typeof r.variant_name === 'string' && r.variant_name.trim() ? r.variant_name : null,
      quantity,
      total: r.total == null || !Number.isFinite(Number(r.total)) ? null : Number(r.total),
    });
  }
  return out;
}

const keyOf = (i: RecordedItem) => i.variant_id ?? `${i.product_id ?? ''}|${i.title}|${i.variant_name ?? ''}`;

/** Added books first, then removed ones, then changed quantities; nothing for an edition that stayed as it was. */
export function diffItems(before: readonly RecordedItem[], after: readonly RecordedItem[]): ItemChange[] {
  const was = new Map(before.map((i) => [keyOf(i), i]));
  const now = new Map(after.map((i) => [keyOf(i), i]));
  const added: ItemChange[] = [];
  const removed: ItemChange[] = [];
  const quantity: ItemChange[] = [];
  for (const [key, item] of now) {
    const old = was.get(key);
    if (!old) added.push({ kind: 'added', title: item.title, variant_name: item.variant_name ?? null, to: item.quantity });
    else if (old.quantity !== item.quantity) quantity.push({ kind: 'quantity', title: item.title, variant_name: item.variant_name ?? null, from: old.quantity, to: item.quantity });
  }
  for (const [key, item] of was) {
    if (!now.has(key)) removed.push({ kind: 'removed', title: item.title, variant_name: item.variant_name ?? null, from: item.quantity });
  }
  return [...added, ...removed, ...quantity];
}

/** One line of Arabic for a change. */
export function itemChangeText(c: ItemChange): string {
  const name = c.variant_name ? `${c.title} (${c.variant_name})` : c.title;
  if (c.kind === 'added') return `أضاف ${name} × ${c.to}`;
  if (c.kind === 'removed') return `شال ${name} (كان × ${c.from})`;
  return `${name}: الكمية من ${c.from} إلى ${c.to}`;
}

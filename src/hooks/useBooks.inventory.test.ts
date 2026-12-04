import { beforeEach, describe, expect, it, vi } from 'vitest';

// The REAL save of a book (useUpsertProduct's mutationFn, the code behind «حفظ التعديلات»), run against a recording stand-in for the
// database client: every write the save makes is captured, nothing else is replaced. It checks what the save sends to
// `product_inventory`: the database refuses a dashboard write that changes `reserved_stock` (trigger guard_inventory_hold), which
// stopped a book's save halfway (the paper copies are saved before the e-book copy, so its store product id was never reached).

type Op = { table: string; op: string; payload: unknown; filters: [string, unknown][] };
const ops: Op[] = [];
let nextId = 1;

vi.mock('@/lib/supabase', () => {
  const makeBuilder = (table: string) => {
    let current: Op | null = null;
    const record = (op: string, payload: unknown) => {
      current = { table, op, payload, filters: [] };
      ops.push(current);
    };
    const resultFor = () => {
      const payload = (current?.payload ?? {}) as Record<string, unknown>;
      const eqId = current?.filters.find(([k]) => k === 'id')?.[1];
      const row = { ...payload, id: typeof eqId === 'string' ? eqId : `new-${nextId++}` };
      return { data: current && ['update', 'insert', 'upsert'].includes(current.op) ? row : null, error: null };
    };
    const builder: Record<string, unknown> = {};
    for (const op of ['insert', 'update', 'upsert', 'delete']) builder[op] = (payload?: unknown) => { record(op, payload); return builder; };
    builder.select = () => { if (!current) record('select', null); return builder; };
    for (const f of ['eq', 'in', 'neq', 'is', 'not', 'or', 'order', 'limit', 'ilike', 'like', 'gte', 'lte']) {
      builder[f] = (key: string, value: unknown) => { current?.filters.push([key, value]); return builder; };
    }
    builder.single = () => Promise.resolve(resultFor());
    builder.maybeSingle = () => Promise.resolve({ data: null, error: null });
    // awaited without .single(): a list answer (nothing found, nothing counted)
    builder.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(resolve, reject);
    return builder;
  };
  return { supabase: { from: (table: string) => makeBuilder(table), rpc: () => Promise.resolve({ data: null, error: null }) } };
});
// the mutation's own options are what is called: no React is rendered
vi.mock('@tanstack/react-query', () => ({
  useMutation: (options: unknown) => options,
  useQuery: (options: unknown) => options,
  useQueryClient: () => ({ invalidateQueries: () => Promise.resolve(), setQueryData: () => undefined }),
}));
vi.mock('@/contexts/CountryContext', () => ({ useCountry: () => ({ selectedCountry: { id: 'country-1', code: 'EG' } }) }));
vi.mock('sonner', () => ({ toast: { success: () => undefined, error: () => undefined, warning: () => undefined } }));

// the hook is only asked for its mutation options (no React is rendered), so it is imported under a plain name
import { useUpsertProduct as saveBookOptions } from './useBooks';

const variant = (over: Record<string, unknown>) => ({
  variant_name: 'نسخة', variant_type: 'مادي', cost_price: 10, base_price: 50, sale_price: 50, stock: 50, min_stock: 5, weight_kg: 0.3, sale_channel: 'all', ...over,
});

const input = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'فتوحات الرحمن في التجويد 2', author: 'مؤلف', description: 'وصف', cover_url: '', keywords: [], type: 'تعليمي',
  variants: [
    // the paper copy that has 1 copy held for an order: the form has no (or an old) number for it
    variant({ id: '22222222-2222-4222-8222-222222222222', variant_name: 'مقاس 24*17', reserved_stock: 0 }),
    variant({ id: '33333333-3333-4333-8333-333333333333', variant_name: 'A4', stock: 20, reserved_stock: 7 }),
    variant({ id: '44444444-4444-4444-8444-444444444444', variant_name: 'إلكتروني', variant_type: 'رقمي', stock: 0, iap_product_id: 'com.daralfath.store.book_futuhat_alrahman_tajweed_2' }),
  ],
};

async function save() {
  const mutation = saveBookOptions() as unknown as { mutationFn: (i: unknown) => Promise<unknown> };
  return mutation.mutationFn(input);
}

describe('saving a book', () => {
  beforeEach(() => { ops.length = 0; nextId = 1; });

  it('writes the stock and the minimum of each paper copy, and never the held copies', async () => {
    await save();
    const inventory = ops.filter((o) => o.table === 'product_inventory' && ['upsert', 'insert', 'update'].includes(o.op));
    expect(inventory).toHaveLength(2); // the two paper copies; the e-book has no stock row
    for (const write of inventory) {
      const row = write.payload as Record<string, unknown>;
      expect('reserved_stock' in row).toBe(false);
      expect(row).toMatchObject({ product_id: input.id, country_id: 'country-1', min_stock: 5 });
    }
    expect(inventory.map((w) => (w.payload as { variant_id: string }).variant_id)).toEqual([
      '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333',
    ]);
    expect(inventory.map((w) => (w.payload as { stock: number }).stock)).toEqual([50, 20]);
  });

  it('no write of this save carries reserved_stock anywhere', async () => {
    await save();
    for (const write of ops) {
      const payloads = Array.isArray(write.payload) ? write.payload : [write.payload];
      for (const p of payloads) if (p && typeof p === 'object') expect(Object.keys(p)).not.toContain('reserved_stock');
    }
  });

  it('saves the e-book copy with its store product id (the save reaches it)', async () => {
    await save();
    const digital = ops.find((o) => o.table === 'product_variants' && o.op === 'update'
      && (o.payload as { variant_name: string }).variant_name === 'إلكتروني');
    expect(digital).toBeTruthy();
    expect((digital!.payload as { iap_product_id: string }).iap_product_id).toBe('com.daralfath.store.book_futuhat_alrahman_tajweed_2');
  });
});

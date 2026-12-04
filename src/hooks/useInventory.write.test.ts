import { beforeEach, describe, expect, it, vi } from 'vitest';

// The REAL stock update of the inventory screen (useUpdateStock's mutationFn), run against a recording stand-in for the database client.
// A dashboard write may not carry `reserved_stock` (the database refuses a change of it: trigger guard_inventory_hold).

type Op = { table: string; op: string; payload: unknown; filters: [string, unknown][] };
const ops: Op[] = [];

vi.mock('@/lib/supabase', () => {
  const builder = (table: string) => {
    let current: Op | null = null;
    const b: Record<string, unknown> = {};
    for (const op of ['insert', 'update', 'upsert', 'delete']) b[op] = (payload?: unknown) => { current = { table, op, payload, filters: [] }; ops.push(current); return b; };
    b.eq = (key: string, value: unknown) => { current?.filters.push([key, value]); return b; };
    b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve, reject);
    return b;
  };
  return { supabase: { from: (table: string) => builder(table) } };
});
vi.mock('@tanstack/react-query', () => ({ useMutation: (o: unknown) => o, useQuery: (o: unknown) => o, useQueryClient: () => ({ invalidateQueries: () => undefined }) }));
vi.mock('@/contexts/CountryContext', () => ({ useCountry: () => ({ selectedCountry: null }) }));
vi.mock('sonner', () => ({ toast: { success: () => undefined, error: () => undefined } }));

// the hook is only asked for its mutation options (no React is rendered), so it is imported under a plain name
import { useUpdateStock as updateStockOptions } from './useInventory';

const run = (input: Record<string, unknown>) => (updateStockOptions() as unknown as { mutationFn: (i: unknown) => Promise<void> }).mutationFn(input);

describe('updating the stock of a copy', () => {
  beforeEach(() => { ops.length = 0; });

  it('a copy that has a stock row: only stock and minimum change, by the row\'s id', async () => {
    await run({ id: 'row-1', product_id: 'p', variant_id: 'v', country_id: 'c', stock: 40, min_stock: 3 });
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ table: 'product_inventory', op: 'update', payload: { stock: 40, min_stock: 3 }, filters: [['id', 'row-1']] });
    expect('reserved_stock' in (ops[0].payload as object)).toBe(false);
  });

  it('a copy with no stock row yet gets one without reserved_stock (a new row starts at 0 by itself)', async () => {
    await run({ id: 'missing-v', product_id: 'p', variant_id: 'v', country_id: 'c', stock: 12 });
    expect(ops).toHaveLength(1);
    expect(ops[0].op).toBe('upsert');
    expect(ops[0].payload).toEqual({ product_id: 'p', variant_id: 'v', country_id: 'c', stock: 12, min_stock: 5 });
  });
});

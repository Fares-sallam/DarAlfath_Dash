import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The REAL loader behind the order page's discount rows, run against a recording stand-in for the database client. It checks what is
// asked (only this order's ids, only reads), what is NOT asked (nothing the prices cannot explain), and that every way the database can
// fail or answer nonsense ends in "no explanation", never in an error on the page, a console line, or a write.

type Call = { kind: 'from' | 'rpc'; table?: string; fn?: string; ops: string[]; select?: string; filters: [string, unknown, unknown?][]; args?: unknown };
const h = vi.hoisted(() => {
  const state = {
    calls: [] as Call[],
    /** per table: an answer, an error, or a function that throws */
    tables: {} as Record<string, { data?: unknown; error?: { message: string } | null; throws?: boolean }>,
    rpc: { data: null as unknown, error: null as { message: string } | null, throws: false },
  };
  return state;
});

vi.mock('@/lib/supabase', () => {
  const builderFor = (table: string) => {
    const call: Call = { kind: 'from', table, ops: [], filters: [] };
    h.calls.push(call);
    const b: Record<string, unknown> = {};
    b.select = (s: string) => { call.ops.push('select'); call.select = s; return b; };
    for (const op of ['insert', 'update', 'upsert', 'delete']) b[op] = () => { call.ops.push(op); return b; };
    for (const f of ['eq', 'in', 'lte', 'gte', 'neq', 'is', 'not', 'or', 'order', 'limit', 'ilike', 'like']) {
      b[f] = (k: string, v: unknown) => { call.filters.push([f, k, v]); return b; };
    }
    b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
      const t = h.tables[table] ?? { data: [], error: null };
      if (t.throws) return Promise.reject(new Error('network down')).then(resolve, reject);
      return Promise.resolve({ data: t.data ?? [], error: t.error ?? null }).then(resolve, reject);
    };
    return b;
  };
  return {
    supabase: {
      from: (table: string) => builderFor(table),
      rpc: (fn: string, args: unknown) => {
        h.calls.push({ kind: 'rpc', fn, ops: ['rpc'], filters: [], args });
        if (h.rpc.throws) return Promise.reject(new Error('rpc exploded'));
        return Promise.resolve({ data: h.rpc.data, error: h.rpc.error });
      },
    },
  };
});
vi.mock('@tanstack/react-query', () => ({ useQuery: (options: unknown) => options }));

import {
  EMPTY_DISCOUNT_CONTEXT, MAX_OFFERS_ASKED, MAX_VARIANTS, loadOrderDiscountContext, pricesFromRows, useOrderDiscounts, type OrderForDiscounts,
} from './useOrderDiscounts';
import { explainOrderDiscounts } from '@/lib/orderDiscounts';

const T = '2026-12-09T11:31:14Z';
const order = (over: Partial<OrderForDiscounts> = {}): OrderForDiscounts => ({
  id: 'ORD-T-1', country_id: 'country-eg', created_at: T,
  order_items: [{ id: 'i1', variant_id: 'v1', quantity: 11, price_per_item: 34, discount_per_item: 0 }], ...over,
});
const offerRow = (over: Record<string, unknown> = {}) => ({
  id: 'o1', name: 'عرض تجريبي', kind: 'percent', value: 15, get_discount: null, starts_at: '2026-12-04T22:00:00Z', ends_at: '2026-12-25T21:59:00Z', include_digital: false, ...over,
});
const happy = () => {
  h.tables = {
    product_variants: { data: [{ id: 'v1', price: 40, base_price: 40, sale_price: 40, sale_channel: 'all' }] },
    product_variant_country_prices: { data: [] },
    discount_offers: { data: [offerRow()] },
    discount_offer_targets: { data: [{ offer_id: 'o1', product_id: 'p1', node_id: null }] },
  };
  h.rpc = { data: [{ variant_id: 'v1' }, { variant_id: 'v-other' }], error: null, throws: false };
};
const quiet = () => {
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
  return { total: () => spies.reduce((s, x) => s + x.mock.calls.length, 0) };
};

beforeEach(() => { h.calls = []; h.tables = {}; h.rpc = { data: null, error: null, throws: false }; });
afterEach(() => vi.restoreAllMocks());

/* ───────────────────────── price lists ───────────────────────── */

describe('pricesFromRows', () => {
  it('the list price is the country\'s when it has one, then the edition\'s (apply_offers\' own COALESCE)', () => {
    const m = pricesFromRows(
      [{ id: 'v1', price: 40, base_price: 50, sale_price: 45 }],
      [{ variant_id: 'v1', price: 99, base_price: 60, sale_price: 55 }],
    );
    expect(m.get('v1')?.base).toBe(60);
    expect(m.get('v1')?.current).toBe(45);      // the order function starts from the EDITION'S sale price, not the country row
  });
  it('without a country row: base_price, else price', () => {
    expect(pricesFromRows([{ id: 'v1', price: 40, base_price: 50 }], []).get('v1')?.base).toBe(50);
    expect(pricesFromRows([{ id: 'v1', price: 40 }], []).get('v1')?.base).toBe(40);
  });
  it('the sale price is the price when there is none; the other channel starts from the list price', () => {
    const p = pricesFromRows([{ id: 'v1', price: 40, base_price: 50, sale_price: 36 }], []).get('v1');
    expect(p).toMatchObject({ base: 50, current: 36 });
    expect(p?.alsoCurrent).toContain(50);        // max(list, sale)
    expect(pricesFromRows([{ id: 'v1', price: 40 }], []).get('v1')?.current).toBe(40);
  });
  it('numbers sent as text are read as numbers; garbage becomes "unknown", never NaN', () => {
    const p = pricesFromRows([{ id: 'v1', price: '40.00', base_price: 'abc', sale_price: null }], []).get('v1');
    expect(p?.current).toBe(40);
    expect(p?.base).toBe(40);
    const bad = pricesFromRows([{ id: 'v2', price: 'x', base_price: NaN, sale_price: undefined }], []).get('v2');
    expect(bad?.base).toBeNull();
    expect(bad?.current).toBeNull();
    expect(bad?.alsoCurrent).toEqual([]);
  });
  it('rows with no usable id are dropped', () => {
    const m = pricesFromRows([{ id: '' as string, price: 1 }, { id: null as never, price: 1 }, { id: 'x'.repeat(65), price: 1 }, { id: 'ok', price: 1 }], []);
    expect([...m.keys()]).toEqual(['ok']);
  });
});

/* ───────────────────────── what is asked ───────────────────────── */

describe('loadOrderDiscountContext: the happy path', () => {
  it('finds the offer, what it covers, and explains the order', async () => {
    happy();
    const ctx = await loadOrderDiscountContext(order());
    expect(ctx.offers).toHaveLength(1);
    expect([...(ctx.offers[0].coverage ?? [])].sort()).toEqual(['v-other', 'v1']);
    const r = explainOrderDiscounts({ items: order().order_items!, createdAt: T, prices: ctx.prices, offers: ctx.offers });
    expect(r.groups[0]).toMatchObject({ title: 'عرض تجريبي', amount: 66, copies: 11 });
    expect(r.subtotal).toBe(440);
  });

  it('asks only about THIS order: its copies, its country, offers up to its date, the one offer that explains a price', async () => {
    happy();
    await loadOrderDiscountContext(order());
    const v = h.calls.find((c) => c.table === 'product_variants')!;
    expect(v.filters).toEqual([['in', 'id', ['v1']]]);
    const cp = h.calls.find((c) => c.table === 'product_variant_country_prices')!;
    expect(cp.filters).toEqual([['in', 'variant_id', ['v1']], ['eq', 'country_id', 'country-eg']]);
    const o = h.calls.find((c) => c.table === 'discount_offers')!;
    expect(o.filters).toEqual([['lte', 'starts_at', '2026-12-09T11:31:14.000Z']]);
    const t = h.calls.find((c) => c.table === 'discount_offer_targets')!;
    expect(t.filters).toEqual([['in', 'offer_id', ['o1']]]);
    const rpc = h.calls.find((c) => c.kind === 'rpc')!;
    expect(rpc.fn).toBe('offer_preview');
    expect(rpc.args).toEqual({ p_kind: 'percent', p_value: 0, p_product_ids: ['p1'], p_node_ids: [], p_include_digital: false });
  });

  it('is READ ONLY: no write of any kind, and the only function called is the offers preview', async () => {
    happy();
    await loadOrderDiscountContext(order());
    for (const c of h.calls) {
      expect(c.ops.every((o) => o === 'select' || o === 'rpc'), JSON.stringify(c)).toBe(true);
    }
    expect(h.calls.filter((c) => c.kind === 'rpc').map((c) => c.fn)).toEqual(['offer_preview']);
  });

  it('no filter string is built from data: no .or(), no interpolated text in any filter', async () => {
    happy();
    await loadOrderDiscountContext(order({ created_at: "2026-12-09T11:31:14Z" }));
    expect(h.calls.every((c) => c.filters.every(([op]) => op !== 'or'))).toBe(true);
  });

  it('the country row is not asked for when the order has no country', async () => {
    happy();
    await loadOrderDiscountContext(order({ country_id: null }));
    expect(h.calls.some((c) => c.table === 'product_variant_country_prices')).toBe(false);
  });

  it('copies repeated across lines are asked once', async () => {
    happy();
    await loadOrderDiscountContext(order({ order_items: [
      { id: 'a', variant_id: 'v1', quantity: 1, price_per_item: 34 }, { id: 'b', variant_id: 'v1', quantity: 1, price_per_item: 0 },
    ] }));
    expect(h.calls.find((c) => c.table === 'product_variants')!.filters[0][2]).toEqual(['v1']);
  });
});

describe('loadOrderDiscountContext: asks nothing it does not need', () => {
  it.each([
    ['no lines', { order_items: [] }],
    ['no lines at all', { order_items: null }],
    ['lines with no copy id', { order_items: [{ id: 'a', variant_id: null, quantity: 1, price_per_item: 10 }] }],
    ['an unreadable date', { created_at: 'yesterday' }],
    ['a missing date', { created_at: null }],
  ])('%s: no call to the database at all', async (_n, over) => {
    happy();
    const ctx = await loadOrderDiscountContext(order(over as Partial<OrderForDiscounts>));
    expect(h.calls).toHaveLength(0);
    expect(ctx).toBe(EMPTY_DISCOUNT_CONTEXT);
  });

  const stored = (id: string, variant: string, over: Record<string, unknown> = {}) => ({
    id, variant_id: variant, quantity: 2, price_per_item: 34, discount_per_item: 0, list_price_per_item: 40,
    offers_applied: [{ offer_id: '11111111-1111-4111-8111-111111111111', name: 'عرض مخزَّن', kind: 'percent', value: 15, saved_per_item: 6 }], ...over,
  });
  it('every line stored its offers at order time: no call to the database at all (nothing to look up)', async () => {
    happy();
    const ctx = await loadOrderDiscountContext(order({ order_items: [stored('a', 'v1'), stored('b', 'v2', { offers_applied: [], price_per_item: 40 })] }));
    expect(h.calls).toHaveLength(0);
    expect(ctx).toBe(EMPTY_DISCOUNT_CONTEXT);
  });
  it('a stored line next to an older one: only the older line\'s copy is looked up', async () => {
    happy();
    await loadOrderDiscountContext(order({ order_items: [stored('a', 'v-stored'), { id: 'b', variant_id: 'v1', quantity: 11, price_per_item: 34, discount_per_item: 0 }] }));
    const variantCall = h.calls.find((c) => c.table === 'product_variants');
    expect(variantCall?.filters.find((f) => f[0] === 'in')?.[2]).toEqual(['v1']);
  });
  it('a stored line whose snapshot does not add up is treated as an older line (looked up as before)', async () => {
    happy();
    await loadOrderDiscountContext(order({ order_items: [stored('a', 'v1', { list_price_per_item: 99 })] }));
    expect(h.calls.some((c) => c.table === 'product_variants')).toBe(true);
  });
  it('the page is asked again when a line gains or changes its stored offers', () => {
    const o = (i: Record<string, unknown>) => useOrderDiscounts(order({ order_items: [i as never] })) as unknown as { queryKey: unknown[] };
    const none = o({ id: 'a', variant_id: 'v1', quantity: 2, price_per_item: 34 }).queryKey;
    expect(o(stored('a', 'v1')).queryKey).not.toEqual(none);
    expect(o(stored('a', 'v1', { list_price_per_item: 41, offers_applied: [] })).queryKey).not.toEqual(o(stored('a', 'v1')).queryKey);
  });

  it(`more than ${MAX_VARIANTS} different copies is not a real order: skipped, no giant query`, async () => {
    happy();
    const items = Array.from({ length: MAX_VARIANTS + 1 }, (_, i) => ({ id: `i${i}`, variant_id: `v${i}`, quantity: 1, price_per_item: 10 }));
    await loadOrderDiscountContext(order({ order_items: items }));
    expect(h.calls).toHaveLength(0);
  });

  it('no offer explains any price (a full-price order): the offers are read, but never asked what they cover', async () => {
    happy();
    await loadOrderDiscountContext(order({ order_items: [{ id: 'i1', variant_id: 'v1', quantity: 2, price_per_item: 40 }] }));
    expect(h.calls.some((c) => c.table === 'discount_offer_targets')).toBe(false);
    expect(h.calls.some((c) => c.kind === 'rpc')).toBe(false);
  });

  it('an offer that had ended, or has the wrong arithmetic, is never asked about', async () => {
    happy();
    h.tables.discount_offers = { data: [offerRow({ id: 'ended', ends_at: '2026-12-05T00:00:00Z' }), offerRow({ id: 'wrong', value: 20 })] };
    const ctx = await loadOrderDiscountContext(order());
    expect(ctx.offers).toEqual([]);
    expect(h.calls.some((c) => c.kind === 'rpc')).toBe(false);
  });

  it(`at most ${MAX_OFFERS_ASKED} offers are asked about, however many explain the price`, async () => {
    happy();
    h.tables.discount_offers = { data: Array.from({ length: 30 }, (_, i) => offerRow({ id: `o${i}` })) };
    h.tables.discount_offer_targets = { data: Array.from({ length: 30 }, (_, i) => ({ offer_id: `o${i}`, product_id: 'p1', node_id: null })) };
    const ctx = await loadOrderDiscountContext(order());
    expect(h.calls.filter((c) => c.kind === 'rpc')).toHaveLength(MAX_OFFERS_ASKED);
    expect(ctx.offers).toHaveLength(MAX_OFFERS_ASKED);
  });

  it('an offer with no targets covers nothing and costs no preview call', async () => {
    happy();
    h.tables.discount_offer_targets = { data: [] };
    const ctx = await loadOrderDiscountContext(order());
    expect(h.calls.some((c) => c.kind === 'rpc')).toBe(false);
    expect([...(ctx.offers[0].coverage ?? [])]).toEqual([]);
  });
});

/* ───────────────────────── when the database fails or answers nonsense ───────────────────────── */

describe('loadOrderDiscountContext: failures end in "no explanation", never an error', () => {
  const explain = (ctx: Awaited<ReturnType<typeof loadOrderDiscountContext>>) =>
    explainOrderDiscounts({ items: order().order_items!, createdAt: T, prices: ctx.prices, offers: ctx.offers });

  it('the price lists cannot be read → nothing is explained', async () => {
    happy(); h.tables.product_variants = { error: { message: 'permission denied' } };
    const ctx = await loadOrderDiscountContext(order());
    expect(ctx).toBe(EMPTY_DISCOUNT_CONTEXT);
  });
  it('the country prices cannot be read → the edition prices are used', async () => {
    happy(); h.tables.product_variant_country_prices = { error: { message: 'boom' } };
    expect(explain(await loadOrderDiscountContext(order())).groups).toHaveLength(1);
  });
  it('the offers cannot be read → prices only, nothing explained', async () => {
    happy(); h.tables.discount_offers = { error: { message: 'permission denied' } };
    const ctx = await loadOrderDiscountContext(order());
    expect(ctx.offers).toEqual([]);
    expect(explain(ctx).groups).toEqual([]);
  });
  it('the targets cannot be read → the offer covers nothing, so it is not claimed', async () => {
    happy(); h.tables.discount_offer_targets = { error: { message: 'boom' } };
    expect(explain(await loadOrderDiscountContext(order())).groups).toEqual([]);
  });
  it.each([
    ['an error', { data: null, error: { message: 'boom' } }],
    ['not a list', { data: { variant_id: 'v1' }, error: null }],
    ['nothing', { data: null, error: null }],
    ['a list of junk', { data: [null, 7, 'v1', { variant_id: 5 }, { variant_id: '' }, {}], error: null }],
  ])('the preview answers %s → covers nothing', async (_n, answer) => {
    happy(); h.rpc = { ...h.rpc, ...answer } as typeof h.rpc;
    expect(explain(await loadOrderDiscountContext(order())).groups).toEqual([]);
  });
  it('a price list answered as junk never makes NaN or a crash', async () => {
    happy(); h.tables.product_variants = { data: [{ id: 'v1', price: 'free', base_price: {}, sale_price: [] }, null, 5, 'x'] as never };
    const ctx = await loadOrderDiscountContext(order());
    expect(explain(ctx).groups).toEqual([]);
  });
  it('offer rows of the wrong shape are dropped; a long name is cut; an odd end date means "no end"', async () => {
    happy();
    h.tables.discount_offers = { data: [
      null, 7, { id: 5, name: 'x', kind: 'percent', starts_at: 'a' }, { id: 'a', name: 5, kind: 'percent', starts_at: 'a' },
      offerRow({ id: 'long', name: 'ن'.repeat(900), ends_at: 12345 }),
    ] as never };
    h.tables.discount_offer_targets = { data: [{ offer_id: 'long', product_id: 'p1', node_id: null }] };
    const ctx = await loadOrderDiscountContext(order());
    expect(ctx.offers).toHaveLength(1);
    expect(ctx.offers[0].name).toHaveLength(200);
    expect(ctx.offers[0].ends_at).toBeNull();
  });
  it('target ids that are not ids are not sent anywhere', async () => {
    happy();
    h.tables.discount_offer_targets = { data: [{ offer_id: 'o1', product_id: 'x'.repeat(65), node_id: '' }, { offer_id: 'o1', product_id: null, node_id: null }] };
    const ctx = await loadOrderDiscountContext(order());
    expect(h.calls.some((c) => c.kind === 'rpc')).toBe(false);
    expect([...(ctx.offers[0].coverage ?? [])]).toEqual([]);
  });
});

describe('useOrderDiscounts (the query the page runs)', () => {
  const options = (o: OrderForDiscounts | null | undefined) => useOrderDiscounts(o) as unknown as {
    queryKey: unknown[]; enabled: boolean; retry: boolean; staleTime: number; queryFn: () => Promise<unknown>;
  };

  it('stays off until there is an order with lines', () => {
    expect(options(null).enabled).toBe(false);
    expect(options(undefined).enabled).toBe(false);
    expect(options(order({ order_items: [] })).enabled).toBe(false);
    expect(options(order()).enabled).toBe(true);
  });
  it('is asked again when the lines change (the customer edited the order), not otherwise', () => {
    const base = options(order()).queryKey;
    expect(options(order()).queryKey).toEqual(base);
    expect(options(order({ order_items: [{ id: 'i1', variant_id: 'v1', quantity: 12, price_per_item: 34 }] })).queryKey).not.toEqual(base);
    expect(options(order({ order_items: [{ id: 'i1', variant_id: 'v1', quantity: 11, price_per_item: 30 }] })).queryKey).not.toEqual(base);
    expect(options(order({ order_items: [{ id: 'i1', variant_id: 'v2', quantity: 11, price_per_item: 34 }] })).queryKey).not.toEqual(base);
    expect(options(order({ id: 'ORD-T-2' })).queryKey).not.toEqual(base);
  });
  it('does not retry a failing read on its own (the page is already showing what was charged)', () => {
    expect(options(order()).retry).toBe(false);
  });

  it.each(['product_variants', 'discount_offers', 'discount_offer_targets'])('a network failure on %s gives the empty answer, silently', async (table) => {
    happy(); h.tables[table] = { throws: true };
    const q = quiet();
    await expect(options(order()).queryFn()).resolves.toBeDefined();
    expect(q.total()).toBe(0);
  });
  it('the preview function throwing gives the empty answer, silently', async () => {
    happy(); h.rpc.throws = true;
    const q = quiet();
    const ctx = (await options(order()).queryFn()) as { offers: unknown[] };
    expect(ctx).toBe(EMPTY_DISCOUNT_CONTEXT);
    expect(q.total()).toBe(0);
  });
  it('even on success nothing about the order, a customer or a price is written to the console', async () => {
    happy();
    const q = quiet();
    await options(order()).queryFn();
    expect(q.total()).toBe(0);
  });
});

/* ───────────────────────── nothing secret, nothing unsafe in the code that ships ───────────────────────── */

describe('the shipped files are free of keys and unsafe patterns', () => {
  const files = [
    'src/lib/orderDiscounts.ts',
    'src/hooks/useOrderDiscounts.ts',
    'src/components/orders/OrderDetailsView.tsx',
    'src/lib/orderDetails.ts',
    'src/pages/Orders.tsx',
  ];
  const read = (f: string) => readFileSync(resolve(__dirname, '../..', f), 'utf8');
  const secretShapes: [string, RegExp][] = [
    ['a JWT (Supabase anon/service keys start eyJ)', /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
    ['a service-role mention', /service[_-]?role/i],
    ['a Stripe/Paymob/secret-style key', /\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{8,}/],
    ['an AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
    ['a private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ['a bearer token', /Bearer\s+[A-Za-z0-9._-]{20,}/],
    ['a Supabase project url with a key in it', /https:\/\/[a-z0-9]{20}\.supabase\.co[^\s'"]*(apikey|key)=/i],
    ['a password assignment', /(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*['"][^'"\s]{8,}['"]/i],
  ];
  const unsafe: [string, RegExp][] = [
    ['dangerouslySetInnerHTML', /dangerouslySetInnerHTML/],
    ['innerHTML', /\.innerHTML\s*=/],
    ['eval', /\beval\s*\(/],
    ['new Function', /new\s+Function\s*\(/],
    ['document.write', /document\.write\s*\(/],
  ];
  it.each(files)('%s has no secret-looking text', (f) => {
    const src = read(f);
    for (const [what, re] of secretShapes) expect(re.test(src), `${f} has ${what}`).toBe(false);
  });
  it.each(files)('%s has no unsafe DOM or code execution', (f) => {
    const src = read(f);
    for (const [what, re] of unsafe) expect(re.test(src), `${f} uses ${what}`).toBe(false);
  });
  it('the discount loader and the lib never write: no insert/update/upsert/delete/rpc other than the preview', () => {
    for (const f of ['src/lib/orderDiscounts.ts', 'src/hooks/useOrderDiscounts.ts']) {
      const src = read(f);
      expect(/\.(insert|update|upsert|delete)\s*\(/.test(src), f).toBe(false);
      const rpcs = [...src.matchAll(/\.rpc\(\s*'([a-z_]+)'/g)].map((m) => m[1]);
      expect(rpcs.every((n) => n === 'offer_preview')).toBe(true);
    }
  });
  it('the book link is built with encodeURIComponent, never by pasting the id into the address raw', () => {
    const src = read('src/components/orders/OrderDetailsView.tsx');
    expect(src).toMatch(/\/books\?book=\$\{encodeURIComponent\(item\.product_id\)\}/);
    expect(/\/books\?book=\$\{(?!encodeURIComponent)/.test(src)).toBe(false);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  result: { data: null as unknown, error: null as unknown },
  throwOnQuery: false,
  calls: [] as Array<[string, ...unknown[]]>,
}));

vi.mock('@/lib/supabase', () => {
  const chain: Record<string, unknown> = {};
  const rec = (name: string) => (...args: unknown[]) => { state.calls.push([name, ...args]); return chain; };
  chain.select = rec('select');
  chain.order = rec('order');
  chain.limit = rec('limit');
  chain.maybeSingle = () => { if (state.throwOnQuery) throw new Error('network down'); return Promise.resolve(state.result); };
  return { supabase: { from: (t: string) => { state.calls.push(['from', t]); return chain; } } };
});

import { cleanShopPhone, fetchShopPhone } from './invoiceShop';

beforeEach(() => { state.result = { data: null, error: null }; state.throwOnQuery = false; state.calls = []; });

describe('cleanShopPhone', () => {
  it.each([
    ['01000000000', '01000000000'],
    ['  0100   000 0000 ', '0100 000 0000'],
    ['+20 (10) 0000-0000', '+20 (10) 0000-0000'],
    ['٠١٠٠٠٠٠٠٠٠٠', '٠١٠٠٠٠٠٠٠٠٠'],
    ['<img src=x onerror=alert(1)>0101', '(1)0101'], // only number characters survive: no tag, no quote, no word
    ['tel: 0101"><b>', '0101'],
    ['', ''],
    ['   ', ''],
    ['abc', ''],
  ])('%j -> %j', (raw, out) => { expect(cleanShopPhone(raw)).toBe(out); });
  it('what is left can never be markup, whatever goes in', () => {
    const hostile = ['<script>alert(1)</script>', '"><svg onload=1>', "' onfocus='x", 'javascript:alert(1)', '&lt;b&gt;', '‮0101', '0101\n\t<b>'];
    for (const raw of hostile) expect(cleanShopPhone(raw)).toMatch(/^[\d+()\- ٠-٩]*$/);
  });
  it('is never longer than 30 characters', () => {
    expect(cleanShopPhone('1'.repeat(200))).toHaveLength(30);
  });
  it.each([[null], [undefined], [12345], [{}], [['0101']]])('a non-text (%j) gives nothing', (raw) => {
    expect(cleanShopPhone(raw)).toBe('');
  });
});

describe('fetchShopPhone', () => {
  it('reads store_phone of the latest store settings row, and only that column', async () => {
    state.result = { data: { store_phone: '0100 000 0000' }, error: null };
    expect(await fetchShopPhone()).toBe('0100 000 0000');
    expect(state.calls).toEqual([
      ['from', 'store_settings'],
      ['select', 'store_phone'],
      ['order', 'updated_at', { ascending: false }],
      ['limit', 1],
    ]);
  });
  it('cleans what it reads', async () => {
    state.result = { data: { store_phone: '<b>0100</b>' }, error: null };
    expect(await fetchShopPhone()).toBe('0100');
  });
  it('gives nothing (and never throws) when the row is missing, the column is empty, the query fails or the network is down', async () => {
    state.result = { data: null, error: null };
    expect(await fetchShopPhone()).toBe('');
    state.result = { data: { store_phone: null }, error: null };
    expect(await fetchShopPhone()).toBe('');
    state.result = { data: { store_phone: '0100' }, error: { message: 'rls' } };
    expect(await fetchShopPhone()).toBe('');
    state.throwOnQuery = true;
    expect(await fetchShopPhone()).toBe('');
  });
});

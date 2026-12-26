import { describe, expect, it } from 'vitest';
import type { Order } from '@/hooks/useOrders';
import { createHash } from 'node:crypto';
import { APP_STORES, STORE_LOGO_COLOURS, STORE_LOGO_PATHS, FIT_LEVELS, FIT_MIN_SCALE, FIT_SCRIPT, FIT_USABLE_HEIGHT_MM, QR_IMAGE, QR_TARGET, SHOP_STORE_LINK, addressLine, buildInvoiceHtml, invoiceFigures, invoiceNumberOf } from './invoice';

const order = (over: Partial<Order> = {}): Order => ({
  id: 'ORD-20260101-test01',
  status: 'جديد',
  total_price: 560,
  shipping_cost: 0,
  discount_amount: 0,
  payment_status: 'معلق',
  created_at: '2026-11-25T15:22:52.547389+00:00',
  updated_at: '2026-11-25T15:22:52.547389+00:00',
  shipping_address: { name: 'Test Guest Customer', phone: '01012345678', email: 'guest@example.com', governorate: 'القاهرة', city: 'مدينة نصر', street: 'شارع الاختبار ١', country: 'مصر' },
  order_items: [
    { id: 'i1', product_id: 'p1', variant_id: 'v1', quantity: 7, price_per_item: 20, discount_per_item: 0, is_digital: false,
      products: { id: 'p1', title: 'قواعد النحو', author: 'م', type: 'ورقي' }, product_variants: { id: 'v1', variant_name: 'غلاف عادي' } },
    { id: 'i2', product_id: 'p2', variant_id: null, quantity: 2, price_per_item: 100, discount_per_item: 15, is_digital: true,
      products: { id: 'p2', title: 'موسوعة <مهمة> & "أخرى"', author: 'م', type: 'رقمي' }, product_variants: null },
  ],
  countries: { name: 'مصر', currency_symbol: 'ج.م' },
  ...over,
});

describe('invoiceFigures', () => {
  it('a cash order\'s collection fee is its own row, outside the total without shipping', () => {
    const o = order({ total_price: 338.35, shipping_cost: 130, cod_fee: 3.35 });
    const f = invoiceFigures(o);
    expect([f.codFee, f.totalWithoutShipping, f.totalWithShipping]).toEqual([3.35, 205, 338.35]);
    expect(buildInvoiceHtml(o)).toContain('رسوم تحصيل');
    expect(buildInvoiceHtml(order())).not.toContain('رسوم تحصيل');
  });
  it('each line is quantity × (price − discount), and the lines add up', () => {
    const f = invoiceFigures(order());
    expect(f.lines.map((l) => l.total)).toEqual([140, 170]);
    expect(f.itemsTotal).toBe(310);
    expect(f.lines[0]).toMatchObject({ title: 'قواعد النحو', edition: 'غلاف عادي', kind: 'ورقي', qty: 7, unit: 20 });
    expect(f.lines[1]).toMatchObject({ kind: 'رقمي', edition: '', discount: 15 });
  });
  it('the totals with and without shipping follow the order\'s own figures', () => {
    const f = invoiceFigures(order({ total_price: 585, shipping_cost: 35, discount_amount: 10 }));
    expect(f.totalWithShipping).toBe(585);
    expect(f.totalWithoutShipping).toBe(550);
    expect(f.shipping).toBe(35);
    expect(f.orderDiscount).toBe(10);
  });
  it('an order with nothing odd in it: free shipping, no discount', () => {
    const f = invoiceFigures(order({ order_items: [], total_price: 0 }));
    expect(f.lines).toEqual([]);
    expect(f.totalWithShipping).toBe(0);
  });
  it('a deleted book still has a line', () => {
    const f = invoiceFigures(order({ order_items: [{ id: 'i', product_id: 'x', quantity: 1, price_per_item: 5, discount_per_item: 0, is_digital: false, products: null }] }));
    expect(f.lines[0].title).toBe('منتج محذوف');
  });
});

describe('addressLine', () => {
  it('joins what the customer wrote, in reading order', () => {
    expect(addressLine({ governorate: 'القاهرة', city: 'مدينة نصر', street: 'شارع 1', building: '4', floor: '2', apartment: '7' })).toBe('القاهرة، مدينة نصر، شارع 1، عمارة 4، دور 2، شقة 7');
    expect(addressLine(null)).toBe('');
  });
});

describe('buildInvoiceHtml', () => {
  const html = buildInvoiceHtml(order());
  it('has the customer, the address, the phone, the lines and both totals', () => {
    for (const text of ['Test Guest Customer', '01012345678', 'guest@example.com', 'القاهرة، مدينة نصر', 'قواعد النحو', 'الطبعة: غلاف عادي', 'الإجمالي بدون الشحن', 'الإجمالي بالشحن', 'مجاني', 'ORD-20260101-test01']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('560 ج.م');
    expect(html).toContain('140 ج.م');
  });
  it('is a right-to-left A4 page', () => {
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('size: A4 portrait');
  });
  it('never lets a name or a title become markup', () => {
    expect(html).toContain('موسوعة &lt;مهمة&gt; &amp; &quot;أخرى&quot;');
    expect(html).not.toContain('<مهمة>');
    const hostile = buildInvoiceHtml(order({ shipping_address: { name: '<script>alert(1)</script>' } }));
    expect(hostile).not.toContain('<script>alert(1)</script>');
  });
  it('shows the shipping cost and the coupon when there are any', () => {
    const paid = buildInvoiceHtml(order({ total_price: 585, shipping_cost: 35, discount_amount: 10, coupons: { code: 'WELCOME' } }));
    expect(paid).toContain('35 ج.م');
    expect(paid).toContain('خصم الكوبون (WELCOME)');
    expect(paid).not.toContain('>مجاني<');
  });
});

describe('the brand frieze', () => {
  const html = buildInvoiceHtml(order());
  it('draws the crescent pattern as two vector strips from one shared definition, not as a background that can be cut', () => {
    expect(html.match(/<pattern id="daf-row"/g)).toHaveLength(1);
    expect(html.match(/<svg class="frieze[^"]*"/g)).toHaveLength(2);
    expect(html).not.toContain('brand-pattern.svg');
    expect(html).toContain('fill="url(#daf-row)"');
  });
  it('each strip is cut on the artwork\'s own edges: 8 tiles (32 motifs) on top, 12 tiles at the foot', () => {
    // viewBox width = (tiles - 1) * 226.8 + last drawn x - first drawn x
    expect(html).toContain('viewBox="2.3 1.45 1810.70 65.22"');
    expect(html).toContain('viewBox="2.3 1.45 2717.90 65.22"');
  });
});

describe('invoice number (separate from the order number)', () => {
  const fieldOf = (html: string, testId: string) => new RegExp(`data-testid="${testId}">([^<]*)<`).exec(html)?.[1];

  it('with no number typed, the invoice number is the order number', () => {
    expect(invoiceNumberOf({ id: 'ORD-1' })).toBe('ORD-1');
    expect(invoiceNumberOf({ id: 'ORD-1', invoice_number: null })).toBe('ORD-1');
    expect(invoiceNumberOf({ id: 'ORD-1', invoice_number: '   ' })).toBe('ORD-1');
  });
  it('a typed number wins, trimmed', () => {
    expect(invoiceNumberOf({ id: 'ORD-1', invoice_number: '  INV-2026-014 ' })).toBe('INV-2026-014');
  });
  it('the page prints both: the invoice number and, in its own field, the order number', () => {
    const html = buildInvoiceHtml(order({ invoice_number: 'INV-2026-014' }));
    expect(fieldOf(html, 'invoice-number')).toBe('INV-2026-014');
    expect(fieldOf(html, 'invoice-order-number')).toBe('ORD-20260101-test01');
    expect(html).toContain('رقم الفاتورة');
    expect(html).toContain('رقم الطلب');
    expect(html).toContain('<title>فاتورة INV-2026-014</title>');
  });
  it('with none typed both fields show the order number', () => {
    const html = buildInvoiceHtml(order());
    expect(fieldOf(html, 'invoice-number')).toBe('ORD-20260101-test01');
    expect(fieldOf(html, 'invoice-order-number')).toBe('ORD-20260101-test01');
  });
  it('a typed number can never become markup', () => {
    const html = buildInvoiceHtml(order({ invoice_number: '<img src=x onerror=1>' }));
    expect(html).not.toContain('<img src=x');
    expect(fieldOf(html, 'invoice-number')).toContain('&lt;img');
  });
});

describe('the contact box (bottom right, beside the totals)', () => {
  const html = buildInvoiceHtml(order(), { shopPhone: '0100 000 0000' });
  const textOf = (testId: string) => new RegExp(`data-testid="${testId}"[^>]*>([^<]*)<`).exec(html)?.[1];
  const box = /<aside class="contact"[\s\S]*?<\/aside>/.exec(html)?.[0] ?? '';

  it('sits in one row with the totals, the contact box first (the right-hand side of a right-to-left page)', () => {
    const row = /<div class="summary">([\s\S]*?)<div class="totals">/.exec(html)?.[1] ?? '';
    expect(row).toContain('<aside class="contact"');
    expect(html.indexOf('<aside class="contact"')).toBeLessThan(html.indexOf('class="totals"'));
    expect(html.match(/<aside class="contact"/g)).toHaveLength(1);
  });
  it('says «للاستفسار وخدمة العملاء», then the phone and the store link, then the QR card, then the app line and the badges, in that order', () => {
    expect(box).toContain('<h2>للاستفسار وخدمة العملاء</h2>');
    const at = (t: string) => box.indexOf(t);
    expect(at('<h2>')).toBeLessThan(at('invoice-contact-phone'));
    expect(at('invoice-contact-phone')).toBeLessThan(at('invoice-contact-site'));
    expect(at('invoice-contact-site')).toBeLessThan(at('class="qrcard"'));
    expect(at('class="qrcard"')).toBeLessThan(at('class="getapp"'));
    expect(at('class="getapp"')).toBeLessThan(at('class="badges"'));
  });
  it('prints the website phone and the store link, each with its icon', () => {
    expect(textOf('invoice-contact-phone')).toBe('0100 000 0000');
    expect(SHOP_STORE_LINK).toBe('darolfath.com/store');
    expect(textOf('invoice-contact-site')).toBe('darolfath.com/store');
    expect(box.match(/class="ico2"/g)).toHaveLength(2);
  });
  it('the phone row is left out when the store has no phone (never an empty row, never a made-up number); the link stays', () => {
    for (const phone of [undefined, '', '   ', 'abc', null as unknown as string]) {
      const bare = buildInvoiceHtml(order(), { shopPhone: phone });
      expect(bare).not.toContain('invoice-contact-phone');
      expect(bare.match(/class="ico2"/g)).toHaveLength(1);
      expect(bare).toContain('invoice-contact-site');
    }
  });
  it('a phone is cleaned and can never become markup', () => {
    const hostile = buildInvoiceHtml(order(), { shopPhone: '<script>alert(1)</script>0100' });
    expect(hostile).not.toContain('<script>alert(1)</script>');
    expect(/data-testid="invoice-contact-phone">([^<]*)</.exec(hostile)?.[1]).toBe('(1)0100');
  });
  it('the QR card: the words first (so the code sits on the left of a right-to-left page), then the owner\'s own branded code', () => {
    const card = /<div class="qrcard"[\s\S]*?<\/div>\s*<\/div>/.exec(box)?.[0] ?? '';
    expect(card).toContain('<b>امسح الكود واكتشف إصداراتنا</b>');
    expect(card).toContain('وحمّل التطبيق الخاص بنا');
    expect(card.indexOf('class="qrtext"')).toBeLessThan(card.indexOf('class="qrbox"'));
    expect(QR_IMAGE).toBe('/branding/qr-darolfath.svg');
    expect(QR_TARGET).toBe('https://darolfath.com/ar');
    expect(card).toContain(`data-testid="invoice-qr" data-url="${QR_TARGET}"`);
    expect(card).toContain(`<img class="qr" src="${QR_IMAGE}" alt="رمز QR لموقع دار الفتح" />`);
    expect(box).toContain('حمّل تطبيق دار الفتح وتصفّح إصداراتنا الإلكترونية');
  });
  it('is one picture of the code, not a drawing made here (the old generated code is gone)', () => {
    expect(box.match(/<img /g)).toHaveLength(1);
    expect(box).not.toContain('<svg class="qr"');
  });
  it('shows three badges, Apple then Google then Huawei, each as a small first line and the store name', () => {
    expect(APP_STORES.map((x) => [x.key, x.line, x.name])).toEqual([
      ['apple', 'Download on the', 'App Store'],
      ['google', 'GET IT ON', 'Google Play'],
      ['huawei', 'EXPLORE IT ON', 'AppGallery'],
    ]);
    const badges = [...box.matchAll(/<span class="badge" data-store="(\w+)">[\s\S]*?<small>([^<]+)<\/small><b>([^<]+)<\/b>/g)].map((m) => [m[1], m[2], m[3]]);
    expect(badges).toEqual(APP_STORES.map((x) => [x.key, x.line, x.name]));
  });
  it('each badge has its own company logo beside its name: the apple, the Google Play triangle, the Huawei flower', () => {
    const badge = (key: string) => new RegExp(`<span class="badge" data-store="${key}">(<svg class="logo"[\\s\\S]*?</svg>)<span class="bt">`).exec(box)?.[1] ?? '';
    const fills = (svg: string) => [...svg.matchAll(/<path fill="(#[0-9A-F]{6})" d="([^"]+)"\/>/g)].map((m) => [m[1], m[2]]);
    const apple = fills(badge('apple'));
    expect(apple).toEqual([[STORE_LOGO_COLOURS.apple, STORE_LOGO_PATHS.apple]]);
    const google = fills(badge('google'));
    expect(google.map((g) => g[0])).toEqual([STORE_LOGO_COLOURS.googleBlue, STORE_LOGO_COLOURS.googleGreen, STORE_LOGO_COLOURS.googleYellow, STORE_LOGO_COLOURS.googleRed]);
    expect(new Set(google.map((g) => g[0])).size).toBe(4); // four pieces, four different colours
    expect(google.map((g) => g[1])).toEqual([STORE_LOGO_PATHS.googleBlue, STORE_LOGO_PATHS.googleGreen, STORE_LOGO_PATHS.googleYellow, STORE_LOGO_PATHS.googleRed]);
    expect(fills(badge('huawei'))).toEqual([[STORE_LOGO_COLOURS.huawei, STORE_LOGO_PATHS.huawei]]);
    for (const key of ['apple', 'google', 'huawei']) expect(badge(key)).toContain('viewBox="0 0 24 24" aria-hidden="true"');
    expect(box.match(/<svg class="logo"/g)).toHaveLength(3);
  });
  it('the logo shapes are exactly the ones taken from Simple Icons (a changed or redrawn logo fails here)', () => {
    const sha = (t: string) => createHash('sha256').update(t).digest('hex');
    expect(sha(STORE_LOGO_PATHS.apple)).toBe('1fec640b1cda6f0aa44b59ad34554a3e827a5c1cd494c2d1a2855dad2d7643cb');
    expect(sha(STORE_LOGO_PATHS.huawei)).toBe('0f158b49ec9e37520d77e8b121a9e21021b94c8b72b00f88a6d61585ae7bd33c');
    expect(sha([STORE_LOGO_PATHS.googleBlue, STORE_LOGO_PATHS.googleGreen, STORE_LOGO_PATHS.googleYellow, STORE_LOGO_PATHS.googleRed].join('|'))).toBe('029aa06b4267b830a2abbbc18e6e536a61f11060894c275c1eae67239ba3c13e');
  });
  it('the logos are drawn on the badge itself: no picture file, no outside address', () => {
    for (const logo of box.match(/<svg class="logo"[\s\S]*?<\/svg>/g) ?? []) expect(logo).not.toMatch(/<image|href=|src=|url\(|<style|<script/);
  });
  it('the QR address itself is not printed as words (the store link is the only address in words)', () => {
    const shown = box.replace(/data-url="[^"]*"/, '').replace(/xmlns="[^"]*"/g, '');
    expect(shown.match(/darolfath/gi)).toHaveLength(2); // darolfath.com/store, and the picture's own file name
    expect(shown).not.toMatch(/https?:\/\//);
  });
  it('is plain markup and one local picture: no link, no remote picture, no script', () => {
    expect(box).not.toMatch(/href=|url\(|<script/);
    expect([...box.matchAll(/src="([^"]*)"/g)].map((m) => m[1])).toEqual([QR_IMAGE]);
  });
  it('is printed whatever the order holds (no items, a long note)', () => {
    for (const o of [order({ order_items: [] }), order({ notes: 'ملاحظة '.repeat(200) })]) {
      expect(buildInvoiceHtml(o)).toContain('data-testid="invoice-qr"');
    }
  });
});

/** Runs the page's own fit script against a pretend page whose height we control, and reports what it chose. */
function runFit(heightAt: (level: number, zoom: number) => number, cap = 1002) {
  const attrs: Record<string, string> = {};
  const sheet = { style: {} as Record<string, string> };
  const listeners: Record<string, () => void> = {};
  const page = { getBoundingClientRect: () => ({ height: heightAt(Number(attrs['data-density'] ?? 0), Number(sheet.style.zoom || 1)) }) };
  const probe = { getBoundingClientRect: () => ({ height: cap }) };
  const els: Record<string, unknown> = { '.page': page, '.sheet': sheet, '.cap': probe };
  const vars: Record<string, string> = {};
  const doc = { documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v; }, style: { setProperty: (k: string, v: string) => { vars[k] = v; } } }, querySelector: (q: string) => els[q] ?? null };
  const win = { addEventListener: (ev: string, fn: () => void) => { listeners[ev] = fn; } };
  new Function('document', 'window', FIT_SCRIPT)(doc, win);
  return { attrs, sheet, vars, listeners, used: () => page.getBoundingClientRect().height };
}
/** A page that is `h0` tall at the normal layout, and loses height as the denser layouts and the zoom kick in (like the real one). */
const pageOf = (h0: number) => (level: number, zoom: number) => h0 * [1, 0.88, 0.74][level] * zoom;

describe('one page, however big the order (the fit script printed with the invoice)', () => {
  it('is one script, a hidden measuring bar of the usable A4 height, and denser layouts the script can switch on', () => {
    const html = buildInvoiceHtml(order());
    expect(html.match(/<script>/g)).toHaveLength(1);
    expect(html).toContain('<div class="cap" aria-hidden="true"></div>');
    expect(html).toContain(`.cap { height: ${FIT_USABLE_HEIGHT_MM}mm;`);
    expect(html).toContain('html[data-density="1"]');
    expect(html).toContain('html[data-density="2"]');
    expect(FIT_USABLE_HEIGHT_MM).toBeLessThanOrEqual(297 - 12 - 16); // the A4 page less its margins
    expect(() => new Function('document', 'window', FIT_SCRIPT)).not.toThrow(); // valid JavaScript
    expect(FIT_SCRIPT).not.toMatch(/fetch|XMLHttpRequest|import\(|eval\(|innerHTML|document\.write|localStorage/);
    expect(html).toContain('width: calc(var(--qr) / var(--z, 1))'); // the code keeps its printed size under the zoom
  });
  it('the sheet lives inside a page exactly as wide as the printable area', () => {
    const html = buildInvoiceHtml(order());
    expect(html).toContain('.page { width: 186mm;'); // 210 - 12 - 12
    expect(html.indexOf('<div class="page"><div class="sheet">')).toBeLessThan(html.indexOf('<header class="head">'));
    expect(html.indexOf('</div></div>\n  <script>')).toBeGreaterThan(html.indexOf('class="thanks"'));
  });
  it('a short order is left exactly as designed: normal layout, no zoom', () => {
    const r = runFit(pageOf(800));
    expect(r.attrs).toMatchObject({ 'data-density': '0', 'data-scale': '1', 'data-fit': 'one-page' });
    expect(r.sheet.style.zoom).toBe('');
    expect(r.vars['--z']).toBe('1');
  });
  it('takes the gentlest step that fits: first the tighter layouts, and only then a shrink', () => {
    expect(runFit(pageOf(1100)).attrs).toMatchObject({ 'data-density': '1', 'data-scale': '1', 'data-fit': 'one-page' }); // 1100*0.88 = 968
    expect(runFit(pageOf(1300)).attrs).toMatchObject({ 'data-density': '2', 'data-scale': '1', 'data-fit': 'one-page' }); // 1300*0.74 = 962
    const shrunk = runFit(pageOf(1500)); // 1500*0.74 = 1110 > 1002: needs a zoom of about 0.9
    expect(shrunk.attrs['data-density']).toBe('2');
    expect(Number(shrunk.attrs['data-scale'])).toBeGreaterThan(0.85);
    expect(Number(shrunk.attrs['data-scale'])).toBeLessThan(0.95);
    expect(shrunk.attrs['data-fit']).toBe('one-page');
    expect(shrunk.used()).toBeLessThanOrEqual(1002);
    // the zoom is published to the stylesheet, so the QR code can keep its printed size instead of shrinking with the page
    expect(Number(shrunk.vars['--z'])).toBe(Number(shrunk.sheet.style.zoom));
    expect(Number(shrunk.vars['--z'])).toBeLessThan(1);
  });
  it('never shrinks below the smallest readable size; a bigger order than that honestly runs on to a second page', () => {
    const r = runFit(pageOf(3000));
    expect(Number(r.attrs['data-scale'])).toBe(FIT_MIN_SCALE);
    expect(r.attrs['data-fit']).toBe('overflow');
    expect(Number(r.sheet.style.zoom)).toBeGreaterThanOrEqual(FIT_MIN_SCALE);
  });
  it('fuzz: 5000 random pages: it claims one page only when the page really is that short, never goes below the minimum, never gentler for a bigger order', () => {
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const sorted = Array.from({ length: 5000 }, () => 300 + rnd() * 3500).sort((a, b) => a - b);
    for (const h0 of sorted) {
      // each order wraps a little differently: the density factors wobble around the ideal ones
      const f1 = 0.8 + rnd() * 0.15, f2 = 0.65 + rnd() * 0.15;
      const r = runFit((lvl, z) => h0 * [1, f1, f2][lvl] * z);
      const level = Number(r.attrs['data-density']);
      const scale = Number(r.sheet.style.zoom || 1);
      expect(level).toBeLessThan(FIT_LEVELS);
      expect(scale).toBeGreaterThanOrEqual(FIT_MIN_SCALE - 1e-9);
      expect(scale).toBeLessThanOrEqual(1);
      if (r.attrs['data-fit'] === 'one-page') expect(r.used()).toBeLessThanOrEqual(1002 + 1e-6);
      else expect(r.used()).toBeGreaterThan(1002);
      if (h0 <= 1002) expect(r.attrs).toMatchObject({ 'data-density': '0', 'data-fit': 'one-page' }); // never touched when it already fits
    }
  });
  it('a bigger order is never given a gentler layout than a smaller one (same wrapping behaviour)', () => {
    let last = -1;
    for (let h0 = 400; h0 <= 3600; h0 += 7) {
      const r = runFit(pageOf(h0));
      const strength = Number(r.attrs['data-density']) + (1 - Number(r.sheet.style.zoom || 1));
      expect(strength).toBeGreaterThanOrEqual(last - 1e-9);
      last = strength;
    }
  });
  it('measures again before printing (the fonts may have changed the heights), and goes back to the normal layout first', () => {
    let h0 = 1300;
    const r = runFit((lvl, z) => h0 * [1, 0.88, 0.74][lvl] * z);
    expect(r.attrs['data-density']).toBe('2');
    h0 = 700; // the order shrank (or the fonts arrived and the lines wrapped less)
    r.listeners.beforeprint();
    expect(r.attrs).toMatchObject({ 'data-density': '0', 'data-scale': '1', 'data-fit': 'one-page' });
    expect(r.sheet.style.zoom).toBe('');
    expect(r.vars['--z']).toBe('1');
  });
  it('does nothing (and does not throw) when the page is not laid out yet or its parts are missing', () => {
    const hidden = runFit(() => 5000, 0);
    expect(hidden.attrs).toEqual({});
    expect(hidden.vars).toEqual({}); // nothing is published either
    expect(hidden.sheet.style.zoom).toBeUndefined();
    const els: Record<string, unknown> = {};
    expect(() => new Function('document', 'window', FIT_SCRIPT)({ documentElement: { setAttribute() {} }, querySelector: (q: string) => els[q] ?? null }, { addEventListener() {} })).not.toThrow();
  });
});

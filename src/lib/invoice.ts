// The invoice of one order: a clean A4 page (the shop's header, the customer and address, every line with its book, edition, type,
// quantity and price, the totals with and without shipping) that opens the browser's print window straight away, where «Save as PDF»
// gives the file (the same way the dashboard's reports are made: Arabic stays shaped and selectable). The builder is pure.
import type { Order, OrderItem } from '@/hooks/useOrders';
import { fmtDateTime } from '@/lib/reports/format';
import { printHtml } from '@/lib/reports/pdf';
import { escapeHtml } from '@/lib/utils';
import { patternDefsSvg, patternStripSvg } from '@/lib/invoicePattern';
import { qrSvg } from '@/lib/invoiceQr';
import { cleanShopPhone, fetchShopPhone } from '@/lib/invoiceShop';

const esc = escapeHtml;

export interface InvoiceLine {
  no: number;
  title: string;
  /** the edition's name (for example «غلاف فاخر»), when the book has one */
  edition: string;
  /** «ورقي» or «رقمي» */
  kind: string;
  qty: number;
  /** the price of one copy before its discount */
  unit: number;
  /** the discount on one copy */
  discount: number;
  /** quantity × (price − discount) */
  total: number;
  /** a set's books, one line each («عنوان × 3») */
  components: string[];
}

export interface InvoiceFigures {
  lines: InvoiceLine[];
  /** the lines added up */
  itemsTotal: number;
  /** what a coupon took off the order */
  orderDiscount: number;
  shipping: number;
  /** the order's total without the shipping */
  totalWithoutShipping: number;
  /** the order's total as the customer pays it */
  totalWithShipping: number;
}

const num = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const lineOf = (item: OrderItem, index: number): InvoiceLine => {
  const unit = num(item.price_per_item);
  const discount = num(item.discount_per_item);
  const qty = num(item.quantity);
  return {
    no: index + 1,
    title: item.products?.title?.trim() || 'منتج محذوف',
    edition: item.product_variants?.variant_name?.trim() ?? '',
    kind: item.is_digital ? 'رقمي' : 'ورقي',
    qty,
    unit,
    discount,
    total: (unit - discount) * qty,
    components: (item.order_item_components ?? []).map((c) => `${c.title}${c.variant_name ? ` (${c.variant_name})` : ''} × ${num(c.quantity)}`),
  };
};

/** The numbers on the invoice, worked out from the order the same way the order window shows them. */
export function invoiceFigures(order: Pick<Order, 'order_items' | 'shipping_cost' | 'discount_amount' | 'total_price'>): InvoiceFigures {
  const lines = (order.order_items ?? []).map(lineOf);
  const shipping = num(order.shipping_cost);
  const totalWithShipping = num(order.total_price);
  return {
    lines,
    itemsTotal: lines.reduce((sum, l) => sum + l.total, 0),
    orderDiscount: num(order.discount_amount),
    shipping,
    totalWithoutShipping: totalWithShipping - shipping,
    totalWithShipping,
  };
}

/** The customer's address as one readable line. */
export function addressLine(address: Order['shipping_address']): string {
  if (!address) return '';
  const parts = [
    address.governorate, address.city, address.street,
    address.building ? `عمارة ${address.building}` : '', address.floor ? `دور ${address.floor}` : '', address.apartment ? `شقة ${address.apartment}` : '',
  ];
  return parts.map((p) => (p ?? '').toString().trim()).filter(Boolean).join('، ');
}

const money = (value: number, currency: string) =>
  `${value.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(value) ? 0 : 2 })} ${currency}`;

const PAYMENT_STATUS_TONE: Record<string, string> = { 'مدفوع': 'good', 'معلق': 'warn', 'فشل': 'bad', 'مسترد': 'muted' };

/** The shop's main address: the QR code on the invoice opens it. */
export const SHOP_SITE = 'https://darolfath.com';
/** The shop's own page, printed in the box as the store link (the QR opens the main address, where the app links are). */
export const SHOP_STORE_LINK = 'darolfath.com/store';

export interface InvoiceOptions {
  /** where the shop's logo is served from (the dashboard's own copy by default) */
  logoUrl?: string;
  /** the shop's public phone, as written in the store settings (the one the website shows); none = the phone row is left out */
  shopPhone?: string;
}

/**
 * The invoice is meant to be ONE page, however big the order. Once the page is laid out (at its real printed width) a small script
 * measures it against the usable height of an A4 page and takes the gentlest step that fits: normal, then two tighter layouts
 * (smaller spacing, the pattern strips and the big thank-you dropped), then a proportional shrink down to MIN_SCALE. Only an order
 * too big even for that runs on to a second page. It sets `data-density` (0-2), `data-scale` and `data-fit` ("one-page" or "overflow")
 * on <html>. Measured in the page itself, so wrapping titles, long addresses and notes are all accounted for.
 */
export const FIT_MIN_SCALE = 0.72;
export const FIT_LEVELS = 3;
/** The usable height of an A4 page (297 - 12 top - 16 bottom) less a little room, so rounding never spills a last line onto page two. */
export const FIT_USABLE_HEIGHT_MM = 265;

export const FIT_SCRIPT = `(function () {
  var MIN = ${FIT_MIN_SCALE}, LEVELS = ${FIT_LEVELS};
  var root = document.documentElement;
  var page = document.querySelector('.page');
  var sheet = document.querySelector('.sheet');
  var probe = document.querySelector('.cap');
  if (!page || !sheet || !probe) return;
  function cap() { return probe.getBoundingClientRect().height; }
  function used() { return page.getBoundingClientRect().height; }
  function apply(level, z) {
    root.setAttribute('data-density', String(level));
    root.setAttribute('data-scale', String(Math.round(z * 100) / 100));
    // zoom keeps the sheet exactly as wide as the page, so the same words simply get more room on each line
    sheet.style.zoom = z === 1 ? '' : String(z);
  }
  function fit() {
    var c = cap();
    if (!(c > 0)) return;
    var level = 0;
    apply(0, 1);
    while (used() > c && level < LEVELS - 1) { level++; apply(level, 1); }
    var z = 1;
    for (var i = 0; i < 10 && used() > c && z > MIN; i++) {
      z = Math.max(MIN, z * c / used() * 0.995);
      apply(level, z);
    }
    root.setAttribute('data-fit', used() <= c ? 'one-page' : 'overflow');
  }
  fit();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
  window.addEventListener('beforeprint', fit);
})();`;

/** The stores the app is on, in print order, as the badge reads: a small first line and the store's name. Plain text, not the stores' own artwork. */
export const APP_STORES = [
  { key: 'apple', line: 'Download on the', name: 'App Store' },
  { key: 'google', line: 'GET IT ON', name: 'Google Play' },
  { key: 'huawei', line: 'EXPLORE IT ON', name: 'AppGallery' },
] as const;

const PHONE_ICON = '<svg class="ico2" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6.6 3.5h2.7l1.4 4-1.8 1.3a11 11 0 0 0 5.8 5.8l1.3-1.8 4 1.4v2.7a2 2 0 0 1-2.2 2A15.5 15.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
const GLOBE_ICON = '<svg class="ico2" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.9 5.2 3.9 8.5s-1.3 6.1-3.9 8.5c-2.6-2.4-3.9-5.2-3.9-8.5S9.4 5.9 12 3.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
const DOWNLOAD_ICON = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="3" width="18" height="18" rx="4.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 7.2v7.3M8.7 11.6l3.3 3.3 3.3-3.3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/**
 * The invoice's own number: the one typed in the order window, or the order number when none was typed (blank counts as none).
 * The order number is always printed too, in its own field, so the two can never be mixed up.
 */
export function invoiceNumberOf(order: { id: string; invoice_number?: string | null }): string {
  const typed = (order.invoice_number ?? '').trim();
  return typed || order.id;
}

export function buildInvoiceHtml(order: Order, options: InvoiceOptions = {}): string {
  const f = invoiceFigures(order);
  const currency = order.countries?.currency_symbol ?? 'ج.م';
  const address = order.shipping_address ?? null;
  const customerName = address?.name?.trim() || order.profiles?.full_name?.trim() || 'عميل';
  const phone = address?.phone?.trim() || order.profiles?.phone?.trim() || '';
  const email = address?.email?.trim() || '';
  const date = fmtDateTime(new Date(order.created_at));
  const logo = options.logoUrl ?? '/branding/logo-horizontal.svg';
  const paymentName = order.payment_methods?.method_name ?? '';
  const paymentTone = PAYMENT_STATUS_TONE[order.payment_status] ?? 'muted';

  const rows = f.lines.length
    ? f.lines.map((l) => `<tr>
        <td class="n">${l.no}</td>
        <td class="item"><b>${esc(l.title)}</b>${l.edition ? `<span class="sub ed">الطبعة: ${esc(l.edition)}</span>` : ''}${l.components.length ? `<span class="sub">يحتوي: ${esc(l.components.join('، '))}</span>` : ''}</td>
        <td class="n"><span class="kind ${l.kind === 'رقمي' ? 'digital' : 'paper'}">${esc(l.kind)}</span></td>
        <td class="n qty">${l.qty}</td>
        <td class="n">${esc(money(l.unit, currency))}</td>
        <td class="n">${l.discount > 0 ? esc(money(l.discount, currency)) : '—'}</td>
        <td class="n strong">${esc(money(l.total, currency))}</td>
      </tr>`).join('')
    : `<tr><td class="empty" colspan="7">مفيش أصناف في الطلب ده</td></tr>`;

  const trow = (cls: string, label: string, value: string) => `<div class="trow${cls ? ` ${cls}` : ''}"><span>${label}</span><b>${value}</b></div>`;
  const totalRows = [
    trow('', 'إجمالي الأصناف', esc(money(f.itemsTotal, currency))),
    f.orderDiscount > 0 ? trow('minus', `خصم الكوبون${order.coupons?.code ? ` (${esc(order.coupons.code)})` : ''}`, `- ${esc(money(f.orderDiscount, currency))}`) : '',
    trow('sub-total', 'الإجمالي بدون الشحن', esc(money(f.totalWithoutShipping, currency))),
    trow('', 'الشحن', f.shipping > 0 ? esc(money(f.shipping, currency)) : 'مجاني'),
    trow('grand', 'الإجمالي بالشحن', esc(money(f.totalWithShipping, currency))),
  ].join('');

  const invoiceNo = invoiceNumberOf(order);
  const title = `فاتورة ${invoiceNo}`;
  const customerLines = [
    `<div class="kv"><span>الاسم</span><b>${esc(customerName)}</b></div>`,
    phone ? `<div class="kv"><span>رقم الهاتف</span><b><span class="ltr">${esc(phone)}</span></b></div>` : '',
    email ? `<div class="kv"><span>البريد</span><b><span class="ltr">${esc(email)}</span></b></div>` : '',
    addressLine(address) ? `<div class="kv"><span>العنوان</span><b>${esc(addressLine(address))}${address?.country ? `، ${esc(address.country)}` : ''}</b></div>` : '',
    address?.notes?.trim() ? `<div class="kv"><span>ملاحظات</span><b>${esc(address.notes)}</b></div>` : '',
  ].join('');
  const orderLines = [
    `<div class="kv"><span>حالة الطلب</span><b>${esc(order.status)}</b></div>`,
    `<div class="kv"><span>الدفع</span><b>${esc(paymentName || '—')} <span class="pill ${paymentTone}">${esc(order.payment_status)}</span></b></div>`,
    order.shipping_companies?.company_name ? `<div class="kv"><span>شركة الشحن</span><b>${esc(order.shipping_companies.company_name)}</b></div>` : '',
    order.tracking_number ? `<div class="kv"><span>رقم التتبع</span><b><span class="ltr">${esc(order.tracking_number)}</span></b></div>` : '',
  ].join('');

  // the box at the foot, on the right: the QR card (navy, the code on the left of the words, as the owner's examples show), then the app badges
  const shopPhone = cleanShopPhone(options.shopPhone);
  const contactBox = `<aside class="contact" data-testid="invoice-contact">
      <h2>للاستفسار وخدمة العملاء</h2>
      <div class="reach">
        ${shopPhone ? `<div class="row">${PHONE_ICON}<b class="ltr" data-testid="invoice-contact-phone">${esc(shopPhone)}</b></div>` : ''}
        <div class="row">${GLOBE_ICON}<b class="ltr" data-testid="invoice-contact-site">${SHOP_STORE_LINK}</b></div>
      </div>
      <div class="qrcard" data-testid="invoice-qrcard">
        <div class="qrtext"><b>امسح الكود واكتشف إصداراتنا</b><span>وحمّل التطبيق الخاص بنا</span></div>
        <div class="qrbox" data-testid="invoice-qr" data-url="${SHOP_SITE}">${qrSvg(SHOP_SITE, 'رمز QR لموقع دار الفتح')}</div>
      </div>
      <p class="getapp">حمّل تطبيق دار الفتح وتصفّح إصداراتنا الإلكترونية</p>
      <div class="badges">${APP_STORES.map((st) => `<span class="badge" data-store="${st.key}">${DOWNLOAD_ICON}<span class="bt"><small>${st.line}</small><b>${st.name}</b></span></span>`).join('')}</div>
    </aside>`;

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8" />
<title>${esc(title)}</title>
<style>
  /* the house fonts, the same files the dashboard and the website serve */
  @font-face { font-family: 'DIN Next LT Arabic'; src: url('/fonts/din-next-arabic-400.woff2') format('woff2'); font-weight: 400; font-display: block; }
  @font-face { font-family: 'DIN Next LT Arabic'; src: url('/fonts/din-next-arabic-500.woff2') format('woff2'); font-weight: 500; font-display: block; }
  @font-face { font-family: 'DIN Next LT Arabic'; src: url('/fonts/din-next-arabic-700.woff2') format('woff2'); font-weight: 600 700; font-display: block; }
  @font-face { font-family: 'DIN Next LT Arabic'; src: url('/fonts/din-next-arabic-800.woff2') format('woff2'); font-weight: 800 900; font-display: block; }
  @font-face { font-family: 'Bahij TheSansArabic'; src: url('/fonts/bahij-400.woff2') format('woff2'); font-weight: 300 500; font-display: block; }
  @font-face { font-family: 'Bahij TheSansArabic'; src: url('/fonts/bahij-600.woff2') format('woff2'); font-weight: 600; font-display: block; }
  @font-face { font-family: 'Bahij TheSansArabic'; src: url('/fonts/bahij-700.woff2') format('woff2'); font-weight: 700 900; font-display: block; }
  @page {
    size: A4 portrait; margin: 12mm 12mm 16mm;
    @bottom-left { content: "صفحة " counter(page) " من " counter(pages); font: 8.5px 'Bahij TheSansArabic', Tahoma, sans-serif; color: #6B7F86; }
    @bottom-right { content: "دار الفتح للنشر والتوزيع"; font: 8.5px 'Bahij TheSansArabic', Tahoma, sans-serif; color: #6B7F86; }
  }
  :root { --navy:#054180; --teal:#2AA3AB; --green:#067E70; --mint:#DAE8E6; --mint-soft:#F1F7F6; --ink:#17323F; --muted:#5E767E; --line:#D9E6E4; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: 'Bahij TheSansArabic', 'DIN Next LT Arabic', Tahoma, Arial, sans-serif; color: var(--ink); font-size: 11px; line-height: 1.65; background: #fff; }
  .num, .kv .ltr, td.n, .trow b, .meta b, .head .en { font-family: 'DIN Next LT Arabic', 'Bahij TheSansArabic', Tahoma, sans-serif; }

  /* top: the crescent frieze, then the lockup on the right and the title on the left */
  /* the crescent pattern: one whole row, drawn as vector (see invoicePattern.ts), so a strip never cuts through a motif */
  .frieze { display: block; width: 100%; height: auto; background: var(--mint-soft); opacity: .75; }
  .frieze.foot { margin-top: 12px; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 4px 12px; }
  .head img { height: 15mm; width: auto; display: block; }
  .head .title { text-align: left; }
  .head h1 { font-family: 'DIN Next LT Arabic', 'Bahij TheSansArabic', Tahoma, sans-serif; font-size: 30px; font-weight: 800; line-height: 1.05; color: var(--navy); }
  .head .en { display: block; margin-top: 3px; font-size: 9.5px; font-weight: 700; letter-spacing: 3.2px; color: var(--teal); text-transform: uppercase; }
  .tricolor { display: flex; height: 3px; border-radius: 2px; overflow: hidden; }
  .tricolor i { display: block; height: 100%; } .tricolor .a { flex: 58; background: var(--navy); } .tricolor .b { flex: 27; background: var(--teal); } .tricolor .c { flex: 15; background: var(--green); }

  .meta { display: grid; grid-template-columns: 1.5fr 1.5fr 1fr; margin: 12px 0 14px; background: var(--mint-soft); border: 1px solid var(--line); border-radius: 10px; }
  .meta div { padding: 8px 14px; } .meta div + div { border-right: 1px solid var(--line); }
  .meta span { display: block; font-size: 9.5px; color: var(--muted); }
  .meta b { display: block; font-size: 12.5px; font-weight: 700; color: var(--navy); direction: ltr; unicode-bidi: plaintext; text-align: right; word-break: break-all; }
  .meta b.soft { color: var(--ink); font-weight: 500; font-size: 11.5px; }

  .cards { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px; }
  .card { border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px 8px; break-inside: avoid; }
  .card h2 { font-size: 11.5px; font-weight: 700; color: var(--navy); margin-bottom: 6px; padding-bottom: 5px; border-bottom: 1px solid var(--line); display: flex; align-items: center; gap: 7px; }
  .card h2::before { content: ''; width: 7px; height: 7px; background: var(--teal); transform: rotate(45deg); border-radius: 1.5px; }
  .kv { display: flex; gap: 8px; padding: 2px 0; }
  .kv span { color: var(--muted); min-width: 74px; font-size: 10px; }
  .kv b { font-weight: 600; flex: 1; word-break: break-word; }
  .ltr { direction: ltr; unicode-bidi: plaintext; display: inline-block; }
  .pill { display: inline-block; padding: 0 9px; border-radius: 999px; font-weight: 700; font-size: 10px; }
  .pill.good { color: #0B6B3A; background: #D8F1E3; } .pill.warn { color: #9A5B07; background: #FBEBC8; }
  .pill.bad { color: #A12626; background: #FBDADA; } .pill.muted { color: var(--muted); background: #E9F0EF; }

  table { width: 100%; border-collapse: separate; border-spacing: 0; margin-bottom: 14px; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
  thead { display: table-header-group; }
  th { background: var(--navy); color: #fff; font-weight: 600; font-size: 10px; padding: 8px 8px; text-align: right; }
  th.n { text-align: center; }
  td { padding: 8px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
  tbody tr:last-child td { border-bottom: 0; }
  tbody tr:nth-child(even) td { background: var(--mint-soft); }
  tr { break-inside: avoid; }
  td.n { text-align: center; font-variant-numeric: tabular-nums; white-space: nowrap; }
  td.qty { font-weight: 700; }
  td.strong { font-weight: 800; color: var(--navy); }
  td.item b { font-weight: 700; display: block; }
  td.item .sub { display: block; color: var(--muted); font-size: 9.5px; }
  td.empty { text-align: center; color: var(--muted); padding: 18px; }
  .kind { display: inline-block; padding: 0 9px; border-radius: 999px; font-size: 9.5px; font-weight: 700; font-family: 'Bahij TheSansArabic', Tahoma, sans-serif; }
  .kind.paper { color: #0B6E75; background: #DDF1F2; } .kind.digital { color: var(--navy); background: #E1EAF6; }

  /* the contact box on the right, the totals on the left, side by side */
  .summary { display: flex; align-items: flex-start; gap: 12px; break-inside: avoid; }
  .contact { flex: 1; min-width: 0; break-inside: avoid; }
  .contact h2 { font-size: 11.5px; font-weight: 700; color: var(--navy); margin-bottom: 6px; display: flex; align-items: center; gap: 7px; }
  .contact h2::before { content: ''; width: 7px; height: 7px; background: var(--teal); transform: rotate(45deg); border-radius: 1.5px; }
  .reach { display: flex; flex-wrap: wrap; gap: 3px 16px; margin-bottom: 8px; }
  .reach .row { display: flex; align-items: center; gap: 6px; }
  .reach .ico2 { width: 13px; height: 13px; flex: none; color: var(--teal); }
  .reach b { font: 700 12px/1.4 'DIN Next LT Arabic', 'Bahij TheSansArabic', Tahoma, sans-serif; color: var(--navy); letter-spacing: .3px; }
  .qrcard { display: flex; align-items: center; justify-content: space-between; gap: 10px; background: var(--navy); color: #fff; border-radius: 12px; padding: 9px 12px 9px 9px; }
  .qrtext b { display: block; font-size: 12.5px; font-weight: 700; line-height: 1.55; }
  .qrtext span { display: block; margin-top: 2px; font-size: 10px; line-height: 1.6; color: var(--mint); }
  .qrbox { flex: 0 0 auto; width: 22mm; height: 22mm; padding: 1.6mm; background: #fff; border-radius: 8px; }
  .qrbox .qr { display: block; width: 100%; height: 100%; }
  .getapp { margin: 8px 0 5px; font-size: 10px; font-weight: 700; color: var(--navy); }
  .badges { display: flex; gap: 5px; }
  .badge { flex: 1; min-width: 0; display: flex; align-items: center; gap: 4px; border: 1px solid var(--navy); border-radius: 8px; padding: 3px 5px; background: #fff; color: var(--navy); direction: ltr; }
  .badge .ico { width: 12px; height: 12px; flex: none; color: var(--teal); }
  .badge small { display: block; font: 500 6.5px/1.25 'DIN Next LT Arabic', Tahoma, Arial, sans-serif; color: var(--muted); letter-spacing: .1px; white-space: nowrap; }
  .badge b { display: block; font: 700 9.5px/1.25 'DIN Next LT Arabic', Tahoma, Arial, sans-serif; white-space: nowrap; }
  .totals { width: 54%; flex: none; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; break-inside: avoid; }
  .trow { display: flex; justify-content: space-between; align-items: baseline; padding: 7px 14px; border-bottom: 1px solid var(--line); font-size: 11.5px; }
  .trow span { color: var(--muted); } .trow b { font-weight: 700; font-variant-numeric: tabular-nums; }
  .trow.minus b { color: #A12626; }
  .trow.sub-total { background: var(--mint-soft); } .trow.sub-total span { color: var(--ink); font-weight: 700; }
  .trow.grand { background: var(--navy); border-bottom: 0; padding: 11px 14px; }
  .trow.grand span { color: var(--mint); font-size: 12.5px; font-weight: 700; }
  .trow.grand b { color: #fff; font-size: 17px; font-weight: 800; }

  .notes { margin-top: 12px; padding: 9px 14px; background: var(--mint-soft); border: 1px solid var(--line); border-radius: 10px; color: var(--muted); font-size: 10px; break-inside: avoid; }
  .notes b { color: var(--navy); }
  .thanks { margin-top: 18px; text-align: center; break-inside: avoid; }
  .thanks .mark { height: 9mm; width: auto; display: block; margin: 0 auto 4px; }
  .thanks b { display: block; font-size: 12.5px; font-weight: 700; color: var(--navy); }
  .thanks span { display: block; margin-top: 2px; font-size: 10px; color: var(--muted); font-family: 'DIN Next LT Arabic', Tahoma, sans-serif; letter-spacing: .4px; }
  /* one page: the sheet is exactly the printable width, so it measures the same on screen, in the print window and in the PDF */
  .page { width: 186mm; margin: 0 auto; }
  .cap { height: ${FIT_USABLE_HEIGHT_MM}mm; width: 0; position: absolute; visibility: hidden; pointer-events: none; }
  /* denser layouts, chosen by the script above only when the order does not fit the page at the one before */
  html[data-density="1"] body { font-size: 10.5px; }
  html[data-density="1"] .frieze.foot, html[data-density="1"] .thanks .mark { display: none; }
  html[data-density="1"] .head { padding: 8px 4px 7px; } html[data-density="1"] .head img { height: 12mm; } html[data-density="1"] .head h1 { font-size: 25px; }
  html[data-density="1"] .meta { margin: 8px 0 9px; } html[data-density="1"] .meta div { padding: 5px 12px; }
  html[data-density="1"] .cards { margin-bottom: 9px; gap: 9px; } html[data-density="1"] .card { padding: 7px 12px 5px; } html[data-density="1"] .card h2 { margin-bottom: 4px; padding-bottom: 3px; }
  html[data-density="1"] th { padding: 6px 7px; } html[data-density="1"] td { padding: 5px 7px; } html[data-density="1"] table { margin-bottom: 9px; }
  html[data-density="1"] .trow { padding: 5px 12px; } html[data-density="1"] .trow.grand { padding: 8px 12px; }
  html[data-density="1"] .reach { margin-bottom: 6px; } html[data-density="1"] .reach b { font-size: 11px; }
  html[data-density="1"] .qrcard { padding: 7px 10px 7px 7px; } html[data-density="1"] .qrbox { width: 19mm; height: 19mm; } html[data-density="1"] .getapp { margin: 6px 0 4px; }
  html[data-density="1"] .notes { margin-top: 8px; padding: 6px 12px; } html[data-density="1"] .thanks { margin-top: 10px; }

  /* the edition sits beside the title instead of under it (a set's contents stay under it) */
  html[data-density="1"] td.item b, html[data-density="2"] td.item b { display: inline; }
  html[data-density="1"] td.item .sub.ed, html[data-density="2"] td.item .sub.ed { display: inline; margin-inline-start: 7px; }

  html[data-density="2"] body { font-size: 9.5px; line-height: 1.5; }
  html[data-density="2"] .frieze, html[data-density="2"] .thanks .mark { display: none; }
  html[data-density="2"] .head { padding: 6px 4px 6px; } html[data-density="2"] .head img { height: 10mm; } html[data-density="2"] .head h1 { font-size: 21px; } html[data-density="2"] .head .en { margin-top: 1px; font-size: 8.5px; letter-spacing: 2.4px; }
  html[data-density="2"] .meta { margin: 6px 0 7px; } html[data-density="2"] .meta div { padding: 3px 10px; } html[data-density="2"] .meta b { font-size: 11px; }
  html[data-density="2"] .cards { margin-bottom: 7px; gap: 7px; } html[data-density="2"] .card { padding: 5px 10px 3px; } html[data-density="2"] .card h2 { margin-bottom: 3px; padding-bottom: 2px; font-size: 10.5px; }
  html[data-density="2"] .kv { padding: 0; } html[data-density="2"] .kv span { min-width: 62px; font-size: 9px; }
  html[data-density="2"] th { padding: 4px 6px; font-size: 9px; } html[data-density="2"] td { padding: 3px 6px; } html[data-density="2"] table { margin-bottom: 7px; }
  html[data-density="2"] td.item .sub { font-size: 8.5px; line-height: 1.4; } html[data-density="2"] .kind, html[data-density="2"] .pill { font-size: 8.5px; padding: 0 6px; }
  html[data-density="2"] .trow { padding: 3px 10px; font-size: 10px; } html[data-density="2"] .trow.grand { padding: 5px 10px; } html[data-density="2"] .trow.grand b { font-size: 14px; } html[data-density="2"] .trow.grand span { font-size: 11px; }
  /* the contact box at its smallest: a slimmer card and smaller badges */
  html[data-density="2"] .contact h2 { margin-bottom: 4px; font-size: 10.5px; }
  html[data-density="2"] .reach { margin-bottom: 4px; gap: 2px 12px; } html[data-density="2"] .reach b { font-size: 9.5px; } html[data-density="2"] .reach .ico2 { width: 10px; height: 10px; }
  html[data-density="2"] .qrcard { padding: 5px 8px 5px 5px; border-radius: 9px; } html[data-density="2"] .qrbox { width: 15mm; height: 15mm; padding: 1mm; border-radius: 6px; }
  html[data-density="2"] .qrtext b { font-size: 10.5px; line-height: 1.45; } html[data-density="2"] .qrtext span { font-size: 8.5px; line-height: 1.5; }
  html[data-density="2"] .getapp { margin: 4px 0 3px; font-size: 8.5px; }
  html[data-density="2"] .badge { padding: 2px 4px; gap: 3px; border-radius: 6px; } html[data-density="2"] .badge .ico { width: 10px; height: 10px; } html[data-density="2"] .badge small { font-size: 5.8px; } html[data-density="2"] .badge b { font-size: 8.5px; }
  html[data-density="2"] .notes { margin-top: 6px; padding: 4px 10px; font-size: 9px; } html[data-density="2"] .thanks { margin-top: 6px; } html[data-density="2"] .thanks b { font-size: 10.5px; } html[data-density="2"] .thanks span { margin-top: 0; font-size: 9px; }
  @media screen { body { padding: 24px 16px; } }
</style>
</head>
<body>
  ${patternDefsSvg()}
  <div class="cap" aria-hidden="true"></div>
  <div class="page"><div class="sheet">
  ${patternStripSvg(8, 'frieze top')}
  <header class="head">
    <img src="${esc(logo)}" alt="دار الفتح للنشر والتوزيع" />
    <div class="title"><h1>فاتورة</h1><span class="en">Invoice</span></div>
  </header>
  <div class="tricolor"><i class="a"></i><i class="b"></i><i class="c"></i></div>

  <div class="meta">
    <div><span>رقم الفاتورة</span><b data-testid="invoice-number">${esc(invoiceNo)}</b></div>
    <div><span>رقم الطلب</span><b data-testid="invoice-order-number">${esc(order.id)}</b></div>
    <div><span>تاريخ الإصدار</span><b class="soft">${esc(date)}</b></div>
  </div>

  <div class="cards">
    <div class="card"><h2>بيانات العميل</h2>${customerLines}</div>
    <div class="card"><h2>بيانات الطلب</h2>${orderLines}</div>
  </div>

  <table>
    <thead><tr>
      <th class="n" style="width:5%">#</th><th>الصنف</th><th class="n" style="width:9%">النوع</th><th class="n" style="width:8%">العدد</th><th class="n" style="width:14%">سعر الوحدة</th><th class="n" style="width:11%">الخصم</th><th class="n" style="width:15%">الإجمالي</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>

  <div class="summary">
    ${contactBox}
    <div class="totals">${totalRows}</div>
  </div>

  ${order.notes?.trim() ? `<div class="notes"><b>ملاحظات الطلب:</b> ${esc(order.notes)}</div>` : ''}
  <div class="thanks"><img class="mark" src="/branding/logo-mark.svg" alt="" /><b>شكرًا لثقتكم في دار الفتح</b><span>darolfath.com</span></div>
  ${patternStripSvg(12, 'frieze foot')}
  </div></div>
  <script>${FIT_SCRIPT}</script>
</body>
</html>`;
}

/** Opens the print window with the invoice (choose «Save as PDF» there for the file). */
export async function printInvoice(order: Order, options: InvoiceOptions = {}): Promise<void> {
  // the shop's phone is read from the store settings at print time, so a changed number is on the next invoice; never blocks printing
  const shopPhone = options.shopPhone ?? (await fetchShopPhone());
  await printHtml(buildInvoiceHtml(order, { ...options, shopPhone }), `فاتورة-${invoiceNumberOf(order)}`);
}

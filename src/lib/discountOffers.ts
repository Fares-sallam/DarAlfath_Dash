// «الخصومات والعروض» (inside «إدارة الكوبونات والخصم»): pure helpers. No React, no Supabase.
//
// An offer has a kind: a percentage off, an amount in pounds off each copy, or «buy N get M free». It covers hand-picked
// books and/or catalog items (a section, a series or a category, with everything under it), for a period, on the website,
// the app or both. The price a customer pays is worked out by the database from the live offers (see the migration
// 20261224_discount_offers.sql); nothing here changes a book's own price.

export type OfferKind = 'percent' | 'amount' | 'buy_get';
export type OfferChannel = 'all' | 'web' | 'app';
export type OfferStatus = 'running' | 'upcoming' | 'ended' | 'off';

export const OFFER_KINDS: OfferKind[] = ['percent', 'amount', 'buy_get'];

export const OFFER_KIND_LABELS: Record<OfferKind, string> = {
  percent: 'نسبة مئوية',
  amount: 'مبلغ بالجنيه',
  buy_get: 'اشتري واحصل مجانًا',
};

export const OFFER_KIND_HINTS: Record<OfferKind, string> = {
  percent: 'تنقص النسبة من سعر الكتاب قبل أي خصم.',
  amount: 'تنقص المبلغ من سعر كل نسخة.',
  buy_get: 'مثلًا «اشتري 2 وخذ 1 مجانًا»: من كل مجموعة من الكتب المشمولة، الأرخص مجانًا.',
};

export const OFFER_CHANNELS: OfferChannel[] = ['all', 'web', 'app'];

export const OFFER_CHANNEL_LABELS: Record<OfferChannel, string> = {
  all: 'الموقع والتطبيق',
  web: 'الموقع فقط',
  app: 'التطبيق فقط',
};

export const OFFER_CHANNEL_HINTS: Record<OfferChannel, string> = {
  all: 'يظهر ويُحسب في الموقع وفي تطبيق آيفون وأندرويد.',
  web: 'يظهر ويُحسب في الموقع فقط (التطبيق يكمل بالسعر العادي).',
  app: 'يظهر ويُحسب في التطبيق فقط (الموقع يكمل بالسعر العادي).',
};

export const OFFER_STATUS_LABELS: Record<OfferStatus, string> = {
  running: 'جاري',
  upcoming: 'قادم',
  ended: 'منتهي',
  off: 'موقوف',
};

export const OFFER_STATUSES: OfferStatus[] = ['running', 'upcoming', 'ended', 'off'];

export interface OfferTarget {
  product_id: string | null;
  node_id: string | null;
}

export interface DiscountOffer {
  id: string;
  name: string;
  kind: OfferKind;
  value: number | null;
  buy_qty: number | null;
  get_qty: number | null;
  same_product_only: boolean;
  include_digital: boolean;
  channel: OfferChannel;
  country_id: string | null;
  starts_at: string;
  ends_at: string | null;
  is_active: boolean;
  created_at: string;
  targets: OfferTarget[];
}

/** 72.5 -> «72.5», 100 -> «100» (never more than two decimals). */
export function fmtNum(n: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);
}

export function offerStatus(
  o: Pick<DiscountOffer, 'is_active' | 'starts_at' | 'ends_at'>,
  now: Date = new Date(),
): OfferStatus {
  if (!o.is_active) return 'off';
  if (new Date(o.starts_at).getTime() > now.getTime()) return 'upcoming';
  if (o.ends_at && new Date(o.ends_at).getTime() <= now.getTime()) return 'ended';
  return 'running';
}

/** What the offer does, in the words the owner would say it. */
export function offerHeadline(
  o: Pick<DiscountOffer, 'kind' | 'value' | 'buy_qty' | 'get_qty'>,
  currency = 'ج.م',
): string {
  if (o.kind === 'percent') return `خصم ${fmtNum(Number(o.value))}٪`;
  if (o.kind === 'amount') return `خصم ${fmtNum(Number(o.value))} ${currency} على كل نسخة`;
  return `اشتري ${o.buy_qty} وخذ ${o.get_qty} مجانًا`;
}

/** «3 كتب + سلسلتان» style summary of what an offer covers. */
export function targetsSummary(targets: readonly OfferTarget[]): string {
  const books = targets.filter((t) => t.product_id).length;
  const nodes = targets.filter((t) => t.node_id).length;
  const parts: string[] = [];
  if (books) parts.push(books === 1 ? 'كتاب واحد' : books === 2 ? 'كتابان' : books <= 10 ? `${books} كتب` : `${books} كتابًا`);
  if (nodes) parts.push(nodes === 1 ? 'عنصر واحد من الكتالوج' : nodes === 2 ? 'عنصران من الكتالوج' : `${nodes} عناصر من الكتالوج`);
  return parts.length ? parts.join(' + ') : 'لا يشمل شيئًا';
}

// ── the form ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface OfferForm {
  id?: string;
  name: string;
  kind: OfferKind;
  value: string;
  buyQty: string;
  getQty: string;
  sameProductOnly: boolean;
  includeDigital: boolean;
  channel: OfferChannel;
  countryId: string;
  /** «YYYY-MM-DDTHH:mm» in the browser's time zone, the value of a datetime-local input. */
  startsAt: string;
  endsAt: string;
  isActive: boolean;
  productIds: string[];
  nodeIds: string[];
}

const pad = (n: number) => String(n).padStart(2, '0');

export function toLocalInput(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function isoToLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : toLocalInput(d);
}

/** A datetime-local value to an ISO instant, or null when empty / not a date. */
export function localInputToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function emptyOfferForm(now: Date = new Date(), countryId = ''): OfferForm {
  return {
    name: '',
    kind: 'percent',
    value: '',
    buyQty: '2',
    getQty: '1',
    sameProductOnly: false,
    includeDigital: false,
    channel: 'all',
    countryId,
    startsAt: toLocalInput(now),
    endsAt: '',
    isActive: true,
    productIds: [],
    nodeIds: [],
  };
}

export function formFromOffer(o: DiscountOffer): OfferForm {
  return {
    id: o.id,
    name: o.name,
    kind: o.kind,
    value: o.value == null ? '' : String(o.value),
    buyQty: o.buy_qty == null ? '2' : String(o.buy_qty),
    getQty: o.get_qty == null ? '1' : String(o.get_qty),
    sameProductOnly: o.same_product_only,
    includeDigital: o.include_digital,
    channel: o.channel,
    countryId: o.country_id ?? '',
    startsAt: isoToLocalInput(o.starts_at),
    endsAt: isoToLocalInput(o.ends_at),
    isActive: o.is_active,
    productIds: o.targets.filter((t) => t.product_id).map((t) => t.product_id as string),
    nodeIds: o.targets.filter((t) => t.node_id).map((t) => t.node_id as string),
  };
}

/** The same offer, to be saved as a new one (paused until the owner looks at it). */
export function duplicateForm(f: OfferForm): OfferForm {
  return { ...f, id: undefined, name: `${f.name} (نسخة)`, isActive: false };
}

export interface OfferProblems {
  name?: string;
  value?: string;
  buyGet?: string;
  dates?: string;
  targets?: string;
}

export const PERCENT_MAX = 95;

const wholeBetween = (text: string, min: number, max: number) => /^\d+$/.test(text.trim()) && Number(text) >= min && Number(text) <= max;

export function offerProblems(f: OfferForm): OfferProblems {
  const p: OfferProblems = {};
  if (!f.name.trim()) p.name = 'اكتب اسمًا للعرض (هو اللي يظهر للعميل).';
  else if (f.name.trim().length > 120) p.name = 'الاسم أطول من 120 حرفًا.';

  if (f.kind === 'percent') {
    const v = Number(f.value);
    if (!f.value.trim() || !Number.isFinite(v) || v <= 0 || v > PERCENT_MAX) p.value = `اكتب نسبة بين 1 و${PERCENT_MAX}٪.`;
  } else if (f.kind === 'amount') {
    const v = Number(f.value);
    if (!f.value.trim() || !Number.isFinite(v) || v <= 0) p.value = 'اكتب مبلغًا أكبر من صفر.';
  } else if (!wholeBetween(f.buyQty, 1, 20) || !wholeBetween(f.getQty, 1, 20)) {
    p.buyGet = 'اكتب عددين صحيحين بين 1 و20.';
  }

  const start = localInputToIso(f.startsAt);
  const end = f.endsAt ? localInputToIso(f.endsAt) : null;
  if (!start) p.dates = 'اختر وقت بداية العرض.';
  else if (f.endsAt && !end) p.dates = 'وقت النهاية غير صحيح.';
  else if (end && new Date(end).getTime() <= new Date(start).getTime()) p.dates = 'وقت النهاية لازم يكون بعد البداية.';

  if (f.productIds.length + f.nodeIds.length === 0) p.targets = 'اختر كتابًا واحدًا على الأقل، أو سلسلة أو تصنيفًا أو قسمًا.';
  return p;
}

export const hasProblems = (p: OfferProblems) => Object.keys(p).length > 0;

/** The arguments of rpc save_discount_offer. */
export function offerPayload(f: OfferForm) {
  const buyGet = f.kind === 'buy_get';
  return {
    p_id: f.id ?? null,
    p_data: {
      name: f.name.trim(),
      kind: f.kind,
      value: buyGet ? null : Number(f.value),
      buy_qty: buyGet ? Number(f.buyQty) : null,
      get_qty: buyGet ? Number(f.getQty) : null,
      same_product_only: buyGet && f.sameProductOnly,
      include_digital: f.includeDigital,
      channel: f.channel,
      country_id: f.countryId || null,
      starts_at: localInputToIso(f.startsAt),
      ends_at: f.endsAt ? localInputToIso(f.endsAt) : null,
      is_active: f.isActive,
    },
    p_product_ids: [...new Set(f.productIds)],
    p_node_ids: [...new Set(f.nodeIds)],
  };
}

// ── the preview ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One edition of a covered book, as the database prices it for this draft (rpc offer_preview). */
export interface PreviewRow {
  product_id: string;
  title: string;
  cover_url: string | null;
  variant_id: string;
  variant_name: string | null;
  is_digital: boolean;
  list_price: number;
  current_price: number;
  new_price: number;
}

export interface PreviewBook {
  product_id: string;
  title: string;
  cover_url: string | null;
  /** the price the card shows today and with the offer (the lowest edition, like the card) */
  before: number;
  list: number;
  after: number;
  percentOff: number;
  editions: number;
  changed: boolean;
}

export const percentOff = (list: number, price: number) => (list > 0 && price < list ? Math.round(((list - price) / list) * 100) : 0);

/** One tile per book: its cheapest edition now and with the offer. */
export function previewBooks(rows: readonly PreviewRow[]): PreviewBook[] {
  const byBook = new Map<string, PreviewRow[]>();
  for (const r of rows) {
    const list = byBook.get(r.product_id) ?? [];
    list.push({ ...r, list_price: Number(r.list_price), current_price: Number(r.current_price), new_price: Number(r.new_price) });
    byBook.set(r.product_id, list);
  }
  const out: PreviewBook[] = [];
  for (const list of byBook.values()) {
    const cheapest = [...list].sort((a, b) => a.new_price - b.new_price || a.current_price - b.current_price)[0];
    out.push({
      product_id: cheapest.product_id,
      title: cheapest.title,
      cover_url: cheapest.cover_url,
      before: cheapest.current_price,
      list: cheapest.list_price,
      after: cheapest.new_price,
      percentOff: percentOff(cheapest.list_price, cheapest.new_price),
      editions: list.length,
      changed: list.some((r) => r.new_price < r.current_price),
    });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title, 'ar'));
}

/** «اشتري 2 وخذ 1»: what a customer pays for a full group of the cheapest covered book, against its price. */
export function buyGetExample(
  buy: number,
  get: number,
  cheapest: number,
  currency = 'ج.م',
): { copies: number; pays: number; instead: number; text: string } | null {
  if (!Number.isFinite(cheapest) || cheapest <= 0 || buy < 1 || get < 1) return null;
  const copies = buy + get;
  const pays = buy * cheapest;
  const instead = copies * cheapest;
  return {
    copies,
    pays,
    instead,
    text: `لو العميل أخد ${copies} نسخ من أرخص كتاب مشمول يدفع ${fmtNum(pays)} ${currency} بدل ${fmtNum(instead)} ${currency}.`,
  };
}

/** A friendly message for what the database says when an offer cannot be saved or read. */
export function offerError(message: string): string {
  if (/PGRST202|PGRST205|42P01|42883|schema cache|does not exist|could not find/i.test(message)) {
    return 'جداول الخصومات لسه ما اتفعّلتش على قاعدة البيانات (التحديث الخاص بيها لم يُطبَّق بعد).';
  }
  if (/discount_offers_shape/.test(message)) return 'قيمة العرض غير صحيحة.';
  if (/discount_offers_dates/.test(message)) return 'وقت النهاية لازم يكون بعد البداية.';
  if (/غير مسموح|permission denied|row-level security/i.test(message)) return 'ليس لديك صلاحية على الخصومات.';
  return message;
}

/** The tables are not there yet (the migration has not been applied). */
export const isMissingOffersSetup = (message: string) => /PGRST202|PGRST205|42P01|42883|schema cache|does not exist|could not find/i.test(message);

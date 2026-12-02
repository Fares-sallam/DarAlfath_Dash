// «التحكم في التطبيق ← الإشعارات»: what the dashboard decides about the notifications that go to the app. Pure: no React, no Supabase.
// The database does the sending (push_outbox → push-dispatch); this file is the settings the owner edits, their checks, the words that
// describe them, and the hand-written notification («إرسال إشعار»).

export interface PushSettings {
  /** the offer notifications: on/off, minutes after the offer goes live to the first, hours between the next, days they last */
  offers_enabled: boolean;
  offers_first_minutes: number;
  offers_repeat_hours: number;
  offers_days: number;
  /** the daily «what is new»: on/off and the hour (Cairo time) */
  daily_enabled: boolean;
  daily_hour: number;
  /** the cart reminders on the phone: on/off and the minutes of each one, counted from the last change to the cart */
  cart_enabled: boolean;
  cart_minutes: number[];
}

/** What runs today (and what the database starts with). */
export const DEFAULT_PUSH_SETTINGS: PushSettings = {
  offers_enabled: true, offers_first_minutes: 60, offers_repeat_hours: 12, offers_days: 2,
  daily_enabled: true, daily_hour: 18,
  cart_enabled: true, cart_minutes: [10, 60, 720, 1440],
};

export const OFFERS_FIRST_MAX = 1440; // minutes
export const OFFERS_REPEAT_MAX = 72; // hours
export const OFFERS_DAYS_MAX = 14;
export const CART_STAGES_MAX = 6;
export const CART_MINUTES_MAX = 10080; // 7 days
export const TITLE_MAX = 60;
export const BODY_MAX = 240;
export const CAMPAIGN_AHEAD_DAYS = 30;

const whole = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

/** The saved settings read safely: anything missing or odd counts as today's default. */
export function resolvePushSettings(raw: unknown): PushSettings {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_PUSH_SETTINGS;
  const minutes = Array.isArray(r.cart_minutes)
    ? r.cart_minutes.map((m) => whole(m, 1, CART_MINUTES_MAX, 0)).filter((m) => m > 0).slice(0, CART_STAGES_MAX)
    : [];
  return {
    offers_enabled: typeof r.offers_enabled === 'boolean' ? r.offers_enabled : d.offers_enabled,
    offers_first_minutes: whole(r.offers_first_minutes, 1, OFFERS_FIRST_MAX, d.offers_first_minutes),
    offers_repeat_hours: whole(r.offers_repeat_hours, 1, OFFERS_REPEAT_MAX, d.offers_repeat_hours),
    offers_days: whole(r.offers_days, 1, OFFERS_DAYS_MAX, d.offers_days),
    daily_enabled: typeof r.daily_enabled === 'boolean' ? r.daily_enabled : d.daily_enabled,
    daily_hour: whole(r.daily_hour, 0, 23, d.daily_hour),
    cart_enabled: typeof r.cart_enabled === 'boolean' ? r.cart_enabled : d.cart_enabled,
    cart_minutes: minutes.length > 0 ? minutes : [...d.cart_minutes],
  };
}

/** What the database receives (push_settings_save). */
export function pushSettingsPayload(s: PushSettings): Record<string, unknown> {
  return { ...s, cart_minutes: [...s.cart_minutes] };
}

export const sameSettings = (a: PushSettings, b: PushSettings): boolean => JSON.stringify(pushSettingsPayload(a)) === JSON.stringify(pushSettingsPayload(b));

/** What stops a save (the database refuses the same things). */
export function pushSettingsProblems(s: PushSettings): string[] {
  const out: string[] = [];
  const inRange = (v: number, min: number, max: number) => Number.isInteger(v) && v >= min && v <= max;
  if (!inRange(s.offers_first_minutes, 1, OFFERS_FIRST_MAX)) out.push(`أول إشعار للعرض بعد من 1 لحد ${OFFERS_FIRST_MAX} دقيقة`);
  if (!inRange(s.offers_repeat_hours, 1, OFFERS_REPEAT_MAX)) out.push(`التكرار كل من 1 لحد ${OFFERS_REPEAT_MAX} ساعة`);
  if (!inRange(s.offers_days, 1, OFFERS_DAYS_MAX)) out.push(`مدة إشعارات العرض من 1 لحد ${OFFERS_DAYS_MAX} يوم`);
  if (inRange(s.offers_first_minutes, 1, OFFERS_FIRST_MAX) && inRange(s.offers_days, 1, OFFERS_DAYS_MAX) && s.offers_first_minutes >= s.offers_days * 1440) {
    out.push('أول إشعار للعرض لازم يكون قبل ما المدة تخلص');
  }
  if (!inRange(s.daily_hour, 0, 23)) out.push('ساعة الإشعار اليومي من 0 لـ 23');
  if (s.cart_minutes.length < 1 || s.cart_minutes.length > CART_STAGES_MAX) out.push(`تذكير السلة من مرحلة لـ ${CART_STAGES_MAX} مراحل`);
  else if (s.cart_minutes.some((m) => !inRange(m, 1, CART_MINUTES_MAX))) out.push('كل مرحلة في تذكير السلة من دقيقة لحد 7 أيام');
  else if (s.cart_minutes.some((m, i) => i > 0 && m <= s.cart_minutes[i - 1])) out.push('مراحل تذكير السلة لازم تترتب: كل واحدة بعد اللي قبلها');
  return out;
}

/** How many offer notifications one offer sends: the first, then one every `repeat` hours while the days last. */
export function offerSlots(s: Pick<PushSettings, 'offers_first_minutes' | 'offers_repeat_hours' | 'offers_days'>): number {
  const left = s.offers_days * 1440 - s.offers_first_minutes;
  return Math.max(1, Math.floor(left / (s.offers_repeat_hours * 60)) + 1);
}

/** 10 → «10 دقايق», 60 → «ساعة», 90 → «ساعة ونص», 720 → «12 ساعة», 1440 → «يوم», 2880 → «يومين». */
export function minutesText(m: number): string {
  if (m < 60) return m === 1 ? 'دقيقة' : m === 2 ? 'دقيقتين' : m <= 10 ? `${m} دقايق` : `${m} دقيقة`;
  if (m < 1440) {
    const h = Math.floor(m / 60), rest = m % 60;
    const hours = h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : h <= 10 ? `${h} ساعات` : `${h} ساعة`;
    return rest === 0 ? hours : rest === 30 ? `${hours} ونص` : `${hours} و${minutesText(rest)}`;
  }
  const d = Math.floor(m / 1440), rest = m % 1440;
  const days = d === 1 ? 'يوم' : d === 2 ? 'يومين' : d <= 10 ? `${d} أيام` : `${d} يوم`;
  return rest === 0 ? days : `${days} و${minutesText(rest)}`;
}

/** The sentence under the offer settings: what an offer will actually do. */
export function offerScheduleText(s: PushSettings): string {
  if (!s.offers_enabled) return 'إشعارات العروض مقفولة.';
  const n = offerSlots(s);
  const days = s.offers_days === 1 ? 'يوم' : s.offers_days === 2 ? 'يومين' : s.offers_days <= 10 ? `${s.offers_days} أيام` : `${s.offers_days} يوم`;
  const first = minutesText(s.offers_first_minutes);
  if (n === 1) return `إشعار واحد بعد ${first} من تشغيل العرض.`;
  const every = s.offers_repeat_hours === 1 ? 'كل ساعة' : s.offers_repeat_hours === 2 ? 'كل ساعتين' : s.offers_repeat_hours <= 10 ? `كل ${s.offers_repeat_hours} ساعات` : `كل ${s.offers_repeat_hours} ساعة`;
  return `أول إشعار بعد ${first} من تشغيل العرض، وبعده ${every} لمدة ${days}: ${n} إشعارات في الكل (وبيقفوا لما العرض يخلص).`;
}

/** 18 → «6:00 مساءً» (the hour of the day in Cairo). */
export function hourText(h: number): string {
  const suffix = h < 12 ? 'صباحًا' : 'مساءً';
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve}:00 ${suffix}`;
}

// ── the notification written by hand ──────────────────────────────────────────────────────────────────────────────────────

export type CampaignTarget = 'none' | 'offer';
export type CampaignWhen = 'now' | 'later';

export interface CampaignDraft {
  title: string;
  body: string;
  target: CampaignTarget;
  offerId: string;
  when: CampaignWhen;
  /** the «later» time as a datetime-local value (the browser's own time zone) */
  at: string;
}

export const emptyCampaign = (): CampaignDraft => ({ title: '', body: '', target: 'none', offerId: '', when: 'now', at: '' });

/** The moment of a datetime-local value, or null when it is not one. */
export function localMoment(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function campaignProblems(d: CampaignDraft, now: Date = new Date()): string[] {
  const out: string[] = [];
  const title = d.title.trim(), body = d.body.trim();
  if (!title) out.push('اكتب عنوان الإشعار');
  else if (title.length > TITLE_MAX) out.push(`العنوان لحد ${TITLE_MAX} حرف`);
  if (!body) out.push('اكتب نص الإشعار');
  else if (body.length > BODY_MAX) out.push(`النص لحد ${BODY_MAX} حرف`);
  if (d.target === 'offer' && !d.offerId) out.push('اختار العرض اللي الإشعار عنه');
  if (d.when === 'later') {
    const at = localMoment(d.at);
    if (!at) out.push('حدد وقت الإرسال');
    else if (at.getTime() <= now.getTime()) out.push('وقت الإرسال لازم يكون في المستقبل');
    else if (at.getTime() > now.getTime() + CAMPAIGN_AHEAD_DAYS * 86_400_000) out.push(`وقت الإرسال لحد ${CAMPAIGN_AHEAD_DAYS} يوم قدام`);
  }
  return out;
}

/** The arguments of push_campaign_send. */
export function campaignPayload(d: CampaignDraft): { p_title: string; p_body: string; p_offer_id: string | null; p_book_id: null; p_send_at: string | null } {
  const at = d.when === 'later' ? localMoment(d.at) : null;
  return {
    p_title: d.title.trim(),
    p_body: d.body.trim(),
    p_offer_id: d.target === 'offer' && d.offerId ? d.offerId : null,
    p_book_id: null,
    p_send_at: at ? at.toISOString() : null,
  };
}

/** One of the items at random (null when there are none); `rnd` is injectable so it can be checked. */
export function pickRandom<T>(items: readonly T[], rnd: () => number = Math.random): T | null {
  if (items.length === 0) return null;
  return items[Math.min(items.length - 1, Math.floor(rnd() * items.length))];
}

/** A suggested wording for an offer (what the owner can edit before sending). */
export function suggestedCampaign(offerName: string, headline: string): { title: string; body: string } {
  return { title: 'عرض مهم 🎁', body: `«${offerName}» — ${headline}. تصفّح الكتب دلوقتي` };
}

/** One row of push_campaign_list. */
export interface CampaignRow {
  id: string;
  title: string;
  body: string;
  offer_id: string | null;
  book_id: string | null;
  offer_name: string | null;
  book_title: string | null;
  send_at: string;
  queued: number;
  created_at: string;
  sent: number;
  waiting: number;
  failed: number;
  skipped: number;
}

export function resolveCampaigns(raw: unknown): CampaignRow[] {
  if (!Array.isArray(raw)) return [];
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && typeof (r as Record<string, unknown>).id === 'string')
    .map((r) => ({
      id: String(r.id), title: String(r.title ?? ''), body: String(r.body ?? ''),
      offer_id: typeof r.offer_id === 'string' ? r.offer_id : null, book_id: typeof r.book_id === 'string' ? r.book_id : null,
      offer_name: typeof r.offer_name === 'string' ? r.offer_name : null, book_title: typeof r.book_title === 'string' ? r.book_title : null,
      send_at: String(r.send_at ?? ''), queued: num(r.queued), created_at: String(r.created_at ?? ''),
      sent: num(r.sent), waiting: num(r.waiting), failed: num(r.failed), skipped: num(r.skipped),
    }));
}

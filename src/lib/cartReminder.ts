// «تذكير السلة» (abandoned-cart reminders): the settings the owner edits, their checks, and the numbers shown beside them. Pure.
// The email itself is made by the edge function send-cart-reminders (the same one the preview here asks), so what is previewed is what is sent.

export const MAX_SUBJECT = 120;
export const MAX_HEADLINE = 100;
export const MAX_INTRO = 400;
export const MAX_BUTTON = 40;
export const MIN_DELAY_HOURS = 1;
export const MAX_DELAY_HOURS = 168;
export const DEFAULT_DELAY_HOURS = 24;

/** The words the email uses when a field is left empty (the same ones the function falls back to). */
export const DEFAULT_REMINDER_TEXTS = {
  subject: 'سلتك مستنياك في دار الفتح',
  headline: 'سلتك مستنياك',
  intro: 'سبت كام كتاب في سلتك. لسه متاحين، ولما تحب تكمّل طلبك هتلاقيهم زي ما هم.',
  buttonLabel: 'كمّل طلبك',
} as const;

export interface CartReminderSettings {
  /** the email reminder: nothing is sent while it is off */
  enabled: boolean;
  /** the «سلتك مستنياك» strip on the website's home page */
  onSiteEnabled: boolean;
  delayHours: number;
  subject: string;
  headline: string;
  intro: string;
  buttonLabel: string;
}

export const DEFAULT_REMINDER_SETTINGS: CartReminderSettings = {
  enabled: false, onSiteEnabled: true, delayHours: DEFAULT_DELAY_HOURS, subject: '', headline: '', intro: '', buttonLabel: '',
};

const text = (v: unknown) => (typeof v === 'string' ? v : '');

/** The settings row as the form holds it (a missing row or field counts as the standard). */
export function settingsFromRow(row: Record<string, unknown> | null | undefined): CartReminderSettings {
  if (!row) return DEFAULT_REMINDER_SETTINGS;
  const delay = Number(row.delay_hours);
  return {
    enabled: row.enabled === true,
    onSiteEnabled: row.on_site_enabled !== false,
    delayHours: Number.isInteger(delay) && delay >= MIN_DELAY_HOURS && delay <= MAX_DELAY_HOURS ? delay : DEFAULT_DELAY_HOURS,
    subject: text(row.subject), headline: text(row.headline), intro: text(row.intro), buttonLabel: text(row.button_label),
  };
}

/** What stops a save (null = fine). */
export function reminderProblem(s: CartReminderSettings): string | null {
  if (!Number.isInteger(s.delayHours) || s.delayHours < MIN_DELAY_HOURS || s.delayHours > MAX_DELAY_HOURS) {
    return `المدة لازم تكون رقم صحيح من ${MIN_DELAY_HOURS} لـ ${MAX_DELAY_HOURS} ساعة.`;
  }
  if (s.subject.trim().length > MAX_SUBJECT) return `عنوان الإيميل أطول من ${MAX_SUBJECT} حرف.`;
  if (s.headline.trim().length > MAX_HEADLINE) return `العنوان الكبير أطول من ${MAX_HEADLINE} حرف.`;
  if (s.intro.trim().length > MAX_INTRO) return `النص أطول من ${MAX_INTRO} حرف.`;
  if (s.buttonLabel.trim().length > MAX_BUTTON) return `كلمة الزر أطول من ${MAX_BUTTON} حرف.`;
  return null;
}

const blank = (v: string) => (v.trim() === '' ? null : v.trim());

/** The row to write (an empty text is saved as «use the standard words»). */
export function settingsPayload(s: CartReminderSettings) {
  return {
    enabled: s.enabled, on_site_enabled: s.onSiteEnabled, delay_hours: s.delayHours,
    subject: blank(s.subject), headline: blank(s.headline), intro: blank(s.intro), button_label: blank(s.buttonLabel),
  };
}

/** «24 ساعة» → «يوم»; «48» → «يومين»; «36» → «36 ساعة (يوم ونص)». */
export function delayLabel(hours: number): string {
  if (hours === 1) return 'ساعة';
  if (hours === 2) return 'ساعتين';
  if (hours >= 3 && hours <= 10) return `${hours} ساعات`;
  if (hours % 24 === 0) {
    const d = hours / 24;
    return d === 1 ? 'يوم' : d === 2 ? 'يومين' : d <= 10 ? `${d} أيام` : `${d} يوم`;
  }
  return `${hours} ساعة`;
}

export interface ReminderStats {
  enabled: boolean;
  /** carts saved on accounts right now */
  carts: number;
  /** due for a reminder as soon as it is switched on (or at the next run) */
  waiting: number;
  sent7d: number;
  errors7d: number;
  optouts: number;
}

export const EMPTY_STATS: ReminderStats = { enabled: false, carts: 0, waiting: 0, sent7d: 0, errors7d: 0, optouts: 0 };

export function parseStats(raw: unknown): ReminderStats {
  if (typeof raw !== 'object' || raw === null) return EMPTY_STATS;
  const o = raw as Record<string, unknown>;
  const n = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);
  return { enabled: o.enabled === true, carts: n(o.carts), waiting: n(o.waiting), sent7d: n(o.sent_7d), errors7d: n(o.errors_7d), optouts: n(o.optouts) };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** For the test send: the address must look like one. */
export const testAddressProblem = (v: string): string | null => (EMAIL.test(v.trim()) && v.trim().length <= 200 ? null : 'اكتب إيميل صحيح للتجربة.');

/** The words of the functions' own errors, for the owner. */
export function reminderError(message: string): string {
  if (/42P01|does not exist|schema cache|PGRST205|PGRST202/i.test(message)) return 'جداول تذكير السلة لسه ما اتفعّلتش على قاعدة البيانات.';
  if (/42501|permission|not allowed|Forbidden/i.test(message)) return 'مفيش صلاحية لتعديل إعدادات التذكير.';
  return message;
}

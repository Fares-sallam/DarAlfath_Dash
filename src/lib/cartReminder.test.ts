import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REMINDER_SETTINGS, delayLabel, EMPTY_STATS, MAX_INTRO, parseStats, reminderError, reminderProblem, settingsFromRow, settingsPayload, testAddressProblem,
} from './cartReminder';

describe('the settings form', () => {
  it('a missing row or field is the standard: off for the email, on for the strip, 24 hours, no own words', () => {
    expect(settingsFromRow(null)).toEqual(DEFAULT_REMINDER_SETTINGS);
    expect(DEFAULT_REMINDER_SETTINGS).toMatchObject({ enabled: false, onSiteEnabled: true, delayHours: 24 });
    expect(settingsFromRow({ delay_hours: 'x', enabled: 'yes' })).toMatchObject({ enabled: false, delayHours: 24 });
    expect(settingsFromRow({ delay_hours: 500 }).delayHours).toBe(24);
  });

  it('reads a saved row and writes it back the same (empty words are saved as «standard»)', () => {
    const row = { enabled: true, on_site_enabled: false, delay_hours: 48, subject: 'كتبك مستنياك', headline: null, intro: 'نص', button_label: 'اطلب' };
    const s = settingsFromRow(row);
    expect(s).toEqual({ enabled: true, onSiteEnabled: false, delayHours: 48, subject: 'كتبك مستنياك', headline: '', intro: 'نص', buttonLabel: 'اطلب' });
    expect(settingsPayload(s)).toEqual({ enabled: true, on_site_enabled: false, delay_hours: 48, subject: 'كتبك مستنياك', headline: null, intro: 'نص', button_label: 'اطلب' });
    expect(settingsPayload({ ...s, subject: '   ', intro: ' نص ' })).toMatchObject({ subject: null, intro: 'نص' });
  });

  it('refuses a wait outside 1 to 168 hours or not a whole number, and words that are too long', () => {
    expect(reminderProblem(DEFAULT_REMINDER_SETTINGS)).toBeNull();
    for (const delayHours of [0, 169, 1.5, NaN]) expect(reminderProblem({ ...DEFAULT_REMINDER_SETTINGS, delayHours })).toMatch(/المدة/);
    expect(reminderProblem({ ...DEFAULT_REMINDER_SETTINGS, delayHours: 168 })).toBeNull();
    expect(reminderProblem({ ...DEFAULT_REMINDER_SETTINGS, intro: 'ن'.repeat(MAX_INTRO + 1) })).toMatch(/النص/);
    expect(reminderProblem({ ...DEFAULT_REMINDER_SETTINGS, subject: 'ع'.repeat(121) })).toMatch(/عنوان الإيميل/);
    expect(reminderProblem({ ...DEFAULT_REMINDER_SETTINGS, headline: 'ع'.repeat(101) })).toMatch(/العنوان الكبير/);
    expect(reminderProblem({ ...DEFAULT_REMINDER_SETTINGS, buttonLabel: 'ع'.repeat(41) })).toMatch(/الزر/);
  });
});

describe('words and numbers', () => {
  it('names the wait', () => {
    expect(delayLabel(1)).toBe('ساعة');
    expect(delayLabel(2)).toBe('ساعتين');
    expect(delayLabel(6)).toBe('6 ساعات');
    expect(delayLabel(24)).toBe('يوم');
    expect(delayLabel(48)).toBe('يومين');
    expect(delayLabel(72)).toBe('3 أيام');
    expect(delayLabel(36)).toBe('36 ساعة');
  });

  it('reads the stats the database answers, and survives nonsense', () => {
    expect(parseStats({ enabled: true, carts: 12, waiting: 3, sent_7d: '5', errors_7d: 1, optouts: 2 })).toEqual({ enabled: true, carts: 12, waiting: 3, sent7d: 5, errors7d: 1, optouts: 2 });
    expect(parseStats(null)).toEqual(EMPTY_STATS);
    expect(parseStats({ carts: -4, waiting: 'x' })).toEqual(EMPTY_STATS);
  });

  it('checks the test address and words the errors', () => {
    expect(testAddressProblem('a@b.co')).toBeNull();
    for (const bad of ['', 'a@b', 'a b@c.com', '@x.com']) expect(testAddressProblem(bad)).not.toBeNull();
    expect(reminderError('relation "x" does not exist')).toMatch(/لسه ما اتفعّلتش/);
    expect(reminderError('permission denied for table x')).toMatch(/صلاحية/);
    expect(reminderError('boom')).toBe('boom');
  });
});

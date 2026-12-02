import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PUSH_SETTINGS, campaignPayload, campaignProblems, emptyCampaign, hourText, minutesText, offerScheduleText, offerSlots, pickRandom,
  pushSettingsProblems, resolveCampaigns, resolvePushSettings, sameSettings, suggestedCampaign, type CampaignDraft,
} from './pushControl';

describe('the settings', () => {
  it('start as what runs today', () => {
    expect(DEFAULT_PUSH_SETTINGS).toMatchObject({ offers_first_minutes: 60, offers_repeat_hours: 12, offers_days: 2, daily_hour: 18, cart_minutes: [10, 60, 720, 1440] });
    expect(pushSettingsProblems(DEFAULT_PUSH_SETTINGS)).toEqual([]);
  });

  it('are read safely: anything odd is today\'s default', () => {
    expect(resolvePushSettings(null)).toEqual(DEFAULT_PUSH_SETTINGS);
    expect(resolvePushSettings({ offers_days: 99, daily_hour: 'x', cart_minutes: [], offers_enabled: 'yes' })).toEqual(DEFAULT_PUSH_SETTINGS);
    const s = resolvePushSettings({ offers_first_minutes: '30', offers_repeat_hours: 6, offers_days: 1, daily_enabled: false, daily_hour: 9, cart_minutes: [5, 30, 300] });
    expect(s).toMatchObject({ offers_first_minutes: 30, offers_repeat_hours: 6, offers_days: 1, daily_enabled: false, daily_hour: 9, cart_minutes: [5, 30, 300] });
  });

  it('refuse what the database refuses', () => {
    const bad = (patch: Partial<typeof DEFAULT_PUSH_SETTINGS>) => pushSettingsProblems({ ...DEFAULT_PUSH_SETTINGS, ...patch });
    expect(bad({ offers_first_minutes: 0 }).length).toBe(1);
    expect(bad({ offers_repeat_hours: 100 }).length).toBe(1);
    expect(bad({ offers_days: 20 }).length).toBe(1);
    expect(bad({ daily_hour: 24 }).length).toBe(1);
    expect(bad({ cart_minutes: [] }).length).toBe(1);
    expect(bad({ cart_minutes: [60, 30] }).join()).toContain('تترتب');
    expect(bad({ cart_minutes: [10, 10] }).join()).toContain('تترتب');
    expect(bad({ cart_minutes: [1, 2, 3, 4, 5, 6, 7] }).length).toBe(1);
    expect(bad({ cart_minutes: [20000] }).length).toBe(1);
    // the first offer notification must come before the days are over
    expect(bad({ offers_first_minutes: 1440, offers_days: 1 }).join()).toContain('قبل');
  });

  it('compare by value', () => {
    expect(sameSettings(DEFAULT_PUSH_SETTINGS, { ...DEFAULT_PUSH_SETTINGS, cart_minutes: [10, 60, 720, 1440] })).toBe(true);
    expect(sameSettings(DEFAULT_PUSH_SETTINGS, { ...DEFAULT_PUSH_SETTINGS, cart_minutes: [10, 60, 720] })).toBe(false);
  });
});

describe('what the settings say in words', () => {
  it('counts the offer notifications: the first, then every few hours while the days last', () => {
    expect(offerSlots(DEFAULT_PUSH_SETTINGS)).toBe(4); // 1h, 13h, 25h, 37h
    expect(offerSlots({ offers_first_minutes: 30, offers_repeat_hours: 6, offers_days: 1 })).toBe(4); // 0:30, 6:30, 12:30, 18:30
    expect(offerSlots({ offers_first_minutes: 60, offers_repeat_hours: 24, offers_days: 1 })).toBe(1);
    expect(offerSlots({ offers_first_minutes: 1, offers_repeat_hours: 1, offers_days: 1 })).toBe(24);
  });

  it('describes an offer\'s round and the off state', () => {
    expect(offerScheduleText(DEFAULT_PUSH_SETTINGS)).toBe('أول إشعار بعد ساعة من تشغيل العرض، وبعده كل 12 ساعة لمدة يومين: 4 إشعارات في الكل (وبيقفوا لما العرض يخلص).');
    expect(offerScheduleText({ ...DEFAULT_PUSH_SETTINGS, offers_enabled: false })).toBe('إشعارات العروض مقفولة.');
    expect(offerScheduleText({ ...DEFAULT_PUSH_SETTINGS, offers_repeat_hours: 24, offers_days: 1 })).toContain('إشعار واحد');
  });

  it('says minutes and hours the way people do', () => {
    expect(minutesText(10)).toBe('10 دقايق');
    expect(minutesText(1)).toBe('دقيقة');
    expect(minutesText(60)).toBe('ساعة');
    expect(minutesText(90)).toBe('ساعة ونص');
    expect(minutesText(120)).toBe('ساعتين');
    expect(minutesText(720)).toBe('12 ساعة');
    expect(minutesText(1440)).toBe('يوم');
    expect(minutesText(2880)).toBe('يومين');
    expect(minutesText(4320)).toBe('3 أيام');
    expect(hourText(18)).toBe('6:00 مساءً');
    expect(hourText(0)).toBe('12:00 صباحًا');
    expect(hourText(12)).toBe('12:00 مساءً');
    expect(hourText(9)).toBe('9:00 صباحًا');
  });
});

describe('a notification written by hand', () => {
  const now = new Date(2026, 11, 2, 10, 0, 0);
  const ok = (patch: Partial<CampaignDraft> = {}): CampaignDraft => ({ ...emptyCampaign(), title: 'عرض مهم', body: 'تصفّح العروض', ...patch });

  it('needs words, an offer when it is about one, and a future time when it is for later', () => {
    expect(campaignProblems(ok(), now)).toEqual([]);
    expect(campaignProblems(emptyCampaign(), now).length).toBe(2);
    expect(campaignProblems(ok({ title: 'ع'.repeat(61) }), now).join()).toContain('العنوان');
    expect(campaignProblems(ok({ body: 'ن'.repeat(241) }), now).join()).toContain('النص');
    expect(campaignProblems(ok({ target: 'offer' }), now).join()).toContain('اختار العرض');
    expect(campaignProblems(ok({ target: 'offer', offerId: 'o1' }), now)).toEqual([]);
    expect(campaignProblems(ok({ when: 'later' }), now).join()).toContain('حدد وقت');
    expect(campaignProblems(ok({ when: 'later', at: '2026-12-02T09:00' }), now).join()).toContain('المستقبل');
    expect(campaignProblems(ok({ when: 'later', at: '2026-12-03T20:00' }), now)).toEqual([]);
    expect(campaignProblems(ok({ when: 'later', at: '2027-02-01T20:00' }), now).join()).toContain('30 يوم');
  });

  it('turns into the arguments of the database function', () => {
    expect(campaignPayload(ok({ title: '  عرض  ', target: 'offer', offerId: 'o1' }))).toEqual({ p_title: 'عرض', p_body: 'تصفّح العروض', p_offer_id: 'o1', p_book_id: null, p_send_at: null });
    const later = campaignPayload(ok({ when: 'later', at: '2026-12-03T20:00' }));
    expect(later.p_offer_id).toBeNull();
    expect(later.p_send_at).toBe(new Date('2026-12-03T20:00').toISOString());
    // «no target» ignores a leftover offer id
    expect(campaignPayload(ok({ target: 'none', offerId: 'o1' })).p_offer_id).toBeNull();
  });

  it('picks one offer at random, nothing from an empty list', () => {
    const offers = ['a', 'b', 'c'];
    expect(pickRandom(offers, () => 0)).toBe('a');
    expect(pickRandom(offers, () => 0.5)).toBe('b');
    expect(pickRandom(offers, () => 0.999999)).toBe('c');
    expect(pickRandom(offers, () => 1)).toBe('c');
    expect(pickRandom([])).toBeNull();
  });

  it('suggests words for an offer', () => {
    expect(suggestedCampaign('عرض الرياحين', 'اشتري 2 وخذ 1 مجانًا')).toEqual({ title: 'عرض مهم 🎁', body: '«عرض الرياحين» — اشتري 2 وخذ 1 مجانًا. تصفّح الكتب دلوقتي' });
  });

  it('reads the list of sent ones safely', () => {
    expect(resolveCampaigns(null)).toEqual([]);
    const rows = resolveCampaigns([{ id: 'c1', title: 'ت', body: 'ن', offer_id: 'o1', offer_name: 'عرض', send_at: 'x', queued: 11, created_at: 'y', sent: '9', waiting: 2, failed: 0, skipped: 0 }, { nope: true }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'c1', offer_name: 'عرض', book_id: null, sent: 9, waiting: 2 });
  });
});
